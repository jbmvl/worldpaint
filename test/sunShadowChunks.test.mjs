/* La greffe de l'ombre du soleil dans les chunks du three installé. */

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { SunShadowChunks } from '../src/environment/sunShadowChunks.js';

test('la greffe prend sur le chunk d’éclairage du three installé : fondu de la carte et ombre du relief', () => {
  const a = new SunShadowChunks(THREE);
  const lights = THREE.ShaderChunk.lights_fragment_begin;
  assert.match(lights, /float reliefLit = reliefLight\(\);/);
  assert.match(lights, /nearShadowFade\( vDirectionalShadowCoord\[ i \] \)/);
  assert.match(THREE.ShaderChunk.shadowmap_vertex, /vReliefPos = worldPosition\.xyz;/);
  assert.equal(THREE.ShaderLib.standard.uniforms.uReliefGrid, a.uniforms.uReliefGrid);

  const b = new SunShadowChunks(THREE);
  assert.equal(b.uniforms, a.uniforms, 'un seul jeu d’uniforms par module three');
  assert.equal(THREE.ShaderChunk.lights_fragment_begin, lights, 'greffé une fois');
});

test('le relief s’allume avec sa grille et s’éteint sans elle', () => {
  const chunks = new SunShadowChunks(THREE);
  const side = 3;
  chunks.setRelief(new Float32Array(side * side).fill(5), { x: -10, z: 20, step: 100, side });
  assert.deepEqual({ ...chunks.uniforms.uReliefGrid.value }, { x: -10, y: 20, z: 0.01, w: side });
  assert.equal(chunks.texture.image.width, side);
  chunks.setRelief(null);
  assert.equal(chunks.uniforms.uReliefGrid.value.w, 0);
});
