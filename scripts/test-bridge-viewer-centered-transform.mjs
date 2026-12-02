import assert from 'node:assert/strict';
import {bridgeViewerCenteredTransform,auditViewerCenteredCandidates,resolveViewerCandidateInstanceIds,createPrivateViewerEditRelay,openPrivateViewerEditSession,requirePrismRegions,requirePentagonRegions,createSourcePrismRegionWitness} from './bridge-viewer-centered-transform.mjs';
function runBridgeTests(bridge,assert){
  // Local box center (2,-3,4), viewport offset (-128,-128,0).
  // Deliberately nonuniform and asymmetric; expected matrices computed by hand.
  const b={min:[-1,-7,1],max:[5,1,7]};
  const n=[2,0,0,104,0,3,0,71,0,0,4,21,0,0,0,1];
  const v=[2,0,0,0,0,3,0,0,0,0,4,0,-28,-48,5,1];
  const offset=[128,128,0];
  const inputs=JSON.stringify([n,v,b,offset]);
  const rot=[0,2,0,0,-3,0,0,0,0,0,4,0,-28,-48,5,1];
  assert.deepEqual(bridge(n,v,v,b,offset),n);
  assert.deepEqual(bridge(n,v,rot,b,offset),[0,-3,0,109,2,0,0,84,0,0,4,21,0,0,0,1]);
  const shift=v.slice();shift[12]+=7;shift[13]-=9;shift[14]+=2;
  assert.deepEqual(bridge(n,v,shift,b,offset),[2,0,0,111,0,3,0,62,0,0,4,23,0,0,0,1]);
  const scale=v.slice();scale[0]=1;scale[5]=6;scale[10]=2;
  assert.deepEqual(bridge(n,v,scale,b,offset),[1,0,0,102,0,6,0,62,0,0,2,13,0,0,0,1]);
  const badLinear=n.slice();badLinear[0]=3;
  const wrongNative=n.slice();wrongNative[3]+=1;
  const singular=v.slice();singular[0]=0;
  const shear=v.slice();shear[4]=1;
  const reflection=v.slice();reflection[0]=-2;
  const nan=v.slice();nan[0]=NaN;
  const hole=v.slice();delete hole[0];
  const perspective=v.slice();perspective[3]=0.1;
  const overflow=v.slice();overflow[12]=100000;
  const reversed={min:[5,-7,1],max:[-1,1,7]};
  for(const args of [[badLinear,v,rot,b,offset],[wrongNative,v,rot,b,offset],
    [n,v,rot,b,[0,0,0]],[n,v,singular,b,offset],[n,v,shear,b,offset],
    [n,v,reflection,b,offset],[n,v,nan,b,offset],[n,v,hole,b,offset],
    [n,v,perspective,b,offset],[n,v,overflow,b,offset],[n,v,rot,reversed,offset],
    [n,v,rot,null,offset],[n,v,rot,b,null]]){
    assert.throws(()=>bridge(...args));
  }
  assert.equal(JSON.stringify([n,v,b,offset]),inputs);
}
runBridgeTests(bridgeViewerCenteredTransform,assert);
console.log('PASS: viewer centered transform bridge (identity, origin rotation, translation, local scale, invalid/mismatched input, immutability)');

const v=x=>({matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x-128,-128,0,1],
  bounds:{min:[0,0,0],max:[20,20,20]}});
const n=x=>({id:'private-'+x,transform:{matrix:[1,0,0,x+10,0,1,0,10,0,0,1,10,0,0,0,1]}});
const builds=[v(90),v(150)], instances=[n(150),n(90)], offset=[128,128,0];
const audit=(a=instances,b=builds,c=offset)=>auditViewerCenteredCandidates(a,b,c);
const snapshot=JSON.stringify([instances,builds,offset]);
assert.deepEqual(audit(),{status:'unique-candidates',matched:2});
assert.deepEqual(audit(instances.slice().reverse()),audit());
assert.deepEqual(audit(instances,builds.slice().reverse()),audit());
assert.deepEqual(audit(instances,builds,[0,0,0]),{status:'no-match',matched:0});
assert.deepEqual(audit([n(90),n(90)],[v(90),v(90)]),{status:'ambiguous',matched:0});
assert.deepEqual(audit(instances,[v(90),v(90)]),{status:'ambiguous',matched:0});
assert.deepEqual(audit(instances,[v(90),{...v(150),bounds:null}]),{status:'no-match',matched:0});
assert.deepEqual(audit(instances,[v(90)]),{status:'unavailable',matched:0});
assert.deepEqual(audit(instances,builds,null),{status:'unavailable',matched:0});
assert.equal(JSON.stringify([instances,builds,offset]),snapshot);
assert.equal(JSON.stringify(audit()).includes('private'),false);
console.log('PASS: fixed-frame centered candidates: reorder, repeated linear maps, ambiguity, wrong offset, invalid bounds, privacy');

