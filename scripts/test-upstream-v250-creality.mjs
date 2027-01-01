import {inspectIndexedOrcaRestoreStages} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFlushSettings} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFilamentColors} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFilamentCount} from "./orca-vendor-index.mjs";
import {inspectOrcaNozzleVector} from "./orca-full-profile.mjs";
import {inspectIndexedOrcaSavedSelectionEvidence,inspectIndexedOrcaStrictSelectionEvidence,inspectIndexedOrcaSavedFilamentSlots} from "./orca-vendor-index.mjs";
import {inspectOrcaVendorFilamentAliasEvidence,inspectOrcaVendorLibraryExclusionEvidence} from "./orca-full-profile.mjs";
import {inspectOrcaPrinterCompatibilityEvidence,inspectOrcaProcessCompatibilityEvidence} from "./orca-full-profile.mjs";
// Assert actual pinned v2.5.0 Creality machine/process inheritance.
// Source files are downloaded by CI and remain on that runner.
import assert from "node:assert/strict";
import {argv} from "node:process";
import {resolveFullOrcaProfileFamily} from "./orca-full-profile.mjs";
import {inspectIndexedOrcaMachineDefaults,inspectIndexedOrcaInitialDefaultEvidence,resolveFullSparseIndexedFilament} from "./orca-vendor-index.mjs";
import {readFileSync} from "node:fs";
import {extractVendorProfileRecords} from "./orca-vendor-index.mjs";
import {resolveOrcaProfileFamily,resolveOrcaProfileCollection} from "./orca-profile-collection.mjs";

const fixture=JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"));
assert.equal(fixture.upstream_commit,"40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19");
assert.equal(fixture.vendor_index.name,"Creality");
const indexed=extractVendorProfileRecords(fixture.vendor_index,fixture.files);
assert.equal(indexed.records.length,6);
const machine=resolveOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
const process=resolveOrcaProfileFamily(indexed.records,"process","0.20mm Standard @Creality CR-10 0.4 nozzle");
assert.deepEqual(machine.chain,["fdm_machine_common","fdm_creality_common","Creality CR-10 0.4 nozzle"]);
assert.deepEqual(process.chain,["fdm_process_common","fdm_process_creality_common","0.20mm Standard @Creality CR-10 0.4 nozzle"]);
// Source-pinned root-cause witness for the native-only Z=0.28 mm
// deposition plane. The original full machine startup script stays CI-only;
// never forward or execute it in the restricted browser profile adapter.
const pinnedCr10Start=indexed.records.find(
  p=>p.name==="Creality CR-10 0.4 nozzle").machine_start_gcode;
assert.equal(typeof pinnedCr10Start,"string");
const startupCommands=pinnedCr10Start.split(/\r?\n/).map(
  line=>line.split(";")[0].trim());
for(const command of [
  "G1 X10.1 Y20 Z0.28 F5000.0",
  "G1 X10.1 Y145.0 Z0.28 F1500.0 E15",
  "G1 X10.4 Y145.0 Z0.28 F5000.0",
  "G1 X10.4 Y20 Z0.28 F1500.0 E30",
]){
  assert.ok(startupCommands.includes(command),
    "Pinned official CR-10 priming move missing: "+command);
}
assert.ok(machine.unsupported.includes("machine_start_gcode"),
  "Executable start G-code must remain excluded from restricted WASM forwarding");
console.log("PASS: pinned native CR-10 Z=0.28 prime lines explained; browser startup G-code excluded");
assert.equal(machine.settings.nozzle_diameter,"0.4");
assert.equal(machine.settings.printable_height,"400");
const extrudingCapKey="machine_max_acceleration_extruding";
const capSource=indexed.records.find(p=>p.name==="Creality CR-10 0.4 nozzle")[extrudingCapKey];
assert.equal(capSource.length,2);
assert.deepEqual(machine.settings[extrudingCapKey],capSource);
assert.ok(!machine.unsupported.includes(extrudingCapKey));
console.log("PASS: pinned CR-10 extruding acceleration cap retained verbatim");
const travelCapKey="machine_max_acceleration_travel";
const travelCapSource=indexed.records.find(p=>p.name==="Creality CR-10 0.4 nozzle")[travelCapKey];
assert.deepEqual(travelCapSource,["500,500","500,500"]);
assert.deepEqual(machine.settings[travelCapKey],travelCapSource);
assert.ok(!machine.unsupported.includes(travelCapKey));
console.log("PASS: pinned CR-10 travel acceleration cap retained verbatim");
const retractCapKey="machine_max_acceleration_retracting";
const retractCapSource=indexed.records.find(p=>p.name==="Creality CR-10 0.4 nozzle")[retractCapKey];
assert.deepEqual(retractCapSource,["500,1000","500,1000"]);
assert.deepEqual(machine.settings[retractCapKey],retractCapSource);
assert.ok(!machine.unsupported.includes(retractCapKey));
assert.ok(!machine.unsupported.includes("emit_machine_limits_to_gcode"));
console.log("PASS: pinned CR-10 retract acceleration cap retained; restricted emission gate supported");
const axisSource=indexed.records.find(p=>p.name==="Creality CR-10 0.4 nozzle");
assert.equal(axisSource.z_offset,"0");
assert.equal(machine.settings.z_offset,"0");
assert.ok(!machine.unsupported.includes("z_offset"));
console.log("PASS: pinned CR-10 exact neutral Z offset retained");
assert.equal(axisSource.use_firmware_retraction,"0");
assert.equal(machine.settings.use_firmware_retraction,"0");
assert.ok(!machine.unsupported.includes("use_firmware_retraction"));
console.log("PASS: explicit pinned CR-10 firmware retraction OFF retained");
// Source-pinned dependency: relative addressing must be paired with a layer reset.
// Only the exact fixed pair in the witnessed legacy Marlin context is forwarded.
assert.equal(axisSource.use_relative_e_distances,"1");
assert.equal(axisSource.before_layer_change_gcode,";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n");
for(const key of ["use_relative_e_distances","before_layer_change_gcode"]){
  assert.equal(machine.settings[key],axisSource[key]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: exact pinned CR-10 relative E and reset pair forwarded atomically");
for(const key of ["machine_min_extruding_rate","machine_min_travel_rate"]) {
  assert.equal(axisSource[key],"0,0");
  assert.equal(machine.settings[key],axisSource[key]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 explicit zero minimum feedrates retained verbatim");
for(const [key,expected] of Object.entries({
  machine_max_acceleration_x:"500,500",machine_max_acceleration_y:"500,500",
  machine_max_acceleration_z:"500,500",machine_max_acceleration_e:"5000,5000",
  machine_max_speed_x:"500,500",machine_max_speed_y:"500,500",
  machine_max_speed_z:"10,10",machine_max_speed_e:"50,60"
})){
  assert.deepEqual(axisSource[key],[expected,expected]);
  assert.deepEqual(machine.settings[key],axisSource[key]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: all eight pinned CR-10 axis envelope values retained verbatim");
for(const [key,expected] of Object.entries({
  machine_max_jerk_x:"10,8",machine_max_jerk_y:"10,8",
  machine_max_jerk_z:"0.4,0.4",machine_max_jerk_e:"5,5"
})){
  assert.deepEqual(axisSource[key],[expected,expected]);
  assert.deepEqual(machine.settings[key],axisSource[key]);
  assert.ok(!machine.unsupported.includes(key));
}
assert.ok(!machine.unsupported.includes("emit_machine_limits_to_gcode"));
console.log("PASS: all four pinned CR-10 jerk caps retained verbatim; restricted emission gate supported");
// No explicit JD in this pinned legacy Marlin chain: never synthesize a default.
for(const n of machine.chain)assert.equal(indexed.records.find(p=>p.name===n).machine_max_junction_deviation,undefined);
assert.equal(machine.settings.machine_max_junction_deviation,undefined);
console.log("PASS: pinned CR-10 chain contains no explicit junction deviation; no default forwarded");
assert.equal(process.settings.layer_height,"0.2");
// Official v2.5.0 CR-10 0.20mm child chooses the most extensive vertical
// shell infill mode. Without this setting solid/bridge area parity is not
// a controlled comparison, even if layer counts and thickness are equal.
const verticalModeChain=process.chain.map(name=>
  indexed.records.find(p=>p.name===name).ensure_vertical_shell_thickness);
assert.deepEqual(verticalModeChain,[undefined,undefined,"ensure_all"]);
assert.equal(process.settings.ensure_vertical_shell_thickness,"ensure_all");
// Real pinned v2.5.0 preset chain: top skin monotonicline -> monotonic,
// bottom monotonic in all three ancestors. Do not map either to internal solid.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).top_surface_pattern),
  [undefined,"monotonicline","monotonic"]);
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).bottom_surface_pattern),
  [undefined,"monotonic","monotonic"]);
assert.equal(process.settings.top_surface_pattern,"monotonic");
assert.equal(process.settings.bottom_surface_pattern,"monotonic");
assert.ok(!process.unsupported.includes("top_surface_pattern"));
assert.ok(!process.unsupported.includes("bottom_surface_pattern"));
console.log("PASS: official CR-10 independent top/bottom skin pattern inheritance");
assert.ok(!process.unsupported.includes("ensure_vertical_shell_thickness"));
console.log("PASS: pinned CR-10 vertical shell mode ensure_all resolved independently");
assert.equal(process.settings.wall_loops,"2");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").skirt_loops,"1",
  "Pinned Creality ancestor skirt count");
assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle").skirt_loops,"2",
  "Pinned CR-10 child overrides skirt count");
