import assert from "node:assert/strict";
import {resolveFullOrcaProfileFamily,inspectOrcaNozzleVector,inspectOrcaArraySettings,inspectOrcaExplicitPrinterList,inspectOrcaPrinterParentList,inspectOrcaLibraryPrinterExclusion,inspectOrcaLibraryAliasExclusionCandidates,inspectOrcaVendorAlias} from "./orca-full-profile.mjs";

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

const compatibilityRecords = [
  {type:"filament",name:"basePLA",compatible_printers:["Printer 0.4"],compatible_printers_condition:"unparsed expression"},
  {type:"filament",name:"inheritedPLA",inherits:"basePLA"},
  {type:"filament",name:"clearedPLA",inherits:"basePLA",compatible_printers:[]},
  {type:"filament",name:"unrestrictedPLA"},
  {type:"process",name:"process0.4",compatible_printers:["Printer 0.4"]},
  {type:"filament",name:"badList",compatible_printers:"Printer 0.4"},
  {type:"filament",name:"badCondition",compatible_printers_condition:["expression"]}
];
const inspect=(name,printer,type="filament")=>inspectOrcaExplicitPrinterList(
  resolveFullOrcaProfileFamily(compatibilityRecords,type,name),printer);
assert.deepEqual(inspect("inheritedPLA","Printer 0.4"),{
  status:"exact-list-match",source:"basePLA",conditionPresent:true,
  conditionSource:"basePLA",conditionRole:"shadowed-by-explicit-list",
  nativeCompatibilityVerified:false,usableForPrinting:false});
assert.equal(inspect("inheritedPLA","Printer 0.6").status,"exact-list-miss");
assert.equal(inspect("inheritedPLA","printer 0.4").status,"exact-list-miss");
assert.equal(inspect("clearedPLA","Printer 0.4").status,"condition-unresolved");
assert.equal(inspect("clearedPLA","Printer 0.4").source,"clearedPLA");
assert.equal(inspect("unrestrictedPLA","Printer 0.4").status,"no-explicit-list");
assert.equal(inspect("process0.4","Printer 0.4","process").status,"exact-list-match");
assert.throws(()=>inspect("badList","Printer 0.4"),/Invalid compatible_printers/);
assert.throws(()=>inspect("badCondition","Printer 0.4"),/Invalid compatible_printers_condition/);
assert.throws(()=>inspect("inheritedPLA",""),/Invalid Orca profile name/);
console.log("PASS: explicit printer list inspection, inherited/cleared list, exact match and unresolved conditions");

const conditionRecords=[
  {type:"filament",name:"parent",compatible_printers:["Printer 0.4"],compatible_printers_condition:"num_extruders == 1"},
  {type:"filament",name:"clearedList",inherits:"parent",compatible_printers:[]},
  {type:"filament",name:"clearedCondition",inherits:"clearedList",compatible_printers_condition:""},
  {type:"filament",name:"whitespace",inherits:"clearedList",compatible_printers_condition:" "},
  {type:"filament",name:"missingCondition",compatible_printers:[]}
];
const conditionInfo=name=>inspectOrcaExplicitPrinterList(
  resolveFullOrcaProfileFamily(conditionRecords,"filament",name),"Printer 0.4");
assert.equal(conditionInfo("parent").conditionRole,"shadowed-by-explicit-list");
assert.equal(conditionInfo("clearedList").conditionRole,"requires-native-evaluation");
assert.equal(conditionInfo("clearedList").conditionSource,"parent");
assert.equal(conditionInfo("clearedCondition").conditionRole,"absent-or-empty");
assert.equal(conditionInfo("clearedCondition").conditionSource,"clearedCondition");
assert.equal(conditionInfo("clearedCondition").status,"no-explicit-list");
assert.equal(conditionInfo("whitespace").status,"condition-unresolved");
assert.equal(conditionInfo("whitespace").conditionRole,"requires-native-evaluation");
assert.equal(conditionInfo("missingCondition").conditionSource,null);
assert.equal(conditionInfo("whitespace").nativeCompatibilityVerified,false);
assert.equal(conditionInfo("whitespace").usableForPrinting,false);
console.log("PASS: compatibility condition origin, list precedence, explicit clearing and native nonempty-string branch");

