// Local test overrides for the pinned OrcaSlicer one-slicer-api.
// These are process overrides ONLY, not a complete machine/material preset.
// Native profile JSON uses flat scalar keys; do not silently accept unknown
// machine settings, inherited profile trees, or untrusted executable content.
const LIMITS = {
  layer_height: [0.06,0.4],
  // Pinned CR-10 one-layer and isolated three-layer taper witnesses.
  // Local bounds only: absolute 0..0.15 mm, integer 1..3 layers.
  elefant_foot_compensation: [0,0.15],
  elefant_foot_compensation_layers: [1,3],
  // Isolated independent signed contour and hole witnesses, absolute mm.
  xy_contour_compensation: [-0.15,0.15],
  xy_hole_compensation: [-0.15,0.15],
  // Native coFloatOrPercent, relative to nozzle diameter (not line width).
  // Local diagnostic caps only: 0..0.20 mm or 0..50%.
  seam_gap: [0,0.20],
  // First-layer physical height in mm, NOT an inferred percentage of layer_height.
  initial_layer_print_height: [0.06,0.5],
  // Native process line_width in absolute mm only (not e.g. 105%).
  // Pinned CR-10 0.20mm Standard uses 0.42 mm.
  line_width: [0.1,2],
  // Pinned Creality process first-layer width: absolute mm only.
  // Do not infer it from common line_width or initial-layer height.
  initial_layer_line_width: [0.1,2],
  // Explicit outer-wall path width is independent of the general width.
  // Only bounded absolute mm, not percentages or multiple extruders.
  outer_wall_line_width: [0.1,2],
  // Independently preserve the source-pinned native inner-wall width.
  // Only bounded absolute mm; %, vectors and inferred defaults are excluded.
  inner_wall_line_width: [0.1,2],
  // Independently carry the native sparse-infill width in absolute mm only.
  // The pinned CR-10 0.20mm process uses 0.45 mm; no relative widths.
  // Independent absolute top-surface width for the localhost WASM proof.
  top_surface_line_width: [0.1,2],
  sparse_infill_line_width: [0.1,2],
  // Independently forward pinned CR-10 internal solid infill extrusion width.
  // Local diagnostic only: absolute mm, no percentage or nozzle vectors.
  internal_solid_infill_line_width: [0.1,2],
  // Source-pinned CR-10 0.20mm Standard uses skirt_loops=2. Integer loops
  // only; enabling a skirt here is a localhost diagnostic, not print approval.
  skirt_loops: [0,10],
  // Native absolute brim width; bounded to witnessed 0..5 mm, localhost only.
  // Only witnessed brim modes are admitted separately.
  brim_width: [0,5],
  // Native absolute gap: only the witnessed 0..0.6 mm interval.
  brim_object_gap: [0,0.6],
  // Native degrees; local bound 0..125, endpoints witnessed on a cube.
  brim_ears_max_angle: [0,125],
  // OrcaSlicer v2.5.0 PrintConfig.cpp: skirt_distance is a coFloat
  // with range 0..60 mm, default 2 mm. Local diagnostic only.
  skirt_distance: [0,60],
  // Native coInt: number of skirt layers, NOT millimetres.
  // Local diagnostic only; zero/negative and fractional modes are not vetted.
  skirt_height: [1,20],
  // Native v2.5.0 coFloat skirt speed (mm/s): 0 means native fallback.
  // 300 is a conservative local test-only ceiling, not a machine limit.
  skirt_speed: [0,300],
  wall_loops: [1,8],
  sparse_infill_density: [0,100],
  // Pinned native v2.5.0 process angle in degrees, never % or vector.
  infill_direction: [0,360],
  // Native normal solid angle; bounded decimal scalar, no negative sentinel.
  solid_infill_direction: [0,360],
  // Fixed skin angles: native default sentinel or bounded decimal degrees.
  top_layer_direction: [-1,360],
  bottom_layer_direction: [-1,360],
  // Pinned native coPercent, relative to inner_wall_line_width (not mm).
  // The localhost adapter accepts only explicit percentages from 0 to 100.
  infill_wall_overlap: [0,100],
  // Independent solid-skin percentage; local witnessed range only.
  top_bottom_infill_wall_overlap: [0,30],
  // Pinned v2.5.0 external bridge: 0 = automatic, 180 = zero absolute angle.
  bridge_angle: [0,180],
  // Native coPercent: preserve explicit %, including values above 100.
  bridge_density: [10,125],
  // Native coFloat area in mm², not density or a percentage. Local cap only.
  minimum_sparse_infill_area: [0,10000],
  // Native coFloatOrPercent, relative to sparse_infill_line_width.
  // Local caps: 1000 mm (native unlimited sentinel) or 1000%.
  infill_anchor: [0,1000],
  infill_anchor_max: [0,1000],
  // Native coFloatOrPercent relative to nozzle diameter; 0 uses nozzle diameter.
  // Local absolute cap 2 mm, percent cap 100%; native also clamps to nozzle.
  infill_combination_max_layer_height: [0,2],
  top_shell_layers: [0,12],
  bottom_shell_layers: [0,12],
  // Native v2.5.0 coFloat minimum shell thickness in millimetres.
  // The pinned CR-10 child uses 0.8 mm top, 0 mm bottom (disabled).
  // 0..5 mm is a conservative LOCAL test bound, not the native maximum.
  top_shell_thickness: [0,5],
  bottom_shell_thickness: [0,5],
  // Absolute millimetres/second for localhost WASM tests only.
  // Percentages and vendor-specific relative speed modes remain unsupported.
  outer_wall_speed: [1,800],
  inner_wall_speed: [1,800],
  travel_speed: [1,1500],
  // Pinned v2.5.0 process profiles also use these four absolute mm/s
  // deposition speeds. No percentages, vectors or relative defaults here.
  sparse_infill_speed: [1,800],
  internal_solid_infill_speed: [1,800],
  top_surface_speed: [1,800],
  gap_infill_speed: [1,800],
  // Pinned CR-10 0.20mm Standard sets bridge_speed to absolute 50 mm/s.
  // Only bounded absolute speed is accepted; percentages are rejected.
  bridge_speed: [1,800],
  // Native bridge_flow is a scalar extrusion multiplier, not a speed or %.
  // This diagnostic range is deliberately narrower than real printer profiles.
  bridge_flow: [0.1,2],
  // Distinct native v2.5.0 internal-bridge extrusion multiplier. Pinned
  // CR-10 0.20mm Standard sets 1 while bridge_flow is 0.95; do not alias.
  // Localhost test only: reject percentages and multi-nozzle vectors.
  internal_bridge_flow: [0.1,2],
  // Native coFloat bottom-surface extrusion multiplier; local positive range.
  bottom_solid_infill_flow_ratio: [0.1,2],
  // Pinned coFloat object multiplier; upstream recommended interval, localhost only.
  print_flow_ratio: [0.95,1.05],
  // Native coFloat brim multiplier; only the real-witness interval.
  brim_flow_ratio: [0.8,1.2],
  // Native first-layer scalar, restricted to isolated real-witness interval.
  first_layer_flow_ratio: [0.8,1.2],
  outer_wall_flow_ratio: [0.8,1.2],
  inner_wall_flow_ratio: [0.8,1.2],
  sparse_infill_flow_ratio: [0.8,1.2],
  internal_solid_infill_flow_ratio: [0.8,1.2],
  gap_fill_flow_ratio: [0.8,1.2],
  overhang_flow_ratio: [0.8,1.2],
  support_flow_ratio: [0.8,1.2],
  support_interface_flow_ratio: [0.8,1.2],
  // Native nullable coFloats nozzle vector; only one explicit positive slot.
  // Official CR-10 serializes that slot as a numeric string.
  top_solid_infill_flow_ratio: [0.1,2],
  // Pinned v2.5.0 Creality first-layer print speed: 15 mm/s absolute.
  // This is independent of first-layer infill and travel speed.
  initial_layer_speed: [1,800],
  // Source-pinned CR-10 first-layer infill is 20 mm/s, not the
  // first-layer perimeter speed. No relative percentages or vectors.
  initial_layer_infill_speed: [1,800],
  // Native coFloatOrPercent: a first-layer travel percentage is relative to
  // travel_speed, never an absolute mm/s value. Explicit local test only.
  initial_layer_travel_speed: [1,1500],
  // Native scalar FloatOrPercent, relative to travel_speed. Local caps only.
  wipe_speed: [0,1500],
  // Validated absolute native settings; support generation remains unverified.
  // Normal-auto angle: 0 selects overlap mode; otherwise 10..70 only.
  // Restricted intervals witnessed on the fixed sphere, not print recommendations.
  support_threshold_angle: [0,70],
  support_threshold_overlap: [10,90],
  support_base_pattern_spacing: [1,4],
  support_interface_spacing: [0,0.8],
  support_bottom_interface_spacing: [0,0.8],
  support_bottom_z_distance: [0.2,0.8],
  support_top_z_distance: [0.2,0.8],
  // Normal support mid-web XY gap witness; first-layer gap is independent.
  support_object_xy_distance: [0.2,1.2],
  // Independent first-layer clearance, witnessed on the inverted-L fixture.
  support_object_first_layer_gap: [0.2,1.2],
  // Flat-bed normal support base expansion witness; not a raft or tree parity claim.
  raft_first_layer_expansion: [0,4],
  // Positive/zero normal support only; negative upstream expand assertion requires native comparison.
  support_expansion: [0,1],
  // Non-Organic strong-tree witness only; local interval, not native 1..10 mm.
  tree_support_branch_diameter: [2,8],
  // Organic-specific endpoints only; do not infer the interval from two witnesses.
  tree_support_branch_diameter_organic: [2,5],
  // Organic node distance: only the independently witnessed endpoints.
  tree_support_branch_distance_organic: [1,5],
  // Organic maximum angle: three independently witnessed values, not an interval.
  tree_support_branch_angle_organic: [30,55],
  // Organic preferred angle: discrete values witnessed below fixed maximum 40.
  tree_support_angle_slow: [10,35],
  // Organic tip diameter: only three independently witnessed values.
  tree_support_tip_diameter: [0.6,1.2],
  // Explicit percent tokens, only independently witnessed values.
  tree_support_top_rate: [5,35],
  // Local strong-tree angle interval witnessed at its endpoints.
  tree_support_branch_angle: [10,55],
  // Non-Organic strong-tree taper, witnessed with diameter 5 and movement angle 40.
  tree_support_branch_diameter_angle: [0,15],
  // Non-Organic strong-tree contact sampling distance, witnessed at endpoints.
  tree_support_branch_distance: [2,8],
  // Strong-tree support wall counts; zero is the witnessed automatic mode.
  tree_support_wall_count: [0,2],
  support_interface_top_layers: [0,3],
  support_interface_bottom_layers: [-1,3],
  support_line_width: [0.1,2],
  support_speed: [1,800],
  support_interface_speed: [1,800],
};
// Native nullable coFloats and coFloatsOrPercents use one nozzle slot in this lab.
const ABS_ACCEL = new Set(["default_acceleration","travel_acceleration","initial_layer_acceleration",
  "outer_wall_acceleration","inner_wall_acceleration","top_surface_acceleration"]);