assert.equal(process.settings.skirt_loops,"2",
  "Official inherited skirt loops must reach bounded WASM adapter");
assert.ok(!process.unsupported.includes("skirt_loops"));
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").skirt_distance,"2",
  "Pinned Creality common skirt distance in mm");
assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle").skirt_distance,"2",
  "Pinned CR-10 child skirt distance in mm");
assert.equal(process.settings.skirt_distance,"2",
  "Official skirt_distance must reach bounded WASM adapter");
assert.ok(!process.unsupported.includes("skirt_distance"));
assert.deepEqual(process.chain.map(name=>indexed.records.find(p=>p.name===name).skirt_height),
  ["2","1","2"],"Pinned CR-10 skirt layer height inheritance");
assert.equal(process.settings.skirt_height,"2","Official skirt_height reaches restricted WASM bridge");
assert.ok(!process.unsupported.includes("skirt_height"));
assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle").skirt_speed,"20",
  "Pinned CR-10 child specifies an independent 20 mm/s skirt speed");
assert.equal(process.settings.skirt_speed,"20",
  "Official absolute skirt_speed must reach the restricted WASM test adapter");
assert.ok(!process.unsupported.includes("skirt_speed"));
assert.deepEqual(process.chain.map(name=>indexed.records.find(p=>p.name===name).infill_direction),
  ["45","45","45"],"Pinned native v2.5.0 CR-10 infill angle across process inheritance");
assert.equal(process.settings.infill_direction,"45",
  "Official infill_direction must reach the isolated WASM process adapter in degrees");
assert.ok(!process.unsupported.includes("infill_direction"));
// Directly pin native 0.20mm child bridge extrusion multiplier, not a speed.
assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle").bridge_flow,"0.95");
assert.equal(process.settings.bridge_flow,"0.95");
assert.ok(!process.unsupported.includes("bridge_flow"));
// Confirm the native child (not a guessed generic default) independently sets
// internal bridge flow to 1; bridge_flow in that same child remains 0.95.
const internalFlowChain=process.chain.map(name=>
  indexed.records.find(p=>p.name===name).internal_bridge_flow);
assert.deepEqual(internalFlowChain,[undefined,undefined,"1"]);
assert.equal(process.settings.internal_bridge_flow,"1");
assert.notEqual(process.settings.internal_bridge_flow,process.settings.bridge_flow);
assert.ok(!process.unsupported.includes("internal_bridge_flow"));
console.log("PASS: pinned v2.5.0 CR-10 internal-bridge flow is separate from external bridge flow");
assert.equal(process.settings.line_width,"0.42",
  "Official v2.5.0 CR-10 0.20mm process must provide absolute line width");
assert.ok(!process.unsupported.includes("line_width"),
  "Source-pinned absolute line width must be included in restricted process settings");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").initial_layer_line_width,"0.42",
  "Pinned base process first layer width is 0.42mm");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").initial_layer_line_width,"0.5",
  "Creality process ancestor overrides first layer width to 0.5mm");
assert.equal(process.settings.initial_layer_line_width,"0.5",
  "CR-10 0.20mm Standard must retain independent first-layer width");
assert.ok(!process.unsupported.includes("initial_layer_line_width"),
  "Initial-layer width must be forwarded as an explicit native setting");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").outer_wall_line_width,"0.4",
  "Official v2.5.0 common profile must contain native outer-wall width");
assert.equal(process.settings.outer_wall_line_width,"0.42",
  "Official v2.5.0 CR-10 0.20mm child must override outer-wall width independently");
assert.ok(!process.unsupported.includes("outer_wall_line_width"),
  "Supported native outer-wall width must not be classified as ignored");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").inner_wall_line_width,"0.45",
  "Official v2.5.0 common process defines native inner-wall width");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").inner_wall_line_width,"0.45",
  "Creality common process must preserve the independently inherited inner-wall width");
assert.equal(process.settings.inner_wall_line_width,"0.45",
  "Official v2.5.0 CR-10 0.20mm preset specifies 0.45 mm inner walls");
assert.ok(!process.unsupported.includes("inner_wall_line_width"),
  "Inner-wall line width must be forwarded as native setting");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").sparse_infill_line_width,"0.45",
  "Pinned common process must declare independent sparse-infill width");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").sparse_infill_line_width,"0.45",
  "Pinned Creality common process must carry sparse-infill width");
assert.equal(process.settings.sparse_infill_line_width,"0.45",
  "Official CR-10 0.20mm preset independently uses 0.45 mm sparse infill");
assert.ok(!process.unsupported.includes("sparse_infill_line_width"),
  "Native sparse-infill width must not be silently dropped");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").top_surface_line_width,"0.4");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").top_surface_line_width,"0.4");
assert.equal(process.settings.top_surface_line_width,"0.42",
  "Pinned CR-10 0.20mm child must override top-surface width to 0.42 mm");
assert.ok(!process.unsupported.includes("top_surface_line_width"));
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").internal_solid_infill_line_width,"0.45",
  "Source-pinned common process has 0.45mm internal solid infill");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").internal_solid_infill_line_width,"0.4",
  "Creality ancestor overrides the internal solid width to 0.4mm");
assert.equal(process.settings.internal_solid_infill_line_width,"0.45",
  "Pinned CR-10 0.20mm child restores independent internal solid width 0.45mm");
assert.ok(!process.unsupported.includes("internal_solid_infill_line_width"),
  "Internal solid infill width must reach the restricted WASM process adapter");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").sparse_infill_pattern,"crosshatch",
  "Source-pinned Creality ancestor must define exact native crosshatch token");
assert.equal(process.settings.sparse_infill_pattern,"grid",
  "CR-10 0.20mm child must override inherited crosshatch with grid");
assert.ok(!process.unsupported.includes("sparse_infill_pattern"),
  "Resolved native pattern must be forwarded rather than silently dropped");
// Source-pinned 0.20mm CR-10 child explicitly chooses monotonic for the
// INTERNAL SOLID area. Do not alias its setting to sparse or top surfaces.
const cr10Child=indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle");
assert.equal(cr10Child.internal_solid_infill_pattern,"monotonic");
assert.equal(process.settings.internal_solid_infill_pattern,"monotonic");
assert.equal(process.settings.sparse_infill_pattern,"grid");
assert.ok(!process.unsupported.includes("internal_solid_infill_pattern"));

assert.equal(indexed.records.find(p=>p.name==="fdm_process_common").initial_layer_speed,"20",
  "Pinned common process first-layer perimeter speed is 20mm/s");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common").initial_layer_speed,"15",
  "Creality common overrides first-layer perimeter speed to 15mm/s");
assert.equal(process.settings.initial_layer_speed,"15",
  "Pinned CR-10 standard preset inherits 15mm/s first-layer perimeter speed");
assert.ok(!process.unsupported.includes("initial_layer_speed"),
  "First-layer speed must reach the restricted process adapter");
// The pinned base common process has no explicit first-layer infill value;
// Creality common and CR-10 Standard both explicitly specify 20 mm/s.
assert.ok(!Object.hasOwn(indexed.records.find(p=>p.name==="fdm_process_common"),
  "initial_layer_infill_speed"),"Pinned base must not imply first-layer infill speed");
assert.equal(indexed.records.find(p=>p.name==="fdm_process_creality_common")
  .initial_layer_infill_speed,"20","Creality common first-layer infill speed");
assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle")
  .initial_layer_infill_speed,"20","CR-10 Standard first-layer infill speed");
assert.equal(process.settings.initial_layer_infill_speed,"20",
  "Pinned CR-10 first-layer infill must be independent of perimeter speed 15");
assert.ok(!process.unsupported.includes("initial_layer_infill_speed"),
  "Pinned first-layer infill speed must reach the restricted process adapter");

 // Exact native v2.5.0 CR-10 0.20mm settings from the pinned upstream
 // child/ancestor chain. These are independent absolute mm/s speeds,
 // never percent relative presets or replacements for shell/inner speeds.
for(const [key,speed] of Object.entries({
  sparse_infill_speed:"50",
  internal_solid_infill_speed:"50",
  top_surface_speed:"30",
  gap_infill_speed:"30",
  bridge_speed:"50",
})){
  assert.equal(process.settings[key],speed,"pinned Creality process "+key);
  assert.ok(!process.unsupported.includes(key),"supported speed must not appear as unsupported: "+key);
}

// Genuine pinned Creality v2.5.0 child also carries minimum shell thickness
// in mm; zero disables the bottom thickness floor, not bottom shell layers.
const pinnedShellChain=process.chain.map(name=>indexed.records.find(p=>p.name===name));
assert.deepEqual(pinnedShellChain.map(p=>p.top_shell_thickness),
  [undefined,'0.8','0.8']);
assert.deepEqual(pinnedShellChain.map(p=>p.bottom_shell_thickness),
  [undefined,'0','0']);
assert.equal(process.settings.top_shell_thickness,'0.8');
assert.equal(process.settings.bottom_shell_thickness,'0');
assert.ok(!process.unsupported.includes('top_shell_thickness'));
assert.ok(!process.unsupported.includes('bottom_shell_thickness'));
console.log('PASS: real source-pinned top 0.8 mm and disabled bottom 0 mm thickness forwarded independently');

// Pinned Orca v2.5.0 ships child overrides: 5 top and 4 bottom solid layers.
// These are tested native process keys, not inferred desktop GUI defaults.
assert.equal(process.settings.top_shell_layers,"5");
assert.equal(process.settings.bottom_shell_layers,"4");
assert.ok(!process.unsupported.includes("top_shell_layers"));
assert.ok(!process.unsupported.includes("bottom_shell_layers"));
assert.equal(process.settings.sparse_infill_density,"15");
assert.ok(process.compatible.includes("Creality CR-10 0.4 nozzle"));
assert.ok(machine.unsupported.length>10);
assert.ok(process.unsupported.length>10);
// Resolve one actual printer/process and the actual upstream Generic PLA
// library across TWO distinct vendor indexes. It is valid for a simple
// compatibility audit, not proof that all unsupported fields were applied.
const filamentFixture=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
const filamentIndexed=extractVendorProfileRecords(filamentFixture.vendor_index,filamentFixture.files);
const combined=resolveOrcaProfileCollection(
  [...indexed.records,...filamentIndexed.records],
  {
    machine:"Creality CR-10 0.4 nozzle",
    filament:"Generic PLA @System",
    process:"0.20mm Standard @Creality CR-10 0.4 nozzle",
  },
);
assert.equal(combined.machine.settings.nozzle_diameter,"0.4");
assert.equal(combined.filament.settings.nozzle_temperature,"220");
assert.equal(combined.process.settings.sparse_infill_density,"15");
assert.equal(combined.process.compatible.length,1);
assert.equal(combined.process.compatible[0],combined.machine.name);
console.log("PASS: combined actual CR-10 printer + generic PLA + 0.20mm process compatibility");
console.log("PASS: actual pinned CR-10 machine inheritance and 0.20mm process profile");
console.log("Real machine supported keys:",JSON.stringify(machine.settings));
console.log("Real process supported keys:",JSON.stringify(process.settings));
console.log("Unsupported real machine/process keys:",machine.unsupported.length,process.unsupported.length);

// Real pinned chain, not a synthetic test fixture: support is disabled and
// the three absolute support keys are only forwarded, not toolpath-verified.
for(const [key,expected] of Object.entries({
  support_line_width:['0.42','0.4','0.42'],
  support_speed:['40','150','30'],
  support_interface_speed:['80','80','30'],
})){
  assert.deepEqual(process.chain.map(name=>indexed.records.find(p=>p.name===name)[key]),
    expected,'Pinned official chain '+key);
  assert.equal(process.settings[key],expected[2]);
  assert.ok(!process.unsupported.includes(key));
}
assert.equal(process.record.enable_support,'0');
assert.equal(process.record.initial_layer_travel_speed,'50%');
assert.equal(process.settings.initial_layer_travel_speed,'50%',
  'Official CR-10 relative first-layer travel must remain 50% of travel_speed');
assert.ok(!process.unsupported.includes('initial_layer_travel_speed'),
  'Pinned relative first-layer travel now reaches bounded WASM adapter as a percent token');
console.log('PASS: pinned CR-10 support settings forwarded; support disabled and relative travel excluded');

 // The pinned source declares coPercent relative to inner_wall_line_width.
 // Native inheritance must preserve the exact child percent, not absolute mm.
assert.deepEqual(process.chain.map(name=>indexed.records.find(p=>p.name===name).infill_wall_overlap),
  ["25%","23%","30%"]);
assert.equal(process.settings.infill_wall_overlap,"30%");
assert.equal(combined.process.settings.infill_wall_overlap,"30%");
assert.ok(!process.unsupported.includes("infill_wall_overlap"));
console.log("PASS: actual pinned CR-10 infill/wall overlap 25% -> 23% -> 30%");

assert.equal(indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle").minimum_sparse_infill_area,"10");
assert.equal(process.settings.minimum_sparse_infill_area,"10");
assert.equal(combined.process.settings.minimum_sparse_infill_area,"10");
assert.ok(!process.unsupported.includes("minimum_sparse_infill_area"));
console.log("PASS: pinned CR-10 minimum sparse-infill threshold 10 square mm");

for(const [key,expected] of [["infill_anchor","400%"],["infill_anchor_max","20"]]){
  assert.equal(process.record[key],expected);
  assert.equal(process.settings[key],expected);
  assert.equal(combined.process.settings[key],expected);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 anchor length 400% and maximum 20 mm independently forwarded");

assert.equal(process.record.infill_combination,"0");
assert.equal(process.settings.infill_combination,"0");
assert.equal(combined.process.settings.infill_combination,"0");
assert.ok(!process.unsupported.includes("infill_combination"));
console.log("PASS: actual pinned CR-10 explicitly disables sparse infill combination");

// None of the three pinned CR-10 process records explicitly sets the cap.
// Do not manufacture the native 100% default in the collection adapter.
const combinationCapKey="infill_combination_max_layer_height";
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[combinationCapKey]),
  [undefined,undefined,undefined]);
assert.equal(process.settings[combinationCapKey],undefined);
assert.equal(combined.process.settings[combinationCapKey],undefined);
console.log("PASS: pinned CR-10 missing combination cap remains unset");

const bottomFlowKey="bottom_solid_infill_flow_ratio";
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[bottomFlowKey]),
  [undefined,undefined,"1"]);
assert.equal(process.settings[bottomFlowKey],"1");
assert.equal(combined.process.settings[bottomFlowKey],"1");
assert.ok(!process.unsupported.includes(bottomFlowKey));
const topFlowKey="top_solid_infill_flow_ratio";
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[topFlowKey]),
  [undefined,undefined,"1"]);
assert.deepEqual(process.settings[topFlowKey],["1"]);
assert.deepEqual(combined.process.settings[topFlowKey],["1"]);
assert.ok(!process.unsupported.includes(topFlowKey));
console.log("PASS: official CR-10 bottom scalar and one-slot top nozzle vector remain independent");

// Pinned CR-10 opts into classic thin-wall detection; keep exact bool.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).detect_thin_wall),["0","0","1"]);
assert.equal(process.settings.wall_generator,"classic");
assert.equal(process.settings.detect_thin_wall,"1");
assert.ok(!process.unsupported.includes("detect_thin_wall"));
console.log("PASS: pinned CR-10 classic thin-wall detection child override");

assert.equal(cr10Child.wall_sequence,"inner wall/outer wall");
assert.equal(process.settings.wall_sequence,"inner wall/outer wall");
assert.ok(!process.unsupported.includes("wall_sequence"));
console.log("PASS: pinned CR-10 explicit inner/outer wall sequence");

