/*
 * pointsOfInterest — les seuls objets de mobilier que le schéma OpenMapTiles
 * porte nommément : arrêts de bus, fontaines, lavoirs, et les grandes
 * structures visibles de loin (monument, tour).
 *
 * Ils sont donc à leur vraie place, à ceci près qu'un arrêt de bus est très
 * souvent porté par le tracé de la route elle-même : on le repousse au bord
 * plutôt que de le retirer, et on l'oriente vers la chaussée la plus proche.
 *
 * Église, château, commerce et hôpital sont des bâtiments : c'est
 * `buildingLayer.buildingPersonalityFor` qui donne sa silhouette au bâtiment
 * qui existe réellement à cet endroit, au lieu d'en poser un second dessus.
 */

import { lotOf } from '../../core/decorLot.js';
import { lngToTileX, latToTileY } from '../../core/tileMath.js';
import { pushPointOutsideCorridor, CORRIDOR_MARGIN_M } from '../roadCorridor.js';
import { pointInAreas } from '../settlement.js';
import {
  roadsideYaw,
  fountainKindFor,
  busShelterKindFor,
  MOUNTAIN_CLIMATE_FAMILIES,
} from '../furniturePlacement.js';
import { FURNITURE_RADIUS_M } from './catalog.js';
import { reachedRadius } from '../../core/decorReach.js';
import { randomAt } from '../../core/groundSeed.js';
import { surveyedCovering } from '../surveyedBuilding.js';
import { monumentCovering, monumentsWithin } from '../../core/monuments.js';

/**
 * Dégagement d'un point d'intérêt au-delà de l'emprise routière, en mètres.
 *
 * Un abribus fait 1,7 m de profondeur, un lavoir 3 m, et c'est leur **centre**
 * que la donnée situe : sorti de l'emprise au ras, l'objet y laisse la moitié
 * de lui-même. Un mètre et demi couvre le plus encombrant.
 */
export const POI_CLEARANCE_M = 1.6;

/**
 * Rayon du bord de chaque point d'eau, en mètres : ce qui sépare son centre de
 * l'endroit où l'on peut se tenir contre lui (cf. `furnitureKit`). Le robinet
 * de cimetière (`cemetery.js`) en est un : colonne et arrosoirs au pied.
 */
export const FOUNTAIN_RADIUS_M = { fountain: 1.25, fountainWallace: 0.42, cemeteryTap: 0.45 };

/**
 * Points d'eau posés, dans le repère de scène : de quoi y conduire un
 * personnage de l'application (`world.fountainsNear`).
 *
 * @param {Map<string, Array<{x:number,y:number,z:number,scale:number}>>} placements
 * @returns {Array<{x:number,y:number,z:number,kind:string,radiusM:number}>}
 */
export function publishFountains(placements) {
  const found = [];
  for (const [kind, radius] of Object.entries(FOUNTAIN_RADIUS_M)) {
    for (const p of placements.get(kind) || []) {
      found.push({ x: p.x, y: p.y, z: p.z, kind, radiusM: radius * (p.scale || 1) });
    }
  }
  return found;
}

/**
 * Écart, en mètres, sous lequel un point d'eau fourni par l'application est
 * celui que les tuiles ont déjà posé : la même fontaine, relevée deux fois.
 */
export const EXTRA_FOUNTAIN_MERGE_M = 8;

/**
 * Points d'eau fournis par l'application, ramenés à une liste stable : valeurs
 * finies, sans doublon, triées — deux listes égales donnent la même clé.
 *
 * @param {Array<{lng:number,lat:number}>|null} points
 * @returns {Array<{lng:number,lat:number}>}
 */
export function normalizeExtraFountains(points) {
  const unique = new Map();
  for (const point of points || []) {
    const lng = Number(point?.lng);
    const lat = Number(point?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const key = `${lng.toFixed(7)},${lat.toFixed(7)}`;
    if (!unique.has(key)) unique.set(key, { lng, lat, key });
  }
  return [...unique.values()]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ lng, lat }) => ({ lng, lat }));
}

/**
 * Pose les points d'eau que l'application connaît et que les tuiles ignorent :
 * la couche `poi` d'OpenMapTiles ne garde qu'une petite part des fontaines
 * d'OSM. Posés comme ceux de `buildPointsOfInterest` — écartés de la
 * chaussée, style selon le lieu, tournés vers la route —, marqués `extra` pour
 * pouvoir être retirés seuls. Une fontaine déjà posée à moins de
 * `EXTRA_FOUNTAIN_MERGE_M` en tient lieu.
 *
 * @param {Object} layer `FurnitureLayer`.
 * @param {Map<string, Array>} placements
 * @param {Array<{lng:number,lat:number}>} points
 * @param {{here?:{x:number,z:number}, infraIndex?:Object|null,
 *          builtUp?:Array|null, roadSegments?:Array}} site Ce que la dernière
 *        reconstruction a lu du lieu.
 * @returns {number} le nombre de points d'eau posés.
 */
