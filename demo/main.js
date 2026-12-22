/*
 * demo/main.js — la démo autonome de WorldPaint. Application minimale, sans
 * framework, qui monte `createWorld` dans une scène three.js et pilote une
 * caméra volante à la main — c'est ce qu'une application consommatrice doit
 * écrire elle-même (voir le README, section « Usage »).
 *
 * Ici : la scène, la caméra, le montage du monde, le ciel, les étiquettes et
 * les cartes. Autour : `shell.js` (la coque de l'interface), `renderOptions.js`
 * (options de `createWorld`), `events.js` (feu d'artifice, spectateurs,
 * fontaines), `ride.js` (suivre la route), `around.js` (ce qu'il y a autour).
 *
 * L'onglet Ciel montre où passe la frontière moteur/application : c'est
 * la démo qui décide du temps qu'il fait (curseurs, pour comparer vite),
 * le moteur ne fait que l'appliquer et ne connaît aucun service.
 */

import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import {
  createWorld,
  collectSceneLabels,
  collectCropLabels,
  collectPlaceLabels,
  collectBuildingLabels,
  declutterLabels,
  labelForMeshName,
  sourceForMeshName,
  forestTypeAt,
  forestSpeciesAt,
  labelForPlant,
  labelForStand,
  labelForVegetation,
  CORRIDOR_MARGIN_M,
  collectRoadDebug,
  ROAD_DEBUG_RADIUS_M,
  DEFAULT_WEATHER,
  applyToneMapping,
  REGIONS,
  FAUNA_KINDS,
  LABEL_FAUNA,
  SHOWCASE_FIELDS,
  showcaseEntries,
  autumnTheme,
  winterTheme,
  seasonalTheme,
  DEFAULT_SKY_PALETTE,
} from '../src/index.js';
import { PerformanceProbe } from './performanceProbe.js';
import { createShell, keyboardTaken, refreshSliders } from './shell.js';
import { bindRenderOptions, toneMapping, worldOptions } from './renderOptions.js';
import { bindEvents } from './events.js';
import { createRide } from './ride.js';
import { createAround } from './around.js';
const performanceProbe = new PerformanceProbe();

// --- Réglages ---------------------------------------------------------------

// Au-dessus des toits, dans l'axe d'une rue : au sol, on ouvrirait souvent face à un mur.
const START = { lng: -0.1530, lat: 47.1318, height: 22, yawDeg: 250, pitchDeg: -6, label: 'Montreuil-Bellay' };
// `?vue=lng,lat,hauteur,lacet,tangage` : la page rechargée repart du même point
// et du même regard. La hauteur est comptée au-dessus du sol, inconnu avant montage.
const SAVED_VIEW = (() => {
  const parts = (new URLSearchParams(location.search).get('vue') ?? '').split(',').map(Number);
  if (parts.length !== 5 || !parts.every(Number.isFinite)) return null;
  const [lng, lat, height, yawDeg, pitchDeg] = parts;
  return { lng, lat, height, yawDeg, pitchDeg, label: 'la vue enregistrée' };
})();
const EYE_HEIGHT_M = 1.75;
const BOOST_FACTOR = 4.5;
const LOOK_SENSITIVITY = 0.0032;
const CLICK_MAX_MS = 350;
const CLICK_MAX_DRAG_PX = 6;
const LABEL_INTERVAL_MS = 160;
const RECENTER_INTERVAL_MS = 400;
const MINIMAP_RANGE_M = 220; // rayon affiché autour de la caméra
const MINIMAP_FOV_RAD = Math.PI / 2.2; // largeur du cône de vision, purement indicatif

// --- DOM ---------------------------------------------------------------------

const canvas = document.getElementById('scene');
const labelsRoot = document.getElementById('labels');
const dot = document.getElementById('dot');
const statusEl = document.getElementById('status');
const coordsEl = document.getElementById('coordsText');
const copyCoordsBtn = document.getElementById('copyCoordsBtn');
const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('search');
const moveSpeedInput = document.getElementById('moveSpeed');
const rideToggle = document.getElementById('rideToggle');
const rideSpeedInput = document.getElementById('rideSpeed');
const hudPlace = document.getElementById('hudPlace');
const hudView = document.getElementById('hudView');
const goButton = document.getElementById('go');
const showLabelsCheckbox = document.getElementById('showLabels');
const showCorridorCheckbox = document.getElementById('showCorridor');
const showRoadGraphCheckbox = document.getElementById('showRoadGraph');
const showTerrainMeshCheckbox = document.getElementById('showTerrainMesh');
const minimapCanvas = document.getElementById('minimap');
const minimapCtx = minimapCanvas.getContext('2d');
const realTimeCheckbox = document.getElementById('realTime');
const hourInput = document.getElementById('hour');
const hourVal = document.getElementById('hourVal');
const presetsRoot = document.getElementById('presets');
const upBtn = document.getElementById('upBtn');
const downBtn = document.getElementById('downBtn');
const faunaKindSelect = document.getElementById('faunaKind');
const faunaDistanceInput = document.getElementById('faunaDistance');
const faunaDistanceVal = document.getElementById('faunaDistanceVal');
const faunaCrossBtn = document.getElementById('faunaCross');
const swallowsPerchBtn = document.getElementById('swallowsPerch');
const starlingsRaiseBtn = document.getElementById('starlingsRaise');
const regionSelect = document.getElementById('region');
const seasonSelect = document.getElementById('season');
const regionHint = document.getElementById('regionHint');
const streetViewBtn = document.getElementById('streetViewBtn');
const mapOverlay = document.getElementById('mapOverlay');
const mapOverlayClose = document.getElementById('mapOverlayClose');
const mapOverlayLegend = document.getElementById('mapOverlayLegend');
const bigMinimapCanvas = document.getElementById('minimapBig');
const bigMinimapCtx = bigMinimapCanvas.getContext('2d');
const showcaseToggle = document.getElementById('showcaseToggle');
const showcaseFieldSelect = document.getElementById('showcaseField');
const showcaseWordSelect = document.getElementById('showcaseWord');

let uiBusy = false;
function setBusy(busy) {
  uiBusy = busy;
  dot.classList.toggle('busy', busy);
}
function setStatus(text, isError = false) {
  statusEl.textContent = text || '';
  statusEl.classList.toggle('error', isError);
}

const shell = createShell({
  onOpen: (id) => {
    if (id === 'autour') refreshAround();
  },
});

// --- Scène three.js ----------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
// Résolution imposée par `?dpr=1.5`, sinon celle de l'écran (2 au plus), que
// `adaptQuality` abaisse quand les images ne suivent plus.
// `?saison=automne`, `hiver` ou `ete` force la saison ; sinon, la date du jour.
const SEASONS = { automne: autumnTheme, hiver: winterTheme, ete: null };
const seasonTheme = (season) => (season in SEASONS ? SEASONS[season] : seasonalTheme());
const FORCED_DPR = Number(new URLSearchParams(location.search).get('dpr')) || null;
renderer.setPixelRatio(FORCED_DPR ?? Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
// Le rig de lumière du moteur monte volontairement au-dessus de 1 (voir
// `environment/skyModel.js`) ; sans tone mapping ça écrête à blanc plat.
applyToneMapping(THREE, renderer, toneMapping());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.5, 20000);