for(const [key,value] of Object.entries({only_one_wall_top:"1",only_one_wall_first_layer:"0"})){
  assert.equal(cr10Child[key],value);
  assert.equal(process.settings[key],value);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 top single wall on, first-layer single wall off");

assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).seam_position),
  ["nearest","aligned","aligned"],"Pinned v2.5.0 CR-10 seam position inheritance");
assert.equal(process.settings.seam_position,"aligned");
assert.ok(!process.unsupported.includes("seam_position"));
console.log("PASS: pinned CR-10 seam position reaches restricted process adapter");

for(const [key,chainValues] of Object.entries({
  retraction_length:[["5"],["5"],"0.8"],
  retraction_speed:[["60"],["60"],"40"],
  deretraction_speed:[["40"],["40"],"40"],
  retraction_minimum_travel:[["2"],["2"],"1"],
  retract_restart_extra:[["0"],["0"],"0"],
  z_hop:[["0"],["0.4"],"0.4"],
})){
  assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(machine.settings[key],[chainValues.at(-1)]);
  assert.deepEqual(combined.machine.settings[key],[chainValues.at(-1)]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 machine retraction length and independent speeds reach restricted collection");

assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n).z_hop_types),
  ["Normal Lift",undefined,"Auto Lift"]);
assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n).travel_slope),
  [undefined,undefined,"3"]);
for(const [key,value] of Object.entries({z_hop_types:["Auto Lift"],travel_slope:["3"]})){
  assert.deepEqual(machine.settings[key],value);
  assert.deepEqual(combined.machine.settings[key],value);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 Auto Lift and 3 degree traveling angle reach restricted collection");

for(const key of ["retract_lift_above","retract_lift_below"]){
  assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [undefined,undefined,"0"]);
  assert.deepEqual(machine.settings[key],["0"]);
  assert.deepEqual(combined.machine.settings[key],["0"]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 explicit zero Z-hop height gates reach restricted collection");

assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).enable_arc_fitting),
  [undefined,"0","0"]);
assert.equal(process.settings.enable_arc_fitting,"disabled");
assert.equal(combined.process.settings.enable_arc_fitting,"disabled");
assert.ok(!process.unsupported.includes("enable_arc_fitting"));
console.log("PASS: pinned CR-10 legacy arc-fitting 0 normalized to canonical disabled");

for(const [key,chainValues] of Object.entries({
  wipe:[["1"],["1"],"1"],
  wipe_distance:[undefined,undefined,"2"],
  retract_before_wipe:[["70%"],["70%"],"70%"],
})){
  assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(machine.settings[key],[chainValues.at(-1)]);
  assert.deepEqual(combined.machine.settings[key],[chainValues.at(-1)]);
  assert.ok(!machine.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 explicit wipe toggle, distance and retract-before-wipe percent");

// The pinned chain omits the option: preserve absence rather than inject a default.
assert.deepEqual(machine.chain.map(n=>indexed.records.find(p=>p.name===n).retract_after_wipe),[undefined,undefined,undefined]);
assert.equal(machine.settings.retract_after_wipe,undefined);
assert.equal(combined.machine.settings.retract_after_wipe,undefined);
console.log("PASS: pinned CR-10 omits retract_after_wipe; native default is not fabricated");

for(const [key,expected] of Object.entries({wipe_speed:"80%",role_based_wipe_speed:"1"})){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,expected]);
  assert.equal(process.settings[key],expected);
  assert.equal(combined.process.settings[key],expected);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 scalar wipe speed and role-based switch");

const reduceInfillRetractionKey="reduce_infill_retraction";
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[reduceInfillRetractionKey]),["0","1","1"]);
assert.equal(process.settings[reduceInfillRetractionKey],"1");
assert.equal(combined.process.settings[reduceInfillRetractionKey],"1");
assert.ok(!process.unsupported.includes(reduceInfillRetractionKey));
console.log("PASS: pinned CR-10 reduce-infill-retraction inheritance and forwarding");

for(const [key,expected] of Object.entries({detect_narrow_internal_solid_infill:"1",thick_bridges:"0",thick_internal_bridges:"1"})){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,expected]);
  assert.equal(process.settings[key],expected);
  assert.equal(combined.process.settings[key],expected);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 explicit narrow solid infill and external/internal thick bridge bools");

 for(const [key,value] of Object.entries({bridge_angle:"0",bridge_density:"100%"})){
   assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,value]);
   assert.equal(process.settings[key],value);
   assert.equal(combined.process.settings[key],value);
   assert.ok(!process.unsupported.includes(key));
 }
 console.log("PASS: pinned external bridge angle and density forwarded with native units");

for(const [key,chain] of Object.entries({
  default_acceleration:["10000","500","500"],travel_acceleration:[undefined,"700","500"],
  initial_layer_acceleration:[undefined,"500","500"],outer_wall_acceleration:[undefined,undefined,"500"],
  inner_wall_acceleration:[undefined,"500","500"],top_surface_acceleration:[undefined,"500","500"],
  bridge_acceleration:[undefined,undefined,"50%"],sparse_infill_acceleration:[undefined,undefined,"100%"],
  internal_solid_infill_acceleration:[undefined,undefined,"100%"]
})){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chain);
  assert.deepEqual(process.settings[key],[chain.at(-1)]);
  assert.deepEqual(combined.process.settings[key],[chain.at(-1)]);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: nine pinned CR-10 acceleration settings preserve native nozzle slots and units");

for(const key of ["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk"]){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"8"]);
  assert.deepEqual(process.settings[key],["8"]);
  assert.deepEqual(combined.process.settings[key],["8"]);
  assert.ok(!process.unsupported.includes(key));
}
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)["initial_layer_travel_jerk"]),[undefined,undefined,undefined]);
assert.equal(process.settings["initial_layer_travel_jerk"],undefined);
assert.equal(combined.process.settings["initial_layer_travel_jerk"],undefined);
console.log("PASS: seven real CR-10 jerk vectors forwarded; absent first-layer travel jerk not synthesized");

// The pinned legacy CR-10 chain has no explicit shaping options. The
// diagnostic bridge must preserve their absence through restricted forwarding.
for(const key of ["input_shaping_emit","input_shaping_type","input_shaping_freq_x","input_shaping_freq_y","input_shaping_damp_x","input_shaping_damp_y"]){
  for(const n of machine.chain)assert.equal(indexed.records.find(p=>p.name===n)[key],undefined);
  assert.equal(machine.settings[key],undefined);
}
assert.ok(!machine.unsupported.includes("emit_machine_limits_to_gcode"));
assert.equal(machine.settings.gcode_flavor,"marlin");
assert.equal(machine.settings.emit_machine_limits_to_gcode,"1");
assert.ok(!machine.unsupported.includes("gcode_flavor"));
assert.equal(combined.machine.settings.gcode_flavor,"marlin");
assert.equal(combined.machine.settings.emit_machine_limits_to_gcode,"1");
assert.ok(!combined.machine.unsupported.includes("gcode_flavor"));
assert.ok(!combined.machine.unsupported.includes("emit_machine_limits_to_gcode"));
console.log("PASS: pinned legacy CR-10 forwards atomic controls without synthesizing the seven absent values");

// Real pinned inherited amount and one-layer compensation are distinct scalars.
for(const [key,expected] of Object.entries({elefant_foot_compensation:"0.15",elefant_foot_compensation_layers:"1"})){
  assert.equal(cr10Child[key],expected);
  assert.equal(process.settings[key],expected);
  assert.equal(combined.process.settings[key],expected);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 restricted one-layer elephant-foot settings");

// All three pinned CR-10 process ancestors explicitly set contour and hole to
// zero. Both witnessed scalar keys are forwarded independently.
for(const key of ["xy_contour_compensation","xy_hole_compensation"])
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["0","0","0"]);
assert.equal(process.settings.xy_contour_compensation,"0");
assert.equal(combined.process.settings.xy_contour_compensation,"0");
assert.ok(!process.unsupported.includes("xy_contour_compensation"));
assert.equal(process.settings.xy_hole_compensation,"0");
assert.equal(combined.process.settings.xy_hole_compensation,"0");
assert.ok(!process.unsupported.includes("xy_hole_compensation"));
console.log("PASS: pinned CR-10 explicit zero contour and hole forwarded independently");

 // The pinned CR-10 child explicitly sets 10%; neither parent sets the key.
 assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).seam_gap),[undefined,undefined,"10%"]);
 assert.equal(process.settings.seam_gap,"10%");
 assert.equal(combined.process.settings.seam_gap,"10%");
 assert.ok(!process.unsupported.includes("seam_gap"));
 console.log("PASS: pinned CR-10 nozzle-relative seam gap retained verbatim");

