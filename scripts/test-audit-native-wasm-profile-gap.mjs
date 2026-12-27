import assert from "node:assert/strict";
import {auditProfileCoverage} from "./audit-native-wasm-profile-gap.mjs";

const full={
  machine:{type:"machine",name:"Test",nozzle_diameter:["0.4"],printable_height:"200",machine_start_gcode:"M104 S200"},
  process:{type:"process",name:"Test",layer_height:"0.2",sparse_infill_density:"15%",bridge_speed:"40"},
  filament:{type:"filament",name:"Test",nozzle_temperature:"220",filament_flow_ratio:["0.98"],filament_max_volumetric_speed:["12","21"]}
};
const restricted={
  machine:{settings:{nozzle_diameter:"0.4",printable_height:"200"}},
  process:{settings:{layer_height:"0.2",sparse_infill_density:"15"}},
  filament:{settings:{nozzle_temperature:"220",filament_flow_ratio:["0.98"]}}
};
const report=auditProfileCoverage(full,restricted);
assert.equal(report.full_profile_parity_established,false);
assert.equal(report.native_vs_wasm_gcode_compared,false);
assert.equal(report.print_ready,false);
assert.equal(report.total_native_option_count,9);
assert.equal(report.total_not_forwarded_count,3);
assert.deepEqual(report.families.machine.not_forwarded_keys,["machine_start_gcode"]);
assert.deepEqual(report.families.process.not_forwarded_keys,["bridge_speed"]);
assert.deepEqual(report.families.filament.not_forwarded_keys,["filament_max_volumetric_speed"]);
assert.deepEqual(report.families.machine.raw_value_differences_requiring_review,["nozzle_diameter"]);
assert.deepEqual(report.families.process.raw_value_differences_requiring_review,["sparse_infill_density"]);
assert.deepEqual(report.families.filament.raw_value_differences_requiring_review,[]);
// Two known adapter conversions are classified as syntax-only evidence,
// never removed from the raw-difference review or called semantic parity.
assert.equal(report.recognized_syntax_only_count,2);
assert.equal(report.unexplained_raw_value_difference_count,0);
assert.deepEqual(report.families.machine.raw_value_difference_shapes,[{
  key:"nozzle_diameter",native_shape:"array(1)",restricted_shape:"string",
  syntax_only_hint:"single-nozzle-vector-to-scalar"
}]);
assert.deepEqual(report.families.process.raw_value_difference_shapes,[{
  key:"sparse_infill_density",native_shape:"string",restricted_shape:"string",
  syntax_only_hint:"density-percent-token-to-numeric"
}]);
// Native v2.5.0's single-PLA vector and one-slot nozzle-temperature vector
// are explicitly normalized by the restricted filament resolver. The syntax
// hints remain weaker than PrintConfig or real WASM behavior.
const filamentVectorFull={
  ...full,filament:{...full.filament,filament_type:["PLA"],nozzle_temperature:["220"]}
};
const filamentScalarRestricted={
  ...restricted,filament:{settings:{...restricted.filament.settings,filament_type:"PLA"}}
};
const filamentVectorAudit=auditProfileCoverage(filamentVectorFull,filamentScalarRestricted);
assert.equal(filamentVectorAudit.families.filament.recognized_syntax_only_count,2);
assert.deepEqual(filamentVectorAudit.families.filament.raw_value_difference_shapes,[
  {key:"filament_type",native_shape:"array(1)",restricted_shape:"string",
    syntax_only_hint:"single-PLA-vector-to-scalar"},
  {key:"nozzle_temperature",native_shape:"array(1)",restricted_shape:"string",
    syntax_only_hint:"single-nozzle-temperature-vector-to-scalar"}
]);
assert.equal(filamentVectorAudit.full_profile_parity_established,false);
// A different material, a two-temperature vector or out-of-range temperature
// cannot be silently explained as a safe known adapter transformation.
const unsafeFilament=auditProfileCoverage({
  ...full,filament:{...full.filament,filament_type:["ABS"],nozzle_temperature:["200","220"]}
},filamentScalarRestricted);
assert.equal(unsafeFilament.families.filament.unexplained_raw_value_difference_count,2);
assert.equal(auditProfileCoverage({
  ...full,filament:{...full.filament,nozzle_temperature:["350"]}
},{
  ...restricted,filament:{settings:{...restricted.filament.settings,nozzle_temperature:"350"}}
}).families.filament.unexplained_raw_value_difference_count,1);

// Deliberately ambiguous values must NOT inherit the narrow hints:
// a multi-nozzle array, a percent-relative speed and a filament vector
// represented as a scalar can have different native semantics.
const ambiguousNative={
  ...full,
  machine:{...full.machine,nozzle_diameter:["0.4","0.6"]},
  process:{...full.process,bridge_speed:"50%"},
};
const ambiguousRestricted={
  ...restricted,
  process:{settings:{...restricted.process.settings,bridge_speed:"50"}},
  filament:{settings:{...restricted.filament.settings,filament_flow_ratio:"0.98"}}
};
const ambiguous=auditProfileCoverage(ambiguousNative,ambiguousRestricted);
assert.equal(ambiguous.recognized_syntax_only_count,1);
assert.equal(ambiguous.unexplained_raw_value_difference_count,3);
assert.deepEqual(ambiguous.families.machine.raw_value_difference_shapes,[{
  key:"nozzle_diameter",native_shape:"array(2)",restricted_shape:"string",
  syntax_only_hint:"unexplained"
}]);
assert.ok(ambiguous.families.process.raw_value_difference_shapes.some(
  v=>v.key==="bridge_speed" && v.syntax_only_hint==="unexplained"));
assert.ok(ambiguous.families.filament.raw_value_difference_shapes.some(
  v=>v.key==="filament_flow_ratio" && v.syntax_only_hint==="unexplained"));
