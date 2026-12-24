/**
 * L'atelier des dalles : fabrique le décor d'un carré de sol, le pose, le retire.
 *
 * Le contenu d'une dalle ne dépend que du lieu, des tuiles et du thème. Il se
 * compose sur la dalle et sa marge, dans une **vue** de chaque couche
 * (`Object.create`) : la vue lit les matériaux et les réglages de la couche
 * partagée, mais tout ce qu'elle publie (index, maisons, maillages) reste chez
 * elle, et devient ce que la dalle sait d'elle-même. Rien ne fuit d'une dalle à
 * l'autre, et une fabrication abandonnée ne laisse pas de trace.
 *
 * Deux façons de tenir une limite, qu'on ne mélange pas : une surface continue
 * (chaussée, talus, haie) est **coupée** au bord, un objet (maison, arbre,
 * banc) appartient en entier à la dalle qui tient son centre.
 *
 * Une dalle est détaillée (`near`) ou lointaine : au loin, seulement le bâti
 * en masse et les corrections du sol qu'il demande.
 */
import { clipGeometry } from './core/clipRect.js';
import { dalleIndexAt, dalleKey, dalleUrgency, wantedDalles } from './core/dalles.js';
import { RoofCut } from './terrain/roofCut.js';
import { WaterRelief } from './terrain/waterRelief.js';
import { findWaterLips, readLipHints } from './terrain/waterLips.js';
import { CLASS_SOURCE_LAYERS } from './terrain/surfaceClassification.js';
import { SURFACE_KINDS } from './terrain/groundClassMap.js';
import { collectBridgeRails, collectCrossingRails } from './layers/transportCrossings.js';
import { infillAllowed } from './layers/buildingInfill.js';
import { CellMeshes } from './layers/cellMeshes.js';
import { CombinedIndex } from './layers/roadGraph.js';
import { RoadGraphMemo } from './layers/roadGraphMemo.js';
import { FabricIndex, readSettlement } from './layers/settlement.js';
import { splitEntityView } from './layers/tileEntities.js';
import { boundsOf } from './layers/roadNetwork.js';
import { DalleRoads } from './layers/dalleRoads.js';
import { keepWithin } from './layers/furniture/lot.js';

/**
 * Ce qu'on lit autour d'une dalle, en mètres. En dessous de 300 m, le profil
 * en long d'une route n'a plus la même cote des deux côtés d'une limite.
 */
export const DALLE_MARGIN_M = 300;
/** Marge des tuiles vectorielles : la marge de lecture, plus la portée d'un graphe de routes. */
const DOSSIER_MARGIN_M = 650;
/** Dossiers gardés : assez pour qu'un va-et-vient ne relise pas ses tuiles. */
const DOSSIERS_KEPT = 8;
/** Au-delà de cette distance, rien de ce qui borde une route n'atteint la dalle, en mètres. */
const ROADSIDE_REACH_M = 40;
/** Débord des index gardés une fois la dalle posée, en mètres : ce que lit une sonde au bord. */
const KEPT_MARGIN_M = 60;
/** Matière sous la chaussée au-delà de laquelle un point est dans l'eau — sonde de `waterRelief`. */
const WATER_PROBE = {};

/** Libère les maillages d'un groupe ; les matériaux sont ceux des couches. */
function disposeGroup(group) {
  group.removeFromParent();
  group.traverse((node) => node.geometry?.dispose());
}

/**
 * Oublie ce qui n'a servi qu'à composer. Les index s'analysent sur toute la
 * marge ; posée, une dalle n'est plus interrogée que sur son sol.
 */
function forgetWorkings({ dalle, ground, buildings, roads, railways, streets }) {
  buildings.houses = buildings.garlandFacades = buildings._surfaceAt = null;
  if (!roads) {
    railways.index = null;
    return;
  }
  roads._graphMemo = roads._continuity = null;
  roads.transportCrossings = [];
  const box = {
    minX: dalle.minX - KEPT_MARGIN_M, maxX: dalle.maxX + KEPT_MARGIN_M,
    minZ: dalle.minZ - KEPT_MARGIN_M, maxZ: dalle.maxZ + KEPT_MARGIN_M,
  };
  const cut = ground._roadCut;
  const indexes = new Set([
    roads.index, roads.elevationIndex, roads.deckIndex, railways.index, streets.index,
    ...(cut?.indexes ?? [cut]), roads.earthworks, roads.junctionAreas,
  ]);
  for (const index of indexes) index?.trimTo(box);
  roads.roadSegments = roads.roadSegments.filter(({ path }) => dalle.touches(boundsOf(path), KEPT_MARGIN_M));
  // Leurs rangs de carrefour valaient pour le réseau entier.
  for (const segment of roads.roadSegments) segment.junction = segment.junctionCuts = null;
  roads.junctions = roads.junctions.filter(({ x, z }) => dalle.touches({ minX: x, maxX: x, minZ: z, maxZ: z }, KEPT_MARGIN_M));
}