// Pinned child scalar tokens retain exact units as explicit native nozzle slots.
for(const [key,value] of Object.entries({small_perimeter_speed:"50%",small_perimeter_threshold:"0"})){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,value]);
  assert.deepEqual(process.settings[key],[value]);
  assert.deepEqual(combined.process.settings[key],[value]);
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 small perimeter speed and zero radius retained");

{
  const key="top_bottom_infill_wall_overlap";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,undefined]);
  assert.equal(process.settings[key],undefined);
  assert.equal(combined.process.settings[key],undefined);
}


// The pinned selected CR-10 chain omits both keys. Do not synthesize -1.
for(const key of ["top_layer_direction","bottom_layer_direction"]){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,undefined]);
  assert.equal(process.settings[key],undefined);
  assert.equal(combined.process.settings[key],undefined);
}
console.log("PASS: pinned CR-10 fixed skin directions omitted without default synthesis");

// No invented default for normal solid infill angle in the selected chain.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).solid_infill_direction),[undefined,undefined,undefined]);
assert.equal(process.settings.solid_infill_direction,undefined);
assert.equal(combined.process.settings.solid_infill_direction,undefined);

// Pinned selected source chain omits this native string; do not synthesize it.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).solid_infill_rotate_template),[undefined,undefined,undefined]);
assert.equal(process.settings.solid_infill_rotate_template,undefined);
assert.equal(combined.process.settings.solid_infill_rotate_template,undefined);

assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).sparse_infill_rotate_template),[undefined,undefined,undefined]);
assert.equal(process.settings.sparse_infill_rotate_template,undefined);
assert.equal(combined.process.settings.sparse_infill_rotate_template,undefined);

{
  const key="print_flow_ratio";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"1"]);
  assert.equal(process.settings[key],"1");
  assert.equal(combined.process.settings[key],"1");
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 object flow scalar explicitly forwarded");

{
  const key="brim_width";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["5","5","5"]);
  assert.equal(process.settings[key],"5");
  assert.equal(combined.process.settings[key],"5");
  assert.ok(!process.unsupported.includes(key));
  assert.equal(process.settings.brim_type,"auto_brim");
  assert.equal(combined.process.settings.brim_type,"auto_brim");
  assert.ok(!process.unsupported.includes("brim_type"));
}
console.log("PASS: pinned CR-10 brim width and auto type explicitly forwarded");

{
  const key="brim_object_gap";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,"0.1","0.2"]);
  assert.equal(process.settings[key],"0.2");
  assert.equal(combined.process.settings[key],"0.2");
  assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 brim gap explicitly forwarded");

{
  const key="brim_ears_max_angle";
  const source=process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]).filter(v=>v!==undefined).at(-1);
  if(source===undefined){assert.equal(process.settings[key],undefined);assert.equal(combined.process.settings[key],undefined);}
  else {assert.equal(process.settings[key],String(Number(source)));assert.equal(combined.process.settings[key],String(Number(source)));assert.ok(!process.unsupported.includes(key));}
}
console.log("PASS: pinned CR-10 mouse-ear angle presence/absence retained");

{
  const key="brim_flow_ratio";
  const source=process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]).filter(v=>v!==undefined).at(-1);
  // The pinned selected chain omits this key. Do not synthesize the native default.
  assert.equal(source,undefined);
  assert.equal(process.settings[key],undefined);
  assert.equal(combined.process.settings[key],undefined);
}
console.log("PASS: pinned CR-10 brim flow absence retained");

for(const key of ["first_layer_flow_ratio","set_other_flow_ratios"]){
  const source=process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]).filter(v=>v!==undefined).at(-1);
  if(source===undefined){
    assert.equal(process.settings[key],undefined);assert.equal(combined.process.settings[key],undefined);
  }else{
    const expected=key==="first_layer_flow_ratio"?String(Number(source)):source;
    assert.equal(process.settings[key],expected);assert.equal(combined.process.settings[key],expected);
    assert.ok(!process.unsupported.includes(key));
  }
}
console.log("PASS: pinned first-layer ratio and master switch source presence/absence");

for(const key of ["outer_wall_flow_ratio","inner_wall_flow_ratio","sparse_infill_flow_ratio","internal_solid_infill_flow_ratio","gap_fill_flow_ratio","overhang_flow_ratio","support_flow_ratio","support_interface_flow_ratio"]){
  const source=process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]).filter(v=>v!==undefined).at(-1);
  if(source===undefined){
    assert.equal(process.settings[key],undefined);assert.equal(combined.process.settings[key],undefined);
  }else{
    assert.equal(process.settings[key],String(Number(source)));assert.equal(combined.process.settings[key],String(Number(source)));
    assert.ok(!process.unsupported.includes(key));
  }
}
console.log("PASS: pinned role flow source presence/absence");


// Pinned common, vendor and CR-10 child all serialize 30 degrees with support off.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).support_threshold_angle),["30","30","30"]);
assert.equal(process.settings.support_threshold_angle,"30");
assert.equal(combined.process.settings.support_threshold_angle,"30");
assert.ok(!process.unsupported.includes("support_threshold_angle"));
assert.equal(process.settings.enable_support,"0","Explicit pinned OFF must not opt in to support generation");
console.log("PASS: pinned CR-10 positive support threshold retained without implicit support toggle");

// None of these pinned records serializes overlap; never synthesize a default.
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).support_threshold_overlap),[undefined,undefined,undefined]);
assert.equal(process.settings.support_threshold_overlap,undefined);
assert.equal(combined.process.settings.support_threshold_overlap,undefined);
console.log("PASS: pinned CR-10 omitted support overlap remains absent");

for(const [key,chain] of [
  ["support_base_pattern_spacing",["2","2.5","2.5"]],
  ["support_interface_spacing",["0","0.5","0.5"]]
]){
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chain);
  assert.equal(process.settings[key],chain.at(-1));
  assert.equal(combined.process.settings[key],chain.at(-1));
  assert.ok(!process.unsupported.includes(key));
}
assert.equal(process.settings.enable_support,"0");
console.log("PASS: pinned CR-10 support spacing chain including common solid interface zero");

{
  const key="support_interface_top_layers",bottom="support_interface_bottom_layers";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["2","2","2"]);
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[bottom]),[undefined,"2","2"]);
  assert.equal(process.settings[key],"2");assert.equal(combined.process.settings[key],"2");
  assert.ok(!process.unsupported.includes(key));assert.ok(!process.unsupported.includes(bottom));
  assert.equal(process.settings[bottom],"2");assert.equal(combined.process.settings[bottom],"2");
  assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 top and bottom interface counts 2");

{
  const key="support_bottom_interface_spacing";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"0.5"]);
  assert.equal(process.settings[key],"0.5");assert.equal(combined.process.settings[key],"0.5");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 explicitly specified bottom interface spacing; parents omit it");

{
  const key="support_base_pattern";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["rectilinear","rectilinear","rectilinear"]);
  assert.equal(process.settings[key],"rectilinear");assert.equal(combined.process.settings[key],"rectilinear");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 normal support base pattern retained");

{
  const key="support_interface_pattern";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"auto"]);
  assert.equal(process.settings[key],"auto");assert.equal(combined.process.settings[key],"auto");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 explicit auto support interface pattern; parents omit it");

{
  const key="support_bottom_z_distance";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"0.2"]);
  assert.equal(process.settings[key],"0.2");assert.equal(combined.process.settings[key],"0.2");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 positive bottom Z distance retained; parents omit it");

{
  const key="support_top_z_distance";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["0.15","0.2","0.2"]);
  assert.equal(process.settings[key],"0.2");assert.equal(combined.process.settings[key],"0.2");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 effective top Z distance .2 shadows common .15");

{
  const key="support_object_xy_distance";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),["0.5","0.35","0.35"]);
  assert.equal(process.settings[key],"0.35");assert.equal(combined.process.settings[key],"0.35");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
  // The pinned chain omits this key; do not synthesize the native default.
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).support_object_first_layer_gap),[undefined,undefined,undefined]);
  assert.equal(process.settings.support_object_first_layer_gap,undefined);
  assert.equal(combined.process.settings.support_object_first_layer_gap,undefined);
}
console.log("PASS: pinned CR-10 effective normal support XY clearance .35; no first-layer inference");

