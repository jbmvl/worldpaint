import { finishGeneration } from '../core/generationSteps.js';
/*
 * furnitureLayer — le coordinateur du mobilier. Il tient ce que toutes les
 * familles partagent — les accumulateurs, l'emprise routière, la pose d'un
 * objet, les haies, le rendu et les animations — et appelle chaque famille
 * dans l'ordre (voir `rebuild`). Les étapes cèdent entre les familles avant
 * de publier les maillages ; le compositeur décide quand rendre la main. Les règles propres à une famille vivent dans
 * `furniture/`, une par module ; c'est là qu'on va, et non ici, pour changer
 * un garde-corps, une limite de parcelle ou un repère d'horizon.
 *
 * Deux façons de dessiner : le linéaire (haies, murets, clôtures, glissières,
 * talus, câbles) est balayé le long d'une polyligne (`appendProfile`), une
 * seule géométrie fusionnée par matière ; le ponctuel (lampadaires, poteaux,
 * panneaux, bornes, bâtiments agricoles) est instancié, un `InstancedMesh` par
 * forme. Une famille n'écrit jamais ailleurs que dans ces accumulateurs.
 * Les feux des phares et les balises d'obstacle ont leurs lots animés propres.
 * Une pose qui exige du sol vérifie le support affiché ; une cote de
 * chaussée seule ne peut porter un objet au-dessus du vide.
 *
 * Rien ne se pose sur la chaussée ni la voie ferrée (`RailwayLayer` publie
 * son propre `RoadIndex`, comme les routes) — `_onRoad` et `_clipOffRoad`
 * interrogent les deux indistinctement. Le mobilier de rive fait exception et
 * c'est voulu : sa place est dans l'emprise de **sa** chaussée, pas de celle
 * d'en face (`_onOtherPavement`).
 *
 * Ce qui bouge n'est pas posé ici : le mobilier publie les bêtes (`fauna`)
 * pour `faunaLayer`, et les arbres (`trees`) pour `vegetationLayer`. Le
 * compositeur transmet ces listes ; chaque rendu les anime
 * par image — cette couche, elle, ne pose qu’une fois par dalle.
 */

import { plantedTree, seafrontPalms, SEAFRONT_PALM_M } from './plantedTrees.js';
import { nearSea, seaRingsIn } from './coast.js';
import { buildGapTrees } from './furniture/gapTrees.js';
import { collectWaterwayCanes, placeCaneClumps } from './furniture/caneBrakes.js';
import { placeRoadsideWild } from './furniture/roadsideWild.js';
import { defaultTheme } from '../themes/default.js';
import { stoneTintFor } from '../core/regionInterpretation.js';
import { trimTriangles } from '../core/clipRect.js';
import { coloredProfileGeometrySteps } from './profileGeometry.js';
import {
  createProfileBuffer,
  appendProfile,
  pathFrames,
  resamplePath,
} from './ribbonGeometry.js';
import {
  hedgeStyleFor,
  appendFoliageRow, createFoliageBuffer, distanceAlong, foliageView,
} from './hedgeGeometry.js';
import { BARREN_SURFACES } from '../terrain/surfaceClassification.js';
import { facetJitter } from './facetJitter.js';
import { edgeClearance } from './roadEdges.js';
import { LEVEL_GROUND } from './roadWorks.js';
import { collectBuiltUpAreas, collectPlaceNames } from './settlement.js';
import { installSightlineClearing, sightlineCrosses } from '../materials/sightlineClearing.js';
import { advanceFoliageWind, setFoliageWind } from '../materials/foliageMaterial.js';
import { installFoliageSnow, snowLiftWeights, snowLook, snowOnSweptCrest, snowOrigin, SNOW_LIFT_ATTRIBUTE } from '../terrain/snowCover.js';
import { LabelAtlas, pushLabelQuad, labelFontPxForCellHeight, LABEL_PX_PER_M } from '../materials/labelAtlas.js';
import {
  clipOutsideCorridor,
  filterOutsideCorridor,
  inCorridor,
} from './roadCorridor.js';
import { CombinedIndex } from './roadGraph.js';
import { VergeStrips } from './vergeStrips.js';
import { mergeLots } from './furniture/lot.js';
import { LighthouseLight } from './lighthouseLight.js';
import { ObstacleLights } from './obstacleLights.js';
import { CemeteryGhosts } from './cemeteryGhosts.js';
import {
  Kit,
  FURNITURE_BUILDERS,
  createFurnitureGeometries,
  createFurnitureMaterial,
  createFurnitureRotorMaterial,
  createFurnitureGreenhouseMaterial,
  setGroundGrain,
  setWindSway,
  advanceFurnitureRotor,
  createGlowMaterial,
  createGlowGeometry,
  createLightPoolGeometry,
  createLightPoolMaterial,
  createLampGlassGeometries,
  createLampGlassMaterial,
  furnitureSpecsFor,
  furnitureColorsForStone,
  stoneFurnitureItems,
  LAMP_HEAD_HEIGHT_M,
  TRAFFIC_LENS_REACH_M,
} from './furnitureKit.js';
import { roadsideYaw, coatFor } from './furniturePlacement.js';
import {
  BOUNDARY_MIN_LENGTH_M,
  DRY_STONE_WALL_SAMPLE_M,
  FLAT_SHADED_LINEAR_KINDS,
  FOLIAGE_LINEAR_KINDS,
  FURNITURE_LIMITS,
  FURNITURE_SINK_M,
  LINEAR_KINDS,
  POINT_ITEMS,
  MARKET_CHALET_ITEMS,
  GROUND_GRAIN_ITEMS,
  WIND_SWAY_ITEMS,
  ON_DEMAND_ITEMS,
  PLANTED_TREE,
} from './furniture/catalog.js';
import { buildRoadsideSteps } from './furniture/roadsideFurniture.js';
import { buildCrossings, buildJunctionSigns, trafficPhaseAt } from './furniture/junctionFurniture.js';
import { buildParcelsSteps } from './furniture/parcels.js';
import { buildTownSquares } from './furniture/townTrees.js';
import { buildTownPlots } from './furniture/townPlots.js';
import { buildChristmasMarkets } from './furniture/christmasMarket.js';
import { buildChristmasGarlands, syncGarlandGlow } from './furniture/christmasGarlands.js';
import {
  buildVillageLandmarks,
  buildRocksSteps,
  buildWindFarms,
  buildLandmarks,
  buildPeakLandmarks,
  collectProtectedAreas,
  buildCoastalLandmarks,
  buildNamedLighthouses,
  buildRidgeTrees,
} from './furniture/landmarks.js';
import { buildBiomeDebrisSteps } from './furniture/biomeDebris.js';
import { buildReedBeltsSteps } from './furniture/reedBelts.js';
import { buildWatersideTrees } from './furniture/watersideTrees.js';
import { buildRoosts } from './furniture/roosts.js';
import {
  buildPointsOfInterest,
  collectChurches,
  publishFountains,
  normalizeExtraFountains,
  placeExtraFountains,
  removeExtraFountains,
} from './furniture/pointsOfInterest.js';
import { buildDomesticFauna } from './furniture/domesticFauna.js';
import { buildGardenSnowmen } from './furniture/winterFurniture.js';
import { buildFlamingoColonies, buildOpenPastureFauna } from './furniture/parcelFauna.js';

/** Pierres posées au sol : elles portent la neige comme les houppes (`rockMaterial`). */
const SNOW_CAPPED_ITEMS = new Set(['rockSmall', 'rockBoulder', 'rockOutcrop']);

/*
 * Ré-exports : le mobilier reste une seule adresse vue de l'extérieur, quelle
 * que soit la famille qui porte réellement la règle.
 */
export {
  BOUNDARY_MIN_LENGTH_M,
  BOUNDARY_SAMPLE_M,
  FURNITURE_LIMITS,
  FURNITURE_RADIUS_M,
  FURNITURE_SINK_M,
  LINEAR_KINDS,
  POINT_ITEMS,
  SIGN_ITEMS,
} from './furniture/catalog.js';
export {
  isSettlementEdgeRun,
  SIGN_PLACE_NAME_MAX_M,
  SIGN_PLACE_NAME_FABRIC_RADIUS_M,
  SIGN_PLACE_NAME_MIN_GAP_M,
  STREET_LAMP_CHURCH_RADIUS_M,
} from './furniture/roadsideFurniture.js';
export { churchWithin } from './furniture/pointsOfInterest.js';
export { trafficPhaseAt, TRAFFIC_CYCLE_S } from './furniture/junctionFurniture.js';
export { ROCK_CUT_MIN_RISE_M } from './furniture/roadsideRelief.js';
export { POI_CLEARANCE_M } from './furniture/pointsOfInterest.js';
export { HERD_EMPTY_ODDS } from './furniture/parcelFauna.js';
export {
  FARMSTEAD_MAX_HECTARES,
  FARMSTEAD_CLUSTER_RADIUS_M,
  FARMSTEAD_CLUSTER_MIN_BUILDINGS,
  FARMSTEAD_SHARE,
  GREENHOUSE_MIN_LENGTH_M,
  GREENHOUSE_MAX_LENGTH_M,
  GREENHOUSE_SPACING_M,
} from './furniture/parcels.js';
export {
  LANDMARK_RADIUS_M,
  LANDMARK_CLEARANCE_M,
  RIDGE_TREE_CLEARANCE_M,
  ROCK_RADIUS_M,
  ROCK_CELL_M,
  VILLAGE_HAMLET_MAX_BUILDINGS,
  VILLAGE_TOWN_MAX_BUILDINGS,
} from './furniture/landmarks.js';

/** Diamètre de la nappe de lumière au sol, en mètres. */
export const LAMP_POOL_M = 17;
/** Sel du grain du muret de pierre sèche (`facetJitter`). */
const DRY_STONE_WALL_SEED = 5521;

