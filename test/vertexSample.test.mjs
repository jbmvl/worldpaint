import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TerrainBubble } from '../src/terrain/terrainBubble.js';

/** Bulle nue sur un relief `heightAt`, qui compte ses lectures. */
function bubbleOn(elevation) {
  return Object.assign(Object.create(TerrainBubble.prototype), {
    elevation, _demScale: 1, segmentsByRing: [8], _centerTile: { x: 0, y: 0 }, zoom: 15,
  });
}

const source = (heightAt, revision) => ({
  revision,
  reads: 0,
  sampleTile(tx, ty, fallback) {
    this.reads++;
    return heightAt(tx, ty) ?? fallback;
  },
});

const relief = (tx, ty) => Math.sin(tx * 7.3) * 40 + Math.cos(ty * 5.1) * 25;

test('les sommets gardés rendent la surface au bit près, dans tout ordre de lecture', () => {
  const kept = bubbleOn(source(relief, 1)), plain = bubbleOn(source(relief, undefined));
  for (let k = 0; k < 20000; k++) {
    // Assez étendu pour que des sommets se disputent la même place.
    const tx = ((k * 0.6180339887) % 1) * 30, ty = ((k * 0.7548776662) % 1) * 30;
    assert.equal(kept.surfaceElevationAtTile(tx, ty), plain.surfaceElevationAtTile(tx, ty));
  }
  const before = kept.elevation.reads;
  kept.surfaceElevationAtTile(3.01, 4.01);
  kept.surfaceElevationAtTile(3.02, 4.02);
  assert.ok(kept.elevation.reads - before <= 4, 'une même cellule ne se lit qu’une fois');
});

test('un MNT rechargé ou absent ne laisse rien de périmé', () => {
  let height = 10;
  const elevation = source(() => height, 1), bubble = bubbleOn(elevation);
  assert.equal(bubble.surfaceElevationAtTile(0.3, 0.3), 10);
  height = 20;
  elevation.revision++;
  assert.equal(bubble.surfaceElevationAtTile(0.3, 0.3), 20);
  height = null;
  elevation.revision++;
  assert.equal(bubble.surfaceElevationAtTile(0.3, 0.3, 5), 5);
  assert.equal(bubble.surfaceElevationAtTile(0.3, 0.3, -1), -1, 'la valeur de repli est celle de l’appelant');
});
