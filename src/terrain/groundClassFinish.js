/*
 * groundClassFinish — la finition de la carte du sol : bords réparés, lits et
 * emprises reposés, limites redessinées.
 *
 * Que des tableaux d'octets et des nombres, sans canevas, sans three et sans
 * thème : le module se charge aussi dans un worker (`groundFinishWorker.js`).
 * Tout import de plus y pèse deux fois en mémoire.
 */

import { finishGeneration } from '../core/generationSteps.js';
import { ScratchArrays } from '../core/scratchArrays.js';
import { CROP_KINDS, CROP_ID_STEP } from '../core/cropKinds.js';
import { contourSurfaceSteps, CONTOUR_REACH_TEXELS } from './surfaceContours.js';

/** Côté de la carte, en pixels. ~2,7 m par pixel : une lisière n'est pas un trait. */
export const CLASS_PIXELS = 1536;

/**
 * **Toutes** les matières du sol, dans l'ordre de leur identifiant (qui vaut
 * `indice + 1` ; zéro veut dire « la donnée se tait »).
 *
 * Une seule liste, et c'est le fond de ce module. Il y avait deux catégories —
 * quatre « matières » en poids dans les canaux d'une carte, neuf
 * « couvertures » en identifiant dans une autre — et la frontière n'était pas
 * une idée mais un accident : une matière avait sa texture dessinée, une
 * couverture n'avait qu'une teinte et empruntait celle d'une voisine. Depuis
 * qu'il n'y a plus qu'un grain pour tout le décor, la hiérarchie n'a plus
 * d'objet. On ajoute une matière en ajoutant une ligne ici et une ligne dans
 * `SURFACE_LOOK`.
 *
 * **L'ordre est gravé** : l'identifiant est peint dans un canal 8 bits et relu
 * des deux côtés — par le shader de terrain, qui en tire la couleur du sol
 * jusqu'à l'horizon, et par l'herbe et la végétation, qui décident de ce qui y
 * pousse. Le changer repeint une lande en éboulis.
 *
 * L'ordre n'est pas arbitraire non plus : le canevas 2D lisse le bord de ses
 * tracés, et un pixel de bord porte donc un mélange des deux identifiants
 * voisins, relu comme celui qui en est le plus proche. Deux matières qui se
 * touchent souvent dans le monde sont donc rangées côte à côte ici, pour que ce
 * mélange tombe sur l'une des deux et non sur une troisième sans rapport.
 */
export const SURFACE_KINDS = [
  // Le végétal ordinaire, dans l'ordre où il se côtoie en rase campagne.
  'grass',
  'settled',
  'farmland',
  'wood',
  // Les couvertures végétales.
  'heath',
  'scrub',
  'maquis',
  'alpine',
  'wetland',
  // Les sols où l'eau affleure, entre le marais et le minéral qu'ils côtoient.
  'saltmarsh',
  'mud',
  // Le minéral, et la glace qui le borde en montagne.
  'bare',
  'scree',
  'rock',
  'ice',
  'sand',
  // Les deux matières à part : l'une est déduite, l'autre remplace tout.
  'pavement',
  'water',
];

/**
 * Pas entre deux identifiants dans le canal rouge.
 *
 * Huit, ce qui plafonne à trente et une matières : la marge permet d'en
 * ajouter sans rien réorganiser. Le pas ne sert qu'à laisser à l'arrondi de
 * lecture de quoi encaisser le passage par un canevas 8 bits ; quatre niveaux
 * de part et d'autre suffisent, la valeur écrite étant exacte.
 */
export const SURFACE_ID_STEP = 8;

