import {inspectOrcaVendorFilamentAliasEvidence,inspectOrcaVendorLibraryExclusionEvidence} from "./orca-full-profile.mjs";
import {inspectOrcaLibraryExclusionEvidence,inspectOrcaPrinterCompatibilityEvidence,inspectOrcaProcessCompatibilityEvidence} from "./orca-full-profile.mjs";
import assert from "node:assert/strict";
import {resolveFullOrcaProfileFamily,inspectOrcaNozzleVector,inspectOrcaArraySettings} from "./orca-full-profile.mjs";

const records = [
  {type:"machine",name:"base",nozzle_diameter:["0.4"],machine_start_gcode:"M117 base",settings_map:{nested:[true,12]},retract_length:["0.8"]},
  {type:"machine",name:"toolchanger",inherits:"base",nozzle_diameter:["0.4","0.6","0.4","0.4"],machine_start_gcode:"PRINT_START EXTRUDER=0"},
  {type:"machine",name:"leaf",inherits:"toolchanger",retract_length:["0.4","0.8","0.4","0.6"]},
];
const result=resolveFullOrcaProfileFamily(records,"machine","leaf");
assert.deepEqual(result.chain,["base","toolchanger","leaf"]);
assert.deepEqual([...result.settings.nozzle_diameter],["0.4","0.6","0.4","0.4"]);
assert.deepEqual([...result.settings.retract_length],["0.4","0.8","0.4","0.6"]);
assert.equal(result.settings.machine_start_gcode,"PRINT_START EXTRUDER=0");
assert.equal(result.sourceByKey.nozzle_diameter,"toolchanger");
assert.equal(result.sourceByKey.retract_length,"leaf");
assert.equal(result.usableForPrinting,false);
const arrays=inspectOrcaArraySettings(result);
assert.ok(arrays.possiblePerToolVectors.includes("nozzle_diameter"));
assert.ok(arrays.possiblePerToolVectors.includes("retract_length"));
assert.equal(arrays.classification.startsWith("inspection-only"),true);
assert.deepEqual(inspectOrcaNozzleVector(result),{toolCount:4,nozzleDiametersMm:[0.4,0.6,0.4,0.4],source:"toolchanger",supportedBySingleToolWasmAdapter:false});
result.settings.settings_map.nested[0]=false;
assert.equal(records[0].settings_map.nested[0],true,"input must be isolated");
assert.equal(inspectOrcaNozzleVector(resolveFullOrcaProfileFamily(records,"machine","base")).supportedBySingleToolWasmAdapter,true);
assert.throws(()=>resolveFullOrcaProfileFamily([{type:"machine",name:"missing",inherits:"none"}],"machine","missing"),/Missing/);
assert.throws(()=>resolveFullOrcaProfileFamily([{type:"machine",name:"a",inherits:"b"},{type:"machine",name:"b",inherits:"a"}],"machine","a"),/cycle/);
assert.throws(()=>resolveFullOrcaProfileFamily([...records,records[0]],"machine","leaf"),/Duplicate/);
assert.throws(()=>resolveFullOrcaProfileFamily([{type:"machine",name:"evil",extras:JSON.parse('{"__proto__":{"polluted":true}}')}],"machine","evil"),/Unsafe/);
assert.equal({}.polluted,undefined);
assert.throws(()=>resolveFullOrcaProfileFamily([{type:"machine",name:"bad",nozzle_diameter:[NaN]}],"machine","bad"),/Non-JSON/);
assert.throws(()=>inspectOrcaNozzleVector(resolveFullOrcaProfileFamily([{type:"machine",name:"bad",nozzle_diameter:["0.4","oops"]}],"machine","bad")),/Invalid native nozzle/);
assert.throws(()=>inspectOrcaNozzleVector(resolveFullOrcaProfileFamily([{type:"machine",name:"bad",nozzle_diameter:"0.4"}],"machine","bad")),/vector/);
assert.throws(()=>resolveFullOrcaProfileFamily([{type:"machine",name:"long",note:"x".repeat(1048577)}],"machine","long"),/size limit/);
// Imported profile limits are UTF-8 JSON byte limits, not JavaScript UTF-16
// string lengths. A multibyte profile note must not bypass the 1 MiB cap.
const withinUtf8Limit=resolveFullOrcaProfileFamily(
  [{type:"machine",name:"utf8-within",note:"あ".repeat(340_000)}],
  "machine","utf8-within");
