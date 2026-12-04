/*
 * Les baies religieuses, les tours et le couronnement d’un château suivent
 * l’empreinte réelle. Le thème porte leurs proportions ; aucune grille de
 * fenêtres d’habitation ni volume de château indépendant ne recouvre le
 * bâtiment.
 */
import { pushLabelQuad, LABEL_PX_PER_M, labelFontPxForCellHeight } from '../materials/labelAtlas.js';
import { srgb } from '../core/color.js';
import { Kit } from './furnitureKit.js';
import { pointInRing } from './furniturePlacement.js';

export function appendChurchWindows(openings, walls, a, b, nx, nz, base, eaves, ground, look) {
  if (!look) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const count = length < look.widthM * 3 ? 0 : Math.max(1, Math.floor(length / look.spacingM));
  const half = look.widthM / 2;
  const glass = srgb(look.glass);
  for (let i = 0; i < count && openings.panes < openings.budget; i++) {
    const along = length * (i + 1) / (count + 1);
    const floor = Math.max(base, ...ground.y);
    const sill = floor + look.sillM;
    const head = Math.min(eaves - 0.4, sill + look.heightM);
    if (head - sill < half * 2) continue;
    const shoulder = head - half;
    const point = (u, y) => [a.x + (b.x - a.x) * u / length + nx * 0.075, y, a.y + (b.y - a.y) * u / length + nz * 0.075];
    const vertices = [point(along - half, sill), point(along + half, sill), point(along + half, shoulder), point(along, head), point(along - half, shoulder)];
    for (let j = 1; j < vertices.length - 1; j++) {
      for (const v of [vertices[0], vertices[j + 1], vertices[j]]) {
        walls.positions.push(...v);
        walls.normals.push(nx, 0, nz);
        walls.colors.push(...glass);
      }
    }
    openings.panes++;
  }
}

export function castleTowers(footprint, box, base, top, look) {
  const profile = look.towers;
  if (!profile) return [];
  const radius = Math.max(profile.minRadiusM, Math.min(profile.maxRadiusM, box.short * profile.radiusRatio));
  const towers = [];
  const ux = Math.cos(box.angle), uz = Math.sin(box.angle);
  for (const u of [-1, 1]) for (const v of [-1, 1]) {
    const corner = { x: box.cx + u * box.long * ux - v * box.short * uz, z: box.cz + u * box.long * uz + v * box.short * ux };
    const vertex = footprint.reduce((best, p) => Math.hypot(p.x - corner.x, p.z - corner.z) < Math.hypot(best.x - corner.x, best.z - corner.z) ? p : best);
    const dx = box.cx - vertex.x, dz = box.cz - vertex.z;
    const distance = Math.hypot(dx, dz) || 1;
    const x = vertex.x + dx / distance * radius, z = vertex.z + dz / distance * radius;
    if (!pointInRing(footprint, x, z) || towers.some(t => Math.hypot(t.x - x, t.z - z) < radius * 2)) continue;
    const height = top - base + profile.riseM;
    const kit = new Kit();
    if (profile.form === 'square') {
      kit.box({ width: radius * 2, height, depth: radius * 2, yaw: -box.angle, color: look.wall });
      if (look.crown) {
        const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: (a * ux - b * uz) * radius, z: (a * uz + b * ux) * radius }));
        appendBattlements(kit, ring, height, look.crown, look.wall);
      }
    } else {
      kit.cylinder({ radiusBottom: radius, radiusTop: radius, height, radial: 10, color: look.wall });
      kit.cylinder({ radiusBottom: radius * 1.15, radiusTop: 0, height: radius * profile.roofRatio, radial: 10, y: height, color: look.roof });
    }
    towers.push({ x, z, kit });
  }
  return towers;
}

/**
 * Couronnement d’un mur au sommet `top` de l’anneau `ring` ({x, z}, dans
 * le repère de `kit`) : sur chaque pan, un parapet qui déborde du nu du mur
 * sur des consoles — le mâchicoulis —, puis des merlons. Les merlons partent
 * du milieu du pan : le motif ne dépend que de la géométrie, pas du sens de
 * parcours.
 */
