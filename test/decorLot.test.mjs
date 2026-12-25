import test from 'node:test';
import assert from 'node:assert/strict';
import { COLUMN_M, DecorLot, LotList, WHOLE_LOT, columnKey, lotOf } from '../src/core/decorLot.js';

const grid = [];
for (let x = -700; x <= 900; x += 23) for (let z = -700; z <= 700; z += 23) grid.push({ x, z });

test('un point du sol appartient à un seul lot, et la portée est pleine', () => {
  const first = new DecorLot({ x: 0, z: 0, radius: 110, fringe: 40 });
  const second = new DecorLot({ x: 0, z: 0, radius: 375 }, [first]);
  const third = new DecorLot({ x: 115, z: 0, radius: 375 }, [first, second]);
  for (const p of grid) {
    const owners = [first, second, third].filter((lot) => lot.owns(p.x, p.z)).length;
    const reached = Math.hypot(p.x, p.z) < 375 || Math.hypot(p.x - 115, p.z) < 375;
    assert.equal(owners, reached ? 1 : 0);
    if (third.shows(p.x, p.z)) assert.ok(third.covers(p.x, p.z) && third.reads(p.x, p.z));
  }
});

test('la frange se montre sans être acquise', () => {
  const lot = new DecorLot({ x: 0, z: 0, radius: 110, fringe: 40 });
  assert.ok(lot.shows(130, 0) && !lot.owns(130, 0) && !lot.shows(151, 0));
  const list = new LotList();
  assert.equal(list.put([{ x: 0, z: 0 }, { x: 130, z: 0 }], lot).length, 2);
  const next = new DecorLot({ x: 0, z: 0, radius: 375 }, [lot]);
  assert.deepEqual(list.put([{ x: 0, z: 0 }, { x: 130, z: 0 }], next), [{ x: 0, z: 0 }, { x: 130, z: 0 }]);
});

test('une colonne rendue est rebâtie par le lot suivant, une colonne proche reste', () => {
  const lot = new DecorLot({ x: 0, z: 0, radius: 375 });
  assert.equal(lot.release(700, 0, 415), false);
  assert.ok(!lot.holds(-300, 0) && lot.holds(300, 0));
  assert.ok(lot.gone.has(columnKey(-300, 0)) && COLUMN_M > 0);
  const back = new DecorLot({ x: 0, z: 0, radius: 375 }, [lot]);
  assert.ok(back.owns(-300, 0) && !back.owns(300, 0));
  assert.equal(lot.release(5000, 0, 415), true);
});

test('sans lot, une couche bâtit tout', () => {
  assert.equal(lotOf(null), WHOLE_LOT);
  const items = [{ x: 1e6, z: 0 }];
  assert.equal(new LotList().put(items, WHOLE_LOT), items);
});
