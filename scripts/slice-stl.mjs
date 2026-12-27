import {parseTestProcessOverrides,boundedOrganicFractionalTuple} from "./test-process-profile.mjs";
import {PINNED_RELATIVE_E_KEYS,pinnedRelativeEControls,PINNED_ZERO_MIN_FEED_KEYS,isPinnedZeroMinFeedWire,witnessedMachineLimitWire,WITNESSED_MACHINE_LIMIT_KEYS,witnessedInputShapingWire,WITNESSED_INPUT_SHAPING_KEYS,witnessedMachineEnvelopeControls,INHERITED_SUPPORT_DEFAULTS,INHERITED_OFF_ONLY_TREE_DEFAULTS,hasInheritedSupportDefaultContext,INHERITED_IRONING_OFF_DEFAULTS,INHERITED_SPIRAL_OFF_DEFAULTS,INHERITED_OVERHANG_OFF_DEFAULTS,INHERITED_PRIME_TOWER_OFF_DEFAULTS} from "./orca-profile-collection.mjs";
import {makeMultiStlProject} from "./multi-stl.mjs";
import {viewerMatrixToNative} from "./transform-matrix.mjs";
// Experimental end-to-end bridge for an isolated browser host.
// Uses the vendored one-slicer-api 0.7.0 interface, not display-only meshes.
const encode = value => new TextEncoder().encode(JSON.stringify(value));

export const GENERIC_PLA_TEST_CONFIG = Object.freeze({
  bed_size_x: 256,
  bed_size_y: 256,
  printable_height: 250,
  nozzle_diameter: 0.4,
  layer_height: 0.2,
  initial_layer_print_height: 0.2,
  wall_loops: 2,
  top_shell_layers: 3,
  bottom_shell_layers: 3,
  sparse_infill_density: 15,
  sparse_infill_pattern: "grid",
  filament_type: "PLA",
  nozzle_temperature: 220,
  bed_temperature: 55,
});

export function makeSingleStlManifest(stlBytes, viewerElements = null) {
  if (!(stlBytes instanceof Uint8Array) || stlBytes.byteLength < 134)
    throw new Error("Input must be non-empty STL bytes");
  return {
    schemaVersion: "0.7.0",
    plates: [{ id: "plate-0", index: 0 }],
    meshes: [{ id: "mesh-0", format: "stl", dataRange: {offset: 0, length: stlBytes.byteLength} }],
    objects: [{ id: "object-0", meshId: "mesh-0" }],
    instances: [{
      id: "instance-0",
      objectId: "object-0",
      plateId: "plate-0",
      transform: { matrix: viewerElements
        ? viewerMatrixToNative(viewerElements)
        : [1,0,0,128, 0,1,0,128, 0,0,1,0, 0,0,0,1] },
    }],
    modifierVolumes: [],
  };
}

export async function sliceStlWithEngine(engine, stlBytes, onProgress, viewerElements = null) {
  return sliceMultiStlWithEngine(engine, [{bytes:stlBytes,viewerElements}], onProgress);
}

