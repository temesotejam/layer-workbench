// Offline validation of the exact shelf used by raw Classic/Arachne WASM CI.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeOverhangShelfStl} from './overhang-shelf-fixture.mjs';

const stl=makeOverhangShelfStl();
assert.equal(stl.length,84+24*50);
assert.equal(createHash('sha256').update(stl).digest('hex'),
  'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
  'must match the historical raw WASM fixture, not a new geometry');
const view=new DataView(stl.buffer,stl.byteOffset,stl.byteLength);
assert.equal(view.getUint32(80,true),24);
const edges=new Map(), vertices=new Map();
let volume6=0;
for(let i=0;i<24;i++){
  const points=Array.from({length:3},(_,j)=>Array.from({length:3},(_,k)=>
    view.getFloat32(84+i*50+12+j*12+k*4,true)));
  const keys=points.map(p=>p.join(','));
  assert.equal(new Set(keys).size,3);
  points.forEach((p,j)=>vertices.set(keys[j],p));
  for(let j=0;j<3;j++){
    const a=keys[j], b=keys[(j+1)%3], key=[a,b].sort().join('|');
    const e=edges.get(key)??{count:0,orientation:0};
    e.count++; e.orientation+=a<b?1:-1;edges.set(key,e);
  }
  const [a,b,c]=points;
  volume6+=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);
}
assert.equal(vertices.size,14);
assert.equal(edges.size,36);
for(const e of edges.values())assert.deepEqual(e,{count:2,orientation:0});
for(const [axis,expected] of [[0,[0,10,24]],[1,[0,18]],[2,[0,8,12]]]){
  assert.deepEqual([...new Set([...vertices.values()].map(v=>v[axis]))].sort((a,b)=>a-b),expected);
}
assert.equal(volume6,3168*6,'outward oriented volume');
console.log('PASS: historical shelf STL SHA-256, 24 triangles, closed oriented edges, 3168 mm^3');
