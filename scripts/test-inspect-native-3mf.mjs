import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {inspectNative3mf, MAX_INSPECT_3MF_BYTES} from './inspect-native-3mf.mjs';

function makeFakeArchive({compressed=false,corrupt=false}={}) {
  const name=new TextEncoder().encode('3D/3dmodel.model');
  const payload=compressed ? new Uint8Array(deflateRawSync(Uint8Array.of(0x78))) : Uint8Array.of(0x78);
  const localLength=30+name.length+payload.length;
  const directoryLength=46+name.length;
  const bytes=new Uint8Array(localLength+directoryLength+22);
  const v=new DataView(bytes.buffer);
  v.setUint32(0,0x04034b50,true);
  v.setUint16(4,20,true);
  v.setUint16(8,compressed?8:0,true);
  // CRC32 of the one-byte stored payload 'x' (0x78), verified independently.
  v.setUint32(14,0x8cdc1683,true);
  v.setUint32(18,payload.length,true); v.setUint32(22,1,true);
  v.setUint16(26,name.length,true);
  bytes.set(name,30); bytes.set(payload,30+name.length);
  if (corrupt) bytes[30+name.length]^=1;
  const p=localLength;
  v.setUint32(p,0x02014b50,true);
  v.setUint16(p+4,20,true); v.setUint16(p+6,20,true);
  v.setUint16(p+10,compressed?8:0,true);
  v.setUint32(p+16,0x8cdc1683,true);
  v.setUint32(p+20,payload.length,true); v.setUint32(p+24,1,true);
  v.setUint16(p+28,name.length,true);
  bytes.set(name,p+46);
  const e=p+directoryLength;
  v.setUint32(e,0x06054b50,true);
  v.setUint16(e+8,1,true); v.setUint16(e+10,1,true);
  v.setUint32(e+12,directoryLength,true);
  v.setUint32(e+16,p,true);
  return bytes;
}
const archive = makeFakeArchive();
const file = (bytes=archive, name='project.3mf', size=bytes.length) => ({
  name, size, async arrayBuffer() {return bytes.slice().buffer;},
});
function fakeEngine({failAt=null,expectedArchive=archive, manifest={
  schemaVersion:'0.7.0',plates:[{id:'plate'}],meshes:[{id:'mesh'}],
  objects:[{id:'private-object'}],instances:[{id:'private-instance'}],
}}={}) {
  const calls=[];
  return {calls, createSession:async()=>({
    async initProfile(kind,bytes) {
      calls.push('init');
      assert.equal(kind,'project.3mf');
      assert.deepEqual(bytes,expectedArchive);
      if(failAt==='init') throw new Error('unsupported format');
    },
    async getManifest() {
      calls.push('manifest');
      if(failAt==='manifest') throw new Error('unsupported manifest');
      return manifest;
    },
    async dispose() {calls.push('dispose');},
  })};
}

const engine=fakeEngine();
const report=await inspectNative3mf(engine,file());
assert.deepEqual(report,{plates:1,meshes:1,objects:1,instances:1,
  archiveBytes:archive.byteLength,schemaVersion:'0.7.0',relations:{
    ids:'unique',references:'unavailable',affineMatrices:'unavailable'},
  viewerScope:'unspecified',
  placement:{spacing:'unavailable',comparedPairs:0},
  linear:{linear:'unavailable',comparedInstances:0},
  frameOffsets:{frame:'unavailable',comparedInstances:0},
  boundsCenterOffsets:{frame:'unavailable',comparedInstances:0},
  sharedMeshReframe:{reframe:'unavailable',comparedInstances:0},
  worldFacets:{facets:'unavailable',comparedTriangles:0},
  worldWinding:{winding:'unavailable',comparedTriangles:0},
  worldGroups:{partition:'unavailable',comparedBuilds:0,comparedTriangles:0},
  centeredCandidates:{status:'unavailable',matched:0}});
assert.equal(Object.isFrozen(report),true);
assert.equal(JSON.stringify(report).includes('private-'),false,'Do not leak object IDs or metadata');
assert.deepEqual(engine.calls,['init','manifest','dispose']);
const identityAt=x=>[1,0,0,x,0,1,0,0,0,0,1,0,0,0,0,1];
const placementEngine=fakeEngine({manifest:{
  schemaVersion:'0.7.0',plates:[{id:'p'}],meshes:[{id:'m'}],
  objects:[{id:'o',meshId:'m'}],instances:[
    {id:'a',objectId:'o',plateId:'p',transform:{matrix:identityAt(90)}},
    {id:'b',objectId:'o',plateId:'p',transform:{matrix:identityAt(150)}},
  ],
}});
const placementReport=await inspectNative3mf(placementEngine,file(),{
  viewerAnchors:[[-38,0,0],[22,0,0]],
  viewerMatrices:[identityAt(90),identityAt(150)].map(m=>
    Array.from({length:16},(_,i)=>m[(i%4)*4+Math.floor(i/4)])),
});
assert.deepEqual(placementReport.placement,{spacing:'consistent',comparedPairs:1});
assert.deepEqual(placementReport.linear,{linear:'consistent',comparedInstances:2});
assert.deepEqual(placementReport.sharedMeshReframe,{reframe:'ambiguous',comparedInstances:0},
  'Repeated native/viewer transforms cannot identify individual local mesh origins');
