import { visitFeatures } from '../core/featureSteps.js';
/*
 * groundClassMap — l'occupation du sol, rasterisée pour toute la scène.
 * Source unique de ce dont le sol est fait : le shader de terrain
 * (`terrainMaterial`), la végétation (`vegetationLayer`) et l'herbe/le
 * mobilier lisent tous la même carte au même endroit, donc jamais de contradiction.
 *
 * ## Une carte, un identifiant par texel
 *
 *   R = identifiant de matière (`SURFACE_KINDS`)   0 = la donnée se tait
 *   G = identifiant de culture (`CROP_KINDS`)      0 = rien ne pousse
 *   B = distance au trait le plus proche            (une fois réparée)
 *   A = matière d'en face + 1, 0 = aucun trait       (une fois réparée)
 *
 * Il y en avait **deux**, et c'est la simplification de ce lot. Une carte
 * portait quatre poids interpolés linéairement (herbe, bois, culture, sol nu),
 * l'autre deux identifiants relus au plus proche (culture, couverture). Cette
 * frontière n'était pas une idée : une « matière » avait sa texture dessinée et
 * méritait donc un canal, une « couverture » n'avait qu'une teinte et
 * empruntait la texture d'une voisine. Depuis qu'il n'y a plus qu'un grain pour
 * tout le décor, la hiérarchie n'a plus d'objet — il n'y a qu'une liste de
 * matières, et on en ajoute une en ajoutant une ligne (trente et une tiennent
 * dans le canal).
 *
 * Ce que la fusion fait gagner, au-delà du nom :
 *
 * - **rien ne peut plus diverger.** Une case portait une matière dans une carte
 *   et une couverture sans rapport dans l'autre, et il fallait tenir les deux
 *   tracés d'accord à chaque passe ;
 * - **peindre une matière efface la culture** qui était dessous, gratuitement :
 *   c'est le même texel. La ripisylve y perd trois traits, dont un en
 *   `destination-out` dont c'était la seule raison d'être ;
 * - une texture au lieu de deux (9,4 Mo au lieu de 18,9), une rasterisation au
 *   lieu de deux, et quatre lectures par pixel au lieu de six.
 *
 * Un identifiant ne s'interpole pas — entre le sable et l'eau il n'y a rien.
 * La limite entre deux matières est donc redessinée en trait
 * (`drawSurfaceContoursSteps`, `surfaceContours.js`), et c'est la distance à ce
 * trait, signée par la matière, que le shader interpole. `shareOf`, côté CPU,
 * mélange les appartenances des quatre texels voisins.
 *
 * Le fond est **peint** et non effacé : un canevas transparent ferait porter
 * aux pixels de bord un alpha partiel, donc des canaux prémultipliés, donc un
 * identifiant divisé — relu comme une matière sans rapport tout le long des
 * lisières.
 *
 * ## Le bord d'un tracé ment, et on le lui reprend
 *
 * L'alpha plein ne suffit pas : **le canevas lisse le bord de ses tracés**, et
 * aucune API ne le débraye. Un texel de bord porte donc le mélange des deux
 * identifiants voisins, et un identifiant mélangé en désigne un **troisième** —
 * entre le bois et l'eau, c'est-à-dire tout le long de chaque cours d'eau,
 * quatre-vingt-dix pour cent de la rampe tombe sur une matière absente du lieu.
 * C'est ce qui semait du sable et du trottoir le long des ruisseaux, et qui les
 * faisait changer de place à chaque re-rasterisation.
 *
 * Deux pièces le défont, et elles ne servent qu'à ça :
 *
 * - le canal **bleu** porte une **signature** de la matière (`SURFACE_SIGNATURES`),
 *   choisie pour qu'aucun mélange ne puisse la contrefaire ;
 * - `repairSurfaceEdges`, passé sur la relecture, rend chaque texel non signé à
 *   la matière dont il est le plus proche — c'est-à-dire à celle qui couvre
 *   plus de la moitié de sa surface.
 *
 * La carte réparée et redessinée est la texture elle-même : le shader et la
 * végétation lisent le même tableau.
 *
 * L’eau est une matière du terrain commun : cette carte en décrit l’emprise,
 * `waterRelief` en corrige les altitudes. Aucun plan d’eau séparé n’est posé.
 *
 * ## Le sol de la ville
 *
 * Une matière n'est pas relevée : `pavement` est **déduite**. Entre la
 * chaussée et les façades, un centre-ville n'a ni herbe ni sol nu, il a du
 * trottoir — et le dire ici plutôt qu'en géométrie est ce qui permet au
 * revêtement d'aller jusqu'aux murs, d'épouser n'importe quelle forme de bâti
 * et de ne laisser aucun trou, sans qu'aucune couche n'ait à connaître le
 * contour des bâtiments.
 *
 * Elle est peinte par sa propre passe (`_paintPavement`), à un rang précis :
 *
 *     landuse (occupation) → PAVEMENT → vert urbain → landcover
 *
 * Ce rang **est** la règle des parcs. Le revêtement recouvre `settled` (un
 * quartier d'habitation n'est pas deux tiers d'herbe en centre-ville) et se
 * fait recouvrir par tout ce qui décrit du vert — cimetière, stade et terrain
 * de jeu par le troisième temps, parc, bois et prairie par `landcover`. Un parc
 * en ville reste donc un parc, avec son herbe et ses allées de terre, sans
 * aucune règle de plus. Le vert urbain est en outre retiré du revêtement en
 * **trous** au moment de le peindre, et pas seulement recouvert après.
 */

import { lngToTileX, latToTileY } from '../core/tileMath.js';
import { finishGeneration } from '../core/generationSteps.js';
import { REACH_MARGIN, REACH_MARGIN_M } from '../core/decorReach.js';
import {
  parcelCropLook,
  cropId,
  cropFromId,
  cropOf,
  CROP_KINDS,
  CROP_ID_STEP,
} from '../layers/furniturePlacement.js';
import { randomAt } from '../core/groundSeed.js';
import { URBAN_GREEN_LANDUSE } from '../layers/settlement.js';
import { BUILDING_SOURCE_LAYER } from '../layers/buildingLayer.js';
import { plantedSurfaceForMatrix, gapSurfaceForMatrix, gapSteepSurfaceForMatrix } from '../core/regionInterpretation.js';
import { steepGapPieces, SteepGapField, STEEP_GAP_STEP_M } from './steepGap.js';
import { defaultTheme } from '../themes/default.js';
import { macroNoiseField } from '../materials/proceduralTextures.js';
import {
  CLASS_SOURCE_LAYERS,
  WATER_SOURCE_LAYER,
  WATERWAY_SOURCE_LAYER,
  waterSurfaceFor,
  waterwayStyleFor,
  surfaceFor,
  classPolygons,
} from './surfaceClassification.js';
import { contourSurfaceSteps, CONTOUR_REACH_TEXELS } from './surfaceContours.js';
import { ScratchArrays } from '../core/scratchArrays.js';
import { roadStyleFor, roadLines, ROAD_RADIUS_M } from '../layers/roadNetwork.js';
import { filterTownRoads } from '../layers/townRoads.js';
import { CORRIDOR_MARGIN_M } from '../layers/roadCorridor.js';

/*
 * Ce que dit une entité de tuile reste lisible depuis ici : la carte du sol est
 * une seule adresse pour ses lecteurs, même si la lecture du vectoriel vit à
 * côté (`surfaceClassification.js`).
 */
export {
  CLASS_SOURCE_LAYERS,
  WATER_SOURCE_LAYER,
  WATERWAY_SOURCE_LAYER,
  BARE_WATERWAY_CLASSES,
  waterSurfaceFor,
  waterwayStyleFor,
  surfaceFor,
  classPolygons,
} from './surfaceClassification.js';

/**
 * Côté du carré couvert, en mètres. Il doit dépasser la portée du sol de
 * proximité (un kilomètre) **plus** la distance parcourue entre deux
 * rasterisations, sinon la matière s'arrêterait net avant la fin du fondu.
 */
export const CLASS_AREA_M = 4096;
/** Côté de la carte, en pixels. ~2,7 m par pixel : une lisière n'est pas un trait. */
export const CLASS_PIXELS = 1536;

