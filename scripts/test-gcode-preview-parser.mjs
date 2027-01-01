import assert from 'node:assert/strict';
import {parseGcodeToolpaths,isPlanarLayerSegment} from './gcode-preview-parser.mjs';
import {gcodeSelectorColor} from './gcode-tool-colors.mjs';
const sample=`G21
G90
M82
G92 E0
G0 X10 Y10 Z0.2
G1 X20 Y10 E1
G1 X20 Y20 E2
G0 X10 Y20
G1 X10 Y10 E3
G0 Z0.4
M83
G91
G1 X10 E0.6
G1 Y10 E0.6
G0 X-20
G92 E0
G2 X1 Y1 I1 J0
`;
const result=parseGcodeToolpaths(sample);
assert.equal(result.extrusions,5);
assert.ok(result.travels>4, 'the final clockwise arc is tessellated as travel');
assert.equal(result.skippedArcs,0);
assert.equal(result.renderedArcs,1);
assert.deepEqual(result.layers.map(layer=>layer.z),[0.2,0.4]);
assert.equal(result.layers[0].segments[0].x2,10);
assert.equal(result.layers[1].segments[1].x2,20);
assert.throws(()=>parseGcodeToolpaths('G1 X10', {maxSegments:0}), /complex/);
assert.throws(()=>parseGcodeToolpaths('G1 X100001'), /limits/);
// Quarter-circle: XY I/J are relative to the move start by default.
const arc=parseGcodeToolpaths("G21\nG90\nM82\nG0 X10 Y0 Z0.2\nG3 X0 Y10 I-10 J0 E1\nG1 X0 Y20 E2");
assert.equal(arc.renderedArcs,1);
assert.equal(arc.skippedArcs,0);
assert.ok(arc.extrusions>2);
const path=arc.layers[0].segments;
assert.deepEqual([path[1].x1,path[1].y1],[10,0]);
assert.ok(path.some(p=>p.x2>6.5&&p.x2<7.5&&p.y2>6.5&&p.y2<7.5));
assert.deepEqual([path.at(-1).x1,path.at(-1).y1,path.at(-1).x2,path.at(-1).y2],[0,10,0,20]);
// Full circles must be visualized, even with no explicit X/Y endpoint.
const circle=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG2 I-10 J0 E1");
assert.equal(circle.renderedArcs,1);
assert.ok(circle.extrusions>=36);
assert.ok(Math.abs(circle.layers[0].segments.at(-1).x2-10)<1e-8);
// A supported R semicircle is rendered; subsequent XY/E modal motion still aligns.
const semicircleFollowed=parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 R5 E1\nG1 X20 Y0 E2");
assert.equal(semicircleFollowed.renderedArcs,1);
assert.equal(semicircleFollowed.skippedArcs,0);
assert.deepEqual([semicircleFollowed.layers[0].segments.at(-1).x1,semicircleFollowed.layers[0].segments.at(-1).x2],[10,20]);
// Helical G17 XY arcs interpolate Z linearly, not as a horizontal chord.
// The destination layer groups the entire arc so the 2D picker remains bounded.
const helix=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG3 X0 Y10 Z0.4 I-10 J0 E1\nG1 X0 Y20 E2");
assert.equal(helix.renderedArcs,1);
assert.equal(helix.skippedArcs,0);
assert.deepEqual(helix.layers.map(layer=>layer.z),[0.2,0.4]);
const helixParts=helix.layers.at(-1).segments.slice(0,-1);
assert.ok(helixParts.length>=15);
assert.equal(helixParts[0].z1,0.2);
assert.ok(helixParts.every(p=>p.z2>p.z1));
assert.ok(Math.abs(helixParts.at(-1).z2-0.4)<1e-9);
assert.deepEqual([helix.layers.at(-1).segments.at(-1).y1,helix.layers.at(-1).segments.at(-1).y2],[10,20]);

 // 2D must never project helical/vertical-plane deposition as a horizontal
 // line at the commanded destination layer. 3D keeps every XYZ segment.
assert.ok(helixParts.every(p=>!isPlanarLayerSegment(p,0.4)));
assert.ok(isPlanarLayerSegment(helix.layers.at(-1).segments.at(-1),0.4));
assert.equal(isPlanarLayerSegment({z1:0.2,z2:0.4},0.4),false);
assert.equal(isPlanarLayerSegment({z1:0.2,z2:0.2},0.4),false);
assert.equal(isPlanarLayerSegment({z1:0.20049,z2:0.20049},0.2),true);
assert.equal(isPlanarLayerSegment({z1:0.2,z2:0.2},NaN),false);
assert.equal(isPlanarLayerSegment({z1:NaN,z2:0.2},0.2),false);
assert.equal(isPlanarLayerSegment({},0.2),true); // old records without source heights
const zOnlyTravel=parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG0 Z0.4\nG1 X10 E1");
assert.equal(isPlanarLayerSegment(zOnlyTravel.layers.at(-1).segments[0],0.4),false);
assert.equal(isPlanarLayerSegment(zOnlyTravel.layers.at(-1).segments[1],0.4),true);

// A full-circle helix has no XY endpoint displacement but still winds in 3D.
const risingCircle=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG2 Z0.6 I-10 J0 E1");
assert.equal(risingCircle.renderedArcs,1);
assert.ok(risingCircle.layers.at(-1).segments.length>=36);
assert.equal(risingCircle.layers.at(-1).segments[0].z1,0.2);
assert.ok(Math.abs(risingCircle.layers.at(-1).segments.at(-1).z2-0.6)<1e-9);
assert.ok(Math.abs(risingCircle.layers.at(-1).segments.at(-1).x2-10)<1e-9);
const rHelix=parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 Z0.7 R5 E1");
assert.equal(rHelix.renderedArcs,1);
assert.equal(rHelix.layers.at(-1).segments.at(-1).z2,0.7);
const relativeHelix=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG91\nG3 X-10 Y10 Z0.3 I-10 J0 E1");
assert.equal(relativeHelix.renderedArcs,1);
assert.ok(Math.abs(relativeHelix.layers.at(-1).segments.at(-1).z2-0.5)<1e-9);
// Non-XY planes remain unsupported and may not become fake straight chords;
// their endpoint still advances for the next valid motion.
const otherPlane=parseGcodeToolpaths("G18\nG2 X10 Z1 I5 E1\nG1 X20 E2");
assert.equal(otherPlane.skippedArcs,1);
assert.equal(otherPlane.layers.at(-1).segments.at(-1).x1,10);
// G18/G19 use the K word for a Z-center offset. The preview deliberately
// omits their curves, but must still advance XYZ/E before a later G1.
// Otherwise the later extrusion is falsely drawn from the old endpoint.
for(const [plane,arc,next,axis] of [
  ["G18","G2 X10 Z1 I5 K0 E1","G1 X20 E2","x"],
  ["G19","G3 Y10 Z1 J5 K0 E1","G1 Y20 E2","y"],
]){
  const nonXY=parseGcodeToolpaths(`G21\nG90\nM82\n${plane}\nG0 X0 Y0 Z0\n${arc}\n${next}`);
  assert.equal(nonXY.renderedArcs,0);
  assert.equal(nonXY.skippedArcs,1);
  assert.equal(nonXY.skippedMalformedMotion,0);
  assert.equal(nonXY.extrusions,1);
  const deposited=nonXY.layers.at(-1).segments.at(-1);
  assert.equal(deposited[axis+"1"],10);
  assert.equal(deposited[axis+"2"],20);
  assert.equal(deposited.z1,1);
  assert.equal(deposited.z2,1);
}
// K is not a center offset of the supported G17 XY plane. Reject the
// geometry as unhandled while preserving its commanded endpoint and E.
const xyWithK=parseGcodeToolpaths("G17\nG90\nM82\nG0 X10 Y0 Z0.2\nG3 X0 Y10 I-10 J0 K1 E1\nG1 X0 Y20 E2");
assert.equal(xyWithK.renderedArcs,0);
assert.equal(xyWithK.skippedArcs,1);
assert.equal(xyWithK.skippedMalformedMotion,0);
assert.deepEqual(xyWithK.layers.at(-1).segments.at(-1).y1,10);
assert.deepEqual(xyWithK.layers.at(-1).segments.at(-1).y2,20);
// A K word on linear moves is still unsupported: it cannot shift modal
// XYZ/E or silently create a false extrusion.
const linearWithK=parseGcodeToolpaths("G90\nM82\nG1 X10 K1 E1\nG1 X20 E2");
assert.equal(linearWithK.skippedMalformedMotion,1);
assert.deepEqual(linearWithK.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,20]]);
console.log("PASS: invalid G18/G19 arcs preserve modal endpoints");

// Bounded vertical-plane arcs are now tessellated in real XYZ (not a
// misleading XY chord). G18 uses a right-handed ZX basis, G19 a YZ basis.
const verticalXZ=parseGcodeToolpaths("G21\nG90\nM82\nG0 X0 Y0 Z10\nG18\nG3 X10 Y5 Z0 I0 K-10 E1\nG1 X20 E2");
assert.equal(verticalXZ.renderedArcs,1);
assert.equal(verticalXZ.skippedArcs,0);
assert.equal(verticalXZ.skippedMalformedMotion,0);
const xzSegments=verticalXZ.layers.find(l=>l.z===0).segments;
assert.ok(xzSegments.some(p=>p.x2>6.5&&p.x2<7.5&&p.z2>6.5&&p.z2<7.5),
  'G18 midpoint should lie on the XZ quarter circle');
assert.ok(xzSegments.slice(0,-1).every(p=>p.y2>=p.y1&&p.y2<=5),
  'G18 third-axis Y helix must be interpolated');
assert.deepEqual([xzSegments.at(-1).x1,xzSegments.at(-1).x2,
  xzSegments.at(-1).y1,xzSegments.at(-1).z1],[10,20,5,0]);
assert.ok(xzSegments.slice(0,-1).every(p=>!isPlanarLayerSegment(p,0)));
assert.ok(isPlanarLayerSegment(xzSegments.at(-1),0));

const verticalYZ=parseGcodeToolpaths("G21\nG90\nM82\nG0 X0 Y10 Z0\nG19\nG3 X5 Y0 Z10 J-10 K0 E1\nG1 Y-10 E2");
assert.equal(verticalYZ.renderedArcs,1);
assert.equal(verticalYZ.skippedArcs,0);
const yzSegments=verticalYZ.layers.find(l=>l.z===10).segments;
assert.ok(yzSegments.some(p=>p.y2>6.5&&p.y2<7.5&&p.z2>6.5&&p.z2<7.5),
  'G19 midpoint should lie on the YZ quarter circle');
assert.ok(yzSegments.slice(0,-1).every(p=>p.x2>=p.x1&&p.x2<=5),
  'G19 third-axis X helix must be interpolated');
assert.deepEqual([yzSegments.at(-1).y1,yzSegments.at(-1).y2,
  yzSegments.at(-1).x1,yzSegments.at(-1).z1],[0,-10,5,10]);

for(const input of [
  "G18\nG0 X0 Z10\nG3 X10 Z0 R10 E1",
  "G19\nG0 Y10 Z0\nG3 Y0 Z10 R10 E1",
  "G18\nG0 X10 Z0\nG2 X0 Z10 I-10 K0 E1",
  "G18\nG0 X0 Z10\nG90.1\nG3 X10 Z0 I0 K0 E1",
  "G19\nG0 Y10 Z0\nG91\nG3 Y-10 Z10 J-10 K0 E1",
]){
  const rotated=parseGcodeToolpaths(input);
  assert.equal(rotated.renderedArcs,1,input);
  assert.equal(rotated.skippedArcs,0,input);
}
const verticalCircle=parseGcodeToolpaths("G18\nG0 X10 Z0\nG2 I-10 K0 E1");
assert.equal(verticalCircle.renderedArcs,1);
assert.ok(verticalCircle.extrusions>=36);
const invalidVertical=parseGcodeToolpaths("G18\nG0 X0 Z10\nG3 X10 Z0 I0 K-10 J1 E1\nG1 X20 E2");
assert.equal(invalidVertical.renderedArcs,0);
assert.equal(invalidVertical.skippedArcs,1);
assert.equal(invalidVertical.extrusions,1);
assert.equal(invalidVertical.layers.find(l=>l.z===0).segments.at(-1).x1,10);
const repeatTurnVertical=parseGcodeToolpaths("G19\nG0 Y10 Z0\nG3 Y0 Z10 J-10 K0 P2 E1\nG1 Y-10 E2");
assert.equal(repeatTurnVertical.renderedArcs,0);
assert.equal(repeatTurnVertical.skippedArcs,1);
assert.equal(repeatTurnVertical.layers.at(-1).segments.at(-1).y1,0);
assert.throws(()=>parseGcodeToolpaths("G18\nG0 X0 Z10\nG3 X10 Z0 I0 K-10 E1",{maxSegments:4}),/complex/);
console.log("PASS: bounded G18/G19 vertical arcs and helices render real 3D geometry; invalid/extra-turn forms omit safely");

// Relative XYZ and explicit absolute I/J center semantics.
const relative=parseGcodeToolpaths("G90\nG0 X10 Y0 Z0.2\nG91\nG3 X-10 Y10 I-10 J0 E1");
assert.equal(relative.renderedArcs,1);
const absCenter=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG90.1\nG3 X0 Y10 I0 J0 E1");
assert.equal(absCenter.renderedArcs,1);
assert.throws(()=>parseGcodeToolpaths("G0 X10 Y0\nG3 X0 Y10 I-10 J0 E1",{maxSegments:2}),/complex/);
assert.throws(()=>parseGcodeToolpaths("G0 X0",{maxSegments:-1}),/budget/);

