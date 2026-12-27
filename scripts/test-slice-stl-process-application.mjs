import assert from "node:assert/strict";
import {resolveRestrictedProcessSettings, makeRestrictedInitConfig, sliceMultiStlWithEngine} from "./slice-stl.mjs";

const selected = {
  machine: {settings: {nozzle_diameter:"0.4", printable_height:"250"}},
  filament: {settings: {nozzle_temperature:"220",filament_type:"PLA"}},
  process: {settings: {layer_height:"0.24", wall_loops:"3", bridge_speed:"50"}},
};
assert.deepEqual(resolveRestrictedProcessSettings(null,selected),
  {layer_height:"0.24",wall_loops:"3",bridge_speed:"50"});
assert.deepEqual(resolveRestrictedProcessSettings({wall_loops:4},selected),
  {layer_height:"0.24",wall_loops:"4",bridge_speed:"50"});
assert.deepEqual(resolveRestrictedProcessSettings({layer_height:"0.3"}),
  {layer_height:"0.3"});
assert.equal(resolveRestrictedProcessSettings(),null);
assert.throws(()=>resolveRestrictedProcessSettings(null,{process:{settings:{}}}),/no supported settings/);
assert.throws(()=>resolveRestrictedProcessSettings(null,{process:{settings:{machine_start_gcode:"M104 S290"}}}),/Unsupported/);
assert.throws(()=>resolveRestrictedProcessSettings({bridge_speed:"50%"},selected),/Invalid numeric/);
// A malformed child override cannot hide an invalid selected native preset.
assert.throws(()=>resolveRestrictedProcessSettings({bridge_speed:25},
  {process:{settings:{bridge_speed:"50%"}}}),/Invalid numeric/);

const actualGcode = new TextEncoder().encode("G1 X10 Y10 E1 F1200\n".repeat(20));
function mockedEngine() {
  const calls=[];
  const engine={async createSession(){
    calls.push({name:"createSession"});
    return {
      async init(bytes){calls.push({name:"init", value:JSON.parse(new TextDecoder().decode(bytes))});},
      async applyProfile(format,bytes){calls.push({name:"applyProfile",format,
        value:JSON.parse(new TextDecoder().decode(bytes))});},
      async setObjects(blob,manifest){calls.push({name:"setObjects",blobLength:blob.length,manifest});},
      async slice(){calls.push({name:"slice"});return {schemaVersion:"0.7.0",plateResults:[{
        plateId:"plate-0",assets:[{kind:"gcode",id:"fixture"}],statistics:{}}]};},
      async getAsset(id){assert.equal(id,"fixture");calls.push({name:"getAsset"});return actualGcode;},
      async dispose(){calls.push({name:"dispose"});}
    };
  }};
  return {engine,calls};
}
const items=[{bytes:new Uint8Array(134)}];
{
  const {engine,calls}=mockedEngine();
  const result=await sliceMultiStlWithEngine(engine,items,null,null,selected);
  assert.equal(result.gcode.byteLength,actualGcode.byteLength);
  assert.deepEqual(result.previewOptions,{});
  assert.deepEqual(calls.map(call=>call.name),
    ["createSession","init","applyProfile","setObjects","slice","getAsset","dispose"]);
  assert.equal(calls[1].value.nozzle_temperature,"220");
  assert.equal(calls[2].format,"orca.native-json");
  assert.deepEqual(calls[2].value,selected.process.settings,
    "selected inherited process settings must be applied without duplicate manual argument");
}
{
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{wall_loops:"4"},selected);
  assert.deepEqual(calls.filter(c=>c.name==="applyProfile").map(c=>c.value),
    [{layer_height:"0.24",wall_loops:"4",bridge_speed:"50"}]);
}
{
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,null);
  assert.equal(calls.some(c=>c.name==="applyProfile"),false,
    "generic PLA fallback still works with no user-selected profile");
}
{
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,{
    ...selected,process:{settings:{layer_height:"0.6"}}
  }),/outside the safe test range/);
  assert.equal(calls.length,0,"invalid selected profiles must be rejected before native session creation");
}

// Session.init must be just as fail-closed as session.applyProfile. A caller
// bypassing the upstream resolver must not inject native G-code or unknown
// machine/filament options that the localhost diagnostic cannot audit.
{
  const init=makeRestrictedInitConfig(selected);
  assert.equal(init.nozzle_diameter,"0.4");
  assert.equal(init.printable_height,"250");
  assert.equal(init.nozzle_temperature,"220");
  assert.equal(init.filament_type,"PLA");
  assert.equal(init.layer_height,0.2,"generic process defaults remain diagnostic-only");
  const legacy=makeRestrictedInitConfig({...selected,filament:{settings:{
    nozzle_temperature:"220",bed_temperature:"55"
  }}});
  assert.equal(legacy.bed_temperature,"55",
    "legacy bounded scalar bed temperature is allowed without inferring a plate");
  assert.equal(legacy.curr_bed_type,undefined);
}
{
  const withBed={...selected,filament:{settings:{
    nozzle_temperature:"220",nozzle_temperature_initial_layer:["235"],
    filament_flow_ratio:["0.98"],filament_diameter:["1.75"],filament_max_volumetric_speed:["21"],
    curr_bed_type:"High Temp Plate",bed_temperature:"65",
    hot_plate_temp:["65"],hot_plate_temp_initial_layer:["75"],
  }}};
  const init=makeRestrictedInitConfig(withBed);
  assert.deepEqual(init.filament_max_volumetric_speed,["21"]);
  assert.deepEqual(init.filament_diameter,["1.75"]);
  assert.deepEqual(init.nozzle_temperature_initial_layer,["235"]);
  assert.equal(init.curr_bed_type,"High Temp Plate");
  assert.deepEqual(init.hot_plate_temp_initial_layer,["75"]);
}
const invalidCollections=[
  {...selected,machine:{settings:{...selected.machine.settings,
    machine_start_gcode:"M104 S290"}}},
  {...selected,filament:{settings:{...selected.filament.settings,
    filament_start_gcode:"M109 S290"}}},
  {...selected,machine:{settings:{nozzle_diameter:["0.4","0.6"],printable_height:"250"}}},
  {...selected,filament:{settings:{nozzle_temperature:["210","240"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_diameter:["1.75","2.85"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_diameter:["0.99"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_diameter:["3.01"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_diameter:["oops"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_type:"PETG"}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",filament_type:["PLA"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",hot_plate_temp:["65"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",
    curr_bed_type:"High Temp Plate",bed_temperature:"65",hot_plate_temp:["55"]}}},
  {...selected,filament:{settings:{nozzle_temperature:"220",
    curr_bed_type:"Textured PEI Plate",bed_temperature:"55",
    hot_plate_temp:["55"]}}},
  {...selected,filament:{settings:JSON.parse(
    '{"nozzle_temperature":"220","__proto__":{"machine_start_gcode":"M104 S290"}}')}},
  {...selected,machine:{settings:{nozzle_diameter:"0.4"}}},
];
for(const bad of invalidCollections){
  assert.throws(()=>makeRestrictedInitConfig(bad),
    /Unsupported|Expected|Invalid|requires|outside|disagree|vector|Only PLA/,
    "Unvetted restricted session.init settings must not pass validation");
  const {engine,calls}=mockedEngine();
  await assert.rejects(
    ()=>sliceMultiStlWithEngine(engine,items,null,null,bad),
    /Unsupported|Expected|Invalid|requires|outside|disagree|vector|Only PLA/);
  assert.equal(calls.length,0,
    "Invalid machine/filament configuration must be refused before createSession");
}
console.log("PASS: only bounded single-tool machine/filament settings reach native session.init");

console.log("PASS: selected restricted Orca process auto-applied once, bounded override precedence and early failure");

// Fake transport verifies independent keys reach the native-json call.
// Not evidence that support geometry is generated by the engine.
{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,support_line_width:'0.42',
    support_speed:'30',support_interface_speed:'25',
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(x=>x.name==='applyProfile');
  assert.equal(applied.format,'orca.native-json');
  for(const key of ['support_line_width','support_speed','support_interface_speed'])
    assert.equal(applied.value[key],preset.process.settings[key]);
}
console.log('PASS: support width/body/interface settings reach mocked native-json applyProfile');
// Verify that the separate internal-bridge ratio survives the final
// restricted process parser and reaches the native-json API transport.
{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,bridge_flow:'0.95',internal_bridge_flow:'1'
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==='applyProfile');
  assert.equal(applied.format,'orca.native-json');
  assert.equal(applied.value.bridge_flow,'0.95');
  assert.equal(applied.value.internal_bridge_flow,'1');
  assert.notEqual(applied.value.bridge_flow,applied.value.internal_bridge_flow);
}
console.log('PASS: independent internal bridge ratio reaches mocked native-json profile transport');

// Ensure the vertical-shell enum reaches the restricted engine API unchanged.
// A mocked transport proves forwarding, not slicer geometry equivalence.
{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,ensure_vertical_shell_thickness:'ensure_all',
    top_shell_layers:'5',bottom_shell_layers:'4'
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==='applyProfile');
  assert.equal(applied.format,'orca.native-json');
  assert.equal(applied.value.ensure_vertical_shell_thickness,'ensure_all');
  assert.equal(applied.value.top_shell_layers,'5');
  assert.equal(applied.value.bottom_shell_layers,'4');
}
console.log('PASS: exact v2.5.0 vertical shell enum reaches mocked native-json transport');

// Source-pinned v2.5.0 PrintConfig registers "enable_support" as its native
// boolean; "support_enable" in the OrcaWasm smoke is an unknown/ignored key.
// Check BOTH init and native-json transport against the real native key.
// The generic fallback must never enable supports.
{
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{enable_support:'1',support_speed:'30'});
  const init=calls.find(c=>c.name==='init').value;
  const applied=calls.find(c=>c.name==='applyProfile').value;
  assert.equal(init.enable_support,'1');
  assert.equal(init.support_type,'normal(auto)');
  assert.equal(init.support_threshold_angle,70);
  assert.equal(applied.support_speed,'30');
  assert.equal(applied.enable_support,'1');
  assert.equal(applied.support_type,'normal(auto)');
  assert.equal(applied.support_threshold_angle,70);
  assert.equal(Object.hasOwn(applied,'support_enable'),false);
  assert.equal(Object.hasOwn(init,'support_enable'),false);
}
{
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{enable_support:'0'});
  assert.equal(calls.find(c=>c.name==='init').value.enable_support,'0');
  assert.equal(calls.find(c=>c.name==='init').value.support_type,'normal(auto)');
  assert.equal(calls.find(c=>c.name==='init').value.support_threshold_angle,70);
  assert.deepEqual(calls.find(c=>c.name==='applyProfile').value,
    {enable_support:'0',support_type:'normal(auto)',support_threshold_angle:70},
    'A single support toggle also sets the pinned native support profile explicitly');
}
for (const bad of [true,1,2,'true','2',null,['1']]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,
    {enable_support:bad}),/native enum/);
  assert.equal(calls.length,0,'Unverified support toggles must fail before createSession');
}
{
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null);
  assert.equal(Object.hasOwn(calls.find(c=>c.name==='init').value,'enable_support'),false);
  assert.equal(Object.hasOwn(calls.find(c=>c.name==='init').value,'support_enable'),false);
  assert.equal(Object.hasOwn(calls.find(c=>c.name==='init').value,'support_type'),false);
  assert.equal(Object.hasOwn(calls.find(c=>c.name==='init').value,'support_threshold_angle'),false);
}
console.log('PASS: explicit support toggle reaches both native init and native-json profile, while generic fallback stays disabled');

{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,infill_wall_overlap:"30%",inner_wall_line_width:"0.45"
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value.infill_wall_overlap,"30%");
  assert.equal(applied.value.inner_wall_line_width,"0.45");
}
for(const bad of [30,"30",["30%"],"101%"]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{infill_wall_overlap:bad}),
    /Invalid|safe test range/);
  assert.equal(calls.length,0);
}
console.log("PASS: overlap percent reaches mock native-json unchanged, invalid inputs refuse session");

{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,minimum_sparse_infill_area:"10",sparse_infill_density:"15"
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value.minimum_sparse_infill_area,"10");
  assert.equal(applied.value.sparse_infill_density,"15");
}
for(const bad of [-1,"10%",["10"],10001]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{minimum_sparse_infill_area:bad}),
    /Invalid|safe test range/);
  assert.equal(calls.length,0);
}

{
  const preset={...selected,process:{settings:{
    ...selected.process.settings,infill_anchor:"400%",infill_anchor_max:"20",sparse_infill_line_width:"0.45"
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value.infill_anchor,"400%");
  assert.equal(applied.value.infill_anchor_max,"20");
  assert.equal(applied.value.sparse_infill_line_width,"0.45");
}
for(const key of ["infill_anchor","infill_anchor_max"]){
  for(const bad of [-1,"1001%",["20"],null]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|safe test range/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: both anchor lengths reach native-json unchanged; bad overrides refuse session");

for(const value of ["0","1"]){
  const preset={...selected,process:{settings:{
    ...selected.process.settings,infill_combination:value
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  assert.equal(calls.find(c=>c.name==="applyProfile").format,"orca.native-json");
  assert.equal(calls.find(c=>c.name==="applyProfile").value.infill_combination,value);
}
for(const bad of [0,true,"2","true",["1"],null]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{infill_combination:bad}),/Unsupported native enum/);
  assert.equal(calls.length,0);
}
console.log("PASS: both serialized infill combination states reach native-json; invalid values refuse session");

const combinationCapKey="infill_combination_max_layer_height";
for(const value of ["0","50%","0.2","100%"]){
  const preset={...selected,process:{settings:{
    ...selected.process.settings,infill_combination:"1",[combinationCapKey]:value
  }}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value[combinationCapKey],value);
  assert.equal(applied.value.infill_combination,"1");
}
for(const bad of [-1,"101%",["50%"],null,true]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[combinationCapKey]:bad}),/Invalid|safe test range/);
  assert.equal(calls.length,0);
}
console.log("PASS: native sparse combination cap transport preserves both units and sentinel");

const bottomFlowKey="bottom_solid_infill_flow_ratio";
for(const value of ["1","0.75"]){
  const preset={...selected,process:{settings:{...selected.process.settings,[bottomFlowKey]:value}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value[bottomFlowKey],value);
  assert.equal(applied.value.top_solid_infill_flow_ratio,undefined);
}
for(const bad of [0,"75%",["1"],null,true]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[bottomFlowKey]:bad}),/Invalid|safe test range/);
  assert.equal(calls.length,0);
}
console.log("PASS: bounded bottom surface flow reaches native-json, independent of top flow");

