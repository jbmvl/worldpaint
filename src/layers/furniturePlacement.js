/*
 * furniturePlacement — où va le mobilier, et pourquoi. Tout ce fichier est
 * pur, testable sans navigateur.
 *
 * Deux régimes : position réelle (le mobilier suit une géométrie OSM
 * effectivement servie) et position plausible (l'objet n'est pas dans les
 * tuiles — schéma OpenMapTiles, qui ne porte ni `barrier=hedge`,
 * `highway=street_lamp`, `power=tower`, `traffic_sign` ni
 * `highway=milestone` — mais sa présence se déduit de ce qui l'est).
 *
 * Le second régime doit être déterministe et ancré au sol : toutes les
 * graines dérivent d'une position au sol (`core/groundSeed.js`), tous
 * les espacements se comptent depuis le premier sommet de la ligne d'origine
 * (pas depuis le tronçon découpé, qui bouge avec l'observateur).
 */

import { CROP_KINDS, CROP_ID_STEP } from '../core/cropKinds.js';
import { cellRandomAt, randomAt, randomStream } from '../core/groundSeed.js';
import { HERD_KINDS, cropForFarming, plantationForFarming, sharesFor } from '../core/regionInterpretation.js';

export { CROP_KINDS, CROP_ID_STEP };

/**
 * Répartit des points à pas constant le long d'une polyligne ré-échantillonnée.
 * `startDistance` est comptée depuis le dernier nœud d'ancrage (voir
 * `roadGraph.js`), pas depuis le tronçon découpé qui bouge avec l'observateur.
 *
 * @param {Array<{x:number,z:number,distance:number}>} path
 * @param {number} spacing  Écartement, en mètres.
 * @param {Object} [options]
 * @param {number} [options.startDistance] Décalage d'origine, en mètres.
 * @param {number} [options.phase] Décalage supplémentaire, en mètres.
 * @param {number} [options.margin] Marge morte aux deux bouts, en mètres.
 * @returns {Array<{x:number,z:number,tx:number,tz:number,distance:number,index:number}>}
 *          `distance` se compte dans le tronçon, `index` est le rang absolu —
 *          c'est lui qui doit servir à alterner un côté et l'autre.
 */
export function spacedAlongPath(path, spacing, { startDistance = 0, phase = 0, margin = 0 } = {}) {
  const out = [];
  if (!Array.isArray(path) || path.length < 2 || spacing <= 0) return out;

  const total = path[path.length - 1].distance;
  const first = Math.ceil((startDistance + phase + margin) / spacing);
  const last = Math.floor((startDistance + total - margin) / spacing);

  let cursor = 1;
  for (let n = first; n <= last; n++) {
    const target = n * spacing - startDistance - phase;
    while (cursor < path.length - 1 && path[cursor].distance < target) cursor++;

    const a = path[cursor - 1];
    const b = path[cursor];
    const span = b.distance - a.distance || 1;
    const t = Math.min(1, Math.max(0, (target - a.distance) / span));

    let tx = b.x - a.x;
    let tz = b.z - a.z;
    const length = Math.hypot(tx, tz) || 1;
    out.push({
      x: a.x + tx * t,
      z: a.z + tz * t,
      tx: tx / length,
      tz: tz / length,
      distance: target,
      index: n,
      // La ligne d'où l'objet sort, pour ce qui a un tableau par ligne à lire
      // (la plate-forme, la courbure) : le pas du tracé n'étant pas constant,
      // elle ne se retrouve pas en divisant une distance.
      row: t < 0.5 ? cursor - 1 : cursor,
      fromRow: cursor - 1,
      t,
    });
  }
  return out;
}

/**
 * Vrai si un segment de contour longe le bord de sa tuile (les polygones
 * d'occupation du sol sont tranchés à chaque frontière, sinon on dessinerait
 * une haie sur des limites qui n'existent pas). Test en longitude/latitude,
 * avant toute projection, là où la frontière est une droite exacte.
 *
 * @param {number[]} a Point `[lng, lat]`.
 * @param {number[]} b
 * @param {{west:number,east:number,north:number,south:number}} bounds
 * @param {number} [tolerance] Part de la tuile tolérée (1/4096 = un pas de la
 *        grille interne du format MVT).
 */
export function isTileEdgeSegment(a, b, bounds, tolerance = 1.5 / 4096) {
  if (!bounds) return false;
  const spanLng = Math.abs(bounds.east - bounds.west);
  const spanLat = Math.abs(bounds.north - bounds.south);
  const epsLng = spanLng * tolerance;
  const epsLat = spanLat * tolerance;

  const onLng = (value) =>
    Math.abs(value - bounds.west) <= epsLng || Math.abs(value - bounds.east) <= epsLng;
  const onLat = (value) =>
    Math.abs(value - bounds.north) <= epsLat || Math.abs(value - bounds.south) <= epsLat;

  return (onLng(a[0]) && onLng(b[0])) || (onLat(a[1]) && onLat(b[1]));
}

/**
 * Découpe un anneau en tronçons de contour réel, en retirant les bords de
 * découpe. Un anneau qui n'en porte aucun ressort d'un seul tenant, refermé.
 *
 * @param {Array<number[]>} ring Anneau GeoJSON `[[lng, lat], …]`.
 * @param {Object} bounds Emprise de la tuile (`tileBounds`).
 * @param {number} [minPoints]
 * @returns {Array<Array<number[]>>}
 */
export function realBoundaryRuns(ring, bounds, minPoints = 2) {
  if (!Array.isArray(ring) || ring.length < 2) return [];

  const runs = [];
  let current = null;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    if (isTileEdgeSegment(a, b, bounds)) {
      current = null;
      continue;
    }
    if (!current) {
      current = [a];
      runs.push(current);
    }
    current.push(b);
  }

  return runs.filter((run) => run.length >= minPoints);
}

/**
 * Le traitement de contour par défaut : le bocage français, et le repli de
 * tout pays qu'on ne connaît pas.
 *
 * Ce sont **exactement** les seuils qui étaient écrits en dur dans
 * `boundaryFurnitureFor` : sans région, rien ne change.
 *
 * - `stoneSlope` — pente à partir de laquelle on bâtit un mur plutôt que de
 *   clore. `stoneSlopeTilled` est la même pour une terre travaillée et pour la
 *   roche affleurante, où la pierre est déjà là : elle sort plus tôt ;
 * - `plough` et `pasture` — parts cumulées (voir `pickShare`), `null` valant
 *   « rien du tout », qui est le cas le plus fréquent en openfield ;
 * - `roadside` — part des portions de route hors agglomération qui portent une
 *   haie de bas-côté (`verge`), une haie de bocage (`hedge`) et un muret
 *   de pierre sèche par côté (`wall`, nul s'il est absent) : ce qui borde une
 *   route suit le pays comme ce qui borde une parcelle.
 */
export const DEFAULT_BOUNDARY_MIX = {
  stoneSlope: 0.2,
  stoneSlopeTilled: 0.12,
  plough: [['hedge', 0.62], [null, 0.38]],
  pasture: [['hedge', 0.2], ['woodFence', 0.38], ['barbedWire', 0.42]],
  roadside: { verge: 0.34, hedge: 0.5 },
};

/**
 * Comment on borne un champ, par style de limite (`boundaryForMatrix`).
 *
 * C'est la trame du paysage agraire, et elle se lit de plus loin que la
 * couleur d'un mur : un bocage compartimente l'horizon en chambres de deux
 * cents mètres, un openfield le laisse filer, une terrasse le raye de lignes
 * de pierre. Tant que toutes les limites portaient la même haie, une plaine
 * castillane était un bocage normand jauni.
 *
 * Ce qui décide, dans l'ordre : la pierre est là où le sol en donne — pente,
 * causse, karst —, la haie vive là où il pleut et où l'élevage est ancien, le
 * bois là où la forêt est proche, et le rien partout où la terre est trop
 * grande ou trop pauvre pour qu'on la clôture.
 *
 * Un style absent retombe sur le bocage par défaut.
 */
