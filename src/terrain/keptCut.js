/*
 * keptCut — le déblai lu le long de tracés, gardé d'une relève à la suivante.
 *
 * Une couche qui suit le sol point par point relit, à chaque relève, le même
 * déblai le long des mêmes tracés. Le terrain naturel se relit pour presque
 * rien, l'entaille non : elle seule est gardée, avec la cote d'où elle part.
 * Une cote est reprise si le tracé est le même, si le terrain naturel rend la
 * même valeur au bit près et si l'empreinte du déblai (`CutFingerprint`) n'a
 * pas changé autour du point ; sinon elle est refaite.
 *
 * Les points lus après `open(tracé)` ne doivent dépendre que de ce tracé.
 */
const wide = new Float64Array(1);
const words = new Int32Array(wide.buffer);

/** Tracé résumé sur 53 bits, sommets et ordre compris. */
function pathKey(path) {
  let a = path.length, b = ~path.length;
  for (const p of path) {
    for (const v of [p.x, p.z]) {
      wide[0] = v;
      for (const w of words) {
        a = Math.imul(a ^ w, 0x9e3779b1);
        a ^= a >>> 15;
        b = Math.imul(b ^ w, 0xc2b2ae35);
        b ^= b >>> 13;
      }
    }
  }
  return (a >>> 0) * 0x200000 + (b >>> 11);
}

const within = (box, x, z) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ;

export class KeptCut {
  constructor() {
    /** Relève gardée : `{ cut, starts, values }`, deux valeurs par point (terrain naturel, entaille). */
    this._kept = null;
    this._cut = null;
    this._changes = null;
    this._starts = null;
    this._values = null;
    this._count = 0;
    this._from = -1;
    /** Points repris et lus à la dernière relève. */
    this.reused = 0;
    this.read = 0;
  }

  /** Ouvre une relève. `bubble` : `publishedCut` et `roadCutAt`. */
  begin(bubble) {
    this._bubble = bubble;
    this._cut = bubble.publishedCut ?? null;
    const before = this._kept?.cut;
    this._changes = before && this._cut?.comparable(before) ? this._cut.changesFrom(before) : null;
    this._starts = new Map();
    this._values = new Float64Array(Math.max(256, this._kept?.values.length ?? 0));
    this._count = 0;
    this.reused = this.read = 0;
  }

  /** Les points qui suivent sont ceux de ce tracé, dans un ordre qui ne dépend que de lui. */
  open(path) {
    const key = pathKey(path);
    this._starts.set(key, this._count);
    const live = this._changes && this._bubble.publishedCut === this._cut;
    this._from = live ? this._kept.starts.get(key) ?? -1 : -1;
  }

  /** Point suivant du tracé pris dans l'eau : son rang est tenu, rien n'y est repris ensuite. */
  skip(level) {
    if (this._from >= 0) this._from += 2;
    this._push(NaN, NaN);
    return level;
  }

  /** Cote entaillée au point suivant du tracé, terrain naturel à `level`. */
  at(x, z, level) {
    let cut = NaN;
    if (this._from >= 0) {
      const kept = this._kept;
      if (kept.values[this._from] === level && within(kept.cut.box, x, z) && within(this._cut.box, x, z) && !this._changes.at(x, z)) {
        cut = kept.values[this._from + 1];
        this.reused++;
      }
      this._from += 2;
    }
    if (cut !== cut) cut = this._bubble.roadCutAt(x, z, level);
    this._push(level, cut);
    this.read++;
    return cut;
  }

  _push(level, cut) {
    if (this._count + 2 > this._values.length) {
      const values = this._values;
      this._values = new Float64Array(values.length * 2);
      this._values.set(values);
    }
    this._values[this._count++] = level;
    this._values[this._count++] = cut;
  }

  /** Garde la relève finie ; rien si le déblai a été republié entre-temps. */
  commit() {
    const { _bubble: bubble, _cut: cut } = this;
    this._kept = cut && bubble.publishedCut === cut && this._count
      ? { cut, starts: this._starts, values: this._values.slice(0, this._count) }
      : null;
    this._cut = this._changes = this._starts = this._values = this._bubble = null;
  }

  clear() {
    this._kept = this._cut = this._changes = this._starts = this._values = this._bubble = null;
  }
}
