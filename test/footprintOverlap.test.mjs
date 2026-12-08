import test from 'node:test';
import assert from 'node:assert/strict';
import {
  carveFootprint,
  footprintArea,
  footprintWithin,
  resolveFootprintOverlapsSteps,
} from '../src/layers/footprintOverlap.js';
import { facadeWordBand, facadeWordText } from '../src/layers/buildingCharacterGeometry.js';
import { defaultTheme } from '../src/themes/default.js';

const ring = (text) => text.split(' ').map((p) => { const [x, z] = p.split(',').map(Number); return { x, z }; });
const square = (x, z, s) => ring(`${x},${z} ${x + s},${z} ${x + s},${z + s} ${x},${z + s}`);
const closed = (r) => [...r, r[0]];

function candidate(id, footprint, height, minHeight = 0) {
  const xs = footprint.map((p) => p.x);
  const zs = footprint.map((p) => p.z);
  return {
    id, footprint, height, minHeight, area: footprintArea(footprint),
    minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
  };
}

function resolve(list) {
  const steps = resolveFootprintOverlapsSteps(list, { heightOf: (c) => c.height, minHeightOf: (c) => c.minHeight });
  let r;
  do r = steps.next(); while (!r.done);
  return r.value;
}

// Le Belvédère à la source du Rhône (Gletsch) : l'annexe (way 577443365) est
// relevée dans le contour de l'hôtel, sommets posés sur son bord à la
// quantification près.
const hotel = ring('-2,-51 -5,-46 -5,-43 -2,-40 -1,-40 2,-40 7,-44 31,-76 22,-83');
const annex = ring('7,-44 -2,-51 -5,-46 -5,-45 -4,-42 -1,-40 3,-40 7,-44');

test('une empreinte retaillée garde ce qui sort du découpeur', () => {
  assert.equal(carveFootprint(square(0, 0, 10), square(20, 20, 5)), null, 'disjointes');
  assert.equal(carveFootprint(square(0, 0, 10), square(3, 3, 2)), null, 'trou');
  const [corner] = carveFootprint(square(0, 0, 10), square(5, 5, 10));
  assert.ok(Math.abs(footprintArea(corner) - 75) < 0.5);
  const [notch] = carveFootprint(closed(square(0, 0, 10)), square(0, 0, 4));
  assert.ok(Math.abs(footprintArea(notch) - 84) < 0.5, 'arêtes communes, point de fermeture');
  const halves = carveFootprint(square(0, 0, 10), ring('4,-2 6,-2 6,12 4,12'));
  assert.equal(halves.length, 2);
  for (const half of halves) assert.ok(Math.abs(footprintArea(half) - 40) < 0.5);
});

test('l\'annexe du Belvédère est une partie de l\'hôtel, qui en est creusé', () => {
  assert.ok(footprintWithin(annex, hotel), 'contenue malgré le débord de quantification');
  const out = resolve([candidate('hotel', closed(hotel), 11), candidate('annexe', closed(annex), 8)]);
  const main = out.find((c) => c.id === 'hotel');
  const part = out.find((c) => c.id === 'annexe');
  assert.ok(main.carved);
  assert.ok(Math.abs(main.area - (footprintArea(hotel) - footprintArea(annex))) < 3);
  assert.equal(part.carved, undefined, 'l\'annexe garde sa forme');
  assert.equal(main.footprint.at(-1), main.footprint[0], 'anneau refermé');
});

test('une partie sans mur commun s\'efface si plus basse, reste si plus haute', () => {
  const base = candidate('base', square(0, 0, 30), 10);
  assert.deepEqual(resolve([base, candidate('cour', square(10, 10, 5), 4)]).map((c) => c.id), ['base']);
  const tower = resolve([base, candidate('tour', square(10, 10, 5), 40)]);
  assert.deepEqual(tower.map((c) => [c.id, !!c.carved]), [['base', false], ['tour', false]]);
});

