import test from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { defaultTheme } from '../src/themes/default.js';
import {
  BuildingLayer,
  terraceChairs,
  TERRACE_CHAIR_COUNT,
  TERRACE_CHAIR_RADIUS_M,
  TERRACE_SEAT_HEIGHT_M,
} from '../src/layers/buildingLayer.js';
import { TerraceMeshes } from '../src/layers/terraceMeshes.js';
import { Kit } from '../src/models/kit.js';

/** Couche réduite à ce que `_appendTerrace` lit : le thème, l'index routier, le puits. */
function layerWith(roadIndex = null) {
  const layer = Object.create(BuildingLayer.prototype);
  layer.theme = defaultTheme;
  layer._roadIndex = roadIndex;
  layer._terraceSink = [];
  return layer;
}

test('chaque table de terrasse posée est publiée avec ses chaises et la façade', () => {
  const layer = layerWith();
  const length = defaultTheme.shopfront.terraceSpacingM * 3;
  layer._appendTerrace({ x: 0, y: 0 }, { x: length, y: 0 }, 0, 1, () => 2, 0, 'cafe');

  const tables = layer._terraceSink;
  assert.equal(tables.length, 3);
  for (const t of tables) {
    assert.equal(t.kind, 'cafe');
    assert.deepEqual(t.facing, { x: 0, z: 1 });
    assert.ok(Math.abs(t.z - defaultTheme.shopfront.terraceDepthM) < 1e-9, 'reculée du mur vers la rue');
    assert.equal(t.y, 2);
    assert.ok(t.top > t.chairs[0].y, 'le plateau est plus haut que l’assise');
    assert.equal(t.chairs.length, TERRACE_CHAIR_COUNT);
  }
});

test('une table qui mordrait sur la chaussée n’est ni posée ni publiée', () => {
  const layer = layerWith({ query: () => true });
  layer._appendTerrace({ x: 0, y: 0 }, { x: 5, y: 0 }, 0, 1, () => 0, 0, 'restaurant');
  assert.equal(layer._terraceSink.length, 0);
});

test('les assises entourent la table à la hauteur de la galette', () => {
  const chairs = terraceChairs(10, 1, -4);
  for (const c of chairs) {
    assert.ok(Math.abs(Math.hypot(c.x - 10, c.z + 4) - TERRACE_CHAIR_RADIUS_M) < 1e-9);
    assert.equal(c.y, 1 + TERRACE_SEAT_HEIGHT_M);
  }
});

test('les tables sont dessinées en instances, par case et par modèle, et remplacées ensemble', () => {
  const scene = new THREE.Scene();
  let built = 0;
  const meshes = new TerraceMeshes({
    THREE,
    scene,
    buildKit: () => {
      built++;
      const kit = new Kit({});
      kit.box({ width: 1, height: 1, depth: 1, color: [0.2, 0.4, 0.6] });
      return kit;
    },
  });
  const table = (x, kind) => ({ x, y: 3, z: 5, kind });
  meshes.set([table(1, 'cafe'), table(4, 'bar'), table(8, 'restaurant'), table(200, 'cafe')]);

  const drawn = scene.getObjectByName('building-terraces').children;
  assert.deepEqual(drawn.map((m) => m.count).sort(), [1, 1, 2]);
  assert.equal(built, 2, 'un modèle nu, un dressé');
  const matrix = new THREE.Matrix4();
  const pair = drawn.find((m) => m.count === 2);
  pair.getMatrixAt(1, matrix);
  assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(matrix).toArray(), [4, 3, 5]);
  assert.ok(pair.boundingSphere.containsPoint(new THREE.Vector3(1, 3, 5)));
  const blue = pair.geometry.attributes.color.array;
  assert.ok(blue.every((v, i) => i % 3 !== 2 || (v & 31) === 0), 'jamais le rang d’un repère éclairé');

  meshes.set([]);
  assert.equal(scene.children.length, 0);
  meshes.dispose();
});
