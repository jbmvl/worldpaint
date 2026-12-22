/**
 * Index des tuiles du terrain, un par finesse de maille : il ne dépend que du
 * nombre de segments, et toutes les tuiles de même finesse se le partagent, en
 * mémoire comme sur la carte graphique.
 *
 * `BufferGeometry.dispose` libère aussi l'index que la géométrie porte. Une
 * géométrie rend donc le sien par `release` avant d'être détruite : seule la
 * dernière à s'en servir le garde, et l'emporte.
 */
export class GridIndices {
  constructor(THREE) {
    this.THREE = THREE;
    /** @type {Map<number, {attribute:Object, users:number}>} */
    this._bySegments = new Map();
  }

  /** L'index d'une maille de `n` × `n` carreaux. À rendre par `release`. */
  take(n) {
    let shared = this._bySegments.get(n);
    if (!shared) this._bySegments.set(n, shared = { attribute: new this.THREE.BufferAttribute(gridIndexArray(n), 1), users: 0 });
    shared.users++;
    return shared.attribute;
  }

  /** À appeler juste avant `geometry.dispose()`. */
  release(geometry, n) {
    const shared = this._bySegments.get(n);
    if (!shared || geometry.index !== shared.attribute) return;
    if (--shared.users > 0) geometry.setIndex(null);
    else this._bySegments.delete(n);
  }
}

export function gridIndexArray(n) {
  const count = (n + 1) * (n + 1);
  const indices = new (count > 65535 ? Uint32Array : Uint16Array)(n * n * 6);
  let k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      const b = a + 1;
      const c = a + (n + 1);
      const d = c + 1;
      // Enroulement anti-horaire vu du dessus → normale géométrique vers +y.
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  return indices;
}
