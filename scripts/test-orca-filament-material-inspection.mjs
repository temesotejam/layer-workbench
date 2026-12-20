import assert from "node:assert/strict";
import {inspectOrcaFilamentMaterialVectors,inspectOrcaFilamentBedVectors,inspectOrcaModelBedEvidence,ORCA_FILAMENT_MATERIAL_SOURCE} from "./orca-filament-material-inspection.mjs";

const profile={
  type:"filament",name:"U1 test",sourceByKey:Object.fromEntries(
    ["nozzle_temperature","nozzle_temperature_initial_layer",
     "filament_flow_ratio","filament_max_volumetric_speed","filament_diameter"]
    .map(k=>[k,"U1 child"])),
  settings:{
    nozzle_temperature:["220","220"],
    nozzle_temperature_initial_layer:["220","220"],
    filament_flow_ratio:["0.98","0.98"],
    filament_max_volumetric_speed:["15","15"],
    filament_diameter:["1.75"]
  }
};
assert.equal(ORCA_FILAMENT_MATERIAL_SOURCE.commit,"40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19");
const report=inspectOrcaFilamentMaterialVectors(profile);
assert.equal(report.usableForPrinting,false);
assert.equal(report.requiresNativeVariantResolution,true);
assert.deepEqual(report.arrayLengths,[1,2],"filament diameter is NOT coerced to two nozzle-temperature variants");
assert.equal(report.hasMixedArrayLengths,true);
assert.deepEqual(report.scalarNativeVectorKeys,[]);
assert.deepEqual(report.fields.find(f=>f.key==="nozzle_temperature").numericValues,[220,220]);
assert.equal(report.fields.find(f=>f.key==="filament_flow_ratio").nativeType,"coFloatsNullable");
assert.deepEqual(report.fields.find(f=>f.key==="filament_max_volumetric_speed").numericValues,[15,15]);
report.fields[0].rawValues[0]="999";
assert.equal(profile.settings.nozzle_temperature[0],"220","audit must not mutate raw profile");

const prusa=inspectOrcaFilamentMaterialVectors({
  type:"filament",name:"Prusa scalar test",sourceByKey:{nozzle_temperature_initial_layer:"Prusa child"},
  settings:{nozzle_temperature_initial_layer:"230"}
});
assert.deepEqual(prusa.scalarNativeVectorKeys,["nozzle_temperature_initial_layer"]);
assert.equal(prusa.fields.find(f=>f.key==="nozzle_temperature_initial_layer").numericValues[0],230);
assert.equal(prusa.fields.find(f=>f.key==="nozzle_temperature").shape,"missing");
const nil=inspectOrcaFilamentMaterialVectors({
  type:"filament",name:"Nullable test",sourceByKey:{},
  settings:{filament_flow_ratio:["nil","1.03"]}
});
assert.deepEqual(nil.fields.find(f=>f.key==="filament_flow_ratio").numericValues,[null,1.03]);
assert.throws(()=>inspectOrcaFilamentMaterialVectors({type:"machine",name:"bad",settings:{},sourceByKey:{}}),/filament profile/);
for(const bad of [[],Array(1),Array(65).fill("220"),"oops","NaN",null,{},false,-2]){
  assert.throws(()=>inspectOrcaFilamentMaterialVectors({
    type:"filament",name:"bad",settings:{nozzle_temperature:bad},sourceByKey:{}
  }),/material setting/);
}
for(const bad of ["0","-1","Infinity","1e5","nil"]){
  assert.throws(()=>inspectOrcaFilamentMaterialVectors({
    type:"filament",name:"bad",settings:{filament_max_volumetric_speed:[bad]},sourceByKey:{}
  }),/material setting/);
}
assert.throws(()=>inspectOrcaFilamentMaterialVectors({
  type:"filament",name:"bad",settings:{nozzle_temperature:[200.5]},sourceByKey:{}
}),/material setting/);
console.log("PASS: material vector cardinalities, scalar native shapes, nullable values and fail-closed parsing");

