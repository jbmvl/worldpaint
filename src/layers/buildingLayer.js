import { COLUMN_M, LOT_MARGIN_M, LotList, lotOf } from '../core/decorLot.js';
import { visitFeatures } from '../core/featureSteps.js';
import { finishGeneration } from '../core/generationSteps.js';
/*
 * La génération cède entre les bâtiments ; les maillages sont publiés à la
 * fin. Le compositeur fixe les pauses, la sélection reste triée par distance.
 * buildingLayer — le bâti, extrudé depuis les tuiles vectorielles. Les
 * empreintes viennent de la couche `building`, chargées pour la bulle (pas
 * une carte 2D voisine) : la portée du décor ne dépend que du décor. Là où le
 * pays dit son bâti mal relevé, `buildingInfill` y ajoute des empreintes
 * semées, traitées ensuite comme les autres.
 *
 * La couche `building` ne porte que des hauteurs, pas la fonction : elle
 * vient de la couche `poi`. Un point d'intérêt ne pose jamais de volume à
 * côté de l'empreinte : il transforme celle qui le contient (couleur, forme
 * de toit, baies, devanture) et lui greffe au besoin des tours ou un minaret. Voir
 * `buildingPersonalityFor`, `sortPersonalities`, `theme.personalities`. Les
 * longues bandes étroites sans fonction connue sont des murs pleins, même
 * lorsque les tuiles ont perdu leur tag (`buildingInterpretation`).
 *
 * Une empreinte est rabotée de ce qu'elle pose sur une chaussée
 * (`roadCorridor.clipPolygonOutsideCorridor`) avant d'être extrudée. La donnée
 * en pose : le tracé de la voie et le contour du bâti viennent de deux relevés
 * différents, et rien dans le schéma ne les réconcilie. La découpe vient
 * **avant** l'assise, le rectangle orienté et la façade sur rue, faute de quoi
 * la maison serait rabotée mais son toit, sa devanture et sa clôture garderaient
 * l'emprise d'avant.
 */

import { lngToTileX, latToTileY, tileXToLng, tileYToLat } from '../core/tileMath.js';
import { planInfillSteps, infillDimensionsFor } from './buildingInfill.js';
import { srgb } from '../core/color.js';
import { buildingStyleAt, roofsFor, townHeightFor } from './townStyle.js';
import { isWallFootprint, facadeThickness, isTransitStop, isTransitShelter, isolatedTinyFootprintsSteps, barnFor, passageMiddle } from './buildingInterpretation.js';
import { snowLayerAt, snowOrigin, snowSettledAt } from '../terrain/snowCover.js';
import { orientedBox, roofTriangles, roofRise, roofSnowColor, roofSnowLift, flatRoofSnowBand, dormerSeats, ringArea, roofClutterFor, ridgeStacksFor } from './roofGeometry.js';
import { windowFamilyFor, windowLookFor } from './windowFamilies.js';
import { pointInRing } from './furniturePlacement.js';
import { resolveFootprintOverlapsSteps } from './footprintOverlap.js';
import { SEED_STEPS, SEED_ZOOM, randomAt } from '../core/groundSeed.js';
import { pointInAreas, nearestNamedPlace } from './settlement.js';
import { clipPolygonOutsideCorridor } from './roadCorridor.js';
import { roadStyleFor, hiddenInTown } from './roadStyle.js';
import { Kit } from './furnitureKit.js';
import { FLOODLIT_KINDS, createFloodlights, installFloodlight, floodlitRanks, lightRanks, setFloodlightNight, slotsOf, markFloodlitSteps } from '../materials/landmarkFloodlight.js';
import { FootprintGrid, appendBlockDormers, appendBlockRoof, appendPartyStacks, appendRunningBalconies, blockRoofPlan, blockRoofRise, cityBlockFor, wallExposure } from './cityBlock.js';
import { appendBellGable, appendChurchWindows, castleTowers, appendBattlements, appendRetailSign, stiltsKit, appendTimberFrame, facadeWordBand, facadeWordText, appendFacadeWord, wallStripeSpans } from './buildingCharacterGeometry.js';
import { isAncientName, loneRuinGabarit, ruinFormByName, ruinFormFor, ruinGabaritIn, ruinKit } from './ruinGeometry.js';
import { barnLookFor, regionalLookFor } from './buildingLooks.js';
import { appendDomeTop, appendCampanileTop, appendBulbTop, towerSide, towerRise, towerFoot } from './towerGeometry.js';
import { pushPanel, pushBand, pushFacetQuad } from './panelGeometry.js';
import { defaultTheme } from '../themes/default.js';
import { LabelAtlas, pushLabelQuad, labelFontPxForCellHeight, LABEL_PX_PER_M } from '../materials/labelAtlas.js';
import { DECOR_STABLE_RADIUS_M, FAR_VISIBLE_M, farReach, reachedRadius } from '../core/decorReach.js';
import { monumentCovering, monumentsWithin } from '../core/monuments.js';
import { appendSurveyed, placeSurveyed, surveyedCovering } from './surveyedBuilding.js';
import { NAMED_BUILDINGS } from '../core/namedBuildings.js';
import { createFacetBuffer, facetBufferSize, facetGeometrySteps, pushValues, settleFacets } from './facetBuffers.js';
import { CellMeshes } from './cellMeshes.js';
import { LotMeshes } from './lotMeshes.js';
import { TerraceMeshes } from './terraceMeshes.js';
import { ChimneySmoke } from './chimneySmoke.js';
import { isGlassColour, surveyedWall } from './buildingColour.js';
import { appendPublicFacade } from './publicFacade.js';

/** Couche vectorielle portant les empreintes. */
export const BUILDING_SOURCE_LAYER = 'building';
/** Couche vectorielle des points d'intérêt — voir `buildingPersonalityFor`. */
export const BUILDING_POI_SOURCE_LAYER = 'poi';
/** Couche des enclos historiques (`class=historic`) : ils logent les ruines sans emprise. */
export const HISTORIC_SOURCE_LAYER = 'park';

/** Points d'intérêt classés retenus par reconstruction — protège le temps de reconstruction, pas le rendu (voir `sortPersonalities`). */
export const BUILDING_POI_MAX_COUNT = 600;

/** Sous-classes `poi` qui font d'un bâtiment une grande surface (deux classes différentes pour la même silhouette). */
const RETAIL_SUBCLASSES = new Set(['mall', 'department_store', 'supermarket']);

/** Classes `poi` qui posent une devanture au rez-de-chaussée (critère : façade sur rue, pas « commerce » au sens cadastral). */
const SHOPFRONT_CLASSES = new Set([
  'alcohol_shop',
  'bank',
  'bar',
  'beer',
  'bicycle',
  'butcher',
  'cafe',
  'clothing_store',
  'fast_food',
  'fuel',
  'grocery',
  'hairdresser',
  'ice_cream',
  'laundry',
  'lodging',
  'music',
  'pharmacy',
  'post',
  'restaurant',
  'shop',
]);

/** Édifices publics, par `classe/sous-classe` : une salle polyvalente (`community_centre`) n'est pas un palais. */
const PUBLIC_KINDS = new Map([
  ['town_hall/townhall', 'civic'], ['town_hall/courthouse', 'civic'], ['town_hall/public_building', 'civic'],
  ['office/government', 'civic'],
  ['museum/museum', 'culture'], ['theatre/theatre', 'culture'], ['library/library', 'culture'], ['art_gallery/arts_centre', 'culture'],
  ['railway/station', 'station'],
  ['school/school', 'school'], ['college/college', 'school'], ['college/university', 'school'],
]);

/**
 * Ce qu'un point d'intérêt fait du bâtiment qui le contient, ou `null`.
 * Transforme le bâtiment qui existe déjà à cet endroit (couleur, toit,
 * devanture) plutôt que de poser un modèle séparé à côté, que l'empreinte
 * réelle finirait presque toujours par recouvrir.
 *
 * `class` est déjà l'agrégat relevé sur les tuiles réellement servies
 * (OpenFreeMap, OpenMapTiles z14) : `subclass` ne sert qu'à distinguer la
 * religion et la grande surface. Monument, tour, moulin, cheminée
 * d'usine et stade restent du mobilier posé à part (`furnitureLayer`).
 */
// Lu pour chaque point d'intérêt d'une tuile de ville, des dizaines de milliers : ensembles hissés hors de l'appel.
const RAMPART_TAGS = new Set(['city_wall', 'citywalls', 'castle_wall', 'town_wall', 'rampart', 'wall']);
const CHURCH_TAGS = new Set(['church', 'cathedral', 'chapel']);

export function buildingPersonalityFor(properties = {}) {
  const klass = properties.class;
  const subclass = properties.subclass;
  if (RAMPART_TAGS.has(klass) || RAMPART_TAGS.has(subclass) || RAMPART_TAGS.has(properties.historic) ||
    RAMPART_TAGS.has(properties.building) || RAMPART_TAGS.has(properties.barrier)) return 'rampart';
  // Une ruine, ou un temple et un théâtre que leur nom dit antiques : voir `ruinGeometry`.
  if (subclass === 'ruins' || ((klass === 'attraction' || klass === 'theatre') && isAncientName(properties.name))) return 'ruin';
  if ((klass === 'castle' && subclass !== 'ruins') || subclass === 'castle' || properties.historic === 'castle' || properties.building === 'castle') return 'castle';
  if (CHURCH_TAGS.has(klass) || CHURCH_TAGS.has(properties.building)) return 'church';
  if (klass === 'place_of_worship' || properties.amenity === 'place_of_worship') return (subclass || properties.religion) === 'muslim' ? 'mosque' : 'church';
  if (klass === 'hospital') return 'hospital';
  if (RETAIL_SUBCLASSES.has(subclass) || RETAIL_SUBCLASSES.has(klass) || RETAIL_SUBCLASSES.has(properties.shop)) return 'retail';
  if (klass === 'bakery') return 'bakery';
  // Sa propre personnalité, comme la boulangerie : une devanture générique
  // porterait la couleur d'un commerce quelconque, pas les pompes en façade.
  if (klass === 'fuel') return 'fuel';
  if (SHOPFRONT_CLASSES.has(klass)) return 'shop';
  return PUBLIC_KINDS.get(`${klass}/${subclass}`) ?? null;
}

// Filtres de lecture nommés : la source retient leur verdict d'une relève à l'autre.
const dressesBuilding = (properties) => isTransitStop(properties) || !!buildingPersonalityFor(properties);
const isHistoric = (properties) => properties.class === 'historic';
const isTunnel = (properties) => properties.brunnel === 'tunnel';

/** Classes brutes de point d'intérêt qui reçoivent un auvent et une terrasse (`appendAwning`, `_appendTerrace`) — la salle déborde sur la rue, une boutique non. */
const AWNING_CLASSES = new Set(['restaurant', 'bar', 'cafe']);

/** Classes brutes de point d'intérêt qui reçoivent des pompes en façade (`_appendPumps`) plutôt qu'une terrasse — même position en devanture, un autre mobilier. */
const FUEL_CLASSES = new Set(['fuel']);

/** Personnalités qu'une caméra peut aller chercher au loin : elles signent le lieu. */
export const LANDMARK_PERSONALITIES = new Set(['castle', 'church', 'civic', 'culture', 'monument', 'mosque', 'rampart', 'ruin', 'station']);
/** Au-delà de cette hauteur, un bâtiment sans personnalité se voit aussi de loin. */
export const LANDMARK_MIN_HEIGHT_M = 25;

/**
 * Repère publié pour un bâtiment, ou `null` s'il n'en est pas un : une
 * personnalité de `LANDMARK_PERSONALITIES`, ou un volume d'au moins
 * `LANDMARK_MIN_HEIGHT_M`. `size` : plus grande demi-portée de l'emprise.
 */
export function buildingLandmark({ personality, name = null, box, base, top }) {
  if (!box || !Number.isFinite(base) || !Number.isFinite(top)) return null;
  const notable = LANDMARK_PERSONALITIES.has(personality);
  if (!notable && top - base < LANDMARK_MIN_HEIGHT_M) return null;
  return {
    x: box.cx,
    y: base,
    z: box.cz,
    top,
    size: box.long,
    short: box.short,
    angle: box.angle,
    kind: notable ? personality : 'tall',
    name,
  };
}

/** Rang d'une personnalité quand il faut en écarter, petit d'abord (un clocher se voit de loin, une devanture se compte par milliers). */
export const BUILDING_PERSONALITY_RANK = {
  rampart: 0,
  castle: 0,
  ruin: 0,
  mosque: 0,
  church: 0,
  hospital: 1,
  civic: 1,
  culture: 1,
  station: 1,
  school: 2,
  retail: 2,
  bakery: 3,
  shop: 4,
  fuel: 4,
};

/**
 * Trie les points d'intérêt classés et coupe au plafond : par rang d'abord,
 * les commerces nommés avant les anonymes, dont l'enseigne resterait muette,
 * par distance ensuite (le pendant du tri des empreintes, `BUILDING_MAX_COUNT`).
 * Ce qui reste sort dans un ordre lu au sol, que l'observateur ne change pas.
 *
 * `list` n'est pas modifiée.
 *
 * @param {Array<{kind:string, name?:string|null, distance:number}>} list
 * @param {number} [limit]
 */
export function sortPersonalities(list, limit = BUILDING_POI_MAX_COUNT) {
  const rank = (p) => BUILDING_PERSONALITY_RANK[p.kind] ?? 99;
  const byRank = (a, b) => rank(a) - rank(b) || !a.name - !b.name;
  const sorted = list.slice().sort((a, b) => byRank(a, b) || a.distance - b.distance);
  if (sorted.length > limit) sorted.length = limit;
  return sorted.sort((a, b) => byRank(a, b) || a.x - b.x || a.z - b.z);
}

/** Rayon sous lequel deux points d'intérêt de même nom et de même classe sont un seul commerce, en mètres. */
export const PERSONALITY_TWIN_RADIUS_M = 40;

/**
 * Fond les jumeaux : un même commerce revient d'une tuile voisine, ou deux
 * fois dans la donnée (le nœud et le bâtiment étiqueté). Chacun habillerait
 * son bâtiment, et l'enseigne se poserait deux fois. Le jumeau gardé est
 * choisi par position, pas par l'ordre des tuiles. Pure.
 *
 * @param {Array<{x:number,z:number,name:string|null,class:string|null}>} list
 */
export function mergeTwinPersonalities(list, radius = PERSONALITY_TWIN_RADIUS_M) {
  const ordered = list.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  const kept = [];
  const byName = new Map();
  for (const p of ordered) {
    if (p.name) {
      const namesakes = byName.get(p.name);
      if (!namesakes) byName.set(p.name, [p]);
      else if (namesakes.some((k) => k.class === p.class && Math.hypot(k.x - p.x, k.z - p.z) < radius)) continue;
      else namesakes.push(p);
    }
    kept.push(p);
  }
  return kept;
}

/** Débord, en mètres, au-delà duquel une partie n'appartient plus à la ruine qu'elle longe. */
export const RUIN_PART_MARGIN_M = 2;

/** Débord toléré d'une partie sur le contour de son édifice : les tuiles arrondissent l'un et l'autre à la quarantaine de centimètres. */
export const STRUCTURE_PART_MARGIN_M = 1;

/** Une partie de l'église qui dépasse son volume principal d'autant est son clocher. */
const STEEPLE_RATIO = 1.3;
/** Égout d'une nef dont la hauteur manque : sa largeur, dans une proportion d'église, bornée. */
const CHURCH_HEIGHT_RATIO = 0.55;
const CHURCH_MAX_EAVES_M = 24;
/** Au-delà de cette hauteur de mur, les baies d'une église grandissent avec lui. */
const CHURCH_WINDOW_WALL_M = 10;

/** Baies d'église à l'échelle du mur : une cathédrale n'a pas les lancettes d'une chapelle. */
function churchWindowsFor(windows, wallM) {
  const k = Math.min(2.6, Math.max(1, wallM / CHURCH_WINDOW_WALL_M));
  return k === 1 ? windows : { ...windows, heightM: windows.heightM * k, sillM: windows.sillM * k, widthM: windows.widthM * Math.sqrt(k), spacingM: windows.spacingM * Math.sqrt(k) };
}

/** Personnalités dont les parties contenues prennent l'allure. */
const STRUCTURAL_KINDS = new Set(['church', 'mosque', 'castle', 'rampart', 'civic', 'culture', 'station', 'school']);

/** Place d'une emprise dans `footprintBoxes` : minX, maxX, minZ, maxZ. */
const BOX_STRIDE = 4;

/**
 * Boîtes des emprises, à plat : chaque point d'intérêt les balaie toutes.
 * Une emprise illisible a une boîte vide, que rien ne touche.
 */
function footprintBoxes(candidates, boxed = (c) => c) {
  const boxes = new Float64Array(candidates.length * BOX_STRIDE);
  for (let i = 0, at = 0; i < candidates.length; i++, at += BOX_STRIDE) {
    const c = boxed(candidates[i]);
    boxes[at] = c.footprint ? c.minX : Infinity;
    boxes[at + 1] = c.footprint ? c.maxX : -Infinity;
    boxes[at + 2] = c.footprint ? c.minZ : Infinity;
    boxes[at + 3] = c.footprint ? c.maxZ : -Infinity;
  }
  return boxes;
}

/**
 * Donne à chaque point d'intérêt un seul bâtiment : le plus grand de ceux qui
 * le contiennent. Deux empreintes superposées (contour et partie, fragments)
 * porteraient sinon chacune la devanture. Un bâtiment n'a qu'une
 * personnalité : la première de `personalities` qui le choisit. Un édifice
 * religieux, un château ou un bâtiment tenu à la main (`named`) transmet
 * son style à ses parties contenues ;
 * seul son volume principal porte le clocher. Un point tenu à la main désigne
 * la plus petite emprise qui le contient, que ses voisins ne prennent pas. Pure.
 *
 * @param {Array<{footprint:Array<{x:number,z:number}>|null,area:number,x:number,z:number,
 *        minX:number,maxX:number,minZ:number,maxZ:number}>} candidates
 * @param {Array<{x:number,z:number}>} personalities Déjà triées par rang.
 * @returns {Map<Object,Object>} candidat → point d'intérêt.
 */
export function assignPersonalities(...args) { return finishGeneration(assignPersonalitiesSteps(...args)); }

export function* assignPersonalitiesSteps(candidates, personalities, outlines = []) {
  const owners = new Map();
  const taken = new Set();
  const available = [...candidates, ...outlines];
  // Chaque partie d'un édifice tenu à la main peut avoir son point, et son allure.
  const homes = new Map();
  for (const p of personalities) {
    if (!p.named) continue;
    let home = null;
    for (const c of available) {
      if (!c.footprint || p.x < c.minX || p.x > c.maxX || p.z < c.minZ || p.z > c.maxZ) continue;
      if (pointInRing(c.footprint, p.x, p.z) && (!home || c.area < home.area)) home = c;
    }
    if (home) homes.set(p, home);
  }
  const claimed = new Set(homes.values());
  const boxes = footprintBoxes(available, (c) => c.whole || c);
  for (const p of personalities) {
    yield;
    let best = p.named ? homes.get(p) ?? null : null;
    for (let i = 0, at = 0; !p.named && i < available.length; i++, at += BOX_STRIDE) {
      if (p.x < boxes[at] || p.x > boxes[at + 1] || p.z < boxes[at + 2] || p.z > boxes[at + 3]) continue;
      const c = available[i];
      // Une emprise creusée par une partie garde son tout : l'édifice reste le
      // plus grand qui contient le point, et ses parties restent les siennes.
      const w = c.whole || c;
      if (!pointInRing(w.footprint, p.x, p.z)) continue;
      const bw = best && (best.whole || best);
      if (!best || w.area > bw.area || (w.area === bw.area && (c.area > best.area || c.area === best.area && (c.x - best.x || c.z - best.z) < 0))) best = c;
    }
    // Une bibliothèque en pied d'immeuble n'en fait pas un palais, ni un ministère d'une tour.
    if (best && p.minAreaM2 && (best.whole || best).area < p.minAreaM2) continue;
    if (best && p.maxHeightM && buildingHeight(best.properties) > p.maxHeightM) continue;
    if (best && !taken.has(best)) {
      taken.add(best);
      const structural = p.named || STRUCTURAL_KINDS.has(p.kind);
      // Le cas courant, un commerce dans son bâtiment : il ne transmet rien à ses voisins.
      if (!structural && p.kind !== 'ruin' && !outlines.includes(best)) {
        if (!owners.has(best)) owners.set(best, p);
        continue;
      }
      const envelope = best.whole || best;
      const whole = envelope.footprint;
      const within = (q, margin) => pointInRing(whole, q.x, q.z) || whole.some((a, i, ring) => {
        const b = ring[(i + 1) % ring.length];
        const dx = b.x - a.x, dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(q.x - a.x - t * dx, q.z - a.z - t * dz) < margin;
      });
      const contains = (q) => within(q, 0.05);
      const holds = (q) => within(q, STRUCTURE_PART_MARGIN_M);
      // Une ruine absorbe les parties qui la touchent : son kit dessine l'édifice
      // entier, et les marches d'un monument modélisé en volumes sont des
      // jumelles dont une seule est gardée, pas forcément la plus large. Un
      // bâtiment tenu à la main aussi : ses ailes relevées à part débordent.
      const absorbs = p.kind === 'ruin' || p.named;
      const grouped = structural || outlines.includes(best);
      const touches = (c) => within(c, RUIN_PART_MARGIN_M) || c.footprint.some(contains);
      const m = Math.max(RUIN_PART_MARGIN_M, 0.05);
      const apart = (c) => c.minX > envelope.maxX + m || c.maxX < envelope.minX - m || c.minZ > envelope.maxZ + m || c.maxZ < envelope.minZ - m;
      const members = candidates.filter(c => c === best || c.footprint && !claimed.has(c) && !apart(c) && (grouped && c.footprint.every(holds) || absorbs && touches(c)));
      members.sort((a, b) => (b === best) - (a === best) || b.area - a.area || a.x - b.x || a.z - b.z);
      if (!structural && !absorbs) members.length = Math.min(1, members.length);
      // Un clocher relevé dispense d'en inventer un.
      const steepled = p.kind === 'church' && members.some((c) => c !== members[0] && buildingHeight(c.properties) > buildingHeight(members[0].properties) * STEEPLE_RATIO);
      for (const [i, c] of members.entries()) {
        if (!owners.has(c)) owners.set(c, i ? { ...p, secondary: true } : steepled ? { ...p, steepled } : p);
      }
    }
  }
  return owners;
}

/**
 * Les emprises des ruines que le bâti ne porte pas : un gabarit dans le plus
 * petit enclos historique qui contient le point (`ruinGabaritIn`), au nom de
 * la ruine, ou de l'enclos quand le sien est muet et que celui de l'enclos dit
 * la forme ; sans enclos, des murs arasés sur le point (`loneRuinGabarit`).
 * Un gabarit qui chevauche une emprise déjà là est écarté. Parcourt les ruines dans l'ordre du sol, jamais celui de la distance à l'observateur :
 * c'est lui qui tranche entre deux gabarits voisins. Pure.
 *
 * @returns {Array<{footprint:Array<{x:number,z:number}>, properties:Object, x:number, z:number,
 *   area:number, minX:number, maxX:number, minZ:number, maxZ:number}>}
 */
export function ruinGabarits(personalities, footprints, enclosures) {
  const ruins = personalities.filter((p) => p.kind === 'ruin').sort((a, b) => a.x - b.x || a.z - b.z);
  const taken = footprints.filter((c) => c.footprint);
  const housed = (p) => taken.some((c) => p.x >= c.minX && p.x <= c.maxX && p.z >= c.minZ && p.z <= c.maxZ && pointInRing(c.footprint, p.x, p.z));
  const placed = [];
  for (const p of ruins) {
    if (housed(p)) continue;
    let enclosure = null;
    for (const e of enclosures) {
      if (e.box && (!enclosure || e.area < enclosure.area) && e.rings.some((ring) => pointInRing(ring, p.x, p.z))) enclosure = e;
    }
    const name = p.name || (ruinFormByName(enclosure?.name) ? enclosure.name : null);
    const footprint = enclosure
      ? ruinGabaritIn({ x: p.x, z: p.z, form: ruinFormByName(name) ?? 'remains', enclosure })
      : loneRuinGabarit(p);
    if (!footprint) continue;
    const xs = footprint.map((q) => q.x), zs = footprint.map((q) => q.z);
    const bounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    if (taken.some((c) => c.minX < bounds.maxX && c.maxX > bounds.minX && c.minZ < bounds.maxZ && c.maxZ > bounds.minZ)) continue;
    const gabarit = {
      footprint,
      properties: { synthetic: true, name },
      x: (bounds.minX + bounds.maxX) / 2,
      z: (bounds.minZ + bounds.maxZ) / 2,
      area: ringArea(footprint),
      ...bounds,
    };
    taken.push(gabarit);
    placed.push(gabarit);
  }
  return placed;
}

