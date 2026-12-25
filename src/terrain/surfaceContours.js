/*
 * surfaceContours — les limites de la carte du sol, redessinées en traits.
 *
 * La carte porte une matière par texel de 2,7 m. Lue telle quelle, toute
 * limite est un escalier, et aucun filtre ne le redresse : la carte ne dit pas
 * où passe le polygone dans le texel, et un noyau, si large soit-il, ne fait
 * qu'arrondir les marches. On retrouve donc le **trait** :
 *
 * 1. les arêtes entre deux texels de matières différentes sont chaînées d'une
 *    jonction à l'autre (un coin où se touchent trois matières, ou le bord de
 *    la carte), ou en boucle ;
 * 2. chaque chaîne, prise par le milieu de ses arêtes, est simplifiée
 *    (Douglas-Peucker) : l'escalier d'une droite redevient la droite, le coin
 *    d'une parcelle reste vif. Les virages doux qui restent sont arrondis, les
 *    angles francs non ;
 * 3. chaque texel proche d'un trait reçoit sa **distance** au trait le plus
 *    proche et la matière d'**en face**, et prend la matière du côté du trait
 *    où tombe son centre.
 *
 * Le shader de terrain interpole cette distance, signée par la matière du
 * texel : elle est linéaire de part et d'autre d'un trait droit, donc
 * l'interpolation bilinéaire le restitue exactement. La matière d'en face
 * n'est là que pour qu'il sache quelle matière opposer, y compris dans une
 * maille dont les quatre texels sont du même côté.
 *
 * Le module ne connaît que des étiquettes entières ; ce qu'elles désignent
 * (matière, culture) est l'affaire de `groundClassMap`. Il est déterministe :
 * une chaîne ne dépend que des texels, et la carte est calée sur la grille du
 * monde.
 */

import { ScratchArrays } from '../core/scratchArrays.js';
import { finishGeneration } from '../core/generationSteps.js';

/** Portée de la distance, en texels : au-delà, un texel est « loin de tout trait ». Couvre le voisinage 4 × 4 que lit le shader. */
export const CONTOUR_REACH_TEXELS = 3;

/**
 * Écart toléré entre l'escalier et le trait, en texels. Les milieux d'arêtes
 * d'une droite rasterisée s'en écartent d'un demi-texel de part et d'autre ;
 * une corde tirée entre deux d'entre eux peut donc en laisser un à un texel
 * entier. En dessous, l'escalier survit ; bien au-dessus, un vrai détail
 * disparaît.
 */
export const CONTOUR_TOLERANCE_TEXELS = 1.05;

/** Virage au-dessous duquel un sommet est arrondi, en radians : un coin de parcelle reste vif. */
const SMOOTH_MAX_TURN = (50 * Math.PI) / 180;
/** Longueur rognée de part et d'autre d'un sommet arrondi, au plus, en texels. */
const SMOOTH_MAX_CUT = 1.5;
const SMOOTH_PASSES = 2;

/** Points de chaînes suivis, simplifiés et mesurés entre deux étapes : quelques millisecondes. */
const POINTS_PER_STEP = 6000;
/** Lignes de coins (ou de texels) parcourues entre deux étapes. */
const ROWS_PER_STEP = 128;

/**
 * Redessine les limites d'une carte d'étiquettes. Voir `contourSurfaceSteps`.
 */
export function contourSurface(labels, pixels) {
  return finishGeneration(contourSurfaceSteps(labels, pixels));
}

/**
 * Une chaîne est simplifiée et mesurée aussitôt suivie, dans des tampons
 * communs : une carte de ville en compte des milliers.
 *
 * @param {Uint8Array} labels Une étiquette par texel, ligne par ligne —
 *        **réécrite sur place** là où le trait passe de l'autre côté d'un centre.
 * @param {number} pixels Côté de la carte.
 * @param {ScratchArrays} [scratch] Tableaux de travail repris d'un appel à
 *        l'autre ; `distance` et `other` en font partie, valables jusqu'au suivant.
 * @returns {{distance: Float32Array, other: Int32Array, chains: number}}
 *          distance au trait le plus proche, en texels (plafonnée à
 *          `CONTOUR_REACH_TEXELS`), et étiquette d'en face (-1 : aucun trait
 *          à portée).
 */