/** Au-dessus, une matrice boisée ne plante plus : la limite de la forêt. */
export const PLANTED_CEILING_M = 2000;
/** Marge laissée autour d'un bâtiment hors emprise habitée : cour, jardin, accès. */
export const PLANTED_BUILDING_CLEARANCE_M = 15;
/** Pas de lecture de l'altitude pour la limite de la forêt. */
const PLANTED_CEILING_CELL_M = 16;


/**
 * Distance à laquelle `woodEdgeAt` va chercher le dehors, en mètres. Plus
 * large que le fondu de la carte (2,7 m par pixel, filtré) pour ne pas prendre
 * le flou d'un bord pour le bord lui-même ; plus étroite que la profondeur d'un
 * ourlet, faute de quoi tout un bosquet serait sa propre lisière.
 */
export const WOOD_EDGE_REACH_M = 14;

/** Voisins sondés par `woodEdgeAt` : les quatre directions cardinales suffisent à couper un bord, quelle que soit son orientation. */
const WOOD_EDGE_OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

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
 * Part d'herbe d'un lotissement, telle que la strate basse la voit (ordre de
 * grandeur du non-bâti et non-revêtu dans un lotissement français).
 *
 * Ce n'est plus un poids peint dans la carte — `settled` est une matière — mais
 * l'herbe a encore besoin de savoir qu'on y sème, et de combien.
 */
export const SETTLED_GRASS = 0.66;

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

/**
 * Rang de l'eau, à partir de 1. Le shader en a besoin nommément : l'eau n'est
 * pas une matière de plus, elle remplace tout ce qui la précède.
 */
export const WATER_ID = SURFACE_KINDS.indexOf('water') + 1;

/** Rang du revêtement urbain, à partir de 1. Seule matière qui ne soit pas relevée mais déduite. */
export const PAVEMENT_ID = SURFACE_KINDS.indexOf('pavement') + 1;

/**
 * Les matières sur lesquelles il pousse de l'herbe.
 *
 * Ce n'est pas un jugement d'aspect mais la seule distinction que la strate
 * basse ait besoin de faire : une lande et un maquis sont rases et clairsemés,
 * mais c'est bien de l'herbe qui y pousse, et leur ligne de `SURFACE_LOOK` dit
 * ensuite de quelle taille et de quelle teinte. Ce qui n'est pas là ne porte
 * rien : ni le minéral, ni la vasière, ni la glace, ni la dalle, ni l'eau.
 */
export const VEGETAL_SURFACES = new Set(['grass', 'heath', 'scrub', 'maquis', 'alpine', 'wetland', 'saltmarsh']);

/** Identifiant d'une matière, ou 0 si on ne la connaît pas. Fonction pure. */
export function surfaceId(kind) {
  const index = SURFACE_KINDS.indexOf(kind);
  return index < 0 ? 0 : index + 1;
}

/** Matière portée par une valeur du canal rouge, ou `null`. Fonction pure. */
export function surfaceFromId(red) {
  const index = Math.round(red / SURFACE_ID_STEP) - 1;
  return SURFACE_KINDS[index] || null;
}

/**
 * Remplissage d'un texel : la matière dans le rouge, la culture dans le vert.
 *
 * Un seul remplissage là où il en fallait deux, dans deux canevas. C'est ce qui
 * rend impossible la divergence d'avant — une case pouvait porter une matière
 * dans une carte et une couverture sans rapport dans l'autre — et ce qui fait
 * qu'une matière peinte **efface la culture** qui était dessous, gratuitement.
 *
 * Alpha toujours plein : le fond est peint, pas effacé (voir `rebuild`).
 *
 * Le bleu porte la **signature** de la matière (voir `SURFACE_SIGNATURES`), qui
 * ne décrit rien du décor : elle certifie que ce texel a été peint et non
 * fabriqué par le lissage du canevas. C'est elle que `repairSurfaceEdges` relit.
 *
 * @param {string|null} kind Matière.
 * @param {number} [crop] Identifiant de culture (`cropId`), 0 pour aucune.
 */
export function surfaceFill(kind, crop = 0) {
  const id = surfaceId(kind);
  return `rgba(${id * SURFACE_ID_STEP}, ${crop * CROP_ID_STEP}, ${surfaceSignature(id)}, 1)`;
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
 * Rend à l'herbe le champ compris entre une chaussée et sa haie de bas-côté
 * (les tronçons de `VergeStrips`), sur la carte déjà contournée.
 *
 * Pas de nouveau tracé : le bord de la bande est le dos de la haie, une droite
 * connue par tronçon. Les texels de part et d'autre reçoivent leur distance à
 * cette droite et la matière d'en face, comme le tracé l'aurait écrit. Aux
 * bouts d'une haie, la limite reste au texel.
 *
 * @param {Uint8ClampedArray} data Carte entière, quatre canaux par texel.
 * @param {number} pixels Côté de la carte.
 * @param {Array} strips `VergeStrips.strips`.
 * @param {{left:number, top:number, perMeter:number}} at Coin de la carte
 *        (mètres locaux) et texels par mètre.
 * @returns {number[]} indices des texels réécrits (un texel peut y figurer deux fois).
 */
export function paintVergeStrips(data, pixels, strips, { left, top, perMeter }) {
  const grassId = surfaceId('grass');
  const grassRed = grassId * SURFACE_ID_STEP;
  const reachM = CONTOUR_REACH_TEXELS / perMeter;
  const toBlue = (meters) => Math.round((Math.min(meters * perMeter, CONTOUR_REACH_TEXELS) / CONTOUR_REACH_TEXELS) * 255);
  const labelAt = (i) => {
    const id = Math.round(data[i] / SURFACE_ID_STEP);
    const crop = Math.round(data[i + 1] / CROP_ID_STEP);
    return id === FARMLAND_ID && crop > 0 ? CROP_LABEL_BASE + crop : id;
  };
  const isField = (label) => label === FARMLAND_ID || label >= CROP_LABEL_BASE;
  const touched = [];
  const inside = new Set();

  const visit = (s, margin, fn) => {
    const bx = s.ax + s.tx * s.length;
    const bz = s.az + s.tz * s.length;
    const ox = s.tz * s.side * (s.reach + margin);
    const oz = -s.tx * s.side * (s.reach + margin);
    const x0 = Math.max(0, Math.floor((Math.min(s.ax, bx, s.ax + ox, bx + ox) - left) * perMeter));
    const x1 = Math.min(pixels - 1, Math.floor((Math.max(s.ax, bx, s.ax + ox, bx + ox) - left) * perMeter));
    const y0 = Math.max(0, Math.floor((Math.min(s.az, bz, s.az + oz, bz + oz) - top) * perMeter));
    const y1 = Math.min(pixels - 1, Math.floor((Math.max(s.az, bz, s.az + oz, bz + oz) - top) * perMeter));
    for (let ty = y0; ty <= y1; ty++) {
      const pz = top + (ty + 0.5) / perMeter - s.az;
      for (let tx = x0; tx <= x1; tx++) {
        const px = left + (tx + 0.5) / perMeter - s.ax;
        const along = px * s.tx + pz * s.tz;
        if (along < 0 || along > s.length) continue;
        const lateral = (px * s.tz - pz * s.tx) * s.side;
        if (lateral < 0 || lateral > s.reach + margin) continue;
        fn((ty * pixels + tx) * 4, lateral - s.reach);
      }
    }
  };

  // Entre chaussée et haie : le champ devient herbe, l'herbe déjà là oublie
  // le trait qui la séparait de lui.
  for (const s of strips) {
    visit(s, 0, (i, beyond) => {
      const label = labelAt(i);
      const blue = toBlue(-beyond);
      if (isField(label)) {
        data[i] = grassRed;
        data[i + 1] = 0;
        data[i + 3] = label + 1;
      } else if (label !== grassId || !isField(data[i + 3] - 1)) {
        return;
      } else if (inside.has(i) && data[i + 2] <= blue) {
        return;
      }
      data[i + 2] = blue;
      inside.add(i);
      touched.push(i);
    });
  }
  // Derrière la haie : le champ voit le trait.
  for (const s of strips) {
    visit(s, reachM, (i, beyond) => {
      if (beyond <= 0 || !isField(labelAt(i))) return;
      const blue = toBlue(beyond);
      if (blue >= data[i + 2]) return;
      data[i + 2] = blue;
      data[i + 3] = grassId + 1;
      touched.push(i);
    });
  }
  return touched;
}

/**
 * Les tronçons de chaussée dont l'emprise est rendue à l'herbe : ceux que
 * `roadNetwork` dessine (mêmes classes, mêmes exclusions en ville), dans son
 * rayon autour de l'observateur. Écrits à plat, cinq nombres par tronçon
 * (voir `paintRoadVerges`), sans garder les lignes.
 */
export function* collectVergeSegmentsSteps(rawSource, tiles, frame, profiles, { urban = null, roadUrban = null, here, radius, marginM = CORRIDOR_MARGIN_M }) {
  const source = filterTownRoads(rawSource, { urban: roadUrban, profiles, frame, tunnelUrban: urban });
  const { origin, scale, zoom } = frame;
  let out = new Float32Array(4096);
  let n = 0;
  const reachOf = (x, z) => Math.hypot(x - here.x, z - here.z) <= radius;
  yield* visitFeatures(source, 'transportation', tiles, (geometry, properties) => {
    const style = roadStyleFor(properties, profiles);
    if (!style) return;
    const reach = style.halfWidth + marginM;
    for (const line of roadLines(geometry)) {
      if (!Array.isArray(line) || line.length < 2) continue;
      let px = NaN;
      let pz = NaN;
      for (const [lng, lat] of line) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const x = (lngToTileX(lng, zoom) - origin.x) * scale;
        const z = (latToTileY(lat, zoom) - origin.y) * scale;
        if (Number.isFinite(px) && (reachOf(px, pz) || reachOf(x, z))) {
          if (n + 5 > out.length) {
            const grown = new Float32Array(out.length * 2);
            grown.set(out);
            out = grown;
          }
          out[n++] = px; out[n++] = pz; out[n++] = x; out[n++] = z; out[n++] = reach;
        }
        px = x;
        pz = z;
      }
    }
  }, (properties) => !!roadStyleFor(properties, profiles));
  return out.subarray(0, n);
}