assert.equal(ambiguous.full_profile_parity_established,false);
// Even a superficially similar percentage on an unrelated speed must not
// be reclassified as an accepted conversion.
assert.equal(auditProfileCoverage({
  ...full,process:{...full.process,bridge_speed:"50%"}
},{
  ...restricted,process:{settings:{...restricted.process.settings,bridge_speed:"50"}}
}).families.process.unexplained_raw_value_difference_count,1);

// Top flow is explicitly forwarded as one positive canonical nozzle slot.
function topFlowAudit(native, forwarded, key="top_solid_infill_flow_ratio") {
  return auditProfileCoverage({
    ...full,process:{...full.process,[key]:native}
  },{
    ...restricted,process:{settings:{...restricted.process.settings,[key]:forwarded}}
  });
}
for(const [native,forwarded] of [["1",["1"]],["0.75",["0.75"]],[2,["2"]],["0.10",["0.1"]]]) {
  const audited=topFlowAudit(native,forwarded);
  assert.ok(audited.families.process.raw_value_difference_shapes.some(item=>
    item.key==="top_solid_infill_flow_ratio" &&
    item.syntax_only_hint==="single-top-flow-scalar-to-nozzle-vector"));
  assert.equal(audited.families.process.unexplained_raw_value_difference_count,0);
  assert.equal(audited.full_profile_parity_established,false);
  assert.equal(audited.native_vs_wasm_gcode_compared,false);
  assert.equal(audited.print_ready,false);
}
for(const [native,forwarded] of [
  ["1",["1","1"]],["1",["0.75"]],["1",[1]],["1",["1.00"]],
  ["0",["0"]],["0.05",["0.05"]],["2.1",["2.1"]],
  [null,["1"]],["nil",["1"]],["100%",["1"]],["1",null]
]) {
  assert.equal(topFlowAudit(native,forwarded).families.process.unexplained_raw_value_difference_count,1);
}
assert.equal(topFlowAudit("1",["1"],"bottom_solid_infill_flow_ratio")
  .families.process.unexplained_raw_value_difference_count,1);

// Known bounded machine coFloats are normalized without claiming semantics.
function machineVectorAudit(key,native,forwarded){
  return auditProfileCoverage({...full,machine:{...full.machine,[key]:native}},
    {...restricted,machine:{settings:{...restricted.machine.settings,[key]:forwarded}}});
}
for(const [key,lo,hi] of [["retraction_length",0,10],["retraction_speed",1,100],
  ["deretraction_speed",0,100],["retraction_minimum_travel",0,100],["z_hop",0,5],
  ["travel_slope",1,90],["retract_lift_above",0,1000],["retract_lift_below",0,1000],["wipe_distance",0,20],["retract_restart_extra",0,2]]){
  for(const n of [lo,hi]){
    const audit=machineVectorAudit(key,String(n),[String(n)]);
    assert.ok(audit.families.machine.raw_value_difference_shapes.some(v=>
      v.key===key&&v.syntax_only_hint==="single-machine-retraction-scalar-to-vector"));
    assert.ok(audit.families.machine.raw_value_differences_requiring_review.includes(key));
    assert.equal(audit.full_profile_parity_established,false);
  }
  for(const [native,forwarded] of [[String(hi+1),[String(hi+1)]],
    [String(lo-1),[String(lo-1)]],[String(lo)+"%",[String(lo)]],
    [String(lo),[String(lo),String(lo)]],[String(lo),[lo]],
    [String(lo),[String(lo)+".0"]],[String(lo),[String(hi)]],[null,["0"]]])
    assert.equal(machineVectorAudit(key,native,forwarded).families.machine.unexplained_raw_value_difference_count,1);
}
assert.equal(machineVectorAudit("unrelated_distance","1",["1"]).families.machine.unexplained_raw_value_difference_count,1);
for(const token of ["0","1"]){
  const a=machineVectorAudit("wipe",token,[token]);
  assert.equal(a.families.machine.raw_value_difference_shapes.find(v=>v.key==="wipe").syntax_only_hint,"single-machine-wipe-bool-scalar-to-vector");
  assert.ok(a.families.machine.raw_value_differences_requiring_review.includes("wipe"));
}
for(const [native,forwarded] of [[true,["1"]],[1,["1"]],["true",["1"]],["1",["0"]],["1",[1]],["1",["1","1"]],[" 1",["1"]]])
  assert.equal(machineVectorAudit("wipe",native,forwarded).families.machine.unexplained_raw_value_difference_count,1);
for(const token of ["0","1"]){
  const a=machineVectorAudit("retract_when_changing_layer",token,[token]);
  assert.equal(a.families.machine.raw_value_difference_shapes.find(v=>v.key==="retract_when_changing_layer").syntax_only_hint,"single-machine-layer-change-bool-scalar-to-vector");
  assert.ok(a.families.machine.raw_value_differences_requiring_review.includes("retract_when_changing_layer"));
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.print_ready,false);
}
for(const [native,forwarded] of [[true,["1"]],[1,["1"]],["true",["1"]],["1",["0"]],["1",[1]],["1",["1","1"]],[" 1",["1"]],["nil",["nil"]],["1",[["1"]]],["0",[]]])
  assert.equal(machineVectorAudit("retract_when_changing_layer",native,forwarded).families.machine.unexplained_raw_value_difference_count,1);
assert.equal(machineVectorAudit("unrelated_toggle","1",["1"]).families.machine.unexplained_raw_value_difference_count,1);
for(const key of ["retract_before_wipe","retract_after_wipe"]){
  for(const [native,forwarded] of [["0%",["0%"]],["70.00%",["70%"]],["100%",["100%"]],["0.5%",["0.5%"]]]){
    const a=machineVectorAudit(key,native,forwarded);
    assert.equal(a.families.machine.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,"single-machine-wipe-percent-scalar-to-vector");
    assert.ok(a.families.machine.raw_value_differences_requiring_review.includes(key));
    assert.equal(a.full_profile_parity_established,false);
    assert.equal(a.print_ready,false);
  }
  for(const [native,forwarded] of [["101%",["101%"]],["-1%",["-1%"]],["70",["70%"]],["70%",["70"]],["70%",["70.0%"]],["70%",["20%"]],["70%",["70%","70%"]],[" 70%",["70%"]],[70,["70%"]],[null,["0%"]]])
    assert.equal(machineVectorAudit(key,native,forwarded).families.machine.unexplained_raw_value_difference_count,1);
}
assert.equal(machineVectorAudit("unrelated_percent","70%",["70%"]).families.machine.unexplained_raw_value_difference_count,1);

