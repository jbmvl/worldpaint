import { finishGeneration } from './generationSteps.js';
/*
 * vectorTileSource — tuiles vectorielles chargées pour la bulle. Le chargement
 * est piloté par la bulle ; l'application fournit les URL, le zoom maximal et
 * peut partager son transport. Décodage par `vectorTile.js`, à la demande. Les marges des routes et
 * bâtiments sont retirées pour ne pas construire deux fois leurs surfaces.
 * Pendant une reconstruction du décor, chaque entité n'est décodée qu'une fois
 * et partagée entre ses lecteurs : un lecteur ne modifie jamais ce qu'il reçoit.
 */

import { VectorTile } from './vectorTile.js';
import { tileKey, fillTileUrl, tileXToLng, tileYToLat } from './tileMath.js';
import { tileRequest } from './tileRequest.js';
import { geometryInTile } from './tileGeometry.js';

/** Zoom visé. 14 est le maximum servi par la plupart des jeux OpenMapTiles. */
export const VECTOR_ZOOM = 14;

/** Entités écartées d'affilée entre deux étapes : quelques centièmes de milliseconde. */
const REJECTED_PER_STEP = 64;
/** Sommets rendus entre deux étapes : une étape traverse cinq générateurs, ce qu'un point ou une maison de cinq sommets ne vaut pas. */
const VERTICES_PER_STEP = 64;

function vertexCount(node) {
  if (typeof node[0] === 'number') return 1;
  if (typeof node[0]?.[0] === 'number') return node.length;
  let count = 1;
  for (const part of node) count += vertexCount(part);
  return count;
}

/**
 * Emprise géographique d'une tuile, en longitude/latitude. Sert à couper une
 * géométrie au bord exact de sa tuile (`core/tileGeometry.js`) et à reconnaître
 * les bords de découpe de ce qui a été coupé ainsi.
 *
 * @returns {{west:number, east:number, north:number, south:number}}
 */
export function tileBounds(x, y, z) {
  return {
    west: tileXToLng(x, z),
    east: tileXToLng(x + 1, z),
    north: tileYToLat(y, z),
    south: tileYToLat(y + 1, z),
  };
}

/**
 * Couvre un bloc de tuiles d'un zoom par les tuiles d'un zoom inférieur.
 *
 * @param {number} x    Abscisse de tuile au zoom `fromZoom`.
 * @param {number} y
 * @param {number} half Demi-côté du bloc, en tuiles du zoom `fromZoom`.
 * @param {number} fromZoom
 * @param {number} toZoom Zoom cible, inférieur ou égal.
 * @returns {Array<{x:number,y:number,z:number}>}
 */
export function coveringTiles(x, y, half, fromZoom, toZoom) {
  const zoom = Math.min(fromZoom, toZoom);
  const shift = fromZoom - zoom;
  const minX = (x - half) >> shift;
  const maxX = (x + half) >> shift;
  const minY = (y - half) >> shift;
  const maxY = (y + half) >> shift;
  const span = Math.pow(2, zoom);

  const out = [];
  for (let ty = minY; ty <= maxY; ty++) {
    if (ty < 0 || ty >= span) continue;
    for (let tx = minX; tx <= maxX; tx++) {
      out.push({ x: ((tx % span) + span) % span, y: ty, z: zoom });
    }
  }
  return out;
}

export class VectorTileSource {
  /**
   * @param {Object} options
   * @param {string[]} options.tiles   Gabarits d'URL.
   * @param {number} options.zoom      Zoom des tuiles à charger.
   * @param {number} [options.maxTiles] Cache LRU.
   * @param {Function} [options.fetchTile] Transport compatible fetch, partagé par l'application.
   * @param {number} [options.timeoutMs] Délai réseau maximal.
   */
  constructor({ tiles, zoom = VECTOR_ZOOM, maxTiles = 24, fetchTile = (...args) => fetch(...args), timeoutMs = 15000 }) {
    this.templates = tiles;
    this.zoom = zoom;
    this.maxTiles = maxTiles;
    /** @type {Map<string, Object|null>} tuiles décodées (null = indisponible) */
    this.tiles = new Map();
    this.pending = new Map();
    this._decoded = null;
    this.disposed = false;
    this.fetchTile = fetchTile;
    this.timeoutMs = timeoutMs;
    this._abort = new AbortController();
  }

