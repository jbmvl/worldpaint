/*
 * demo/mapBackdrop.js — le fond de la carte : pâle et presque sans couleur,
 * dessiné ici à partir des tuiles vectorielles que le moteur lit déjà. Pas de
 * fournisseur d'images, pas de clé.
 *
 * Autour de la caméra les tuiles viennent de la mémoire du moteur ; ailleurs,
 * et seulement carte agrandie, elles se chargent. Le dessin se fait par petites
 * tranches, pour ne pas faire hoqueter la promenade.
 */

import { VectorTileSource } from '../src/index.js';

const DATA_ZOOM = 14;
const MAX_RASTER_ZOOM = 18;
/** Côté d'une tuile dessinée, en pixels CSS au zoom entier. */
const TILE_CSS = 512;
const CACHE_OPEN = 24;
const CACHE_SMALL = 4;
const DATA_CACHE = 6;
const SLICE_MS = { small: 3, open: 10 };
const FEATURES_PER_STEP = 60;

const PAPER = '#eceee9';
const GREEN = '#e1e6dc';
const WATER = '#cdd7da';
const BUILDING = '#dcdfd8';
const ROAD = '#ffffff';
const RAIL = '#cfd3cd';
const BORDER = '#b4bab3';
const INK = '#5d6964';
const HALO = 'rgba(244, 246, 242, 0.9)';

const ROAD_WIDTH = {
  motorway: 5, trunk: 4.5, primary: 4, secondary: 3.5, tertiary: 3, minor: 2.2, service: 1.2, track: 1, path: 0.8,
};
const PLACE_RANK = {
  continent: 0, country: 1, state: 3, city: 2, town: 4, village: 5, suburb: 6, quarter: 7, hamlet: 7, neighbourhood: 8,
};
const PLACE_SIZE = { country: 14, city: 15, town: 13 };

const nameOf = (tags) => tags['name:fr'] || tags['name:latin'] || tags.name;

/**
 * @param {Object} options
 * @param {() => {tiles: string[], maxZoom: number}|null} options.getVector
 * @param {() => Object|null} options.getWorld
 * @param {() => void} options.onReady une tuile de plus est prête
 */