// Exact machine lift enum vector and legacy process arc fitting conversions.
for(const mode of ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift"]){
  const a=machineVectorAudit("z_hop_types",mode,[mode]);
  assert.deepEqual(a.families.machine.raw_value_difference_shapes.find(v=>v.key==="z_hop_types"),
    {key:"z_hop_types",native_shape:"string",restricted_shape:"array(1)",syntax_only_hint:"single-machine-lift-enum-scalar-to-vector"});
  assert.ok(a.families.machine.raw_value_differences_requiring_review.includes("z_hop_types"));
  assert.equal(a.full_profile_parity_established,false);
}
for(const [native,forwarded] of [
  ["auto lift",["auto lift"]],["Auto Lift",["Normal Lift"]],["Spiral Lift",["Spiral Lift","Spiral Lift"]],
  ["Normal Lift",["Normal Lift "]],[null,["Normal Lift"]],[["Normal Lift","Normal Lift"],["Normal Lift"]]
]){
  assert.equal(machineVectorAudit("z_hop_types",native,forwarded).families.machine.unexplained_raw_value_difference_count,1);
}
function arcAudit(native,forwarded,key="enable_arc_fitting"){
  return auditProfileCoverage({...full,process:{...full.process,[key]:native}},
    {...restricted,process:{settings:{...restricted.process.settings,[key]:forwarded}}});
}
for(const [native,forwarded] of [["0","disabled"],["FALSE","disabled"],["false","disabled"],["1","enabled"],["True","enabled"],["true","enabled"]]){
  const a=arcAudit(native,forwarded);
  assert.ok(a.families.process.raw_value_difference_shapes.some(v=>v.key==="enable_arc_fitting"&&v.syntax_only_hint==="legacy-arc-fitting-string-to-enum"));
  assert.ok(a.families.process.raw_value_differences_requiring_review.includes("enable_arc_fitting"));
  assert.equal(a.families.process.unexplained_raw_value_difference_count,0);
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.native_vs_wasm_gcode_compared,false);
  assert.equal(a.print_ready,false);
}
for(const [native,forwarded] of [["0","enabled"],["1","disabled"],["0","sparse_infill"],[" false","disabled"],["true ", "enabled"],
  [0,"disabled"],[true,"enabled"],[["0"],"disabled"],["disabled","enabled"],["enabled","sparse_infill"],["1",["enabled"]]]){
  assert.equal(arcAudit(native,forwarded).families.process.unexplained_raw_value_difference_count,1);
}
assert.equal(arcAudit("0","disabled","unrelated_enum").families.process.unexplained_raw_value_difference_count,1);

// Independent source-pinned acceleration serialization checks. The raw
// differences remain reviewable; no resolved acceleration or parity claim.
const accelerationKeys=[
  "default_acceleration","travel_acceleration","initial_layer_acceleration",
  "outer_wall_acceleration","inner_wall_acceleration","top_surface_acceleration",
  "bridge_acceleration","sparse_infill_acceleration","internal_solid_infill_acceleration"
];
function accelerationAudit(key,native,forwarded){
  return auditProfileCoverage({...full,process:{...full.process,[key]:native}},
    {...restricted,process:{settings:{...restricted.process.settings,[key]:forwarded}}});
}
for(const [i,key] of accelerationKeys.entries()){
  const valid=[["0",["0"]],["500.00",["500"]],[20000,["20000"]],["0.25",["0.25"]]];
  if(i>=6)valid.push(["0%",["0%"]],["50.0%",["50%"]],["200%",["200%"]]);
  for(const [native,forwarded] of valid){
    const a=accelerationAudit(key,native,forwarded);
    assert.equal(a.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,
      "single-process-acceleration-scalar-to-nozzle-vector");
    assert.ok(a.families.process.raw_value_differences_requiring_review.includes(key));
    assert.equal(a.families.process.unexplained_raw_value_difference_count,0);
    assert.equal(a.full_profile_parity_established,false);
    assert.equal(a.native_vs_wasm_gcode_compared,false);
    assert.equal(a.print_ready,false);
  }
  const invalid=[["500",["501"]],["500",[500]],["500",["500","500"]],
    ["500",["500.0"]],["500",[["500"]]],["500",[]],["500",null],
    ["20001",["20001"]],["-1",["-1"]],["nil",["0"]],[null,["0"]],
    [true,["1"]],[" 500",["500"]],["500\n",["500"]],["1e3",["1000"]],
    [["500","500"],["500"]],["50%",["50"]],["50",["50%"]],
    ["201%",["201%"]]];
  if(i<6)invalid.push(["50%",["50%"]]);
  for(const [native,forwarded] of invalid)
    assert.equal(accelerationAudit(key,native,forwarded).families.process.unexplained_raw_value_difference_count,1);
}
assert.equal(accelerationAudit("unknown_acceleration","500",["500"])
  .families.process.unexplained_raw_value_difference_count,1);

// Even exact keys/values cannot certify actual native/WASM execution parity.
const exactlyMatched={machine:{settings:{nozzle_diameter:["0.4"],printable_height:"200",machine_start_gcode:"M104 S200"}},
 process:{settings:{layer_height:"0.2",sparse_infill_density:"15%",bridge_speed:"40"}},
 filament:{settings:{nozzle_temperature:"220",filament_flow_ratio:["0.98"],filament_max_volumetric_speed:["12","21"]}}};
