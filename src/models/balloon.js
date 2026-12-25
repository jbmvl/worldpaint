/*
 * balloon — la montgolfière : enveloppe, suspentes, brûleur et nacelle.
 * ---------------------------------------------------------------------------
 * Une seule géométrie à couleurs de sommet, à facettes franches. Ce qui la
 * fait lire : des fuseaux bombés entre leurs coutures, une bouche ouverte à
 * fond sombre (sans lui on verrait le ciel à travers), et une petite nacelle
 * pendue à distance. Cinq motifs de toile, les deux mêmes couleurs.
 *
 * Contrat : origine à la bouche, +Y vers le haut, et `balloonRadiusAt` borne
 * l'enveloppe — un appelant peut y draper une banderole. Les faces regardent
 * dehors.
 */

import { Kit } from './kit.js';

/** Motifs de toile. Le premier est le motif par défaut. */
export const BALLOON_PATTERNS = ['gores', 'bands', 'spiral', 'zigzag', 'checks'];

/** Fuseaux de l'enveloppe, chacun en deux facettes de part et d'autre de son bombé. */
export const BALLOON_GORES = 16;
/** Retrait des coutures sur le rayon du bombé. */
const SEAM_INSET = 0.945;

/** Profil : rayon relatif par hauteur relative (0 à la bouche, 1 au sommet). */
const PROFILE = [
  { y: 0, r: 0.24 },
  { y: 0.08, r: 0.4 },
  { y: 0.2, r: 0.66 },
  { y: 0.34, r: 0.87 },
  { y: 0.48, r: 0.975 },
  { y: 0.62, r: 1 },
  { y: 0.76, r: 0.93 },
  { y: 0.87, r: 0.76 },
  { y: 0.95, r: 0.49 },
  { y: 0.99, r: 0.23 },
  { y: 1, r: 0 },
];

/** Anneaux construits, resserrés là où le profil tourne. */
const RINGS = [0, 0.05, 0.11, 0.18, 0.26, 0.35, 0.44, 0.53, 0.62, 0.7, 0.77, 0.83, 0.88, 0.92, 0.955, 0.98, 1];

/** Rayon relatif du profil à une hauteur relative donnée. Fonction pure. */
export function balloonRadiusAt(t) {
  const u = Math.min(1, Math.max(0, t));
  let i = 0;
  while (i < PROFILE.length - 2 && PROFILE[i + 1].y < u) i++;
  const a = PROFILE[i];
  const b = PROFILE[i + 1];
  const f = (u - a.y) / (b.y - a.y);
  return a.r + (b.r - a.r) * f;
}

const mod = (a, n) => ((a % n) + n) % n;

/**
 * La toile : quelle couleur (0 ou 1) au point (`u`, `v`) — `u` en facettes
 * autour (deux par fuseau), `v` en bandes depuis la bouche. Les bords obliques
 * sont à 45° dans ce repère, pour suivre la diagonale des facettes.
 */
const WEAVES = {
  gores: (u) => Math.floor(u / 2) % 2,
  bands: (u, v) => ((v >= 4 && v < 6) || (v >= 8 && v < 10) || v >= 13 ? 1 : 0),
  spiral: (u, v) => (mod(u - v, 16) < 8 ? 0 : 1),
  zigzag: (u, v) => {
    const row = v - Math.abs(mod(u, 8) - 4);
    return (row >= 3 && row < 6) || row >= 10 ? 1 : 0;
  },
  checks: (u, v) => (Math.floor(u / 4) + Math.floor((v + 1) / 3)) % 2,
};

const shade = ([r, g, b], gain) => [r * gain, g * gain, b * gain];

/** Barre à trois pans entre deux points : suspentes et montants. */
function strut(k, from, to, thickness, color) {
  const ring = ([x, y, z]) =>
    [0, 1, 2].map((i) => {
      const a = (i / 3) * Math.PI * 2;
      return [x + Math.cos(a) * thickness, y, z + Math.sin(a) * thickness];
    });
  const low = ring(from);
  const high = ring(to);
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    k.quad(low[i], high[i], high[j], low[j], color);
  }
}