assert.equal(withinUtf8Limit.settings.note.length,340_000);
for (const oversizedText of ["あ".repeat(350_000),"😀".repeat(270_000)]) {
  // Neither record reaches one million JS code units; both exceed
  // 1 MiB when encoded as actual UTF-8 JSON input.
  assert.ok(JSON.stringify({type:"machine",name:"utf8-over",note:oversizedText}).length<1_048_576);
  assert.throws(
    ()=>resolveFullOrcaProfileFamily(
      [{type:"machine",name:"utf8-over",note:oversizedText}],
      "machine","utf8-over"),/size limit/);
}
console.log("PASS: UTF-8 byte bound for multilingual full-profile records");
console.log("PASS: full Orca option inheritance, four-nozzle vector, provenance and fail-closed safety");

{
  const machine=resolveFullOrcaProfileFamily(records,"machine","leaf");
  const resolve=(fields,child={})=>resolveFullOrcaProfileFamily([
    {type:"filament",name:"base",...fields},{type:"filament",name:"material",inherits:"base",...child}
  ],"filament","material");
  const inspect=(fields,child)=>inspectOrcaPrinterCompatibilityEvidence(machine,resolve(fields,child));
  const match=inspect({compatible_printers:["leaf","other"],compatible_printers_condition:"false"});
  assert.equal(match.listState,"exact-name-listed");
  assert.equal(match.conditionState,"present-list-takes-precedence");
  assert.equal(match.listSource,"base");
  assert.equal(match.conditionSource,"base");
  assert.equal(match.requiresNativeCompatibilityResolution,true);
  assert.equal(match.usableForPrinting,false);
  assert.equal(inspect({compatible_printers:["Leaf","toolchanger"]}).listState,"exact-name-not-listed");
  const cleared=inspect({compatible_printers:["leaf"],compatible_printers_condition:"printer_preset == \"leaf\""},
    {compatible_printers:[]});
  assert.equal(cleared.listState,"empty");
  assert.equal(cleared.conditionState,"present-native-evaluation-required");
  assert.equal(cleared.listSource,"material");
  assert.equal(inspect({}).listState,"missing");
  assert.equal(inspect({}).conditionState,"missing");
  assert.equal(inspect({compatible_printers_condition:""}).conditionState,"empty");
  assert.equal(inspect({compatible_printers_condition:"unknown()"}).conditionState,"present-native-evaluation-required");
  for(const bad of [null,"leaf",[42],[""],["x\n"]])
    assert.throws(()=>inspect({compatible_printers:bad}),/Invalid compatible_printers/);
  for(const bad of [null,[],42])
    assert.throws(()=>inspect({compatible_printers_condition:bad}),/Invalid compatible_printers_condition/);
  const resolved=resolve({compatible_printers:["leaf"]});
  inspectOrcaPrinterCompatibilityEvidence(machine,resolved).declaredNames.push("new");
  assert.deepEqual(resolved.settings.compatible_printers,["leaf"]);
}
console.log("PASS: exact printer declaration evidence, explicit empty override, inert conditions and provenance");


