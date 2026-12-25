/*
 * roadGrid — grille de hachage à plat : des entiers rangés par cellule, relus
 * dans l'ordre où ils y sont entrés.
 *
 * Le graphe routier range chaque sommet et chaque arête des tuiles lues. Une
 * `Map` de listes y laissait une clé hors des petits entiers et un tableau par
 * cellule : des dizaines de milliers d'objets jetés à la fin de la fusion.
 *
 * Lecture : `for (let i = grid.first(cx, cz); i >= 0; i = grid.next[i]) grid.items[i]`.
 *
 * Module pur : aucun `three`.
 */

/** Jeu sur la distance d'une cellule à un segment : l'arrondi n'en écarte jamais une à tort. */
const ALONG_SLACK_M = 1e-3;

const grown = (array, size) => {
  const next = new Int32Array(size);
  next.set(array);
  return next;
};

export class RoadGrid {
  /** @param {number} [expected] Ordre de grandeur du nombre d'entrées. */
  constructor(expected = 256) {
    let slots = 256;
    while (slots < expected * 2) slots *= 2;
    this._table(slots);
    this.items = new Int32Array(Math.max(64, expected));
    this.next = new Int32Array(this.items.length);
    this.count = 0;
  }

  _table(slots) {
    this._mask = slots - 1;
    this._used = 0;
    this._cx = new Int32Array(slots);
    this._cz = new Int32Array(slots);
    // Première et dernière entrée de la cellule, plus un : zéro, la case est libre.
    this._head = new Int32Array(slots);
    this._tail = new Int32Array(slots);
  }

  _slot(cx, cz) {
    const mask = this._mask;
    let slot = Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663);
    slot = (slot ^ (slot >>> 15)) & mask;
    while (this._head[slot] !== 0 && (this._cx[slot] !== cx || this._cz[slot] !== cz)) slot = (slot + 1) & mask;
    return slot;
  }

  /** Ajoute `item` à la suite de ceux de la cellule. */
  add(cx, cz, item) {
    if (this.count === this.items.length) {
      this.items = grown(this.items, this.count * 2);
      this.next = grown(this.next, this.count * 2);
    }
    const entry = this.count++;
    this.items[entry] = item;
    this.next[entry] = -1;
    let slot = this._slot(cx, cz);
    if (this._head[slot] === 0) {
      if ((this._used + 1) * 2 > this._mask) {
        this._rehash();
        slot = this._slot(cx, cz);
      }
      this._used++;
      this._cx[slot] = cx;
      this._cz[slot] = cz;
      this._head[slot] = entry + 1;
    } else {
      this.next[this._tail[slot] - 1] = entry;
    }
    this._tail[slot] = entry + 1;
  }

  /**
   * Ajoute `item` aux cellules à moins de `reach` d'un segment, et non à toute
   * sa boîte : une longue arête en biais y remplirait des centaines de cellules
   * qu'elle ne touche pas.
   */
  addAlong(ax, az, bx, bz, reach, cell, item) {
    const margin = reach + ALONG_SLACK_M;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const slope = maxX > minX ? (bz - az) / (bx - ax) : 0;
    const lastX = Math.floor((maxX + margin) / cell);
    for (let cx = Math.floor((minX - margin) / cell); cx <= lastX; cx++) {
      let low = Math.min(az, bz);
      let high = Math.max(az, bz);
      if (maxX > minX) {
        // La part du segment en regard de cette colonne élargie.
        const from = az + (Math.min(maxX, Math.max(minX, cx * cell - margin)) - ax) * slope;
        const to = az + (Math.max(minX, Math.min(maxX, (cx + 1) * cell + margin)) - ax) * slope;
        low = Math.max(low, Math.min(from, to));
        high = Math.min(high, Math.max(from, to));
      }
      const lastZ = Math.floor((high + margin) / cell);
      for (let cz = Math.floor((low - margin) / cell); cz <= lastZ; cz++) this.add(cx, cz, item);
    }
  }

  _rehash() {
    const { _cx: cxs, _cz: czs, _head: heads, _tail: tails, _used: used } = this;
    this._table((this._mask + 1) * 2);
    this._used = used;
    for (let i = 0; i < heads.length; i++) {
      if (heads[i] === 0) continue;
      const slot = this._slot(cxs[i], czs[i]);
      this._cx[slot] = cxs[i];
      this._cz[slot] = czs[i];
      this._head[slot] = heads[i];
      this._tail[slot] = tails[i];
    }
  }

  /** Rang de la première entrée de la cellule, ou -1. */
  first(cx, cz) {
    return this._head[this._slot(cx, cz)] - 1;
  }

  /** Rang, après `slot`, de la prochaine cellule qui a au moins deux entrées, ou -1. */
  nextShared(slot = -1) {
    const { _head: heads, _tail: tails } = this;
    for (let i = slot + 1; i < heads.length; i++) if (heads[i] !== tails[i]) return i;
    return -1;
  }

  /** Cellule et première entrée d'un rang rendu par `nextShared`. */
  cellAt(slot) {
    return { cx: this._cx[slot], cz: this._cz[slot], first: this._head[slot] - 1 };
  }
}
