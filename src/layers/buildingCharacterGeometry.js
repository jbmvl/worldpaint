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
 * Bandeau du mot de façade sous l'égout d'un pan de `length` mètres, ou
 * `null` quand le mur au-dessus de la devanture est trop bas pour en porter.
 * Pure.
 *
 * @returns {{bottom:number, top:number, width:number}|null}
 */
export function facadeWordBand(length, eaves, shopfrontTop, theme) {
  if (shopfrontTop === null || !theme) return null;
  const height = Math.min(theme.maxHeightM, Math.max(theme.minHeightM, length * theme.heightShare));
  const top = eaves - theme.eavesGapM;
  const bottom = top - height;
  const width = length - 2 * theme.marginM;
  if (bottom - shopfrontTop < theme.clearanceM || width < 2 * height) return null;
  return { bottom, top, width };
}

const folded = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/**
 * Ce que dit la façade d'un point d'intérêt de classe `klass`, ou `null` :
 * le mot du thème, ou le nom quand il le contient déjà. Pure.
 */
export function facadeWordText(klass, name, words) {
  const word = words?.[klass];
  if (!word) return null;
  return name && folded(name).includes(folded(word)) ? name.toUpperCase() : word;
}

/**
 * Tranches d'un mur rayé (`look.stripes`) au-dessus de `floor` : un liseré de
 * `heightM` tous les `everyM`, et un dernier sous l'égout. Rend
 * `[{bottom, top, stripe}]` de bas en haut, sans trou, la première ouverte
 * vers le bas (le soubassement la borne). Pure.
 */
export function wallStripeSpans(stripes, floor, eaves) {
  const { everyM, heightM } = stripes;
  const spans = [];
  let bottom = -Infinity;
  for (let cut = floor + everyM; cut + 2 * heightM < eaves; cut += everyM) {
    spans.push({ bottom, top: cut, stripe: false }, { bottom: cut, top: cut + heightM, stripe: true });
    bottom = cut + heightM;
  }
  spans.push({ bottom, top: eaves - heightM, stripe: false }, { bottom: eaves - heightM, top: eaves, stripe: true });
  return spans;
}

/**
 * Lettres peintes à même le mur, dans le bandeau `band` (`facadeWordBand`).
 * L'encre tranche sur la couleur du mur (`wallColor`, linéaire).
 */
