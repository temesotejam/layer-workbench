import assert from 'node:assert/strict';
import {parseTestProcessOverrides,normalizeNonClampingOrganicGeometry,witnessedOrganicFractionalTuple,boundedOrganicFractionalTuple} from './test-process-profile.mjs';
assert.deepEqual(parseTestProcessOverrides({layer_height:0.3, wall_loops:"3"}),{layer_height:"0.3",wall_loops:"3"});
assert.throws(()=>parseTestProcessOverrides({nozzle_temperature:350}),/Unsupported/);
// Parsed JSON can carry prototype property names as *own* keys. Before the
// own-property guard, LIMITS[key] inherited e.g. Object.prototype.constructor
// and accepted these values with undefined numeric bounds. Reject them all.
for (const key of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
  const untrusted = JSON.parse(`{"layer_height":0.2,"${key}":"12"}`);
  assert.throws(() => parseTestProcessOverrides(untrusted),
    /Unsupported process setting/, key + ' bypassed the explicit allow-list');
}
assert.deepEqual(parseTestProcessOverrides(JSON.parse('{"layer_height":0.2}')),
  {layer_height:"0.2"});
console.log('PASS: JSON prototype-key names cannot bypass the local process override allow-list');
assert.throws(()=>parseTestProcessOverrides({layer_height:0.01}),/safe test range/);
assert.throws(()=>parseTestProcessOverrides({wall_loops:1.5}),/safe test range/);
assert.throws(()=>parseTestProcessOverrides({wall_loops:"1;rm"}),/Invalid numeric/);
assert.deepEqual(parseTestProcessOverrides({
  outer_wall_speed:'38',inner_wall_speed:70,travel_speed:130
}),{outer_wall_speed:'38',inner_wall_speed:'70',travel_speed:'130'});
for(const bad of [{outer_wall_speed:'50%'},{travel_speed:0},{inner_wall_speed:-1},
  {outer_wall_speed:801},{travel_speed:1501},{inner_wall_speed:['50','60']}]) {
  assert.throws(()=>parseTestProcessOverrides(bad),/Invalid|outside the safe test range/);
}
assert.deepEqual(parseTestProcessOverrides({
  initial_layer_print_height:'0.26',layer_height:'0.3'
}),{initial_layer_print_height:'0.26',layer_height:'0.3'});
for(const bad of ['60%',0,-1,0.51,['0.2','0.3'],null]){
  assert.throws(()=>parseTestProcessOverrides({initial_layer_print_height:bad}),
    /Invalid|outside the safe test range/);
}
// These keys were resolved by the pinned v2.5.0 profile reader but used to
// be rejected later by the separate WASM process-override allow-list.
const depositionSpeeds = {
  sparse_infill_speed: '50',
  internal_solid_infill_speed: '50',
  top_surface_speed: '30',
  gap_infill_speed: '30',
  bridge_speed: '50',
};
assert.deepEqual(parseTestProcessOverrides(depositionSpeeds), depositionSpeeds);
for (const key of Object.keys(depositionSpeeds)) {
  for (const bad of ['50%', '0', '801', ['50', '60'], null, 'fast']) {
    assert.throws(() => parseTestProcessOverrides({[key]:bad}),
      /Invalid|outside the safe test range/, key + ' must reject ' + String(bad));
  }
}
// Bridge flow is a dimensionless ratio, independent of bridge_speed in mm/s.
assert.deepEqual(parseTestProcessOverrides({bridge_speed:'50',bridge_flow:'0.95'}),
  {bridge_speed:'50',bridge_flow:'0.95'});
for(const value of ['0.1','0.55','0.95','1','2'])
  assert.equal(parseTestProcessOverrides({bridge_flow:value}).bridge_flow,value);
for(const bad of ['0','2.01','95%','auto',['0.95'],['0.95','1'],null,Infinity,NaN,-1])
  assert.throws(()=>parseTestProcessOverrides({bridge_flow:bad}),
    /Invalid|outside the safe test range/,String(bad));
// Internal bridges use their own native extrusion multiplier. The source-pinned
// CR-10 child has internal_bridge_flow=1 even though bridge_flow=0.95.
// Retain both independently and reject ambiguous values rather than aliasing.
assert.deepEqual(parseTestProcessOverrides({
  bridge_flow:'0.95',internal_bridge_flow:'1'
}),{bridge_flow:'0.95',internal_bridge_flow:'1'});
for(const value of ['0.1','0.55','1','2'])
  assert.equal(parseTestProcessOverrides({internal_bridge_flow:value}).internal_bridge_flow,value);
for(const bad of ['0','2.01','95%','auto',['1'],['1','0.95'],null,Infinity,NaN,-1])
  assert.throws(()=>parseTestProcessOverrides({internal_bridge_flow:bad}),
    /Invalid|outside the safe test range/,String(bad));