export function* contourSurfaceSteps(labels, pixels, scratch = new ScratchArrays()) {
  const total = pixels * pixels;
  const distance = scratch.take('contourDistance', Float32Array, total, CONTOUR_REACH_TEXELS);
  // Le trait le plus proche d'un texel, puis, en place, l'étiquette d'en face :
  // étiquette de son côté, de l'autre (`<< 8`), et s'il est en face du trait (`<< 16`).
  const nearest = scratch.take('contourNearest', Int32Array, total, -1);
  yield;
  const chains = yield* followChainsSteps(labels, pixels, scratch, (chain) => {
    const line = smoothTurns(simplify(chain, scratch), scratch);
    const { points, count } = line;
    for (let i = 1; i < count; i++) {
      measureSegment(points[i * 2 - 2], points[i * 2 - 1], points[i * 2], points[i * 2 + 1],
        chain.left | (chain.right << 8), chain.right | (chain.left << 8), pixels, distance, nearest);
    }
    if (chain.closed) {
      measureSegment(points[count * 2 - 2], points[count * 2 - 1], points[0], points[1],
        chain.left | (chain.right << 8), chain.right | (chain.left << 8), pixels, distance, nearest);
    }
  });
  const band = pixels * ROWS_PER_STEP;
  for (let from = 0; from < total; from += band) {
    yield;
    settleSides(labels, nearest, from, Math.min(total, from + band));
  }
  return { distance, other: nearest, chains };
}

/** Rend chaque texel proche d'un trait au côté où tombe son centre, et remplace dans `nearest` le trait par l'étiquette d'en face. */
function settleSides(labels, nearest, from, to) {
  for (let p = from; p < to; p++) {
    const trait = nearest[p];
    if (trait < 0) continue;
    const side = trait & 255;
    const across = (trait >> 8) & 255;
    const own = labels[p];
    if (own !== side && own !== across) {
      // Une troisième matière près d'une jonction garde la sienne : le trait
      // le plus proche sépare deux autres matières que lui.
      nearest[p] = side;
    } else if (trait >> 16) {
      labels[p] = side;
      nearest[p] = across;
    } else {
      // Au-delà du bout d'un trait, le côté ne se lit pas sûrement (pointe
      // d'un angle aigu) : le texel garde sa matière.
      nearest[p] = own === side ? across : side;
    }
  }
}

/** Les chaînes de `followChainsSteps`, copiées : `{ points, left, right, closed }`. */
export function traceChains(labels, pixels) {
  const chains = [];
  finishGeneration(followChainsSteps(labels, pixels, new ScratchArrays(), ({ points, count, left, right, closed }) => {
    chains.push({ points: Array.from(points.subarray(0, count * 2)), left, right, closed });
  }));
  return chains;
}

// Directions : 0 haut, 1 droite, 2 bas, 3 gauche.
const STEP_X = [0, 1, 0, -1];
const STEP_Y = [-1, 0, 1, 0];
/** Nombre d'arêtes d'un coin, et première direction, selon ses quatre bits. */
const DEGREE = Uint8Array.from({ length: 16 }, (_, bits) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + (bits >> 3));
const FIRST = Int8Array.from({ length: 16 }, (_, bits) => (bits ? 31 - Math.clz32(bits & -bits) : -1));
/** Arête de sortie d'un coin en damier selon l'arête d'arrivée. */
const SADDLE_EXIT = [null, [1, 0, 3, 2], [3, 2, 1, 0]];

/**
 * Suit les chaînes d'arêtes entre texels d'étiquettes différentes et donne
 * chacune à `visit`.
 *
 * Les coins de texels forment une grille de `pixels + 1` de côté. Un coin
 * traversé par exactement deux arêtes sépare toujours les deux mêmes
 * étiquettes, du même côté : c'est ce qui permet de ne lire les deux côtés
 * qu'à la première arête. Tout autre coin est une jonction.
 *
 * La chaîne donnée est toujours le même objet, réécrit à la suivante :
 * `points` (x, y à la suite, tampon plus long que la chaîne), `count` points,
 * `closed`, et ses deux étiquettes. `left` est celle du côté où le produit
 * vectoriel (sens de marche, point) est positif, `right` l'autre.
 *
 * @returns {number} chaînes suivies.
 */