const REL_ACCEL = new Set(["bridge_acceleration","sparse_infill_acceleration","internal_solid_infill_acceleration"]);
export function isTestAccelerationKey(key) {
  return ABS_ACCEL.has(key) || REL_ACCEL.has(key);
}
function parseAcceleration(key, input) {
  // Official preset records serialize scalar tokens; native JSON gets a one-slot vector.
  if (Array.isArray(input) && (input.length !== 1 || !Object.hasOwn(input,0)))
    throw new Error("Invalid single-slot acceleration vector for " + key);
  const raw = Array.isArray(input) ? input[0] : input;
  if (typeof raw !== "string" && typeof raw !== "number")
    throw new Error("Invalid acceleration for " + key);
  const token = String(raw);
  const percent = token.endsWith("%");
  const number = percent ? token.slice(0,-1) : token;
  if ((percent && !REL_ACCEL.has(key)) || !/^\d+(?:\.\d+)?$/.test(number))
    throw new Error("Invalid acceleration unit or value for " + key);
  const n = Number(number);
  // Local diagnostic ceilings, not upstream maxima or printer capability.
  if (!Number.isFinite(n) || n > (percent ? 200 : 20000))
    throw new Error("Setting " + key + " is outside the safe test range.");
  return [String(n) + (percent ? "%" : "")];
}
// Pinned nullable process jerk vectors (mm/s, not acceleration).
const ABS_JERK = new Set(["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk"]);
const REL_JERK = "initial_layer_travel_jerk";
export function isTestJerkKey(key) { return ABS_JERK.has(key) || key === REL_JERK; }
function parseJerk(key,input) {
  if (Array.isArray(input) && (input.length !== 1 || !Object.hasOwn(input,0)))
    throw new Error("Invalid single-slot jerk vector for " + key);
  const raw=Array.isArray(input)?input[0]:input;
  if (typeof raw !== "string" && typeof raw !== "number")
    throw new Error("Invalid jerk for " + key);
  const token=String(raw);
  const match=/^(\d+(?:\.\d+)?)(%?)$/.exec(token);
  if (!match || match[0]!==token || (match[2] && key!==REL_JERK))
    throw new Error("Invalid jerk unit or value for " + key);
  const n=Number(match[1]);
  // Local diagnostic ceilings only, not printer capability.
  if (!Number.isFinite(n) || n>(match[2]?200:100))
    throw new Error("Setting " + key + " is outside the safe test range.");
  return [String(n)+match[2]];
}
// Native nullable nozzle vectors; only explicit one-slot values are witnessed.
// Local bounds are deliberately narrow, not upstream maxima or physical limits.
const SMALL_PERIMETER_KEYS = new Set(["small_perimeter_speed","small_perimeter_threshold"]);
function parseSmallPerimeter(key,input) {
  if (Array.isArray(input) && (input.length!==1 || !Object.hasOwn(input,0)))
    throw new Error("Invalid single-slot small perimeter vector for "+key);
  const raw=Array.isArray(input)?input[0]:input;
  if (typeof raw!=="string" && typeof raw!=="number")
    throw new Error("Invalid small perimeter value for "+key);
  const token=String(raw), match=/^(\d+(?:\.\d+)?)(%?)$/.exec(token);
  const speed=key==="small_perimeter_speed";
  if (!match || match[0]!==token || (!speed && match[2]))
    throw new Error("Invalid small perimeter value or unit for "+key);
  const n=Number(match[1]);
  if (!Number.isFinite(n) || n<(speed?1:0) || n>(speed?(match[2]?100:12):20) || Number(n.toFixed(3))!==n)
    throw new Error("Setting "+key+" is outside the safe test range or precision.");
  return [String(n)+match[2]];
}
const INTEGERS = new Set(["support_interface_bottom_layers","support_interface_top_layers","support_threshold_angle","elefant_foot_compensation_layers","wall_loops","skirt_loops","skirt_height","top_shell_layers","bottom_shell_layers"]);
// Exact native v2.5.0 process enum tokens; do not accept labels, numeric
// stand-ins, lists or guessed defaults. This is localhost-only.
const ENUMS = Object.freeze({
  // Exact pinned coEnum tokens witnessed in isolated Chrome; exclude painted/leading edge.
  brim_type: new Set(["auto_brim","outer_only","inner_only","outer_and_inner","no_brim","brim_ears"]),
  // Native coString, not an enum: only the witnessed literal lists and
  // the explicit empty/default fallback. Reject all template metalanguage.
  solid_infill_rotate_template: new Set(["","0,30","30,0"]),
  sparse_infill_rotate_template: new Set(["","0,30","30,0","0,22.5,120","0,30,60,90"]),
  // Source-pinned v2.5.0 enum; not a 0/1 flag or arbitrary text label.
  // This option can alter internal solid regions even with shell layers fixed.
  ensure_vertical_shell_thickness: new Set(["none","ensure_critical_only","ensure_moderate","ensure_all"]),
  wall_generator: new Set(["classic","arachne"]),
  // Exact pinned v2.5.0 seam enum; localhost only, no placement parity claim.
  seam_position: new Set(["nearest","aligned","aligned_back","back","random"]),
  // Pinned PrintConfig.cpp L6545–6556: explicit OFF only; enabled scarf
  // needs a native/WASM toolpath witness. Never inject an omitted default.
  seam_slope_type: new Set(["none"]),
  // Exact canonical coEnum tokens; legacy booleans are normalized only on profile import.
  enable_arc_fitting: new Set(["disabled","enabled","sparse_infill"]),
  // Exact v2.5.0 wall-order enum tokens, not translated display labels.
  wall_sequence: new Set(["inner wall/outer wall","outer wall/inner wall","inner-outer-inner wall"]),
  gap_fill_target: new Set(["everywhere","topbottom","nowhere"]),
  // Exact values inspected in the source-pinned Creality v2.5.0 chain.
  // Not an arbitrary native fill-pattern allow-list.
  sparse_infill_pattern: new Set(["grid","crosshatch"]),
  // Pinned CR-10 child uses monotonic; source-pinned v2.5.0 PrintConfig.cpp
  // also lists rectilinear in def_top_fill_pattern used for this coEnum.
  // Only these exact audited tokens enter the isolated localhost lab.
  internal_solid_infill_pattern: new Set(["monotonic","rectilinear"]),
  // v2.5.0 source-pinned CR-10 skin patterns; do not confuse with
  // internal_solid_infill_pattern or unrestricted vendor pattern lists.
  top_surface_pattern: new Set(["monotonic","monotonicline","rectilinear"]),
  bottom_surface_pattern: new Set(["monotonic","monotonicline","rectilinear"]),
  // Explicit, bounded opt-in for support-generation evidence on the localhost
  // COOP/COEP diagnostic page only. Native v2.5.0 stores this bool as "0"/"1".
  // Never infer "1" from a manufacturer profile or deploy this test path on Pages.
  enable_support: new Set(["0","1"]),
  // Source-pinned coBool, witnessed on rotated CR-10 Grid in isolated Chrome.
  align_infill_direction_to_model: new Set(["0","1"]),
  // Explicit localhost strategy override; never infer it from vendor profiles.
  support_type: new Set(["normal(auto)","tree(auto)"]),
  // Explicit tree(auto) only; cross-field and source checks in slice-stl.
  support_style: new Set(["tree_strong","tree_slim","tree_hybrid","organic"]),
  // Hollow, Lightning and grid are explicit strong-tree only; cross-field/source guards in slice-stl.
  support_base_pattern: new Set(["default","rectilinear","honeycomb","hollow","lightning","rectilinear-grid"]),
  // Positive-gap normal bottom contact witnessed; zero-gap/top contact not yet verified.
  support_interface_pattern: new Set(["auto","rectilinear","concentric"]),
  role_based_wipe_speed: new Set(["0","1"]),
  // Exact native master switch; never infer from presence of a multiplier.
  set_other_flow_ratios: new Set(["0","1"]),
  // Pinned coBool: skip retraction for eligible internal infill travel only.
  reduce_infill_retraction: new Set(["0","1"]),
  // Pinned coBool controls: narrow solid infill and distinct external/internal bridge flow.
  detect_narrow_internal_solid_infill: new Set(["0","1"]),
  thick_bridges: new Set(["0","1"]),
  thick_internal_bridges: new Set(["0","1"]),
  // Native coBool: combine sparse infill layers, not a layer count.
  infill_combination: new Set(["0","1"]),
  // Native coBool; the classic perimeter generator can add thin-wall paths.
  detect_thin_wall: new Set(["0","1"]),
  // Pinned scalar coBool; raw ON/OFF/ON role witnesses in both wall generators.
  detect_overhang_wall: new Set(["0","1"]),
  // Pinned scalar coBool; independent raw shelf witnesses in both generators.
  extra_perimeters_on_overhangs: new Set(["0","1"]),
  // Raw isolated CR-10 witness #49299639459; explicit classic InnerOuter only.
  precise_outer_wall: new Set(["0","1"]),
  // Native coBool options for a single wall on top/first layers.
  only_one_wall_top: new Set(["0","1"]),
  only_one_wall_first_layer: new Set(["0","1"]),
});