// The profile reader resolves the process branch separately from machine
// and filament. Never silently drop it when a caller supplies a collection
// without repeating its process settings as an explicit override.
// This is a restricted localhost test adapter, NOT a full native PrintConfig.
export function resolveRestrictedProcessSettings(processOverrides = null, profileCollection = null) {
  let fromCollection = null;
  if (profileCollection !== null) {
    const source = profileCollection?.process?.settings;
    if (!source || typeof source !== "object" || Array.isArray(source) ||
        Object.keys(source).length === 0)
      throw new Error("Selected Orca process profile has no supported settings.");
    if (Object.hasOwn(source,"precise_outer_wall") &&
        (source.wall_generator!=="classic" || source.wall_sequence!=="inner wall/outer wall"))
      throw new Error("Inherited precise_outer_wall requires explicit classic wall_generator and inner wall/outer wall sequence");
    // Dormant tree controls are checked by the exact-token/context allowlist below.
    if (Object.hasOwn(source,"support_style") &&
        (source.support_style!=="default" || source.enable_support!=="0" || source.support_type!=="normal(auto)"))
      throw new Error("Inherited support_style requires default with explicit OFF and normal(auto); other styles are explicit localhost overrides only");
    if (["hollow","lightning","rectilinear-grid"].includes(source.support_base_pattern))
      throw new Error(`support_base_pattern=${source.support_base_pattern} is an explicit localhost override only`);
    if (Object.hasOwn(source,"enable_support") && source.enable_support!=="0")
      throw new Error("Inherited enable_support must be explicit OFF; support ON requires a manual localhost override");
    if (Object.hasOwn(source,"support_type") &&
        (source.support_type!=="normal(auto)" || source.enable_support!=="0"))
      throw new Error("Inherited support_type requires normal(auto) and explicit enable_support=0");
    // The default style is an exact collection-only token. Keep the existing
    // explicit manual tree-style parser and its validation unchanged.
    const {support_style: inheritedStyle, ...otherSettings}=source;
    const inheritedSupportDefaults={};
    for(const [key,value] of Object.entries(INHERITED_SUPPORT_DEFAULTS)){
      if(!Object.hasOwn(source,key))continue;
      if(source[key]!==value || !hasInheritedSupportDefaultContext(source))
        throw new Error("Inherited support default "+key+" requires pinned value and explicit OFF/normal(auto)/default");
      inheritedSupportDefaults[key]=value;
      delete otherSettings[key];
    }
    const inheritedIroningDefaults={};
    for(const [key,value] of Object.entries(INHERITED_IRONING_OFF_DEFAULTS)){
      if(!Object.hasOwn(source,key))continue;
      if(source.ironing_type!=="no ironing" || source[key]!==value)
        throw new Error("Inherited ironing default "+key+" requires pinned value and explicit no ironing");
      inheritedIroningDefaults[key]=value;
      delete otherSettings[key];
    }
    const inheritedSpiralDefaults={};
    for(const [key,value] of Object.entries(INHERITED_SPIRAL_OFF_DEFAULTS)){
      if(!Object.hasOwn(source,key))continue;
      if(source.spiral_mode!=="0" || source[key]!==value)
        throw new Error("Inherited spiral default "+key+" requires pinned value and explicit spiral_mode=0");
      inheritedSpiralDefaults[key]=value;
      delete otherSettings[key];
    }
    const inheritedOverhangDefaults={};
    for(const [key,value] of Object.entries(INHERITED_OVERHANG_OFF_DEFAULTS)){
      if(!Object.hasOwn(source,key))continue;
      if(source.make_overhang_printable!=="0" || source[key]!==value)
        throw new Error("Inherited overhang default "+key+" requires pinned value and explicit make_overhang_printable=0");
      inheritedOverhangDefaults[key]=value;
      delete otherSettings[key];
    }
    const inheritedPrimeTowerDefaults={};
    for(const [key,value] of Object.entries(INHERITED_PRIME_TOWER_OFF_DEFAULTS)){
      if(!Object.hasOwn(source,key))continue;
      if(source.enable_prime_tower!=="0" || source[key]!==value)
        throw new Error("Inherited prime tower default "+key+" requires pinned value and explicit enable_prime_tower=0");
      inheritedPrimeTowerDefaults[key]=value;
      delete otherSettings[key];
    }
    fromCollection = {...parseTestProcessOverrides(otherSettings),...inheritedSupportDefaults,...inheritedIroningDefaults,...inheritedSpiralDefaults,...inheritedOverhangDefaults,...inheritedPrimeTowerDefaults};
    if (Object.hasOwn(source,"support_style"))
      fromCollection={...fromCollection,support_style:inheritedStyle};
  }
  const manual = processOverrides === null ? null
    : parseTestProcessOverrides(processOverrides);
  // Explicit user overrides take precedence, retaining the remaining inherited
  // process fields. Each source is independently allow-listed and bounded.
  // Do not let dormant tree profile defaults bypass manual ON tuple guards.
  // Explicit manual values still take precedence through the existing parser.
  if (fromCollection && manual?.enable_support==="1")
    for (const key of Object.keys(INHERITED_OFF_ONLY_TREE_DEFAULTS)) delete fromCollection[key];
  const effective=fromCollection && manual ? {...fromCollection, ...manual}
    : fromCollection ?? manual;
  // Admit only the explicitly witnessed Classic / InnerOuter context.
  // Do not guess inherited wall generator or order, even for toggle zero.
  if (manual && Object.hasOwn(manual,"precise_outer_wall") &&
      (manual.wall_generator!=="classic" || manual.wall_sequence!=="inner wall/outer wall"))
    throw new Error("Explicit precise_outer_wall requires explicit classic wall_generator and inner wall/outer wall sequence");
  // A manual wall mode change must not carry a witnessed inherited flag
  // into an unwitnessed context. Reject before allocating a native session.
  if (effective && Object.hasOwn(effective,"precise_outer_wall") &&
      (effective.wall_generator!=="classic" || effective.wall_sequence!=="inner wall/outer wall"))
    throw new Error("Effective precise_outer_wall requires classic InnerOuter context");
  // Zero selects a different algorithm. Require an explicit resolved percent
  // rather than silently relying on an unwitnessed native default or mm unit.
  if(effective?.support_threshold_angle==="0" && !Object.hasOwn(effective,"support_threshold_overlap"))
    throw new Error("Invalid zero support threshold angle: explicit support_threshold_overlap percent required");
  // The witnessed style is admitted only as an explicit three-field opt-in.
  if (manual && Object.hasOwn(manual,"support_style") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)"))
    throw new Error("Explicit support_style requires explicit enable_support=1 and support_type=tree(auto)");
  // Organic diameter is an independent key. Require the witnessed no-interface
  // and density settings explicitly, not inherited or guessed native defaults.
  if (manual && Object.hasOwn(manual,"tree_support_branch_diameter_organic") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="organic" ||
       manual.support_interface_top_layers!=="0" || manual.support_interface_bottom_layers!=="0" ||
       manual.support_base_pattern!=="rectilinear" || manual.support_base_pattern_spacing!=="2.5" ||
       manual.support_line_width!=="0.42"))
    throw new Error("Explicit tree_support_branch_diameter_organic requires organic tree(auto), support enabled, zero interfaces, rectilinear, spacing 2.5 and line width 0.42");
  // Two exact six-control tuples have independent paired raw witnesses.
  // Do not generalize this exception to omitted controls or a Cartesian product.
  const witnessedOrganicPair = manual?.tree_support_tip_diameter==="0.8" &&
    manual.tree_support_top_rate==="30%" && (
      (manual.tree_support_branch_diameter_organic==="5" && manual.tree_support_branch_distance_organic==="5" &&
       manual.tree_support_branch_angle_organic==="40" && manual.tree_support_angle_slow==="25") ||
      (manual.tree_support_branch_diameter_organic==="2" && manual.tree_support_branch_distance_organic==="1" &&
       manual.tree_support_branch_angle_organic==="55" && manual.tree_support_angle_slow==="35"));
  // Bounded diagnostic interior tuple; all six controls must be manual.
  const witnessedFractional=!!boundedOrganicFractionalTuple(manual);
  // Otherwise preserve the independent one-factor guards.
  if (manual && Object.hasOwn(manual,"tree_support_branch_distance_organic") &&
      manual.tree_support_branch_diameter_organic!=="2" && !witnessedOrganicPair && !witnessedFractional)
    throw new Error("Explicit tree_support_branch_distance_organic requires explicit tree_support_branch_diameter_organic=2 or an exact witnessed Organic pair");
  // Maximum angle is witnessed with explicit diameter 2 and distance 1 only.
  // Their existing guards enforce the remaining Organic fixture context.
  if (manual && Object.hasOwn(manual,"tree_support_branch_angle_organic") &&
      (manual.tree_support_branch_diameter_organic!=="2" || manual.tree_support_branch_distance_organic!=="1") && !witnessedOrganicPair && !witnessedFractional)
    throw new Error("Explicit tree_support_branch_angle_organic requires explicit Organic diameter 2 and distance 1 or an exact witnessed Organic pair");
  // Preferred angle is witnessed below explicit maximum 40 only; the existing
  // maximum-angle guard transitively requires diameter 2 and distance 1.
  if (manual && Object.hasOwn(manual,"tree_support_angle_slow") &&
      manual.tree_support_branch_angle_organic!=="40" && !witnessedOrganicPair && !witnessedFractional)
    throw new Error("Explicit tree_support_angle_slow requires explicit Organic maximum angle 40 or an exact witnessed Organic pair");
  // Tip diameter is witnessed with preferred 25 and all transitive Organic guards.
  if (manual && Object.hasOwn(manual,"tree_support_tip_diameter") &&
      manual.tree_support_angle_slow!=="25" && !witnessedOrganicPair && !witnessedFractional)
    throw new Error("Explicit tree_support_tip_diameter requires explicit Organic preferred angle 25 or an exact witnessed Organic pair");
  // Only two additional tip/density tuples have independent raw witnesses.
  // Keep all upstream one-factor/fixture guards intact.
  const witnessedOrganicTipDensityPair = manual?.tree_support_branch_diameter_organic==="2" &&
    manual.tree_support_branch_distance_organic==="1" &&
    manual.tree_support_branch_angle_organic==="40" && manual.tree_support_angle_slow==="25" &&
    ((manual.tree_support_tip_diameter==="0.6" && manual.tree_support_top_rate==="5%") ||
     (manual.tree_support_tip_diameter==="1.2" && manual.tree_support_top_rate==="35%"));
  if (manual && Object.hasOwn(manual,"tree_support_top_rate") &&
      manual.tree_support_tip_diameter!=="0.8" && !witnessedOrganicTipDensityPair && !witnessedFractional)
    throw new Error("Explicit tree_support_top_rate requires explicit Organic tip diameter 0.8 and its witnessed context or an exact witnessed tip/density pair");
  // Only the independently witnessed strong style uses this local diameter key.
  if (manual && Object.hasOwn(manual,"tree_support_branch_diameter") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong"))
    throw new Error("Explicit tree_support_branch_diameter requires enable_support=1, support_type=tree(auto), support_style=tree_strong");
  // Match the independently witnessed strong-tree angle fixture: diameter 5 mm.
  if (manual && Object.hasOwn(manual,"tree_support_branch_angle") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong" || manual.tree_support_branch_diameter!=="5"))
    throw new Error("Explicit tree_support_branch_angle requires enable_support=1, support_type=tree(auto), support_style=tree_strong and tree_support_branch_diameter=5");
  // Taper is witnessed only with both fixed branch geometry controls explicit.
  if (manual && Object.hasOwn(manual,"tree_support_branch_diameter_angle") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong" || manual.tree_support_branch_diameter!=="5" || manual.tree_support_branch_angle!=="40"))
    throw new Error("Explicit tree_support_branch_diameter_angle requires enable_support=1, support_type=tree(auto), support_style=tree_strong, tree_support_branch_diameter=5 and tree_support_branch_angle=40");
  // Contact distance is witnessed with all three fixed branch geometry controls explicit.
  if (manual && Object.hasOwn(manual,"tree_support_branch_distance") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong" || manual.tree_support_branch_diameter!=="5" || manual.tree_support_branch_angle!=="40" || manual.tree_support_branch_diameter_angle!=="5"))
    throw new Error("Explicit tree_support_branch_distance requires enable_support=1, support_type=tree(auto), support_style=tree_strong, tree_support_branch_diameter=5, tree_support_branch_angle=40 and tree_support_branch_diameter_angle=5");
  // Explicit wall count (including automatic 0) is witnessed only with all four fixed branch controls.
  if (manual && Object.hasOwn(manual,"tree_support_wall_count") &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong" || manual.tree_support_branch_diameter!=="5" || manual.tree_support_branch_angle!=="40" || manual.tree_support_branch_diameter_angle!=="5" || manual.tree_support_branch_distance!=="5"))
    throw new Error("Explicit tree_support_wall_count requires enable_support=1, support_type=tree(auto), support_style=tree_strong, tree_support_branch_diameter=5, tree_support_branch_angle=40, tree_support_branch_diameter_angle=5 and tree_support_branch_distance=5");
  // Hollow, Lightning and grid are witnessed only on the strong-tree auto-wall fixture, without interfaces.
  if (["hollow","lightning","rectilinear-grid"].includes(manual?.support_base_pattern) &&
      (manual.enable_support!=="1" || manual.support_type!=="tree(auto)" || manual.support_style!=="tree_strong" || manual.tree_support_branch_diameter!=="5" || manual.tree_support_branch_angle!=="40" || manual.tree_support_branch_diameter_angle!=="5" || manual.tree_support_branch_distance!=="5" || manual.tree_support_wall_count!=="0" || manual.support_interface_top_layers!=="0" || manual.support_interface_bottom_layers!=="0"))
    throw new Error(`Explicit support_base_pattern=${manual.support_base_pattern} requires witnessed strong-tree auto walls, fixed branch controls and zero top/bottom interfaces`);
  // Keep Lightning and grid density controls at the witnessed values.
  if (["lightning","rectilinear-grid"].includes(manual?.support_base_pattern) &&
      (manual.support_base_pattern_spacing!=="2.5" || manual.support_line_width!=="0.42"))
    throw new Error(`Explicit support_base_pattern=${manual.support_base_pattern} requires explicit support_base_pattern_spacing=2.5 and support_line_width=0.42`);
  // A manually selected strategy still requires enabled support. The only
  // inherited strategy is normal(auto) with OFF; it cannot opt in to support.
  if (effective && Object.hasOwn(effective,"support_type")) {
    if (effective.enable_support!=="1" &&
        (Object.hasOwn(manual??{},"support_type") || effective.enable_support!=="0" ||
         effective.support_type!=="normal(auto)"))
      throw new Error("Explicit support_type requires enable_support=1");
    if (effective.support_type==="tree(auto)" &&
        Object.hasOwn(effective,"support_expansion") && effective.support_expansion!=="0")
      throw new Error("Nonzero normal support_expansion is not verified for tree(auto)");
  }
  return effective;
}

// Guard the session.init side of the restricted local bridge as strictly as
// process applyProfile. Even a direct caller must not smuggle native printer
// G-code, extra settings, or multi-extruder vectors into a supposedly vetted
// single-tool diagnostic collection. These limits do NOT certify printability.
const MACHINE_INIT_BOUNDS=Object.freeze({
  nozzle_diameter:[0.2,1.2], printable_height:[10,1000],
});
// Same bounded localhost-only retraction vector contract as the resolver.
// Zero length disables retraction; zero deretraction speed uses native fallback.
const MACHINE_INIT_VECTORS=Object.freeze({
  retraction_length:[0,10],retraction_speed:[1,100],deretraction_speed:[0,100],
  // Pinned coFloats in mm; zero is an explicit threshold, not absence.
  retraction_minimum_travel:[0,100],
  // Nonnegative restart compensation only; local diagnostic limit in mm.
  retract_restart_extra:[0,2],
  z_hop:[0,5],travel_slope:[1,90],
  // Absolute Z in mm, locally bounded; zero below means no upper limit.
  retract_lift_above:[0,1000],retract_lift_below:[0,1000],
  // Local diagnostic bound, not an upstream maximum.
  wipe_distance:[0,20],
});
const MACHINE_Z_HOP_TYPES=new Set(['Auto Lift','Normal Lift','Slope Lift','Spiral Lift']);
const FILAMENT_INIT_SCALARS=Object.freeze({
  nozzle_temperature:[160,290], bed_temperature:[0,120],
});
const FILAMENT_INIT_VECTORS=Object.freeze({
  nozzle_temperature_initial_layer:[160,290],
  filament_flow_ratio:[0.5,1.5],
  filament_diameter:[1,3],
  filament_max_volumetric_speed:[0.1,200],
});
// Match the restricted resolver, but independently validate the init boundary.
const FILAMENT_RETRACTION_INIT_VECTORS=Object.freeze({
  filament_retraction_length:[0,10],filament_retraction_speed:[1,100],
  filament_deretraction_speed:[0,100],filament_z_hop:[0,5],
  filament_wipe_distance:[0,20],
  // Pinned nullable coFloats; same local diagnostic bounds as machine threshold.
  filament_retraction_minimum_travel:[0,100],
  filament_retract_restart_extra:[0,2],
  // Nullable absolute-Z lift gates; zero upper limit means unbounded.
  filament_retract_lift_above:[0,1000],filament_retract_lift_below:[0,1000],
});
const PLATE_INIT_FIELDS=Object.freeze({
  "High Temp Plate":"hot_plate_temp",
  "Cool Plate":"cool_plate_temp",
  "Engineering Plate":"eng_plate_temp",
  "Textured PEI Plate":"textured_plate_temp",
  "Textured Cool Plate":"textured_cool_plate_temp",
  "Supertack Plate":"supertack_plate_temp",
});
const PLATE_TEMPERATURE_BOUNDS=[0,120];

function isFlatRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
     Object.getPrototypeOf(value) === null);
}
function boundedNativeNumber(value,key,bounds,vector=false) {
  if (vector) {
    if (!Array.isArray(value) || value.length !== 1 || !(0 in value))
      throw new Error("Expected single-tool native vector for " + key);
    value=value[0];
  } else if (Array.isArray(value))
    throw new Error("Unexpected vector for " + key);
  if ((typeof value !== "string" && typeof value !== "number") ||
      !/^\d+(?:\.\d+)?$/.test(String(value).trim()))
    throw new Error("Invalid restricted native number for " + key);
  const number=Number(value);
  if (!Number.isFinite(number) || number<bounds[0] || number>bounds[1])
    throw new Error("Restricted native init value outside diagnostic bounds: " + key);
  const normalized=String(number);
  return vector?[normalized]:normalized;
}

export function makeRestrictedInitConfig(profileCollection=null) {
  if (profileCollection === null) return GENERIC_PLA_TEST_CONFIG;
  if (!isFlatRecord(profileCollection) ||
      !isFlatRecord(profileCollection.machine?.settings) ||
      !isFlatRecord(profileCollection.filament?.settings))
    throw new Error("Expected resolved restricted machine and filament settings.");
  const machine=Object.create(null), filament=Object.create(null);
  for (const [key,value] of Object.entries(profileCollection.machine.settings)) {
    if (Object.hasOwn(MACHINE_INIT_BOUNDS,key))
      machine[key]=boundedNativeNumber(value,key,MACHINE_INIT_BOUNDS[key]);
    else if (Object.hasOwn(MACHINE_INIT_VECTORS,key))
      machine[key]=boundedNativeNumber(value,key,MACHINE_INIT_VECTORS[key],true);
    else if (WITNESSED_MACHINE_LIMIT_KEYS.includes(key)) {
      const wire=witnessedMachineLimitWire(key,value);
      if(!wire)throw new Error("Invalid witnessed machine acceleration limit vector");
      machine[key]=wire;
    }
    else if (key==="z_offset") {
      if(value!=="0" || (profileCollection.machine.unsupported??[]).includes(key))
        throw new Error("Invalid restricted neutral Z offset");
      machine[key]="0";
    }
    else if (key==="use_firmware_retraction") {
      if(value!=="0" || (profileCollection.machine.unsupported??[]).includes(key))
        throw new Error("Invalid restricted firmware retraction OFF token");
      machine[key]="0";
    }
    else if (key==="support_air_filtration") {
      if(value!=="0" || (profileCollection.machine.unsupported??[]).includes(key))
        throw new Error("Invalid restricted air filtration capability OFF token");
      machine[key]="0";
    }
    else if (PINNED_ZERO_MIN_FEED_KEYS.includes(key)) {
      if(!isPinnedZeroMinFeedWire(key,value))throw new Error("Invalid pinned zero minimum feedrate: "+key);
      machine[key]=value;
    }
    else if (WITNESSED_INPUT_SHAPING_KEYS.includes(key)) {
      const wire=witnessedInputShapingWire(key,value);
      if(wire===null)throw new Error("Invalid witnessed input shaping scalar: "+key);
      machine[key]=wire;
    }
    else if (PINNED_RELATIVE_E_KEYS.includes(key)) {
      // Validate the exact atomic pair and complete Marlin envelope below.
      machine[key]=value;
    }
    else if (key==="gcode_flavor"||key==="emit_machine_limits_to_gcode") {
      // Validate the complete bundle after all machine keys have been read.
      machine[key]=value;
    }
    else if (key==="wipe"||key==="retract_when_changing_layer") {
      if(!Array.isArray(value)||value.length!==1||(value[0]!=="0"&&value[0]!=="1"))
        throw new Error("Invalid single-tool native "+(key==="wipe"?"wipe toggle":key)+" vector");
      machine[key]=[value[0]];
    } else if ((key==="retract_before_wipe" || key==="retract_after_wipe")) {
      const token=Array.isArray(value)&&value.length===1?value[0]:null;
      if(typeof token!=="string"||!/^\d+(?:\.\d+)?%$/.test(token)||Number(token.slice(0,-1))>100)
        throw new Error("Invalid single-tool native "+key.replaceAll("_","-")+" percent vector");
      machine[key]=[String(Number(token.slice(0,-1)))+"%"];
    } else if (key==="z_hop_types") {
      if(!Array.isArray(value)||value.length!==1||!MACHINE_Z_HOP_TYPES.has(value[0]))
        throw new Error("Invalid single-tool native Z-hop type vector");
      machine[key]=[value[0]];
    } else throw new Error("Unsupported restricted machine init key: " + key);
  }
  if ((Object.hasOwn(machine,"gcode_flavor")||Object.hasOwn(machine,"emit_machine_limits_to_gcode")) &&
      !witnessedMachineEnvelopeControls(machine,profileCollection.machine.unsupported??[]))
    throw new Error("Unsupported restricted machine init key: incomplete or invalid machine envelope controls");
  if (PINNED_RELATIVE_E_KEYS.some(key=>Object.hasOwn(machine,key))) {
    const pair=pinnedRelativeEControls(machine,profileCollection.machine.unsupported??[]);
    if(!pair)throw new Error("Unsupported restricted machine init key: invalid relative E reset pair");
    Object.assign(machine,pair); // Fixed literal; never execute caller-selected G-code.
  }
  if (!Object.hasOwn(machine,"nozzle_diameter") ||
      !Object.hasOwn(machine,"printable_height"))
    throw new Error("Restricted machine requires nozzle diameter and printable height.");

  const plateFields=new Set(Object.values(PLATE_INIT_FIELDS));
  for (const [key,value] of Object.entries(profileCollection.filament.settings)) {
    if (key==="filament_type") {
      // Do not silently apply the generic PLA baseline to PETG/ABS/etc.
      // The current tested one-slicer-api session.init wire value is scalar.
      if (value!=="PLA")
        throw new Error("Only PLA filament_type is verified for restricted WASM init");
      filament.filament_type=value;
    } else if (Object.hasOwn(FILAMENT_INIT_SCALARS,key))
      filament[key]=boundedNativeNumber(value,key,FILAMENT_INIT_SCALARS[key]);
    else if (Object.hasOwn(FILAMENT_INIT_VECTORS,key))
      filament[key]=boundedNativeNumber(value,key,FILAMENT_INIT_VECTORS[key],true);
    else if (key==="filament_density"||key==="filament_cost") {
      // Independently guard single-slot statistics before native init.
      // Zero is explicit, not an instruction to substitute a material default.
      const token=Array.isArray(value)&&value.length===1?value[0]:null;
      const max=key==="filament_density"?30:10000000;
      if(typeof token!=="string"||token.trim()!==token||
        !/^(?:0|[1-9][0-9]{0,7})(?:\.\d{1,12})?$/.test(token)||Number(token)>max)
        throw new Error("Invalid single-slot material statistic: "+key);
      filament[key]=[token];
    } else if (key==="filament_shrink"||key==="filament_shrinkage_compensation_z") {
      // Local diagnostic wire only. Do not scale scene geometry here or
      // assume post-compensation collision clearance.
      const raw=value;
      const token=Array.isArray(raw)&&raw.length===1?raw[0]:null;
      if(typeof token!=="string"||token.trim()!==token||
        !/^(?:[1-9][0-9]{1,2})(?:\.\d{1,6})?%$/.test(token)||
        Number(token.slice(0,-1))<95||Number(token.slice(0,-1))>105)
        throw new Error("Invalid single-slot shrinkage percentage: "+key);
      filament[key]=[token];
    } else if (["temperature_vitrification","nozzle_temperature_range_low","nozzle_temperature_range_high"].includes(key)) {
      // Metadata only; never turn recommendations into heater setpoints.
      const token=Array.isArray(value)&&value.length===1?value[0]:null;
      if(typeof token!=="string"||token.trim()!==token||
        !/^(?:0|[1-9][0-9]{0,2})$/.test(token)||Number(token)>300)
        throw new Error("Invalid single-slot material temperature: "+key);
      filament[key]=[token];
    } else if (key==="required_nozzle_HRC") {
      // Material requirement only, not evidence of actual nozzle hardness.
      const token=Array.isArray(value)&&value.length===1?value[0]:null;
      if(typeof token!=="string"||token.trim()!==token||
        !/^(?:0|[1-9][0-9]{0,2})$/.test(token)||Number(token)>500)
        throw new Error("Invalid single-slot "+key);
      filament[key]=[token];
    } else if (key==="filament_soluble"||key==="filament_is_support"||key==="activate_air_filtration") {
      // Do not enable soluble/support material routing or exhaust fan control in this lab path.
      if(!Array.isArray(value)||value.length!==1||value[0]!=="0")
        throw new Error("Only explicit single-slot OFF is verified for "+key);
      filament[key]=["0"];
    } else if (key==="overhang_fan_threshold") {
      // Independently guard the local init boundary: no slot selection or
      // coercion of scalar, numeric, nullable or unknown enum values.
      if(!Array.isArray(value)||value.length!==1||!["0%","10%","25%","50%","75%","95%"].includes(value[0]))
        throw new Error("Invalid single-slot overhang_fan_threshold enum");
      filament[key]=[value[0]];
    } else if (key==="overhang_fan_speed"||key==="additional_cooling_fan_speed") {
      if(!Array.isArray(value)||value.length!==1||typeof value[0]!=="string"||
        !/^(?:0|[1-9][0-9]?|100)$/.test(value[0]))
        throw new Error("Invalid single-slot "+key+" integer percent");
      filament[key]=[value[0]];
    } else if (key==="fan_min_speed"||key==="fan_max_speed") {
      // Independently validate the source-pinned coFloats at the init boundary.
      const raw=value;
      if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]?|100)(?:\.\d{1,12})?$/.test(raw[0])||Number(raw[0])>100)
        throw new Error("Invalid single-slot cooling percent: "+key);
      filament[key]=[raw[0]];
    } else if (key==="close_fan_the_first_x_layers"||key==="full_fan_speed_layer") {
      // Independently guard the restricted native init boundary.
      const raw=value;
      if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)$/.test(raw[0]))
        throw new Error("Invalid single-slot cooling layer count: "+key);
      filament[key]=[raw[0]];
    } else if (key==="fan_cooling_layer_time"||key==="slow_down_layer_time") {
      // Independent restricted wire check, in seconds (not percentages).
      const raw=value;
      if(!Array.isArray(raw)||raw.length!==1||typeof raw[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)(?:\.\d{1,12})?$/.test(raw[0])||Number(raw[0])>1000)
        throw new Error("Invalid single-slot cooling layer time: "+key);
      filament[key]=[raw[0]];
    } else if (["slow_down_for_layer_cooling","reduce_fan_stop_start_freq","dont_slow_down_outer_wall"].includes(key)) {
      if(!Array.isArray(value)||value.length!==1||!["0","1"].includes(value[0]))
        throw new Error("Invalid single-slot "+key+" boolean");
      filament[key]=[value[0]];
    } else if (key==="slow_down_min_speed") {
      // Independent wire check: mm/s, with a lab-only safety ceiling.
      if(!Array.isArray(value)||value.length!==1||typeof value[0]!=="string"||
          !/^(?:0|[1-9][0-9]{0,2}|1000)(?:\.\d{1,12})?$/.test(value[0])||Number(value[0])>1000)
        throw new Error("Invalid single-slot slow_down_min_speed mm/s");
      filament[key]=[value[0]];
    } else if (Object.hasOwn(FILAMENT_RETRACTION_INIT_VECTORS,key)) {
      if(Array.isArray(value)&&value.length===1&&value[0]==="nil")
        filament[key]=["nil"];
      else
        filament[key]=boundedNativeNumber(value,key,FILAMENT_RETRACTION_INIT_VECTORS[key],true);
    } else if (key==="filament_retract_before_wipe"||key==="filament_retract_after_wipe") {
      const token=Array.isArray(value)&&value.length===1?value[0]:null;
      if(token!=="nil"&&(typeof token!=="string"||!/^\d+(?:\.\d+)?%$/.test(token)||Number(token.slice(0,-1))>100))
        throw new Error("Invalid single-tool nullable filament wipe percent: "+key);
      filament[key]=[token==="nil"?token:String(Number(token.slice(0,-1)))+"%"];
    } else if (key==="filament_wipe"||key==="filament_retract_when_changing_layer") {
      if(!Array.isArray(value)||value.length!==1||!["0","1","nil"].includes(value[0]))
        throw new Error("Invalid single-tool nullable filament "+(key==="filament_wipe"?"wipe toggle":key));
      filament[key]=[value[0]];
    } else if (key==="filament_z_hop_types") {
      if(!Array.isArray(value)||value.length!==1||
        (value[0]!=="nil"&&!MACHINE_Z_HOP_TYPES.has(value[0])))
        throw new Error("Invalid single-tool nullable filament Z-hop type");
      filament[key]=[value[0]];
    } else if (key==="curr_bed_type") {
      if (typeof value!=="string" || !Object.hasOwn(PLATE_INIT_FIELDS,value))
        throw new Error("Unsupported restricted native bed type");
      filament[key]=value;
    } else if (plateFields.has(key) ||
               (key.endsWith("_initial_layer") &&
                plateFields.has(key.slice(0,-"_initial_layer".length))))
      filament[key]=boundedNativeNumber(value,key,PLATE_TEMPERATURE_BOUNDS,true);
    else throw new Error("Unsupported restricted filament init key: " + key);
  }
  if(filament.nozzle_temperature_range_low&&filament.nozzle_temperature_range_high&&
    Number(filament.nozzle_temperature_range_low[0])>Number(filament.nozzle_temperature_range_high[0]))
    throw new Error("Inverted nozzle_temperature_range_low/high");
  if (!Object.hasOwn(filament,"nozzle_temperature"))
    throw new Error("Restricted filament requires a nozzle temperature.");
  const plate=filament.curr_bed_type;
  const selectedPlateKey=plate===undefined?null:PLATE_INIT_FIELDS[plate];
  const allPlateKeys=Object.keys(filament).filter(key=>plateFields.has(key) ||
    (key.endsWith("_initial_layer") &&
      plateFields.has(key.slice(0,-"_initial_layer".length))));
  if (selectedPlateKey===null) {
    // Upstream may carry a legacy scalar bed_temperature without selecting
    // a native plate enum. Preserve that bounded fallback, but never infer
    // or forward any plate-specific vectors without an explicit choice.
    if (allPlateKeys.length)
      throw new Error("Native plate vectors require an explicit plate choice.");
  } else {
    if (!Object.hasOwn(filament,selectedPlateKey) ||
        !Object.hasOwn(filament,"bed_temperature") ||
        allPlateKeys.some(key=>key!==selectedPlateKey &&
          key!==selectedPlateKey+"_initial_layer") ||
        Number(filament.bed_temperature)!==Number(filament[selectedPlateKey][0]))
      throw new Error("Native plate and selected temperature vector disagree.");
  }
  return {...GENERIC_PLA_TEST_CONFIG,...machine,...filament};
}

