/**
 * Les tampons des maillages fusionnés à facettes (bâti, fenêtres, jardins,
 * voirie de rue) : ce qu'ils pèsent pendant qu'on les remplit, et une fois en
 * scène.
 *
 * Cinq décisions à ne pas défaire :
 *
 * - **on accumule dans le format final.** Un million de sommets poussés dans
 *   des tableaux JS coûte huit octets par nombre, puis une copie : c'est ce
 *   pic, pas ce qui reste en scène, qui fait tuer l'onglet sur un téléphone ;
 * - **normale sur un octet signé, couleur sur seize bits.** Une normale de
 *   facette tolère 1/127 ; une couleur linéaire sombre, non — sur huit bits,
 *   le pas vaut un cinquième d'une teinte à 0,02 ;
 * - **la copie côté page est rendue après l'envoi au GPU.** Personne ne relit
 *   ces maillages : ni lancer de rayon, ni couche. Un maillage qu'on relit
 *   (le terrain, l'herbe) ne passe pas par `releaseAfterUpload` ;
 * - **un pan s'écrit déjà indexé** (`pushFacetPan`) : quatre sommets et six
 *   indices, chaque teinte encodée une fois. Ce qui arrive en triangles bruts
 *   (toits, kits) est apparié sur place dès le pan suivant (`settleFacets`),
 *   pour que le tampon ne porte jamais les sommets en double ;
 * - **un tampon se taille sur la construction précédente.** Grandir par
 *   doublement laisse une copie à chaque palier, et le ramasse-miettes ne les
 *   rend pas avant la fin de la reconstruction.
 */
import { finishGeneration } from '../core/generationSteps.js';
import { geometryBoundsSteps } from './profileGeometry.js';

const NORMAL_SCALE = 127;
const COLOR_SCALE = 65535;
const VERTICES_PER_STEP = 4096;
// Marge sur la longueur attendue : d'un pas de l'observateur à l'autre, un maillage change peu.
const HEADROOM = 1.125;
// Sommets communs à deux triangles, le temps d'une comparaison.
const SHARED = [0, 0, 0];

/** Tableau typé qui grandit, avec le `push` et le `length` d'un tableau. */
export class GrowingArray {
  /**
   * @param {Function} Type Constructeur du tableau typé.
   * @param {number} [scale] Facteur d'encodage d'une valeur normalisée ; 0 : valeur brute.
   * @param {number} [expected] Longueur attendue, celle de la construction précédente.
   */
  constructor(Type, scale = 0, expected = 0) {
    this.Type = Type;
    this.scale = scale;
    this.data = new Type(Math.max(4096, Math.ceil(expected * HEADROOM)));
    this.length = 0;
    this._min = scale && Type === Int8Array ? -scale : 0;
  }

  /** Garantit la place de `extra` valeurs de plus. */
  reserve(extra) {
    const needed = this.length + extra;
    if (needed <= this.data.length) return;
    const grown = new this.Type(Math.max(needed, this.data.length * 2));
    grown.set(this.data.subarray(0, this.length));
    this.data = grown;
  }

  /**
   * Ajoute les `count` premières valeurs d'un tableau. Un seul appel pour un
   * pan entier : chaque appel de `push` non incorporé emballe ses nombres.
   */
  pushFrom(values, count = values.length) {
    this.reserve(count);
    const { data, scale } = this;
    let at = this.length;
    if (scale === 0) {
      for (let i = 0; i < count; i++) data[at++] = values[i];
    } else {
      const min = this._min;
      for (let i = 0; i < count; i++) {
        const v = Math.round(values[i] * scale);
        data[at++] = v < min ? min : v > scale ? scale : v;
      }
    }
    this.length = at;
  }

  push() {
    // `arguments`, pas un paramètre de reste : celui-ci alloue un tableau par appel.
    const values = arguments;
    this.reserve(values.length);
    const { data, scale } = this;
    let at = this.length;
    if (scale === 0) {
      for (let i = 0; i < values.length; i++) data[at++] = values[i];
    } else {
      const min = this._min;
      for (let i = 0; i < values.length; i++) {
        const v = Math.round(values[i] * scale);
        data[at++] = v < min ? min : v > scale ? scale : v;
      }
    }
    this.length = at;
  }
}

