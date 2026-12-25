/*
 * regionInterpretation — ce qu'un mot de région signifie pour le moteur.
 *
 * Le pendant de `terrain/surfaceClassification.js`, pour l'autre source du
 * décor : celui-là dit ce qu'une classe OSM signifie, celui-ci ce qu'un mot de
 * `regions/` signifie. C'est ici, et nulle part ailleurs, qu'on vient
 * changer la traduction.
 *
 * ## Pourquoi une traduction plutôt que des mots du moteur
 *
 * Le moteur parle OSM : `SURFACE_KINDS` est la liste des sous-classes
 * `landcover` d'OpenMapTiles, recopiée. Elle porte donc les distinctions d'une
 * taxonomie de cartographes — l'éboulis et la dalle séparés, la lande et le
 * maquis séparés, la lavande au même rang que le blé — et elle en manque
 * d'autres. Une description de région qui emploierait ces mots serait ligotée à
 * ce découpage : la moindre fusion de matières demanderait de réécrire le
 * fichier de régions.
 *
 * Le vocabulaire régional est donc **libre**. Il a le droit d'être plus
 * grossier que le moteur (un seul mot pour la dalle et l'éboulis) et plus fin
 * (`rice_terrace` là où il n'y a que `farmland`). La traduction absorbe
 * l'écart, dans les deux sens.
 *
 * ## Les mots que le moteur ne sait pas rendre
 *
 * Un mot porte `unsupported` quand le décor n'a rien de juste à mettre à sa
 * place. Il reste dans le vocabulaire : décrire l'Andalousie sans serre ou la
 * Camargue sans rizière serait décrire autre chose. Il rend un repli
 * volontairement **quelconque** — un champ labouré, pas une presque-rizière :
 * un repli plausible empêcherait à jamais de savoir si une scène est fausse par
 * la donnée ou par le moteur. La liste de ces mots, et le nombre de régions qui
 * les emploient, sort du test : c'est la feuille de route du contenu à faire.
 *
 * ## Les vocabulaires que le thème rapproche lui-même
 *
 * `STONE_KINDS` et `BUILDING_KINDS` ne traduisent vers rien **ici**, et c'est
 * normal : ce qu'une pierre ou un mur vaut à l'œil est une couleur, donc une
 * affaire de thème. Un mot de bâti est la clé d'une palette de
 * `theme.towns`, et `STONE_LOOK` porte une teinte par géologie, que
 * `stoneTintFor` résout. De même, une essence de `TREE_KINDS` est la clé de
 * son entrée de `theme.trees.species` — silhouettes et peuplement.
 *
 * Toutes les fonctions sont pures.
 */

/**
 * Traitement des limites de parcelle qu'une matrice appelle.
 *
 * Un style, pas un mix : quelle clôture le pays emploie, pas dans quelles
 * proportions. Les parts sont une affaire de thème.
 */
export const BOUNDARY_STYLES = Object.freeze([
  'bocage',
  'openfield',
  'dry_openfield',
  'drystone',
  'wood_fence',
  'none',
]);

/**
 * La matrice : le paysage là où la carte se tait.
 *
 * C'est le champ qui porte le plus. Une scène de rase campagne n'est presque
 * que ça — le vectoriel décrit les bois, les champs et l'eau, et laisse le
 * reste sans réponse, d'autant plus qu'on s'éloigne des pays bien relevés.
 *
 * `surface` est une matière de `SURFACE_KINDS`, `boundary` un style ci-dessus.
 */