const parentProfile=resolveFullOrcaProfileFamily(compatibilityRecords,"filament","inheritedPLA");
const parentWitness=(name,parentName,isSystem)=>inspectOrcaPrinterParentList(parentProfile,{name,parentName,isSystem});
assert.deepEqual(parentWitness("Custom","Printer 0.4",false),{
  activeListStatus:"exact-list-miss",listSource:"basePLA",parentEligible:true,
  parentListMatch:true,nativeCompatibilityVerified:false,usableForPrinting:false});
assert.equal(parentWitness("System derivative","Printer 0.4",true).parentListMatch,false);
assert.equal(parentWitness("System derivative","Printer 0.4",true).parentEligible,false);
assert.equal(parentWitness("Custom","Printer 0.6",false).parentListMatch,false);
assert.equal(parentWitness("Custom","printer 0.4",false).parentListMatch,false);
assert.equal(parentWitness("Custom","Intermediate custom",false).parentListMatch,false);
assert.equal(parentWitness("Custom","",false).parentEligible,false);
assert.equal(parentWitness("Printer 0.4","Other",false).activeListStatus,"exact-list-match");
const noListProfile=resolveFullOrcaProfileFamily(compatibilityRecords,"filament","clearedPLA");
const noList=inspectOrcaPrinterParentList(noListProfile,{name:"Custom",parentName:"Printer 0.4",isSystem:false});
assert.equal(noList.parentListMatch,false);
assert.equal(noList.activeListStatus,"condition-unresolved");
assert.throws(()=>inspectOrcaPrinterParentList(parentProfile,{name:"Custom",parentName:"Printer 0.4"}),/explicit Orca printer identity/);
assert.throws(()=>inspectOrcaPrinterParentList(parentProfile,{name:"Custom",parentName:["Printer 0.4"],isSystem:false}),/explicit Orca printer identity/);
assert.throws(()=>parentWitness("Custom"," ",false),/Invalid Orca profile name/);
console.log("PASS: non-system direct parent list witness, system restriction, no grandparent traversal and explicit identity guard");

const exclusionWitness=(profile,name,parentName,vendorName,excludedPrinters,isSystem=false)=>
  inspectOrcaLibraryPrinterExclusion(profile,{name,parentName,isSystem},{vendorName,excludedPrinters});
const library="OrcaFilamentLibrary";
const exclusion=(name,parent,entries,system=false)=>
  exclusionWitness(parentProfile,name,parent,library,entries,system);
assert.deepEqual(exclusion("Printer 0.4","",["Printer 0.4"]),{
  status:"exclusion-match",activeMatch:true,parentMatch:false,
  nativeCompatibilityVerified:false,usableForPrinting:false});
assert.equal(exclusion("Custom","Printer 0.4",["Printer 0.4"]).parentMatch,true);
assert.equal(exclusion("System derivative","Printer 0.4",["Printer 0.4"],true).parentMatch,true);
assert.equal(exclusion("Custom","Intermediate",["Printer 0.4"]).status,"no-exclusion-match");
assert.equal(exclusion("printer 0.4","",["Printer 0.4"]).activeMatch,false);
assert.equal(exclusion("Printer 0.4","",null).status,"exclusion-set-unavailable");
assert.equal(exclusion("Printer 0.4","",[]).status,"no-exclusion-match");
assert.equal(exclusionWitness(parentProfile,"Printer 0.4","","Creality",["Printer 0.4"]).status,"not-applicable");
assert.equal(exclusionWitness(parentProfile,"Printer 0.4","",null,["Printer 0.4"]).status,"not-applicable");
const processProfile=resolveFullOrcaProfileFamily(compatibilityRecords,"process","process0.4");
assert.equal(exclusionWitness(processProfile,"Printer 0.4","",library,["Printer 0.4"]).status,"not-applicable");
// A positive explicit-list witness does not override a native exclusion match.
assert.equal(inspectOrcaExplicitPrinterList(parentProfile,"Printer 0.4").status,"exact-list-match");
assert.equal(exclusion("Printer 0.4","",["Printer 0.4"]).status,"exclusion-match");
assert.throws(()=>exclusion("Printer 0.4","","Printer 0.4"),/Invalid native exclusion list/);
assert.throws(()=>exclusion("Printer 0.4","",[" "]),/Invalid Orca profile name/);
assert.throws(()=>inspectOrcaLibraryPrinterExclusion(parentProfile,{name:"Printer 0.4",parentName:""},{vendorName:library}),/explicit Orca exclusion metadata/);
console.log("PASS: explicit library exclusion witness, direct parent even for system printer, unknown set and no compatibility approval");

