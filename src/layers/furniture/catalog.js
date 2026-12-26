/*
 * catalog — ce que le mobilier sait poser, et combien.
 *
 * Les formes ponctuelles, les matières linéaires, les plafonds et les quelques
 * portées que toutes les familles de mobilier partagent. Une famille qui n'a
 * de sens que pour elle-même garde sa constante chez elle ; ce qui est ici est
 * lu par au moins deux d'entre elles, ou par le coordinateur.
 *
 * Ajouter une forme au catalogue de `furnitureKit` ne suffit pas à la poser :
 * tant qu'elle n'est pas dans `POINT_ITEMS` (ou `LINEAR_KINDS` pour une
 * matière balayée), rien ne l'instancie.
 */
import { DECOR_STABLE_RADIUS_M } from '../../core/decorReach.js';

/** Portée du mobilier autour du point de reconstruction, en mètres. */
export const FURNITURE_RADIUS_M = DECOR_STABLE_RADIUS_M;
/** Pas de ré-échantillonnage des contours de parcelles, en mètres. */
export const BOUNDARY_SAMPLE_M = 6;
/**
 * Pas du muret de pierre sèche, plus fin que le contour qui le porte : c'est
 * lui qui espace les arêtes de son grain (`facetJitter`).
 */
export const DRY_STONE_WALL_SAMPLE_M = 1.5;
/** Longueur minimale d'un contour retenu, en mètres. */
export const BOUNDARY_MIN_LENGTH_M = 30;
/**
 * Distance, de part et d'autre d'un contour de parcelle, à laquelle on lit ce
 * qu'il sépare : assez loin pour sortir du flou de la lisière, assez près pour
 * ne pas enjamber le chemin qui longe le bois.
 */
export const BOUNDARY_SIDE_PROBE_M = 8;

/** Forme du catalogue d'un arbre planté (`plantedTrees.js`). */
export const PLANTED_TREE = 'tree';

/** Les trois chalets de marché : même gabarit, bois et toit différents (tirés par graine). */
export const MARKET_CHALET_ITEMS = ['marketChalet', 'marketChaletGreen', 'marketChaletSlate'];

/** Décollement du mobilier au-dessus du sol : il s'ancre, il ne flotte pas. */
export const FURNITURE_SINK_M = 0.08;

/**
 * Toute la signalisation du catalogue, dans un seul endroit.
 *
 * Deux règles y puisent : `signKindFor` pour ce qu'une portion de route porte,
 * et `buildJunctionSigns` pour ce qu'une bouche de carrefour porte. Toutes
 * deux ne rendent que des clés de cette liste : ajouter un panneau au
 * catalogue et l'oublier ici le rendrait silencieusement invisible.
 *
 * `signStop` et `signRoundabout` ne sont posés par aucune des deux : la donnée
 * ne dit ni où l'arrêt est obligatoire, ni où il y a un anneau, et les tirer
 * au sort — ce que faisait `signKindFor` — revenait à poser un panneau parce
 * qu'une intersection existe. Les modèles restent au catalogue ; leur sort est
 * à décider, pas à trancher au passage.
 */
export const SIGN_ITEMS = [
  'signWarning',
  'signStop',
  'signYield',
  'signPriority',
  'signSpeedLimit',
  'signNoOvertaking',
  'signRoundabout',
  'signCrossing',
  'signChevron',
  'signPlaceName',
];

/**
 * Plafonds. Ils ne sont pas décoratifs : une commune de bocage dense peut
 * offrir plusieurs centaines de contours dans la bulle, et rien n'oblige à les
 * dessiner tous pour que le paysage se lise.
 */