export const BOUNDARY_MIXES = {
  bocage: DEFAULT_BOUNDARY_MIX,
  // Openfield : la plaine polonaise ou beauceronne ne se compartimente pas.
  openfield: {
    stoneSlope: 0.24,
    stoneSlopeTilled: 0.2,
    plough: [[null, 0.82], ['hedge', 0.18]],
    pasture: [['barbedWire', 0.5], ['woodFence', 0.3], [null, 0.15], ['hedge', 0.05]],
    roadside: { verge: 0.06, hedge: 0.1 },
  },
  // Openfield du Midi : aussi ouvert, mais rien n'y entretient une haie
  // vive ; la pierre épierrée borde ce qui est borné.
  dry_openfield: {
    stoneSlope: 0.24,
    stoneSlopeTilled: 0.2,
    plough: [[null, 0.82], ['dryStoneWall', 0.18]],
    pasture: [['barbedWire', 0.5], ['woodFence', 0.3], [null, 0.15], ['dryStoneWall', 0.05]],
    roadside: { verge: 0, hedge: 0, wall: 0.2 },
  },
  // Terrasses, causses, Connemara : la pierre sort du premier pli de terrain,
  // et elle est partout.
  drystone: {
    stoneSlope: 0.05,
    stoneSlopeTilled: 0.04,
    // Aucune haie : sur un causse, elle ferait un bocage.
    plough: [['dryStoneWall', 0.5], [null, 0.5]],
    pasture: [['dryStoneWall', 0.6], ['barbedWire', 0.25], [null, 0.15]],
    roadside: { verge: 0, hedge: 0, wall: 0.55 },
  },
  // Là où le bois est la matière la moins chère, on clôt en bois.
  wood_fence: {
    stoneSlope: 0.28,
    stoneSlopeTilled: 0.24,
    plough: [[null, 0.75], ['hedge', 0.25]],
    pasture: [['woodFence', 0.6], ['barbedWire', 0.25], [null, 0.15]],
    roadside: { verge: 0.1, hedge: 0.1 },
  },
  // Une parcelle qu'on ne clôt pas, parce qu'il n'y a rien à retenir dedans.
  none: {
    stoneSlope: 0.12,
    stoneSlopeTilled: 0.1,
    plough: [[null, 0.85], ['dryStoneWall', 0.15]],
    pasture: [[null, 0.6], ['barbedWire', 0.25], ['dryStoneWall', 0.15]],
    roadside: { verge: 0, hedge: 0, wall: 0.1 },
  },
};


/**
 * Traitement de contour d'une parcelle, d'après ses attributs OpenMapTiles.
 * Suit le paysage agraire réel : bocage sur les labours, clôture sur les
 * pâtures, muret là où le terrain est accidenté (`steepness`). Et là où le
 * pays le veut : le partage lui-même change d'un style à l'autre, voir
 * `BOUNDARY_MIXES`. Sans région, c'est le bocage français à la valeur près.
 *
 * @param {Object} properties Attributs de l'entité.
 * @param {Object} [context]
 * @param {number} [context.steepness] Pente moyenne alentour, en pente relative.
 * @param {number} [context.variant]   Tirage dans [0, 1[ attaché au lieu.
 * @param {string|null} [context.boundary] Style de limite (`boundaryForMatrix`).
 * @returns {string|null} clé de `FURNITURE_PROFILES`, ou `null`.
 */
export function boundaryFurnitureFor(
  properties = {},
  { steepness = 0, variant = 0, crop = null, boundary = null } = {}
) {
  const klass = properties.class;
  const subclass = properties.subclass;
  const mix = (boundary && BOUNDARY_MIXES[boundary]) || DEFAULT_BOUNDARY_MIX;

  // Rocher, éboulis : la pierre y est, mais rien à clore.
  if (klass === 'rock' || klass === 'wood' || klass === 'wetland' || klass === 'sand' || klass === 'ice') return null;

  const isFarmland = klass === 'farmland';
  const isGrass = klass === 'grass' || subclass === 'meadow' || subclass === 'grassland';
  if (!isFarmland && !isGrass) return null;

  // Passé cette pente, la clôture cède la place au mur : c'est le paysage de
  // terrasses et de parcellaire de montagne. Où elle se situe est une affaire
  // de pays — sur un causse ou dans les Cyclades, la pierre sort du premier
  // pli de terrain.
  if (steepness > mix.stoneSlope) return 'dryStoneWall';

  if (isFarmland) {
    if (steepness > mix.stoneSlopeTilled) return 'dryStoneWall';
    // Une parcelle en culture ne se clôt pas (le blé, le maïs ne s'échappent pas).
    if (crop && crop !== 'plough') return null;
    return pickShare(mix.plough, variant);
  }

  return pickShare(mix.pasture, variant);
}

/**
 * L'assolement par défaut : celui de la France, et le repli de tout lieu sans
 * région. Parts cumulées dans l'ordre.
 *
 * C'étaient les seuils écrits en dur dans `cropFor` ; le colza y a pris sa
 * part depuis, parce qu'une plaine céréalière française en porte autant que de
 * tournesol. La lavande, elle, n'y est pas : c'est une culture de pays, pas un
 * repli.
 */
export const DEFAULT_CROP_MIX = [
  ['wheat', 0.3],
  ['plough', 0.16],
  ['maize', 0.14],
  ['rapeseed', 0.12],
  ['sunflower', 0.1],
  ['vineyard', 0.08],
  ['orchard', 0.06],
  ['plough', 0.04],
];


/**
 * Tire une valeur dans une table de parts cumulées. Fonction pure.
 *
 * Deux tables l'utilisent — l'assolement d'un champ et le traitement de sa
 * limite — écrites de la même façon pour la même raison : des choix qu'on
 * relit pays par pays, sans démêler une cascade de conditions.
 *
 * @param {Array<[*, number]>} mix Parts cumulées, dans l'ordre.
 * @param {number} variant Tirage dans [0, 1[ attaché au lieu.
 */
export function pickShare(mix, variant) {
  let sum = 0;
  for (const [value, share] of mix) {
    sum += share;
    if (variant < sum) return value;
  }
  return mix[mix.length - 1][0];
}

/**
 * Ce qui pousse dans un champ, d'après ses attributs, un tirage de parcelle et
 * l'assolement du pays. Le schéma OpenMapTiles ne dit jamais la culture (sauf
 * verger, vigne, pépinière) : le reste est déduit.
 *
 * Ce que dit la donnée passe avant le pays : une vigne cartographiée reste une
 * vigne, où qu'elle soit. Le pays ne décide que de ce qu'on ignore.
 *
 * L'assolement arrive en clair — la liste `farming` d'un dossier de région,
 * ordonnée du plus répandu au moins répandu — et ses parts se déduisent du rang
 * (`sharesFor`). Il n'y a pas de table intermédiaire : ce qui pousse dans un
 * pays est écrit dans le pays.
 *
 * @param {Object} properties
 * @param {number} variant Tirage dans [0, 1[ attaché à la parcelle.
 * @param {string[]|null} [farming] Assolement du pays (`region.farming`).
 * @returns {'wheat'|'maize'|'sunflower'|'vineyard'|'orchard'|'plough'|'lavender'|'rapeseed'|null}
 */
export function cropFor(properties = {}, variant = 0, farming = null) {
  const stated = statedCrop(properties);
  if (stated) return stated;
  if (properties.class !== 'farmland') return null;

  const mix = farming?.length
    ? sharesFor(farming).map(([word, share]) => [cropForFarming(word), share])
    : DEFAULT_CROP_MIX;
  return pickShare(mix, variant);
}

/** Culture que la donnée nomme (vigne, verger), sans tirage, ou `null`. Fonction pure. */
export function statedCrop(properties = {}) {
  const subclass = properties.subclass;
  if (subclass === 'vineyard') return 'vineyard';
  if (subclass === 'orchard' || subclass === 'plant_nursery') return 'orchard';
  return null;
}

/**
 * Mot d'assolement retenu pour un champ, tiré comme `cropFor` (même parts,
 * mêmes rangs) mais rendu **avant** sa traduction en culture de `CROP_KINDS`.
 *
 * Sert aux mots que l'assolement porte sans que `CROP_KINDS` sache les
 * peindre — la serre, qui n'est pas une texture mais une structure posée sur
 * la parcelle (`furniture/parcels.js`). `null` hors champ cultivé ou pays sans
 * assolement écrit.
 *
 * Fonction pure.
 */
export function farmingWordFor(properties = {}, variant = 0, farming = null) {
  const klass = properties.class;
  const subclass = properties.subclass;
  if (subclass === 'vineyard' || subclass === 'orchard' || subclass === 'plant_nursery') return null;
  if (klass !== 'farmland' || !farming?.length) return null;
  return pickShare(sharesFor(farming), variant);
}

/** Arbre d'un verger dont le pays ne dit pas l'espèce. */
export const DEFAULT_ORCHARD_PLANTATION = 'treeApple';

