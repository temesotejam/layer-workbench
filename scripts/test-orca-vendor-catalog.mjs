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
console.log("PASS: inherited filament compatibility, explicit override, malformed and cyclic ancestry");

console.log("PASS: multi-vendor namespaces, filament alias precedence and global fallback");

// An indexed config-only entry can supply inherited settings but must never
// compete with an instantiated preset in the restricted alias selector.
const configOnlyCatalog=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Tuned",[
    {name:"Generic PLA @Base",instantiation:"false",compatible_printers:["Printer X"]},
    {name:"Generic PLA @Leaf",instantiation:"true",inherits:"Generic PLA @Base"}
  ])
]);
assert.equal(selectOrcaFilamentPreset(configOnlyCatalog,"Generic PLA","Printer X").name,"Generic PLA @Leaf");
const onlyBase=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Tuned",[{name:"Generic PLA @Base",instantiation:"false",compatible_printers:["Printer X"]}])
]);
assert.equal(selectOrcaFilamentPreset(onlyBase,"Generic PLA","Printer X").name,"Generic PLA @System");
const configOnlyGlobal=extractOrcaVendorCatalog([
  filamentVendor("OrcaFilamentLibrary",[{name:"Generic PLA @System",instantiation:"false"}])
]);
assert.throws(()=>selectOrcaFilamentPreset(configOnlyGlobal,"Generic PLA","Printer X"),/No compatible/);
const templateException=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Template",[{name:"Generic PLA @Template",instantiation:"false",compatible_printers:["Printer X"]}])
]);
assert.equal(selectOrcaFilamentPreset(templateException,"Generic PLA","Printer X").name,"Generic PLA @Template");
console.log("PASS: explicit config-only entries are excluded from alias selection, retained for inheritance; Template exception");

// Native alias comes from effective configuration, not always the name.
// The explicit empty value suppresses an inherited alias and uses leaf fallback.
const aliases=extractOrcaVendorCatalog([
  globalFilaments,
  filamentVendor("Tuned",[
    {name:"Base @Tuned",instantiation:"false",alias:"Shared PLA",compatible_printers:["Printer X"]},
    {name:"Leaf @Tuned",inherits:"Base @Tuned",instantiation:"true"},
    {name:"Override @Tuned",inherits:"Base @Tuned",alias:"Exact PLA "},
    {name:"Fallback @Tuned",inherits:"Base @Tuned",alias:""}
  ])
]);
assert.equal(selectOrcaFilamentPreset(aliases,"Shared PLA","Printer X").name,"Leaf @Tuned");
assert.equal(selectOrcaFilamentPreset(aliases,"Exact PLA ","Printer X").name,"Override @Tuned");
assert.equal(selectOrcaFilamentPreset(aliases,"Fallback","Printer X").name,"Fallback @Tuned");
assert.throws(()=>selectOrcaFilamentPreset(aliases,"Leaf","Printer X"),/No compatible/);
assert.throws(()=>selectOrcaFilamentPreset(aliases,"Exact PLA","Printer X"),/No compatible/);
for(const invalid of [null,[],123]) {
  const bad=extractOrcaVendorCatalog([filamentVendor("Tuned",[
    {name:"Bad @Tuned",alias:invalid,compatible_printers:["Printer X"]}
  ])]);
  assert.throws(()=>selectOrcaFilamentPreset(bad,"Bad","Printer X"),/Invalid effective vendor alias/);
}
const includesAlias=extractOrcaVendorCatalog([filamentVendor("Tuned",[
  {name:"Leaf @Tuned",includes:["unloaded include"],compatible_printers:["Printer X"]}
])]);
assert.throws(()=>selectOrcaFilamentPreset(includesAlias,"Leaf","Printer X"),/Unresolved filament alias includes/);
console.log("PASS: effective local filament aliases, explicit empty fallback, exact matching and unresolved include guard");

