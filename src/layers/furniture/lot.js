/**
 * Un lot de mobilier : tout ce qu'une composition a décidé de poser, avant
 * qu'aucune maille n'existe. Le mobilier d'une dalle est composé un peu plus
 * large qu'elle ; `keepWithin` n'en garde que ce qui lui appartient, et
 * `mergeLots` rassemble les lots posés pour les instances, qui sont uniques.
 *
 * Un lot n'est que données : ni matériau, ni maille, ni fonction.
 */
import { VergeStrips } from '../vergeStrips.js';

/** Listes d'objets posés en `{x, z}`. */
const POINT_LISTS = ['lampHeads', 'lighthouses', 'ghosts', 'signals', 'turbines', 'labelQuads', 'trees', 'orchardTrees', 'fauna'];
const LISTS = [...POINT_LISTS, 'roosts', 'wireSpans', 'tractors'];

export function emptyLot() {
  const lot = { placements: new Map(), verges: new VergeStrips(), counts: {} };
  for (const name of LISTS) lot[name] = [];
  return lot;
}

/** Ne garde du lot que ce dont `holds(x, z)` est vrai. Modifie le lot. */
export function keepWithin(lot, holds) {
  const at = (p) => holds(p.x, p.z);
  const middle = (ax, az, bx, bz) => holds((ax + bx) / 2, (az + bz) / 2);
  for (const [item, list] of lot.placements) lot.placements.set(item, list.filter(at));
  for (const name of POINT_LISTS) lot[name] = lot[name].filter(at);
  lot.roosts = lot.roosts.filter(at);
  lot.wireSpans = lot.wireSpans.filter((w) => middle(w.ax, w.az, w.bx, w.bz));
  lot.tractors = lot.tractors.filter((t) => middle(t.a.x, t.a.z, t.b.x, t.b.z));
  const verges = new VergeStrips();
  for (const s of lot.verges.strips) {
    if (middle(s.ax, s.az, s.ax + s.tx * s.length, s.az + s.tz * s.length)) verges.insert(s);
  }
  lot.verges = verges;
  return lot;
}

/** Réunit des lots en un seul, sans toucher aux lots. */
export function mergeLots(lots) {
  const out = emptyLot();
  for (const lot of lots) {
    for (const [item, list] of lot.placements) {
      const all = out.placements.get(item);
      if (all) for (const p of list) all.push(p);
      else out.placements.set(item, list.slice());
    }
    for (const name of LISTS) for (const p of lot[name]) out[name].push(p);
    for (const s of lot.verges.strips) out.verges.insert(s);
    for (const [name, count] of Object.entries(lot.counts)) {
      if (Number.isFinite(count)) out.counts[name] = (out.counts[name] ?? 0) + count;
    }
  }
  return out;
}
