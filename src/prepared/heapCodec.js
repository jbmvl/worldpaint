/*
 * heapCodec — ce qu'une construction change à un monde neuf, mis à plat, puis
 * rejoué sur un autre monde neuf.
 *
 * Deux mondes créés avec les mêmes réglages portent les mêmes objets aux mêmes
 * endroits (matières, couches, tables). `HeapNames` leur donne un nom d'après
 * leur chemin ; l'encodeur n'écrit que les objets **nouveaux** et, pour les
 * objets nommés qui ont changé, leur nouvel état. Matières, textures et
 * fonctions ne sont jamais recopiées : seulement nommées.
 *
 * Ce qui n'est ni une donnée, ni un nom, ni une classe déclarée lève une erreur
 * qui donne son chemin : une perte silencieuse serait un décor faux. La
 * relecture crée et résout tout avant de toucher au monde (`decodeHeap` rend
 * `apply`) : un fichier illisible laisse le monde neuf, prêt à bâtir.
 */

const NUMBER = 0, STRING = 1, TRUE = 2, FALSE = 3, NULL = 4, UNDEFINED = 5, NODE = 6, NAMED = 7;

const isOpaque = (o) => typeof o === 'function' || o.isMaterial || o.isTexture ||
  typeof o.getContext === 'function' || typeof o.fillRect === 'function';

const NODE_KEYS = ['name', 'visible', 'castShadow', 'receiveShadow', 'frustumCulled', 'renderOrder', 'matrixAutoUpdate', 'userData', 'layers',
  'px', 'py', 'pz', 'qx', 'qy', 'qz', 'qw', 'sx', 'sy', 'sz', 'before', 'after'];
const MESH_KEYS = [...NODE_KEYS, 'geometry', 'material', 'customDepthMaterial', 'customDistanceMaterial'];
const INSTANCED_KEYS = [...MESH_KEYS, 'instanceMatrix', 'instanceColor', 'count', 'bx', 'by', 'bz', 'br'];
const GEOMETRY_KEYS = ['attributes', 'index', 'groups', 'userData', 'start', 'drawn', 'instances', 'bx', 'by', 'bz', 'br', 'x0', 'y0', 'z0', 'x1', 'y1', 'z1'];
const ATTRIBUTE_KEYS = ['array', 'itemSize', 'normalized', 'gpuType', 'usage', 'upload', 'perAttribute'];
const NO_SPHERE = [null, null, null, null];
const sphereOf = (s) => (s ? [s.center.x, s.center.y, s.center.z, s.radius] : NO_SPHERE);
const own = (o, key) => (Object.hasOwn(o, key) ? o[key] : null);

/** État d'un objet : `{ type, keys, values }`, `keys` nul pour une suite (tableau, `Map`, `Set`, `children`). */
function describe(o, { classes, skip }, path) {
  if (ArrayBuffer.isView(o)) return { type: '#buffer', keys: null, values: [] };
  if (Array.isArray(o)) return { type: '#array', keys: null, values: o };
  if (o instanceof Map) return { type: '#map', keys: null, values: [...o].flat(1) };
  if (o instanceof Set) return { type: '#set', keys: null, values: [...o] };
  if (o.isObject3D) return describeObject3D(o, path);
  if (o.isBufferGeometry) {
    const b = o.boundingBox;
    return {
      type: o.isInstancedBufferGeometry ? '#instanced-geometry' : '#geometry', keys: GEOMETRY_KEYS,
      values: [o.attributes, o.index, o.groups, o.userData, o.drawRange.start, o.drawRange.count, o.isInstancedBufferGeometry ? o.instanceCount : null,
        ...sphereOf(o.boundingSphere), ...(b ? [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z] : [null, null, null, null, null, null])],
    };
  }
  if (o.isBufferAttribute) {
    return {
      type: o.isInstancedBufferAttribute ? '#instanced-attribute' : '#attribute', keys: ATTRIBUTE_KEYS,
      values: [o.array, o.itemSize, o.normalized, o.gpuType, o.usage, own(o, 'onUploadCallback'), o.meshPerAttribute ?? null],
    };
  }
  const proto = Object.getPrototypeOf(o);
  const known = classes.byProto.get(proto);
  const type = proto === Object.prototype ? '#object' : proto === null ? '#bare' : known?.type ?? null;
  const hidden = skip.get(o) ?? known?.derived;
  const keys = hidden ? Object.keys(o).filter((key) => !(key in hidden)) : Object.keys(o);
  return { type, keys, values: keys.map((key) => o[key]) };
}

