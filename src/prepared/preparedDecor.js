/*
 * preparedDecor — le décor d'un lieu, bâti une fois et installé partout.
 *
 * `observeDecor` relève un monde neuf juste avant sa première construction,
 * `captureDecor` en garde ce qu'elle a changé, `installDecor` le verse dans un
 * autre monde neuf. Couvert : carte du sol, chaussées, ouvrages, rails, eau,
 * bâti, rues, jardins, mobilier. Le relief, les arbres et les cultures se
 * refont sur place : ils dépendent du MNT affiché et de l'appareil.
 *
 * Un décor préparé ne vaut que pour les mêmes réglages (`decorKey`) et le même
 * code. La clé ne voit pas le code : qui sert ces fichiers les range par
 * version du moteur.
 */
import { DecorLot, LotList } from '../core/decorLot.js';
import { CellMeshes } from '../layers/cellMeshes.js';
import { dropArray } from '../layers/facetBuffers.js';
import { LotMeshes } from '../layers/lotMeshes.js';
import { CombinedIndex, RoadIndex } from '../layers/roadGraph.js';
import { JunctionAreas } from '../layers/roadJunctions.js';
import { FabricIndex, UrbanMask } from '../layers/settlement.js';
import { VergeStrips } from '../layers/vergeStrips.js';
import { drawAgain } from '../layers/visibleBlocks.js';
import { RoofCut } from '../terrain/roofCut.js';
import { TransportEarthworks, VaultCovers } from '../terrain/transportEarthworks.js';
import { WaterRelief } from '../terrain/waterRelief.js';
import { packDecor, unpackDecor } from './decorFile.js';
import { classTable, decodeHeap, encodeHeap, HeapNames } from './heapCodec.js';

/** À changer quand la forme du fichier change. */
const FORMAT = 1;

const LAYERS = ['groundClass', 'roads', 'bridges', 'railways', 'waterSteps', 'buildings', 'streets', 'gardens', 'furniture'];

/** Mémoires de travail d'une couche, refaites à sa prochaine construction. */
const TRANSIENT = {
  groundClass: ['canvas', 'ctx', '_scratch', '_finishScratch', '_finisher', '_uploaded'],
  railways: ['_cut'],
  roads: ['_graphMemo', '_junctionMemo', '_network', '_moves', '_surface'],
  buildings: ['_surfaceAt', '_infill'],
};

const ENGINE_CLASSES = {
  CellMeshes, CombinedIndex, DecorLot, FabricIndex, JunctionAreas, LotList, LotMeshes, RoadIndex, RoofCut,
  TransportEarthworks, UrbanMask, VaultCovers, VergeStrips, WaterRelief,
};
const THREE_CLASSES = ['Vector2', 'Vector3', 'Vector4', 'Color', 'Matrix3', 'Matrix4', 'Box3', 'Sphere'];
/** Accélérateurs refaits à la demande, et leur état de départ. */
const DERIVED = {
  JunctionAreas: { _cells: () => null },
  WaterRelief: { axisCells: () => new WeakMap() },
};

/** Empreinte d'une donnée. Les nombres s'y arrondissent : d'un moteur JavaScript à l'autre, `Math.pow` diffère au dernier bit. */
function fingerprint(data) {
  const text = JSON.stringify(data, (key, value) => (typeof value === 'number' ? Number(value.toPrecision(6)) : value)) ?? '';
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(36);
}

/**
 * Ce dont un décor dépend, hors du lieu et du code. Le jeton d'une adresse n'y
 * compte pas, ni la date d'édition que portent celles des tuiles vectorielles :
 * de celles-ci, seul l'hôte.
 */