// Synthetic catalog cases for the native local-map / library-map lookup.
// No includes expansion or full native configuration installation is implied.
const sharedLibrary=filamentVendor("OrcaFilamentLibrary",[
  {name:"Library base",instantiation:"false",alias:"Shared PLA",compatible_printers:["Printer X"]},
  {name:"Generic PLA @System"}
]);
const crossVendor=extractOrcaVendorCatalog([sharedLibrary,filamentVendor("Tuned",[
  {name:"Leaf @Tuned",inherits:"Library base"}
])]);
assert.equal(selectOrcaFilamentPreset(crossVendor,"Shared PLA","Printer X").name,"Leaf @Tuned");
assert.throws(()=>selectOrcaFilamentPreset(crossVendor,"Shared PLA","Printer Y"),/No compatible/);
const localFirst=extractOrcaVendorCatalog([sharedLibrary,filamentVendor("Tuned",[
  {name:"Library base",instantiation:"false",alias:"Local PLA",compatible_printers:["Printer Y"]},
  {name:"Leaf @Tuned",inherits:"Library base"}
])]);
assert.equal(selectOrcaFilamentPreset(localFirst,"Local PLA","Printer Y").name,"Leaf @Tuned");
assert.throws(()=>selectOrcaFilamentPreset(localFirst,"Shared PLA","Printer X"),/No compatible/);
const explicitCross=extractOrcaVendorCatalog([sharedLibrary,filamentVendor("Tuned",[
  {name:"Leaf @Tuned",inherits:"Library base",alias:"",compatible_printers:[]}
])]);
assert.throws(()=>selectOrcaFilamentPreset(explicitCross,"Leaf","Printer X"),/No compatible/);
const unrelated=extractOrcaVendorCatalog([sharedLibrary,
  filamentVendor("Other",[{name:"Other base",instantiation:"false",alias:"Other PLA"}]),
  filamentVendor("Tuned",[{name:"Leaf @Tuned",inherits:"Other base"}])
]);
assert.throws(()=>selectOrcaFilamentPreset(unrelated,"Other PLA","Printer X"),/Missing vendor filament ancestor/);
const libraryCycle=extractOrcaVendorCatalog([
  filamentVendor("OrcaFilamentLibrary",[
    {name:"Library base",instantiation:"false",inherits:"Library base"}
  ]),
  filamentVendor("Tuned",[{name:"Leaf @Tuned",inherits:"Library base"}])
]);
assert.throws(()=>selectOrcaFilamentPreset(libraryCycle,"Leaf","Printer X"),/inheritance cycle/);
const noReturnToVendor=extractOrcaVendorCatalog([
  filamentVendor("OrcaFilamentLibrary",[{name:"Library base",instantiation:"false",inherits:"Local base"}]),
  filamentVendor("Tuned",[
    {name:"Local base",instantiation:"false",alias:"Local PLA"},
    {name:"Leaf @Tuned",inherits:"Library base"}
  ])
]);
assert.throws(()=>selectOrcaFilamentPreset(noReturnToVendor,"Local PLA","Printer X"),/Missing vendor filament ancestor/);
const unknownCompatibilityInclude=extractOrcaVendorCatalog([sharedLibrary,
  filamentVendor("Tuned",[{name:"Leaf @Tuned",alias:"Shared PLA",includes:["unloaded include"],inherits:"Library base"}])
]);
assert.throws(()=>selectOrcaFilamentPreset(unknownCompatibilityInclude,"Shared PLA","Printer X"),/Unresolved filament compatibility includes/);
console.log("PASS: explicit library ancestor fallback, local precedence, override, missing/cyclic ancestry and compatibility include guard");

// Native parent lookup happens before the leaf config is applied: explicit
// alias and compatibility must not turn an invalid inheritance graph into
// an apparently selectable preset.
const explicitLeaf={name:"Leaf @Tuned",alias:"Shared PLA",compatible_printers:["Printer X"]};
for(const [parents,parent,error] of [
  [[],"Missing base",/Missing vendor filament ancestor/],
  [[],"Leaf @Tuned",/inheritance cycle/],
  [[{name:"Base",instantiation:"false",inherits:"Leaf @Tuned"}],"Base",/inheritance cycle/],
  [[],false,/Invalid vendor filament ancestor/],
  [[],0,/Invalid vendor filament ancestor/],
  [[],[],/Invalid vendor filament ancestor/]
]) {
  const bad=extractOrcaVendorCatalog([filamentVendor("Tuned",[
    ...parents,{...explicitLeaf,inherits:parent}
  ])]);
  assert.throws(()=>selectOrcaFilamentPreset(bad,"Shared PLA","Printer X"),error);
}
const shadowedLibraryCycle=extractOrcaVendorCatalog([
  filamentVendor("OrcaFilamentLibrary",[
    {name:"Library base",instantiation:"false",inherits:"Library base"}
  ]),
  filamentVendor("Tuned",[{...explicitLeaf,inherits:"Library base"}])
]);
assert.throws(()=>selectOrcaFilamentPreset(shadowedLibraryCycle,"Shared PLA","Printer X"),/inheritance cycle/);
const validShadow=extractOrcaVendorCatalog([sharedLibrary,
  filamentVendor("Tuned",[{...explicitLeaf,inherits:"Library base",alias:"Explicit PLA",
    compatible_printers:["Printer Y"]}])
]);
assert.equal(selectOrcaFilamentPreset(validShadow,"Explicit PLA","Printer Y").name,"Leaf @Tuned");
assert.throws(()=>selectOrcaFilamentPreset(validShadow,"Shared PLA","Printer X"),/No compatible/);
console.log("PASS: explicit leaf fields preserve precedence without hiding broken local or library ancestry");

// A native condition is relevant only when the effective explicit list is
// empty. Without the native expression evaluator, fail closed instead of
// silently selecting the generic fallback. A nonempty list remains decisive.
const conditionalBase={name:"Conditional base",instantiation:"false",
  compatible_printers_condition:'printer_model == "Printer X"'};
