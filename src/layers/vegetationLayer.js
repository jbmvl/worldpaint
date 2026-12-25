import { treeLevels } from '../models/treeKit.js';
import { vegetationDetail, VEGETATION_DETAIL_M, VEGETATION_DETAIL_LIGHT_M } from './vegetationDetail.js';
import { drawVisibleInstances, MIN_SKIP_TRIANGLES, setInstanceBlocks, trianglesOf } from './visibleBlocks.js';
import { finishGeneration } from '../core/generationSteps.js';
import { installCanopyRide } from '../terrain/canopyRise.js';
/*
 * vegetationLayer — les arbres, en instances. Poussent là où
 * `groundClassMap` dit « bois » — même donnée que le shader du terrain,
 * jamais de contradiction. `groundClassMap` ignore la voirie (un bois
 * traverse une route sans s'interrompre) : c'est cette couche qui refuse de
 * planter dans l'emprise (`roadCorridor`), comme l'herbe et les cultures.
 *
 * Arbres et buissons sont des volumes low poly, un prototype par silhouette
 * (`treeKit`), avec rotation, légère inclinaison, échelle et teinte propres à chaque instance. Ils
 * gardent leurs volumes proches ; les blocs lointains utilisent deux maillages
 * simplifiés des mêmes houppes, sans plan orienté vers la caméra. Les
 * instances sont rangées par bloc (`VEGETATION_BLOCKS_PER_TILE` par côté de
 * tuile, une grille du sol et non de la scène) et par silhouette, pour que
 * l'élimination hors champ — celle de l'image comme celle de la passe
 * d'ombre — écarte les blocs invisibles. La couleur dérive par bosquets de
 * quelques dizaines de mètres (`foliageTint`).
 *
 * ## Ce qui pousse dans un bois
 *
 * Chaque maille de `FOREST_PATCH_M` tire son essence dominante parmi celles
 * du pays, selon les parts que donne leur rang (`sharesFor`). Une essence
 * désigne par clé, dans le thème (`trees.species`), ses silhouettes et le
 * peuplement qu'elle forme quand elle domine (`FOREST_TYPES` : hauteurs,
 * densité, sous-bois, teinte). La maille est faite de bosquets, qui sont les
 * blocs de rendu : chacun a `purity` de chances d'être de l'essence
 * dominante, sinon d'une autre essence du pays au prorata de sa part
 * (`groveAt`), dans le peuplement de la maille.
 *
 * Le pays est celui de l'observateur pour toute la bulle, qui en montagne
 * couvre fond de vallée et haut de versant. Une essence ne domine donc un
 * bosquet que sous son plafond d'altitude (`ceilingM`, à un écart près propre
 * au bosquet) : le vectoriel dit où est le bois, l'altitude lesquelles des
 * essences du pays peuvent y être.
 *
 * Une essence par bosquet, et non arbre par arbre : un bloc ne porte ainsi que
 * les silhouettes d'une essence et celles de la strate basse, ce qui borne
 * ses maillages, donc ses appels de dessin, quel que soit le nombre
 * d'essences du pays.
 *
 * ## Un bois, deux semis
 *
 * Les deux sont semés par tuile, une tuile par image, et ne dépendent jamais
 * de la position de l'observateur :
 *
 *   - **le peuplement** — les arbres faits. C'est la masse qui se lit de loin ;
 *   - **le sous-étage** — la strate basse seule (arbustes, tapis du sol), ce
 *     qui manque pour qu'un bois ne soit pas une colonnade. Sa densité suit la part de sous-bois
 *     du peuplement (`thicketDensityFor`) : une futaie se traverse à pied, un
 *     taillis non.
 *
 * Les deux lisent la même part de boisé, le même peuplement, la même emprise
 * routière ; ils ne se recouvrent pas (le peuplement plante des arbres faits,
 * le sous-étage des plantes basses, jamais un arbre en réduction).
 *
 * Le sous-étage est complet à moins de `UNDERSTORY_FULL_M` et s'éclaircit
 * au-delà, plante par plante, en ne gardant que celles de plus faible poids
 * (`understoryWeight`) : un sous-étage plus clair est un sous-ensemble du même
 * sous-étage complet, rien n'y est remplacé.
 *
 * ## Trois décisions à ne pas défaire
 *
 * 1. **Chaque candidat tire pour lui seul** (`standDraw`, graine ancrée au sol
 *    par maille). Écarter un arbre — parce qu'il tombe sur la chaussée — n'en
 *    déplace aucun autre. Une suite pseudo-aléatoire parcourue dans l'ordre
 *    faisait exactement le contraire : le premier arbre refusé décalait tout
 *    le reste de la tuile, et le même bois ne se plantait pas deux fois pareil
 *    selon que la route était connue ou non.
 * 2. **Une tuile retient ce qu'elle savait en semant** (`_partial` : carte de
 *    classes *et* portée des emprises) et se resème quand elle en sait plus.
 *    Sans ça une tuile semée à 1 400 m, hors de portée de l'index des
 *    chaussées, plantait des arbres sur la route et ne les enlevait jamais.
 *    La relève est **sans trou** (`_swap`) : le maillage en place ne s'en va
 *    qu'une fois le nouveau construit, sinon la forêt clignote le temps que la
 *    file arrive à cette tuile.
 * 3. **Le budget d'une tuile s'éclaircit sans marche** (`standThinning.js`) :
 *    la part gardée, tirée du semis attendu et non de la portée, se raccorde
 *    à celle des tuiles voisines. Le plafond conserve ensuite les arbres
 *    déjà décrits (`stableStand`) par un semis pleinement renseigné ; un
 *    complément de données ne change ni la taille ni l'essence d'un survivant.
 *
 * La strate basse n'est pas une strate haute en réduction : elle tire dans ses
 * propres silhouettes, et chaque plante y porte sa taille (`understoryStrata`).
 * De loin ce sont les arbustes, de près le tapis du sol s'y ajoute.
 *
 * En lisière, les arbres gardent leur hauteur et le fourré épaissit.
 *
 * Un maquis, une garrigue, une lande ne sont pas des forêts clairsemées : ce
 * sont des tapis d'arbustes sans strate haute, que la carte de classes peint
 * en herbe — `woodAt` y répond zéro et rien n'y pousserait. La couverture
 * (`groundClass.surfaceAt`) le dit, et c'est elle qui sème ici les buissons hors
 * des bois, dans les deux semis, avec les silhouettes du sous-bois.
 *
 * Un marais ou une vasière portent en outre une part d'eau libre
 * (`standingWater`). Le fourré de couverture y relit la même flaque que le
 * shader découpe (`poolShareAt`, `groundClassMap.js`) : rien au milieu de
 * l'eau, plus dense sur la bordure (`poolEdgeGain`).
 */

import { cellRandomAt, hashUnit, positionSeed, randomAt } from '../core/groundSeed.js';
import { inCorridor } from './roadCorridor.js';
import {
  createFoliageMaterial,
  advanceFoliageWind,
  setFoliageWind,
} from '../materials/foliageMaterial.js';
import { createSightline, installSightlineClearing, setSightline } from '../materials/sightlineClearing.js';
import { stableStand } from './stableStand.js';
import { keptShare, thinningShareAt } from './standThinning.js';
import { defaultTheme } from '../themes/default.js';
import { sharesFor } from '../core/regionInterpretation.js';
import { pickShare } from './furniturePlacement.js';
import { poolShareAt, poolEdgeGain } from '../terrain/groundClassMap.js';
import { installFoliageSnow, installFoliageSnowLift, snowBuriesAt, snowOrigin, snowLiftWeights, snowLook, SNOW_LIFT_ATTRIBUTE } from '../terrain/snowCover.js';

// --- Le semis : des candidats, pas une suite ------------------------------------
/**
 * Rangs des tirages d'un candidat. Chacun se calcule seul, à partir de la
 * graine de la maille : c'est ce qui permet d'écarter un arbre sans déranger
 * les autres (voir l'en-tête, décision 1).
 */
const SLOT_PRESENCE = 0;
const SLOT_X = 1;
const SLOT_Z = 2;
const SLOT_THIN = 3;
const SLOT_STRATUM = 4;
const SLOT_HEIGHT = 5;
const SLOT_EMERGENT = 6;
const SLOT_ROTATION = 7;
const SLOT_SHADE = 8;
const SLOT_TINT = 9;
const SLOT_VARIANT = 10;
const SLOT_ASPECT = 11;
/** Tirages réservés à un candidat. Le changer redistribue tous les semis. */
export const STAND_SLOTS = 12;

/**
 * Tirage numéro `k` d'une maille, dans [0, 1[. Fonction pure, sans état : deux
 * tirages voisins sont indépendants, et aucun ne dépend de ceux qu'on a lus
 * avant lui.
 *
 * @param {number} seed Graine de la maille (`positionSeed`, ancrée au sol).
 * @param {number} k    Rang du tirage (`indice du candidat × STAND_SLOTS + rang`).
 */
export function standDraw(seed, k) {
  return hashUnit(seed, k);
}

// --- Le peuplement : ce qui se lit de loin ---------------------------------------
/** Côté de la grille de peuplement, par tuile (~36 m par maille au zoom 15). */
export const VEGETATION_CELLS = 24;
/** Arbres attendus dans une maille pleinement boisée, pour un peuplement de densité 1. */
export const TREES_PER_CELL = 14;
/**
 * Gain de densité du fourré de couverture sur la bordure d'une flaque
 * (`poolEdgeGain`) — les bosquets d'un marais se groupent sur les langues
 * sèches qui longent l'eau plutôt que de se répartir au hasard de la matière.
 */
export const BUSH_POOL_EDGE_BOOST = 0.6;
/**
 * Candidats tirés par maille. C'est le plafond de densité du peuplement : une
 * maille qui en demanderait davantage (fourré de couverture sur un bois épais)
 * sature, ce qui est le bon comportement — un fourré plein est un fourré plein.
 */
