import { finishGeneration } from '../core/generationSteps.js';
import { RoadGrid } from './roadGrid.js';
/*
 * Profil vertical des chaussées. Une ligne n'a qu'une cote, lue par le
 * terrain comme par l'affichage.
 * `gradeRoadNetwork` aplanit le réseau au sol comme un seul graphe, dans la
 * limite du terrassement consenti : un nœud partagé n'a qu'une cote, et les
 * voies qui se longent se rejoignent sur un plan commun.
 * Les chaussées au sol gardent ensuite cette assise, même quand sa pente
 * dépasse la cible : une contrainte de pente ne justifie pas un viaduc.
 * Les ponts peuvent être lissés sans perdre leur dégagement ; leurs accès,
 * les tunnels et les passages inférieurs conservent leurs cotes, et le
 * terrain ne lit pas la cote d'un tablier.
 * Les portions réellement suspendues publient des appuis pour BridgeLayer,
 * sans changer les drapeaux OSM.
 * Les lignes dont le remblai est en terre sont publiées de même
 * (`findEarthFills`) : le terrain s'y relève sous la chaussée, et nulle part
 * où un mur, un tablier ou un profil lissé la porte déjà.
 */
import { pathFrames } from './ribbonGeometry.js';
import { WORK_BRIDGE, WORK_TUNNEL } from './roadWorks.js';
import {
  contiguousRuns,
  crossSlope,
  profileTakesGuardrail,
  STEEP_CROSS_SLOPE,
  FILL_WALL_MIN_ROWS,
} from './furniturePlacement.js';

export const ROAD_MAX_GRADE = 0.12;
/**
 * Creux et bosses du profil en long que le terrassier efface : fermeture puis
 * ouverture morphologiques sur le graphe des chaussées au sol, de rayon
 * `ROAD_WAVE_RADIUS_M`. Un creux plus étroit que deux rayons est comblé au
 * niveau de son bord le plus bas, une bosse arasée de même ; une pente
 * régulière, si raide soit-elle, n'est pas touchée, et le graphe traverse les
 * carrefours sans s'y arrêter.
 *
 * C'est le cas courant des MNT fins (lidar), qui retirent ponts et buses : sous
 * un petit pont que la donnée ne marque pas, ils donnent le lit du ruisseau, et
 * le devers d'une route qui coupe le ravin en travers est faible, donc sa bande
 * de terrassement étroite.
 */
export const ROAD_WAVE_RADIUS_M = 80;
export const ROAD_WAVE_FILL_M = 12;
export const ROAD_WAVE_CUT_M = 6;
/**
 * Un creux ou une bosse n'est effacé que si l'un de ses flancs dépasse cette
 * pente : une fermeture à fond plat rabote aussi les sommets et les fonds de
 * vallée arrondis, qui sont vrais ; une chaussée revêtue ne dépasse presque
 * jamais 25 %, le flanc d'un ravin lu sous un pont, si.
 */
export const ROAD_WAVE_STEEP = 0.25;
/**
 * Comblement permis à un creux qui touche un pont : le pont relevé est plus
 * court que le ravin que le MNT lit à ses deux bouts, et la chaussée doit
 * rester au niveau de son tablier ; ce qui s'élève alors au-dessus du sol passe
 * sur appuis (`ROAD_SUPPORT_DROP_M`).
 */
export const ROAD_WAVE_SPAN_FILL_M = 40;
/**
 * La chaussée suit la tendance du sol, pas son grain : un MNT de 10 à 20 m de
 * maille et un tracé décalé de quelques mètres sur un versant donnent des
 * bosses d'un ou deux mètres, que la route recopierait (25 % sur 20 m pour 11 %
 * sur 100 m). La tendance est le relief relevé lissé le long du graphe
 * (écart type `ROAD_TREND_SIGMA_M`) ; une rampe régulière y garde sa pente. La
 * chaussée s'y pose, à `ROAD_TREND_MAX_M` au plus du relief : sur un sol lisse
 * elle ne change rien.
 */