const sessionManifest={
  schemaVersion:'0.7.0',plates:[{id:'plate'}],
  meshes:[{id:'mesh'}],objects:[{id:'object',meshId:'mesh'}],
  instances:instances.map(i=>({...i,plateId:'plate',objectId:'object'}))
};
const resolve=(m=sessionManifest,b=builds,o=offset)=>resolveViewerCandidateInstanceIds(m,b,o);
const sessionSnapshot=JSON.stringify(sessionManifest);
assert.deepEqual(resolve(),['private-90','private-150']);
assert.equal(Object.isFrozen(resolve()),true);
assert.deepEqual(resolve({...sessionManifest,instances:sessionManifest.instances.slice().reverse()}),resolve());
assert.deepEqual(resolve(sessionManifest,builds.slice().reverse()),resolve().slice().reverse());
assert.equal(resolve(sessionManifest,builds,[0,0,0]),null);
assert.equal(resolve(sessionManifest,[v(90),v(90)]),null);
for(const malformed of [
  {...sessionManifest,schemaVersion:'0.6.0'},
  {...sessionManifest,plates:[{id:'plate'},{id:'extra'}]},
  {...sessionManifest,instances:sessionManifest.instances.map(i=>({...i,id:'duplicate'}))},
  {...sessionManifest,instances:sessionManifest.instances.map(i=>({...i,objectId:'missing'}))},
  {...sessionManifest,instances:sessionManifest.instances.map(i=>({...i,id:null}))},
  {...sessionManifest,objects:[{id:'object',meshId:'missing'}]},
  {...sessionManifest,instances:[sessionManifest.instances[0],{...sessionManifest.instances[1],transform:null}]},
]) assert.equal(resolve(malformed),null);
assert.equal(JSON.stringify(sessionManifest),sessionSnapshot);
assert.equal(JSON.stringify(audit()).includes('private'),false);
console.log('PASS: same-session candidate IDs: reordered repeated linear maps, invalid links, duplicate IDs, ambiguity, immutability and aggregate privacy');

const clone=x=>JSON.parse(JSON.stringify(x));
const keyed=builds.map((b,i)=>({...b,key:i+1}));
const next=(dx=0,dy=0)=>keyed.map((b,i)=>{
  const matrix=b.matrix.slice();matrix[12]+=i===0?dx:dy;
  return {key:b.key,matrix};
});
async function makeRelay() {
  let live=clone(sessionManifest),writes=0,mode='normal';
  const session={getManifest:async()=>clone(live)};
  const relay=await createPrivateViewerEditRelay({session,builds:keyed,frameOffset:offset,
    writeTransform:async(id,matrix)=>{
      writes++;
      live.instances.find(i=>i.id===id).transform.matrix=matrix;
      if(mode==='corrupt')live.instances.find(i=>i.id!==id).transform.matrix[3]+=1;
      if(mode==='throw')throw new Error('partial write');
    }});
  return {relay,get live(){return live},get writes(){return writes},setMode:m=>mode=m};
}
const good=await makeRelay();
assert.deepEqual(await good.relay.sync(next()),{changed:false});
assert.equal(good.writes,0);
assert.deepEqual(await good.relay.sync(next(7)),{changed:true});
assert.equal(good.live.instances.find(i=>i.id==='private-90').transform.matrix[3],107);
assert.equal(good.live.instances.find(i=>i.id==='private-150').transform.matrix[3],160);
assert.deepEqual(await good.relay.sync(next()),{changed:true});
assert.deepEqual(good.live,sessionManifest);
for(const invalid of [next(1,1),next().reverse(),next().slice(1),
  next().map((b,i)=>i===0?{...b,matrix:b.matrix.map((v,k)=>k===0?0:v)}:b)]){
  const test=await makeRelay();
  await assert.rejects(test.relay.sync(invalid));
  assert.equal(test.writes,0);
  await assert.rejects(test.relay.sync(next(1)),/invalid or busy/);
}
const dirtySlice=await makeRelay();
await assert.rejects(dirtySlice.relay.sync(next(1),{requireUnchanged:true}),
  /previously verified snapshot/);
assert.equal(dirtySlice.writes,0);
await assert.rejects(dirtySlice.relay.sync(next()),/invalid or busy/);
const cleanSlice=await makeRelay();
assert.deepEqual(await cleanSlice.relay.sync(next(),{requireUnchanged:true}),{changed:false});
assert.equal(cleanSlice.writes,0);
const stale=await makeRelay();
stale.live.instances[0].transform.matrix[3]+=2;
await assert.rejects(stale.relay.sync(next()),/Stale native manifest/);
assert.equal(stale.writes,0);
for(const mode of ['corrupt','throw']){
  const test=await makeRelay();test.setMode(mode);
  await assert.rejects(test.relay.sync(next(1)));
  await assert.rejects(test.relay.sync(next()),/invalid or busy/);
  assert.equal(test.writes,1);
}
const concurrent=await makeRelay();
const pending=concurrent.relay.sync(next(1));
await assert.rejects(concurrent.relay.sync(next(2)),/invalid or busy/);
await pending;
assert.equal(concurrent.writes,1);
assert.equal(JSON.stringify(sessionManifest),sessionSnapshot);
console.log('PASS: guarded private relay: no-op, identity-bound edit and restore, stale state, topology, multi-edit, bad transform, partial write, readback and concurrency');


