/*
 * eiffelTower — la tour Eiffel, en treillis ajouré, aux cotes réelles.
 *
 * Quatre piles d'angle montent en se resserrant et se rejoignent vers 186 m ;
 * tout le reste (arches, ceintures, étages, campanile) s'appuie sur ce profil.
 * Ce qui fait la silhouette est en volume (membrures, planchers, pavillons) ;
 * le treillis est fait de rubans plats posés dans le plan de chaque face, à
 * dessiner en double face : deux triangles par barre, et le ciel passe au
 * travers.
 *
 * Repère : origine au sol, au centre, +Y vers le haut, faces parallèles aux
 * axes. Fonction pure, sans tirage.
 */

/** Demi-largeur hors tout des piles, par altitude, en mètres. */
const PROFILE = [
  [0, 62.4], [14, 54.4], [28.8, 46.8], [43, 39.9], [57.6, 33.8], [72, 29.2], [86, 25.2], [101, 21.6], [115.7, 18.8],
  [130, 16.3], [150, 13.6], [170, 11.6], [196, 9.6], [220, 8.1], [250, 6.4], [276, 5.2],
];
/** Côté d'une pile, par altitude. */
const LEG_WIDTH = [[0, 25], [57.6, 15.6], [115.7, 10.6], [276, 10.4]];

export const EIFFEL_HEIGHT_M = 330;
const FIRST_FLOOR_M = 57.6;
const SECOND_FLOOR_M = 115.7;
const TOP_FLOOR_M = 276;
const FOOTING_M = 4;
/** Fondation sous le sol affiché : le pied ne flotte pas sur un terrain qui descend. */
const FOUNDATION_M = 3;
/** Arches : rayon de l'intrados, altitude du centre, épaisseur du bandeau. */
const ARCH = { radiusM: 37, centreM: 2, bandM: 3.6, segments: 28 };

function along(table, h) {
  if (h <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [h1, v1] = table[i];
    if (h > h1) continue;
    const [h0, v0] = table[i - 1];
    return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0);
  }
  return table[table.length - 1][1];
}

/** Demi-largeur extérieure de la tour à l'altitude `h`. */
export const outerAt = (h) => along(PROFILE, h);
/** Demi-largeur du vide central à l'altitude `h` : nulle une fois les piles réunies. */
export const innerAt = (h) => Math.max(0, outerAt(h) - along(LEG_WIDTH, h));

const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const range = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);

/** Triangles non indexés à facettes franches ; `glow` dose la lumière reçue des projecteurs. */
class Iron {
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

  /** Tronc de cône d'axe vertical au centre de la tour. */
  drum(r0, r1, y0, y1, sides, color, glow) {
    for (let i = 0; i < sides; i++) {
      const a = (-i / sides) * Math.PI * 2;
      const b = (-(i + 1) / sides) * Math.PI * 2;
      const p = (r, t, y) => [Math.cos(t) * r, y, Math.sin(t) * r];
      this.quad(p(r0, a, y0), p(r0, b, y0), p(r1, b, y1), p(r1, a, y1), color, glow);
      this.tri([0, y1, 0], p(r1, a, y1), p(r1, b, y1), color, glow);
    }
  }
}

/** Les quatre faces : `(u, h, d)` donne le point d'abscisse `u`, à la distance `d` de l'axe. */
const FACES = [0, 1, 2, 3].map((k) => {
  const c = Math.round(Math.cos((k * Math.PI) / 2));
  const s = Math.round(Math.sin((k * Math.PI) / 2));
  return { at: (u, h, d) => [u * c + d * s, h, -u * s + d * c], normal: [s, 0, c] };
});

