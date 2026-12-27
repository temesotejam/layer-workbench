// Check actual, pinned v2.5.0 upstream filament records fetched by CI.
// Assertions are on the authoritative source files, not synthetic fixtures.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {extractVendorProfileRecords,listVendorProfileEntries,resolveSparseIndexedOrcaFamily,resolveSparseIndexedOrcaProfiles,planSparseIndexedFilamentChain,resolveFullSparseIndexedFilament,resolveFullSparseIndexedOrcaFamily} from "./orca-vendor-index.mjs";
import {resolveOrcaProfileFamily} from "./orca-profile-collection.mjs";
import {makeRestrictedInitConfig} from "./slice-stl.mjs";
import {resolveFullOrcaProfileFamily,inspectOrcaOverhangSpeedTokens} from "./orca-full-profile.mjs";
import {inspectOrcaFilamentBedVectors,inspectOrcaModelBedEvidence} from "./orca-filament-material-inspection.mjs";

const fixture=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
assert.equal(fixture.upstream_commit,"40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19");
assert.equal(fixture.vendor_index.name,"OrcaFilamentLibrary");
const indexed=extractVendorProfileRecords(fixture.vendor_index,fixture.files);
assert.equal(indexed.records.length,3);
assert.equal(indexed.entryCount,3);
const resolved=resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System");
assert.deepEqual(resolved.chain,["fdm_filament_common","fdm_filament_pla","Generic PLA @System"]);
// The PLA base, not the generic child or the engine default, supplies 50%.
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).overhang_fan_threshold),
  [["95%"],["50%"],undefined]);
assert.deepEqual(resolved.settings.overhang_fan_threshold,["50%"]);
assert.ok(!resolved.unsupported.includes("overhang_fan_threshold"));
console.log("PASS: pinned common 95% overridden by PLA base 50%, retained by Generic PLA");
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).overhang_fan_speed),
  [["100"],undefined,undefined]);
assert.deepEqual(resolved.settings.overhang_fan_speed,["100"]);
assert.ok(!resolved.unsupported.includes("overhang_fan_speed"));
assert.deepEqual(makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved}).overhang_fan_speed,["100"]);
console.log("PASS: pinned inherited overhang fan speed 100 percent, init wire only");
for(const [key,chainValues] of [
  ["fan_min_speed",[["35"],["100"],undefined]],
  ["fan_max_speed",[["100"],undefined,undefined]],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(resolved.settings[key],["100"]);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved})[key],["100"]);
}
console.log("PASS: pinned inherited PLA min/max ordinary cooling fan speeds 100/100, init wire only");
for(const [key,chainValues,expected] of [
  ["close_fan_the_first_x_layers",[["3"],["1"],undefined],["1"]],
  ["full_fan_speed_layer",[["0"],undefined,undefined],["0"]],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(resolved.settings[key],expected);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved})[key],expected);
}
console.log("PASS: pinned inherited PLA cooling layer counts 1/0, init wire only");
for(const [key,chainValues,expected] of [
  ["fan_cooling_layer_time",[["60"],["100"],undefined],["100"]],
  ["slow_down_layer_time",[["8"],["4"],undefined],["4"]],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(resolved.settings[key],expected);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved})[key],expected);
}
console.log("PASS: pinned inherited PLA fan/slowdown layer-time thresholds 100/4 seconds, init wire only");
for(const [key,chainValues,expected] of [
  ["slow_down_for_layer_cooling",[["1"],undefined,undefined],["1"]],
  ["slow_down_min_speed",[["10"],["10"],undefined],["10"]],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(resolved.settings[key],expected);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved})[key],expected);
}
console.log("PASS: pinned inherited PLA cooling slowdown enabled and 10 mm/s floor, init wire only");
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).reduce_fan_stop_start_freq),
  [["0"],["1"],undefined]);
assert.deepEqual(resolved.settings.reduce_fan_stop_start_freq,["1"]);
assert.ok(!resolved.unsupported.includes("reduce_fan_stop_start_freq"));
const coolingWire=makeRestrictedInitConfig({machine:{settings:{nozzle_diameter:"0.4",printable_height:"250"}},filament:resolved});
assert.deepEqual(coolingWire.reduce_fan_stop_start_freq,["1"]);
// The selected upstream chain omits this key; do not inject its native default.
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).dont_slow_down_outer_wall),
  [undefined,undefined,undefined]);
assert.equal(resolved.settings.dont_slow_down_outer_wall,undefined);
assert.equal(coolingWire.dont_slow_down_outer_wall,undefined);
console.log("PASS: pinned PLA fan keep-on 0 -> 1, outer-wall toggle omitted, init wire only");
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).additional_cooling_fan_speed),
  [undefined,["70"],undefined]);
