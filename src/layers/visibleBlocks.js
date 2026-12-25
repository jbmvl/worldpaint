/**
 * visibleBlocks — un maillage d'un seul tenant dont seuls les blocs vus partent au GPU.
 *
 * Une tuile de sol, la nappe du lointain ou une voie couvrent bien plus que le
 * champ : three.js n'élague que des maillages entiers. Ici le maillage reste
 * unique, son index est décrit par blocs (une plage, une boîte), et chaque
 * passe — image ou ombre, chacune avec son propre champ — ne tire que les
 * plages dont la boîte touche ce champ.
 *
 * Trois décisions à ne pas défaire :
 *
 * - **un seul maillage.** L'ordre entre objets, `renderOrder` et les bornes que
 *   lisent les autres couches ne changent pas ; `cellMeshes`, lui, en fait un
 *   par case et suppose que l'ordre des triangles est indifférent ;
 * - **`blocksInOrder` ne range rien.** Les surfaces coplanaires d'une voirie se
 *   départagent par l'ordre de l'index : on le découpe tel quel ;
 * - **une plage est un appel de dessin.** Un trou n'est sauté que s'il épargne
 *   `minSkip` éléments, et `maxRanges` borne les appels d'un maillage : au-delà,
 *   on dessine les plus petits trous.
 *
 * Des exemplaires instanciés suivent la même règle, sans que leur tampon bouge
 * (`drawVisibleInstances`) : l'image et l'ombre y lisent chacune leurs plages.
 *
 * Les blocs vivent sur la géométrie (`userData.blocks`) : la remplacer sur le
 * maillage suffit, le crochet lit celle qu'on dessine. Sans blocs, ou dans un
 * mode que le tirage par plages ne sait pas rendre, le maillage part entier.
 */

/** Trou, en triangles, sous lequel un appel de plus coûte davantage que ce qu'il épargne. */
export const MIN_SKIP_TRIANGLES = 700;
/** Appels de dessin d'un maillage, au plus. */
export const MAX_RANGES = 4;

/**
 * Blocs carrés d'une grille de `n` × `n` mailles, rangés en Z : deux blocs
 * voisins au sol le sont presque toujours dans l'index, donc un secteur du
 * champ tient en peu de plages.
 * @returns {Int32Array} `i0, j0, i1, j1` par bloc, bornes hautes exclues.
 */
export function gridBlocks(n, size) {
  const across = Math.ceil(n / size);
  let span = 1;
  while (span < across) span *= 2;
  const blocks = new Int32Array(across * across * 4);
  let k = 0;
  for (let rank = 0; rank < span * span; rank++) {
    let bi = 0;
    let bj = 0;
    for (let bit = 0; 1 << bit < span; bit++) {
      bi |= ((rank >> (2 * bit)) & 1) << bit;
      bj |= ((rank >> (2 * bit + 1)) & 1) << bit;
    }
    if (bi >= across || bj >= across) continue;
    blocks[k++] = bi * size;
    blocks[k++] = bj * size;
    blocks[k++] = Math.min(n, (bi + 1) * size);
    blocks[k++] = Math.min(n, (bj + 1) * size);
  }
  return blocks;
}

/**
 * Boîtes des blocs d'une grille, lues aux sommets.
 * @param {Int32Array} blocks `gridBlocks`.
 * @param {number} side Sommets par ligne.
 * @param {Float32Array} positions
 * @param {number} [reach] Déplacement d'un sommet par le shader, dans tous les sens, en mètres.
 * @param {number} [rise] Le même, vers le haut seulement.
 */
export function gridBoxes(blocks, side, positions, reach = 0, rise = 0) {
  const boxes = new Float32Array((blocks.length / 4) * 6);
  for (let b = 0; b < blocks.length / 4; b++) {
    const box = emptyBox();
    for (let j = blocks[b * 4 + 1]; j <= blocks[b * 4 + 3]; j++) {
      const row = j * side;
      for (let i = blocks[b * 4]; i <= blocks[b * 4 + 2]; i++) grow(box, positions, (row + i) * 3);
    }
    putBox(boxes, b, box, reach, rise);
  }
  return boxes;
}

/**
 * Découpe une géométrie **sans la ranger**, indexée ou non : un bloc se ferme
 * quand il devient trop long ou trop étendu. Une couche verse ses voies l'une
 * après l'autre, ses triangles consécutifs sont donc voisins au sol.
 * À appeler avant l'envoi au GPU : les positions sont relues.
 */
