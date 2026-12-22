// Les géométries balayées se convertissent par lots ; aucun passage Three.js
// sur le tampon entier ne doit retenir la page pendant une reconstruction.
import { releaseAfterUpload } from './facetBuffers.js';
import { geometryBoundsSteps } from './geometryBounds.js';

const VERTICES_PER_STEP = 2048;
const VALUES_PER_STEP = VERTICES_PER_STEP * 3;
/** Multiple de trois : une étape ne coupe pas une face. */
const VERTICES_PER_FLAT_STEP = 1023;

function* copyValues(source, target) {
  for (let start = 0; start < source.length; start += VALUES_PER_STEP) {
    const end = Math.min(source.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i++) target[i] = source[i];
    yield;
  }
}

// À part de copyValues : l'écriture partagée y voit cinq types de cible et
// devient mégamorphe sous V8, ce qui quadruple le coût de ces deux encodages.
function* encodeValues(source, target, scale, minimum = 0) {
  for (let start = 0; start < source.length; start += VALUES_PER_STEP) {
    const end = Math.min(source.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i++) {
      target[i] = Math.max(minimum, Math.min(scale, Math.round(source[i] * scale)));
    }
    yield;
  }
}

/**
 * Faces plates écrites droit au format final : une face est complète dès ses
 * trois sommets lus, aucun tableau flottant de normales ni de couleurs n'est
 * nécessaire. Les arrondis en flottant simple sont ceux du passage par ces
 * tableaux. `null` si une couleur sort de [0, 1], qui ne s'encode pas.
 */