export const STAND_CANDIDATES = 40;
/** Sel de graine du peuplement (le sous-étage a les siens, par bande). */
export const STAND_SALT = 311;
/** Objectif d'arbres par tuile : un budget d'images, tenu par éclaircissement. */
export const MAX_TREES_PER_TILE = 7000;
/** Garde-fou de collecte : jamais plus d'objets intermédiaires que cela. */
export const PLACEMENT_HARD_CAP = MAX_TREES_PER_TILE * 4;
/** Anneau au-delà duquel on ne plante plus (le brouillard s'en charge). */
export const VEGETATION_MAX_RING = 1;
/** Temps de semis accordé par image, en millisecondes. */
export const VEGETATION_BUILD_BUDGET_MS = 4;
/**
 * Blocs de rendu par côté de tuile (environ 105 m à 47° de latitude) :
 * l'unité de l'élimination hors champ et du niveau de détail, qui se lit au
 * bord le plus proche du bloc, et le bosquet d'une essence (`groveAt`). Assez
 * petit pour que la boîte d'ombre (220 m) et le détail plein n'emportent pas
 * des arbres lointains avec le bloc du coureur ; assez grand pour garder peu
 * d'appels de dessin. Divise `VEGETATION_CELLS` : un bloc est fait de mailles
 * entières.
 */
export const VEGETATION_BLOCKS_PER_TILE = 8;
/**
 * Blocs par côté de tuile des arbres plantés (`setPlants`) : clairsemés, ils
 * rempliraient à peine des blocs de bois, et chaque bloc coûte un appel par
 * silhouette.
 */
export const PLANTED_BLOCKS_PER_TILE = 6;
/**
 * Cases par côté d'un bloc de rendu (une trentaine de mètres) : l'unité de ce
 * qui part au GPU quand le bloc n'est qu'en partie dans le champ
 * (`visibleBlocks`). Puissance de deux, au plus 16.
 */
const CELLS_PER_BLOCK = 4;
/** Un bloc plus léger, en triangles au plein détail, part entier. */
const CELLED_MIN_TRIANGLES = 2 * MIN_SKIP_TRIANGLES;
/** Appels d'un bloc, au plus : il y en a des dizaines à l'image. */
const CELLED_MAX_RANGES = 2;
/** Marge des boîtes pour les niveaux simplifiés, en part de l'arbre : leurs houppes débordent un peu. */
export const TREE_DETAIL_SLACK = 0.05;
/** Vent de construction du feuillage, et ce que la météo en fait au plus (`windField`). */
const TREE_WIND_STRENGTH = 0.05;
export const TREE_WIND_MAX = 2.6;
/** Sel du tirage de l'essence d'un bosquet. */
const GROVE_SALT = 149;
/** Sel de l'écart d'altitude d'un bosquet à ses plafonds (`beltAt`). */
const CEILING_SALT = 157;
/**
 * Écart, en mètres, du plafond d'une essence d'un bosquet à l'autre : sa
 * limite monte et descend le long du versant au lieu de suivre une courbe de
 * niveau.
 */
export const CEILING_JITTER_M = 150;
/** Sel du tirage qui rend nu un feuillu d'hiver (`trees.bareShare`, `variant.bareTwin`). */
const BARE_TWIN_SALT = 523;
/** Sel de l'inclinaison d'un arbre ; au carré, la plupart restent presque droits. */
const LEAN_SALT = 617;
const TREE_LEAN_MAX = 0.09;
/**
 * Sel de l'avance d'un feuillu qui vire (`variant.turns`) : d'un arbre à
 * l'autre, l'un est encore vert, son voisin déjà roux.
 */
const PHENOLOGY_SALT = 659;
const PHENOLOGY_SPREAD = 0.35;
/** En deçà de cette part de boisé, la maille ne reçoit aucun arbre. */
export const WOOD_SCORE_MIN = 0.22;
/** Exposant de la courbe de densité (au-dessus de 1, creuse la différence entre lisière et sous-bois). */
export const WOOD_DENSITY_CURVE = 1.25;

/**
 * Part de boisé ramenée à une densité, de 0 (rien) à 1 (bois plein). Zéro sous
 * le seuil : une lisière qui bave sur un champ n'y plante pas trois arbres.
 * Fonction pure.
 */
export function woodDensity(score) {
  if (!(score >= WOOD_SCORE_MIN)) return 0;
  const normalized = (score - WOOD_SCORE_MIN) / (1 - WOOD_SCORE_MIN);
  return Math.pow(normalized, WOOD_DENSITY_CURVE);
}

/**
 * Arbres attendus dans une maille de peuplement pleinement boisée, sous-bois
 * compris — le sous-bois se compte **en plus** des arbres, un bois sans strate
 * basse se lisant comme une colonnade. Fonction pure.
 */
export function standTreesPerCell(type) {
  return TREES_PER_CELL * (type.density ?? 1) * (1 + (type.understory || 0));
}

/** Part de la strate basse dans un peuplement, de 0 à 1 (`understory` compté en plus). Fonction pure. */
export function lowStratumPart(type) {
  const understory = type.understory || 0;
  return understory / (1 + understory);
}

// --- La lisière ------------------------------------------------------------------
/**
 * Ce que le bord d'un bois porte de strate basse **en plus** de son intérieur.
 * Un ourlet est un fourré : les arbustes y prennent la lumière que la houppe
 * laisse passer sur le côté, ce qu'ils ne peuvent pas faire sous le couvert.
 */
export const EDGE_LOW_GAIN = 0.55;
/** Part de strate basse corrigée de la lisière, de 0 à 1. Fonction pure. */
export function edgeLowPart(lowPart, edge) {
  return lowPart + (1 - lowPart) * edge * EDGE_LOW_GAIN;
}

// --- Le sous-étage ----------------------------------------------------------------
/** Sel de graine du sous-étage : ses candidats ne sont pas ceux du peuplement. */
export const UNDERSTORY_SALT = 401;
/** Candidats du sous-étage par maille de peuplement. */
export const UNDERSTORY_CANDIDATES = 160;
/** Plafond du sous-étage par tuile, en plantes. */
export const UNDERSTORY_MAX_PER_TILE = 40000;
/**
 * En deçà de cette distance d'un bloc, son sous-étage est complet. Ronces et
 * buissons bas : à plus de 150 m, sous les houppes, ils ne font plus un pixel.
 */
export const UNDERSTORY_FULL_M = 150;
/** Au-delà de cette distance d'un bloc, son sous-étage ne montre plus rien. */
export const UNDERSTORY_FAR_M = 250;
/** Plein puis éteint, au niveau économe (`detail.level: 'light'`). */
export const UNDERSTORY_LIGHT_M = [90, 150];
/** Déplacement de l'observateur avant de recompter l'éclaircie, en mètres. */
export const UNDERSTORY_RECOUNT_M = 8;

/** Clé des maillages du sous-étage d'une tuile. */
const understoryKey = (key) => `${key}/sous-etage`;

/** Part du sous-étage montrée à `distance`, de 0 à 1. Fonction pure. */
export function understoryShare(distance, full = UNDERSTORY_FULL_M, far = UNDERSTORY_FAR_M) {
  if (distance <= full) return 1;
  if (distance >= far) return 0;
  return 1 - (distance - full) / (far - full);
}

/**
 * Poids d'éclaircie d'une plante du sous-étage, de 0 à 1 : son orientation,
 * tirage indépendant que le shader relit dans la matrice d'instance. Une plante
 * est montrée tant que son poids est sous `understoryShare` de sa distance.
 */
export function understoryWeight(plant) {
  const turn = plant.rotation / (Math.PI * 2);
  return turn - Math.floor(turn);
}

/** Première instance de `[from, to[`, rangées par poids, qui pèse au moins `share` : le poids se relit dans la matrice, comme le fait le shader. */
function weightEnd(matrices, from, to, share) {
  while (from < to) {
    const mid = (from + to) >> 1;
    const turn = Math.atan2(-matrices[mid * 16 + 2], matrices[mid * 16]) / (Math.PI * 2);
    if (turn - Math.floor(turn) < share) from = mid + 1;
    else to = mid;
  }
  return from;
}

/** Replie, plante par plante, le sous-étage au-delà de sa part (même règle que `understoryShare`). */
function installUnderstoryThinning(material, THREE, [full, far] = [UNDERSTORY_FULL_M, UNDERSTORY_FAR_M], observer = { value: new THREE.Vector2() }) {
  material.userData.understoryObserver = observer;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => {
    previous?.(shader);
    shader.uniforms.uUnderstoryObserver = observer;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
      uniform vec2 uUnderstoryObserver;`)
      .replace('#include <project_vertex>', `{
        vec3 understoryAxis = instanceMatrix[0].xyz;
        float understoryWeight = fract(atan(-understoryAxis.z, understoryAxis.x) / 6.28318531);
        float understoryDistance = distance(instanceMatrix[3].xz, uUnderstoryObserver);
        float understoryShare = clamp(1.0 - (understoryDistance - ${full.toFixed(1)}) / ${(far - full).toFixed(1)}, 0.0, 1.0);
        if (understoryWeight >= understoryShare) transformed = vec3(0.0);
      }
      #include <project_vertex>`);
  };
  const key = material.customProgramCacheKey.bind(material);
  const range = full === UNDERSTORY_FULL_M && far === UNDERSTORY_FAR_M ? '' : `-${full}-${far}`;
  material.customProgramCacheKey = () => `${key()}-understory-v1${range}`;
}
/**
 * Tiges de sous-étage à l'hectare, pour un bois plein et un peuplement de
 * référence. **C'est le réglage de la densité de près** : le peuplement seul
 * pose une centaine d'arbres faits à l'hectare, ce qui suffit à distance et
 * laisse voir au travers dès qu'on y entre.
 */
export const THICKET_PER_HA = 500;
/**
 * Part de sous-bois du peuplement de référence — celui dont le sous-étage vaut
 * exactement `THICKET_PER_HA`. Le reste s'y compare : une futaie entretenue est
 * dégagée au sol (c'est même ce qui la définit) et doit se traverser à pied ;
 * un taillis, lui, *est* son sous-bois.
 */
