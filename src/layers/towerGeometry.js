/*
 * towerGeometry — les proportions d'un clocher ou d'un minaret, et ses
 * couronnements. Partagé par le bâti proche et la silhouette lointaine : la
 * tour garde sa taille quand l'un relaie l'autre.
 */
import { Kit } from '../models/kit.js';

/**
 * Proportions d'un clocher ou d'un minaret, en part du rectangle englobant du
 * bâtiment. Attention : `orientedBox` publie des **demi**-côtés, donc `short`
 * vaut la moitié de la largeur et `long` la moitié de la longueur.
 *
 * Ce sont des proportions et non des cotes parce qu'une cote fixe ne peut pas
 * être juste deux fois : la même tour est un mât sur une chapelle de campagne
 * et une allumette sur une collégiale.
 */
export const TOWER_SIDE_SHARE = 0.7;
export const TOWER_SIDE_MIN_M = 2.4;
export const TOWER_SIDE_MAX_M = 9;
export const TOWER_RISE_SHARE = 0.9;
export const TOWER_RISE_MIN_M = 6;
export const TOWER_RISE_MAX_M = 20;
/** Fût au moins quatre fois plus haut que large : en deçà, la tour se lit comme un donjon. */
export const TOWER_SLENDERNESS = 4;

/**
 * Coupole sur le clocher : à la place du toit bas, le fût porte une corniche,
 * un tambour rond, une calotte arrondie (`DOME_RINGS` anneaux) et un lanternon.
 * La coupole repose sur la tour, jamais sur le toit de la nef. Pure ; écrit
 * dans `kit`.
 */
export function appendDomeTop(kit, dome, side, height, yaw) {
  const radius = side * 0.4;
  const cornice = side * 0.12;
  kit.box({ width: side + cornice * 2, height: side * 0.12, depth: side + cornice * 2, y: height, color: dome.drum, yaw });
  const drum = height + side * 0.12;
  const drumHeight = radius * 0.6;
  kit.cylinder({ radiusBottom: radius, radiusTop: radius, height: drumHeight, radial: 16, y: drum, color: dome.drum });
  kit.cylinder({ radiusBottom: radius * 1.1, radiusTop: radius * 1.1, height: radius * 0.1, radial: 16, y: drum + drumHeight, color: dome.drum });
  const spring = drum + drumHeight + radius * 0.1;
  const rise = radius * 0.9;
  const span = radius * 1.04;
  for (let i = 0; i < DOME_RINGS; i++) {
    const a0 = (i / DOME_RINGS) * (Math.PI / 2);
    const a1 = ((i + 1) / DOME_RINGS) * (Math.PI / 2);
    kit.cylinder({
      radiusBottom: Math.cos(a0) * span,
      radiusTop: i === DOME_RINGS - 1 ? 0 : Math.cos(a1) * span,
      height: (Math.sin(a1) - Math.sin(a0)) * rise,
      radial: 16,
      y: spring + Math.sin(a0) * rise,
      cap: false,
      color: dome.color,
    });
  }
  // Lanternon : il fait lire la coupole d'église plutôt que celle d'une mosquée.
  const lantern = spring + rise - 0.1;
  kit.cylinder({ radiusBottom: radius * 0.2, radiusTop: radius * 0.2, height: radius * 0.4, radial: 8, y: lantern, color: dome.drum });
  kit.cylinder({ radiusBottom: radius * 0.27, radiusTop: 0, height: radius * 0.25, radial: 8, y: lantern + radius * 0.4, cap: false, color: dome.color });
}

/**
 * Haut d'un campanile, ajouté au fût de `side` × `height` : une corniche qui
 * déborde, puis un toit en pavillon bas. Le campanile se lit à sa corniche et à
 * son toit plat, là où la flèche se lit à sa pointe. Pure ; écrit dans `kit`.
 */
export function appendCampanileTop(kit, side, height, yaw, tower, x = 0, z = 0) {
  const cornice = side * 0.12;
  kit.box({ width: side + cornice * 2, height: side * 0.12, depth: side + cornice * 2, x, y: height, z, color: tower.wall, yaw });
  const eaves = height + side * 0.12;
  const half = side / 2 + cornice;
  const rim = [[-half, -half], [half, -half], [half, half], [-half, half]].map(([a, b]) => Kit.transform([a, eaves, b], { yaw, x, z }));
  const tip = [x, eaves + side * 0.38, z];
  for (let i = 0; i < rim.length; i++) kit.tri(rim[(i + 1) % rim.length], rim[i], tip, tower.roof);
}

/**
 * Profil du bulbe, en côtés de tour au-dessus de la corniche : [cote, rayon,
 * partie]. Le col et la lanterne en font un bulbe ; sans eux, une coupole.
 */
const BULB_PROFILE = [
  [0, 0.38, 'roof'], [0.12, 0.5, 'roof'], [0.28, 0.55, 'roof'], [0.44, 0.48, 'roof'], [0.6, 0.26, 'roof'],
  [0.7, 0.12, 'wall'], [0.95, 0.12, 'roof'], [1.05, 0.18, 'roof'], [1.15, 0.1, 'roof'], [1.25, 0.03, 'roof'],
  [1.6, 0, null],
];

/**
 * Haut d'un clocher à bulbe : corniche, bulbe renflé, col, lanterne, petit
 * bulbe et pointe. Pure ; écrit dans `kit`.
 */
export function appendBulbTop(kit, side, height, yaw, tower) {
  const cornice = side * 0.12;
  kit.box({ width: side + cornice * 2, height: cornice, depth: side + cornice * 2, y: height, color: tower.wall, yaw });
  const foot = height + cornice;
  for (let i = 0; i < BULB_PROFILE.length - 1; i++) {
    const [y0, r0, part] = BULB_PROFILE[i];
    const [y1, r1] = BULB_PROFILE[i + 1];
    kit.cylinder({
      radiusBottom: r0 * side, radiusTop: r1 * side, height: (y1 - y0) * side, radial: 12,
      y: foot + y0 * side, cap: false, color: part === 'wall' ? tower.wall : tower.roof,
    });
  }
}

/**
 * Côté de la tour, jamais plus large que le bâtiment qui la porte, ni que
 * `shaft` (hauteur du fût, si connue) ne le permet. Pure.
 */
export function towerSide(box, shaft = Infinity) {
  const side = Math.min(Math.max(box.short * TOWER_SIDE_SHARE, TOWER_SIDE_MIN_M), TOWER_SIDE_MAX_M);
  return Math.min(side, box.short * 1.8, Math.max(TOWER_SIDE_MIN_M, shaft / TOWER_SLENDERNESS));
}

/** Ce que la tour dépasse le faîtage, en mètres. Pure. */
export function towerRise(box) {
  return Math.min(Math.max(box.long * TOWER_RISE_SHARE, TOWER_RISE_MIN_M), TOWER_RISE_MAX_M);
}

/**
 * Pied de la tour : vers un bout du grand axe, reculé d'assez pour que la tour
 * reste **dans** l'empreinte. Une tour qui déborde au bout de la nef est
 * exactement l'objet posé à côté que cette couche cherche à éviter.
 *
 * Fonction pure.
 */
export function towerFoot(box, side) {
  const reach = Math.max(0, box.long - side * 0.75);
  return { x: box.cx + Math.cos(box.angle) * reach, z: box.cz + Math.sin(box.angle) * reach };
}

/** Anneaux de la calotte d'une coupole de clocher. */
const DOME_RINGS = 5;
