import {auditOrcaArrayOption} from "./orca-config-array-semantics.mjs";
// Source-preserving, non-executable OrcaSlicer profile inheritance resolver.
// Deliberately separate from the restricted WASM PrintConfig adapter: resolving
// a full preset NEVER authorizes a printer profile or G-code for real printing.
const KINDS = new Set(["machine", "filament", "process"]);
const META = new Set(["name", "type", "inherits"]);
const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const MAX_RECORDS = 96;
const MAX_INHERITANCE = 20;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_JSON_DEPTH = 32;
const MAX_COLLECTION_SIZE = 8192;

function isObject(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x) &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
}
function checkedName(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 160 || UNSAFE_KEYS.has(raw))
    throw new Error("Invalid Orca profile name");
  return raw;
}
function cloneJson(raw, depth = 0) {
  if (depth > MAX_JSON_DEPTH) throw new Error("Orca profile JSON nesting exceeds limit");
  if (raw === null || typeof raw === "string" || typeof raw === "boolean") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (Array.isArray(raw)) {
    if (raw.length > MAX_COLLECTION_SIZE) throw new Error("Orca profile array exceeds limit");
    // Dense arrays only: sparse JS arrays cannot originate in valid JSON.
    return Array.from(raw, value => cloneJson(value, depth + 1));
  }
  if (isObject(raw)) {
    const pairs = Object.entries(raw);
    if (pairs.length > MAX_COLLECTION_SIZE) throw new Error("Orca profile object exceeds limit");
    const copy = Object.create(null);
    for (const [key, value] of pairs) {
      if (!key || UNSAFE_KEYS.has(key)) throw new Error("Unsafe Orca profile key: " + key);
      copy[key] = cloneJson(value, depth + 1);
    }
    return copy;
  }
  throw new Error("Non-JSON Orca profile value");
}
function checkedRecord(rec) {
  if (!isObject(rec) || !KINDS.has(rec.type)) throw new Error("Invalid Orca profile record type");
  checkedName(rec.name);
  if (rec.inherits != null && rec.inherits !== "") checkedName(rec.inherits);
  // Perform a bounded copy once, rejecting unsafe nested keys and non-JSON
  // values, while preserving arrays, scripts, metadata and unknown options.
  const copy = cloneJson(rec);
  const encoded = JSON.stringify(copy);
  // UTF-16 JavaScript string length is not the UTF-8 JSON size. A source JSON
  // with multibyte characters must not evade the 1 MiB per-record input cap.
  if (new TextEncoder().encode(encoded).byteLength > MAX_JSON_BYTES)
    throw new Error("Orca profile record exceeds size limit");
  return copy;
}

export function resolveFullOrcaProfileFamily(records, type, selected) {
  if (!KINDS.has(type)) throw new Error("Invalid Orca family type");
  checkedName(selected);
  if (!Array.isArray(records) || !records.length || records.length > MAX_RECORDS)
    throw new Error("Invalid Orca profile collection size");
  const registry = new Map();
  for (const source of records) {
    const rec = checkedRecord(source);
    const key = rec.type + ":" + rec.name;
    if (registry.has(key)) throw new Error("Duplicate Orca profile record: " + key);
    registry.set(key, rec);
  }
  const chain = [], visiting = new Set();
  function visit(name, depth) {
    if (depth > MAX_INHERITANCE) throw new Error("Orca inheritance exceeds depth limit");
    const key = type + ":" + name;
    if (visiting.has(key)) throw new Error("Orca profile inheritance cycle: " + key);
    const rec = registry.get(key);
    if (!rec) throw new Error("Missing Orca profile ancestor: " + key);
    visiting.add(key);
    if (rec.inherits) visit(rec.inherits, depth + 1);
    chain.push(rec);
    visiting.delete(key);
  }
  visit(selected, 0);
  const settings = Object.create(null), sourceByKey = Object.create(null);
  for (const rec of chain) {
    for (const [key, value] of Object.entries(rec)) {
      if (META.has(key)) continue;
      // Later child values REPLACE whole parent values. In particular, arrays
      // are not concatenated or collapsed to element zero.
      settings[key] = cloneJson(value);
      sourceByKey[key] = rec.name;
    }
  }
  return {type, name:selected, chain:chain.map(r=>r.name), settings, sourceByKey,
    // No PrintConfig/WASM application and no execution of machine G-code.
    usableForPrinting:false};
}