// Pinned v2.5.0 PrintConfig.cpp defines the six scalar/percent ranges.
// This is a non-clamping local validation policy, NOT an admission policy.
// TreeSupportCommon.hpp caps preferred angle at maximum - EPSILON radians
// (libslic3r.h: EPSILON=1e-4), and tip diameter at branch diameter.
// Restrict the wire grammar to thousandths (plus trailing zeroes); 0.006
// degrees is the smallest whole thousandth greater than EPSILON in degrees.
const ORGANIC_GEOMETRY_SPEC = [
  ["tree_support_branch_diameter_organic",1,10,false],
  ["tree_support_branch_distance_organic",1,10,false],
  ["tree_support_branch_angle_organic",0,60,false],
  ["tree_support_angle_slow",10,85,false],
  ["tree_support_tip_diameter",0.1,100,false],
  ["tree_support_top_rate",5,35,true]
];
export function normalizeNonClampingOrganicGeometry(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const normalized={}, milli=[];
  for(const [key,min,max,percent] of ORGANIC_GEOMETRY_SPEC) {
    if (!Object.hasOwn(input,key)) return null;
    const raw=input[key];
    if (typeof raw!=="string" && (percent || typeof raw!=="number")) return null;
    const token=String(raw).trim();
    if (percent && !token.endsWith("%")) return null;
    const scalar=percent?token.slice(0,-1):token;
    if (!/^(?:0|[1-9]\d*)(?:\.\d{1,3}0*)?$/.test(scalar)) return null;
    const n=Number(scalar);
    if (!Number.isFinite(n) || n<min || n>max) return null;
    milli.push(Math.round(n*1000));
    normalized[key]=String(n)+(percent?"%":"");
  }
  const [diameter,,maximum,preferred,tip]=milli;
  if (maximum-preferred<6 || tip>diameter) return null;
  return normalized;
}

