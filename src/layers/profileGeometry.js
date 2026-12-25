// Les géométries balayées se convertissent par lots ; aucun passage Three.js
// sur le tampon entier ne doit retenir la page pendant une reconstruction.
import { releaseAfterUpload } from './facetBuffers.js';

const VERTICES_PER_STEP = 2048;
const VALUES_PER_STEP = VERTICES_PER_STEP * 3;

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

export function* geometryBoundsSteps(THREE, geometry) {
  const positions = geometry.attributes.position.array;
  if (!positions.length) { geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0); return; }
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let start = 0; start < positions.length; start += VALUES_PER_STEP) {
    const end = Math.min(positions.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    yield;
  }
  const center = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  let radiusSquared = 0;
  for (let start = 0; start < positions.length; start += VALUES_PER_STEP) {
    const end = Math.min(positions.length, start + VALUES_PER_STEP);
    for (let i = start; i < end; i += 3) {
      const x = positions[i] - center.x, y = positions[i + 1] - center.y, z = positions[i + 2] - center.z;
      radiusSquared = Math.max(radiusSquared, x * x + y * y + z * z);
    }
    yield;
  }
  geometry.boundingSphere = new THREE.Sphere(center, Math.sqrt(radiusSquared));
}

// Un nombre entier de triangles par lot.
const FLAT_VERTICES_PER_STEP = Math.floor(VERTICES_PER_STEP / 3) * 3;

/** Positions et normales encodées des sommets [start, end[ d'une géométrie à facettes disjointes. */
function writeFacets(source, indices, positions, normals, start, end) {
  const { fround } = Math;
  for (let i = start; i < end; i += 3) {
    const at = i * 3;
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ax = fround(source[a]), ay = fround(source[a + 1]), az = fround(source[a + 2]);
    const bx = fround(source[b]), by = fround(source[b + 1]), bz = fround(source[b + 2]);
    const cx = fround(source[c]), cy = fround(source[c + 1]), cz = fround(source[c + 2]);
    positions[at] = ax; positions[at + 1] = ay; positions[at + 2] = az;
    positions[at + 3] = bx; positions[at + 4] = by; positions[at + 5] = bz;
    positions[at + 6] = cx; positions[at + 7] = cy; positions[at + 8] = cz;
    const ux = cx - bx, uy = cy - by, uz = cz - bz;
    const vx = ax - bx, vy = ay - by, vz = az - bz;
    // Arrondis en simple précision du chemin général, qui passe par un Float32Array.
    const nx = fround(uy * vz - uz * vy), ny = fround(uz * vx - ux * vz), nz = fround(ux * vy - uy * vx);
    const inverse = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    const x = Math.round(fround(nx * inverse) * 127);
    const y = Math.round(fround(ny * inverse) * 127);
    const z = Math.round(fround(nz * inverse) * 127);
    normals[at] = normals[at + 3] = normals[at + 6] = x;
    normals[at + 1] = normals[at + 4] = normals[at + 7] = y;
    normals[at + 2] = normals[at + 5] = normals[at + 8] = z;
  }
}

/** Vrai si toutes les couleurs des sommets [start, end[ tiennent dans [0, 1]. */
function unitTones(source, indices, start, end) {
  for (let i = start; i < end; i++) {
    const from = indices[i] * 3;
    for (let k = 0; k < 3; k++) {
      const tone = source[from + k];
      if (!(tone >= 0 && tone <= 1)) return false;
    }
  }
  return true;
}

function writeTones(source, indices, target, start, end) {
  for (let i = start; i < end; i++) {
    const from = indices[i] * 3, at = i * 3;
    target[at] = Math.round(Math.fround(source[from]) * 65535);
    target[at + 1] = Math.round(Math.fround(source[from + 1]) * 65535);
    target[at + 2] = Math.round(Math.fround(source[from + 2]) * 65535);
  }
}

/**
 * Facettes disjointes, encodées d'un trait : chaque sommet n'a qu'un triangle,
 * sa normale n'attend personne. Ni normales ni couleurs ne passent par un
 * tableau de flottants : sur les vignes, il pesait deux fois la géométrie rendue.
 */
function* packedFlatGeometrySteps(THREE, buffer) {
  const { indices } = buffer;
  const count = indices.length;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const normals = new Int8Array(count * 3);
  for (let start = 0; start < count; start += FLAT_VERTICES_PER_STEP) {
    writeFacets(buffer.positions, indices, positions, normals, start, Math.min(count, start + FLAT_VERTICES_PER_STEP));
    yield;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
  if (buffer.colors) {
    const colors = new Uint16Array(count * 3);
    for (let start = 0; start < count; start += VERTICES_PER_STEP) {
      writeTones(buffer.colors, indices, colors, start, Math.min(count, start + VERTICES_PER_STEP));
      yield;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  }
  yield* geometryBoundsSteps(THREE, geometry);
  return releaseAfterUpload(geometry);
}

/** Mêmes triangles, normales et encodages que toColoredGeometry + packColoredGeometry. */
export function* coloredProfileGeometrySteps(THREE, buffer, { flat = false, packed = false } = {}) {
  if (!buffer.positions.length) return null;
  if (flat && packed) {
    let unit = true;
    const count = buffer.colors ? buffer.indices.length : 0;
    for (let start = 0; unit && start < count; start += VERTICES_PER_STEP) {
      unit = unitTones(buffer.colors, buffer.indices, start, Math.min(count, start + VERTICES_PER_STEP));
      yield;
    }
    // Une couleur hors de [0, 1] ne s'encode pas : chemin général.
    if (unit) return yield* packedFlatGeometrySteps(THREE, buffer);
  }
  const count = flat ? buffer.indices.length : buffer.positions.length / 3;
  const positions = new Float32Array(count * 3);
  const colors = buffer.colors ? new Float32Array(count * 3) : null;
  const normals = new Float32Array(count * 3);
  let unitColors = true;
  for (let start = 0; start < count; start += VERTICES_PER_STEP) {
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
  let index = null;
  if (!flat) {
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

/** Réserve déjà encodée : garde ses tableaux, sauf l'index s'il tient sur 16 bits, et calcule les normales par lots. */
export function* storedProfileGeometrySteps(THREE, store) {
  const positions = store.positions.data.subarray(0, store.positions.length);
  const indices = store.indices.data.subarray(0, store.indices.length);
  const geometry = yield* coloredProfileGeometrySteps(THREE, { positions, indices }, { packed: true });
  if (!geometry) return null;
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (geometry.index.array.BYTES_PER_ELEMENT === 4) geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setAttribute('color', new THREE.BufferAttribute(store.colors.data.subarray(0, store.colors.length), 3, true));
  if (store.marks) geometry.setAttribute(store.markAttribute, new THREE.BufferAttribute(store.marks.data.subarray(0, store.marks.length), 3));
  return releaseAfterUpload(geometry);
}