// Node has no isolated localhost opt-in: even a fake engine must not be
// consulted or allocated in this environment.
let called=false;
await assert.rejects(openPrivateViewerEditSession({engine:{createSession(){called=true;}},
  archive:new Uint8Array(4),builds:keyed,facetGroups:[]}),/isolated localhost opt-in/);
assert.equal(called,false);
console.log('PASS: owned private 3MF edit cannot start outside isolated localhost opt-in');

 // Exact prism pose admission has its own independent negative controls.
 const prismAt=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
 const prismFixed={matrix:prismAt(90,90)};
 const prismBase={matrix:prismAt(150,90)};
 const prismMoved={matrix:prismAt(175,90)};
 const prismOblique={matrix:[3*Math.sqrt(3)/4,0.75,0,0,-0.625,5*Math.sqrt(3)/8,0,0,0,0,0.8,0,67,2,0,1]};
 const regions=requirePrismRegions([prismOblique,prismFixed],true);
 assert.equal(regions.length,2);
 assert.deepEqual(regions[0].z,[0,8]);
 assert.deepEqual(regions[1].x,[90,110]);
 assert.deepEqual(requirePrismRegions([prismBase,prismFixed],false)[0].x,[152,162]);
 assert.deepEqual(requirePrismRegions([prismMoved,prismFixed],true)[0].x,[177,187]);
 assert.throws(()=>requirePrismRegions([prismOblique,prismFixed],false));
 for(const [index,value] of [[0,1],[3,0.1],[4,0],[10,0.9],[12,68],[13,3],[14,1],[15,0],[0,NaN]]){
   const invalid=prismOblique.matrix.slice();invalid[index]=value;
   assert.throws(()=>requirePrismRegions([{matrix:invalid},prismFixed],true));
 }
 const missing=prismOblique.matrix.slice();delete missing[0];
 assert.throws(()=>requirePrismRegions([{matrix:missing},prismFixed],true));
 assert.throws(()=>requirePrismRegions([prismFixed,prismOblique],true));
 assert.throws(()=>requirePrismRegions([prismOblique,{matrix:prismAt(91,90)}],true));
 // Independently computed bounds of the nonzero-origin source triangle.
 for(const [x,y] of [[190,115],[135,30],[215,215]]){
   const translated={matrix:prismAt(x,y)};
   const [region,fixed]=requirePrismRegions([translated,prismFixed],true);
   assert.deepEqual(region.x,[x+2,x+12]);
   assert.deepEqual(region.y,[y+1,y+7]);
   assert.deepEqual(region.z,[0,10]);
   assert.deepEqual(fixed.x,[90,110]);
   assert.throws(()=>requirePrismRegions([translated,prismFixed],false));
 }
 for(const [x,y] of [[134,90],[216,90],[150,29],[150,216],[190.1,115],[190,115.1]]){
   assert.throws(()=>requirePrismRegions([{matrix:prismAt(x,y)},prismFixed],true));
 }
 const raised=prismAt(190,115);raised[14]=0.2;
 assert.throws(()=>requirePrismRegions([{matrix:raised},prismFixed],true));
 // Independent diagonal scale bounds for the nonzero-origin triangle.
 const prismScaled=(x,y,sx,sy,sz)=>[sx,0,0,0,0,sy,0,0,0,0,sz,0,x-128,y-128,0,1];
 for(const [x,y,sx,sy,sz] of [[190,115,1.25,0.75,1.25],[135,30,0.75,0.75,0.75],[215,215,1.5,1.5,1.5]]){
   const scaled={matrix:prismScaled(x,y,sx,sy,sz)};
   const [target,fixed]=requirePrismRegions([scaled,prismFixed],true);
   assert.deepEqual(target.x,[x+2*sx,x+12*sx]);
   assert.deepEqual(target.y,[y+sy,y+7*sy]);
   assert.deepEqual(target.z,[0,10*sz]);
   assert.deepEqual(fixed.x,[90,110]);
   assert.throws(()=>requirePrismRegions([scaled,prismFixed],false));
 }
 for(const [i,v] of [[0,0.5],[5,1.75],[10,0],[0,-1],[5,1.1],[4,0.1],[2,0.1],[14,0.2],[12,87.1]]){
   const invalid=prismScaled(190,115,1.25,0.75,1.25);invalid[i]=v;
   assert.throws(()=>requirePrismRegions([{matrix:invalid},prismFixed],true));
 }
 // Independent 90-degree transform: (u,v) -> (-sy*v,sx*u).
 const quarter={matrix:[0,1.25,0,0,-0.75,0,0,0,0,0,1.25,0,62,-13,0,1]};
 const [quarterRegion,quarterFixed]=requirePrismRegions([quarter,prismFixed],true);
 assert.deepEqual(quarterRegion.x,[184.75,189.25]);
 assert.deepEqual(quarterRegion.y,[117.5,130]);
 assert.deepEqual(quarterRegion.z,[0,12.5]);
 assert.deepEqual(quarterFixed.x,[90,110]);
 assert.throws(()=>requirePrismRegions([quarter,prismFixed],false));
 // All eleven nonzero steps at a central anchor. Check against independent
 // point transformation, and reject angles/scale/shear outside the family.
 for(let k=1;k<=11;k++){
   const a=k*Math.PI/6,c=Math.cos(a),s=Math.sin(a);
   const m=[c*1.5,s*1.5,0,0,-s*0.75,c*0.75,0,0,0,0,1,0,62,-13,0,1];
   const [region]=requirePrismRegions([{matrix:m},prismFixed],true);
   const points=[[2,1],[12,1],[2,7]].map(([u,v])=>[190+1.5*u*c-0.75*v*s,115+1.5*u*s+0.75*v*c]);
   for(let axis=0;axis<2;axis++){
     const expected=[Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))];
     const got=axis===0?region.x:region.y;
     assert.ok(got.every((v,i)=>Math.abs(v-expected[i])<1e-8));
   }
 }
 const nearSibling=[-1.5,0,0,0,0,-1.5,0,0,0,0,1,0,135-128,90-128,0,1];
 const nearEdge=[0,-1.5,0,0,1.5,0,0,0,0,0,1,0,190-128,30-128,0,1];
 for(const invalid of [nearSibling,nearEdge])
   assert.throws(()=>requirePrismRegions([{matrix:invalid},prismFixed],true));
 for(const [i,v] of [[0,0.1],[1,1.1],[4,0.75],[10,0.8],[12,62.1],[14,0.2]]){
   const invalid=quarter.matrix.slice();invalid[i]=v;
   assert.throws(()=>requirePrismRegions([{matrix:invalid},prismFixed],true));
 }
 const a=Math.PI/12;
 assert.throws(()=>requirePrismRegions([{matrix:[Math.cos(a),Math.sin(a),0,0,-Math.sin(a),Math.cos(a),0,0,0,0,1,0,62,-13,0,1]},prismFixed],true));
 console.log('PASS: exact prism pose admission, bounded XY/XYZ scales and Z rotation, bed/sibling margins and malformed/off-pose rejection');

