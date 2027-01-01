// Offline OrcaSlicer vendor-index adapter for locally supplied profile files.
// Input is a versioned vendor index JSON plus a map of sub_path -> JSON record;
// never fetch sub_paths over the network. Filament-library index is optional.
// This stages Orca resources/profiles structure for validation, not production.
import {resolveOrcaProfileCollection,selectIndexedOrcaProfileChains,resolveOrcaProfileFamily} from "./orca-profile-collection.mjs";
import {resolveFullOrcaProfileFamily,inspectOrcaPrinterCompatibilityEvidence,inspectOrcaProcessCompatibilityEvidence} from "./orca-full-profile.mjs";

const SECTIONS={
  machine_list:"machine",
  filament_list:"filament",
  process_list:"process",
  machine_model_list:"machine_model",
};
const MAX_INDEX_ENTRIES=3000;
const MAX_PROFILE_BYTES=1024*1024;
const MAX_FILE_RECORDS=3000;
function isRecord(o) {
  return o!==null&&typeof o==="object"&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
}
export function validateProfilePath(path) {
  if(typeof path!=="string" || path.length<6 || path.length>240 ||
     path.startsWith("/") || path.includes("\\") || path.includes("?") ||
     path.split("/").some(part=>!part || part==="." || part===".." || part.startsWith(".")) ||
     !path.endsWith(".json") || !/^[a-zA-Z0-9 @+._()\-\/]+\.json$/.test(path))
    throw new Error("Unsafe Orca profile sub_path: "+String(path));
  const folder=path.split("/")[0];
  if(!["machine","filament","process"].includes(folder))
    throw new Error("Unsupported Orca profile folder: "+folder);
  return path;
}
// Validate and enumerate index metadata without loading profile payloads.
// Returned entries contain only source identity; they are not resolved presets.
export function listVendorProfileEntries(index) {
  if(!isRecord(index)||typeof index.name!=="string"||!index.name||
     typeof index.version!=="string" || index.version.length!==11 ||
     !/^\d{2}\.\d{2}\.\d{2}\.\d{2}$/.test(index.version))
    throw new Error("Invalid Orca vendor index metadata");
  const entries=[],seenPaths=new Set(),seenEntries=new Set();
  for(const [section,type] of Object.entries(SECTIONS)) {
    const list=index[section]??[];
    if(!Array.isArray(list))throw new Error("Invalid vendor index list: "+section);
    for(const item of list) {
      if(entries.length>=MAX_INDEX_ENTRIES)throw new Error("Index contains too many profiles");
      if(!isRecord(item)||typeof item.name!=="string"||!item.name)
        throw new Error("Malformed vendor index entry: "+section);
      const path=validateProfilePath(item.sub_path);
      if(path.split("/")[0]!==({machine_model:"machine"}[type]||type))
        throw new Error("Profile folder/type mismatch: "+path);
      const key=type+":"+item.name;
      if(seenEntries.has(key)||seenPaths.has(path))
        throw new Error("Duplicate indexed profile: "+key);
      seenEntries.add(key);seenPaths.add(path);
      entries.push({type,name:item.name,path});
    }
  }
  return {vendor:index.name,version:index.version,entries};
}
export function extractVendorProfileRecords(index,files,options={}) {
  if(!isRecord(files)||Object.keys(files).length>MAX_FILE_RECORDS)
    throw new Error("Invalid supplied profile files");
  const listed=listVendorProfileEntries(index);
  const records=[],modelRecords=[],seenPaths=new Set();
  for(const {type,name,path} of listed.entries) {
    seenPaths.add(path);
    const rec=readIndexedRecord(files,{type,name,path});
    if(type==="machine_model")modelRecords.push(rec);
    else records.push(rec);
  }
  if(options.strictUnlisted!==false) {
    const extras=Object.keys(files).filter(path=>!seenPaths.has(path));
    if(extras.length)throw new Error("Unindexed profile files: "+extras.join(", "));
  }
  return {vendor:listed.vendor,version:listed.version,records,models:modelRecords,entryCount:listed.entries.length};
}
export function resolveIndexedOrcaProfiles(index,files,selection,options={}) {
  const extracted=extractVendorProfileRecords(index,files,options);
  // The index can contain hundreds of presets. Only selected same-family
  // inheritance chains enter the bounded diagnostic configuration resolver.
  const selected=selectIndexedOrcaProfileChains(extracted.records,selection);
  const result=resolveOrcaProfileCollection(selected,selection,options);
  return {...result,source:{vendor:extracted.vendor,version:extracted.version,entries:extracted.entryCount}};
}

