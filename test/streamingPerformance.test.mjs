/* Les économies portent sur le travail effectué, jamais sur la sélection. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTheme } from '../src/themes/default.js';
import { GenerationBudget } from '../src/core/generationBudget.js';
import { WorldComposer } from '../src/worldComposer.js';
import { DalleComposer } from '../src/dalleComposer.js';
import { testFrame } from './testFrame.mjs';

test('le budget cède seulement après son seuil et repart après la pause', async () => {
  let now = 0, pauses = 0;
  const budget = new GenerationBudget({ now: () => now, pause: async () => { pauses++; now += 20; } });
  now = 7; await budget.checkpoint(); assert.equal(pauses, 0);
  now = 9; await budget.checkpoint(); assert.equal(pauses, 1);
  now = 30; await budget.checkpoint(); assert.equal(pauses, 1);
  now = 40; await budget.checkpoint(); assert.equal(pauses, 2);
});

/** Un compositeur dont les dalles se posent sans rien fabriquer. */
function compositeur() {
  const calls = [], here = { x: 0, z: 0 };
  const layer = name => ({ rebuildSteps: function* () { calls.push(name); },
    setPlants() {}, update() {}, sync() {}, invalidate() {}, setRelief() {}, setSeaDistance() {}, setAnimals() {},
    setTractors() {}, setTracks() {}, setVerges() {}, paintVerges() {}, applyTown() {} });
  const bubble = {
    setWaterRelief: () => calls.push('eau'), elevation: { zoom: 12, tiles: new Map() }, surfaceGeneration: 0, tiles: new Map(), layGround() {}, dropGround() {},
    frame: { ...testFrame, toLocal: () => ({ ...here }) },
    materials: { syncGroundClass() {}, setTunnelMouths() {} },
  };
  const floodSlots = { lay() {}, drop() {} };
  const root = { add() {} };
  const dalles = new DalleComposer({ root, bubble, theme: defaultTheme, layers: { buildings: { floodSlots } } });
  const posees = [], rendues = [];
  dalles.build = async (source, { dalle, near }, region, run) => {
    if (!await run('dalle', (function* () { yield; })())) return null;
    posees.push(dalle.key);
    return { dalle, near, epoch: dalles.epoch, missing: 0, reliefMissing: [], tiles: [], ground: { dalle },
      group: { traverse() {}, removeFromParent() {} }, buildings: { cells: { group: { children: [] } } } };
  };
  const drop = dalles.drop;
  dalles.drop = function (key) { rendues.push(key); return drop.call(this, key); };
  const composer = Object.assign(Object.create(WorldComposer.prototype), {
    disposed: false, _refreshing: false, root, theme: defaultTheme, landscape: { region: {} },
    _updateLandscape: () => false, _distributeRegion() {}, _wantedTiles: () => [{ x: 1, y: 2 }],
    _assembleFurniture: function* () { calls.push('mobilier'); }, _tracksAround: () => [],
    vectorTiles: { missing: () => 0, load: async () => null, forEachFeature() {} },
    bubble, dalles, groundClass: layer('sol'), bridges: {}, buildings: layer(), furniture: {},
    vegetation: layer(), crops: layer(), life: layer(), fauna: layer(), tractors: layer(), trains: layer(),
  });
  return { composer, calls, here, posees, rendues };
}

const SCENE = ['eau', 'sol', 'mobilier'];

test('une dalle posée ne se refait pas : avancer ne bâtit que celles qui entrent', async () => {
  const { composer, calls, here, posees, rendues } = compositeur();
  assert.equal(await composer.refresh(0, 0, { force: true }), true);
  assert.deepEqual(calls, SCENE);
  const premieres = new Set(posees);
  assert.ok(premieres.size > 20 && premieres.size === posees.length);
  posees.length = 0;
  assert.equal(await composer.refresh(0, 0), false, 'sur place, rien ne se refait');
  here.x = 900;
  assert.equal(await composer.refresh(0, 0), true);
  assert.ok(posees.length > 0 && posees.length < premieres.size);
  const vivantes = composer.dalles.live;
  assert.ok(rendues.length > 0 && rendues.every((key) => !vivantes.has(key)), 'ce qui sort est rendu');
  // Une dalle déjà posée ne revient que pour gagner son détail.
  for (const key of posees) if (premieres.has(key)) assert.equal(vivantes.get(key).near, true);
});