/**
 * Arbre planté dans un verger : tiré parmi les mots de verger de l'assolement
 * (olivier, amandier, agrume…), aux parts de leur rang entre eux. Un verger
 * relevé par la carte n'en dit pas l'espèce ; le pays la donne.
 *
 * Fonction pure.
 *
 * @param {string[]|null} farming Assolement du pays (`region.farming`).
 * @param {number} variant Tirage dans [0, 1[ attaché à la parcelle.
 */
export function orchardPlantationFor(farming, variant) {
  const words = (farming ?? []).filter((word) => plantationForFarming(word));
  if (!words.length) return DEFAULT_ORCHARD_PLANTATION;
  return plantationForFarming(pickShare(sharesFor(words), variant));
}

/**
 * Cultures semées en rangs visibles, donc balayées et non semées en vrac.
 *
 * La lavande y est pour la même raison que la vigne : de loin c'est une
 * teinte (`cropAlbedo`), de près ce sont des lignes de petites haies, pas un
 * semis dru — c'est le rang qui la fait reconnaître, pas le buisson isolé.
 *
 * La serre n'est pas un semis du tout : c'est une structure. Elle emprunte le
 * même passage parce qu'un maraîchage sous serre couvre la parcelle de
 * tunnels côte à côte, sur le même principe géométrique qu'un rang de vigne —
 * un balayage le long du plus long côté, coupé aux vraies limites du champ.
 */
export const ROW_CROPS = new Set(['vineyard', 'orchard', 'lavender', 'greenhouse']);

/**
 * États d'une culture entre deux saisons (chaume, levée, résidus) : chacun a
 * son identifiant, donc son albédo et ses tiges, mais reste la culture de sa
 * parcelle pour qui raisonne en culture (`cropOf`) — clôture, serre,
 * tracteur, étiquette. Seul un thème qui les nomme dans `cropStages` les peint.
 */
export const CROP_STAGE_OF = {
  wheatStubble: 'wheat',
  wheatSprouts: 'wheat',
  sunflowerResidue: 'sunflower',
};

/** Identifiant d'une culture dans la carte, ou 0. Fonction pure. */
export function cropId(crop) {
  const index = CROP_KINDS.indexOf(crop);
  return index < 0 ? 0 : index + 1;
}

/** Culture de chaque octet du canal vert : lue à chaque point semé, elle ne se recalcule pas. */
const CROP_OF_GREEN = Array.from({ length: 256 }, (_, green) => CROP_KINDS[Math.round(green / CROP_ID_STEP) - 1] || null);

/** Culture ou état de culture porté par un octet du canal vert, ou `null`. Fonction pure. */
export function cropFromId(green) {
  return CROP_OF_GREEN[green] ?? null;
}

/** La culture d'une parcelle, état de saison ôté (`CROP_STAGE_OF`). Fonction pure. */
export function cropOf(kind) {
  return CROP_STAGE_OF[kind] ?? kind;
}

/**
 * L'état d'une culture selon la saison du thème : `stages` associe à une
 * culture des parts cumulées d'états (la culture elle-même en est un). Une
 * culture absente, ou un thème sans `cropStages`, garde sa culture. Fonction pure.
 *
 * @param {string|null} crop Culture tirée par `cropFor`.
 * @param {number} variant Tirage dans [0, 1[ attaché à la parcelle, distinct de celui de `cropFor`.
 * @param {Object<string, Array<[string, number]>>|null} [stages] Tranche `theme.cropStages`.
 */
export function cropStageFor(crop, variant, stages = null) {
  const mix = crop ? stages?.[crop] : null;
  return mix?.length ? pickShare(mix, variant) : crop;
}

/**
 * Ce qui se voit sur une parcelle, tiré de sa seule forme : la carte des
 * cultures et le mobilier l'appellent tous deux, et disent la même chose. Le
 * mobilier ne le relit pas dans la carte, où un polygone peint par-dessus
 * (verger au milieu d'un grand champ) répondrait à la place de la parcelle.
 *
 * @param {{x:number,z:number}} centre `ringCentroid` de l'anneau extérieur.
 */
export function parcelCropLook(frame, properties, centre, farming, stages) {
  const crop = cropFor(properties, randomAt(frame, centre.x, centre.z, 43), farming);
  return cropStageFor(crop, randomAt(frame, centre.x, centre.z, 44), stages);
}

/**
 * Ce qui se sème à l'intérieur d'une parcelle. Densités volontairement
 * basses (un décor procédural surcharge facilement). `herd` sème du
 * troupeau, qui se regroupe (voir `clusterInRing`) plutôt que se répartir.
 *
 * @returns {{item:string, perHectare:number}|null}
 */
export function scatterFurnitureFor(properties = {}, { crop = null, look = null, pumpkins = null } = {}) {
  const klass = properties.class;
  const subclass = properties.subclass;

  // Citrouilles de saison (`theme.furniture.pumpkins`) : sur ce qui se voit au
  // ras du sol, dans une petite parcelle (`maxHa`), et seulement au bord de la
  // route (`roadsideM`), où on les voit et où on les vend.
  if (pumpkins && klass === 'farmland' && pumpkins.looks.includes(look)) {
    return {
      item: 'pumpkin',
      perHectare: pumpkins.perHectare,
      maxHa: pumpkins.maxHa,
      perParcel: pumpkins.perParcel,
      roadsideM: pumpkins.roadsideM,
    };
  }
  if (klass === 'farmland' || crop) {
    // Un champ en culture n'a rien à semer par-dessus (couvert par `cropLayer`).
    if (crop && crop !== 'plough') return null;
    return { item: 'hay', perHectare: 0.4 };
  }
  // Pâture : c'est du bétail qu'on y attend, pas des bosquets.
  //
  // La densité a été relevée de 1,1 à 2,4 bêtes à l'hectare — au-dessus du
  // chargement réel d'une prairie laitière, et c'est voulu : les bêtes sont
  // groupées (`clusterInRing`), donc un pré n'en montre qu'une poignée au
  // même endroit, et la bulle n'en offre que 700 mètres. À 1,1, un bocage
  // entier ne portait qu'une trentaine de bêtes réparties sur une centaine de
  // parcelles : la moitié des prés étaient vides.
  if (klass === 'grass' || subclass === 'meadow' || subclass === 'grassland') {
    return { item: 'herd', perHectare: 2.4 };
  }
  // Bois : du bois de coupe, rangé en lisière. La densité se compte à
  // l'hectare comme le reste, mais l'ourlet en écarte l'essentiel (voir
  // `WOOD_PILE_EDGE_MIN`) — un massif compact en porte donc proportionnellement
  // moins qu'un bosquet, ce qui est juste : le tas est au bord, pas au milieu.
  if (klass === 'wood') {
    // Pseudo-objet, comme `herd` : la couche en tire deux choses, le bois rangé
    // en lisière et ce qui vit dedans. La densité annoncée est celle des tas.
    return { item: 'woodland', perHectare: 0.8 };
  }
  return null;
}

/**
 * Part de lisière (`groundClassMap.woodEdgeAt`) en deçà de laquelle on
 * n'empile pas de bois. Un tas de bois se fait là où le tracteur passe — au
 * bord du massif, jamais en son cœur.
 */
export const WOOD_PILE_EDGE_MIN = 0.35;

/**
 * Canne de Provence (Arundo donax), par matrice de paysage : part des portions
 * de route de campagne (`road`) et des cours d'eau linéaires (`water`) qui en
 * portent des tronçons. Naturalisée dans tout le bassin méditerranéen, elle
 * tient les fossés, les berges et les bas-côtés frais des plaines et des
 * collines sèches ; en steppe elle ne quitte guère l'eau. Une matrice
 * absente n'en porte aucune.
 */
export const CANE_BRAKE_SHARES = {
  dry_cropland: { road: 0.3, water: 0.75 },
  dry_pasture: { road: 0.2, water: 0.7 },
  dry_scrub: { road: 0.15, water: 0.6 },
  macchia: { road: 0.15, water: 0.6 },
  garrigue: { road: 0.2, water: 0.6 },
  palm_garrigue: { road: 0.1, water: 0.6 },
  terraced_slope: { road: 0.2, water: 0.6 },
  dry_steppe: { road: 0.05, water: 0.4 },
};

/** Longueur d'un tronçon de canne tiré à part, en mètres. */
export const CANE_BRAKE_PIECE_M = 24;
/** Part des morceaux gardés : une canne pousse en massifs, pas en haie continue. */
const CANE_BRAKE_KEEP = 0.4;

/** Part de canne d'une matrice, pour `road` ou `water` ; 0 hors table. */
/** Échelle d'une plante naturalisée dans `[min, max]` : le carré du tirage penche vers les petites. */
export function naturalizedScale([min, max], draw) {
  return min + draw * draw * (max - min);
}