// Source-derived geometry: independent topology and nonzero source anchor.
const {deriveSourcePrism}=await import('./synthetic-3mf-pose.mjs');
function mesh(poly,z0,z1,anchor){
  const n=poly.length, p=(i,h)=>[poly[i][0]+anchor[0],poly[i][1]+anchor[1],h+anchor[2]];
  let faces=[];
  for(let i=1;i<n-1;i++){faces.push([p(0,z0),p(i+1,z0),p(i,z0)],[p(0,z1),p(i,z1),p(i+1,z1)]);}
  for(let i=0;i<n;i++){let j=(i+1)%n;faces.push([p(i,z0),p(j,z0),p(j,z1)],[p(i,z0),p(j,z1),p(i,z1)]);}
  return faces;
}
{
 const anchor=[170,55,3];
 for(const polygon of [[[2,1],[12,1],[2,7]],[[-3,-2],[5,-2],[5,4],[-3,4]],[[0,0],[4,0],[6,3],[3,6],[-1,3]]]){
   const faces=mesh(polygon,2,9,anchor),before=JSON.stringify(faces);
   const d=deriveSourcePrism(faces,anchor);
   assert.deepEqual(d.zRange,[2,9]);
   assert.equal(d.polygon.length,polygon.length);
   for(const p of polygon)assert.ok(d.polygon.some(q=>JSON.stringify(q)===JSON.stringify(p)));
   assert.deepEqual(deriveSourcePrism(faces.slice().reverse().map(f=>f.slice().reverse()),anchor),d);
   assert.equal(JSON.stringify(faces),before);
   for(const bad of [faces.slice(1),[...faces.slice(0,-1),faces[0]],
      faces.map((f,i)=>i===0?f.slice().reverse():f),
      faces.map((f,i)=>i===0?f.map((p,j)=>j===0?[p[0]+.1,p[1],p[2]]:p):f)])
     assert.throws(()=>deriveSourcePrism(bad,anchor));
 }
 console.log('PASS: source-derived convex prism rings, arbitrary dimensions and anchor, consistent winding, missing/duplicate/distorted face rejection');
}