// A separate, explicitly sparse offline family reader. The caller supplies
// only the selected preset and its parents; never fetch paths or weaken the
// full-bundle extractor. Cross-vendor inheritance and machine compatibility
// are intentionally outside this family-only diagnostic.
function readIndexedRecord(files,{type,name,path}) {
  const rec=Object.hasOwn(files,path)?files[path]:undefined;
  if(!isRecord(rec))throw new Error("Missing indexed profile file: "+path);
  const serialized=JSON.stringify(rec);
  // The cap is serialized UTF-8 bytes, not JavaScript UTF-16 code units.
  if(serialized.length>MAX_PROFILE_BYTES || new TextEncoder().encode(serialized).byteLength>MAX_PROFILE_BYTES)throw new Error("Profile record too large: "+path);
  if(rec.name!==name||rec.type!==type)
    throw new Error("Profile name/type mismatch: "+path);
  return rec;
}
function readSparseIndexedFamily(index,files,type) {
  if(!["machine","filament","process"].includes(type))
    throw new Error("Unknown Orca profile type");
  if(!isRecord(files)||Object.keys(files).length===0||Object.keys(files).length>96)
    throw new Error("Invalid sparse profile files");
  const listed=listVendorProfileEntries(index);
  const byPath=new Map(listed.entries.filter(entry=>entry.type===type).map(entry=>[entry.path,entry]));
  const records=[];
  for(const path of Object.keys(files)){
    const entry=byPath.get(path);
    if(!entry)throw new Error("Unindexed or wrong-family sparse profile: "+path);
    records.push(readIndexedRecord(files,entry));
  }
  return {records,source:{vendor:listed.vendor,version:listed.version,
    entries:listed.entries.length,loadedRecords:records.length}};
}
function requireExactSparseChain(resolved,records) {
  if(resolved.chain.length!==records.length)
    throw new Error("Unused sparse profile file");
}
export function resolveSparseIndexedOrcaFamily(index,files,type,selected,options={}) {
  const {records,source}=readSparseIndexedFamily(index,files,type);
  const resolved=resolveOrcaProfileFamily(records,type,selected,options);
  requireExactSparseChain(resolved,records);
  return {...resolved,source};
}

// Each selected family has an explicit offline index and payload map.
// Names are never searched across vendors; inheritance stays within its
// supplied family. Reuse the collection resolver for compatibility checks.
export function resolveSparseIndexedOrcaProfiles(sources,selection,options={}) {
  const types=["machine","filament","process"];
  if(!isRecord(sources)||Object.keys(sources).length!==types.length||
     !types.every(type=>Object.hasOwn(sources,type)&&isRecord(sources[type])))
    throw new Error("Expected three explicit sparse profile sources");
  const families=Object.fromEntries(types.map(type=>{
    const {index,files}=sources[type];
    return [type,readSparseIndexedFamily(index,files,type)];
  }));
  const records=types.flatMap(type=>families[type].records);
  const resolved=resolveOrcaProfileCollection(records,selection,options);
  for(const type of types)requireExactSparseChain(resolved[type],families[type].records);
  return {...resolved,sources:Object.fromEntries(types.map(type=>[type,families[type].source]))};
}


