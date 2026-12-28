import assert from "node:assert/strict";
import {parseGcodeToolpaths,isPlanarLayerSegment} from "./gcode-preview-parser.mjs";
import {ALL_GCODE_PATHS,gcodeFeatureOptions,visibleGcodeSegment,gcodePathKind,WIPE_GCODE_PATHS,TRAVEL_GCODE_PATHS,groupRetractionEvents,visibleRetractionEvent,bucketGcodeLayerSegments,gcodeLayerCommandLines} from "./gcode-feature-filter.mjs";

// Explicit feature tags, unlabelled deposition and travels are distinct.
// The header comment must not be interpreted as a feature label.
const input=[
  "; gap infill speed = 2", "G21", "G90", "M82",
  "G0 Z0.2", "G0 X0 Y0 F2400",
  ";TYPE:Outer wall", "G1 X10 E1 F1200",
  "G0 X11", ";FEATURE:Gap infill", "G1 X20 E2 F120",
  "G0 X21", "G1 X30 E3",
  ";TYPE:Unclassified", "G1 X40 E4",
  ";Type:Inner wall", "G0 Z0.4", "G1 X50 E5",
].join("\n");
const parsed=parseGcodeToolpaths(input);
const options=gcodeFeatureOptions(parsed);
assert.deepEqual(options,[
  {value:"all",label:"All paths",count:9},
  {value:"feature:gap infill",label:"gap infill",count:2},
  {value:"feature:inner wall",label:"inner wall",count:1},
  {value:"feature:outer wall",label:"outer wall",count:1},
  {value:"feature:unclassified",label:"unclassified",count:1},
  {value:TRAVEL_GCODE_PATHS,label:"Travel paths",count:4},
]);
const segments=parsed.layers.flatMap(layer=>layer.segments);
assert.equal(segments.filter(s=>visibleGcodeSegment(s,ALL_GCODE_PATHS)).length,segments.length);
assert.equal(segments.filter(s=>visibleGcodeSegment(s,"feature:gap infill")).length,2);
assert.ok(segments.filter(s=>visibleGcodeSegment(s,"feature:gap infill")).every(s=>s.extrusion));
assert.equal(segments.filter(s=>visibleGcodeSegment(s,"feature:inner wall")).length,1);
assert.equal(segments.filter(s=>visibleGcodeSegment(s,"invalid")).length,0);
assert.equal(segments.filter(s=>visibleGcodeSegment(s,"unclassified")).length,0);

// Untagged deposition is selectable without mistakenly showing travel moves.
// A literal feature named "unclassified" must not collide with the unlabelled bucket.
const untagged=parseGcodeToolpaths("G90\nM82\nG0 X10\nG1 X20 E1\n;TYPE:unclassified\nG1 X30 E2");
assert.deepEqual(gcodeFeatureOptions(untagged),[
  {value:"all",label:"All paths",count:3},
  {value:"feature:unclassified",label:"unclassified",count:1},
  {value:"unclassified",label:"Unclassified deposition",count:1},
  {value:TRAVEL_GCODE_PATHS,label:"Travel paths",count:1},
]);
const untaggedSegments=untagged.layers.flatMap(layer=>layer.segments);
assert.deepEqual(untaggedSegments.filter(s=>visibleGcodeSegment(s,"unclassified")).map(s=>s.x2),[20]);
assert.deepEqual(untaggedSegments.filter(s=>visibleGcodeSegment(s,"feature:unclassified")).map(s=>s.x2),[30]);
assert.deepEqual(gcodeFeatureOptions(parseGcodeToolpaths("G0 X10")),[{value:"all",label:"All paths",count:1},{value:TRAVEL_GCODE_PATHS,label:"Travel paths",count:1}]);

console.log("PASS: feature choices and read-only 2D/3D filtering separate explicit tags, unclassified extrusion and travel");

