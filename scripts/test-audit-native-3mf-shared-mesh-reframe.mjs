import assert from 'node:assert/strict';
import {auditNative3mfSharedMeshReframe as audit} from './audit-native-3mf-shared-mesh-reframe.mjs';
const nativeMatrix=(linear,t)=>[...linear.slice(0,3),t[0],...linear.slice(3,6),t[1],...linear.slice(6,9),t[2],0,0,0,1];
const viewerMatrix=(linear,t)=>[linear[0],linear[3],linear[6],0,linear[1],linear[4],linear[7],0,linear[2],linear[5],linear[8],0,...t,1];
const lin=[
  [1,0,0,0,1,0,0,0,1],
  [1.3,0.2,0,-0.3,1.1,0,0,0,0.8],
  [0.8,0.1,0,0.2,1.4,0,0,0,1.25],
];
const viewerT=[[10,20,0],[70,15,0],[100,80,0]];
const pivot=[5,7,9],root=[128,128,0];
const nativeT=lin.map((l,i)=>{
  const mv=[0,1,2].map(r=>l[r*3]*pivot[0]+l[r*3+1]*pivot[1]+l[r*3+2]*pivot[2]);
  return viewerT[i].map((v,k)=>v+root[k]+mv[k]);
});
const manifest={meshes:[{id:'m'}],objects:[{id:'o',meshId:'m'}],
  instances:lin.map((l,i)=>({objectId:'o',transform:{matrix:nativeMatrix(l,nativeT[i])}}))};
const viewer=lin.map((l,i)=>viewerMatrix(l,viewerT[i]));
assert.deepEqual(audit(manifest,[viewer[2],viewer[0],viewer[1]]),
  {reframe:'hypothesis-consistent',comparedInstances:3},
  'Distinct affine matrices must match independent of viewer build order');
const altered=structuredClone(manifest);altered.instances[2].transform.matrix[3]+=2;
assert.equal(audit(altered,viewer).reframe,'hypothesis-mismatch');
const duplicate=structuredClone(manifest);duplicate.instances[2].transform.matrix=nativeMatrix(lin[0],nativeT[2]);
assert.equal(audit(duplicate,viewer).reframe,'linear-mismatch');
const duplicateViewer=structuredClone(viewer);
duplicateViewer[2]=viewerMatrix(lin[0],viewerT[2]);
assert.equal(audit(duplicate,duplicateViewer).reframe,'ambiguous');
const changedMesh=structuredClone(manifest);changedMesh.meshes.push({id:'other'});
changedMesh.objects.push({id:'otherObj',meshId:'other'});
changedMesh.instances[2].objectId='otherObj';
assert.equal(audit(changedMesh,viewer).reframe,'insufficient-shared-instances');
const bad=structuredClone(manifest);bad.instances[0].objectId='missing';
assert.equal(audit(bad,viewer).reframe,'unavailable');
assert.equal(audit({...manifest,instances:manifest.instances.slice(0,2)},viewer.slice(0,2)).reframe,'insufficient-shared-instances');
assert.equal(audit(manifest,viewer.slice(0,2)).reframe,'unavailable');
assert.equal(JSON.stringify(audit(manifest,viewer)).includes('128'),false);
assert.ok(Object.isFrozen(audit(manifest,viewer)));
console.log('PASS: independent native/viewer affine matching supports a read-only shared-mesh local reframe hypothesis with 3 witnesses; rejects ambiguity and drift');

// Every individual rotation difference is singular. Two distinct rotation
// axes jointly identify the local origin; a single common axis cannot.
const rx=[1,0,0,0,0,-1,0,1,0], ry=[0,0,1,0,1,0,-1,0,0];
const rz=[0,-1,0,1,0,0,0,0,1], rz2=[-1,0,0,0,-1,0,0,0,1];
function rotationFixture(linears){
  const v=linears.map((l,i)=>viewerMatrix(l,viewerT[i]));
  const m={meshes:[{id:'m'}],objects:[{id:'o',meshId:'m'}],instances:linears.map((l,i)=>{
    const t=viewerT[i].map((x,k)=>x+root[k]+l[k*3]*pivot[0]+l[k*3+1]*pivot[1]+l[k*3+2]*pivot[2]);
    return {objectId:'o',transform:{matrix:nativeMatrix(l,t)}};
  })};
  return [m,v];
}
const [stacked,stackedViewer]=rotationFixture([lin[0],rx,ry]);
assert.deepEqual(audit(stacked,stackedViewer),{reframe:'hypothesis-consistent',comparedInstances:3});
assert.deepEqual(audit({...stacked,instances:[stacked.instances[2],stacked.instances[0],stacked.instances[1]]},
  [stackedViewer[1],stackedViewer[2],stackedViewer[0]]),{reframe:'hypothesis-consistent',comparedInstances:3});
