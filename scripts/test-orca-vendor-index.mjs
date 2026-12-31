import {inspectIndexedOrcaRestoreStages} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaPostCompatibilityFilaments} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaNozzleVolumeRestore} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFlushSettings} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFilamentColors} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedFilamentCount} from "./orca-vendor-index.mjs";
import {inspectIndexedOrcaSavedSelectionEvidence,inspectIndexedOrcaStrictSelectionEvidence,inspectIndexedOrcaSavedFilamentSlots} from "./orca-vendor-index.mjs";
import assert from "node:assert/strict";
import {resolveFullOrcaProfileFamily} from "./orca-full-profile.mjs";
import {inspectIndexedOrcaMachineDefaults,inspectIndexedOrcaInitialDefaultEvidence} from "./orca-vendor-index.mjs";
import {extractVendorProfileRecords,resolveIndexedOrcaProfiles,validateProfilePath,listVendorProfileEntries,resolveSparseIndexedOrcaFamily,resolveSparseIndexedOrcaProfiles,planSparseIndexedFilamentChain,resolveFullSparseIndexedFilament,resolveFullSparseIndexedOrcaFamily} from "./orca-vendor-index.mjs";

const index={
 name:"Sample Vendor",version:"01.00.00.00",
 machine_model_list:[{name:"Test Printer",sub_path:"machine/Test Printer.json"}],
 machine_list:[
  {name:"fdm_machine_common",sub_path:"machine/fdm_machine_common.json"},
  {name:"Test Printer 0.4 nozzle",sub_path:"machine/Test Printer 0.4 nozzle.json"},
 ],
 filament_list:[{name:"Generic PLA @Test",sub_path:"filament/Generic PLA @Test.json"}],
 process_list:[{name:"0.20mm Standard @Test",sub_path:"process/0.20mm Standard @Test.json"}],
};
const files={
 "machine/Test Printer.json":{type:"machine_model",name:"Test Printer",nozzle_diameter:"0.4"},
 "machine/fdm_machine_common.json":{type:"machine",name:"fdm_machine_common",nozzle_diameter:["0.4"],printable_height:"250"},
 "machine/Test Printer 0.4 nozzle.json":{type:"machine",name:"Test Printer 0.4 nozzle",inherits:"fdm_machine_common"},
 "filament/Generic PLA @Test.json":{type:"filament",name:"Generic PLA @Test",nozzle_temperature:["210"],bed_temperature:["55"],compatible_printers:["Test Printer 0.4 nozzle"]},
 "process/0.20mm Standard @Test.json":{type:"process",name:"0.20mm Standard @Test",layer_height:"0.2",wall_loops:"2",compatible_printers:["Test Printer 0.4 nozzle"]},
};
const selection={machine:"Test Printer 0.4 nozzle",filament:"Generic PLA @Test",process:"0.20mm Standard @Test"};
const extracted=extractVendorProfileRecords(index,files);
assert.equal(extracted.models[0].type,"machine_model");
assert.equal(extracted.records.length,4);
const resolved=resolveIndexedOrcaProfiles(index,files,selection);
assert.equal(resolved.machine.settings.nozzle_diameter,"0.4");
assert.equal(resolved.filament.settings.nozzle_temperature,"210");
assert.equal(resolved.source.vendor,"Sample Vendor");
for (const unsafe of ["../escape.json","machine/../../file.json","/machine/foo.json","machine\\bad.json","machine/.hidden.json","filament/../x.json","https://host/x.json"]) {
  assert.throws(()=>validateProfilePath(unsafe),/Unsafe|Unsupported/);
}
assert.throws(()=>extractVendorProfileRecords(index,{...files,"process/rogue.json":{}}),/Unindexed/);
assert.throws(()=>extractVendorProfileRecords(index,{...files,"machine/fdm_machine_common.json":undefined}),/Missing/);
assert.throws(()=>extractVendorProfileRecords(index,{...files,"machine/fdm_machine_common.json":{type:"filament",name:"fdm_machine_common"}}),/mismatch/);
assert.throws(()=>extractVendorProfileRecords({...index,version:"invalid"},files),/metadata/);
console.log("PASS: Orca vendor index registration, model separation, single-value vectors and path safety");

 // The source index version is a literal 11-character string, not a coerced value.
for(const version of [["01.00.00.00"],"01.00.00.00\n","01.00.00.00\r","01.00.00.00 ",null,1,{}]){
  assert.throws(()=>extractVendorProfileRecords({...index,version},files),/metadata/);
}
assert.equal(extractVendorProfileRecords({...index,version:"02.03.02.88"},files).version,"02.03.02.88");

// Serialized bytes, not UTF-16 length: accept the exact byte ceiling and
// reject a one-byte excess, including records with non-ASCII descriptions.
{
  const key="machine/Test Printer.json";
  const max=1024*1024;
  const record={...files[key],description:""};
  const overhead=new TextEncoder().encode(JSON.stringify(record)).byteLength;
  const payload="あ".repeat(Math.floor((max-overhead)/3))+"x".repeat((max-overhead)%3);
  const exact={...record,description:payload};
  assert.equal(new TextEncoder().encode(JSON.stringify(exact)).byteLength,max);
  assert.ok(JSON.stringify(exact).length<max);
  assert.equal(extractVendorProfileRecords(index,{...files,[key]:exact}).models.length,1);
  assert.throws(()=>extractVendorProfileRecords(index,{...files,[key]:{...exact,description:payload+"x"}}),/too large/);
}
console.log("PASS: exact vendor index version string and serialized UTF-8 record byte ceiling");