  /** Charge une tuile. Résout `null` si elle est indisponible (trou toléré). */
  async load(x, y, signal) {
    if (this.disposed || signal?.aborted) return null;
    const key = tileKey(this.zoom, x, y);
    if (this.tiles.has(key)) {
      const cached = this.tiles.get(key);
      this.tiles.delete(key);
      this.tiles.set(key, cached);
      return cached;
    }
    if (this.pending.has(key)) return this.pending.get(key);

    const template = this.templates[Math.abs(x + y) % this.templates.length];
    const task = (async () => {
      const request = tileRequest({ signal, lifetime: this._abort.signal, timeoutMs: this.timeoutMs });
      try {
        const res = await this.fetchTile(fillTileUrl(template, this.zoom, x, y), {
          signal: request.signal,
          mode: 'cors',
          credentials: 'omit',
        });
        if (this.disposed || request.signal.aborted) return null;
        // 404 = tuile sans donnée, normal, mis en cache ; tout autre code est
        // un incident passager qu'on ne veut pas figer en cache.
        if (!res.ok) {
          if (res.status === 404) this._store(key, null);
          return null;
        }
        const buffer = await res.arrayBuffer();
        if (this.disposed) return null;
        const tile = new VectorTile(buffer);
        this._store(key, { tile, x, y, z: this.zoom });
        return this.tiles.get(key);
      } catch (e) {
        // Idem : une coupure réseau ne doit pas se graver dans le cache.
        if (e?.name !== 'AbortError') {
          console.warn('[vectorTiles] tuile indisponible', key, e?.message || e);
        }
        return null;
      } finally {
        request.release();
        this.pending.delete(key);
      }
    })();

    this.pending.set(key, task);
    return task;
  }

  /** Nombre de tuiles de la liste qui ne sont pas encore en cache. */
  missing(tiles) {
    let count = 0;
    for (const { x, y } of tiles) {
      if (!this.tiles.has(tileKey(this.zoom, x, y))) count++;
    }
    return count;
  }

  _store(key, value) {
    this.tiles.set(key, value);
    while (this.tiles.size > this.maxTiles) {
      const oldest = this.tiles.keys().next().value;
      this.tiles.delete(oldest);
    }
  }

  /**
   * Parcourt les entités d'une couche source, sur les tuiles données.
   * `callback(geometry, properties, bounds, id)` reçoit la géométrie en
   * longitude/latitude, l'emprise de la tuile d'origine et l'identifiant de l'entité
   * (le même d'une tuile à l'autre pour un polygone que le découpage a coupé).
   *
   * Routes et bâtiments sont limités à l’emprise de leur tuile. Les autres
   * couches conservent leur marge : leurs polygones sont coupés à cette marge,
   * pas sur le bord de la tuile, et `bounds` ne suffit pas à reconnaître la
   * coupe. `layers/tileEntities.js` recoud les morceaux de même identifiant.
   *
   * `keep(properties)`, s'il est donné, écarte une entité avant que sa
   * géométrie ne soit décodée : une couche `poi` de ville en compte des
   * dizaines de milliers, dont on ne garde que quelques classes. Il lit les
   * propriétés par leur nom, sans les énumérer, et ne dépend que d'elles : son
   * verdict est retenu tant que la tuile vit et que le même filtre revient.
   */
  forEachFeature(...args) { return finishGeneration(this.forEachFeatureSteps(...args)); }

