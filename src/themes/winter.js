/*
 * winter — la tranche d'hiver : neige au sol au-dessus d'une limite qui
 * festonne (`terrain.snow`, voir `terrain/snowCover.js`), herbe rase et
 * éteinte en dessous, feuillus défeuillés, champs en terre ou en levée.
 * Résineux et persistants gardent leur vert : c'est sur la neige qu'ils
 * se lisent.
 *
 * Les arbres feuillus n'ont plus de feuilles (`bare` : `treeKit` dessine
 * leur ramure au lieu des lobes) ; `turns` leur reste, il gagne aussi le
 * couvert vu de loin et la litière. Les buissons feuillus bas gardent leur
 * houppe, qui prend la teinte gris-brun d'un lacis de rameaux serrés.
 *
 * Ce n'est qu'une surcharge de `defaultTheme` passée à `resolveTheme` ; aucune
 * couche ne sait quelle saison il fait.
 */

import { defaultTheme } from './default.js';

/** Rameaux nus : multiplie `volume.leaf` vers un gris-brun violacé. */
const BARE = { r: 0.62, g: 0.42, b: 0.68 };
/** Mêmes indices que les essences qui virent en automne (`autumn.js`). */
const DECIDUOUS = [0, 1, 2, 4, 7, 8, 10, 16, 20, 21, 24, 26];
/** Buissons (`bushy`, `lowShrub`) : bas et denses, un volume teinté les rend mieux qu'un squelette. */
const SHRUBS = [7, 8, 10];

const trees = {
  ...defaultTheme.trees,
  variants: defaultTheme.trees.variants.map((v, i) => (!DECIDUOUS.includes(i) ? v : SHRUBS.includes(i) ? { ...v, hue: BARE, turns: true } : { ...v, bare: true, turns: true })),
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
   * Plaine en herbe, neige à partir de la moyenne montagne. Albédo un peu
   * sous le blanc : le ton du rendu monte au-dessus de 1 en plein soleil.
   */
  snow: { lineM: 900, fadeM: 180, steep: [0.35, 0.55], strength: 1, albedo: [0.62, 0.65, 0.7], depthM: 0.6, pathShare: 0.8,
    banks: { minShare: 0.5, fadeShare: 0.25, height: [0.5, 0.9], width: [1, 1.5], taperM: 4 } },
  ice: { albedo: [0.36, 0.43, 0.5], sheen: 0.18, snowDust: 0.55 },
};

/** Un peu sous le blanc, comme le sol ; les pans à plus d'un demi-flanc (flèches) restent sombres. */
const roofs = { ...defaultTheme.roofs, snow: { albedo: [0.6, 0.63, 0.68], steep: [0.45, 0.7] } };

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
