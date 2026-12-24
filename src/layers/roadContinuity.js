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

// Un sommet au décimètre et son niveau dans un seul nombre exact : 24 bits par
// coordonnée (800 km de part et d'autre du repère), 4 pour le niveau.
const SPAN = 2 ** 24;
const vertexKey = (x, z, level) =>
  ((Math.round(x * 10) + SPAN / 2) * SPAN + Math.round(z * 10) + SPAN / 2) * 16 + level + 8;

export class RoadContinuity {
  constructor(frame) {
    this.frame = frame;
    this.vertices = new Map(); // profil → sommet → abscisse
  }

  resolve(chain) {
    let known = this.vertices.get(chain.profile);
    if (!known) this.vertices.set(chain.profile, (known = new Map()));
    const keys = new Float64Array(chain.points.length);
    for (let i = 0; i < keys.length; i++) keys[i] = vertexKey(chain.points[i].x, chain.points[i].z, chain.levels?.[i] ?? 0);
    let match = -1;
    let saved;
    for (let i = 0; i < chain.points.length; i++) {
      const entry = known.get(keys[i]);
      if (entry) { match = i; saved = entry; break; }
    }
    if (!saved) match = firstOrigin(this.frame, chain);
    const a = chain.points[Math.max(0, match - 1)];
    const b = chain.points[Math.min(chain.points.length - 1, match + 1)];
    const dx = b.x - a.x, dz = b.z - a.z;
    // Le millimètre près : un axe nord-sud ne bascule pas sur un arrondi.
    const against = saved ? dx * saved.dx + dz * saved.dz < 0 : Math.abs(dx) > 1e-3 ? dx < 0 : dz < 0;
    if (against) {
      reverseChain(chain);
      keys.reverse();
      match = chain.points.length - 1 - match;
    }
    const distance = new Float64Array(chain.points.length);
    for (let i = 1; i < distance.length; i++) {
      distance[i] = distance[i - 1] + Math.hypot(chain.points[i].x - chain.points[i - 1].x, chain.points[i].z - chain.points[i - 1].z);
    }
    const anchor = saved?.anchor ?? { ...chain.points[match] };
    const offset = (saved?.distance ?? 0) - distance[match];
    for (let i = 0; i < distance.length; i++) {
      distance[i] += offset;
      const a = chain.points[Math.max(0, i - 1)];
      const b = chain.points[Math.min(distance.length - 1, i + 1)];
      if (!known.has(keys[i])) known.set(keys[i], { distance: distance[i], anchor, dx: b.x - a.x, dz: b.z - a.z });
    }
    return { distance, anchor };
  }
}
