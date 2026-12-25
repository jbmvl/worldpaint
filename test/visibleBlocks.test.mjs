import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { blocksInOrder, drawVisibleBlocks, drawVisibleInstances, gridBlocks, gridBoxes, setBlocks, setInstanceBlocks, visibleRanges } from '../src/layers/visibleBlocks.js';
import { farGrid } from '../src/terrain/farRelief.js';
import { TREE_DETAIL_SLACK, TREE_WIND_MAX, UNDERSTORY_RECOUNT_M, understoryShare, VegetationLayer } from '../src/layers/vegetationLayer.js';
import { treePrototype } from '../src/models/treeKit.js';
import { DEFAULT_WEATHER, windField } from '../src/environment/weather.js';
import { autumnTheme, defaultTheme, winterTheme } from '../src/index.js';

/** Suite reproductible dans [0, 1[. */
function noise(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Nappe vallonnée de `n` × `n` mailles de 10 m, centrée. */
function hills(n, { covered = () => false } = {}) {
  const side = n + 1;
  const { index, blocks, starts } = farGrid(n, covered, new Float32Array(side * side));
  const positions = new Float32Array(side * side * 3);
  for (let v = 0; v < side * side; v++) {
    const x = ((v % side) - n / 2) * 10;
    const z = (Math.floor(v / side) - n / 2) * 10;
    positions.set([x, 30 * Math.sin(x / 60) * Math.cos(z / 45), z], v * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return setBlocks(geometry, { starts, boxes: gridBoxes(blocks, side, positions) });
}

function camera(random) {
  const cam = new THREE.PerspectiveCamera(55, 393 / 852, 0.5, 20000);
  cam.position.set((random() - 0.5) * 400, 35, (random() - 0.5) * 400);
  cam.rotation.set((random() - 0.5) * 0.8, random() * 7, 0, 'YXZ');
  cam.updateMatrixWorld();
  return cam;
}

/** Le carré d'ombre, plus étroit que le champ et vu du soleil. */
function sun(random) {
  const cam = new THREE.OrthographicCamera(-90, 90, 90, -90, 1, 2000);
  cam.position.set(400 * (random() - 0.5), 500, 300);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return cam;
}

/** Un `renderBufferDirect` réduit à ce qu'il émet : la plage de `drawRange`, puis les appels directs. */
function fakeRenderer(wide = true) {
  const calls = [];
  const gl = {
    TRIANGLES: 4, UNSIGNED_INT: 5125, UNSIGNED_SHORT: 5123,
    drawElements: (mode, count, type, offset) => {
      assert.equal(type, wide ? 5125 : 5123);
      calls.push([offset / (wide ? 4 : 2), count]);
    },
  };
  return { isWebGLRenderer: true, getContext: () => gl, info: { update() {} }, calls };
}

function drawn(mesh, cam, { shadow = false, wide = mesh.geometry.index.array.BYTES_PER_ELEMENT === 4 } = {}) {
  const renderer = fakeRenderer(wide);
  const { geometry, material } = mesh;
  if (shadow) mesh.onBeforeShadow(renderer, mesh, null, cam, geometry, material);
  else mesh.onBeforeRender(renderer, null, cam, geometry, material);
  const { start, count } = geometry.drawRange;
  if (count >= 0) renderer.calls.push([start, Math.min(count, geometry.index.count - start)]);
  if (shadow) mesh.onAfterShadow(renderer, mesh, null, cam, geometry, material);
  else mesh.onAfterRender(renderer, null, cam, geometry, material);
  assert.deepEqual({ ...geometry.drawRange }, { start: 0, count: Infinity }, 'la géométrie est rendue entière');
  return renderer.calls;
}

/** Aucun triangle qui touche le champ ne manque ; rend les triangles tirés. */
function assertComplete(mesh, cam, calls, message) {
  const { geometry } = mesh;
  const taken = new Uint8Array(geometry.index.count / 3);
  for (const [start, count] of calls) for (let t = start / 3; t < (start + count) / 3; t++) {
    assert.equal(taken[t], 0, 'jamais deux fois le même triangle');
    taken[t] = 1;
  }
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(mesh.matrixWorld));
  const index = geometry.index.array;
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  let missed = 0;
  let inside = 0;
  for (let t = 0; t < taken.length; t++) {
    // Sommets et points intérieurs : un triangle peut traverser le champ sans y poser un sommet.
    let seen = false;
    for (let u = 0; u <= 4 && !seen; u++) for (let v = 0; v <= 4 - u && !seen; v++) {
      point.set(0, 0, 0);
      [u / 4, v / 4, 1 - (u + v) / 4].forEach((w, k) => {
        const at = index[t * 3 + k];
        point.x += position.getX(at) * w; point.y += position.getY(at) * w; point.z += position.getZ(at) * w;
      });
      seen = frustum.containsPoint(point);
    }
    if (seen) { inside++; if (!taken[t]) missed++; }
  }
  assert.equal(missed, 0, message);
  return { taken: taken.reduce((a, b) => a + b, 0), inside };
}

test('gridBlocks : chaque maille est dans un bloc et un seul, bords inégaux compris', () => {
  for (const [n, size] of [[48, 12], [30, 8], [7, 3], [5, 8]]) {
    const blocks = gridBlocks(n, size);
    const seen = new Uint8Array(n * n);
    for (let b = 0; b < blocks.length; b += 4) for (let j = blocks[b + 1]; j < blocks[b + 3]; j++) for (let i = blocks[b]; i < blocks[b + 2]; i++) seen[j * n + i]++;
    assert.ok(seen.every((count) => count === 1), `${n} mailles par blocs de ${size}`);
  }
});

test('farGrid rend les mêmes mailles, chacune une fois, et des plages contiguës', () => {
  const n = 20;
  const covered = (i, j) => i > 5 && i < 14 && j > 5 && j < 14;
  const { index, starts, role } = farGrid(n, covered, new Float32Array(21 * 21));
  const cells = new Set();
  for (let k = 0; k < index.length; k += 6) cells.add(index[k]);
  assert.equal(cells.size, index.length / 6);
  assert.equal(cells.size, n * n - 36);
  assert.equal(starts[starts.length - 1], index.length);
  for (let b = 1; b < starts.length; b++) assert.ok(starts[b] >= starts[b - 1]);
  assert.ok(role.includes(2));
});

test('aucun triangle du champ ne manque, caméra comme ombre, et la part hors champ tombe', () => {
  const random = noise(7);
  const mesh = drawVisibleBlocks(THREE, new THREE.Mesh(hills(96), new THREE.MeshBasicMaterial()), { minSkip: 40, maxRanges: 6 });
  mesh.position.set(12, 3, -7);
  mesh.updateMatrixWorld();
  let share = 0;
  for (let round = 0; round < 40; round++) {
    const shadow = round % 4 === 0;
    const cam = shadow ? sun(random) : camera(random);
    const calls = drawn(mesh, cam, { shadow });
    assert.ok(calls.length <= 6);
    share += assertComplete(mesh, cam, calls, `tour ${round}`).taken / (96 * 96 * 2) / 40;
  }
  assert.ok(share < 0.45, `part dessinée : ${share.toFixed(2)}`);
});

test('hors champ, aucun appel ; sans blocs ou en fil de fer, le maillage part entier', () => {
  const mesh = drawVisibleBlocks(THREE, new THREE.Mesh(hills(24), new THREE.MeshBasicMaterial()));
  const cam = new THREE.PerspectiveCamera(55, 1, 0.5, 100);
  cam.position.set(0, 5000, 0);
  cam.updateMatrixWorld();
  assert.deepEqual(drawn(mesh, cam), []);
  mesh.material.wireframe = true;
  assert.deepEqual(drawn(mesh, cam), [[0, mesh.geometry.index.count]]);
  mesh.material.wireframe = false;
  mesh.geometry.userData.blocks = null;
  assert.deepEqual(drawn(mesh, cam), [[0, mesh.geometry.index.count]]);
});

test('blocksInOrder : l’index garde son ordre, les blocs le couvrent bout à bout', () => {
  const random = noise(3);
  // Une route sinueuse, puis une autre loin de là, comme une couche les verse.
  const positions = [];
  const index = [];
  for (const [ox, oz] of [[-300, 0], [250, -200]]) for (let s = 0; s < 200; s++) {
    const at = positions.length / 3;
    const x = ox + s * 3;
    const z = oz + 40 * Math.sin(s / 15);
    positions.push(x, random(), z, x, random(), z + 6);
    if (s) index.push(at - 2, at - 1, at, at, at - 1, at + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(index), 1));
  const blocks = blocksInOrder(geometry, { extentM: 48, maxTriangles: 64 });
  assert.deepEqual([...geometry.index.array], index);
  assert.equal(blocks.starts[0], 0);
  assert.equal(blocks.starts.at(-1), index.length);
  for (let b = 0; b < blocks.starts.length - 1; b++) {
    assert.ok(blocks.starts[b + 1] > blocks.starts[b] && (blocks.starts[b + 1] - blocks.starts[b]) / 3 <= 64);
    assert.ok(blocks.boxes[b * 6 + 3] - blocks.boxes[b * 6] <= 48.01);
  }
  const mesh = drawVisibleBlocks(THREE, new THREE.Mesh(setBlocks(geometry, blocks), new THREE.MeshBasicMaterial()), { minSkip: 10 });
  for (let round = 0; round < 30; round++) {
    const cam = camera(random);
    const calls = drawn(mesh, cam, { wide: false });
    for (let r = 1; r < calls.length; r++) assert.ok(calls[r][0] > calls[r - 1][0], 'plages dans l’ordre de l’index');
    assertComplete(mesh, cam, calls, `route, tour ${round}`);
  }
});

test('visibleRanges : un petit trou se dessine, et au-delà du plafond les plus petits se comblent', () => {
  // Dix blocs de dix, un sur deux hors champ, plus un grand trou.
  const starts = [0, 10, 20, 30, 60, 70, 80, 90];
  const boxes = new Float32Array(7 * 6);
  for (let b = 0; b < 7; b++) boxes.set(b % 2 ? [-9, 0, 0, -8, 1, 1] : [1, 0, 0, 2, 1, 1], b * 6);
  const planes = [{ normal: { x: 1, y: 0, z: 0 }, constant: 0 }];
  const out = [];
  assert.equal(visibleRanges({ starts, boxes }, planes, out, 5, 9), 4);
  assert.deepEqual(out, [0, 10, 20, 30, 60, 70, 80, 90]);
  visibleRanges({ starts, boxes }, planes, out, 15, 9);
  assert.deepEqual(out, [0, 30, 60, 90]);
  visibleRanges({ starts, boxes }, planes, out, 5, 2);
  assert.deepEqual(out, [0, 30, 60, 90]);
});

test('blocksInOrder : une géométrie sans index se découpe pareil', () => {
  const geometry = hills(40);
  const loose = geometry.toNonIndexed();
  assert.deepEqual(blocksInOrder(loose), blocksInOrder(geometry));
});

/** Poteaux semés le long d'une rue sinueuse, tournés et mis à l'échelle. */
function posts(count) {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.4, 1, 6, 12, 4), new THREE.MeshBasicMaterial(), count + 5);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const at = (i - count / 2) * 6;
    matrix.makeRotationY(i).scale(new THREE.Vector3(1, 1 + (i % 3) / 2, 1)).setPosition(at, 3 * Math.sin(at / 30), 80 * Math.sin(at / 90));
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, new THREE.Color(i));
  }
  mesh.count = count;
  return drawVisibleInstances(THREE, setInstanceBlocks(mesh), { minSkip: 200 });
}