// R radius center selection: positive R is the minor path, negative R the
// major path. Both must end exactly at the commanded point.
const rMinor=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG3 X0 Y10 R10 E1\nG1 X0 Y20 E2");
const rMajor=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG3 X0 Y10 R-10 E1\nG1 X0 Y20 E2");
const rClockwise=parseGcodeToolpaths("G0 X10 Y0 Z0.2\nG2 X0 Y10 R10 E1");
assert.equal(rMinor.renderedArcs,1);
assert.equal(rMajor.renderedArcs,1);
assert.equal(rClockwise.renderedArcs,1);
assert.ok(rMinor.segments<rMajor.segments, 'negative R takes the long way');
assert.ok(rMinor.layers[0].segments.some(p=>p.x2>6.5&&p.x2<7.5&&p.y2>6.5&&p.y2<7.5));
assert.deepEqual([rMajor.layers[0].segments.at(-1).x1,rMajor.layers[0].segments.at(-1).y1],[0,10]);
assert.ok(rClockwise.layers[0].segments.some(p=>p.x2<3.5&&p.y2<3.5));
const rSemicircle=parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 R5 E1");
assert.equal(rSemicircle.renderedArcs,1);
assert.ok(rSemicircle.layers[0].segments.some(p=>p.y2>4.9));
const invalidRadius=parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 R4 E1\nG1 X20 Y0 E2");
assert.equal(invalidRadius.skippedArcs,1);
assert.deepEqual([invalidRadius.layers[0].segments.at(-1).x1,invalidRadius.layers[0].segments.at(-1).x2],[10,20]);
assert.equal(parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 R10").skippedArcs,1);
assert.equal(parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 R5 I5").skippedArcs,1);
assert.equal(parseGcodeToolpaths("G0 X0 Y0 Z0.2\nG2 X10 Y0 R-5").skippedArcs,1);
const inchRadius=parseGcodeToolpaths("G20\nG0 X1 Y0 Z0.01\nG3 X0 Y1 R1");
assert.equal(inchRadius.renderedArcs,1);
assert.throws(()=>parseGcodeToolpaths("G0 X10 Y0\nG3 X0 Y10 R10",{maxSegments:2}),/complex/);
// Auxiliary G2/G3 P words can represent multiple turns in some firmware.
// Without implementing their semantics, drawing a single-turn arc is wrong.
// S is also not interpreted; omit these arcs but preserve the commanded
// modal endpoint for the next supported linear move.
for(const auxiliary of ["P2","S1"]){
  const omitted=parseGcodeToolpaths("G90\nM82\nG0 X0 Y0 Z0.2\nG2 X10 Y0 R5 "+auxiliary+" E1\nG1 X20 Y0 E2");
  assert.equal(omitted.renderedArcs,0);
  assert.equal(omitted.skippedArcs,1);
  assert.equal(omitted.skippedMalformedMotion,0);
  assert.equal(omitted.extrusions,1);
  assert.deepEqual(omitted.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.x2]),[[10,20]]);
}
// Non-arc unhandled words must not change XYZ/E modal state or generate a
// phantom deposition path, including malformed G92 coordinate resets.
const ignoredAuxLinear=parseGcodeToolpaths("G90\nM82\nG1 X10 P2 E1\nG1 X20 E2");
assert.equal(ignoredAuxLinear.skippedMalformedMotion,1);
assert.deepEqual(ignoredAuxLinear.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,20]]);
const ignoredAuxReset=parseGcodeToolpaths("G90\nM82\nG1 X10 E1\nG92 X99 S1\nG1 X20 E2");
assert.equal(ignoredAuxReset.skippedMalformedMotion,1);
assert.deepEqual(ignoredAuxReset.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,10],[10,20]]);
console.log("PASS: unsupported auxiliary arc words omit misleading paths while retaining modal endpoints");

console.log('PASS: bounded XY planar/helical arcs (CW, CCW, full circle, absolute/relative center), R minor/major, Z interpolation and skipped endpoint safety');
console.log('PASS: G-code linear extrusion, travel, layers, relative moves, safety limits');

// Material preview labels are the explicit T selectors, not filament slots or nozzle count.
// T1000 (reserved vendor command) must not be reported as a material label.
const multiToolGcode=[
  "G90","M82","G0 X0 Y0 Z0.2","T0","G1 X10 Y0 E1",
  "T3","G92 E0","G1 X20 Y0 E2","T1000","G1 X30 Y0 E3",
  "N15 T2","G92 E0","G1 X40 Y0 E4"
].join("\n");
const labeled=parseGcodeToolpaths(multiToolGcode);
assert.deepEqual(labeled.selectedToolIds,[0,2,3]);
assert.deepEqual(labeled.extrusionSegmentsByTool,{"0":1,"2":1,"3":2});
assert.deepEqual(labeled.layers[0].segments.filter(s=>s.extrusion).map(s=>s.toolId),[0,3,3,2]);
assert.equal(labeled.extrusions,4);
const noTool=parseGcodeToolpaths("G1 X1 Y1 E1");
assert.deepEqual(noTool.selectedToolIds,[]);
assert.deepEqual(noTool.extrusionSegmentsByTool,{unselected:1});
assert.equal(noTool.layers[0].segments[0].toolId,null);
assert.equal(gcodeSelectorColor(0,false),gcodeSelectorColor(3,false));
assert.notEqual(gcodeSelectorColor(0,true),gcodeSelectorColor(3,true));
assert.equal(gcodeSelectorColor(null,true),gcodeSelectorColor(0,false));
assert.throws(()=>gcodeSelectorColor(256,true),/selector/);
// The supplied real X1E G-code unloads filament using M620 S255 / T255.
// This vendor sentinel is not a third material. Subsequent deposition is unlabeled.
const afterUnload=parseGcodeToolpaths("G90\nM82\nT0\nG1 X1 Y0 E1\nT255\nG1 X2 Y0 E2\nT1000\nG1 X3 Y0 E3");
assert.deepEqual(afterUnload.selectedToolIds,[0]);
assert.deepEqual(afterUnload.layers[0].segments.map(s=>s.toolId),[0,null,null]);
assert.deepEqual(afterUnload.extrusionSegmentsByTool,{"0":1,unselected:2});
console.log("PASS: tool-aware G-code toolpaths, vendor T1000 guard, 2D/3D palette mapping");

// Absolute E is not portable across a real T-selector change. In Marlin,
// tool-change may reset E to zero; other firmwares may restore per-tool E.
// The first post-switch absolute E move re-anchors but must not be plotted.
for(const [previousE,firstNewE,secondNewE] of [[5,100,101],[100,0,1]]){
  const changed=parseGcodeToolpaths([
    "G90","M82","G0 X0 Y0 Z0.2","T0",`G1 X10 E${previousE}`,
    "T1",`G1 X20 E${firstNewE}`,`G1 X30 E${secondNewE}`
  ].join("\n"));
  assert.equal(changed.skippedUnlocatedMotions,1);
  assert.equal(changed.extrusions,2);
  assert.deepEqual(changed.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.x2,s.toolId]),
    [[0,10,0],[20,30,1]]);
}
const reanchoredTool=parseGcodeToolpaths(
  "G90\nM82\nT0\nG1 X10 E5\nT1\nG92 E0\nG1 X20 E1");
assert.equal(reanchoredTool.skippedUnlocatedMotions,0);
assert.deepEqual(reanchoredTool.extrusionSegmentsByTool,{"0":1,"1":1});

// Same-tool reselection and reserved T255/T1000 labels cannot create an
// artificial E discontinuity. A real T after T255 still compares with the
// last explicit material selector instead of treating T255 as a new tool.
const repeatedTool=parseGcodeToolpaths(
  "G90\nM82\nT0\nG1 X10 E1\nT0\nG1 X20 E2\nT255\nT1000\nT0\nG1 X30 E3");
assert.equal(repeatedTool.skippedUnlocatedMotions,0);
assert.equal(repeatedTool.extrusions,3);
const afterSentinelSwitch=parseGcodeToolpaths(
  "G90\nM82\nT0\nG1 X10 E1\nT255\nT1\nG1 X20 E2\nG1 X30 E3");
assert.equal(afterSentinelSwitch.skippedUnlocatedMotions,1);
assert.deepEqual(afterSentinelSwitch.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,10],[20,30]]);

// Relative E can be classified from its signed word without knowing the
// absolute E origin. Returning to M82 must still obtain a fresh anchor.
const relativeAfterTool=parseGcodeToolpaths(
  "G90\nM82\nT0\nG1 X10 E10\nT1\nM83\nG1 X20 E0.4\nM82\nG1 X30 E12\nG1 X40 E13");
assert.equal(relativeAfterTool.skippedUnlocatedMotions,1);
assert.deepEqual(relativeAfterTool.layers[0].segments.map(s=>[s.x1,s.x2,s.extrusion]),
  [[0,10,true],[10,20,true],[30,40,true]]);
console.log("PASS: tool-change absolute E discontinuity, G92 recovery, relative E, vendor selectors");


// A malformed word must not be silently shortened and plotted. Preserve
// the last valid modal position when rejecting the whole movement.
const malformed=parseGcodeToolpaths(
  "G90\nM82\nG1 X10oops Y5 E1\nG1 X20 Y0 E2\nG1 X30 Y0 E3"
);
assert.equal(malformed.skippedMalformedMotion,1);
assert.equal(malformed.extrusions,2);
assert.deepEqual(
  malformed.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,20],[20,30]]
);
const duplicateWords=parseGcodeToolpaths("G1 X10 X20 E1\nG1 X5 E2");
assert.equal(duplicateWords.skippedMalformedMotion,1);
assert.equal(duplicateWords.extrusions,1);
assert.equal(duplicateWords.layers[0].segments[0].x1,0);
const malformedChecksum=parseGcodeToolpaths("G1 X10 E1*99\nG1 X2 E2");
assert.equal(malformedChecksum.skippedMalformedMotion,1);
assert.equal(malformedChecksum.extrusions,1);
const compact=parseGcodeToolpaths("G90\nM82\nG1X10Y0Z0.2E1F1200\nN15G1X20Y0E2");
assert.equal(compact.skippedMalformedMotion,0);
assert.equal(compact.extrusions,2);
assert.deepEqual(compact.layers[0].segments.map(s=>s.x2),[10,20]);
const signedExponent=parseGcodeToolpaths("G1 X1E+1 Y0 E1");
assert.equal(signedExponent.skippedMalformedMotion,0);
assert.equal(signedExponent.layers[0].segments[0].x2,10);
const unsupportedAxis=parseGcodeToolpaths("G1 X10 A10 E1\nG1 X2 E2");
assert.equal(unsupportedAxis.skippedMalformedMotion,1);
// Commanded F is modal and measured in mm/min, not realized head speed.
// It applies to extrusion and travel, survives movements without F, and
// follows G20/G21 unit changes. Reject bad F without changing position.
const modalFeed=parseGcodeToolpaths("G21\nG90\nM82\nG0 X10 F2400\nG1 X20 E1 F1200\nG1 X30 E2\nG1 X40 E3 F900");
assert.deepEqual(modalFeed.layers[0].segments.map(s=>s.feedrateMmMin),[2400,1200,1200,900]);
const inchFeed=parseGcodeToolpaths("G20\nG1 X1 E1 F60\nG1 X2 E2");
assert.deepEqual(inchFeed.layers[0].segments.map(s=>s.feedrateMmMin),[1524,1524]);
const badFeed=parseGcodeToolpaths("G90\nM82\nG1 X10 E1 F0\nG1 X20 E2 F1200\nG1 X30 E3 Fbad\nG1 X40 E4");
assert.equal(badFeed.skippedMalformedMotion,2);
assert.deepEqual(badFeed.layers[0].segments.map(s=>[s.x1,s.x2,s.feedrateMmMin]),
  [[0,20,1200],[20,40,1200]]);
assert.equal(parseGcodeToolpaths("G1 X1 E1").layers[0].segments[0].feedrateMmMin,null);
// Read-only positive E witness enables actual feature-specific flow
// comparison. Travel, retract, unretraction without XY and arcs must not
// masquerade as physical deposited material or per-chord arc extrusion.
const eWitness=parseGcodeToolpaths([
  'G21','G90','M82','G0 X0 Y0 Z0.2',
  'G1 X10 Y0 E1','G1 E0.8','G1 E1.1','G1 X20 E2.1',
  'M83','G1 X30 E0.4','G1 X40 E-0.1','G1 X50 E0.3',
  'G20','G1 X2 E0.1'
].join('\n'));
assert.deepEqual(eWitness.layers[0].segments
  .map(s=>Number(s.commandedPositiveEMm.toFixed(3))),[0,1,1,0.4,0,0.3,2.54]);
assert.equal(parseGcodeToolpaths('G90\nM82\nG2 X0 Y0 I1 J0 E1')
  .layers[0].segments[0].commandedPositiveEMm,null,
  'Arc tessellation must not invent per-chord commanded E');
console.log('PASS: linear positive-E witness tracks M82/M83, retracts and inch units; arcs unallocated');
console.log("PASS: modal commanded feedrate in mm/min, inch conversion, missing F and invalid F safety");
console.log("PASS: full-word lexing rejects malformed/duplicate/unknown motion words without phantom paths; compact numeric G-code supported");


// Preserve explicit slicer feature tags on real deposited path segments.
// Mere mentions of "gap infill" in config comments must NOT classify motion.
const typed=parseGcodeToolpaths([
  "; gap infill speed = 2", "G90", "M82", "G0 X0 Y0 Z0.2 F2400",
  ";TYPE:Outer wall", "G1 X10 Y0 E1 F1200",
  "; FEATURE: Gap infill", "G1 X20 Y0 E2 F120",
  ";TYPE:Sparse infill", "G1 X30 Y0 E3 F900",
  "; arbitrary gap infill note", "G1 X40 Y0 E4"
].join("\n"));
assert.deepEqual(typed.layers[0].segments.filter(s=>s.extrusion).map(s=>s.feature),
  ["outer wall","gap infill","sparse infill","sparse infill"]);
assert.deepEqual(typed.extrusionSegmentsByFeature,
  {"outer wall":1,"gap infill":1,"sparse infill":2});
const typedGap=typed.layers[0].segments.filter(s=>s.extrusion&&s.feature==="gap infill");
assert.deepEqual(typedGap.map(s=>s.feedrateMmMin),[120]);
// Ignore inline annotation that would ambiguously apply to a movement.
const inline=parseGcodeToolpaths("G90\nM82\nG1 X10 E1 F120 ;TYPE:Gap infill");
assert.deepEqual(inline.extrusionSegmentsByFeature,{unclassified:1});
// Feature labels alone are NOT evidence of an actual extruded gap-fill path.
const tagWithoutDeposition=parseGcodeToolpaths(";TYPE:Gap infill\nG0 X10 F120\nG1 E1");
assert.deepEqual(tagWithoutDeposition.extrusionSegmentsByFeature,{});
// Malformed explicit tags must clear the prior label, not silently attribute
// following extrusion to the last valid feature. Free-text comments still
// leave the current slicer feature intact.
const invalidFeatureTags=parseGcodeToolpaths([
  "G90", "M82", "G0 X0 Y0 Z0.2",
  ";TYPE:Gap infill", "G1 X10 E1",
  ";TYPE:", "G1 X20 E2",
  ";FEATURE:"+"x".repeat(81), "G1 X30 E3",
  ";TYPE:Outer wall", "G1 X40 E4",
  ";FEATURE:gap infill;trailing annotation", "G1 X50 E5",
  "; ordinary gap infill note", "G1 X60 E6",
].join("\n"));
assert.deepEqual(invalidFeatureTags.layers[0].segments.filter(s=>s.extrusion).map(s=>s.feature),
  ["gap infill",null,null,"outer wall",null,null]);
