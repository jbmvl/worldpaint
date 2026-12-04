import test from 'node:test';
import assert from 'node:assert/strict';
import { CROP_KINDS, CROP_ID_STEP, CROP_STAGE_OF, cropOf, cropStageFor, cropId, cropFromId, scatterFurnitureFor } from '../src/layers/furniturePlacement.js';
import { hedgeTints } from '../src/layers/hedgeGeometry.js';
import { autumnTheme, defaultTheme, resolveTheme } from '../src/index.js';

const frame = { zoom: 14, origin: { x: 8185, y: 5770 }, scale: 2445 };

test('un stade de saison reste la culture de sa parcelle', () => {
  for (const [stage, crop] of Object.entries(CROP_STAGE_OF)) {
    assert.ok(CROP_KINDS.includes(stage), `${stage} a son identifiant`);
    assert.equal(cropOf(cropFromId(cropId(stage) * CROP_ID_STEP)), crop);
  }
  assert.equal(cropOf('maize'), 'maize');
  assert.equal(cropOf(null), null);
});

test("sans stades, chaque champ montre sa culture", () => {
  for (const variant of [0, 0.4, 0.99]) {
    assert.equal(cropStageFor('wheat', variant, defaultTheme.cropStages), 'wheat');
    assert.equal(cropStageFor('wheat', variant, null), 'wheat');
  }
  assert.equal(cropStageFor(null, 0.5, autumnTheme.cropStages), null);
});

test("à l'automne, le blé moissonné porte un couvert ou sa levée, le labour reste labour", () => {
  const stages = autumnTheme.cropStages;
  assert.equal(cropStageFor('wheat', 0.1, stages), 'coverCrop');
  assert.equal(cropStageFor('wheat', 0.9, stages), 'wheatSprouts');
  assert.equal(cropStageFor('plough', 0.1, stages), 'plough');
  assert.equal(cropStageFor('maize', 0.9, stages), 'maize');
  const theme = resolveTheme(autumnTheme);
  assert.deepEqual(theme.terrain.cropAlbedo.coverCrop, theme.surfaces.grass.albedo, 'le couvert a le vert des prés');
  for (const [, mix] of Object.entries(stages)) {
    for (const [stage] of mix) {
      assert.ok(CROP_KINDS.includes(stage), `${stage} a son identifiant`);
      assert.ok(theme.terrain.cropAlbedo[stage], `${stage} a un albédo`);
    }
  }
  assert.equal(theme.crops.coverCrop, undefined, 'le couvert est un sol, sans touffes');
});

test("à l'automne, des citrouilles éparses dans les petites parcelles au ras du sol", () => {
  const pumpkins = autumnTheme.furniture.pumpkins;
  const field = { class: 'farmland' };
  assert.deepEqual(scatterFurnitureFor(field, { crop: 'coverCrop', look: 'coverCrop', pumpkins }), {
    item: 'pumpkin',
    perHectare: pumpkins.perHectare,
    maxHa: pumpkins.maxHa,
    perParcel: pumpkins.perParcel,
    roadsideM: pumpkins.roadsideM,
  });
  assert.notEqual(scatterFurnitureFor(field, { crop: 'maize', look: 'maize', pumpkins })?.item, 'pumpkin');
  assert.equal(scatterFurnitureFor(field, { crop: 'plough', look: 'plough' })?.item, 'hay', 'sans saison, le labour garde ses bottes');
  assert.equal(defaultTheme.furniture.pumpkins, null);
});

test("une haie sans palette garde sa couleur, une palette la teinte par plages ancrées au sol", () => {
  const path = Array.from({ length: 80 }, (_, i) => ({ x: i * 0.75, z: 3 }));
  assert.equal(hedgeTints(frame, path, null, 601), null);
  assert.equal(hedgeTints(frame, path, defaultTheme.furniture.hedgeTints, 601), null);

  const palette = autumnTheme.furniture.hedgeTints;
  const tints = hedgeTints(frame, path, palette, 601);
  assert.equal(tints.length, path.length * 3);
  const seen = new Set();
  for (let r = 0; r < path.length; r++) {
    const tint = [...tints.subarray(r * 3, r * 3 + 3)].map((v) => Math.fround(v));
    assert.ok(palette.some(([t]) => t.every((v, i) => Math.fround(v) === tint[i])), 'teinte de la palette');
    seen.add(tint.join());
  }
  assert.ok(seen.size > 1, 'soixante mètres de haie ne virent pas d’un bloc');

  // Une portion redécoupée garde ses teintes : elles tiennent au sol, pas au tracé.
  const part = hedgeTints(frame, path.slice(20, 40), palette, 601);
  assert.deepEqual([...part], [...tints.subarray(60, 120)]);
});

test("la saison d'une date : automne de septembre à novembre, hiver de décembre à février, été sinon", async () => {
  const { seasonalTheme, winterTheme } = await import('../src/index.js');
  const at = (month) => seasonalTheme(new Date(2026, month, 15));
  assert.deepEqual([0, 1, 11].map(at), [winterTheme, winterTheme, winterTheme]);
  assert.deepEqual([8, 9, 10].map(at), [autumnTheme, autumnTheme, autumnTheme]);
  assert.deepEqual([2, 5, 7].map(at), [null, null, null]);
  assert.ok(resolveTheme(winterTheme).terrain.snow.strength > 0);
  assert.equal(defaultTheme.terrain.snow, null);
});

