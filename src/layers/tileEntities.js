/*
 * Une entité de tuile, une seule fois.
 *
 * Un polygone d'occupation du sol (`landuse`, `landcover`) qui franchit une
 * frontière de tuile arrive en un morceau par tuile, tous de même identifiant.
 * Tout ce qui décide « par polygone » — la culture d'un champ, le sens de ses
 * rangs, son contour, ses plafonds — déciderait donc par morceau, et chaque
 * morceau déciderait autre chose.
 *
 * `splitEntityView` rend une vue de la source où ces morceaux sont recousus en
 * une géométrie, rendue une fois par appel et partagée par tous les lecteurs
 * (carte du sol et mobilier lisent la même, sinon la culture peinte et la
 * culture posée divergent). L'index se construit sur la liste de tuiles
 * voulues, la plus large : un lecteur qui n'en parcourt qu'une partie reçoit
 * quand même l'entité entière.
 *
 * La recousure est une vraie union plane (`unionRings`) de morceaux coupés au
 * bord exact de leur tuile : ils se touchent bord à bord. Les sommets que la
 * coupe a créés et qui n'infléchissent pas le contour sont retirés ; les autres
 * gardent leur longitude/latitude d'origine. Une entité sans identifiant, ou
 * présente dans une seule tuile, passe telle quelle.
 */
import { geometryInTile } from '../core/tileGeometry.js';
import { finishGeneration } from '../core/generationSteps.js';
import { unionRings, windingAt } from './junctionPolygons.js';

const METERS_PER_DEG_LAT = 110540;
const METERS_PER_DEG_LNG = 111320;
// Un sommet de coupe dont le contour tourne moins que ça n'est pas un angle.
const SEAM_TURN_RAD = 0.5 * Math.PI / 180;

const tileOf = (bounds) => `${bounds.west}:${bounds.north}`;

function projection(bounds) {
  const lng0 = bounds.west;
  const lat0 = bounds.north;
  const kx = METERS_PER_DEG_LNG * Math.cos(lat0 * Math.PI / 180);
  const vertex = (lng, lat, seam = false) => ({ x: (lng - lng0) * kx, z: (lat0 - lat) * METERS_PER_DEG_LAT, lng, lat, seam });
  const blend = (_parts, x, z) => ({ x, z, lng: lng0 + x / kx, lat: lat0 - z / METERS_PER_DEG_LAT, seam: false });
  return { vertex, blend };
}

function withoutSeamVertices(ring) {
  const kept = ring.filter((p, i) => {
    if (!p.seam) return true;
    const a = ring[(i + ring.length - 1) % ring.length];
    const b = ring[(i + 1) % ring.length];
    const turn = Math.abs(Math.atan2(
      (p.x - a.x) * (b.z - p.z) - (p.z - a.z) * (b.x - p.x),
      (p.x - a.x) * (b.x - p.x) + (p.z - a.z) * (b.z - p.z)
    ));
    return turn >= SEAM_TURN_RAD;
  });
  return kept.length >= 3 ? kept : ring;
}

const closed = (ring) => {
  const coordinates = ring.map((p) => [p.lng, p.lat]);
  coordinates.push(coordinates[0]);
  return coordinates;
};

/**
 * @param {Array<{geometry:Object, bounds:Object}>} pieces Morceaux d'une même entité, avec l'emprise de leur tuile.
 * @returns {{geometry:Object, bounds:Object}|null} `null` si l'union est vide.
 */
