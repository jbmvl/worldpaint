/**
 * lotMeshes — une géométrie balayée, tenue de lot en lot.
 *
 * Une couche verse ses rubans, ses murs ou ses rails dans un seul maillage. Un
 * lot de décor (`core/decorLot.js`) n'en bâtit qu'une part, un peu plus large
 * que ce qu'il montre : ses triangles sont triés ici, avant l'envoi au GPU, et
 * leur maillage s'ajoute à ceux des lots gardés.
 *
 * Quatre décisions à ne pas défaire :
 *
 * - **un triangle est au lot qui tient son centre**, jamais coupé : le lot
 *   voisin a fait le même calcul et garde, lui, l'autre côté ;
 * - **les sommets sont recopiés.** Ceux de la marge resteraient sinon en
 *   mémoire tant que le lot vit ;
 * - **la frange est un maillage à part**, jeté dès le lot suivant ;
 * - **une colonne rendue se masque**, le maillage part quand il n'en a plus : ses
 *   tampons ne se relisent pas après l'envoi.
 *
 * Sans lot (`WHOLE_LOT`), le maillage est unique et change de géométrie.
 */

import { WHOLE_LOT, columnKey } from '../core/decorLot.js';
import { finishGeneration } from '../core/generationSteps.js';
import { releaseAfterUpload } from './facetBuffers.js';
import { blocksInOrder, drawVisibleBlocks, setBlocks, setBlocksInOrder } from './visibleBlocks.js';

const TRIANGLES_PER_STEP = 4096;

/**
 * Trie les triangles d'une géométrie de lot. À appeler avant l'envoi au GPU.
 *
 * @returns {{owned: Object|null, edge: Object|null}} La part acquise, rangée par
 *          colonne (`userData.columns`), et la frange. La géométrie reçue ne sert plus.
 */