// Explicit wipe tags override inherited TYPE, with no collision with a
// literal deposition feature named "wipe". Ordinary travel stays separate.
const wipeFixture=parseGcodeToolpaths([
  "M83","G1 Z0.2",";TYPE:wipe","G1 X10 E1",";WIPE_START",
  "G1 X12 E-0.2","G1 X14 E0.1",";WIPE_END","G0 X16","G1 X20 E1"
].join("\n"));
const wipePaths=wipeFixture.layers.flatMap(layer=>layer.segments);
assert.deepEqual(gcodeFeatureOptions(wipeFixture),[
  {value:"all",label:"All paths",count:6},
  {value:"feature:wipe",label:"wipe",count:2},
  {value:TRAVEL_GCODE_PATHS,label:"Travel paths",count:2},
  {value:WIPE_GCODE_PATHS,label:"Wipe paths",count:2}
]);
assert.deepEqual(wipePaths.filter(s=>visibleGcodeSegment(s,WIPE_GCODE_PATHS)).map(s=>s.x2),[12,14]);
assert.deepEqual(wipePaths.filter(s=>visibleGcodeSegment(s,"feature:wipe")).map(s=>s.x2),[10,20]);
assert.deepEqual(wipePaths.filter(s=>gcodePathKind(s)==="travel").map(s=>s.x2),[0,16]);
assert.deepEqual(wipePaths.filter(s=>visibleGcodeSegment(s,TRAVEL_GCODE_PATHS)).map(s=>s.x2),[0,16]);
assert.equal(visibleGcodeSegment({wipe:true,extrusion:false},TRAVEL_GCODE_PATHS),false);
assert.equal(visibleGcodeSegment({extrusion:true,feature:"travel"},TRAVEL_GCODE_PATHS),false);
assert.equal(visibleGcodeSegment({extrusion:true,feature:"travel"},"feature:travel"),true);
assert.equal(visibleRetractionEvent({type:"retract"},TRAVEL_GCODE_PATHS),false);
assert.equal(gcodeFeatureOptions(parseGcodeToolpaths("M83\nG1 X10 E1")).some(o=>o.value===TRAVEL_GCODE_PATHS),false);
assert.equal(wipePaths.filter(s=>visibleGcodeSegment(s,"all")).length,wipePaths.length);
assert.equal(gcodePathKind({wipe:true,extrusion:true}),"wipe");
assert.equal(visibleGcodeSegment({wipe:true,extrusion:true,feature:"wipe"},"feature:wipe"),false);
assert.equal(gcodeFeatureOptions(parsed).some(o=>o.value===WIPE_GCODE_PATHS),false);
console.log("PASS: distinct wipe-only path choice with precedence and no feature-name collision");


// Keep retraction points separate from segment counts and feature names.
// G92 resets the logical coordinate without moving the located physical point.
const pointFixture=parseGcodeToolpaths(["M83","G1 Z0.2",";TYPE:Outer wall","G1 X10 E1","G1 E-1","G0 X12","G1 E1","G1 Z0.4","G1 X20 E1","G1 E-1","G92 Z5","G1 E1"].join("\n"));
const grouped=groupRetractionEvents(pointFixture);
assert.deepEqual(grouped.byZ.get(.2).map(e=>[e.type,e.x]),[["retract",10],["unretract",12]]);
assert.deepEqual(grouped.byZ.get(.4).map(e=>[e.type,e.x,e.z]),[["retract",20,.4],["unretract",20,.4]]);
assert.equal(grouped.byZ.has(5),false);
assert.equal(grouped.omitted,0);
// Independently exercise missing-layer handling without relying on a false
// physical move at G92. The filter must not invent a layer or count this point.
const unmatched={...pointFixture,retractionEvents:[...pointFixture.retractionEvents,{type:"unretract",x:20,y:0,z:5}]};
const unmatchedGrouped=groupRetractionEvents(unmatched);
assert.equal(unmatchedGrouped.omitted,1);
assert.equal(unmatchedGrouped.byZ.has(5),false);
assert.deepEqual(gcodeFeatureOptions(unmatched),gcodeFeatureOptions(pointFixture));
assert.deepEqual(gcodeFeatureOptions(pointFixture).slice(-2),[
  {value:"event:retract",label:"Retraction points",count:2},
  {value:"event:unretract",label:"Unretraction points",count:2}
]);
assert.equal(visibleRetractionEvent(grouped.byZ.get(.2)[0],"event:retract"),true);
assert.equal(visibleRetractionEvent(grouped.byZ.get(.2)[1],"event:retract"),false);
assert.equal(visibleRetractionEvent(grouped.byZ.get(.2)[0],"feature:outer wall"),false);
assert.equal(visibleGcodeSegment(pointFixture.layers[0].segments[0],"event:retract"),false);
assert.equal(groupRetractionEvents(parsed).omitted,0);
console.log("PASS: retraction points grouped without fabricated layers or segment counts");

