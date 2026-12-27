// Explicit hot-plate selection must reach actual one-slicer-api session.init,
// not merely be displayed in the localhost UI. A fake engine isolates JSON
// forwarding; this is NOT an actual slicer/print safety or parity test.
import assert from "node:assert/strict";
import {resolveOrcaProfileCollection} from "./orca-profile-collection.mjs";
import {sliceMultiStlWithEngine,GENERIC_PLA_TEST_CONFIG,makeRestrictedInitConfig} from "./slice-stl.mjs";

const records=[
  {name:"TestPrinter",type:"machine",nozzle_diameter:["0.4"],printable_height:"250"},
  {name:"PLA Base",type:"filament",nozzle_temperature:["220"],nozzle_temperature_initial_layer:["235"],filament_flow_ratio:["0.98"],hot_plate_temp:["65"],hot_plate_temp_initial_layer:["75"],
    filament_extruder_variant:["Direct Drive Standard","Direct Drive High Flow"],
    filament_max_volumetric_speed:["12","21"]},
  {name:"PLA Selected",type:"filament",inherits:"PLA Base"},
  {name:"Standard",type:"process",layer_height:"0.2",wall_loops:"2",sparse_infill_density:"15%"},
];
const selection={machine:"TestPrinter",filament:"PLA Selected",process:"Standard"};
async function run(plateType,filamentVariant) {
  let config=null,process=null,disposed=false;
  const fakeEngine={createSession:async()=>({
    init:async bytes=>{config=JSON.parse(new TextDecoder().decode(bytes));},
    applyProfile:async(format,bytes)=>{process={format,settings:JSON.parse(new TextDecoder().decode(bytes))};},
    setObjects:async()=>{},
    slice:async()=>({schemaVersion:"0.7.0",plateResults:[{
      plateId:"plate-0",assets:[{kind:"gcode",id:"fixture"}],
    }]}),
    getAsset:async()=>new TextEncoder().encode("G1 X0 Y0\n".repeat(30)),
    dispose:async()=>{disposed=true;},
  })};
  const resolved=resolveOrcaProfileCollection(records,selection,{plateType,filamentVariant});
  await sliceMultiStlWithEngine(fakeEngine,[{bytes:new Uint8Array(134)}],null,null,resolved);
  assert.ok(disposed,"Slicer session must be disposed");
  return {config,process,resolved};
}
const implicit=await run(undefined);
assert.equal(implicit.process?.format,"orca.native-json");
assert.deepEqual(implicit.process?.settings,
  {layer_height:"0.2",wall_loops:"2",sparse_infill_density:"15"},
  "selected restricted process must now be sent even without a duplicate override");