export const ROAD_TREND_SIGMA_M = 30;
export const ROAD_TREND_MAX_M = 2.5;
/** Écart de sol au-delà duquel deux voies qui se longent, hors chaussées d'une même route, restent chacune à sa cote. */
export const ROAD_FACING_STEP_M = 1;
export const ROAD_SUPPORT_DROP_M = 2.5;
export const ROAD_SUPPORT_LENGTH_M = 15;

/**
 * Aplanit le profil en long du réseau revêtu, dans la limite du terrassement
 * consenti. Dressée section par section, une chaussée épouse le bruit du MNT ;
 * un terrassier tend une pente et laisse l'ouvrage rattraper l'écart.
 *
 * Le réseau est un graphe de lignes. Deux chaussées qui partagent un point au
 * même niveau y partagent une cote, et se raccordent donc sans couture ; deux
 * voies qui se longent (`facing`) sont liées en travers, ligne à ligne, et se
 * rejoignent sur un plan commun. Chaque ligne est tirée vers la moyenne de ses
 * voisines, puis ramenée dans sa bande autour du relief relevé — nulle, la
 * route colle au sol ; large, elle s'en détache et le déblai, le mur ou le
 * remblai suivent. Deux rues en terrasse, que leurs bandes ne réconcilient
 * pas, restent chacune à sa cote.
 *
 * À `strength` 0,5 et quarante passes, sur un pas de 5 m, il reste 0 % d'une
 * vague de 40 m, 21 % d'une vague de 80 m et 94 % d'une pente de 400 m.
 *
 * Un bout libre ne bouge pas : il finit au bord de la portée, contre un autre
 * découpage du même tracé, et doit repartir de la cote du terrain. Son
 * influence s'éteint en cinquante mètres.
 *
 * Passes de Jacobi (toutes les lignes lues dans le même état) et bandes
 * réunies sans ordre : ni le sens des tracés ni le rang des tronçons ne
 * décident du résultat.
 *
 * @param {Array<Object>} segments Tronçons revêtus : `path`, `levels`, et
 *        `platform`, le relief relevé, remplacé par le profil aplani.
 * @param {Array<{maxCut:Float32Array|number, maxFill:Float32Array|number}>} bands
 *        Enfoncement et exhaussement tolérés, par tronçon puis par ligne.
 * @param {Object} [options]
 * @param {Array} [options.facing] Vis-à-vis des voies qui se longent (`roadBundles.facingRows`).
 */
export function gradeRoadNetwork(...args) { finishGeneration(gradeRoadNetworkSteps(...args)); }

