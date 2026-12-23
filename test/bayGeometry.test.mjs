/* Travées : ce que dresse la carte graphique tient dans la sphère annoncée, et se relit du disque. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BayBuffer, bayGeometry, installBays, planeModel } from '../src/layers/bayGeometry.js';
import { createFurnitureMaterial } from '../src/layers/furnitureKit.js';
import { decodeSteps, encodeSteps } from '../src/core/graphCodec.js';
import { dropArray } from '../src/layers/facetBuffers.js';
import { finishGeneration } from '../src/core/generationSteps.js';

const PLANK = planeModel([{ points: [[-0.1, 0, 0], [0.1, 0, 0], [0.1, 1, 0], [-0.1, 1, 0]] }]);

function fence() {
  const bays = new BayBuffer();
  bays.push({ x: 0, y: 10, z: 0 }, { x: 1, z: 0 }, 2, 0.5, [0.5, 0.25, 1]);
  bays.push({ x: 2, y: 10.5, z: 0 }, { x: 1, z: 0 }, 0, 0, [0.5, 0.25, 1]);
  return bayGeometry(THREE, bays, PLANK);
}

test('une travée par pied, dans la sphère englobante', () => {
  const geometry = fence();
  assert.equal(geometry.instanceCount, 2);
  assert.ok(geometry.boundingSphere.containsPoint(new THREE.Vector3(2.1, 11.5, 0)));
  assert.ok(geometry.boundingSphere.containsPoint(new THREE.Vector3(-0.1, 10, 0)));
});

test('les faces tournent dans le sens de leur normale', () => {
  const { position, normal } = fence().attributes;
  const index = fence().index.array;
  // Axe vers +x : la normale (0, 0, 1) du modèle regarde vers −z.
  const at = (i) => new THREE.Vector3(position.getX(index[i]), position.getY(index[i]), 0);
  const face = at(1).sub(at(0)).cross(at(2).sub(at(0)));
  assert.equal(normal.getZ(0), 1);
  assert.ok(face.z < 0);
});

test('le programme du mobilier dresse les travées, et laisse les autres maillages en place', () => {
  const material = createFurnitureMaterial(THREE);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: '' };
  material.onBeforeCompile(shader);
  assert.match(shader.vertexShader, /transformed = aBayFoot/);
  assert.deepEqual(material.defaultAttributeValues.aBayAxis, [0, 0, 0, 0]);
  const depth = { uniforms: {}, vertexShader: THREE.ShaderLib.depth.vertexShader };
  installBays(depth);
  assert.match(depth.vertexShader, /transformed = aBayFoot/);
});

test('les travées se gardent sur disque', () => {
  const geometry = fence();
  const flat = finishGeneration(encodeSteps({ geometry }, { names: new Map([[dropArray, 'drop']]), classes: new Map() }));
  const back = finishGeneration(decodeSteps(structuredClone(flat), { THREE, named: new Map([['drop', dropArray]]), protos: new Map() })).geometry;
  assert.ok(back.isInstancedBufferGeometry);
  assert.equal(back.instanceCount, 2);
  assert.ok(back.attributes.aBayFoot.isInstancedBufferAttribute);
  assert.equal(back.attributes.aBayFoot.count, 2);
  assert.equal(back.attributes.aBayFoot.meshPerAttribute, 1);
  assert.deepEqual(back.boundingSphere, geometry.boundingSphere);
  assert.deepEqual(back.attributes.aBayFoot.array, geometry.attributes.aBayFoot.array);
});