assert.deepEqual(placementReport.frameOffsets,{frame:'common-offset',comparedInstances:2},
  'Distinct positions uniquely align under a common offset even with identical linear maps');
assert.deepEqual(placementReport.worldFacets,{facets:'unavailable',comparedTriangles:0});
assert.ok(!JSON.stringify(placementReport).includes('"a"'));
assert.equal(placementEngine.calls.at(-1),'dispose');

const localBuilds=[90,150].map(x=>({
  matrix:Array.from({length:16},(_,i)=>identityAt(x)[(i%4)*4+Math.floor(i/4)]),
  bounds:{min:[0,0,0],max:[20,20,20]},
}));
const before=JSON.stringify(localBuilds);
const centerReport=await inspectNative3mf(placementEngine,file(),{viewerLocalBuilds:localBuilds});
assert.deepEqual(centerReport.boundsCenterOffsets,{frame:'common-offset',comparedInstances:2});
assert.equal(JSON.stringify(localBuilds),before);
assert.equal(centerReport.frameOffsets.frame,'unavailable','Optional hypothesis cannot replace the raw audit');
for(const invalid of [null,localBuilds.slice(0,1),[localBuilds[0],{...localBuilds[1],bounds:null}]]) {
  const result=await inspectNative3mf(placementEngine,file(),{viewerLocalBuilds:invalid});
  assert.deepEqual(result.boundsCenterOffsets,{frame:'unavailable',comparedInstances:0});
}
assert.equal(placementEngine.calls.at(-1),'dispose');

// The inspector must run a REAL geometry comparator when a native converter
// exists, while returning only a classification (never private vertex data).
const face=[[90,90,0],[110,90,0],[90,110,0]];
const singleStl=new Uint8Array(134);
const dv=new DataView(singleStl.buffer);
dv.setUint32(80,1,true);
face.forEach((vertex,i)=>vertex.forEach((coord,axis)=>
  dv.setFloat32(84+12+i*12+axis*4,coord,true)));
const geometryEngine=fakeEngine();
geometryEngine.threeMfToStl=async bytes=>{
  assert.deepEqual(bytes,archive);
  return singleStl;
};
const geometryReport=await inspectNative3mf(geometryEngine,file(),{
  viewerFacets:[face.slice().reverse()],
  viewerFacetGroups:[[face.slice().reverse()]],
});
assert.deepEqual(geometryReport.worldFacets,{facets:'consistent',comparedTriangles:1});
assert.deepEqual(geometryReport.worldWinding,{winding:'reversed',comparedTriangles:1},
  'Geometry matches but reversed corners must NOT be labeled oriented parity');
assert.equal(geometryReport.worldGroups.partition,'unavailable',
  'One build cannot establish between-build facet separability');
assert.ok(!JSON.stringify(geometryReport).includes('90'));
assert.equal(geometryEngine.calls.at(-1),'dispose');
// A matching subset of triangles must never be taken as original project
// evidence after a browser-only edit or deleted/extra build.
for(const [scope,options] of [
  ['edited',{viewerBuildCount:1,viewerEdited:true}],
  ['count-mismatch',{viewerBuildCount:0}],
  ['count-mismatch',{viewerBuildCount:2}],
]) {
  const e=fakeEngine();
  let conversions=0;
  e.threeMfToStl=async()=>{conversions++;return singleStl;};
  const result=await inspectNative3mf(e,file(),{
    ...options,viewerFacets:[face],viewerFacetGroups:[[face]],
    viewerAnchors:[[90,0,0]],viewerMatrices:localBuilds.map(b=>b.matrix),
    viewerLocalBuilds:localBuilds,
  });
  assert.equal(result.viewerScope,scope);
  assert.equal(result.instances,1);
  for(const key of ['placement','linear','frameOffsets','boundsCenterOffsets',
    'sharedMeshReframe','worldFacets','worldWinding','worldGroups','centeredCandidates'])
    assert.deepEqual(result[key],report[key],key+' must be unavailable');
  assert.equal(conversions,0);
  assert.deepEqual(e.calls,['init','manifest','dispose']);
}
const original=await inspectNative3mf(geometryEngine,file(),{
  viewerBuildCount:1,viewerEdited:false,viewerFacets:[face],
});
assert.equal(original.viewerScope,'original-count');
assert.equal(original.worldFacets.facets,'consistent');

