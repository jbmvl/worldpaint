/*
 * settlement — ce que la donnée sait d'une agglomération, et ce qu'elle ignore.
 *
 * Deux questions distinctes : « suis-je dans un périmètre habité ? »
 * (`landuse`, périmètre administratif — englobe aussi prés et chemins sans
 * trottoir) et « y a-t-il des maisons ici ? » (empreintes `building`, un fait).
 * `collectBuiltUpAreas`/`pointInAreas` répondent à la première (un droit :
 * trottoir, éclairage, feux) ; `FabricIndex` à la seconde (un fait qui la
 * confirme). Une rue ne se compose que là où les deux concordent.
 *
 * ## La ville, qui n'est pas le bourg
 *
 * Une troisième question s'y ajoute, et elle n'est ni l'une ni l'autre :
 * **sommes-nous en ville ?** Un village est bâti et n'est pas une ville ; ce
 * qui vaut en centre-ville — le sol entièrement revêtu, les trottoirs OSM
 * relevés voie par voie qu'il faut jeter — serait faux dans un hameau, où le
 * chemin de terre entre deux fermes est le paysage lui-même.
 *
 * `UrbanMask` répond à celle-là, et tient en trois termes :
 *
 *   1. un **disque** autour d'un `place` de classe `city` ou `town` — la seule
 *      chose que la donnée dise du rang d'une agglomération ;
 *   2. l'emprise **bâtie** (`landuse`), qui donne la forme, le disque ne
 *      donnant que la portée ;
 *   3. moins le **vert urbain** — parc, cimetière, stade, terrain de jeu, bois
 *      de ville. Un parc en ville reste un parc : son herbe et ses allées de
 *      terre ne sont pas un défaut de saisie.
 *
 * Le troisième terme est ce qui empêche la ville de tout absorber, et il est
 * lu deux fois : ici, en test de point, et par la carte d'occupation du sol,
 * en ordre de peinture (voir `groundClassMap`).
 */

import { lngToTileX, latToTileY } from '../core/tileMath.js';
import { DETAIL_RING_M } from '../core/decorReach.js';
import { BUILT_UP_CLASSES } from './furniturePlacement.js';

/** Anneaux bâtis par tuile décodée : lus une fois, relus à chaque relève. */
const wallsByTile = new WeakMap();

/** Premier sommet et périmètre de chaque anneau `building` d'une tuile, en unités de tuile. */
function tileWalls(entry) {
  let walls = wallsByTile.get(entry);
  if (walls) return walls;
  const layer = entry.tile.layers?.building;
  const flat = [];
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    let rings;
    try {
      rings = layer.feature(i).readRings();
    } catch (e) {
      continue;
    }
    const { points, starts, count } = rings;
    for (let r = 0; r < count; r++) {
      const first = starts[r], last = starts[r + 1] - 2;
      if (last - first < 6) continue;
      let length = 0;
      for (let k = first + 2; k <= last; k += 2) length += Math.hypot(points[k] - points[k - 2], points[k + 1] - points[k - 1]);
      flat.push(entry.x + points[first] / layer.extent, entry.y + points[first + 1] / layer.extent, length / layer.extent);
    }
  }
  walls = Float64Array.from(flat);
  wallsByTile.set(entry, walls);
  return walls;
}

/**
 * Longueur de murs bâtis par couronne de `DETAIL_RING_M` autour d'un point :
 * la densité du lieu, telle que `budgetedRadius` la lit pour resserrer le
 * détail. Une mesure, pas un décompte : un anneau compte entier dans la
 * couronne de son premier sommet, et une bâtisse coupée par deux tuiles y
 * revient deux fois.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @param {{x:number, z:number}} here Point de reconstruction, en mètres locaux.
 * @returns {number[]} Mètres de murs par couronne, de la plus proche à la plus lointaine.
 */
export function wallLengthsByDistance(source, tiles, frame, here) {
  const rings = [];
  for (const entry of source?.entriesOf?.(tiles) ?? []) {
    const walls = tileWalls(entry);
    const toFrame = Math.pow(2, frame.zoom - entry.z);
    for (let i = 0; i < walls.length; i += 3) {
      const x = (walls[i] * toFrame - frame.origin.x) * frame.scale;
      const z = (walls[i + 1] * toFrame - frame.origin.y) * frame.scale;
      const ring = Math.floor(Math.hypot(x - here.x, z - here.z) / DETAIL_RING_M);
      rings[ring] = (rings[ring] || 0) + walls[i + 2] * toFrame * frame.scale;
    }
  }
  return rings;
}

