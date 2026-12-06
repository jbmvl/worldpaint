/*
 * winter — la tranche d'hiver : neige au sol au-dessus d'une limite qui
 * festonne (`terrain.snow`, voir `terrain/snowCover.js`), herbe rase et
 * éteinte en dessous, champs en terre ou en levée. Résineux et persistants
 * gardent leur vert : c'est sur la neige qu'ils se lisent.
 *
 * Les feuillus gardent leur masse, aux teintes passées de la fin d'automne :
 * beige rosé, roux éteint, taupe, jamais l'or ni l'orangé du plein automne.
 * C'est la masse qui porte la neige (`installFoliageSnow`). Un feuillu sur
 * `bareShare` est nu (`bareTwin` : sa ramure, `models/bareCrown.js`, est une
 * variante ajoutée en fin de liste). `turns` gagne le couvert vu de loin et
 * la litière.
 *
 * Ce n'est qu'une surcharge de `defaultTheme` passée à `resolveTheme` ; aucune
 * couche ne sait quelle saison il fait.
 */

import { defaultTheme } from './default.js';

/**
 * Teinte de fin d'automne par indice de `TREE_VARIANTS` (mêmes essences que
 * `autumn.js`) : multiplie `volume.leaf` vers des tons passés et désaturés.
 */
const LATE_HUES = {
  0: { r: 1.2, g: 0.66, b: 0.6 }, // chêne : roux éteint, gardé sec
  1: { r: 1.25, g: 0.62, b: 0.55 }, // hêtre : cuivre passé
  2: { r: 1.1, g: 0.72, b: 0.92 }, // frêne : beige gris
  4: { r: 1.16, g: 0.72, b: 0.69 }, // peuplier : ocre éteint
  7: { r: 0.95, g: 0.56, b: 1.0 }, // taupe mauve
  8: { r: 1.05, g: 0.56, b: 0.85 }, // cornouiller : rose passé
  10: { r: 0.95, g: 0.6, b: 0.9 },
  16: { r: 1.05, g: 0.65, b: 0.85 }, // pommier
  20: { r: 1.25, g: 0.62, b: 0.55 }, // hêtre
  21: { r: 1.0, g: 0.58, b: 1.05 }, // bouleau : mauve des rameaux
  24: { r: 1.1, g: 0.7, b: 0.75 }, // mélèze : aiguilles passées
  26: { r: 1.15, g: 0.72, b: 0.7 }, // charme : beige, gardé sec
  33: { r: 1.2, g: 0.66, b: 0.6 }, // amandier
  34: { r: 1.2, g: 0.66, b: 0.6 }, // châtaignier
  41: { r: 1.1, g: 0.7, b: 0.75 }, // robinier : brun passé
};
/** Essences dont un arbre sur `bareShare` est nu : chêne, frêne, peuplier, pommier, bouleau. */
const BARE_SOURCES = [0, 2, 4, 16, 21, 33, 34];

const summer = defaultTheme.trees.variants;
const twins = BARE_SOURCES.map((i) => ({ ...summer[i], bare: true, turns: true }));
const trees = {
  ...defaultTheme.trees,
  variants: [
    ...summer.map((v, i) => (!LATE_HUES[i] ? v : {
      ...v, hue: LATE_HUES[i], turns: true,
      ...(BARE_SOURCES.includes(i) ? { bareTwin: summer.length + BARE_SOURCES.indexOf(i) } : {}),
    })),
    ...twins,
  ],
  bareShare: 0.08,
};

const surfaces = {
  ...defaultTheme.surfaces,
  grass: { ...defaultTheme.surfaces.grass, albedo: [0.07, 0.09, 0.03] },
  wood: {
    ...defaultTheme.surfaces.wood,
    turned: [0.075, 0.055, 0.035],
    canopy: { ...defaultTheme.surfaces.wood.canopy, turned: [0.1, 0.085, 0.075] },
  },
};