export function* followChainsSteps(labels, pixels, scratch, visit) {
  const n = pixels;
  const stride = n + 1;
  // Par coin, un bit par direction qui porte une arête, et quatre bits plus
  // haut le même tant qu'elle n'est pas suivie.
  const edges = scratch.take('contourEdges', Uint8Array, stride * stride);
  // Presque tous les coins sont sans arête : seuls les autres sont listés, dans l'ordre des lignes.
  let corners = scratch.atLeast('contourCorners', Int32Array, 4 * stride);
  let cornerCount = 0;
  for (let y = 0; y <= n; y++) {
    if (y % ROWS_PER_STEP === 0 && y > 0) yield;
    if (cornerCount + stride > corners.length) {
      corners = scratch.atLeast('contourCorners', Int32Array, cornerCount + stride);
    }
    cornerCount = findCorners(labels, n, y, edges, corners, cornerCount);
  }
  yield;

  // Un coin en damier (deux étiquettes croisées) n'est pas une jonction : l'une
  // des deux passe en diagonale. C'est la plus rare alentour — le filet d'eau
  // d'un texel, pas le pré qu'il traverse —, la plus haute à égalité. Le tracé
  // contourne alors le coin des deux autres texels au lieu de pincer le filet.
  const saddle = (k) => {
    if ((edges[k] & 15) !== 15) return 0;
    const x = k % stride;
    const y = (k - x) / stride;
    const tl = labels[(y - 1) * n + x - 1];
    const tr = labels[(y - 1) * n + x];
    if (labels[y * n + x] !== tl || labels[y * n + x - 1] !== tr) return 0;
    let balance = 0;
    for (let j = Math.max(0, y - 2); j < Math.min(n, y + 2); j++) {
      for (let i = Math.max(0, x - 2); i < Math.min(n, x + 2); i++) {
        balance += (labels[j * n + i] === tl) - (labels[j * n + i] === tr);
      }
    }
    // 1 : la diagonale haut-gauche / bas-droite passe ; 2 : l'autre.
    return balance < 0 || (balance === 0 && tl > tr) ? 1 : 2;
  };

  const chain = { points: scratch.atLeast('contourChain', Float64Array, 1024), count: 0, left: 0, right: 0, closed: false };
  const neighbour = [-stride, 1, stride, -1];

  const follow = (corner, firstDir, closed) => {
    let x = corner % stride;
    let y = (corner - x) / stride;
    let k = corner;
    let dir = firstDir;
    switch (dir) {
      case 0: chain.left = labels[(y - 1) * n + x]; chain.right = labels[(y - 1) * n + x - 1]; break;
      case 1: chain.left = labels[y * n + x]; chain.right = labels[(y - 1) * n + x]; break;
      case 2: chain.left = labels[y * n + x - 1]; chain.right = labels[y * n + x]; break;
      default: chain.left = labels[(y - 1) * n + x - 1]; chain.right = labels[y * n + x - 1]; break;
    }
    chain.closed = closed;
    let { points } = chain;
    let length = 0;
    if (!closed) { points[0] = x; points[1] = y; length = 2; }
    for (;;) {
      // Place pour ce point et pour celui qui finit la chaîne.
      if (length + 4 > points.length) points = chain.points = scratch.atLeast('contourChain', Float64Array, length + 4);
      const back = (dir + 2) & 3;
      points[length++] = x + STEP_X[dir] / 2;
      points[length++] = y + STEP_Y[dir] / 2;
      edges[k] &= ~(16 << dir);
      x += STEP_X[dir];
      y += STEP_Y[dir];
      k += neighbour[dir];
      const bits = (edges[k] &= ~(16 << back));
      const pass = (bits & 15) === 15 ? saddle(k) : 0;
      if (pass) {
        const exit = SADDLE_EXIT[pass][back];
        if (!(bits & (16 << exit))) break;
        dir = exit;
        continue;
      }
      if (!closed && DEGREE[bits & 15] !== 2) {
        points[length++] = x;
        points[length++] = y;
        break;
      }
      if (bits < 16) break;
      dir = FIRST[bits >> 4];
    }
    chain.count = length / 2;
    visit(chain);
    return chain.count;
  };

  // D'abord les chaînes qui partent d'une jonction ou du bord, puis les boucles.
  let chains = 0;
  let work = 0;
  for (let c = 0; c < cornerCount; c++) {
    const k = corners[c];
    if (DEGREE[edges[k] & 15] === 2 || saddle(k)) continue;
    for (let dir = 0; dir < 4; dir++) {
      if (!(edges[k] & (16 << dir))) continue;
      work += follow(k, dir, false);
      chains++;
      if (work >= POINTS_PER_STEP) { work = 0; yield; }
    }
  }
  for (let c = 0; c < cornerCount; c++) {
    const k = corners[c];
    for (let dir = 1; dir < 3; dir++) {
      if (!(edges[k] & (16 << dir))) continue;
      work += follow(k, dir, true);
      chains++;
      if (work >= POINTS_PER_STEP) { work = 0; yield; }
    }
  }
  return chains;
}

