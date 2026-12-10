import test from 'node:test';
import assert from 'node:assert/strict';
import { roofSnowColor, roofSnowLift, roofTriangles, flatRoofSnowBand, orientedBox } from '../src/layers/roofGeometry.js';
import { snowLayerAt, snowLiftWeights } from '../src/terrain/snowCover.js';
import { defaultTheme, winterTheme, resolveTheme } from '../src/index.js';

const snow = { albedo: [0.6, 0.6, 0.6], steep: [0.45, 0.7] };
const tuile = [0.3, 0.1, 0.05];

test('sans neige ou sans part, le toit garde sa couleur', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 1, null), tuile);
  assert.deepEqual(roofSnowColor(tuile, 0, 1, snow), tuile);
});

test('un pan doux ou plat sous pleine neige prend la couleur de la neige', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 0.85, snow), snow.albedo);
  assert.deepEqual(roofSnowColor(tuile, 1, 1, snow), snow.albedo);
});

test('un pan très raide garde sa couleur, un pan moyen un mélange', () => {
  assert.deepEqual(roofSnowColor(tuile, 1, 0.2, snow), tuile);
  const mid = roofSnowColor(tuile, 1, 0.45, snow);
  assert.ok(mid[0] > 0.3 && mid[0] < 0.6);
});

test("seul l'hiver enneige les toits", () => {
  assert.equal(defaultTheme.roofs.snow, null);
  assert.ok(resolveTheme(winterTheme).roofs.snow);
});

const ring = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 6 }, { x: 0, z: 6 }];
const faces = [[0, 1, 2], [0, 2, 3]];
const box = orientedBox(ring);

test("l'épaisseur de neige suit la part et la pente, nulle sur un toit à la Mansart", () => {
  assert.equal(roofSnowLift(box, 'gable', 1, 0, snow), 0);
  assert.equal(roofSnowLift(box, 'gable', 0, 0.3, snow), 0);
  assert.equal(roofSnowLift(box, 'mansard', 1, 0.3, snow), 0);
  assert.equal(roofSnowLift(box, 'flat', 1, 0.3, snow), 0.3);
  const gable = roofSnowLift(box, 'gable', 1, 0.3, snow);
  assert.ok(gable > 0 && gable <= 0.3);
});

test('un comble enneigé monte d\'un cran et se ferme par une bande au pourtour', () => {
  const bare = roofTriangles(ring, faces, box, 6, 'gable');
  const lifted = roofTriangles(ring, faces, box, 6, 'gable', undefined, 0.3);
  assert.equal(bare.snowFrom, bare.positions.length / 3);
  const pans = (roof) => roof.positions.filter((_, i) => i % 3 === 1).slice(0, 6);
  pans(lifted).forEach((y, i) => assert.ok(Math.abs(y - pans(bare)[i] - 0.3) < 1e-9));
  const band = lifted.positions.slice(lifted.snowFrom * 3);
  assert.ok(band.length > 0);
  for (let i = 1; i < lifted.normals.length - lifted.snowFrom * 3; i += 3) assert.ok(Math.abs(lifted.normals[lifted.snowFrom * 3 + i]) < 1e-9);
});

test('la bande d\'un toit plat fait le tour, tournée vers l\'extérieur', () => {
  assert.equal(flatRoofSnowBand(ring, 6, 0).positions.length, 0);
  const band = flatRoofSnowBand(ring, 6, 0.3);
  assert.equal(band.positions.length / 9, ring.length * 2);
  for (let i = 0; i < band.positions.length; i += 3) {
    const [x, z] = [band.positions[i], band.positions[i + 2]];
    const [nx, nz] = [band.normals[i], band.normals[i + 2]];
    assert.ok((x - 5) * nx + (z - 3) * nz > 0);
  }
});

test('deux copies d\'un même sommet montent d\'autant : la maille ne se fend pas', () => {
  // Une arête partagée par un dessus plat et un flanc vertical.
  const positions = [0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0, 0, 0];
  const normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 0, -1];
  const w = snowLiftWeights(positions, normals);
  assert.equal(w[0], w[3]);
  assert.equal(w[1], w[4]);
  assert.equal(w[2], 1);
  assert.equal(w[5], 0);
});

test('la couche est nulle où le sol devient tout blanc et croît jusqu\'à son épaisseur', () => {
  const ground = { lineM: 1000, fadeM: 100, noise: 0, strength: 1, albedo: [1, 1, 1], layerM: 0.5, layerRiseM: 400 };
  const at = (y) => snowLayerAt(ground, [0, 0], 0, y, 0);
  assert.equal(at(900), 0);
  assert.equal(at(1100), 0);
  assert.ok(Math.abs(at(1300) - 0.25) < 1e-9);
  assert.equal(at(1500), 0.5);
  assert.equal(at(3000), 0.5);
  assert.equal(snowLayerAt({ ...ground, layerM: 0 }, [0, 0], 0, 3000, 0), 0);
});