// Plus rien sur pied : blé et colza ne font que des levées au ras du sol.
const { wheat: _wheat, rapeseed: _rapeseed, maize: _maize, sunflower: _sunflower, ...standing } = defaultTheme.crops;

const PLOUGHED = [0.2, 0.11, 0.055];

const terrain = {
  ...defaultTheme.terrain,
  cropAlbedo: {
    ...defaultTheme.terrain.cropAlbedo,
    plough: PLOUGHED,
    wheat: [0.09, 0.12, 0.035],
    wheatStubble: PLOUGHED,
    maize: PLOUGHED,
    sunflower: PLOUGHED,
    rapeseed: [0.06, 0.11, 0.03],
    vineyard: [0.14, 0.1, 0.06],
    orchard: [0.11, 0.1, 0.05],
  },
  /**
   * Plaine en herbe, neige dès 600 m, pleine à 750 m, sans feston : la
   * limite suit la courbe de niveau. Albédo un peu sous le blanc : le ton du
   * rendu monte au-dessus de 1 en plein soleil.
   */
  snow: { lineM: 675, fadeM: 75, noise: 0, steep: [0.35, 0.55], strength: 1, albedo: [0.62, 0.65, 0.7], depthM: 0.6, pathShare: 0.8,
    banks: { minShare: 0.5, fadeShare: 0.25, height: [0.5, 0.9], width: [1, 1.5], taperM: 4 } },
  ice: { albedo: [0.36, 0.43, 0.5], sheen: 0.18, snowDust: 0.55 },
};

/** Un peu sous le blanc, comme le sol ; les pans à plus d'un demi-flanc (flèches) restent sombres. */
const roofs = { ...defaultTheme.roofs, snow: { albedo: [0.6, 0.63, 0.68], steep: [0.45, 0.7] } };

/**
 * Haies et rangs de vigne au même régime que les feuillus : facteurs posés sur
 * leur vert d'été, vers le beige rosé, l'ocre éteint, le taupe mauve, avec une
 * part de persistant éteint dans les haies. Le bleu relevé désature ; jamais
 * l'or ni le rouge du plein automne.
 */
const HEDGE_TINTS = [
  [[1.55, 0.68, 1.4], 0.3],
  [[1.7, 0.82, 1.3], 0.25],
  [[1.4, 0.64, 1.8], 0.25],
  [[0.85, 0.9, 0.95], 0.2],
];
const VINE_TINTS = [
  [[1.5, 0.8, 3.0], 0.4],
  [[1.3, 0.66, 2.6], 0.35],
  [[1.1, 0.6, 3.2], 0.25],
];

/**
 * Marché de Noël (`layers/furniture/christmasMarket.js`) : places piétonnes de
 * plus de `minAreaM2` entourées d'au moins `minBuildings` bâtiments dans
 * `buildingReachM` de leur bord ; `maxMarkets` au plus par fenêtre, les plus proches
 * d'abord ; `aisleM` entre les deux rangées ; `centreClearM` laissé libre au
 * milieu ; U sur les places de plus de `uMinAreaM2`, pour une place sur `uShare`.
 *
 * Bonhomme de neige : part des maisons et des places qui en portent un. Sapin sur les places, étoile sur un lampadaire sur trois.
 */
const furniture = {
  ...defaultTheme.furniture,
  hedgeTints: HEDGE_TINTS,
  vineTints: VINE_TINTS,
  snowmen: { perHouse: 0.25, perPlot: 0.5 },
  christmas: { lampEvery: 3, plotKinds: ['piazza', 'placette'] },
  christmasMarket: {
    minAreaM2: 1200,
    minBuildings: 16,
    buildingReachM: 90,
    maxMarkets: 3,
    aisleM: 5,
    centreClearM: 4,
    maxPerRow: 7,
    uMinAreaM2: 2600,
    uShare: 0.4,
  },
};

export const winterTheme = { trees, surfaces, crops: standing, terrain, roofs, furniture };