const topFlowKey="top_solid_infill_flow_ratio";
for(const value of ["0.75",["0.75"]]){
  const preset={...selected,process:{settings:{...selected.process.settings,[topFlowKey]:value,[bottomFlowKey]:"1"}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.deepEqual(applied.value[topFlowKey],["0.75"]);
  assert.equal(applied.value[bottomFlowKey],"1");
}
for(const bad of [0,"75%",["1","0.75"],null,["nil"],[null],true]){
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[topFlowKey]:bad}),/Invalid|safe test range/);
  assert.equal(calls.length,0);
}
console.log("PASS: one-slot native top flow transport preserves separate bottom scalar");

// Thin-wall forwarding is not proof of thin-wall geometry generation.
{
  const preset={...selected,process:{settings:{...selected.process.settings,
    wall_generator:"classic",detect_thin_wall:"1"}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{detect_thin_wall:"0"},preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value.wall_generator,"classic");
  assert.equal(applied.value.detect_thin_wall,"0");
  const enabled=mockedEngine();
  await sliceMultiStlWithEngine(enabled.engine,items,null,null,preset);
  assert.equal(enabled.calls.find(c=>c.name==="applyProfile").value.detect_thin_wall,"1");
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{detect_thin_wall:true},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: classic thin-wall selection reaches mocked native-json with explicit override precedence");

{
  const preset={...selected,process:{settings:{...selected.process.settings,
    wall_generator:"classic",wall_sequence:"inner wall/outer wall"}}};
  for(const order of ["outer wall/inner wall","inner-outer-inner wall",null]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,order===null?null:{wall_sequence:order},preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.wall_generator,"classic");
    assert.equal(applied.value.wall_sequence,order??"inner wall/outer wall");
  }
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,
    {wall_sequence:"Inner/Outer"},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: wall sequence reaches mocked native-json with override precedence");

{
  const preset={...selected,process:{settings:{...selected.process.settings,
    only_one_wall_top:"1",only_one_wall_first_layer:"0"}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{only_one_wall_first_layer:"1"},preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value.only_one_wall_top,"1");
  assert.equal(applied.value.only_one_wall_first_layer,"1");
  const baseline=mockedEngine();
  await sliceMultiStlWithEngine(baseline.engine,items,null,null,preset);
  assert.equal(baseline.calls.find(c=>c.name==="applyProfile").value.only_one_wall_first_layer,"0");
  for(const key of ["only_one_wall_top","only_one_wall_first_layer"]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[key]:true},preset),/native enum/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: single-wall surface toggle native transfer and independent override");

{
  const preset={...selected,process:{settings:{...selected.process.settings,seam_position:"aligned"}}};
  for(const seam of [null,"nearest","aligned_back","back","random"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,seam===null?null:{seam_position:seam},preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.seam_position,seam??"aligned");
  }
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,
    {seam_position:"Aligned"},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: seam-position native transfer and explicit override");

{
  const preset={...selected,process:{settings:{...selected.process.settings,seam_slope_type:"none"}}};
  const inherited=mockedEngine();
  await sliceMultiStlWithEngine(inherited.engine,items,null,null,preset);
  assert.equal(inherited.calls.find(c=>c.name==="applyProfile").value.seam_slope_type,"none");
  const direct=mockedEngine();
  await sliceMultiStlWithEngine(direct.engine,items,null,{seam_slope_type:"none"},selected);
  assert.equal(direct.calls.find(c=>c.name==="applyProfile").value.seam_slope_type,"none");
  const omitted=mockedEngine();
  await sliceMultiStlWithEngine(omitted.engine,items,null,null,selected);
  assert.equal(Object.hasOwn(omitted.calls.find(c=>c.name==="applyProfile").value,"seam_slope_type"),false);
  for(const bad of ["external","all",["none"],null]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{seam_slope_type:bad},preset),/native enum/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: explicit scarf OFF reaches mocked native-json; omitted and enabled arms remain distinct");

{
  const vectors={retraction_length:["0.8"],retraction_speed:["40"],deretraction_speed:["0"],retraction_minimum_travel:["0"],z_hop:["0.4"],travel_slope:["3"]};
  const preset={...selected,machine:{settings:{...selected.machine.settings,...vectors}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(vectors)){
    assert.deepEqual(init[key],value);
    assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
    for(const bad of ["1",[],["1","2"],["1%"],[null],["-1"],["101"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...preset,machine:{settings:{...preset.machine.settings,[key]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
  assert.throws(()=>makeRestrictedInitConfig({...preset,machine:{settings:{
    ...preset.machine.settings,retraction_speed:["0"]}}}),/outside diagnostic bounds/);
  assert.throws(()=>makeRestrictedInitConfig({...preset,machine:{settings:{
    ...preset.machine.settings,z_hop:["5.01"]}}}),/outside diagnostic bounds/);
  for(const value of ["0","5"])
    assert.deepEqual(makeRestrictedInitConfig({...preset,machine:{settings:{
      ...preset.machine.settings,z_hop:[value]}}}).z_hop,[value]);
}
console.log("PASS: machine retraction vectors reach native init; malformed inputs refused before session");

{
  for(const mode of ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift"]){
    const preset={...selected,machine:{settings:{...selected.machine.settings,z_hop_types:[mode],travel_slope:["3"]}}};
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset);
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init.z_hop_types,[mode]);
    assert.deepEqual(init.travel_slope,["3"]);
  }
  assert.equal(makeRestrictedInitConfig(selected).z_hop_types,undefined);
  for(const bad of ["Auto Lift",[],["Auto Lift","Normal Lift"],["Auto"],["auto lift"],[null],[1],[true],{}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
      {...selected,machine:{settings:{...selected.machine.settings,z_hop_types:bad}}}),/Invalid single-tool native Z-hop type vector/);
    assert.equal(invalid.calls.length,0);
  }
  for(const bad of [["0"],["90.01"]])
    assert.throws(()=>makeRestrictedInitConfig({...selected,machine:{settings:{...selected.machine.settings,travel_slope:bad}}}),/outside diagnostic bounds/);
  for(const value of ["1","90"])
    assert.deepEqual(makeRestrictedInitConfig({...selected,machine:{settings:{...selected.machine.settings,travel_slope:[value]}}}).travel_slope,[value]);
}
console.log("PASS: native Z-hop enum vector and traveling angle reach init; invalid input refused");

{
  const gates={retract_lift_above:["5"],retract_lift_below:["0"]};
  const preset={...selected,machine:{settings:{...selected.machine.settings,...gates}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(gates)){
    assert.deepEqual(init[key],value);
    assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
    for(const bad of ["1",[],["1","2"],["1%"],[null],["-1"],["1000.01"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...preset,machine:{settings:{...preset.machine.settings,[key]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: Z-hop height gates reach native init; invalid inputs refused");

{
  const preset={...selected,process:{settings:{...selected.process.settings,enable_arc_fitting:"disabled"}}};
  for(const mode of [null,"enabled","sparse_infill","disabled"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,mode===null?null:{enable_arc_fitting:mode},preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.enable_arc_fitting,mode??"disabled");
  }
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{enable_arc_fitting:"1"},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: canonical arc-fitting mode reaches native process application");

{
  const fields={wipe:["1"],wipe_distance:["2"],retract_before_wipe:["70%"],retract_after_wipe:["80%"]};
  const preset={...selected,machine:{settings:{...selected.machine.settings,...fields}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(fields)){
    assert.deepEqual(init[key],value);
    assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
    const zero=key==="retract_before_wipe"||key==="retract_after_wipe"?"0%":"0";
    assert.deepEqual(makeRestrictedInitConfig({...preset,machine:{settings:{...preset.machine.settings,[key]:[zero]}}})[key],[zero]);
  }
  for(const [key,bads] of Object.entries({
    wipe:["1",[],["0","1"],[true],[1],["true"],[null]],
    wipe_distance:["2",[],["1","2"],["21"],["-1"],["2%"],[null]],
    retract_before_wipe:["70%",[],["0%","70%"],["70"],["101%"],["-1%"],[70],[null]],
    retract_after_wipe:["20%",[],["0%","20%"],["20"],["101%"],["-1%"],[20],[null]],
  })){
    for(const bad of bads){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...preset,machine:{settings:{...preset.machine.settings,[key]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds|Invalid single-tool native/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: exact native wipe vectors reach init; malformed input refused before session");

{
  const preset={...selected,process:{settings:{...selected.process.settings,wipe_speed:"80%",role_based_wipe_speed:"1"}}};
  for(const overrides of [null,{wipe_speed:35.5,role_based_wipe_speed:"0"},{wipe_speed:"0%"}]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,overrides,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.wipe_speed,overrides?String(overrides.wipe_speed):"80%");
    assert.equal(applied.value.role_based_wipe_speed,overrides?.role_based_wipe_speed??"1");
  }
  for(const bad of [{wipe_speed:["80%"]},{wipe_speed:"201%"},{role_based_wipe_speed:true}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,bad,preset),/Invalid|safe test range|native enum/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: native scalar wipe speed and role switch reach process application");

{
  const machine={...selected.machine.settings,retraction_length:["0.8"],retraction_speed:["40"],deretraction_speed:["40"]};
  const values={filament_retraction_length:["1.6"],filament_retraction_speed:["25"],filament_deretraction_speed:["0"]};
  for(const [key,value] of Object.entries(values)){
    assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
    for(const vector of [value,["nil"]]){
      const preset={...selected,machine:{settings:machine},filament:{settings:{...selected.filament.settings,[key]:vector}}};
      const {engine,calls}=mockedEngine();
      await sliceMultiStlWithEngine(engine,items,null,null,preset);
      const init=calls.find(c=>c.name==="init").value;
      assert.deepEqual(init[key],vector);
      for(const k of ["retraction_length","retraction_speed","deretraction_speed"])
        assert.deepEqual(init[k],machine[k]);
    }
    for(const bad of ["nil","1",[],["nil","1"],[null],[true],["-1"],["1%"],["101"],["NIL"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...selected,filament:{settings:{...selected.filament.settings,[key]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
  for(const [key,bad] of [["filament_retraction_speed",["0"]],["filament_retraction_length",["10.01"]]])
    assert.throws(()=>makeRestrictedInitConfig({...selected,filament:{settings:{...selected.filament.settings,[key]:bad}}}),
      /outside diagnostic bounds/);
}
console.log("PASS: nullable filament vectors reach native init without replacing machine keys; invalid input refused");

{
  const key="filament_z_hop";
  const preset={...selected,machine:{settings:{...selected.machine.settings,z_hop:["0.4"]}}};
  assert.equal(makeRestrictedInitConfig(preset)[key],undefined);
  for(const token of ["0","0.8","5","nil"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,{...preset,
      filament:{settings:{...preset.filament.settings,[key]:[token]}}});
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init[key],[token]);
    assert.deepEqual(init.z_hop,["0.4"]);
  }
  for(const bad of ["0.4","nil",[],["0","1"],[[0.4]],[null],[true],["-0.1"],["5.01"],["0.4%"],["NIL"]]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
      {...preset,filament:{settings:{...preset.filament.settings,[key]:bad}}}),
      /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: nullable filament Z-hop height reaches init independently of machine height");
{
  const key="filament_retraction_minimum_travel";
  const preset={...selected,machine:{settings:{...selected.machine.settings,retraction_minimum_travel:["2"]}}};
  assert.equal(makeRestrictedInitConfig(preset)[key],undefined);
  for(const token of ["0","2.5","100","nil"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,{...preset,
      filament:{settings:{...preset.filament.settings,[key]:[token]}}});
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init[key],[token]);
    assert.deepEqual(init.retraction_minimum_travel,["2"]);
  }
  for(const bad of ["0","nil",[],["0","100"],[["0"]],[null],[true],["-0.1"],["100.01"],["2%"],["NIL"]]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
      {...preset,filament:{settings:{...preset.filament.settings,[key]:bad}}}),
      /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: nullable filament minimum travel reaches native init independently of machine threshold");

{
  const key="filament_z_hop_types";
  const preset={...selected,machine:{settings:{...selected.machine.settings,z_hop_types:["Normal Lift"]}}};
  assert.equal(makeRestrictedInitConfig(preset)[key],undefined);
  for(const token of ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift","nil"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,{...preset,
      filament:{settings:{...preset.filament.settings,[key]:[token]}}});
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init[key],[token]);
    assert.deepEqual(init.z_hop_types,["Normal Lift"]);
  }
  for(const bad of ["Slope Lift","nil",[],["Normal Lift","Slope Lift"],[["Slope Lift"]],[null],[true],[0],["NIL"],["slope lift"],["Slope Lift "],[""]]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
      {...preset,filament:{settings:{...preset.filament.settings,[key]:bad}}}),
      /Invalid single-tool nullable filament Z-hop type/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: exact nullable filament Z-hop mode reaches init separately from machine mode");

{
  const preset={...selected,machine:{settings:{...selected.machine.settings,wipe:["1"],wipe_distance:["2"]}}};
  for(const [key,values,bad] of [
    ["filament_wipe",["1","0","nil"],[["true"],[true],[0],["2"],["NIL"]]],
    ["filament_retract_when_changing_layer",["1","0","nil"],[["true"],[true],[0],["2"],["NIL"]]],
    ["filament_wipe_distance",["0.5","0","20","nil"],[["-1"],["20.01"],["1%"],[true]]],
  ]){
    assert.equal(makeRestrictedInitConfig(preset)[key],undefined);
    for(const token of values){
      const {engine,calls}=mockedEngine();
      await sliceMultiStlWithEngine(engine,items,null,null,{...preset,
        filament:{settings:{...preset.filament.settings,[key]:[token]}}});
      const init=calls.find(c=>c.name==="init").value;
      assert.deepEqual(init[key],[token]);
      assert.deepEqual(init.wipe,["1"]);
      assert.deepEqual(init.wipe_distance,["2"]);
    }
    for(const v of [...bad,"nil",[],["nil","1"],[["1"]],[null]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...preset,filament:{settings:{...preset.filament.settings,[key]:v}}}),
        /Expected single-tool|Invalid|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: nullable filament wipe toggle and distance reach init without replacing machine values");

{
  const preset={...selected,machine:{settings:{...selected.machine.settings,
    retract_before_wipe:["70%"],retract_after_wipe:["30%"]}}};
  for(const key of ["filament_retract_before_wipe","filament_retract_after_wipe"]){
    assert.equal(makeRestrictedInitConfig(preset)[key],undefined);
    for(const [token,expected] of [["nil","nil"],["0%","0%"],["100%","100%"],["12.50%","12.5%"]]){
      const {engine,calls}=mockedEngine();
      await sliceMultiStlWithEngine(engine,items,null,null,{...preset,
        filament:{settings:{...preset.filament.settings,[key]:[token]}}});
      const init=calls.find(c=>c.name==="init").value;
      assert.deepEqual(init[key],[expected]);
      assert.deepEqual(init.retract_before_wipe,["70%"]);
      assert.deepEqual(init.retract_after_wipe,["30%"]);
    }
    for(const bad of ["nil",[],["nil","1%"],[["1%"]],[null],[1],["1"],["-1%"],["100.01%"],["NaN%"],["1e1%"],[" 1%"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...preset,filament:{settings:{...preset.filament.settings,[key]:bad}}}),
        /Invalid single-tool nullable filament wipe percent/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: independent nullable filament wipe percent init validation");

{
  const key="retract_when_changing_layer", fk="filament_retract_when_changing_layer";
  for(const token of ["0","1"]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,machine:{settings:{...selected.machine.settings,[key]:[token]}},
      filament:{settings:{...selected.filament.settings,[fk]:["nil"]}}};
    await sliceMultiStlWithEngine(engine,items,null,null,preset);
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init[key],[token]);
    assert.deepEqual(init[fk],["nil"]);
  }
  for(const bad of ["1",[],["0","1"],[true],[1],["true"],["nil"],[null]]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
      {...selected,machine:{settings:{...selected.machine.settings,[key]:bad}}}),/Invalid single-tool native/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: independent machine layer-change toggle reaches init; malformed values rejected");

{
  const key="retract_restart_extra", fk="filament_retract_restart_extra";
  for(const token of ["0","0.25","2","nil"]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,machine:{settings:{...selected.machine.settings,[key]:["0.2"]}},
      filament:{settings:{...selected.filament.settings,[fk]:[token]}}};
    await sliceMultiStlWithEngine(engine,items,null,null,preset);
    const init=calls.find(c=>c.name==="init").value;
    assert.deepEqual(init[key],["0.2"]);
    assert.deepEqual(init[fk],[token]);
  }
  for(const [family,k] of [["machine",key],["filament",fk]]){
    for(const bad of ["0.2",[],["0","1"],[["1"]],[null],[true],["-0.1"],["2.01"],["1%"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...selected,[family]:{settings:{...selected[family].settings,[k]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: machine and nullable filament restart compensation reach native init independently");

{
  const keys=["filament_retract_lift_above","filament_retract_lift_below"];
  const machine={...selected.machine.settings,retract_lift_above:["5"],retract_lift_below:["10"]};
  for(const [i,key] of keys.entries()){
    assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
    for(const token of ["0","2.5","1000","nil"]){
      const {engine,calls}=mockedEngine();
      const preset={...selected,machine:{settings:machine},filament:{settings:{...selected.filament.settings,[key]:[token],[keys[1-i]]:["nil"]}}};
      await sliceMultiStlWithEngine(engine,items,null,null,preset);
      const init=calls.find(c=>c.name==="init").value;
      assert.deepEqual(init[key],[token]);
      assert.deepEqual(init[keys[1-i]],["nil"]);
      assert.deepEqual(init.retract_lift_above,["5"]);
      assert.deepEqual(init.retract_lift_below,["10"]);
    }
    for(const bad of ["0","nil",[],["0","1"],[["1"]],[null],[true],["-1"],["1000.01"],["1%"]]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,
        {...selected,filament:{settings:{...selected.filament.settings,[key]:bad}}}),
        /Expected single-tool|Invalid restricted|outside diagnostic bounds/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: independent nullable filament lift gates reach native init");

{
  const key="reduce_infill_retraction";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"1"}}};
  for(const override of [null,{[key]:"0"}]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],override?.[key]??"1");
  }
  for(const bad of [true,1,["1"],"2",null]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[key]:bad},preset),/native enum/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: reduce-infill-retraction native-json forwarding (mocked session only)");

{
  const keys=["detect_narrow_internal_solid_infill","thick_bridges","thick_internal_bridges"];
  const preset={...selected,process:{settings:{...selected.process.settings,...Object.fromEntries(keys.map(k=>[k,"1"]))}}};
  for(const key of keys){
    assert.equal(resolveRestrictedProcessSettings(null,selected)[key],undefined);
    for(const override of [null,{[key]:"0"}]){
      const {engine,calls}=mockedEngine();
      await sliceMultiStlWithEngine(engine,items,null,override,preset);
      const applied=calls.find(c=>c.name==="applyProfile");
      assert.equal(applied.format,"orca.native-json");
      assert.equal(applied.value[key],override?.[key]??"1");
      for(const sibling of keys.filter(k=>k!==key))assert.equal(applied.value[sibling],"1");
    }
    for(const bad of [true,1,["1"],"2",null]){
      const invalid=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[key]:bad},preset),/native enum/);
      assert.equal(invalid.calls.length,0);
    }
  }
}
console.log("PASS: independent narrow solid infill and thick bridge native-json forwarding (mocked session only)");

 {
   const preset={...selected,process:{settings:{...selected.process.settings,bridge_angle:"45",bridge_density:"100%"}}};
   for(const override of [null,{bridge_angle:"0"},{bridge_density:"125%"}]){
     const {engine,calls}=mockedEngine();
     await sliceMultiStlWithEngine(engine,items,null,override,preset);
     const applied=calls.find(c=>c.name==="applyProfile");
     assert.equal(applied.format,"orca.native-json");
     assert.equal(applied.value.bridge_angle,override?.bridge_angle??"45");
     assert.equal(applied.value.bridge_density,override?.bridge_density??"100%");
   }
   for(const override of [{bridge_angle:"181"},{bridge_density:"126%"},{bridge_density:100}]){
     const invalid=mockedEngine();
     await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,override,preset),/Invalid|outside the safe test range/);
     assert.equal(invalid.calls.length,0);
   }
 }
 console.log("PASS: external bridge angle and density native-json forwarding (mocked session only)");

{
  const values={default_acceleration:["500"],travel_acceleration:["700"],initial_layer_acceleration:["500"],
    outer_wall_acceleration:["500"],inner_wall_acceleration:["500"],top_surface_acceleration:["500"],
    bridge_acceleration:["50%"],sparse_infill_acceleration:["100%"],internal_solid_infill_acceleration:["100%"]};
  const preset={...selected,process:{settings:{...selected.process.settings,...values}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{bridge_acceleration:"75%",travel_acceleration:"0"},preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  for(const [key,value] of Object.entries(values))
    assert.deepEqual(applied.value[key],key==="bridge_acceleration"?["75%"]:key==="travel_acceleration"?["0"]:value);
  for(const override of [{default_acceleration:"100%"},{bridge_acceleration:["50%","100%"]},
    {travel_acceleration:"20001"},{internal_solid_infill_acceleration:"nil"}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,override,preset),/Invalid|outside the safe test range/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: native-json acceleration slots (mocked session only)");

{
  const values=Object.fromEntries(["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk","initial_layer_travel_jerk"].map(k=>[k,[k==="initial_layer_travel_jerk"?"100%":"8"]]));
  const preset={...selected,process:{settings:{...selected.process.settings,...values}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{outer_wall_jerk:"6.5",initial_layer_travel_jerk:"50%"},preset);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  for(const [key,value] of Object.entries(values))
    assert.deepEqual(applied.value[key],key==="outer_wall_jerk"?["6.5"]:key==="initial_layer_travel_jerk"?["50%"]:value);
  for(const override of [{default_jerk:"100%"},{outer_wall_jerk:["8","9"]},{travel_jerk:"101"},{initial_layer_travel_jerk:"nil"}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,override,preset),/Invalid|outside the safe test range/);
    assert.equal(invalid.calls.length,0);
  }
}
console.log("PASS: native-json jerk slots (mocked session only)");

for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting","machine_max_acceleration_x","machine_max_acceleration_y","machine_max_acceleration_z","machine_max_acceleration_e","machine_max_speed_x","machine_max_speed_y","machine_max_speed_z","machine_max_speed_e"]){
  const preset=wire=>({...selected,machine:{settings:{...selected.machine.settings,[key]:wire}}});
  for(const wire of [["137,263","137,263"],["263","137","263","137"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset(wire));
    assert.deepEqual(calls.find(c=>c.name==="init").value[key],wire);
    assert.equal(calls.find(c=>c.name==="applyProfile").value[key],undefined);
  }
  for(const wire of [null,"137,263",["137"],["137,263","263,137"],["137","263","137","389"],["0,1","0,1"],["1e3,2","1e3,2"],["20001,2","20001,2"]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(wire)),/Invalid witnessed machine acceleration limit vector/);
    assert.equal(calls.length,0);
  }
  if(key.startsWith("machine_max_speed_")){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(["2001,1","2001,1"])),/Invalid witnessed machine acceleration limit vector/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted native init preserves witnessed machine cap tokens and rejects bypasses");
}

{
  const print=["389,389","389,389"],travel=["137,263","137,263"];
  const preset={...selected,machine:{settings:{...selected.machine.settings,machine_max_acceleration_extruding:print,machine_max_acceleration_travel:travel}}};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset);
  const init=calls.find(c=>c.name==="init").value;
  assert.deepEqual(init.machine_max_acceleration_extruding,print);
  assert.deepEqual(init.machine_max_acceleration_travel,travel);
}

// A standalone machine-envelope gate is not a permitted native init key.
for(const token of ["0","1"]){
  const preset={...selected,machine:{settings:{...selected.machine.settings,emit_machine_limits_to_gcode:token}}};
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset),/Unsupported restricted machine init key/);
  assert.equal(calls.length,0);
}

// Exercise the actual restricted init path, including failure before session allocation.
for(const axis of ["x","y","z","e"]){
  const key="machine_max_jerk_"+axis;
  const preset=wire=>({...selected,machine:{settings:{...selected.machine.settings,[key]:wire}}});
  for(const wire of [["7.25,8.50","7.25,8.50"],["0.4","100","0.4","100"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset(wire));
    assert.deepEqual(calls.find(c=>c.name==="init").value[key],wire);
    assert.equal(calls.find(c=>c.name==="applyProfile").value[key],undefined);
  }
  for(const wire of [null,"7.25,8.50",["7.25"],["7,8","8,7"],["7","8","7","9"],["0,1","0,1"],["100.01,1","100.01,1"],["1e1,2","1e1,2"]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(wire)),/Invalid witnessed machine acceleration limit vector/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: restricted init forwards four machine jerk caps and rejects bypasses");

// Junction deviation must traverse the actual init path, including zero.
{
  const key="machine_max_junction_deviation";
  const preset=wire=>({...selected,machine:{settings:{...selected.machine.settings,[key]:wire}}});
  for(const wire of [["0.037,0.083","0.037,0.083"],["0.037","0.083","0.037","0.083"],["0,0.083","0,0.083"],["0.3","0","0.3","0"],["0.0370,0.000","0.0370,0.000"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset(wire));
    assert.deepEqual(calls.find(c=>c.name==="init").value[key],wire);
    assert.equal(calls.find(c=>c.name==="applyProfile").value[key],undefined);
  }
  for(const wire of [null,[],["0.037"],["0.037","0.083"],["0.037,0.083","0.083,0.037"],["0.037","0.083","0.037","0.084"],["-0.001,0.083","-0.001,0.083"],["0.301,0.083","0.301,0.083"],["0.0001,0.083","0.0001,0.083"],["0.037,0.0831","0.037,0.0831"],["0.037,0.083\n","0.037,0.083\n"],["0.037,3e-2","0.037,3e-2"],[0,0,0,0]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(wire)),/Invalid witnessed machine acceleration limit vector/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: restricted init forwards junction deviation and rejects malformed, out-of-range or unwitnessed precision");

// The direct restricted init boundary must not bypass the same scalar checks.
{
  const cases=[
    ["input_shaping_emit",["0","1"],[0,true,"true","1\n",["1"],null]],
    ["input_shaping_type",["Default","ZVD","Disable"],["MZV","default","ZVD\n",["ZVD"],null]],
    ["input_shaping_freq_x",["0","37.25","49.50","1000","1000.000"],["1000.01","-1","0.001","3e1"," 1","1\n",["1"],1,null]],
    ["input_shaping_freq_y",["0","49.50"],["0.001","NaN",null]],
    ["input_shaping_damp_x",["0","0.123","1.000"],["1.001","0.0001","-0.1",["0.1"],null]],
    ["input_shaping_damp_y",["0","0.234"],["0.2341","1.01",null]]
  ];
  const preset=(key,value)=>({...selected,machine:{settings:{...selected.machine.settings,[key]:value}}});
  for(const [key,good,bad] of cases){
    for(const value of good){
      const {engine,calls}=mockedEngine();
      await sliceMultiStlWithEngine(engine,items,null,null,preset(key,value));
      assert.equal(calls.find(c=>c.name==="init").value[key],value);
      assert.equal(calls.find(c=>c.name==="applyProfile").value[key],undefined);
    }
    for(const value of bad){
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(key,value)),/Invalid witnessed input shaping scalar/);
      assert.equal(calls.length,0);
    }
  }
}
console.log("PASS: restricted input shaping init scalar forwarding and pre-session rejection");

// Direct callers cannot bypass the complete-bundle check before session creation.
{
  const bundle={gcode_flavor:"marlin2",emit_machine_limits_to_gcode:"1",
    input_shaping_emit:"0",input_shaping_type:"Default",input_shaping_freq_x:"0",
    input_shaping_freq_y:"0",input_shaping_damp_x:"0",input_shaping_damp_y:"0"};
  for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting",
    ...["acceleration","speed","jerk"].flatMap(kind=>["x","y","z","e"].map(axis=>"machine_max_"+kind+"_"+axis))])
    bundle[key]=["1,2","1,2"];
  bundle.machine_max_junction_deviation=["0.037,0.083","0.037,0.083"];
  const preset=settings=>({...selected,machine:{settings:{...selected.machine.settings,...settings}}});
  for(const flavor of ["marlin","marlin2","reprapfirmware"])for(const gate of ["0","1"]){
    const {engine,calls}=mockedEngine();
    const result=await sliceMultiStlWithEngine(engine,items,null,null,preset({...bundle,gcode_flavor:flavor,emit_machine_limits_to_gcode:gate}));
    assert.deepEqual(result.previewOptions,{gcodeFlavor:flavor});
    const init=calls.find(c=>c.name==="init").value;
    assert.equal(init.gcode_flavor,flavor);
    assert.equal(init.emit_machine_limits_to_gcode,gate);
  }
  for(const key of Object.keys(bundle)){
    const partial={...bundle};delete partial[key];
    const candidate=preset(partial);
    delete candidate.machine.settings[key];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,candidate),/Unsupported restricted machine init key/);
    assert.equal(calls.length,0);
  }
  const optional=["machine_max_junction_deviation","input_shaping_emit","input_shaping_type",
    "input_shaping_freq_x","input_shaping_freq_y","input_shaping_damp_x","input_shaping_damp_y"];
  const omitted=Object.fromEntries(Object.entries(bundle).filter(([key])=>!optional.includes(key)));
  for(const flavor of ["marlin","marlin2","reprapfirmware"])for(const gate of ["0","1"]){
    const {engine,calls}=mockedEngine();
    const result=await sliceMultiStlWithEngine(engine,items,null,null,preset({...omitted,gcode_flavor:flavor,emit_machine_limits_to_gcode:gate}));
    assert.deepEqual(result.previewOptions,{gcodeFlavor:flavor});
    const init=calls.find(c=>c.name==="init").value;
    assert.equal(init.gcode_flavor,flavor);
    assert.equal(init.emit_machine_limits_to_gcode,gate);
    for(const key of optional)assert.ok(!Object.hasOwn(init,key));
  }
  for(const key of optional){
    for(const candidate of [preset({...omitted,[key]:bundle[key]}),
      {...preset(omitted),machine:{...preset(omitted).machine,unsupported:[key]}}]){
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,candidate),/Unsupported restricted machine init key/);
      assert.equal(calls.length,0);
    }
  }
  for(const key of Object.keys(omitted)){
    const candidate=preset(omitted);delete candidate.machine.settings[key];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,candidate),/Unsupported restricted machine init key/);
    assert.equal(calls.length,0);
  }
  for(const override of [{gcode_flavor:"klipper"},{gcode_flavor:["marlin2"]},{emit_machine_limits_to_gcode:true},{emit_machine_limits_to_gcode:"1\n"}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset({...bundle,...override})),/Unsupported restricted machine init key/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: complete machine envelope init and rejection before session allocation");

// Actual adapter must forward inherited elephant-foot values, not just parse them.
{
  const amount="elefant_foot_compensation",layers="elefant_foot_compensation_layers";
  const preset={...selected,process:{settings:{...selected.process.settings,[amount]:"0.15",[layers]:"1"}}};
  const valid=mockedEngine();
  await sliceMultiStlWithEngine(valid.engine,items,null,{[amount]:"0"},preset);
  assert.deepEqual(valid.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[{...preset.process.settings,[amount]:"0"}]);
  for(const n of ["2","3"]){
    const valid=mockedEngine();
    const multi={...preset,process:{settings:{...preset.process.settings,[layers]:n}}};
    await sliceMultiStlWithEngine(valid.engine,items,null,null,multi);
    assert.deepEqual(valid.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[multi.process.settings]);
    const overridden=mockedEngine();
    await sliceMultiStlWithEngine(overridden.engine,items,null,{[layers]:"1"},multi);
    assert.deepEqual(overridden.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[{...multi.process.settings,[layers]:"1"}]);
  }
  for(const [key,bad] of [[amount,["0.15"]],[amount,"0.2"],[layers,4],[layers,"1.5"],[layers,"2.5"],[layers,["3"]]]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[key]:bad},preset),/Invalid|safe test range/);
    assert.equal(invalid.calls.length,0);
  }
}

// Actual restricted adapter: signed inherited contour and explicit zero override.
{
  const key="xy_contour_compensation";
  const hole="xy_hole_compensation";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"-0.15",[hole]:"0.15"}}};
  for(const override of [null,{[key]:"0"},{[key]:"0.15"},{[hole]:"0"},{[hole]:"-0.15"},{[key]:"0.15",[hole]:"-0.15"}]){
    const valid=mockedEngine();
    await sliceMultiStlWithEngine(valid.engine,items,null,override,preset);
    assert.deepEqual(valid.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[{...preset.process.settings,...(override??{})}]);
  }
  for(const override of [{[key]:"-0.151"},{[key]:["-0.15"]},{[key]:"0.0001"},{xy_hole_compensation:"0.151"},{xy_hole_compensation:["0.15"]},{xy_hole_compensation:"0.0001"}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,override,preset),/Invalid|safe test range|Unsupported/);
    assert.equal(invalid.calls.length,0);
  }
}

 // Preserve native scalar mm/percent form through both restricted entry routes.
 {
   const key="seam_gap";
   const preset={...selected,process:{settings:{...selected.process.settings,[key]:"10%"}}};
   for(const override of [null,{[key]:"0"},{[key]:"0%"},{[key]:"0.04"},{[key]:"50%"},{[key]:"0.2"}]){
     const valid=mockedEngine();
     await sliceMultiStlWithEngine(valid.engine,items,null,override,preset);
     assert.deepEqual(valid.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[{...preset.process.settings,...(override??{})}]);
   }
   for(const bad of ["51%","0.201","0.0001%",["10%"],null]){
     const invalid=mockedEngine();
     await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[key]:bad},preset),/Invalid|safe test range/);
     assert.equal(invalid.calls.length,0);
   }
 }

// The adapter independently validates inherited and explicit nozzle-slot values.
{
  const speed="small_perimeter_speed",threshold="small_perimeter_threshold";
  const preset={...selected,process:{settings:{...selected.process.settings,[speed]:["50%"],[threshold]:["20"]}}};
  for(const override of [null,{[threshold]:"0"},{[speed]:6},{[speed]:["50%"],[threshold]:5}]){
    const valid=mockedEngine();
    await sliceMultiStlWithEngine(valid.engine,items,null,override,preset);
    const expected={...preset.process.settings};
    for(const [key,v] of Object.entries(override??{}))expected[key]=Array.isArray(v)?v:[String(v)];
    assert.deepEqual(valid.calls.filter(c=>c.name==="applyProfile").map(c=>c.value),[expected]);
  }
  for(const override of [{[speed]:0},{[speed]:["50%","50%"]},{[threshold]:"5%"},{[threshold]:null}]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,override,preset),/Invalid|safe test range/);
    assert.equal(invalid.calls.length,0);
  }
  const invalid=mockedEngine();
  const badPreset={...preset,process:{settings:{...preset.process.settings,[speed]:"nil"}}};
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{[speed]:"50%"},badPreset),/Invalid/);
  assert.equal(invalid.calls.length,0);
}

{
  const key="top_bottom_infill_wall_overlap";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"30%",infill_wall_overlap:"30%"}}};
  for(const [override,expected] of [[null,"30%"],[{[key]:"0%"},"0%"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.infill_wall_overlap,"30%");
  }
  for(const bad of [30,["30%"],"31%","0.0001%"]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|safe test range/);
    assert.equal(calls.length,0);
  }
}


{
  const top="top_layer_direction",bottom="bottom_layer_direction";
  const preset={...selected,process:{settings:{...selected.process.settings,[top]:"90",[bottom]:"0"}}};
  for(const [override,expected] of [[null,["90","0"]],[{[top]:0},["0","0"]],[{[bottom]:-1},["90","-1"]],[{[top]:22.5,[bottom]:135},["22.5","135"]],[{[top]:360},["360","0"]]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.deepEqual([applied[top],applied[bottom]],expected);
  }
  for(const key of [top,bottom])for(const bad of [361,22.5001,"90%",["90"],-2]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.length,0);
  }
}

{
  const key="solid_infill_direction";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"45",infill_direction:"90",top_layer_direction:"-1"}}};
  for(const [override,expected] of [[null,"45"],[{[key]:0},"0"],[{[key]:22.5},"22.5"],[{[key]:"359.999"},"359.999"],[{[key]:360},"360"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);assert.equal(applied.infill_direction,"90");assert.equal(applied.top_layer_direction,"-1");
  }
  for(const bad of [-1,360.001,22.5001,"45%",["45"]])assert.throws(()=>resolveRestrictedProcessSettings({[key]:bad},preset),/Invalid/);
}

{
  const key="solid_infill_rotate_template";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0,30",solid_infill_direction:"45",top_layer_direction:"-1"}}};
  for(const [override,expected] of [[null,"0,30"],[{[key]:"30,0"},"30,0"],[{[key]:""},""]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);
    assert.equal(applied.solid_infill_direction,"45");assert.equal(applied.top_layer_direction,"-1");
  }
  for(const bad of [null,["0","30"],"+5#5","0,90","0,30\n"])
    assert.throws(()=>resolveRestrictedProcessSettings({[key]:bad},preset),/Unsupported native enum value/);
}

{
  const key="sparse_infill_rotate_template";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0,30",solid_infill_rotate_template:"30,0",infill_direction:"90"}}};
  for(const [override,expected] of [[null,"0,30"],[{[key]:"30,0"},"30,0"],[{[key]:"0,22.5,120"},"0,22.5,120"],[{[key]:"0,30,60,90"},"0,30,60,90"],[{[key]:""},""]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);
    assert.equal(applied.solid_infill_rotate_template,"30,0");assert.equal(applied.infill_direction,"90");
  }
  for(const bad of [null,["0","30"],"+5#5","0,90","0,22.50,120","0,30\n"])
    assert.throws(()=>resolveRestrictedProcessSettings({[key]:bad},preset),/Unsupported native enum value/);
}

{
  const key="print_flow_ratio";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.95"}}};
  for(const [override,expected] of [[null,"0.95"],[{[key]:1.05},"1.05"],[{[key]:1},"1"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.filament_flow_ratio,undefined);
  }
  for(const bad of [0,1.1,"95%",["1"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded object flow reaches native-json with explicit overrides");

{
  const key="brim_width";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"5"}}};
  for(const [override,expected] of [[null,"5"],[{[key]:2},"2"],[{[key]:0},"0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.brim_type,undefined);assert.equal(applied.value.brim_object_gap,undefined);
  }
  for(const bad of [-1,6,"5%",["5"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded brim width reaches native-json with explicit zero");


{
  const key="brim_object_gap";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.2",brim_width:"5"}}};
  for(const [override,expected] of [[null,"0.2"],[{[key]:0.6},"0.6"],[{[key]:0},"0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.brim_width,"5");assert.equal(applied.value.brim_type,undefined);
  }
  for(const bad of [-1,0.601,"20%",["0.2"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded brim gap reaches native-json with explicit zero");

{
  const key="brim_type";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"auto_brim",brim_width:"5",brim_object_gap:"0.2"}}};
  for(const [override,expected] of [[null,"auto_brim"],[{[key]:"outer_only"},"outer_only"],[{[key]:"inner_only"},"inner_only"],[{[key]:"outer_and_inner"},"outer_and_inner"],[{[key]:"no_brim"},"no_brim"],[{[key]:"brim_ears"},"brim_ears"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.brim_width,"5");assert.equal(applied.value.brim_object_gap,"0.2");
  }
  for(const bad of ["painted","leading_edge_only",["auto_brim"],null]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Unsupported/);
    assert.equal(calls.some(c=>c.name==="applyProfile"),false);
  }
}
console.log("PASS: restricted native-json brim type and manual precedence");

{
  const key="brim_ears_max_angle";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"125",brim_type:"brim_ears"}}};
  for(const [override,expected] of [[null,"125"],[{[key]:0},"0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.brim_type,"brim_ears");
  }
  for(const bad of [-1,126,"125%",["125"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.some(c=>c.name==="applyProfile"),false);
  }
}
console.log("PASS: mouse-ear angle native-json precedence");

{
  const key="brim_flow_ratio";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.8",brim_type:"outer_only",print_flow_ratio:"1.05"}}};
  for(const [override,expected] of [[null,"0.8"],[{[key]:1},"1"],[{[key]:1.2},"1.2"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.print_flow_ratio,"1.05");assert.equal(applied.value.brim_type,"outer_only");
  }
  for(const bad of [0,0.799,1.201,"80%",["1"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.some(c=>c.name==="applyProfile"),false);
  }
}
console.log("PASS: brim flow native-json precedence and independent object factor");

{
  const key="first_layer_flow_ratio",gate="set_other_flow_ratios";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.8",[gate]:"1"}}};
  for(const [override,expectedFactor,expectedGate] of [[null,"0.8","1"],[{[gate]:"0"},"0.8","0"],[{[key]:1.2},"1.2","1"],[{[key]:1,[gate]:"0"},"1","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expectedFactor);assert.equal(applied.value[gate],expectedGate);
  }
  for(const [k,bad] of [[key,0],[key,"80%"],[gate,true],[gate,["0"]]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[k]:bad}),/Invalid|Unsupported/);
    assert.equal(calls.some(c=>c.name==="applyProfile"),false);
  }
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{[key]:0.8});
  assert.equal(calls.find(c=>c.name==="applyProfile").value[gate],undefined);
}
console.log("PASS: first-layer native-json precedence without synthesizing master switch");

for(const key of ["outer_wall_flow_ratio","inner_wall_flow_ratio","sparse_infill_flow_ratio","internal_solid_infill_flow_ratio","gap_fill_flow_ratio","overhang_flow_ratio","support_flow_ratio","support_interface_flow_ratio"]){
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.8",first_layer_flow_ratio:"1.2",set_other_flow_ratios:"1"}}};
  for(const [override,expected,gate] of [[null,"0.8","1"],[{[key]:1},"1","1"],[{[key]:1.2,set_other_flow_ratios:"0"},"1.2","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");assert.equal(applied.value[key],expected);
    assert.equal(applied.value.set_other_flow_ratios,gate);assert.equal(applied.value.first_layer_flow_ratio,"1.2");
  }
  for(const bad of [0,1.201,"80%",["1"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid/);
    assert.equal(calls.some(c=>c.name==="applyProfile"),false);
  }
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{[key]:0.8});
  assert.equal(calls.find(c=>c.name==="applyProfile").value.set_other_flow_ratios,undefined);
}
console.log("PASS: role flow native-json precedence without synthesizing master switch");


{
  const key="support_threshold_angle";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"30"}}};
  for(const [override,expected,toggle] of [[null,"30",undefined],[{[key]:45},"45",undefined],
    [{enable_support:"1"},"30","1"],[{enable_support:"0",[key]:10},"10","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);
    assert.equal(applied.enable_support,toggle);
    assert.equal(init.enable_support,toggle);
    assert.equal(init[key],toggle===undefined?undefined:Number(expected));
    assert.equal(applied.support_type,toggle===undefined?undefined:"normal(auto)");
  }
  for(const bad of [1,9,71,45.5,"45%",["45"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: explicit support threshold overrides and independent support toggle at native boundary");

{
  const key="support_threshold_overlap";
  const preset={...selected,process:{settings:{...selected.process.settings,support_threshold_angle:"0",[key]:"50%"}}};
  for(const [override,expected,toggle] of [[null,"50%",undefined],[{[key]:"90%"},"90%",undefined],
    [{enable_support:"1"},"50%","1"],[{enable_support:"0",[key]:"10%"},"10%","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);assert.equal(applied.support_threshold_angle,"0");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
    assert.equal(init.support_threshold_angle,toggle===undefined?undefined:0);
    assert.equal(applied.support_type,toggle===undefined?undefined:"normal(auto)");
  }
  for(const override of [{support_threshold_angle:0},{support_threshold_angle:0,[key]:"0.2"},{[key]:50}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,override),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: zero-angle overlap uses resolved explicit percent and no inferred support toggle");

{
  const base="support_base_pattern_spacing",iface="support_interface_spacing";
  const preset={...selected,process:{settings:{...selected.process.settings,[base]:"2",[iface]:"0"}}};
  for(const [override,b,i,toggle] of [[null,"2","0",undefined],[{[base]:4,[iface]:0.8},"4","0.8",undefined],
    [{enable_support:"1",[iface]:0.5},"2","0.5","1"],[{enable_support:"0",[base]:1},"1","0","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[base],b);assert.equal(applied[iface],i);
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const override of [{[base]:0},{[iface]:0.1},{[iface]:"50%"},{[base]:["2.5"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,override),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: support spacing manual precedence and scalar native JSON forwarding");

{
  const key="support_interface_top_layers",bottom="support_interface_bottom_layers";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"2"}}};
  for(const [override,count,toggle] of [[null,"2",undefined],[{[key]:0},"0",undefined],
    [{enable_support:"1",[key]:3},"3","1"],[{enable_support:"0",[key]:1},"1","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],count);assert.equal(applied[bottom],undefined);
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  const bottomPreset={...preset,process:{settings:{...preset.process.settings,[bottom]:"2"}}};
  for(const [override,count,toggle] of [[null,"2",undefined],[{[bottom]:0},"0",undefined],
    [{enable_support:"1",[bottom]:1},"1","1"],[{enable_support:"0",[bottom]:2},"2","0"],
    [{[bottom]:-1},"-1",undefined],[{[bottom]:3},"3",undefined]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,bottomPreset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],"2");assert.equal(applied[bottom],count);
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  const sentinelPreset={...preset,process:{settings:{...preset.process.settings,[bottom]:"-1"}}};
  for(const top of [0,1,2,3]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{[key]:top},sentinelPreset);
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],String(top));
    assert.equal(applied[bottom],"-1");
    assert.equal(applied.enable_support,undefined);
  }
  for(const override of [{[key]:4},{[key]:1.5},{[key]:["2"]},{[bottom]:-2},{[bottom]:4},{[bottom]:-1.5},{[bottom]:1.5},{[bottom]:["-1"]},{[bottom]:["2"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,override),/Invalid|outside|Unsupported/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: top and bottom interface count manual precedence and bounded native JSON forwarding");

{
  const key="support_bottom_interface_spacing",top="support_interface_spacing";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0",[top]:"0.5"}}};
  for(const [override,spacing,toggle] of [[null,"0",undefined],[{[key]:0.8},"0.8",undefined],
    [{enable_support:"1",[key]:0.2},"0.2","1"],[{enable_support:"0",[key]:0.5},"0.5","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],spacing);assert.equal(applied[top],"0.5");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [-1,0.1,0.81,"0.2345","50%",["0.5"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: independent bottom interface spacing scalar native forwarding and manual precedence");

{
  const key="support_base_pattern";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"default"}}};
  for(const [override,pattern,toggle] of [[null,"default",undefined],[{[key]:"honeycomb"},"honeycomb",undefined],
    [{enable_support:"1",[key]:"rectilinear"},"rectilinear","1"],[{enable_support:"0",[key]:"honeycomb"},"honeycomb","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],pattern);
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const value of ["Rectilinear-grid"," rectilinear-grid","grid",["rectilinear-grid"],"Lightning"," lightning","Hollow"," hollow","Default","Rectilinear"," honeycomb","",0,true,null,["default"],["hollow"],["lightning"]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:value}),/native enum/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: normal support base pattern forwarding and manual precedence without implicit enablement");

{
  const key="support_interface_pattern";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"auto",support_base_pattern:"rectilinear"}}};
  for(const [override,pattern,toggle] of [[null,"auto",undefined],[{[key]:"concentric"},"concentric",undefined],
    [{enable_support:"1",[key]:"rectilinear"},"rectilinear","1"],[{enable_support:"0",[key]:"concentric"},"concentric","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],pattern);assert.equal(applied.support_base_pattern,"rectilinear");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const value of ["spiralinset","rectilinear_interlaced","grid","default","Auto","Rectilinear"," concentric","",0,true,null,["auto"]]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:value}),/native enum/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: support interface pattern forwarding and manual precedence without implicit enablement");

{
  const key="support_bottom_z_distance",spacing="support_bottom_interface_spacing";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.2",[spacing]:"0.5"}}};
  for(const [override,gap,toggle] of [[null,"0.2",undefined],[{[key]:0.8},"0.8",undefined],[{[key]:0},"0",undefined],
    [{enable_support:"1",[key]:0.5},"0.5","1"],[{enable_support:"0",[key]:0.2},"0.2","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],gap);assert.equal(applied[spacing],"0.5");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [-1,0.001,0.199,0.801,"0.2345","50%",["0.5"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded positive bottom Z distance native forwarding and manual precedence");

{
  const key="support_top_z_distance",other="support_bottom_z_distance";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.2",[other]:"0.5"}}};
  for(const [override,gap,toggle] of [[null,"0.2",undefined],[{[key]:0.8},"0.8",undefined],[{[key]:0},"0",undefined],
    [{enable_support:"1",[key]:0.5},"0.5","1"],[{enable_support:"0",[key]:0.2},"0.2","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],gap);assert.equal(applied[other],"0.5");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [-1,0.001,0.15,0.199,0.801,"0.2345","50%",["0.5"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded positive top Z distance native forwarding and manual precedence");

{
  const key="support_object_xy_distance",other="support_bottom_z_distance";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.35",[other]:"0.5"}}};
  for(const [override,gap,toggle] of [[null,"0.35",undefined],[{[key]:1.2},"1.2",undefined],
    [{enable_support:"1",[key]:0.6},"0.6","1"],[{enable_support:"0",[key]:0.2},"0.2","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],gap);assert.equal(applied[other],"0.5");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
    assert.equal(applied.support_object_first_layer_gap,undefined);
  }
  for(const bad of [0,0.199,1.201,"0.2345","50%",["0.6"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded normal support XY distance forwarding and manual precedence");

{
  const key="support_object_first_layer_gap",other="support_object_xy_distance";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.35",[other]:"0.5"}}};
  for(const [override,gap,toggle] of [[null,"0.35",undefined],[{[key]:1.2},"1.2",undefined],
    [{enable_support:"1",[key]:0.6},"0.6","1"],[{enable_support:"0",[key]:0.2},"0.2","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],gap);assert.equal(applied[other],"0.5");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [0,0.199,1.201,"0.2345","50%",["0.6"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded first-layer support gap forwarding, independent normal gap and manual precedence");

{
  const key="raft_first_layer_expansion",gap="support_object_first_layer_gap";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"2",[gap]:"0.6"}}};
  for(const [override,expected,toggle] of [[null,"2",undefined],[{[key]:0},"0",undefined],
    [{enable_support:"1",[key]:4},"4","1"],[{enable_support:"0",[key]:0},"0","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);assert.equal(applied[gap],"0.6");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [-1,4.001,"0.1234","50%",["2"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded first-layer expansion forwarding and manual zero precedence");

{
  const key="support_expansion",base="raft_first_layer_expansion";
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"1",[base]:"2"}}};
  for(const [override,expected,toggle] of [[null,"1",undefined],[{[key]:0},"0",undefined],
    [{enable_support:"1",[key]:1},"1","1"],[{enable_support:"0",[key]:0},"0","0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset);
    const init=calls.find(c=>c.name==="init").value,applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied[key],expected);assert.equal(applied[base],"2");
    assert.equal(applied.enable_support,toggle);assert.equal(init.enable_support,toggle);
  }
  for(const bad of [-4,-1,1.001,"0.1234","50%",["1"],null,true]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Invalid|outside/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: bounded normal expansion forwarding and manual zero precedence");

// Explicit strategy is forwarded across both API boundaries, without enabling support implicitly.
for (const support_type of ["normal(auto)","tree(auto)"]) {
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{enable_support:"1",support_type,support_expansion:0});
  for (const name of ["init","applyProfile"]) {
    const v=calls.find(c=>c.name===name).value;
    assert.equal(v.enable_support,"1");
    assert.equal(v.support_type,support_type);
    assert.equal(v.support_style,"default");
  }
}
for (const overrides of [{support_type:"tree(auto)"},{enable_support:"0",support_type:"tree(auto)"},
  {enable_support:"1",support_type:"tree(manual)"},{enable_support:"1",support_type:"tree(auto)",support_expansion:1},
  {enable_support:"1",support_type:"tree(auto)",support_style:"ORGANIC"}]) {
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_type|native enum|support_expansion|Unsupported process setting/);
  assert.equal(calls.length,0);
}
console.log("PASS: explicit automatic support strategy forwarded; unsupported combinations rejected before session creation");

// Each witnessed tree style must reach both boundaries; no implicit enabling or preset admission.
for (const style of ["tree_strong","tree_slim","tree_hybrid","organic"]) {
  {
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{enable_support:"1",support_type:"tree(auto)",support_style:style,support_expansion:0});
    for(const name of ["init","applyProfile"]){
      const v=calls.find(c=>c.name===name).value;
      assert.equal(v.support_style,style);
      assert.equal(v.support_type,"tree(auto)");
      assert.equal(v.enable_support,"1");
    }
  }
  for(const overrides of [{support_style:style},{enable_support:"1",support_style:style},
    {support_type:"tree(auto)",support_style:style},{enable_support:"0",support_type:"tree(auto)",support_style:style},
    {enable_support:"1",support_type:"normal(auto)",support_style:style},
    {enable_support:"1",support_type:"tree(auto)",support_style:style,support_expansion:1}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|support_expansion/);
    assert.equal(calls.length,0);
  }
  {
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{enable_support:"1",support_type:"tree(auto)",support_style:style}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset),/support_style.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log(`PASS: explicit ${style} forwarded, implicit and preset style selection rejected`);
}

// Diameter reaches native-json only, with explicit strong-tree opt-in.
{
  const key="tree_support_branch_diameter";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong"};
  for(const [value,expected] of [[2,"2"],["8.000","8"],["4.125","4.125"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:value});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.support_style,"tree_strong");
  }
  for(const overrides of [{[key]:4},{enable_support:"1",support_type:"tree(auto)",[key]:4},
    {...strong,enable_support:"0",[key]:4},{...strong,support_type:"normal(auto)",[key]:4},
    {...strong,support_style:"tree_slim",[key]:4},{...strong,support_style:"tree_hybrid",[key]:4},
    {...strong,[key]:1},{...strong,[key]:"5%"},{...strong,[key]:["4"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/tree_support_branch_diameter|support_style|Invalid|outside/);
    assert.equal(calls.length,0);
  }
  {
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"4"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:4},preset),/tree_support_branch_diameter.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: explicit strong-tree diameter native-json forwarding; invalid and inherited values rejected before session creation");
}

// Angle reaches native-json only with the independently witnessed fixed diameter.
{
  const key="tree_support_branch_angle";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5"};
  for(const [value,expected] of [[10,"10"],["55.000","55"],["32.125","32.125"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:value});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_branch_diameter,"5");
  }
  const {tree_support_branch_diameter: omitted,...withoutDiameter}=strong;
  for(const overrides of [{[key]:40},{...withoutDiameter,[key]:40},
    {...strong,tree_support_branch_diameter:"2",[key]:40},
    {...strong,enable_support:"0",[key]:40},{...strong,support_type:"normal(auto)",[key]:40},
    {...strong,support_style:"tree_slim",[key]:40},{...strong,support_style:"tree_hybrid",[key]:40},
    {...strong,[key]:9},{...strong,[key]:"40%"},{...strong,[key]:["40"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/tree_support_branch_angle|tree_support_branch_diameter|support_style|Invalid|outside/);
    assert.equal(calls.length,0);
  }
  {
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"40"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:40},preset),/tree_support_branch_angle.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: explicit strong-tree angle native-json forwarding; invalid and inherited values rejected before session creation");
}

// Diameter angle is a native-json-only explicit override with fixed geometry.
{
  const key="tree_support_branch_diameter_angle";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40"};
  for(const [value,expected] of [[0,"0"],["15.000","15"],["5.125","5.125"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:value});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_branch_diameter,"5");
    assert.equal(applied.value.tree_support_branch_angle,"40");
  }
  const {tree_support_branch_angle: omitted,...withoutAngle}=strong;
  const {tree_support_branch_diameter: omittedDiameter,...withoutDiameter}=strong;
  for(const overrides of [{[key]:0},{...withoutAngle,[key]:0},{...withoutDiameter,[key]:0},
    {...strong,tree_support_branch_angle:"10",[key]:0},{...strong,tree_support_branch_diameter:"2",[key]:0},
    {...strong,enable_support:"0",[key]:0},{...strong,support_type:"normal(auto)",[key]:0},
    {...strong,support_style:"tree_slim",[key]:0},{...strong,support_style:"tree_hybrid",[key]:0},
    {...strong,[key]:-1},{...strong,[key]:15.001},{...strong,[key]:"5%"},{...strong,[key]:["5"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/tree_support_branch_|support_style|Invalid|outside/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...strong,[key]:0}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"5"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_branch_diameter_angle.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: explicit strong-tree diameter angle native-json forwarding and fail-closed combinations");
}

// Contact distance is native-json-only with the independently witnessed fixed geometry.
{
  const key="tree_support_branch_distance";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5"};
  for(const [value,expected] of [[2,"2"],["8.000","8"],["5.125","5.125"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:value});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    for(const fixed of ["tree_support_branch_diameter","tree_support_branch_angle","tree_support_branch_diameter_angle"])
      assert.equal(applied.value[fixed],strong[fixed]);
  }
  for(const fixed of Object.keys(strong)){
    const missing={...strong,[key]:2}; delete missing[fixed];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,missing),/tree_support_branch_|support_style|support_type/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [{[key]:2},
    {...strong,tree_support_branch_diameter_angle:"0",[key]:2},
    {...strong,tree_support_branch_angle:"10",[key]:2},{...strong,tree_support_branch_diameter:"2",[key]:2},
    {...strong,enable_support:"0",[key]:2},{...strong,support_type:"normal(auto)",[key]:2},
    {...strong,support_style:"tree_slim",[key]:2},{...strong,support_style:"tree_hybrid",[key]:2},
    {...strong,[key]:1},{...strong,[key]:8.001},{...strong,[key]:"5%"},{...strong,[key]:["5"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/tree_support_branch_|support_style|Invalid|outside/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...strong,[key]:2}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"5"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_branch_distance.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: explicit strong-tree branch distance native-json forwarding and fail-closed combinations");
}

// Wall count is native-json-only with the independently witnessed fixed geometry.
{
  const key="tree_support_wall_count";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5"};
  for(const [value,expected] of [[0,"0"],["0.000","0"],[1,"1"],["2.000","2"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:value});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    for(const [fixed,expected] of Object.entries(strong)) assert.equal(applied.value[fixed],expected);
  }
  for(const fixed of Object.keys(strong)){
    const missing={...strong,[key]:2}; delete missing[fixed];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,missing),/tree_support_|support_style|support_type/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [{[key]:2},{...strong,tree_support_branch_distance:"2",[key]:2},
    {...strong,tree_support_branch_diameter_angle:"0",[key]:2},{...strong,tree_support_branch_angle:"10",[key]:2},
    {...strong,tree_support_branch_diameter:"2",[key]:2},{...strong,enable_support:"0",[key]:2},
    {...strong,support_type:"normal(auto)",[key]:2},{...strong,support_style:"tree_slim",[key]:2},
    {...strong,support_style:"tree_hybrid",[key]:2},{[key]:0},{...strong,enable_support:"0",[key]:0},{...strong,support_style:"tree_slim",[key]:0},{...strong,[key]:3},
    {...strong,[key]:1.5},{...strong,[key]:"2%"},{...strong,[key]:["2"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/tree_support_|support_style|Invalid|outside/);
    assert.equal(calls.length,0);
  }
  for(const inherited of ["0","1"]) for(const overrides of [null,{...strong,[key]:0},{...strong,[key]:2}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:inherited}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_wall_count.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: explicit strong-tree support wall count native-json forwarding and fail-closed combinations");
}

// Hollow is a new explicit-only pattern. Do not change inherited normal defaults.
{
  const key="support_base_pattern";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0",support_interface_top_layers:"0",support_interface_bottom_layers:"0"};
  for(const pattern of ["hollow","default","rectilinear"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:pattern});
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(Object.hasOwn(init,key),false);
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],pattern);
    for(const [fixed,expected] of Object.entries(strong)) assert.equal(applied.value[fixed],expected);
  }
  for(const fixed of Object.keys(strong)){
    const missing={...strong,[key]:"hollow"}; delete missing[fixed];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,missing),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_slim"},{support_style:"tree_hybrid"},{tree_support_branch_diameter:"2"},{tree_support_branch_angle:"10"},{tree_support_branch_diameter_angle:"0"},{tree_support_branch_distance:"2"},{tree_support_wall_count:"1"},{tree_support_wall_count:"2"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"-1"}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...strong,...changes,[key]:"hollow"}),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...strong,[key]:"hollow"},{...strong,[key]:"default"}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"hollow"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/support_base_pattern.*explicit/);
    assert.equal(calls.length,0);
  }
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:"hollow"}),/support_base_pattern/);
  assert.equal(calls.length,0);
  console.log("PASS: restricted hollow strong-tree base pattern, native-json only and fail-closed combinations");
}

// Lightning is explicit-only and density-dependent. Never infer it from a preset.
{
  const key="support_base_pattern";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:"lightning"});
  assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value[key],"lightning");
  for(const [fixed,expected] of Object.entries(strong)) assert.equal(applied.value[fixed],expected);
  for(const fixed of Object.keys(strong)){
    const missing={...strong,[key]:"lightning"}; delete missing[fixed];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,missing),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_slim"},{support_style:"tree_hybrid"},{tree_support_branch_diameter:"2"},{tree_support_branch_angle:"10"},{tree_support_branch_diameter_angle:"0"},{tree_support_branch_distance:"2"},{tree_support_wall_count:"1"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"-1"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...strong,...changes,[key]:"lightning"}),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...strong,[key]:"lightning"},{...strong,[key]:"default"}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"lightning"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/support_base_pattern.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Lightning strong-tree base pattern, fixed density controls, native-json only and fail-closed combinations");
}

// Grid is explicit-only and density-dependent. Never infer it from a preset.
{
  const key="support_base_pattern";
  const strong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{...strong,[key]:"rectilinear-grid"});
  assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
  const applied=calls.find(c=>c.name==="applyProfile");
  assert.equal(applied.format,"orca.native-json");
  assert.equal(applied.value[key],"rectilinear-grid");
  for(const [fixed,expected] of Object.entries(strong)) assert.equal(applied.value[fixed],expected);
  for(const fixed of Object.keys(strong)){
    const missing={...strong,[key]:"rectilinear-grid"}; delete missing[fixed];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,missing),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_slim"},{support_style:"tree_hybrid"},{tree_support_branch_diameter:"2"},{tree_support_branch_angle:"10"},{tree_support_branch_diameter_angle:"0"},{tree_support_branch_distance:"2"},{tree_support_wall_count:"1"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"-1"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...strong,...changes,[key]:"rectilinear-grid"}),/tree_support_|support_style|support_type|support_base_pattern/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...strong,[key]:"rectilinear-grid"},{...strong,[key]:"default"}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"rectilinear-grid"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/support_base_pattern.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Grid strong-tree base pattern, fixed density controls, native-json only and fail-closed combinations");
}

 // Organic-specific diameter must remain explicit and match the witnessed context.
{
  const key="tree_support_branch_diameter_organic";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [[2,"2"],["5.000","5"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.support_style,"organic");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:2};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_diameter_organic/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_diameter:"5"},{[key]:3},{[key]:["2"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:2,...changes}),/support_style|tree_support_branch_diameter|Invalid/);
    assert.equal(calls.length,0);
  }
  const {engine,calls}=mockedEngine();
  const preset={...selected,process:{settings:{...selected.process.settings,[key]:"2"}}};
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:5},preset),/tree_support_branch_diameter_organic.*explicit/);
  assert.equal(calls.length,0);
  console.log("PASS: restricted Organic diameter native-json only; missing, mixed and inherited controls rejected");
}

 // Organic node spacing requires the same explicit context and 2 mm diameter.
{
  const key="tree_support_branch_distance_organic";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",tree_support_branch_diameter_organic:"2",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [[1,"1"],["5.000","5"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_branch_diameter_organic,"2");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:1};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_(diameter|distance)_organic/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{tree_support_branch_diameter_organic:"5"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_distance:"5"},{[key]:2},{[key]:["1"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:1,...changes}),/support_style|tree_support_branch_(diameter|distance)|Invalid/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...organic,[key]:5}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"1"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_branch_distance_organic.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Organic branch distance native-json only; missing, mixed and inherited controls rejected");
}

// Organic maximum angle requires explicit fixed diameter AND distance.
{
  const key="tree_support_branch_angle_organic";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [[30,"30"],["40.000","40"],[55,"55"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_branch_distance_organic,"1");
    assert.equal(applied.value.tree_support_branch_diameter_organic,"2");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:40};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_(diameter|distance|angle)_organic/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{tree_support_branch_diameter_organic:"5"},{tree_support_branch_distance_organic:"5"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_angle:"40"},{tree_support_angle_slow:"45"},{[key]:35},{[key]:["40"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:40,...changes}),/support_style|tree_support_branch_(diameter|distance|angle)|Unsupported|Invalid/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...organic,[key]:55}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"40"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_branch_angle_organic.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Organic maximum angle native-json only; missing, mixed and inherited controls rejected");
}

// Organic preferred angle requires explicit maximum 40 and its transitive fixture.
{
  const key="tree_support_angle_slow";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_angle_organic:"40",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [[10,"10"],["25.000","25"],[35,"35"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_branch_angle_organic,"40");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:25};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_(diameter|distance|angle)_organic|tree_support_angle_slow/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{tree_support_branch_diameter_organic:"5"},{tree_support_branch_distance_organic:"5"},{tree_support_branch_angle_organic:"30"},{tree_support_branch_angle_organic:"55"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_angle:"40"},{[key]:40},{[key]:["25"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:25,...changes}),/support_style|tree_support_branch_(diameter|distance|angle)|tree_support_angle_slow|Unsupported|Invalid/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...organic,[key]:35}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"25"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_angle_slow.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Organic preferred angle native-json only; missing, mixed and inherited controls rejected");
}

// Organic tip diameter requires explicit preferred 25 and all transitive controls.
{
  const key="tree_support_tip_diameter";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [[0.6,"0.6"],["0.800","0.8"],[1.2,"1.2"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_angle_slow,"25");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:0.8};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_(diameter|distance|angle)_organic|tree_support_angle_slow|tree_support_tip_diameter/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{tree_support_branch_diameter_organic:"5"},{tree_support_branch_distance_organic:"5"},{tree_support_branch_angle_organic:"30"},{tree_support_angle_slow:"10"},{tree_support_angle_slow:"35"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_angle:"40"},{[key]:0.7},{[key]:["0.8"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:0.8,...changes}),/support_style|tree_support_branch_(diameter|distance|angle)|tree_support_angle_slow|tree_support_tip_diameter|Unsupported|Invalid/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...organic,[key]:1.2}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"0.8"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_tip_diameter.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Organic tip diameter native-json only; missing, mixed and inherited controls rejected");
}

// Organic branch density requires explicit tip 0.8 and all transitive controls.
{
  const key="tree_support_top_rate";
  const organic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",tree_support_tip_diameter:"0.8",support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  for(const [value,expected] of [["5%","5%"],["30.000%","30%"],["35%","35%"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:value});
    assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value[key],expected);
    assert.equal(applied.value.tree_support_tip_diameter,"0.8");
  }
  for(const field of Object.keys(organic)){
    const overrides={...organic,[key]:"30%"};delete overrides[field];
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_branch_(diameter|distance|angle)_organic|tree_support_angle_slow|tree_support_tip_diameter|tree_support_top_rate/);
    assert.equal(calls.length,0);
  }
  for(const changes of [{enable_support:"0"},{support_type:"normal(auto)"},{support_style:"tree_strong"},{tree_support_branch_diameter_organic:"5.001"},{tree_support_branch_distance_organic:"5.001"},{tree_support_branch_angle_organic:"30"},{tree_support_angle_slow:"9.999"},{tree_support_angle_slow:"35.001"},{support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},{support_base_pattern:"honeycomb"},{support_base_pattern_spacing:"3"},{support_line_width:"0.45"},{tree_support_branch_angle:"40"},{tree_support_tip_diameter:"0.599"},{tree_support_tip_diameter:"1.201"},{[key]:30},{[key]:"4.999%"},{[key]:["30%"]}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...organic,[key]:"30%",...changes}),/support_style|tree_support_branch_(diameter|distance|angle)|tree_support_angle_slow|tree_support_tip_diameter|tree_support_top_rate|Unsupported|Invalid/);
    assert.equal(calls.length,0);
  }
  for(const overrides of [null,{...organic,[key]:"35%"}]){
    const {engine,calls}=mockedEngine();
    const preset={...selected,process:{settings:{...selected.process.settings,[key]:"30%"}}};
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides,preset),/tree_support_top_rate.*explicit/);
    assert.equal(calls.length,0);
  }
  console.log("PASS: restricted Organic branch density native-json only; missing, mixed and inherited controls rejected");
}


// Paired witnesses and bounded fractional inputs require fully explicit tuples.
{
  const base={enable_support:"1",support_type:"tree(auto)",support_style:"organic",
    support_interface_top_layers:"0",support_interface_bottom_layers:"0",support_base_pattern:"rectilinear",
    support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  const keys=["tree_support_branch_diameter_organic","tree_support_branch_distance_organic",
    "tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate"];
  const tuples=[["5","5","40","25","0.8","30%"],["2","1","55","35","0.8","30%"],
    ["2.5","1.5","42.5","27.5","0.9","22.5%"],["3.5","3.5","47.5","32.5","1.1","32.5%"],
    ["3.125","2.625","44.375","29.125","1.025","27.375%"],["2.5","3.5","47.5","27.5","1.1","22.5%"],
    ["2.25","1.25","41.25","26.25","0.85","27.375%"],
    ["2","3.5","40","32.5","1.1","22.5%"],["3.5","1","47.5","25","0.8","32.5%"],
    ["2.25","1.25","41.25","26.25","0.85","5%"],
    ["3.125","2.625","44.375","29.125","1.025","17.125%"],
    ["3.5","1","47.5","25","0.8","35%"],
    ["2.25","3.501","41.25","26.25","0.85","5%"],
    ["3.125","4.25","44.375","29.125","1.025","17.125%"],
    ["3.25","5","47.5","25.25","0.95","35%"],
    ["3.501","3.501","41.25","26.25","0.85","5%"],
    ["4.25","4.25","44.375","29.125","1.025","17.125%"],
    ["5","5","47.5","25.25","0.95","35%"],
    ["3.501","3.501","47.501","26.25","0.85","5%"],
    ["4.25","4.25","51.25","29.125","1.025","17.125%"],
    ["5","5","55","25.25","0.95","35%"],
    ["3.501","3.501","47.501","10","0.85","5%"],
    ["4.25","4.25","51.25","17.125","1.025","17.125%"],
    ["5","5","55","35","0.95","35%"],
    ["3.501","3.501","47.501","24.999","0.85","5%"],
    ["4.25","4.25","51.25","32.501","1.025","17.125%"],
    ["3.501","3.501","47.501","10","0.6","5%"],
    ["4.25","4.25","51.25","17.125","0.725","17.125%"],
    ["5","5","55","35","1.2","35%"],
    ["3.501","3.501","47.501","24.999","0.799","5%"],
    ["4.25","4.25","51.25","32.501","1.101","17.125%"]];
  for(const tuple of tuples){
    const settings={...base,...Object.fromEntries(keys.map((key,i)=>[key,tuple[i]]))};
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,settings);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    for(const key of keys){
      assert.equal(applied.value[key],settings[key]);
      assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    }
    for(const key of Object.keys(settings)){
      // A partial tuple cannot use the exact-pair exception.
      const overrides={...settings};delete overrides[key];
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_/);
      assert.equal(calls.length,0);
    }
    for(const changes of [{tree_support_top_rate:"35.001%"},{tree_support_branch_diameter_organic:"5.001"},{tree_support_branch_distance_organic:"5.001"},{tree_support_tip_diameter:"0.599"},{tree_support_tip_diameter:"1.201"},
      {tree_support_branch_angle_organic:"30"},{tree_support_branch_angle_organic:"55.001"},{tree_support_angle_slow:"9.999"},{tree_support_angle_slow:"35.001"},
      {tree_support_branch_diameter:"5"},{support_interface_top_layers:"1"}]){
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...settings,...changes}),/support_style|tree_support_/);
      assert.equal(calls.length,0);
    }
    for(const key of keys){
      const {engine,calls}=mockedEngine();
      const preset={...selected,process:{settings:{...selected.process.settings,[key]:settings[key]}}};
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,settings,preset),/explicit/);
      assert.equal(calls.length,0);
    }
  }
  console.log("PASS: exact paired and bounded fractional Organic tuples forwarded; omitted, out-of-range and inherited controls rejected");
}

// Exact tip/density pairs do not relax any of the other Organic guards.
{
  const base={enable_support:"1",support_type:"tree(auto)",support_style:"organic",
    tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",
    tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",
    support_interface_top_layers:"0",support_interface_bottom_layers:"0",
    support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  const tipKey="tree_support_tip_diameter",densityKey="tree_support_top_rate";
  for(const [tip,density,otherDensity] of [["0.6","5%","35%"],["1.2","35%","5%"]]){
    const settings={...base,[tipKey]:tip,[densityKey]:density};
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,settings);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    for(const key of [tipKey,densityKey]){
      assert.equal(applied.value[key],settings[key]);
      assert.equal(Object.hasOwn(calls.find(c=>c.name==="init").value,key),false);
    }
    // Omitting density is a previously witnessed single-tip case, not a rejection.
    for(const key of [...Object.keys(base),tipKey]){
      const overrides={...settings};delete overrides[key];
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,overrides),/support_style|tree_support_/);
      assert.equal(calls.length,0);
    }
    // Full six-field inputs now admit the independently witnessed tip range.
    for(const changes of [{[densityKey]:otherDensity},{[densityKey]:"30%"},
      {tree_support_branch_diameter_organic:"5"},{tree_support_branch_distance_organic:"5"},
      {tree_support_branch_angle_organic:"55"},{tree_support_angle_slow:"35"}]){
      const {engine,calls}=mockedEngine();
      const candidate={...settings,...changes};
      await sliceMultiStlWithEngine(engine,items,null,candidate);
      const applied=calls.find(c=>c.name==="applyProfile");
      for(const key of [tipKey,densityKey,...Object.keys(changes)]) assert.equal(applied.value[key],candidate[key]);
    }
    for(const changes of [{[tipKey]:"0.599"},{[tipKey]:"1.201"},
      {support_interface_top_layers:"1"},{support_interface_bottom_layers:"1"},
      {support_base_pattern_spacing:"3"},{support_line_width:"0.45"}]){
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{...settings,...changes}),/support_style|tree_support_/);
      assert.equal(calls.length,0);
    }
    for(const key of [tipKey,densityKey]){
      const {engine,calls}=mockedEngine();
      const preset={...selected,process:{settings:{...selected.process.settings,[key]:settings[key]}}};
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,settings,preset),/explicit/);
      assert.equal(calls.length,0);
    }
    const single={...settings};delete single[densityKey];
    const singleRun=mockedEngine();
    await sliceMultiStlWithEngine(singleRun.engine,items,null,single);
    assert.equal(singleRun.calls.find(c=>c.name==="applyProfile").value[tipKey],tip);
  }
  console.log("PASS: exact Organic tip/density pairs forwarded; bounded cross-pairs accepted; invalid bounds, missing context and inherited controls rejected");
}

/* Restricted precise-wall admission: exact bool tokens, explicit witnessed context,
   validated inherited context and no session allocation on invalid inputs. */
{
  const fixed={wall_generator:"classic",wall_sequence:"inner wall/outer wall"};
  for(const flag of ["0","1"]){
    const {engine,calls}=mockedEngine();
    const manual={...fixed,precise_outer_wall:flag};
    await sliceMultiStlWithEngine(engine,items,null,manual,selected);
    assert.deepEqual(calls.find(c=>c.name==="applyProfile").value,
      {...selected.process.settings,...manual});
  }
  for(const bad of [0,1,true,false,null,["0"],"true","2"," 0","0\n"]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,
      {...fixed,precise_outer_wall:bad}),/native enum/);
    assert.equal(calls.length,0);
  }
  for(const context of [{},{wall_generator:"classic"},{wall_sequence:"inner wall/outer wall"},
    {...fixed,wall_generator:"arachne"},{...fixed,wall_sequence:"outer wall/inner wall"},
    {...fixed,wall_sequence:"inner-outer-inner wall"}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,
      {...context,precise_outer_wall:"0"}),/explicit classic/);
    assert.equal(calls.length,0);
  }
  const inherited={...selected,process:{settings:{...selected.process.settings,...fixed}}};
  const inheritedRun=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(inheritedRun.engine,items,null,
    {precise_outer_wall:"0"},inherited),/explicit classic/);
  assert.equal(inheritedRun.calls.length,0);
  const imported={...inherited,process:{settings:{...inherited.process.settings,precise_outer_wall:"0"}}};
  for(const [manual,expected] of [[null,"0"],[{...fixed,precise_outer_wall:"1"},"1"]]){
    const run=mockedEngine();
    await sliceMultiStlWithEngine(run.engine,items,null,manual,imported);
    assert.equal(run.calls.find(c=>c.name==="applyProfile").value.precise_outer_wall,expected);
  }
  for(const manual of [{wall_generator:"arachne"},{wall_sequence:"outer wall/inner wall"}]){
    const run=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(run.engine,items,null,manual,imported),/Effective precise_outer_wall/);
    assert.equal(run.calls.length,0);
  }
  const invalid={...imported,process:{settings:{...imported.process.settings,wall_generator:"arachne"}}};
  const rejected=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,fixed,invalid),/Inherited precise_outer_wall/);
  assert.equal(rejected.calls.length,0);
  console.log("PASS: precise-wall manual and inherited Classic InnerOuter context; invalid inputs fail before native session");
}

// Explicit native coBool must be forwarded exactly once, not injected into init.
{
  const key="align_infill_direction_to_model";
  for(const flag of ["0","1"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,{[key]:flag,infill_direction:"45"},selected);
    const applied=calls.filter(c=>c.name==="applyProfile");
    assert.equal(applied.length,1);
    assert.equal(applied[0].format,"orca.native-json");
    assert.equal(applied[0].value[key],flag);
    assert.equal(applied[0].value.infill_direction,"45");
    assert.ok(!Object.hasOwn(calls.find(c=>c.name==="init").value,key));
  }
  for(const bad of [0,1,true,false,null,["1"],"1\n","2"]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:bad}),/Unsupported native enum value/);
    assert.equal(calls.length,0);
  }
}

 // Inherited alignment must use the same native profile path. Manual
 // overrides take precedence, but cannot mask an invalid collection value.
{
  const key="align_infill_direction_to_model";
  const withFlag=flag=>({...selected,process:{settings:{...selected.process.settings,[key]:flag}}});
  for(const [inherited,manual,expected] of [["0",null,"0"],["1",null,"1"],["1",{[key]:"0"},"0"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,manual,withFlag(inherited));
    const applied=calls.filter(c=>c.name==="applyProfile");
    assert.equal(applied.length,1);
    assert.equal(applied[0].value[key],expected);
    assert.equal(applied[0].value.layer_height,selected.process.settings.layer_height);
    assert.ok(!Object.hasOwn(calls.find(c=>c.name==="init").value,key));
  }
  for(const bad of [0,true,null,["1"],"true","1\n"]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{[key]:"0"},withFlag(bad)),/Unsupported native enum value/);
    assert.equal(calls.length,0);
  }
}
console.log("PASS: inherited model alignment forwarding and manual precedence; invalid collection fails before allocation");


// Direct resolved collections must not opt in to support ON. Inherited OFF
// reaches both transport stages without synthesizing strategy or angle.
{
  const preset=(flag,extra={})=>({...selected,process:{settings:{
    ...selected.process.settings,enable_support:flag,...extra}}});
  for(const extra of [{},{support_threshold_angle:"30"}]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset("0",extra));
    const init=calls.find(c=>c.name==="init").value;
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(init.enable_support,"0");assert.equal(applied.enable_support,"0");
    assert.equal(init.support_type,undefined);assert.equal(applied.support_type,undefined);
    assert.equal(init.support_threshold_angle,extra.support_threshold_angle===undefined?undefined:30);
    assert.equal(applied.support_threshold_angle,extra.support_threshold_angle);
  }
  for(const flag of ["1",0,1,true,false,null,["0"],"0\n"]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{enable_support:"0"},preset(flag)),/Inherited enable_support/);
    assert.equal(calls.length,0);
  }
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,{enable_support:"1"},preset("0",{support_threshold_angle:"30"}));
  const init=calls.find(c=>c.name==="init").value;
  const applied=calls.find(c=>c.name==="applyProfile").value;
  assert.equal(init.enable_support,"1");assert.equal(applied.enable_support,"1");
  assert.equal(init.support_type,"normal(auto)");assert.equal(applied.support_type,"normal(auto)");
  assert.equal(init.support_threshold_angle,30);assert.equal(applied.support_threshold_angle,"30");
}
console.log("PASS: inherited OFF reaches init and native-json without invented strategy or threshold; ON remains manual");


{
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const off={enable_support:"0",support_type:"normal(auto)"};
  for(const [override,flag,type,style] of [[null,"0","normal(auto)",undefined],
    [{enable_support:"1"},"1","normal(auto)",undefined],
    [{enable_support:"0"},"0","normal(auto)",undefined],
    [{enable_support:"1",support_type:"tree(auto)"},"1","tree(auto)","default"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset(off));
    for(const name of ["init","applyProfile"]){
      const value=calls.find(c=>c.name===name).value;
      assert.equal(value.enable_support,flag);assert.equal(value.support_type,type);
      assert.equal(value.support_style,style);
      if(override===null)assert.equal(value.support_threshold_angle,undefined);
    }
  }
  for(const extra of [{support_type:"normal(auto)"},{enable_support:"0",support_type:"tree(auto)"},
    {enable_support:"0",support_type:["normal(auto)"]},{enable_support:"0",support_type:null}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(extra)),/Inherited support_type/);
    assert.equal(calls.length,0);
  }
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{support_type:"normal(auto)"},preset(off)),/Explicit support_type/);
  assert.equal(calls.length,0);
}
console.log("PASS: inherited normal-auto reaches native init/profile without enabling support or synthesizing style");

