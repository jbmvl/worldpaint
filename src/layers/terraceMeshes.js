/*
 * Tables de terrasse : la même pièce posée des centaines de fois autour des
 * cafés d'un centre-ville. Un `InstancedMesh` par modèle et par case de
 * `MESH_CELL_M` : une table coûte une matrice, pas ses mille sommets recopiés
 * dans le tampon du bâti, et une case hors champ ou hors de l'ombre n'est pas
 * dessinée. Une table n'est jamais mise en lumière (`landmarkFloodlight`) :
 * le matériau ordinaire suffit.
 */
import { createFacetBuffer, facetGeometry, pushValues } from './facetBuffers.js';
import { MESH_CELL_M } from './cellMeshes.js';
import { markFloodlit } from '../materials/landmarkFloodlight.js';
import { sinkFarAway } from '../materials/farSink.js';

/** Profondeur qui enfouit une table et ses assises, en mètres. */
const TABLE_SINK_M = 1;

export class TerraceMeshes {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {(dressed:boolean) => Object} options.buildKit La table, dressée ou nue, en `Kit`.
   */
  constructor({ THREE, scene, buildKit }) {
    this.THREE = THREE;
    this.scene = scene;
    this.buildKit = buildKit;
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    sinkFarAway(this.material, 'terraces', TABLE_SINK_M);
    this.geometries = new Map();
    this.group = new THREE.Group();
    this.group.name = 'building-terraces';
    this.group.matrixAutoUpdate = false;
  }

  /** Remplace les tables affichées par `tables` (`{x, y, z, kind}`). */
  set(tables) {
    const { THREE, group } = this;
    const cells = new Map();
    for (const table of tables) {
      const dressed = table.kind === 'restaurant';
      const key = `${Math.floor(table.x / MESH_CELL_M)}:${Math.floor(table.z / MESH_CELL_M)}:${dressed}`;
      let cell = cells.get(key);
      if (!cell) cells.set(key, (cell = { dressed, tables: [] }));
      cell.tables.push(table);
    }

    this._clear();
    const matrix = new THREE.Matrix4();
    for (const cell of cells.values()) {
      const mesh = new THREE.InstancedMesh(this._geometry(cell.dressed), this.material, cell.tables.length);
      cell.tables.forEach((table, i) => mesh.setMatrixAt(i, matrix.makeTranslation(table.x, table.y, table.z)));
      mesh.computeBoundingSphere();
      mesh.name = group.name;
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (!cells.size) this.scene.remove(group);
    else if (!group.parent) this.scene.add(group);
  }

  /** Même encodage que le bâti : la teinte d'une table ne dépend pas de la façon de la dessiner. */
  _geometry(dressed) {
    let geometry = this.geometries.get(dressed);
    if (!geometry) {
      const kit = this.buildKit(dressed);
      const buffer = createFacetBuffer();
      pushValues(buffer.positions, kit.positions);
      pushValues(buffer.normals, kit.normals);
      pushValues(buffer.colors, kit.colors);
      markFloodlit(buffer.colors.data, buffer.colors.length, []);
      this.geometries.set(dressed, (geometry = facetGeometry(this.THREE, buffer)));
    }
    return geometry;
  }

  _clear() {
    for (const mesh of this.group.children) mesh.dispose();
    this.group.clear();
  }

  dispose() {
    this._clear();
    this.scene.remove(this.group);
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
    this.material.dispose();
  }
}