export class DalleComposer {
  /**
   * @param {Object} options
   * @param {Object} options.root Groupe où se posent les dalles.
   * @param {Object} options.layers `{roads, railways, bridges, buildings,
   *        streets, gardens, waterSteps, furniture}`, partagées par toutes.
   * @param {DalleArchive|null} [options.archive]
   */
  constructor({ THREE, root, bubble, groundClass, theme, layers, archive = null }) {
    this.THREE = THREE;
    this.root = root;
    this.bubble = bubble;
    this.groundClass = groundClass;
    this.theme = theme;
    this.layers = layers;
    /** Dalles finies relues d'une visite à l'autre ; `null` : tout se bâtit. */
    this.archive = archive;
    /** Dalles posées. @type {Map<string, Object>} */
    this.live = new Map();
    /** Avance quand tout le décor est à refaire ; une dalle plus vieille reste posée jusqu'à son tour. */
    this.epoch = 0;
    this._dossiers = new Map();
    /** Le réseau routier de toutes les dalles posées, lu comme un seul. */
    this.roads = new DalleRoads((x, z) => this.at(x, z), () => this.live.values(), theme);
  }

  /** Avance à chaque pose et chaque retrait. */
  get revision() { return this.roads.revision; }

  /** Dalle posée sous un point, ou `null`. */
  at(x, z) {
    if (!this.live.size || !this.bubble.frame) return null;
    const { x: i, y: j } = dalleIndexAt(this.bubble.frame, x, z);
    return this.live.get(dalleKey(i, j)) ?? null;
  }

  /** Une liste publiée par les dalles, réunie. */
  gather(read) {
    const out = [];
    for (const content of this.live.values()) for (const item of read(content) ?? []) out.push(item);
    return out;
  }

  /** Tout est à refaire : région, thème ou demande de l'application. */
  invalidate() {
    this.epoch++;
    this._dossiers.clear();
  }

  /**
   * Ce qui manque et ce qui est de trop autour d'un point.
   *
   * @param {Object} source Tuiles vectorielles.
   * @param {{x, z}} here
   * @param {{near: number, far: number}} reach Portées du détail et du bâti lointain.
   * @param {{path?: Object[], corridor?: number}} [ahead] Couloir à venir, toujours détaillé.
   * @returns {{todo: {dalle, near}[], gone: string[]}} `todo` du plus pressé au moins pressé.
   */
  plan(source, here, reach, { path = null, corridor = 0 } = {}) {
    const { frame } = this.bubble;
    const alive = (near) => new Map([...this.live]
      .filter(([, content]) => !near || content.near)
      .map(([key, content]) => [key, content.dalle]));
    const wanted = new Map();
    for (const dalle of wantedDalles(frame, here, reach.near, { path, corridor, alive: alive(true) })) {
      wanted.set(dalle.key, { dalle, near: true });
    }
    for (const dalle of wantedDalles(frame, here, reach.far, { alive: alive(false) })) {
      if (!wanted.has(dalle.key)) wanted.set(dalle.key, { dalle, near: false });
    }
    const urgency = ({ dalle, near }) => dalleUrgency(dalle, here, path) + (near ? 0 : reach.far);
    const todo = [...wanted.values()].filter(({ dalle, near }) => {
      const content = this.live.get(dalle.key);
      return !content || content.epoch !== this.epoch || (near && !content.near)
        || content.missing > source.missing(content.tiles)
        || this._reliefArrived(content.reliefMissing);
    }).sort((a, b) => urgency(a) - urgency(b));
    return { todo, gone: [...this.live.keys()].filter((key) => !wanted.has(key)) };
  }

