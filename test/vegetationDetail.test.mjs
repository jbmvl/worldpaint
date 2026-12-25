import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { treePrototype } from '../src/models/treeKit.js';
import { defaultTheme } from '../src/themes/default.js';
import { VegetationLayer, PLANTED_BLOCKS_PER_TILE } from '../src/layers/vegetationLayer.js';
import { testFrame } from './testFrame.mjs';
import { vegetationDetail, VEGETATION_DETAIL_M, VEGETATION_DETAIL_MARGIN_M } from '../src/layers/vegetationDetail.js';

test('le détail lointain réduit les facettes sans déplacer les sommets des lobes', () => {
  defaultTheme.trees.variants.forEach((variant, i) => {
    const full = treePrototype(variant, i);
    const medium = treePrototype(variant, i, defaultTheme.trees.volume, 1);
    const far = treePrototype(variant, i, defaultTheme.trees.volume, 2);
    assert.ok(far.positions.length <= medium.positions.length);
    assert.ok(medium.positions.length <= full.positions.length);
    assert.deepEqual(far.positions, treePrototype(variant, i, defaultTheme.trees.volume, 2).positions);
    for (const kit of [medium, far]) {
      const normals = kit.toGeometry(THREE).attributes.normal.array;
      for (let j = 0; j < kit.positions.length; j += 3) {
        assert.ok(Math.abs(kit.positions[j]) <= .5 && Math.abs(kit.positions[j + 2]) <= .5);
        assert.ok(kit.positions[j + 1] >= 0 && kit.positions[j + 1] <= 1);
        assert.ok(Math.hypot(...normals.slice(j, j + 3)) > .99);
      }
    }
    if (!['conifer', 'fern', 'marram', 'palm'].includes(variant.kind)) {
      const vertices = new Set(Array.from({ length: full.positions.length / 3 }, (_, j) => full.positions.slice(j * 3, j * 3 + 3).join(':')));
      let shared = 0;
      for (let j = 0; j < far.positions.length; j += 3) if (vertices.has(far.positions.slice(j, j + 3).join(':'))) shared++;
      assert.ok(shared >= far.positions.length / 3 * .6, 'les lobes gardent leurs sommets ; seul le tronc change de section');
    }
  });
});

test('les seuils gardent le détail proche et évitent les bascules répétées', () => {
  const [near, far] = VEGETATION_DETAIL_M;
  const m = VEGETATION_DETAIL_MARGIN_M;
  assert.equal(vegetationDetail(near - m - 1, 2), 0);
  assert.equal(vegetationDetail(near + m - 1, 0), 0);
  assert.equal(vegetationDetail(near + m + 1, 0), 1);
  assert.equal(vegetationDetail(near - m + 1, 1), 1);
  assert.equal(vegetationDetail(near - m - 1, 1), 0);
  assert.equal(vegetationDetail(far + m + 1, 0), 2);
  assert.equal(vegetationDetail(far - m + 1, 2), 2);
  assert.equal(vegetationDetail(far - m - 1, 2), 1);
  // Les seuils tiennent dans le rayon des objets : sans quoi le détail simplifié ne servirait jamais.
  assert.ok(far + m < 375);
});

test('un aller-retour ne transfère ni matrices ni couleurs et restitue le volume proche', () => {
  const layer = new VegetationLayer({ THREE, scene: new THREE.Scene(), bubble: { frame: testFrame } });
  layer.setPlants('t', [{ variant: 0, x: 0, y: 0, z: 0, height: 10, aspect: .7, rotation: 0, color: [1, 1, 1] }]);
  const mesh = layer.meshes.get('t')[0];
  const matrix = mesh.instanceMatrix;
  const color = mesh.instanceColor;
  const sphere = mesh.boundingSphere;
  layer.update(1500, 0, { force: true });
  assert.equal(mesh.userData.treeDetail, 2);
  assert.equal(mesh.geometry, layer.prototype(0, 2));
  assert.equal(mesh.instanceMatrix, matrix);
  assert.equal(mesh.instanceColor, color);
  assert.equal(mesh.boundingSphere, sphere);
  layer.update(0, 0, { force: true });
  assert.equal(mesh.geometry, layer.prototype(0));
  layer.dispose();
});

test('un bloc dont une plante reste proche garde son volume complet', () => {
  const layer = new VegetationLayer({ THREE, scene: new THREE.Scene(), bubble: { frame: testFrame } });
  // Deux plantes aux deux bouts d'un même bloc (les blocs découpent les tuiles du sol).
  const n = PLANTED_BLOCKS_PER_TILE;
  const left = (Math.floor(testFrame.origin.x * n) / n - testFrame.origin.x) * testFrame.scale;
  const z = (Math.floor(testFrame.origin.y * n) / n - testFrame.origin.y) * testFrame.scale + 1;
  layer.setPlants('t', [left + 1, left + testFrame.scale / n - 1].map(x => ({ variant: 0, x, y: 0, z, height: 10, aspect: .7, rotation: 0, color: [1, 1, 1] })));
  assert.equal(layer.meshes.get('t').length, 1);
  const mesh = layer.meshes.get('t')[0];
  layer.update(left - 100, z, { force: true });
  assert.equal(mesh.userData.treeDetail, 0, 'la plante la plus proche décide');
  layer.update(left - 500, z, { force: true });
  assert.equal(mesh.userData.treeDetail, 2);
  layer.dispose();
});

test('la destruction libère chacun des prototypes une seule fois', () => {
  const layer = new VegetationLayer({ THREE, scene: new THREE.Scene(), bubble: { frame: {} } });
  const counts = [0, 1, 2].flatMap(detail => [layer.prototype(0, detail), layer.prototype(5, detail)]).map(g => { const c = { count: 0 }; g.addEventListener('dispose', () => c.count++); return c; });
  layer.dispose(); layer.dispose();
  assert.ok(counts.every(c => c.count === 1));
});

test('un bois semé avant l’arrivée de ses données finit comme semé d’un coup', () => {
  /** Le bois est plein là où la donnée est arrivée, clairsemé ailleurs. */
  const sow = (steps) => {
    const layer = new VegetationLayer({ THREE, scene: new THREE.Scene(), bubble: { frame: testFrame, surfaceElevationAtLocal: () => 0 } });
    let descriptions;
    for (const { own, around } of steps) {
      const tile = { key: 't', x: Math.floor(testFrame.origin.x), y: Math.floor(testFrame.origin.y) };
      layer._knowledgeOf = ({ x, y }) => (x === tile.x && y === tile.y ? own : around);
      layer.groundClass = { woodAt: (x, z) => {
        const { origin, scale } = testFrame;
        const inside = Math.floor(origin.x + x / scale) === tile.x && Math.floor(origin.y + z / scale) === tile.y;
        return (inside ? own : around) >= 1 || Math.floor((x + z) / 30) % 3 === 0 ? 1 : 0;
      }, coverAt: () => null };
      layer._build(tile);
      descriptions = layer._descriptions.get('t')?.map(({ x, z, height, variant }) => [x, z, height, variant].join(' ')).sort().join('\n');
    }
    layer.dispose();
    return descriptions;
  };
  const complete = { own: 1, around: 1 };
  const expected = sow([complete]);
  assert.ok(expected.split('\n').length > 100);
  assert.equal(sow([{ own: 0.4, around: 0.4 }]), undefined, 'un semis aveugle ne se retient pas');
  assert.ok(expected === sow([{ own: 0.4, around: 0.4 }, complete]));
  assert.ok(expected === sow([{ own: 1, around: 0.4 }, complete]), 'une voisine aveugle suffit');
});