const all=auditProfileCoverage(full,exactlyMatched);
assert.equal(all.total_not_forwarded_count,0);
assert.equal(all.overlapping_raw_value_differences,0);
assert.equal(all.recognized_syntax_only_count,0);
assert.equal(all.unexplained_raw_value_difference_count,0);
assert.equal(all.full_profile_parity_established,false);
assert.throws(()=>auditProfileCoverage(full,{...restricted,machine:{settings:{}}}),/Empty native or restricted machine/);
assert.throws(()=>auditProfileCoverage(full,{...restricted,process:null}),/Missing resolved native or restricted process/);
// Synthetic derived settings are recorded separately; do not imply native key application.
const derived=auditProfileCoverage(full,{...restricted,filament:{settings:{...restricted.filament.settings,curr_bed_type:"High Temp Plate"}}});
assert.deepEqual(derived.families.filament.restricted_only_keys,["curr_bed_type"]);
assert.equal(derived.families.filament.overlapping_option_count,2);

// Missing-key classifications are a disjoint exhaustive partition, not a
// new parity gate. Metadata and compatibility remain in the original count.
const withRoles={
  machine:{...full.machine,from:"system",version:"2.5.0",compatible_printers:["X"],
    default_print_profile:"Test",unknown_motion_key:"1"},
  process:{...full.process,setting_id:"id",instantiation:"true",
    compatible_printers:["Test"],compatible_printers_condition:"x",
    machine_start_gcode:"M104 S200",description:"test"},
  filament:{...full.filament,filament_id:"test",compatible_printers:["Test"],
    filament_flow_ratio:["0.98"],filament_max_volumetric_speed:["12","21"]}
};
const classified=auditProfileCoverage(withRoles,restricted);
assert.deepEqual(classified.families.machine.not_forwarded_keys_by_role,{
  "preset-record-metadata":["from","version"],"printer-compatibility":[],
  "custom-gcode-hook":["machine_start_gcode"],
  "scarf-process-option":[],"unverified-filament-scarf-option":[],unclassified:["compatible_printers","default_print_profile","unknown_motion_key"]
});
assert.deepEqual(classified.families.process.not_forwarded_keys_by_role,{
  "preset-record-metadata":["description","instantiation","setting_id"],
  "printer-compatibility":["compatible_printers","compatible_printers_condition"],
  "custom-gcode-hook":[],"scarf-process-option":[],"unverified-filament-scarf-option":[],unclassified:["bridge_speed","machine_start_gcode"]
});
assert.deepEqual(classified.families.filament.not_forwarded_keys_by_role,{
  "preset-record-metadata":["filament_id"],
  "printer-compatibility":["compatible_printers"],"custom-gcode-hook":[],"scarf-process-option":[],"unverified-filament-scarf-option":[],unclassified:["filament_max_volumetric_speed"]
});
for(const row of Object.values(classified.families)) {
  const partition=Object.values(row.not_forwarded_keys_by_role).flat().sort();
  assert.deepEqual(partition,row.not_forwarded_keys);
  assert.equal(partition.length,row.not_forwarded_count);
}
assert.equal(classified.total_not_forwarded_count,16);
assert.equal(classified.full_profile_parity_established,false);
assert.equal(classified.native_vs_wasm_gcode_compared,false);
assert.equal(classified.print_ready,false);

// Recognize only exact source-declared hook families and shapes. Values
// must never be included in the audit; nonempty does not imply execution.
const hookReport=auditProfileCoverage({
  machine:{...full.machine,machine_end_gcode:"  ",before_layer_change_gcode:[],
    file_start_gcode:"; PRIVATE_SENTINEL",unknown_gcode:"PRIVATE_SENTINEL",
    filament_end_gcode:["PRIVATE_SENTINEL"]},
  process:{...full.process,machine_start_gcode:"PRIVATE_SENTINEL"},
  filament:{...full.filament,filament_start_gcode:["","PRIVATE_SENTINEL"],
    filament_end_gcode:[" "],filament_change_extrusion_role_gcode:[null],
    machine_end_gcode:"PRIVATE_SENTINEL"}
},restricted);
assert.deepEqual(hookReport.families.machine.not_forwarded_custom_gcode_hooks,[
  {key:"before_layer_change_gcode",presence:"unrecognized-shape"},
  {key:"file_start_gcode",presence:"nonempty"},
  {key:"machine_end_gcode",presence:"blank"},
  {key:"machine_start_gcode",presence:"nonempty"}
]);
assert.deepEqual(hookReport.families.filament.not_forwarded_custom_gcode_hooks,[
  {key:"filament_change_extrusion_role_gcode",presence:"unrecognized-shape"},
  {key:"filament_end_gcode",presence:"blank"},
  {key:"filament_start_gcode",presence:"nonempty"}
]);
assert.deepEqual(hookReport.families.process.not_forwarded_custom_gcode_hooks,[]);
assert.ok(hookReport.families.machine.not_forwarded_keys_by_role.unclassified.includes("unknown_gcode"));
assert.ok(hookReport.families.machine.not_forwarded_keys_by_role.unclassified.includes("filament_end_gcode"));
assert.ok(hookReport.families.filament.not_forwarded_keys_by_role.unclassified.includes("machine_end_gcode"));
assert.ok(!JSON.stringify(hookReport).includes("PRIVATE_SENTINEL"));
assert.equal(hookReport.full_profile_parity_established,false);
assert.equal(hookReport.print_ready,false);
assert.deepEqual(all.families.machine.not_forwarded_custom_gcode_hooks,[]);
console.log("PASS: native/restricted key coverage and conservative value-shape classification, never parity");