// Real vendor indices contain hundreds of presets, even when the selected
// three inheritance chains are small. Unselected records are still checked
// for index identity and collection metadata, but their settings are not applied.
{
  const many=Array.from({length:110},(_,i)=>({name:"Other "+i,sub_path:"process/Other "+i+".json"}));
  const largeIndex={...index,process_list:[...index.process_list,...many]};
  const largeFiles={...files,...Object.fromEntries(many.map(item=>[item.sub_path,
    {name:item.name,type:"process",layer_height:"unsupported-unselected"}]))};
  assert.equal(extractVendorProfileRecords(largeIndex,largeFiles).records.length,114);
  const large=resolveIndexedOrcaProfiles(largeIndex,largeFiles,selection);
  assert.deepEqual(large.machine.settings,resolved.machine.settings);
  assert.deepEqual(large.filament.settings,resolved.filament.settings);
  assert.deepEqual(large.process.settings,resolved.process.settings);
  assert.equal(large.source.entries,115);
  const machineKey="machine/Test Printer 0.4 nozzle.json";
  const parentKey="machine/fdm_machine_common.json";
  assert.throws(()=>resolveIndexedOrcaProfiles(largeIndex,{...largeFiles,
    [machineKey]:{...largeFiles[machineKey],inherits:"Other 0"}},selection),/Missing inherited profile/);
  assert.throws(()=>resolveIndexedOrcaProfiles(largeIndex,{...largeFiles,
    [parentKey]:{...largeFiles[parentKey],inherits:selection.machine}},selection),/inheritance cycle/);
  assert.throws(()=>resolveIndexedOrcaProfiles(largeIndex,{...largeFiles,
    [many[0].sub_path]:{...largeFiles[many[0].sub_path],compatible_printers:"bad"}},selection),/Invalid compatible_printers/);
  assert.throws(()=>resolveIndexedOrcaProfiles(largeIndex,{...largeFiles,
    [many[0].sub_path]:{...largeFiles[many[0].sub_path],name:"wrong"}},selection),/mismatch/);
  const deep={...largeFiles};
  for(let i=0;i<22;i++)deep[many[i].sub_path]={...deep[many[i].sub_path],inherits:many[i+1].name};
  assert.throws(()=>resolveIndexedOrcaProfiles(largeIndex,deep,{...selection,process:many[0].name}),/inheritance too deep/);
}
console.log("PASS: large vendor index selected inheritance closure and metadata guards");

 // A full index can be inspected without profile payloads. This must never
 // authorize missing records in the existing strict extraction path.
 {
   const listed=listVendorProfileEntries(index);
   assert.equal(listed.vendor,"Sample Vendor");
   assert.equal(listed.version,index.version);
   assert.equal(listed.entries.length,5);
   assert.deepEqual(listed.entries.find(e=>e.type==="machine_model"),
     {type:"machine_model",name:"Test Printer",path:"machine/Test Printer.json"});
   assert.throws(()=>extractVendorProfileRecords(index,{}),/Missing indexed profile file/);
   const duplicateName={...index,process_list:[...index.process_list,
     {name:index.process_list[0].name,sub_path:"process/different.json"}]};
   assert.throws(()=>listVendorProfileEntries(duplicateName),/Duplicate indexed profile/);
   const duplicatePath={...index,machine_model_list:[
     {name:"Other model",sub_path:index.machine_list[0].sub_path}]};
   assert.throws(()=>listVendorProfileEntries(duplicatePath),/Duplicate indexed profile/);
   const wrongFolder={...index,process_list:[{name:"Wrong",sub_path:"machine/wrong.json"}]};
   assert.throws(()=>listVendorProfileEntries(wrongFolder),/folder\/type mismatch/);
   assert.throws(()=>listVendorProfileEntries({...index,process_list:[
     {name:"Escape",sub_path:"process/../escape.json"}]}),/Unsafe/);
   const full={name:"Large",version:index.version,process_list:Array.from({length:3000},
     (_,i)=>({name:"Preset "+i,sub_path:"process/p"+i+".json"}))};
   assert.equal(listVendorProfileEntries(full).entries.length,3000);
   assert.throws(()=>listVendorProfileEntries({...full,process_list:[...full.process_list,
     {name:"Overflow",sub_path:"process/overflow.json"}]}),/too many profiles/);
 }
 console.log("PASS: metadata-only vendor index preflight, duplicates, path safety and entry ceiling");

// Full index, but only the requested same-family inheritance closure.
{
  const many=Array.from({length:200},(_,i)=>({name:"Other "+i,sub_path:"machine/Other "+i+".json"}));
  const full={...index,machine_list:[...index.machine_list,...many]};
  const parent="machine/fdm_machine_common.json",child="machine/Test Printer 0.4 nozzle.json";
  const sparse={[child]:files[child],[parent]:files[parent]};
  const family=resolveSparseIndexedOrcaFamily(full,sparse,"machine",selection.machine);
  assert.deepEqual(family.settings,resolved.machine.settings);
  assert.deepEqual(family.chain,["fdm_machine_common",selection.machine]);
  assert.equal(family.source.entries,205);
  assert.equal(family.source.loadedRecords,2);
  assert.throws(()=>extractVendorProfileRecords(full,sparse),/Missing indexed profile file/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{[child]:files[child]},"machine",selection.machine),/Missing inherited profile/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{...sparse,[parent]:{...files[parent],inherits:selection.machine}},"machine",selection.machine),/inheritance cycle/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{...sparse,[parent]:{...files[parent],name:"Wrong"}},"machine",selection.machine),/name\/type mismatch/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{...sparse,"machine/unlisted.json":{}},"machine",selection.machine),/Unindexed/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{...sparse,[many[0].sub_path]:{name:many[0].name,type:"machine"}},"machine",selection.machine),/Unused sparse/);
  assert.throws(()=>resolveSparseIndexedOrcaFamily(full,{...sparse,"machine/Test Printer.json":files["machine/Test Printer.json"]},"machine",selection.machine),/wrong-family/);
}
console.log("PASS: sparse indexed family uses only selected closure without relaxing full bundle validation");

// Separate explicit vendor sources must retain the existing compatibility gate.
{
  const global={name:"Global Filaments",version:index.version,
    filament_list:index.filament_list};
  const machine=Object.fromEntries(Object.entries(files).filter(([,r])=>r.type==="machine"));
  const filament=Object.fromEntries(Object.entries(files).filter(([,r])=>r.type==="filament"));
  const process=Object.fromEntries(Object.entries(files).filter(([,r])=>r.type==="process"));
  const sources={machine:{index,files:machine},filament:{index:global,files:filament},process:{index,files:process}};
  const result=resolveSparseIndexedOrcaProfiles(sources,selection);
  for(const type of ["machine","filament","process"])assert.deepEqual(result[type],resolved[type]);
  assert.equal(result.sources.filament.vendor,"Global Filaments");
  assert.equal(result.sources.machine.vendor,index.name);
  assert.equal(result.sources.machine.loadedRecords,2);
  const fk=Object.keys(filament)[0],pk=Object.keys(process)[0];
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,filament:{index:global,
    files:{[fk]:{...filament[fk],compatible_printers:["Other Printer"]}}}},selection),/not compatible/);
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,process:{index,
    files:{[pk]:{...process[pk],compatible_printers:["Other Printer"]}}}},selection),/not compatible/);
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,filament:{index:global,
    files:{[fk]:{...filament[fk],inherits:"fdm_machine_common"}}}},selection),/Missing inherited profile/);
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,process:{index,files:filament}},selection),/wrong-family/);
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,extra:{}},selection),/three explicit/);
  const other={name:"Unused",sub_path:"filament/Unused.json"};
  assert.throws(()=>resolveSparseIndexedOrcaProfiles({...sources,filament:{
    index:{...global,filament_list:[...global.filament_list,other]},
    files:{...filament,[other.sub_path]:{name:other.name,type:"filament"}}}},selection),/Unused sparse/);
}
console.log("PASS: sparse multi-vendor selection preserves compatibility, provenance and exact family closures");