// Alternate exact fixture: no blanket promotion to triangle pose family.
{
 const base={matrix:prismAt(150,90)}, moved={matrix:prismAt(175,105)};
 const fixed=prismFixed, affine=prismOblique;
 const original=requirePentagonRegions([base,fixed],false);
 assert.deepEqual(original[0].x,[151,165]);
 assert.deepEqual(original[0].y,[92,102]);
 assert.deepEqual(original[0].z,[0,12]);
 const translated=requirePentagonRegions([moved,fixed],true);
 assert.deepEqual(translated[0].x,[176,190]);
 assert.deepEqual(translated[0].y,[107,117]);
 const transformed=requirePentagonRegions([affine,fixed],true);
 assert.ok(Math.abs(transformed[0].z[1]-9.6)<1e-8);
 assert.deepEqual(transformed[1],original[1]);
 for(const target of [moved,affine])assert.throws(()=>requirePentagonRegions([target,fixed],false));
 for(const target of [{matrix:prismAt(175,90)},{matrix:prismAt(190,115)},
   {matrix:prismScaled(175,105,1.25,1,1)},quarter])
   assert.throws(()=>requirePentagonRegions([target,fixed],true));
 assert.throws(()=>requirePentagonRegions([base,{matrix:prismAt(91,90)}],true));
 assert.throws(()=>requirePentagonRegions([fixed,base],true));
 console.log('PASS: exact pentagon pose admission, independent bounds, unchanged sibling and unverified pose rejection');
}

// The owner must derive its regions from the original independent source
// facets, without expanding either the hash or the exact pose gate.
{
 const anchor=[150,90,0], fixedAnchor=[90,90,0];
 const triangle=[[2,1],[12,1],[2,7]];
 const pentagon=[[1,2],[13,2],[15,7],[9,12],[1,8]];
 const cube=mesh([[0,0],[20,0],[20,20],[0,20]],0,20,fixedAnchor);
 const base=[prismBase,prismFixed];
 const close=(actual,expected)=>{
   for(let i=0;i<2;i++)for(const axis of ['x','y','z'])
     assert.ok(actual[i][axis].every((v,j)=>Math.abs(v-expected[i][axis][j])<1e-6));
 };
 for(const [poly,height,gate] of [[triangle,10,requirePrismRegions],[pentagon,12,requirePentagonRegions]]){
   const facets=mesh(poly,0,height,anchor);
   const groups=[facets,cube], before=JSON.stringify(groups);
   const witness=createSourcePrismRegionWitness(groups,base,gate);
   close(witness(base,false),gate(base,false));
   close(witness([prismOblique,prismFixed],true),gate([prismOblique,prismFixed],true));
   assert.throws(()=>witness([prismOblique,prismFixed],false));
   assert.throws(()=>witness([prismBase,{matrix:prismAt(91,90)}],true));
   assert.equal(JSON.stringify(groups),before);
   const reversed=groups.map(g=>g.slice().reverse().map(f=>f.slice().reverse()));
   close(createSourcePrismRegionWitness(reversed,base,gate)(base,false),gate(base,false));
   assert.throws(()=>createSourcePrismRegionWitness([facets.slice(1),cube],base,gate));
   assert.throws(()=>createSourcePrismRegionWitness([cube,facets],base,gate));
   // Same AABB and height but a different footprint must not pass.
   const changed=poly.map(p=>p.slice());
   changed[1][1]+=1;
   assert.throws(()=>createSourcePrismRegionWitness([mesh(changed,0,height,anchor),cube],base,gate),/footprint disagrees/);
   assert.throws(()=>createSourcePrismRegionWitness([mesh(poly,0,height+1,anchor),cube],base,gate),/footprint disagrees/);
 }
 console.log('PASS: source-derived owner regions cross-check full footprint, height, group order and unchanged exact pose restrictions');
}


