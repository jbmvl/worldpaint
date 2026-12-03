/* Vent des plantes du mobilier : même onde que le feuillage, pesée par sommet. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createFurnitureMaterial, setWindSway, WIND_SWAY_ATTRIBUTE } from '../src/layers/furnitureKit.js';
import { advanceFoliageWind, setFoliageWind } from '../src/materials/foliageMaterial.js';
import { WIND_SWAY_ITEMS } from '../src/layers/furniture/catalog.js';

const compile = (material) => {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  material.onBeforeCompile(shader);
  return shader;
};

test('la canne de Provence ondule au vent', () => {
  assert.ok(WIND_SWAY_ITEMS.get('caneClump') > 0);
});

test('le matériau du mobilier plie au vent selon le poids du sommet, nul par défaut', () => {
  const material = createFurnitureMaterial(THREE);
  const shader = compile(material);
  assert.match(shader.vertexShader, new RegExp(`attribute float ${WIND_SWAY_ATTRIBUTE};`));
  assert.match(shader.vertexShader, new RegExp(`uWindStrength \\* slim \\* ${WIND_SWAY_ATTRIBUTE};`));
  assert.match(shader.vertexShader, /lowPolyBump/);
  assert.deepEqual(material.defaultAttributeValues[WIND_SWAY_ATTRIBUTE], [0]);
  assert.equal(shader.uniforms.uWindTime, material.userData.wind.uWindTime);
});

test('la météo et le temps pilotent le vent du mobilier', () => {
  const material = createFurnitureMaterial(THREE);
  setFoliageWind(material, { amplitude: 2.5, speed: 2, direction: [0, 1] });
  advanceFoliageWind(material, 1);
  assert.equal(material.userData.wind.uWindStrength.value, 2.5);
  assert.equal(material.userData.wind.uWindTime.value, 2);
  assert.equal(material.userData.wind.uWindDirection.value.y, 1);
});

test('le poids posé couvre chaque sommet, une seule fois', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  setWindSway(THREE, geometry, 0.02);
  const first = geometry.attributes[WIND_SWAY_ATTRIBUTE];
  assert.equal(first.count, 3);
  assert.ok(Array.from(first.array).every((v) => Math.abs(v - 0.02) < 1e-6));
  setWindSway(THREE, geometry, 0.5);
  assert.equal(geometry.attributes[WIND_SWAY_ATTRIBUTE], first);
});