// Offline plan only: do not substitute a library parent for a missing
// local payload, and never jump from the library back into a vendor.
{
  const child={name:"Child",sub_path:"filament/Child.json"};
  const parent={name:"Parent",sub_path:"filament/Parent.json"};
  const root={name:"Root",sub_path:"filament/base/Root.json"};
  const rec=(entry,inherits)=>({type:"filament",name:entry.name,inherits});
  const primary={index:{name:"Vendor",version:index.version,filament_list:[child,parent]},
    files:{[child.sub_path]:rec(child,"Parent")}};
  const library={index:{name:"OrcaFilamentLibrary",version:index.version,filament_list:[parent,root]},files:{}};
  let plan=planSparseIndexedFilamentChain(primary,library,"Child");
  assert.equal(plan.status,"missing-file");
  assert.equal(plan.required.vendor,"Vendor");
  assert.equal(plan.required.path,parent.sub_path);
  const completeLocal={...primary,files:{...primary.files,[parent.sub_path]:rec(parent,"")}};
  assert.deepEqual(planSparseIndexedFilamentChain(completeLocal,library,"Child").chain.map(e=>e.vendor),["Vendor","Vendor"]);
  const external={...primary,index:{...primary.index,filament_list:[child]}};
  plan=planSparseIndexedFilamentChain(external,library,"Child");
  assert.equal(plan.required.vendor,"OrcaFilamentLibrary");
  const partial={...library,files:{[parent.sub_path]:rec(parent,"Root")}};
  plan=planSparseIndexedFilamentChain(external,partial,"Child");
  assert.equal(plan.required.path,root.sub_path);
  const full={...partial,files:{...partial.files,[root.sub_path]:rec(root,"")}};
  plan=planSparseIndexedFilamentChain(external,full,"Child");
  assert.equal(plan.status,"complete");
  assert.deepEqual(plan.chain.map(e=>[e.vendor,e.name]),[["OrcaFilamentLibrary","Root"],["OrcaFilamentLibrary","Parent"],["Vendor","Child"]]);
  assert.throws(()=>planSparseIndexedFilamentChain(external,{...partial,files:{[parent.sub_path]:rec(parent,"Child")}},"Child"),/Missing indexed/);
  assert.throws(()=>planSparseIndexedFilamentChain(external,{...partial,files:{[parent.sub_path]:rec(parent,"Parent")}},"Child"),/cycle/);
  assert.throws(()=>planSparseIndexedFilamentChain(completeLocal,full,"Child"),/Unused sparse/);
  assert.throws(()=>planSparseIndexedFilamentChain(external,{...library,index:{...library.index,name:"Other"}},"Child"),/fallback/);
  assert.throws(()=>planSparseIndexedFilamentChain(external,library,"Parent"),/primary source/);
  assert.throws(()=>planSparseIndexedFilamentChain({...external,files:{[child.sub_path]:rec(child,["Parent"]) }},library,"Child"),/Invalid profile name/);
}
console.log("PASS: offline filament acquisition plan preserves local precedence and explicit library closure");

// Full token inspection across a source boundary. Arrays replace rather than
// concatenate; executable strings remain inert data; attribution is qualified.
{
  const child={name:"Vendor PLA",sub_path:"filament/Vendor PLA.json"};
  const parent={name:"Library PLA",sub_path:"filament/base/Library PLA.json"};
  const root={name:"Root",sub_path:"filament/base/Root.json"};
  const primary={index:{name:"Vendor",version:index.version,filament_list:[child]},files:{
    [child.sub_path]:{type:"filament",name:child.name,inherits:parent.name,nozzle_temperature:["215"],filament_start_gcode:"; inert fixture"}}};
  const library={index:{name:"OrcaFilamentLibrary",version:index.version,filament_list:[parent,root]},files:{
    [parent.sub_path]:{type:"filament",name:parent.name,inherits:root.name,nozzle_temperature:["200","210"],filament_density:["1.24"]},
    [root.sub_path]:{type:"filament",name:root.name,filament_density:["1.2"],filament_vendor:["Generic"]}}};
  const actual=resolveFullSparseIndexedFilament(primary,library,child.name);
  assert.deepEqual(actual.chain,[root.name,parent.name,child.name]);
  assert.deepEqual(actual.settings.nozzle_temperature,["215"]);
  assert.deepEqual(actual.settings.filament_density,["1.24"]);
  assert.deepEqual(actual.settings.filament_vendor,["Generic"]);
  assert.equal(actual.settings.filament_start_gcode,"; inert fixture");
  assert.equal(actual.sourceIdentityByKey.nozzle_temperature.vendor,"Vendor");
  assert.equal(actual.sourceIdentityByKey.filament_density.path,parent.sub_path);
  assert.equal(actual.sourceIdentityByKey.filament_vendor.version,index.version);
  assert.equal(actual.usableForPrinting,false);
  actual.settings.nozzle_temperature[0]="999";
  assert.deepEqual(primary.files[child.sub_path].nozzle_temperature,["215"]);
  assert.throws(()=>resolveFullSparseIndexedFilament(primary,{...library,files:{}},child.name),/Incomplete indexed filament chain/);
  const unsafe={...primary,files:{[child.sub_path]:{...primary.files[child.sub_path],unknown:JSON.parse('{"__proto__":1}')}}};
  assert.throws(()=>resolveFullSparseIndexedFilament(unsafe,library,child.name),/Unsafe Orca profile key/);
  const same={...root,name:child.name};
  const ambiguous={index:{...library.index,filament_list:[parent,same]},files:{
    [parent.sub_path]:{...library.files[parent.sub_path],inherits:child.name},
    [same.sub_path]:{type:"filament",name:child.name}}};
  assert.throws(()=>resolveFullSparseIndexedFilament(primary,ambiguous,child.name),/Ambiguous name/);
}
console.log("PASS: qualified full filament inspection preserves values, source attribution and fail-closed boundaries");