/** `gradeRoadNetwork` en étapes ; les profils ne sont écrits qu'à la dernière. */
export function* gradeRoadNetworkSteps(segments, bands, { facing = null, iterations = 40, strength = 0.5, waveStepM = 0 } = {}) {
  // Un point par millimètre et par niveau (`floors`).
  const points = new RoadGrid(segments.reduce((sum, segment) => sum + segment.path.length, 0));
  const floors = [];
  const rowsOf = [];
  const low = [];
  const high = [];
  const least = [];
  const most = [];
  // Point au sol : ni ouvrage ni étage, sur un tronçon qui a sa bande.
  const ground = [];
  // Point d'un pont : le comblement le traverse sans lire sa cote.
  const span = [];
  // Point d'un tunnel : un pont qui y entre n'a pas de rive en face.
  const bore = [];
  const px = [];
  const pz = [];
  // Voisines le long du tracé, puis en travers : rang et poids, à plat.
  const along = [];
  const across = [];
  const bound = (v, r) => (typeof v === 'number' ? v : v?.[r] ?? 0);
  segments.forEach((segment, si) => {
    const { path, platform, levels } = segment;
    const rows = new Int32Array(path.length);
    for (let r = 0; r < path.length; r++) {
      const p = path[r];
      const cx = Math.round(p.x * 1000);
      const cz = Math.round(p.z * 1000);
      const level = levels?.[r] ?? 0;
      const floor = platform[r] - bound(bands[si]?.maxCut, r);
      const ceiling = platform[r] + bound(bands[si]?.maxFill, r);
      let entry = points.first(cx, cz);
      while (entry >= 0 && floors[points.items[entry]] !== level) entry = points.next[entry];
      let id = entry >= 0 ? points.items[entry] : -1;
      if (id < 0) {
        id = low.length;
        points.add(cx, cz, id);
        floors.push(level);
        low.push(floor);
        high.push(ceiling);
        least.push(platform[r]);
        most.push(platform[r]);
        ground.push(true);
        span.push(false);
        bore.push(false);
        px.push(p.x);
        pz.push(p.z);
        along.push([]);
        across.push(null);
      } else {
        low[id] = Math.max(low[id], floor);
        high[id] = Math.min(high[id], ceiling);
        least[id] = Math.min(least[id], platform[r]);
        most[id] = Math.max(most[id], platform[r]);
      }
      if (!bands[si] || segment.works?.[r] || levels?.[r]) ground[id] = false;
      if (bands[si] && segment.works?.[r] === WORK_BRIDGE) span[id] = true;
      if (segment.works?.[r] === WORK_TUNNEL) bore[id] = true;
      rows[r] = id;
      if (r && rows[r - 1] !== id) {
        along[id].push(rows[r - 1]);
        along[rows[r - 1]].push(id);
      }
    }
    rowsOf.push(rows);
  });
  facing?.forEach((own, si) => {
    own?.forEach((links, r) => {
      if (!links) return;
      const list = (across[rowsOf[si][r]] ??= []);
      for (let i = 0; i < links.length; i += 3) {
        const other = rowsOf[links[i]];
        const row = links[i + 1];
        const t = links[i + 2];
        const beside = segments[links[i]];
        // Deux sens uniques de même profil sont les deux chaussées d'une route ;
        // toute autre voie en contrebas ou en surplomb est une rue en terrasse,
        // ou une branche qui rejoint l'autre en biais : la lier creuserait l'une.
        const pair = beside.profile === segments[si].profile && segments[si].oneway?.[r] && beside.oneway?.[row];
        if (!pair) {
          const there = beside.platform[row] + (beside.platform[Math.min(other.length - 1, row + 1)] - beside.platform[row]) * t;
          if (Math.abs(there - segments[si].platform[r]) > ROAD_FACING_STEP_M) continue;
        }
        list.push(other[row], 1 - t, other[Math.min(other.length - 1, row + 1)], t);
      }
    });
  });

  yield;

  const count = low.length;
  let heights = new Float64Array(count);
  let next = new Float64Array(count);
  for (let id = 0; id < count; id++) {
    // Deux relevés du même point que leurs bandes ne réconcilient pas : le milieu.
    if (low[id] > high[id]) low[id] = high[id] = (low[id] + high[id]) / 2;
    heights[id] = Math.min(high[id], Math.max(low[id], (least[id] + most[id]) / 2));
  }
  if (waveStepM > 0) {
    yield* levelWavesSteps(heights, low, high, along, ground, span, bore, waveStepM);
    yield;
    openToTrend(heights, low, high, along, ground, span, px, pz);
    yield;
  }

  for (let k = 0; k < iterations; k++) {
    for (let id = 0; id < count; id++) {
      const around = along[id];
      if (around.length < 2) {
        next[id] = heights[id];
        continue;
      }
      let sum = 0;
      let weight = around.length;
      // La cote d'un pont est celle du lit sous lui jusqu'à `levelWorkSpans` : le tablier
      // passe au-dessus, il peut retenir son accès mais ne le tire jamais vers le fond.
      for (let n = 0; n < around.length; n++) {
        const h = heights[around[n]];
        sum += span[around[n]] && !span[id] ? Math.max(h, heights[id]) : h;
      }
      const beside = across[id];
      if (beside) {
        for (let n = 0; n < beside.length; n += 2) {
          sum += heights[beside[n]] * beside[n + 1];
          weight += beside[n + 1];
        }
      }
      const eased = heights[id] + strength * (sum / weight - heights[id]);
      next[id] = Math.min(high[id], Math.max(low[id], eased));
    }
    [heights, next] = [next, heights];
    if (k % 10 === 9) yield;
  }

  segments.forEach((segment, si) => {
    rowsOf[si].forEach((id, r) => { segment.platform[r] = heights[id]; });
  });
}

