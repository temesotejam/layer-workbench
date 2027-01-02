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

// Source inspection only: the pinned Preset.cpp checks exact printer names
// when the compatibility list is nonempty. Native exclusions, user-parent
// matching, default presets and boolean expressions require separate handling.
// Never evaluate a profile expression or treat a list match as print approval.
export function inspectOrcaExplicitPrinterList(profile, printerName) {
  if (!profile || !["filament","process"].includes(profile.type) ||
      !isObject(profile.settings) || !isObject(profile.sourceByKey))
    throw new Error("Expected resolved filament or process profile");
  checkedName(printerName);
  const key = "compatible_printers";
  const present = Object.hasOwn(profile.settings, key);
  const list = present ? profile.settings[key] : [];
  if (!Array.isArray(list) || list.length > MAX_COLLECTION_SIZE)
    throw new Error("Invalid compatible_printers list");
  for (const name of list) checkedName(name);
  const conditionKey = "compatible_printers_condition";
  const condition = Object.hasOwn(profile.settings, conditionKey)
    ? profile.settings[conditionKey] : "";
  if (typeof condition !== "string")
    throw new Error("Invalid compatible_printers_condition");
  // Native Preset.cpp tests string emptiness, not trimmed emptiness.
  // An explicit nonempty list shadows the condition branch. Retain the
  // inherited origin even for an explicitly cleared condition.
  const conditionPresent = condition.length !== 0;
  return {
    status: list.length ? (list.includes(printerName) ? "exact-list-match" : "exact-list-miss")
      : conditionPresent ? "condition-unresolved" : "no-explicit-list",
    source: present ? profile.sourceByKey[key] ?? null : null,
    conditionPresent,
    conditionSource: Object.hasOwn(profile.settings, conditionKey)
      ? profile.sourceByKey[conditionKey] ?? null : null,
    conditionRole: !conditionPresent ? "absent-or-empty"
      : list.length ? "shadowed-by-explicit-list" : "requires-native-evaluation",
    nativeCompatibilityVerified: false,
    usableForPrinting: false
  };
}

// Read-only witness for the direct-parent branch in pinned OrcaSlicer v2.5.0
// Preset.cpp (40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19).
// The caller must supply native-style identity metadata explicitly. A resolved
// inheritance chain alone cannot establish whether the active printer is system.
// Exclusions, default presets and condition execution remain outside this check.
export function inspectOrcaPrinterParentList(profile, identity) {
  if (!isObject(identity) || typeof identity.isSystem !== "boolean" ||
      typeof identity.parentName !== "string")
    throw new Error("Expected explicit Orca printer identity");
  checkedName(identity.name);
  if (identity.parentName !== "") checkedName(identity.parentName);
  const active = inspectOrcaExplicitPrinterList(profile, identity.name);
  const parentEligible = !identity.isSystem && identity.parentName !== "";
  const parentListMatch = parentEligible &&
    inspectOrcaExplicitPrinterList(profile, identity.parentName).status === "exact-list-match";
  return {
    activeListStatus: active.status,
    listSource: active.source,
    parentEligible,
    parentListMatch,
    nativeCompatibilityVerified: false,
    usableForPrinting: false
  };
}

// Read-only witness for the exclusion branch of pinned OrcaSlicer v2.5.0
// Preset.cpp (40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19), with the library
// name from PresetBundle.cpp. The native m_excluded_from is runtime metadata,
// NOT a JSON preset setting; null means no verified set was supplied.
// Unlike the positive parent list check, exclusion is not gated by is_system.
export function inspectOrcaLibraryPrinterExclusion(profile, identity, metadata) {
  if (!profile || !["filament","process"].includes(profile.type) ||
      !isObject(profile.settings) || !isObject(profile.sourceByKey))
    throw new Error("Expected resolved filament or process profile");
  if (!isObject(identity) || typeof identity.parentName !== "string")
    throw new Error("Expected explicit Orca printer identity");
  checkedName(identity.name);
  if (identity.parentName !== "") checkedName(identity.parentName);
  if (!isObject(metadata) || !Object.hasOwn(metadata,"vendorName") ||
      !Object.hasOwn(metadata,"excludedPrinters"))
    throw new Error("Expected explicit Orca exclusion metadata");
  const {vendorName,excludedPrinters} = metadata;
  if (vendorName !== null) checkedName(vendorName);
  if (excludedPrinters !== null) {
    if (!Array.isArray(excludedPrinters) || excludedPrinters.length > MAX_COLLECTION_SIZE)
      throw new Error("Invalid native exclusion list");
    for (const name of excludedPrinters) checkedName(name);
  }
  const applicable = profile.type === "filament" && vendorName === "OrcaFilamentLibrary";
  const known = excludedPrinters !== null;
  const activeMatch = applicable && known && excludedPrinters.includes(identity.name);
  const parentMatch = applicable && known && identity.parentName !== "" &&
    excludedPrinters.includes(identity.parentName);
  return {
    status: !applicable ? "not-applicable" : !known ? "exclusion-set-unavailable" :
      activeMatch || parentMatch ? "exclusion-match" : "no-exclusion-match",
    activeMatch, parentMatch,
    nativeCompatibilityVerified: false,
    usableForPrinting: false
  };
}