assert.equal(parseTestProcessOverrides({bridge_flow:'0.95'}).internal_bridge_flow,undefined);
assert.equal(parseTestProcessOverrides({internal_bridge_flow:'1'}).bridge_flow,undefined);
console.log('PASS: internal bridge flow is bounded and independent of external bridge flow');
console.log('PASS: bounded source-pinned bridge flow ratio rejects percentage, vector and malformed input');
console.log('PASS: pinned process deposition speeds survive bounded override parsing; relative and multi-tool forms fail closed');
assert.deepEqual(parseTestProcessOverrides({line_width:"0.42"}),{line_width:"0.42"});
for(const bad of ["105%",0,2.01,["0.42"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: absolute 0.42 mm source-pinned line_width; relative/invalid widths fail closed");
// Preserve an independently selected outer-wall width, not a replacement for
// the general line width. Reject percentages and multi-tool vectors.
assert.deepEqual(parseTestProcessOverrides({line_width:"0.5",outer_wall_line_width:"0.42"}),
  {line_width:"0.5",outer_wall_line_width:"0.42"});
for(const bad of ["105%",0,2.01,["0.42"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({outer_wall_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: bounded native outer_wall_line_width is independent and rejects ambiguous formats");
// The official CR-10 0.20mm preset carries an independent 0.45 mm inner-wall width.
// The localhost adapter must not alias it to common or outer-wall widths.
assert.deepEqual(parseTestProcessOverrides({
  line_width:"0.42",outer_wall_line_width:"0.4",inner_wall_line_width:"0.45"
}),{line_width:"0.42",outer_wall_line_width:"0.4",inner_wall_line_width:"0.45"});
for (const bad of ["105%",0,2.01,["0.45"],["0.45","0.5"],"auto",null,-0.1]) {
  assert.throws(()=>parseTestProcessOverrides({inner_wall_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: bounded native inner_wall_line_width is independent and rejects relative/vector forms");
// Sparse infill is a separate native extrusion-width setting, not an alias
// for wall or general width. Keep the localhost bridge fail-closed.
assert.deepEqual(parseTestProcessOverrides({
  line_width:"0.42",outer_wall_line_width:"0.42",
  inner_wall_line_width:"0.45",sparse_infill_line_width:"0.45"
}),{
  line_width:"0.42",outer_wall_line_width:"0.42",
  inner_wall_line_width:"0.45",sparse_infill_line_width:"0.45"
});
for(const bad of ["105%",0,2.01,["0.45"],["0.45","0.5"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({sparse_infill_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: sparse infill width is independently bounded and rejects relative/vector forms");
console.log('PASS: bounded initial-layer height (mm), no percentages or multi-nozzle vectors');
console.log('PASS: bounded absolute mm/s test process speeds; percentages and multi-nozzle values rejected');
console.log('PASS: bounded test process overrides and invalid preset rejection');

// Exact native v2.5.0 string enums must not be co-erced to numeric speed
// settings or interpreted as display labels.
assert.deepEqual(parseTestProcessOverrides({
  wall_generator:"classic",gap_fill_target:"everywhere"
}),{wall_generator:"classic",gap_fill_target:"everywhere"});
for(const [key,invalid] of [
  ["wall_generator",["Classic", "auto", "0", ["classic"], null, 0]],
  ["gap_fill_target",["top/bottom", "all", "", ["everywhere"], null, 1]],
]){
  for(const value of invalid)
    assert.throws(()=>parseTestProcessOverrides({[key]:value}),/native enum/,
      key+" should refuse "+String(value));
}
assert.deepEqual(parseTestProcessOverrides({sparse_infill_pattern:"grid"}),{sparse_infill_pattern:"grid"});
assert.deepEqual(parseTestProcessOverrides({sparse_infill_pattern:"crosshatch"}),{sparse_infill_pattern:"crosshatch"});
for(const bad of ["Grid","gyroid","rectilinear","",["grid"],null,1,"__proto__"]){
  assert.throws(()=>parseTestProcessOverrides({sparse_infill_pattern:bad}),/native enum/,
    "Unverified or malformed sparse infill pattern must fail closed: "+String(bad));
}
assert.deepEqual(parseTestProcessOverrides({
  sparse_infill_pattern:"grid",internal_solid_infill_pattern:"monotonic"
}),{sparse_infill_pattern:"grid",internal_solid_infill_pattern:"monotonic"});
assert.deepEqual(parseTestProcessOverrides({
  sparse_infill_pattern:"grid",internal_solid_infill_pattern:"rectilinear"
}),{sparse_infill_pattern:"grid",internal_solid_infill_pattern:"rectilinear"});
for(const bad of ["Monotonic","grid","zig-zag","",["monotonic"],null,0,"__proto__"]) {
  assert.throws(()=>parseTestProcessOverrides({internal_solid_infill_pattern:bad}),
    /native enum/,"Unverified internal solid infill pattern must fail closed: "+String(bad));
}
console.log("PASS: source-pinned internal solid monotonic/rectilinear are independent of sparse fill");
console.log("PASS: exact pinned grid/crosshatch infill tokens accepted; unverified pattern values refused");
console.log("PASS: exact classic/arachne and everywhere/topbottom/nowhere native process enums; malformed values fail closed");

assert.deepEqual(parseTestProcessOverrides({line_width:"0.5",top_surface_line_width:"0.42"}),
  {line_width:"0.5",top_surface_line_width:"0.42"});
for(const bad of ["105%",0,2.01,["0.42"],["0.42","0.5"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({top_surface_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: independent absolute top_surface_line_width and fail-closed malformed values");

// Internal solid infill width is a separate native setting; do not map it to
// sparse infill or to generic line_width, even when the values happen to match.
assert.deepEqual(parseTestProcessOverrides({
  line_width:"0.42",sparse_infill_line_width:"0.4",
  top_surface_line_width:"0.42",internal_solid_infill_line_width:"0.45"
}),{
  line_width:"0.42",sparse_infill_line_width:"0.4",
  top_surface_line_width:"0.42",internal_solid_infill_line_width:"0.45"
});
for(const bad of ["105%",0,2.01,["0.45"],["0.45","0.5"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({internal_solid_infill_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: internal solid infill width remains independent and rejects relative/vector formats");

// First layer has a separate native extrusion width. Never silently alias
// it to the generic line width or to the first-layer height.
assert.deepEqual(parseTestProcessOverrides({
  line_width:"0.42",initial_layer_print_height:"0.2",initial_layer_line_width:"0.5"
}),{line_width:"0.42",initial_layer_print_height:"0.2",initial_layer_line_width:"0.5"});
for(const bad of ["110%",0,2.01,["0.5"],["0.5","0.6"],"auto",null,-0.1]){
  assert.throws(()=>parseTestProcessOverrides({initial_layer_line_width:bad}),
    /Invalid|outside the safe test range/);
}
console.log("PASS: independent initial-layer line width is bounded and fails closed");

// v2.5.0 CR-10 first-layer print speed is a distinct native absolute
// mm/s field, not a percentage or alias for initial-layer infill speed.
assert.deepEqual(parseTestProcessOverrides({initial_layer_speed:'15',outer_wall_speed:'25'}),
  {initial_layer_speed:'15',outer_wall_speed:'25'});
for(const bad of ['50%',0,801,['15'],['15','20'],'auto',null,-1]){
  assert.throws(()=>parseTestProcessOverrides({initial_layer_speed:bad}),
    /Invalid|outside the safe test range/);
}
console.log('PASS: independent source-pinned first-layer speed is bounded and rejects relative/vector formats');

// First-layer infill speed must be independent of first-layer perimeters.
assert.deepEqual(parseTestProcessOverrides({initial_layer_speed:'15',initial_layer_infill_speed:'20'}),
  {initial_layer_speed:'15',initial_layer_infill_speed:'20'});
for(const bad of ['50%',0,801,['20'],['20','30'],'auto',null,-1]){
  assert.throws(()=>parseTestProcessOverrides({initial_layer_infill_speed:bad}),
    /Invalid|outside the safe test range/);
}
console.log('PASS: bounded independent first-layer infill speed refuses relative and vector inputs');

// Source-pinned support settings are independent absolute parameters;
// a localhost process override cannot silently enable support generation.
assert.deepEqual(parseTestProcessOverrides({
  support_line_width:'0.42',support_speed:'30',support_interface_speed:'25',
}),{support_line_width:'0.42',support_speed:'30',support_interface_speed:'25'});
for(const key of ['support_line_width','support_speed','support_interface_speed']) {
  for(const bad of ['50%',0,key==='support_line_width'?2.01:801,
    ['0.42'],['0.42','0.5'],null,'auto']) {
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),
      /Invalid|outside the safe test range/,key+': '+JSON.stringify(bad));
  }
}
// In an explicit localhost-only engine lab, a native v2.5.0 support toggle
// may be submitted deliberately. Do not coerce JS booleans, percentages, numeric
// 1/0 or an inherited profile's arbitrary value into a generation request.
assert.deepEqual(parseTestProcessOverrides({enable_support:'0'}),{enable_support:'0'});
assert.deepEqual(parseTestProcessOverrides({enable_support:'1'}),{enable_support:'1'});
for (const bad of [0,1,true,false,'true','false','2','1%',null,['1'],['0','1']]) {
  assert.throws(()=>parseTestProcessOverrides({enable_support:bad}),/native enum/,
    'Unsafe support toggle should fail closed: '+JSON.stringify(bad));
}
console.log('PASS: explicit single native support bool is opt-in; ambiguous toggle values fail closed');
console.log('PASS: absolute support width and independent body/interface speeds bounded; activation excluded');


// A pinned v2.5.0 integer skirt count is distinct from speed and width.
assert.deepEqual(parseTestProcessOverrides({skirt_loops:"0"}),{skirt_loops:"0"});
assert.deepEqual(parseTestProcessOverrides({skirt_loops:"2"}),{skirt_loops:"2"});
assert.deepEqual(parseTestProcessOverrides({skirt_loops:"10"}),{skirt_loops:"10"});
for(const bad of ["2%","2.5",-1,11,"auto",["2"],null]) {
  assert.throws(()=>parseTestProcessOverrides({skirt_loops:bad}),
    /Invalid|outside the safe test range/,String(bad));
}
console.log("PASS: isolated WASM process skirt_loops accepts only integer 0..10");

// Official v2.5.0 skirt_distance: absolute millimetres, float 0..60 inclusive.
for(const value of ["0","2","2.5","60"]) {
  assert.deepEqual(parseTestProcessOverrides({skirt_distance:value}),{skirt_distance:value});
}
for(const bad of ["-1","60.1","2%","auto",["2"],null,NaN,Infinity]) {
  assert.throws(()=>parseTestProcessOverrides({skirt_distance:bad}),
    /Invalid|outside the safe test range/,String(bad));
}
console.log("PASS: source-pinned skirt_distance float 0..60 mm rejects percentages and vectors");

// Native skirt height is an independent positive integer count of layers.
for (const value of ['1','2','3','20'])
  assert.deepEqual(parseTestProcessOverrides({skirt_height:value}),{skirt_height:value});
for (const bad of ['0','21','2.5','2%','auto',['2'],null,-1])
  assert.throws(()=>parseTestProcessOverrides({skirt_height:bad}),
    /Invalid|outside the safe test range/,'Malformed skirt_height '+String(bad));
console.log('PASS: native skirt_height 1..20 integer layers and invalid inputs fail closed');

// CR-10 v2.5.0 child has skirt_speed=20 mm/s, independently of the
// 0..10 loop count, millimetre distance and integer height.
assert.deepEqual(parseTestProcessOverrides({
  skirt_speed:'20',skirt_loops:'2',skirt_distance:'2',skirt_height:'2'
}),{skirt_speed:'20',skirt_loops:'2',skirt_distance:'2',skirt_height:'2'});
for(const value of ['0','3','20','300'])
  assert.equal(parseTestProcessOverrides({skirt_speed:value}).skirt_speed,value);
for(const bad of ['-1','301','20%','auto',['20'],null,Infinity,NaN])
  assert.throws(()=>parseTestProcessOverrides({skirt_speed:bad}),
    /Invalid|outside the safe test range/,'Rejected skirt_speed: '+String(bad));
console.log('PASS: native skirt_speed absolute 0..300 mm/s; relative, vector and nonfinite rejected');

// A native infill angle must remain independent of density and other speeds.
assert.deepEqual(parseTestProcessOverrides({infill_direction:'45',sparse_infill_density:'35'}),
  {infill_direction:'45',sparse_infill_density:'35'});
for(const value of ['0','30','45.5','360'])
  assert.equal(parseTestProcessOverrides({infill_direction:value}).infill_direction,value);
for(const bad of [-1,360.01,'45%','auto',['45'],['45','90'],null,NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({infill_direction:bad}),
    /Invalid|outside the safe test range/,String(bad));
console.log('PASS: independent native infill direction 0..360 degrees rejects relative/vector inputs');

// Source-pinned v2.5.0 shell thickness is a FLOAT in millimetres, not an
// inferred shell-layer count. Zero explicitly disables the thickness floor.
assert.deepEqual(parseTestProcessOverrides({
  top_shell_layers: '5',top_shell_thickness: '0.8',
  bottom_shell_layers: '4',bottom_shell_thickness: '0'
}),{top_shell_layers:'5',top_shell_thickness:'0.8',
  bottom_shell_layers:'4',bottom_shell_thickness:'0'});
for(const key of ['top_shell_thickness','bottom_shell_thickness']) {
  for(const value of ['0','0.8','1.25','5'])
    assert.equal(parseTestProcessOverrides({[key]:value})[key],value);
  for(const bad of ['-1','5.01','0.8%','auto',['0.8'],['0.8','0.6'],
    null,true,NaN,Infinity])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),
      /Invalid|outside the safe test range/,'Rejected native thickness '+key);
}
// Native v2.5.0 maps vertical shell protection to FOUR enum wire tokens.
for(const value of ['none','ensure_critical_only','ensure_moderate','ensure_all']) {
  assert.deepEqual(parseTestProcessOverrides({ensure_vertical_shell_thickness:value}),
    {ensure_vertical_shell_thickness:value});
}
assert.deepEqual(parseTestProcessOverrides({
  ensure_vertical_shell_thickness:'ensure_all',top_shell_layers:'5',bottom_shell_layers:'4'
}),{ensure_vertical_shell_thickness:'ensure_all',top_shell_layers:'5',bottom_shell_layers:'4'});
for(const bad of ['All','critical only','1','0','', ['ensure_all'],
  null,0,true,{},'__proto__']) {
  assert.throws(()=>parseTestProcessOverrides({ensure_vertical_shell_thickness:bad}),
    /native enum/,'Native vertical-shell protection must reject '+String(bad));
}
console.log('PASS: pinned ensure_vertical_shell_thickness enum tokens and fail-closed invalid modes');
console.log('PASS: independent top/bottom native shell-thickness mm floats and fail-closed inputs');

// Pinned v2.5.0 CR-10 surface skins are distinct from internal solid infill.
assert.deepEqual(parseTestProcessOverrides({
  top_surface_pattern:"monotonic",bottom_surface_pattern:"monotonicline",
  internal_solid_infill_pattern:"rectilinear"
}),{top_surface_pattern:"monotonic",bottom_surface_pattern:"monotonicline",
  internal_solid_infill_pattern:"rectilinear"});
for(const key of ["top_surface_pattern","bottom_surface_pattern"]){
  for(const good of ["monotonic","monotonicline","rectilinear"])
    assert.equal(parseTestProcessOverrides({[key]:good})[key],good);
  for(const bad of ["Monotonic","concentric","",["monotonic"],null,0,"__proto__"])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/native enum/,key+" rejects "+String(bad));
}
assert.equal(parseTestProcessOverrides({top_surface_pattern:"monotonic"}).bottom_surface_pattern,undefined);
console.log("PASS: independent source-pinned top/bottom surface patterns reject unverified tokens");

// Source-pinned CR-10 v2.5.0 uses relative first-layer travel: 50% of
// travel_speed. Never coerce percentage input to a 50 mm/s absolute speed.
assert.deepEqual(parseTestProcessOverrides({travel_speed:'200',initial_layer_travel_speed:'50%'}),
  {travel_speed:'200',initial_layer_travel_speed:'50%'});
assert.equal(parseTestProcessOverrides({initial_layer_travel_speed:' 75.0% '}).initial_layer_travel_speed,'75%');
assert.equal(parseTestProcessOverrides({initial_layer_travel_speed:'120'}).initial_layer_travel_speed,'120');
for (const bad of ['0%','201%','-20%','50%%','50% G28','auto',[],['50%'],null,0,1501,Infinity])
  assert.throws(()=>parseTestProcessOverrides({initial_layer_travel_speed:bad}),
    /Invalid|outside the safe test range/,String(bad));
console.log('PASS: relative first-layer travel percent is preserved, bounded and independent of absolute speed');

 // Pinned OrcaSlicer v2.5.0 coPercent relative to inner_wall_line_width.
for(const [input,expected] of [["0%","0%"],["30%","30%"],[" 12.50% ","12.5%"],["100%","100%"]])
  assert.deepEqual(parseTestProcessOverrides({infill_wall_overlap:input}),
    {infill_wall_overlap:expected});
for(const bad of [30,"30",["30%"],null,true,"-1%","100.01%","30%%","30% G28","Infinity%"])
  assert.throws(()=>parseTestProcessOverrides({infill_wall_overlap:bad}),/Invalid|safe test range/);
console.log("PASS: explicit bounded infill/wall overlap percent; no scalar or vector substitution");

 // Native coFloat absolute square-millimetre threshold; no inferred default.
for(const [input,expected] of [[0,"0"],["10","10"],[" 0.25 ","0.25"],[10000,"10000"]])
  assert.deepEqual(parseTestProcessOverrides({minimum_sparse_infill_area:input}),
    {minimum_sparse_infill_area:expected});
for(const bad of [-1,10000.01,"10%","10 mm2",["10"],null,true,NaN,Infinity,""])
  assert.throws(()=>parseTestProcessOverrides({minimum_sparse_infill_area:bad}),/Invalid|safe test range/);
console.log("PASS: absolute sparse-infill area threshold validation");

 // Both native anchor lengths are independent mm-or-percent scalars.
for(const key of ["infill_anchor","infill_anchor_max"]){
  for(const [input,expected] of [[0,"0"],["0%","0%"],["400%","400%"],[" 12.50% ","12.5%"],["20","20"],[1000,"1000"],["1000%","1000%"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [-1,1000.01,"1000.01%","-1%","20mm","20%%","20% G28",["20"],null,true,NaN,Infinity,""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid|safe test range/);
}
assert.deepEqual(parseTestProcessOverrides({infill_anchor:"400%",infill_anchor_max:"20",sparse_infill_line_width:"0.45"}),
  {infill_anchor:"400%",infill_anchor_max:"20",sparse_infill_line_width:"0.45"});
console.log("PASS: independent anchor length scalars preserve absolute mm and relative percent");

 // Native infill combination is a serialized bool, not a layer count.
for(const v of ["0","1"])
  assert.deepEqual(parseTestProcessOverrides({infill_combination:v}),{infill_combination:v});
for(const bad of [0,1,true,false,"true","false","2","1%"," 1 ",["1"],null,"1 G28"])
  assert.throws(()=>parseTestProcessOverrides({infill_combination:bad}),/Unsupported native enum/);
console.log("PASS: exact native sparse infill combination bool validation");

const combinationCapKey="infill_combination_max_layer_height";
for(const [input,expected] of [[0,"0"],["0%","0%"],["100%","100%"],[" 50.0% ","50%"],["0.20","0.2"],[2,"2"]])
  assert.deepEqual(parseTestProcessOverrides({[combinationCapKey]:input}),{[combinationCapKey]:expected});
for(const bad of [-1,2.01,"100.01%","-1%","0.2mm","50% G28",["50%"],null,true,NaN,Infinity,""])
  assert.throws(()=>parseTestProcessOverrides({[combinationCapKey]:bad}),/Invalid|safe test range/);
console.log("PASS: bounded native sparse combination cap preserves mm, percent and zero sentinel");

const bottomFlowKey="bottom_solid_infill_flow_ratio";
for(const [input,expected] of [[1,"1"],["0.75","0.75"],[0.1,"0.1"],[2,"2"]])
  assert.deepEqual(parseTestProcessOverrides({[bottomFlowKey]:input}),{[bottomFlowKey]:expected});
for(const bad of [0,-1,2.01,"75%",["1"],null,true,NaN,Infinity,"1 G28"])
  assert.throws(()=>parseTestProcessOverrides({[bottomFlowKey]:bad}),/Invalid|safe test range/);
console.log("PASS: independent bounded scalar bottom surface flow");
const topFlowKey="top_solid_infill_flow_ratio";
for(const [input,expected] of [["1","1"],[["0.75"],"0.75"],[0.1,"0.1"],[[2],"2"]])
  assert.deepEqual(parseTestProcessOverrides({[topFlowKey]:input}),{[topFlowKey]:[expected]});
for(const bad of [0,-1,2.01,"75%","nil",null,true,[],["1","0.75"],[null],["nil"],[["1"]],Array(1),"1,0.75","1 G28"])
  assert.throws(()=>parseTestProcessOverrides({[topFlowKey]:bad}),/Invalid|safe test range/);
assert.deepEqual(parseTestProcessOverrides({[topFlowKey]:["0.75"],[bottomFlowKey]:"1"}),
  {[topFlowKey]:["0.75"],[bottomFlowKey]:"1"});
console.log("PASS: explicit single-slot top surface vector, distinct from bottom scalar");

// Native classic thin-wall switch is a serialized bool, never a count.
for (const value of ["0","1"]) {
  assert.deepEqual(parseTestProcessOverrides({detect_thin_wall:value}),{detect_thin_wall:value});
}
for (const bad of [0,1,true,false,"true","2","1%",["1"],null]) {
  assert.throws(()=>parseTestProcessOverrides({detect_thin_wall:bad}),/native enum/);
}
console.log("PASS: explicit serialized thin-wall toggle only");

const wallOrders=["inner wall/outer wall","outer wall/inner wall","inner-outer-inner wall"];
for(const value of wallOrders)
  assert.deepEqual(parseTestProcessOverrides({wall_sequence:value}),{wall_sequence:value});
for(const bad of ["Inner/Outer","inner wall/outer wall/infill","outer wall/inner wall ","",0,true,null,["inner wall/outer wall"]])
  assert.throws(()=>parseTestProcessOverrides({wall_sequence:bad}),/native enum/);
console.log("PASS: exact pinned wall-order enum tokens only");

for(const key of ["only_one_wall_top","only_one_wall_first_layer"]){
  for(const value of ["0","1"])
    assert.deepEqual(parseTestProcessOverrides({[key]:value}),{[key]:value});
  for(const bad of [0,1,true,false,"true","2","1%",["1"],null])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/native enum/);
}
assert.deepEqual(parseTestProcessOverrides({only_one_wall_top:"1",only_one_wall_first_layer:"0"}),
  {only_one_wall_top:"1",only_one_wall_first_layer:"0"});
console.log("PASS: independent serialized single-wall surface toggles");

for(const seam of ["nearest","aligned","aligned_back","back","random"])
  assert.deepEqual(parseTestProcessOverrides({seam_position:seam}),{seam_position:seam});
for(const bad of ["Aligned","aligned back","back ","",0,true,null,["aligned"]])
  assert.throws(()=>parseTestProcessOverrides({seam_position:bad}),/native enum/);
console.log("PASS: exact pinned seam-position enum tokens only");

assert.deepEqual(parseTestProcessOverrides({seam_slope_type:"none"}),{seam_slope_type:"none"});
assert.equal(Object.hasOwn(parseTestProcessOverrides({wall_loops:2}),"seam_slope_type"),false);
for(const bad of ["external","all","None","none ","",0,true,null,["none"]])
  assert.throws(()=>parseTestProcessOverrides({seam_slope_type:bad}),/native enum/);
console.log("PASS: explicit scarf OFF only; omission and enabled/invalid values are distinct");

// Canonical direct overrides only; source legacy normalization is separate.
for(const value of ["disabled","enabled","sparse_infill"])
  assert.deepEqual(parseTestProcessOverrides({enable_arc_fitting:value}),{enable_arc_fitting:value});
for(const bad of ["0","1","false","true","Enabled","sparse infill",0,1,true,null,["enabled"]])
  assert.throws(()=>parseTestProcessOverrides({enable_arc_fitting:bad}),/native enum/);
console.log("PASS: canonical arc-fitting process override tokens only");

// Native process speed is scalar; percentages retain the travel-speed unit.
for(const [input,expected] of [[0,"0"],["0%","0%"],["80%","80%"],["35.5","35.5"],[1500,"1500"],["200%","200%"]])
  assert.deepEqual(parseTestProcessOverrides({wipe_speed:input,role_based_wipe_speed:"0"}),{wipe_speed:expected,role_based_wipe_speed:"0"});
for(const bad of [[],["80%"],"201%","1501","-1%","-1","80mm/s","1e2%","Infinity",null,true,{}])
  assert.throws(()=>parseTestProcessOverrides({wipe_speed:bad}),/Invalid|safe test range/);
for(const bad of [0,1,true,"true","2",["1"],null])
  assert.throws(()=>parseTestProcessOverrides({role_based_wipe_speed:bad}),/native enum/);
assert.deepEqual(parseTestProcessOverrides({role_based_wipe_speed:"1"}),{role_based_wipe_speed:"1"});
console.log("PASS: bounded native wipe speed and role-based switch, preserving units");

// Source-pinned coBool, separate from wipe/retraction vectors.
for(const token of ["0","1"])
  assert.deepEqual(parseTestProcessOverrides({reduce_infill_retraction:token}),{reduce_infill_retraction:token});
for(const bad of [0,1,true,false,"true","false","2","1%"," 1 ",["1"],null,"1 G28"])
  assert.throws(()=>parseTestProcessOverrides({reduce_infill_retraction:bad}),/native enum/);
console.log("PASS: exact native reduce-infill-retraction bool only");

// Three independent pinned native coBool settings, not aliases or vectors.
for(const key of ["detect_narrow_internal_solid_infill","thick_bridges","thick_internal_bridges"]){
  for(const token of ["0","1"])
    assert.deepEqual(parseTestProcessOverrides({[key]:token}),{[key]:token});
  for(const bad of [0,1,true,false,"true","false","2","1%"," 1 ",["1"],null,"1 G28"])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/native enum/);
}
assert.deepEqual(parseTestProcessOverrides({detect_narrow_internal_solid_infill:"1",thick_bridges:"0",thick_internal_bridges:"1"}),
  {detect_narrow_internal_solid_infill:"1",thick_bridges:"0",thick_internal_bridges:"1"});
console.log("PASS: independent narrow solid infill and thick bridge bools");

 // External bridge angle and density have independent native scalar units.
 for(const value of ["0","45.5","180"])
   assert.equal(parseTestProcessOverrides({bridge_angle:value}).bridge_angle,value);
 for(const value of ["10%","100%","125%","99.5%"])
   assert.equal(parseTestProcessOverrides({bridge_density:value}).bridge_density,value);
 for(const bad of [-1,180.01,"45%","auto",["45"],null,NaN,Infinity])
   assert.throws(()=>parseTestProcessOverrides({bridge_angle:bad}),/Invalid|outside the safe test range/);
 for(const bad of ["9.99%","125.01%","100",100,["100%"],null,"100% G28"])
   assert.throws(()=>parseTestProcessOverrides({bridge_density:bad}),/Invalid|outside the safe test range/);
 assert.deepEqual(parseTestProcessOverrides({bridge_angle:"0",bridge_density:"110%"}),
   {bridge_angle:"0",bridge_density:"110%"});
 console.log("PASS: external bridge angle sentinel and explicit density units");

// Preserve independent single-nozzle acceleration slots, including relative units.
for(const key of ["default_acceleration","travel_acceleration","initial_layer_acceleration","outer_wall_acceleration","inner_wall_acceleration","top_surface_acceleration","bridge_acceleration","sparse_infill_acceleration","internal_solid_infill_acceleration"]){
  for(const [raw,expected] of [["500",["500"]],[["1000"],["1000"]],[0,["0"]],["20000",["20000"]]])
    assert.deepEqual(parseTestProcessOverrides({[key]:raw})[key],expected);
  for(const raw of [null,"nil",[],Array(1),["1","2"],[null],["nil"],[["500"]],-1,"20001","1e3",Infinity,{},true])
    assert.throws(()=>parseTestProcessOverrides({[key]:raw}),/Invalid|outside the safe test range/);
}
for(const key of ["default_acceleration","travel_acceleration","initial_layer_acceleration","outer_wall_acceleration","inner_wall_acceleration","top_surface_acceleration"])
  assert.throws(()=>parseTestProcessOverrides({[key]:"50%"}),/Invalid/);
for(const key of ["bridge_acceleration","sparse_infill_acceleration","internal_solid_infill_acceleration"]){
  for(const value of ["0%","50%","100%","200%"])
    assert.deepEqual(parseTestProcessOverrides({[key]:value})[key],[value]);
  assert.throws(()=>parseTestProcessOverrides({[key]:"200.01%"}),/outside the safe test range/);
}
console.log("PASS: native single-nozzle acceleration vectors and relative units");

for(const key of ["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk","initial_layer_travel_jerk"]){
  for(const [raw,expected] of [["8.00",["8"]],[["12.5"],["12.5"]],[0,["0"]],["100",["100"]]])
    assert.deepEqual(parseTestProcessOverrides({[key]:raw})[key],expected);
  for(const raw of [null,"nil",[],Array(1),["8","9"],[null],["nil"],[["8"]],-1,"100.01","1e1","8\n",Infinity,{},true])
    assert.throws(()=>parseTestProcessOverrides({[key]:raw}),/Invalid|outside the safe test range/);
  if(key!=="initial_layer_travel_jerk")assert.throws(()=>parseTestProcessOverrides({[key]:"50%"}),/Invalid/);
}
for(const v of ["0%","50%","200%"])assert.deepEqual(parseTestProcessOverrides({initial_layer_travel_jerk:v})["initial_layer_travel_jerk"],[v]);
assert.throws(()=>parseTestProcessOverrides({initial_layer_travel_jerk:"200.01%"}),/outside the safe test range/);
console.log("PASS: eight bounded process jerk vectors and relative first-layer travel units");

// The layer count is native coInt, never a vector, ratio or fractional value.
for(const v of [1,2,3,"1","2","3","3.0"])
  assert.equal(parseTestProcessOverrides({elefant_foot_compensation_layers:v}).elefant_foot_compensation_layers,String(Number(v)));
for(const v of [0,-1,4,1.5,"2.5","3%","3e0",["3"],null,true,{},Infinity])
  assert.throws(()=>parseTestProcessOverrides({elefant_foot_compensation_layers:v}),/Invalid|safe test range/);
for(const v of [0,"0.075",0.15])
  assert.equal(parseTestProcessOverrides({elefant_foot_compensation:v}).elefant_foot_compensation,String(Number(v)));
for(const v of [-0.01,0.16,"15%",["0.15"],null,true])
  assert.throws(()=>parseTestProcessOverrides({elefant_foot_compensation:v}),/Invalid|safe test range/);
console.log("PASS: bounded integer elephant-foot layers and absolute compensation");


// Signed contour is distinct from hole compensation and from unsigned settings.
for(const v of [-0.15,-0.001,0,0.001,0.15,"-0.150","0.000","0.15"]){
  const clean=parseTestProcessOverrides({xy_contour_compensation:v});
  assert.equal(clean.xy_contour_compensation,String(Number(v)));
  assert.deepEqual(parseTestProcessOverrides(clean),clean);
}
for(const v of [-0.151,0.151,0.0001,-0.0001,"-0.15%","-1.5e-1","+0.15",["-0.15"],null,true,{},NaN,Infinity]){
  assert.throws(()=>parseTestProcessOverrides({xy_contour_compensation:v}),/Invalid|safe test range/);
}
for(const v of [-0.15,-0.001,0,0.001,0.15,"-0.150","0.000","0.15"]){
  const clean=parseTestProcessOverrides({xy_hole_compensation:v});
  assert.equal(clean.xy_hole_compensation,String(Number(v)));
  assert.deepEqual(parseTestProcessOverrides(clean),clean);
}
for(const v of [-0.151,0.151,0.0001,-0.0001,"-0.15%","-1.5e-1","+0.15",["-0.15"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({xy_hole_compensation:v}),/Invalid|safe test range/);
assert.deepEqual(parseTestProcessOverrides({xy_contour_compensation:0.15,xy_hole_compensation:-0.15}),
  {xy_contour_compensation:"0.15",xy_hole_compensation:"-0.15"});
assert.throws(()=>parseTestProcessOverrides({elefant_foot_compensation:"-0.15"}),/Invalid|safe test range/);
console.log("PASS: signed scalar contour bounds, precision, stable normalization and independent signed hole key");

 // Scalar FloatOrPercent: native nozzle-relative gap is not a line-width ratio.
 for(const [v,e] of [[0,"0"],["0%","0%"],["10%","10%"],[0.04,"0.04"],["0.040","0.04"],["50%","50%"],[0.2,"0.2"],["0.001","0.001"],["0.001%","0.001%"],["10.000%","10%"]]){
   const clean=parseTestProcessOverrides({seam_gap:v});
   assert.equal(clean.seam_gap,e);
   assert.deepEqual(parseTestProcessOverrides(clean),clean);
 }
 for(const v of [-.001,.201,"50.001%","-1%","0.0001","0.0001%","1e-2","0.04mm","10 %",["10%"],null,true,{},NaN,Infinity,""])
   assert.throws(()=>parseTestProcessOverrides({seam_gap:v}),/Invalid|safe test range/);
 console.log("PASS: bounded seam gap scalar, units and stable serialization");

// Native one-slot small perimeter settings, never a guessed nullable fallback.
for(const [key,valid,bad] of [
  ["small_perimeter_speed",[[6,"6"],["50%","50%"],[["50.000%"],"50%"],["1","1"],["12","12"],["100%","100%"],["1.001","1.001"]],
    [0,"0%","0.999",12.001,"100.001%","1.0001","nil","-1","6 mm/s"]],
  ["small_perimeter_threshold",[[0,"0"],["5","5"],[["20.000"],"20"],["0.001","0.001"]],
    [-1,20.001,"0.0001","5%","nil"]]
]){
  for(const [v,e] of valid){
    const clean=parseTestProcessOverrides({[key]:v});
    assert.deepEqual(clean[key],[e]);
    assert.deepEqual(parseTestProcessOverrides(clean),clean);
  }
  for(const v of [...bad,[],[,"5"],Array(1),["5","5"],[["5"]],null,true,{},"1e0","5\n",NaN,Infinity])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|safe test range/);
}
console.log("PASS: restricted small perimeter nozzle vectors, unit and explicit threshold zero");

{
  const key="top_bottom_infill_wall_overlap";
  for(const [input,expected] of [["0%","0%"],["30%","30%"],[" 25.125% ","25.125%"],["0.001%","0.001%"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input,infill_wall_overlap:"30%"}),{[key]:expected,infill_wall_overlap:"30%"});
  for(const bad of [0,30,"30",["30%"],null,true,"-1%","30.001%","0.0001%","30%%","30% G28","Infinity%"])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid|safe test range/);
  assert.ok(!Object.hasOwn(parseTestProcessOverrides({infill_wall_overlap:"30%"}),key));
}


// Keep top and bottom independent; -1 is a native sentinel, not a negative angle.
for(const key of ["top_layer_direction","bottom_layer_direction"]){
  for(const [input,expected] of [[-1,"-1"],["-1.0","-1"],[0,"0"],["90","90"],[" 90.0 ","90"],[45,"45"],[135,"135"],[22.5,"22.5"],[360,"360"],["359.999","359.999"],["0.001","0.001"],["22.5000","22.5"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input,infill_direction:"45"}),{[key]:expected,infill_direction:"45"});
  for(const bad of [-2,-0.5,361,360.001,22.5001,"0.0001","90%","auto",["90"],null,true,NaN,Infinity,"9e1","90 G28"])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
}
assert.deepEqual(parseTestProcessOverrides({top_layer_direction:90,bottom_layer_direction:-1}),{top_layer_direction:"90",bottom_layer_direction:"-1"});
console.log("PASS: independent bounded fixed skin direction scalars and default sentinel");

// Normal solid direction is separate from sparse and fixed skin angles.
for(const [input,expected] of [[0,"0"],["0.000","0"],[45,"45"],[" 45.0 ","45"],[22.5,"22.5"],[120,"120"],[90,"90"],[360,"360"],["22.5000","22.5"],["0.001","0.001"],["359.999","359.999"],[45.001,"45.001"]])
  assert.deepEqual(parseTestProcessOverrides({solid_infill_direction:input,infill_direction:90,top_layer_direction:-1}),{solid_infill_direction:expected,infill_direction:"90",top_layer_direction:"-1"});
for(const bad of [-1,-0.001,361,360.001,22.5001,"0.0001","45%","4.5e1",["45"],null,true,NaN,Infinity,"45 G28","0x2d",""])
  assert.throws(()=>parseTestProcessOverrides({solid_infill_direction:bad}),/Invalid/);

// Native coString: retain explicit clearing and exact witnessed list order.
for(const value of ["","0,30","30,0"])
  assert.deepEqual(parseTestProcessOverrides({solid_infill_rotate_template:value,solid_infill_direction:45,top_layer_direction:-1}),{solid_infill_rotate_template:value,solid_infill_direction:"45",top_layer_direction:"-1"});
for(const bad of [0,null,true,["0","30"],{}, "0","30","0,90","0,30,60","0, 30"," 0,30","0,30\n","+5","+5#5","0,,30","0,30,","-30,0","0,30;G28","0,30%"])
  assert.throws(()=>parseTestProcessOverrides({solid_infill_rotate_template:bad}),/Unsupported native enum value/);
console.log("PASS: restricted solid rotation string lists and explicit clear");

 // Native sparse template is independent of the solid template and base angle.
for(const value of ["","0,30","30,0","0,22.5,120","0,30,60,90"])
  assert.deepEqual(parseTestProcessOverrides({sparse_infill_rotate_template:value,solid_infill_rotate_template:"30,0",infill_direction:90}),{sparse_infill_rotate_template:value,solid_infill_rotate_template:"30,0",infill_direction:"90"});
for(const bad of [0,null,true,["0","30"],{}, "0","30","0,90","0,30,60","0,22.50,120","0,30,60,90,120","0, 30"," 0,30","0,30\n","+5","+5#5","0,,30","0,30,","-30,0","0,30;G28","0,30%"])
  assert.throws(()=>parseTestProcessOverrides({sparse_infill_rotate_template:bad}),/Unsupported native enum value/);
console.log("PASS: restricted sparse rotation string lists and explicit clear");

{
  const key="print_flow_ratio";
  for(const [input,expected] of [[0.95,"0.95"],["1.000","1"],[1.05,"1.05"],["0.975","0.975"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [0.949,1.051,0.9751,"95%",["1"],null,true,NaN,Infinity,"1 G28","1e0",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.deepEqual(parseTestProcessOverrides({[key]:1,bottom_solid_infill_flow_ratio:0.9}),{[key]:"1",bottom_solid_infill_flow_ratio:"0.9"});
}
console.log("PASS: bounded scalar object flow ratio independent of role flow");

{
  const key="brim_width";
  for(const [input,expected] of [[0,"0"],["2.000","2"],[5,"5"],["2.125","2.125"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [-1,5.001,2.1234,"5%",["5"],null,true,NaN,Infinity,"5 G28","5e0",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.equal(parseTestProcessOverrides({brim_type:"outer_only"}).brim_type,"outer_only");
  assert.equal(parseTestProcessOverrides({wall_loops:2})[key],undefined);
}
console.log("PASS: bounded absolute brim width, no default or implicit type/gap");

{
  const key="brim_object_gap";
  for(const [input,expected] of [[0,"0"],["0.200","0.2"],[0.6,"0.6"],["0.125","0.125"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [-0.001,0.601,0.1234,"20%",["0.2"],null,true,NaN,Infinity,"0.2 G28","2e-1",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.deepEqual(parseTestProcessOverrides({brim_width:5,[key]:0}),{brim_width:"5",[key]:"0"});
  assert.equal(parseTestProcessOverrides({brim_width:5})[key],undefined);
}
console.log("PASS: bounded absolute brim-object gap independent of width");

{
  for(const mode of ["auto_brim","outer_only","inner_only","outer_and_inner","no_brim","brim_ears"])
    assert.deepEqual(parseTestProcessOverrides({brim_type:mode}),{brim_type:mode});
  for(const bad of ["painted","leading_edge_only","Auto"," auto_brim",0,true,null,["auto_brim"],""])
    assert.throws(()=>parseTestProcessOverrides({brim_type:bad}),/Unsupported/);
  assert.equal(parseTestProcessOverrides({brim_width:5}).brim_type,undefined);
}
console.log("PASS: six exact witnessed brim type tokens; absence and rejection preserved");

{
  const key="brim_ears_max_angle";
  for(const [input,expected] of [[0,"0"],["125","125"],["90.125","90.125"],["125.0000","125"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [-1,125.001,90.1234,"125%",["125"],null,true,NaN,Infinity,"125 G28","1e2",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.equal(parseTestProcessOverrides({brim_type:"brim_ears"})[key],undefined);
}
console.log("PASS: bounded absolute mouse-ear angle, explicit zero and absence");

{
  const key="brim_flow_ratio";
  for(const [input,expected] of [[0.8,"0.8"],["1","1"],[1.2,"1.2"],["1.125","1.125"],["1.2000","1.2"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [0,0.799,1.201,1.1234,"80%",["1"],null,true,NaN,Infinity,"1 G28","1e0",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.equal(parseTestProcessOverrides({brim_type:"outer_only"})[key],undefined);
  assert.deepEqual(parseTestProcessOverrides({[key]:0.8,print_flow_ratio:1.05}),{[key]:"0.8",print_flow_ratio:"1.05"});
}
console.log("PASS: bounded scalar brim flow, independent object flow and absence");

{
  const key="first_layer_flow_ratio", gate="set_other_flow_ratios";
  for(const [input,expected] of [[0.8,"0.8"],[1,"1"],["1.125","1.125"],["1.2000","1.2"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [0,0.799,1.201,1.1234,"80%",["1"],null,true,NaN,Infinity,"1e0",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  for(const token of ["0","1"])assert.deepEqual(parseTestProcessOverrides({[gate]:token,[key]:1.2}),{[gate]:token,[key]:"1.2"});
  for(const bad of [0,1,true,false,"true","false","2",["0"],null,""])
    assert.throws(()=>parseTestProcessOverrides({[gate]:bad}),/Unsupported/);
  assert.equal(parseTestProcessOverrides({[key]:0.8})[gate],undefined);
  assert.equal(parseTestProcessOverrides({[gate]:"0"})[key],undefined);
}
console.log("PASS: bounded first-layer ratio and independent exact master switch");

for(const key of ["outer_wall_flow_ratio","inner_wall_flow_ratio","sparse_infill_flow_ratio","internal_solid_infill_flow_ratio","gap_fill_flow_ratio","overhang_flow_ratio","support_flow_ratio","support_interface_flow_ratio"]){
  for(const [input,expected] of [[0.8,"0.8"],[1,"1"],["1.125","1.125"],["1.2000","1.2"]])
    assert.deepEqual(parseTestProcessOverrides({[key]:input}),{[key]:expected});
  for(const bad of [0,0.799,1.201,1.1234,"80%",["1"],null,true,NaN,Infinity,"1e0",""])
    assert.throws(()=>parseTestProcessOverrides({[key]:bad}),/Invalid/);
  assert.equal(parseTestProcessOverrides({set_other_flow_ratios:"0"})[key],undefined);
  assert.equal(parseTestProcessOverrides({[key]:0.8}).set_other_flow_ratios,undefined);
}
assert.deepEqual(parseTestProcessOverrides({outer_wall_flow_ratio:0.8,inner_wall_flow_ratio:1.2,sparse_infill_flow_ratio:1,first_layer_flow_ratio:1.2,set_other_flow_ratios:"1"}),{outer_wall_flow_ratio:"0.8",inner_wall_flow_ratio:"1.2",sparse_infill_flow_ratio:"1",first_layer_flow_ratio:"1.2",set_other_flow_ratios:"1"});
console.log("PASS: bounded independent role flow scalars and absence");

 
// Zero or a bounded positive scalar integer; never infer the support toggle.
for(const [input,expected] of [[0,"0"],["0","0"],[10,"10"],["30","30"],[45,"45"],["70","70"]])
  assert.deepEqual(parseTestProcessOverrides({support_threshold_angle:input}),{support_threshold_angle:expected});
for(const bad of [1,9,71,90,10.5,"45%","4e1",["45"],null,true,NaN,Infinity,""])
  assert.throws(()=>parseTestProcessOverrides({support_threshold_angle:bad}),/Invalid|outside/);
console.log("PASS: bounded positive support threshold; independent enable_support");

// The bounded overlap setting is a percentage, never an absolute mm value.
for(const [input,expected] of [["10%","10%"],["50%","50%"],["90%","90%"],["50.125%","50.125%"]])
  assert.deepEqual(parseTestProcessOverrides({support_threshold_overlap:input}),{support_threshold_overlap:expected});
for(const bad of [50,"50","0.2","0.2mm","9%","91%","50.1234%","1e1%",["50%"],null,true,""])
  assert.throws(()=>parseTestProcessOverrides({support_threshold_overlap:bad}),/Invalid|outside/);
assert.deepEqual(parseTestProcessOverrides({support_threshold_angle:0,support_threshold_overlap:"50%"}),{support_threshold_angle:"0",support_threshold_overlap:"50%"});
console.log("PASS: zero angle and bounded explicit support overlap percent");

for(const [key,good,bad] of [
  ["support_base_pattern_spacing",[1,"2.5",4,"2.125"],[0,0.99,4.01,"2.1234","2%"]],
  ["support_interface_spacing",[0,"0.2",0.5,"0.8","0.325"],[0.1,0.81,"0.2345","50%"]],
  ["support_bottom_interface_spacing",[0,"0.2",0.5,"0.8","0.325"],[0.1,0.81,"0.2345","50%"]]
]){
  for(const v of good)assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [...bad,-1,"1mm",["0.5"],null,true,"","1e-1"])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
}
console.log("PASS: bounded scalar support spacing and explicit solid interface zero");

for(const v of [0,"1",2,"3","2.0"])
  assert.deepEqual(parseTestProcessOverrides({support_interface_top_layers:v}),{support_interface_top_layers:String(Number(v))});
for(const v of [-1,4,1.5,"2%","2mm","2e0",["2"],null,true,""])
  assert.throws(()=>parseTestProcessOverrides({support_interface_top_layers:v}),/Invalid|outside/);
for(const v of [-1,"-1","-1.0",0,"1",2,"2.0",3,"3.0"])
  assert.deepEqual(parseTestProcessOverrides({support_interface_bottom_layers:v}),{support_interface_bottom_layers:String(Number(v))});
for(const v of [-2,4,-1.5,1.5,"-1%","-1mm","-1e0","-01","2%","2mm","2e0",["-1"],["2"],null,true,""])
  assert.throws(()=>parseTestProcessOverrides({support_interface_bottom_layers:v}),/Invalid|outside/);
console.log("PASS: bounded top and bottom interface counts; bottom same-as-top sentinel preserved");

for(const value of ["default","rectilinear","honeycomb","hollow","lightning","rectilinear-grid"])
  assert.deepEqual(parseTestProcessOverrides({support_base_pattern:value}),{support_base_pattern:value});
for(const value of ["Rectilinear-grid"," rectilinear-grid","grid",["rectilinear-grid"],"Lightning"," lightning","Hollow"," hollow","Default","Rectilinear"," honeycomb","",0,true,null,["default"],["hollow"],["lightning"]])
  assert.throws(()=>parseTestProcessOverrides({support_base_pattern:value}),/native enum/);
console.log("PASS: exact witnessed base pattern tokens; hollow, lightning and grid need adapter context");

for(const value of ["auto","rectilinear","concentric"])
  assert.deepEqual(parseTestProcessOverrides({support_interface_pattern:value}),{support_interface_pattern:value});
for(const value of ["spiralinset","rectilinear_interlaced","grid","default","Auto","Rectilinear"," concentric","",0,true,null,["auto"]])
  assert.throws(()=>parseTestProcessOverrides({support_interface_pattern:value}),/native enum/);
assert.deepEqual(parseTestProcessOverrides({support_base_pattern:"honeycomb",support_interface_pattern:"concentric"}),
  {support_base_pattern:"honeycomb",support_interface_pattern:"concentric"});
console.log("PASS: exact witnessed support interface tokens, independent of base pattern");

{
  const key="support_bottom_z_distance";
  for(const v of [0,"0","0.000",0.2,"0.5",0.8,"0.325","0.200"])
    assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [-1,0.001,0.199,0.801,"0.2345","50%","0.5mm","5e-1",["0.5"],null,true,"",Infinity,NaN])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0.5,support_bottom_interface_spacing:0.2}),{[key]:"0.5",support_bottom_interface_spacing:"0.2"});
}
console.log("PASS: bounded positive or explicit zero bottom Z gap scalar");

{
  const key="support_top_z_distance";
  for(const v of [0,"0","0.000",0.2,"0.5",0.8,"0.325","0.200"])
    assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [-1,0.001,0.15,0.199,0.801,"0.2345","50%","0.5mm","5e-1",["0.5"],null,true,"",Infinity,NaN])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0.5,support_bottom_z_distance:0.2}),{[key]:"0.5",support_bottom_z_distance:"0.2"});
}
console.log("PASS: bounded positive or explicit zero top Z gap scalar; independent bottom gap");

assert.deepEqual(parseTestProcessOverrides({support_top_z_distance:0,support_bottom_z_distance:0.8}),{support_top_z_distance:"0",support_bottom_z_distance:"0.8"});

{
  const key="support_object_xy_distance";
  for(const v of [0.2,"0.35",0.6,1.2,"0.350","0.625"])
    assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [-1,0,0.199,1.201,"0.2345","50%","0.6mm","6e-1",["0.6"],null,true,"",Infinity,NaN])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0.6,support_top_z_distance:0.2,support_bottom_z_distance:0.5}),
    {[key]:"0.6",support_top_z_distance:"0.2",support_bottom_z_distance:"0.5"});
  const first="support_object_first_layer_gap";
  for(const v of [0.2,"0.35",0.6,1.2,"0.350","0.625"])
    assert.deepEqual(parseTestProcessOverrides({[first]:v}),{[first]:String(Number(v))});
  for(const v of [-1,0,0.199,1.201,"0.2345","50%","0.6mm","6e-1",["0.6"],null,true,"",Infinity,NaN])
    assert.throws(()=>parseTestProcessOverrides({[first]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0.35,[first]:0.6}),{[key]:"0.35",[first]:"0.6"});
}
console.log("PASS: bounded normal support XY scalar; independent bounded first-layer gap");

{
  const key="raft_first_layer_expansion";
  for(const v of [0,"0.000",0.125,2,"2.500",4])
    assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [-0.001,4.001,"0.1234","50%","2mm","2e0",["2"],null,true,{}, "",NaN,Infinity])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0,support_object_first_layer_gap:0.6}),
    {[key]:"0",support_object_first_layer_gap:"0.6"});
}
console.log("PASS: bounded scalar first-layer support expansion including explicit zero");

{
  const key="support_expansion";
  for(const v of [0,"0.000",0.125,"0.500",1])
    assert.deepEqual(parseTestProcessOverrides({[key]:v}),{[key]:String(Number(v))});
  for(const v of [-4,-1,-0.001,1.001,"0.1234","50%","1mm","1e0",["1"],null,true,{},"",NaN,Infinity])
    assert.throws(()=>parseTestProcessOverrides({[key]:v}),/Invalid|outside/);
  assert.deepEqual(parseTestProcessOverrides({[key]:0,raft_first_layer_expansion:2,support_object_xy_distance:0.2}),
    {[key]:"0",raft_first_layer_expansion:"2",support_object_xy_distance:"0.2"});
}
console.log("PASS: bounded nonnegative normal support expansion; negative values withheld");

// Exact automatic strategy tokens; only independently witnessed styles are admitted.
for (const value of ["normal(auto)","tree(auto)"])
  assert.deepEqual(parseTestProcessOverrides({support_type:value}),{support_type:value});
for (const value of ["normal(manual)","tree(manual)","Tree (auto)","tree","default",["tree(auto)"],null,true,{}])
  assert.throws(()=>parseTestProcessOverrides({support_type:value}),/native enum/);
for (const value of ["tree_strong","tree_slim","tree_hybrid","organic"])
  assert.deepEqual(parseTestProcessOverrides({support_style:value}),{support_style:value});
for(const value of ["default","ORGANIC","grid","snug","TREE_STRONG","TREE_SLIM","TREE_HYBRID","tree_hybrid ",["tree_slim"],["tree_strong"],["tree_hybrid"],null,true,{}])
  assert.throws(()=>parseTestProcessOverrides({support_style:value}),/native enum/);
console.log("PASS: exact automatic support strategy override tokens only");

// Bounded absolute non-Organic diameter; no percent, vectors or Organic alias.
for(const [value,expected] of [[2,"2"],["8.000","8"],["4.125","4.125"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_diameter:value}),{tree_support_branch_diameter:expected});
for(const value of [1,1.999,8.001,10,"5%","0x4","4.1251","4e0",["4"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_diameter:value}),/Invalid|outside/);
assert.throws(()=>parseTestProcessOverrides({tree_support_branch_diameter_organic:"4"}),/Invalid/);
console.log("PASS: bounded non-Organic branch diameter scalar only");

// Bounded non-Organic angle in degrees; no percent, vectors or Organic alias.
for(const [value,expected] of [[10,"10"],["55.000","55"],["32.125","32.125"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_angle:value}),{tree_support_branch_angle:expected});
for(const value of [0,9.999,55.001,60,"40%","0x28","32.1251","4e1",["40"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_angle:value}),/Invalid|outside/);
assert.deepEqual(parseTestProcessOverrides({tree_support_branch_angle_organic:"40"}),{tree_support_branch_angle_organic:"40"}); // distinct Organic key
console.log("PASS: bounded non-Organic branch angle scalar only");

// Bounded non-Organic diameter angle; explicit zero is a valid value.
for(const [value,expected] of [[0,"0"],["15.000","15"],["5.125","5.125"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_diameter_angle:value}),{tree_support_branch_diameter_angle:expected});
for(const value of [-1,15.001,60,"5%","0x5","5.1251","5e0",["5"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_diameter_angle:value}),/Invalid|outside/);
console.log("PASS: bounded strong-tree diameter angle scalar only");

// Bounded non-Organic contact distance; Organic uses a separate key.
for(const [value,expected] of [[2,"2"],["8.000","8"],["5.125","5.125"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_distance:value}),{tree_support_branch_distance:expected});
for(const value of [1,1.999,8.001,10,"5%","0x5","5.1251","5e0",["5"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_distance:value}),/Invalid|outside/);
assert.deepEqual(parseTestProcessOverrides({tree_support_branch_distance_organic:"5"}),{tree_support_branch_distance_organic:"5"}); // distinct Organic key, not a non-Organic alias
console.log("PASS: bounded non-Organic branch distance scalar only");

// Explicit integer wall count: 0 selects automatic walls, not disabled support.
for(const [value,expected] of [[0,"0"],["0.000","0"],[1,"1"],[2,"2"],["2.000","2"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_wall_count:value}),{tree_support_wall_count:expected});
for(const value of [3,-1,1.5,"1.5","2%","0x2","2e0","0e0","0.1","-0","auto",["0"],["2"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_wall_count:value}),/Invalid|outside/);
console.log("PASS: explicit tree support wall count 0 (auto), 1 or 2 only");

 // Organic diameter uses a separate scalar key, only the two measured values.
for(const [value,expected] of [[2,"2"],["2.000","2"],[5,"5"],["5.0","5"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_diameter_organic:value}),{tree_support_branch_diameter_organic:expected});
for(const value of [1,2.001,3,4,5.001,10,"5%","0x5","5e0",["5"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_diameter_organic:value}),/Invalid/);
console.log("PASS: explicit Organic diameter endpoints only");

// Organic node spacing is independent of the non-Organic key and diameter.
for(const [value,expected] of [[1,"1"],["1.000","1"],[5,"5"],["5.0","5"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_distance_organic:value}),{tree_support_branch_distance_organic:expected});
for(const value of [0,1.001,2,4,5.001,10,"5%","0x5","5e0",["5"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_distance_organic:value}),/Invalid/);
console.log("PASS: explicit Organic branch distance endpoints only");

// Organic maximum angle: discrete witnessed values, not the upstream range.
for(const [value,expected] of [[30,"30"],["40.000","40"],[55,"55"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_branch_angle_organic:value}),{tree_support_branch_angle_organic:expected});
for(const value of [0,29,30.001,35,45,54,55.001,60,"40%","0x28","4e1",["40"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_branch_angle_organic:value}),/Invalid/);
console.log("PASS: explicit Organic maximum angle witnessed values only");

// Organic preferred angle: discrete witnessed values, not the upstream range.
for(const [value,expected] of [[10,"10"],["25.000","25"],[35,"35"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_angle_slow:value}),{tree_support_angle_slow:expected});
for(const value of [0,9,10.001,20,30,39,40,85,"25%","0x19","2.5e1",["25"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_angle_slow:value}),/Invalid/);
console.log("PASS: explicit Organic preferred angle witnessed values only");

// Organic tip diameter: discrete decimal values, not the upstream range.
for(const [value,expected] of [[0.6,"0.6"],["0.800","0.8"],[1.2,"1.2"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_tip_diameter:value}),{tree_support_tip_diameter:expected});
for(const value of [0,0.1,0.599,0.7,0.9,1,1.201,2,100,".8","8e-1","0.8%",["0.8"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_tip_diameter:value}),/Invalid/);
console.log("PASS: explicit Organic tip diameter witnessed values only");

// Organic branch density is an explicit percent, never an implicit scalar.
for(const [value,expected] of [["5%","5%"],["30.000%","30%"],["35%","35%"]])
  assert.deepEqual(parseTestProcessOverrides({tree_support_top_rate:value}),{tree_support_top_rate:expected});
for(const value of [5,30,35,"5","30","35","4%","10%","30.1%","36%","0%","5e0%","0x5%","5 %",["30%"],null,true,{},NaN,Infinity])
  assert.throws(()=>parseTestProcessOverrides({tree_support_top_rate:value}),/Invalid/);
console.log("PASS: explicit Organic branch density witnessed percentages only");

// Fractional values are accepted only as complete bounded tuples, never alone.
{
  const keys=["tree_support_branch_diameter_organic","tree_support_branch_distance_organic",
    "tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate"];
  const tuples=[["2.5","1.5","42.5","27.5","0.9","22.5%"],["3.5","3.5","47.5","32.5","1.1","32.5%"]];
  for (const [i,tuple] of tuples.entries()){
    const expected=Object.fromEntries(keys.map((key,j)=>[key,tuple[j]]));
    const raw=Object.fromEntries(keys.map((key,j)=>[key,j===5?tuple[j].replace("%","00%"):j%2?tuple[j]+"00":Number(tuple[j])]));
    assert.deepEqual(parseTestProcessOverrides(raw),expected);
    for (const [j,key] of keys.entries()){
      const missing={...raw};delete missing[key];
      assert.throws(()=>parseTestProcessOverrides(missing),/Invalid/);
      assert.deepEqual(parseTestProcessOverrides({...raw,[key]:tuples[1-i][j]}),{...expected,[key]:tuples[1-i][j]});
      assert.throws(()=>parseTestProcessOverrides({...raw,[key]:[tuple[j]]}),/Invalid/);
      assert.throws(()=>parseTestProcessOverrides({...raw,[key]:j===5?tuple[j].slice(0,-1):"0.0001"}),/Invalid/);
    }
  }
  console.log("PASS: bounded joint fractional Organic tuples normalize; cross-corners accepted, partial and malformed inputs rejected");
}

// Upstream range validation is deliberately separate from witnessed admission.
{
  const keys=["tree_support_branch_diameter_organic","tree_support_branch_distance_organic",
    "tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate"];
  const make=values=>Object.fromEntries(keys.map((key,i)=>[key,values[i]]));
  const base=make(["3.2500",2.75,"43.125","25.250","1.050","17.1250%"]);
  assert.deepEqual(normalizeNonClampingOrganicGeometry(base),make(["3.25","2.75","43.125","25.25","1.05","17.125%"]));
  assert.equal(witnessedOrganicFractionalTuple(base),null);
  assert.deepEqual(parseTestProcessOverrides(base),normalizeNonClampingOrganicGeometry(base));
  const outsideBox={...base,[keys[1]]:"5.001"};
  assert.ok(normalizeNonClampingOrganicGeometry(outsideBox));
  assert.equal(boundedOrganicFractionalTuple(outsideBox),null);
  assert.throws(()=>parseTestProcessOverrides(outsideBox),/Invalid/);
  // Bounds and non-clamping relationship edges. A 0.006-degree gap is
  // larger than 1e-4 radians; 0.005 is not. No desktop clamp emulation.
  for(const values of [
    ["1","1","10.006","10","0.1","5%"],
    ["10","10","60","59.994","10","35%"],
    ["2","1","40","25","2","30%"]
  ]) assert.ok(normalizeNonClampingOrganicGeometry(make(values)));
  for(const [key,values] of [
    [keys[0],["0.999","10.001"]],
    [keys[1],["0.999","10.001"]],
    [keys[2],["0","60.001","25.255","25.250"]],
    [keys[3],["9.999","43.120","43.125","85.001"]],
    [keys[4],["0.099","3.251","100.001"]],
    [keys[5],["4.999%","35.001%","17.1251%",17.125,"17.125","17.125 %"]]
  ]) for(const value of values) assert.equal(normalizeNonClampingOrganicGeometry({...base,[key]:value}),null,key+":"+value);
  for(const key of keys){
    const missing={...base};delete missing[key];
    assert.equal(normalizeNonClampingOrganicGeometry(missing),null);
    assert.equal(normalizeNonClampingOrganicGeometry(Object.assign(Object.create({[key]:base[key]}),missing)),null);
    for(const value of [null,true,[],{},NaN,Infinity,"0x2","2e0","2;G28"])
      assert.equal(normalizeNonClampingOrganicGeometry({...base,[key]:value}),null);
  }
  assert.equal(normalizeNonClampingOrganicGeometry({...base,[keys[0]]:"3.2501"}),null);
  console.log("PASS: bounded non-clamping Organic geometry validation is separate from exact witnessed admission");
}

// Interior and just-outside edges of the deliberately narrow diagnostic box.
{
  const keys=["tree_support_branch_diameter_organic","tree_support_branch_distance_organic","tree_support_branch_angle_organic","tree_support_angle_slow","tree_support_tip_diameter","tree_support_top_rate"];
  const make=values=>Object.fromEntries(keys.map((key,i)=>[key,values[i]]));
  const interior=make(["3.125","2.625","44.375","29.125","1.025","27.375%"]);
  assert.deepEqual(boundedOrganicFractionalTuple(interior),interior);
  assert.deepEqual(parseTestProcessOverrides(interior),interior);
  assert.equal(witnessedOrganicFractionalTuple(interior),null);
  // Include the full default tuple and new fractional/mixed inputs between
  // the old lower corner and default geometry.
  for(const values of [["2","1","40","25","0.8","30%"],
    ["2.25","1.25","41.25","26.25","0.85","27.375%"],
    ["2","3.5","40","32.5","1.1","22.5%"],
    ["3.5","1","47.5","25","0.8","32.5%"],
    ["2.25","1.25","41.25","26.25","0.85","5%"],
    ["3.125","2.625","44.375","29.125","1.025","17.125%"],
    ["3.5","1","47.5","25","0.8","35%"],
    ["2.25","3.501","41.25","26.25","0.85","5%"],
    ["3.125","4.25","44.375","29.125","1.025","17.125%"],
    ["3.25","5","47.5","25.25","0.95","35%"],
    ["3.501","3.501","41.25","26.25","0.85","5%"],
    ["4.25","4.25","44.375","29.125","1.025","17.125%"],
    ["5","5","47.5","25.25","0.95","35%"],
    ["3.501","3.501","47.501","26.25","0.85","5%"],
    ["4.25","4.25","51.25","29.125","1.025","17.125%"],
    ["5","5","55","25.25","0.95","35%"],
    ["3.501","3.501","47.501","10","0.85","5%"],
    ["4.25","4.25","51.25","17.125","1.025","17.125%"],
    ["5","5","55","35","0.95","35%"],
    ["3.501","3.501","47.501","24.999","0.85","5%"],
    ["4.25","4.25","51.25","32.501","1.025","17.125%"],
    ["3.501","3.501","47.501","10","0.6","5%"],
    ["4.25","4.25","51.25","17.125","0.725","17.125%"],
    ["5","5","55","35","1.2","35%"],
    ["3.501","3.501","47.501","24.999","0.799","5%"],
    ["4.25","4.25","51.25","32.501","1.101","17.125%"]]) {
    const candidate=make(values);
    assert.deepEqual(boundedOrganicFractionalTuple(candidate),candidate);
    assert.deepEqual(parseTestProcessOverrides(candidate),candidate);
  }
  const outside=[["1.999","5.001"],["0.999","5.001"],["39.999","55.001"],["9.999","35.001"],["0.599","1.201"],["4.999%","35.001%"]];
  for(const [i,key] of keys.entries()) for(const value of outside[i]) {
    const candidate={...interior,[key]:value};
    // Spacing below 1 mm, preferred angle below 10 degrees and density outside 5–35% are invalid upstream;
    // the remaining edges are valid upstream but outside the local policy.
    if ((i===1 && value==="0.999") || (i===3 && value==="9.999") || i===5) assert.equal(normalizeNonClampingOrganicGeometry(candidate),null);
    else assert.ok(normalizeNonClampingOrganicGeometry(candidate));
    assert.equal(boundedOrganicFractionalTuple(candidate),null);
    assert.throws(()=>parseTestProcessOverrides(candidate),/Invalid/);
  }
  console.log("PASS: bounded Organic interior normalization and twelve just-outside edges");
}

// Explicit restricted alignment wire value; omission never invents a default.
for (const flag of ["0","1"]) assert.deepEqual(parseTestProcessOverrides({align_infill_direction_to_model:flag,infill_direction:"45"}),{align_infill_direction_to_model:flag,infill_direction:"45"});
for (const bad of [0,1,true,false,null,["1"],{},"","true","01"," 1","1\n","2"]) assert.throws(()=>parseTestProcessOverrides({align_infill_direction_to_model:bad}),/Unsupported native enum value/);
assert.ok(!Object.hasOwn(parseTestProcessOverrides({infill_direction:"45"}),"align_infill_direction_to_model"));

 // Exact complete source-pinned tuple, native one-slot wire, no partial or
 // implicit numeric/percent coercion.
{
  const tuple={enable_overhang_speed:"1",overhang_1_4_speed:"0",
    overhang_2_4_speed:"50%",overhang_3_4_speed:"30%",overhang_4_4_speed:"10%"};
  const wire=Object.fromEntries(Object.entries(tuple).map(([k,v])=>[k,[v]]));
  assert.deepEqual(parseTestProcessOverrides(tuple),wire);
  assert.deepEqual(parseTestProcessOverrides(wire),wire);
  for(const bad of [null,0,"0%","nil",["0","0"],[],[0],["0 "]]){
    assert.throws(()=>parseTestProcessOverrides({...tuple,overhang_1_4_speed:bad}),/overhang/);
  }
  for(const key of Object.keys(tuple)){
    const partial={...tuple};delete partial[key];
    assert.throws(()=>parseTestProcessOverrides(partial),/overhang/);
  }
  assert.throws(()=>parseTestProcessOverrides({...tuple,enable_overhang_speed:"0"}),/overhang/);
  console.log("PASS: complete witnessed overhang tuple only, single-slot wire and negative controls");
}

// Pinned scalar coBool: no boolean, numeric, vector or textual coercion.
for(const flag of ["0","1"]){
  assert.deepEqual(parseTestProcessOverrides({detect_overhang_wall:flag}),{detect_overhang_wall:flag});
}
for(const bad of [true,false,0,1,"true","false","2","nil"," 1",["1"],null]){
  assert.throws(()=>parseTestProcessOverrides({detect_overhang_wall:bad}),/native enum/);
}
console.log("PASS: detect_overhang_wall exact scalar bool only");

 // Exact scalar coBool; do not infer detect_overhang_wall.
for(const flag of ["0","1"]){
  assert.deepEqual(parseTestProcessOverrides({extra_perimeters_on_overhangs:flag}),{extra_perimeters_on_overhangs:flag});
}
for(const bad of [true,false,0,1,"true","false","2","nil"," 1",["1"],[],null]){
  assert.throws(()=>parseTestProcessOverrides({extra_perimeters_on_overhangs:bad}),/native enum/);
}
console.log("PASS: extra_perimeters_on_overhangs exact scalar bool only");
