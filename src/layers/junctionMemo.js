/*
 * junctionMemo — les surfaces de carrefour gardées d'une construction du
 * réseau à la suivante.
 *
 * Un carrefour est un morceau de sol : les mêmes bandes, arrondis et joints y
 * rendent la même union et le même maillage, d'où que vienne l'observateur.
 * Une surface se reconnaît donc à ses morceaux posés au sol, jamais à ses
 * tronçons : ceux-ci sont refaits à chaque construction, et la portée les
 * coupe ailleurs.
 *
 * Une surface reprise est une copie dont les sommets visent les nouveaux
 * tronçons : l'ancienne reste lue, avec ses cotes, jusqu'à ce que la nouvelle
 * soit publiée. Seule la dernière construction menée à son terme est gardée.
 *
 * Module pur : aucun `three`, testable sous Node.
 */

/** Pas de reconnaissance d'un sommet, en mètres : l'arrondi du calcul est bien en deçà. */
const SAME_POINT_M = 1e-5;
/** Écart toléré entre les décalages d'un même tronçon, en mètres. */
const SAME_SHIFT_M = 1e-4;

/** Empreinte d'un anneau posé au sol. */
function printOf(ring) {
  let a = ring.length;
  let b = ~ring.length;
  for (const p of ring) {
    for (const v of [Math.round(p.x / SAME_POINT_M), Math.round(p.z / SAME_POINT_M)]) {
      a = Math.imul(a ^ v, 0x01000193);
      a ^= a >>> 15;
      b = Math.imul(b + v, 0x85ebca6b);
      b ^= b >>> 13;
    }
  }
  return `${a}:${b}`;
}

/** Où sont passés les tronçons d'une surface, ou `null` si elle n'est pas la même. */
function movesOf(before, pieces) {
  const moves = new Map();
  for (let i = 0; i < pieces.length; i++) {
    const { ring } = pieces[i];
    for (let j = 0; j < ring.length; j++) {
      const from = before[i][j].refs;
      const to = ring[j].refs;
      if (from.length !== to.length) return null;
      for (let k = 0; k < to.length; k++) {
        const shift = to[k][1] - from[k][1];
        const known = moves.get(from[k][0]);
        if (!known) moves.set(from[k][0], { segment: to[k][0], shift });
        else if (known.segment !== to[k][0] || Math.abs(known.shift - shift) > SAME_SHIFT_M) return null;
      }
    }
  }
  return moves;
}

/** Copie d'une union et de son maillage, posée sur les nouveaux tronçons. */
function copyOf({ outline, holes, open, mesh }, moves) {
  const copies = new Map();
  const point = (p) => {
    let copy = copies.get(p);
    if (!copy) {
      const refs = p.refs.map(([old, distance, w]) => {
        const { segment, shift } = moves.get(old);
        return [segment, distance + shift, w];
      });
      copies.set(p, (copy = { x: p.x, z: p.z, y: NaN, refs }));
    }
    return copy;
  };
  return {
    outline: outline.map(point),
    holes: holes.map((ring) => ring.map(point)),
    open,
    mesh: mesh && { ...mesh, vertices: mesh.vertices.map(point) },
  };
}

export class JunctionMemo {
  constructor() {
    this._kept = new Map();
    this._next = new Map();
  }

  /** Commence une construction : ce qu'une construction abandonnée a laissé est oublié. */
  begin() {
    this._next = new Map();
  }

  /** Les unions d'un groupe de morceaux, reprises si on les a, sinon celles de `build`. */
  outers(pieces, build) {
    const key = pieces.map((piece) => (piece.print ??= printOf(piece.ring))).join('|');
    const kept = this._kept.get(key);
    const moves = kept && movesOf(kept.rings, pieces);
    const outers = moves ? kept.outers.map((outer) => copyOf(outer, moves)) : build();
    this._next.set(key, { rings: pieces.map((piece) => piece.ring), outers });
    return outers;
  }

  /** La construction est complète : elle remplace la précédente. */
  end() {
    this._kept = this._next;
    this._next = new Map();
  }
}
