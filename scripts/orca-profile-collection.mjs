import {resolveIndexedOrcaProfiles,resolveSparseIndexedOrcaProfiles} from "./orca-vendor-index.mjs";
import {parseTestProcessOverrides,isTestAccelerationKey,isTestJerkKey,OVERHANG_SPEED_KEYS} from "./test-process-profile.mjs";
// Restricted reader for OrcaSlicer's REAL flat JSON profile record shape.
// A vendor index references files under machine/, filament/, process/; this
// tool accepts an explicitly selected local collection of those JSON records.
// It does not execute start/end G-code and does not approve print safety.
const MAX_RECORDS=96,MAX_DEPTH=20;
// Pinned CR-10 region/layout/material and raft defaults. Collection-only:
// preserve exact tokens with explicit support OFF / normal(auto) / default.
// These Organic controls are already manual-only under witnessed geometry tuples.
// Keep inherited tokens dormant if a caller explicitly enables support.
export const INHERITED_OFF_ONLY_ORGANIC_DEFAULTS=Object.freeze({
  tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",tree_support_tip_diameter:"0.8",tree_support_top_rate:"30%",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",
});
// Other tree controls are also manual-only when support is enabled.
export const INHERITED_OFF_ONLY_TREE_DEFAULTS=Object.freeze({
  ...INHERITED_OFF_ONLY_ORGANIC_DEFAULTS,
  tree_support_branch_diameter:"2",tree_support_branch_angle:"45",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0",
});
export const INHERITED_SUPPORT_DEFAULTS=Object.freeze({
  support_on_build_plate_only:"0",support_critical_regions_only:"0",
  support_remove_small_overhang:"1",
  bridge_no_support:"0",support_angle:"0",support_interface_loop_pattern:"0",independent_support_layer_height:"1",
  support_filament:"0",support_interface_filament:"0",support_interface_not_for_body:"1",raft_layers:"0",enforce_support_layers:"0",raft_contact_distance:"0.1",raft_expansion:"1.5",raft_first_layer_density:"90%",max_bridge_length:"10",tree_support_auto_brim:"1",tree_support_brim_width:"3",
  ...INHERITED_OFF_ONLY_TREE_DEFAULTS,
});
export const hasInheritedSupportDefaultContext=settings=>settings.enable_support==="0" &&
  settings.support_type==="normal(auto)" && settings.support_style==="default";

// Pinned CR-10 disabled ironing: keep explicit native tokens only. Do not
// admit enabled ironing or infer the disabled selector from ancillary values.
export const INHERITED_IRONING_OFF_DEFAULTS=Object.freeze({
  ironing_type:"no ironing",ironing_flow:"15%",ironing_spacing:"0.1",ironing_speed:"20",
  // PrintConfig.cpp legacy migration (pinned v2.5.0, 9924–9937):
  // CR-10 ships -1 and zig-zag; native canonical forms are 0 and rectilinear.
  ironing_angle:"0",ironing_pattern:"rectilinear",
});

// Pinned CR-10 spiral vase OFF; smoothing parameters are dormant.
export const INHERITED_SPIRAL_OFF_DEFAULTS=Object.freeze({
  spiral_mode:"0",spiral_mode_smooth:"0",spiral_mode_max_xy_smoothing:"200%",
});

// Pinned CR-10 geometry modification is explicitly OFF. Hole size is mm².
export const INHERITED_OVERHANG_OFF_DEFAULTS=Object.freeze({
  make_overhang_printable:"0",make_overhang_printable_angle:"55",make_overhang_printable_hole_size:"0",
});

// Pinned CR-10 disables the classic prime tower; do not admit enabled towers.
export const INHERITED_PRIME_TOWER_OFF_DEFAULTS=Object.freeze({enable_prime_tower:"0",prime_tower_width:"60",prime_tower_brim_width:"3",prime_volume:"45",wipe_tower_bridging:"10",wipe_tower_cone_angle:"0",wipe_tower_extra_spacing:"100%",wipe_tower_no_sparse_layers:"0",wipe_tower_rotation_angle:"0",flush_into_infill:"0",flush_into_support:"1"});

