// Multi-vendor Orca profile catalog. Keep vendor namespaces separate: common
// preset names may recur across vendors and must never be merged implicitly.
import {extractVendorProfileRecords} from "./orca-vendor-index.mjs";
import {inspectOrcaVendorAlias} from "./orca-full-profile.mjs";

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

// Source: pinned v2.5.0 PresetBundle.cpp, resolve_vendor_preset:
// local config maps take precedence over the explicitly supplied library.
// This is a bounded catalog lookup, not native installation or include evaluation.
function effectiveFilamentField(catalog,vendor,record,key,label) {
  function familyOf(source) {
    const family=new Map();
    for(const item of source.records||[]) {
      if(item.type!=="filament")continue;
      if(family.has(item.name))throw new Error("Duplicate vendor filament: "+item.name);
      family.set(item.name,item);
    }
    return family;
  }
  const libraries=catalog.vendors.filter(v=>v.name==="OrcaFilamentLibrary");
  if(libraries.length>1)throw new Error("Duplicate Orca vendor: OrcaFilamentLibrary");
  const library=libraries[0];
  let scope=vendor,family=familyOf(scope),current=record;
  const visited=new Set();
  let found=false,value;
  for(let depth=0;depth<=20;depth++) {
    const identity=JSON.stringify([scope.name,current.name]);
    if(visited.has(identity))throw new Error("Filament "+label+" inheritance cycle: "+current.name);
    visited.add(identity);
    // Native resolve_vendor_preset must resolve the parent before applying
    // the leaf's own config. Keep nearest-field precedence, but do not let
    // an explicit field hide a missing, cyclic or malformed ancestor.
    if(!found&&Object.hasOwn(current,key)) {
      found=true;
      value=current[key];
    }
    if(!found&&Object.hasOwn(current,"includes") &&
       (!Array.isArray(current.includes)||current.includes.length!==0))
      throw new Error("Unresolved filament "+label+" includes: "+current.name);
    if(current.inherits==null||current.inherits==="")return value;
    if(typeof current.inherits!=="string")throw new Error("Invalid vendor filament ancestor");
    let parent=family.get(current.inherits);
    if(!parent&&library&&scope!==library) {
      scope=library;
      family=familyOf(scope);
      parent=family.get(current.inherits);
    }
    if(!parent)throw new Error("Missing vendor filament ancestor: "+current.inherits);
    current=parent;
  }
  throw new Error("Filament "+label+" inheritance too deep");
}

function aliasOf(catalog,vendor,record) {
  const value=effectiveFilamentField(catalog,vendor,record,"alias","alias");
  if(value!==undefined&&typeof value!=="string")throw new Error("Invalid effective vendor alias");
  return inspectOrcaVendorAlias(record.name,value??null).alias;
}

// Pinned v2.5.0 PlaceholderParser.cpp: equality binds tighter than AND,
// which binds tighter than OR. Only exact preset-name comparisons and
// symbolic and keyword logical operators, bounded grouping and negated boolean groups
// are admitted here; parse every term even
// when a previous result is decisive. No evaluation of arbitrary code.
function evaluatePrinterCondition(condition,printerVariant,name) {
  const reject=()=>{throw new Error("Unresolved filament printer condition: "+name);};
  if(condition.length>4096||/[\r\n]/.test(condition))reject();
  const term=/[ \t]*printer_preset[ \t]*(==|!=|<>)[ \t]*"([\x20-\x21\x23-\x5b\x5d-\x7e]{1,160})"[ \t]*/y;
  // Match the native grouping precedence, with a separate nesting limit.
  const MAX_DEPTH=8;
  let pos=0,count=0;
  function skipSpace() {
    while(condition[pos]===" "||condition[pos]==="\t")pos++;
  }
  function take(token) {
    skipSpace();
    if(!condition.startsWith(token,pos))return false;
    pos+=token.length;
    return true;
  }
  // Native kw[...] matches complete identifier-like keywords. Do not
  // consume a prefix of an unsupported identifier, e.g. "notable".
  function takeKeyword(word) {
    skipSpace();
    if(!condition.startsWith(word,pos)||
       /[A-Za-z0-9_]/.test(condition[pos+word.length]||""))return false;
    pos+=word.length;
    return true;
  }
  function atom(depth) {
    // Native ! binds to a unary operand, not to an unparenthesized
    // string comparison. Admit only explicitly grouped boolean operands.
    let negations=0;
    while(take("!")||takeKeyword("not")) {
      if(++negations+depth>=MAX_DEPTH)reject();
    }
    if(take("(")) {
      if(depth+negations>=MAX_DEPTH)reject();
      const value=orExpr(depth+negations+1);
      if(!take(")"))reject();
      return negations%2===0?value:!value;
    }
    if(negations)reject();
    if(++count>16)reject();
    term.lastIndex=pos;
    const m=term.exec(condition);
    if(!m)reject();
    pos=term.lastIndex;
    const equal=printerVariant===m[2];
    return m[1]==="=="?equal:!equal;
  }
  function andExpr(depth) {
    let value=atom(depth);
    while(take("&&")||takeKeyword("and")) {
      const rhs=atom(depth); // Always parse even when value is false.
      value=value&&rhs;
    }
    return value;
  }
  function orExpr(depth) {
    let value=andExpr(depth);
    while(take("||")||takeKeyword("or")) {
      const rhs=andExpr(depth); // Always parse even when value is true.
      value=value||rhs;
    }
    return value;
  }
  const result=orExpr(0);
  skipSpace();
  if(pos!==condition.length)reject();
  return result;
}