{
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const off={enable_support:"0",support_type:"normal(auto)",support_style:"default"};
  for(const [override,flag,type,style] of [[null,"0","normal(auto)","default"],
    [{enable_support:"1"},"1","normal(auto)","default"],
    [{enable_support:"1",support_type:"tree(auto)",support_style:"organic"},"1","tree(auto)","organic"]]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset(off));
    for(const name of ["init","applyProfile"]){
      const value=calls.find(c=>c.name===name).value;
      assert.equal(value.enable_support,flag);assert.equal(value.support_type,type);assert.equal(value.support_style,style);
      if(override===null)assert.equal(value.support_threshold_angle,undefined);
    }
  }
  for(const extra of [{support_style:"default"},{enable_support:"0",support_style:"default"},
    {...off,support_style:"grid"},{...off,support_style:["default"]},{...off,support_style:null}]){
    const {engine,calls}=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(extra)),/Inherited support_style/);
    assert.equal(calls.length,0);
  }
  const {engine,calls}=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,{enable_support:"1",support_type:"tree(auto)",support_style:"default"},preset(off)),/native enum/);
  assert.equal(calls.length,0);
}
console.log("PASS: collection-only default support style forwarded without implicit ON; manual tree style rules retained");


{
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const context={enable_support:"0",support_type:"normal(auto)",support_style:"default"};
  const expected={support_on_build_plate_only:"0",support_critical_regions_only:"0",support_remove_small_overhang:"1",bridge_no_support:"0",support_angle:"0",support_interface_loop_pattern:"0",independent_support_layer_height:"1",support_filament:"0",support_interface_filament:"0",support_interface_not_for_body:"1",raft_layers:"0",enforce_support_layers:"0",raft_contact_distance:"0.1",raft_expansion:"1.5",raft_first_layer_density:"90%",max_bridge_length:"10",tree_support_auto_brim:"1",tree_support_brim_width:"3",tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",tree_support_tip_diameter:"0.8",tree_support_top_rate:"30%",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_diameter:"2",tree_support_branch_angle:"45",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0"};
  for(const override of [null,{enable_support:"1"},{enable_support:"1",support_type:"tree(auto)",support_style:"organic"},{enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong"}]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,override,preset({...context,...expected}));
    const applied=calls.find(c=>c.name==="applyProfile").value;
    assert.equal(applied.enable_support,override?.enable_support??"0");
    for(const [key,value] of Object.entries(expected)){
      if(override?.enable_support==="1" && ["tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate","tree_support_branch_diameter_organic","tree_support_branch_distance_organic","tree_support_branch_diameter","tree_support_branch_angle","tree_support_branch_diameter_angle","tree_support_branch_distance","tree_support_wall_count"].includes(key))
        assert.ok(!Object.hasOwn(applied,key),`Dormant Organic default leaked into manual ON: ${key}`);
      else assert.equal(applied[key],value);
    }
  }
  // Explicit strong-tree controls may override dormant defaults; no borrowing.
  const manualStrong={enable_support:"1",support_type:"tree(auto)",support_style:"tree_strong",
    tree_support_branch_diameter:"5",tree_support_branch_angle:"40",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"2"};
  const strongRun=mockedEngine();
  await sliceMultiStlWithEngine(strongRun.engine,items,null,manualStrong,preset({...context,...expected}));
  for(const key of ["tree_support_branch_diameter","tree_support_branch_angle","tree_support_branch_diameter_angle","tree_support_branch_distance","tree_support_wall_count"]){
    assert.equal(strongRun.calls.find(c=>c.name==="applyProfile").value[key],manualStrong[key]);
    assert.ok(!Object.hasOwn(strongRun.calls.find(c=>c.name==="init").value,key));
    if(key==="tree_support_wall_count")continue;
    const partial={...manualStrong};delete partial[key];
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,partial,preset({...context,...expected})),/tree_support_/);
    assert.equal(rejected.calls.length,0);
  }
  // A complete witnessed manual tuple may override dormant settings, but an
  // incomplete manual tuple must not borrow missing controls from the preset.
  const manualOrganic={enable_support:"1",support_type:"tree(auto)",support_style:"organic",
    tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",
    tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",
    tree_support_tip_diameter:"0.6",tree_support_top_rate:"5%",
    support_interface_top_layers:"0",support_interface_bottom_layers:"0",
    support_base_pattern:"rectilinear",support_base_pattern_spacing:"2.5",support_line_width:"0.42"};
  const manualRun=mockedEngine();
  await sliceMultiStlWithEngine(manualRun.engine,items,null,manualOrganic,preset({...context,...expected}));
  const manualApplied=manualRun.calls.find(c=>c.name==="applyProfile").value;
  for(const key of ["tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate","tree_support_branch_diameter_organic","tree_support_branch_distance_organic"]){
    assert.equal(manualApplied[key],manualOrganic[key]);
    assert.ok(!Object.hasOwn(manualRun.calls.find(c=>c.name==="init").value,key));
  }
  for(const key of ["tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_branch_diameter_organic","tree_support_branch_distance_organic"]){
    const partial={...manualOrganic};delete partial[key];
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,partial,preset({...context,...expected})),/tree_support_/);
    assert.equal(rejected.calls.length,0);
  }
  for(const [key,value] of Object.entries(expected)){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,null,preset(context));
    assert.ok(!Object.hasOwn(calls.find(c=>c.name==="applyProfile").value,key));
    for(const extra of [{[key]:value},{...context,support_style:"grid",[key]:value},
      {...context,[key]:value==="0"?"1":"0"},{...context,[key]:[value]},{...context,[key]:Number(value)}]){
      const {engine,calls}=mockedEngine();
      await assert.rejects(()=>sliceMultiStlWithEngine(engine,items,null,null,preset(extra)),/Inherited support/);
      assert.equal(calls.length,0);
    }
    if(value.endsWith("%")){
      for(const bad of [value.slice(0,-1),"91%"]){
        const rejectedPercent=mockedEngine();
        await assert.rejects(()=>sliceMultiStlWithEngine(rejectedPercent.engine,items,null,null,preset({...context,[key]:bad})),/Inherited support/);
        assert.equal(rejectedPercent.calls.length,0);
      }
    }
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,{[key]:value},preset(context)));
    assert.equal(rejected.calls.length,0);
  }
}
console.log("PASS: inherited region/layout/material and raft defaults reach native-json only when explicitly supplied; manual parser unchanged");

