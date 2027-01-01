import assert from "node:assert/strict";
import {extractOrcaVendorCatalog,selectOrcaFilamentPreset,inspectOrcaMachineModelVariant,inspectIndexedOrcaMachineSelection,inspectIndexedOrcaProcessSelection,inspectIndexedOrcaPresetSelection} from "./orca-vendor-catalog.mjs";

function vendor(name,nozzle) {
  const index={name,version:"01.00.00.00",machine_model_list:[],filament_list:[],process_list:[],
    machine_list:[{name:"Common Printer",sub_path:"machine/Common Printer.json"}]};
  const files={"machine/Common Printer.json":{type:"machine",name:"Common Printer",nozzle_diameter:[String(nozzle)],printable_height:"250"}};
  return {name,index,files};
}
const catalog=extractOrcaVendorCatalog([vendor("Vendor A",0.4),vendor("Vendor B",0.6)]);
assert.deepEqual(catalog.vendorNames,["Vendor A","Vendor B"]);
assert.equal(catalog.vendors[0].records[0].name,catalog.vendors[1].records[0].name);
assert.equal(catalog.vendors[0].namespace,"Vendor A");
assert.equal(catalog.vendors[1].namespace,"Vendor B");
assert.equal(catalog.vendors[0].records[0].nozzle_diameter[0],"0.4");
assert.equal(catalog.vendors[1].records[0].nozzle_diameter[0],"0.6");
assert.throws(()=>extractOrcaVendorCatalog([vendor("Same",0.4),vendor("Same",0.6)]),/Duplicate Orca vendor/);
assert.throws(()=>extractOrcaVendorCatalog([vendor("Outer",0.4),{...vendor("Inner",0.6),index:{...vendor("Inner",0.6).index,name:"Wrong"}}]),/mismatch/);
assert.throws(()=>extractOrcaVendorCatalog([]),/catalog size/);

function filamentVendor(name,profiles) {
  const filament_list=profiles.map((p,i)=>({name:p.name,sub_path:"filament/f"+i+".json"}));
  const files=Object.fromEntries(profiles.map((p,i)=>["filament/f"+i+".json",{type:"filament",...p}]));
  return {name,index:{name,version:"01.00.00.00",machine_model_list:[],machine_list:[],process_list:[],filament_list},files};
}
const globalFilaments=filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",filament_vendor:"Generic",filament_type:"PLA"}
]);
const tunedFilaments=filamentVendor("Snapmaker",[
  {name:"Generic PLA @Snapmaker U1",compatible_printers:["Snapmaker U1 0.4 nozzle"],filament_vendor:"Generic",filament_type:"PLA"}
]);
const filamentCatalog=extractOrcaVendorCatalog([globalFilaments,tunedFilaments]);
const selected=selectOrcaFilamentPreset(filamentCatalog,"Generic PLA","Snapmaker U1 0.4 nozzle");
assert.equal(selected.name,"Generic PLA @Snapmaker U1");
assert.equal(selected.selectionReason,"printer-specific alias override");
const fallback=selectOrcaFilamentPreset(filamentCatalog,"Generic PLA","Other Printer 0.4 nozzle");
assert.equal(fallback.name,"Generic PLA @System");
assert.equal(fallback.selectionReason,"global @System fallback");
assert.throws(()=>selectOrcaFilamentPreset(filamentCatalog,"Missing PLA","Other Printer"),/No compatible/);
const ambiguous=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Vendor A",[{name:"Generic PLA @A",compatible_printers:["Printer X"]}]),
  filamentVendor("Vendor B",[{name:"Generic PLA @B",compatible_printers:["Printer X"]}])
]);
assert.throws(()=>selectOrcaFilamentPreset(ambiguous,"Generic PLA","Printer X"),/Ambiguous/);
// Real Orca compatible_printers may be inherited; selection must use the
// nearest ancestor within the same vendor, not just the leaf's own JSON.
const inheritedCatalog=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Tuned",[
    {name:"local PLA base",compatible_printers:["Printer X"],filament_type:"PLA"},
    {name:"Generic PLA @Tuned",inherits:"local PLA base"}
  ])
]);
assert.equal(selectOrcaFilamentPreset(inheritedCatalog,"Generic PLA","Printer X").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(inheritedCatalog,"Generic PLA","Printer Y").vendor,
  "OrcaFilamentLibrary");