  /** Vrai si une altitude qui manquait est arrivée depuis. */
  _reliefArrived(missing) {
    const { elevation } = this.bubble;
    return missing.some((key) => elevation.tiles.has(`${elevation.zoom}/${key}`));
  }

  /** Tuiles vectorielles que lit une dalle, dans un ordre qui ne dépend que d'elles. */
  _tilesFor(dalle, zoom) {
    const { frame } = this.bubble;
    const k = 2 ** (frame.zoom - zoom);
    const m = DOSSIER_MARGIN_M / frame.scale;
    const x = frame.origin.x, y = frame.origin.y;
    const tiles = [];
    for (let j = Math.floor((y + dalle.minZ / frame.scale - m) / k); j <= Math.floor((y + dalle.maxZ / frame.scale + m) / k); j++) {
      for (let i = Math.floor((x + dalle.minX / frame.scale - m) / k); i <= Math.floor((x + dalle.maxX / frame.scale + m) / k); i++) {
        tiles.push({ x: i, y: j, z: zoom });
      }
    }
    return tiles;
  }

  /**
   * Ce que les tuiles d'une dalle disent du lieu : habitat, toits, niveaux
   * d'eau. Partagé par les dalles qui lisent les mêmes tuiles.
   */
  async _dossier(source, dalle, run) {
    const { bubble } = this;
    const { frame } = bubble;
    const tiles = this._tilesFor(dalle, source.zoom);
    const key = tiles.map((t) => `${t.x}/${t.y}`).join(' ');
    const known = this._dossiers.get(key);
    if (known?.frame === frame && known.missing <= source.missing(tiles)
      && !this._reliefArrived(known.reliefMissing)) {
      this._dossiers.delete(key);
      this._dossiers.set(key, known);
      return known;
    }
    const [{ reliefMissing }] = await Promise.all([
      this._loadRelief(tiles, source.zoom),
      ...tiles.map((t) => source.load(t.x, t.y)),
    ]);
    if (bubble.frame !== frame) return null;

    const elevationAt = this._reliefReader();
    const roofCut = new RoofCut({ frame, elevationAt });
    if (!await run('toits', roofCut.rebuildSteps(source, tiles))) return null;
    const waterRelief = new WaterRelief({
      source, tiles, frame, elevationAt,
      waterways: this.theme.water.waterways,
      benchM: bubble.cutBenchM,
    });
    const dossier = {
      frame, tiles, key,
      missing: source.missing(tiles),
      /** Clés des tuiles d'altitude qui ont manqué. */
      reliefMissing,
      elevationAt,
      settlement: readSettlement(source, tiles, frame),
      cover: splitEntityView(source, tiles, CLASS_SOURCE_LAYERS),
      roofCut: roofCut.count ? roofCut : null,
      waterRelief: waterRelief.count ? waterRelief : null,
      lips: waterRelief.lakes.length ? findWaterLips(waterRelief, readLipHints(source, tiles, frame)) : [],
      graphMemo: new RoadGraphMemo(),
      townMemo: {},
    };
    this._dossiers.set(key, dossier);
    while (this._dossiers.size > DOSSIERS_KEPT) this._dossiers.delete(this._dossiers.keys().next().value);
    return dossier;
  }

  /**
   * Fabrique une dalle sans rien changer à l'image.
   *
   * @param {Object} source Tuiles vectorielles.
   * @param {{dalle, near}} ask
   * @param {Object|null} region
   * @param {(label: string, steps: Generator) => Promise<boolean>} run Déroule
   *        un travail dans le budget de l'image ; faux s'il faut abandonner.
   * @returns {Promise<Object|null>} Le contenu à poser, ou `null` si abandonné.
   */
  async build(source, { dalle, near }, region, run) {
    const kept = await this._reread(source, { dalle, near }, region, run);
    if (kept) return kept;
    const dossier = await this._dossier(source, dalle, run);
    if (!dossier) return null;
    const { THREE } = this;
    const group = new THREE.Group();
    group.name = `dalle ${dalle.key}`;
    const content = {
      dalle, near, group,
      epoch: this.epoch,
      missing: dossier.missing,
      reliefMissing: dossier.reliefMissing,
      tiles: dossier.tiles,
      ground: this.bubble.openGround(dalle, dalle.halfDiagonal + DALLE_MARGIN_M, near),
      roads: null, railways: null, bridges: null, streets: null, gardens: null, buildings: null, lot: null,
      /** Maillages filés du mobilier, que la ligne de mire efface. */
      linear: null,
    };
    content.ground.setRoofCut(dossier.roofCut);
    content.ground.setWaterRelief(dossier.waterRelief);
    let done = false;
    try {
      done = near
        ? await this._buildNear(content, dossier, source, region, run)
        : await this._buildFar(content, dossier, source, run);
      if (done) forgetWorkings(content);
      if (done && this.archive) await this.archive.keep(this, content, dossier.elevationAt, source, region, run);
      return done ? content : null;
    } finally {
      if (!done) disposeGroup(group);
    }
  }

