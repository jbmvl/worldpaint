/*
 * winterProps — les formes de la saison froide : bonhomme de neige, sapin de
 * Noël décoré, étoile de lampadaire.
 *
 * Les ampoules du sapin et les étoiles existent deux fois, aux mêmes sommets :
 * éteintes dans la forme du catalogue, allumées dans la surcouche de nuit
 * (`LAMP_GLASS` de `furnitureKit`). Les deux passent par les mêmes fonctions
 * (`christmasTreeLights`, `starCross`) pour que le verre allumé recouvre
 * exactement la pièce éteinte. Aucune condition de placement ici.
 */
import { Kit } from './kit.js';
import { defaultTheme } from '../themes/default.js';

const DEFAULT_COLORS = defaultTheme.furniture.colors;

/** Boule à facettes d'axe Y : deux pôles et trois bandes. `shade` colore la bande basse. */
function ball(k, { x = 0, y = 0, z = 0, radius, sides = 8, color, shade = color }) {
  const lats = [-0.62, 0.05, 0.62];
  const rings = lats.map((phi) =>
    Array.from({ length: sides }, (_, i) => {
      const a = -(i / sides) * Math.PI * 2;
      return [x + Math.cos(a) * Math.cos(phi) * radius, y + Math.sin(phi) * radius, z + Math.sin(a) * Math.cos(phi) * radius];
    })
  );
  const bottom = [x, y - radius, z];
  const top = [x, y + radius, z];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    k.tri(bottom, rings[0][j], rings[0][i], shade);
    k.quad(rings[0][i], rings[0][j], rings[1][j], rings[1][i], shade);
    k.quad(rings[1][i], rings[1][j], rings[2][j], rings[2][i], color);
    k.tri(rings[2][i], rings[2][j], top, color);
  }
}

