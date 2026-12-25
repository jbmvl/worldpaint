/*
 * extract — relève dans OpenStreetMap la forme des grands édifices.
 *
 *   node scripts/landmarks/extract.mjs <dossier-cache> [ville…]
 *
 * Pour les lignes de `list.mjs`, interroge Overpass une fois par ville (réponse gardée
 * dans le cache), retient l'emprise la plus notable au point et ses
 * `building:part`, et écrit `src/core/landmarks/<ville>.js` puis l'index. Un
 * édifice dont OSM ne dit pas les volumes est laissé de côté : le bâti
 * ordinaire le porte, sauf si la liste déclare ce qui manque (`bodyM`, `attic`,
 * `dome`). Données © les contributeurs d'OpenStreetMap, ODbL.
 *
 * Cotes en décimètres, relatives au point de la liste, x vers l'est et z vers
 * le sud ; une cour est reliée à son contour par une coupure.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CITIES } from './list.mjs';
import { createLocalFrame } from '../../src/core/tileMath.js';
import { pointInRing } from '../../src/layers/furniturePlacement.js';
import { ringArea } from '../../src/layers/roofGeometry.js';
import { ATTIC_LEAN, atticRing } from '../../src/layers/surveyedBuilding.js';

const OUT = new URL('../../src/core/landmarks/', import.meta.url).pathname;
const ENDPOINT = 'https://overpass-api.de/api/interpreter';
const run = promisify(execFile);
/** Écart toléré entre le point de la liste et l'emprise, et portée des parties autour de lui. */
const SEARCH_M = 70;
const PART_SEARCH_M = 170;
/** Part de l'emprise que les volumes relevés doivent couvrir pour la remplacer. */
const MIN_COVERAGE = 0.7;
/** En deçà, même complétés, les volumes ne disent pas l'édifice. */
const PARTIAL_COVERAGE = 0.35;
const LEVEL_M = 3.3;
const VAST_M2 = 2000;
const VAST_MIN_HEIGHT_M = 15;
/** Un comble déclaré ne coiffe ni tourelle ni pavillon d'angle. */
const ATTIC_MIN_M2 = 120;
/** Simplifications essayées pour qu'un comble se rentre sans se croiser. */
const ATTIC_TOLERANCES_M = [0.7, 1.5, 2.5, 4, 6];
/** Écart au contour sous lequel un décrochement de palais est un pilastre. */
const PILASTER_M = 1.1;
/** Un palais dont les ailes sont plus petites garde son contour relevé. */
const SMOOTHED_MIN_M2 = 120;

const [cache, ...only] = process.argv.slice(2);
if (!cache) throw new Error('usage : extract.mjs <dossier-cache> [ville…]');
mkdirSync(cache, { recursive: true });
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Une requête par ville : les emprises proches de chaque point, et les parties de volume à leur portée. */
async function fetchCity(city, sites) {
  const file = `${cache}/${city}.json`;
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  const near = (filter, m) => sites.map(([, , lat, lng]) => `${filter}(around:${m},${lat},${lng});`).join('');
  const query = `[out:json][timeout:60];(${near('way["building"]', SEARCH_M)}${near('relation["building"]', SEARCH_M)}${near('way["building:part"]', PART_SEARCH_M)}${near('relation["building:part"]', PART_SEARCH_M)});out body geom;`;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const { stdout } = await run('curl', ['-sS', '--max-time', '75', '-A', 'osm-extract/1.0', '--data-urlencode', `data=${query}`, ENDPOINT], { encoding: 'utf8', maxBuffer: 1 << 28 });
      const data = JSON.parse(stdout);
      if (!data.remark) {
        writeFileSync(file, stdout);
        await sleep(1500);
        return data;
      }
    } catch { /* serveur chargé : on repasse plus tard */ }
    await sleep(5000 * 2 ** attempt);
  }
  console.log(`  ${city} : pas de réponse, à relancer`);
  return null;
}

/** Recoud les tronçons d'une relation en anneaux fermés. */
function stitch(ways) {
  const rest = ways.map((w) => w.geometry.slice());
  const same = (a, b) => a.lat === b.lat && a.lon === b.lon;
  const rings = [];
  while (rest.length) {
    const ring = rest.pop();
    let grown = true;
    while (grown && !same(ring[0], ring.at(-1))) {
      grown = false;
      for (const [i, w] of rest.entries()) {
        const end = ring.at(-1);
        if (same(w[0], end)) ring.push(...w.slice(1));
        else if (same(w.at(-1), end)) ring.push(...w.reverse().slice(1));
        else continue;
        rest.splice(i, 1);
        grown = true;
        break;
      }
    }
    if (same(ring[0], ring.at(-1)) && ring.length > 3) rings.push(ring.slice(0, -1));
  }
  return rings;
}