/**
 * Texel d'un fond muet, tel que réparation et contour le rendent : ce que
 * porte la carte hors de la fenêtre relue. Rendu par les mêmes passes sur un
 * carré minuscule, jamais recopié à la main.
 */
function silentTexel() {
  const side = 4;
  const data = new Uint8ClampedArray(side * side * 4);
  const fill = [0, 0, surfaceSignature(0), 255];
  for (let p = 0; p < side * side; p++) data.set(fill, p * 4);
  finishGeneration(repairSurfaceEdgesSteps(data, side));
  finishGeneration(drawSurfaceContoursSteps(data, side));
  return data.slice(0, 4);
}

/** Le fond muet, en un mot de quatre octets (`embedWindow`). */
const SILENT_TEXEL = new Uint32Array(silentTexel().buffer)[0];

/**
 * La carte entière : la fenêtre relue à sa place, le fond muet autour, écrite
 * dans `data` (la carte publiée, gardée d'une relecture à l'autre).
 */
function embedWindow(window, x, y, size, data = new Uint8ClampedArray(CLASS_PIXELS * CLASS_PIXELS * 4)) {
  new Uint32Array(data.buffer).fill(SILENT_TEXEL);
  for (let row = 0; row < size; row++) {
    data.set(window.subarray(row * size * 4, (row + 1) * size * 4), ((y + row) * CLASS_PIXELS + x) * 4);
  }
  return data;
}

function createCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

