import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnowBanks, snowBankSize, snowBankTaper, profileIsPlowed } from '../src/layers/furniture/snowBanks.js';
import { createProfileBuffer } from '../src/layers/ribbonGeometry.js';
import { createLocalFrame } from '../src/core/tileMath.js';
import { winterTheme, defaultTheme } from '../src/index.js';

const banks = winterTheme.terrain.snow.banks;
const frame = createLocalFrame(7.2, 45.9, 15);

test('pas de bourrelet sans neige, grandissant avec la part, nul sous la limite', () => {
  assert.equal(snowBankSize(0, banks), null);
  assert.equal(snowBankSize(banks.minShare, banks), null);
  assert.equal(snowBankSize(0.9, null), null);
  const low = snowBankSize(0.6, banks);
  const high = snowBankSize(1, banks);
  assert.ok(low.height > 0 && low.height < high.height);
  assert.ok(low.width < high.width);
  assert.ok(high.height <= banks.height[1] + 1e-9 && high.width <= banks.width[1] + 1e-9);
});

test("l'effilement des bouts ne descend pas sous son plancher", () => {
  assert.equal(snowBankTaper(100, 4), 1);
  assert.equal(snowBankTaper(0, 4), 0.15);
  assert.ok(snowBankTaper(2, 4) < 1);
});

test('seules les chaussées revêtues sont déneigées', () => {
  for (const p of ['express', 'major', 'minor', 'lane']) assert.ok(profileIsPlowed(p), p);
  for (const p of ['track', 'path', 'steps', 'cycleway']) assert.ok(!profileIsPlowed(p), p);
});

function sweep({ profile = 'minor', altitude = 2000, theme = winterTheme, room = () => 12 } = {}) {
  const path = Array.from({ length: 30 }, (_, i) => ({ x: i * 3, z: 0, distance: i * 3 }));
  const rows = path.map((p, r) => ({ r, x: p.x, z: p.z, distance: p.distance, room: { 1: room(r, 1), [-1]: room(r, -1) } }));
  const buffers = { snowBank: createProfileBuffer() };
  const layer = { theme: { terrain: theme.terrain }, bubble: { frame } };
  const segment = { profile, platform: new Float32Array(30).fill(altitude), halfWidth: 2.5, path };
  buildSnowBanks(layer, { buffers, sampleElevation: () => altitude }, segment, rows);
  return buffers.snowBank.positions.length / 3;
}

test('un bourrelet longe une route revêtue au-dessus de la limite', () => {
  assert.ok(sweep() > 0);
});

test('aucun bourrelet sur un chemin, sous la limite, ni sans réglage de thème', () => {
  assert.equal(sweep({ profile: 'track' }), 0);
  assert.equal(sweep({ profile: 'path' }), 0);
  assert.equal(sweep({ altitude: 100 }), 0);
  assert.equal(sweep({ theme: defaultTheme }), 0);
});

test('la place manquante (carrefour, accès) interrompt le bourrelet', () => {
  const full = sweep();
  const cut = sweep({ room: (r) => (r >= 12 && r <= 17 ? 0 : 12) });
  assert.ok(cut > 0 && cut < full);
});
