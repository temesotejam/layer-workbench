import assert from "node:assert/strict";
import {extractVendorProfileRecords,resolveIndexedOrcaProfiles,validateProfilePath} from "./orca-vendor-index.mjs";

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
