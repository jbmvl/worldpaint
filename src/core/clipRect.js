/*
 * clipRect — couper une surface au carré d'une dalle.
 *
 * Deux dalles voisines calculent chacune la route qui les traverse, marge
 * comprise, et chacune n'en garde que son côté. Les sommets nés de la coupe
 * tombent sur la même arête et y interpolent les mêmes attributs : le joint est
 * exact sans qu'aucune des deux connaisse l'autre.
 */

const AXES = [
  ['minX', 0, 1], ['maxX', 0, -1], ['minZ', 2, 1], ['maxZ', 2, -1],
];

/**
 * Coupe des triangles indexés.
 *
 * @param {{array, itemSize}[]} attributes La position d'abord, en trois
 *        composantes ; les autres suivent la coupe.
 * @param {ArrayLike<number>} index
 * @param {number} count Nombre d'indices à lire.
 * @param {{minX, minZ, maxX, maxZ}} rect
 * @returns {null | {arrays: TypedArray[], index: Uint32Array, vertexCount}}
 *          `null` quand rien ne dépasse et que l'entrée peut servir telle quelle.
 */
export function clipTriangles(attributes, index, count, rect) {
  const position = attributes[0].array;
  const vertices = position.length / 3;
  const out = new Uint8Array(vertices);
  let any = 0;
  for (let v = 0; v < vertices; v++) {
    const x = position[v * 3];
    const z = position[v * 3 + 2];
    const code = (x < rect.minX ? 1 : 0) | (x > rect.maxX ? 2 : 0)
      | (z < rect.minZ ? 4 : 0) | (z > rect.maxZ ? 8 : 0);
    out[v] = code;
    any |= code;
  }
  if (!any) return null;

  const born = attributes.map(() => []);
  let bornCount = 0;
  const cuts = new Map();
  const read = (a, v, c) => {
    const { array, itemSize } = attributes[a];
    return v < vertices ? array[v * itemSize + c] : born[a][(v - vertices) * itemSize + c];
  };
  // Une arête partagée par deux triangles ne se coupe qu'une fois.
  const cut = (from, to, side) => {
    const [name, axis] = AXES[side];
    // Toujours du même bout : l'arrondi ne dépend pas du sens de parcours.
    const [p, q] = from < to ? [from, to] : [to, from];
    const key = `${p},${q},${side}`;
    const known = cuts.get(key);
    if (known !== undefined) return known;
    const a = read(0, p, axis);
    const t = (rect[name] - a) / (read(0, q, axis) - a);
    for (let i = 0; i < attributes.length; i++) {
      const { itemSize, array } = attributes[i];
      const whole = !(array instanceof Float32Array || array instanceof Float64Array);
      for (let c = 0; c < itemSize; c++) {
        const value = i === 0 && c === axis
          ? rect[name]
          : read(i, p, c) + (read(i, q, c) - read(i, p, c)) * t;
        born[i].push(whole ? Math.round(value) : value);
      }
    }
    const vertex = vertices + bornCount++;
    cuts.set(key, vertex);
    return vertex;
  };

  const kept = [];
  for (let i = 0; i + 2 < count; i += 3) {
    const a = index[i];
    const b = index[i + 1];
    const c = index[i + 2];
    if (out[a] & out[b] & out[c]) continue;
    const crossed = out[a] | out[b] | out[c];
    if (!crossed) {
      kept.push(a, b, c);
      continue;
    }
    let polygon = [a, b, c];
    for (let side = 0; side < 4 && polygon.length; side++) {
      if (!(crossed & (1 << side))) continue;
      const [name, axis, sign] = AXES[side];
      const next = [];
      for (let k = 0; k < polygon.length; k++) {
        const from = polygon[k];
        const to = polygon[(k + 1) % polygon.length];
        const inFrom = (read(0, from, axis) - rect[name]) * sign >= 0;
        const inTo = (read(0, to, axis) - rect[name]) * sign >= 0;
        if (inFrom) next.push(from);
        if (inFrom !== inTo) next.push(cut(from, to, side));
      }
      polygon = next;
    }
    for (let k = 1; k + 1 < polygon.length; k++) {
      if (polygon[0] !== polygon[k] && polygon[k] !== polygon[k + 1] && polygon[0] !== polygon[k + 1]) {
        kept.push(polygon[0], polygon[k], polygon[k + 1]);
      }
    }
  }

  const rename = new Int32Array(vertices + bornCount).fill(-1);
  const order = [];
  const newIndex = new Uint32Array(kept.length);
  for (let i = 0; i < kept.length; i++) {
    if (rename[kept[i]] < 0) rename[kept[i]] = order.push(kept[i]) - 1;
    newIndex[i] = rename[kept[i]];
  }
  const arrays = attributes.map(({ array, itemSize }, a) => {
    const packed = new array.constructor(order.length * itemSize);
    for (let v = 0; v < order.length; v++) {
      for (let c = 0; c < itemSize; c++) packed[v * itemSize + c] = read(a, order[v], c);
    }
    return packed;
  });
  return { arrays, index: newIndex, vertexCount: order.length };
}

