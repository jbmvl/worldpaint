/*
 * decorReach — les distances qui règlent l'apparition du décor.
 *
 * Le décor se refait d'un bloc, toutes couches ensemble, à chaque pas de
 * `DECOR_STEP_M` de l'observateur (`worldComposer`). Ce qui est peint à moins
 * de `NEAR_M` ne doit pas changer à la relève : chaque couche construit donc
 * son détail sur au moins `DECOR_STABLE_RADIUS_M` autour du point de
 * reconstruction, et un plafond ne retire jamais rien en deçà. La même donnée
 * reconstruite deux fois donnant le même résultat, la relève y est invisible.
 *
 * En ville, le détail se resserre : son rayon s'arrête là où le cumul des murs
 * bâtis autour du point de reconstruction atteint `DETAIL_WALL_BUDGET_M`
 * (`budgetedRadius`), et en rase campagne il garde toute sa portée. Le pas de
 * relève et la zone stable se resserrent avec lui, dans les mêmes proportions
 * (`decorStepFor`) : l'observateur ne s'approche jamais du bord du détail.
 */

/** Zone proche : ce qui y est peint ne se repeint pas. */
export const NEAR_M = 500;
/** Déplacement de l'observateur avant de refaire le décor. */
export const DECOR_STEP_M = 250;
/** Portée minimale du détail de chaque couche (marge de 50 m pour l'observateur qui avance pendant la relève). */
export const DECOR_STABLE_RADIUS_M = NEAR_M + DECOR_STEP_M + 50;

/** Au-delà de cette distance d'un bloc boisé, son sous-étage ne montre plus rien, en mètres. */
export const UNDERSTORY_FAR_M = 250;

/** Marge de la zone stable pour l'observateur qui avance pendant la relève, en mètres. */
const RELIEF_MARGIN_M = DECOR_STABLE_RADIUS_M - NEAR_M - DECOR_STEP_M;

/**
 * Longueur de murs bâtis que le détail s'autorise autour de l'observateur, en
 * mètres : un centre-ville l'atteint en quelques centaines de mètres, un
 * village jamais.
 */
export const DETAIL_WALL_BUDGET_M = 60000;
/** Largeur des couronnes où les murs sont comptés, et pas du rayon qui en sort. */
export const DETAIL_RING_M = 50;
/** Rayon en deçà duquel le budget ne resserre plus le détail, si dense que soit le lieu. */
export const DETAIL_MIN_RADIUS_M = 300;

/**
 * Rayon du détail que le budget de murs autorise : le bord intérieur de la
 * couronne où le cumul le dépasse, jamais moins que `DETAIL_MIN_RADIUS_M`.
 *
 * @param {number[]} rings Longueur de murs par couronne de `DETAIL_RING_M`, de
 *        la plus proche à la plus lointaine (`wallLengthsByDistance`).
 * @param {number} [budget] `Infinity` ou zéro : aucun resserrement.
 * @returns {number} Rayon en mètres, `Infinity` si le budget n'est pas atteint.
 */
export function budgetedRadius(rings, budget = DETAIL_WALL_BUDGET_M) {
  if (!(budget > 0) || !Number.isFinite(budget)) return Infinity;
  let walls = 0;
  for (let i = 0; i < rings.length; i++) {
    walls += rings[i] || 0;
    if (walls > budget) return Math.max(DETAIL_MIN_RADIUS_M, i * DETAIL_RING_M);
  }
  return Infinity;
}

/**
 * Pas de relève d'un détail de rayon `radius` : celui qui garde entre le
 * rayon, la zone stable et le pas les proportions de `DECOR_STABLE_RADIUS_M`,
 * `NEAR_M` et `DECOR_STEP_M`. Jamais plus long que `DECOR_STEP_M`.
 */
export function decorStepFor(radius) {
  if (!(radius < DECOR_STABLE_RADIUS_M)) return DECOR_STEP_M;
  // Une portée plus courte que deux couronnes : la moitié du rayon, pour ne jamais en sortir.
  return Math.max(Math.min(DETAIL_RING_M, radius / 2), (radius - RELIEF_MARGIN_M) * DECOR_STEP_M / (NEAR_M + DECOR_STEP_M));
}