/** Panneau de treillis entre quatre coins `[bas gauche, bas droit, haut droit, haut gauche]`. */
function lattice(iron, [a, b, c, d], normal, main, color, glow, fine = true) {
  iron.strip(a, c, main, normal, color, glow);
  iron.strip(b, d, main, normal, color, glow);
  iron.strip(d, c, main * 1.25, normal, color, glow);
  if (!fine) return;
  const thin = main * 0.5;
  const [low, right, high, left] = [lerp(a, b, 0.5), lerp(b, c, 0.5), lerp(d, c, 0.5), lerp(a, d, 0.5)];
  iron.strip(low, right, thin, normal, color, glow);
  iron.strip(right, high, thin, normal, color, glow);
  iron.strip(high, left, thin, normal, color, glow);
  iron.strip(left, low, thin, normal, color, glow);
}

/** Les quatre piles entre deux altitudes : membrures en volume, faces en treillis. */
function legs(iron, heights, tone, { chord, brace }) {
  for (let i = 0; i + 1 < heights.length; i++) {
    const [y0, y1] = [heights[i], heights[i + 1]];
    const [o0, o1, i0, i1] = [outerAt(y0), outerAt(y1), innerAt(y0), innerAt(y1)];
    const [r0, r1] = [chord(y0), chord(y1)];
    const color = tone((y0 + y1) / 2);
    const inside = tone((y0 + y1) / 2, true);
    for (const face of FACES) {
      for (const side of [-1, 1]) {
        // Face extérieure de la pile, puis celle qui regarde le vide central.
        const span = (h, o, n, d) => [face.at(side * n, h, d), face.at(side * o, h, d)];
        const panel = (d0, d1) => {
          const [a, b] = span(y0, o0, i0, d0);
          const [d, c] = span(y1, o1, i1, d1);
          return [a, b, c, d];
        };
        lattice(iron, panel(o0, o1), face.normal, brace(y0), color, 0.55);
        if (i0 > 1) lattice(iron, panel(i0, i1), face.normal, brace(y0), inside, 1, false);
      }
      // Une membrure d'angle et une membrure de rive par face ; celle du vide central se partage.
      iron.post(face.at(o0, y0, o0), face.at(o1, y1, o1), r0, r1, color, 0.75);
      iron.post(face.at(i0, y0, o0), face.at(i1, y1, o1), r0 * 0.8, r1 * 0.8, color, 0.85);
      if (i0 > 1) {
        iron.post(face.at(-i0, y0, o0), face.at(-i1, y1, o1), r0 * 0.8, r1 * 0.8, color, 0.85);
        iron.post(face.at(i0, y0, i0), face.at(i1, y1, i1), r0 * 0.7, r1 * 0.7, inside, 1);
      }
    }
  }
}

/** Poutre en treillis qui ceinture les quatre faces entre deux altitudes. */
function girder(iron, y0, y1, cells, width, color, glow) {
  for (const face of FACES) {
    const o0 = outerAt(y0) + 0.3;
    const o1 = outerAt(y1) + 0.3;
    const low = range(-o0, o0, cells).map((u) => face.at(u, y0, o0));
    const high = range(-o1, o1, cells).map((u) => face.at(u, y1, o1));
    iron.strip(low[0], low[cells], width * 2, face.normal, color, glow);
    iron.strip(high[0], high[cells], width * 2, face.normal, color, glow);
    for (let i = 0; i < cells; i++) {
      iron.strip(low[i], high[i + 1], width, face.normal, color, glow);
      iron.strip(low[i + 1], high[i], width, face.normal, color, glow);
    }
  }
}

/** Plancher en anneau : dessus, dessous et chant, autour d'un vide de demi-côté `hole`. */
function deck(iron, half, hole, y0, y1, color, under, glow) {
  for (const face of FACES) {
    iron.quad(face.at(-half, y1, half), face.at(half, y1, half), face.at(hole, y1, hole), face.at(-hole, y1, hole), color, glow * 0.7);
    iron.quad(face.at(-hole, y0, hole), face.at(hole, y0, hole), face.at(half, y0, half), face.at(-half, y0, half), under, glow);
    iron.quad(face.at(-half, y0, half), face.at(half, y0, half), face.at(half, y1, half), face.at(-half, y1, half), color, glow);
    // Poutraison du dessous : les solives d'un côté à l'autre, reprises par deux sommiers.
    const count = Math.round(half / 2.6);
    for (const t of range(-1, 1, count)) {
      iron.quad(face.at(t * half, y0, half), face.at(t * hole, y0, hole), face.at(t * hole, y0 - 0.9, hole), face.at(t * half, y0 - 0.9, half), color, glow);
    }
    for (const r of [hole, (half + hole) / 2]) {
      iron.quad(face.at(-r, y0, r), face.at(r, y0, r), face.at(r, y0 - 1.3, r), face.at(-r, y0 - 1.3, r), color, glow);
    }
  }
}

