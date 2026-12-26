/*
 * decorFile — un décor à plat (`heapCodec.js`) en un seul fichier.
 *
 * Les octets de chaque tampon sont rangés par plans (tous les premiers octets,
 * puis tous les deuxièmes…) : des positions voisines se compressent alors bien
 * mieux. Les flottants par triplets (sommets, normales) s'écrivent en écarts au
 * sommet précédent, sur leurs bits : rien n'y est arrondi. La compression, elle,
 * est à qui écrit et sert le fichier.
 */

const MAGIC = 0x31445057; // « WPD1 »
const TYPES = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
const FIELDS = ['kinds', 'values', 'nodeShapes', 'nodeSizes', 'childCounts'];

const inTriplets = (Type, length) => Type === Float32Array && length > 3 && length % 3 === 0;

function toPlanes(view) {
  let from = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  if (inTriplets(view.constructor, view.length)) {
    const bits = new Uint32Array(from.slice().buffer);
    for (let i = bits.length - 1; i > 2; i--) bits[i] -= bits[i - 3];
    from = new Uint8Array(bits.buffer);
  }
  const size = view.BYTES_PER_ELEMENT;
  if (size === 1) return from;
  const out = new Uint8Array(from.length);
  const count = from.length / size;
  for (let k = 0, at = 0; k < size; k++) for (let i = 0; i < count; i++) out[at++] = from[i * size + k];
  return out;
}

function fromPlanes(bytes, Type, length) {
  const out = new Type(length);
  const to = new Uint8Array(out.buffer);
  const size = Type.BYTES_PER_ELEMENT;
  if (size === 1) to.set(bytes);
  else for (let k = 0, at = 0; k < size; k++) for (let i = k; i < to.length; i += size) to[i] = bytes[at++];
  if (inTriplets(Type, length)) {
    const bits = new Uint32Array(out.buffer);
    for (let i = 3; i < length; i++) bits[i] += bits[i - 3];
  }
  return out;
}

/** @returns {Uint8Array} */
export function packDecor(meta, flat) {
  const views = [...FIELDS.map((field) => flat[field]), ...flat.buffers];
  const { strings, shapes, patches } = flat;
  const header = new TextEncoder().encode(JSON.stringify({
    meta, strings, shapes, patches, views: views.map((view) => [TYPES.indexOf(view.constructor), view.length]),
  }));
  const size = views.reduce((sum, view) => sum + view.byteLength, 8 + header.length);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, MAGIC, true);
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  let at = 8 + header.length;
  for (const view of views) { out.set(toPlanes(view), at); at += view.byteLength; }
  return out;
}

/** @returns {{meta: Object, flat: Object}} */
export function unpackDecor(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || data.getUint32(0, true) !== MAGIC) throw new Error('ce fichier n’est pas un décor préparé');
  let at = 8 + data.getUint32(4, true);
  const { meta, strings, shapes, patches, views } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, at)));
  const read = views.map(([type, length]) => {
    const Type = TYPES[type];
    const size = length * Type.BYTES_PER_ELEMENT;
    if (at + size > bytes.length) throw new Error('décor préparé tronqué');
    const view = fromPlanes(bytes.subarray(at, at + size), Type, length);
    at += size;
    return view;
  });
  return { meta, flat: { strings, shapes, patches, buffers: read.slice(FIELDS.length), ...Object.fromEntries(FIELDS.map((field, i) => [field, read[i]])) } };
}
