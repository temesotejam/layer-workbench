// Multi-vendor Orca profile catalog. Keep vendor namespaces separate: common
// preset names may recur across vendors and must never be merged implicitly.
import {extractVendorProfileRecords} from "./orca-vendor-index.mjs";
import {inspectOrcaNozzleVector,resolveFullOrcaProfileFamily} from "./orca-full-profile.mjs";

const MAX_VENDORS=256;
export function extractOrcaVendorCatalog(entries) {
  if(!Array.isArray(entries)||entries.length===0||entries.length>MAX_VENDORS)
    throw new Error("Invalid Orca vendor catalog size");
  const seen=new Set(),vendors=[];
  for(const entry of entries) {
    if(!entry||typeof entry!=="object"||Array.isArray(entry)||
       typeof entry.name!=="string"||!entry.name.trim()||entry.name.length>160||
       !entry.index||!entry.files||typeof entry.files!=="object"||Array.isArray(entry.files))
      throw new Error("Invalid Orca vendor catalog entry");
    if(entry.index.name!==entry.name)
      throw new Error("Vendor catalog name/index mismatch: "+entry.name);
    if(seen.has(entry.name))throw new Error("Duplicate Orca vendor: "+entry.name);
    seen.add(entry.name);
    const extracted=extractVendorProfileRecords(entry.index,entry.files);
    vendors.push({
      name:entry.name,version:extracted.version,entryCount:extracted.entryCount,
      records:extracted.records,models:extracted.models,
      // Preserve explicit namespace and provenance for downstream selection.
      namespace:entry.name
    });
  }
  return {vendors, vendorNames:vendors.map(v=>v.name)};
}

