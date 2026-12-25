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
  const shared = [...expected.values()].filter((items) => items.length > 1).length;
  let seen = 0;
  for (let slot = grid.nextShared(); slot >= 0; slot = grid.nextShared(slot)) {
    const { cx, cz, first } = grid.cellAt(slot);
    assert.deepEqual(read(first), expected.get(`${cx},${cz}`));
    seen++;
  }
  assert.equal(seen, shared);
});

test('un segment est rangé dans toutes les cellules à sa portée, pas dans toute sa boîte', () => {
  const next = random(23);
  const cell = 12;
  let boxes = 0, filled = 0;
  for (let k = 0; k < 400; k++) {
    const reach = k % 2 ? 3 : 0;
    const ax = next() * 300 - 150, az = next() * 300 - 150;
    const bx = k % 5 === 0 ? ax : next() * 300 - 150, bz = k % 7 === 0 ? az : next() * 300 - 150;
    const grid = new RoadGrid();
    grid.addAlong(ax, az, bx, bz, reach, cell, k);
    // Tout point à portée du segment doit y retrouver l'arête.
    for (let i = 0; i <= 200; i++) {
      const angle = next() * 7, x = ax + (bx - ax) * (i / 200) + Math.cos(angle) * reach, z = az + (bz - az) * (i / 200) + Math.sin(angle) * reach;
      assert.ok(grid.first(Math.floor(x / cell), Math.floor(z / cell)) >= 0);
    }
    assert.equal(grid.nextShared(), -1);
    filled += grid.count;
    boxes += (Math.abs(bx - ax) / cell + 1) * (Math.abs(bz - az) / cell + 1);
  }
  assert.ok(filled < boxes / 2);
});