/** Galerie d'un étage : frise en encorbellement, garde-corps, arcade et auvent. */
function gallery(iron, { foot, floor, half, from, bays, postM, roofM, depthM }, color, dark, glow) {
  for (const face of FACES) {
    iron.quad(face.at(-from, foot, from), face.at(from, foot, from), face.at(half, floor, half), face.at(-half, floor, half), color, glow);
    // Consoles : une nervure sombre par travée, qui scande la frise.
    for (const u of range(-1, 1, bays)) {
      iron.strip(face.at(u * from, foot, from + 0.15), face.at(u * half, floor, half + 0.15), postM * 1.2, face.normal, dark, glow * 0.6);
      iron.strip(face.at(u * half, floor, half), face.at(u * half, floor + roofM, half), postM, face.normal, color, glow);
    }
    const line = (y, width) => iron.strip(face.at(-half, y, half), face.at(half, y, half), width, face.normal, color, glow);
    line(floor + 0.6, 0.9);
    line(floor + roofM - 0.3, 0.8);
    const back = half - depthM;
    iron.quad(
      face.at(-half, floor + roofM, half), face.at(half, floor + roofM, half),
      face.at(back, floor + roofM + 0.5, back), face.at(-back, floor + roofM + 0.5, back), color, glow * 0.7,
    );
  }
}

/** Les quatre grandes arches sous le premier étage, et les montants qui les lient à la ceinture. */
function arches(iron, girderFoot, tone) {
  const { radiusM, centreM, bandM, segments } = ARCH;
  const angles = range(0, Math.PI, segments);
  for (const face of FACES) {
    const point = (r, t, back = 0) => {
      const h = centreM + Math.sin(t) * r;
      return { u: Math.cos(t) * r, h, p: face.at(Math.cos(t) * r, h, outerAt(h) + 0.25 - back) };
    };
    for (let i = 0; i < segments; i++) {
      const [a, b] = [point(radiusM, angles[i]), point(radiusM, angles[i + 1])];
      const [c, d] = [point(radiusM + bandM, angles[i + 1]), point(radiusM + bandM, angles[i])];
      // L'arche naît du flanc des piles : ce qui entre dans leur treillis n'est pas dessiné.
      if (Math.max(Math.abs(a.u), Math.abs(b.u)) > innerAt(Math.min(a.h, b.h)) + 2) continue;
      const color = tone((a.h + c.h) / 2);
      iron.strip(a.p, b.p, 1.1, face.normal, color, 1);
      iron.strip(d.p, c.p, 0.9, face.normal, color, 1);
      iron.strip(a.p, c.p, 0.4, face.normal, color, 1);
      iron.strip(b.p, d.p, 0.4, face.normal, color, 1);
      iron.strip(b.p, c.p, 0.4, face.normal, color, 1);
      // Le dessous de l'arche a une épaisseur : c'est elle qu'on voit d'en bas.
      iron.quad(a.p, b.p, point(radiusM, angles[i + 1], 1.4).p, point(radiusM, angles[i], 1.4).p, color, 1);
      if (c.h < girderFoot - 0.5) {
        iron.strip(c.p, face.at(c.u, girderFoot, outerAt(girderFoot) + 0.25), 0.4, face.normal, color, 0.9);
      }
    }
  }
}