const signed = (ring) => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p.x * q.z - q.x * p.z; }, 0) / 2;

/** Relie chaque cour au contour par l'arête la plus courte : un seul anneau, creusé. */
function keyhole(outer, holes) {
  let ring = signed(outer) < 0 ? outer.slice().reverse() : outer;
  for (const hole of holes) {
    const inner = signed(hole) > 0 ? hole.slice().reverse() : hole;
    let best = null;
    for (let i = 0; i < ring.length; i++) for (let j = 0; j < inner.length; j++) {
      const d = Math.hypot(ring[i].x - inner[j].x, ring[i].z - inner[j].z);
      if (!best || d < best.d) best = { d, i, j };
    }
    const loop = [...inner.slice(best.j), ...inner.slice(0, best.j), inner[best.j]];
    ring = [...ring.slice(0, best.i + 1), ...loop, ...ring.slice(best.i)];
  }
  return ring;
}

/** Ôte les sommets doubles et ceux qui ne tournent pas. */
function tidy(ring) {
  let kept = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot(p.x - q.x, p.z - q.z) > 0.12; });
  kept = kept.filter((p, i) => {
    const a = kept[(i + kept.length - 1) % kept.length], b = kept[(i + 1) % kept.length];
    const cross = (p.x - a.x) * (b.z - a.z) - (p.z - a.z) * (b.x - a.x);
    return Math.abs(cross) / (Math.hypot(b.x - a.x, b.z - a.z) || 1e-6) > 0.06;
  });
  return kept;
}

/** Douglas-Peucker sur un anneau : les redents de pilastres s'effacent, l'erreur reste bornée. */
function smooth(ring, tolerance = PILASTER_M) {
  const thin = (points) => {
    const a = points[0], b = points.at(-1);
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1e-6;
    let far = 0, index = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const d = Math.abs((points[i].x - a.x) * (b.z - a.z) - (points[i].z - a.z) * (b.x - a.x)) / length;
      if (d > far) { far = d; index = i; }
    }
    return far <= tolerance ? [a, b] : [...thin(points.slice(0, index + 1)).slice(0, -1), ...thin(points.slice(index))];
  };
  // Deux ancres sûres : le point le plus loin du centre, et le plus loin de celui-ci.
  const farthest = (c) => ring.reduce((best, p, i) => (Math.hypot(p.x - c.x, p.z - c.z) > Math.hypot(ring[best].x - c.x, ring[best].z - c.z) ? i : best), 0);
  const centre = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, z: s.z + p.z / ring.length }), { x: 0, z: 0 });
  const start = farthest(centre);
  const turned = [...ring.slice(start), ...ring.slice(0, start)];
  const split = turned.indexOf(ring[farthest(turned[0])]);
  const out = [...thin(turned.slice(0, split + 1)).slice(0, -1), ...thin([...turned.slice(split), turned[0]]).slice(0, -1)];
  return out.length >= 4 ? out : ring;
}