const disabledOverride=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Tuned",[
    {name:"local PLA base",compatible_printers:["Printer X"]},
    {name:"Generic PLA @Tuned",inherits:"local PLA base",compatible_printers:[]}
  ])
]);
assert.equal(selectOrcaFilamentPreset(disabledOverride,"Generic PLA","Printer X").vendor,
  "OrcaFilamentLibrary","Explicit empty child list must override inherited compatibility");
for(const invalid of ["Printer X",null,["Printer X","Printer X"],[null],[""]]) {
  const malformed=extractOrcaVendorCatalog([
    globalFilaments,
    filamentVendor("Tuned",[
      {name:"local PLA base",compatible_printers:invalid},
      {name:"Generic PLA @Tuned",inherits:"local PLA base"}
    ])
  ]);
  assert.throws(()=>selectOrcaFilamentPreset(malformed,"Generic PLA","Printer X"),
    /Invalid inherited compatible_printers/);
}
for(const [kind,base] of [
  ["missing",{name:"Generic PLA @Tuned",inherits:"absent base"}],
  ["cycle",{name:"Generic PLA @Tuned",inherits:"Generic PLA @Tuned"}]
]) {
  const bad=extractOrcaVendorCatalog([globalFilaments,filamentVendor("Tuned",[base])]);
  assert.throws(()=>selectOrcaFilamentPreset(bad,"Generic PLA","Printer X"),
    kind==="missing"?/Missing vendor filament ancestor/:/inheritance cycle/);
}
// A declared compatibility list is not evidence of a complete preset.
// An explicit child list wins, but must not hide a broken parent chain.
for(const [profiles,error] of [
  [[{name:"Generic PLA @Tuned",inherits:"absent",compatible_printers:["Printer X"]}], /Missing vendor filament ancestor/],
  [[{name:"Generic PLA @Tuned",inherits:"base",compatible_printers:["Printer X"]},{name:"base",inherits:"Generic PLA @Tuned"}], /inheritance cycle/],
  [[{name:"Generic PLA @Tuned",inherits:false,compatible_printers:["Printer X"]}], /Invalid vendor filament ancestor/],
  [[{name:"Generic PLA @Tuned",inherits:"absent",compatible_printers:[]}], /Missing vendor filament ancestor/]
]) {
  const broken=extractOrcaVendorCatalog([globalFilaments,filamentVendor("Tuned",profiles)]);
  assert.throws(()=>selectOrcaFilamentPreset(broken,"Generic PLA","Printer X"),error);
}
const childWins=extractOrcaVendorCatalog([globalFilaments,filamentVendor("Tuned",[
  {name:"base",compatible_printers:["Printer Y"]},
  {name:"Generic PLA @Tuned",inherits:"base",compatible_printers:["Printer X"]}
])]);
assert.equal(selectOrcaFilamentPreset(childWins,"Generic PLA","Printer X").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(childWins,"Generic PLA","Printer Y").vendor,"OrcaFilamentLibrary");
const brokenGlobal=extractOrcaVendorCatalog([filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",inherits:"absent",compatible_printers:["Printer X"]}
])]);
assert.throws(()=>selectOrcaFilamentPreset(brokenGlobal,"Generic PLA","Printer X"),/Missing vendor filament ancestor/);
console.log("PASS: explicit compatibility cannot conceal broken ancestry; child precedence preserved");

console.log("PASS: inherited filament compatibility, explicit override, malformed and cyclic ancestry");

console.log("PASS: multi-vendor namespaces, filament alias precedence and global fallback");