export const MATRIX_KINDS = Object.freeze({
  hedgerow_meadow: { surface: 'grass', boundary: 'bocage' },
  openfield_cropland: { surface: 'grass', boundary: 'openfield' },
  // Grande culture sèche : campiña, Meseta, Tavoliere, Alentejo, seminativo sicilien.
  // `steep` : ce que devient le trou au-delà de la pente où l'on ne laboure
  // plus (`theme.terrain.gapSteep`) — broussaille olive, piquetée d'arbustes.
  dry_cropland: { surface: 'grass', boundary: 'dry_openfield', steep: 'maquis' },
  // Pâture sèche enclose de murets : causses, Murge, plateau ibléen.
  dry_pasture: { surface: 'grass', boundary: 'drystone', steep: 'maquis' },
  wet_grassland: { surface: 'grass', boundary: 'bocage' },
  // Pas de matrice « marais » : OSM relève les zones humides (natural=wetland),
  // et une matrice en peindrait chaque trou de la carte, loin du vrai marais.
  moor_heath: { surface: 'heath', boundary: 'drystone' },
  broadleaf_woodland: { surface: 'wood', boundary: 'bocage' },
  conifer_forest: { surface: 'wood', boundary: 'wood_fence' },
  boreal_taiga: { surface: 'wood', boundary: 'wood_fence' },
  // Versant en terrasses : herbe entre les murets sous les oliviers et la
  // vigne ; seul ce qui est trop raide pour être tenu retourne au maquis.
  terraced_slope: { surface: 'grass', boundary: 'drystone', steep: 'scrub' },
  dry_scrub: { surface: 'scrub', boundary: 'drystone' },
  // Maquis fermé de versant : Peloritani, Corse, Gallura.
  macchia: { surface: 'maquis', boundary: 'drystone' },
  garrigue: { surface: 'scrub', boundary: 'drystone' },
  // Garrigue à palmier nain : promontoires calcaires de l'ouest sicilien, Égades.
  palm_garrigue: { surface: 'scrub', boundary: 'drystone' },
  dry_steppe: { surface: 'bare', boundary: 'openfield' },
  alpine_pasture: { surface: 'alpine', boundary: 'wood_fence' },
  bare_rock: { surface: 'rock', boundary: 'none' },
  dune_coast: { surface: 'sand', boundary: 'none' },
  desert_stone: { surface: 'bare', boundary: 'none' },
  desert_sand: { surface: 'sand', boundary: 'none' },
  savanna: {
    surface: 'grass',
    boundary: 'none',
    unsupported: 'pas d’arbre isolé sur herbe sèche : rend une prairie rase',
  },
  tropical_forest: {
    surface: 'wood',
    boundary: 'none',
    unsupported: 'aucun peuplement à canopée fermée : rend un bois tempéré',
  },
  rice_terrace: {
    surface: 'farmland',
    boundary: 'drystone',
    unsupported: 'la lame d’eau du riz est rendue, la terrasse inondée non : rend un champ plat',
  },
});

/**
 * La géologie dominante — la couleur de la pierre, quand elle sera lue : la
 * roche des fortes pentes, l'éboulis, le muret, le moellon.
 *
 * Une seule par région, et c'est assez : on ne cherche pas une carte
 * géologique, on cherche de quoi le pays est fait quand il affleure.
 */
export const STONE_KINDS = Object.freeze({
  limestone: {},
  chalk: {},
  granite: {},
  schist: {},
  sandstone: {},
  basalt: {},
  clay: {},
  alluvium: {},
  gypsum: {},
  laterite: {},
  loess: {},
});

/**
 * Le bâti : une palette de `theme.towns`, nommée par sa clé `<mur>_<couverture>`.
 *
 * Un seul mot, qui désigne une palette entière — mur, toit, volet, formes et
 * pente de toit. Le toit se lit de plus loin que le mur : sa pente fait partie
 * de la palette.
 */
export const BUILDING_KINDS = Object.freeze({
  light_stone_flat_tile: {},
  light_stone_curved_tile: {},
  light_stone_slate: {},
  light_stone_zinc: {},
  light_stone_stone_slab: {},
  light_stone_thatch: {},
  light_stone_terrace: {},
  dark_stone_flat_tile: {},
  dark_stone_terrace: {},
  dark_stone_curved_tile: {},
  dark_stone_slate: {},
  dark_stone_stone_slab: {},
  granite_flat_tile: {},
  granite_curved_tile: {},
  granite_slate: {},
  granite_stone_slab: {},
  red_brick_flat_tile: {},
  red_brick_slate: {},
  red_brick_thatch: {},
  red_brick_curved_tile: {},
  pale_brick_flat_tile: {},
  pale_brick_curved_tile: {},
  half_timber_flat_tile: {},
  half_timber_curved_tile: {},
  half_timber_slate: {},
  whitewash_curved_tile: {},
  whitewash_slate: {},
  whitewash_terrace: {},
  rendered_curved_tile: {},
  rendered_flat_tile: {},
  rendered_thatch: {},
  rendered_slate: {},
  timber_stone_slab: {},
  adobe_curved_tile: {},
  concrete_terrace: {},
});