export function caneBrakeShareFor(matrix, where) {
  return CANE_BRAKE_SHARES[matrix]?.[where] ?? 0;
}

/**
 * Les tronçons de canne d'un tracé : chaque point est gardé selon la maille du
 * sol de `pieceM` qui le porte (`CANE_BRAKE_KEEP`) et selon `accept`, les
 * points voisins gardés réunis. Le tirage ne dépend que du sol, pas du début
 * du tracé : une route recoupée autrement autour de l'observateur garde ses
 * massifs.
 *
 * @param {Array<{x:number,z:number,distance:number}>} path Tracé ré-échantillonné.
 * @param {{accept?: Function, pieceM?: number}} [options]
 * @returns {Array<Array<{x:number,z:number,distance:number}>>}
 */
export function caneBrakeRuns(frame, path, salt = 0, { accept = null, pieceM = CANE_BRAKE_PIECE_M } = {}) {
  const runs = [];
  let run = null;
  for (const p of path || []) {
    if (cellRandomAt(frame, p.x, p.z, pieceM, 211 + salt) < CANE_BRAKE_KEEP && (!accept || accept(p))) {
      if (!run) runs.push((run = []));
      run.push(p);
    } else {
      // Le massif va jusqu'au point qui le borne, pas un pas en deçà.
      if (run) run.push(p);
      run = null;
    }
  }
  return runs.filter((r) => r.length >= 2);
}

/** Pas entre deux touffes de canne le long d'un massif, en mètres. */
export const CANE_CLUMP_STEP_M = 1.5;

/** Longueur sur laquelle un massif de canne monte à sa pleine hauteur, en mètres : deux touffes de 3,5 m. */
export const CANE_END_RAMP_M = 7;
/** Taille de la touffe au bout même d'un massif, en fraction de la pleine. */
const CANE_END_FLOOR = 0.3;

/**
 * Les touffes d'un tronçon de canne décalé de `offset` (signe : le côté) :
 * deux rangées par pas, une troisième une fois sur trois, du côté opposé à
 * la rive ; une touffe sur dix manque, chacune déplacée d'un demi-mètre — un
 * fourré serré, avec du jour. Tirages ancrés au sol.
 *
 * Les pas tombent sur les multiples de `step` comptés depuis `startDistance`
 * (l'abscisse du tracé à son point 0), pas depuis le début du tronçon. Aux
 * deux bouts, sur `CANE_END_RAMP_M`, les touffes rapetissent et s'éclaircissent :
 * un massif naît de rejets bas, il ne commence pas en mur de 3,5 m.
 *
 * @returns {Array<{x:number, z:number, yaw:number, scale:number}>}
 */
export function caneClumpsAlong(frame, run, offset, step = CANE_CLUMP_STEP_M, { startDistance = 0 } = {}) {
  const clumps = [];
  const start = run[0].distance, end = run[run.length - 1].distance;
  const side = Math.sign(offset) || 1;
  let r = 1;
  const first = (Math.ceil((start + startDistance) / step - 0.5) + 0.5) * step - startDistance;
  for (let d = first; d < end; d += step) {
    while (r < run.length - 1 && run[r].distance < d) r++;
    const a = run[r - 1], b = run[r];
    const span = b.distance - a.distance || 1;
    const t = Math.min(1, Math.max(0, (d - a.distance) / span));
    const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
    const tx = (b.x - a.x) / span, tz = (b.z - a.z) / span;
    const edge = Math.min(1, Math.min(d - start, end - d) / CANE_END_RAMP_M);
    const grown = edge * edge * (3 - 2 * edge);
    const rows = randomAt(frame, x, z, 222) < 0.35 * grown ? 3 : 2;
    for (let row = 0; row < rows; row++) {
      // Vers le bout, les manques gagnent, la rangée extérieure d'abord.
      if (randomAt(frame, x, z, 221 + row * 11) < 0.1 + (1 - grown) * 0.3 * row) continue;
      const across = offset + side * row * 1.1 + (randomAt(frame, x, z, 223 + row) - 0.5);
      const along = (randomAt(frame, x, z, 225 + row) - 0.5) * step * 0.5;
      const px = x + tz * across + tx * along;
      const pz = z - tx * across + tz * along;
      clumps.push({
        x: px,
        z: pz,
        yaw: randomAt(frame, px, pz, 227) * Math.PI * 2,
        scale: (0.8 + randomAt(frame, px, pz, 228) * 0.35) * (CANE_END_FLOOR + (1 - CANE_END_FLOOR) * grown),
      });
    }
  }
  return clumps;
}

/**
 * Part d'ovins d'une pâture de plaine, par matrice de paysage. La pente disait
 * déjà l'essentiel — le mouton broute où la vache ne monte plus — mais rien du
 * pays : une plaine irlandaise et une plaine castillane ont la même pente et
 * pas le même troupeau. Une matrice absente garde `DEFAULT_SHEEP_ODDS`.
 */
export const HERD_SHEEP_ODDS = {
  // Bocage et prairie humide : le bovin, et c'est ce qui fait le paysage laitier.
  hedgerow_meadow: 0.28,
  wet_grassland: 0.26,
  openfield_cropland: 0.3,
  // Lande atlantique, fjell : le mouton, presque seul.
  moor_heath: 0.72,
  garrigue: 0.68,
  palm_garrigue: 0.85,
  dry_scrub: 0.55,
  macchia: 0.7,
  terraced_slope: 0.78,
  dry_steppe: 0.8,
  // Midi céréalier et pâture à murets : le mouton domine, la vache reste.
  dry_cropland: 0.6,
  dry_pasture: 0.7,
  // En désert, la chèvre et le mouton tiennent seuls.
  desert_stone: 0.85,
  desert_sand: 0.85,
  boreal_taiga: 0.25,
  // Estive : la vache monte l'été, mais le mouton reste au-dessus d'elle.
  alpine_pasture: 0.55,
  bare_rock: 0.6,
};

/** Part d'ovins en l'absence de région connue : la valeur d'avant. */
export const DEFAULT_SHEEP_ODDS = 0.34;

/**
 * Bétail d'une pâture : espèce et taille du troupeau. Les bovins dominent en
 * plaine herbagère, les ovins en terrain sec ou accidenté. La pente tranche
 * d'abord, le pays déplace ensuite la bascule (`HERD_SHEEP_ODDS`).
 *
 * @param {Object} [context]
 * @param {number} [context.steepness] Pente moyenne alentour.
 * @param {number} [context.variant]   Tirage dans [0, 1[ attaché à la parcelle.
 * @param {string|null} [context.matrix] Matrice de paysage (`region.matrix`).
 * @param {string[]|null} [context.herds] Troupeaux du pays (`region.herds`),
 *        tirés à parts égales hors de la pente.
 * @returns {{item:string, spread:number, coat?:string}}
 */
export function herdFor({ steepness = 0, variant = 0, matrix = null, herds = null } = {}) {
  // Estive ou parcellaire de montagne franc : la chèvre broute où le mouton ne monte plus.
  if (steepness > 0.34) {
    return variant < 0.5
      ? { item: 'goat', spread: 0.24 }
      : { item: 'sheep', spread: 0.3 };
  }
  const regional = (herds ?? []).filter((word) => HERD_KINDS[word]);
  if (regional.length) {
    return HERD_KINDS[regional[Math.min(regional.length - 1, Math.floor(variant * regional.length))]];
  }
  const base = (matrix && HERD_SHEEP_ODDS[matrix]) ?? DEFAULT_SHEEP_ODDS;
  // Une pente moyenne fait déjà basculer vers l'ovin ; un pays à moutons ne
  // peut pas y basculer *moins* qu'une plaine à vaches, d'où le maximum.
  const sheepOdds = steepness > 0.14 ? Math.max(0.75, base) : base;
  if (variant < sheepOdds) {
    return { item: 'sheep', spread: 0.3 }; // troupeau serré, reconnaissable de loin
  }
  // Cheval ou âne, jamais en troupeau serré (dispersés sur toute la parcelle).
  if (variant > 0.92) return { item: 'horse', spread: 0.7 };
  if (variant > 0.85) return { item: 'donkey', spread: 0.6 };
  return { item: 'cow', spread: 0.55 };
}