const bedProfile={type:"filament",name:"Bed test",sourceByKey:{hot_plate_temp:"parent",hot_plate_temp_initial_layer:"child"},settings:{hot_plate_temp:["0","55"],hot_plate_temp_initial_layer:"60",cool_plate_temp:["150"],cool_plate_temp_initial_layer:["120"]}};
const beds=inspectOrcaFilamentBedVectors(bedProfile);
assert.equal(beds.plates.length,6);
assert.equal(beds.usableForPrinting,false);
assert.equal(beds.requiresNativeVariantResolution,true);
const hot=beds.plates.find(p=>p.plateType==="hot");
assert.deepEqual(hot.otherLayers.numericValues,[0,55]);
assert.deepEqual(hot.otherLayers.zeroUnsupportedIndices,[0]);
assert.equal(hot.otherLayers.source,"parent");
assert.equal(hot.firstLayer.source,"child");
assert.equal(hot.firstLayer.shape,"scalar");
assert.deepEqual(hot.firstLayer.numericValues,[60]);
assert.equal(beds.plates.find(p=>p.plateType==="textured").firstLayer.shape,"missing");
assert.deepEqual(beds.plates.find(p=>p.plateType==="cool").otherLayers.numericValues,[150]);
hot.otherLayers.rawValues[0]="90";
assert.equal(bedProfile.settings.hot_plate_temp[0],"0");
for(const [key,value] of [["supertack_plate_temp",121],["cool_plate_temp_initial_layer",121],["textured_cool_plate_temp_initial_layer",121],["hot_plate_temp",301],["eng_plate_temp",-1],["textured_plate_temp",2.5],["hot_plate_temp",[]],["hot_plate_temp",Array(1)],["hot_plate_temp","nil"]]){
  assert.throws(()=>inspectOrcaFilamentBedVectors({...bedProfile,settings:{[key]:value}}),/material setting/);
}
console.log("PASS: six native bed types, independent phase vectors, zero unsupported and source bounds");

const evidenceModel={type:"machine_model",machine_tech:"FFF",name:"Model test",
  not_support_bed_type:"Smooth Cool Plate;Engineering Plate;Smooth Cool Plate"};
const bedEvidence=inspectOrcaModelBedEvidence(evidenceModel,bedProfile);
const byPlate=(r,k)=>r.plates.find(p=>p.plateType===k);
assert.equal(bedEvidence.usableForPrinting,false);
assert.equal(bedEvidence.requiresNativeVariantResolution,true);
assert.deepEqual(bedEvidence.unmatchedLabels,[]);
assert.equal(byPlate(bedEvidence,"cool").modelEvidence,"explicitly-excluded");
assert.equal(byPlate(bedEvidence,"hot").modelEvidence,"not-listed");
assert.equal(byPlate(bedEvidence,"hot").firstLayerEvidence,"all-positive");
assert.equal(byPlate(bedEvidence,"hot").otherLayersEvidence,"mixed-zero-positive");
assert.equal(byPlate(bedEvidence,"textured").firstLayerEvidence,"missing");
const legacy=inspectOrcaModelBedEvidence({...evidenceModel,not_support_bed_type:"Cool Plate;Engineering Plate"},bedProfile);
assert.deepEqual(legacy.unmatchedLabels,["Cool Plate"]);
assert.equal(byPlate(legacy,"cool").modelEvidence,"unresolved-exclusion");
assert.equal(byPlate(legacy,"engineering").modelEvidence,"explicitly-excluded");
assert.equal(byPlate(inspectOrcaModelBedEvidence({...evidenceModel,not_support_bed_type:undefined},bedProfile),"hot").modelEvidence,"declaration-missing");
assert.equal(byPlate(inspectOrcaModelBedEvidence({...evidenceModel,not_support_bed_type:""},bedProfile),"hot").modelEvidence,"not-listed");
assert.equal(byPlate(inspectOrcaModelBedEvidence(evidenceModel,{...bedProfile,settings:{hot_plate_temp:["0"]}}),"hot").otherLayersEvidence,"all-zero");
for(const bad of [null,[],5,'"Smooth Cool Plate"',"x".repeat(1025),"x\ny"]){
  assert.throws(()=>inspectOrcaModelBedEvidence({...evidenceModel,not_support_bed_type:bad},bedProfile),/encoding/);
}
assert.throws(()=>inspectOrcaModelBedEvidence({...evidenceModel,machine_tech:"SLA"},bedProfile),/FFF/);
assert.equal(evidenceModel.not_support_bed_type,"Smooth Cool Plate;Engineering Plate;Smooth Cool Plate");
console.log("PASS: model bed label exclusions and independent filament phase evidence; no compatibility inference");
