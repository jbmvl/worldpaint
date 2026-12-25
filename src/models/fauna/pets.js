/*
 * fauna/pets — le chat et le chien du bâti, pas du pré.
 * ------------------------------------------------------
 * Deux bêtes qu'on croise devant une porte, jamais groupées : `chat` a son
 * propre corps (rond, bas, la queue portée haute) ; `chien` reprend le corps
 * `canid` de `wildlife.js` — un chien de hameau n'est qu'un canidé de plus,
 * seules les proportions et la couleur changent.
 */

import { AnimalKit, LIMB, rings, robe } from '../animalKit.js';
import { canid } from './wildlife.js';

/**
 * Chat : un corps souple porté bas, plus haut de l'arrière que du garrot, une
 * tête ronde à joues et museau court, de grandes oreilles pointues et une
 * queue qui fait le tiers de l'animal. On le croise de près, devant une porte :
 * il a des yeux ambrés à pupille, et il s'assoit ou se couche en sphinx.
 */
export function cat(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const pale = robe(1.55);
  const stripe = robe(0.5);

  k.skin({
    sides: 8,
    rings: rings([
      [-0.22, 0.242, 0],
      [-0.2, 0.24, 0.045, 0.043, 0.05],
      [-0.135, 0.236, 0.073, 0.062, 0.08],
      [-0.06, 0.232, 0.066, 0.052, 0.074],
      [-0.02, 0.23, 0.067, 0.052, 0.078],
      [0.05, 0.232, 0.069, 0.056, 0.083],
      [0.1, 0.236, 0.067, 0.059, 0.082],
      [0.16, 0.246, 0.052, 0.052, 0.068],
      [0.195, 0.253, 0],
    ]),
    // Tigré : un tronçon sur deux plus sombre, dos et flancs seulement.
    color: ({ s, up }) => (up < -0.5 ? pale : s % 2 && up > -0.3 ? stripe : up > 0.9 ? robe(0.8) : coat),
  });

  k.legs({
    front: { x: 0.036, z: 0.115, top: 0.22, bend: 0.004, knee: 0.5, width: 0.046, haunch: [0.03, 0.034] },
    rear: { x: 0.052, z: -0.13, top: 0.225, bend: -0.045, knee: 0.52, plant: -0.012, width: 0.08, haunch: [0.07, 0.055] },
    widthFoot: 0.024,
    foot: 0.031,
    footHeight: 0.018,
    toe: 0.95,
    sole: true,
    color: coat,
    footColor: pale,
  });

  // La tête prolonge le cou, pivot à la nuque : elle se lève, se baisse pour
  // flairer et se tourne vers ce qui passe.
  k.part(LIMB.HEAD, [0, 0.255, 0.165], (h) => {
    const skin = h.skin({
      sides: 8,
      rings: rings([
        [0.13, 0.258, 0.052, 0.05, 0.064, 0.2],
        [0.17, 0.281, 0.054, 0.046, 0.054, 0.7],
        [0.2, 0.306, 0.067, 0.05, 0.058],
        [0.236, 0.314, 0.079, 0.058, 0.064],
        [0.27, 0.306, 0.064, 0.047, 0.053],
        [0.29, 0.295, 0.037, 0.024, 0.031],
        [0.307, 0.292, 0.014, 0.008, 0.01],
        [0.31, 0.292, 0],
      ]),
      color: ({ s, up }) => (s === 6 ? C.nose : s === 5 || (up < -0.5 && s < 5) ? pale : up > 0.9 && s === 2 ? stripe : coat),
    });
    h.eyes(skin, { s: 4.12, angle: 0.72, size: 0.009, color: C.eye, iris: C.iris });
    // Grandes oreilles triangulaires, un peu tournées vers l'extérieur : le
    // repère qui sépare un chat d'un chiot à cette distance.
    h.ears({ x: 0.043, y: 0.352, z: 0.228, length: 0.045, width: 0.055, belly: 0.2, spread: 0.32, tilt: 0.05, yaw: 0.25, color: coat, colorInner: C.muzzle });
    h.muzzle([0, 0.283, 0.308]);
  });

  // Queue longue et souple : elle ondule à l'arrêt, se dresse en crosse au pas,
  // et s'enroule au sol, d'un côté, quand le chat s'est posé.
  k.tail({
    y: 0.253,
    z: -0.205,
    length: 0.29,
    droop: 0.55,
    sides: 5,
    profile: [[0, 0.014], [0.2, 0.0135], [0.4, 0.013], [0.6, 0.0125], [0.8, 0.012], [0.94, 0.01], [1, 0]],
    wave: 0.5,
    shape: { lift: 1.25, curl: 0.6, droop: 0.55, wrap: 1.5 },
    color: ({ s }) => (s % 2 || s > 3 ? stripe : coat),
  });

  // Assis : l'avant reste debout, l'arrière s'abaisse autour des épaules, les
  // cuisses se replient sous le corps. Couché : en sphinx, les pattes avant
  // allongées devant, les arrière repliées sous les flancs.
  k.pose({
    seat: [0.22, 0.115],
    sit: { pitch: 0.7, front: [0.7, 0], rear: [-1.5, 2.1] },
    lie: { pitch: 0, front: [-0.9, -0.7], rear: [-1.3, 3.4] },
  });
  return k;
}

/**
 * Chien : le corps `canid` réglé sur un corniaud de cour plutôt qu'un fauve.
 * Oreilles tombantes, museau plus court et queue relevée : trois signes de
 * bête domestique, lisibles avant la robe.
 */
export function dog(C) {
  return canid(C, {
    scale: 0.82,
    muzzle: 0.17,
    jowl: 1.25,
    legWidth: 1.5,
    ears: { x: 0.068 * 0.82, y: 0.875 * 0.82, length: 0.12, width: 0.1, belly: 0.5, spread: 2.75, color: robe(0.5) },
    tailLength: 0.36,
    tailDroop: -0.45,
    tail: [[0, 0.028], [0.35, 0.03], [0.75, 0.024], [1, 0]],
    tailTip: C.cream,
    bib: C.cream,
    saddle: robe(0.62),
    socks: C.cream,
    shank: robe(1),
    cheek: robe(1),
    head: 1.15,
    thigh: 1.25,
    ruff: 1.12,
    pose: {
      sit: { pitch: 0.9, front: [0.9, 0], rear: [-1.3, 2.1] },
      lie: { pitch: 0, front: [-0.95, -0.6], rear: [-1.3, 3] },
    },
  });
}