// Full sparse inspection retains raw types and unsupported fields separately
// from the restricted slice path. Require exact selected closure and provenance.
{
  const parent="machine/fdm_machine_common.json",child="machine/Test Printer 0.4 nozzle.json";
  const supplied={
    [parent]:{...files[parent],machine_start_gcode:"; inert fixture",custom_vector:["a","b"]},
    [child]:{...files[child],custom_vector:["c"]},
  };
  const full=resolveFullSparseIndexedOrcaFamily(index,supplied,"machine",selection.machine);
  assert.deepEqual(full.settings.nozzle_diameter,["0.4"]);
  assert.deepEqual(full.settings.custom_vector,["c"]);
  assert.equal(full.settings.machine_start_gcode,"; inert fixture");
  assert.deepEqual(full.sourceChain.map(x=>x.path),[parent,child]);
  assert.equal(full.sourceIdentityByKey.machine_start_gcode.path,parent);
  assert.equal(full.sourceIdentityByKey.custom_vector.path,child);
  assert.equal(full.sourceIdentityByKey.nozzle_diameter.vendor,index.name);
  assert.equal(full.usableForPrinting,false);
  full.settings.custom_vector[0]="changed";
  assert.deepEqual(supplied[child].custom_vector,["c"]);
  assert.throws(()=>resolveFullSparseIndexedOrcaFamily(index,{[child]:supplied[child]},"machine",selection.machine),/Missing Orca profile ancestor/);
  assert.throws(()=>resolveFullSparseIndexedOrcaFamily(index,{...supplied,[parent]:{...supplied[parent],inherits:selection.machine}},"machine",selection.machine),/cycle/);
  assert.throws(()=>resolveFullSparseIndexedOrcaFamily(index,{...supplied,[parent]:{...supplied[parent],extra:JSON.parse('{"__proto__":1}')}},"machine",selection.machine),/Unsafe Orca profile key/);
  const unused={name:"Unused",sub_path:"machine/Unused.json"};
  assert.throws(()=>resolveFullSparseIndexedOrcaFamily({...index,machine_list:[...index.machine_list,unused]},
    {...supplied,[unused.sub_path]:{type:"machine",name:unused.name}},"machine",selection.machine),/Unused sparse/);
  const pk="process/0.20mm Standard @Test.json";
  const process=resolveFullSparseIndexedOrcaFamily(index,{[pk]:files[pk]},"process",selection.process);
  assert.equal(process.settings.wall_loops,"2");
  assert.equal(process.sourceIdentityByKey.wall_loops.path,pk);
  assert.throws(()=>resolveFullSparseIndexedOrcaFamily(index,{[pk]:files[pk]},"machine",selection.machine),/wrong-family/);
}
console.log("PASS: full sparse indexed machine/process inspection preserves raw values and source identity");


// Default references preserve declaration order, source, and vendor identity.
{
  const full=resolveFullOrcaProfileFamily([
    {type:"machine",name:"defaults",default_print_profile:selection.process,
      default_filament_profile:[selection.filament,"","Missing PLA"]},
    {type:"machine",name:"child",inherits:"defaults"}
  ],"machine","child");
  const report=inspectIndexedOrcaMachineDefaults(full,[index]);
  assert.equal(report.process.status,"indexed");
  assert.deepEqual(report.process.matches,[{vendor:index.name,version:index.version,path:"process/0.20mm Standard @Test.json"}]);
  assert.equal(report.processSource,"defaults");
  assert.equal(report.filamentSource,"defaults");
  assert.deepEqual(report.filaments.map(f=>f.status),["indexed","empty","not-in-supplied-indices"]);
  assert.equal(report.usableForPrinting,false);
  assert.equal(inspectIndexedOrcaMachineDefaults(full,[index,{...index,name:"Other Vendor"}]).process.status,"ambiguous");
  assert.throws(()=>inspectIndexedOrcaMachineDefaults(full,[index,index]),/Duplicate/);
  const resolve=fields=>resolveFullOrcaProfileFamily([{type:"machine",name:"test",...fields}],"machine","test");
  const missing=inspectIndexedOrcaMachineDefaults(resolve({}),[index]);
  assert.equal(missing.process,null);
  assert.equal(missing.filaments,null);
  const empty=inspectIndexedOrcaMachineDefaults(resolve({default_print_profile:"",default_filament_profile:[]}),[index]);
  assert.equal(empty.process.status,"empty");
  assert.deepEqual(empty.filaments,[]);
  for(const bad of [null,42,["name"]," \t","x".repeat(161)])
    assert.throws(()=>inspectIndexedOrcaMachineDefaults(resolve({default_print_profile:bad}),[index]),/Invalid machine default/);
  for(const bad of [null,"PLA",[1],["\n"],Array(65).fill("PLA")])
    assert.throws(()=>inspectIndexedOrcaMachineDefaults(resolve({default_filament_profile:bad}),[index]),/Invalid/);
}
console.log("PASS: exact default preset references, inheritance, missing/empty/ambiguous and vendor identity");


// Initial preference evidence uses only slot zero and exact indexed identity.
{
  const mk=fields=>resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine,...fields}],"machine",selection.machine);
  const machine=mk({default_print_profile:selection.process,default_filament_profile:[selection.filament,"Other PLA"]});
  const pk="process/0.20mm Standard @Test.json",fk="filament/Generic PLA @Test.json";
  const sources={process:{index,files:{[pk]:files[pk]}},filament:{index,files:{[fk]:files[fk]}}};
  const result=inspectIndexedOrcaInitialDefaultEvidence(machine,[index],sources);
  assert.equal(result.defaults.filaments.length,2);
  assert.equal(result.initialFilamentReference.name,selection.filament);
  assert.equal(result.processPrinterEvidence.listState,"exact-name-listed");
  assert.equal(result.filamentPrinterEvidence.listState,"exact-name-listed");
  assert.equal(result.filamentProcessEvidence.listState,"missing");
  assert.equal(result.requiresNativeVisibilityResolution,true);
  assert.equal(result.usableForPrinting,false);
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[index]).filamentPrinterEvidence,null);
  const firstMissing=mk({default_filament_profile:["Missing",selection.filament]});
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(firstMissing,[index]).initialFilamentReference.status,"not-in-supplied-indices");
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(firstMissing,[index],{filament:sources.filament}),/not uniquely indexed/);
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index,{...index,name:"Other"}],sources),/not uniquely indexed/);
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index],{process:{...sources.process,index:{...index,version:"02.00.00.00"}}}),/identity mismatch/);
  const moved={...index,process_list:[{name:selection.process,sub_path:"process/moved.json"}]};
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index],{process:{index:moved,files:{"process/moved.json":files[pk]}}}),/path mismatch/);
}
console.log("PASS: initial default compatibility evidence uses exact indexed identities and no later-slot fallback");


