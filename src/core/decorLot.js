/*
 * decorLot — la part du sol qu'une relève bâtit, et ce que les précédentes tiennent.
 *
 * Une relève ne refait pas la portée : elle bâtit un **lot**, le disque autour
 * de l'observateur moins ce que les lots gardés tiennent déjà. Un point du sol
 * appartient à un seul lot, celui qui l'a bâti le premier, et n'est plus
 * recalculé tant qu'il reste gardé.
 *
 * Quatre décisions à ne pas défaire :
 *
 * - **construire large, trier à la publication.** Une couche bâtit ce qui passe
 *   à moins d'une marge du lot (`covers`), lit plus loin encore (`reads`), et
 *   ne garde que ce dont l'ancre est au lot (`shows`). C'est ce qui rend une
 *   couture invisible : les deux côtés ont été calculés avec leurs voisins ;
 * - **la frange n'est pas acquise.** Le bord d'un premier lot est montré sur
 *   `fringe` mètres sans avoir tous ses voisins : le lot suivant le refait ;
 * - **un lot sans lot d'avant remplace tout** (`fresh`) : ce qui était affiché
 *   reste à l'image jusqu'à ce qu'il soit prêt ;
 * - **on évince par colonnes de `COLUMN_M`**, l'unité de tout ce qui est rangé
 *   (maillages, listes) : trop loin, ou posées sur un sol qui a bougé. Une colonne
 *   rendue n'appartient plus à personne, mais reste à l'image jusqu'à ce que le
 *   lot suivant se pose (`released`) : il la retire et la remplace d'un coup.
 */

/** Côté d'une colonne d'éviction, en mètres. */
export const COLUMN_M = 192;
/** Marge de construction autour d'un lot, en mètres : la plus longue portée d'une pose sur ses voisines. */
export const LOT_MARGIN_M = 40;
/** Bord montré sans être acquis d'un lot de chargement, en mètres. */
export const LOT_FRINGE_M = 40;

export const columnKey = (x, z) => Math.floor(x / COLUMN_M) * 65536 + Math.floor(z / COLUMN_M);

export class DecorLot {
  /**
   * @param {Object} disc
   * @param {number} disc.x Centre, en mètres locaux.
   * @param {number} disc.z
   * @param {number} disc.radius Rayon acquis.
   * @param {number} [disc.fringe] Bord montré au-delà.
   * @param {Array<DecorLot>} [before] Lots gardés, du plus ancien au plus récent.
   * @param {Set<number>} [released] Colonnes rendues que ce lot retire en se posant.
   */
  constructor({ x, z, radius, fringe = 0 }, before = [], released = new Set()) {
    this.x = x;
    this.z = z;
    this.radius = radius;
    this.fringe = fringe;
    this.before = before;
    this.released = released;
    /** Vrai si rien n'est gardé : ce lot remplace le décor affiché. */
    this.fresh = before.length === 0;
    /** Colonnes rendues par ce lot. */
    this.gone = new Set();
  }

  /** Vrai si le point, et tout ce qui l'entoure à `margin` près, est tenu par ce lot ou l'était avant lui. */
  holds(x, z, margin = 0) {
    const radius = this.radius - margin;
    if (radius <= 0 || (x - this.x) ** 2 + (z - this.z) ** 2 >= radius * radius) return false;
    if (!this.gone.size) return true;
    for (let i = Math.floor((x - margin) / COLUMN_M); i <= Math.floor((x + margin) / COLUMN_M); i++) {
      for (let j = Math.floor((z - margin) / COLUMN_M); j <= Math.floor((z + margin) / COLUMN_M); j++) {
        if (this.gone.has(i * 65536 + j)) return false;
      }
    }
    return true;
  }

  /** Vrai si un lot gardé tient déjà le point et ses alentours à `margin` près. */
  _built(x, z, margin) {
    for (const lot of this.before) if (lot.holds(x, z, margin)) return true;
    return false;
  }

  /** Vrai si le point est à moins de `margin` de ce que ce lot bâtit. */
  covers(x, z, margin = LOT_MARGIN_M) {
    const reach = this.radius + margin;
    return (x - this.x) ** 2 + (z - this.z) ** 2 <= reach * reach && !this._built(x, z, margin);
  }

  /** Vrai si la donnée au point peut peser sur ce que ce lot bâtit à `margin` près. */
  reads(x, z, margin = 0) {
    return this.covers(x, z, margin + LOT_MARGIN_M);
  }

