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

/** Voisins consultés pour réparer un texel de bord : les huit, une limite oblique ne laissant parfois que les diagonales. */
const REPAIR_OFFSETS = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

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
 * Deux passes, et c'est ce qui garantit le déterminisme : la première marque,
 * la seconde répare en ne lisant **que** des texels marqués peints, jamais un
 * texel déjà réparé. L'ordre de parcours ne change donc rien au résultat.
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

/** `repairSurfaceEdges` en étapes, par bandes de lignes ; la première passe reste entière. */
export function* repairSurfaceEdgesSteps(data, pixels = CLASS_PIXELS, scratch = new ScratchArrays()) {
  const total = pixels * pixels;
  const painted = scratch.take('repairPainted', Uint8Array, total);
  let suspects = 0;

  // Un texel est peint si son rouge tombe pile sur un identifiant, que son bleu
  // en porte la signature, et que son vert tombe pile sur une culture connue.
  const band = pixels * REPAIR_ROWS_PER_STEP;
  for (let from = 0; from < total; from += band) {
    if (from > 0) yield;
    const end = Math.min(total, from + band);
    for (let p = from, i = from * 4; p < end; p++, i += 4) {
      if (data[i + 2] === RED_TO_SIGNATURE[data[i]] && GREEN_IS_CROP[data[i + 1]] === 1) painted[p] = 1;
      else suspects++;
    }
  }
  if (suspects === 0) return 0;

  yield;
  let repaired = 0;
  for (let p = 0, next = band; p < total; p++) {
    if (p === next) { next += band; yield; }
    if (painted[p]) continue;
    const i = p * 4;
    const red = data[i];
    const green = data[i + 1];
    const x = p % pixels;
    const y = (p - x) / pixels;

    let bestScore = Infinity;
    let best = -1;
    for (let o = 0; o < REPAIR_OFFSETS.length; o++) {
      const nx = x + REPAIR_OFFSETS[o][0];
      const ny = y + REPAIR_OFFSETS[o][1];
      if (nx < 0 || ny < 0 || nx >= pixels || ny >= pixels) continue;
      const q = ny * pixels + nx;
      if (!painted[q]) continue;
      const j = q * 4;
      // Le rouge décide, le vert départage : deux parcelles de la même matière
      // et de cultures différentes ne diffèrent que par lui.
      const score = Math.abs(data[j] - red) * 1024 + Math.abs(data[j + 1] - green);
      if (score < bestScore) {
        bestScore = score;
        best = j;
      }
    }

    if (best >= 0) {
      data[i] = data[best];
      data[i + 1] = data[best + 1];
      data[i + 2] = data[best + 2];
    } else {
      // Aucun voisin peint : un trait plus étroit qu'un texel, entièrement fait
      // de bord. On arrondit, faute de mieux — c'est ce que faisait toute la
      // carte avant cette passe.
      const id = Math.min(SURFACE_KINDS.length, Math.round(data[i] / SURFACE_ID_STEP));
      const crop = Math.min(CROP_KINDS.length, Math.round(data[i + 1] / CROP_ID_STEP));
      data[i] = id * SURFACE_ID_STEP;
      data[i + 1] = crop * CROP_ID_STEP;
      data[i + 2] = surfaceSignature(id);
    }
    repaired++;
  }

  return repaired;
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
  const band = pixels * REPAIR_ROWS_PER_STEP;
  for (let from = 0; from < total; from += band) {
    if (from > 0) yield;
    const end = Math.min(total, from + band);
    for (let p = from, i = from * 4; p < end; p++, i += 4) {
      const id = RED_TO_ID[data[i]];
      const crop = id === FARMLAND_ID ? GREEN_TO_CROP[data[i + 1]] : 0;
      labels[p] = crop > 0 ? CROP_LABEL_BASE + crop : id;
    }
  }
  yield;
  const { distance, other } = yield* contourSurfaceSteps(labels, pixels, scratch);
  for (let from = 0; from < total; from += band) {
    yield;
    const end = Math.min(total, from + band);
    for (let p = from, i = from * 4; p < end; p++, i += 4) {
      const label = labels[p];
      const crop = label >= CROP_LABEL_BASE;
      const reach = distance[p];
      data[i] = (crop ? FARMLAND_ID : label) * SURFACE_ID_STEP;
      data[i + 1] = crop ? (label - CROP_LABEL_BASE) * CROP_ID_STEP : 0;
      data[i + 2] = reach === CONTOUR_REACH_TEXELS ? 255 : Math.round((reach / CONTOUR_REACH_TEXELS) * 255);
      data[i + 3] = other[p] + 1;
    }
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
  forTexelsNearSegments(pixels, segments, at, 0, (i) => {
    if (data[i] !== farmRed) return;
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
  forTexelsNearSegments(pixels, segments, at, 0.5 / at.perMeter, (i) => {
    if (data[i] === waterRed) return;
    data[i] = waterRed;
    data[i + 1] = 0;
    data[i + 2] = surfaceSignature(waterId);
    turned++;
  });
  return turned;
}

/**
 * Appelle `visit(indice)` pour chaque texel dont le centre tombe à moins de
 * `max(portée du tronçon, minReach)` de son axe. Tronçons : cinq nombres,
 * `ax, az, bx, bz, portée`, en mètres locaux.
 */
function forTexelsNearSegments(pixels, segments, { left, top, perMeter }, minReach, visit) {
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
        const x = left + (tx + 0.5) / perMeter;
        const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length2)) : 0;
        if (Math.hypot(x - ax - t * dx, z - az - t * dz) > reach) continue;
        visit((ty * pixels + tx) * 4);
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