// Compare with the previous repeated per-kind/per-palette scans, including
// filtered-out segments, wipe precedence, unknown selector and source order.
const paletteFixture=[
  ...wipePaths.map((s,i)=>({...s,toolId:i%2?1:null})),
  {extrusion:true,feature:"wipe",toolId:99},
  {extrusion:true,feature:"other",toolId:1},
  {extrusion:true,wipe:true,feature:"wipe",toolId:1},
];
for(const selection of ["all","travel","wipe","feature:wipe","feature:other","unclassified","invalid","event:retract"]){
  for(const [selectors,selector] of [
    [[null],()=>null],
    [[null,1],s=>s.toolId],
    [["slow","fast","unknown"],s=>s.feedrateMmMin==null?"unknown":s.feedrateMmMin<=600?"slow":"fast"],
  ]){
    let calls=0;
    const actual=bucketGcodeLayerSegments(paletteFixture,selection,selectors,s=>{calls++;return selector(s);});
    for(const kind of ["extrusion","travel","wipe"]){
      const expected=new Map((kind==="extrusion"?selectors:[null]).map(id=>[
        id,paletteFixture.filter(s=>visibleGcodeSegment(s,selection)&&gcodePathKind(s)===kind&&
          (kind!=="extrusion"||selector(s)===id)),
      ]));
      assert.deepEqual(actual[kind],expected);
    }
    assert.equal(calls,paletteFixture.filter(s=>visibleGcodeSegment(s,selection)&&gcodePathKind(s)==="extrusion").length);
  }
}
// A large palette must not multiply classification work by its bucket count.
const large=Array.from({length:20_000},(_,i)=>({extrusion:true,toolId:i%32}));
let calls=0;
const groupedLarge=bucketGcodeLayerSegments(large,"all",Array.from({length:32},(_,i)=>i),s=>{calls++;return s.toolId;});
assert.equal(calls,20_000);
assert.equal([...groupedLarge.extrusion.values()].reduce((n,b)=>n+b.length,0),large.length);
assert.ok([...groupedLarge.extrusion.values()].every(b=>b.length===625));
console.log("PASS: single-pass 3D path bucketing preserves previous filters, palette membership and order; 20,000 paths classified once each across 32 selectors");