assert.deepEqual(invalidFeatureTags.extrusionSegmentsByFeature,
  {"gap infill":1,unclassified:4,"outer wall":1});
console.log("PASS: invalid explicit TYPE/FEATURE comments clear stale classification");
console.log("PASS: explicit type/feature tag attribution, modal F and comment-only false-positive guard");


// Homing coordinates depend on firmware and machine configuration. Drawing
// from the pre-home numeric position invents a long phantom toolpath. Omit
// the first absolute re-anchor, then resume from its explicitly set position.
const fullHome=parseGcodeToolpaths([
  "G90","M82","G1 X100 Y100 Z0.2 E1","G28",
  "G1 X10 Y10 Z0.2 E2","G1 X20 Y10 E3"
].join("\n"));
assert.equal(fullHome.skippedUnlocatedMotions,1);
assert.equal(fullHome.extrusions,2);
assert.deepEqual(fullHome.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,100],[10,20]]);
assert.ok(!fullHome.layers[0].segments.some(s=>s.x1===100&&s.x2===10));

const partialHome=parseGcodeToolpaths([
  "G90","M82","G1 X100 Y5 Z0.2 E1","G28 X","G91",
  "G1 X5 E1.5","G90","G1 X30 E2","G1 X40 E3"
].join("\n"));
assert.equal(partialHome.skippedUnlocatedMotions,2);
assert.deepEqual(partialHome.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,100],[30,40]]);

// G92 is an explicit origin declaration, so a selective home can be
// re-anchored without inventing the intervening homing movement.
const g92Home=parseGcodeToolpaths(
  "G90\nM82\nG1 X30 Y10 Z0.2 E1\nG28 X0 Y0\nG92 X0 Y0\nG1 X10 Y10 E2");
assert.equal(g92Home.skippedUnlocatedMotions,0);
assert.deepEqual(g92Home.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,30],[0,10]]);

// Unrecognised vendor flags are fail-closed: don't guess which axes moved.
const vendorHome=parseGcodeToolpaths("G90\nG1 X50 Y10 Z0.2\nG28 W\nG1 X10 Y10 Z0.2\nG1 X20");
assert.equal(vendorHome.skippedUnlocatedMotions,1);
assert.deepEqual(vendorHome.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,50],[10,20]]);
const arcAfterHome=parseGcodeToolpaths("G90\nG28\nG3 X10 Y0 Z0.2 I5 J0 E1\nG1 X20 Y0 E2");
assert.equal(arcAfterHome.renderedArcs,0);
assert.equal(arcAfterHome.skippedArcs,1);
assert.deepEqual(arcAfterHome.layers[0].segments.map(s=>[s.x1,s.x2]),[[10,20]]);
console.log("PASS: G28 origin uncertainty avoids phantom paths until absolute XYZ/G92 re-anchoring");


// G53 can command an unobserved machine-coordinate move, and G54/G59.3
// switch to an offset workspace. Neither is a trustworthy continuation
// from the previous work-coordinate point in this read-only preview.
const g53MachineMove=parseGcodeToolpaths([
  "G90","M82","G1 X100 Y0 Z0.2 E1",
  "G53 G0 X250 Y0 Z5","G1 X10 Y0 Z0.2 E2","G1 X20 E3"
].join("\n"));
assert.equal(g53MachineMove.skippedWorkspaceCommands,1);
assert.equal(g53MachineMove.skippedUnlocatedMotions,1);
assert.deepEqual(g53MachineMove.layers[0].segments.map(s=>[s.x1,s.x2]),
  [[0,100],[10,20]],"G53 machine move must not draw an old-to-new path");

const workspaceSwitch=parseGcodeToolpaths([
  "G90","M82","G1 X60 Y2 Z0.2 E1",
  "G54","G1 X10 Y0 Z0.2 E2","G1 X20 E3",
  "G59.3","G92 X0 Y0 Z0.2","G1 X5 E4"
].join("\n"));
assert.equal(workspaceSwitch.skippedWorkspaceCommands,2);
assert.equal(workspaceSwitch.skippedUnlocatedMotions,1);
assert.deepEqual(workspaceSwitch.layers[0].segments.map(s=>[s.x1,s.x2]),
  [[0,60],[10,20],[0,5]]);
const standaloneG53=parseGcodeToolpaths(
  "G90\nG1 X80 Y0 Z0.2\nG53\nG1 X10 Y0 Z0.2\nG1 X20");
assert.equal(standaloneG53.skippedWorkspaceCommands,1);
assert.deepEqual(standaloneG53.layers[0].segments.map(s=>[s.x1,s.x2]),
  [[0,80],[10,20]]);

// If the skipped machine-space command may also modify E, don't infer an
// extrusion/travel label from an invalid modal E delta. Re-anchor on the
// first absolute E (without drawing its uncertain stroke), or via G92 E.
const machineExtruder=parseGcodeToolpaths([
  "G90","M82","G1 X20 Y0 Z0.2 E1",
  "G53 G1 X100 Y0 E5","G92 X0 Y0 Z0.2",
  "G1 X10 E6","G1 X20 E7"
].join("\n"));
assert.equal(machineExtruder.skippedWorkspaceCommands,1);
assert.equal(machineExtruder.skippedUnlocatedMotions,1);
assert.deepEqual(machineExtruder.layers[0].segments.map(s=>[s.x1,s.x2]),
  [[0,20],[10,20]]);
assert.equal(machineExtruder.layers[0].segments.at(-1).extrusion,true);
const machineExtruderG92=parseGcodeToolpaths(
  "G90\nM82\nG1 X20 Y0 Z0.2 E1\nG53 G1 X100 E5\nG92 X0 Y0 Z0.2 E5\nG1 X10 E6");
assert.equal(machineExtruderG92.skippedUnlocatedMotions,0);
assert.deepEqual(machineExtruderG92.layers[0].segments.map(s=>[s.x1,s.x2]),
  [[0,20],[0,10]]);
console.log("PASS: G53 and G54-G59.3 invalidate unknown work/machine coordinates; optional E re-anchoring is conservative");

// A G0/G1 word is modal in standard G-code. Preview must show successive
// parameter-only moves, including compact N-numbered lines, F-only changes
// and G92-origin resets, without accepting unsupported modal arcs/macros.
const implicitLinear=parseGcodeToolpaths([
  "G90","M82","G1 X10 Y0 Z0.2 E1 F1200",
  "X20 E2","N15X30E3","F900","Y10 E4",
  "G0 X40","X45","G92 E0","G1 X50 E1"
].join("\n"));
assert.equal(implicitLinear.extrusions,5);
assert.equal(implicitLinear.travels,2);
assert.deepEqual(
  implicitLinear.layers[0].segments.map(s=>[s.x1,s.y1,s.x2,s.y2]),
  [[0,0,10,0],[10,0,20,0],[20,0,30,0],
   [30,0,30,10],[30,10,40,10],[40,10,45,10],[45,10,50,10]]);
assert.deepEqual(implicitLinear.layers[0].segments.map(s=>s.feedrateMmMin),
  [1200,1200,1200,900,900,900,900]);
assert.equal(implicitLinear.skippedMalformedMotion,0);

// Unknown G modes and ambiguous explicit moves must not make a subsequent
// bare axis line appear printable; require a fresh explicit linear mode.
const implicitGuard=parseGcodeToolpaths([
  "X100 E100","G1 X10 E1","G5 X100","X200 E2",
  "G1 X20 E2","G28","X300 E3","G92 X0 Y0 Z0.2 E0",
  "G1 X5 E1","X10E2","G1 Xbad E3","X500 E4","G1 X15 E3"
].join("\n"));
assert.deepEqual(implicitGuard.layers.flatMap(layer=>layer.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[0,5],[5,10],[10,15]]);
assert.equal(implicitGuard.skippedMalformedMotion,1);
console.log("PASS: bounded explicit G0/G1 modal moves, F-only words and fail-closed modal invalidation");


// Unsupported motion commands may move the head even when the next line
// explicitly says G1. Do not draw a fictitious chord from stale coordinates.
// The first fully specified absolute motion re-anchors XYZ (and absolute E).
const opaqueMotion=parseGcodeToolpaths([
  "G90","M82","G1 X10 Y0 Z0.2 E1 F1200",
  "G5 X100 Y10 E2","G1 X20 Y0 Z0.2 E3","G1 X30 E4",
  "G29","G1 X40 Y0 Z0.2 E5","G1 X50 E6"
].join("\n"));
assert.deepEqual(opaqueMotion.layers.flatMap(layer=>layer.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[20,30],[40,50]]);
assert.equal(opaqueMotion.skippedUnlocatedMotions,2);
// A coordinate-bearing unknown G mode must also break continuity; a plain
// dwell (G4) does not affect XYZ or the G1 modal positioning state.
const opaqueUnknown=parseGcodeToolpaths(
  "G90\nM82\nG1 X10 Y0 Z0.2 E1\nG99 X100\nG1 X20 Y0 Z0.2 E2\nG1 X30 E3");
assert.deepEqual(opaqueUnknown.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[20,30]]);
const harmlessDwell=parseGcodeToolpaths(
  "G90\nM82\nG1 X10 Y0 Z0.2 E1\nG4 P1000\nG1 X20 E2");
assert.deepEqual(harmlessDwell.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[10,20]]);
console.log("PASS: opaque coordinate G commands/probing invalidate uncertain XYZ continuity, dwell remains connected");


// G4 is non-modal: a slicer may omit G1 on its next move. Both P (ms)
// and S (seconds) must preserve the last unambiguous linear mode; no dwell
// segment is drawn or counted as extrusion.
const modalAfterDwell=parseGcodeToolpaths([
  "G90","M82","G1 X10 Y0 Z0.2 E1 F1200",
  "G4 P250","X20 E2","G4 S0.25","N17X30E3",
  "G0 X35","G4 P0","X40","G1 X45 E4"
].join("\n"));
assert.deepEqual(modalAfterDwell.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[10,20],[20,30],[30,35],[35,40],[40,45]]);
assert.equal(modalAfterDwell.extrusions,4);
assert.equal(modalAfterDwell.travels,2);
assert.equal(modalAfterDwell.skippedMalformedMotion,0);
assert.deepEqual(modalAfterDwell.layers[0].segments.map(s=>s.feedrateMmMin),
  [1200,1200,1200,1200,1200,1200]);

// A G4 with motion axes or malformed parameters is not a verified dwell;
// discard modal continuity rather than guessing a line from stale XYZ.
const invalidDwell=parseGcodeToolpaths([
  "G90","M82","G1 X10 Y0 Z0.2 E1",
  "G4 X999","X20 E2","G1 X30 Y0 Z0.2 E3","X40 E4"
].join("\n"));
assert.deepEqual(invalidDwell.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[30,40]]);
assert.equal(invalidDwell.skippedMalformedMotion,1);
assert.equal(invalidDwell.skippedUnlocatedMotions,1);
const negativeDwell=parseGcodeToolpaths(["G1 X10 Y0 Z0.2 E1","G4 P-1","X20 E2","G1 X30 E3"].join("\n"));
assert.deepEqual(negativeDwell.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2]),
  [[0,10],[10,30]]);
assert.equal(negativeDwell.skippedMalformedMotion,1);
console.log("PASS: validated G4 dwell preserves linear modal commands; malformed dwell fails closed");

// Relative E is a commanded delta, not a subtraction of absolute registers.
// A large/unknown register must not erase a representable relative E word;
// switching back to absolute mode after an unknown tool origin still needs
// a fresh anchor. No physical deposition or volumetric-flow claim is made.
const precisionE=parseGcodeToolpaths([
  "G90","M82","T0","G92 E1E+16","G1 X10 Y0 Z0.2",
  "T1","M83","G1 X20 E0.125","G1 X30 E-0.125",
  "G1 X40 E0.25","M82","G1 X50 E5","G1 X60 E5.5"
].join("\n"));
assert.equal(precisionE.skippedUnlocatedMotions,1);
assert.deepEqual(precisionE.layers[0].segments.map(s=>[s.x2,s.extrusion,s.commandedPositiveEMm]),
  [[10,false,0],[20,true,0.125],[30,false,0],[40,true,0.25],[60,true,0.5]]);
const preciseInches=parseGcodeToolpaths("G92 E1E+16\nG20\nM83\nG1 X1 E0.01");
assert.ok(Math.abs(preciseInches.layers[0].segments[0].commandedPositiveEMm-0.254)<1e-12);
assert.throws(()=>parseGcodeToolpaths("M82\nG92 E-1E+308\nG1 X10 E1E+308"),/Extrusion delta exceeds preview limits/);
assert.throws(()=>parseGcodeToolpaths("M82\nG92 E1E+308\nG1 X10 E-1E+308"),/Extrusion delta exceeds preview limits/);
console.log("PASS: relative E witness avoids register cancellation; nonfinite absolute deltas refused");


// Pinned desktop process_G1 treats Z-only positive E as Travel; an E-only
// unretract has no path, but both still update the modal extrusion register.
for(const [mode,commands] of [
  ["M82",["G1 Z0.6 E2","G1 E3","G1 X20 Z0.8 E4"]],
  ["M83",["G1 Z0.6 E1","G1 E1","G1 X20 Z0.8 E1"]],
]){
  const zExtrude=parseGcodeToolpaths([
    "G90",mode,";TYPE:Outer wall","G1 X10 Z0.2 E1",
    ...commands
  ].join("\n"));
  const paths=zExtrude.layers.flatMap(l=>l.segments);
  assert.equal(paths.length,3);
  assert.equal(zExtrude.extrusions,2);
  assert.equal(zExtrude.travels,1);
  assert.deepEqual(zExtrude.extrusionSegmentsByFeature,{"outer wall":2});
  assert.deepEqual(paths.map(s=>[s.x1,s.x2,s.z1,s.z2,s.extrusion,s.commandedPositiveEMm]),
    [[0,10,0,0.2,true,1],[10,10,0.2,0.6,false,0],[10,20,0.6,0.8,true,1]]);
}
console.log("PASS: Z-only positive E is travel; E-only and Z-only preserve the next XY extrusion delta");

