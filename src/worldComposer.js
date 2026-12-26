import { collectCrossingRails } from './layers/transportCrossings.js';
import { GenerationGate } from './core/generationGate.js';
import { GenerationBudget, pauseBetweenTasks } from './core/generationBudget.js';
import { DECOR_STEP_M, DETAIL_WALL_BUDGET_M, REACH_MARGIN, REACH_MARGIN_M, budgetedRadius, reachedRadius } from './core/decorReach.js';
import { DecorLots, LOT_FRINGE_M, WHOLE_LOT } from './core/decorLot.js';
import { KeptRead } from './core/keptRead.js';
import { captureDecor, installDecor, observeDecor } from './prepared/preparedDecor.js';
import { GenerationMetrics } from './inspect/generationMetrics.js';
/*
 * worldComposer — l'orchestrateur du décor. Toutes les couches dépendent les
 * unes des autres (occupation du sol → terrain, arbres, cultures ; chaussée →
 * terrain, mobilier) ; ce module est le seul endroit où
 * l'ordre de construction est écrit, et n'expose que trois verbes :
 *
 *   setCenter(lng, lat)   déplace la bulle    (relief, tuiles montées)
 *   refresh(lng, lat)     refait le décor     (tout ce qui vient du vectoriel)
 *   advance(delta, at)    fait vivre l'image  (file de plantation, cultures, vie)
 *
 * Ordre de génération : « sommes-nous en ville ? » (`settlement.UrbanMask` :
 * ni une couche ni un thème, un prédicat de lieu, lu par la carte du sol qui y
 * peint son trottoir et par les chaussées qui y retranchent voies piétonnes et
 * voies redondantes) → niveaux d’eau → occupation du sol (tout le monde la lit — l'eau en
 * fait partie, c'est une matière du sol) → profils ferroviaires naturels
 * → chaussées (calculent les franchissements et façonnent le terrain,
 * posent la surface des carrefours, publient l'emprise routière que le reste
 * du décor ne franchit pas) → ouvrages d'art (tabliers, piles, têtes de
 * tunnel : lisent les tronçons et le terrain final) → voie ferrée
 * (suit le terrain corrigé, voir `railwayLayer.js`) →
 * bâti (lit l'emprise, qui rabote ce qu'une empreinte pose sur la voie, et
 * l'emprise habitée, qui distingue une maison de ville — balcon, cheminée de
 * toit — d'une maison isolée ; publie maisons et empreintes) → voirie (après
 * chaussées et bâti, un trottoir a besoin des deux ; borde aussi les coins de rue des carrefours et
 * comble les vides de faisceau, dans cet ordre — là où un trottoir tient, il
 * vaut mieux qu'un zébra ; publie sa bande revêtue) → jardins (tirent clôtures et buissons des
 * maisons, lisent emprise et bande revêtue) → mobilier (tronçons + index des
 * chaussées, compte de bâtiments, emprise ferroviaire, lieux nommés) →
 * arbres (reçoivent aussi les plantations publiées par mobilier et jardins ;
 * une tuile semée hors de portée de l'index des chaussées se resème quand il
 * va jusqu'à elle) → cultures → dortoirs, bêtes et tracteurs (publiés par
 * le mobilier et le bâti, animés par `lifeLayer`, `faunaLayer` et
 * `tractorLayer`).
 *
 * Ces trois derniers sont la même figure et méritent qu'on la nomme : une
 * couche reconstruite tous les 250 mètres décide **ce qui existe** — elle
 * seule a lu les tuiles —, et une couche animée par image ne fait plus que le
 * jouer. C'est la seule façon d'avoir du mouvement dans un décor par ailleurs
 * entièrement figé sans payer une reconstruction par image.
 *
 * Avant la première couche, le compositeur pose le rayon du détail d'après la
 * densité bâtie du lieu (`core/decorReach.js`) : en ville il se resserre, et
 * le pas de relève avec lui.
 *
 * La génération rend la main entre les étapes après son budget CPU. Les
 * couches sont publiées progressivement dans cet ordre ; les semis par image
 * attendent la fin pour ne pas lire des emprises en cours de reconstruction.
 * Une couche qui manque ne casse rien : elle se contente de ne rien poser.
 *
 * ## Le profil de paysage
 *
 * Avant tout ça, le compositeur répond pour tout le monde à une question que
 * personne ne se posait : **où sur la Terre sommes-nous ?** `refresh` recevait
 * une longitude et une latitude depuis toujours et les jetait après en avoir
 * tiré des mètres ; il en tire maintenant aussi un `landscape` — la région
 * naturelle (`core/region.js`), l'altitude et la pente sous l'observateur.
 *
 * Ce n'est pas une couche et ça ne pose rien : c'est une **entrée**, lue par
 * celles qui choisissent un contenu dans une liste — peuplements, palettes de
 * bourg, cultures, bétail, couleur du sol. La lecture elle-même est dans
 * `core/landscape.js` ; le compositeur ne fait que la distribuer
 * (`_distributeRegion`).
 */

import { TerrainBubble } from './terrain/terrainBubble.js';
import { WaterRelief } from './terrain/waterRelief.js';
import { findWaterLips, readLipHints } from './terrain/waterLips.js';
import { WaterSteps } from './layers/waterSteps.js';
import { splitEntityView } from './layers/tileEntities.js';
import { CLASS_SOURCE_LAYERS } from './terrain/surfaceClassification.js';
import { RoofCut } from './terrain/roofCut.js';
import { GroundClassMap, SURFACE_KINDS } from './terrain/groundClassMap.js';
import { FarRelief, FAR_DEM_ZOOM_DROP } from './terrain/farRelief.js';
import { farGapRules } from './terrain/farCover.js';
import { Fireworks } from './layers/fireworks.js';
import { MonumentLayer } from './layers/monumentLayer.js';
import { monumentFootprints, monumentsWithin } from './core/monuments.js';
import { surveyedNear } from './core/surveyedLandmarks.js';
import { VolcanoFire } from './layers/volcanoFire.js';
import { RoadNetwork, createRoadMaterials } from './layers/roadNetwork.js';
import { ROAD_RADIUS_M } from './layers/roadStyle.js';
import { RailwayLayer } from './layers/railwayLayer.js';
import { BridgeLayer } from './layers/bridgeLayer.js';
import { deckCeilingAt } from './layers/roadWorks.js';
import { CombinedIndex } from './layers/roadGraph.js';
import { BUILDING_RADIUS_M, BuildingLayer } from './layers/buildingLayer.js';
import { infillAllowed } from './layers/buildingInfill.js';
import { GardenLayer } from './layers/gardenLayer.js';
import { StreetLayer } from './layers/streetLayer.js';
import { FabricIndex, readSettlement, wallLengthsByDistance } from './layers/settlement.js';
import { seaDistanceAt } from './layers/coast.js';
import { VegetationLayer, forestComposition, forestStand, turnedShare } from './layers/vegetationLayer.js';
import { CropLayer } from './layers/cropLayer.js';
import { createSightline, setSightline } from './materials/sightlineClearing.js';
import { FurnitureLayer } from './layers/furnitureLayer.js';
import { LifeLayer } from './layers/lifeLayer.js';
import { FaunaLayer } from './layers/faunaLayer.js';
import { SpectatorLayer } from './layers/spectatorLayer.js';
import { TractorLayer } from './layers/tractorLayer.js';
import { TrainLayer } from './layers/trainLayer.js';
import { VectorTileSource, coveringTiles, VECTOR_ZOOM } from './core/vectorTileSource.js';
import { lngLatToTile, tileSizeMeters } from './core/tileMath.js';
import { landscapeAt } from './core/landscape.js';
import { regionAt, regionById, regionWithWord } from './core/region.js';
import { planFaunaCrossing } from './layers/faunaCrossing.js';
import { planCheer } from './layers/spectatorPlacement.js';
import { defaultTheme } from './themes/default.js';
import { hash32 } from './core/groundSeed.js';
import { ShaderWarmup } from './materials/shaderWarmup.js';

/** Part de bois sous l'observateur (min, max) qui le fait entrer en forêt. */
const CANOPY_INSIDE_WOOD = [0.3, 0.7];
/** Temps de fondu, en secondes, d'un passage de lisière. */
const CANOPY_INSIDE_EASE_S = 1;
/** Pas d'une image au-delà duquel l'observateur a bondi, en mètres. */
const CANOPY_INSIDE_LEAP_M = 30;

/** Débord d'un ouvrage hors de la colonne qui le tient : au-delà, un sol qui bouge ne le touche pas. */
const SURFACE_MARGIN_M = 40;

/**
 * Crédit des données affichées. Le décor vient d'OpenStreetMap via les tuiles
 * vectorielles de la carte, le relief de Mapterhorn et des MNT qu'il assemble.
 */
export const WORLD_ATTRIBUTION =
  '© OpenStreetMap contributors — relief © Mapterhorn (mapterhorn.com/attribution)';

export { FAUNA_CROSS_AHEAD_M } from './layers/faunaCrossing.js';

/**
 * Temps CPU entre deux pauses du montage, même avant la première image.
 */