/**
 * Emprises habitées d'un jeu de tuiles, en anneaux métriques.
 * `BUILT_UP_CLASSES` vit dans `furniturePlacement` (premier utilisateur) : une
 * seule définition de « en ville » pour les deux modules.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @param {Array<string>|null} [classes] Reçoit la classe `landuse` de chaque
 *        anneau, au même rang : un tableau à part, pour ne pas changer la forme
 *        des anneaux que les boucles chaudes parcourent.
 * @returns {Array<Array<{x:number,z:number}>>}
 */
export function collectBuiltUpAreas(source, tiles, frame, classes = null) {
  const areas = [];
  if (!source || !frame) return areas;
  const { origin, scale, zoom } = frame;

  source.forEachFeature('landuse', tiles, (geometry, properties) => {
    if (!BUILT_UP_CLASSES.has(properties.class)) return;
    for (const ring of ringsOf(geometry)) {
      const local = [];
      for (const [lng, lat] of ring) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        local.push({
          x: (lngToTileX(lng, zoom) - origin.x) * scale,
          z: (latToTileY(lat, zoom) - origin.y) * scale,
        });
      }
      if (local.length < 3) continue;
      areas.push(local);
      classes?.push(properties.class);
    }
  }, (properties) => BUILT_UP_CLASSES.has(properties.class));

  return areas;
}

/**
 * Classes `landuse` qui décrivent du vert **au milieu du bâti** : le sol y
 * reste du sol, quelle que soit la ville autour.
 *
 * `groundClassMap` les peint déjà en herbe ; la liste est reprise ici parce
 * que la question posée n'est pas la même — là-bas c'est une matière, ici
 * c'est un retrait de périmètre.
 */
export const URBAN_GREEN_LANDUSE = new Set(['cemetery', 'pitch', 'playground', 'stadium']);

/**
 * Classes `landcover` qui décrivent le vert d'une ville : le parc de ville
 * arrive par là (`leisure=park|garden|village_green|recreation_ground` sont
 * rangés en classe `grass` par le schéma OpenMapTiles — voir
 * `groundClassMap.CLASS_SOURCE_LAYERS`), le bois de ville aussi.
 */
export const URBAN_GREEN_LANDCOVER = new Set(['grass', 'wood', 'wetland']);

/**
 * Le vert urbain d'un jeu de tuiles, en anneaux métriques : ce qu'une ville
 * n'absorbe pas.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @returns {Array<Array<{x:number,z:number}>>}
 */
export function collectUrbanGreens(source, tiles, frame) {
  const areas = [];
  if (!source || !frame) return areas;
  const { origin, scale, zoom } = frame;

  const take = (layer, accept) => {
    source.forEachFeature(layer, tiles, (geometry, properties) => {
      if (!accept(properties.class)) return;
      for (const ring of ringsOf(geometry)) {
        const local = [];
        for (const [lng, lat] of ring) {
          if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
          local.push({
            x: (lngToTileX(lng, zoom) - origin.x) * scale,
            z: (latToTileY(lat, zoom) - origin.y) * scale,
          });
        }
        if (local.length >= 3) areas.push(local);
      }
    }, (properties) => accept(properties.class));
  };

  take('landuse', (klass) => URBAN_GREEN_LANDUSE.has(klass));
  take('landcover', (klass) => URBAN_GREEN_LANDCOVER.has(klass));

  return areas;
}

/**
 * Portée d'une agglomération autour de son point nommé, en mètres, par classe
 * `place`. Ce n'est pas un rayon d'agglomération — la donnée n'en porte
 * aucun — mais la distance au-delà de laquelle le point ne dit plus rien.
 * L'emprise bâtie donne la forme ; ceci ne donne que jusqu'où la chercher.
 *
 * Une classe absente de cette table (village, hameau) ne fait pas de ville :
 * c'est exactement la distinction qu'on cherchait.
 */
export const URBAN_PLACE_RADIUS_M = { city: 3000, town: 1200 };

/**
 * « Sommes-nous en ville ? » — voir l'en-tête du module.
 *
 * Ne collecte rien : on lui passe ce qui a déjà été lu pour d'autres raisons
 * (les emprises bâties servent aussi au mobilier et à la voirie, les lieux
 * nommés aux panneaux d'agglomération). Sans lieu de classe `city`/`town`
 * dans la fenêtre, `covers` répond non partout, et tout le décor retombe sur
 * le comportement de campagne.
 */