export function placeExtraFountains(layer, placements, points, site = {}) {
  const frame = layer.bubble?.frame;
  if (!frame || !points?.length) return 0;
  const { origin, scale, zoom } = frame;
  const reach = reachedRadius(FURNITURE_RADIUS_M, layer.bubble);
  const taken = [];
  for (const kind of Object.keys(FOUNTAIN_RADIUS_M)) taken.push(...(placements.get(kind) || []));
  const near = (x, z) => taken.some((p) => Math.hypot(p.x - x, p.z - z) <= EXTRA_FOUNTAIN_MERGE_M);

  let placed = 0;
  for (const { lng, lat } of points) {
    const x = (lngToTileX(lng, zoom) - origin.x) * scale;
    const z = (latToTileY(lat, zoom) - origin.y) * scale;
    if (site.here && Math.hypot(x - site.here.x, z - site.here.z) > reach) continue;
    const at = pushPointOutsideCorridor(x, z, site.infraIndex ?? null, CORRIDOR_MARGIN_M + POI_CLEARANCE_M);
    if (near(x, z) || near(at.x, at.z)) continue;
    const kind = fountainKindFor({
      paved: layer.groundClass?.surfaceAt(at.x, at.z) === 'pavement',
      builtUp: pointInAreas(site.builtUp ?? null, at.x, at.z),
    });
    const yaw = facingRoad(layer, at.x, at.z, site.roadSegments || []);
    const fountain = layer._place(placements, kind, { x: at.x, z: at.z, yaw });
    if (!fountain) continue;
    fountain.extra = true;
    taken.push(fountain);
    placed++;
  }
  return placed;
}

/** Retire les points d'eau posés par `placeExtraFountains`, sans toucher aux autres. */
export function removeExtraFountains(placements) {
  for (const kind of Object.keys(FOUNTAIN_RADIUS_M)) {
    const list = placements.get(kind);
    if (!list) continue;
    let kept = 0;
    for (const p of list) if (!p.extra) list[kept++] = p;
    list.length = kept;
  }
}

/**
 * Ce que la couche `poi` sait donner : arrêts de bus, fontaines, lavoirs.
 *
 * Ce sont les seuls objets de mobilier que le schéma OpenMapTiles porte
 * nommément. Ils sont donc à leur vraie place — et il n'y en a pas d'autres à
 * y chercher : ni lampadaire, ni panneau, ni borne ne survivent à la
 * génération des tuiles.
 */
export function buildPointsOfInterest(layer, context, roadSegments, builtUp = null) {
  const { source, tiles, here, placements, surveyed } = context;
  const { origin, scale, zoom } = layer.bubble.frame;
  const monuments = monumentsWithin(layer.bubble.frame, here);

  source.forEachFeature('poi', tiles, (geometry, properties) => {
    if (geometry.type !== 'Point') return;
    const [lng, lat] = geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

    const x = (lngToTileX(lng, zoom) - origin.x) * scale;
    const z = (latToTileY(lat, zoom) - origin.y) * scale;
    if (!lotOf(layer.bubble).covers(x, z) || Math.hypot(x - here.x, z - here.z) > reachedRadius(FURNITURE_RADIUS_M, layer.bubble)) return;

    let item = poiItem(properties);
    if (!item) return;
    // Le point d'un monument modelé ou d'un édifice relevé désigne ce qui est déjà bâti là.
    if (monumentCovering(monuments, x, z) || surveyedCovering(surveyed ?? [], x, z)) return;

    // Écarté de la chaussée. Un arrêt de bus est très souvent porté par le
    // tracé de la route elle-même (`stop_position` sur la voie), et l'abribus
    // se posait alors au milieu du bitume. Le retirer ferait disparaître un
    // objet qui existe vraiment : on le repousse au bord, place qui est la
    // sienne. Le dégagement compte la demi-profondeur de l'abri, sans quoi
    // c'est son origine qui sort de l'emprise et son dos qui y reste.
    const at = pushPointOutsideCorridor(
      x,
      z,
      layer._infraIndex,
      CORRIDOR_MARGIN_M + POI_CLEARANCE_M
    );

    // Style de la fontaine et de l'abribus, décidés à la place définitive :
    // sol revêtu (grande ville), emprise bâtie (bourg) ou hors agglomération.
    if (item === 'fountain') {
      item = fountainKindFor({
        paved: layer.groundClass?.surfaceAt(at.x, at.z) === 'pavement',
        builtUp: pointInAreas(builtUp, at.x, at.z),
      });
    } else if (item === 'busShelter') {
      item = busShelterKindFor({
        mountain: MOUNTAIN_CLIMATE_FAMILIES.has(layer.climate),
        builtUp: pointInAreas(builtUp, at.x, at.z),
      });
    }

    // Orienté vers la chaussée la plus proche : un abribus qui tourne le dos
    // à la route est le genre de détail qui saute aux yeux. Le cap se prend à
    // la place définitive, pas à celle que la donnée annonçait.
    const yaw = facingRoad(layer, at.x, at.z, roadSegments);
    layer._place(placements, item, { x: at.x, z: at.z, yaw });
  }, isFurnished);
}