/**
 * Les murs, premier mot d'une clé de bâti. Un dossier qui liste ses murs
 * (`walls`) mêle aux façades du pays celles d'un autre matériau ; le thème
 * donne à chaque mot le ton de mur de sa première palette (`wallToneFor`).
 */
export const WALL_KINDS = Object.freeze({
  light_stone: {},
  dark_stone: {},
  granite: {},
  red_brick: {},
  pale_brick: {},
  half_timber: {},
  whitewash: {},
  rendered: {},
  timber: {},
  adobe: {},
  concrete: {},
});

/** Les formes de toit, celles que `roofGeometry` sait dresser. */
export const ROOF_KINDS = Object.freeze({
  flat: {},
  gable: {},
  hip: {},
  pyramid: {},
});

/**
 * La pente des toits du pays, rapportée à celle que la couverture appelle :
 * une même tuile canal se pose plus bas en Sicile qu'en Provence. Le thème
 * dit ce que vaut chaque mot (`theme.roofs.pitchFactors`).
 */
export const ROOF_PITCH_KINDS = Object.freeze({
  low: {},
  steep: {},
});

/**
 * La forme des bourgs : `detached`, des maisons isolées en retrait de la rue
 * (la mesure des villages d'Europe centrale) ; `compact`, des façades
 * mitoyennes à l'alignement, à plusieurs niveaux (le Midi méditerranéen). Le
 * semis du bâti en tire ses cotes (`infillDimensionsFor`).
 */
export const TOWN_FORM_KINDS = Object.freeze({
  detached: {},
  compact: {},
});

/**
 * Le clocher du pays : `spire`, la flèche ; `campanile`, la tour carrée sous
 * un toit bas ; `dome`, le campanile coiffé d'une coupole ; `crenellated`, la
 * tour carrée sans toit, couronnée de mâchicoulis et de merlons comme un
 * château ; `bulb`, la tour coiffée d'un bulbe à lanterne (Bavière, Souabe) ;
 * `bellgable`, le clocher-mur, pignon de la nef percé de baies à cloches (Midi,
 * Pyrénées, Espagne intérieure, Portugal).
 * Le thème en dessine chaque mot (`theme.belfries`).
 */
export const BELFRY_KINDS = Object.freeze({
  spire: {},
  campanile: {},
  dome: {},
  crenellated: {},
  bulb: {},
  bellgable: {},
});

/**
 * Les dépendances de montagne du pays : `grange`, l'emprise moyenne hors du
 * bourg devient une grange de bois sur étable de pierre ; `raccard`, de même,
 * et la petite emprise devient un grenier sur pilotis
 * (Valais, Aoste). Le thème en dessine chaque mot (`theme.barns`).
 */
export const BARN_KINDS = Object.freeze({
  grange: {},
  raccard: {},
});

/**
 * Le château du pays : `keep`, le donjon couvert de toits et de poivrières ;
 * `crenellated`, la forteresse à terrasse, couronnée de mâchicoulis et de
 * merlons sur des tours carrées, comme l'enceinte. Le thème en dessine chaque
 * mot (`theme.fortresses`).
 */
export const FORTRESS_KINDS = Object.freeze({
  keep: {},
  crenellated: {},
});

/** Rang du niveau le plus haut admis par `townStoreys`. */
export const TOWN_STOREYS_MAX = 12;

/** Le mur d'une clé de bâti (`rendered` pour `rendered_curved_tile`), ou `null`. */
export function wallOfBuilding(building) {
  if (typeof building !== 'string') return null;
  let best = null;
  for (const wall of Object.keys(WALL_KINDS)) {
    if (building.startsWith(`${wall}_`) && (!best || wall.length > best.length)) best = wall;
  }
  return best;
}