/** Arêtes des coins de la ligne `y`, notées dans `edges` et ajoutées à `corners` ; rend le nouveau compte. */
function findCorners(labels, n, y, edges, corners, count) {
  const row = y * (n + 1);
  const below = y * n;
  const above = below - n;
  if (y === 0 || y === n) {
    const line = y === 0 ? below : above;
    const bits = y === 0 ? 0x44 : 0x11;
    for (let x = 1; x < n; x++) {
      if (labels[line + x] === labels[line + x - 1]) continue;
      edges[row + x] = bits;
      corners[count++] = row + x;
    }
    return count;
  }
  let tl = labels[above];
  let bl = labels[below];
  if (tl !== bl) {
    edges[row] = 0x22;
    corners[count++] = row;
  }
  for (let x = 1; x < n; x++) {
    const tr = labels[above + x];
    const br = labels[below + x];
    if (tr !== tl || br !== bl || tr !== br) {
      const bits = (tl !== tr ? 1 : 0) | (tr !== br ? 2 : 0) | (bl !== br ? 4 : 0) | (tl !== bl ? 8 : 0);
      edges[row + x] = bits * 17;
      corners[count++] = row + x;
    }
    tl = tr;
    bl = br;
  }
  if (tl !== bl) {
    edges[row + n] = 0x88;
    corners[count++] = row + n;
  }
  return count;
}

/** Une ligne en cours de traitement : `count` points dans `points`, tampon commun. */
const lineOf = (points, count, closed) => ({ points, count, closed });

/**
 * Douglas-Peucker ; une boucle garde au moins quatre sommets, sans quoi un
 * texel isolé s'effondrerait en segment. Le tampon de la chaîne reçoit un
 * point de plus : le premier d'une boucle, répété, la referme.
 */
function simplify(chain, scratch) {
  const { count, closed } = chain;
  if (count <= 3) return chain;
  if (closed) {
    if (count * 2 + 2 > chain.points.length) chain.points = scratch.atLeast('contourChain', Float64Array, count * 2 + 2);
    chain.points[count * 2] = chain.points[0];
    chain.points[count * 2 + 1] = chain.points[1];
  }
  const { points } = chain;
  const keep = scratch.atLeast('contourKeep', Uint8Array, count + 1).fill(0, 0, count + 1);
  const tolerance2 = CONTOUR_TOLERANCE_TEXELS * CONTOUR_TOLERANCE_TEXELS;
  const stack = scratch.atLeast('contourStack', Int32Array, count * 2 + 4);

  let distance2 = -1;
  /** Point le plus loin du segment (a, b) ; son écart au carré reste dans `distance2`. */
  const farthest = (a, b) => {
    const ax = points[a * 2];
    const ay = points[a * 2 + 1];
    const dx = points[b * 2] - ax;
    const dy = points[b * 2 + 1] - ay;
    const length2 = dx * dx + dy * dy;
    let best = -1;
    let bestDistance2 = -1;
    for (let i = a + 1; i < b; i++) {
      // Écart au segment, pas à sa droite : une chaîne qui part d'une
      // jonction et y revient a une corde de quelques texels.
      const ex = points[i * 2] - ax;
      const ey = points[i * 2 + 1] - ay;
      const t = length2 > 0 ? Math.max(0, Math.min(1, (ex * dx + ey * dy) / length2)) : 0;
      const rx = ex - t * dx;
      const ry = ey - t * dy;
      const d2 = rx * rx + ry * ry;
      if (d2 > bestDistance2) {
        bestDistance2 = d2;
        best = i;
      }
    }
    distance2 = bestDistance2;
    return best;
  };
  const reduce = (a, b) => {
    let top = 0;
    stack[top++] = a;
    stack[top++] = b;
    while (top > 0) {
      const j = stack[--top];
      const i = stack[--top];
      if (j - i < 2) continue;
      const best = farthest(i, j);
      if (distance2 <= tolerance2) continue;
      keep[best] = 1;
      stack[top++] = i;
      stack[top++] = best;
      stack[top++] = best;
      stack[top++] = j;
    }
  };

  keep[0] = 1;
  if (!closed) {
    keep[count - 1] = 1;
    reduce(0, count - 1);
  } else {
    // Une boucle se coupe en deux au point le plus éloigné du premier, et
    // chaque moitié garde au moins son point le plus saillant.
    let far = 1;
    let farDistance = Math.hypot(points[2] - points[0], points[3] - points[1]);
    for (let i = 2; i < count; i++) {
      const away = Math.hypot(points[i * 2] - points[0], points[i * 2 + 1] - points[1]);
      if (away > farDistance) {
        farDistance = away;
        far = i;
      }
    }
    keep[far] = 1;
    if (far >= 2) keep[farthest(0, far)] = 1;
    reduce(0, far);
    if (count - far >= 2) keep[farthest(far, count)] = 1;
    reduce(far, count);
  }

  // La pile ne sert plus : elle reçoit les rangs gardés.
  let kept = 0;
  for (let i = 0; i < count; i++) if (keep[i]) stack[kept++] = i;
  return refit(chain, stack, kept, scratch);
}