// A global alias is not an unconditional compatibility bypass. Pinned
// Preset.cpp checks nonempty exact lists first, then conditions. This
// limited catalog deliberately does not interpret native expressions.
function selectGlobal(profiles,printer="Printer X") {
  return selectOrcaFilamentPreset(extractOrcaVendorCatalog([
    filamentVendor("OrcaFilamentLibrary",profiles)
  ]),"Generic PLA",printer);
}
const globalLeaf={name:"Generic PLA @System"};
assert.equal(selectGlobal([{...globalLeaf,compatible_printers:["Printer X"]}]).name,globalLeaf.name);
assert.throws(()=>selectGlobal([{...globalLeaf,compatible_printers:["Printer Y"]}]),/No compatible/);
assert.throws(()=>selectGlobal([{...globalLeaf,inherits:"base"},{name:"base",compatible_printers:["Printer Y"]}]),/No compatible/);
assert.equal(selectGlobal([{...globalLeaf,inherits:"base",compatible_printers:[]},{name:"base",compatible_printers:["Printer Y"]}]).name,globalLeaf.name);
assert.throws(()=>selectGlobal([{...globalLeaf,compatible_printers_condition:"nozzle_diameter[0] == 0.4"}]),/No compatible/);
assert.throws(()=>selectGlobal([{...globalLeaf,inherits:"base",compatible_printers:[]},{name:"base",compatible_printers_condition:"nozzle_diameter[0] == 0.4"}]),/No compatible/);
assert.equal(selectGlobal([{...globalLeaf,inherits:"base",compatible_printers_condition:""},{name:"base",compatible_printers_condition:"false"}]).name,globalLeaf.name);
assert.equal(selectGlobal([{...globalLeaf,compatible_printers:["Printer X"],compatible_printers_condition:"false"}]).name,globalLeaf.name);
assert.throws(()=>selectGlobal([{...globalLeaf,compatible_printers_condition:[]}]),/Invalid inherited compatible_printers_condition/);
console.log("PASS: global fallback honors explicit printer restrictions and refuses unresolved native conditions");

 
// A vendor may inherit from the explicitly supplied system library, but
// local parent names take precedence and the library cannot inherit back.
const sharedLibrary=filamentVendor("OrcaFilamentLibrary",[
  {name:"shared root",compatible_printers:["Printer X"]},
  {name:"shared base",inherits:"shared root"},
  {name:"Generic PLA @System"}
]);
function selectShared(profiles,printer="Printer X",library=sharedLibrary,extra=[]) {
  return selectOrcaFilamentPreset(extractOrcaVendorCatalog([
    library,filamentVendor("Tuned",profiles),...extra
  ]),"Generic PLA",printer);
}
const sharedLeaf={name:"Generic PLA @Tuned",inherits:"shared base"};
assert.equal(selectShared([sharedLeaf]).vendor,"Tuned");
assert.equal(selectShared([sharedLeaf],"Printer Y").vendor,"OrcaFilamentLibrary");
assert.equal(selectShared([sharedLeaf,{name:"shared base",compatible_printers:["Printer Y"]}]).vendor,"OrcaFilamentLibrary");
assert.equal(selectShared([sharedLeaf,{name:"shared base",compatible_printers:["Printer Y"]}],"Printer Y").vendor,"Tuned");
assert.throws(()=>selectShared([sharedLeaf,{name:"shared base",inherits:"missing"}]),/Missing vendor filament ancestor/);
assert.throws(()=>selectShared([{...sharedLeaf,inherits:"other base"}],"Printer X",sharedLibrary,
  [filamentVendor("Other",[{name:"other base",compatible_printers:["Printer X"]}])]),/Missing vendor filament ancestor/);
const brokenLibrary=filamentVendor("OrcaFilamentLibrary",[
  {name:"shared base",inherits:"local root"},{name:"Generic PLA @System"}
]);
assert.throws(()=>selectShared([sharedLeaf,{name:"local root",compatible_printers:["Printer X"]}],
  "Printer X",brokenLibrary),/Missing vendor filament ancestor/);