// Fresh-snapshot diagnostic of the alias shadowing rule in pinned v2.5.0
// Preset.cpp:4432-4464. Runtime aliases and vendor association must be
// supplied explicitly, not guessed from JSON file names or inheritance.
// Native mutates existing exclusion sets and resolves duplicate generic
// aliases by collection order. This witness instead refuses ambiguity and
// reports only candidate additions from the supplied snapshot.
export function inspectOrcaLibraryAliasExclusionCandidates(records, genericName) {
  checkedName(genericName);
  if (!Array.isArray(records) || !records.length || records.length > MAX_COLLECTION_SIZE)
    throw new Error("Invalid runtime filament snapshot");
  const seen = new Set();
  let listEntries = 0;
  for (const rec of records) {
    if (!isObject(rec) || !Object.hasOwn(rec,"vendorName") ||
        !Object.hasOwn(rec,"alias") || !Object.hasOwn(rec,"compatiblePrinters"))
      throw new Error("Expected explicit runtime filament metadata");
    checkedName(rec.name);
    if (seen.has(rec.name)) throw new Error("Duplicate runtime filament name");
    seen.add(rec.name);
    if (rec.vendorName !== null) checkedName(rec.vendorName);
    if (rec.alias !== "") checkedName(rec.alias);
    // null explicitly denotes a missing native ConfigOptionStrings.
    if (rec.compatiblePrinters !== null) {
      if (!Array.isArray(rec.compatiblePrinters) ||
          rec.compatiblePrinters.length > MAX_COLLECTION_SIZE)
        throw new Error("Invalid runtime compatible printer list");
      listEntries += rec.compatiblePrinters.length;
      if (listEntries > 65536) throw new Error("Runtime printer list budget exceeded");
      for (const name of rec.compatiblePrinters) checkedName(name);
    }
  }
  const target = records.find(rec=>rec.name===genericName);
  const generic = rec=>rec.vendorName==="OrcaFilamentLibrary" &&
    (rec.compatiblePrinters===null || rec.compatiblePrinters.length===0);
  const result = (status,candidatePrinters=[],contributingProfiles=[])=>({
    status,candidatePrinters,contributingProfiles,
    nativeExclusionSetVerified:false,nativeCompatibilityVerified:false,usableForPrinting:false
  });
  if (!target) throw new Error("Missing runtime generic filament");
  if (!generic(target)) return result("not-library-generic");
  if (target.alias==="" || records.filter(rec=>generic(rec) && rec.alias===target.alias).length!==1)
    return result("ambiguous-generic-alias");
  const contributors=records.filter(rec=>rec.vendorName!==null &&
    rec.alias===target.alias && rec.compatiblePrinters!==null && rec.compatiblePrinters.length>0);
  const candidates=new Set();
  for (const rec of contributors)
    for (const printer of rec.compatiblePrinters) candidates.add(printer);
  return result("snapshot-candidates",[...candidates].sort(),contributors.map(rec=>rec.name).sort());
}

// Read-only witness of the alias step in pinned PresetBundle.cpp:7934-7943,
// 8016-8019. The caller supplies the effective config alias (null for absent)
// after native-like inheritance/includes; this does not install a preset.
// Restrict fallback to ASCII names so Boost's locale whitespace rules are
// not approximated for non-ASCII names. Never normalize an explicit alias.
export function inspectOrcaVendorAlias(name, effectiveAlias) {
  checkedName(name);
  if (effectiveAlias !== null && (typeof effectiveAlias !== "string" ||
      effectiveAlias.length > 160))
    throw new Error("Invalid effective vendor alias");
  const result = (alias,source)=>({alias,source,nativeAliasVerified:false,usableForPrinting:false});
  if (effectiveAlias !== null && effectiveAlias !== "")
    return result(effectiveAlias,"explicit-effective-config");
  if (!/^[\x20-\x7e\t\r\n\v\f]+$/.test(name))
    return result(null,"fallback-locale-unresolved");
  const at=name.indexOf("@");
  if (at!==-1) {
    const prefix=name.slice(0,at).replace(/[ \t\r\n\v\f]+$/,"");
    if (prefix!=="") return result(prefix,"name-prefix");
  }
  return result(name,"full-name-fallback");
}