/** Le sommet : plate-forme fermée, terrasse, campanile et antennes. */
function summit(iron, color, dark, glass) {
  iron.block(0, 0, 8.2, 8.2, 270.5, 270.6, dark, 1);
  for (const face of FACES) {
    iron.quad(face.at(-5.4, 268, 5.4), face.at(5.4, 268, 5.4), face.at(8.3, TOP_FLOOR_M, 8.3), face.at(-8.3, TOP_FLOOR_M, 8.3), color, 1);
    for (const u of range(-1, 1, 6)) {
      iron.strip(face.at(u * 7.4, 279.6, 7.4), face.at(u * 7.4, 282.4, 7.4), 0.25, face.normal, color, 1);
    }
    iron.strip(face.at(-7.4, 282.4, 7.4), face.at(7.4, 282.4, 7.4), 0.4, face.normal, color, 1);
    iron.strip(face.at(-7.4, 281, 7.4), face.at(7.4, 281, 7.4), 0.2, face.normal, color, 1);
    // Les arcs du campanile, de la terrasse à la lanterne.
    for (const side of [-1, 1]) {
      const curve = [[4.6, 286], [4.3, 290], [3.2, 293.5], [1.8, 295.5]].map(([r, h]) => face.at(side * r, h, r));
      for (let i = 0; i + 1 < curve.length; i++) iron.strip(curve[i], curve[i + 1], 0.7, face.normal, color, 1);
    }
  }
  iron.block(0, 0, 8.3, 8.3, TOP_FLOOR_M, 276.9, color, 1);
  iron.block(0, 0, 7.9, 7.9, 276.9, 279, glass, 0.9);
  iron.block(0, 0, 8.3, 8.3, 279, 279.6, color, 1);
  iron.block(0, 0, 4.6, 4.6, 279.6, 286, color, 1);
  iron.drum(1.5, 1.4, 286, 295.5, 8, dark, 1);
  iron.drum(2.6, 2.6, 295.5, 296.3, 8, color, 1);
  iron.drum(2.1, 1.3, 296.3, 300.5, 8, color, 1);
  // Mât d'émission : quatre membrures croisillonnées, les panneaux d'antennes en couronne.
  for (let h = 300.5; h < 320; h += 2.5) {
    const r = 1.05 - (h - 300.5) * 0.022;
    const above = r - 0.055;
    for (const face of FACES) {
      iron.strip(face.at(-r, h, r), face.at(-above, h + 2.5, above), 0.24, face.normal, dark, 0.8);
      iron.strip(face.at(-r, h, r), face.at(above, h + 2.5, above), 0.14, face.normal, dark, 0.8);
      iron.strip(face.at(-r, h, r), face.at(r, h, r), 0.14, face.normal, dark, 0.8);
      if (h > 303 && h < 316) iron.block(...[face.at(0, h, r + 0.5)].flatMap(([x, , z]) => [x, z]), 0.32, 0.32, h + 0.3, h + 2.1, color, 0.8);
    }
  }
  iron.drum(0.3, 0.15, 320.5, EIFFEL_HEIGHT_M, 5, dark, 0.5);
}

/**
 * Triangles de la tour.
 *
 * @param {Object} look Palette du thème, couleurs linéaires : `low`, `high`
 *        (le fer s'éclaircit en montant), `dark`, `stone`, `glass`, `pavilion`.
 * @returns {{positions:number[], normals:number[], colors:number[], glows:number[]}}
 */