/**
 * Comble les creux et arase les bosses de rayon `hops` lignes (voir
 * `ROAD_WAVE_RADIUS_M`) : la bande s'ouvre d'autant, bornée, et l'aplanissement
 * part du profil corrigé. Chaque bout du graphe au sol est prolongé de sa
 * propre cote, sans quoi la fermeture relèverait le bas d'une rampe qui finit.
 * Un pont n'est pas un bout : le graphe le traverse, mais sa cote, qui est
 * celle du sol sous le tablier, ne compte pas.
 */
function* levelWavesSteps(heights, low, high, along, ground, span, bore, stepM) {
  const hops = Math.round(ROAD_WAVE_RADIUS_M / stepM);
  if (hops < 1) return;
  const count = heights.length;
  const carries = (id) => ground[id] || span[id];
  const links = [];
  const base = [];
  for (let id = 0; id < count; id++) {
    links.push(carries(id) ? along[id].filter(carries) : []);
    base.push(ground[id] ? heights[id] : NaN);
  }
  // Prolongement des bouts : une file de `hops` points virtuels à la cote du bout.
  for (let id = 0; id < count; id++) {
    if (!ground[id] || links[id].length >= 2) continue;
    let previous = id;
    for (let k = 0; k < hops; k++) {
      const v = links.length;
      links.push([previous]);
      links[previous].push(v);
      base.push(heights[id]);
      previous = v;
    }
  }
  // Un pont qui entre dans un tunnel sans retrouver le sol en face n'a de cote
  // que celle de sa rive : il la porte, mais ne la rend pas en érodant, sans
  // quoi son bout, que la dilatation n'atteint qu'à peine, ramènerait la rive
  // au fond du ravin.
  const dangling = new Uint8Array(count);
  const seenSpan = new Uint8Array(count);
  for (let start = 0; start < count; start++) {
    if (!span[start] || seenSpan[start]) continue;
    const chain = [start];
    const shores = new Set();
    let portal = false;
    seenSpan[start] = 1;
    for (let m = 0; m < chain.length; m++) {
      for (const n of along[chain[m]]) portal ||= bore[n];
      for (const n of links[chain[m]]) {
        if (ground[n]) shores.add(n);
        else if (span[n] && !seenSpan[n]) {
          seenSpan[n] = 1;
          chain.push(n);
        }
      }
    }
    if (portal && shores.size < 2) for (const id of chain) dangling[id] = 1;
  }
  // NaN : point sans cote, qui prend celle de ses voisins sans leur imposer la sienne.
  // Voisines à plat : la relecture se fait `hops` fois par passe.
  const starts = new Int32Array(links.length + 1);
  for (let id = 0; id < links.length; id++) starts[id + 1] = starts[id] + links[id].length;
  const flat = new Int32Array(starts[links.length]);
  links.forEach((around, id) => flat.set(around, starts[id]));
  const spread = (values, pick) => {
    const lowest = pick === Math.min;
    let current = values;
    let next = new Float64Array(values.length);
    for (let pass = 0; pass < hops; pass++) {
      next.set(current);
      for (let id = 0; id < next.length; id++) {
        let best = next[id];
        for (let n = starts[id]; n < starts[id + 1]; n++) {
          if (lowest && dangling[flat[n]]) continue;
          const v = current[flat[n]];
          if (v === v && (best !== best || (lowest ? v < best : v > best))) best = v;
        }
        next[id] = best;
      }
      [current, next] = [next, current];
    }
    return current;
  };
  const values = Float64Array.from(base);
  let target = values;
  for (const pick of [Math.max, Math.min, Math.min, Math.max]) {
    target = spread(target, pick);
    yield;
  }
  // Chaque creux ou bosse est une composante de points retouchés ; seuls ceux
  // dont un flanc est trop raide pour une chaussée sont effacés.
  const touched = (id) => id < count && ground[id] && target[id] === target[id] && Math.abs(target[id] - heights[id]) > 0.05;
  const seen = new Uint8Array(count);
  for (let start = 0; start < count; start++) {
    if (seen[start] || !touched(start)) continue;
    const members = [start];
    seen[start] = 1;
    let steep = false;
    const decks = [];
    for (let m = 0; m < members.length; m++) {
      const id = members[m];
      for (const n of links[id]) {
        if (n < count && span[n] && !decks.includes(n)) decks.push(n);
        if (n < count && ground[n] && Math.abs(heights[n] - heights[id]) > ROAD_WAVE_STEEP * stepM) steep = true;
        if (!touched(n) || seen[n]) continue;
        seen[n] = 1;
        members.push(n);
      }
    }
    if (!steep) continue;
    // La fermeture comble à plat, au niveau du bord le plus bas : la bande
    // s'ouvre de toute la hauteur permise pour que le lissage tende ensuite la
    // chaussée d'un bord à l'autre, sans marche contre le bord haut.
    // Le tablier suit : sa cote, celle du lit sous lui, retiendrait la chaussée au fond.
    for (let m = 0; m < decks.length; m++) {
      for (const n of links[decks[m]]) if (n < count && span[n] && !decks.includes(n)) decks.push(n);
    }
    const fill = decks.length ? ROAD_WAVE_SPAN_FILL_M : ROAD_WAVE_FILL_M;
    for (const id of [...members, ...decks]) {
      if (target[id] !== target[id]) continue;
      const gap = target[id] - heights[id];
      if (gap > 0) high[id] = Math.max(high[id], heights[id] + fill);
      else low[id] = Math.min(low[id], heights[id] - ROAD_WAVE_CUT_M);
      heights[id] = Math.min(high[id], Math.max(low[id], target[id]));
    }
  }
}