/**
 * Signature d'un identifiant, peinte dans le canal bleu.
 *
 * Elle existe pour une raison précise, et c'est le seul moyen qu'on ait de
 * distinguer un texel peint d'un texel inventé : **le canevas 2D lisse le bord
 * de ses tracés, et rien ne le désactive**. Un pixel de bord porte donc
 * `alpha x A + (1 - alpha) x B` — le mélange de deux identifiants voisins, relu
 * par `surfaceFromId` comme un **troisième**. Entre le bois (4) et l'eau (18),
 * c'est-à-dire tout le long de chaque cours d'eau, quatre-vingt-dix pour cent
 * de la rampe tombe sur une matière qui n'a jamais été peinte là : du sable,
 * de la roche, du trottoir, une lande. C'est ce qui semait des taches claires
 * le long des ruisseaux, et qui les faisait changer de place à chaque
 * re-rasterisation.
 *
 * Ranger les matières voisines côte à côte dans `SURFACE_KINDS` limite les
 * dégâts entre voisines ; ça ne peut rien pour l'eau, qui borde tout.
 *
 * Un mélange ne peut pas contrefaire ces valeurs : **aucun triplet de la table
 * n'est aligné**. Pour qu'un pixel de bord se fasse passer pour la matière C,
 * il faudrait que son rouge tombe sur celui de C *et* que son bleu tombe en
 * même temps sur la signature de C — or le bleu se mélange linéairement, et la
 * table est faite pour qu'il rate. L'écart minimal mesuré est de 4, au-dessus
 * de l'arrondi du canevas ; un test le vérifie en balayant toutes les
 * couvertures possibles de toutes les paires.
 *
 * D'où les valeurs, qui n'ont aucun sens à l'unité : elles ont été cherchées
 * pour maximiser cet écart, sous la seule contrainte que le fond (identifiant
 * zéro) garde la signature zéro. En ajouter une pour une matière de plus
 * demande de relancer cette recherche — le test dit sans ambiguïté si la valeur
 * choisie tient.
 *
 * Indexée par l'identifiant lui-même, fond compris.
 */
export const SURFACE_SIGNATURES = [
  0, 60, 206, 20, 111, 226, 247, 125, 210, 42, 244, 132, 224, 3, 41, 253, 33, 196, 61,
];

/** Signature d'un identifiant de matière. Fonction pure. */
export function surfaceSignature(id) {
  return SURFACE_SIGNATURES[id] ?? 0;
}

/** Identifiant d'une matière, ou 0 si on ne la connaît pas. Fonction pure. */
export function surfaceId(kind) {
  const index = SURFACE_KINDS.indexOf(kind);
  return index < 0 ? 0 : index + 1;
}

/**
 * Ce qu'une valeur de canal peut être, une fois pour toutes : la signature
 * attendue pour un rouge donné (-1 si ce rouge n'est aucun identifiant), et si
 * un vert tombe pile sur une culture connue.
 *
 * Deux tables de 256 entrées plutôt que des divisions par texel : la passe de
 * réparation lit deux millions et demi de texels à chaque re-rasterisation, et
 * elle est la seule chose qui s'ajoute entre la peinture et l'affichage. Elle y
 * gagne la moitié de son temps.
 */
const RED_TO_SIGNATURE = new Int16Array(256).fill(-1);
const GREEN_IS_CROP = new Uint8Array(256);
for (let id = 0; id <= SURFACE_KINDS.length; id++) {
  RED_TO_SIGNATURE[id * SURFACE_ID_STEP] = surfaceSignature(id);
}
for (let crop = 0; crop <= CROP_KINDS.length; crop++) GREEN_IS_CROP[crop * CROP_ID_STEP] = 1;
/** Rang de matière et de culture le plus proche d'un octet : le tracé des limites les lit à chaque texel. */
const RED_TO_ID = Uint8Array.from({ length: 256 }, (_, red) => Math.round(red / SURFACE_ID_STEP));
const GREEN_TO_CROP = Uint8Array.from({ length: 256 }, (_, green) => Math.round(green / CROP_ID_STEP));

/**
 * Rend à chaque texel de bord la matière qui l'emporte, sur place.
 *
 * Le lissage du canevas mélange les identifiants de deux tracés voisins, et un
 * identifiant mélangé en désigne un troisième (voir `SURFACE_SIGNATURES`). On ne
 * peut pas l'éviter à la peinture — aucune API ne débraye l'antialiasing d'un
 * tracé — donc on le défait après coup : un texel qui ne porte pas de signature
 * valable reprend celle de son voisin peint le plus proche en rouge, à égalité
 * le plus proche en vert.
 *
 * « Le plus proche en rouge » **est** le seuil de couverture : entre deux
 * matières, un texel couvert à plus de la moitié par l'une porte un rouge plus
 * près de celui-là, et c'est elle qu'il reprend. La limite tombe donc au bon
 * demi-texel, au lieu d'inventer une matière absente du lieu.
 *
 * Les huit voisins comptent, une limite oblique ne laissant parfois que les
 * diagonales. La réparation ne lit **que** des texels peints, jamais un texel
 * déjà réparé : l'ordre de parcours ne change rien au résultat.
 *
 * Le vert (la culture) n'a pas de signature à lui — il n'y a plus de canal
 * libre — et n'est vérifié que par son pas : un mélange de deux cultures sur
 * vingt-huit passe encore au travers. C'est la limite connue de cette passe,
 * et elle ne touche que la limite entre deux parcelles de cultures différentes.
 *
 * @param {Uint8ClampedArray} data Canal par canal, quatre par texel.
 * @param {number} [pixels] Côté de la carte.
 * @returns {number} texels réparés.
 */