export function buildEiffelTower(look) {
  const iron = new Iron();
  const tone = (h, inside = false) => {
    const color = lerp(look.low, look.high, Math.min(1, h / TOP_FLOOR_M));
    return inside ? lerp(color, look.dark, 0.4) : color;
  };

  // Un massif de maçonnerie par membrure, sur un soubassement commun à la pile.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const [o, n] = [outerAt(2), innerAt(2)];
      const mid = (o + n) / 2;
      iron.block(sx * mid, sz * mid, 15.5, 15.5, -FOUNDATION_M, 1, look.stone, 0.35);
      for (const x of [o, n]) for (const z of [o, n]) iron.block(sx * x, sz * z, 3.6, 3.6, 1, FOOTING_M, look.stone, 0.45, 0.72);
    }
  }

  const girderFoot = 46.5;
  legs(iron, [3.4, 13, 23, 33, 42, 50, FIRST_FLOOR_M], tone, { chord: () => 0.95, brace: () => 0.85 });
  legs(iron, [FIRST_FLOOR_M, 68, 78.5, 89, 99, 108, SECOND_FLOOR_M], tone, { chord: () => 0.7, brace: () => 0.6 });
  legs(iron, [SECOND_FLOOR_M, 126, 137, 148, 159, 169, 178, 187, 196, 204, 212, 219.5, 227, 234, 241, 247.5, 254, 260, 266, 271], tone, {
    chord: (h) => 0.62 - 0.25 * ((h - SECOND_FLOOR_M) / 160),
    brace: (h) => 0.5 - 0.15 * ((h - SECOND_FLOOR_M) / 160),
  });
  // Entre les piles encore séparées, des traverses à chaque niveau du fût.
  for (const h of [126, 137, 148, 159, 169, 178]) {
    for (const face of FACES) iron.strip(face.at(-innerAt(h), h, outerAt(h)), face.at(innerAt(h), h, outerAt(h)), 0.7, face.normal, tone(h), 0.9);
  }
  // Gaine des ascenseurs, du deuxième étage au sommet.
  for (let h = SECOND_FLOOR_M; h < TOP_FLOOR_M - 5; h += 10) {
    const top = Math.min(TOP_FLOOR_M, h + 10);
    for (const face of FACES) {
      iron.strip(face.at(-1.4, h, 1.4), face.at(-1.4, top, 1.4), 0.4, face.normal, look.dark, 0.9);
      iron.strip(face.at(-1.4, h, 1.4), face.at(1.4, top, 1.4), 0.25, face.normal, look.dark, 0.9);
    }
  }

  arches(iron, girderFoot, tone);
  girder(iron, girderFoot, 53, 18, 0.45, tone(50), 1);
  deck(iron, 35.2, 13, FIRST_FLOOR_M - 0.8, FIRST_FLOOR_M, tone(57), look.dark, 1);
  gallery(iron, { foot: 53, floor: FIRST_FLOOR_M, half: 35.4, from: outerAt(53) + 0.4, bays: 20, postM: 0.4, roofM: 4.2, depthM: 4 }, tone(57), look.dark, 1);
  // Trois pavillons, comme au relevé ; le quatrième côté reste ouvert.
  for (const [x, z, hx, hz] of [[0, 22.5, 12, 5], [22.5, 0, 5, 12], [-22.5, 0, 5, 12]]) {
    iron.block(x, z, hx, hz, FIRST_FLOOR_M, 62.8, look.pavilion, 0.8);
    iron.block(x, z, hx + 0.6, hz + 0.6, 62.8, 63.6, tone(60), 0.8);
  }

  girder(iron, 107.5, 112.5, 12, 0.35, tone(110), 1);
  deck(iron, 20.4, 4, SECOND_FLOOR_M - 0.7, SECOND_FLOOR_M, tone(115), look.dark, 1);
  gallery(iron, { foot: 112.5, floor: SECOND_FLOOR_M, half: 20.5, from: outerAt(112.5) + 0.3, bays: 14, postM: 0.32, roofM: 3.8, depthM: 3 }, tone(115), look.dark, 1);
  iron.block(0, 0, 10, 10, SECOND_FLOOR_M, 119.6, look.pavilion, 0.8);
  deck(iron, 16.6, 4, 119.6, 120.1, tone(120), look.dark, 1);

  // Plate-forme intermédiaire, où l'on changeait d'ascenseur.
  iron.block(0, 0, outerAt(196) + 0.4, outerAt(196) + 0.4, 195.7, 196.3, tone(196), 1);
  summit(iron, tone(TOP_FLOOR_M), look.dark, look.glass);

  return { positions: iron.positions, normals: iron.normals, colors: iron.colors, glows: iron.glows };
}
