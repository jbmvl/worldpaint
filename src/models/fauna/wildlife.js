/*
 * fauna/wildlife — ce qu'on aperçoit, et qu'on n'a pas le temps de détailler.
 * --------------------------------------------------------------------------
 * Cerf, biche, renne, sanglier, renard, loup, ours, flamant rose.
 *
 * Une bête sauvage ne se voit pas comme une vache. On la voit **une fois**,
 * de loin, souvent en lisière, souvent en train de partir. Ce qui doit être
 * juste n'est donc pas le détail mais le **profil** : le coin d'un sanglier,
 * la ligne de dos plongeante d'un loup, la bosse d'épaules d'un ours, la
 * queue du renard qui fait la moitié de l'animal.
 *
 * ## Herbivores et carnivores ne portent pas la tête pareil
 *
 * Un cervidé a l'encolure dressée et la rabat pour brouter, comme une vache.
 * Un canidé porte la tête **dans l'axe du dos**, à hauteur d'épaule : elle ne
 * plonge pas pour manger, elle plonge pour flairer, et bien moins bas. C'est
 * la raison des `grazeRad` très différents d'une famille à l'autre
 * (voir `index.js`) — et ce qui rend absurde un loup animé comme un mouton.
 *
 * ## Le corps du cervidé est mutualisé
 *
 * Cerf et biche sont la même bête à trois différences près : les bois, la
 * taille, et la longueur des oreilles (une biche les a plus grandes,
 * proportionnellement, ce qui est un vrai repère de terrain). `cervid` les
 * porte ensemble ; les deux entrées du catalogue ne font que la régler.
 *
 * `canid` est exporté pour la même raison que `cervid` est mutualisé : un
 * chien de hameau (`models/fauna/pets.js`) porte le même corps qu'un renard
 * ou un loup, seules les proportions changent.
 */

import { AnimalKit, LIMB, rings, robe } from '../animalKit.js';

/**
 * Le corps commun des cervidés, réglé par ses options, en mètres pour
 * `scale` 1 : ventre relevé, croupe ronde, encolure dressée, membres très fins.
 *
 * @param {Object} [options.antlers] Bois : `beam`, `tines`, `width` (voir
 *        `AnimalKit.antlers`), relatifs à la base du bois.
 * @param {number} [options.ruff] Épaisseur de l'encolure ; au-delà de 1, le
 *        cerf porte sa fraise et le renne son fanon.
 * @param {number[]} [options.neckColor] Couleur de l'encolure et du poitrail.
 * @param {number} [options.stout] Épaisseur des membres.
 * @param {number} [options.carriage] De combien la tête est portée plus bas.
 * @param {number} [options.head] Épaisseur de la tête ; `bulk`, celle du tronc.
 */