export function repairSurfaceEdges(data, pixels = CLASS_PIXELS) {
  return finishGeneration(repairSurfaceEdgesSteps(data, pixels));
}

/** Lignes réparées (ou réécrites par `drawSurfaceContoursSteps`) entre deux étapes. */
const REPAIR_ROWS_PER_STEP = 64;

/** Un texel est peint si son rouge tombe pile sur un identifiant, que son bleu en porte la signature, et que son vert tombe pile sur une culture connue. */
const isPainted = (data, i) => data[i + 2] === RED_TO_SIGNATURE[data[i]] && GREEN_IS_CROP[data[i + 1]] === 1;

/** Les quatre canaux de chaque texel en un mot, rouge dans l'octet bas : deux voisins sont presque toujours égaux, et se comparent d'un coup. */
const wordsOf = (data, total) => new Uint32Array(data.buffer, data.byteOffset, total);

/** `repairSurfaceEdges` en étapes, par bandes de lignes. */
export function* repairSurfaceEdgesSteps(data, pixels = CLASS_PIXELS, scratch = new ScratchArrays()) {
  const total = pixels * pixels;
  const words = wordsOf(data, total);
  const band = pixels * REPAIR_ROWS_PER_STEP;
  let suspects = scratch.atLeast('repairSuspects', Int32Array, band);
  let count = 0;
  for (let from = 0; from < total; from += band) {
    if (from > 0) yield;
    if (count + band > suspects.length) suspects = scratch.atLeast('repairSuspects', Int32Array, count + band);
    count = findSuspects(data, words, from, Math.min(total, from + band), suspects, count);
  }

  // Les remplaçants sont tous choisis avant d'être écrits : un texel réparé
  // ne se distingue plus d'un texel peint.
  const repairs = scratch.atLeast('repairWords', Uint32Array, count);
  for (let from = 0; from < count; from += SUSPECTS_PER_STEP) {
    yield;
    chooseRepairs(data, words, pixels, suspects, repairs, from, Math.min(count, from + SUSPECTS_PER_STEP));
  }
  for (let s = 0; s < count; s++) words[suspects[s]] = repairs[s];
  return count;
}

/** Texels réparés entre deux étapes : quelques millisecondes. */
const SUSPECTS_PER_STEP = 20000;

/** Ajoute à `suspects` les texels de `from` à `to` qui ne sont pas peints ; rend leur nouveau nombre. */
function findSuspects(data, words, from, to, suspects, count) {
  let known = 0;
  let any = false;
  for (let p = from; p < to; p++) {
    const word = words[p];
    if (any && word === known) continue;
    if (isPainted(data, p * 4)) {
      known = word;
      any = true;
    } else suspects[count++] = p;
  }
  return count;
}

/** Choisit le remplaçant des suspects de rang `from` à `to`, alpha gardé. */
function chooseRepairs(data, words, pixels, suspects, repairs, from, to) {
  for (let s = from; s < to; s++) {
    const p = suspects[s];
    const i = p * 4;
    const red = data[i];
    const green = data[i + 1];
    const x = p % pixels;
    const y = (p - x) / pixels;

    let bestScore = Infinity;
    let best = -1;
    for (let ny = Math.max(0, y - 1); ny <= y + 1 && ny < pixels; ny++) {
      for (let nx = Math.max(0, x - 1); nx <= x + 1 && nx < pixels; nx++) {
        const q = ny * pixels + nx;
        const j = q * 4;
        if (q === p || !isPainted(data, j)) continue;
        // Le rouge décide, le vert départage : deux parcelles de la même matière
        // et de cultures différentes ne diffèrent que par lui.
        const score = Math.abs(data[j] - red) * 1024 + Math.abs(data[j + 1] - green);
        if (score < bestScore) {
          bestScore = score;
          best = q;
        }
      }
    }

    let word;
    if (best >= 0) word = words[best];
    else {
      // Aucun voisin peint : un trait plus étroit qu'un texel, entièrement fait
      // de bord. On arrondit, faute de mieux.
      const id = Math.min(SURFACE_KINDS.length, Math.round(red / SURFACE_ID_STEP));
      const crop = Math.min(CROP_KINDS.length, Math.round(green / CROP_ID_STEP));
      word = (id * SURFACE_ID_STEP) | ((crop * CROP_ID_STEP) << 8) | (surfaceSignature(id) << 16);
    }
    repairs[s] = (word & 0xffffff) | (words[p] & 0xff000000);
  }
}