const inconsistent=structuredClone(stacked);inconsistent.instances[1].transform.matrix[3]+=2;
assert.equal(audit(inconsistent,stackedViewer).reframe,'hypothesis-mismatch');
const [yawOnly,yawViewer]=rotationFixture([lin[0],rz,rz2]);
assert.deepEqual(audit(yawOnly,yawViewer),{reframe:'underdetermined',comparedInstances:0});
console.log('PASS: stacked relative rotations identify a shared-origin hypothesis only at full rank; reject drift and retain underdetermined single-axis result');

// Coverage must not silently become "consistent" when a different eligible
// mesh has only rank-deficient observations. Give the second mesh distinct
// linear terms so the existing unique pairing guard is exercised too.
function combineFixtures(first,second){
  const [a,av]=first,[b,bv]=second;
  return [{meshes:[...a.meshes,{id:'m2'}],objects:[...a.objects,{id:'o2',meshId:'m2'}],
    instances:[...a.instances,...b.instances.map(i=>({...i,objectId:'o2'}))]},
    [...av,...bv]];
}
const scaled=linears=>linears.map(l=>l.map(x=>2*x));
const [partial,partialViewer]=combineFixtures([stacked,stackedViewer],
  rotationFixture(scaled([lin[0],rz,rz2])));
assert.deepEqual(audit(partial,partialViewer),
  {reframe:'hypothesis-partial',comparedInstances:3});
assert.deepEqual(audit({...partial,instances:[...partial.instances].reverse()},
  [...partialViewer].reverse()),{reframe:'hypothesis-partial',comparedInstances:3});
const [bothSolved,bothSolvedViewer]=combineFixtures([stacked,stackedViewer],
  rotationFixture(scaled([lin[0],rx,ry])));
assert.deepEqual(audit(bothSolved,bothSolvedViewer),
  {reframe:'hypothesis-consistent',comparedInstances:6});
const [neither,neitherViewer]=combineFixtures([yawOnly,yawViewer],
  rotationFixture(scaled([lin[0],rz,rz2])));
assert.deepEqual(audit(neither,neitherViewer),
  {reframe:'underdetermined',comparedInstances:0});
const mixedMismatch=structuredClone(bothSolved);
mixedMismatch.instances[4].transform.matrix[3]+=2;
assert.equal(audit(mixedMismatch,bothSolvedViewer).reframe,'hypothesis-mismatch');
console.log('PASS: shared-origin diagnostic distinguishes partial, full, undetermined and mismatching eligible groups');

// 3MF Core §3.3 advises against singular or nearly singular transforms.
// A full-rank stacked difference can still fit a collapsed individual
// frame exactly, so validate every native AND viewer matrix before pairing.
const diagonal=(x,y,z)=>[x,0,0,0,y,0,0,0,z];
for(const x of [0,1e-10]){
  const [collapsed,collapsedViewer]=rotationFixture(
    [lin[0],diagonal(x,2,3),diagonal(2,3,4)]);
  assert.deepEqual(audit(collapsed,collapsedViewer),
    {reframe:'unavailable',comparedInstances:0});
  const oneSide=structuredClone(collapsed);
  oneSide.instances[1].transform.matrix[0]=1;
  assert.equal(audit(oneSide,collapsedViewer).reframe,'unavailable');
  const validViewer=structuredClone(collapsedViewer);
  validViewer[1][0]=1;
  assert.equal(audit(collapsed,validViewer).reframe,'unavailable');
}
const [reflected,reflectedViewer]=rotationFixture(
  [lin[0],diagonal(-1,2,3),diagonal(2,3,4)]);