{
  const process=resolveFullOrcaProfileFamily([{type:"process",name:"Standard",layer_height:"0.2"}],"process","Standard");
  const resolve=(fields,child={})=>resolveFullOrcaProfileFamily([
    {type:"filament",name:"parent",...fields},{type:"filament",name:"PLA",inherits:"parent",...child}
  ],"filament","PLA");
  const inspect=(fields,child)=>inspectOrcaProcessCompatibilityEvidence(process,resolve(fields,child));
  const match=inspect({compatible_prints:["Standard"],compatible_prints_condition:"false"});
  assert.equal(match.listState,"exact-name-listed");
  assert.equal(match.conditionState,"present-list-takes-precedence");
  assert.equal(match.listSource,"parent");
  assert.equal(match.conditionSource,"parent");
  assert.equal(match.requiresNativeCompatibilityResolution,true);
  assert.equal(match.usableForPrinting,false);
  assert.equal(inspect({compatible_prints:["standard"]}).listState,"exact-name-not-listed");
  const cleared=inspect({compatible_prints:["Standard"],compatible_prints_condition:"layer_height == 0.2"},{compatible_prints:[]});
  assert.equal(cleared.listState,"empty");
  assert.equal(cleared.listSource,"PLA");
  assert.equal(cleared.conditionState,"present-native-evaluation-required");
  assert.equal(inspect({}).listState,"missing");
  assert.equal(inspect({}).conditionState,"missing");
  assert.equal(inspect({compatible_prints_condition:""}).conditionState,"empty");
  assert.equal(inspect({compatible_prints_condition:"unknown()"}).conditionState,"present-native-evaluation-required");
  for(const bad of [null,"Standard",[42],[""],["x\n"]])
    assert.throws(()=>inspect({compatible_prints:bad}),/Invalid compatible_prints/);
  for(const bad of [null,[],42])
    assert.throws(()=>inspect({compatible_prints_condition:bad}),/Invalid compatible_prints_condition/);
  assert.throws(()=>inspectOrcaProcessCompatibilityEvidence(process,process),/Expected resolved process and filament/);
  const material=resolve({compatible_prints:["Standard"]});
  inspectOrcaProcessCompatibilityEvidence(process,material).declaredNames.push("Other");
  assert.deepEqual(material.settings.compatible_prints,["Standard"]);
}
console.log("PASS: exact process declaration evidence, inherited/empty overrides and inert conditions");

{
  const machines=[
    {type:"machine",name:"grandparent"},
    {type:"machine",name:"parent",inherits:"grandparent"},
    {type:"machine",name:"child",inherits:"parent"}
  ];
  const machine=resolveFullOrcaProfileFamily(machines,"machine","child");
  const material=(names)=>resolveFullOrcaProfileFamily(
    [{type:"filament",name:"material",compatible_printers:names}],"filament","material");
  const evidence=(names)=>inspectOrcaPrinterCompatibilityEvidence(machine,material(names));
  assert.equal(evidence(["parent"]).immediateParent,"parent");
  assert.equal(evidence(["parent"]).immediateParentListState,"immediate-parent-listed");
  assert.equal(evidence(["parent"]).listState,"exact-name-not-listed");
  assert.equal(evidence(["parent"]).requiresNativeCompatibilityResolution,true);
  assert.equal(evidence(["parent"]).usableForPrinting,false);
  for(const names of [["grandparent"],["Parent"],["child"]])
    assert.equal(evidence(names).immediateParentListState,"immediate-parent-not-listed");
  assert.equal(evidence([]).immediateParentListState,"no-explicit-list");
  const root=resolveFullOrcaProfileFamily(machines,"machine","grandparent");
  assert.equal(inspectOrcaPrinterCompatibilityEvidence(root,material(["grandparent"])).immediateParentListState,"no-parent");
  assert.equal(inspectOrcaPrinterCompatibilityEvidence({...machine,chain:undefined},material(["parent"])).immediateParentListState,"unavailable");
  for(const chain of [[],["child","child"],["parent","wrong"]])
    assert.throws(()=>inspectOrcaPrinterCompatibilityEvidence({...machine,chain},material(["parent"])),/Invalid resolved machine inheritance chain/);
}
console.log("PASS: immediate parent evidence only, no grandparent or native runtime compatibility inference");