  /** La dalle gardée d'une visite précédente, posable telle quelle ; `null` : à bâtir. */
  async _reread(source, { dalle, near }, region, run) {
    if (!this.archive) return null;
    const { bubble } = this;
    const { frame } = bubble;
    const tiles = this._tilesFor(dalle, source.zoom);
    // Le sol se maille sur le relief, que l'archive ne garde pas.
    const [flat, { reliefMissing }] = await Promise.all([
      this.archive.find({ dalle, near, source, region, world: this }),
      this._loadRelief(tiles, source.zoom),
    ]);
    if (!flat || reliefMissing.length || bubble.frame !== frame) return null;
    const ground = bubble.openGround(dalle, dalle.halfDiagonal + DALLE_MARGIN_M, near);
    const parts = await this.archive.revive(this, flat, { ground, dalle, elevationAt: this._reliefReader() }, run);
    if (!parts) return null;
    const { roofCut, waterRelief, roadIndex, junctions, earthworks } = parts.cuts;
    ground.setRoofCut(roofCut);
    ground.setWaterRelief(waterRelief);
    ground.setRoadCut(roadIndex, junctions, earthworks);
    delete parts.cuts;
    return { dalle, near, epoch: this.epoch, missing: 0, reliefMissing, tiles, ground, ...parts };
  }

  /** Altitude nue, dans le repère du moment. */
  _reliefReader() {
    const { bubble } = this;
    const { frame } = bubble;
    return (x, z) => bubble._sample(frame.origin.x + x / frame.scale, frame.origin.y + z / frame.scale, NaN);
  }

  /** Charge le relief sous des tuiles vectorielles ; rend les clés de ce qui manque. */
  async _loadRelief(tiles, zoom) {
    const { bubble } = this;
    const k = 2 ** (bubble.frame.zoom - zoom);
    const dem = new Map();
    for (const t of tiles) {
      for (const d of bubble._demTiles(t.x * k - 1, t.y * k - 1, k + 2)) dem.set(`${d.x}/${d.y}`, d);
    }
    const heights = await Promise.all([...dem.values()].map((d) => bubble.elevation.load(d.x, d.y)));
    return { reliefMissing: [...dem.keys()].filter((_, i) => !heights[i]) };
  }

  async _buildFar(content, { tiles, settlement, townMemo }, source, run) {
    const continuous = new this.THREE.Group();
    content.group.add(continuous);
    if (!await run('rails', this._railwaySteps(content, continuous, source, tiles))) return false;
    if (!await run('coupe', this._clipSteps(continuous, content.dalle))) return false;

    content.buildings = this._buildingsView(content.ground, content.group, content.dalle);
    return run('batiments', content.buildings.rebuildSteps(source, tiles, content.dalle.centre, {
      roadIndex: null,
      builtUp: settlement.builtUp,
      places: settlement.places,
      infill: null,
      surfaceAt: (x, z) => this.groundClass.surfaceAt(x, z),
      detail: false,
      townMemo,
    }));
  }