/**
 * Ouvre la bande des lignes au sol jusqu'à la tendance du relief, et y pose
 * la chaussée. La tendance est une moyenne gaussienne en mètres le long du
 * graphe, chaque ligne pesant sa longueur : le tracé est échantillonné plus
 * serré dans les virages, et un lissage compté en lignes y laisserait le
 * gradin du MNT entre deux jambes d'un lacet. Un pont se traverse sans peser ;
 * un bout libre est prolongé dans sa pente, sans quoi la moyenne relèverait le
 * bas d'une rampe qui finit.
 */
function openToTrend(heights, low, high, along, ground, span, px, pz) {
  const count = heights.length;
  const reach = 2.5 * ROAD_TREND_SIGMA_M;
  const carries = (id) => ground[id] || span[id];
  const links = [];
  const lengths = [];
  for (let id = 0; id < count; id++) {
    const own = carries(id) ? along[id].filter(carries) : [];
    links.push(own);
    lengths.push(own.map((n) => Math.hypot(px[n] - px[id], pz[n] - pz[id])));
  }
  // Poids d'une ligne : la moitié de ses tronçons, nul sur un pont.
  const weight = (id) => (ground[id] ? lengths[id].reduce((a, b) => a + b, 0) / 2 : 0);
  // Pente au bout, lue sur la corde de `ROAD_TREND_SIGMA_M` qui y mène.
  const endSlope = (id) => {
    let previous = id;
    let at = links[id][0];
    let run = lengths[id][0];
    while (run < ROAD_TREND_SIGMA_M && links[at].length === 2 && ground[at]) {
      const k = links[at][0] === previous ? 1 : 0;
      previous = at;
      run += lengths[at][k];
      at = links[at][k];
    }
    return run > 0 ? (heights[id] - heights[at]) / run : 0;
  };
  const trend = Float64Array.from(heights);
  const own = new Float64Array(count);
  for (let id = 0; id < count; id++) own[id] = weight(id);
  // Distances du parcours en cours, marquées par point de départ : pas de remise à zéro.
  const best = new Float64Array(count);
  const stamp = new Int32Array(count).fill(-1);
  const queue = new Int32Array(count);
  const inv = -0.5 / (ROAD_TREND_SIGMA_M * ROAD_TREND_SIGMA_M);
  for (let id = 0; id < count; id++) {
    if (!ground[id]) continue;
    stamp[id] = id;
    best[id] = 0;
    queue[0] = id;
    let tail = 1;
    let sum = 0;
    let total = 0;
    for (let q = 0; q < tail; q++) {
      const at = queue[q];
      const d = best[at];
      const w = own[at] * Math.exp(d * d * inv);
      if (w > 0) {
        sum += w * heights[at];
        total += w;
      }
      // Un bout libre : la moyenne continue au-delà, dans la pente du bout.
      if (ground[at] && links[at].length === 1 && d < reach) {
        const slope = endSlope(at);
        const h = lengths[at][0] || 1;
        // Le demi-tronçon au-delà du bout lui revient, comme celui d'en deçà.
        sum += (h / 2) * Math.exp(d * d * inv) * heights[at];
        total += (h / 2) * Math.exp(d * d * inv);
        for (let e = h; e <= reach - d; e += h) {
          const we = h * Math.exp((d + e) * (d + e) * inv);
          sum += we * (heights[at] + slope * e);
          total += we;
        }
      }
      const around = links[at];
      const steps = lengths[at];
      for (let n = 0; n < around.length; n++) {
        const next = d + steps[n];
        if (next > reach) continue;
        const other = around[n];
        if (stamp[other] === id && best[other] <= next) continue;
        // Une ligne déjà en file n'y revient pas : sa distance raccourcie suffit
        // tant qu'elle n'a pas été lue, et un graphe de routes a peu de boucles.
        const queued = stamp[other] === id;
        stamp[other] = id;
        best[other] = next;
        if (!queued) queue[tail++] = other;
      }
    }
    if (total > 0) trend[id] = sum / total;
  }
  for (let id = 0; id < count; id++) {
    if (!ground[id]) continue;
    const wanted = Math.max(-ROAD_TREND_MAX_M, Math.min(ROAD_TREND_MAX_M, trend[id] - heights[id]));
    if (wanted < 0) low[id] = Math.min(low[id], heights[id] + wanted);
    else high[id] = Math.max(high[id], heights[id] + wanted);
    heights[id] = Math.min(high[id], Math.max(low[id], heights[id] + wanted));
  }
}

