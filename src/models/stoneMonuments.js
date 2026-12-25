/*
 * stoneMonuments — trois monuments de départ et d'arrivée, aux cotes réelles :
 * l'arc de triomphe de l'Étoile, la porte de Brandebourg, le Colisée. Leurs
 * arches et leurs colonnades sont ajourées, ce qu'une emprise extrudée ne sait
 * pas rendre.
 *
 * Repère : origine au sol, au centre, +Y vers le haut, la grande dimension
 * selon X. Les normales regardent le dehors : le biais des ombres s'appuie
 * dessus. Fonctions pures, sans tirage.
 */

import { Solid } from './solid.js';

/** Fondation sous le sol affiché : le pied ne flotte pas sur un terrain qui descend. */
const FOUNDATION_M = 3;

export function buildTriumphalArch({ stone, light, dark, relief }) {
  const s = new Solid();
  const hx = 23, hz = 11.5, top = 38, foot = -FOUNDATION_M;
  const main = { centre: 0, half: 7.3, crown: 29.2, segments: 14 };
  const side = { centre: 0, half: 4.2, crown: 18.7, segments: 10 };
  const across = (z, turn = 1) => (u, y) => [u * turn, y, z];
  const along = (x, turn = 1) => (u, y) => [x, y, u * turn];
  for (const sign of [-1, 1]) {
    s.holedWall(across(sign * hz, sign), -hx, hx, foot, top, main, stone, 0.75);
    s.holedWall(along(sign * hx, -sign), -hz, hz, foot, top, side, stone, 0.75);
    s.holedWall(along(sign * main.half, sign), -hz, hz, foot, main.crown - main.half, side, light, 1);
    s.vault(along(sign * main.half, -sign), along(sign * hx, -sign), foot, side, light, 1);
    // Socles, hauts-reliefs des piles et leurs tables sculptées.
    for (const face of [-1, 1]) {
      const x = sign * 15.2;
      s.block(x, face * (hz + 0.5), 7.2, 0.7, foot, 4.5, light, 0.75);
      s.block(x, face * (hz + 0.7), 3.8, 1, 4.5, 16.5, relief, 0.7, 0.72);
      s.block(x, face * (hz + 0.1), 4.6, 0.35, 21, 26.5, relief, 0.65);
    }
  }
  // La voûte seule : ses piédroits sont les murs percés du passage latéral.
  s.vault(across(-hz), across(hz), main.crown - main.half, main, light, 1);
  s.block(0, 0, hx + 0.4, hz + 0.4, 30.6, 31.6, light, 0.7);
  s.block(0, 0, hx + 0.25, hz + 0.25, 34.2, 37, relief, 0.7);
  s.block(0, 0, hx + 1.9, hz + 1.9, top, 40.4, light, 0.7);
  s.block(0, 0, hx, hz, 40.4, 47, stone, 0.6);
  s.block(0, 0, hx + 0.6, hz + 0.6, 46.4, 47.4, light, 0.6);
  s.block(0, 0, 12, 7, 47.4, 49.5, stone, 0.4);
  // Boucliers de l'attique.
  for (let i = 0; i < 9; i++) for (const face of [-1, 1]) {
    const rim = Array.from({ length: 10 }, (_, k) => [-20 + i * 5 + Math.cos(k * Math.PI / 5) * 1.15, 43.3 + Math.sin(k * Math.PI / 5) * 1.15, face * (hz + 0.1)]);
    const boss = [-20 + i * 5, 43.3, face * (hz + 0.5)];
    for (let k = 0; k < 10; k++) s.tri(boss, rim[face > 0 ? k : (k + 1) % 10], rim[face > 0 ? (k + 1) % 10 : k], dark, 0.35);
  }
  return s;
}

