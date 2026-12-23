/**
 * Mettre à plat un graphe d'objets, et le rebâtir.
 *
 * Une dalle finie est un graphe d'une centaine de milliers d'objets : le clone
 * structuré du navigateur y perdrait les classes et bloquerait l'image. Ici tout
 * tient dans quelques tableaux typés, remplis et relus par étapes.
 *
 * Trois sortes de choses s'y trouvent :
 * - les données (objets, tableaux, `Map`, `Set`, tampons), recopiées telles
 *   quelles, références croisées et cycles compris ;
 * - les **noms** : matières, réglages, fonctions partagés par tout le monde,
 *   jamais recopiés mais retrouvés sous le même nom à la relecture ;
 * - les nœuds three (`Group`, `Mesh`, géométrie, attribut), rebâtis par leur
 *   constructeur, leurs champs internes n'étant pas de simples données.
 *
 * Ce qui n'entre dans aucune des trois lève une erreur qui donne son chemin :
 * une donnée perdue en silence serait un décor faux à la visite suivante.
 */

const NUMBER = 0, STRING = 1, TRUE = 2, FALSE = 3, NULL = 4, UNDEFINED = 5, NODE = 6, NAMED = 7;
const NODES_PER_STEP = 1500;
const TRANSFORM = ['px', 'py', 'pz', 'qx', 'qy', 'qz', 'qw', 'sx', 'sy', 'sz'];
const NODE_KEYS = ['name', 'visible', 'castShadow', 'receiveShadow', 'frustumCulled', 'renderOrder', 'matrixAutoUpdate', 'userData', 'children', ...TRANSFORM];
const MESH_KEYS = [...NODE_KEYS, 'geometry', 'material', 'customDepthMaterial', 'customDistanceMaterial'];
const GEOMETRY_KEYS = ['attributes', 'index', 'groups', 'sphere', 'box', 'userData', 'drawStart', 'drawCount', 'instanceCount'];
const THREE_TYPES = new Set(['#group', '#mesh', '#geometry', '#instanced-geometry', '#attribute', '#instanced-attribute']);
const ATTRIBUTE_KEYS = ['array', 'itemSize', 'normalized', 'gpuType', 'onUploadCallback', 'meshPerAttribute'];

const fromTransform = ({ position: p, quaternion: q, scale: s }) => [p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z];

class Flat {
  constructor() {
    this.kinds = new Uint8Array(1 << 16);
    this.values = new Float64Array(1 << 16);
    this.length = 0;
    this.strings = [];
    this.shapes = [];
    this.nodeShapes = [];
    this.nodeSizes = [];
    this.buffers = [];
    this._strings = new Map();
    this._shapes = new Map();
  }

  push(kind, value) {
    if (this.length === this.kinds.length) {
      const kinds = new Uint8Array(this.length * 2);
      kinds.set(this.kinds);
      this.kinds = kinds;
      const values = new Float64Array(this.length * 2);
      values.set(this.values);
      this.values = values;
    }
    this.kinds[this.length] = kind;
    this.values[this.length++] = value;
  }

  string(text) {
    let i = this._strings.get(text);
    if (i === undefined) this._strings.set(text, i = this.strings.push(text) - 1);
    return i;
  }

  shape(type, keys) {
    const id = `${type}\n${keys.join('\n')}`;
    let i = this._shapes.get(id);
    if (i === undefined) this._shapes.set(id, i = this.shapes.push({ type, keys }) - 1);
    return i;
  }

  sealed() {
    return {
      kinds: this.kinds.slice(0, this.length),
      values: this.values.slice(0, this.length),
      strings: this.strings,
      shapes: this.shapes,
      nodeShapes: Uint32Array.from(this.nodeShapes),
      nodeSizes: Uint32Array.from(this.nodeSizes),
      buffers: this.buffers,
    };
  }
}

/** Ce qu'un objet three a d'essentiel ; `null` pour une donnée ordinaire. */
function describeThree(o) {
  if (o.isObject3D) {
    if (!o.isGroup && !(o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh) && o.type !== 'Object3D') return undefined;
    if (Object.hasOwn(o, 'onBeforeRender') || Object.hasOwn(o, 'onAfterRender')) return undefined;
    const common = [o.name, o.visible, o.castShadow, o.receiveShadow, o.frustumCulled, o.renderOrder, o.matrixAutoUpdate, o.userData, o.children, ...fromTransform(o)];
    return o.isMesh
      ? { type: '#mesh', keys: MESH_KEYS, values: [...common, o.geometry, o.material, o.customDepthMaterial, o.customDistanceMaterial] }
      : { type: '#group', keys: NODE_KEYS, values: common };
  }
  if (o.isBufferGeometry) {
    const { boundingSphere: s, boundingBox: b } = o;
    return {
      type: o.isInstancedBufferGeometry ? '#instanced-geometry' : '#geometry', keys: GEOMETRY_KEYS,
      values: [
        { ...o.attributes }, o.index, o.groups,
        s ? [s.center.x, s.center.y, s.center.z, s.radius] : null,
        b ? [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z] : null,
        o.userData, o.drawRange.start, o.drawRange.count, o.isInstancedBufferGeometry ? o.instanceCount : null,
      ],
    };
  }
  if (o.isBufferAttribute) {
    const upload = Object.hasOwn(o, 'onUploadCallback') ? o.onUploadCallback : null;
    return { type: o.isInstancedBufferAttribute ? '#instanced-attribute' : '#attribute', keys: ATTRIBUTE_KEYS, values: [o.array, o.itemSize, o.normalized, o.gpuType, upload, o.meshPerAttribute ?? null] };
  }
  return null;
}