// Pinned desktop gives explicit wipe tags precedence over E-sign classification.
// Keep wipe paths in the non-deposition bucket and preserve the modal E register.
for(const [mode,commands] of [
  ["M82",["G1 X20 E1.5","G1 X30 E1","G1 X40 E2"]],
  ["M83",["G1 X20 E0.5","G1 X30 E-0.5","G1 X40 E1"]],
]){
  const wipe=parseGcodeToolpaths([
    "G90",mode,"T0","; FEATURE: Outer wall","G1 X10 Z0.2 E1",
    "; WIPE_START",commands[0],commands[1],";WIPE_END",commands[2]
  ].join("\n"));
  const paths=wipe.layers.flatMap(l=>l.segments);
  assert.deepEqual(paths.map(s=>[s.x2,s.extrusion,s.wipe===true,s.commandedPositiveEMm]),
    [[10,true,false,1],[20,false,true,0],[30,false,true,0],[40,true,false,1]]);
  assert.equal(wipe.extrusions,2);
  assert.equal(wipe.travels,2);
  assert.deepEqual(wipe.extrusionSegmentsByFeature,{"outer wall":2});
  assert.deepEqual(wipe.extrusionSegmentsByTool,{"0":2});
}
const wipeArc=parseGcodeToolpaths([
  "M83","G1 X10 Z0.2 E1",";WIPE_START","G3 X0 Y10 I-10 J0 E1",
  "; WIPE_END","G1 X0 Y20 E1"
].join("\n"));
const wipeArcPaths=wipeArc.layers.flatMap(l=>l.segments);
const wipeArcSegments=wipeArcPaths.filter(s=>s.sourceMotion==="G3");
assert.equal(wipeArc.renderedArcs,1);
assert.ok(wipeArcSegments.length>1);
assert.ok(wipeArcSegments.every(s=>!s.extrusion&&s.wipe===true));
assert.deepEqual([wipeArcSegments.at(-1).x2,wipeArcSegments.at(-1).y2],[0,10]);
assert.equal(wipeArcPaths.at(-1).commandedPositiveEMm,1);
assert.equal(wipeArc.extrusions,2);

const notWipe=parseGcodeToolpaths([
  "M83","G1 X10 E1 ; WIPE_START","; WIPE_TOWER_START",
  "G1 X20 E1","; WIPE_START unrelated","G1 X30 E1",";WIPE_TOWER_END",
  "G1 X40 E1"
].join("\n"));
assert.equal(notWipe.extrusions,4);
assert.ok(notWipe.layers.flatMap(l=>l.segments).every(s=>s.wipe!==true));
console.log("PASS: standalone wipe markers suppress deposition counts while retaining geometry and modal E");


// Stationary E changes are points, not invented zero-length line segments.
// Wipe takes precedence; moving negative E stays travel, and G92 is not a move.
for(const [mode,commands] of [
  ["M82",["G1 E0.5","G1 E1","G1 X20 E0.75","G1 E0.25","G1 E0.75","G1 X30 E1.75"]],
  ["M83",["G1 E-0.5","G1 E0.5","G1 X20 E-0.25","G1 E-0.5","G1 E0.5","G1 X30 E1"]],
]){
  const result=parseGcodeToolpaths([
    "G90",mode,"T0","G1 X10 Z0.2 E1",commands[0],commands[1],
    commands[2],";WIPE_START",commands[3],commands[4],";WIPE_END",commands[5]
  ].join("\n"),{includeSourceLine:true});
  assert.deepEqual(result.retractionEvents,[
    {type:"retract",x:10,y:0,z:0.2,commandedDeltaEMm:-0.5,toolId:0,sourceMotion:"G1",sourceLine:5},
    {type:"unretract",x:10,y:0,z:0.2,commandedDeltaEMm:0.5,toolId:0,sourceMotion:"G1",sourceLine:6}
  ]);
  assert.equal(result.segments,3);
  assert.equal(result.extrusions,2);
  assert.equal(result.travels,1);
  assert.equal(result.layers[0].segments.at(-1).commandedPositiveEMm,1);
}
const pointsOnly=parseGcodeToolpaths("M83\nG92 E12\nG1 E-1\nG1 E1\nG1 E0\nG1 F1200");
assert.equal(pointsOnly.segments,0);
assert.deepEqual(pointsOnly.layers,[]);
assert.deepEqual(pointsOnly.retractionEvents.map(e=>[e.type,e.commandedDeltaEMm]),
  [["retract",-1],["unretract",1]]);
assert.ok(pointsOnly.retractionEvents.every(e=>!("sourceLine" in e)));
const unknownPoint=parseGcodeToolpaths([
  "M82","T0","G1 X10 Z0.2 E1","T1","G1 E5","G1 E4",
  "G28","G1 E3","G92 X0 Y0 Z0.2 E3","G1 E4"
].join("\n"));
assert.deepEqual(unknownPoint.retractionEvents.map(e=>[e.type,e.x,e.commandedDeltaEMm,e.toolId]),
  [["retract",10,-1,1],["unretract",0,1,1]]);
const inchPoint=parseGcodeToolpaths("G20\nM83\nG1 E-0.01");
assert.ok(Math.abs(inchPoint.retractionEvents[0].commandedDeltaEMm+0.254)<1e-12);
assert.throws(()=>parseGcodeToolpaths("M83\nG1 E-1",{maxSegments:0}),/complex/);
assert.throws(()=>parseGcodeToolpaths("M83\nG1 X10\nG1 E-1",{maxSegments:1}),/complex/);
assert.throws(()=>parseGcodeToolpaths("M83\nG1 E-1\nG1 X10",{maxSegments:1}),/complex/);
assert.equal(parseGcodeToolpaths("M83\nG1 E-1\nG1 X10",{maxSegments:2}).segments,1);
console.log("PASS: bounded stationary retract/unretract point events preserve geometry and E state");


// Firmware retract intent is only available for an explicitly selected
// dialect, and never infers profile-dependent E length or feedrate.
for(const [mode,e] of [["M82","E2"],["M83","E1"]]){
  const firmware=parseGcodeToolpaths([
    "G90",mode,"T0","G1 X10 Z0.2 E1 F1200",
    "G10","G11","N12 G22","G23 ; recover","X20 "+e
  ].join("\n"),{firmwareRetractionCommands:true,includeSourceLine:true});
  assert.deepEqual(firmware.retractionEvents,[
    {type:"retract",x:10,y:0,z:0.2,commandedDeltaEMm:null,toolId:0,sourceMotion:"G10",sourceLine:5},
    {type:"unretract",x:10,y:0,z:0.2,commandedDeltaEMm:null,toolId:0,sourceMotion:"G11",sourceLine:6},
    {type:"retract",x:10,y:0,z:0.2,commandedDeltaEMm:null,toolId:0,sourceMotion:"G22",sourceLine:7},
    {type:"unretract",x:10,y:0,z:0.2,commandedDeltaEMm:null,toolId:0,sourceMotion:"G23",sourceLine:8}
  ]);
  assert.equal(firmware.segments,2);
  assert.equal(firmware.extrusions,2);
  assert.deepEqual(firmware.layers[0].segments.map(s=>[s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
    [[10,1,1200],[20,1,1200]]);
}
const firmwareDefault=parseGcodeToolpaths("G1 X10\nG10\nG11\nG22\nG23");
assert.deepEqual(firmwareDefault.retractionEvents,[]);
const firmwareGuard=parseGcodeToolpaths([
  "G1 X10","G10 P1","G11 S1","G22 Q1","G23 X30",
  "G10","G92 X10 Y0 Z0.2",";WIPE_START","G10","G11",";WIPE_END",
  "G28","G22","G23","G92 X1 Y2 Z3","G10"
].join("\n"),{firmwareRetractionCommands:true});
assert.deepEqual(firmwareGuard.retractionEvents.map(e=>[e.type,e.x,e.y,e.z,e.commandedDeltaEMm]),
  [["retract",1,2,3,null]]);
assert.equal(firmwareGuard.segments,1);
assert.throws(()=>parseGcodeToolpaths("G10",{firmwareRetractionCommands:true,maxSegments:0}),/complex/);
assert.throws(()=>parseGcodeToolpaths("G1 X1\nG10",{firmwareRetractionCommands:true,maxSegments:1}),/complex/);
assert.throws(()=>parseGcodeToolpaths("G10\nG1 X1",{firmwareRetractionCommands:true,maxSegments:1}),/complex/);
assert.throws(()=>parseGcodeToolpaths("G92 X100001\nG10",{firmwareRetractionCommands:true}),/coordinate exceeds/);
assert.equal(parseGcodeToolpaths("G10\nG1 X1",{firmwareRetractionCommands:true,maxSegments:2}).segments,1);
console.log("PASS: opt-in bare firmware retract commands record bounded intent without invented E or modal speed");


// Desktop Orca's preview treats E as relative if either G91 or M83 is active.
// G90 restores the independent local E mode; it does not reset M83.
const globalRelative=parseGcodeToolpaths([
  "G90","M82","G1 X10 E4","G91","G1 X5 E1",
  "G1 E-1","G1 E1","G90","G1 X20 E6",
  "M83","G91","G1 X5 E2","G90","G1 X30 E3"
].join("\n"));
assert.deepEqual(globalRelative.layers[0].segments.map(s=>[s.x2,s.extrusion,s.commandedPositiveEMm]),
  [[10,true,4],[15,true,1],[20,true,1],[25,true,2],[30,true,3]]);
assert.deepEqual(globalRelative.retractionEvents.map(e=>[e.type,e.x,e.commandedDeltaEMm]),
  [["retract",15,-1],["unretract",15,1]]);

const globalRelativeArc=parseGcodeToolpaths([
  "G90","M82","G1 X10 E5","G91","G3 X-10 Y10 I-10 J0 E1",
  "G90","G1 X0 Y20 E7"
].join("\n"));
const relativeArcPaths=globalRelativeArc.layers[0].segments;
assert.equal(globalRelativeArc.renderedArcs,1);
assert.ok(relativeArcPaths.filter(s=>s.sourceMotion==="G3").every(s=>s.extrusion));
assert.equal(relativeArcPaths.at(-1).commandedPositiveEMm,1);

// G91 with M82 still carries a known relative E delta after a tool change,
// but it cannot establish the unknown absolute E register for later G90.
const globalRelativeTool=parseGcodeToolpaths([
  "G90","M82","T0","G1 X10 E4","T1","G91","G1 X5 E1",
  "G90","G1 X20 E20","G1 X30 E21"
].join("\n"));
assert.equal(globalRelativeTool.skippedUnlocatedMotions,1);
assert.deepEqual(globalRelativeTool.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.toolId]),
  [[0,10,4,0],[10,15,1,1],[20,30,1,1]]);
console.log("PASS: global G91 and local M83 combine for E, including arcs, point events and unknown tool origin");


// G92 on a located XYZ axis changes the logical origin, not tool position.
// A following relative move is independent of the offset; absolute arc
// centers and endpoints share the new coordinate frame.
const originReset=parseGcodeToolpaths([
  "G90","M82","G1 X20 Y10 Z0.4 E1","G92 X0 Y5 Z0 E0",
  "G1 E-0.5","G1 X5 Y10 Z0.2 E1","G91","G1 X2 E1",
  "G90","G1 X10 E3"
].join("\n"));
assert.deepEqual(originReset.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2]),
  [[0,0,0,20,10,0.4],[20,10,0.4,25,15,0.6000000000000001],
   [25,15,0.6000000000000001,27,15,0.6000000000000001],
   [27,15,0.6000000000000001,30,15,0.6000000000000001]]);
assert.deepEqual(originReset.retractionEvents.map(e=>[e.x,e.y,e.z,e.commandedDeltaEMm]),[[20,10,0.4,-0.5]]);
const originArc=parseGcodeToolpaths([
  "G90","G1 X20 Y10 Z0.2","G92 X10 Y0","G90.1",
  "G3 X0 Y10 I0 J0 E1","G91.1","G3 X-10 Y0 I0 J-10 E2"
].join("\n"));
assert.equal(originArc.renderedArcs,2);
assert.deepEqual(originArc.layers[0].segments.filter(s=>s.sourceMotion==="G3").at(-1).x2,0);
assert.deepEqual(originArc.layers[0].segments.filter(s=>s.sourceMotion==="G3").at(-1).y2,10);
const originHome=parseGcodeToolpaths([
  "G1 X20 Y10 Z0.2","G92 X0","G28 X","G1 X5","G1 X10"
].join("\n"));
assert.deepEqual(originHome.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,20],[5,10]]);
assert.equal(originHome.skippedUnlocatedMotions,1);
console.log("PASS: located G92 XYZ offsets preserve position, arc centers and home re-anchor");


// Bare G92 sets origins for all located axes without changing position.
// Test native preview semantics, not every firmware dialect.
const bareReset=parseGcodeToolpaths([
  "G90","M82","G1 X20 Y10 Z0.25 E4","G92",
  "G1 X5 Y2 Z0.25 E1","G91","G1 X2 E0.5",
  "G90","G1 X10 E2","G92","G1 X3 E1"
].join("\n"));
assert.deepEqual(bareReset.layers.flatMap(l=>l.segments).map(s=>[s.x1,s.x2,s.y2,s.z2,s.commandedPositiveEMm]),
  [[0,20,10,.25,4],[20,25,12,.5,1],[25,27,12,.5,.5],[27,30,12,.5,.5],[30,33,12,.5,1]]);
assert.deepEqual(bareReset.retractionEvents,[]);
const barePoint=parseGcodeToolpaths("M82\nG1 X10 E4\nG92\nG1 E-1\nG1 E0\nG1 X15 E1");
assert.deepEqual(barePoint.retractionEvents.map(e=>[e.type,e.x,e.commandedDeltaEMm]),
  [["retract",10,-1],["unretract",10,1]]);
assert.equal(barePoint.layers[0].segments.at(-1).commandedPositiveEMm,1);
// Explicit E assignment after a bare reset retains the origin in the
// pinned upstream processor, even though other firmware may differ.
const bareExplicit=parseGcodeToolpaths("M82\nG1 X10 E4\nG92\nG92 E0\nG1 X5 E1");
assert.equal(bareExplicit.layers[0].segments.at(-1).commandedPositiveEMm,5);
const bareUnknown=parseGcodeToolpaths("T0\nG1 X20 E4\nG92\nT1\nG28 X\nG92\nG1 X5 E10\nG1 X10 E11");
assert.equal(bareUnknown.skippedUnlocatedMotions,1);
assert.deepEqual(bareUnknown.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm]),[[0,20,4],[5,10,1]]);
const bareArc=parseGcodeToolpaths("M82\nG1 X20 Y10 E4\nG92\nG90.1\nG3 X-10 Y10 I-10 J0 E1");
assert.equal(bareArc.renderedArcs,1);
assert.ok(bareArc.layers[0].segments.filter(s=>s.sourceMotion==="G3").every(s=>s.extrusion));
const bareUnknownAxis=parseGcodeToolpaths("M82\nG1 X10 E4\nG92 A0 B0\nG1 X20 E5");
assert.deepEqual(bareUnknownAxis.layers[0].segments.map(s=>[s.x2,s.commandedPositiveEMm]),[[10,4],[20,1]]);
assert.throws(()=>parseGcodeToolpaths("G20\nG92 E1E+308"),/Extrusion coordinate exceeds/);
console.log("PASS: bare G92 origins, point events, arc centers, unknown axes and explicit E reset");