test('une demande forcée garde les dalles posées ; une région neuve les refait toutes', async () => {
  const { composer, posees } = compositeur();
  await composer.refresh(0, 0, { force: true });
  const total = posees.length;
  posees.length = 0;
  await composer.refresh(0, 0, { force: true });
  assert.equal(posees.length, 0);
  composer._updateLandscape = () => true;
  await composer.refresh(0, 0);
  assert.equal(posees.length, total);
});

test('une dalle bâtie sans tout son relief se refait quand le relief change', async () => {
  const { composer, posees } = compositeur();
  await composer.refresh(0, 0, { force: true });
  posees.length = 0;
  const [content] = composer.dalles.live.values();
  content.reliefMissing = ['3/4'];
  assert.equal(await composer.refresh(0, 0), false);
  composer.bubble.elevation.tiles.set('12/3/4', {});
  assert.equal(await composer.refresh(0, 0), true);
  assert.deepEqual(posees, [content.dalle.key]);
});

test('une tentative réseau sans donnée nouvelle ne relance pas la génération', async () => {
  const { composer, calls } = compositeur();
  await composer.refresh(0, 0, { force: true }); calls.length = 0;
  composer.vectorTiles.missing = tiles => tiles.length;
  assert.equal(await composer.refresh(0, 0), false); assert.deepEqual(calls, []);
  const entry = {}; composer.vectorTiles.load = async () => entry;
  assert.equal(await composer.refresh(0, 0), true); assert.ok(calls.includes('sol'));
});

test('une destruction pendant une pause empêche toute étape suivante', async t => {
  const { composer, calls } = compositeur();
  t.mock.method(GenerationBudget.prototype, 'checkpoint', async () => { composer.disposed = true; });
  assert.equal(await composer.refresh(0, 0, { force: true }), false);
  assert.deepEqual(calls, []); assert.equal(composer._refreshing, false);
  assert.equal(composer._refreshTask, null);
});

test('le recentrage attend une reconstruction déjà en cours', async () => {
  const { composer } = compositeur();
  let release, centered = false;
  composer._refreshTask = new Promise(resolve => { release = resolve; });
  composer.bubble.setCenter = async () => { centered = true; return true; };
  const task = composer.setCenter(0, 0);
  await Promise.resolve(); assert.equal(centered, false);
  release(); assert.equal(await task, true); assert.equal(centered, true);
});

test('le compositeur ferme une couche suspendue avant de poursuivre après destruction', async t => {
  const { composer } = compositeur();
  let started = false, closed = false, published = false;
  composer._assembleFurniture = function* () {
    started = true;
    try { yield; published = true; } finally { closed = true; }
  };
  t.mock.method(GenerationBudget.prototype, 'checkpoint', async () => { if (started) composer.disposed = true; });
  assert.equal(await composer.refresh(0, 0, { force: true }), false);
  assert.equal(closed, true); assert.equal(published, false);
  assert.equal(composer._building, false); assert.equal(composer._incompleteRefresh, true);
});

test('les arbres se reposent sur les seules tuiles dont la dalle vient d’être posée', async () => {
  const { composer, posees } = compositeur();
  composer.bubble.tiles.set('a', { key: 'a', x: 0, y: 0 });
  let resettled = null;
  composer.vegetation.sync = (options) => { if (options) resettled = options.resettled; };
  await composer.refresh(0, 0, { force: true });
  assert.deepEqual([...resettled], [], 'une tuile hors des dalles garde ses arbres');
  const [, x, y] = posees[0].split('/').map(Number);
  composer.bubble.tiles.set('b', { key: 'b', x, y });
  composer.dalles.invalidate();
  await composer.refresh(0, 0);
  assert.deepEqual([...resettled], ['b']);
});

test('le profilage des pauses mesure l’attente seule, sans le travail CPU', async () => {
  let now=0;
  const waits=[];
  const budget=new GenerationBudget({milliseconds:8,now:()=>now,pause:async()=>{now+=20;},onPause:ms=>waits.push(ms)});
  now=7;await budget.checkpoint();assert.deepEqual(waits,[]);
  now=9;await budget.checkpoint();assert.deepEqual(waits,[20]);
  now=38;await budget.checkpoint();assert.deepEqual(waits,[20,20]);
});