/** Les exemplaires tirés, lus aux pointeurs d'attributs comme le ferait le GPU. */
function drawnInstances(mesh, cam, shadow) {
  const pointers = new Map();
  const drawn = [];
  let bound = null;
  const gl = {
    TRIANGLES: 4, UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125, FLOAT: 5126, ARRAY_BUFFER: 1, VERTEX_ATTRIB_ARRAY_BUFFER_BINDING: 2,
    getVertexAttrib: (location) => (location < 6 ? 'matrices' : 'couleurs'),
    bindBuffer: (target, buffer) => { bound = buffer; },
    vertexAttribPointer: (location, size, type, normalized, stride, offset) => {
      assert.equal(bound, location < 6 ? 'matrices' : 'couleurs', 'chaque attribut garde son tampon');
      assert.deepEqual([size, stride], location < 6 ? [4, 64] : [3, 12]);
      pointers.set(location, location < 6 ? (offset - (location - 2) * 16) / 64 : offset / 12);
    },
    drawElementsInstanced: (mode, length, type, offset, instances) => {
      assert.deepEqual([length, offset], [mesh.geometry.index.count, 0]);
      const [first] = pointers.values();
      assert.ok([...pointers.values()].every((from) => from === first), 'matrice et couleur partent du même exemplaire');
      assert.equal(pointers.size, 5);
      for (let i = 0; i < instances; i++) drawn.push(first + i);
    },
  };
  const places = { instanceMatrix: { location: 2, locationSize: 4 }, instanceColor: { location: 7, locationSize: 1 } };
  const renderer = { isWebGLRenderer: true, getContext: () => gl, info: { update() {} }, properties: { get: () => ({ currentProgram: { getAttributes: () => places } }) } };
  const { geometry, material, count } = mesh;
  if (shadow) mesh.onBeforeShadow(renderer, mesh, null, cam, geometry, material);
  else mesh.onBeforeRender(renderer, null, cam, geometry, material);
  for (let i = 0; i < mesh.count; i++) drawn.push(i);
  if (shadow) mesh.onAfterShadow(renderer, mesh, null, cam, geometry, material);
  else mesh.onAfterRender(renderer, null, cam, geometry, material);
  assert.equal(mesh.count, count, 'le compte est rendu');
  assert.ok([...pointers.values()].every((from) => from === 0), 'les pointeurs reviennent au premier exemplaire');
  return drawn;
}