function describeObject3D(o, path) {
  const plain = o.isGroup || o.type === 'Object3D' || (o.isMesh && !o.isSkinnedMesh);
  if (!plain) throw new Error(`nœud three non pris en charge : ${path} (${o.type})`);
  const { position: p, quaternion: q, scale: s } = o;
  // Un tirage par blocs se repose d'après sa recette (`userData.drawn`) ; tout autre crochet doit avoir un nom.
  const hooked = !o.userData.drawn;
  const values = [o.name, o.visible, o.castShadow, o.receiveShadow, o.frustumCulled, o.renderOrder, o.matrixAutoUpdate, o.userData, o.layers.mask,
    p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z,
    hooked ? own(o, 'onBeforeRender') : null, hooked ? own(o, 'onAfterRender') : null];
  if (!o.isMesh) return { type: '#group', keys: NODE_KEYS, values };
  values.push(o.geometry, o.material, o.customDepthMaterial ?? null, o.customDistanceMaterial ?? null);
  if (!o.isInstancedMesh) return { type: '#mesh', keys: MESH_KEYS, values };
  values.push(o.instanceMatrix, o.instanceColor, o.count, ...sphereOf(o.boundingSphere));
  return { type: '#instanced-mesh', keys: INSTANCED_KEYS, values };
}

const isObject = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && !(a[i] !== a[i] && b[i] !== b[i])) return false;
  return true;
};

/** Classes du moteur, sous un nom que la minification ne change pas. `derived` : champs refaits à la demande, et leur valeur neuve. */
export function classTable(entries) {
  const byProto = new Map(), byType = new Map();
  for (const [type, { proto, derived = null }] of Object.entries(entries)) {
    byProto.set(proto, { type, derived });
    byType.set(type, { proto, derived });
  }
  return { byProto, byType };
}

export class HeapNames {
  /**
   * @param {Object} options
   * @param {Array<[string, Object]>} options.roots Objets dont on suit le contenu.
   * @param {Array<[string, Object]>} options.shared Objets nommés sans être suivis.
   * @param {Object} options.classes Rendu par `classTable`.
   * @param {Map<Object, Object>} [options.skip] Champs passagers d'un objet, ni gardés ni suivis.
   * @param {boolean} [options.record] Retient l'état présent, pour qui encodera ensuite.
   */
  constructor({ roots, shared, classes, skip = new Map(), record = false }) {
    this.classes = classes;
    this.skip = skip;
    this.names = new Map();
    this.objects = new Map();
    this.before = record ? new Map() : null;
    for (const [name, object] of shared) this.name(object, name);
    const queue = [];
    const add = (object, path) => {
      if (!isObject(object) || this.names.has(object)) return;
      this.name(object, path);
      if (!isOpaque(object)) queue.push(object);
    };
    for (const [name, object] of roots) add(object, name);
    for (let i = 0; i < queue.length; i++) {
      const object = queue[i];
      const path = this.names.get(object);
      const { keys, values } = describe(object, this, path);
      if (this.before) this.before.set(object, { values: values.slice(), children: object.isObject3D ? object.children.slice() : null, bytes: ArrayBuffer.isView(object) ? object.slice() : null });
      if (object instanceof Map) {
        let k = 0;
        for (const [key, value] of object) {
          add(key, `${path}.clé${k}`);
          add(value, `${path}.${isObject(key) ? `valeur${k}` : key}`);
          k++;
        }
      } else values.forEach((value, k) => add(value, `${path}.${keys ? keys[k] : k}`));
      if (object.isObject3D) object.children.forEach((child, k) => add(child, `${path}.enfant${k}`));
    }
  }

  name(object, name) {
    if (this.objects.has(name)) throw new Error(`nom en double : ${name}`);
    this.names.set(object, name);
    this.objects.set(name, object);
  }

  _changed(object) {
    const before = this.before.get(object);
    if (before.bytes) return !sameBytes(before.bytes, object);
    const { values } = describe(object, this, this.names.get(object));
    const same = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    return !same(values, before.values) || (before.children !== null && !same(object.children, before.children));
  }
}

/**
 * @param {HeapNames} heap Relevé du monde neuf (`record`), avant la construction.
 * @param {Object} extra Données de plus, rendues par la relecture.
 * @returns {Object} Tableaux à plat ; les tampons y sont **partagés** avec le monde.
 */