/**
 * Robe d'une bête, tirée dans le nuancier de son espèce (`theme.fauna.coats`).
 *
 * Ancrée au lieu, comme tout le reste : la même bête, au même endroit, a la
 * même robe au passage suivant. Rend un blanc neutre plutôt que rien pour une
 * espèce sans nuancier — le matériau du vivant **multiplie** la teinte
 * d'instance dans la robe, et une bête sans teinte serait en plâtre.
 *
 * Fonction pure.
 *
 * @param {Object} frame Repère local (voir `core/groundSeed.js`).
 * @param {Object} coats Nuanciers par espèce.
 * @param {string} kind Espèce.
 * @param {number} x
 * @param {number} z
 * @returns {number[]} Triplet linéaire.
 */
export function coatFor(frame, coats, kind, x, z) {
  const list = coats?.[kind];
  if (!Array.isArray(list) || list.length === 0) return [1, 1, 1];
  return list[Math.min(list.length - 1, Math.floor(randomAt(frame, x, z, 233) * list.length))];
}

/**
 * Le gibier d'un bois, par matrice de paysage — la liste dans laquelle un
 * massif tire ce qu'il abrite. Un item répété pèse d'autant plus lourd (même
 * convention que les essences d'un peuplement) ; une liste vide veut dire qu'il
 * n'y a rien à voir, ce qui est le cas là où il n'y a pas de forêt.
 *
 * Ce ne sont pas des inventaires fauniques : ce sont les trois silhouettes que
 * le catalogue sait poser, réparties là où on les rencontre. Le renne remplace
 * le cervidé au nord, le sanglier domine au sud (une chênaie méditerranéenne
 * en est pleine, et le cerf y est rare).
 */
export const FOREST_GAME = {
  hedgerow_meadow: ['deer', 'doe', 'doe', 'boar'],
  wet_grassland: ['deer', 'doe', 'boar'],
  broadleaf_woodland: ['deer', 'doe', 'boar', 'boar'],
  conifer_forest: ['deer', 'doe', 'boar'],
  moor_heath: ['deer', 'doe'],
  garrigue: ['boar', 'boar', 'doe', 'deer'],
  palm_garrigue: ['boar'],
  dry_scrub: ['boar', 'doe', 'deer'],
  macchia: ['boar', 'boar', 'doe'],
  terraced_slope: ['boar', 'deer', 'doe'],
  dry_steppe: ['boar'],
  dry_cropland: ['boar', 'boar', 'doe'],
  dry_pasture: ['boar', 'boar', 'doe'],
  desert_stone: [],
  desert_sand: [],
  openfield_cropland: ['deer', 'doe', 'boar', 'boar'],
  boreal_taiga: ['reindeer', 'reindeer', 'doe', 'deer'],
  alpine_pasture: ['deer', 'doe'],
  bare_rock: [],
};

/** Le gibier d'un pays inconnu : un bois tempéré. */
export const DEFAULT_FOREST_GAME = ['deer', 'doe', 'boar'];

/**
 * Les carnassiers, par matrice de paysage.
 *
 * Ils sont tirés **à part** du gibier, et c'est le point. Mis dans la même
 * liste, un loup listé une fois sur six sortirait dans un bois sur six : on
 * en croiserait plusieurs par sortie, et il cesserait d'être un loup pour
 * devenir un décor. Ici, un massif tire d'abord s'il abrite un carnassier
 * (`PREDATOR_ODDS`), et seulement ensuite lequel.
 *
 * Le renard est partout ; le loup et l'ours sont là où ils sont revenus —
 * montagne, forêt continentale, taïga.
 */
export const FOREST_PREDATORS = {
  hedgerow_meadow: ['fox'],
  wet_grassland: ['fox'],
  moor_heath: ['fox'],
  garrigue: ['fox'],
  palm_garrigue: ['fox'],
  dry_scrub: ['fox'],
  macchia: ['fox'],
  terraced_slope: ['fox', 'fox', 'wolf'],
  dry_steppe: ['fox'],
  dry_cropland: ['fox'],
  dry_pasture: ['fox'],
  desert_stone: ['fox'],
  desert_sand: ['fox'],
  openfield_cropland: ['fox'],
  broadleaf_woodland: ['fox', 'fox', 'wolf'],
  conifer_forest: ['fox', 'fox', 'wolf'],
  boreal_taiga: ['fox', 'wolf', 'bear', 'bear'],
  alpine_pasture: ['fox', 'wolf', 'bear'],
  bare_rock: [],
};

/** Le carnassier d'un pays inconnu : le renard, le seul qui soit partout. */
export const DEFAULT_FOREST_PREDATORS = ['fox'];

/**
 * Part des massifs habités qui abritent un carnassier plutôt que du gibier.
 *
 * Basse, et à garder basse. Un renard qu'on aperçoit une fois par sortie est
 * un renard ; un renard par bois est un parc animalier.
 */
export const PREDATOR_ODDS = 0.14;

/**
 * Ce qu'un bois abrite : l'espèce, de combien elle se tient groupée, et si
 * elle va seule. Le sanglier va en compagnie serrée, le cervidé en hardes
 * lâches, le carnassier seul ou à deux.
 *
 * Fonction pure. Rend `null` là où il n'y a rien à poser.
 *
 * @param {Object} [context]
 * @param {number} [context.variant] Tirage dans [0, 1[ attaché au massif.
 * @param {number} [context.predatorDraw] Second tirage, indépendant : sans
 *        lui, « c'est un carnassier » et « lequel » seraient le même nombre,
 *        et un massif ne pourrait jamais abriter qu'un seul des deux.
 * @param {string|null} [context.matrix] Matrice de paysage (`region.matrix`).
 * @returns {{item:string, spread:number, solitary:boolean}|null}
 */
export function forestGameFor({ variant = 0, predatorDraw = 1, matrix = null } = {}) {
  if (predatorDraw < PREDATOR_ODDS) {
    const hunters = (matrix && FOREST_PREDATORS[matrix]) || DEFAULT_FOREST_PREDATORS;
    if (hunters.length > 0) {
      const item = hunters[Math.min(hunters.length - 1, Math.floor(variant * hunters.length))];
      return { item, spread: 0.5, solitary: true };
    }
  }
  const pool = (matrix && FOREST_GAME[matrix]) || DEFAULT_FOREST_GAME;
  if (pool.length === 0) return null;
  const item = pool[Math.min(pool.length - 1, Math.floor(variant * pool.length))];
  return { item, spread: item === 'boar' ? 0.2 : 0.34, solitary: false };
}

/**
 * Bêtes à l'hectare dans un bois. Relevée de 0,12 à 0,3 : à l'ancienne
 * valeur, il fallait un massif de huit hectares pour espérer une seule bête,
 * et deux massifs sur trois n'en portaient aucune — on pouvait traverser une
 * forêt entière sans rien voir, ce qui était le comportement décrit mais pas
 * celui qu'on veut.
 */
export const FOREST_GAME_PER_HECTARE = 0.3;

/** Bêtes au plus dans une compagnie de carnassiers : ils ne vont pas en horde. */
export const PREDATOR_MAX = 2;

/**
 * Part des bois où l'on ne voit rien du tout. Le gibier est ce qu'on aperçoit
 * une fois de temps en temps : en mettre dans tous les massifs en ferait un
 * parc animalier.
 *
 * Descendue de 0,65 à 0,42 en même temps que la densité montait : à deux
 * massifs vides sur trois **et** une bête pour huit hectares, un bois n'était
 * pratiquement jamais habité. Un massif sur deux qui l'est reste très
 * en-dessous de la réalité — un chevreuil ne se laisse pas voir — mais
 * au-dessus du seuil où l'on finit par croire que le décor n'en pose pas.
 */
export const FOREST_GAME_EMPTY_ODDS = 0.42;

/**
 * La pierre qui affleure, d'après la matière du sol et la pente — le seul
 * mobilier dont la présence est entièrement décidée par le terrain (rien
 * dans les tuiles ne dit « il y a un rocher ici »). Trois tailles, densité
 * croissante avec la part de minéral, tirage attaché au lieu.
 *
 * @param {Object} context
 * @param {number} [context.bare]      Part de sol nu/minéral, de 0 à 1.
 * @param {number} [context.steepness] Pente moyenne alentour.
 * @param {number} [context.variant]   Tirage dans [0, 1[ attaché au lieu.
 * @returns {{item:string, scale:number}|null}
 */
export function rockKindFor({ bare = 0, steepness = 0, variant = 0 } = {}) {
  // Une zone bâtie est aussi « sol nu » dans la carte de classes : la pente distingue un parking d'un éboulis.
  const mineral = bare > 0.55 && steepness > 0.06;
  const alpine = steepness > 0.28;
  if (!mineral && !alpine) return null;

  const density = Math.min(1, bare * 0.3 + Math.min(steepness, 0.5) * 0.8);
  if (variant > density) return null;

  const draw = variant / Math.max(density, 1e-3);
  if (draw < 0.12) return { item: 'rockOutcrop', scale: 0.75 + variant * 0.7 };
  if (draw < 0.42) return { item: 'rockBoulder', scale: 0.6 + variant * 0.9 };
  return { item: 'rockSmall', scale: 0.7 + variant * 1.6 };
}