export async function sliceMultiStlWithEngine(engine, items, onProgress, processOverrides = null, profileCollection = null, previewAssumptions = {}) {
  if (!engine || typeof engine.createSession !== "function")
    throw new Error("Verified OrcaSlicer engine must be loaded before slicing.");
  // Validate before creating the native WASM session (fail closed).
  const effectiveProcess = resolveRestrictedProcessSettings(processOverrides, profileCollection);
  const base = makeRestrictedInitConfig(profileCollection);
  // Pinned OrcaSlicer v2.5.0 PrintConfig.cpp and PrintConfig.hpp register
  // `enable_support` (not `support_enable`). The pinned OrcaWasm smoke
  // fixture used the latter spelling, but its bridge silently skips unknown
  // keys in init and native-json. Keep the exact validated native key on
  // BOTH paths. This remains an explicit isolated-localhost opt-in only.
  const hasSupportToggle = effectiveProcess !== null &&
    Object.hasOwn(effectiveProcess,"enable_support");
  // Retain the previous diagnostic 70-degree fallback only when the
  // caller explicitly toggles support without specifying an angle. An
  // inherited/manual angle alone must never enable support or choose a type.
  const threshold = effectiveProcess?.support_threshold_angle;
  const explicitStrategy = effectiveProcess && Object.hasOwn(effectiveProcess,"support_type");
  const supportType = explicitStrategy ? effectiveProcess.support_type : "normal(auto)";
  const explicitStyle = Object.hasOwn(effectiveProcess??{},"support_style");
  const supportStyle = effectiveProcess?.support_style ?? "default";
  const manualStrategy = Object.hasOwn(processOverrides??{},"support_type");
  // Inherited OFF is not an explicit manual support-generation experiment:
  // forward the flag, and an angle only if supplied, without synthesizing
  // a support strategy or a 70-degree fallback.
  const manualSupportToggle=hasSupportToggle && processOverrides!==null &&
    Object.hasOwn(processOverrides,"enable_support");
  const initConfig = manualSupportToggle
    ? {...base,enable_support:effectiveProcess.enable_support,
        support_type:supportType,support_threshold_angle:threshold===undefined?70:Number(threshold),
        ...((manualStrategy||explicitStyle)?{support_style:supportStyle}:{})}
    : hasSupportToggle
      ? {...base,enable_support:"0",...(explicitStrategy?{support_type:supportType}:{}),...(explicitStyle?{support_style:supportStyle}:{}),...(threshold===undefined?{}:{support_threshold_angle:Number(threshold)})}
      : base;
  const appliedProcess = effectiveProcess===null ? null : {...effectiveProcess};
  if (manualSupportToggle) {
    appliedProcess.support_type=supportType;
    if (manualStrategy) appliedProcess.support_style=supportStyle;
    if (threshold===undefined) appliedProcess.support_threshold_angle=70;
  }
  const session = await engine.createSession();
  try {
    await session.init(encode(initConfig));
    if (appliedProcess !== null && Object.keys(appliedProcess).length>0) {
      // The support toggle is session-init only. All other bounded process
      // keys still reach native-json once, before objects and slicing.
      await session.applyProfile("orca.native-json", encode(appliedProcess));
    }
    const project = makeMultiStlProject(items);
    await session.setObjects(project.blob, project.manifest);
    const response = await session.slice({
      schemaVersion: "0.7.0",
      plateSelection: "selected",
      plateIds: ["plate-0"],
      includeGcode: true,
      includeStatistics: true,
    }, {onProgress});
    const result = response?.plateResults?.find(plate => plate.plateId === "plate-0");
    const asset = result?.assets?.find(item => item.kind === "gcode");
    if (response?.schemaVersion !== "0.7.0" || !asset?.id)
      throw new Error("Engine did not return a plate-0 G-code asset.");
    const gcode = await session.getAsset(asset.id);
    if (!(gcode instanceof Uint8Array) || gcode.byteLength < 200)
      throw new Error("Engine returned empty or suspiciously short G-code.");
    const gcodeText = new TextDecoder().decode(gcode);
    if (!/(?:^|\n)G1\s/m.test(gcodeText))
      throw new Error("Generated G-code has no G1 motion commands.");
    // Only the validated, forwarded init setting is provenance for the
    // local preview. Do not infer a dialect from G-code or native defaults.
    // This is the requested dialect, not an engine readback assertion.
    const previewOptions = Object.hasOwn(initConfig,"gcode_flavor")
      ? {gcodeFlavor:initConfig.gcode_flavor} : {};
    // Explicit caller attestation of single-filament length E and length/min F.
    // Use only a validated and forwarded profile diameter; no generic default
    // or native readback claim. The parser still refuses explicit mode switches.
    if (previewAssumptions?.assumeSingleLinearE===true &&
        Object.hasOwn(profileCollection?.filament?.settings??{},"filament_diameter") &&
        Array.isArray(initConfig.filament_diameter) && initConfig.filament_diameter.length===1) {
      const diameter=Number(initConfig.filament_diameter[0]);
      if(Number.isFinite(diameter)&&diameter>=1&&diameter<=3)
        previewOptions.assumedLinearFilamentDiameterMm=diameter;
    }
    return {gcode, statistics: result?.statistics ?? null, response, previewOptions};
  } finally {
    await session.dispose();
  }
}