// Pinned Repetier M402 restores a cached position, E register and feedrate.
 // Without dialect/cache information, do not fabricate a connecting stroke.
for(const restore of ["M402","M402 X","N17 M402 X Y"]){
  const p=parseGcodeToolpaths("G90\nM82\nG0 X0 Y0 Z0.2\nG1 X10 E1 F1200\n"+
    restore+"\nX15 E2\nG1 X20 Y10 Z0.2 E10\nG1 X30 E11");
  const deposited=p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  assert.deepEqual(deposited.map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
    [[0,10,1,1200],[20,30,1,null]],restore);
  assert.equal(p.skippedUnlocatedMotions,2,restore);
}
const restoreRelative=parseGcodeToolpaths("G90\nM82\nG1 X10 E1 F1200\nM402\nG91\nG1 X5 E1\nG90\nG92 X0 Y0 Z0.2 E0\nG1 X4 E1 F600");
assert.deepEqual(restoreRelative.layers.flatMap(l=>l.segments).filter(s=>s.extrusion)
  .map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),[[0,10,1,1200],[0,4,1,600]]);
assert.equal(restoreRelative.skippedUnlocatedMotions,2);
console.log("PASS: opaque M402 position restore invalidates XYZ/E/feed and linear mode until re-anchored");


// The legacy Orca writer/processor uses dialect-specific M-code selectors.
// Test only explicit flavor opt-in; temperature-wait or other M-code uses
// must not create phantom material switches in the default preview.
for(const [gcodeFlavor,selector,other] of [
  ["makerware","M135","M108"],["sailfish","M108","M135"]
]){
  const legacy=parseGcodeToolpaths([
    "G90","M82",selector+" T0","G1 X10 E5",
    "N17 "+selector+" T1 ; tool change","G1 X20 E100","G1 X30 E101",
    selector+"T1","G1 X40 E102"
  ].join("\n"),{gcodeFlavor});
  assert.deepEqual(legacy.selectedToolIds,[0,1]);
  assert.equal(legacy.skippedUnlocatedMotions,1);
  assert.deepEqual(legacy.layers[0].segments.filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.toolId,s.commandedPositiveEMm]),[[0,10,0,5],[20,30,1,1],[30,40,1,1]]);
  const reset=parseGcodeToolpaths("T0\nG1 X10 E5\n"+selector+" T2\nG92 E0\nG1 X20 E1",{gcodeFlavor});
  assert.deepEqual(reset.extrusionSegmentsByTool,{"0":1,"2":1});
  assert.equal(reset.skippedUnlocatedMotions,0);
  const relative=parseGcodeToolpaths("T0\nG1 X10 E5\n"+selector+" T2\nM83\nG1 X20 E0.4\nM82\nG1 X30 E20\nG1 X40 E21",{gcodeFlavor});
  assert.deepEqual(relative.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[10,20,2],[30,40,2]]);
  assert.equal(relative.skippedUnlocatedMotions,1);
  const ignored=[other+" T2",selector+" S1",selector+" T1 T2",selector+" T1.5",selector+" T-1",selector+" T255",selector+" T1000",selector+" T999999999999999999999999"];
  const rejected=parseGcodeToolpaths(["T0","G1 X10 E1",...ignored,"G1 X20 E2"].join("\n"),{gcodeFlavor});
  assert.deepEqual(rejected.selectedToolIds,[0]);
  assert.deepEqual(rejected.extrusionSegmentsByTool,{"0":2});
  assert.equal(rejected.skippedUnlocatedMotions,0);
}
for(const options of [{},{gcodeFlavor:"marlin"},{gcodeFlavor:"MakerWare"}]){
  const neutral=parseGcodeToolpaths("T0\nG1 X10 E1\n; gcode_flavor = makerware\nM135 T2\nM108 T3\nG1 X20 E2",options);
  assert.deepEqual(neutral.selectedToolIds,[0]);
  assert.deepEqual(neutral.extrusionSegmentsByTool,{"0":2});
  assert.equal(neutral.skippedUnlocatedMotions,0);
}
console.log("PASS: explicit legacy flavor tool selectors, E re-anchoring, and dialect/malformed guards");

 
// Native M132 clears selected G92 origins without moving XYZ or E.
const recallOrigins=parseGcodeToolpaths([
  "G90","M82","G1 X20 Y10 Z0.2 E4 F1200","G92",
  "N12 M132 X E","X25 Y2 E5","M132Y0","G1 X30 Y15 E6"
].join("\n"));
assert.deepEqual(recallOrigins.layers.flatMap(l=>l.segments)
  .map(s=>[s.x1,s.y1,s.x2,s.y2,s.z2,s.commandedPositiveEMm,s.feedrateMmMin]),
  [[0,0,20,10,.2,4,1200],[20,10,25,12,.2,1,1200],[25,12,30,15,.2,1,1200]]);
assert.equal(recallOrigins.skippedUnlocatedMotions,0);
const recallRelative=parseGcodeToolpaths([
  "G1 X20 Y10 E4","G92","M132 X Y E","G91","G1 X2 Y1 E1",
  "G90","G1 X25 Y12 E6"
].join("\n"));
assert.deepEqual(recallRelative.layers[0].segments.map(s=>[s.x2,s.y2,s.commandedPositiveEMm]),
  [[20,10,4],[22,11,1],[25,12,1]]);
const recallUnknown=parseGcodeToolpaths("G1 X20 E4\nG28 X\nT0\nT1\nM132 X E\nG1 X5 E10\nG1 X10 E11");
assert.equal(recallUnknown.skippedUnlocatedMotions,1);
assert.deepEqual(recallUnknown.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm]),[[0,20,4],[5,10,1]]);
const recallOther=parseGcodeToolpaths("G1 X20 E4\nG92\nM132\nM132 A B\nG1 X5 E1");
assert.deepEqual(recallOther.layers[0].segments.map(s=>[s.x2,s.commandedPositiveEMm]),[[20,4],[25,1]]);
const recallOpaque=parseGcodeToolpaths("G1 X20 E4\nM132 X Q1\nX30 E5\nG1 X5 Y0 Z0 E10\nG1 X10 E11");
assert.equal(recallOpaque.skippedWorkspaceCommands,1);
assert.equal(recallOpaque.skippedUnlocatedMotions,1);
assert.deepEqual(recallOpaque.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm]),[[0,20,4],[5,10,1]]);
const recallArc=parseGcodeToolpaths("G1 X20 Y10 E4\nG92\nM132 X Y E\nG90.1\nG3 X10 Y20 I10 J10 E5");
assert.equal(recallArc.renderedArcs,1);
assert.ok(recallArc.layers[0].segments.filter(s=>s.sourceMotion==="G3").every(s=>s.extrusion));
console.log("PASS: M132 named origin reset without physical movement, including modal motion, unknown axes, and arcs");


// Native Bambu M1020 carries a filament S and optional logical nozzle H.
// H is not a material label and even a same-filament nozzle change can
// invalidate the absolute E register. No firmware or nozzle mapping inferred.
const bambuSelect=parseGcodeToolpaths([
  "M82","T0","G1 X10 E5","M1020 S2 H1","G92 E0","G1 X20 E1",
  "N12 M1020 S2 H0 ; nozzle change","G1 X30 E100","G1 X40 E101",
  "M1020S3H-1","M83","G1 X50 E1","M82","G1 X60 E200","G1 X70 E201",
  "M1020 S4","G92 E0","G1 X80 E1"
].join("\n"));
assert.deepEqual(bambuSelect.selectedToolIds,[0,2,3,4]);
assert.equal(bambuSelect.skippedUnlocatedMotions,2);
assert.deepEqual(bambuSelect.layers[0].segments.filter(s=>s.extrusion)
  .map(s=>[s.x1,s.x2,s.toolId,s.commandedPositiveEMm]),
  [[0,10,0,5],[10,20,2,1],[30,40,2,1],[40,50,3,1],[60,70,3,1],[70,80,4,1]]);
for(const invalid of ["M1020","M1020 S255 H0","M1020 S-1","M1020 S2 H-2",
  "M1020 S2 H256","M1020 S2.5 H0","M1020 S2 S3","M1020 S2 H0 H1",
  "M1020 S2 Q1","M1020 S999999999999999999999999","M1020 S2 H999999999999999999999"]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1",invalid,"G1 X20 E10","G1 X30 E11"].join("\n"));
  assert.deepEqual(p.selectedToolIds,[0],invalid);
  assert.equal(p.skippedUnlocatedMotions,1,invalid);
  assert.deepEqual(p.layers[0].segments.filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[20,30,null]],invalid);
}
const bambuComment=parseGcodeToolpaths("T0\nG1 X10 E1\n; M1020 S2 H1\nM10201 S3 H0\nG1 X20 E2");
assert.deepEqual(bambuComment.selectedToolIds,[0]);
assert.deepEqual(bambuComment.extrusionSegmentsByTool,{"0":2});
console.log("PASS: M1020 filament labels, nozzle-independent E guard and malformed selector handling");


// A T selector with H is filament-first, just like M1020. Even a
// same-filament H selector requires an absolute-E re-anchor.
const nozzleSelect=parseGcodeToolpaths([
  "M82","T0","G1 X10 E5","T0 H1","G1 X20 E100","G1 X30 E101",
  "N12 T0H0 ; switch nozzle","G92 E0","G1 X40 E1",
  "T2 H-1","M83","G1 X50 E1","M82","G1 X60 E200","G1 X70 E201",
  "T2","G1 X80 E202"
].join("\n"));
assert.deepEqual(nozzleSelect.selectedToolIds,[0,2]);
assert.equal(nozzleSelect.skippedUnlocatedMotions,2);
assert.deepEqual(nozzleSelect.layers[0].segments.filter(s=>s.extrusion)
  .map(s=>[s.x1,s.x2,s.toolId,s.commandedPositiveEMm]),
  [[0,10,0,5],[20,30,0,1],[30,40,0,1],[40,50,2,1],[60,70,2,1],[70,80,2,1]]);
for(const invalid of ["T1 H","T1 H-2","T1 H255","T1 H1.5","T1 H1 H2","T1 H1 Q2","T1 H999999999999999999999"]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1",invalid,"G1 X20 E100","G1 X30 E101"].join("\n"));
  assert.deepEqual(p.selectedToolIds,[0],invalid);
  assert.equal(p.skippedUnlocatedMotions,1,invalid);
  assert.deepEqual(p.layers[0].segments.filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[20,30,null]],invalid);
}
const nozzleSentinel=parseGcodeToolpaths("T0\nG1 X10 E1\n; T1 H2\nT1000 H0\nG1 X20 E2\nT255 H0\nG1 X30 E3");
assert.deepEqual(nozzleSentinel.selectedToolIds,[0]);
assert.equal(nozzleSentinel.skippedUnlocatedMotions,0);
assert.deepEqual(nozzleSentinel.extrusionSegmentsByTool,{"0":2,unselected:1});
console.log("PASS: explicit T nozzle selectors, absolute-E discontinuity and reserved selector isolation");

// Manual tool-change tags are emitted as comment-only lines by the
// pinned writer. Only an explicitly opted-in caller may interpret them.
const manualTagSource=[
  "M82","T0","G1 X10 E5","; MANUAL_TOOL_CHANGE T2 ; change extruder",
  "G92 E0","G1 X20 E1","; MANUAL_TOOL_CHANGE T2","G1 X30 E100","G1 X40 E101",
  "; MANUAL_TOOL_CHANGE T3","M83","G1 X50 E1","M82","G1 X60 E200","G1 X70 E201"
].join("\n");
const manualTag=parseGcodeToolpaths(manualTagSource,{manualFilamentChange:true});
assert.deepEqual(manualTag.selectedToolIds,[0,2,3]);
assert.equal(manualTag.skippedUnlocatedMotions,2);
assert.deepEqual(manualTag.layers[0].segments.filter(s=>s.extrusion)
  .map(s=>[s.x1,s.x2,s.toolId,s.commandedPositiveEMm]),
  [[0,10,0,5],[10,20,2,1],[30,40,2,1],[40,50,3,1],[60,70,3,1]]);
for(const invalid of ["; MANUAL_TOOL_CHANGE","; MANUAL_TOOL_CHANGE T-1",
  "; MANUAL_TOOL_CHANGE T255","; MANUAL_TOOL_CHANGE T2.5","; MANUAL_TOOL_CHANGE T2 T3",
  "; MANUAL_TOOL_CHANGE T999999999999999999999","; MANUAL_TOOL_CHANGE T2 H1",
  "; MANUAL_TOOL_CHANGE T2 ; unrelated"]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1",invalid,"G1 X20 E100","G1 X30 E101"].join("\n"),{manualFilamentChange:true});
  assert.deepEqual(p.selectedToolIds,[0],invalid);
  assert.equal(p.skippedUnlocatedMotions,1,invalid);
  assert.deepEqual(p.layers[0].segments.filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[20,30,null]],invalid);
}
for(const options of [{},{manualFilamentChange:false},{manualFilamentChange:"true"}]){
  const p=parseGcodeToolpaths("T0\nG1 X10 E1\n; manual_filament_change = 1\n; MANUAL_TOOL_CHANGE T2\nG1 X20 E2",options);
  assert.deepEqual(p.selectedToolIds,[0]);
  assert.deepEqual(p.extrusionSegmentsByTool,{"0":2});
  assert.equal(p.skippedUnlocatedMotions,0);
}
const manualProse=parseGcodeToolpaths("T0\nG1 X10 E1\n; mention MANUAL_TOOL_CHANGE T2\n; MANUAL_TOOL_CHANGE_OTHER T3\nG1 X20 E2 ; MANUAL_TOOL_CHANGE T4\nG1 X30 E3",{manualFilamentChange:true});
assert.deepEqual(manualProse.selectedToolIds,[0]);
assert.deepEqual(manualProse.extrusionSegmentsByTool,{"0":3});
console.log("PASS: explicitly enabled manual tool tags, E re-anchoring, malformed and comment isolation");