// Joint fractional witnesses are exact six-control tuples, not six new
// independently supported values. Generic validation alone grants no admission.
const ORGANIC_FRACTIONAL_TUPLES = [
  ["2.5","1.5","42.5","27.5","0.9","22.5%"],
  ["3.5","3.5","47.5","32.5","1.1","32.5%"]
];
export function witnessedOrganicFractionalTuple(input) {
  const normalized=normalizeNonClampingOrganicGeometry(input);
  if (!normalized) return null;
  return ORGANIC_FRACTIONAL_TUPLES.some(values=>ORGANIC_GEOMETRY_SPEC.every(([key],i)=>
    normalized[key]===values[i]))?normalized:null;
}

// Conservative diagnostic box connecting the prior fractional witnesses to
// the independently witnessed default geometry. Full six-field inputs only.
// This is a localhost diagnostic admission policy,
// not a claim that the Cartesian product or desktop output has been verified.
const ORGANIC_INTERIOR_BOUNDS = [[2,5],[1,5],[40,55],[10,35],[0.6,1.2],[5,35]];
export function boundedOrganicFractionalTuple(input) {
  const normalized=normalizeNonClampingOrganicGeometry(input);
  if (!normalized) return null;
  return ORGANIC_GEOMETRY_SPEC.every(([key],i)=>{
    const value=parseFloat(normalized[key]),[min,max]=ORGANIC_INTERIOR_BOUNDS[i];
    return value>=min && value<=max;
  })?normalized:null;
}

