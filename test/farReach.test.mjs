/*
 * Le lointain allégé (`FAR_VISIBLE_M`) : ce qu'une relève ajoute ou retire doit
 * toujours être au-delà de ce que la caméra voit, et l'enfouissement complet.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { DECOR_STABLE_RADIUS_M, FAR_VISIBLE_M, decorStepFor, farReach } from '../src/core/decorReach.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { createFarSink, FAR_SINK_ATTRIBUTE, installFarSink, setFarSink } from '../src/materials/farSink.js';
import { FAR_SUNK_ITEMS } from '../src/layers/furniture/catalog.js';
import { GardenLayer } from '../src/layers/gardenLayer.js';

const families = Object.keys(FAR_VISIBLE_M);

test('une famille est bâtie au-delà de sa distance visible, pas de relève compris', () => {
  for (const reachMeters of [150, 220, 375, undefined]) {
    const reach = Math.min(DECOR_STABLE_RADIUS_M, reachMeters ?? Infinity);
    for (const family of families) {
      const built = farReach(family, { reachMeters });
      assert.ok(built <= reach);
      assert.ok(built === reach || built > FAR_VISIBLE_M[family] + decorStepFor(reach), `${family} à ${reachMeters}`);
    }
  }
});

test('les jardins trouvent l’emprise des rues partout où ils posent une clôture', () => {
  assert.ok(FAR_VISIBLE_M.streets >= FAR_VISIBLE_M.gardens);
});

test('la descente s’achève à la distance visible et enfouit la forme entière', () => {
  for (const family of families) assert.equal(createFarSink(family).uFarSink.value[1], FAR_VISIBLE_M[family]);
  const box = new THREE.BoxGeometry(1, 2, 1);
  box.translate(0, 1, 0);
  setFarSink(THREE, box);
  assert.ok(box.attributes[FAR_SINK_ATTRIBUTE].array.every((depth) => depth > 2));
});

test('le programme garde les points d’ancrage que la descente remplace', () => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader };
  installFarSink(shader, createFarSink('smallItems'), { perVertex: true });
  assert.match(shader.vertexShader, /uniform vec3 uFarSink/);
  assert.match(shader.vertexShader, /mvPosition\.xyz -= viewMatrix\[1\]/);
});

test('un panneau ni un poteau ne s’enfonce', () => {
  for (const item of FAR_SUNK_ITEMS) assert.doesNotMatch(item, /^sign|pole|post|lamp/i);
});

test('un jardin lointain perd sa clôture et garde ses buissons', () => {
  const bubble = {
    decorReachMeters: 375, verticalScale: 1, surfaceElevationAtLocal: () => 0,
    frame: createLocalFrame(2.35, 48.85, 15),
  };
  const layer = new GardenLayer({ THREE, scene: new THREE.Group(), bubble });
  const fences = [];
  const bushes = [];
  layer._appendFence = (_, house) => fences.push(house.x);
  layer._appendBushes = (_, house) => bushes.push(house.x);
  layer._applySteps = function* () {};
  const houses = [];
  for (let x = 40; x < 370; x += 40) houses.push({ x, z: 0, box: { x, z: 0, angle: 0, halfWidth: 5, halfDepth: 5, width: 10, depth: 10, cos: 1, sin: 0 } });
  layer.rebuild(houses, { x: 0, z: 0 });
  const reach = farReach('gardens', bubble);
  assert.ok(bushes.some((x) => x > reach));
  assert.deepEqual(fences, bushes.filter((x) => x <= reach));
});