/** Au-delà du bord, ce qui donne encore leur normale aux sommets de la coupe, en mètres. */
const TRIM_MARGIN_M = 30;

/**
 * Portions d'un tracé qui passent à moins de `margin` d'une dalle, un point de
 * plus à chaque bout. Chaque portion garde les points et les abscisses du tracé
 * entier. Sans dalle, le tracé lui-même.
 *
 * @param {Array<{x:number, z:number}>} path
 * @param {{touches: Function}|null} dalle
 */
export function pathRunsNear(path, dalle, margin) {
  if (!dalle) return [path];
  const runs = [];
  let from = -1;
  let to = -1;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const near = dalle.touches({
      minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z),
    }, margin);
    if (!near) continue;
    if (from < 0 || i - 1 > to + 1) {
      if (from >= 0) runs.push([from, to]);
      from = Math.max(0, i - 2);
    }
    to = Math.min(path.length - 1, i + 1);
  }
  if (from >= 0) runs.push([from, to]);
  return runs.map(([a, b]) => path.slice(a, b + 1));
}

/**
 * Écarte d'un tampon les triangles qui ne touchent pas le carré, avant qu'on en
 * calcule normales et encodage. La coupe elle-même reste à `clipGeometry`.
 *
 * @param {{positions, colors, indices}} buffer
 * @param {{minX, minZ, maxX, maxZ}} rect
 */
export function trimTriangles({ positions, colors, indices }, rect) {
  const rename = new Int32Array(positions.length / 3).fill(-1);
  const out = { positions: [], colors: colors ? [] : null, indices: [] };
  const beyond = (v) => {
    const x = positions[v * 3];
    const z = positions[v * 3 + 2];
    return (x < rect.minX - TRIM_MARGIN_M ? 1 : 0) | (x > rect.maxX + TRIM_MARGIN_M ? 2 : 0)
      | (z < rect.minZ - TRIM_MARGIN_M ? 4 : 0) | (z > rect.maxZ + TRIM_MARGIN_M ? 8 : 0);
  };
  for (let i = 0; i + 2 < indices.length; i += 3) {
    if (beyond(indices[i]) & beyond(indices[i + 1]) & beyond(indices[i + 2])) continue;
    for (let k = i; k < i + 3; k++) {
      const v = indices[k];
      if (rename[v] < 0) {
        rename[v] = out.positions.length / 3;
        for (let c = v * 3; c < v * 3 + 3; c++) {
          out.positions.push(positions[c]);
          if (colors) out.colors.push(colors[c]);
        }
      }
      out.indices.push(rename[v]);
    }
  }
  return out;
}

/**
 * Coupe une `BufferGeometry` sur place.
 *
 * @returns {boolean} Faux s'il n'en reste rien.
 */
export function clipGeometry(THREE, geometry, rect) {
  const names = ['position', ...Object.keys(geometry.attributes).filter(name => name !== 'position')];
  const vertices = geometry.attributes.position.count;
  const attributes = names.map(name => {
    const { array, itemSize } = geometry.attributes[name];
    return { array: array.length === vertices * itemSize ? array : array.subarray(0, vertices * itemSize), itemSize };
  });
  const source = geometry.index?.array ?? Uint32Array.from({ length: vertices }, (_, i) => i);
  const drawn = Math.min(geometry.index ? geometry.index.count : vertices, geometry.drawRange.count);
  const clipped = clipTriangles(attributes, source, drawn, rect);
  if (!clipped) return drawn > 0;
  names.forEach((name, i) => {
    const { itemSize, normalized } = geometry.attributes[name];
    geometry.setAttribute(name, new THREE.BufferAttribute(clipped.arrays[i], itemSize, normalized));
  });
  geometry.setIndex(new THREE.BufferAttribute(
    clipped.vertexCount <= 65535 ? Uint16Array.from(clipped.index) : clipped.index, 1,
  ));
  geometry.setDrawRange(0, Infinity);
  geometry.boundingSphere = null;
  geometry.boundingBox = null;
  return clipped.index.length > 0;
}