  async _buildNear(content, dossier, source, region, run) {
    const { THREE, groundClass, layers } = this;
    const { ground, group, dalle } = content;
    const { tiles, settlement, waterRelief, cover } = dossier;
    const { builtUp, builtUpClasses, places, greens, urban, roadUrban } = settlement;
    const { frame } = this.bubble;
    const here = dalle.centre;
    // Les surfaces continues à part : elles seules se coupent à la limite.
    const continuous = new THREE.Group();
    group.add(continuous);
    const once = (label, work) => run(label, (function* () { work(); })());

    const roads = content.roads = this._view(layers.roads, ground, continuous, {
      meshes: {}, junctionMeshes: {}, markingMesh: null, junctionAreas: null, roadSegments: [],
      index: null, elevationIndex: null, deckIndex: null, profileConstraints: { constrained: 0 },
      transportCrossings: [], earthworks: null, junctions: [], _anchor: null, _frame: null,
      _surface: -1, _continuityFrame: null, _graphMemo: dossier.graphMemo,
    });
    const naturalElevation = (x, z) => ground.naturalElevationAtLocal(x, z, 0) * ground.verticalScale;
    if (!await run('routes', roads.rebuildSteps(source, tiles, here, {
      urban,
      roadUrban,
      groundKindAt: (x, z) => {
        const surface = groundClass.coverAt(x, z);
        return surface ? SURFACE_KINDS.indexOf(surface) + 1 : 0;
      },
      waterAt: waterRelief ? (x, z) => waterRelief.sample(x, z, 0, WATER_PROBE).inWater : null,
      railwaySegments: collectCrossingRails(source, tiles, frame, naturalElevation),
      railwayBridges: collectBridgeRails(source, tiles, frame, naturalElevation),
    }))) return false;

    const bridges = content.bridges = this._view(layers.bridges, ground, continuous, {
      mesh: null, geometry: null, counts: { spans: 0, piers: 0, portals: 0 }, tunnelMouths: [], tunnelFixtures: [],
    });
    if (!await once('ponts', () => bridges.rebuild(roads.roadSegments, here, {
      earthworks: roads.earthworks, areas: roads.junctionAreas, roadIndex: roads.elevationIndex,
    }))) return false;

    if (!await run('rails', this._railwaySteps(content, continuous, source, tiles))) return false;
    const { railways } = content;

    const buildings = content.buildings = this._buildingsView(ground, group, dalle);
    if (!await run('batiments', buildings.rebuildSteps(source, tiles, here, {
      roadIndex: roads.index,
      builtUp,
      places,
      infill: infillAllowed(region) ? {
        streets: roads.roadSegments,
        builtUpClasses,
        greens,
        blocked: (x, z) => { const s = groundClass.surfaceAt(x, z); return s === 'water' || s === 'wetland'; },
      } : null,
      surfaceAt: (x, z) => groundClass.surfaceAt(x, z),
      townMemo: dossier.townMemo,
    }))) return false;

    const fabric = new FabricIndex(buildings.footprints);
    // Les index gardent le réseau et sa marge ; ce qui borde une route ne suit que celles d'ici.
    const passing = roads.roadSegments.filter(({ path }) => dalle.touches(boundsOf(path), ROADSIDE_REACH_M));
    const streets = content.streets = this._view(layers.streets, ground, continuous, {
      cells: new CellMeshes({ THREE, scene: group, material: layers.streets.material, name: 'streets', dalle }),
      markingMesh: null, index: null,
    });
    if (!await run('rues', streets.rebuildSteps(passing, here, {
      builtUp, fabric, urban, roadIndex: roads.index, areas: roads.junctionAreas,
    }))) return false;

    const gardens = content.gardens = this._view(layers.gardens, ground, group, {
      mesh: null, trees: [], count: 0,
      roads: { index: new CombinedIndex([roads.index, railways.index]) },
    });
    if (!await run('jardins', gardens.rebuildSteps(buildings.houses, here, streets.index))) return false;
    gardens.trees = gardens.trees.filter((t) => dalle.holds(t.x, t.z));

    if (dossier.lips.length) {
      const steps = Object.assign(Object.create(layers.waterSteps), { scene: continuous, mesh: null, lips: [] });
      steps.rebuild(dossier.lips, {
        groundAt: (x, z) => ground.surfaceElevationAtLocal(x, z, NaN) * ground.verticalScale,
        verticalScale: ground.verticalScale, frame,
      });
    }

    const furniture = Object.assign(Object.create(layers.furniture), { bubble: ground });
    let lot = null;
    let meshes = [];
    if (!await run('mobilier', (function* () {
      lot = yield* furniture.composeSteps(cover, tiles, here, passing, roads.index, roads.junctions,
        builtUp, fabric, railways.index, places,
        { areas: roads.junctionAreas, houses: buildings.houses, garlandFacades: buildings.garlandFacades, part: 'proche', within: dalle });
      if (!lot) return;
      keepWithin(lot, (x, z) => dalle.holds(x, z));
      yield;
      meshes = yield* furniture.linearMeshesSteps(lot, dalle);
      lot.buffers = null;
      lot.site = null;
    })())) return false;
    content.lot = lot;
    content.linear = new THREE.Group();
    for (const mesh of meshes) content.linear.add(mesh);
    continuous.add(content.linear);

    if (!await run('coupe', this._clipSteps(continuous, dalle))) return false;
    return true;
  }

