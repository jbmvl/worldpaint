/* Galeries communes et accès : les franchissements gardent leur topologie. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { resolveTunnelProfiles, tunnelAt, TunnelBuildings } from '../src/layers/transportTunnels.js';
import { BridgeLayer } from '../src/layers/bridgeLayer.js';
import { TransportEarthworks } from '../src/terrain/transportEarthworks.js';
import { tileXToLng, tileYToLat } from '../src/core/tileMath.js';
import { testFrame } from './testFrame.mjs';

function tunnel(z=0,{length=60,width=3,height=50,reverse=false,level=-1}={}) {
  const path=Array.from({length:101},(_,i)=>({x:(i-50)*4,z,distance:i*4}));
  if(reverse) {path.reverse();path.forEach((p,i)=>p.distance=i*4);}
  return {path,halfWidth:width,paved:true,platform:new Float32Array(path.length).fill(height),
    works:Uint8Array.from(path,p=>Math.abs(p.x)<=length/2?2:0),
    levels:Int8Array.from(path,p=>Math.abs(p.x)<=length/2?level:0)};
}
const roofs=segments=>segments.flatMap(s=>s.tunnelStructures);
const ground=()=>50;
function render(segments) {
  const layer=new BridgeLayer({THREE,scene:new THREE.Scene(),bubble:{frame:testFrame,verticalScale:1,surfaceElevationAtLocal:ground}});
  layer.rebuild(segments,{x:0,z:0});return layer;
}

test('un passage inférieur court dégage le rail sans relever sa plateforme',()=>{
  const lower=tunnel(0,{length:24});
  const upper={path:[{x:0,z:-100,distance:0},{x:0,z:100,distance:200}],halfWidth:1.75,platform:Float32Array.of(50,50)};
  resolveTunnelProfiles([lower],[upper],ground,{frame:testFrame});
  assert.equal(roofs([lower])[0].kind,'underpass');
  assert.ok(lower.platform[50]<=44.5);
  assert.deepEqual([...upper.platform],[50,50]);
  assert.ok(lower.platform[40]>lower.platform[50] && lower.platform[40]<50);
  assert.equal(lower.platform[0],50);
  const earth=new TransportEarthworks([lower]);
  assert.ok(earth.sample(-30,0,50).elevation<50);
  assert.equal(earth.sample(0,0,50).elevation,50,'le terrain au-dessus reste couvert');
  const layer=render([lower]);
  assert.equal(layer.tunnelMouths.length,2);
  assert.ok(layer.tunnelMouths.every(m=>m.roofHeight>0));
  assert.equal(layer.tunnelFixtures.length,0);
  layer.dispose();
});

test('deux tunnels parallèles voisins reçoivent une enveloppe et deux entrées communes',()=>{
  const segments=[tunnel(0),tunnel(7,{width:1,reverse:true})];
  resolveTunnelProfiles(segments,[],ground,{frame:testFrame});
  const structures=roofs(segments);
  assert.equal(structures.length,1);
  assert.equal(structures[0].members,2);
  assert.equal(structures[0].halfWidth,5.5);
  assert.equal(segments[0].platform[50],segments[1].platform[50]);
  const layer=render(segments);
  assert.equal(layer.tunnelMouths.length,2);
  assert.ok(layer.tunnelFixtures.length>0);
  layer.dispose();
});

test('les tunnels distants ou superposés conservent leurs propres ouvertures',()=>{
  for(const second of [tunnel(20),tunnel(5,{height:54}),tunnel(5,{level:-2})]) {
    const segments=[tunnel(),second];resolveTunnelProfiles(segments,[],ground,{frame:testFrame});
    assert.equal(roofs(segments).length,2);
  }
});

test('la galerie déjà sous une colline ne creuse pas inutilement ses accès',()=>{
  const segment=tunnel();
  resolveTunnelProfiles([segment],[],()=>70,{frame:testFrame});
  assert.ok(segment.platform.every(h=>h===50));
});

test('une galerie dont on ne voit qu’un portail ne survole pas la vallée qui descend',()=>{
  // Portail est à 50 ; à l'ouest, la galerie sort de la scène et la vallée
  // descend à 10 % sous elle.
  const segment=tunnel(0,{length:0});
  segment.works.fill(2,0,52);segment.levels.fill(-1,0,52);
  const ground=(x)=>50+Math.min(0,x-4)*.1;
  resolveTunnelProfiles([segment],[],ground,{frame:testFrame});
  for(let r=0;r<50;r++) assert.ok(segment.platform[r]<=ground(segment.path[r].x)+.01,`ligne ${r} : ${segment.platform[r]} au-dessus de ${ground(segment.path[r].x)}`);
  assert.ok(segment.platform[0]<35);
});

test('le creux d’un sentier sous la voie ferrée ne descend pas la route plus large qu’il rejoint',()=>{
  const lower=tunnel(0,{length:24,width:1});
  const road={path:Array.from({length:13},(_,i)=>({x:-40,z:i*5,distance:i*5})),halfWidth:3,paved:true,
    platform:new Float32Array(13).fill(50),works:new Uint8Array(13),levels:new Int8Array(13)};
  const upper={path:[{x:0,z:-100,distance:0},{x:0,z:100,distance:200}],halfWidth:1.75,platform:Float32Array.of(50,50)};
  resolveTunnelProfiles([lower,road],[upper],ground,{frame:testFrame});
  assert.ok(lower.platform[40]<50,'le sentier descend vers son passage');
  assert.deepEqual([...road.platform],new Array(13).fill(50));
});

test('le versant qui plonge devant un portail ne fait pas enfoncer la galerie',()=>{
  // Galerie de 120 m sous 30 m de roche ; à moins de 24 m du portail ouest, le
  // MNT lissé lit déjà le fond de la gorge (25 m plus bas que la chaussée).
  const segment=tunnel(0,{length:120});
  resolveTunnelProfiles([segment],[],(x)=>x<-40?25:80,{frame:testFrame});
  assert.ok(segment.platform.every(h=>h===50),`cote ${Math.min(...segment.platform)}`);
});

test('une galerie longue sans couverture abaisse ses accès sans ouvrir son toit',()=>{
  const segment=tunnel(0,{length:120});resolveTunnelProfiles([segment],[],ground,{frame:testFrame});
  assert.ok(segment.platform[50]<46);
  assert.ok(segment.platform[30]>segment.platform[50] && segment.platform[30]<50);
  assert.equal(segment.platform[0],50);
  const earth=new TransportEarthworks([segment]);
  assert.equal(earth.sample(0,0,50).elevation,50);
});

test('un passage bâti court conserve son niveau et ne porte aucune lampe',()=>{
  const segment=tunnel(0,{length:8});
  const buildings={covers:(x,z)=>Math.abs(x)<=6 && Math.abs(z)<=10};
  resolveTunnelProfiles([segment],[],ground,{buildings,frame:testFrame});
  assert.equal(roofs([segment])[0].kind,'building');
  assert.ok(segment.platform.every(h=>h===50));
  const layer=render([segment]);assert.equal(layer.tunnelFixtures.length,0);layer.dispose();
});

test('le regroupement ne dépend pas de l’ordre des chaussées',()=>{
  const make=reverse=>{const segments=[tunnel(),tunnel(7,{width:1})];if(reverse)segments.reverse();resolveTunnelProfiles(segments,[],ground,{frame:testFrame});return roofs(segments);};
  assert.deepEqual(make(false),make(true));
});

test('une galerie sans portail visible passe sous le relief en suivant sa plate-forme, sans bouche ni voisine rapprochée',()=>{
  const segments=[tunnel(),tunnel(7,{width:1})];segments[1].works.fill(2);
  // Plate-forme qui monte de 46 à 54 avec une bosse : la galerie en garde la forme, pas une corde entre ses bouts.
  const rows=segments[1].platform;rows.forEach((_,i)=>rows[i]=46+i*.08+(i===50?3:0));
  const shape=[...rows].map(h=>h-rows[0]);
  resolveTunnelProfiles(segments,[],ground,{frame:testFrame});
  assert.equal(roofs(segments).length,2);
  assert.ok(roofs(segments).every(r=>r.members===1));
  const blind=segments[1].tunnelStructures[0];
  assert.deepEqual(blind.tunnelPortals,[false,false]);
  assert.equal(blind.cover,null,'aucune butte');
  assert.ok(blind.platform.every(h=>h+blind.roofHeight<=50),'la voûte reste sous le relief');
  shape.forEach((d,i)=>assert.ok(Math.abs(segments[1].platform[i]-segments[1].platform[0]-d)<1e-3,'la forme de la plate-forme est gardée'));
  assert.equal(segments[1].tunnelHidden,null);
  assert.ok(tunnelAt(segments,60,7)?.roof<=50,'le coureur et la caméra passent dessous');
  const layer=render(segments);assert.equal(layer.tunnelMouths.length,2,'les bouches de la voisine seulement');layer.dispose();
});

test('une galerie dont un seul portail est visible file de niveau depuis lui',()=>{
  const segment=tunnel();
  for(let r=0;r<=50;r++) segment.works[r]=2;
  segment.platform[0]=90;
  resolveTunnelProfiles([segment],[],()=>70,{frame:testFrame});
  const [structure]=roofs([segment]);
  assert.deepEqual(structure.tunnelPortals,[false,true]);
  assert.ok([...structure.platform].every(h=>h===50),'la limite de la scène ne donne pas sa cote');
});

test('une galerie de niveau s’arrête où le relief cesse de la couvrir',()=>{
  const segment=tunnel();
  for(let r=0;r<=50;r++) segment.works[r]=2;
  // Colline au-dessus du portail, vallée vers la limite de la scène.
  const relief=(x)=>x>-60?70:40;
  resolveTunnelProfiles([segment],[],relief,{frame:testFrame});
  const [structure]=roofs([segment]);
  assert.ok(structure.path[0].x>=-60,'la voûte ne traverse pas la vallée');
  assert.equal(structure.path.at(-1).x,28,'elle garde son portail');
  assert.equal(segment.tunnelHidden[0],2);
  assert.equal(segment.tunnelHidden[50],0);
});

test('l’entaille ordinaire de la route s’arrête elle aussi au portail',async()=>{
  const { RoadIndex }=await import('../src/layers/roadGraph.js');
  const segment=tunnel(0,{length:24});
  const index=new RoadIndex([segment],{margin:20});
  const hit=index.query(-10,0,20);
  assert.ok(hit);
  assert.equal(index.deckAt(hit),null,'aucun déblai derrière le seuil');
  assert.equal(index.deckAt(index.query(-14,0,20)),50,'l’accès conserve sa cote');
  const deck=new RoadIndex([segment],{margin:20,includeWorks:true});
  assert.equal(deck.deckAt(deck.query(-10,0,20)),50,'la navigation lit toujours la chaussée enterrée');
});

test('le sol commun couvre l’intervalle entre deux chaussées sans masquer leur ruban',()=>{
  const segments=[tunnel(),tunnel(7,{width:1})];resolveTunnelProfiles(segments,[],ground,{frame:testFrame});
  const layer=render(segments),structure=roofs(segments)[0];
  const positions=layer.meshes.meshes[0].geometry.attributes.position.array;
  let floor=false;
  for(let i=0;i<positions.length;i+=3) {
    if(Math.abs(positions[i+1]-structure.platform[0])<.01) floor=true;
  }
  assert.ok(floor);layer.dispose();
});

test('le changement de layer après le portail n’interrompt pas la rampe de sortie',()=>{
  const segment=tunnel(0,{length:24});
  for(let r=44;r<=56;r++) segment.levels[r]=-1;
  const rail={path:[{x:0,z:-100,distance:0},{x:0,z:100,distance:200}],halfWidth:1.75,platform:Float32Array.of(50,50)};
  resolveTunnelProfiles([segment],[rail],ground,{frame:testFrame});
  for(let r=1;r<segment.path.length;r++) assert.ok(Math.abs(segment.platform[r]-segment.platform[r-1])/4<.121);
  assert.equal(segment.platform[29],50,'le raccord court retrouve le relief à 84 m');
});

test('le déblai ordinaire ne recreuse pas l’appui conservé sous un rail supérieur',async()=>{
  const { TerrainBubble }=await import('../src/terrain/terrainBubble.js');
  const { RoadIndex }=await import('../src/layers/roadGraph.js');
  const road=tunnel(0,{length:24});
  const rail={profile:'rail',path:[{x:-10,z:-40,distance:0},{x:30,z:40,distance:Math.hypot(40,80)}],halfWidth:1.75,
    platform:Float32Array.of(50,50),crossingBase:Float32Array.of(50,50)};
  resolveTunnelProfiles([road],[rail],ground,{frame:testFrame});
  const earth=new TransportEarthworks([road,rail],{bench:6});
  const context={_earthworks:earth,_roadCut:new RoadIndex([road],{margin:11}),verticalScale:1,cutBenchM:6};
  const sample=TerrainBubble.prototype._roadCutWithMask.call(context,12,4,50);
  assert.equal(sample.elevation,50);
});

test('le terrain porte le remblai d’une chaussée en terre, sans recouvrir sa voisine',async()=>{
  const { TerrainBubble }=await import('../src/terrain/terrainBubble.js');
  const { RoadIndex }=await import('../src/layers/roadGraph.js');
  const route=(x,deck,earth)=>{
    const path=Array.from({length:41},(_,r)=>({x,z:-100+r*5,distance:r*5}));
    return {profile:'minor',paved:true,halfWidth:3,path,platform:new Float32Array(41).fill(deck),earthFill:earth?new Uint8Array(41).fill(1):undefined};
  };
  const at=(roads,x)=>TerrainBubble.prototype._roadCutWithMask.call({_roadCut:new RoadIndex(roads,{margin:11}),verticalScale:1,cutBenchM:6},x,0,98).elevation;
  assert.equal(at([route(0,100,true)],0),100,'relevé sous l’axe');
  assert.equal(at([route(0,100,true)],8),100,'fond plat de la maille');
  assert.equal(at([route(0,100,true)],14),98,'terrain naturel au bout du raccord');
  assert.equal(at([route(0,100,false)],0),98,'sans désignation, le sol ne monte pas');
  // Une voie plus basse à dix mètres : son emprise garde sa cote.
  assert.equal(at([route(0,100,true),route(10,98,true)],8),98,'la voisine n’est pas recouverte');
});

test('un tunnel raccorde aussi un accès déjà corrigé par un autre ouvrage',()=>{
  const road=tunnel(0,{length:24,height:55});road.crossingBase=new Float32Array(road.path.length).fill(50);
  const rail={path:[{x:0,z:-100,distance:0},{x:0,z:100,distance:200}],halfWidth:1.75,platform:Float32Array.of(50,50)};
  resolveTunnelProfiles([road],[rail],ground,{frame:testFrame});
  assert.ok(Math.abs(road.platform[54]-road.platform[53])<.15,'aucune marche à la sortie de l’ouvrage');
});

test('tunnelAt rend la chaussée et la voûte sous l’ouvrage, rien à côté', async () => {
  const { tunnelAt } = await import('../src/layers/transportTunnels.js');
  const high=()=>80;
  const road=tunnel(0,{length:120,height:50});
  resolveTunnelProfiles([road],[],high,{frame:testFrame});
  const inside=tunnelAt([road],0,1);
  assert.ok(inside);
  assert.equal(inside.kind,'tunnel');
  assert.ok(Math.abs(inside.floor-road.platform[50])<1e-6);
  assert.ok(inside.roof>inside.floor+4 && inside.roof<high());
  assert.equal(tunnelAt([road],0,20),null,'à côté de la voûte');
  assert.equal(tunnelAt([road],150,0),null,'hors de la plage couverte');
});

test('tunnelAt reste sous la voûte au côté extérieur d’une brisure, et s’arrête aux portails', async () => {
  const { tunnelAt } = await import('../src/layers/transportTunnels.js');
  const vault = { path: [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 50 }], platform: [10, 10, 10], halfWidth: 3, roofHeight: 5, kind: 'tunnel' };
  const road = { tunnelStructures: [vault] };
  assert.ok(tunnelAt([road], 52, -1), 'le point ne se projette sur aucune des deux arêtes');
  assert.equal(tunnelAt([road], -4, 0), null, 'avant le portail d’entrée');
  assert.equal(tunnelAt([road], 50, 54), null, 'après le portail de sortie');
});

test('tunnelAt choisit l’étage par l’altitude du sujet', async () => {
  const { tunnelAt } = await import('../src/layers/transportTunnels.js');
  const level = (floor, z) => ({ path: [{ x: 0, z }, { x: 100, z }], platform: [floor, floor], halfWidth: 3, roofHeight: 5, kind: 'tunnel' });
  const road = { tunnelStructures: [level(10, 0), level(30, 0.5)] };
  assert.equal(tunnelAt([road], 50, 0.4, 31).floor, 30, 'le sujet roule dans la galerie du haut');
  assert.equal(tunnelAt([road], 50, 0.4, 10.5).floor, 10, 'puis dans celle du bas');
  assert.equal(tunnelAt([road], 50, 0.4).floor, 30, 'sans altitude, la plus proche en plan');
});

test('une voûte à nu est couverte d’une butte, sans rien devant ses portails',()=>{
  const segment=tunnel(0,{length:40});
  resolveTunnelProfiles([segment],[],ground,{frame:testFrame});
  const [structure]=roofs([segment]);
  assert.ok(structure.cover,'le relief plat laisse la voûte à nu');
  const earth=new TransportEarthworks([segment],{vaults:[structure]});
  const roof=structure.platform[0]+structure.roofHeight;
  assert.ok(earth.sample(0,0,50).elevation>roof,'le sol passe au-dessus de l’extrados');
  assert.ok(earth.sample(0,8,50).elevation>roof,'sur toute la largeur de l’ouvrage');
  assert.equal(earth.sample(0,60,50).elevation,50,'le talus rejoint le relief');
  const bare=new TransportEarthworks([segment]);
  assert.equal(earth.sample(-30,0,50).elevation,bare.sample(-30,0,50).elevation,'rien devant le portail');
  const buried=tunnel(0,{length:120});
  resolveTunnelProfiles([buried],[],()=>80,{frame:testFrame});
  const cover=roofs([buried])[0].cover;
  assert.ok(cover[0]===cover[0],'le seuil borne le déblai des accès');
  assert.ok(Number.isNaN(cover[15]),'sous la colline, rien à couvrir');
  const hill=new TransportEarthworks([buried],{vaults:roofs([buried])});
  assert.equal(hill.floorAt(-50,0,80),80,'derrière la tête, le relief naturel');
  assert.equal(hill.floorAt(0,0,80),-Infinity,'au cœur de la colline, aucun plancher');
  assert.equal(hill.floorAt(-70,0,80),-Infinity,'devant la tête, aucun plancher');
});

test('une galerie passe sous la chaussée qui la franchit, et son accès ne plonge pas sous le portail',()=>{
  // Portail est à x = 4 ; la route franchit la galerie 24 m derrière lui, à 54 m.
  const segment=tunnel(0,{length:0});
  segment.works.fill(2,0,52);segment.levels.fill(-1,0,52);
  for(let r=52;r<segment.path.length;r++) segment.platform[r]=50-(segment.path[r].x-4)*.05;
  const before=segment.platform.slice();
  const upper={path:[{x:-20,z:-60,distance:0},{x:-20,z:60,distance:120}],halfWidth:2.5,paved:true,
    platform:Float32Array.of(54,54),works:new Uint8Array(2),levels:new Int8Array(2)};
  resolveTunnelProfiles([segment,upper],[],x=>x<4?58:50,{frame:testFrame});
  const [structure]=roofs([segment]);
  const under=structure.path.findIndex(p=>Math.abs(p.x+20)<1e-6);
  const crown=structure.platform[under]+structure.roofHeight;
  assert.ok(crown<54-.5,`voûte ${crown}`);
  const portal=segment.platform[51];
  for(let r=52;r<segment.path.length;r++)
    assert.ok(segment.platform[r]>=Math.min(portal,before[r])-1e-3,`ligne ${r} : ${segment.platform[r]} sous le portail ${portal}`);
});

test('le plancher d’un portail ne retient que le déblai qui descendrait dans la butte',()=>{
  const buried=tunnel(0,{length:120});
  resolveTunnelProfiles([buried],[],()=>80,{frame:testFrame});
  const hill=new TransportEarthworks([buried],{vaults:roofs([buried])});
  const top=hill.vaultTopAt(-50,0);
  assert.ok(top>50 && top<80);
  assert.equal(hill.floorAt(-50,0,80,75),75,'une chaussée au-dessus de la voûte creuse jusqu’à sa cote');
  assert.equal(hill.floorAt(-50,0,80,top-3),top,'l’accès s’arrête sur la butte');
  assert.equal(hill.floorAt(-50,25,80),-Infinity,'hors du plateau de la voûte, aucun plancher');
});

test('le bâti au-dessus d’un tunnel s’arrête à ses murs et à ses cours', () => {
  const lngLat=([x,z])=>[tileXToLng(testFrame.origin.x+x/testFrame.scale,testFrame.zoom),tileYToLat(testFrame.origin.y+z/testFrame.scale,testFrame.zoom)];
  const square=r=>[[-r,-r],[r,-r],[r,r],[-r,r],[-r,-r]].map(lngLat);
  const buildings=new TunnelBuildings(testFrame);
  buildings.add([square(20),square(5)]);
  assert.equal(buildings.covers(12,0),true);
  assert.equal(buildings.covers(0,0),false,'la cour est à ciel ouvert');
  assert.equal(buildings.covers(21,0),false);
});
