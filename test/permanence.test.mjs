/* Le même sol rend le même décor, d'où que l'on parte : les règles qui l'assurent, lues dans deux repères. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalFrame, lngToTileX, latToTileY } from '../src/core/tileMath.js';
import { cellRandomAt, positionSeed, worldCellAt, worldCellsIn } from '../src/core/groundSeed.js';
import { RoadContinuity } from '../src/layers/roadContinuity.js';
import { catenaryMasts } from '../src/layers/railwayLayer.js';
import { abscissesVoirie } from '../src/layers/streetMasonry.js';
import { junctionSurface } from '../src/layers/roadJunctions.js';
import { snowOrigin } from '../src/terrain/snowCover.js';
import { CLASS_AREA_M, CLASS_PIXELS, poolShareAt, snapToGround, toTexel } from '../src/terrain/groundClassMap.js';

const ZOOM = 14;
const here = createLocalFrame(4.832, 45.757, ZOOM);
const elsewhere = createLocalFrame(4.8247, 45.7532, ZOOM);
const local = (frame, [lng, lat]) => ({
  x: (lngToTileX(lng, ZOOM) - frame.origin.x) * frame.scale,
  z: (latToTileY(lat, ZOOM) - frame.origin.y) * frame.scale,
});
const LINE = [[4.8201, 45.7543], [4.8262, 45.7551], [4.8333, 45.7572], [4.8391, 45.7569]];
const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message ?? ''} ${a} / ${b}`);

test('deux départs voisins partagent l’échelle du repère', () => {
  assert.equal(here.scale, elsewhere.scale);
});

test('une maille du monde garde son identifiant et son tirage d’un repère à l’autre', () => {
  for (const point of LINE) {
    const a = local(here, point), b = local(elsewhere, point);
    assert.deepEqual(worldCellAt(here, a.x, a.z, 12), worldCellAt(elsewhere, b.x, b.z, 12));
    assert.equal(cellRandomAt(here, a.x, a.z, 12, 3), cellRandomAt(elsewhere, b.x, b.z, 12, 3));
  }
});

test('le milieu de deux sommets OSM garde sa graine d’un repère à l’autre', () => {
  const tx = Math.floor(here.origin.x), ty = Math.floor(here.origin.y);
  for (let i = 0; i < 400; i++) {
    const x = tx + (i * 7 + 0.5) / 4096, y = ty + (i * 5 + 0.5) / 4096;
    const [a, b] = [here, elsewhere].map((frame) => {
      const p = frame.tileToLocal(x, y);
      return positionSeed(frame, p.x, p.z, 3);
    });
    assert.equal(a, b, `sommet ${i}`);
  }
});

test('la maille d’un point est celle que la grille du monde visite', () => {
  const cells = [...worldCellsIn(here, -40, -40, 40, 40, 12)];
  assert.ok(cells.length > 20);
  for (const { x, z } of cells) {
    const inside = worldCellAt(here, x + 6, z + 6, 12);
    assert.deepEqual(worldCellAt(here, x + 1, z + 1, 12), inside);
  }
});

test('une route neuve prend la même origine et le même sens d’où que l’on parte', () => {
  const read = (frame, points) => {
    const chain = { profile: 'minor', points, anchors: points.map(() => false), oneway: points.map(() => 1) };
    return { chain, ...new RoadContinuity(frame).resolve(chain) };
  };
  const a = read(here, LINE.map((p) => local(here, p)));
  const b = read(elsewhere, LINE.map((p) => local(elsewhere, p)).reverse());
  for (let i = 0; i < LINE.length; i++) near(a.distance[i], b.distance[i], 1e-6);
  assert.ok(a.chain.points.at(-1).x > a.chain.points[0].x);
  assert.ok(b.chain.points.at(-1).x > b.chain.points[0].x);
  assert.deepEqual(b.chain.oneway, [-1, -1, -1, -1], 'le sens de circulation suit le retournement');
});

test('les poteaux de caténaire tombent au même endroit d’où que l’on parte', () => {
  const at = (frame) => catenaryMasts(LINE.map((p) => local(frame, p)), frame);
  const a = at(here), b = at(elsewhere);
  const shift = local(elsewhere, LINE[0]).x - local(here, LINE[0]).x;
  assert.ok(a.length > 20);
  assert.equal(a.length, b.length);
  a.forEach((mast, i) => {
    near(b[i].x - shift, mast.x, 1e-6);
    near(b[i].tx, mast.tx, 1e-9);
  });
});

test('joints, enrobé des carrefours et flaques se lisent en mètres du monde', () => {
  const a = local(here, LINE[1]), b = local(elsewhere, LINE[1]);
  const oa = snowOrigin(here), ob = snowOrigin(elsewhere);
  near(abscissesVoirie([a], oa)[0], abscissesVoirie([b], ob)[0], 1e-6);

  const surface = (p, origin) => junctionSurface({ deck: 0, vertices: [p], triangles: [[0, 0, 0]] }, 0, { origin }).uvs;
  const phase = (u) => u - Math.floor(u);
  surface(a, oa).forEach((u, i) => near(phase(u), phase(surface(b, ob)[i]), 1e-6));

  near(poolShareAt(a.x + oa[0], a.z + oa[1], 0.5), poolShareAt(b.x + ob[0], b.z + ob[1], 0.5), 1e-6);
});

test('un texel de la carte du sol couvre le même sol d’un repère à l’autre', () => {
  const step = CLASS_AREA_M / CLASS_PIXELS;
  for (const point of LINE) {
    const [a, b] = [here, elsewhere].map((frame) => {
      const start = frame.origin.x * frame.scale;
      const x = local(frame, point).x;
      const snapped = snapToGround(x - CLASS_AREA_M / 2, start, step);
      assert.ok(Math.abs(snapped - (x - CLASS_AREA_M / 2)) <= step / 2 + 1e-6);
      return snapped + start;
    });
    near(a, b, 1e-5);
  }
});

test('un bord tombe sur la même part de texel, quelle que soit l’origine de la carte', () => {
  const perMeter = CLASS_PIXELS / CLASS_AREA_M;
  const start = here.origin.x * here.scale;
  const [a, b] = [-2107.3, -1548.9].map((x) => snapToGround(x, start, 1 / perMeter));
  const texels = Math.round((b - a) * perMeter);
  for (let k = 0; k < 200; k++) {
    // Milieux de texel : là où l'arrondi décide de ce qui est peint.
    const x = a + (900 + k + 0.5) / perMeter;
    assert.equal(toTexel(x, a, perMeter) - toTexel(x, b, perMeter), texels);
  }
});
