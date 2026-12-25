/*
 * Mémoire des abscisses routières dans un repère de génération. Une extension
 * de la fenêtre vectorielle ne redéfinit ni l'origine ni le sens d'une route
 * déjà vue. La mémoire est indépendante des maillages jetables du rendu.
 *
 * Une route vue pour la première fois tire son origine et son sens du sol, pas
 * de l'ordre des tuiles : le carrefour de plus petit hachage mondial (à défaut,
 * le sommet), parcouru vers l'est. Deux départs qui chargent la même route
 * entière la mesurent donc pareil ; une route plus longue que la fenêtre peut
 * garder deux origines selon le bout par lequel on l'a prise.
 */
import { positionSeed } from '../core/groundSeed.js';
import { RoadGrid } from './roadGrid.js';

const reverseChain = (chain) => {
  for (const name of ['points', 'anchors', 'works', 'levels', 'oneway']) chain[name]?.reverse();
  if (chain.oneway) chain.oneway = chain.oneway.map(v => -v);
};

/** Sommet d'origine d'une route jamais vue. */
function firstOrigin(frame, chain) {
  const anchored = chain.anchors?.some(Boolean) ?? false;
  let best = 0;
  let lowest = Infinity;
  for (let i = 0; i < chain.points.length; i++) {
    if (anchored && !chain.anchors[i]) continue;
    const seed = positionSeed(frame, chain.points[i].x, chain.points[i].z);
    if (seed < lowest) { lowest = seed; best = i; }
  }
  return best;
}

export class RoadContinuity {
  constructor(frame) {
    this.frame = frame;
    this.vertices = new Map(); // profil et niveau → grille des sommets, au décimètre
    // Par sommet, dans l'ordre où ils ont été vus.
    this.distances = [];
    this.anchors = [];
    this.dx = [];
    this.dz = [];
  }

  _grid(profile, level) {
    let levels = this.vertices.get(profile);
    if (!levels) this.vertices.set(profile, (levels = new Map()));
    let grid = levels.get(level);
    if (!grid) levels.set(level, (grid = new RoadGrid()));
    return grid;
  }

  resolve(chain) {
    const find = (i) => {
      const grid = this._grid(chain.profile, chain.levels?.[i] ?? 0);
      const entry = grid.first(Math.round(chain.points[i].x * 10), Math.round(chain.points[i].z * 10));
      return entry < 0 ? -1 : grid.items[entry];
    };
    let match = -1;
    let saved = -1;
    for (let i = 0; i < chain.points.length && saved < 0; i++) {
      saved = find(i);
      if (saved >= 0) match = i;
    }
    if (saved < 0) match = firstOrigin(this.frame, chain);
    const a = chain.points[Math.max(0, match - 1)];
    const b = chain.points[Math.min(chain.points.length - 1, match + 1)];
    const dx = b.x - a.x, dz = b.z - a.z;
    // Le millimètre près : un axe nord-sud ne bascule pas sur un arrondi.
    const against = saved >= 0 ? dx * this.dx[saved] + dz * this.dz[saved] < 0 : Math.abs(dx) > 1e-3 ? dx < 0 : dz < 0;
    if (against) {
      reverseChain(chain);
      match = chain.points.length - 1 - match;
    }
    const distance = new Float64Array(chain.points.length);
    for (let i = 1; i < distance.length; i++) {
      distance[i] = distance[i - 1] + Math.hypot(chain.points[i].x - chain.points[i - 1].x, chain.points[i].z - chain.points[i - 1].z);
    }
    const anchor = saved >= 0 ? this.anchors[saved] : { ...chain.points[match] };
    const offset = (saved >= 0 ? this.distances[saved] : 0) - distance[match];
    for (let i = 0; i < distance.length; i++) {
      distance[i] += offset;
      if (find(i) >= 0) continue;
      const a = chain.points[Math.max(0, i - 1)];
      const b = chain.points[Math.min(distance.length - 1, i + 1)];
      const p = chain.points[i];
      this._grid(chain.profile, chain.levels?.[i] ?? 0).add(Math.round(p.x * 10), Math.round(p.z * 10), this.distances.length);
      this.distances.push(distance[i]);
      this.anchors.push(anchor);
      this.dx.push(b.x - a.x);
      this.dz.push(b.z - a.z);
    }
    return { distance, anchor };
  }
}