/** Verse `count` valeurs dans un `GrowingArray`, ou dans un tableau ordinaire. */
export function pushValues(target, values, count = values.length) {
  if (target.pushFrom) target.pushFrom(values, count);
  else for (let i = 0; i < count; i++) target.push(values[i]);
}

/**
 * Accumulateur d'un maillage à facettes : positions, normales et couleurs, trois nombres par sommet.
 * Les triangles bruts se poussent sommet par sommet dans ces trois tableaux ; un pan, par `pushFacetPan`.
 *
 * @param {{positions:number, indices:number}|null} [expected] Longueurs de la construction précédente (`facetBufferSize`).
 */
export function createFacetBuffer(expected = null) {
  const values = expected?.positions ?? 0;
  return {
    positions: new GrowingArray(Float32Array, 0, values),
    normals: new GrowingArray(Int8Array, NORMAL_SCALE, values),
    colors: new GrowingArray(Uint16Array, COLOR_SCALE, values),
    indices: new GrowingArray(Uint32Array, 0, expected?.indices ?? 0),
    // Premier sommet pas encore indexé : au-delà, des triangles bruts.
    settled: 0,
  };
}

/** Ce que `createFacetBuffer` attend pour tailler la construction suivante. */
export function facetBufferSize(buffer) {
  return { positions: buffer.positions.length, indices: buffer.indices.length };
}

function tone(value) {
  const v = Math.round(value * COLOR_SCALE);
  return v < 0 ? 0 : v > COLOR_SCALE ? COLOR_SCALE : v;
}

function axis(value) {
  const v = Math.round(value * NORMAL_SCALE);
  return v < -NORMAL_SCALE ? -NORMAL_SCALE : v > NORMAL_SCALE ? NORMAL_SCALE : v;
}

/**
 * Pose un pan déjà indexé : les triangles 0-1-2 et 0-3-1 des quatre coins de
 * `corners` (douze nombres). Les coins 1 et 3 prennent la teinte `high`, les
 * deux autres `low`.
 */
export function pushFacetPan(buffer, corners, nx, ny, nz, low, high) {
  const { positions, normals, colors, indices } = buffer;
  if (buffer.settled * 3 < positions.length) settleFacets(buffer);
  positions.reserve(12);
  normals.reserve(12);
  colors.reserve(12);
  indices.reserve(6);
  let at = positions.length;
  const base = at / 3;
  const p = positions.data, n = normals.data, c = colors.data, index = indices.data;
  for (let i = 0; i < 12; i++) p[at + i] = corners[i];
  const x = axis(nx), y = axis(ny), z = axis(nz);
  const lr = tone(low[0]), lg = tone(low[1]), lb = tone(low[2]);
  const same = low === high;
  const hr = same ? lr : tone(high[0]), hg = same ? lg : tone(high[1]), hb = same ? lb : tone(high[2]);
  for (let v = 0; v < 4; v++, at += 3) {
    n[at] = x; n[at + 1] = y; n[at + 2] = z;
    const top = (v & 1) === 1;
    c[at] = top ? hr : lr; c[at + 1] = top ? hg : lg; c[at + 2] = top ? hb : lb;
  }
  positions.length = normals.length = colors.length = at;
  buffer.settled = base + 4;
  const i = indices.length;
  index[i] = base; index[i + 1] = base + 1; index[i + 2] = base + 2;
  index[i + 3] = base; index[i + 4] = base + 3; index[i + 5] = base + 1;
  indices.length = i + 6;
}

/**
 * Réserve indexée d'un maillage de sections balayées (`createProfileBuffer`),
 * au format final. Les couches y versent leur accumulateur par lots : les
 * fonctions de `ribbonGeometry` relisent le leur par indice, ce qu'un tableau
 * typé qui grandit ne permet pas, mais un lot reste petit.
 *
 * @param {{positions:{length:number}, indices:{length:number}}|null} [previous] Réserve de la construction précédente.
 * @param {Object} [options]
 * @param {{attribute:string, fallback:number[]}} [options.marks] Repère de trois nombres par
 *        sommet, versé depuis `buffer.marks` et publié sous le nom `attribute` ; `fallback`
 *        pour les sommets qui n'en portent pas.
 */