const aliasRecords=[
  {name:"Generic",vendorName:library,alias:"PLA",compatiblePrinters:[]},
  {name:"Vendor variant",vendorName:"Creality",alias:"PLA",compatiblePrinters:["Printer 0.4","Printer 0.6"]},
  {name:"Library variant",vendorName:library,alias:"PLA",compatiblePrinters:["Printer 0.6","Printer 0.8"]},
  {name:"User variant",vendorName:null,alias:"PLA",compatiblePrinters:["User printer"]},
  {name:"Other alias",vendorName:"Creality",alias:"pla",compatiblePrinters:["Other printer"]},
  {name:"Other generic",vendorName:"Creality",alias:"PLA",compatiblePrinters:null}
];
const beforeAliases=JSON.stringify(aliasRecords);
const candidates=inspectOrcaLibraryAliasExclusionCandidates(aliasRecords,"Generic");
assert.deepEqual(candidates,{status:"snapshot-candidates",candidatePrinters:["Printer 0.4","Printer 0.6","Printer 0.8"],
  contributingProfiles:["Library variant","Vendor variant"],nativeExclusionSetVerified:false,
  nativeCompatibilityVerified:false,usableForPrinting:false});
assert.equal(JSON.stringify(aliasRecords),beforeAliases);
assert.deepEqual(inspectOrcaLibraryAliasExclusionCandidates([...aliasRecords].reverse(),"Generic"),candidates);
assert.equal(inspectOrcaLibraryAliasExclusionCandidates(aliasRecords,"Vendor variant").status,"not-library-generic");
assert.equal(inspectOrcaLibraryAliasExclusionCandidates(aliasRecords,"Library variant").status,"not-library-generic");
assert.equal(inspectOrcaLibraryAliasExclusionCandidates([...aliasRecords,
  {name:"Another generic",vendorName:library,alias:"PLA",compatiblePrinters:null}],"Generic").status,"ambiguous-generic-alias");
assert.equal(inspectOrcaLibraryAliasExclusionCandidates([{...aliasRecords[0],alias:""}],"Generic").status,"ambiguous-generic-alias");
assert.deepEqual(inspectOrcaLibraryAliasExclusionCandidates([{...aliasRecords[0],compatiblePrinters:null}],"Generic").candidatePrinters,[]);
assert.throws(()=>inspectOrcaLibraryAliasExclusionCandidates(aliasRecords,"Missing"),/Missing runtime generic/);
assert.throws(()=>inspectOrcaLibraryAliasExclusionCandidates([...aliasRecords,aliasRecords[0]],"Generic"),/Duplicate runtime filament/);
assert.throws(()=>inspectOrcaLibraryAliasExclusionCandidates([{name:"Generic",alias:"PLA",vendorName:library}],"Generic"),/explicit runtime filament metadata/);
assert.throws(()=>inspectOrcaLibraryAliasExclusionCandidates([{...aliasRecords[0],compatiblePrinters:"Printer"}],"Generic"),/Invalid runtime compatible printer list/);
console.log("PASS: snapshot alias-shadow candidates across vendor and library, deduplication, ambiguity and no native approval");

const aliasWitness=(name,token,alias,source)=>assert.deepEqual(inspectOrcaVendorAlias(name,token),
  {alias,source,nativeAliasVerified:false,usableForPrinting:false});
aliasWitness("Generic PLA @System",null,"Generic PLA","name-prefix");
aliasWitness("CR-PLA @CR-10-all","","CR-PLA","name-prefix");
aliasWitness("A @B@C",null,"A","name-prefix");
aliasWitness("A",null,"A","full-name-fallback");
aliasWitness("@B",null,"@B","full-name-fallback");
aliasWitness(" @B",null," @B","full-name-fallback");
aliasWitness("  A \t@B",null,"  A","name-prefix");
aliasWitness("A @B"," Explicit @ value "," Explicit @ value ","explicit-effective-config");
aliasWitness("A @B"," "," ","explicit-effective-config");
aliasWitness("日本語 @System",null,null,"fallback-locale-unresolved");
aliasWitness("日本語 @System","明示","明示","explicit-effective-config");
assert.throws(()=>inspectOrcaVendorAlias("A",undefined),/Invalid effective vendor alias/);
assert.throws(()=>inspectOrcaVendorAlias("A",["A"]),/Invalid effective vendor alias/);
assert.throws(()=>inspectOrcaVendorAlias("",null),/Invalid Orca profile name/);
console.log("PASS: vendor alias explicit token, first-at ASCII fallback, empty prefix and unresolved locale; no native installation claim");