/**
 * L'assolement dominant, du plus répandu au moins répandu.
 *
 * L'ordre **est** l'information : la part de chaque culture se déduit du rang,
 * pas d'un poids écrit à la main. Le vectoriel ne dit jamais ce qui pousse dans
 * un champ (sauf vigne, verger, pépinière) ; cette liste décide du reste, et
 * seulement du reste — une vigne cartographiée reste une vigne.
 *
 * `crop` est une culture de `CROP_KINDS`.
 */
export const FARMING_KINDS = Object.freeze({
  cereal: { crop: 'wheat' },
  maize: { crop: 'maize' },
  sunflower: { crop: 'sunflower' },
  rapeseed: { crop: 'rapeseed' },
  vineyard: { crop: 'vineyard' },
  orchard: { crop: 'orchard', plantation: 'treeApple' },
  olive: { crop: 'orchard', plantation: 'treeOlive' },
  almond: { crop: 'orchard', plantation: 'treeAlmond' },
  citrus: { crop: 'orchard', plantation: 'treeCitrus' },
  lavender: { crop: 'lavender' },
  fallow: { crop: 'plough' },
  rice: { crop: 'rice' },
  greenhouse: { crop: 'plough' }, // le maraîchage lui-même est un mobilier de parcelle, voir furniture/parcels.js
  cotton: { crop: 'plough', unsupported: 'aucun motif de coton : rend un labour' },
  sugarcane: { crop: 'maize', unsupported: 'rend un maïs, qui est trop bas' },
  tea: { crop: 'vineyard', unsupported: 'rend des rangs de vigne' },
  coffee: { crop: 'orchard', unsupported: 'rend un verger' },
  oil_palm: { crop: 'orchard', unsupported: 'aucune silhouette de palmier' },
});

/**
 * Les essences dominantes, de la plus répandue à la moins répandue.
 *
 * Chaque mot est la clé de son entrée du thème (`theme.trees.species`), lue
 * par les bois comme par les arbres plantés (alignements, parcs, crêtes).
 */
export const TREE_KINDS = Object.freeze({
  oak: {},
  beech: {},
  chestnut: {},
  ash: {},
  hornbeam: {},
  alder: {},
  holm_oak: {},
  cork_oak: {},
  birch: {},
  poplar: {},
  eucalyptus: {},
  scots_pine: {},
  maritime_pine: {},
  black_pine: {},
  spruce: {},
  fir: {},
  larch: {},
  aleppo_pine: {},
  stone_pine: {},
  olive: {},
  carob: {},
  juniper: {},
  acacia: { unsupported: 'aucune silhouette de parasol épineux' },
  palm: {},
  pollard_ash: {},
});

/**
 * Plantes naturalisées semées hors des bois, sur la matière de la matrice :
 * le mot nomme les formes du mobilier qui la rendent.
 */
export const NATURALIZED_KINDS = Object.freeze({
  prickly_pear: { items: ['pricklyPear'] },
  tree_spurge: { items: ['treeSpurge'] },
  agave: { items: ['agave', 'agaveFlowering'] },
});

/**
 * Troupeaux d'un pays d'élevage à part : ils remplacent le tirage ordinaire
 * (`herdFor`) en plaine, et paissent aussi la prairie humide sans clôture
 * (`buildOpenPastureFauna`). `item` est l'espèce du mobilier, `coat` le
 * nuancier (`theme.fauna.coats`) qui en fait la race.
 */
export const HERD_KINDS = Object.freeze({
  // Le cheval de Camargue naît sombre et blanchit : un troupeau gris-blanc.
  camargue_horse: { item: 'horse', spread: 0.6, coat: 'camargueHorse' },
  // La raço di biòu : petit, noir, cornes en lyre ; la vache du mobilier en noir.
  camargue_bull: { item: 'cow', spread: 0.4, coat: 'camargueBull' },
});

/** Les cinq vocabulaires, par champ du dossier de région. */
export const VOCABULARIES = Object.freeze({
  matrix: MATRIX_KINDS,
  stone: STONE_KINDS,
  building: BUILDING_KINDS,
  farming: FARMING_KINDS,
  trees: TREE_KINDS,
});

/** Les colonies d'oiseaux d'un pays, posées en zone humide (`buildFlamingoColonies`). */
export const COLONY_KINDS = Object.freeze({
  flamingo: { item: 'flamingo' },
});

