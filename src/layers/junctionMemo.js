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

/**
 * D'où viennent les sommets des morceaux, à plat : pour chacun, son nombre de
 * références, puis le rang du tronçon et la distance de chacune.
 */
function traceOf(pieces) {
  const segments = [];
  const trace = [];
  for (const { ring } of pieces) {
    for (const { refs } of ring) {
      trace.push(refs.length);
      for (const [segment, distance] of refs) {
        let rank = segments.indexOf(segment);
        if (rank < 0) rank = segments.push(segment) - 1;
        trace.push(rank, distance);
      }
    }
  }
  // Copie à la taille juste : la liste a grandi avec de l'avance.
  return { segments, trace: trace.slice() };
}

/** Où sont passés les tronçons d'une surface, ou `null` si elle n'est pas la même. */
function movesOf({ segments, trace }, pieces) {
  const moves = new Map();
  let at = 0;
  for (const { ring } of pieces) {
    for (const { refs } of ring) {
      if (trace[at++] !== refs.length) return null;
      for (const [segment, distance] of refs) {
        const from = segments[trace[at++]];
        const shift = distance - trace[at++];
        const known = moves.get(from);
        if (!known) moves.set(from, { segment, shift });
        else if (known.segment !== segment || Math.abs(known.shift - shift) > SAME_SHIFT_M) return null;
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
    const moves = kept && movesOf(kept.from, pieces);
    const outers = moves ? kept.outers.map((outer) => copyOf(outer, moves)) : build();
    this._next.set(key, { from: traceOf(pieces), outers });
    return outers;
  }

  /** La construction est complète : elle remplace la précédente. */
  end() {
    this._kept = this._next;
    this._next = new Map();
  }
}
