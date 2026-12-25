/*
 * publicFacade — ce qui distingue un palais public d'un immeuble : pilastres
 * entre les travées, corniche, fronton sur la façade d'entrée, horloge d'une
 * gare. Le mur, le toit et les baies restent ceux de
 * `buildingLayer`, dont on suit la grille : un pilastre ne coupe jamais une
 * fenêtre. Quels édifices en portent, et leurs cotes, se lit dans le thème
 * (`personalities.<kind>.order`).
 */
import { pushFacetQuad, pushPanel } from './panelGeometry.js';

const CLOCK_SIDES = 16;

/** Prisme droit plaqué contre le mur, de `from` à `to` le long du pan, sans dos ; le dessous seulement s'il se voit. */
function pushRelief(walls, at, from, to, bottom, top, lift, color, { under = false } = {}) {
  const ends = [[from, 0], [from, lift], [to, lift], [to, 0]].map(([u, l]) => at(u, l));
  for (let i = 0; i < 3; i++) {
    const p = ends[i], q = ends[i + 1];
    const length = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    pushPanel(walls, { x: p.x, y: p.z }, { x: q.x, y: q.z }, bottom, top, (q.z - p.z) / length, -(q.x - p.x) / length, color, color);
  }
  const level = (y) => ends.map((p) => ({ x: p.x, y, z: p.z }));
  const [a, b, c, d] = level(top);
  pushFacetQuad(walls, a, d, c, b, color);
  if (under) pushFacetQuad(walls, ...level(bottom), color);
}

/** Triangle ou éventail dans le plan du mur, face au dehors. */
function pushFan(walls, points, nx, nz, color) {
  for (let i = 1; i < points.length - 1; i++) {
    for (const p of [points[0], points[i + 1], points[i]]) {
      walls.positions.push(p.x, p.y, p.z);
      walls.normals.push(nx, 0, nz);
      walls.colors.push(...color);
    }
  }
}

/**
 * L'ordre d'un pan.
 *
 * @param {Object} walls Accumulateur de la géométrie opaque.
 * @param {{x:number,y:number}} a Pan, dans le sens où le mur le dessine.
 * @param {{x:number,y:number}} b
 * @param {Object} site
 * @param {number} site.floor Sol le plus haut au pied du pan.
 * @param {number} site.eaves Égout.
 * @param {{columns:number, first:number, spacing:number}} site.grid Grille des baies (`windowGrid`).
 * @param {number} site.bayM Largeur d'une baie.
 * @param {boolean} site.front Façade d'entrée : elle seule porte fronton et horloge.
 * @param {Object} site.order `personalities.<kind>.order`, couleurs linéaires.
 * @param {number[]} site.wall Couleur du mur.
 */
export function appendPublicFacade(walls, a, b, nx, nz, { floor, eaves, grid, bayM, front, order, wall }) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const height = eaves - floor;
  if (length < 3 || height < 5) return;
  const ux = (b.x - a.x) / length, uz = (b.y - a.y) / length;
  const at = (along, lift) => ({ x: a.x + ux * along + nx * lift, z: a.y + uz * along + nz * lift });
  const stone = wall.map((c) => Math.min(1, c * order.shade));

  const corniceBottom = eaves - order.corniceM;
  pushRelief(walls, at, 0, length, corniceBottom, eaves, order.corniceOutM, stone, { under: true });

  const clear = grid.spacing - bayM;
  if (order.pilasterM && grid.columns > 1 && clear > order.pilasterM + 0.5) {
    for (let c = 0; c <= grid.columns; c++) {
      const along = grid.first + (c - 0.5) * grid.spacing;
      const half = order.pilasterM / 2;
      if (along - half < 0 || along + half > length) continue;
      pushRelief(walls, at, along - half, along + half, floor, corniceBottom, order.reliefM, stone);
    }
  }
  if (!front) return;

  const middle = length / 2;
  const span = Math.min(length * 0.45, order.pedimentMaxM);
  let crown = eaves;
  if (order.pedimentMaxM && span >= 6) {
    const rise = span * 0.2;
    const lift = order.corniceOutM;
    const point = (u, y, l) => ({ ...at(u, l), y });
    const feet = [point(middle - span / 2, eaves, lift), point(middle + span / 2, eaves, lift), point(middle, eaves + rise, lift)];
    const back = [point(middle - span / 2, eaves, -lift), point(middle + span / 2, eaves, -lift), point(middle, eaves + rise, -lift)];
    pushFan(walls, feet, nx, nz, stone);
    pushFan(walls, [back[1], back[0], back[2]], -nx, -nz, stone);
    pushFacetQuad(walls, feet[0], feet[2], back[2], back[0], stone);
    pushFacetQuad(walls, feet[2], feet[1], back[1], back[2], stone);
    crown = eaves + rise;
  }
  if (order.clock) {
    const { radiusM, dial, hands } = order.clock;
    // Un attique porte l'horloge au-dessus de l'égout.
    const half = radiusM * 1.6, top = eaves + radiusM * 3;
    if (length > half * 4) {
      const lift = order.corniceOutM;
      pushRelief(walls, at, middle - half, middle + half, eaves, top, lift, stone);
      pushRelief(walls, (u, l) => at(length - u, -l), length - middle - half, length - middle + half, eaves, top, lift, stone);
      const y = eaves + radiusM * 1.5;
      const disc = Array.from({ length: CLOCK_SIDES }, (_, i) => {
        const turn = i / CLOCK_SIDES * Math.PI * 2;
        return { ...at(middle + Math.cos(turn) * radiusM, lift + 0.05), y: y + Math.sin(turn) * radiusM };
      });
      pushFan(walls, disc, nx, nz, dial);
      // Dix heures dix, l'heure des horloges d'enseigne.
      for (const [turn, reach] of [[Math.PI * 0.83, 0.55], [Math.PI / 6, 0.8]]) {
        const du = Math.cos(turn), dy = Math.sin(turn), w = radiusM * 0.06;
        const corner = (r, s) => ({ ...at(middle + du * r - dy * s, lift + 0.09), y: y + dy * r + du * s });
        pushFan(walls, [corner(0, -w), corner(radiusM * reach, -w), corner(radiusM * reach, w), corner(0, w)], nx, nz, hands);
      }
      crown = Math.max(crown, top);
    }
  }
  return crown;
}
