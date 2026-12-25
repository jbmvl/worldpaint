import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { setInstanceCount } from '../src/layers/instanceCount.js';
import { SpectatorLayer } from '../src/layers/spectatorLayer.js';

test('un maillage instancié vide est masqué, il ne demande aucun programme', () => {
  const some = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 3);
  setInstanceCount(some, 0);
  assert.equal(some.visible, false);
  setInstanceCount(some, 2);
  assert.deepEqual([some.visible, some.count], [true, 2]);
  setInstanceCount(some, 2, false);
  assert.equal(some.visible, false);
});

test('sans public, aucun spectateur n’est visible', () => {
  const scene = new THREE.Scene();
  const layer = new SpectatorLayer({ THREE, scene });
  assert.ok(scene.children.length > 0);
  assert.ok(scene.children.every((mesh) => !mesh.visible));
  layer.dispose();
});