export function appendFacadeWord(labels, atlas, a, b, nx, nz, band, text, wallColor, theme) {
  if (!band || !text || !atlas) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const height = band.top - band.bottom;
  const luminance = 0.2126 * wallColor[0] + 0.7152 * wallColor[1] + 0.0722 * wallColor[2];
  const uv = atlas.place(text, {
    maxWidthPx: band.width * LABEL_PX_PER_M,
    maxFontPx: labelFontPxForCellHeight(height * LABEL_PX_PER_M),
    color: luminance > theme.lightWall ? theme.inkDark : theme.inkLight,
    ...(theme.font && { font: theme.font }),
  });
  if (!uv) return;
  const ux = (b.x - a.x) / length, uz = (b.y - a.y) / length;
  const cx = (a.x + b.x) / 2 + nx * 0.03, cz = (a.y + b.y) / 2 + nz * 0.03;
  const halfWidth = Math.min(band.width, uv.widthPx / LABEL_PX_PER_M) / 2;
  const textHeight = Math.min(height, uv.heightPx / LABEL_PX_PER_M);
  const middle = (band.bottom + band.top) / 2;
  pushLabelQuad(labels,
    { x: cx - ux * halfWidth, y: cz - uz * halfWidth },
    { x: cx + ux * halfWidth, y: cz + uz * halfWidth },
    middle - textHeight / 2, middle + textHeight / 2, uv, 1);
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

/**
 * Clocher-mur (clocher-peigne, espadaña) : le pignon de la nef monté en mur
 * mince à son extrémité, percé d'un rang de baies en plein cintre où pendent
 * les cloches, puis, s'il y a la place, d'une baie seule sous un fronton. Les
 * baies sont de vrais jours : c'est le ciel vu au travers qui fait lire le
 * peigne. `height` est la hauteur de tour qu'il remplace, `ridge` celle du
 * faîtage, toutes deux depuis le pied. Pure ; écrit dans `kit`.
 */
const BELL_RADIUS = 0.28;

export function appendBellGable(kit, box, height, ridge, look) {
  const width = Math.min(Math.max(box.short * 1.8, 3), 14);
  const thickness = Math.min(Math.max(width * 0.09, 0.5), 1.1);
  const pier = Math.max(0.3, width * 0.06);
  const bays = Math.min(Math.max(Math.floor(width / 3), 1), 4);
  const bay = Math.min((width - (bays + 1) * pier) / bays, 2.2);
  // Les cloches débordent du mur : c'est elles qui le gardent dans l'empreinte.
  const reach = Math.max(0, box.long - Math.max(thickness / 2, bay * BELL_RADIUS));
  const t = { yaw: -box.angle, x: box.cx + Math.cos(box.angle) * reach, z: box.cz + Math.sin(box.angle) * reach };
  // Repère du mur : x dans l'épaisseur (le grand axe de la nef), u en travers ;
  // (x, y, u) reste direct, comme (x, y, z).
  const at = (x, y, u) => Kit.transform([x, y, u], t);
  const slab = (u, y, w, h) => {
    const [x, , z] = at(0, 0, u);
    kit.box({ width: thickness, height: h, depth: w, color: look.wall, yaw: t.yaw, x, y, z });
  };

  const upper = bays > 1 ? { bays: 1, bay: bay * 0.85, pier: pier * 1.4 } : null;
  const stage = (s) => s.bay * 1.8 + s.bay * 0.4;
  const lower = { bays, bay, pier };
  const crownH = upper ? stage(upper) : 0;
  // Un peigne n'est pas une tour : au-dessus du faîtage, guère plus d'une baie de mur plein.
  const bellsAt = ridge + Math.min(Math.max(height - ridge - stage(lower) - crownH, 0.4), bay * 1.5);

  slab(0, 0, width, bellsAt);
  let y = appendBellStage(kit, lower, width, bellsAt, thickness, t.yaw, at, slab, look);
  let span = width;
  if (upper) {
    span = upper.bay + upper.pier * 2;
    y = appendBellStage(kit, upper, span, y, thickness, t.yaw, at, slab, look);
  }

  // Fronton et croix.
  const half = span / 2 + pier * 0.3;
  const apex = y + span * 0.4;
  prism(kit, [[-half, y], [half, y], [0, apex]], thickness, at, look.wall);
  slab(0, apex, 0.14, 1.1);
  slab(0, apex + 0.65, 0.6, 0.14);
}

/** Un rang de baies sur `span` de large à partir de `y` ; rend la cote de son dessus. */
function appendBellStage(kit, { bays, bay, pier }, span, y, thickness, yaw, at, slab, look) {
  const radius = bay / 2;
  const height = bay * 1.8;
  const spring = y + height - radius;
  const crown = y + height;
  const side = (span - bays * bay - (bays - 1) * pier) / 2;
  let u = -span / 2;
  for (let i = 0; i <= bays; i++) {
    const w = i === 0 || i === bays ? side : pier;
    slab(u + w / 2, y, w, height);
    u += w;
    if (i === bays) break;
    const centre = u + radius;
    for (const dir of [-1, 1]) {
      const corner = [centre + dir * radius, crown];
      const arc = [0, Math.PI / 4, Math.PI / 2].map((a) => [centre + dir * radius * Math.cos(a), spring + radius * Math.sin(a)]);
      prism(kit, [corner, ...arc], thickness, at, look.wall);
    }
    if (look.bell) {
      const [bx, , bz] = at(0, 0, centre);
      const bell = bay * 0.42;
      kit.box({ width: thickness * 0.6, height: bay * 0.1, depth: bay, color: look.yoke || look.wall, yaw, x: bx, y: spring + radius * 0.35, z: bz });
      kit.cylinder({ radiusBottom: bay * BELL_RADIUS, radiusTop: bay * 0.12, height: bell, radial: 8, color: look.bell, x: bx, y: spring + radius * 0.35 - bell, z: bz });
    }
    u += bay;
  }
  slab(0, crown, span, bay * 0.4);
  return crown + bay * 0.4;
}

/**
 * Pièce plane du mur : le polygone `points` ([u, y], éventail depuis le
 * premier) extrudé sur l'épaisseur, flancs orientés vers l'extérieur.
 */
function prism(kit, points, thickness, at, color) {
  const h = thickness / 2;
  const tri = (a, b, c, n) => {
    const cross = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
    if (cross * n < 0) [b, c] = [c, b];
    kit.tri(at(...a), at(...b), at(...c), color);
  };
  for (const x of [-h, h]) {
    for (let i = 1; i < points.length - 1; i++) {
      const p = (k) => [x, points[k][1], points[k][0]];
      tri(p(0), p(i), p(i + 1), Math.sign(x));
    }
  }
  const cu = points.reduce((s, p) => s + p[0], 0) / points.length;
  const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
  for (let i = 0; i < points.length; i++) {
    const [u0, y0] = points[i];
    const [u1, y1] = points[(i + 1) % points.length];
    const a = [-h, y0, u0], b = [h, y0, u0], c = [h, y1, u1], d = [-h, y1, u1];
    // Normale du flanc dans le plan (u, y), tournée à l'opposé du centre.
    let nu = y1 - y0, ny = -(u1 - u0);
    if (nu * ((u0 + u1) / 2 - cu) + ny * ((y0 + y1) / 2 - cy) < 0) { nu = -nu; ny = -ny; }
    quadOriented(kit, a, b, c, d, nu, ny, at, color);
  }
}

function quadOriented(kit, a, b, c, d, nu, ny, at, color) {
  // Produit vectoriel de (b − a) × (c − a) en repère (x, y, u), comparé à (0, ny, nu).
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const dot = n[1] * ny + n[2] * nu;
  const [p, q, r, s] = (dot >= 0 ? [a, b, c, d] : [a, d, c, b]).map((v) => at(...v));
  kit.quad(p, q, r, s, color);
}