/**
 * @param {Object} root
 * @param {Object} options
 * @param {Map<Object|Function, string>} options.names Ce qui se retrouve par son nom.
 * @param {Map<Object, {type: string, derived?: Object<string, Function>}>} options.classes
 *        Par prototype. `derived` : champs qui se recalculent, jamais gardés,
 *        et la valeur neuve à leur rendre.
 * @returns {Generator<void, Object>} Les tableaux à plat, clonables tels quels.
 *          Les tampons y sont **partagés** avec le graphe : cloner avant de les changer.
 */
export function* encodeSteps(root, { names, classes }) {
  const flat = new Flat();
  const indexOf = new Map([[root, 0]]);
  const queue = [root];
  /** D'où vient chaque nœud, pour nommer le fautif : parent, clé. */
  const cameFrom = [null];
  const pathOf = (i, key) => {
    const parts = [key];
    for (let at = i; cameFrom[at]; at = cameFrom[at][0]) parts.unshift(cameFrom[at][1]);
    return parts.join('.');
  };
  const write = (value, i, key) => {
    switch (typeof value) {
      case 'number': return flat.push(NUMBER, value);
      case 'string': return flat.push(STRING, flat.string(value));
      case 'boolean': return flat.push(value ? TRUE : FALSE, 0);
      case 'undefined': return flat.push(UNDEFINED, 0);
      default:
    }
    if (value === null) return flat.push(NULL, 0);
    const name = names.get(value);
    if (name !== undefined) return flat.push(NAMED, flat.string(name));
    if (typeof value !== 'object') throw new Error(`${typeof value} sans nom : ${pathOf(i, key)}`);
    let node = indexOf.get(value);
    if (node === undefined) {
      indexOf.set(value, node = queue.push(value) - 1);
      cameFrom.push([i, key]);
    }
    return flat.push(NODE, node);
  };
  const open = (type, keys, size) => {
    flat.nodeShapes.push(flat.shape(type, keys));
    flat.nodeSizes.push(size);
  };

  for (let i = 0; i < queue.length; i++) {
    if (i % NODES_PER_STEP === NODES_PER_STEP - 1) yield;
    const o = queue[i];
    queue[i] = null;
    if (ArrayBuffer.isView(o)) {
      open('#buffer', [], 1);
      flat.push(NUMBER, flat.buffers.push(o) - 1);
    } else if (Array.isArray(o)) {
      open('#array', [], o.length);
      for (let k = 0; k < o.length; k++) write(o[k], i, k);
    } else if (o instanceof Map) {
      open('#map', [], o.size * 2);
      for (const [k, v] of o) { write(k, i, 'clé'); write(v, i, String(k)); }
    } else if (o instanceof Set) {
      open('#set', [], o.size);
      for (const v of o) write(v, i, 'élément');
    } else {
      const three = describeThree(o);
      if (three === undefined) throw new Error(`nœud three non pris en charge : ${pathOf(i, o.type)}`);
      if (three) {
        open(three.type, three.keys, three.keys.length);
        for (let k = 0; k < three.keys.length; k++) write(three.values[k], i, three.keys[k]);
        continue;
      }
      const proto = Object.getPrototypeOf(o);
      const known = classes.get(proto);
      const type = proto === Object.prototype ? '#object' : proto === null ? '#bare' : known?.type;
      if (!type) throw new Error(`classe inconnue ${proto.constructor?.name} : ${pathOf(i, '')}`);
      const derived = known?.derived;
      const keys = derived ? Object.keys(o).filter((key) => !(key in derived)) : Object.keys(o);
      open(type, keys, keys.length);
      for (const key of keys) write(o[key], i, key);
    }
  }
  return flat.sealed();
}