assert.deepEqual(audit(reflected,reflectedViewer),
  {reframe:'hypothesis-consistent',comparedInstances:3});
const sparse=structuredClone(reflectedViewer);
delete sparse[1][12];
assert.equal(audit(reflected,sparse).reframe,'unavailable');
console.log('PASS: singular and near-singular native/viewer frames refused before pairing; reflections remain eligible; missing matrix values refused');

// Determinants above the absolute floor can still hide ill-conditioned
// frames. The native and viewer matrices must each pass independently.
const anisotropic=diagonal(1e7,1e-5,1);
const cancellation=[1e4,1e4,0,1e4,1e4+1e-5,0,0,0,1];
for(const ill of [anisotropic,cancellation]){
  // Zero translation avoids exceeding the input coordinate bound before
  // the new condition guard is reached.
  const [m,v]=rotationFixture([lin[0],ill,diagonal(2,3,4)]);
  m.instances[1].transform.matrix=nativeMatrix(ill,[0,0,0]);
  v[1]=viewerMatrix(ill,[0,0,0]);
  assert.deepEqual(audit(m,v),{reframe:'unavailable',comparedInstances:0});
  const validNative=structuredClone(m);
  validNative.instances[1].transform.matrix=nativeMatrix(rx,[0,0,0]);
  assert.equal(audit(validNative,v).reframe,'unavailable');
  const validViewer=structuredClone(v);
  validViewer[1]=viewerMatrix(rx,[0,0,0]);
  assert.equal(audit(m,validViewer).reframe,'unavailable');
}
// Controls: large uniform scaling and moderate nonuniform mirrored scaling
// remain well-conditioned, and the independent reframe fit still works.
for(const good of [diagonal(100,100,100),diagonal(-0.01,10,2)]){
  const [m,v]=rotationFixture([lin[0],good,diagonal(2,3,4)]);
  assert.deepEqual(audit(m,v),{reframe:'hypothesis-consistent',comparedInstances:3});
}
console.log('PASS: reject high-condition-number frames despite nonzero determinants; preserve well-conditioned scaled and mirrored controls');

// Tolerance-overlapping rows can still have exactly one global bijection.
// A0 can only match B0, A1 can match B0 or B1; A2 determines the
// remaining independent axes. Retain the existing residual acceptance.
const almostIdentity=diagonal(1+1.5e-5,1,1);
const [forced,forcedViewer]=rotationFixture([lin[0],almostIdentity,diagonal(2,3,4)]);
forcedViewer[0]=viewerMatrix(diagonal(1+0.75e-5,1,1),viewerT[0]);
assert.deepEqual(audit(forced,forcedViewer),{reframe:'hypothesis-consistent',comparedInstances:3});
assert.deepEqual(audit({...forced,instances:[...forced.instances].reverse()},
  [forcedViewer[1],forcedViewer[2],forcedViewer[0]]),{reframe:'hypothesis-consistent',comparedInstances:3});
const forcedDrift=structuredClone(forced);
forcedDrift.instances[1].transform.matrix[7]+=2;
assert.equal(audit(forcedDrift,forcedViewer).reframe,'hypothesis-mismatch');
const noBijection=structuredClone(forcedViewer);
noBijection[1]=viewerMatrix(diagonal(5,6,7),viewerT[1]);
assert.equal(audit(forced,noBijection).reframe,'linear-mismatch');
const twoBijections=structuredClone(forcedViewer);
twoBijections[1]=viewerMatrix(diagonal(1+0.8e-5,1,1),viewerT[1]);
assert.equal(audit(forced,twoBijections).reframe,'ambiguous');
console.log('PASS: global linear bijection resolves forced tolerance overlap; rejects Hall deficiency, alternative bijections and inconsistent residuals');

// Distinct mesh origins may fit independently, but their inferred global
// root must agree. Change the second mesh's local pivot without moving its
// root, then translate its entire native group to create incompatible roots.
const differentPivot=structuredClone(bothSolved);
const pivotDelta=[3,-2,4];
for(const instance of differentPivot.instances.slice(3)){
  const m=instance.transform.matrix;
  for(let row=0;row<3;row++)m[row*4+3]+=
    pivotDelta.reduce((sum,value,col)=>sum+m[row*4+col]*value,0);
}
assert.deepEqual(audit(differentPivot,bothSolvedViewer),
  {reframe:'hypothesis-consistent',comparedInstances:6});