function envelope(k, { radius, height, colors, pattern }) {
  const weave = WEAVES[pattern] || WEAVES.gores;
  const slices = BALLOON_GORES * 2;
  const turns = Array.from({ length: slices }, (_, s) => {
    const a = (s / slices) * Math.PI * 2;
    return [Math.cos(a), Math.sin(a), s % 2 === 0 ? SEAM_INSET : 1];
  });
  const rings = RINGS.map((t) => {
    const reach = balloonRadiusAt(t) * radius;
    return turns.map(([cos, sin, inset]) => [cos * (reach * inset), t * height, sin * (reach * inset)]);
  });
  const skirt = shade(colors[0], 0.55);
  const last = rings.length - 2;
  // Jupe sombre à la bouche, calotte unie au sommet.
  const paint = (band, s, u, v) => (band === 0 ? skirt : band >= last - 1 ? colors[0] : colors[weave(s + u, band + v)]);

  for (let band = 0; band <= last; band++) {
    const low = rings[band];
    const high = rings[band + 1];
    for (let s = 0; s < slices; s++) {
      const n = (s + 1) % slices;
      if (band === last) {
        k.tri(low[s], high[s], low[n], colors[0]);
      } else if (pattern === 'zigzag' && s % 8 < 4) {
        // La branche descendante du chevron coupe la facette dans l'autre sens.
        k.tri(low[s], high[s], low[n], paint(band, s, 1 / 3, 1 / 3));
        k.tri(low[n], high[s], high[n], paint(band, s, 2 / 3, 2 / 3));
      } else {
        k.tri(low[s], high[s], high[n], paint(band, s, 1 / 3, 2 / 3));
        k.tri(low[s], high[n], low[n], paint(band, s, 2 / 3, 1 / 3));
      }
    }
  }

  // Le fond de la bouche, tourné vers le sol.
  const inside = shade(colors[0], 0.12);
  const centre = [0, RINGS[1] * height, 0];
  for (let s = 0; s < slices; s++) k.tri(centre, rings[1][s], rings[1][(s + 1) % slices], inside);
}

function gondola(k, { radius, basket }) {
  const width = radius * 0.27;
  const depth = radius * 0.22;
  const top = -radius * 0.34;
  const floor = top - radius * 0.22;
  const rim = shade(basket, 0.5);
  const cable = shade(basket, 0.3);

  k.taper({ width: width * 0.86, depth: width * 0.86, widthTop: width, depthTop: width, height: top - floor, y: floor, color: basket });
  k.box({ width: width * 1.1, depth: width * 1.1, height: depth * 0.14, y: top - depth * 0.07, color: rim });

  const mouth = balloonRadiusAt(0) * radius * SEAM_INSET * Math.SQRT1_2;
  const corner = width * 0.5;
  for (const [x, z] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
    strut(k, [x * corner, top, z * corner], [x * mouth, 0, z * mouth], radius * 0.012, cable);
  }

  // Le brûleur et sa flamme, entre la nacelle et la bouche.
  const burner = -radius * 0.14;
  k.box({ width: width * 0.4, depth: width * 0.4, height: radius * 0.05, y: burner, color: cable });
  k.cylinder({ radiusBottom: radius * 0.045, radiusTop: 0, height: radius * 0.15, radial: 5, y: burner + radius * 0.05, color: [3.5, 1.4, 0.12], cap: false });
}

/**
 * Géométrie d'une montgolfière.
 *
 * @param {Object} options
 * @param {number} options.radius Rayon maximal de l'enveloppe, en mètres.
 * @param {number} options.height Hauteur de l'enveloppe, de la bouche au sommet.
 * @param {number[]} options.colorA Première couleur de toile (linéaire).
 * @param {number[]} options.colorB Seconde couleur de toile.
 * @param {number[]} options.basket Osier de la nacelle.
 * @param {string} [options.pattern] Un des `BALLOON_PATTERNS`.
 */
export function createBalloonGeometry(THREE, { radius, height, colorA, colorB, basket, pattern = BALLOON_PATTERNS[0] }) {
  const k = new Kit();
  envelope(k, { radius, height, colors: [colorA, colorB], pattern });
  gondola(k, { radius, basket });
  return k.toGeometry(THREE, 'balloon');
}