  /** Les voies ferrées d'une dalle, proche ou lointaine : une ligne se suit des yeux jusqu'à l'horizon. */
  *_railwaySteps(content, scene, source, tiles) {
    const group = new this.THREE.Group();
    group.name = 'railway';
    scene.add(group);
    content.railways = this._view(this.layers.railways, content.ground, scene, {
      group, ballastMesh: null, ballastGeometry: null, railMesh: null, railGeometry: null,
      catenaryMesh: null, catenaryGeometry: null, index: null, _anchor: null, _frame: null,
    });
    content.railways.rebuild(source, tiles, content.dalle.centre);
  }

  /** Une vue de couche : ses propres publications sur les réglages partagés. */
  _view(layer, ground, scene, own) {
    return Object.assign(Object.create(layer), { bubble: ground, scene }, own);
  }

  _buildingsView(ground, scene, dalle) {
    const { THREE, layers: { buildings } } = this;
    return this._view(buildings, ground, scene, {
      cells: new CellMeshes({ THREE, scene, material: buildings.material, name: 'buildings', castShadow: true, dalle }),
      bayMeshes: [], windowMesh: null, windowGeometry: null,
      houses: [], garlandFacades: [], footprints: [], terraces: [], shopfronts: [], landmarks: [], personalities: [],
      smokes: [], floodlit: [], labelRecipe: null,
    });
  }

  /** Coupe à la limite de la dalle tout ce qui file d'un bord à l'autre. */
  *_clipSteps(group, dalle) {
    const { THREE } = this;
    const meshes = [];
    group.traverse((node) => { if (node.geometry) meshes.push(node); });
    const kept = new Map();
    for (const mesh of meshes) {
      if (!kept.has(mesh.geometry)) {
        kept.set(mesh.geometry, clipGeometry(THREE, mesh.geometry, dalle));
        yield;
      }
      if (kept.get(mesh.geometry)) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
  }

  /** Pose une dalle fabriquée, à la place de celle qui tenait ce sol. */
  lay(content) {
    const { key } = content.dalle;
    const { floodSlots } = this.layers.buildings;
    const old = this.live.get(key);
    if (old) {
      disposeGroup(old.group);
      floodSlots.drop(key);
    }
    const walls = content.buildings.cells.group.children[0]?.geometry.getAttribute('color')?.array;
    // Les repères éclairés de la ville entière se partagent peu de rangs ; à
    // traduire avant l'envoi des couleurs au GPU, qui rend la copie.
    if (walls) floodSlots.lay(key, content.buildings.floodlit, walls);
    this.root.add(content.group);
    this.live.set(key, content);
    this.bubble.layGround(content.ground);
    this.roads.revision++;
  }

  /** Rend une dalle. */
  drop(key) {
    const content = this.live.get(key);
    if (!content) return;
    this.live.delete(key);
    disposeGroup(content.group);
    this.layers.buildings.floodSlots.drop(key);
    this.bubble.dropGround(key);
    this.roads.revision++;
  }

  /** Fin d'une passe : l'inventaire de la ville et le graphe des routes, lourds et relus au besoin, ne se gardent pas entre deux. */
  rest() {
    for (const dossier of this._dossiers.values()) {
      dossier.townMemo.town = null;
      dossier.graphMemo = new RoadGraphMemo();
    }
  }

  /** Rend tout : changement de repère, ou fin du monde. */
  clear() {
    for (const key of [...this.live.keys()]) this.drop(key);
    this._dossiers.clear();
  }

  /** Montre ou éteint ce qui ne vit que la nuit (`userData.nightOnly`). */
  setNight(value) {
    for (const { group } of this.live.values()) {
      group.traverse((node) => { if (node.userData.nightOnly) node.visible = value > 0.01; });
    }
  }

  /** Groupes que la ligne de mire peut traverser. */
  get linearGroups() {
    return this.gather((content) => content.linear ? [content.linear] : null);
  }
}