// Qualité qui suit la machine : un téléphone, surtout en économie d'énergie,
// ne tient pas l'écran entier à pleine résolution. On ne regarde que la médiane
// des intervalles entre images, hors montage (un à-coup de génération n'y pèse pas) : au-delà
// de 40 ms on descend d'un cran, sous 20 ms tenus longtemps on remonte. Safari
// plafonne à 30 images/s en économie d'énergie : 33 ms n'y est pas un échec.
// Les crans : résolution abaissée, puis carte d'ombres refaite une image sur deux.
const QUALITY_STEPS = [
  { dpr: Math.min(window.devicePixelRatio || 1, 2), shadowEvery: 1 },
  { dpr: Math.min(window.devicePixelRatio || 1, 1.5), shadowEvery: 1 },
  { dpr: Math.min(window.devicePixelRatio || 1, 1.25), shadowEvery: 1 },
  { dpr: 1, shadowEvery: 1 },
  { dpr: 1, shadowEvery: 2 },
  { dpr: 0.75, shadowEvery: 2 },
];
const quality = { step: 0, intervals: [], last: 0, slowFor: 0, fastFor: 0, frame: 0 };
function adaptQuality(timestamp, busy) {
  quality.frame++;
  const { shadowEvery } = QUALITY_STEPS[quality.step];
  renderer.shadowMap.autoUpdate = shadowEvery === 1;
  if (shadowEvery > 1 && quality.frame % shadowEvery === 0) renderer.shadowMap.needsUpdate = true;
  const interval = timestamp - quality.last;
  quality.last = timestamp;
  if (FORCED_DPR || busy || !(interval > 0 && interval < 500)) return;
  quality.intervals.push(interval);
  if (quality.intervals.length < 45) return;
  const median = [...quality.intervals].sort((a, b) => a - b)[22];
  quality.intervals.length = 0;
  quality.slowFor = median > 40 ? quality.slowFor + 1 : 0;
  quality.fastFor = median < 20 ? quality.fastFor + 1 : 0;
  let next = quality.step;
  if (quality.slowFor >= 1 && next < QUALITY_STEPS.length - 1) next++;
  else if (quality.fastFor >= 6 && next > 0) next--;
  if (next === quality.step) return;
  quality.step = next;
  quality.slowFor = quality.fastFor = 0;
  renderer.setPixelRatio(QUALITY_STEPS[next].dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  console.info(`[worldpaint demo] qualité ${next} : résolution ${QUALITY_STEPS[next].dpr}, ombres une image sur ${QUALITY_STEPS[next].shadowEvery}`);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Tuiles vectorielles OpenStreetMap ----------------------------------------
// WorldPaint ne fournit pas de serveur de tuiles : source OpenFreeMap (gratuite,
// sans clé), lue via son TileJSON plutôt qu'un gabarit d'URL codé en dur.
async function resolveVectorSource() {
  try {
    const res = await fetch('https://tiles.openfreemap.org/planet');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (!Array.isArray(json.tiles) || !json.tiles.length) throw new Error('tilejson sans tuiles');
    return { tiles: json.tiles, maxZoom: json.maxzoom ?? 14 };
  } catch (err) {
    console.warn('[worldpaint demo] tuiles vectorielles indisponibles — relief nu.', err);
    return null;
  }
}

// --- Montage du monde ---------------------------------------------------------

let world = null;
const profileToggle = document.getElementById('profileToggle');
const profileStats = document.getElementById('profileStats');
let lastProfileUpdate = 0;
profileToggle.addEventListener('change', () => {
  world?.setProfiling(profileToggle.checked);
  profileStats.hidden = !profileToggle.checked;
  world?.resetGenerationStats();
});

// --- Scène figée (`?reach=160`) ------------------------------------------------
// Même monde, décor limité à `reach` mètres et monté d'un seul `mountAt` : c'est
// ce que fait une scène de départ, d'arrivée ou de rejeu. Pas de recentrage —
// rien ne suit le visiteur. Le chronomètre vaut pour les deux modes, pour
// comparer à armes égales (recharger deux fois : la seconde, les tuiles sont en cache).
const REACH_M = (() => {
  const value = Number(new URLSearchParams(location.search).get('reach'));
  return Number.isFinite(value) && value > 0 ? value : null;
})();
const reachToggle = document.getElementById('reachToggle');
const reachInput = document.getElementById('reachInput');
const mountStats = document.getElementById('mountStats');
reachToggle.checked = REACH_M !== null;
if (REACH_M !== null) reachInput.value = String(REACH_M);
const applyReach = () => {
  const url = new URL(location.href);
  if (reachToggle.checked) url.searchParams.set('reach', String(Math.max(20, Number(reachInput.value) || 160)));
  else url.searchParams.delete('reach');
  location.href = url.href;
};
reachToggle.addEventListener('change', applyReach);
reachInput.addEventListener('change', () => reachToggle.checked && applyReach());

/** Vrai pendant un montage : le recentrage périodique ne doit pas déplacer la bulle sous lui. */
let mounting = false;
/** Portée du premier montage, avant que le reste de la bulle ne se bâtisse. */
const NEAR_M = 300;
/** L'élargissement en cours après un montage, `null` une fois la bulle complète. */
let widening = null;
/** Tranche de génération du premier montage : aucune image n'est dessinée avant lui. */
const BOOT_BUDGET_MS = 50;

/**
 * Compile en tâche de fond, toutes les 200 ms, les shaders que la scène a
 * gagnés (`KHR_parallel_shader_compile`) : un programme encore en compilation
 * bloquerait le rendu qui l'emploie. `stop()` attend que tout soit prêt.
 */
function precompileWhileBuilding() {
  let pending = null;
  const tick = () => { pending ??= renderer.compileAsync(scene, camera).finally(() => { pending = null; }); };
  const timer = setInterval(tick, 200);
  return {
    async stop() {
      clearInterval(timer);
      await pending;
      await renderer.compileAsync(scene, camera);
    },
  };
}

// Suspendue, la génération ne rendrait jamais la main à qui attend un montage :
// se déplacer ou refaire le décor la relance d'abord.
const pauseToggle = document.getElementById('pauseToggle');
pauseToggle.addEventListener('change', () => world?.setGenerationPaused(pauseToggle.checked));
function resumeGeneration() {
  pauseToggle.checked = false;
  world.setGenerationPaused(false);
}

/** Monte le décor autour d'un point et chronomètre : tuiles + génération, hors rendu. */
async function mountScene(lng, lat, { budgetMs } = {}) {
  resumeGeneration();
  world.setProfiling(true);
  world.resetGenerationStats();
  const t0 = performance.now();
  // `mountAt` dans les deux modes : le terrain n'est maillé qu'une fois, après
  // le déblai des chaussées, et les pauses sont celles d'un écran de chargement.
  mounting = true;
  const precompile = precompileWhileBuilding();
  try {
    // Le proche d'abord, pour rendre la main vite ; le reste de la bulle se
    // bâtit ensuite pendant qu'on rend. Une scène figée n'en a pas besoin.
    if (REACH_M === null) world.setReach(NEAR_M);
    await world.mountAt(lng, lat, { budgetMs });
    await precompile.stop();
  } finally {
    precompile.stop();
    mounting = false;
  }
  const t1 = performance.now();
  if (REACH_M === null) {
    world.setReach(null);
    const widenCompile = precompileWhileBuilding();
    const task = world.refresh(lng, lat, { force: true }).finally(() => { widenCompile.stop(); }).then(() => {
      if (widening !== task) return;
      widening = null;
      const t2 = performance.now();
      mountStats.textContent += `\nBulle complète : ${(t2 - t0).toFixed(0)} ms`;
      console.info(`[worldpaint demo] bulle complète ${(t2 - t0).toFixed(0)} ms`);
    });
    widening = task;
  }
  const mode = REACH_M !== null ? `portée ${REACH_M} m (${world.bubble.tiles.size} tuile(s) de terrain)` : 'bulle complète';
  const layers = Object.entries(world.generationStats)
    .filter(([name]) => !name.endsWith('Etape'))
    .sort((a, b) => b[1].totalMs - a[1].totalMs)
    .slice(0, 8)
    .map(([name, v]) => `  ${name}: ${v.totalMs.toFixed(0)} ms`);
  mountStats.textContent = `Montage : ${(t1 - t0).toFixed(0)} ms — ${REACH_M === null ? `proche (${NEAR_M} m), puis bulle complète` : mode}\n${layers.join('\n')}`;
  console.info(`[worldpaint demo] montage ${(t1 - t0).toFixed(0)} ms — ${mode}`, world.generationStats);
  world.setProfiling(profileToggle.checked);
}

/** Source vectorielle résolue au démarrage, reprise quand le monde est refait. */
let vectorSource = null;

/** Portée du brouillard propre au monde, rendue quand on cesse de l'imposer. */
let ownFogRadius = null;

function buildWorld() {
  const next = createWorld({
    THREE,
    scene,
    ...worldOptions({ Sky, vector: vectorSource }),
    theme: seasonTheme(seasonSelect.value),
    ...(REACH_M !== null ? { reach: REACH_M } : {}),
  });
  if (regionSelect.value) next.setRegion(regionSelect.value);
  if (showcaseToggle.checked) next.setRegionWord(showcaseFieldSelect.value, showcaseWordSelect.value);
  ownFogRadius = next.environment?.fogRadius ?? null;
  document.getElementById('attribution').textContent = next.attribution;
  return next;
}

// Hors de la boucle d'image : Safari refuse plus d'une centaine de
// `replaceState` par trente secondes.
const VIEW_SAVE_INTERVAL_MS = 1000;
let viewSaveAcc = 0;
function saveViewInUrl() {
  const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
  const ground = world.bubble.surfaceElevationAtLocal(camera.position.x, camera.position.z, NaN) * world.bubble.verticalScale;
  const height = Number.isFinite(ground) ? camera.position.y - ground : EYE_HEIGHT_M;
  const value = [lng.toFixed(6), lat.toFixed(6), height.toFixed(1), rad2deg(yaw).toFixed(1), rad2deg(pitch).toFixed(1)].join(',');
  const url = new URL(location.href);
  if (url.searchParams.get('vue') === value) return;
  url.searchParams.set('vue', value);
  history.replaceState(null, '', url.href.replace(/%2C/g, ','));
}

async function boot() {
  setBusy(true);
  setStatus('Chargement des tuiles…');

  const vector = await resolveVectorSource();

  vectorSource = vector;
  world = buildWorld();

  const origin = SAVED_VIEW ?? START;
  setStatus(`Centrage sur ${origin.label}…`);
  await mountScene(origin.lng, origin.lat, { budgetMs: BOOT_BUDGET_MS });

  const local = world.frame.toLocal(origin.lng, origin.lat);
  const ground = sampleGroundHeight(local.x, local.z) ?? 0;
  placeCamera(local, ground + origin.height);
  yaw = deg2rad(origin.yawDeg);
  pitch = deg2rad(origin.pitchDeg);
  applyLook();

  setBusy(false);
  setStatus(vector ? '' : "Tuiles vectorielles indisponibles : relief nu, sans routes ni bâti.", !vector);

  requestAnimationFrame(loop);
}

// --- Altitude du sol par lancer de rayon --------------------------------------
// Le moteur n'expose pas de « hauteur au point (x, z) » directement : la bulle
// de terrain est un maillage three.js comme un autre, donc on l'interroge par
// raycast, comme le ferait n'importe quelle application consommatrice.

const raycaster = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);

function sampleGroundHeight(x, z) {
  if (!world) return null;
  raycaster.set(new THREE.Vector3(x, 4000, z), DOWN);
  raycaster.far = 8000;
  const hits = raycaster.intersectObject(world.bubble.group, true);
  return hits.length ? hits[0].point.y : null;
}

// --- Navigation clavier : vol libre -------------------------------------------

const keys = { forward: false, back: false, left: false, right: false, up: false, down: false, boost: false };

const KEY_CODES = {
  ArrowUp: 'forward',
  ArrowDown: 'back',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Space: 'up',
  ShiftLeft: 'down',
  ShiftRight: 'down',
  AltLeft: 'boost',
  AltRight: 'boost',
};

window.addEventListener('keydown', (e) => {
  if (keyboardTaken(e)) return;
  const flag = KEY_CODES[e.code];
  if (!flag) return;
  e.preventDefault();
  keys[flag] = true;
});

window.addEventListener('keyup', (e) => {
  const flag = KEY_CODES[e.code];
  if (!flag) return;
  keys[flag] = false;
});

// Un blur (alt-tab, clic hors fenêtre) laisse parfois une touche « collée » :
// sans ça la caméra continuerait d'avancer toute seule.
window.addEventListener('blur', () => {
  for (const k of Object.keys(keys)) keys[k] = false;
  for (const button of [upBtn, downBtn]) button.classList.remove('held');
  shell.releaseStick();
});

/*
 * Monter et descendre au doigt. Un mobile n'a ni Espace ni Maj, et sans ces
 * deux boutons on ne peut ni décoller ni redescendre au sol — c'est-à-dire
 * ni voir le paysage de haut, ni revenir le voir à hauteur d'homme.
 *
 * Ils écrivent dans le **même** `keys` que le clavier : une seule boucle de
 * déplacement à tenir, et maintenir le bouton en même temps que la touche ne
 * fait pas monter deux fois.
 *
 * `setPointerCapture` est ce qui rend le maintien fiable : sans lui, un doigt
 * qui glisse hors du bouton ne rend jamais son `pointerup`, et la caméra monte
 * indéfiniment.
 */
function bindHold(button, flag) {
  const release = (e) => {
    if (e && button.hasPointerCapture?.(e.pointerId)) button.releasePointerCapture(e.pointerId);
    keys[flag] = false;
    button.classList.remove('held');
  };
  button.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    button.setPointerCapture?.(e.pointerId);
    keys[flag] = true;
    button.classList.add('held');
  });
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  // Le clavier reste utilisable sur ces boutons, qui sont focusables.
  button.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') keys[flag] = true;
  });
  button.addEventListener('keyup', () => release(null));
  button.addEventListener('blur', () => release(null));
}

bindHold(upBtn, 'up');
bindHold(downBtn, 'down');

// --- Regarder autour (glisser-clic) + téléportation (clic simple) ------------

let yaw = Math.PI; // regarde vers -z (le nord) au départ : voir bearingToYaw
let pitch = -0.12;
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

function applyLook() {
  euler.set(pitch, yaw, 0, 'YXZ');
  camera.quaternion.setFromEuler(euler);
}
applyLook();

let pointerDown = false;
let lookPointer = null; // un second doigt (manche, boutons) ne doit pas faire tourner le regard
let lastX = 0;
let lastY = 0;
let dragged = false;
let downX = 0;
let downY = 0;
let downAt = 0;

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || lookPointer !== null) return;
  // Un champ resté actif garderait le clavier (et, au doigt, son clavier à l'écran).
  document.activeElement?.blur();
  lookPointer = e.pointerId;
  pointerDown = true;
  dragged = false;
  downX = lastX = e.clientX;
  downY = lastY = e.clientY;
  downAt = performance.now();
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'touch') {
    hoverX = e.clientX;
    hoverY = e.clientY;
  }
  if (e.pointerId !== lookPointer) return;
  const dx = e.clientX - downX;
  const dy = e.clientY - downY;
  if (!dragged && Math.hypot(dx, dy) > CLICK_MAX_DRAG_PX) dragged = true;
  if (dragged) {
    // Glisser-clic « attrape » la scène plutôt qu'il ne pilote un manche à
    // balai : le point du monde sous le curseur doit suivre le curseur,
    // comme sur une carte qu'on fait glisser. La caméra tourne donc dans le
    // sens opposé au geste, pas dans le même sens qu'un mouse-look FPS.
    yaw += (e.clientX - lastX) * LOOK_SENSITIVITY;
    pitch += (e.clientY - lastY) * LOOK_SENSITIVITY;
    pitch = Math.max(-1.5, Math.min(1.5, pitch));
    applyLook();
  }
  lastX = e.clientX;
  lastY = e.clientY;
});

canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== lookPointer) return;
  lookPointer = null;
  pointerDown = false;
});

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== lookPointer) return;
  lookPointer = null;
  pointerDown = false;
  const wasClick = !dragged && performance.now() - downAt < CLICK_MAX_MS;
  canvas.releasePointerCapture(e.pointerId);
  if (wasClick) teleportToScreenPoint(e.clientX, e.clientY);
});