// Pinned PrintConfig.cpp coFloats: one selected extruder only. The CR-10
// chain uses one-slot arrays in its parents and scalar tokens in the child.
// Preserve a one-slot native vector; never interpret a multi-variant vector.
const MACHINE_RETRACTION_VECTORS=Object.freeze({
  retraction_length:[0,10],retraction_speed:[1,100],deretraction_speed:[0,100],
  // Pinned coFloats in mm; zero is an explicit threshold, not absence.
  retraction_minimum_travel:[0,100],
  // Nonnegative restart compensation only; local diagnostic limit in mm.
  retract_restart_extra:[0,2],
  // Pinned coFloats; zero disables lift, native maximum is 5 mm.
  z_hop:[0,5],travel_slope:[1,90],
  // Absolute Z in mm, locally bounded; zero below means no upper limit.
  retract_lift_above:[0,1000],retract_lift_below:[0,1000],
  // Local diagnostic bound, not an upstream maximum.
  wipe_distance:[0,20],
});
// Pinned coEnums; the serialized tokens (including spaces) are not UI labels.
// Native filament overrides are nullable coFloats, separate from machine keys.
const FILAMENT_RETRACTION_VECTORS=Object.freeze({
  filament_retraction_length:[0,10],filament_retraction_speed:[1,100],
  filament_deretraction_speed:[0,100],filament_z_hop:[0,5],
  filament_wipe_distance:[0,20],
  // Pinned nullable coFloats; same local diagnostic bounds as machine threshold.
  filament_retraction_minimum_travel:[0,100],
  filament_retract_restart_extra:[0,2],
  // Nullable absolute-Z lift gates; zero upper limit means unbounded.
  filament_retract_lift_above:[0,1000],filament_retract_lift_below:[0,1000],
});
const MACHINE_Z_HOP_TYPES=new Set(['Auto Lift','Normal Lift','Slope Lift','Spiral Lift']);
const SPECS={
  machine:{nozzle_diameter:[0.2,1.2],printable_height:[10,1000]},
  filament:{nozzle_temperature:[160,290],bed_temperature:[0,120]},
  process:{layer_height:[0.06,0.4],initial_layer_print_height:[0.06,0.5],
    // Source-pinned CR-10 v2.5.0 process uses an absolute 0.42 mm width.
    // Relative percentage widths remain unsupported in this test adapter.
    line_width:[0.1,2],
    // The pinned CR-10 0.20mm child independently uses 0.5mm on layer one.
    // Accept only absolute width (mm), not native percentage expressions.
    initial_layer_line_width:[0.1,2],
    // v2.5.0 Creality CR-10 0.20mm specifies 0.42 mm outer walls.
    // Only a bounded absolute width; percentage and vector forms fail closed.
    outer_wall_line_width:[0.1,2],
    // Official CR-10 0.20mm process specifies independent 0.45 mm inner walls.
    // Native coFloatOrPercent also supports %, but this diagnostic bridge
    // deliberately rejects relative or multi-nozzle widths.
    inner_wall_line_width:[0.1,2],
    // Source-pinned v2.5.0 common and CR-10 0.20mm process use 0.45 mm.
    // Restrict to absolute single-nozzle widths; percentages fail closed.
    // Pinned CR-10 top surfaces independently use 0.42mm, absolute only.
    top_surface_line_width:[0.1,2],
    sparse_infill_line_width:[0.1,2],
    // In the pinned CR-10 profile the internal SOLID infill width is an
    // independent 0.45mm value (Creality common: 0.4mm). Accept only absolute
    // single-nozzle widths; relative percentages remain unsupported.
    internal_solid_infill_line_width:[0.1,2],
    // Official v2.5.0 CR-10 0.20mm Standard sets two skirt loops.
    // Only an explicit bounded integer count is accepted in the localhost bridge.
    // Pinned CR-10 skirt_distance is 2 mm; upstream coFloat is bounded to 0..60 mm.
    // This remains a localhost diagnostic and is independent of skirt_loops.
    wall_loops:[1,8],skirt_loops:[0,10],skirt_distance:[0,60],
    // Native v2.5.0 CR-10 chain resolves skirt_height 2 -> 1 -> 2.
    // Locally accept only bounded positive integer deposition layer counts.
    skirt_height:[1,20],
    // Official v2.5.0 CR-10 child uses absolute skirt_speed=20 mm/s.
    // Native zero means fall back to the layer extrusion speed. Bound the
    // localhost diagnostic to 0..300; never reinterpret percentages as speed.
    skirt_speed:[0,300],sparse_infill_density:[0,100],
    // Native v2.5.0 CR-10 process pins this absolute direction in degrees.
    // Do not accept relative angles or multi-tool vectors in localhost lab.
    infill_direction:[0,360],
    solid_infill_direction:[0,360],
    top_shell_layers:[0,12],bottom_shell_layers:[0,12],
    // Source-pinned Creality v2.5.0 child: top 0.8 mm, bottom 0 mm.
    // These native coFloat values are absolute minimum solid thicknesses,
    // independent of integer layer counts. 0 disables the minimum.
    // Local single-nozzle proof only; no relative or vector inputs.
    top_shell_thickness:[0,5],bottom_shell_thickness:[0,5],
    // Absolute mm/s only; relative percentage-based speeds are not converted.
    // These bounds constrain diagnostic inputs, not real printer capability.
    outer_wall_speed:[1,800],inner_wall_speed:[1,800],travel_speed:[1,1500],
    // v2.5.0 Creality 0.20mm Standard supplies these four as absolute mm/s.
    // Percentages (e.g. "50%") are relative presets: never reinterpret
    // them as mm/s or silently fall back to another speed.
    sparse_infill_speed:[1,800],internal_solid_infill_speed:[1,800],
    top_surface_speed:[1,800],gap_infill_speed:[1,800],
    // The source-pinned CR-10 0.20mm profile uses absolute 50 mm/s.
    // Relative percentages and engine behavior are NOT inferred here.
    bridge_speed:[1,800],
    // Source-pinned CR-10 v2.5.0 bridge_flow is a dimensionless extrusion
    // multiplier (0.95 in the child). No percent strings or vectors in lab.
    bridge_flow:[0.1,2],
    // Pinned CR-10 v2.5.0 child explicitly sets internal_bridge_flow=1,
    // separately from bridge_flow=0.95. Scalar, bounded, localhost only.
    internal_bridge_flow:[0.1,2],
    // Source-pinned CR-10 v2.5.0 first-layer perimeter speed is 15 mm/s.
    // Percentages, relative expressions and multiple nozzle values fail closed.
    initial_layer_speed:[1,800],
    // CR-10 0.20mm Standard specifies its first-layer INFILL speed as
    // 20 mm/s, distinct from the first-layer perimeter 15 mm/s.
    // Bounded absolute scalar only; no % or multi-nozzle inference.
    initial_layer_infill_speed:[1,800],
    // Native coFloatOrPercent: retain exact first-layer travel % relative to
    // travel_speed rather than turning 50% into 50 mm/s. Localhost only.
    initial_layer_travel_speed:[1,1500],
    // Source-pinned CR-10 support width and independent body/interface speeds.
    // Localhost diagnostic only: support enablement is NOT permitted.
    support_line_width:[0.1,2],support_speed:[1,800],
    support_interface_speed:[1,800]},
};
// Profile types are exact native JSON strings, not property-coerced values
// or inherited Object.prototype names (e.g. constructor).
const isProfileType=type=>typeof type==="string" && Object.hasOwn(SPECS,type);
const INTEGERS=new Set(['wall_loops','skirt_loops','skirt_height','top_shell_layers','bottom_shell_layers']);
// Pinned native process enums; the limited adapter retains exact wire values.
// No inferred default or desktop/print parity is implied by this allow-list.
const PROCESS_ENUMS=Object.freeze({
  // Pinned v2.5.0 PrintConfig.cpp coEnum: how solid regions are added
  // alongside sloped walls. The CR-10 0.20mm Standard child uses ensure_all.
  // Retain exact serialized values, never the desktop UI labels.
  ensure_vertical_shell_thickness:new Set(["none","ensure_critical_only","ensure_moderate","ensure_all"]),
  wall_generator:new Set(["classic","arachne"]),
  // CR-10 inherits aligned from Creality; preserve exact native enum tokens.
  seam_position:new Set(["nearest","aligned","aligned_back","back","random"]),
  // Source-declared scalar enum. Only explicit OFF in the isolated bridge.
  // Keep the similarly named filament fields unsupported.
  seam_slope_type:new Set(["none"]),
  enable_arc_fitting:new Set(["disabled","enabled","sparse_infill"]),
  role_based_wipe_speed:new Set(["0","1"]),
  // Source-pinned CR-10 inherits 0 -> 1 -> 1; exact scalar bool only.
  reduce_infill_retraction:new Set(["0","1"]),
  // Preserve independent scalar native bools without injecting upstream defaults.
  detect_narrow_internal_solid_infill:new Set(["0","1"]),
  thick_bridges:new Set(["0","1"]),
  thick_internal_bridges:new Set(["0","1"]),
  // Pinned native wall-order enum; preserve exact serialized tokens.
  wall_sequence:new Set(["inner wall/outer wall","outer wall/inner wall","inner-outer-inner wall"]),
  gap_fill_target:new Set(["everywhere","topbottom","nowhere"]),
  // Pinned v2.5.0 Creality common uses crosshatch; its CR-10 0.20mm child
  // overrides this to grid. Other enum tokens require separate verification.
  sparse_infill_pattern:new Set(["grid","crosshatch"]),
  support_base_pattern:new Set(["default","rectilinear","honeycomb"]),
  support_interface_pattern:new Set(["auto","rectilinear","concentric"]),
  // CR-10 0.20mm Standard pins monotonic. PrintConfig.cpp in source-pinned
  // v2.5.0 also explicitly lists rectilinear for the same coEnum via
  // def_top_fill_pattern. Limit this localhost test bridge to these two
  // audited wire values; no invented default or unrelated sparse pattern.
  internal_solid_infill_pattern:new Set(["monotonic","rectilinear"]),
  // Pinned CR-10 0.20mm child overrides top monotonicline -> monotonic;
  // bottom stays monotonic. These independent native surface enums affect
  // OUTERMOST skins, not sparse/internal solid infill. Localhost proof only.
  top_surface_pattern:new Set(["monotonic","monotonicline","rectilinear"]),
  bottom_surface_pattern:new Set(["monotonic","monotonicline","rectilinear"]),
  // Pinned native coBool serialized as a string; no inferred default.
  infill_combination:new Set(["0","1"]),
  // Pinned coBool, verified by the rotated CR-10 localhost witness. No default.
  align_infill_direction_to_model:new Set(["0","1"]),
  // Pinned CR-10 classic wall generator explicitly enables thin-wall detection.
  detect_thin_wall:new Set(["0","1"]),
  // Preserve explicit native scalar only; no inferred detection default.
  detect_overhang_wall:new Set(["0","1"]),
  // Preserve explicit scalar; do not infer or enable detection.
  extra_perimeters_on_overhangs:new Set(["0","1"]),
  // Preserve independent native single-wall surface toggles.
  only_one_wall_top:new Set(["0","1"]),
  only_one_wall_first_layer:new Set(["0","1"]),
});
// Pinned OrcaSlicer v2.5.0 PrintConfig.cpp: curr_bed_type enum and
// six native per-filament steady/first-layer coInts pairs. UI labels are
// NOT the serialized enum values (e.g. "Smooth Cool Plate" vs "Cool Plate").
// Never infer a plate type from an unrelated bed_temperature fallback.
const PLATE_OPTIONS=Object.freeze({
  hot:{name:"High Temp Plate",temperature:"hot_plate_temp"},
  cool:{name:"Cool Plate",temperature:"cool_plate_temp"},
  engineering:{name:"Engineering Plate",temperature:"eng_plate_temp"},
  textured:{name:"Textured PEI Plate",temperature:"textured_plate_temp"},
  "textured-cool":{name:"Textured Cool Plate",temperature:"textured_cool_plate_temp"},
  supertack:{name:"Supertack Plate",temperature:"supertack_plate_temp"}
});

