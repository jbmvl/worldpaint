/*
 * fauna/pets — le chat et le chien du bâti, pas du pré.
 * ------------------------------------------------------
 * Deux bêtes qu'on croise devant une porte, jamais groupées : `chat` a son
 * propre corps (rond, bas, la queue portée haute) ; `chien` reprend le corps
 * `canid` de `wildlife.js` — un chien de hameau n'est qu'un canidé de plus,
 * seules les proportions et la couleur changent.
 */

import { AnimalKit, LIMB, robe } from '../animalKit.js';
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
  const belly = robe(1.3);

  // De la croupe au cou. Les hanches sont plus larges que la taille, la
  // poitrine plus haute que large : c'est ce galbe qui fait un chat et non
  // un tube à pattes.
  k.loft({
    sides: 8,
    color: coat,
    colorBelly: belly,
    sections: [
      { z: -0.215, y: 0.25, w: 0.035, h: 0.04 },
      { z: -0.19, y: 0.252, w: 0.068, h: 0.07 },
      { z: -0.13, y: 0.256, w: 0.084, h: 0.082 },
      { z: -0.06, y: 0.254, w: 0.074, h: 0.074 },
      { z: 0.02, y: 0.256, w: 0.074, h: 0.08 },
      { z: 0.1, y: 0.262, w: 0.074, h: 0.086 },
      { z: 0.16, y: 0.275, w: 0.06, h: 0.072 },
      { z: 0.21, y: 0.3, w: 0.04, h: 0.048 },
    ],
  });

  for (const [limb, x, z] of [
    [LIMB.LEG_FRONT_LEFT, -0.045, 0.125],
    [LIMB.LEG_FRONT_RIGHT, 0.045, 0.125],
    [LIMB.LEG_REAR_LEFT, -0.052, -0.135],
    [LIMB.LEG_REAR_RIGHT, 0.052, -0.135],
  ]) {
    const front = z > 0;
    k.leg({
      limb, x, z,
      top: 0.245,
      // L'avant est droit ; l'arrière a le jarret en arrière, et la cuisse
      // épaisse qui le porte.
      bend: front ? 0.008 : -0.055,
      knee: front ? 0.5 : 0.46,
      width: front ? 0.03 : 0.046,
      widthFoot: front ? 0.02 : 0.021,
      foot: 0.026,
      footHeight: 0.016,
      color: coat,
      footColor: belly,
    });
  }

  // La tête prolonge le cou, pivot à la nuque : elle se lève, se baisse pour
  // flairer et se tourne vers ce qui passe.
  k.part(LIMB.HEAD, [0, 0.3, 0.2], (h) => {
    h.loft({
      sides: 8,
      color: coat,
      colorBelly: belly,
      sections: [
        { z: 0.205, y: 0.305, w: 0.035, h: 0.04 },
        { z: 0.235, y: 0.325, w: 0.054, h: 0.05 },
        // Les joues : plus larges que le crâne, c'est la tête ronde du chat.
        { z: 0.275, y: 0.326, w: 0.062, h: 0.052 },
        { z: 0.31, y: 0.322, w: 0.05, h: 0.044 },
        // Museau court et bas.
        { z: 0.335, y: 0.314, w: 0.028, h: 0.026 },
      ],
    });
    h.box({ width: 0.012, height: 0.009, depth: 0.012, y: 0.33, z: 0.34, color: C.nose });
    for (const side of [-1, 1]) {
      // Œil en amande, tourné un peu vers le côté, pupille verticale.
      h.box({ width: 0.02, height: 0.014, depth: 0.01, x: side * 0.026, y: 0.336, z: 0.312, yaw: side * 0.35, color: C.iris });
      h.box({ width: 0.005, height: 0.013, depth: 0.004, x: side * 0.0275, y: 0.336, z: 0.317, yaw: side * 0.35, color: C.eye });
    }
    // Grandes oreilles triangulaires, pointues, un peu tournées vers
    // l'extérieur : le repère qui sépare un chat d'un chiot à cette distance.
    h.ears({ x: 0.032, y: 0.352, z: 0.262, length: 0.052, width: 0.044, depth: 0.012, tilt: 0.12, spread: 0.45, tip: 0.08, yaw: 0.3, color: coat });
    h.muzzle([0, 0.31, 0.345]);
  });

  // Queue longue et souple, en cinq tronçons : elle ondule à l'arrêt, se
  // dresse en crosse au pas, et s'enroule au sol, d'un côté, quand le chat
  // s'est posé.
  k.tail({
    y: 0.262,
    z: -0.205,
    length: 0.27,
    width: 0.024,
    widthEnd: 0.016,
    droop: 0.55,
    segments: 5,
    wave: 0.5,
    shape: { lift: 1.25, curl: 0.6, droop: 0.55, wrap: 2.6 },
    color: coat,
  });

  // Assis : l'avant reste debout, l'arrière s'abaisse autour des épaules, les
  // cuisses se replient sous le corps. Couché : en sphinx, les pattes avant
  // allongées devant, les arrière repliées sous les flancs.
  k.pose({
    seat: [0.245, 0.125],
    sit: { pitch: 0.65, front: [0.65, 0], rear: [-0.8, 3.4] },
    lie: { pitch: 0, front: [-0.9, -0.7], rear: [-1.4, 3.4] },
  });
  return k;
}

/**
 * Chien : le corps `canid` réglé sur un corniaud de cour plutôt qu'un fauve —
 * plus trapu qu'un renard, la queue plus courte que celle d'un loup et
 * portée moins basse.
 */
export function dog(C) {
  return canid(C, {
    scale: 0.95,
    tailLength: 0.34,
    tailWidth: 0.075,
    tailDroop: 0.15,
    earLength: 0.13,
    muzzle: 0.2,
    chestDepth: 1.05,
    pose: {
      sit: { pitch: 0.6, front: [0.6, 0], rear: [-1.1, 3.4] },
      lie: { pitch: 0, front: [-1.2, -0.3], rear: [-1.7, 3.4] },
    },
  });
}