test('deux voisines qui se mordent : la plus basse cède, l\'ordre ne compte pas', () => {
  const tall = candidate('haute', square(0, 0, 10), 20);
  const low = candidate('basse', square(6, 0, 10), 6);
  for (const list of [[tall, low], [low, tall]]) {
    const out = resolve(list);
    assert.equal(out.find((c) => c.id === 'haute').carved, undefined);
    assert.ok(Math.abs(out.find((c) => c.id === 'basse').area - 60) < 0.6);
  }
});

test('mitoyennes et étages empilés ne sont pas retaillés', () => {
  const left = candidate('gauche', square(0, 0, 10), 9);
  const right = candidate('droite', ring('9.7,0 20,0 20,10 9.7,10'), 12);
  assert.ok(resolve([left, right]).every((c) => !c.carved), 'quantification le long du mur commun');
  const podium = candidate('socle', square(0, 0, 20), 8);
  const upper = candidate('étage', square(5, 5, 10), 30, 8);
  assert.ok(resolve([podium, upper]).every((c) => !c.carved));
});

test('le mot de façade : thème, nom qui le contient, mur trop bas', () => {
  const words = defaultTheme.shopfront.facadeWords;
  assert.equal(facadeWordText('hotel', 'Belvedere', words.words), 'HOTEL');
  assert.equal(facadeWordText('hotel', 'Hôtel du Glacier', words.words), 'HÔTEL DU GLACIER');
  assert.equal(facadeWordText('restaurant', null, words.words), 'RESTAURANT');
  assert.equal(facadeWordText('guest_house', 'Chez Marie', words.words), null, 'chambre d\'hôtes');
  assert.equal(facadeWordText('pharmacy', 'Pharmacie', words.words), null);
  const band = facadeWordBand(20, 15, 4, words);
  assert.ok(band.top < 15 && band.bottom > 4 + words.clearanceM && band.width > 0);
  assert.equal(facadeWordBand(20, 6, 4, words), null, 'un étage de trop peu');
  assert.equal(facadeWordBand(20, 15, null, words), null, 'sans devanture');
});

test('une église creusée par son clocher le garde parmi ses parties', async () => {
  const { assignPersonalitiesSteps } = await import('../src/layers/buildingLayer.js');
  const nave = candidate('nef', closed(ring('0,0 30,0 30,12 0,12')), 12);
  const tower = candidate('clocher', closed(square(0, 0, 6)), 30);
  const kept = resolve([nave, tower]);
  const carvedNave = kept.find((c) => c.id === 'nef');
  assert.ok(carvedNave.carved, 'la nef est creusée');
  for (const c of kept) Object.assign(c, { x: c.x ?? 3, z: c.z ?? 3 });
  // Le point de l'église tombe dans le clocher : l'édifice reste la nef entière.
  const steps = assignPersonalitiesSteps(kept, [{ kind: 'church', x: 2, z: 2 }]);
  let r;
  do r = steps.next(); while (!r.done);
  const owners = r.value;
  assert.equal(owners.get(carvedNave)?.secondary, undefined, 'la nef porte l’église');
  assert.equal(owners.get(kept.find((c) => c.id === 'clocher'))?.secondary, true, 'le clocher en est une partie');
});

test('une partie contenue plus basse que son enveloppe prend un toit plat', () => {
  const big = candidate('hotel', closed(hotel), 11);
  const low = candidate('annexe', closed(annex), 8);
  const kept = resolve([big, low]);
  assert.equal(kept.find((c) => c.id === 'annexe').flatRoof, true);
  assert.equal(kept.find((c) => c.id === 'hotel').flatRoof, undefined);
  const tall = resolve([candidate('nef', closed(ring('0,0 30,0 30,12 0,12')), 12), candidate('clocher', closed(square(0, 0, 6)), 30)]);
  assert.ok(tall.every((c) => !c.flatRoof), 'le clocher plus haut garde son toit');
});