export function createProfileStore(previous = null, { marks = null } = {}) {
  const values = previous?.positions.length ?? 0;
  return {
    positions: new GrowingArray(Float32Array, 0, values),
    colors: new GrowingArray(Uint16Array, COLOR_SCALE, values),
    indices: new GrowingArray(Uint32Array, 0, previous?.indices.length ?? 0),
    ...(marks ? { marks: new GrowingArray(Float32Array, 0, values), markAttribute: marks.attribute, markFallback: marks.fallback } : {}),
  };
}

/** Teinte encodée d'une réserve : arrondie en flottant simple d'abord, elle ne dépend pas du lot. */
export function profileTone(value) {
  const v = Math.round(Math.fround(value) * COLOR_SCALE);
  return v < 0 ? 0 : v > COLOR_SCALE ? COLOR_SCALE : v;
}

/**
 * Verse un accumulateur de sections dans la réserve, et le vide. Une réserve
 * à repères prend ceux de `buffer.marks`, rangés comme ses sommets, et
 * `markFallback` pour les sommets qui suivent.
 */
export function drainProfileBuffer(store, buffer) {
  const { positions, colors, indices } = buffer;
  const base = store.positions.length / 3;
  if (store.marks) {
    const marks = buffer.marks || [];
    const own = Math.min(marks.length, positions.length);
    store.marks.reserve(positions.length);
    store.marks.data.set(own === marks.length ? marks : marks.slice(0, own), store.marks.length);
    store.marks.length += own;
    const [a, b, c] = store.markFallback;
    for (let i = own; i < positions.length; i += 3) store.marks.push(a, b, c);
    if (buffer.marks) buffer.marks.length = 0;
  }
  store.positions.reserve(positions.length);
  store.positions.data.set(positions, store.positions.length);
  store.positions.length += positions.length;
  store.colors.reserve(colors.length);
  const tones = store.colors.data;
  let at = store.colors.length;
  for (let i = 0; i < colors.length; i++) tones[at++] = profileTone(colors[i]);
  store.colors.length = at;
  store.indices.reserve(indices.length);
  const index = store.indices.data;
  at = store.indices.length;
  for (let i = 0; i < indices.length; i++) index[at++] = base + indices[i];
  store.indices.length = at;
  positions.length = 0;
  colors.length = 0;
  indices.length = 0;
}