function* flatPackedGeometrySteps(THREE, buffer) {
  const { positions: from, colors: tones, indices } = buffer;
  const count = indices.length;
  const positions = new Float32Array(count * 3);
  const normals = new Int8Array(count * 3);
  const colors = new Uint16Array(count * 3);
  for (let start = 0; start < count; start += VERTICES_PER_FLAT_STEP) {
    const end = Math.min(count, start + VERTICES_PER_FLAT_STEP);
    for (let i = start; i < end; i++) {
      const source = indices[i] * 3;
      for (let k = 0; k < 3; k++) {
        positions[i * 3 + k] = from[source + k];
        const tone = Math.fround(tones[source + k]);
        if (!(tone >= 0 && tone <= 1)) return null;
        colors[i * 3 + k] = Math.round(tone * 65535);
      }
    }
    for (let at = start * 3; at < end * 3; at += 9) {
      const bx = positions[at + 3], by = positions[at + 4], bz = positions[at + 5];
      const ux = positions[at + 6] - bx, uy = positions[at + 7] - by, uz = positions[at + 8] - bz;
      const vx = positions[at] - bx, vy = positions[at + 1] - by, vz = positions[at + 2] - bz;
      const nx = Math.fround(uy * vz - uz * vy);
      const ny = Math.fround(uz * vx - ux * vz);
      const nz = Math.fround(ux * vy - uy * vx);
      const inverse = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      const x = Math.round(Math.fround(nx * inverse) * 127);
      const y = Math.round(Math.fround(ny * inverse) * 127);
      const z = Math.round(Math.fround(nz * inverse) * 127);
      for (let v = at; v < at + 9; v += 3) {
        normals[v] = x;
        normals[v + 1] = y;
        normals[v + 2] = z;
      }
    }
    yield;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  yield* geometryBoundsSteps(THREE, geometry);
  return releaseAfterUpload(geometry);
}

/**
 * Mêmes triangles, normales et encodages que toColoredGeometry + packColoredGeometry.
 * `owned` : positions et indices sont déjà au format, la géométrie les prend sans copie.
 */
export function* coloredProfileGeometrySteps(THREE, buffer, { flat = false, packed = false, owned = false } = {}) {
  if (!buffer.positions.length) return null;
  if (flat && packed && buffer.colors) {
    const direct = yield* flatPackedGeometrySteps(THREE, buffer);
    if (direct) return direct;
  }
  const count = flat ? buffer.indices.length : buffer.positions.length / 3;
  const positions = owned ? buffer.positions : new Float32Array(count * 3);
  const colors = buffer.colors ? new Float32Array(count * 3) : null;
  const normals = new Float32Array(count * 3);
  let unitColors = true;
  if (!owned) for (let start = 0; start < count; start += VERTICES_PER_STEP) {
    const end = Math.min(count, start + VERTICES_PER_STEP);
    for (let i = start; i < end; i++) {
      const from = (flat ? buffer.indices[i] : i) * 3;
      for (let k = 0; k < 3; k++) {
        positions[i * 3 + k] = buffer.positions[from + k];
        if (colors) {
          const tone = Math.fround(buffer.colors[from + k]);
          colors[i * 3 + k] = tone;
          if (!(tone >= 0 && tone <= 1)) unitColors = false;
        }
      }
    }
    yield;
  }
  let index = owned ? buffer.indices : null;
  if (!flat && !owned) {
    let wide = false;
    for (let start = 0; start < buffer.indices.length; start += VALUES_PER_STEP) {
      const end = Math.min(buffer.indices.length, start + VALUES_PER_STEP);
      for (let i = start; i < end; i++) if (buffer.indices[i] >= 65535) wide = true;
      yield;
    }
    index = new (wide ? Uint32Array : Uint16Array)(buffer.indices.length);
    yield* copyValues(buffer.indices, index);
  }
  const triangles = flat ? count : index.length;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const cb = new THREE.Vector3(), ab = new THREE.Vector3();
  for (let start = 0; start < triangles; start += VALUES_PER_STEP) {
    const end = Math.min(triangles, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      const ai = (flat ? i : index[i]) * 3;
      const bi = (flat ? i + 1 : index[i + 1]) * 3;
      const ci = (flat ? i + 2 : index[i + 2]) * 3;
      a.fromArray(positions, ai); b.fromArray(positions, bi); c.fromArray(positions, ci);
      cb.subVectors(c, b); ab.subVectors(a, b); cb.cross(ab);
      normals[ai] += cb.x; normals[ai + 1] += cb.y; normals[ai + 2] += cb.z;
      normals[bi] += cb.x; normals[bi + 1] += cb.y; normals[bi + 2] += cb.z;
      normals[ci] += cb.x; normals[ci + 1] += cb.y; normals[ci + 2] += cb.z;
    }
    yield;
  }
  for (let start = 0; start < normals.length; start += VALUES_PER_STEP) {
    const end = Math.min(normals.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      a.fromArray(normals, i).normalize(); a.toArray(normals, i);
    }
    yield;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (packed) {
    const encoded = new Int8Array(normals.length);
    yield* encodeValues(normals, encoded, 127, -127);
    geometry.setAttribute('normal', new THREE.BufferAttribute(encoded, 3, true));
  } else geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (colors && packed && unitColors) {
    const encoded = new Uint16Array(colors.length);
    yield* encodeValues(colors, encoded, 65535);
    geometry.setAttribute('color', new THREE.BufferAttribute(encoded, 3, true));
  } else if (colors) geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (index) geometry.setIndex(new THREE.BufferAttribute(index, 1));
  yield* geometryBoundsSteps(THREE, geometry);
  return packed ? releaseAfterUpload(geometry) : geometry;
}

/** Rubans texturés : mêmes attributs que toGeometry, convertis par lots. */
export function* ribbonProfileGeometrySteps(THREE, buffer) {
  const geometry = yield* coloredProfileGeometrySteps(THREE, buffer);
  if (!geometry) return null;
  for (const [name, values] of [['uv', buffer.uvs], ['tipUv', buffer.tips]]) {
    if (!values) continue;
    const output = new Float32Array(values.length);
    yield* copyValues(values, output);
    geometry.setAttribute(name, new THREE.BufferAttribute(output, 2));
  }
  if (buffer.ground) {
    const ground = new Uint8Array(buffer.ground.length);
    yield* copyValues(buffer.ground, ground);
    geometry.setAttribute('groundKind', new THREE.BufferAttribute(ground, 1));
  }
  return geometry;
}

/** Réserve déjà encodée : garde ses tableaux et calcule les normales par lots. */
export function* storedProfileGeometrySteps(THREE, store) {
  const positions = store.positions.data.subarray(0, store.positions.length);
  const indices = store.indices.data.subarray(0, store.indices.length);
  const geometry = yield* coloredProfileGeometrySteps(THREE, { positions, indices }, { packed: true, owned: true });
  if (!geometry) return null;
  geometry.setAttribute('color', new THREE.BufferAttribute(store.colors.data.subarray(0, store.colors.length), 3, true));
  if (store.marks) geometry.setAttribute(store.markAttribute, new THREE.BufferAttribute(store.marks.data.subarray(0, store.marks.length), 3));
  return releaseAfterUpload(geometry);
}