// The sequence index counts source commands, not tessellated arc chords,
// and interleaves stationary events without relying on draw bucket order.
const commandFixture="M83\nG0 X10 Z0.2\nG3 X0 Y10 I-10 J0 E1\nG1 E-1\nG1 X0 Y20 E1\nG1 Z0.4\nG1 X10 E1";
const commandParsed=parseGcodeToolpaths(commandFixture,{includeSourceLine:true});
const commandEvents=groupRetractionEvents(commandParsed);
const commandLayer=commandParsed.layers[0];
assert.equal(commandLayer.z,.2);
assert.ok(commandLayer.segments.filter(s=>s.sourceLine===3).length>1);
assert.deepEqual(gcodeLayerCommandLines(commandLayer,commandEvents.byZ.get(.2)),[2,3,4,5]);
assert.deepEqual(gcodeLayerCommandLines(commandParsed.layers[1],commandEvents.byZ.get(.4)),[6,7]);
assert.equal(gcodeLayerCommandLines(parseGcodeToolpaths(commandFixture).layers[0]),null);
assert.equal(gcodeLayerCommandLines(commandLayer,[{sourceLine:0}]),null);
assert.equal(gcodeLayerCommandLines({segments:[{sourceLine:2},{sourceLine:1}]}),null);
assert.equal(gcodeLayerCommandLines({segments:[{sourceLine:2.5}]}),null);
assert.deepEqual(gcodeLayerCommandLines({segments:[]},[]),[]);
console.log("PASS: destination-Z source command index groups arc chords, includes events and rejects absent/unordered metadata");

// The renderer uses a per-batch upper bound, not a per-chord slider.
{
  const {gcodePrefixRecordCount}=await import("./gcode-feature-filter.mjs");
  const lines=[2,5,5,5,9];
  assert.deepEqual([0,2,4,5,8,9,Infinity].map(n=>gcodePrefixRecordCount(lines,n)),[0,1,1,4,4,5,5]);
  assert.equal(gcodePrefixRecordCount([undefined],Infinity),1);
  assert.equal(gcodePrefixRecordCount([],5),0);
}

// The endpoint belongs to the exact selected source line, not the last
// visible feature, first tessellated chord or rounded layer height.
{
  const {gcodeCommandEndpoint}=await import("./gcode-feature-filter.mjs");
  const layer={z:0.2,segments:[
    {sourceLine:2,x2:10,y2:0,z2:0.2004},
    {sourceLine:3,x2:5,y2:5,z2:0.2004},
    {sourceLine:3,x2:0,y2:10,z2:0.2004},
    {sourceLine:6,x2:0,y2:20,z2:0.2004},
  ]};
  const events=[{sourceLine:4,x:0,y:10,z:0.2004}];
  assert.deepEqual(gcodeCommandEndpoint(layer,events,2),[10,0,0.2004]);
  assert.deepEqual(gcodeCommandEndpoint(layer,events,3),[0,10,0.2004]);
  assert.deepEqual(gcodeCommandEndpoint(layer,events,4),[0,10,0.2004]);
  assert.equal(gcodeCommandEndpoint(layer,events,0),null);
  assert.equal(gcodeCommandEndpoint(layer,events,5),null);
  assert.equal(gcodeCommandEndpoint(layer,[{sourceLine:3,x:0,y:0,z:0}],3),null);
  assert.equal(gcodeCommandEndpoint({segments:[{sourceLine:2,x2:NaN,y2:0,z2:0}]},[],2),null);
}

{
  const {canPlayGcodeLayersInOrder}=await import("./gcode-feature-filter.mjs");
  const test=source=>{
    const data=parseGcodeToolpaths(source,{includeSourceLine:true});
    return canPlayGcodeLayersInOrder(data,groupRetractionEvents(data));
  };
  assert.equal(test(commandFixture),true);
  assert.equal(test(commandFixture+"\nG1 Z0.2\nG1 X20 E1"),false);
  assert.equal(test("M83\nG1 Z0.2\nG1 X10 E1"),false);
  assert.equal(canPlayGcodeLayersInOrder(commandParsed,{...commandEvents,omitted:1}),false);
  const legacy=parseGcodeToolpaths(commandFixture);
  assert.equal(canPlayGcodeLayersInOrder(legacy,groupRetractionEvents(legacy)),false);
  console.log("PASS: cross-Z playback requires strictly ordered complete represented command groups");
}

