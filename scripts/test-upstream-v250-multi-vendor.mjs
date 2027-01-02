// Check real pinned v2.5.0 vendor JSON, not merely synthetic catalog cases.
// This test does not claim that four-tool U1 slicing is implemented.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {extractOrcaVendorCatalog,selectOrcaFilamentPreset} from "./orca-vendor-catalog.mjs";
import {resolveOrcaProfileFamily} from "./orca-profile-collection.mjs";
import {resolveFullOrcaProfileFamily,inspectOrcaNozzleVector,inspectOrcaArraySettings,inspectOrcaVendorAlias,inspectOrcaLibraryAliasExclusionCandidates,inspectOrcaLibraryPrinterExclusion} from "./orca-full-profile.mjs";
import {inspectOrcaFilamentRouting} from "./orca-filament-routing.mjs";
import {inspectOrcaFilamentMaterialVectors,inspectOrcaMachineDefaultBedEvidence} from "./orca-filament-material-inspection.mjs";
import {inspectOrcaVariantInputs} from "./orca-variant-input-inspection.mjs";

const multi=JSON.parse(readFileSync("upstream-v250-multi-vendor-fixture.json","utf8"));
const global=JSON.parse(readFileSync("upstream-v250-filament-fixture.json","utf8"));
assert.equal(multi.upstream_commit,global.upstream_commit,"fixtures must share pinned commit");
assert.equal(multi.upstream_commit,"40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19");

const catalog=extractOrcaVendorCatalog([
  ...multi.vendors,
  {name:global.vendor_index.name,index:global.vendor_index,files:global.files}
]);
assert.deepEqual(catalog.vendorNames,["Snapmaker","Prusa","OrcaFilamentLibrary"]);
function vendor(name) {
  const found=catalog.vendors.find(v=>v.name===name);
  assert.ok(found,"expected vendor missing: "+name);
  assert.equal(found.entryCount,11,"expected full bounded root-to-leaf ancestry");
  assert.equal(found.models.length,1);
  assert.equal(found.records.length,10);
  return found;
}
function assertAncestry(vendorRecord,type,expected) {
  const records=vendorRecord.records.filter(r=>r.type===type);
  assert.deepEqual(records.map(r=>r.name),expected,type+" inheritance names");
  for(let i=1;i<records.length;i++)
    assert.equal(records[i].inherits,records[i-1].name,
      type+" ancestor must be the indexed record, not an invented fallback");
  assert.ok(!records[0].inherits,"root ancestor must not reference a missing parent");
  return records;
}
const snap=vendor("Snapmaker");
const u1=snap.records.find(r=>r.name==="Snapmaker U1 (0.4 nozzle)");
assert.equal(u1?.type,"machine");
assert.equal(u1.inherits,"fdm_U1");
assert.deepEqual(u1.nozzle_diameter,["0.4","0.4","0.4","0.4"]);
assert.match(u1.machine_start_gcode,/PRINT_START/);
const snapFilament=snap.records.find(r=>r.name==="Snapmaker PLA Basic @U1");
assert.deepEqual(snapFilament?.compatible_printers,["Snapmaker U1 (0.4 nozzle)"]);
assert.equal(snap.models[0].name,"Snapmaker U1");

assertAncestry(snap,"machine",["fdm_klipper","fdm_toolchanger","fdm_U1","Snapmaker U1 (0.4 nozzle)"]);
assertAncestry(snap,"filament",["Snapmaker PLA Basic @U1 base","Snapmaker PLA Basic @U1"]);
assertAncestry(snap,"process",["fdm_process_U1","fdm_process_U1_common",
  "fdm_process_U1_0.20","0.20 Standard @Snapmaker U1 (0.4 nozzle)"]);
// The restricted one-extruder WASM config importer must refuse four nozzles,
// not silently substitute the first vector element.
assert.throws(()=>resolveOrcaProfileFamily(snap.records,"machine","Snapmaker U1 (0.4 nozzle)"),
  /Multi-extruder setting not supported/);

