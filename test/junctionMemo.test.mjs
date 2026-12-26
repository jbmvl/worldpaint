/* Les surfaces de carrefour gardées d'une construction à la suivante. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { finishGeneration } from '../src/core/generationSteps.js';
import { mergeRoadLines } from '../src/layers/roadGraph.js';
import { JunctionAreas } from '../src/layers/roadJunctions.js';
import { JunctionMemo } from '../src/layers/junctionMemo.js';
import { segmentsOf } from './junctionWorld.mjs';

const voie = (points) => ({ points, halfWidth: 2.5, profile: 'residential', rank: 3 });
/** Une rue et sa transversale ; `debut` déplace le bout de la rue, donc ses distances. */
const lignes = (debut, travers = 0) => [
  voie([{ x: debut, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }]),
  voie([{ x: 0, z: 0 }, { x: travers, z: 60 }]),
];

function bati(lines, memo, deck) {
  const { chains, junctions } = mergeRoadLines(lines);
  const segments = segmentsOf(chains, { deck });
  const areas = new JunctionAreas([], [], { defer: true });
  finishGeneration(areas.buildSteps(junctions, segments, memo));
  areas.updateDecks();
  return { areas: areas.areas, segments };
}

const forme = ({ areas, segments }) => areas.map((area) => ({
  sommets: area.vertices.map((p) => [p.x, p.y, p.z, ...p.refs.map(([s, d, w]) => [segments.indexOf(s), d, w])]
    .flat().map((v) => Math.round(v * 1e4))),
  triangles: area.triangles,
}));

test('une surface reprise vaut une surface neuve, sur ses nouveaux tronçons', () => {
  const memo = new JunctionMemo();
  const deck = (x) => x * 0.05;
  bati(lignes(-60), memo, deck);
  const kept = memo._kept;
  const repris = bati(lignes(-90), memo, deck);
  assert.deepEqual([...memo._kept.keys()], [...kept.keys()], 'même morceau, même empreinte');
  assert.deepEqual(forme(repris), forme(bati(lignes(-90), undefined, deck)));
});

test('la surface d’avant garde ses cotes pendant qu’on la reprend', () => {
  const memo = new JunctionMemo();
  const avant = bati(lignes(-60), memo, () => 10);
  const cotes = forme(avant);
  const apres = bati(lignes(-90), memo, () => 20);
  assert.deepEqual(forme(avant), cotes);
  assert.ok(apres.areas[0].vertices.every((p) => p.y === 20));
});

test('un carrefour dont une branche a tourné est refait', () => {
  const memo = new JunctionMemo();
  bati(lignes(-60), memo, () => 0);
  const tourne = bati(lignes(-60, 20), memo, () => 0);
  assert.deepEqual(forme(tourne), forme(bati(lignes(-60, 20), undefined, () => 0)));
});