export function encodeHeap(heap, extra) {
  const kinds = [], values = [], strings = [], shapes = [], nodeShapes = [], nodeSizes = [], childCounts = [], buffers = [], patches = [];
  const stringOf = new Map(), shapeOf = new Map(), indexOf = new Map([[extra, 0]]);
  const queue = [extra], cameFrom = [null];
  const string = (text) => {
    let i = stringOf.get(text);
    if (i === undefined) stringOf.set(text, i = strings.push(text) - 1);
    return i;
  };
  const push = (kind, value) => { kinds.push(kind); values.push(value); };
  const pathOf = (i, key) => {
    const parts = [key];
    for (let at = i; cameFrom[at]; at = cameFrom[at][0]) parts.unshift(cameFrom[at][1]);
    return parts.join('.');
  };
  const write = (value, i, key) => {
    if (typeof value === 'number') return push(NUMBER, value);
    if (typeof value === 'string') return push(STRING, string(value));
    if (typeof value === 'boolean') return push(value ? TRUE : FALSE, 0);
    if (value === undefined) return push(UNDEFINED, 0);
    if (value === null) return push(NULL, 0);
    const name = heap.names.get(value);
    if (name !== undefined) return push(NAMED, string(name));
    if (isOpaque(value)) throw new Error(`${typeof value} sans nom : ${pathOf(i, key)}`);
    let node = indexOf.get(value);
    if (node === undefined) {
      indexOf.set(value, node = queue.push(value) - 1);
      cameFrom.push([i, key]);
    }
    return push(NODE, node);
  };

  // Un objet nommé qui a changé s'écrit comme un nœud, que la relecture verse dans l'objet du même nom.
  for (const object of heap.before.keys()) {
    if (!heap._changed(object)) continue;
    patches.push([queue.length, string(heap.names.get(object))]);
    queue.push(object);
    cameFrom.push([-1, heap.names.get(object)]);
  }

  for (let i = 0; i < queue.length; i++) {
    const o = queue[i];
    const { type, keys, values: state } = describe(o, heap, pathOf(i, ''));
    if (!type && !heap.names.has(o)) throw new Error(`classe inconnue ${o.constructor?.name} : ${pathOf(i, '')}`);
    const id = `${type}\n${keys?.join('\n') ?? ''}`;
    let shape = shapeOf.get(id);
    if (shape === undefined) shapeOf.set(id, shape = shapes.push({ type, keys }) - 1);
    nodeShapes.push(shape);
    if (type === '#buffer') { nodeSizes.push(1); childCounts.push(0); push(NUMBER, buffers.push(o) - 1); continue; }
    if (o.isObject3D && !o.matrixAutoUpdate) checkMatrix(o, pathOf(i, ''));
    const children = o.isObject3D ? o.children : [];
    nodeSizes.push(state.length + children.length);
    childCounts.push(children.length);
    for (let k = 0; k < state.length; k++) write(state[k], i, keys ? keys[k] : k);
    children.forEach((child, k) => write(child, i, `enfant${k}`));
  }
  return {
    kinds: Uint8Array.from(kinds), values: Float64Array.from(values), strings, shapes, patches, buffers,
    nodeShapes: Uint32Array.from(nodeShapes), nodeSizes: Uint32Array.from(nodeSizes), childCounts: Uint32Array.from(childCounts),
  };
}

/** Une matrice tenue à la main ne se retrouverait pas à partir de la pose. */
function checkMatrix(o, path) {
  const posed = o.matrix.clone().compose(o.position, o.quaternion, o.scale).elements;
  if (o.matrix.elements.some((v, i) => Math.abs(v - posed[i]) > 1e-6)) throw new Error(`matrice sans pose : ${path}`);
}

function create(THREE, type, classes) {
  switch (type) {
    case '#array': return [];
    case '#map': return new Map();
    case '#set': return new Set();
    case '#object': return {};
    case '#bare': return Object.create(null);
    case '#group': return new THREE.Group();
    case '#mesh': return new THREE.Mesh(undefined, null);
    case '#instanced-mesh': return new THREE.InstancedMesh(undefined, null, 0);
    case '#geometry': return new THREE.BufferGeometry();
    case '#instanced-geometry': return new THREE.InstancedBufferGeometry();
    case '#attribute': return new THREE.BufferAttribute(new Uint8Array(0), 1);
    case '#instanced-attribute': return new THREE.InstancedBufferAttribute(new Uint8Array(0), 1);
    default: {
      const known = classes.byType.get(type);
      if (!known) throw new Error(`classe inconnue à la relecture : ${type}`);
      const o = Object.create(known.proto);
      for (const key in known.derived) o[key] = known.derived[key]();
      return o;
    }
  }
}

