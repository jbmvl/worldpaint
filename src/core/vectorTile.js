/*
 * vectorTile — lecture d'une tuile vectorielle (Mapbox Vector Tile 2.1).
 *
 * Une ville compte des milliers de lieux dont on ne garde que quelques-uns, et
 * des centaines de milliers de sommets de bâti. Rien n'est donc décodé d'avance :
 * à l'ouverture, une couche ne relève que des positions dans les octets ; un mot
 * n'est lu que si on le demande ; les sommets d'une entité passent par un tampon
 * commun, sans objet par sommet, avant de devenir des longitudes et latitudes.
 */
import { PbfReader } from 'pbf';

const POINT = 1, LINE = 2, POLYGON = 3;

/** Rang de chaque nom de propriété rencontré, commun à toutes les tuiles. */
const nameRanks = new Map();

/**
 * Propriétés d'une entité lues dans la tuile au moment où on les nomme : un
 * filtre en regarde une ou deux et écarte presque tout. Se lit par nom
 * (`tags.class`), ne s'énumère pas ; `toGeoJSON` rend l'objet complet.
 */
class Tags {
  constructor(layer, at, end) {
    this._layer = layer;
    this._at = at;
    this._end = end;
  }
}
Object.setPrototypeOf(Tags.prototype, null);

function rankOf(name) {
  let rank = nameRanks.get(name);
  if (rank === undefined) {
    nameRanks.set(name, rank = nameRanks.size);
    Object.defineProperty(Tags.prototype, name, { get() { return tagValue(this, rank); } });
  }
  return rank;
}

function tagValue({ _layer: layer, _at, _end }, rank) {
  const { _pbf: pbf, _ranks: ranks } = layer;
  // Un filtre nomme des propriétés que la couche n'a pas : rien à relire.
  if (!layer._named[rank]) return undefined;
  let found = -1;
  pbf.pos = _at;
  while (pbf.pos < _end) {
    const key = pbf.readVarint();
    const value = pbf.readVarint();
    if (ranks[key] === rank) found = value;
  }
  return found < 0 ? undefined : layer._value(found);
}

/** Sommets de la dernière entité lue, en unités de tuile. Voir `VectorTileFeature.readRings`. */
const rings = { points: new Int32Array(8192), starts: new Int32Array(256), count: 0 };

function grow(array) {
  const larger = new array.constructor(array.length * 2);
  larger.set(array);
  return larger;
}

/** Latitude de chaque rangée de la dernière tuile lue, calculée à la première demande : un même rang sert des dizaines de fois. */
const ROW_MARGIN = 256;
const rows = { y0: NaN, size: NaN, lat: new Float64Array(4096 + 2 * ROW_MARGIN) };

const latitude = (y, size) => 360 / Math.PI * Math.atan(Math.exp((1 - y * 2 / size) * Math.PI)) - 90;

class VectorTileFeature {
  constructor(layer, at) {
    const pbf = layer._pbf;
    this._layer = layer;
    this._pbf = pbf;
    /** Position de la géométrie dans la tuile, ou -1. */
    this._geometry = -1;
    this._tags = 0;
    this._tagsEnd = 0;
    this.id = undefined;
    this.type = 0;
    pbf.pos = at;
    const end = pbf.readVarint() + pbf.pos;
    while (pbf.pos < end) {
      const tag = pbf.readVarint();
      if (tag === 8) this.id = pbf.readVarint();
      else if (tag === 18) {
        this._tagsEnd = pbf.readVarint() + pbf.pos;
        this._tags = pbf.pos;
        pbf.pos = this._tagsEnd;
      } else if (tag === 24) this.type = pbf.readVarint();
      else if (tag === 34) {
        this._geometry = pbf.pos;
        pbf.skip(tag);
      } else pbf.skip(tag);
    }
  }

  get extent() { return this._layer.extent; }

  get properties() { return new Tags(this._layer, this._tags, this._tagsEnd); }