export function blocksInOrder(geometry, { extentM = 48, maxTriangles = 256, reach = 0, rise = 0 } = {}) {
  const index = geometry.index?.array;
  const positions = geometry.attributes.position.array;
  const length = index ? index.length : positions.length / 3;
  const starts = [0];
  const closed = [];
  const triangle = emptyBox();
  let box = emptyBox();
  for (let i = 0; i < length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = positions[(index ? index[i] : i) * 3 + k];
      const b = positions[(index ? index[i + 1] : i + 1) * 3 + k];
      const c = positions[(index ? index[i + 2] : i + 2) * 3 + k];
      triangle[k] = Math.min(a, b, c);
      triangle[k + 3] = Math.max(a, b, c);
    }
    box = joined(box, triangle, i - starts[starts.length - 1] < maxTriangles * 3, extentM, closed, starts, i);
  }
  return closeBlocks(box, closed, starts, length, reach, rise);
}

/**
 * Le même découpage pour des exemplaires : `starts` compte des instances, dans
 * l'ordre où la couche les a posées.
 * @param {Object} mesh `InstancedMesh` aux matrices déjà écrites.
 * @param {number} [reach] Déplacement d'un sommet par le shader, en mètres de scène.
 * @param {number} [rise] Le même, vers le haut seulement.
 * @param {number} [slack] Marge autour de la géométrie, dans son repère : ses autres niveaux de détail.
 * @param {ArrayLike<number>} [cells] Case de chaque exemplaire, déjà rangés par case : un bloc par case.
 */