// Read-only offline acquisition plan for one filament chain. Native
// PresetBundle loads the selected vendor against OrcaFilamentLibrary;
// its install config maps take precedence over the base bundle. Here
// that is a candidate path rule only, not native config installation.
// A listed but not supplied local parent must never trigger fallback.
export function planSparseIndexedFilamentChain(primary,library,selected) {
  function validName(value){
    if(typeof value!=="string"||!value||value.length>160||
       ["__proto__","constructor","prototype"].includes(value))
      throw new Error("Invalid profile name");
    return value;
  }
  function source(input){
    if(!isRecord(input)||!isRecord(input.files))throw new Error("Invalid filament plan source");
    const listed=listVendorProfileEntries(input.index);
    const entries=listed.entries.filter(e=>e.type==="filament");
    const byName=new Map(entries.map(e=>[e.name,e]));
    const byPath=new Map(entries.map(e=>[e.path,e]));
    const paths=Object.keys(input.files);
    if(paths.length>96)throw new Error("Too many supplied filament records");
    const loaded=new Map();
    for(const path of paths){
      const entry=byPath.get(path);
      if(!entry)throw new Error("Unindexed or wrong-family filament plan file");
      loaded.set(path,readIndexedRecord(input.files,entry));
    }
    return {vendor:listed.vendor,version:listed.version,byName,loaded};
  }
  const first=source(primary);
  const base=library==null?null:source(library);
  if(base&&(base.vendor!=="OrcaFilamentLibrary"||first.vendor===base.vendor))
    throw new Error("Expected distinct OrcaFilamentLibrary fallback");
  if(first.loaded.size+(base?.loaded.size??0)>96)
    throw new Error("Too many supplied filament records");
  let current=first,entry=current.byName.get(validName(selected));
  if(!entry)throw new Error("Selected filament not indexed in primary source");
  const visited=new Set(),chain=[];
  for(let depth=0;;depth++){
    if(depth>20)throw new Error("Profile inheritance too deep");
    const key=JSON.stringify([current.vendor,entry.path]);
    if(visited.has(key))throw new Error("Profile inheritance cycle");
    visited.add(key);
    const item={vendor:current.vendor,version:current.version,name:entry.name,path:entry.path};
    const record=current.loaded.get(entry.path);
    if(!record)return {status:"missing-file",chain,required:item};
    chain.push(item);
    if(record.inherits==null||record.inherits===""){
      if(chain.length!==first.loaded.size+(base?.loaded.size??0))
        throw new Error("Unused sparse filament plan file");
      return {status:"complete",chain:chain.reverse(),required:null};
    }
    const parent=validName(record.inherits);
    entry=current.byName.get(parent);
    if(!entry&&current===first&&base){
      current=base;
      entry=current.byName.get(parent);
    }
    if(!entry)throw new Error("Missing indexed filament parent: "+parent);
  }
}

// Inspection-only full-token resolution of a completed source-qualified plan.
// Reuse the bounded full resolver; do not flatten distinct same-name records
// into its name-keyed registry. No native installation or print approval.
export function resolveFullSparseIndexedFilament(primary,library,selected) {
  const plan=planSparseIndexedFilamentChain(primary,library,selected);
  if(plan.status!=="complete")throw new Error("Incomplete indexed filament chain: "+plan.required.vendor+"/"+plan.required.path);
  const identities=new Map();
  const records=plan.chain.map(item=>{
    if(identities.has(item.name))throw new Error("Ambiguous name across indexed filament sources: "+item.name);
    identities.set(item.name,item);
    const source=item.vendor===primary.index.name?primary:library;
    return readIndexedRecord(source.files,{...item,type:"filament"});
  });
  const resolved=resolveFullOrcaProfileFamily(records,"filament",selected);
  if(resolved.chain.length!==plan.chain.length||resolved.chain.some((name,i)=>name!==plan.chain[i].name))
    throw new Error("Resolved filament chain differs from acquisition plan");
  const sourceIdentityByKey=Object.fromEntries(Object.entries(resolved.sourceByKey)
    .map(([key,name])=>[key,{...identities.get(name)}]));
  return {...resolved,sourceChain:plan.chain,sourceIdentityByKey};
}

// Read-only full-token inspection for a single explicitly supplied vendor.
// Unlike the restricted slice resolver this preserves unsupported settings
// and inert G-code strings, with exact index identity for every inherited key.
// No cross-vendor fallback, native compatibility evaluation or application.
export function resolveFullSparseIndexedOrcaFamily(index,files,type,selected) {
  const {records,source}=readSparseIndexedFamily(index,files,type);
  const resolved=resolveFullOrcaProfileFamily(records,type,selected);
  requireExactSparseChain(resolved,records);
  const identities=new Map(listVendorProfileEntries(index).entries
    .filter(entry=>entry.type===type && Object.hasOwn(files,entry.path))
    .map(entry=>[entry.name,{vendor:source.vendor,version:source.version,name:entry.name,path:entry.path}]));
  const sourceChain=resolved.chain.map(name=>({...identities.get(name)}));
  const sourceIdentityByKey=Object.fromEntries(Object.entries(resolved.sourceByKey)
    .map(([key,name])=>[key,{...identities.get(name)}]));
  return {...resolved,source,sourceChain,sourceIdentityByKey};
}