export const UNDERSTORY_REF = 0.3;

/** Tiges de sous-étage attendues dans une maille pleinement boisée. Fonction pure. */
export function thicketPerCell(density, cell) {
  return THICKET_PER_HA * density * ((cell * cell) / 10000);
}

/**
 * Densité de sous-étage d'un peuplement, rapportée au peuplement de référence.
 * Elle suit sa part de sous-bois, pas seulement sa densité de tiges : deux bois
 * également fournis en houppes ne se traversent pas de la même façon, et c'est
 * au pied que ça se voit. Fonction pure.
 */
export function thicketDensityFor(type) {
  return (type.density ?? 1) * ((type.understory || 0) / UNDERSTORY_REF);
}

// --- Les strates ---------------------------------------------------------------
/** Exposant de la loi des hauteurs (au-dessus de 1, tasse le tirage vers la hauteur minimale). */
export const HEIGHT_CURVE = 1.35;
/** Part d'arbres **dominants**, ceux qui dépassent la houppe commune. */
export const EMERGENT_SHARE = 0.11;
/** Ce qu'un dominant ajoute à la hauteur du peuplement. */
export const EMERGENT_GAIN = 1.3;
/** Hauteur des buissons de sous-bois, en mètres. */
export const BUSH_MIN_HEIGHT = 1.1;
export const BUSH_MAX_HEIGHT = 3.2;
/** Largeur d'un buisson, en part de sa hauteur : il est plus large que haut. */
export const BUSH_ASPECT = 1.15;
/** Largeur d'un arbre, en part de sa hauteur, et l'écart d'un arbre à l'autre. */
export const TREE_ASPECT = 0.72;
export const TREE_ASPECT_JITTER = 0.18;

/**
 * Hauteur d'un arbre fait dans son peuplement. Fonction pure.
 *
 * @param {Object} type Peuplement (`FOREST_TYPES`).
 * @param {number} draw Tirage uniforme dans [0, 1[ — la strate.
 * @param {number} pick Second tirage : décide du statut de dominant.
 */
export function treeHeight(type, draw, pick) {
  const span = type.maxHeight - type.minHeight;
  const base = type.minHeight + Math.pow(draw, HEIGHT_CURVE) * span;
  return pick < EMERGENT_SHARE ? base * EMERGENT_GAIN : base;
}

// --- La teinte -----------------------------------------------------------------
/** Côté de la maille qui fait dériver la teinte, en mètres (plus fin que le peuplement, pour des paquets de verts différents). */
export const CLUMP_TINT_M = 55;
/** Amplitude de la dérive d'un bosquet à l'autre, sur l'axe chaud-froid. */
export const CLUMP_TINT_SPREAD = 0.2;
/** Écart de teinte d'un arbre à l'autre, dans un même bosquet. */
export const TREE_TINT_SPREAD = 0.13;

/**
 * Teinte d'un feuillage : celle du peuplement, dérivée par bosquet puis par
 * arbre, ancrée au lieu. La dérive de bosquet joue sur l'axe chaud-froid
 * (rouge et bleu en sens contraires) pour parcourir le vert sans le désaturer.
 *
 * @param {Object} frame Repère local.
 * @param {number[]} hue Teinte du peuplement, trois canaux.
 * @param {number} x Mètres locaux.
 * @param {number} z
 * @param {number} shade Facteur de clarté propre à l'arbre.
 * @param {number} jitter Tirage uniforme dans [0, 1[, propre à l'arbre.
 * @returns {number[]} trois canaux, à multiplier par la texture.
 */
export function foliageTint(frame, hue, x, z, shade, jitter) {
  const drift = (cellRandomAt(frame, x, z, CLUMP_TINT_M, 197) - 0.5) * 2;
  const spread = (jitter - 0.5) * 2 * TREE_TINT_SPREAD;
  const warm = drift * CLUMP_TINT_SPREAD;
  return [
    clampChannel(hue[0] * shade * (1 + warm + spread)),
    clampChannel(hue[1] * shade * (1 - Math.abs(warm) * 0.25)),
    clampChannel(hue[2] * shade * (1 - warm - spread)),
  ];
}

function clampChannel(v) {
  return Math.max(0, Math.min(1.25, v));
}

/**
 * Éclaircit un semis trop nombreux sans le rogner : chaque arbre porte son
 * propre tirage d'éclaircie et on garde ceux qui passent sous le seuil.
 *
 * L'éclaircie ne peut pas se faire sur le rang dans la liste : retirer les
 * arbres tombés sur la chaussée décalerait tous les suivants, et la tuile
 * resemée ne serait plus la même. Le compte rendu vaut `max` en espérance, à
 * quelques arbres près — c'est un budget, pas une frontière.
 */
export function thinPlacements(list, max) {
  if (list.length <= max) return list;
  const keep = max / list.length;
  const out = [];
  for (const item of list) if (item.thin < keep) out.push(item);
  return out;
}

/**
 * Gain de connaissance en deçà duquel on ne resème pas une tuile : un carré
 * qui glisse de quelques mètres n'apprend rien de neuf.
 */
export const BLIND_EPSILON = 0.02;

/**
 * Densité d'arbustes semés par une couverture **hors des bois**, de 0 (rien) à
 * 1 (fourré plein), et l'essence à y semer. Fonction pure.
 *
 * C'est ce qui distingue un maquis d'un pré : ni l'un ni l'autre n'est un bois
 * pour la carte de classes, mais l'un est couvert d'arbustes et l'autre non.
 *
 * `essence` nomme une entrée de `TREE_ESSENCES` (`SURFACE_LOOK[cover].bush`) —
 * une lande et un maquis ne sèment plus le même buisson. `null` si la matière
 * n'en déclare pas, et c'est l'appelant qui replie alors sur le comportement
 * générique (`understoryStrata`) : cette fonction ne connaît pas ce repli.
 *
 * @param {string|null} cover Matière du sol (`groundClass.surfaceAt`).
 * @param {Object} [surfaces] Tranche `theme.surfaces`.
 * @returns {{density:number, essence:string|null}}
 */
export function coverBushesFor(cover, surfaces = defaultTheme.surfaces) {
  const look = cover ? surfaces?.[cover] : null;
  return { density: look?.bushes ?? 0, essence: look?.bush ?? null };
}

/**
 * `coverBushesFor` au point : la matière que la carte y lit, avec le buisson
 * que le pays lui donne (`SOIL_LOOK[…].coverBush`) ; dans le trou
 * (là où la carte se tait), les arbustes du pays (`SOIL_LOOK[…].gapBushes`,
 * `gapBush`) — un pré sec piqueté de lentisques, pas un pré nu ; et, sur le
 * versant que le trou a cédé à sa matière de pente (`steepGap.js`), la densité
 * de `theme.terrain.gapSteep.bushes` — une herbe sèche piquetée, pas un maquis.
 */
export function coverBushesAt(groundClass, x, z, theme = defaultTheme) {
  const cover = groundClass.coverAt?.(x, z) ?? groundClass.surfaceAt?.(x, z) ?? null;
  const look = coverBushesFor(cover, theme.surfaces);
  const soil = theme.soils?.[groundClass.region?.matrix];
  // Le pays peut nommer son propre buisson pour une matière relevée : la
  // broussaille de l'ouest sicilien est du palmier nain, pas l'épineux commun.
  const local = cover ? soil?.coverBush?.[cover] : null;
  if (local) look.essence = local;
  if (cover && soil?.gapBushes > 0 && groundClass.surfaceAt?.(x, z) === null) {
    look.density = soil.gapBushes;
    if (soil.gapBush) look.essence = soil.gapBush;
  }
  const steepBushes = theme.terrain?.gapSteep?.bushes;
  if (cover && cover === groundClass.steepGapSurface && Number.isFinite(steepBushes) && groundClass.steepGapAt(x, z)) {
    look.density = steepBushes;
  }
  return { cover, ...look };
}

/** Côté de la maille qui décide de l'essence dominante d'un bois, en mètres. */
export const FOREST_PATCH_M = 420;

/**
 * La forêt d'un pays : la part de chaque essence, déduite du rang
 * (`sharesFor`), et pour chacune le peuplement qu'elle forme quand elle
 * domine, ses silhouettes, et les bosquets d'autres essences qu'elle porte
 * (`companions` : parts des autres ramenées à 1). Un bosquet compagnon garde
 * le peuplement de la maille — hauteurs, densité, sous-bois — et ne change que
 * de silhouettes. Une essence que le thème ne décrit pas est ignorée ; un pays
 * qui n'en nomme aucune prend `theme.trees.defaultSpecies`. Une essence sans
 * peuplement (`stand`) n'est que plantée et ne compte pas ici. Fonction pure ;
 * elle alloue, et se calcule une fois par pays.
 *
 * Chaque entrée est un bosquet : `{ word, dominant, type, variants }`.
 *
 * @param {string[]|null} trees Essences du pays (`region.trees`).
 * @param {Object} [theme]
 * @returns {{shares: Array<[Object, number]>, byWord: Map}}
 */
export function forestComposition(trees, theme = defaultTheme) {
  const species = theme.trees.species ?? {};
  const known = (list) => (Array.isArray(list) ? list.filter((word) => species[word]?.stand) : []);
  const words = known(trees).length ? known(trees) : known(theme.trees.defaultSpecies);
  const ceilings = words.map((word) => species[word].ceilingM ?? Infinity);
  const parts = sharesFor(words);
  const stands = new Map(theme.forests.map((type) => [type.name, type]));
  const byWord = new Map();
  // Le peuplement donne la structure ; la hauteur est celle de l'essence quand elle en déclare une.
  const standOf = (word, type) => {
    const range = species[word].heightM;
    return range ? { ...type, minHeight: range[0], maxHeight: range[1] } : type;
  };
  for (const [word, share] of parts) {
    const type = stands.get(species[word].stand) ?? theme.forests[0];
    const companions = parts
      .filter(([other]) => other !== word)
      .map(([other, part]) => [{ word: other, dominant: word, type: standOf(other, type), variants: species[other].variants }, part / (1 - share)]);
    byWord.set(word, { word, dominant: word, type: standOf(word, type), variants: species[word].variants, companions });
  }
  // Un thème sans essence ne vide pas le bois : lever ici emporterait les couches suivantes.
  if (byWord.size === 0) byWord.set(null, { word: null, dominant: null, type: theme.forests[0], variants: [0], companions: [] });
  const shares = byWord.has(null) ? [[byWord.get(null), 1]] : parts.map(([word, share]) => [byWord.get(word), share]);
  const lowest = ceilings.length ? Math.min(...ceilings) : Infinity;
  return { shares, byWord, words, ceilings, lowest, theme, belts: new Map() };
}