export const FURNITURE_LIMITS = {
  boundaries: 180,
  // Un bocage dense peut offrir plusieurs centaines de prés et de champs dans
  // les 700 m de portée — voir `FURNITURE_RADIUS_M` — et ce plafond, atteint
  // en cours de tuile plutôt que par distance, en écartait certains au hasard
  // de l'ordre d'arrivée plutôt que par éloignement réel.
  scatter: 640,
  points: 1100,
  farmBuildings: 32,
  landmarks: 12,
  // Machines de tous les parcs éoliens de la bulle (`buildWindFarms`).
  windTurbines: 16,
  // Un feu tricolore ne se voit qu'aux carrefours d'une agglomération, et une
  // agglomération traversée n'en compte pas vingt-quatre. Le plafond précédent
  // ne plafonnait rien : c'est la règle de détection qui en posait trop.
  trafficLights: 8,
  rocks: 200,
  // `buildBiomeDebris` (biomeDebris.js). Sa portée est plus courte que celle
  // du reste du mobilier (voir `BIOME_DEBRIS_RADIUS_M`) : à 0,2 objet par
  // hectare au plus dense, ce plafond n'est là que pour la maille la plus
  // riche, jamais atteint en pratique sur le reste.
  biomeDebris: 60,
  // Touffes de la roselière (`buildReedBelts`, reedBelts.js), sur sa portée
  // courte : un marais vu du bord de l'eau en porte quelques centaines.
  reedBelt: 180,
  // Arbres de berge (`buildWatersideTrees`) : un rang tous les 9 m sur les
  // deux rives d'un réseau de fossés, sur la portée du mobilier.
  watersideTrees: 400,
  // Tronçons de rang de lavande et tunnels de serre.
  plantedRows: 90,
  // Arbres de verger (`parcels.js`), posés des plus proches aux plus lointains
  // sur `ORCHARD_RADIUS_M` ; garde-fou, qu'un pays de vergers n'atteint pas.
  orchardTrees: 40000,
  /**
   * Bêtes posées sur toute la bulle. Plus haut que ce que `faunaLayer` anime
   * (`FAUNA_ANIMATED_MAX`), et c'est voulu : la couche garde les plus proches
   * de l'observateur, et elle ne peut le faire que si on lui en propose plus
   * qu'elle n'en retient. Chaque bête coûte ici son circuit — quelques
   * sondages de relief —, pas une matrice par image.
   */
  fauna: 420,
  // Flamants, sous-plafond : une colonie proche ne doit pas prendre à elle
  // seule les places animées (`FAUNA_ANIMATED_MAX`) des manades voisines.
  flamingos: 72,
  // Chats et chiens de maison, comptés à part du reste de la faune : une
  // petite ville de plusieurs centaines de maisons ne doit pas à elle seule
  // remplir le budget `fauna` et évincer le bétail des prés voisins.
  pets: 30,
  // Chiens et chats des parcs et placettes inventés (`townPlots.js`), même raison.
  plotPets: 16,
  // Piazzas, parcs et placettes inventés (`townPlots.js`), les plus proches d'abord.
  townPlots: 60,
  // Recoins (`townPlots.js`) : un bac et un banc, comptés à part pour ne pas
  // évincer les places plus lointaines.
  townNooks: 60,
  // Bonshommes de neige (`winterFurniture.js`), les plus proches d'abord.
  snowmen: 60,
  // Sapins de Noël des places, et étoiles de lampadaire (`winterFurniture.js`).
  christmasTrees: 24,
  lampOrnaments: 120,
  // Chalets des marchés de Noël (`christmasMarket.js`), les marchés les plus proches d'abord.
  marketChalets: 96,
  // Antennes de sommet : posées sur les vrais sommets relevés dans les
  // tuiles (`mountain_peak`), donc bornées par leur rareté propre — la bulle
  // n'en contient jamais des dizaines.
  peakLandmarks: 6,
  // Phares : plus rares encore. Un littoral n'en porte pas un tous les
  // kilomètres, et la bulle ne montre jamais plus qu'un tronçon de côte.
  coastLandmarks: 3,
  // Arbres de crête : de vrais repères, pas un boisement — une poignée dans
  // toute la bulle, jamais un semis.
  ridgeTrees: 40,
  // Arbres isolés du trou (`gapTrees.js`) : le semis s'arrête au bord de la
  // portée atteinte, les plus proches d'abord.
  gapTrees: 500,
  // Touffes de canne de Provence (`caneBrakes.js`), posées des plus proches
  // aux plus lointaines.
  caneClumps: 1500,
  // Plantes naturalisées (`biomeDebris.js`), semées sur la même grille.
  naturalized: 60,
  // Les mêmes au bord des routes (`roadsideWild.js`), les plus proches d'abord.
  roadsideWild: 200,
  // Repères urbains posés sur une emprise landuse (cimetière, zone
  // industrielle, stade, foire) : un par polygone, donc rarement nombreux.
  urbanLandmarks: 14,
  // Tracteurs au travail, posés sur toute la bulle. Plus haut que ce que
  // `tractorLayer` anime (`TRACTOR_ANIMATED_MAX`), même raison que `fauna` :
  // la couche garde les plus proches, et ne peut le faire que si on lui en
  // propose plus qu'elle n'en retient.
  vehicles: 40,
};