function cervid(C, { scale: s = 1, antlers = null, earLength = 0.17, ruff = 1, neckColor = null, stout = 1, noseColor = C.nose, carriage = 0, head = 1, bulk = 1 } = {}) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const pale = robe(1.35);
  const neck = neckColor || coat;
  const at = (table) => rings(table.map((row) => row.map((v, i) => (i < 5 ? v * s : v))));

  k.skin({
    sides: 8,
    rings: at([
      [-0.7, 0.98, 0],
      [-0.665, 0.98, 0.135, 0.14, 0.17],
      [-0.5, 0.97, 0.185 * bulk, 0.17, 0.2 * bulk],
      [-0.16, 0.94, 0.185 * bulk, 0.155, 0.2 * bulk],
      [0.16, 0.93, 0.205 * bulk, 0.165, 0.25 * bulk],
      [0.44, 0.97, 0.18 * bulk, 0.185, 0.26 * bulk],
      [0.61, 0.98, 0.105, 0.14, 0.19],
      [0.67, 0.96, 0],
    ]),
    // Le miroir, tache claire de la croupe : ce qu'on voit d'une bête qui
    // détale, et souvent la seule chose qu'on en voit.
    color: ({ s: at0, up }) => (at0 === 0 ? C.cream : up < -0.5 ? pale : up > 0.9 ? robe(0.82) : coat),
  });

  k.legs({
    front: { x: 0.1 * s, z: 0.4 * s, top: 0.87 * s, bend: 0.015 * s, knee: 0.53, width: 0.145 * s, haunch: [0.09 * s, 0.1 * s] },
    // Un cervidé a le jarret très fermé : c'est ce qui lui donne sa détente
    // et, au repos, sa ligne d'arrière-main.
    rear: { x: 0.105 * s, z: -0.46 * s, top: 0.93 * s, bend: -0.13 * s, knee: 0.52, plant: -0.07 * s, width: 0.17 * s, haunch: [0.15 * s, 0.12 * s] },
    widthFoot: 0.066 * s * stout,
    foot: 0.07 * s * stout,
    footHeight: 0.06 * s,
    color: coat,
    shank: robe(0.75),
    footColor: C.hoof,
  });

  // Pivot au bas de l'encolure, en avant du garrot : un cervidé broute sans
  // fléchir les antérieurs, ce que la longueur seule ne suffit pas à donner.
  k.part(LIMB.HEAD, [0, 0.8 * s, 0.32 * s], (h) => {
    const low = (y) => y - carriage;
    const skin = h.skin({
      rings: at([
        [0.44, 1.02, 0.13, 0.15, 0.19 * ruff, 0.3],
        [0.59, 1.16 - carriage * 0.4, 0.1 * ruff, 0.11, 0.15 * ruff, 0.58],
        [0.7, 1.32 - carriage * 0.8, 0.085 * ruff, 0.085, 0.12 * ruff, 0.82],
        [0.77, low(1.44), 0.084 * head, 0.068 * head, 0.105 * head, 0.95],
        [0.86, low(1.5), 0.092 * head, 0.058 * head, 0.112 * head],
        [0.965, low(1.455), 0.084 * head, 0.055 * head, 0.092 * head],
        [1.07, low(1.38), 0.06 * head, 0.045 * head, 0.06 * head],
        [1.14, low(1.33), 0.053 * head, 0.038 * head, 0.043 * head],
        [1.16, low(1.315), 0],
      ]),
      color: ({ s: at0, up }) => (at0 === 7 ? noseColor : at0 < 3 ? neck : up < -0.4 ? pale : at0 === 6 ? robe(0.8) : coat),
    });
    h.eyes(skin, { s: 4.9, angle: 0.4, size: 0.022 * s, color: C.eye });
    h.ears({ x: 0.062 * s, y: low(1.505) * s, z: 0.83 * s, length: earLength * s, width: 0.105 * s, spread: 1.0, tilt: -0.15, color: coat, colorInner: C.cream });
    if (antlers) {
      const base = [0.036, low(1.53), 0.85];
      h.antlers({
        beam: antlers.beam.map((p) => p.map((v, i) => (v + base[i]) * s)),
        tines: antlers.tines.map(({ at: a, to }) => ({ at: a, to: to.map((v) => v * s) })),
        width: antlers.width * s,
        color: C.antler,
      });
    }
    h.muzzle([0, low(1.32) * s, 1.155 * s]);
  });

  k.tail({ y: 1.06 * s, z: -0.68 * s, length: 0.17 * s, droop: 0.88, profile: [[0, 0.025 * s], [0.5, 0.036 * s], [1, 0]], color: ({ up }) => (up > 0 ? C.cream : robe(0.7)) });
  return k;
}

/**
 * Cerf : le cervidé qui porte les bois, et la fraise sombre de l'encolure. Le
 * merrain part en arrière et vers l'extérieur, puis se referme en lyre.
 */