/**
 * La forêt d'un pays à une altitude : sans les essences dont c'est au-dessus
 * du plafond (`ceilingM`), les autres gardant leur rang. Au-dessus de tous,
 * reste celle qui monte le plus haut : le vectoriel a mis un bois là. Une
 * altitude inconnue ne retire rien. Chaque étage ne se calcule qu'une fois.
 */
export function forestAtAltitude(composition, altitude) {
  if (!(altitude > composition.lowest)) return composition;
  const { words, ceilings } = composition;
  const kept = words.filter((_, i) => ceilings[i] >= altitude);
  if (kept.length === words.length) return composition;
  const belt = kept.length ? kept : [words[ceilings.indexOf(Math.max(...ceilings))]];
  const key = belt.join(' ');
  let forest = composition.belts.get(key);
  if (!forest) composition.belts.set(key, (forest = forestComposition(belt, composition.theme)));
  return forest;
}

/** La forêt d'un bosquet, à l'altitude de son centre décalée de son écart propre. */
function beltAt(frame, composition, cx, cz, altitudeAt) {
  if (!altitudeAt || composition.lowest === Infinity) return composition;
  const altitude = altitudeAt(cx, cz);
  if (!(altitude + CEILING_JITTER_M > composition.lowest)) return composition;
  const offset = (randomAt(frame, cx, cz, CEILING_SALT) * 2 - 1) * CEILING_JITTER_M;
  return forestAtAltitude(composition, altitude + offset);
}

/**
 * La part d'un bois qui change de couleur : celle de ses essences pondérée
 * par la part de leurs silhouettes qui virent (`variant.turns`). Zéro hors
 * d'une saison qui en déclare. Fonction pure.
 */
export function turnedShare(composition, trees = defaultTheme.trees) {
  let turned = 0;
  for (const [grove, share] of composition.shares) {
    const variants = grove.variants ?? [];
    if (variants.length === 0) continue;
    const turning = variants.filter((v) => trees.variants?.[v]?.turns).length;
    turned += share * (turning / variants.length);
  }
  return turned;
}

/**
 * Le peuplement moyen d'un pays, pondéré par les parts de ses essences : la
 * hauteur moyenne de sa strate haute, en mètres, et sa densité. C'est ce que
 * le couvert vu de loin doit imiter (`terrainMaterial.setCanopyStand`).
 * Fonction pure.
 */
export function forestStand(composition) {
  let height = 0;
  let density = 0;
  let total = 0;
  for (const [grove, share] of composition.shares) {
    const type = grove.type;
    height += share * ((type.minHeight + type.maxHeight) / 2);
    density += share * (type.density ?? 1);
    total += share;
  }
  return total > 0 ? { heightM: height / total, density: density / total } : { heightM: 0, density: 0 };
}

/** Le bosquet de l'essence qui domine la maille de `FOREST_PATCH_M` d'un point du sol. */
export function forestAt(frame, composition, x, z) {
  return pickShare(composition.shares, cellRandomAt(frame, x, z, FOREST_PATCH_M, 131));
}

/**
 * Le bosquet d'un point du sol — son essence, son peuplement, ses
 * silhouettes. Le bosquet est le bloc de rendu qui contient le point ; son
 * centre décide de la maille dominante et porte le tirage. Ancré au lieu : un
 * bois garde ses essences quand la bulle se déplace. `altitudeAt` (mètres
 * locaux → altitude du MNT) retire les essences au-dessus de leur plafond ;
 * le tirage reste celui de la maille, seules les parts changent.
 */
export function groveAt(frame, composition, x, z, altitudeAt = null) {
  const n = VEGETATION_BLOCKS_PER_TILE;
  const cx = ((Math.floor((frame.origin.x + x / frame.scale) * n) + 0.5) / n - frame.origin.x) * frame.scale;
  const cz = ((Math.floor((frame.origin.y + z / frame.scale) * n) + 0.5) / n - frame.origin.y) * frame.scale;
  const dominant = forestAt(frame, beltAt(frame, composition, cx, cz, altitudeAt), cx, cz);
  const purity = dominant.type.purity ?? 1;
  const draw = randomAt(frame, cx, cz, GROVE_SALT);
  if (draw < purity || dominant.companions.length === 0) return dominant;
  return pickShare(dominant.companions, (draw - purity) / (1 - purity));
}

/** Peuplement d'un point du sol, dans un pays. */
export function forestTypeAt(frame, x, z, theme = defaultTheme, region = null, altitudeAt = null) {
  return groveAt(frame, forestComposition(region?.trees, theme), x, z, altitudeAt).type;
}

/** Essence qui domine le bois d'un point du sol, dans un pays (`null` : thème sans essence). */
export function forestSpeciesAt(frame, x, z, theme = defaultTheme, region = null, altitudeAt = null) {
  return groveAt(frame, forestComposition(region?.trees, theme), x, z, altitudeAt).dominant;
}

/**
 * La strate basse d'un semis : ses silhouettes **et leur taille réelle**.
 *
 * Une ronce ne fait pas trois mètres. Tant que la strate basse n'était qu'une
 * liste de cases d'atlas, tout ce qu'elle portait tirait dans la même
 * fourchette de buisson ; une plante qui déclare sa taille (`heightM`) et sa
 * largeur (`aspect`) l'impose, les autres gardent la fourchette commune.
 *
 * `floor` ouvre le tapis du sol (ronce, buisson bas) en plus des arbustes. Il
 * n'a de sens que dans le sous-étage : de loin, la strate basse reste faite
 * d'arbustes, une ronce à un kilomètre coûtant une instance sans rien donner
 * à voir.
 *
 * Fonction pure.
 *
 * @param {Object} [trees] Tranche `theme.trees`.
 * @param {boolean} [floor] Vrai pour ouvrir le tapis du sol.
 * @returns {Array<{variant:number, min:number, max:number, aspect:number}>}
 */
/** Une entrée de strate basse par indice de variante, hauteur et port réels. */
function strataFromVariants(pool, trees) {
  const out = [];
  for (const variant of pool) {
    const look = trees.variants?.[variant];
    const range = look?.heightM;
    out.push({
      variant,
      min: range ? range[0] : BUSH_MIN_HEIGHT,
      max: range ? range[1] : BUSH_MAX_HEIGHT,
      aspect: look?.aspect ?? BUSH_ASPECT,
    });
  }
  // Un thème sans strate basse garde une case d'atlas valide plutôt que rien.
  return out.length > 0 ? out : [{ variant: 0, min: BUSH_MIN_HEIGHT, max: BUSH_MAX_HEIGHT, aspect: BUSH_ASPECT }];
}

export function understoryStrata(trees = defaultTheme.trees, floor = false) {
  const essences = trees.essences || {};
  const pool = floor ? [...(essences.undergrowth || []), ...(essences.bushy || [])] : essences.bushy || [];
  return strataFromVariants(pool, trees);
}

/**
 * Strate basse d'une seule essence nommée (`coverBushesFor`), pour qu'une
 * lande et un maquis sèment chacun leur silhouette plutôt que le tapis
 * générique de `understoryStrata`. Fonction pure.
 *
 * @param {string} essence Nom d'une entrée de `theme.trees.essences`.
 * @param {Object} [trees] Tranche `theme.trees`.
 */
export function essenceStrata(essence, trees = defaultTheme.trees) {
  return strataFromVariants(trees.essences?.[essence] || [], trees);
}

/**
 * Décrit un candidat retenu — sa strate, sa hauteur, son port, sa silhouette,
 * sa clarté. Écrit dans l'objet fourni (appelée des dizaines de milliers de
 * fois par tuile) et ne lit que des tirages attachés au candidat.
 *
 * `understory` distingue les deux semis : le peuplement tire entre arbres faits
 * et strate basse, le sous-étage ne pose que la strate basse, à la taille de la
 * plante tirée (`understoryStrata`).
 *
 * @param {Object} out Objet de travail, rendu tel quel.
 * @param {number} seed Graine de la maille.
 * @param {number} base Rang du premier tirage du candidat.
 * @param {Object} type Peuplement.
 * @param {number} lowPart Part de strate basse dans la maille, de 0 à 1.
 * @param {Array<number>} variants Silhouettes du peuplement.
 * @param {Array<Object>} strata   Strate basse, telle que rendue par `understoryStrata`.
 * @param {boolean} [understory] Vrai pour le sous-étage.
 */
export function describeTree(out, seed, base, type, lowPart, variants, strata, understory = false, silhouettes = defaultTheme.trees.variants) {
  const low = understory || standDraw(seed, base + SLOT_STRATUM) < lowPart;
  const draw = standDraw(seed, base + SLOT_HEIGHT);
  const pick = standDraw(seed, base + SLOT_VARIANT);

  out.low = low;
  if (low) {
    const plant = strata[Math.floor(pick * strata.length) % strata.length];
    out.variant = plant.variant;
    out.height = plant.min + draw * (plant.max - plant.min);
    out.aspect = plant.aspect;
  } else {
    out.variant = variants[Math.floor(pick * variants.length) % variants.length];
    out.height = treeHeight(type, draw, standDraw(seed, base + SLOT_EMERGENT));
    // L'arbre jeune, plus bas dans sa fourchette, est aussi plus élancé.
    out.aspect = (silhouettes[out.variant]?.aspect ?? TREE_ASPECT) * (1 + (standDraw(seed, base + SLOT_ASPECT) - 0.5) * 2 * TREE_ASPECT_JITTER / TREE_ASPECT)
      * (0.85 + draw * 0.3);
  }
  out.rotation = standDraw(seed, base + SLOT_ROTATION) * Math.PI * 2;
  // Strate basse plus sombre : elle est à l'ombre des houppes.
  out.shade = (low ? 0.66 : 0.84) + standDraw(seed, base + SLOT_SHADE) * 0.28;
  out.jitter = standDraw(seed, base + SLOT_TINT);
  out.thin = standDraw(seed, base + SLOT_THIN);
  return out;
}

