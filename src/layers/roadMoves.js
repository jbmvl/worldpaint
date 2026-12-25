/*
 * roadMoves — où deux constructions successives du réseau ne disent pas la même
 * chose d'un sol que toutes deux connaissaient.
 *
 * Une chaussée se calcule de proche en proche : un tunnel dont le second portail
 * vient d'être lu, un ouvrage enfin entier déplacent des cotes déjà bâties. Le
 * décor tenu d'une relève à l'autre (`core/decorLot.js`) s'est posé sur les
 * anciennes ; il est à refaire là, et là seulement.
 */

/** Écart de cote au-delà duquel le décor posé contre la chaussée se voit, en mètres. */
const MOVED_M = 0.02;

const pointKey = (p) => Math.round(p.x * 4) * 4194304 + Math.round(p.z * 4);

/** Cote la plus haute de chaque point de tracé retenu : à un carrefour, plusieurs tronçons le partagent. */
function heights(segments, known) {
  const at = new Map();
  for (const { path, platform } of segments) {
    for (let r = 0; r < path.length; r++) {
      if (!known(path[r].x, path[r].z)) continue;
      const key = pointKey(path[r]), before = at.get(key);
      if (!(before >= platform[r])) at.set(key, platform[r]);
    }
  }
  return at;
}

/**
 * @param {Array} before Tronçons de la construction précédente.
 * @param {Array} after Tronçons de la nouvelle.
 * @param {(x: number, z: number) => boolean} known Vrai où les deux étaient complètes.
 * @returns {Array<{minX: number, maxX: number, minZ: number, maxZ: number}>} Emprises des points apparus, disparus ou déplacés.
 */
export function movedRoads(before, after, known) {
  const old = heights(before, known), now = heights(after, known);
  const moved = new Map();
  const compare = (segments) => {
    for (const { path, halfWidth } of segments) {
      for (const p of path) {
        if (!known(p.x, p.z)) continue;
        const key = pointKey(p);
        if (moved.has(key) || Math.abs(old.get(key) - now.get(key)) <= MOVED_M) continue;
        moved.set(key, { minX: p.x - halfWidth, maxX: p.x + halfWidth, minZ: p.z - halfWidth, maxZ: p.z + halfWidth });
      }
    }
  };
  compare(before);
  compare(after);
  return [...moved.values()];
}