assert.deepEqual(resolved.settings.additional_cooling_fan_speed,["70"]);
assert.ok(!resolved.unsupported.includes("additional_cooling_fan_speed"));
assert.deepEqual(coolingWire.additional_cooling_fan_speed,["70"]);
assert.equal(coolingWire.auxiliary_fan,undefined);
console.log("PASS: pinned PLA auxiliary cooling speed 70 percent, init wire only; machine capability not enabled");
for(const [key,expected] of [["filament_density","1.24"],["filament_cost","20"]]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [["0"],[expected],undefined]);
  assert.deepEqual(resolved.settings[key],[expected]);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(coolingWire[key],[expected]);
}
console.log("PASS: pinned common zero -> PLA density 1.24 g/cm³ and cost 20 money/kg, init wire only");
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).filament_shrink),
  [["100%"],undefined,undefined]);
assert.deepEqual(resolved.settings.filament_shrink,["100%"]);
assert.ok(!resolved.unsupported.includes("filament_shrink"));
assert.deepEqual(coolingWire.filament_shrink,["100%"]);
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).filament_shrinkage_compensation_z),
  [undefined,undefined,undefined]);
assert.equal(coolingWire.filament_shrinkage_compensation_z,undefined);
console.log("PASS: pinned XY 100% inherited, Z omitted; no geometry parity claim");
for(const [key,chainValues,expected] of [
  ["temperature_vitrification",[["100"],["45"],undefined],"45"],
  ["nozzle_temperature_range_low",[undefined,["190"],undefined],"190"],
  ["nozzle_temperature_range_high",[undefined,["240"],undefined],"240"],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),chainValues);
  assert.deepEqual(resolved.settings[key],[expected]);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(coolingWire[key],[expected]);
}
assert.equal(coolingWire.nozzle_temperature,"220");
console.log("PASS: pinned PLA softening 45 C and recommended nozzle range 190–240 C; actual nozzle setpoint preserved");
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n).required_nozzle_HRC),
  [["3"],undefined,undefined]);
assert.deepEqual(resolved.settings.required_nozzle_HRC,["3"]);
assert.ok(!resolved.unsupported.includes("required_nozzle_HRC"));
assert.deepEqual(coolingWire.required_nozzle_HRC,["3"]);
console.log("PASS: pinned Generic PLA inherits required nozzle HRC 3; requirement wire only, no compatibility claim");
for(const key of ["filament_soluble","filament_is_support","activate_air_filtration"]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [["0"],undefined,undefined]);
  assert.deepEqual(resolved.settings[key],["0"]);
  assert.ok(!resolved.unsupported.includes(key));
  assert.deepEqual(coolingWire[key],["0"]);
}
for(const key of ["during_print_exhaust_fan_speed","complete_print_exhaust_fan_speed"]){
  assert.ok(resolved.unsupported.includes(key));
  assert.equal(Object.hasOwn(coolingWire,key),false);
}
console.log("PASS: pinned PLA inherits explicit OFF soluble/support and air-filtration flags; exhaust speeds remain unsupported");
assert.equal(resolved.settings.nozzle_temperature,"220");
assert.deepEqual(resolved.settings.nozzle_temperature_initial_layer,["220"]);
assert.ok(!resolved.unsupported.includes("nozzle_temperature_initial_layer"));
assert.ok(resolved.unsupported.includes("hot_plate_temp"),
  "Native bed-type temperature handling must remain explicitly unsupported");
assert.deepEqual(resolved.settings.filament_diameter,["1.75"],
  "Pinned v2.5.0 common filament profile supplies one 1.75mm diameter");
assert.ok(!resolved.unsupported.includes("filament_diameter"));
assert.deepEqual(resolved.settings.filament_flow_ratio,["0.98"],
  "Pinned official PLA inherits the 0.98 single-filament native flow ratio");
assert.ok(!resolved.unsupported.includes("filament_flow_ratio"));
assert.ok(resolved.unsupported.includes("filament_max_volumetric_speed"),
  "Official Generic PLA defines a six-variant volumetric limit; do not silently pick one");
assert.equal(resolved.settings.filament_max_volumetric_speed,undefined);
const ddHighFlow=resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",
  {filamentVariant:"Direct Drive High Flow"});
assert.deepEqual(ddHighFlow.settings.filament_max_volumetric_speed,["21"]);
assert.equal(ddHighFlow.selectedFilamentVariant.index,1);
const bowdenExtra=resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",
  {filamentVariant:"Bowden Extra High Flow"});