for(const key of ["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk","initial_layer_travel_jerk"]){
  const valid=[["8.00",["8"]],[0,["0"]],["100",["100"]]];
  if(key==="initial_layer_travel_jerk")valid.push(["50.0%",["50%"]],["200%",["200%"]]);
  for(const [native,forwarded] of valid){
    const a=accelerationAudit(key,native,forwarded);
    assert.equal(a.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,
      "single-process-jerk-scalar-to-nozzle-vector");
    assert.equal(a.families.process.unexplained_raw_value_difference_count,0);
    assert.equal(a.full_profile_parity_established,false);
  }
  const invalid=[["8",["9"]],["8",[8]],["8",["8","8"]],["8",["8.0"]],["101",["101"]],["nil",["0"]],["8\n",["8"]],["50%",["50"]],["201%",["201%"]]];
  if(key!=="initial_layer_travel_jerk")invalid.push(["50%",["50%"]]);
  for(const [native,forwarded] of invalid)
    assert.equal(accelerationAudit(key,native,forwarded).families.process.unexplained_raw_value_difference_count,1);
}
assert.equal(accelerationAudit("unknown_jerk","8",["8"]).families.process.unexplained_raw_value_difference_count,1);
console.log("PASS: exact process jerk syntax hints without parity promotion");


// Source shape only: never flatten repeated pair rows, choose a variant,
// expose the input tokens, or upgrade the full-profile parity flags.
{
  const limits={
    machine_max_speed_x:["123.456,123.456","123.456,123.456"],
    machine_max_speed_e:["50,60","50,60"],
    machine_max_jerk_x:["10,8","9,7"],
    machine_max_acceleration_x:["500","500"],
    machine_max_acceleration_y:["500,500","500"],
    machine_max_acceleration_z:["1,2,3"],
    machine_max_acceleration_e:["PRIVATE_LIMIT_SENTINEL"],
    machine_max_junction_deviation:["0.01,0.02"],
    machine_max_acceleration_travel:["500,500",,"500,500"],
    machine_max_jerk_e:["1\n,2"],
    machine_max_unknown:["1,2"]
  };
  const a=auditProfileCoverage({...full,machine:{...full.machine,...limits}},restricted);
  const shapes=Object.fromEntries(a.families.machine.not_forwarded_machine_limit_variants.map(v=>[v.key,v.shape]));
  assert.deepEqual(shapes,{
    machine_max_acceleration_e:"unrecognized-shape",
    machine_max_acceleration_travel:"unrecognized-shape",
    machine_max_acceleration_x:"flat-numeric-vector",
    machine_max_acceleration_y:"unrecognized-shape",
    machine_max_acceleration_z:"unrecognized-shape",
    machine_max_jerk_e:"unrecognized-shape",
    machine_max_jerk_x:"nonidentical-pair-rows",
    machine_max_junction_deviation:"single-pair-row",
    machine_max_speed_e:"repeated-pairs-distinct-slots",
    machine_max_speed_x:"repeated-pairs-equal-slots"
  });
  assert.equal(a.total_not_forwarded_count,report.total_not_forwarded_count+Object.keys(limits).length);
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.print_ready,false);
  assert.ok(!JSON.stringify(a).includes("PRIVATE_LIMIT_SENTINEL"));
  assert.ok(!JSON.stringify(a).includes("123.456"));
  assert.deepEqual(a.families.process.not_forwarded_machine_limit_variants,[]);
  assert.deepEqual(a.families.filament.not_forwarded_machine_limit_variants,[]);
  const forwarded=auditProfileCoverage({...full,machine:{...full.machine,...limits}},
    {...restricted,machine:{settings:{...restricted.machine.settings,machine_max_speed_e:["50"]}}});
  assert.ok(!forwarded.families.machine.not_forwarded_machine_limit_variants.some(v=>v.key==="machine_max_speed_e"));
  assert.equal(forwarded.families.machine.unexplained_raw_value_difference_count,1);
}
console.log("PASS: missing machine-limit variant shapes without flattening or parity promotion");