/** Formes posées à même un champ, qui suivent le grain low poly du sol (`setGroundGrain`). */
export const GROUND_GRAIN_ITEMS = new Set(['pumpkin', 'pricklyPear', 'treeSpurge', 'agave', 'agaveFlowering']);
/**
 * Plantes du mobilier qui ondulent au vent (`setWindSway`) : déplacement de la
 * pointe par mètre² de hauteur au vent ordinaire. Canne : ~25 cm en tête à 3,5 m.
 */
export const WIND_SWAY_ITEMS = new Map([['caneClump', 0.02]]);

/**
 * Petites pièces qui ne se lisent plus de loin : elles s'enfoncent au bout de
 * `FAR_VISIBLE_M.smallItems` et ne sont pas posées au-delà de `farReach`. Ni
 * un poteau qui porte un fil ou une lisse, ni un point d'eau, ni un panneau.
 */
export const FAR_SUNK_ITEMS = new Set([
  'driftwood', 'rockSmall', 'pumpkin', 'cemeteryTomb', 'cemeteryTombFlat', 'stump', 'milestone', 'agave',
  'bench', 'flowerPlanter', 'woodPile', 'pricklyPear', 'treeSpurge', 'snowman', 'laundryLine',
]);

/** Formes ponctuelles du catalogue, dans l'ordre où on les instancie. */
export const POINT_ITEMS = [
  'streetLamp',
  'streetLampClassic',
  'streetLampLed',
  'utilityPole',
  'pylon',
  'radioMast',
  'windTurbine',
  'lighthouse',
  'lighthouseRed',
  'guardrailPost',
  'snowPole',
  'fencePostWood',
  'fencePostConcrete',
  'trafficLight',
  'milestone',
  'busShelter',
  'busShelterMountain',
  'busShelterRural',
  'fountain',
  'fountainWallace',
  'bench',
  'flowerPlanter',
  ...MARKET_CHALET_ITEMS,
  'lavoir',
  'hayBaleRound',
  'hayBaleSquare',
  'pumpkin',
  'snowman',
  'christmasTree',
  'lampOrnament',
  'woodPile',
  'barn',
  'silo',
  'hangar',
  'greenhouse',
  'windmill',
  'watermill',
  'waterTower',
  'laundryLine',
  // Les animaux ne sont plus ici : ils bougent, donc ils sont publiés pour
  // `faunaLayer` (voir `this.fauna`) au lieu d'être instanciés comme du
  // mobilier immobile.
  'bush',
  // Un arbre planté : rien n'est instancié ici, il porte son essence
  // (`species`) ou son usage (`plantation`) et part dans la végétation.
  PLANTED_TREE,
  'vineStock',
  'rockSmall',
  'rockBoulder',
  'rockOutcrop',
  'stump',
  'reedClump',
  'caneClump',
  'pricklyPear',
  'treeSpurge',
  'agave',
  'agaveFlowering',
  'driftwood',
  'monument',
  'castle',
  'tower',
  'cemeteryCross',
  'cemeteryGate',
  'cemeteryTomb',
  'cemeteryTombFlat',
  'cemeteryTap',
  'factoryChimney',
  'ferrisWheel',
  'stadium',
  ...SIGN_ITEMS,
];

/** Matières linéaires : une géométrie fusionnée par matière. */
export const LINEAR_KINDS = [
  'garland',
  'hedge',
  'vineRow',
  'lavenderRow',
  'dryStoneWall',
  'rockCut',
  'fillWall',
  'guardrailBeam',
  'woodRail',
  'woodRailTop',
  'wire',
];

/**
 * Matières facettées (`facetJitter`) : leur ombrage doit rester plat, sinon
 * les arêtes voulues sont moyennées et disparaissent à l'écran. Tout le reste
 * de `LINEAR_KINDS` garde l'ombrage lissé (glissière, câble).
 */
export const FLAT_SHADED_LINEAR_KINDS = new Set([
  'hedge',
  'vineRow',
  'lavenderRow',
  'dryStoneWall',
  'rockCut',
  'fillWall',
]);