assert.deepEqual(bowdenExtra.settings.filament_max_volumetric_speed,["30"]);
assert.equal(bowdenExtra.selectedFilamentVariant.index,5);
console.log("PASS: pinned six-value Generic PLA maps explicit variant index 1=21, 5=30 mm3/s");
assert.deepEqual(resolved.compatible,[]);
assert.equal(resolved.record.name,"Generic PLA @System");
const hotBed=resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",{plateType:"hot"});
assert.equal(hotBed.settings.nozzle_temperature,"220");
assert.equal(hotBed.settings.bed_temperature,"55");
assert.equal(hotBed.selectedBed.plateType,"hot");
assert.equal(hotBed.selectedBed.source,"fdm_filament_pla");
assert.ok(!hotBed.unsupported.includes("hot_plate_temp"));
assert.deepEqual(hotBed.settings.hot_plate_temp_initial_layer,["55"]);
assert.deepEqual(hotBed.settings.hot_plate_temp,["55"]);
assert.equal(hotBed.settings.curr_bed_type,"High Temp Plate");
assert.equal(hotBed.selectedBed.initialLayerSource,"fdm_filament_pla");
assert.equal(hotBed.selectedBed.initialLayerTemperature,"55");
assert.ok(!hotBed.unsupported.includes("hot_plate_temp_initial_layer"));
console.log("PASS: official inherited hot-plate and first-layer temperatures 55 C selected explicitly");

assert.ok(resolved.unsupported.length>=10,
  "Real shipped preset must not be misrepresented as fully supported");
console.log("PASS: pinned real OrcaSlicer v2.5.0 Generic PLA @System indexed inheritance");
console.log("Confirmed native nozzle temperature:",resolved.settings.nozzle_temperature);
console.log("Confirmed native inherited flow ratio:",JSON.stringify(resolved.settings.filament_flow_ratio));
console.log("Unsupported official fields across selected chain:",resolved.unsupported.length);

for(const key of ["filament_retraction_length","filament_retraction_speed","filament_deretraction_speed","filament_retract_restart_extra"]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [["nil"],undefined,undefined],"Pinned official nullable inheritance "+key);
  for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
    assert.deepEqual(profile.settings[key],["nil"]);
    assert.ok(!profile.unsupported.includes(key));
  }
}
console.log("PASS: pinned Generic PLA preserves three inherited native nil retraction overrides");

const hopKey="filament_z_hop";
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[hopKey]),
  [["nil"],undefined,undefined],"Pinned official nullable Z-hop height inheritance");
for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
  assert.deepEqual(profile.settings[hopKey],["nil"]);
  assert.ok(!profile.unsupported.includes(hopKey));
}
console.log("PASS: pinned Generic PLA preserves inherited native nil Z-hop height");
const travelThresholdKey="filament_retraction_minimum_travel";
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[travelThresholdKey]),
  [["nil"],undefined,undefined],"Pinned official nullable travel threshold inheritance");
for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
  assert.deepEqual(profile.settings[travelThresholdKey],["nil"]);
  assert.ok(!profile.unsupported.includes(travelThresholdKey));
}
console.log("PASS: pinned Generic PLA preserves inherited native nil travel threshold");

const hopTypeKey="filament_z_hop_types";
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[hopTypeKey]),
  [["nil"],undefined,undefined],"Pinned official nullable Z-hop mode inheritance");
for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
  assert.deepEqual(profile.settings[hopTypeKey],["nil"]);
  assert.ok(!profile.unsupported.includes(hopTypeKey));
}
console.log("PASS: pinned Generic PLA preserves inherited native nil Z-hop mode");

for(const key of ["filament_wipe","filament_wipe_distance","filament_retract_when_changing_layer"]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [["nil"],undefined,undefined],"Pinned official nullable wipe inheritance: "+key);
  for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
    assert.deepEqual(profile.settings[key],["nil"]);
    assert.ok(!profile.unsupported.includes(key));
  }
}
console.log("PASS: pinned Generic PLA preserves inherited native nil wipe and distance");

const beforeWipeKey="filament_retract_before_wipe",afterWipeKey="filament_retract_after_wipe";
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[beforeWipeKey]),
  [["nil"],undefined,undefined]);
assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[afterWipeKey]),
  [undefined,undefined,undefined]);
for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
  assert.deepEqual(profile.settings[beforeWipeKey],["nil"]);
  assert.ok(!profile.unsupported.includes(beforeWipeKey));
  assert.equal(profile.settings[afterWipeKey],undefined);
}
console.log("PASS: pinned Generic PLA preserves nil before-wipe override and absent after-wipe override");