/**
 * Choix d'un objet de biome pour un point donné, à partir de la table de sa
 * matière (`BIOME_DEBRIS`, catalog.js) — le pendant de `rockKindFor` pour les
 * matières hors minéral : un seul tirage sert à la fois de seuil d'acceptation
 * et de sélection dans la liste pondérée, comme `rockKindFor` le fait déjà.
 *
 * @param {Object|undefined} table Entrée `BIOME_DEBRIS[matière]` — absente si
 *        la matière n'est pas concernée.
 * @param {number} density Densité par maille (`perHa` × surface de la maille
 *        en hectares), comparée directement au tirage.
 * @param {number} [variant] Tirage dans [0, 1[ attaché au lieu.
 * @returns {{item:string, scale:number}|null}
 */
export function biomeDebrisKindFor(table, density, variant = 0) {
  if (!table || !(density > 0) || variant > density) return null;

  const draw = variant / Math.max(density, 1e-3);
  let acc = 0;
  for (const entry of table.items) {
    acc += entry.share;
    if (draw < acc) {
      const [min, max] = entry.scale;
      return { item: entry.item, scale: min + variant * (max - min) };
    }
  }
  return null;
}

/**
 * Style de lampadaire selon le contexte. Le clocher l'emporte sur
 * l'industriel si jamais les deux coïncidaient — un centre-ville autour
 * d'une église reste un centre-ville.
 *
 * @param {Object} context
 * @param {boolean} [context.nearChurch] Un lieu de culte relevé à moins d'un
 *        kilomètre (voir `furniture/pointsOfInterest.churchWithin`).
 * @param {boolean} [context.industrial] Le sol à cet endroit est peint
 *        `bare` — la matière des zones industrielles, commerciales et
 *        assimilées (voir `groundClassMap.surfaceAt`).
 * @returns {string} clé du catalogue.
 */
export function streetLampKindFor({ nearChurch = false, industrial = false } = {}) {
  if (nearChurch) return 'streetLampClassic';
  if (industrial) return 'streetLampLed';
  return 'streetLamp';
}

/**
 * Style de fontaine selon le contexte urbain.
 *
 * `paved` reprend la variable qui décide, ailleurs, si le sol est du trottoir
 * ou du sol par défaut (`groundClassMap.surfaceAt(x, z) === 'pavement'`) :
 * cette matière n'est peinte qu'à portée d'une agglomération de rang
 * `city`/`town` (voir `settlement.UrbanMask`), donc seule une vraie ville en
 * porte assez pour la couvrir — un bourg ou un village n'en a jamais. Hors de
 * toute emprise bâtie, la fontaine cède la place au robinet de campagne.
 *
 * @param {Object} context
 * @param {boolean} [context.paved] Le sol à cet endroit est peint `pavement`.
 * @param {boolean} [context.builtUp] Le point est dans une emprise bâtie
 *        (voir `settlement.pointInAreas`).
 * @returns {string} clé du catalogue.
 */
export function fountainKindFor({ paved = false, builtUp = false } = {}) {
  if (paved) return 'fountainWallace';
  if (builtUp) return 'fountain';
  return 'cemeteryTap';
}

/**
 * Familles climatiques de montagne — les mêmes trois que
 * `lifeLayer.RAPTOR_CLIMATE_FAMILIES` : alpin, montagne méditerranéenne,
 * upland océanique. Reprise ici plutôt qu'importée : la couche de faune et le
 * mobilier n'ont pas à se lire l'un l'autre pour une question aussi générale.
 */
export const MOUNTAIN_CLIMATE_FAMILIES = new Set(['alpine', 'mediterraneanMontane', 'oceanicUpland']);

/**
 * Style d'abribus selon le contexte. La montagne l'emporte sur tout — un
 * arrêt de montagne reste un chalet, en ville comme hors agglomération — et
 * c'est ensuite l'emprise bâtie qui distingue la ville de plaine du bord de
 * route rural.
 *
 * @param {Object} context
 * @param {boolean} [context.mountain] Climat de montagne (voir
 *        `MOUNTAIN_CLIMATE_FAMILIES`).
 * @param {boolean} [context.builtUp] Le point est dans une emprise bâtie.
 * @returns {string} clé du catalogue.
 */
export function busShelterKindFor({ mountain = false, builtUp = false } = {}) {
  if (mountain) return 'busShelterMountain';
  if (builtUp) return 'busShelter';
  return 'busShelterRural';
}

/** Classes `landuse` qui font une zone bâtie — donc éclairée. */
export const BUILT_UP_CLASSES = new Set([
  'residential',
  'commercial',
  'retail',
  'industrial',
  'suburb',
  'neighbourhood',
  'quarter',
]);

/**
 * Le mobilier qui accompagne une chaussée, par profil et par contexte. Les
 * espacements sont ceux du terrain (100 m pour les bornes hectométriques,
 * 1000 m pour la kilométrique) ; les autres sont desserrés d'environ un
 * tiers par rapport aux minimums réglementaires — un plan large paraît
 * saturé depuis la selle. `null` = pas de cet objet sur ce type de route.
 *
 * @param {string} profile  Clé de `ROAD_PROFILES`.
 * @param {Object} [context]
 * @param {boolean} [context.builtUp] La route traverse une zone bâtie.
 * @returns {Object} espacements en mètres, par objet.
 */
export function roadsideFurnitureFor(profile, { builtUp = false } = {}) {
  const plan = {
    lamp: null,
    utilityPole: null,
    milestone: null,
    kilometreStone: null,
    alignmentTree: null,
    streetTree: null,
    sign: null,
    hedge: false,
    guardrail: false,
    trafficLight: false,
  };

  switch (profile) {
    case 'express':
      // Ni éclairée ni plantée hors agglomération, mais bornée et protégée sur toute sa longueur.
      plan.kilometreStone = 1000;
      plan.guardrail = true;
      break;

    case 'major':
      plan.sign = 620;
      plan.guardrail = true;
      plan.trafficLight = builtUp;
      if (builtUp) {
        plan.lamp = 38;
        plan.streetTree = 11;
      } else {
        plan.milestone = 100;
        plan.kilometreStone = 1000;
        plan.utilityPole = 62;
        plan.alignmentTree = 16;
      }
      break;

    case 'minor':
      plan.sign = 900;
      plan.guardrail = true;
      plan.trafficLight = builtUp;
      if (builtUp) plan.lamp = 44;
      else {
        plan.utilityPole = 68;
        plan.hedge = true;
      }
      break;

    case 'lane':
      if (builtUp) plan.lamp = 48;
      else plan.hedge = true;
      break;

    case 'track':
      plan.hedge = !builtUp;
      break;

    default: // cycleway, path : rien.
      break;
  }

  return plan;
}

/**
 * Chaussées qu'un panneau de priorité concerne : celles qu'un véhicule routier
 * emprunte. Une piste cyclable, un sentier et un chemin d'exploitation ont
 * leurs propres règles, et le mobilier routier ne les signale pas.
 */
export const PRIORITY_SIGN_PROFILES = new Set(['express', 'major', 'minor', 'lane']);

/**
 * Le panneau qu'une **portion** de route porte, d'après ce qui s'y passe : une
 * courbe, une agglomération, la classe de la chaussée.
 *
 * Il n'y a plus de cas « carrefour » ici, et c'est le lot : un carrefour ne
 * choisissait pas un panneau, il en **tirait un au hasard** entre stop,
 * cédez-le-passage et anneau, sur la seule foi qu'une intersection existait.
 * Aucune des trois n'était justifiée par la donnée. La priorité se décide
 * maintenant au carrefour (`roadJunctions.branchYields`), elle se pose à sa
 * bouche, et c'est le même fait qui la peint au sol.
 *
 * @param {Object} context
 * @param {number} [context.curvature] Courbure locale, en 1/m (voir `pathCurvature`).
 * @param {boolean} [context.builtUp]  La portion est en agglomération.
 * @param {string} [context.profile]   Classe de chaussée.
 * @param {number} [context.variant]   Tirage dans [0, 1[ attaché au lieu.
 * @returns {string} clé du catalogue.
 */