// Source-pinned v2.5.0 nullable nozzle vectors. Admit only complete tuples
// witnessed on the isolated sphere (PR #878), not arbitrary vector/variant
// selection or independent overrides. Preserve zero and % as native tokens.
export const OVERHANG_SPEED_KEYS=Object.freeze(["enable_overhang_speed",
  "overhang_1_4_speed","overhang_2_4_speed","overhang_3_4_speed","overhang_4_4_speed"]);
const WITNESSED_OVERHANG_TUPLES=[
  ["1","0","50%","30%","10%"],
  ["1","100%","100%","100%","100%"],
  ["1","100%","50%","30%","10%"],
  ["1","10%","50%","30%","10%"]
];
function parseOverhangTuple(input) {
  if(!OVERHANG_SPEED_KEYS.some(key=>Object.hasOwn(input,key)))return null;
  const tokens=OVERHANG_SPEED_KEYS.map(key=>{
    if(!Object.hasOwn(input,key))throw new Error("Incomplete witnessed overhang speed tuple");
    const v=input[key];
    if(Array.isArray(v)){
      if(v.length!==1||!Object.hasOwn(v,0))throw new Error("Invalid single-slot overhang speed vector: "+key);
      return v[0];
    }
    return v;
  });
  if(!WITNESSED_OVERHANG_TUPLES.some(tuple=>tuple.every((v,i)=>v===tokens[i])))
    throw new Error("Unsupported witnessed overhang speed tuple");
  return Object.fromEntries(OVERHANG_SPEED_KEYS.map((key,i)=>[key,[tokens[i]]]));
}