// A matching leaf vendor/version/path is insufficient if an alternate
// supplied index redirects an ancestor or adds an undeclared library.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine,
    default_print_profile:selection.process,default_filament_profile:[selection.filament]}],"machine",selection.machine);
  const pk="process/0.20mm Standard @Test.json",fk="filament/Generic PLA @Test.json";
  const root={name:"Process Root",sub_path:"process/Process Root.json"};
  const declared={...index,process_list:[...index.process_list,root]};
  const source={index:declared,files:{
    [pk]:{...files[pk],inherits:root.name},
    [root.sub_path]:{type:"process",name:root.name,wall_loops:"3"}
  }};
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[declared],{process:source}).usableForPrinting,false);
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[index]).defaults.process.status,"indexed");
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index],{process:source}),/ancestor index identity mismatch/);
  const moved={...root,sub_path:"process/Alternate Root.json"};
  const alternate={index:{...index,process_list:[...index.process_list,moved]},files:{
    [pk]:source.files[pk],[moved.sub_path]:source.files[root.sub_path]
  }};
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[declared],{process:alternate}),/ancestor index identity mismatch/);
  const materialRoot={name:"Library Root",sub_path:"filament/base/Library Root.json"};
  const libraryIndex={name:"OrcaFilamentLibrary",version:index.version,filament_list:[materialRoot]};
  const filament={index,files:{[fk]:{...files[fk],inherits:materialRoot.name}}};
  const library={index:libraryIndex,files:{[materialRoot.sub_path]:{type:"filament",name:materialRoot.name}}};
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[index,libraryIndex],{filament,library}).usableForPrinting,false);
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index],{filament,library}),/ancestor index identity mismatch/);
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[index,{...libraryIndex,version:"02.00.00.00"}],{filament,library}),/ancestor index identity mismatch/);
}
console.log("PASS: initial default ancestor provenance rejects redirected and undeclared local/library sources");


// An otherwise valid source-qualified library chain must not be chosen by
// hiding a local parent in a second index. Deeper library ancestry stays local
// to that library once the boundary is crossed.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine,
    default_filament_profile:[selection.filament]}],"machine",selection.machine);
  const fk="filament/Generic PLA @Test.json";
  const parent={name:"Shared Parent",sub_path:"filament/Shared Parent.json"};
  const root={name:"Shared Root",sub_path:"filament/Shared Root.json"};
  const declared={...index,filament_list:[...index.filament_list,parent,root]};
  const libraryIndex={name:"OrcaFilamentLibrary",version:index.version,filament_list:[parent,root]};
  const leaf={...files[fk],inherits:parent.name};
  const library={index:libraryIndex,files:{
    [parent.sub_path]:{type:"filament",name:parent.name,inherits:root.name},
    [root.sub_path]:{type:"filament",name:root.name}}};
  const hidden={index,files:{[fk]:leaf}};
  assert.throws(()=>inspectIndexedOrcaInitialDefaultEvidence(machine,[declared,libraryIndex],
    {filament:hidden,library}),/shadows declared local filament/);
  const local={index:declared,files:{[fk]:leaf,[parent.sub_path]:{type:"filament",name:parent.name}}};
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[declared,libraryIndex],
    {filament:local}).usableForPrinting,false);
  const onlyDeepCollision={...index,filament_list:[...index.filament_list,root]};
  assert.equal(inspectIndexedOrcaInitialDefaultEvidence(machine,[onlyDeepCollision,libraryIndex],
    {filament:{...hidden,index:onlyDeepCollision},library}).usableForPrinting,false);
}
console.log("PASS: initial default library boundary rejects hidden local parent but permits deeper library ancestry");


// Saved names only receive preferred defaults under the exact native
// preconditions. Visibility is supplied, never inferred from a partial index.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine,
    default_print_profile:selection.process,
    default_filament_profile:[selection.filament,"Later Filament"]}],"machine",selection.machine);
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament"};
  const check=(extra={})=>inspectIndexedOrcaSavedSelectionEvidence(machine,[index],{...context,...extra});
  const visible={name:selection.filament,state:"visible"};
  assert.deepEqual(check().process,{name:selection.process,reason:"preferred-process"});
  assert.deepEqual(check().filament,{name:null,reason:"visibility-unresolved"});
  assert.deepEqual(check({firstFilamentVisibility:visible}).filament,{name:selection.filament,reason:"preferred-filament-visible"});
  assert.deepEqual(check({firstFilamentVisibility:{...visible,state:"not-visible"}}).filament,
    {name:"Default Filament",reason:"preferred-filament-not-visible"});
  const noWizard=check({preferredPrinter:false,firstFilamentVisibility:visible});
  assert.equal(noWizard.process.name,"Default Setting");
  assert.equal(noWizard.filament.name,"Default Filament");
  const saved=check({savedProcess:"My process",savedFilament:"My filament",firstFilamentVisibility:visible});
  assert.equal(saved.process.name,"My process");
  assert.equal(saved.filament.name,"My filament");
  assert.equal(check({savedProcess:"",savedFilament:""}).filament.name,"");
  assert.equal(check({savedProcess:"default setting",savedFilament:"default filament"}).process.name,"default setting");
  assert.throws(()=>check({firstFilamentVisibility:{name:"Later Filament",state:"visible"}}),/visibility evidence/);
  assert.throws(()=>check({firstFilamentVisibility:{...visible,state:"unknown"}}),/visibility evidence/);
  assert.throws(()=>check({preferredPrinter:"true"}),/preferred printer/);
  assert.throws(()=>check({savedProcess:null}),/saved preset name/);
  assert.equal(saved.requiresNativeCompatibilityResolution,true);
  assert.equal(saved.usableForPrinting,false);
  const absent=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine}],"machine",selection.machine);
  assert.equal(inspectIndexedOrcaSavedSelectionEvidence(absent,[index],context).filament.name,"Default Filament");
}
console.log("PASS: saved selection placeholder substitution requires explicit preferred printer and first-filament visibility; no runtime selection");