{
  const expected={ironing_type:"no ironing",ironing_flow:"15%",ironing_spacing:"0.1",ironing_speed:"20",ironing_angle:"0",ironing_pattern:"rectilinear"};
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset(expected));
  const applied=calls.find(c=>c.name==="applyProfile").value;
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(expected)){
    assert.equal(applied[key],value);assert.ok(!Object.hasOwn(init,key));
    const bad=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,null,preset({...expected,[key]:[value]})),/Inherited ironing/);
    assert.equal(bad.calls.length,0);
    const manual=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(manual.engine,items,null,{[key]:value},preset(expected)),/Unsupported process setting/);
    assert.equal(manual.calls.length,0);
  }
  for(const extra of [{ironing_flow:"15%"},{...expected,ironing_type:"top"},{...expected,ironing_flow:"15"},{...expected,ironing_speed:"15"},{...expected,ironing_angle:"-1"},{...expected,ironing_pattern:"zig-zag"},{ironing_pattern:"rectilinear"}]){
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,null,preset(extra)),/Inherited ironing/);
    assert.equal(rejected.calls.length,0);
  }
}
console.log("PASS: collection-only disabled ironing transport; manual and invalid contexts rejected before allocation");

 
{
  const expected={spiral_mode:"0",spiral_mode_smooth:"0",spiral_mode_max_xy_smoothing:"200%"};
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset(expected));
  const applied=calls.find(c=>c.name==="applyProfile").value;
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(expected)){
    assert.equal(applied[key],value);assert.ok(!Object.hasOwn(init,key));
    const bad=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,null,preset({...expected,[key]:[value]})),/Inherited spiral/);
    assert.equal(bad.calls.length,0);
    const manual=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(manual.engine,items,null,{[key]:value},preset(expected)),/Unsupported process setting/);
    assert.equal(manual.calls.length,0);
  }
  for(const extra of [{spiral_mode_smooth:"0"},{...expected,spiral_mode:"1"},{...expected,spiral_mode_smooth:"1"},{...expected,spiral_mode_max_xy_smoothing:"200"}]){
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,null,preset(extra)),/Inherited spiral/);
    assert.equal(rejected.calls.length,0);
  }
}
console.log("PASS: collection-only spiral OFF transport; manual and invalid contexts rejected before allocation");

