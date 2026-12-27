// Read-only, source-pinned full-vs-restricted preset coverage audit.
// This is an inventory of forwarded option keys, NOT validation of equivalent
// PrintConfig behavior, native/WASM G-code equality or printer readiness.
import {readFileSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

const FAMILIES=Object.freeze(["machine","process","filament"]);

// Pinned v2.5.0 ConfigBase::load_from_json (Config.cpp) handles these
// exact record fields before the PrintConfig deserialization branch.
// Classification is informational: metadata can affect preset identity,
// selection and generated headers; it must not be silently discarded.
const RECORD_METADATA=new Set(["version","from","setting_id","filament_id",
  "instantiation","description"]);
const PRINTER_SELECTION=new Set(["compatible_printers","compatible_printers_condition"]);
// Pinned v2.5.0 PrintConfig.cpp L6545–6654 declares the process options.
// Four similarly named keys occur in the shipped filament library but their
// engine mapping is not established. Keep both families as unresolved gaps;
// absence from a preset is NOT evidence of the engine default being applied.
const SCARF_PROCESS_OPTIONS=new Set(["seam_slope_type","seam_slope_conditional",
  "scarf_angle_threshold","scarf_overhang_threshold","scarf_joint_speed",
  "scarf_joint_flow_ratio","seam_slope_start_height","seam_slope_entire_loop",
  "seam_slope_min_length","seam_slope_steps","seam_slope_inner_walls"]);
const UNVERIFIED_FILAMENT_SCARF_OPTIONS=new Set(["filament_scarf_seam_type",
  "filament_scarf_height","filament_scarf_gap","filament_scarf_length"]);
// Pinned Preset.cpp machine/filament option lists and PrintConfig.cpp
// declarations. Exact names and families only; never classify arbitrary *_gcode.
const CUSTOM_GCODE_HOOKS={
  machine:new Set(["file_start_gcode","machine_start_gcode","machine_end_gcode",
    "before_layer_change_gcode","printing_by_object_gcode","layer_change_gcode",
    "time_lapse_gcode","wrapping_detection_gcode","change_filament_gcode",
    "change_extrusion_role_gcode"]),
  process:new Set(),
  filament:new Set(["filament_start_gcode","filament_end_gcode","filament_change_extrusion_role_gcode"])
};
function customGcodePresence(kind,value) {
  // Only the source-declared shapes are recognized. Nonempty includes comments
  // and placeholders; this is not proof that a hook executes or emits motion.
  const slots=kind==="machine" && typeof value==="string" ? [value] :
    kind==="filament" && Array.isArray(value) && value.length>0 &&
      value.every(v=>typeof v==="string") ? value : null;
  if(!slots)return "unrecognized-shape";
  return slots.some(v=>v.trim().length>0) ? "nonempty" : "blank";
}
function missingKeyRole(kind,key) {
  if(RECORD_METADATA.has(key)) return "preset-record-metadata";
  // Preset.cpp is_compatible_with_printer evaluates these fields for
  // process/filament selection; they remain important compatibility gates.
  if(kind!=="machine" && PRINTER_SELECTION.has(key)) return "printer-compatibility";
  if(CUSTOM_GCODE_HOOKS[kind].has(key)) return "custom-gcode-hook";
  if(kind==="process" && SCARF_PROCESS_OPTIONS.has(key)) return "scarf-process-option";
  if(kind==="filament" && UNVERIFIED_FILAMENT_SCARF_OPTIONS.has(key))
    return "unverified-filament-scarf-option";
  return "unclassified";
}
function partitionMissingKeys(kind,keys) {
  const groups={"preset-record-metadata":[],"printer-compatibility":[],"custom-gcode-hook":[],
    "scarf-process-option":[],"unverified-filament-scarf-option":[],"unclassified":[]};
  for(const key of keys) groups[missingKeyRole(kind,key)].push(key);
  return groups;
}

// These hints identify *syntax* transformations only, not equivalent effective
// PrintConfig values or evidence that the WASM engine applied either option.
// Never infer that an arbitrary one-element array or a percent speed is safe
// to collapse: these two conversions are explicitly made by the local bridge.
function rawRepresentationHint(kind,key,native,restricted,nativeProfile,restrictedProfile) {
  // Pinned PrintConfig.cpp handle_legacy, 9924–9937. Only the two exact
  // aliases admitted by the restricted bridge with explicit ironing OFF.
  // Preserve raw differences and do not infer enabled ironing equivalence.
  if(kind==="process" && nativeProfile.ironing_type==="no ironing" &&
      restrictedProfile.ironing_type==="no ironing"){
    if(key==="ironing_angle" && native==="-1" && restricted==="0")
      return "legacy-disabled-ironing-angle";
    if(key==="ironing_pattern" && native==="zig-zag" && restricted==="rectilinear")
      return "legacy-disabled-ironing-pattern";
  }
  const numeric = value => (typeof value === "string" &&
    /^\d+(?:\.\d+)?$/.test(value.trim())) ||
    (typeof value === "number" && Number.isFinite(value));
  if(kind === "machine" && key === "nozzle_diameter" &&
      Array.isArray(native) && native.length === 1 && numeric(native[0]) &&
      numeric(restricted) && Number(native[0]) === Number(restricted))
    return "single-nozzle-vector-to-scalar";
  // Explicitly supported single-tool machine coFloats, not a general
  // scalar-to-vector equivalence rule. Keep raw differences in the audit.
  const machineVectors={retraction_length:[0,10],retraction_speed:[1,100],
    deretraction_speed:[0,100],retraction_minimum_travel:[0,100],z_hop:[0,5],
    travel_slope:[1,90],retract_lift_above:[0,1000],retract_lift_below:[0,1000],wipe_distance:[0,20],retract_restart_extra:[0,2]};
  if(kind==="machine" && Object.hasOwn(machineVectors,key) &&
      numeric(native) && Number(native)>=machineVectors[key][0] &&
      Number(native)<=machineVectors[key][1] && Array.isArray(restricted) &&
      restricted.length===1 && restricted[0]===String(Number(native)))
    return "single-machine-retraction-scalar-to-vector";
  // Pinned coBools and coPercents: only exact serialized tokens and the
  // explicit local one-slot conversion; do not infer combined clamp semantics.
  if(kind==="machine" && Array.isArray(restricted) && restricted.length===1){
    if(key==="wipe" && (native==="0"||native==="1") && restricted[0]===native)
      return "single-machine-wipe-bool-scalar-to-vector";
    if(key==="retract_when_changing_layer" && (native==="0"||native==="1") && restricted[0]===native)
      return "single-machine-layer-change-bool-scalar-to-vector";
    if((key==="retract_before_wipe"||key==="retract_after_wipe") &&
        typeof native==="string" && /^\d+(?:\.\d+)?%$/.test(native) &&
        Number(native.slice(0,-1))<=100 &&
        restricted[0]===String(Number(native.slice(0,-1)))+"%")
      return "single-machine-wipe-percent-scalar-to-vector";
  }
  // Pinned coEnum machine lift mode; only exact, single-slot native tokens.
  if(kind==="machine" && key==="z_hop_types" &&
      ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift"].includes(native) &&
      Array.isArray(restricted) && restricted.length===1 && restricted[0]===native)
    return "single-machine-lift-enum-scalar-to-vector";
  // Pinned PrintConfig.cpp handle_legacy (9889–9894). Do not classify
  // native numeric/boolean values, whitespace, or changed canonical enums.
  if(kind==="process" && key==="enable_arc_fitting" && typeof native==="string"){
    const old=native.toLowerCase();
    const normalized=old==="0"||old==="false"?"disabled":old==="1"||old==="true"?"enabled":null;
    if(normalized!==null && restricted===normalized)
      return "legacy-arc-fitting-string-to-enum";
  }
  // The restricted one-filament PLA bridge accepts these explicit single-slot
  // native arrays, but only these exact fields and this verified PLA material.
  if(kind === "filament" && key === "filament_type" &&
      Array.isArray(native) && native.length === 1 &&
      native[0] === "PLA" && restricted === "PLA")
    return "single-PLA-vector-to-scalar";
  if(kind === "filament" && key === "nozzle_temperature" &&
      Array.isArray(native) && native.length === 1 && numeric(native[0]) &&
      numeric(restricted) && Number(native[0]) === Number(restricted) &&
      Number(restricted) >= 160 && Number(restricted) <= 290)
    return "single-nozzle-temperature-vector-to-scalar";
  if(kind === "process" && key === "sparse_infill_density" &&
      typeof native === "string" && /^\d+(?:\.\d+)?%$/.test(native.trim()) &&
      numeric(restricted) && Number(native.trim().slice(0,-1)) === Number(restricted))
    return "density-percent-token-to-numeric";
  // Pinned v2.5.0 PrintConfig.cpp: six coFloats and three
  // coFloatsOrPercents. Independently check the exact restricted one-slot
  // serialization, not the resolved acceleration or an arbitrary vector.
  if(kind==="process" && Array.isArray(restricted) && restricted.length===1 &&
      Object.hasOwn(restricted,0) && typeof restricted[0]==="string"){
    const absolute=["default_acceleration","travel_acceleration","initial_layer_acceleration",
      "outer_wall_acceleration","inner_wall_acceleration","top_surface_acceleration"].includes(key);
    const relative=["bridge_acceleration","sparse_infill_acceleration",
      "internal_solid_infill_acceleration"].includes(key);
    if((absolute||relative) && (typeof native==="string"||typeof native==="number")){
      const match=/^(\d+(?:\.\d+)?)(%?)$/.exec(String(native));
      if(match && match[0]===String(native) && (!match[2]||relative)){
        const n=Number(match[1]);
        // Same local diagnostic bounds as the bridge; not machine limits.
        if(Number.isFinite(n) && n<=(match[2]?200:20000) &&
            restricted[0]===String(n)+match[2])
          return "single-process-acceleration-scalar-to-nozzle-vector";
      }
    }
  }
  // Only the complete pinned CR-10 source tuple admitted by PR #879.
  // Preserve zero and percent tokens verbatim; this is a wire-shape hint,
  // not a claim about effective speed, native path parity or other tuples.
  const pinnedOverhang={enable_overhang_speed:"1",overhang_1_4_speed:"0",
    overhang_2_4_speed:"50%",overhang_3_4_speed:"30%",overhang_4_4_speed:"10%"};
  if(kind==="process" && Object.hasOwn(pinnedOverhang,key) &&
      Object.entries(pinnedOverhang).every(([k,v])=>
        Object.hasOwn(nativeProfile,k) && nativeProfile[k]===v &&
        Object.hasOwn(restrictedProfile,k) && Array.isArray(restrictedProfile[k]) &&
        restrictedProfile[k].length===1 && Object.hasOwn(restrictedProfile[k],0) &&
        restrictedProfile[k][0]===v))
    return "pinned-overhang-tuple-scalar-to-nozzle-vector";
  // Independent exact process jerk syntax only; not firmware equivalence.
  if(kind==="process" && Array.isArray(restricted) && restricted.length===1 &&
      Object.hasOwn(restricted,0) && typeof restricted[0]==="string"){
    const absolute=["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk"].includes(key);
    const relative=key==="initial_layer_travel_jerk";
    if((absolute||relative) && (typeof native==="string"||typeof native==="number")){
      const match=/^(\d+(?:\.\d+)?)(%?)$/.exec(String(native));
      if(match && match[0]===String(native) && (!match[2]||relative)){
        const n=Number(match[1]);
        if(Number.isFinite(n) && n<=(match[2]?200:100) && restricted[0]===String(n)+match[2])
          return "single-process-jerk-scalar-to-nozzle-vector";
      }
    }
  }
  // Independent syntax-only witness for two pinned nullable nozzle vectors.
  if(kind==="process" && ["small_perimeter_speed","small_perimeter_threshold"].includes(key) &&
      Array.isArray(restricted) && restricted.length===1 && Object.hasOwn(restricted,0) &&
      (typeof native==="string"||typeof native==="number")){
    const token=String(native),match=/^(\d+(?:\.\d+)?)(%?)$/.exec(token);
    const speed=key==="small_perimeter_speed";
    if(match && match[0]===token && (speed||!match[2])){
      const n=Number(match[1]);
      if(Number.isFinite(n) && n>=(speed?1:0) && n<=(speed?(match[2]?100:12):20) &&
          Number(n.toFixed(3))===n && restricted[0]===String(n)+match[2])
        return "single-process-small-perimeter-scalar-to-nozzle-vector";
    }
  }
  // Pinned top surface flow is a nullable coFloats option, serialized as
  // one scalar token in the CR-10 preset. The restricted parser emits a
  // one-slot string array; only the explicit positive local range is covered.
  // This is not a general scalar-to-vector rule or a nullable/default rule.
  if(kind === "process" && key === "top_solid_infill_flow_ratio" &&
      numeric(native) && Array.isArray(restricted) && restricted.length === 1 &&
      typeof restricted[0] === "string" && numeric(restricted[0]) &&
      Number(native) >= 0.1 && Number(native) <= 2 &&
      restricted[0] === String(Number(native)))
    return "single-top-flow-scalar-to-nozzle-vector";
  return null;
}
// Pinned PrintConfig.cpp printer_options_with_variant_2. Inspect only
// source token shape; do not select a mode, extruder, or effective limit.
const MACHINE_LIMIT_VARIANTS=new Set([
  ...["x","y","z","e"].flatMap(axis=>["speed","acceleration","jerk"].map(kind=>"machine_max_"+kind+"_"+axis)),
  "machine_max_acceleration_extruding","machine_max_acceleration_retracting",
  "machine_max_acceleration_travel","machine_max_junction_deviation"
]);
function machineLimitShape(value) {
  const numberToken=v=>typeof v==="string" && v.length<=32 &&
    /^\d+(?:\.\d+)?$/.test(v) && !/\s/.test(v) && Number.isFinite(Number(v));
  if(!Array.isArray(value)||value.length<1||value.length>16||
      Array.from(value).some(v=>typeof v!=="string"||v.length>65))
    return "unrecognized-shape";
  if(value.every(numberToken))return "flat-numeric-vector";
  const pairs=value.map(v=>v.split(","));
  if(!pairs.every(p=>p.length===2&&p.every(numberToken)))return "unrecognized-shape";
  // Equality here is lexical; it is not an effective native configuration.
  if(pairs.length===1)return "single-pair-row";
  const repeated=pairs.every(p=>p[0]===pairs[0][0]&&p[1]===pairs[0][1]);
  const distinct=pairs.some(p=>p[0]!==p[1]);
  return repeated ? (distinct?"repeated-pairs-distinct-slots":"repeated-pairs-equal-slots") :
    "nonidentical-pair-rows";
}

function valueShape(value) {
  if(Array.isArray(value)) return "array(" + value.length + ")";
  if(value === null) return "null";
  return typeof value;
}

// Independently audit the exact source-pinned pair (Print.cpp relative-E
// validation); matching keys alone do not establish a valid combination.
// Only booleans leave this audit, never the executable hook text.
function auditPinnedRelativeEResetPair(native, restricted) {
  const template=";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n";
  const exact=profile=>profile.use_relative_e_distances==="1" &&
    profile.before_layer_change_gcode===template;
  const source_exact_pair=exact(native);
  const restricted_exact_pair=exact(restricted.settings);
  const restricted_legacy_marlin_context=restricted.settings.gcode_flavor==="marlin" &&
    restricted.settings.emit_machine_limits_to_gcode==="1";
  const unsupported=restricted.unsupported??[];
  const restricted_pair_conflict_free=Array.isArray(unsupported) &&
    !["use_relative_e_distances","before_layer_change_gcode","gcode_flavor",
      "emit_machine_limits_to_gcode"].some(key=>unsupported.includes(key));
  return {source_exact_pair,restricted_exact_pair,restricted_legacy_marlin_context,
    restricted_pair_conflict_free,exact_pair_preserved:source_exact_pair &&
      restricted_exact_pair && restricted_legacy_marlin_context && restricted_pair_conflict_free};
}

 // The pinned CR-10 explicitly uses host E-axis retract/recovery rather than
 // firmware G10/G11 (GCodeWriter.cpp). Omission is not explicit preservation.
 function auditPinnedFirmwareRetractionOff(native, restricted) {
   const key="use_firmware_retraction";
   const source_explicit_off=Object.hasOwn(native,key)&&native[key]==="0";
   const restricted_explicit_off=Object.hasOwn(restricted.settings,key)&&restricted.settings[key]==="0";
   const restricted_conflict_free=Array.isArray(restricted.unsupported)&&
     !restricted.unsupported.includes(key);
   const relative_e_pair_preserved=auditPinnedRelativeEResetPair(native,restricted).exact_pair_preserved;
   return {source_explicit_off,restricted_explicit_off,restricted_conflict_free,
     relative_e_pair_preserved,exact_combination_preserved:source_explicit_off&&
       restricted_explicit_off&&restricted_conflict_free&&relative_e_pair_preserved};
 }

// Pinned PrintConfig.cpp:5455–5472: coFloats, two zero defaults.
 // The actual source uses a scalar comma-delimited token for each setting.
 // Do not treat omission, arrays, other zero spellings or nonzero floors as
 // preservation of that exact source wire (even if native might parse them).
function auditPinnedZeroMinimumFeedrates(native, restricted) {
  const keys=["machine_min_extruding_rate","machine_min_travel_rate"];
  const exact=profile=>keys.every(key=>Object.hasOwn(profile,key)&&profile[key]==="0,0");
  const source_exact_pair=exact(native);
  const restricted_exact_pair=exact(restricted.settings);
  const restricted_conflict_free=Array.isArray(restricted.unsupported)&&
    !keys.some(key=>restricted.unsupported.includes(key));
  return {source_exact_pair,restricted_exact_pair,restricted_conflict_free,
    exact_pair_preserved:source_exact_pair&&restricted_exact_pair&&restricted_conflict_free};
}

// Pinned PrintConfig.cpp:7306–7315: coFloat with zero default.
 // Independently require the exact source wire, not just an equivalent default.
function auditPinnedZeroZOffset(native, restricted) {
  const key="z_offset";
  const source_explicit_zero=Object.hasOwn(native,key)&&native[key]==="0";
  const restricted_explicit_zero=Object.hasOwn(restricted.settings,key)&&restricted.settings[key]==="0";
  const restricted_conflict_free=Array.isArray(restricted.unsupported)&&
    !restricted.unsupported.includes(key);
  return {source_explicit_zero,restricted_explicit_zero,restricted_conflict_free,
    exact_zero_preserved:source_explicit_zero&&restricted_explicit_zero&&restricted_conflict_free};
}

export function auditProfileCoverage(full, restricted) {
  const families=Object.create(null);
  let fullCount=0, forwardedCount=0, missingCount=0, changedValueCount=0;
  let recognizedSyntaxCount=0, unexplainedCount=0;
  for(const kind of FAMILIES) {
    const native=full?.[kind];
    const wasm=restricted?.[kind]?.settings;
    if(!native || typeof native!=="object" || Array.isArray(native) ||
       !wasm || typeof wasm!=="object" || Array.isArray(wasm))
      throw new Error("Missing resolved native or restricted "+kind+" profile");
    const nativeKeys=Object.keys(native).filter(k=>k!=="type" && k!=="name").sort();
    const wasmKeys=Object.keys(wasm).sort();
    if(!nativeKeys.length || !wasmKeys.length)
      throw new Error("Empty native or restricted "+kind+" settings");
    const nativeSet=new Set(nativeKeys), wasmSet=new Set(wasmKeys);
    const notForwarded=nativeKeys.filter(k=>!wasmSet.has(k));
    const missingRoles=partitionMissingKeys(kind,notForwarded);
    const missingHooks=missingRoles["custom-gcode-hook"].map(key=>({key,
      presence:customGcodePresence(kind,native[key])}));
    const derived=wasmKeys.filter(k=>!nativeSet.has(k));
    const overlapping=wasmKeys.filter(k=>nativeSet.has(k));
    // Raw differences can be legitimate scalar/vector and percent conversions.
    // Such conversions require independent semantic verification.
    const transformed=overlapping.filter(k=>JSON.stringify(native[k])!==JSON.stringify(wasm[k]));
    const differences=transformed.map(key=>{
      const hint=rawRepresentationHint(kind,key,native[key],wasm[key],native,wasm);
      return {key,native_shape:valueShape(native[key]),restricted_shape:valueShape(wasm[key]),
        syntax_only_hint:hint??"unexplained"};
    });
    recognizedSyntaxCount+=differences.filter(item=>item.syntax_only_hint!=="unexplained").length;
    unexplainedCount+=differences.filter(item=>item.syntax_only_hint==="unexplained").length;
    families[kind]={native_option_count:nativeKeys.length,
      restricted_option_count:wasmKeys.length,
      overlapping_option_count:overlapping.length,
      not_forwarded_count:notForwarded.length,
      not_forwarded_keys:notForwarded,
      not_forwarded_keys_by_role:missingRoles,
      not_forwarded_custom_gcode_hooks:missingHooks,
      not_forwarded_machine_limit_variants:kind==="machine" ? notForwarded.filter(k=>MACHINE_LIMIT_VARIANTS.has(k)).map(key=>({key,shape:machineLimitShape(native[key])})) : [],
      // Inspect the already-forwarded machine limits as well as missing ones.
      // Exact raw JSON identity is not a statement about native mode selection.
      forwarded_machine_limit_variants:kind==="machine" ? overlapping.filter(k=>MACHINE_LIMIT_VARIANTS.has(k)).map(key=>{
        const source_shape=machineLimitShape(native[key]), restricted_shape=machineLimitShape(wasm[key]);
        return {key,source_shape,restricted_shape,exact_recognized_wire_match:
          source_shape!=="unrecognized-shape" && source_shape===restricted_shape &&
          JSON.stringify(native[key])===JSON.stringify(wasm[key])};
      }) : [],
      restricted_only_keys:derived,
      raw_value_differences_requiring_review:transformed,
      raw_value_difference_shapes:differences,
      recognized_syntax_only_count:differences.filter(item=>item.syntax_only_hint!=="unexplained").length,
      unexplained_raw_value_difference_count:differences.filter(item=>item.syntax_only_hint==="unexplained").length};
    fullCount+=nativeKeys.length;
    forwardedCount+=overlapping.length;
    missingCount+=notForwarded.length;
    changedValueCount+=transformed.length;
  }
  return {
    scope:"source-pinned full native preset vs restricted localhost WASM option bridge",
    native_vs_wasm_gcode_compared:false,
    full_profile_parity_established:false,
    print_ready:false,
    total_native_option_count:fullCount,
    overlapping_option_count:forwardedCount,
    total_not_forwarded_count:missingCount,
    overlapping_raw_value_differences:changedValueCount,
    recognized_syntax_only_count:recognizedSyntaxCount,
    unexplained_raw_value_difference_count:unexplainedCount,
    families,
    pinned_relative_e_reset_pair:auditPinnedRelativeEResetPair(full.machine,restricted.machine),
    pinned_firmware_retraction_off:auditPinnedFirmwareRetractionOff(full.machine,restricted.machine),
    pinned_zero_minimum_feedrates:auditPinnedZeroMinimumFeedrates(full.machine,restricted.machine),
    pinned_zero_z_offset:auditPinnedZeroZOffset(full.machine,restricted.machine),
    note:"Key overlap and recognized syntax-only conversions do not prove semantic option equivalence or WASM application. Missing options and value discrepancies block a full-profile parity claim. Missing-key roles are informational; unclassified keys require review and metadata/compatibility are not presumed behaviorally irrelevant."
  };
}

async function main() {
  const [,,crealityPath,filamentPath,reportPath]=process.argv;
  if(!crealityPath||!filamentPath||!reportPath) throw new Error(
    "Usage: node scripts/audit-native-wasm-profile-gap.mjs creality-fixture.json filament-fixture.json report.json");
  const {buildNativeSettings,PIN}=await import("./prepare-native-v250-presets.mjs");
  const {extractVendorProfileRecords}=await import("./orca-vendor-index.mjs");
  const {resolveOrcaProfileCollection}=await import("./orca-profile-collection.mjs");
  const creality=JSON.parse(readFileSync(crealityPath,"utf8"));
  const library=JSON.parse(readFileSync(filamentPath,"utf8"));
  const native=buildNativeSettings(creality,library);
  const selected={
    machine:"Creality CR-10 0.4 nozzle",
    process:"0.20mm Standard @Creality CR-10 0.4 nozzle",
    filament:"Generic PLA @System"
  };
  const records=[...extractVendorProfileRecords(creality.vendor_index,creality.files).records,
    ...extractVendorProfileRecords(library.vendor_index,library.files).records];
  const restricted=resolveOrcaProfileCollection(records,selected);
  const report={upstream_commit:PIN,selected_profiles:selected,
    ...auditProfileCoverage(native.output,restricted)};
  for(const kind of FAMILIES) {
    if(report.families[kind].native_option_count<30 ||
       report.families[kind].overlapping_option_count<1 ||
       report.families[kind].not_forwarded_count<1)
      throw new Error("Pinned "+kind+" fixture lacks expected nontrivial coverage gap");
  }
  // This CLI is deliberately pinned to the real CR-10 fixture. Verify the
  // observed child shape without printing its values or selecting a slot.
  const limitShapes=Object.keys(native.output.machine).filter(k=>MACHINE_LIMIT_VARIANTS.has(k))
    .map(key=>({key,shape:machineLimitShape(native.output.machine[key])}));
  const expectedDistinct=new Set(["machine_max_acceleration_retracting","machine_max_jerk_x",
    "machine_max_jerk_y","machine_max_speed_e"]);
  if(limitShapes.length!==15||limitShapes.some(({key,shape})=>
      shape!==(expectedDistinct.has(key)?"repeated-pairs-distinct-slots":"repeated-pairs-equal-slots")))
    throw new Error("Pinned CR-10 machine-limit shape changed; review native variant handling");
  // The three pinned CR-10 process records omit all 11 defined scarf options;
  // the three pinned Generic PLA records resolve four similarly named fields.
  // Preserve the distinction: do not fabricate default values or map names.
  if([...SCARF_PROCESS_OPTIONS].some(key=>Object.hasOwn(native.output.process,key)||
      Object.hasOwn(restricted.process.settings,key)) ||
      [...UNVERIFIED_FILAMENT_SCARF_OPTIONS].some(key=>!Object.hasOwn(native.output.filament,key)||
        Object.hasOwn(restricted.filament.settings,key)) ||
      report.families.filament.not_forwarded_keys_by_role["unverified-filament-scarf-option"].length!==4)
    throw new Error("Pinned scarf option omission/forwarding boundary changed");
  console.log("PASS: pinned CR-10 process scarf options absent; four PLA scarf keys remain unforwarded, mapping unverified");
  // Independently gate the current pinned CR-10 source-to-restricted boundary.
  // All 15 present limits must retain both normal/silent slots and both rows;
  // missing junction deviation remains absent, never an invented default.
  const forwardedLimits=report.families.machine.forwarded_machine_limit_variants;
  if(forwardedLimits.length!==15 || forwardedLimits.some(v=>!v.exact_recognized_wire_match) ||
      report.families.machine.not_forwarded_machine_limit_variants.length!==0 ||
      Object.hasOwn(restricted.machine.settings,"machine_max_junction_deviation"))
    throw new Error("Pinned CR-10 machine-limit wire preservation changed");
  console.log("PASS: 15 pinned CR-10 machine-limit arrays retained verbatim; no junction deviation synthesized (not mode or G-code parity)");
  if(!report.pinned_relative_e_reset_pair.exact_pair_preserved)
    throw new Error("Pinned CR-10 relative E reset pair or restricted legacy Marlin context changed");
  console.log("PASS: exact pinned CR-10 relative E/reset pair retained (wire-only, not G-code parity)");
  if(!report.pinned_firmware_retraction_off.exact_combination_preserved)
    throw new Error("Pinned CR-10 explicit firmware retraction OFF or relative E context changed");
  console.log("PASS: pinned CR-10 explicit firmware retraction OFF retained with relative E reset pair (wire-only, not G-code parity)");
  if(!report.pinned_zero_minimum_feedrates.exact_pair_preserved)
    throw new Error("Pinned CR-10 explicit zero minimum feedrate pair changed");
  console.log("PASS: pinned CR-10 explicit zero minimum feedrates retained (wire-only, not timing or G-code parity)");
  if(!report.pinned_zero_z_offset.exact_zero_preserved)
    throw new Error("Pinned CR-10 explicit zero Z offset changed");
  console.log("PASS: pinned CR-10 explicit zero Z offset retained (wire-only, not G-code parity)");
  writeFileSync(reportPath,JSON.stringify(report,null,2)+"\n",{flag:"wx",mode:0o600});
  for(const kind of FAMILIES) {
    const row=report.families[kind];
    console.log(kind+": native="+row.native_option_count+
      ", key-overlap="+row.overlapping_option_count+
      ", not-forwarded="+row.not_forwarded_count+
      ", raw-value-review="+row.raw_value_differences_requiring_review.length+
      ", syntax-only-hints="+row.recognized_syntax_only_count+
      ", unexplained="+row.unexplained_raw_value_difference_count);
    console.log(kind+" missing-key roles: "+JSON.stringify(Object.fromEntries(
      Object.entries(row.not_forwarded_keys_by_role).map(([role,keys])=>[role,keys.length]))));
    if(row.not_forwarded_custom_gcode_hooks.length)console.log(kind+" missing custom G-code hook presence: "+JSON.stringify(row.not_forwarded_custom_gcode_hooks));
    if(row.not_forwarded_machine_limit_variants.length)console.log(kind+" missing machine limit variant shapes: "+JSON.stringify(row.not_forwarded_machine_limit_variants));
    if(row.forwarded_machine_limit_variants.length)console.log(kind+" forwarded machine limit wire shapes: "+JSON.stringify(row.forwarded_machine_limit_variants));
    // Name and shape only; never emit original profile values or executable G-code.
    const unexplained=row.raw_value_difference_shapes.filter(item=>item.syntax_only_hint==="unexplained")
      .map(item=>({key:item.key,native_shape:item.native_shape,
        restricted_shape:item.restricted_shape}));
    if(unexplained.length)console.log(kind+" unexplained raw-value keys: "+JSON.stringify(unexplained));
  }
  console.log("PASS: pinned preset coverage gap recorded (NOT native/WASM parity): "+reportPath);
}

if(process.argv[1] && fileURLToPath(import.meta.url)===resolve(process.argv[1]))
  main().catch(error=>{console.error(error);process.exitCode=1;});