for(const list of [undefined,[]]) {
  const leaf={name:"Generic PLA @Conditional",inherits:"Conditional base"};
  if(list!==undefined)leaf.compatible_printers=list;
  const conditional=extractOrcaVendorCatalog([globalFilaments,
    filamentVendor("Tuned",[conditionalBase,leaf])]);
  assert.throws(()=>selectOrcaFilamentPreset(conditional,"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
const explicitConditional=extractOrcaVendorCatalog([globalFilaments,
  filamentVendor("Tuned",[conditionalBase,{name:"Generic PLA @Conditional",
    inherits:"Conditional base",compatible_printers:["Printer X"]}])]);
assert.equal(selectOrcaFilamentPreset(explicitConditional,"Generic PLA","Printer X").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(explicitConditional,"Generic PLA","Printer Y").vendor,"OrcaFilamentLibrary");
const clearedCondition=extractOrcaVendorCatalog([globalFilaments,
  filamentVendor("Tuned",[conditionalBase,{name:"Generic PLA @Conditional",
    inherits:"Conditional base",compatible_printers_condition:""}])]);
assert.equal(selectOrcaFilamentPreset(clearedCondition,"Generic PLA","Printer X").vendor,"OrcaFilamentLibrary");
const conditionalGlobal=extractOrcaVendorCatalog([filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",compatible_printers_condition:'printer_model == "Printer X"'}
])]);
assert.throws(()=>selectOrcaFilamentPreset(conditionalGlobal,"Generic PLA","Printer X"),
  /Unresolved filament printer condition/);
for(const bad of [null,[],false,123]) {
  const invalid=extractOrcaVendorCatalog([globalFilaments,
    filamentVendor("Tuned",[{name:"Generic PLA @Conditional",compatible_printers_condition:bad}])]);
  assert.throws(()=>selectOrcaFilamentPreset(invalid,"Generic PLA","Printer X"),
    /Invalid inherited compatible_printers_condition/);
}
console.log("PASS: conditional filament candidates fail closed unless an explicit nonempty printer list takes precedence");

// Preset.cpp (v2.5.0): a nonempty compatible_printers list is decisive
// even for a library preset. @System naming is not a compatibility bypass.
const restrictedGlobal=extractOrcaVendorCatalog([filamentVendor("OrcaFilamentLibrary",[
  {name:"Restricted base",instantiation:"false",compatible_printers:["Printer X"]},
  {name:"Generic PLA @System",inherits:"Restricted base"}
])]);
assert.equal(selectOrcaFilamentPreset(restrictedGlobal,"Generic PLA","Printer X").name,"Generic PLA @System");
assert.throws(()=>selectOrcaFilamentPreset(restrictedGlobal,"Generic PLA","Printer Y"),/No compatible/);
const clearedGlobal=extractOrcaVendorCatalog([filamentVendor("OrcaFilamentLibrary",[
  {name:"Restricted base",instantiation:"false",compatible_printers:["Printer X"]},
  {name:"Generic PLA @System",inherits:"Restricted base",compatible_printers:[]}
])]);
assert.equal(selectOrcaFilamentPreset(clearedGlobal,"Generic PLA","Printer Y").name,"Generic PLA @System");
const directGlobal=filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",compatible_printers:["Printer X"],compatible_printers_condition:'printer_model == "Printer Y"'}
]);
const directGlobalCatalog=extractOrcaVendorCatalog([directGlobal]);
assert.throws(()=>selectOrcaFilamentPreset(directGlobalCatalog,"Generic PLA","Printer Y"),/No compatible/);
assert.equal(selectOrcaFilamentPreset(directGlobalCatalog,"Generic PLA","Printer X").compatible,true);
const restrictedWithSpecific=extractOrcaVendorCatalog([directGlobal,filamentVendor("Tuned",[
  {name:"Generic PLA @Tuned",compatible_printers:["Printer Y"]}
])]);
assert.equal(selectOrcaFilamentPreset(restrictedWithSpecific,"Generic PLA","Printer Y").vendor,"Tuned");
console.log("PASS: global fallback honors direct and inherited explicit printer restrictions");


