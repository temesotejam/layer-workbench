// Check real pinned v2.5.0 vendor JSON, not merely synthetic catalog cases.
// This test does not claim that four-tool U1 slicing is implemented.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {extractOrcaVendorCatalog,selectOrcaFilamentPreset,inspectOrcaMachineModelVariant,inspectIndexedOrcaMachineSelection,inspectIndexedOrcaProcessSelection,inspectIndexedOrcaPresetSelection} from "./orca-vendor-catalog.mjs";
import {resolveOrcaProfileFamily} from "./orca-profile-collection.mjs";
import {resolveFullOrcaProfileFamily,inspectOrcaNozzleVector,inspectOrcaArraySettings} from "./orca-full-profile.mjs";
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

// Real upstream U1 config-only material base shares its leaf alias.
const u1Base=snap.records.find(r=>r.name==="Snapmaker PLA Basic @U1 base");
assert.equal(u1Base.instantiation,"false");
assert.equal(snapFilament.instantiation,"true");
const strictIdentity={requireFilamentId:true};
const selectedU1=selectOrcaFilamentPreset(catalog,"Snapmaker PLA Basic","Snapmaker U1 (0.4 nozzle)",strictIdentity);
assert.equal(selectedU1.name,snapFilament.name);
assert.equal(selectedU1.filamentId,"OFhmxnYw");
assert.deepEqual(selectedU1.filamentIdSource,{vendor:"Snapmaker",name:u1Base.name});
const specialized=selectOrcaFilamentPreset(catalog,"Generic PLA","Prusa MK4S 0.4 nozzle",strictIdentity);
assert.equal(specialized.vendor,"Prusa");
assert.equal(specialized.name,"Generic PLA @Prusa MK4S");
assert.equal(specialized.selectionReason,"printer-specific alias override");
assert.equal(specialized.filamentId,"OFDSrzZ8");
assert.deepEqual(specialized.filamentIdSource,{vendor:"Prusa",name:specialized.name});

const fallback=selectOrcaFilamentPreset(catalog,"Generic PLA","Snapmaker U1 (0.4 nozzle)",strictIdentity);
assert.equal(fallback.vendor,"OrcaFilamentLibrary");
assert.equal(fallback.name,"Generic PLA @System");
assert.equal(fallback.selectionReason,"global @System fallback");
assert.equal(fallback.filamentId,"OFDSrzZ8");
assert.deepEqual(fallback.filamentIdSource,{vendor:"OrcaFilamentLibrary",name:fallback.name});
console.log("PASS: strict system identity on pinned U1, MK4S and Generic PLA fallback");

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


// Pinned U1 uses four equal-diameter physical nozzles; MK4S inherits
// printer_variant from fdm_machine_common rather than stating it on the leaf.
const u1ModelVariant=inspectOrcaMachineModelVariant(snapFull,snap.models[0]);
assert.equal(u1ModelVariant.variant,"0.4");
assert.equal(u1ModelVariant.physicalNozzleCount,4);
assert.equal(u1ModelVariant.usableForPrinting,false);
const mk4sModelVariant=inspectOrcaMachineModelVariant(prusaFull,prusa.models[0]);
assert.equal(mk4sModelVariant.variant,"0.4");
assert.equal(mk4sModelVariant.physicalNozzleCount,1);
assert.equal(mk4sModelVariant.variantSource,"fdm_machine_common");
assert.equal(mk4sModelVariant.usableForPrinting,false);
console.log("PASS: pinned U1 and MK4S indexed model/variant and diameter set evidence");


// Bind the actual indexed machine to its own vendor before model inspection.
const selectedU1Machine=inspectIndexedOrcaMachineSelection(catalog,"Snapmaker",u1.name);
assert.deepEqual(selectedU1Machine.chain,snapFull.chain);
assert.equal(selectedU1Machine.physicalNozzleCount,4);
assert.equal(selectedU1Machine.usableForPrinting,false);
const selectedMK4SMachine=inspectIndexedOrcaMachineSelection(catalog,"Prusa","Prusa MK4S 0.4 nozzle");
assert.deepEqual(selectedMK4SMachine.chain,prusaFull.chain);
assert.equal(selectedMK4SMachine.variantSource,"fdm_machine_common");
assert.equal(selectedMK4SMachine.physicalNozzleCount,1);
assert.throws(()=>inspectIndexedOrcaMachineSelection(catalog,"Prusa",u1.name),/not indexed/);
console.log("PASS: pinned U1 and MK4S source-qualified indexed machine selection");


