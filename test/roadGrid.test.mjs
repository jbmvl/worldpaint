/*
 * Grille à plat du graphe routier : chaque cellule relit ses entrées dans l'ordre.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoadGrid } from '../src/layers/roadGrid.js';

const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test('chaque cellule relit ses entrées dans l’ordre d’ajout, agrandissements compris', () => {
  const next = random(11);
  const grid = new RoadGrid(4);
  const expected = new Map();
  for (let i = 0; i < 5000; i++) {
    const cx = Math.floor(next() * 60) - 30, cz = Math.floor(next() * 60) - 30;
    grid.add(cx, cz, i);
    const key = `${cx},${cz}`;
    expected.set(key, [...(expected.get(key) ?? []), i]);
  }
  const read = (first) => {
    const items = [];
    for (let i = first; i >= 0; i = grid.next[i]) items.push(grid.items[i]);
    return items;
  };
  for (const [key, items] of expected) assert.deepEqual(read(grid.first(...key.split(',').map(Number))), items);
  assert.equal(grid.first(500, 500), -1);
  const cells = [...grid.cells()].map((slot) => grid.cellAt(slot));
  assert.equal(cells.length, expected.size);
  for (const { cx, cz, first } of cells) assert.deepEqual(read(first), expected.get(`${cx},${cz}`));
});
