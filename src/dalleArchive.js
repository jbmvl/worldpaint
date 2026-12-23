/**
 * Une dalle finie, gardée puis relue : ce que `core/graphCodec.js` ne peut pas
 * savoir — quelles classes du moteur elle contient, ce qui y est partagé avec
 * le reste du monde, et ce dont elle dépend.
 *
 * Une dalle ne dépend que du lieu, des données, du thème et du code. Les trois
 * premiers se lisent ici ; le code, lui, ne se lit pas : l'application donne
 * une `version` et la change avec sa publication, sans quoi une ancienne
 * fabrication resterait à l'image.
 */
import { Dalle } from './core/dalles.js';
import { decodeSteps, encodeSteps } from './core/graphCodec.js';
import { DalleStore, fingerprint } from './core/dalleStore.js';
import { CellMeshes } from './layers/cellMeshes.js';
import { dropArray } from './layers/facetBuffers.js';
import { CombinedIndex, RoadIndex } from './layers/roadGraph.js';
import { JunctionAreas } from './layers/roadJunctions.js';
import { FabricIndex, UrbanMask } from './layers/settlement.js';
import { VergeStrips } from './layers/vergeStrips.js';
import { RoofCut } from './terrain/roofCut.js';
import { TransportEarthworks, VaultCovers } from './terrain/transportEarthworks.js';
import { WaterRelief } from './terrain/waterRelief.js';

/** Classes du moteur qu'une dalle finie contient, sous un nom que la minification ne change pas. */
const CLASSES = {
  CellMeshes, CombinedIndex, Dalle, FabricIndex, JunctionAreas, RoadIndex, RoofCut,
  TransportEarthworks, UrbanMask, VaultCovers, VergeStrips, WaterRelief,
};

/** Accélérateurs que ces classes refont à la demande, et leur état de départ. */
const DERIVED = {
  JunctionAreas: { _cells: () => null },
  WaterRelief: { axisCells: () => new WeakMap() },
};

/** Profondeur à laquelle les couches rangent leurs matières. */
const LAYER_DEPTH = 5;

function nameTree(names, value, path, { depth = Infinity, accepts = () => true, seen = new Set() } = {}) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function') || seen.has(value)) return;
  seen.add(value);
  if (accepts(value) && !names.has(value)) names.set(value, path);
  if (depth === 0 || typeof value === 'function' || ArrayBuffer.isView(value) || value.isMaterial || value.isTexture || value.isObject3D) return;
  const entries = value instanceof Map
    ? [...value].filter(([key]) => typeof key !== 'object')
    : Object.keys(value).map((key) => [key, value[key]]);
  for (const [key, child] of entries) nameTree(names, child, `${path}.${key}`, { depth: depth - 1, accepts, seen });
}

const isShared = (value) => value.isMaterial || value.isTexture || typeof value === 'function';

export class DalleArchive {
  /**
   * @param {Object} options
   * @param {Object} options.THREE
   * @param {string} options.version Version de l'application.
   * @param {Object} options.context Réglages du monde qui changent une dalle.
   */
  constructor({ THREE, version, context }) {
    this.THREE = THREE;
    this.version = version;
    this.context = context;
    this.store = new DalleStore();
    this._prints = new WeakMap();
  }

  _printOf(object) {
    if (!object) return '';
    let print = this._prints.get(object);
    if (!print) this._prints.set(object, print = fingerprint(JSON.stringify(object)));
    return print;
  }

  _key({ dalle, near, source, region, world }) {
    const { bubble, theme, layers } = world;
    const { origin, scale } = bubble.frame;
    return [
      dalle.key, near ? 'proche' : 'lointain', this.version,
      fingerprint(JSON.stringify([
        this.context, source.templates, source.zoom, bubble.elevation._sources.list, bubble.verticalScale,
        origin.x, origin.y, scale, layers.furniture._extraFountainsKey,
      ])),
      this._printOf(theme), this._printOf(region),
    ].join('|');
  }

  /** Ce qu'une dalle partage avec le monde, et qui se retrouve par son nom. */
  _names(world, own) {
    const names = new Map([
      [this.THREE, 'THREE'], [world.bubble, 'bubble'], [world.bubble.frame, 'frame'],
      [world.groundClass, 'groundClass'], [world.root, 'root'],
      [world.layers.buildings.labelAtlas, 'labels'], [dropArray, 'dropArray'],
      ...Object.entries(own).map(([key, value]) => [value, key]),
    ]);
    nameTree(names, world.theme, 'theme');
    for (const [key, layer] of Object.entries(world.layers)) {
      nameTree(names, layer, key, { depth: LAYER_DEPTH, accepts: isShared });
    }
    return names;
  }

  _classes(world) {
    return [
      ...Object.entries(CLASSES).map(([type, { prototype }]) => ({ type, proto: prototype, derived: DERIVED[type] })),
      ...Object.entries(world.layers).map(([name, layer]) => ({ type: `couche ${name}`, proto: layer })),
    ];
  }

  /** Dalle gardée, à plat ; `null` si rien ne correspond. */
  find(ask) {
    return this.store.get(this._key(ask));
  }

  async keep(world, content, elevationAt, source, region, run) {
    // Il lui manque une donnée qui peut arriver plus tard : elle n'est pas finie.
    if (content.missing > 0 || content.reliefMissing.length) return;
    const { dalle, near, ground, group, roads, railways, bridges, streets, gardens, buildings, lot, linear } = content;
    const parts = {
      group, roads, railways, bridges, streets, gardens, buildings, lot, linear,
      cuts: {
        roofCut: ground._roofCut, waterRelief: ground._waterRelief,
        roadIndex: ground._roadCut, junctions: ground._junctions, earthworks: ground._earthworks,
      },
    };
    const options = { names: this._names(world, { ground, dalle, elevationAt }), classes: new Map(this._classes(world).map((known) => [known.proto, known])) };
    let flat = null;
    try {
      await run('archivage', (function* () { flat = yield* encodeSteps(parts, options); })());
      if (flat) this.store.put(this._key({ dalle, near, source, region, world }), flat);
    } catch (e) {
      console.warn('[world] dalle non gardée', e.message);
    }
  }

  async revive(world, flat, own, run) {
    const options = {
      THREE: this.THREE,
      named: new Map([...this._names(world, own)].map(([object, name]) => [name, object])),
      protos: new Map(this._classes(world).map((known) => [known.type, known])),
    };
    let parts = null;
    try {
      if (!await run('relecture', (function* () { parts = yield* decodeSteps(flat, options); })())) return null;
      return parts;
    } catch (e) {
      console.warn('[world] dalle gardée illisible', e.message);
      return null;
    }
  }

  dispose() {
    this.store.close();
  }
}