/** La géométrie d'une réserve de `createProfileStore`, normales lissées ; `null` si elle est vide. */
export function profileStoreGeometry(THREE, store) {
  if (store.positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(store.positions.data.subarray(0, store.positions.length), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(store.colors.data.subarray(0, store.colors.length), 3, true));
  const index = store.indices.data.subarray(0, store.indices.length);
  geometry.setIndex(new THREE.BufferAttribute(store.positions.length / 3 > 65535 ? index : Uint16Array.from(index), 1));
  geometry.computeVertexNormals();
  geometry.setAttribute('normal', encoded(THREE, geometry.attributes.normal, Int8Array, NORMAL_SCALE));
  geometry.computeBoundingSphere();
  return releaseAfterUpload(geometry);
}

function sameVertex(positions, normals, colors, a, b) {
  for (let k = 0; k < 3; k++) {
    if (positions[a * 3 + k] !== positions[b * 3 + k] || normals[a * 3 + k] !== normals[b * 3 + k] ||
      colors[a * 3 + k] !== colors[b * 3 + k]) return false;
  }
  return true;
}

function moveVertex(positions, normals, colors, from, to) {
  if (from === to) return;
  for (let k = 0; k < 3; k++) {
    positions[to * 3 + k] = positions[from * 3 + k];
    normals[to * 3 + k] = normals[from * 3 + k];
    colors[to * 3 + k] = colors[from * 3 + k];
  }
}

/**
 * Indexe sur place les triangles bruts d'un accumulateur : deux triangles
 * consécutifs qui partagent une arête gardent quatre sommets au lieu de six.
 * L'ordre des triangles ne change pas. À appeler avant de relever une longueur
 * qui doit rester vraie une fois l'accumulateur indexé.
 */
export function settleFacets(buffer) {
  finishGeneration(settleFacetsSteps(buffer));
}

function* settleFacetsSteps(buffer) {
  const vertexCount = Math.floor(buffer.positions.length / 3);
  let written = buffer.settled;
  let read = written;
  if (read >= vertexCount) return;
  buffer.indices.reserve(vertexCount - read);
  const positions = buffer.positions.data;
  const normals = buffer.normals.data;
  const colors = buffer.colors.data;
  const index = buffer.indices.data;
  let k = buffer.indices.length;
  let pause = read + VERTICES_PER_STEP;
  while (read + 2 < vertexCount) {
    if (read >= pause) {
      pause = read + VERTICES_PER_STEP;
      yield;
    }
    let matches = 0;
    if (read + 5 < vertexCount) {
      for (let b = 0; b < 3; b++) {
        SHARED[b] = -1;
        for (let a = 0; a < 3 && SHARED[b] < 0; a++) {
          if (sameVertex(positions, normals, colors, read + a, read + 3 + b)) SHARED[b] = a;
        }
        if (SHARED[b] >= 0) matches++;
      }
    }
    for (let a = 0; a < 3; a++) {
      moveVertex(positions, normals, colors, read + a, written + a);
      index[k++] = written + a;
    }
    if (matches !== 2) {
      written += 3;
      read += 3;
      continue;
    }
    for (let b = 0; b < 3; b++) {
      if (SHARED[b] >= 0) {
        index[k++] = written + SHARED[b];
      } else {
        moveVertex(positions, normals, colors, read + 3 + b, written + 3);
        index[k++] = written + 3;
      }
    }
    written += 4;
    read += 6;
  }
  buffer.indices.length = k;
  buffer.positions.length = buffer.normals.length = buffer.colors.length = written * 3;
  buffer.settled = written;
}

/** La géométrie indexée d'un accumulateur de `createFacetBuffer`, sphère englobante calculée. */
export function facetGeometry(THREE, buffer) {
  return finishGeneration(facetGeometrySteps(THREE, buffer));
}

/** `facetGeometry` par lots. `bounds: false` : l'appelant range par cases, qui ont chacune leur sphère. */
export function* facetGeometrySteps(THREE, buffer, { bounds = true } = {}) {
  yield* settleFacetsSteps(buffer);
  const { positions, normals, colors, indices } = buffer;
  const index = indices.data.subarray(0, indices.length);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions.data.subarray(0, positions.length), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals.data.subarray(0, normals.length), 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors.data.subarray(0, colors.length), 3, true));
  geometry.setIndex(new THREE.BufferAttribute(positions.length / 3 > 65535 ? index : Uint16Array.from(index), 1));
  if (bounds) yield* geometryBoundsSteps(THREE, geometry);
  return releaseAfterUpload(geometry, { bounds });
}

/**
 * Resserre une géométrie colorée faite ailleurs, comme celles d'ici : normale
 * sur un octet, couleur sur seize bits tant qu'elle tient dans [0, 1], copie
 * rendue après l'envoi au GPU.
 */
export function packColoredGeometry(THREE, geometry) {
  const { normal, color } = geometry.attributes;
  if (normal) geometry.setAttribute('normal', encoded(THREE, normal, Int8Array, NORMAL_SCALE));
  if (color && color.array.every((v) => v >= 0 && v <= 1)) geometry.setAttribute('color', encoded(THREE, color, Uint16Array, COLOR_SCALE));
  return releaseAfterUpload(geometry);
}

function encoded(THREE, attribute, Type, scale) {
  const source = attribute.array;
  const min = Type === Int8Array ? -scale : 0;
  const array = new Type(source.length);
  for (let i = 0; i < source.length; i++) {
    const v = Math.round(source[i] * scale);
    array[i] = v < min ? min : v > scale ? scale : v;
  }
  return new THREE.BufferAttribute(array, attribute.itemSize, true);
}

export function dropArray() {
  this.array = null;
}

/** Rend la copie côté page de chaque tampon une fois celui-ci envoyé au GPU. */
export function releaseAfterUpload(geometry, { bounds = true } = {}) {
  if (bounds && !geometry.boundingSphere) geometry.computeBoundingSphere();
  for (const attribute of Object.values(geometry.attributes)) attribute.onUpload(dropArray);
  geometry.index?.onUpload(dropArray);
  return geometry;
}