{
  const expected={make_overhang_printable:"0",make_overhang_printable_angle:"55",make_overhang_printable_hole_size:"0"};
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset(expected));
  const applied=calls.find(c=>c.name==="applyProfile").value;
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(expected)){
    assert.equal(applied[key],value);assert.ok(!Object.hasOwn(init,key));
    const bad=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,null,preset({...expected,[key]:[value]})),/Inherited overhang/);
    assert.equal(bad.calls.length,0);
    const manual=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(manual.engine,items,null,{[key]:value},preset(expected)),/Unsupported process setting/);
    assert.equal(manual.calls.length,0);
  }
  for(const extra of [{make_overhang_printable_angle:"55"},{...expected,make_overhang_printable:"1"},{...expected,make_overhang_printable_angle:"91"},{...expected,make_overhang_printable_hole_size:"1"}]){
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,null,preset(extra)),/Inherited overhang/);
    assert.equal(rejected.calls.length,0);
  }
}
console.log("PASS: collection-only overhang modification OFF transport and pre-allocation rejection");

{
  const expected={enable_prime_tower:"0",prime_tower_width:"60",prime_tower_brim_width:"3",prime_volume:"45",wipe_tower_bridging:"10",wipe_tower_cone_angle:"0",wipe_tower_extra_spacing:"100%",wipe_tower_no_sparse_layers:"0",wipe_tower_rotation_angle:"0",flush_into_infill:"0",flush_into_support:"1"};
  const preset=extra=>({...selected,process:{settings:{...selected.process.settings,...extra}}});
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset(expected));
  const applied=calls.find(c=>c.name==="applyProfile").value;
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(expected)){
    assert.equal(applied[key],value);assert.ok(!Object.hasOwn(init,key));
    const bad=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,null,preset({...expected,[key]:[value]})),/Inherited prime tower/);
    assert.equal(bad.calls.length,0);
    const manual=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(manual.engine,items,null,{[key]:value},preset(expected)),/Unsupported process setting/);
    assert.equal(manual.calls.length,0);
  }
  for(const extra of [{prime_tower_width:"60"},{...expected,enable_prime_tower:"1"},{...expected,prime_tower_width:"61"},{...expected,prime_volume:"46"},{...expected,prime_tower_brim_width:"-1"},{...expected,wipe_tower_extra_spacing:"100"},{...expected,wipe_tower_extra_spacing:"101%"},{...expected,wipe_tower_no_sparse_layers:"1"},{...expected,wipe_tower_cone_angle:"30"},{wipe_tower_bridging:"10"},{...expected,flush_into_infill:"1"},{...expected,flush_into_support:"0"},{flush_into_support:"1"}]){
    const rejected=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(rejected.engine,items,null,null,preset(extra)),/Inherited prime tower/);
    assert.equal(rejected.calls.length,0);
  }
}
console.log("PASS: collection-only prime tower OFF transport; manual/invalid values rejected before allocation");