const MOUNT_BUDGET_MS = 8;
/** Réserve des sondes d'eau du réseau routier, lue aussitôt écrite. */
const WATER_PROBE = {};


/** Déroule les étapes d'une couche, le lot posé sur la bulle pendant chacune et jamais entre deux. */
function* stepsInLot(bubble, lot, steps) {
  try {
    while (true) {
      bubble.lot = lot;
      const { value, done } = steps.next();
      bubble.lot = null;
      if (done) return;
      yield value;
    }
  } finally {
    bubble.lot = null;
    steps.return();
  }
}

/** Marque d'une tuile dont le décor vient d'un décor préparé. */
const PREPARED = Symbol('préparé');

/** L'occupation du sol du relief lointain : les mêmes tuiles, au zoom de son MNT. */
function plugFarCover(far, bubble, vectorConfig) {
  if (!far || !vectorConfig) return;
  far.setCoverSource(new VectorTileSource({
    tiles: vectorConfig.tiles,
    zoom: Math.max(0, Math.min(bubble.zoom - FAR_DEM_ZOOM_DROP, vectorConfig.maxZoom)),
    fetchTile: vectorConfig.fetchTile,
    maxTiles: 4,
  }));
}

export class WorldComposer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.elevation       Instance `ElevationField`.
   * @param {number} options.zoom            Zoom des tuiles de la bulle.
   * @param {number} options.blockSize       Côté du bloc, en tuiles (impair).
   * @param {number[]} options.segmentsByRing Finesse de maille par anneau.
   * @param {{tiles: string[], maxZoom: number}|null} [options.vectorConfig]
   *        Source des tuiles vectorielles : gabarits d'URL `{z}/{x}/{y}` et
   *        zoom maximal servi. Absente, le décor se réduit au relief nu.
   * @param {number} [options.maxAnisotropy] Capacité du renderer.
   * @param {number} [options.reach] Portée du monde en mètres (`setReach`). Absente, chaque couche garde son rayon.
   * @param {Object} [options.theme] Direction artistique, déjà résolue par
   *        `resolveTheme`. Le compositeur la distribue sans la lire.
   * @param {{budget?: number, radius?: number, level?: 'full'|'light'}} [options.detail] Voir `createWorld`.
   * @param {{elevation: Object, blockSize: number}|null} [options.far] Relief lointain :
   *        son `ElevationField` et son côté en tuiles. Absent, rien au-delà de la bulle.
   *        Il n'est à l'image que sans portée.
   */
  constructor({
    THREE,
    scene,
    elevation,
    zoom,
    blockSize,
    segmentsByRing,
    vectorConfig = null,
    maxAnisotropy = 4,
    theme = defaultTheme,
    reach = Infinity,
    detail = {},
    far = null,
  }) {
    this.THREE = THREE;
    this.theme = theme;
    this.disposed = false;
    this._refreshing = false;
    /** Murs bâtis que le détail s'autorise autour de l'observateur, en mètres (`detail.budget`). */
    this._detailBudget = detail.budget ?? DETAIL_WALL_BUDGET_M;

    /**
     * La racine du décor. Toutes les couches et le relief y sont posés, et pas
     * directement dans la scène de l'application : c'est ce qui permet de
     * l'éteindre d'un bloc là où le monde n'est pas décrit (voir `refresh`).
     *
     * Le ciel, le soleil et le brouillard n'en font pas partie — ils vivent
     * dans `environment`, sur la scène de l'application. Hors couverture, on
     * voit donc le ciel et rien dessous, ce qui se lit comme « rien ici » et
     * non comme un écran noir.
     */
    this.root = new THREE.Group();
    this.root.name = 'worldpaint';
    scene.add(this.root);
    this._scene = scene;
    scene = this.root;
    /**
     * Profil du lieu : région et relief. `null` tant qu'aucun rafraîchissement
     * n'a eu lieu, et hors de toute région couverte — auquel cas le décor
     * s'éteint (voir `refresh`).
     * @type {{region: Object, relief: {elevation: number, slope: number}}|null}
     */
    this.landscape = null;
    /**
     * Région imposée, ou `null` pour suivre la géographie. Ce n'est pas un
     * réglage de décor mais un **outil** : voir `setRegion`.
     */
    this.regionOverride = null;
    /** Mot imposé à un seul champ de la région en vigueur (`setRegionWord`), ou `null`. */
    this.regionWord = null;
    /** Région du lieu ou imposée, avant le mot : c'est elle qui reste en place d'une lecture à l'autre. */
    this._baseRegion = null;
    /** Dernière région avec mot, gardée pour que la même demande rende le même objet. */
    this._wordedRegion = null;
    /** Dernière part de nuit appliquée. `null` force la prochaine à passer. */
    this._night = null;
    /** Dernier vent appliqué, pour ne pas réécrire des uniformes inchangés. */
    this._wind = null;
    /** Dernier mouillé appliqué. Survit à une reconstruction. */
    this._wetness = null;

    // La carte de classes précède la bulle : les matériaux de terrain la reçoivent à leur construction.
    this.groundClass = new GroundClassMap({ THREE, theme, reach });

    this.generation = new GenerationGate();
    this.bubble = new TerrainBubble({
      generation: this.generation,
      THREE,
      scene,
      elevation,
      groundClass: this.groundClass,
      zoom,
      blockSize,
      segmentsByRing,
      theme,
      reach,
      edgeVisible: !!far,
    });
    this.bubble.setMaxAnisotropy(maxAnisotropy);
    this.bubble.setDetailRadius(detail.radius);
    this.far = far ? new FarRelief({ THREE, scene, bubble: this.bubble, ...far }) : null;
    this.far?.setPalette(this.bubble.materials.farPalette);
    this.far?.setGapRules(farGapRules(null, theme.terrain));
    this.far?.setWater(this.bubble.materials.waterUniforms);
    // Les volcans actifs s'appuient sur la nappe lointaine : sans elle, rien à faire couler.
    this.volcanoes = this.far ? new VolcanoFire({ THREE, scene, theme }) : null;
    this._volcanoKey = null;
    // Posés par leur point, hors du rayon du bâti : la tour Eiffel se voit de tout Paris.
    this.monuments = new MonumentLayer({ THREE, scene, theme });
    this.fireworks = new Fireworks({ THREE, scene, theme });
    this._monumentKey = null;
    this._decorVersion = 0;

    const bubble = this.bubble;
    this.roadMaterials = createRoadMaterials(THREE, theme.roads);
    this.roadMaterials.setMaxAnisotropy(maxAnisotropy);
    const ground = bubble.materials.surfaceUniforms;
    if (ground) {
      this.roadMaterials.setGround({
        ...ground,
        trodden: SURFACE_KINDS.map((kind) => theme.surfaces[kind]?.trodden === 'self'),
        bare: SURFACE_KINDS.indexOf('bare'),
      });
    }
    this.roads = new RoadNetwork({
      THREE,
      scene,
      bubble,
      materials: this.roadMaterials,
      theme,
    });

    // Les ouvrages d'art ne lisent aucune tuile : uniquement les tronçons
    // publiés par les chaussées, dont la plate-forme porte déjà les travées.
    this.bridges = new BridgeLayer({ THREE, scene, bubble, theme });
    this.waterSteps = new WaterSteps({ THREE, scene, theme });
    /** Lots du bâti, des rues et des jardins, et ce dont ils ont été tirés. */
    this._lots = new DecorLots();
    this._lotSources = null;
    // Ce que les relèves relisent à l'identique tant que ni les tuiles ni le MNT n'ont changé.
    this._keptSettlement = new KeptRead();
    this._keptRoofs = new KeptRead();
    this._keptWater = new KeptRead();

    // La voie ferrée ne lit que les tuiles, comme l'eau, et ne dépend
    // d'aucune autre couche — voir `railwayLayer.js`.
    this.railways = new RailwayLayer({ THREE, scene, bubble, theme });

    // Façade d'emprise combinée (route + voie ferrée) pour les consommateurs
    // de `roads.index` (jardins, végétation, cultures). Un `get`, pas
    // une valeur figée : les deux index sont réécrits à chaque reconstruction.
    const composer = this;
    this._infra = {
      get index() {
        return new CombinedIndex([composer.roads.index, composer.railways.index]);
      },
      /**
       * Part d'un rectangle sur laquelle les deux réseaux ont quelque chose à
       * dire (la plus faible des deux : l'emprise n'est connue que là où les
       * deux le sont). La végétation s'en sert pour resemer une tuile qu'elle
       * avait semée hors de portée de l'index — voir `knownCoverage`.
       */
      /** Dessous du tablier qui surplombe le point, ou `Infinity` — voir `deckCeilingAt`. */
      ceilingAt(x, z, margin) {
        return deckCeilingAt(composer.roads.deckIndex, x, z, margin);
      },
      knownCoverageOf(minX, minZ, maxX, maxZ) {
        return Math.min(
          composer.roads.knownCoverageOf(minX, minZ, maxX, maxZ),
          composer.railways.knownCoverageOf(minX, minZ, maxX, maxZ)
        );
      },
    };

    this.buildings = new BuildingLayer({ THREE, scene, bubble, theme });
    // Les jardins ne lisent pas les tuiles, seulement les maisons publiées par
    // le bâti, et les chaussées (une clôture ne se plante pas sur la rue).
    this.gardens = new GardenLayer({ THREE, scene, bubble, roads: this._infra, theme });
    // La voirie non plus : tronçons de chaussée, emprises habitées, empreintes du bâti.
    this.streets = new StreetLayer({ THREE, scene, bubble, theme });

    // Une seule ligne de mire pour toutes les couches qui s'effacent devant la caméra.
    this.sightline = createSightline(THREE);
    this.vegetation = new VegetationLayer({
      THREE,
      sightline: this.sightline,
      scene,
      bubble,
      groundClass: this.groundClass,
      roads: this._infra,
      theme,
      level: detail.level,
    });
    // La couleur du couvert prend le relais du sous-étage là où il s'éteint.
    bubble.materials.setCanopyRange(...this.vegetation.understoryRangeM);

    // Les cultures sèment sur la même carte que celle qui colore le sol : dépendent de `groundClass`.
    this.crops = new CropLayer({
      THREE,
      sightline: this.sightline,
      scene,
      bubble,
      groundClass: this.groundClass,
      roads: this._infra,
      theme,
    });
    this.crops.setMaxAnisotropy(maxAnisotropy);

    this.furniture = new FurnitureLayer({
      THREE,
      sightline: this.sightline,
      scene,
      bubble,
      groundClass: this.groundClass,
      theme,
    });
    this.life = new LifeLayer({ THREE, scene, bubble, theme });
    // Le sol de ce que la couche du ciel ancre à terre : lucioles, dortoirs
    // d'étourneaux, hirondelles sur les lignes que le mobilier a tendues.
    const self = this;
    this._lifeGround = {
      get frame() { return self.groundClass.ready ? self.bubble.frame : null; },
      woodAt: (x, z) => this.groundClass.woodAt(x, z),
      elevationAt: (x, z) => this.groundElevationAt(x, z),
      get wires() { return self.furniture.wireSpans; },
      get roosts() { return self.furniture.roosts; },
    };
    // Le vivant au sol : posé par le mobilier, animé ici (voir `faunaLayer`).
    this.fauna = new FaunaLayer({ THREE, scene, theme });
    // Les tracteurs au travail : posés par le mobilier, ancrés au sol comme
    // la faune, mais rien en eux n'est articulé — voir `tractorLayer.js`.
    this.tractors = new TractorLayer({ THREE, scene, theme });
    // Les spectateurs : un événement comme la traversée de bête, rangé au bord
    // de la route plutôt qu'à travers — voir `spectatorPlacement.js`.
    this.spectators = new SpectatorLayer({ THREE, scene, theme });
    // Les trains : la voie publiée par `railwayLayer`, parcourue par image.
    this.trains = new TrainLayer({ THREE, scene, theme });

    this.vectorTiles = vectorConfig
      ? new VectorTileSource({
          tiles: vectorConfig.tiles,
          zoom: Math.min(VECTOR_ZOOM, vectorConfig.maxZoom),
          fetchTile: vectorConfig.fetchTile,
        })
      : null;
    plugFarCover(this.far, this.bubble, vectorConfig);
    this.metrics = new GenerationMetrics();
    for (const [object,method,label] of [
      [this.bubble,'processRebuildQueue','terrain'],
      [this.roads,'rebuild','routes'], [this.buildings,'rebuild','batiments'],
      [this.furniture,'rebuild','mobilier'], [this.groundClass,'rebuild','carteSol'],
      [this.vegetation,'processQueue','forets'],
      [this.crops,'_scatter','cultures'], [this.fauna,'advance','animationFaune'],
      [this.bridges,'rebuild','ponts'], [this.railways,'rebuild','rails'],
      [this.streets,'rebuild','rues'], [this.gardens,'rebuild','jardins'],
    ]) this.metrics.watch(object,method,label);
  }

  /**
   * Ce que tout lieu montre dès sa première image, dit avant d'être bâti : de
   * quoi occuper le GPU jusqu'aux premiers maillages, le plus lourd d'abord.
   * @returns {import('./materials/shaderWarmup.js').ShaderSample[]}
   */
  shaderSamples() {
    const { vegetation, buildings, roadMaterials } = this;
    return [
      { material: this.bubble.materials.material },
      { material: vegetation.material, instanced: true, depthMaterial: vegetation.depthMaterial },
      { material: buildings.material, shadow: true },
      { material: roadMaterials.byProfile.major },
      { material: roadMaterials.byProfile.path },
      { material: roadMaterials.markings },
    ];
  }

  /** Lance la compilation des shaders — voir `World.warmShaders`. */
  warmShaders(renderer, camera, { hidden = false } = {}) {
    if (this.disposed) return;
    const first = !this._warmup;
    this._warmup ??= new ShaderWarmup(this.THREE);
    const extra = first ? this._warmup.carriers(this.shaderSamples()) : [];
    this._warmup.start({ renderer, scene: this._scene, camera, extra, hidden });
  }

  /** Voir `World.shadersReady`. */
  async shadersReady(renderer, camera) {
    this.warmShaders(renderer, camera);
    await this._warmup?.ready(renderer);
  }

  /** Repère local de la bulle, ou `null` avant le premier centrage. */
  get frame() {
    return this.bubble.frame;
  }

  /**
   * Vrai tant que le décor se construit ou s'achève image par image (mailles
   * du terrain, semis des arbres et des cultures) : les images de cette période
   * portent un travail CPU qui ne dit rien de ce que coûte le rendu.
   */
  get settling() {
    return this._refreshing || this.bubble.rebuilding || this.vegetation.pending;
  }

  /**
   * Impose une région, ou rend la main à la géographie (`null`).
   *
   * Le décor ne suit alors plus le lieu : c'est délibéré, et c'est le seul
   * moyen de comparer deux pays sur le **même** terrain — mêmes routes, mêmes
   * parcelles, même relief, tout le reste changé. Sans ça, comparer un Anjou
   * et une Alpujarra demande de se téléporter, donc de changer aussi de bâti,
   * de tracé et de pente, et on ne sait plus ce qui vient du pays.
   *
   * L'appelant doit ensuite reconstruire le décor (`refresh(..., { force:
   * true })`) : cette méthode ne fait que poser l'intention.
   *
   * @param {string|null} id Un identifiant de `REGIONS`, ou `null`.
   * @returns {boolean} vrai si l'intention a changé.
   */
  setRegion(id) {
    const next = id ? regionById(id) : null;
    if (next === this.regionOverride) return false;
    this.regionOverride = next;
    this._landscapeFrame = null;
    return true;
  }

  /**
   * Remplace un seul mot de la région en vigueur (`field` ← `value`), ou rend
   * la région entière (`null`). C'est l'outil de l'afficheur : juger un mot
   * sur le vrai lieu, par les vraies couches, le reste du pays inchangé. Comme
   * `setRegion`, il pose l'intention ; le décor se refait au prochain
   * `refresh` forcé.
   *
   * @param {string|null} field Un champ de `VOCABULARIES`.
   * @param {string} [value] Un mot de ce champ.
   * @returns {boolean} vrai si l'intention a changé.
   */
  setRegionWord(field, value) {
    const next = field ? { field, value } : null;
    if (next && !regionWithWord({}, field, value)) return false;
    if (next?.field === this.regionWord?.field && next?.value === this.regionWord?.value) return false;
    this.regionWord = next;
    return true;
  }

  /** La région de base portant le mot imposé ; le même objet tant que rien ne change. */
  _withRegionWord(base) {
    const word = this.regionWord;
    if (!base || !word) return base;
    const cached = this._wordedRegion;
    if (cached?.base === base && cached.word === word) return cached.region;
    const region = regionWithWord(base, word.field, word.value);
    this._wordedRegion = { base, word, region };
    return region;
  }

  /**
   * Branche les tuiles vectorielles après coup, pour qui monte le monde (et
   * son ciel) avant de connaître leur source. Une seule fois : le décor déjà
   * bâti ne change pas de source en route.
   *
   * @param {{tiles: string[], maxZoom: number}} vectorConfig
   * @returns {boolean} vrai si la source a été branchée.
   */
  setVectorConfig(vectorConfig) {
    if (this.disposed || this.vectorTiles || !vectorConfig) return false;
    this.vectorTiles = new VectorTileSource({
      tiles: vectorConfig.tiles,
      zoom: Math.min(VECTOR_ZOOM, vectorConfig.maxZoom),
      fetchTile: vectorConfig.fetchTile,
    });
    plugFarCover(this.far, this.bubble, vectorConfig);
    return true;
  }

  /** Déplace la bulle de terrain. @returns {Promise<boolean>} vrai si elle a bougé. */
  setCenter(lng, lat) {
    if (this._refreshTask) return this._refreshTask.then(() => this._center(lng, lat));
    return this._center(lng, lat);
  }

  /**
   * Recentre la bulle et garde en vue tous les recentrages en vol : le décor
   * ne se bâtit pas sur un relief encore en chargement (`_refresh` les attend).
   */
  async _center(lng, lat, options) {
    await this.generation?.wait();
    if (this.disposed) return false;
    const task = this.bubble.setCenter(lng, lat, options);
    const pending = Promise.allSettled([this._centerTask, task]);
    this._centerTask = pending;
    pending.then(() => { if (this._centerTask === pending) this._centerTask = null; });
    return task;
  }

  /**
   * Portée du monde, en mètres ; `null` ou `Infinity` : la bulle entière. Elle
   * borne tout ce qui se bâtit autour de l'observateur — tuiles de terrain et
   * vectorielles, carte du sol, arbres, couches — et le suit : terrain à
   * chaque `setCenter`, décor à chaque relève. Le relief lointain n'est à
   * l'image que sans portée.
   *
   * Prend effet au prochain `refresh` ou `mountAt` : la bulle y est recentrée
   * sur la nouvelle portée et le décor refait, même si l'observateur n'a pas bougé.
   *
   * @returns {boolean} vrai si la portée a changé.
   */
  setReach(reach) {
    const next = Number.isFinite(reach) && reach > 0 ? reach : Infinity;
    if (this.disposed || next === this.bubble.reachMeters) return false;
    this.bubble.setReach(next);
    this.groundClass.setReach(next);
    this._reachChanged = true;
    this._incompleteRefresh = true;
    return true;
  }

  /**
   * Monte le monde d'un trait : bulle, décor, puis les files (mailles, semis)
   * vidées avant de rendre la main. Les mailles ne se construisent qu'une
   * fois, après le déblai des chaussées.
   *
   * @param {Object} [options]
   * @param {number} [options.budgetMs] Temps CPU entre deux pauses (8 ms).
   * @param {Uint8Array|Promise<Uint8Array|null>|null} [options.decor] Décor préparé (`prepareDecor`)
   *        à installer au lieu de bâtir. Ne sert qu'à un monde neuf ; absent, illisible ou
   *        préparé pour d'autres réglages, le décor se bâtit sur place.
   * @returns {Promise<boolean>} vrai si le décor a été bâti ou installé.
   */
  async mountAt(lng, lat, { budgetMs = MOUNT_BUDGET_MS, decor = null } = {}) {
    if (this._refreshTask) await this._refreshTask;
    const pause = pauseBetweenTasks;
    if (!decor) this._prefetchTiles(lng, lat);
    // Les tuiles attendent le déblai, qui les remaillerait de toute façon.
    await this._center(lng, lat, { meshes: false, budgetMs, pause });
    const prepared = await Promise.resolve(decor).catch(() => null);
    const built = await this.refresh(lng, lat, { force: true, budgetMs, pause, prepared });
    const budget = new GenerationBudget({ milliseconds: budgetMs, gate: this.generation, pause });
    while (!this.disposed && this.bubble.processRebuildQueue(budgetMs)) await budget.checkpoint();
    while (!this.disposed && this.vegetation.pending) {
      await budget.checkpoint();
      if (!this.disposed) this.vegetation.processQueue(budgetMs);
    }
    this._syncFar();
    return built;
  }

  /**
   * Bâtit le décor de ce point et rend ce qu'il faut pour l'installer ailleurs
   * sans le bâtir (`mountAt({ decor })`). Ne sert qu'à un monde neuf, sous Node
   * ou dans un navigateur. Lève si le décor n'a pas pu être bâti en entier.
   *
   * @returns {Promise<Uint8Array>} À compresser avant de la servir.
   */
  async prepareDecor(lng, lat, options = {}) {
    if (this._decorAnchor) throw new Error('prepareDecor : le monde a déjà un décor');
    this._capture = true;
    try {
      await this.mountAt(lng, lat, { ...options, decor: null });
      if (!(this._capture instanceof Uint8Array)) throw new Error('prepareDecor : décor incomplet');
      return this._capture;
    } finally {
      this._capture = null;
    }
  }

  /**
   * Demande les tuiles vectorielles pendant que le relief se charge : `_refresh`
   * les retrouve en vol ou en cache. Rien hors des régions couvertes, comme lui.
   */
  _prefetchTiles(lng, lat) {
    if (this.disposed || this.generation?.paused || !this.vectorTiles) return;
    if (!this.regionOverride && !regionAt(lng, lat)) return;
    for (const t of this._wantedTiles(lng, lat)) this.vectorTiles.load(t.x, t.y);
  }

  /** Le relief lointain n'accompagne que la bulle entière : une portée le retire de l'image. */
  _syncFar() {
    if (!this.far) return;
    if (Number.isFinite(this.bubble.reachMeters)) this.far.hide();
    else this.far.sync();
  }

  /**
   * Recale les volcans sur la nappe lointaine quand elle change : ils lisent
   * son relief là où la bulle n'en a pas, et la bulle ailleurs.
   */
  _syncVolcanoes() {
    const { volcanoes, far, bubble } = this;
    if (!volcanoes) return;
    const centre = bubble.centerTile;
    if (!far.shown || !bubble.frame || !centre) {
      if (this._volcanoKey !== null) volcanoes.clear();
      this._volcanoKey = null;
      return;
    }
    const key = `${bubble.frame.originLng}/${bubble.frame.originLat}/${far.version}`;
    if (key === this._volcanoKey) return;
    this._volcanoKey = key;
    const vertical = bubble.verticalScale || 1;
    volcanoes.build({
      frame: bubble.frame,
      here: bubble.frame.tileToLocal(centre.x + 0.5, centre.y + 0.5),
      radius: far.radiusMeters,
      elevationAt: (x, z) => far.positionAt(x, z)?.y ?? bubble.surfaceElevationAtLocal(x, z, NaN) * vertical,
    });
  }

  /** Repose les monuments quand le repère, le centre de la bulle ou le décor changent. */
  _syncMonuments(at) {
    const { bubble, far } = this;
    const centre = bubble.centerTile;
    if (!bubble.frame || !centre) return;
    const key = `${bubble.frame.originLng}/${bubble.frame.originLat}/${centre.x}/${centre.y}/${far?.shown ? far.version : ''}/${this._decorVersion}`;
    if (key === this._monumentKey) return;
    this._monumentKey = key;
    const vertical = bubble.verticalScale || 1;
    this.monuments.place({
      frame: bubble.frame,
      here: at,
      elevationAt: (x, z) => (far?.shown ? far.positionAt(x, z)?.y : null) ?? bubble.surfaceElevationAtLocal(x, z, NaN) * vertical,
    });
  }

  /**
   * Refait le décor autour d'un point si quelque chose l'exige.
   *
   * @param {number} lng
   * @param {number} lat
   * @param {Object} [options]
   * @param {boolean} [options.force] Reconstruit sans condition (montage,
   *        changement d'observateur).
   * @returns {Promise<boolean>} vrai si une reconstruction a eu lieu.
   */
  refresh(lng, lat, options = {}) {
    if (this._refreshTask) {
      if (!options.force) return Promise.resolve(false);
      // Une demande forcée (montage, région, mot imposé) interrompt la
      // construction en cours et prend sa suite : la laisser finir bâtirait le
      // décor deux fois. Sa promesse ne se résout qu'une fois son décor bâti.
      this._forcedRefresh = { lng, lat, options };
      this._superseded = true;
      this._forcedTask ??= this._refreshTask.then(() => {
        const next = this._forcedRefresh;
        this._forcedRefresh = this._forcedTask = null;
        return this.disposed ? false : this.refresh(next.lng, next.lat, next.options);
      });
      return this._forcedTask;
    }
    this._superseded = false;
    const settle = () => { if (this._refreshTask === task) this._refreshTask = null; };
    const task = this._refresh(lng, lat, options).finally(settle);
    this._refreshTask = task;
    return task;
  }

  async _refresh(lng, lat, { force = false, budgetMs, pause, prepared = null } = {}) {
    await this.generation?.wait();
    if (this.disposed) return false;
    if (this._reachChanged && !this.disposed) {
      this._reachChanged = false;
      // Les tuiles gagnées attendent le déblai, qui les remaillerait de toute façon.
      await this._center(lng, lat, { meshes: false, budgetMs, pause });
    }
    while (this._centerTask) await this._centerTask;
    if (this.disposed || this._refreshing || this._superseded || !this.vectorTiles || !this.bubble.frame) return false;

    const here = this.bubble.frame.toLocal(lng, lat);
    // Les arbres se sèment à part (file par tuile) : ils doivent connaître la portée avant `sync`.
    const sowing = this.bubble.sowingReachMeters;
    this.vegetation?.setReach?.(Number.isFinite(sowing) ? here : null, sowing, this.bubble.decorStepMeters);
    // Le profil se prend avant tout le reste, et même quand rien n'est périmé :
    // il ne coûte qu'une lecture de tableau et cinq altitudes, et ce qui le lit
    // le lit à la construction de son propre contenu.
    const regionChanged = this._updateLandscape(lng, lat, here);
    const region = this.landscape?.region ?? null;

    // Hors de toute région couverte, le décor **s'éteint** au lieu de se peindre
    // générique. Un paysage tiré dans les listes par défaut ressemble à un
    // paysage, donc personne ne voit qu'il est faux : il montre une campagne
    // française au milieu du Sahara. Rien du tout se lit, lui, du premier coup
    // d'œil — et c'est la réponse honnête tant que le pays n'est pas écrit.
    //
    // On sort avant de charger quoi que ce soit : pas de tuile demandée, pas de
    // semis, pas de rasterisation. Ce qui avait été construit reste en mémoire
    // et se reconstruit en rentrant, `regionChanged` étant alors vrai.
    this.root.visible = region !== null;
    if (!region) return false;

    this._distributeRegion(region);
    // Le relief n'est pas la région (voir `core/region.js`) : c'est lui qui
    // dit si le rapace remplace le corvidé.
    this.life.setRelief(this.landscape?.relief ?? null);
    const wanted = this._wantedTiles(lng, lat);
    if (prepared && !this._decorAnchor) {
      this.vegetation.sync();
      if (await this._installDecor(prepared, { here, wanted, budgetMs, pause })) return !this._incompleteRefresh;
    }
    // Lu pendant que les tuiles arrivent ; le bâti l'attend.
    const surveyed = surveyedNear(lng, lat, BUILDING_RADIUS_M);
    // Tuiles des couches d'objets : celles qui touchent leur rayon.
    // La carte du sol et les cotes d'eau gardent toute la bulle.
    const near = this._tilesWithin(wanted, lng, lat, this._objectReach());

    // La végétation suit les tuiles de la bulle, pas le vectoriel : se resynchronise même sans autre changement.
    this.vegetation.sync();

    // Une seule règle pour tout le décor : il se refait d'un bloc quand
    // l'observateur s'est éloigné du pas de relève de l'ancre, quand le repère,
    // la région ou la surface affichée du terrain ont changé, ou quand des
    // données nouvelles sont arrivées. Jamais une couche seule.
    force ||= this._incompleteRefresh === true;
    const anchor = this._decorAnchor;
    const stale = regionChanged || !anchor || anchor.frame !== this.bubble.frame ||
      anchor.surface !== this.bubble.surfaceGeneration ||
      Math.hypot(here.x - anchor.x, here.z - anchor.z) >= (this.bubble.decorStepMeters ?? DECOR_STEP_M);
    if (!force && !stale && this.vectorTiles.missing(wanted) === 0) return false;

    this._refreshing = true;
    let lotBuilt = false;
    const observed = this._capture ? observeDecor(this) : null;
    try {
      const loadStart = performance.now();
      const entries = await Promise.all(wanted.map((t) => this.vectorTiles.load(t.x, t.y, undefined)));
      this.metrics?.record('chargementVectoriel', performance.now() - loadStart);
      const dataChanged = !this._vectorSnapshot || wanted.length !== this._vectorSnapshot.length ||
        wanted.some((t, i) => {
          const previous = this._vectorSnapshot[i];
          return !previous || previous.x !== t.x || previous.y !== t.y || (previous.entry !== entries[i] && previous.entry !== PREPARED);
        });
      if (!force && !stale && !dataChanged) return false;
      if (this.disposed || this.bubble.disposed || this._superseded) return false;
      this._incompleteRefresh = true;
      this._building = true;
      this.vectorTiles.beginPass?.();
      const cover = splitEntityView(this.vectorTiles, wanted, CLASS_SOURCE_LAYERS);
      const budgetOptions = {
        gate: this.generation,
        ...(budgetMs ? { milliseconds: budgetMs } : { followImage: force }),
        ...(pause ? { pause } : {}),
        onPause: ms => this.metrics?.record('attenteGeneration', ms),
      };
      const budget = new GenerationBudget(budgetOptions);
      const frame = this.bubble.frame;
      const alive = () => !this.disposed && !this.bubble.disposed && this.bubble.frame === frame && !this._superseded;
      // Un booléen tant que le budget tient, une promesse de booléen quand il cède.
      const checkpoint = () => {
        const pause = budget.checkpoint();
        return pause ? pause.then(alive) : alive();
      };
      const rebuild = async (layer, label, ...args) => {
        if (!layer.rebuildSteps) { layer.rebuild(...args); return true; }
        const steps = layer.rebuildSteps(...args);
        let cpu = 0;
        try {
          while (true) {
            const go = checkpoint();
            if (go !== true && !await go) return false;
            const measured = this.metrics?.enabled;
            const start = measured ? performance.now() : 0;
            const result = steps.next();
            if (measured) {
              const ms = performance.now() - start;
              cpu += ms;
              this.metrics.record(`${label}Etape`, ms);
            }
            if (result.done) return true;
            // Une étape confiée à un worker : le fil principal est libre jusqu'à sa réponse.
            if (result.value instanceof Promise) { await result.value; budget.resume(); }
          }
        } finally {
          steps.return?.();
          this.metrics?.record(label, cpu);
        }
      };

      // Le rayon du détail suit la densité du lieu, et toutes les couches le
      // lisent : il se pose avant la première.
      const placeStart = performance.now();
      this.bubble.setDetailBudgetRadius?.(
        budgetedRadius(wallLengthsByDistance(this.vectorTiles, near, frame, here), this._detailBudget)
      );

      // 0. « Sommes-nous en ville ? » — avant tout le monde, parce que la carte
      //    du sol y peint son trottoir et que les chaussées en dépendent (voies
      //    piétonnes jetées, voies redondantes absorbées). Lu une seule fois
      //    ici, puis passé à la voirie et au mobilier, qui posaient la même
      //    question chacun de leur côté.
      const settled = KeptRead.inputs(this.vectorTiles, wanted, frame);
      const { builtUp, builtUpClasses, places, greens, urban, roadUrban } = this._keptSettlement.recall(settled) ??
        this._keptSettlement.keep(settled, readSettlement(this.vectorTiles, wanted, frame));
      // Et « sommes-nous au bord de la mer ? » : la mouette y remplace tout autre oiseau.
      this.life.setSeaDistance(seaDistanceAt(this.vectorTiles, wanted, this.bubble.frame, here));
      this.metrics?.record('preparationLieu', performance.now() - placeStart);

      if (!await checkpoint()) return false;

      // 0 bis. Toits que le MNT a pris pour du relief — avant l'eau, qui lit
      //    le relief corrigé.
      const elevation = this.bubble.elevation;
      const demElevationAt = (x, z) => this.bubble._sample(frame.origin.x + x / frame.scale, frame.origin.y + z / frame.scale, NaN);
      observed?.name(demElevationAt, 'demElevationAt');
      const roofed = KeptRead.inputs(this.vectorTiles, near, frame, elevation, elevation?.revision);
      if (!this._keptRoofs.recall(roofed)) {
        const roofCut = new RoofCut({ frame, elevationAt: demElevationAt });
        if (!await rebuild(roofCut, 'toits', this.vectorTiles, near)) return false;
        this.bubble.setRoofCut?.(roofCut.count ? roofCut : null);
        this._keptRoofs.keep(roofed, roofCut);
      }

      // Les cotes d’eau précèdent les routes et tout ce qui prend appui au sol.
      const waterStart = performance.now();
      const steps = this.waterSteps;
      const watered = KeptRead.inputs(this.vectorTiles, wanted, frame, elevation, elevation?.revision, this.theme, this.bubble.cutBenchM);
      let water = this._keptWater.recall(watered);
      if (!water) {
        const relief = new WaterRelief({
          source: this.vectorTiles, tiles: wanted, frame,
          waterways: this.theme.water.waterways,
          benchM: this.bubble.cutBenchM,
          elevationAt: demElevationAt,
        });
        this.bubble.setWaterRelief(relief.count ? relief : null);
        // Les bords de lac qui tombent : barrages et cascades, sur la cote qui vient d'être publiée.
        const lips = steps && relief.lakes.length ? findWaterLips(relief, readLipHints(this.vectorTiles, wanted, frame)) : [];
        water = this._keptWater.keep(watered, { relief, lips });
      }
      const { lips } = water;
      if (lips.length || steps?.lips.length) steps.rebuild(lips, {
        groundAt: (x, z) => this.bubble.surfaceElevationAtLocal(x, z, NaN) * this.bubble.verticalScale,
        verticalScale: this.bubble.verticalScale, frame,
      });
      this.metrics?.record('preparationEau', performance.now() - waterStart);

      // 1. Occupation du sol — tout le reste la lit.
      const wasReady = this.groundClass.ready;
      if (!await rebuild(this.groundClass, 'carteSol', cover, wanted, here, this.bubble.frame, {
        urban,
        roadUrban,
        builtUp,
        elevationAt: (x, z) => this.bubble.surfaceElevationAtLocal(x, z, NaN),
        demElevationAt,
        roadTiles: near,
        roadRadius: reachedRadius(ROAD_RADIUS_M, this.bubble),
        offload: true,
      })) return false;
      this.bubble.materials.syncGroundClass();
      const classArrived = !wasReady && this.groundClass.ready;

      if (!await checkpoint()) return false;

      // 2. Chaussées — publient l'index et déclenchent le déblai du terrain.
      //    Les profils ferroviaires naturels participent aux franchissements ;
      //    le terrain corrigé est publié avant toute pose du décor.
      const naturalElevation = (x, z) => this.bubble.naturalElevationAtLocal(x, z, 0) * this.bubble.verticalScale;
      const crossing = collectCrossingRails(this.vectorTiles, near, frame, naturalElevation);
      if (!await rebuild(this.roads, 'routes', this.vectorTiles, near, here, {
        urban,
        roadUrban,
        groundKindAt: (x, z) => {
          const surface = this.groundClass.coverAt(x, z);
          return surface ? SURFACE_KINDS.indexOf(surface) + 1 : 0;
        },
        waterAt: water.relief.count ? (x, z) => water.relief.sample(x, z, 0, WATER_PROBE).inWater : null,
        railwaySegments: crossing.rails,
        railwayBridges: crossing.bridges,
      })) return false;

      if (!await checkpoint()) return false;

      // Le semis lit les triangles affichés : leur correction doit être terminée
      // avant toute pose. Chaque étape garde le budget du terrain.
      while (this.bubble.processRebuildQueue(budgetMs)) {
        if (!await checkpoint()) return false;
      }

      // 2 bis. Ouvrages d'art — après les chaussées, dont ils habillent les
      //    travées et les têtes de tunnel.
      if (!await rebuild(this.bridges, 'ponts', this.roads.roadSegments, here, {
        earthworks: this.roads.earthworks, areas: this.roads.junctionAreas, roadIndex: this.roads.elevationIndex,
      })) return false;
      this.bubble.setTunnelMouths?.(this.bridges.tunnelMouths ?? []);

      if (!await checkpoint()) return false;

      // 2 ter. Voie ferrée — lit le terrain corrigé, publie son emprise et les voies des trains.
      if (!await rebuild(this.railways, 'rails', this.vectorTiles, near, here)) return false;
      this.trains.setTracks(this.bubble.frame, this.railways.tracks, here);

      if (!await checkpoint()) return false;


      // Bâti, rues et jardins ne refont que le sol que personne ne tient encore.
      const lot = this._nextLot(here, regionChanged, wanted, entries);
      const inLot = (layer) => (lot.whole ? layer : { rebuildSteps: (...args) => stepsInLot(this.bubble, lot, layer.rebuildSteps(...args)) });

      // 4. Bâti — après les chaussées, dont l'emprise rabote ce qu'une
      //    empreinte pose sur la voie (la donnée en pose : le tracé de la route
      //    et le contour du bâti viennent de deux relevés différents).
      //    Là où le pays dit son bâti mal relevé, les parcelles vides des rues
      //    habitées reçoivent des maisons (`buildingInfill`).
      const infill = infillAllowed(region) ? {
        streets: this.roads.roadSegments,
        builtUpClasses,
        greens,
        blocked: (x, z) => { const surface = this.groundClass.surfaceAt(x, z); return surface === 'water' || surface === 'wetland'; },
      } : null;
      if (!await rebuild(inLot(this.buildings), 'batiments', this.vectorTiles, near, here, {
        roadIndex: this.roads.index, builtUp, places, infill, surveyed: await surveyed,
        // La famille des baies lit la matière sous le bâtiment : `pavement` en ville, `bare` en zone d'activité.
        surfaceAt: (x, z) => this.groundClass.surfaceAt(x, z),
      })) return false;

      if (!await checkpoint()) return false;

      // 4 bis. Voirie — après chaussées et bâti.
      // Le carré d'un monument compte comme bâti : rien n'y pousse, rien ne s'y pose.
      const standing = monumentFootprints(monumentsWithin(this.bubble.frame, here));
      const fabric = new FabricIndex([...this.buildings.footprints, ...standing]);
      if (!await rebuild(inLot(this.streets), 'rues', this.roads.roadSegments, here, {
        builtUp,
        fabric,
        urban,
        roadIndex: this.roads.index,
        // Les surfaces de carrefour : elles arrêtent les rives de tronçon et
        // portent les coins de rue.
        areas: this.roads.junctionAreas,
      })) return false;

      if (!await checkpoint()) return false;

      // 4 ter. Jardins — après le bâti (maisons) et la voirie (bande revêtue).
      if (!await rebuild(inLot(this.gardens), 'jardins', this.buildings.houses, here, this.streets.index)) return false;
      if (!lot.whole) this._lots.keep(lot);
      lotBuilt = true;

      if (!await checkpoint()) return false;

      // 5. Mobilier — tronçons et index des chaussées, compte de bâtiments
      //    (`fabric`), emprise ferroviaire, lieux nommés (`places`).
      if (!await rebuild(this.furniture, 'mobilier',
        cover,
        near,
        here,
        this.roads.roadSegments,
        this.roads.index,
        this.roads.junctions,
        builtUp,
        fabric,
        this.railways.index,
        places,
        {
          // Les surfaces de carrefour : un panneau de priorité se pose à une
          // bouche, et la bouche n'existe que là.
          areas: this.roads.junctionAreas,
          // Maisons du bâti déjà posé — voir `furniture/domesticFauna.js`.
          houses: this.buildings.houses,
          garlandFacades: this.buildings.garlandFacades,
          surveyed: this.buildings.surveyedSites,
        }
      )) return false;

      if (!await checkpoint()) return false;

      // 5 bis. Le sol entre une chaussée et sa haie de bas-côté : de l'herbe,
      //    peinte sur la carte une fois les haies posées. Avant les arbres et
      //    les cultures, qui la relisent.
      this.groundClass.paintVerges(this.furniture.verges);
      if (!await this._dressDecor({ here, checkpoint, replant: classArrived || regionChanged })) return false;

      this._vectorSnapshot = wanted.map((t, i) => ({ x: t.x, y: t.y, entry: entries[i] }));
      this._decorAnchor = { x: here.x, z: here.z, frame, surface: this.bubble.surfaceGeneration };
      this._incompleteRefresh = false;
      if (observed) this._capture = captureDecor(this, observed, { here, lng, lat });
      return true;
    } catch (e) {
      console.warn('[world] décor partiel', e?.message || e);
      return false;
    } finally {
      // Un lot posé à moitié ne se complète pas : le prochain remplacera tout.
      if (!lotBuilt && this._building) this._lots.clear();
      this.vectorTiles?.endPass?.();
      this._refreshing = false;
      this._building = false;
    }
  }

  /** Ce qui pousse et vit sur un décor posé, bâti ici ou relu d'un décor préparé. */
  async _dressDecor({ here, checkpoint, replant }) {
    // 6. Arbres — après les chaussées, dont l'emprise décide où le semis
    //    s'interrompt. Chaque tuile est resemée à sa place, sans rien
    //    retirer : l'emprise et le terrain ont pu changer. Seuls l'arrivée de
    //    la carte du sol et un changement de région font tout replanter.
    this.vegetation.sync({ replant, resettle: true });
    this.vegetation.setPlants('plantations-mobilier', this.furniture.trees);
    this.vegetation.setPlants('vergers-mobilier', this.furniture.orchardTrees, { thinned: true });
    this.vegetation.setPlants('plantations-jardins', this.gardens.trees);
    this.vegetation.update(here.x, here.z);

    if (!await checkpoint()) return false;

    // 7. Cultures — même carte que le sol.
    this.crops.invalidate();
    // Les haies de bas-côté, posées par le mobilier, bornent le champ.
    this.crops.setVerges(this.furniture.verges);
    this.crops.update(here.x, here.z, { force: true });

    if (!await checkpoint()) return false;

    // 8. Bêtes et tracteurs à faire vivre. Publiés par le mobilier (fermes,
    //    labours), qui seul a lu les tuiles : c'est l'endroit où une couche
    //    animée par image reprend le travail d'une couche reconstruite
    //    tous les 250 mètres.
    this.fauna.setAnimals(this.furniture.fauna, here);
    this.tractors.setTractors(this.furniture.tractors, here);

    this._decorVersion++;
    // Maillages neufs : ils naissent éteints, il faut leur repasser l'heure.
    this._night = null;
    return true;
  }

  /**
   * Installe un décor préparé (`prepared/preparedDecor.js`) dans un monde neuf,
   * à la place des étapes 0 à 5 de `_refresh`. Faux s'il ne convient pas : le
   * monde n'a pas bougé et se bâtit sur place.
   */
  async _installDecor(prepared, { here, wanted, budgetMs, pause }) {
    const start = performance.now();
    const installed = installDecor(this, prepared);
    if (!installed) return false;
    this.metrics?.record('decorPrepare', performance.now() - start);
    const { bubble } = this;
    const frame = bubble.frame;
    const budget = new GenerationBudget({ gate: this.generation, ...(budgetMs ? { milliseconds: budgetMs } : {}), ...(pause ? { pause } : {}) });
    const checkpoint = async () => { await budget.checkpoint(); return !this.disposed && bubble.frame === frame && !this._superseded; };
    this._incompleteRefresh = true;
    while (bubble.processRebuildQueue(budgetMs)) if (!await checkpoint()) return true;
    bubble.setTunnelMouths(installed.mouths);
    this.trains.setTracks(frame, this.railways.tracks, here);
    if (!await this._dressDecor({ here, checkpoint, replant: true })) return true;
    // Les tuiles de ce décor n'ont pas été lues ici : leur arrivée ne le périme pas.
    this._vectorSnapshot = wanted.map((t) => ({ x: t.x, y: t.y, entry: PREPARED }));
    this._decorAnchor = { ...installed.at, frame, surface: bubble.surfaceGeneration };
    this._lotSources = { frame, surface: bubble.surfaceFineness(), theme: this.theme, reach: bubble.decorReachMeters, read: new Map() };
    this._incompleteRefresh = false;
    return true;
  }

  /**
   * Le lot de cette relève. Ce que les précédents tiennent est oublié d'un bloc
   * si leurs sources ont changé, et par colonnes une fois hors de portée.
   */
  _nextLot(here, regionChanged, tiles, entries) {
    const reach = this.bubble.decorReachMeters;
    if (!Number.isFinite(reach)) { this._lots.clear(); this._lotSources = null; return WHOLE_LOT; }
    const before = this._lotSources;
    const read = new Map(tiles.map((t, i) => [`${t.x}/${t.y}`, entries[i]]));
    const sources = { frame: this.bubble.frame, surface: this.bubble.surfaceFineness(), theme: this.theme, reach, read };
    this._lotSources = sources;
    if (regionChanged || !before || before.frame !== sources.frame ||
      before.theme !== sources.theme ||
      [...read].some(([key, entry]) => before.read.has(key) && before.read.get(key) !== entry)) {
      this._lots.clear();
    }
    // Le décor tenu repose sur le sol et les chaussées lus alors : là où ils ont bougé, il est à refaire.
    const roads = this.roads.takeMoves?.() ?? [];
    const moved = this._lots.kept.length ? [...this.bubble.surfaceMovedSince(before.surface), ...roads] : [];
    this._lots.release(here.x, here.z, reach, moved.map((r) => ({
      minX: r.minX - SURFACE_MARGIN_M, maxX: r.maxX + SURFACE_MARGIN_M, minZ: r.minZ - SURFACE_MARGIN_M, maxZ: r.maxZ + SURFACE_MARGIN_M,
    })));
    // Une portée qui s'ouvre est un chargement : son bord se montre sans attendre ses voisins.
    const fringe = !this._lots.kept.length || reach > before.reach ? LOT_FRINGE_M : 0;
    return this._lots.next({ x: here.x, z: here.z, radius: reach - fringe, fringe });
  }

  /**
   * Passe le dossier de région à tout ce qui choisit un contenu dans une liste.
   * Avant toute construction : les essences d'un bois, la pierre d'un village,
   * l'assolement d'une carte de cultures et le bétail d'un pré doivent l'avoir
   * en main avant de poser quoi que ce soit.
   *
   * Chaque couche y prend ce qui la regarde — la matrice, les essences, les
   * matériaux — plutôt que de recevoir sept arguments dont elle ignore six.
   *
   * La couleur du sol se pose à deux endroits qui doivent recevoir le **même**
   * facteur (`soilWashFor`) : l'albédo du sol dans le shader et les tiges de
   * culture du premier plan. La redistribution, elle,
   * est déclenchée par `regionChanged` — la teinte est écrite dans les
   * instances.
   */
  _distributeRegion(region) {
    this.vegetation.setRegion(region);
    this.buildings.setRegion(region);
    this.groundClass.setRegion(region);
    this.furniture.setRegion(region);
    this.bubble.materials.setRegion(region);
    // Le couvert vu de loin imite le bois du pays : sa couleur, sa hauteur, sa densité.
    const forest = forestComposition(region?.trees, this.theme);
    this.bubble.materials.setCanopyStand({ turned: turnedShare(forest, this.theme.trees), ...forestStand(forest) });
    this.far?.setPalette(this.bubble.materials.farPalette);
    this.far?.setGapRules(farGapRules(region?.matrix, this.theme.terrain));
    this.crops.setRegion(region);
  }

  /**
   * Repose la question de la région et du relief.
   *
   * Appelée à chaque `refresh`, donc à chaque fois que l'observateur a bougé
   * assez pour justifier d'y regarder — jamais par image. La lecture elle-même
   * est dans `core/landscape.js`, avec la raison pour laquelle elle n'est pas
   * mémoïsée.
   *
   * @returns {boolean} vrai si la **région** a changé — c'est le seul
   *          changement qui périme du décor déjà posé, une altitude qui glisse
   *          de dix mètres n'en périmant aucun.
   */
  _updateLandscape(lng, lat, here) {
    const before = this.landscape?.region ?? null;
    this.landscape = landscapeAt(lng, lat, here, {
      bubble: this.bubble,
      override: this.regionOverride || (this._landscapeFrame === this.bubble.frame ? this._baseRegion : null),
    });
    this._landscapeFrame = this.bubble.frame;
    this._baseRegion = this.landscape?.region ?? null;
    if (this.landscape && this.regionWord) this.landscape.region = this._withRegionWord(this._baseRegion);
    return (this.landscape?.region ?? null) !== before;
  }

  /** Tuiles vectorielles couvrant la bulle autour d'un point. */
  _wantedTiles(lng, lat) {
    const center = lngLatToTile(lng, lat, this.bubble.zoom);
    const half = Math.floor(this.bubble.blockSize / 2);
    const tiles = coveringTiles(
      Math.floor(center.x),
      Math.floor(center.y),
      half,
      this.bubble.zoom,
      this.vectorTiles.zoom
    );
    return this._tilesWithin(tiles, lng, lat, Math.max(this.bubble.reachMeters, this._objectReach()));
  }

  /**
   * Rayon dont on lit les tuiles pour les objets. Un `detail.radius` dit où la
   * scène finira : une portée plus courte n'est alors qu'une étape du montage,
   * et lire d'emblée les mêmes tuiles évite de refaire le graphe des routes.
   */
  _objectReach() {
    const { detailRadiusMeters, reachMeters } = this.bubble;
    return Number.isFinite(detailRadiusMeters) ? detailRadiusMeters : reachMeters;
  }

  /** Carré de la portée du décor autour d'un point local, marge comprise ; `null` sans portée. */
  _reachBounds(here) {
    if (!Number.isFinite(this.bubble.reachMeters)) return null;
    const span = this.bubble.reachMeters * REACH_MARGIN + REACH_MARGIN_M;
    return { minX: here.x - span, maxX: here.x + span, minZ: here.z - span, maxZ: here.z + span };
  }

  /**
   * Ne garde des tuiles du bloc que celles qui touchent le disque de `radius`
   * (marge comprise : la carte du sol lit un peu au-delà de ce qui est bâti) :
   * la portée du monde, ou le rayon des objets pour leurs couches.
   * Une scène de quelques dizaines de mètres ne charge ainsi que la tuile où
   * elle se trouve, et sa voisine si elle est tout près du bord.
   */
  _tilesWithin(tiles, lng, lat, radius) {
    if (!tiles.length || !Number.isFinite(radius)) return tiles;
    const zoom = tiles[0].z;
    const here = lngLatToTile(lng, lat, zoom);
    const span = radius * REACH_MARGIN + REACH_MARGIN_M;
    const r = span / tileSizeMeters(zoom, lat);
    const kept = tiles.filter((t) => {
      const dx = Math.min(Math.abs(here.x - t.x), Math.abs(here.x - (t.x + 1)));
      const dy = Math.min(Math.abs(here.y - t.y), Math.abs(here.y - (t.y + 1)));
      const inX = here.x >= t.x && here.x <= t.x + 1;
      const inY = here.y >= t.y && here.y <= t.y + 1;
      return (inX || dx <= r) && (inY || dy <= r);
    });
    return kept.length ? kept : tiles;
  }

  /**
   * Déclenche la traversée d'une bête devant l'observateur.
   *
   * C'est le seul endroit du moteur où une application peut demander qu'il se
   * passe **quelque chose**, à un instant qu'elle choisit. Le trajet lui-même
   * se compose dans `layers/faunaCrossing.js` ; ce verbe le confie à la couche
   * qui le joue.
   *
   * @param {Object} options Voir `planFaunaCrossing` : espèce, position et
   *        direction du regard de l'observateur, et les réglages du trajet.
   * @returns {Object|null} La bête lancée (à repasser à
   *          `fauna.cancelCrossing` pour l'interrompre), ou `null` si la
   *          traversée ne peut pas être composée.
   */
  crossFauna(options = {}) {
    if (this.disposed) return null;
    const beast = planFaunaCrossing({
      ...options,
      bubble: this.bubble,
      coats: this.theme.fauna?.coats,
    });
    return beast ? this.fauna.addCrossing(beast) : null;
  }

  /**
   * Range un groupe de spectateurs qui encouragent au bord de la route la plus
   * proche de `at`. Comme `crossFauna`, c'est un événement : il ne dépend pas
   * du lieu, et s'oublie une fois l'observateur passé au large.
   *
   * @param {Object} options Voir `planCheer` : `at`, `ahead`, `count`, `side`, `spreadM`.
   * @returns {Object|null} Le groupe (à repasser à `spectators.cancel`), ou
   *          `null` sans chaussée à portée.
   */
  cheer({ at, ...options } = {}) {
    const frame = this.bubble?.frame;
    if (this.disposed || !frame || !at) return null;
    // Graine tirée du lieu, au dix-millième de degré : le même carrefour
    // rassemble les mêmes spectateurs, quel que soit l'instant de la demande.
    const here = frame.toLngLat(at.x, at.z);
    const seed = hash32(Math.round(here.lng * 1e4), Math.round(here.lat * 1e4));
    const people = planCheer({
      ...options,
      roads: this.roads,
      groundAt: (x, z) => this.groundElevationAt(x, z),
      x: at.x,
      z: at.z,
      seed,
      outfits: this.spectators.outfitCount,
    });
    return this.spectators.addGroup(people, frame);
  }

  /**
   * Tire un feu d'artifice du sol, `altitudeM` mètres au-dessus : un événement,
   * comme `crossFauna` ; voir `Fireworks.launch`.
   */
  launchFireworks({ lng, lat, altitudeM = 0, ...options } = {}) {
    const { frame } = this.bubble;
    if (!frame || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    const { x, z } = frame.toLocal(lng, lat);
    const y = this.groundElevationAt(x, z);
    if (!Number.isFinite(y)) return null;
    return this.fireworks.launch({ lng, lat, x, y: y + altitudeM, z }, frame, options);
  }

  /**
   * Lève un vol d'étourneaux d'une lisière près de `at`. Un événement, comme
   * `crossFauna` ; voir `LifeLayer.raiseStarlings`.
   */
  raiseStarlings({ at, forward = null } = {}) {
    if (this.disposed) return null;
    return this.life.raiseStarlings(at, this._lifeGround, forward);
  }

  /**
   * Pose une rangée d'hirondelles sur la ligne aérienne la plus proche de
   * `at`. Un événement, comme `crossFauna` ; voir `LifeLayer.perchSwallows`.
   */
  perchSwallows({ at } = {}) {
    if (this.disposed) return null;
    return this.life.perchSwallows(at, this._lifeGround);
  }

  /**
   * Travail d'une image : les files étalées et ce qui bouge (une tuile
   * plantée, une tuile de terrain recousue par image au plus, pour éviter l'à-coup).
   *
   * @param {number} delta Secondes écoulées.
   * @param {{x:number,y:number,z:number}} at Position de l'observateur dans la scène.
   */
  groundElevationAt(x, z) {
    return this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale;
  }

  advance(delta, at) {
    if (this.disposed) return;
    if (!this._building) {
      this.vegetation.processQueue();
      this.bubble.processRebuildQueue();
    }
    this._syncFar();
    this._syncVolcanoes();
    this._syncMonuments(at);
    this.volcanoes?.advance(delta);
    this.fireworks.advance(delta, this.bubble.frame);
    // Les rides de l'eau vivent dans le shader de terrain, avec elle.
    this.bubble.materials.advanceWater(delta);
    this._advanceCanopyInside(delta, at);
    this.vegetation.advance(delta);
    if (!this._building) this.vegetation.update(at.x, at.z);
    this.crops.advance(delta);
    if (!this._building) this.crops.update(at.x, at.z);
    this.life.advance(delta, at, this._lifeGround);
    this.buildings.advance(delta);
    // La position sert à `faunaLayer` pour n'oublier une traversée déclenchée
    // qu'une fois l'observateur passé au large, et pour faire fuir une bête
    // marquée `flee` qui le voit approcher ; l'échantillonnage du relief lui
    // est nécessaire pour tracer cette fuite (voir `faunaLayer._checkFlee`).
    this.fauna.advance(delta, at, (x, z) => this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale, this.bubble.frame);
    this.tractors.advance(delta);
    this.spectators.advance(delta, at, this.bubble.frame);
    this.trains.advance(delta, at);
    this.furniture.advanceSignals(delta);
    this.furniture.advanceRotor(delta);
    this.furniture.advanceWind(delta);
    this.furniture.advanceLighthouses(delta);
    this.furniture.advanceObstacleLights(delta);
    this.furniture.advanceGhosts(delta);
  }

  /**
   * Part de l'observateur dans un bois, fondue sur une seconde environ pour
   * que franchir une lisière ne bascule pas tout le sol — sauf d'un bond, où
   * il n'y a rien à fondre. Le shader y ajoute la hauteur de l'œil au-dessus
   * de `at.y`, le sol sous lui.
   */
  _advanceCanopyInside(delta, at) {
    let target = 0;
    if (this.groundClass.ready) {
      const wood = this.groundClass.woodAt(at.x, at.z);
      target = Math.min(1, Math.max(0, (wood - CANOPY_INSIDE_WOOD[0]) / (CANOPY_INSIDE_WOOD[1] - CANOPY_INSIDE_WOOD[0])));
    }
    const last = this._canopyInsideAt;
    const leap = !last || Math.hypot(at.x - last.x, at.z - last.z) > CANOPY_INSIDE_LEAP_M;
    this._canopyInsideAt = { x: at.x, z: at.z };
    const current = leap ? target : this._canopyInside;
    this._canopyInside = current + (target - current) * Math.min(1, (delta || 0) / CANOPY_INSIDE_EASE_S);
    this.bubble.materials.setCanopyInside(this._canopyInside, at.y);
  }

  /**
   * Allume ou éteint l'éclairage artificiel. Idempotent : une seule mesure de la nuit, celle du ciel.
   * @param {number} mix Part de nuit, de 0 à 1.
   */
  setNight(mix) {
    if (this.disposed || mix === this._night) return;
    this._night = mix;
    this.buildings.setNight(mix);
    this.furniture.setNight(mix);
    this.life.setNight(mix);
    this.tractors.setNight(mix);
    this.trains.setNight(mix);
    this.volcanoes?.setNight(mix);
    this.monuments.setNight(mix);
    this.fireworks.setNight(mix);
  }

  setWaterLight(light) {
    if (!this.disposed) this.bubble.materials.setWaterLight(light);
  }

  /**
   * Accorde le vent de toute la végétation, des éoliennes et des oiseaux.
   * Idempotent, comme `setNight`.
   *
   * @param {{amplitude:number, speed:number}} field Voir `windField` — le
   *        feuillage n'a besoin que de ça, il ne connaît pas de direction.
   * @param {Object} [weather] État météo résolu (`resolveWeather`) — sa force
   *        (`wind`) et sa direction (`windDirection`) pilotent le rotor des
   *        éoliennes et le cap des oiseaux.
   */
  setWind(field, weather = null) {
    if (this.disposed || !field) return;
    const direction = weather ? weather.windDirection : 0;
    const force = weather ? weather.wind : 0;
    const unchanged =
      this._wind &&
      field.amplitude === this._wind.amplitude &&
      field.speed === this._wind.speed &&
      direction === this._wind.direction &&
      force === this._wind.force;
    if (unchanged) return;
    this._wind = { amplitude: field.amplitude, speed: field.speed, direction, force };
    this.vegetation.setWind(field);
    this.crops.setWind(field);
    this.furniture.setWind(field);
    this.furniture.setWindDirection(direction, force);
    this.life.setWindDirection(direction);
    this.tractors.setWindDirection(direction);
    this.buildings.setWindDirection(direction);
  }

  /**
   * Mouille le sol (terrain, chaussée, voirie). Bâtiments et mobilier restent secs.
   * @param {number} value De 0 (sec) à 1 (détrempé).
   */
  setWetness(value) {
    if (this.disposed || value === this._wetness) return;
    this._wetness = value;
    this.bubble.materials.setWetness(value);
    this.roadMaterials.setWetness(value);
    this.streets.setWetness(value);
  }

  /**
   * Efface par tramage les arbres entre la caméra et le sujet suivi. Seul le
   * rendu change : ombres et semis restent ceux du lieu.
   * @param {{x:number,y:number,z:number}|null} from Caméra ; `null` désactive.
   * @param {{x:number,y:number,z:number}|null} to Sujet.
   * @param {{fromRadius?:number, toRadius?:number}} [options] Rayons, en mètres.
   */
  setSightline(from, to, options) {
    if (this.disposed) return;
    setSightline(this.sightline, from, to, options);
    this.furniture.updateSightline();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._warmup?.dispose();
    this.generation?.dispose();
    this.life.dispose();
    this.fauna.dispose();
    this.spectators.dispose();
    this.tractors.dispose();
    this.trains.dispose();
    this.furniture.dispose();
    this.crops.dispose();
    this.vegetation.dispose();
    this.gardens.dispose();
    this.streets.dispose();
    this.buildings.dispose();
    this.railways.dispose();
    this.bridges.dispose();
    this.waterSteps?.dispose();
    this.roads.dispose(); // avant la bulle : retire son déblai en partant
    this.roadMaterials.dispose();
    this.vectorTiles?.dispose();
    this.groundClass.dispose();
    this.volcanoes?.dispose();
    this.monuments.dispose();
    this.fireworks.dispose();
    this.far?.dispose();
    this.bubble.dispose();
    this._scene?.remove(this.root);
  }
}