const incompatibleRoots=structuredClone(differentPivot);
for(const instance of incompatibleRoots.instances.slice(3))instance.transform.matrix[3]+=2;
assert.deepEqual(audit(incompatibleRoots,bothSolvedViewer),
  {reframe:'hypothesis-mismatch',comparedInstances:6});
assert.deepEqual(audit({...incompatibleRoots,instances:[...incompatibleRoots.instances].reverse()},
  [...bothSolvedViewer].reverse()),{reframe:'hypothesis-mismatch',comparedInstances:6});
const nearbyRoots=structuredClone(differentPivot);
for(const instance of nearbyRoots.instances.slice(3))instance.transform.matrix[3]+=0.025;
assert.deepEqual(audit(nearbyRoots,bothSolvedViewer),
  {reframe:'hypothesis-consistent',comparedInstances:6});
console.log('PASS: distinct shared mesh pivots allow one common fitted root; reject incompatible roots independent of group order');

// A rank-deficient yaw-only group still constrains Z: all linear Z rows
// are identical. A sufficiently large Z discrepancy cannot be explained
// by any shared local pivot or common root, regardless of free variables.
const yawDrift=structuredClone(yawOnly);
yawDrift.instances[1].transform.matrix[11]+=0.2;
for(const order of [[0,1,2],[1,2,0],[2,0,1]]){
  assert.deepEqual(audit({...yawDrift,instances:order.map(i=>yawDrift.instances[i])},
    [...yawViewer].reverse()),{reframe:'hypothesis-mismatch',comparedInstances:3});
}
const yawNear=structuredClone(yawOnly);
yawNear.instances[1].transform.matrix[11]+=0.04;
assert.deepEqual(audit(yawNear,yawViewer),{reframe:'underdetermined',comparedInstances:0});
const yawPlanar=structuredClone(yawOnly);
yawPlanar.instances[1].transform.matrix[3]+=0.2;
// The invariant-axis guard is not a complete rank-deficient solver.
assert.deepEqual(audit(yawPlanar,yawViewer),{reframe:'underdetermined',comparedInstances:0});
const badPartial=structuredClone(partial);
badPartial.instances[4].transform.matrix[11]+=0.2;
assert.deepEqual(audit(badPartial,partialViewer),{reframe:'hypothesis-mismatch',comparedInstances:3});
// Near-identical but nonidentical rows must not be treated as invariant.
// Perturb the Z row on one instance; the remaining two still agree.
const almostYaw=structuredClone(yawOnly);
const almostYawViewer=structuredClone(yawViewer);
almostYaw.instances[1].transform.matrix[10]+=1e-7;
almostYawViewer[1][10]+=1e-7;
almostYaw.instances[1].transform.matrix[11]+=0.2;
assert.deepEqual(audit(almostYaw,almostYawViewer),{reframe:'underdetermined',comparedInstances:0});
console.log('PASS: rank-deficient shared reframe can reject exact invariant-axis contradictions without claiming a unique solution');

// These nonsingular scales pass the existing condition guard, but the two
// signs differ despite being within the default coefficient tolerance.
const [tinyScale,tinyScaleViewer]=rotationFixture(
  [lin[0],diagonal(1e-6,2,3),diagonal(2,3,4)]);
const oppositeHanded=structuredClone(tinyScaleViewer);
oppositeHanded[1][0]=-1e-6;
assert.deepEqual(audit(tinyScale,oppositeHanded),
  {reframe:'linear-mismatch',comparedInstances:0});
const [tinyMirror,tinyMirrorViewer]=rotationFixture(
  [lin[0],diagonal(-1e-6,2,3),diagonal(2,3,4)]);
assert.deepEqual(audit(tinyMirror,[tinyMirrorViewer[2],tinyMirrorViewer[0],tinyMirrorViewer[1]]),
  {reframe:'hypothesis-consistent',comparedInstances:3});
console.log('PASS: shared-mesh reframe rejects opposite handedness but preserves matched reflections');