export class VegetationLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble Instance `TerrainBubble`.
   * @param {Object} options.groundClass Instance `GroundClassMap` — sans elle,
   *        rien ne pousse : on ne devine pas un bois.
   * @param {Object} [options.roads] Façade d'emprise (`index`, et
   *        `knownCoverageOf` pour dire jusqu'où elle sait) — un arbre ne se
   *        plante pas sur la chaussée, même quand le polygone de bois la traverse.
   */
  constructor({
    THREE,
    scene,
    bubble,
    groundClass = null,
    roads = null,
    maxRing = VEGETATION_MAX_RING,
    theme = defaultTheme,
    sightline = createSightline(THREE),
    level = 'full',
  }) {
    this.THREE = THREE;
    this.theme = theme;
    this.scene = scene;
    this.bubble = bubble;
    this.groundClass = groundClass;
    this.roads = roads;
    this.maxRing = maxRing;
    // Le MNT continu et non la maille affichée, dont la finesse dépend de l'anneau.
    this._altitudeAt = bubble?.demElevationAtLocal ? (x, z) => bubble.demElevationAtLocal(x, z, NaN) : null;
    const light = level === 'light';
    this._detailM = light ? VEGETATION_DETAIL_LIGHT_M : VEGETATION_DETAIL_M;
    this._understoryM = light ? UNDERSTORY_LIGHT_M : [UNDERSTORY_FULL_M, UNDERSTORY_FAR_M];
    /**
     * Dossier de région du lieu, ou `null` hors de toute région couverte. Il
     * n'arrive pas par le thème : il change en cours de route, comme l'heure et
     * la météo, et c'est le compositeur qui le pose (`setRegion`).
     */
    this.region = null;
    /** `forestComposition` du pays, refaite au changement de région. */
    this._composition = null;
    this.disposed = false;
    this._descriptions = new Map();
    /** Part gardée par tuile (`_tileShare`), pour elle et ses voisines. */
    this._shares = new Map();

    this.group = new THREE.Group();
    this.group.name = 'vegetation';
    scene.add(this.group);

    /** Géométries déjà fabriquées, par niveau de détail puis par variante (`prototype`). */
    this.detailPrototypes = [[], [], []];
    const foliage = () => createFoliageMaterial({
      THREE,
      map: null,
      wind: true,
      // L'amplitude se mesure sur la hauteur de l'arbre (voir `foliageMaterial`).
      windStrength: TREE_WIND_STRENGTH * TREE_ASPECT,
      uprightNormals: true,
      cacheKey: 'tree-volume-v3',
    });
    this.material = foliage();
    // De loin, l'arbre d'un bois se plante dans le couvert relevé du sol.
    installCanopyRide(this.material, bubble?.materials?.canopyRise);
    this.understoryMaterial = foliage();
    installUnderstoryThinning(this.understoryMaterial, THREE, this._understoryM);
    this.depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.depthMaterial.onBeforeCompile = this.material.onBeforeCompile;
    this.depthMaterial.customProgramCacheKey = () => 'tree-volume-depth-v3';
    // L'ombre d'une plantation éclaircie s'éclaircit avec elle.
    this.thinnedDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    this.thinnedDepthMaterial.onBeforeCompile = this.material.onBeforeCompile;
    this.thinnedDepthMaterial.customProgramCacheKey = () => 'tree-volume-depth-v3';
    installUnderstoryThinning(this.thinnedDepthMaterial, THREE, this._understoryM, this.understoryMaterial.userData.understoryObserver);
    // Après la matière d'ombre, qui ne doit pas en hériter.
    this.sightline = sightline;
    installSightlineClearing(this.material, this.sightline);
    installSightlineClearing(this.understoryMaterial, this.sightline);
    const snow = bubble?.materials?.surfaceUniforms?.snow ?? null;
    const layer = snow ? snowLook(theme.terrain?.snow) : null;
    this._snowLift = layer?.layerM > 0;
    this._snowLayerM = layer?.layerM ?? 0;
    installFoliageSnow(this.material, snow, true, layer);
    installFoliageSnow(this.understoryMaterial, snow, true, layer);
    installFoliageSnowLift(this.depthMaterial, snow, layer);
    installFoliageSnowLift(this.thinnedDepthMaterial, snow, layer);
    /** @type {Map<string, Object[]>} maillages du peuplement, par clé de tuile */
    this.meshes = new Map();
    /** Tuiles construites, y compris celles où rien n'a poussé (sinon reclassée à chaque image en rase campagne). @type {Set<string>} */
    this._planted = new Set();
    /**
     * Ce que chaque tuile savait en semant — carte de classes et portée des
     * emprises confondues. Elle repart en file dès qu'elle en sait davantage.
     * @type {Map<string, number>}
     */
    this._partial = new Map();
    /** Tuiles à resemer. Leur maillage reste en place jusqu'à la relève. @type {Set<string>} */
    this._stale = new Set();
    /** @type {string[]} tuiles à semer */
    this.queue = [];
    /** Semis commencé : `{ key, steps }`, ou `null`. */
    this._pendingBuild = null;

    /** Observateur du dernier compte de l'éclaircie. */
    this._recountAt = null;
    this._tree = {};

    this._matrix = new THREE.Matrix4();
    this._position = new THREE.Vector3();
    this._quaternion = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._axis = new THREE.Vector3(0, 1, 0);
    this._leanAxis = new THREE.Vector3(1, 0, 0);
    this._lean = new THREE.Quaternion();
    this._color = new THREE.Color();
  }

  /** Fait avancer le vent dans les houppes (l'ombre portée, elle, ne balance pas). */
  advance(delta) {
    advanceFoliageWind(this.material, delta);
    advanceFoliageWind(this.understoryMaterial, delta);
  }

  /**
   * Accorde le vent sur la météo.
   * @param {{amplitude:number, speed:number}} field
   */
  setWind(field) {
    setFoliageWind(this.material, field);
    setFoliageWind(this.understoryMaterial, field);
  }

  /** Voir `WorldComposer.setSightline`. */
  setSightline(from, to, options) {
    setSightline(this.sightline, from, to, options);
  }

  /**
   * Pose la région du lieu.
   *
   * @param {Object|null} region
   * @returns {boolean} vrai si elle a changé — auquel cas ce qui est déjà
   *          planté l'a été avec les mauvaises essences, et le compositeur
   *          replante (voir `sync({replant: true})`).
   */
  setRegion(region) {
    const next = region || null;
    if (next === this.region) return false;
    this.region = next;
    this._composition = null;
    this._shares?.clear();
    return true;
  }

  /**
   * Distances, en mètres, entre lesquelles le sous-étage passe d'entier à
   * absent : le couvert vu de loin doit prendre le relais sur cette rampe.
   */
  get understoryRangeM() {
    return this._understoryM;
  }

  _forestComposition() {
    return (this._composition ??= forestComposition(this.region?.trees, this.theme));
  }

  /**
   * Limite le semis au disque `{ x, z, radius }` (mètres locaux) : un monde
   * borné n'a pas besoin des arbres de toute la bulle. `null` lève la limite.
   * Les cellules gardées sont celles qu'on aurait semées de toute façon — le
   * tirage ne dépend que de leur position.
   *
   * Le disque suit l'observateur par pas de `step` mètres, comme le décor : en
   * deçà il ne bouge pas. Quand il change, les tuiles qu'il coupait ou qu'il
   * coupe sont resemées à la prochaine `sync`.
   */
  setReach(center, radius, step = 0) {
    const previous = this._reach;
    const next = center && Number.isFinite(radius) ? { x: center.x, z: center.z, radius } : null;
    if (!previous && !next) return;
    if (previous && next && previous.radius === next.radius &&
      Math.hypot(next.x - previous.x, next.z - previous.z) < step) return;
    this._reach = next;
    for (const key of this._planted) {
      const tile = this.bubble.tiles.get(key);
      if (tile && (this._tileCutBy(tile, previous) || this._tileCutBy(tile, next))) this._stale.add(key);
    }
  }

  /** Vrai si le disque ne couvre pas toute la tuile : son semis dépend de lui. */
  _tileCutBy(tile, reach) {
    if (!reach) return false;
    const frame = this.bubble.frame;
    const minX = (tile.x - frame.origin.x) * frame.scale;
    const minZ = (tile.y - frame.origin.y) * frame.scale;
    const dx = Math.max(reach.x - minX, minX + frame.scale - reach.x);
    const dz = Math.max(reach.z - minZ, minZ + frame.scale - reach.z);
    return Math.hypot(dx, dz) > reach.radius;
  }

  /** Vrai si la cellule, ou la tuile, est hors de la portée posée par `setReach`. */
  _beyondReach(minX, minZ, size) {
    const reach = this._reach;
    if (!reach) return false;
    const dx = Math.max(minX - reach.x, 0, reach.x - (minX + size));
    const dz = Math.max(minZ - reach.z, 0, reach.z - (minZ + size));
    return Math.hypot(dx, dz) > reach.radius;
  }

  /** Tuile hors portée : rien à y semer. */
  _tileBeyondReach(tile) {
    if (!this._reach) return false;
    const frame = this.bubble.frame;
    return this._beyondReach(
      (tile.x - frame.origin.x) * frame.scale,
      (tile.y - frame.origin.y) * frame.scale,
      frame.scale
    );
  }

  /**
   * Accorde le peuplement sur l'état de la bulle : met en file les tuiles
   * proches pas encore semées et celles qui en savent maintenant plus qu'en
   * semant, retire celles qui sont sorties. Idempotent, et assez bon marché
   * pour être appelé à chaque recentrage.
   *
   * @param {boolean} [replant] Vrai quand tout est à reprendre (changement de
   *        région, arrivée de la carte de classes).
   * @param {boolean} [resettle] Vrai quand seul le sol a bougé (terrassement) :
   *        chaque tuile est resemée à sa place, sans être retirée d'abord.
   */
  sync({ replant = false, resettle = false } = {}) {
    if (this.disposed || !this.bubble?.frame) return;

    for (const key of [...this._planted]) {
      const tile = this.bubble.tiles.get(key);
      // Sortie de bulle, anneau devenu trop lointain, ou replantation forcée.
      if (replant || !tile || tile.ring > this.maxRing || this._tileBeyondReach(tile)) {
        this.remove(key);
        continue;
      }
      if (resettle) {
        this._stale.add(key);
        continue;
      }
      // « Plus qu'alors », pas « incomplète » : sinon une tuile de coin, qui
      // déborde structurellement du carré couvert, serait resemée à chaque repeinte.
      const before = this._partial.get(key);
      if (before !== undefined && this._knowledgeOf(tile) > before + BLIND_EPSILON) {
        this._stale.add(key);
      }
    }

    // Les parts gardées ne servent qu'aux tuiles proches et à leurs voisines.
    // Elles se lisent dans le sol et l'altitude, que `resettle` annonce changés.
    if (resettle || this._shares?.size > 64) this._shares?.clear();
    this.queue.length = 0;
    for (const tile of this.bubble.tiles.values()) {
      if (tile.ring > this.maxRing || this._tileBeyondReach(tile)) continue;
      if (!this._planted.has(tile.key) || this._stale.has(tile.key)) this.queue.push(tile.key);
    }
  }

  /** Vrai tant qu'une tuile attend son semis ou est en cours de semis. */
  get pending() {
    return this.queue.length > 0 || this._pendingBuild !== null;
  }

  /**
   * Fait avancer le semis des tuiles en file dans la limite de `budgetMs`. Une
   * tuile commencée garde son ancien maillage jusqu'à la relève. À appeler une
   * fois par image.
   * @returns {boolean} vrai s'il reste du travail.
   */
  processQueue(budgetMs = VEGETATION_BUILD_BUDGET_MS) {
    if (this.disposed) return false;
    const deadline = performance.now() + budgetMs;
    do {
      if (!this._pendingBuild) {
        if (this.queue.length === 0) return false;
        const key = this.queue.shift();
        const tile = this.bubble.tiles.get(key);
        if (!tile || (this._planted.has(key) && !this._stale.has(key))) continue;
        this._planted.add(key);
        this._stale.delete(key);
        this._pendingBuild = { key, steps: this._buildSteps(tile) };
      }
      try {
        if (this._pendingBuild.steps.next().done) this._pendingBuild = null;
      } catch (e) {
        console.warn('[vegetation] tuile non semée', this._pendingBuild.key, e?.message || e);
        this._pendingBuild = null;
      }
    } while (performance.now() < deadline);
    return this.pending;
  }

  /** Retire les instances d'une tuile. */
  remove(key) {
    if (this._pendingBuild?.key === key) {
      this._pendingBuild.steps.return();
      this._pendingBuild = null;
    }
    this._descriptions.delete(key);
    this._planted.delete(key);
    this._partial.delete(key);
    this._stale.delete(key);
    this._swap(key, []);
    this._swap(understoryKey(key), []);
  }

  /**
   * Met un maillage à la place de celui de la tuile, et défait l'ancien
   * ensuite. L'ordre est la moitié du correctif : retirer d'abord laisserait la
   * forêt absente le temps que la file revienne à cette tuile.
   */
  _swap(key, meshes) {
    const previous = this.meshes.get(key);
    if (meshes.length) {
      for (const mesh of meshes) this.group.add(mesh);
      this.meshes.set(key, meshes);
    } else {
      this.meshes.delete(key);
    }
    // La géométrie est le prototype partagé : seules les instances se libèrent.
    for (const mesh of previous ?? []) {
      this.group.remove(mesh);
      mesh.dispose();
    }
  }

  /**
   * Ce que la tuile peut savoir d'elle-même, ici et maintenant : la part de son
   * emprise dont la carte de classes parle, et celle sur laquelle les emprises
   * routière et ferroviaire ont quelque chose à dire. La plus faible des deux —
   * une tuile n'est renseignée que si elle l'est des deux côtés.
   */
  _knowledgeOf(tile) {
    const frame = this.bubble?.frame;
    if (!frame || !this.groundClass) return 0;
    const originX = (tile.x - frame.origin.x) * frame.scale;
    const originZ = (tile.y - frame.origin.y) * frame.scale;
    const maxX = originX + frame.scale;
    const maxZ = originZ + frame.scale;
    const classed = this.groundClass.coverageOf(originX, originZ, maxX, maxZ, frame);
    // Sans façade d'emprise, il n'y a pas de route à ignorer : rien à apprendre.
    const infra = this.roads?.knownCoverageOf?.(originX, originZ, maxX, maxZ) ?? 1;
    return Math.min(classed, infra);
  }

  /** Ce qu'une maille du peuplement attend : son bosquet, ses tiges et son fourré. */
  _standCell(frame, composition, centreX, centreZ) {
    const { groundClass } = this;
    const forest = groveAt(frame, composition, centreX, centreZ, this._altitudeAt);
    const type = forest.type;
    const stems = woodDensity(groundClass.woodAt(centreX, centreZ)) * standTreesPerCell(type);
    // Fourré de couverture — voir `coverBushesFor`. Il se sème là où il n'y
    // a pas de bois, donc il ne peut pas être conditionné aux tiges. Rien
    // au milieu d'une flaque, plus dense sur sa bordure (`poolEdgeGain`).
    const bushLook = coverBushesAt(groundClass, centreX, centreZ, this.theme);
    const bushCover = bushLook.cover;
    const bushStanding = bushCover ? this.theme.surfaces[bushCover]?.standingWater ?? 0 : 0;
    const groundFrom = snowOrigin(this.bubble.frame);
    const bushPool =
      bushStanding > 0
        ? poolShareAt(centreX + groundFrom[0], centreZ + groundFrom[1], bushStanding, this.theme.terrain.poolScaleM)
        : 0;
    const thicket =
      bushPool > 0.5
        ? 0
        : bushLook.density * TREES_PER_CELL * (1 + poolEdgeGain(bushPool) * BUSH_POOL_EDGE_BOOST);
    return { forest, type, stems, bushLook, thicket, expected: stems + thicket };
  }

  /**
   * Part gardée du peuplement d'une tuile (`standThinning.js`), tirée du semis
   * qu'elle attend. Gardée tant que la tuile n'en sait pas plus qu'alors.
   */
  _tileShare(tx, ty) {
    const key = `${tx}/${ty}`;
    const known = this._knowledgeOf({ x: tx, y: ty });
    this._shares ??= new Map();
    const cached = this._shares.get(key);
    if (cached && known <= cached.known + BLIND_EPSILON) return cached.share;
    const frame = this.bubble.frame;
    const composition = this._forestComposition();
    const cellSize = frame.scale / VEGETATION_CELLS;
    const originX = (tx - frame.origin.x) * frame.scale;
    const originZ = (ty - frame.origin.y) * frame.scale;
    let expected = 0;
    for (let cy = 0; cy < VEGETATION_CELLS; cy++) {
      for (let cx = 0; cx < VEGETATION_CELLS; cx++) {
        const cellX = originX + cx * cellSize;
        const cellZ = originZ + cy * cellSize;
        const cell = this._standCell(frame, composition, cellX + cellSize * 0.5, cellZ + cellSize * 0.5);
        expected += Math.min(cell.expected, STAND_CANDIDATES);
      }
    }
    const share = keptShare(expected, MAX_TREES_PER_TILE);
    this._shares.set(key, { known, share });
    return share;
  }

  _build(tile) {
    finishGeneration(this._buildSteps(tile));
  }

  /** Semis d'une tuile, en étapes courtes ; les maillages ne changent qu'à la fin. */
  *_buildSteps(tile) {
    const { bubble, groundClass } = this;
    const frame = bubble.frame;
    if (!frame || !groundClass) return;
    const index = this.roads?.index || null;

    const cellSize = frame.scale / VEGETATION_CELLS;
    const originX = (tile.x - frame.origin.x) * frame.scale;
    const originZ = (tile.y - frame.origin.y) * frame.scale;

    // Prise avant de semer, et retenue pour décider de recommencer plus tard.
    const known = this._knowledgeOf(tile);
    if (known < 1) this._partial.set(tile.key, known);
    else this._partial.delete(tile.key);

    const composition = this._forestComposition();
    // De loin, la strate basse reste faite d'arbustes (voir `understoryStrata`).
    const strata = understoryStrata(this.theme.trees);
    const tree = this._tree;

    const collected = [];
    for (let cy = 0; cy < VEGETATION_CELLS && collected.length < PLACEMENT_HARD_CAP; cy++) {
      for (let cx = 0; cx < VEGETATION_CELLS && collected.length < PLACEMENT_HARD_CAP; cx++) {
        const cellX = originX + cx * cellSize;
        const cellZ = originZ + cy * cellSize;
        const centreX = cellX + cellSize * 0.5;
        const centreZ = cellZ + cellSize * 0.5;
        if (this._beyondReach(cellX, cellZ, cellSize)) continue;

        const { forest, type, stems, bushLook, thicket, expected } = this._standCell(frame, composition, centreX, centreZ);
        if (expected <= 0) continue;

        const share = Math.min(1, expected / STAND_CANDIDATES);
        // L'ourlet : plus de fourré, moins de houppe (voir `EDGE_LOW_GAIN`).
        const edge = groundClass.woodEdgeAt?.(centreX, centreZ) ?? 0;
        const lowPart = edgeLowPart((stems * lowStratumPart(type) + thicket) / expected, edge);
        const variants = forest.variants;
        // Le tapis générique sert au sous-bois d'un peuplement ; une matière
        // qui nomme son propre buisson (lande, maquis) sème le sien à la
        // place — jamais les deux mélangés au hasard de la maille.
        const cellStrata = bushLook.essence ? essenceStrata(bushLook.essence, this.theme.trees) : strata;
        const seed = positionSeed(frame, cellX, cellZ, STAND_SALT);

        for (let i = 0; i < STAND_CANDIDATES; i++) {
          const base = i * STAND_SLOTS;
          if (standDraw(seed, base + SLOT_PRESENCE) >= share) continue;

          const x = cellX + standDraw(seed, base + SLOT_X) * cellSize;
          const z = cellZ + standDraw(seed, base + SLOT_Z) * cellSize;
          // Le bois ne s'arrête pas au bord de la route : c'est ici, pas dans la
          // carte de classes, qu'on refuse l'emprise. Écarter ce candidat n'en
          // déplace aucun autre (voir l'en-tête, décision 1).
          if (groundClass.onWater?.(x, z)) continue;
          if (inCorridor(index, x, z)) continue;

          describeTree(tree, seed, base, type, lowPart, variants, cellStrata, false, this.theme.trees.variants);
          collected.push({
            x,
            z,
            // Un buisson garde sa taille : c'est la houppe qui descend, pas le sol.
            height: tree.height,
            aspect: tree.aspect,
            rotation: tree.rotation,
            variant: tree.variant,
            shade: tree.shade,
            jitter: tree.jitter,
            thin: tree.thin,
            hue: type.tint,
          });
        }
      }
      yield;
    }

    // L'éclaircie suit la part lue entre les tuiles voisines : pas de marche
    // de densité à la frontière. Le plafond ne rogne plus que l'aléa du tirage.
    const shares = new Map();
    let thinning = false;
    let informed = known >= 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const share = this._tileShare(tile.x + dx, tile.y + dy);
        shares.set(`${tile.x + dx}/${tile.y + dy}`, share);
        thinning ||= share < 1;
        informed &&= this._shares.get(`${tile.x + dx}/${tile.y + dy}`).known >= 1;
      }
      yield;
    }
    const shareOf = (tx, ty) => shares.get(`${tx}/${ty}`) ?? 1;
    const thinned = thinning ? collected.filter((p) => p.thin < thinningShareAt(frame, p.x, p.z, shareOf)) : collected;
    const placements = stableStand(
      this._descriptions.get(tile.key),
      thinned,
      MAX_TREES_PER_TILE,
      p => !inCorridor(index, p.x, p.z) && !groundClass.onWater?.(p.x, p.z),
    );
    // Un semis aveugle, chez lui ou chez une voisine, n'engage pas le suivant :
    // la forêt dépendrait sinon de la vitesse du réseau.
    if (informed) this._descriptions.set(tile.key, placements);
    else this._descriptions.delete(tile.key);
    yield;
    yield* this._settleSteps(placements);
    const stand = yield* this._meshSteps(placements, this.material, `vegetation-${tile.key}`, true, false);

    const candidates = yield* this._sowUnderstory(originX, originZ, cellSize, composition, index);
    // Au-delà du plafond, seuls les plus faibles tirages restent : un
    // sous-ensemble du même semis, quel que soit l'ordre de parcours.
    const ceiling = UNDERSTORY_MAX_PER_TILE / candidates.length;
    const understory = ceiling < 1 ? candidates.filter(p => p.thin < ceiling) : candidates;
    yield* this._settleSteps(understory);
    // Pas d'ombre portée : le sous-étage est sous la houppe du peuplement, et
    // la passe d'ombre est l'endroit où un semis de premier plan coûte le plus.
    const under = yield* this._meshSteps(understory, this.understoryMaterial, 'vegetation-understory', false, true);

    this._swap(tile.key, stand);
    this._swap(understoryKey(tile.key), under);
  }

  /** Altitude et teinte des plantes. L'altitude se relit même pour une plante retenue : le sol a pu être terrassé depuis. */
  *_settleSteps(list) {
    const { bubble } = this;
    const { frame } = bubble;
    const { variants } = this.theme.trees;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      item.y = bubble.surfaceElevationAtLocal(item.x, item.z) * bubble.verticalScale;
      item.color = foliageTint(frame, item.hue, item.x, item.z, item.shade, item.jitter);
      if (variants[item.variant]?.turns) {
        const ahead = (randomAt(frame, item.x, item.z, PHENOLOGY_SALT) - 0.5) * PHENOLOGY_SPREAD * 2;
        item.color[0] = clampChannel(item.color[0] * (1 + ahead));
        item.color[1] = clampChannel(item.color[1] * (1 - ahead * 0.25));
        item.color[2] = clampChannel(item.color[2] * (1 - ahead * 0.6));
      }
      if (i % 2000 === 1999) yield;
    }
  }

  /**
   * Représentations communes des semis et des plantations publiées par le
   * compositeur. `thinned` : éclaircies au loin comme le sous-étage, plante par
   * plante autour de l'observateur — la portée de leur semis doit couvrir
   * `UNDERSTORY_FAR_M` plus le pas de relève.
   */
  setPlants(key, placements, { thinned = false } = {}) {
    this._swap(key, thinned
      ? this._instances(placements, this.understoryMaterial, `vegetation-${key}`, true, true)
      : this._instances(placements, this.material, `vegetation-${key}`, true, false, PLANTED_BLOCKS_PER_TILE));
  }

  /**
   * Silhouette d'une variante, fabriquée à sa première plantation : un pays
   * n'en emploie qu'une part, et l'ouverture n'a pas à attendre les autres. Ses
   * trois niveaux de détail sortent du même dessin.
   */
  prototype(variant, detail = 0) {
    if (!this.detailPrototypes[detail][variant]) {
      const { variants, volume } = this.theme.trees;
      treeLevels(variants[variant], variant, volume).forEach((level, index) => {
        const geometry = level.toGeometry(this.THREE);
        if (this._snowLift) {
          const weights = snowLiftWeights(geometry.attributes.position.array, geometry.attributes.normal.array);
          geometry.setAttribute(SNOW_LIFT_ATTRIBUTE, new this.THREE.BufferAttribute(weights, 1));
        }
        this.detailPrototypes[index][variant] = geometry;
      });
    }
    return this.detailPrototypes[detail][variant];
  }

  /**
   * Un `InstancedMesh` par bloc (`VEGETATION_BLOCKS_PER_TILE`) et par silhouette.
   * `thinned` range les instances par poids croissant (`understoryWeight`) :
   * le nombre d'instances dessinées d'un bloc suit alors son point le plus
   * proche, et le shader écarte le reste plante par plante. Un bloc lourd
   * range d'abord ses instances par case (`CELLS_PER_BLOCK`), et l'éclaircie se
   * compte alors case par case. Tout est opaque : l'ordre ne se voit pas.
   */
  _instances(placements, material, name, castShadow, thinned = false, blocks = VEGETATION_BLOCKS_PER_TILE) {
    return finishGeneration(this._meshSteps(placements, material, name, castShadow, thinned, blocks));
  }

  *_meshSteps(placements, material, name, castShadow, thinned, n = VEGETATION_BLOCKS_PER_TILE) {
    const groups = new Map();
    const roads = this.roads;
    const { origin, scale } = this.bubble.frame;
    const snow = this.theme.terrain?.snow ?? null;
    const snowFrom = snow ? snowOrigin(this.bubble.frame) : null;
    const variants = this.theme.trees.variants;
    const bareShare = this.theme.trees.bareShare ?? 0;
    for (const item of placements) {
      if (!variants[item.variant]) continue;
      // Un buisson bas disparaît sous la neige ; arbres et grands buissons dépassent.
      if (snow && snowBuriesAt(snow, snowFrom, item.x, item.y, item.z, item.height)) continue;
      // Sous un pont, seul ce qui tient sous le tablier pousse.
      if (roads?.ceilingAt && item.y + item.height > roads.ceilingAt(item.x, item.z, item.height * item.aspect / 2)) continue;
      // Un nombre plutôt qu'une chaîne : rien à allouer par plante.
      const twin = variants[item.variant].bareTwin;
      const variant = twin !== undefined && randomAt(this.bubble.frame, item.x, item.z, BARE_TWIN_SALT) < bareShare ? twin : item.variant;
      const id = (Math.floor((origin.x + item.x / scale) * n) * 2 ** 20 + Math.floor((origin.y + item.z / scale) * n)) * 64 + variant;
      let group = groups.get(id);
      if (!group) groups.set(id, (group = { variant, list: [] }));
      group.list.push(item);
    }
    const meshes = [];
    for (const { variant, list } of groups.values()) {
      const geometry = this.prototype(variant);
      if (thinned) list.sort((a, b) => understoryWeight(a) - understoryWeight(b));
      const celled = trianglesOf(geometry) * list.length >= CELLED_MIN_TRIANGLES;
      const cells = celled ? this._sortByCell(list, n * CELLS_PER_BLOCK) : null;
      const mesh = new this.THREE.InstancedMesh(geometry, material, list.length);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true; // un bois s'ombre lui-même
      if (castShadow) mesh.customDepthMaterial = thinned ? this.thinnedDepthMaterial : this.depthMaterial;
      list.forEach((item, index) => {
        mesh.setMatrixAt(index, this._compose(item.x, item.y, item.z, item.height, item.aspect, item.rotation));
        this._color.setRGB(item.color[0], item.color[1], item.color[2]);
        mesh.setColorAt(index, this._color);
      });
      mesh.computeBoundingSphere();
      mesh.userData.treeVariant = variant;
      mesh.userData.treeDetail = 0;
      if (cells) {
        const tallest = list.reduce((most, item) => Math.max(most, item.height), 0);
        setInstanceBlocks(mesh, {
          cells,
          slack: TREE_DETAIL_SLACK,
          reach: TREE_WIND_STRENGTH * TREE_ASPECT * TREE_WIND_MAX * tallest + this._snowLayerM,
          rise: this.bubble.materials?.vertexReach?.riseM ?? 0,
        });
        if (thinned) mesh.userData.blocks.ends = mesh.userData.blocks.starts.slice(1);
        drawVisibleInstances(this.THREE, mesh, { maxRanges: CELLED_MAX_RANGES });
      }
      if (thinned) {
        mesh.userData.full = list.length;
        if (this._recountAt) this._recountMesh(mesh, this._recountAt.x, this._recountAt.z);
      }
      if (this._recountAt) this._updateDetail(mesh, this._recountAt.x, this._recountAt.z);
      meshes.push(mesh);
      yield;
    }
    return meshes;
  }

  /**
   * Range des plantes par case du sol, en Z pour que deux cases voisines le
   * soient aussi dans le tampon ; l'ordre reçu tient dans chaque case.
   * @returns {number[]} La case de chaque plante, dans le nouvel ordre.
   */
  _sortByCell(list, perTile) {
    const { origin, scale } = this.bubble.frame;
    const buckets = Array.from({ length: CELLS_PER_BLOCK ** 2 }, () => []);
    for (const item of list) {
      const i = Math.floor((origin.x + item.x / scale) * perTile) & (CELLS_PER_BLOCK - 1);
      const j = Math.floor((origin.y + item.z / scale) * perTile) & (CELLS_PER_BLOCK - 1);
      let cell = 0;
      for (let bit = 0; 1 << bit < CELLS_PER_BLOCK; bit++) cell |= (((i >> bit) & 1) << (2 * bit)) | (((j >> bit) & 1) << (2 * bit + 1));
      buckets[cell].push(item);
    }
    const cells = [];
    buckets.forEach((bucket, cell) => { for (const item of bucket) { list[cells.length] = item; cells.push(cell); } });
    return cells;
  }

  /** Matrice d'une instance : rapport largeur/hauteur variable, sinon deux arbres de même hauteur sont la même image à l'échelle près. */
  _compose(x, y, z, height, aspect, rotation) {
    this._position.set(x, y, z);
    this._quaternion.setFromAxisAngle(this._axis, rotation);
    const lean = randomAt(this.bubble.frame, x, z, LEAN_SALT);
    this._quaternion.multiply(this._lean.setFromAxisAngle(this._leanAxis, lean * lean * TREE_LEAN_MAX));
    const width = height * aspect;
    this._scale.set(width, height, width);
    this._matrix.compose(this._position, this._quaternion, this._scale);
    return this._matrix;
  }

  /**
   * Pose l'observateur de l'éclaircie, et recompte les instances dessinées par
   * bloc s'il s'est assez éloigné. À appeler une fois par image. Ne sème rien,
   * et ne retire jamais une plante à moins de `UNDERSTORY_FULL_M` (du premier
   * seuil de `UNDERSTORY_LIGHT_M` au niveau économe).
   *
   * @param {number} x Position locale de l'observateur.
   * @param {number} z
   * @returns {boolean} vrai si l'éclaircie a été recomptée.
   */
  update(x, z, { force = false } = {}) {
    if (this.disposed || !this.bubble?.frame) return false;
    this.understoryMaterial.userData.understoryObserver.value.set(x, z);
    const last = this._recountAt;
    if (!force && last && Math.hypot(x - last.x, z - last.z) < UNDERSTORY_RECOUNT_M) return false;
    this._recountAt = { x, z };
    for (const meshes of this.meshes.values()) {
      for (const mesh of meshes) {
        if (mesh.userData.full) this._recountMesh(mesh, x, z);
        this._updateDetail(mesh, x, z);
      }
    }
    return true;
  }

  _recountMesh(mesh, x, z) {
    const sphere = mesh.boundingSphere;
    const distance = Math.max(0, Math.hypot(sphere.center.x - x, sphere.center.z - z) - sphere.radius);
    // Une marge : le poids relu par le shader en simple précision peut différer d'un rien.
    // Les seuils en scalaires : appelée par bloc et par image, elle ne doit rien allouer.
    const share = understoryShare(distance, this._understoryM[0], this._understoryM[1]);
    const { blocks } = mesh.userData;
    if (blocks) {
      // Chaque case s'éclaircit seule ; le compte du bloc ne sert plus qu'à l'éteindre.
      mesh.count = share > 0 ? mesh.userData.full : 0;
      mesh.visible = mesh.count > 0;
      this._recountCells(blocks, mesh.instanceMatrix.array, x, z);
      return;
    }
    mesh.count = share > 0 ? Math.min(mesh.userData.full, Math.ceil(mesh.userData.full * (share + 0.02))) : 0;
    mesh.visible = mesh.count > 0;
  }

  /** Fin de chaque case à sa part d'éclaircie, comptée au plus près que l'observateur atteindra avant le prochain compte. */
  _recountCells({ starts, ends, boxes }, matrices, x, z) {
    for (let b = 0; b < ends.length; b++) {
      const dx = Math.max(0, boxes[b * 6] - x, x - boxes[b * 6 + 3]);
      const dz = Math.max(0, boxes[b * 6 + 2] - z, z - boxes[b * 6 + 5]);
      const share = understoryShare(Math.max(0, Math.sqrt(dx * dx + dz * dz) - UNDERSTORY_RECOUNT_M), this._understoryM[0], this._understoryM[1]);
      ends[b] = share >= 1 ? starts[b + 1] : share > 0 ? weightEnd(matrices, starts[b], starts[b + 1], share + 0.001) : starts[b];
    }
  }

  _updateDetail(mesh, x, z) {
    const sphere = mesh.boundingSphere;
    const distance = Math.max(0, Math.hypot(sphere.center.x - x, sphere.center.z - z) - sphere.radius);
    const detail = vegetationDetail(distance, mesh.userData.treeDetail, this._detailM);
    mesh.userData.treeDetail = detail;
    mesh.geometry = this.prototype(mesh.userData.treeVariant, detail);
  }

  /**
   * Candidats du sous-étage d'une tuile, sur la grille du peuplement mais avec
   * leurs propres tirages (`UNDERSTORY_SALT`).
   */
  *_sowUnderstory(originX, originZ, cellSize, composition, index) {
    const { groundClass } = this;
    const { frame } = this.bubble;
    // De près, le tapis du sol s'ouvre : ronce, buisson bas.
    const strata = understoryStrata(this.theme.trees, true);
    const tree = this._tree;
    const out = [];
    for (let cy = 0; cy < VEGETATION_CELLS; cy++) {
      for (let cx = 0; cx < VEGETATION_CELLS; cx++) {
        const cellX = originX + cx * cellSize;
        const cellZ = originZ + cy * cellSize;
        const centreX = cellX + cellSize * 0.5;
        const centreZ = cellZ + cellSize * 0.5;
        if (this._beyondReach(cellX, cellZ, cellSize)) continue;

        const forest = groveAt(frame, composition, centreX, centreZ, this._altitudeAt);
        const type = forest.type;
        const stems = woodDensity(groundClass.woodAt(centreX, centreZ)) *
          thicketPerCell(thicketDensityFor(type), cellSize);
        // Même refus au milieu d'une flaque, même bordure plus dense que le
        // fourré du peuplement (voir `_build`).
        const thickLook = coverBushesAt(groundClass, centreX, centreZ, this.theme);
        const thickCover = thickLook.cover;
        const thickStanding = thickCover ? this.theme.surfaces[thickCover]?.standingWater ?? 0 : 0;
        const groundFrom = snowOrigin(this.bubble.frame);
        const thickPool =
          thickStanding > 0
            ? poolShareAt(centreX + groundFrom[0], centreZ + groundFrom[1], thickStanding, this.theme.terrain.poolScaleM)
            : 0;
        const thick =
          thickPool > 0.5
            ? 0
            : thickLook.density * thicketPerCell(1, cellSize) * (1 + poolEdgeGain(thickPool) * BUSH_POOL_EDGE_BOOST);
        const expected = stems + thick;
        if (expected <= 0) continue;

        const share = Math.min(1, expected / UNDERSTORY_CANDIDATES);
        const cellStrata = thickLook.essence ? essenceStrata(thickLook.essence, this.theme.trees) : strata;
        const seed = positionSeed(frame, cellX, cellZ, UNDERSTORY_SALT);

        for (let i = 0; i < UNDERSTORY_CANDIDATES; i++) {
          const slot = i * STAND_SLOTS;
          if (standDraw(seed, slot + SLOT_PRESENCE) >= share) continue;
          const x = cellX + standDraw(seed, slot + SLOT_X) * cellSize;
          const z = cellZ + standDraw(seed, slot + SLOT_Z) * cellSize;
          if (groundClass.onWater?.(x, z)) continue;
          if (inCorridor(index, x, z)) continue;

          describeTree(tree, seed, slot, type, 1, null, cellStrata, true, this.theme.trees.variants);
          out.push({
            x, z,
            height: tree.height,
            aspect: tree.aspect,
            rotation: tree.rotation,
            variant: tree.variant,
            shade: tree.shade,
            jitter: tree.jitter,
            thin: tree.thin,
            hue: type.tint,
          });
        }
      }
      yield;
    }
    return out;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.queue.length = 0;
    this._planted.clear();
    this._partial.clear();
    this._stale.clear();
    for (const meshes of this.meshes.values()) {
      for (const mesh of meshes) {
        this.group.remove(mesh);
        mesh.dispose();
      }
    }
    this.meshes.clear();
    this._descriptions.clear();
    this.scene.remove(this.group);
    for (const geometries of this.detailPrototypes) for (const geometry of geometries) geometry?.dispose();
    this.material.dispose();
    this.understoryMaterial.dispose();
    this.depthMaterial.dispose();
    this.thinnedDepthMaterial.dispose();
  }
}