/** Écart au-delà duquel un sommet réajusté est jugé aberrant, en texels. */
const REFIT_MAX_SHIFT = 1.5;

/**
 * Les sommets gardés par Douglas-Peucker sont des points de l'escalier, donc
 * à un demi-texel du vrai tracé. Chaque morceau est remplacé par la droite
 * des moindres carrés de tous ses points, et un sommet par l'intersection de
 * ses deux droites — sauf aux bouts d'une chaîne ouverte, qui sont des
 * jonctions partagées.
 */
function refit({ points, count, closed }, kept, keptCount, scratch) {
  const pieces = closed ? keptCount : keptCount - 1;
  // Quatre nombres par droite : centre et direction.
  const lines = scratch.atLeast('contourLines', Float64Array, pieces * 4);
  for (let j = 0; j < pieces; j++) {
    const from = kept[j];
    const to = j + 1 < keptCount ? kept[j + 1] : count;
    let cx = 0;
    let cy = 0;
    for (let i = from; i <= to; i++) {
      cx += points[i * 2];
      cy += points[i * 2 + 1];
    }
    const n = to - from + 1;
    cx /= n;
    cy /= n;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (let i = from; i <= to; i++) {
      const dx = points[i * 2] - cx;
      const dy = points[i * 2 + 1] - cy;
      sxx += dx * dx;
      sxy += dx * dy;
      syy += dy * dy;
    }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    lines[j * 4] = cx;
    lines[j * 4 + 1] = cy;
    lines[j * 4 + 2] = Math.cos(angle);
    lines[j * 4 + 3] = Math.sin(angle);
  }

  const out = scratch.atLeast('contourSmooth0', Float64Array, keptCount * 2);
  for (let j = 0; j < keptCount; j++) {
    const x = points[kept[j] * 2];
    const y = points[kept[j] * 2 + 1];
    if (!closed && (j === 0 || j === keptCount - 1)) {
      out[j * 2] = x;
      out[j * 2 + 1] = y;
      continue;
    }
    const a = (j > 0 ? j - 1 : pieces - 1) * 4;
    const b = j * 4;
    const acx = lines[a], acy = lines[a + 1], aux = lines[a + 2], auy = lines[a + 3];
    const bcx = lines[b], bcy = lines[b + 1], bux = lines[b + 2], buy = lines[b + 3];
    const cross = aux * buy - auy * bux;
    let vx = NaN;
    let vy = NaN;
    if (Math.abs(cross) > 0.2) {
      const t = ((bcx - acx) * buy - (bcy - acy) * bux) / cross;
      vx = acx + t * aux;
      vy = acy + t * auy;
    }
    if (!(Math.hypot(vx - x, vy - y) <= REFIT_MAX_SHIFT)) {
      // Droites presque parallèles ou croisées trop loin : milieu des deux projections.
      const ta = (x - acx) * aux + (y - acy) * auy;
      const tb = (x - bcx) * bux + (y - bcy) * buy;
      vx = (acx + ta * aux + (bcx + tb * bux)) / 2;
      vy = (acy + ta * auy + (bcy + tb * buy)) / 2;
    }
    out[j * 2] = vx;
    out[j * 2 + 1] = vy;
  }
  return lineOf(out, keptCount, closed);
}