// Strict lookup is after placeholder substitution and before compatibility.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine,
    default_print_profile:selection.process,default_filament_profile:[selection.filament]}],"machine",selection.machine);
  const context={preferredPrinter:true,savedProcess:"Default Setting",savedFilament:"Default Filament",
    firstFilamentVisibility:{name:selection.filament,state:"visible"}};
  const process={requestedName:selection.process,canonicalName:selection.process,state:"visible"};
  const filament={requestedName:selection.filament,canonicalName:selection.filament,state:"visible"};
  const check=(obs={},ctx=context)=>inspectIndexedOrcaStrictSelectionEvidence(machine,[index],ctx,obs);
  assert.equal(check().process.state,"unresolved");
  assert.equal(check().filament.state,"unresolved");
  assert.equal(check({process,filament}).process.state,"would-select");
  assert.equal(check({process,filament}).filament.state,"would-select");
  for(const state of ["missing","not-visible"]) {
    const result=check({process:{...process,state},filament:{...filament,state}});
    assert.equal(result.process.state,"would-remain-unselected");
    assert.equal(result.filament.lookupState,state);
  }
  assert.equal(check({process:{...process,canonicalName:"Observed canonical name"}}).process.canonicalName,"Observed canonical name");
  assert.throws(()=>check({process:{...process,requestedName:"Default Setting"}}),/strict selection lookup/);
  assert.throws(()=>check({filament:{...filament,state:"unknown"}}),/strict selection lookup/);
  assert.throws(()=>check({filament:{...filament,canonicalName:""}}),/strict selection lookup/);
  assert.throws(()=>check({filament:{...filament,canonicalName:"bad\nname"}}),/strict selection lookup/);
  assert.throws(()=>check({filament:null}),/strict selection lookup/);
  assert.throws(()=>check({machine:process}),/strict selection observations/);
  assert.throws(()=>check({filament},{...context,firstFilamentVisibility:undefined}),/strict selection lookup/);
  assert.equal(check({}, {...context,firstFilamentVisibility:undefined}).filament.requestedName,null);
  const empty=check({process:{requestedName:"",canonicalName:"",state:"missing"}},{...context,savedProcess:""});
  assert.equal(empty.process.state,"would-remain-unselected");
  assert.equal(check({process,filament}).requiresNativeCompatibilityResolution,true);
  assert.equal(check({process,filament}).usableForPrinting,false);
}
console.log("PASS: strict preset lookup evidence separates visible, missing, hidden and unresolved; no runtime selection");


// Additional saved slots form a contiguous prefix. They are not selected,
// deduplicated, canonicalized or resized by this offline diagnostic.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine}],"machine",selection.machine);
  const context={preferredPrinter:false,savedProcess:selection.process,savedFilament:selection.filament};
  const visible={filament:{requestedName:selection.filament,canonicalName:"Canonical PLA",state:"visible"}};
  const check=(slots,obs=visible)=>inspectIndexedOrcaSavedFilamentSlots(machine,[index],context,obs,slots);
  const result=check({filament_01:"PETG.InI",filament_02:"PETG.ini",filament_03:"",filament_04:"ignored"});
  assert.deepEqual(result.namesBeforeCountAdjustment,["Canonical PLA","PETG","PETG"]);
  assert.equal(result.stopAt,"filament_03");
  assert.deepEqual(check({filament_02:"ignored"}).namesBeforeCountAdjustment,["Canonical PLA"]);
  assert.deepEqual(check({filament_01:".ini",filament_02:"A.ini.ini"}).namesBeforeCountAdjustment,["Canonical PLA","","A.ini"]);
  assert.deepEqual(check({filament_01:"A"},{}).namesBeforeCountAdjustment,[null,"A"]);
  assert.deepEqual(check({filament_01:"A"},{filament:{...visible.filament,state:"missing"}}).namesBeforeCountAdjustment,["","A"]);
  const max=Object.fromEntries(Array.from({length:999},(_,i)=>["filament_"+String(i+1).padStart(2,"0"),"A"]));
  assert.equal(check(max).namesBeforeCountAdjustment.length,1000);
  assert.equal(check(max).stopAt,null);
  for(const invalid of [null,[],{filament_00:"A"},{filament_1:"A"},{filament_1000:"A"},{filament_01:1},{filament_01:"bad\nname"}])
    assert.throws(()=>check(invalid),/secondary filament slot/);
  assert.equal(result.requiresNativeFilamentCountAdjustment,true);
  assert.equal(result.usableForPrinting,false);
}
console.log("PASS: saved secondary filament prefix, gap, suffix, primary uncertainty and native count boundary");


// The minimum is not a maximum: preserve saved extras, replicate the last
// slot for independent extruders, and avoid guessing unresolved names.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine}],"machine",selection.machine);
  const context={preferredPrinter:false,savedProcess:selection.process,savedFilament:selection.filament};
  const visible={filament:{requestedName:selection.filament,canonicalName:"Canonical PLA",state:"visible"}};
  const evidence={technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:3};
  const check=(slots={},obs=visible,count=evidence)=>inspectIndexedOrcaSavedFilamentCount(machine,[index],context,obs,slots,count);
  const padded=check({filament_01:"PETG.ini"});
  assert.equal(padded.minimumFilamentCount,3);
  assert.deepEqual(padded.namesAfterCountAdjustment,["Canonical PLA","PETG","PETG"]);
  assert.deepEqual(padded.saved.namesBeforeCountAdjustment,["Canonical PLA","PETG"]);
  assert.equal(padded.appendedSlots,1);
  const extra=check({filament_01:"A",filament_02:"B",filament_03:"C"});
  assert.deepEqual(extra.namesAfterCountAdjustment,["Canonical PLA","A","B","C"]);
  assert.equal(extra.appendedSlots,0);
  assert.deepEqual(check({},visible,{...evidence,singleExtruderMultiMaterial:true}).namesAfterCountAdjustment,["Canonical PLA"]);
  for(const nozzleVectorLength of [null,0,1])
    assert.equal(check({},visible,{...evidence,nozzleVectorLength}).minimumFilamentCount,1);
  const unknown=check({}, {});
  assert.deepEqual(unknown.namesAfterCountAdjustment,[null,null,null]);
  assert.equal(unknown.containsUnresolvedNames,true);
  assert.deepEqual(check({}, {filament:{...visible.filament,state:"missing"}}).namesAfterCountAdjustment,["","",""]);
  const sla=check({filament_01:"A"},visible,{technology:"SLA"});
  assert.equal(sla.minimumFilamentCount,null);
  assert.deepEqual(sla.namesAfterCountAdjustment,["Canonical PLA","A"]);
  for(const invalid of [null,{}, {technology:"FFF"}, {...evidence,nozzleVectorLength:-1},
    {...evidence,nozzleVectorLength:1.5},{...evidence,nozzleVectorLength:1001},
    {...evidence,nozzleVectorLength:"2"},{...evidence,singleExtruderMultiMaterial:"0"},
    {...evidence,extra:true},{technology:"SLA",nozzleVectorLength:1}])
    assert.throws(()=>check({},visible,invalid),/native filament count evidence/);
  assert.equal(check().requiresNativeCompatibilityResolution,true);
  assert.equal(check().usableForPrinting,false);
}
console.log("PASS: native minimum filament-count evidence preserves excess slots and pads only from the last name");