/** Feuillages en rang (`hedgeGeometry.appendFoliageRow`), éclairés comme les buissons. */
export const FOLIAGE_LINEAR_KINDS = new Set(['hedge', 'vineRow']);

/**
 * Objets de biome semés sur grille, une entrée par matière (`buildBiomeDebris`,
 * furniture/biomeDebris.js) — le pendant par matière de ce que `buildRocks`
 * fait pour le seul minéral bâti sur pente. Une matière absente de la table
 * n'est simplement pas concernée.
 *
 * `perHa` est une densité à l'hectare : `biomeDebrisKindFor`
 * (furniturePlacement.js) la compare au nombre de tirages qu'une maille
 * représente. `items` est une liste pondérée — les `share` d'une même matière
 * somment à 1 — avec la fourchette d'échelle de chaque forme.
 */
export const BIOME_DEBRIS = {
  // Lande : blocs de pierre qui crèvent le tapis, à faible densité — un signe,
  // pas un pierrier.
  heath: {
    perHa: 0.12,
    items: [
      { item: 'rockSmall', share: 0.5, scale: [0.5, 1.1] },
      { item: 'rockBoulder', share: 0.3, scale: [0.4, 0.7] },
      { item: 'rockOutcrop', share: 0.2, scale: [0.35, 0.5] },
    ],
  },
  // Maquis : plus de blocs que de gros rochers — le sol pierreux affleure
  // partout, il ne se ramasse pas en un seul point.
  scrub: {
    perHa: 0.15,
    items: [
      { item: 'rockSmall', share: 0.7, scale: [0.5, 1.2] },
      { item: 'rockBoulder', share: 0.3, scale: [0.4, 0.65] },
    ],
  },
  // Bois : ce qu'une coupe laisse au sol, clairsemé sous couvert.
  wood: {
    perHa: 0.2,
    items: [
      { item: 'stump', share: 0.6, scale: [0.7, 1.3] },
      { item: 'woodPile', share: 0.4, scale: [0.5, 0.85] },
    ],
  },
  // Marais : des joncs isolés sur les langues sèches — la roselière du bord
  // de l'eau est semée à part (`buildReedBelts`). Ni saule ni aulne ici —
  // ce sont des arbres, hors du registre d'un semis d'objets ponctuels.
  wetland: {
    perHa: 0.08,
    items: [{ item: 'reedClump', share: 1, scale: [0.7, 1.3] }],
  },
  // Vasière : bois flotté, rare — la nappe reste presque nue.
  mud: {
    perHa: 0.05,
    items: [{ item: 'driftwood', share: 1, scale: [0.7, 1.4] }],
  },
  // Sable : même bois flotté, aussi rare.
  sand: {
    perHa: 0.05,
    items: [{ item: 'driftwood', share: 1, scale: [0.6, 1.2] }],
  },
  // Pelouse d'altitude : blocs erratiques ponctuels.
  alpine: {
    perHa: 0.1,
    items: [
      { item: 'rockBoulder', share: 0.5, scale: [0.45, 0.75] },
      { item: 'rockSmall', share: 0.5, scale: [0.55, 1.0] },
    ],
  },
};

/**
 * Semis des plantes naturalisées (`naturalized` du dossier de région), par
 * forme : densité à l'hectare sur la matière de la matrice, pieds par
 * kilomètre de route (`roadPerKm`, les deux bas-côtés, `roadsideWild.js`), et
 * fourchette d'échelle, tirée par `naturalizedScale` : beaucoup de jeunes
 * pieds, quelques vieux très gros.
 */
export const NATURALIZED_SOWING = {
  // Figuier de Barbarie : quelques pieds épars sur la pâture, pas un verger.
  pricklyPear: { perHa: 0.3, roadPerKm: 5, scale: [0.4, 3.2] },
  // Euphorbe arborescente : le buisson le plus fréquent des talus.
  treeSpurge: { perHa: 0.6, roadPerKm: 3, scale: [0.4, 1.9] },
  // Agave : une rosette de loin en loin, une sur huit en fleur.
  agave: { perHa: 0.21, roadPerKm: 2.5, scale: [0.4, 1.7] },
  agaveFlowering: { perHa: 0.03, roadPerKm: 0.35, scale: [0.85, 1.15] },
};