export class GroundClassMap {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} [options.theme] Fournit `theme.water.waterways` (largeur
   *        des cours d'eau) et `theme.water.riparianBufferM` (largeur de la
   *        ripisylve) — voir `rebuild`.
   * @param {number} [options.reach] Portée du décor, en mètres : seule une
   *        fenêtre de la carte autour d'elle est relue et contournée, le reste
   *        garde la matière muette. Le pas du texel ne change pas.
   */
  constructor({ THREE, theme = defaultTheme, reach = Infinity }) {
    this.THREE = THREE;
    this.theme = theme;
    this.setReach(reach);
    /** Carré relu, en texels `{ x, y, size }` : toute la carte sans portée. */
    this._window = { x: 0, y: 0, size: CLASS_PIXELS };
    /**
     * Dossier de région du lieu, ou `null`. La carte des cultures la tire par
     * `parcelCropLook`, donc le pays doit arriver ici — pas dans `cropLayer`,
     * qui ne fait que relire.
     */
    this.region = null;
    // Une seule carte, un seul repère, un seul filtrage : matière et culture
    // sont deux canaux du même texel, tous deux relus au plus proche.
    this.canvas = createCanvas(CLASS_PIXELS, CLASS_PIXELS);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    // Une texture de données, pas le canevas : le bleu et l'alpha y portent la
    // distance au trait et la matière d'en face (`drawSurfaceContoursSteps`),
    // qu'un canevas prémultiplierait.
    this.texture = new THREE.DataTexture(
      new Uint8Array(CLASS_PIXELS * CLASS_PIXELS * 4),
      CLASS_PIXELS,
      CLASS_PIXELS,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.texture.colorSpace = THREE.NoColorSpace; // les canaux portent des identifiants, pas une couleur
    // Sans ce réglage, three retourne l'image et la carte serait en miroir nord-sud.
    this.texture.flipY = false;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    // Au plus proche : interpoler un identifiant inventerait une matière entre
    // deux, et entre le sable et l'eau il n'y a rien.
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;

    /** Coin nord-ouest du carré couvert, en mètres locaux. */
    this.origin = new THREE.Vector2(0, 0);
    this.size = CLASS_AREA_M;
    this.count = 0;
    /** Texels de bord rendus à leur matière à la dernière rasterisation (voir `repairSurfaceEdges`). */
    this.repaired = 0;
    /** Texels de culture rendus à l'herbe dans l'emprise des chaussées (voir `paintRoadVerges`). */
    this.verged = 0;
    /** Texels rendus à l'eau par le lit des cours d'eau linéaires (voir `paintWaterwayBeds`). */
    this.beds = 0;
    /** Numéro de rasterisation, incrémenté à chaque repeinte (sert à qui garde ce qu'il a lu ici, ex. la végétation). */
    this.revision = 0;

    /** Texels réécrits jusqu'aux haies de bas-côté à la dernière passe (voir `paintVerges`). */
    this.hedgeVerged = 0;
    /** Vrai entre une relecture et la passe des haies qui la suit. */
    this._vergesPending = false;
    /** Faux tant que la dernière relecture n'est pas partie au GPU. */
    this._uploaded = false;
    this.texture.onUpdate = () => { this._uploaded = true; };

    /** Copie CPU, relue par la végétation. `null` tant que rien n'a été peint. */
    this._data = null;

    this._anchor = null;
    this._frame = null;
    /** Règle du versant raide de la dernière relecture (`steepGap.js`), ou `null`. */
    this._steepGap = null;
    /** Tableaux de travail de la relecture (réparation, contours, carte publiée). */
    this._scratch = new ScratchArrays();
    this.disposed = false;
  }

  /**
   * Pose la région du lieu. Le compositeur repeint la carte quand elle change :
   * ce qui a été semé sous un autre assolement n'est plus valable.
   */
  setRegion(region) {
    this.region = region || null;
  }

  /** Index du texel qui contient un point, ou -1 hors carte. */
  _texelAt(x, z) {
    const px = Math.floor(((x - this.origin.x) / this.size) * CLASS_PIXELS);
    const pz = Math.floor(((z - this.origin.y) / this.size) * CLASS_PIXELS);
    if (px < 0 || pz < 0 || px >= CLASS_PIXELS || pz >= CLASS_PIXELS) return -1;
    return (pz * CLASS_PIXELS + px) * 4;
  }

  /** Vrai si la carte couvre ce point. Distinct de « rien n'y pousse ». */
  hasDataAt(x, z) {
    return this._data !== null && this._texelAt(x, z) >= 0;
  }

  /**
   * Matière du sol en un point, ou `null` si la donnée se tait — la seule
   * réponse à « de quelle sorte est ce sol ». Le shader, l'herbe, la
   * végétation et les chaussées la lisent tous ici, donc jamais de contradiction.
   *
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @returns {string|null} Un nom de `SURFACE_KINDS`.
   */
  surfaceAt(x, z) {
    const data = this._data;
    if (!data) return null;
    const i = this._texelAt(x, z);
    if (i < 0) return null;
    return surfaceFromId(data[i]);
  }

  /**
   * Ce qui couvre le sol en un point : la matière de la carte, ou, là où elle
   * se tait, celle que le pays y met — la même que peint le shader. `null`
   * hors carte.
   */
  coverAt(x, z) {
    const surface = this.surfaceAt(x, z);
    if (surface || !this.hasDataAt(x, z)) return surface;
    return gapSurfaceForMatrix(this.region?.matrix) ?? this.theme.terrain.unclassified;
  }

  /**
   * Part d'une matière autour d'un point, de 0 à 1 — l'appartenance des quatre
   * texels voisins, pondérée bilinéairement.
   *
   * C'est le pendant CPU de ce que fait le shader, et il faut bien qu'il
   * existe : un identifiant ne s'interpole pas, mais l'appartenance à une
   * matière, si. Sans lui, une lisière de bois répondrait « bois » ou
   * « pas bois » au texel de 2,7 m, et les semis s'aligneraient sur ce damier.
   *
   * @param {string} kind Matière cherchée.
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @returns {number} de 0 à 1, ou 0 hors carte.
   */
  shareOf(kind, x, z) {
    const data = this._data;
    if (!data) return 0;
    const wanted = surfaceId(kind) * SURFACE_ID_STEP;
    if (!wanted) return 0;

    const gx = ((x - this.origin.x) / this.size) * CLASS_PIXELS - 0.5;
    const gz = ((z - this.origin.y) / this.size) * CLASS_PIXELS - 0.5;
    const x0 = Math.floor(gx);
    const z0 = Math.floor(gz);
    const fx = gx - x0;
    const fz = gz - z0;

    let share = 0;
    for (let dz = 0; dz <= 1; dz++) {
      const pz = z0 + dz;
      if (pz < 0 || pz >= CLASS_PIXELS) continue;
      const weightZ = dz === 0 ? 1 - fz : fz;
      for (let dx = 0; dx <= 1; dx++) {
        const px = x0 + dx;
        if (px < 0 || px >= CLASS_PIXELS) continue;
        const red = data[(pz * CLASS_PIXELS + px) * 4];
        if (Math.abs(red - wanted) > SURFACE_ID_STEP / 2) continue;
        share += (dx === 0 ? 1 - fx : fx) * weightZ;
      }
    }
    return share;
  }

  /**
   * Parts des quatre matières que l'herbe et le mobilier savent lire, ou `null`
   * si la donnée se tait.
   *
   * Ces quatre-là n'ont plus rien de fondamental — ce sont quatre matières
   * parmi d'autres — mais elles restent les seules que la strate basse
   * distingue : l'herbe pousse, la litière pousse à moitié, le champ selon la
   * saison, le minéral pas. La forme est conservée pour ses lecteurs
   * (`woodEdgeAt`).
   *
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @returns {{grass:number, wood:number, farmland:number, bare:number}|null}
   */
  sampleAt(x, z) {
    if (!this._data) return null;
    if (this._texelAt(x, z) < 0) return null;

    // Le lotissement compte pour ce qu'il est : deux tiers d'herbe, un tiers de
    // minéral. C'était un poids peint dans un canal ; c'est maintenant une
    // matière, et la part se lit ici plutôt que dans la carte.
    let grass = this.shareOf('settled', x, z) * SETTLED_GRASS;
    for (const kind of VEGETAL_SURFACES) grass += this.shareOf(kind, x, z);
    const wood = this.shareOf('wood', x, z);
    const farmland = this.shareOf('farmland', x, z);
    // L'eau n'est pas du sol nu : sans elle, la mer compterait pour un éboulis.
    const water = this.shareOf('water', x, z);
    return { grass, wood, farmland, water, bare: Math.max(0, 1 - grass - wood - farmland - water) };
  }

  /** Part de bois en un point, de 0 à 1. */
  woodAt(x, z) {
    return this.shareOf('wood', x, z);
  }

  /** Vrai si le sol est de l'eau en ce point (faux hors carte). */
  onWater(x, z) {
    return this.surfaceAt(x, z) === 'water';
  }

  /**
   * Part de lisière en un point : combien ce bois-ci donne sur autre chose.
   * Zéro en plein bois comme en plein champ, maximal sur le bord.
   *
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @param {number} [reach] Distance à laquelle on va chercher le dehors.
   */
  woodEdgeAt(x, z, reach = WOOD_EDGE_REACH_M) {
    const here = this.woodAt(x, z);
    if (here <= 0) return 0;
    let outside = 0;
    for (const [dx, dz] of WOOD_EDGE_OFFSETS) {
      const nx = x + dx * reach;
      const nz = z + dz * reach;
      // Un voisin dont la carte ne dit rien n'est pas un dehors : sans ce
      // test, tout le pourtour du carré couvert serait une lisière, et le
      // sous-bois s'y ourlerait d'arbres qui n'ont rien à border.
      if (!this.hasDataAt(nx, nz)) continue;
      outside = Math.max(outside, here - this.woodAt(nx, nz));
    }
    return Math.max(0, Math.min(1, outside));
  }

  /**
   * Culture portée par un point, ou `null` (hors carte, hors champ, ou culture
   * qu'on ne sait pas nommer). Second axe, indépendant de la matière : un champ
   * de blé est du `farmland` **et** du blé.
   *
   * @param {number} x Mètres locaux.
   * @param {number} z
   * @returns {string|null}
   */
  cropAt(x, z) {
    return cropOf(this.cropLookAt(x, z));
  }

  /**
   * Ce qui se voit d'une culture en un point : la culture, ou son état de
   * saison (`CROP_STAGE_OF`). C'est la lecture des tiges et du sol, pas celle
   * de qui raisonne en culture.
   * @returns {string|null}
   */
  cropLookAt(x, z) {
    const data = this._data;
    if (!data) return null;
    const i = this._texelAt(x, z);
    if (i < 0) return null;
    return cropFromId(data[i + 1]);
  }

  /** Vrai dès qu'une carte a été relue : la culture vit dans la même. */
  get cropReady() {
    return this._data !== null;
  }

  /** Vrai dès qu'une rasterisation a été relue : avant, personne ne sait rien. */
  get ready() {
    return this._data !== null;
  }

  /**
   * Part d'un rectangle, en mètres locaux, sur laquelle la carte a quelque
   * chose à dire : de 0 (rien, hors carte) à 1 (tout). Une tuile de coin
   * déborde régulièrement du carré couvert (qui suit l'observateur par sauts
   * de 400 m) ; sans cette mesure, une forêt tombant juste après le bord au
   * moment de sa plantation ne poussait jamais.
   */
  coverageOf(minX, minZ, maxX, maxZ, frame = null) {
    if (!this.ready) return 0;
    if (frame && this._frame !== frame) return 0;
    const area = (maxX - minX) * (maxZ - minZ);
    if (!(area > 0)) return 0;
    const overlapX = Math.min(maxX, this.origin.x + this.size) - Math.max(minX, this.origin.x);
    const overlapZ = Math.min(maxZ, this.origin.y + this.size) - Math.max(minZ, this.origin.y);
    if (overlapX <= 0 || overlapZ <= 0) return 0;
    return Math.min(1, (overlapX * overlapZ) / area);
  }

  /**
   * Le sol revêtu de la ville : entre la chaussée et les façades, un
   * centre-ville n'a pas de sol nu ni d'herbe, il a du trottoir.
   *
   * Trois termes, ceux du masque urbain (voir `settlement.UrbanMask`) : le
   * **disque** d'agglomération borne la portée et sert de découpe ; les
   * emprises **bâties** donnent la forme ; le **vert urbain** n'est pas
   * effacé — effacer creuserait aussi l'occupation du sol déjà peinte dessous.
   * Sous une emprise unique il reste en trous d'un remplissage pair-impair ;
   * sous plusieurs il est revêtu avec elles, et c'est son propre tracé, rejoué
   * juste après, qui lui rend sa matière.
   *
   * Une emprise à la fois, et non toutes en un tracé : deux emprises bâties
   * qui se recouvrent (un quartier dans une commune) s'annuleraient en
   * pair-impair, et la ville aurait un trou là où elle est le plus dense. Le
   * vert, lui, se remplit une seule fois : rejoué dans chaque emprise, tout le
   * vert de la ville serait rastérisé autant de fois qu'elle a de quartiers.
   *
   * Le revêtement s'écrit dans les deux cartes : sol nu dans celle des
   * matières (ni herbe ni semis n'y poussent, gratuitement), couverture
   * `pavement` dans celle des cultures, d'où le shader tire sa couleur.
   *
   * @returns {number} emprises revêtues.
   */
  _paintPavement(urban, originX, originZ, perMeter) {
    if (!urban?.any || !urban.builtUp?.length) return 0;
    const { ctx } = this;

    const ringPath = (ring, into = new Path2D()) => {
      for (let i = 0; i < ring.length; i++) {
        const px = (ring[i].x - originX) * perMeter;
        const pz = (ring[i].z - originZ) * perMeter;
        if (i === 0) into.moveTo(px, pz);
        else into.lineTo(px, pz);
      }
      into.closePath();
      return into;
    };

    // La découpe : les disques d'agglomération. Ce sont eux, et rien d'autre,
    // qui font qu'un village bâti ne se retrouve pas pavé jusqu'aux jardins.
    const discs = new Path2D();
    for (const disc of urban.discs) {
      discs.arc(
        (disc.x - originX) * perMeter,
        (disc.z - originZ) * perMeter,
        disc.radius * perMeter,
        0,
        Math.PI * 2
      );
      discs.closePath();
    }

    // Les trous, construits une fois : ils sont les mêmes pour chaque emprise.
    const greens = new Path2D();
    for (const ring of urban.greens || []) {
      if (Array.isArray(ring) && ring.length >= 3) ringPath(ring, greens);
    }

    ctx.save();
    ctx.clip(discs);
    // Un seul remplissage : le revêtement était une matière dans une carte et
    // une couverture dans l'autre, et il fallait que les deux restent d'accord.
    ctx.fillStyle = surfaceFill('pavement');
    let painted = 0;

    const rings = urban.builtUp.filter((ring) => Array.isArray(ring) && ring.length >= 3);
    if (rings.length === 1) {
      const path = ringPath(rings[0]);
      path.addPath(greens);
      ctx.fill(path, 'evenodd');
    } else {
      for (const ring of rings) ctx.fill(ringPath(ring), 'evenodd');
      ctx.fill(greens, 'evenodd');
    }
    painted += rings.length;

    ctx.restore();
    return painted;
  }

  /**
   * Le fond d'une matrice plantée (un pays de bois) : sa matière partout, puis
   * rendue au trou là où elle n'a rien à faire — au-dessus de
   * `PLANTED_CEILING_M`, dans les emprises habitées et autour de chaque
   * bâtiment. Peinte avant tout le vectoriel, qui garde le dernier mot.
   */
  *_plantMatrixSteps(surface, source, tiles, frame, originX, originZ, perMeter, { builtUp, elevationAt }) {
    const { ctx } = this;
    const { origin, scale, zoom } = frame;
    ctx.fillStyle = surfaceFill(surface);
    ctx.fillRect(0, 0, CLASS_PIXELS, CLASS_PIXELS);
    ctx.fillStyle = surfaceFill(null);

    if (elevationAt) {
      const cellPx = PLANTED_CEILING_CELL_M * perMeter;
      const { x, y, size } = this._window;
      // Mailles calées sur le monde, en mètres depuis le coin de la carte.
      const from = (texel, start) => Math.floor((start + texel / perMeter) / PLANTED_CEILING_CELL_M) * PLANTED_CEILING_CELL_M - start;
      const to = (texel) => Math.min(CLASS_AREA_M, (texel + size) / perMeter);
      for (let cz = from(y, origin.y * scale + originZ); cz < to(y); cz += PLANTED_CEILING_CELL_M) {
        yield;
        for (let cx = from(x, origin.x * scale + originX); cx < to(x); cx += PLANTED_CEILING_CELL_M) {
          const h = elevationAt(originX + cx + PLANTED_CEILING_CELL_M / 2, originZ + cz + PLANTED_CEILING_CELL_M / 2);
          if (Number.isFinite(h) && h >= PLANTED_CEILING_M) ctx.fillRect(cx * perMeter, cz * perMeter, cellPx, cellPx);
        }
      }
      yield;
    }

    for (const ring of builtUp || []) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      const path = new Path2D();
      ring.forEach((p, i) => path[i ? 'lineTo' : 'moveTo']((p.x - originX) * perMeter, (p.z - originZ) * perMeter));
      path.closePath();
      ctx.fill(path);
    }
    yield;

    ctx.save();
    ctx.strokeStyle = surfaceFill(null);
    ctx.lineJoin = 'round';
    ctx.lineWidth = PLANTED_BUILDING_CLEARANCE_M * 2 * perMeter;
    for (const tile of tiles) {
      yield* visitFeatures(source, BUILDING_SOURCE_LAYER, [tile], (geometry) => {
        for (const rings of classPolygons(geometry)) {
          const ring = rings?.[0];
          if (!Array.isArray(ring) || ring.length < 3) continue;
          const path = new Path2D();
          ring.forEach(([lng, lat], i) => {
            const px = ((lngToTileX(lng, zoom) - origin.x) * scale - originX) * perMeter;
            const pz = ((latToTileY(lat, zoom) - origin.y) * scale - originZ) * perMeter;
            path[i ? 'lineTo' : 'moveTo'](px, pz);
          });
          path.closePath();
          ctx.fill(path);
          ctx.stroke(path);
        }
      });
      yield;
    }
    ctx.restore();
  }

  /** Les versants raides du trou, dans la fenêtre relue (`steepGap.js`). */
  *_paintSteepGapSteps(surface, originX, originZ, perMeter) {
    const { ctx } = this;
    const { frame, elevationAt, range } = this._steepGap;
    const { x, y, size } = this._window;
    const count = Math.ceil(size / perMeter / STEEP_GAP_STEP_M);
    const px = (v, o) => (v - o) * perMeter;
    ctx.fillStyle = surfaceFill(surface);
    const field = new SteepGapField(originX + x / perMeter, originZ + y / perMeter, count, count);
    this._steepGap.field = field;
    yield* steepGapPieces(frame, elevationAt, range, field, {
      fillRect: (cx, cz, w, h) => ctx.fillRect(px(cx, originX), px(cz, originZ), w * perMeter, h * perMeter),
      fillPolygon: (points) => {
        ctx.beginPath();
        for (let k = 0; k < points.length; k += 2) ctx[k ? 'lineTo' : 'moveTo'](px(points[k], originX), px(points[k + 1], originZ));
        ctx.closePath();
        ctx.fill();
      },
    });
  }

  /**
   * Vrai là où le trou a pris la matière de pente de la matrice — que la carte
   * l'y ait laissée ou que le vectoriel l'ait recouverte : on demande d'abord
   * `coverAt`. Relu dans le champ peint, pas recalculé.
   */
  steepGapAt(x, z) {
    return (this._steepGap?.field?.marginAt(x, z) ?? -1) > 0;
  }

  /** Matière de pente du trou à la dernière relecture, ou `null`. */
  get steepGapSurface() {
    return this._steepGap?.surface ?? null;
  }

  /**
   * Re-rasterise la carte autour d'un point.
   * @param {Object} source Instance `VectorTileSource`.
   * @param {Array} tiles   Tuiles à parcourir.
   * @param {{x:number,z:number}} here Position locale de l'observateur.
   * @param {Object} frame  Repère local de la bulle.
   * @param {Object} [options]
   * @param {Object|null} [options.urban] `UrbanMask` : le sol revêtu de la
   *        ville. Absent, aucune passe de revêtement — c'est le comportement de
   *        campagne, et celui d'avant ce lot.
   * @param {Object|null} [options.roadUrban] `UrbanMask` de la voirie (villages
   *        compris) : où les chemins ne comptent pas dans l'emprise routière.
   * @param {Array} [options.roadTiles] Tuiles des chaussées dessinées.
   * @param {number} [options.roadRadius] Rayon des chaussées dessinées
   *        (`roadNetwork`) : l'emprise rendue à l'herbe n'en sort pas.
   * @returns {boolean} vrai si des surfaces ont été peintes.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  /**
   * `rebuild` en étapes : une par tuile et par couche source. Carte relue,
   * origine et texture ne changent qu'à la dernière.
   */
  *rebuildSteps(source, tiles, here, frame, { urban = null, roadUrban = null, builtUp = null, elevationAt = null, demElevationAt = null, roadTiles = null, roadRadius = ROAD_RADIUS_M } = {}) {
    if (this.disposed || !source || !frame) return false;

    const { ctx } = this;
    const half = CLASS_AREA_M / 2;
    const perMeter = CLASS_PIXELS / CLASS_AREA_M;
    const { origin, scale, zoom } = frame;
    // Origine calée sur un texel entier du monde, pas de la scène : deux cartes
    // peignent les mêmes texels là où elles se recouvrent, d'où qu'on soit parti.
    const originX = snapToGround(here.x - half, origin.x * scale, 1 / perMeter);
    const originZ = snapToGround(here.z - half, origin.y * scale, 1 / perMeter);
    this._window = this._windowAround((here.x - originX) * perMeter, (here.z - originZ) * perMeter, perMeter);

    // Le fond est **peint**, pas effacé : identifiant zéro, alpha plein. Un
    // canevas transparent ferait porter aux pixels de bord d'un tracé un alpha
    // partiel, donc des canaux prémultipliés, donc un identifiant divisé —
    // relu comme une matière sans rapport tout le long des lisières.
    ctx.fillStyle = surfaceFill(null);
    ctx.fillRect(0, 0, CLASS_PIXELS, CLASS_PIXELS);

    let painted = 0;

    const planted = plantedSurfaceForMatrix(this.region?.matrix);
    if (planted) {
      yield* this._plantMatrixSteps(planted, source, tiles, frame, originX, originZ, perMeter, { builtUp, elevationAt });
      painted++;
    }

    // Le versant que personne ne laboure : sa matière, sous tout le vectoriel.
    const steep = gapSteepSurfaceForMatrix(this.region?.matrix);
    const steepRange = this.theme.terrain.gapSteep?.grade;
    this._steepGap = steep && steepRange && demElevationAt ? { surface: steep, frame, elevationAt: demElevationAt, range: steepRange } : null;
    if (this._steepGap) {
      yield* this._paintSteepGapSteps(steep, originX, originZ, perMeter);
      painted++;
    }

    // L'ordre compte, et il compte maintenant à trois temps :
    //
    //   occupation du sol → revêtement urbain → vert urbain → landcover
    //
    // Le revêtement de ville recouvre `settled` (un quartier d'habitation
    // n'est pas deux tiers d'herbe en centre-ville), et le vert urbain
    // — cimetière, stade, terrain de jeu — le recouvre à son tour. Sans ce
    // troisième temps, un cimetière peint avant le revêtement dans l'ordre des
    // entités de la tuile disparaîtrait sous le bitume, et l'ordre des entités
    // dans une tuile n'est pas quelque chose dont on décide.
    //
    // Le vert urbain n'est donc pas relu : son tracé est **différé**, mis de
    // côté au passage et rejoué après le revêtement. Une seule traversée de
    // `landuse`, comme avant.
    const deferred = [];

    yield;
    for (const sourceLayer of CLASS_SOURCE_LAYERS) {
      yield* visitFeatures(source, sourceLayer, tiles, (geometry, properties) => {
        const kind = surfaceFor(sourceLayer, properties);
        if (!kind) return;
        const green = sourceLayer === 'landuse' && URBAN_GREEN_LANDUSE.has(properties.class);

        for (const rings of classPolygons(geometry)) {
          if (!Array.isArray(rings) || rings.length === 0) continue;

          // Tracé construit une fois, rempli deux fois (matière + culture).
          const path = new Path2D();
          let sumX = 0;
          let sumZ = 0;
          let counted = 0;

          for (const ring of rings) {
            if (!Array.isArray(ring) || ring.length < 3) continue;
            for (let i = 0; i < ring.length; i++) {
              const [lng, lat] = ring[i];
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
              const localX = (lngToTileX(lng, zoom) - origin.x) * scale;
              const localZ = (latToTileY(lat, zoom) - origin.y) * scale;
              if (i === 0) path.moveTo((localX - originX) * perMeter, (localZ - originZ) * perMeter);
              else path.lineTo((localX - originX) * perMeter, (localZ - originZ) * perMeter);
              // Centre = graine de la culture ; seul l'anneau extérieur compte.
              if (ring === rings[0]) {
                sumX += localX;
                sumZ += localZ;
                counted++;
              }
            }
            path.closePath();
          }

          // La culture, tirée ici et nulle part ailleurs, ancrée au sol
          // (centre de la parcelle) pour que la bulle qui repasse la retrouve.
          const crop =
            kind === 'farmland' && counted > 0
              ? cropId(
                  parcelCropLook(
                    frame,
                    properties,
                    { x: sumX / counted, z: sumZ / counted },
                    this.region?.farming,
                    this.theme.cropStages
                  )
                )
              : 0;

          if (green) {
            // Rejoué après le revêtement : voir plus haut.
            deferred.push({ path, fill: surfaceFill(kind, crop) });
            painted++;
            continue;
          }

          // Un seul remplissage pour la matière **et** sa culture : c'était
          // deux tracés dans deux canevas, qui pouvaient diverger.
          ctx.fillStyle = surfaceFill(kind, crop);
          ctx.fill(path, 'evenodd'); // anneaux intérieurs = trous
          painted++;
        }
      }, (properties) => !!surfaceFor(sourceLayer, properties));
      yield;

      // Le revêtement de ville et le vert qu'il ne recouvre pas, entre les
      // deux couches source : `landuse` vient de poser l'occupation, et
      // `landcover` posera par-dessus la matière réelle — un parc, un bois,
      // une prairie —, ce qui est exactement le rang qu'on veut leur laisser.
      if (sourceLayer === 'landuse') {
        painted += this._paintPavement(urban, originX, originZ, perMeter);
        for (const piece of deferred) {
          ctx.fillStyle = piece.fill;
          ctx.fill(piece.path, 'evenodd');
        }
      }
    }

    // Les cours d'eau linéaires (`waterway`, pas un polygone) : le lit, et
    // l'ourlet de bois qui le borde — la ripisylve, plantée par
    // `vegetationLayer` avec les mêmes silhouettes qu'une vraie forêt. Après
    // les polygones : le lit d'un ruisseau qui traverse un champ de blé doit y
    // remplacer la culture.
    //
    // Le lit se peint que la ripisylve existe ou non. Il dépendait de
    // `riparianBufferM` — un thème qui ne voulait pas d'ourlet perdait du même
    // coup tous ses ruisseaux — et le fossé, qui n'a pas d'ourlet, sortait
    // avant d'avoir eu son lit : sa largeur de thème ne servait à rien.
    //
    // Le trait ne suffit pas au lit d'un cours d'eau plus étroit que deux
    // texels : aucun texel n'y est entièrement couvert, et la réparation le
    // rend tout entier à ses berges. Ses tronçons sont donc gardés (`beds`)
    // pour être reposés au centre des texels sur la carte réparée
    // (`paintWaterwayBeds`).
    const beds = [];
    {
      const waterways = this.theme.water.waterways;
      const bufferM = this.theme.water.riparianBufferM ?? 0;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (const tile of tiles) {
        yield* visitFeatures(source, WATERWAY_SOURCE_LAYER, [tile], (geometry, properties) => {
          const style = waterwayStyleFor(properties, waterways);
          if (!style) return;
          const width = style.halfWidth * 2;
          // Qui est bordé d'arbres et qui ne l'est pas se décide dans
          // `waterwayStyleFor` — voir `BARE_WATERWAY_CLASSES`.
          const riparianM = style.riparian ? bufferM : 0;

          const lines =
            geometry.type === 'LineString'
              ? [geometry.coordinates]
              : geometry.type === 'MultiLineString'
                ? geometry.coordinates
                : [];
          const lineWidthPx = (width + riparianM * 2) * perMeter;

          for (const line of lines) {
            if (!Array.isArray(line) || line.length < 2) continue;
            const path = new Path2D();
            let started = false;
            let lastX = 0;
            let lastZ = 0;
            for (const [lng, lat] of line) {
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
              const localX = (lngToTileX(lng, zoom) - origin.x) * scale;
              const localZ = (latToTileY(lat, zoom) - origin.y) * scale;
              const px = (localX - originX) * perMeter;
              const pz = (localZ - originZ) * perMeter;
              if (!started) {
                path.moveTo(px, pz);
                started = true;
              } else {
                path.lineTo(px, pz);
                if (style.riparian) beds.push(lastX, lastZ, localX, localZ, style.halfWidth);
              }
              lastX = localX;
              lastZ = localZ;
            }
            if (!started) continue;

            // L'ourlet, puis le lit par-dessus : le trait est centré sur
            // l'axe, et sans reprise un large cours d'eau se retrouverait
            // planté d'arbres en son milieu.
            //
            // Deux traits, là où il en fallait cinq — dont un en
            // `destination-out` pour effacer, dans l'autre carte, la culture
            // que l'ourlet recouvrait. Peindre une matière efface désormais la
            // culture d'un même geste : elles sont deux canaux du même texel.
            if (riparianM > 0) {
              ctx.strokeStyle = surfaceFill('wood');
              ctx.lineWidth = lineWidthPx;
              ctx.stroke(path);
            }

            ctx.strokeStyle = surfaceFill('water');
            ctx.lineWidth = width * perMeter;
            ctx.stroke(path);
            painted++;
          }
        }, (properties) => !!waterwayStyleFor(properties, waterways));
        yield;
      }

      ctx.restore();
    }

    // Le lit d'un grand cours d'eau est un polygone (`water`), pas seulement
    // le trait `waterway` (dont la largeur de thème décrit un ruisseau, pas un
    // fleuve). On reprend donc, après coup, tout ce qui a été peint sous
    // l'emprise réelle de l'eau — en sol nu, et non en effaçant : une case
    // effacée est « non classée », dont le repli est l'herbe pleine.
    //
    // L'eau permanente est peinte après l'intermittente : un étang qui
    // s'assèche ne recouvre pas celui qui ne s'assèche jamais.
    const permanent = [];
    for (const tile of tiles) {
      yield* visitFeatures(source, WATER_SOURCE_LAYER, [tile], (geometry, properties) => {
        const kind = waterSurfaceFor(properties);
        if (!kind) return;
        for (const rings of classPolygons(geometry)) {
          if (!Array.isArray(rings) || rings.length === 0) continue;

          const path = new Path2D();
          for (const ring of rings) {
            if (!Array.isArray(ring) || ring.length < 3) continue;
            for (let i = 0; i < ring.length; i++) {
              const [lng, lat] = ring[i];
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
              const localX = (lngToTileX(lng, zoom) - origin.x) * scale;
              const localZ = (latToTileY(lat, zoom) - origin.y) * scale;
              if (i === 0) path.moveTo((localX - originX) * perMeter, (localZ - originZ) * perMeter);
              else path.lineTo((localX - originX) * perMeter, (localZ - originZ) * perMeter);
            }
            path.closePath();
          }

          if (kind === 'water') {
            permanent.push(path);
            continue;
          }
          ctx.fillStyle = surfaceFill(kind);
          ctx.fill(path, 'evenodd');
        }
      }, (properties) => !!waterSurfaceFor(properties));
      yield;
    }
    ctx.fillStyle = surfaceFill('water');
    for (const path of permanent) ctx.fill(path, 'evenodd');
    yield;

    // Les tuiles des chaussées, pas toute la carte : une emprise sans chaussée
    // serait une bande d'herbe en plein champ.
    const roads = yield* collectVergeSegmentsSteps(source, roadTiles ?? tiles, frame, this.theme.roads.profiles, {
      urban,
      roadUrban,
      here,
      radius: roadRadius,
    });
    yield* this.readBackSteps({ roads, beds, left: originX, top: originZ, perMeter });
    this.count = painted;
    this.revision++;
    this.origin.set(originX, originZ);
    this.texture.needsUpdate = true;
    this._uploaded = false;
    this._vergesPending = true;
    this._anchor = { x: here.x, z: here.z };
    this._frame = frame;
    return painted > 0;
  }

  /**
   * Relit le canevas peint et publie la carte : réparée, le lit des cours
   * d'eau reposé, l'emprise des chaussées rendue à l'herbe, ses limites
   * redessinées, envoyée à la texture.
   *
   * Relecture unique (un `getImageData` par appel serait ruineux) — et c'est
   * aussi le seul moment où l'on peut défaire le lissage du canevas, qui
   * inventerait sinon une matière tout le long de chaque limite (voir
   * `repairSurfaceEdges`). Le shader lit la texture, la végétation la copie,
   * et les deux sont le même tableau.
   */
  *readBackSteps(verges = null) {
    const { x, y, size } = this._window;
    let image = null;
    try {
      image = this.ctx.getImageData(x, y, size, size);
    } catch (e) {
      console.warn('[groundClassMap] relecture impossible', e?.message || e);
    }
    yield;
    this.repaired = image ? yield* repairSurfaceEdgesSteps(image.data, size, this._scratch) : 0;
    let data = image?.data ?? null;
    if (image) {
      const at = verges && {
        left: verges.left + x / verges.perMeter,
        top: verges.top + y / verges.perMeter,
        perMeter: verges.perMeter,
      };
      if (verges?.beds?.length) {
        this.beds = paintWaterwayBeds(image.data, size, verges.beds, at);
        yield;
      }
      if (verges?.roads?.length) {
        this.verged = paintRoadVerges(image.data, size, verges.roads, at);
        yield;
      }
      yield* drawSurfaceContoursSteps(image.data, size, this._scratch);
      // La carte publiée est réécrite en place : les lecteurs (`_data`, texture)
      // la relisent après cette étape, jamais pendant.
      if (size < CLASS_PIXELS) {
        data = embedWindow(image.data, x, y, size, this._scratch.take('published', Uint8ClampedArray, CLASS_PIXELS * CLASS_PIXELS * 4));
      } else {
        // À pleine portée la carte publie son image : la fenêtre ne sert plus.
        this._scratch.drop('published');
      }
      this.texture.image.data = new Uint8Array(data.buffer);
    }
    this._data = data;
  }

  /**
   * Rend à l'herbe le sol entre chaque chaussée et sa haie de bas-côté (voir
   * `paintVergeStrips`). Les haies sont posées par le mobilier, qui lit cette
   * carte : la bande ne peut être peinte qu'après lui, une fois par relecture.
   * Si la relecture est déjà au GPU, seules les lignes touchées y repartent.
   *
   * @param {import('../layers/vergeStrips.js').VergeStrips|null} verges
   * @returns {boolean} vrai si la carte a changé.
   */
  paintVerges(verges) {
    if (this.disposed || !this._data || !this._vergesPending) return false;
    this._vergesPending = false;
    this.hedgeVerged = 0;
    if (!verges?.strips?.length) return false;
    const touched = paintVergeStrips(this._data, CLASS_PIXELS, verges.strips, {
      left: this.origin.x,
      top: this.origin.y,
      perMeter: CLASS_PIXELS / CLASS_AREA_M,
    });
    if (!touched.length) return false;
    this.hedgeVerged = touched.length;
    if (this._uploaded) {
      const rows = new Map();
      for (const i of touched) {
        const texel = i / 4;
        const row = Math.floor(texel / CLASS_PIXELS);
        const span = rows.get(row);
        if (!span) rows.set(row, [texel, texel]);
        else { span[0] = Math.min(span[0], texel); span[1] = Math.max(span[1], texel); }
      }
      for (const [first, last] of rows.values()) this.texture.addUpdateRange(first * 4, (last - first + 1) * 4);
      this.texture.needsUpdate = true;
    }
    this.revision++;
    return true;
  }

  /** Change la portée : la prochaine relecture prend la fenêtre qui lui correspond. */
  setReach(reach) {
    this._windowM = Number.isFinite(reach) && reach > 0 ? reach * REACH_MARGIN + REACH_MARGIN_M : null;
  }

  /** Fenêtre carrée relue autour d'un texel, toute la carte sans portée. */
  _windowAround(px, pz, perMeter) {
    if (this._windowM === null) return { x: 0, y: 0, size: CLASS_PIXELS };
    const size = Math.min(CLASS_PIXELS, 2 * Math.ceil(this._windowM * perMeter) + 2);
    const clamp = (v) => Math.max(0, Math.min(CLASS_PIXELS - size, Math.round(v - size / 2)));
    return { x: clamp(px), y: clamp(pz), size };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._data = null;
    this._scratch.clear();
    this.texture.dispose();
  }
}