export function deer(C) {
  return cervid(C, {
    ruff: 1.35,
    head: 1.15,
    bulk: 1.1,
    neckColor: robe(0.68),
    earLength: 0.16,
    antlers: {
      width: 0.078,
      beam: [[0, 0, 0], [0.13, 0.17, -0.09], [0.25, 0.4, -0.1], [0.23, 0.64, 0.0]],
      tines: [
        { at: 0.15, to: [0.05, 0.08, 0.22] },
        { at: 0.95, to: [0.07, 0.1, 0.2] },
        { at: 1.9, to: [0.1, 0.18, 0.12] },
        { at: 2.3, to: [-0.06, 0.2, -0.12] },
      ],
    },
  });
}

/**
 * Biche : le même corps, sans bois, un peu plus légère — et les oreilles plus
 * grandes, qui deviennent le repère principal une fois les bois retirés.
 */
export function doe(C) {
  return cervid(C, { scale: 0.92, earLength: 0.21 });
}

/**
 * Renne : le cervidé du Nord. Plus lourd, les membres épais, l'encolure claire
 * qui pend en fanon, et des bois immenses en faucille, qui partent en arrière
 * et reviennent au-dessus du front — un renne se reconnaît à ses bois avant sa
 * robe, y compris de dos.
 */
export function reindeer(C) {
  return cervid(C, {
    scale: 1.02,
    earLength: 0.13,
    ruff: 1.5,
    head: 1.2,
    bulk: 1.2,
    neckColor: robe(1.6),
    stout: 1.35,
    carriage: 0.17,
    noseColor: robe(1.5),
    antlers: {
      width: 0.085,
      beam: [[0, 0, 0], [0.12, 0.2, -0.24], [0.27, 0.46, -0.28], [0.3, 0.72, -0.02]],
      tines: [
        { at: 0.1, to: [-0.02, 0.1, 0.27] },
        { at: 0.8, to: [0.06, 0.16, 0.24] },
        { at: 1.7, to: [0.04, 0.05, -0.18] },
        { at: 2.45, to: [0.02, 0.2, -0.1] },
      ],
    },
  });
}

/**
 * Sanglier : un coin. Épaules hautes et massives, croupe qui fuit, tête
 * énorme portée bas dans l'axe du garrot — pas d'encolure visible, c'est ça
 * qui le distingue de tout le reste, bien avant ses défenses.
 *
 * Il ne relève presque jamais la tête : la pose de repos est déjà basse.
 */
