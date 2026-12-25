/*
 * demo/map.js — la carte. Une seule, de deux tailles : dans le coin elle suit
 * la caméra, agrandie elle se glisse et se zoome du quartier au monde entier.
 *
 * Le fond (`mapBackdrop.js`) est volontairement pâle, muet dans le coin et
 * légendé en grand : il laisse au premier plan ce que le moteur a réellement
 * monté, ses routes, ses repères, ses bêtes, et le regard.
 *
 * Tout se calcule en Mercator normalisé (0..1 sur le monde), l'unité commune
 * aux tuiles et au repère local du moteur.
 */

import { createMapBackdrop, drawLabels } from './mapBackdrop.js';

const TILE_PX = 256;
const MAX_ZOOM = 19;
const MIN_ZOOM = 2;
const ROADS_MIN_ZOOM = 12;
const MARKERS_MIN_ZOOM = 14;
const SMALL_RANGE_M = 220;
const OPEN_RANGE_M = 900;
const MAX_CANVAS_PX = 1400 * 1400;
const FOV_RAD = Math.PI / 2.2;
const DRAG_PX = 6;

const BUILDING_EMOJI = {
  church: '⛪',
  mosque: '🕌',
  hospital: '🏥',
  bakery: '🥖',
  retail: '🏬',
  shop: '🏪',
};

const FURNITURE_EMOJI = {
  castle: '🏰',
  tower: '🗼',
  monument: '🗿',
  lighthouse: '🔦',
  windmill: '🌬️',
  watermill: '💧',
  waterTower: '🚰',
  windTurbine: '💨',
  radioMast: '📡',
  factoryChimney: '🏭',
  ferrisWheel: '🎡',
  stadium: '🏟️',
  silo: '🛢️',
  barn: '🚜',
  greenhouse: '🌱',
  fountain: '⛲',
  lavoir: '🧺',
  cemeteryGate: '🪦',
  busShelter: '🚏',
};

const FAUNA_EMOJI = {
  cow: '🐄',
  sheep: '🐑',
  goat: '🐐',
  horse: '🐎',
  donkey: '🫏',
  chicken: '🐔',
  deer: '🦌',
  doe: '🦌',
  reindeer: '🦌',
  boar: '🐗',
  fox: '🦊',
  wolf: '🐺',
  bear: '🐻',
};
/** Une espèce sans émoji doit se voir sur la carte, pas en disparaître. */
const FAUNA_FALLBACK_EMOJI = '🐾';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (d) => d - Math.round(d);

function toMercator({ lng, lat }) {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: lng / 360 + 0.5, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}
function fromMercator(x, y) {
  return {
    lng: wrap(x - 0.5) * 360,
    lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
  };
}

/**
 * @param {Object} context
 * @param {() => Object|null} context.getWorld
 * @param {() => {tiles: string[], maxZoom: number}|null} context.getVector
 * @param {import('three').Camera} context.camera
 * @param {(at: {x: number, z: number, lng: number, lat: number}) => void} context.onPick
 */
