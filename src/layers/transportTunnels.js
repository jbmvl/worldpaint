import { visitFeatures } from '../core/featureSteps.js';
import { finishGeneration } from '../core/generationSteps.js';
/*
 * Interprétation des tunnels : passage bâti, passage inférieur court ou galerie
 * sous le relief. Les chaussées restent distinctes dans une enveloppe commune
 * lorsque leurs entrées, directions et niveaux concordent. La couverture se
 * mesure sur le terrain naturel ; seuls les accès sont excavés à ciel ouvert.
 * Une galerie ne tire sa cote que de ses portails visibles, jamais du relief à
 * la limite de la scène ; sans portail, elle suit sa plate-forme sous le relief.
 */
import { WORK_TUNNEL, workRuns, raiseApproaches, BRIDGE_CLEARANCE_M } from './roadWorks.js';
import { intersection } from './transportCrossings.js';
import { RoadIndex } from './roadGraph.js';
import { lngToTileX, latToTileY, tileXToLng, tileYToLat } from '../core/tileMath.js';
import { pointInAreas } from './settlement.js';
import { worksStyleAt } from './townStyle.js';
import { vaultProfile, PORTAL_CLEARANCE_M, TUNNEL_COVER_M, PORTAL_COVER_ZONE_M } from './tunnelGeometry.js';
import { defaultTheme } from '../themes/default.js';
import { ROAD_MAX_GRADE } from './roadProfile.js';

/** Pas des coordonnées gardées, par degré (~1 cm) : bien sous celui des tuiles, et tenu par un entier de 32 bits. */
const STEPS_PER_DEG = 1e7;
/** Jeu du point ramené dans ce pas : les arrondis n'écartent jamais une emprise à tort. */
const BOX_SLACK_STEPS = 2;

/**
 * Le bâti des tuiles, interrogé pour quelques milieux de tunnel seulement : les
 * emprises restent en coordonnées géographiques, à plat, et ne se projettent
 * que si leur boîte contient le point — ramené, lui, dans leur repère.
 */
export class TunnelBuildings {
  constructor(frame) {
    this._frame = frame;
    this._coords = new Int32Array(1 << 14);
    this._length = 0;
    // Boîtes : ouest, est, sud, nord. Contours à la suite : `_starts` ouvre chacun dans
    // `_coords`, `_first` ouvre dans `_starts` ceux de chaque emprise.
    this._boxes = [];
    this._starts = [0];
    this._first = [0];
  }

  _x(lng) { return (lngToTileX(lng, this._frame.zoom) - this._frame.origin.x) * this._frame.scale; }

  _z(lat) { return (latToTileY(lat, this._frame.zoom) - this._frame.origin.y) * this._frame.scale; }

  /** @param {Array<Array<[number, number]>>} rings Contour extérieur puis cours, en `[lng, lat]`. */
  add(rings) {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      const start = this._length;
      const end = start + ring.length * 2;
      if (end > this._coords.length) {
        const grown = new Int32Array(Math.max(end, this._coords.length * 2));
        grown.set(this._coords);
        this._coords = grown;
      }
      for (let i = 0, k = start; i < ring.length; i++) {
        const point = ring[i], lng = Math.round(point[0] * STEPS_PER_DEG), lat = Math.round(point[1] * STEPS_PER_DEG);
        this._coords[k++] = lng;
        this._coords[k++] = lat;
        if (r) continue;
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
      this._length = end;
      this._starts.push(end);
    }
    this._boxes.push(west, east, south, north);
    this._first.push(this._starts.length - 1);
  }

  /** Tout est lu : rien ne garde l'avance prise pour grandir. */
  seal() {
    this._coords = this._coords.slice(0, this._length);
    this._boxes = Int32Array.from(this._boxes);
    this._starts = Uint32Array.from(this._starts);
    this._first = Uint32Array.from(this._first);
    return this;
  }