const metres = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const NAMED = { white: '#f2f0ea', black: '#26262a', grey: '#8a8c8e', gray: '#8a8c8e', lightgrey: '#c4c5c4', lightgray: '#c4c5c4', darkgrey: '#5c5f63', darkgray: '#5c5f63', dimgray: '#5c5f63', dimgrey: '#5c5f63', red: '#a8483a', brown: '#7d5a44', beige: '#e3d9bf', yellow: '#dcc27a', green: '#6f9483', darkgreen: '#4c6f5f', gold: '#c9a23c', goldenrod: '#c9a23c', orange: '#c9824e', tan: '#cbb28c', cream: '#ece1c4', ivory: '#efe9d6', silver: '#b9bdc0', blue: '#5f7f9c', pink: '#d8aea2', maroon: '#6e3a34', sandybrown: '#d3a878', wheat: '#e2cfa6', linen: '#ece3d5', gainsboro: '#d6d7d6', darkslategray: '#3f4c4d', darkslategrey: '#3f4c4d', slategray: '#6b747d', slategrey: '#6b747d', khaki: '#d3c592', burlywood: '#d2b689', antiquewhite: '#ebe0cd', firebrick: '#94392f', seagreen: '#5b8a72', darkseagreen: '#8aa890', cadetblue: '#6f9a9b', sienna: '#8f5a3d', bisque: '#ecd8bd', peru: '#b98552', whitesmoke: '#eeeeec' };
const COPPER = '#7fa899', SLATE = '#59606a', LEAD = '#8d949a';
const ROOF_MATERIALS = { copper: COPPER, roof_tiles: '#a65f45', tile: '#a65f45', tiles: '#a65f45', slate: SLATE, lead: LEAD, metal: LEAD, zinc: '#9aa3a8', gold: '#c9a23c', glass: '#8fa9b5', stone: '#c3baa7', concrete: '#b5b3ad', tar_paper: '#6d6d6d' };
const WALL_MATERIALS = { brick: '#a8644c', sandstone: '#cdb38a', limestone: '#ddd2ba', marble: '#e8e4da', glass: '#8fa9b5', granite: '#a6a39d', copper: COPPER, metal: LEAD, wood: '#8a6a4c' };
function colour(value, materials, material) {
  const v = String(value ?? '').toLowerCase().trim().replace(/[ _]/g, '');
  const hex = /^#[0-9a-f]{6}$/.test(v) ? v : /^#[0-9a-f]{3}$/.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : NAMED[v];
  return hex ?? materials[String(material ?? '').toLowerCase()] ?? null;
}

const SHAPES = {
  flat: 'flat', gabled: 'gable', 'half-hipped': 'hip', hipped: 'hip', pyramidal: 'pyramid', cone: 'pyramid', conical: 'pyramid', spherical: 'dome', dome: 'dome', onion: 'onion',
  skillion: 'skillion', round: 'round', gambrel: 'gambrel', mansard: 'mansard', cross_gabled: 'cross', crosspitched: 'cross', 'cross-gabled': 'cross', saltbox: 'gable', side_hipped: 'hip',
  'side_half-hipped': 'hip', 'double_saltbox': 'gable', 'quadruple_saltbox': 'hip', 'hipped-and-gabled': 'hip', helm: 'pyramid', 'bellcast_gable': 'gable',
};
const COMPASS = Object.fromEntries('N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ').map((k, i) => [k, i * 22.5]));

function rings(element, frame) {
  const local = (g) => g.map((p) => frame.toLocal(p.lon, p.lat));
  if (element.type === 'way') return element.geometry?.length > 3 ? [{ outer: local(element.geometry.slice(0, -1)), holes: [] }] : [];
  const ways = (role) => stitch((element.members ?? []).filter((m) => m.type === 'way' && m.geometry && (role === 'inner' ? m.role === 'inner' : m.role !== 'inner' && m.role !== 'part'))).map(local);
  const holes = ways('inner');
  return ways('outer').map((outer) => ({ outer, holes: holes.filter((h) => pointInRing(outer, h[0].x, h[0].z) || pointInRing(outer, h[1].x, h[1].z)) }));
}

function volume(tags, ring, outline) {
  const levels = metres(tags['building:levels']);
  const roofShape = SHAPES[tags['roof:shape']] ?? (tags['roof:shape'] ? 'flat' : null);
  const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z);
  const span = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  let roofH = metres(tags['roof:height']) ?? (metres(tags['roof:levels']) ? metres(tags['roof:levels']) * 3 : null);
  let height = metres(tags.height) ?? (levels ? levels * LEVEL_M + (roofShape && roofShape !== 'flat' ? roofH ?? 0 : 0) : null);
  if (height === null) return null;
  const min = metres(tags.min_height) ?? (metres(tags['building:min_level']) ?? 0) * LEVEL_M;
  if (height <= min + 0.05) return null;
  if (roofShape && roofShape !== 'flat' && roofH === null) {
    roofH = roofShape === 'dome' || roofShape === 'onion' ? span * (roofShape === 'dome' ? 0.5 : 0.9) : roofShape === 'pyramid' ? span * 0.8 : span * 0.4;
  }
  roofH = !roofShape || roofShape === 'flat' ? 0 : Math.min(roofH, height - min);
  const direction = COMPASS[tags['roof:direction']] ?? metres(tags['roof:direction']);
  const d = (v) => Math.round(v * 10);
  return {
    ring: ring.flatMap((p) => [d(p.x), d(p.z)]),
    h: d(height), ...(min > 0 ? { min: d(min) } : {}),
    ...(roofH > 0 ? { roof: roofShape, rh: d(roofH) } : {}),
    ...(roofH > 0 && direction !== null && direction !== undefined ? { dir: Math.round(direction) } : {}),
    ...(tags['roof:orientation'] === 'across' && roofH > 0 ? { across: true } : {}),
    wall: colour(tags['building:colour'] ?? tags.colour, WALL_MATERIALS, tags['building:material']) ?? colour(outline['building:colour'], WALL_MATERIALS, outline['building:material']),
    cover: colour(tags['roof:colour'], ROOF_MATERIALS, tags['roof:material']) ?? colour(outline['roof:colour'], ROOF_MATERIALS, outline['roof:material']),
  };
}