// Two separated synthetic faces, original viewer count and explicit fixed frame.
const face2=face.map(([x,y,z])=>[x+60,y,z]);
const twoStl=new Uint8Array(184), twoView=new DataView(twoStl.buffer);
twoView.setUint32(80,2,true);
[face,face2].forEach((tri,i)=>tri.forEach((vertex,j)=>vertex.forEach((coord,k)=>
  twoView.setFloat32(96+50*i+12*j+4*k,coord,true))));
placementEngine.threeMfToStl=async()=>twoStl;
// The fake manifest anchors are 90/150; local centered bounds at zero
// make them coincide with the explicitly offset viewer anchors.
const candidateBuilds=[-38,22].map(x=>({matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,-128,0,1],
  bounds:{min:[-10,-10,-10],max:[10,10,10]}}));
const candidateOptions={viewerBuildCount:2,viewerFacets:[face,face2],viewerFacetGroups:[[face],[face2]],
  viewerLocalBuilds:candidateBuilds,viewerFrameOffset:[128,128,0]};
const candidates=await inspectNative3mf(placementEngine,file(),candidateOptions);
assert.deepEqual(candidates.centeredCandidates,{status:'unique-candidates',matched:2});
for(const extra of [{viewerEdited:true},{viewerBuildCount:1},{viewerBuildCount:null},
  {viewerFacetGroups:null},{viewerFacets:[face]}]){
  const blocked=await inspectNative3mf(placementEngine,file(),{...candidateOptions,...extra});
  assert.deepEqual(blocked.centeredCandidates,{status:'unavailable',matched:0});
}
const wrongFrame=await inspectNative3mf(placementEngine,file(),{...candidateOptions,viewerFrameOffset:[0,0,0]});
assert.deepEqual(wrongFrame.centeredCandidates,{status:'no-match',matched:0});
const incompatible=await inspectNative3mf(geometryEngine,file(),{
  viewerFacets:[[[91,90,0],[111,90,0],[91,110,0]]],
});
assert.equal(incompatible.worldFacets.facets,'mismatch');
assert.equal(incompatible.worldWinding.winding,'mismatch');


for(const [f,pattern] of [
  [file(archive,'not-stl.stl'),/3MF archive/],
  [file(archive,'project.3mf',MAX_INSPECT_3MF_BYTES+1),/8 MiB/],
  [file(new Uint8Array(8)),/ZIP signature/],
  [file(Uint8Array.from([...archive,0])),/unsafe 3MF ZIP/],
  [file(new Uint8Array([0x50,0x4b,0x05,0x06,0,0,0,0])),/ZIP signature/],
]) await assert.rejects(inspectNative3mf(fakeEngine(),f),pattern);

for (const failAt of ['init','manifest']) {
  const failing=fakeEngine({failAt});
  await assert.rejects(inspectNative3mf(failing,file()),/unsupported/);
  assert.equal(failing.calls.at(-1),'dispose','Native session must always be disposed');
}
for(const invalid of [
  {schemaVersion:'0.6.0',plates:[],meshes:[{}],objects:[{}],instances:[{}]},
  {schemaVersion:'0.7.0',plates:[],meshes:[{}],objects:[],instances:[{}]},
  {schemaVersion:'0.7.0',plates:[],meshes:Array.from({length:257},()=>({})),objects:[{}],instances:[{}]},
]) {
  const e=fakeEngine({manifest:invalid});
  await assert.rejects(inspectNative3mf(e,file()),/schema|manifest/);
  assert.equal(e.calls.at(-1),'dispose');
}
// Invalid ZIP is rejected before the WASM session is allocated.
const rejected=fakeEngine();
await assert.rejects(inspectNative3mf(rejected,file(Uint8Array.from([...archive,0]))),/unsafe 3MF ZIP/);
assert.deepEqual(rejected.calls,[]);
// A valid raw-DEFLATE member is accepted, but corrupt compressed bytes are
// rejected before any native WASM session exists (not merely in a unit test).
const deflatedArchive=makeFakeArchive({compressed:true});
const deflatedEngine=fakeEngine({expectedArchive:deflatedArchive});
const deflatedReport=await inspectNative3mf(deflatedEngine,file(deflatedArchive));
assert.equal(deflatedReport.instances,1);
assert.deepEqual(deflatedEngine.calls,['init','manifest','dispose']);
const invalidDeflated=makeFakeArchive({compressed:true,corrupt:true});
const blockedDeflatedEngine=fakeEngine();
await assert.rejects(inspectNative3mf(blockedDeflatedEngine,file(invalidDeflated)),
  /unsafe 3MF ZIP/);
assert.deepEqual(blockedDeflatedEngine.calls,[],
  'Corrupt DEFLATE must be rejected without allocating a native session');
console.log('PASS: native 3MF read-only inspection, pre-session compressed CRC rejection, affine diagnostics, privacy and cleanup');