function aliasOf(name) {
  return name.split("@",1)[0].trim();
}
// Resolve compatibility within a vendor, with one-way fallback to the
// explicitly supplied OrcaFilamentLibrary. Native PresetBundle.cpp loads
// that library as the base bundle; never search unrelated vendors.
// A child with an explicit [] disables an ancestor's compatibility; unknown or
// malformed metadata is never treated as an implicit "compatible" match.
function filamentFamily(source) {
    const family=new Map();
    for(const item of source.records||[]) {
      if(item.type!=="filament")continue;
      if(family.has(item.name))throw new Error("Duplicate vendor filament: "+item.name);
      family.set(item.name,item);
    }
    return family;
}
function compatibleWith(vendor, record, printerVariant, library, families, processName=null) {
  let family=families.get(vendor.name);
  let namespace=vendor.name;
  const fallback=library&&library.name!==namespace?families.get(library.name):null;
  let current=record;
  // Keep nearest compatibility metadata, but validate the complete local
  // ancestry before admitting any preset, even if the leaf declares a list.
  let compatible, hasExplicitPrinters, condition, alias;
  let filamentId=null, filamentIdSource=null;
  let printList, printCondition, printListSource=null, printConditionSource=null;
  const visited=new Set();
  for(let depth=0;depth<=20;depth++) {
    const identity=JSON.stringify([namespace,current.name]);
    if(visited.has(identity))throw new Error("Filament compatibility inheritance cycle: "+current.name);
    visited.add(identity);
    // Native resolves config before reading its logical alias. Includes are
    // not implemented here, so do not guess an alias through an include.
    if(Object.hasOwn(current,"includes") && (!Array.isArray(current.includes)||current.includes.length))
      throw new Error("Unsupported filament includes: "+current.name);
    // Native resolves filament identity separately from the logical alias.
    // Preserve the nearest nonempty ID in the resolved ancestry as evidence;
    // no guessed ID or cross-branch ID-map fallback is implemented here.
    if(filamentId===null&&Object.hasOwn(current,"filament_id")) {
      const value=current.filament_id;
      if(typeof value!=="string"||value.length>160||(value!==""&&!value.trim()))
        throw new Error("Invalid inherited filament_id: "+current.name);
      if(value!=="") {
        filamentId=value;
        filamentIdSource={vendor:namespace,name:current.name};
      }
    }
    if(alias===undefined&&Object.hasOwn(current,"alias")) {
      const value=current.alias;
      if(typeof value!=="string"||value.length>160||(value!==""&&!value.trim()))
        throw new Error("Invalid inherited filament alias: "+current.name);
      alias=value;
    }
    if(compatible===undefined&&Object.hasOwn(current,"compatible_printers")) {
      const values=current.compatible_printers;
      if(!Array.isArray(values)||values.length>1024||
          values.some(v=>typeof v!=="string"||!v.trim()||v.length>160)||
          new Set(values).size!==values.length)
        throw new Error("Invalid inherited compatible_printers: "+current.name);
      compatible=values.includes(printerVariant);
      hasExplicitPrinters=values.length>0;
    }
    if(condition===undefined&&Object.hasOwn(current,"compatible_printers_condition")) {
      const value=current.compatible_printers_condition;
      if(typeof value!=="string"||value.length>16384)
        throw new Error("Invalid inherited compatible_printers_condition: "+current.name);
      condition=value;
    }
    // Preset.cpp is_compatible_with_print: a nonempty list takes precedence
    // over a condition. Track only the selected filament's source evidence.
    if(processName!==null) {
      if(printList===undefined&&Object.hasOwn(current,"compatible_prints")) {
        const value=current.compatible_prints;
        if(!Array.isArray(value)||value.length>1024||
            value.some(v=>typeof v!=="string"||!v.trim()||v.length>160)||
            new Set(value).size!==value.length)
          throw new Error("Invalid inherited compatible_prints: "+current.name);
        printList=value;
        printListSource={vendor:namespace,name:current.name};
      }
      if(printCondition===undefined&&Object.hasOwn(current,"compatible_prints_condition")) {
        const value=current.compatible_prints_condition;
        if(typeof value!=="string"||value.length>16384)
          throw new Error("Invalid inherited compatible_prints_condition: "+current.name);
        printCondition=value;
        printConditionSource={vendor:namespace,name:current.name};
      }
    }
    const ancestor=current.inherits;
    if(ancestor===undefined||ancestor===null||ancestor==="")return {
      alias:alias||aliasOf(record.name),
      filamentId,filamentIdSource,
      ...(processName!==null?{printCompatibility:{
        status:printList?.length?(printList.includes(processName)?"explicit-match":"explicit-mismatch"):
          printCondition?.length?"condition-unresolved":"no-declared-restriction",
        listSource:printListSource,conditionSource:printConditionSource
      }}:{}),
      compatible:compatible??false,
      // Native evaluates a condition only in the absence of a nonempty
      // list. We cannot evaluate it without the full native config.
      globalFallback:hasExplicitPrinters?compatible:!(condition??"").length
    };
    if(typeof ancestor!=="string"||!ancestor.trim()||ancestor.length>160)
      throw new Error("Invalid vendor filament ancestor: "+current.name);
    let parent=family.get(ancestor);
    if(!parent&&fallback&&namespace!==library.name) {
      family=fallback;
      namespace=library.name;
      parent=family.get(ancestor);
    }
    if(!parent)throw new Error("Missing vendor filament ancestor: "+current.inherits);
    current=parent;
  }
  throw new Error("Filament compatibility inheritance too deep");
}
// Orca's global filament library is a separate bundle. A vendor-specific
// preset may replace a global preset with the same alias for compatible
// printer variants; otherwise the global preset remains the fallback.
// Strict identity checking is opt-in for real-system-profile diagnostics;
// older synthetic catalogs may lack IDs. This is not native installation.
export function selectOrcaFilamentPreset(catalog,filamentAlias,printerVariant,{requireFilamentId=false}={}) {
  if(typeof requireFilamentId!=="boolean")throw new Error("Invalid filament ID requirement");
  const finish=(match,selectionReason)=>{
    // Reject rather than silently fall back to a different material. Native
    // commit_vendor_preset rejects missing IDs for non-Template system filaments.
    if(requireFilamentId&&match.filamentId===null)
      throw new Error("Missing required system filament_id: "+match.name);
    return {...match,selectionReason};
  };
  if(!catalog||!Array.isArray(catalog.vendors)||typeof filamentAlias!=="string"||
     !filamentAlias.trim()||typeof printerVariant!=="string"||!printerVariant.trim())
    throw new Error("Invalid filament selection context");
  const matches=[];
  const libraries=catalog.vendors.filter(v=>v.name==="OrcaFilamentLibrary");
  if(libraries.length>1)throw new Error("Duplicate OrcaFilamentLibrary");
  const library=libraries[0];
  const families=new Map(catalog.vendors.map(v=>[v.name,filamentFamily(v)]));
  for(const vendor of catalog.vendors) {
    for(const record of vendor.records||[]) {
      if(record.type!=="filament")continue;
      // Pinned v2.5.0 PresetBundle.cpp keeps instantiation=false as
      // config-only ancestry, not a selectable system preset. Retain
      // missing metadata for legacy local diagnostic fixtures only.
      if(Object.hasOwn(record,"instantiation")) {
        if(record.instantiation==="false")continue;
        if(record.instantiation!=="true")
          throw new Error("Invalid filament instantiation: "+record.name);
      }
      const global=vendor.name==="OrcaFilamentLibrary"&&record.name.endsWith("@System");
      const {compatible,globalFallback,alias,filamentId,filamentIdSource}=compatibleWith(vendor,record,printerVariant,library,families);
      if(alias!==filamentAlias.trim())continue;
      if(global?globalFallback:compatible)
        matches.push({vendor:vendor.name,name:record.name,record,global,compatible,filamentId,filamentIdSource});
    }
  }
  const specific=matches.filter(x=>!x.global&&x.compatible);
  if(specific.length>1)throw new Error("Ambiguous printer-specific filament preset: "+filamentAlias);
  if(specific.length===1)return finish(specific[0],"printer-specific alias override");
  const global=matches.filter(x=>x.global);
  if(global.length!==1)throw new Error(global.length?"Ambiguous global filament preset":"No compatible filament preset: "+filamentAlias);
  return finish(global[0],"global @System fallback");
}