function create(THREE, type, protos) {
  switch (type) {
    case '#array': return [];
    case '#map': return new Map();
    case '#set': return new Set();
    case '#object': return {};
    case '#bare': return Object.create(null);
    case '#group': return new THREE.Group();
    case '#mesh': return new THREE.Mesh(undefined, null);
    case '#geometry': return new THREE.BufferGeometry();
    case '#instanced-geometry': return new THREE.InstancedBufferGeometry();
    case '#attribute': return new THREE.BufferAttribute(new Uint8Array(0), 1);
    case '#instanced-attribute': return new THREE.InstancedBufferAttribute(new Uint8Array(0), 1);
    default: {
      const known = protos.get(type);
      if (!known) throw new Error(`classe inconnue à la relecture : ${type}`);
      const o = Object.create(known.proto);
      for (const key in known.derived) o[key] = known.derived[key]();
      return o;
    }
  }
}

function fillThree(THREE, o, type, v) {
  if (o.isBufferAttribute) {
    [o.array, o.itemSize, o.normalized, o.gpuType] = v;
    o.count = o.array.length / o.itemSize;
    if (v[4]) o.onUpload(v[4]);
    if (v[5]) o.meshPerAttribute = v[5];
  } else if (o.isBufferGeometry) {
    const [attributes, index, groups, sphere, box, userData, start, count, instanceCount] = v;
    o.attributes = attributes;
    o.index = index;
    o.groups = groups;
    if (sphere) o.boundingSphere = new THREE.Sphere(new THREE.Vector3(sphere[0], sphere[1], sphere[2]), sphere[3]);
    if (box) o.boundingBox = new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5]));
    o.userData = userData;
    o.setDrawRange(start, count);
    if (instanceCount !== null) o.instanceCount = instanceCount;
  } else {
    [o.name, o.visible, o.castShadow, o.receiveShadow, o.frustumCulled, o.renderOrder, o.matrixAutoUpdate, o.userData] = v;
    for (const child of v[8]) { child.parent = o; o.children.push(child); }
    o.position.set(v[9], v[10], v[11]);
    o.quaternion.set(v[12], v[13], v[14], v[15]);
    o.scale.set(v[16], v[17], v[18]);
    if (type === '#mesh') {
      o.geometry = v[19];
      o.material = v[20];
      if (v[21]) o.customDepthMaterial = v[21];
      if (v[22]) o.customDistanceMaterial = v[22];
    }
  }
}

/**
 * @param {Object} flat Rendu par `encodeSteps`.
 * @param {Object} options
 * @param {Object} options.THREE
 * @param {Map<string, Object|Function>} options.named Nom → objet partagé.
 * @param {Map<string, {proto: Object, derived?: Object<string, Function>}>} options.protos Par nom de classe.
 * @returns {Generator<void, Object>} La racine.
 */
export function* decodeSteps(flat, { THREE, named, protos }) {
  const { kinds, values, strings, shapes, nodeShapes, nodeSizes, buffers } = flat;
  const total = nodeShapes.length;
  const nodes = new Array(total);
  const starts = new Uint32Array(total);
  let at = 0;
  for (let i = 0; i < total; i++) {
    if (i % NODES_PER_STEP === NODES_PER_STEP - 1) yield;
    starts[i] = at;
    const { type } = shapes[nodeShapes[i]];
    nodes[i] = type === '#buffer' ? buffers[values[at]] : create(THREE, type, protos);
    at += nodeSizes[i];
  }
  const read = (k) => {
    const value = values[k];
    switch (kinds[k]) {
      case NUMBER: return value;
      case STRING: return strings[value];
      case TRUE: return true;
      case FALSE: return false;
      case NULL: return null;
      case UNDEFINED: return undefined;
      case NODE: return nodes[value];
      default: {
        const found = named.get(strings[value]);
        if (found === undefined) throw new Error(`nom inconnu à la relecture : ${strings[value]}`);
        return found;
      }
    }
  };
  // Des feuilles vers la racine : un nœud three lit ses enfants déjà remplis.
  for (let i = total - 1; i >= 0; i--) {
    if (i % NODES_PER_STEP === 0) yield;
    const { type, keys } = shapes[nodeShapes[i]];
    const o = nodes[i];
    const from = starts[i];
    const size = nodeSizes[i];
    if (type === '#buffer') continue;
    if (type === '#array') for (let k = 0; k < size; k++) o.push(read(from + k));
    else if (type === '#map') for (let k = 0; k < size; k += 2) o.set(read(from + k), read(from + k + 1));
    else if (type === '#set') for (let k = 0; k < size; k++) o.add(read(from + k));
    else if (THREE_TYPES.has(type)) {
      const v = new Array(size);
      for (let k = 0; k < size; k++) v[k] = read(from + k);
      fillThree(THREE, o, type, v);
    } else for (let k = 0; k < size; k++) o[keys[k]] = read(from + k);
  }
  return nodes[0];
}