function teleportToScreenPoint(clientX, clientY) {
  if (!world) return;
  const ndc = new THREE.Vector2(
    (clientX / window.innerWidth) * 2 - 1,
    -(clientY / window.innerHeight) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  raycaster.far = 9000;
  const hits = raycaster.intersectObject(world.bubble.group, true);
  if (!hits.length) return;
  const p = hits[0].point;
  stopRide();
  camera.position.set(p.x, p.y + EYE_HEIGHT_M, p.z);
}

// Téléportation vers un point (x, z) du repère local dont on ne connaît pas
// l'altitude — cas de la mini-carte, qui raisonne en coordonnées planes.
// Même sondage que `sampleGroundHeight` : pas de hauteur trouvée (hors bulle
// chargée) veut dire qu'on ignore le clic plutôt que de plonger sous le sol.
function teleportTo(x, z) {
  const ground = sampleGroundHeight(x, z);
  if (ground === null) return false;
  stopRide();
  camera.position.set(x, ground + EYE_HEIGHT_M, z);
  return true;
}

/** Tourne le regard vers un point de scène. */
function lookToward(x, y, z) {
  const dx = x - camera.position.x;
  const dz = z - camera.position.z;
  yaw = Math.atan2(-dx, -dz);
  pitch = Math.max(-1.5, Math.min(1.5, Math.atan2(y - camera.position.y, Math.hypot(dx, dz))));
  applyLook();
}

/** Le point au sol à `distanceM` devant le regard. */
function aheadOf(distanceM) {
  return world.frame.toLngLat(
    camera.position.x - Math.sin(yaw) * distanceM,
    camera.position.z - Math.cos(yaw) * distanceM
  );
}

// --- Suivre la route -----------------------------------------------------------

const ride = createRide({ getWorld: () => world, position: camera.position });

function stopRide() {
  ride.stop();
  rideToggle.checked = false;
}

function startRide() {
  const started = !mounting && ride.start(-yaw);
  rideToggle.checked = started;
  if (!started) {
    setStatus('Aucune route à moins de 200 m', true);
    return;
  }
  pitch = -0.05;
  applyLook();
  setStatus('');
  shell.revealScene();
}

rideToggle.addEventListener('change', () => (rideToggle.checked ? startRide() : stopRide()));
window.addEventListener('keydown', (e) => {
  if (e.repeat || keyboardTaken(e)) return;
  if (e.code === 'KeyR') ride.active ? stopRide() : startRide();
  else if (e.code === 'KeyF') events.launch();
  else if (e.code === 'KeyP') events.cheer();
  else if (e.code === 'KeyI') shell.toggleBare();
});

const events = bindEvents({
  getWorld: () => world,
  ahead: aheadOf,
  setStatus,
  reveal: shell.revealScene,
});

// --- Autour --------------------------------------------------------------------

const refreshAround = createAround({ getWorld: () => world, eye: camera.position, ahead: aheadOf, visit });
document.getElementById('aroundRadius').addEventListener('input', () => refreshAround());

/** De quel côté et à quelle distance regarder un objet rendu par le moteur. */
async function visit(item) {
  const top = item.top ?? item.y + 1;
  const height = Math.max(0, top - item.y);
  const away = item.kind === 'volcano' ? 6000 : item.size ? item.size + Math.max(25, height * 1.2) : 6;
  let side = item.facing;
  if (!side) {
    const dx = camera.position.x - item.x;
    const dz = camera.position.z - item.z;
    const length = Math.hypot(dx, dz) || 1;
    side = { x: dx / length, z: dz / length };
  }
  const x = item.x + side.x * away;
  const z = item.z + side.z * away;
  shell.revealScene();
  // Le montage peut changer de repère : l'objet se retrouve par ses coordonnées géographiques.
  const target = world.frame.toLngLat(item.x, item.z);
  if (!teleportTo(x, z)) {
    const at = world.frame.toLngLat(x, z);
    if (!(await goTo(at.lng, at.lat, item.name || 'ce point'))) return;
  }
  const local = world.frame.toLocal(target.lng, target.lat);
  lookToward(local.x, item.y + height * 0.5, local.z);
}

// --- Boucle de rendu -----------------------------------------------------------

const timer = new THREE.Timer();
timer.connect(document);
const forward3 = new THREE.Vector3();
const move = new THREE.Vector3();
const cameraDirection = new THREE.Vector3(); // direction non aplatie, pour le cap et l'inclinaison du HUD
const rad2deg = (rad) => (rad * 180) / Math.PI;
const deg2rad = (deg) => (deg * Math.PI) / 180;
let recenterAcc = 0;
let recentering = false;
let travelling = false;
let labelAcc = LABEL_INTERVAL_MS; // premier tick immédiat

function updateMovement(delta) {
  const speed = Number(moveSpeedInput.value) * (keys.boost ? BOOST_FACTOR : 1);
  camera.getWorldDirection(forward3);
  // Avancer/reculer glisse sur le sol, comme à pied : la composante
  // verticale du regard ne doit pas s'ajouter au déplacement, sinon lever
  // les yeux fait grimper et les baisser fait plonger dans le terrain.
  forward3.y = 0;
  if (forward3.lengthSq() > 1e-8) forward3.normalize();
  const right = new THREE.Vector3().crossVectors(forward3, camera.up).normalize();

  move.set(0, 0, 0);
  if (keys.forward) move.add(forward3);
  if (keys.back) move.sub(forward3);
  if (keys.right) move.add(right);
  if (keys.left) move.sub(right);
  move.addScaledVector(forward3, -shell.stick.y).addScaledVector(right, shell.stick.x);
  if (ride.active) {
    if (move.lengthSq() === 0 && !keys.up && !keys.down) {
      yaw -= ride.advance(delta, Number(rideSpeedInput.value) / 3.6);
      applyLook();
      return;
    }
    stopRide();
  }
  if (move.lengthSq() > 0) {
    // Le manche à mi-course avance à mi-vitesse : on ne ramène à un que l'excès.
    if (move.lengthSq() > 1) move.normalize();
    camera.position.addScaledVector(move, speed * delta);
  }
  if (keys.up) camera.position.y += speed * delta;
  if (keys.down) camera.position.y -= speed * delta;
}

/** Repère dans lequel la position de la caméra est exprimée. */
let cameraFrame = null;

/**
 * Le moteur change d'origine quand on s'éloigne (>20 km), bien avant d'avoir
 * fini de recentrer : la caméra suit dès l'image suivante. Pendant un montage,
 * c'est l'arrivée qui la pose.
 */
function followFrame() {
  const frame = world?.frame;
  if (mounting || !frame || frame === cameraFrame) return;
  if (cameraFrame) {
    const { lng, lat } = cameraFrame.toLngLat(camera.position.x, camera.position.z);
    const local = frame.toLocal(lng, lat);
    camera.position.x = local.x;
    camera.position.z = local.z;
  }
  cameraFrame = frame;
}

/** Pose la caméra dans le repère courant. */
function placeCamera(local, y) {
  cameraFrame = world.frame;
  camera.position.set(local.x, y, local.z);
}

// Appelé à intervalle régulier : c'est le moteur qui décide s'il y a quelque
// chose à refaire (pas de l'observateur, données nouvelles), pas la démo.
async function recenterIfNeeded() {
  if (recentering || travelling || mounting || !world || !world.frame || REACH_M !== null) return;

  recentering = true;
  try {
    const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
    const moved = await world.setCenter(lng, lat);
    if (moved) setBusy(true);
    await world.refresh(lng, lat);
  } catch (err) {
    console.warn('[worldpaint demo] recentrage interrompu', err);
  } finally {
    recentering = false;
    setBusy(false);
  }
}

// --- Étiquettes des objets -----------------------------------------------------
//
// Trois sources superposées : les objets de la scène (`collectSceneLabels`),
// les cultures (`collectCropLabels`) et les emprises `landuse`/`landcover`
// (`collectPlaceLabels`) — voir l'en-tête de `inspect/objectLabels.js`.
// `terrain-bubble`, `sky-dome` et `sun` restent tus (ambiance, pas un objet du décor).
// L'objet sous la souris a sa propre étiquette, prioritaire sur toutes ; les
// autres s'effacent quand elles en recouvrent une plus proche.
const LABEL_SKIP = new Set(['terrain-bubble', 'sky-dome', 'sun']);
const HOVER_LABEL_FAR_M = 2500;
const labelElements = new Map(); // id -> <span>
const projected = new THREE.Vector3();
const hoverNdc = new THREE.Vector2();
let hoverX = null;
let hoverY = null;
canvas.addEventListener('pointerleave', () => { hoverX = hoverY = null; });

function vegetationName(name, point, object) {
  if (!name.startsWith('vegetation-')) return null;
  const region = world.composer?.landscape?.region ?? null;
  const theme = world.composer?.theme;
  const frame = world.composer.bubble.frame;
  const altitudeAt = (x, z) => world.composer.bubble.demElevationAtLocal(x, z, NaN);
  const understory = name === 'vegetation-understory';
  const plant = labelForPlant(object.userData.treeVariant, theme.trees, region, understory);
  // Un plant d'alignement, de verger ou de jardin n'est dans aucun bois ;
  // ailleurs, c'est la carte du sol qui dit si l'on est en bois.
  const planted = name.startsWith('vegetation-plantations-') || name.startsWith('vegetation-vergers-');
  const inWood = !planted && (world.groundClass?.woodAt?.(point.x, point.z) ?? 0) >= 0.5;
  const stand = inWood
    ? labelForStand(
      forestTypeAt(frame, point.x, point.z, theme, region, altitudeAt),
      forestSpeciesAt(frame, point.x, point.z, theme, region, altitudeAt),
      region
    )
    : null;
  return labelForVegetation(plant, { stand, understory });
}

// Premier objet nommé sous la souris, à condition que le relief ne le cache pas.
function hoverLabel() {
  if (hoverX === null || pointerDown) return null;
  hoverNdc.set((hoverX / window.innerWidth) * 2 - 1, -(hoverY / window.innerHeight) * 2 + 1);
  raycaster.setFromCamera(hoverNdc, camera);
  raycaster.far = HOVER_LABEL_FAR_M;
  const candidates = [];
  scene.traverseVisible((object) => {
    if ((object.isMesh || object.isInstancedMesh) && !LABEL_SKIP.has(object.name) && labelForMeshName(object.name)) {
      candidates.push(object);
    }
  });
  const ground = raycaster.intersectObject(world.bubble.group, true)[0];
  const hit = raycaster.intersectObjects(candidates, false)[0];
  if (!hit || (ground && ground.distance < hit.distance - 0.5)) return null;
  const { object, point } = hit;
  return {
    id: 'hover',
    hover: true,
    text: vegetationName(object.name, point, object) || labelForMeshName(object.name),
    source: sourceForMeshName(object.name),
    x: point.x,
    y: point.y,
    z: point.z,
  };
}

function updateLabels() {
  if (!showLabelsCheckbox.checked || !world) {
    if (labelElements.size) clearLabels();
    return;
  }

  const items = collectSceneLabels({
    root: scene,
    eye: camera.position,
    skip: LABEL_SKIP,
    rename: vegetationName,
  });

  // Les cultures, les emprises et les bâtiments spéciaux se lisent
  // directement dans la donnée déjà chargée pour le décor — aucune requête de
  // plus, seulement une lecture.
  const groundAt = (x, z) => world.bubble.surfaceElevationAtLocal(x, z, 0) * world.bubble.verticalScale;

  // Église, mosquée, hôpital, boulangerie, commerce : `buildingLayer` les
  // fond dans le même maillage `buildings` que tout le reste (il redécore
  // l'empreinte, il n'en pose pas à côté — voir son en-tête), donc rien dans
  // la scène ne porte leur nom. `personalities` est ce qui le sait encore.
  for (const item of collectBuildingLabels({
    buildings: world.composer?.buildings?.personalities,
    eye: camera.position,
    groundAt,
  })) {
    items.push(item);
  }

  if (world.groundClass?.ready) {
    for (const item of collectCropLabels({
      center: camera.position,
      cropAt: (x, z) => world.groundClass.cropAt(x, z),
      groundAt,
    })) {
      item.area = true;
      items.push(item);
    }

    const source = world.composer?.vectorTiles;
    if (source) {
      const tiles = [];
      for (const entry of source.tiles.values()) {
        if (entry) tiles.push({ x: entry.x, y: entry.y });
      }
      for (const item of collectPlaceLabels({
        source,
        tiles,
        frame: world.frame,
        eye: camera.position,
        groundAt,
      })) {
        item.area = true;
        items.push(item);
      }
    }
  }

  const eye = camera.position;
  const far2 = (item) => (item.x - eye.x) ** 2 + (item.y - eye.y) ** 2 + (item.z - eye.z) ** 2;
  items.sort((p, q) => far2(p) - far2(q));
  const hovered = hoverLabel();
  if (hovered) items.unshift(hovered);

  const seen = new Set();
  const shown = [];

  for (const item of items) {
    projected.set(item.x, item.y, item.z).project(camera);
    if (projected.z > 1 || projected.z < -1) continue; // derrière la caméra

    const sx = (projected.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-projected.y * 0.5 + 0.5) * window.innerHeight;
    if (sx < -80 || sx > window.innerWidth + 80 || sy < -40 || sy > window.innerHeight + 40) continue;

    seen.add(item.id);
    let el = labelElements.get(item.id);
    if (!el) {
      el = document.createElement('div');
      el.className = item.hover ? 'label label-hover' : item.area ? 'label label-area' : 'label';
      labelsRoot.appendChild(el);
      labelElements.set(item.id, el);
    }
    // 🗺️ ce que la carte dit, 🤖 ce que la procédure a inventé — voir
    // `sourceForMeshName` et les commentaires de source dans `objectLabels.js`.
    el.textContent = item.source ? `${item.source} ${item.text}` : item.text;
    el.style.left = `${sx}px`;
    el.style.top = `${sy}px`;
    el.style.display = '';
    shown.push({ el, sx, sy });
  }

  // Mesures groupées après les écritures, pour une seule mise en page.
  const boxes = shown.map(({ el, sx, sy }) => {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    return { x: sx - w / 2, y: sy - h, w, h };
  });
  const kept = declutterLabels(boxes);
  shown.forEach(({ el }, i) => { if (!kept[i]) el.style.display = 'none'; });

  for (const [id, el] of labelElements) {
    if (!seen.has(id)) {
      el.remove();
      labelElements.delete(id);
    }
  }
}

function clearLabels() {
  for (const el of labelElements.values()) el.remove();
  labelElements.clear();
}

showLabelsCheckbox.addEventListener('change', () => {
  labelAcc = LABEL_INTERVAL_MS; // rafraîchit tout de suite
  if (!showLabelsCheckbox.checked) clearLabels();
});

// --- Emprise routière (mise au point) ------------------------------------------
// Une nappe translucide posée sur chaussée + accotement, la même frontière
// que `roadCorridor` fait respecter au reste du décor : un élément visible
// sur la nappe est un défaut d'emprise. Pure mise au point, hors du moteur.

const CORRIDOR_LIFT_M = 0.05; // au-dessus de la chaussée, pour ne pas se battre avec elle
let corridorMesh = null;
let corridorSignature = '';

const corridorMaterial = new THREE.MeshBasicMaterial({
  color: 0xff3b6b,
  transparent: true,
  opacity: 0.28,
  depthWrite: false,
  side: THREE.DoubleSide,
});

function buildCorridorGeometry(segments) {
  const positions = [];

  for (const segment of segments) {
    const { path, platform, halfWidth } = segment;
    if (!path || path.length < 2) continue;
    const reach = halfWidth + CORRIDOR_MARGIN_M;

    // Bords gauche et droit, ligne par ligne. La perpendiculaire est prise sur
    // la tangente centrée, comme dans `ribbonGeometry.pathFrames`.
    const edge = [];
    for (let r = 0; r < path.length; r++) {
      const prev = path[Math.max(0, r - 1)];
      const next = path[Math.min(path.length - 1, r + 1)];
      let tx = next.x - prev.x;
      let tz = next.z - prev.z;
      const length = Math.hypot(tx, tz) || 1;
      tx /= length;
      tz /= length;
      const y = (platform ? platform[r] : 0) + CORRIDOR_LIFT_M;
      edge.push({
        lx: path[r].x + tz * reach,
        lz: path[r].z - tx * reach,
        rx: path[r].x - tz * reach,
        rz: path[r].z + tx * reach,
        y,
      });
    }

    for (let r = 0; r < edge.length - 1; r++) {
      const a = edge[r];
      const b = edge[r + 1];
      positions.push(
        a.lx, a.y, a.lz, a.rx, a.y, a.rz, b.lx, b.y, b.lz,
        b.lx, b.y, b.lz, a.rx, a.y, a.rz, b.rx, b.y, b.rz
      );
    }
  }

  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

function clearCorridor() {
  if (!corridorMesh) return;
  scene.remove(corridorMesh);
  corridorMesh.geometry.dispose();
  corridorMesh = null;
  corridorSignature = '';
}

function updateCorridor() {
  if (!showCorridorCheckbox.checked || !world) {
    clearCorridor();
    return;
  }

  const segments = world.composer.roads?.roadSegments || [];
  // Les tronçons ne changent que toutes les reconstructions du réseau : refaire
  // la nappe à chaque image serait absurde. Une signature bon marché suffit.
  const signature = `${segments.length}:${segments[0]?.path?.[0]?.x ?? 0}`;
  if (corridorMesh && signature === corridorSignature) return;

  clearCorridor();
  const geometry = buildCorridorGeometry(segments);
  if (!geometry) return;

  corridorMesh = new THREE.Mesh(geometry, corridorMaterial);
  corridorMesh.name = 'debug-corridor';
  corridorMesh.matrixAutoUpdate = false;
  corridorMesh.frustumCulled = false;
  corridorMesh.renderOrder = 20;
  corridorMesh.updateMatrix();
  scene.add(corridorMesh);
  corridorSignature = signature;
}

showCorridorCheckbox.addEventListener('change', () => {
  if (!showCorridorCheckbox.checked) clearCorridor();
  else updateCorridor();
});

// --- Le réseau routier compris (mise au point) --------------------------------
// L'emprise ci-dessus montre ce que la chaussée **occupe** ; celui-ci montre ce
// que le moteur en **comprend** — axes, rives, nœuds d'ancrage, carrefours
// relevés sur le graphe et leurs branches, niveaux de croisement, ouvrages,
// lignes reprises par la couture d'altitude.
//
// C'est la seule façon de répondre à « pourquoi ces deux voies n'ont-elles pas
// été raccordées ? » : deux axes qui se coupent sans marqueur de carrefour
// entre eux sont un croisement en XY, pas une rencontre. Le moteur ne rend que
// des paires de points colorées (`collectRoadDebug`) : la géométrie de lignes
// se monte ici.

let roadGraphMesh = null;
let roadGraphSignature = '';

const roadGraphMaterial = new THREE.LineBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.95,
  depthTest: false,
});