{
  const key="raft_first_layer_expansion";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"2"]);
  assert.equal(process.settings[key],"2");assert.equal(combined.process.settings[key],"2");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 explicit first-layer expansion 2 mm; no support inference");

{
  const key="support_expansion";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,"0"]);
  assert.equal(process.settings[key],"0");assert.equal(combined.process.settings[key],"0");
  assert.ok(!process.unsupported.includes(key));assert.equal(process.settings.enable_support,"0");
}
console.log("PASS: pinned CR-10 explicit zero normal support expansion; no support inference");

 // The actual pinned CR-10 process chain omits this coBool. Do not insert
 // its native default into the restricted adapter or change existing slices.
{
  const key="align_infill_direction_to_model";
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [undefined,undefined,undefined]);
  for(const p of [process,combined.process]){
    assert.ok(!Object.hasOwn(p.settings,key));
    assert.ok(!p.unsupported.includes(key));
  }
}
console.log("PASS: pinned CR-10 process chain omits model alignment; no synthesized setting");

// Actual pinned child carries the witnessed switch and both context fields.
{
  const key="precise_outer_wall";
  const child=indexed.records.find(p=>p.name==="0.20mm Standard @Creality CR-10 0.4 nozzle");
  assert.equal(child[key],"0");assert.equal(child.wall_generator,"classic");
  assert.equal(child.wall_sequence,"inner wall/outer wall");
  assert.equal(process.settings[key],"0");assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: pinned CR-10 precise-wall OFF in explicit Classic InnerOuter context");

assert.equal(process.record.enable_support,"0");
assert.equal(process.settings.enable_support,"0");
assert.equal(combined.process.settings.enable_support,"0");
assert.ok(!process.unsupported.includes("enable_support"));
console.log("PASS: pinned CR-10 explicit support OFF, no automatic support opt-in");

assert.equal(process.record.support_type,"normal(auto)");
assert.equal(process.settings.support_type,"normal(auto)");
assert.equal(combined.process.settings.support_type,"normal(auto)");
assert.ok(!process.unsupported.includes("support_type"));
console.log("PASS: pinned CR-10 explicit normal-auto strategy in support OFF context");

assert.equal(process.record.support_style,"default");
assert.equal(process.settings.support_style,"default");
assert.equal(combined.process.settings.support_style,"default");
assert.ok(!process.unsupported.includes("support_style"));
console.log("PASS: pinned CR-10 explicit default support style in OFF normal-auto context");


for(const [key,value] of Object.entries({support_on_build_plate_only:"0",support_critical_regions_only:"0",support_remove_small_overhang:"1",bridge_no_support:"0",support_angle:"0",support_interface_loop_pattern:"0",independent_support_layer_height:"1",support_filament:"0",support_interface_filament:"0",support_interface_not_for_body:"1",raft_layers:"0",enforce_support_layers:"0",raft_contact_distance:"0.1",raft_expansion:"1.5",raft_first_layer_density:"90%",max_bridge_length:"10",tree_support_auto_brim:"1",tree_support_brim_width:"3",tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",tree_support_tip_diameter:"0.8",tree_support_top_rate:"30%",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_diameter:"2",tree_support_branch_angle:"45",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0"})){
  assert.equal(process.record[key],value);assert.equal(process.settings[key],value);
  assert.equal(combined.process.settings[key],value);assert.ok(!process.unsupported.includes(key));
}
console.log("PASS: twenty-nine explicit pinned CR-10 support region/layout/material and raft defaults in OFF normal-auto default-style context");

for(const [key,value] of Object.entries({ironing_type:"no ironing",ironing_flow:"15%",ironing_spacing:"0.1",ironing_speed:"20"})){
  assert.equal(process.record[key],value);
  assert.equal(process.settings[key],value);
  assert.equal(combined.process.settings[key],value);
  assert.ok(!process.unsupported.includes(key));
}
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).ironing_speed),[undefined,"15","20"]);
console.log("PASS: pinned CR-10 disabled ironing tokens, including child speed precedence");
for(const [key,raw,canonical] of [["ironing_angle","-1","0"],["ironing_pattern","zig-zag","rectilinear"]]){
  assert.equal(process.record[key],raw);
  assert.equal(process.settings[key],canonical);
  assert.equal(combined.process.settings[key],canonical);
  assert.ok(!process.unsupported.includes(key));
}
assert.ok(process.unsupported.includes("ironing_support_layer"),"Unverified legacy support ironing key remains unsupported");
console.log("PASS: pinned CR-10 legacy ironing angle and pattern canonicalized only in disabled ironing context");

 
for(const [key,value] of Object.entries({spiral_mode:"0",spiral_mode_smooth:"0",spiral_mode_max_xy_smoothing:"200%"})){
  assert.equal(process.record[key],value);
  assert.equal(process.settings[key],value);
  assert.equal(combined.process.settings[key],value);
  assert.ok(!process.unsupported.includes(key));
}
assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n).spiral_mode),["0","0","0"]);
console.log("PASS: pinned CR-10 spiral OFF and dormant smoothing tokens");

for(const [key,value] of Object.entries({make_overhang_printable:"0",make_overhang_printable_angle:"55",make_overhang_printable_hole_size:"0"})){
  assert.equal(process.record[key],value);
  assert.equal(process.settings[key],value);
  assert.equal(combined.process.settings[key],value);
  assert.ok(!process.unsupported.includes(key));
  assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),[undefined,undefined,value]);
}
console.log("PASS: pinned CR-10 overhang modification OFF and dormant angle/hole area");

for(const [key,value] of Object.entries({enable_prime_tower:"0",prime_tower_width:"60",prime_tower_brim_width:"3",prime_volume:"45",wipe_tower_bridging:"10",wipe_tower_cone_angle:"0",wipe_tower_extra_spacing:"100%",wipe_tower_no_sparse_layers:"0",wipe_tower_rotation_angle:"0",flush_into_infill:"0",flush_into_support:"1"})){
  assert.equal(process.record[key],value);
  assert.equal(process.settings[key],value);
  assert.equal(combined.process.settings[key],value);
  assert.ok(!process.unsupported.includes(key));
}
for(const [key,expected] of Object.entries({
  enable_prime_tower:["1","1","0"],prime_tower_width:["60","60","60"],
  prime_tower_brim_width:[undefined,undefined,"3"],prime_volume:[undefined,undefined,"45"],
  wipe_tower_bridging:[undefined,undefined,"10"],wipe_tower_cone_angle:[undefined,undefined,"0"],
  wipe_tower_extra_spacing:[undefined,undefined,"100%"],wipe_tower_no_sparse_layers:[undefined,"0","0"],
  wipe_tower_rotation_angle:[undefined,undefined,"0"],
  flush_into_infill:[undefined,undefined,"0"],flush_into_support:[undefined,undefined,"1"]
}))assert.deepEqual(process.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),expected);
assert.equal(process.record.flush_into_objects,"0");
assert.ok(process.unsupported.includes("flush_into_objects"),"Per-object flush must remain outside the restricted global process adapter");
console.log("PASS: pinned CR-10 explicitly disables prime tower despite enabled ancestors; global dormant flush tokens retained");


// The source-pinned CR-10 machine explicitly prefers CR-PLA, not the
// generic PLA fixture. The fixture index is partial, so absence is not
// evidence that the real vendor has no such filament.
{
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const defaults=inspectIndexedOrcaMachineDefaults(full,[fixture.vendor_index]);
  assert.equal(defaults.process.name,"0.20mm Standard @Creality CR-10 0.4 nozzle");
  assert.equal(defaults.process.status,"indexed");
  assert.equal(defaults.processSource,full.name);
  assert.deepEqual(defaults.filaments.map(f=>[f.name,f.status]),[["CR-PLA @CR-10-all","not-in-supplied-indices"]]);
  assert.equal(defaults.filamentSource,full.name);
  assert.equal(defaults.usableForPrinting,false);
  console.log("PASS: pinned CR-10 default process indexed; declared CR-PLA absent from partial fixture, no generic substitution");
}