// Preview attestation does not change the requested slice or infer a diameter.
{
  const withDiameter={...selected,filament:{settings:{...selected.filament.settings,filament_diameter:["2.85"]}}};
  const normal=mockedEngine(), enabled=mockedEngine();
  const off=await sliceMultiStlWithEngine(normal.engine,items,null,null,withDiameter);
  const on=await sliceMultiStlWithEngine(enabled.engine,items,null,null,withDiameter,{assumeSingleLinearE:true});
  assert.deepEqual(off.previewOptions,{});
  assert.deepEqual(on.previewOptions,{assumedLinearFilamentDiameterMm:2.85});
  assert.deepEqual(enabled.calls,normal.calls);
  for(const collection of [null,selected]){
    const {engine}=mockedEngine();
    const result=await sliceMultiStlWithEngine(engine,items,null,null,collection,{assumeSingleLinearE:true});
    assert.equal(result.previewOptions.assumedLinearFilamentDiameterMm,undefined);
  }
  const {engine}=mockedEngine();
  const nonBoolean=await sliceMultiStlWithEngine(engine,items,null,null,withDiameter,{assumeSingleLinearE:"true"});
  assert.equal(nonBoolean.previewOptions.assumedLinearFilamentDiameterMm,undefined);
}
console.log("PASS: explicit profile diameter preview attestation, default off, no inferred diameter or slice mutation");