export function signKindFor({ curvature = 0, builtUp = false, profile = 'minor', variant = 0 } = {}) {
  if (curvature > 0.02) return 'signChevron';
  if (curvature > 0.009) return variant < 0.6 ? 'signWarning' : 'signChevron';

  if (builtUp) {
    if (variant < 0.3) return 'signCrossing';
    if (variant < 0.72) return 'signSpeedLimit';
    return 'signWarning';
  }

  if (profile === 'express' || profile === 'major') {
    if (variant < 0.3) return 'signPriority';
    if (variant < 0.58) return 'signNoOvertaking';
    if (variant < 0.82) return 'signSpeedLimit';
    return 'signWarning';
  }
  if (variant < 0.34) return 'signWarning';
  if (variant < 0.64) return 'signSpeedLimit';
  return 'signPriority';
}

/**
 * Courbure locale d'une polyligne échantillonnée, en 1/m — l'inverse du rayon
 * de courbure (0,02 = virage de 50 m de rayon). `span` compte : pris sur deux
 * échantillons voisins, il ne mesurerait que le bruit du tracé des tuiles.
 *
 * @param {Array<{x:number,z:number}>} path
 * @param {number} index
 * @param {number} [span] Demi-fenêtre, en échantillons.
 */
export function pathCurvature(path, index, span = 3) {
  return Math.abs(pathTurn(path, index, span));
}

/**
 * Même mesure, signée (négative à gauche de la marche, positive à droite) —
 * sert à poser les balises de virage à l'extérieur de la courbe.
 */
export function pathTurn(path, index, span = 3) {
  if (!Array.isArray(path) || path.length < 2 * span + 1) return 0;
  const a = path[Math.max(0, index - span)];
  const b = path[index];
  const c = path[Math.min(path.length - 1, index + span)];

  const ax = b.x - a.x;
  const az = b.z - a.z;
  const bx = c.x - b.x;
  const bz = c.z - b.z;
  const la = Math.hypot(ax, az);
  const lb = Math.hypot(bx, bz);
  if (la < 1e-3 || lb < 1e-3) return 0;

  // `atan2` reste juste jusqu'au demi-tour, là où `acos` perd sa précision près de zéro.
  const cross = (ax * bz - az * bx) / (la * lb);
  const dot = (ax * bx + az * bz) / (la * lb);
  return Math.atan2(cross, dot) / ((la + lb) / 2);
}

/** Courbure à partir de laquelle une rive nue appelle un parapet. */
export const CURVE_RAIL_CURVATURE = 0.012;

/**
 * Le parapet d'une rive, et de quelle matière — ou `null` s'il n'en faut pas.
 * L'extérieur d'une courbe se protège même sur terrain plat ; une ligne
 * droite exige un surplomb et un versant franc. Les voies de desserte gardent
 * l'exigence du surplomb, même en courbe.
 * En climat alpin ou glacial, les seuils de courbure et de vide sont abaissés.
 * L’acier est la règle ; le bois est réservé aux dessertes en campagne ou en
 * montagne. Sans contexte explicite, la protection est en acier.
 * Un chemin, un sentier ou un escalier n'a qu'une rambarde de bois, et
 * seulement à pic (`PATH_RAIL_SLOPE`, `PATH_RAIL_MIN_DROP_M`).
 *
 * @returns {'steel'|'wood'|null}
 */
export function guardrailStyleFor({ profile = 'minor', slope = 0, curvature = 0, drop = 0, grade = 0, climate = null, rural = false, mountain = false } = {}) {
  if (isPathProfile(profile)) {
    return slope >= PATH_RAIL_SLOPE && drop >= PATH_RAIL_MIN_DROP_M && Math.abs(grade) <= PATH_RAIL_MAX_GRADE ? 'wood' : null;
  }
  const alpine = climate === 'alpine' || climate === 'glacial';
  const minDrop = alpine ? GUARDRAIL_MIN_DROP_M * 0.5 : GUARDRAIL_MIN_DROP_M;
  const curveThreshold = alpine ? CURVE_RAIL_CURVATURE * 0.6 : CURVE_RAIL_CURVATURE;
  const curve = curvature >= curveThreshold;
  const ravine = drop >= minDrop && slope >= STEEP_CROSS_SLOPE;
  const smallRoad = profile === 'lane';
  if (!(ravine || (curve && (!smallRoad || drop >= minDrop)))) return null;
  if (profile === 'express' || profile === 'major' || profile === 'minor') return 'steel';
  if (smallRoad) return rural || mountain || alpine ? 'wood' : 'steel';
  return null;
}

/**
 * Vrai si le surplomb d'une rive peut changer la réponse de
 * `guardrailStyleFor` : ailleurs, le sol n'a pas à être lu.
 */
export function overhangDecides({ profile, slope, curvature, grade, climate }) {
  const styleOver = (bend, drop) => guardrailStyleFor({ profile, slope, curvature: bend, drop, grade, climate });
  // Un virage ne compte que sur sa rive extérieure : l'autre se juge sans lui.
  return styleOver(0, Infinity) !== styleOver(0, -Infinity)
    || styleOver(curvature, Infinity) !== styleOver(curvature, -Infinity);
}

/** Surplomb minimal de la rive aval pour qu'un parapet ait une raison d'être. */
export const GUARDRAIL_MIN_DROP_M = 0.9;
/**
 * Un chemin est à pic quand le versant qu'il traverse dépasse 45° en travers
 * et que sa rive aval surplombe le sol d'autant : un versant raide, même
 * longé de près, n'appelle pas de rambarde.
 */
export const PATH_RAIL_SLOPE = 1;
export const PATH_RAIL_MIN_DROP_M = 2.5;
/**
 * Pente en long au-delà de laquelle un tracé ne se parcourt plus à pied sans
 * les mains : passage d'escalade, ou relevé qui longe une paroi. Une rambarde
 * y dessinerait un trait le long du rocher.
 */
export const PATH_RAIL_MAX_GRADE = 1;
/** Lignes contiguës qu'il faut à une rambarde de chemin : plus courte, elle se lit comme un débris. */
export const PATH_RAIL_MIN_ROWS = 4;

/** Chemin, sentier ou escalier : ce qui se parcourt à pied ou en tracteur, pas en voiture. */
export function isPathProfile(profile) {
  return profile === 'track' || profile === 'path' || profile === 'steps';
}

/**
 * Ce qui garnit le bas-côté d'une portion de route : une haie d'un seul côté,
 * ou rien (le cas le plus fréquent, et voulu — sinon un décor de circuit).
 * Un tirage ancré au nœud de la chaîne la donne à une portion sur trois
 * environ en bocage, presque jamais en openfield ou en pays de pierre sèche.
 *
 * @returns {{verge:string|null, vergeSide:number}}
 */
export function roadsideVergeFor(profile, { builtUp = false, variant = 0, boundary = null } = {}) {
  const none = { verge: null, vergeSide: 1 };
  if (builtUp) return none;
  if (profile === 'cycleway' || profile === 'path' || profile === 'express') return none;

  const share = roadsideHedgeShares(boundary).verge;
  if (variant < share) return { verge: 'hedge', vergeSide: variant < share / 2 ? 1 : -1 };
  return none;
}

/** Parts de haie de bord de route du style de limite (`BOUNDARY_MIXES[…].roadside`). */
export function roadsideHedgeShares(boundary = null) {
  return ((boundary && BOUNDARY_MIXES[boundary]) || DEFAULT_BOUNDARY_MIX).roadside;
}

/**
 * Cap d'un objet posé au bord d'une chaussée, en radians. Conventions :
 * chaque pièce du catalogue est modelée face à +Z (`furnitureKit`) ; une
 * rotation de lacet `θ` amène ce +Z sur `(sin θ, cos θ)` (`Kit.transform`,
 * `setFromAxisAngle(Y, θ)`) ; la perpendiculaire à gauche de la marche vaut
 * `(tz, -tx)`, `offset` positif de ce côté ; l'axe z pointe au sud, donc
 * « gauche de la marche » est la gauche du conducteur.
 *
 * @param {number} tx Tangente unitaire de la chaussée.
 * @param {number} tz
 * @param {number} offset Décalage latéral signé de l'objet, en mètres.
 * @param {string} [facing] `'along'` (dans l'axe de la route), `'road'` (tourné
 *        vers la chaussée), `'traffic'` (face au trafic de la voie voisine).
 * @returns {number} lacet, en radians.
 */