const cycleLibrary=filamentVendor("OrcaFilamentLibrary",[
  {name:"shared base",inherits:"shared base"},{name:"Generic PLA @System"}
]);
assert.throws(()=>selectShared([sharedLeaf],"Printer X",cycleLibrary),/inheritance cycle/);
// The same name in different sources is not itself a cycle: local 'shared root'
// can reach the library's 'shared root' through a library-only intermediate.
assert.equal(selectShared([sharedLeaf,{name:"shared base",inherits:"bridge"},
  {name:"shared root",inherits:"bridge"}],"Printer X",
  filamentVendor("OrcaFilamentLibrary",[
    {name:"bridge",inherits:"shared base"},{name:"shared base",compatible_printers:["Printer X"]},
    {name:"Generic PLA @System"}
  ])).vendor,"Tuned");
console.log("PASS: bounded one-way filament library ancestry, local precedence and source-qualified cycles");

// Config-only bases can share a material alias and must not shadow a
// selectable global or printer-specific leaf. Instantiation is leaf metadata,
// not inherited: a true child may inherit settings from a false base.
const hiddenBase={name:"Generic PLA @base",instantiation:"false",compatible_printers:["Printer X"]};
const visibleLeaf={name:"Generic PLA @Tuned",instantiation:"true",inherits:hiddenBase.name};
assert.equal(selectShared([hiddenBase]).vendor,"OrcaFilamentLibrary");
assert.equal(selectShared([hiddenBase,visibleLeaf]).name,visibleLeaf.name);
assert.throws(()=>selectGlobal([{...globalLeaf,instantiation:"false"}]),/No compatible/);
for(const value of [true,false,null,"TRUE","",1,[]]) {
  assert.throws(()=>selectShared([{...visibleLeaf,compatible_printers:["Printer X"],instantiation:value}]),
    /Invalid filament instantiation/);
}
console.log("PASS: config-only filament bases excluded from selection, retained for inheritance");

// Native resolves explicit alias from the effective config, falling back to
// the name prefix when empty. Hidden ancestors still contribute metadata.
const explicitAlias={name:"Different Name @Tuned",alias:"Generic PLA",compatible_printers:["Printer X"],instantiation:"true"};
assert.equal(selectShared([explicitAlias]).name,explicitAlias.name);
const aliasBase={name:"alias base",alias:"Generic PLA",instantiation:"false",compatible_printers:["Printer X"]};
const aliasChild={name:"Different Name @Tuned",inherits:aliasBase.name,instantiation:"true"};
assert.equal(selectShared([aliasBase,aliasChild]).name,aliasChild.name);
assert.equal(selectShared([aliasBase,{...aliasChild,alias:""}]).vendor,"OrcaFilamentLibrary");
assert.equal(selectShared([aliasBase,{...aliasChild,alias:"Other PLA"}]).vendor,"OrcaFilamentLibrary");
assert.throws(()=>selectShared([{...explicitAlias,alias:[]}]),/Invalid inherited filament alias/);
assert.throws(()=>selectShared([{...explicitAlias,includes:["other"]}]),/Unsupported filament includes/);
assert.throws(()=>selectShared([explicitAlias,{...explicitAlias,name:"Second @Tuned"}]),/Ambiguous/);
console.log("PASS: explicit and inherited filament aliases, empty fallback, ambiguity and unsupported includes");

 // Identity is not the alias and is not a slicing setting. Empty leaf IDs
 // inherit; absent IDs remain explicit null for legacy diagnostic fixtures.