export function buildColumnGate({ stone, light, dark, copper }) {
  const s = new Solid();
  const foot = -FOUNDATION_M;
  const rows = [-16.6, -10.2, -3.6, 3.6, 10.2, 16.6];
  const column = (x, z, top = 13.4, r = 0.9) => {
    const ring = (r, y) => Array.from({ length: 10 }, (_, i) => [x + Math.cos(i * Math.PI / 5) * r, y, z + Math.sin(i * Math.PI / 5) * r]);
    const low = ring(r, foot), high = ring(r * 0.82, top - 0.8);
    for (let i = 0; i < 10; i++) s.quad(low[(i + 1) % 10], low[i], high[i], high[(i + 1) % 10], stone, 0.9);
    s.block(x, z, r * 1.17, r * 1.17, top - 0.8, top, light, 0.9);
    s.block(x, z, r * 1.22, r * 1.22, foot, 0.4, light, 0.9);
  };
  for (const x of rows) {
    for (const z of [-5.4, 5.4]) column(x, z);
    s.block(x, 0, 0.75, 4.4, foot, 13.4, stone, 1);
  }
  s.block(0, 0, 18.2, 6.8, 13.4, 14.8, light, 0.8);
  s.block(0, 0, 17.9, 6.5, 14.8, 16.4, stone, 0.8);
  for (let i = 0; i < 24; i++) for (const face of [-1, 1]) s.block(-17.2 + i * 1.496, face * 6.5, 0.28, 0.14, 14.9, 16.3, dark, 0.7);
  s.block(0, 0, 18.7, 7.3, 16.4, 17.2, light, 0.7);
  s.block(0, 0, 13, 5.6, 17.2, 19.4, stone, 0.7);
  s.block(0, 0, 8.6, 4.8, 19.4, 20.4, stone, 0.7);
  s.block(0, 0, 4, 3.2, 20.4, 21.2, light, 0.7);
  // Les deux pavillons : une aile contre la porte, un petit temple en avant.
  for (const side of [-1, 1]) {
    const wing = side * 25.6, temple = side * 26;
    s.block(wing, 0, 6.6, 3.2, foot, 9.6, stone, 0.7);
    for (const dx of [-6.6, -2.2, 2.2, 6.6]) for (const z of [-4.6, 4.6]) column(wing + dx, z, 9.6, 0.55);
    s.block(wing, 0, 7.8, 5.5, 9.6, 11.8, light, 0.7);
    s.block(temple, -15, 3.9, 6.8, foot, 9.6, stone, 0.7);
    for (const dx of [-5, -1.7, 1.7, 5]) column(temple + dx, -23, 9.6, 0.55);
    for (const z of [-19, -15, -11]) for (const dx of [-5, 5]) column(temple + dx, z, 9.6, 0.55);
    s.block(temple, -15, 5.9, 9, 9.6, 11.8, light, 0.7);
    const [west, east, front, back, ridge] = [temple - 6.1, temple + 6.1, -24.2, -5.8, 14];
    s.tri([west, 11.8, front], [temple, ridge, front], [east, 11.8, front], stone, 0.7);
    s.tri([west, 11.8, back], [east, 11.8, back], [temple, ridge, back], stone, 0.7);
    s.quad([west, 11.8, back], [temple, ridge, back], [temple, ridge, front], [west, 11.8, front], dark, 0.2);
    s.quad([east, 11.8, front], [temple, ridge, front], [temple, ridge, back], [east, 11.8, back], dark, 0.2);
  }
  // Quadrige : il regarde la ville, du côté des Z négatifs.
  const y = 21.2;
  for (const x of [-2.4, -0.8, 0.8, 2.4]) {
    s.block(x, -1.7, 0.36, 1.15, y + 1.2, y + 2.3, copper, 0.35);
    s.post([x, y + 2, -2.6], [x, y + 3.3, -3.3], 0.3, 0.2, copper, 0.35);
    s.block(x, -3.5, 0.18, 0.42, y + 3, y + 3.4, copper, 0.35);
    for (const z of [-2.6, -0.8]) for (const dx of [-0.22, 0.22]) s.block(x + dx, z, 0.1, 0.1, y, y + 1.3, copper, 0.35);
  }
  s.block(0, 1.2, 1.2, 0.8, y + 0.5, y + 1.7, copper, 0.35);
  s.block(0, 1.2, 0.5, 0.45, y + 1.7, y + 4.1, copper, 0.35, 0.55);
  s.block(0, 1.2, 0.24, 0.24, y + 4.1, y + 4.7, copper, 0.35);
  for (const sign of [-1, 1]) s.quad([sign * 0.2, y + 3.6, 1.5], [sign * 1.7, y + 4.4, 2.1], [sign * 1.3, y + 2.7, 2], [sign * 0.2, y + 2.6, 1.5], copper, 0.35);
  s.post([0.75, y + 1.7, 0.9], [0.75, y + 5.4, 0.9], 0.07, 0.07, copper, 0.35);
  s.block(0.75, 0.9, 0.42, 0.1, y + 5, y + 5.8, copper, 0.35);
  return s;
}