// A verified Repetier dialect can re-anchor from a prior bare M401.
// The M402 move itself is intentionally omitted, including modal lines
// immediately after the restore; only subsequent explicit motion is drawn.
const cachedRestore=parseGcodeToolpaths([
  "T0","G90","M82","G1 X10 E1 F1200","M401","G1 X20 E3 F2400",
  "M402","X99 E99","G1 X15 E2","N17 M402","G1 X12 E1.5"
].join("\n"),{gcodeFlavor:"repetier"});
assert.deepEqual(cachedRestore.layers.flatMap(l=>l.segments).filter(s=>s.extrusion)
  .map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
  [[0,10,1,1200],[10,20,2,2400],[10,15,1,1200],[10,12,0.5,1200]]);
assert.equal(cachedRestore.skippedUnlocatedMotions,2);
const cachedRelative=parseGcodeToolpaths("G1 X10 E1 F600\nM401\nG1 X20 E2\nM402\nG91\nG1 X2 E0.5",{gcodeFlavor:"repetier"});
assert.deepEqual(cachedRelative.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm]),[[0,10,1],[10,20,1],[10,12,0.5]]);
for(const [save,restore,options] of [
  ["M401","M402",{}],
  ["M401","M402",{gcodeFlavor:"marlin"}],
  ["M401","M402 XX",{gcodeFlavor:"repetier"}],
  ["M401","M402 X0",{gcodeFlavor:"repetier"}],
  ["M401","M402 E",{gcodeFlavor:"repetier"}],
  ["M401","M402 F900",{gcodeFlavor:"repetier"}],
  ["M401 X","M402",{gcodeFlavor:"repetier"}],
  ["; M401","M402",{gcodeFlavor:"repetier"}],
  ["M401","M402",{gcodeFlavor:"Repetier"}],
  ["M401\nM401 X","M402",{gcodeFlavor:"repetier"}],
  ["M401\nT1\nG92 E1","M402",{gcodeFlavor:"repetier"}]
]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1 F1200",save,"G1 X20 E3 F2400",restore,
    "G1 X30 Y0 Z0 E10","G1 X40 E11"].join("\n"),options);
  assert.equal(p.skippedUnlocatedMotions,2,save+" "+restore);
  assert.deepEqual(p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
    [[0,10,1,1200],[10,20,2,2400],[30,40,1,null]],save+" "+restore);
}
const unknownCache=parseGcodeToolpaths("G1 X10 E1\nG28 X\nM401\nG1 X20 Y0 Z0 E2\nM402\nG1 X30 Y0 Z0 E3\nG1 X40 E4",{gcodeFlavor:"repetier"});
assert.equal(unknownCache.skippedUnlocatedMotions,3);
assert.deepEqual(unknownCache.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.x2]),[[0,10],[30,40]]);
console.log("PASS: explicit Repetier bare M401/M402 cache, E/feed restore and fail-closed fallback");

// Native Repetier M402 with named XYZ flags leaves other axes in place,
// while restoring cached E and feed. The restore itself is not rendered.
for(const [restore,x,y,z] of [["M402 X",10,40,3],["N17 M402 Y Z",30,20,1],["M402XZ",10,40,1]]){
  const partial=parseGcodeToolpaths(["T0","G1 X10 Y20 Z1 E1 F600","M401",
    "G1 X30 Y40 Z3 E4 F1200",restore,"G91","G1 X2 Y3 Z0.1 E0.5"].join("\n"),{gcodeFlavor:"repetier"});
  const segments=partial.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  assert.equal(segments.length,3,restore);
  const last=segments.find(s=>s.commandedPositiveEMm===0.5);
  assert.deepEqual([last.x1,last.y1,last.z1,last.x2,last.y2,last.feedrateMmMin],
    [x,y,z,x+2,y+3,600],restore);
  assert.equal(partial.skippedUnlocatedMotions,1,restore);
}
const partialAbsolute=parseGcodeToolpaths("G1 X10 Y20 E1 F600\nM401\nG1 X30 Y40 E4 F1200\nM402 X\nG1 X12 E2",{gcodeFlavor:"repetier"});
assert.deepEqual(partialAbsolute.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.y1,s.x2,s.y2,s.commandedPositiveEMm,s.feedrateMmMin]),[[0,0,10,20,1,600],[10,20,30,40,3,1200],[10,40,12,40,1,600]]);
const unknownUnselected=parseGcodeToolpaths("G1 X10 Y20 E1\nM401\nG28 Y\nM402 X\nG1 X12 E2\nG1 X14 Y22 E3\nG1 X16 E4",{gcodeFlavor:"repetier"});
assert.equal(unknownUnselected.skippedUnlocatedMotions,3);
assert.deepEqual(unknownUnselected.layers[0].segments.filter(s=>s.extrusion).map(s=>[s.x1,s.x2]),[[0,10],[14,16]]);
console.log("PASS: Repetier partial XYZ restores preserve unselected state and recover cached E/feed");

// A cached Repetier position must not regain validity merely because the
// visible material label returns to its prior value after a discontinuity.
for(const transition of [
  "T1\nT0", "T255\nT0", "T0 H1", "T0 Hbad\nT0",
  "M1020 S0 H1", "M1020 Sbad\nT0", "; MANUAL_TOOL_CHANGE T0",
  "; MANUAL_TOOL_CHANGE Tbad\nT0"
]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1 F600","M401",transition,
    "G92 E1","G1 X20 E2 F1200","M402","G1 X30 Y0 Z0 E10",
    "G1 X40 E11"].join("\n"),{gcodeFlavor:"repetier",manualFilamentChange:true});
  assert.equal(p.skippedUnlocatedMotions,2,transition);
  assert.deepEqual(p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
    [[0,10,1,600],[10,20,1,1200],[30,40,1,null]],transition);
}
for(const transition of ["T0","T1000","T1\nT0\nG92 E1\nM401"]){
  const p=parseGcodeToolpaths(["T0","G1 X10 E1 F600","M401",transition,
    "G1 X20 E2 F1200","M402","G1 X15 E2"].join("\n"),{gcodeFlavor:"repetier"});
  assert.equal(p.skippedUnlocatedMotions,1,transition);
  assert.deepEqual(p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion)
    .map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
    [[0,10,1,600],[10,20,1,1200],[10,15,1,600]],transition);
}
console.log("PASS: Repetier cache cannot cross a tool/register discontinuity; a fresh save re-establishes it");


// Explicit RepRap T-1 deselects; it is not a material selector. Absolute E
// is ambiguous across both deselection and reselection, even of the same T.
const reprapSource="T0\nG1 X10 E1\nN17 T-1\nG1 X20 E100\nG1 X30 E101\nT0\nG1 X40 E200\nG1 X50 E201";
const reprapPreview=parseGcodeToolpaths(reprapSource,{gcodeFlavor:"reprapfirmware"});
assert.deepEqual(reprapPreview.selectedToolIds,[0]);
assert.deepEqual(reprapPreview.layers[0].segments.map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[20,30,null],[40,50,0]]);
assert.equal(reprapPreview.skippedUnlocatedMotions,2);
for(const opts of [{},{gcodeFlavor:"marlin2"},{gcodeFlavor:"RepRapFirmware"}]){
  const p=parseGcodeToolpaths(reprapSource,opts);
  assert.equal(p.skippedUnlocatedMotions,0);
  assert.equal(p.extrusions,5);
  assert.ok(p.layers[0].segments.every(s=>s.toolId===0));
}
const reprapRelative=parseGcodeToolpaths("T0\nG1 X10 E1\nT-1\nM83\nG1 X20 E0.5\nT0\nG92 E0\nM82\nG1 X30 E1",{gcodeFlavor:"reprapfirmware"});
assert.deepEqual(reprapRelative.layers[0].segments.map(s=>[s.toolId,s.commandedPositiveEMm]),[[0,1],[null,0.5],[0,1]]);
for(const invalid of ["T-10","T-1 X","T-1.0","; T-1"]){
  const p=parseGcodeToolpaths("T0\nG1 X10 E1\n"+invalid+"\nG1 X20 E2",{gcodeFlavor:"reprapfirmware"});
  assert.equal(p.extrusions,2);
  assert.ok(p.layers[0].segments.every(s=>s.toolId===0));
}
console.log("PASS: explicit RepRap deselection and same-tool E re-anchor, default dialect unchanged");

// Compact N prefixes use the same grammar as numbered motion and explicit
// logical-nozzle selectors. Do not lose material attribution or E re-anchoring.
for(const [opts,selector] of [[{}, "T2"],[{gcodeFlavor:"makerware"},"M135 T2"],[{gcodeFlavor:"sailfish"},"M108 T2"]]){
  const numbered=prefix=>parseGcodeToolpaths("T0\nG1 X10 E1\n"+prefix+selector+"\nG1 X20 E100\nG1 X30 E101",opts);
  const spaced=numbered("N17 ");
  assert.deepEqual(numbered("N17"),spaced);
  assert.deepEqual(spaced.selectedToolIds,[0,2]);
  assert.equal(spaced.skippedUnlocatedMotions,1);
  assert.deepEqual(spaced.layers[0].segments.map(s=>[s.x1,s.x2,s.toolId]),[[0,10,0],[20,30,2]]);
}
for(const command of ["N17M135 T2","N17M108 T2"]){
  const p=parseGcodeToolpaths("T0\nG1 X10 E1\n"+command+"\nG1 X20 E2");
  assert.deepEqual(p.selectedToolIds,[0]);
  assert.equal(p.extrusions,2);
}
console.log("PASS: compact numbered ordinary and explicit legacy tool selections");

 
// Pinned Orca virtual flush (VG1) advances E/F, but has no visible move.
// The next absolute move must be measured from the updated E register,
// not the pre-flush position. Neither stationary events nor geometry are added.
const virtualFlush=parseGcodeToolpaths("G90\nM82\nG1 X10 E1 F600\nN17VG1E6F300\nG1 X20 E7");
assert.deepEqual(virtualFlush.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm,s.feedrateMmMin]),
  [[0,10,1,600],[10,20,1,300]]);
assert.equal(virtualFlush.retractionEvents.length,0);
assert.equal(virtualFlush.extrusions,2);
const relativeFlush=parseGcodeToolpaths("G1 X10 E1\nM83\nVG1 E5 F300\nM82\nG1 X20 E7");
assert.deepEqual(relativeFlush.layers[0].segments.map(s=>s.commandedPositiveEMm),[1,1]);
assert.equal(relativeFlush.retractionEvents.length,0);
const inchFlush=parseGcodeToolpaths("G20\nG1 X1 E1\nVG1 E2 F300\nG1 X2 E3");
assert.ok(Math.abs(inchFlush.layers[0].segments.at(-1).commandedPositiveEMm-25.4)<1e-9);
assert.equal(inchFlush.layers[0].segments.at(-1).feedrateMmMin,300);
const toolFlush=parseGcodeToolpaths("T0\nG1 X10 E1\nT1\nVG1 E100\nG1 X20 E101");
assert.deepEqual(toolFlush.layers[0].segments.map(s=>[s.toolId,s.commandedPositiveEMm]),[[0,1],[1,1]]);
const invalidFlush=parseGcodeToolpaths("G1 X10 E1\nVG1 X50 E5\nG1 X60 Y0 Z0 E6\nG1 X70 E7");
assert.equal(invalidFlush.skippedMalformedMotion,1);
assert.deepEqual(invalidFlush.layers[0].segments.map(s=>[s.x1,s.x2]),[[0,10],[60,70]]);
for(const invalid of ["VG1 Eoops","VG1 E3 F0","VG1 E2 E3"]){
  const p=parseGcodeToolpaths("G1 X10 E1\n"+invalid+"\nG1 X20 E100\nG1 X30 E101");
  assert.equal(p.skippedMalformedMotion,1,invalid);
  assert.deepEqual(p.layers[0].segments.map(s=>[s.x1,s.x2,s.commandedPositiveEMm]),[[0,10,1],[20,30,1]],invalid);
}
assert.throws(()=>parseGcodeToolpaths("G20\nVG1 E1E+308"),/Extrusion coordinate/);
console.log("PASS: VG1 virtual flush modal E/F, no virtual geometry or retraction events");

// Pinned Orca v2.5.0: M106 absent P/P1 tracks part cooling, not
// auxiliary fans; M107 clears it. PWM is independent of inch mode.
// These are commanded values only, not measured fan speed.
const fanWitness=parseGcodeToolpaths("G1 X1 E1\nM106 S127.5\nX2 E2\nN17M106P2S255\nX3 E3\nM106 P1 S0\nX4 E4\nM106\nX5 E5\nM107\nX6 E6");
assert.deepEqual(fanWitness.layers[0].segments.map(s=>s.commandedPartFanPercent),
  [null,50,50,0,100,0]);
assert.equal(fanWitness.extrusions,6);
const fanInch=parseGcodeToolpaths("G20\nM106 P1 S51\nG1 X1 E1\nM107 P1\nG1 X2 E2");
assert.deepEqual(fanInch.layers[0].segments.map(s=>s.commandedPartFanPercent),[20,0]);
for(const bad of ["M106 S256","M106 S-1","M106 S50 S100","M106 Sfoo","M106 P1.5","M107 X1"]){
  const p=parseGcodeToolpaths("M106 S255\nG1 X1 E1\n"+bad+"\nX2 E2\nM106 P1\nX3 E3");
  assert.deepEqual(p.layers[0].segments.map(s=>[s.x2,s.commandedPartFanPercent]),
    [[1,100],[2,null],[3,100]],bad);
}
const fanArc=parseGcodeToolpaths("G0 X10\nM106 S255\nG3 X0 Y10 I-10 J0 E1");
assert.ok(fanArc.layers[0].segments.filter(s=>s.extrusion).length>1);
assert.ok(fanArc.layers[0].segments.filter(s=>s.extrusion).every(s=>s.commandedPartFanPercent===100));
console.log("PASS: commanded part cooling PWM metadata, modal moves, arcs and invalid input");