  /**
   * Anneaux, traits ou points de l'entité, en unités de tuile : l'anneau `r`
   * tient dans `points` (x, y alternés) de `starts[r]` à `starts[r + 1]`, et un
   * anneau fermé répète son premier sommet. Le tampon est commun : valable
   * jusqu'à la prochaine lecture.
   *
   * @returns {{points: Int32Array, starts: Int32Array, count: number}}
   */
  readRings() {
    if (this._geometry < 0) throw new Error('entité sans géométrie');
    const pbf = this._pbf, bytes = pbf.buf;
    pbf.pos = this._geometry;
    const end = pbf.readVarint() + pbf.pos;
    let { points, starts } = rings;
    let count = 0, n = 0, x = 0, y = 0, pos = pbf.pos;
    while (pos < end) {
      pbf.pos = pos;
      const header = pbf.readVarint();
      pos = pbf.pos;
      const command = header & 7;
      const length = header >> 3;
      if (length <= 0) continue;
      if (command === 7) {
        for (let k = 0; k < length && count; k++) {
          if (n + 2 > points.length) points = rings.points = grow(points);
          points[n] = points[starts[count - 1]];
          points[n + 1] = points[starts[count - 1] + 1];
          n += 2;
        }
        continue;
      }
      if (command !== 1 && command !== 2) throw new Error(`commande inconnue ${command}`);
      while (n + 2 * length > points.length) points = rings.points = grow(points);
      for (let k = 0; k < length && pos < end; k++) {
        // Un écart entre deux sommets tient presque toujours sur un ou deux octets.
        let v = bytes[pos++];
        if (v > 127) {
          const next = bytes[pos++];
          if (next < 128) v = (v & 127) | (next << 7);
          else { pbf.pos = pos - 2; v = pbf.readVarint(); pos = pbf.pos; }
        }
        x += (v >>> 1) ^ -(v & 1);
        v = bytes[pos++];
        if (v > 127) {
          const next = bytes[pos++];
          if (next < 128) v = (v & 127) | (next << 7);
          else { pbf.pos = pos - 2; v = pbf.readVarint(); pos = pbf.pos; }
        }
        y += (v >>> 1) ^ -(v & 1);
        if (command === 1) {
          if (count + 2 > starts.length) starts = rings.starts = grow(starts);
          starts[count++] = n;
        } else if (!count) continue;
        points[n++] = x;
        points[n++] = y;
      }
    }
    starts[count] = n;
    rings.count = count;
    return rings;
  }

  /** L'entité en GeoJSON, en longitude/latitude, pour la tuile `x`, `y`, `z`. */
  toGeoJSON(x, y, z) {
    const { extent } = this;
    const { points, starts, count } = this.readRings();
    const size = extent * Math.pow(2, z);
    const x0 = extent * x, y0 = extent * y;
    if (rows.y0 !== y0 || rows.size !== size) {
      rows.y0 = y0;
      rows.size = size;
      rows.lat.fill(NaN);
    }
    const { lat } = rows;

    const vertex = (i) => {
      const row = points[i + 1] + ROW_MARGIN;
      let north;
      if (row >= 0 && row < lat.length) {
        north = lat[row];
        if (north !== north) north = lat[row] = latitude(points[i + 1] + y0, size);
      } else north = latitude(points[i + 1] + y0, size);
      return [(points[i] + x0) * 360 / size - 180, north];
    };
    const line = (r) => {
      const from = starts[r], length = (starts[r + 1] - from) / 2;
      const out = new Array(length);
      for (let k = 0; k < length; k++) out[k] = vertex(from + 2 * k);
      return out;
    };

    const parts = [];
    let name;
    if (this.type === POINT) {
      name = 'Point';
      for (let r = 0; r < count; r++) parts.push(vertex(starts[r]));
    } else if (this.type === LINE) {
      name = 'LineString';
      for (let r = 0; r < count; r++) parts.push(line(r));
    } else if (this.type === POLYGON) {
      name = 'Polygon';
      if (count <= 1) parts.push(count ? [line(0)] : []);
      else {
        // Le premier anneau d'aire non nulle donne le sens des contours ; les
        // anneaux de sens contraire sont les trous du contour qui précède.
        let outward = 0;
        for (let r = 0; r < count; r++) {
          const turn = Math.sign(signedArea(points, starts[r], starts[r + 1]));
          if (turn === 0) continue;
          if (outward === 0) outward = turn;
          if (turn === outward) parts.push([line(r)]);
          else parts[parts.length - 1].push(line(r));
        }
      }
    } else throw new Error('type d’entité inconnu');

    const feature = {
      type: 'Feature',
      geometry: parts.length === 1
        ? { type: name, coordinates: parts[0] }
        : { type: `Multi${name}`, coordinates: parts },
      properties: this._layer._properties(this._tags, this._tagsEnd),
    };
    if (this.id != null) feature.id = this.id;
    return feature;
  }
}

