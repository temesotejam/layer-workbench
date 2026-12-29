import assert from "node:assert/strict";
import {extractOrcaVendorCatalog,selectOrcaFilamentPreset} from "./orca-vendor-catalog.mjs";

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