  /** Vrai si `(x, z)`, en mètres locaux, tombe dans une emprise et hors de ses cours. */
  covers(x, z) {
    const { origin, scale, zoom } = this._frame;
    const lng = tileXToLng(origin.x + x / scale, zoom) * STEPS_PER_DEG, lat = tileYToLat(origin.y + z / scale, zoom) * STEPS_PER_DEG;
    const boxes = this._boxes;
    for (let i = 0; i < this._first.length - 1; i++) {
      if (lng < boxes[i * 4] - BOX_SLACK_STEPS || lng > boxes[i * 4 + 1] + BOX_SLACK_STEPS ||
        lat < boxes[i * 4 + 2] - BOX_SLACK_STEPS || lat > boxes[i * 4 + 3] + BOX_SLACK_STEPS) continue;
      const [outer, ...courts] = this._project(i);
      if (pointInAreas([outer], x, z) && !pointInAreas(courts, x, z)) return true;
    }
    return false;
  }

  _project(building) {
    const rings = [];
    for (let r = this._first[building]; r < this._first[building + 1]; r++) {
      const points = [];
      for (let k = this._starts[r]; k < this._starts[r + 1]; k += 2) points.push({ x: this._x(this._coords[k] / STEPS_PER_DEG), z: this._z(this._coords[k + 1] / STEPS_PER_DEG) });
      rings.push(points);
    }
    return rings;
  }
}

export function collectTunnelBuildings(...args) { return finishGeneration(collectTunnelBuildingsSteps(...args)); }

export function* collectTunnelBuildingsSteps(source, tiles, frame) {
  const buildings = new TunnelBuildings(frame);
  yield* visitFeatures(source, 'building', tiles, geometry => {
    const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    for (const rings of parts) buildings.add(rings);
  });
  return buildings.seal();
}
const lerp = (a, b, t) => a + (b - a) * t;
/**
 * Cote de la butte qui couvre la voûte, par point du tracé (unités de scène) :
 * là où le relief naturel la laisse à nu, et près d'un portail visible, où
 * elle borne le déblai des accès. `NaN` ailleurs, `null` si rien n'est à
 * couvrir : une galerie ne se voit pas de l'extérieur, elle se lit à ses portails.
 */
function coverOf(path, platform, roofHeight, elevation, portals) {
  const total = path.at(-1).distance;
  let any = false;
  const top = Float32Array.from(path, (p, i) => {
    const h = platform[i] + roofHeight + TUNNEL_COVER_M;
    const near = (portals[0] && p.distance <= PORTAL_COVER_ZONE_M) || (portals[1] && p.distance >= total - PORTAL_COVER_ZONE_M);
    if (!near && h <= elevation(p.x, p.z)) return NaN;
    any = true;
    return h;
  });
  return any ? top : null;
}

/** Lignes d'une galerie qu'on ne dessine pas : ni voûte, ni chaussée. */
function hideRows(segment, from, to) {
  segment.tunnelHidden ??= new Uint8Array(segment.path.length);
  segment.tunnelHidden.fill(WORK_TUNNEL, from, to + 1);
}

function coordinate(record, p) {
  const dx = p.x - record.a.x, dz = p.z - record.a.z;
  return { along: dx * record.dx + dz * record.dz, across: -dx * record.dz + dz * record.dx };
}
function compatible(a, b) {
  if (a.kind !== b.kind || a.level !== b.level || !a.complete || !b.complete) return false;
  if (Math.abs(a.dx * b.dx + a.dz * b.dz) < .985) return false;
  const ends = [coordinate(a, b.a), coordinate(a, b.b)].sort((p,q) => p.along-q.along);
  if (Math.abs(ends[0].along) > 6 || Math.abs(ends[1].along-a.length) > 6) return false;
  if (Math.max(...ends.map(p => Math.abs(p.across))) > a.segment.halfWidth+b.segment.halfWidth+3) return false;
  const heights = r => [r.segment.platform[r.run.from], r.segment.platform[r.run.to]].sort((x,y)=>x-y);
  return heights(a).every((h,i) => Math.abs(h-heights(b)[i]) <= 1.5);
}