// Explicit default declarations are preset references, not slice options.
// Source: v2.5.0 PresetBundle.cpp (40ecc66f..., 4066-4075): preferred
// process is a string, preferred filaments a vector; actual selection also
// depends on visibility and previous selection. This offline inspection
// only finds exact names in supplied indices (which may be partial).
export function inspectIndexedOrcaMachineDefaults(machine,indices) {
  if(!machine||machine.type!=="machine"||typeof machine.name!=="string"||
     !machine.settings||!machine.sourceByKey)
    throw new Error("Expected resolved full Orca machine profile");
  if(!Array.isArray(indices)||!indices.length||indices.length>32)
    throw new Error("Expected explicit vendor indices");
  const listed=indices.map(listVendorProfileEntries);
  if(new Set(listed.map(v=>v.vendor)).size!==listed.length)
    throw new Error("Duplicate default reference vendor");
  function reference(name,type) {
    if(typeof name!=="string"||name.length>160||/[\x00-\x1f\x7f]/.test(name)||
       (name!==""&&!name.trim()))
      throw new Error("Invalid machine default preset name");
    const matches=name===""?[]:listed.flatMap(v=>v.entries
      .filter(e=>e.type===type&&e.name===name)
      .map(e=>({vendor:v.vendor,version:v.version,path:e.path})));
    return {name,status:name===""?"empty":matches.length===0?"not-in-supplied-indices":
      matches.length===1?"indexed":"ambiguous",matches};
  }
  const settings=machine.settings, source=machine.sourceByKey;
  const process=Object.hasOwn(settings,"default_print_profile")?
    reference(settings.default_print_profile,"process"):null;
  let filaments=null;
  if(Object.hasOwn(settings,"default_filament_profile")) {
    const raw=settings.default_filament_profile;
    if(!Array.isArray(raw)||raw.length>64)throw new Error("Invalid default filament preset vector");
    filaments=Array.from(raw,name=>reference(name,"filament"));
  }
  return {machine:machine.name,process,filaments,
    processSource:source.default_print_profile??null,
    filamentSource:source.default_filament_profile??null,
    requiresNativeSelectionResolution:true,usableForPrinting:false};
}


// Source-pinned initial default evidence, not native selection. PresetBundle.cpp
// (40ecc66f..., 4066-4075) consults only the first preferred filament for
// initial selection, and only if it is visible and the saved name is a
// placeholder. Keep the complete declared vector in defaults; never fall
// through to a later slot, substitute an alias, or choose an ambiguous vendor.
export function inspectIndexedOrcaInitialDefaultEvidence(machine,indices,sources={}) {
  if(!isRecord(sources))throw new Error("Expected explicit initial default sources");
  const defaults=inspectIndexedOrcaMachineDefaults(machine,indices);
  // When payloads are supplied, their entire resolved chain must be
  // represented by the explicitly declared index identities, not just the
  // selected leaf. Partial indices remain valid for reference-only reports.
  const declared=new Map(indices.map(index=>{
    const listed=listVendorProfileEntries(index);
    return [listed.vendor,{version:listed.version,byTypeAndName:new Map(
      listed.entries.map(entry=>[entry.type+":"+entry.name,entry.path]))}];
  }));
  function resolve(reference,source,type) {
    if(source==null)return null;
    if(reference?.status!=="indexed")throw new Error("Initial default reference is not uniquely indexed");
    if(!isRecord(source)||!isRecord(source.index)||!isRecord(source.files))
      throw new Error("Invalid initial default source");
    const match=reference.matches[0];
    if(source.index.name!==match.vendor||source.index.version!==match.version)
      throw new Error("Initial default source identity mismatch");
    const profile=type==="filament"?
      resolveFullSparseIndexedFilament(source,sources.library??null,reference.name):
      resolveFullSparseIndexedOrcaFamily(source.index,source.files,type,reference.name);
    const leaf=profile.sourceChain.at(-1);
    if(leaf.vendor!==match.vendor||leaf.version!==match.version||leaf.path!==match.path)
      throw new Error("Initial default source path mismatch");
    for(const item of profile.sourceChain) {
      const expected=declared.get(item.vendor);
      if(!expected||expected.version!==item.version||
         expected.byTypeAndName.get(type+":"+item.name)!==item.path)
        throw new Error("Initial default ancestor index identity mismatch");
    }
    // The acquisition plan gives the primary vendor precedence over the
    // base library (v2.5.0 PresetBundle.cpp 7798-7805). An alternate sparse
    // index must not hide a declared local parent and thereby manufacture a
    // valid-looking library chain. This is a conservative evidence gate,
    // not a claim that the native installed config map contains that parent.
    if(type==="filament") {
      const primary=declared.get(match.vendor);
      const boundary=profile.sourceChain.findLastIndex(item=>item.vendor!==match.vendor);
      if(boundary>=0 && primary.byTypeAndName.has(type+":"+profile.sourceChain[boundary].name))
        throw new Error("Initial default library chain shadows declared local filament");
    }
    return profile;
  }
  const process=resolve(defaults.process,sources.process,"process");
  const filament=resolve(defaults.filaments?.[0],sources.filament,"filament");
  return {defaults,initialFilamentReference:defaults.filaments?.[0]??null,
    processPrinterEvidence:process?inspectOrcaPrinterCompatibilityEvidence(machine,process):null,
    filamentPrinterEvidence:filament?inspectOrcaPrinterCompatibilityEvidence(machine,filament):null,
    filamentProcessEvidence:process&&filament?inspectOrcaProcessCompatibilityEvidence(process,filament):null,
    requiresNativeSelectionResolution:true,requiresNativeVisibilityResolution:true,usableForPrinting:false};
}


