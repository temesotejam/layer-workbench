import assert from "node:assert/strict";
import {parseGcodeToolpaths} from "./gcode-preview-parser.mjs";
import {gcodeSegment3DVertices,planarBeadEnvelope,PLANAR_BEAD_INSTANCE_TEMPLATE,planarBeadInstanceMatrix,canAppendSingletonBead} from "./gcode-3d-vertices.mjs";

// Z-only travel must have distinct 3D endpoint heights. An XY+Z slope
// must not appear as horizontal extrusion at the destination layer.
const result=parseGcodeToolpaths([
  "G21","G90","M82",
  "G0 Z0.2",
  "G1 X10 E1",
  "G0 Z0.4",
  "G1 X20 Z0.6 E2"
].join("\n"));
assert.deepEqual(result.layers.map(layer=>layer.z),[0.2,0.4,0.6]);
const all=result.layers.flatMap(layer=>layer.segments.map(s=>({layerZ:layer.z,s})));
assert.equal(all.length,4);
assert.deepEqual(gcodeSegment3DVertices(all[0].s,all[0].layerZ),[0,0,0,0,0,0.2]);
assert.deepEqual(gcodeSegment3DVertices(all[1].s,all[1].layerZ),[0,0,0.2,10,0,0.2]);
assert.deepEqual(gcodeSegment3DVertices(all[2].s,all[2].layerZ),[10,0,0.2,10,0,0.4]);
assert.deepEqual(gcodeSegment3DVertices(all[3].s,all[3].layerZ),[10,0,0.4,20,0,0.6]);
assert.equal(all[2].s.extrusion,false);
assert.equal(all[3].s.extrusion,true);

// Relative Z movements and inch input are stored as absolute millimeters.
const relative=parseGcodeToolpaths("G20\nG90\nG0 Z1\nG91\nG0 Z0.5");
const zMoves=relative.layers.flatMap(layer=>layer.segments);
assert.deepEqual(gcodeSegment3DVertices(zMoves[0],25.4),[0,0,0,0,0,25.4]);
const secondInchMove=gcodeSegment3DVertices(zMoves[1],38.1);
assert.deepEqual(secondInchMove.slice(0,5),[0,0,25.4,0,0]);
assert.ok(Math.abs(secondInchMove[5]-38.1)<1e-8, "relative inches remain accurate in mm");

// Rendered helix segments must keep continuous, increasing 3D Z coordinates.
const helix=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG3 X0 Y10 Z0.4 I-10 J0 E1");
assert.equal(helix.renderedArcs,1);
const helixSegments=helix.layers.at(-1).segments;
assert.ok(helixSegments.length>=15);
const firstHelix3D=gcodeSegment3DVertices(helixSegments[0],0.4);
const lastHelix3D=gcodeSegment3DVertices(helixSegments.at(-1),0.4);
assert.equal(firstHelix3D[2],0.2);
assert.ok(firstHelix3D[5]>firstHelix3D[2]);
assert.ok(Math.abs(lastHelix3D[5]-0.4)<1e-9);
for(let i=1;i<helixSegments.length;i++){
  const previous=gcodeSegment3DVertices(helixSegments[i-1],0.4);
  const current=gcodeSegment3DVertices(helixSegments[i],0.4);
  assert.ok(Math.abs(previous[5]-current[2])<1e-9);
}

// The helper continues to accept legacy horizontal segments, but does not
// silently accept malformed non-finite 3D coordinates.
assert.deepEqual(gcodeSegment3DVertices({x1:1,y1:2,x2:3,y2:4},0.2),[1,2,0.2,3,4,0.2]);
assert.throws(()=>gcodeSegment3DVertices({x1:1,y1:2,x2:3,y2:4,z1:Infinity,z2:0.2},0.2),/Invalid/);
console.log("PASS: G-code 3D endpoints preserve Z-only, sloped, helical, relative and inch moves");

 
// Rectangular envelopes deliberately model isolated annotated planar G1
// strokes only. Validate dimensions, indexing and outward face winding.
const bead={x1:1,y1:2,z1:0.2,x2:11,y2:2,z2:0.2,
  extrusion:true,sourceMotion:"G1",annotatedWidthMm:0.4,annotatedHeightMm:0.2};
const box=planarBeadEnvelope(bead);
assert.deepEqual(box.positions,[1,2.2,0,1,1.8,0,11,1.8,0,11,2.2,0,
  1,2.2,0.2,1,1.8,0.2,11,1.8,0.2,11,2.2,0.2]);