export function appendBattlements(kit, ring, top, crown, wall) {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  const side = area > 0 ? 1 : -1;
  const { thicknessM: thickness, overhangM: overhang, parapetM: parapet, merlonM: merlon, gapM: gap, merlonHeightM: merlonHeight } = crown;
  const offset = overhang - thickness / 2;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < merlon) continue;
    const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
    const nx = uz * side, nz = -ux * side;
    const at = (along, out) => ({ x: (a.x + b.x) / 2 + ux * along + nx * out, z: (a.z + b.z) / 2 + uz * along + nz * out });
    const frame = { ux, uz, nx, nz };
    // Prolongé du débord aux deux bouts : les parapets de deux pans se rejoignent à l’angle.
    const low = top - (overhang > 0 ? parapet * 0.45 : 0);
    block(kit, frame, at(0, offset), length + overhang * 2, thickness, low, top + (overhang > 0 ? parapet * 0.55 : parapet), wall, overhang > 0);
    const crest = top + (overhang > 0 ? parapet * 0.55 : parapet);
    const step = merlon + gap;
    const half = Math.floor((length / 2 - merlon / 2) / step);
    for (let k = -half; k <= half; k++) block(kit, frame, at(k * step, offset), merlon, thickness, crest, crest + merlonHeight, wall, false);
    if (overhang > 0 && crown.corbelM > 0) {
      const count = Math.floor(length / crown.corbelSpacingM / 2);
      for (let k = -count; k <= count; k++) {
        block(kit, frame, at(k * crown.corbelSpacingM, overhang / 2), 0.35, overhang, low - crown.corbelM, low, crown.shade, true, false);
      }
    }
  }
}

/**
 * Pavé le long d’un pan (`ux, uz` le long, `nx, nz` vers l’extérieur), sans
 * les faces qu’on ne voit jamais : le dessous quand il repose, le dessus et le
 * dos d’une console collée sous le parapet et contre le mur.
 */
function block(kit, { ux, uz, nx, nz }, c, width, depth, y0, y1, color, bottom, closed = true) {
  const p = (u, n, y) => [c.x + ux * u * width / 2 + nx * n * depth / 2, y, c.z + uz * u * width / 2 + nz * n * depth / 2];
  const face = (q, outward) => {
    const [a, b, d] = q;
    const cross = [
      (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]),
      (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]),
      (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]),
    ];
    if (cross[0] * outward[0] + cross[1] * outward[1] + cross[2] * outward[2] < 0) q.reverse();
    kit.quad(q[0], q[1], q[2], q[3], color);
  };
  face([p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1)], [nx, 0, nz]);
  if (closed) face([p(-1, -1, y0), p(1, -1, y0), p(1, -1, y1), p(-1, -1, y1)], [-nx, 0, -nz]);
  face([p(1, -1, y0), p(1, 1, y0), p(1, 1, y1), p(1, -1, y1)], [ux, 0, uz]);
  face([p(-1, -1, y0), p(-1, 1, y0), p(-1, 1, y1), p(-1, -1, y1)], [-ux, 0, -uz]);
  if (closed) face([p(-1, -1, y1), p(1, -1, y1), p(1, 1, y1), p(-1, 1, y1)], [0, 1, 0]);
  if (bottom) face([p(-1, -1, y0), p(1, -1, y0), p(1, 1, y0), p(-1, 1, y0)], [0, -1, 0]);
}

export function appendRetailSign(walls, labels, atlas, a, b, nx, nz, floor, name, look) {
  if (!name || !look.sign) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const width = Math.min(look.sign.widthM, length - 1);
  if (width <= 0) return;
  const height = look.sign.heightM;
  const ux = (b.x - a.x) / length, uz = (b.y - a.y) / length;
  const cx = (a.x + b.x) / 2 + nx * 0.12, cz = (a.y + b.y) / 2 + nz * 0.12;
  const bottom = floor + look.sign.bottomM;
  const left = { x:cx - ux * width/2, y:cz - uz * width/2 };
  const right = { x:cx + ux * width/2, y:cz + uz * width/2 };
  const vertices = [[left.x,bottom,left.y],[left.x,bottom+height,left.y],[right.x,bottom,right.y],[right.x,bottom+height,right.y]];
  for(const i of [0,1,2,2,1,3]) {
    walls.positions.push(...vertices[i]);walls.normals.push(nx,0,nz);walls.colors.push(...look.front);
  }
  const uv = atlas.place(name,{
    maxWidthPx:width * LABEL_PX_PER_M,
    maxFontPx:labelFontPxForCellHeight(height * 0.8 * LABEL_PX_PER_M),
    color:look.sign.ink,
  });
  if (!uv) return;
  const halfWidth = Math.min(width,uv.widthPx/LABEL_PX_PER_M)/2;
  const textHeight = Math.min(height,uv.heightPx/LABEL_PX_PER_M);
  pushLabelQuad(labels,
    {x:cx - ux*halfWidth + nx*0.02,y:cz - uz*halfWidth + nz*0.02},
    {x:cx + ux*halfWidth + nx*0.02,y:cz + uz*halfWidth + nz*0.02},
    bottom+(height-textHeight)/2,bottom+(height+textHeight)/2,uv);
}