/**
 * Arrondit les virages doux par coupe de coin (Chaikin), sans toucher aux
 * angles francs ni aux extrémités d'une chaîne ouverte, qui sont des jonctions
 * partagées avec d'autres chaînes.
 */
function smoothTurns(line, scratch) {
  const { closed } = line;
  let { points: current, count } = line;
  for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
    if (count < 3) break;
    const out = scratch.atLeast(pass % 2 ? 'contourSmooth0' : 'contourSmooth1', Float64Array, count * 4);
    let n = 0;
    for (let i = 0; i < count; i++) {
      const x = current[i * 2];
      const y = current[i * 2 + 1];
      const interior = closed || (i > 0 && i < count - 1);
      if (interior) {
        const a = i > 0 ? i - 1 : count - 1;
        const b = i + 1 < count ? i + 1 : 0;
        const inX = x - current[a * 2];
        const inY = y - current[a * 2 + 1];
        const outX = current[b * 2] - x;
        const outY = current[b * 2 + 1] - y;
        const inLength = Math.hypot(inX, inY);
        const outLength = Math.hypot(outX, outY);
        if (inLength !== 0 && outLength !== 0) {
          const cos = (inX * outX + inY * outY) / (inLength * outLength);
          if (!(Math.acos(Math.max(-1, Math.min(1, cos))) > SMOOTH_MAX_TURN)) {
            const cutIn = Math.min(inLength * 0.25, SMOOTH_MAX_CUT) / inLength;
            const cutOut = Math.min(outLength * 0.25, SMOOTH_MAX_CUT) / outLength;
            out[n++] = x - inX * cutIn;
            out[n++] = y - inY * cutIn;
            out[n++] = x + outX * cutOut;
            out[n++] = y + outY * cutOut;
            continue;
          }
        }
      }
      out[n++] = x;
      out[n++] = y;
    }
    current = out;
    count = n / 2;
  }
  return lineOf(current, count, closed);
}

/**
 * Distance des centres de texels voisins à un trait. Parcourt le trait selon
 * son grand axe, et sur l'autre une bande juste assez large pour la portée :
 * la boîte englobante d'un long trait oblique coûterait son carré.
 *
 * `onLeft` et `onRight` : ce que `nearest` retient d'un texel de chaque côté.
 */
function measureSegment(ax, ay, bx, by, onLeft, onRight, pixels, distance, nearest) {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return;
  const reach = CONTOUR_REACH_TEXELS;
  const reach2 = reach * reach;
  const alongX = Math.abs(dx) >= Math.abs(dy);
  const slope = alongX ? dy / dx : dx / dy;
  const band = reach * Math.sqrt(1 + slope * slope) + 1;
  const from = alongX ? Math.min(ax, bx) : Math.min(ay, by);
  const to = alongX ? Math.max(ax, bx) : Math.max(ay, by);

  const first = Math.max(0, Math.floor(from - reach - 0.5));
  const last = Math.min(pixels - 1, Math.ceil(to + reach - 0.5));
  for (let major = first; major <= last; major++) {
    const centre = major + 0.5;
    const clamped = Math.max(from, Math.min(to, centre));
    const line = alongX ? ay + (clamped - ax) * slope : ax + (clamped - ay) * slope;
    const low = Math.max(0, Math.floor(line - band - 0.5));
    const high = Math.min(pixels - 1, Math.ceil(line + band - 0.5));
    for (let minor = low; minor <= high; minor++) {
      const tx = alongX ? major : minor;
      const ty = alongX ? minor : major;
      const px = tx + 0.5 - ax;
      const py = ty + 0.5 - ay;
      const along = (px * dx + py * dy) / length2;
      const t = along < 0 ? 0 : along > 1 ? 1 : along;
      const ex = px - t * dx;
      const ey = py - t * dy;
      const d2 = ex * ex + ey * ey;
      if (d2 >= reach2) continue;
      const d = Math.sqrt(d2);
      const p = ty * pixels + tx;
      if (d >= distance[p]) continue;
      distance[p] = d;
      const facing = along > 0 && along < 1 ? 1 << 16 : 0;
      nearest[p] = (dx * py - dy * px >= 0 ? onLeft : onRight) | facing;
    }
  }
}
