/*
 * fauna/livestock — ce qu'on met dans un pré.
 * -------------------------------------------
 * Vache, mouton, chèvre, cheval, âne, poule. Ce sont les bêtes qu'on croise
 * le plus, donc celles qu'on regarde le plus longtemps : elles sont modelées
 * d'une peau continue (`AnimalKit.skin`), garrot, flanc et croupe compris.
 *
 * ## La pose de repos est la pose haute
 *
 * Chaque bête est modelée **tête levée**. Ce n'est pas un choix esthétique :
 * l'encolure est un membre articulé (`LIMB.HEAD`) que le shader fait plonger
 * de `grazeRad` radians pour brouter. Modeler la tête déjà baissée
 * rendrait le mouvement impossible dans un sens et absurde dans l'autre.
 *
 * ## La portée de l'encolure décide de ce qu'on peut brouter
 *
 * Le museau, une fois l'encolure rabattue à fond, descend au plus de la
 * **longueur du bras de levier** sous le pivot. Une encolure trop courte
 * donne une bête qui mime le broutage trente centimètres au-dessus de
 * l'herbe, ce qui se voit immédiatement. Règle tenue ici : distance
 * pivot→museau ≳ 0,85 × hauteur du pivot. Toucher à l'un sans l'autre casse
 * la pose ; `grazeRad` par espèce (voir `index.js`) referme l'écart restant.
 *
 * ## Les robes ne sont pas ici
 *
 * `robe(shade)` ne rend qu'un niveau de gris : la teinte vient de l'instance
 * et le nuancier est dans le thème (`FAUNA_COATS`). Ce qui reste écrit en dur
 * ici, ce sont les parties dont la couleur ne varie pas d'une bête à l'autre —
 * sabot, corne, mufle, œil.
 */

import { AnimalKit, LIMB, rings, robe } from '../animalKit.js';

const DORSAL = Math.PI / 2;

/**
 * Vache.
 *
 * Silhouette : un corps long et profond, le dos droit, les hanches anguleuses,
 * le fanon qui pend sous une encolure courte. Ce qui la distingue d'un cheval
 * de loin, ce n'est pas la taille — c'est cette ligne de dos, et la tête
 * portée dans le prolongement de l'encolure, pas au-dessus.
 */