export function smoothRoadProfiles(segments, { maxGrade = ROAD_MAX_GRADE, crossings = [] } = {}) {
  return finishGeneration(smoothRoadProfilesSteps(segments, { maxGrade, crossings }));
}

export function* smoothRoadProfilesSteps(segments, { maxGrade = ROAD_MAX_GRADE, crossings = [] } = {}) {
  const fixedRows = new Map();
  for (const crossing of crossings) {
    const lower = segments[crossing.lower];
    if (crossing.rail || !lower) continue;
    if (!fixedRows.has(lower)) fixedRows.set(lower, new Set());
    fixedRows.get(lower).add(crossing.row).add(crossing.row + 1);
  }
  const nodes = [], shared = new Map(), ids = new Map(), seats = new Map();
  for (const segment of segments) {
    yield;
    if (!segment.paved) continue;
    const rows = [];
    // L'assise des lignes au sol : chacune garde la sienne, même au point qu'elle partage avec un tablier relevé.
    const seat = new Float64Array(segment.path.length).fill(NaN);
    seats.set(segment, seat);
    for (let r = 0; r < segment.path.length; r++) {
      const p = segment.path[r];
      const floor = segment.terrainPlatform?.[r] ?? segment.platform[r];
      const fixed = segment.works?.[r] !== 1 || fixedRows.get(segment)?.has(r);
      const key = `${Math.round(p.x * 1000)}:${Math.round(p.z * 1000)}:${segment.levels?.[r] ?? 0}`;
      let id = shared.get(key);
      if (id == null) {
        id = nodes.length;
        nodes.push({ height: segment.platform[r], floor, fixed, pin: fixed ? floor : null, links: [] });
        shared.set(key, id);
      } else {
        nodes[id].height = Math.max(nodes[id].height, segment.platform[r]);
        nodes[id].floor = Math.max(nodes[id].floor, floor);
        if (fixed) nodes[id].pin = Math.max(nodes[id].pin ?? -Infinity, floor);
        nodes[id].fixed ||= fixed;
      }
      rows.push(id);
      if (fixed) seat[r] = floor;
      if (r) {
        const before = rows[r - 1];
        const length = Math.hypot(p.x - segment.path[r - 1].x, p.z - segment.path[r - 1].z);
        nodes[id].links.push([before, length * maxGrade]);
        nodes[before].links.push([id, length * maxGrade]);
      }
    }
    ids.set(segment, rows);
  }
  function* envelope(initial) {
    const heights = Float64Array.from(initial);
    const queue = new ProfileQueue();
    heights.forEach((h, id) => { if (Number.isFinite(h)) queue.push(h, id); });
    let visited = 0;
    while (queue.size) {
      if (++visited % 512 === 0) yield;
      const [height, id] = queue.pop();
      if (height < heights[id]) continue;
      for (const [next, cost] of nodes[id].links) {
        const h = height - cost;
        if (h <= heights[next] + 1e-9) continue;
        heights[next] = h;
        queue.push(h, next);
      }
    }
    return heights;
  };
  let raised = yield* envelope(nodes.map(n => n.height));
  const ceiling = yield* envelope(nodes.map(n => n.fixed ? -n.pin : -Infinity));
  for (let pass = 0; pass < 12; pass++) {
    yield;
    const next = raised.slice();
    nodes.forEach((node, id) => {
      if (node.fixed || !node.links.length) return;
      let sum = 0, weight = 0;
      for (const [near, cost] of node.links) {
        const w = 1 / Math.max(cost, .0001);
        sum += raised[near] * w;
        weight += w;
      }
      next[id] = Math.max(node.floor, Math.min(-ceiling[id], sum / weight));
    });
    raised = next;
  }
  raised = yield* envelope(raised);
  let constrained = 0;
  for (const [segment, rows] of ids) {
    const seat = seats.get(segment);
    rows.forEach((id, r) => {
      const n = nodes[id];
      const wanted = Math.min(raised[id], -ceiling[id]);
      segment.platform[r] = seat[r] === seat[r] ? seat[r] : n.fixed ? n.pin : Math.max(n.floor, wanted);
    });
    for (let r = 1; r < rows.length; r++) {
      const d = Math.hypot(segment.path[r].x - segment.path[r - 1].x, segment.path[r].z - segment.path[r - 1].z);
      if (Math.abs(segment.platform[r] - segment.platform[r - 1]) > maxGrade * d + .0001) constrained++;
    }
  }
  return { constrained };
}