// The option's count describes all drawable path records, not just deposition.
// Retraction markers remain point events and are not added to that count.
// Arc tessellation contributes its represented segments, not source commands.
for (const data of [parsed, untagged, wipeFixture, pointFixture, commandParsed,
  parseGcodeToolpaths("G0 X10"), parseGcodeToolpaths("M83\nG1 E-1"),
  parseGcodeToolpaths("")]) {
  const opts=gcodeFeatureOptions(data);
  const paths=data.layers.flatMap(layer=>layer.segments);
  assert.equal(opts[0].count, paths.length);
  assert.equal(opts[0].count, paths.filter(s=>visibleGcodeSegment(s,ALL_GCODE_PATHS)).length);
  assert.equal(opts[0].count, opts.slice(1).filter(o=>!o.value.startsWith("event:")).reduce((n,o)=>n+o.count,0));
}
console.log("PASS: All paths count matches actual path records; point events remain separate");

// 2D draw batches must retain the previous planar, prefix, feature and
// tool-selector semantics (including unknown and wipe precedence).
{
  const layer={z:.2,segments:[
    {sourceLine:1,z1:0,z2:.2,extrusion:false,toolId:null},
    {sourceLine:2,z1:.2,z2:.2,extrusion:false,toolId:null},
    {sourceLine:3,z1:.2,z2:.2,extrusion:true,toolId:null,feature:"wall"},
    {sourceLine:4,z1:.2,z2:.2,extrusion:true,toolId:1,feature:"wall"},
    {sourceLine:4,z1:.2,z2:.2,extrusion:true,toolId:1,feature:"wall"},
    {sourceLine:5,z1:.2,z2:.2,extrusion:true,wipe:true,toolId:1,feature:"wall"},
    {sourceLine:6,z1:.2,z2:.2,extrusion:true,toolId:99,feature:"wall"},
    {sourceLine:7,z1:.2,z2:.2,extrusion:true,toolId:2,feature:"other"},
  ]};
  for(const cutoff of [0,3,4,5,Infinity])for(const selection of ["all","travel","wipe","feature:wall","feature:other","event:retract"])for(const multi of [false,true]){
    const visible=layer.segments.filter(s=>s.sourceLine<=cutoff&&visibleGcodeSegment(s,selection)&&isPlanarLayerSegment(s,layer.z));
    const selectors=multi?[null,1,2]:[null];
    const buckets=bucketGcodeLayerSegments(visible,ALL_GCODE_PATHS,selectors,s=>multi?s.toolId:null);
    assert.deepEqual(buckets.travel.get(null),visible.filter(s=>gcodePathKind(s)==="travel"));
    assert.deepEqual(buckets.wipe.get(null),visible.filter(s=>gcodePathKind(s)==="wipe"));
    for(const id of selectors)assert.deepEqual(buckets.extrusion.get(id),visible.filter(s=>gcodePathKind(s)==="extrusion"&&(!multi||s.toolId===id)));
  }
  console.log("PASS: 2D planar/prefix/filter draw batches preserve previous path and selector membership");
}

