import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CutFingerprint } from '../src/terrain/cutFingerprint.js';
import { TerrainBubble } from '../src/terrain/terrainBubble.js';
import { RoadIndex, CombinedIndex } from '../src/layers/roadGraph.js';
import { TransportEarthworks } from '../src/terrain/transportEarthworks.js';
import { WORK_BRIDGE, WORK_TUNNEL } from '../src/layers/roadWorks.js';

const frame = { scale: 850 };
const box = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };

function road(points, y = 10, from = 0) {
  let distance = from;
  const path = points.map(([x, z], i) => {
    if (i) distance += Math.hypot(x - points[i - 1][0], z - points[i - 1][1]);
    return { x, z, distance };
  });
  return { path, halfWidth: 3, platform: Float32Array.from(points, () => y) };
}

const print = (segments, extra = {}) =>
  new CutFingerprint({ box, disc: null, step: 4, bench: 8, scale: 1, frame, roads: new RoadIndex(segments), ...extra });

const line = [[-150, 0], [-50, 0], [50, 0], [150, 0]];

test("les mêmes chaussées redonnent la même empreinte, même recopiées ou mesurées d'une autre origine", () => {
  const changes = print([road(line, 10, 40)]).changesFrom(print([road(line)]));
  assert.equal(changes.touches(-200, -200, 200, 200), false);
});

test("une cote changée ne périme que les cellules à portée de ses arêtes", () => {
  const moved = road(line);
  moved.platform[3] = 12;
  const changes = print([moved]).changesFrom(print([road(line)]));
  assert.equal(changes.at(100, 0), true);
  assert.equal(changes.at(150, 10), true);
  assert.equal(changes.at(-100, 0), false);
  assert.equal(changes.at(100, 150), false);
});

test("un tracé coupé en deux au même endroit périme son raccord", () => {
  const cut = [road(line.slice(0, 3)), road(line.slice(2))];
  const changes = print(cut).changesFrom(print([road(line)]));
  assert.equal(changes.at(50, 0), true);
  assert.equal(changes.at(-120, 0), false);
});

test("le bord de la portée n'est jamais tenu pour inchangé, l'intérieur et l'extérieur oui", () => {
  const disc = { x: 0, z: 0, radius2: 100 * 100 };
  const changes = print([road(line)], { disc }).changesFrom(print([road(line)], { disc }));
  assert.equal(changes.at(100, 0), true);
  assert.equal(changes.at(0, 0), false);
  assert.equal(changes.at(150, 0), false);
});

test('deux empreintes de règles ou de repères différents ne se comparent pas', () => {
  const a = print([road(line)]);
  assert.equal(a.comparable(print([road(line)])), true);
  assert.equal(a.comparable(print([road(line)], { bench: 9 })), false);
  assert.equal(a.comparable(print([road(line)], { frame: {} })), false);
  assert.equal(a.comparable(null), false);
  assert.equal(a.covers({ minX: -100, minZ: -100, maxX: 201, maxZ: 100 }), false);
});

test("une cellule vide rend l'entaille que donnerait l'interrogation des index", () => {
  const slope = road([[-150, -60], [-20, 5], [90, 70]], 7);
  const roads = new RoadIndex([road(line), slope], { margin: 40 });
  const disc = { x: 20, z: 10, radius2: 170 * 170 };
  const bubble = (fingerprint) => Object.assign(Object.create(TerrainBubble.prototype), {
    frame, segmentsByRing: [192, 192, 48], verticalScale: 1, _reachDisc: disc, _roadCut: roads, _junctions: null, _earthworks: null, _fingerprint: fingerprint,
  });
  const bench = bubble(null).cutBenchM;
  const cut = new CutFingerprint({ box, disc, step: 4, bench, scale: 1, frame, roads });
  const known = bubble(cut), asked = bubble(null);
  assert.equal(known.publishedCut, cut);
  let empty = 0, dug = 0;
  for (let x = -199.7; x < 200; x += 3.1) {
    for (let z = -199.3; z < 200; z += 2.9) {
      const expected = asked._roadCutWithMask(x, z, 14, {});
      assert.deepEqual(known._roadCutWithMask(x, z, 14, {}), expected);
      if (cut.emptyAt(x, z)) empty++;
      if (expected.elevation !== 14) dug++;
    }
  }
  assert.ok(empty > 1000 && dug > 1000, `${empty} points vides, ${dug} creusés`);
  assert.equal(cut.emptyAt(1000, 0), false, "hors de l'emprise, rien n'est su");
});

