/* La fumée de cheminée : une bouffée de seize octets, une passe de dessin, rien de réécrit par image. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ChimneySmoke } from '../src/layers/chimneySmoke.js';
import { defaultTheme } from '../src/themes/default.js';

test('chaque conduit porte ses bouffées, en phases réparties, dans un seul maillage', () => {
  const scene = new THREE.Scene();
  const smoke = new ChimneySmoke({ THREE, scene });
  const { puffs } = defaultTheme.chimneySmoke;
  smoke.set([{ x: 1, y: 9, z: 2, phase: 0.9 }, { x: 5, y: 7, z: 6, phase: 0.1 }]);
  assert.equal(scene.children.length, 1);
  assert.equal(smoke.geometry.instanceCount, 2 * puffs);
  const puff = smoke.geometry.getAttribute('aPuff');
  assert.deepEqual([puff.getX(0), puff.getY(0), puff.getZ(0)], [1, 9, 2]);
  for (let p = 0; p < puffs; p++) {
    const phase = puff.getW(p);
    assert.ok(phase >= 0 && phase < 1);
  }
  const version = puff.version;
  smoke.advance(0.5);
  assert.equal(puff.version, version);
  assert.equal(smoke.uniforms.uTime.value, 0.5);
  smoke.set([]);
  assert.equal(scene.children.length, 0);
  smoke.dispose();
});

test('le vent tourne le panache', () => {
  const smoke = new ChimneySmoke({ THREE, scene: new THREE.Scene() });
  smoke.setWindDirection(Math.PI / 2);
  assert.ok(Math.abs(smoke.uniforms.uWind.value.x) < 1e-9);
  assert.equal(smoke.uniforms.uWind.value.y, 1);
  smoke.dispose();
});

test('la nuit assombrit la fumée sans la cacher', () => {
  const smoke = new ChimneySmoke({ THREE, scene: new THREE.Scene() });
  smoke.setNight(1);
  const tint = smoke.uniforms.uTint.value;
  assert.ok(tint > 0 && tint < 1);
  smoke.setNight(0);
  assert.equal(smoke.uniforms.uTint.value, 1);
  smoke.dispose();
});

test('la fumée partage les uniforms de la perspective aérienne', async () => {
  const { AerialFog } = await import('../src/environment/aerialFog.js');
  const smoke = new ChimneySmoke({ THREE, scene: new THREE.Scene() });
  const fog = new AerialFog(THREE);
  assert.equal(smoke.uniforms.uFogChannel, fog.uniforms.uFogChannel);
  assert.equal(smoke.uniforms.uFogSky, fog.uniforms.uFogSky);
  assert.ok(smoke.uniforms.fogColor);
  smoke.dispose();
});