/** Rapport d'aires au-dessus duquel deux empreintes superposées sont la même bâtisse. */
export const FOOTPRINT_TWIN_AREA_RATIO = 0.8;

/**
 * Écarte les empreintes qui en répètent une déjà gardée : même bâtisse lue
 * dans deux tuiles, ou deux fois dans la donnée, avec des sommets qui ne
 * coïncident pas. Extrudées toutes deux, leurs murs se disputeraient le pixel.
 * Jumelles : aires voisines, le centre de chacune dans l'autre, et le même
 * dessous — les parties empilées d'une tour se superposent ainsi sans se
 * répéter. La plus grande est gardée, à aire égale la plus à l'ouest : le
 * choix ne suit pas l'ordre de `candidates`, qui est celui des distances à
 * l'observateur. Pure.
 *
 * @param {Array<{footprint:Array<{x:number,z:number}>|null,area:number,x:number,z:number}>} candidates
 * @returns {Array} les candidats gardés, dans leur ordre.
 */
export function dropTwinFootprints(...args) { return finishGeneration(dropTwinFootprintsSteps(...args)); }

export function* dropTwinFootprintsSteps(candidates, cellM = 25) {
  const cells = new Map();
  const kept = new Set();
  let visited = 0;
  const ranked = [...candidates].sort((a, b) => b.area - a.area || a.x - b.x || a.z - b.z);
  for (const c of ranked) {
    if (++visited % 32 === 0) yield;
    const cx = Math.floor(c.x / cellM);
    const cz = Math.floor(c.z / cellM);
    let twin = false;
    if (c.footprint) {
      for (let i = -1; i <= 1 && !twin; i++) {
        for (let j = -1; j <= 1 && !twin; j++) {
          for (const k of cells.get(`${cx + i},${cz + j}`) || []) {
            if (
              Math.min(k.area, c.area) >= FOOTPRINT_TWIN_AREA_RATIO * Math.max(k.area, c.area) &&
              Math.abs(buildingMinHeight(k.properties) - buildingMinHeight(c.properties)) < 1 &&
              pointInRing(k.footprint, c.x, c.z) &&
              pointInRing(c.footprint, k.x, k.z)
            ) {
              twin = true;
              break;
            }
          }
        }
      }
    }
    if (twin) continue;
    kept.add(c);
    if (c.footprint) {
      const key = `${cx},${cz}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(c);
    }
  }
  return candidates.filter((c) => kept.has(c));
}

/** Rayon autour de l'observateur au-delà duquel on ignore un bâtiment, en mètres (le brouillard a déjà fondu le décor dans l'horizon). */
export const BUILDING_RADIUS_M = 1500;
/** Hauteur retenue quand la donnée n'en porte aucune. */
export const BUILDING_DEFAULT_HEIGHT = 7;
/** Hauteur d'un niveau, quand seule `building:levels` est connue. */
export const BUILDING_LEVEL_HEIGHT = 3.2;
/** Plafond de sécurité : au-delà, la donnée est suspecte. */
export const BUILDING_MAX_HEIGHT = 120;
/**
 * Nombre maximal de bâtiments retenus par reconstruction (protège le temps de
 * reconstruction, appliqué après tri par distance). Il ne retire jamais rien
 * à moins de `DECOR_STABLE_RADIUS_M`.
 */
export const BUILDING_MAX_COUNT = 1500;

/** Fenêtres allumées : portée (panneaux émissifs, le seul éclairage qui ne coûte rien : pas de lumière, pas d'ombre). */
export const WINDOW_RADIUS_M = DECOR_STABLE_RADIUS_M;

/**
 * Fenêtres de jour : portée. Couche différente de celles de la nuit (une
 * lumière, un panneau additif) : de jour une fenêtre est un trou sombre dans
 * le mur. Vont dans la géométrie opaque du bâti (éclairées par le soleil comme
 * le mur, sans appel de dessin de plus).
 */
export const PANE_RADIUS_M = DECOR_STABLE_RADIUS_M;

/** Débord de l'encadrement autour de la baie, en mètres. */
export const WINDOW_FRAME_M = 0.08;

/** Le vitrage vu de dehors, de jour : sombre en bas (intérieur), clair en haut (reflet du ciel), en dégradé de sommets. */
export const GLASS_DEEP = srgb('#39424c');
export const GLASS_SKY = srgb('#7f8d99');
/** L'encadrement : toujours plus clair que le mur, quel que soit le mur. */
export const WINDOW_FRAME_HEX = '#f2eee4';
export const WINDOW_FRAME_TINT = srgb(WINDOW_FRAME_HEX);
/** Encre de l'enseigne peinte (`appendShopfront`), même ton que l'encadrement, en CSS (c'est `LabelAtlas` qui peint). */
export const SHOPFRONT_LABEL_INK = WINDOW_FRAME_HEX;

/**
 * Volets : largeur d'un battant en part de la baie (moitié, pour couvrir la
 * baie une fois refermé), et part de fenêtres closes (comptent double, elles
 * donnent l'heure et la saison à une façade, ne s'allument pas la nuit).
 */
export const SHUTTER_WIDTH_RATIO = 0.5;
export const SHUTTER_CLOSED_SHARE = 0.14;
/** Décollement du mur (encadrement, vitrage, lumière de nuit, volets), en mètres — assez pour ne pas disputer le pixel du tampon de profondeur à 300 m. */
export const WINDOW_LIFT_M = { frame: 0.04, glass: 0.075, lamp: 0.092, shutter: 0.11 };

/** Soubassement : hauteur de la plinthe, et sa part de la couleur du mur (arête nette, posée en deux quadrilatères, pas interpolée). */
export const PLINTH_HEIGHT_M = 0.62;
export const PLINTH_SHADE = 0.72;
/** Part du mur d'une grange au plus qu'occupe son étable de pierre. */
export const BARN_BASE_SHARE = 0.45;

/**
 * Grille de fenêtres d'un pan de mur : rangs et niveaux effectivement
 * posables. Séparée pour que ce soit le seul endroit où une erreur
 * d'arithmétique produirait des fenêtres à cheval sur l'arête d'un mur.
 *
 * @param {number} length Longueur du pan, en mètres.
 * @param {number} height Hauteur du bâtiment, en mètres.
 * @returns {{columns:number, levels:number, spacing:number}}
 */
export function windowGrid(length, height, windows = defaultTheme.windows) {
  const spacing = windows.spacingM ?? windows.widthM * 2.6;
  // Marge d'au moins un demi-entraxe à chaque bout : une fenêtre n'est jamais
  // au ras de l'angle du mur. Les travées sont centrées sur le pan : une
  // façade symétrique se lit dessinée, pas imprimée depuis un angle.
  const columns = Math.max(0, Math.floor((length - spacing) / spacing));
  const first = (length - spacing * (columns - 1)) / 2;
  // Un rez-de-chaussée plus haut que les étages (`groundLevelM`) décale tout
  // ce qui est au-dessus.
  const ground = windows.groundLevelM ?? windows.levelM;
  const room = height - windows.sillM - windows.heightM;
  const levels = room < 0 ? 0 : room < ground ? 1 : 2 + Math.floor((room - ground) / windows.levelM);
  return { columns, levels, spacing, first, ground, levelM: windows.levelM };
}

/** Position d'une travée le long du pan. */
const gridAlong = (grid, column) => grid.first + column * grid.spacing;
/** Cote d'un niveau au-dessus de l'allège du rez-de-chaussée. */
const gridLevelOffset = (grid, level) => (level === 0 ? 0 : grid.ground + (level - 1) * grid.levelM);

/**
 * Bande du mot propre d'un bâtiment (`look.word`) sur un pan : dans le
 * trumeau qui sépare ses deux derniers rangs de baies. `null` si le pan n'a
 * pas deux rangs ou si le mot n'y tient pas.
 */
export function wordRowBand(length, floor, storeys, windows, word, marginM) {
  const grid = windowGrid(length, storeys, windows);
  const width = length - 2 * marginM;
  if (grid.levels < 2 || width < 2 * word.heightM) return null;
  const below = floor + windows.sillM + gridLevelOffset(grid, grid.levels - 2) + windows.heightM;
  const above = floor + windows.sillM + gridLevelOffset(grid, grid.levels - 1);
  if (above - below < word.heightM) return null;
  const middle = (below + above) / 2;
  return { bottom: middle - word.heightM / 2, top: middle + word.heightM / 2, width };
}

const LINEAR_TIMBER = new WeakMap();

/** `theme.timberFrame`, couleur linéaire. */
function timberLook(frame) {
  let out = LINEAR_TIMBER.get(frame);
  if (!out) LINEAR_TIMBER.set(frame, (out = { ...frame, color: srgb(frame.color) }));
  return out;
}

/** Hors ville et village, part des maisons éligibles à colombage : les autres sont crépies. */
export const TIMBER_SHARE = 0.5;
/** Portée d'un village autour de son point, en mètres : les tuiles n'en donnent pas le contour. */
export const VILLAGE_REACH_M = 600;
/** Sous cette emprise, c'est une remise ou un garage. */
export const TIMBER_MIN_AREA_M2 = 30;

/** Seule une maison traditionnelle est à colombage : ni annexe, ni toit plat, ni baies modernes, ni fonction reconnue. */
export function hasTimberFrame(style, shape, look, windows, { area, annex = false, settled = false, draw }) {
  return Boolean(style.timber && style.house && shape !== 'flat' && !look && !windows.kind &&
    !annex && area >= TIMBER_MIN_AREA_M2 && (settled || draw < TIMBER_SHARE));
}

/** Travée d'un colombage sans baies pour la donner, en mètres. */
const TIMBER_BAY_M = 2.2;

/** Poteaux et lisses d'un pan à colombage, calés sur la grille des baies. */
export function timberSpan(a, b, nx, nz, base, eaves, minHeight, look, profile, clearAbove = -Infinity) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const grid = windowGrid(length, eaves - base - minHeight, look);
  const posts = [];
  for (let c = 1; c < grid.columns; c++) posts.push((gridAlong(grid, c - 1) + gridAlong(grid, c)) / 2);
  // Pignon ou mur presque aveugle : des poteaux réguliers, sinon les écharpes s'étirent.
  if (!posts.length) {
    const bays = Math.round(length / TIMBER_BAY_M);
    for (let k = 1; k < bays; k++) posts.push((length * k) / bays);
  }
  const rails = [];
  for (let level = 0; level < grid.levels; level++) {
    const sill = base + minHeight + look.sillM + gridLevelOffset(grid, level);
    rails.push(sill - WINDOW_FRAME_M * 2 - 0.12, sill + look.heightM + WINDOW_FRAME_M);
  }
  // Au-dessus du soubassement (au point haut du pan) ou de la devanture.
  const floor = Math.max(clearAbove, base + minHeight, profile ? Math.max(...profile.y) + PLINTH_HEIGHT_M : -Infinity);
  return { a, b, nx, nz, floor, eaves, posts, rails };
}

/** Pas du relevé du sol au pied d'un mur, en mètres — de l'ordre d'une baie. */
export const WALL_GROUND_STEP_M = 2;

/**
 * Relevé du sol au pied d'un pan, bouts compris : ce que le décor du
 * rez-de-chaussée doit dépasser pour ne jamais être enterré. L'assise seule
 * ne suffit pas — c'est le point le plus bas de l'empreinte, et sur une pente
 * le sol remonte le long du mur.
 *
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 * @param {(x:number, z:number) => number} groundAt Altitude du sol, en mètres de scène.
 * @param {number} [step] Pas du relevé, en mètres.
 * @param {Object|null} [before] Relevé du pan qui finit en `a` : son dernier sol n'est pas relu.
 * @param {Object|null} [after] Relevé du pan qui part de `b`, de même.
 * @returns {{along:number[], y:number[]}}
 */
export function wallGroundProfile(a, b, groundAt, step = WALL_GROUND_STEP_M, before = null, after = null) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const count = Math.max(1, Math.ceil(length / step));
  const along = [];
  const y = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    along.push(t * length);
    if (i === 0 && before) y.push(before.y[before.y.length - 1]);
    else if (i === count && after) y.push(after.y[0]);
    else y.push(groundAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
  }
  return { along, y };
}

/**
 * Les relevés de tous les pans d'un contour. Deux pans se partagent leur
 * angle : il n'est lu qu'une fois, le sol étant ce que la pose coûte le plus.
 */
export function ringGroundProfiles(ring, groundAt) {
  const profiles = [];
  // Le bout d'un pan est interpolé : à l'arrondi près, ce n'est pas toujours
  // l'angle lui-même, et il se relit alors.
  const meets = (a, b) => a.x + (b.x - a.x) === b.x && a.y + (b.y - a.y) === b.y;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const last = i === ring.length - 1;
    const b = ring[last ? 0 : i + 1];
    const before = i > 0 && meets(ring[i - 1], a) ? profiles[i - 1] : null;
    const after = last && i > 0 && meets(a, b) ? profiles[0] : null;
    profiles.push(wallGroundProfile(a, b, groundAt, WALL_GROUND_STEP_M, before, after));
  }
  return profiles;
}

/** Sol le plus haut d'un relevé (`wallGroundProfile`) sur `[from, to]`, interpolé aux bornes. */
export function profileHighest(profile, from, to) {
  const { along, y } = profile;
  const at = (d) => {
    if (d <= along[0]) return y[0];
    const last = along.length - 1;
    if (d >= along[last]) return y[last];
    let i = 1;
    while (along[i] < d) i++;
    const t = (d - along[i - 1]) / (along[i] - along[i - 1]);
    return y[i - 1] + (y[i] - y[i - 1]) * t;
  };
  let highest = Math.max(at(from), at(to));
  for (let i = 0; i < along.length; i++) {
    if (along[i] > from && along[i] < to && y[i] > highest) highest = y[i];
  }
  return highest;
}

/**
 * Cote du haut du soubassement, ou `null` s'il n'y a pas lieu d'en poser :
 * une partie en surplomb (`min_height`) ne touche pas le sol, et un mur trop
 * bas se ferait manger entièrement par la bande.
 *
 * @param {number} base      Assise du bâtiment, en mètres.
 * @param {number} minHeight Hauteur du dessous, en mètres.
 * @param {number} eaves     Cote de l'égout.
 * @param {number} [heightM] Hauteur de la bande : l'étable de pierre d'une grange dépasse le soubassement.
 * @returns {number|null}
 */
export function plinthTopFor(base, minHeight, eaves, heightM = PLINTH_HEIGHT_M) {
  if (minHeight > 0.2) return null;
  const top = base + heightM;
  return top < eaves - 1 ? top : null;
}

/** Devanture : hauteur du bandeau de rez-de-chaussée d'un commerce (un niveau, ce qui distingue une vitrine d'un soubassement). */
export const SHOPFRONT_HEIGHT_M = 3.05;

/** Mur laissé entre le haut de la devanture et l'égout. */
export const SHOPFRONT_CLEARANCE_M = 1;

/** Cote haute de la devanture, ou `null` s'il n'y a pas de rez-de-chaussée à habiller (même garde que le soubassement, en plus large). */
export function shopfrontTopFor(base, minHeight, eaves) {
  if (minHeight > 0.2) return null;
  const top = base + SHOPFRONT_HEIGHT_M;
  return top <= eaves - SHOPFRONT_CLEARANCE_M ? top : null;
}

/**
 * Égout d'un commerce : relevé s'il le faut pour que la devanture tienne sous
 * lui. Un comble pentu sur un bâtiment bas descendrait sinon sous la vitrine,
 * et le commerce perdrait devanture, enseigne et mobilier. Pure.
 */
export function shopfrontEaves(eaves, frontFloor, minHeight) {
  if (minHeight > 0.2) return eaves;
  return Math.max(eaves, frontFloor + SHOPFRONT_HEIGHT_M + SHOPFRONT_CLEARANCE_M);
}

/** Portée à laquelle un pan cherche sa rue, depuis l'axe de la chaussée. */
export const STREET_FACADE_REACH_M = 20;
/** Pan plus court que ceci : un décrochement, pas une façade. */
const STREET_FACADE_MIN_M = 2;
/** Cosinus minimal entre la normale du pan et la direction de la rue : la rue doit être **devant**, pas sur le côté. */
const STREET_FACADE_MIN_COS = 0.7;

/** Au-delà de la portée, ce qu'on sonde encore pour l'axe d'une voie large : sa rive reste à portée, sans sortir des deux cases de l'index. */
const STREET_FACADE_AXIS_SLACK_M = 4;
/**
 * Rang d'une voie pour une devanture : la route, puis la desserte, puis le
 * sentier. Un rang l'emporte sur l'écart.
 */
const streetRank = (segment) =>
  segment.profile === 'track' || segment.profile === 'path' || segment.profile === 'cycleway' || segment.profile === 'steps'
    ? 2
    : segment.profile === 'lane' ? 1 : 0;
/** Écart équivalent à un rang de voie : plus que toute portée. */
const STREET_RANK_M = 1000;
/** Place d'une arête dans `streetEdges` : ses deux bouts, sa demi-largeur, la note de son rang. */
const STREET_EDGE_STRIDE = 6;

/** Arêtes de chaussée autour de l'emprise sondée, à plat : réserve réutilisée d'une emprise à l'autre. */
let streetEdges = new Float64Array(64 * STREET_EDGE_STRIDE);
let streetEdgeCount = 0;

/** Range dans `streetEdges` les arêtes à moins de `sounding` de la boîte de `ring`. */
function gatherStreetEdges(ring, roadIndex, sounding) {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minZ) minZ = p.y;
    if (p.y > maxZ) maxZ = p.y;
  }
  minX -= sounding; minZ -= sounding; maxX += sounding; maxZ += sounding;
  streetEdgeCount = 0;
  roadIndex.forEachNear(minX, minZ, maxX, maxZ, (segment, row) => {
    const p = segment.path[row];
    const q = segment.path[row + 1];
    const half = segment.halfWidth || 0;
    if (Math.max(p.x, q.x) + half < minX || Math.min(p.x, q.x) - half > maxX) return;
    if (Math.max(p.z, q.z) + half < minZ || Math.min(p.z, q.z) - half > maxZ) return;
    const at = streetEdgeCount++ * STREET_EDGE_STRIDE;
    if (at >= streetEdges.length) {
      const larger = new Float64Array(streetEdges.length * 2);
      larger.set(streetEdges);
      streetEdges = larger;
    }
    streetEdges[at] = p.x;
    streetEdges[at + 1] = p.z;
    streetEdges[at + 2] = q.x;
    streetEdges[at + 3] = q.z;
    streetEdges[at + 4] = half;
    streetEdges[at + 5] = streetRank(segment) * STREET_RANK_M;
  }, 0);
}

/**
 * Le pan qui fait face à la meilleure voie à portée de sa rive — rang, puis
 * écart —, et sa note `rang × STREET_RANK_M + écart` : `{ index: -1, score:
 * Infinity }` si aucun. `masked(x, z)` écarte un pan dont le devant est occupé.
 * Une seule requête d'index pour toute l'emprise : ses pans se partagent les
 * mêmes rues, et chacun n'y projette que les arêtes de sa portée.
 */
function facingStreet(ring, roadIndex, reach, masked = null) {
  let best = -1;
  let bestScore = Infinity;
  gatherStreetEdges(ring, roadIndex, reach + STREET_FACADE_AXIS_SLACK_M);
  const edges = streetEdges;
  const end = streetEdgeCount * STREET_EDGE_STRIDE;
  for (let i = 0; i < ring.length && end > 0; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < STREET_FACADE_MIN_M) continue;
    const nx = (b.y - a.y) / length;
    const nz = -(b.x - a.x) / length;
    const mx = (a.x + b.x) / 2;
    const mz = (a.y + b.y) / 2;
    let score = Infinity;
    for (let e = 0; e < end; e += STREET_EDGE_STRIDE) {
      const px = edges[e], pz = edges[e + 1], qx = edges[e + 2], qz = edges[e + 3], half = edges[e + 4];
      const rank = edges[e + 5];
      // Un rang moins bon que la note tenue ne la battra pas, si près soit-il.
      if (rank >= score || rank >= bestScore) continue;
      const far = reach + half + 0.01;
      if ((px < qx ? px : qx) > mx + far || (px > qx ? px : qx) < mx - far) continue;
      if ((pz < qz ? pz : qz) > mz + far || (pz > qz ? pz : qz) < mz - far) continue;
      const dx = qx - px, dz = qz - pz;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((mx - px) * dx + (mz - pz) * dz) / lengthSq)) : 0;
      const toX = px + dx * t - mx, toZ = pz + dz * t - mz;
      // Derrière le pan, ou trop de côté : refusé avant toute racine.
      const facing = toX * nx + toZ * nz;
      if (facing <= 0) continue;
      const distance = Math.hypot(toX, toZ);
      const gap = distance - half;
      if (gap > reach || distance < 1e-6) continue;
      if (facing / distance < STREET_FACADE_MIN_COS) continue;
      score = Math.min(score, rank + Math.max(0, gap));
    }
    // Deux pans d'angle à la même note : le premier du contour, pas le bruit.
    if (score > bestScore - 1e-3 || score === Infinity) continue;
    if (masked?.(mx + nx * FRONTAGE_PROBE_M, mz + nz * FRONTAGE_PROBE_M)) continue;
    bestScore = score;
    best = i;
  }
  return { index: best, score: bestScore };
}

/**
 * Indice du pan qui donne sur la rue, ou -1 si aucun : une enseigne, une
 * terrasse ne se posent que là. Une route à portée passe avant une desserte
 * plus proche, une desserte avant un sentier ; la portée se compte depuis la
 * rive, pour qu'une voie large ne se dérobe pas par sa largeur.
 *
 * @param {Array<{x:number,y:number}>} ring Empreinte, dans le sens de `_appendBuilding`.
 * @param {Object} roadIndex `RoadIndex` des chaussées.
 */
export function streetFacadeIndex(ring, roadIndex, reach = STREET_FACADE_REACH_M) {
  return facingStreet(ring, roadIndex, reach).index;
}

/** Deux emprises plus proches que ceci forment un ensemble : mur mitoyen relevé à main levée, ou fente entre deux corps. */
const ENSEMBLE_GAP_M = 2;
/** Profondeur sondée devant un pan : un corps voisin à cette distance le masque. */
const FRONTAGE_PROBE_M = 3;
/** Avance qu'il faut à un corps voisin pour prendre la devanture, à rang de voie égal : une rangée de mitoyennes sur la même rue ne se la passe pas. */
const FRONTAGE_GAIN_M = 5;

/**
 * Note de la façade d'une empreinte (mètres locaux `{x,z}`), comme
 * `facingStreet`, sur un pan que les autres corps de l'ensemble ne masquent pas.
 */
export function frontageScore(footprint, roadIndex, ensemble = []) {
  const points = footprint.map((p) => ({ x: p.x, y: p.z }));
  const ring = pointsSignedArea(points) < 0 ? points.reverse() : points;
  const masked = ensemble.length ? (x, z) => ensemble.some((o) => pointInRing(o, x, z)) : null;
  return facingStreet(ring, roadIndex, STREET_FACADE_REACH_M, masked).score;
}

/**
 * Le bloc d'un ensemble accolé qui porte la devanture d'un commerce dont le
 * point tombe dans un corps en retrait : le corps voisin à la meilleure façade
 * (`frontageScore`), si elle l'est nettement, ou `null`. Le relevé découpe souvent un
 * même établissement en corps et en annexes, et le point se pose n'importe où
 * dedans. Pure.
 *
 * @param {Object} home Candidat qui contient le point (`footprint`, `minX`…).
 * @param {Array<Object>} candidates
 * @param {(c:Object, ensemble:Array<Array<{x:number,z:number}>>) => number} gapOf
 *   Note de façade (`frontageScore`) d'un pan que les empreintes `ensemble` ne masquent pas.
 * @param {(c:Object) => boolean} free Vrai si le bloc n'a pas déjà sa personnalité.
 */
export function frontageBlock(home, candidates, gapOf, free) {
  return finishGeneration(frontageBlockSteps(home, candidates, gapOf, free));
}

/** Vrai si le contour de `ring` passe à moins de `m` du point ; l'intérieur ne compte pas. */
function outlineWithin(ring, x, z, m) {
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[i + 1 < n ? i + 1 : 0];
    const dx = b.x - a.x, dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
    const gx = x - (a.x + dx * t), gz = z - (a.z + dz * t);
    if (Math.sqrt(gx * gx + gz * gz) < m) return true;
  }
  return false;
}

function* frontageBlockSteps(home, candidates, gapOf, free, boxes = footprintBoxes(candidates)) {
  if (!home.footprint) return null;
  const m = ENSEMBLE_GAP_M;
  // Un sommet de `from` à moins de `m` du contour de `to`.
  const near = (from, to) => {
    for (const q of from.footprint) {
      if (q.x > to.maxX + m || q.x < to.minX - m || q.z > to.maxZ + m || q.z < to.minZ - m) continue;
      if (outlineWithin(to.footprint, q.x, q.z, m)) return true;
    }
    return false;
  };
  const members = [];
  const minX = home.minX - m, maxX = home.maxX + m, minZ = home.minZ - m, maxZ = home.maxZ + m;
  for (let i = 0, at = 0; i < candidates.length; i++, at += BOX_STRIDE) {
    if (boxes[at] > maxX || boxes[at + 1] < minX || boxes[at + 2] > maxZ || boxes[at + 3] < minZ) continue;
    const c = candidates[i];
    if (c === home) continue;
    if (near(c, home) || near(home, c)) members.push(c);
  }
  if (!members.length) return null;
  yield;
  const rings = [home, ...members].map((c) => c.footprint);
  const others = (c) => rings.filter((r) => r !== c.footprint);
  let best = null;
  let bestGap = gapOf(home, others(home)) - FRONTAGE_GAIN_M;
  for (const c of members) {
    if (!free(c)) continue;
    yield;
    const gap = gapOf(c, others(c));
    if (gap < bestGap || (gap === bestGap && best && (c.x - best.x || c.z - best.z) < 0)) {
      bestGap = gap;
      best = c;
    }
  }
  return best;
}

/** Part des maisons à toit pentu qui reçoivent une cheminée de toit. */
export const CHIMNEY_SHARE = 0.22;

/**
 * Position et gabarit d'une cheminée de toit sur une empreinte donnée. Pure —
 * voir `BuildingLayer._appendChimney` pour la géométrie qu'elle sert.
 *
 * Décalée du centre du faîtage plutôt que posée dessus : une cheminée au
 * milieu se lirait comme un clocher (voir `towerFoot`), une vraie cheminée
 * sort près d'un pignon.
 *
 * @param {{cx:number,cz:number,angle:number,long:number,short:number}} box
 * @returns {{x:number,z:number,side:number,height:number}}
 */
export function chimneyFootFor(frame, box) {
  const along = (randomAt(frame, box.cx, box.cz, 423) * 2 - 1) * box.long * 0.5;
  const across = (randomAt(frame, box.cx, box.cz, 427) * 2 - 1) * box.short * 0.35;
  const cos = Math.cos(box.angle);
  const sin = Math.sin(box.angle);
  return {
    x: box.cx + cos * along - sin * across,
    z: box.cz + sin * along + cos * across,
    side: 0.5 + randomAt(frame, box.cx, box.cz, 433) * 0.25,
    height: 1.1 + randomAt(frame, box.cx, box.cz, 439) * 0.6,
  };
}

/** Antenne de toit : un mât et deux râteaux, assez épais pour se lire de la rue. */
function appendAntenna(kit, yaw, colors, y = 0) {
  kit.box({ width: 0.12, height: 3.2, depth: 0.12, y, color: colors.steelDark });
  kit.box({ width: 1.6, height: 0.08, depth: 0.08, y: y + 2.9, yaw, color: colors.steelDark });
  kit.box({ width: 1.1, height: 0.08, depth: 0.08, y: y + 2.4, yaw, color: colors.steelDark });
}

/** Hauteur de mur minimale pour qu'un balcon ait un sens — l'ordre d'un étage. */
export const BALCONY_MIN_WALL_M = 5.4;
/** Largeur de façade minimale pour y poser un balcon. */
export const BALCONY_MIN_FACADE_M = 4;
/** Part des maisons de ville, assez hautes, qui reçoivent un balcon. */
export const BALCONY_SHARE = 0.24;

/**
 * Décalage local d'une pièce de balcon (le long de la façade `along`, en
 * sortie du mur `out`) vers un décalage du repère non tourné. Pure.
 *
 * `Kit.transform` tourne un point avant de le translater ; la translation
 * d'une pièce dont la géométrie porte elle-même `yaw` doit donc être donnée
 * **dans le repère déjà tourné**, pas dans celui de la façade — c'est ce que
 * cette fonction calcule. `yaw` suit la même convention que `roadsideYaw` et
 * `birdAt` : `atan2(dx, dz)` pour une direction `(dx, dz)`, ici la normale
 * sortante du pan porteur.
 */
export function balconyLocalToWorld(along, out, yaw) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return { x: along * cos + out * sin, z: -along * sin + out * cos };
}

/**
 * Gabarit d'un balcon sur une façade donnée. Pure.
 * @param {number} mx Milieu du pan porteur, x.
 * @param {number} mz Milieu du pan porteur, z.
 * @param {number} length Longueur du pan.
 * @param {number} base Assise du bâtiment.
 * @param {number} eaves Égout du toit.
 * @returns {{width:number,depth:number,level:number}}
 */
export function balconyGeometryFor(frame, mx, mz, length, base, eaves) {
  return {
    width: Math.min(length * 0.5, 1.7 + randomAt(frame, mx, mz, 443) * 1.1),
    depth: 0.9 + randomAt(frame, mx, mz, 449) * 0.5,
    // Le dernier étage entier sous l'égout, jamais plus haut : un balcon ne
    // flotte pas au-dessus du toit.
    level: Math.max(base + BALCONY_MIN_WALL_M - 2.6, eaves - 2.8),
  };
}

/**
 * Hauteur d'un bâtiment d'après ses attributs, en mètres.
 * Fonction pure : les schémas de tuiles varient d'un fournisseur à l'autre, et
 * c'est exactement le genre d'endroit où une régression passe inaperçue.
 */
export function buildingHeight(properties = {}) {
  const candidates = [
    properties.render_height,
    properties.height,
    properties['building:height'],
  ];
  for (const raw of candidates) {
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return Math.min(value, BUILDING_MAX_HEIGHT);
  }

  const levels = Number(properties.render_levels ?? properties.levels ?? properties['building:levels']);
  if (Number.isFinite(levels) && levels > 0) {
    return Math.min(levels * BUILDING_LEVEL_HEIGHT, BUILDING_MAX_HEIGHT);
  }
  return BUILDING_DEFAULT_HEIGHT;
}

/**
 * Hauteur que les tuiles OpenMapTiles donnent à un bâtiment sans hauteur ni
 * niveaux relevés. Elle ne dit rien du bâtiment, seulement que la donnée se tait.
 */
export const TILE_DEFAULT_RENDER_HEIGHT = 5;

/**
 * Vrai quand la donnée ne dit rien de la hauteur : aucun attribut, ou la seule
 * hauteur de repli des tuiles (`TILE_DEFAULT_RENDER_HEIGHT`). Pure.
 */
export function buildingHeightUnknown(properties = {}) {
  if (properties.height != null || properties['building:height'] != null) return false;
  if ((properties.render_levels ?? properties.levels ?? properties['building:levels']) != null) return false;
  const rendered = properties.render_height;
  return rendered == null || Number(rendered) === TILE_DEFAULT_RENDER_HEIGHT;
}

/** Hauteur du dessous du bâtiment (passages couverts, `min_height`). */
export function buildingMinHeight(properties = {}) {
  const value = Number(properties.render_min_height ?? properties.min_height ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.min(value, BUILDING_MAX_HEIGHT) : 0;
}

/**
 * Aire algébrique d'un anneau (formule du lacet). Le signe donne le sens de
 * parcours, dont dépend l'orientation des murs.
 * @param {Array<[number, number]>} ring
 */
export function ringSignedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return sum / 2;
}

/** `ringSignedArea` d'un contour de points `{x, y}`. */
function pointsSignedArea(points) {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    sum += (points[j].x - points[i].x) * (points[j].y + points[i].y);
  }
  return sum / 2;
}

/** Centre approximatif d'un anneau, en moyenne de ses sommets. */
export function ringCentroid(ring) {
  let x = 0;
  let y = 0;
  // Le dernier point répète le premier dans un anneau GeoJSON fermé.
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  for (let i = 0; i < n; i++) {
    x += ring[i][0];
    y += ring[i][1];
  }
  return [x / n, y / n];
}

/**
 * Vrai pour un contour dont les parties (`building:part`) sont publiées à part
 * dans la même couche : extrudé, il doublerait chacune d'elles — et avec lui sa
 * devanture, son enseigne et sa terrasse.
 */
export function isHiddenOutline(properties) {
  return properties?.hide_3d === true || properties?.hide_3d === 'true';
}

/** Extrait les anneaux extérieurs d'une géométrie GeoJSON de bâtiment. */
export function outerRings(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return geometry.coordinates.slice(0, 1);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((polygon) => polygon[0]).filter(Boolean);
  return [];
}

/**
 * Perce un pan de mur : encadrement, vitrage, volets — et, la nuit, la
 * lumière de celles qui sont allumées.
 *
 * Ce qui est matière (encadrement, vitre, volets) va dans la géométrie
 * opaque du bâti, éclairée par le soleil ; ce qui est lumière (fenêtre
 * allumée) va dans le maillage additif, qui ne s'allume que la nuit —
 * mélanger les deux donnerait des vitres qui brillent en plein jour.
 * Panneaux décollés du mur de quelques centimètres, en trois plans (sinon ils
 * se disputeraient le pixel).
 *
 * Fenêtre allumée, volets tirés, teinte d'ampoule : tout dépend uniquement
 * de la position au sol et du rang, pour rester stable d'une reconstruction
 * à l'autre.
 *
 * @param {Object} openings Budget : `{panes, budget, lit, frames}` ; `frames` reçoit encadrements et meneaux, sinon `walls`.
 * @param {Object} walls    Accumulateur de la géométrie opaque.
 * @param {{x:number, y:number}} a Début du pan, au sol.
 * @param {{x:number, y:number}} b Fin du pan, au sol.
 * @param {number} nx Normale sortante du mur, composante x.
 * @param {number} nz Normale sortante du mur, composante z.
 * @param {number} base      Assise du bâtiment.
 * @param {number} height    Hauteur du mur, de l'assise à l'égout.
 * @param {number} minHeight Hauteur du dessous (surplomb).
 * @param {Object} style    Habillage rendu par `buildingStyleAt`.
 * @param {Object} [look]   Dimensions de fenêtre du thème (`theme.windows`).
 * @param {Object} [options]
 * @param {Object} options.frame Repère local, qui ancre les tirages des baies.
 * @param {boolean} [options.skipGroundLevel] Vrai si le rez-de-chaussée a déjà
 *        reçu sa propre devanture (`appendShopfront`) : le niveau 0 de la
 *        grille générique ne se pose alors pas par-dessus, seuls les étages
 *        au-dessus gardent leurs fenêtres ordinaires.
 * @param {Object|null} [options.ground] Relevé du sol au pied du pan
 *        (`wallGroundProfile`) : une baie dont l'encadrement descendrait
 *        sous le haut du soubassement n'est pas posée, et la porte part du sol.
 *        Sans relevé, le sol est l'assise.
 * @param {number} [options.clearAbove] Cote sous laquelle aucune baie ne
 *        descend — le haut d'une devanture relevée par la pente.
 * @param {number[]|null} [options.door] Couleur de la porte d'entrée, ou
 *        `null` pour ne pas en percer. Elle prend la place d'une fenêtre du
 *        rez-de-chaussée, la plus centrale où elle tient sous l'étage.
 * @param {Array|null} [options.sink] Reçoit le centre de chaque fenêtre
 *        posée : `{x, y, z, level}`, sur le nu du mur.
 */
export function appendOpenings(
  openings,
  walls,
  a,
  b,
  nx,
  nz,
  base,
  height,
  minHeight,
  style,
  look = defaultTheme.windows,
  { frame, skipGroundLevel = false, ground = null, clearAbove = -Infinity, door = null, sink = null, allowAt = null } = {}
) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const storeys = height - minHeight;
  if (length < 3 || storeys < look.sillM + look.heightM) return;
  const frames = openings.frames ?? walls;

  const grid = windowGrid(length, storeys, look);
  const startLevel = skipGroundLevel ? 1 : 0;
  if (grid.columns === 0 || grid.levels <= startLevel) return;

  const floorUnder = (from, to) => (ground ? profileHighest(ground, from, to) : base + minHeight);
  const doorAt = startLevel === 0 && minHeight <= 0.2 && door && look.doorWidthM
    ? pickDoor(grid, look, floorUnder, base + minHeight, base + height)
    : null;

  // Vecteur unitaire le long du mur, et sa normale déjà fournie.
  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  const half = look.widthM / 2;
  const frameHalf = half + WINDOW_FRAME_M;
  const shutterWidth = look.widthM * SHUTTER_WIDTH_RATIO;
  const frameTint = look.frameTint ?? WINDOW_FRAME_TINT;

  // Un point du mur, décalé le long de lui et décollé de lui.
  const at = (along, lift) => ({
    x: a.x + ux * along + nx * lift,
    z: a.y + uz * along + nz * lift,
  });

  for (let c = 0; c < grid.columns; c++) {
    const along = gridAlong(grid, c);
    if (allowAt && !allowAt(along)) continue;
    // Travée aveugle : un mur sans baie entre deux fenêtres, tiré par travée.
    const blind = look.blindShare && grid.columns > 2 && doorAt?.column !== c &&
      randomAt(frame, a.x + ux * along, a.y + uz * along, 97) < look.blindShare;
    if (blind) continue;

    for (let level = startLevel; level < grid.levels; level++) {
      if (openings.panes >= openings.budget) return;

      if (doorAt && level === 0 && c === doorAt.column) {
        appendDoor(walls, at, along, ux, uz, nx, nz, doorAt.threshold, look, door);
        openings.panes++;
        continue;
      }

      const anchor = at(along, 0);
      const sill = base + minHeight + (level === 0 ? look.groundSillM ?? look.sillM : look.sillM) + gridLevelOffset(grid, level);
      const head = sill + look.heightM;
      const frameBottom = sill - WINDOW_FRAME_M;
      if (frameBottom < clearAbove) continue;
      if (ground && frameBottom < floorUnder(along - frameHalf, along + frameHalf) + PLINTH_HEIGHT_M) continue;
      const closed = style.shutters && randomAt(frame, anchor.x, anchor.z, level + 71) < SHUTTER_CLOSED_SHARE;

      // 1. L'encadrement : une bande claire tout autour de la baie. Sans lui,
      //    une fenêtre est un rectangle sombre collé sur un mur ; avec lui,
      //    c'est un percement. Il coûte un quadrilatère.
      const casing = at(along, WINDOW_LIFT_M.frame);
      pushPanel(
        frames,
        { x: casing.x - ux * frameHalf, y: casing.z - uz * frameHalf },
        { x: casing.x + ux * frameHalf, y: casing.z + uz * frameHalf },
        sill - WINDOW_FRAME_M,
        head + WINDOW_FRAME_M,
        nx,
        nz,
        frameTint,
        frameTint
      );

      // 2. Le vitrage — sauf volets clos, où il n'y a rien à voir derrière.
      if (!closed) {
        const glass = at(along, WINDOW_LIFT_M.glass);
        pushPanel(
          walls,
          { x: glass.x - ux * half, y: glass.z - uz * half },
          { x: glass.x + ux * half, y: glass.z + uz * half },
          sill,
          head,
          nx,
          nz,
          GLASS_DEEP,
          GLASS_SKY
        );
        // Meneau : la croisée à deux vantaux, une bande d'encadrement au milieu.
        if (look.mullion) {
          const bar = at(along, WINDOW_LIFT_M.shutter);
          pushPanel(
            frames,
            { x: bar.x - ux * WINDOW_FRAME_M * 0.5, y: bar.z - uz * WINDOW_FRAME_M * 0.5 },
            { x: bar.x + ux * WINDOW_FRAME_M * 0.5, y: bar.z + uz * WINDOW_FRAME_M * 0.5 },
            sill,
            head,
            nx,
            nz,
            frameTint,
            frameTint
          );
        }
      }

      // 3. Les volets : deux battants, ouverts de part et d'autre de la baie,
      //    ou rabattus dessus. Seules les maisons en portent — un immeuble ou
      //    un hangar n'en a pas, et c'est ce qui les distingue de loin.
      if (style.shutters) {
        const leaf = at(along, WINDOW_LIFT_M.shutter);
        // Ouverts, les battants sont contre l'encadrement, dehors ; fermés,
        // ils se rejoignent au milieu de la baie.
        const inner = closed ? 0 : frameHalf;
        const outer = closed ? half : frameHalf + shutterWidth;
        // Les deux bornes sont **toujours** passées dans l'ordre croissant le
        // long du mur : l'enroulement de `pushPanel` en dépend, et un battant
        // pris à l'envers a sa face avant tournée vers l'intérieur — donc
        // supprimé par le tri des faces arrière, donc invisible.
        for (const [from, to] of [
          [-outer, -inner],
          [inner, outer],
        ]) {
          pushPanel(
            walls,
            { x: leaf.x + ux * from, y: leaf.z + uz * from },
            { x: leaf.x + ux * to, y: leaf.z + uz * to },
            sill - WINDOW_FRAME_M,
            head + WINDOW_FRAME_M,
            nx,
            nz,
            style.shutter,
            style.shutter
          );
        }
      }

      openings.panes++;
      sink?.push({ x: anchor.x, y: (sill + head) / 2, z: anchor.z, level });

      // 4. La lumière. Une fenêtre aux volets clos ne s'allume pas : c'est
      //    précisément ce qu'on voit d'une rue de village la nuit.
      const lit = openings.lit;
      if (!lit || closed) continue;
      const glow = at(along, WINDOW_LIFT_M.glass);
      if (randomAt(frame, glow.x, glow.z, level + 1) > look.litShare) continue;

      // Teinte de l'ampoule : du blanc froid au jaune franc, tirée par
      // fenêtre. Toutes de la même couleur, un village ressemble à un écran.
      const warmth = randomAt(frame, glow.x, glow.z, level + 41);
      const color = [0.95, 0.78 + warmth * 0.16, 0.42 + warmth * 0.3];
      const lamp = at(along, WINDOW_LIFT_M.lamp);
      pushPanel(
        lit,
        { x: lamp.x - ux * half, y: lamp.z - uz * half },
        { x: lamp.x + ux * half, y: lamp.z + uz * half },
        sill,
        head,
        nx,
        nz,
        color,
        color
      );
    }
  }
}

/**
 * Vitrage continu d'un pan de mur, pour les familles qui ne sont pas une
 * grille (`windowFamilies`) : une bande par étage (`ribbon`), un mur-rideau
 * (`curtain`, la bande occupe l'étage), ou une seule bande haute sous la
 * toiture et une porte de quai (`clerestory`). Chaque bande est un
 * encadrement, un vitrage et des meneaux ; la nuit, elle s'allume par
 * travée de meneaux. Avec `pierM`, la bande se découpe en baies encadrées
 * chacune, séparées par un pilier de mur.
 */
export function appendGlazing(
  openings,
  walls,
  a,
  b,
  nx,
  nz,
  base,
  height,
  minHeight,
  look,
  { frame, skipGroundLevel = false, ground = null, clearAbove = -Infinity, door = null } = {}
) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const from = look.marginM;
  const to = length - look.marginM;
  if (to - from < 1.5) return;
  const frames = openings.frames ?? walls;
  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  const at = (along, lift) => ({ x: a.x + ux * along + nx * lift, z: a.y + uz * along + nz * lift });
  const frameTint = look.frameTint ?? WINDOW_FRAME_TINT;
  const floor = base + minHeight;
  const footing = ground ? profileHighest(ground, from, to) + PLINTH_HEIGHT_M : -Infinity;

  const bands = [];
  if (look.kind === 'clerestory') {
    const head = base + height - look.topM;
    if (head - look.heightM > floor + 2.5) bands.push({ sill: head - look.heightM, head, level: 0 });
  } else {
    for (let level = skipGroundLevel ? 1 : 0; ; level++) {
      const sill = floor + look.sillM + level * look.levelM;
      const head = sill + look.heightM;
      if (head > base + height - 0.3) break;
      bands.push({ sill, head, level });
    }
  }

  const panel = (lift, left, right, bottom, top, low, high = low, into = walls) => {
    const p = at(0, lift);
    pushPanel(into, { x: p.x + ux * left, y: p.z + uz * left }, { x: p.x + ux * right, y: p.z + uz * right }, bottom, top, nx, nz, low, high);
  };
  const bays = Math.max(1, Math.round((to - from) / look.mullionM));
  const step = (to - from) / bays;

  for (const { sill, head, level } of bands) {
    if (openings.panes >= openings.budget) return;
    if (sill - WINDOW_FRAME_M < clearAbove || sill - WINDOW_FRAME_M < footing) continue;
    const pier = look.pierM ?? 0;
    if (pier > 0) {
      for (let k = 0; k < bays; k++) {
        const left = from + k * step + pier / 2;
        const right = from + (k + 1) * step - pier / 2;
        panel(WINDOW_LIFT_M.frame, left - WINDOW_FRAME_M, right + WINDOW_FRAME_M, sill - WINDOW_FRAME_M, head + WINDOW_FRAME_M, frameTint, frameTint, frames);
        panel(WINDOW_LIFT_M.glass, left, right, sill, head, GLASS_DEEP, GLASS_SKY);
      }
    } else {
      panel(WINDOW_LIFT_M.frame, from - WINDOW_FRAME_M, to + WINDOW_FRAME_M, sill - WINDOW_FRAME_M, head + WINDOW_FRAME_M, frameTint, frameTint, frames);
      panel(WINDOW_LIFT_M.glass, from, to, sill, head, GLASS_DEEP, GLASS_SKY);
      for (let k = 1; k < bays; k++) {
        const along = from + k * step;
        panel(WINDOW_LIFT_M.shutter, along - WINDOW_FRAME_M * 0.5, along + WINDOW_FRAME_M * 0.5, sill, head, frameTint, frameTint, frames);
      }
    }
    openings.panes++;

    const lit = openings.lit;
    if (!lit) continue;
    for (let k = 0; k < bays; k++) {
      const left = from + k * step + pier / 2;
      const right = from + (k + 1) * step - pier / 2;
      const glow = at((left + right) / 2, WINDOW_LIFT_M.glass);
      if (randomAt(frame, glow.x, glow.z, level + 1) > look.litShare) continue;
      const warmth = randomAt(frame, glow.x, glow.z, level + 41);
      const color = [0.95, 0.78 + warmth * 0.16, 0.42 + warmth * 0.3];
      const p = at(0, WINDOW_LIFT_M.lamp);
      pushPanel(lit, { x: p.x + ux * left, y: p.z + uz * left }, { x: p.x + ux * right, y: p.z + uz * right }, sill, head, nx, nz, color, color);
    }
  }

  // Porte de quai d'un atelier : au milieu du pan, si elle tient sous la bande.
  if (door && look.kind === 'clerestory' && look.doorWidthM && length > look.doorWidthM + 2) {
    const along = length / 2;
    const half = look.doorWidthM / 2 + WINDOW_FRAME_M;
    const threshold = Math.max(floor, ground ? profileHighest(ground, along - half, along + half) : floor);
    const below = bands.length ? bands[0].sill - WINDOW_FRAME_M : base + height - 0.3;
    if (threshold + look.doorHeightM + WINDOW_FRAME_M <= below) {
      appendDoor(walls, at, along, ux, uz, nx, nz, threshold, look, door);
      openings.panes++;
    }
  }
}

/**
 * Colonne de la porte d'entrée et cote de son seuil, ou `null` : la plus
 * centrale dont la porte, posée sur le sol, tient sous l'encadrement de
 * l'étage et sous l'égout. Sur une pente, c'est ce qui la fait glisser vers
 * le bas du mur plutôt que de disparaître.
 */
function pickDoor(grid, look, floorUnder, floor, eaves) {
  const half = look.doorWidthM / 2 + WINDOW_FRAME_M;
  const ceiling = Math.min(floor + (look.groundLevelM ?? look.levelM) + look.sillM - WINDOW_FRAME_M, eaves - 0.2);
  const middle = (grid.columns - 1) / 2;
  const order = Array.from({ length: grid.columns }, (_, c) => c).sort(
    (c1, c2) => Math.abs(c1 - middle) - Math.abs(c2 - middle) || c1 - c2
  );
  for (const column of order) {
    const along = gridAlong(grid, column);
    const threshold = Math.max(floor, floorUnder(along - half, along + half));
    if (threshold + look.doorHeightM + WINDOW_FRAME_M <= ceiling) return { column, threshold };
  }
  return null;
}

/** Encadrement et vantail d'une porte, du seuil à son linteau — rien sous le seuil. */
function appendDoor(walls, at, along, ux, uz, nx, nz, threshold, look, color) {
  const half = look.doorWidthM / 2;
  const frameHalf = half + WINDOW_FRAME_M;
  const head = threshold + look.doorHeightM;
  const frame = at(along, WINDOW_LIFT_M.frame);
  pushPanel(
    walls,
    { x: frame.x - ux * frameHalf, y: frame.z - uz * frameHalf },
    { x: frame.x + ux * frameHalf, y: frame.z + uz * frameHalf },
    threshold,
    head + WINDOW_FRAME_M,
    nx,
    nz,
    WINDOW_FRAME_TINT,
    WINDOW_FRAME_TINT
  );
  const leaf = at(along, WINDOW_LIFT_M.glass);
  pushPanel(
    walls,
    { x: leaf.x - ux * half, y: leaf.z - uz * half },
    { x: leaf.x + ux * half, y: leaf.z + uz * half },
    threshold,
    head,
    nx,
    nz,
    color,
    color
  );
}

/** Mur rayé de `wallStripeSpans`, au-dessus d'un bas qui peut suivre la pente. */
function pushStripedWall(walls, a, b, low0, low1, nx, nz, spans, wallColor, stripeColor) {
  for (const span of spans) {
    const b0 = Math.min(Math.max(span.bottom, low0), span.top);
    const b1 = Math.min(Math.max(span.bottom, low1), span.top);
    if (b0 === span.top && b1 === span.top) continue;
    pushBand(walls, a, b, b0, b1, span.top, span.top, nx, nz, span.stripe ? stripeColor : wallColor);
  }
}

/**
 * Pan qui reçoit la porte d'une personnalité (`look.door`) : celui qui
 * regarde le plus à l'opposé du plus long, souvent adossé, parmi ceux d'au
 * moins `minLength`. `-1` s'il n'y en a pas.
 */
export function doorFacadeIndex(ring, longest, minLength) {
  if (longest < 0) return -1;
  const normal = (i) => {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return { x: (b.y - a.y) / length, z: -(b.x - a.x) / length, length };
  };
  const back = normal(longest);
  let best = -1, facing = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const n = normal(i);
    const dot = n.x * back.x + n.z * back.z;
    if (i !== longest && n.length >= minLength && dot < facing - 1e-6) {
      facing = dot;
      best = i;
    }
  }
  return best;
}

/** Porte d'une personnalité au milieu de son pan, posée sur le sol relevé. */
function appendFacadeDoor(walls, a, b, nx, nz, profile, door) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / length, uz = (b.y - a.y) / length;
  const at = (along, lift) => ({ x: a.x + ux * along + nx * lift, z: a.y + uz * along + nz * lift });
  const along = length / 2;
  const threshold = profileHighest(profile, along - door.widthM / 2, along + door.widthM / 2);
  appendDoor(walls, at, along, ux, uz, nx, nz, threshold, { doorWidthM: door.widthM, doorHeightM: door.heightM }, door.color);
}

/**
 * Hauteur de case visée pour le nom peint sur une enseigne, en mètres — voir
 * `appendShopfront`. Nettement moins que `SHOPFRONT_FASCIA_HEIGHT_M` (marge
 * au-dessus/dessous du texte). Un plafond, pas une cible : la largeur se
 * réduit d'elle-même si le nom est trop long (`fitLabelText`), jamais la hauteur.
 */
export const SHOPFRONT_LABEL_HEIGHT_M = 0.42;
export const SHOPFRONT_LABEL_MIN_HEIGHT_M = 0.14;

/**
 * Vitrine : un fond de salle chaud sous un reflet de ciel, plus clair que le
 * verre d'une fenêtre d'habitation, pour qu'une devanture ne se lise pas comme
 * un trou noir dans l'ombre.
 */
export const SHOP_GLASS_DEEP = srgb('#5a5249');
export const SHOP_GLASS_SKY = srgb('#93a1ab');
/** Porte de devanture : hauteur des vantaux sous l'imposte, et jour qu'il faut au-dessus pour poser la traverse. */
export const SHOPFRONT_DOOR_HEIGHT_M = 2.15;
/** Jour entre le haut du cadre d'une baie et le bas de l'auvent. */
export const SHOPFRONT_AWNING_CLEAR_M = 0.05;
export const SHOPFRONT_TRANSOM_MIN_M = 0.3;
/** Montant et traverse de la porte, et leur décollement : devant le verre, derrière la lampe. */
export const SHOPFRONT_STILE_M = 0.07;
export const SHOPFRONT_RAIL_LIFT_M = 0.085;
/** Lumière de vitrine : entre le verre et les montants, chaude, plus claire en haut, sous le plafonnier. */
export const SHOPFRONT_LAMP_LIFT_M = 0.08;
export const SHOP_LAMP_LOW = [0.9, 0.66, 0.36];
export const SHOP_LAMP_HIGH = [1, 0.86, 0.6];
/** Poignées : hauteur de leur milieu au-dessus du seuil, écart au montant, teinte laiton. */
export const SHOPFRONT_HANDLE_Y_M = 1.05;
export const SHOPFRONT_HANDLE_OFFSET_M = 0.12;
export const SHOPFRONT_HANDLE_TINT = srgb('#b89a5a');
/** Hauteur de vitrage en deçà de laquelle une baie de devanture, rognée par la pente, n'est pas posée. */
export const SHOPFRONT_MIN_BAY_M = 1.2;

/**
 * Découpe un pan de devanture en baies et, si la place le permet, une large
 * baie d'entrée centrale. `offset` compté depuis le milieu du pan, dans les
 * deux sens, pour centrer la composition sans qu'`appendShopfront` s'en soucie.
 *
 * @param {number} length Longueur du pan, en mètres.
 * @param {Object} [theme] `theme.shopfront`.
 * @returns {Array<{offset:number, halfWidth:number, door:boolean}>|null}
 *          `null` si même une seule baie ne tient pas sur ce pan.
 */
export function shopfrontLayout(length, theme = defaultTheme.shopfront) {
  const { windowWidthM, doorWidthM, marginM, gapM } = theme;
  const usable = length - marginM * 2;
  if (usable < windowWidthM) return null;

  const modules = [];
  if (usable >= doorWidthM) {
    modules.push({ offset: 0, halfWidth: doorWidthM / 2, door: true });
    for (const dir of [-1, 1]) {
      let edge = doorWidthM / 2 + gapM;
      while (edge + windowWidthM <= usable / 2) {
        modules.push({ offset: dir * (edge + windowWidthM / 2), halfWidth: windowWidthM / 2, door: false });
        edge += windowWidthM + gapM;
      }
    }
  } else {
    // Trop étroit pour une porte : uniquement des baies.
    const count = Math.floor((usable + gapM) / (windowWidthM + gapM));
    if (count === 0) return null;
    const used = count * windowWidthM + (count - 1) * gapM;
    const start = -used / 2 + windowWidthM / 2;
    for (let i = 0; i < count; i++) {
      modules.push({ offset: start + i * (windowWidthM + gapM), halfWidth: windowWidthM / 2, door: false });
    }
  }
  return modules.sort((m1, m2) => m1.offset - m2.offset);
}

/**
 * Perce la devanture d'un commerce sur son pan de façade : des baies, une
 * large baie d'entrée si la place le permet (`shopfrontLayout`), et
 * l'enseigne peinte au-dessus (voir `materials/labelAtlas.js`). Le
 * rez-de-chaussée générique (`appendOpenings`) ne se pose pas ici : c'est
 * l'appelant qui décide, d'après la valeur de retour.
 *
 * @param {Object} openings Budget de baies — le même que celui que lirait
 *        `appendOpenings` pour ce pan, partagé pour que la devanture compte
 *        dans le même plafond que le reste des fenêtres.
 * @param {Object} walls  Accumulateur de la géométrie opaque.
 * @param {Object} labels Accumulateur `{positions, uvs}` du texte peint.
 * @param {Object|null} atlas Instance `LabelAtlas`, ou `null` si les noms ne
 *        sont pas tenus à jour (repli sûr : le bandeau reste peint, sans nom).
 * @param {{x:number,y:number}} a Début du pan.
 * @param {{x:number,y:number}} b Fin du pan.
 * @param {number} nx Normale sortante, composante x.
 * @param {number} nz Normale sortante, composante z.
 * @param {number} base Assise du bâtiment.
 * @param {number} shopfrontTop Cote haute de la devanture (`shopfrontTopFor`).
 * @param {number} minHeight Hauteur du dessous (surplomb).
 * @param {string|null} name Nom du commerce, ou `null`.
 * @param {Object} [theme] `theme.shopfront`.
 * @param {Object|null} [ground] Relevé du sol au pied du pan
 *        (`wallGroundProfile`) : chaque baie part du sol qu'elle surplombe,
 *        et celle qui n'y garderait plus `SHOPFRONT_MIN_BAY_M` n'est pas posée.
 * @returns {boolean} vrai si une devanture articulée a été posée — l'appelant
 *          s'en sert pour savoir si le rez-de-chaussée générique doit encore
 *          se poser par-dessus.
 * @param {number} [glassTop] Cote sous laquelle les baies s'arrêtent : le bas
 *        de l'auvent (`awningBottom`), qui ne doit pas leur passer devant.
 */
export function appendShopfront(
  openings,
  walls,
  labels,
  atlas,
  a,
  b,
  nx,
  nz,
  base,
  shopfrontTop,
  minHeight,
  name,
  theme = defaultTheme.shopfront,
  ground = null,
  glassTop = Infinity
) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const modules = shopfrontLayout(length, theme);
  if (!modules) return false;

  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  // Même convention que le `at()` interne d'`appendOpenings` : un point du
  // mur, décalé le long de lui et décollé de lui — `.z` porte le `y` du plan
  // (x, y) de l'empreinte, qui est le `z` de la scène.
  const at = (along, lift) => ({ x: a.x + ux * along + nx * lift, z: a.y + uz * along + nz * lift });

  const bottomSill = base + minHeight + theme.sillM;
  const head = Math.min(shopfrontTop - theme.fasciaHeightM - theme.fasciaGapM, glassTop - WINDOW_FRAME_M - SHOPFRONT_AWNING_CLEAR_M);
  if (head <= bottomSill) return false;

  for (const module of modules) {
    if (openings && openings.panes >= openings.budget) break;
    const along = length / 2 + module.offset;
    const frameHalf = module.halfWidth + WINDOW_FRAME_M;
    const floor = ground ? profileHighest(ground, along - frameHalf, along + frameHalf) : -Infinity;
    // La porte descend au seuil, sans allège : c'est elle qui dit l'entrée.
    const sill = module.door
      ? Math.max(bottomSill - theme.sillM, floor)
      : Math.max(bottomSill, floor + theme.sillM);
    if (head - sill < SHOPFRONT_MIN_BAY_M) continue;

    const frame = at(along, WINDOW_LIFT_M.frame);
    const span = (p, half) => [
      { x: p.x - ux * half, y: p.z - uz * half },
      { x: p.x + ux * half, y: p.z + uz * half },
    ];
    const [frameA, frameB] = span(frame, frameHalf);
    pushPanel(walls, frameA, frameB, module.door ? sill : sill - WINDOW_FRAME_M, head + WINDOW_FRAME_M, nx, nz, WINDOW_FRAME_TINT, WINDOW_FRAME_TINT);

    const [glassA, glassB] = span(at(along, WINDOW_LIFT_M.glass), module.halfWidth);
    pushPanel(walls, glassA, glassB, sill, head, nx, nz, SHOP_GLASS_DEEP, SHOP_GLASS_SKY);
    // La nuit, la vitrine reste éclairée, toute : un commerce ne tire pas ses
    // volets baie par baie. Sous les montants de la porte, qui restent lisibles.
    if (openings?.lit) {
      const [lampA, lampB] = span(at(along, SHOPFRONT_LAMP_LIFT_M), module.halfWidth);
      pushPanel(openings.lit, lampA, lampB, sill, head, nx, nz, SHOP_LAMP_LOW, SHOP_LAMP_HIGH);
    }

    if (module.door) {
      // Deux vantaux sous une imposte : un montant au milieu, une traverse à
      // hauteur de porte si la baie monte assez au-dessus.
      const rail = at(along, SHOPFRONT_RAIL_LIFT_M);
      const transom = sill + SHOPFRONT_DOOR_HEIGHT_M;
      const leafTop = head - transom >= SHOPFRONT_TRANSOM_MIN_M ? transom : head;
      const [stileA, stileB] = span(rail, SHOPFRONT_STILE_M / 2);
      pushPanel(walls, stileA, stileB, sill, leafTop, nx, nz, WINDOW_FRAME_TINT, WINDOW_FRAME_TINT);
      if (leafTop < head) {
        const [railA, railB] = span(rail, module.halfWidth);
        pushPanel(walls, railA, railB, leafTop - SHOPFRONT_STILE_M / 2, leafTop + SHOPFRONT_STILE_M / 2, nx, nz, WINDOW_FRAME_TINT, WINDOW_FRAME_TINT);
      }
      // Les poignées, de part et d'autre du montant.
      const handleY = sill + SHOPFRONT_HANDLE_Y_M;
      for (const side of [-1, 1]) {
        const [handleA, handleB] = span(at(along + side * SHOPFRONT_HANDLE_OFFSET_M, SHOPFRONT_RAIL_LIFT_M), 0.02);
        pushPanel(walls, handleA, handleB, handleY - 0.18, handleY + 0.18, nx, nz, SHOPFRONT_HANDLE_TINT, SHOPFRONT_HANDLE_TINT);
      }
    }

    if (openings) openings.panes++;
  }

  // L'enseigne : peinte sur le bandeau déjà en place au-dessus des baies,
  // hors de la colonne du drapeau (`shopfrontFreeSpan`) qui la couperait.
  if (atlas && labels && name) {
    const free = shopfrontFreeSpan(length, theme.marginM);
    const availableWidthM = free.end - free.start;
    const maxWidthPx = Math.max(1, availableWidthM * LABEL_PX_PER_M);
    const maxFontPx = labelFontPxForCellHeight(SHOPFRONT_LABEL_HEIGHT_M * LABEL_PX_PER_M);
    const minFontPx = labelFontPxForCellHeight(SHOPFRONT_LABEL_MIN_HEIGHT_M * LABEL_PX_PER_M);
    const uv = availableWidthM > 0 ? atlas.place(name, { maxWidthPx, maxFontPx, minFontPx, color: SHOPFRONT_LABEL_INK }) : null;
    if (uv) {
      // Au plancher de fonte, un nom long déborde sa case : on le borne à la
      // portion libre plutôt que de le laisser passer sous le drapeau.
      const halfWidth = Math.min(uv.widthPx / LABEL_PX_PER_M, availableWidthM) / 2;
      const textHeight = uv.heightPx / LABEL_PX_PER_M;
      const fasciaMid = shopfrontTop - theme.fasciaHeightM / 2;
      const centre = at((free.start + free.end) / 2, WINDOW_LIFT_M.glass);
      pushLabelQuad(
        labels,
        { x: centre.x - ux * halfWidth, y: centre.z - uz * halfWidth },
        { x: centre.x + ux * halfWidth, y: centre.z + uz * halfWidth },
        fasciaMid - textHeight / 2,
        fasciaMid + textHeight / 2,
        uv
      );
    }
  }

  return true;
}

/** Icône Tabler d'une classe `poi` brute, ou le repli générique. Fonction pure. */
export function shopfrontIconFor(klass, theme = defaultTheme.shopfront) {
  return theme.icons[klass] || theme.iconDefault;
}

/** Largeur du panneau, du mur vers la rue, en mètres. */
export const BLADE_SIGN_WIDTH_M = 0.9;
/** Hauteur du panneau, en mètres : le pictogramme, et le nom dessous. */
export const BLADE_SIGN_PANEL_HEIGHT_M = 1.15;
/** Distance du mur au centre du panneau, en mètres — la longueur du bras. */
export const BLADE_SIGN_REACH_M = 0.55;
/** Hauteur du bas du panneau au-dessus du sol, en mètres — dégagement piéton. */
export const BLADE_SIGN_BOTTOM_M = 2.2;
/** Décalage du panneau depuis le bord du pan, en mètres. */
export const BLADE_SIGN_INSET_M = 0.9;
/** Épaisseur du panneau, en mètres (deux faces réellement séparées, pas doublées sans épaisseur — l'arête se voit de biais). */
export const BLADE_SIGN_THICKNESS_M = 0.1;
/** Hauteur d'une tige de fixation, en mètres — un plat, pas une tringle ronde. */
export const BLADE_SIGN_ROD_HEIGHT_M = 0.05;
/** Retrait d'une tige depuis le bord haut ou bas du panneau, en mètres. */
export const BLADE_SIGN_ROD_INSET_M = 0.08;
/** Écart laissé entre le drapeau et ce qui longe le mur (nom peint, auvent), en mètres. */
export const BLADE_SIGN_CLEARANCE_M = 0.3;
/** Métal galvanisé des tiges — le même ton que le mobilier, voir
 *  `theme.furniture.colors.galvanised`. */
const BLADE_SIGN_ROD_COLOR = srgb('#b8bcc0');

/** Abscisse du drapeau le long du pan, depuis `a`. Fonction pure. */
export function bladeSignInset(length) {
  return Math.min(BLADE_SIGN_INSET_M, length / 2);
}

/**
 * Portion du pan, comptée depuis `a`, que le drapeau laisse libre : le nom
 * peint et l'auvent s'y tiennent, sans quoi le panneau, planté en travers,
 * les couperait. `end` garde `endMarginM` du bout opposé. Fonction pure.
 */
export function shopfrontFreeSpan(length, endMarginM) {
  return {
    start: bladeSignInset(length) + BLADE_SIGN_THICKNESS_M / 2 + BLADE_SIGN_CLEARANCE_M,
    end: length - endMarginM,
  };
}

/**
 * Enseigne en drapeau : un panneau planté perpendiculairement au mur, porté
 * par deux tiges, lisible par qui remonte le trottoir. Chaque face porte une
 * carte peinte (`LabelAtlas.placeSign`) — fond à la couleur de la devanture,
 * icône Tabler (`shopfrontIconFor`) et nom dessous — qui, comme le nom au
 * mur, n'est pas éclairée et luit donc la nuit. Posée près d'un bout du pan
 * (`bladeSignInset`), pas en son centre, pour ne pas bloquer l'entrée.
 *
 * Ne dépend pas d'`appendShopfront` : une façade trop étroite pour une porte
 * garde son enseigne en drapeau.
 *
 * @param {Object} walls  Accumulateur de la géométrie opaque.
 * @param {Object} labels Accumulateur `{positions, uvs}` du texte peint.
 * @param {Object|null} atlas Instance `LabelAtlas`, ou `null` pour ne rien peindre.
 * @param {{x:number,y:number}} a Début du pan.
 * @param {{x:number,y:number}} b Fin du pan.
 * @param {number} nx Normale sortante, composante x.
 * @param {number} nz Normale sortante, composante z.
 * @param {number} base Sol de la façade (le plus haut, sur une pente) : le dégagement piéton se compte depuis lui.
 * @param {number} minHeight Hauteur du dessous (surplomb).
 * @param {string|null} klass Classe brute du point d'intérêt (`shopfrontIconFor`).
 * @param {string|null} name Nom du commerce, ou `null` : la carte ne porte alors que l'icône.
 * @param {string} front Couleur CSS de la devanture, fond du panneau.
 * @param {Object} [theme] `theme.shopfront` — sa table `icons`/`iconDefault`.
 */
export function appendShopSignBlade(walls, labels, atlas, a, b, nx, nz, base, minHeight, klass, name, front, theme = defaultTheme.shopfront) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const inset = bladeSignInset(length);
  if (inset <= 0) return;

  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  const mountX = a.x + ux * inset;
  const mountZ = a.y + uz * inset;
  const bottom = base + minHeight + BLADE_SIGN_BOTTOM_M;
  const top = bottom + BLADE_SIGN_PANEL_HEIGHT_M;

  const half = BLADE_SIGN_WIDTH_M / 2;
  const inner = { x: mountX + nx * (BLADE_SIGN_REACH_M - half), y: mountZ + nz * (BLADE_SIGN_REACH_M - half) };
  const outer = { x: mountX + nx * (BLADE_SIGN_REACH_M + half), y: mountZ + nz * (BLADE_SIGN_REACH_M + half) };

  // Le panneau de fond : deux vraies faces, décollées le long de la tangente
  // du mur (`ux, uz`) — c'est cet axe-là que la normale géométrique de
  // chaque face regarde (voir la note de `pushLabelQuad`), donc c'est lui
  // qui donne l'épaisseur, pas la normale du mur (`nx, nz`), qui donne la
  // portée du bras.
  const panelColor = srgb(front);
  const halfThickness = BLADE_SIGN_THICKNESS_M / 2;
  const offset = (p, sign) => ({ x: p.x + ux * sign * halfThickness, y: p.y + uz * sign * halfThickness });
  const innerFront = offset(inner, -1);
  const outerFront = offset(outer, -1);
  const innerBack = offset(inner, 1);
  const outerBack = offset(outer, 1);
  pushPanel(walls, innerFront, outerFront, bottom, top, nx, nz, panelColor, panelColor);
  pushPanel(walls, outerBack, innerBack, bottom, top, -nx, -nz, panelColor, panelColor);

  // Deux tiges, du mur à la face intérieure du panneau, une près de chaque
  // bord — un plat fin plutôt qu'un rond, pour rester une paire de
  // `pushPanel` comme tout le reste de cette fonction.
  const rodHalf = BLADE_SIGN_ROD_HEIGHT_M / 2;
  const wallPoint = { x: mountX, y: mountZ };
  for (const rodY of [bottom + BLADE_SIGN_ROD_INSET_M, top - BLADE_SIGN_ROD_INSET_M]) {
    pushPanel(
      walls,
      wallPoint,
      inner,
      rodY - rodHalf,
      rodY + rodHalf,
      nx,
      nz,
      BLADE_SIGN_ROD_COLOR,
      BLADE_SIGN_ROD_COLOR
    );
    pushPanel(
      walls,
      inner,
      wallPoint,
      rodY - rodHalf,
      rodY + rodHalf,
      -nx,
      -nz,
      BLADE_SIGN_ROD_COLOR,
      BLADE_SIGN_ROD_COLOR
    );
  }

  if (!atlas || !labels) return;

  const uv = atlas.placeSign({
    icon: shopfrontIconFor(klass, theme),
    name,
    widthPx: BLADE_SIGN_WIDTH_M * LABEL_PX_PER_M,
    heightPx: BLADE_SIGN_PANEL_HEIGHT_M * LABEL_PX_PER_M,
    background: front,
    ink: SHOPFRONT_LABEL_INK,
  });
  if (!uv) return;

  // Décollée de chaque face du panneau — plus loin que son épaisseur, sans
  // quoi la carte se disputerait le pixel avec la face qu'elle recouvre,
  // même raison que `WINDOW_LIFT_M` ailleurs.
  const lift = halfThickness + 0.01;
  const cardInnerFront = { x: inner.x - ux * lift, y: inner.y - uz * lift };
  const cardOuterFront = { x: outer.x - ux * lift, y: outer.y - uz * lift };
  const cardInnerBack = { x: inner.x + ux * lift, y: inner.y + uz * lift };
  const cardOuterBack = { x: outer.x + ux * lift, y: outer.y + uz * lift };

  pushLabelQuad(labels, cardInnerFront, cardOuterFront, bottom, top, uv);
  pushLabelQuad(labels, cardOuterBack, cardInnerBack, bottom, top, uv);
}

/**
 * Auvent d'un restaurant, d'un bar ou d'un café (`AWNING_CLASSES`) : des stores
 * bannes rayés, la toile tirée du thème (`theme.shopfront.awningColors`)
 * alternée de lés écrus, tendus depuis le bas du bandeau d'enseigne
 * (`appendShopfront` peint le nom juste au-dessus), sur la portion que le
 * drapeau laisse libre (`shopfrontFreeSpan`). Une longue façade en reçoit
 * plusieurs, d'au plus `awningSegmentMaxM`, séparés d'un jour, plutôt qu'une
 * planche d'un bout à l'autre. Chaque store est un pan mince penché vers la
 * rue, fermé par-dessus et par-dessous, et terminé par un lambrequin vertical
 * qui se lit de face comme d'en dessous.
 *
 * @param {Object} walls Accumulateur de la géométrie opaque.
 * @param {{x:number,y:number}} a Début du pan de façade.
 * @param {{x:number,y:number}} b Fin du pan.
 * @param {number} nx Normale sortante, composante x.
 * @param {number} nz Normale sortante, composante z.
 * @param {number} shopfrontTop Cote haute de la devanture (`shopfrontTopFor`).
 * @param {number[]} color Couleur de la toile, linéaire.
 * @param {Object} [theme] `theme.shopfront`.
 */
export function appendAwning(walls, a, b, nx, nz, shopfrontTop, color, theme = defaultTheme.shopfront) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const free = shopfrontFreeSpan(length, theme.awningMarginM);
  const span = free.end - free.start;
  if (span <= 0.6) return;

  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  const at = (along, lift, y) => ({ x: a.x + ux * along + nx * lift, y, z: a.y + uz * along + nz * lift });

  const innerY = awningTop(shopfrontTop, theme);
  const outerY = innerY - theme.awningDropM;
  const depth = theme.awningDepthM;
  const thick = theme.awningThicknessM;
  const valance = theme.awningValanceM ?? 0;
  const cream = theme.awningStripeColor ? srgb(theme.awningStripeColor) : color;
  const stripe = theme.awningStripeM || span;

  const segmentMax = theme.awningSegmentMaxM || span;
  const gap = theme.awningSegmentGapM ?? 0;
  const count = Math.max(1, Math.ceil((span + gap) / (segmentMax + gap)));
  const width = (span - gap * (count - 1)) / count;

  for (let s = 0; s < count; s++) {
    const start = free.start + s * (width + gap);
    // Des lés entiers, centrés : un nombre impair pour finir sur la toile aux deux rives.
    let lanes = Math.max(1, Math.round(width / stripe));
    if (lanes % 2 === 0) lanes += 1;
    const lane = width / lanes;
    for (let k = 0; k < lanes; k++) {
      const l0 = start + k * lane;
      const l1 = l0 + lane;
      const tint = k % 2 === 0 ? color : cream;
      const innerLeft = at(l0, 0, innerY);
      const innerRight = at(l1, 0, innerY);
      const outerRight = at(l1, depth, outerY);
      const outerLeft = at(l0, depth, outerY);
      const drop = (p, dy) => ({ x: p.x, y: p.y - dy, z: p.z });
      pushFacetQuad(walls, innerLeft, innerRight, outerRight, outerLeft, tint); // dessus
      pushFacetQuad(walls, drop(outerLeft, thick), drop(outerRight, thick), drop(innerRight, thick), drop(innerLeft, thick), tint); // dessous
      // Lambrequin : la retombée verticale de la rive avant, face à la rue et
      // vers le mur, pour rester lisible d'en dessous.
      const hang = Math.max(thick, valance);
      pushFacetQuad(walls, outerLeft, outerRight, drop(outerRight, hang), drop(outerLeft, hang), tint);
      if (valance > thick) {
        const back = (p) => ({ x: p.x - nx * 0.01, y: p.y, z: p.z - nz * 0.01 });
        pushFacetQuad(walls, back(outerRight), back(outerLeft), drop(back(outerLeft), hang), drop(back(outerRight), hang), tint);
      }
    }
    // Joues : les deux flancs triangulaires du store, dans sa toile.
    for (const [along, sign] of [[start, -1], [start + width, 1]]) {
      const wall = at(along, 0, innerY);
      const tip = at(along, depth, outerY);
      const low = { x: tip.x, y: tip.y - Math.max(thick, valance), z: tip.z };
      const side = (p) => ({ x: p.x + ux * sign * 0.005, y: p.y, z: p.z + uz * sign * 0.005 });
      if (sign > 0) pushFacetQuad(walls, side(wall), side(tip), side(low), side({ x: wall.x, y: wall.y - thick, z: wall.z }), color);
      else pushFacetQuad(walls, side(wall), side({ x: wall.x, y: wall.y - thick, z: wall.z }), side(low), side(tip), color);
    }
  }
}

/** Accroche de l'auvent : au pied du bandeau d'enseigne, au-dessus du cadre des baies. */
export function awningTop(shopfrontTop, theme) {
  return shopfrontTop - theme.fasciaHeightM;
}

/** Bas du lambrequin, sous lequel les baies s'arrêtent (`appendShopfront`). */
export function awningBottom(shopfrontTop, theme) {
  return awningTop(shopfrontTop, theme) - theme.awningDropM - Math.max(theme.awningThicknessM, theme.awningValanceM ?? 0);
}

/** Rayon auquel les chaises entourent une table de terrasse, en mètres. */
export const TERRACE_CHAIR_RADIUS_M = 0.55;
/** Nombre de chaises par table — trois, pas quatre : une table de terrasse fait face à la rue, pas à elle-même. */
export const TERRACE_CHAIR_COUNT = 3;
/** Hauteur de l'assise d'une chaise de terrasse (pied + galette), en mètres. */
export const TERRACE_SEAT_HEIGHT_M = 0.49;
/** Hauteur du plateau d'une table de terrasse, en mètres. */
export const TERRACE_TABLE_HEIGHT_M = 0.76;

/** Centres des assises autour d'une table posée en `(x, y, z)` — mêmes angles que `buildTerraceKit`. */
export function terraceChairs(x, y, z) {
  const chairs = [];
  for (let i = 0; i < TERRACE_CHAIR_COUNT; i++) {
    const angle = (i / TERRACE_CHAIR_COUNT) * Math.PI * 2;
    chairs.push({
      x: x + Math.cos(angle) * TERRACE_CHAIR_RADIUS_M,
      y: y + TERRACE_SEAT_HEIGHT_M,
      z: z + Math.sin(angle) * TERRACE_CHAIR_RADIUS_M,
    });
  }
  return chairs;
}

// Positions d'une pièce du catalogue translatée, versées par paquets (`_pushKitAt`).
const SHIFTED_KIT = new Float64Array(3 * 256);

/**
 * Une table de terrasse et ses chaises, radialement symétriques — aucune
 * orientation à leur donner, qu'on les pose au bord d'un trottoir rectiligne
 * ou d'un angle de rue. Nappée en blanc pour un restaurant, plateau bois nu
 * pour un bar.
 *
 * @param {boolean} dressed Vrai pour un restaurant (table dressée).
 * @param {Object} colors `theme.furniture.colors`.
 */
function buildTerraceKit(dressed, colors) {
  const kit = new Kit(colors);
  const legColor = colors.steelDark;
  const topColor = dressed ? colors.white : colors.wood;

  kit.cylinder({ radiusBottom: 0.03, radiusTop: 0.03, height: 0.72, radial: 8, color: legColor });
  kit.cylinder({ radiusBottom: 0.34, radiusTop: 0.34, height: 0.04, radial: 12, y: 0.72, color: topColor });

  for (let i = 0; i < TERRACE_CHAIR_COUNT; i++) {
    const angle = (i / TERRACE_CHAIR_COUNT) * Math.PI * 2;
    const x = Math.cos(angle) * TERRACE_CHAIR_RADIUS_M;
    const z = Math.sin(angle) * TERRACE_CHAIR_RADIUS_M;
    kit.cylinder({ radiusBottom: 0.025, radiusTop: 0.025, height: 0.45, radial: 6, x, z, color: legColor });
    kit.cylinder({ radiusBottom: 0.19, radiusTop: 0.19, height: 0.04, radial: 10, x, y: 0.45, z, color: legColor });
  }
  return kit;
}

/**
 * Une pompe à essence, radialement symétrique comme `buildTerraceKit` —
 * aucune orientation à lui donner, un îlot dessert deux véhicules de part et
 * d'autre. Corps blanc sur un socle sombre, bandeau rouge à hauteur
 * d'afficheur, une buse sur chacun des deux flancs opposés.
 *
 * @param {Object} colors `theme.furniture.colors`.
 */
function buildPumpKit(colors) {
  const kit = new Kit(colors);

  kit.box({ width: 0.42, height: 0.12, depth: 0.42, color: colors.steelDark });
  kit.box({ width: 0.32, height: 0.92, depth: 0.32, y: 0.12, color: colors.white });
  kit.box({ width: 0.33, height: 0.22, depth: 0.33, y: 0.55, color: colors.red });
  kit.box({ width: 0.36, height: 0.06, depth: 0.36, y: 1.04, color: colors.steelDark });

  // Une buse sur chaque flanc opposé, pas un seul côté « rue » : un îlot se
  // dessert des deux bords, il n'a pas de face arrière à cacher.
  for (const side of [1, -1]) {
    kit.cylinder({ radiusBottom: 0.045, radiusTop: 0.045, height: 0.3, radial: 6, color: colors.galvanised, x: side * 0.2, y: 0.2 });
    kit.box({ width: 0.06, height: 0.18, depth: 0.16, color: colors.steelDark, x: side * 0.2, y: 0.5 });
  }

  return kit;
}

const nearestFirst = (a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z;

/** Coupe `candidates` au plafond, les plus lointaines d'abord ; rend le plafond. Un lot n'en a pas : ce qu'il bâtit reste. */
function capFootprints(candidates, lot) {
  // Le tri est ce qui rend le plafond acceptable : ce qui saute est toujours
  // le plus lointain, jamais ce qui est sous les yeux.
  candidates.sort(nearestFirst);
  const beyond = candidates.findIndex((c) => c.distance > DECOR_STABLE_RADIUS_M);
  const ceiling = !lot.whole ? candidates.length : Math.max(BUILDING_MAX_COUNT, beyond === -1 ? candidates.length : beyond);
  if (candidates.length > ceiling) {
    console.info(
      `[buildingLayer] ${candidates.length} empreintes dans ${BUILDING_RADIUS_M} m, ` +
        `plafonnées à ${ceiling} — les plus lointaines sont écartées`
    );
    candidates.length = ceiling;
  }
  // Coupé par la distance, réglé par la position : l'ordre des emprises décide
  // de qui rabote l'autre, et il ne doit rien à l'observateur.
  candidates.sort((a, b) => a.x - b.x || a.z - b.z);
  return ceiling;
}

/** Les listes que la couche publie, tenues de lot en lot. */
const HELD_LISTS = ['houses', 'garlandFacades', 'footprints', 'surveyedSites', 'terraces', 'smokes', 'shopfronts', 'landmarks', 'personalities', 'labels'];
/** Distance au-delà d'un lot où un projecteur reste pris, en mètres : un mur gardé n'en sort jamais plus loin. */
const FLOODLIT_KEEP_M = 2 * COLUMN_M;

export class BuildingLayer {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {Object} options.scene
   * @param {Object} options.bubble Instance `TerrainBubble`.
   */
  constructor({ THREE, scene, bubble, theme = defaultTheme }) {
    this.THREE = THREE;
    this.theme = theme;
    this.scene = scene;
    this.bubble = bubble;
    /**
     * Dossier de région du lieu, ou `null`. Posé par le compositeur, comme pour
     * la végétation : il change en cours de route, donc il n'a rien à faire
     * dans le thème.
     */
    this.region = null;
    this.disposed = false;
    this._anchor = null;
    this._frame = null;
    this.count = 0;
    this.windowCount = 0;
    this.paneCount = 0;
    /**
     * Maisons de la dernière reconstruction, publiées pour `gardenLayer` :
     * leur centre et le rectangle orienté qui porte déjà leur toit.
     * @type {Array<{x:number,z:number,box:Object}>}
     */
    this.houses = [];
    /** Façades sur rue à illuminer, publiées pour `furniture/christmasGarlands.js`. */
    this.garlandFacades = [];
    /**
     * Centres de **tous** les bâtiments élevés, publiés pour `streetLayer`.
     *
     * Distinct de `houses`, et volontairement : la question posée par la voirie
     * n'est pas « où sont les maisons ? » mais « est-ce bâti ici ? », et une
     * grange, un atelier ou un immeuble y répondent aussi bien qu'un pavillon.
     * Un centre suffit — ni forme ni taille ne servent à cette question.
     * @type {Array<{x:number,z:number}>}
     */
    this.footprints = [];
    /** Édifices bâtis sur leur relevé (`surveyedBuilding`) : un point nommé dans leur emprise les désigne. */
    this.surveyedSites = [];
    /**
     * Tables de terrasse posées à la dernière reconstruction (restaurant, bar,
     * café), publiées pour qu'une application y installe un personnage : la
     * table (pied au sol, `top` au plateau), ses chaises et la normale
     * sortante de la façade qui les porte.
     * Repère de `bubble.frame` au moment de la reconstruction.
     * @type {Array<{x:number, y:number, z:number, top:number, facing:{x:number, z:number},
     *               kind:string, chairs:Array<{x:number, y:number, z:number}>}>}
     */
    this.terraces = [];
    this._terraceSink = null;
    /** Sommets des conduits qui fument, remplis pendant une reconstruction. */
    this._smokeSink = null;
    this.smoke = new ChimneySmoke({ THREE, scene, theme });
    /**
     * Devantures posées à la dernière reconstruction : le pan de façade qui
     * porte la vitrine et l'enseigne d'un commerce, sa normale sortante (vers
     * la rue) et le sol à son pied. Publiées pour qu'une application adosse un
     * objet au mur d'une boutique précise. Repère de `bubble.frame`.
     * `windows` : le centre des fenêtres du même pan (`{x, y, z, level}`).
     * @type {Array<{a:{x:number, z:number}, b:{x:number, z:number},
     *               facing:{x:number, z:number}, y:number, kind:string|null,
     *               windows:Array<{x:number, y:number, z:number, level:number}>}>}
     */
    this.shopfronts = [];
    this._shopfrontSink = null;
    /**
     * Repères bâtis de la dernière reconstruction (château, église, tour…),
     * cf. `buildingLandmark`. Repère de `bubble.frame`.
     * @type {Array<{x:number, y:number, z:number, top:number, size:number, short:number, angle:number, kind:string, name:string|null}>}
     */
    this.landmarks = [];
    this._landmarkSink = null;
    /**
     * Index des chaussées de la dernière reconstruction, ou `null` — c'est lui
     * qui dit ce qu'une empreinte pose sur la voie. Posé par `rebuild`.
     */
    this._roadIndex = null;
    /**
     * Emprise habitée de la dernière reconstruction (`settlement.readSettlement`),
     * ou `null` — distingue une maison de ville d'une maison isolée pour ce qui
     * n'a de sens qu'en ville (balcon). Posé par `rebuild`.
     */
    this._builtUp = null;
    /**
     * Points d'intérêt classés de la dernière reconstruction — voir
     * `buildingPersonalityFor` — publiés pour l'étiquetage de mise au point
     * (`inspect/objectLabels`). Une église, une mosquée ou une boulangerie ne
     * sont **pas** un maillage à part (voir l'en-tête du fichier : la
     * personnalité redécore l'empreinte qui la contient, elle ne pose rien à
     * côté), donc rien dans la scène ne porte leur nom — seul ce tableau le
     * sait encore après coup.
     * @type {Array<{x:number,z:number,kind:string,distance:number}>}
     */
    this.personalities = [];

    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.floodlights = createFloodlights(THREE, theme.floodlight ?? defaultTheme.floodlight);
    installFloodlight(this.material, this.floodlights);
    this.cells = new CellMeshes({ THREE, scene, material: this.material, name: 'buildings', castShadow: true });
    // À part des murs : leurs encadrements ne se dessinent que de près.
    this.frameMeshes = new LotMeshes({ THREE, parent: scene, material: this.material, name: 'building-frames', receiveShadow: true, visibleM: FAR_VISIBLE_M.windowFrames });
    this.terraceMeshes = new TerraceMeshes({
      THREE,
      scene,
      buildKit: (dressed) => buildTerraceKit(dressed, theme.furniture.colors),
    });

    // Fenêtres allumées : un matériau à part, non éclairé et additif, dont
    // l'opacité suit l'heure. Un `MeshBasicMaterial` suffit — une fenêtre
    // allumée émet sa lumière, elle n'en reçoit pas.
    this.windowMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      // Le brouillard s'applique : une fenêtre à trois cents mètres dans la
      // brume doit s'y noyer comme le mur qui la porte.
      fog: true,
    });
    this.windowMaterial.name = 'building-windows';
    // Après les murs : un panneau additif sans écriture de profondeur doit
    // être dessiné une fois le mur en place.
    this.windowMeshes = new LotMeshes({ THREE, parent: scene, material: this.windowMaterial, name: 'building-windows', renderOrder: 6 });

    // Enseignes : un nom peint est une texture, pas une couleur de sommet —
    // voir l'en-tête de `materials/labelAtlas.js`. Une enseigne est presque
    // toujours elle-même une source (vitrine, lettres rétroéclairées) : son
    // encre passe en émission, hors de la lumière. Une lettre peinte à même le
    // mur (attribut `painted`) reçoit au contraire soleil, ciel et ombre
    // portée comme lui : sans cela elle garde sa teinte pure et luit en
    // plein jour sur un mur que la lumière assombrit.
    this.labelAtlas = new LabelAtlas({ THREE, width: 2048, height: 1024, deferred: true });
    this.labelMaterial = new THREE.MeshLambertMaterial({
      map: this.labelAtlas.texture,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.02,
      fog: true,
    });
    this.labelMaterial.name = 'building-labels';
    this.labelMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float painted;\nvarying float vPainted;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPainted = painted;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vPainted;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nvec3 signGlow = diffuseColor.rgb * (1.0 - vPainted);\ndiffuseColor.rgb *= vPainted;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += signGlow;');
    };
    this.labelMesh = null;
    this.labelGeometry = null;

    /** Ce qui n'est pas un maillage, tenu de lot en lot. */
    this._held = Object.fromEntries(HELD_LISTS.map((name) => [name, new LotList()]));
    /** @type {Array<Object|undefined>} repère de chaque projecteur. */
    this._floodRanks = [];
  }

  /** Vrai si l'observateur s'est assez éloigné pour justifier une reconstruction. */
  /**
   * Pose la région du lieu. Le bâti se refait de toute façon quand elle change
   * (le compositeur périme le décor), donc il n'y a rien à invalider ici.
   *
   * @param {Object|null} region
   */
  setRegion(region) {
    this.region = region || null;
  }

  /**
   * Reconstruit le bâti depuis les tuiles déjà décodées.
   * @param {Object} source Instance `VectorTileSource`.
   * @param {Array} tiles   Tuiles à parcourir.
   * @param {{x:number,z:number}} here Position locale de l'observateur.
   * @param {Object} [options]
   * @param {Object} [options.roadIndex] Index des chaussées (`RoadIndex`). Sert
   *        à raboter ce qu'une empreinte pose sur la voie — la donnée le fait,
   *        voir `_appendBuilding`. Absent, le bâti est extrudé tel quel.
   * @param {Array|null} [options.builtUp] Emprises habitées
   *        (`settlement.readSettlement`) — distingue une maison de ville d'une
   *        maison isolée pour le balcon. Absent, aucune maison n'en reçoit.
   * @param {Array|null} [options.places] Lieux nommés (`settlement.readSettlement`) : les
   *        villages, où toutes les maisons d'un pays à colombage le sont.
   * @param {Object|null} [options.infill] Semis du bâti mal relevé
   *        (`buildingInfill`) : `{streets, builtUpClasses, greens, blocked}`. Absent, seules
   *        les empreintes des tuiles sont bâties.
   * @returns {boolean} vrai si des bâtiments ont été produits.
   */
  rebuild(...args) { return finishGeneration(this.rebuildSteps(...args)); }

  *rebuildSteps(source, tiles, here, { roadIndex = null, builtUp = null, places = null, infill = null, surfaceAt = null, surveyed = null } = {}) {
    if (this.disposed || !this.bubble?.frame || !source) return false;
    this._roadIndex = roadIndex;
    this._surfaceAt = surfaceAt;
    this._builtUp = builtUp;
    this._villages = places?.filter((place) => place.class === 'village') ?? [];
    this._infill = infill;
    this._surveyed = (surveyed ?? []).map((landmark) => placeSurveyed(landmark, this.bubble.frame))
      .filter((site) => Math.hypot(site.x - here.x, site.z - here.z) <= reachedRadius(BUILDING_RADIUS_M, this.bubble) + site.reachM);
    // Les pièces partagées ne vivent que le temps d'une reconstruction : gardées, elles pèseraient sur le tas retenu.
    this._kits = new Map();
    try {
      yield* this._buildSteps(source, tiles, here);
    } finally {
      this._kits = null;
    }
    this._anchor = { x: here.x, z: here.z };
    this._frame = this.bubble.frame;
    return this.count > 0;
  }

  _build(source, tiles, here) { return finishGeneration(this._buildSteps(source, tiles, here)); }

  *_buildSteps(source, tiles, here) {
    const { THREE, bubble } = this;
    const radius = reachedRadius(BUILDING_RADIUS_M, bubble);
    const view = { source, tiles, here, radius, frame: bubble.frame };

    const walls = createFacetBuffer(this._wallSize);
    const frames = createFacetBuffer(this._frameSize);
    const lamps = createFacetBuffer(this._lampSize);
    const labels = { quads: [] };
    const houses = [];
    const garlandFacades = [];
    const garlands = this.theme.furniture?.christmas?.garlands;
    this._garlands = garlands && this._roadIndex ? { rule: garlands, out: garlandFacades } : null;
    const terraces = [];
    this._terraceSink = terraces;
    const smokes = [];
    this._smokeSink = smokes;
    const shopfronts = [];
    this._shopfrontSink = shopfronts;
    const landmarks = [];
    this._landmarkSink = landmarks;
    const floodlit = [];
    const floodlitFrames = [];
    const lot = lotOf(bubble);
    // Vidée avant d'être remplie : `_applyLabels` y repose tout, enseignes gardées comprises.
    this.labelAtlas.reset();

    const { candidates, outlines } = yield* this._collectFootprintsSteps(view);
    const { personalities, stops } = yield* this._collectPersonalitiesSteps(view);
    const enclosures = yield* this._collectEnclosuresSteps(view);
    const passages = yield* this._collectPassagesSteps(view);
    const ceiling = capFootprints(candidates, lot);
    const { tiny, crossed } = yield* this._settleFootprintsSteps(view, { candidates, outlines, stops, passages, personalities, enclosures });
    yield* this._infillSteps(view, { candidates, outlines, personalities, ceiling });
    const owners = yield* this._assignOwnersSteps(candidates, personalities, outlines);

    // L'atlas des enseignes se remplit dans l'ordre de construction : le proche d'abord.
    candidates.sort(nearestFirst);
    const grid = new FootprintGrid();
    for (const candidate of candidates) {
      candidate.heightM = buildingMinHeight(candidate.properties) > 0.5 ? 0 : buildingHeight(candidate.properties);
      grid.add(candidate);
    }

    let built = 0;
    let panes = 0;
    const footprints = [];
    for (const candidate of candidates) {
      yield;
      // Un point d'intérêt fait d'une petite emprise une chapelle ou une échoppe.
      if (tiny.has(candidate) && !owners.has(candidate)) continue;
      if (crossed.has(candidate)) continue;
      if (!lot.covers(candidate.x, candidate.z, Math.max(candidate.span ?? 15, LOT_MARGIN_M))) continue;
      // Deux portées, et elles ne sont pas les mêmes : de jour la baie n'est
      // qu'un contraste dans un mur, de nuit c'est une lumière dans le noir. La
      // seconde porte donc bien plus loin que la première.
      const openings =
        !lot.whole || candidate.distance <= Math.min(PANE_RADIUS_M, radius)
          ? { panes: 0, frames, lit: !lot.whole || candidate.distance <= Math.min(WINDOW_RADIUS_M, radius) ? lamps : null, budget: Infinity }
          : null;
      // Rangs de sommets définitifs : ce qui précède est indexé avant d'être mesuré.
      settleFacets(walls);
      const firstColor = walls.colors.length;
      const firstFrame = frames.colors.length;
      const landmarkCount = landmarks.length;
      if (
        this._appendBuilding(
          candidate.ring,
          // Adossée à une autre emprise (`footprintOverlap`) : ni maison isolée ni jardin.
          candidate.carved || candidate.flatRoof
            ? { ...candidate.properties, abutted: true, ...(candidate.flatRoof && { flatRoof: true }) }
            : candidate.properties,
          walls,
          openings,
          houses,
          owners.has(candidate) ? [owners.get(candidate)] : null,
          labels,
          { grid, self: candidate },
          candidate.projected ? candidate.footprint : null
        )
      ) {
        built++;
        footprints.push({ x: candidate.x, z: candidate.z, ring: candidate.footprint ?? null });
      }
      if (landmarks.length > landmarkCount && FLOODLIT_KINDS.has(landmarks[landmarks.length - 1].kind)) {
        settleFacets(walls);
        floodlit.push(firstColor, walls.colors.length, landmarks[landmarks.length - 1]);
        floodlitFrames.push(firstFrame, frames.colors.length, landmarks[landmarks.length - 1]);
      }
      if (openings) panes += openings.panes;
    }

    for (const site of this._surveyed) {
      yield;
      if (!lot.covers(site.x, site.z, Math.max(site.reachM, LOT_MARGIN_M))) continue;
      settleFacets(walls);
      const firstColor = walls.colors.length;
      const firstFrame = frames.colors.length;
      const distance = Math.hypot(site.x - here.x, site.z - here.z);
      const openings = { panes: 0, frames, lit: !lot.whole || distance <= Math.min(WINDOW_RADIUS_M, radius) ? lamps : null, budget: Infinity };
      const landmark = this._appendSurveyed(site, walls, !lot.whole || distance <= PANE_RADIUS_M + site.reachM ? openings : null);
      built++;
      panes += openings.panes;
      footprints.push({ x: site.x, z: site.z, ring: site.outline.map((p) => ({ x: site.x + p.x, z: site.z + p.z })) });
      if (!landmark) continue;
      landmarks.push(landmark);
      if (!FLOODLIT_KINDS.has(landmark.kind)) continue;
      settleFacets(walls);
      floodlit.push(firstColor, walls.colors.length, landmark);
      floodlitFrames.push(firstFrame, frames.colors.length, landmark);
    }

    // Tout se prépare avant de paraître : les murs, leurs fenêtres et leurs projecteurs changent dans la même étape.
    const lampGeometry = lamps.positions.length ? yield* facetGeometrySteps(THREE, lamps) : null;
    let wallGeometry = null;
    let frameGeometry = null;
    const floodRanks = floodlitRanks(landmarks, here, lot.fresh ? [] : this._floodRanks, lot.radius + FLOODLIT_KEEP_M);
    if (walls.positions.length) {
      settleFacets(walls);
      const slots = slotsOf(floodRanks);
      for (const [buffer, ranges] of [[walls, floodlit], [frames, floodlitFrames]]) {
        for (let i = 2; i < ranges.length; i += 3) ranges[i] = slots.get(ranges[i]) ?? 0;
        yield* markFloodlitSteps(buffer.colors.data, buffer.colors.length, ranges);
      }
      yield;
      wallGeometry = yield* facetGeometrySteps(THREE, walls, { bounds: false });
      if (frames.positions.length) frameGeometry = yield* facetGeometrySteps(THREE, frames);
      this._wallSize = facetBufferSize(walls);
      this._frameSize = facetBufferSize(frames);
      this._lampSize = facetBufferSize(lamps);
    }
    yield* this.frameMeshes.putSteps(frameGeometry, lot);
    yield* this.cells.setSteps(wallGeometry, lot);
    const held = (name, items, { at, context } = {}) => this._held[name].put(items, lot, at, context);

    this.count = built;
    this.paneCount = panes;
    this.windowCount = lamps.indices.length / 3;
    this.houses = held('houses', houses, { context: true });
    this.garlandFacades = held('garlandFacades', garlandFacades, { context: true });
    this._garlands = null;
    this.footprints = held('footprints', footprints, { context: true });
    this.surveyedSites = held('surveyedSites', this._surveyed, { context: true });
    this.terraces = held('terraces', terraces);
    const laid = farReach('terraces', bubble);
    this.terraceMeshes.set(this.terraces.filter((table) => Math.hypot(table.x - here.x, table.z - here.z) <= laid));
    this._terraceSink = null;
    this.smoke.set(held('smokes', smokes));
    this._smokeSink = null;
    this.shopfronts = held('shopfronts', shopfronts, { at: (shop) => shop.a });
    this._shopfrontSink = null;
    this.landmarks = held('landmarks', landmarks);
    this._landmarkSink = null;
    this._floodRanks = floodRanks;
    lightRanks(this.floodlights, floodRanks);
    this.personalities = held('personalities', personalities);
    this._applyWindows(lampGeometry, lot);
    this._applyLabels(held('labels', labels.quads), here);
  }

  /** Pose un édifice relevé (`surveyedBuilding`) et rend son repère. */
  _appendSurveyed(site, walls, openings) {
    const { theme, bubble, region } = this;
    const look = regionalLookFor(site.kind, region, theme);
    const vertical = bubble.verticalScale || 1;
    const groundAt = (x, z) => bubble.surfaceElevationAtLocal(x, z) * vertical;
    const share = theme.roofs.snow ? snowSettledAt(theme.terrain.snow, snowOrigin(bubble.frame), site.x, groundAt(site.x, site.z), site.z) : 0;
    const { base, top } = appendSurveyed(walls, site, {
      THREE: this.THREE, groundAt, look, survey: theme.surveyed, near: !!openings,
      snow: share > 0 ? { share, look: theme.roofs.snow } : null,
      pierce: openings && look.windows
        ? (a, b, nx, nz, floor, crown) => appendOpenings(openings, walls, a, b, nx, nz, floor, crown - floor, 0, look, look.windows, { frame: bubble.frame })
        : null,
    });
    const outline = site.outline.map((p) => ({ x: site.x + p.x, z: site.z + p.z }));
    return buildingLandmark({ personality: site.kind, name: site.name, box: orientedBox(outline), base, top });
  }

  /** Empreintes à portée : celles qu'on bâtit, et celles qui ne font que tenir leur place. */
  *_collectFootprintsSteps(view) {
    const { source, tiles, here, radius } = view;
    const { origin, scale, zoom } = view.frame;
    // Les empreintes sont découpées par les tuiles : une même bâtisse revient
    // d'une tuile à l'autre. On dédoublonne sur un centre au demi-mètre, croisé
    // avec le nombre de sommets — deux bâtisses voisines peuvent partager un
    // centre arrondi, pas une silhouette.
    // Le centre se quantifie en coordonnées de tuile, et la copie gardée est la
    // plus à l'ouest : ni l'origine du repère ni l'ordre des tuiles ne choisissent.
    const seen = new Map();
    const perTile = SEED_STEPS * 2 ** (SEED_ZOOM - zoom);

    yield* visitFeatures(source, BUILDING_SOURCE_LAYER, tiles, (geometry, properties) => {
      for (const ring of outerRings(geometry)) {
        if (!Array.isArray(ring) || ring.length < 4) continue;

        const [cLng, cLat] = ringCentroid(ring);
        const tx = lngToTileX(cLng, zoom), ty = latToTileY(cLat, zoom);
        const x = (tx - origin.x) * scale;
        const z = (ty - origin.y) * scale;
        const distance = Math.hypot(x - here.x, z - here.z);
        if (distance > radius) continue;
        let span = 0;
        for (const [lng, lat] of ring) span = Math.max(span, Math.hypot((lngToTileX(lng, zoom) - tx) * scale, (latToTileY(lat, zoom) - ty) * scale));
        span += 2;
        if (!lotOf(this.bubble).reads(x, z, 60 + span)) continue;

        const key = `${Math.round(tx * perTile)},${Math.round(ty * perTile)},${ring.length},${isHiddenOutline(properties)}`;
        const previous = seen.get(key);
        if (previous && (previous.x < x || (previous.x === x && previous.z <= z))) continue;
        seen.set(key, { ring, properties, distance, x, z, span });
      }
    });
    const candidates = [], outlines = [];
    // Un monument modélisé remplace ses emprises, qui tiennent encore leur place face au semis.
    const monuments = monumentsWithin(view.frame, here);
    const replaced = (c) => monumentCovering(monuments, c.x, c.z) || surveyedCovering(this._surveyed, c.x, c.z, () => c.ring.map(([lng, lat]) => ({
      x: (lngToTileX(lng, zoom) - origin.x) * scale, z: (latToTileY(lat, zoom) - origin.y) * scale,
    })));
    for (const c of seen.values()) (isHiddenOutline(c.properties) || replaced(c) ? outlines : candidates).push(c);

    return { candidates, outlines };
  }

  /** Points d'intérêt qui habillent un bâtiment, du plus au moins prioritaire, et arrêts de transport. */
  *_collectPersonalitiesSteps(view) {
    const { source, tiles, here, radius } = view;
    const { origin, scale, zoom } = view.frame;
    // L’association porte sur les empreintes brutes : la découpe routière
    // ne doit pas détacher un lieu de son bâtiment.
    //
    // Tous les points à portée sont ramassés, puis triés et coupés : c'est le
    // tri qui décide de ce qui saute, jamais l'ordre des tuiles. Voir
    // `sortPersonalities`.
    const collected = [];
    const stops = [];
    yield* visitFeatures(source, BUILDING_POI_SOURCE_LAYER, tiles, (geometry, properties) => {
      if (geometry.type !== 'Point') return;
      const stop = isTransitStop(properties);
      const kind = buildingPersonalityFor(properties);
      if (!kind && !stop) return;
      const [lng, lat] = geometry.coordinates;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      const x = (lngToTileX(lng, zoom) - origin.x) * scale;
      const z = (latToTileY(lat, zoom) - origin.y) * scale;
      if (stop) stops.push({ x, z });
      if (!kind) return;
      const distance = Math.hypot(x - here.x, z - here.z);
      if (distance > radius || surveyedCovering(this._surveyed, x, z)) return;
      const { minAreaM2, maxHeightM } = regionalLookFor(kind, this.region, this.theme) ?? {};
      collected.push({ x, z, kind, minAreaM2, maxHeightM, distance, name: properties.name || null, class: properties.class || null, subclass: properties.subclass || null });
    }, dressesBuilding);
    yield;
    // Les bâtiments tenus à la main passent avant tout point d'intérêt : leur
    // allure est celle qu'on veut reconnaître, pas celle du café qu'ils abritent.
    const named = [];
    for (const b of NAMED_BUILDINGS) {
      const x = (lngToTileX(b.lng, zoom) - origin.x) * scale;
      const z = (latToTileY(b.lat, zoom) - origin.y) * scale;
      const distance = Math.hypot(x - here.x, z - here.z);
      if (distance <= radius) named.push({ x, z, kind: b.kind, distance, name: b.name, class: null, subclass: null, named: true });
    }
    return { personalities: [...named, ...sortPersonalities(mergeTwinPersonalities(collected), lotOf(this.bubble).whole ? undefined : Infinity)], stops };
  }

  /** Enclos historiques, où se logent les ruines sans emprise. */
  *_collectEnclosuresSteps(view) {
    const { source, tiles } = view;
    const { origin, scale, zoom } = view.frame;
    // Les morceaux d'un même enclos, coupé par les tuiles, se retrouvent par leur nom.
    const enclosureByKey = new Map();
    yield* visitFeatures(source, HISTORIC_SOURCE_LAYER, tiles, (geometry, properties) => {
      for (const ring of outerRings(geometry)) {
        const local = ring.map(([lng, lat]) => ({ x: (lngToTileX(lng, zoom) - origin.x) * scale, z: (latToTileY(lat, zoom) - origin.y) * scale }));
        if (local.length < 4 || !local.every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))) continue;
        const key = properties.name || ring[0].map((v) => v.toFixed(5)).join();
        if (!enclosureByKey.has(key)) enclosureByKey.set(key, { name: properties.name || null, rings: [] });
        enclosureByKey.get(key).rings.push(local);
      }
    }, isHistoric);
    return [...enclosureByKey.values()].map((e) => ({
      ...e,
      area: e.rings.reduce((sum, ring) => sum + ringArea(ring), 0),
      box: orientedBox(e.rings.flat()),
    }));
  }

  *_collectPassagesSteps(view) {
    const { source, tiles } = view;
    const { origin, scale, zoom } = view.frame;
    // Rues qui passent sous un bâtiment. La voirie ne les dessine pas en ville,
    // le rabotage ne les voit donc pas.
    const passages = [];
    yield* visitFeatures(source, 'transportation', tiles, (geometry, properties) => {
      const style = roadStyleFor(properties, this.theme.roads.profiles);
      if (!style || hiddenInTown(properties, style)) return;
      for (const line of geometry.type === 'MultiLineString' ? geometry.coordinates : [geometry.coordinates]) {
        const middle = passageMiddle(line.map(([lng, lat]) => ({ x: (lngToTileX(lng, zoom) - origin.x) * scale, z: (latToTileY(lat, zoom) - origin.y) * scale })));
        if (middle) passages.push(middle);
      }
    }, isTunnel);

    return passages;
  }

  /**
   * Règle les empreintes entre elles, dans `candidates` même : jumelles,
   * chevauchements, ruines ajoutées. Rend celles que le dessin écarte.
   */
  *_settleFootprintsSteps(view, { candidates, outlines, stops, passages, personalities, enclosures }) {
    const { here } = view;
    const { origin, scale, zoom } = view.frame;
    // Empreinte brute en mètres locaux, pour écarter les jumelles et attribuer
    // les personnalités : `_appendBuilding` refait la sienne, rabotée par la voirie.
    let visited = 0;
    for (const candidate of [...candidates, ...outlines]) {
      if (++visited % 32 === 0) yield;
      const footprint = [];
      for (const [lng, lat] of candidate.ring) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) break;
        footprint.push({ x: (lngToTileX(lng, zoom) - origin.x) * scale, z: (latToTileY(lat, zoom) - origin.y) * scale });
      }
      const whole = footprint.length === candidate.ring.length;
      candidate.footprint = whole ? footprint : null;
      candidate.projected = whole;
      candidate.area = whole ? ringArea(footprint) : 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const q of footprint) {
        if (q.x < minX) minX = q.x;
        if (q.x > maxX) maxX = q.x;
        if (q.z < minZ) minZ = q.z;
        if (q.z > maxZ) maxZ = q.z;
      }
      candidate.minX = minX;
      candidate.maxX = maxX;
      candidate.minZ = minZ;
      candidate.maxZ = maxZ;
    }
    const twinless = (yield* dropTwinFootprintsSteps(candidates)).filter((candidate) => !isTransitShelter(candidate, stops));
    // Les empreintes qui se disputent le sol sont réglées avant d'être bâties.
    const kept = yield* resolveFootprintOverlapsSteps(twinless, {
      heightOf: (c) => buildingHeight(c.properties),
      minHeightOf: (c) => buildingMinHeight(c.properties),
    });
    for (const candidate of kept) {
      if (!candidate.carved) continue;
      candidate.projected = false;
      candidate.ring = candidate.footprint.map((p) => [tileXToLng(origin.x + p.x / scale, zoom), tileYToLat(origin.y + p.z / scale, zoom)]);
    }
    candidates.length = 0;
    candidates.push(...kept);
    // Écartées du dessin seulement : elles tiennent toujours leur place face au semis.
    const tiny = yield* isolatedTinyFootprintsSteps([...candidates, ...outlines]);
    const crossed = new Set(candidates.filter((c) => c.footprint && passages.some((p) => pointInRing(c.footprint, p.x, p.z))));
    for (const gabarit of ruinGabarits(personalities, [...candidates, ...outlines], enclosures)) {
      const ring = gabarit.footprint.map((p) => [tileXToLng(origin.x + p.x / scale, zoom), tileYToLat(origin.y + p.z / scale, zoom)]);
      ring.push(ring[0]);
      candidates.push({ ...gabarit, ring, distance: Math.hypot(gabarit.x - here.x, gabarit.z - here.z) });
    }
    return { tiny, crossed };
  }

  /** Ajoute à `candidates` les empreintes semées là où le pays dit son bâti mal relevé. */
  *_infillSteps(view, { candidates, outlines, personalities, ceiling }) {
    const { here, radius } = view;
    const { origin, scale, zoom } = view.frame;
    this.syntheticCount = 0;
    if (this._infill) {
      const synthetic = yield* planInfillSteps({
        frame: view.frame,
        streets: this._infill.streets,
        builtUp: this._builtUp ?? [],
        builtUpClasses: this._infill.builtUpClasses,
        greens: this._infill.greens,
        blocked: this._infill.blocked,
        real: [...candidates, ...outlines].filter((c) => c.footprint),
        anchors: personalities,
        roadIndex: this._roadIndex,
        groundAt: (x, z) => this.bubble.surfaceElevationAtLocal(x, z),
        here,
        radius,
        dimensions: infillDimensionsFor(this.region),
      });
      for (const item of synthetic) {
        const ring = item.ring.map((p) => [tileXToLng(origin.x + p.x / scale, zoom), tileYToLat(origin.y + p.z / scale, zoom)]);
        ring.push(ring[0]);
        candidates.push({
          ring,
          // Une annexe de cour n'a qu'un niveau.
          properties: item.kind === 'annex' ? { synthetic: true, infill: item.kind, levels: 1 } : { synthetic: true, infill: item.kind },
          distance: Math.hypot(item.x - here.x, item.z - here.z),
          x: item.x,
          z: item.z,
          footprint: item.ring,
          area: ringArea(item.ring),
          minX: Math.min(...item.ring.map((q) => q.x)),
          maxX: Math.max(...item.ring.map((q) => q.x)),
          minZ: Math.min(...item.ring.map((q) => q.z)),
          maxZ: Math.max(...item.ring.map((q) => q.z)),
        });
      }
      this.syntheticCount = synthetic.length;
      if (candidates.length > ceiling) {
        candidates.sort(nearestFirst);
        candidates.length = ceiling;
      }
    }
  }

  /** À qui va chaque point d'intérêt : l'empreinte qui le porte, avancée sur la rue s'il a une devanture. */
  *_assignOwnersSteps(candidates, personalities, outlines) {
    const owners = yield* assignPersonalitiesSteps(candidates, personalities, outlines);
    yield;
    if (this._roadIndex) {
      const boxes = footprintBoxes(candidates);
      const gapOf = (c, ensemble) => frontageScore(c.footprint, this._roadIndex, ensemble);
      for (const [home, p] of [...owners]) {
        if (p.secondary || p.named || !regionalLookFor(p.kind, this.region, this.theme)?.front) continue;
        yield;
        const block = yield* frontageBlockSteps(home, candidates, gapOf, (c) => !owners.has(c), boxes);
        if (!block) continue;
        owners.delete(home);
        owners.set(block, p);
      }
    }
    return owners;
  }

  /**
   * @param {Object} walls Accumulateur de la géométrie opaque — murs, toits,
   *        et les baies de jour, qui sont du mur percé et non de la lumière.
   * @param {Object|null} openings Budget d'ouvertures, ou `null` pour un
   *        bâtiment trop lointain pour en mériter.
   * @param {Array} houses Maisons publiées pour la couche des jardins.
   * @param {Array|null} personalities Point d'intérêt attribué à ce bâtiment
   *        (`assignPersonalities`), en liste d'au plus un — gardé s'il tombe
   *        encore dans l'empreinte rabotée.
   * @param {Object|null} labels Accumulateur `{positions, uvs}` des enseignes
   *        peintes (`appendShopfront`), ou `null` pour ne pas en poser.
   * @param {{grid:FootprintGrid, self:Object}|null} neighbours Emprises alentour,
   *        et la sienne parmi elles : ce que regarde chaque pan (`wallExposure`).
   * @param {Array<{x:number,z:number}>|null} projected `ring` déjà en mètres
   *        locaux, sommet pour sommet, ou `null` pour le projeter ici.
   * @returns {boolean} vrai si le bâtiment a produit de la géométrie.
   */
  _appendBuilding(
    ring,
    properties,
    walls,
    openings = null,
    houses = null,
    personalities = null,
    labels = null,
    neighbours = null,
    projected = null
  ) {
    const { THREE, bubble } = this;
    const { origin, scale, zoom } = bubble.frame;

    // Anneau en mètres locaux, sans le point de fermeture répété.
    let local = [];
    const closed =
      ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
    const last = closed ? ring.length - 1 : ring.length;
    for (let i = 0; i < last; i++) {
      if (projected) {
        local.push(projected[i]);
        continue;
      }
      const [lng, lat] = ring[i];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
      local.push({ x: (lngToTileX(lng, zoom) - origin.x) * scale, z: (latToTileY(lat, zoom) - origin.y) * scale });
    }
    if (local.length < 3) return false;

    // Rabotage de ce qui empiète sur la chaussée. La donnée pose parfois un
    // bâtiment à cheval sur la route : le tracé de la voie et le contour du
    // bâti viennent de deux relevés différents, et rien dans le schéma ne les
    // réconcilie. On coupe ce qui dépasse plutôt que de rejeter le bâtiment —
    // un trou dans un village pour quelques dizaines de centimètres d'écart
    // serait pire que le défaut. Ce qu'il en reste, quand il n'en reste rien,
    // était entièrement sur la voie : là, on ne bâtit pas.
    //
    // Avant tout le reste : l'assise, le rectangle orienté, la façade sur rue
    // et l'empreinte publiée doivent tous décrire le bâtiment **tel qu'il sera
    // dessiné**, sinon la maison est rabotée mais sa clôture, sa devanture et
    // son toit gardent l'emprise d'avant.
    //
    // Une ruine n'est pas rabotée : les chemins d'un site archéologique la
    // parcourent, et leurs couloirs suffisent à effacer un théâtre entier.
    const assigned = personalities?.[0];
    const kind = assigned?.kind || buildingPersonalityFor(properties);
    if (kind === 'ruin' && assigned?.secondary) return false;
    if (this._roadIndex && kind !== 'ruin') {
      local = clipPolygonOutsideCorridor(local, this._roadIndex);
      if (!local || local.length < 3) return false;
    }
    const points = local.map((p) => new THREE.Vector2(p.x, p.z));

    // Sens de parcours : il détermine de quel côté regardent les murs.
    const area = pointsSignedArea(points);
    const ordered = area < 0 ? points.slice().reverse() : points;

    // Le sol au pied de chaque pan, relevé le long du mur et pas seulement aux
    // angles : c'est lui que le décor du rez-de-chaussée doit dépasser.
    const groundAt = (x, z) => bubble.surfaceElevationAtLocal(x, z) * bubble.verticalScale;
    const profiles = ringGroundProfiles(ordered, groundAt);

    // Assise : le point le plus bas du pourtour. Sur une pente, poser le
    // bâtiment à l'altitude de son centre le ferait flotter d'un côté.
    // On retient aussi le point le plus haut : le toit doit le dépasser de
    // `height`, sinon sur un terrain montant le bâtiment paraît enfoncé dans
    // le sol du côté haut alors que ses murs, eux, partent bien de l'assise.
    let base = Infinity;
    let crest = -Infinity;
    for (const profile of profiles) {
      for (const ground of profile.y) {
        if (ground < base) base = ground;
        if (ground > crest) crest = ground;
      }
    }
    if (!Number.isFinite(base)) return false;

    const footprint = ordered.map((p) => ({ x: p.x, z: p.y }));
    const box = orientedBox(footprint);
    const ground = ringArea(footprint);
    const personality = (!kind || kind === 'castle') && isWallFootprint(footprint, box) ? 'rampart' : kind;
    const personalityName = assigned?.name || properties.name || null;
    const personalityClass = assigned?.class || properties.class || properties.shop || null;
    const look = regionalLookFor(personality, this.region, this.theme);
    // Matière sous le bâtiment : `pavement` en ville, `bare` en zone d'activité.
    const surface = this._surfaceAt?.(box?.cx ?? footprint[0].x, box?.cz ?? footprint[0].z) ?? null;
    const inTown = surface === 'pavement';
    // En ville, une hauteur que la donnée tait prend les niveaux du pays ; dans
    // un bourg compact, la maison semée aussi : elle y est une maison de ville.
    const townHouse = properties.infill === 'house' && this.region?.townForm === 'compact';
    const regional = (inTown || townHouse) && !look && buildingHeightUnknown(properties)
      ? townHeightFor(bubble.frame, box?.cx ?? footprint[0].x, box?.cz ?? footprint[0].z, this.region, BUILDING_LEVEL_HEIGHT)
      : null;
    // Une aile basse relevée reste basse ; une église sans hauteur prend celle que sa nef appelle.
    const untold = buildingHeightUnknown(properties);
    const least = look?.order && !untold ? 0
      : personality === 'church' && untold && box && !assigned?.secondary ? Math.max(look.minHeightM, Math.min(CHURCH_MAX_EAVES_M, box.short * 2 * CHURCH_HEIGHT_RATIO))
      : look?.minHeightM || 0;
    const height = look?.heightM || Math.max(regional ?? buildingHeight(properties), least);
    const minHeight = buildingMinHeight(properties);
    const bottom = base + minHeight - 0.6; // un peu enterré : pas de jour sous les murs
    const top = crest + height;

    // Une ruine ne s'extrude pas : elle se dessine sur son emprise, sans toit ni baies.
    if (personality === 'ruin' && box) {
      const form = ruinFormFor({ name: personalityName, box });
      const kit = ruinKit({ form, footprint, box, look, frame: bubble.frame, relief: crest - base, groundAt });
      this._pushKitAt(walls, kit, box.cx, base, box.cz);
      if (!assigned?.secondary && this._landmarkSink) {
        const landmark = buildingLandmark({ personality, name: personalityName, box, base, top: base + (crest - base) + 8 });
        if (landmark) this._landmarkSink.push(landmark);
      }
      return true;
    }

    // Couleur et forme du toit : celles de la palette du pays, avec une légère
    // variation par maison. Voir `townStyle`.
    const style = buildingStyleAt(
      this.bubble.frame,
      footprint[0].x,
      footprint[0].z,
      { area: ground, height },
      this.theme.towns,
      this.region,
      this.theme.facadeTints
    );
    // Pente de la palette ou du thème, corrigée par le pays (`roofsFor`).
    const regionalRoofs = roofsFor(style.pitch, this.region, this.theme.roofs);
    const roofs = look?.mansard ? { ...regionalRoofs, mansard: look.mansard } : regionalRoofs;

    // Grange ou raccard : bois sans baies, sur étable de pierre ou sur pilotis.
    const barn = !look && !inTown && box
      ? barnLookFor(barnFor({
        area: ground,
        fill: box.fill,
        builtUp: pointInAreas(this._builtUp, box.cx, box.cz),
        draw: randomAt(this.bubble.frame, box.cx, box.cz, 1449),
      }, this.region), this.theme.barns)
      : null;
    // Le plancher d'un raccard se cale sur le sol le plus haut : les pilotis allongent vers l'aval.
    const wallBottom = barn?.stiltM ? crest + barn.stiltM : bottom;

    const wallColor = barn?.wall || surveyedWall(properties.colour, look?.wall || style.wall, this.theme.buildingColour);
    const roofColor = look?.roof || style.roof;

    // Publication des maisons : la couche des jardins en a besoin, et elle n'a
    // aucun moyen de les retrouver seule — c'est ici, et seulement ici, que
    // l'empreinte, l'assise et le rectangle orienté existent en même temps.
    // Rien n'est branché : `worldComposer` passe la liste, comme il passe les
    // cheminées du mobilier à `lifeLayer`.
    if (houses && box && style.house && !barn && properties.infill !== 'annex' && !properties.abutted && !(look?.wall || look?.spire || look?.dome || look?.minaret)) {
      houses.push({ x: box.cx, z: box.cz, box });
    }

    // Un toit pentu prend sa hauteur **sur** le bâtiment, pas au-dessus : sinon
    // toutes les maisons grandissent d'un étage et le village change d'échelle.
    // L'égout descend donc de la hauteur du comble, dans la limite du
    // raisonnable — un bâtiment d'un seul niveau n'a pas de murs négatifs.
    // Une partie basse adossée à son enveloppe (`footprintOverlap`) est en terrasse.
    const block = cityBlockFor(properties.flatRoof ? null : style.block, { inTown, height, look, barn, personality });
    const blockPlan = block ? blockRoofPlan(footprint, block, neighbours?.grid, neighbours?.self, height) : null;
    const shape = block || properties.flatRoof ? 'flat' : look?.shape || (box && box.fill >= 0.62 ? (barn ? 'gable' : style.shape) : 'flat');
    const rise = blockPlan ? blockRoofRise(block) : shape === 'flat' ? 0 : roofRise(box.short, roofs);
    // Baies : la famille du bâtiment, sauf si sa personnalité dit les siennes.
    const windowLook = look?.windows
      ? { ...this.theme.windows, ...look.windows }
      : windowLookFor(
          this.bubble.frame,
          box?.cx ?? footprint[0].x,
          box?.cz ?? footprint[0].z,
          block ? 'cityBlock' : windowFamilyFor({
            house: style.house,
            height,
            flat: shape === 'flat',
            length: box?.long ?? 0,
            surface,
            glass: isGlassColour(properties.colour),
          }),
          this.theme
        );
    const windowStyle = windowLook.shutters === true
      ? { ...style, shutters: true, ...(look?.shutter && { shutter: look.shutter }) }
      : look?.wall || windowLook.shutters === false ? { ...style, shutters: false } : style;
    const roofEaves = Math.max(wallBottom + 2.4, top - rise);

    const timbered = hasTimberFrame(style, shape, look, windowLook, {
      // `inTown` ne vaut que près d'une `city` ou d'une `town` ; un village se lit à son point.
      settled: inTown || nearestNamedPlace(this._villages ?? [], box?.cx ?? footprint[0].x, box?.cz ?? footprint[0].z, VILLAGE_REACH_M) !== null,
      area: ground,
      annex: properties.infill === 'annex',
      draw: randomAt(this.bubble.frame, box?.cx ?? footprint[0].x, box?.cz ?? footprint[0].z, 1459),
    });

    // Façade principale : le pan le plus long, qui reçoit la porte et le
    // balcon — et la devanture quand il n'y a pas d'index des chaussées pour
    // trouver la rue.
    let frontIndex = -1;
    let frontLength = -1;
    for (let i = 0; i < ordered.length; i++) {
      const pa = ordered[i];
      const pb = ordered[(i + 1) % ordered.length];
      const panLength = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      if (panLength > frontLength + 1e-4) {
        frontLength = panLength;
        frontIndex = i;
      }
    }
    // Une grande surface peut ouvrir sur son parking, au-delà de la rue.
    const streetIndex = !look?.front ? -1 : this._roadIndex ? streetFacadeIndex(ordered, this._roadIndex) : null;
    const shopIndex = streetIndex === -1 && look?.frontWithoutStreet ? frontIndex : streetIndex ?? frontIndex;
    // Le sol le plus haut de la façade : une devanture s'y cale, sans quoi le
    // haut de la rue enterrerait ses baies.
    const frontFloor = Math.max(...profiles[shopIndex >= 0 ? shopIndex : frontIndex].y);
    const eaves = look?.front ? shopfrontEaves(roofEaves, frontFloor, minHeight) : roofEaves;

    const lit = this._garlands;
    if (lit && box && !barn && !minHeight && properties.infill !== 'annex' && !(look?.spire || look?.dome || look?.minaret)
      && !LANDMARK_PERSONALITIES.has(personality)) {
      // `streetIndex` n'est cherché que pour une devanture.
      const facade = streetIndex >= 0 ? streetIndex : streetFacadeIndex(ordered, this._roadIndex);
      if (facade >= 0) {
        const a = ordered[facade];
        const b = ordered[(facade + 1) % ordered.length];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const floor = Math.max(...profiles[facade].y);
        const y = Math.min(eaves - 0.2, floor + lit.rule.heightMaxM);
        if (y - floor >= 2.2) {
          lit.out.push({ x: box.cx, z: box.cz, ax: a.x, az: a.y, bx: b.x, bz: b.y, nx: (b.y - a.y) / length, nz: -(b.x - a.x) / length, y, floor });
        }
      }
    }

    // Bandeau bas : soubassement d'ordinaire, **devanture** pour un commerce.
    // Les deux occupent la même place et ne se cumulent donc pas — une vitrine
    // descend jusqu'au trottoir, elle ne repose pas sur une plinthe. Voir
    // `plinthTopFor` et `shopfrontTopFor` : il n'y en a ni sous un surplomb ni
    // sur un mur trop bas. Le soubassement suit le sol le long de chaque pan.
    const shopfrontTop = look?.front ? shopfrontTopFor(frontFloor, minHeight, eaves) : null;
    // Mot de façade (« HOTEL ») sous l'égout du pan sur rue : la classe du
    // point d'intérêt suffit, sans modèle exprès. Les baies s'arrêtent dessous.
    const wordTheme = this.theme.shopfront.facadeWords;
    const wordText = look?.front && shopIndex >= 0 ? facadeWordText(assigned?.subclass || properties.subclass || personalityClass, personalityName, wordTheme?.words) : null;
    const wordBand = wordText
      ? facadeWordBand(
        Math.hypot(ordered[(shopIndex + 1) % ordered.length].x - ordered[shopIndex].x, ordered[(shopIndex + 1) % ordered.length].y - ordered[shopIndex].y),
        eaves, shopfrontTop, wordTheme)
      : null;
    // Mot propre au bâtiment (`look.word`), à son encre, sa hauteur et sa
    // police : peint entre deux rangs de baies de ses pans de bout, ceux qui
    // coupent son grand axe.
    const ownWordTheme = look?.word && !assigned?.secondary && box && !windowLook.kind
      ? { ...wordTheme, inkDark: look.word.ink, inkLight: look.word.ink, font: look.word.font }
      : null;
    const ownWordBands = ownWordTheme
      ? ordered.map((a, i) => {
        const b = ordered[(i + 1) % ordered.length];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const along = Math.abs((b.x - a.x) * Math.cos(box.angle) + (b.y - a.y) * Math.sin(box.angle)) / length;
        return along < 0.5 ? wordRowBand(length, base + minHeight, eaves - base - minHeight, windowLook, look.word, wordTheme.marginM) : null;
      })
      : null;
    // Le fenil domine l'étable : sur une grange basse, la pierre cède au bois.
    const based = barn || look;
    const plinthM = based?.baseM ? Math.min(based.baseM, (eaves - base) * BARN_BASE_SHARE) : PLINTH_HEIGHT_M;
    const plinth = shopfrontTop === null && !barn?.stiltM && plinthTopFor(base, minHeight, eaves, plinthM) !== null;
    const bandColor = shopfrontTop === null ? based?.base || wallColor.map((c) => c * PLINTH_SHADE) : look.front;
    const stripeSpans = look?.stripes ? wallStripeSpans(look.stripes, base + minHeight, eaves) : null;
    const doorIndex = look?.door && !assigned?.secondary ? doorFacadeIndex(ordered, frontIndex, look.door.widthM + 1) : -1;

    // Balcon : une maison de ville assez haute pour un étage — jamais une
    // grange, une église ou un commerce (voir `_appendBalcony`).
    const wantsBalcony =
      box &&
      style.house &&
      !look &&
      !barn &&
      frontLength >= BALCONY_MIN_FACADE_M &&
      eaves - base >= BALCONY_MIN_WALL_M &&
      pointInAreas(this._builtUp, box.cx, box.cz) &&
      randomAt(this.bubble.frame, box.cx, box.cz, 431) < BALCONY_SHARE;

    // L'immeuble de ville ouvre sur la rue : son pan le plus long est souvent un mitoyen.
    const streetDoor = (blockPlan || look?.order) && this._roadIndex ? streetFacadeIndex(ordered, this._roadIndex) : -1;
    const entryIndex = streetDoor >= 0 ? streetDoor : frontIndex;
    const entryColor = block ? block.doorColor : style.shutter;

    for (let i = 0; i < ordered.length; i++) {
      const a = ordered[i];
      const b = ordered[(i + 1) % ordered.length];
      let nx = b.y - a.y;
      let nz = -(b.x - a.x);
      const length = Math.hypot(nx, nz) || 1;
      nx /= length;
      nz /= length;

      // Enroulement choisi pour que la face avant regarde vers l'extérieur :
      // notre plan (x, z) est de chiralité opposée au plan (x, y) usuel, donc
      // l'ordre « naturel » donnerait des murs visibles seulement de l'intérieur.
      const profile = profiles[i];
      // Un mitoyen est aveugle : ni baies, ni soubassement que personne ne voit.
      const party = i !== shopIndex && neighbours &&
        wallExposure(footprint[i], footprint[(i + 1) % footprint.length], nx, nz, neighbours.grid, neighbours.self, height) === 'party';
      if (party) {
        pushPanel(walls, a, b, wallBottom, eaves, nx, nz, wallColor, wallColor);
        continue;
      }
      if (shopfrontTop !== null) {
        pushPanel(walls, a, b, bottom, shopfrontTop, nx, nz, bandColor, bandColor);
        pushPanel(walls, a, b, shopfrontTop, eaves, nx, nz, wallColor, wallColor);
      } else if (plinth) {
        const count = profile.along.length - 1;
        for (let k = 0; k < count; k++) {
          const p0 = { x: a.x + (b.x - a.x) * (k / count), y: a.y + (b.y - a.y) * (k / count) };
          const p1 = { x: a.x + (b.x - a.x) * ((k + 1) / count), y: a.y + (b.y - a.y) * ((k + 1) / count) };
          const top0 = Math.min(eaves, (look?.levelBase ? base : profile.y[k]) + plinthM);
          const top1 = Math.min(eaves, (look?.levelBase ? base : profile.y[k + 1]) + plinthM);
          pushBand(walls, p0, p1, bottom, bottom, top0, top1, nx, nz, bandColor);
          if (stripeSpans) pushStripedWall(walls, p0, p1, top0, top1, nx, nz, stripeSpans, wallColor, look.stripes.color);
          else pushBand(walls, p0, p1, top0, top1, eaves, eaves, nx, nz, wallColor);
        }
      } else if (stripeSpans) {
        pushStripedWall(walls, a, b, wallBottom, wallBottom, nx, nz, stripeSpans, wallColor, look.stripes.color);
      } else {
        pushPanel(walls, a, b, wallBottom, eaves, nx, nz, wallColor, wallColor);
      }
      if (look?.order && openings && !minHeight) {
        appendPublicFacade(walls, a, b, nx, nz, {
          floor: Math.max(...profile.y), eaves, order: look.order, wall: wallColor, bayM: windowLook.widthM,
          grid: windowGrid(length, eaves - base, windowLook), front: i === entryIndex && !assigned?.secondary,
        });
      }
      if (i === doorIndex) appendFacadeDoor(walls, a, b, nx, nz, profile, look.door);

      if (openings && !barn) {
        // Sur la façade : baies, large baie d'entrée et enseigne plutôt que la
        // grille résidentielle générique — voir `appendShopfront`. Si le pan
        // est trop étroit pour en tenir une seule, elle ne pose rien et le
        // rez-de-chaussée générique reprend la main, comme partout ailleurs.
        const devanture =
          i === shopIndex &&
          shopfrontTop !== null &&
          appendShopfront(
            openings,
            walls,
            labels,
            this.labelAtlas,
            a,
            b,
            nx,
            nz,
            base,
            shopfrontTop,
            minHeight,
            personality === 'retail' ? null : personalityName,
            this.theme.shopfront,
            profile,
            AWNING_CLASSES.has(personalityClass) ? awningBottom(shopfrontTop, this.theme.shopfront) : Infinity
          );
        const shopWindows = [];
        const band = i === shopIndex ? wordBand : null;
        const glazedTop = band ? band.bottom - wordTheme.windowGapM : eaves;
        if (personality === 'church' && look?.windows) {
          appendChurchWindows(openings, walls, a, b, nx, nz, base, eaves, profile, churchWindowsFor(look.windows, eaves - base));
        } else if (look?.windows !== false && windowLook.kind) {
          appendGlazing(openings, walls, a, b, nx, nz, base, glazedTop - base, minHeight, windowLook, {
            frame: this.bubble.frame, skipGroundLevel: devanture, ground: profile,
            clearAbove: devanture ? shopfrontTop : -Infinity,
            door: i === frontIndex && !devanture ? this.theme.furniture.colors.galvanised : null,
          });
        } else if (look?.windows !== false) {
          appendOpenings(openings, walls, a, b, nx, nz, base, glazedTop - base, minHeight,
            windowStyle,
            windowLook, {
              frame: this.bubble.frame, skipGroundLevel: devanture, ground: profile,
              allowAt: kind === 'castle' ? along => facadeThickness(footprint, footprint[i], footprint[(i+1)%footprint.length], along / length) > 3.2 : null,
              clearAbove: devanture ? shopfrontTop : -Infinity,
              door: i === entryIndex && !devanture ? entryColor : null,
              sink: i === shopIndex && shopfrontTop !== null ? shopWindows : null,
            });
        }

        if (ownWordBands?.[i]) appendFacadeWord(labels, this.labelAtlas, a, b, nx, nz, ownWordBands[i], look.word.text, wallColor, ownWordTheme);

        // Colombage, au même rayon que les baies.
        if (timbered) {
          appendTimberFrame(walls, timberSpan(a, b, nx, nz, base, eaves, minHeight, windowLook, profile,
            shopfrontTop !== null ? shopfrontTop : -Infinity), timberLook(this.theme.timberFrame), pushBand);
        }

        // Enseigne en drapeau : indépendante de la devanture au sol — une
        // façade trop étroite pour une porte garde son pictogramme.
        if (i === shopIndex && shopfrontTop !== null) {
          this._shopfrontSink?.push({
            a: { x: a.x, z: a.y },
            b: { x: b.x, z: b.y },
            facing: { x: nx, z: nz },
            y: frontFloor,
            kind: personalityClass,
            windows: shopWindows,
          });
          appendFacadeWord(labels, this.labelAtlas, a, b, nx, nz, wordBand, wordText, wallColor, wordTheme);
          if (personality === 'retail') {
            appendRetailSign(walls, labels, this.labelAtlas, a, b, nx, nz, frontFloor, personalityName, look);
          } else appendShopSignBlade(
            walls,
            labels,
            this.labelAtlas,
            a,
            b,
            nx,
            nz,
            frontFloor,
            minHeight,
            personalityClass,
            personalityName,
            this.theme.personalities[personality].front,
            this.theme.shopfront
          );

          // Salle qui déborde sur la rue : auvent et terrasse, restaurant,
          // bar ou café — voir `AWNING_CLASSES`.
          if (AWNING_CLASSES.has(personalityClass)) {
            const cloths = this.theme.shopfront.awningColors;
            const awning = srgb(cloths[Math.floor(randomAt(this.bubble.frame, box.cx, box.cz, 437) * cloths.length) % cloths.length]);
            appendAwning(walls, a, b, nx, nz, shopfrontTop, awning, this.theme.shopfront);
            this._appendTerrace(a, b, nx, nz, groundAt, minHeight, personalityClass);
          } else if (FUEL_CLASSES.has(personalityClass)) {
            // Même devanture qu'un commerce quelconque, mais ce qui déborde sur
            // la rue n'est pas une salle : ce sont des pompes, pas de toile
            // tendue au-dessus — voir `FUEL_CLASSES`.
            this._appendPumps(walls, a, b, nx, nz, groundAt, minHeight);
          }
        }
      }

      if (wantsBalcony && i === frontIndex) {
        this._appendBalcony(walls, a, b, nx, nz, base, eaves);
      }
    }

    // Triangulation par oreilles de l'empreinte, fournie par three : elle porte
    // le toit-terrasse comme les pans d'un comble. Une empreinte dégénérée la
    // fait échouer — un bâtiment sans toit vaut mieux qu'une scène sans
    // bâtiments.
    let faces = [];
    try {
      faces = THREE.ShapeUtils.triangulateShape(ordered, []) || [];
    } catch (e) {
      faces = [];
    }

    if (barn?.stiltM && box) {
      // Le dessous du plancher, vu entre les pilotis.
      const under = wallColor.map((c) => c * PLINTH_SHADE);
      for (const [i0, i1, i2] of faces) {
        for (const index of [i0, i1, i2]) {
          const p = ordered[index];
          walls.positions.push(p.x, wallBottom, p.y);
          walls.normals.push(0, -1, 0);
          walls.colors.push(under[0], under[1], under[2]);
        }
      }
      this._pushKitAt(walls, stiltsKit(box, wallBottom, groundAt, barn), 0, 0, 0);
    }

    // Neige des toits : la part du sol tout blanc à l'égout, au centre de l'emprise.
    const roofSnow = this.theme.roofs.snow;
    const snowAt = [snowOrigin(this.bubble.frame), box?.cx ?? footprint[0].x, eaves, box?.cz ?? footprint[0].z];
    const snowShare = roofSnow ? snowSettledAt(this.theme.terrain.snow, ...snowAt) : 0;
    const flatRoofColor = roofSnowColor(roofColor, snowShare, 1, roofSnow);
    // Ce qui est posé sur le toit (lucarnes, souches, équipements) monte avec sa couche de neige.
    const snowLift = roofSnowLift(box, shape, snowShare, snowShare > 0 ? snowLayerAt(this.theme.terrain.snow, ...snowAt) : 0, roofSnow, roofs);

    if (blockPlan) {
      this._appendCityBlock(walls, blockPlan, block, {
        eaves, lift: snowLift, wall: wallColor, windows: windowLook, storeys: eaves - base - minHeight, floor: base + minHeight,
        roof: roofSnowColor(roofColor, snowShare, 0.3, roofSnow),
        cap: roofSnowColor(block.capColor, snowShare, 1, roofSnow),
        distance: neighbours?.self.distance ?? 0, detailed: Boolean(openings),
      });
    } else if (shape === 'flat') {
      // Ordre inversé pour la même raison que les murs : la toiture doit
      // regarder le ciel.
      for (const [i0, i1, i2] of faces) {
        for (const index of [i0, i2, i1]) {
          const p = ordered[index];
          walls.positions.push(p.x, eaves + snowLift, p.y);
          walls.normals.push(0, 1, 0);
          walls.colors.push(flatRoofColor[0], flatRoofColor[1], flatRoofColor[2]);
        }
      }
      const band = flatRoofSnowBand(footprint, eaves, snowLift);
      pushValues(walls.positions, band.positions);
      pushValues(walls.normals, band.normals);
      for (let i = 0; i < band.positions.length; i += 3) walls.colors.push(flatRoofColor[0], flatRoofColor[1], flatRoofColor[2]);
    } else {
      // Comble : faîtière, croupe ou pyramide, posé sur l'empreinte elle-même
      // (voir `roofGeometry`).
      const roof = roofTriangles(footprint, faces, box, eaves, shape, roofs, snowLift);
      for (let i = 0; i < roof.positions.length; i += 3) {
        walls.positions.push(roof.positions[i], roof.positions[i + 1], roof.positions[i + 2]);
        walls.normals.push(roof.normals[i], roof.normals[i + 1], roof.normals[i + 2]);
        const color = i / 3 >= roof.snowFrom ? flatRoofColor : roofSnowColor(roofColor, snowShare, roof.normals[i + 1], roofSnow);
        walls.colors.push(color[0], color[1], color[2]);
      }
    }

    // Clocher, coupole, minaret : des volumes ajoutés à la **vraie** empreinte
    // plutôt que des objets posés à côté — voir `buildingPersonalityFor`.
    if (box && look && !assigned?.secondary) {
      if (look.towers) {
        for (const tower of castleTowers(footprint, box, base, top, look)) this._pushKitAt(walls, tower.kit, tower.x, base, tower.z);
      }
      if (look.crown && shape === 'flat') {
        const kit = new Kit();
        appendBattlements(kit, footprint, eaves, look.crown, look.wall);
        this._pushKitAt(walls, kit, 0, 0, 0);
      }
      const dome = look.crossingDome && box.long * 2 >= look.crossingDome.minLengthM ? look.crossingDome : null;
      if (look.dormers) {
        const dormerRoof = roofSnowColor(roofColor, snowShare, 0.7, roofSnow);
        this._appendDormers(walls, footprint, box, eaves + snowLift, rise, shape, roofs, look.dormers, look.wall, dormerRoof);
      }
      if (look.spire && !assigned?.steepled) this._appendSteeple(walls, look.spire, box, base, top, dome);
      if (look.dome || look.minaret) this._appendDomeAndMinaret(walls, look, box, base, eaves);
    }

    // Cheminée de toit : un comble, une maison hors ville, jamais une église ni un commerce.
    if (
      box &&
      shape !== 'flat' &&
      style.house &&
      !inTown &&
      !look &&
      !barn &&
      randomAt(this.bubble.frame, box.cx, box.cz, 421) < CHIMNEY_SHARE
    ) {
      const flue = this._appendChimney(walls, box, top + snowLift);
      const { frame } = this.bubble;
      if (this._smokeSink && randomAt(frame, box.cx, box.cz, 443) < this.smoke.look.share) {
        this._smokeSink.push({ ...flue, phase: randomAt(frame, box.cx, box.cz, 449) });
      }
    }

    if (box && shape === 'flat' && !look && !blockPlan) this._appendRoofClutter(walls, box, footprint, eaves + snowLift, wallColor);
    // Un immeuble à toit pentu, ou tout bâtiment de ville, porte ses souches
    // sur le faîtage ; une maison hors ville, sa seule cheminée (ci-dessus).
    if (box && shape !== 'flat' && (!style.house || inTown) && !look && !barn) this._appendRidgeStacks(walls, box, shape, top + snowLift, wallColor);

    if (!assigned?.secondary && this._landmarkSink) {
      const landmark = buildingLandmark({ personality, name: personalityName, box, base, top });
      if (landmark) this._landmarkSink.push(landmark);
    }

    return true;
  }

  /** Comble, balcons, lucarnes et souches d'un immeuble de grande ville (`cityBlock`). */
  _appendCityBlock(walls, plan, block, { eaves, lift, wall, windows, storeys, floor, roof, cap, distance, detailed }) {
    const triangulate = (ring) => {
      try {
        return this.THREE.ShapeUtils.triangulateShape(ring.map((p) => new this.THREE.Vector2(p.x, p.z)), []) || [];
      } catch (e) {
        return [];
      }
    };
    appendBlockRoof(walls, plan, block, eaves, lift, { roof, cap, wall }, triangulate);
    if (!detailed) return;
    const gridFor = (length) => windowGrid(length, storeys, windows);
    appendBlockDormers(walls, plan, block, eaves + lift, { stone: wall, glass: GLASS_DEEP, roof, cap }, gridFor);
    appendPartyStacks(walls, plan, block, this.bubble.frame, eaves + lift + blockRoofRise(block), wall, block.potColor);
    // Les étages nobles : le deuxième et le dernier.
    const { levels } = gridFor(100);
    const slabs = [...new Set([2, levels - 1])].filter((level) => level >= 2 && level < levels)
      .map((level) => floor + gridLevelOffset(windowGrid(100, storeys, windows), level) + 0.1);
    appendRunningBalconies(walls, plan, block, slabs, wall, block.railColor, distance < block.balcony.detailRadiusM);
  }

  /** Lucarnes dont la façade tombe dans l'emprise (voir `dormerSeats`). */
  _appendDormers(walls, footprint, box, eaves, rise, shape, roofs, dormers, wallColor, roofColor) {
    const kit = new Kit();
    for (const seat of dormerSeats(box, eaves, rise, shape, dormers, roofs, footprint)) {
      if (!seat.corners.every((c) => pointInRing(footprint, c.x, c.z))) continue;
      const { widthM, heightM } = dormers;
      const out = { x: Math.sin(seat.yaw), z: Math.cos(seat.yaw) };
      const front = { x: seat.x + out.x * (seat.depth / 2 + 0.02), z: seat.z + out.z * (seat.depth / 2 + 0.02) };
      kit.box({ width: widthM, height: heightM, depth: seat.depth, color: wallColor, yaw: seat.yaw, x: seat.x, y: seat.floor, z: seat.z });
      kit.box({ width: widthM * 0.6, height: heightM * 0.65, depth: 0.04, color: GLASS_DEEP, yaw: seat.yaw, x: front.x, y: seat.floor + heightM * 0.15, z: front.z });
      kit.gableRoof({ width: seat.depth, depth: widthM, height: seat.roofM, overhang: 0.12, color: roofColor, gableColor: wallColor, yaw: seat.yaw + Math.PI / 2, x: seat.x, y: seat.floor + heightM, z: seat.z });
    }
    this._pushKitAt(walls, kit, 0, 0, 0);
  }

  /** Tour orientée sur le grand axe, dimensionnée sur l'empreinte et décalée vers son extrémité. */
  _appendSteeple(walls, spire, box, base, top, dome = null) {
    const height = Math.max(6, top - base) + towerRise(box);
    if (spire.form === 'bellgable') {
      const kit = new Kit();
      appendBellGable(kit, box, height, top - base, spire);
      this._pushKitAt(walls, kit, 0, base, 0);
      return;
    }
    const side = towerSide(box, height);
    const yaw = -box.angle;

    const kit = new Kit();
    kit.box({ width: side, height, depth: side, color: spire.wall, yaw });
    // Pans sortants et fond tourné vers le sol : vu d'en haut, seul le dessus
    // de la tour ferme la base ; vu d'en bas, le fond bouche le débord.
    const rim = Array.from({ length: 4 }, (_, i) => {
      const angle = i * Math.PI / 2;
      return Kit.transform([Math.cos(angle) * side * 0.78, height, Math.sin(angle) * side * 0.78], { yaw: yaw + Math.PI / 4 });
    });
    if (spire.form === 'crenellated') {
      const ux = Math.cos(box.angle) * side / 2, uz = Math.sin(box.angle) * side / 2;
      const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: a * ux - b * uz, z: a * uz + b * ux }));
      appendBattlements(kit, ring, height, spire.crown, spire.wall);
    } else if (spire.form === 'campanile' && dome) {
      appendDomeTop(kit, dome, side, height, yaw);
    } else if (spire.form === 'campanile') {
      appendCampanileTop(kit, side, height, yaw, spire);
    } else if (spire.form === 'bulb') {
      appendBulbTop(kit, side, height, yaw, spire);
    } else {
      const tip = [0, height + side * 1.5, 0];
      for (let i = 0; i < rim.length; i++) kit.tri(rim[(i + 1) % rim.length], rim[i], tip, spire.roof);
      kit.quad(rim[0], rim[1], rim[2], rim[3], spire.roof);
    }

    const { x, z } = towerFoot(box, side);
    this._pushKitAt(walls, kit, x, base, z);
  }

  /**
   * Coupole et minaret. La coupole est posée sur l'**égout** et non sur le
   * faîtage : le thème force la terrasse (`shape: 'flat'`) pour cette raison,
   * et les deux cotes sont alors confondues — mais s'appuyer sur le faîtage
   * ferait flotter la coupole dès qu'un thème rendrait le rampant.
   *
   * Le fût est un cylindre : son lacet ne se voit pas, seule sa position est
   * tournée avec le bâtiment (voir `towerFoot`).
   */
  _appendDomeAndMinaret(walls, look, box, base, eaves) {
    if (look.dome) {
      const radius = Math.max(1.5, Math.min(box.short * 0.75, 8));
      const dome = new Kit();
      // Deux tronçons plutôt qu'un cône tronqué : c'est le second, très
      // écrasé, qui donne la courbe — un cône seul se lit comme un chapeau.
      dome.cylinder({ radiusBottom: radius, radiusTop: radius * 0.72, height: radius * 0.5, radial: 14, color: look.dome });
      dome.cylinder({
        radiusBottom: radius * 0.72,
        radiusTop: 0,
        height: radius * 0.75,
        radial: 14,
        y: radius * 0.5,
        color: look.dome,
      });
      this._pushKitAt(walls, dome, box.cx, eaves, box.cz);
    }

    if (look.minaret) {
      const side = towerSide(box);
      const radius = Math.max(0.7, side * 0.3);
      const height = Math.max(8, eaves - base) + towerRise(box) * 1.4;
      const kit = new Kit();
      kit.cylinder({ radiusBottom: radius, radiusTop: radius * 0.8, height, radial: 10, color: look.minaret });
      // La galerie : l'anneau qui fait qu'un minaret n'est pas un poteau.
      kit.cylinder({
        radiusBottom: radius * 1.5,
        radiusTop: radius * 1.5,
        height: radius * 0.4,
        radial: 10,
        y: height,
        color: look.dome || look.minaret,
      });
      kit.cylinder({
        radiusBottom: radius * 0.8,
        radiusTop: 0,
        height: radius * 3,
        radial: 10,
        y: height + radius * 0.4,
        color: look.dome || look.minaret,
      });

      const { x, z } = towerFoot(box, side);
      this._pushKitAt(walls, kit, x, base, z);
    }
  }

  /** Édicule, climatiseurs et antenne d'un toit-terrasse (`roofClutterFor`), dans le tampon du bâti. */
  _appendRoofClutter(walls, box, footprint, eaves, wallColor) {
    const colors = this.theme.furniture.colors;
    for (const item of roofClutterFor(this.bubble.frame, box, randomAt)) {
      if (!pointInAreas([footprint], item.x, item.z)) continue;
      const kit = new Kit(colors);
      if (item.kind === 'stair') {
        kit.box({ width: 2.6, height: 2.4, depth: 2.2, yaw: item.yaw, color: wallColor.map((c) => c * 0.9) });
        kit.box({ width: 2.8, height: 0.12, depth: 2.4, y: 2.4, yaw: item.yaw, color: colors.concrete });
      } else if (item.kind === 'unit') {
        kit.box({ width: 1.6, height: 1.0, depth: 1.1, yaw: item.yaw, color: colors.galvanised });
      } else {
        appendAntenna(kit, item.yaw, colors);
      }
      this._pushKitAt(walls, kit, item.x, eaves, item.z);
    }
  }

  /** Souches de cheminée sur le faîtage d'un immeuble (`ridgeStacksFor`), et parfois une antenne. */
  _appendRidgeStacks(walls, box, shape, top, wallColor) {
    const colors = this.theme.furniture.colors;
    for (const item of ridgeStacksFor(this.bubble.frame, box, shape, randomAt)) {
      const kit = new Kit(colors);
      if (item.kind === 'stack') {
        // Enduite comme la façade : une souche de brique se perd sur un toit de tuile.
        kit.box({ width: 1.3, height: item.height + 0.6, depth: 0.6, yaw: item.yaw, color: wallColor });
        kit.box({ width: 1.45, height: 0.12, depth: 0.75, y: item.height + 0.6, yaw: item.yaw, color: colors.stoneDark });
      } else {
        appendAntenna(kit, item.yaw, colors, item.height + 0.7);
      }
      // Posée sous le faîtage : la souche perce le comble au lieu de flotter dessus.
      this._pushKitAt(walls, kit, item.x, top - 0.6, item.z);
    }
  }

  /**
   * Cheminée de toit : un fût de brique qui perce le faîtage, un chapeau de
   * pierre plus large que le fût. Décalée du centre du faîtage — une cheminée
   * au milieu se lirait comme un clocher (voir `_appendSteeple`), une vraie
   * cheminée sort près d'un pignon.
   *
   * @returns {{x:number,y:number,z:number}} Le sommet du conduit, d'où sort la fumée.
   */
  _appendChimney(walls, box, top) {
    const foot = chimneyFootFor(this.bubble.frame, box);
    const colors = this.theme.furniture.colors;

    const kit = new Kit(colors);
    kit.box({ width: foot.side, height: foot.height, depth: foot.side, color: colors.brick });
    kit.box({
      width: foot.side * 1.25,
      height: 0.12,
      depth: foot.side * 1.25,
      y: foot.height,
      color: colors.stoneDark,
    });

    // Posée juste sous le faîtage : elle perce le comble plutôt que de flotter dessus.
    const base = top - 0.6;
    this._pushKitAt(walls, kit, foot.x, base, foot.z);
    return { x: foot.x, y: base + foot.height + 0.12, z: foot.z };
  }

  /**
   * Balcon : un plancher en léger surplomb du mur, un garde-corps sur ses
   * trois côtés extérieurs — rien contre la façade, qui n'en a pas besoin.
   *
   * `yaw` aligne tout le petit assemblage sur la normale sortante du pan
   * porteur (`nx`, `nz`) — même convention que `roadsideYaw`/`birdAt` :
   * `atan2(dx, dz)` pour une direction `(dx, dz)`. Chaque pièce est ensuite
   * décalée dans le repère déjà tourné (`toWorld`), puisque `Kit.transform`
   * tourne un point avant de le translater : la translation d'une pièce est
   * donc à donner **dans le repère tourné**, pas dans celui de la façade.
   *
   * @param {{x:number,y:number}} a Début du pan porteur.
   * @param {{x:number,y:number}} b Fin du pan.
   * @param {number} nx Normale sortante, composante x.
   * @param {number} nz Normale sortante, composante z.
   * @param {number} base Assise du bâtiment.
   * @param {number} eaves Égout du toit — le balcon se pose sous lui, à hauteur du dernier étage.
   */
  _appendBalcony(walls, a, b, nx, nz, base, eaves) {
    const mx = (a.x + b.x) / 2;
    const mz = (a.y + b.y) / 2;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const yaw = Math.atan2(nx, nz);
    // Décalage local (le long de la façade, en sortie du mur) vers un décalage
    // du repère non tourné — voir la note ci-dessus.
    const toWorld = (along, out) => balconyLocalToWorld(along, out, yaw);

    const { width, depth, level } = balconyGeometryFor(this.bubble.frame, mx, mz, length, base, eaves);
    const railHeight = 0.95;
    const slab = 0.1;
    const colors = this.theme.furniture.colors;

    const kit = new Kit(colors);
    const floor = toWorld(0, depth / 2);
    kit.box({ width, height: slab, depth, x: floor.x, z: floor.z, yaw, color: colors.stone });
    const front = toWorld(0, depth - 0.04);
    kit.box({ width, height: railHeight, depth: 0.08, x: front.x, y: slab, z: front.z, yaw, color: colors.steelDark });
    const left = toWorld(-width / 2 + 0.04, depth / 2);
    kit.box({ width: 0.08, height: railHeight, depth, x: left.x, y: slab, z: left.z, yaw, color: colors.steelDark });
    const right = toWorld(width / 2 - 0.04, depth / 2);
    kit.box({ width: 0.08, height: railHeight, depth, x: right.x, y: slab, z: right.z, yaw, color: colors.steelDark });

    this._pushKitAt(walls, kit, mx, level, mz);
  }

  /** Ajoute les triangles d'un `Kit` à `walls`, translatés en un point du monde. */
  _pushKitAt(walls, kit, x, y, z) {
    const source = kit.positions;
    for (let start = 0; start < source.length; start += SHIFTED_KIT.length) {
      const count = Math.min(SHIFTED_KIT.length, source.length - start);
      for (let i = 0; i < count; i += 3) {
        SHIFTED_KIT[i] = source[start + i] + x;
        SHIFTED_KIT[i + 1] = source[start + i + 1] + y;
        SHIFTED_KIT[i + 2] = source[start + i + 2] + z;
      }
      pushValues(walls.positions, SHIFTED_KIT, count);
    }
    pushValues(walls.normals, kit.normals);
    pushValues(walls.colors, kit.colors);
  }

  /** Une table, une pompe : la même pièce pour tout le nuancier, bâtie une fois par reconstruction. */
  _sharedKit(name, build) {
    const kits = (this._kits ??= new Map());
    let kit = kits.get(name);
    if (!kit) kits.set(name, (kit = build(this.theme.furniture.colors)));
    return kit;
  }

  /**
   * Terrasse d'un restaurant, d'un bar ou d'un café : des tables réparties le long du pan
   * de façade, reculées de `terraceDepthM` — la section entre le mur et la
   * chaussée, trottoir ou simple espace vide, peu importe : rien n'y borne la
   * pose que la chaussée elle-même. Une table qui mordrait dessus (moins de
   * `terraceClearanceM` de dégagement) est sautée plutôt que déplacée, pour
   * ne pas s'écarter de l'espacement régulier du reste de la rangée.
   *
   * Rien n'est écrit ici : les tables publiées sont dessinées par `TerraceMeshes`.
   *
   * @param {{x:number,y:number}} a Début du pan de façade.
   * @param {{x:number,y:number}} b Fin du pan.
   * @param {number} nx Normale sortante, composante x.
   * @param {number} nz Normale sortante, composante z.
   * @param {(x:number, z:number) => number} groundAt Altitude du sol : chaque table se pose sur le sien.
   * @param {number} minHeight Hauteur du dessous (surplomb).
   * @param {string} kind Classe du point d'intérêt — un restaurant dresse ses tables.
   */
  _appendTerrace(a, b, nx, nz, groundAt, minHeight, kind) {
    const theme = this.theme.shopfront;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / length;
    const uz = (b.y - a.y) / length;

    const count = Math.max(1, Math.round(length / theme.terraceSpacingM));
    const span = (count - 1) * theme.terraceSpacingM;
    const start = length / 2 - span / 2;

    for (let i = 0; i < count; i++) {
      const along = start + i * theme.terraceSpacingM;
      const x = a.x + ux * along + nx * theme.terraceDepthM;
      const z = a.y + uz * along + nz * theme.terraceDepthM;
      if (this._roadIndex && this._roadIndex.query(x, z, theme.terraceClearanceM)) continue;
      const y = groundAt(x, z) + minHeight;
      this._terraceSink?.push({ x, y, z, top: y + TERRACE_TABLE_HEIGHT_M, facing: { x: nx, z: nz }, kind, chairs: terraceChairs(x, y, z) });
    }
  }

  /**
   * Pompes d'une station-service, réparties le long du pan de façade comme
   * `_appendTerrace` — même position en devanture, un autre mobilier : voir
   * `FUEL_CLASSES`. Reculées de `pumpDepthM`, espacées de `pumpSpacingM`,
   * sautées plutôt que déplacées si elles empiéteraient sur la chaussée
   * (`pumpClearanceM`), pour ne pas rompre l'alignement du reste de la rangée.
   *
   * @param {Object} walls Accumulateur de la géométrie opaque.
   * @param {{x:number,y:number}} a Début du pan de façade.
   * @param {{x:number,y:number}} b Fin du pan.
   * @param {number} nx Normale sortante, composante x.
   * @param {number} nz Normale sortante, composante z.
   * @param {(x:number, z:number) => number} groundAt Altitude du sol : chaque pompe se pose sur le sien.
   * @param {number} minHeight Hauteur du dessous (surplomb).
   */
  _appendPumps(walls, a, b, nx, nz, groundAt, minHeight) {
    const theme = this.theme.shopfront;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / length;
    const uz = (b.y - a.y) / length;

    const count = Math.max(1, Math.round(length / theme.pumpSpacingM));
    const span = (count - 1) * theme.pumpSpacingM;
    const start = length / 2 - span / 2;
    const kit = this._sharedKit('pump', buildPumpKit);

    for (let i = 0; i < count; i++) {
      const along = start + i * theme.pumpSpacingM;
      const x = a.x + ux * along + nx * theme.pumpDepthM;
      const z = a.y + uz * along + nz * theme.pumpDepthM;
      if (this._roadIndex && this._roadIndex.query(x, z, theme.pumpClearanceM)) continue;
      this._pushKitAt(walls, kit, x, groundAt(x, z) + minHeight, z);
    }
  }

  /** (Ré)alimente les fenêtres allumées. */
  _applyWindows(geometry, lot) {
    this.windowMeshes.put(geometry, lot);
    this._showWindows();
  }

  _showWindows() {
    for (const mesh of this.windowMeshes.meshes) mesh.visible = this.windowMaterial.opacity > 0.01;
  }

  /**
   * (Ré)alimente le maillage des enseignes peintes — voir l'en-tête de
   * `materials/labelAtlas.js`. `labelAtlas.upload()` doit passer **après**
   * toutes les cases posées par cette même reconstruction (`_appendBuilding`,
   * via `appendShopfront`), donc après le remplissage de `labels` mais avant
   * que le maillage ne s'en serve.
   */
  _applyLabels(asked, here) {
    const { THREE } = this;
    // Du plus proche au plus loin : c'est l'atlas plein qui dit où les enseignes s'arrêtent.
    const near = asked.map((quad) => ({ quad, d: Math.hypot(quad.x - here.x, quad.z - here.z) })).sort((a, b) => a.d - b.d);
    this.labelAtlas.layAll(near.map(({ quad }) => quad.uv));
    this.labelAtlas.upload();
    const quads = asked.filter((quad) => quad.uv.u1 > 0);

    if (quads.length === 0) {
      this._clearLabels();
      return;
    }

    const labels = { positions: [], uvs: [], normals: [], painted: [] };
    for (const { a, b, bottom, top, uv, painted } of quads) pushLabelQuad(labels, a, b, bottom, top, uv, painted);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(labels.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(labels.uvs, 2));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(labels.normals, 3));
    geometry.setAttribute('painted', new THREE.Float32BufferAttribute(labels.painted, 1));
    geometry.computeBoundingSphere();

    if (this.labelMesh) {
      this.labelGeometry?.dispose();
      this.labelMesh.geometry = geometry;
    } else {
      const mesh = new THREE.Mesh(geometry, this.labelMaterial);
      mesh.name = 'building-labels';
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      // Après les murs, comme les fenêtres : un panneau sans écriture de
      // profondeur doit être dessiné une fois le mur qui le porte en place.
      mesh.renderOrder = 6;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      this.labelMesh = mesh;
    }
    this.labelGeometry = geometry;
  }

  /**
   * Allume les fenêtres et la mise en lumière des repères.
   * @param {number} mix 0 en plein jour, 1 en pleine nuit.
   */
  setNight(mix) {
    const value = Math.min(1, Math.max(0, Number(mix) || 0));
    this.windowMaterial.opacity = value;
    setFloodlightNight(this.floodlights, value);
    this._showWindows();
    this.smoke.setNight(value);
  }

  /** @param {number} delta Secondes écoulées. */
  advance(delta) {
    this.smoke.advance(delta);
  }

  /** Direction du vent, en radians : elle couche la fumée des cheminées. */
  setWindDirection(direction) {
    this.smoke.setWindDirection(direction);
  }

  _clearLabels() {
    if (!this.labelMesh) return;
    this.scene.remove(this.labelMesh);
    this.labelGeometry?.dispose();
    this.labelMesh = null;
    this.labelGeometry = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cells.dispose();
    this.frameMeshes.dispose();
    this.terraceMeshes.dispose();
    this.windowMeshes.dispose();
    this._clearLabels();
    this.smoke.dispose();
    this.material.dispose();
    this.windowMaterial.dispose();
    this.labelMaterial.dispose();
    this.labelAtlas.dispose();
  }
}