export function boar(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.55);

  const trunk = k.skin({
    sides: 8,
    rings: rings([
      [-0.64, 0.56, 0],
      [-0.6, 0.55, 0.09, 0.1, 0.12],
      [-0.42, 0.55, 0.18, 0.17, 0.19],
      [-0.1, 0.56, 0.215, 0.22, 0.24],
      [0.2, 0.6, 0.225, 0.29, 0.27],
      [0.42, 0.61, 0.19, 0.26, 0.25],
      [0.55, 0.59, 0.12, 0.18, 0.18],
      [0.6, 0.57, 0],
    ]),
    color: ({ up, s }) => (up < -0.5 ? dark : up > 0.9 ? robe(0.8) : s === 3 ? robe(1.2) : coat),
  });
  // Les soies dressées du garrot : elles font la pointe du coin.
  k.crest({
    width: 0.08,
    color: dark,
    line: [[2, 0.01], [3, 0.055], [4, 0.09], [5, 0.075], [6, 0.015]].map(([s, rise]) => {
      const [, y, z] = AnimalKit.spot(trunk, s, Math.PI / 2).at;
      return { y: y - 0.012, z, rise, lean: -rise * 0.4 };
    }),
  });

  k.legs({
    front: { x: 0.12, z: 0.28, bend: 0.012, knee: 0.52, width: 0.14, haunch: [0.1, 0.11] },
    rear: { x: 0.125, z: -0.4, bend: -0.06, knee: 0.5, plant: -0.03, width: 0.165, haunch: [0.12, 0.1] },
    top: 0.5,
    widthFoot: 0.076,
    foot: 0.078,
    footHeight: 0.05,
    color: coat,
    shank: dark,
    footColor: C.hoof,
  });

  k.part(LIMB.HEAD, [0, 0.6, 0.3], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.36, 0.63, 0.19, 0.24, 0.23, 0.3],
        [0.52, 0.61, 0.155, 0.15, 0.18, 0.58],
        [0.63, 0.575, 0.15, 0.125, 0.165, 0.8],
        [0.73, 0.52, 0.115, 0.094, 0.125],
        [0.815, 0.465, 0.08, 0.07, 0.082],
        [0.885, 0.425, 0.072, 0.066, 0.062],
        [0.895, 0.42, 0],
      ]),
      color: ({ s, up }) => (s >= 5 ? C.muzzle : s >= 3 && up > 0 ? robe(1.25) : up < -0.4 ? dark : coat),
    });
    h.eyes(skin, { s: 2.75, angle: 0.55, size: 0.028, color: C.eye });
    for (const side of [-1, 1]) {
      // Défenses : deux traits clairs, courts, relevés vers l'extérieur.
      h.spike([side * 0.055, 0.425, 0.815], [side * 0.105, 0.535, 0.835], 0.045, C.tusk);
    }
    h.ears({ x: 0.1, y: 0.675, z: 0.59, length: 0.14, width: 0.105, spread: 0.45, tilt: -0.2, color: dark });
    h.muzzle([0, 0.4, 0.885]);
  });

  k.tail({ y: 0.6, z: -0.61, length: 0.27, droop: 0.94, sides: 3, profile: [[0, 0.014], [0.7, 0.01], [0.82, 0.024], [1, 0]], color: dark });
  return k;
}

/**
 * Le corps commun des canidés, en mètres pour `scale` 1 : poitrail profond,
 * ventre relevé, encolure courte et tête à peine plus haute que le dos.
 *
 * Un canidé modelé avec l'encolure d'un cervidé ressemble à un lama : la tête
 * prolonge la ligne du dos, elle ne la surplombe pas.
 *
 * @param {number} [options.chest] Profondeur du poitrail.
 * @param {number} [options.ruff] Épaisseur de l'encolure, fourrure comprise.
 * @param {number} [options.muzzle] Longueur du museau ; `jowl`, son épaisseur.
 * @param {number[][]} options.tail Profil de la queue (`AnimalKit.tail`).
 * @param {number[]} [options.bib] Couleur de la gorge, du ventre et des joues.
 * @param {number[]} [options.saddle] Couleur du dos.
 * @param {number[]} [options.socks] Couleur des pieds ; `shank`, sous le genou.
 * @param {number[]} [options.cheek] Couleur des joues.
 * @param {number} [options.head] Épaisseur du crâne ; `thigh`, des cuisses.
 */