const NATURE = {
  church: (t) => t.amenity === 'place_of_worship' || /church|cathedral|basilica|chapel|minster/.test(t.building),
  castle: (t) => Boolean(t.historic) || /castle|palace/.test(t.building),
  civic: (t) => Boolean(t.tourism || t.historic || /townhall|theatre|courthouse|arts_centre/.test(t.amenity)),
  monument: (t) => Boolean(t.historic || t.tourism),
};

function ringDistance(ring) {
  return Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, -(a.x * dx + a.z * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(a.x + t * dx, a.z + t * dz);
  }));
}

const boxOf = (v) => {
  const ring = ringOf(v), xs = ring.map((p) => p.x), zs = ring.map((p) => p.z);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), Math.sqrt(ringArea(ring))];
};

/** Deux volumes de mêmes cotes, d'emprises confondues à quelques décimètres près. */
function sameVolume(a, b) {
  if (Math.abs(a.h - b.h) > 5 || Math.abs((a.min ?? 0) - (b.min ?? 0)) > 5) return false;
  const other = boxOf(b);
  return boxOf(a).every((v, i) => Math.abs(v - other[i]) < 0.25);
}

function survey(data, frame, kind, taken, { osm = null, bodyM = null, attic = null, dome = null, spire = null, wall = null } = {}) {
  const outlines = [], parts = [];
  for (const e of data.elements) {
    const t = e.tags ?? {};
    for (const { outer, holes } of rings(e, frame)) {
      const area = ringArea(outer) - holes.reduce((s, h) => s + ringArea(h), 0);
      const item = { tags: t, outer, holes, area, key: `${e.type}/${e.id}` };
      const part = t['building:part'] && t['building:part'] !== 'no';
      if (part) parts.push(item);
      if (((t.building && t.building !== 'no' && !part) || item.key === osm) && !taken.has(item.key)) outlines.push(item);
    }
  }
  // Le plus notable d'abord (fiche Wikidata, nature déclarée), puis le plus grand, puis le plus proche.
  // Un identifiant OSM déclaré tranche : une tour perdrait contre le grand voisin qu'elle touche.
  const score = ({ tags, outer, area, key }) => {
    if (osm) return key === osm ? area : 0;
    const distance = pointInRing(outer, 0, 0) ? 0 : ringDistance(outer);
    if (distance > SEARCH_M) return 0;
    return Math.sqrt(area) * (tags.wikidata ? 3 : 1) * (NATURE[kind]?.(tags) ? 3 : 1) / (1 + distance / 12);
  };
  const outline = outlines.map((o) => ({ ...o, score: score(o) })).sort((a, b) => b.score - a.score)[0];
  if (!outline?.score) return { why: 'aucune emprise' };
  const held = (p) => pointInRing(outline.outer, p.x, p.z);
  const own = parts.filter((p) => {
    const c = p.outer.reduce((s, q) => ({ x: s.x + q.x / p.outer.length, z: s.z + q.z / p.outer.length }), { x: 0, z: 0 });
    return p.outer.filter(held).length >= p.outer.length / 2 || held(c);
  });
  const name = outline.tags.name ?? null;
  const sources = new Map();
  const build = (p) => {
    const plain = kind === 'civic' && p.area > SMOOTHED_MIN_M2 ? smooth : (r) => r;
    const ring = tidy(keyhole(plain(p.outer), p.holes.filter((h) => ringArea(h) > 4).map(plain)));
    if (ring.length < 3) return null;
    const v = volume(p.tags, ring, outline.tags);
    if (v) sources.set(v, p);
    return v;
  };
  // La même partie, tracée deux fois dans OSM, ne se bâtit qu'une.
  const seen = [];
  const volumes = own.map(build).filter((v) => {
    if (!v || seen.some((o) => sameVolume(o, v))) return false;
    seen.push(v);
    return true;
  });
  const total = own.length;
  // Couverture au sol, échantillonnée sur l'emprise.
  const xs = outline.outer.map((p) => p.x), zs = outline.outer.map((p) => p.z);
  let hit = 0, all = 0;
  const solids = own.filter((p) => volume(p.tags, p.outer, outline.tags));
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
    const x = Math.min(...xs) + (i + 0.5) / 40 * (Math.max(...xs) - Math.min(...xs));
    const z = Math.min(...zs) + (j + 0.5) / 40 * (Math.max(...zs) - Math.min(...zs));
    if (!pointInRing(outline.outer, x, z) || outline.holes.some((h) => pointInRing(h, x, z))) continue;
    all++;
    if (solids.some((p) => pointInRing(p.outer, x, z) && !p.holes.some((h) => pointInRing(h, x, z)))) hit++;
  }
  const coverage = all ? hit / all : 0;
  const top = Math.max(0, ...volumes.map((v) => v.h));
  let kept = volumes;
  if (coverage < MIN_COVERAGE) {
    // Le corps n'est pas relevé en parties : l'emprise le porte si elle a sa propre cote, plus basse que les tours.
    // À moitié relevé, son reste monte à l'égout le plus bas des volumes posés au sol.
    let body = build(bodyM ? { ...outline, tags: { ...outline.tags, height: bodyM, 'roof:shape': 'flat' } } : outline);
    const grounded = volumes.filter((v) => !v.min).map((v) => v.h - (v.rh ?? 0)).filter((h) => h > 40);
    if (!bodyM && coverage >= PARTIAL_COVERAGE && grounded.length > 2) {
      const ring = tidy(keyhole(outline.outer, outline.holes.filter((h) => ringArea(h) > 4)));
      body = volume({ height: Math.min(...grounded) / 10 }, ring, outline.tags);
    }
    if (!body || (!bodyM && ((volumes.length && body.h >= top) || (!body.roof && !volumes.length)))) return { name, why: `couverture ${(coverage * 100).toFixed(0)} %, ${total} parties` };
    kept = [body, ...volumes];
  }
  if (!kept.length) return { name, why: 'sans volume' };
  if (kept.every((v) => v.min)) {
    // Seul le couronnement est relevé : l'emprise porte le fût.
    kept = [volume({ height: Math.min(...kept.map((v) => v.min)) / 10 }, tidy(outline.outer), outline.tags), ...kept];
  }
  if (attic) {
    // `h` relevé d'un corps plat : son égout. Le comble déclaré se pose dessus.
    const bare = kept.filter((v) => !v.roof && !(v.min > 60) && v.h >= 80 && v.h <= 320 && ringArea(ringOf(v)) >= ATTIC_MIN_M2);
    kept = [...kept, ...bare.map((v) => atticOver(v, sources.get(v), attic)).filter(Boolean)];
  }
  if (dome) {
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ring = Array.from({ length: 12 }, (_, i) => [cx + Math.cos(i * Math.PI / 6) * dome.radiusM, cz + Math.sin(i * Math.PI / 6) * dome.radiusM]).flat();
    kept = [...kept, { ring: ring.map((v) => Math.round(v * 10)), h: dome.topM * 10, roof: 'dome', rh: dome.riseM * 10, wall: null, cover: dome.cover }];
  }
  if (spire) {
    const tip = volume({ height: spire.topM, min_height: top / 10, 'roof:shape': 'pyramidal', 'roof:height': spire.topM - top / 10 }, tidy(outline.outer), {});
    kept = [...kept, { ...tip, cover: spire.cover }];
  }
  if (wall) kept = kept.map((v) => ({ ...v, wall: v.wall ?? wall }));
  // Un palais plus bas qu'une maison : ses étages nobles ont été comptés comme des étages courants.
  const height = Math.max(...kept.map((v) => v.h)) / 10;
  if (outline.area > VAST_M2 && height < VAST_MIN_HEIGHT_M) return { name, why: `${height} m de haut pour ${Math.round(outline.area)} m²` };
  const d = (p) => [Math.round(p.x * 10), Math.round(p.z * 10)];
  return { name, coverage, outline: tidy(outline.outer).flatMap(d), parts: kept, area: outline.area, key: outline.key };
}