// --- L'eau qui affleure ---------------------------------------------------

/**
 * Étirement du bruit de flaque — la différence de deux relevés devient un
 * écart plus large que 1, pour qu'une part demandée de 5 à 90 % se retrouve
 * dans le seuillage. Partagé avec le shader (`terrainMaterial.js`), qui
 * compose le même calcul en GLSL : une seule valeur, jamais deux qui
 * pourraient diverger.
 */
export const POOL_NOISE_STRETCH = 1.25;
/**
 * Rapport d'échelle entre les deux relevés du bruit de flaque. Irrationnel :
 * les deux nappes ne retombent jamais en phase, où le bruit s'annulerait.
 */
export const POOL_SCALE_RATIO = 1.618;
/** Demi-largeur, en part de bruit (0 à 1), du fondu de bord d'une flaque. */
export const POOL_EDGE_SOFTNESS = 0.04;
/**
 * Largeur, en part de bruit, de la roselière qui borde une flaque
 * (`reedBelt`) : prise juste sous le seuil de l'eau, elle suit donc chaque
 * flaque, au même bruit, sans distance que la carte ne porte pas.
 */
export const REED_BELT_WIDTH = 0.1;

/**
 * Champ de bruit par défaut, calculé une fois : même taille et même graine
 * que celui que `TerrainMaterialFactory` met en texture. Une fonction pure
 * n'a pas à recevoir cet objet à chaque appel — `poolShareAt` le prend par
 * défaut, et un appelant qui sème des milliers de touffes le lit donc une
 * seule fois, jamais par touffe.
 */