export function canid(C, {
  scale: s = 1, chest = 1, ruff = 1, muzzle = 0.2, jowl = 1, legWidth = 1,
  ears, tailLength, tailDroop, tail, tailTip = null,
  bib = robe(1.35), saddle = robe(0.8), socks = robe(1), shank = socks, cheek = bib, head = 1, thigh = 1, pose = null,
} = {}) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const at = (table) => rings(table.map((row) => row.map((v, i) => (i < 5 ? v * s : v))));

  k.skin({
    sides: 8,
    rings: at([
      [-0.49, 0.69, 0],
      [-0.45, 0.675, 0.07, 0.075, 0.08],
      [-0.31, 0.655, 0.12, 0.115, 0.13],
      [-0.09, 0.655, 0.112, 0.1, 0.12],
      [0.14, 0.64, 0.135, 0.12, 0.18 * chest],
      [0.32, 0.645, 0.125, 0.135, 0.2 * chest],
      [0.44, 0.66, 0.08, 0.1, 0.13],
      [0.48, 0.66, 0],
    ]),
    color: ({ s: at0, up }) => (up < -0.5 || (at0 === 6 && up < 0.5) ? bib : up > 0.9 ? saddle : coat),
  });

  k.legs({
    front: { x: 0.075 * s, z: 0.27 * s, top: 0.58 * s, bend: 0.012 * s, knee: 0.5, width: 0.1 * s, haunch: [0.07 * s, 0.075 * s] },
    rear: { x: 0.08 * s * thigh, z: -0.31 * s, top: 0.62 * s, bend: -0.085 * s, knee: 0.55, plant: -0.045 * s, width: 0.125 * s * thigh, haunch: [0.105 * s * thigh, 0.085 * s * thigh] },
    widthFoot: 0.048 * s * legWidth,
    foot: 0.058 * s * legWidth,
    footHeight: 0.04 * s,
    toe: 1.0,
    sole: !!pose,
    color: coat,
    shank,
    footColor: socks,
  });

  k.part(LIMB.HEAD, [0, 0.56 * s, 0.4 * s], (h) => {
    const nose = 0.66 + muzzle;
    const skin = h.skin({
      rings: at([
        [0.3, 0.66, 0.12 * ruff, 0.125 * ruff, 0.17 * ruff, 0.2],
        [0.43, 0.735, 0.1 * ruff, 0.1 * ruff, 0.13 * ruff, 0.6],
        [0.52, 0.81, 0.095 * ruff, 0.078, 0.105 * ruff, 0.88],
        [0.6, 0.845, 0.1 * head, 0.066 * head, 0.092 * head],
        [0.68, 0.82, 0.08 * head, 0.055 * head, 0.07 * head],
        [0.73, 0.785, 0.052 * jowl, 0.038 * jowl, 0.047 * jowl],
        [nose, 0.765, 0.038 * jowl, 0.031 * jowl, 0.034 * jowl],
        [nose + 0.018, 0.763, 0],
      ]),
      color: ({ s: at0, up }) => (at0 === 6 ? C.nose : up < -0.4 ? bib : at0 >= 2 && at0 < 4 && up < 0.2 ? cheek : coat),
    });
    h.eyes(skin, { s: 4.1, angle: 0.75, size: 0.018 * s, color: C.eye });
    h.ears({ x: 0.055 * s, y: 0.89 * s, z: 0.585 * s, ...ears, length: ears.length * s, width: ears.width * s, color: ears.color || coat });
    h.muzzle([0, 0.755 * s, (nose + 0.015) * s]);
  });

  k.tail({
    y: 0.72 * s, z: -0.45 * s, length: tailLength * s, droop: tailDroop,
    profile: tail.map(([t, r]) => [t, r * s]),
    color: ({ s: at0 }) => (tailTip && at0 === tail.length - 2 ? tailTip : coat),
  });
  // Les postures de repos (assis, couché), pour les seuls canidés qui en ont —
  // le chien ; l'assise est l'épaule, au sommet des pattes avant.
  if (pose) k.pose({ seat: [0.58 * s, 0.27 * s], sit: pose.sit, lie: pose.lie });
  return k;
}

/**
 * Renard : petit, bas, et une queue en panache qui fait presque la longueur du
 * corps — c'est elle qu'on voit, avant la robe. Manchettes sombres aux quatre
 * pattes, gorge et bout de queue blancs : les repères qui restent à cinquante
 * mètres.
 */
export function fox(C) {
  return canid(C, {
    scale: 0.6,
    muzzle: 0.21,
    jowl: 0.9,
    ruff: 1.08,
    ears: { length: 0.15, width: 0.13, belly: 0.5, spread: 0.28, color: robe(0.2), colorInner: C.cream },
    tailLength: 0.72,
    tailDroop: 0.42,
    tail: [[0, 0.045], [0.25, 0.08], [0.7, 0.095], [1, 0]],
    tailTip: C.cream,
    bib: C.cream,
    saddle: robe(0.9),
    socks: robe(0.12),
  });
}

