/*
 * instanceCount — nombre d'instances dessinées. three.js compile et installe le
 * programme d'un maillage visible même à zéro instance : vide, il est masqué.
 */

/**
 * @param {Object} mesh `InstancedMesh`.
 * @param {number} count
 * @param {boolean} [shown] Faux s'il est masqué pour une autre raison (la nuit, par exemple).
 */
export function setInstanceCount(mesh, count, shown = true) {
  mesh.count = count;
  mesh.visible = shown && count > 0;
}