// Only the active preset name (not printer_model) is available in this
// catalog API. The native Preset.cpp overload supplies printer_preset.
const exactConditionCatalog=(condition,list=[])=>extractOrcaVendorCatalog([
  globalFilaments,filamentVendor("Tuned",[
    {name:"Exact base",instantiation:"false",compatible_printers_condition:condition},
    {name:"Generic PLA @Exact",inherits:"Exact base",compatible_printers:list}
  ])
]);
const eq=exactConditionCatalog('printer_preset == "Printer X"');
assert.equal(selectOrcaFilamentPreset(eq,"Generic PLA","Printer X").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(eq,"Generic PLA","Printer Y").vendor,"OrcaFilamentLibrary");
assert.equal(selectOrcaFilamentPreset(eq,"Generic PLA","printer X").vendor,"OrcaFilamentLibrary");
const neq=exactConditionCatalog(' printer_preset != "Printer X" ');
assert.equal(selectOrcaFilamentPreset(neq,"Generic PLA","Printer X").vendor,"OrcaFilamentLibrary");
assert.equal(selectOrcaFilamentPreset(neq,"Generic PLA","Printer Y").vendor,"Tuned");
const decisive=exactConditionCatalog('printer_preset == "Printer X"',['Printer Y']);
assert.equal(selectOrcaFilamentPreset(decisive,"Generic PLA","Printer X").vendor,"OrcaFilamentLibrary");
assert.equal(selectOrcaFilamentPreset(decisive,"Generic PLA","Printer Y").vendor,"Tuned");
for(const bad of [
  'printer_model == "Printer X"',
  'printer_preset == "Printer X" || true',
  'printer_preset == "Printer X" + "Y"',
  'printer_preset == "Printer\\" X"',
  'printer_preset == "Printer\\\\ X"',
  'printer_preset == "Printer X"\n',
  'printer_preset == "印刷機"',
  'printer_preset == ""',
  'printer_preset == "'+'A'.repeat(161)+'"'
]) {
  assert.throws(()=>selectOrcaFilamentPreset(exactConditionCatalog(bad),"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
const exactGlobal=extractOrcaVendorCatalog([filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",compatible_printers_condition:'printer_preset == "Printer X"'}
])]);
assert.equal(selectOrcaFilamentPreset(exactGlobal,"Generic PLA","Printer X").global,true);
assert.throws(()=>selectOrcaFilamentPreset(exactGlobal,"Generic PLA","Printer Y"),/No compatible/);
console.log("PASS: exact printer_preset equality and inequality, explicit list precedence, unsupported condition refusal");

// Symbolic AND binds tighter than OR. The parser must validate all terms,
// including those that could be skipped by JS-style short-circuit evaluation.
const X='printer_preset == "Printer X"', Y='printer_preset == "Printer Y"';
const notX='printer_preset != "Printer X"';
for(const [condition,printer,expected] of [
  [X+' || '+Y+' && '+notX,"Printer X","Tuned"],
  [X+' || '+Y+' && '+notX,"Printer Y","Tuned"],
  [X+' || '+Y+' && '+notX,"Printer Z","OrcaFilamentLibrary"],
  [X+'&&'+notX+'||'+Y,"Printer X","OrcaFilamentLibrary"],
  [X+'&&'+notX+'||'+Y,"Printer Y","Tuned"],
  [X+' || '+Y+' && '+X,"Printer Y","OrcaFilamentLibrary"],
  ['printer_preset == "A && B || C" || '+Y,"A && B || C","Tuned"],
  [Array(16).fill(X).join(" || "),"Printer X","Tuned"]
]) {
  assert.equal(selectOrcaFilamentPreset(exactConditionCatalog(condition),"Generic PLA",printer).vendor,expected);
}
for(const bad of [
  X+' || printer_model == "Printer Y"',
  notX+' && printer_model == "Printer Y"',
  X+' || ', X+' && && '+Y, X+' | '+Y,
  X+' || printer_preset == "Printer\\X"',
  X+' ||\n'+Y, Array(17).fill(X).join(" || "),
  X+' '.repeat(4097)
]) {
  assert.throws(()=>selectOrcaFilamentPreset(exactConditionCatalog(bad),"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
console.log("PASS: bounded symbolic boolean chains, native operator precedence, full validation and limits");

 // Grouping follows the pinned native unary_expression grammar. A group is
 // boolean only in this subset; unsupported subexpressions remain errors.
for(const [condition,printer,expected] of [
  ['('+X+' || '+Y+') && '+notX,"Printer X","OrcaFilamentLibrary"],
  ['('+X+' || '+Y+') && '+notX,"Printer Y","Tuned"],
  ['('+X+' || '+Y+') && '+notX,"Printer Z","OrcaFilamentLibrary"],
  [X+' || ('+Y+' && '+X+')',"Printer X","Tuned"],
  [X+' || ('+Y+' && '+X+')',"Printer Y","OrcaFilamentLibrary"],
  [' ( ( '+X+' ) || ( '+Y+' && '+notX+' ) ) ',"Printer Y","Tuned"],
  ['printer_preset == "A (B)" && ('+notX+')',"A (B)","Tuned"],
  ['('.repeat(8)+X+')'.repeat(8),"Printer X","Tuned"],
  ['('+Array(16).fill(X).join(' || ')+')',"Printer X","Tuned"]
]) {
  assert.equal(selectOrcaFilamentPreset(exactConditionCatalog(condition),"Generic PLA",printer).vendor,expected);
}
for(const bad of [
  '()', '('+X, X+')', '('+X+'))', '('+X+' || )', '('+X+')('+Y+')',
  X+' || (printer_model == "Printer Y")',
  notX+' && (printer_model == "Printer Y")',
  '('+X+') == "true"',
  '('.repeat(9)+X+')'.repeat(9),
  '('+Array(17).fill(X).join(' || ')+')'
]) {
  assert.throws(()=>selectOrcaFilamentPreset(exactConditionCatalog(bad),"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
console.log("PASS: bounded grouped printer conditions, precedence, quoted parentheses, malformed and over-limit groups");

// Native unary ! applies to its operand; only grouped boolean expressions
// are supported. Negation and group nesting share the existing depth budget.
for(const [condition,printer,expected] of [
  ['!('+X+')',"Printer X","OrcaFilamentLibrary"],
  ['!('+X+')',"Printer Y","Tuned"],
  ['!!('+X+')',"Printer X","Tuned"],
  ['!('+X+' || '+Y+')',"Printer Z","Tuned"],
  ['!('+X+' || '+Y+')',"Printer Y","OrcaFilamentLibrary"],
  ['!('+X+') && '+Y,"Printer Y","Tuned"],
  [X+' || !('+Y+') && '+notX,"Printer Z","Tuned"],
  [' ! ( ! ('+X+') ) ',"Printer X","Tuned"],
  ['!'.repeat(7)+'('+X+')',"Printer X","OrcaFilamentLibrary"],
  ['printer_preset == "A ! B"',"A ! B","Tuned"]
]) {
  assert.equal(selectOrcaFilamentPreset(exactConditionCatalog(condition),"Generic PLA",printer).vendor,expected);
}
for(const bad of [
  '!'+X, '!!'+X, '!()', '!('+X, '!('+X+')!',
  X+' || !(printer_model == "Printer Y")',
  notX+' && !(printer_model == "Printer Y")',
  '!'.repeat(8)+'('+X+')', '('.repeat(7)+'!('+X+')'+')'.repeat(7),
  '!('+Array(17).fill(X).join(' || ')+')'
]) {
  assert.throws(()=>selectOrcaFilamentPreset(exactConditionCatalog(bad),"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
console.log("PASS: bounded grouped boolean negation, native unary precedence and unsupported operand refusal");

// Native v2.5.0 PlaceholderParser.cpp also admits keyword logical
// operators and <> inequality. Preserve boundaries, precedence, and limits.
const altNeq='printer_preset <> "Printer X"';
for(const [condition,printer,expected] of [
  [X+' or '+Y+' and '+altNeq,"Printer X","Tuned"],
  [X+' or '+Y+' and '+altNeq,"Printer Y","Tuned"],
  [X+' or '+Y+' and '+altNeq,"Printer Z","OrcaFilamentLibrary"],
  ['('+X+' or '+Y+') and '+altNeq,"Printer X","OrcaFilamentLibrary"],
  ['('+X+' or '+Y+') and '+altNeq,"Printer Y","Tuned"],
  ['not ('+X+')',"Printer Y","Tuned"],
  ['not!('+X+')',"Printer X","Tuned"],
  ['not('+X+' or '+Y+')',"Printer Y","OrcaFilamentLibrary"],
  [altNeq,"Printer X","OrcaFilamentLibrary"],
  [altNeq,"Printer Y","Tuned"],
  ['printer_preset == "A and or not <>"',"A and or not <>","Tuned"],
  [Array(16).fill(X).join(' or '),"Printer X","Tuned"]
]) {
  assert.equal(selectOrcaFilamentPreset(exactConditionCatalog(condition),"Generic PLA",printer).vendor,expected);
}
for(const bad of [
  X+' orchid '+Y, X+' android '+Y, 'notable ('+X+')',
  X+' orprinter_preset == "Printer Y"', X+' and_ '+Y,
  'not '+X, X+' OR '+Y, X+' or true',
  X+' or (printer_model == "Printer X")',
  altNeq+' and (printer_model == "Printer X")',
  Array(17).fill(X).join(' or '), 'not '.repeat(8)+'('+X+')'
]) {
  assert.throws(()=>selectOrcaFilamentPreset(exactConditionCatalog(bad),"Generic PLA","Printer X"),
    /Unresolved filament printer condition/);
}
console.log("PASS: bounded native keyword logical operators and alternate inequality, exact token boundaries and full validation");

// Explicit vendor context is required for native printer_model (coString).
// Same-named variants across vendors must never leak into the comparison.
function machineSource(name,records) {
  const machine_list=records.map((p,i)=>({name:p.name,sub_path:"machine/m"+i+".json"}));
  return {name,index:{name,version:"01.00.00.00",machine_model_list:[],filament_list:[],process_list:[],machine_list},
    files:Object.fromEntries(records.map((p,i)=>["machine/m"+i+".json",{type:"machine",...p}]))};
}
const modelCondition='printer_model == "Model A"';
const modelFilament=filamentVendor("Tuned",[{name:"Generic PLA @Model",compatible_printers_condition:modelCondition}]);
const ma=machineSource("Machine A",[{name:"Base",printer_model:"Model A"},{name:"Common Printer",inherits:"Base"}]);
const mb=machineSource("Machine B",[{name:"Common Printer",printer_model:"Model B"}]);
const mc=extractOrcaVendorCatalog([globalFilaments,modelFilament,ma,mb]);
assert.equal(selectOrcaFilamentPreset(mc,"Generic PLA","Common Printer","Machine A").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(mc,"Generic PLA","Common Printer","Machine B").vendor,"OrcaFilamentLibrary");
assert.throws(()=>selectOrcaFilamentPreset(mc,"Generic PLA","Common Printer"),/Unresolved filament printer condition/);
assert.throws(()=>selectOrcaFilamentPreset(mc,"Generic PLA","Common Printer","Unknown"),/printer vendor context/);
assert.throws(()=>selectOrcaFilamentPreset(mc,"Generic PLA","Missing","Machine A"),/Unresolved filament printer condition/);
for(const [condition,expected] of [
  ['printer_model <> "Model B" and printer_preset == "Common Printer"',"Tuned"],
  ['not (printer_model == "Model A")',"OrcaFilamentLibrary"],
  ['printer_model != "Model A" or printer_preset == "Common Printer"',"Tuned"]
]) {
  const cat=extractOrcaVendorCatalog([globalFilaments,ma,filamentVendor("Tuned",[
    {name:"Generic PLA @Model",compatible_printers_condition:condition}
  ])]);
  assert.equal(selectOrcaFilamentPreset(cat,"Generic PLA","Common Printer","Machine A").vendor,expected);
}
for(const records of [
  [{name:"Common Printer",printer_model:"Model B",inherits:"Base"},{name:"Base",printer_model:"Model A"}],
]) {
  const cat=extractOrcaVendorCatalog([globalFilaments,modelFilament,machineSource("Machine A",records)]);
  assert.equal(selectOrcaFilamentPreset(cat,"Generic PLA","Common Printer","Machine A").vendor,"OrcaFilamentLibrary");
}
for(const records of [
  [{name:"Common Printer"}],
  [{name:"Common Printer",printer_model:""}],
  [{name:"Common Printer",printer_model:["Model A"]}],
  [{name:"Common Printer",printer_model:"Model A",inherits:"Missing"}],
  [{name:"Common Printer",printer_model:"Model A",inherits:"Common Printer"}],
  [{name:"Common Printer",printer_model:"Model A",inherits:"Base"},{name:"Base",includes:["unresolved"]}],
  [{name:"Common Printer",printer_model:"Model A",inherits:"Base"},{name:"Base",printer_model:"Model A",includes:null}],
  [{name:"Common Printer",inherits:"Only B"}]
]) {
  const cat=extractOrcaVendorCatalog([globalFilaments,modelFilament,machineSource("Machine A",records),
    machineSource("Machine B",[{name:"Only B",printer_model:"Model A"}])]);
  assert.throws(()=>selectOrcaFilamentPreset(cat,"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
}
const shortCircuit=extractOrcaVendorCatalog([globalFilaments,filamentVendor("Tuned",[
  {name:"Generic PLA @Model",compatible_printers_condition:'printer_preset == "Common Printer" or '+modelCondition}
]),machineSource("Machine A",[{name:"Common Printer"}])]);
assert.throws(()=>selectOrcaFilamentPreset(shortCircuit,"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
console.log("PASS: explicit vendor-qualified printer_model comparison, inherited model, namespace isolation and unresolved context refusal");

// Native num_extruders is derived from the inherited nozzle vector.
const countCatalog=(condition,records)=>extractOrcaVendorCatalog([
  globalFilaments,filamentVendor("Tuned",[{name:"Generic PLA @Count",compatible_printers_condition:condition}]),
  machineSource("Machine A",records),
  machineSource("Machine B",[{name:"Common Printer",nozzle_diameter:["0.6"]}])
]);
const fourTools=[{name:"Common Printer",inherits:"Base"},{name:"Base",nozzle_diameter:["0.4","0.4","0.4","0.4"]}];
const countCondition="num_extruders == 4";
const fourCatalog=countCatalog(countCondition,fourTools);
assert.equal(selectOrcaFilamentPreset(fourCatalog,"Generic PLA","Common Printer","Machine A").vendor,"Tuned");
assert.equal(selectOrcaFilamentPreset(fourCatalog,"Generic PLA","Common Printer","Machine B").vendor,"OrcaFilamentLibrary");
assert.throws(()=>selectOrcaFilamentPreset(fourCatalog,"Generic PLA","Common Printer"),/Unresolved filament printer condition/);
for(const [condition,expected] of [
  ["num_extruders != 1","Tuned"],["num_extruders <> 4","OrcaFilamentLibrary"],
  ["num_extruders > 1","Tuned"],["num_extruders > 4","OrcaFilamentLibrary"],
  ["num_extruders >= 4","Tuned"],["num_extruders >= 5","OrcaFilamentLibrary"],
  ["num_extruders < 5","Tuned"],["num_extruders < 4","OrcaFilamentLibrary"],
  ["num_extruders <= 4","Tuned"],["num_extruders <= 3","OrcaFilamentLibrary"],
  ["num_extruders > 0 and num_extruders <= 4","Tuned"],
  ["not (num_extruders < 4 or num_extruders > 4)","Tuned"],
  ['printer_preset == "Common Printer" and num_extruders == 4',"Tuned"],
  ["not (num_extruders == 4)","OrcaFilamentLibrary"]
]) {
  assert.equal(selectOrcaFilamentPreset(countCatalog(condition,fourTools),"Generic PLA","Common Printer","Machine A").vendor,expected);
}
const overridden=[{name:"Common Printer",inherits:"Base",nozzle_diameter:["0.6"]},fourTools[1]];
assert.equal(selectOrcaFilamentPreset(countCatalog(countCondition,overridden),"Generic PLA","Common Printer","Machine A").vendor,"OrcaFilamentLibrary");
for(const bad of [null,[],["0"],["NaN"],["0.4mm"],["0.4",""],"0.4",[0.4],Array(65).fill("0.4")]) {
  const cat=countCatalog(countCondition,[{name:"Common Printer",nozzle_diameter:bad}]);
  assert.throws(()=>selectOrcaFilamentPreset(cat,"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
}
for(const condition of ["num_extruders == 4.0","num_extruders == 04","num_extruders == 4e0",
  'num_extruders == "4"',"num_extruders > -1","num_extruders >= 4.0",
  "num_extruders <= 04","num_extruders > 9999","num_extruders > 1 < 5",
  "num_extruders == 4 + 0"]) {
  assert.throws(()=>selectOrcaFilamentPreset(countCatalog(condition,fourTools),"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
}
for(const records of [
  [{name:"Common Printer"}],
  [{name:"Common Printer",inherits:"Missing",nozzle_diameter:["0.4"]}],
  [{name:"Common Printer",inherits:"Common Printer",nozzle_diameter:["0.4"]}],
  [{name:"Common Printer",includes:["unresolved"],nozzle_diameter:["0.4"]}]
]) {
  const cat=countCatalog('printer_preset == "Common Printer" or '+countCondition,records);
  assert.throws(()=>selectOrcaFilamentPreset(cat,"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
}
assert.equal(selectOrcaFilamentPreset(countCatalog("num_extruders > 1",fourTools),"Generic PLA","Common Printer","Machine B").vendor,"OrcaFilamentLibrary");
assert.equal(selectOrcaFilamentPreset(countCatalog("num_extruders <= 1",overridden),"Generic PLA","Common Printer","Machine A").vendor,"Tuned");
assert.throws(()=>selectOrcaFilamentPreset(countCatalog("num_extruders >= 4",fourTools),"Generic PLA","Common Printer"),/Unresolved filament printer condition/);
console.log("PASS: qualified num_extruders integer equality and ordering, inherited and overridden vectors, namespace isolation and fail-closed invalid inputs");

 
// Pinned native indexed coFloats comparison, deliberately refusing absent
// vendor context, out-of-range indices and unsupported arithmetic.
const mixedTools=[{name:"Common Printer",inherits:"Base"},{name:"Base",nozzle_diameter:["0.4","0.6"]}];
for(const [condition,expected] of [
  ["nozzle_diameter[0] == 0.4","Tuned"],
  ["nozzle_diameter[1] == 0.6","Tuned"],
  ["nozzle_diameter[1] == 0.4","OrcaFilamentLibrary"],
  ["nozzle_diameter [ 0 ] != 0.6","Tuned"],
  ["nozzle_diameter[0] <> 0.4","OrcaFilamentLibrary"],
  ["nozzle_diameter[0] == 0.400000001","Tuned"],
  ["nozzle_diameter[0] != 0.400000001","OrcaFilamentLibrary"],
  ["nozzle_diameter[0] == 0.40000002","OrcaFilamentLibrary"],
  ["nozzle_diameter[0] < 0.400000001","Tuned"],
  ["nozzle_diameter[0] >= 0.400000001","OrcaFilamentLibrary"],
  ["nozzle_diameter[1] > 0.4 and nozzle_diameter[0] <= 0.4","Tuned"],
  ["num_extruders == 2 && !(nozzle_diameter[1] < 0.6)","Tuned"]
]) {
  assert.equal(selectOrcaFilamentPreset(countCatalog(condition,mixedTools),"Generic PLA","Common Printer","Machine A").vendor,expected,condition);
}
const diameterCatalog=countCatalog("nozzle_diameter[0] == 0.4",mixedTools);
assert.equal(selectOrcaFilamentPreset(diameterCatalog,"Generic PLA","Common Printer","Machine B").vendor,"OrcaFilamentLibrary");
assert.throws(()=>selectOrcaFilamentPreset(diameterCatalog,"Generic PLA","Common Printer"),/Unresolved filament printer condition/);
const overrideDiameter=[{name:"Common Printer",inherits:"Base",nozzle_diameter:["0.6"]},mixedTools[1]];
assert.equal(selectOrcaFilamentPreset(countCatalog("nozzle_diameter[0] == 0.6",overrideDiameter),"Generic PLA","Common Printer","Machine A").vendor,"Tuned");
for(const condition of [
  "nozzle_diameter == 0.4","nozzle_diameter[-1] == 0.4","nozzle_diameter[2] == 0.4",
  "nozzle_diameter[01] == 0.4","nozzle_diameter[0+1] == 0.4","nozzle_diameter[0] == .4",
  "nozzle_diameter[0] == 4e-1",'nozzle_diameter[0] == "0.4"',"nozzle_diameter[0] == 101",
  "num_extruders == 2 or nozzle_diameter[3] == 0.4",
  "nozzle_diameter[0] == 0.4 + 0"
]) {
  assert.throws(()=>selectOrcaFilamentPreset(countCatalog(condition,mixedTools),"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/,condition);
}
for(const bad of [null,[],["0.4","bad"],["0"],[0.4],"0.4"]) {
  assert.throws(()=>selectOrcaFilamentPreset(countCatalog("nozzle_diameter[0] == 0.4",[{name:"Common Printer",nozzle_diameter:bad}]),"Generic PLA","Common Printer","Machine A"),/Unresolved filament printer condition/);
}
console.log("PASS: indexed nozzle diameter comparisons, numeric tolerance, inherited mixed vectors, qualified context and refusal");

// Pinned Preset.cpp 947-955 and 4432-4464: generic library exclusions
// are derived from same-alias explicit lists, before evaluating conditions.
const exclusionGlobal=filamentVendor("OrcaFilamentLibrary",[
  {name:"Generic PLA @System",compatible_printers_condition:"unsupported_native_expression"}
]);
const exclusionSpecific=filamentVendor("Tuned",[
  {name:"Excluded base",instantiation:"false",compatible_printers:["Parent Printer"]},
  {name:"Generic PLA @Tuned",inherits:"Excluded base"}
]);
const exclusionMachine=machineSource("Machine Exclusion",[
  {name:"Parent Printer"},
  {name:"Child Printer",inherits:"Parent Printer"},
  {name:"Grandchild Printer",inherits:"Child Printer"}
]);
const ec=extractOrcaVendorCatalog([exclusionGlobal,exclusionSpecific,exclusionMachine]);
assert.equal(selectOrcaFilamentPreset(ec,"Generic PLA","Parent Printer").vendor,"Tuned");
assert.throws(()=>selectOrcaFilamentPreset(ec,"Generic PLA","Child Printer","Machine Exclusion"),/No compatible/);
assert.throws(()=>selectOrcaFilamentPreset(ec,"Generic PLA","Grandchild Printer","Machine Exclusion"),/Unresolved filament printer condition/);
assert.throws(()=>selectOrcaFilamentPreset(ec,"Generic PLA","Child Printer"),/Unresolved filament printer condition/);
const plainExclusion=extractOrcaVendorCatalog([globalFilaments,exclusionSpecific,exclusionMachine]);
assert.equal(selectOrcaFilamentPreset(plainExclusion,"Generic PLA","Grandchild Printer","Machine Exclusion").vendor,"OrcaFilamentLibrary");
const nonmatchingAlias=extractOrcaVendorCatalog([globalFilaments,exclusionMachine,filamentVendor("Tuned",[
  {name:"Other PLA @Tuned",compatible_printers:["Parent Printer"]}
])]);
assert.equal(selectOrcaFilamentPreset(nonmatchingAlias,"Generic PLA","Child Printer","Machine Exclusion").vendor,"OrcaFilamentLibrary");
const configOnlyExclusion=extractOrcaVendorCatalog([globalFilaments,exclusionMachine,filamentVendor("Tuned",[
  {name:"Generic PLA @Template",instantiation:"false",compatible_printers:["Parent Printer"]}
])]);
assert.equal(selectOrcaFilamentPreset(configOnlyExclusion,"Generic PLA","Child Printer","Machine Exclusion").vendor,"OrcaFilamentLibrary");
const otherVendorMachine=machineSource("Other Machine",[{name:"Child Printer"}]);
const qualifiedExclusion=extractOrcaVendorCatalog([globalFilaments,exclusionSpecific,exclusionMachine,otherVendorMachine]);
assert.equal(selectOrcaFilamentPreset(qualifiedExclusion,"Generic PLA","Child Printer","Other Machine").vendor,"OrcaFilamentLibrary");
console.log("PASS: same-alias library exclusions, immediate qualified parent, condition precedence and config-only guard");