/**
 * Loup : deux fois le renard, le poitrail profond, l'encolure épaissie par sa
 * fourrure, la queue portée basse et les pattes hautes. Le dos sombre et les
 * joues claires le séparent d'un gros chien.
 */
export function wolf(C) {
  return canid(C, {
    scale: 1.12,
    chest: 1.08,
    ruff: 1.28,
    muzzle: 0.19,
    jowl: 1.25,
    legWidth: 1.15,
    ears: { length: 0.11, width: 0.115, belly: 0.5, spread: 0.25, colorInner: robe(0.5) },
    tailLength: 0.56,
    tailDroop: 0.88,
    tail: [[0, 0.045], [0.35, 0.075], [0.72, 0.08], [1, 0]],
    tailTip: robe(0.35),
    bib: robe(1.75),
    saddle: robe(0.5),
    socks: robe(1.4),
  });
}

/**
 * Ours : une masse. La **bosse d'épaules**, plus haute que la croupe, la tête
 * large et basse à museau clair, des pattes en colonnes posées à plat. Le
 * reste (petites oreilles rondes, moignon de queue) confirme.
 */
export function bear(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);
  const dark = robe(0.7);

  k.skin({
    sides: 8,
    rings: rings([
      [-0.89, 0.85, 0],
      [-0.82, 0.83, 0.2, 0.2, 0.24],
      [-0.58, 0.82, 0.34, 0.31, 0.34],
      [-0.15, 0.8, 0.37, 0.32, 0.38],
      [0.28, 0.83, 0.36, 0.43, 0.38],
      [0.52, 0.83, 0.32, 0.4, 0.36],
      [0.72, 0.82, 0.21, 0.26, 0.27],
      [0.8, 0.8, 0],
    ]),
    color: ({ s, up }) => (up < -0.5 ? dark : s >= 3 && s <= 4 && up > 0.5 ? robe(1.18) : coat),
  });

  k.legs({
    front: { x: 0.21, z: 0.42, top: 0.74, bend: 0.02, knee: 0.5, width: 0.29, haunch: [0.18, 0.18] },
    rear: { x: 0.215, z: -0.56, top: 0.74, bend: -0.06, knee: 0.5, plant: -0.01, width: 0.32, haunch: [0.22, 0.2] },
    widthFoot: 0.21,
    // Plantigrade : un ours pose toute la plante, pas une pointe de sabot.
    foot: 0.215,
    footHeight: 0.08,
    toe: 0.85,
    color: coat,
    shank: dark,
    footColor: C.claw,
  });

  k.part(LIMB.HEAD, [0, 0.76, 0.5], (h) => {
    const muzzle = robe(1.7);
    const skin = h.skin({
      rings: rings([
        [0.5, 0.84, 0.3, 0.33, 0.33, 0.2],
        [0.72, 0.87, 0.235, 0.21, 0.26, 0.6],
        [0.87, 0.935, 0.215, 0.165, 0.21, 0.88],
        [0.99, 0.96, 0.235, 0.17, 0.2],
        [1.09, 0.92, 0.185, 0.135, 0.16],
        [1.15, 0.87, 0.115, 0.08, 0.1],
        [1.23, 0.84, 0.095, 0.066, 0.078],
        [1.25, 0.84, 0],
      ]),
      color: ({ s, up }) => (s === 6 ? C.nose : s >= 4 ? muzzle : up < -0.4 ? dark : coat),
    });
    h.eyes(skin, { s: 4.0, angle: 0.75, size: 0.026, color: C.eye });
    h.ears({ x: 0.16, y: 1.075, z: 0.96, length: 0.095, width: 0.15, blunt: 0.72, belly: 0.55, spread: 0.45, color: coat, colorInner: dark });
    h.muzzle([0, 0.81, 1.24]);
  });

  k.tail({ y: 0.96, z: -0.84, length: 0.11, droop: 0.7, profile: [[0, 0.05], [1, 0]], color: dark });
  return k;
}