// Source-only model/variant consistency audit, not native preset installation.
// Pinned v2.5.0 PresetBundle.cpp uses the indexed model name as model.id,
// not the separate hardware model_id. Its validation mode compares SETS of
// numeric nozzle diameters, not physical nozzle count or vector ordering.
// This restricted audit accepts plain semicolon-separated model declarations;
// native C-style escaping and other encodings are deliberately unsupported.
export function inspectOrcaMachineModelVariant(machine,model) {
  if(!machine||machine.type!=="machine"||!machine.settings||!machine.sourceByKey||
     !model||model.type!=="machine_model"||typeof model.name!=="string"||!model.name.trim())
    throw new Error("Expected resolved machine and indexed machine model");
  const {printer_model:printerModel,printer_variant:variant}=machine.settings;
  if(typeof printerModel!=="string"||printerModel!==model.name)
    throw new Error("Machine printer_model does not match indexed model name");
  if(typeof variant!=="string"||!variant||variant.length>160)
    throw new Error("Missing or invalid machine printer_variant");
  const declaration=model.nozzle_diameter;
  if(typeof declaration!=="string"||!declaration||declaration.length>4096)
    throw new Error("Invalid indexed model variant declaration");
  const tokenPattern=/^(\d+(?:\.\d+)?)(?:[A-Za-z][A-Za-z0-9_-]*)?$/;
  function variantDiameters(value) {
    const parts=value.split("+");
    if(parts.length>16)throw new Error("Unsupported model variant token");
    return parts.map(part=>{
      const match=tokenPattern.exec(part);
      const n=match?Number(match[1]):NaN;
      if(!Number.isFinite(n)||n<0.1||n>2)throw new Error("Unsupported model variant token");
      return n;
    });
  }
  const declared=declaration.split(";");
  if(declared.length>128||new Set(declared).size!==declared.length)
    throw new Error("Invalid indexed model variant declaration");
  for(const item of declared)variantDiameters(item);
  if(!declared.includes(variant))throw new Error("Machine printer_variant not declared by indexed model");
  const {nozzleDiametersMm,toolCount}=inspectOrcaNozzleVector(machine);
  const actual=new Set(nozzleDiametersMm), expected=new Set(variantDiameters(variant));
  if(actual.size!==expected.size||[...actual].some(n=>!expected.has(n)))
    throw new Error("Machine printer_variant diameter set mismatch");
  return {modelName:model.name,variant,physicalNozzleCount:toolCount,
    nozzleDiametersMm,variantSource:machine.sourceByKey.printer_variant??null,
    modelSource:machine.sourceByKey.printer_model??null,usableForPrinting:false};
}


