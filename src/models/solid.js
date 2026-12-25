/*
 * solid — l'accumulateur des monuments modelés : barres, blocs, tambours et
 * murs percés d'une arche, en triangles à facettes, avec la part de lumière
 * que chaque sommet reçoit la nuit. Le matériau est à double face.
 */

/** Triangles non indexés à facettes franches ; `glow` dose la lumière reçue des projecteurs. */
export class Solid {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.glows = [];
  }

  tri(a, b, c, color, glow) {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...n);
    if (length < 1e-9) return;
    for (const p of [a, b, c]) {
      this.positions.push(p[0], p[1], p[2]);
      this.normals.push(n[0] / length, n[1] / length, n[2] / length);
      this.colors.push(color[0], color[1], color[2]);
      this.glows.push(glow);
    }
  }

  quad(a, b, c, d, color, glow) {
    this.tri(a, b, c, color, glow);
    this.tri(a, c, d, color, glow);
  }

  /** Barre plate de `a` à `b`, couchée dans le plan de normale `normal`. */
  strip(a, b, width, normal, color, glow) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const s = [normal[1] * d[2] - normal[2] * d[1], normal[2] * d[0] - normal[0] * d[2], normal[0] * d[1] - normal[1] * d[0]];
    const k = width / 2 / (Math.hypot(...s) || 1);
    const o = s.map((v) => v * k);
    const at = (p, sign) => [p[0] + sign * o[0], p[1] + sign * o[1], p[2] + sign * o[2]];
    this.quad(at(a, -1), at(a, 1), at(b, 1), at(b, -1), color, glow);
  }

  /** Tronc droit de section carrée, de demi-côté `r0` en `a` à `r1` en `b`, sans bouts. */
  post(a, b, r0, r1, color, glow) {
    const ring = (p, r) => [[-r, -r], [-r, r], [r, r], [r, -r]].map(([x, z]) => [p[0] + x, p[1], p[2] + z]);
    const low = ring(a, r0);
    const high = ring(b, r1);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(low[i], low[j], high[j], high[i], color, glow);
    }
  }

  /** Bloc centré en (x, z), de `y0` à `y1`, éventuellement effilé. */
  block(x, z, hx, hz, y0, y1, color, glow, taper = 1) {
    const ring = (y, k) => [[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([sx, sz]) => [x + sx * hx * k, y, z + sz * hz * k]);
    const low = ring(y0, 1);
    const high = ring(y1, taper);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(low[i], low[j], high[j], high[i], color, glow);
    }
    this.quad(high[0], high[1], high[2], high[3], color, glow);
    this.quad(low[3], low[2], low[1], low[0], color, glow);
  }

  /** Tronc de cône d'axe vertical passant par l'origine. */
  drum(r0, r1, y0, y1, sides, color, glow) {
    for (let i = 0; i < sides; i++) {
      const a = (-i / sides) * Math.PI * 2;
      const b = (-(i + 1) / sides) * Math.PI * 2;
      const p = (r, t, y) => [Math.cos(t) * r, y, Math.sin(t) * r];
      this.quad(p(r0, a, y0), p(r0, b, y0), p(r1, b, y1), p(r1, a, y1), color, glow);
      this.tri([0, y1, 0], p(r1, a, y1), p(r1, b, y1), color, glow);
    }
  }

  /**
   * Mur percé d'une arche en plein cintre. `at(u, y)` pose un point du mur ;
   * `hole` donne l'axe, la demi-largeur et la clé de l'arche.
   */
  holedWall(at, u0, u1, y0, y1, hole, color, glow) {
    const curve = archCurve(hole);
    const left = hole.centre - hole.half, right = hole.centre + hole.half;
    this.quad(at(u0, y0), at(left, y0), at(left, y1), at(u0, y1), color, glow);
    this.quad(at(right, y0), at(u1, y0), at(u1, y1), at(right, y1), color, glow);
    for (let i = 1; i < curve.length; i++) {
      const [ua, ya] = curve[i - 1], [ub, yb] = curve[i];
      this.quad(at(ua, ya), at(ub, yb), at(ub, y1), at(ua, y1), color, glow);
    }
  }

  /** Piédroits et voûte entre deux murs percés de la même arche. */
  vault(near, far, y0, hole, color, glow) {
    const curve = archCurve(hole);
    const line = [[hole.centre - hole.half, y0], ...curve, [hole.centre + hole.half, y0]];
    for (let i = 1; i < line.length; i++) this.quad(near(...line[i - 1]), near(...line[i]), far(...line[i]), far(...line[i - 1]), color, glow);
  }
}

function archCurve({ centre, half, crown, segments = 8 }) {
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = Math.PI * (1 - i / segments);
    return [centre + Math.cos(t) * half, crown - half + Math.sin(t) * half];
  });
}
