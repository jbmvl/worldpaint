/* Postures de repos : pattes au sol une fois pliées, posture continue et rejouable. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createLocalFrame } from '../src/core/tileMath.js';
import { LIMB, limbAt } from '../src/models/animalKit.js';
import { createFaunaGeometries, FAUNA_SPECIES } from '../src/models/fauna/index.js';
import { posedY, postureFloors } from '../src/models/fauna/pose.js';
import { buildCircuit, faunaStateAt, POSTURE_RAMP_S } from '../src/layers/faunaMotion.js';

const { geometries } = createFaunaGeometries(THREE);
const posed = Object.keys(FAUNA_SPECIES).filter((kind) => FAUNA_SPECIES[kind].postures);

test('le chat et le chien ont des postures de repos', () => {
  assert.ok(posed.includes('cat'));
  assert.ok(posed.includes('dog'));
});

test('assise ou couchée, la bête pose ses quatre pattes au sol', () => {
  for (const kind of posed) {
    const a = geometries[kind].attributes;
    const floors = postureFloors(geometries[kind]);
    for (const [name, sit, lie] of [['sit', 1, 0], ['lie', 0, 1]]) {
      const low = { front: Infinity, rear: Infinity };
      for (let i = 0; i < a.position.count; i++) {
        const limb = limbAt(a, i);
        if (limb < LIMB.LEG_FRONT_LEFT || limb > LIMB.LEG_REAR_RIGHT) continue;
        const group = limb <= LIMB.LEG_FRONT_RIGHT ? 'front' : 'rear';
        low[group] = Math.min(low[group], posedY(a, i, sit, lie));
      }
      const floor = floors[name][floors[name].length - 1];
      // Deux centimètres : pas de patte qui flotte au-dessus du pré.
      assert.ok(low.front - floor < 0.02, `${kind} ${name} avant ${low.front - floor}`);
      // Le flamant « assis » est sur une patte : l'autre reste repliée.
      if (kind === 'flamingo' && name === 'sit') {
        assert.ok(low.rear - floor > 0.3, `${kind} patte repliée ${low.rear - floor}`);
        assert.ok(Math.abs(floor - floors.sit[0]) < 0.02, `${kind} ne s’enfonce pas`);
      } else {
        assert.ok(low.rear - floor < 0.02, `${kind} ${name} arrière ${low.rear - floor}`);
      }
    }
  }
});

test('la posture varie sans saut et se rejoue à l’identique', () => {
  const frame = createLocalFrame(2.35, 48.85, 14);
  for (const kind of posed) {
    const spec = FAUNA_SPECIES[kind];
    const build = () =>
      buildCircuit({
        frame, behaviour: 'watch', x: 12, z: -7, walkMS: spec.walkMS, runMS: spec.runMS,
        roam: spec.roam, sampleY: () => 0, crossAxis: { x: 0, z: 1 }, postures: spec.postures,
      });
    const one = build();
    const two = build();
    const dt = 0.05;
    // Rampe lissée (smoothstep) : pente au plus 1,5 fois la rampe linéaire.
    const step = (1.5 * dt) / POSTURE_RAMP_S + 1e-6;
    let seen = 0;
    let previous = faunaStateAt(one, 0).posture;
    for (let t = dt; t < 600; t += dt) {
      const p = faunaStateAt(one, t).posture;
      assert.deepEqual(faunaStateAt(two, t).posture, p);
      assert.ok(p.sit >= 0 && p.sit <= 1 && p.lie >= 0 && p.lie <= 1, kind);
      assert.ok(Math.abs(p.sit - previous.sit) <= step, `${kind} assis à ${t}`);
      assert.ok(Math.abs(p.lie - previous.lie) <= step, `${kind} couché à ${t}`);
      if (p.sit > 0.99 || p.lie > 0.99) seen++;
      previous = p;
    }
    assert.ok(seen > 0, `${kind} ne se pose jamais`);
  }
});