function signedArea(points, from, to) {
  let sum = 0;
  for (let i = from, j = to - 2; i < to; j = i, i += 2) {
    sum += (points[j] - points[i]) * (points[i + 1] + points[j + 1]);
  }
  return sum;
}

class VectorTileLayer {
  constructor(pbf, end) {
    this.name = '';
    this.extent = 4096;
    this._pbf = pbf;
    /** Noms des propriétés, et leur rang commun aux tuiles (`rankOf`). */
    this._keys = [];
    this._ranks = [];
    /** Valeurs déjà lues ; les autres attendent à leur position. */
    this._values = [];
    const features = [], values = [];
    while (pbf.pos < end) {
      const tag = pbf.readVarint();
      if (tag === 10) this.name = pbf.readString();
      else if (tag === 26) this._keys.push(pbf.readString());
      else if (tag === 40) this.extent = pbf.readVarint();
      else {
        if (tag === 18) features.push(pbf.pos);
        else if (tag === 34) values.push(pbf.pos);
        pbf.skip(tag);
      }
    }
    this._features = Uint32Array.from(features);
    this._valuesAt = Uint32Array.from(values);
    this.length = features.length;
    for (const key of this._keys) this._ranks.push(rankOf(key));
    /** Vrai au rang de chaque nom que porte la couche. */
    this._named = new Uint8Array(nameRanks.size);
    for (const rank of this._ranks) this._named[rank] = 1;
  }

  /** @param {number} i */
  feature(i) {
    if (!(i >= 0 && i < this.length)) throw new Error('entité hors de la couche');
    return new VectorTileFeature(this, this._features[i]);
  }

  /** Valeur de rang `i` ; déplace la lecture. */
  _value(i) {
    let value = this._values[i];
    if (value === undefined && i < this._valuesAt.length) {
      this._pbf.pos = this._valuesAt[i];
      this._values[i] = value = readValue(this._pbf);
    }
    return value;
  }

  /** Propriétés complètes, sans prototype : une clé `constructor` n'y désigne rien d'autre qu'elle-même. */
  _properties(at, end) {
    const properties = Object.create(null);
    const pbf = this._pbf;
    for (let pos = at; pos < end;) {
      pbf.pos = pos;
      const key = pbf.readVarint();
      const value = pbf.readVarint();
      pos = pbf.pos;
      properties[this._keys[key]] = this._value(value);
    }
    return properties;
  }
}

function readValue(pbf) {
  let value;
  const end = pbf.readVarint() + pbf.pos;
  while (pbf.pos < end) {
    const tag = pbf.readVarint();
    if (tag === 10) value = pbf.readString();
    else if (tag === 21) value = pbf.readFloat();
    else if (tag === 25) value = pbf.readDouble();
    else if (tag === 32) value = pbf.readVarint(true);
    else if (tag === 40) value = pbf.readVarint();
    else if (tag === 48) value = pbf.readSVarint();
    else if (tag === 56) value = pbf.readBoolean();
    else pbf.skip(tag);
  }
  return value;
}

export class VectorTile {
  /** @param {ArrayBuffer} buffer Gardé tel quel : la tuile y lit à la demande. */
  constructor(buffer) {
    const pbf = new PbfReader(new Uint8Array(buffer));
    /** @type {Record<string, VectorTileLayer>} Couches non vides, par nom. */
    this.layers = Object.create(null);
    while (pbf.pos < pbf.length) {
      const tag = pbf.readVarint();
      if (tag === 26) {
        const layer = new VectorTileLayer(pbf, pbf.readVarint() + pbf.pos);
        if (layer.length) this.layers[layer.name] = layer;
      } else pbf.skip(tag);
    }
  }
}
