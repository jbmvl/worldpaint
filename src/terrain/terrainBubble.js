import { GenerationBudget } from '../core/generationBudget.js';
import { finishGeneration } from '../core/generationSteps.js';
/*
 * terrainBubble — la « bulle » de terrain qui suit l'observateur. Bloc carré
 * de tuiles centré sur l'observateur (geometry clipmap, Losasso & Hoppe,
 * SIGGRAPH 2004), rechargé tuile par tuile au franchissement d'une frontière.
 *
 * Ne porte que le relief : transforme le MNT en mailles, répond aux
 * questions d'altitude. Ce qui se pose dessus est décidé ailleurs
 * (`worldComposer`). Normales calculées analytiquement depuis le champ
 * d'altitude (pas `computeVertexNormals()`), pour un gradient continu d'une
 * tuile à l'autre. Les tuiles neuves rendent la main entre deux maillages
 * après le budget CPU ; les changements de finesse passent par la file.
 *
 * Le relief lu reçoit, dans cet ordre : les niveaux de l’eau
 * (`setWaterRelief`), puis les terrassements locaux des franchissements
 * (remblais et tranchées), puis le terrassement des chaussées (`setRoadCut` —
 * une route est taillée dans le versant, et son remblai relevé sous elle là où
 * aucun mur ne la tient). Ce sont des fonctions pures de la position au sol,
 * donc les tuiles voisines s'accordent au bord sans se consulter.
 * Le fond plat du déblai ne peut pas être plus étroit qu'une maille, sans quoi
 * aucun sommet n'y tombe et le triangle enjambe la chaussée (`cutBenchM`).
 * Chaque sommet porte aussi le masque du relief contraint (`roadMask`) :
 * ce que `terrainMaterial.js` ajoute après coup à la position — le grain low
 * poly — doit s'y éteindre, sans quoi il recreuserait par-dessus une chaussée
 * qu'on vient de tailler pour elle, ou rebosseler une nappe d’eau.
 *
 * Les niveaux de l’eau corrigent le terrain naturel avant les terrassements. La matière reste portée par le terrain commun ;
 * les lectures CPU et les sommets partagent la même correction (`waterRelief`).
 *
 * Le MNT porte son propre zoom, réglé sur la résolution de sa source et non
 * sur la finesse de la maille. La bulle convertit donc ses coordonnées de
 * tuile chaque fois qu'elle le lit (`_sample`) ou le charge (`_demTiles`).
 */

import { meshSupport } from './meshSupport.js';
import { CutFingerprint } from './cutFingerprint.js';
import { ROCK_FILL_FLAG, markRockFill } from './rockFill.js';
import {
  createGroundFrame,
  tilesAround,
  tilesCovering,
  tileKey,
  lngLatToTile,
  tileSizeMeters,
} from '../core/tileMath.js';
import { REACH_MARGIN, REACH_MARGIN_M, decorStepFor } from '../core/decorReach.js';
import { drawVisibleBlocks, gridBlocks, gridBoxes, setBlocks } from '../layers/visibleBlocks.js';
import { DEM_TILE_PIXELS } from '../core/elevationField.js';
import { TerrainMaterialFactory } from './terrainMaterial.js';
import { mouthsPierce } from './tunnelMouths.js';
import { defaultTheme } from '../themes/default.js';
import {
  cutElevationAt,
  fillElevationAt,
  EARTH_ROAD_WINDOW_M,
  PATH_EARTHWORK_MAX_M,
  cutBenchAt,
  roadCutMaskAt,
  ROAD_CUT_M,
  ROAD_CUT_BLEND_M,
  ROAD_CUT_MAX_RING,
} from './roadCut.js';

/**
 * Rang de dessin du sol : après les chaussées (rangs 1 à 12, `roadNetwork`) et
 * tout ce qui est opaque au rang 0. Sa matière est la plus chère de l'image ;
 * dessinée en dernier, elle n'est calculée que là où rien ne la cache.
 */
const TERRAIN_RENDER_ORDER = 20;
/** Côté d'un bloc de dessin (`visibleBlocks`), en mailles : cinquante mètres sur la tuile centrale. */
const BLOCK_CELLS = 12;

/** Au-delà, l'approximation métrique du repère local dérive : on ré-ancre. */
const REANCHOR_DISTANCE_M = 20000;
/** Temps CPU par image accordé à la reconstruction d'une tuile en file. */
const TERRAIN_REBUILD_BUDGET_MS = 4;

/** En deçà, deux arêtes d'un même tracé sont à égale distance d'un point. */
const EDGE_TIE_M = 0.01;
/** Côté du carré de sommets dont l'altitude est gardée (`_vertexSample`) : une puissance de deux. */
const VERTEX_SIDE = 64;
/** Marque d'une arête remplacée par sa voisine plus proche (`_roadCutWithMask`). */
const SKIPPED = -1e9;
/** Réserves des lectures par point, lues aussitôt écrites : le terrain en fait cinq par sommet. */
const WATER_AT = { elevation: 0, mask: 0, inWater: false };
const EARTH_AT = { elevation: 0, mask: 0, supported: false };
const CUT_AT = { elevation: 0, mask: 0 };

/**
 * L'arête la plus proche parmi celles d'un même tronçon, de `from` à `to` : le
 * relevé les range à la suite (`RoadIndex.collect`). Au droit d'un sommet du
 * tracé — là où chaque section de bordure lit le sol — deux arêtes sont à
 * égale distance : la première du tracé l'emporte, sinon l'arrondi déciderait
 * de la fenêtre où se lit le remblai.
 */
function nearestEdge({ rows, distances }, from, to) {
  if (to - from === 1) return from;
  let least = distances[from];
  for (let j = from + 1; j < to; j++) if (distances[j] < least) least = distances[j];
  let nearest = -1;
  for (let j = from; j < to; j++) {
    if (distances[j] <= least + EDGE_TIE_M && (nearest < 0 || rows[j] < rows[nearest])) nearest = j;
  }
  return nearest;
}