export function cow(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.2);
  const belly = robe(0.8);

  // Pie : des taches rondes, `[x, y, z, rayon]`, que les facettes découpent.
  // Les deux flancs diffèrent, comme sur une vraie.
  const patches = [
    [0.3, 1.2, -0.62, 0.36], [0.3, 1.02, 0.3, 0.32], [-0.3, 1.18, -0.25, 0.38],
    [-0.25, 1.1, 0.72, 0.3], [-0.2, 1.05, -0.95, 0.22],
  ];
  const patched = (at) => patches.some(([x, y, z, r]) => Math.hypot(at[0] - x, at[1] - y, at[2] - z) < r);
  k.skin({
    sides: 8,
    rings: rings([
      [-1.07, 1.16, 0],
      [-1.02, 1.14, 0.15, 0.17, 0.2],
      [-0.84, 1.08, 0.3, 0.29, 0.28],
      [-0.6, 1.05, 0.33, 0.31, 0.34],
      [-0.33, 1.02, 0.345, 0.32, 0.38],
      [-0.05, 1.0, 0.37, 0.34, 0.41],
      [0.36, 1.02, 0.34, 0.33, 0.4],
      [0.68, 1.04, 0.265, 0.28, 0.36],
      [0.9, 0.99, 0.15, 0.17, 0.23],
      [0.98, 0.96, 0],
    ]),
    color: ({ up, at }) => (patched(at) ? dark : up < -0.5 ? belly : coat),
  });
  // Pis : la seule chose qui dit « laitière » plutôt que « bovin ».
  k.skin({
    rings: [
      { y: 0.74, z: -0.44, w: 0.16, h: 0.2, flat: true },
      { y: 0.6, z: -0.46, w: 0.13, h: 0.14, flat: true },
      { y: 0.54, z: -0.46, w: 0 },
    ],
    color: C.udder,
  });
  for (const x of [-0.065, 0.065]) {
    for (const z of [-0.53, -0.39]) k.spike([x, 0.6, z], [x * 1.15, 0.49, z], 0.045, C.udder);
  }

  k.legs({
    front: { x: 0.18, z: 0.58, top: 0.92, bend: 0.03, knee: 0.55, width: 0.2, haunch: [0.13, 0.15] },
    rear: { x: 0.2, z: -0.66, top: 0.98, bend: -0.09, knee: 0.52, plant: -0.05, width: 0.25, haunch: [0.19, 0.17] },
    widthFoot: 0.105,
    foot: 0.135,
    footHeight: 0.09,
    color: coat,
    footColor: C.hoof,
  });

  k.part(LIMB.HEAD, [0, 0.97, 0.46], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.62, 1.08, 0.21, 0.26, 0.38, 0.3],
        [0.88, 1.2, 0.17, 0.18, 0.3, 0.6],
        [1.1, 1.33, 0.15, 0.14, 0.22, 0.86],
        [1.25, 1.42, 0.17, 0.1, 0.2],
        [1.41, 1.35, 0.155, 0.1, 0.18],
        [1.55, 1.24, 0.12, 0.085, 0.13],
        [1.62, 1.18, 0.13, 0.085, 0.115],
        [1.69, 1.13, 0.09, 0.06, 0.07],
        [1.7, 1.12, 0],
      ]),
      // Liste blanche : le chanfrein garde la robe pleine, les joues la tache.
      color: ({ s, up }) => (s >= 5 ? C.muzzle : s >= 2 && s <= 4 && up < 0.8 && up > -0.5 ? dark : coat),
    });
    h.eyes(skin, { s: 3.75, angle: 0.55, size: 0.032, color: C.eye });
    for (const side of [-1, 1]) {
      h.horn([[side * 0.08, 1.47, 1.21], [side * 0.27, 1.53, 1.23], [side * 0.34, 1.66, 1.29]], 0.1, C.horn);
    }
    h.ears({ x: 0.13, y: 1.41, z: 1.2, length: 0.21, width: 0.15, spread: 1.75, color: dark, colorInner: C.muzzle });
    h.muzzle([0, 1.1, 1.685]);
  });

  k.tail({
    y: 1.24, z: -1.03, length: 0.78, droop: 0.985,
    profile: [[0, 0.035], [0.4, 0.018], [0.72, 0.016], [0.86, 0.05], [1, 0]],
    color: ({ s }) => (s >= 2 ? dark : coat),
  });
  return k;
}

/**
 * Mouton : une masse laineuse posée bas sur des pattes courtes et sombres.
 *
 * Toute la lecture tient au contraste entre la toison — claire, large,
 * bosselée — et la tête et les pattes, sombres et fines. La toison déborde
 * sur le haut des pattes, monte sur l'encolure et coiffe le front.
 */