// 2D deposition statistics: explicit zero is valid only for fan/setpoints/PA;
// wipe and travel never contribute even if a synthetic wipe carries extrusion.
{
  const {summarizeGcodeDeposition}=await import("./gcode-feature-filter.mjs");
  const rows=[
    {extrusion:true,feedrateMmMin:600,commandedPartFanPercent:0,commandedNozzleTempC:0,commandedBedTempC:0,lastPressureAdvanceCommand:0,annotatedWidthMm:.4,annotatedHeightMm:.2,estimatedCommandedFlowMm3S:1},
    {extrusion:true,feedrateMmMin:1200,commandedPartFanPercent:100,commandedNozzleTempC:220,commandedBedTempC:60,lastPressureAdvanceCommand:.05,annotatedWidthMm:.6,annotatedHeightMm:.3,estimatedCommandedFlowMm3S:2},
    {extrusion:true,feedrateMmMin:0,commandedPartFanPercent:101,commandedNozzleTempC:NaN,commandedBedTempC:301,lastPressureAdvanceCommand:-1,annotatedWidthMm:0,annotatedHeightMm:Infinity,estimatedCommandedFlowMm3S:0},
    {extrusion:true},
    {extrusion:true,wipe:true,feedrateMmMin:90000,commandedPartFanPercent:50},
    {extrusion:false,feedrateMmMin:90000,commandedPartFanPercent:50},
  ];
  const before=structuredClone(rows);
  const actual=summarizeGcodeDeposition(rows,{flowEnabled:true});
  const range=(min,max,unknown=2)=>({min,max,unknown});
  assert.deepEqual(actual,{feed:range(10,20),fan:range(0,100),nozzle:range(0,220),bed:range(0,60),pa:range(0,.05),extrusionFactor:range(Infinity,-Infinity,4),width:range(.4,.6),height:range(.2,.3),flow:range(1,2)});
  assert.deepEqual(rows,before);
  assert.equal(Object.hasOwn(summarizeGcodeDeposition(rows),"flow"),false);
  assert.deepEqual(summarizeGcodeDeposition([]).feed,range(Infinity,-Infinity,0));
  const real=parseGcodeToolpaths("M83\nG1 Z0.2\nG1 X10 E1 F600\n;WIPE_START\nG1 X20 E1 F9000\n;WIPE_END\nG1 X30 E1 F1200");
  assert.deepEqual(summarizeGcodeDeposition(real.layers.flatMap(l=>l.segments)).feed,range(10,20,0));
  console.log("PASS: single-scan deposition ranges preserve explicit zero and unknown semantics; wipe/travel excluded");
}

// Linear command merge preserves the sorted-unique reference contract even
// for long arc runs, interleaved events and repeated lines in either stream.
{
  const rows=lines=>lines.map(sourceLine=>({sourceLine}));
  for(const [a,b] of [
    [[],[]], [[],[1,1,3]], [[2,2,5],[]],
    [[1,1,3,8,8,10],[1,2,2,3,9,10,11]],
    [Array.from({length:20000},(_,i)=>2+Math.floor(i/4)*2),
     Array.from({length:5000},(_,i)=>1+i*2)],
    [[Number.MAX_SAFE_INTEGER],[1,Number.MAX_SAFE_INTEGER]],
  ]){
    const layer={segments:rows(a)},events=rows(b);
    const before=structuredClone([layer,events]);
    assert.deepEqual(gcodeLayerCommandLines(layer,events),[...new Set([...a,...b])].sort((x,y)=>x-y));
    assert.deepEqual([layer,events],before);
  }
  for(const bad of [[1,3,2],[1,NaN],[1,Infinity],[1,0],[1,1.5],[1,Number.MAX_SAFE_INTEGER+1],[1,undefined]]){
    assert.equal(gcodeLayerCommandLines({segments:rows(bad)},rows([1,2])),null);
    assert.equal(gcodeLayerCommandLines({segments:rows([1,2])},rows(bad)),null);
  }
  console.log("PASS: linear command merge matches sorted unique reference and rejects invalid metadata");
}