const idBase={...aliasBase,filament_id:"OFbase123"};
const idLeaf={...aliasChild,filament_id:""};
const inheritedId=selectShared([idBase,idLeaf]);
assert.equal(inheritedId.filamentId,"OFbase123");
assert.deepEqual(inheritedId.filamentIdSource,{vendor:"Tuned",name:idBase.name});
const ownId=selectShared([idBase,{...idLeaf,filament_id:"OFleaf456"}]);
assert.equal(ownId.filamentId,"OFleaf456");
assert.deepEqual(ownId.filamentIdSource,{vendor:"Tuned",name:idLeaf.name});
const sharedIdLibrary=filamentVendor("OrcaFilamentLibrary",[
  {name:"shared root",filament_id:"OFshared",compatible_printers:["Printer X"]},
  {name:"shared base",inherits:"shared root"},{name:"Generic PLA @System"}
]);
const crossId=selectShared([sharedLeaf],"Printer X",sharedIdLibrary);
assert.equal(crossId.filamentId,"OFshared");
assert.deepEqual(crossId.filamentIdSource,{vendor:"OrcaFilamentLibrary",name:"shared root"});
assert.equal(selectShared([sharedLeaf]).filamentId,null);
assert.equal(selectShared([sharedLeaf]).filamentIdSource,null);
for(const badId of [null,[],3,"   ","a".repeat(161)]) {
  assert.throws(()=>selectShared([idBase,{...idLeaf,filament_id:badId}]),/Invalid inherited filament_id/);
}
console.log("PASS: filament ID evidence, explicit override, empty inheritance, library provenance and missing/malformed IDs");

// Strict source diagnostics must not silently select a material without an
// identity or downgrade a broken specific match to an otherwise valid global.
const strictOptions={requireFilamentId:true};
const strictLibrary=filamentVendor("OrcaFilamentLibrary",[
  {...globalLeaf,filament_id:"OFglobal"}
]);
function strictSelection(profiles,printer="Printer X",library=strictLibrary) {
  return selectOrcaFilamentPreset(extractOrcaVendorCatalog([
    library,filamentVendor("Tuned",profiles)
  ]),"Generic PLA",printer,strictOptions);
}
assert.throws(()=>strictSelection([explicitAlias]),/Missing required system filament_id: Different Name @Tuned/);
assert.equal(strictSelection([idBase,idLeaf]).filamentId,"OFbase123");
assert.equal(strictSelection([explicitAlias],"Printer Y").filamentId,"OFglobal");
assert.throws(()=>strictSelection([],"Printer X",globalFilaments),/Missing required system filament_id: Generic PLA @System/);
assert.equal(strictSelection([sharedLeaf],"Printer X",sharedIdLibrary).filamentId,"OFshared");
assert.throws(()=>selectOrcaFilamentPreset(filamentCatalog,"Generic PLA","Other Printer",{requireFilamentId:"true"}),/Invalid filament ID requirement/);
console.log("PASS: opt-in strict system filament identity; missing IDs reject without fallback");


// Model names are distinct from hardware IDs; compare diameter sets rather
// than assuming that a 0.4 variant represents just one physical tool.
const indexedModel={type:"machine_model",name:"Printer X",model_id:"hardware-42",nozzle_diameter:"0.4;0.4+0.6;0.8HF"};
function machineVariant(variant,nozzles,printerModel="Printer X") {
  return {type:"machine",settings:{printer_model:printerModel,printer_variant:variant,nozzle_diameter:nozzles},
    sourceByKey:{printer_model:"base",printer_variant:"base",nozzle_diameter:"leaf"}};
}
const fourTools=inspectOrcaMachineModelVariant(machineVariant("0.4",["0.4","0.4","0.4","0.4"]),indexedModel);
assert.equal(fourTools.physicalNozzleCount,4);
assert.equal(fourTools.variantSource,"base");
assert.equal(fourTools.usableForPrinting,false);
assert.deepEqual(inspectOrcaMachineModelVariant(machineVariant("0.4+0.6",["0.6","0.4","0.4"]),indexedModel).nozzleDiametersMm,[0.6,0.4,0.4]);
assert.equal(inspectOrcaMachineModelVariant(machineVariant("0.8HF",["0.8"]),indexedModel).variant,"0.8HF");
assert.throws(()=>inspectOrcaMachineModelVariant(machineVariant("0.4",["0.4"],"hardware-42"),indexedModel),/model name/);
assert.throws(()=>inspectOrcaMachineModelVariant(machineVariant("0.6",["0.6"]),indexedModel),/not declared/);
assert.throws(()=>inspectOrcaMachineModelVariant(machineVariant("0.4+0.6",["0.4","0.4"]),indexedModel),/diameter set mismatch/);
assert.throws(()=>inspectOrcaMachineModelVariant(machineVariant(undefined,["0.4"]),indexedModel),/printer_variant/);
assert.throws(()=>inspectOrcaMachineModelVariant(machineVariant("0.4",["0.4"]),{...indexedModel,nozzle_diameter:"0.4;;0.6"}),/Unsupported model variant token/);
console.log("PASS: indexed machine model/variant identity and nozzle diameter set evidence");


