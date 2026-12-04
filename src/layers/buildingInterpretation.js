/*
 * Les tuiles de bâti peuvent conserver l’emprise d’une muraille sans son tag.
 * On ne déduit un mur que d’une bande longue et étroite, droite ou sinueuse :
 * un bâtiment compact ou une simple maison mitoyenne reste du bâti ordinaire.
 * La largeur moyenne 2A/P reste lisible lorsque le contour tourne.
 */
import { ringArea, orientedBox } from './roofGeometry.js';
import { pointInRing } from './furniturePlacement.js';

/** Emprise au-dessous de laquelle un bâti voisin d'un arrêt est son abri, en mètres carrés. */
export const TRANSIT_SHELTER_MAX_AREA_M2 = 15;
/** Distance d'un arrêt en deçà de laquelle une petite emprise est son abri, en mètres. */
export const TRANSIT_SHELTER_REACH_M = 25;

/** Emprise au-dessous de laquelle un bâti isolé n'est pas construit, en mètres carrés. */
export const TINY_FOOTPRINT_MAX_AREA_M2 = 20;
/** Écart en deçà duquel deux emprises se touchent, en mètres. */
export const TINY_FOOTPRINT_TOUCH_M = 1;
/** Hauteur relevée au-delà de laquelle une petite emprise reste une tour, en mètres. */
export const TINY_FOOTPRINT_MAX_HEIGHT_M = 8;

function nearRing(ring, p, margin) {
  return pointInRing(ring, p.x, p.z) || ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz) <= margin;
  });
}

/**
 * Les emprises minuscules et isolées : transformateurs, cabanons, édicules, que
 * les tuiles servent comme du bâti. Une petite emprise accolée à une autre est
 * une annexe ou un morceau de bâtisse coupée, et reste. Pure.
 *
 * @param {Array<{footprint:Array<{x:number,z:number}>|null, properties:Object, area:number,
 *   minX:number, maxX:number, minZ:number, maxZ:number}>} candidates
 * @returns {Generator<void, Set<Object>>}
 */
export function* isolatedTinyFootprintsSteps(candidates, cellM = 25) {
  const tiny = new Set();
  const cells = new Map();
  const cellsOf = (c, margin, visit) => {
    for (let i = Math.floor((c.minX - margin) / cellM); i <= Math.floor((c.maxX + margin) / cellM); i++) {
      for (let j = Math.floor((c.minZ - margin) / cellM); j <= Math.floor((c.maxZ + margin) / cellM); j++) visit(`${i},${j}`);
    }
  };
  for (const c of candidates) {
    if (!c.footprint || c.properties.synthetic || !(c.area > 0) || c.area >= TINY_FOOTPRINT_MAX_AREA_M2) continue;
    if (c.properties.render_height > TINY_FOOTPRINT_MAX_HEIGHT_M) continue;
    tiny.add(c);
    cellsOf(c, 0, (key) => {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(c);
    });
  }
  const margin = TINY_FOOTPRINT_TOUCH_M;
  const attached = new Set();
  let visited = 0;
  for (const other of candidates) {
    if (++visited % 256 === 0) yield;
    if (!other.footprint) continue;
    cellsOf(other, margin, (key) => {
      for (const c of cells.get(key) ?? []) {
        if (c === other || attached.has(c)) continue;
        if (other.minX > c.maxX + margin || other.maxX < c.minX - margin) continue;
        if (other.minZ > c.maxZ + margin || other.maxZ < c.minZ - margin) continue;
        if (c.footprint.some((p) => nearRing(other.footprint, p, margin)) ||
          other.footprint.some((p) => nearRing(c.footprint, p, margin))) attached.add(c);
      }
    });
  }
  for (const c of attached) tiny.delete(c);
  return tiny;
}

/** Vrai pour un point `poi` qui est un arrêt de bus ou de tramway. */
export function isTransitStop(properties) {
  const { class: klass, subclass } = properties ?? {};
  return klass === 'bus' || subclass === 'bus_stop' || subclass === 'bus_station' || subclass === 'tram_stop';
}

/**
 * Vrai pour l'emprise d'un abri d'arrêt. Les tuiles de bâti ne portent pas le
 * type de la construction : un abri s'y reconnaît à sa taille et à l'arrêt
 * qu'il borde. Le mobilier pose le sien (`furniture/pointsOfInterest`) ;
 * extrudé, celui-ci deviendrait une maison de cinq mètres sur le trottoir.
 *
 * @param {{x:number, z:number, area:number}} candidate Centre et aire de l'emprise.
 * @param {Array<{x:number, z:number}>} stops Arrêts relevés.
 */