const prusa=vendor("Prusa");
assert.equal(prusa.models[0].name,"Prusa MK4S");
assert.ok(prusa.records.some(r=>r.name==="Prusa MK4S 0.4 nozzle"));
assert.ok(prusa.records.some(r=>r.name==="0.20mm STRUCTURAL @MK4S 0.4"));

assertAncestry(prusa,"machine",["fdm_machine_common","fdm_machine_common_nextruder",
  "fdm_machine_common_mk4s","Prusa MK4S 0.4 nozzle"]);
assertAncestry(prusa,"filament",["fdm_filament_common","fdm_filament_pla",
  "Generic PLA @Prusa MK4S"]);
assertAncestry(prusa,"process",["fdm_process_common","process_common_mk4s",
  "0.20mm STRUCTURAL @MK4S 0.4"]);

const specialized=selectOrcaFilamentPreset(catalog,"Generic PLA","Prusa MK4S 0.4 nozzle");
assert.equal(specialized.vendor,"Prusa");
assert.equal(specialized.name,"Generic PLA @Prusa MK4S");
assert.equal(specialized.selectionReason,"printer-specific alias override");

const fallback=selectOrcaFilamentPreset(catalog,"Generic PLA","Snapmaker U1 (0.4 nozzle)");
assert.equal(fallback.vendor,"OrcaFilamentLibrary");
assert.equal(fallback.name,"Generic PLA @System");
assert.equal(fallback.selectionReason,"global @System fallback");

// Original multi-extruder shape must remain intact: this is not an approved
// one-extruder nozzle diameter or printer-specific G-code configuration.
assert.equal(u1.nozzle_diameter.length,4);

// The source-only resolver merges EVERY indexed native setting without turning
// the 4-nozzle printer into a single-extruder WASM configuration.
const snapFull=resolveFullOrcaProfileFamily(snap.records,"machine","Snapmaker U1 (0.4 nozzle)");
assert.deepEqual(snapFull.chain,["fdm_klipper","fdm_toolchanger","fdm_U1","Snapmaker U1 (0.4 nozzle)"]);
assert.deepEqual([...snapFull.settings.nozzle_diameter],["0.4","0.4","0.4","0.4"]);
assert.equal(snapFull.sourceByKey.nozzle_diameter,"Snapmaker U1 (0.4 nozzle)");
assert.equal(snapFull.settings.machine_start_gcode,u1.machine_start_gcode);
assert.deepEqual(inspectOrcaNozzleVector(snapFull).nozzleDiametersMm,[0.4,0.4,0.4,0.4]);
assert.equal(inspectOrcaNozzleVector(snapFull).supportedBySingleToolWasmAdapter,false);
assert.equal(snapFull.usableForPrinting,false);
// Synthetic explicit routing over *real* pinned U1 nozzle metadata. This does
// not assert the shipped U1 preset contains this map or that WASM can print it.
const simulatedRouting=inspectOrcaFilamentRouting(snapFull,["1","4","2","3"]);
assert.deepEqual(simulatedRouting.routing.map(x=>x.extruderIndex),[0,3,1,2]);
assert.deepEqual(simulatedRouting.routing.map(x=>x.nozzleDiameterMm),[0.4,0.4,0.4,0.4]);
assert.equal(simulatedRouting.usableForPrinting,false);
assert.throws(()=>inspectOrcaFilamentRouting(snapFull,[5]),/outside available nozzle/);
const snapArrays=inspectOrcaArraySettings(snapFull);
console.log("Snapmaker U1 inherited array settings:",JSON.stringify(snapArrays));
assert.ok(snapArrays.possiblePerToolVectors.includes("nozzle_diameter"));
const snapProcess=resolveFullOrcaProfileFamily(snap.records,"process","0.20 Standard @Snapmaker U1 (0.4 nozzle)");
assert.equal(snapProcess.chain.length,4);
assert.ok(Object.keys(snapProcess.settings).length>10);
const snapMaterial=resolveFullOrcaProfileFamily(snap.records,"filament","Snapmaker PLA Basic @U1");
assert.equal(snapMaterial.chain.length,2);
assert.deepEqual([...snapMaterial.settings.compatible_printers],["Snapmaker U1 (0.4 nozzle)"]);
const u1Material=inspectOrcaFilamentMaterialVectors(snapMaterial);
assert.deepEqual(u1Material.arrayLengths,[1,2],
  "real U1 material has two thermal/flow variants but one filament diameter");