export function sheep(C) {
  const k = new AnimalKit(C);
  const fleece = robe(1);
  const bare = robe(0.26);
  const wool = ({ up, s, i }) => (up < -0.5 ? robe(0.78) : (s * 3 + i) % 4 ? fleece : robe(0.86));

  k.skin({
    sides: 8,
    lump: 0.08,
    rings: rings([
      [-0.57, 0.62, 0],
      [-0.51, 0.61, 0.17, 0.17, 0.18],
      [-0.33, 0.6, 0.26, 0.25, 0.25],
      [-0.08, 0.59, 0.29, 0.26, 0.28],
      [0.17, 0.6, 0.275, 0.25, 0.28],
      [0.36, 0.61, 0.215, 0.22, 0.24],
      [0.49, 0.62, 0.12, 0.14, 0.15],
      [0.53, 0.62, 0],
    ]),
    color: wool,
  });

  k.legs({
    front: { x: 0.12, z: 0.27, bend: 0.012, knee: 0.52 },
    rear: { x: 0.13, z: -0.32, bend: -0.05, knee: 0.5, plant: -0.02 },
    top: 0.5,
    width: 0.13,
    haunch: [0.09, 0.09],
    widthFoot: 0.055,
    foot: 0.066,
    footHeight: 0.05,
    color: bare,
    footColor: C.hoof,
  });

  // Pivot bas et en retrait : l'encolure d'un mouton part du poitrail, pas du
  // garrot. C'est ce qui lui donne la portée nécessaire pour atteindre l'herbe.
  k.part(LIMB.HEAD, [0, 0.52, 0.23], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.32, 0.6, 0.18, 0.18, 0.19, 0.3],
        [0.46, 0.68, 0.16, 0.145, 0.17, 0.66],
        [0.56, 0.755, 0.135, 0.115, 0.13, 0.88],
        [0.63, 0.785, 0.11, 0.09, 0.11],
        [0.69, 0.76, 0.096, 0.07, 0.1],
        [0.765, 0.7, 0.08, 0.06, 0.078],
        [0.815, 0.66, 0.062, 0.044, 0.05],
        [0.825, 0.65, 0],
      ]),
      color: ({ s }) => (s < 3 ? fleece : s === 6 ? C.nose : bare),
    });
    // Houppe : la laine avance sur le front.
    h.skin({
      sides: 5,
      rings: rings([[0.53, 0.8, 0.1, 0.05, 0.06], [0.63, 0.85, 0.105, 0.04, 0.07], [0.735, 0.775, 0]]),
      color: fleece,
    });
    h.eyes(skin, { s: 4.4, angle: 0.4, size: 0.018, color: C.eye });
    // Oreilles tombantes : c'est le repère qui sépare le mouton de la chèvre.
    h.ears({ x: 0.085, y: 0.81, z: 0.64, length: 0.13, width: 0.085, spread: 1.85, color: bare });
    h.muzzle([0, 0.64, 0.82]);
  });

  k.tail({ y: 0.68, z: -0.53, length: 0.2, droop: 0.95, profile: [[0, 0.03], [0.55, 0.045], [1, 0]], color: fleece });
  return k;
}

/**
 * Chèvre : plus petite et plus sèche qu'un mouton, l'arrière-main haute, des
 * cornes en sabre rabattues vers l'arrière et une barbiche. Elle se tient plus
 * droite qu'un mouton et regarde plus souvent.
 */
export function goat(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.45);

  k.skin({
    sides: 8,
    rings: rings([
      [-0.51, 0.7, 0],
      [-0.47, 0.67, 0.1, 0.1, 0.12],
      [-0.34, 0.63, 0.175, 0.16, 0.18],
      [-0.12, 0.6, 0.21, 0.16, 0.225],
      [0.1, 0.59, 0.21, 0.17, 0.225],
      [0.29, 0.62, 0.165, 0.17, 0.21],
      [0.42, 0.64, 0.1, 0.12, 0.14],
      [0.46, 0.66, 0],
    ]),
    color: ({ up }) => (up > 0.9 ? dark : up < -0.5 ? robe(0.8) : coat),
  });

  k.legs({
    front: { x: 0.11, z: 0.27, top: 0.56, bend: 0.015, knee: 0.54 },
    rear: { x: 0.12, z: -0.33, top: 0.58, bend: -0.065, knee: 0.52, plant: -0.035, width: 0.13, haunch: [0.1, 0.09] },
    width: 0.1,
    haunch: [0.075, 0.075],
    widthFoot: 0.05,
    foot: 0.062,
    footHeight: 0.05,
    color: coat,
    shank: dark,
    footColor: C.hoof,
  });

  k.part(LIMB.HEAD, [0, 0.53, 0.2], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.28, 0.63, 0.13, 0.15, 0.17, 0.3],
        [0.41, 0.735, 0.1, 0.105, 0.13, 0.62],
        [0.5, 0.835, 0.08, 0.075, 0.1, 0.86],
        [0.57, 0.91, 0.076, 0.052, 0.09],
        [0.65, 0.885, 0.072, 0.05, 0.078],
        [0.74, 0.815, 0.055, 0.043, 0.055],
        [0.8, 0.77, 0.046, 0.034, 0.036],
        [0.815, 0.755, 0],
      ]),
      color: ({ s, up }) => (s === 6 ? C.nose : s >= 3 && up > 0.4 ? dark : coat),
    });
    h.eyes(skin, { s: 4.2, angle: 0.45, size: 0.015, color: C.eye });
    // Barbiche : trois centimètres qui font toute la différence avec une brebis.
    h.spike([0, 0.8, 0.735], [0, 0.69, 0.7], 0.055, dark);
    for (const side of [-1, 1]) {
      h.horn([[side * 0.034, 0.93, 0.58], [side * 0.055, 1.07, 0.54], [side * 0.085, 1.14, 0.44], [side * 0.115, 1.13, 0.34]], 0.052, C.horn);
    }
    h.ears({ x: 0.058, y: 0.905, z: 0.56, length: 0.13, width: 0.075, spread: 1.6, color: coat });
    h.muzzle([0, 0.755, 0.81]);
  });

  k.tail({ y: 0.7, z: -0.43, length: 0.2, droop: -0.6, profile: [[0, 0.03], [0.55, 0.032], [1, 0]], color: dark });
  return k;
}