/**
 * Les vocabulaires des champs facultatifs du bâti. Absent, le champ laisse ce
 * que la palette décide ; `townStoreys`, deux nombres, n'est pas un mot.
 */
export const OPTIONAL_VOCABULARIES = Object.freeze({
  roofs: ROOF_KINDS,
  roofPitch: ROOF_PITCH_KINDS,
  walls: WALL_KINDS,
  townForm: TOWN_FORM_KINDS,
  belfry: BELFRY_KINDS,
  barns: BARN_KINDS,
  fortress: FORTRESS_KINDS,
  // Les essences plantées en ville (rues, places, cours) quand ce ne sont
  // pas celles des bois du pays : palmier et pin parasol d'un front de mer.
  planted: TREE_KINDS,
  // Ce qui pousse en sauvage sur le pâturage sans être une essence des bois.
  naturalized: NATURALIZED_KINDS,
  // Les troupeaux qui font le pays, à la place du tirage ordinaire.
  herds: HERD_KINDS,
  colonies: COLONY_KINDS,
  // Les arbres plantés en rang sur les berges (`buildWatersideTrees`).
  waterside: TREE_KINDS,
});

const ALL_VOCABULARIES = Object.freeze({ ...VOCABULARIES, ...OPTIONAL_VOCABULARIES });

/** Champs qui portent une liste de mots plutôt qu'un seul. */
export const LIST_FIELDS = Object.freeze(['farming', 'trees', 'roofs', 'walls', 'planted', 'naturalized', 'herds', 'colonies', 'waterside']);

/**
 * Matière de `SURFACE_KINDS` que la matrice pose là où la carte se tait, ou
 * `null` si le mot est inconnu.
 */
export function surfaceForMatrix(matrix) {
  return MATRIX_KINDS[matrix]?.surface ?? null;
}

/**
 * Matières qu'une matrice ne laisse pas au shader : la carte du sol les plante
 * elle-même dans ses trous (`GroundClassMap`), pour que la végétation, l'herbe
 * et le sol lisent la même chose. Un bois peint sans arbres serait pire que
 * pas de bois.
 */
export const PLANTED_MATRIX_SURFACES = Object.freeze(new Set(['wood']));

/** Matière qu'une matrice plante dans la carte du sol, ou `null`. */
export function plantedSurfaceForMatrix(matrix) {
  const surface = surfaceForMatrix(matrix);
  return PLANTED_MATRIX_SURFACES.has(surface) ? surface : null;
}

/**
 * Matière des trous que la carte du sol laisse encore, ou `null` pour le repli
 * du thème. Une matrice plantée a déjà rempli les siens ; ce qui reste (bâti,
 * haute altitude) n'est pas sa matière.
 */
export function gapSurfaceForMatrix(matrix) {
  return plantedSurfaceForMatrix(matrix) ? null : surfaceForMatrix(matrix);
}

/**
 * Matière du trou sur un versant trop raide pour être cultivé, ou `null` si la
 * matrice n'en déclare pas (le trou garde alors sa matière à toute pente).
 * Sans objet pour une matrice plantée, dont le trou n'est pas le sien.
 */
export function gapSteepSurfaceForMatrix(matrix) {
  return gapSurfaceForMatrix(matrix) ? MATRIX_KINDS[matrix]?.steep ?? null : null;
}

/** Style de limite de parcelle appelé par la matrice, ou `null`. */
export function boundaryForMatrix(matrix) {
  return MATRIX_KINDS[matrix]?.boundary ?? null;
}

/** Culture de `CROP_KINDS` qu'un mot d'assolement désigne, ou `null`. */
export function cropForFarming(word) {
  return FARMING_KINDS[word]?.crop ?? null;
}

/** Arbre planté en rangs (clé de `theme.trees.plantations`) qu'un mot de verger désigne, ou `null`. */
export function plantationForFarming(word) {
  return FARMING_KINDS[word]?.plantation ?? null;
}

/** Tous les mots d'un dossier de région, avec leur champ. Fonction pure. */
export function wordsOf(region) {
  const out = [];
  for (const field of Object.keys(ALL_VOCABULARIES)) {
    const value = region?.[field];
    if (typeof value === 'string') out.push({ field, word: value });
    else if (Array.isArray(value)) for (const word of value) out.push({ field, word });
  }
  return out;
}