assert.equal(u1Material.hasMixedArrayLengths,true);
assert.deepEqual(u1Material.fields.find(f=>f.key==="nozzle_temperature").numericValues,[220,220]);
assert.deepEqual(u1Material.fields.find(f=>f.key==="filament_flow_ratio").numericValues,[0.98,0.98]);
assert.deepEqual(u1Material.fields.find(f=>f.key==="filament_max_volumetric_speed").numericValues,[15,15]);
assert.equal(u1Material.usableForPrinting,false);
const u1VariantInputs=inspectOrcaVariantInputs(snapFull,snapMaterial);
assert.equal(u1VariantInputs.physicalNozzleCount,4);
assert.deepEqual(u1VariantInputs.machineInputs.extruder_type,null);
assert.deepEqual(u1VariantInputs.machineInputs.extruder_variant_list,
  Array(4).fill("Direct Drive Standard,Direct Drive High Flow"),
  "real pinned U1 has four comma-delimited variant declarations, not a missing list");
assert.ok(u1VariantInputs.nativeResolutionInputsMissing.includes("machine.extruder_type"),
  "real U1 still lacks this optional inspector input: never guess it from nozzle count");
assert.equal(u1VariantInputs.selectedVariantIndex,null,
  "do not infer two filament material entries as four physical nozzle variants");
assert.equal(u1VariantInputs.usableForPrinting,false);
const prusaMaterial=resolveFullOrcaProfileFamily(prusa.records,"filament","Generic PLA @Prusa MK4S");
const prusaAudit=inspectOrcaFilamentMaterialVectors(prusaMaterial);
assert.ok(prusaAudit.scalarNativeVectorKeys.includes("nozzle_temperature_initial_layer"),
  "pinned Prusa leaf JSON uses a scalar where native ConfigDef declares coInts");
assert.equal(prusaAudit.fields.find(f=>f.key==="nozzle_temperature_initial_layer").numericValues[0],230);

const prusaFull=resolveFullOrcaProfileFamily(prusa.records,"machine","Prusa MK4S 0.4 nozzle");
assert.equal(prusaFull.chain.length,4);
assert.equal(inspectOrcaNozzleVector(prusaFull).toolCount,1);

console.log("PASS: actual v2.5.0 multi-vendor complete ancestry, full-option preservation, four-tool inspection and filament precedence");

const u1Default=inspectOrcaMachineDefaultBedEvidence(snapFull,snap.models[0],snapMaterial);
assert.equal(u1Default.rawDefault,"Textured PEI Plate");
assert.equal(u1Default.source,"fdm_U1");
assert.equal(u1Default.plateType,"textured");
assert.equal(u1Default.declaration,"explicit-enum");
assert.equal(u1Default.usableForPrinting,false);
const mk4sDefault=inspectOrcaMachineDefaultBedEvidence(prusaFull,prusa.models[0],prusaMaterial);
assert.equal(mk4sDefault.declaration,"missing");
assert.equal(mk4sDefault.plateEvidence,null,"Do not invent a model-dependent native fallback");
console.log("PASS: pinned U1 inherited textured plate default and absent MK4S default; no effective selection or printing inferred");

