/*
 * railwayLayer — les voies ferrées : ballast et deux rails, balayés le long
 * des tronçons `transportation` dont `class === 'rail'` (`roadNetwork` les
 * ignore déjà, `ROAD_CLASSES` n'a pas d'entrée `rail`).
 *
 * Le ballast est un ruban texturé (`appendRibbon` + `createRoadCanvas`,
 * revêtement `ballast`), comme une chaussée — pas une section colorée, qui
 * rendait une bande plate sans grain. Les rails, eux, restent une section
 * colorée (fils d'acier fins, pas de surface à texturer).
 *
 * Publie son propre `RoadIndex` (comme `streetLayer`), transmis au mobilier
 * par `worldComposer` pour qu'aucun objet ne se pose sur la voie, et les voies
 * de circulation (`tracks`, cote de la voie relevée comprise) que
 * `trainLayer` fait parcourir : les tronçons recousus par `mergeRoadLines`
 * par-delà les bords de tuile, voies de service (garage, faisceau,
 * embranchement) exclues.
 *
 * Ces mêmes voies portent une caténaire : un poteau à potence tous les
 * `CATENARY_SPAN_M` (voir `catenaryMasts` pour ce qui fixe leur position), un
 * fil de contact qui suit la voie et un porteur qui pend entre deux poteaux.
 * Les tuiles ne disent pas si une ligne est électrifiée : toute voie hors
 * service en porte une.
 *
 * Les rails lisent le terrain final, entaillé et remblayé sous leur
 * plate-forme comme sous une chaussée (`roadNetwork.cutIndexFor`) : les ponts
 * routiers peuvent y imposer une tranchée locale, calculée sur les tracés
 * naturels avant les maillages.
 * D'une relève à l'autre, l'entaille lue le long d'une voie inchangée est
 * reprise tant que le déblai n'a pas bougé autour du point (`KeptCut`).
 * Les passages à niveau ne déclenchent aucun déblai. Les ouvrages propres
 * aux voies ferrées restent hors de cette couche.
 */

import { lotOf } from '../core/decorLot.js';
import { finishGeneration } from '../core/generationSteps.js';
import { coloredProfileGeometrySteps, ribbonProfileGeometrySteps } from './profileGeometry.js';
import { lngToTileX, latToTileY } from '../core/tileMath.js';
import {
  resamplePath,
  createProfileBuffer,
  appendProfile,
  appendSaggingWire,
  createRibbonBuffer,
  appendRibbon,
  pathFrames,
} from './ribbonGeometry.js';
import { createRoadCanvas, ROAD_TEXTURE_LENGTH } from '../materials/proceduralTextures.js';
import { RoadIndex, ROAD_INDEX_MARGIN_M, knownCoverage, mergeRoadLines } from './roadGraph.js';
import { defaultTheme } from '../themes/default.js';
import { reachedRadius } from '../core/decorReach.js';
import { KeptCut } from '../terrain/keptCut.js';
import { Kit } from '../models/kit.js';
import { createFurnitureMaterial } from './furnitureKit.js';
import { drawVisibleBlocks, setBlocksInOrder } from './visibleBlocks.js';

/** Marge d'un lot autour d'une voie, en mètres (`decorLot`). */
const RAIL_MARGIN_M = 10;

/** Couche source des tuiles vectorielles — celle des chaussées aussi. */
export const RAILWAY_SOURCE_LAYER = 'transportation';
/** Portée maximale autour de l'observateur, en mètres. */
export const RAILWAY_RADIUS_M = 900;
/** Pas de ré-échantillonnage le long d'une voie, en mètres. */
export const RAILWAY_SAMPLE_M = 6;
/** Demi-écartement des rails, en mètres — proche de la voie normale (1,435 m). */
export const RAILWAY_GAUGE_HALF_M = 0.72;
/** Demi-largeur du ballast, rails compris — c'est aussi la demi-largeur du corridor. */
export const RAILWAY_BALLAST_HALF_M = 1.75;
/** Relèvement de toute la voie (ballast, rails, voies des trains) au-dessus du MNT, en mètres. */
export const RAILWAY_LIFT_M = 0.4;