/** Mots d'un dossier absents de leur vocabulaire — une erreur de donnée. */
export function unknownWords(region) {
  return wordsOf(region).filter(({ field, word }) => !(word in ALL_VOCABULARIES[field]));
}

/**
 * Mots d'un dossier que le moteur ne sait pas rendre, avec la raison. Ce n'est
 * pas une erreur : c'est ce qui reste à construire.
 */
export function unsupportedWords(region) {
  return wordsOf(region)
    .map(({ field, word }) => ({ field, word, note: ALL_VOCABULARIES[field][word]?.unsupported }))
    .filter((entry) => entry.note);
}

/**
 * Parts d'une liste ordonnée par dominance, prêtes pour `pickShare`.
 *
 * Le rang **est** l'information : un dossier de région écrit ses cultures et
 * ses essences de la plus répandue à la moins répandue, et rien d'autre. La loi
 * est harmonique — la n-ième pèse `1/n` avant normalisation —, ce qui donne à
 * peu près la moitié à la première, le quart à la deuxième. Une seule règle,
 * la même pour l'assolement, les bois et les alignements de route, et prévisible
 * quand on écrit une région : déplacer un mot d'un rang se voit.
 *
 * Fonction pure.
 *
 * @param {string[]} words
 * @returns {Array<[string, number]>}
 */
export function sharesFor(words) {
  if (!Array.isArray(words) || words.length === 0) return [];
  const weights = words.map((_, rank) => 1 / (rank + 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return words.map((word, rank) => [word, weights[rank] / total]);
}

/**
 * Correction de sol neutre : celle d'un pays inconnu, et celle du bocage
 * atlantique, sur lequel tout le reste du thème a été réglé.
 */
export const SOIL_WASH_NEUTRAL = Object.freeze({
  grass: Object.freeze([1, 1, 1]),
  bare: Object.freeze([1, 1, 1]),
  farmland: Object.freeze([1, 1, 1]),
});

/**
 * Ce que la matrice fait au sol, toujours complet.
 *
 * Le shader de terrain et les tiges de culture lisent **cette** fonction et
 * pas la tranche du thème directement : c'est ce qui garantit qu'ils
 * appliquent le même facteur. Deux lectures indépendantes d'un
 * tableau à trous divergeraient à la première matrice qui n'en décrit que deux,
 * et l'écart se verrait exactement là où il est le plus visible — à la jointure
 * entre le premier plan instancié et la teinte lointaine.
 *
 * Fonction pure.
 *
 * @param {string|null} matrix
 * @param {Object} [soils] Tranche `theme.soils`.
 */
export function soilWashFor(matrix, soils = null) {
  const look = matrix && soils ? soils[matrix] : null;
  if (!look) return SOIL_WASH_NEUTRAL;
  return {
    grass: look.grass || SOIL_WASH_NEUTRAL.grass,
    bare: look.bare || SOIL_WASH_NEUTRAL.bare,
    farmland: look.farmland || SOIL_WASH_NEUTRAL.farmland,
  };
}

/** Teinte de pierre neutre : celle du calcaire, sur lequel tout a été réglé. */
export const STONE_TINT_NEUTRAL = Object.freeze([1, 1, 1]);

/**
 * Ce que la géologie fait à la pierre, toujours complet.
 *
 * Même figure que `soilWashFor`, et pour la même raison : la roche est peinte à
 * deux endroits — les matières minérales dans le shader de terrain, que les
 * parois reprennent, et les ouvrages balayés dans le mobilier — et deux lectures
 * indépendantes d'un tableau à trous divergeraient à la première géologie qui
 * n'en décrirait qu'une. Un causse blanc dont les murets resteraient gris se
 * lirait comme deux pays superposés.
 *
 * Fonction pure.
 *
 * @param {string|null} stone
 * @param {Object} [stones] Tranche `theme.stones`.
 * @returns {number[]} facteur par canal, en espace linéaire.
 */
export function stoneTintFor(stone, stones = null) {
  const tint = stone && stones ? stones[stone] : null;
  return Array.isArray(tint) && tint.length === 3 ? tint : STONE_TINT_NEUTRAL;
}