test('drawVisibleInstances : aucun exemplaire du champ ne manque, image et ombre, dans l’ordre et une seule fois', () => {
  const random = noise(11);
  const mesh = posts(300);
  const matrix = new THREE.Matrix4();
  const box = new THREE.Box3();
  let spared = 0;
  for (let k = 0; k < 60; k++) {
    const shadow = k % 2 === 1;
    const cam = (shadow ? sun : camera)(random);
    const drawn = drawnInstances(mesh, cam, shadow);
    assert.ok(drawn.every((i, at) => at === 0 || i > drawn[at - 1]), 'ordre de pose gardé');
    const field = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const taken = new Set(drawn);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      if (field.intersectsBox(box.copy(mesh.geometry.boundingBox).applyMatrix4(matrix))) assert.ok(taken.has(i), `exemplaire ${i}`);
    }
    spared += mesh.count - drawn.length;
  }
  assert.ok(spared > 60 * 100, `${spared} exemplaires épargnés`);
});

test('setInstanceBlocks : la marge du shader élargit les boîtes, une pose légère part entière', () => {
  const mesh = posts(300);
  const tight = mesh.userData.blocks.boxes.slice();
  setInstanceBlocks(mesh, { reach: 0.5 });
  assert.ok(Math.abs(mesh.userData.blocks.boxes[4] - tight[4] - 0.5) < 1e-3);
  mesh.count = 3;
  setInstanceBlocks(mesh);
  assert.equal(mesh.userData.blocks, null);
  assert.deepEqual(drawnInstances(mesh, camera(noise(3)), false), [0, 1, 2]);
});