/** Hauteur du dessus du rail au-dessus du ballast relevé, en mètres (voir `railProfileFor`). */
export const RAILWAY_RAIL_TOP_M = 0.22;
/** Portée entre deux poteaux de caténaire, en mètres. */
export const CATENARY_SPAN_M = 54;
/** Écart du poteau à l'axe de la voie, en mètres — hors du ballast. */
export const CATENARY_MAST_OFFSET_M = 2.8;
/** Hauteurs au-dessus du rail : fil de contact, porteur aux appuis, flèche du porteur. */
export const CATENARY_CONTACT_M = 5.5;
export const CATENARY_MESSENGER_M = 6.7;
export const CATENARY_SAG_M = 0.9;

/** Section d'un fil de caténaire. Fonction pure du nuancier. */
export function catenaryWireProfile(C = defaultTheme.furniture.colors) {
  return [
    { across: -0.025, up: 0, color: C.steelDark },
    { across: 0, up: 0.025, color: C.steelDark },
    { across: 0.025, up: 0, color: C.steelDark },
    { across: 0, up: -0.025, color: C.steelDark },
  ];
}

/** Zoom des tuiles vectorielles qui découpent une voie en tronçons de caténaire. */
const CATENARY_TILE_ZOOM = 14;

/**
 * Poteaux d'une voie recousue. La voie est coupée au bord des tuiles z14, et
 * chaque tronçon porte ses poteaux à portée égale, voisine de
 * `CATENARY_SPAN_M`, une demi-portée à chaque bout : ni la longueur de voie
 * chargée, ni son sens, ni le point de départ ne déplacent un poteau. Pure.
 *
 * @returns {Array<{x:number, z:number, tx:number, tz:number, s:number}>}
 *          Position, tangente unitaire dans le sens propre au tronçon, abscisse
 *          dans le sens de `points`.
 */