/**
 * Ce que les tuiles disent de l'habitat, lu une seule fois pour tout le décor :
 * les emprises habitées, les lieux nommés, et le prédicat « sommes-nous en
 * ville ? » qui s'en déduit.
 *
 * Trois lecteurs s'en servent et posent la même question : la carte du sol (qui
 * y peint son trottoir), les chaussées (qui y retranchent voies piétonnes, chemins et
 * voies redondantes) et le mobilier (éclairage, haies, panneau d'entrée). La
 * poser une fois est aussi ce qui garantit qu'ils y répondent pareil. La
 * voirie lit un second masque, `roadUrban`, sans rang de lieu : est habité tout
 * ce qui est dans une emprise bâtie, ville ou village, et elle y retranche
 * chemins et voies piétonnes.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @returns {{builtUp:Array, builtUpClasses:Array<string>, places:Array, greens:Array, urban:UrbanMask, roadUrban:UrbanMask}}
 */
export function readSettlement(source, tiles, frame) {
  const builtUpClasses = [];
  const builtUp = collectBuiltUpAreas(source, tiles, frame, builtUpClasses);
  const places = collectPlaceNames(source, tiles, frame);
  const greens = collectUrbanGreens(source, tiles, frame);
  return {
    builtUp, builtUpClasses, places, greens,
    urban: new UrbanMask({ builtUp, greens, places }),
    roadUrban: new UrbanMask({ builtUp, greens, anyPlace: true }),
  };
}

export class UrbanMask {
  /**
   * @param {Object} [options]
   * @param {Array<Array<{x:number,z:number}>>} [options.builtUp] `collectBuiltUpAreas`.
   * @param {Array<Array<{x:number,z:number}>>} [options.greens]  `collectUrbanGreens`.
   * @param {Array<{x:number,z:number,class:string}>} [options.places] `collectPlaceNames`.
   * @param {Object} [options.radii] Portées par classe (`URBAN_PLACE_RADIUS_M`).
   * @param {boolean} [options.anyPlace] Sans lieu ni portée : l'emprise bâtie seule décide.
   */
  constructor({ builtUp = [], greens = [], places = [], radii = URBAN_PLACE_RADIUS_M, anyPlace = false } = {}) {
    /** @type {Array<{x:number,z:number,radius:number}>} */
    this.discs = [];
    this._anyPlace = anyPlace;
    for (const place of places || []) {
      const radius = radii[place?.class];
      if (radius > 0) this.discs.push({ x: place.x, z: place.z, radius });
    }

    // Les anneaux sont **bornés aux disques**, et gardent leur boîte.
    //
    // Ce n'est pas une optimisation de confort : `covers` est posée par sommet
    // de ligne de chaussée, plusieurs milliers de fois par reconstruction, et
    // le vert relevé dans une fenêtre de quatre kilomètres compte tous les
    // bois et toutes les prairies qu'elle porte. Sans ce tri, chaque sommet
    // paierait un lancer de rayon sur des centaines d'anneaux dont aucun n'est
    // en ville. Ce qui reste tient en quelques dizaines.
    this.builtUp = anyPlace ? builtUp : keepNearDiscs(builtUp, this.discs);
    this.greens = anyPlace ? keepNearRings(greens, builtUp) : keepNearDiscs(greens, this.discs);
    this._builtUpCells = cellsOfRings(this.builtUp);
    this._greenCells = cellsOfRings(this.greens);
  }

  /** Vrai si la fenêtre porte au moins une agglomération de rang urbain ; avec `anyPlace`, au moins une emprise bâtie. */
  get any() {
    return this._anyPlace ? this.builtUp.length > 0 : this.discs.length > 0;
  }

  /** Vrai si le point est à portée d'une ville ou d'un bourg nommé. */
  nearCity(x, z) {
    for (const disc of this.discs) {
      if (Math.hypot(disc.x - x, disc.z - z) <= disc.radius) return true;
    }
    return false;
  }