const META=new Set(['type','name','inherits','instantiation','from','compatible_printers','setting_id','filament_id','alias']);
// A malformed compatible_printers record must not bypass machine selection.
// Check this in the family resolver too: it is also used directly by callers
// that do not pass through resolveOrcaProfileCollection.
function validateCompatiblePrinters(raw) {
  if (!Array.isArray(raw) || raw.length > 1024 ||
      raw.some(p => typeof p !== "string" || !p.trim() || p.length > 160) ||
      new Set(raw).size !== raw.length)
    throw new Error("Invalid compatible_printers");
}
function dict(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;}
function name(x){if(typeof x!=='string'||!x||x.length>160||['__proto__','constructor','prototype'].includes(x))throw new Error('Invalid profile name');return x;}
function validateNum(key,raw,limits){
  // OrcaSlicer often represents single-nozzle options as one-element arrays.
  if(Array.isArray(raw)){
    if(raw.length!==1)throw new Error('Multi-extruder setting not supported: '+key);
    raw=raw[0];
  }
  if(typeof raw!=='number'&&typeof raw!=='string')throw new Error('Invalid value for '+key);
  // OrcaSlicer ships infill density as e.g. "15%", unlike the test bridge's
  // canonical numeric percentage. Strip '%' ONLY for the documented field.
  if(typeof raw==='string'&&key==='initial_layer_travel_speed'){
    const percent=/^\s*(\d+(?:\.\d+)?)%\s*$/.exec(raw);
    if(percent){
      const n=Number(percent[1]);
      if(!Number.isFinite(n)||n<1||n>200)throw new Error('Setting out of test limits: '+key);
      return String(n)+'%';
    }
  }
  if(typeof raw==='string'&&key==='sparse_infill_density'&&/^\s*\d+(?:\.\d+)?%\s*$/.test(raw))
    raw=raw.trim().slice(0,-1);
  if(typeof raw==='string'&&!/^\s*\d+(?:\.\d+)?\s*$/.test(raw))throw new Error('Invalid numeric value for '+key);
  const n=Number(raw);
  if(!Number.isFinite(n)||n<limits[0]||n>limits[1]||(INTEGERS.has(key)&&!Number.isInteger(n)))
    throw new Error('Setting out of test limits: '+key);
  return String(n);
}
// Only the two repeated normal/silent wire shapes witnessed by real WASM
// #47399366648 (extruding) and #47440895082 (travel). Preserve every token; never guess missing variants or flatten
// unequal rows. Local diagnostic ceiling, not a printer rating.
export const WITNESSED_MACHINE_LIMIT_KEYS=Object.freeze(["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting","machine_max_acceleration_x","machine_max_acceleration_y","machine_max_acceleration_z","machine_max_acceleration_e","machine_max_speed_x","machine_max_speed_y","machine_max_speed_z","machine_max_speed_e","machine_max_jerk_x","machine_max_jerk_y","machine_max_jerk_z","machine_max_jerk_e","machine_max_junction_deviation"]);
// Shared restricted diagnostic ceilings (not machine ratings).
export function witnessedMachineLimitCeiling(key) {
  return key==="machine_max_junction_deviation"?0.3:key.startsWith("machine_max_jerk_")?100:key.startsWith("machine_max_speed_")?2000:20000;
}
export function witnessedMachineAccelerationLimit(value, ceiling=20000, junction=false) {
  if(!Array.isArray(value)||![2,4].includes(value.length)||
      Array.from(value).some(v=>typeof v!=="string"||v.length>65))return null;
  const valid=v=>v.length<=32 && /^\d+(?:\.\d+)?$/.test(v) &&
    !/\s/.test(v) && (junction ? Number(v)>=0 && /^\d+(?:\.\d{1,3}0*)?$/.test(v) : Number(v)>0) && Number(v)<=ceiling;
  if(value.length===2){
    const pair=value[0].split(",");
    if(value[0]!==value[1]||pair.length!==2||!pair.every(valid))return null;
  }else if(!value.every(valid)||value[0]!==value[2]||value[1]!==value[3])return null;
  return [...value];
}
// Junction deviation has an explicit zero sentinel; only values exactly
// representable at the witnessed three-decimal output precision are accepted.
export function witnessedMachineLimitWire(key,value) {
  return witnessedMachineAccelerationLimit(value,witnessedMachineLimitCeiling(key),key==="machine_max_junction_deviation");
}
// Retain the existing export for diagnostic callers.
export const witnessedExtrudingAccelerationLimit=witnessedMachineAccelerationLimit;
// Pinned v2.5.0 PrintConfig.cpp 5455–5472: two coFloats with zero defaults.
// CR-10 child serializes both as "0,0"; unlike the maximum limits, these
// keys are not in printer_options_with_variant_2. Admit only this exact
// neutral two-value source wire; nonzero floors and other shapes stay unsupported.
export const PINNED_ZERO_MIN_FEED_KEYS=Object.freeze(["machine_min_extruding_rate","machine_min_travel_rate"]);
export function isPinnedZeroMinFeedWire(key,value) {
  return PINNED_ZERO_MIN_FEED_KEYS.includes(key) && value==="0,0";
}
// Scalar native wire subset witnessed by isolated Chrome #47509429417.
// Other upstream shaper types remain unsupported.
export const WITNESSED_INPUT_SHAPING_KEYS=Object.freeze([
  "input_shaping_emit","input_shaping_type","input_shaping_freq_x","input_shaping_freq_y",
  "input_shaping_damp_x","input_shaping_damp_y",
]);
export function witnessedInputShapingWire(key,value) {
  if(typeof value!=="string" || value.length>32 || !WITNESSED_INPUT_SHAPING_KEYS.includes(key))return null;
  if(key==="input_shaping_emit")return ["0","1"].includes(value)?value:null;
  if(key==="input_shaping_type")return ["Default","ZVD","Disable"].includes(value)?value:null;
  const match=/^(?:0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value);
  if(!match || match[0]!==value)return null;
  const frequency=key.startsWith("input_shaping_freq_");
  // Preserve the original scalar token, allowing trailing zeroes but not
  // rounding to the native two-decimal Hz / three-decimal damping output.
  if((match[1]||"").replace(/0+$/,"").length>(frequency?2:3))return null;
  return Number(value)<=(frequency?1000:1)?value:null;
}
// Atomic controls, with one witnessed exception: all seven optional keys
// absent together (#47540376443). Preserve actual absence; never synthesize
// defaults or accept mixed omissions. The other 15 limits remain mandatory.
export function witnessedMachineEnvelopeControls(settings,unsupported=[]) {
  const own=key=>Object.hasOwn(settings,key);
  const flavor=settings.gcode_flavor, gate=settings.emit_machine_limits_to_gcode;
  if(!own("gcode_flavor")||!own("emit_machine_limits_to_gcode")||
     !["marlin","marlin2","reprapfirmware"].includes(flavor)||!["0","1"].includes(gate))return null;
  const junction="machine_max_junction_deviation";
  const optional=[junction,...WITNESSED_INPUT_SHAPING_KEYS];
  if(!WITNESSED_MACHINE_LIMIT_KEYS.filter(k=>k!==junction).every(k=>own(k)&&witnessedMachineLimitWire(k,settings[k])))return null;
  // A rejected explicit source value is not a genuine omission.
  if(!Array.isArray(unsupported)||optional.some(k=>unsupported.includes(k)))return null;
  const omitted=optional.every(k=>!own(k));
  const explicit=own(junction)&&witnessedMachineLimitWire(junction,settings[junction])&&
     WITNESSED_INPUT_SHAPING_KEYS.every(k=>own(k)&&witnessedInputShapingWire(k,settings[k])!==null);
  if(!omitted&&!explicit)return null;
  return {gcode_flavor:flavor,emit_machine_limits_to_gcode:gate};
}
// Only the fixed, source-pinned CR-10 reset template witnessed on isolated
// Chrome (#50813221015). No arbitrary custom script forwarding.
export const PINNED_RELATIVE_E_KEYS=Object.freeze(["use_relative_e_distances","before_layer_change_gcode"]);
export const PINNED_RELATIVE_E_RESET=";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n";
export function pinnedRelativeEControls(settings,unsupported=[]) {
  if(!PINNED_RELATIVE_E_KEYS.every(key=>Object.hasOwn(settings,key))||
     settings.use_relative_e_distances!=="1"||
     settings.before_layer_change_gcode!==PINNED_RELATIVE_E_RESET||
     settings.gcode_flavor!=="marlin"||settings.emit_machine_limits_to_gcode!=="1"||
     !Array.isArray(unsupported)||PINNED_RELATIVE_E_KEYS.some(key=>unsupported.includes(key))||
     !witnessedMachineEnvelopeControls(settings,unsupported))return null;
  return {use_relative_e_distances:"1",before_layer_change_gcode:PINNED_RELATIVE_E_RESET};
}
export function resolveOrcaProfileFamily(records,type,selected,options={}) {
  if(!isProfileType(type))throw new Error("Unknown Orca profile type");
  if(!Array.isArray(records)||records.length===0||records.length>MAX_RECORDS)throw new Error("Invalid profile collection size");
  const registry=new Map();
  for(const rec of records) {
    if(!dict(rec)||!isProfileType(rec.type))throw new Error("Unknown Orca profile type");
    const key=rec.type+':'+name(rec.name);
    if(registry.has(key))throw new Error("Duplicate profile "+key);
    if(rec.inherits!=null&&rec.inherits!=='')name(rec.inherits);
    if(Object.hasOwn(rec,'compatible_printers'))validateCompatiblePrinters(rec.compatible_printers);
    registry.set(key,rec);
  }
  function resolve(){
    const chain=[],visited=new Set();
    function walk(n,depth){
      if(depth>MAX_DEPTH)throw new Error('Profile inheritance too deep');
      const key=type+':'+n;
      if(visited.has(key))throw new Error('Profile inheritance cycle: '+key);
      const rec=registry.get(key);
      if(!rec)throw new Error('Missing inherited profile: '+key);
      visited.add(key);
      if(rec.inherits)walk(rec.inherits,depth+1);
      chain.push(rec);
    }
    walk(name(selected),0);
    const settings=Object.create(null);
    const unsupported=new Set();
    for(const rec of chain){
      for(const [key,value] of Object.entries(rec)){
        if(type==="machine" && Object.hasOwn(MACHINE_RETRACTION_VECTORS,key)) {
          settings[key]=[validateNum(key,value,MACHINE_RETRACTION_VECTORS[key])];
        }else if(type==="machine" && (key==="wipe"||key==="retract_when_changing_layer")) {
          // Pinned coBools: accept only the actual serialized single-slot tokens.
          const token=Array.isArray(value)&&value.length===1?value[0]:value;
          if(token!=="0"&&token!=="1")throw new Error("Invalid single-tool native "+(key==="wipe"?"wipe toggle":key));
          settings[key]=[token];
        }else if(type==="machine" && (key==="retract_before_wipe" || key==="retract_after_wipe")) {
          // Pinned coPercents: retain the explicit percent unit, never mm.
          const token=Array.isArray(value)&&value.length===1?value[0]:value;
          if(typeof token!=="string"||!/^\d+(?:\.\d+)?%$/.test(token)||Number(token.slice(0,-1))>100)
            throw new Error("Invalid single-tool native "+key.replaceAll("_","-")+" percent");
          settings[key]=[String(Number(token.slice(0,-1)))+"%"];
        }else if(type==="machine" && key==="z_hop_types") {
          const token=Array.isArray(value)&&value.length===1?value[0]:value;
          if(typeof token!=="string"||!MACHINE_Z_HOP_TYPES.has(token))
            throw new Error('Invalid single-tool native Z-hop type');
          settings[key]=[token];
        }else if(type==="process" && (isTestAccelerationKey(key)||isTestJerkKey(key))) {
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(type==="process" && (key==="infill_wall_overlap" || key==="top_bottom_infill_wall_overlap" || key==="bridge_density" || key==="bridge_angle" || key==="support_threshold_angle" || key==="support_threshold_overlap" || key==="support_base_pattern_spacing" || key==="support_interface_spacing" || key==="support_bottom_interface_spacing" || key==="support_bottom_z_distance" || key==="support_object_xy_distance" || key==="support_object_first_layer_gap" || key==="raft_first_layer_expansion" || key==="support_expansion" || key==="support_interface_top_layers" || key==="support_interface_bottom_layers" || key==="solid_infill_direction" || key==="solid_infill_rotate_template" || key==="sparse_infill_rotate_template" || key==="top_layer_direction" || key==="bottom_layer_direction")) {
          // Native bridge/skin angles and percentage settings are scalars, not nozzle vectors.
          // Share the final native-json validation, preserving the % token.
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(type==="process" && (key==="infill_anchor" || key==="infill_anchor_max" || key==="infill_combination_max_layer_height" || key==="wipe_speed" || key==="seam_gap")) {
          // Native FloatOrPercent scalar; preserve mm vs % across inheritance.
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(type==="process" && (key==="brim_type" || key==="brim_ears_max_angle" || key==="minimum_sparse_infill_area" || key==="bottom_solid_infill_flow_ratio" || key==="print_flow_ratio" || key==="brim_flow_ratio" || key==="first_layer_flow_ratio" || key==="outer_wall_flow_ratio" || key==="inner_wall_flow_ratio" || key==="sparse_infill_flow_ratio" || key==="internal_solid_infill_flow_ratio" || key==="gap_fill_flow_ratio" || key==="overhang_flow_ratio" || key==="support_flow_ratio" || key==="support_interface_flow_ratio" || key==="set_other_flow_ratios" || key==="brim_width" || key==="brim_object_gap" ||
            key==="elefant_foot_compensation" || key==="elefant_foot_compensation_layers" || key==="xy_contour_compensation" || key==="xy_hole_compensation")) {
          // Native coFloat is a scalar (area or flow multiplier), never a filament vector.
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(type==="process" && (key==="small_perimeter_speed" || key==="small_perimeter_threshold")) {
          // Preserve explicit native one-slot vector and the speed unit.
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(type==="process" && key==="top_solid_infill_flow_ratio") {
          // Preserve one explicit native nozzle slot; never flatten it into bottom flow.
          settings[key]=parseTestProcessOverrides({[key]:value})[key];
        }else if(Object.hasOwn(SPECS[type],key))settings[key]=validateNum(key,value,SPECS[type][key]);
        else if(type==="process" && Object.hasOwn(PROCESS_ENUMS,key)) {
          // Pinned PrintConfig.cpp handle_legacy: legacy string booleans for
          // arc fitting are mapped before native enum deserialization.
          let token=value;
          if(key==="enable_arc_fitting" && typeof token==="string"){
            if(token==="0" || token.toLowerCase()==="false")token="disabled";
            else if(token==="1" || token.toLowerCase()==="true")token="enabled";
          }
          if(typeof token!=="string" || !PROCESS_ENUMS[key].has(token))
            throw new Error("Invalid native process enum: "+key);
          settings[key]=token;
        }else if(!META.has(key))unsupported.add(key);
      }
    }
    // Only the exact source-pinned scalar CR-10 tuple is admitted from
    // inherited profiles. A nearer malformed/missing/nil/vector token leaves
    // the entire group unsupported; never fall back to a parent's tuple.
    if(type==="process"){
      const expected=["1","0","50%","30%","10%"];
      const raw=Object.fromEntries(OVERHANG_SPEED_KEYS.map(key=>[key,
        [...chain].reverse().find(p=>Object.hasOwn(p,key))?.[key]]));
      if(OVERHANG_SPEED_KEYS.every((key,i)=>raw[key]===expected[i])){
        Object.assign(settings,parseTestProcessOverrides(raw));
        for(const key of OVERHANG_SPEED_KEYS)unsupported.delete(key);
      }
    }
    // Validate only the effective top gap. Pinned CR-10 shadows the common
    // 0.15 mm value with 0.2 mm; do not admit 0.15 as an effective override.
    if(type==="process"){
      const key="support_top_z_distance";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source){settings[key]=parseTestProcessOverrides({[key]:source[key]})[key];unsupported.delete(key);}
    }
    // Import only an explicit native support OFF. ON remains a manual
    // localhost opt-in. Use the nearest definition, never a parent's OFF
    // when a child explicitly requests ON or an unsupported token.
    if(type==="process"){
      const key="enable_support";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="0"){
        settings[key]="0";unsupported.delete(key);
      }
    }
    // Preserve the witnessed normal-auto strategy only alongside explicit OFF.
    // A nearer unsupported strategy or toggle must not fall back to a parent.
    if(type==="process" && settings.enable_support==="0"){
      const key="support_type";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="normal(auto)"){
        settings[key]=source[key];unsupported.delete(key);
      }
    }
    // Preserve only the pinned default style with explicit OFF and normal-auto.
    // A nearer unsupported value must never fall back to a parent.
    if(type==="process" && settings.enable_support==="0" && settings.support_type==="normal(auto)"){
      const key="support_style";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="default"){
        settings[key]=source[key];unsupported.delete(key);
      }
    }
    // Only the nearest exact pinned defaults are admitted. Missing and
    // non-default child tokens remain absent/unsupported, never parent fallbacks.
    if(type==="process" && hasInheritedSupportDefaultContext(settings)){
      for(const [key,value] of Object.entries(INHERITED_SUPPORT_DEFAULTS)){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(source && source[key]===value){settings[key]=value;unsupported.delete(key);}
      }
    }
    // Preserve dormant ironing parameters only when the nearest explicit
    // selector disables ironing. Missing and unsupported children stay unsupported.
    if(type==="process"){
      const selector=[...chain].reverse().find(p=>Object.hasOwn(p,"ironing_type"));
      if(selector?.ironing_type==="no ironing"){
        for(const [key,value] of Object.entries(INHERITED_IRONING_OFF_DEFAULTS)){
          const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
          const raw=source?.[key];
          // Narrow legacy aliases only; preserve nearest-definition rejection.
          const canonical=key==="ironing_angle" && raw==="-1" ? "0"
            : key==="ironing_pattern" && raw==="zig-zag" ? "rectilinear" : raw;
          if(source && canonical===value){settings[key]=value;unsupported.delete(key);}
        }
      }
    }
    // Spiral mode and its dormant settings retain the nearest exact tokens.
    // A missing or unsupported selector cannot authorize smoothing parameters.
    if(type==="process"){
      const selector=[...chain].reverse().find(p=>Object.hasOwn(p,"spiral_mode"));
      if(selector?.spiral_mode==="0"){
        for(const [key,value] of Object.entries(INHERITED_SPIRAL_OFF_DEFAULTS)){
          const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
          if(source && source[key]===value){settings[key]=value;unsupported.delete(key);}
        }
      }
    }
    // Never enable geometry modification or fall back past an invalid child.
    if(type==="process"){
      const selector=[...chain].reverse().find(p=>Object.hasOwn(p,"make_overhang_printable"));
      if(selector?.make_overhang_printable==="0"){
        for(const [key,value] of Object.entries(INHERITED_OVERHANG_OFF_DEFAULTS)){
          const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
          if(source && source[key]===value){settings[key]=value;unsupported.delete(key);}
        }
      }
    }
    // The CR-10 child disables the tower although both ancestors enable it.
    // Only nearest exact values under explicit OFF are admitted.
    if(type==="process"){
      const selector=[...chain].reverse().find(p=>Object.hasOwn(p,"enable_prime_tower"));
      if(selector?.enable_prime_tower==="0"){
        for(const [key,value] of Object.entries(INHERITED_PRIME_TOWER_OFF_DEFAULTS)){
          const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
          if(source && source[key]===value){settings[key]=value;unsupported.delete(key);}
        }
      }
    }
    // Admit the previously witnessed precise-wall switch only in an explicit
    // resolved Classic InnerOuter context. Never invent a default or fall back
    // to a parent flag when the nearest definition is unsupported.
    if(type==="process"){
      const key="precise_outer_wall";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && settings.wall_generator==="classic" &&
          settings.wall_sequence==="inner wall/outer wall"){
        settings[key]=parseTestProcessOverrides({[key]:source[key]})[key];
        unsupported.delete(key);
      }
    }
    // Native OrcaSlicer exposes first-layer nozzle temperature as a
    // per-filament vector. Resolve it independently of steady nozzle temp;
    // forwarding a scalar or silently using the steady temperature would
    // discard the shipped profile's initial-layer distinction.
    // The nearest definition wins even if its wire shape is unsupported.
    // Never inherit an older cap in place of an unverified child value.
    if(type==="machine"){
      for(const key of WITNESSED_MACHINE_LIMIT_KEYS){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        const wire=source && witnessedMachineLimitWire(key,source[key]);
        if(wire){settings[key]=wire;unsupported.delete(key);}
      }
    }
    // Source-pinned CR-10 neutral Z offset only (real WASM witness #50894019837).
    // A nonzero or malformed nearest definition stays unsupported.
    if(type==="machine"){
      const key="z_offset";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="0"){settings[key]="0";unsupported.delete(key);}
    }
    // Pinned PrintConfig.cpp defines firmware retraction as coBool, default false.
    // Only the explicit source token OFF is supported; never fall back to a parent
    // if a child requests firmware-specific retract/unretract behavior.
    if(type==="machine"){
      const key="use_firmware_retraction";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="0"){settings[key]="0";unsupported.delete(key);}
    }
    // PrintConfig.cpp L4621–4625: scalar coBool, native default true.
    // Only preserve explicit OFF; do not infer capability or fall back past ON.
    if(type==="machine"){
      const key="support_air_filtration";
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
      if(source && source[key]==="0"){settings[key]="0";unsupported.delete(key);}
    }
    if(type==="machine"){
      for(const key of PINNED_ZERO_MIN_FEED_KEYS){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(source && isPinnedZeroMinFeedWire(key,source[key])){
          settings[key]=source[key];unsupported.delete(key);
        }
      }
    }
    if(type==="machine"){
      for(const key of WITNESSED_INPUT_SHAPING_KEYS){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        const wire=source ? witnessedInputShapingWire(key,source[key]) : null;
        if(wire!==null){settings[key]=wire;unsupported.delete(key);}
      }
    }
    if(type==="machine"){
      const controls={};
      for(const key of ["gcode_flavor","emit_machine_limits_to_gcode"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(source)controls[key]=source[key];
      }
      const bundle=witnessedMachineEnvelopeControls({...settings,...controls},[...unsupported]);
      if(bundle)for(const [key,value] of Object.entries(bundle)){
        settings[key]=value;unsupported.delete(key);
      }
    }
    if(type==="machine"){
      const pair={};
      for(const key of PINNED_RELATIVE_E_KEYS){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(source)pair[key]=source[key];
      }
      const candidate=pinnedRelativeEControls({...settings,...pair},
        [...unsupported].filter(key=>!PINNED_RELATIVE_E_KEYS.includes(key)));
      if(candidate)for(const [key,value] of Object.entries(candidate)){
        settings[key]=value;unsupported.delete(key);
      }
    }
    let selectedFilamentVariant=null;
    if(type==="filament"){
      // Use the nearest definition: explicit nil clears an inherited override.
      // Only an exact one-slot array is supported; no variant guessing.
      for(const [key,bounds] of Object.entries(FILAMENT_RETRACTION_VECTORS)){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||!(0 in raw)||Array.isArray(raw[0]))
          throw new Error("Expected single-tool nullable filament vector for "+key);
        settings[key]=raw[0]==="nil"?["nil"]:[validateNum(key,raw[0],bounds)];
        unsupported.delete(key);
      }
      for(const key of ["filament_retract_before_wipe","filament_retract_after_wipe"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
        if(token!=="nil"&&(typeof token!=="string"||!/^\d+(?:\.\d+)?%$/.test(token)||Number(token.slice(0,-1))>100))
          throw new Error("Invalid single-tool nullable filament wipe percent: "+key);
        settings[key]=[token==="nil"?token:String(Number(token.slice(0,-1)))+"%"];
        unsupported.delete(key);
      }
      for(const key of ["filament_wipe","filament_retract_when_changing_layer"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||!["0","1","nil"].includes(raw[0]))
          throw new Error("Invalid single-tool nullable filament "+(key==="filament_wipe"?"wipe toggle":key));
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      const hopTypeKey="filament_z_hop_types";
      const hopTypeSource=[...chain].reverse().find(p=>Object.hasOwn(p,hopTypeKey));
      if(hopTypeSource){
        const raw=hopTypeSource[hopTypeKey];
        if(!Array.isArray(raw)||raw.length!==1||
          (raw[0]!=="nil"&&!MACHINE_Z_HOP_TYPES.has(raw[0])))
          throw new Error("Invalid single-tool nullable filament Z-hop type");
        settings[hopTypeKey]=[raw[0]];
        unsupported.delete(hopTypeKey);
      }
      // The source-pinned v2.5.0 PLA base uses a one-slot material vector.
      // The approved localhost WASM candidate has only been exercised as PLA;
      // never misrepresent another selected material as generic test PLA.
      const materialSource=[...chain].reverse().find(p=>Object.hasOwn(p,"filament_type"));
      if(materialSource){
        const material=materialSource.filament_type;
        if(!Array.isArray(material)||material.length!==1||material[0]!=="PLA")
          throw new Error("Only single-slot PLA filament_type is verified in the local WASM test");
        // session.init's proven generic-PLA test wire shape is scalar, while
        // official material presets store a one-element vector.
        settings.filament_type="PLA";
        unsupported.delete("filament_type");
      }
      // The pinned native v2.5.0 common filament preset supplies a single
      // physical filament diameter (1.75 mm), not a variant/nozzle map.
      // Only a bounded, explicit one-slot vector enters the WASM test adapter.
      const diameterSource=[...chain].reverse().find(p=>Object.hasOwn(p,"filament_diameter"));
      if(diameterSource){
        const diameter=validateNum("filament_diameter",diameterSource.filament_diameter,[1,3]);
        settings.filament_diameter=[diameter];
        unsupported.delete("filament_diameter");
      }
      // Pinned PrintConfig.cpp L3499–3505, L3627–3633: nonnegative
      // coFloats used for statistics only, not geometry. Local diagnostic
      // ceilings (g/cm³ and money/kg) are not upstream limits.
      for(const [key,max] of [["filament_density",30],["filament_cost",10000000]]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
        if(typeof token!=="string"||token.trim()!==token||
          !/^(?:0|[1-9][0-9]{0,7})(?:\.\d{1,12})?$/.test(token)||Number(token)>max)
          throw new Error("Invalid single-slot material statistic: "+key);
        settings[key]=[token];
        unsupported.delete(key);
      }
      // Pinned PrintConfig.cpp L3295–3318: coPercents, independent XY/Z,
      // upstream 50–150%; restrict this local diagnostic to 95–105%.
      for(const key of ["filament_shrink","filament_shrinkage_compensation_z"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
        if(typeof token!=="string"||token.trim()!==token||
          !/^(?:[1-9][0-9]{1,2})(?:\.\d{1,6})?%$/.test(token)||
          Number(token.slice(0,-1))<95||Number(token.slice(0,-1))>105)
          throw new Error("Invalid single-slot shrinkage percentage: "+key);
        settings[key]=[token];
        unsupported.delete(key);
      }
      // Pinned PrintConfig.cpp L3620–3625, L8073–8087: coInts, degrees C.
      // These describe the material, not commanded nozzle/bed setpoints.
      // Local diagnostic ceiling 300 C, no default or range inference.
      for(const key of ["temperature_vitrification","nozzle_temperature_range_low","nozzle_temperature_range_high"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
        if(typeof token!=="string"||token.trim()!==token||
          !/^(?:0|[1-9][0-9]{0,2})$/.test(token)||Number(token)>300)
          throw new Error("Invalid single-slot material temperature: "+key);
        settings[key]=[token];
        unsupported.delete(key);
      }
      if(settings.nozzle_temperature_range_low&&settings.nozzle_temperature_range_high&&
        Number(settings.nozzle_temperature_range_low[0])>Number(settings.nozzle_temperature_range_high[0]))
        throw new Error("Inverted nozzle_temperature_range_low/high");
      // Pinned PrintConfig.cpp L3087–3093: coInts, 0–500.
      // Preserve the material requirement only; zero means no native HRC
      // check. Do not infer actual nozzle hardness or compatibility.
      const hardnessKey="required_nozzle_HRC";
      const hardnessSource=[...chain].reverse().find(p=>Object.hasOwn(p,hardnessKey));
      if(hardnessSource){
        const raw=hardnessSource[hardnessKey];
        const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
        if(typeof token!=="string"||token.trim()!==token||
          !/^(?:0|[1-9][0-9]{0,2})$/.test(token)||Number(token)>500)
          throw new Error("Invalid single-slot "+hardnessKey);
        settings[hardnessKey]=[token];
        unsupported.delete(hardnessKey);
      }
      // Pinned PrintConfig.cpp L3521–3525 and L3535–3539: coBools.
      // PrintConfig.cpp L2362–2366 also defines air filtration as coBools.
      // Restricted single-material PLA path accepts only explicit OFF;
      // exhaust fan speeds remain unsupported and no hardware claim is made.
      // Never silently fall back to a parent OFF when a child requests ON.
      for(const key of ["filament_soluble","filament_is_support","activate_air_filtration"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||raw[0]!=="0")
          throw new Error("Only explicit single-slot OFF is verified for "+key);
        settings[key]=["0"];
        unsupported.delete(key);
      }
      const initialNozzle=[...chain].reverse().find(p=>Object.hasOwn(p,"nozzle_temperature_initial_layer"));
      if(initialNozzle){
        const temp=validateNum("nozzle_temperature",initialNozzle.nozzle_temperature_initial_layer,SPECS.filament.nozzle_temperature);
        settings.nozzle_temperature_initial_layer=[temp];
        unsupported.delete("nozzle_temperature_initial_layer");
      }
      // Pinned PrintConfig.cpp: coEnums, not an arbitrary percentage.
      // Resolve the nearest definition; do not synthesize an engine default.
      const thresholdSource=[...chain].reverse().find(p=>Object.hasOwn(p,"overhang_fan_threshold"));
      if(thresholdSource){
        const raw=thresholdSource.overhang_fan_threshold;
        if(!Array.isArray(raw)||raw.length!==1||!["0%","10%","25%","50%","75%","95%"].includes(raw[0]))
          throw new Error("Invalid single-slot overhang_fan_threshold enum");
        settings.overhang_fan_threshold=[raw[0]];
        unsupported.delete("overhang_fan_threshold");
      }
      // Pinned PrintConfig.cpp: coInts, 0–100 percent, not a threshold enum.
      // Only one canonical integer slot; an explicit zero is not omission.
      // Auxiliary fan speed (PrintConfig.cpp L5686–5694) is independent;
      // forwarding a filament setting never enables the machine auxiliary_fan.
      for(const key of ["overhang_fan_speed","additional_cooling_fan_speed"]){
        const fanSpeedSource=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!fanSpeedSource)continue;
        const raw=fanSpeedSource[key];
        if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]?|100)$/.test(raw[0]))
          throw new Error("Invalid single-slot "+key+" integer percent");
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      // Pinned PrintConfig.cpp uses coFloats for ordinary fan limits, unlike
      // the integer overhang speed. Keep each explicit single-slot token;
      // no inferred defaults or automatic adjustment of the other limit.
      for(const key of ["fan_min_speed","fan_max_speed"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]?|100)(?:\.\d{1,12})?$/.test(raw[0])||Number(raw[0])>100)
          throw new Error("Invalid single-slot cooling percent: "+key);
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      // Source-pinned coInts layer counts (0..1000), single filament only.
      // Keep both values independent: native cooling decides how they interact.
      for(const key of ["close_fan_the_first_x_layers","full_fan_speed_layer"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)$/.test(raw[0]))
          throw new Error("Invalid single-slot cooling layer count: "+key);
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      // Pinned PrintConfig.cpp L3044–3051 and L6812–6820:
      // coFloats layer-time thresholds in seconds, 0..1000. Preserve each
      // explicit slot independently; native cooling owns their interaction.
      for(const key of ["fan_cooling_layer_time","slow_down_layer_time"]){
        const source=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!source)continue;
        const raw=source[key];
        if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)(?:\.\d{1,12})?$/.test(raw[0])||Number(raw[0])>1000)
          throw new Error("Invalid single-slot cooling layer time: "+key);
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      // Pinned PrintConfig.cpp L2304–2307, L3030–3042: non-nullable coBools.
      // Keep explicit disabled distinct from an absent key; never infer defaults.
      for(const key of ["slow_down_for_layer_cooling","reduce_fan_stop_start_freq","dont_slow_down_outer_wall"]){
        const coolingToggle=[...chain].reverse().find(p=>Object.hasOwn(p,key));
        if(!coolingToggle) continue;
        const raw=coolingToggle[key];
        if(!Array.isArray(raw)||raw.length!==1||!["0","1"].includes(raw[0]))
          throw new Error("Invalid single-slot "+key+" boolean");
        settings[key]=[raw[0]];
        unsupported.delete(key);
      }
      // Pinned L5732–5739: non-negative coFloats, mm/s. The lab's
      // conservative 1000 mm/s ceiling is not an upstream maximum.
      const minCoolingSpeed=[...chain].reverse().find(p=>Object.hasOwn(p,"slow_down_min_speed"));
      if(minCoolingSpeed){
        const raw=minCoolingSpeed.slow_down_min_speed;
        if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)(?:\.\d{1,12})?$/.test(raw[0])||Number(raw[0])>1000)
          throw new Error("Invalid single-slot slow_down_min_speed mm/s");
        settings.slow_down_min_speed=[raw[0]];
        unsupported.delete("slow_down_min_speed");
      }
      // Native OrcaSlicer stores flow ratio per filament/extruder, not as a
      // generic scalar percentage. A missing ratio is left unspecified;
      // never infer it from the nozzle, extrusion width or temperature.
      // Deliberately limited to one filament and a bounded diagnostic range:
      // passing a multi-value vendor vector as one extruder would be unsafe.
      const flowSource=[...chain].reverse().find(p=>Object.hasOwn(p,"filament_flow_ratio"));
      if(flowSource){
        const ratio=validateNum("filament_flow_ratio",flowSource.filament_flow_ratio,[0.5,1.5]);
        settings.filament_flow_ratio=[ratio];
        unsupported.delete("filament_flow_ratio");
      }
      // Pinned v2.5.0 Generic PLA has SIX nozzle/extruder-variant flow limits,
      // not six filaments. Never silently choose an arbitrary index.
      const maxSource=[...chain].reverse().find(p=>Object.hasOwn(p,"filament_max_volumetric_speed"));
      if(maxSource){
        const values=Array.isArray(maxSource.filament_max_volumetric_speed)
          ? maxSource.filament_max_volumetric_speed : [maxSource.filament_max_volumetric_speed];
        // A single value may be used without selecting a nozzle variant.
        // When the user explicitly selects one, however, its native variant
        // metadata MUST match: otherwise an unrelated flow cap is silently
        // applied and the requested selection is falsely reported as honored.
        if(values.length===1 && options.filamentVariant===undefined){
          const limit=validateNum("filament_max_volumetric_speed",values[0],[0.1,200]);
          settings.filament_max_volumetric_speed=[limit];
          unsupported.delete("filament_max_volumetric_speed");
        }else if(options.filamentVariant!==undefined){
          const variants=[...chain].reverse()
            .find(p=>Object.hasOwn(p,"filament_extruder_variant"))?.filament_extruder_variant;
          if(!Array.isArray(variants)||variants.length!==values.length||
              variants.some(v=>typeof v!=="string"||!v.trim()||v.length>120)||
              new Set(variants).size!==variants.length)
            throw new Error("Invalid or mismatched filament extruder variant vector");
          if(typeof options.filamentVariant!=="string"||options.filamentVariant.length>120)
            throw new Error("Invalid selected filament variant");
          const index=variants.indexOf(options.filamentVariant);
          if(index<0)throw new Error("Selected filament extruder variant not found");
          const limit=validateNum("filament_max_volumetric_speed",values[index],[0.1,200]);
          settings.filament_max_volumetric_speed=[limit];
          unsupported.delete("filament_max_volumetric_speed");
          selectedFilamentVariant={name:variants[index],index,source:maxSource.name,maxVolumetricSpeed:limit};
        }
      }else if(options.filamentVariant!==undefined)
        throw new Error("Selected filament variant has no volumetric speed settings");
    }
    // Explicit plate choice only. The upstream v2.5.0 enum has six values
    // and paired per-filament temperature vectors, selected independently.
    // '0' means the filament does not support that plate: refuse selection
    // rather than emitting a cold-bed setting that appears print-ready.
    let selectedBed=null;
    if(type==="filament" && options.plateType!=null) {
      if(typeof options.plateType!=="string" ||
         !Object.hasOwn(PLATE_OPTIONS,options.plateType))
        throw new Error("Unsupported Orca plate type");
      const plate=PLATE_OPTIONS[options.plateType];
      const source=[...chain].reverse().find(p=>Object.hasOwn(p,plate.temperature));
      if(!source)throw new Error("Selected "+options.plateType+" plate temperature missing");
      const temp=validateNum("bed_temperature",source[plate.temperature],SPECS.filament.bed_temperature);
      if(Number(temp)===0)throw new Error("Selected Orca plate is unsupported by filament");
      // Retain the native vector and enum; the limited bridge also accepts
      // bed_temperature for its development-profile compatibility path.
      settings.bed_temperature=temp;
      settings.curr_bed_type=plate.name;
      settings[plate.temperature]=[temp];
      unsupported.delete(plate.temperature);
      const initialKey=plate.temperature+"_initial_layer";
      const initial=[...chain].reverse().find(p=>Object.hasOwn(p,initialKey));
      let initialLayerTemp=null;
      if(initial){
        initialLayerTemp=validateNum("bed_temperature",initial[initialKey],SPECS.filament.bed_temperature);
        if(Number(initialLayerTemp)===0)
          throw new Error("Selected Orca plate first layer is unsupported by filament");
        settings[initialKey]=[initialLayerTemp];
        unsupported.delete(initialKey);
      }
      selectedBed={plateType:options.plateType,source:source.name,bed_temperature:temp,
        initialLayerSource:initial?.name??null,initialLayerTemperature:initialLayerTemp};
    }
    // Compatibility may be inherited from the nearest ancestor that defines it.
    const compatible=[...chain].reverse().find(p=>Object.hasOwn(p,'compatible_printers'))?.compatible_printers;
    return {type,name:selected,chain:chain.map(p=>p.name),settings:{...settings},unsupported:[...unsupported].sort(),record:chain.at(-1),compatible,selectedBed,selectedFilamentVariant};
  }
  return resolve();
}
// Validate metadata for every indexed record before narrowing the selected
// inheritance closure. Keep the ordinary collection's 96-record limit.
function collectionRegistry(records) {
  const registry=new Map();
  for(const rec of records){
    if(!dict(rec)||!isProfileType(rec.type))throw new Error('Unknown Orca profile type');
    const key=rec.type+':'+name(rec.name);
    if(registry.has(key))throw new Error('Duplicate profile '+key);
    if(rec.inherits!=null&&rec.inherits!=='')name(rec.inherits);
    if(Object.hasOwn(rec,'compatible_printers'))validateCompatiblePrinters(rec.compatible_printers);
    registry.set(key,rec);
  }
  return registry;
}
export function selectIndexedOrcaProfileChains(records, selection) {
  if(!Array.isArray(records)||records.length===0||records.length>3000)
    throw new Error('Invalid indexed profile collection size');
  if(!dict(selection))throw new Error('Expected machine/filament/process names');
  const registry=collectionRegistry(records), selected=[];
  for(const type of ['machine','filament','process']){
    const visited=new Set();
    let current=name(selection[type]),depth=0;
    while(true){
      if(depth>MAX_DEPTH)throw new Error('Profile inheritance too deep');
      const key=type+':'+current;
      if(visited.has(key))throw new Error('Profile inheritance cycle: '+key);
      const rec=registry.get(key);
      if(!rec)throw new Error('Missing inherited profile: '+key);
      visited.add(key);
      selected.push(rec);
      if(!rec.inherits)break;
      current=rec.inherits;
      depth++;
    }
  }
  return selected;
}
export function resolveOrcaProfileCollection(records, selection, options={}) {
  if(!Array.isArray(records)||records.length===0||records.length>MAX_RECORDS)throw new Error('Invalid profile collection size');
  if(!dict(selection))throw new Error('Expected machine/filament/process names');
  collectionRegistry(records);
  const machine=resolveOrcaProfileFamily(records,'machine',selection.machine);
  const filament=resolveOrcaProfileFamily(records,'filament',selection.filament,options);
  const process=resolveOrcaProfileFamily(records,'process',selection.process);
  const printer=machine.name;
  for(const item of [filament,process]){
    const allowed=item.compatible;
    if(Array.isArray(allowed)&&allowed.length&&!allowed.includes(printer))
      throw new Error(item.type+' preset is not compatible with printer '+printer);
  }
  const result={machine,filament,process};
  // Names and compatibility were resolved, but unsupported options remain
  // excluded from this local test. Never silently label result full parity.
  return result;
}
export async function readOrcaProfileCollection(file,selection,options={}){
  if(!file||!file.name.toLowerCase().endsWith('.json')||file.size>512*1024)
    throw new Error('Expected local JSON profile collection under 512 KB');
  const raw=JSON.parse(await file.text());
  // Explicit sparse bundle from the isolated index inspection. Never infer
  // the user's selected names or fall back to another format on failure.
  if(dict(raw)&&(Object.hasOwn(raw,'sources')||Object.hasOwn(raw,'selection'))){
    const types=['machine','filament','process'];
    const exact=(v,keys)=>dict(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
    if(!exact(raw,['sources','selection'])||!exact(raw.sources,types)||
       !exact(raw.selection,types)||!exact(selection,types)||
       !types.every(type=>exact(raw.sources[type],['index','files'])&&raw.selection[type]===selection[type]))
      throw new Error('Sparse profile bundle requires matching explicit machine/filament/process selection');
    return resolveSparseIndexedOrcaProfiles(raw.sources,selection,options);
  }
  if(raw.vendor_index && raw.files)
    return resolveIndexedOrcaProfiles(raw.vendor_index,raw.files,selection,options);
  return resolveOrcaProfileCollection(raw.profiles,selection,options);
}