// Resolve only the explicitly selected vendor's indexed machine and its local
// parents. Pinned v2.5.0 PresetBundle.cpp filters unregistered model/variant
// combinations and treats non-instantiated profiles as config-only (outside
// Template). This is a stricter, source-only diagnostic, not installation.
export function inspectIndexedOrcaMachineSelection(catalog,vendorName,machineName) {
  return resolveIndexedOrcaMachineSelection(catalog,vendorName,machineName).evidence;
}
function resolveIndexedOrcaMachineSelection(catalog,vendorName,machineName) {
  if(!catalog||!Array.isArray(catalog.vendors)||typeof vendorName!=="string"||
      !vendorName.trim()||typeof machineName!=="string"||!machineName.trim())
    throw new Error("Invalid indexed machine selection context");
  const vendors=catalog.vendors.filter(v=>v.name===vendorName);
  if(vendors.length!==1)throw new Error("Unknown or ambiguous machine vendor");
  const vendor=vendors[0];
  const family=new Map();
  for(const item of vendor.records||[]) {
    if(item.type!=="machine")continue;
    if(family.has(item.name))throw new Error("Duplicate indexed machine: "+item.name);
    family.set(item.name,item);
  }
  const leaf=family.get(machineName);
  if(!leaf)throw new Error("Machine not indexed in selected vendor");
  if(leaf.instantiation!=="true")throw new Error("Expected instantiated machine preset");
  const chain=[],seen=new Set();
  let current=leaf;
  for(;;) {
    if(chain.length>20)throw new Error("Indexed machine inheritance too deep");
    if(seen.has(current.name))throw new Error("Indexed machine inheritance cycle");
    seen.add(current.name);
    if(Object.hasOwn(current,"includes")&&(!Array.isArray(current.includes)||current.includes.length))
      throw new Error("Unsupported indexed machine includes: "+current.name);
    chain.push(current);
    if(current.inherits==null||current.inherits==="")break;
    if(typeof current.inherits!=="string"||!current.inherits.trim())
      throw new Error("Invalid indexed machine ancestor");
    current=family.get(current.inherits);
    if(!current)throw new Error("Missing indexed machine ancestor in selected vendor");
  }
  const resolved=resolveFullOrcaProfileFamily(chain,"machine",machineName);
  const models=(vendor.models||[]).filter(m=>m.name===resolved.settings.printer_model);
  if(models.length!==1)throw new Error("Machine model not uniquely indexed in selected vendor");
  return {resolved,evidence:{vendor:vendorName,machineName,chain:resolved.chain,
    ...inspectOrcaMachineModelVariant(resolved,models[0])}};
}

// Restricted source-expression witness. Pinned PlaceholderParser.cpp uses
// Boost regex_match by default (dot includes newlines), numeric equality
// within 1e-8. Config.cpp joins a singleton string array without quoting for
// coString (printer_notes). No arbitrary regex or execution of profile text.
// Only literal substring + first nozzle conjunction and first nozzle equality.
function inspectRestrictedProcessCondition(condition,resolved,machine) {
  const plain=/^\s*nozzle_diameter\s*\[\s*0\s*\]\s*==\s*(\d{1,2}\.\d{1,10})\s*$/.exec(condition);
  const combined=/^\s*printer_notes\s*=~\s*\/\.\*([A-Za-z0-9_-]{1,64})\.\*\/\s+and\s+nozzle_diameter\s*\[\s*0\s*\]\s*==\s*(\d{1,2}\.\d{1,10})\s*$/.exec(condition);
  if(!plain&&!combined)return {status:"unresolved",reason:"unsupported-syntax"};
  const expected=Number((plain||combined)[plain?1:2]);
  const actual=machine.nozzleDiametersMm[0];
  const nozzleMatch=Math.abs(actual-expected)<1e-8;
  const evidence={nozzleMatch,nozzleSource:resolved.sourceByKey.nozzle_diameter??null};
  if(plain)return {...evidence,status:nozzleMatch?"match":"mismatch"};
  const raw=resolved.settings.printer_notes;
  const notes=Array.isArray(raw)&&raw.length===1?raw[0]:raw;
  // Do not synthesize native defaults or guess escape semantics.
  if(typeof notes!=="string"||notes.length>16384||!/^[\x20-\x5b\x5d-\x7e\n\t]*$/.test(notes))
    return {...evidence,status:"unresolved",reason:"missing-or-unsupported-notes"};
  const notesMatch=notes.includes(combined[1]);
  return {...evidence,notesMatch,notesSource:resolved.sourceByKey.printer_notes??null,
    status:notesMatch&&nozzleMatch?"match":"mismatch"};
}