// The U1 process explicitly lists its machine; the pinned MK4S process
// instead uses a native expression. Do not infer its result without the
// native expression evaluator or confuse the two compatibility mechanisms.
const u1ProcessEvidence=inspectIndexedOrcaProcessSelection(catalog,"Snapmaker",u1.name,
  "0.20 Standard @Snapmaker U1 (0.4 nozzle)");
assert.equal(u1ProcessEvidence.compatibility,"explicit-match");
assert.equal(u1ProcessEvidence.listSource,u1ProcessEvidence.processName);
assert.deepEqual(u1ProcessEvidence.chain,snapProcess.chain);
assert.equal(u1ProcessEvidence.usableForPrinting,false);
const mk4sProcessEvidence=inspectIndexedOrcaProcessSelection(catalog,"Prusa","Prusa MK4S 0.4 nozzle",
  "0.20mm STRUCTURAL @MK4S 0.4");
assert.equal(mk4sProcessEvidence.compatibility,"condition-unresolved");
assert.equal(mk4sProcessEvidence.conditionSource,mk4sProcessEvidence.processName);
assert.equal(mk4sProcessEvidence.usableForPrinting,false);
console.log("PASS: pinned U1 explicit process compatibility and MK4S unresolved native condition");

// Native permits cross-vendor compatibility checks, not automatic acceptance.
// U1's real explicit list excludes MK4S; MK4S's native condition remains
// unresolved on U1. Neither cross-vendor result authorizes slicing.
const crossU1Process=inspectIndexedOrcaProcessSelection(catalog,"Prusa","Prusa MK4S 0.4 nozzle",
  u1ProcessEvidence.processName,{processVendor:"Snapmaker"});
assert.equal(crossU1Process.compatibility,"explicit-mismatch");
assert.equal(crossU1Process.machine.vendor,"Prusa");
assert.equal(crossU1Process.processVendor,"Snapmaker");
assert.equal(crossU1Process.usableForPrinting,false);
const crossMK4SProcess=inspectIndexedOrcaProcessSelection(catalog,"Snapmaker",u1.name,
  mk4sProcessEvidence.processName,{processVendor:"Prusa"});
assert.equal(crossMK4SProcess.compatibility,"condition-unresolved");
assert.equal(crossMK4SProcess.processVendor,"Prusa");
assert.equal(crossMK4SProcess.usableForPrinting,false);
console.log("PASS: pinned cross-vendor U1/MK4S process namespace and incompatible/unresolved evidence");

const mk4sRestricted=inspectIndexedOrcaProcessSelection(catalog,"Prusa","Prusa MK4S 0.4 nozzle",
  mk4sProcessEvidence.processName,{evaluateRestrictedCondition:true});
assert.equal(mk4sRestricted.compatibility,"condition-unresolved");
assert.equal(mk4sRestricted.conditionEvidence.status,"match");
assert.equal(mk4sRestricted.conditionEvidence.notesSource,"fdm_machine_common_mk4s");
assert.equal(mk4sRestricted.conditionEvidence.nozzleMatch,true);
assert.equal(mk4sRestricted.usableForPrinting,false);
const u1Restricted=inspectIndexedOrcaProcessSelection(catalog,"Snapmaker",u1.name,
  mk4sProcessEvidence.processName,{processVendor:"Prusa",evaluateRestrictedCondition:true});
assert.equal(u1Restricted.conditionEvidence.status,"unresolved",
  "do not synthesize native default notes when source chain lacks them");
console.log("PASS: pinned MK4S restricted condition source witness; missing U1 notes unresolved");

const u1Triple=inspectIndexedOrcaPresetSelection(catalog,"Snapmaker",u1.name,
  u1ProcessEvidence.processName,"Snapmaker PLA Basic");
assert.equal(u1Triple.filament.name,snapFilament.name);
assert.equal(u1Triple.filament.filamentId,"OFhmxnYw");
assert.equal(u1Triple.process.compatibility,"explicit-match");
assert.equal(u1Triple.machine.physicalNozzleCount,4);
assert.equal(u1Triple.usableForPrinting,false);
const mk4sTriple=inspectIndexedOrcaPresetSelection(catalog,"Prusa","Prusa MK4S 0.4 nozzle",
  mk4sProcessEvidence.processName,"Generic PLA",{evaluateRestrictedCondition:true});
assert.equal(mk4sTriple.filament.name,specialized.name);
assert.equal(mk4sTriple.process.conditionEvidence.status,"match");
assert.equal(mk4sTriple.sourceStatus,"condition-unresolved");
assert.equal(mk4sTriple.usableForPrinting,false);
console.log("PASS: pinned U1 and MK4S combined machine/process/filament selection; source evidence only");