function clearRoadGraph() {
  if (!roadGraphMesh) return;
  scene.remove(roadGraphMesh);
  roadGraphMesh.geometry.dispose();
  roadGraphMesh = null;
  roadGraphSignature = '';
}

function updateRoadGraph() {
  if (!showRoadGraphCheckbox.checked || !world) {
    clearRoadGraph();
    return;
  }

  const roads = world.composer.roads;
  const segments = roads?.roadSegments || [];
  // Même raison que pour l'emprise : les tronçons ne bougent qu'à une
  // reconstruction du réseau, refaire les traits par image serait absurde.
  const signature = `${segments.length}:${segments[0]?.path?.[0]?.x ?? 0}:${roads?.junctions?.length ?? 0}`;
  if (roadGraphMesh && signature === roadGraphSignature) return;

  clearRoadGraph();
  const { groups } = collectRoadDebug(segments, roads?.junctions || [], {
    here: { x: camera.position.x, z: camera.position.z },
    radius: ROAD_DEBUG_RADIUS_M,
    roadIndex: roads?.index || null,
    areas: roads?.junctionAreas || null,
  });

  const positions = [];
  const colors = [];
  for (const group of groups) {
    positions.push(...group.positions);
    colors.push(...group.colors);
  }
  if (positions.length === 0) return;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();

  roadGraphMesh = new THREE.LineSegments(geometry, roadGraphMaterial);
  roadGraphMesh.name = 'debug-road-graph';
  roadGraphMesh.matrixAutoUpdate = false;
  roadGraphMesh.frustumCulled = false;
  roadGraphMesh.renderOrder = 21;
  roadGraphMesh.updateMatrix();
  scene.add(roadGraphMesh);
  roadGraphSignature = signature;
}

showRoadGraphCheckbox.addEventListener('change', () => {
  if (!showRoadGraphCheckbox.checked) clearRoadGraph();
  else updateRoadGraph();
});

// --- La maille du terrain (mise au point) -------------------------------------
// Quand quelque chose recouvre une chaussée, une seule question compte : est-ce
// un triangle de terrain ? Les arêtes de la maille répondent — elles
// apparaissent sur ce qui déborde, ou n'y sont pas. Les géométries sont
// partagées avec les tuiles, jamais recopiées : la liste seule est refaite,
// quand une tuile a changé de géométrie.

let terrainMeshGroup = null;

const terrainMeshMaterial = new THREE.MeshBasicMaterial({
  color: 0xff2d6f,
  wireframe: true,
  transparent: true,
  opacity: 0.55,
  // Le fil est coplanaire à la surface qu'il décrit : sans décalage il clignote.
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -2,
});

function clearTerrainMesh() {
  if (!terrainMeshGroup) return;
  scene.remove(terrainMeshGroup);
  terrainMeshGroup.clear();
  terrainMeshGroup = null;
}

function updateTerrainMesh() {
  if (!showTerrainMeshCheckbox.checked || !world?.bubble) {
    clearTerrainMesh();
    return;
  }
  if (!terrainMeshGroup) {
    terrainMeshGroup = new THREE.Group();
    terrainMeshGroup.name = 'debug-terrain-mesh';
    scene.add(terrainMeshGroup);
  }

  // Une tuile change de géométrie à chaque recreusement : on ne remonte la
  // liste que quand elle ne correspond plus, pas à chaque image.
  const wanted = [];
  for (const tile of world.bubble.tiles.values()) if (tile.mesh) wanted.push(tile.mesh.geometry);
  const shown = terrainMeshGroup.children;
  if (wanted.length === shown.length && wanted.every((g, i) => g === shown[i].geometry)) return;

  terrainMeshGroup.clear();
  for (const geometry of wanted) {
    const wire = new THREE.Mesh(geometry, terrainMeshMaterial);
    wire.matrixAutoUpdate = false;
    wire.frustumCulled = false;
    wire.renderOrder = 19;
    wire.updateMatrix();
    terrainMeshGroup.add(wire);
  }
}

showTerrainMeshCheckbox.addEventListener('change', () => {
  if (!showTerrainMeshCheckbox.checked) clearTerrainMesh();
  else updateTerrainMesh();
});

// --- Mini-carte façon Street View -----------------------------------------------
// Toujours centrée sur la caméra, nord en haut : le repère local a x = est,
// z = sud (`tileMath.makeLocalFrame`), donc un déplacement (x, z) se reporte
// tel quel en (dx, dy) sur le canevas, sans rotation à calculer. Le réseau
// routier vient de `world.composer.roads.roadSegments`, la même donnée que la
// nappe d'emprise ci-dessus — pas de deuxième source à charger. Le clic
// téléporte via `teleportTo`, identique au clic sur la scène 3D.

const MINIMAP_PX = minimapCanvas.width; // résolution interne du canevas (net sur écran retina)
const MINIMAP_SCALE = (MINIMAP_PX / 2) / MINIMAP_RANGE_M; // pixels par mètre
const minimapForward = new THREE.Vector3();

/**
 * Dessine le radar (routes + cône de regard) sur un canevas donné, centré sur
 * un point (`centerX`, `centerZ`) quelconque — la mini-carte ronde le prend
 * toujours égal à `camera.position`, la carte plein écran peut le décaler
 * (voir `bigPanX`/`bigPanZ` ci-dessous). `dotRadius`/`coneRadius` sont donnés
 * en pixels canevas plutôt que déduits de `px` pour ne pas changer, même d'un
 * pixel, l'aspect de la mini-carte ronde existante.
 */