export class TerrainBubble {
  /**
   * @param {Object} options
   * @param {Object} options.THREE           Module three.js (importé dynamiquement).
   * @param {Object} options.scene           Scène d'accueil.
   * @param {Object} options.elevation       Instance `ElevationField`.
   * @param {number} options.zoom            Zoom des tuiles.
   * @param {number} [options.blockSize]     Côté du bloc, en tuiles (impair).
   * @param {number[]} [options.segmentsByRing] Mailles par tuile et par côté,
   *        anneau par anneau. Le bord commun à deux finesses est rééchantillonné
   *        sur la plus grossière (`_buildMesh`), quel que soit leur rapport.
   * @param {number} [options.verticalScale] Exagération du relief (1 = réel).
   * @param {Object} [options.groundClass] Instance `GroundClassMap`, transmise
   *        au matériau : c'est elle qui décide la matière du sol.
   * @param {boolean} [options.edgeVisible] Vrai quand le brouillard ne cache plus
   *        le bord du bloc (relief lointain) : le MNT se charge alors jusqu'à
   *        ce que lisent les normales de ce bord.
   */
  constructor({
    THREE,
    scene,
    elevation,
    zoom,
    blockSize = 9,
    segmentsByRing = [192, 96, 48],
    verticalScale = 1,
    groundClass = null,
    theme = defaultTheme,
    reach = Infinity,
    edgeVisible = false,
    generation = null,
  }) {
    this.generation = generation;
    this.THREE = THREE;
    /** Marge de MNT chargée autour du bloc, en tuiles : celle que lisent les normales de son bord. */
    this._demMargin = edgeVisible ? 2 / (DEM_TILE_PIXELS * Math.pow(2, elevation.zoom - zoom)) : 0;
    this.scene = scene;
    this.elevation = elevation;
    this.zoom = zoom;
    /** Coordonnées de tuile de la bulle → celles du MNT. */
    this._demScale = Math.pow(2, elevation.zoom - zoom);
    this.blockSize = blockSize % 2 === 0 ? blockSize + 1 : blockSize;
    this.segmentsByRing = segmentsByRing;
    this.verticalScale = verticalScale;
    /** Portée du monde autour de l'observateur, en mètres (`createWorld({ reach })`, `setReach`). */
    this._reach = Number.isFinite(reach) && reach > 0 ? reach : Infinity;
    /** Rayon du détail que laisse la densité du lieu (`setDetailBudgetRadius`). */
    this._budgetRadius = Infinity;
    /** Rayon fixe des objets, choisi par l'application (`detail.radius`) : le terrain n'y est pas borné. */
    this._detailRadius = Infinity;
    /** Disque de la portée autour du dernier centre, `null` sans portée : le déblai s'y limite. */
    /** Résumé du déblai publié (`CutFingerprint`), fait à la première tuile creusée. */
    this._fingerprint = null;
    this._reachDisc = null;

    this.group = new THREE.Group();
    this.group.name = 'terrain-bubble';
    scene.add(this.group);

    /** @type {Map<string, Object>} tuiles montées */
    this.tiles = new Map();
    this.frame = null;
    this.disposed = false;
    this._abort = new AbortController();
    this._centerTile = null;
    /** Incrémenté à chaque recentrage : sert à ignorer les chargements périmés. */
    this._generation = 0;
    /** @type {string[]} tuiles dont la finesse a changé, à recoudre. */
    this._rebuildQueue = [];
    this._pendingBuild = null;

    /**
     * Numéro de surface, incrémenté chaque fois que la maille de terrain a
     * fini de changer de finesse — signal qu'attendent l'eau et les routes,
     * qui posent quelque chose sur le sol et gardent le résultat. Sans lui,
     * une tuile qui se rapproche voit sa maille s'affiner et le terrain
     * monter localement, recouvrant une nappe calculée sur l'ancienne résolution.
     */
    this._surfaceGeneration = 0;
    /** Vrai dès qu'une maille a changé de finesse, tant que la file n'est pas vide. */
    this._surfaceDirty = false;

    this._rockLook = theme.terrain;
    this.materials = new TerrainMaterialFactory({
      THREE,
      groundClass,
      look: theme.terrain,
      soils: theme.soils,
      stones: theme.stones,
      surfaces: theme.surfaces,
      streets: theme.streets,
    });

    /** Bouches de tunnel publiées (`setTunnelMouths`). */
    this._mouths = [];
    // Fait compiler la matière percée avec le décor, dès qu'une bouche est publiée : sans tunnel,
    // elle ne coûte pas un programme de plus au chargement.
    const empty = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['roadMask', 1]]) {
      empty.setAttribute(name, new THREE.BufferAttribute(new Float32Array(size * 3), size));
    }
    this._piercedWarm = new THREE.Mesh(empty, this.materials.piercedMaterial);
    this._piercedWarm.name = 'terrain-pierced-warmup';
    // `compile` prépare aussi les maillages cachés : aucun appel de dessin ensuite.
    this._piercedWarm.visible = false;
    this._piercedWarm.receiveShadow = true;

    /** Index des chaussées construites (`RoadIndex`), ou `null` — voir `setRoadCut`. */
    this._roadCut = null;
    /** Index des chemins de terre, grain éteint sans déblai — voir `setRoadCut`. */
    /** Dalles de carrefour (`JunctionAreas`), ou `null` — elles s'entaillent aussi. */
    this._junctions = null;
    /** Incrémenté à chaque publication d'index : périme les mailles déjà creusées. */
    this._cutGeneration = 0;

    this._waterRelief = null;
    this._waterGeneration = 0;
    /** Toits pris pour du relief (`RoofCut`), ou `null` — voir `setRoofCut`. */
    this._roofCut = null;
    this._roofGeneration = 0;
  }

  /**
   * Finesse de maille d'une tuile, d'après son anneau. L'anneau central
   * descend à ~4,4 m, les anneaux suivants relâchent. La maille est plus fine
   * que la grille du MNT : entre deux pixels d'altitude, ce que porte le
   * sommet est l'interpolation, pas une mesure.
   */
  segmentsForRing(ring) {
    const list = this.segmentsByRing;
    return list[Math.min(Math.max(0, ring), list.length - 1)];
  }

  /** Anneau d'une tuile dans le bloc courant. */
  ringOf(x, y) {
    if (!this._centerTile) return this.segmentsByRing.length - 1;
    return Math.max(Math.abs(x - this._centerTile.x), Math.abs(y - this._centerTile.y));
  }

  /** Finesse de maille d'une tuile donnée. */
  segmentsForTile(x, y) {
    return this.segmentsForRing(this.ringOf(x, y));
  }

  /**
   * Largeur du fond plat de l'entaille, en mètres — la cote que tout ce qui
   * borde une chaussée doit lire (`roadCut.cutBenchAt`). Tirée de la maille la
   * plus grossière qui soit creusée, donc constante tant que la bulle l'est.
   */
  get cutBenchM() {
    if (!this.frame) return cutBenchAt(0);
    return cutBenchAt(this.frame.scale / this.segmentsForRing(ROAD_CUT_MAX_RING));
  }

  /** Numéro de la surface affichée. Change quand la maille a fini de se réajuster, pas pendant que la file se draine. */
  get surfaceGeneration() {
    return this._surfaceGeneration;
  }

  /**
   * Clôt un réajustement de finesse : la file est vide, la surface est
   * stable, ceux qui posent dessus peuvent se refaire une fois.
   */
  _settleSurface() {
    if (!this._surfaceDirty || this._rebuildQueue.length > 0) return;
    this._surfaceDirty = false;
    this._surfaceGeneration++;
  }

  /**
   * Finesse où le sol se lit en ce moment, par tuile (0 : pas encore levée).
   * Elle suit la bulle aussitôt, quand la maille affichée la rattrape par la
   * file : c'est elle, pas la maille, qui dit sur quoi un décor s'est posé.
   */
  surfaceFineness() {
    return new Map([...this.tiles.values()].map((tile) => [tile.key, tile.mesh ? this.segmentsForTile(tile.x, tile.y) : 0]));
  }

  /** Où un relevé de `surfaceFineness` n'est plus vrai, en emprises locales `{minX, maxX, minZ, maxZ}`. */
  surfaceMovedSince(fineness) {
    const { origin, scale } = this.frame;
    const now = this.surfaceFineness();
    return [...this.tiles.values()].filter(({ key }) => now.get(key) !== fineness.get(key)).map(({ x, y }) => {
      const minX = (x - origin.x) * scale, minZ = (y - origin.y) * scale;
      return { minX, maxX: minX + scale, minZ, maxZ: minZ + scale };
    });
  }

  /**
   * Portée demandée au décor, en mètres, ou `Infinity` : les couches la
   * combinent à leur propre rayon par `Math.min`, sans jamais l'étendre.
   */
  get reachMeters() {
    return this._reach;
  }

  /**
   * Change la portée ; le prochain `setCenter` monte les tuiles qu'elle gagne
   * et démonte celles qu'elle perd, même sans changer de tuile centrale.
   */
  setReach(reach) {
    this._reach = Number.isFinite(reach) && reach > 0 ? reach : Infinity;
    if (!Number.isFinite(this._reach)) this._reachDisc = null;
    this._centerTile = null;
  }

  /** Portée des couches du décor : la plus courte de la portée, du rayon du budget et du rayon fixe des objets. */
  get decorReachMeters() {
    return Math.min(this._reach, this._budgetRadius, this._detailRadius);
  }

  /**
   * Portée du semis des arbres : la portée et le rayon fixe des objets, pas le
   * budget de murs, qui ne compte que le bâti.
   */
  get sowingReachMeters() {
    return Math.min(this._reach, this._detailRadius);
  }

  /** Rayon fixe des objets (`detail.radius`), `Infinity` sans. */
  get detailRadiusMeters() {
    return this._detailRadius;
  }

  /** Pose le rayon fixe des objets ; `null` le lève. Prend effet à la prochaine relève du décor. */
  setDetailRadius(radius) {
    this._detailRadius = Number.isFinite(radius) && radius > 0 ? radius : Infinity;
  }

  /** Rayon que la densité du lieu laisse au détail (`budgetedRadius`), posé avant chaque reconstruction du décor. */
  setDetailBudgetRadius(radius) {
    this._budgetRadius = radius > 0 ? radius : Infinity;
  }

  /** Déplacement de l'observateur avant de refaire le décor : il se resserre avec la portée des couches. */
  get decorStepMeters() {
    return decorStepFor(this.decorReachMeters);
  }

  /** Tuile sous l'observateur `{ x, y }`, ou `null` avant le premier centrage. */
  get centerTile() {
    return this._centerTile;
  }

  /** Rayon approximatif de la bulle, en mètres. */
  get radiusMeters() {
    if (!this.frame) return 0;
    return (this.blockSize / 2) * this.frame.scale;
  }

  /**
   * Positionne (ou repositionne) la bulle autour d'un point géographique.
   * Idempotent : ne fait rien tant que l'observateur reste dans la tuile centrale.
   * @param {Object} [options]
   * @param {boolean} [options.meshes] Faux : les tuiles neuves attendent dans
   *        la file au lieu d'être maillées tout de suite — pour qui refait le
   *        décor aussitôt, dont le déblai les remaillerait de toute façon.
   * @param {number} [options.budgetMs] Temps CPU entre deux pauses.
   * @param {Function} [options.pause] Façon de céder la main (`GenerationBudget`).
   * @returns {Promise<boolean>} vrai si la bulle a bougé.
   */
  async setCenter(lng, lat, { meshes = true, budgetMs, pause: pauseWith } = {}) {
    if (this.disposed) return false;

    const t = lngLatToTile(lng, lat, this.zoom);
    const cx = Math.floor(t.x);
    const cy = Math.floor(t.y);

    const needsFrame = !this.frame || this._frameTooFar(lng, lat);
    if (needsFrame) {
      this._clearTiles();
      this.frame = createGroundFrame(lng, lat, this.zoom);
      this.materials?.setFrame(this.frame);
      this._waterRelief = null;
      this._roofCut = null;
    }
    if (Number.isFinite(this._reach)) {
      const here = this.frame.toLocal(lng, lat);
      const radius = this._reach * REACH_MARGIN + REACH_MARGIN_M;
      this._reachDisc = { x: here.x, z: here.z, radius2: radius * radius };
    }
    const sameTile = !needsFrame && this._centerTile && this._centerTile.x === cx && this._centerTile.y === cy;
    // Sans portée, le bloc ne dépend que de la tuile centrale ; avec, il suit l'observateur dans sa tuile.
    if (sameTile && !Number.isFinite(this._reach)) return false;
    const wanted = this._withinReach(tilesAround(t.x, t.y, this.blockSize, this.zoom), t, lat);
    const wantedKeys = new Set(wanted.map((w) => tileKey(w.z, w.x, w.y)));
    if (sameTile && wantedKeys.size === this.tiles.size && wanted.every((w) => this.tiles.has(tileKey(w.z, w.x, w.y)))) {
      return false;
    }
    this._centerTile = { x: cx, y: cy };

    const generation = ++this._generation;

    // Démonte ce qui sort de la bulle.
    for (const [key, tile] of this.tiles) {
      if (!wantedKeys.has(key)) {
        this._disposeTile(tile);
        this.tiles.delete(key);
      }
    }

    // Enregistre les nouvelles tuiles (anneau mis à jour pour les anciennes).
    for (const w of wanted) {
      const key = tileKey(w.z, w.x, w.y);
      const existing = this.tiles.get(key);
      if (existing) {
        existing.ring = w.ring;
        continue;
      }
      this.tiles.set(key, { key, x: w.x, y: w.y, ring: w.ring, mesh: null, edgeIncomplete: true });
    }

    // Le relief d'abord : une maille construite sans ses voisines aurait des
    // bords faux. Le MNT étant plus grossier, plusieurs tuiles de la bulle
    // tombent dans la même : on dédoublonne sans défaire l'ordre de
    // `tilesAround`, qui sert d'abord ce que l'observateur a sous les roues.
    const demTiles = new Map();
    for (const w of wanted) {
      // Borné par une portée, le bord du bloc est hors champ : pas de marge.
      const m = Number.isFinite(this._reach) ? 0 : this._demMargin;
      for (const d of this._demTiles(w.x - m, w.y - m, 1 + 2 * m)) {
        const key = tileKey(d.z, d.x, d.y);
        if (!demTiles.has(key)) demTiles.set(key, d);
      }
    }
    await Promise.all(
      [...demTiles.values()].map((d) => this.elevation.load(d.x, d.y, this._abort.signal))
    );
    if (this.disposed || generation !== this._generation) return true;

    // Une tuile sans géométrie est construite tout de suite ; une tuile dont
    // seule la finesse a changé garde la sienne et passe par la file.
    this._rebuildQueue.length = 0;
    this._cancelPendingBuild();
    const budget = new GenerationBudget({ ...(budgetMs ? { milliseconds: budgetMs } : {}), ...(pauseWith ? { pause: pauseWith } : {}), gate: this.generation });
    for (const tile of this.tiles.values()) {
      if (!meshes) {
        this._rebuildQueue.push(tile.key);
        continue;
      }
      const now = !tile.mesh || (tile.edgeIncomplete && this._neighboursLoaded(tile.x, tile.y));
      if (!now && this._meshOutdated(tile)) this._rebuildQueue.push(tile.key);
      for (const _ of now ? this._buildMeshSteps(tile) : []) {
        const pause = budget.checkpoint();
        if (pause) await pause;
        if (this.disposed || generation !== this._generation) return true;
      }
      await budget.checkpoint();
      if (this.disposed || generation !== this._generation) return true;
    }

    // Rien à recoudre : la surface est déjà stable, on la clôt tout de suite.
    this._settleSurface();

    return true;
  }

  /**
   * Un monde borné (`reach`) ne monte que les tuiles de terrain qui touchent
   * sa portée, marge comprise : au-delà, le brouillard les cache déjà. Le
   * maillage d'une tuile ne lit que le MNT de ses voisines, pas leur maillage.
   * La tuile centrale reste toujours.
   */
  _withinReach(wanted, t, lat) {
    if (!Number.isFinite(this._reach)) return wanted;
    const span = (this._reach * REACH_MARGIN + REACH_MARGIN_M) / tileSizeMeters(this.zoom, lat);
    const world = Math.pow(2, this.zoom);
    const cx = Math.floor(t.x);
    const cy = Math.floor(t.y);
    const delta = (a, b) => ((((a - b) % world) + world + world / 2) % world) - world / 2;
    const gap = (offset, at) => Math.max(offset - at, at - (offset + 1), 0);
    return wanted.filter((w) => {
      const fx = t.x - cx;
      const fy = t.y - cy;
      const dx = delta(w.x, cx);
      const dy = w.y - cy;
      return (dx === 0 && dy === 0) || Math.hypot(gap(dx, fx), gap(dy, fy)) <= span;
    });
  }

  _frameTooFar(lng, lat) {
    if (!this.frame) return true;
    const p = this.frame.toLocal(lng, lat);
    return Math.hypot(p.x, p.z) > REANCHOR_DISTANCE_M;
  }

  _neighboursLoaded(x, y) {
    // L'échantillonnage d'un bord lit les pixels d'en face : il faut tout le
    // MNT qui couvre la tuile et ses huit voisines.
    return this._demTiles(x - 1, y - 1, 3).every((d) => this.elevation.has(d.x, d.y));
  }

  /**
   * Un pixel du MNT, en unités de tuile de la bulle : pas du gradient. Lu à
   * chaque maille et non figé, la résolution des tuiles n'étant connue qu'une
   * fois la première décodée.
   */
  get _gradientStep() {
    return 1 / ((this.elevation.tilePixels || DEM_TILE_PIXELS) * this._demScale);
  }

  /**
   * Pas de la pente d'un sommet, en unités de tuile : la maille la plus fine,
   * à tous les anneaux. La pente décide la roche (`vSteep`, `rockFill`) ;
   * prise sur les voisins de maille, elle se moyennait sur 9 m près de
   * l'observateur et sur 36 m au loin, et une paroi changeait de dessin au
   * passage d'un anneau à l'autre. Jamais plus large qu'un pixel du MNT, que
   * la marge chargée autour du bloc couvre.
   */
  get _slopeStep() {
    const finest = this.segmentsByRing?.length ? Math.max(...this.segmentsByRing) : 0;
    return finest > 0 ? Math.min(1 / finest, this._gradientStep) : this._gradientStep;
  }

  /** Tuiles du MNT couvrant `span` tuiles de bulle à partir de (x, y). */
  _demTiles(x, y, span = 1) {
    return tilesCovering(x, y, span, this.zoom, this.elevation.zoom);
  }

  /** Altitude du MNT, en coordonnées de tuile **de la bulle**. */
  _sample(tx, ty, fallback = 0) {
    return this.elevation.sampleTile(tx * this._demScale, ty * this._demScale, fallback);
  }

  /**
   * `_sample` au sommet (i, j) d'une maille à `n` cellules par tuile. Le décor
   * relit les mêmes sommets d'un point au suivant et d'un calque à l'autre : les
   * derniers lus sont gardés, en double précision, tant que le MNT n'a pas bougé.
   */
  _vertexSample(i, j, n, fallback) {
    const tx = i / n, ty = j / n;
    const { elevation } = this;
    // Une source sans révision ne dit pas quand elle change.
    if (elevation?.revision == null) return this._sample(tx, ty, fallback);
    const known = (this._vertices ??= { source: null, revision: 0, at: new Float64Array(VERTEX_SIDE * VERTEX_SIDE * 3) });
    if (known.source !== elevation || known.revision !== elevation.revision) {
      known.at.fill(NaN);
      known.source = elevation;
      known.revision = elevation.revision;
    }
    const { at } = known;
    const slot = ((j & (VERTEX_SIDE - 1)) * VERTEX_SIDE + (i & (VERTEX_SIDE - 1))) * 3;
    if (at[slot] === tx && at[slot + 1] === ty) return at[slot + 2];
    const height = this._sample(tx, ty, NaN);
    // MNT absent : la réponse dépend de l'appelant, elle ne se garde pas.
    if (height !== height) return fallback;
    at[slot] = tx;
    at[slot + 1] = ty;
    at[slot + 2] = height;
    return height;
  }

  /** Altitude brute du MNT sous un point géographique, en mètres. */
  getElevation(lng, lat, fallback = 0) {
    const t = lngLatToTile(lng, lat, this.zoom);
    return this._sample(t.x, t.y, fallback);
  }

  /**
   * Altitude de la surface effectivement affichée, et non du MNT continu (un
   * objet posé sur le MNT continu flotterait au-dessus des bosses). Interpole
   * entre les mêmes sommets que ceux de la maille.
   *
   * @param {number} tx Abscisse de tuile fractionnaire.
   * @param {number} ty Ordonnée de tuile fractionnaire.
   */
  surfaceElevationAtTile(tx, ty, fallback = 0) {
    // Reste un écart résiduel dans la bande de mailles collée à une frontière
    // d'anneau, recousue à la résolution du voisin (`_buildMesh`) : quelques
    // centimètres, absorbés par le lissage longitudinal des rubans.
    const n = this.segmentsForTile(Math.floor(tx), Math.floor(ty));
    const gx = tx * n;
    const gy = ty * n;
    const i0 = Math.floor(gx);
    const j0 = Math.floor(gy);
    const fx = gx - i0;
    const fy = gy - j0;

    const a = this._vertexSample(i0, j0, n, fallback);
    const b = this._vertexSample(i0 + 1, j0, n, fallback);
    const c = this._vertexSample(i0, j0 + 1, n, fallback);
    const d = this._vertexSample(i0 + 1, j0 + 1, n, fallback);

    const top = a + (b - a) * fx;
    const bottom = c + (d - c) * fx;
    return top + (bottom - top) * fy;
  }

  /** Appui sur la géométrie chargée, en mètres de scène, hors déplacement GPU. */
  plantSupportTiles(x, z, radius) {
    const selected = [];
    for (const tile of this.tiles.values()) {
      const geometry = tile.mesh?.geometry;
      if (!geometry) continue;
      const p = geometry.attributes.position.array;
      const size = p[tile.segments * 3] - p[0];
      if (x+radius < p[0] || x-radius > p[0]+size || z+radius < p[2] || z-radius > p[2]+size) continue;
      selected.push({ key: tile.key, geometry, segments: tile.segments, size });
    }
    return selected;
  }

  renderedSupportAtLocal(x, z, out = {}) {
    if (!this.frame) return null;
    const { origin, scale } = this.frame;
    const tx = Math.floor(origin.x + x / scale), tz = Math.floor(origin.y + z / scale);
    const tile = this.tiles.get(tileKey(this.zoom, tx, tz));
    return meshSupport(tile?.mesh?.geometry, tile?.segments,
      (tx-origin.x)*scale, (tz-origin.y)*scale, scale, x, z, out);
  }

  /**
   * Idem, à partir de coordonnées métriques locales, déblai compris — c'est
   * cette variante que tout le décor doit employer. Le calcul des
   * plate-formes de chaussée passe par `naturalElevationAtLocal` : le
   * déblai dérive de la plate-forme, pas l'inverse.
   */
  surfaceElevationAtLocal(x, z, fallback = 0, kept = null) {
    if (!this.frame) return fallback;
    return this.cutElevation(x, z, this.rawSurfaceElevationAtLocal(x, z, fallback), kept);
  }

  /**
   * Altitude du MNT telle que lue, sans toit retiré, niveau d'eau ni déblai.
   */
  rawSurfaceElevationAtLocal(x, z, fallback = 0) {
    if (!this.frame) return fallback;
    const { origin, scale } = this.frame;
    return this.surfaceElevationAtTile(origin.x + x / scale, origin.y + z / scale, fallback);
  }

  /**
   * Altitude du MNT continu, indépendante de l'anneau et donc de l'observateur :
   * celle qu'un tirage ancré au sol peut lire.
   */
  demElevationAtLocal(x, z, fallback = 0) {
    if (!this.frame) return fallback;
    const { origin, scale } = this.frame;
    return this._sample(origin.x + x / scale, origin.y + z / scale, fallback);
  }

  /**
   * Terrain naturel : le MNT, toits retirés et niveaux d’eau compris, **avant**
   * déblai. C'est sur lui que se dressent les plates-formes.
   */
  naturalElevationAtLocal(x, z, fallback = 0) {
    const raw = this.rawSurfaceElevationAtLocal(x, z, fallback);
    return this._naturalAt(x, z, raw);
  }

  /**
   * Publie l'emprise des chaussées et remet en file les tuiles à entailler. Les
   * tuiles passent par la file drainée une par image, sinon recreuser toutes
   * les mailles d'un coup produirait un à-coup net.
   *
   * Deux choses à entailler, et non une seule : les rubans (`index`) et les
   * **dalles de carrefour** (`areas`). Une dalle déborde des rubans qui
   * l'alimentent — ses arcs de raccordement bombent au-delà de leurs rives —,
   * si bien qu'une entaille tirée des seuls rubans laisse le terrain remonter
   * dans les coins d'un carrefour et passer par-dessus sa chaussée. Les deux
   * s'entaillent au même profil, fond plat et raccord compris.
   *
   * @param {Object|null} index Instance `RoadIndex`, ou `null` pour ne rien creuser.
   * @param {Object|null} [areas] Instance `JunctionAreas`, cotes posées.
   * @param {Object|null} [earthworks] Terrassements des franchissements.
   */
  setRoadCut(index, areas = null, earthworks = null) {
    if (this.disposed) return;
    this._roadCut = index || null;
    this._earthworks = earthworks;
    this._junctions = (index && areas) || null;
    this._cutGeneration++;
    this._fingerprint?.settle();
    this._fingerprint = null;
    for (const tile of this.tiles.values()) {
      if (tile.ring > ROAD_CUT_MAX_RING) continue;
      if (!this._rebuildQueue.includes(tile.key)) this._rebuildQueue.push(tile.key);
    }
  }

  /**
   * Altitude entaillée en un point : le terrain descend jusqu'à la
   * plate-forme de la chaussée qui passe là, remonte progressivement ensuite.
   * Ce niveau-ci ne fait que l'interrogation spatiale ; le profil est dans
   * `cutElevationAt`, pur et testé.
   *
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @param {number} raw Altitude naturelle, en mètres (échelle du MNT).
   * @param {Object|null} [kept] `KeptCut` ouvert sur un tracé, qui rend l'entaille déjà connue.
   */
  cutElevation(x, z, raw, kept = null) {
    // Le toit pris pour du relief d'abord : c'est la donnée qu'on corrige.
    const ground = this._roofCut ? this._roofCut.elevationAt(x, z, raw) : raw;
    const water = this._waterRelief?.sample(x, z, ground, WATER_AT);
    const level = water ? water.elevation : ground;
    // Rangée même sous l'eau : le rang d'un point dans son tracé ne dépend pas de la nappe.
    if (kept) return water?.inWater ? kept.skip(level) : kept.at(x, z, level);
    if (water?.inWater) return level;
    return this._roadCutAt(x, z, level);
  }

  /** L'entaille des chaussées au point, terrain naturel à `level` (`KeptCut`). */
  roadCutAt(x, z, level) {
    return this._roadCutAt(x, z, level);
  }

  /** Empreinte du déblai publié, ou `null` tant qu'aucune tuile ne l'a demandée ou si la portée a bougé depuis. */
  get publishedCut() {
    const cut = this._fingerprint;
    return cut && cut.disc === this._reachDisc && cut.frame === this.frame ? cut : null;
  }

  _naturalAt(x, z, raw) {
    const ground = this._roofCut ? this._roofCut.elevationAt(x, z, raw) : raw;
    return this._waterRelief?.elevationAtPoint(x, z, ground) ?? ground;
  }

  setWaterRelief(index) {
    if (this.disposed) return;
    const previous = this._waterRelief;
    if (!previous && !index) return;
    this._waterRelief = index;
    this._waterGeneration++;
    for (const tile of this.tiles.values()) {
      if (!tile.hadWater && !this._waterTouches(tile)) continue;
      if (!this._rebuildQueue.includes(tile.key)) this._rebuildQueue.push(tile.key);
    }
  }

  _waterTouches(tile) {
    if (!this._waterRelief || !this.frame) return false;
    const a = this.frame.tileToLocal(tile.x, tile.y);
    const b = this.frame.tileToLocal(tile.x + 1, tile.y + 1);
    return this._waterRelief.touches(a.x, a.z, b.x, b.z);
  }

  /**
   * Publie les toits pris pour du relief (`RoofCut`), ou `null`. Seules les
   * tuiles touchées, avant ou après, sont périmées.
   */
  setRoofCut(index) {
    if (this.disposed) return;
    const previous = this._roofCut;
    if (!previous && !index) return;
    this._roofCut = index || null;
    this._roofGeneration++;
    for (const tile of this.tiles.values()) {
      if (!tile.hadRoof && !this._roofTouches(tile)) continue;
      if (!this._rebuildQueue.includes(tile.key)) this._rebuildQueue.push(tile.key);
    }
  }

  _roofTouches(tile) {
    if (!this._roofCut || !this.frame) return false;
    const a = this.frame.tileToLocal(tile.x, tile.y);
    const b = this.frame.tileToLocal(tile.x + 1, tile.y + 1);
    return this._roofCut.touches(Math.min(a.x, b.x), Math.min(a.z, b.z), Math.max(a.x, b.x), Math.max(a.z, b.z));
  }

  /**
   * Creuse le déblai d'une chaussée. Profil dans `cutElevationAt`, pur et testé.
   *
   * Plusieurs chaussées et dalles peuvent porter sur un même sommet. Le
   * terrain doit passer sous toutes, donc on retient la plus basse des
   * entailles à portée plutôt que de s'arrêter à la plus proche.
   */
  _roadCutAt(x, z, raw) {
    return this._roadCutWithMask(x, z, raw, CUT_AT).elevation;
  }

  /**
   * Le déblai, et l'emprise routière au même point (`roadCutMaskAt`) — pour
   * que `_buildMesh` puisse éteindre ce qu'il ajoute après coup au sommet
   * (le grain low poly de `terrainMaterial.js`) sans recreuser une seconde
   * fois la chaussée à la main. Une seule interrogation de l'index par
   * sommet ; `_roadCutAt` s'appuie dessus pour garder sa propre signature.
   */
  _roadCutWithMask(x, z, raw, out = {}) {
    out.elevation = raw;
    out.mask = 0;
    // Au-delà de la portée, aucune chaussée n'est posée : rien à creuser.
    const disc = this._reachDisc;
    if (disc && (x - disc.x) ** 2 + (z - disc.z) ** 2 > disc.radius2) return out;
    // La plupart des sommets n'ont rien à portée : l'empreinte le sait déjà.
    if (this.publishedCut?.emptyAt(x, z)) return out;
    let supported = false;
    const ground = raw;
    if (this._earthworks) {
      const earth = this._earthworks.sample(x, z, raw, EARTH_AT);
      raw = out.elevation = earth.elevation;
      out.mask = earth.mask;
      supported = earth.supported;
    }
    const bench = this.cutBenchM;
    const reach = bench + ROAD_CUT_BLEND_M;
    const index = this._roadCut;
    if (!index) return out;

    // Toutes les chaussées à portée, pas la plus proche : en ville, le sommet
    // le plus proche d'une rue tombe souvent dans le fond plat de sa voisine,
    // plus basse, et la corde du terrain passait par-dessus celle-ci. Un
    // sommet dans l'emprise d'une chaussée (`ROAD_CUT_M`) ou dans une dalle
    // ne descend pourtant pas sous elle — sa bordure y est posée : il ne
    // retient que ce qui le recouvre.
    // La dalle n'a pas de demi-largeur : son fond plat se mesure depuis son
    // contour, à sa cote la plus basse sur une diagonale de maille (`bench`),
    // sans quoi la corde du terrain passe au-dessus de ses plis.
    const count = index.collect(x, z, reach);
    const { segments, rows, ts, distances, decks } = index.found;
    // Sans chaussée terrassée à portée — la règle en ville —, les deux passes de remblai n'ont rien à lire.
    let under = false, filling = false;
    for (let i = 0; i < count && !(under && filling); i++) {
      under ||= distances[i] <= segments[i].halfWidth + ROAD_CUT_M && decks[i] === decks[i];
      filling ||= !!segments[i].earthFill;
    }
    // Sous une chaussée, une dalle ne compte que si elle recouvre le point :
    // inutile de mesurer la distance à celles d'à côté.
    const slab = under
      ? this._junctions?.deckUnder(x, z, undefined, bench)
      : this._junctions?.deckNear(x, z, reach, undefined, bench);
    if (count === 0 && !slab) return out;

    // La plate-forme est en unités de scène (déjà multipliée par l'exagération
    // verticale) ; `raw` est en unités de MNT. On compare dans le même espace.
    const scale = this.verticalScale || 1;
    const inSlab = slab?.distance === 0;
    under ||= inSlab;

    // L'appui qu'un franchissement rend à une chaussée voisine ne remonte pas
    // le sol par-dessus une chaussée plus basse ; celle qu'il a lui-même
    // abaissée sous l'ouvrage (`crossingBase`) garde son arbitrage.
    // Une chaussée en terre (`earthFill`) pose le sol à la cote de ses arêtes
    // les plus proches, déblai comme remblai (`EARTH_ROAD_WINDOW_M`) : celles
    // d'au-delà, plus basses dans une rampe, ne le reprennent pas — c'est ce
    // qui la ferait flotter. Passé une portée le long du tracé, c'est une
    // autre branche du même lacet, et elle compte comme une autre chaussée.
    // `own` : cote retenue sur l'arête la plus proche, `SKIPPED` sur celles
    // qu'elle remplace, `NaN` ailleurs.
    // Un sommet ne prend le terrassement que du chemin le plus proche : celui
    // d'un lacet voisin, plus bas, creuserait sous ses pieds.
    let path = null, pathDistance = Infinity;
    for (let i = 0; filling && i < count; i++) {
      if (segments[i].paved === false && decks[i] === decks[i] && distances[i] < pathDistance) {
        path = segments[i];
        pathDistance = distances[i];
      }
    }
    const natural = raw;
    const own = this._ownHits?.length >= count ? this._ownHits : (this._ownHits = new Float32Array(Math.max(32, count * 2)));
    // Les arêtes d'un même tronçon se suivent dans le relevé : un tronçon par tour.
    for (let from = 0, to; filling && from < count; from = to) {
      const segment = segments[from];
      for (to = from + 1; to < count && segments[to] === segment;) to++;
      const fills = segment.earthFill;
      const unpaved = segment.paved === false;
      const replaced = !!fills && unpaved;
      for (let i = from; i < to; i++) own[i] = replaced && decks[i] === decks[i] ? SKIPPED : NaN;
      if (!fills || (unpaved && segment !== path)) continue;
      const nearest = nearestEdge(index.found, from, to);
      const row = rows[nearest];
      const filled = fills[row] || fills[Math.min(fills.length - 1, row + 1)];
      if (unpaved) {
        // Un chemin monte bien plus raide qu'une route : la cote la plus basse
        // de la fenêtre le laisserait flotter. Sur une rampe régulière, la maille
        // interpole exactement la cote prise au point le plus proche.
        if (decks[nearest] === decks[nearest]) own[nearest] = filled ? decks[nearest] : NaN;
        continue;
      }
      if (!filled) continue;
      const at = segment.path[row].distance;
      let level = decks[nearest];
      for (let i = from; i < to; i++) {
        if (decks[i] !== decks[i]) continue;
        const along = Math.abs(segment.path[rows[i]].distance - at);
        if (i !== nearest && along <= segment.halfWidth + reach) own[i] = SKIPPED;
        if (along <= EARTH_ROAD_WINDOW_M) level = Math.min(level, decks[i]);
      }
      if (decks[nearest] === decks[nearest]) own[nearest] = level;
    }

    // Le remblai d'abord : l'entaille de toute autre chaussée à portée le
    // reprend ensuite, il ne recouvre jamais la voie d'à côté.
    for (let i = 0; filling && i < count; i++) {
      if (own[i] !== own[i] || own[i] === SKIPPED) continue;
      const fills = segments[i].earthFill;
      const row = rows[i];
      const share = fills[row] + (fills[Math.min(fills.length - 1, row + 1)] - fills[row]) * ts[i];
      let filled = fillElevationAt(natural, own[i] / scale, distances[i], segments[i].halfWidth, bench);
      if (segments[i].paved === false && distances[i] > segments[i].halfWidth + ROAD_CUT_M) filled = Math.min(filled, natural + PATH_EARTHWORK_MAX_M / scale);
      // Toutes les autres chaussées à portée, sans l'exception de l'emprise :
      // un sol qu'on relève ne passe par-dessus aucune d'elles.
      for (let j = 0; j < count && filled > natural; j++) {
        if (segments[j] === segments[i] || decks[j] !== decks[j] || own[j] === SKIPPED) continue;
        filled = Math.max(natural, Math.min(filled, cutElevationAt(filled, decks[j] / scale, distances[j], segments[j].halfWidth, bench)));
      }
      if (slab && filled > natural) filled = Math.max(natural, Math.min(filled, cutElevationAt(filled, slab.deck / scale, slab.distance, 0, bench)));
      raw = Math.max(raw, natural + (filled - natural) * share);
    }

    let mask = out.mask;
    let elevation = raw;
    let propped = raw;
    const vaultTop = this._earthworks ? this._earthworks.vaultTopAt(x, z) : -Infinity;
    let over = Infinity;
    for (let i = 0; i < count; i++) {
      const segment = segments[i];
      const distance = distances[i];
      const held = filling ? own[i] : NaN;
      if (decks[i] !== decks[i] || held === SKIPPED || (under && distance > segment.halfWidth + ROAD_CUT_M)) continue;
      const row = rows[i];
      const base = segment.crossingBase;
      const lowered = !!base && decks[i] < base[row] + (base[Math.min(base.length - 1, row + 1)] - base[row]) * ts[i] - 0.001;
      let cut = cutElevationAt(raw, (held === held ? held : decks[i]) / scale, distance, segment.halfWidth, bench);
      if (segment.paved === false && distance > segment.halfWidth + bench) cut = Math.max(cut, natural - PATH_EARTHWORK_MAX_M / scale);
      elevation = Math.min(elevation, cut);
      if (decks[i] / scale >= vaultTop) over = Math.min(over, cut);
      if (!lowered) propped = Math.min(propped, cut);
      if (mask < 1) mask = Math.max(mask, roadCutMaskAt(distance, segment.halfWidth, bench));
    }
    if (slab && (!under || inSlab)) {
      const low = cutElevationAt(raw, slab.deck / scale, slab.distance, 0, bench);
      elevation = Math.min(elevation, low);
      if (slab.deck / scale >= vaultTop) over = Math.min(over, low);
      propped = Math.min(propped, low);
      mask = Math.max(mask, roadCutMaskAt(slab.distance, 0, bench));
    }
    if (supported) elevation = Math.max(elevation, propped);
    const floor = vaultTop === -Infinity ? -Infinity : this._earthworks.floorAt(x, z, ground, over, vaultTop);
    if (floor > elevation) elevation = floor;
    out.elevation = elevation;
    out.mask = mask;
    return out;
  }

  /** Position dans le repère local, posée sur la surface affichée. */
  toScenePosition(lng, lat, heightAboveGround = 0) {
    if (!this.frame) return { x: 0, y: heightAboveGround, z: 0 };
    const p = this.frame.toLocal(lng, lat);
    const t = lngLatToTile(lng, lat, this.zoom);
    const raw = this.surfaceElevationAtTile(t.x, t.y);
    const ground = this.cutElevation(p.x, p.z, raw) * this.verticalScale;
    return { x: p.x, y: ground + heightAboveGround, z: p.z };
  }

  /**
   * Altitude d'un point de bord, échantillonnée à la résolution `m` — la
   * couture entre deux anneaux de finesse différente. Sans elle, un bord à
   * 192 sommets face à un bord à 96 s'écarterait, laissant une fente ouverte
   * sur le ciel.
   */
  _edgeElevation(t, m, sampleAt) {
    const g = t * m;
    const k = Math.floor(g);
    const f = g - k;
    if (f <= 0) return sampleAt(k / m);
    return sampleAt(k / m) * (1 - f) + sampleAt((k + 1) / m) * f;
  }

  /** Résolution retenue sur chaque bord : celle du voisin s'il est plus grossier, la nôtre sinon. */
  _edgeSegmentsFor(tile, n) {
    return {
      north: Math.min(n, this.segmentsForTile(tile.x, tile.y - 1)),
      south: Math.min(n, this.segmentsForTile(tile.x, tile.y + 1)),
      west: Math.min(n, this.segmentsForTile(tile.x - 1, tile.y)),
      east: Math.min(n, this.segmentsForTile(tile.x + 1, tile.y)),
    };
  }

  /** Vrai si la géométrie d'une tuile ne correspond plus à ce qu'elle devrait être (anneau, finesse, ou couture de bord). */
  _meshOutdated(tile) {
    if (!tile.mesh || !tile.edgeSegments) return true;
    const n = this.segmentsForTile(tile.x, tile.y);
    if (tile.segments !== n) return true;
    // Un nouvel index de chaussées périme le terrassement déjà creusé.
    if (tile.ring <= ROAD_CUT_MAX_RING && tile.cutGeneration !== this._cutGeneration) return true;
    if (tile.waterGeneration !== this._waterGeneration && (tile.hadWater || this._waterTouches(tile))) return true;
    if (tile.roofGeneration !== this._roofGeneration && (tile.hadRoof || this._roofTouches(tile))) return true;
    const wanted = this._edgeSegmentsFor(tile, n);
    return (
      wanted.north !== tile.edgeSegments.north ||
      wanted.south !== tile.edgeSegments.south ||
      wanted.west !== tile.edgeSegments.west ||
      wanted.east !== tile.edgeSegments.east
    );
  }

  /**
   * Fait avancer la reconstruction d'une tuile périmée dans la limite de
   * `budgetMs` ; une tuile au plus s'achève par appel. La tuile garde sa
   * géométrie jusqu'au bout, et une reconstruction dont l'entaille ou le MNT
   * ont changé en route est reprise du début.
   * @returns {boolean} vrai s'il reste du travail ou qu'une tuile vient d'aboutir.
   */
  processRebuildQueue(budgetMs = TERRAIN_REBUILD_BUDGET_MS) {
    if (this.disposed) return false;
    const deadline = performance.now() + budgetMs;
    while (!this._pendingBuild) {
      if (this._rebuildQueue.length === 0) return false;
      const tile = this.tiles.get(this._rebuildQueue.shift());
      if (tile && this._meshOutdated(tile)) {
        this._pendingBuild = { tile, steps: this._buildMeshSteps(tile), state: this._buildState() };
      } else {
        this._settleSurface();
      }
    }
    const pending = this._pendingBuild;
    if (this.tiles.get(pending.tile.key) !== pending.tile || pending.state !== this._buildState()) {
      this._cancelPendingBuild();
      if (this.tiles.has(pending.tile.key)) this._rebuildQueue.unshift(pending.tile.key);
      return true;
    }
    while (!pending.steps.next().done) {
      if (performance.now() >= deadline) return true;
    }
    this._pendingBuild = null;
    this._settleSurface();
    return true;
  }

  /** Vrai tant qu'une maille est en reconstruction ou en attente de l'être. */
  get rebuilding() {
    return this._pendingBuild !== null || this._rebuildQueue.length > 0;
  }

  /** Ce dont dépend une maille en cours : s'il change, elle est à reprendre. */
  _buildState() {
    return `${this._cutGeneration}:${this._waterGeneration}:${this._roofGeneration}:${this.elevation?.revision}`;
  }

  _cancelPendingBuild() {
    this._pendingBuild?.steps.return();
    this._pendingBuild = null;
  }

  _buildMesh(tile) {
    finishGeneration(this._buildMeshSteps(tile));
  }

  /** Emprise d'une tuile dans le repère local. */
  _tileBox(tile) {
    const a = this.frame.tileToLocal(tile.x, tile.y);
    const b = this.frame.tileToLocal(tile.x + 1, tile.y + 1);
    return { minX: Math.min(a.x, b.x), minZ: Math.min(a.z, b.z), maxX: Math.max(a.x, b.x), maxZ: Math.max(a.z, b.z) };
  }

  /** Empreinte du déblai publié sur les tuiles creusées, faite à la première demande. */
  _cutFingerprint(tile) {
    const box = this._tileBox(tile);
    const known = this._fingerprint;
    if (known && known.disc === this._reachDisc && known.frame === this.frame && known.covers(box)) return known;
    for (const other of this.tiles.values()) {
      if (other.ring > ROAD_CUT_MAX_RING) continue;
      const b = this._tileBox(other);
      box.minX = Math.min(box.minX, b.minX);
      box.minZ = Math.min(box.minZ, b.minZ);
      box.maxX = Math.max(box.maxX, b.maxX);
      box.maxZ = Math.max(box.maxZ, b.maxZ);
    }
    known?.settle();
    return (this._fingerprint = new CutFingerprint({
      box,
      disc: this._reachDisc,
      step: this._slopeStep * this.frame.scale,
      bench: this.cutBenchM,
      scale: this.verticalScale || 1,
      frame: this.frame,
      roads: this._roadCut,
      junctions: this._junctions,
      earthworks: this._earthworks,
    }));
  }

  /**
   * Cellules où l'entaille a changé depuis la maille affichée, si tout le reste
   * — finesse, bords, MNT, eau, toits, thème — est resté le même ; `null` si la
   * maille est à refaire en entier.
   */
  _cutChanges(tile, built) {
    const before = tile.built;
    if (!before?.cut || !built.cut || !tile.mesh) return null;
    if (before.signature !== built.signature || before.source !== built.source || before.water !== built.water ||
      before.roofs !== built.roofs || before.look !== built.look) return null;
    const box = this._tileBox(tile);
    if (!built.cut.comparable(before.cut) || !before.cut.covers(box) || !built.cut.covers(box)) return null;
    return built.cut.changesFrom(before.cut);
  }

  /** `_buildMesh` en étapes, une par ligne de sommets ; la tuile n'est touchée qu'à la dernière. */
  *_buildMeshSteps(tile) {
    const { THREE } = this;
    const n = this.segmentsForTile(tile.x, tile.y);
    const count = (n + 1) * (n + 1);

    const edge = this._edgeSegmentsFor(tile, n);
    const revision = this.elevation?.revision;
    const signature = `${n}:${edge.north}:${edge.south}:${edge.west}:${edge.east}:${revision}:${this._slopeStep}`;
    const cached = revision != null && tile.demCache?.signature === signature && tile.demCache.source === this.elevation;
    // Simple précision, comme le MNT lu : la première construction relit ce qu'elle a rangé, et le cache rend la même maille.
    const samples = cached ? tile.demCache.samples : new Float32Array(count * 5);

    // Le déblai ne s'applique qu'aux tuiles proches (au-delà, la requête
    // d'index ne rendrait rien).
    const carving = !!this._roadCut && tile.ring <= ROAD_CUT_MAX_RING;
    const look = this._rockLook ?? defaultTheme.terrain;
    const built = {
      signature, source: this.elevation, water: this._waterRelief, roofs: this._roofCut, look,
      cut: carving ? this._cutFingerprint(tile) : null,
    };
    // Une relève republie surtout les mêmes chaussées : la maille ne refait que
    // les sommets autour desquels l'entaille a changé.
    const changes = cached ? this._cutChanges(tile, built) : null;
    if (changes) {
      const box = this._tileBox(tile);
      if (!changes.touches(box.minX, box.minZ, box.maxX, box.maxZ)) {
        this._stampTile(tile, built);
        return;
      }
    }

    // Tampons neufs, même quand la géométrie est reprise : ceux de la tuile
    // affichée sont lus (appuis des plantes) tant que celle-ci n'est pas finie.
    // Pas de coordonnées de texture : la matière est projetée en coordonnées monde par le shader.
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    // Emprise routière par sommet : 1 recreusé pour la chaussée, 0 en terrain
    // naturel — lue par `terrainMaterial.js` pour éteindre le grain low poly
    // sur ce qui vient d'être excavé pour elle (voir `roadCutMaskAt`).
    const roadMask = new Float32Array(count);
    const shown = changes && tile.mesh.geometry;
    const shownMask = shown && shown.getAttribute('roadMask').array;
    if (shown) {
      positions.set(shown.getAttribute('position').array);
      normals.set(shown.getAttribute('normal').array);
    }
    // Dernière ligne dont une cote a été refaite.
    let lastChanged = shown ? -Infinity : Infinity;

    const scale = this.frame.scale;
    const slopeStep = this._slopeStep;
    const stepMeters = slopeStep * scale;
    // Sur la maille la plus fine, les voisins de maille sont au pas de la
    // pente : leur différence centrée suffit. Ailleurs, chaque sommet lit le
    // MNT à ce pas, comme un sommet de bord.
    const meshSlope = Math.abs(1 / n - slopeStep) < 1e-9;
    // Tranché une fois pour la tuile entière : sans ça, chaque sommet
    // interrogerait chaque index cinq fois pour rien, soit deux cent mille
    // requêtes inutiles par tuile.
    const roofing = this._roofTouches(tile);
    const watering = this._waterTouches(tile);
    // Réserves propres à cette construction : elle s'étale sur plusieurs images.
    const water = { elevation: 0, mask: 0, inWater: false };
    const earth = { elevation: 0, mask: 0 };
    const atVertex = { elevation: 0, mask: 0 };
    const cutWithMask = (x, z, raw) => {
      let level = roofing ? this._roofCut.elevationAt(x, z, raw) : raw;
      let mask = 0;
      let inWater = false;
      if (watering) {
        this._waterRelief.sample(x, z, level, water);
        level = water.elevation;
        mask = water.mask;
        inWater = water.inWater;
      }
      if (carving) {
        this._roadCutWithMask(x, z, level, earth);
        if (!inWater) level = earth.elevation;
        mask = Math.max(mask, earth.mask);
      }
      atVertex.elevation = level;
      atVertex.mask = mask;
      return atVertex;
    };
    const cut = (x, z, raw) => cutWithMask(x, z, raw).elevation;
    // À deux pas de pente par maille, le point lu à l'est d'un sommet est celui
    // que son voisin lirait à l'ouest, et celui du sud, au nord du suivant : un
    // sommet intérieur n'en lit que deux. Les bords gardent leurs quatre
    // lectures, pour s'accorder au bit près avec la tuile voisine.
    const shared = !meshSlope && Math.abs(1 / n - 2 * slopeStep) < 1e-9;
    const southOf = shared ? new Float64Array(n + 1) : null;

    const normalAt = (idx, hE, hW, hS, hN, spanX, spanZ) => {
      const nx = -(hE - hW) / spanX;
      const nz = -(hS - hN) / spanZ;
      const len = Math.sqrt(nx * nx + 1 + nz * nz);
      normals[idx * 3] = nx / len;
      normals[idx * 3 + 1] = 1 / len;
      normals[idx * 3 + 2] = nz / len;
    };
    // Pente d'un sommet intérieur de la maille la plus fine : différence
    // centrée entre ses voisins de maille, déjà creusés. Tout autre sommet lit
    // le relief au même pas fixe (`_slopeStep`) : un bord s'accorde ainsi avec
    // la tuile voisine, et une paroi garde sa pente à tous les anneaux.
    const interiorNormals = (j) => {
      for (let i = 1; i < n; i++) {
        const idx = j * (n + 1) + i;
        const e = (idx + 1) * 3, w = (idx - 1) * 3, s = (idx + n + 1) * 3, no = (idx - n - 1) * 3;
        normalAt(idx, positions[e + 1], positions[w + 1], positions[s + 1], positions[no + 1],
          positions[e] - positions[w], positions[s + 2] - positions[no + 2]);
      }
    };

    const columnX = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) columnX[i] = this.frame.tileToLocal(tile.x + i / n, tile.y).x;
    let rowAbove = NaN, localZ = NaN;
    for (let j = 0; j <= n; j++) {
      const v = j / n;
      const ty = tile.y + v;
      rowAbove = localZ;
      localZ = this.frame.tileToLocal(tile.x, ty).z;
      // Cotes à l'est du sommet précédent et, par colonne, au sud de la ligne
      // précédente ; `NaN` derrière un sommet repris tel quel, à relire alors.
      let eastOf = NaN;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        const tx = tile.x + u;
        const idx = j * (n + 1) + i;
        const border = i === 0 || i === n || j === 0 || j === n;

        const localX = columnX[i];
        if (shown && !changes.at(localX, localZ)) {
          // L'emprise sans la marque de roche, refaite sur la maille entière.
          // Une fraction marquée a perdu ses derniers bits : elle se recalcule.
          const mask = shownMask[idx];
          const plain = mask >= ROCK_FILL_FLAG ? mask - ROCK_FILL_FLAG : mask;
          if (plain === mask || plain === 0 || plain === 1) {
            roadMask[idx] = plain;
            if (shared) southOf[i] = eastOf = NaN;
            continue;
          }
        }
        if (shown) lastChanged = j;
        const inner = shared && !border;

        // Bords recousus sur la résolution du voisin.
        if (!cached) {
          let raw;
          if (j === 0) raw = this._edgeElevation(u, edge.north, (a) => this._sample(tile.x + a, tile.y));
          else if (j === n) raw = this._edgeElevation(u, edge.south, (a) => this._sample(tile.x + a, tile.y + 1));
          else if (i === 0) raw = this._edgeElevation(v, edge.west, (a) => this._sample(tile.x, tile.y + a));
          else if (i === n) raw = this._edgeElevation(v, edge.east, (a) => this._sample(tile.x + 1, tile.y + a));
          else raw = this._sample(tx, ty);
          samples[idx * 5] = raw;
          if (border || !meshSlope) {
            samples[idx * 5 + 1] = this._sample(tx + slopeStep, ty);
            samples[idx * 5 + 2] = inner ? samples[idx * 5 - 4] : this._sample(tx - slopeStep, ty);
            samples[idx * 5 + 3] = this._sample(tx, ty + slopeStep);
            samples[idx * 5 + 4] = inner ? samples[(idx - n - 1) * 5 + 3] : this._sample(tx, ty - slopeStep);
          }
        }
        const raw = samples[idx * 5];
        // Le déblai est une fonction du seul point du sol, donc la couture des bords reste exacte.
        cutWithMask(localX, localZ, raw);
        const h = atVertex.elevation * this.verticalScale;

        positions[idx * 3] = localX;
        positions[idx * 3 + 1] = h;
        positions[idx * 3 + 2] = localZ;
        roadMask[idx] = atVertex.mask;

        if (border || !meshSlope) {
          const east = cut(localX + stepMeters, localZ, samples[idx * 5 + 1]);
          const south = cut(localX, localZ + stepMeters, samples[idx * 5 + 3]);
          let west, north;
          if (inner) {
            west = eastOf === eastOf ? eastOf : cut(columnX[i - 1] + stepMeters, localZ, samples[idx * 5 + 2]);
            north = southOf[i] === southOf[i] ? southOf[i] : cut(localX, rowAbove + stepMeters, samples[idx * 5 + 4]);
          } else {
            west = cut(localX - stepMeters, localZ, samples[idx * 5 + 2]);
            north = cut(localX, localZ - stepMeters, samples[idx * 5 + 4]);
          }
          if (shared) {
            eastOf = east;
            southOf[i] = south;
          }
          const hE = east * this.verticalScale, hW = west * this.verticalScale;
          const hS = south * this.verticalScale, hN = north * this.verticalScale;
          normalAt(idx, hE, hW, hS, hN, 2 * stepMeters, 2 * stepMeters);
        }
      }
      if (meshSlope && j >= 2 && lastChanged >= j - 2) interiorNormals(j - 1);
      if (lastChanged >= j) yield;
    }

    markRockFill(positions, n, look, roadMask);
    if (!cached && revision != null) tile.demCache = { signature, samples, source: this.elevation };
    const previousGeometry = tile.mesh?.geometry;
    const reuse = previousGeometry?.getAttribute('position').count === count;
    const indices = reuse ? previousGeometry.index.array : new (count > 65535 ? Uint32Array : Uint16Array)(n * n * 6);
    // Par blocs (`visibleBlocks`) : la tuile entoure la caméra, le champ n'en voit qu'un secteur.
    const blocks = gridBlocks(n, BLOCK_CELLS);
    const starts = new Uint32Array(blocks.length / 4 + 1);
    let k = 0;
    for (let q = 0; q < starts.length - 1; q++) {
      const [i0, j0, i1, j1] = blocks.subarray(q * 4, q * 4 + 4);
      starts[q + 1] = starts[q] + (i1 - i0) * (j1 - j0) * 6;
      if (!reuse) for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a = j * (n + 1) + i;
          const b = a + 1;
          const c = a + (n + 1);
          const d = c + 1;
          // Enroulement anti-horaire vu du dessus → normale géométrique vers +y.
          indices[k++] = a;
          indices[k++] = c;
          indices[k++] = b;
          indices[k++] = b;
          indices[k++] = c;
          indices[k++] = d;
        }
      }
    }

    const geometry = reuse ? previousGeometry : new THREE.BufferGeometry();
    if (!reuse) {
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('roadMask', new THREE.BufferAttribute(roadMask, 1));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    } else {
      geometry.getAttribute('position').array = positions;
      geometry.getAttribute('normal').array = normals;
      geometry.getAttribute('roadMask').array = roadMask;
      for (const name of ['position', 'normal', 'roadMask']) geometry.getAttribute(name).needsUpdate = true;
    }
    geometry.computeBoundingSphere();
    const { reachM, riseM } = this.materials.vertexReach;
    setBlocks(geometry, { starts, boxes: gridBoxes(blocks, n + 1, positions, reachM, riseM) });

    if (tile.mesh) {
      if (!reuse) tile.mesh.geometry.dispose();
      tile.mesh.geometry = geometry;
    } else {
      const mesh = new THREE.Mesh(geometry, this.materials.material);
      mesh.name = `terrain-${tile.key}`;
      mesh.matrixAutoUpdate = false;
      // Reçoit les ombres mais n'en projette pas (des mailles de 18 m s'auto-ombreraient en rayures).
      mesh.receiveShadow = true;
      // Après la voirie et le bâti : le sol qu'ils cachent n'est pas calculé.
      mesh.renderOrder = TERRAIN_RENDER_ORDER;
      mesh.updateMatrix();
      drawVisibleBlocks(THREE, mesh);
      tile.mesh = mesh;
      this.group.add(mesh);
    }
    this._pierceTile(tile);
    // Une maille qui change de finesse déplace la surface ; un simple recreusement
    // non, sinon chaussées → entaille → surface → chaussées tourne sans fin.
    const previousEdge = tile.edgeSegments;
    if (
      tile.segments !== n || !previousEdge ||
      previousEdge.north !== edge.north || previousEdge.south !== edge.south ||
      previousEdge.west !== edge.west || previousEdge.east !== edge.east
    ) {
      this._surfaceDirty = true;
    }
    tile.segments = n;
    tile.edgeSegments = edge;
    tile.hadWater = watering;
    tile.hadRoof = roofing;
    this._stampTile(tile, built);
  }

  /** Bouches de tunnel que le sol laisse ouvertes (`BridgeLayer.tunnelMouths`). */
  setTunnelMouths(mouths) {
    this._mouths = mouths;
    this.materials.setTunnelMouths(mouths);
    if (mouths.length) this.group.add(this._piercedWarm);
    for (const tile of this.tiles.values()) this._pierceTile(tile);
  }

  /** Seule une tuile qu'une bouche atteint porte la matière qui découpe. */
  _pierceTile({ mesh }) {
    if (!mesh) return;
    let pierced = false;
    if (this._mouths?.length) {
      mesh.geometry.computeBoundingBox();
      pierced = mouthsPierce(this._mouths, mesh.geometry.boundingBox);
    }
    mesh.material = pierced ? this.materials.piercedMaterial : this.materials.material;
  }

  /** Note ce dont la maille affichée est faite. */
  _stampTile(tile, built) {
    tile.built = built;
    tile.cutGeneration = this._cutGeneration;
    tile.waterGeneration = this._waterGeneration;
    tile.roofGeneration = this._roofGeneration;
    tile.edgeIncomplete = !this._neighboursLoaded(tile.x, tile.y);
  }

  /** Transmet l'anisotropie maximale du renderer (appelé une fois au montage). */
  setMaxAnisotropy(value) {
    this.materials.setMaxAnisotropy(value);
  }

  _disposeTile(tile) {
    tile.demCache = null;
    tile.built = null;
    if (!tile.mesh) return;
    this.group.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    tile.mesh = null;
  }

  _clearTiles() {
    this._cancelPendingBuild();
    for (const tile of this.tiles.values()) this._disposeTile(tile);
    this.tiles.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._abort.abort();
    this._roadCut = null;
    this._junctions = null;
    this._fingerprint = null;
    this._vertices = null;
    this._waterRelief = null;
    this._rebuildQueue.length = 0;
    this._clearTiles();
    this._piercedWarm.geometry.dispose();
    this.materials.dispose();
    this.scene.remove(this.group);
  }
}