export class FurnitureLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble     Instance `TerrainBubble`.
   * @param {Object} [options.groundClass] Instance `GroundClassMap` — sert à ne
   *        pas planter d'alignement au milieu d'un bois déjà planté.
   */
  constructor({ THREE, scene, bubble, groundClass = null, theme = defaultTheme, sightline = null }) {
    this.THREE = THREE;
    this.theme = theme;
    this._placeNameSign = theme.furniture.placeNameSign || defaultTheme.furniture.placeNameSign;
    /**
     * Dossier de région du lieu, ou `null`. Posé par le compositeur. Il décide
     * de quatre choses ici : le bétail d'une pâture, le traitement de ses
     * limites (`BOUNDARY_MIXES`), l'essence d'un alignement de route — ces deux
     * dernières dessinant la trame du paysage agraire, qui se lit de bien plus
     * loin qu'une couleur — et la pierre dont sont bâtis les ouvrages balayés.
     */
    this.region = null;
    this.specs = furnitureSpecsFor(theme.furniture.colors);
    this.scene = scene;
    this.bubble = bubble;
    this.groundClass = groundClass;
    this.disposed = false;
    this._frame = null;
    this._fabric = null;
    this._railIndex = null;
    this._infraIndex = null;

    this.group = new THREE.Group();
    this.group.name = 'furniture';
    scene.add(this.group);

    const groundOrigin = bubble?.materials?.groundOrigin;
    this.material = createFurnitureMaterial(THREE, { groundOrigin });
    // L'effacement sur la ligne de mire passe par un `discard`, qui prive le GPU
    // (Apple surtout) de l'élimination des pixels cachés pour tout le maillage :
    // seuls les maillages proches de la ligne le portent (`updateSightline`).
    this.sightline = sightline;
    this.clearingMaterial = null;
    this.foliageMaterial = createFurnitureMaterial(THREE, { foliage: true, groundOrigin });
    // Haies et rangs de vigne portent la neige comme les houppes.
    const snow = bubble?.materials?.surfaceUniforms?.snow ?? null;
    installFoliageSnow(this.foliageMaterial, snow);
    // Les pierres portent une calotte sur leurs faces au ciel, sans la lumière du feuillage.
    this._snowLayer = snow ? snowLook(theme.terrain?.snow) : null;
    this.rockMaterial = createFurnitureMaterial(THREE, { groundOrigin });
    installFoliageSnow(this.rockMaterial, snow, false, this._snowLayer);
    this.rockClearingMaterial = null;
    this.foliageClearingMaterial = null;
    if (sightline) {
      this.clearingMaterial = createFurnitureMaterial(THREE, { groundOrigin });
      this.clearingMaterial.name = 'furniture-sightline';
      installSightlineClearing(this.clearingMaterial, sightline);
      // Compilé avec le décor, pas au premier passage de la caméra.
      const warm = new THREE.Mesh(new THREE.BufferGeometry(), this.clearingMaterial);
      warm.name = 'furniture-sightline-warmup';
      warm.frustumCulled = false;
      this.group.add(warm);
      this._sightWarm = warm;
      this.foliageClearingMaterial = createFurnitureMaterial(THREE, { foliage: true, groundOrigin });
      installSightlineClearing(this.foliageClearingMaterial, sightline);
      installFoliageSnow(this.foliageClearingMaterial, snow);
      this._foliageWarm = new THREE.Mesh(warm.geometry, this.foliageClearingMaterial);
      this._foliageWarm.name = 'furniture-foliage-sightline-warmup';
      this._foliageWarm.frustumCulled = false;
      this.group.add(this._foliageWarm);
      this.rockClearingMaterial = createFurnitureMaterial(THREE, { groundOrigin });
      installSightlineClearing(this.rockClearingMaterial, sightline);
      installFoliageSnow(this.rockClearingMaterial, snow, false, this._snowLayer);
      this._sightSphere = new THREE.Sphere();
    }
    // Matériau à part pour la seule pièce qui tourne — voir son en-tête dans
    // `furnitureKit.js` sur pourquoi il n'est pas une option du précédent.
    this.rotorMaterial = createFurnitureRotorMaterial(THREE);
    // Matériau à part pour la seule pièce qui doit se voir au travers —
    // même raison, voir `createFurnitureGreenhouseMaterial`.
    this.greenhouseMaterial = createFurnitureGreenhouseMaterial(THREE);
    this.trees = [];
    /** Arbres de verger, éclaircis au loin par la végétation (`setPlants(…, { thinned })`). */
    this.orchardTrees = [];
    /** Portées des lignes aériennes, repère de scène — voir `appendOverheadLine`. */
    this.wireSpans = [];
    /** Dortoirs d'étourneaux, repère de scène — voir `furniture/roosts.js`. */
    this.roosts = [];
    /** Fontaines posées, repère de scène — voir `publishFountains`. */
    this.fountains = [];
    /** Points d'eau fournis par l'application (`setExtraFountains`), en degrés. */
    this._extraFountains = [];
    this._extraFountainsKey = '';
    this._extraFountainsVersion = 0;
    /** Placements publiés et ce que leur reconstruction a lu du lieu : de quoi y ajouter un point d'eau sans tout refaire. */
    this._placements = null;
    this._extraSite = null;
    this.geometries = createFurnitureGeometries(
      THREE,
      theme.furniture.colors,
      Object.keys(FURNITURE_BUILDERS).filter((name) => !ON_DEMAND_ITEMS.has(name)),
      this._placeNameSign,
      theme.furniture
    );
    /** Nuancier dont les formes en pierre de `geometries` sont faites (`setRegion`). */
    this._stoneColors = theme.furniture.colors;

    /** @type {Map<string, Object>} `InstancedMesh` par forme ponctuelle. */
    this.instanced = new Map();
    /**
     * Éoliennes de la dernière reconstruction : position et échelle, sans le
     * lacet — `setWindDirection` le calcule et réécrit l'instanciation à part,
     * pour qu'une éolienne s'oriente sans attendre la prochaine reconstruction.
     * @type {Array<{x:number,y:number,z:number,yaw:number,scale:number}>}
     */
    this._turbines = [];
    this._mastsForLights = [];
    /** Phares de la dernière reconstruction, et leur feu — voir `lighthouseLight`. */
    this._lighthouses = [];
    this.lighthouseLight = new LighthouseLight({ THREE, group: this.group, theme });
    this.obstacleLights = new ObstacleLights({ THREE, group: this.group, theme });
    /** Fantômes des cimetières hantés de la dernière reconstruction — voir `cemeteryGhosts`. */
    this._ghosts = [];
    this.ghosts = new CemeteryGhosts({ THREE, group: this.group, theme });
    this._windDirection = 0;
    this._windForce = 0;
    /** @type {Map<string, Object>} maillage fusionné par matière linéaire. */
    this.linear = new Map();
    /** Compte des objets posés lors de la dernière reconstruction. */
    this.counts = {
      points: 0,
      boundaries: 0,
      landmarks: 0,
      rocks: 0,
      biomeDebris: 0,
      reedBelt: 0,
      watersideTrees: 0,
      openPasture: 0,
      rows: 0,
      vineRows: 0,
    };

    // Halos des lampadaires : un panneau additif par tête, éteint le jour. Ils
    // vivent dans leur propre maillage parce que leur matériau n'a rien à voir
    // avec celui du mobilier — additif, sans profondeur, sans brouillard.
    this.glowGeometry = createGlowGeometry(THREE);
    this.glowMaterial = createGlowMaterial(THREE);
    this.glowMesh = null;
    /** @type {Array<{x:number,y:number,z:number}>} têtes de lampadaire posées. */
    this._lampHeads = [];

    // Nappes de lumière au sol : une par tête de lampadaire, additive et posée
    // à plat. C'est elle qui fait qu'un lampadaire **éclaire** au lieu de
    // simplement briller — voir `createLightPoolMaterial`.
    this.poolGeometry = createLightPoolGeometry(THREE);
    this.poolMaterial = createLightPoolMaterial(THREE);
    this.poolMesh = null;

    // Verre allumé des lampadaires : une surcouche par forme, aux matrices des
    // lampadaires (`_applyInstances`), comme les fenêtres du bâti.
    const { lamp, lampWarm, lampLed, christmasLit, garland } = theme.furniture.colors;
    this.lampGlassGeometries = createLampGlassGeometries(THREE, {
      streetLamp: lamp,
      streetLampClassic: lampWarm,
      streetLampLed: lampLed,
      christmasTree: christmasLit,
      lampOrnament: christmasLit,
      ...Object.fromEntries(MARKET_CHALET_ITEMS.map((name) => [name, garland])),
    });
    this.lampGlassMaterial = createLampGlassMaterial(THREE);
    /** @type {Map<string, Object>} surcouche de verre allumé, par forme de lampadaire. */
    this.lampGlassMeshes = new Map();

    // Feux tricolores : le boîtier est du mobilier ordinaire, la lentille
    // allumée non — elle change de couleur toutes les quelques secondes, donc
    // elle vit dans son propre maillage, réécrit par image.
    this.signalGeometry = new THREE.CircleGeometry(0.11, 10);
    // Attribut de couleur blanc : `vertexColors` est ce qui allume `USE_COLOR`,
    // seul define qui fasse appliquer `vColor` dans le fragment — sans lui la
    // couleur d'instance est ignorée, et sans attribut elle serait multipliée
    // par un attribut non lié, c'est-à-dire par du noir.
    const white = new Float32Array(this.signalGeometry.attributes.position.count * 3).fill(1);
    this.signalGeometry.setAttribute('color', new THREE.BufferAttribute(white, 3));
    this.signalMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, toneMapped: false });
    this.signalMaterial.name = 'traffic-lens';
    this.signalMesh = null;
    // Pas de réglage à passer : le halo prend la couleur de l'instance dès que
    // le maillage en porte une, et c'est le cas du feu — voir `createGlowMaterial`.
    this.signalGlowMaterial = createGlowMaterial(THREE);
    this.signalGlowMesh = null;
    /** @type {Array<{x:number,y:number,z:number,yaw:number,phase:number}>} */
    this._signals = [];
    this._signalClock = 0;
    /**
     * Bêtes posées, publiées pour `faunaLayer`. Ce qui est animé par image n'a rien à faire dans une couche
     * posée une fois par dalle.
     *
     * Ce que la couche de mobilier garde, c'est le seul travail qui demande
     * les tuiles : **où** est un pré, **qui** y paît, et quel circuit y tient
     * sans mordre sur la chaussée. Ce qu'elle publie est déjà complet — une
     * espèce, un circuit avec ses altitudes, une robe.
     * @type {Array<Object>}
     */
    this.fauna = [];
    /**
     * Tracteurs au travail, publiés pour `tractorLayer`. Même raison que les
     * bêtes : le passage d'un labour (deux points, avec leur
     * altitude, et un aller-retour) est composé ici, une fois pour toutes,
     * puis rejoué par image.
     * @type {Array<Object>}
     */
    this.tractors = [];
    /** Bandes entre chaussée et haie de bas-côté, publiées pour `cropLayer`. */
    this.verges = new VergeStrips();
    /** Nuancier des robes, une liste par espèce (voir `theme.fauna.coats`). */
    this._coats = theme.fauna?.coats || {};
    /**
     * Emprise routière de la reconstruction en cours (`RoadIndex`), ou `null`.
     * Elle ne vit que le temps d'un `rebuild` : hors de là, il n'y a pas de
     * frontière à faire respecter, seulement un index périmé.
     */
    this._roadIndex = null;
    /** Dalles de carrefour de la reconstruction en cours (`JunctionAreas`), même durée de vie. */
    this._areas = null;
    this._matrix = new THREE.Matrix4();
    this._position = new THREE.Vector3();
    this._quaternion = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._axis = new THREE.Vector3(0, 1, 0);
    this._color = new THREE.Color();

    // Noms peints sur les panneaux d'entrée d'agglomération — voir l'en-tête
    // de `materials/labelAtlas.js` sur pourquoi un texte ne peut pas passer
    // par la géométrie partagée de `signPlaceName`.
    this.labelAtlas = new LabelAtlas({ THREE, width: 512, height: 256 });
    this.labelMaterial = new THREE.MeshBasicMaterial({
      map: this.labelAtlas.texture,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.02,
      fog: true,
    });
    this.labelMaterial.name = 'furniture-labels';
    this.labelMesh = null;
    this.labelGeometry = null;
    /** @type {Array<{x:number,y:number,z:number,yaw:number,name:string}>} */
    this._labelQuads = [];
    /** @type {Array<{x:number,z:number,name:string}>|null} */
    this._places = null;
    /** @type {Array<{x:number,z:number}>|null} lieux de culte relevés — voir `furniture/pointsOfInterest.collectChurches`. */
    this._churches = null;
  }

  /**
   * Pose la région du lieu. Le mobilier se refait quand elle change (le
   * compositeur périme le décor), donc il n'y a rien à invalider ici — hormis
   * les sections balayées et les formes du catalogue en pierre, dont la
   * couleur est cuite dans la géométrie et doit donc être prête avant la reconstruction.
   *
   * @param {Object|null} region
   */
  setRegion(region) {
    this.region = region || null;
    const colors = furnitureColorsForStone(
      this.theme.furniture.colors,
      stoneTintFor(this.region?.stone ?? null, this.theme.stones)
    );
    this.specs = furnitureSpecsFor(colors);
    if (colors === this._stoneColors || this.disposed) return;
    this._stoneColors = colors;
    const stoned = createFurnitureGeometries(
      this.THREE,
      colors,
      stoneFurnitureItems(this.theme.furniture.colors)
    );
    for (const [item, geometry] of Object.entries(stoned)) {
      this.geometries[item]?.dispose();
      this.geometries[item] = this._snowCapped(item, geometry);
      const mesh = this.instanced.get(item);
      if (mesh) mesh.geometry = geometry;
    }
  }

  /**
   * Points d'eau que l'application connaît et que les tuiles ignorent (voir
   * `furniture/pointsOfInterest.placeExtraFountains`). Posés tout de suite
   * dans le mobilier déjà bâti, et repris à chaque reconstruction. Une liste
   * vide les retire.
   *
   * @param {Array<{lng:number,lat:number}>} points
   * @returns {boolean} vrai si la liste a changé.
   */
  setExtraFountains(points) {
    const next = normalizeExtraFountains(points);
    const key = next.map((p) => `${p.lng},${p.lat}`).join(';');
    if (key === this._extraFountainsKey) return false;
    this._extraFountains = next;
    this._extraFountainsKey = key;
    this._extraFountainsVersion++;
    if (!this.disposed && this._placements && this._frame === this.bubble?.frame) this._replaceExtraFountains();
    return true;
  }

  /** Repose les points d'eau fournis dans les placements publiés, et eux seuls. */
  _replaceExtraFountains() {
    const placements = this._placements;
    removeExtraFountains(placements);
    placeExtraFountains(this, placements, this._extraFountains, this._extraSite);
    for (const kind of ['fountain', 'fountainWallace', 'cemeteryTap']) this._applyInstances(kind, placements.get(kind) || []);
    this.fountains = publishFountains(placements);
  }

  /**
   * Reconstruit tout le mobilier depuis les tuiles déjà décodées.
   *
   * @param {Object} source Instance `VectorTileSource`.
   * @param {Array} tiles   Tuiles à parcourir.
   * @param {{x:number,z:number}} here Position locale de l'observateur.
   * @param {Array} roadSegments Tronçons produits par `collectRoadSegments`.
   * @param {Object|null} roadIndex Index spatial de ces mêmes tronçons
   *        (`RoadIndex`). Il tient l'**emprise routière** — la frontière que
   *        rien du décor ne doit franchir (`roadCorridor`) — et donne
   *        l'altitude de plate-forme sous un point quelconque.
   * @param {Array} junctions Carrefours relevés sur le graphe routier
   *        (`roadNetwork.junctions`). Seul endroit où un feu tricolore a un
   *        sens : le mobilier ne peut pas les redécouvrir seul, un tronçon
   *        découpé ne porte plus la trace du croisement qu'il traversait.
   * @param {Object|null} fabric Instance `FabricIndex` (`settlement.js`) —
   *        combien de bâtiments autour d'un point. Sert à distinguer un
   *        hameau d'un bourg pour le mobilier qui n'a de sens que dans le
   *        premier (moulin à vent isolé) : sans elle, ce mobilier ne se pose
   *        pas, ce qui est le bon repli.
   * @param {Object|null} railIndex Emprise ferroviaire, au même format que
   *        `roadIndex` (`RoadIndex`, publiée par `RailwayLayer`). Rien ne se
   *        pose sur la voie, exactement comme rien ne se pose sur la
   *        chaussée — voir `_onRoad` et `_clipOffRoad`, qui interrogent les
   *        deux indistinctement.
   * @param {Array|null} places Lieux nommés (`settlement.collectPlaceNames`)
   *        — seule source qui associe un nom à une agglomération, pour le
   *        panneau d'entrée (`furniture/roadsideFurniture.js`) et le chat ou
   *        le chien d'une maison (`furniture/domesticFauna.js`).
   * @param {Object} [options]
   * @param {Object|null} [options.areas] `JunctionAreas` (`roadJunctions`) :
   *        les surfaces de carrefour. Un panneau de priorité se pose à une
   *        **bouche**, pas au nœud — et la bouche est une propriété de la
   *        surface, pas du graphe.
   * @param {Array|null} [options.houses] Maisons publiées par `buildingLayer`
   *        (`this.buildings.houses`) — seul endroit où une maison, sa forme
   *        et sa position existent ensemble, nécessaire pour poser un animal
   *        domestique devant elle.
   * @returns {boolean} vrai si quelque chose a été posé.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  *rebuildSteps(...args) {
    const lot = yield* this.composeSteps(...args);
    if (!lot) return false;
    for (const kind of LINEAR_KINDS) {
      yield* this._applyLinearSteps(kind, lot.buffers[kind]);
      if (kind === 'garland') syncGarlandGlow(this);
      yield;
    }
    yield* this.applyLotsSteps([lot], lot.site);
    return this.counts.points + this.counts.boundaries > 0;
  }

  /**
   * Décide le mobilier autour de `here` sans rien fabriquer, et rend un lot
   * (`furniture/lot.js`). `part` : `'proche'` sans les repères qui se voient
   * de loin, `'lointain'` eux seuls, sinon tout. `within` : la dalle hors de
   * laquelle un feuillage en rang ne se fabrique pas.
   */
  *composeSteps(
    source,
    tiles,
    here,
    roadSegments = [],
    roadIndex = null,
    junctions = [],
    builtUpAreas = null,
    fabric = null,
    railIndex = null,
    places = null,
    { areas = null, houses = null, garlandFacades = null, part = null, within = null } = {}
  ) {
    if (this.disposed || !this.bubble?.frame || !source) return null;

    try {
      // Gardés le temps de la reconstruction, remis à `null` en sortie pour
      // qu'aucun appel tardif ne s'appuie sur une donnée périmée.
      this._roadIndex = roadIndex;
      this._areas = areas;
      this._fabric = fabric;
      this._railIndex = railIndex;
      this._infraIndex = new CombinedIndex([roadIndex, railIndex]);
      // Même repli que `builtUp`, juste en dessous : `worldComposer` les lit
      // déjà tous les deux au même moment pour la voirie, mais la couche reste
      // capable de les relire seule.
      this._places = places || collectPlaceNames(source, tiles, this.bubble.frame);
      // Toujours relus ici : aucune autre couche n'a besoin d'un lieu de culte,
      // ce n'est donc pas une question posée deux fois.
      this._churches = collectChurches(source, tiles, this.bubble.frame);
      this._labelQuads = [];

      const sampleElevation = (x, z) =>
        this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale;
      // Terrain naturel, déblai exclu : la falaise du déblai rejoint le versant
      // tel qu'il était avant l'entaille, pas la surface déjà creusée — sur
      // laquelle elle se poserait à mi-pente du raccord.
      const rawElevation = (x, z) =>
        this.bubble.naturalElevationAtLocal(x, z, 0) * this.bubble.verticalScale;

      const buffers = {};
      for (const kind of LINEAR_KINDS) buffers[kind] = FOLIAGE_LINEAR_KINDS.has(kind) ? createFoliageBuffer(within) : createProfileBuffer();
      const placements = new Map();
      for (const item of POINT_ITEMS) placements.set(item, []);

      // Le fond plat de l'entaille : la falaise du déblai se dresse à son bord,
      // et lui seul sait à quelle largeur le terrain a été creusé.
      const context = {
        source,
        tiles,
        here,
        sampleElevation,
        rawElevation,
        cutBench: this.bubble.cutBenchM,
        buffers,
        placements,
        // Touffes de canne candidates, posées ensemble par distance (`caneBrakes.js`).
        caneClumps: [],
        // Plantes du pays au bord des routes, posées ensemble par distance (`roadsideWild.js`).
        roadsideWild: [],
        roadsideWildSeen: new Set(),
        // Arbres de verger, posés par distance puis éclaircis par la végétation (`parcels.js`).
        orchardTrees: [],
      };
      this.counts = {
        points: 0,
        boundaries: 0,
        landmarks: 0,
        rocks: 0,
        biomeDebris: 0,
        reedBelt: 0,
        watersideTrees: 0,
        openPasture: 0,
        rows: 0,
        vineRows: 0,
      };
      this._lampHeads = [];
      this.wireSpans = [];
      this.roosts = [];
      this._lighthouses = [];
      this._ghosts = [];
      this._signals = [];
      this._turbines = [];
      this.fauna = [];
      this.tractors = [];
      this.verges = new VergeStrips();

      let builtUp = builtUpAreas;
      try {
        // Les emprises habitées viennent de `worldComposer` quand il les a déjà
        // lues pour la voirie : c'est la même question posée une seule fois. En
        // leur absence, la couche les relit — elle ne dépend de personne.
        builtUp ||= collectBuiltUpAreas(source, tiles, this.bubble.frame);
        if (part !== 'lointain') {
          yield* buildRoadsideSteps(this, context, roadSegments, builtUp);
          yield;
          buildCrossings(this, context, junctions, roadIndex, builtUp);
          yield;
          buildJunctionSigns(this, context, areas, roadIndex, builtUp);
          yield;
          yield* buildParcelsSteps(this, context, builtUp);
          yield;
          this.counts.garlands = buildChristmasGarlands(this, buffers.garland, garlandFacades, roadIndex, here, fabric);
          yield;
          buildDomesticFauna(this, houses);
          this.counts.snowmen = buildGardenSnowmen(this, placements, houses, here);
          yield;
          buildOpenPastureFauna(this, context, builtUp);
          buildFlamingoColonies(this, context, builtUp);
          yield;
          buildVillageLandmarks(this, context, builtUp);
          yield;
          buildPointsOfInterest(this, context, roadSegments, builtUp);
          yield;
          const squares = buildTownSquares(this, context);
          this.counts.squareTrees = squares.trees;
          this.counts.benches = squares.benches;
          this.counts.christmasMarkets = buildChristmasMarkets(this, context, squares);
          yield;
          this.counts.townPlots = buildTownPlots(this, context, builtUp, squares);
          yield;
          yield* buildRocksSteps(this, context, builtUp);
          yield;
          yield* buildBiomeDebrisSteps(this, context, builtUp);
          yield;
          buildRoosts(this, context);
          yield;
        }
        if (part !== 'proche') {
          const { reserves, historic } = collectProtectedAreas(source, tiles, this.bubble.frame);
          buildWindFarms(this, context, builtUp, reserves);
          buildLandmarks(this, context, builtUp, reserves);
          yield;
          buildPeakLandmarks(this, context, builtUp, reserves);
          yield;
          buildNamedLighthouses(this, context);
          buildCoastalLandmarks(this, context, builtUp, historic);
          yield;
          buildRidgeTrees(this, context, builtUp);
          yield;
        }
        if (part !== 'lointain') {
          buildGapTrees(this, context, builtUp);
          yield;
          this.counts.watersideTrees = buildWatersideTrees(this, context, builtUp);
          yield;
          collectWaterwayCanes(this, context, builtUp);
          placeCaneClumps(this, context);
          yield* buildReedBeltsSteps(this, context, builtUp);
          this.counts.roadsideWild = placeRoadsideWild(this, context);
          yield;
        }
      } catch (e) {
        // La pile complète, pas le seul message : cette exception avale tout ce
        // qui restait à construire (voir le commentaire au-dessus), et sans
        // elle il n'y a aucun moyen de savoir laquelle des étapes a jeté.
        console.warn('[furniture] mobilier partiel', e?.stack || e?.message || e);
      }

      const { frame } = this.bubble;
      const planted = placements.get(PLANTED_TREE) ?? [];
      seafrontPalms(planted, this.region, () => nearSea(seaRingsIn(source, tiles, frame), SEAFRONT_PALM_M));
      placements.delete(PLANTED_TREE);
      const asTrees = (list) => list.map((p) => plantedTree(frame, p, this.theme.trees)).filter(Boolean);
      for (const kind of FOLIAGE_LINEAR_KINDS) buffers[kind] = foliageView(buffers[kind]);

      return {
        placements,
        buffers,
        trees: asTrees(planted),
        orchardTrees: asTrees(context.orchardTrees),
        lampHeads: this._lampHeads,
        wireSpans: this.wireSpans,
        roosts: this.roosts,
        lighthouses: this._lighthouses,
        ghosts: this._ghosts,
        signals: this._signals,
        turbines: this._turbines,
        fauna: this.fauna,
        tractors: this.tractors,
        verges: this.verges,
        labelQuads: this._labelQuads,
        counts: this.counts,
        site: { here: { x: here.x, z: here.z }, infraIndex: this._infraIndex, builtUp, roadSegments },
      };
    } finally {
      this._roadIndex = null;
      this._areas = null;
      this._fabric = null;
      this._railIndex = null;
      this._infraIndex = null;
      this._places = null;
      this._churches = null;
    }
  }

  /**
   * Maille le mobilier filé d'un lot, sans le poser : les mailles sont à qui
   * les demande. Celle marquée `userData.nightOnly` ne se montre que la nuit.
   */
  *linearMeshesSteps(lot, dalle = null) {
    const meshes = [];
    for (const kind of LINEAR_KINDS) {
      const buffer = dalle ? trimTriangles(lot.buffers[kind], dalle) : lot.buffers[kind];
      const mesh = yield* this._linearMeshSteps(kind, buffer);
      if (mesh) meshes.push(mesh);
      if (mesh && kind === 'garland') {
        const glow = new this.THREE.Mesh(mesh.geometry, this.lampGlassMaterial);
        glow.name = 'furniture-garland-glow';
        glow.matrixAutoUpdate = false;
        glow.userData.nightOnly = true;
        meshes.push(glow);
      }
      yield;
    }
    return meshes;
  }

  /**
   * Pose tout ce qui s'instancie, une fois pour l'ensemble des lots : le
   * catalogue n'a qu'un maillage par forme, quel que soit le nombre de dalles.
   *
   * @param {Object[]} lots Voir `furniture/lot.js`.
   * @param {Object} site Ce que `placeExtraFountains` interroge autour d'elle.
   */
  *applyLotsSteps(lots, site) {
    const lot = mergeLots(lots);
    const { placements } = lot;
    this._lampHeads = lot.lampHeads;
    this.wireSpans = lot.wireSpans;
    this.roosts = lot.roosts;
    this._lighthouses = lot.lighthouses;
    this._ghosts = lot.ghosts;
    this._signals = lot.signals;
    this._turbines = lot.turbines;
    this.fauna = lot.fauna;
    this.tractors = lot.tractors;
    this.verges = lot.verges;
    this._labelQuads = lot.labelQuads;
    this.counts = lot.counts;
    this.trees = lot.trees;
    this.orchardTrees = lot.orchardTrees;

    // Après tout le reste : une fontaine des tuiles déjà posée tient lieu de
    // celle que fournit l'application.
    const extraVersion = this._extraFountainsVersion;
    placeExtraFountains(this, placements, this._extraFountains, site);

    for (const item of this.instanced.keys()) if (!placements.has(item)) this._applyInstances(item, []);
    for (const [item, list] of placements) {
      this._applyInstances(item, list);
      yield;
    }
    this.fountains = publishFountains(placements);
    this._applyGlow();
    this._applySignals();
    this.lighthouseLight.set(this._lighthouses);
    this._mastsForLights = placements.get('radioMast') || [];
    this.obstacleLights.set(this._mastsForLights, this._turbines);
    this.ghosts.set(this._ghosts);
    this._applyLabels();

    this._frame = this.bubble.frame;
    this._placements = placements;
    this._extraSite = site;
    // Liste changée pendant la pose : reposée sur ce qui vient d'être publié.
    if (extraVersion !== this._extraFountainsVersion) this._replaceExtraFountains();
  }

  // --- Emprise routière ----------------------------------------------------

  /**
   * Vrai si un point tombe sur la voirie — chaussée et accotement excavé —
   * ou sur l'emprise ferroviaire. Les deux sont interrogées comme une seule
   * emprise (`this._infraIndex`, un `CombinedIndex` — voir `roadGraph.js`),
   * exactement le même index que celui que reçoivent désormais les jardins,
   * la végétation, l'herbe et les cultures : rien ne pousse sur l'une ou
   * l'autre, ce n'est pas une question posée deux fois.
   *
   * Le mobilier **de bord de route** ne passe pas par là, et c'est voulu :
   * glissière, lampadaire, borne et feu sont posés au ras de la rive, donc
   * dans l'emprise, et c'est exactement là qu'ils doivent être. Seul le décor
   * qui n'a rien à faire sur la voirie — ou sur la voie — s'y heurte. Ce qui ne
   * veut pas dire qu'il ait le droit de se poser n'importe où : sa rive à lui
   * n'est pas la chaussée d'en face, et c'est `_onOtherPavement` qui fait la
   * différence.
   *
   * `own` ne vaut que pour la route : c'est toujours une chaussée que l'objet
   * borde délibérément (voir `_clipOffRoad`), jamais un tronçon de voie
   * ferrée — l'exclusion ne s'applique donc de toute façon qu'à la route.
   */
  _onRoad(x, z, own = null) {
    const accept = own ? (other) => other !== own : null;
    return inCorridor(this._infraIndex, x, z, undefined, accept);
  }

  /**
   * Vrai si ce point tombe sur une chaussée **qui n'est pas la sienne**, ou
   * dans un carrefour.
   *
   * Le mobilier de rive ne passe pas par `_onRoad` : il est posé au ras de la
   * chaussée, donc dans son emprise, et c'est sa place (voir `_onRoad`). Mais
   * « au ras de la sienne » n'a jamais voulu dire « sur celle d'à côté ». Or un
   * lampadaire est posé à quatre-vingt-dix centimètres de sa propre rive, sans
   * rien demander à personne : à un carrefour, où deux chaussées se rejoignent,
   * et dans un faisceau, où deux voies se longent, ce décalage-là tombe droit
   * sur la chaussée d'en face. C'est ce qui plantait un lampadaire et un poteau
   * électrique au milieu de la route.
   *
   * La question posée est celle de la rive (`roadEdges.edgeClearance`) : la
   * place libre entre le point et la prochaine chaussée, sa propre chaussée
   * exceptée. Zéro veut dire « dessus ». La portée demandée est minuscule —
   * c'est un oui ou non, pas une largeur : on ne cherche pas ici de quoi
   * s'écarter, seulement de quoi refuser.
   *
   * @param {number} x
   * @param {number} z
   * @param {Object|null} own Le tronçon que l'objet borde délibérément.
   * @param {number} [level] Niveau de croisement de ce tronçon.
   * @returns {boolean}
   */
  _onOtherPavement(x, z, own, level = LEVEL_GROUND) {
    if (!this._roadIndex && !this._areas) return false;
    const room = edgeClearance(x, z, {
      roadIndex: this._roadIndex,
      areas: this._areas,
      level,
      ignore: own ? (segment) => segment === own : null,
      reach: 0.01,
    });
    return room <= 0;
  }

  /**
   * Découpe une polyligne aux traversées de chaussée **et** de voie ferrée.
   *
   * `offset` est le décalage latéral auquel l'objet sera réellement posé : une
   * haie de bas-côté longe la route à deux mètres de sa rive, et c'est là qu'il
   * faut sonder l'emprise, pas sur l'axe de la route.
   */
  _clipOffRoad(path, { offset = 0, minLength = BOUNDARY_MIN_LENGTH_M, own = null } = {}) {
    // `own` est la chaussée que l'objet borde délibérément : une haie de
    // bas-côté longe sa route à quelques mètres de la rive, donc dans son
    // emprise, et c'est sa place. Elle doit malgré tout s'arrêter à chaque rue
    // transversale — et, de la même façon, à chaque voie ferrée qu'elle
    // croise : `own` désigne toujours une chaussée, jamais un tronçon de
    // rail, donc l'exclusion ne s'applique de toute façon qu'à la route.
    const accept = own ? (other) => other !== own : null;
    return clipOutsideCorridor(path, this._infraIndex, undefined, { offset, minLength, accept });
  }

  /** Écarte d'un semis les points tombés sur la route ou sur la voie ferrée. */
  _filterOffInfra(points) {
    return filterOutsideCorridor(points, this._infraIndex);
  }

  /**
   * Découpe une polyligne aux passages en sous-bois.
   *
   * Une haie sous un couvert déjà planté ne se voit pas et n'existe pas : le
   * bois y tient lieu de limite. La question se posait auparavant **une fois**,
   * sur un point pris au milieu du tronçon rendu — c'est-à-dire sur un point
   * qui avance avec l'observateur, si bien que la haie d'une même route
   * apparaissait et disparaissait en roulant. Posée ligne par ligne, elle ne
   * dépend plus que du sol : la haie s'arrête au bois et reprend après.
   *
   * @param {Array<{x:number,z:number}>} path
   * @param {number} [offset] Décalage latéral auquel la haie sera posée : c'est
   *        là qu'il faut sonder, pas sur l'axe de la route.
   * @param {number} [minLength] Longueur en deçà de laquelle un bout de haie ne
   *        vaut pas d'être posé.
   * @param {(x:number, z:number) => boolean} [keep] Ce qui fait un point libre,
   *        sol non boisé par défaut.
   */
  _clipOpenGround(path, { offset = 0, minLength = BOUNDARY_MIN_LENGTH_M, keep = null } = {}) {
    const rows = path?.length ?? 0;
    if (rows < 2) return [];
    if (!this.groundClass?.woodAt) return [path];

    const perp = pathFrames(path);
    const runs = [];
    let run = null;
    for (let r = 0; r < rows; r++) {
      // `pathFrames` range la tangente puis la perpendiculaire gauche —
      // `(tz, -tx)`, la même convention que `_placeBeside`.
      const x = path[r].x + perp[r * 4 + 2] * offset;
      const z = path[r].z + perp[r * 4 + 3] * offset;
      if (keep ? keep(x, z) : this._openGround(x, z)) {
        if (!run) runs.push((run = []));
        run.push(path[r]);
      } else {
        run = null;
      }
    }

    const out = [];
    for (const points of runs) {
      if (points.length < 2) continue;
      let travelled = 0;
      const withDistance = [{ ...points[0], distance: 0 }];
      for (let i = 1; i < points.length; i++) {
        travelled += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
        withDistance.push({ ...points[i], distance: travelled });
      }
      if (travelled < minLength) continue;
      out.push(withDistance);
    }
    return out;
  }

  // --- Bord de route -------------------------------------------------------
  //
  // Les emprises habitées (`settlement.js`) servent d'interrupteur : à
  // l'intérieur, une rue est éclairée et n'a ni poteau téléphonique ni haie ; à
  // l'extérieur, c'est l'inverse. La même lecture sert à `streetLayer`, qui la
  // complète du bâti réellement présent — un périmètre habité n'est pas encore
  // une rue, et c'est ce qui décide de son trottoir.

  /** Robe d'une bête, tirée dans le nuancier de son espèce. Ancrée au lieu. */
  _coatFor(kind, x, z) {
    return coatFor(this.bubble.frame, this._coats, kind, x, z);
  }

  /**
   * Lacet qui pose la nacelle face au vent, à partir de `_windDirection`.
   *
   * Dans le repère local de la pièce, la nacelle regarde `-Z` (le moyeu et les
   * pales sont posés à `z < 0`, voir `windTurbine` dans `furnitureKit.js`) ;
   * `_windDirection` est l'angle vers lequel le vent souffle, au sens de
   * `windAxis`/`windVector` (`weather.js`) : `(cos θ, sin θ)` en `(x, z)`. Une
   * éolienne fait face à l'amont, donc à `-(cos θ, sin θ)`. Avec la convention
   * de lacet de `THREE.Quaternion.setFromAxisAngle` (axe Y), `-Z` tourné de
   * `φ` pointe vers `(-sin φ, -cos φ)` : on résout `φ = atan2(cos θ, sin θ)`.
   */
  _turbineYaw() {
    return Math.atan2(Math.cos(this._windDirection), Math.sin(this._windDirection));
  }

  /** Pente moyenne alentour, mesurée sur cent mètres. */
  _steepnessAt(x, z) {
    const span = 100;
    const here = this.bubble.surfaceElevationAtLocal(x, z, 0);
    const east = this.bubble.surfaceElevationAtLocal(x + span, z, here);
    const south = this.bubble.surfaceElevationAtLocal(x, z + span, here);
    return Math.hypot(east - here, south - here) / span;
  }

  /** Vrai si le point est sur l'eau : rien de ce qui pousse ou se dresse n'y va. */
  _onWater(x, z) {
    return this.groundClass?.onWater?.(x, z) ?? false;
  }

  /**
   * Vrai si le sol n'est pas déjà boisé.
   *
   * C'est la **part de boisé** qui décide, pas la part de végétal : un bois a
   * justement zéro d'herbe, donc juger sur le vert plantait les alignements
   * dans les futaies et les refusait au milieu des prairies — exactement
   * l'inverse de ce qu'on veut.
   */
  _openGround(x, z) {
    return (this.groundClass?.woodAt?.(x, z) ?? 0) < 0.35;
  }

  /**
   * Pose une haie : une chaîne de lobes de feuillage (`hedgeGeometry`).
   *
   * `own` est la chaussée que la haie borde délibérément : posée à `offset` de
   * l'axe, elle est hors de l'emprise de sa propre route, mais file tout droit
   * dans les rues transversales. La découpe la coupe à chacune.
   *
   * `startDistance` est l'abscisse de `path[0]` sur sa chaîne : un linéaire que
   * la portée tronque la donne pour que ses lobes restent en place.
   */
  _appendHedgerow(buffer, kind, path, sampleElevation, options = {}) {
    const { offset = 0, startDistance = null } = options;
    for (const run of this._borderRuns(path, kind, { ...options, rooted: true })) {
      const start = startDistance === null ? null : startDistance + distanceAlong(path, run[0]);
      this._appendHedgerowRun(buffer, kind, run, sampleElevation, { offset, start });
    }
  }

  /**
   * Tronçons d'un linéaire posé à `offset` d'une chaussée (haie, muret) :
   * coupé aux rues transversales (`own`), aux bois (`openGround` — un contour
   * de parcelle l'a déjà été par `parcels`), et inscrit dans `verges`
   * jusqu'au dos de sa section (`verge`). Un linéaire qui pousse (`rooted`)
   * s'arrête aussi aux sols stériles.
   */
  _borderRuns(path, profileKey, { offset = 0, own = null, openGround = false, verge = false, rooted = false } = {}) {
    const crossings = own
      ? this._clipOffRoad(path, { offset, minLength: BOUNDARY_MIN_LENGTH_M, own })
      : [path];
    const keep = rooted
      ? (x, z) => (!openGround || this._openGround(x, z)) && !BARREN_SURFACES.has(this.groundClass.coverAt?.(x, z))
      : null;
    const runs = openGround || rooted
      ? crossings.flatMap((crossed) => this._clipOpenGround(crossed, { offset, keep }))
      : crossings;
    if (verge) {
      const halfWidth = Math.max(...this.specs.profiles[profileKey].map((p) => Math.abs(p.across)));
      for (const run of runs) this.verges.add(run, offset, halfWidth);
    }
    return runs;
  }

  /** Une haie d'un seul tenant. */
  _appendHedgerowRun(buffer, kind, path, sampleElevation, { offset = 0, start = null } = {}) {
    const style = hedgeStyleFor(kind, this.theme.furniture.hedges);
    appendFoliageRow(buffer, {
      frame: this.bubble.frame,
      foliage: style.foliage,
      salt: style.salt,
      path,
      profile: this.specs.profiles[kind],
      sampleElevation,
      offset,
      start,
      lift: -FURNITURE_SINK_M,
      tints: this.theme.furniture.hedgeTints,
    });
  }

  /**
   * Pose un muret de pierre sèche : un balayage discrètement facetté
   * (`facetJitter`), sur un tracé ré-échantillonné dont le
   * pas espace les arêtes. Les options sont celles de `_borderRuns`.
   */
  _appendDryStoneWall(buffer, path, sampleElevation, options = {}) {
    const { offset = 0 } = options;
    for (const run of this._borderRuns(path, 'dryStoneWall', options)) {
      this._appendDryStoneWallRun(buffer, run, sampleElevation, { offset });
    }
  }

  /** Un muret d'un seul tenant. */
  _appendDryStoneWallRun(buffer, path, sampleElevation, { offset = 0 } = {}) {
    const fine = resamplePath(path, DRY_STONE_WALL_SAMPLE_M);
    const dense = fine.length >= 2 ? fine : [...path];
    // Le ré-échantillonnage s'arrête au dernier pas entier : sans ce bout, le
    // muret raccourcirait à chaque angle de parcelle et au portail.
    const end = path[path.length - 1];
    const last = dense[dense.length - 1];
    const tail = Math.hypot(end.x - last.x, end.z - last.z);
    const closing = { x: end.x, z: end.z, distance: last.distance + tail };
    if (tail > DRY_STONE_WALL_SAMPLE_M * 0.25) dense.push(closing);
    else if (tail > 0) dense[dense.length - 1] = closing;

    // Le grain est tiré sur l'axe porté : sans le côté dans le sel, les deux
    // murets d'un même chemin auraient les mêmes pierres en vis-à-vis.
    const salt = DRY_STONE_WALL_SEED + Math.sign(offset) + 1;
    const grain = facetJitter(this.bubble.frame, dense, salt, this.specs.dryStoneWallGrain);
    const base = buffer.positions.length / 3;
    const drawn = appendProfile(buffer, {
      path: dense,
      profile: this.specs.profiles.dryStoneWall,
      sampleElevation,
      offset,
      lift: -FURNITURE_SINK_M,
      closed: true,
      scaleUp: grain.up,
      scaleAcross: grain.across,
      lateralJitter: grain.lateral,
      smoothRadius: Math.round(6 / DRY_STONE_WALL_SAMPLE_M),
    });
    if (drawn) snowOnSweptCrest(buffer, base, this.specs.profiles.dryStoneWall, this.theme?.terrain?.snow, snowOrigin(this.bubble.frame));
  }

  /**
   * Pose un objet en bord de chaussée, décalé perpendiculairement.
   *
   * `facing` décide de l'orientation, et c'est `roadsideYaw` qui la calcule —
   * le signe s'y prenait à l'envers, et tout le mobilier de bord de route
   * regardait le champ d'en face. `onPlatform` pose l'objet au niveau de la
   * chaussée plutôt que du terrain : au ras de la rive, une borne posée sur le
   * terrain se retrouverait au pied du remblai, un mètre plus bas que la route
   * qu'elle borne. Les objets plus éloignés — un alignement d'arbres à deux
   * mètres et demi — sont mieux servis par le terrain, qui est bien ce sur quoi
   * ils poussent.
   *
   * @param {Float32Array} platform Altitudes de plate-forme, une par ligne.
   * @returns {{x:number,y:number,z:number}|null} l'objet posé, ou `null`.
   */
  _placeBeside(
    placements,
    item,
    point,
    offset,
    platform,
    {
      facing = 'along',
      scale = 1,
      onPlatform = false,
      offRoad = false,
      openGround = false,
      own = null,
      atKerb = false,
      level = LEVEL_GROUND,
      clearOfBuildings = null,
    } = {}
  ) {
    // Perpendiculaire à gauche de la marche, comme partout ailleurs.
    const x = point.x + point.tz * offset;
    const z = point.z - point.tx * offset;
    // `atKerb` : mobilier de rive. Il a le droit d'être dans l'emprise de **sa**
    // chaussée — c'est sa place —, pas sur celle d'une autre ni dans un
    // carrefour (voir `_onOtherPavement`).
    if (atKerb && this._onOtherPavement(x, z, own, level)) return null;
    // `offRoad` ne concerne que ce qui pousse — un alignement d'arbres. Le
    // mobilier réglementaire, lui, est posé au ras de la rive, donc dans
    // l'emprise, et c'est sa place : une glissière hors de l'emprise ne
    // protège rien.
    if (offRoad && (this._onRoad(x, z, own) || this._onWater(x, z))) return null;
    // `openGround` : ce qui n'a pas de sens sous un couvert déjà planté. La
    // question se pose **là où l'objet se pose**, et non une fois pour toute
    // une portion — un point pris au milieu du tronçon rendu se déplace avec
    // l'observateur, et l'alignement apparaissait et disparaissait en roulant.
    if (openGround && !this._openGround(x, z)) return null;
    if (clearOfBuildings != null && this._fabric?.covers?.(x, z, clearOfBuildings)) return null;
    const yaw = roadsideYaw(point.tx, point.tz, offset, facing);

    let y = null;
    if (onPlatform && platform?.length) {
      const r = Math.min(platform.length - 1, Math.max(0, point.fromRow ?? point.row ?? 0));
      const t = point.t ?? 0;
      y = platform[r] * (1 - t) + platform[Math.min(platform.length - 1, r + 1)] * t;
    }

    return this._place(placements, item, { x, z, y, yaw, scale, exactY: y != null, grounded: onPlatform });
  }

  /** @returns {{x:number,y:number,z:number}|null} l'objet posé, ou `null`. */
  _place(placements, item, { x, z, y = null, yaw = 0, scale = 1, scaleX = null, scaleZ = null, exactY = false, grounded = false, limit = FURNITURE_LIMITS.points }) {
    const list = placements.get(item);
    if (!list || list.length >= limit) return null;

    if (grounded && y != null) {
      const support = this.bubble.renderedSupportAtLocal?.(x, z)?.y ??
        this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale;
      if (!Number.isFinite(support) || Math.abs(y - support) > .35) return null;
      y = support;
    }
    const ground =
      exactY && y != null
        ? y
        : (this.bubble.renderedSupportAtLocal?.(x, z)?.y ??
          this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale);
    if (!Number.isFinite(ground)) return null;

    const placed = { x, y: ground - FURNITURE_SINK_M, z, yaw, scale };
    // Mise à l'échelle non uniforme, optionnelle : seule la serre en a besoin
    // aujourd'hui — une longueur qui suit la parcelle, sans étirer sa largeur
    // ni sa hauteur (voir `furniture/parcels.js`). Absente, `_applyInstances`
    // retombe sur `scale` seul.
    if (scaleX != null) placed.scaleX = scaleX;
    if (scaleZ != null) placed.scaleZ = scaleZ;
    list.push(placed);
    return placed;
  }

  /** Pose sur une pierre les poids qui soulèvent sa calotte de neige (`SNOW_LIFT_ATTRIBUTE`). */
  _snowCapped(item, geometry) {
    if (SNOW_CAPPED_ITEMS.has(item) && this._snowLayer?.layerM > 0 && !geometry.attributes[SNOW_LIFT_ATTRIBUTE]) {
      const weights = snowLiftWeights(geometry.attributes.position.array, geometry.attributes.normal.array);
      geometry.setAttribute(SNOW_LIFT_ATTRIBUTE, new this.THREE.BufferAttribute(weights, 1));
    }
    return geometry;
  }

  /** Une plante de `height` mètres plantée en (x, z) est-elle sous la neige du sol ? */
  snowBuries(x, z, height) {
    const y = this.bubble.surfaceElevationAtLocal(x, z, 0) * this.bubble.verticalScale;
    return this.bubble.materials?.snowBuries?.(x, y, z, height) ?? false;
  }

  _countPlacements(placements) {
    let total = 0;
    for (const list of placements.values()) total += list.length;
    return total;
  }

  // --- Rendu ---------------------------------------------------------------

  _applyLinear(kind, buffer) { return finishGeneration(this._applyLinearSteps(kind, buffer)); }

  *_applyLinearSteps(kind, buffer) {
    const existing = this.linear.get(kind);
    const mesh = yield* this._linearMeshSteps(kind, buffer);
    if (existing) {
      this.group.remove(existing);
      existing.geometry.dispose();
      this.linear.delete(kind);
    }
    if (!mesh) return;
    this.group.add(mesh);
    this.linear.set(kind, mesh);
  }

  *_linearMeshSteps(kind, buffer) {
    const { THREE } = this;
    const geometry = yield* coloredProfileGeometrySteps(THREE, buffer, { flat: FLAT_SHADED_LINEAR_KINDS.has(kind), packed: true });
    if (!geometry) return null;
    const mesh = new THREE.Mesh(geometry, FOLIAGE_LINEAR_KINDS.has(kind) ? this.foliageMaterial : this.material);
    mesh.name = `furniture-${kind}`;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  /**
   * (Ré)alimente l'instanciation d'une forme.
   *
   * Le maillage est réalloué quand le nombre d'exemplaires dépasse sa capacité,
   * et seulement alors : `InstancedMesh` fixe son compte à la construction, mais
   * `count` peut descendre librement en dessous. Une marge de 25 % évite de
   * réallouer à chaque reconstruction pour trois lampadaires de plus.
   */
  _applyInstances(item, list) {
    const { THREE } = this;
    let mesh = this.instanced.get(item);

    if (list.length === 0) {
      if (mesh) mesh.count = 0;
      const glass = this.lampGlassMeshes.get(item);
      if (glass) glass.count = 0;
      return;
    }

    if (!mesh || mesh.instanceMatrix.count < list.length) {
      if (mesh) {
        this.group.remove(mesh);
        mesh.dispose?.();
      }
      const capacity = Math.ceil(list.length * 1.25) + 8;
      // Seule l'éolienne porte le matériau à rotor (`createFurnitureRotorMaterial`),
      // seule la serre porte le matériau translucide (`createFurnitureGreenhouseMaterial`)
      // — sa bâche, contrairement à toute autre pièce du catalogue, doit se voir au travers.
      const material =
        item === 'windTurbine'
          ? this.rotorMaterial
          : item === 'greenhouse'
            ? this.greenhouseMaterial
            : SNOW_CAPPED_ITEMS.has(item)
              ? this.rockMaterial
              : this.material;
      this.geometries[item] ??= this._snowCapped(item, createFurnitureGeometries(THREE, this.theme.furniture.colors, [item])[item]);
      mesh = new THREE.InstancedMesh(this.geometries[item], material, capacity);
      mesh.name = `furniture-${item}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // La géométrie est partagée entre toutes les instances ; la sphère
      // englobante de l'ensemble se recalcule après écriture des matrices.
      this.group.add(mesh);
      this.instanced.set(item, mesh);
    }

    if (GROUND_GRAIN_ITEMS.has(item)) setGroundGrain(THREE, mesh.geometry, this.theme.surfaces.farmland);
    if (WIND_SWAY_ITEMS.has(item)) setWindSway(THREE, mesh.geometry, WIND_SWAY_ITEMS.get(item));

    list.forEach((p, index) => {
      this._position.set(p.x, p.y, p.z);
      this._quaternion.setFromAxisAngle(this._axis, p.yaw);
      // `scaleX`/`scaleZ` retombent sur `scale` quand ils sont absents : la
      // même ligne sert le mobilier ordinaire (mise à l'échelle uniforme) et
      // la serre (longueur seule étirée) sans se dédoubler.
      this._scale.set(p.scaleX ?? p.scale ?? 1, p.scale || 1, p.scaleZ ?? p.scale ?? 1);
      this._matrix.compose(this._position, this._quaternion, this._scale);
      mesh.setMatrixAt(index, this._matrix);
    });

    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    // Le verre allumé ne naît qu'à la première nuit : de jour, son programme se compilerait pour rien.
    if (this.lampGlassGeometries[item] && (this.lampGlassMeshes.has(item) || this.lampGlassMaterial.opacity > 0)) this._applyLampGlass(item, mesh);
  }

  /** Recopie les matrices d'un lampadaire sur la surcouche de son verre allumé. */
  _applyLampGlass(item, lamps) {
    const { THREE } = this;
    let mesh = this.lampGlassMeshes.get(item);
    if (!mesh || mesh.instanceMatrix.count < lamps.instanceMatrix.count) {
      if (mesh) {
        this.group.remove(mesh);
        mesh.dispose?.();
      }
      mesh = new THREE.InstancedMesh(this.lampGlassGeometries[item], this.lampGlassMaterial, lamps.instanceMatrix.count);
      mesh.name = `furniture-${item}-glass`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.renderOrder = 8;
      mesh.visible = this.lampGlassMaterial.opacity > 0.01;
      this.group.add(mesh);
      this.lampGlassMeshes.set(item, mesh);
    }
    mesh.instanceMatrix.array.set(lamps.instanceMatrix.array.subarray(0, lamps.count * 16));
    mesh.count = lamps.count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.boundingSphere = lamps.boundingSphere?.clone() ?? null;
  }

  /**
   * (Ré)alimente les halos de lampadaire.
   *
   * Même mécanique que `_applyInstances`, mais l'échelle porte ici le **rayon du
   * halo** et non la taille d'un objet : le shader la relit dans la matrice
   * d'instance pour dresser son panneau face caméra.
   */
  _applyGlow() {
    const { THREE } = this;
    const heads = this._lampHeads;

    if (heads.length === 0) {
      if (this.glowMesh) this.glowMesh.count = 0;
      return;
    }

    if (!this.glowMesh || this.glowMesh.instanceMatrix.count < heads.length) {
      if (this.glowMesh) {
        this.group.remove(this.glowMesh);
        this.glowMesh.dispose?.();
      }
      const capacity = Math.ceil(heads.length * 1.25) + 8;
      this.glowMesh = new THREE.InstancedMesh(this.glowGeometry, this.glowMaterial, capacity);
      this.glowMesh.name = 'furniture-lamp-glow';
      this.glowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Dessiné après tout le reste : un halo additif sans écriture de
      // profondeur doit passer par-dessus la scène, jamais l'inverse.
      this.glowMesh.renderOrder = 8;
      this.glowMesh.frustumCulled = false;
      this.group.add(this.glowMesh);
    }

    const mesh = this.glowMesh;
    heads.forEach((head, index) => {
      this._position.set(head.x, head.y, head.z);
      this._quaternion.identity();
      this._scale.setScalar(6.5);
      this._matrix.compose(this._position, this._quaternion, this._scale);
      mesh.setMatrixAt(index, this._matrix);
    });
    mesh.count = heads.length;
    mesh.instanceMatrix.needsUpdate = true;

    this._applyPools(heads);
  }

  /**
   * Nappes de lumière au sol, une par tête de lampadaire.
   *
   * Elles sont posées à l'altitude du **terrain sous la tête**, et non sous le
   * mât : la tête avance d'un mètre et demi au-dessus de la chaussée, et c'est
   * là que la flaque tombe. Sur un versant, la différence vaut un décimètre —
   * assez pour que la nappe disparaisse dans le talus ou flotte au-dessus.
   */
  _applyPools(heads) {
    const { THREE } = this;
    if (heads.length === 0) {
      if (this.poolMesh) this.poolMesh.count = 0;
      return;
    }

    if (!this.poolMesh || this.poolMesh.instanceMatrix.count < heads.length) {
      if (this.poolMesh) {
        this.group.remove(this.poolMesh);
        this.poolMesh.dispose?.();
      }
      const capacity = Math.ceil(heads.length * 1.25) + 8;
      this.poolMesh = new THREE.InstancedMesh(this.poolGeometry, this.poolMaterial, capacity);
      this.poolMesh.name = 'furniture-lamp-pool';
      this.poolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Après la chaussée, avant les halos : la nappe se pose sur le sol, le
      // halo par-dessus tout.
      this.poolMesh.renderOrder = 7;
      this.group.add(this.poolMesh);
    }

    const mesh = this.poolMesh;
    heads.forEach((head, index) => {
      const ground = this.bubble.surfaceElevationAtLocal(head.x, head.z, 0) * this.bubble.verticalScale;
      this._position.set(head.x, (Number.isFinite(ground) ? ground : head.y - LAMP_HEAD_HEIGHT_M) + 0.06, head.z);
      this._quaternion.identity();
      this._scale.set(LAMP_POOL_M, 1, LAMP_POOL_M);
      this._matrix.compose(this._position, this._quaternion, this._scale);
      mesh.setMatrixAt(index, this._matrix);
    });
    mesh.count = heads.length;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }

  /**
   * (Ré)alimente le maillage des noms peints sur les panneaux d'entrée
   * d'agglomération — voir l'en-tête de `materials/labelAtlas.js` sur
   * pourquoi un texte par instance ne peut pas passer par la géométrie
   * partagée de `signPlaceName` (`Kit`, instanciée par `_applyInstances`).
   *
   * La lame et le texte lisent le même gabarit du thème. Seuls x et z tournent
   * avec le lacet de l'instance ; y reste la hauteur au-dessus du pied.
   */
  _applyLabels() {
    const { THREE } = this;
    const labels = { positions: [], uvs: [] };
    const style = this._placeNameSign;

    for (const quad of this._labelQuads) {
      const uv = this.labelAtlas.place(quad.name, {
        maxWidthPx: Math.max(1, style.textWidthM * LABEL_PX_PER_M),
        maxFontPx: labelFontPxForCellHeight(style.labelHeightM * LABEL_PX_PER_M),
        minFontPx: labelFontPxForCellHeight(style.labelMinHeightM * LABEL_PX_PER_M),
        color: style.ink,
      });
      if (!uv) continue;

      const halfWidth = uv.widthPx / LABEL_PX_PER_M / 2;
      const halfHeight = uv.heightPx / LABEL_PX_PER_M / 2;
      // Local +X est la droite de qui fait face au panneau (même lacet que
      // `Kit.transform`), donc c'est lui qu'il faut passer en premier à
      // `pushLabelQuad` — voir sa note : le premier point est le côté droit
      // du texte. Les inverser laisse le texte lisible... à l'envers.
      const left = Kit.transform([-halfWidth, 0, style.labelZM], { yaw: quad.yaw });
      const right = Kit.transform([halfWidth, 0, style.labelZM], { yaw: quad.yaw });
      const bottom = quad.y + style.centerYM - halfHeight;
      const top = quad.y + style.centerYM + halfHeight;
      pushLabelQuad(
        labels,
        { x: quad.x + right[0], y: quad.z + right[2] },
        { x: quad.x + left[0], y: quad.z + left[2] },
        bottom,
        top,
        uv
      );
    }

    this.labelAtlas.upload();

    if (labels.positions.length === 0) {
      if (this.labelMesh) this.labelMesh.visible = false;
      return;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(labels.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(labels.uvs, 2));
    geometry.computeBoundingSphere();

    if (this.labelMesh) {
      this.labelGeometry?.dispose();
      this.labelMesh.geometry = geometry;
      this.labelMesh.visible = true;
    } else {
      const mesh = new THREE.Mesh(geometry, this.labelMaterial);
      mesh.name = 'furniture-labels';
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.labelMesh = mesh;
    }
    this.labelGeometry = geometry;
  }

  /** (Ré)alimente les lentilles allumées des feux tricolores. */
  _applySignals() {
    const { THREE } = this;
    const count = this._signals.length;

    if (count === 0) {
      if (this.signalMesh) this.signalMesh.count = 0;
      if (this.signalGlowMesh) this.signalGlowMesh.count = 0;
      return;
    }

    const build = (mesh, geometry, material, name, order) => {
      if (mesh && mesh.instanceMatrix.count >= count) return mesh;
      if (mesh) {
        this.group.remove(mesh);
        mesh.dispose?.();
      }
      const next = new THREE.InstancedMesh(geometry, material, count + 4);
      next.name = name;
      next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      next.renderOrder = order;
      next.frustumCulled = false;
      this.group.add(next);
      return next;
    };

    this.signalMesh = build(this.signalMesh, this.signalGeometry, this.signalMaterial, 'traffic-lens', 7);
    this.signalGlowMesh = build(this.signalGlowMesh, this.glowGeometry, this.signalGlowMaterial, 'traffic-glow', 8);
    this.signalMesh.count = count;
    this.signalGlowMesh.count = count;
    this.advanceSignals(0);
  }

  /**
   * Fait tourner les feux tricolores. À appeler une fois par image.
   *
   * Une seule lentille est allumée à la fois — c'est ce qui manquait : les trois
   * couleurs brillaient en permanence, ce qui ne ressemble à rien, et leurs
   * verres se disputaient le pixel avec le boîtier, d'où le scintillement.
   *
   * @param {number} delta Secondes écoulées.
   */
  advanceSignals(delta = 0) {
    if (this.disposed || !this.signalMesh || this._signals.length === 0) return;
    this._signalClock = (this._signalClock + (Number.isFinite(delta) ? delta : 0)) % 3600;

    this._signals.forEach((signal, index) => {
      const lens = this.specs.trafficLenses[trafficPhaseAt(this._signalClock, signal.phase)];
      // Devant le boîtier, dans l'axe où le feu regarde. `yaw` amène le +Z de la
      // pièce sur `(sin θ, cos θ)` : la même convention que `roadsideYaw`.
      const reach = TRAFFIC_LENS_REACH_M;
      const x = signal.x + Math.sin(signal.yaw) * reach;
      const z = signal.z + Math.cos(signal.yaw) * reach;

      this._position.set(x, signal.y + lens.y, z);
      this._quaternion.setFromAxisAngle(this._axis, signal.yaw);
      this._scale.setScalar(1);
      this._matrix.compose(this._position, this._quaternion, this._scale);
      this.signalMesh.setMatrixAt(index, this._matrix);
      this._color.setRGB(lens.color[0], lens.color[1], lens.color[2]);
      this.signalMesh.setColorAt(index, this._color);

      this._scale.setScalar(1.5);
      this._matrix.compose(this._position, this._quaternion, this._scale);
      this.signalGlowMesh.setMatrixAt(index, this._matrix);
      this.signalGlowMesh.setColorAt(index, this._color);
    });

    this.signalMesh.instanceMatrix.needsUpdate = true;
    if (this.signalMesh.instanceColor) this.signalMesh.instanceColor.needsUpdate = true;
    this.signalGlowMesh.instanceMatrix.needsUpdate = true;
    if (this.signalGlowMesh.instanceColor) this.signalGlowMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Oriente les éoliennes face au vent et règle la vitesse à laquelle
   * `advanceRotor` fait tourner leurs pales.
   *
   * Indépendant d'une reconstruction : le vent tourne sans que l'observateur
   * bouge, donc les éoliennes déjà posées doivent suivre tout de suite — pas
   * seulement celles de la prochaine reconstruction.
   *
   * @param {number} direction Direction du vent, en radians (`weather.windDirection`).
   * @param {number} force Force du vent, de 0 à 1 (`weather.wind`).
   */
  setWindDirection(direction, force = 0) {
    if (this.disposed) return;
    this._windDirection = Number.isFinite(direction) ? direction : 0;
    this._windForce = Number.isFinite(force) ? Math.min(1, Math.max(0, force)) : 0;
    this._refreshTurbineYaw();
  }

  /** Réécrit le lacet des éoliennes déjà posées sur `_windDirection`. */
  _refreshTurbineYaw() {
    if (this.disposed || this._turbines.length === 0) return;
    const yaw = this._turbineYaw();
    for (const t of this._turbines) t.yaw = yaw;
    this._applyInstances('windTurbine', this._turbines);
    // La balise est décentrée sur la nacelle et suit donc son lacet.
    this.obstacleLights.set(this._mastsForLights || [], this._turbines);
  }

  /**
   * Fait tourner les pales d'éolienne. À appeler une fois par image.
   * @param {number} delta Secondes écoulées.
   */
  advanceRotor(delta) {
    if (this.disposed) return;
    advanceFurnitureRotor(this.rotorMaterial, delta, this._windForce);
  }

  /**
   * Fait avancer le vent des plantes du mobilier (`WIND_SWAY_ITEMS`). À appeler une fois par image.
   * @param {number} delta Secondes écoulées.
   */
  advanceWind(delta) {
    if (this.disposed) return;
    advanceFoliageWind(this.material, delta);
    advanceFoliageWind(this.clearingMaterial, delta);
  }

  /**
   * Accorde le vent des plantes du mobilier sur la météo, comme le feuillage.
   * @param {{amplitude:number, speed:number}} field Voir `windField`.
   */
  setWind(field) {
    setFoliageWind(this.material, field);
    setFoliageWind(this.clearingMaterial, field);
  }

  /**
   * Fait tourner le feu des phares. À appeler une fois par image.
   * @param {number} delta Secondes écoulées.
   */
  advanceLighthouses(delta) {
    if (this.disposed) return;
    this.lighthouseLight.advance(delta);
  }

  advanceObstacleLights(delta) {
    if (!this.disposed) this.obstacleLights.advance(delta);
  }

  advanceGhosts(delta) {
    if (!this.disposed) this.ghosts.advance(delta);
  }

  /**
   * Règle l'éclairage nocturne du mobilier.
   * @param {number} mix 0 en plein jour, 1 en pleine nuit.
   */
  setNight(mix) {
    const value = Math.min(1, Math.max(0, Number(mix) || 0));
    this.glowMaterial.uniforms.uOpacity.value = value * 0.95;
    this.poolMaterial.uniforms.uOpacity.value = value * 0.5;
    this.lampGlassMaterial.opacity = value;
    if (value > 0) {
      for (const item of Object.keys(this.lampGlassGeometries)) {
        const lamps = this.instanced.get(item);
        if (lamps && !this.lampGlassMeshes.has(item)) this._applyLampGlass(item, lamps);
      }
    }
    for (const mesh of this.lampGlassMeshes.values()) mesh.visible = value > 0.01;
    if (this.garlandGlow) this.garlandGlow.visible = value > 0.01;
    this.signalGlowMaterial.uniforms.uOpacity.value = 0.55 + value * 0.35;
    if (this.glowMesh) this.glowMesh.visible = value > 0.01;
    if (this.poolMesh) this.poolMesh.visible = value > 0.01;
    this.lighthouseLight.setNight(value);
    this.obstacleLights.setNight(value);
    this.ghosts.setNight(value);
  }

  /**
   * Donne le matériau d'effacement aux seuls maillages du mobilier que la
   * ligne de mire traverse (sphère englobante contre le segment caméra–sujet).
   * À appeler après chaque `setSightline`.
   */
  updateSightline(groups = []) {
    const clearing = this.clearingMaterial;
    if (!clearing || this.disposed) return;
    for (const mesh of [this.group, ...groups].flatMap((g) => g.children)) {
      const leafy = mesh.material === this.foliageMaterial || mesh.material === this.foliageClearingMaterial;
      const stony = mesh.material === this.rockMaterial || mesh.material === this.rockClearingMaterial;
      if (!leafy && !stony && mesh.material !== this.material && mesh.material !== clearing) continue;
      const bounds = mesh.isInstancedMesh ? mesh.boundingSphere : mesh.geometry?.boundingSphere;
      // Sans sphère connue (pas encore dessiné), on garde l'effacement : jamais de mobilier devant le coureur.
      const crossed = !bounds || sightlineCrosses(this.sightline, this._sightSphere.copy(bounds).applyMatrix4(mesh.matrixWorld));
      const wanted = leafy
        ? (crossed ? this.foliageClearingMaterial : this.foliageMaterial)
        : stony
          ? (crossed ? this.rockClearingMaterial : this.rockMaterial)
          : (crossed ? clearing : this.material);
      if (mesh.material !== wanted) mesh.material = wanted;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    for (const mesh of this.instanced.values()) {
      this.group.remove(mesh);
      mesh.dispose?.();
    }
    this.instanced.clear();
    for (const mesh of this.lampGlassMeshes.values()) {
      this.group.remove(mesh);
      mesh.dispose?.();
    }
    this.lampGlassMeshes.clear();

    for (const mesh of this.linear.values()) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.linear.clear();
    syncGarlandGlow(this);

    for (const mesh of [this.glowMesh, this.poolMesh, this.signalMesh, this.signalGlowMesh, this.labelMesh]) {
      if (!mesh) continue;
      this.group.remove(mesh);
      mesh.dispose?.();
    }
    this.glowMesh = null;
    this.poolMesh = null;
    this.signalMesh = null;
    this.signalGlowMesh = null;
    this.labelMesh = null;
    this.labelGeometry?.dispose();
    this.labelGeometry = null;
    this.labelMaterial.dispose();
    this.labelAtlas.dispose();
    this._labelQuads = [];

    this.lighthouseLight.dispose();
    this.obstacleLights.dispose();
    this.ghosts.dispose();
    this._ghosts = [];
    this._lighthouses = [];
    this.glowGeometry.dispose();
    this.glowMaterial.dispose();
    this.poolGeometry.dispose();
    this.poolMaterial.dispose();
    for (const geometry of Object.values(this.lampGlassGeometries)) geometry.dispose();
    this.lampGlassMaterial.dispose();
    this.signalGeometry.dispose();
    this.signalMaterial.dispose();
    this.signalGlowMaterial.dispose();

    this._lampHeads = [];
    this.wireSpans = [];
    this.roosts = [];
    this._signals = [];
    this.fauna = [];
    this.tractors = [];
    this.fountains = [];
    this._placements = null;
    this._extraSite = null;
    this.verges = new VergeStrips();

    for (const geometry of Object.values(this.geometries)) geometry.dispose();
    this.geometries = {};
    this.material.dispose();
    this.clearingMaterial?.dispose();
    this.foliageMaterial.dispose();
    this.foliageClearingMaterial?.dispose();
    this.rockMaterial.dispose();
    this.rockClearingMaterial?.dispose();
    this._sightWarm?.geometry.dispose();
    this.rotorMaterial.dispose();
    this.greenhouseMaterial.dispose();
    this._turbines = [];
    this._mastsForLights = [];
    this.scene.remove(this.group);
  }
}