/**
 * Cheval : la plus grande silhouette d'un pré, et la plus reconnaissable —
 * l'encolure arquée part du poitrail presque à quarante-cinq degrés, la tête
 * en redescend, la croupe est ronde et les membres longs et secs.
 *
 * Crinière et queue sont d'une couleur fixe, pas de la robe : un alezan a
 * rarement la crinière de sa robe, et une crinière teintée comme le corps
 * efface la ligne d'encolure.
 */
export function horse(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);

  k.skin({
    sides: 8,
    rings: rings([
      [-1.0, 1.26, 0],
      [-0.95, 1.26, 0.16, 0.19, 0.24],
      [-0.72, 1.24, 0.29, 0.29, 0.3],
      [-0.3, 1.18, 0.29, 0.26, 0.3],
      [0.1, 1.17, 0.31, 0.26, 0.36],
      [0.48, 1.21, 0.28, 0.3, 0.38],
      [0.76, 1.22, 0.18, 0.24, 0.3],
      [0.87, 1.18, 0],
    ]),
    color: ({ up }) => (up < -0.5 ? robe(0.8) : coat),
  });

  k.legs({
    front: { x: 0.155, z: 0.5, top: 1.12, bend: 0.02, knee: 0.53, width: 0.2, haunch: [0.13, 0.15] },
    // Le jarret d'un cheval est franc : c'est lui qui donne l'arrière-main.
    rear: { x: 0.165, z: -0.7, top: 1.16, bend: -0.13, knee: 0.53, plant: -0.07, width: 0.24, haunch: [0.2, 0.17] },
    widthFoot: 0.095,
    foot: 0.13,
    footHeight: 0.085,
    color: coat,
    shank: robe(0.55),
    footColor: C.hoof,
  });

  // L'encolure naît du poitrail, bien sous le garrot : c'est ce qui lui donne
  // son arc, et la portée pour atteindre l'herbe sans plier les antérieurs.
  k.part(LIMB.HEAD, [0, 1.07, 0.4], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.5, 1.24, 0.19, 0.24, 0.3, 0.3],
        [0.76, 1.42, 0.14, 0.18, 0.24, 0.59],
        [0.96, 1.66, 0.11, 0.14, 0.18, 0.84],
        [1.08, 1.86, 0.098, 0.1, 0.14],
        [1.18, 1.93, 0.118, 0.075, 0.19],
        [1.34, 1.84, 0.112, 0.075, 0.19],
        [1.53, 1.69, 0.08, 0.068, 0.105],
        [1.67, 1.575, 0.08, 0.064, 0.08],
        [1.71, 1.54, 0],
      ]),
      color: ({ s, up }) => (s >= 6 ? robe(0.5) : s >= 4 && up > 0.8 ? robe(1.15) : coat),
    });
    h.eyes(skin, { s: 5.15, angle: 0.5, size: 0.026, color: C.eye });
    // Crinière : une crête plantée sur la ligne de l'encolure, du garrot au toupet.
    h.crest({
      width: 0.07,
      color: C.mane,
      line: [[0.5, 0.02], [1, 0.08], [2, 0.1], [3, 0.09], [4, 0.07], [4.7, 0.01]].map(([s, rise]) => {
        const { at: [, y, z], bend } = AnimalKit.spot(skin, s, DORSAL);
        return { y: y - 0.045, z, rise: rise + 0.03, lean: s < 4 ? -rise * 0.5 : 0, bend };
      }),
    });
    h.ears({ x: 0.055, y: 1.96, z: 1.15, length: 0.17, width: 0.085, spread: 0.2, color: coat });
    h.muzzle([0, 1.525, 1.71]);
  });

  k.tail({
    y: 1.4, z: -0.95, length: 0.98, droop: 0.97,
    profile: [[0, 0.04], [0.15, 0.075], [0.6, 0.1], [1, 0]],
    color: C.mane,
  });
  return k;
}