// Cross-Z eligibility only needs validated stream extrema. Compare against
// the full sorted-unique command index, including event-only layers and
// malformed interior records whose endpoints appear valid.
{
  const {canPlayGcodeLayersInOrder}=await import("./gcode-feature-filter.mjs");
  const rows=lines=>lines.map(sourceLine=>({sourceLine}));
  const reference=(data,groups)=>{
    if(data.layers.length<2||groups.omitted!==0)return false;
    let last=0;
    for(const layer of data.layers){
      const lines=gcodeLayerCommandLines(layer,groups.byZ.get(layer.z)??[]);
      if(!lines?.length||lines[0]<=last)return false;
      last=lines[lines.length-1];
    }
    return true;
  };
  const fixtures=[
    [[1,2,2],[3],[4,5],[6]],
    [[],[1,2],[3,4],[]],
    [[1,2],[],[],[3,4]],
    [[],[],[3,4],[]],
    [[1,2],[5],[4,6],[]],
    [[1,4],[],[4,6],[]],
    [[1,4,2,5],[],[6,7],[]],
    [[1,2],[1,NaN,3],[4,5],[]],
    [[1,2],[],[3,Infinity,5],[]],
    [[1,2],[],[3,4],[3,2,5]],
    [[1,2],[],[3,Number.MAX_SAFE_INTEGER],[]],
    [Array.from({length:25000},(_,i)=>1+Math.floor(i/5)),[5001],[5002,5003],[5004]],
  ];
  for(const [s1,e1,s2,e2] of fixtures){
    const data={layers:[{z:.2,segments:rows(s1)},{z:.4,segments:rows(s2)}]};
    const groups={byZ:new Map([[.2,rows(e1)],[.4,rows(e2)]]),omitted:0};
    assert.equal(canPlayGcodeLayersInOrder(data,groups),reference(data,groups));
  }
  console.log("PASS: cross-Z eligibility validates all records and matches full index reference without index allocation");
}

// Prefix rendering can stop at the first later source line because the
// command index has validated monotonic metadata. Legacy full-layer mode
// still accepts missing source lines, and nonplanar paths remain 3D-only.
{
  const {selectGcodePlanarPaths}=await import("./gcode-feature-filter.mjs");
  const rows=[
    {sourceLine:1,z1:0,z2:.2,extrusion:false},
    {sourceLine:2,z1:.2,z2:.2,extrusion:true,feature:"wall"},
    {sourceLine:2,z1:.2,z2:.2,extrusion:true,feature:"wall"},
    {sourceLine:3,z1:.2,z2:.2,extrusion:true,wipe:true},
    {sourceLine:4,z1:.2,z2:.3,extrusion:true,feature:"wall"},
    {sourceLine:5,z1:.2,z2:.2,extrusion:false},
  ];
  for(const legacy of [false,true]){
    const layer={z:.2,segments:legacy?rows.map(({sourceLine,...rest})=>rest):rows};
    for(const cutoff of legacy?[Infinity]:[0,1,2,3,4,5,Infinity])
      for(const selection of ["all","travel","wipe","feature:wall","event:retract","invalid"]){
        const eligible=layer.segments.filter(s=>(cutoff===Infinity||s.sourceLine<=cutoff)&&visibleGcodeSegment(s,selection));
        const visible=eligible.filter(s=>isPlanarLayerSegment(s,layer.z));
        assert.deepEqual(selectGcodePlanarPaths(layer,selection,cutoff,isPlanarLayerSegment),
          {visible,nonPlanarCount:eligible.length-visible.length});
      }
  }
  // Access counts prove that a small prefix does not scan the whole layer.
  let reads=0;
  const large={z:.2,segments:Array.from({length:25000},(_,i)=>({
    get sourceLine(){reads++;return i+1;},z1:.2,z2:.2,extrusion:true
  }))};
  assert.equal(selectGcodePlanarPaths(large,"all",10,isPlanarLayerSegment).visible.length,10);
  assert.equal(reads,11);
  console.log("PASS: planar prefix render preserves filters, atomic chords, nonplanar counts and legacy full-layer behavior; visits only prefix plus one");
}


{
  const p=parseGcodeToolpaths("M83\nM221 S95\nG1 X10 E1\n;WIPE_START\nM221 S200\nG1 X20 E1\n;WIPE_END\nM221 S0\nG1 X30 E1\nM221 T1 S80\nG1 X40 E1");
  const {summarizeGcodeDeposition}=await import("./gcode-feature-filter.mjs");
  assert.deepEqual(summarizeGcodeDeposition(p.layers.flatMap(l=>l.segments)).extrusionFactor,{min:0,max:95,unknown:1});
  console.log("PASS: visible deposition M221 range excludes wipe/travel and retains unknowns");
}
