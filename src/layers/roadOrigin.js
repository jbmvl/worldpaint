/*
 * Origine et sens de mesure d'une route : ce qui cale ses marquages et son
 * mobilier le long de la voie.
 *
 * Les deux se tirent du sol, sans mémoire du trajet : le carrefour de plus
 * petit hachage mondial (à défaut, le sommet), parcouru vers l'est. Deux décors
 * bâtis sur les mêmes tuiles mesurent donc la route pareil, d'où que l'on
 * vienne. Une route plus longue que les tuiles lues peut changer d'origine
 * d'un jeu de tuiles à l'autre.
 */
import { positionSeed } from '../core/groundSeed.js';

const reverseChain = (chain) => {
  for (const name of ['points', 'anchors', 'works', 'levels', 'oneway']) chain[name]?.reverse();
  if (chain.oneway) chain.oneway = chain.oneway.map(v => -v);
};

/** Rang du sommet d'origine d'une route. */
function originOf(frame, chain) {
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

/**
 * Oriente la chaîne (retournée sur place au besoin) et mesure ses sommets.
 * @returns {{distance: Float64Array, anchor: {x: number, z: number}}} abscisse
 *          de chaque sommet depuis l'origine, et l'origine.
 */
export function measureChain(frame, chain) {
  const { points } = chain;
  let origin = originOf(frame, chain);
  const a = points[Math.max(0, origin - 1)];
  const b = points[Math.min(points.length - 1, origin + 1)];
  const dx = b.x - a.x, dz = b.z - a.z;
  // Le millimètre près : un axe nord-sud ne bascule pas sur un arrondi.
  if (Math.abs(dx) > 1e-3 ? dx < 0 : dz < 0) {
    reverseChain(chain);
    origin = points.length - 1 - origin;
  }
  const distance = new Float64Array(points.length);
  for (let i = 1; i < distance.length; i++) {
    distance[i] = distance[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  }
  const offset = distance[origin];
  for (let i = 0; i < distance.length; i++) distance[i] -= offset;
  return { distance, anchor: { ...points[origin] } };
}