export function inspectOrcaNozzleVector(machine) {
  if (!machine || machine.type !== "machine" || !machine.settings)
    throw new Error("Expected resolved Orca machine profile");
  const raw = machine.settings.nozzle_diameter;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 16)
    throw new Error("Invalid or missing native nozzle_diameter vector");
  const diameters = raw.map(v => {
    if ((typeof v !== "string" && typeof v !== "number") ||
      !/^(?:\d+)(?:\.\d+)?$/.test(String(v)))
      throw new Error("Invalid native nozzle diameter");
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0.1 || n > 2.0)
      throw new Error("Native nozzle diameter outside inspection bounds");
    return n;
  });
  return {toolCount:diameters.length, nozzleDiametersMm:diameters,
    source:machine.sourceByKey.nozzle_diameter,
    supportedBySingleToolWasmAdapter:diameters.length === 1};
}

export function inspectOrcaArraySettings(profile) {
  if (!profile || !profile.settings || !profile.sourceByKey ||
      !profile.chain || !Array.isArray(profile.chain))
    throw new Error("Expected resolved full Orca profile");
  const arrays = Object.entries(profile.settings)
    .filter(([, value]) => Array.isArray(value))
    .map(([key, value]) => ({
      ...auditOrcaArrayOption(key,value),
      source:profile.sourceByKey[key] ?? null,
      // Length match is informational only; ConfigDef semantics are authoritative.
      sameLengthAsNozzles: Array.isArray(profile.settings.nozzle_diameter) &&
        value.length === profile.settings.nozzle_diameter.length
    }))
    .sort((a,b)=>a.key.localeCompare(b.key));
  return {
    arraySettingCount:arrays.length,
    arrays,
    possiblePerToolVectors:arrays.filter(item=>item.sameLengthAsNozzles).map(item=>item.key),
    classification:"inspection-only; classified keys use pinned upstream ConfigDef sets"
  };
}

// Pinned v2.5.0 PrintConfig.cpp declares nullable per-nozzle vectors:
// enable_overhang_speed (coBools), overhang_1_4_speed .. overhang_4_4_speed
// (coFloatsOrPercents, ratio_over outer_wall_speed). Vendor process JSON
// nevertheless contains scalar strings. GCode.cpp uses a path-dependent
// reference speed and a <0.5 mm/s fallback; do not infer actual feedrates.
export function inspectOrcaOverhangSpeedTokens(profile) {
  if (!profile || profile.type!=="process" || !isObject(profile.settings) ||
      !isObject(profile.sourceByKey))
    throw new Error("Expected resolved full Orca process profile");
  const keys=["enable_overhang_speed",...Array.from({length:4},(_,i)=>"overhang_"+(i+1)+"_4_speed")];
  const fields=keys.map((key,i)=>{
    const nativeType=i===0?"coBools":"coFloatsOrPercents";
    const raw=profile.settings[key];
    if (!Object.hasOwn(profile.settings,key))
      return {key,nativeType,shape:"missing",source:null,tokens:[]};
    const shape=Array.isArray(raw)?"array":"scalar";
    const values=shape==="array"?raw:[raw];
    if (!values.length || values.length>64)
      throw new Error("Invalid overhang speed vector length: "+key);
    const tokens=Array.from(values,value=>{
      if (value==="nil") return {kind:"nullable",value:null};
      if (i===0) {
        if (value==="0" || value==="1")
          return {kind:"boolean",value:value==="1"};
        throw new Error("Invalid overhang enable token");
      }
      if (typeof value!=="string" || value.length>32 ||
          !/^\d+(?:\.\d+)?%?$/.test(value))
        throw new Error("Invalid overhang speed token: "+key);
      const percent=value.endsWith("%");
      const n=Number(percent?value.slice(0,-1):value);
      if (!Number.isFinite(n)) throw new Error("Nonfinite overhang speed token");
      return {kind:percent?"percent":"mm/s",value:n};
    });
    return {key,nativeType,shape,source:profile.sourceByKey[key]??null,tokens};
  });
  return {fields,requiresNativeVariantResolution:true,
    requiresPathReferenceSpeed:true,usableForPrinting:false};
}