// Selection must bind model and preset to the same vendor, not just a name.
const selectionBase={type:"machine",name:"base",instantiation:"false",printer_model:"Printer X",printer_variant:"0.4",nozzle_diameter:["0.4"]};
const selectionLeaf={type:"machine",name:"Printer X 0.4",instantiation:"true",inherits:"base"};
function selectionVendor(name,records,models=[indexedModel]) {return {name,records,models};}
function auditSelection(records,models=[indexedModel],others=[]) {
  return inspectIndexedOrcaMachineSelection({vendors:[selectionVendor("A",records,models),...others]},"A",selectionLeaf.name);
}
const selectedMachine=auditSelection([selectionBase,selectionLeaf]);
assert.deepEqual(selectedMachine.chain,["base",selectionLeaf.name]);
assert.equal(selectedMachine.vendor,"A");
assert.equal(selectedMachine.physicalNozzleCount,1);
assert.equal(selectedMachine.usableForPrinting,false);
assert.throws(()=>auditSelection([selectionBase,{...selectionLeaf,instantiation:"false"}]),/instantiated/);
assert.throws(()=>auditSelection([selectionBase,{...selectionLeaf,instantiation:undefined}]),/instantiated/);
assert.throws(()=>auditSelection([selectionLeaf],[],[selectionVendor("B",[selectionBase])]),/Missing indexed machine ancestor/);
assert.throws(()=>auditSelection([selectionBase,selectionLeaf],[],[selectionVendor("B",[])]),/model not uniquely indexed/);
assert.throws(()=>auditSelection([selectionBase,selectionLeaf],[indexedModel,indexedModel]),/model not uniquely indexed/);
assert.throws(()=>auditSelection([{...selectionBase,includes:["other"]},selectionLeaf]),/Unsupported indexed machine includes/);
assert.throws(()=>auditSelection([{...selectionBase,inherits:selectionLeaf.name},selectionLeaf]),/inheritance cycle/);
assert.throws(()=>auditSelection([selectionBase]),/not indexed/);
// A catalog can contain more than the full resolver's per-family input cap.
const unrelated=Array.from({length:100},(_,i)=>({...selectionBase,name:"unused "+i}));
assert.deepEqual(auditSelection([selectionBase,selectionLeaf,...unrelated]).chain,["base",selectionLeaf.name]);
console.log("PASS: explicit vendor machine selection, bounded local ancestry, model identity and config-only rejection");


// A process selection is tied to a verified indexed system machine; native
// conditions are never guessed from names or evaluated as JavaScript.
const processBase={type:"process",name:"process base",instantiation:"false",
  compatible_printers:[selectionLeaf.name],compatible_printers_condition:"false"};