/**
 * Pilotis d'un raccard : un pied de pierre à chaque angle du rectangle
 * orienté (et au milieu des grands côtés passé six mètres), du sol à
 * `floor`.
 * Coordonnées absolues : le kit se pousse à l'origine.
 */
export function stiltsKit(box, floor, groundAt, barn) {
  const kit = new Kit();
  const ux = Math.cos(box.angle);
  const uz = Math.sin(box.angle);
  const along = Math.max(0, box.long - 0.35);
  const across = Math.max(0, box.short - 0.35);
  const steps = box.long * 2 > 6 ? [-1, 0, 1] : [-1, 1];
  for (const s of steps) {
    for (const t of [-1, 1]) {
      const x = box.cx + ux * along * s - uz * across * t;
      const z = box.cz + uz * along * s + ux * across * t;
      const foot = groundAt(x, z) - 0.3;
      const height = floor - foot;
      if (height <= 0) continue;
      kit.box({ width: 0.34, height, depth: 0.34, x, y: foot, z, yaw: -box.angle, color: barn.stilt });
    }
  }
  return kit;
}

/**
 * Pans de bois d'un pan de mur : un poteau à chaque bout et entre deux travées,
 * une sablière sous l'égout, une lisse sous et sur chaque rang de baies, une
 * écharpe dans les travées de rive. Posés sous le nu des encadrements : portes,
 * baies et volets les recouvrent, aucune pièce n'a à les contourner.
 *
 * @param {Object} walls Accumulateur de la géométrie opaque.
 * @param {Object} span  `{a, b, nx, nz, floor, eaves, posts, rails}` : `floor`
 *        le bas du colombage, `posts` les abscisses des poteaux intermédiaires,
 *        `rails` les cotes basses des lisses.
 * @param {Object} frame `theme.timberFrame`, couleur linéaire.
 * @param {Function} push `pushBand`.
 */
export function appendTimberFrame(walls, { a, b, nx, nz, floor, eaves, posts, rails }, frame, push) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const w = frame.beamM;
  const top = eaves - w;
  if (length < 1.5 || top - floor < 1) return;
  const ux = (b.x - a.x) / length;
  const uz = (b.y - a.y) / length;
  const at = (along) => ({ x: a.x + ux * along + nx * frame.liftM, y: a.y + uz * along + nz * frame.liftM });
  const band = (from, to, y0, y1) => push(walls, at(from), at(to), y0, y1, y0 + w, y1 + w, nx, nz, frame.color);
  const post = (from) => push(walls, at(from), at(from + w), floor, floor, eaves, eaves, nx, nz, frame.color);

  const inner = posts.filter((along) => along > w * 2 && along < length - w * 2);
  for (const along of [0, ...inner.map((v) => v - w / 2), length - w]) post(along);
  const levels = [floor, ...rails.filter((y) => y > floor + w && y < top - w), top];
  for (const y of levels) band(0, length, y, y);

  // Écharpes : dans les deux travées de rive, d'une lisse haute à la suivante.
  const first = inner[0] ?? length / 2;
  const last = inner[inner.length - 1] ?? length / 2;
  for (let i = 0; i < levels.length - 1; i++) {
    const low = levels[i];
    const high = levels[i + 1];
    if (high - low < 1) continue;
    band(w, first, low, high - w);
    band(last, length - w, high - w, low);
  }
}