export function decorKey(composer) {
  const { bubble, vectorTiles, theme, furniture } = composer;
  const bare = (url) => String(url).split('?')[0];
  const host = (url) => String(url).replace(/^\w+:\/\//, '').split('/')[0].replace(/^tiles-[a-d]\./, 'tiles.');
  return JSON.stringify({
    format: FORMAT,
    theme: fingerprint(theme),
    relief: [bare(bubble.elevation.url), bubble.elevation.encoding, bubble.elevation.zoom],
    vector: vectorTiles ? [host(vectorTiles.templates[0]), vectorTiles.zoom] : null,
    bubble: [bubble.zoom, bubble.blockSize, bubble.segmentsByRing, bubble.verticalScale],
    reach: [bubble.reachMeters, bubble.detailRadiusMeters, composer._detailBudget].map(String),
    fountains: fingerprint(furniture._extraFountainsKey),
    region: fingerprint(composer.landscape?.region ?? null),
  });
}

function namesOf(composer, record) {
  const { THREE, bubble, root } = composer;
  const layers = LAYERS.filter((name) => composer[name]);
  const skip = new Map(Object.entries(TRANSIENT).map(([name, keys]) => [composer[name], Object.fromEntries(keys.map((key) => [key, true]))]));
  return new HeapNames({
    record, skip,
    classes: classTable({
      ...Object.fromEntries(Object.entries(ENGINE_CLASSES).map(([type, { prototype }]) => [type, { proto: prototype, derived: DERIVED[type] }])),
      ...Object.fromEntries(THREE_CLASSES.map((type) => [`three.${type}`, { proto: THREE[type].prototype }])),
    }),
    shared: [
      ['THREE', THREE], ['root', root], ['bubble', bubble], ['frame', bubble.frame], ['bubble.group', bubble.group], ['bubble.materials', bubble.materials],
      ['infra', composer._infra], ['sightline', composer.sightline], ['dropArray', dropArray], ['elevation', bubble.elevation],
    ],
    roots: [['theme', composer.theme], ...(composer.landscape?.region ? [['region', composer.landscape.region]] : []),
      ...layers.map((name) => [name, composer[name]]), ['lots', composer._lots]],
  });
}

/** Relève le monde neuf ; à appeler juste avant sa première construction. */
export const observeDecor = (composer) => namesOf(composer, true);

/** @returns {Uint8Array} Le décor que la construction vient de poser. */
export function captureDecor(composer, observed, { here, lng, lat }) {
  const { bubble, root } = composer;
  const layers = LAYERS.map((name) => composer[name]);
  const extra = {
    here: { x: here.x, z: here.z },
    budgetRadius: bubble._budgetRadius,
    seaDistance: composer.life._seaDistance ?? null,
    roofCut: bubble._roofCut, waterRelief: bubble._waterRelief,
    roadCut: bubble._roadCut, junctions: bubble._junctions, earthworks: bubble._earthworks,
    mouths: composer.bridges.tunnelMouths ?? [],
    shown: [],
  };
  // Les enfants de la racine appartiennent à toutes les couches : seuls comptent ceux des couches gardées.
  const others = ownedByOthers(composer, layers);
  extra.shown = root.children.filter((child) => !others.has(child));
  const meta = { key: decorKey(composer), lng, lat, tile: { ...bubble.centerTile } };
  return packDecor(meta, encodeHeap(observed, extra));
}

/** Enfants de la racine qu'une couche hors décor préparé a posés. */
function ownedByOthers(composer, layers) {
  const { root } = composer;
  const kept = new Set();
  const seen = new Set();
  const visit = (value, depth) => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (value.isObject3D) { if (value.parent === root) kept.add(value); return; }
    if (depth === 0 || ArrayBuffer.isView(value) || value.isMaterial || value.isTexture || value.isBufferGeometry || value === composer.bubble) return;
    for (const child of value instanceof Map ? value.values() : Object.values(value)) visit(child, depth - 1);
  };
  for (const layer of layers) visit(layer, 5);
  return new Set(root.children.filter((child) => !kept.has(child)));
}

/**
 * Verse un décor préparé dans un monde neuf, déjà centré, région connue.
 * @returns {{at: {x, z}, mouths: Array}|null} `null` si rien n'a été touché.
 */
export function installDecor(composer, bytes) {
  const { THREE, bubble, root, groundClass } = composer;
  let decoded;
  try {
    const { meta, flat } = unpackDecor(bytes);
    const key = decorKey(composer);
    if (meta.key !== key) throw new Error(`préparé pour d’autres réglages\n${meta.key}\n${key}`);
    const { x, y } = bubble.centerTile;
    if (meta.tile.x !== x || meta.tile.y !== y) throw new Error('préparé pour un autre lieu');
    const heap = namesOf(composer, false);
    heap.name((x, z) => bubble._sample(bubble.frame.origin.x + x / bubble.frame.scale, bubble.frame.origin.y + z / bubble.frame.scale, NaN), 'demElevationAt');
    decoded = decodeHeap(THREE, flat, heap);
  } catch (e) {
    console.warn('[world] décor préparé écarté :', e.message);
    return null;
  }
  const { extra, nodes, apply } = decoded;
  apply();
  for (const node of nodes) if (node.isObject3D && node.userData.drawn) drawAgain(THREE, node);
  const shown = new Set(extra.shown);
  for (const child of [...root.children]) if (shown.has(child)) shown.delete(child);
  for (const child of shown) root.add(child);

  bubble.setDetailBudgetRadius(extra.budgetRadius);
  if (extra.seaDistance !== null) composer.life.setSeaDistance(extra.seaDistance);
  bubble.setRoofCut(extra.roofCut);
  bubble.setWaterRelief(extra.waterRelief);
  groundClass.restored();
  bubble.materials.syncGroundClass();
  bubble.setRoadCut(extra.roadCut, extra.junctions, extra.earthworks);
  composer.roads._surface = bubble.surfaceGeneration;
  composer.buildings.labelAtlas.repaint();
  composer.furniture.labelAtlas.repaint();
  return { at: extra.here, mouths: extra.mouths };
}