export function* splitByLotSteps(THREE, geometry, lot) {
  const positions = geometry.attributes.position.array;
  const index = geometry.index?.array;
  const triangles = (index ? index.length : positions.length / 3) / 3;
  const corner = index ? (i) => index[i] : (i) => i;
  const columns = new Map();
  const edge = [];
  for (let t = 0; t < triangles; t++) {
    if (t % TRIANGLES_PER_STEP === TRIANGLES_PER_STEP - 1) yield;
    const a = corner(t * 3) * 3, b = corner(t * 3 + 1) * 3, c = corner(t * 3 + 2) * 3;
    const x = (positions[a] + positions[b] + positions[c]) / 3;
    const z = (positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3;
    if (lot.owns(x, z)) {
      const key = columnKey(x, z);
      const list = columns.get(key);
      if (list) list.push(t);
      else columns.set(key, [t]);
    } else if (lot.fringe && lot.shows(x, z)) edge.push(t);
  }
  yield;
  const owned = yield* extractSteps(THREE, geometry, corner, [...columns.values()]);
  if (owned) {
    let end = 0;
    owned.userData.columns = [...columns].map(([key, list]) => ({ key, start: end, end: (end += list.length * 3) }));
  }
  return { owned, edge: yield* extractSteps(THREE, geometry, corner, [edge]) };
}

/** Une géométrie neuve faite de ces triangles, dans l'ordre donné, aux seuls sommets qu'ils citent. */
function* extractSteps(THREE, geometry, corner, lists) {
  let length = 0;
  for (const list of lists) length += list.length * 3;
  if (!length) return null;
  const slotOf = new Uint32Array(geometry.attributes.position.array.length / 3); // rang + 1, 0 : pas encore cité
  const slots = new Uint32Array(length);
  const sources = [];
  let k = 0;
  for (const list of lists) {
    for (const t of list) {
      if (k % (TRIANGLES_PER_STEP * 3) === 0 && k) yield;
      for (let i = t * 3; i < t * 3 + 3; i++) {
        const source = corner(i);
        if (!slotOf[source]) slotOf[source] = sources.push(source);
        slots[k++] = slotOf[source] - 1;
      }
    }
  }
  const part = new THREE.BufferGeometry();
  part.name = geometry.name;
  for (const [name, { array, itemSize, normalized }] of Object.entries(geometry.attributes)) {
    const copy = new array.constructor(sources.length * itemSize);
    for (let v = 0, at = 0; v < sources.length; v++) {
      for (let j = 0, from = sources[v] * itemSize; j < itemSize; j++) copy[at++] = array[from + j];
    }
    part.setAttribute(name, new THREE.BufferAttribute(copy, itemSize, normalized));
    yield;
  }
  part.setIndex(new THREE.BufferAttribute(sources.length > 65535 ? slots : Uint16Array.from(slots), 1));
  return releaseAfterUpload(part);
}

/** Les blocs d'une part acquise : aucun ne chevauche deux colonnes, pour qu'une colonne se masque seule. */
function setColumnBlocks(geometry) {
  const { index, attributes, userData: { columns } } = geometry;
  const starts = [0];
  const boxes = [];
  for (const column of columns) {
    column.block = starts.length - 1;
    const part = blocksInOrder({ index: { array: index.array.subarray(column.start, column.end) }, attributes });
    for (let b = 1; b < part.starts.length; b++) starts.push(column.start + part.starts[b]);
    boxes.push(...part.boxes);
    column.blockEnd = starts.length - 1;
  }
  setBlocks(geometry, { starts: Uint32Array.from(starts), boxes: Float32Array.from(boxes) });
  geometry.userData.blocks.ends = Uint32Array.from(starts.slice(1));
  return geometry;
}

export class LotMeshes {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.parent Scène ou groupe qui reçoit les maillages.
   * @param {Object} options.material
   * @param {string} options.name
   * @param {number} [options.renderOrder]
   * @param {boolean} [options.castShadow]
   * @param {boolean} [options.receiveShadow]
   * @param {number} [options.visibleM] Distance de la caméra au-delà de laquelle un bloc ne se dessine pas.
   */
  constructor({ THREE, parent, material, name, renderOrder = 0, castShadow = false, receiveShadow = false, visibleM = Infinity }) {
    Object.assign(this, { THREE, parent, material, name, renderOrder, castShadow, receiveShadow, visibleM });
    /** @type {Array<Object>} maillages affichés, frange comprise. */
    this.meshes = [];
    this._edge = null;
  }

  /** Pose la géométrie d'un lot ; `null` : le lot n'en a pas. */
  put(geometry, lot = WHOLE_LOT) {
    finishGeneration(this.putSteps(geometry, lot));
  }

  /** `put` par étapes : l'affichage ne change qu'à la dernière. */
  *putSteps(geometry, lot = WHOLE_LOT) {
    if (lot.whole) {
      if (geometry) setBlocksInOrder(geometry);
      const [kept, ...others] = this.meshes;
      this._edge = null;
      for (const mesh of others) this._remove(mesh);
      if (!geometry) {
        if (kept) this._remove(kept);
      } else if (kept) {
        kept.geometry.dispose();
        kept.geometry = geometry;
      } else this._add(geometry);
      return;
    }
    const { owned, edge } = geometry ? yield* splitByLotSteps(this.THREE, geometry, lot) : {};
    if (owned) setColumnBlocks(owned);
    if (edge) setBlocksInOrder(edge);
    if (lot.fresh) for (const mesh of [...this.meshes]) this._remove(mesh);
    else {
      if (this._edge) this._remove(this._edge);
      if (lot.released.size) this._release(lot.released);
    }
    if (owned) this._add(owned);
    this._edge = edge ? this._add(edge) : null;
  }

  /** Masque les colonnes que plus aucun lot ne tient, et rend les maillages vidés. */
  _release(gone) {
    for (const mesh of [...this.meshes]) {
      const { columns, blocks } = mesh.geometry.userData;
      if (!columns) continue;
      const left = columns.filter(({ key, block, blockEnd }) => {
        if (!gone.has(key)) return true;
        for (let b = block; b < blockEnd; b++) blocks.ends[b] = blocks.starts[b];
        return false;
      });
      if (left.length) mesh.geometry.userData.columns = left;
      else this._remove(mesh);
    }
  }

  dispose() {
    this.put(null);
  }

  _add(geometry) {
    const mesh = new this.THREE.Mesh(geometry, this.material);
    drawVisibleBlocks(this.THREE, mesh, { visibleM: this.visibleM });
    mesh.name = this.name;
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = this.castShadow;
    mesh.receiveShadow = this.receiveShadow;
    mesh.renderOrder = this.renderOrder;
    mesh.updateMatrix();
    this.parent.add(mesh);
    this.meshes.push(mesh);
    return mesh;
  }

  _remove(mesh) {
    this.parent.remove(mesh);
    mesh.geometry.dispose();
    this.meshes.splice(this.meshes.indexOf(mesh), 1);
  }
}