export function catenaryMasts(points, frame) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const toTile = 2 ** (CATENARY_TILE_ZOOM - frame.zoom);
  const tileAt = (p) => ({ x: (frame.origin.x + p.x / frame.scale) * toTile, y: (frame.origin.y + p.z / frame.scale) * toTile });

  const distances = [0];
  const cuts = [{ s: 0, ...points[0] }];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    const from = tileAt(a), to = tileAt(b);
    const crossings = [];
    for (const axis of ['x', 'y']) {
      const low = Math.min(from[axis], to[axis]), high = Math.max(from[axis], to[axis]);
      for (let edge = Math.floor(low) + 1; edge <= high; edge++) crossings.push((edge - from[axis]) / (to[axis] - from[axis]));
    }
    for (const t of crossings.sort((p, q) => p - q)) {
      cuts.push({ s: distances[i - 1] + span * t, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
    distances.push(distances[i - 1] + span);
  }
  cuts.push({ s: distances[distances.length - 1], ...points[points.length - 1] });

  const masts = [];
  let i = 0;
  for (let c = 1; c < cuts.length; c++) {
    const from = cuts[c - 1], to = cuts[c];
    const length = to.s - from.s;
    if (length < CATENARY_SPAN_M / 2) continue;
    // Sens du tronçon : sa corde, tournée du même côté d'un axe oblique que peu de voies suivent.
    const sense = (to.x - from.x) + (to.z - from.z) * 0.37 < 0 ? -1 : 1;
    const count = Math.max(1, Math.round(length / CATENARY_SPAN_M));
    for (let k = 0; k < count; k++) {
      const at = from.s + ((k + 0.5) * length) / count;
      while (i < points.length - 2 && distances[i + 1] < at) i++;
      const a = points[i], b = points[i + 1];
      const span = distances[i + 1] - distances[i] || 1e-6;
      const f = Math.min(1, Math.max(0, (at - distances[i]) / span));
      masts.push({
        x: a.x + (b.x - a.x) * f,
        z: a.z + (b.z - a.z) * f,
        tx: (sense * (b.x - a.x)) / span,
        tz: (sense * (b.z - a.z)) / span,
        s: at,
        path: points,
        distances,
      });
    }
  }
  return masts;
}

/** Points d'une polyligne entre deux abscisses, au pas `step`, bornes comprises. */
function pathBetween(path, distances, from, to, step) {
  const out = [];
  const count = Math.max(1, Math.ceil((to - from) / step));
  let i = 0;
  for (let n = 0; n <= count; n++) {
    const at = from + ((to - from) * n) / count;
    while (i < path.length - 2 && distances[i + 1] < at) i++;
    const span = distances[i + 1] - distances[i] || 1e-6;
    const f = Math.min(1, Math.max(0, (at - distances[i]) / span));
    out.push({
      x: path[i].x + (path[i + 1].x - path[i].x) * f,
      z: path[i].z + (path[i + 1].z - path[i].z) * f,
      distance: at - from,
    });
  }
  return out;
}

/**
 * Pose la caténaire d'une voie recousue : poteaux et potences dans `kit`, fil
 * de contact et porteur dans `wires`. `track` est la voie ré-échantillonnée
 * (publiée dans `tracks`), `sampleElevation` rend la cote du ballast relevé.
 * Un poteau se met du côté que le ballast d'une autre voie (`index`) laisse
 * libre, et manque quand aucun ne l'est — une voie médiane de faisceau ; le
 * porteur ne se tend qu'entre deux poteaux posés. `heights` : cotes de `track`
 * déjà relevées.
 */
export function appendCatenary(kit, wires, chain, track, sampleElevation, colors, wireProfile, frame, index = null, heights = null) {
  appendProfile(wires, {
    path: track,
    profile: wireProfile,
    sampleElevation,
    baseHeights: heights,
    lift: RAILWAY_RAIL_TOP_M + CATENARY_CONTACT_M,
    closed: true,
  });

  let previous = null;
  let previousMessenger = 0;
  for (const mast of catenaryMasts(chain, frame)) {
    // Normale à gauche du sens du tronçon, comme `pathFrames`.
    const nx = mast.tz;
    const nz = -mast.tx;
    const side = [1, -1].find((s) => !index?.covers(
      mast.x + nx * s * CATENARY_MAST_OFFSET_M,
      mast.z + nz * s * CATENARY_MAST_OFFSET_M,
      0.3
    ));
    if (!side) {
      previous = null;
      continue;
    }
    const px = nx * side;
    const pz = nz * side;
    const yaw = Math.atan2(mast.tx, mast.tz);
    const rail = sampleElevation(mast.x, mast.z) + RAILWAY_RAIL_TOP_M;
    const mx = mast.x + px * CATENARY_MAST_OFFSET_M;
    const mz = mast.z + pz * CATENARY_MAST_OFFSET_M;
    const foot = sampleElevation(mx, mz) - RAILWAY_LIFT_M - 0.3;
    kit.box({ width: 0.24, height: rail + CATENARY_MESSENGER_M + 0.4 - foot, depth: 0.24, x: mx, y: foot, z: mz, yaw, color: colors.steel });
    // Potence : deux bras jusqu'à l'aplomb de la voie, au porteur et au fil de contact.
    const ax = mast.x + px * CATENARY_MAST_OFFSET_M * 0.5;
    const az = mast.z + pz * CATENARY_MAST_OFFSET_M * 0.5;
    for (const h of [CATENARY_MESSENGER_M, CATENARY_CONTACT_M]) {
      kit.box({ width: CATENARY_MAST_OFFSET_M + 0.2, height: 0.1, depth: 0.1, x: ax, y: rail + h - 0.05, z: az, yaw, color: colors.steelDark });
    }

    // Porteur : tendu de potence en potence, sous la courbe de la voie en plan.
    const messenger = rail + CATENARY_MESSENGER_M;
    if (previous) {
      const curve = pathBetween(mast.path, mast.distances, previous.s, mast.s, RAILWAY_SAMPLE_M);
      appendSaggingWire(wires, { path: curve, profile: wireProfile, fromY: previousMessenger, toY: messenger, sag: CATENARY_SAG_M });
    }
    previous = mast;
    previousMessenger = messenger;
  }
}

/** Section balayée d'un seul rail : un fil d'acier en léger relief. Fonction pure du nuancier. */
export function railProfileFor(C = defaultTheme.furniture.colors) {
  return [
    { across: -0.07, up: 0.1, color: C.rock },
    { across: -0.03, up: 0.22, color: C.steelDark },
    { across: 0.03, up: 0.22, color: C.steelDark },
    { across: 0.07, up: 0.1, color: C.rock },
  ];
}

/** Les suites de points d'une voie que le lot bâtit. */
function runsInLot(path, lot) {
  if (lot.whole) return [path];
  const runs = [];
  let run = null;
  for (const p of path) {
    if (!lot.covers(p.x, p.z, RAIL_MARGIN_M)) { run = null; continue; }
    if (!run) runs.push(run = []);
    run.push(p);
  }
  return runs.filter((points) => points.length > 1);
}

export class RailwayLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble Instance `TerrainBubble`.
   */
  constructor({ THREE, scene, bubble, theme = defaultTheme }) {
    this.THREE = THREE;
    this.theme = theme;
    this.scene = scene;
    this.bubble = bubble;
    this.disposed = false;
    this.railProfile = railProfileFor(theme.furniture.colors);
    this.wireProfile = catenaryWireProfile(theme.furniture.colors);

    // Ballast texturé comme une chaussée (revêtement `ballast` du thème, sans accotement ni ligne peinte).
    const canvas = createRoadCanvas(
      { width: RAILWAY_BALLAST_HALF_M * 2, texture: 64, surface: 'ballast' },
      theme.roads
    );
    this.ballastTexture = new THREE.CanvasTexture(canvas);
    this.ballastTexture.colorSpace = THREE.SRGBColorSpace;
    this.ballastTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.ballastTexture.wrapT = THREE.RepeatWrapping;
    this.ballastTexture.anisotropy = 8;
    this.ballastMaterial = new THREE.MeshLambertMaterial({
      map: this.ballastTexture,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.ballastMaterial.name = 'railway-ballast';

    // Celle du mobilier : un programme GPU partagé.
    this.railMaterial = createFurnitureMaterial(THREE);
    this.railMaterial.name = 'railway-rail';

    this.group = new THREE.Group();
    this.group.name = 'railway';
    scene.add(this.group);

    this.ballastMesh = null;
    this.ballastGeometry = null;
    this.railMesh = null;
    this.railGeometry = null;
    this.catenaryMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.catenaryMaterial.name = 'railway-catenary';
    this.catenaryMesh = null;
    this.count = 0;
    this._anchor = null;
    this._frame = null;
    this._cut = new KeptCut();

    /** Emprise ferroviaire, au même format que celle des routes (`RoadIndex`). @type {Object|null} */
    this.index = null;
    /** Voies parcourues par les trains, altitude du sol comprise. @type {Array<Array<{x,y,z}>>} */
    this.tracks = [];
  }

  /**
   * Part d'un rectangle sur laquelle la voie a quelque chose à dire — même
   * contrat que `RoadNetwork.knownCoverageOf`, avec le rayon effectivement
   * parcouru (voir `rebuild`).
   */
  knownCoverageOf(minX, minZ, maxX, maxZ) {
    if (this._frame !== this.bubble?.frame) return 0;
    const radius = reachedRadius(Math.min(RAILWAY_RADIUS_M, this.bubble?.radiusMeters || RAILWAY_RADIUS_M), this.bubble);
    return knownCoverage(minX, minZ, maxX, maxZ, this._anchor, radius);
  }

  /**
   * Reconstruit la voie depuis les tuiles déjà décodées.
   * @returns {boolean} vrai si quelque chose a été posé.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  *rebuildSteps(source, tiles, here) {
    if (this.disposed || !this.bubble?.frame || !source) return false;

    const radius = reachedRadius(Math.min(RAILWAY_RADIUS_M, this.bubble.radiusMeters || RAILWAY_RADIUS_M), this.bubble);
    const { origin, scale, zoom } = this.bubble.frame;
    const sampleElevation = (x, z) =>
      this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale + RAILWAY_LIFT_M;

    // Le long d'un tracé, l'entaille des chaussées est reprise de la relève précédente.
    const kept = this._cut;
    kept.begin(this.bubble);
    const sampleAlong = (x, z) =>
      this.bubble.surfaceElevationAtLocal(x, z, 0, kept) * this.bubble.verticalScale + RAILWAY_LIFT_M;

    const ballastBuffer = createRibbonBuffer();
    const railBuffer = createProfileBuffer();
    /** @type {Array<{path: Array, halfWidth: number}>} pour l'index de corridor. */
    const segments = [];
    const mainLines = [];
    const colors = this.theme.furniture.colors;
    const masts = new Kit(colors);

    const found = [];
    yield* source.forEachFeatureSteps(RAILWAY_SOURCE_LAYER, tiles, (geometry, properties) => {
      if (properties.class !== 'rail') return;
      // Un tunnel n'a rien à faire en surface (un pont, faute de tablier
      // modélisé, suit simplement le terrain comme le reste de la voie).
      if (properties.brunnel === 'tunnel') return;

      const lines =
        geometry.type === 'LineString'
          ? [geometry.coordinates]
          : geometry.type === 'MultiLineString'
            ? geometry.coordinates
            : [];

      for (const line of lines) {
        if (!Array.isArray(line) || line.length < 2) continue;
        const local = [];
        for (const [lng, lat] of line) {
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
          local.push({
            x: (lngToTileX(lng, zoom) - origin.x) * scale,
            z: (latToTileY(lat, zoom) - origin.y) * scale,
          });
        }
        if (local.length < 2) continue;
        if (!local.some((p) => Math.hypot(p.x - here.x, p.z - here.z) <= radius)) continue;

        found.push({ local, service: properties.service });
      }
    }, (properties) => properties.class === 'rail' && properties.brunnel !== 'tunnel');

    for (const { local, service } of found) {
      yield;
      const whole = resamplePath(local, RAILWAY_SAMPLE_M);
      if (whole.length < 2) continue;
      for (const path of runsInLot(whole, lotOf(this.bubble))) {
        kept.open(path);
        appendRibbon(ballastBuffer, {
          path,
          halfWidth: RAILWAY_BALLAST_HALF_M,
          sampleElevation: sampleAlong,
          textureLength: ROAD_TEXTURE_LENGTH,
          level: false, // suit le terrain point par point, voir l'en-tête
        });

        const frames = pathFrames(path);
        for (const side of [-1, 1]) {
          const rail = path.map((p, r) => ({
            x: p.x + frames[r * 4 + 2] * side * RAILWAY_GAUGE_HALF_M,
            z: p.z + frames[r * 4 + 3] * side * RAILWAY_GAUGE_HALF_M,
          }));
          appendProfile(railBuffer, {
            path: rail,
            profile: this.railProfile,
            sampleElevation: sampleAlong,
            closed: true,
          });
        }
      }

      segments.push({ path: whole, halfWidth: RAILWAY_BALLAST_HALF_M });
      if (!service) {
        mainLines.push({ profile: 'rail', halfWidth: RAILWAY_BALLAST_HALF_M, points: local });
      }
    }

    // Plafond à la construction ; la marge réelle se choisit par requête (voir `RoadIndex.query`).
    const index = segments.length > 0 ? new RoadIndex(segments, { margin: ROAD_INDEX_MARGIN_M }) : null;
    const tracks = [];
    for (const chain of mergeRoadLines(mainLines).chains) {
      const track = resamplePath(chain.points, RAILWAY_SAMPLE_M);
      if (track.length < 2) continue;
      yield;
      kept.open(track);
      const heights = track.map((p) => sampleAlong(p.x, p.z));
      appendCatenary(masts, railBuffer, chain.points, track, sampleElevation, colors, this.wireProfile, this.bubble.frame, index, heights);
      tracks.push(track.map((p, i) => ({ x: p.x, y: heights[i], z: p.z })));
    }

    const ballast = yield* ribbonProfileGeometrySteps(this.THREE, ballastBuffer);
    const rails = yield* coloredProfileGeometrySteps(this.THREE, railBuffer);
    kept.commit();
    this.count = ballastBuffer.indices.length / 3;
    this.index = index;
    this.tracks = tracks;
    this._apply(ballast, rails);
    this._applyCatenary(masts);
    this._anchor = { x: here.x, z: here.z };
    this._frame = this.bubble.frame;
    return this.count > 0;
  }

  _apply(ballastGeometry, railGeometry) {
    const { THREE } = this;
    for (const geometry of [ballastGeometry, railGeometry]) if (geometry) setBlocksInOrder(geometry);

    if (!ballastGeometry) {
      if (this.ballastMesh) {
        this.group.remove(this.ballastMesh);
        this.ballastMesh.geometry.dispose();
        this.ballastMesh = null;
      }
      this.ballastGeometry = null;
    } else if (this.ballastMesh) {
      this.ballastMesh.geometry.dispose();
      this.ballastMesh.geometry = ballastGeometry;
      this.ballastGeometry = ballastGeometry;
    } else {
      this.ballastMesh = new THREE.Mesh(ballastGeometry, this.ballastMaterial);
      this.ballastMesh.name = 'railway';
      drawVisibleBlocks(THREE, this.ballastMesh);
      this.ballastMesh.matrixAutoUpdate = false;
      this.ballastMesh.updateMatrix();
      this.group.add(this.ballastMesh);
      this.ballastGeometry = ballastGeometry;
    }

    if (!railGeometry) {
      if (this.railMesh) {
        this.group.remove(this.railMesh);
        this.railMesh.geometry.dispose();
        this.railMesh = null;
      }
      this.railGeometry = null;
    } else if (this.railMesh) {
      this.railMesh.geometry.dispose();
      this.railMesh.geometry = railGeometry;
      this.railGeometry = railGeometry;
    } else {
      this.railMesh = new THREE.Mesh(railGeometry, this.railMaterial);
      this.railMesh.name = 'railway';
      drawVisibleBlocks(THREE, this.railMesh);
      this.railMesh.matrixAutoUpdate = false;
      this.railMesh.updateMatrix();
      this.group.add(this.railMesh);
      this.railGeometry = railGeometry;
    }
  }

  _applyCatenary(kit) {
    if (this.catenaryMesh) {
      this.group.remove(this.catenaryMesh);
      this.catenaryMesh.geometry.dispose();
      this.catenaryMesh = null;
    }
    if (kit.vertexCount === 0) return;
    this.catenaryMesh = new this.THREE.Mesh(setBlocksInOrder(kit.toGeometry(this.THREE, 'railway-catenary')), this.catenaryMaterial);
    drawVisibleBlocks(this.THREE, this.catenaryMesh);
    this.catenaryMesh.name = 'railway-catenary';
    this.catenaryMesh.matrixAutoUpdate = false;
    this.catenaryMesh.updateMatrix();
    this.group.add(this.catenaryMesh);
  }

  dispose() {
    this.disposed = true;
    this._cut?.clear();
    this.catenaryMesh?.geometry.dispose();
    this.catenaryMaterial.dispose();
    this.catenaryMesh = null;
    this.ballastMesh?.geometry.dispose();
    this.railMesh?.geometry.dispose();
    this.ballastMaterial.dispose();
    this.railMaterial.dispose();
    this.ballastTexture.dispose();
    this.scene.remove(this.group);
    this.ballastMesh = null;
    this.railMesh = null;
    this.ballastGeometry = null;
    this.railGeometry = null;
  }
}