export function parseTestProcessOverrides(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Expected a flat process override JSON object.");
  const entries = Object.entries(input);
  if (!entries.length) throw new Error("No process overrides provided.");
  if (entries.length > Object.keys(LIMITS).length + Object.keys(ENUMS).length + ABS_ACCEL.size + REL_ACCEL.size + ABS_JERK.size + 1 + SMALL_PERIMETER_KEYS.size + OVERHANG_SPEED_KEYS.length)
    throw new Error("Too many override settings.");
  const clean = {};
  const fractional=boundedOrganicFractionalTuple(input);
  const overhangTuple=parseOverhangTuple(input);
  for(const [key,inputValue] of entries) {
    if(OVERHANG_SPEED_KEYS.includes(key)){
      clean[key]=overhangTuple[key];
      continue;
    }
    if (isTestAccelerationKey(key)) {
      clean[key] = parseAcceleration(key,inputValue);
      continue;
    }
    if (isTestJerkKey(key)) {
      clean[key] = parseJerk(key,inputValue);
      continue;
    }
    if (SMALL_PERIMETER_KEYS.has(key)) {
      clean[key]=parseSmallPerimeter(key,inputValue);
      continue;
    }
    let raw=inputValue;
    const topFlowVector=key==="top_solid_infill_flow_ratio";
    if(topFlowVector && Array.isArray(raw)) {
      if(raw.length!==1 || !Object.hasOwn(raw,0))
        throw new Error("Invalid single-slot nozzle vector for " + key);
      raw=raw[0];
    }
    if (Object.hasOwn(ENUMS,key)) {
      if (typeof raw !== "string" || !ENUMS[key].has(raw))
        throw new Error("Unsupported native enum value for " + key);
      clean[key] = raw;
      continue;
    }
    // Never look up an untrusted JSON key through Object.prototype.
    // Otherwise keys such as "constructor" or "toString" resolve to inherited
    // functions and bypass the numeric allow-list (undefined range bounds).
    if (!Object.hasOwn(LIMITS, key)) throw new Error("Unsupported process setting: " + key);
    const range = LIMITS[key];
    if (typeof raw !== "number" && typeof raw !== "string")
      throw new Error("Invalid value for " + key);
    if (fractional && Object.hasOwn(fractional,key)) {
      clean[key]=fractional[key];
      continue;
    }
    if (key === "tree_support_branch_diameter_organic") {
      const token=String(raw).trim();
      if (!/^[25](?:\.0+)?$/.test(token)) throw new Error("Invalid tree_support_branch_diameter_organic (expected witnessed scalar 2 or 5 mm)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_branch_distance_organic") {
      const token=String(raw).trim();
      if (!/^[15](?:\.0+)?$/.test(token)) throw new Error("Invalid tree_support_branch_distance_organic (expected witnessed scalar 1 or 5 mm)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_branch_angle_organic") {
      const token=String(raw).trim();
      if (!/^(?:30|40|55)(?:\.0+)?$/.test(token)) throw new Error("Invalid tree_support_branch_angle_organic (expected witnessed scalar 30, 40 or 55 degrees)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_top_rate") {
      const token=typeof raw==="string"?raw.trim():"";
      if (!/^(?:5|30|35)(?:\.0+)?%$/.test(token)) throw new Error("Invalid tree_support_top_rate (expected explicit witnessed 5%, 30% or 35%)");
      clean[key]=String(Number(token.slice(0,-1)))+"%";
      continue;
    }
    if (key === "tree_support_tip_diameter") {
      const token=String(raw).trim();
      if (!/^(?:0\.[68]|1\.2)0*$/.test(token)) throw new Error("Invalid tree_support_tip_diameter (expected witnessed scalar 0.6, 0.8 or 1.2 mm)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_angle_slow") {
      const token=String(raw).trim();
      if (!/^(?:10|25|35)(?:\.0+)?$/.test(token)) throw new Error("Invalid tree_support_angle_slow (expected witnessed scalar 10, 25 or 35 degrees)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_wall_count") {
      const token=String(raw).trim();
      if (!/^[012](?:\.0+)?$/.test(token)) throw new Error("Invalid tree_support_wall_count (expected integer 0, 1 or 2; 0 is auto)");
      clean[key]=String(Number(token));
      continue;
    }
    if (key === "tree_support_branch_angle" || key === "tree_support_branch_diameter_angle") {
      const token=String(raw).trim(), n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid " + key + " (expected scalar " + range[0] + ".." + range[1] + " degrees, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "brim_ears_max_angle") {
      const token=String(raw).trim(), n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid brim ear max angle (expected scalar 0..125 degrees, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "brim_width" || key === "brim_object_gap" || key === "support_object_xy_distance" || key === "support_object_first_layer_gap" || key === "raft_first_layer_expansion" || key === "support_expansion" || key === "tree_support_branch_diameter" || key === "tree_support_branch_distance") {
      const token=String(raw).trim(), n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid " + key + " (expected scalar " + range[0] + ".." + range[1] + " mm, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "brim_flow_ratio" || key === "first_layer_flow_ratio" || key === "outer_wall_flow_ratio" || key === "inner_wall_flow_ratio" || key === "sparse_infill_flow_ratio" || key === "internal_solid_infill_flow_ratio" || key === "gap_fill_flow_ratio" || key === "overhang_flow_ratio" || key === "support_flow_ratio" || key === "support_interface_flow_ratio") {
      const token=String(raw).trim(), n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid " + key + " (expected scalar 0.8..1.2, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "print_flow_ratio") {
      const token=String(raw).trim(), n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid print flow ratio (expected scalar 0.95..1.05, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "solid_infill_direction") {
      const token=String(raw).trim();
      const n=Number(token);
      if (!/^\d+(?:\.\d{1,3}0*)?$/.test(token) || !Number.isFinite(n) || n<range[0] || n>range[1])
        throw new Error("Invalid solid infill direction (expected 0..360 degrees, at most three decimal places)");
      clean[key]=String(n);
      continue;
    }
    if (key === "top_layer_direction" || key === "bottom_layer_direction") {
      const token=String(raw).trim();
      const n=Number(token);
      if (!/^(?:-1(?:\.0+)?|\d+(?:\.\d{1,3}0*)?)$/.test(token) || !Number.isFinite(n) || n>range[1])
        throw new Error("Invalid fixed skin direction (expected -1 or 0..360 degrees, at most three decimal places): " + key);
      clean[key]=String(n);
      continue;
    }
    if (key === "seam_gap") {
      const token=String(raw).trim();
      const match=/^(\d+(?:\.\d+)?)(%)?$/.exec(token);
      if (!match) throw new Error("Invalid seam gap value or unit");
      const n=Number(match[1]), percent=match[2]==="%";
      if (!Number.isFinite(n) || n<range[0] || n>(percent?50:range[1]) || Number(n.toFixed(3))!==n)
        throw new Error("Setting " + key + " is outside the safe test range or precision.");
      clean[key]=String(n)+(percent?"%":"");
      continue;
    }
    // Bounded positive gaps and explicit zero-contact witness; never normalize the paired setting.
    if (key === "support_bottom_z_distance" || key === "support_top_z_distance") {
      const token=String(raw).trim(), n=Number(token);
      if(!/^\d+(?:\.\d+)?$/.test(token)||!Number.isFinite(n)||(n!==0&&n<range[0])||n>range[1]||Number(n.toFixed(3))!==n)
        throw new Error("Invalid bounded support Z distance (mm): "+key);
      clean[key]=String(n);
      continue;
    }
    // Absolute scalar mm only. Zero interface is a distinct solid-interface witness.
    if (key === "support_base_pattern_spacing" || key === "support_interface_spacing" || key === "support_bottom_interface_spacing") {
      const token=String(raw).trim(), n=Number(token);
      if(!/^\d+(?:\.\d+)?$/.test(token)||!Number.isFinite(n)||
        n<range[0]||n>range[1]||Number(n.toFixed(3))!==n||
        (key!=="support_base_pattern_spacing"&&n!==0&&n<0.2))
        throw new Error("Invalid bounded support spacing (mm): "+key);
      clean[key]=String(n);
      continue;
    }
    if (key === "support_threshold_overlap") {
      const match=typeof raw==="string" && /^(\d+(?:\.\d{1,3})?)%$/.exec(raw.trim());
      const n=match?Number(match[1]):NaN;
      if(!Number.isFinite(n)||n<range[0]||n>range[1])
        throw new Error("Invalid support threshold overlap (expected 10..90%, at most three decimal places)");
      clean[key]=String(n)+"%";
      continue;
    }
    if (key === "infill_wall_overlap" || key === "top_bottom_infill_wall_overlap" || key === "bridge_density") {
      const percent = typeof raw === "string" && /^(\d+(?:\.\d+)?)%$/.exec(raw.trim());
      if (!percent) throw new Error("Invalid percentage for " + key);
      const ratio = Number(percent[1]);
      if (!Number.isFinite(ratio) || ratio < range[0] || ratio > range[1])
        throw new Error("Setting " + key + " is outside the safe test range.");
      if (key === "top_bottom_infill_wall_overlap" && !/^\d+(?:\.\d{1,3})?$/.test(percent[1]))
        throw new Error("Invalid percentage precision for " + key);
      clean[key] = String(ratio) + "%";
      continue;
    }
    if ((key === "infill_anchor" || key === "infill_anchor_max") && typeof raw === "string") {
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(raw.trim());
      if (percent) {
        const ratio = Number(percent[1]);
        if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1000)
          throw new Error("Setting " + key + " is outside the safe test range.");
        clean[key] = String(ratio) + "%";
        continue;
      }
    }
    if (key === "infill_combination_max_layer_height" && typeof raw === "string") {
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(raw.trim());
      if (percent) {
        const ratio = Number(percent[1]);
        if (!Number.isFinite(ratio) || ratio < 0 || ratio > 100)
          throw new Error("Setting " + key + " is outside the safe test range.");
        clean[key] = String(ratio) + "%";
        continue;
      }
    }
    if ((key === "initial_layer_travel_speed" || key === "wipe_speed") && typeof raw === "string") {
      const percent = /^(\d+(?:\.\d+)?)%$/.exec(raw.trim());
      if (percent) {
        const ratio = Number(percent[1]);
        if (!Number.isFinite(ratio) || ratio < (key === "wipe_speed" ? 0 : 1) || ratio > 200)
          throw new Error("Setting " + key + " is outside the safe test range.");
        clean[key] = String(ratio) + "%";
        continue;
      }
    }
    // These witnessed scalars accept a minus sign. Bound precision so
    // canonical serialization can be validated again at the applyProfile boundary.
    if (key === "xy_contour_compensation" || key === "xy_hole_compensation") {
      const token=String(raw).trim();
      if (!/^-?\d+(?:\.\d+)?$/.test(token))
        throw new Error("Invalid signed XY compensation: " + key);
      const n=Number(token);
      if (!Number.isFinite(n) || n<range[0] || n>range[1] || Number(n.toFixed(3))!==n)
        throw new Error("Setting " + key + " is outside the safe test range or precision.");
      clean[key]=String(n);
      continue;
    }
    // Pinned bottom-interface sentinel follows the final top count in the engine.
    // Admit only literal -1 (or decimal zero suffix); other negative values remain rejected.
    if (key === "support_interface_bottom_layers" && /^-1(?:\.0+)?$/.test(String(raw).trim())) {
      clean[key]="-1";
      continue;
    }
    if (typeof raw === "string" && !/^\d+(?:\.\d+)?$/.test(raw.trim()))
      throw new Error("Invalid numeric value for " + key);
    const value = Number(raw);
    if (!Number.isFinite(value) || value < range[0] || value > range[1] ||
       (INTEGERS.has(key) && !Number.isInteger(value)) ||
       (key==="support_threshold_angle" && value!==0 && value<10))
      throw new Error("Setting " + key + " is outside the safe test range.");
    clean[key] = topFlowVector ? [String(value)] : String(value);
  }
  return clean;
}

export async function readTestProcessFile(file) {
  if (!file) return null;
  if (!file.name.toLowerCase().endsWith(".json") || file.size > 8192)
    throw new Error("Expected a process JSON file smaller than 8 KB.");
  const object = JSON.parse(await file.text());
  return parseTestProcessOverrides(object);
}