export function roadsideYaw(tx, tz, offset, facing = 'along') {
  if (facing === 'road') {
    // Perpendiculaire à gauche, retournée vers l'axe.
    const side = offset >= 0 ? 1 : -1;
    return Math.atan2(-side * tz, side * tx);
  }
  if (facing === 'traffic') {
    // Circulation à droite : un objet posé à droite fait face au trafic, donc regarde en arrière.
    const sense = offset < 0 ? -1 : 1;
    return Math.atan2(sense * tx, sense * tz);
  }
  return Math.atan2(tx, tz);
}

/**
 * Pente relative du terrain en travers d'une chaussée, et côté du versant —
 * la mesure qui déclenche le mur et la glissière. Rives élargies de quelques
 * mètres, sinon dominée par le bruit métrique du MNT.
 *
 * @param {number} left  Altitude à gauche de la marche.
 * @param {number} right Altitude à droite.
 * @param {number} span  Distance entre les deux points, en mètres.
 * @returns {{slope:number, uphill:number}} pente absolue, et côté du versant
 *          amont : `+1` à gauche de la marche, `-1` à droite.
 */
export function crossSlope(left, right, span) {
  const delta = left - right;
  return { slope: Math.abs(delta) / (span || 1), uphill: delta >= 0 ? 1 : -1 };
}

/** Pente en travers à partir de laquelle mur et glissière apparaissent. */
export const STEEP_CROSS_SLOPE = 0.14;
/** Longueur minimale d'un mur de soutènement, en lignes : plus court, le versant franc reste en terre. */
export const FILL_WALL_MIN_ROWS = 5;

/** Les profils assez larges pour porter une glissière réglementaire, et un mur de soutènement. */
export function profileTakesGuardrail(profile) {
  return profile === 'express' || profile === 'major' || profile === 'minor';
}

/**
 * Découpe une suite de lignes en tronçons contigus où un prédicat est vrai.
 * Les tronçons trop courts sont écartés (une glissière de dix mètres au
 * milieu d'un plateau se lit comme un bug).
 *
 * @param {Array} rows       Échantillons.
 * @param {Function} keep    `(row, index) => boolean`.
 * @param {number} [minRun]  Longueur minimale, en échantillons.
 * @returns {Array<Array>} tronçons.
 */
export function contiguousRuns(rows, keep, minRun = 4) {
  const runs = [];
  let current = null;

  for (let i = 0; i < rows.length; i++) {
    if (keep(rows[i], i)) {
      if (!current) {
        current = [];
        runs.push(current);
      }
      current.push(rows[i]);
    } else {
      current = null;
    }
  }

  return runs.filter((run) => run.length >= minRun);
}

/**
 * Découpe une suite de lignes en portions homogènes pour une valeur lue au
 * passage (une chaîne peut entrer dans un village puis en ressortir). Les
 * portions trop courtes sont absorbées par la précédente (artefact du
 * découpage des polygones, pas un vrai village).
 *
 * @param {Array} rows        Échantillons.
 * @param {Function} valueOf  `(row, index) => valeur comparable par ===`.
 * @param {number} [minRun]   Longueur minimale d'une portion, en échantillons.
 * @returns {Array<{value: *, rows: Array}>}
 */
export function runsByValue(rows, valueOf, minRun = 4) {
  const runs = [];
  for (let i = 0; i < rows.length; i++) {
    const value = valueOf(rows[i], i);
    const current = runs[runs.length - 1];
    if (current && current.value === value) current.rows.push(rows[i]);
    else runs.push({ value, rows: [rows[i]] });
  }

  const out = [];
  for (const run of runs) {
    const previous = out[out.length - 1];
    if (previous && run.rows.length < minRun) {
      previous.rows.push(...run.rows);
      continue;
    }
    out.push(run);
  }
  return out;
}

/**
 * Aire d'un anneau métrique, en mètres carrés (valeur absolue). Fonction pure.
 * @param {Array<{x:number,z:number}>} ring
 */
export function ringAreaMeters(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j].x - ring[i].x) * (ring[j].z + ring[i].z);
  }
  return Math.abs(sum / 2);
}

/** Centroïde des sommets d'un anneau — pas celui de sa surface. Fonction pure. */
export function ringCentroid(ring) {
  let x = 0;
  let z = 0;
  for (const p of ring) {
    x += p.x;
    z += p.z;
  }
  return { x: x / ring.length, z: z / ring.length };
}

/** L'arête a → b coupe-t-elle le rayon lancé de (x, z) vers les x croissants ? */
function crossesRay(a, b, x, z) {
  if (a.z > z === b.z > z) return false;
  const t = (z - a.z) / (b.z - a.z || 1);
  return x < a.x + t * (b.x - a.x);
}

/** Test d'appartenance à un anneau, par lancer de rayon. Fonction pure. */
export function pointInRing(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (crossesRay(ring[i], ring[j], x, z)) inside = !inside;
  }
  return inside;
}

/** Garde de l'élagage en x : très au-dessus de l'arrondi de l'intersection. */
const RING_EDGE_MARGIN_M = 1;

/**
 * Arêtes de l'anneau qu'un rayon lancé depuis l'un des `points` peut couper, à
 * plat (a, b, a, b…). `pointInEdges` y répond comme `pointInRing` sur l'anneau
 * entier, pour ces points-là seulement : de quoi sonder un rang sans relire
 * tout le contour à chaque pas. Fonction pure.
 */
export function ringEdgesNear(ring, points) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const behind = minX - RING_EDGE_MARGIN_M;
  const edges = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    // Bornes asymétriques, comme le `>` de `crossesRay`.
    if ((a.z > maxZ && b.z > maxZ) || (a.z <= minZ && b.z <= minZ) || (a.x < behind && b.x < behind)) continue;
    edges.push(a, b);
  }
  return edges;
}

/** Test d'appartenance sur les arêtes rendues par `ringEdgesNear`. Fonction pure. */
export function pointInEdges(edges, x, z) {
  let inside = false;
  for (let i = 0; i < edges.length; i += 2) {
    if (crossesRay(edges[i], edges[i + 1], x, z)) inside = !inside;
  }
  return inside;
}

/**
 * Sème des points à l'intérieur d'un anneau, par tirage rejeté dans sa boîte.
 * Graine dérivée du centre de la parcelle (stable d'une reconstruction à
 * l'autre). Nombre d'essais plafonné, pour une parcelle très découpée.
 *
 * @param {Array<{x:number,z:number}>} ring
 * @param {number} count
 * @param {number} seed
 * @param {number} [options.cluster] Resserrement : les tirages se regroupent
 *        autour d'un point au lieu de couvrir la boîte (un troupeau se tient
 *        ensemble).
 * @param {{x:number,z:number}|null} [options.focus] Point de regroupement
 *        imposé, au lieu du tirage. Sert à adosser un groupe à quelque chose
 *        — une route, en pratique (voir `furniture/parcelFauna.js`).
 *        Le tirage du point libre a lieu de toute façon, pour que la suite du
 *        semis soit la même avec et sans : une parcelle ne doit pas changer de
 *        semis selon qu'une route passe à côté.
 * @param {number} [options.reachM] Demi-côté de la boîte de tirage autour du
 *        point de regroupement, en mètres. Sans lui, le resserrement reste
 *        proportionnel à la parcelle — ce qui ne veut plus rien dire quand on
 *        veut se tenir à portée de vue d'un point précis.
 * @returns {Array<{x:number,z:number,rotation:number,variant:number}>}
 */
export function scatterInRing(ring, count, seed, { cluster = 0, focus = null, reachM = 0 } = {}) {
  const out = [];
  if (!Array.isArray(ring) || ring.length < 3 || count <= 0) return out;

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const random = randomStream(seed);
  const attempts = count * 8;
  // Regroupement : les tirages se resserrent autour d'un point plutôt que couvrir toute la boîte (un troupeau se tient ensemble).
  const wandering = cluster > 0 ? { x: minX + random() * (maxX - minX), z: minZ + random() * (maxZ - minZ) } : null;
  const anchor = focus || wandering;
  const keep = cluster > 0 ? Math.min(1, Math.max(0.05, cluster)) : 1;
  const spanX = reachM > 0 ? reachM * 2 : (maxX - minX) * keep;
  const spanZ = reachM > 0 ? reachM * 2 : (maxZ - minZ) * keep;

  for (let i = 0; i < attempts && out.length < count; i++) {
    let x;
    let z;
    if (anchor) {
      x = anchor.x + (random() - 0.5) * spanX;
      z = anchor.z + (random() - 0.5) * spanZ;
    } else {
      x = minX + random() * (maxX - minX);
      z = minZ + random() * (maxZ - minZ);
    }
    if (!pointInRing(ring, x, z)) continue;
    out.push({ x, z, rotation: random() * Math.PI * 2, variant: random() });
  }
  return out;
}