assert.equal(implicit.config.bed_temperature,GENERIC_PLA_TEST_CONFIG.bed_temperature);
assert.equal(implicit.resolved.filament.selectedBed,null);
const explicit=await run("hot","Direct Drive High Flow");
assert.equal(explicit.config.bed_temperature,"65");
assert.equal(explicit.config.nozzle_temperature,"220");
assert.deepEqual(explicit.config.nozzle_temperature_initial_layer,["235"]);
assert.deepEqual(implicit.config.nozzle_temperature_initial_layer,["235"]);
assert.deepEqual(implicit.config.filament_flow_ratio,["0.98"]);
assert.deepEqual(explicit.config.filament_flow_ratio,["0.98"]);
assert.ok(!implicit.resolved.filament.unsupported.includes("filament_flow_ratio"));
assert.equal(explicit.resolved.filament.selectedBed.source,"PLA Base");
assert.equal(explicit.resolved.filament.selectedBed.initialLayerSource,"PLA Base");
assert.equal(explicit.resolved.filament.selectedBed.initialLayerTemperature,"75");
assert.deepEqual(explicit.config.hot_plate_temp_initial_layer,["75"]);
assert.deepEqual(explicit.config.hot_plate_temp,["65"]);
assert.equal(explicit.config.curr_bed_type,"High Temp Plate");
assert.deepEqual(explicit.config.filament_max_volumetric_speed,["21"]);
assert.equal(implicit.config.filament_max_volumetric_speed,undefined);
assert.ok(implicit.resolved.filament.unsupported.includes("filament_max_volumetric_speed"));
assert.equal(implicit.config.curr_bed_type,undefined);
assert.equal(implicit.config.hot_plate_temp_initial_layer,undefined);
assert.ok(!explicit.resolved.filament.unsupported.includes("hot_plate_temp_initial_layer"));
console.log("PASS: explicitly selected volumetric flow cap forwarded into session.init; implicit multi-limit excluded");
console.log("PASS: native inherited first-layer nozzle and flow-ratio vectors reach actual session.init payload");
console.log("PASS: native first-layer hot_plate_temp_initial_layer vector and steady hot bed reach session.init only after opt-in");
// Explicit machine capability OFF is scalar, not a material vector.
// A nearer ON or malformed token stays unsupported, not a parent OFF.
// This is a wire test only; no claim about fan commands or hardware.
{
  const key="support_air_filtration";
  const variant=(parent,child,hasChild=false)=>[
    ...records.map(p=>p.name==="TestPrinter"?{...p,inherits:"Printer Base",...(hasChild?{[key]:child}:{})}:p),
    {name:"Printer Base",type:"machine",[key]:parent},
  ];
  const baseline=makeRestrictedInitConfig(resolveOrcaProfileCollection(records,selection));
  assert.equal(Object.hasOwn(baseline,key),false);
  const inherited=resolveOrcaProfileCollection(variant("0"),selection);
  assert.equal(inherited.machine.settings[key],"0");
  assert.ok(!inherited.machine.unsupported.includes(key));
  assert.deepEqual({...makeRestrictedInitConfig(inherited)},{...baseline,[key]:"0"});
  const childOff=resolveOrcaProfileCollection(variant("1","0",true),selection);
  assert.equal(makeRestrictedInitConfig(childOff)[key],"0");
  for(const bad of ["1","false",false,0,["0"]," 0"]){
    const child=resolveOrcaProfileCollection(variant("0",bad,true),selection);
    assert.ok(child.machine.unsupported.includes(key));
    assert.equal(Object.hasOwn(child.machine.settings,key),false);
    assert.equal(Object.hasOwn(makeRestrictedInitConfig(child),key),false);
    assert.throws(()=>makeRestrictedInitConfig({...inherited,machine:{...inherited.machine,
      settings:{...inherited.machine.settings,[key]:bad}}}),/air filtration capability/);
  }
  assert.throws(()=>makeRestrictedInitConfig({...inherited,machine:{...inherited.machine,
    unsupported:[...inherited.machine.unsupported,key]}}),/air filtration capability/);
}
console.log("PASS: explicit scalar machine air filtration OFF; no default injection or unsupported child fallback");

// The actual session.init payload must retain the selected native enum and
// per-filament vector for a non-hot plate; this uses a fake engine only.
const texturedRecords=records.map(p=>p.name==="PLA Base"
  ? {...p,textured_plate_temp:["55"],textured_plate_temp_initial_layer:["60"]}:p);
const texturedResolved=resolveOrcaProfileCollection(texturedRecords,selection,{plateType:"textured"});
let texturedInit=null;
await sliceMultiStlWithEngine({createSession:async()=>({
  init:async bytes=>{texturedInit=JSON.parse(new TextDecoder().decode(bytes));},
  applyProfile:async()=>{},
  setObjects:async()=>{},slice:async()=>({schemaVersion:"0.7.0",plateResults:[{plateId:"plate-0",assets:[{kind:"gcode",id:"fixture"}]}]}),
  getAsset:async()=>new TextEncoder().encode("G1 X1 Y1 E1\n".repeat(30)),
  dispose:async()=>{}
})},[{bytes:new Uint8Array(134)}],null,null,texturedResolved);
assert.equal(texturedInit.curr_bed_type,"Textured PEI Plate");
assert.equal(texturedInit.bed_temperature,"55");
assert.deepEqual(texturedInit.textured_plate_temp,["55"]);
assert.deepEqual(texturedInit.textured_plate_temp_initial_layer,["60"]);
assert.equal(texturedInit.hot_plate_temp,undefined);
console.log("PASS: opt-in textured plate native enum and first/other-layer vectors reach session.init");