const processLeaf={type:"process",name:"process leaf",instantiation:"true",inherits:processBase.name};
function auditProcess(records,others=[]) {
  return inspectIndexedOrcaProcessSelection({vendors:[
    selectionVendor("A",[selectionBase,selectionLeaf,...records]),...others
  ]},"A",selectionLeaf.name,processLeaf.name);
}
const processMatch=auditProcess([processBase,processLeaf]);
assert.equal(processMatch.compatibility,"explicit-match");
assert.deepEqual(processMatch.chain,[processBase.name,processLeaf.name]);
assert.equal(processMatch.listSource,processBase.name);
assert.equal(processMatch.usableForPrinting,false);
assert.equal(auditProcess([processBase,{...processLeaf,compatible_printers:["another printer"]}]).compatibility,"explicit-mismatch");
assert.equal(auditProcess([processBase,{...processLeaf,compatible_printers:[]}]).compatibility,"condition-unresolved");
assert.equal(auditProcess([processBase,{...processLeaf,compatible_printers:[],compatible_printers_condition:""}]).compatibility,"no-declared-restriction");
assert.equal(auditProcess([processBase,{...processLeaf,compatible_printers:[],compatible_printers_condition:"nozzle_diameter[0]==0.4"}]).conditionSource,processLeaf.name);
assert.throws(()=>auditProcess([processBase,{...processLeaf,instantiation:"false"}]),/instantiated process/);
assert.throws(()=>auditProcess([processLeaf],[selectionVendor("B",[processBase])]),/Missing indexed process ancestor/);
assert.throws(()=>auditProcess([processBase,processLeaf,processLeaf]),/Duplicate indexed process/);
assert.throws(()=>auditProcess([{...processBase,inherits:processLeaf.name},processLeaf]),/inheritance cycle/);
assert.throws(()=>auditProcess([{...processBase,includes:["other"]},processLeaf]),/Unsupported indexed process includes/);
for(const bad of [null,"printer",[null],["duplicate","duplicate"]])
  assert.throws(()=>auditProcess([processBase,{...processLeaf,compatible_printers:bad}]),/Invalid indexed process compatible_printers/);
assert.throws(()=>auditProcess([processBase,{...processLeaf,compatible_printers_condition:[]}]),/Invalid indexed process compatible_printers_condition/);
console.log("PASS: indexed process compatibility evidence, inherited list precedence, unresolved conditions and fail-closed ancestry");

// Cross-vendor compatibility is explicit; do not merge equally named presets
// or use the machine vendor's ancestry to repair a broken process namespace.
const crossProcessCatalog={vendors:[
  selectionVendor("A",[selectionBase,selectionLeaf,processBase,processLeaf]),
  selectionVendor("B",[{...processBase,compatible_printers:["Other printer"]},processLeaf]),
  selectionVendor("C",[processBase,processLeaf]),
  selectionVendor("D",[processLeaf])
]};
function crossProcess(processVendor,catalog=crossProcessCatalog) {
  return inspectIndexedOrcaProcessSelection(catalog,"A",selectionLeaf.name,processLeaf.name,{processVendor});
}
assert.equal(crossProcess(undefined).processVendor,"A");
assert.equal(crossProcess("B").compatibility,"explicit-mismatch");
const crossMatch=crossProcess("C");
assert.equal(crossMatch.compatibility,"explicit-match");
assert.equal(crossMatch.machine.vendor,"A");
assert.equal(crossMatch.processVendor,"C");
assert.equal(crossMatch.usableForPrinting,false);
assert.throws(()=>crossProcess("D"),/Missing indexed process ancestor/);
assert.throws(()=>crossProcess("missing"),/Unknown or ambiguous process vendor/);
assert.throws(()=>crossProcess("C",{vendors:[...crossProcessCatalog.vendors,selectionVendor("C",[])]}),/Unknown or ambiguous process vendor/);
for(const bad of [null,"",[],1])assert.throws(()=>crossProcess(bad),/Invalid indexed process vendor/);
console.log("PASS: explicit cross-vendor process compatibility, namespace isolation and fail-closed ancestry");