/** Sommets `[x, y]` d'une étoile à cinq branches, pointe en haut, sens direct. */
function starPoints(outer, inner) {
  return Array.from({ length: 10 }, (_, i) => {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? inner : outer;
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** Étoile à deux faces, doublée d'une seconde croisée à angle droit : lisible de tout côté. */
function starCross(k, { outer, inner = outer * 0.45, thickness = 0.04, color, ...t }) {
  const points = starPoints(outer, inner);
  k.panel({ points, color, back: color, thickness, ...t });
  k.panel({ points, color, back: color, thickness, ...t, yaw: (t.yaw || 0) + Math.PI / 2 });
}

/** Bonhomme de neige : trois boules, chapeau, écharpe, carotte, charbon et bras-branches. ~1,6 m. */
export function snowman(C = DEFAULT_COLORS) {
  const k = new Kit(C);
  ball(k, { y: 0.32, radius: 0.34, sides: 9, color: C.snowmanSnow, shade: C.snowmanShade });
  ball(k, { y: 0.78, radius: 0.25, sides: 8, color: C.snowmanSnow, shade: C.snowmanShade });
  ball(k, { y: 1.15, radius: 0.18, sides: 8, color: C.snowmanSnow, shade: C.snowmanShade });
  k.cylinder({ radiusBottom: 0.19, radiusTop: 0.19, height: 0.06, y: 0.99, radial: 8, color: C.snowmanScarf });
  k.box({ width: 0.07, height: 0.2, depth: 0.05, x: 0.1, y: 0.82, z: 0.17, color: C.snowmanScarf });
  k.cylinder({ radiusBottom: 0.035, radiusTop: 0, height: 0.2, radial: 5, x: 0, y: 1.14, z: 0.15, tilt: Math.PI / 2, color: C.snowmanNose });
  for (const side of [-1, 1]) k.box({ width: 0.035, height: 0.035, depth: 0.03, x: side * 0.07, y: 1.21, z: 0.155, color: C.black });
  for (let i = 0; i < 3; i++) k.box({ width: 0.04, height: 0.04, depth: 0.03, y: 0.62 + i * 0.13, z: 0.245 - i * 0.012, color: C.black });
  k.cylinder({ radiusBottom: 0.22, radiusTop: 0.22, height: 0.03, y: 1.29, radial: 8, color: C.snowmanHat });
  k.cylinder({ radiusBottom: 0.125, radiusTop: 0.115, height: 0.23, y: 1.32, radial: 8, color: C.snowmanHat });
  k.cylinder({ radiusBottom: 0.128, radiusTop: 0.128, height: 0.05, y: 1.33, radial: 8, color: C.snowmanScarf });
  for (const side of [-1, 1]) {
    k.box({ width: 0.03, height: 0.5, depth: 0.03, x: side * 0.2, y: 0.8, roll: -side * 1.1, color: C.snowmanTwig });
    k.box({ width: 0.02, height: 0.15, depth: 0.02, x: side * 0.56, y: 1.0, roll: -side * 0.3, color: C.snowmanTwig });
  }
  return k;
}

/** Étages du sapin, du bas vers le haut : pied, sommet et rayon de la base de chaque cône. */
const TREE_TIERS = [
  { y0: 0.5, y1: 2.6, r: 1.55 },
  { y0: 1.9, y1: 4.0, r: 1.2 },
  { y0: 3.3, y1: 5.0, r: 0.8 },
];
const TREE_STAR_Y = 5.25;

/** Rayon de l'enveloppe du sapin à la hauteur `y`. */
function treeRadiusAt(y) {
  let r = 0;
  for (const t of TREE_TIERS) {
    if (y >= t.y0 && y <= t.y1) r = Math.max(r, t.r * (1 - (y - t.y0) / (t.y1 - t.y0)));
  }
  return r;
}

/** Guirlande en spirale et étoile de cime : la part du sapin qui s'allume la nuit ; `color` est la teinte éteinte ou allumée. */
export function christmasTreeLights(k, color) {
  const bulbs = 30;
  for (let i = 0; i < bulbs; i++) {
    const t = i / (bulbs - 1);
    const y = 0.85 + t * 3.95;
    const a = t * Math.PI * 2 * 5;
    const r = treeRadiusAt(y) + 0.04;
    k.box({ width: 0.11, height: 0.11, depth: 0.11, x: Math.cos(a) * r, y: y - 0.05, z: Math.sin(a) * r, yaw: a, color });
  }
  starCross(k, { outer: 0.34, y: TREE_STAR_Y, color });
}

/** Sapin de Noël : trois cônes de résineux, boules colorées, guirlande et étoile éteintes. ~5,5 m. */
export function christmasTree(C = DEFAULT_COLORS) {
  const k = new Kit(C);
  k.cylinder({ radiusBottom: 0.2, radiusTop: 0.15, height: 0.8, radial: 6, color: C.wood });
  TREE_TIERS.forEach((t, i) => {
    k.cylinder({ radiusBottom: t.r, radiusTop: 0, height: t.y1 - t.y0, y: t.y0, radial: 8, color: i % 2 ? C.christmasGreen : C.christmasGreenDark });
  });
  const baubles = [C.christmasBaubleRed, C.christmasBaubleGold, C.christmasBaubleBlue];
  const count = 18;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y = 0.8 + t * 3.7;
    const a = t * Math.PI * 2 * 3.5 + 1;
    const r = treeRadiusAt(y) + 0.02;
    ball(k, { x: Math.cos(a) * r, y, z: Math.sin(a) * r, radius: 0.11, sides: 6, color: baubles[i % 3] });
  }
  christmasTreeLights(k, C.christmasBulbOff);
  return k;
}

/** Hauteur de l'étoile de lampadaire sur le mât, et son écart au mât, en mètres. */
const ORNAMENT = { y: 2.9, reach: 0.5, outer: 0.32 };

/** L'étoile d'un lampadaire, seule : la pièce que la nuit allume. */
export function lampOrnamentLights(k, color) {
  starCross(k, { outer: ORNAMENT.outer, y: ORNAMENT.y, z: ORNAMENT.reach, color });
}

/** Étoile fixée au mât par une potence ; l'avant de l'objet (+Z) est le côté de la chaussée. */
export function lampOrnament(C = DEFAULT_COLORS) {
  const k = new Kit(C);
  k.box({ width: 0.04, height: 0.04, depth: ORNAMENT.reach, y: ORNAMENT.y - 0.02, z: ORNAMENT.reach / 2, color: C.steel });
  starCross(k, { outer: ORNAMENT.outer, y: ORNAMENT.y, z: ORNAMENT.reach, color: C.christmasStar });
  return k;
}
