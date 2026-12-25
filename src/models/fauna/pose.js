/*
 * fauna/pose — la posture de repos, côté processeur.
 * --------------------------------------------------
 * Le shader de la faune (`createFaunaMaterial`) plie les pattes et bascule le
 * tronc d'une bête assise ou couchée. Il ne sait pas, lui, de combien la bête
 * doit descendre pour que ses pattes pliées touchent le sol : ce module refait
 * la même déformation sur les sommets du corps et des pattes, et en tire la
 * hauteur du point le plus bas, posture par posture.
 *
 * Les deux doivent rester identiques. Une divergence se voit vite : une bête
 * assise qui flotte ou s'enfonce dans le pré.
 */

import {
  JOINT_ATTRIBUTE,
  LIMB,
  PIVOT_ATTRIBUTE,
  SEAT_ATTRIBUTE,
  SHAPE_ATTRIBUTE,
  limbAt,
} from '../animalKit.js';

/** Paliers des tables de sol, de la posture nulle à la posture pleine. */
export const POSTURE_STEPS = 8;

/** Rotation autour de X, comme `faunaRotX` du shader : `y' = c y − s z`, `z' = s y + c z`. */
function rotX(a, y, z) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * y - s * z, s * y + c * z];
}

/**
 * Hauteur `y` du sommet `i`, plié par la posture `(sit, lie)` — bête
 * immobile, tête et queue ignorées (elles ne la portent pas).
 */
export function posedY(attributes, i, sit, lie) {
  const position = attributes.position;
  const limb = limbAt(attributes, i);
  let y = position.getY(i);
  let z = position.getZ(i);

  if (limb >= LIMB.LEG_FRONT_LEFT && limb <= LIMB.LEG_REAR_RIGHT) {
    const posture = attributes[SHAPE_ATTRIBUTE];
    const knee = attributes[JOINT_ATTRIBUTE];
    const part = knee.getZ(i);
    if (part > 0) {
      const ky = knee.getX(i);
      const kz = knee.getY(i);
      const angle = part * (sit * posture.getY(i) + lie * posture.getW(i));
      [y, z] = rotX(angle, y - ky, z - kz);
      y += ky;
      z += kz;
    }
    const pivot = attributes[PIVOT_ATTRIBUTE];
    const py = pivot.getY(i);
    const pz = pivot.getZ(i);
    const hip = sit * posture.getX(i) + lie * posture.getZ(i);
    [y, z] = rotX(hip, y - py, z - pz);
    y += py;
    z += pz;
  }

  const seat = attributes[SEAT_ATTRIBUTE];
  const sy = seat.getX(i);
  const sz = seat.getY(i);
  const tilt = -(sit * seat.getZ(i) + lie * seat.getW(i));
  const [ry] = rotX(tilt, y - sy, z - sz);
  return ry + sy;
}

/**
 * Le point le plus bas de la bête pliée, à chaque palier de chaque posture.
 *
 * @returns {{sit:Float32Array, lie:Float32Array}} `POSTURE_STEPS + 1`
 *          hauteurs par posture, la première étant celle de la bête debout.
 */
export function postureFloors(geometry) {
  const attributes = geometry.attributes;
  const count = attributes.position.count;
  const floorAt = (sit, lie) => {
    let low = Infinity;
    for (let i = 0; i < count; i++) {
      if (limbAt(attributes, i) > LIMB.LEG_REAR_RIGHT) continue;
      low = Math.min(low, posedY(attributes, i, sit, lie));
    }
    return Number.isFinite(low) ? low : 0;
  };
  const sit = new Float32Array(POSTURE_STEPS + 1);
  const lie = new Float32Array(POSTURE_STEPS + 1);
  for (let s = 0; s <= POSTURE_STEPS; s++) {
    sit[s] = floorAt(s / POSTURE_STEPS, 0);
    lie[s] = floorAt(0, s / POSTURE_STEPS);
  }
  return { sit, lie };
}

/** Sol interpolé dans une table de `postureFloors`, pour un niveau de 0 à 1. */
export function floorAt(table, level) {
  const u = Math.max(0, Math.min(1, level)) * POSTURE_STEPS;
  const i = Math.min(POSTURE_STEPS - 1, Math.floor(u));
  return table[i] + (table[i + 1] - table[i]) * (u - i);
}