export function resolveTunnelProfiles(segments, rails, elevation, { frame, buildings = null, centres = [], theme = defaultTheme } = {}) {
  for (const segment of segments) { segment.tunnelStructures = []; segment.tunnelHidden = null; }
  const tunnels = segments.filter(s=>s.works?.includes(WORK_TUNNEL));
  if (!tunnels.length) return 0;
  const index = new RoadIndex([...segments, ...rails], { margin: 0, includeWorks: true });
  const records = [];
  const before = new Map(tunnels.map(s=>[s,s.platform.slice()]));
  for (const segment of tunnels) {
    for (const run of workRuns(segment.works, WORK_TUNNEL)) {
      const a = segment.path[run.from], b = segment.path[run.to];
      const length = Math.hypot(b.x-a.x,b.z-a.z);
      if (length < .01) continue;
      const crossings = [];
      for (let r=run.from; r<run.to; r++) {
        const p=segment.path[r],q=segment.path[r+1];
        index.forEachNear(Math.min(p.x,q.x),Math.min(p.z,q.z),Math.max(p.x,q.x),Math.max(p.z,q.z),(upper,row)=>{
          if (upper===segment || upper.works?.[row]===WORK_TUNNEL || upper.works?.[row+1]===WORK_TUNNEL) return;
          if ((upper.levels?.[row]??0)<(segment.levels?.[r]??-1)) return;
          const hit=intersection(p,q,upper.path[row],upper.path[row+1]);
          if (hit) crossings.push({ height:lerp(upper.platform[row],upper.platform[row+1],hit.u), ...hit });
        });
      }
      const middle=segment.path[Math.floor((run.from+run.to)/2)];
      const kind=length<=40 && buildings?.covers(middle.x,middle.z) ? 'building' : length<=80 && crossings.length ? 'underpass' : 'tunnel';
      records.push({segment,run,a,b,length,dx:(b.x-a.x)/length,dz:(b.z-a.z)/length,kind,crossings,
        level:segment.levels?.[run.from]??-1,complete:run.from>0 && run.to<segment.path.length-1});
    }
  }
  records.sort((a,b)=>a.a.x-b.a.x || a.a.z-b.a.z || a.b.x-b.b.x || a.b.z-b.b.z);
  const groups=[];
  for (const record of records) {
    // Une galerie courbe ne devient pas une corde qui couperait son virage.
    const straight = record.segment.path.slice(record.run.from,record.run.to+1).every(p=>Math.abs(coordinate(record,p).across)<.5);
    const group=straight && groups.find(g=>g.every(other=>other.straight && compatible(other,record)));
    record.straight=straight;
    if (group) group.push(record); else groups.push([record]);
  }
  const seeds=[];
  for (const group of groups) {
    const ref=group[0];
    const portals=[group.every(m=>m.run.from>0),group.every(m=>m.run.to<m.segment.path.length-1)];
    // Sans portail visible, les bouts du tracé ne sont que la limite de la
    // scène : la galerie aveugle ne prend pas leur cote, elle suit sa plate-forme
    // ligne à ligne et s'enfonce sous le relief. Elle est seule (`compatible`).
    const blind=!portals[0] && !portals[1];
    let path, halfWidth=ref.segment.halfWidth;
    if (group.length===1) path=ref.segment.path.slice(ref.run.from,ref.run.to+1).map(p=>({...p,distance:p.distance-ref.a.distance}));
    else {
      let left=Infinity,right=-Infinity,start=Infinity,end=-Infinity;
      for (const member of group) for (const p of member.segment.path.slice(member.run.from,member.run.to+1)) {
        const c=coordinate(ref,p);
        left=Math.min(left,c.across-member.segment.halfWidth);right=Math.max(right,c.across+member.segment.halfWidth);
        start=Math.min(start,c.along);end=Math.max(end,c.along);
      }
      const across=(left+right)/2;halfWidth=(right-left)/2;
      const steps=Math.max(1,Math.ceil((end-start)/4));
      path=Array.from({length:steps+1},(_,i)=>{const along=lerp(start,end,i/steps);return {
        x:ref.a.x+ref.dx*along-ref.dz*across,z:ref.a.z+ref.dz*along+ref.dx*across,distance:along-start};});
    }
    const total=path.at(-1).distance;
    // Un seul portail : la galerie file de niveau depuis lui.
    const ends=new Map(group.map(m=>{
      const [from,to]=[m.segment.platform[m.run.from],m.segment.platform[m.run.to]];
      return [m,portals[0]&&portals[1]?[from,to]:portals[0]?[from,from]:[to,to]];
    }));
    const floorAt=p=>Math.min(...group.map(m=>{
      const t=Math.max(0,Math.min(1,coordinate(m,p).along/m.length));
      return lerp(...ends.get(m),t);
    }));
    let platform=blind ? ref.segment.platform.slice(ref.run.from,ref.run.to+1) : Float32Array.from(path,floorAt);
    if (portals[0]!==portals[1]) {
      // Une galerie dont on ne voit qu'un portail file de niveau sous le relief,
      // mais ne passe jamais au-dessus du sol : elle descend avec lui, au plus
      // à la pente d'une route. Un seul portail : la galerie est seule, ses
      // points sont les lignes du tronçon.
      for (let k=1;k<path.length;k++) {
        const i=portals[0]?k:path.length-1-k, j=portals[0]?i-1:i+1;
        const run=Math.abs(path[i].distance-path[j].distance);
        platform[i]=Math.min(platform[i],Math.max(Math.min(platform[j],elevation(path[i].x,path[i].z)),platform[j]-ROAD_MAX_GRADE*run));
      }
    }
    const lowered=portals[0]!==portals[1] || blind ? platform.slice() : null;
    const style=worksStyleAt(frame,path[0].x,path[0].z,theme.works);
    const roofHeight=ref.kind==='underpass' ? BRIDGE_CLEARANCE_M-style.deck.thickness : Math.max(...vaultProfile(halfWidth,style.portal).map(p=>p.up));
    let depth=0;
    if (ref.kind==='tunnel' && total>30 && ref.complete) {
      // Près d'un portail, la butte couvre la voûte et le MNT lissé lit encore
      // le versant qui plonge : seul l'intérieur de la galerie doit passer sous le relief.
      const away=path.map(p=>Math.min(p.distance,total-p.distance));
      const inner=Math.min(PORTAL_COVER_ZONE_M,Math.max(...away));
      for(let i=1;i<path.length-1;i++) {
        if (away[i]<inner) continue;
        depth=Math.max(depth,platform[i]+roofHeight+.5-elevation(path[i].x,path[i].z));
      }
    } else if (blind && ref.kind!=='underpass') {
      for(let i=0;i<path.length;i++) depth=Math.max(depth,platform[i]+roofHeight+TUNNEL_COVER_M-elevation(path[i].x,path[i].z));
    }
    if (portals[0]!==portals[1]) {
      // Une galerie de niveau qui ressort du relief au-delà de ce qu'on voit
      // traverserait la vallée suivante : elle s'arrête où le relief cesse de la couvrir.
      const at=k=>portals[0]?k:path.length-1-k;
      let covered=false,cut=path.length;
      for (let k=0;k<path.length;k++) {
        const i=at(k);
        if (platform[i]+roofHeight+.5<=elevation(path[i].x,path[i].z)) covered=true;
        else if (covered) { cut=Math.max(2,k); break; }
      }
      if (cut<path.length) {
        const {segment:s,run}=ref;
        if (portals[0]) { hideRows(s,run.from+cut,run.to); path.length=cut; }
        else { hideRows(s,run.from,run.to-cut); path.splice(0,path.length-cut); }
        const origin=path[0].distance;
        for (let i=0;i<path.length;i++) path[i]={...path[i],distance:path[i].distance-origin};
        platform=portals[0] ? lowered.slice(0,cut) : lowered.slice(lowered.length-cut);
      }
    }
    // Toute chaussée qui franchit la partie gardée de la galerie passe au-dessus
    // de sa voûte, de l'épaisseur d'une dalle : le passage court comme le tunnel.
    if (ref.kind!=='building') for(const member of group) for(const crossing of member.crossings) {
      let under=-1,gap=Infinity;
      for(let i=0;i<path.length;i++) { const e=Math.hypot(path[i].x-crossing.x,path[i].z-crossing.z); if(e<gap){gap=e;under=i;} }
      if (gap>halfWidth+4) continue;
      depth=Math.max(depth,platform[under]+roofHeight+style.deck.thickness-crossing.height);
    }
    depth=Math.max(0,depth);
    for(let i=0;i<platform.length;i++) platform[i]-=depth;
    for(const member of group) {
      const s=member.segment;
      s.crossingBase ??= s.platform.slice();
      s.tunnelAccess = depth > 0 || group.length > 1;
      for(let r=member.run.from;r<=member.run.to;r++) s.platform[r]=(lowered ? lowered[r-member.run.from] : floorAt(s.path[r]))-depth;
      // Une galerie aveugle n'a pas d'accès à abaisser : ses bouts sont la limite de la scène.
      for(const row of blind ? [] : [member.run.from,member.run.to]) {
        const lift=Math.max(0,before.get(s)[row]-s.platform[row]);
        // Un passage court rejoint rapidement ses rives ; le smoothstep
        // limite sa pente de pointe à 12 %, sans étendre toute la dépression.
        const reach=ref.kind==='underpass' ? Math.max(12,1.5*lift/.12) : undefined;
        // Le creux d'un passage ne descend pas une voie plus large que la sienne :
        // un sentier qui plonge sous la route ne tire pas le carrefour qu'il touche.
        // Un accès qui descend déjà vers le portail n'est creusé que du reste :
        // il ne passe jamais sous le portail qu'il rejoint.
        seeds.push({segment:segments.indexOf(s),row,lift,reach,followChain:true,widest:s.halfWidth,level:s.platform[row]});
      }
    }
    ref.segment.tunnelStructures.push({path,platform,halfWidth,kind:ref.kind,roofHeight,members:group.length,
      tunnelPortals:portals,cover:ref.kind==='tunnel' && !blind?coverOf(path,platform,roofHeight,elevation,portals):null});
  }
  raiseApproaches(segments,seeds,{centres,direction:-1});
  return groups.length;
}