  /**
   * Le temps d'une reconstruction du décor, chaque entité n'est décodée
   * qu'une fois : une dizaine de lecteurs parcourent les mêmes couches.
   * `endPass` rend la mémoire, rien ne survit à la passe. Les géométries et
   * propriétés sont alors partagées entre lecteurs : aucun ne doit les modifier.
   */
  beginPass() { this._decoded = new Map(); }

  endPass() { this._decoded = null; }

  *forEachFeatureSteps(sourceLayer, tiles, callback, keep = null) {
    const clipped = sourceLayer === 'transportation' || sourceLayer === 'building';
    for (const { x, y } of tiles) {
      const entry = this.tiles.get(tileKey(this.zoom, x, y));
      if (!entry) continue;
      const layer = entry.tile.layers?.[sourceLayer];
      if (!layer) continue;

      // Une seule emprise par tuile : la recalculer par entité coûterait deux
      // projections inverses sur des milliers d'appels.
      const bounds = tileBounds(entry.x, entry.y, entry.z);
      const slots = this._decoded ? decodedSlots(this._decoded, entry, sourceLayer, layer.length) : null;

      let rejected = 0;
      let vertices = 0;
      const known = keep && keptOf(layer, keep);
      const kept = keep && !known ? [] : null;
      const length = known ? known.length : layer.length;
      for (let k = 0; k < length; k++) {
        const i = known ? known[k] : k;
        let record = slots?.[i];
        let feature = null;
        if (!record) {
          try {
            feature = layer.feature(i);
          } catch (e) {
            continue;
          }
        }
        if (kept) {
          if (!keep((record ?? feature).properties)) {
            if (++rejected % REJECTED_PER_STEP === 0) yield;
            continue;
          }
          kept.push(i);
        }
        if (vertices >= VERTICES_PER_STEP) {
          vertices = 0;
          yield;
        }
        if (!record) {
          let geojson = null;
          try {
            geojson = feature.toGeoJSON(entry.x, entry.y, entry.z);
          } catch (e) { /* entité illisible : écartée */ }
          const geometry = geojson?.geometry
            ? (clipped ? geometryInTile(geojson.geometry, bounds) : geojson.geometry)
            : null;
          record = { properties: geojson?.properties ?? feature.properties, geometry, id: geojson?.id };
          // Seules les entités décodées sont gardées : celles qu'un filtre
          // écarte sont des milliers en ville, et les retenir coûte plus que les relire.
          if (slots) slots[i] = record;
        }
        if (!record.geometry) continue;
        vertices += vertexCount(record.geometry.coordinates);
        callback(record.geometry, record.properties, bounds, record.id);
      }
      if (kept) VERDICTS.get(layer).set(keep, Uint32Array.from(kept));
    }
  }

  /**
   * Tuiles en cache de la liste, telles que décodées (`{ tile, x, y, z }`) :
   * pour qui lit une couche en coordonnées de tuile, sans la convertir.
   */
  entriesOf(tiles) {
    const entries = [];
    for (const { x, y } of tiles) {
      const entry = this.tiles.get(tileKey(this.zoom, x, y));
      if (entry) entries.push(entry);
    }
    return entries;
  }

  dispose() {
    this.disposed = true;
    this._decoded = null;
    this._abort.abort();
    this.tiles.clear();
    this.pending.clear();
  }
}

/** Couche de tuile → filtre → rangs gardés. Faible des deux côtés : part avec la tuile, ou avec un filtre de passage. */
const VERDICTS = new WeakMap();

function keptOf(layer, keep) {
  if (!VERDICTS.has(layer)) VERDICTS.set(layer, new WeakMap());
  return VERDICTS.get(layer).get(keep);
}

function decodedSlots(decoded, entry, sourceLayer, length) {
  let layers = decoded.get(entry);
  if (!layers) decoded.set(entry, layers = new Map());
  let slots = layers.get(sourceLayer);
  if (!slots) layers.set(sourceLayer, slots = new Array(length));
  return slots;
}