/**
 * Âne : le cheval en plus petit et plus trapu, sauf trois choses qui le
 * trahissent avant sa taille — des oreilles deux fois trop longues, une
 * encolure droite au lieu d'arquée, et la croix sombre sur le garrot.
 */
export function donkey(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.35);
  const pale = robe(1.45);

  const trunk = k.skin({
    sides: 8,
    rings: rings([
      [-0.79, 0.98, 0],
      [-0.75, 0.98, 0.12, 0.14, 0.17],
      [-0.56, 0.95, 0.22, 0.21, 0.23],
      [-0.12, 0.9, 0.255, 0.21, 0.3],
      [0.3, 0.92, 0.235, 0.24, 0.3],
      [0.37, 0.93, 0.225, 0.24, 0.3],
      [0.62, 0.94, 0.14, 0.18, 0.23],
      [0.7, 0.92, 0],
    ]),
    // Le tronçon étroit du garrot est la branche de la croix de Saint-André.
    color: ({ s, up }) => (up < -0.5 ? pale : s === 4 && up > -0.3 ? dark : coat),
  });
  // L'autre branche court sur l'échine.
  k.crest({
    width: 0.075,
    color: dark,
    line: [1, 2, 3, 4, 5].map((s) => {
      const [, y, z] = AnimalKit.spot(trunk, s, DORSAL).at;
      return { y: y - 0.005, z, rise: 0.035 };
    }),
  });

  k.legs({
    front: { x: 0.13, z: 0.4, top: 0.86, bend: 0.018, knee: 0.53, width: 0.16, haunch: [0.105, 0.12] },
    rear: { x: 0.135, z: -0.52, top: 0.88, bend: -0.095, knee: 0.52, plant: -0.05, width: 0.19, haunch: [0.15, 0.13] },
    widthFoot: 0.078,
    foot: 0.098,
    footHeight: 0.075,
    color: coat,
    footColor: C.hoof,
  });

  k.part(LIMB.HEAD, [0, 0.82, 0.35], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.46, 0.98, 0.15, 0.18, 0.23, 0.3],
        [0.65, 1.12, 0.12, 0.14, 0.18, 0.6],
        [0.8, 1.3, 0.1, 0.11, 0.15, 0.86],
        [0.9, 1.43, 0.1, 0.072, 0.15],
        [1.04, 1.39, 0.1, 0.068, 0.145],
        [1.18, 1.27, 0.073, 0.06, 0.08],
        [1.29, 1.18, 0.071, 0.055, 0.062],
        [1.325, 1.145, 0],
      ]),
      color: ({ s, up }) => (s >= 5 ? pale : s >= 3 && up < -0.7 ? pale : coat),
    });
    h.eyes(skin, { s: 4.15, angle: 0.5, size: 0.022, color: C.eye });
    h.crest({
      width: 0.05,
      color: dark,
      line: [[0.5, 0.02], [1, 0.06], [2, 0.07], [3, 0.05]].map(([s, rise]) => {
        const { at: [, y, z], bend } = AnimalKit.spot(skin, s, DORSAL);
        return { y: y - 0.032, z, rise: rise + 0.022, lean: -rise * 0.4, bend };
      }),
    });
    h.ears({ x: 0.058, y: 1.47, z: 0.9, length: 0.32, width: 0.125, belly: 0.5, spread: 0.3, color: coat, colorInner: dark });
    h.muzzle([0, 1.15, 1.315]);
  });

  k.tail({
    y: 1.09, z: -0.75, length: 0.62, droop: 0.98,
    profile: [[0, 0.028], [0.6, 0.016], [0.8, 0.045], [1, 0]],
    color: ({ s }) => (s ? dark : coat),
  });
  return k;
}