// Current-context nozzle temperature witness, not actual temperature or
// a full firmware/filament routing model. No setpoint is inferred initially.
const temps=parseGcodeToolpaths("G1 X1 E1 F600\nM104 S200\nX2 E2\nN17M109R215S210\nX3 E3\nVM104 S220\nX4 E4\nVM109 R225\nX5 E5\nM104 S0\nX6 E6");
assert.deepEqual(temps.layers[0].segments.map(s=>s.commandedNozzleTempC),[null,200,215,220,225,0]);
assert.ok(temps.layers[0].segments.every(s=>s.feedrateMmMin===600));
assert.equal(temps.extrusions,6);
const tempInch=parseGcodeToolpaths("G20\nM109 S205\nG1 X1 E1\nM109\nG1 X2 E2");
assert.deepEqual(tempInch.layers[0].segments.map(s=>s.commandedNozzleTempC),[205,205]);
for(const bad of ["M104 S-1","M109 R1001","M104 T1 S220","M109 R210 T0","M104 R200","M109 Sfoo","M104 S210 S220","VM109 X1"]){
  const p=parseGcodeToolpaths("M104 S200\nG1 X1 E1\n"+bad+"\nX2 E2\nM109 S210\nX3 E3");
  assert.deepEqual(p.layers[0].segments.map(s=>s.commandedNozzleTempC),[200,null,210],bad);
}
const tempTool=parseGcodeToolpaths("T0\nM104 S200\nM83\nG1 X1 E1\nT1\nG1 X2 E1\nM104 S220\nG1 X3 E1\nT0\nG1 X4 E1\nT0 H1\nG1 X5 E1");
assert.deepEqual(tempTool.layers[0].segments.map(s=>s.commandedNozzleTempC),[200,null,220,null,null]);
const tempArc=parseGcodeToolpaths("G0 X10\nM109 S210\nG3 X0 Y10 I-10 J0 E1");
assert.ok(tempArc.layers[0].segments.filter(s=>s.extrusion).length>1);
assert.ok(tempArc.layers[0].segments.filter(s=>s.extrusion).every(s=>s.commandedNozzleTempC===210));
console.log("PASS: explicit current-context nozzle temperature metadata, modal moves, arcs and invalid input");


// Explicit last PA command metadata: scalar, including addressed writer
// forms, not the effective value for the current filament or nozzle.
const paWitness=parseGcodeToolpaths("G1 X1 E1 F600\nM900 K0.05\nX2 E2\nN17M572D0S0.08\nX3 E3\nSET_PRESSURE_ADVANCE ADVANCE=0.12 EXTRUDER=extruder1\nX4 E4\nM900 K0.02 L1000 M10\nX5 E5\nM900 K0 T1\nX6 E6");
assert.deepEqual(paWitness.layers[0].segments.map(s=>s.lastPressureAdvanceCommand),[null,0.05,0.08,0.12,0.02,0]);
assert.equal(paWitness.extrusions,6);
assert.ok(paWitness.layers[0].segments.every(s=>s.feedrateMmMin===600));
const paInch=parseGcodeToolpaths("G20\nM900 K0.045\nG1 X1 E1\nM900\nX2 E2");
assert.deepEqual(paInch.layers[0].segments.map(s=>s.lastPressureAdvanceCommand),[0.045,0.045]);
for(const bad of ["M900 K-1","M900 K1001","M900 K1E+999","M900 K0.1 K0.2","M900 K0.1junk","M572 D0:1 S0.2","M572 Sfoo","SET_PRESSURE_ADVANCE ADVANCE=0.1 ADVANCE=0.2","SET_PRESSURE_ADVANCE ADVANCE=0.1 SMOOTH_TIME=-0.04","M233 X0.1 Y0.1"]){
  const p=parseGcodeToolpaths("M900 K0.05\nG1 X1 E1\n"+bad+"\nX2 E2\nM572 S0\nX3 E3");
  assert.deepEqual(p.layers[0].segments.map(s=>s.lastPressureAdvanceCommand),[0.05,null,0],bad);
}
const paTool=parseGcodeToolpaths("T0\nM900 K0.04 T1\nM83\nG1 X1 E1\nT1\nG1 X2 E1");
assert.deepEqual(paTool.layers[0].segments.map(s=>s.lastPressureAdvanceCommand),[0.04,0.04]);
const paArc=parseGcodeToolpaths("G0 X10\nSET_PRESSURE_ADVANCE ADVANCE=0.1\nG3 X0 Y10 I-10 J0 E1");
assert.ok(paArc.layers[0].segments.filter(s=>s.extrusion).length>1);
assert.ok(paArc.layers[0].segments.filter(s=>s.extrusion).every(s=>s.lastPressureAdvanceCommand===0.1));
console.log("PASS: last explicit PA command metadata, writer forms, modal moves, arcs and invalid input");


// Explicit slicer annotations only: no width/height inferred from Z or E.
const dimensionWitness=parseGcodeToolpaths("G1 X1 E1\n; LAYER_HEIGHT: 0.2\n; LINE_WIDTH: 0.42\nX2 E2\nG0 X3\n;WIDTH:0.5\n;HEIGHT:0.15\nG1 X4 E3\nX5 E4 ; WIDTH:0.9\n; WIDTH:0\nX6 E5\n; HEIGHT:bad\nX7 E6");
assert.deepEqual(dimensionWitness.layers[0].segments.map(s=>[s.annotatedWidthMm,s.annotatedHeightMm]),
  [[null,null],[0.42,0.2],[null,null],[0.5,0.15],[0.5,0.15],[null,0.15],[null,null]]);
for(const invalid of ["-0.4","NaN","Infinity","101","0.4mm","0.4 ; note","1e999",""]){
  const p=parseGcodeToolpaths(" ; LINE_WIDTH: 0.4\nG1 X1 E1\n; LINE_WIDTH: "+invalid+"\nX2 E2\n; WIDTH:.5\nX3 E3");
  assert.deepEqual(p.layers[0].segments.map(s=>s.annotatedWidthMm),[0.4,null,0.5],invalid);
}
const dimensionsInch=parseGcodeToolpaths("G20\n; LAYER_HEIGHT: 0.2\n; LINE_WIDTH: 4e-1\nG0 X1\nG3 X0 Y1 I-1 J0 E1");
const dimensionArcs=dimensionsInch.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
assert.ok(dimensionArcs.length>1);
assert.ok(dimensionArcs.every(s=>s.annotatedWidthMm===0.4&&s.annotatedHeightMm===0.2));
const dimensionsWipe=parseGcodeToolpaths(";WIDTH:0.4\n;HEIGHT:0.2\nG1 X1 E1\n; WIPE_START\nG1 X2 E2\n; WIPE_END\nG1 X3 E3");
assert.deepEqual(dimensionsWipe.layers[0].segments.map(s=>[s.annotatedWidthMm,s.annotatedHeightMm]),[[0.4,0.2],[null,null],[0.4,0.2]]);
console.log("PASS: explicit width and height annotations, invalidation, arcs, inch units and wipe exclusion");

// Nominal volumetric flow is opt-in, not a default diameter or a measured rate.
{
  const opts={assumedLinearFilamentDiameterMm:1.75};
  const source="M83\nG1 X10 E1 F600\nG1 X13 Y4 Z12 E2\nG0 X20\nG1 X30 E1 F0";
  const data=parseGcodeToolpaths(source,opts);
  assert.equal(data.flowEstimateEnabled,true);
  const s=data.layers.flatMap(l=>l.segments);
  const area=Math.PI*(1.75/2)**2;
  assert.ok(Math.abs(s[0].estimatedCommandedFlowMm3S-area)<1e-12);
  assert.ok(Math.abs(s[1].estimatedCommandedFlowMm3S-area*20/13)<1e-12);
  assert.equal(s[2].estimatedCommandedFlowMm3S,null);
  // The existing parser rejects F0 motion rather than drawing it.
  assert.equal(s.length,3);
  assert.equal(data.skippedMalformedMotion,1);
  const missingF=parseGcodeToolpaths("M83\nG1 X10 E1",opts);
  assert.equal(missingF.layers[0].segments[0].estimatedCommandedFlowMm3S,null);
  for(const diameter of [undefined,null,0,-1,Infinity,NaN,"1.75",11]){
    const d=parseGcodeToolpaths(source,{assumedLinearFilamentDiameterMm:diameter});
    assert.equal(d.flowEstimateEnabled,false);
    assert.ok(d.layers.flatMap(l=>l.segments).every(s=>s.estimatedCommandedFlowMm3S===undefined));
  }
  for(const command of ["M200 D1.75","N42M200D0*10","g93","G95","M200 D0"]){
    const d=parseGcodeToolpaths(source+"\n"+command,opts);
    assert.equal(d.flowEstimateEnabled,false,command);
    assert.ok(d.layers.flatMap(l=>l.segments).every(s=>s.estimatedCommandedFlowMm3S===undefined));
  }
  assert.equal(parseGcodeToolpaths(source+"\n; M200 D1.75",opts).flowEstimateEnabled,true);
  const arc=parseGcodeToolpaths("M83\nG0 X10\nG3 X0 Y10 I-10 J0 E1 F600",opts);
  assert.ok(arc.layers.flatMap(l=>l.segments).filter(s=>s.extrusion).length>1);
  assert.ok(arc.layers.flatMap(l=>l.segments).every(s=>s.estimatedCommandedFlowMm3S===null));
  const wipe=parseGcodeToolpaths("M83\n; WIPE_START\nG1 X10 E1 F600\n; WIPE_END\nG1 X20 E1",opts);
  assert.equal(wipe.layers[0].segments[0].estimatedCommandedFlowMm3S,null);
  assert.ok(Math.abs(wipe.layers[0].segments[1].estimatedCommandedFlowMm3S-area)<1e-12);
  const inch=parseGcodeToolpaths("G20\nM83\nG1 X1 E0.1 F60",opts);
  assert.ok(Math.abs(inch.layers[0].segments[0].estimatedCommandedFlowMm3S-area*2.54)<1e-10);
}
console.log("PASS: opt-in nominal linear E flow, XYZ length, units, no default diameter, incompatible modes and unknown arcs");

 // Bed temperature is independent from tool/nozzle state and linear units.
 // The pinned Orca writer emits M140/M190 S; unsupported addressed forms
 // clear the witness, never guess a bed/heater or actual temperature.
{
  const bed=parseGcodeToolpaths([
    "M83","T0","G1 X1 E1","M140 S65","M104 S220","G1 X2 E1",
    "M190 S60","T1","G1 X3 E1","G20","M140 S55.5","G1 X1 E0.1",
    "G21","M140 S0","G1 X30 E1"
  ].join("\n"));
  const strokes=bed.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  assert.deepEqual(strokes.map(s=>s.commandedBedTempC),[null,65,60,55.5,0]);
  assert.deepEqual(strokes.map(s=>s.commandedNozzleTempC),[null,220,null,null,null]);
  assert.equal(bed.extrusions,5);
}
for(const bad of ["M140","M190 R60","M140 S60 P1","M140 S60 S70",
  "M190 S-1","M140 S301","M140 SNaN","M190 S60junk","M140 S60 H0"]){
  const p=parseGcodeToolpaths(["M83","M140 S60","G1 X1 E1 F600",bad,"X2 E1",
    "N12 M190S50 ; valid","X3 E1"].join("\n"));
  const strokes=p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  assert.deepEqual(strokes.map(s=>s.commandedBedTempC),[60,null,50],bad);
  assert.deepEqual(strokes.map(s=>s.feedrateMmMin),[600,600,600],bad);
}
console.log("PASS: bounded explicit bed setpoints, independent tool/units, zero and unknown, modal motion preserved");

 // Chamber S is an independent command witness, including the pinned
 // writer's auxiliary fan on/off surrounding M191. No thermal simulation.
 {
   const p=parseGcodeToolpaths([
     "M83","T0","M140 S65","M104 S220","M106 S128","G1 X1 E1 F600",
     "M141 S45","X2 E1","M106 P2 S255","M191 S50","M106 P2 S0","T1",
     "G20","G1 X1 E0.1 F60","G21","M141 S0","G1 X30 E1"
   ].join("\n"));
   const strokes=p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
   assert.deepEqual(strokes.map(s=>s.commandedChamberTempC),[null,45,50,0]);
   assert.deepEqual(strokes.map(s=>s.commandedBedTempC),[65,65,65,65]);
   assert.deepEqual(strokes.map(s=>s.commandedNozzleTempC),[220,220,null,null]);
   assert.ok(strokes.every(s=>s.commandedPartFanPercent===strokes[0].commandedPartFanPercent));
   assert.equal(p.extrusions,4);
 }
 for(const bad of ["M141","M191 R60","M141 S45 P1","M141 S45 S50",
   "M191 S-1","M141 S301","M141 SNaN","M191 S45junk","M141 S45 H0"]){
   const p=parseGcodeToolpaths(["M83","M141 S45","G1 X1 E1 F600",bad,
     "X2 E1","N12 M191S50 ; valid","X3 E1"].join("\n"));
   const strokes=p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
   assert.deepEqual(strokes.map(s=>s.commandedChamberTempC),[45,null,50],bad);
   assert.deepEqual(strokes.map(s=>s.feedrateMmMin),[600,600,600],bad);
 }
 console.log("PASS: independent M141/M191 chamber setpoints, auxiliary fan isolation and malformed forms");

// Unsupported feed modes must never give the speed color legend a plausible
// mm/min number. The existing geometry and optional flow refusal remain
// independent; no G94 recovery is claimed for this bounded diagnostic.
{
  const opts={assumedLinearFilamentDiameterMm:1.75};
  const moves=["G1 X10 E1 F600","G1 X20 E2 F1200","G1 X30 E3 F900"];
  const segments=d=>d.layers.flatMap(l=>l.segments);
  for(const mode of ["G93","g95","N42G93","G 95","(mode) G93","N7 G95*12"]){
    const d=parseGcodeToolpaths([moves[0],mode,moves[1],"G94",moves[2]].join("\n"),opts);
    assert.deepEqual(segments(d).map(s=>[s.x1,s.x2]),[[0,10],[10,20],[20,30]],mode);
    assert.ok(segments(d).every(s=>s.feedrateMmMin===null),mode);
    assert.equal(d.flowEstimateEnabled,false,mode);
  }
  const normal=parseGcodeToolpaths(["G94",moves[0],"; G93","(G95)",moves[1],moves[2]].join("\n"),opts);
  assert.deepEqual(segments(normal).map(s=>s.feedrateMmMin),[600,1200,900]);
  assert.equal(normal.flowEstimateEnabled,true);
  const volumetric=parseGcodeToolpaths([moves[0],"M200 D1.75",moves[1]].join("\n"),opts);
  assert.deepEqual(segments(volumetric).map(s=>s.feedrateMmMin),[600,1200]);
  assert.equal(volumetric.flowEstimateEnabled,false);
  const arc=parseGcodeToolpaths("G93\nG0 X10 F600\nG3 X0 Y10 I-10 J0 E1 F30",opts);
  assert.ok(segments(arc).length>1);
  assert.ok(segments(arc).every(s=>s.feedrateMmMin===null));
}
console.log("PASS: unsupported feed modes suppress mm/min witnesses without changing bounded geometry");


 // A non-leading or padded mode word must veto the witness even when the
 // geometry parser does not implement that multi-command block.
{
  const opts={assumedLinearFilamentDiameterMm:1.75};
  const strokes=p=>p.layers.flatMap(l=>l.segments);
  const fixture=block=>parseGcodeToolpaths(["G1 X10 E1 F600",block,"G1 X20 E2 F1200"].join("\n"),opts);
  for(const block of ["G90 G93","N17 G90G95","G093","G 0095","(note; inside) G93","N9 G90 (note; inside) G095"]){
    const p=fixture(block);
    assert.equal(strokes(p).length,2,block);
    assert.ok(strokes(p).every(s=>s.feedrateMmMin===null),block);
    assert.equal(p.flowEstimateEnabled,false,block);
  }
  for(const block of ["G90 ; G93","(G95; inside) G90","G930","G93.1","M117 NOCHANGE"]){
    const p=fixture(block);
    assert.deepEqual(strokes(p).map(s=>s.feedrateMmMin),[600,1200],block);
    assert.equal(p.flowEstimateEnabled,true,block);
  }
  for(const block of ["M0200 D1.75","G90 M200 D1.75","(note; inside) M200 D1.75"]){
    const p=fixture(block);
    assert.deepEqual(strokes(p).map(s=>s.feedrateMmMin),[600,1200],block);
    assert.equal(p.flowEstimateEnabled,false,block);
  }
}
console.log("PASS: non-leading and padded mode words veto witnesses, ordinary comments and distinct commands do not");


