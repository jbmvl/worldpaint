/*
 * Jour assombri : miroir de la nuit américaine, un réglage qui assombrit le
 * jour sans en faire une nuit.
 *
 * Mêmes promesses, retournées. À 0, rien ne bouge. De nuit, rien ne bouge
 * non plus. Le jour, la voûte et le brouillard descendent ensemble, sans
 * jamais s'éclaircir, et les lumières artificielles restent éteintes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lightingFor,
  duskSkyFactor,
  DUSK_FOR_DAY_HORIZON_LUMINANCE,
} from '../src/environment/skyModel.js';
import { SceneEnvironment } from '../src/environment/sceneEnvironment.js';

const luminance = (rgb) => rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;

test('à 0, l’éclairage est celui d’avant, à toute heure', () => {
  for (const sunY of [-0.6, -0.1, 0, 0.1, 0.5, 0.9]) {
    assert.deepEqual(lightingFor(sunY, 0, 0), lightingFor(sunY));
  }
});

test('de nuit, le jour assombri ne change rien', () => {
  for (const sunY of [-0.6, -0.3, -0.1]) {
    assert.deepEqual(lightingFor(sunY, 0, 1), lightingFor(sunY, 0, 0));
    assert.deepEqual(lightingFor(sunY, 1, 1), lightingFor(sunY, 1, 0), 'compatible avec la nuit américaine');
  }
});

test('le jour, il baisse soleil et ambiance, sans descendre à la nuit', () => {
  const noon = lightingFor(0.9, 0, 0);
  const dim = lightingFor(0.9, 0, 1);
  const night = lightingFor(-0.5, 0, 0);
  assert.ok(dim.sun < noon.sun && dim.ambient < noon.ambient);
  assert.ok(dim.sun > night.sun && dim.ambient > night.ambient, 'reste un jour');
  assert.equal(dim.nightBlend, 0, 'le jour reste le jour pour les lumières artificielles');
  const half = lightingFor(0.9, 0, 0.5);
  assert.ok(half.sun < noon.sun && half.sun > dim.sun, 'progressif');
});

test('le gain du ciel descend jusqu’à la cible, sans jamais éclaircir', () => {
  const target = DUSK_FOR_DAY_HORIZON_LUMINANCE;
  assert.ok(Math.abs(1.6 * duskSkyFactor(1.6, target, 1) - target) < 1e-9);
  assert.equal(duskSkyFactor(1.6, target, 0), 1);
  assert.equal(duskSkyFactor(target / 2, target, 1), 1, 'un crépuscule n’est jamais éclairci');
  const half = duskSkyFactor(1.6, target, 0.5);
  assert.ok(half < 1 && half > duskSkyFactor(1.6, target, 1), 'progressif');
});

async function environment() {
  const THREE = await import('three');
  const { Sky } = await import('three/examples/jsm/objects/Sky.js');
  return new SceneEnvironment({ THREE, Sky, scene: new THREE.Scene(), fogRadius: 1000 });
}

const MIDNIGHT = { date: new Date('2026-07-01T23:00:00Z'), lat: 48.85, lng: 2.35 };
const NOON = { date: new Date('2026-07-01T12:00:00Z'), lat: 48.85, lng: 2.35 };

test('à midi, voûte, horizon et lumière descendent ensemble', async () => {
  const env = await environment();
  env.update({ ...NOON, duskForDay: 0 });
  const bright = { gain: env.uniforms.uSkyGain.value, fog: env.fog.color.clone(), sun: env.sun.intensity, night: env.nightMix };

  env.update({ ...NOON, duskForDay: 1 });
  assert.ok(env.uniforms.uSkyGain.value < bright.gain, 'la voûte s’assombrit');
  assert.ok(luminance(env.fog.color.toArray()) < luminance(bright.fog.toArray()), 'l’horizon aussi');
  assert.ok(env.sun.intensity < bright.sun);
  assert.equal(env.nightMix, bright.night, 'le jour reste le jour');

  env.update(NOON);
  assert.equal(env.duskForDay, 1, 'omis, le réglage est reconduit');
  env.dispose();
});

test('de nuit, l’environnement est identique avec ou sans jour assombri', async () => {
  const env = await environment();
  env.update({ ...MIDNIGHT, duskForDay: 0 });
  const before = { intensity: env.sun.intensity, gain: env.uniforms.uSkyGain.value, fog: env.fog.color.clone() };
  env.update({ ...MIDNIGHT, duskForDay: 1 });
  assert.equal(env.sun.intensity, before.intensity);
  assert.equal(env.uniforms.uSkyGain.value, before.gain);
  assert.ok(env.fog.color.equals(before.fog));
  env.dispose();
});