for(const key of ["filament_retract_lift_above","filament_retract_lift_below"]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [undefined,undefined,undefined],"Pinned Generic PLA omits "+key);
  for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed])
    assert.equal(profile.settings[key],undefined,"Do not fabricate an absent nullable override");
}
console.log("PASS: pinned Generic PLA omits both filament lift gates");

const fullBedProfile=resolveFullOrcaProfileFamily(indexed.records,"filament","Generic PLA @System");
// Source audit at 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19:
// The library still ships four filament_scarf_* keys, but PrintConfig.cpp
// registers process seam_slope_* settings (L6545–6651), not these names.
// PrintConfig.hpp and GCode.cpp also lack those filament identifiers.
// Preserve raw source evidence, do not invent a mapping or claim native support.
for(const [key,parent,pla,value,source] of [
  ["filament_scarf_seam_type","none","none","none","fdm_filament_pla"],
  ["filament_scarf_height","10%",undefined,"10%","fdm_filament_common"],
  ["filament_scarf_gap","0%","15%","15%","fdm_filament_pla"],
  ["filament_scarf_length","10",undefined,"10","fdm_filament_common"],
]){
  assert.deepEqual(resolved.chain.map(n=>indexed.records.find(p=>p.name===n)[key]),
    [[parent],pla===undefined?undefined:[pla],undefined]);
  assert.deepEqual(fullBedProfile.settings[key],[value]);
  assert.equal(fullBedProfile.sourceByKey[key],source);
  for(const profile of [resolved,ddHighFlow,bowdenExtra,hotBed]){
    assert.ok(profile.unsupported.includes(key),"Keep unverified scarf field unsupported: "+key);
    assert.equal(Object.hasOwn(profile.settings,key),false);
    const machine={settings:{nozzle_diameter:"0.4",printable_height:"250"}};
    assert.equal(Object.hasOwn(makeRestrictedInitConfig({machine,filament:profile}),key),false);
    const forged={...profile,settings:{...profile.settings,[key]:[value]}};
    assert.throws(()=>makeRestrictedInitConfig({machine,filament:forged}),
      new RegExp("Unsupported restricted filament init key: "+key));
  }
}
assert.equal(fullBedProfile.usableForPrinting,false);
console.log("PASS: four pinned filament scarf fields preserved with provenance, excluded from init and explicitly unsupported; no inferred process mapping");
const bedVectors=inspectOrcaFilamentBedVectors(fullBedProfile);
assert.equal(bedVectors.plates.length,6);
assert.equal(bedVectors.usableForPrinting,false);
const hotVectors=bedVectors.plates.find(p=>p.plateType==="hot");
assert.deepEqual(hotVectors.otherLayers.numericValues,[55]);
assert.deepEqual(hotVectors.firstLayer.numericValues,[55]);
assert.equal(hotVectors.otherLayers.source,"fdm_filament_pla");
assert.equal(hotVectors.firstLayer.source,"fdm_filament_pla");
for(const plate of bedVectors.plates)for(const field of [plate.otherLayers,plate.firstLayer]){
  const raw=fullBedProfile.settings[field.key];
  if(raw===undefined){assert.equal(field.shape,"missing");continue;}
  assert.deepEqual(field.rawValues,Array.isArray(raw)?raw:[raw]);
  assert.deepEqual(field.numericValues,field.rawValues.map(Number));
  assert.deepEqual(field.zeroUnsupportedIndices,field.numericValues.flatMap((v,i)=>v===0?[i]:[]));
  assert.equal(field.source,fullBedProfile.sourceByKey[field.key]);
}
console.log("PASS: pinned Generic PLA six-plate source inspection (not variant resolution or application)");