function drawMinimapPanel(ctx, px, scale, centerX, centerZ, opts = {}) {
  const {
    emojis = false,
    emojiSize = px * 0.032,
    dotRadius = 6,
    coneRadius = px * 0.34,
    roadWidth = 2,
  } = opts;

  ctx.clearRect(0, 0, px, px);
  if (!world) return;

  ctx.fillStyle = 'rgba(20, 24, 32, 0.92)';
  ctx.fillRect(0, 0, px, px);

  const toPx = (x, z) => ({
    px: px / 2 + (x - centerX) * scale,
    py: px / 2 + (z - centerZ) * scale,
  });

  const segments = world.composer.roads?.roadSegments || [];
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = roadWidth;
  ctx.lineJoin = 'round';
  for (const segment of segments) {
    const { path } = segment;
    if (!path || path.length < 2) continue;
    ctx.beginPath();
    for (let r = 0; r < path.length; r++) {
      const { px: sx, py: sy } = toPx(path[r].x, path[r].z);
      if (r === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
  }

  // Un émoji par repère, tiré de trois sources : les bâtiments à personnalité
  // (`BuildingLayer.personalities`, la même que les étiquettes), le mobilier
  // remarquable (`FurnitureLayer.instanced`) et les bêtes
  // (`FaunaLayer.meshes`) — dans les trois cas, les matrices déjà écrites
  // pour le rendu. De quoi reconnaître une boulangerie, un château d'eau ou
  // un pré occupé sans avoir à s'en approcher en 3D.
  if (emojis) {
    const range = px / 2 / scale; // demi-côté du canevas, en mètres
    const range2 = range * range;
    ctx.font = `${Math.round(emojiSize)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Un émoji par case : dans un bourg, une dizaine de commerces tombent sur
    // le même pâté de maisons et se recouvriraient en bouillie illisible. Ce
    // qui passe en premier gagne la case, d'où l'ordre ci-dessous — un
    // bâtiment repéré vaut mieux qu'un abribus.
    const taken = new Set();
    const cell = Math.max(emojiSize * 1.1, 1);
    const place = (x, z, emoji) => {
      const dx = x - centerX;
      const dz = z - centerZ;
      if (dx * dx + dz * dz > range2) return;
      const { px: sx, py: sy } = toPx(x, z);
      const key = `${Math.round(sx / cell)},${Math.round(sy / cell)}`;
      if (taken.has(key)) return;
      taken.add(key);
      ctx.fillText(emoji, sx, sy);
    };

    for (const building of world.composer?.buildings?.personalities || []) {
      const emoji = BUILDING_EMOJI[building.kind];
      if (emoji) place(building.x, building.z, emoji);
    }

    // Les positions se lisent directement dans les matrices d'instance : les
    // douzième et quatorzième réels de chaque matrice 4×4 en colonnes sont sa
    // translation en x et en z. Pas de seconde liste à tenir d'accord avec ce
    // qui est réellement posé.
    const instanced = world.composer?.furniture?.instanced;
    for (const [kind, mesh] of instanced || []) {
      const emoji = FURNITURE_EMOJI[kind];
      if (!emoji || !mesh?.count) continue;
      const matrices = mesh.instanceMatrix.array;
      for (let i = 0; i < mesh.count; i++) {
        place(matrices[i * 16 + 12], matrices[i * 16 + 14], emoji);
      }
    }

    // Les bêtes en dernier, et l'ordre est le fond de l'affaire : elles se
    // comptent par centaines dans la bulle là où un château d'eau s'y compte
    // sur les doigts. Passées avant, elles rafleraient les cases des repères
    // qui servent réellement à s'orienter.
    //
    // Elles ne noient pas la carte pour autant, parce que le filtre par case
    // les regroupe : un troupeau tient dans quelques mètres, une case en fait
    // trente-six sur le radar rond et soixante sur la grande carte — un pré
    // occupé donne donc **un** émoji, pas douze. C'est même la bonne lecture :
    // ce qu'on veut savoir d'un pré, c'est qu'il y a des vaches dedans.
    //
    // Leurs matrices sont réécrites à chaque image (`faunaLayer.advance`) :
    // les émojis se déplacent donc réellement sur la carte, contrairement à
    // tout le reste.
    for (const [kind, mesh] of world.composer?.fauna?.meshes || []) {
      if (!mesh?.count) continue;
      const emoji = FAUNA_EMOJI[kind] || FAUNA_FALLBACK_EMOJI;
      const matrices = mesh.instanceMatrix.array;
      for (let i = 0; i < mesh.count; i++) {
        place(matrices[i * 16 + 12], matrices[i * 16 + 14], emoji);
      }
    }
  }

  // Cône de vision : direction du regard aplatie au sol, sans conversion
  // d'angle — (dir.x, dir.z) est déjà l'angle canevas puisque les deux
  // repères partagent la même orientation (voir l'en-tête de section).
  camera.getWorldDirection(minimapForward);
  minimapForward.y = 0;
  if (minimapForward.lengthSq() < 1e-8) minimapForward.set(0, 0, -1);
  else minimapForward.normalize();
  const heading = Math.atan2(minimapForward.z, minimapForward.x);
  const cam = toPx(camera.position.x, camera.position.z);
  ctx.beginPath();
  ctx.moveTo(cam.px, cam.py);
  ctx.arc(cam.px, cam.py, coneRadius, heading - MINIMAP_FOV_RAD / 2, heading + MINIMAP_FOV_RAD / 2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(111, 168, 240, 0.32)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cam.px, cam.py, dotRadius, 0, Math.PI * 2);
  ctx.fillStyle = '#6fa8f0';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function updateMinimap() {
  // Le radar rond porte les mêmes repères que la carte plein écran : c'est ce
  // qu'on regarde en marchant, et un château d'eau à cent mètres est
  // exactement l'information qui décide où aller. Les émojis y sont
  // proportionnellement plus gros — le canevas fait 320 pixels internes pour
  // 160 à l'écran, un émoji réglé comme sur la grande carte y serait un point.
  drawMinimapPanel(minimapCtx, MINIMAP_PX, MINIMAP_SCALE, camera.position.x, camera.position.z, {
    emojis: true,
    emojiSize: MINIMAP_PX * 0.075,
  });
}

// Le clic sur la mini-carte ronde ne téléporte plus directement : il ouvre la
// carte plein écran (voir plus bas), seule capable d'afficher assez de champ
// et de détail pour viser un endroit précis.
minimapCanvas.addEventListener('click', () => openMapOverlay());
minimapCanvas.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  openMapOverlay();
});
document.getElementById('localMapBtn').addEventListener('click', () => openMapOverlay());

// --- Recherche d'un lieu (géocodage OpenStreetMap / Nominatim) ---------------
// Nominatim est un service public à usage raisonnable : une requête par
// validation, pas d'appel en continu. Une application qui déploie cette démo
// à grande échelle devrait pointer vers sa propre instance ou un service
// commercial — voir https://operations.osmfoundation.org/policies/nominatim/.

async function geocode(query) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '1');
  url.searchParams.set('accept-language', 'fr');
  url.searchParams.set('q', query);

  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const results = await res.json();
  if (!results.length) throw new Error('Aucun lieu trouvé');
  const hit = results[0];
  return { lng: parseFloat(hit.lon), lat: parseFloat(hit.lat), label: hit.display_name };
}

async function travelTo(lng, lat, label, height = EYE_HEIGHT_M) {
  stopRide();
  setStatus(`Déplacement vers ${label}…`);
  // Un recentrage en vol ramènerait le repère de l'ancien lieu après l'arrivée.
  travelling = true;
  try {
    while (recentering) await new Promise((resolve) => setTimeout(resolve, 50));
    await mountScene(lng, lat);
  } finally {
    travelling = false;
  }
  const local = world.frame.toLocal(lng, lat);
  const ground = sampleGroundHeight(local.x, local.z) ?? 0;
  placeCamera(local, ground + height);
  setStatus(label);
}

/** Un déplacement demandé par l'interface. @returns {Promise<boolean>} faux s'il n'a pas abouti. */
async function goTo(lng, lat, label, { headingDeg = null, pitchDeg = 3, height } = {}) {
  if (!world?.frame || mounting || travelling || rebuilding) {
    setStatus('Le lieu précédent se monte encore', true);
    return false;
  }
  setBusy(true);
  shell.revealScene();
  try {
    await travelTo(lng, lat, label, height);
    if (headingDeg !== null) {
      yaw = -deg2rad(headingDeg);
      pitch = deg2rad(pitchDeg);
      applyLook();
    }
    return true;
  } catch (err) {
    setStatus(err.message || 'Déplacement interrompu', true);
    return false;
  } finally {
    setBusy(false);
  }
}

// Des lieux choisis pour ce qu'ils montrent du moteur. Avec un `heading`, on
// arrive au sol face au monument ; sans, en surplomb, regard plongeant.
const OVERLOOK = { headingDeg: 0, pitchDeg: -8, height: 30 };
const PLACES = [
  { name: 'Montreuil-Bellay', detail: 'Village, vigne et Loire', lng: START.lng, lat: START.lat },
  { name: 'Tour Eiffel', detail: 'Paris', lng: 2.2969, lat: 48.85666, heading: 315 },
  { name: 'Opéra Garnier', detail: 'Paris haussmannien', lng: 2.3322, lat: 48.8697, heading: 352 },
  { name: 'Lyon', detail: 'Grande ville, fleuve', lng: 4.832, lat: 45.764 },
  { name: 'Mont-Saint-Michel', detail: 'Baie et abbaye', lng: -1.5115, lat: 48.6359 },
  { name: 'Mont Ventoux', detail: 'Chalet Reynard', lng: 5.31908, lat: 44.15238 },
  { name: 'Saintes-Maries', detail: 'Camargue', lng: 4.4282, lat: 43.4513 },
  { name: 'Cap Ferrat', detail: 'Côte d’Azur', lng: 7.3335, lat: 43.6885 },
  { name: 'Gletsch', detail: 'Lacets de la Furka', lng: 8.361, lat: 46.563 },
  { name: 'Landwasser', detail: 'Viaduc ferroviaire', lng: 9.6761, lat: 46.6806 },
  { name: 'Sunniberg', detail: 'Pont à haubans', lng: 9.856, lat: 46.869 },
  { name: 'Grande-Dixence', detail: 'Barrage', lng: 7.4037, lat: 46.0807 },
  { name: 'Sion', detail: 'Vignes en terrasses', lng: 7.37, lat: 46.24 },
  { name: 'Chutes du Rhin', detail: 'Schaffhouse', lng: 8.615, lat: 47.677 },
  { name: 'Stellendam', detail: 'Polders', lng: 4.05, lat: 51.83 },
  { name: 'Taormine', detail: 'Sicile, face à l’Etna', lng: 15.2925, lat: 37.8524 },
  { name: 'Etna', detail: 'Volcan actif', lng: 15.05, lat: 37.7 },
  { name: 'Stromboli', detail: 'Île volcanique', lng: 15.228, lat: 38.797 },
  { name: 'Plaine roumaine', detail: 'Village-rue', lng: 25.3785, lat: 44.7741 },
];
for (const place of PLACES) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = place.name;
  const detail = document.createElement('small');
  detail.textContent = place.detail;
  button.append(detail);
  button.addEventListener('click', () => goTo(
    place.lng, place.lat, place.name,
    place.heading === undefined ? OVERLOOK : { headingDeg: place.heading },
  ));
  document.getElementById('places').append(button);
}

/** « 47.131, -0.145 » (latitude d'abord), ou la ligne « lng … lat … » que copie la démo. */
function parseCoordinates(text) {
  const own = text.match(/^\s*lng\s+(-?[\d.]+)\s+lat\s+(-?[\d.]+)/);
  const plain = text.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  const [lng, lat] = own ? [Number(own[1]), Number(own[2])] : plain ? [Number(plain[2]), Number(plain[1])] : [NaN, NaN];
  return Math.abs(lat) <= 85 && Math.abs(lng) <= 180 ? { lng, lat } : null;
}

async function goToSearch() {
  const query = searchInput.value.trim();
  if (!query || !world) return;

  const coordinates = parseCoordinates(query);
  if (coordinates) {
    await goTo(coordinates.lng, coordinates.lat, `${coordinates.lat}, ${coordinates.lng}`);
    return;
  }

  goButton.disabled = true;
  setBusy(true);
  setStatus('Recherche…');
  try {
    const place = await geocode(query);
    await goTo(place.lng, place.lat, place.label.split(',')[0]);
  } catch (err) {
    setStatus(err.message || 'Lieu introuvable', true);
  } finally {
    goButton.disabled = false;
    setBusy(false);
  }
}

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  searchInput.blur();
  goToSearch();
});

// --- Carte du monde ------------------------------------------------------------
// Pour choisir un lieu loin de la bulle : Leaflet et les tuiles raster
// d'OpenStreetMap, chargés à la première ouverture seulement. Le clic y monte
// la scène au point visé, comme une recherche.

const worldMapOverlay = document.getElementById('worldMapOverlay');
let worldMap = null;
let worldMapMarker = null;

async function openWorldMap() {
  if (!world?.frame) return;
  worldMapOverlay.hidden = false;
  const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
  if (!worldMap) {
    const L = await import('https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet-src.esm.js');
    worldMap = L.map('worldMap', { worldCopyJump: true }).setView([lat, lng], 9);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(worldMap);
    worldMapMarker = L.circleMarker([lat, lng], { radius: 7, color: '#fff', weight: 2, fillColor: getComputedStyle(document.documentElement).getPropertyValue('--pine').trim(), fillOpacity: 1 }).addTo(worldMap);
    worldMap.on('click', (e) => {
      const { lat: la, lng: ln } = e.latlng.wrap();
      closeWorldMap();
      goTo(ln, la, `${la.toFixed(4)}, ${ln.toFixed(4)}`);
    });
  } else {
    worldMapMarker.setLatLng([lat, lng]);
    worldMap.setView([lat, lng], worldMap.getZoom());
  }
  worldMap.invalidateSize();
}

function closeWorldMap() {
  worldMapOverlay.hidden = true;
}

document.getElementById('worldMapBtn').addEventListener('click', openWorldMap);
document.getElementById('worldMapClose').addEventListener('click', closeWorldMap);
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!worldMapOverlay.hidden) closeWorldMap();
  if (!mapOverlay.hidden) closeMapOverlay();
});

// --- Carte plein écran ---------------------------------------------------------
// Le radar rond suffit pour se repérer en marchant, pas pour viser un endroit
// précis à distance : ouverte en grand, la carte peut se glisser librement
// (un centre de rendu décalé, `bigPanX`/`bigPanZ`, indépendant de la caméra)
// et montre un émoji par bâtiment repéré. Le clic y téléporte, comme le clic
// simple sur la scène 3D ou l'ancien clic sur le radar rond.

const BIG_MINIMAP_PX = bigMinimapCanvas.width;
const BIG_MINIMAP_RANGE_M = 900; // rayon affiché : bien plus large que le radar rond
const BIG_MINIMAP_SCALE = (BIG_MINIMAP_PX / 2) / BIG_MINIMAP_RANGE_M;

/** Un émoji par personnalité de bâtiment (`LABEL_BUILDING_PERSONALITY`, mêmes clés). */
const BUILDING_EMOJI = {
  church: '⛪',
  mosque: '🕌',
  hospital: '🏥',
  bakery: '🥖',
  retail: '🏬',
  shop: '🏪',
};

/*
 * Un émoji par pièce de mobilier **remarquable**, par clé de
 * `FURNITURE_PROFILES` (les mêmes que `LABEL_FURNITURE`).
 *
 * Le critère est la rareté, pas l'importance : une carte sert à s'orienter, et
 * on s'oriente sur ce qui ne se répète pas. Un lampadaire, un piquet, un
 * panneau, un arbre ou un cep se comptent par centaines dans la bulle — les
 * marquer noierait la carte et n'apprendrait rien. Un château d'eau, un
 * moulin, une grande roue s'y comptent sur les doigts d'une main, et c'est
 * précisément ce qu'on cherche des yeux.
 *
 * Une clé absente ne se dessine pas, ce qui est le cas de l'écrasante
 * majorité du catalogue.
 */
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

/*
 * Un émoji par espèce, par clé de `FAUNA_SPECIES` (les mêmes que
 * `LABEL_FAUNA`).
 *
 * Elles échappent au critère de rareté qui gouverne le mobilier, pour deux
 * raisons distinctes. Le bétail est nombreux mais **groupé** : le filtre par
 * case le réduit à un émoji par pré, ce qui est exactement l'information
 * qu'on veut d'un pré. Le gibier et les carnassiers, eux, sont rares par
 * construction — un massif sur sept abrite un renard ou un loup — et rentrent
 * donc dans le critère d'origine sans le moindre aménagement : un 🐺 sur la
 * carte est très précisément ce qu'on cherche des yeux.
 *
 * Trois cervidés pour un seul émoji : le jeu n'en a pas pour la biche ni pour
 * le renne, et inventer une approximation (un 🐴 pour un renne) tromperait
 * plus qu'un 🦌 honnêtement générique.
 */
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

/**
 * Ce qui marque une bête dont l'espèce n'a pas encore son émoji. Une patte
 * plutôt que rien : le catalogue du vivant grossira, et une espèce ajoutée
 * sans passer par la table ci-dessus doit se voir sur la carte, pas en
 * disparaître en silence.
 */
const FAUNA_FALLBACK_EMOJI = '🐾';

// La légende annonce les trois familles : sans elle, un 🚰 au milieu d'un
// champ se lit comme une faute plutôt que comme un château d'eau. Dédoublonnée
// — les trois cervidés partagent un émoji, et l'annoncer trois fois donnerait
// à croire qu'il veut dire trois choses.
mapOverlayLegend.textContent = [
  ...new Set([
    ...Object.values(BUILDING_EMOJI),
    ...Object.values(FURNITURE_EMOJI),
    ...Object.values(FAUNA_EMOJI),
    FAUNA_FALLBACK_EMOJI,
  ]),
].join(' ');

let bigPanX = 0;
let bigPanZ = 0;
let bigPointerId = null;
let bigDragged = false;
let bigDownX = 0;
let bigDownY = 0;
let bigDownAt = 0;
let bigDownPanX = 0;
let bigDownPanZ = 0;

function bigCenter() {
  return { cx: camera.position.x + bigPanX, cz: camera.position.z + bigPanZ };
}

function updateBigMinimap() {
  const { cx, cz } = bigCenter();
  drawMinimapPanel(bigMinimapCtx, BIG_MINIMAP_PX, BIG_MINIMAP_SCALE, cx, cz, {
    emojis: true,
    dotRadius: BIG_MINIMAP_PX * 0.012,
    coneRadius: BIG_MINIMAP_PX * 0.34,
    roadWidth: 4,
  });
}

function openMapOverlay() {
  if (!world) return;
  bigPanX = 0;
  bigPanZ = 0; // recentré sur la caméra à chaque ouverture
  mapOverlay.hidden = false;
  mapOverlayClose.focus();
  updateBigMinimap();
}

function closeMapOverlay() {
  mapOverlay.hidden = true;
}

mapOverlayClose.addEventListener('click', closeMapOverlay);
mapOverlay.addEventListener('click', (e) => {
  if (e.target === mapOverlay || e.target.id === 'mapOverlayBody') closeMapOverlay(); // clic hors carte : referme
});

bigMinimapCanvas.addEventListener('pointerdown', (e) => {
  if (bigPointerId !== null) return;
  bigPointerId = e.pointerId;
  bigDragged = false;
  bigDownX = e.clientX;
  bigDownY = e.clientY;
  bigDownAt = performance.now();
  bigDownPanX = bigPanX;
  bigDownPanZ = bigPanZ;
  bigMinimapCanvas.setPointerCapture(e.pointerId);
});

bigMinimapCanvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== bigPointerId) return;
  const dx = e.clientX - bigDownX;
  const dy = e.clientY - bigDownY;
  if (!bigDragged && Math.hypot(dx, dy) > CLICK_MAX_DRAG_PX) {
    bigDragged = true;
    bigMinimapCanvas.classList.add('dragging');
  }
  if (bigDragged) {
    // Le canevas est affiché plus petit que sa résolution interne (`max-width:
    // 100%`) : il faut le ratio résolution/affichage pour convertir un
    // déplacement écran en mètres, sinon glisser va deux fois trop vite ou
    // deux fois trop lentement selon l'écran.
    const rect = bigMinimapCanvas.getBoundingClientRect();
    const pxPerScreenPx = BIG_MINIMAP_PX / rect.width;
    bigPanX = bigDownPanX - (dx * pxPerScreenPx) / BIG_MINIMAP_SCALE;
    bigPanZ = bigDownPanZ - (dy * pxPerScreenPx) / BIG_MINIMAP_SCALE;
  }
});

bigMinimapCanvas.addEventListener('pointercancel', () => {
  bigPointerId = null;
  bigMinimapCanvas.classList.remove('dragging');
});

bigMinimapCanvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== bigPointerId) return;
  bigMinimapCanvas.releasePointerCapture(e.pointerId);
  bigPointerId = null;
  bigMinimapCanvas.classList.remove('dragging');
  const wasClick = !bigDragged && performance.now() - bigDownAt < CLICK_MAX_MS;
  if (wasClick) {
    const rect = bigMinimapCanvas.getBoundingClientRect();
    const px = (e.clientX - rect.left) * (BIG_MINIMAP_PX / rect.width);
    const py = (e.clientY - rect.top) * (BIG_MINIMAP_PX / rect.height);
    const { cx, cz } = bigCenter();
    const x = cx + (px - BIG_MINIMAP_PX / 2) / BIG_MINIMAP_SCALE;
    const z = cz + (py - BIG_MINIMAP_PX / 2) / BIG_MINIMAP_SCALE;
    teleportTo(x, z);
    closeMapOverlay();
  }
});