{
  const machine=resolveFullOrcaProfileFamily([
    {type:"machine",name:"grandparent"},
    {type:"machine",name:"parent",inherits:"grandparent"},
    {type:"machine",name:"child",inherits:"parent"}
  ],"machine","child");
  function entry(name,vendor,alias,names) {
    const profile=resolveFullOrcaProfileFamily([
      {type:"filament",name,...(names===undefined?{}:{compatible_printers:names})}
    ],"filament",name);
    return {profile,vendor,alias};
  }
  const target=entry("Generic @System","OrcaFilamentLibrary","Generic",[]);
  const direct=entry("Generic @child","Vendor","Generic",["child","other"]);
  const parent=entry("Generic @parent","OrcaFilamentLibrary","Generic",["parent","other"]);
  const inspect=peers=>inspectOrcaLibraryExclusionEvidence(machine,target,peers);
  const both=inspect([direct,parent]);
  assert.equal(both.state,"exclusion-witness");
  assert.deepEqual(both.excludedNames,["child","other","parent"]);
  assert.equal(both.exactNameExcluded,true);
  assert.equal(both.immediateParentExcluded,true);
  assert.equal(both.witnesses.length,2);
  assert.equal(both.requiresNativeCompatibilityResolution,true);
  assert.equal(both.usableForPrinting,false);
  assert.equal(inspect([parent]).exactNameExcluded,false);
  assert.equal(inspect([parent]).immediateParentExcluded,true);
  assert.equal(inspect([direct]).immediateParentExcluded,false);
  assert.equal(inspect([]).state,"no-exclusion-in-supplied-peers");
  assert.equal(inspect([
    entry("Grand","Vendor","Generic",["grandparent"]),
    entry("Case","Vendor","generic",["child"]),
    entry("User",null,"Generic",["child"]),
    entry("Empty","Vendor","Generic",[])
  ]).state,"no-exclusion-in-supplied-peers");
  assert.equal(inspectOrcaLibraryExclusionEvidence(machine,
    entry("Local","Vendor","Generic",[]),[direct]).state,"not-generic-library-profile");
  assert.equal(inspectOrcaLibraryExclusionEvidence(machine,parent,[direct]).state,"not-generic-library-profile");
  assert.throws(()=>inspect([direct,direct]),/Duplicate filament peer/);
  assert.throws(()=>inspect([entry("Other generic","OrcaFilamentLibrary","Generic",[])]),/Ambiguous generic library alias/);
  assert.throws(()=>inspect([{...direct,alias:undefined}]),/Invalid Orca profile name/);
  assert.throws(()=>inspect([{...direct,vendor:undefined}]),/explicit filament vendor/);
  assert.throws(()=>inspect([entry("Malformed","Vendor","Generic","child")]),/Invalid compatible_printers/);
  both.witnesses[0].declaredNames.push("new");
  assert.deepEqual(direct.profile.settings.compatible_printers,["child","other"]);
}
console.log("PASS: partial generic-library alias shadowing evidence, exact and immediate-parent exclusions, no native compatibility promotion");