/** Travées du Colisée sur le tour complet, et ce qui reste de l'enceinte extérieure : le demi-tour nord. */
const BAYS = 80;
const OUTER_BAYS = [40, 80];
const OUTER = { rx: 94, rz: 78 };
const INNER = { rx: 81, rz: 65 };
/** Crête de l'anneau intérieur, travée par travée ; seize travées, qui divisent le tour. */
const RUIN_M = [27, 27, 31, 33, 33, 30, 26, 28, 28, 28, 34, 34, 29, 25, 25, 30];
/** Le plancher de l'arène domine le terrain, que l'ellipse laisserait percer. */
const ARENA_M = 4;

export function buildAmphitheatre({ stone, light, dark, shade }) {
  const s = new Solid();
  const foot = -FOUNDATION_M;
  const at = ({ rx, rz }, turn, y, inset = 0) => [Math.cos(turn) * (rx - inset), y, Math.sin(turn) * (rz - inset)];
  const turnOf = (bay) => (bay / BAYS) * Math.PI * 2;

  /** Une travée : ses étages d'arcades, le fond sombre du couloir, un bandeau par étage. */
  const bay = (ring, i, floors, depth) => {
    const t0 = turnOf(i), t1 = turnOf(i + 1);
    const wall = (inset) => (u, y) => at(ring, t1 + (t0 - t1) * u, y, inset);
    const chord = Math.hypot(...at(ring, t0, 0).map((v, k) => v - at(ring, t1, 0)[k]));
    for (const [y0, y1] of floors) {
      const half = 2.1 / chord;
      const hole = { centre: 0.5, half, crown: 0, segments: 6 };
      const spring = y1 - 2.4 - 2.1;
      const place = (inset) => (u, y) => wall(inset)(u, y > -half - 1e-9 && y <= 1e-9 ? spring + (y + half) * chord : y);
      const base = y0 === 0 ? foot : y0 + 0.9;
      s.holedWall(place(0), 0, 1, base, y1, hole, stone, 0.7);
      s.vault(place(depth), place(0), base, hole, light, 0.7);
      const end = wall(depth - 0.3);
      s.quad(end(0.5 - half, base), end(0.5 + half, base), end(0.5 + half, y1 - 2), end(0.5 - half, y1 - 2), shade, 0.3);
      if (y0 > 0) s.quad(wall(0)(0, y0), wall(0)(1, y0), wall(0)(1, base), wall(0)(0, base), stone, 0.7);
      const lip = [wall(0)(0, y1 - 0.8), wall(0)(1, y1 - 0.8), wall(0)(1, y1), wall(0)(0, y1)];
      const out = [wall(-0.6)(0, y1 - 0.8), wall(-0.6)(1, y1 - 0.8), wall(-0.6)(1, y1), wall(-0.6)(0, y1)];
      s.quad(...out, light, 0.7);
      s.quad(lip[3], lip[2], out[2], out[3], light, 0.5);
      s.quad(lip[0], lip[1], out[1], out[0], light, 0.9);
    }
  };
  /** Anneau de `a` à `b` : tourné vers le dehors s'il monte, vers le centre et le ciel s'il descend. */
  const band = (a, ya, b, yb, i, color, glow) => s.quad(at(a, turnOf(i + 1), ya), at(a, turnOf(i), ya), at(b, turnOf(i), yb), at(b, turnOf(i + 1), yb), color, glow);
  const shrink = (ring, m) => ({ rx: ring.rx - m, rz: ring.rz - m });

  for (let i = 0; i < BAYS; i++) {
    const outer = i >= OUTER_BAYS[0] && i < OUTER_BAYS[1];
    bay(INNER, i, [[0, 12], [12, 24]], 2.9);
    // Le couronnement de l'anneau intérieur est ruiné : une cassure franche entre deux travées.
    const top = RUIN_M[i % RUIN_M.length], next = RUIN_M[(i + 1) % BAYS % RUIN_M.length];
    const inside = shrink(INNER, 3);
    band(INNER, 24, INNER, top, i, stone, 0.6);
    band(inside, top, inside, 18, i, stone, 0.4);
    band(INNER, top, inside, top, i, light, 0.4);
    if (top !== next) {
      const t = turnOf(i + 1);
      s.quad(at(INNER, t, top), at(inside, t, top), at(inside, t, next), at(INNER, t, next), stone, 0.4);
    }
    // Gradins, du couloir haut à l'arène.
    const steps = [[78, 62, 22], [70, 54, 15], [60, 44, 11], [50, 34, 7.5], [43, 27, 5.5]];
    for (let k = 1; k < steps.length; k++) {
      const [ax, az, ay] = steps[k - 1], [bx, bz, by] = steps[k];
      const edge = { rx: bx + 1.2, rz: bz + 1.2 };
      band({ rx: ax, rz: az }, ay, edge, by + 1.6, i, k % 2 ? stone : light, 0.7);
      band(edge, by + 1.6, { rx: bx, rz: bz }, by, i, dark, 0.7);
    }
    const [ax, az, ay] = steps[steps.length - 1];
    s.tri(at({ rx: ax, rz: az }, turnOf(i + 1), ARENA_M), at({ rx: ax, rz: az }, turnOf(i), ARENA_M), [0, ARENA_M, 0], light, 0.5);
    band({ rx: ax, rz: az }, ay, { rx: ax, rz: az }, ARENA_M, i, dark, 0.6);
    if (!outer) continue;

    bay(OUTER, i, [[0, 13], [13, 25], [25, 37]], 3.6);
    // Attique plein, une petite baie carrée une travée sur deux.
    band(OUTER, 37, OUTER, 48.5, i, stone, 0.6);
    const back = shrink(OUTER, 4);
    band(back, 48.5, back, foot, i, stone, 0.5);
    band(OUTER, 48.5, back, 48.5, i, light, 0.4);
    // Côté gradins, les galeries s'ouvrent en baies sombres.
    for (const [low, high] of [[28, 34], [39, 43]]) {
      const [from, to] = [turnOf(i + 0.28), turnOf(i + 0.72)];
      s.quad(at(back, to, high, 0.12), at(back, from, high, 0.12), at(back, from, low, 0.12), at(back, to, low, 0.12), shade, 0.3);
    }
    if (i % 2) {
      const t = (u) => turnOf(i) + (turnOf(i + 1) - turnOf(i)) * u;
      s.quad(at(OUTER, t(0.62), 41, -0.12), at(OUTER, t(0.38), 41, -0.12), at(OUTER, t(0.38), 43.4, -0.12), at(OUTER, t(0.62), 43.4, -0.12), shade, 0.3);
    }
  }
  // Les deux bouts de l'enceinte, repris en éperons de brique.
  for (const bayIndex of OUTER_BAYS) {
    const t = turnOf(bayIndex);
    const [x0, , z0] = at(OUTER, t, 0), [x1] = at(OUTER, t, 0, 4);
    for (let k = 0; k < 5; k++) s.block((x0 + x1) / 2, z0 + 1.5 + k * 3, 2, 1.5, foot, 48.5 - 9 * k, k % 2 ? light : stone, 0.6);
  }
  return s;
}