// Local-only source-resolved process speeds must pass the *second* override
// allow-list and reach session.applyProfile, not merely resolve as JSON.
// This fake engine tests the bridge payload, NOT actual sliced G-code speeds.
const speedSettings = {
  sparse_infill_speed:"50", internal_solid_infill_speed:"50",
  top_surface_speed:"30", gap_infill_speed:"30", bridge_speed:"50",
  // Exact native mode selection is opt-in and independent of the numeric speeds.
  wall_generator:"classic", gap_fill_target:"everywhere",
};
const speedRecords = records.map(p => p.name === "Standard"
  ? {...p, ...speedSettings} : p);
const speedCollection = resolveOrcaProfileCollection(speedRecords,selection);
let appliedProfile = null, speedSessionDisposed = false;
await sliceMultiStlWithEngine({createSession:async()=>({
  init:async()=>{},
  applyProfile:async(format,bytes)=>{
    appliedProfile={format,settings:JSON.parse(new TextDecoder().decode(bytes))};
  },
  setObjects:async()=>{},
  slice:async()=>({schemaVersion:"0.7.0",plateResults:[{
    plateId:"plate-0",assets:[{kind:"gcode",id:"fixture"}],
  }]}),
  getAsset:async()=>new TextEncoder().encode("G1 X1 Y1 E1\n".repeat(30)),
  dispose:async()=>{speedSessionDisposed=true;},
})},[{bytes:new Uint8Array(134)}],null,speedCollection.process.settings,speedCollection);
assert.ok(speedSessionDisposed,"Speed bridge session must be disposed");
assert.equal(appliedProfile?.format,"orca.native-json");
for(const [key,value] of Object.entries(speedSettings))
  assert.equal(appliedProfile.settings[key],value,
    key+" must reach session.applyProfile without being silently dropped");
console.log("PASS: four pinned process speeds and explicit classic/everywhere modes reach session.applyProfile in isolated mock bridge");


 // Source inheritance and init wire proof only, not actual WASM readback.
 const thresholdRecords=(parent,child,hasChild=false)=>records.map(p=>
   p.name==="PLA Base"?{...p,overhang_fan_threshold:parent}:
   p.name==="PLA Selected"&&hasChild?{...p,overhang_fan_threshold:child}:p);
 const baseWithoutThreshold=resolveOrcaProfileCollection(records,selection);
 assert.equal(makeRestrictedInitConfig(baseWithoutThreshold).overhang_fan_threshold,undefined);
 for(const t of ["0%","10%","25%","50%","75%","95%"]){
   const inherited=resolveOrcaProfileCollection(thresholdRecords([t]),selection);
   assert.deepEqual(inherited.filament.settings.overhang_fan_threshold,[t]);
   assert.ok(!inherited.filament.unsupported.includes("overhang_fan_threshold"));
   assert.deepEqual(makeRestrictedInitConfig(inherited).overhang_fan_threshold,[t]);
 }
 const overridden=resolveOrcaProfileCollection(thresholdRecords(["95%"],["50%"],true),selection);
 assert.deepEqual(makeRestrictedInitConfig(overridden).overhang_fan_threshold,["50%"]);
 for(const bad of ["50%",50,["15%"],["nil"],[],["50%","95%"],[null],[" 50%"],[50]]){
   assert.throws(()=>resolveOrcaProfileCollection(thresholdRecords(["95%"],bad,true),selection),/overhang_fan_threshold/);
   const forged=structuredClone(overridden);
   forged.filament.settings.overhang_fan_threshold=bad;
   assert.throws(()=>makeRestrictedInitConfig(forged),/overhang_fan_threshold/);
 }
 console.log("PASS: single-slot cooling threshold inheritance, override, omission and init boundary refusal; not WASM readback");

 // Pinned coInts speed is independent of the six threshold enum values.
 const fanRecords=(parent,child,hasChild=false)=>records.map(p=>
   p.name==="PLA Base"?{...p,overhang_fan_speed:parent}:
   p.name==="PLA Selected"&&hasChild?{...p,overhang_fan_speed:child}:p);
 assert.equal(makeRestrictedInitConfig(baseWithoutThreshold).overhang_fan_speed,undefined);
 for(const t of ["0","37","100"]){
   const inherited=resolveOrcaProfileCollection(fanRecords([t]),selection);
   assert.deepEqual(inherited.filament.settings.overhang_fan_speed,[t]);
   assert.ok(!inherited.filament.unsupported.includes("overhang_fan_speed"));
   assert.deepEqual(makeRestrictedInitConfig(inherited).overhang_fan_speed,[t]);
 }
 const fanOverride=resolveOrcaProfileCollection(fanRecords(["100"],["0"],true),selection);
 assert.deepEqual(makeRestrictedInitConfig(fanOverride).overhang_fan_speed,["0"]);
 for(const bad of ["50",50,["50%"],["-1"],["101"],["1.5"],["nil"],[],["50","100"],[null],[" 50"],[50]]){
   assert.throws(()=>resolveOrcaProfileCollection(fanRecords(["100"],bad,true),selection),/overhang_fan_speed/);
   const forged=structuredClone(fanOverride);
   forged.filament.settings.overhang_fan_speed=bad;
   assert.throws(()=>makeRestrictedInitConfig(forged),/overhang_fan_speed/);
 }
 console.log("PASS: single-slot overhang fan speed inheritance, explicit zero, omission and init refusal; not real fan output");

