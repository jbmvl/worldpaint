/* Gabarit ouvert et chaussée continue, y compris sur un ouvrage long. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { levelWorkSpans, WORK_BRIDGE, WORK_NONE, WORK_TUNNEL } from '../src/layers/roadWorks.js';
import { appendProfile, createProfileBuffer } from '../src/layers/ribbonGeometry.js';
import { vaultProfile } from '../src/layers/bridgeLayer.js';
import { appendTunnelSeams } from '../src/layers/tunnelSeams.js';
test('un tunnel de deux kilomètres suit ses entrées plutôt que la montagne', () => {
 const path=Array.from({length:21},(_,i)=>({x:i*100,z:0,distance:i*100}));
 const heights=new Float32Array(21).fill(500);heights[0]=100;heights[20]=120;
 const works=Array(21).fill(WORK_TUNNEL);works[0]=works[20]=WORK_NONE;
 levelWorkSpans(path,heights,works);
 assert.equal(heights[10],110);
});
test('un pont qui entre dans un tunnel ne descend pas vers le fond lu au portail', () => {
 // Rive à 850, pont de 40 m, portail lu au fond du ravin (835), sortie à 870.
 const path=Array.from({length:21},(_,i)=>({x:i*10,z:0,distance:i*10}));
 const heights=new Float32Array(21).fill(850);
 const works=Array(21).fill(WORK_NONE);
 for(let r=1;r<=4;r++) works[r]=WORK_BRIDGE;
 for(let r=5;r<=19;r++){works[r]=WORK_TUNNEL;heights[r]=835;}
 heights[20]=870;
 levelWorkSpans(path,heights,works);
 for(let r=1;r<20;r++) assert.ok(heights[r]>=heights[r-1],`ligne ${r} : ${heights[r]} < ${heights[r-1]}`);
 assert.equal(heights[10],860);
});
test('la voûte ne possède aucune face bouchant une entrée', () => {
 const buffer=createProfileBuffer();
 const profile=vaultProfile(3,{arch:[.1,.1,.1]});
 appendProfile(buffer,{path:[{x:0,z:0},{x:0,z:20}],profile,baseHeights:[0,0],closed:false,smoothRadius:0});
 for(let i=0;i<buffer.indices.length;i+=3) {
   const z=buffer.indices.slice(i,i+3).map(n=>buffer.positions[n*3+2]);
   assert.notEqual(Math.min(...z),Math.max(...z),'aucun bouchon transversal');
 }
});

test('les lanternes portent un halo sans aucune vraie lumière et se libèrent', async () => {
  const THREE=await import('three');
  const {TunnelLighting}=await import('../src/layers/tunnelLighting.js');
  const {defaultTheme}=await import('../src/themes/default.js');
  const scene=new THREE.Scene();
  const lighting=new TunnelLighting(THREE,scene,defaultTheme.tunnelLights);
  lighting.rebuild([{x:0,y:4,z:0},{x:0,y:4,z:18},{x:0,y:4,z:36}]);
  // Une lumière allumée à l'approche changerait le nombre de lumières : tout le décor se recompilerait.
  let lights=0;
  scene.traverse(o=>{ if(o.isLight) lights++; });
  assert.equal(lights,0);
  assert.equal(lighting.glow.count,3);
  const m=new THREE.Matrix4();lighting.glow.getMatrixAt(1,m);
  const at=new THREE.Vector3(),q=new THREE.Quaternion(),size=new THREE.Vector3();m.decompose(at,q,size);
  assert.deepEqual([at.x,at.y,at.z],[0,4,18]);
  assert.ok(Math.abs(size.x-defaultTheme.tunnelLights.haloM)<1e-5);
  lighting.rebuild([{x:0,y:4,z:0}]);
  assert.equal(scene.children.length,2);
  lighting.dispose();
  assert.equal(scene.children.length,0);
});

test('le front ferme les côtés au-dessus de l’arc tout en gardant la chaussée ouverte', async () => {
  const THREE=await import('three');
  const {BridgeLayer}=await import('../src/layers/bridgeLayer.js');
  const {toColoredGeometry}=await import('../src/layers/ribbonGeometry.js');
  const buffer=createProfileBuffer();
  const layer=Object.create(BridgeLayer.prototype);
  layer._buildPortalFace(buffer,[{x:0,z:0},{x:0,z:20}],[0,0],3,
    {portal:{face:[.4,.4,.4],arch:[.1,.1,.1],crown:1.4,jamb:2}},0,()=>8);
  const geometry=toColoredGeometry(THREE,buffer);
  const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.updateMatrixWorld();
  const hit=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,-5),new THREE.Vector3(0,0,1)).intersectObject(mesh).length;
  assert.ok(hit(2.8,4.1)>0);
  assert.ok(hit(-2.8,4.1)>0);
  assert.equal(hit(0,1.5),0);
  geometry.dispose();material.dispose();
});

// Un tunnel plat de z = -100 à 100, seuils à z = ±20 ; le sol devant l'entrée
// ouest suit `ground`, et la maille affichée passe `meshBelow` sous lui.
async function renderAccess(ground, meshBelow = 0) {
  const THREE=await import('three');
  const {BridgeLayer}=await import('../src/layers/bridgeLayer.js');
  const {testFrame}=await import('./testFrame.mjs');
  const height=(x)=>x<-20?ground(-20-x):0;
  const layer=new BridgeLayer({THREE,scene:new THREE.Scene(),bubble:{frame:testFrame,verticalScale:1,
    surfaceElevationAtLocal:height,renderedSupportAtLocal:(x)=>({y:height(x)-meshBelow})}});
  const path=Array.from({length:41},(_,i)=>({x:(i-20)*5,z:0,distance:i*5}));
  layer.rebuild([{profile:'path',halfWidth:.7,path,platform:new Float32Array(41),
    works:Uint8Array.from(path,p=>Math.abs(p.x)<=20?WORK_TUNNEL:WORK_NONE)}],{x:0,z:0});
  return {layer,mouth:layer.tunnelMouths[0],height};
}
// Le radier, relevé devant le seuil ouest : sa teinte et sa place dans le gabarit.
function floorBefore(layer) {
  const positions=layer.meshes.meshes[0].geometry.attributes.position.array,out=[];
  for(let i=0;i<positions.length;i+=3)
    if(positions[i]<-20.5 && Math.abs(Math.abs(positions[i+2])-1.4)<1e-3 && positions[i+1]<0.3) out.push({x:positions[i],y:positions[i+1]});
  return out;
}

test('devant un accès qui monte, le masque monte avec lui au lieu de découper son sol', async () => {
  const {layer,mouth}=await renderAccess(d=>0.08*d);
  assert.ok(Math.abs(mouth.rise-0.08)<0.005,`montée relevée (${mouth.rise})`);
  for(let d=1;d<=mouth.apron;d++) assert.ok(0.08*d<=mouth.y+mouth.rise*d+0.02,`sol gardé à ${d} m`);
  layer.dispose();
});

test('devant un accès plat, le masque garde la cote du seuil', async () => {
  const {layer,mouth}=await renderAccess(()=>0);
  assert.ok(Math.abs(mouth.rise)<0.03,`aucune montée (${mouth.rise})`);
  layer.dispose();
});

test('le radier passe sous un creux du sol et sous la maille, sur toute la longueur ouverte', async () => {
  const dip=d=>d>2&&d<8?-1:0;
  const {layer,mouth,height}=await renderAccess(dip,0.4);
  const floor=floorBefore(layer);
  assert.ok(floor.length>=2*Math.floor(mouth.apron),`radier relevé de près (${floor.length})`);
  for(const p of floor) assert.ok(p.y<=height(p.x)-0.4+1e-3,`radier sous la maille à x=${p.x} (${p.y})`);
  layer.dispose();
});

test('les coutures ne ferment que le sol réellement découpé', () => {
  // Une maille plate de 40 m de côté, à la cote `h`, sous un seuil à zéro.
  const flat = h => ({ size: 40, segments: 1, geometry: {
    attributes: { position: { array: [-20,h,-20, 20,h,-20, -20,h,20, 20,h,20] } },
    index: { array: [0,2,1, 1,2,3] },
  } });
  const mouth = { x: 0, z: 0, y: 0, dx: 1, dz: 0, slope: 0, apron: 8, rise: 0.1 };
  const profile = [{ across: -3, up: 0, color: [0,0,0] }, { across: 0, up: 4, color: [0,0,0] }, { across: 3, up: 0, color: [0,0,0] }];
  const seams = h => {
    const buffer = createProfileBuffer();
    appendTunnelSeams(buffer, mouth, profile, [flat(h)], 1);
    return buffer.positions.filter((_, i) => i % 3 === 0);
  };
  // Sol à 0,4 m : le plancher le dépasse à plus de 4 m du seuil.
  const along = seams(0.4);
  assert.ok(along.length > 0);
  assert.ok(Math.min(...along) > -3.9);
  assert.equal(seams(-0.5).length, 0);
});

test('seule une tuile qu’une bouche atteint porte la matière qui découpe le sol', async () => {
  const THREE = await import('three');
  const { TerrainBubble } = await import('../src/terrain/terrainBubble.js');
  const bubble=Object.create(TerrainBubble.prototype);
  const plain={},pierced={},published=[];
  bubble.materials={material:plain,piercedMaterial:pierced,setTunnelMouths:m=>published.push(m)};
  const tile=x=>({mesh:{geometry:new THREE.BoxGeometry(100,40,100).translate(x,0,0),material:plain}});
  const near=tile(0),far=tile(300);
  bubble.group=new THREE.Group();bubble._piercedWarm=new THREE.Object3D();
  bubble.tiles=new Map([['near',near],['far',far],['pending',{mesh:null}]]);
  const mouth={x:70,z:0,y:0,radius:4,dx:1,dz:0,apron:6};
  bubble.setTunnelMouths([]);
  assert.equal(bubble.group.children.length,0,'sans tunnel, aucune matière de plus à compiler');
  bubble.setTunnelMouths([mouth]);
  assert.deepEqual(bubble.group.children,[bubble._piercedWarm]);
  assert.equal(near.mesh.material,pierced,'la bouche posée juste au-delà du bord découpe encore la tuile');
  assert.equal(far.mesh.material,plain);
  assert.deepEqual(published,[[],[mouth]]);
  bubble.setTunnelMouths([]);
  assert.equal(near.mesh.material,plain,'la découpe part avec la bouche');
});