export function findRoadSupports(segments, groundAt, areas = null) {
  return finishGeneration(findRoadSupportsSteps(segments, groundAt, areas));
}

export function* findRoadSupportsSteps(segments, groundAt, areas = null) {
  for (const segment of segments) {
    yield;
    const { path, platform, halfWidth } = segment;
    const mask = segment.supports = new Uint8Array(path.length);
    if (!segment.paved) continue;
    const frames = segment.frames ?? pathFrames(path);
    const known = new Map();
    const over = (r, side) => {
      const p = path[r];
      const w = side * halfWidth;
      return platform[r] - groundAt(p.x + frames[r * 4 + 2] * w, p.z + frames[r * 4 + 3] * w);
    };
    const ecart = (r) => {
      if (!known.has(r)) known.set(r, Math.max(over(r, 0), Math.min(over(r, 1), over(r, -1))));
      return known.get(r);
    };
    // Le vide sous l'axe, ou sous les deux rives : la première lecture qui tranche suffit.
    const suspended = (r) => !segment.works?.[r] &&
      (over(r, 0) >= ROAD_SUPPORT_DROP_M || (over(r, 1) >= ROAD_SUPPORT_DROP_M && over(r, -1) >= ROAD_SUPPORT_DROP_M));
    const last = path.length - 1;
    // Une portée d'au moins `ROAD_SUPPORT_LENGTH_M` contient toujours une des
    // lignes sondées : le sol n'est lu ailleurs qu'autour de celles qui pendent.
    for (let r = 0, done = -1; r <= last;) {
      yield;
      if (r > done && suspended(r)) {
        let from = r, to = r;
        while (from > done + 1 && suspended(from - 1)) from--;
        while (to < last && suspended(to + 1)) to++;
        done = to;
        if (path[to].distance - path[from].distance >= ROAD_SUPPORT_LENGTH_M) {
          let a = from, b = to;
          // Le seuil choisit l'ouvrage ; seul le retour au sol termine ses accès.
          while (a > 0 && !segment.works?.[a] && ecart(a) > .0001) a--;
          while (b < last && !segment.works?.[b] && ecart(b) > .0001) b++;
          for (let i = a; i <= b; i++) if (!segment.works?.[i]) mask[i] = 1;
        }
      }
      if (r === last) break;
      let next = r + 1;
      while (next < last && path[next + 1].distance - path[r].distance <= ROAD_SUPPORT_LENGTH_M) next++;
      r = next;
    }
  }
  for (const area of areas?.areas ?? []) {
    yield;
    // Chaque sommet contre le sol qu'il surplombe : la cote moyenne d'une
    // surface en pente ne dit rien du vide sous un de ses points.
    const ecarts = area.vertices.filter(p => Number.isFinite(p.y)).map(p => p.y - groundAt(p.x, p.z));
    const ecart = ecarts.length ? ecarts.reduce((somme, e) => somme + e, 0) / ecarts.length : area.deck - groundAt(area.x, area.z);
    area.supported = !area.terrainCovered && ecart >= ROAD_SUPPORT_DROP_M;
    if (!area.supported) continue;
    for (const segment of segments) segment.junction?.forEach((a, r) => {
      if (areas.areas[a] === area && !segment.works?.[r]) segment.supports[r] = 1;
    });
  }
}