export function createMapBackdrop({ getVector, getWorld, onReady }) {
  /** @type {Map<string, {canvas: HTMLCanvasElement, labels: Array}>} */
  const rasters = new Map();
  const jobs = new Map();
  const sources = new Map();
  const asked = new Set();
  let opened = false;
  let pumping = false;

  function dataTile(z, x, y) {
    const nearby = getWorld()?.composer?.vectorTiles;
    if (nearby?.zoom === z) {
      const [entry] = nearby.entriesOf([{ x, y }]);
      if (entry) return entry;
    }
    const vector = getVector();
    if (!opened || !vector) return null;
    let source = sources.get(z);
    if (!source) {
      source = new VectorTileSource({ tiles: vector.tiles, zoom: z, maxTiles: DATA_CACHE, fetchTile: vector.fetchTile });
      sources.set(z, source);
    }
    const [entry] = source.entriesOf([{ x, y }]);
    if (entry) return entry;
    const key = `${z}/${x}/${y}`;
    if (!asked.has(key)) {
      // Une tuile en échec n'est redemandée qu'à la prochaine ouverture.
      asked.add(key);
      source.load(x, y).then((got) => {
        if (!got) return;
        asked.delete(key);
        onReady();
      });
    }
    return null;
  }

  function request(z, x, y) {
    const key = `${z}/${x}/${y}`;
    const ready = rasters.get(key);
    if (ready) {
      rasters.delete(key);
      rasters.set(key, ready);
      return;
    }
    if (jobs.has(key)) return;
    const up = Math.max(0, z - Math.min(DATA_ZOOM, getVector()?.maxZoom ?? DATA_ZOOM));
    const entry = dataTile(z - up, x >> up, y >> up);
    if (!entry) return;
    jobs.set(key, paint(entry, z, x, y, up));
    if (!pumping) {
      pumping = true;
      requestAnimationFrame(pump);
    }
  }

  function pump() {
    const end = performance.now() + (opened ? SLICE_MS.open : SLICE_MS.small);
    let finished = false;
    for (const [key, job] of jobs) {
      let step;
      do step = job.next(); while (!step.done && performance.now() < end);
      if (!step.done) break;
      jobs.delete(key);
      rasters.set(key, step.value);
      finished = true;
      if (performance.now() >= end) break;
    }
    pumping = jobs.size > 0;
    if (pumping) requestAnimationFrame(pump);
    if (finished) onReady();
  }

  function* paint(entry, z, x, y, up) {
    const canvas = document.createElement('canvas');
    const px = Math.round(TILE_CSS * Math.min(devicePixelRatio, 1.5));
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    const { layers } = entry.tile;
    const unit = px / TILE_CSS;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, px, px);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    function* trace(name, keep, stroke) {
      const layer = layers[name];
      if (!layer) return;
      const scale = (px * 2 ** up) / layer.extent;
      const ox = (x & (2 ** up - 1)) * px;
      const oy = (y & (2 ** up - 1)) * px;
      ctx.beginPath();
      for (let i = 0; i < layer.length; i++) {
        if (i % FEATURES_PER_STEP === FEATURES_PER_STEP - 1) yield;
        const feature = layer.feature(i);
        if (!keep(feature.properties) || feature.type === 1) continue;
        for (const ring of feature.loadGeometry()) {
          ring.forEach((p, k) => {
            if (k) ctx.lineTo(p.x * scale - ox, p.y * scale - oy);
            else ctx.moveTo(p.x * scale - ox, p.y * scale - oy);
          });
        }
      }
      if (stroke) {
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width * unit;
        ctx.setLineDash((stroke.dash || []).map((d) => d * unit));
        ctx.stroke();
      }
    }
    function* fill(name, color, keep = () => true) {
      yield* trace(name, keep, null);
      ctx.fillStyle = color;
      ctx.fill();
    }

    yield* fill('landcover', GREEN, (t) => t.class === 'wood' || t.class === 'grass');
    yield* fill('water', WATER);
    yield* trace('waterway', (t) => t.brunnel !== 'tunnel', { color: WATER, width: 1.5 });
    if (z >= 13) yield* fill('building', BUILDING);

    const grow = z < 8 ? 0.3 : z < 12 ? 0.5 : 2 ** Math.max(0, (z - 14) * 0.75);
    if (z >= 11) yield* trace('transportation', (t) => t.class === 'rail', { color: RAIL, width: 1.5 });
    const classes = Object.keys(ROAD_WIDTH).reverse();
    for (const name of classes) {
      if (z < 13 && ROAD_WIDTH[name] < 2) continue;
      yield* trace('transportation', (t) => t.class === name, { color: ROAD, width: ROAD_WIDTH[name] * grow });
    }
    yield* trace('boundary', (t) => t.admin_level <= 4 && !t.maritime, { color: BORDER, width: 1, dash: [4, 3] });
    return { canvas, labels: labelsOf(entry) };
  }

  function draw(ctx, { center, zoom, width, height }) {
    const z = Math.min(MAX_RASTER_ZOOM, Math.max(opened ? 0 : DATA_ZOOM, Math.round(zoom - 1)));
    const n = 2 ** z;
    const size = (256 * 2 ** zoom) / n;
    const left = center.x * n - width / 2 / size;
    const top = center.y * n - height / 2 / size;
    const wanted = new Set();
    const labels = new Set();
    for (let ty = Math.max(0, Math.floor(top)); ty < Math.min(n, top + height / size); ty++) {
      for (let tx = Math.floor(left); tx < left + width / size; tx++) {
        const x = ((tx % n) + n) % n;
        wanted.add(`${z}/${x}/${ty}`);
        request(z, x, ty);
        // En attendant la tuile, le morceau correspondant d'un niveau déjà prêt.
        for (let up = 0; up <= z; up++) {
          const raster = rasters.get(`${z - up}/${x >> up}/${ty >> up}`);
          if (!raster) continue;
          const part = raster.canvas.width / 2 ** up;
          const mask = 2 ** up - 1;
          ctx.drawImage(raster.canvas, (x & mask) * part, (ty & mask) * part, part, part,
            (tx - left) * size, (ty - top) * size, size + 0.5, size + 0.5);
          labels.add(raster.labels);
          break;
        }
      }
    }
    for (const key of jobs.keys()) if (!wanted.has(key)) jobs.delete(key);
    // Jamais moins que ce qui est à l'écran : une tuile visible oubliée serait
    // redessinée sans fin.
    const keep = Math.max(opened ? CACHE_OPEN : CACHE_SMALL, wanted.size);
    for (const key of rasters.keys()) {
      if (rasters.size <= keep) break;
      if (!wanted.has(key)) rasters.delete(key);
    }
    return labels;
  }

  function setOpen(value) {
    opened = value;
    if (opened) return;
    jobs.clear();
    for (const source of sources.values()) source.dispose();
    sources.clear();
    asked.clear();
  }

  return { draw, setOpen };
}