// Opt-in source-pinned witness for the actual default, independently of the
// existing Generic PLA diagnostic. Local vendor ancestors take precedence;
// no native preset selection, executable G-code or WASM settings application.
if(argv.includes("--creality-default-filament")) {
  const input=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  assert.equal(input.upstream_commit,fixture.upstream_commit);
  assert.equal(input.vendor_index.name,fixture.vendor_index.name);
  assert.equal(input.vendor_index.version,fixture.vendor_index.version);
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:input.vendor_index.filament_list};
  const defaults=inspectIndexedOrcaMachineDefaults(full,[combined]);
  assert.equal(defaults.filaments.length,1);
  const reference=defaults.filaments[0];
  assert.equal(reference.status,"indexed");
  assert.equal(reference.name,"CR-PLA @CR-10-all");
  const material=resolveFullSparseIndexedFilament({index:input.vendor_index,files:input.files},null,reference.name);
  assert.deepEqual(material.chain,["fdm_filament_common","fdm_filament_pla","CR-PLA @CR-10-all"]);
  assert.ok(material.sourceChain.every(item=>item.vendor==="Creality"));
  assert.deepEqual(material.settings.compatible_printers,[full.name]);
  assert.deepEqual(material.settings.nozzle_temperature,["200"]);
  assert.deepEqual(material.settings.hot_plate_temp,["60"]);
  assert.deepEqual(material.settings.filament_type,["PLA"]);
  assert.deepEqual(material.settings.filament_retraction_length,["nil"]);
  assert.equal(material.sourceIdentityByKey.nozzle_temperature.name,reference.name);
  assert.equal(material.sourceIdentityByKey.hot_plate_temp.name,"fdm_filament_pla");
  assert.equal(material.sourceIdentityByKey.filament_type.name,"fdm_filament_pla");
  assert.equal(material.usableForPrinting,false);
  const standard=resolveFullOrcaProfileFamily(indexed.records,"process",defaults.process.name);
  for(const preset of [standard,material]){
    const evidence=inspectOrcaPrinterCompatibilityEvidence(full,preset);
    assert.equal(evidence.listState,"exact-name-listed");
    assert.equal(evidence.immediateParent,"fdm_creality_common");
    assert.equal(evidence.immediateParentListState,"immediate-parent-not-listed");
    assert.deepEqual(evidence.declaredNames,[full.name]);
    assert.equal(evidence.listSource,preset.name);
    assert.equal(evidence.requiresNativeCompatibilityResolution,true);
    assert.equal(evidence.usableForPrinting,false);
  }
  const processEvidence=inspectOrcaProcessCompatibilityEvidence(standard,material);
  assert.equal(processEvidence.listState,"missing");
  assert.equal(processEvidence.conditionState,"missing");
  assert.equal(processEvidence.listSource,null);
  assert.equal(processEvidence.conditionSource,null);
  assert.equal(processEvidence.requiresNativeCompatibilityResolution,true);
  assert.equal(processEvidence.usableForPrinting,false);
  console.log("PASS: pinned CR-PLA chain has no explicit compatible_prints declaration or condition; no compatibility promotion");
  console.log("PASS: pinned declared CR-10 process and CR-PLA both explicitly list the same machine; native resolution still required");
  console.log("PASS: pinned CR-10 declared CR-PLA local three-level chain; inherited and overridden tokens verified");
}


// Pinned source-only alias witness for the two independently fetched chains.
// These different logical names must not be treated as a shadowing pair.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const generic=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
  assert.equal(local.upstream_commit,fixture.upstream_commit);
  assert.equal(generic.upstream_commit,fixture.upstream_commit);
  for(const [input,name,expected] of [
    [local,"CR-PLA @CR-10-all","CR-PLA"],
    [generic,"Generic PLA @System","Generic PLA"]
  ]){
    const evidence=inspectOrcaVendorFilamentAliasEvidence(Object.values(input.files),name);
    assert.equal(evidence.candidateAlias,expected);
    assert.equal(evidence.basis,"name-prefix");
    assert.equal(evidence.requiresNativeAliasResolution,true);
    assert.equal(evidence.usableForPrinting,false);
  }
  console.log("PASS: pinned CR-PLA and Generic PLA have distinct offline alias candidates; no runtime selection");
}


// Compose actual independently pinned vendor chains. Different aliases
// must not cause a false exclusion even if CR-PLA lists this machine.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const generic=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
  assert.equal(local.upstream_commit,fixture.upstream_commit);
  assert.equal(generic.upstream_commit,fixture.upstream_commit);
  assert.equal(local.vendor_index.name,"Creality");
  assert.equal(generic.vendor_index.name,"OrcaFilamentLibrary");
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const source=(input,selected)=>({vendor:input.vendor_index.name,records:Object.values(input.files),selected});
  const result=inspectOrcaVendorLibraryExclusionEvidence(full,
    source(generic,"Generic PLA @System"),[source(local,"CR-PLA @CR-10-all")]);
  assert.equal(result.state,"no-exclusion-in-supplied-peers");
  assert.deepEqual(result.excludedNames,[]);
  assert.equal(result.aliasEvidence.candidateAlias,"Generic PLA");
  assert.equal(result.peerAliasEvidence[0].candidateAlias,"CR-PLA");
  assert.equal(result.requiresCompleteInstalledCollection,true);
  assert.equal(result.requiresNativeAliasResolution,true);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-PLA does not shadow Generic PLA in supplied chains; installed collection still required");
}


// Positive source-pinned exclusion witness; the same exact vendor peer
// must not exclude the generic preset for the independent CR-10 machine.
// Preset.cpp:4432-4466, PresetBundle.cpp:7938-7947. Offline evidence only.
if(argv.includes("--creality-default-filament")) {
  const input=JSON.parse(readFileSync("upstream-v250-creality-exclusion-fixture.json","utf8"));
  const generic=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
  assert.equal(input.upstream_commit,fixture.upstream_commit);
  assert.equal(generic.upstream_commit,fixture.upstream_commit);
  assert.equal(input.vendor_index.name,"Creality");
  assert.equal(generic.vendor_index.name,"OrcaFilamentLibrary");
  const records=extractVendorProfileRecords(input.vendor_index,input.files).records;
  const machineName="Creality Ender-5 Max 0.4 nozzle";
  const peerName="Generic PLA @Creality Ender-5Max-all";
  const ender=resolveFullOrcaProfileFamily(records,"machine",machineName);
  const peer=resolveFullOrcaProfileFamily(records,"filament",peerName);
  assert.deepEqual(ender.chain,["fdm_machine_common","fdm_creality_common",machineName]);
  assert.deepEqual(peer.chain,["fdm_filament_common",peerName]);
  assert.deepEqual(peer.settings.compatible_printers,[machineName]);
  const target={vendor:generic.vendor_index.name,records:Object.values(generic.files),selected:"Generic PLA @System"};
  const local={vendor:input.vendor_index.name,records,selected:peerName};
  const result=inspectOrcaVendorLibraryExclusionEvidence(ender,target,[local]);
  assert.equal(result.state,"exclusion-witness");
  assert.equal(result.aliasEvidence.candidateAlias,"Generic PLA");
  assert.equal(result.peerAliasEvidence[0].candidateAlias,"Generic PLA");
  assert.equal(result.exactNameExcluded,true);
  assert.equal(result.immediateParentExcluded,false);
  assert.deepEqual(result.excludedNames,[machineName]);
  assert.deepEqual(result.witnesses,[{vendor:"Creality",profile:peerName,listSource:peerName,declaredNames:[machineName]}]);
  assert.equal(result.requiresCompleteInstalledCollection,true);
  assert.equal(result.requiresNativeAliasResolution,true);
  assert.equal(result.usableForPrinting,false);
  const cr10=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const control=inspectOrcaVendorLibraryExclusionEvidence(cr10,target,[local]);
  assert.equal(control.state,"no-exclusion-in-supplied-peers");
  assert.equal(control.exactNameExcluded,false);
  assert.equal(control.immediateParentExcluded,false);
  assert.deepEqual(control.excludedNames,[machineName]);
  assert.equal(control.usableForPrinting,false);
  console.log("PASS: pinned same-alias Ender-5 Max Generic PLA exclusion witness; CR-10 negative control; no runtime selection");
}


// Connect actual default reference identities to the existing pinned CR-10
// process and CR-PLA chains, without selecting a runtime preset.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  assert.equal(local.upstream_commit,fixture.upstream_commit);
  const machine=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const processFiles=Object.fromEntries(Object.entries(fixture.files).filter(([path])=>path.startsWith("process/")));
  const result=inspectIndexedOrcaInitialDefaultEvidence(machine,[combined],{
    process:{index:fixture.vendor_index,files:processFiles},
    filament:{index:local.vendor_index,files:local.files}
  });
  assert.equal(result.initialFilamentReference.name,"CR-PLA @CR-10-all");
  assert.equal(result.processPrinterEvidence.listState,"exact-name-listed");
  assert.equal(result.filamentPrinterEvidence.listState,"exact-name-listed");
  assert.equal(result.filamentProcessEvidence.listState,"missing");
  assert.equal(result.requiresNativeVisibilityResolution,true);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned initial CR-10 default reference identities connected to compatibility evidence; no runtime selection");
}