// Read-only system-machine/process inspection. Pinned native Preset.cpp
// explicitly permits cross-vendor compatibility and checks a nonempty
// compatible_printers list before evaluating a condition. Require an explicit
// process namespace; its inheritance never searches other vendors.
// Do not evaluate unknown native expressions or infer user-printer inheritance.
export function inspectIndexedOrcaProcessSelection(catalog,vendorName,machineName,processName,{processVendor=vendorName,evaluateRestrictedCondition=false}={}) {
  if(typeof evaluateRestrictedCondition!=="boolean")throw new Error("Invalid restricted condition option");
  if(typeof processName!=="string"||!processName.trim()||processName.length>160)
    throw new Error("Invalid indexed process selection name");
  if(typeof processVendor!=="string"||!processVendor.trim()||processVendor.length>160)
    throw new Error("Invalid indexed process vendor");
  const {resolved:machineResolved,evidence:machine}=resolveIndexedOrcaMachineSelection(catalog,vendorName,machineName);
  const vendors=catalog.vendors.filter(v=>v.name===processVendor);
  if(vendors.length!==1)throw new Error("Unknown or ambiguous process vendor");
  const vendor=vendors[0];
  const family=new Map();
  for(const item of vendor.records||[]) {
    if(item.type!=="process")continue;
    if(family.has(item.name))throw new Error("Duplicate indexed process: "+item.name);
    family.set(item.name,item);
  }
  let current=family.get(processName);
  if(!current)throw new Error("Process not indexed in selected vendor");
  if(current.instantiation!=="true")throw new Error("Expected instantiated process preset");
  const chain=[],seen=new Set();
  for(;;) {
    if(chain.length>20)throw new Error("Indexed process inheritance too deep");
    if(seen.has(current.name))throw new Error("Indexed process inheritance cycle");
    seen.add(current.name);
    if(Object.hasOwn(current,"includes")&&(!Array.isArray(current.includes)||current.includes.length))
      throw new Error("Unsupported indexed process includes: "+current.name);
    chain.push(current);
    if(current.inherits==null||current.inherits==="")break;
    if(typeof current.inherits!=="string"||!current.inherits.trim())
      throw new Error("Invalid indexed process ancestor");
    current=family.get(current.inherits);
    if(!current)throw new Error("Missing indexed process ancestor in selected vendor");
  }
  const resolved=resolveFullOrcaProfileFamily(chain,"process",processName);
  const {settings,sourceByKey}=resolved;
  const list=Object.hasOwn(settings,"compatible_printers")?settings.compatible_printers:[];
  const condition=Object.hasOwn(settings,"compatible_printers_condition")?settings.compatible_printers_condition:"";
  if(!Array.isArray(list)||list.length>1024||
    list.some(v=>typeof v!=="string"||!v.trim()||v.length>160)||new Set(list).size!==list.length)
    throw new Error("Invalid indexed process compatible_printers");
  if(typeof condition!=="string"||condition.length>16384)
    throw new Error("Invalid indexed process compatible_printers_condition");
  const compatibility=list.length?(list.includes(machineName)?"explicit-match":"explicit-mismatch"):
    condition.length?"condition-unresolved":"no-declared-restriction";
  const conditionEvidence=evaluateRestrictedCondition&&compatibility==="condition-unresolved"?
    inspectRestrictedProcessCondition(condition,machineResolved,machine):null;
  return {vendor:vendorName,processVendor,machineName,processName,machine,chain:resolved.chain,compatibility,
    // Source-only evidence, not a native compatibility verdict.
    ...(evaluateRestrictedCondition?{conditionEvidence}:{}),
    listSource:sourceByKey.compatible_printers??null,
    conditionSource:sourceByKey.compatible_printers_condition??null,
    usableForPrinting:false};
}

// Source-only three-preset inspection. A selected alias is not native
// installation: excluded printers, native defaults, expression evaluation,
// material/tool mapping and full PrintConfig validation remain outside this gate.
// Pinned v2.5.0 Preset.cpp checks filament-to-print compatibility separately
// from printer compatibility. Never fall back to another material on conflict.
export function inspectIndexedOrcaPresetSelection(catalog,vendorName,machineName,processName,filamentAlias,
    {processVendor=vendorName,evaluateRestrictedCondition=false}={}) {
  if(!catalog||!Array.isArray(catalog.vendors)||
      new Set(catalog.vendors.map(v=>v.name)).size!==catalog.vendors.length)
    throw new Error("Invalid or duplicate preset selection vendor namespace");
  const process=inspectIndexedOrcaProcessSelection(catalog,vendorName,machineName,processName,
    {processVendor,evaluateRestrictedCondition});
  const selected=selectOrcaFilamentPreset(catalog,filamentAlias,machineName,{requireFilamentId:true});
  const vendor=catalog.vendors.find(v=>v.name===selected.vendor);
  const library=catalog.vendors.find(v=>v.name==="OrcaFilamentLibrary");
  const families=new Map(catalog.vendors.map(v=>[v.name,filamentFamily(v)]));
  const {printCompatibility}=compatibleWith(vendor,selected.record,machineName,library,families,processName);
  const statuses=[process.compatibility,printCompatibility.status];
  const sourceStatus=statuses.includes("explicit-mismatch")?"explicit-mismatch":
    statuses.includes("condition-unresolved")?"condition-unresolved":"no-explicit-conflict";
  return {machine:process.machine,process,filament:{
    vendor:selected.vendor,name:selected.name,filamentId:selected.filamentId,
    filamentIdSource:selected.filamentIdSource,selectionReason:selected.selectionReason,
    printCompatibility
  },sourceStatus,usableForPrinting:false};
}
