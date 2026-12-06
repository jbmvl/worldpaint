/*
 * vineGeometry — le rang de vigne taillé, sans feuilles : ce que la ramure nue
 * (`models/bareCrown.js`) est à l'arbre, ce module l'est au rang. Quand le
 * thème dit `hedges.vineRow.bare`, chaque lobe du rang d'été cède la place à
 * un cep : un tronc tors du sol au fil, un bras couché le long du rang, et
 * quelques coursons dressés. Le pied d'un lobe et celui d'un cep sont les
 * mêmes centres (`lobeCentres`) : le rang garde son pas.
 *
 * Le budget est celui d'un lobe (une vingtaine de triangles) : tronc et bras à
 * trois pans, coursons en pyramide sans base. Le bras court d'un cep à
 * l'autre, si bien que le rang se lit encore comme une ligne de loin.
 */

import { lobeCentres } from './hedgeGeometry.js';
import { positionSeed, randomStream } from '../core/groundSeed.js';

/** Sel réservé aux ceps, distinct de celui des lobes (`LOBE_SALT_OFFSET`). */
const VINE_SALT_OFFSET = 70;

/** Cotes d'un cep taillé en cordon, en mètres. */
const CORDON_M = [0.55, 0.7];
const TRUNK_RADIUS_M = 0.05;
const ARM_RADIUS_M = 0.03;
const SPURS = 3;
const SPUR_M = [0.15, 0.4];
const SPUR_RADIUS_M = 0.018;

/**
 * Prisme à trois pans de `a` à `b` ; `turn` fait tourner les pans autour de
 * l'axe, pour qu'aucun cep ne présente la même arête.
 */
function prism(face, a, b, ra, rb, turn, color, closed) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = Math.hypot(...d) || 1;
  const t = d.map((v) => v / len);
  // Une perpendiculaire quelconque, puis la troisième par produit vectoriel.
  const ref = Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = [t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]];
  const ul = Math.hypot(...u);
  for (let k = 0; k < 3; k++) u[k] /= ul;
  const w = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
  const ring = (c, r) => [0, 1, 2].map((s) => {
    const angle = turn + (s * Math.PI * 2) / 3;
    const cos = Math.cos(angle) * r, sin = Math.sin(angle) * r;
    return [c[0] + u[0] * cos + w[0] * sin, c[1] + u[1] * cos + w[1] * sin, c[2] + u[2] * cos + w[2] * sin];
  });
  const lower = ring(a, ra);
  if (!closed) {
    // Pointe : une pyramide sans base.
    for (let s = 0; s < 3; s++) face(lower[s], lower[(s + 1) % 3], b, color);
    return;
  }
  const upper = ring(b, rb);
  for (let s = 0; s < 3; s++) {
    const n = (s + 1) % 3;
    face(lower[s], lower[n], upper[n], color);
    face(lower[s], upper[n], upper[s], color);
  }
}

/**
 * Pose un rang de ceps taillés dans `buffer`, en triangles disjoints.
 * @param {{positions:number[], colors:number[], indices:number[]}} buffer
 * @param {Object} options
 * @param {Object} options.frame Repère local.
 * @param {Array<{x:number,z:number}>} options.path
 * @param {Object} options.foliage Cotes du rang d'été : `spacingM` et `lengthM` fixent les pieds.
 * @param {number} options.salt Sel de la famille.
 * @param {(x:number, z:number) => number} options.sampleElevation
 * @param {number[]} options.trunk Couleur du vieux bois (tronc et bras).
 * @param {number[]} options.cane Couleur du bois de l'année (coursons).
 * @param {number} [options.lift] Hauteur ajoutée au sol.
 * @param {number|null} [options.start] Abscisse ancrée de `path[0]` (`lobeCentres`).
 * @returns {Array<{x:number,z:number}>} pieds des ceps, d'un bout à l'autre.
 */
export function appendBareVineRow(buffer, { frame, path, foliage, salt, sampleElevation, trunk, cane, lift = 0, start = null }) {
  const { positions, colors, indices } = buffer;
  const centres = lobeCentres(path, foliage.spacingM, foliage.lengthM, start);
  const half = foliage.spacingM / 2;

  for (const { x, z, tx, tz } of centres) {
    const draw = randomStream(positionSeed(frame, x, z, salt + VINE_SALT_OFFSET));
    const ground = sampleElevation(x, z) + lift;
    const tone = 0.88 + draw() * 0.24;
    const face = (a, b, c, color) => {
      const at = positions.length / 3;
      // Un peu plus clair en haut, comme le feuillage : le bois prend la lumière du ciel.
      const light = tone * (0.85 + 0.25 * Math.min(1, (a[1] + b[1] + c[1]) / 3 - ground));
      for (const p of [a, b, c]) {
        positions.push(p[0], p[1], p[2]);
        for (let k = 0; k < 3; k++) colors.push(Math.min(1, color[k] * light));
      }
      indices.push(at, at + 1, at + 2);
    };

    const height = CORDON_M[0] + draw() * (CORDON_M[1] - CORDON_M[0]);
    // Le tronc penche un peu, de travers au rang : un cep n'est jamais droit.
    const lean = (draw() - 0.5) * 0.16;
    const top = [x + tz * lean, ground + height, z - tx * lean];
    prism(face, [x, ground, z], top, TRUNK_RADIUS_M, TRUNK_RADIUS_M * 0.75, draw() * Math.PI, trunk, true);

    // Le bras couvre le pas, d'un côté puis de l'autre : bout à bout, il suit le fil.
    const side = draw() < 0.5 ? -1 : 1;
    const reach = half * (1.6 + draw() * 0.5);
    const tip = [top[0] + tx * side * reach, top[1] + (draw() - 0.4) * 0.06, top[2] + tz * side * reach];
    prism(face, top, tip, ARM_RADIUS_M, ARM_RADIUS_M * 0.6, draw() * Math.PI, trunk, true);

    for (let s = 0; s < SPURS; s++) {
      const along = (s + 0.5 + (draw() - 0.5) * 0.5) / SPURS;
      const foot = [0, 1, 2].map((k) => top[k] + (tip[k] - top[k]) * along);
      const tall = SPUR_M[0] + draw() * (SPUR_M[1] - SPUR_M[0]);
      const tilt = (draw() - 0.5) * 0.5;
      const end = [foot[0] + tz * tilt * tall, foot[1] + tall, foot[2] - tx * tilt * tall];
      prism(face, foot, end, SPUR_RADIUS_M, 0, draw() * Math.PI, cane, false);
    }
  }
  return centres;
}