export function instanceBlocks(mesh, { extentM = 48, maxTriangles = 512, reach = 0, rise = 0, slack = 0, cells = null } = {}) {
  const { geometry, count } = mesh;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const each = Math.max(1, Math.floor(maxTriangles / trianglesOf(geometry)));
  const { min, max } = geometry.boundingBox;
  const [cx, cy, cz] = [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
  const [hx, hy, hz] = [(max.x - min.x) / 2 + slack, (max.y - min.y) / 2 + slack, (max.z - min.z) / 2 + slack];
  const m = mesh.instanceMatrix.array;
  const starts = [0];
  const closed = [];
  const one = emptyBox();
  let box = emptyBox();
  for (let i = 0, at = 0; i < count; i++, at += 16) {
    // La boîte de la boîte transformée, sans passer par ses huit coins.
    for (let k = 0; k < 3; k++) {
      const a = m[at + k];
      const b = m[at + 4 + k];
      const c = m[at + 8 + k];
      const middle = a * cx + b * cy + c * cz + m[at + 12 + k];
      const half = Math.abs(a) * hx + Math.abs(b) * hy + Math.abs(c) * hz;
      one[k] = middle - half;
      one[k + 3] = middle + half;
    }
    const room = cells ? cells[i] === cells[i - 1] : i - starts[starts.length - 1] < each;
    box = joined(box, one, room, cells ? Infinity : extentM, closed, starts, i);
  }
  return closeBlocks(box, closed, starts, count, reach, rise);
}

export function trianglesOf(geometry) {
  return (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
}

/** Ajoute `part` au bloc ouvert, ou le ferme en `at` et en ouvre un autre. */
function joined(box, part, room, extentM, closed, starts, at) {
  if (at > starts[starts.length - 1]) {
    const wide = (k) => Math.max(box[k + 3], part[k + 3]) - Math.min(box[k], part[k]);
    if (!room || wide(0) > extentM || wide(2) > extentM) {
      closed.push(box);
      starts.push(at);
      box = emptyBox();
    }
  }
  for (let k = 0; k < 3; k++) {
    if (part[k] < box[k]) box[k] = part[k];
    if (part[k + 3] > box[k + 3]) box[k + 3] = part[k + 3];
  }
  return box;
}

function closeBlocks(box, closed, starts, end, reach, rise) {
  if (end) {
    closed.push(box);
    starts.push(end);
  }
  const boxes = new Float32Array(closed.length * 6);
  closed.forEach((b, i) => putBox(boxes, i, b, reach, rise));
  return { starts: Uint32Array.from(starts), boxes };
}

function emptyBox() {
  return [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
}

function grow(box, positions, at) {
  for (let k = 0; k < 3; k++) {
    const v = positions[at + k];
    if (v < box[k]) box[k] = v;
    if (v > box[k + 3]) box[k + 3] = v;
  }
}

function putBox(boxes, b, box, reach, rise) {
  for (let k = 0; k < 3; k++) {
    boxes[b * 6 + k] = box[k] - reach;
    boxes[b * 6 + k + 3] = box[k + 3] + reach;
  }
  boxes[b * 6 + 4] += rise;
}

/**
 * Plages à dessiner, dans l'ordre : les blocs dont la boîte touche le champ,
 * fondus par-dessus les trous qui ne valent pas un appel. Un bloc douteux est
 * dessiné : la boîte est jugée plan par plan.
 *
 * @param {{starts: ArrayLike<number>, boxes: Float32Array, ends?: ArrayLike<number>}} blocks
 *        `ends` : fin de ce qui se dessine d'un bloc, quand il n'est montré qu'en partie.
 * @param {Array<{normal: {x, y, z}, constant: number}>} planes Six plans, vers l'intérieur.
 * @param {number[]} out Reçoit `début, fin` par plage.
 * @returns {number} Nombre de plages.
 */
export function visibleRanges({ starts, boxes, ends = null }, planes, out, minSkip, maxRanges) {
  out.length = 0;
  for (let b = 0; b < starts.length - 1; b++) {
    const end = ends ? ends[b] : starts[b + 1];
    if (end === starts[b] || outside(boxes, b * 6, planes)) continue;
    if (out.length && starts[b] - out[out.length - 1] < minSkip) out[out.length - 1] = end;
    else out.push(starts[b], end);
  }
  while (out.length / 2 > maxRanges) {
    let least = 1;
    for (let r = 3; r < out.length - 1; r += 2) if (out[r + 1] - out[r] < out[least + 1] - out[least]) least = r;
    out.splice(least, 2);
  }
  return out.length / 2;
}

function outside(boxes, at, planes) {
  for (let p = 0; p < planes.length; p++) {
    const { normal, constant } = planes[p];
    const x = normal.x > 0 ? boxes[at + 3] : boxes[at];
    const y = normal.y > 0 ? boxes[at + 4] : boxes[at + 1];
    const z = normal.z > 0 ? boxes[at + 5] : boxes[at + 2];
    if (normal.x * x + normal.y * y + normal.z * z + constant < 0) return true;
  }
  return false;
}

/** Un double-face transparent se rend en deux passes sous un seul crochet : pas de plages. */
const drawnWhole = (renderer, material) => !renderer.isWebGLRenderer || material.wireframe
  || (material.transparent && material.side === 2 && !material.forceSinglePass);

/**
 * Pose sur `mesh` le tirage par blocs, image et ombre. La première plage passe
 * par `drawRange`, donc par three.js ; les suivantes la suivent aussitôt,
 * programme, tampons et uniformes encore liés.
 */
export function drawVisibleBlocks(THREE, mesh, { minSkip = MIN_SKIP_TRIANGLES, maxRanges = MAX_RANGES } = {}) {
  const ranges = [];
  const inField = fieldOf(THREE, mesh);
  let count = 0;
  return hook(mesh, {
    before(renderer, camera, geometry, material) {
      const blocks = geometry.userData.blocks;
      if (!blocks || drawnWhole(renderer, material)) return;
      count = visibleRanges(blocks, inField(camera), ranges, minSkip * 3, maxRanges);
      // Une longueur négative et three.js n'émet aucun appel.
      if (count) geometry.setDrawRange(ranges[0], ranges[1] - ranges[0]);
      else geometry.setDrawRange(0, -1);
    },
    after(renderer, geometry, material) {
      const blocks = geometry.userData.blocks;
      if (!blocks || drawnWhole(renderer, material)) return;
      for (let r = 1; r < count; r++) draw(renderer, geometry, blocks, ranges[r * 2], ranges[r * 2 + 1] - ranges[r * 2], 0);
      geometry.setDrawRange(0, Infinity);
    },
  });
}

/**
 * Le même tirage pour un `InstancedMesh`, dont les blocs (`setInstanceBlocks`)
 * comptent des exemplaires. Le tampon n'est ni rangé ni réécrit : three.js lie
 * tout mais ne tire rien (`count` nul), puis chaque plage relit les attributs
 * d'instance à partir de son premier exemplaire.
 */
export function drawVisibleInstances(THREE, mesh, { minSkip = MIN_SKIP_TRIANGLES, maxRanges = MAX_RANGES } = {}) {
  const ranges = [];
  const inField = fieldOf(THREE, mesh);
  let count = 0;
  let all = -1;
  return hook(mesh, {
    before(renderer, camera, geometry, material) {
      const blocks = mesh.userData.blocks;
      if (!blocks || drawnWhole(renderer, material)) return;
      count = visibleRanges(blocks, inField(camera), ranges, minSkip / trianglesOf(geometry), maxRanges);
      // Tout est vu : three.js tire seul.
      if (count === 1 && ranges[0] === 0 && ranges[1] === mesh.count) return;
      all = mesh.count;
      mesh.count = 0;
    },
    after(renderer, geometry, material) {
      if (all < 0) return;
      mesh.count = all;
      all = -1;
      if (!count) return;
      const gl = renderer.getContext();
      const places = renderer.properties.get(material).currentProgram.getAttributes();
      const feeds = [];
      for (const [name, attribute] of [['instanceMatrix', mesh.instanceMatrix], ['instanceColor', mesh.instanceColor]]) {
        if (!attribute || !places[name]) continue;
        const { location, locationSize } = places[name];
        feeds.push({ location, locationSize, stride: attribute.itemSize * 4, buffer: gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING) });
      }
      const from = (first) => {
        for (const { location, locationSize, stride, buffer } of feeds) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          const row = stride / locationSize;
          for (let k = 0; k < locationSize; k++) gl.vertexAttribPointer(location + k, row / 4, gl.FLOAT, false, stride, first * stride + k * row);
        }
      };
      for (let r = 0; r < count; r++) {
        from(ranges[r * 2]);
        draw(renderer, geometry, mesh.userData.blocks, 0, trianglesOf(geometry) * 3, ranges[r * 2 + 1] - ranges[r * 2]);
      }
      // three.js garde ces pointeurs pour acquis au prochain dessin.
      from(0);
    },
  });
}

/** Un appel, programme et tampons déjà liés ; `instances` nul : maillage simple. */
function draw(renderer, geometry, { wide }, first, length, instances) {
  const gl = renderer.getContext();
  const type = wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
  const offset = first * (wide ? 4 : 2);
  if (geometry.index) {
    if (instances) gl.drawElementsInstanced(gl.TRIANGLES, length, type, offset, instances);
    else gl.drawElements(gl.TRIANGLES, length, type, offset);
  } else if (instances) gl.drawArraysInstanced(gl.TRIANGLES, first, length, instances);
  else gl.drawArrays(gl.TRIANGLES, first, length);
  renderer.info.update(length, gl.TRIANGLES, instances || 1);
}

/** Les plans du champ d'une caméra, dans le repère de `mesh`. */
function fieldOf(THREE, mesh) {
  let frustum = null;
  let toClip = null;
  return (camera) => {
    frustum ??= new THREE.Frustum();
    toClip ??= new THREE.Matrix4();
    toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld);
    return frustum.setFromProjectionMatrix(toClip, camera.coordinateSystem, camera.reversedDepth).planes;
  };
}

