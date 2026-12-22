/* Les feux d'artifice : programme reproductible, bornes, vie d'un tir, recentrage. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Fireworks, FIREWORK_KINDS, MAX_SHELLS, MAX_SHOWS, MAX_SPARKS, fireworkBuffers, planFireworks } from '../src/layers/fireworks.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { defaultTheme } from '../src/themes/default.js';

const site = { lng: 2.2945, lat: 48.8584, x: 0, y: 30, z: 0 };
const frame = createLocalFrame(site.lng, site.lat, 14);
const layer = () => new Fireworks({ THREE, scene: new THREE.Scene(), theme: defaultTheme });

test('une graine donne toujours le même feu', () => {
  assert.deepEqual(planFireworks({ shells: 20 }, 7), planFireworks({ shells: 20 }, 7));
  assert.notDeepEqual(planFireworks({ shells: 20 }, 7), planFireworks({ shells: 20 }, 8));
});

test('le programme tient ses bornes, même mal demandé', () => {
  const { shells } = planFireworks({ shells: 5000, kinds: ['willow', 'inconnu'], heightM: [100, 150] }, 3);
  assert.equal(shells.length, MAX_SHELLS);
  assert.ok(shells.every((s) => s.kind === 'willow'));
  assert.ok(shells.every((s) => s.by >= 100 && s.by <= 150));
  const wild = planFireworks({ shells: NaN, durationS: 'x', spreadM: -3, kinds: ['inconnu'] }, 3);
  assert.ok(wild.shells.length > 0 && Number.isFinite(wild.durationS));
  assert.ok(wild.shells.every((s) => FIREWORK_KINDS[s.kind] && Number.isFinite(s.by)));
  const { count } = fireworkBuffers(shells, defaultTheme.fireworks.colors, defaultTheme.fireworks.gold, 3);
  assert.ok(count > 0 && count <= MAX_SPARKS);
});

test('un tir rend ses éclatements, puis s’éteint et libère la scène', () => {
  const fireworks = layer();
  const show = fireworks.launch(site, frame, { shells: 12, seed: 5 });
  assert.equal(show.bursts.length, 12);
  assert.ok(show.bursts.every((b) => b.atS < show.durationS && b.y > site.y));
  assert.equal(fireworks.scene.children.length, 1);
  fireworks.advance(show.durationS / 2, frame);
  assert.equal(show.done, false);
  fireworks.advance(show.durationS, frame);
  assert.equal(show.done, true);
  assert.equal(fireworks.scene.children.length, 0);
  show.stop();
});

test('`stop` éteint aussitôt ; au-delà du plafond, le plus ancien cède', () => {
  const fireworks = layer();
  const shows = Array.from({ length: MAX_SHOWS + 1 }, () => fireworks.launch(site, frame, { shells: 1 }));
  assert.equal(fireworks.shows.length, MAX_SHOWS);
  assert.equal(shows[0].done, true);
  shows[1].stop();
  assert.equal(shows[1].done, true);
  fireworks.dispose();
  assert.equal(fireworks.scene.children.length, 0);
});

test('un recentrage déplace le feu avec le monde', () => {
  const fireworks = layer();
  fireworks.launch(site, frame, { shells: 1 });
  const moved = createLocalFrame(site.lng + 0.01, site.lat, 14);
  fireworks.advance(0.1, moved);
  const at = moved.toLocal(site.lng, site.lat);
  assert.ok(Math.abs(at.x) > 100);
  assert.ok(Math.abs(fireworks.shows[0].mesh.position.x - at.x) < 1e-6);
});
