/* Le partage de l'atlas d'enseignes entre les dalles posées. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LabelAtlas } from '../src/materials/labelAtlas.js';

/** Atlas à `room` cases, qui ne peint rien. */
function atlas(room) {
  const bare = Object.create(LabelAtlas.prototype);
  const placed = new Map();
  return Object.assign(bare, {
    placed,
    reset() { placed.clear(); },
    place(text) {
      if (!placed.has(text) && placed.size < room) placed.set(text, { u0: 0, v0: 0, u1: 1, v1: 1 });
      return placed.get(text) ?? null;
    },
  });
}

/** Carnet d'une dalle : un quad par `[nom, x]`. */
function recipe(...signs) {
  const names = [...new Set(signs.map(([name]) => name))];
  return {
    positions: signs.flatMap(([, x]) => Array.from({ length: 6 }, () => [x, 0, 0]).flat()),
    normals: new Array(signs.length * 18).fill(0),
    uvs: new Array(signs.length * 12).fill(0),
    painted: new Array(signs.length * 6).fill(0),
    requests: signs.map(([name]) => names.indexOf(name)),
    notes: names.map((name) => ({ kind: 'place', args: [name] })),
  };
}

test('un atlas plein sert les enseignes les plus proches, de quelque dalle qu’elles viennent', () => {
  const full = atlas(2);
  const recipes = [recipe(['loin', 200], ['près', 10]), recipe(['très loin', 400], ['voisin', 20])];
  const out = full.unfold(recipes, { x: 0, z: 0 });
  assert.deepEqual([...full.placed.keys()], ['près', 'voisin']);
  assert.equal(out.positions.length, 2 * 18);
  full.unfold(recipes, { x: 400, z: 0 });
  assert.deepEqual([...full.placed.keys()], ['très loin', 'loin']);
});

test('un nom répété se place à la distance de sa plus proche enseigne et sert tous ses quads', () => {
  const full = atlas(1);
  const out = full.unfold([recipe(['bar', 300], ['tabac', 50], ['bar', 5])], { x: 0, z: 0 });
  assert.deepEqual([...full.placed.keys()], ['bar']);
  assert.equal(out.positions.length, 2 * 18);
});