/**
 * Distance de la caméra au-delà de laquelle une famille d'objets ne se dessine
 * plus, ou plus que par sa forme simple, en mètres. C'est le seul réglage du
 * lointain de ces familles ; la portée bâtie s'en déduit (`farReach`).
 */
export const FAR_VISIBLE_M = {
  /** Clôtures de jardin. Les buissons, eux, vont jusqu'au bout de la portée. */
  gardens: 110,
  /** Trottoirs, bordures et caniveaux : au-delà, le sol peint. Jamais moins que `gardens`, qui lit leur emprise. */
  streets: 120,
  /** Tables de terrasse. */
  terraces: 130,
  /** Petit mobilier (`FAR_SUNK_ITEMS`). */
  smallItems: 110,
  /** Encadrements et meneaux ; la vitre, les volets et la porte restent. */
  windowFrames: 120,
};

/**
 * Rayon posé d'une famille autour du point de reconstruction : sa distance
 * visible, plus ce que l'observateur parcourt avant la relève suivante. Ce
 * qu'une relève ajoute ou retire est donc toujours au-delà du visible.
 *
 * Réservé aux listes reposées entières à chaque relève. Ce qu'un lot bâtit une
 * fois pour toutes se bâtit complet, si loin qu'il soit : c'est son maillage
 * qui ne se dessine pas au-delà (`visibleM`).
 *
 * @param {keyof FAR_VISIBLE_M} family
 * @param {Object|null} [bubble]
 */
export function farReach(family, bubble) {
  const reach = shownRadius(DECOR_STABLE_RADIUS_M, bubble);
  return Math.min(reach, FAR_VISIBLE_M[family] + decorStepFor(reach) + RELIEF_MARGIN_M);
}

/** Marge du terrain, des tuiles vectorielles et du sol autour de la portée : facteur, puis mètres. */
export const REACH_MARGIN = 1.25;
export const REACH_MARGIN_M = 60;

/**
 * Ce que les voies lisent au-delà de ce qui est montré, en mètres, au plus.
 * Profils en long, coutures et carrefours se calculent de proche en proche :
 * bâtis sur la seule portée, ils changeraient au bord avec l'observateur.
 */
export const LINE_CONTEXT_M = 150;

/**
 * Marge de lecture des voies autour de la portée : jamais plus que ce que la
 * marge du terrain charge déjà. Sans portée, tout le bloc est lu : aucune.
 */
export function lineContext(bubble) {
  const reach = bubble?.decorReachMeters ?? bubble?.reachMeters;
  return Number.isFinite(reach) && reach > 0 ? Math.min(LINE_CONTEXT_M, reach * (REACH_MARGIN - 1) + REACH_MARGIN_M) : 0;
}

/** Ce qu'une couche lit autour d'un lot, en mètres : la marge de construction, et celle des voisins qu'elle consulte. */
const LOT_CONTEXT_M = 120;

/**
 * Rayon d'une couche, plafonné à la portée du monde (`createWorld({ reach })`,
 * `setReach`) et au rayon du budget de murs. Sans portée, ou face à une bulle qui n'en déclare pas,
 * le rayon propre de la couche reste intact : la portée ne rallonge jamais rien.
 * Une relève partielle lit au-delà de son lot, dont les prédicats font le tri.
 *
 * @param {number} radius Rayon propre de la couche, en mètres.
 * @param {{reachMeters?: number, decorReachMeters?: number}|null} [bubble]
 */
export function reachedRadius(radius, bubble) {
  if (bubble?.lot) return Math.min(radius, bubble.lot.radius + LOT_CONTEXT_M);
  return shownRadius(radius, bubble);
}

/** `reachedRadius` sans la marge de lecture d'un lot : ce qui est montré. */
function shownRadius(radius, bubble) {
  const reach = bubble?.decorReachMeters ?? bubble?.reachMeters;
  return Number.isFinite(reach) && reach > 0 ? Math.min(radius, reach) : radius;
}