{
  const inspect=(records,name)=>inspectOrcaVendorFilamentAliasEvidence(records,name);
  const system=(name,extra={})=>({type:"filament",name,from:"system",instantiation:"true",...extra});
  const prefix=inspect([system("Material  @Printer@Extra")],"Material  @Printer@Extra");
  assert.equal(prefix.candidateAlias,"Material");
  assert.equal(prefix.basis,"name-prefix");
  assert.equal(prefix.aliasSource,null);
  assert.equal(prefix.requiresNativeAliasResolution,true);
  assert.equal(prefix.usableForPrinting,false);
  for(const name of ["Plain","@System","材料 @System"]){
    const result=inspect([system(name)],name);
    assert.equal(result.candidateAlias,name==="材料 @System"?"材料":name);
  }
  const parent={type:"filament",name:"base",alias:"Explicit"};
  const child=system("Material @Printer",{inherits:"base"});
  assert.equal(inspect([parent,child],child.name).candidateAlias,"Explicit");
  assert.equal(inspect([parent,child],child.name).aliasSource,"base");
  const override=inspect([parent,{...child,alias:"Other"}],child.name);
  assert.equal(override.candidateAlias,"Other");assert.equal(override.aliasSource,child.name);
  const cleared=inspect([parent,{...child,alias:""}],child.name);
  assert.equal(cleared.candidateAlias,"Material");assert.equal(cleared.aliasSource,child.name);
  for(const alias of [null,[],42," ","x\n"])
    assert.throws(()=>inspect([system("A",{alias})],"A"),/Invalid vendor filament alias/);
  for(const extra of [{instantiation:"false"},{from:"user"},{instantiation:undefined}])
    assert.throws(()=>inspect([system("A",extra)],"A"));
  assert.throws(()=>inspect([system("A",{includes:["B"]})],"A"),/included presets/);
  assert.throws(()=>inspect([{...parent,includes:["Other"]},child],child.name),/included presets/);
  assert.throws(()=>inspect([system("A\u00a0@B")],"A\u00a0@B"),/whitespace interpretation/);
}
console.log("PASS: offline system filament alias candidates, inherited explicit/empty overrides, native includes refusal");


{
  const machine=resolveFullOrcaProfileFamily([
    {type:"machine",name:"parent"},{type:"machine",name:"child",inherits:"parent"}
  ],"machine","child");
  const entry=(vendor,name,fields={},parent={})=>({vendor,selected:name,records:[
    {type:"filament",name:"base",...parent},
    {type:"filament",name,from:"system",instantiation:"true",inherits:"base",...fields}
  ]});
  const target=entry("OrcaFilamentLibrary","Generic PLA @System");
  const peer=entry("Vendor","Generic PLA @Printer",{}, {compatible_printers:["child"]});
  const other=entry("Vendor","CR-PLA @Printer",{compatible_printers:["child"]});
  const inspect=peers=>inspectOrcaVendorLibraryExclusionEvidence(machine,target,peers);
  const match=inspect([peer,other]);
  assert.equal(match.state,"exclusion-witness");
  assert.deepEqual(match.excludedNames,["child"]);
  assert.equal(match.witnesses.length,1);
  assert.equal(match.witnesses[0].listSource,"base");
  assert.equal(match.aliasEvidence.candidateAlias,"Generic PLA");
  assert.deepEqual(match.peerAliasEvidence.map(x=>x.candidateAlias),["Generic PLA","CR-PLA"]);
  assert.equal(match.requiresNativeAliasResolution,true);
  assert.equal(match.requiresCompleteInstalledCollection,true);
  assert.equal(match.requiresNativeCompatibilityResolution,true);
  assert.equal(match.usableForPrinting,false);
  assert.equal(inspect([other]).state,"no-exclusion-in-supplied-peers");
  assert.equal(inspect([entry("Vendor","Different @Printer",{alias:"Generic PLA",compatible_printers:["parent"]})]).immediateParentExcluded,true);
  assert.equal(inspect([entry("Vendor","Generic PLA @Printer",{alias:"Other",compatible_printers:["child"]})]).state,"no-exclusion-in-supplied-peers");
  assert.equal(inspect([{...other,alias:"Generic PLA"}]).state,"no-exclusion-in-supplied-peers");
  assert.throws(()=>inspect([peer,peer]),/Duplicate filament peer/);
  assert.throws(()=>inspect([entry("Vendor","Bad",{includes:["unknown"]})]),/included presets/);
  assert.throws(()=>inspect([entry("Vendor","Bad",{instantiation:"false"})]),/instantiated system filament/);
  assert.throws(()=>inspect([{...peer,vendor:null}]),/Invalid Orca profile name/);
  match.witnesses[0].declaredNames.push("mutated");
  assert.deepEqual(peer.records[0].compatible_printers,["child"]);
}
console.log("PASS: composed offline vendor alias/exclusion evidence from identical source chains, never native visibility");
