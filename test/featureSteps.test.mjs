import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTileSource } from '../src/core/vectorTileSource.js';
import { tileKey, createLocalFrame } from '../src/core/tileMath.js';
import { collectRoadSegmentsSteps } from '../src/layers/roadNetwork.js';
import { finishGeneration } from '../src/core/generationSteps.js';

test('une tuile dense se visite par lots, dans le même ordre et avec le même filtre', () => {
  const source=Object.create(VectorTileSource.prototype);source.zoom=0;
  const features=Array.from({length:300},(_,i)=>({properties:{i},toGeoJSON:()=>({geometry:{type:'Point',coordinates:[i,0]},properties:{i}})}));
  source.tiles=new Map([[tileKey(0,0,0),{x:0,y:0,z:0,tile:{layers:{poi:{length:features.length,feature:i=>features[i]}}}}]]);
  const expected=[],actual=[],keep=p=>p.i%2===0;
  source.forEachFeature('poi',[{x:0,y:0}],(g,p,b)=>expected.push([g,p,b]),keep);
  const steps=source.forEachFeatureSteps('poi',[{x:0,y:0}],(g,p,b)=>actual.push([g,p,b]),keep);
  // Une pause au 64e écarté, une autre au 64e sommet rendu : ni l'un ni l'autre ne s'étend sans céder.
  assert.equal(steps.next().done,false);assert.equal(actual.length,64);
  assert.equal(steps.next().done,false);assert.equal(actual.length,64);
  assert.equal(steps.next().done,false);assert.equal(actual.length,128);
  finishGeneration(steps);assert.deepEqual(actual,expected);
});
test('la collecte urbaine exécute aussi les étapes d’absorption', () => {
  const frame=createLocalFrame(0,45,15);
  const source={forEachFeature(){}};
  const result=finishGeneration(collectRoadSegmentsSteps(source,[],{x:0,z:0},frame,()=>0,900,undefined,{urban:{any:true,covers:()=>true}}));
  assert.deepEqual(result.segments,[]);
});
test('pendant une passe, une entité n’est décodée qu’une fois, quel que soit le filtre de chaque lecteur', () => {
  const source=Object.create(VectorTileSource.prototype);source.zoom=0;
  let decoded=0;
  const features=Array.from({length:10},(_,i)=>({properties:{i},toGeoJSON:()=>{decoded++;return {geometry:{type:'Point',coordinates:[i,0]},properties:{i}};}}));
  source.tiles=new Map([[tileKey(0,0,0),{x:0,y:0,z:0,tile:{layers:{poi:{length:features.length,feature:i=>features[i]}}}}]]);
  const visit=(keep)=>{const seen=[];source.forEachFeature('poi',[{x:0,y:0}],(g)=>seen.push(g.coordinates[0]),keep);return seen;};
  const alone=visit(p=>p.i%2===0);decoded=0;
  source.beginPass();
  assert.deepEqual(visit(p=>p.i%2===0),alone);
  assert.deepEqual(visit(p=>p.i<3),[0,1,2]);
  assert.deepEqual(visit(),[0,1,2,3,4,5,6,7,8,9]);
  assert.equal(decoded,10);
  source.endPass();
  visit();
  assert.equal(decoded,20);
});