/**
 * Étiquette d'un texel pour le tracé des limites : la matière, ou la culture
 * pour un champ cultivé — deux parcelles de cultures différentes ont une
 * limite à elles. Lue par le shader sous la même forme (canal alpha).
 */
export const CROP_LABEL_BASE = 32;
/** Rang des terres cultivées, à partir de 1. */
export const FARMLAND_ID = SURFACE_KINDS.indexOf('farmland') + 1;

/**
 * Redessine les limites de la carte réparée (`surfaceContours.js`) et les
 * écrit dans ses deux canaux libres :
 *
 *   B = distance au trait le plus proche, de 0 à `CONTOUR_REACH_TEXELS`
 *   A = étiquette d'en face + 1, 0 si aucun trait n'est à portée
 *
 * La signature du bleu n'a servi qu'à la réparation, qui est passée. Un texel
 * dont le centre tombe de l'autre côté du trait en prend la matière : le rouge
 * et le vert disent la même chose que le contour, pour le shader comme pour
 * ceux qui relisent la carte au texel.
 */
export function* drawSurfaceContoursSteps(data, pixels = CLASS_PIXELS, scratch = new ScratchArrays()) {
  const total = pixels * pixels;
  const labels = scratch.take('contourLabels', Uint8Array, total);
  const words = wordsOf(data, total);
  const band = pixels * REPAIR_ROWS_PER_STEP;
  for (let from = 0; from < total; from += band) {
    if (from > 0) yield;
    labelTexels(data, words, labels, from, Math.min(total, from + band));
  }
  yield;
  const { distance, other } = yield* contourSurfaceSteps(labels, pixels, scratch);
  for (let from = 0; from < total; from += band) {
    yield;
    writeContours(words, labels, distance, other, from, Math.min(total, from + band));
  }
}

/** Un texel tel que publié : matière et culture de `label`, distance au trait (`blue`), étiquette d'en face plus un. */
function contourWord(label, blue, facing) {
  const crop = label >= CROP_LABEL_BASE;
  const red = (crop ? FARMLAND_ID : label) * SURFACE_ID_STEP;
  const green = crop ? (label - CROP_LABEL_BASE) * CROP_ID_STEP : 0;
  return red | (green << 8) | (blue << 16) | (facing << 24);
}

/** Étiquette de chaque texel, écrit du même coup comme s'il était loin de tout trait : `writeContours` ne reprend que les autres. */
function labelTexels(data, words, labels, from, to) {
  let known = ~words[from] >>> 0;
  let label = 0;
  let far = 0;
  for (let p = from; p < to; p++) {
    const word = words[p];
    if (word !== known) {
      known = word;
      const id = RED_TO_ID[data[p * 4]];
      const crop = id === FARMLAND_ID ? GREEN_TO_CROP[data[p * 4 + 1]] : 0;
      label = crop > 0 ? CROP_LABEL_BASE + crop : id;
      far = contourWord(label, 255, 0);
    }
    labels[p] = label;
    words[p] = far;
  }
}

/** Écrit les texels à portée d'un trait. */
function writeContours(words, labels, distance, other, from, to) {
  for (let p = from; p < to; p++) {
    const facing = other[p];
    if (facing < 0) continue;
    words[p] = contourWord(labels[p], Math.round((distance[p] / CONTOUR_REACH_TEXELS) * 255), facing + 1);
  }
}

/**
 * L'emprise d'une chaussée en rase campagne est de l'herbe, jamais le champ
 * qui la borde : tout texel de culture dont le centre tombe à moins de
 * `demi-largeur + marge` de l'axe d'une chaussée devient de l'herbe, sans
 * culture. Les autres matières (bois, lande, revêtement, eau) gardent la leur.
 *
 * Passée sur la carte réparée, avant le tracé des limites : la bande a ainsi
 * son contour comme toute autre limite, et les cultures la lisent au même
 * texel que le sol.
 *
 * @param {Uint8ClampedArray} data Fenêtre relue, quatre canaux par texel.
 * @param {number} pixels Côté de la fenêtre.
 * @param {Float32Array|number[]} segments Cinq nombres par tronçon :
 *        `ax, az, bx, bz, portée` (demi-largeur + marge), en mètres locaux.
 * @param {{left:number, top:number, perMeter:number}} at Coin de la fenêtre
 *        (mètres locaux) et texels par mètre.
 * @returns {number} texels rendus à l'herbe.
 */