// --- Copier, et Google Street View ---------------------------------------------------------
// Ouvre la vue Street View de Google Maps sur la position courante de la
// caméra — un service tiers, jamais interrogé par le moteur : la démo se
// contente de composer une URL, voir la documentation « Google Maps URLs ».

async function copy(button, text) {
  const label = button.textContent;
  button.disabled = true;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copié';
  } catch {
    button.textContent = 'Échec';
  }
  setTimeout(() => {
    button.textContent = label;
    button.disabled = false;
  }, 1200);
}
copyCoordsBtn.addEventListener('click', () => copy(copyCoordsBtn, coordsEl.textContent));
const copyLinkBtn = document.getElementById('copyLinkBtn');
copyLinkBtn.addEventListener('click', () => {
  if (world?.frame) saveViewInUrl();
  copy(copyLinkBtn, location.href);
});

streetViewBtn.addEventListener('click', () => {
  if (!world) return;
  const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
  camera.getWorldDirection(cameraDirection);
  const heading = (rad2deg(Math.atan2(cameraDirection.x, -cameraDirection.z)) + 360) % 360;
  const url = new URL('https://www.google.com/maps/@');
  url.searchParams.set('api', '1');
  url.searchParams.set('map_action', 'pano');
  url.searchParams.set('viewpoint', `${lat},${lng}`);
  url.searchParams.set('heading', heading.toFixed(0));
  url.searchParams.set('pitch', '0');
  window.open(url.toString(), '_blank', 'noopener');
});

// --- Météo et heure ------------------------------------------------------------
// Tout ce qui suit est du ressort de l'application : le moteur reçoit un état
// météo et une date, il ne les fabrique pas. Voir l'en-tête du fichier.

/**
 * Les temps prêts à l'emploi — des réglages de démonstration, pas une
 * nomenclature météorologique. « Ordinaire » est repris de `DEFAULT_WEATHER`
 * plutôt que recopié, pour ne jamais diverger du bouton.
 */
const PRESETS = [
  { label: 'Grand beau', weather: { cloudCover: 0.06, cloudDensity: 0.35, precipitation: 0, wind: 0.12, haze: 0 } },
  { label: 'Ordinaire', weather: DEFAULT_WEATHER },
  { label: 'Couvert', weather: { cloudCover: 0.95, cloudDensity: 0.8, precipitation: 0, wind: 0.35, haze: 0.05 } },
  { label: 'Pluie', weather: { cloudCover: 0.9, cloudDensity: 0.85, precipitation: 0.55, precipitationType: 'rain', wind: 0.4, haze: 0.05 } },
  { label: 'Orage', weather: { cloudCover: 1, cloudDensity: 1, precipitation: 1, precipitationType: 'rain', wind: 0.85, haze: 0.1 } },
  { label: 'Neige', weather: { cloudCover: 0.85, cloudDensity: 0.7, precipitation: 0.6, precipitationType: 'snow', wind: 0.3, haze: 0.15 } },
  { label: 'Brume', weather: { cloudCover: 0.3, cloudDensity: 0.4, precipitation: 0, wind: 0.05, haze: 0.65 } },
];

/** Les six curseurs, tous exprimés de 0 à 100 dans le DOM et de 0 à 1 côté moteur. */
const SLIDER_KEYS = ['cloudCover', 'cloudDensity', 'precipitation', 'wind', 'haze', 'wetness'];
const sliders = {};
for (const key of SLIDER_KEYS) {
  sliders[key] = { input: document.getElementById(key), val: document.getElementById(`${key}Val`) };
}
const precipitationTypeSelect = document.getElementById('precipitationType');

/** Direction du vent : un curseur à part, en degrés (0-359), pas une part de 0 à 1 comme les autres. */
const windDirectionSlider = {
  input: document.getElementById('windDirection'),
  val: document.getElementById('windDirectionVal'),
};

/**
 * Calibration de la réglette « couverture nuageuse ». Le masque de nuage du
 * `Sky.js` natif de three sature vers 0,5 (la moitié haute de 0-1 ne change
 * presque rien) : cette table, mesure empirique de ce masque, fait qu'une
 * réglette 0-100 % répond sur toute sa course (`uiToCloudCover`,
 * `cloudCoverToUi`). Calibrage de présentation propre à la démo : ne change
 * pas la sémantique de `weather.cloudCover`.
 */
const CLOUD_COVER_CURVE = [0, 0.16, 0.2, 0.23, 0.26, 0.29, 0.31, 0.34, 0.37, 0.41, 0.55];

function interpolateCurve(curve, x) {
  const scaled = Math.min(1, Math.max(0, x)) * (curve.length - 1);
  const i = Math.min(curve.length - 2, Math.floor(scaled));
  const t = scaled - i;
  return curve[i] + (curve[i + 1] - curve[i]) * t;
}

/** Position de réglette (0–1) → `weather.cloudCover` (0–1). */
function uiToCloudCover(ui) {
  return interpolateCurve(CLOUD_COVER_CURVE, ui);
}

/** `weather.cloudCover` (0–1) → position de réglette (0–1). Inverse de la table. */
function cloudCoverToUi(raw) {
  const value = Math.min(1, Math.max(0, raw));
  for (let i = 1; i < CLOUD_COVER_CURVE.length; i++) {
    if (CLOUD_COVER_CURVE[i] >= value) {
      const lo = CLOUD_COVER_CURVE[i - 1];
      const hi = CLOUD_COVER_CURVE[i];
      const t = hi === lo ? 0 : (value - lo) / (hi - lo);
      return (i - 1 + t) / (CLOUD_COVER_CURVE.length - 1);
    }
  }
  return 1;
}

/**
 * Le mouillé suit l'averse **jusqu'à ce qu'on y touche**. C'est la seule façon
 * de regarder un sol trempé sans avoir la pluie devant les yeux — et de vérifier
 * qu'un sol sèche sans que le ciel change, ce qu'une application réelle ferait
 * avec sa propre constante de temps (le moteur, lui, ne garde aucun état entre
 * deux images : voir `DEFAULT_WEATHER.wetness`).
 */
let wetnessManual = false;
/** L'heure simulée, en continu : le curseur l'arrondirait à chaque image du défilement. */
let clockHour = Number(hourInput.value);
/** Ne repasse la météo au moteur que lorsqu'elle a bougé : omise, il la reconduit. */
let weatherDirty = true;

