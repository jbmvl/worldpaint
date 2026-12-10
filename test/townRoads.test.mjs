/* La voirie retire chemins et voies piétonnes de toute emprise bâtie, village compris. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { UrbanMask } from '../src/layers/settlement.js';
import { filterTownRoads } from '../src/layers/townRoads.js';
import { lngToTileX, latToTileY } from '../src/core/tileMath.js';
import { defaultTheme } from '../src/themes/default.js';

const square = (cx, cz, half) => [
  { x: cx - half, z: cz - half }, { x: cx + half, z: cz - half },
  { x: cx + half, z: cz + half }, { x: cx - half, z: cz + half },
];

test('UrbanMask anyPlace : un village sans lieu urbain couvre son emprise, et elle seule', () => {
  const mask = new UrbanMask({
    builtUp: [square(0, 0, 300)],
    greens: [square(100, 100, 40), square(5000, 0, 40)],
    places: [{ x: 0, z: 0, class: 'village' }],
    anyPlace: true,
  });
  assert.equal(mask.any, true);
  assert.equal(mask.covers(0, 0), true, 'dans l’emprise du village');
  assert.equal(mask.covers(100, 100), false, 'le vert reste vert');
  assert.equal(mask.covers(1000, 0), false, 'hors emprise');
  assert.equal(mask.greens.length, 1, 'le vert loin de tout bâti n’est pas gardé');
  assert.equal(new UrbanMask({ anyPlace: true }).any, false);
});

test('filterTownRoads retire le chemin du village et garde celui des champs et la route', () => {
  const frame = { origin: { x: lngToTileX(0, 0), y: latToTileY(0, 0) }, scale: 40075016, zoom: 0 };
  const deg = 1 / 111320;
  const line = (x0, x1) => ({ type: 'LineString', coordinates: [[x0 * deg, 0], [x1 * deg, 0]] });
  const features = [
    [line(-50, 50), { class: 'path' }],
    [line(4000, 4100), { class: 'path' }],
    [line(-50, 50), { class: 'primary' }],
  ];
  const source = { forEachFeature: (layer, tiles, callback) => { for (const [g, p] of features) callback(g, p); } };
  const urban = new UrbanMask({ builtUp: [square(0, 0, 300)], anyPlace: true });
  const view = filterTownRoads(source, { urban, profiles: defaultTheme.roads.profiles, frame });
  const seen = [];
  view.forEachFeature('transportation', [], (geometry, properties) => seen.push([properties.class, geometry.coordinates[0][0] / deg]));
  assert.deepEqual(seen.map(([c, x]) => [c, Math.round(x)]), [['path', 4000], ['primary', -50]]);
  assert.equal(filterTownRoads(source, { urban: new UrbanMask({ anyPlace: true }), profiles: defaultTheme.roads.profiles, frame }), source,
    'sans emprise bâtie, la source passe telle quelle');
});
