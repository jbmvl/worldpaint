import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { decodeSteps, encodeSteps } from '../src/core/graphCodec.js';
import { fingerprint } from '../src/core/dalleStore.js';
import { finishGeneration } from '../src/core/generationSteps.js';

class Index {
  constructor() { this.buckets = new Map(); this.memo = null; }
  size() { return this.buckets.size; }
}
const derived = { memo: () => 'neuf' };

function roundTrip(root, shared = {}) {
  const flat = finishGeneration(encodeSteps(root, {
    names: new Map(Object.entries(shared).map(([name, value]) => [value, name])),
    classes: new Map([[Index.prototype, { type: 'Index', derived }]]),
  }));
  // Le disque clone : la relecture ne doit rien devoir à l'original.
  return finishGeneration(decodeSteps(structuredClone(flat), {
    THREE, named: new Map(Object.entries(shared)), protos: new Map([['Index', { proto: Index.prototype, derived }]]),
  }));
}

test('les données reviennent telles quelles, valeurs singulières comprises', () => {
  const root = {
    n: [0, -0, NaN, Infinity, 1 / 3], s: 'é', t: true, f: false, nul: null, rien: undefined,
    m: new Map([['a', 1], [2, { b: 3 }]]), e: new Set([1, 'x']), vue: new Uint16Array([1, 2, 65535]),
  };
  const back = roundTrip(root);
  assert.deepStrictEqual(back, root);
  assert.ok('rien' in back);
});

test('les références croisées et les cycles sont gardés', () => {
  const shared = { x: 1 };
  const root = { a: shared, b: [shared] };
  root.self = root;
  const back = roundTrip(root);
  assert.equal(back.a, back.b[0]);
  assert.equal(back.self, back);
});

test('une classe retrouve ses méthodes, et ses champs dérivés repartent de neuf', () => {
  const index = new Index();
  index.buckets.set(4, [1]);
  index.memo = () => 1;
  const back = roundTrip({ index }).index;
  assert.ok(back instanceof Index);
  assert.equal(back.size(), 1);
  assert.equal(back.memo, 'neuf');
});

test('un maillage revient avec sa géométrie et la matière partagée', () => {
  const wall = new THREE.MeshBasicMaterial();
  const geometry = new THREE.BoxGeometry(1, 2, 3);
  const plain = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) plain.setAttribute(name, attribute);
  plain.setIndex(geometry.index);
  plain.computeBoundingSphere();
  const release = () => {};
  plain.index.onUpload(release);
  const mesh = new THREE.Mesh(plain, wall);
  mesh.name = 'mur';
  mesh.position.set(1, 2, 3);
  mesh.rotation.y = 0.5;
  const group = new THREE.Group();
  group.add(mesh);
  const back = roundTrip({ group, mesh }, { wall, release });
  assert.equal(back.group.children[0], back.mesh);
  assert.equal(back.mesh.parent, back.group);
  assert.equal(back.mesh.material, wall);
  assert.deepEqual(back.mesh.position.toArray(), [1, 2, 3]);
  assert.ok(Math.abs(back.mesh.rotation.y - 0.5) < 1e-9);
  assert.deepEqual(back.mesh.geometry.attributes.position.array, geometry.attributes.position.array);
  assert.equal(back.mesh.geometry.attributes.position.count, geometry.attributes.position.count);
  assert.equal(back.mesh.geometry.index.onUploadCallback, release);
  assert.equal(back.mesh.geometry.boundingSphere.radius, plain.boundingSphere.radius);
});

test('ce qui ne se garde pas le dit, avec son chemin', () => {
  assert.throws(() => roundTrip({ a: { b: () => 1 } }), /function sans nom : a\.b/);
  assert.throws(() => roundTrip({ a: new Date(0) }), /classe inconnue Date/);
});

test('l\'empreinte est stable et distingue des textes voisins', () => {
  assert.equal(fingerprint('dalle'), fingerprint('dalle'));
  assert.notEqual(fingerprint('dalle 1'), fingerprint('dalle 2'));
});
