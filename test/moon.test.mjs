/*
 * La lune suit la date : sa phase et sa place viennent du calcul, vérifiées
 * ici contre des dates connues de l'almanach.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { sunDirection, moonDirection, moonIllumination } from '../src/environment/shadowFrame.js';
import { SceneEnvironment } from '../src/environment/sceneEnvironment.js';

const PARIS = [48.85, 2.35];
const lit = (iso) => moonIllumination(sunDirection(new Date(iso), ...PARIS), moonDirection(new Date(iso), ...PARIS));

async function environment() {
  const THREE = await import('three');
  const { Sky } = await import('three/examples/jsm/objects/Sky.js');
  return new SceneEnvironment({ THREE, Sky, scene: new THREE.Scene(), fogRadius: 1000 });
}

test('la phase est celle de l’almanach', () => {
  assert.ok(lit('2026-08-12T17:37:00Z') < 0.01, 'nouvelle lune (éclipse de soleil)');
  assert.ok(Math.abs(lit('2026-08-20T02:46:00Z') - 0.5) < 0.04, 'premier quartier');
  assert.ok(lit('2026-08-28T04:18:00Z') > 0.99, 'pleine lune (éclipse de lune)');
  assert.ok(lit('2026-12-24T01:28:00Z') > 0.98, 'pleine lune de décembre');
});

test('le jeune croissant est à l’ouest le soir, le vieux à l’est le matin', () => {
  const evening = moonDirection(new Date('2026-08-16T19:00:00Z'), ...PARIS);
  const morning = moonDirection(new Date('2026-08-09T04:00:00Z'), ...PARIS);
  assert.ok(evening.y > 0 && evening.x < 0);
  assert.ok(morning.y > 0 && morning.x > 0);
});

test('en nuit américaine, la lumière vient de la lune levée, sinon de l’opposé du soleil', async () => {
  const env = await environment();
  const night = (iso) => {
    env.update({ date: new Date(iso), lat: PARIS[0], lng: PARIS[1], dayForNight: 1 });
    return env._lightDir;
  };
  const full = night('2026-12-24T00:00:00Z');
  assert.deepEqual(full, env._moonDir);
  assert.ok(env.uniforms.uMoonGlow.value > 0.95);

  const moonless = night('2026-08-13T00:00:00Z');
  assert.ok(env._moonDir.y < 0, 'lune couchée');
  assert.equal(moonless.y, -env._sunDir.y);
  assert.equal(env.uniforms.uMoonGlow.value, 0);
  assert.ok(env.sun.intensity > 0, 'la nuit reste éclairée');
  env.dispose();
});