  /**
   * Vrai si le point est en ville : à portée d'une agglomération (sauf avec
   * `anyPlace`), dans une emprise bâtie, et hors du vert urbain.
   *
   * Les trois termes sont posés dans l'ordre de leur coût : quelques disques,
   * puis les emprises bâties, puis le vert — et seuls les anneaux de la maille
   * du point sont éprouvés, chacun écarté par sa boîte avant qu'on n'y lance un
   * rayon.
   */
  covers(x, z) {
    if (!this._anyPlace) {
      if (this.discs.length === 0) return false;
      if (!this.nearCity(x, z)) return false;
    }
    if (!inCelledRings(this._builtUpCells, x, z)) return false;
    return !inCelledRings(this._greenCells, x, z);
  }
}

/** Boîte englobante d'un anneau métrique. */
function ringBox(ring) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  return { minX, minZ, maxX, maxZ };
}

/** Les anneaux dont la boîte touche celle d'un des anneaux de référence. */
function keepNearRings(rings, references) {
  if (!Array.isArray(rings) || references.length === 0) return [];
  const boxes = references.map(ringBox);
  return rings.filter((ring) => {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    const box = ringBox(ring);
    return boxes.some((b) => b.minX <= box.maxX && b.maxX >= box.minX && b.minZ <= box.maxZ && b.maxZ >= box.minZ);
  });
}

/** Les anneaux dont la boîte touche l'un des disques. */
function keepNearDiscs(rings, discs) {
  if (!Array.isArray(rings) || discs.length === 0) return [];
  return rings.filter((ring) => {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    const box = ringBox(ring);
    return discs.some(
      (disc) =>
        disc.x + disc.radius >= box.minX &&
        disc.x - disc.radius <= box.maxX &&
        disc.z + disc.radius >= box.minZ &&
        disc.z - disc.radius <= box.maxZ
    );
  });
}

/** Côté d'une maille de rangement des anneaux du masque urbain, en mètres. */
const URBAN_CELL_M = 128;

/** Range des anneaux par maille, avec leur boîte : `inCelledRings` n'en lit qu'une. */
function cellsOfRings(rings) {
  const cells = new Map();
  for (const ring of rings) {
    const entry = { ring, box: ringBox(ring) };
    const { minX, minZ, maxX, maxZ } = entry.box;
    for (let cx = Math.floor(minX / URBAN_CELL_M); cx <= Math.floor(maxX / URBAN_CELL_M); cx++) {
      for (let cz = Math.floor(minZ / URBAN_CELL_M); cz <= Math.floor(maxZ / URBAN_CELL_M); cz++) {
        const key = cx * 65536 + cz;
        const bucket = cells.get(key);
        if (bucket) bucket.push(entry);
        else cells.set(key, [entry]);
      }
    }
  }
  return cells;
}

/** Vrai si le point tombe dans l'un des anneaux rangés par `cellsOfRings`. */
function inCelledRings(cells, x, z) {
  const bucket = cells.get(Math.floor(x / URBAN_CELL_M) * 65536 + Math.floor(z / URBAN_CELL_M));
  if (!bucket) return false;
  for (let i = 0; i < bucket.length; i++) {
    const { ring, box } = bucket[i];
    if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
    if (pointInRing(ring, x, z)) return true;
  }
  return false;
}

/**
 * Classes `place` retenues comme de vraies agglomérations nommées. Exclut
 * `suburb`/`quarter`/`neighbourhood`/`island`, que la couche porte aussi mais
 * qui sont des quartiers d'une grande ville, pas des agglomérations séparées.
 */
export const SETTLEMENT_PLACE_CLASSES = new Set(['city', 'town', 'village', 'hamlet']);

/**
 * Points nommés d'un jeu de tuiles — villes, bourgs, villages, hameaux. Seule
 * source associant un nom à une agglomération (`landuse` n'en porte pas) —
 * voir `nearestNamedPlace`.
 *
 * @param {Object} source Instance `VectorTileSource`.
 * @param {Array} tiles   Tuiles à parcourir.
 * @param {Object} frame  Repère local de la bulle.
 * @returns {Array<{x:number,z:number,name:string,class:string}>}
 */
export function collectPlaceNames(source, tiles, frame) {
  const places = [];
  if (!source || !frame) return places;
  const { origin, scale, zoom } = frame;

  source.forEachFeature('place', tiles, (geometry, properties) => {
    if (geometry?.type !== 'Point') return;
    if (!SETTLEMENT_PLACE_CLASSES.has(properties.class)) return;
    const name = properties.name;
    if (!name) return;
    const [lng, lat] = geometry.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    places.push({
      x: (lngToTileX(lng, zoom) - origin.x) * scale,
      z: (latToTileY(lat, zoom) - origin.y) * scale,
      name,
      class: properties.class,
    });
  }, (properties) => SETTLEMENT_PLACE_CLASSES.has(properties.class));

  return places;
}