// Opt-in source witness must not change the native compatibility verdict.
const conditionOptions={evaluateRestrictedCondition:true};
function restrictedCondition(condition,notes=["first line\nPRINTER_MODEL_X\nlast"],list=[]) {
  return inspectIndexedOrcaProcessSelection({vendors:[selectionVendor("A",[
    {...selectionBase,printer_notes:notes},selectionLeaf,
    {...processBase,compatible_printers:list,compatible_printers_condition:condition},processLeaf
  ])]},"A",selectionLeaf.name,processLeaf.name,conditionOptions);
}
const restricted=restrictedCondition("printer_notes=~/.*MODEL_X.*/ and nozzle_diameter[0]==0.4");
assert.equal(restricted.compatibility,"condition-unresolved");
assert.deepEqual(restricted.conditionEvidence,{nozzleMatch:true,nozzleSource:"base",
  notesMatch:true,notesSource:"base",status:"match"});
assert.equal(restricted.usableForPrinting,false);
assert.equal(restrictedCondition("nozzle_diameter[0]==0.400000001").conditionEvidence.status,"match");
assert.equal(restrictedCondition("nozzle_diameter[0]==0.4000001").conditionEvidence.status,"mismatch");
assert.equal(restrictedCondition("nozzle_diameter[0]==0.6").conditionEvidence.status,"mismatch");
assert.equal(restrictedCondition("printer_notes=~/.*MODEL_X.*/ and nozzle_diameter[0]==0.4",["Other"]).conditionEvidence.status,"mismatch");
assert.equal(restrictedCondition("printer_notes=~/.*MODEL_X.*/ and nozzle_diameter[0]==0.4",["a","b"]).conditionEvidence.status,"unresolved");
for(const c of ["nozzle_diameter[1]==0.4","nozzle_diameter[0]==0.4 or true",
  "printer_notes=~/.*(X+)+.*/ and nozzle_diameter[0]==0.4","globalThis.alert(1)"])
  assert.equal(restrictedCondition(c).conditionEvidence.status,"unresolved");
assert.equal(restrictedCondition("nozzle_diameter[0]==0.6",["x"],[selectionLeaf.name]).conditionEvidence,null);
console.log("PASS: opt-in bounded process condition evidence, multiline literal, numeric comparison and unsupported syntax");

const combinedMaterial={type:"filament",name:"Material @A",instantiation:"true",
  filament_id:"OFtest",compatible_printers:[selectionLeaf.name],inherits:"material base"};
const combinedBase={type:"filament",name:"material base",instantiation:"false",
  compatible_prints:[processLeaf.name],compatible_prints_condition:"false"};
function combinedSelection(base=combinedBase,leaf=combinedMaterial,process=processBase) {
  return inspectIndexedOrcaPresetSelection({vendors:[selectionVendor("A",[
    selectionBase,selectionLeaf,process,processLeaf,base,leaf
  ])]},"A",selectionLeaf.name,processLeaf.name,"Material");
}
const combinedEvidence=combinedSelection();
assert.equal(combinedEvidence.sourceStatus,"no-explicit-conflict");
assert.equal(combinedEvidence.filament.printCompatibility.status,"explicit-match");
assert.deepEqual(combinedEvidence.filament.printCompatibility.listSource,{vendor:"A",name:"material base"});
assert.equal(combinedEvidence.usableForPrinting,false);
assert.equal(combinedSelection({...combinedBase,compatible_prints:["Other"]}).sourceStatus,"explicit-mismatch");
assert.equal(combinedSelection(combinedBase,{...combinedMaterial,compatible_prints:[]}).sourceStatus,"condition-unresolved");
assert.equal(combinedSelection(combinedBase,{...combinedMaterial,compatible_prints:[],compatible_prints_condition:""}).sourceStatus,"no-explicit-conflict");
assert.equal(combinedSelection(combinedBase,combinedMaterial,{...processBase,compatible_printers:["Other"]}).sourceStatus,"explicit-mismatch");
assert.throws(()=>combinedSelection({...combinedBase,compatible_prints:"Other"}),/Invalid inherited compatible_prints/);
assert.throws(()=>combinedSelection({...combinedBase,compatible_prints_condition:[]}),/Invalid inherited compatible_prints_condition/);
console.log("PASS: three-preset source evidence; inherited filament-to-process list precedence, unresolved conditions and fail-closed conflict");