// Cross the actual restricted session.init JSON boundary using the unchanged
// source-pinned filament chain. The generic machine is deliberately a test
// fixture; this is neither a compatibility decision nor an engine execution.
const testMachine={settings:{nozzle_diameter:"0.4",printable_height:"250"}};
const toInit=filament=>makeRestrictedInitConfig({machine:testMachine,filament});
const implicit=toInit(resolved);
assert.equal(implicit.curr_bed_type,undefined,"Never infer a plate selection");
const plateKeys=bedVectors.plates.flatMap(p=>[p.otherLayers.key,p.firstLayer.key]);
for(const key of plateKeys)assert.ok(!Object.hasOwn(implicit,key),"Unselected native vector: "+key);
const report=[];
for(const plate of bedVectors.plates){
  const steady=plate.otherLayers,first=plate.firstLayer;
  // The pinned PLA chain omits both Textured Cool phases. Missing
  // declarations differ from explicit zero (Engineering Plate).
  if(steady.shape==="missing"||first.shape==="missing"){
    assert.equal(plate.plateType,"textured-cool");
    assert.equal(steady.shape,"missing");
    assert.equal(first.shape,"missing");
    assert.throws(()=>resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",
      {plateType:plate.plateType}),/plate temperature missing/);
    report.push({plate:plate.plateType,steadyC:null,firstC:null,status:"missing-rejected"});
    continue;
  }
  // Multi-value variants must never be treated as single-tool values.
  for(const field of [steady,first])assert.equal(field.length,1,"Expected pinned single-value phase: "+field.key);
  const [steadyC]=steady.numericValues,[firstC]=first.numericValues;
  if(steadyC===0||firstC===0){
    assert.throws(()=>resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",
      {plateType:plate.plateType}),/unsupported by filament/);
    report.push({plate:plate.plateType,steadyC,firstC,status:"zero-rejected"});
    continue;
  }
  const selected=resolveOrcaProfileFamily(indexed.records,"filament","Generic PLA @System",
    {plateType:plate.plateType});
  const wire=JSON.parse(JSON.stringify(toInit(selected)));
  assert.deepEqual(wire[steady.key],[String(steadyC)]);
  assert.deepEqual(wire[first.key],[String(firstC)]);
  assert.equal(wire.bed_temperature,String(steadyC));
  assert.equal(wire.nozzle_temperature,"220");
  assert.deepEqual(wire.nozzle_temperature_initial_layer,["220"]);
  assert.deepEqual(wire.filament_flow_ratio,["0.98"]);
  assert.equal(wire.filament_max_volumetric_speed,undefined,"No implicit variant");
  for(const key of plateKeys.filter(k=>k!==steady.key&&k!==first.key))
    assert.ok(!Object.hasOwn(wire,key),"Unselected native vector leaked: "+key);
  report.push({plate:plate.plateType,steadyC,firstC,status:"init-json-verified"});
}
assert.equal(report.length,6);
assert.deepEqual(report.map(p=>[p.plate,p.status]),[
  ["supertack","init-json-verified"],["cool","init-json-verified"],
  ["textured-cool","missing-rejected"],["engineering","zero-rejected"],
  ["hot","init-json-verified"],["textured","init-json-verified"]
]);
console.log("PINNED_PLA_TEMPERATURE_INIT_WITNESS "+JSON.stringify(report));
console.log("PASS: source-pinned PLA bed/nozzle phases cross restricted init JSON boundary, not engine or printer parity");

const modelFixture=JSON.parse(readFileSync("upstream-v250-bed-model-fixture.json","utf8"));
assert.equal(modelFixture.upstream_commit,fixture.upstream_commit);
assert.equal(modelFixture.model.name,"Bambu Lab H2S");
assert.equal(modelFixture.model.not_support_bed_type,"Cool Plate");
const modelEvidence=inspectOrcaModelBedEvidence(modelFixture.model,fullBedProfile);
assert.deepEqual(modelEvidence.unmatchedLabels,["Cool Plate"],
  "Pinned H2S uses a serialized name unlike the native sidebar label; do not silently alias");