// Ordinary cooling bounds are coFloats, not coInts or enum percentages.
for(const key of ["fan_min_speed","fan_max_speed"]){
  const fanLimitRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  const other=key==="fan_min_speed"?"fan_max_speed":"fan_min_speed";
  for(const token of ["0","35","37.5","100","100.0"]){
    const inherited=resolveOrcaProfileCollection(fanLimitRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    assert.equal(wire[other],undefined);
  }
  const override=resolveOrcaProfileCollection(fanLimitRecords(["100"],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of ["50",50,["50%"],["-1"],["100.01"],["101"],["NaN"],["1e1"],["nil"],[],["50","100"],[null],[" 50"],[50],["0.1234567890123"]]){
    assert.throws(()=>resolveOrcaProfileCollection(fanLimitRecords(["100"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
console.log("PASS: single-slot float fan bounds inheritance, explicit zero, omission and init refusal; not real fan output");

// Pinned coInts layer controls: preserve native tokens, including zero,
// and do not invent a ramp when one key is missing.
for(const key of ["close_fan_the_first_x_layers","full_fan_speed_layer"]){
  const layerRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  const other=key==="close_fan_the_first_x_layers"?"full_fan_speed_layer":"close_fan_the_first_x_layers";
  for(const token of ["0","1","3","999","1000"]){
    const inherited=resolveOrcaProfileCollection(layerRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    assert.equal(wire[other],undefined);
  }
  const override=resolveOrcaProfileCollection(layerRecords(["3"],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of ["1",1,["-1"],["1001"],["1.0"],["1.5"],["01"],["1e2"],["nil"],["1%"],[],["1","2"],[null],[1],[" 1"]]){
    assert.throws(()=>resolveOrcaProfileCollection(layerRecords(["3"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
const independentLayers=resolveOrcaProfileCollection(records.map(p=>p.name==="PLA Base"?
  {...p,close_fan_the_first_x_layers:["3"],full_fan_speed_layer:["1"]}:p),selection);
assert.deepEqual(makeRestrictedInitConfig(independentLayers).close_fan_the_first_x_layers,["3"]);
assert.deepEqual(makeRestrictedInitConfig(independentLayers).full_fan_speed_layer,["1"]);
console.log("PASS: single-slot cooling layer counts, explicit zero, omission, independent native precedence and init refusal; not real fan output");

// Pinned coFloats layer-time controls: no fabricated defaults or ordering.
for(const key of ["fan_cooling_layer_time","slow_down_layer_time"]){
  const timeRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  const other=key==="fan_cooling_layer_time"?"slow_down_layer_time":"fan_cooling_layer_time";
  for(const token of ["0","0.25","4","100","999.125","1000","1000.0"]){
    const inherited=resolveOrcaProfileCollection(timeRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    assert.equal(wire[other],undefined);
  }
  const override=resolveOrcaProfileCollection(timeRecords(["60"],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of ["4",4,["-1"],["1000.01"],["1001"],["4%"],["NaN"],["1e2"],["nil"],[],["4","8"],[null],[4],[" 4"],["01"],["0.1234567890123"]]){
    assert.throws(()=>resolveOrcaProfileCollection(timeRecords(["60"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
const independentTimes=resolveOrcaProfileCollection(records.map(p=>p.name==="PLA Base"?
  {...p,fan_cooling_layer_time:["4"],slow_down_layer_time:["100"]}:p),selection);
assert.deepEqual(makeRestrictedInitConfig(independentTimes).fan_cooling_layer_time,["4"]);
assert.deepEqual(makeRestrictedInitConfig(independentTimes).slow_down_layer_time,["100"]);
console.log("PASS: single-slot cooling layer times, explicit zero, omission, native precedence and init refusal; not real slowdown output");

// Non-nullable native cooling toggle and minimum speed; no inferred defaults.
for(const [key,valid,invalid] of [
  ...["slow_down_for_layer_cooling","reduce_fan_stop_start_freq","dont_slow_down_outer_wall"].map(key=>
    [key,["0","1"],["1",1,true,["2"],["true"],[true],[1],["nil"],[],["0","1"],[null]]]),
  ["slow_down_min_speed",["0","0.25","10","999.125","1000","1000.0"],["10",10,["-1"],["1000.01"],["1001"],["10%"],["NaN"],["1e2"],["nil"],[],["4","8"],[null],[4],[" 4"],["01"],["0.1234567890123"]]],
]){
  const withValue=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  for(const token of valid){
    const inherited=resolveOrcaProfileCollection(withValue([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    assert.deepEqual(makeRestrictedInitConfig(inherited)[key],[token]);
  }
  const override=resolveOrcaProfileCollection(withValue([valid[1]],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of invalid){
    assert.throws(()=>resolveOrcaProfileCollection(withValue([valid[1]],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
const disabledCooling=resolveOrcaProfileCollection(records.map(p=>p.name==="PLA Base"?
  {...p,slow_down_for_layer_cooling:["0"],slow_down_min_speed:["10.5"]}:p),selection);
assert.deepEqual(makeRestrictedInitConfig(disabledCooling).slow_down_for_layer_cooling,["0"]);
assert.deepEqual(makeRestrictedInitConfig(disabledCooling).slow_down_min_speed,["10.5"]);
console.log("PASS: cooling slowdown toggle and min speed inheritance, omission, zero, independent init refusal; not real slowdown output");

const independentCoolingToggles=resolveOrcaProfileCollection(records.map(p=>p.name==="PLA Base"?
  {...p,slow_down_for_layer_cooling:["0"],reduce_fan_stop_start_freq:["1"],dont_slow_down_outer_wall:["1"]}:
  p.name==="PLA Selected"?{...p,dont_slow_down_outer_wall:["0"]}:p),selection);
const coolingToggleWire=makeRestrictedInitConfig(independentCoolingToggles);
assert.deepEqual(coolingToggleWire.slow_down_for_layer_cooling,["0"]);
assert.deepEqual(coolingToggleWire.reduce_fan_stop_start_freq,["1"]);
assert.deepEqual(coolingToggleWire.dont_slow_down_outer_wall,["0"]);
console.log("PASS: independent fan keep-on and outer-wall slowdown toggles; inheritance and init only");

 // Auxiliary speed is a separate coInts vector, not a machine capability.
 {
   const key="additional_cooling_fan_speed";
   const auxRecords=(parent,child,hasChild=false)=>records.map(p=>
     p.name==="PLA Base"?{...p,[key]:parent,overhang_fan_speed:["37"]}:
     p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
   assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
   for(const token of ["0","70","100"]){
     const inherited=resolveOrcaProfileCollection(auxRecords([token]),selection);
     assert.deepEqual(inherited.filament.settings[key],[token]);
     assert.ok(!inherited.filament.unsupported.includes(key));
     const wire=makeRestrictedInitConfig(inherited);
     assert.deepEqual(wire[key],[token]);
     assert.deepEqual(wire.overhang_fan_speed,["37"]);
     assert.equal(wire.auxiliary_fan,makeRestrictedInitConfig(baseWithoutThreshold).auxiliary_fan);
   }
   const override=resolveOrcaProfileCollection(auxRecords(["70"],["0"],true),selection);
   assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
   for(const bad of ["70",70,["70%"],["-1"],["101"],["1.5"],["nil"],[],["0","70"],[null],[" 70"],[70],["070"]]){
     assert.throws(()=>resolveOrcaProfileCollection(auxRecords(["70"],bad,true),selection),/additional_cooling_fan_speed/);
     const forged=structuredClone(override);
     forged.filament.settings[key]=bad;
     assert.throws(()=>makeRestrictedInitConfig(forged),/additional_cooling_fan_speed/);
   }
   console.log("PASS: independent auxiliary cooling speed inheritance and init refusal; no machine enablement or fan output claim");
 }

// Pinned material statistics are independent, single-filament native vectors.
for(const [key,typical,max,over] of [
  ["filament_density","1.24","30","30.0001"],
  ["filament_cost","20","10000000","10000001"],
]){
  const materialRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  for(const token of ["0",typical,max,"1.2400"]){
    const inherited=resolveOrcaProfileCollection(materialRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    assert.deepEqual(makeRestrictedInitConfig(inherited)[key],[token]);
  }
  const override=resolveOrcaProfileCollection(materialRecords([typical],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of [typical,1,[1],["-1"],[over],["nil"],[],["0",typical],
      [null],[" 1"],["1\n"],["1e2"],["1%"],["01"],["1.0000000000001"]]){
    assert.throws(()=>resolveOrcaProfileCollection(materialRecords([typical],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
console.log("PASS: material density/cost inheritance, zero, exact single-slot tokens and init refusal; statistics wire only");

// Independent percentage vectors: no implicit default or scalar coercion.
for(const key of ["filament_shrink","filament_shrinkage_compensation_z"]){
  const other=key==="filament_shrink"?"filament_shrinkage_compensation_z":"filament_shrink";
  const materialRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  assert.equal(makeRestrictedInitConfig(baseWithoutThreshold)[key],undefined);
  for(const token of ["95%","99.25%","100%","100.000000%","105%"]){
    const inherited=resolveOrcaProfileCollection(materialRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    assert.equal(wire[other],undefined);
  }
  const override=resolveOrcaProfileCollection(materialRecords(["99%"],["100%"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["100%"]);
  for(const bad of ["100%",100,[100],["100"],["0%"],["94.999999%"],["105.000001%"],
      ["NaN%"],["100%\n"],[" 100%"],["100.0000001%"],[],["99%","100%"],[null]]){
    assert.throws(()=>resolveOrcaProfileCollection(materialRecords(["100%"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
console.log("PASS: independent XY/Z shrinkage percentage inheritance and guarded init wire; geometry not verified");

// Material temperature recommendations are independent of heater setpoints.
for(const [key,typical] of [["temperature_vitrification","45"],["nozzle_temperature_range_low","190"],["nozzle_temperature_range_high","240"]]){
  const materialRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  const baseline=makeRestrictedInitConfig(baseWithoutThreshold);
  assert.equal(baseline[key],undefined);
  for(const token of ["0",typical,"300"]){
    const inherited=resolveOrcaProfileCollection(materialRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    for(const setpoint of ["nozzle_temperature","nozzle_temperature_initial_layer","bed_temperature"])
      assert.deepEqual(wire[setpoint],baseline[setpoint]);
  }
  const override=resolveOrcaProfileCollection(materialRecords([typical],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of [typical,45,[45],["-1"],["301"],["1.5"],["nil"],[],["0",typical],[null],[" 45"],["45\n"],["045"]]){
    assert.throws(()=>resolveOrcaProfileCollection(materialRecords([typical],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
const tempRangeRecords=records.map(p=>p.name==="PLA Base"?{...p,nozzle_temperature_range_low:["190"],nozzle_temperature_range_high:["240"]}:p);
const tempRange=resolveOrcaProfileCollection(tempRangeRecords,selection);
assert.deepEqual(makeRestrictedInitConfig(tempRange).nozzle_temperature_range_low,["190"]);
assert.throws(()=>resolveOrcaProfileCollection(tempRangeRecords.map(p=>p.name==="PLA Selected"?{...p,nozzle_temperature_range_high:["180"]}:p),selection),/Inverted nozzle_temperature_range/);
const forgedRange=structuredClone(tempRange);
forgedRange.filament.settings.nozzle_temperature_range_high=["180"];
assert.throws(()=>makeRestrictedInitConfig(forgedRange),/Inverted nozzle_temperature_range/);
console.log("PASS: material temperature recommendations preserved without changing heater setpoints; invalid and inverted vectors refused");

// Required nozzle hardness is a material requirement, never a machine capability.
{
  const key="required_nozzle_HRC";
  const materialRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  const baseline=makeRestrictedInitConfig(baseWithoutThreshold);
  assert.equal(baseline[key],undefined);
  for(const token of ["0","3","60","500"]){
    const inherited=resolveOrcaProfileCollection(materialRecords([token]),selection);
    assert.deepEqual(inherited.filament.settings[key],[token]);
    assert.ok(!inherited.filament.unsupported.includes(key));
    const wire=makeRestrictedInitConfig(inherited);
    assert.deepEqual(wire[key],[token]);
    const {[key]:requirement,...rest}=wire;
    assert.deepEqual(rest,baseline,"Hardness requirement must not change other init settings");
  }
  const override=resolveOrcaProfileCollection(materialRecords(["3"],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(override)[key],["0"]);
  for(const bad of ["3",3,[3],["-1"],["501"],["3.5"],["nil"],[],["0","3"],[null],[" 3"],["3\n"],["03"]]){
    assert.throws(()=>resolveOrcaProfileCollection(materialRecords(["3"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(override);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
console.log("PASS: material nozzle HRC requirement inheritance, explicit zero and guarded init wire; compatibility not verified");

// Explicit OFF material routing and air filtration, independently guarded at init.
for(const key of ["filament_soluble","filament_is_support","activate_air_filtration"]){
  const materialRecords=(parent,child,hasChild=false)=>records.map(p=>
    p.name==="PLA Base"?{...p,[key]:parent}:
    p.name==="PLA Selected"&&hasChild?{...p,[key]:child}:p);
  const baseline=makeRestrictedInitConfig(baseWithoutThreshold);
  assert.equal(baseline[key],undefined);
  const inherited=resolveOrcaProfileCollection(materialRecords(["0"]),selection);
  assert.deepEqual(inherited.filament.settings[key],["0"]);
  assert.ok(!inherited.filament.unsupported.includes(key));
  const wire=makeRestrictedInitConfig(inherited);
  assert.deepEqual(wire[key],["0"]);
  const {[key]:flag,...rest}=wire;
  assert.deepEqual(rest,baseline);
  // The nearest definition wins even when the parent has an unverified value.
  const childOff=resolveOrcaProfileCollection(materialRecords(["1"],["0"],true),selection);
  assert.deepEqual(makeRestrictedInitConfig(childOff)[key],["0"]);
  for(const bad of ["0",0,false,[0],[false],["1"],["true"],[],["0","0"],[null],["nil"],[" 0"],["0\n"]]){
    assert.throws(()=>resolveOrcaProfileCollection(materialRecords(["0"],bad,true),selection),new RegExp(key));
    const forged=structuredClone(inherited);
    forged.filament.settings[key]=bad;
    assert.throws(()=>makeRestrictedInitConfig(forged),new RegExp(key));
  }
}
console.log("PASS: explicit OFF soluble/support material and air-filtration flags inherited and serialized; enabled and malformed values rejected");