// A pinned real selected leaf must not hide a missing declared ancestor.
// The reference-only diagnostic still works with a partial index.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const incomplete={...combined,filament_list:combined.filament_list.filter(entry=>entry.name!=="fdm_filament_pla")};
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(full,[incomplete]).initialFilamentReference.status,"indexed");
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(full,[incomplete],{
    filament:{index:local.vendor_index,files:local.files}
  }),/ancestor index identity mismatch/);
  console.log("PASS: pinned CR-10 initial default rejects incomplete declared ancestor identity; reference-only remains valid");
}


// Source-pinned CR-10 default names, with simulated visibility observations;
// not evidence of the actual native installed preset visibility.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament"};
  const check=(extra={})=>inspectIndexedOrcaSavedSelectionEvidence(full,[combined],{...context,...extra});
  assert.equal(check().process.name,"0.20mm Standard @Creality CR-10 0.4 nozzle");
  assert.equal(check().filament.reason,"visibility-unresolved");
  assert.equal(check({firstFilamentVisibility:{name:"CR-PLA @CR-10-all",state:"visible"}}).filament.name,"CR-PLA @CR-10-all");
  assert.equal(check({firstFilamentVisibility:{name:"CR-PLA @CR-10-all",state:"not-visible"}}).filament.name,"Default Filament");
  assert.equal(check({savedFilament:"Generic PLA @System"}).filament.name,"Generic PLA @System");
  assert.equal(check({preferredPrinter:false}).process.name,"Default Setting");
  assert.equal(check().usableForPrinting,false);
  console.log("PASS: pinned CR-10 saved-name/default substitution evidence with simulated visibility; no runtime selection");
}

// Real default names from the pinned fixture, with simulated native lookup
// observations. This is not a native visibility or selection capture.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const process="0.20mm Standard @Creality CR-10 0.4 nozzle",filament="CR-PLA @CR-10-all";
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
    firstFilamentVisibility:{name:filament,state:"visible"}};
  const check=(observations={})=>inspectIndexedOrcaStrictSelectionEvidence(full,[combined],context,observations);
  assert.equal(check().process.state,"unresolved");
  const observed={process:{requestedName:process,canonicalName:process,state:"visible"},
    filament:{requestedName:filament,canonicalName:filament,state:"visible"}};
  assert.equal(check(observed).process.state,"would-select");
  assert.equal(check(observed).filament.state,"would-select");
  assert.equal(check({...observed,filament:{...observed.filament,state:"not-visible"}}).filament.state,"would-remain-unselected");
  assert.equal(check(observed).usableForPrinting,false);
  console.log("PASS: pinned CR-10 strict lookup evidence with simulated observations; no native selection");
}


// Actual pinned CR-10 primary names; secondary slot settings and native
// visibility are simulated, NOT evidence of multi-material printer support.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const filament="CR-PLA @CR-10-all";
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
    firstFilamentVisibility:{name:filament,state:"visible"}};
  const observed={filament:{requestedName:filament,canonicalName:filament,state:"visible"}};
  const result=inspectIndexedOrcaSavedFilamentSlots(full,[combined],context,observed,
    {filament_01:"Generic PLA @System.INI",filament_03:"ignored"});
  assert.deepEqual(result.namesBeforeCountAdjustment,[filament,"Generic PLA @System"]);
  assert.equal(result.stopAt,"filament_02");
  assert.equal(result.requiresNativeFilamentCountAdjustment,true);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-10 primary with simulated secondary saved names before native count adjustment");
}


// The real CR-10 fixture supplies a single nozzle declaration, while the
// edited native config and selected filament observations remain simulated.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const nozzle=inspectOrcaNozzleVector(full);
  assert.equal(nozzle.toolCount,1);
  const filament="CR-PLA @CR-10-all";
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
    firstFilamentVisibility:{name:filament,state:"visible"}};
  const observed={filament:{requestedName:filament,canonicalName:filament,state:"visible"}};
  const result=inspectIndexedOrcaSavedFilamentCount(full,[combined],context,observed,
    {filament_01:"Generic PLA @System.INI"},
    {technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:nozzle.toolCount});
  assert.equal(result.minimumFilamentCount,1);
  assert.deepEqual(result.namesAfterCountAdjustment,[filament,"Generic PLA @System"]);
  assert.equal(result.appendedSlots,0);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-10 single-nozzle declaration with simulated native count evidence; saved extras preserved");
}


// Real CR-10 identity and nozzle vector; saved AppConfig colors and native
// lookup observations are deliberately synthetic, not captured desktop state.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const filament="CR-PLA @CR-10-all";
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
    firstFilamentVisibility:{name:filament,state:"visible"}};
  const observed={filament:{requestedName:filament,canonicalName:filament,state:"visible"}};
  const count={technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:inspectOrcaNozzleVector(full).toolCount};
  const result=inspectIndexedOrcaSavedFilamentColors(full,[combined],context,observed,
    {filament_01:"Generic PLA @System.INI"},count,{filament_colors:"#112233",filament_multi_colors:"x,y,z"});
  assert.deepEqual(result.count.namesAfterCountAdjustment,[filament,"Generic PLA @System"]);
  assert.deepEqual(result.filamentColour,["#112233","#26A69A"]);
  assert.deepEqual(result.filamentMultiColour,["x","y","z"]);
  assert.deepEqual(result.filamentMap,[1,1]);
  assert.deepEqual(result.filamentNozzleMap,[0,0]);
  assert.deepEqual(result.filamentVolumeMap,[0,0]);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-10 with simulated saved color vectors and initial default maps; no runtime assignment");
}


// The pinned CR-10 fixture is exercised by the same CI invocation; these
// AppConfig purge strings are synthetic, not official printer purge values.
if(argv.includes("--creality-default-filament")) {
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  assert.equal(full.name,"Creality CR-10 0.4 nozzle");
  const result=inspectIndexedOrcaSavedFlushSettings({flush_volumes_matrix:"0|100|125|0",flush_multiplier:"1"});
  assert.deepEqual(result.matrix,[0,100,125,0]);
  assert.equal(result.vector,null);
  assert.deepEqual(result.multiplier,[1]);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-10 fixture with synthetic saved purge settings; no native flush application");
}


// Real pinned machine identity + simulated native observations. The
// compatibility update may remove saved slots; no final maps are inferred.
if(argv.includes("--creality-default-filament")) {
  const local=JSON.parse(readFileSync("upstream-v250-creality-default-filament-fixture.json","utf8"));
  const full=resolveFullOrcaProfileFamily(indexed.records,"machine","Creality CR-10 0.4 nozzle");
  const combined={...fixture.vendor_index,filament_list:local.vendor_index.filament_list};
  const filament="CR-PLA @CR-10-all";
  const input={context:{preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
      firstFilamentVisibility:{name:filament,state:"visible"}},
    strictObservations:{filament:{requestedName:filament,canonicalName:filament,state:"visible"}},
    secondarySlots:{filament_01:"Generic PLA @System.INI"},
    countEvidence:{technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:inspectOrcaNozzleVector(full).toolCount},
    colorSettings:{filament_colors:"#112233"},flushSettings:{flush_multiplier:"1"},
    afterCompatibility:null,nozzleRestore:null};
  const partial=inspectIndexedOrcaRestoreStages(full,[combined],input);
  assert.deepEqual(partial.beforeCompatibility.filaments.count.namesAfterCountAdjustment,[filament,"Generic PLA @System"]);
  assert.equal(partial.afterCompatibility,null);
  const result=inspectIndexedOrcaRestoreStages(full,[combined],{...input,
    afterCompatibility:{names:[filament],observations:[{name:filament,state:"visible-compatible"}],firstCompatibleName:null}});
  assert.equal(result.afterCompatibility.countChanged,true);
  assert.deepEqual(result.afterCompatibility.fallback.namesAfterFallback,[filament]);
  assert.equal(result.requiresNativeMaterialAssignment,true);
  assert.equal(result.usableForPrinting,false);
  console.log("PASS: pinned CR-10 restore stage composition with synthetic post-update observations; no native parity");
}