assert.equal(box.indices.length,36);
function checkEnvelope(s){
  const {positions:p,indices}=planarBeadEnvelope(s);
  const v=Array.from({length:8},(_,i)=>p.slice(i*3,i*3+3));
  const sub=(a,b)=>a.map((x,i)=>x-b[i]);
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
  const center=v[0].map((_,i)=>v.reduce((sum,a)=>sum+a[i],0)/8);
  let volume=0;
  for(let i=0;i<indices.length;i+=3){
    const [a,b,c]=indices.slice(i,i+3).map(j=>v[j]);
    const normal=cross(sub(b,a),sub(c,a));
    assert.ok(dot(normal,sub(a,center))>0,"each triangle faces outward");
    volume+=dot(sub(a,center),cross(sub(b,center),sub(c,center)))/6;
  }
  const expected=Math.hypot(s.x2-s.x1,s.y2-s.y1)*s.annotatedWidthMm*s.annotatedHeightMm;
  assert.ok(Math.abs(volume-expected)<1e-8);
}
checkEnvelope(bead);
checkEnvelope({...bead,x2:-2,y2:6,z1:2,z2:2});
checkEnvelope({...bead,x2:1,y2:-8});
for(const change of [{extrusion:false},{wipe:true},{sourceMotion:"G2"},{sourceMotion:"G3"},
  {sourceMotion:"G0"},{sourceMotion:undefined},{z2:0.3},{z1:undefined},{x2:1},
  {annotatedWidthMm:undefined},{annotatedWidthMm:0},{annotatedWidthMm:NaN},
  {annotatedWidthMm:"0.4"},{annotatedHeightMm:-1},{annotatedHeightMm:101},
  {x2:Infinity},{x2:100001},{x1:99999,x2:100000,annotatedWidthMm:1e-7},
  {y1:99999,y2:99999,annotatedWidthMm:0.0001}]){
  assert.equal(planarBeadEnvelope({...bead,...change}),null,JSON.stringify(change));
}
assert.equal(planarBeadEnvelope(null),null);
const annotated=parseGcodeToolpaths("G21\nG90\nM82\nG0 Z0.2\n; LINE_WIDTH: 0.4\n; LAYER_HEIGHT: 0.2\nG1 X10 E1\nG1 X20 Z0.4 E2");
const annotatedMoves=annotated.layers.flatMap(l=>l.segments);
assert.equal(annotatedMoves.filter(s=>planarBeadEnvelope(s)!==null).length,1);
console.log("PASS: bounded annotated planar bead envelopes, dimensions, winding, volume and refusal cases");


// Independent expansion of the matrix over the shared template. Preserve
// every indexed corner, not just the AABB, for arbitrary XY orientations.
for(const s of [bead,{...bead,x2:-2,y2:6,z1:2,z2:2},
  {...bead,x2:1,y2:-8},{...bead,x1:-12.25,y1:4.5,x2:13.7,y2:-2.2}]){
  const expanded=planarBeadEnvelope(s);
  const m=planarBeadInstanceMatrix(s);
  assert.ok(m instanceof Float32Array);
  assert.equal(m.byteLength,64);
  assert.ok(m[0]*m[5]-m[1]*m[4]>0);
  assert.ok(m[10]>0);
  for(let i=0;i<24;i+=3){
    const x=PLANAR_BEAD_INSTANCE_TEMPLATE[i],y=PLANAR_BEAD_INSTANCE_TEMPLATE[i+1],z=PLANAR_BEAD_INSTANCE_TEMPLATE[i+2];
    for(let axis=0;axis<3;axis++){
      const actual=Math.fround(m[axis]*x+m[axis+4]*y+m[axis+8]*z+m[axis+12]);
      assert.ok(Math.abs(actual-Math.fround(expanded.positions[i+axis]))<=1e-5);
    }
  }
}
assert.deepEqual(Array.from(planarBeadInstanceMatrix(bead),v=>v===0?0:v),
  Array.from(new Float32Array([10,0,0,0,0,0.4,0,0,0,0,0.2,0,1,2,0,1])));
for(const s of [null,{...bead,wipe:true},{...bead,z2:0.3},{...bead,x2:1},
  {...bead,annotatedWidthMm:NaN},{...bead,sourceMotion:"G2"}]){
  assert.equal(planarBeadInstanceMatrix(s),null);
}
// Find a representable expanded envelope at a large translation where the
// Float32 instance arithmetic is not safe enough; retain the old geometry.
const far={...bead,x1:99990.003,y1:99990.003,x2:99999.013,y2:99991.021};
assert.ok(planarBeadEnvelope(far));
assert.equal(planarBeadInstanceMatrix(far),null);
// Buffer-only cost at 20k eligible beads in a single bucket (32-bit indices).
assert.equal(20_000*64+24*4+36*2,1_280_168);
assert.equal(20_000*(24*4+36*4),4_800_000);
// Compare the guarded decision against the full buffer cost including a
// possible index-width transition (r180 reserves index 65535).
const expandedBytes=n=>n*(96+36*(n*8-1>=65535?4:2));
for(let n=0;n<20_000;n++){
  assert.equal(canAppendSingletonBead(n),expandedBytes(n+1)-expandedBytes(n)<232,n);
}
for(const n of [-1,0.5,NaN,Infinity,"0",null])assert.equal(canAppendSingletonBead(n),false);
console.log("PASS: shared-template bead instance transforms, precision fallback and buffer sizing");
console.log("PASS: singleton merge cost including r180 index-width boundary");