function readWeather() {
  const weather = { precipitationType: precipitationTypeSelect.value };
  for (const key of SLIDER_KEYS) weather[key] = Number(sliders[key].input.value) / 100;
  // Voir `CLOUD_COVER_CURVE` : la position de la réglette est calibrée pour
  // répondre sur toute sa course, pas la valeur brute envoyée au moteur.
  weather.cloudCover = uiToCloudCover(weather.cloudCover);
  weather.windDirection = (Number(windDirectionSlider.input.value) * Math.PI) / 180;
  return weather;
}

/** Recopie un état météo dans les curseurs, sans déclencher leurs écouteurs. */
function writeWeather(weather) {
  const full = { ...DEFAULT_WEATHER, ...weather };
  for (const key of SLIDER_KEYS) {
    if (key === 'wetness') continue;
    const ui = key === 'cloudCover' ? cloudCoverToUi(full[key]) : full[key];
    sliders[key].input.value = Math.round(ui * 100);
  }
  precipitationTypeSelect.value = full.precipitationType;
  // En degrés positifs, dans le sens du curseur : un `windDirection` négatif
  // ou au-delà d'un tour (un preset pourrait en fournir un) doit quand même
  // retomber dans [0, 360[.
  const degrees = (((full.windDirection * 180) / Math.PI) % 360 + 360) % 360;
  windDirectionSlider.input.value = Math.round(degrees);
  wetnessManual = false;
  syncWetness();
  refreshWeatherLabels();
  weatherDirty = true;
}

/** Accorde le mouillé sur l'averse, tant que personne ne l'a pris en main. */
function syncWetness() {
  if (wetnessManual) return;
  const snowing = precipitationTypeSelect.value === 'snow';
  // Même règle que le moteur : la neige blanchit le sol, elle ne le noircit pas.
  sliders.wetness.input.value = snowing ? 0 : sliders.precipitation.input.value;
}

function refreshWeatherLabels() {
  for (const key of SLIDER_KEYS) {
    const percent = `${sliders[key].input.value} %`;
    sliders[key].val.textContent =
      key === 'wetness' && !wetnessManual ? `${percent} · auto` : percent;
  }
  windDirectionSlider.val.textContent = `${windDirectionSlider.input.value}°`;
  hourVal.textContent = realTimeCheckbox.checked
    ? new Date().toTimeString().slice(0, 5)
    : formatHour(clockHour);
  refreshSliders();
}

function formatHour(hour) {
  const minutes = Math.floor(hour * 60 + 1e-6) % 1440;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

for (const key of SLIDER_KEYS) {
  sliders[key].input.addEventListener('input', () => {
    if (key === 'wetness') wetnessManual = true;
    if (key === 'precipitation') syncWetness();
    refreshWeatherLabels();
    clearPresetHighlight();
    weatherDirty = true;
  });
}
precipitationTypeSelect.addEventListener('change', () => {
  syncWetness();
  refreshWeatherLabels();
  clearPresetHighlight();
  weatherDirty = true;
});
windDirectionSlider.input.addEventListener('input', () => {
  refreshWeatherLabels();
  clearPresetHighlight();
  weatherDirty = true;
});

function clearPresetHighlight() {
  for (const button of presetsRoot.children) button.classList.remove('active');
}

for (const preset of PRESETS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = preset.label;
  button.addEventListener('click', () => {
    writeWeather(preset.weather);
    clearPresetHighlight();
    button.classList.add('active');
  });
  presetsRoot.appendChild(button);
}
// L'état de départ vient de `writeWeather`, pas des attributs `value` du HTML :
// la position de la réglette de couverture est calibrée (`cloudCoverToUi`), un
// « 42 » écrit en dur dans le markup ne représenterait pas la bonne position.
writeWeather(DEFAULT_WEATHER);
presetsRoot.children[1].classList.add('active'); // « Ordinaire », qui est l'état de départ

/*
 * --- Choix de la région naturelle --------------------------------------------
 *
 * Le décor tire son pays du lieu (`core/region`). Ce sélecteur le **remplace** :
 * le moteur cesse alors de suivre la géographie, ce qui est exactement ce qu'on
 * veut pour juger le travail — même terrain, mêmes routes, mêmes parcelles,
 * tout le reste changé. Se téléporter en Andalousie change aussi le tracé, le
 * bâti et la pente, et on ne sait plus ce qui vient du pays.
 *
 * La liste vient de `REGIONS` : une région ajoutée là apparaît ici sans rien
 * écrire. Elle est rangée par nom, l'ordre du fichier étant géographique.
 */
regionSelect.append(new Option('Automatique (d’après le lieu)', ''));
for (const region of [...REGIONS].sort((a, b) => a.name.localeCompare(b.name, 'fr'))) {
  regionSelect.append(new Option(`${region.name} — ${region.matrix}`, region.id));
}

// --- Faune : déclencher une traversée -----------------------------------------
//
// C'est ici que passe la frontière moteur/application pour le vivant, et elle
// est nette : le moteur pose des bêtes en fonction du lieu, et il ne décide
// jamais qu'il se passe quelque chose. Une traversée, elle, est un événement —
// c'est l'application qui en choisit l'instant, l'espèce et la distance, comme
// le ferait un jeu à ses événements aléatoires. La bête n'est pas ajoutée au
// monde : elle est jouée par-dessus, et un second passage ne la retrouvera pas.

for (const kind of FAUNA_KINDS) {
  faunaKindSelect.append(new Option(LABEL_FAUNA[kind] || kind, kind));
}
faunaKindSelect.value = 'deer';

/** De quel côté débouche la prochaine bête, tant qu'aucun n'est imposé : on alterne, pour voir les deux. */
let faunaSide = 1;
const crossings = [];

function writeFaunaDistance() {
  faunaDistanceVal.textContent = `${faunaDistanceInput.value} m`;
}
faunaDistanceInput.addEventListener('input', writeFaunaDistance);
writeFaunaDistance();

/** Lance une bête en travers du regard de la caméra. */
function crossFaunaAhead() {
  if (!world) return;
  camera.getWorldDirection(cameraDirection);
  const crossing = world.crossFauna({
    kind: faunaKindSelect.value,
    at: { x: camera.position.x, z: camera.position.z },
    // Le regard à plat : une caméra qui pique du nez ne doit pas raccourcir la
    // traversée, elle vise toujours le même point au sol devant elle.
    forward: { x: cameraDirection.x, z: cameraDirection.z },
    distanceM: Number(faunaDistanceInput.value),
    side: Number(document.getElementById('faunaSide').value) || faunaSide,
    spanM: Number(document.getElementById('faunaSpan').value),
    scale: Number(document.getElementById('faunaScale').value),
  });
  faunaSide = -faunaSide;
  if (crossing) {
    crossings.push(crossing);
    shell.revealScene();
  }
  setStatus(
    crossing
      ? `${LABEL_FAUNA[faunaKindSelect.value] || faunaKindSelect.value} : traversée lancée`
      : 'Traversée impossible ici (sol non chargé ?)',
    !crossing
  );
}

faunaCrossBtn.addEventListener('click', crossFaunaAhead);
document.getElementById('faunaStop').addEventListener('click', () => {
  for (const crossing of crossings.splice(0)) world?.composer.fauna.cancelCrossing(crossing);
  setStatus('');
});

// Au clavier aussi : une traversée se déclenche en roulant, pas en fouillant
// un panneau replié.
window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyC' || keyboardTaken(e)) return;
  e.preventDefault();
  crossFaunaAhead();
});

/** Où est un point de scène par rapport au regard de la caméra, en mots. */
function sideOfView(x, z) {
  camera.getWorldDirection(cameraDirection);
  const dx = x - camera.position.x;
  const dz = z - camera.position.z;
  // Angle signé du regard vers le point : positif à droite.
  const angle = Math.atan2(cameraDirection.x * dz - cameraDirection.z * dx, cameraDirection.x * dx + cameraDirection.z * dz);
  const words = ['devant', 'devant à droite', 'à droite', 'derrière à droite', 'derrière', 'derrière à gauche', 'à gauche', 'devant à gauche'];
  return words[(Math.round(angle / (Math.PI / 4)) + 8) % 8];
}

/** Pose une rangée d'hirondelles sur la ligne aérienne la plus proche, et dit où. */
function perchSwallowsNear() {
  if (!world?.frame) return;
  const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
  const row = world.perchSwallows(lng, lat);
  setStatus(
    row
      ? `${row.count} hirondelles sur le fil, ${Math.round(row.distanceM)} m ${sideOfView(row.x, row.z)} — elles s’envolent à 30 m`
      : 'Aucune ligne aérienne ici : les poteaux ne bordent que les routes principales et secondaires hors agglomération',
    !row
  );
}

swallowsPerchBtn.addEventListener('click', perchSwallowsNear);

window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyH' || keyboardTaken(e)) return;
  e.preventDefault();
  perchSwallowsNear();
});

/** Lève un vol d'étourneaux d'une lisière boisée, devant de préférence, et dit où. */
function raiseStarlingsNear() {
  if (!world?.frame) return;
  const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
  camera.getWorldDirection(cameraDirection);
  const tree = world.raiseStarlings(lng, lat, { forward: { x: cameraDirection.x, z: cameraDirection.z } });
  setStatus(
    tree
      ? `Étourneaux levés d’un arbre, ${Math.round(tree.distanceM)} m ${sideOfView(tree.x, tree.z)}`
      : 'Aucun bois à moins de 450 m',
    !tree
  );
}

starlingsRaiseBtn.addEventListener('click', raiseStarlingsNear);

window.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyE' || keyboardTaken(e)) return;
  e.preventDefault();
  raiseStarlingsNear();
});

/** Reconstruit le décor sur place, sans bouger la caméra. */
async function rebuildHere(message) {
  if (!world || !world.frame) return;
  resumeGeneration();
  setBusy(true);
  setStatus(message);
  try {
    const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
    // Forcé : le pays décide de ce qu'il y a à poser, pas seulement d'où —
    // rien ne serait périmé au sens du compositeur si on ne le lui disait pas.
    await world.refresh(lng, lat, { force: true });
    setStatus('');
  } catch (err) {
    setStatus(err.message || 'Reconstruction interrompue', true);
  } finally {
    setBusy(false);
  }
}

regionSelect.addEventListener('change', () => {
  const id = regionSelect.value || null;
  if (!world || !world.setRegion(id)) return;
  writeRegionHint();
  rebuildHere(id ? 'Changement de région…' : 'Retour à la région du lieu…');
});

/** Rappelle ce que le sélecteur fait au décor, et ce qu'il ne fait pas. */
function writeRegionHint() {
  regionHint.textContent = regionSelect.value
    ? 'Le décor ne suit plus le lieu : essences, villages, cultures et sol sont ceux de ce pays, où qu’on aille.'
    : 'La région est lue à l’ancre la plus proche de la caméra. Hors couverture, le décor s’éteint — choisir une région ci-dessus le rallume.';
}
writeRegionHint();

/*
 * --- Saison --------------------------------------------------------------------
 *
 * Le thème est lu par chaque couche à la construction : changer de saison, c'est
 * refaire le monde entier au même endroit, caméra immobile.
 */
seasonSelect.value = new URLSearchParams(location.search).get('saison') ?? '';

let rebuilding = false;
let rebuildAgain = false;

/** Refait le monde entier au même endroit, caméra immobile : thème et options se donnent à la création. */
async function rebuildWorld(message) {
  if (rebuilding) {
    rebuildAgain = true;
    return;
  }
  rebuilding = true;
  setBusy(true);
  setStatus(message);
  try {
    do {
      rebuildAgain = false;
      if (world) resumeGeneration();
      while (mounting || recentering || travelling || !world?.frame) await new Promise((resolve) => setTimeout(resolve, 200));
      const { lng, lat } = world.frame.toLngLat(camera.position.x, camera.position.z);
      const aboveGround = camera.position.y - (sampleGroundHeight(camera.position.x, camera.position.z) ?? camera.position.y);
      stopRide();
      crossings.length = 0;
      widening = null;
      world.dispose();
      world = buildWorld();
      weatherDirty = true;
      await mountScene(lng, lat);
      const local = world.frame.toLocal(lng, lat);
      const ground = sampleGroundHeight(local.x, local.z) ?? 0;
      placeCamera(local, ground + aboveGround);
      events.worldRebuilt(world);
    } while (rebuildAgain);
    setStatus('');
  } catch (err) {
    setStatus(err.message || 'Reconstruction interrompue', true);
  } finally {
    rebuilding = false;
    setBusy(false);
  }
}

function changeSeason() {
  const url = new URL(location.href);
  if (seasonSelect.value) url.searchParams.set('saison', seasonSelect.value);
  else url.searchParams.delete('saison');
  history.replaceState(null, '', url.href);
  rebuildWorld('Changement de saison…');
}
seasonSelect.addEventListener('change', changeSeason);