// Read-only declaration evidence, not PresetBundle's final compatibility.
// Pinned v2.5.0 Preset.cpp:940-981: a nonempty list takes precedence
// over a condition, but exclusions, default/system flags, parent presets
// and native expression evaluation require additional runtime context.
export function inspectOrcaPrinterCompatibilityEvidence(machine, profile) {
  if (!machine || machine.type !== "machine" || !isObject(machine.settings) ||
      !profile || !["filament","process"].includes(profile.type) ||
      !isObject(profile.settings) || !isObject(profile.sourceByKey))
    throw new Error("Expected resolved machine and filament/process profiles");
  const name=checkedName(machine.name);
  checkedName(profile.name);
  const key="compatible_printers", conditionKey="compatible_printers_condition";
  const list=Object.hasOwn(profile.settings,key)?profile.settings[key]:undefined;
  const condition=Object.hasOwn(profile.settings,conditionKey)?profile.settings[conditionKey]:undefined;
  if (list!==undefined && (!Array.isArray(list) || list.length>MAX_COLLECTION_SIZE ||
      Array.from(list).some(v=>typeof v!=="string" || !v.trim() || /[\x00-\x1f\x7f]/.test(v))))
    throw new Error("Invalid compatible_printers declaration");
  if (condition!==undefined && typeof condition!=="string")
    throw new Error("Invalid compatible_printers_condition declaration");
  const listState=list===undefined?"missing":list.length===0?"empty":
    list.includes(name)?"exact-name-listed":"exact-name-not-listed";
  const conditionState=condition===undefined?"missing":condition===""?"empty":
    list?.length?"present-list-takes-precedence":"present-native-evaluation-required";
  // The resolver preserves the source inheritance chain, not native runtime
  // is_system flags. Only the immediate parent is relevant to the pinned
  // Preset.cpp fallback; a grandparent must never satisfy that fallback.
  let immediateParent=null, immediateParentListState="unavailable";
  if (Array.isArray(machine.chain)) {
    if (!machine.chain.length || machine.chain.length>MAX_INHERITANCE+1 ||
        machine.chain[machine.chain.length-1]!==name ||
        new Set(machine.chain).size!==machine.chain.length)
      throw new Error("Invalid resolved machine inheritance chain");
    for (const ancestor of machine.chain) checkedName(ancestor);
    immediateParent=machine.chain.length>1?machine.chain[machine.chain.length-2]:null;
    immediateParentListState=immediateParent===null?"no-parent":
      !list?.length?"no-explicit-list":
      list.includes(immediateParent)?"immediate-parent-listed":"immediate-parent-not-listed";
  }
  return {machine:name,profile:profile.name,type:profile.type,listState,conditionState,
    immediateParent,immediateParentListState,
    declaredNames:list===undefined?null:[...list],condition:condition??null,
    listSource:profile.sourceByKey[key]??null,conditionSource:profile.sourceByKey[conditionKey]??null,
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}


// Declaration-only counterpart for filament/process compatibility. Pinned
// v2.5.0 Preset.cpp is_compatible_with_print uses the print preset config
// for conditions when the explicit compatible_prints vector is absent/empty.
// Native default flags and expression evaluation are intentionally not guessed.
export function inspectOrcaProcessCompatibilityEvidence(process, filament) {
  if (!process || process.type !== "process" || !isObject(process.settings) ||
      !filament || filament.type !== "filament" || !isObject(filament.settings) ||
      !isObject(filament.sourceByKey))
    throw new Error("Expected resolved process and filament profiles");
  const name=checkedName(process.name);
  checkedName(filament.name);
  const key="compatible_prints", conditionKey="compatible_prints_condition";
  const list=Object.hasOwn(filament.settings,key)?filament.settings[key]:undefined;
  const condition=Object.hasOwn(filament.settings,conditionKey)?filament.settings[conditionKey]:undefined;
  if (list!==undefined && (!Array.isArray(list) || list.length>MAX_COLLECTION_SIZE ||
      Array.from(list).some(v=>typeof v!=="string" || !v.trim() || /[\x00-\x1f\x7f]/.test(v))))
    throw new Error("Invalid compatible_prints declaration");
  if (condition!==undefined && typeof condition!=="string")
    throw new Error("Invalid compatible_prints_condition declaration");
  const listState=list===undefined?"missing":list.length===0?"empty":
    list.includes(name)?"exact-name-listed":"exact-name-not-listed";
  const conditionState=condition===undefined?"missing":condition===""?"empty":
    list?.length?"present-list-takes-precedence":"present-native-evaluation-required";
  return {process:name,filament:filament.name,listState,conditionState,
    declaredNames:list===undefined?null:[...list],condition:condition??null,
    listSource:filament.sourceByKey[key]??null,conditionSource:filament.sourceByKey[conditionKey]??null,
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
}


// Partial, read-only alias-shadowing evidence. Pinned v2.5.0 Preset.cpp
// update_library_profile_excluded_from and is_compatible_with_printer.
// Vendor and alias must be supplied by the caller from runtime metadata;
// a JSON filename, inherits value or stripped @ suffix is not that metadata.
export function inspectOrcaLibraryExclusionEvidence(machine, target, peers) {
  if (!Array.isArray(peers) || peers.length>MAX_COLLECTION_SIZE)
    throw new Error("Invalid filament peer collection");
  const library="OrcaFilamentLibrary";
  function inspect(entry) {
    if (!isObject(entry) || !entry.profile || entry.profile.type!=="filament" ||
        (entry.vendor!==null && typeof entry.vendor!=="string"))
      throw new Error("Expected explicit filament vendor and alias metadata");
    if (entry.vendor!==null) checkedName(entry.vendor);
    checkedName(entry.alias);
    return inspectOrcaPrinterCompatibilityEvidence(machine,entry.profile);
  }
  const selected=inspect(target);
  const result={machine:selected.machine,filament:selected.profile,alias:target.alias,
    immediateParent:selected.immediateParent,excludedNames:[],witnesses:[],
    requiresNativeCompatibilityResolution:true,usableForPrinting:false};
  if (target.vendor!==library || selected.declaredNames?.length)
    return {...result,state:"not-generic-library-profile"};
  const names=new Set(), seen=new Set([JSON.stringify([target.vendor,selected.profile])]);
  for (const peer of peers) {
    const evidence=inspect(peer);
    const identity=JSON.stringify([peer.vendor,evidence.profile]);
    if (seen.has(identity)) throw new Error("Duplicate filament peer identity");
    seen.add(identity);
    if (peer.vendor===null || peer.alias!==target.alias) continue;
    // The native map holds one generic library preset per alias. Without
    // the complete native collection and its order, never guess which wins.
    if (peer.vendor===library && !evidence.declaredNames?.length)
      throw new Error("Ambiguous generic library alias");
    if (!evidence.declaredNames?.length) continue;
    for (const printer of evidence.declaredNames) names.add(printer);
    result.witnesses.push({vendor:peer.vendor,profile:evidence.profile,
      listSource:evidence.listSource,declaredNames:[...evidence.declaredNames]});
  }
  result.excludedNames=[...names].sort();
  const exact=names.has(selected.machine);
  const parent=selected.immediateParent!==null && names.has(selected.immediateParent);
  return {...result,state:exact||parent?"exclusion-witness":"no-exclusion-in-supplied-peers",
    exactNameExcluded:exact,immediateParentExcluded:parent};
}


// Offline candidate for installed vendor filament aliases, not a runtime
// alias or visibility decision. Pinned v2.5.0 PresetBundle.cpp:7862-7863,
// 7938-7947, 8017-8022: effective explicit alias, otherwise the name's
// first @ prefix (right-trimmed), otherwise the complete preset name.
// Includes and native normalization are outside the inheritance resolver.
export function inspectOrcaVendorFilamentAliasEvidence(records, selected) {
  const profile=resolveFullOrcaProfileFamily(records,"filament",selected);
  const chain=profile.chain.map(name=>records.find(r=>r.type==="filament" && r.name===name));
  if (chain.some(record=>Object.hasOwn(record,"includes") || Object.hasOwn(record,"include")))
    throw new Error("Native included presets require alias resolution");
  const leaf=chain[chain.length-1];
  if (leaf.from!=="system" || leaf.instantiation!=="true")
    throw new Error("Expected explicitly instantiated system filament");
  if (/[\x00-\x1f\x7f]/.test(profile.name))
    throw new Error("Invalid system filament name");
  const raw=Object.hasOwn(profile.settings,"alias")?profile.settings.alias:undefined;
  if (raw!==undefined && (typeof raw!=="string" || raw.length>160 ||
      /[\x00-\x1f\x7f]/.test(raw) || (raw!=="" && !raw.trim())))
    throw new Error("Invalid vendor filament alias declaration");
  let candidateAlias=raw, basis="explicit-alias";
  if (!candidateAlias) {
    const at=profile.name.indexOf("@");
    const prefix=at<0?"":profile.name.slice(0,at);
    const asciiTrimmed=prefix.replace(/ +$/,"");
    if (prefix.trimEnd()!==asciiTrimmed)
      throw new Error("Native alias whitespace interpretation required");
    candidateAlias=asciiTrimmed || profile.name;
    basis=asciiTrimmed?"name-prefix":"full-name";
  }
  return {profile:profile.name,candidateAlias,basis,
    aliasSource:profile.sourceByKey.alias??null,
    requiresNativeAliasResolution:true,usableForPrinting:false};
}


// Compose the two partial inspections using the SAME vendor-local raw
// chain for both alias and compatibility declarations. No caller-supplied
// alias, inferred cross-vendor includes, native visibility or print approval.
// Pinned v2.5.0 PresetBundle.cpp alias derivation and Preset.cpp
// update_library_profile_excluded_from; a partial collection is not the
// complete installed PresetCollection.
export function inspectOrcaVendorLibraryExclusionEvidence(machine, target, peers) {
  if (!Array.isArray(peers) || peers.length>MAX_RECORDS)
    throw new Error("Invalid offline vendor filament peer collection");
  function resolve(entry) {
    if (!isObject(entry)) throw new Error("Expected vendor-local filament source");
    const vendor=checkedName(entry.vendor);
    const aliasEvidence=inspectOrcaVendorFilamentAliasEvidence(entry.records,entry.selected);
    const profile=resolveFullOrcaProfileFamily(entry.records,"filament",entry.selected);
    return {profile,vendor,alias:aliasEvidence.candidateAlias,aliasEvidence};
  }
  const selected=resolve(target);
  const candidates=Array.from(peers,resolve);
  const evidence=inspectOrcaLibraryExclusionEvidence(machine,selected,candidates);
  return {...evidence,aliasEvidence:selected.aliasEvidence,
    peerAliasEvidence:candidates.map(p=>({vendor:p.vendor,...p.aliasEvidence})),
    requiresNativeAliasResolution:true,
    requiresCompleteInstalledCollection:true,usableForPrinting:false};
}