/**
 * Pose sur chaque tronçon `earthFill` : 1 sur les lignes où le terrain porte
 * le remblai de la chaussée. Tout ce qui est au sol, sauf les versants francs
 * assez longs pour un mur de soutènement — même pente et même longueur que
 * `roadsideRelief`, pour que mur et terre ne se disputent aucune ligne.
 */
export function findEarthFills(segments) {
  return finishGeneration(findEarthFillsSteps(segments));
}

export function* findEarthFillsSteps(segments) {
  for (const segment of segments) {
    yield;
    const { path, platform, edges, probeSpan } = segment;
    const fills = (segment.earthFill = new Uint8Array(path.length));
    const onEarth = (r) =>
      !segment.works?.[r] && !segment.supports?.[r] && Math.abs(platform[r] - (segment.terrainPlatform?.[r] ?? platform[r])) < 0.001;
    const rows = Array.from(path, (_, r) => r);
    for (const r of rows) if (onEarth(r)) fills[r] = 1;
    if (!edges || !profileTakesGuardrail(segment.profile)) continue;
    const steep = (r) => onEarth(r) && crossSlope(edges[r * 2], edges[r * 2 + 1], probeSpan).slope >= STEEP_CROSS_SLOPE;
    for (const run of contiguousRuns(rows, steep, FILL_WALL_MIN_ROWS)) for (const r of run) fills[r] = 0;
  }
}

class ProfileQueue {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(height, id) {
    const items = this.items;
    let i = items.length;
    items.push([height, id]);
    while (i) {
      const parent = (i - 1) >> 1;
      if (items[parent][0] >= items[i][0]) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  pop() {
    const items = this.items, first = items[0], last = items.pop();
    if (items.length) {
      items[0] = last;
      for (let i = 0;;) {
        const left = i * 2 + 1, right = left + 1;
        let best = i;
        if (left < items.length && items[left][0] > items[best][0]) best = left;
        if (right < items.length && items[right][0] > items[best][0]) best = right;
        if (best === i) break;
        [items[i], items[best]] = [items[best], items[i]];
        i = best;
      }
    }
    return first;
  }
}