for(const [key,native,wire] of [
  ["small_perimeter_speed","50.0%",["50%"]],["small_perimeter_speed",6,["6"]],
  ["small_perimeter_threshold","0",["0"]],["small_perimeter_threshold","20.000",["20"]]
]){
  const a=accelerationAudit(key,native,wire);
  assert.equal(a.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,
    "single-process-small-perimeter-scalar-to-nozzle-vector");
  assert.equal(a.families.process.unexplained_raw_value_difference_count,0);
  assert.equal(a.full_profile_parity_established,false);
}
for(const [key,native,wire] of [
  ["small_perimeter_speed","50%",["50"]],["small_perimeter_speed","0",["0"]],
  ["small_perimeter_speed","12.001",["12.001"]],["small_perimeter_speed","100.001%",["100.001%"]],
  ["small_perimeter_threshold","5%",["5%"]],["small_perimeter_threshold","21",["21"]],
  ["small_perimeter_threshold","0.0001",["0.0001"]],["small_perimeter_threshold","0",["0","0"]],
  ["small_perimeter_threshold","0\n",["0"]],["small_perimeter_speed","nil",["6"]]
])assert.equal(accelerationAudit(key,native,wire).families.process.unexplained_raw_value_difference_count,1);
console.log("PASS: small perimeter syntax audit is not semantic parity");

 // Exact source-pinned ironing aliases: both resolved profiles must explicitly
 // disable ironing. Recognize syntax only; retain raw differences and gates.
{
  function ironingAudit(key,raw,canonical,sourceType="no ironing",targetType="no ironing"){
    const src={...full.process,[key]:raw},dst={...restricted.process.settings,[key]:canonical};
    if(sourceType!==null)src.ironing_type=sourceType;
    if(targetType!==null)dst.ironing_type=targetType;
    return auditProfileCoverage({...full,process:src},{...restricted,process:{settings:dst}});
  }
  for(const [key,raw,canonical,hint] of [
    ["ironing_angle","-1","0","legacy-disabled-ironing-angle"],
    ["ironing_pattern","zig-zag","rectilinear","legacy-disabled-ironing-pattern"]
  ]){
    const a=ironingAudit(key,raw,canonical);
    const row=a.families.process;
    assert.equal(row.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,hint);
    assert.ok(row.raw_value_differences_requiring_review.includes(key));
    assert.equal(row.unexplained_raw_value_difference_count,0);
    assert.equal(a.full_profile_parity_established,false);
    assert.equal(a.native_vs_wasm_gcode_compared,false);
    assert.equal(a.print_ready,false);
    for(const [src,dst] of [["top","top"],["top","no ironing"],["no ironing","top"],
      [null,"no ironing"],["no ironing",null],[null,null],[" no ironing","no ironing"]]){
      const rejected=ironingAudit(key,raw,canonical,src,dst);
      assert.equal(rejected.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,"unexplained");
    }
    for(const [badRaw,badCanonical] of [[raw+" ",canonical],[raw,canonical+" "],
      [[raw],canonical],[raw,[canonical]],[null,canonical]]){
      const rejected=ironingAudit(key,badRaw,badCanonical);
      assert.equal(rejected.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,"unexplained");
    }
  }
  for(const [key,raw,canonical] of [["ironing_angle","-2","0"],["ironing_angle",-1,"0"],
    ["ironing_angle","-1",0],["ironing_pattern","ZIG-ZAG","rectilinear"],
    ["ironing_pattern","zig-zag","concentric"],["support_ironing_pattern","zig-zag","rectilinear"]]){
    const a=ironingAudit(key,raw,canonical);
    assert.equal(a.families.process.raw_value_difference_shapes.find(v=>v.key===key).syntax_only_hint,"unexplained");
  }
  console.log("PASS: disabled ironing alias evidence retained without parity promotion");
}

 // Audit both sides of a forwarded limit without claiming mode selection.
{
  const limits={
    machine_max_speed_x:["123.456,123.456","123.456,123.456"],
    machine_max_speed_e:["50,60","50,60"],
    machine_max_jerk_x:["10,8","10,8"],
    machine_max_jerk_y:["PRIVATE_LIMIT_SENTINEL"],
    machine_max_acceleration_x:["500","500"],
    machine_max_acceleration_y:["500,500","500,500"]
  };
  const native={...full,machine:{...full.machine,...limits}};
  const wasm={...restricted,machine:{settings:{...restricted.machine.settings,
    machine_max_speed_x:[...limits.machine_max_speed_x],
    machine_max_speed_e:["50,50","50,50"],
    machine_max_jerk_x:["8,10","8,10"],
    machine_max_jerk_y:[...limits.machine_max_jerk_y],
    machine_max_acceleration_x:["500","500"],
    machine_max_acceleration_y:["500","500"]}}};
  const a=auditProfileCoverage(native,wasm);
  const rows=Object.fromEntries(a.families.machine.forwarded_machine_limit_variants.map(v=>[v.key,v]));
  assert.deepEqual(rows.machine_max_speed_x,{key:"machine_max_speed_x",source_shape:"repeated-pairs-equal-slots",
    restricted_shape:"repeated-pairs-equal-slots",exact_recognized_wire_match:true});
  assert.equal(rows.machine_max_speed_e.exact_recognized_wire_match,false);
  assert.equal(rows.machine_max_jerk_x.exact_recognized_wire_match,false);
  assert.equal(rows.machine_max_jerk_y.exact_recognized_wire_match,false);
  assert.equal(rows.machine_max_acceleration_x.exact_recognized_wire_match,true);
  assert.equal(rows.machine_max_acceleration_y.exact_recognized_wire_match,false);
  assert.equal(rows.machine_max_acceleration_y.restricted_shape,"flat-numeric-vector");
  assert.deepEqual(a.families.machine.not_forwarded_machine_limit_variants,[]);
  assert.deepEqual(a.families.process.forwarded_machine_limit_variants,[]);
  assert.deepEqual(a.families.filament.forwarded_machine_limit_variants,[]);
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.native_vs_wasm_gcode_compared,false);
  assert.equal(a.print_ready,false);
  assert.ok(!JSON.stringify(a).includes("123.456"));
  assert.ok(!JSON.stringify(a).includes("PRIVATE_LIMIT_SENTINEL"));
  console.log("PASS: forwarded machine limits retain shape and exact raw wire witness without mode inference");
}

 // Independent pair audit: exact raw script and mode, not just two overlapping
 // keys. Report no script text and do not promote even the exact pair to parity.
{
  const template=";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n";
  const pair={use_relative_e_distances:"1",before_layer_change_gcode:template};
  const context={gcode_flavor:"marlin",emit_machine_limits_to_gcode:"1"};
  const audit=(source,target,unsupported=[])=>auditProfileCoverage(
    {...full,machine:{...full.machine,...source}},
    {...restricted,machine:{settings:{...restricted.machine.settings,...target},unsupported}}
  );
  const exact=audit(pair,{...pair,...context});
  assert.deepEqual(exact.pinned_relative_e_reset_pair,{
    source_exact_pair:true,restricted_exact_pair:true,
    restricted_legacy_marlin_context:true,restricted_pair_conflict_free:true,
    exact_pair_preserved:true
  });
  assert.equal(exact.full_profile_parity_established,false);
  assert.equal(exact.native_vs_wasm_gcode_compared,false);
  assert.equal(exact.print_ready,false);
  for(const bad of [
    {use_relative_e_distances:"0"},{use_relative_e_distances:1},
    {before_layer_change_gcode:template+"; PRIVATE_SCRIPT_SENTINEL\n"},
    {before_layer_change_gcode:template.replaceAll("\n","\r\n")},
    {before_layer_change_gcode:null},{before_layer_change_gcode:undefined},
    {use_relative_e_distances:undefined},{gcode_flavor:"marlin2"},
    {emit_machine_limits_to_gcode:"0"}
  ]){
    const rejected=audit(pair,{...pair,...context,...bad});
    assert.equal(rejected.pinned_relative_e_reset_pair.exact_pair_preserved,false);
    assert.ok(!JSON.stringify(rejected).includes("PRIVATE_SCRIPT_SENTINEL"));
  }
  assert.equal(audit({...pair,before_layer_change_gcode:"; PRIVATE_SCRIPT_SENTINEL"},{
    ...pair,...context}).pinned_relative_e_reset_pair.exact_pair_preserved,false);
  for(const key of [...Object.keys(pair),...Object.keys(context)])
    assert.equal(audit(pair,{...pair,...context},[key])
      .pinned_relative_e_reset_pair.exact_pair_preserved,false);
  assert.equal(audit(pair,{...pair,...context},"invalid")
    .pinned_relative_e_reset_pair.exact_pair_preserved,false);
}
console.log("PASS: exact relative E reset pair audited without script leakage or parity promotion");

 // The explicit OFF token must survive the same restricted envelope verified
 // by the Prepare WASM witness; do not equate omission/default with forwarding.
 {
   const key="use_firmware_retraction";
   const context={use_relative_e_distances:"1",before_layer_change_gcode:";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n",
     gcode_flavor:"marlin",emit_machine_limits_to_gcode:"1"};
   const audit=(source,target,unsupported=[])=>auditProfileCoverage(
     {...full,machine:{...full.machine,...context,[key]:source}},
     {...restricted,machine:{settings:{...restricted.machine.settings,...context,...target},unsupported}}
   );
   const exact=audit("0",{[key]:"0"});
   assert.deepEqual(exact.pinned_firmware_retraction_off,{
     source_explicit_off:true,restricted_explicit_off:true,restricted_conflict_free:true,
     relative_e_pair_preserved:true,exact_combination_preserved:true
   });
   assert.equal(exact.full_profile_parity_established,false);
   assert.equal(exact.native_vs_wasm_gcode_compared,false);
   assert.equal(exact.print_ready,false);
   for(const bad of ["1",0,false,null,undefined,"PRIVATE_RETRACTION_SENTINEL"]){
     const rejected=audit("0",{[key]:bad});
     assert.equal(rejected.pinned_firmware_retraction_off.exact_combination_preserved,false);
     assert.ok(!JSON.stringify(rejected).includes("PRIVATE_RETRACTION_SENTINEL"));
     assert.equal(audit(bad,{[key]:"0"}).pinned_firmware_retraction_off.exact_combination_preserved,false);
   }
   assert.equal(audit("0",{}).pinned_firmware_retraction_off.exact_combination_preserved,false);
   assert.equal(audit("0",{[key]:"0"},[key]).pinned_firmware_retraction_off.exact_combination_preserved,false);
   assert.equal(audit("0",{[key]:"0"},"invalid").pinned_firmware_retraction_off.exact_combination_preserved,false);
   assert.equal(audit("0",{[key]:"0",use_relative_e_distances:"0"}).pinned_firmware_retraction_off.exact_combination_preserved,false);
 }
 console.log("PASS: explicit pinned firmware retraction OFF audited with exact relative E context");

 