/**
 * Le lieu nommé le plus proche d'un point, dans un rayon donné, ou `null`.
 * Parcours linéaire : une bulle n'en porte jamais plus de quelques dizaines.
 *
 * @param {Array<{x:number,z:number,name:string,class:string}>} places
 * @param {number} x
 * @param {number} z
 * @param {number} maxDistance En mètres.
 * @returns {{name:string,distance:number,class:string}|null}
 */
export function nearestNamedPlace(places, x, z, maxDistance) {
  if (!places) return null;
  let best = null;
  let bestDistance = maxDistance;
  for (const place of places) {
    const distance = Math.hypot(place.x - x, place.z - z);
    if (distance <= bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best ? { name: best.name, distance: bestDistance, class: best.class } : null;
}

/**
 * Nom d'entrée : le bourg ou la ville à portée prime sur un lieu périphérique.
 * Sans rang urbain connu, un village-centre à 1,2 km prime sur un hameau.
 * Les tuiles ne donnent pas les limites communales : ces portées sont celles
 * du masque urbain, pas une preuve d'appartenance administrative.
 */
export function settlementNameAt(places, x, z, localRadius = 450) {
  const urban = (places || []).filter((place) => {
    const radius = URBAN_PLACE_RADIUS_M[place.class];
    return radius && Math.hypot(place.x - x, place.z - z) <= radius;
  });
  const villages = (places || []).filter((place) => place.class === 'village');
  const local = (places || []).filter((place) => SETTLEMENT_PLACE_CLASSES.has(place.class));
  // À distance égale, le nom puis les coordonnées rendent le choix indépendant des tuiles.
  const ordered = (list) => list.slice().sort((a, b) =>
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.x - b.x || a.z - b.z);
  return nearestNamedPlace(ordered(urban), x, z, Infinity)
    || nearestNamedPlace(ordered(villages), x, z, URBAN_PLACE_RADIUS_M.town)
    || nearestNamedPlace(ordered(local), x, z, localRadius);
}

/** Anneaux extérieurs d'une géométrie surfacique GeoJSON. Fonction pure. */
export function ringsOf(geometry) {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') return geometry.coordinates.slice(0, 1);
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((rings) => rings[0]).filter(Boolean);
  return [];
}

/**
 * Index par mailles d'une liste d'emprises, gardé par liste : la même emprise
 * habitée est éprouvée des milliers de fois par reconstruction, et une liste
 * publiée ne change plus. Une liste courte (un anneau, des cours) n'est pas
 * indexée : l'index coûterait plus qu'il ne rend.
 */
const AREA_CELLS = new WeakMap();
const AREA_CELLS_MIN_RINGS = 8;

/**
 * Vrai si le point tombe dans l'une des emprises (lancer de rayon pair-impair).
 *
 * @param {Array<Array<{x:number,z:number}>>} areas Liste qu'on ne modifie plus
 *        une fois éprouvée : son index est gardé.
 * @param {number} x
 * @param {number} z
 */
export function pointInAreas(areas, x, z) {
  if (!areas) return false;
  if (areas.length >= AREA_CELLS_MIN_RINGS) {
    let cells = AREA_CELLS.get(areas);
    if (!cells) AREA_CELLS.set(areas, (cells = cellsOfRings(areas)));
    return inCelledRings(cells, x, z);
  }
  for (const ring of areas) {
    if (pointInRing(ring, x, z)) return true;
  }
  return false;
}

function pointInRing(ring, x, z) {
  if (ring.length === 0) return false;
  let inside = false;
  let from = ring[ring.length - 1];
  let above = from.z > z;
  for (let i = 0; i < ring.length; i++) {
    const to = ring[i];
    if (to.z > z !== above) {
      above = !above;
      const t = (z - to.z) / (from.z - to.z || 1);
      if (x < to.x + t * (from.x - to.x)) inside = !inside;
    }
    from = to;
  }
  return inside;
}

/** Côté d'une maille de l'index, en mètres. */
export const FABRIC_CELL_M = 32;

/** Plus grand écart demandé à `FabricIndex.covers`, en mètres : les anneaux sont rangés dans leur boîte élargie d'autant. */
export const FABRIC_CLEARANCE_MAX_M = 4;

/**
 * Index spatial des empreintes bâties : combien de bâtiments autour d'un
 * point (`countWithin`, par les centres), et si un point tombe dans un
 * bâtiment ou trop près de sa façade (`covers`, par les anneaux). Une maille
 * plutôt qu'un parcours linéaire : les deux questions sont posées des
 * milliers de fois par reconstruction.
 */
export class FabricIndex {
  /** @param {Array<{x:number,z:number,ring?:Array<{x:number,z:number}>|null}>} footprints Publiés par `buildingLayer`. */
  constructor(footprints = []) {
    /** @type {Map<number, Array<{x:number,z:number}>>} */
    this.cells = new Map();
    /** @type {Map<number, Array<{ring:Array<{x:number,z:number}>,minX:number,maxX:number,minZ:number,maxZ:number}>>} */
    this.rings = new Map();
    this.count = 0;

    for (const point of footprints) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.z)) continue;
      const key = cellKey(Math.floor(point.x / FABRIC_CELL_M), Math.floor(point.z / FABRIC_CELL_M));
      const bucket = this.cells.get(key);
      if (bucket) bucket.push(point);
      else this.cells.set(key, [point]);
      this.count++;
      if (point.ring?.length >= 3) this._addRing(point.ring);
    }
  }

  _addRing(ring) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const entry = { ring, minX, maxX, minZ, maxZ };
    const m = FABRIC_CLEARANCE_MAX_M;
    for (let cx = Math.floor((minX - m) / FABRIC_CELL_M); cx <= Math.floor((maxX + m) / FABRIC_CELL_M); cx++) {
      for (let cz = Math.floor((minZ - m) / FABRIC_CELL_M); cz <= Math.floor((maxZ + m) / FABRIC_CELL_M); cz++) {
        const key = cellKey(cx, cz);
        const bucket = this.rings.get(key);
        if (bucket) bucket.push(entry);
        else this.rings.set(key, [entry]);
      }
    }
  }

  /**
   * Vrai si le point est dans un bâtiment, ou à moins de `clearance` mètres
   * d'une de ses façades (plafonné à `FABRIC_CLEARANCE_MAX_M`).
   */
  covers(x, z, clearance = 0) {
    const bucket = this.rings.get(cellKey(Math.floor(x / FABRIC_CELL_M), Math.floor(z / FABRIC_CELL_M)));
    if (!bucket) return false;
    const c = Math.min(clearance, FABRIC_CLEARANCE_MAX_M);
    for (const { ring, minX, maxX, minZ, maxZ } of bucket) {
      if (x < minX - c || x > maxX + c || z < minZ - c || z > maxZ + c) continue;
      if (pointInRing(ring, x, z)) return true;
      if (c > 0 && ringDistanceSquared(ring, x, z) < c * c) return true;
    }
    return false;
  }

  /**
   * Nombre de bâtiments dans un disque, plafonné (les appelants ne demandent
   * en général qu'un seuil, pas un compte exact).
   *
   * @param {number} x
   * @param {number} z
   * @param {number} radius Rayon, en mètres.
   * @param {number} [limit] Arrêt dès ce compte atteint.
   * @returns {number}
   */
  countWithin(x, z, radius, limit = Infinity) {
    if (this.count === 0 || radius <= 0) return 0;
    const r2 = radius * radius;
    const minX = Math.floor((x - radius) / FABRIC_CELL_M);
    const maxX = Math.floor((x + radius) / FABRIC_CELL_M);
    const minZ = Math.floor((z - radius) / FABRIC_CELL_M);
    const maxZ = Math.floor((z + radius) / FABRIC_CELL_M);
    let found = 0;

    for (let cx = minX; cx <= maxX; cx++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        const bucket = this.cells.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const point of bucket) {
          const dx = point.x - x;
          const dz = point.z - z;
          if (dx * dx + dz * dz > r2) continue;
          found++;
          if (found >= limit) return found;
        }
      }
    }
    return found;
  }
}

/** Carré de la distance d'un point au contour d'un anneau. */
function ringDistanceSquared(ring, x, z) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j].x, az = ring[j].z;
    const dx = ring[i].x - ax, dz = ring[i].z - az;
    const length2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
    const ex = ax + dx * t - x, ez = az + dz * t - z;
    const d2 = ex * ex + ez * ez;
    if (d2 < best) best = d2;
  }
  return best;
}

/** Clé de maille : deux entiers signés dans un seul nombre. */
function cellKey(cx, cz) {
  return cx * 73856093 + cz * 19349663;
}
