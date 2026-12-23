/**
 * Le réseau des dalles posées, lu comme un seul.
 *
 * Chaque dalle publie ses propres index (chaussées, rails, carrefours), qui
 * débordent d'elle d'assez pour répondre seuls de tout point qu'elle tient. Une
 * question posée en un point va donc à la dalle qui le tient, et à elle seule :
 * interroger aussi ses voisines rendrait deux fois la même route.
 *
 * L'objet est vivant : il lit les dalles posées au moment de la question.
 * `revision` change quand l'une d'elles se pose ou se retire.
 */
import { RoadIndex } from './roadGraph.js';

const NO_HITS = Object.freeze([]);
/** Points sondés par côté pour la part connue d'un rectangle. */
const COVERAGE_STEPS = 8;

/** Un `RoadIndex` réparti entre les dalles. */
class RoutedIndex {
  constructor(at, all) {
    this._at = at;
    this._all = all;
    /** Résultats du dernier `collect` : ceux de la dalle interrogée. */
    this.found = null;
  }

  get segments() { return this._all().flatMap((index) => index.segments ?? NO_HITS); }

  query(x, z, ...rest) { return this._at(x, z)?.query(x, z, ...rest) ?? null; }

  covers(x, z, ...rest) { return this._at(x, z)?.covers(x, z, ...rest) ?? false; }

  queryAll(x, z, ...rest) { return this._at(x, z)?.queryAll(x, z, ...rest) ?? []; }

  nearestWithin(x, z, ...rest) { return this._at(x, z)?.nearestWithin(x, z, ...rest) ?? null; }

  collect(x, z, margin) {
    const index = this._at(x, z);
    if (!index) return 0;
    const count = index.collect(x, z, margin);
    this.found = index.found;
    return count;
  }

  mayCover(...box) { return this._all().some((index) => index.mayCover(...box)); }

  /** La cote ne dépend que du tronçon touché, pas de l'index qui l'a rendu. */
  deckAt(hit) { return RoadIndex.prototype.deckAt.call(this, hit); }
}

/** Les surfaces de carrefour des dalles : chacune à la dalle qui tient son centre. */
class RoutedAreas {
  constructor(roads) { this._roads = roads; }

  get areas() {
    return this._roads._memo('areas', (content) => (content.roads.junctionAreas?.areas ?? [])
      .filter((area) => content.dalle.holds(area.x, area.z)));
  }

  get length() { return this.areas.length; }

  _at(x, z) { return this._roads._near(x, z)?.roads.junctionAreas ?? null; }

  covers(x, z, ...rest) { return this._at(x, z)?.covers(x, z, ...rest) ?? false; }

  deckAt(x, z, ...rest) { return this._at(x, z)?.deckAt(x, z, ...rest) ?? null; }

  deckNear(x, z, ...rest) { return this._at(x, z)?.deckNear(x, z, ...rest) ?? null; }

  deckUnder(x, z, ...rest) { return this._at(x, z)?.deckUnder(x, z, ...rest) ?? null; }
}

export class DalleRoads {
  /**
   * @param {(x: number, z: number) => Object|null} contentAt Dalle posée sous un point.
   * @param {() => Iterable<Object>} contents Toutes les dalles posées.
   * @param {Object} theme
   */
  constructor(contentAt, contents, theme) {
    this.theme = theme;
    this.revision = 0;
    this._contents = contents;
    this._contentAt = contentAt;
    this._memos = new Map();
    const route = (read) => new RoutedIndex(
      (x, z) => { const content = this._near(x, z); return content ? read(content) : null; },
      () => this._nears().map(read).filter(Boolean),
    );
    this._indexes = {
      index: route((c) => c.roads.index),
      elevationIndex: route((c) => c.roads.elevationIndex),
      deckIndex: route((c) => c.roads.deckIndex),
      rails: route((c) => c.railways.index),
    };
    this._areas = new RoutedAreas(this);
  }

  _near(x, z) {
    const content = this._contentAt(x, z);
    return content?.roads ? content : null;
  }

  _nears() { return [...this._contents()].filter((content) => content.roads); }

  /** Une liste réunie, refaite seulement quand une dalle s'est posée ou retirée. */
  _memo(name, read) {
    const known = this._memos.get(name);
    if (known?.revision === this.revision) return known.list;
    const list = this._nears().flatMap(read);
    this._memos.set(name, { revision: this.revision, list });
    return list;
  }

  /** Vrai dès qu'une dalle détaillée est posée. */
  get ready() { return this._nears().length > 0; }

  get index() { return this.ready ? this._indexes.index : null; }

  get elevationIndex() { return this.ready ? this._indexes.elevationIndex : null; }

  get deckIndex() { return this.ready ? this._indexes.deckIndex : null; }

  /** L'emprise ferrée, publiée ici pour qu'une même révision date les deux réseaux. */
  get railIndex() { return this.ready ? this._indexes.rails : null; }

  get junctionAreas() { return this.ready ? this._areas : null; }

  /** Tronçons de toutes les dalles ; une route qui en traverse deux y figure deux fois. */
  get roadSegments() { return this._memo('segments', (c) => c.roads.roadSegments); }

  get junctions() {
    return this._memo('junctions', (c) => c.roads.junctions.filter((j) => c.dalle.holds(j.x, j.z)));
  }

  /** Part d'un rectangle dont les dalles posées connaissent les routes. */
  knownCoverageOf(minX, minZ, maxX, maxZ) {
    let known = 0;
    for (let i = 0; i < COVERAGE_STEPS; i++) {
      for (let j = 0; j < COVERAGE_STEPS; j++) {
        const x = minX + (maxX - minX) * (i + 0.5) / COVERAGE_STEPS;
        const z = minZ + (maxZ - minZ) * (j + 0.5) / COVERAGE_STEPS;
        if (this._near(x, z)) known++;
      }
    }
    return known / (COVERAGE_STEPS * COVERAGE_STEPS);
  }
}