/** Un bois d'une tuile, semé pour de vrai, vu par `layer`. */
function wood(observer) {
  const tile = { key: 't', x: 0, y: 0, ring: 0 };
  const layer = new VegetationLayer({
    THREE, scene: new THREE.Scene(),
    bubble: { frame: { zoom: 15, scale: 834, origin: { x: 0, y: 0 } }, tiles: new Map([['t', tile]]), surfaceElevationAtLocal: () => 0, verticalScale: 1 },
    groundClass: { woodAt: () => 1, coverageOf: () => 1 },
  });
  layer.update(...observer, { force: true });
  layer._build(tile);
  return layer;
}

test('un bois rangé par cases : un bloc par case, bout à bout, chaque arbre dans sa boîte à tous les niveaux', () => {
  const layer = wood([417, 417]);
  const celled = [...layer.meshes.values()].flat().filter((mesh) => mesh.userData.blocks);
  assert.ok(celled.length > 10, `${celled.length} maillages rangés`);
  const box = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  for (const mesh of celled) {
    const { starts, boxes } = mesh.userData.blocks;
    assert.equal(starts[0], 0);
    assert.equal(starts.at(-1), mesh.instanceMatrix.count);
    assert.ok(starts.length <= 17, 'au plus une case par seizième de bloc');
    for (const detail of [0, 1, 2]) {
      const geometry = layer.prototype(mesh.userData.treeVariant, detail);
      geometry.computeBoundingBox();
      for (let b = 0; b < starts.length - 1; b++) for (let i = starts[b]; i < starts[b + 1]; i++) {
        box.copy(geometry.boundingBox).applyMatrix4(matrix.fromArray(mesh.instanceMatrix.array, i * 16));
        [box.min.x, box.min.y, box.min.z].forEach((v, k) => assert.ok(v >= boxes[b * 6 + k] - 1e-3));
        [box.max.x, box.max.y, box.max.z].forEach((v, k) => assert.ok(v <= boxes[b * 6 + k + 3] + 1e-3));
      }
    }
  }
  layer.dispose();
});