// Positive source witness: reuse already fetched, pinned vendor chains.
// Only instantiable leaves enter this bounded snapshot. No runtime preset
// collection, native expression evaluation or print approval is inferred.
const libraryVendor=catalog.vendors.find(v=>v.name==="OrcaFilamentLibrary");
assert.ok(libraryVendor);
const libraryGeneric=resolveFullOrcaProfileFamily(libraryVendor.records,"filament","Generic PLA @System");
const aliasSnapshot=[ [libraryVendor,libraryGeneric], [prusa,prusaMaterial], [snap,snapMaterial] ]
  .map(([v,p])=>{
    for(const record of v.records.filter(r=>r.type==="filament"&&p.chain.includes(r.name))){
      assert.ok(!Object.hasOwn(record,"alias"));
      assert.ok(!Object.hasOwn(record,"includes"));
    }
    assert.equal(p.settings.instantiation,"true");
    const alias=inspectOrcaVendorAlias(p.name,null);
    assert.equal(alias.source,"name-prefix");
    assert.equal(alias.nativeAliasVerified,false);
    return {name:p.name,vendorName:v.name,alias:alias.alias,
      compatiblePrinters:p.settings.compatible_printers};
  });
assert.deepEqual(aliasSnapshot.map(p=>p.alias),["Generic PLA","Generic PLA","Snapmaker PLA Basic"]);
assert.deepEqual(aliasSnapshot[0].compatiblePrinters,[]);
const expectedPrusa=["Prusa MK4S 0.25 nozzle","Prusa MK4S 0.3 nozzle","Prusa MK4S 0.4 nozzle","Prusa MK4S 0.5 nozzle"];
assert.deepEqual([...aliasSnapshot[1].compatiblePrinters].sort(),expectedPrusa);
const shadow=inspectOrcaLibraryAliasExclusionCandidates(aliasSnapshot,libraryGeneric.name);
assert.equal(shadow.status,"snapshot-candidates");
assert.deepEqual(shadow.candidatePrinters,expectedPrusa);
assert.deepEqual(shadow.contributingProfiles,["Generic PLA @Prusa MK4S"]);
assert.equal(shadow.nativeExclusionSetVerified,false);
assert.equal(shadow.usableForPrinting,false);
const candidateMetadata={vendorName:libraryVendor.name,excludedPrinters:shadow.candidatePrinters};
for(const name of expectedPrusa)
  assert.equal(inspectOrcaLibraryPrinterExclusion(libraryGeneric,{name,parentName:""},candidateMetadata).status,"exclusion-match");
assert.equal(inspectOrcaLibraryPrinterExclusion(libraryGeneric,{name:"Snapmaker U1 (0.4 nozzle)",parentName:""},candidateMetadata).status,"no-exclusion-match");
console.log("PASS: pinned Prusa Generic PLA shadows global alias in four declared printer names; bounded snapshot only");

// Synthetic condition over pinned real machine data. The actual upstream
// profiles are unchanged; this is not a claim of native selection parity.
const diagnosticFilamentName="Model condition witness @Diagnostic";
const diagnosticPath="filament/model-condition.json";
const modelWitnessCatalog=extractOrcaVendorCatalog([
  ...multi.vendors,
  {name:"Diagnostic",index:{name:"Diagnostic",version:"01.00.00.00",
    filament_list:[{name:diagnosticFilamentName,sub_path:diagnosticPath}]},
    files:{[diagnosticPath]:{type:"filament",name:diagnosticFilamentName,
      compatible_printers_condition:'printer_model == "Snapmaker U1"'}}}
]);
assert.equal(selectOrcaFilamentPreset(modelWitnessCatalog,"Model condition witness",
  "Snapmaker U1 (0.4 nozzle)","Snapmaker").name,diagnosticFilamentName);
assert.throws(()=>selectOrcaFilamentPreset(modelWitnessCatalog,"Model condition witness",
  "Prusa MK4S 0.4 nozzle","Prusa"),/No compatible filament preset/);
assert.throws(()=>selectOrcaFilamentPreset(modelWitnessCatalog,"Model condition witness",
  "Snapmaker U1 (0.4 nozzle)"),/Unresolved filament printer condition/);
console.log("PASS: synthetic model condition over actual pinned U1 and MK4S printer_model values");