function hook(mesh, { before, after }) {
  mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => before(renderer, camera, geometry, material);
  mesh.onAfterRender = (renderer, scene, camera, geometry, material) => after(renderer, geometry, material);
  mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry, material) => before(renderer, shadowCamera, geometry, material);
  mesh.onAfterShadow = (renderer, object, camera, shadowCamera, geometry, material) => after(renderer, geometry, material);
  return mesh;
}

/** Attache ses blocs à une géométrie ; `wide` : index sur 32 bits, retenu car le tableau peut être rendu après l'envoi. */
export function setBlocks(geometry, { starts, boxes }) {
  geometry.userData.blocks = { starts, boxes, wide: geometry.index?.array.BYTES_PER_ELEMENT === 4 };
  return geometry;
}

/** Découpe une géométrie dans son ordre, si elle est assez lourde pour qu'un trou y vaille un appel. */
export function setBlocksInOrder(geometry, options) {
  return trianglesOf(geometry) < 2 * MIN_SKIP_TRIANGLES ? geometry : setBlocks(geometry, blocksInOrder(geometry, options));
}

/** Découpe les exemplaires d'un `InstancedMesh`, à chaque réécriture de ses matrices. */
export function setInstanceBlocks(mesh, options) {
  const { geometry, count } = mesh;
  mesh.userData.blocks = trianglesOf(geometry) * count < 2 * MIN_SKIP_TRIANGLES
    ? null
    : { ...instanceBlocks(mesh, options), wide: geometry.index?.array.BYTES_PER_ELEMENT === 4 };
  return mesh;
}