/**
 * Poule : trente centimètres, mais trente centimètres qu'on regarde. Corps en
 * barque, poitrail bombé, queue relevée en éventail, crête et barbillons
 * rouges — la seule pièce du catalogue dont la couleur fixe est plus lisible
 * que la robe.
 *
 * Deux pattes seulement : les codes de membre des pattes arrière restent
 * inutilisés, ce qui est sans effet — le shader ne fait tourner que les
 * membres présents.
 */
export function chicken(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.6);

  k.skin({
    rings: rings([
      [-0.2, 0.33, 0],
      [-0.15, 0.29, 0.05, 0.045, 0.06],
      [-0.06, 0.24, 0.095, 0.08, 0.1],
      [0.04, 0.225, 0.105, 0.09, 0.105],
      [0.12, 0.24, 0.07, 0.08, 0.075],
      [0.17, 0.26, 0],
    ]),
    color: ({ up }) => (up < -0.4 ? robe(0.82) : coat),
  });
  for (const side of [-1, 1]) {
    k.wing({ x: side * 0.108, y: 0.258, z: 0.085, length: 0.24, width: 0.135, tuck: 0.1, color: dark });
  }
  // Queue en éventail, relevée : c'est elle qui fait la silhouette de poule
  // plutôt que de perdrix.
  k.part(LIMB.TAIL, [0, 0.29, -0.14], (t) => {
    for (const fan of [-0.35, 0, 0.35]) {
      t.leaf({ y: 0.28, z: -0.13, length: 0.2 - Math.abs(fan) * 0.08, width: 0.09, fold: 0.3, belly: 0.65, tilt: -0.6 - Math.abs(fan) * 0.3, roll: fan, color: dark });
    }
  });

  for (const [limb, side] of [[LIMB.LEG_FRONT_LEFT, -1], [LIMB.LEG_FRONT_RIGHT, 1]]) {
    const x = side * 0.045;
    k.leg({
      limb, x, z: 0.01, top: 0.19, bend: -0.025, knee: 0.45, plant: 0.005,
      width: 0.075, haunch: [0.045, 0.048], widthFoot: 0.022, foot: 0.02, footHeight: 0.012, sides: 3,
      color: coat, shank: C.beak, footColor: C.beak,
    });
    k.part(limb, [x, 0.19, 0.01], (f) => {
      const kneeBefore = f._knee;
      f._knee = [x, 0.19 * 0.55, -0.015, 1];
      for (const [dx, dz] of [[-0.028, 0.045], [0, 0.058], [0.028, 0.045], [0, -0.035]]) {
        f.spike([x, 0.007, 0.012], [x + dx, 0.003, 0.012 + dz], 0.014, C.beak);
      }
      f._knee = kneeBefore;
    });
  }

  // Pivot au bas du cou : une poule qui picore déploie une encolure qu'on ne
  // lui soupçonne pas au repos, et c'est tout le mouvement qu'on lui voit.
  k.part(LIMB.HEAD, [0, 0.206, 0.015], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.06, 0.255, 0.07, 0.07, 0.07, 0.3],
        [0.11, 0.315, 0.047, 0.045, 0.05, 0.68],
        [0.13, 0.36, 0.034, 0.032, 0.036, 0.87],
        [0.15, 0.392, 0.036, 0.025, 0.033],
        [0.182, 0.386, 0.023, 0.017, 0.02],
        [0.222, 0.372, 0],
      ]),
      color: ({ s }) => (s === 4 ? C.beak : coat),
    });
    h.eyes(skin, { s: 3.3, angle: 0.2, size: 0.007, color: C.eye });
    for (const [z, y, rise] of [[0.172, 0.408, 0.035], [0.152, 0.414, 0.045], [0.13, 0.4, 0.04]]) {
      h.spike([0, y - 0.006, z], [0, y + rise, z - 0.012], 0.024, C.comb);
    }
    for (const side of [-1, 1]) {
      h.spike([side * 0.008, 0.376, 0.178], [side * 0.01, 0.335, 0.175], 0.017, C.comb);
    }
    h.muzzle([0, 0.372, 0.222]);
  });
  return k;
}