// Synthetic count expression evaluated against pinned actual nozzle vectors.
const countWitnessName="Tool count witness @Diagnostic";
const countWitnessPath="filament/tool-count.json";
const countWitnessCatalog=extractOrcaVendorCatalog([
  ...multi.vendors,
  {name:"Diagnostic",index:{name:"Diagnostic",version:"01.00.00.00",
    filament_list:[{name:countWitnessName,sub_path:countWitnessPath}]},
    files:{[countWitnessPath]:{type:"filament",name:countWitnessName,
      compatible_printers_condition:"num_extruders == 4"}}}
]);
assert.equal(selectOrcaFilamentPreset(countWitnessCatalog,"Tool count witness",
  "Snapmaker U1 (0.4 nozzle)","Snapmaker").name,countWitnessName);
assert.throws(()=>selectOrcaFilamentPreset(countWitnessCatalog,"Tool count witness",
  "Prusa MK4S 0.4 nozzle","Prusa"),/No compatible filament preset/);
console.log("PASS: synthetic num_extruders condition over pinned U1 four-tool and MK4S one-tool vectors");


// Synthetic indexed diameter witnesses over unchanged official vectors.
const nozzleWitnessName="Nozzle diameter witness @Diagnostic";
const nozzleWitnessPath="filament/nozzle-diameter.json";
function nozzleWitnessCatalog(condition) {
  return extractOrcaVendorCatalog([
    ...multi.vendors,
    {name:"Diagnostic",index:{name:"Diagnostic",version:"01.00.00.00",
      filament_list:[{name:nozzleWitnessName,sub_path:nozzleWitnessPath}]},
      files:{[nozzleWitnessPath]:{type:"filament",name:nozzleWitnessName,
        compatible_printers_condition:condition}}}
  ]);
}
const nozzleZero=nozzleWitnessCatalog("nozzle_diameter[0] == 0.4");
for(const [printer,vendor] of [["Snapmaker U1 (0.4 nozzle)","Snapmaker"],["Prusa MK4S 0.4 nozzle","Prusa"]]) {
  assert.equal(selectOrcaFilamentPreset(nozzleZero,"Nozzle diameter witness",printer,vendor).name,nozzleWitnessName);
  assert.throws(()=>selectOrcaFilamentPreset(nozzleWitnessCatalog("nozzle_diameter[0] == 0.6"),
    "Nozzle diameter witness",printer,vendor),/No compatible filament preset/);
}
const nozzleFourth=nozzleWitnessCatalog("nozzle_diameter[3] == 0.4");
assert.equal(selectOrcaFilamentPreset(nozzleFourth,"Nozzle diameter witness","Snapmaker U1 (0.4 nozzle)","Snapmaker").name,nozzleWitnessName);
assert.throws(()=>selectOrcaFilamentPreset(nozzleFourth,"Nozzle diameter witness","Prusa MK4S 0.4 nozzle","Prusa"),/Unresolved filament printer condition/);
console.log("PASS: indexed nozzle diameter witness over pinned U1 and MK4S vectors; out-of-range refused");

// Integer ordering witnesses over the same source-pinned physical nozzle vectors.
for(const [condition,u1Matches,mk4sMatches] of [
  ["num_extruders > 1",true,false],["num_extruders >= 4",true,false],
  ["num_extruders < 4",false,true],["num_extruders <= 1",false,true]
]) {
  const witness=nozzleWitnessCatalog(condition);
  for(const [printer,vendor,matches] of [
    ["Snapmaker U1 (0.4 nozzle)","Snapmaker",u1Matches],
    ["Prusa MK4S 0.4 nozzle","Prusa",mk4sMatches]
  ]) {
    const select=()=>selectOrcaFilamentPreset(witness,"Nozzle diameter witness",printer,vendor);
    if(matches)assert.equal(select().name,nozzleWitnessName,condition);
    else assert.throws(select,/No compatible filament preset/,condition);
  }
}
console.log("PASS: ordered num_extruders witness over pinned U1 and MK4S physical nozzle vectors");