// A shape-independent pose witness is separate from the exact owner gate.
{
 const {createBoundedDirectPrismPoseWitness}=await import('./synthetic-3mf-pose.mjs');
 const polygon=[[-3,2],[5,-1],[12,3],[13,9],[6,14],[-2,10]];
 const source=[mesh(polygon,0,15,[150,90,0]),
   mesh([[0,0],[20,0],[20,20],[0,20]],0,20,[90,90,0])];
 const base=[{key:1,matrix:prismAt(150,90)},{key:2,matrix:prismAt(90,90)}];
 const gate=createBoundedDirectPrismPoseWitness(source,base);
 const initial=gate(base,false);
 assert.deepEqual(initial[0].x,[147,163]);
 assert.deepEqual(initial[0].y,[89,104]);
 assert.deepEqual(initial[0].z,[0,15]);
 const affine=[{key:1,matrix:prismOblique.matrix},base[1]];
 const result=gate(affine,true);
 assert.deepEqual(result[0].z,[0,12]);
 assert.deepEqual(result[1],initial[1]);
 const points=polygon.map(([u,v])=>[195+Math.sqrt(3)*1.5*u/2-1.25*v/2,
    130+1.5*u/2+Math.sqrt(3)*1.25*v/2]);
 for(const [i,axis] of ['x','y'].entries()){
   const values=points.map(p=>p[i]);
   assert.ok(result[0][axis].every((v,j)=>Math.abs(v-(j?Math.max(...values):Math.min(...values)))<1e-8));
 }
 assert.throws(()=>gate(affine,false));
 const withMatrix=m=>[{key:1,matrix:m},base[1]];
 // Bed-edge and insufficient sibling clearance, despite legal translations.
 for(const m of [prismAt(15,90),prismAt(230,90),prismAt(120,90),prismAt(120.25,90),prismAt(15.5,90)])
   assert.throws(()=>gate(withMatrix(m),true));
 // Reflection, shear, vertical translation, tilt and scale.
 for(const [i,v] of [[0,-1],[4,0.2],[14,1],[10,1.6],[2,0.1],[0,NaN]]){
   const m=prismAt(150,90);m[i]=v;assert.throws(()=>gate(withMatrix(m),true));
 }
 // A continuous yaw must preserve the independently projected geometry.
 for(const degrees of [15,-17.5,179.75]){
   const a=degrees*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
   const m=[1.2*c,1.2*s,0,0,-0.9*s,0.9*c,0,0,0,0,1,0,67,2,0,1];
   const actual=gate(withMatrix(m),true);
   const expected=polygon.map(([x,y])=>[195+1.2*x*c-0.9*y*s,130+1.2*x*s+0.9*y*c]);
   for(const [i,axis] of ['x','y'].entries()){
     const values=expected.map(p=>p[i]);
     assert.ok(actual[0][axis].every((v,j)=>Math.abs(v-(j?Math.max(...values):Math.min(...values)))<1e-8));
   }
   assert.deepEqual(actual[1],initial[1]);
   assert.throws(()=>gate(withMatrix(m),false));
   const nearSibling=m.slice();nearSibling[12]=90-128;nearSibling[13]=90-128;
   assert.throws(()=>gate(withMatrix(nearSibling),true));
   const nearEdge=m.slice();nearEdge[12]=240-128;
   assert.throws(()=>gate(withMatrix(nearEdge),true));
 }
 // Fractional edited anchors must agree with independent translated bounds.
 const fractional=withMatrix(prismAt(175.5,105.25));
 const fractionalResult=gate(fractional,true);
 assert.deepEqual(fractionalResult[0].x,[172.5,188.5]);
 assert.deepEqual(fractionalResult[0].y,[104.25,119.25]);
 assert.deepEqual(fractionalResult[0].z,initial[0].z);
 assert.deepEqual(fractionalResult[1],initial[1]);
 assert.throws(()=>gate(fractional,false));
 assert.throws(()=>createBoundedDirectPrismPoseWitness(source,withMatrix(prismAt(150.125,90))));
 assert.throws(()=>gate([base[0],{key:2,matrix:prismAt(90.5,90)}],true));
 assert.throws(()=>gate([base[0],{key:2,matrix:prismAt(91,90)}],true));
 assert.throws(()=>gate(base.slice().reverse(),true));
 assert.throws(()=>createBoundedDirectPrismPoseWitness(source,[base[0],{...base[1],key:1}]));
 assert.throws(()=>createBoundedDirectPrismPoseWitness([source[0].slice(1),source[1]],base));
 // Exact quarter-mm source vertex and initial anchor grid.
 const quarter=polygon.map(([x,y],i)=>i===0?[x-0.25,y]:[x,y]);
 const quarterSource=[mesh(quarter,0,15.25,[150,90,0]),source[1]];
 const quarterGate=createBoundedDirectPrismPoseWitness(quarterSource,base);
 const shiftedBase=[{key:1,matrix:prismAt(150.5,90.25)},{key:2,matrix:prismAt(90.25,89.5)}];
 const shiftedSource=[mesh(quarter,0,15.25,[150.5,90.25,0]),
   mesh([[0,0],[20,0],[20,20],[0,20]],0,20,[90.25,89.5,0])];
 const shiftedGate=createBoundedDirectPrismPoseWitness(shiftedSource,shiftedBase);
 assert.deepEqual(shiftedGate(shiftedBase,false)[0].x,[147.25,163.5]);
 assert.deepEqual(shiftedGate(shiftedBase,false)[1].y,[89.5,109.5]);
 assert.deepEqual(shiftedGate([affine[0],shiftedBase[1]],true)[1],shiftedGate(shiftedBase,false)[1]);
 assert.throws(()=>shiftedGate([shiftedBase[0],base[1]],true));
 const twoMovable=createBoundedDirectPrismPoseWitness(shiftedSource,shiftedBase,{allowSecondTranslation:true});
 const secondMoved={key:2,matrix:prismAt(55,89.5)};
 const secondState=[shiftedBase[0],secondMoved];
 const secondResult=twoMovable(secondState,true);
 assert.deepEqual(secondResult[0],twoMovable(shiftedBase,false)[0]);
 assert.deepEqual(secondResult[1].x,[55,75]);
 assert.deepEqual(secondResult[1].y,[89.5,109.5]);
 assert.deepEqual(twoMovable([affine[0],secondMoved],true)[1],secondResult[1]);
 assert.throws(()=>twoMovable(secondState,false));
 for(const m of [prismAt(150,90),prismAt(225,90),prismAt(14.5,90)])
   assert.throws(()=>twoMovable([shiftedBase[0],{key:2,matrix:m}],true));
 for(const [i,v] of [[0,1.25],[1,0.2],[14,0.25]]){
   const m=secondMoved.matrix.slice();m[i]=v;
   assert.throws(()=>twoMovable([shiftedBase[0],{key:2,matrix:m}],true));
 }
 const twoAffine=createBoundedDirectPrismPoseWitness(shiftedSource,shiftedBase,{allowSecondAffine:true});
 const C=Math.sqrt(3)/2,S=0.5;
 const secondAffine={key:2,matrix:[0.75*C,0.75*S,0,0,-1.25*S,1.25*C,0,0,0,0,0.8,0,55-128,89.5-128,0,1]};
 const result2=twoAffine([shiftedBase[0],secondAffine],true);
 assert.deepEqual(result2[0],twoAffine(shiftedBase,false)[0]);
 const near=(a,b)=>Math.abs(a-b)<1e-8;
 assert.ok(result2[1].x.every((v,i)=>near(v,[42.5,55+15*C][i])));
 assert.ok(result2[1].y.every((v,i)=>near(v,[89.5,89.5+7.5+25*C][i])));
 assert.deepEqual(result2[1].z,[0,16]);
 assert.throws(()=>twoMovable([shiftedBase[0],secondAffine],true));
 assert.throws(()=>twoAffine([shiftedBase[0],secondAffine],false));
 for(const [i,v] of [[0,-1],[4,0.2],[14,0.25],[10,1.6],[2,0.1],[12,150-128],[12,15-128]]){
   const m=secondAffine.matrix.slice();m[i]=v;
   assert.throws(()=>twoAffine([shiftedBase[0],{key:2,matrix:m}],true));
 }
 assert.deepEqual(quarterGate(base,false)[0].x,[146.75,163]);
 assert.deepEqual(quarterGate(base,false)[0].z,[0,15.25]);
 assert.throws(()=>createBoundedDirectPrismPoseWitness([mesh(quarter,0,15.125,[150,90,0]),source[1]],base));
 assert.throws(()=>createBoundedDirectPrismPoseWitness([mesh(polygon.map(([x,y])=>[x+0.125,y]),0,15,[150,90,0]),source[1]],base));
 // Three-build opt-in remains separate from the existing two-build owner.
 const third={key:3,matrix:prismAt(175,165)};
 const thirdMesh=mesh([[1,2],[13,2],[15,7],[9,12],[1,8]],0,12,[175,165,0]);
 const tripleBase=[...shiftedBase,third], tripleSource=[...shiftedSource,thirdMesh];
 const opts={allowSecondAffine:true,allowThreeBuilds:true};
 assert.throws(()=>createBoundedDirectPrismPoseWitness(tripleSource,tripleBase,{allowSecondAffine:true}));
 const triple=createBoundedDirectPrismPoseWitness(tripleSource,tripleBase,opts);
 assert.deepEqual(triple(tripleBase,false)[2].x,[176,190]);
 const thirdMoved={key:3,matrix:prismAt(195.5,170.25)};
 const moved3=triple([...shiftedBase,thirdMoved],true);
 assert.deepEqual(moved3.slice(0,2),triple(tripleBase,false).slice(0,2));
 assert.deepEqual(moved3[2].x,[196.5,210.5]);
 assert.deepEqual(moved3[2].y,[172.25,182.25]);
 assert.throws(()=>triple([...shiftedBase,thirdMoved],false));
 const thirdAffine={key:3,matrix:[0.75*C,0.75*S,0,0,-1.25*S,1.25*C,0,0,
   0,0,0.8,0,210.5-128,205.25-128,0,1]};
 const affine3=triple([...shiftedBase,thirdAffine],true);
 const projected3=[[1,2],[13,2],[15,7],[9,12],[1,8]].map(([x,y])=>
   [210.5+Math.sqrt(3)*0.75*x/2-1.25*y/2,205.25+0.75*x/2+Math.sqrt(3)*1.25*y/2]);
 assert.deepEqual(affine3.slice(0,2),triple(tripleBase,false).slice(0,2));
 for(const [axis,range] of [affine3[2].x,affine3[2].y].entries()){
   const coordinates=projected3.map(p=>p[axis]);
   assert.ok(near(range[0],Math.min(...coordinates))&&near(range[1],Math.max(...coordinates)));
 }
 assert.ok(near(affine3[2].z[1],9.6));
 assert.throws(()=>triple([...shiftedBase,thirdAffine],false));
 for(const [i,v] of [[0,-1],[4,0.2],[14,0.25],[10,1.6],[2,0.1],[12,240-128]]){
   const m=thirdAffine.matrix.slice();m[i]=v;
   assert.throws(()=>triple([...shiftedBase,{key:3,matrix:m}],true));
 }
 for(const m of [prismAt(150,90),prismAt(90,90),prismAt(240,165)])
   assert.throws(()=>triple([...shiftedBase,{key:3,matrix:m}],true));
 assert.throws(()=>triple(tripleBase.slice().reverse(),true));
 assert.throws(()=>createBoundedDirectPrismPoseWitness(tripleSource,[...shiftedBase,{...third,key:2}],opts));
 assert.throws(()=>createBoundedDirectPrismPoseWitness([...tripleSource,thirdMesh],[...tripleBase,{...third,key:4}],opts));
 console.log('PASS: opt-in three-build pose, all pairwise clearances and default two-build rejection');
 // Explicit multi-build witness; no new Prepare admission.
 const fourth={key:4,matrix:prismAt(55,175)};
 const smallTriangle=[[-2,1],[8,1],[2,9]];
 const fourthMesh=mesh(smallTriangle,0,8,[55,175,0]);
 const fourBase=[...tripleBase,fourth],fourSource=[...tripleSource,fourthMesh];
 const multiOpts={allowSecondAffine:true,allowMultiBuilds:true};
 assert.throws(()=>createBoundedDirectPrismPoseWitness(fourSource,fourBase,opts));
 assert.throws(()=>createBoundedDirectPrismPoseWitness(fourSource,fourBase,{allowMultiBuilds:1}));
 const multi=createBoundedDirectPrismPoseWitness(fourSource,fourBase,multiOpts);
 const initial4=multi(fourBase,false);
 assert.deepEqual(initial4[3].x,[53,63]);
 const fourthMoved={key:4,matrix:prismAt(80.25,200.5)};
 const moved4=multi([...tripleBase,fourthMoved],true);
 assert.deepEqual(moved4.slice(0,3),initial4.slice(0,3));
 assert.deepEqual(moved4[3].x,[78.25,88.25]);
 assert.deepEqual(moved4[3].y,[201.5,209.5]);
 assert.throws(()=>multi([...tripleBase,fourthMoved],false));
 for(const [x,y] of [[150,90],[90,90],[175,165],[239,175]])
   assert.throws(()=>multi([...tripleBase,{key:4,matrix:prismAt(x,y)}],true));
 const shear=fourthMoved.matrix.slice();shear[4]=0.2;
 assert.throws(()=>multi([...tripleBase,{key:4,matrix:shear}],true));
 const eightAnchors=[[25,25],[75,25],[125,25],[175,25],[25,75],[75,75],[125,75],[175,75]];
 const eightBuilds=eightAnchors.map(([x,y],i)=>({key:i+1,matrix:prismAt(x,y)}));
 const eightSource=eightAnchors.map(([x,y])=>mesh(smallTriangle,0,8,[x,y,0]));
 const eight=createBoundedDirectPrismPoseWitness(eightSource,eightBuilds,multiOpts);
 assert.equal(eight(eightBuilds,false).length,8);
 assert.throws(()=>createBoundedDirectPrismPoseWitness([...eightSource,eightSource[0]],[...eightBuilds,{key:9,matrix:prismAt(25,125)}],multiOpts));
 const duplicate=eightBuilds.slice();duplicate[7]={...duplicate[7],key:1};
 assert.throws(()=>createBoundedDirectPrismPoseWitness(eightSource,duplicate,multiOpts));
 assert.throws(()=>createBoundedDirectPrismPoseWitness(eightSource.map(()=>Array(40).fill(null)),eightBuilds,multiOpts));
 console.log('PASS: explicit bounded multi-build pose, four-build edit and all sibling conflicts, eight-build cap');
 // Snapshot: caller mutations must not alter the retained source/pose.
 const copy=clone(source),input=clone(base),snapshot=createBoundedDirectPrismPoseWitness(copy,input);
 copy[0][0][0][0]+=10;input[1].matrix[12]+=10;
 assert.deepEqual(snapshot(base,false),initial);
 console.log('PASS: bounded direct prism pose witness: independent hexagon projection, bed and sibling margins, invalid transforms, keys and immutable source');
}
