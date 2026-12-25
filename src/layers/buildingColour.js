/*
 * buildingColour — la couleur de façade relevée par OpenStreetMap, que la
 * couche `building` porte dans `colour` : une couleur dite par le cartographe,
 * ou celle qu'OpenMapTiles donne au matériau. Une minorité de bâtiments en a
 * une ; les autres gardent la palette du pays.
 *
 * Elle se mêle à la palette au lieu de la remplacer (`theme.buildingColour`) :
 * un « yellow » de saisie est un nom, pas une mesure.
 *
 * Fonctions pures.
 */
import { srgb } from '../core/color.js';

/** Teinte qu'OpenMapTiles donne au matériau `glass` : elle dit un mur-rideau, pas un enduit bleu. */
const GLASS = '#5a81a0';

/** Les noms CSS relevés sur le bâti. */
const NAMED = {
  beige: '#f5f5dc', ivory: '#fffff0', white: '#ffffff', oldlace: '#fdf5e6', linen: '#faf0e6', cornsilk: '#fff8dc',
  lightyellow: '#ffffe0', yellow: '#ffff00', gold: '#ffd700', khaki: '#f0e68c', wheat: '#f5deb3', tan: '#d2b48c',
  burlywood: '#deb887', sandybrown: '#f4a460', peru: '#cd853f', orange: '#ffa500', darkorange: '#ff8c00',
  lightcoral: '#f08080', salmon: '#fa8072', pink: '#ffc0cb', red: '#ff0000', darkred: '#8b0000', firebrick: '#b22222',
  maroon: '#800000', brown: '#a52a2a', sienna: '#a0522d', saddlebrown: '#8b4513', chocolate: '#d2691e',
  lightgrey: '#d3d3d3', lightgray: '#d3d3d3', silver: '#c0c0c0', darkgrey: '#a9a9a9', darkgray: '#a9a9a9',
  grey: '#808080', gray: '#808080', dimgray: '#696969', black: '#000000', blue: '#0000ff', lightblue: '#add8e6',
  teal: '#008080', green: '#008000', lightgreen: '#90ee90', olive: '#808000',
};

const LINEAR = new Map();

function linearOf(raw, maxSaturation) {
  const text = String(raw).trim().toLowerCase();
  let hex = NAMED[text] ?? text;
  if (/^#[0-9a-f]{3}$/.test(hex)) hex = `#${[...hex.slice(1)].map((c) => c + c).join('')}`;
  if (!/^#[0-9a-f]{6}$/.test(hex)) return null;
  const color = srgb(hex);
  const high = Math.max(...color);
  const saturation = high > 0 ? (high - Math.min(...color)) / high : 0;
  const keep = saturation > maxSaturation ? maxSaturation / saturation : 1;
  return color.map((c) => high + (c - high) * keep);
}

/** Vrai si le matériau relevé est le verre. */
export function isGlassColour(colour) {
  return colour === GLASS;
}

/**
 * `wall` tiré vers la couleur relevée, ou `wall` lui-même quand elle manque,
 * ne se lit pas ou dit le verre.
 * @param {string|undefined} colour Champ `colour` de la tuile.
 * @param {number[]} wall Teinte linéaire de la palette.
 * @param {{share:number, maxSaturation:number}|undefined} rule `theme.buildingColour`.
 */
export function surveyedWall(colour, wall, rule) {
  if (!colour || !rule || isGlassColour(colour)) return wall;
  const key = `${colour}|${rule.maxSaturation}`;
  if (!LINEAR.has(key)) LINEAR.set(key, linearOf(colour, rule.maxSaturation));
  const told = LINEAR.get(key);
  return told ? wall.map((c, i) => c + (told[i] - c) * rule.share) : wall;
}