const labelCache = new WeakMap();

/** Noms de lieux et de rues d'une tuile de données, en Mercator normalisé. */
function labelsOf(entry) {
  let labels = labelCache.get(entry);
  if (labels) return labels;
  labels = [];
  const n = 2 ** entry.z;
  const each = (name, read) => {
    const layer = entry.tile.layers[name];
    for (let i = 0; i < (layer?.length || 0); i++) {
      const feature = layer.feature(i);
      const text = nameOf(feature.properties);
      if (text) read(feature, text, (p) => ({ x: (entry.x + p.x / layer.extent) / n, y: (entry.y + p.y / layer.extent) / n }));
    }
  };
  each('place', (feature, text, at) => {
    const { class: kind, rank = 0 } = feature.properties;
    labels.push({ text, ...at(feature.loadGeometry()[0][0]), order: (PLACE_RANK[kind] ?? 9) * 100 + rank, size: PLACE_SIZE[kind] || 12 });
  });
  each('transportation_name', (feature, text, at) => {
    if (feature.type !== 2) return;
    // Le nom se pose sur le plus long segment droit de la rue.
    let best = null;
    for (const line of feature.loadGeometry()) {
      for (let i = 1; i < line.length; i++) {
        const length = Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
        if (!best || length > best.length) best = { a: line[i - 1], b: line[i], length };
      }
    }
    if (!best) return;
    const a = at(best.a);
    const b = at(best.b);
    let angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (Math.abs(angle) > Math.PI / 2) angle -= Math.sign(angle) * Math.PI;
    labels.push({
      text, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle, length: Math.hypot(b.x - a.x, b.y - a.y), order: 2000, size: 11,
    });
  });
  labelCache.set(entry, labels);
  return labels;
}

/** Écrit les noms qui tiennent sans se chevaucher, les plus grands lieux d'abord. */
export function drawLabels(ctx, sets, { width, height, scale, toScreen }) {
  const visible = [];
  for (const labels of sets) {
    for (const label of labels) {
      const [x, y] = toScreen(label.x, label.y);
      if (x > 0 && y > 0 && x < width && y < height) visible.push({ label, x, y });
    }
  }
  visible.sort((a, b) => a.label.order - b.label.order);

  const boxes = [];
  const streets = new Set();
  const family = getComputedStyle(document.body).fontFamily;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = HALO;
  ctx.fillStyle = INK;
  for (const { label, x, y } of visible) {
    const street = label.length !== undefined;
    if (street && streets.has(label.text)) continue;
    ctx.font = `${street ? 400 : 600} ${label.size}px ${family}`;
    const w = ctx.measureText(label.text).width;
    if (street && w > label.length * scale * 1.3) continue;
    const angle = label.angle || 0;
    const hw = (Math.abs(Math.cos(angle)) * w + Math.abs(Math.sin(angle)) * label.size) / 2 + 4;
    const hh = (Math.abs(Math.sin(angle)) * w + Math.abs(Math.cos(angle)) * label.size) / 2 + 4;
    if (boxes.some((b) => Math.abs(b.x - x) < b.hw + hw && Math.abs(b.y - y) < b.hh + hh)) continue;
    boxes.push({ x, y, hw, hh });
    if (street) streets.add(label.text);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.strokeText(label.text, 0, 0);
    ctx.fillText(label.text, 0, 0);
    ctx.restore();
  }
}