/** Les édifices habillent leur empreinte dans `buildingLayer` ; seuls les objets autonomes sont du mobilier. */
export function poiItem(properties = {}) {
  const klass = properties.class;
  const subclass = properties.subclass;
  if (klass === 'bus' || subclass === 'bus_stop' || subclass === 'bus_station') return 'busShelter';
  if (subclass === 'drinking_water' || subclass === 'water_point' || subclass === 'fountain') return 'fountain';
  if (subclass === 'wash_house' || subclass === 'watermill') return 'lavoir';
  if (klass === 'monument' || subclass === 'monument' || subclass === 'memorial') return 'monument';
  if (klass === 'tower' || subclass === 'tower' || subclass === 'observation_tower') return 'tower';
  if (subclass === 'theme_park') return 'ferrisWheel';
  return null;
}

// Filtres de lecture nommés : la source retient leur verdict d'une relève à l'autre.
const isFurnished = (properties) => poiItem(properties) !== null;
const isWorship = (properties) => properties.class === 'place_of_worship';

/**
 * Lieux de culte relevés dans la couche `poi`, pour ce que ça implique
 * alentour — aujourd'hui le style du lampadaire de rive
 * (`furniturePlacement.streetLampKindFor`). Un lieu de culte marque un
 * centre ancien quelle que soit sa confession, donc toutes les classes
 * `place_of_worship` comptent, pas seulement l'église.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @returns {Array<{x:number,z:number}>}
 */
export function collectChurches(source, tiles, frame) {
  const churches = [];
  if (!source || !frame) return churches;
  const { origin, scale, zoom } = frame;

  source.forEachFeature('poi', tiles, (geometry, properties) => {
    if (geometry?.type !== 'Point') return;
    if (properties.class !== 'place_of_worship') return;
    const [lng, lat] = geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    churches.push({
      x: (lngToTileX(lng, zoom) - origin.x) * scale,
      z: (latToTileY(lat, zoom) - origin.y) * scale,
    });
  }, isWorship);

  return churches;
}

/** Vrai si un lieu de culte relevé se trouve à moins de `maxDistance` d'un point. */
export function churchWithin(churches, x, z, maxDistance) {
  if (!churches) return false;
  for (const church of churches) {
    if (Math.hypot(church.x - x, church.z - z) <= maxDistance) return true;
  }
  return false;
}

/**
 * Cap tourné vers la chaussée la plus proche, **perpendiculairement**.
 *
 * Deux points, dont le second est celui qui se voit :
 *
 * 1. on vise la chaussée **en travers**, et non le point de la polyligne le
 *    plus proche : un abribus est parallèle à la route qu'il borde, c'est la
 *    perpendiculaire locale qui l'oriente ;
 * 2. le balayage grossier (un échantillon sur quatre, soit vingt mètres) ne
 *    sert **qu'à trouver la bonne chaussée**, jamais à donner le cap : pour un
 *    arrêt posé à cinq mètres de la route, un écart longitudinal de dix mètres
 *    ferait tourner l'abribus de soixante degrés. Le cap vient d'un
 *    affinement local.
 *
 * Sans route à portée, on retombe sur un cap tiré du lieu — stable d'une
 * reconstruction à l'autre, ce qui est la seule chose qui compte alors.
 */
export function facingRoad(layer, x, z, roadSegments) {
  let best = Infinity;
  let bestSegment = null;
  let bestRow = 0;

  for (const segment of roadSegments) {
    const path = segment.path;
    for (let r = 0; r < path.length; r += 4) {
      const d = (path[r].x - x) ** 2 + (path[r].z - z) ** 2;
      if (d < best) {
        best = d;
        bestSegment = segment;
        bestRow = r;
      }
    }
  }

  if (!bestSegment) return randomAt(layer.bubble.frame, x, z, 5) * Math.PI * 2;

  const path = bestSegment.path;
  const from = Math.max(0, bestRow - 4);
  const to = Math.min(path.length - 1, bestRow + 4);
  for (let r = from; r <= to; r++) {
    const d = (path[r].x - x) ** 2 + (path[r].z - z) ** 2;
    if (d < best) {
      best = d;
      bestRow = r;
    }
  }

  // Tangente locale, prise par différence centrée comme partout ailleurs.
  const prev = path[Math.max(0, bestRow - 1)];
  const next = path[Math.min(path.length - 1, bestRow + 1)];
  let tx = next.x - prev.x;
  let tz = next.z - prev.z;
  const length = Math.hypot(tx, tz) || 1;
  tx /= length;
  tz /= length;

  // De quel côté de la marche l'objet se trouve : c'est le signe de sa
  // projection sur la perpendiculaire gauche `(tz, -tx)`.
  const at = path[bestRow];
  const offset = (x - at.x) * tz - (z - at.z) * tx;
  return roadsideYaw(tx, tz, offset, 'road');
}