export const DEFAULT_POOL_FIELD = macroNoiseField();

/**
 * Bilinéaire, rebouclé aux deux bords — le pendant CPU d'un `texture2D` en
 * `RepeatWrapping`. Lecture directe, sans retourner `v` : la texture que
 * `TerrainMaterialFactory` en tire est chargée avec `flipY = false` pour
 * cette raison précise — sans ce réglage, une lecture CPU et une lecture GPU
 * au même point du monde ne tomberaient pas sur le même texel.
 */
function sampleField(field, u, v) {
  const { size, data } = field;
  const gx = u * size - 0.5;
  const gy = v * size - 0.5;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const wrap = (i) => ((i % size) + size) % size;
  const a = data[wrap(y0) * size + wrap(x0)];
  const b = data[wrap(y0) * size + wrap(x0 + 1)];
  const c = data[wrap(y0 + 1) * size + wrap(x0)];
  const d = data[wrap(y0 + 1) * size + wrap(x0 + 1)];
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

/**
 * Part d'un point sous une flaque, côté CPU — le même bruit que celui que le
 * shader de terrain découpe pour une matière où l'eau affleure
 * (`standingWater`, `SURFACE_LOOK`), lu sur le même champ, aux mêmes échelles.
 *
 * Ce qu'il ne fait pas : suivre le shader jusqu'au mip. La texture que la
 * carte graphique filtre et mipmappe lisse le bruit à distance, ce qui
 * resserre ses écarts et éteint le seuil ; cette lecture-ci reste toujours au
 * premier niveau. Les deux ne coïncident donc qu'à courte distance — un
 * marais lointain garde ses flaques ici quand le shader a déjà perdu les
 * siennes (voir `docs/surfaces.md`).
 *
 * @param {number} x Mètres du monde (scène + `snowOrigin(frame)`), comme le shader.
 * @param {number} z
 * @param {number} standing Part du sol sous l'eau pour la matière de ce point
 *        (`SURFACE_LOOK[kind].standingWater`), de 0 à 1. Zéro si la matière
 *        ne porte pas de flaque : rien à calculer.
 * @param {number} [poolScaleM] Période du bruit, en mètres (`terrain.poolScaleM`).
 * @param {{size:number, data:Float32Array}} [field] Champ de bruit à relire —
 *        `DEFAULT_POOL_FIELD` sauf pour un test qui veut le sien.
 * @returns {number} de 0 (sec) à 1 (flaque), la même rampe que `gWater`.
 */
export function poolShareAt(x, z, standing, poolScaleM = defaultTheme.terrain.poolScaleM, field = DEFAULT_POOL_FIELD) {
  if (!(standing > 0.001)) return 0;

  const poolNoise = poolNoiseAt(x, z, poolScaleM, field);

  // La même cubique que le `smoothstep` GLSL (Hermite) — pas une rampe
  // linéaire, sans quoi le bord de la flaque n'aurait pas le même profil ici
  // et à l'écran.
  const poolEdge = 1 - standing;
  const t = Math.min(1, Math.max(0, (poolNoise - (poolEdge - POOL_EDGE_SOFTNESS)) / (2 * POOL_EDGE_SOFTNESS)));
  return t * t * (3 - 2 * t);
}

/** Bruit de flaque brut en un point, côté CPU : la valeur que le shader seuille. */
function poolNoiseAt(x, z, poolScaleM, field) {
  const a = sampleField(field, x / poolScaleM, z / poolScaleM);
  const b = sampleField(field, z / (poolScaleM * POOL_SCALE_RATIO), x / (poolScaleM * POOL_SCALE_RATIO));
  return 0.5 + POOL_NOISE_STRETCH * (a - b);
}

/**
 * Part de roselière en un point, de 0 à 1 — le pendant CPU de la bande que le
 * shader peint autour des flaques (`reedBelt`) : elle monte sur
 * `REED_BELT_WIDTH` de bruit jusqu'au seuil de l'eau, et s'éteint sous la
 * flaque. Mêmes réserves que `poolShareAt` sur le mip lointain.
 */
export function reedBeltShareAt(x, z, standing, poolScaleM = defaultTheme.terrain.poolScaleM, field = DEFAULT_POOL_FIELD) {
  if (!(standing > 0.001)) return 0;
  const poolEdge = 1 - standing;
  const noise = poolNoiseAt(x, z, poolScaleM, field);
  const rise = Math.min(1, Math.max(0, (noise - (poolEdge - REED_BELT_WIDTH)) / (REED_BELT_WIDTH - POOL_EDGE_SOFTNESS)));
  const t = Math.min(1, Math.max(0, (noise - (poolEdge - POOL_EDGE_SOFTNESS)) / (2 * POOL_EDGE_SOFTNESS)));
  return rise * rise * (3 - 2 * rise) * (1 - t * t * (3 - 2 * t));
}

/** Période du bruit des plaques (`patch` d'une matière), en mètres. */
export const PATCH_SCALE_M = 38;
/** Période de la seconde lecture des plaques, axes permutés : incommensurable avec la première. */
export const PATCH_SCALE_FAR_M = Math.round(PATCH_SCALE_M * 1.7);

/**
 * Part de plaque en un point du monde (scène + `snowOrigin(frame)`), de 0 à 1 — le pendant CPU de `gPatch` dans le
 * shader du sol, pour qu'un ouvrage peint de la couleur du sol (le dessus
 * d'une falaise de déblai) suive aussi ses plaques.
 */
export function patchShareAt(x, z, field = DEFAULT_POOL_FIELD) {
  const a = sampleField(field, x / PATCH_SCALE_M, z / PATCH_SCALE_M);
  const b = sampleField(field, z / PATCH_SCALE_FAR_M, x / PATCH_SCALE_FAR_M);
  const noise = 0.5 + POOL_NOISE_STRETCH * (a - b);
  const t = Math.min(1, Math.max(0, (noise - 0.46) / 0.06));
  return t * t * (3 - 2 * t);
}

/**
 * Combien un point est **près du bord** d'une flaque, de 0 (au sec, loin) à
 * 1 (juste avant la rive) — appelée sur `poolShareAt`, pas sur une distance
 * que la carte ne porte pas. Même forme de bande que la rive du shader
 * (`shore` dans `terrainMaterial.js`), reprise ici pour que le sous-bois d'un
 * marais et le shader s'accordent sur ce que « border » veut dire.
 *
 * Limite assumée : ce n'est pas une distance en mètres, c'est une largeur de
 * bande dans l'espace du bruit — elle ne mesure donc pas littéralement les
 * deux mètres de la fiche du biome, seulement une proximité de même ordre.
 *
 * @param {number} pool Retour de `poolShareAt`.
 * @returns {number} de 0 à 1.
 */
export function poolEdgeGain(pool) {
  const smooth = (edge0, edge1, x) => {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  return Math.max(0, smooth(0, 0.35, pool) - smooth(0.4, 0.9, pool));
}

/** Cale une coordonnée de scène sur la grille du monde de pas `step` ; `start` : où tombe l'origine de la scène. Pure. */
export function snapToGround(value, start, step) {
  return Math.round((start + value) / step) * step - start;
}