// Explicit [] overrides an ancestor. Never assume unknown lists are matches.
function compatibleWith(catalog,vendor,record,printerVariant,globalFallback) {
  const values=effectiveFilamentField(catalog,vendor,record,"compatible_printers","compatibility");
  if(values!==undefined&&(!Array.isArray(values)||values.length>1024||
     values.some(v=>typeof v!=="string"||!v.trim()||v.length>160)||
     new Set(values).size!==values.length))
    throw new Error("Invalid inherited compatible_printers: "+record.name);
  // Pinned v2.5.0 Preset.cpp, is_compatible_with_printer: only a
  // nonempty explicit list takes precedence over the condition. This
  // restricted selector supports exact printer_preset comparisons, && / ||,
  // keyword equivalents, <> inequality, grouping and negation of boolean groups;
  // other native config variables and expression forms remain unresolved.
  // Never silently fall back to @System if a conditional candidate may match.
  if(values?.length)return values.includes(printerVariant);
  const condition=effectiveFilamentField(catalog,vendor,record,
    "compatible_printers_condition","compatibility condition");
  if(condition!==undefined&&typeof condition!=="string")
    throw new Error("Invalid inherited compatible_printers_condition: "+record.name);
  if(condition) {
    return evaluatePrinterCondition(condition,printerVariant,record.name);
  }
  // An unconstrained library @System entry may serve as fallback. Keep
  // the existing restricted policy for non-global entries; this is not a
  // general implementation of native printer compatibility.
  return globalFallback;
}
// Orca's global filament library is a separate bundle. A vendor-specific
// preset may replace a global preset with the same alias for compatible
// printer variants; otherwise the global preset remains the fallback.
export function selectOrcaFilamentPreset(catalog,filamentAlias,printerVariant) {
  if(!catalog||!Array.isArray(catalog.vendors)||typeof filamentAlias!=="string"||
     !filamentAlias.trim()||typeof printerVariant!=="string"||!printerVariant.trim())
    throw new Error("Invalid filament selection context");
  const matches=[];
  for(const vendor of catalog.vendors) {
    for(const record of vendor.records||[]) {
      if(record.type!=="filament")continue;
      // Pinned v2.5.0 PresetBundle.cpp: config-only non-Template entries
      // are retained for inheritance but are not instantiated as presets.
      // This is the entry's own flag, not an inherited configuration value.
      if(vendor.name!=="Template"&&record.instantiation==="false")continue;
      const alias=aliasOf(catalog,vendor,record);
      if(alias===null)throw new Error("Unresolved filament alias locale: "+record.name);
      if(alias!==filamentAlias)continue;
      const global=vendor.name==="OrcaFilamentLibrary"&&record.name.endsWith("@System");
      const compatible=compatibleWith(catalog,vendor,record,printerVariant,global);
      // A global name does not override an explicit incompatible list.
      if(compatible)matches.push({vendor:vendor.name,name:record.name,record,global,compatible});
    }
  }
  const specific=matches.filter(x=>!x.global&&x.compatible);
  if(specific.length>1)throw new Error("Ambiguous printer-specific filament preset: "+filamentAlias);
  if(specific.length===1)return {...specific[0],selectionReason:"printer-specific alias override"};
  const global=matches.filter(x=>x.global);
  if(global.length!==1)throw new Error(global.length?"Ambiguous global filament preset":"No compatible filament preset: "+filamentAlias);
  return {...global[0],selectionReason:"global @System fallback"};
}