for(const key of ["machine_min_extruding_rate","machine_min_travel_rate"]) {
  const preset=value=>({...selected,machine:{settings:{...selected.machine.settings,[key]:value}}});
  assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset("0,0"));
  assert.equal(calls.find(call=>call.name==="init").value[key],"0,0");
  for(const bad of ["0","0,1","1,0","-1,0","0,0,0","0,0\n",["0","0"],null,0]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,preset(bad)),/Invalid pinned zero minimum feedrate/);
    assert.deepEqual(invalid.calls,[]);
  }
}
console.log("PASS: zero minimum feedrate init boundary and rejection before session allocation");

 {
   for(const [key,value] of [["use_relative_e_distances","1"],["before_layer_change_gcode","G92 E0\n"]]){
     const preset={...selected,machine:{settings:{...selected.machine.settings,[key]:value}}};
     const invalid=mockedEngine();
     await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,preset),/Unsupported restricted machine init key/);
     assert.deepEqual(invalid.calls,[]);
   }
 }
 console.log("PASS: direct relative E and layer script input rejected before session allocation");

// Direct callers must pass the same atomic pair and context, before session allocation.
{
  const template=";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n";
  const pair={use_relative_e_distances:"1",before_layer_change_gcode:template};
  const envelope={gcode_flavor:"marlin",emit_machine_limits_to_gcode:"1"};
  for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting",
    ...["acceleration","speed","jerk"].flatMap(kind=>["x","y","z","e"].map(axis=>"machine_max_"+kind+"_"+axis))])
    envelope[key]=["1,2","1,2"];
  const preset=(settings,unsupported=[])=>({...selected,machine:{settings:{...selected.machine.settings,...settings},unsupported}});
  const good={...envelope,...pair};
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset(good));
  const init=calls.find(c=>c.name==="init").value;
  for(const [key,value] of Object.entries(pair))assert.equal(init[key],value);
  const invalid=[{...good,before_layer_change_gcode:template+"M104 S290\n"},
    {...good,use_relative_e_distances:0},{...good,gcode_flavor:"marlin2"},
    {...good,emit_machine_limits_to_gcode:"0"},{...good,layer_change_gcode:"G92 E0\n"}];
  for(const key of Object.keys(pair)){const missing={...good};delete missing[key];invalid.push(missing);}
  for(const settings of invalid){
    const bad=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,null,preset(settings)),/Unsupported restricted machine init key/);
    assert.deepEqual(bad.calls,[]);
  }
  const conflict=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(conflict.engine,items,null,null,preset(good,["before_layer_change_gcode"])),/Unsupported restricted machine init key/);
  assert.deepEqual(conflict.calls,[]);
}
console.log("PASS: fixed atomic relative E reset pair reaches session.init; arbitrary scripts and partial pairs rejected");