const ringOf = ({ ring }) => ring.reduce((out, v, i) => { if (i % 2) out.at(-1).z = v / 10; else out.push({ x: v / 10 }); return out; }, []);

/** Fond en un sommet les pans plus courts que `least`, le plus court d'abord. */
function blunt(ring, least) {
  const out = ring.slice();
  while (out.length > 4) {
    const lengths = out.map((p, i) => { const q = out[(i + 1) % out.length]; return Math.hypot(p.x - q.x, p.z - q.z); });
    const shortest = Math.min(...lengths);
    if (shortest >= least) break;
    const i = lengths.indexOf(shortest), j = (i + 1) % out.length;
    out[i] = { x: (out[i].x + out[j].x) / 2, z: (out[i].z + out[j].z) / 2 };
    out.splice(j, 1);
  }
  return out;
}

/** Le comble déclaré d'un corps : son contour, simplifié jusqu'à se rentrer proprement. */
function atticOver(v, { outer, holes }, { riseM, cover }) {
  for (const share of [1, 0.6]) for (const tolerance of ATTIC_TOLERANCES_M) {
    const thin = (r) => blunt(smooth(r, tolerance), tolerance * 2);
    const ring = tidy(keyhole(thin(outer), holes.filter((h) => ringArea(h) > 25).map(thin))).flatMap((p) => [Math.round(p.x * 10), Math.round(p.z * 10)]);
    if (ring.length < 8 || !atticRing(ringOf({ ring }), riseM * ATTIC_LEAN * share, [1])) continue;
    return { ring, h: v.h + riseM * 10, min: v.h, roof: 'attic', rh: riseM * 10, wall: v.wall, cover };
  }
  return null;
}