export function mergePieces(pieces) {
  const sorted = [...pieces].sort((a, b) => (tileOf(a.bounds) < tileOf(b.bounds) ? -1 : tileOf(a.bounds) > tileOf(b.bounds) ? 1 : 0));
  const { vertex, blend } = projection(sorted[0].bounds);
  const outers = [];
  const holes = [];
  const box = { west: Infinity, east: -Infinity, north: -Infinity, south: Infinity };

  for (const { geometry, bounds } of sorted) {
    box.west = Math.min(box.west, bounds.west);
    box.east = Math.max(box.east, bounds.east);
    box.north = Math.max(box.north, bounds.north);
    box.south = Math.min(box.south, bounds.south);
    const cut = geometryInTile(geometry, bounds);
    if (!cut) continue;
    for (const rings of cut.coordinates) {
      rings.forEach((ring, r) => {
        const points = ring.slice(0, -1).map(([lng, lat]) => vertex(lng, lat,
          lng === bounds.west || lng === bounds.east || lat === bounds.north || lat === bounds.south));
        (r === 0 ? outers : holes).push(points);
      });
    }
  }

  const merged = unionRings(outers, blend);
  if (merged.length === 0) return null;
  const polygons = merged.map(({ outline, holes: gaps }) => ({ outline, holes: [...gaps] }));
  if (holes.length) {
    for (const { outline: hole } of unionRings(holes, blend)) {
      const owner = polygons.find((p) => windingAt([p.outline], hole[0].x, hole[0].z) !== 0);
      if (owner) owner.holes.push(hole);
    }
  }
  const coordinates = polygons.map(({ outline, holes: inner }) =>
    [outline, ...inner].map((ring) => closed(withoutSeamVertices(ring))));
  return {
    geometry: coordinates.length === 1
      ? { type: 'Polygon', coordinates: coordinates[0] }
      : { type: 'MultiPolygon', coordinates },
    bounds: box,
  };
}

// Entre deux passes, d'une source à l'autre : une entité recousue dont les
// morceaux (couche, identifiant, tuiles) n'ont pas changé n'est pas réunie
// de nouveau. La table est refaite à chaque passe, donc bornée à ce qui sert.
const memo = new WeakMap();

const keyOf = (id, properties) => `${id}|${properties?.class}|${properties?.subclass}`;

/**
 * @param {Object} source Source de tuiles.
 * @param {Array<{x:number,y:number}>} tiles Tuiles voulues : l'index les couvre toutes.
 * @param {string[]} sourceLayers Couches dont les entités coupées sont recousues.
 * @returns {Object} la même source si elle ne sait pas se parcourir par étapes.
 */
export function splitEntityView(source, tiles, sourceLayers) {
  if (!source?.forEachFeatureSteps) return source;
  const merged = new Map();

  // Les groupes présents dans une seule tuile sont écartés : rien à recoudre.
  function* indexOf(layer) {
    if (merged.has(layer)) return merged.get(layer);
    const groups = new Map();
    yield* source.forEachFeatureSteps(layer, tiles, (geometry, properties, bounds, id) => {
      if (id == null) return;
      const key = keyOf(id, properties);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ geometry, bounds });
    });
    const index = new Map();
    const known = memo.get(source)?.get(layer);
    const kept = new Map();
    for (const [key, pieces] of groups) {
      const tilesOf = [...new Set(pieces.map((p) => tileOf(p.bounds)))].sort();
      if (tilesOf.length < 2) continue;
      const signature = `${key}#${tilesOf.join(',')}`;
      let whole = known?.get(signature);
      if (whole === undefined) {
        whole = mergePieces(pieces);
        yield;
      }
      kept.set(signature, whole);
      if (whole) index.set(key, whole);
    }
    if (!memo.has(source)) memo.set(source, new Map());
    memo.get(source).set(layer, kept);
    merged.set(layer, index);
    return index;
  }

  const view = Object.create(source);
  view.forEachFeatureSteps = function* (layer, list, callback, keep) {
    if (!sourceLayers.includes(layer)) return yield* source.forEachFeatureSteps(layer, list, callback, keep);
    const index = yield* indexOf(layer);
    if (index.size === 0) return yield* source.forEachFeatureSteps(layer, list, callback, keep);
    const done = new Set();
    return yield* source.forEachFeatureSteps(layer, list, (geometry, properties, bounds, id) => {
      const whole = id == null ? null : index.get(keyOf(id, properties));
      if (!whole) return callback(geometry, properties, bounds, id);
      const key = keyOf(id, properties);
      if (done.has(key)) return undefined;
      done.add(key);
      return callback(whole.geometry, properties, whole.bounds, id);
    }, keep);
  };
  view.forEachFeature = (...args) => finishGeneration(view.forEachFeatureSteps(...args));
  return view;
}