// Color vectors before compatibility: preserve explicit empty tokens,
// distinguish absent vs present-empty optional keys, and don't resize the
// separate multi-color vector. No display or device assignment is inferred.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine}], "machine",selection.machine);
  const context={preferredPrinter:false,savedProcess:selection.process,savedFilament:selection.filament};
  const observed={filament:{requestedName:selection.filament,canonicalName:selection.filament,state:"visible"}};
  const count={technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:3};
  const check=(settings={},slots={})=>inspectIndexedOrcaSavedFilamentColors(machine,[index],context,observed,slots,count,settings);
  const defaults=check();
  assert.deepEqual(defaults.filamentColour,["#26A69A","#26A69A","#26A69A"]);
  assert.deepEqual(defaults.filamentMultiColour,defaults.filamentColour);
  assert.notEqual(defaults.filamentMultiColour,defaults.filamentColour);
  assert.deepEqual(defaults.filamentColourType,["1","1","1"]);
  assert.deepEqual(defaults.filamentMap,[1,1,1]);
  assert.deepEqual(defaults.filamentNozzleMap,[0,0,0]);
  assert.deepEqual(defaults.filamentVolumeMap,[0,0,0]);
  const explicit=check({filament_colors:"#112233,,#445566,extra",filament_multi_colors:"a,b,c,d",filament_color_types:"2,"});
  assert.deepEqual(explicit.filamentColour,["#112233","","#445566"]);
  assert.deepEqual(explicit.filamentMultiColour,["a","b","c","d"]);
  assert.deepEqual(explicit.filamentColourType,["2","","1"]);
  const empty=check({filament_colors:"",filament_multi_colors:"",filament_color_types:""});
  assert.deepEqual(empty.filamentColour,defaults.filamentColour);
  assert.deepEqual(empty.filamentMultiColour,[""]);
  assert.deepEqual(empty.filamentColourType,["","1","1"]);
  const extra=check({filament_colors:"#123456"},{filament_01:"b",filament_02:"c",filament_03:"d"});
  assert.equal(extra.filamentColour.length,4);
  assert.equal(extra.filamentMap.length,4);
  assert.equal(extra.requiresNativeMaterialAssignment,true);
  assert.equal(extra.usableForPrinting,false);
  for(const invalid of [null,[],{unexpected:"x"},{filament_colors:1},{filament_colors:"a\n"},{filament_multi_colors:",".repeat(1000)},{filament_color_types:"x".repeat(65537)}])
    assert.throws(()=>check(invalid),/Invalid saved filament color|Too many saved filament color/);
}
console.log("PASS: initial saved filament color vectors and default maps; not native material assignment");


// Saved flush vectors are only a snapshot of explicit overrides; absent keys
// are not zeroed, and no matrix dimension or physical purge is inferred.
{
  const check=inspectIndexedOrcaSavedFlushSettings;
  const absent=check({});
  assert.equal(absent.matrix,null);
  assert.equal(absent.vector,null);
  assert.equal(absent.multiplier,null);
  const result=check({flush_volumes_matrix:"0|120.5|95|0",
    flush_volumes_vector:"1e2|+2.5|.5",flush_multiplier:"1|0.8"});
  assert.deepEqual(result.matrix,[0,120.5,95,0]);
  assert.deepEqual(result.vector,[100,2.5,.5]);
  assert.deepEqual(result.multiplier,[1,.8]);
  assert.deepEqual(check({flush_volumes_matrix:"2|3|4"}).matrix,[2,3,4]);
  assert.equal(check({flush_volumes_matrix:"2|3|4"}).vector,null);
  assert.deepEqual(check({flush_multiplier:"-1"}).multiplier,[-1]);
  assert.equal(result.requiresNativeFlushValidation,true);
  assert.equal(result.requiresNativeMaterialAssignment,true);
  assert.equal(result.usableForPrinting,false);
  for(const value of ["","1||2","1|","|1"," 1","1\n","NaN","Infinity","0x10","1e999","1,2","1e",1,null])
    assert.throws(()=>check({flush_multiplier:value}),/Invalid saved flush/);
  assert.throws(()=>check({flush_volumes_matrix:"1|".repeat(10000)+"1"}),/Too many saved flush/);
  assert.throws(()=>check({flush_volumes_matrix:"1".repeat(262145)}),/Invalid saved flush/);
  for(const value of [null,[],{unknown:"1"}])assert.throws(()=>check(value),/Invalid saved flush/);
}
console.log("PASS: saved purge settings preserve explicit numeric vectors, reject malformed tokens, and do not apply material settings");

 
// Native typed nozzle-volume vectors (not raw serialized strings).
{
  const check=inspectIndexedOrcaNozzleVolumeRestore;
  const defaults=[0,1,5,6];
  for(const state of ["no-base","missing-or-empty","decode-failed"])
    assert.deepEqual(check(defaults,{state}).values,defaults);
  const saved=[3,2];
  const padded=check(defaults,{state:"decoded",values:saved});
  assert.deepEqual(padded.values,[3,2,5,6]);
  assert.equal(padded.appendedSlots,2);
  assert.deepEqual(saved,[3,2]);
  assert.deepEqual(defaults,[0,1,5,6]);
  assert.deepEqual(check([0],{state:"decoded",values:[1,5]}).values,[1,5]);
  assert.deepEqual(check(defaults,{state:"decoded",values:[]}).values,defaults);
  assert.equal(check(defaults,{state:"unresolved"}).values,null);
  assert.equal(padded.requiresNativeVariantResolution,true);
  assert.equal(padded.usableForPrinting,false);
  for(const v of [[4],["1"],[NaN],[1.5],Array(1),Array(1001).fill(0)])
    assert.throws(()=>check(v,{state:"no-base"}),/native nozzle volume vector/);
  for(const v of [null,{}, {state:"decoded"}, {state:"decode-failed",values:[]}, {state:"unknown"}])
    assert.throws(()=>check(defaults,v),/saved nozzle volume evidence/);
  assert.throws(()=>check(defaults,{state:"decoded",values:[4]}),/native nozzle volume vector/);
}
console.log("PASS: typed nozzle volume restore defaults, saved prefix padding, reserved enum and unresolved evidence");


