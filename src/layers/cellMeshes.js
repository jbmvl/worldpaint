/**
 * cellMeshes — un grand maillage fusionné, dessiné par cases.
 *
 * Le bâti et la voirie d'une ville sont chacun un seul maillage de plusieurs
 * centaines de milliers de triangles, qui couvre toute la portée du détail.
 * D'un seul tenant, il part au GPU en entier à chaque image, et une seconde
 * fois dans la carte d'ombres, alors que la caméra n'en voit qu'un secteur et
 * que l'ombre n'en couvre qu'un carré de deux cents mètres.
 *
 * Les triangles sont donc rangés par case du sol dans l'index, et chaque case
 * reçoit son maillage : une plage de l'index et sa sphère englobante, que
 * three.js élague hors champ, caméra comme soleil.
 *
 * Deux décisions à ne pas défaire :
 *
 * - **les cases partagent les tampons.** Sommets et index restent uniques, au
 *   format de `facetBuffers` : seul l'ordre de l'index change, et rien n'est
 *   copié en plus sur le GPU ;
 * - **la case n'est pas une donnée du décor.** Elle ne décide que de ce qui est
 *   envoyé au GPU : la taille et l'origine des cases ne changent pas l'image.
 *
 * Avec un lot de décor (`core/decorLot.js`), chaque lot garde ses cases ; une
 * case tient dans une colonne du sol et sort avec elle, mais les tampons, que
 * les cases d'un lot partagent, ne sont rendus qu'avec la dernière.
 */

import { WHOLE_LOT, columnKey } from '../core/decorLot.js';
import { finishGeneration } from '../core/generationSteps.js';
import { splitByLotSteps } from './lotMeshes.js';
import { drawWithin } from './visibleBlocks.js';

/** Côté d'une case, en mètres : quelques cases dans le carré d'ombre, quelques dizaines dans la portée du détail. Un sous-multiple de `COLUMN_M`. */
export const MESH_CELL_M = 96;
const TRIANGLES_PER_STEP = 4096;

/**
 * Range l'index d'une géométrie par case du sol (centre de chaque triangle) et
 * rend une géométrie par case, aux tampons partagés. À appeler avant l'envoi
 * au GPU : les positions sont relues.
 *
 * @returns {Array<Object>} Géométries de case ; la géométrie reçue ne sert plus.
 */
export function splitByCells(THREE, geometry, cellM = MESH_CELL_M) {
  return finishGeneration(splitByCellsSteps(THREE, geometry, cellM));
}