/** Réseau serpentant à pas court, lacets compris : route, chemin de terre, rail, franchissement et accès de tunnel. */
function network(random) {
  const walk = (x, z, heading, turn, rows) => {
    const points = [];
    for (let r = 0; r < rows; r++) {
      points.push([x, z]);
      heading += (random() - 0.5) * turn;
      const step = 2 + random() * 4;
      x += Math.cos(heading) * step;
      z += Math.sin(heading) * step;
    }
    return points;
  };
  const values = (rows, from, spread) => Float32Array.from({ length: rows }, () => from + random() * spread);
  const roads = [];
  for (let i = 0; i < 9; i++) {
    const rows = 25 + Math.floor(random() * 30);
    const s = road(walk((random() - 0.5) * 260, (random() - 0.5) * 260, random() * 6.3, i % 2 ? 0.3 : 2, rows), 0, random() * 100);
    s.platform = values(rows, 9, 3);
    s.paved = i % 3 !== 1;
    if (i % 3 === 0) s.crossingBase = Float32Array.from(s.platform, (h, r) => (r > 5 && r < 18 ? h + (i % 2 ? 3 : -3) : h));
    if (i % 3 !== 0) s.earthFill = values(rows, 0, 1);
    if (i % 4 === 2) s.works = Uint8Array.from({ length: rows }, (_, r) => (r > 8 && r < 14 ? WORK_TUNNEL : 0));
    roads.push(s);
  }
  roads[4].profile = 'rail';
  return roads;
}

const copy = (s) => ({ ...s, path: s.path.map((p) => ({ ...p })), platform: s.platform.slice(), crossingBase: s.crossingBase?.slice(), earthFill: s.earthFill?.slice(), works: s.works?.slice() });

test("aucun point dont l'entaille change n'échappe à l'empreinte, quel que soit le champ modifié", () => {
  let seed = 7;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const step = 4;
  const publish = (roads) => {
    const bubble = Object.assign(Object.create(TerrainBubble.prototype), {
      frame, segmentsByRing: [192, 192, 48], verticalScale: 1, _reachDisc: null, _junctions: null, _fingerprint: null,
    });
    const bench = bubble.cutBenchM;
    const index = (list) => new RoadIndex(list, { margin: 40 });
    bubble._roadCut = new CombinedIndex([index(roads.filter((s) => s.profile !== 'rail')), index(roads.filter((s) => s.profile === 'rail'))]);
    bubble._earthworks = new TransportEarthworks(roads, { bench });
    const cut = new CutFingerprint({ box, disc: null, step, bench, scale: 1, frame, roads: bubble._roadCut, earthworks: bubble._earthworks });
    return { bubble, cut };
  };
  const pick = (list) => list[Math.floor(random() * list.length)];
  const anyRow = (s) => 1 + Math.floor(random() * (s.path.length - 2));
  const mutations = {
    position: (roads) => { const s = pick(roads); s.path[anyRow(s)].x += 0.5; },
    cote: (roads) => { const s = pick(roads); s.platform[anyRow(s)] -= 0.5; },
    largeur: (roads) => { pick(roads).halfWidth += 0.4; },
    revêtement: (roads) => { const s = pick(roads.filter((r) => r.earthFill)); s.paved = !s.paved; },
    franchissement: (roads) => { const s = pick(roads.filter((r) => r.crossingBase)); s.crossingBase[6 + Math.floor(random() * 10)] += 1; },
    remblai: (roads) => { const s = pick(roads.filter((r) => r.earthFill)); const r = anyRow(s); s.earthFill[r] = 1 - s.earthFill[r]; },
    ouvrage: (roads) => { const s = pick(roads.filter((r) => r.works)); for (let r = 9; r < 14; r++) s.works[r] = WORK_BRIDGE; },
    coupe: (roads) => { const s = pick(roads); const from = anyRow(s) >> 1; for (const key of ['path', 'platform', 'crossingBase', 'earthFill', 'works']) s[key] = s[key]?.slice(from); },
    ordre: (roads) => { roads.push(roads.shift()); },
    retrait: (roads) => { roads.splice(Math.floor(random() * roads.length), 1); },
  };
  const read = (bubble, x, z) => { const { elevation, mask } = bubble._roadCutWithMask(x, z, 10.5, {}); return [elevation, mask]; };
  for (const [name, mutate] of Object.entries(mutations)) {
    let moved = 0, kept = 0;
    for (let round = 0; round < 3; round++) {
      const roads = network(random);
      const before = publish(roads);
      const next = roads.map(copy);
      mutate(next);
      const after = publish(next);
      const changes = after.cut.changesFrom(before.cut);
      for (let x = -198.6; x < 200; x += 4.3) {
        for (let z = -198.2; z < 200; z += 4.7) {
          if (changes.at(x, z)) { moved++; continue; }
          kept++;
          for (const [dx, dz] of [[0, 0], [step, 0], [-step, 0], [0, step], [0, -step]]) {
            assert.deepEqual(read(after.bubble, x + dx, z + dz), read(before.bubble, x + dx, z + dz), `${name} : (${x}, ${z})`);
          }
        }
      }
    }
    assert.ok(moved > 0 && kept > 1000, `${name} : ${moved} points périmés, ${kept} gardés`);
  }
});

test("le ventre d'un lacet pris dans une seule suite est couvert, loin de sa corde", () => {
  const loop = road([[1, 1], [1, 8], [2, 15], [9, 15.5], [15, 15], [15, 8], [14, 1]]);
  const index = new RoadIndex([loop], { margin: 40 });
  const cut = new CutFingerprint({ box, disc: null, step: 4, bench: 8, scale: 1, frame, roads: index });
  for (let x = -60; x < 80; x += 1.7) {
    for (let z = -60; z < 80; z += 1.7) if (index.query(x, z, 8)) assert.equal(cut.emptyAt(x, z), false);
  }
});
