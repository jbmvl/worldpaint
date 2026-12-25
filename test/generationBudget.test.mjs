/* Le budget d'une reconstruction forcée suit ce que l'image laisse libre. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ImageRoom } from '../src/core/generationBudget.js';

/** `count` images espacées de `interval` ms dont le travail en prend `cost`. */
function watch(room, { interval, cost, count = 60, from = 0 }) {
  for (let i = 0; i < count; i++) room.observe(from + i * interval, from + i * interval + cost);
  return room.milliseconds;
}

test('sans image vue, le budget reste au plancher', () => {
  assert.equal(new ImageRoom().milliseconds, 8);
});

test('une image légère laisse jusqu’à 12 ms, jamais moins de 8', () => {
  assert.equal(watch(new ImageRoom(), { interval: 1000 / 60, cost: 0 }), 12);
  assert.equal(watch(new ImageRoom(), { interval: 1000 / 60, cost: 8 }), 8);
});

test('un plancher qui fait déjà manquer l’image suivante s’étend jusqu’à celle d’après', () => {
  assert.equal(watch(new ImageRoom(), { interval: 1000 / 120, cost: 1 }), 12);
  assert.equal(watch(new ImageRoom(), { interval: 1000 / 60, cost: 14 }), 12);
});

test('une image manquée n’élargit pas le budget', () => {
  assert.ok(Math.abs(watch(new ImageRoom(), { interval: 50, cost: 6 }) - watch(new ImageRoom(), { interval: 1000 / 60, cost: 6 })) < 1e-6);
});

test('une image chère resserre tout de suite, une image légère desserre peu à peu', () => {
  const room = new ImageRoom();
  watch(room, { interval: 1000 / 60, cost: 0 });
  assert.equal(watch(room, { interval: 1000 / 60, cost: 8, count: 1, from: 1000 }), 8);
  assert.ok(watch(room, { interval: 1000 / 60, cost: 0, count: 1, from: 1017 }) < 9);
});