// This is a snapshot *after* native compatibility and wizard selection.
// Never infer the fallback from vendor names or missing evidence.
{
  const check=inspectIndexedOrcaPostCompatibilityFilaments;
  const names=["PLA","Default Filament","PETG","Missing","Hidden","Missing","Unknown",null,""];
  const observations=[{name:"PLA",state:"visible-compatible"},{name:"PETG",state:"incompatible"},
    {name:"Missing",state:"missing"},{name:"Hidden",state:"hidden"},{name:"",state:"missing"}];
  const result=check(names,observations,"Native first compatible");
  assert.deepEqual(result.namesAfterFallback,["PLA","Native first compatible","Native first compatible",
    "Native first compatible","Native first compatible","Native first compatible",null,null,"Native first compatible"]);
  assert.equal(result.replacementCount,6);
  assert.equal(result.slots[1].reason,"placeholder");
  assert.equal(result.slots[2].reason,"incompatible");
  assert.equal(result.slots[4].reason,"hidden");
  assert.equal(result.slots[6].state,"lookup-unresolved");
  assert.equal(result.containsUnresolvedNames,true);
  assert.equal(result.usableForPrinting,false);
  assert.equal(names[1],"Default Filament");
  assert.equal(observations[1].state,"incompatible");
  const missingFallback=check(["Default Filament","PLA"],[{name:"PLA",state:"visible-compatible"}]);
  assert.deepEqual(missingFallback.namesAfterFallback,[null,"PLA"]);
  assert.equal(missingFallback.slots[0].state,"fallback-unresolved");
  assert.equal(check(["Default Filament"],[{name:"Default Filament",state:"visible-compatible"}],"PLA").slots[0].reason,"placeholder");
  assert.deepEqual(check(["__proto__"],[{name:"__proto__",state:"visible-compatible"}]).namesAfterFallback,["__proto__"]);
  assert.deepEqual(check([],[]).namesAfterFallback,[]);
  for(const bad of [null,Array(1),[1],["bad\nname"],Array(1001).fill("PLA")])
    assert.throws(()=>check(bad,[]),/post-compatibility filament names/);
  for(const bad of [null,"",[{name:"other",state:"missing"}],[{name:"PLA",state:"unknown"}],
    [{name:"PLA",state:"missing"},{name:"PLA",state:"hidden"}],[{name:"PLA",state:"missing",extra:true}],Array(1)])
    assert.throws(()=>check(["PLA"],bad),/post-compatibility filament observation/);
  for(const bad of ["",1,"bad\nname"])
    assert.throws(()=>check(["PLA"],[],bad),/native fallback name/);
}
console.log("PASS: post-compatibility filament fallback evidence, shared replacement, placeholder and unresolved lookup");


// One read-only report across the native compatibility boundary. A changed
// count is allowed; pre-compatibility colors/maps must never become final.
{
  const machine=resolveFullOrcaProfileFamily([{type:"machine",name:selection.machine}],
    "machine",selection.machine);
  const input={context:{preferredPrinter:false,savedProcess:selection.process,savedFilament:selection.filament},
    strictObservations:{filament:{requestedName:selection.filament,canonicalName:selection.filament,state:"visible"}},
    secondarySlots:{filament_01:"PETG.ini"},
    countEvidence:{technology:"FFF",singleExtruderMultiMaterial:false,nozzleVectorLength:1},
    colorSettings:{filament_colors:"#123456"},flushSettings:{flush_multiplier:"0.8"},
    afterCompatibility:null,nozzleRestore:null};
  const check=extra=>inspectIndexedOrcaRestoreStages(machine,[index],{...input,...extra});
  const partial=check({});
  assert.deepEqual(partial.beforeCompatibility.filaments.count.namesAfterCountAdjustment,[selection.filament,"PETG"]);
  assert.deepEqual(partial.beforeCompatibility.filaments.filamentColour,["#123456","#26A69A"]);
  assert.deepEqual(partial.beforeCompatibility.flush.multiplier,[.8]);
  assert.equal(partial.afterCompatibility,null);
  assert.equal(partial.nozzleRestore,null);
  assert.equal(partial.hasCompatibilitySnapshot,false);
  const observed={names:["Different Native PLA"],observations:[{name:"Different Native PLA",state:"incompatible"}],
    firstCompatibleName:"Native fallback"};
  const fullInput={...input,afterCompatibility:observed,nozzleRestore:{defaults:[0,1],saved:{state:"decoded",values:[3]}}};
  const original=JSON.stringify(fullInput);
  const full=check(fullInput);
  assert.deepEqual(full.afterCompatibility.observedNames,["Different Native PLA"]);
  assert.deepEqual(full.afterCompatibility.fallback.namesAfterFallback,["Native fallback"]);
  assert.equal(full.afterCompatibility.countChanged,true);
  assert.equal(Object.hasOwn(full.afterCompatibility,"filamentColour"),false);
  assert.deepEqual(full.nozzleRestore.values,[3,1]);
  assert.equal(full.hasCompatibilitySnapshot,true);
  assert.equal(full.requiresNativeCompatibilityResolution,true);
  assert.equal(full.usableForPrinting,false);
  assert.equal(JSON.stringify(fullInput),original);
  full.afterCompatibility.observedNames[0]="changed report";
  assert.equal(observed.names[0],"Different Native PLA");
  assert.throws(()=>check({afterCompatibility:{...observed,observations:[{name:"PETG",state:"missing"}]}}),
    /post-compatibility filament observation/);
  assert.throws(()=>check({afterCompatibility:{names:[]}}),/compatibility stage snapshot/);
  assert.throws(()=>check({nozzleRestore:{defaults:[0]}}),/nozzle restore stage snapshot/);
  assert.throws(()=>check({extra:true}),/restore stage input/);
  const {afterCompatibility,...missing}=input;
  assert.throws(()=>inspectIndexedOrcaRestoreStages(machine,[index],missing),/restore stage input/);
}
console.log("PASS: composed restore stages preserve pre/post compatibility boundaries and do not infer final native state");
