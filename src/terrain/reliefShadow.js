/*
 * reliefShadow — l'ombre que le relief porte, sur toute l'étendue du lointain.
 * ---------------------------------------------------------------------------
 * La carte d'ombres du soleil ne couvre que quelques centaines de mètres et le
 * sol n'y projette rien. Le relief porte son ombre par cette grille : pour
 * chaque sommet du lointain, une seule valeur :
 * la cote au-dessus de laquelle on voit le soleil. Tout ce qui est éclairé la
 * compare à sa propre altitude — sol fin de la bulle, arbres, bâti —, donc un
 * toit dépasse d'un fond de vallée à l'ombre sans qu'il faille rien d'autre.
 *
 * Récurrence en O(N²), pas de marche par rayon : les lignes sont parcourues du
 * côté du soleil vers l'autre, et la cote d'un sommet se tire de celles de la
 * ligne précédente, interpolées au point où y remonte le rayon. L'interpolation
 * adoucit les bords d'ombre sur une maille : c'est le flou voulu à cette échelle.
 */

/** Cote rendue là où rien ne fait d'ombre : sous tout relief terrestre. */
export const RELIEF_UNSHADED = -1e4;

/**
 * @param {Object} grid
 * @param {Float32Array} grid.heights `side²` cotes de scène (y), ligne par ligne selon z, `NaN` où le MNT manque.
 * @param {number} grid.side Sommets par côté.
 * @param {number} grid.step Pas de la grille, en mètres.
 * @param {{x:number,y:number,z:number}} sun Direction *vers* le soleil.
 * @param {Float32Array} [out] `side²` cotes rendues.
 * @returns {Float32Array} Cote au-dessus de laquelle chaque sommet voit le soleil.
 */
export function reliefShadowHeights({ heights, side, step }, sun, out = new Float32Array(side * side)) {
  out.fill(RELIEF_UNSHADED);
  const flat = Math.hypot(sun.x, sun.z);
  if (!(sun.y > 0) || flat < 1e-6) return out;

  // Un pas d'une ligne le long de l'axe dominant ; l'autre axe tombe entre deux sommets.
  const alongX = Math.abs(sun.x) >= Math.abs(sun.z);
  const major = alongX ? sun.x : sun.z;
  const minor = (alongX ? sun.z : sun.x) / Math.abs(major);
  const dir = Math.sign(major);
  const drop = (step * Math.hypot(1, minor) * sun.y) / flat;
  const index = alongX ? (line, k) => k * side + line : (line, k) => line * side + k;
  const sky = (v) => {
    const h = heights[v];
    const H = out[v];
    return h === h && h > H ? h : H;
  };

  // La première ligne parcourue est celle du soleil : rien ne la surplombe.
  const first = dir > 0 ? side - 1 : 0;
  for (let line = first - dir; line >= 0 && line < side; line -= dir) {
    const up = line + dir;
    for (let k = 0; k < side; k++) {
      const at = k + minor;
      const k0 = Math.floor(at);
      if (k0 < 0 || k0 >= side) continue;
      const f = at - k0;
      const a = sky(index(up, k0));
      const top = f > 0 && k0 + 1 < side ? a + (sky(index(up, k0 + 1)) - a) * f : a;
      if (top > RELIEF_UNSHADED) out[index(line, k)] = top - drop;
    }
  }
  return out;
}