test('les cases éclaircies gardent toute plante que le shader montre, jusqu’au prochain compte', () => {
  const layer = wood([417, 417]);
  let kept = 0;
  let all = 0;
  for (const [x, z] of [[417, 417], [1100, 417], [417, -160]]) {
    layer.update(x, z, { force: true });
    for (const mesh of layer.meshes.get('t/sous-etage')) {
      const { blocks, full } = mesh.userData;
      if (!blocks) continue;
      all += full;
      const a = mesh.instanceMatrix.array;
      for (let b = 0; b < blocks.ends.length; b++) {
        if (mesh.visible) kept += blocks.ends[b] - blocks.starts[b];
        for (let i = mesh.visible ? blocks.ends[b] : blocks.starts[b]; i < blocks.starts[b + 1]; i++) {
          const turn = Math.atan2(-a[i * 16 + 2], a[i * 16]) / (Math.PI * 2);
          const near = Math.hypot(a[i * 16 + 12] - x, a[i * 16 + 14] - z);
          assert.ok(turn - Math.floor(turn) >= understoryShare(mesh.visible ? near - UNDERSTORY_RECOUNT_M : near), 'plante montrée par le shader, hors du tirage');
        }
      }
    }
  }
  assert.ok(kept > 0 && kept < all * 0.8, `${kept} plantes sur ${all}`);
  layer.dispose();
});

test('les marges du feuillage couvrent le vent le plus fort et les houppes simplifiées de chaque silhouette', () => {
  assert.ok(windField({ ...DEFAULT_WEATHER, wind: 1 }).amplitude <= TREE_WIND_MAX);
  for (const theme of [defaultTheme, winterTheme, autumnTheme]) theme.trees.variants.forEach((variant, i) => {
    const [full, ...light] = [0, 1, 2].map((detail) => {
      const geometry = treePrototype(variant, i, theme.trees.volume, detail).toGeometry(THREE, 'essai');
      geometry.computeBoundingBox();
      return geometry.boundingBox;
    });
    full.expandByScalar(TREE_DETAIL_SLACK);
    for (const box of light) assert.ok(full.containsBox(box), `silhouette ${i}`);
  });
});