// Parenthesized comments must not truncate coordinates, extrusion or feed
// words, and the witness pre-scan must use the same comment boundaries.
{
  const opts={assumedLinearFilamentDiameterMm:1.75};
  const strokes=p=>p.layers.flatMap(l=>l.segments);
  const plain="G1 X10 E1 F600\nG1 X20 E2 F1200";
  const decorated="G1 X10 (note; G93) E1 F600 ; G95 (unclosed\nG1 X20 (M200; note) E2 F1200";
  assert.deepEqual(parseGcodeToolpaths(decorated,opts),parseGcodeToolpaths(plain,opts));
  const leading=parseGcodeToolpaths("(note; start) G1 X10 E1 F600",opts);
  assert.equal(strokes(leading).length,1);
  assert.equal(strokes(leading)[0].x2,10);
  assert.equal(strokes(leading)[0].feedrateMmMin,600);
  const hidden=parseGcodeToolpaths("G1 X10 E1 F600\n(note; inside) G93\nG1 X20 E2 F1200",opts);
  assert.ok(strokes(hidden).every(s=>s.feedrateMmMin===null));
  const malformed=parseGcodeToolpaths("G1 X1 (unclosed; X20 E1 F600",opts);
  assert.equal(strokes(malformed).length,0);
  const joined=parseGcodeToolpaths("G1 X1(note)0 E1 F600",opts);
  assert.equal(strokes(joined).length,0);
  const nested=parseGcodeToolpaths("G1 X1 (outer (inner) X20 E1 F600",opts);
  assert.equal(strokes(nested).length,0);
}
console.log("PASS: shared comment boundaries preserve valid motion words and reject ambiguous comment fragments");

// Pinned Orca G92 processes recognized axes even with auxiliary A/B words.
// Auxiliary-only resets must not shift XYZ/E, and A/B motion is still unsupported.
{
  const paths=p=>p.layers.flatMap(l=>l.segments);
  const baseline="M82\nG1 X10 Y4 E4\n";
  for(const [mixed,plain] of [["G92 E0 A0 B0","G92 E0"],["G92 X0 B2","G92 X0"],["G92 A0 B0",""],["N8 G92A0E0B0","G92 E0"]]){
    const tail="\nG1 X20 Y5 E5";
    assert.deepEqual(parseGcodeToolpaths(baseline+mixed+tail),parseGcodeToolpaths(baseline+plain+tail),mixed);
  }
  const invalid=parseGcodeToolpaths(baseline+"G92 E0 Afoo\nG1 X20 E5");
  assert.equal(invalid.skippedMalformedMotion,1);
  assert.equal(paths(invalid).at(-1).commandedPositiveEMm,1);
  const unsupported=parseGcodeToolpaths(baseline+"G1 X15 A1 E5\nG1 X20 E6");
  assert.equal(unsupported.skippedMalformedMotion,1);
  assert.deepEqual(paths(unsupported).map(s=>s.x2),[10,20]);
}
console.log("PASS: mixed G92 auxiliary A/B resets preserve explicit XYZE semantics without enabling auxiliary motion");

// Native v2.5.0 M109/VM109 R with T targets a filament label. Only the
// current explicit label is witnessed; addressed other tools are not
// cached or mapped to physical heaters. R takes precedence over S.
{
  const strokes=p=>p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  const p=parseGcodeToolpaths([
    "M83","T0","M104 S200","G1 X1 E1 F600",
    "M109 R215 T1","X2 E1",
    "M109 S199 R220 T0","X3 E1",
    "VM109 T0 R225","X4 E1",
    "T1","G1 X5 E1","M109 R230 T1","X6 E1",
    "T0","G1 X7 E1","M109 R240 T0","X8 E1"
  ].join("\n"));
  assert.deepEqual(strokes(p).map(s=>s.commandedNozzleTempC),
    [200,200,220,225,null,230,null,240]);
  assert.ok(strokes(p).every(s=>s.feedrateMmMin===600));
  const unknown=parseGcodeToolpaths("M83\nM104 S200\nG1 X1 E1\nM109 R220 T0\nX2 E1");
  assert.deepEqual(strokes(unknown).map(s=>s.commandedNozzleTempC),[200,null]);
  for(const bad of ["M109 R220 T255","M109 R220 T-1","M109 R220 T0.5",
    "M109 R220 T0 T1","M109 R220 Tfoo","M109 S220 T1","M104 S220 T1",
    "VM109 R220 T0 X1"]){
    const result=parseGcodeToolpaths("M83\nT0\nM104 S200\nG1 X1 E1\n"+bad+"\nX2 E1");
    assert.deepEqual(strokes(result).map(s=>s.commandedNozzleTempC),[200,null],bad);
  }
  const inch=parseGcodeToolpaths("M83\nT1\nG20\nN10 M109R210T1\nG1 X1 E0.01");
  assert.equal(strokes(inch)[0].commandedNozzleTempC,210);
}
console.log("PASS: native addressed M109/VM109 R current-filament temperature witness, no physical routing");


// Klipper documents EXTRUDER before ADVANCE, whereas the pinned Orca
// writer emits ADVANCE first. Both are last-command metadata only.
{
  const strokes=p=>p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  const p=parseGcodeToolpaths([
    "M83","G20","M900 K0.01","G1 X1 E1 F60",
    "N17 SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=.12 ; custom start",
    "X2 E1","SET_PRESSURE_ADVANCE ADVANCE=0.08 EXTRUDER=extruder",
    "X3 E1","SET_PRESSURE_ADVANCE EXTRUDER=extruder ADVANCE=0","X4 E1"
  ].join("\n"));
  assert.deepEqual(strokes(p).map(s=>s.lastPressureAdvanceCommand),[0.01,0.12,0.08,0]);
  assert.ok(strokes(p).every(s=>Math.abs(s.feedrateMmMin-1524)<1e-9));
  for(const bad of [
    "SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=0.1 EXTRUDER=extruder",
    "SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=0.1 ADVANCE=0.2",
    "SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=0.1 SMOOTH_TIME=0.201",
    "SET_PRESSURE_ADVANCE EXTRUDER=arbitrary ADVANCE=0.1",
    "SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=0.1junk",
    "SET_PRESSURE_ADVANCE EXTRUDER=extruder1 ADVANCE=-0.1"
  ]){
    const result=parseGcodeToolpaths("M83\nM900 K0.05\nG1 X1 E1\n"+bad+"\nX2 E1\nM900 K0.02\nX3 E1");
    assert.deepEqual(strokes(result).map(s=>s.lastPressureAdvanceCommand),[0.05,null,0.02],bad);
  }
}
console.log("PASS: Klipper EXTRUDER-first pressure advance command witness, bounded grammar");


// Pinned GCodeProcessor.cpp:6622-6635 extracts K/S without depending
// on address order. This is still a scalar last-command witness;
// Marlin slots and RRF multi-drive/dual-value models remain unsupported.
{
  const strokes=p=>p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  const p=parseGcodeToolpaths([
    "M83","G20","M900 K0.01","G1 X1 E1 F60",
    "N19M900T2K0.22","X2 E1","M572 S.08 D0","X3 E1",
    "M900 T 1 K0","X4 E1","M572 S8E-2D 1","X5 E1",
    "M900 K0.05 T 2","X6 E1","M572 D 2 S0.09","X7 E1"
  ].join("\n"));
  assert.deepEqual(strokes(p).map(s=>s.lastPressureAdvanceCommand),[0.01,0.22,0.08,0,0.08,0.05,0.09]);
  for(const bad of [
    "M900 T2 K0.22 L0.4","M900 T2 S1","M900 T2 T1 K0.1",
    "M900 T-1 K0.1","M900 T2 K0.1 K0.2","M900 T2 K-1",
    "M572 S0.1 D0:1","M572 S0.1:0.2 D0 L5",
    "M572 S0.1 D0 D1","M572 S0.1 S0.2 D1","M572 S0.1 D1 W0.04",
    "M572 S0.1 D-1","M572 S1001 D1"
  ]){
    const result=parseGcodeToolpaths("M83\nM900 K0.05\nG1 X1 E1\n"+bad+"\nX2 E1\nM572 D0 S0\nX3 E1");
    assert.deepEqual(strokes(result).map(s=>s.lastPressureAdvanceCommand),[0.05,null,0],bad);
  }
}
console.log("PASS: addressed M900/M572 scalar witnesses in either word order");


// Klipper's optional smoothing parameter is independent of the scalar PA
// witness. Accept bounded standard parameters in any order, not arbitrary
// extruder names, malformed parameters or firmware simulation.
{
  const strokes=p=>p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  const witness=block=>strokes(parseGcodeToolpaths(
    "M83\nM900 K0.05\nG1 X1 E1 F600\n"+block+"\nX2 E1"))
    .map(s=>[s.lastPressureAdvanceCommand,s.feedrateMmMin]);
  for(const words of [
    "ADVANCE=.12 EXTRUDER=extruder1 SMOOTH_TIME=.04",
    "ADVANCE=.12 SMOOTH_TIME=.04 EXTRUDER=extruder1",
    "EXTRUDER=extruder1 ADVANCE=.12 SMOOTH_TIME=.04",
    "EXTRUDER=extruder1 SMOOTH_TIME=.04 ADVANCE=.12",
    "SMOOTH_TIME=.04 ADVANCE=.12 EXTRUDER=extruder1",
    "SMOOTH_TIME=.04 EXTRUDER=extruder1 ADVANCE=.12",
    "SMOOTH_TIME=0 ADVANCE=.12",
    "ADVANCE=.12 SMOOTH_TIME=.200"
  ])assert.deepEqual(witness("N21 SET_PRESSURE_ADVANCE "+words),[[0.05,600],[0.12,600]],words);
  for(const words of ["SMOOTH_TIME=.04","EXTRUDER=extruder1 SMOOTH_TIME=0","EXTRUDER=extruder"]){
    assert.deepEqual(witness("SET_PRESSURE_ADVANCE "+words),[[0.05,600],[0.05,600]],words);
  }
  assert.deepEqual(witness("SET_PRESSURE_ADVANCE SMOOTH_TIME=.2 ADVANCE=0"),[[0.05,600],[0,600]]);
  for(const words of [
    "SMOOTH_TIME=.201 ADVANCE=.12","SMOOTH_TIME=-.01 ADVANCE=.12",
    "SMOOTH_TIME=.04 SMOOTH_TIME=.05 ADVANCE=.12",
    "SMOOTH_TIME=NaN ADVANCE=.12","SMOOTH_TIME=.04 ADVANCE=.12junk",
    "SMOOTH_TIME=.04 ADVANCE=.12 UNKNOWN=1",
    "SMOOTH_TIME=.04 EXTRUDER=unknown ADVANCE=.12",
    "SMOOTH_TIME=.04ADVANCE=.12","SMOOTH_TIME="
  ])assert.deepEqual(witness("SET_PRESSURE_ADVANCE "+words),[[0.05,600],[null,600]],words);
}
console.log("PASS: bounded Klipper smooth-time parameters in arbitrary order, scalar PA retained for smoothing-only commands");

// Native v2.5.0 process_M104/VM104 and the S fallback in M109/VM109
// assign the current filament. An explicit matching T is unambiguous
// even on firmware interpreting T as an address; other S/T pairs are not.
{
  const strokes=p=>p.layers.flatMap(l=>l.segments).filter(s=>s.extrusion);
  const p=parseGcodeToolpaths([
    "G20","M83","T1","M104 S200","G1 X1 E.01 F60",
    "N23M104T1S210","X2 E.01","VM104 S215 T1","X3 E.01",
    "M109 T1 S220","X4 E.01","VM109 S225 T1","X5 E.01",
    "M109 T1 S230 R235","X6 E.01","M109 R250 T2","X7 E.01",
    "M104 S240 T2","X8 E.01","M104 T1 S0","X9 E.01"
  ].join("\n"));
  assert.deepEqual(strokes(p).map(s=>s.commandedNozzleTempC),
    [200,210,215,220,225,235,235,null,0]);
  assert.ok(strokes(p).every(s=>Math.abs(s.feedrateMmMin-1524)<1e-9));
  for(const bad of ["M104 T1","M109 T1","M104 S220 T255",
    "M109 S220 T1.5","M104 T1 T2 S220","VM104 T1 R220",
    "M104 S220 T2","VM109 S220 T2","M104 T1 Sfoo"]){
    const result=parseGcodeToolpaths("M83\nT1\nM104 S200\nG1 X1 E1\n"+bad+"\nX2 E1");
    assert.deepEqual(strokes(result).map(s=>s.commandedNozzleTempC),[200,null],bad);
  }
  const unknown=parseGcodeToolpaths("M83\nM104 S200\nG1 X1 E1\nM104 T1 S220\nX2 E1");
  assert.deepEqual(strokes(unknown).map(s=>s.commandedNozzleTempC),[200,null]);
}
console.log("PASS: matching explicit T with M104/VM104/M109/VM109 S temperature witnesses");