/**
 * Chaussée et intrados de la voûte au point `(x, z)`, ou `null` hors de tout
 * ouvrage couvert. Ce que lit une caméra qui doit rester sous la voûte : le
 * terrain au-dessus n'est plus un plancher : un `null` d'une seule image
 * renvoie la caméra au-dessus de la montagne. Seuls les portails bornent
 * l'ouvrage ; le côté extérieur d'une brisure, qui ne se projette sur aucune
 * des deux arêtes, reste sous la voûte.
 *
 * `y` (altitude de scène du sujet), quand il est donné, départage deux
 * ouvrages superposés en plan : celui dont la voûte l'abrite, sinon celui
 * dont la chaussée est la plus proche de lui. Sans `y`, le plus proche en plan.
 * @returns {{floor:number, roof:number, kind:string}|null}
 */
export function tunnelAt(segments, x, z, y = null) {
  const vertical = Number.isFinite(y);
  let best = null;
  let bestScore = Infinity;
  for (const segment of segments ?? []) {
    for (const s of segment.tunnelStructures ?? []) {
      const reach = s.halfWidth + PORTAL_CLEARANCE_M;
      const last = s.path.length - 1;
      for (let i = 1; i <= last; i++) {
        const a = s.path[i - 1], b = s.path[i];
        const dx = b.x - a.x, dz = b.z - a.z;
        const length2 = dx * dx + dz * dz;
        if (!length2) continue;
        let t = ((x - a.x) * dx + (z - a.z) * dz) / length2;
        if ((t < 0 && i === 1) || (t > 1 && i === last)) continue;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const gap = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
        if (gap > reach) continue;
        const floor = lerp(s.platform[i - 1], s.platform[i], t);
        const roof = floor + s.roofHeight;
        // En plan, un écart sous la largeur de l'ouvrage ; en hauteur, un
        // sujet abrité passe avant tout autre.
        const score = vertical ? (y >= floor - 1 && y <= roof ? 0 : 1e3) + Math.abs(y - floor) + gap * 1e-3 : gap;
        if (score >= bestScore) continue;
        bestScore = score;
        best = { floor, roof, kind: s.kind };
      }
    }
  }
  return best;
}