function fill(THREE, o, { type, keys }, v, childCount) {
  const sphere = (at) => (v[at] === null ? null : new THREE.Sphere(new THREE.Vector3(v[at], v[at + 1], v[at + 2]), v[at + 3]));
  if (Array.isArray(o)) { o.length = 0; for (const value of v) o.push(value); }
  else if (o instanceof Map) { o.clear(); for (let k = 0; k < v.length; k += 2) o.set(v[k], v[k + 1]); }
  else if (o instanceof Set) { o.clear(); for (const value of v) o.add(value); }
  else if (o.isObject3D) {
    [o.name, o.visible, o.castShadow, o.receiveShadow, o.frustumCulled, o.renderOrder, o.matrixAutoUpdate, o.userData, o.layers.mask] = v;
    o.position.set(v[9], v[10], v[11]);
    o.quaternion.set(v[12], v[13], v[14], v[15]);
    o.scale.set(v[16], v[17], v[18]);
    if (v[19]) o.onBeforeRender = v[19];
    if (v[20]) o.onAfterRender = v[20];
    o.updateMatrix();
    if (type !== '#group') {
      o.geometry = v[21];
      o.material = v[22];
      if (v[23]) o.customDepthMaterial = v[23];
      if (v[24]) o.customDistanceMaterial = v[24];
    }
    if (type === '#instanced-mesh') {
      [o.instanceMatrix, o.instanceColor, o.count] = v.slice(25, 28);
      o.boundingSphere = sphere(28);
    }
    const children = childCount ? v.slice(-childCount) : [];
    for (const child of o.children) if (!children.includes(child)) child.parent = null;
    o.children.length = 0;
    for (const child of children) { child.parent = o; o.children.push(child); }
  } else if (o.isBufferGeometry) {
    [o.attributes, o.index, o.groups, o.userData] = v;
    o.setDrawRange(v[4], v[5]);
    if (v[6] !== null) o.instanceCount = v[6];
    o.boundingSphere = sphere(7);
    o.boundingBox = v[11] === null ? null : new THREE.Box3(new THREE.Vector3(v[11], v[12], v[13]), new THREE.Vector3(v[14], v[15], v[16]));
  } else if (o.isBufferAttribute) {
    [o.array, o.itemSize, o.normalized, o.gpuType, o.usage] = v;
    o.count = o.array.length / o.itemSize;
    if (v[5]) o.onUpload(v[5]);
    if (v[6] !== null) o.meshPerAttribute = v[6];
    o.needsUpdate = true;
  } else keys.forEach((key, k) => { o[key] = v[k]; });
}

/**
 * @param {Object} flat Rendu par `encodeHeap`.
 * @param {HeapNames} heap Relevé du monde neuf qui reçoit.
 * @returns {{extra: Object, nodes: Object[], apply: () => void}} `apply` verse les
 *          changements dans le monde ; avant lui, rien n'y a bougé.
 */
export function decodeHeap(THREE, flat, heap) {
  const { kinds, values, strings, shapes, patches, buffers, nodeShapes, nodeSizes, childCounts } = flat;
  const named = (i) => {
    const found = heap.objects.get(strings[i]);
    if (found === undefined) throw new Error(`nom inconnu à la relecture : ${strings[i]}`);
    return found;
  };
  const patched = new Map(patches);
  const total = nodeShapes.length;
  const nodes = new Array(total), starts = new Uint32Array(total);
  for (let i = 0, at = 0; i < total; i++) {
    starts[i] = at;
    const { type } = shapes[nodeShapes[i]];
    nodes[i] = patched.has(i) ? named(patched.get(i)) : type === '#buffer' ? buffers[values[at]] : create(THREE, type, heap.classes);
    at += nodeSizes[i];
  }
  const read = (k) => {
    switch (kinds[k]) {
      case NUMBER: return values[k];
      case STRING: return strings[values[k]];
      case TRUE: return true;
      case FALSE: return false;
      case NULL: return null;
      case UNDEFINED: return undefined;
      case NODE: return nodes[values[k]];
      default: return named(values[k]);
    }
  };
  const later = [];
  for (let i = 0; i < total; i++) {
    const shape = shapes[nodeShapes[i]];
    if (shape.type === '#buffer') {
      if (!patched.has(i)) continue;
      const source = buffers[values[starts[i]]];
      if (nodes[i].length !== source.length) throw new Error(`tampon d'une autre taille : ${strings[patched.get(i)]}`);
      later.push(() => nodes[i].set(source));
      continue;
    }
    const state = new Array(nodeSizes[i]);
    for (let k = 0; k < state.length; k++) state[k] = read(starts[i] + k);
    if (patched.has(i)) later.push(() => fill(THREE, nodes[i], shape, state, childCounts[i]));
    else fill(THREE, nodes[i], shape, state, childCounts[i]);
  }
  return { extra: nodes[0], nodes, apply: () => { for (const change of later) change(); } };
}