assert.equal(modelEvidence.plates.find(p=>p.plateType==="cool").modelEvidence,"unresolved-exclusion");
assert.equal(modelEvidence.plates.find(p=>p.plateType==="hot").firstLayerEvidence,"all-positive");
assert.equal(modelEvidence.usableForPrinting,false);
console.log("PASS: pinned H2S exclusion label mismatch and independent Generic PLA evidence (not validated pairing)");

 // Full source indexes are metadata only, not full downloaded profile bundles.
 // Check the actual pinned 1,441 + 1,367 entries with the same guards used by
 // extraction; do not accept absent profile payloads for slicing.
 {
   const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
   assert.equal(full.upstream_commit,fixture.upstream_commit);
   const inventories=full.indexes.map(listVendorProfileEntries);
   assert.deepEqual(inventories.map(x=>x.vendor),["OrcaFilamentLibrary","Creality"]);
   assert.deepEqual(inventories.map(x=>x.entries.length),[1441,1367]);
   const [global,creality]=inventories;
   assert.equal(global.entries.filter(e=>e.type==="filament").length,1441);
   assert.deepEqual(Object.fromEntries(["machine","process","filament","machine_model"]
     .map(type=>[type,creality.entries.filter(e=>e.type===type).length])),
     {machine:122,process:416,filament:772,machine_model:57});
   for(const subset of [fixture,JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"))]){
     const inventory=inventories.find(x=>x.vendor===subset.vendor_index.name);
     const expected=new Map(inventory.entries.map(e=>[e.type+":"+e.name,e.path]));
     for(const entry of listVendorProfileEntries(subset.vendor_index).entries)
       assert.equal(expected.get(entry.type+":"+entry.name),entry.path);
   }
   console.log("PASS: full pinned vendor index metadata (1441 global + 1367 Creality entries); selected fixture paths preserved");
 }

// Actual full index plus only the three already-downloaded PLA chain records.
{
  const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
  const sparse=resolveSparseIndexedOrcaFamily(full.indexes[0],fixture.files,"filament","Generic PLA @System");
  assert.deepEqual(sparse.chain,resolved.chain);
  assert.deepEqual(sparse.settings,resolved.settings);
  assert.deepEqual(sparse.unsupported,resolved.unsupported);
  assert.equal(sparse.source.entries,1441);
  assert.equal(sparse.source.loadedRecords,3);
  const cr=JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"));
  const extracted=extractVendorProfileRecords(cr.vendor_index,cr.files);
  for(const [type,selected] of [["machine","Creality CR-10 0.4 nozzle"],["process","0.20mm Standard @Creality CR-10 0.4 nozzle"]]){
    const supplied=Object.fromEntries(Object.entries(cr.files).filter(([,record])=>record.type===type));
    const family=resolveSparseIndexedOrcaFamily(full.indexes[1],supplied,type,selected);
    const expected=resolveOrcaProfileFamily(extracted.records,type,selected);
    assert.deepEqual(family.chain,expected.chain);
    assert.deepEqual(family.settings,expected.settings);
    assert.deepEqual(family.unsupported,expected.unsupported);
    assert.equal(family.source.entries,1367);
    assert.equal(family.source.loadedRecords,3);
  }
  console.log("PASS: full pinned indexes resolve sparse PLA, CR-10 machine and process chains from only three records each");
}

// Explicit machine/process vendor plus global filament library; compare to
// the existing restricted collection resolver, not full native compatibility.
{
  const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
  const cr=JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"));
  const selection={machine:"Creality CR-10 0.4 nozzle",filament:"Generic PLA @System",
    process:"0.20mm Standard @Creality CR-10 0.4 nozzle"};
  const sources={filament:{index:full.indexes[0],files:fixture.files}};
  for(const type of ["machine","process"])sources[type]={index:full.indexes[1],
    files:Object.fromEntries(Object.entries(cr.files).filter(([,record])=>record.type===type))};
  const actual=resolveSparseIndexedOrcaProfiles(sources,selection);
  for(const type of ["machine","filament","process"]){
    const expected=resolveOrcaProfileFamily(Object.values(sources[type].files),type,selection[type]);
    assert.deepEqual(actual[type],expected);
    assert.equal(actual.sources[type].loadedRecords,3);
  }
  assert.equal(actual.sources.filament.vendor,"OrcaFilamentLibrary");
  assert.equal(actual.sources.machine.vendor,"Creality");
  assert.equal(actual.sources.process.vendor,"Creality");
  assert.deepEqual(actual.filament.compatible,[]);
  assert.ok(actual.process.compatible.includes(selection.machine));
  const airKey="support_air_filtration";
  const machineRecords=Object.values(sources.machine.files);
  assert.deepEqual(actual.machine.chain.map(n=>machineRecords.find(p=>p.name===n)[airKey]),
    ["0",undefined,"0"]);
  assert.equal(actual.machine.settings[airKey],"0");
  assert.ok(!actual.machine.unsupported.includes(airKey));
  const airWire=makeRestrictedInitConfig(actual);
  assert.equal(airWire[airKey],"0");
  assert.deepEqual(airWire.activate_air_filtration,["0"]);
  for(const key of ["during_print_exhaust_fan_speed","complete_print_exhaust_fan_speed"])
    assert.equal(Object.hasOwn(airWire,key),false);
  console.log("PASS: pinned CR-10 scalar machine air filtration OFF and PLA vector OFF; exhaust speed wire still excluded");
  console.log("PASS: source-pinned CR-10 plus global PLA sparse selection (nine records; restricted compatibility only)");
}


// The actual indexes share base names. Keep file identities vendor-qualified,
// even if a library record with the same name has already been supplied.
{
  const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
  const global={index:full.indexes[0],files:fixture.files};
  const local={index:full.indexes[1],files:{}};
  const sameName="fdm_filament_pla";
  const localEntry=listVendorProfileEntries(local.index).entries.find(e=>e.type==="filament"&&e.name===sameName);
  const globalEntry=listVendorProfileEntries(global.index).entries.find(e=>e.type==="filament"&&e.name===sameName);
  assert.equal(localEntry.path,"filament/fdm_filament_pla.json");
  assert.equal(globalEntry.path,"filament/base/fdm_filament_pla.json");
  const plan=planSparseIndexedFilamentChain(local,global,sameName);
  assert.equal(plan.status,"missing-file");
  assert.equal(plan.required.vendor,"Creality");
  assert.equal(plan.required.path,localEntry.path);
  const actual=planSparseIndexedFilamentChain(global,null,"Generic PLA @System");
  assert.equal(actual.status,"complete");
  assert.deepEqual(actual.chain.map(e=>e.name),resolved.chain);
  assert.ok(actual.chain.every(e=>e.vendor==="OrcaFilamentLibrary"));
  assert.equal(planSparseIndexedFilamentChain({...global,files:{}},null,"Generic PLA @System").status,"missing-file");
  console.log("PASS: pinned full-index duplicate base identity and actual PLA acquisition plan");
}

// Same pinned real PLA records, through the new inspection-only entry point.
{
  const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
  const actual=resolveFullSparseIndexedFilament({index:full.indexes[0],files:fixture.files},null,"Generic PLA @System");
  const expected=resolveFullOrcaProfileFamily(Object.values(fixture.files),"filament","Generic PLA @System");
  assert.deepEqual(actual.settings,expected.settings);
  assert.deepEqual(actual.chain,expected.chain);
  assert.deepEqual(actual.sourceByKey,expected.sourceByKey);
  for(const [key,name] of Object.entries(expected.sourceByKey)){
    const source=actual.sourceIdentityByKey[key];
    assert.equal(source.name,name);
    assert.equal(source.vendor,"OrcaFilamentLibrary");
    assert.equal(fixture.files[source.path].name,name);
  }
  assert.equal(actual.usableForPrinting,false);
  console.log("PASS: pinned Generic PLA full-token settings and source-qualified provenance match existing resolver");
}

// Use real fixed upstream machine and process chains without dropping raw
// options. This is a full-token inspection comparison, not native PrintConfig
// effective equivalence or permission to use these settings for slicing.
{
  const full=JSON.parse(readFileSync("upstream-v250-full-indexes.json","utf8"));
  const cr=JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"));
  assert.equal(cr.upstream_commit,fixture.upstream_commit);
  for(const [type,selected] of [["machine","Creality CR-10 0.4 nozzle"],["process","0.20mm Standard @Creality CR-10 0.4 nozzle"]]){
    const supplied=Object.fromEntries(Object.entries(cr.files).filter(([,record])=>record.type===type));
    const actual=resolveFullSparseIndexedOrcaFamily(full.indexes[1],supplied,type,selected);
    const expected=resolveFullOrcaProfileFamily(Object.values(supplied),type,selected);
    assert.deepEqual(actual.settings,expected.settings);
    assert.deepEqual(actual.chain,expected.chain);
    assert.deepEqual(actual.sourceByKey,expected.sourceByKey);
    assert.equal(actual.source.loadedRecords,3);
    assert.equal(actual.source.entries,1367);
    assert.equal(actual.usableForPrinting,false);
    for(const [key,name] of Object.entries(expected.sourceByKey)){
      const source=actual.sourceIdentityByKey[key];
      assert.equal(source.name,name);
      assert.equal(source.vendor,"Creality");
      assert.equal(supplied[source.path].name,name);
      assert.deepEqual(actual.settings[key],expected.settings[key]);
    }
    const restricted=resolveOrcaProfileFamily(Object.values(supplied),type,selected);
    assert.ok(restricted.unsupported.length>0);
    assert.ok(restricted.unsupported.every(key=>Object.hasOwn(actual.settings,key)));
    console.log("PINNED_FULL_SPARSE_FAMILY "+JSON.stringify({type,records:actual.source.loadedRecords,fullKeys:Object.keys(actual.settings).length,restrictedUnsupported:restricted.unsupported.length,usableForPrinting:false}));
  }
}

// Source-pinned overhang declarations: preserve units and nullable/vector
// shape, never convert to effective nozzle or actual path speed.
{
  const cr=JSON.parse(readFileSync("upstream-v250-creality-fixture.json","utf8"));
  const selected="0.20mm Standard @Creality CR-10 0.4 nozzle";
  const records=Object.values(cr.files);
  const full=resolveFullOrcaProfileFamily(records,"process",selected);
  const report=inspectOrcaOverhangSpeedTokens(full);
  assert.deepEqual(report.fields.map(f=>f.tokens),[
    [{kind:"boolean",value:true}],[{kind:"mm/s",value:0}],
    [{kind:"percent",value:50}],[{kind:"percent",value:30}],[{kind:"percent",value:10}]
  ]);
  assert.ok(report.fields.every(f=>f.shape==="scalar" && f.source===selected));
  assert.equal(report.requiresNativeVariantResolution,true);
  assert.equal(report.requiresPathReferenceSpeed,true);
  assert.equal(report.usableForPrinting,false);
  const restricted=resolveOrcaProfileFamily(records,"process",selected);
  assert.equal(full.settings.detect_overhang_wall,"1");
  assert.equal(restricted.settings.detect_overhang_wall,"1");
  assert.ok(!restricted.unsupported.includes("detect_overhang_wall"));
  assert.equal(full.settings.extra_perimeters_on_overhangs,"0");
  assert.equal(restricted.settings.extra_perimeters_on_overhangs,"0");
  assert.ok(!restricted.unsupported.includes("extra_perimeters_on_overhangs"));
  const extraParent={type:"process",name:"extra parent",extra_perimeters_on_overhangs:"0"};
  const extraChild={type:"process",name:"extra child",inherits:extraParent.name};
  assert.equal(resolveOrcaProfileFamily([extraParent,extraChild],"process",extraChild.name).settings.extra_perimeters_on_overhangs,"0");
  assert.equal(resolveOrcaProfileFamily([extraParent,{...extraChild,extra_perimeters_on_overhangs:"1"}],"process",extraChild.name).settings.extra_perimeters_on_overhangs,"1");
  for(const bad of [null,1,true,"nil",["1"]]){
    assert.throws(()=>resolveOrcaProfileFamily([extraParent,{...extraChild,extra_perimeters_on_overhangs:bad}],"process",extraChild.name),/Invalid native process enum/);
  }
  const detectionParent={type:"process",name:"detection parent",detect_overhang_wall:"1"};
  const detectionChild={type:"process",name:"detection child",inherits:detectionParent.name};
  assert.equal(resolveOrcaProfileFamily([detectionParent,detectionChild],"process",detectionChild.name).settings.detect_overhang_wall,"1");
  assert.equal(resolveOrcaProfileFamily([detectionParent,{...detectionChild,detect_overhang_wall:"0"}],"process",detectionChild.name).settings.detect_overhang_wall,"0");
  for(const bad of [null,1,true,"nil",["1"]]){
    assert.throws(()=>resolveOrcaProfileFamily([detectionParent,{...detectionChild,detect_overhang_wall:bad}],"process",detectionChild.name),/Invalid native process enum/);
  }
  const pinnedTuple={enable_overhang_speed:"1",overhang_1_4_speed:"0",
    overhang_2_4_speed:"50%",overhang_3_4_speed:"30%",overhang_4_4_speed:"10%"};
  for(const [key,token] of Object.entries(pinnedTuple)){
    assert.deepEqual(restricted.settings[key],[token]);
    assert.ok(!restricted.unsupported.includes(key));
  }
  // Shadow a valid inherited group with an unsupported nearer token.
  const parent={type:"process",name:"overhang parent",...pinnedTuple};
  for(const bad of ["nil","0%",["0"],0]){
    const child={type:"process",name:"overhang child",inherits:parent.name,overhang_1_4_speed:bad};
    const rejected=resolveOrcaProfileFamily([parent,child],"process",child.name);
    for(const key of Object.keys(pinnedTuple)){
      assert.equal(rejected.settings[key],undefined);
      assert.ok(rejected.unsupported.includes(key));
    }
  }
  const sample=settings=>resolveFullOrcaProfileFamily([{type:"process",name:"test",...settings}],"process","test");
  const vector=inspectOrcaOverhangSpeedTokens(sample({
    enable_overhang_speed:["0","nil","1"],overhang_1_4_speed:["0","0%","nil","12.5"]
  }));
  assert.deepEqual(vector.fields[0].tokens,[{kind:"boolean",value:false},{kind:"nullable",value:null},{kind:"boolean",value:true}]);
  assert.deepEqual(vector.fields[1].tokens,[{kind:"mm/s",value:0},{kind:"percent",value:0},{kind:"nullable",value:null},{kind:"mm/s",value:12.5}]);
  assert.equal(vector.fields[1].shape,"array");
  assert.equal(vector.fields[2].shape,"missing");
  for(const bad of ["-1","10%%","1e3","NaN",null,[],["1",null],true,12])
    assert.throws(()=>inspectOrcaOverhangSpeedTokens(sample({overhang_1_4_speed:bad})));
  for(const bad of ["2",true,[],["1","true"]])
    assert.throws(()=>inspectOrcaOverhangSpeedTokens(sample({enable_overhang_speed:bad})));
  console.log("PASS: pinned CR-10 overhang declarations preserve units and shape, not effective path speeds");
}