export function paintRoadVerges(data, pixels, segments, at) {
  const farmRed = FARMLAND_ID * SURFACE_ID_STEP;
  const grassId = surfaceId('grass');
  let turned = 0;
  forTexelsNearSegments(pixels, segments, at, 0, (i) => data[i] === farmRed, (i) => {
    data[i] = grassId * SURFACE_ID_STEP;
    data[i + 1] = 0;
    data[i + 2] = surfaceSignature(grassId);
    turned++;
  });
  return turned;
}

/**
 * Pose le lit des cours d'eau linéaires sur la carte réparée : tout texel dont
 * le centre tombe à moins de la demi-largeur de l'axe devient de l'eau, sans
 * culture.
 *
 * Le trait du canevas ne tient pas seul un lit de moins de deux texels : ses
 * texels sont tous des bords, et la réparation, qui ne recopie qu'un voisin
 * entièrement peint, le rend à ses berges. La portée ne descend pas sous un
 * demi-texel : en deçà, le lit tracé en diagonale se couperait d'un texel à
 * l'autre.
 *
 * @param {Uint8ClampedArray} data Fenêtre relue, quatre canaux par texel.
 * @param {number} pixels Côté de la fenêtre.
 * @param {Float32Array|number[]} segments Cinq nombres par tronçon :
 *        `ax, az, bx, bz, demi-largeur`, en mètres locaux.
 * @param {{left:number, top:number, perMeter:number}} at Coin de la fenêtre
 *        (mètres locaux) et texels par mètre.
 * @returns {number} texels rendus à l'eau.
 */
export function paintWaterwayBeds(data, pixels, segments, at) {
  const waterId = surfaceId('water');
  const waterRed = waterId * SURFACE_ID_STEP;
  let turned = 0;
  forTexelsNearSegments(pixels, segments, at, 0.5 / at.perMeter, (i) => data[i] !== waterRed, (i) => {
    data[i] = waterRed;
    data[i + 1] = 0;
    data[i + 2] = surfaceSignature(waterId);
    turned++;
  });
  return turned;
}

/**
 * Appelle `visit(indice)` pour chaque texel concerné dont le centre tombe à
 * moins de `max(portée du tronçon, minReach)` de son axe. `concerns(indice)`
 * passe avant la distance : une lecture écarte presque tous les texels. Tronçons : cinq nombres,
 * `ax, az, bx, bz, portée`, en mètres locaux.
 */
function forTexelsNearSegments(pixels, segments, { left, top, perMeter }, minReach, concerns, visit) {
  for (let k = 0; k + 4 < segments.length; k += 5) {
    const ax = segments[k], az = segments[k + 1], bx = segments[k + 2], bz = segments[k + 3];
    const reach = Math.max(segments[k + 4], minReach);
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz;
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - left) * perMeter));
    const x1 = Math.min(pixels - 1, Math.floor((Math.max(ax, bx) + reach - left) * perMeter));
    const y0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - top) * perMeter));
    const y1 = Math.min(pixels - 1, Math.floor((Math.max(az, bz) + reach - top) * perMeter));
    for (let ty = y0; ty <= y1; ty++) {
      const z = top + (ty + 0.5) / perMeter;
      for (let tx = x0; tx <= x1; tx++) {
        const i = (ty * pixels + tx) * 4;
        if (!concerns(i)) continue;
        const x = left + (tx + 0.5) / perMeter;
        const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
        if (Math.hypot(x - ax - t * dx, z - az - t * dz) > reach) continue;
        visit(i);
      }
    }
  }
}

/**
 * Toute la finition d'une fenêtre relue, sur place.
 *
 * @param {Uint8ClampedArray} data Fenêtre relue, quatre canaux par texel.
 * @param {number} size Côté de la fenêtre.
 * @param {{beds?:Float32Array|number[], roads?:Float32Array|number[], at?:Object|null}} lines
 *        Lits (`paintWaterwayBeds`) et chaussées (`paintRoadVerges`), dans le repère `at`.
 * @returns {{repaired:number, beds:?number, verged:?number}} texels touchés, `null` si la passe n'a pas eu lieu.
 */
export function* finishClassesSteps(data, size, { beds = null, roads = null, at = null }, scratch = new ScratchArrays()) {
  const done = { repaired: yield* repairSurfaceEdgesSteps(data, size, scratch), beds: null, verged: null };
  if (beds?.length) {
    done.beds = paintWaterwayBeds(data, size, beds, at);
    yield;
  }
  if (roads?.length) {
    done.verged = paintRoadVerges(data, size, roads, at);
    yield;
  }
  yield* drawSurfaceContoursSteps(data, size, scratch);
  return done;
}