  /** Vrai si le point est à ce lot, et à lui seul. */
  owns(x, z) {
    return this.holds(x, z) && !this._built(x, z, 0);
  }

  /** `owns`, frange comprise : ce que l'image montre de ce lot. */
  shows(x, z) {
    const reach = this.radius + this.fringe;
    return (x - this.x) ** 2 + (z - this.z) ** 2 < reach * reach && !this._built(x, z, 0);
  }

  /**
   * Rend les colonnes entièrement à plus de `distance` du point, et celles que
   * touche une des emprises `moved` ; vrai si le lot ne tient plus rien.
   */
  release(x, z, distance, moved = []) {
    let held = false;
    const last = (v) => Math.floor((v + this.radius) / COLUMN_M);
    for (let i = Math.floor((this.x - this.radius) / COLUMN_M); i <= last(this.x); i++) {
      for (let j = Math.floor((this.z - this.radius) / COLUMN_M); j <= last(this.z); j++) {
        const key = i * 65536 + j;
        if (this.gone.has(key)) continue;
        const dx = Math.max(i * COLUMN_M - x, 0, x - (i + 1) * COLUMN_M);
        const dz = Math.max(j * COLUMN_M - z, 0, z - (j + 1) * COLUMN_M);
        if (dx * dx + dz * dz > distance * distance || moved.some((r) => r.minX < (i + 1) * COLUMN_M && r.maxX >= i * COLUMN_M && r.minZ < (j + 1) * COLUMN_M && r.maxZ >= j * COLUMN_M)) this.gone.add(key);
        else held = true;
      }
    }
    return !held;
  }
}

/** Les lots gardés d'un décor, du plus ancien au plus récent. */
export class DecorLots {
  constructor() {
    this.kept = [];
    this._released = new Set();
  }

  /** Le lot que bâtirait une relève à ce disque. */
  next(disc) {
    return new DecorLot(disc, [...this.kept], this._released);
  }

  /** Garde un lot dont toutes les couches sont posées. */
  keep(lot) {
    // `holds` seul sert encore : la chaîne des lots d'avant ne doit pas rester en mémoire.
    lot.before = [];
    this._released = new Set();
    this.kept.push(lot);
  }

  /** Rend ce qui est à plus de `distance` du point ou sur un sol qui a bougé ; le prochain lot retirera ces colonnes. */
  release(x, z, distance, moved = []) {
    this.kept = this.kept.filter((lot) => {
      const before = new Set(lot.gone);
      const empty = lot.release(x, z, distance, moved);
      for (const key of lot.gone) if (!before.has(key)) this._released.add(key);
      return !empty;
    });
    return this._released;
  }

  clear() {
    this.kept = [];
    this._released = new Set();
  }
}

/** Le lot d'un monde sans relève partielle : tout le sol, d'un coup. */
export const WHOLE_LOT = Object.freeze({
  whole: true, fresh: true, fringe: 0, released: new Set(),
  covers: () => true, reads: () => true, owns: () => true, shows: () => true,
});

/** Le lot en cours d'une bulle, `WHOLE_LOT` à défaut (bancs, tests). */
export const lotOf = (bubble) => bubble?.lot ?? WHOLE_LOT;

/**
 * Une liste posée au sol, tenue de lot en lot : `put` rend tout ce qui est
 * visible, colonnes rendues ôtées.
 */
export class LotList {
  constructor() {
    this.kept = [];
    this.all = [];
  }

  /**
   * @param {Array<Object>} items
   * @param {Object} lot
   * @param {(item: Object) => {x: number, z: number}} [at] Ancre de l'élément.
   * @param {boolean} [context] Rend aussi la marge du lot : pour une liste que
   *        d'autres couches interrogent, et qui doit déborder de ce qu'elles posent.
   */
  put(items, lot, at = (item) => item, context = false) {
    if (lot.whole) {
      this.kept = [];
      return (this.all = items);
    }
    if (lot.fresh) this.kept = [];
    else if (lot.released.size) this.kept = this.kept.filter((item) => { const p = at(item); return !lot.released.has(columnKey(p.x, p.z)); });
    const shown = items.filter((item) => { const p = at(item); return context ? !lot._built(p.x, p.z, 0) : lot.shows(p.x, p.z); });
    this.all = this.kept.concat(shown);
    this.kept = lot.fringe || context ? this.kept.concat(shown.filter((item) => { const p = at(item); return lot.owns(p.x, p.z); })) : this.all;
    return this.all;
  }

  clear() {
    this.kept = [];
    this.all = [];
  }
}