// Offline evidence for the pre-compatibility name substitution in
// PresetBundle.cpp (v2.5.0 40ecc66f..., lines 192, 4066-4075).
// Inputs are already decoded per-printer saved names and an explicitly
// supplied observation of the first preferred filament's visibility.
// This does not select a preset, infer visibility from index membership,
// or model the later strict selection/update_compatible passes.
export function inspectIndexedOrcaSavedSelectionEvidence(machine,indices,context) {
  const defaults=inspectIndexedOrcaMachineDefaults(machine,indices);
  if(!isRecord(context)||typeof context.preferredPrinter!=="boolean")
    throw new Error("Expected explicit preferred printer context");
  function savedName(value) {
    if(typeof value!=="string"||value.length>160||/[\x00-\x1f\x7f]/.test(value)||
       (value!==""&&!value.trim()))throw new Error("Invalid saved preset name");
    return value;
  }
  const savedProcess=savedName(context.savedProcess);
  const savedFilament=savedName(context.savedFilament);
  const first=defaults.filaments?.[0]??null;
  const visibility=context.firstFilamentVisibility??null;
  if(visibility!==null&&(!isRecord(visibility)||!first||!first.name||
      visibility.name!==first.name||!["visible","not-visible"].includes(visibility.state)))
    throw new Error("Invalid first preferred filament visibility evidence");
  let process={name:savedProcess,reason:"saved-name"};
  let filament={name:savedFilament,reason:"saved-name"};
  if(context.preferredPrinter){
    if(savedProcess==="Default Setting"&&defaults.process?.name)
      process={name:defaults.process.name,reason:"preferred-process"};
    if(savedFilament==="Default Filament"&&first){
      if(!first.name||!visibility)
        filament={name:null,reason:"visibility-unresolved"};
      else if(visibility.state==="not-visible")
        filament={name:savedFilament,reason:"preferred-filament-not-visible"};
      else
        filament={name:first.name,reason:"preferred-filament-visible"};
    }
  }
  return {defaults,process,filament,requiresNativeSelectionResolution:true,
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}

// Strict selection is a separate phase after saved-name substitution.
// Source: pinned v2.5.0 Preset.cpp 4335-4358; PresetBundle.cpp 4077-4080.
// Require a supplied observation of the native canonical lookup and visibility;
// an index is not the installed collection. Do not emulate canonicalization,
// renamed presets, later update_compatible fallback, or actual selection.
export function inspectIndexedOrcaStrictSelectionEvidence(machine,indices,context,observations={}) {
  const saved=inspectIndexedOrcaSavedSelectionEvidence(machine,indices,context);
  if(!isRecord(observations)||Object.keys(observations).some(key=>!["process","filament"].includes(key)))
    throw new Error("Invalid strict selection observations");
  function inspect(request,observation) {
    if(observation===undefined)
      return {requestedName:request.name,canonicalName:null,state:"unresolved"};
    if(request.name===null||!isRecord(observation)||
       observation.requestedName!==request.name||
       typeof observation.canonicalName!=="string"||observation.canonicalName.length>512||
       /[\x00-\x1f\x7f]/.test(observation.canonicalName)||
       !["visible","not-visible","missing"].includes(observation.state)||
       (observation.state!=="missing"&&!observation.canonicalName.trim()))
      throw new Error("Invalid strict selection lookup evidence");
    return {requestedName:request.name,canonicalName:observation.canonicalName,
      state:observation.state==="visible"?"would-select": "would-remain-unselected",
      lookupState:observation.state};
  }
  return {saved,process:inspect(saved.process,observations.process),
    filament:inspect(saved.filament,observations.filament),
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}


// Offline snapshot of the saved filament-name prefix BEFORE native count
// adjustment or compatibility fallback. Pinned v2.5.0 PresetBundle.cpp
// 3674-3680, 4090-4102; Preset.hpp 749-755. Secondary slots are saved names,
// not installed-preset observations. Do not infer a final extruder count.
export function inspectIndexedOrcaSavedFilamentSlots(machine,indices,context,observations,secondarySlots) {
  if(!isRecord(secondarySlots)||Object.keys(secondarySlots).length>999)
    throw new Error("Expected explicit secondary filament slot snapshot");
  for(const [key,value] of Object.entries(secondarySlots)) {
    if(!/^filament_(?:0[1-9]|[1-9][0-9]{1,2})$/.test(key)||
       typeof value!=="string"||value.length>512||/[\x00-\x1f\x7f]/.test(value))
      throw new Error("Invalid saved secondary filament slot");
  }
  const strict=inspectIndexedOrcaStrictSelectionEvidence(machine,indices,context,observations);
  const primary=strict.filament.state==="unresolved"?null:
    strict.filament.state==="would-select"?strict.filament.canonicalName:"";
  const names=[primary];
  let stopAt=null;
  for(let slot=1;slot<=999;slot++) {
    const key="filament_"+String(slot).padStart(2,"0");
    const raw=Object.hasOwn(secondarySlots,key)?secondarySlots[key]:"";
    if(raw==="") {stopAt=key;break;}
    names.push(raw.replace(/\.ini$/i,""));
  }
  return {strict,namesBeforeCountAdjustment:names,stopAt,
    requiresNativeFilamentCountAdjustment:true,
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}


// Pinned OrcaSlicer v2.5.0 PresetBundle.cpp (40ecc66f..., 5404-5436).
// Model only the count stage after loading saved names and before
// update_compatible. The typed native config observations are explicit:
// raw JSON declarations are not a substitute for the edited native preset.
// The saved prefix always contains a primary slot, even if unresolved;
// the empty-vector first_visible branch is outside this entry point.
export function inspectIndexedOrcaSavedFilamentCount(machine,indices,context,observations,secondarySlots,countEvidence) {
  const saved=inspectIndexedOrcaSavedFilamentSlots(machine,indices,context,observations,secondarySlots);
  if(!isRecord(countEvidence)||!["FFF","SLA"].includes(countEvidence.technology)||
      Object.keys(countEvidence).some(key=>!["technology","singleExtruderMultiMaterial","nozzleVectorLength"].includes(key)))
    throw new Error("Invalid native filament count evidence");
  const names=saved.namesBeforeCountAdjustment.slice();
  let minimum=null;
  if(countEvidence.technology==="FFF") {
    const {singleExtruderMultiMaterial,nozzleVectorLength}=countEvidence;
    if(typeof singleExtruderMultiMaterial!=="boolean"||
       !(nozzleVectorLength===null||(Number.isInteger(nozzleVectorLength)&&nozzleVectorLength>=0&&nozzleVectorLength<=1000)))
      throw new Error("Invalid native filament count evidence");
    // A null length represents a confirmed missing native option, not
    // an unknown observation. An empty native vector also falls back to 1.
    minimum=singleExtruderMultiMaterial?1:(nozzleVectorLength||1);
    while(names.length<minimum)names.push(names.at(-1));
  } else if(Object.keys(countEvidence).length!==1) {
    throw new Error("Invalid native filament count evidence");
  }
  return {saved,minimumFilamentCount:minimum,namesAfterCountAdjustment:names,
    appendedSlots:names.length-saved.namesBeforeCountAdjustment.length,
    containsUnresolvedNames:names.includes(null),
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}


// Offline initial ProjectConfig color/map snapshot, before update_compatible
// and update_multi_material_filament_presets. Source: OrcaSlicer v2.5.0
// (40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19), PresetBundle.cpp 4104-4133,
// PrintConfig.hpp 619-620 (standard nozzle volume = 0).
// Preserve empty tokens and the unresized multi-color vector. These are
// serialized strings, not validated colors or actual material assignments.
export function inspectIndexedOrcaSavedFilamentColors(machine,indices,context,observations,secondarySlots,countEvidence,colorSettings={}) {
  if(!isRecord(colorSettings)||Object.keys(colorSettings).some(key=>![
    "filament_colors","filament_multi_colors","filament_color_types"
  ].includes(key))) throw new Error("Invalid saved filament color settings");
  const tokens={};
  for(const [key,value] of Object.entries(colorSettings)) {
    if(typeof value!=="string"||value.length>65536||/[\x00-\x1f\x7f]/.test(value))
      throw new Error("Invalid saved filament color setting");
    const parts=value.split(",");
    if(parts.length>1000) throw new Error("Too many saved filament color tokens");
    tokens[key]=parts;
  }
  const count=inspectIndexedOrcaSavedFilamentCount(machine,indices,context,observations,secondarySlots,countEvidence);
  const size=count.namesAfterCountAdjustment.length;
  function sized(values,fallback) {
    return Array.from({length:size},(_,i)=>i<values.length?values[i]:fallback);
  }
  // Only primary colors treat an explicitly empty string as absent.
  const primary=Object.hasOwn(tokens,"filament_colors")&&colorSettings.filament_colors!==""?tokens.filament_colors:[];
  const filamentColour=sized(primary,"#26A69A");
  const multiColour=Object.hasOwn(tokens,"filament_multi_colors")?tokens.filament_multi_colors.slice():filamentColour.slice();
  const colourType=sized(tokens.filament_color_types??[],"1");
  return {count,filamentColour,filamentMultiColour:multiColour,filamentColourType:colourType,
    filamentMap:Array(size).fill(1),filamentNozzleMap:Array(size).fill(0),filamentVolumeMap:Array(size).fill(0),
    requiresNativeCompatibilityResolution:true,requiresNativeMaterialAssignment:true,usableForPrinting:false};
}


// Read-only AppConfig purge setting evidence before native compatibility,
// mixed-filament settings and material assignment. Source: pinned OrcaSlicer
// v2.5.0 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19,
// PresetBundle.cpp 4143-4157 (pipe-delimited numeric vectors).
// Missing keys do not overwrite existing ProjectConfig values. Preserve
// lengths and order; do not infer a square matrix, expand, or apply values.
// Accept a conservative finite decimal subset, not all Boost lexical_cast
// input. A rejected value is not a claim that desktop rejects it.
export function inspectIndexedOrcaSavedFlushSettings(saved) {
  const keys=["flush_volumes_matrix","flush_volumes_vector","flush_multiplier"];
  if(!isRecord(saved)||Object.keys(saved).some(key=>!keys.includes(key)))
    throw new Error("Invalid saved flush settings");
  function read(key) {
    if(!Object.hasOwn(saved,key))return null;
    const raw=saved[key];
    if(typeof raw!=="string"||raw.length>262144)
      throw new Error("Invalid saved flush setting: "+key);
    const tokens=raw.split("|");
    if(tokens.length>10000)throw new Error("Too many saved flush tokens: "+key);
    return tokens.map(token=>{
      if(!/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(token))
        throw new Error("Invalid saved flush number: "+key);
      const value=Number(token);
      if(!Number.isFinite(value))throw new Error("Invalid saved flush number: "+key);
      return value;
    });
  }
  return {matrix:read(keys[0]),vector:read(keys[1]),multiplier:read(keys[2]),
    requiresNativeFlushValidation:true,requiresNativeMaterialAssignment:true,usableForPrinting:false};
}

 
// Offline evidence for the nozzle-volume restoration after compatibility.
// Pinned v2.5.0 PresetBundle.cpp:4195-4215, PrintConfig.hpp:619-630.
// Inputs are typed native observations, not raw profile tokens or an
// emulation of native deserialization. Missing/failed saved settings use
// the current printer defaults; a decoded vector is padded, never trimmed.
export function inspectIndexedOrcaNozzleVolumeRestore(defaults, saved) {
  const allowed=new Set([0,1,2,3,5,6]); // 4 is reserved upstream.
  function vector(value) {
    if(!Array.isArray(value)||value.length>1000||
       Array.from(value).some(v=>!allowed.has(v)))
      throw new Error("Invalid native nozzle volume vector");
    return value.slice();
  }
  const current=vector(defaults);
  if(!isRecord(saved)||!["no-base","missing-or-empty","decode-failed","decoded","unresolved"].includes(saved.state)||
     Object.keys(saved).some(k=>!["state","values"].includes(k))||
     (saved.state==="decoded")!==Object.hasOwn(saved,"values"))
    throw new Error("Invalid saved nozzle volume evidence");
  let values=null, appended=0;
  if(saved.state==="decoded") {
    values=vector(saved.values);
    appended=Math.max(0,current.length-values.length);
    for(let i=values.length;i<current.length;i++)values.push(current[i]);
  } else if(saved.state!=="unresolved") {
    values=current.slice();
  }
  return {state:saved.state,values,appendedSlots:appended,
    requiresNativeVariantResolution:true,usableForPrinting:false};
}


// Read-only final filament-name fallback after native compatibility and the
// optional wizard preferred selection. Source: OrcaSlicer v2.5.0
// 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19, PresetBundle.cpp:192,4184-4193.
// Observations refer to native find_preset_internal results, not the vendor
// index or a reconstructed compatibility predicate. The fallback is the
// observed first_compatible().name, not an alphabetical or guessed default.
// No preferred selection, native lookup, or printer configuration is applied.
export function inspectIndexedOrcaPostCompatibilityFilaments(names, observations, firstCompatibleName=null) {
  const validName=name=>typeof name==="string"&&name.length<=512&&!/[\x00-\x1f\x7f]/.test(name);
  if(!Array.isArray(names)||names.length>1000||
     Array.from(names).some(name=>name!==null&&!validName(name)))
    throw new Error("Invalid post-compatibility filament names");
  if(firstCompatibleName!==null&&(!validName(firstCompatibleName)||firstCompatibleName===""))
    throw new Error("Invalid native fallback name");
  if(!Array.isArray(observations)||observations.length>1000)
    throw new Error("Invalid post-compatibility filament observations");
  const lookup=new Map();
  const requested=new Set(names);
  for(const entry of observations) {
    if(!isRecord(entry)||Object.keys(entry).length!==2||
       !Object.hasOwn(entry,"name")||!Object.hasOwn(entry,"state")||
       !validName(entry.name)||!requested.has(entry.name)||lookup.has(entry.name)||
       !["visible-compatible","missing","hidden","incompatible","unresolved"].includes(entry.state))
      throw new Error("Invalid post-compatibility filament observation");
    lookup.set(entry.name,entry.state);
  }
  const slots=names.map(name=>{
    const lookupState=name===null?"unresolved":lookup.get(name)??"unresolved";
    if(name==="Default Filament"||["missing","hidden","incompatible"].includes(lookupState))
      return {inputName:name,lookupState,reason:name==="Default Filament"?"placeholder":lookupState,
        state:firstCompatibleName===null?"fallback-unresolved":"would-replace",outputName:firstCompatibleName};
    if(lookupState==="visible-compatible")
      return {inputName:name,lookupState,reason:null,state:"would-keep",outputName:name};
    return {inputName:name,lookupState,reason:null,state:"lookup-unresolved",outputName:null};
  });
  return {slots,namesAfterFallback:slots.map(slot=>slot.outputName),
    replacementCount:slots.filter(slot=>slot.state==="would-replace").length,
    containsUnresolvedNames:slots.some(slot=>slot.outputName===null),
    requiresNativeMaterialAssignment:true,usableForPrinting:false};
}


// Compose the existing saved-preset diagnostics across the explicit native
// compatibility boundary (pinned v2.5.0 PresetBundle.cpp:4060-4215).
// update_compatible(), update_multi_material_filament_presets() and the
// wizard may change both names and count. Never carry the pre-update names,
// colors or assignment vectors forward as if they were final native state.
// An observation is a caller-supplied snapshot, NOT a native runtime proof.
export function inspectIndexedOrcaRestoreStages(machine,indices,input) {
  const required=["context","strictObservations","secondarySlots","countEvidence",
    "colorSettings","flushSettings","afterCompatibility","nozzleRestore"];
  if(!isRecord(input)||Object.keys(input).length!==required.length||
     required.some(key=>!Object.hasOwn(input,key)))
    throw new Error("Invalid restore stage input");
  const before=inspectIndexedOrcaSavedFilamentColors(machine,indices,input.context,
    input.strictObservations,input.secondarySlots,input.countEvidence,input.colorSettings);
  const flush=inspectIndexedOrcaSavedFlushSettings(input.flushSettings);
  let after=null, nozzle=null;
  if(input.afterCompatibility!==null) {
    const observed=input.afterCompatibility;
    if(!isRecord(observed)||Object.keys(observed).length!==3||
       !["names","observations","firstCompatibleName"].every(key=>Object.hasOwn(observed,key)))
      throw new Error("Invalid compatibility stage snapshot");
    const fallback=inspectIndexedOrcaPostCompatibilityFilaments(observed.names,
      observed.observations,observed.firstCompatibleName);
    after={observedNames:observed.names.slice(),fallback,
      countChanged:observed.names.length!==before.count.namesAfterCountAdjustment.length};
  }
  if(input.nozzleRestore!==null) {
    const observed=input.nozzleRestore;
    if(!isRecord(observed)||Object.keys(observed).length!==2||
       !Object.hasOwn(observed,"defaults")||!Object.hasOwn(observed,"saved"))
      throw new Error("Invalid nozzle restore stage snapshot");
    nozzle=inspectIndexedOrcaNozzleVolumeRestore(observed.defaults,observed.saved);
  }
  return {machine:machine.name,beforeCompatibility:{filaments:before,flush},
    afterCompatibility:after,nozzleRestore:nozzle,
    hasCompatibilitySnapshot:after!==null,
    // Even supplied snapshots cannot establish final project settings.
    requiresNativeCompatibilityResolution:true,requiresNativeMaterialAssignment:true,
    usableForPrinting:false};
}