/**
 * Flamant rose : un corps perché, le cou en S, le bec coudé à pointe noire.
 *
 * Ses deux pattes portent les codes antérieure gauche (1) et postérieure
 * gauche (3) : au pas elles s'opposent, et la posture `sit`, qui ne plie que
 * la seconde, le met au repos sur une patte.
 *
 * Le pivot du cou est bas et la tête avancée juste assez pour que le bec
 * atteigne l'eau sous `GRAZE_MAX_RAD` : les déplacer demande de le revérifier.
 */
export function flamingo(C) {
  const k = new AnimalKit(C);
  const coat = robe(1);

  k.skin({
    sides: 8,
    rings: rings([
      [-0.34, 0.86, 0],
      [-0.24, 0.85, 0.05, 0.035, 0.04],
      [-0.1, 0.84, 0.105, 0.085, 0.09],
      [0.05, 0.82, 0.12, 0.105, 0.115],
      [0.17, 0.79, 0.09, 0.09, 0.095],
      [0.25, 0.76, 0],
    ]),
    color: ({ s, up }) => (up < -0.5 ? robe(0.85) : s === 0 ? robe(1.1) : coat),
  });
  for (const side of [-1, 1]) {
    // Aile repliée, puis ses rémiges noires qui dépassent au bas.
    k.wing({ x: side * 0.115, y: 0.86, z: 0.14, length: 0.4, width: 0.17, tuck: 0.2, color: robe(0.8) });
    k.wing({ x: side * 0.095, y: 0.815, z: -0.06, length: 0.26, width: 0.075, tuck: 0.25, color: C.flight });
  }

  for (const [limb, x] of [[LIMB.LEG_FRONT_LEFT, -0.045], [LIMB.LEG_REAR_LEFT, 0.045]]) {
    k.leg({
      limb, x, z: -0.02, top: 0.78, knee: 0.52, bend: -0.03,
      width: 0.055, haunch: [0.035, 0.035], widthFoot: 0.026, foot: 0.05, footHeight: 0.014, toe: 1.7, sides: 4,
      color: C.flamingoLeg, footColor: C.flamingoLeg,
    });
  }
  k.pose({
    seat: [0.8, 0],
    sit: { pitch: 0, front: [0, 0], rear: [1.15, -2.8] },
    lie: { pitch: 0, front: [0, 0], rear: [0, 0] },
  });

  // Le pivot est noyé dans le poitrail : tête basse, le cou ne s'en détache pas.
  k.part(LIMB.HEAD, [0, 0.74, 0.18], (h) => {
    const skin = h.skin({
      rings: rings([
        [0.12, 0.76, 0.085, 0.085, 0.085, 0],
        [0.25, 0.79, 0.055, 0.055, 0.055, 0.45],
        [0.33, 0.85, 0.038, 0.038, 0.038, 0.68],
        [0.37, 0.94, 0.032, 0.032, 0.032, 0.81],
        [0.365, 1.04, 0.028, 0.028, 0.028, 0.9],
        [0.33, 1.13, 0.027, 0.027, 0.027, 0.95],
        [0.303, 1.21, 0.027, 0.027, 0.027, 0.98],
        [0.31, 1.29, 0.028],
        [0.35, 1.355, 0.038, 0.036, 0.038],
        [0.42, 1.365, 0.047, 0.04, 0.046],
        [0.48, 1.335, 0.032, 0.03, 0.036],
        [0.56, 1.3, 0.024, 0.021, 0.027],
        [0.61, 1.225, 0],
      ]),
      color: ({ s }) => (s === 11 ? C.billTip : s === 10 ? C.flamingoBill : coat),
    });
    h.eyes(skin, { s: 9.3, angle: 0.3, size: 0.009, color: C.eye });
    h.muzzle([0, 1.23, 0.61]);
  });
  return k;
}