// Independently require the exact pinned source tokens; an absent key is not
// a witness of forwarding even when the engine default happens to be zero.
{
  const keys=["machine_min_extruding_rate","machine_min_travel_rate"];
  const pair=Object.fromEntries(keys.map(key=>[key,"0,0"]));
  const audit=(source,target,unsupported=[])=>auditProfileCoverage(
    {...full,machine:{...full.machine,...source}},
    {...restricted,machine:{settings:{...restricted.machine.settings,...target},unsupported}}
  );
  const exact=audit(pair,pair);
  assert.deepEqual(exact.pinned_zero_minimum_feedrates,{
    source_exact_pair:true,restricted_exact_pair:true,
    restricted_conflict_free:true,exact_pair_preserved:true
  });
  assert.equal(exact.full_profile_parity_established,false);
  assert.equal(exact.native_vs_wasm_gcode_compared,false);
  assert.equal(exact.print_ready,false);
  for(const key of keys){
    const missing={...pair};delete missing[key];
    assert.equal(audit(missing,pair).pinned_zero_minimum_feedrates.exact_pair_preserved,false);
    assert.equal(audit(pair,missing).pinned_zero_minimum_feedrates.exact_pair_preserved,false);
    for(const bad of ["0","0.0,0","0, 0","0,1",["0","0"],0,null,undefined,"PRIVATE_FEED_SENTINEL"]){
      const altered={...pair,[key]:bad};
      const rejected=audit(pair,altered);
      assert.equal(rejected.pinned_zero_minimum_feedrates.exact_pair_preserved,false);
      assert.equal(audit(altered,pair).pinned_zero_minimum_feedrates.exact_pair_preserved,false);
      assert.ok(!JSON.stringify(rejected).includes("PRIVATE_FEED_SENTINEL"));
    }
    assert.equal(audit(pair,pair,[key]).pinned_zero_minimum_feedrates.exact_pair_preserved,false);
  }
  assert.equal(audit(pair,pair,"invalid").pinned_zero_minimum_feedrates.exact_pair_preserved,false);
  assert.equal(audit(pair,pair,null).pinned_zero_minimum_feedrates.exact_pair_preserved,false);
}
console.log("PASS: exact pinned zero minimum feedrate pair independently audited");

 // Explicit neutral Z offset is not interchangeable with omission or arbitrary
 // numeric coercion at this restricted source-pinned boundary.
{
  const key="z_offset";
  const audit=(source,target,unsupported=[])=>auditProfileCoverage(
    {...full,machine:{...full.machine,...source}},
    {...restricted,machine:{settings:{...restricted.machine.settings,...target},unsupported}}
  );
  const zero={[key]:"0"};
  const exact=audit(zero,zero);
  assert.deepEqual(exact.pinned_zero_z_offset,{
    source_explicit_zero:true,restricted_explicit_zero:true,
    restricted_conflict_free:true,exact_zero_preserved:true
  });
  assert.equal(exact.native_vs_wasm_gcode_compared,false);
  assert.equal(exact.full_profile_parity_established,false);
  assert.equal(exact.print_ready,false);
  for(const bad of [undefined,null,0,0.1,"0.0","-0"," 0","0 ","0.1","-0.1","",["0"],true,{}]){
    assert.equal(audit({[key]:bad},zero).pinned_zero_z_offset.exact_zero_preserved,false);
    assert.equal(audit(zero,{[key]:bad}).pinned_zero_z_offset.exact_zero_preserved,false);
  }
  assert.equal(audit({},zero).pinned_zero_z_offset.exact_zero_preserved,false);
  assert.equal(audit(zero,{}).pinned_zero_z_offset.exact_zero_preserved,false);
  assert.equal(audit(zero,zero,[key]).pinned_zero_z_offset.exact_zero_preserved,false);
  assert.equal(audit(zero,zero,"invalid").pinned_zero_z_offset.exact_zero_preserved,false);
  assert.equal(audit(zero,zero,null).pinned_zero_z_offset.exact_zero_preserved,false);
}
console.log("PASS: exact pinned zero Z offset independently audited");