{
  const key="use_firmware_retraction";
  const preset=(value,unsupported=[])=>({...selected,machine:{
    settings:{...selected.machine.settings,[key]:value},unsupported}});
  assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset("0"));
  assert.equal(calls.find(c=>c.name==="init").value[key],"0");
  for(const value of ["1","false","0 ","0\n",0,false,["0"],null]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,preset(value)),/Invalid restricted firmware retraction/);
    assert.deepEqual(invalid.calls,[]);
  }
  const conflict=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(conflict.engine,items,null,null,preset("0",[key])),/Invalid restricted firmware retraction/);
  assert.deepEqual(conflict.calls,[]);
}
console.log("PASS: exact firmware retraction OFF wire; direct ON or invalid/conflicting input refused before allocation");

{
  const key="z_offset";
  const preset=(value,unsupported=[])=>({...selected,machine:{
    settings:{...selected.machine.settings,[key]:value},unsupported}});
  assert.equal(makeRestrictedInitConfig(selected)[key],undefined);
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,null,preset("0"));
  assert.equal(calls.find(c=>c.name==="init").value[key],"0");
  for(const value of ["0.1","-0.1","0.0","-0","0 ","0\n",0,false,["0"],null]){
    const invalid=mockedEngine();
    await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,null,preset(value)),/Invalid restricted neutral Z offset/);
    assert.deepEqual(invalid.calls,[]);
  }
  const conflict=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(conflict.engine,items,null,null,preset("0",[key])),/Invalid restricted neutral Z offset/);
  assert.deepEqual(conflict.calls,[]);
}
console.log("PASS: exact neutral Z offset wire; direct nonzero or invalid/conflicting input refused before allocation");

{
  const tokens={enable_overhang_speed:"1",overhang_1_4_speed:"0",
    overhang_2_4_speed:"50%",overhang_3_4_speed:"30%",overhang_4_4_speed:"10%"};
  const wire=Object.fromEntries(Object.entries(tokens).map(([k,v])=>[k,[v]]));
  const {engine,calls}=mockedEngine();
  await sliceMultiStlWithEngine(engine,items,null,tokens);
  assert.deepEqual(calls.find(c=>c.name==="applyProfile").value,wire);
  const bad=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(bad.engine,items,null,{overhang_1_4_speed:"0"}),/overhang/);
  assert.equal(bad.calls.length,0);
  console.log("PASS: exact overhang tuple reaches native-json unchanged; partial rejected before session");
}

// Native scalar forwarded without coercion, inherited value overridden explicitly.
for(const generator of ["classic","arachne"]){
  const preset={...selected,process:{settings:{...selected.process.settings,wall_generator:generator,detect_overhang_wall:"1"}}};
  for(const flag of [null,"0","1"]){
    const {engine,calls}=mockedEngine();
    await sliceMultiStlWithEngine(engine,items,null,flag===null?null:{detect_overhang_wall:flag},preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.detect_overhang_wall,flag??"1");
    assert.equal(applied.value.wall_generator,generator);
  }
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{detect_overhang_wall:["1"]},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: inherited and manual overhang detection wire; invalid vector refused before allocation");

// Preserve independent toggles through the restricted bridge; no implied detection.
for(const generator of ["classic","arachne"]){
  const preset={...selected,process:{settings:{...selected.process.settings,wall_generator:generator,detect_overhang_wall:"1",extra_perimeters_on_overhangs:"0"}}};
  for(const [detect,extra] of [[null,null],["1","1"],["0","1"],["0","0"]]){
    const {engine,calls}=mockedEngine();
    const overrides=detect===null?null:{detect_overhang_wall:detect,extra_perimeters_on_overhangs:extra};
    await sliceMultiStlWithEngine(engine,items,null,overrides,preset);
    const applied=calls.find(c=>c.name==="applyProfile");
    assert.equal(applied.format,"orca.native-json");
    assert.equal(applied.value.wall_generator,generator);
    assert.equal(applied.value.detect_overhang_wall,detect??"1");
    assert.equal(applied.value.extra_perimeters_on_overhangs,extra??"0");
  }
  const invalid=mockedEngine();
  await assert.rejects(()=>sliceMultiStlWithEngine(invalid.engine,items,null,{extra_perimeters_on_overhangs:["1"]},preset),/native enum/);
  assert.equal(invalid.calls.length,0);
}
console.log("PASS: inherited and manual extra-overhang wire; detection independent; invalid vector refused before allocation");