const report = [];
const wanted = Object.entries(CITIES).filter(([city]) => !only.length || only.includes(city));
// Une requête à la fois : le serveur est public.
for (const [city, sites] of wanted) await fetchCity(city, sites);

for (const [city, sites] of wanted) {
  if (!existsSync(`${cache}/${city}.json`)) continue;
  const data = JSON.parse(readFileSync(`${cache}/${city}.json`, 'utf8'));
  const kept = [];
  // Une emprise ne porte qu'un édifice : le campanile ne rebâtit pas la cathédrale voisine.
  const taken = new Set();
  for (const [id, kind, lat, lng, told = {}] of sites) {
    const s = survey(data, createLocalFrame(lng, lat, 14), kind, taken, told);
    if (!s.parts) { report.push(`- ${city}/${id} « ${s.name ?? ''} » écarté : ${s.why}`); continue; }
    taken.add(s.key);
    const roofs = s.parts.filter((p) => p.roof).length;
    report.push(`+ ${city}/${id} « ${s.name ?? ''} » ${s.parts.length} volumes, ${roofs} toits, h ${Math.max(...s.parts.map((p) => p.h)) / 10} m, ${Math.round(s.area)} m²`);
    const reach = Math.max(...s.outline.map(Math.abs)) / 10;
    kept.push({ id: `${city}-${id}`, name: s.name, kind, ...(told.bays ? { bays: told.bays } : {}), lng, lat, reachM: Math.ceil(reach * 1.42), outline: s.outline, parts: s.parts });
  }
  if (!kept.length) continue;
  const line = (p) => `    ${JSON.stringify(Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null)))},`;
  const body = kept.map(({ parts, ...head }) => `  { ${Object.entries(head).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ')}, parts: [\n${parts.map(line).join('\n')}\n  ] },`).join('\n');
  writeFileSync(`${OUT}${city}.js`, `// Relevé par scripts/landmarks/extract.mjs, à ne pas retoucher à la main. © les contributeurs d'OpenStreetMap, ODbL.\nexport default [\n${body}\n];\n`);
}

// L'index : où est chaque ville relevée, et comment la charger.
const entries = [];
for (const city of Object.keys(CITIES)) {
  if (!readdirSync(OUT).includes(`${city}.js`)) continue;
  const { default: list } = await import(`${OUT}${city}.js`);
  const lng = list.reduce((s, l) => s + l.lng, 0) / list.length;
  const lat = list.reduce((s, l) => s + l.lat, 0) / list.length;
  const frame = createLocalFrame(lng, lat, 14);
  const radius = Math.max(...list.map((l) => { const p = frame.toLocal(l.lng, l.lat); return Math.hypot(p.x, p.z) + l.reachM; }));
  entries.push(`  { city: '${city}', lng: ${lng.toFixed(4)}, lat: ${lat.toFixed(4)}, radiusM: ${Math.ceil(radius)}, load: () => import('./${city}.js') },`);
}
writeFileSync(`${OUT}index.js`, `// Écrit par scripts/landmarks/extract.mjs : les villes dont les grands édifices sont relevés.\nexport const LANDMARK_CITIES = [\n${entries.join('\n')}\n];\n`);
console.log(report.join('\n'));