bindRenderOptions({
  rebuild: rebuildWorld,
  expose: (exposure) => { renderer.toneMappingExposure = exposure; },
});

/*
 * --- Mode afficheur -----------------------------------------------------------
 *
 * Impose un seul mot à la région en vigueur (celle du lieu, ou celle du
 * sélecteur ci-dessus) et reconstruit le vrai monde sur place : même relief,
 * mêmes tuiles, mêmes couches, seul ce mot change.
 */
for (const { field, label } of SHOWCASE_FIELDS) {
  showcaseFieldSelect.append(new Option(label, field));
}

function fillShowcaseWords(field) {
  showcaseWordSelect.replaceChildren();
  for (const entry of showcaseEntries(field)) {
    showcaseWordSelect.append(new Option(entry.unsupported ? `${entry.label} ⚠` : entry.label, entry.value));
  }
}
fillShowcaseWords(showcaseFieldSelect.value);

function applyShowcase() {
  const active = showcaseToggle.checked;
  showcaseFieldSelect.disabled = !active;
  showcaseWordSelect.disabled = !active;
  if (!world) return;
  const changed = active
    ? world.setRegionWord(showcaseFieldSelect.value, showcaseWordSelect.value)
    : world.setRegionWord(null);
  if (changed) rebuildHere(active ? 'Changement de mot…' : 'Retour à la région entière…');
}

showcaseToggle.addEventListener('change', applyShowcase);
showcaseFieldSelect.addEventListener('change', () => {
  fillShowcaseWords(showcaseFieldSelect.value);
  applyShowcase();
});
showcaseWordSelect.addEventListener('change', applyShowcase);

const dateInput = document.getElementById('date');
const timelapseSelect = document.getElementById('timelapse');
const localDay = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
dateInput.value = localDay(new Date());

/** Passe de l'heure réelle à l'heure simulée, ou l'inverse. */
function followRealTime(real) {
  realTimeCheckbox.checked = real;
  if (real) {
    timelapseSelect.value = '0';
    dateInput.value = localDay(new Date());
  }
  refreshWeatherLabels();
}
function setClock(hour) {
  clockHour = hour;
  hourInput.value = hour;
  followRealTime(false);
}
hourInput.addEventListener('input', () => setClock(Number(hourInput.value)));
dateInput.addEventListener('change', () => followRealTime(false));
timelapseSelect.addEventListener('change', () => {
  if (Number(timelapseSelect.value) && realTimeCheckbox.checked) {
    const now = new Date();
    setClock(now.getHours() + now.getMinutes() / 60);
  }
});
realTimeCheckbox.addEventListener('change', () => followRealTime(realTimeCheckbox.checked));
document.getElementById('fwNight').addEventListener('click', () => setClock(22.5));
refreshWeatherLabels();

/** Fait courir l'heure simulée ; minuit passe au lendemain, pour que la lune et la saison du soleil suivent. */
function advanceClock(delta) {
  const rate = Number(timelapseSelect.value);
  if (!rate || realTimeCheckbox.checked) return;
  clockHour += rate * delta;
  if (clockHour >= 24) {
    clockHour -= 24;
    const next = simulatedDay();
    next.setDate(next.getDate() + 1);
    dateInput.value = localDay(next);
  }
  hourInput.value = clockHour;
}

/** Le jour choisi, à minuit local. */
function simulatedDay() {
  const [year, month, day] = dateInput.value.split('-').map(Number);
  return year ? new Date(year, month - 1, day) : new Date(new Date().setHours(0, 0, 0, 0));
}

/** L'heure à simuler, comprise à l'heure de l'appareil : la démo n'explique pas de fuseau. */
function currentDate() {
  if (performanceProbe.requested) return performanceProbe.date;
  if (realTimeCheckbox.checked) return new Date();
  const date = simulatedDay();
  date.setMilliseconds(clockHour * 3600000);
  return date;
}

// --- Ambiance imposée ----------------------------------------------------------

const fogForce = document.getElementById('fogForce');
const fogRadiusInput = document.getElementById('fogRadius');
const dayForNightInput = document.getElementById('dayForNight');
const duskForDayInput = document.getElementById('duskForDay');
const paletteForce = document.getElementById('paletteForce');
const PALETTE_INPUTS = {
  fog: document.getElementById('paletteFog'),
  nightZenith: document.getElementById('paletteZenith'),
  nightHorizon: document.getElementById('paletteHorizon'),
};
let palette;
/** Le moteur garde la dernière palette reçue : la lui rendre une fois suffit à la libérer. */
let paletteReleased = false;

for (const [key, input] of Object.entries(PALETTE_INPUTS)) {
  input.value = `#${new THREE.Color(DEFAULT_SKY_PALETTE[key]).getHexString()}`;
  input.addEventListener('input', () => {
    paletteForce.checked = true;
    readPalette();
  });
}
function readPalette() {
  palette = { ...DEFAULT_SKY_PALETTE };
  for (const [key, input] of Object.entries(PALETTE_INPUTS)) palette[key] = input.value;
}
paletteForce.addEventListener('change', () => {
  if (paletteForce.checked) readPalette();
  else {
    palette = undefined;
    paletteReleased = true;
  }
});
fogRadiusInput.addEventListener('input', () => { fogForce.checked = true; });
fogForce.addEventListener('change', () => {
  if (!fogForce.checked && ownFogRadius) world?.environment?.setFogRadius(ownFogRadius);
});

// --- Vue dégagée ---------------------------------------------------------------

const sightToggle = document.getElementById('sightToggle');
const sightDistanceInput = document.getElementById('sightDistance');
const sightTarget = new THREE.Vector3();
sightToggle.addEventListener('change', () => { if (!sightToggle.checked) world?.setSightline(null, null); });

// --- Boucle principale ----------------------------------------------------------

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const AROUND_INTERVAL_MS = 1000;
let aroundAcc = 0;

/** Coordonnées, regard et pays écrits. */
function updateReadouts() {
  // Cap et inclinaison à côté des coordonnées : une scène à rejouer, c'est
  // un lieu ET un regard — sans le cap, deux personnes qui collent la même
  // coordonnée peuvent regarder deux choses différentes.
  camera.getWorldDirection(cameraDirection);
  const bearingDeg = (rad2deg(Math.atan2(cameraDirection.x, -cameraDirection.z)) + 360) % 360;
  const pitchDeg = rad2deg(Math.asin(THREE.MathUtils.clamp(cameraDirection.y, -1, 1)));
  const here = world ? world.frame.toLngLat(camera.position.x, camera.position.z) : null;
  const where = here
    ? `lng ${here.lng.toFixed(5)}  lat ${here.lat.toFixed(5)}`
    : `x ${camera.position.x.toFixed(0)}  z ${camera.position.z.toFixed(0)}`;
  // Le pays courant s'affiche parce qu'il ne se lit pas au premier coup
  // d'oeil : c'est lui qui décide des essences, des palettes de village et de
  // l'assolement, et sans repère écrit on ne sait pas si le décor a changé de
  // région ou si l'on regarde deux fois le même bois.
  // Hors couverture, le décor est éteint : il faut le dire, sinon un écran
  // vide se lit comme une panne de chargement.
  const region = world?.composer?.landscape?.region;
  const word = world?.composer?.regionWord;
  const pays = region
    ? `  ${region.name} (${region.matrix})${word ? `  afficheur : ${showcaseWordSelect.selectedOptions[0]?.text ?? word.value}` : ''}`
    : '  hors couverture';
  coordsEl.textContent = `${where}  alt ${camera.position.y.toFixed(0)} m  cap ${bearingDeg.toFixed(0)}°  incl ${pitchDeg.toFixed(0)}°${pays}`;
  // Un repère se lit en marchant : le pays et le cap seuls, le reste est dans l'onglet Lieu.
  hudPlace.textContent = region?.name ?? (world ? 'Hors couverture' : '');
  hudView.textContent = `${CARDINALS[Math.round(bearingDeg / 45) % 8]} ${bearingDeg.toFixed(0)}° · ${camera.position.y.toFixed(0)} m${world?.settling ? ' · décor en cours' : ''}`;
  dot.classList.toggle('busy', uiBusy || Boolean(world?.settling));
}

function loop(timestamp) {
  requestAnimationFrame(loop);
  timer.update(timestamp);
  const delta = Math.min(timer.getDelta(), 0.1); // évite un bond si l'onglet était en arrière-plan

  performanceProbe.begin(timestamp, camera, world);
  // Pendant un montage, la caméra attend : le repère peut changer sous elle.
  followFrame();
  if (!rebuilding) updateMovement(delta);
  advanceClock(delta);

  if (world) {
    // `advance` situe la pluie et les feuilles au sol au point observé, pas à
    // la hauteur des yeux : lui passer `camera.position` tel quel les aurait
    // fait flotter en l'air, à hauteur de caméra plutôt que par terre. Lu dans
    // le relief et non par `sampleGroundHeight` : un lancer de rayon à chaque
    // image contre des mailles de 192 coûte plusieurs millisecondes.
    const ground = world.bubble.surfaceElevationAtLocal(camera.position.x, camera.position.z, NaN) * world.bubble.verticalScale;
    world.advance(delta, {
      x: camera.position.x,
      y: Number.isFinite(ground) ? ground : camera.position.y,
      z: camera.position.z,
    });
    // Après `advance`, qui ramène chaque fois la portée vers la sienne.
    if (fogForce.checked) world.environment?.setFogRadius(Number(fogRadiusInput.value));
    if (sightToggle.checked) {
      camera.getWorldDirection(cameraDirection);
      sightTarget.copy(camera.position).addScaledVector(cameraDirection, Number(sightDistanceInput.value));
      world.setSightline(camera.position, sightTarget);
    }
    // La position du soleil se calcule là où l'on est, pas là où l'on a
    // commencé : à la même heure, il est bas sur la Laponie et haut sur la
    // Crète, et c'est la première chose qui dit le pays.
    const sunHere = world.frame ? world.frame.toLngLat(camera.position.x, camera.position.z) : START;
    const paint = world.updateSky({
      camera,
      date: currentDate(),
      lng: sunHere.lng,
      lat: sunHere.lat,
      // Omise, la météo est reconduite : inutile de refaire l'objet et de
      // reprogrammer les particules à chaque image quand rien n'a bougé.
      weather: weatherDirty ? readWeather() : undefined,
      dayForNight: Number(dayForNightInput.value) / 100,
      duskForDay: Number(duskForDayInput.value) / 100,
      palette: paletteReleased ? DEFAULT_SKY_PALETTE : palette,
    });
    paletteReleased = false;
    weatherDirty = false;
    if (paint) renderer.setClearColor(paint.clearColor, 1);
  }

  recenterAcc += delta * 1000;
  if (recenterAcc > RECENTER_INTERVAL_MS) {
    recenterAcc = 0;
    recenterIfNeeded();
  }

  labelAcc += delta * 1000;
  if (labelAcc > LABEL_INTERVAL_MS) {
    labelAcc = 0;
    updateLabels();
    updateCorridor();
    updateRoadGraph();
    updateTerrainMesh();
    updateMinimap();
    if (!mapOverlay.hidden) updateBigMinimap();
    updateReadouts();
    if (realTimeCheckbox.checked || Number(timelapseSelect.value)) {
      if (realTimeCheckbox.checked) {
        const now = new Date();
        hourInput.value = now.getHours() + now.getMinutes() / 60;
      }
      refreshWeatherLabels();
    }
  }

  aroundAcc += delta * 1000;
  if (aroundAcc > AROUND_INTERVAL_MS) {
    aroundAcc = 0;
    if (shell.isOpen('autour')) refreshAround();
  }

  viewSaveAcc += delta * 1000;
  if (viewSaveAcc > VIEW_SAVE_INTERVAL_MS && world?.frame && !mounting) {
    viewSaveAcc = 0;
    saveViewInUrl();
  }

  adaptQuality(timestamp, mounting);
  renderer.render(scene, camera);
  performanceProbe.end(renderer);
  if (profileToggle.checked && timestamp-lastProfileUpdate>500) {
    lastProfileUpdate=timestamp;
    const lines=Object.entries(world?.generationStats ?? {}).map(([name,v])=>`${name}: ${v.lastMs.toFixed(1)} ms / max ${v.maxMs.toFixed(1)} ms`);
    profileStats.textContent=`Qualité: cran ${quality.step}, résolution ${renderer.getPixelRatio()}\nRendu: ${renderer.info.render.calls} appels, ${renderer.info.render.triangles} triangles\nMémoire: ${renderer.info.memory.geometries} géométries, ${renderer.info.memory.textures} textures\n${lines.join('\n')}`;
  }
}

boot().catch((err) => {
  console.error(err);
  setBusy(false);
  setStatus(`Erreur au démarrage : ${err.message}`, true);
});