// The exact complete source-pinned tuple is a syntax-only witness.
{
  const tuple={enable_overhang_speed:"1",overhang_1_4_speed:"0",
    overhang_2_4_speed:"50%",overhang_3_4_speed:"30%",overhang_4_4_speed:"10%"};
  const wire=Object.fromEntries(Object.entries(tuple).map(([k,v])=>[k,[v]]));
  const audit=(n,w)=>auditProfileCoverage({...full,process:{layer_height:"0.2",...n}},
    {...restricted,process:{settings:{layer_height:"0.2",...w}}});
  const a=audit(tuple,wire);
  assert.equal(a.families.process.recognized_syntax_only_count,5);
  assert.equal(a.families.process.unexplained_raw_value_difference_count,0);
  assert.deepEqual(a.families.process.raw_value_differences_requiring_review,Object.keys(tuple).sort());
  for(const item of a.families.process.raw_value_difference_shapes)
    assert.equal(item.syntax_only_hint,"pinned-overhang-tuple-scalar-to-nozzle-vector");
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.native_vs_wasm_gcode_compared,false);
  assert.equal(a.print_ready,false);
  const partial={...wire};delete partial.overhang_4_4_speed;
  for(const [n,w] of [[tuple,partial],[tuple,{...wire,overhang_1_4_speed:["100%"]}],
    [tuple,{...wire,overhang_2_4_speed:["50%","50%"]}],
    [tuple,{...wire,overhang_3_4_speed:Array(1)}],
    [tuple,{...wire,enable_overhang_speed:[1]}],
    [{...tuple,overhang_1_4_speed:0},wire],
    [{...tuple,overhang_1_4_speed:"100%"},{...wire,overhang_1_4_speed:["100%"]}]]){
    const rejected=audit(n,w);
    assert.equal(rejected.families.process.recognized_syntax_only_count,0);
    assert.ok(rejected.families.process.unexplained_raw_value_difference_count>0);
  }
  const unrelated=audit({...tuple,unrelated_speed:"10%"},{...wire,unrelated_speed:["10%"]});
  assert.equal(unrelated.families.process.recognized_syntax_only_count,5);
  assert.equal(unrelated.families.process.unexplained_raw_value_difference_count,1);
  console.log("PASS: complete pinned overhang scalar/vector tuple syntax only; partial, changed and malformed tuples remain unexplained");
}

// Exact source-declared process names are not aliases for the unverified
// filament keys. Classification neither forwards values nor reduces gaps.
{
  const processKeys=["seam_slope_type","seam_slope_conditional","scarf_angle_threshold",
    "scarf_overhang_threshold","scarf_joint_speed","scarf_joint_flow_ratio",
    "seam_slope_start_height","seam_slope_entire_loop","seam_slope_min_length",
    "seam_slope_steps","seam_slope_inner_walls"];
  const filamentKeys=["filament_scarf_seam_type","filament_scarf_height",
    "filament_scarf_gap","filament_scarf_length"];
  const makeKeys=keys=>Object.fromEntries(keys.map(k=>[k,"PRIVATE_SCARF_SENTINEL"]));
  const input={...full,
    process:{...full.process,...makeKeys(processKeys),filament_scarf_gap:"15%",seam_slope_unknown:"0"},
    filament:{...full.filament,...makeKeys(filamentKeys),seam_slope_type:"none",filament_scarf_unknown:"0"},
    machine:{...full.machine,seam_slope_type:"none"}};
  const a=auditProfileCoverage(input,restricted);
  const pg=a.families.process.not_forwarded_keys_by_role;
  const fg=a.families.filament.not_forwarded_keys_by_role;
  assert.deepEqual(pg["scarf-process-option"],[...processKeys].sort());
  assert.deepEqual(fg["unverified-filament-scarf-option"],[...filamentKeys].sort());
  assert.deepEqual(pg["unverified-filament-scarf-option"],[]);
  assert.deepEqual(fg["scarf-process-option"],[]);
  assert.ok(pg.unclassified.includes("filament_scarf_gap")&&pg.unclassified.includes("seam_slope_unknown"));
  assert.ok(fg.unclassified.includes("seam_slope_type")&&fg.unclassified.includes("filament_scarf_unknown"));
  assert.ok(a.families.machine.not_forwarded_keys_by_role.unclassified.includes("seam_slope_type"));
  assert.equal(a.total_not_forwarded_count,report.total_not_forwarded_count+20);
  for(const row of Object.values(a.families))
    assert.deepEqual(Object.values(row.not_forwarded_keys_by_role).flat().sort(),row.not_forwarded_keys);
  assert.equal(a.full_profile_parity_established,false);
  assert.equal(a.native_vs_wasm_gcode_compared,false);
  assert.equal(a.print_ready,false);
  assert.ok(!JSON.stringify(a).includes("PRIVATE_SCARF_SENTINEL"));
  const forwarded=auditProfileCoverage(input,{...restricted,
    process:{settings:{...restricted.process.settings,seam_slope_type:"none"}}});
  assert.ok(!forwarded.families.process.not_forwarded_keys_by_role["scarf-process-option"].includes("seam_slope_type"));
  assert.equal(forwarded.full_profile_parity_established,false);
  assert.deepEqual(report.families.process.not_forwarded_keys_by_role["scarf-process-option"],[]);
  console.log("PASS: scarf process and unresolved filament keys classified separately; no defaults, alias mapping or parity promotion");
}