export function createMap({ getWorld, getVector, camera, onPick }) {
  const root = document.getElementById('map');
  const canvas = document.getElementById('mapCanvas');
  const ctx = canvas.getContext('2d');
  const expand = document.getElementById('mapExpand');
  const closeBtn = document.getElementById('mapClose');

  const pointers = new Map();
  let opened = false;
  let following = true;
  let zoom = 0;
  let center = { x: 0.5, y: 0.5 };
  let width = 0;
  let height = 0;
  let queued = false;
  let moved = false;
  let downX = 0;
  let downY = 0;

  const backdrop = createMapBackdrop({ getVector, getWorld, onReady: () => schedule() });

  /** Le repère local autour de la caméra : position, et Mercator par mètre. */
  function localFrame() {
    const world = getWorld();
    if (!world?.frame) return null;
    const { x, z } = camera.position;
    const at = toMercator(world.frame.toLngLat(x, z));
    return {
      x, z, at,
      kx: (toMercator(world.frame.toLngLat(x + 100, z)).x - at.x) / 100,
      kz: (toMercator(world.frame.toLngLat(x, z + 100)).y - at.y) / 100,
    };
  }

  const zoomForRange = (local, rangeM) =>
    Math.log2(Math.min(width, height) / 2 / (rangeM * local.kx * TILE_PX));
  const worldPx = () => TILE_PX * 2 ** zoom;

  function measure() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_CANVAS_PX / Math.max(1, width * height)));
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      draw();
    });
  }

  function drawMarkers(world, toPx, size) {
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000';

    // Un émoji par case d'écran, le premier arrivé gagne : bâtiments, puis
    // mobilier, puis bêtes, qui se comptent par centaines et rafleraient tout.
    const taken = new Set();
    const cell = size * 1.1;
    const place = (x, z, emoji) => {
      const [px, py] = toPx(x, z);
      if (px < 0 || py < 0 || px > width || py > height) return;
      const key = `${Math.round(px / cell)},${Math.round(py / cell)}`;
      if (taken.has(key)) return;
      taken.add(key);
      ctx.fillText(emoji, px, py);
    };
    const placeInstances = (meshes, emojiOf) => {
      for (const [kind, mesh] of meshes || []) {
        const emoji = emojiOf(kind);
        if (!emoji || !mesh?.count) continue;
        const m = mesh.instanceMatrix.array;
        for (let i = 0; i < mesh.count; i++) place(m[i * 16 + 12], m[i * 16 + 14], emoji);
      }
    };

    for (const b of world.composer?.buildings?.personalities || []) {
      if (BUILDING_EMOJI[b.kind]) place(b.x, b.z, BUILDING_EMOJI[b.kind]);
    }
    placeInstances(world.composer?.furniture?.instanced, (kind) => FURNITURE_EMOJI[kind]);
    placeInstances(world.composer?.fauna?.meshes, (kind) => FAUNA_EMOJI[kind] || FAUNA_FALLBACK_EMOJI);
  }

  function draw() {
    const world = getWorld();
    const local = localFrame();
    measure();
    if (!local || !width) return;
    if (!opened) zoom = zoomForRange(local, SMALL_RANGE_M);
    if (!opened || following) center = { ...local.at };

    ctx.fillStyle = '#eef0ee';
    ctx.fillRect(0, 0, width, height);
    const labels = backdrop.draw(ctx, { center, zoom, width, height });

    const scale = worldPx();
    const camX = width / 2 + wrap(local.at.x - center.x) * scale;
    const camY = height / 2 + (local.at.y - center.y) * scale;
    const toPx = (x, z) => [
      camX + (x - local.x) * local.kx * scale,
      camY + (z - local.z) * local.kz * scale,
    ];

    if (zoom >= ROADS_MIN_ZOOM) {
      ctx.strokeStyle = 'rgba(40, 62, 56, 0.5)';
      ctx.lineWidth = opened ? 2 : 1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const { path } of world.composer?.roads?.roadSegments || []) {
        path?.forEach((p, i) => (i ? ctx.lineTo(...toPx(p.x, p.z)) : ctx.moveTo(...toPx(p.x, p.z))));
      }
      ctx.stroke();
    }
    if (opened) {
      drawLabels(ctx, labels, {
        width, height, scale,
        toScreen: (x, y) => [width / 2 + wrap(x - center.x) * scale, height / 2 + (y - center.y) * scale],
      });
    }
    if (zoom >= MARKERS_MIN_ZOOM) drawMarkers(world, toPx, opened ? 22 : width * 0.075);

    if (zoom >= ROADS_MIN_ZOOM) {
      const e = camera.matrixWorld.elements;
      const heading = Math.atan2(-e[10], -e[8]);
      ctx.beginPath();
      ctx.moveTo(camX, camY);
      ctx.arc(camX, camY, opened ? 90 : width * 0.34, heading - FOV_RAD / 2, heading + FOV_RAD / 2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(33, 103, 196, 0.25)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(camX, camY, opened ? 7 : 3, 0, Math.PI * 2);
    ctx.fillStyle = '#2167c4';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = opened ? 2 : 1;
    ctx.stroke();
  }

  function moveBy(dx, dy) {
    following = false;
    const y = center.y - dy / worldPx();
    center = { x: (((center.x - dx / worldPx()) % 1) + 1) % 1, y: clamp(y, 0, 1) };
  }

  /** Zoome en gardant fixe le point d'écran donné ; sans point, le centre. */
  function zoomBy(delta, px = width / 2, py = height / 2) {
    const before = worldPx();
    zoom = clamp(zoom + delta, MIN_ZOOM, MAX_ZOOM);
    const dx = px - width / 2;
    const dy = py - height / 2;
    const k = 1 - worldPx() / before;
    if (dx || dy) moveBy(dx * k, dy * k);
    schedule();
  }

  function recenter() {
    const local = localFrame();
    if (!local) return;
    following = true;
    zoom = zoomForRange(local, OPEN_RANGE_M);
    schedule();
  }

  function setOpen(value) {
    if (value && !getWorld()?.frame) return;
    opened = value;
    backdrop.setOpen(opened);
    root.classList.toggle('open', opened);
    pointers.clear();
    if (opened) {
      measure();
      recenter();
      closeBtn.focus();
    } else {
      expand.focus({ preventScroll: true });
    }
    draw();
  }
  const open = () => setOpen(true);
  const close = () => setOpen(false);

  function pick(clientX, clientY) {
    const local = localFrame();
    if (!local) return;
    const rect = canvas.getBoundingClientRect();
    const mx = center.x + (clientX - rect.left - width / 2) / worldPx();
    const my = center.y + (clientY - rect.top - height / 2) / worldPx();
    if (my <= 0 || my >= 1) return;
    close();
    onPick({
      x: local.x + wrap(mx - local.at.x) / local.kx,
      z: local.z + (my - local.at.y) / local.kz,
      ...fromMercator(mx, my),
    });
  }

  const grip = () => {
    const [a, b = a] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (!opened || pointers.size === 2) return;
    canvas.setPointerCapture(e.pointerId);
    if (!pointers.size) {
      moved = false;
      downX = e.clientX;
      downY = e.clientY;
    } else moved = true;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) <= DRAG_PX) return;
    moved = true;
    const before = grip();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = grip();
    moveBy(after.x - before.x, after.y - before.y);
    if (before.spread && after.spread) {
      const rect = canvas.getBoundingClientRect();
      zoomBy(Math.log2(after.spread / before.spread), after.x - rect.left, after.y - rect.top);
    }
    schedule();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (pointers.delete(e.pointerId) && !pointers.size && !moved) pick(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
  canvas.addEventListener('wheel', (e) => {
    if (!opened) return;
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const step = e.deltaMode ? e.deltaY * 16 : e.deltaY;
    zoomBy(clamp(-step * 0.005, -1, 1), e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  expand.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  document.getElementById('mapIn').addEventListener('click', () => zoomBy(1));
  document.getElementById('mapOut').addEventListener('click', () => zoomBy(-1));
  document.getElementById('mapHere').addEventListener('click', recenter);
  window.addEventListener('resize', () => { if (opened) schedule(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && opened) close(); });

  return { draw, open, close };
}