function* splitByCellsSteps(THREE, geometry, cellM = MESH_CELL_M) {
  const index = geometry.index;
  const positions = geometry.attributes.position.array;
  const source = index.array;
  const triangles = source.length / 3;
  const slotOf = new Map();
  const slots = new Uint16Array(triangles);
  const cells = [];
  let lastKey = NaN;
  let slot = 0;
  for (let t = 0; t < triangles; t++) {
    if (t % TRIANGLES_PER_STEP === TRIANGLES_PER_STEP - 1) yield;
    const a = source[t * 3] * 3;
    const b = source[t * 3 + 1] * 3;
    const c = source[t * 3 + 2] * 3;
    const cx = Math.floor((positions[a] + positions[b] + positions[c]) / (3 * cellM));
    const cz = Math.floor((positions[a + 2] + positions[b + 2] + positions[c + 2]) / (3 * cellM));
    const key = cx * 65536 + cz;
    // Deux triangles voisins dans l'index le sont presque toujours au sol.
    if (key !== lastKey) {
      lastKey = key;
      slot = slotOf.get(key);
      if (slot === undefined) {
        slot = cells.length;
        slotOf.set(key, slot);
        cells.push({ column: columnKey(cx * cellM, cz * cellM), count: 0, start: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
      }
    }
    slots[t] = slot;
    const cell = cells[slot];
    cell.count++;
    grow(cell, positions, a);
    grow(cell, positions, b);
    grow(cell, positions, c);
  }

  let start = 0;
  for (const cell of cells) {
    cell.start = start;
    start += cell.count;
    cell.count = 0;
  }
  const sorted = new source.constructor(source.length);
  for (let t = 0; t < triangles; t++) {
    if (t % TRIANGLES_PER_STEP === TRIANGLES_PER_STEP - 1) yield;
    const cell = cells[slots[t]];
    const to = (cell.start + cell.count++) * 3;
    sorted[to] = source[t * 3];
    sorted[to + 1] = source[t * 3 + 1];
    sorted[to + 2] = source[t * 3 + 2];
  }
  source.set(sorted);

  return cells.map((cell) => {
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
    part.setIndex(index);
    part.setDrawRange(cell.start * 3, cell.count * 3);
    const { min, max } = cell;
    part.boundingSphere = new THREE.Sphere(
      new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2),
      Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2
    );
    part.userData.column = cell.column;
    return part;
  });
}

function grow(cell, positions, at) {
  for (let k = 0; k < 3; k++) {
    const v = positions[at + k];
    if (v < cell.min[k]) cell.min[k] = v;
    if (v > cell.max[k]) cell.max[k] = v;
  }
}

/** Les maillages de case d'une couche, sous un groupe à son nom. */
export class CellMeshes {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.material
   * @param {string} options.name Nom du groupe et de ses maillages.
   * @param {boolean} [options.castShadow]
   * @param {number} [options.visibleM] Distance de la caméra au-delà de laquelle une case ne se dessine pas.
   */
  constructor({ THREE, scene, material, name, castShadow = false, visibleM = Infinity }) {
    this.THREE = THREE;
    this.scene = scene;
    this.material = material;
    this.castShadow = castShadow;
    this.visibleM = visibleM;
    this.group = new THREE.Group();
    this.group.name = name;
    this.group.matrixAutoUpdate = false;
    /** @type {Array<Array<Object>>} maillages affichés, une liste par lot gardé, puis la frange. */
    this.lots = [];
    this._edge = null;
  }

  /** Pose la géométrie d'un lot ; sans lot, elle remplace tout. `null` : rien à poser. */
  set(geometry, lot = WHOLE_LOT) {
    finishGeneration(this.setSteps(geometry, lot));
  }

  /** `set` par étapes : les maillages affichés restent en place jusqu'à la dernière. */
  *setSteps(geometry, lot = WHOLE_LOT) {
    const { THREE, group } = this;
    const { owned, edge } = lot.whole ? { owned: geometry } : geometry ? yield* splitByLotSteps(THREE, geometry, lot) : {};
    const parts = owned ? yield* splitByCellsSteps(THREE, owned) : null;
    const edgeParts = edge ? yield* splitByCellsSteps(THREE, edge) : null;
    if (lot.fresh) {
      for (const meshes of this.lots) this._drop(meshes);
      this.lots = [];
    } else if (lot.released.size) this._release(lot.released);
    if (this._edge) this._drop(this._edge);
    if (parts) this.lots.push(this._add(parts));
    this._edge = edgeParts ? this._add(edgeParts) : null;
    this._attach();
  }

  /** Retire les cases des colonnes que plus aucun lot ne tient. */
  _release(gone) {
    this.lots = this.lots.filter((meshes) => {
      for (const mesh of meshes) if (gone.has(mesh.geometry.userData.column)) this.group.remove(mesh);
      if (meshes.some((mesh) => mesh.parent)) return true;
      this._drop(meshes);
      return false;
    });
  }

  dispose() {
    this.set(null);
  }

  _add(parts) {
    return parts.map((part) => {
      const mesh = new this.THREE.Mesh(part, this.material);
      mesh.name = this.group.name;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = this.castShadow;
      mesh.receiveShadow = true;
      if (Number.isFinite(this.visibleM)) drawWithin(this.THREE, mesh, this.visibleM);
      this.group.add(mesh);
      return mesh;
    });
  }

  _drop(meshes) {
    for (const mesh of meshes) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
  }

  _attach() {
    const { scene, group } = this;
    if (!group.children.length) scene.remove(group);
    else if (!group.parent) scene.add(group);
  }
}
