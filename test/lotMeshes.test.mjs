import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DecorLot, columnKey } from '../src/core/decorLot.js';
import { LotMeshes } from '../src/layers/lotMeshes.js';
import { CellMeshes } from '../src/layers/cellMeshes.js';

/** Un tapis de triangles sur toute la portée, un tous les 20 m, sommets propres et couleur par triangle. */
function carpet({ indexed = true } = {}) {
  const positions = [], colors = [];
  let n = 0;
  for (let x = -600; x <= 800; x += 20) for (let z = -500; z <= 500; z += 20, n++) {
    positions.push(x, 0, z, x + 3, 0, z, x, 0, z + 3);
    for (let k = 0; k < 3; k++) colors.push(n % 251, (x + 600) / 20, (z + 500) / 20);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(colors), 3, true));
  if (indexed) geometry.setIndex([...Array(positions.length / 3).keys()]);
  return geometry;
}

/** Les triangles dessinés, lus par les blocs : `x,z,couleur`. */
function drawn(meshes) {
  const seen = [];
  for (const { geometry } of meshes.meshes) {
    const { position, color } = geometry.attributes;
    const { starts, ends } = geometry.userData.blocks ?? { starts: [0, geometry.index.count] };
    for (let b = 0; b < starts.length - 1; b++) {
      for (let i = starts[b]; i < (ends ? ends[b] : starts[b + 1]); i += 3) {
        const v = geometry.index.array[i];
        seen.push([position.getX(v), position.getZ(v), ...color.array.slice(v * 3, v * 3 + 3)].join());
      }
    }
  }
  return seen.sort();
}

const build = () => {
  const scene = new THREE.Scene();
  return { scene, meshes: new LotMeshes({ THREE, parent: scene, material: new THREE.MeshBasicMaterial(), name: 'tapis' }) };
};

for (const indexed of [true, false]) {
  test(`trois lots montrent chaque triangle une fois, ${indexed ? 'indexé' : 'sans index'}`, () => {
    const { meshes } = build();
    const first = new DecorLot({ x: 0, z: 0, radius: 110, fringe: 40 });
    const second = new DecorLot({ x: 0, z: 0, radius: 375 }, [first]);
    const third = new DecorLot({ x: 115, z: 0, radius: 375 }, [first, second]);
    const all = build().meshes;
    all.put(carpet());
    const expected = (inside) => drawn(all).filter((line) => { const [x, z] = line.split(',').map(Number); return inside(x + 1, z + 1); });
    meshes.put(carpet({ indexed }), first);
    assert.equal(meshes.meshes.length, 2, 'la frange est à part');
    assert.deepEqual(drawn(meshes), expected((x, z) => Math.hypot(x, z) < 150));
    meshes.put(carpet({ indexed }), second);
    assert.deepEqual(drawn(meshes), expected((x, z) => Math.hypot(x, z) < 375));
    meshes.put(carpet({ indexed }), third);
    assert.deepEqual(drawn(meshes), expected((x, z) => Math.hypot(x, z) < 375 || Math.hypot(x - 115, z) < 375));
  });
}

test('une colonne rendue ne se dessine plus, et un maillage vidé part', () => {
  const { scene, meshes } = build();
  const lot = new DecorLot({ x: 0, z: 0, radius: 375 });
  meshes.put(carpet(), lot);
  const before = drawn(meshes);
  lot.release(700, 0, 415);
  meshes.put(null, new DecorLot({ x: 700, z: 0, radius: 375 }, [lot], lot.gone));
  const left = before.filter((line) => { const [x, z] = line.split(',').map(Number); return !lot.gone.has(columnKey(x + 1, z + 1)); });
  assert.ok(left.length > 0 && left.length < before.length);
  assert.deepEqual(drawn(meshes), left);
  lot.release(5000, 0, 415);
  meshes.put(null, new DecorLot({ x: 5000, z: 0, radius: 375 }, [lot], lot.gone));
  assert.equal(scene.children.length, 0);
});

test('sans lot, le maillage reste le même et change de géométrie', () => {
  const { scene, meshes } = build();
  meshes.put(carpet());
  const [mesh] = scene.children;
  meshes.put(carpet());
  assert.deepEqual(scene.children, [mesh]);
  meshes.put(null);
  assert.equal(scene.children.length, 0);
});

test('le bâti par cases : chaque case d’un lot sort avec sa colonne, les tampons avec la dernière', () => {
  const scene = new THREE.Scene();
  const cells = new CellMeshes({ THREE, scene, material: new THREE.MeshBasicMaterial(), name: 'bâti' });
  const count = () => cells.group.children.reduce((n, mesh) => n + mesh.geometry.drawRange.count / 3, 0);
  const first = new DecorLot({ x: 0, z: 0, radius: 110, fringe: 40 });
  const second = new DecorLot({ x: 0, z: 0, radius: 375 }, [first]);
  const inside = (radius) => drawnCount((x, z) => Math.hypot(x, z) < radius);
  cells.set(carpet(), first);
  assert.equal(count(), inside(150));
  cells.set(carpet(), second);
  assert.equal(count(), inside(375));
  let disposed = 0;
  for (const mesh of cells.group.children) mesh.geometry.addEventListener('dispose', () => disposed++);
  const meshes = cells.group.children.length;
  second.release(700, 0, 415);
  cells.set(null, new DecorLot({ x: 700, z: 0, radius: 375 }, [second], second.gone));
  assert.ok(count() < inside(375) && count() > 0);
  const kept = disposed;
  assert.ok(kept < meshes);
  second.release(5000, 0, 415);
  cells.set(null, new DecorLot({ x: 5000, z: 0, radius: 375 }, [second], second.gone));
  assert.equal(disposed, meshes);
  assert.equal(scene.children.length, 0);
});

/** Les triangles du tapis dont le centre remplit la condition. */
function drawnCount(inside) {
  const { position } = carpet().attributes;
  let n = 0;
  for (let i = 0; i < position.count; i += 3) if (inside(position.getX(i) + 1, position.getZ(i) + 1)) n++;
  return n;
}