test('la limite des neiges est ancrée au monde : deux repères voisins lisent le même bruit au même point', async () => {
  const { snowOrigin } = await import('../src/terrain/snowCover.js');
  const other = { ...frame, origin: { x: frame.origin.x + 0.25, y: frame.origin.y - 0.5 } };
  const [ax, az] = snowOrigin(frame);
  const [bx, bz] = snowOrigin(other);
  // Le même point du sol, exprimé dans chacun des deux repères, puis ramené au monde.
  const period = 320 * 256;
  const mod = (v) => ((v % period) + period) % period;
  assert.ok(Math.abs(mod(ax + 0.25 * frame.scale) - bx) < 1e-6);
  assert.ok(Math.abs(mod(az - 0.5 * frame.scale) - bz) < 1e-6);
});

test("la part de neige au CPU : nulle sans manteau, nulle loin sous la limite, pleine loin au-dessus, refusée aux parois", async () => {
  const { snowShareAt, snowOrigin } = await import('../src/terrain/snowCover.js');
  const { winterTheme } = await import('../src/index.js');
  const snow = winterTheme.terrain.snow;
  const origin = snowOrigin(frame);
  assert.equal(snowShareAt(null, origin, 10, 3000, 20), 0);
  for (const [x, z] of [[0, 0], [517, -230], [-4100, 980]]) {
    assert.equal(snowShareAt(snow, origin, x, snow.lineM - 3 * snow.fadeM, z), 0);
    assert.equal(snowShareAt(snow, origin, x, snow.lineM + 3 * snow.fadeM, z), 1);
    assert.equal(snowShareAt(snow, origin, x, snow.lineM + 3 * snow.fadeM, z, 0.9), 0);
  }
});

test("la glace : absente par défaut, au thème d'hiver, prise au-dessus de la limite des neiges seulement", async () => {
  const { iceShareAt, iceLook } = await import('../src/terrain/iceCover.js');
  const { snowOrigin } = await import('../src/terrain/snowCover.js');
  const { winterTheme } = await import('../src/index.js');
  assert.equal(defaultTheme.terrain.ice, null);
  assert.equal(resolveTheme(autumnTheme).terrain.ice, null);
  const { snow, ice } = resolveTheme(winterTheme).terrain;
  assert.ok(ice.albedo.length === 3 && ice.sheen >= 0 && ice.snowDust >= 0 && ice.snowDust <= 1);
  assert.equal(iceLook(null).enabled, 0);
  assert.equal(iceLook(ice).enabled, 1);
  const origin = snowOrigin(frame);
  assert.equal(iceShareAt(snow, null, origin, 0, 3000, 0), 0);
  for (const [x, z] of [[0, 0], [517, -230], [-4100, 980]]) {
    assert.equal(iceShareAt(snow, ice, origin, x, 0, z), 0);
    assert.equal(iceShareAt(snow, ice, origin, x, snow.lineM - 3 * snow.fadeM, z), 0);
    assert.equal(iceShareAt(snow, ice, origin, x, snow.lineM + 3 * snow.fadeM, z), 1);
  }
});

test("une plante basse disparaît sous la neige, une haute reste, et sans manteau rien ne change", async () => {
  const { snowBuriesAt, snowOrigin } = await import('../src/terrain/snowCover.js');
  const { winterTheme } = await import('../src/index.js');
  const snow = winterTheme.terrain.snow;
  const origin = snowOrigin(frame);
  const high = snow.lineM + 3 * snow.fadeM;
  const low = snow.lineM - 3 * snow.fadeM;
  assert.equal(snowBuriesAt(null, origin, 0, high, 0, 0.1), false);
  assert.equal(snowBuriesAt(snow, origin, 0, high, 0, 0.3), true);
  assert.equal(snowBuriesAt(snow, origin, 0, high, 0, snow.depthM + 0.5), false);
  assert.equal(snowBuriesAt(snow, origin, 0, low, 0, 0.1), false);
});

test("un arbre d'hiver n'a plus de lobes : toute sa géométrie est d'écorce, plus légère au loin", async () => {
  const { winterTheme } = await import('../src/index.js');
  const { treePrototype } = await import('../src/models/treeKit.js');
  const volume = defaultTheme.trees.volume;
  const bare = winterTheme.trees.variants.map((v, i) => (v.bare ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(bare, [0, 1, 2, 4, 16, 20, 21, 24, 26]);
  assert.ok(defaultTheme.trees.variants.every((v) => !v.bare), "l'été n'a aucune variante nue");
  assert.ok(autumnTheme.trees.variants.every((v) => !v.bare), "l'automne non plus");
  assert.ok(bare.every((i) => winterTheme.trees.variants[i].turns), 'turns reste posé : couvert lointain et litière');
  for (const i of bare) {
    const variant = winterTheme.trees.variants[i];
    const bark = variant.bark || volume.bark;
    const sizes = [0, 1, 2].map((detail) => {
      const proto = treePrototype(variant, i, volume, detail);
      for (let k = 0; k < proto.colors.length; k++) {
        // L'écorce, éclaircie d'au plus 1,3 fois au bout des rameaux : jamais le vert d'un lobe.
        assert.ok(proto.colors[k] <= bark[k % 3] * 1.31 + 1e-6 && proto.colors[k] >= bark[k % 3] - 1e-6, `variante ${i}, niveau ${detail} : couleur hors écorce`);
      }
      return proto.positions.length / 9;
    });
    assert.ok(sizes[1] < sizes[0] * 0.7 && sizes[2] < sizes[1], `variante ${i} : les niveaux lointains s'allègent (${sizes})`);
    const summer = [0, 1, 2].map((detail) => treePrototype(defaultTheme.trees.variants[i], i, volume, detail).positions.length / 9);
    if (variant.kind !== 'column' && variant.kind !== 'conifer') assert.ok(sizes[1] < summer[1] && sizes[2] < summer[2] + 1, `variante ${i} : plus légère que la houppe d'été au loin`);
    assert.deepEqual(treePrototype(variant, i, volume, 0).positions, treePrototype(variant, i, volume, 0).positions);
  }
});