export function isTransitShelter(candidate, stops) {
  if (!(candidate.area > 0) || candidate.area > TRANSIT_SHELTER_MAX_AREA_M2) return false;
  return stops.some((stop) => Math.hypot(stop.x - candidate.x, stop.z - candidate.z) <= TRANSIT_SHELTER_REACH_M);
}

export function isWallFootprint(footprint, box = orientedBox(footprint)) {
  if (!box || !footprint?.length) return false;
  const perimeter = footprint.reduce((sum, p, i) => {
    const q = footprint[(i + 1) % footprint.length];
    return sum + Math.hypot(q.x - p.x, q.z - p.z);
  }, 0);
  if (perimeter <= 0) return false;
  const width = 2 * ringArea(footprint) / perimeter;
  if (width <= 0.1) return false;
  const straight = box.short * 2 <= 2.5 && box.long * 2 >= 25;
  const winding = width <= 2.5 && perimeter / 2 >= 40 && box.fill < 0.5
    || width <= 3.2 && perimeter / 2 >= 80 && box.fill < 0.3;
  return straight || winding;
}

/** Épaisseur intérieure d’un pan : le premier bord opposé, pas la boîte du château entier. */
export function facadeThickness(footprint, a, b, share = 0.5) {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-6) return Infinity;
  const p = { x:a.x + (b.x-a.x)*share, z:a.z + (b.z-a.z)*share };
  let dx = -(b.z-a.z)/length, dz = (b.x-a.x)/length;
  if (!pointInRing(footprint,p.x+dx*0.05,p.z+dz*0.05)) { dx=-dx;dz=-dz; }
  let nearest = Infinity;
  for (let i=0;i<footprint.length;i++) {
    const q=footprint[i], r=footprint[(i+1)%footprint.length];
    const ex=r.x-q.x, ez=r.z-q.z;
    const cross=dx*ez-dz*ex;
    if(Math.abs(cross)<1e-9)continue;
    const ox=q.x-p.x, oz=q.z-p.z;
    const t=(ox*ez-oz*ex)/cross, u=(ox*dz-oz*dx)/cross;
    if(t>0.05&&u>=-1e-6&&u<=1+1e-6)nearest=Math.min(nearest,t);
  }
  return nearest;
}

/** Emprise au-dessous de laquelle, dans un pays à raccards, un bâti est un grenier sur pilotis, en mètres carrés. */
export const RACCARD_MAX_AREA_M2 = 40;
/** Part des petites emprises du bourg qui sont des raccards : le reste est remise ou garage. */
export const RACCARD_VILLAGE_SHARE = 1 / 3;
/** Emprise d'une grange hors du bourg, en mètres carrés : en deçà un abri, au-delà une exploitation. */
export const GRANGE_AREA_M2 = Object.freeze([20, 320]);

/**
 * Dépendance de montagne que devient un bâti sans fonction connue, d'après le
 * pays (`region.barns`) et l'emprise seule : la couche `building` ne dit pas
 * qu'un bâtiment est une grange. Le raccard est un petit volume compact, au
 * pré et, pour une part (`draw`), au village ; la grange, un volume moyen hors
 * du bourg.
 *
 * @param {{area:number, fill:number, builtUp:boolean, draw?:number}} candidate Aire, remplissage du rectangle orienté,
 *        dans le bourg, tirage du lieu dans [0, 1[.
 * @param {Object|null} region
 * @returns {'grange'|'raccard'|null}
 */
export function barnFor({ area, fill, builtUp, draw = 0 }, region) {
  const word = region?.barns;
  if (!word) return null;
  if (word === 'raccard' && area <= RACCARD_MAX_AREA_M2 && fill >= 0.75 && (!builtUp || draw < RACCARD_VILLAGE_SHARE)) {
    return 'raccard';
  }
  if (!builtUp && area >= GRANGE_AREA_M2[0] && area <= GRANGE_AREA_M2[1]) return 'grange';
  return null;
}

/** Longueur au-delà de laquelle une voie couverte n'est plus un passage sous un bâtiment, en mètres. */
const PASSAGE_MAX_M = 40;

/**
 * Milieu d'une voie couverte assez courte pour passer sous un bâtiment, `null`
 * sinon : l'emprise qui le contient est traversée par la rue. Pur.
 *
 * @param {Array<{x:number,z:number}>} points Tracé, en mètres locaux.
 */
export function passageMiddle(points) {
  const run = (i) => Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  let length = 0;
  for (let i = 1; i < points.length; i++) length += run(i);
  if (!(length > 0) || length > PASSAGE_MAX_M) return null;
  let left = length / 2;
  let i = 1;
  while (left > run(i)) left -= run(i++);
  const a = points[i - 1];
  const b = points[i];
  const t = left / (run(i) || 1);
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}
