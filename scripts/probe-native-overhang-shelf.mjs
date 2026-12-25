// Native-only, full source-pinned CR-10 diagnostic, never print approval.
// Match the historical WASM role witness, not its complete effective profile.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {witness,layerWitness,collinearCoverageRows} from './overhang-shelf-role-witness.mjs';

const cases=[['base','1','0'],['on','1','1'],['off','0','0'],['off-extra','0','1'],['repeat','1','1']];
const fixed={layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
  top_shell_layers:'3',bottom_shell_layers:'3',top_surface_pattern:'monotonic',
  bottom_surface_pattern:'monotonic',sparse_infill_pattern:'grid',sparse_infill_density:'20%',
  infill_wall_overlap:'30%',top_bottom_infill_wall_overlap:'30%',line_width:'0.42',
  inner_wall_line_width:'0.45',outer_wall_line_width:'0.42',solid_infill_line_width:'0.42',
  raft_layers:'0',spiral_mode:'0',seam_position:'back',seam_slope_type:'none',
  enable_arc_fitting:'disabled',elefant_foot_compensation:'0',xy_contour_compensation:'0',
  xy_hole_compensation:'0',seam_gap:'0',outer_wall_speed:'12',inner_wall_speed:'16',
  travel_speed:'50',bridge_speed:'40',enable_support:'0',brim_type:'no_brim',skirt_loops:'0'};
function classify([base,on,off,offExtra,repeat]){
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if(![base,on,off,offExtra,repeat].every(v=>v['outer wall'].strokes>0))return 'inconclusive_missing_wall';
  if(!eq(on,repeat))return 'inconclusive_repeatability';
  if(!eq(off,offExtra))return 'unexpected_effect_without_detection';
  if(off['overhang wall'].strokes!==0||base['overhang wall'].strokes===0)return 'inconclusive_detection_control';
  return on['overhang wall'].xy_mm>base['overhang wall'].xy_mm+0.01
    ?'observed_extra_overhang_perimeters':'inconclusive_no_extra_path';
}
function generatorFixed(generator){
  assert.ok(generator==='classic'||generator==='arachne','Unsupported wall generator');
  return {...fixed,wall_generator:generator};
}
// The pinned CR-10 child enables one-wall top surfaces; the historical
// raw WASM fixture did not override the upstream false default. Isolate
// this one input without assuming that the historical effective config
// is fully known. Keep the original five-condition gate unchanged.
const topCases=[['top-two-base','1','0'],['top-two-on','1','1']];
// Pinned PrintConfig.cpp: precise_outer_wall is true by default; CR-10
// overrides it to false. PerimeterGenerator requires InnerOuter sequence.
// Compare independently of the top-wall toggle (never mix both changes).
const preciseCases=[['precise-base','1','0'],['precise-on','1','1']];
function preciseShelfSettings(source,selected,detect,extra){
  assert.equal(source.precise_outer_wall,'0','Pinned native baseline must disable precise wall');
  assert.equal(source.wall_sequence,'inner wall/outer wall','Precise wall requires inner-outer sequence');
  const before=shelfSettings(source,selected,detect,extra);
  assert.equal(before.precise_outer_wall,'0');
  assert.equal(before.wall_sequence,'inner wall/outer wall');
  return {...before,precise_outer_wall:'1'};
}
// Pin: PrintConfig.cpp defines resolution as coFloat, default 0.01 mm.
// CR-10 explicitly selects 0.012 mm. Change this input independently;
// a null effect on this rectilinear fixture is a valid diagnostic outcome.
// Joint top-wall/precise-wall intervention: a 2x2 contrast with the
// existing baseline and single-setting variants, at each extra-wall value.
const jointCases=[['joint-base','1','0'],['joint-on','1','1']];
function jointShelfSettings(source,selected,detect,extra){
  const before=preciseShelfSettings(source,selected,detect,extra);
  assert.equal(before.only_one_wall_top,'1');
  return {...before,only_one_wall_top:'0'};
}
// Pinned LayerRegion.cpp sets overhang_flow via bridging_flow(frPerimeter,
// thick_bridges). With thick bridges disabled, bridge_flow affects Flow.
// PerimeterGenerator uses this flow's spacing for the extra paths.
// CR-10 selects 0.95; upstream default is 1. Hold the joint variant fixed.
const bridgeFlowCases=[['joint-flow-base','1','0'],['joint-flow-on','1','1']];
function jointBridgeFlowSettings(source,selected,detect,extra){
  assert.equal(source.bridge_flow,'0.95','Pinned native baseline bridge_flow must be 0.95');
  assert.equal(source.thick_bridges,'0','Pinned native baseline must disable thick bridges');
  const before=jointShelfSettings(source,selected,detect,extra);
  assert.equal(before.bridge_flow,'0.95');
  assert.equal(before.thick_bridges,'0');
  return {...before,bridge_flow:'1'};
}
const resolutionCases=[['resolution-base','1','0'],['resolution-on','1','1']];
function resolutionShelfSettings(source,selected,detect,extra){
  assert.equal(source.resolution,'0.012','Pinned native baseline resolution must be 0.012');
  const before=shelfSettings(source,selected,detect,extra);
  assert.equal(before.resolution,'0.012');
  return {...before,resolution:'0.01'};
}
function shelfSettings(source,selected,detect,extra,twoTop=false){
  assert.equal(source.only_one_wall_top,'1','Pinned native baseline must enable one-wall top');
  return {...source,...selected,detect_overhang_wall:detect,extra_perimeters_on_overhangs:extra,
    ...(twoTop?{only_one_wall_top:'0'}:{})};
}
function prepare(dir,generator){
  const selected=generatorFixed(generator);
  const source=JSON.parse(readFileSync(join(dir,'process.json'),'utf8'));
  assert.equal(source.name,'0.20mm Standard @Creality CR-10 0.4 nozzle');
  for(const [label,detect,extra] of [...cases,...topCases,...preciseCases,...resolutionCases,...jointCases,...bridgeFlowCases]){
    const settings=label.startsWith('joint-flow-')?jointBridgeFlowSettings(source,selected,detect,extra):
      label.startsWith('joint-')?jointShelfSettings(source,selected,detect,extra):
      label.startsWith('precise-')?preciseShelfSettings(source,selected,detect,extra):
      label.startsWith('resolution-')?resolutionShelfSettings(source,selected,detect,extra):
      shelfSettings(source,selected,detect,extra,label.startsWith('top-two-'));
    const bytes=JSON.stringify(settings,null,2)+'\n';
    writeFileSync(join(dir,'shelf-'+generator+'-'+label+'.json'),bytes,{flag:'wx',mode:0o600});
    console.log('NATIVE_SHELF_PROCESS_SHA256',generator,label,createHash('sha256').update(bytes).digest('hex'));
  }
}
// Difference-in-differences: AB - A - B + baseline. This is a
// diagnostic contrast, not a requirement that toolpaths be additive.
function interaction(base,top,precise,joint){
  return Object.fromEntries(Object.entries(base).map(([role,b])=>{
    const a=top[role],p=precise[role],j=joint[role];
    return [role,{baseline:b,top_only:a,precise_only:p,joint:j,
      interaction_xy_mm:Number((j.xy_mm-a.xy_mm-p.xy_mm+b.xy_mm).toFixed(6)),
      interaction_strokes:j.strokes-a.strokes-p.strokes+b.strokes,
      joint_equals_baseline_xyz:j.ordered_xyz_001mm_sha256===b.ordered_xyz_001mm_sha256}];
  }));
}
// Frozen bounded summaries, not G-code or an alternative engine. Source:
// https://github.com/temesotejam/layer-workbench/actions/runs/51484241939/job/159104060836
// WASM_RAW_EXTRA_OVERHANG_PERIMETERS and WASM_RAW_ARACHNE_EXTRA_OVERHANG_PERIMETERS.
// The historical full effective profile was not captured. Do not use this
// comparison to certify parity, relax the native gate or restore WASM CI.
const historicalWasm={
  "classic": [
    {
      "detect": "1",
      "extra": "0",
      "roles": {
        "outer wall": {
          "strokes": 189,
          "xy_mm": 2956.28,
          "ordered_xyz_001mm_sha256": "e0d4081d685c3f55073286dc852674302b7fb8b38a25ba691f23d88c9d59f96a"
        },
        "inner wall": {
          "strokes": 187,
          "xy_mm": 2794.46,
          "ordered_xyz_001mm_sha256": "695403926c6596b9e792594d3e50ad05e53d97e4ea68dc56a4be6ed7862abaf7"
        },
        "overhang wall": {
          "strokes": 6,
          "xy_mm": 87.78,
          "ordered_xyz_001mm_sha256": "f10e60643c73449d9695df4a9e6b4518cb898a698e25bb671256bd0dd81c6ac4"
        }
      }
    },
    {
      "detect": "1",
      "extra": "1",
      "roles": {
        "outer wall": {
          "strokes": 189,
          "xy_mm": 2956.28,
          "ordered_xyz_001mm_sha256": "e0d4081d685c3f55073286dc852674302b7fb8b38a25ba691f23d88c9d59f96a"
        },
        "inner wall": {
          "strokes": 187,
          "xy_mm": 2794.46,
          "ordered_xyz_001mm_sha256": "695403926c6596b9e792594d3e50ad05e53d97e4ea68dc56a4be6ed7862abaf7"
        },
        "overhang wall": {
          "strokes": 261,
          "xy_mm": 766.51,
          "ordered_xyz_001mm_sha256": "2820d1a0e21c295e456208dede76583eecd21c5458b3a89815ff3e10a15a0e0a"
        }
      }
    }
  ],
  "arachne": [
    {
      "detect": "1",
      "extra": "0",
      "roles": {
        "outer wall": {
          "strokes": 189,
          "xy_mm": 2956.28,
          "ordered_xyz_001mm_sha256": "e0d4081d685c3f55073286dc852674302b7fb8b38a25ba691f23d88c9d59f96a"
        },
        "inner wall": {
          "strokes": 187,
          "xy_mm": 2804.504,
          "ordered_xyz_001mm_sha256": "2607f861713b907df395ea840a896662b6ec81bc186fb4be24b676b6324142b7"
        },
        "overhang wall": {
          "strokes": 6,
          "xy_mm": 87.888,
          "ordered_xyz_001mm_sha256": "ec294b86a73e4170181bf323c75fc4a0761b180567d14df285d89f192ba2748d"
        }
      }
    },
    {
      "detect": "1",
      "extra": "1",
      "roles": {
        "outer wall": {
          "strokes": 189,
          "xy_mm": 2956.28,
          "ordered_xyz_001mm_sha256": "e0d4081d685c3f55073286dc852674302b7fb8b38a25ba691f23d88c9d59f96a"
        },
        "inner wall": {
          "strokes": 187,
          "xy_mm": 2804.504,
          "ordered_xyz_001mm_sha256": "2607f861713b907df395ea840a896662b6ec81bc186fb4be24b676b6324142b7"
        },
        "overhang wall": {
          "strokes": 265,
          "xy_mm": 775.434,
          "ordered_xyz_001mm_sha256": "64356f43f0149a15ff8e591b9a797f1225a7f8421553ff318fcb9f0f63e403d0"
        }
      }
    }
  ]
};
function historicalComparison(generator, nativeRows){
  generatorFixed(generator);
  assert.equal(nativeRows.length,2);
  return nativeRows.map((row,i)=>{
    const historical=historicalWasm[generator][i];
    assert.equal(row.label,i===0?'joint-flow-base':'joint-flow-on');
    assert.equal(row.detect,historical.detect);
    assert.equal(row.extra,historical.extra);
    assert.deepEqual(Object.keys(row.roles).sort(),Object.keys(historical.roles).sort());
    return {label:row.label,detect:row.detect,extra:row.extra,roles:Object.fromEntries(
      Object.entries(historical.roles).map(([role,wasm])=>{
        const native=row.roles[role];
        assert.ok(Number.isFinite(native.xy_mm)&&native.xy_mm>=0);
        assert.ok(Number.isSafeInteger(native.strokes)&&native.strokes>=0);
        assert.match(native.ordered_xyz_001mm_sha256,/^[a-f0-9]{64}$/);
        const delta=Number((native.xy_mm-wasm.xy_mm).toFixed(6));
        const strokes=native.strokes-wasm.strokes;
        const ordered=native.ordered_xyz_001mm_sha256===wasm.ordered_xyz_001mm_sha256;
        return [role,{native,wasm,delta_xy_mm:delta,delta_strokes:strokes,
          ordered_xyz_equal:ordered,
          role_witness_equal:delta===0&&strokes===0&&ordered}];
      }))};
  });
}
function measure(dir,generator){
  const selected=generatorFixed(generator);
  const readCase=([label,detect,extra])=>{
    const path=join(dir,generator,label,'plate_1.gcode'),size=statSync(path).size;
    assert.ok(size>=1024&&size<=20_000_000,'G-code size outside fixture budget');
    return {label,detect,extra,roles:witness(readFileSync(path,'utf8'))};
  };
  const rows=cases.map(readCase);
  const result=classify(rows.map(r=>r.roles));
  console.log('NATIVE_'+generator.toUpperCase()+'_EXTRA_OVERHANG '+JSON.stringify({
    upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    profile:'full CR-10 + Generic PLA; explicit process overrides',fixed:selected,cases:rows,result,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false
  }));
  assert.equal(result,'observed_extra_overhang_perimeters');
  const sensitivityComparisons=(variants,baselines=rows)=>variants.map(readCase).map((variant,i)=>{
    const baseline=baselines[i];
    assert.equal(baseline.detect,variant.detect);
    assert.equal(baseline.extra,variant.extra);
    assert.ok(variant.roles['outer wall'].strokes>0);
    return {label:variant.label,baseline_label:baseline.label,roles:Object.fromEntries(
      Object.entries(variant.roles).map(([role,after])=>{
        const before=baseline.roles[role];
        return [role,{before,after,delta_xy_mm:Number((after.xy_mm-before.xy_mm).toFixed(6)),
          delta_strokes:after.strokes-before.strokes,
          ordered_xyz_equal:before.ordered_xyz_001mm_sha256===after.ordered_xyz_001mm_sha256}];
      }))};
  });
  console.log('NATIVE_'+generator.toUpperCase()+'_TOP_WALL_SENSITIVITY '+JSON.stringify({
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_input:'only_one_wall_top',baseline:'1',candidate:'0',comparisons:sensitivityComparisons(topCases),
    effective_config_identity_verified:false,native_wasm_equal_inputs:false,
    native_desktop_parity:false,printer_ready:false
  }));
  console.log('NATIVE_'+generator.toUpperCase()+'_PRECISE_WALL_SENSITIVITY '+JSON.stringify({
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_input:'precise_outer_wall',baseline:'0',candidate:'1',
    wall_sequence:'inner wall/outer wall',comparisons:sensitivityComparisons(preciseCases),
    effective_config_identity_verified:false,native_wasm_equal_inputs:false,
    native_desktop_parity:false,printer_ready:false
  }));
  console.log('NATIVE_'+generator.toUpperCase()+'_RESOLUTION_SENSITIVITY '+JSON.stringify({
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_input:'resolution',baseline:'0.012',candidate:'0.01',unit:'mm',
    comparisons:sensitivityComparisons(resolutionCases),
    effective_config_identity_verified:false,native_wasm_equal_inputs:false,
    native_desktop_parity:false,printer_ready:false
  }));
  const topRows=topCases.map(readCase),preciseRows=preciseCases.map(readCase),jointRows=jointCases.map(readCase);
  console.log('NATIVE_'+generator.toUpperCase()+'_TOP_PRECISE_INTERACTION '+JSON.stringify({
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_inputs:{only_one_wall_top:['1','0'],precise_outer_wall:['0','1']},
    comparisons:jointRows.map((j,i)=>{
      const b=rows[i],a=topRows[i],p=preciseRows[i];
      for(const v of [a,p,j]){
        assert.equal(v.detect,b.detect);
        assert.equal(v.extra,b.extra);
        assert.ok(v.roles['outer wall'].strokes>0);
      }
      return {label:j.label,extra:j.extra,roles:interaction(b.roles,a.roles,p.roles,j.roles)};
    }),effective_config_identity_verified:false,native_wasm_equal_inputs:false,
    native_desktop_parity:false,printer_ready:false
  }));
  console.log('NATIVE_'+generator.toUpperCase()+'_JOINT_BRIDGE_FLOW_SENSITIVITY '+JSON.stringify({
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_input:'bridge_flow',baseline:'0.95',candidate:'1',
    held_inputs:{only_one_wall_top:'0',precise_outer_wall:'1',thick_bridges:'0'},
    comparisons:sensitivityComparisons(bridgeFlowCases,jointRows),
    effective_config_identity_verified:false,native_wasm_equal_inputs:false,
    native_desktop_parity:false,printer_ready:false
  }));
  // Historical shelf logs contain only aggregate role witnesses. Do not
  // fabricate layer matches: record native-side layer hashes independently.
  const readLayerCase=([label,detect,extra])=>{
    const path=join(dir,generator,label,'plate_1.gcode'),size=statSync(path).size;
    assert.ok(size>=1024&&size<=20_000_000,'G-code size outside fixture budget');
    const roles=layerWitness(readFileSync(path,'utf8'));
    assert.ok(roles['outer wall'].length>0);
    return {label,detect,extra,roles};
  };
  const layerCases=bridgeFlowCases.map(readLayerCase);
  console.log('NATIVE_'+generator.toUpperCase()+'_LAYER_ROLE_WITNESS '+JSON.stringify({
    upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    cases:layerCases,native_only:true,historical_wasm_layer_data_available:false,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false
  }));
  const jointLayerCases=jointCases.map(readLayerCase);
  console.log('NATIVE_'+generator.toUpperCase()+'_BRIDGE_FLOW_LAYER_CONTRAST '+JSON.stringify({
    upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    changed_input:'bridge_flow',before:'0.95',after:'1',
    comparisons:layerCases.map((row,i)=>{
      const baseline=jointLayerCases[i];
      assert.equal(row.detect,baseline.detect);
      assert.equal(row.extra,baseline.extra);
      return {label:row.label,baseline_label:baseline.label,extra:row.extra,
        roles:compareLayerRoles(baseline.roles,row.roles)};
    }),native_only:true,native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false
  }));
  console.log('NATIVE_'+generator.toUpperCase()+'_HISTORICAL_WASM_ROLE_COMPARISON '+JSON.stringify({
    historical_run:51484241939,historical_job:159104060836,
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    native_variant:'joint top/precise wall and bridge flow',
    comparisons:historicalComparison(generator,bridgeFlowCases.map(readCase)),
    historical_summary_only:true,effective_config_identity_verified:false,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false
  }));
}
// Compare matching Z levels, never align by array ordinal. These are
// quantized geometry witnesses only; no extrusion, speed or full G-code parity.
function compareLayerRoles(before,after){
  const roles=['outer wall','inner wall','overhang wall'];
  const hashes=['ordered_xyz_001mm_sha256','undirected_segment_multiset_001mm_sha256',
    'collinear_coverage_multiset_001mm_sha256'];
  const index=rows=>{
    assert.ok(Array.isArray(rows)&&rows.length<=2000,'Invalid layer witness rows');
    const map=new Map();
    for(const row of rows){
      assert.ok(Number.isFinite(row.z_mm)&&row.z_mm>0.25,'Invalid witness Z');
      assert.ok(Number.isSafeInteger(row.strokes)&&row.strokes>0);
      assert.ok(Number.isFinite(row.xy_mm)&&row.xy_mm>0);
      for(const key of hashes)assert.match(row[key],/^[a-f0-9]{64}$/);
      assert.ok(Number.isFinite(row.positive_e_axis_sum)&&row.positive_e_axis_sum>=0,'Invalid E witness');
      assert.match(row.ordered_positive_e_1e9_sha256,/^[a-f0-9]{64}$/);
      assert.ok(Number.isSafeInteger(row.known_feedrate_strokes)&&row.known_feedrate_strokes>=0&&
        row.known_feedrate_strokes<=row.strokes,'Invalid feedrate coverage');
      if(row.known_feedrate_strokes===row.strokes){
        assert.ok(Number.isFinite(row.nominal_xy_seconds)&&row.nominal_xy_seconds>=0,'Invalid nominal time');
        assert.match(row.ordered_feedrate_1e6_sha256,/^[a-f0-9]{64}$/);
      }else{
        assert.equal(row.nominal_xy_seconds,null,'Incomplete feedrate witness');
        assert.equal(row.ordered_feedrate_1e6_sha256,null,'Incomplete feedrate sequence');
      }
      assert.ok(!map.has(row.z_mm),'Duplicate witness Z');
      map.set(row.z_mm,row);
    }
    return map;
  };
  for(const input of [before,after])assert.deepEqual(Object.keys(input).sort(),[...roles].sort());
  return Object.fromEntries(roles.map(role=>{
    const a=index(before[role]),b=index(after[role]);
    const levels=[...new Set([...a.keys(),...b.keys()])].sort((x,y)=>x-y);
    const counts={ordered_quantized:0,undirected_only:0,coverage_only:0,
      geometry_changed:0,before_only:0,after_only:0};
    const rows=levels.map(z=>{
      const x=a.get(z),y=b.get(z);
      let kind;
      if(!x)kind='after_only';
      else if(!y)kind='before_only';
      else {
        const [ordered,undirected,coverage]=hashes.map(key=>x[key]===y[key]);
        assert.ok(!ordered||(undirected&&coverage),'Inconsistent ordered witness');
        assert.ok(!undirected||coverage,'Inconsistent undirected witness');
        kind=ordered?'ordered_quantized':undirected?'undirected_only':
          coverage?'coverage_only':'geometry_changed';
      }
      counts[kind]++;
      // Compare ordered command sequences only where the associated ordered
      // quantized geometry matches. Otherwise there is no stroke correspondence.
      const sameOrdered=kind==='ordered_quantized';
      // Layer aggregate ratio is descriptive only, not per-stroke scaling proof.
      // Do not divide by zero or compare layers lacking ordered correspondence.
      const ratio=sameOrdered&&x.positive_e_axis_sum>0?
        y.positive_e_axis_sum/x.positive_e_axis_sum:null;
      return {z_mm:z,kind,
        ordered_geometry_e_sum_ratio:Number.isFinite(ratio)?ratio:null,
        ordered_positive_e_equal:sameOrdered?x.ordered_positive_e_1e9_sha256===y.ordered_positive_e_1e9_sha256:null,
        ordered_feedrate_equal:sameOrdered&&x.ordered_feedrate_1e6_sha256!==null&&y.ordered_feedrate_1e6_sha256!==null?
          x.ordered_feedrate_1e6_sha256===y.ordered_feedrate_1e6_sha256:null,
        delta_xy_mm:Number(((y?.xy_mm??0)-(x?.xy_mm??0)).toFixed(6)),
        delta_strokes:(y?.strokes??0)-(x?.strokes??0),
        delta_positive_e_axis_sum:Number(((y?.positive_e_axis_sum??0)-(x?.positive_e_axis_sum??0)).toFixed(9)),
        // Missing layer contributes zero motion, but a present layer with an
        // unknown F command must remain unknown rather than imply zero time.
        delta_nominal_xy_seconds:x?.nominal_xy_seconds===null||y?.nominal_xy_seconds===null?null:
          Number(((y?.nominal_xy_seconds??0)-(x?.nominal_xy_seconds??0)).toFixed(9))};
    });
    const ratios=rows.map(r=>r.ordered_geometry_e_sum_ratio).filter(r=>r!==null).sort((a,b)=>a-b);
    const mid=Math.floor(ratios.length/2);
    const median=ratios.length%2?ratios[mid]:ratios[mid-1]/2+ratios[mid]/2;
    return [role,{counts,rows,ordered_geometry_e_sum_ratio_summary:{
      comparable_layers:ratios.length,not_comparable_layers:rows.length-ratios.length,
      min:ratios[0]??null,median:ratios.length?median:null,max:ratios.at(-1)??null}}];
  }));
}

// Compare actual independently generated reports, never the frozen aggregate
// fallback. The fixture hash is a declared provenance field, not a proof of
// equal effective profiles or of the authenticity of arbitrary JSON inputs.
// Contrast of two cross-engine gaps: (WASM on - native on) -
// (WASM off - native off). This does not establish causal equivalence
// because effective profiles are not identical.
function extraWallEffectContrast(base,on){
  const keys=['delta_xy_mm','delta_strokes','delta_positive_e_axis_sum','delta_nominal_xy_seconds'];
  const precision=[6,0,9,9];
  return Object.fromEntries(Object.keys(base).map(role=>{
    const a=new Map(base[role].rows.map(row=>[row.z_mm,row]));
    const b=new Map(on[role].rows.map(row=>[row.z_mm,row]));
    const zs=[...new Set([...a.keys(),...b.keys()])].sort((x,y)=>x-y);
    const rows=zs.map(z=>{
      const x=a.get(z),y=b.get(z);
      const values=keys.map((key,i)=>{
        // A missing role at Z in BOTH engines has zero gap for that case;
        // unknown commanded feedrate in a present layer remains unknown.
        const v=x?x[key]:0,w=y?y[key]:0;
        return v===null||w===null?null:Number((w-v).toFixed(precision[i]));
      });
      return {z_mm:z,base_kind:x?.kind??'absent_both',on_kind:y?.kind??'absent_both',
        ...Object.fromEntries(keys.map((key,i)=>[key,values[i]]))};
    });
    const totals=Object.fromEntries(keys.map((key,i)=>[key,
      rows.some(row=>row[key]===null)?null:Number(rows.reduce((sum,row)=>sum+row[key],0).toFixed(precision[i]))]));
    return [role,{rows,totals}];
  }));
}

function compareShelfReports(native,wasm,generator){
  generatorFixed(generator);
  const fixtureHash='fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402';
  assert.equal(native.upstream_commit,'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19');
  for(const report of [native,wasm]){
    assert.equal(report.source_stl_sha256,fixtureHash,'Shelf fixture identity mismatch');
    assert.equal(report.native_desktop_parity,false);
    assert.equal(report.printer_ready,false);
  }
  assert.equal(native.native_only,true);
  assert.equal(native.native_wasm_equal_inputs,false);
  assert.equal(wasm.restricted_admission,false);
  assert.equal(wasm.result,'observed_extra_overhang_perimeters');
  assert.equal(wasm.fixture,'one-sided shelf; '+(generator==='classic'?'Classic':'Arachne')+'; raw native-json; no supports','Wrong generator or route');
  assert.ok(Array.isArray(native.cases)&&native.cases.length===2);
  assert.ok(Array.isArray(wasm.cases)&&wasm.cases.length===cases.length);
  for(const [i,[label,detect,extra]] of cases.entries()){
    const row=wasm.cases[i];
    assert.equal(row.detect,detect,'WASM case detection mismatch');
    assert.equal(row.extra,extra,'WASM case extra mismatch');
    assert.ok(Array.isArray(row.layer_roles?.['outer wall'])&&row.layer_roles['outer wall'].length>0,
      'Fresh WASM layer witness required');
    // Reject partially copied or malformed witness rows, including controls.
    compareLayerRoles(row.layer_roles,row.layer_roles);
  }
  const comparisons=bridgeFlowCases.map(([label,detect,extra],i)=>{
    const a=native.cases[i],b=wasm.cases[i];
    assert.equal(a.label,label,'Native case label mismatch');
    assert.equal(a.detect,detect);
    assert.equal(a.extra,extra);
    assert.ok(Array.isArray(a.roles?.['outer wall'])&&a.roles['outer wall'].length>0);
    return {label,detect,extra,roles:compareLayerRoles(a.roles,b.layer_roles)};
  });
  return {generator,source_stl_sha256:fixtureHash,comparisons,
    extra_wall_effect_contrast:extraWallEffectContrast(comparisons[0].roles,comparisons[1].roles),
    extra_wall_effect_contrast_scope:'WASM minus native gap, on minus base; descriptive only',
    comparison_scope:'Selected role-tagged strokes above first layer; native joint-flow vs raw WASM',
    provenance_fields_checked:true,effective_config_identity_verified:false,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false};
}
function readWitnessReport(path){
  const size=statSync(path).size;
  assert.ok(size>0&&size<=20_000_000,'Witness report outside size budget');
  return JSON.parse(readFileSync(path,'utf8'));
}

function selfTest(){
  assert.deepEqual(generatorFixed('classic'),fixed);
  assert.deepEqual(generatorFixed('arachne'),{...fixed,wall_generator:'arachne'});
  assert.equal(fixed.wall_generator,'classic');
  for(const generator of ['classic','arachne']){
    const source={only_one_wall_top:'1',arbitrary_preserved:'value'};
    const before=shelfSettings(source,generatorFixed(generator),'1','1');
    const after=shelfSettings(source,generatorFixed(generator),'1','1',true);
    assert.deepEqual(Object.keys(after).filter(k=>after[k]!==before[k]),['only_one_wall_top']);
    assert.equal(after.only_one_wall_top,'0');
    assert.equal(source.only_one_wall_top,'1');
    assert.throws(()=>shelfSettings({},generatorFixed(generator),'1','1'),/Pinned native baseline/);
  }
  console.log('PASS: one-wall top sensitivity changes exactly one input in both generators');
  for(const generator of ['classic','arachne'])for(const extra of ['0','1']){
    const source={only_one_wall_top:'1',precise_outer_wall:'0',wall_sequence:'inner wall/outer wall',arbitrary_preserved:'value'};
    const selected=generatorFixed(generator);
    const before=shelfSettings(source,selected,'1',extra);
    const after=preciseShelfSettings(source,selected,'1',extra);
    assert.deepEqual(Object.keys(after).filter(k=>after[k]!==before[k]),['precise_outer_wall']);
    assert.equal(after.precise_outer_wall,'1');
    assert.equal(after.only_one_wall_top,'1');
    assert.equal(source.precise_outer_wall,'0');
    for(const bad of [undefined,'1',true])assert.throws(()=>preciseShelfSettings({...source,precise_outer_wall:bad},selected,'1',extra),/baseline/);
    for(const bad of [undefined,'outer wall/inner wall'])assert.throws(()=>preciseShelfSettings({...source,wall_sequence:bad},selected,'1',extra),/inner-outer/);
  }
  console.log('PASS: precise-wall sensitivity changes exactly one input with required wall sequence in both generators');
  for(const generator of ['classic','arachne'])for(const extra of ['0','1']){
    const source=Object.freeze({only_one_wall_top:'1',precise_outer_wall:'0',
      wall_sequence:'inner wall/outer wall',resolution:'0.012',arbitrary_preserved:'value'});
    const selected=generatorFixed(generator);
    const before=shelfSettings(source,selected,'1',extra);
    const after=resolutionShelfSettings(source,selected,'1',extra);
    assert.deepEqual(Object.keys(after).filter(k=>after[k]!==before[k]),['resolution']);
    assert.equal(after.resolution,'0.01');
    assert.equal(after.only_one_wall_top,'1');
    assert.equal(after.precise_outer_wall,'0');
    assert.equal(source.resolution,'0.012');
    for(const bad of [undefined,'0.01',0.012,'0.012mm',['0.012']])
      assert.throws(()=>resolutionShelfSettings({...source,resolution:bad},selected,'1',extra),/baseline resolution/);
    assert.throws(()=>resolutionShelfSettings(source,{...selected,resolution:'0.02'},'1',extra));
  }
  console.log('PASS: resolution sensitivity changes exactly one pinned input in both generators');
  for(const generator of ['classic','arachne'])for(const extra of ['0','1']){
    const source=Object.freeze({only_one_wall_top:'1',precise_outer_wall:'0',
      wall_sequence:'inner wall/outer wall',resolution:'0.012',arbitrary_preserved:'value'});
    const selected=generatorFixed(generator);
    const before=shelfSettings(source,selected,'1',extra);
    const after=jointShelfSettings(source,selected,'1',extra);
    assert.deepEqual(Object.keys(after).filter(k=>after[k]!==before[k]).sort(),
      ['only_one_wall_top','precise_outer_wall']);
    assert.equal(after.only_one_wall_top,'0');
    assert.equal(after.precise_outer_wall,'1');
    assert.equal(after.resolution,'0.012');
    assert.equal(after.arbitrary_preserved,'value');
    assert.throws(()=>jointShelfSettings({...source,wall_sequence:'outer wall/inner wall'},selected,'1',extra),/inner-outer/);
    assert.throws(()=>jointShelfSettings({...source,only_one_wall_top:'0'},selected,'1',extra),/baseline/);
    assert.throws(()=>jointShelfSettings(source,{...selected,precise_outer_wall:'1'},'1',extra));
  }
  for(const generator of ['classic','arachne'])for(const extra of ['0','1']){
    const source=Object.freeze({only_one_wall_top:'1',precise_outer_wall:'0',
      wall_sequence:'inner wall/outer wall',resolution:'0.012',bridge_flow:'0.95',
      thick_bridges:'0',arbitrary_preserved:'value'});
    const selected=generatorFixed(generator);
    const before=jointShelfSettings(source,selected,'1',extra);
    const after=jointBridgeFlowSettings(source,selected,'1',extra);
    assert.deepEqual(Object.keys(after).filter(k=>after[k]!==before[k]),['bridge_flow']);
    assert.equal(after.bridge_flow,'1');
    assert.equal(after.only_one_wall_top,'0');
    assert.equal(after.precise_outer_wall,'1');
    assert.equal(after.extra_perimeters_on_overhangs,extra);
    assert.equal(after.thick_bridges,'0');
    assert.equal(after.arbitrary_preserved,'value');
    for(const bad of [undefined,0.95,'1','95%',['0.95']])
      assert.throws(()=>jointBridgeFlowSettings({...source,bridge_flow:bad},selected,'1',extra),/baseline bridge_flow/);
    for(const bad of [undefined,'1',false])
      assert.throws(()=>jointBridgeFlowSettings({...source,thick_bridges:bad},selected,'1',extra),/thick bridges/);
    assert.throws(()=>jointBridgeFlowSettings(source,{...selected,bridge_flow:'1'},'1',extra));
  }
  console.log('PASS: joint bridge flow sensitivity changes exactly one pinned input in both generators');
  const metric=(xy_mm,strokes,hash)=>({xy_mm,strokes,ordered_xyz_001mm_sha256:hash});
  const contrast=interaction({wall:metric(10,2,'a')},{wall:metric(12,3,'b')},
    {wall:metric(13,4,'c')},{wall:metric(16,6,'d')}).wall;
  assert.equal(contrast.interaction_xy_mm,1);
  assert.equal(contrast.interaction_strokes,1);
  assert.equal(contrast.joint_equals_baseline_xyz,false);
  const additive=interaction({wall:metric(10,2,'a')},{wall:metric(12,3,'b')},
    {wall:metric(13,4,'c')},{wall:metric(15,5,'a')}).wall;
  assert.equal(additive.interaction_xy_mm,0);
  assert.equal(additive.interaction_strokes,0);
  assert.equal(additive.joint_equals_baseline_xyz,true);
  console.log('PASS: joint top/precise contrast changes exactly two pinned inputs and measures non-additivity');
  for(const bad of [undefined,'Arachne','../classic',''])assert.throws(()=>generatorFixed(bad),/Unsupported wall generator/);
  const make=(x)=>witness(['G90','M83','G1 Z0.5 F1200','; FEATURE: Outer wall','G1 X10 E0.1 F720',
    ...(x?['; FEATURE: Overhang wall','G1 X'+(10+x)+' E0.1 F120']:[])].join('\n'));
  const base=make(2),on=make(5),off=make(0);
  assert.equal(base['overhang wall'].xy_mm,2);
  assert.equal(on['overhang wall'].xy_mm,5);
  assert.equal(classify([base,on,off,off,on]),'observed_extra_overhang_perimeters');
  assert.equal(classify([base,on,off,base,on]),'unexpected_effect_without_detection');
  assert.equal(classify([base,on,off,off,base]),'inconclusive_repeatability');
  assert.equal(classify([base,base,off,off,base]),'inconclusive_no_extra_path');
  assert.equal(classify([off,on,off,off,on]),'inconclusive_detection_control');
  const missing=witness('G90\nM83\nG1 Z0.5\nG1 X1 E0.1');
  assert.equal(classify([base,on,missing,off,on]),'inconclusive_missing_wall');
  console.log('PASS: native shelf witness positive and five negative controls');
  const layerCode=(moves)=>['G90','M83','G1 X0 Y0 Z0.25','; FEATURE: Outer wall',
    'G1 X1 E0.1','G1 X0 Y0 Z0.5',...moves,
    'G1 X0 Y0 Z0.75','; FEATURE: Inner wall','G1 X3 E0.1'].join('\n');
  const original=layerWitness(layerCode(['G1 X10 E0.1','G1 Y10 E0.1']));
  const reversed=layerWitness(layerCode(['G1 X10 Y10','G1 Y0 E0.1','G1 X0 E0.1']));
  const split=layerWitness(layerCode(['G1 X5 E0.1','G1 X10 E0.1','G1 Y10 E0.1']));
  assert.equal(original['outer wall'].length,1);
  assert.equal(original['outer wall'][0].z_mm,0.5);
  assert.equal(original['outer wall'][0].strokes,2);
  assert.equal(original['outer wall'][0].xy_mm,20);
  assert.equal(original['inner wall'][0].z_mm,0.75);
  assert.equal(original['overhang wall'].length,0);
  const a=original['outer wall'][0],b=reversed['outer wall'][0],c=split['outer wall'][0];
  assert.notEqual(a.ordered_xyz_001mm_sha256,b.ordered_xyz_001mm_sha256);
  assert.equal(a.undirected_segment_multiset_001mm_sha256,b.undirected_segment_multiset_001mm_sha256);
  assert.equal(a.xy_mm,c.xy_mm);
  assert.equal(c.strokes,3);
  assert.notEqual(a.undirected_segment_multiset_001mm_sha256,c.undirected_segment_multiset_001mm_sha256);
  console.log('PASS: layer role witnesses retain layer and multiplicity, ignore direction/order only in secondary hash');
  assert.equal(a.collinear_coverage_multiset_001mm_sha256,b.collinear_coverage_multiset_001mm_sha256);
  assert.equal(a.collinear_coverage_multiset_001mm_sha256,c.collinear_coverage_multiset_001mm_sha256);
  const compareOuter=(x,y)=>compareLayerRoles(x,y)['outer wall'];
  assert.equal(compareOuter(original,original).counts.ordered_quantized,1);
  assert.equal(compareOuter(original,reversed).counts.undirected_only,1);
  assert.equal(compareOuter(original,split).counts.coverage_only,1);
  const shortened=layerWitness(layerCode(['G1 X9 E0.1','G1 Y10 E0.1']));
  assert.equal(compareOuter(original,shortened).counts.geometry_changed,1);
  assert.equal(compareOuter(original,shortened).rows[0].delta_xy_mm,-1);
  const shifted=structuredClone(original);
  shifted['outer wall'][0].z_mm=0.6;
  assert.deepEqual(compareOuter(original,shifted).rows.map(r=>r.kind),['before_only','after_only']);
  const duplicate=structuredClone(original);
  duplicate['outer wall'].push(duplicate['outer wall'][0]);
  assert.throws(()=>compareOuter(original,duplicate),/Duplicate witness Z/);
  assert.throws(()=>compareLayerRoles(original,{}));
  const inconsistent=structuredClone(original);
  inconsistent['outer wall'][0].collinear_coverage_multiset_001mm_sha256='f'.repeat(64);
  assert.throws(()=>compareOuter(original,inconsistent),/Inconsistent ordered witness/);
  console.log('PASS: layer contrast separates ordered, undirected, subdivision, geometry and missing-Z differences');
  // Cross-engine contrast cancels a constant geometry gap and preserves
  // case-specific differences, including layers absent from both engines.
  const originalGap=compareLayerRoles(original,shortened);
  const noGap=compareLayerRoles(original,original);
  const cancelled=extraWallEffectContrast(originalGap,originalGap)['outer wall'];
  assert.equal(cancelled.totals.delta_xy_mm,0);
  const changed=extraWallEffectContrast(noGap,originalGap)['outer wall'];
  assert.equal(changed.rows[0].delta_xy_mm,-1);
  assert.equal(changed.totals.delta_xy_mm,-1);
  assert.equal(changed.totals.delta_nominal_xy_seconds,null);
  const onlyOn=extraWallEffectContrast(compareLayerRoles(
    {'outer wall':[],'inner wall':[],'overhang wall':[]},
    {'outer wall':[],'inner wall':[],'overhang wall':[]}),originalGap)['outer wall'];
  assert.equal(onlyOn.rows[0].base_kind,'absent_both');
  assert.equal(onlyOn.totals.delta_xy_mm,-1);
  console.log('PASS: paired extra-wall contrast cancels constant gaps, preserves missing layers and unknown F');
  // Equal XYZ does not imply equal positive E or modal commanded F.
  const slow=layerWitness(layerCode(['G1 X10 E0.1 F600','G1 Y10 E0.2']));
  const fast=layerWitness(layerCode(['G1 X10 E0.2 F1200','G1 Y10 E0.4']));
  const motion=compareOuter(slow,fast).rows[0];
  assert.equal(motion.kind,'ordered_quantized');
  assert.equal(slow['outer wall'][0].positive_e_axis_sum,0.3);
  assert.equal(slow['outer wall'][0].known_feedrate_strokes,2);
  assert.equal(slow['outer wall'][0].nominal_xy_seconds,2);
  assert.equal(motion.delta_positive_e_axis_sum,0.3);
  assert.equal(motion.ordered_geometry_e_sum_ratio,2);
  assert.deepEqual(compareOuter(slow,fast).ordered_geometry_e_sum_ratio_summary,
    {comparable_layers:1,not_comparable_layers:0,min:2,median:2,max:2});
  const zeroE=structuredClone(slow);
  zeroE['outer wall'][0].positive_e_axis_sum=0;
  assert.equal(compareOuter(zeroE,fast).rows[0].ordered_geometry_e_sum_ratio,null);
  assert.deepEqual(compareOuter(original,split).ordered_geometry_e_sum_ratio_summary,
    {comparable_layers:0,not_comparable_layers:1,min:null,median:null,max:null});
  const doubledLayers=structuredClone(slow);
  doubledLayers['outer wall'].push({...doubledLayers['outer wall'][0],z_mm:1});
  const variedLayers=structuredClone(doubledLayers);
  variedLayers['outer wall'][0].positive_e_axis_sum=0.6;
  variedLayers['outer wall'][1].positive_e_axis_sum=1.2;
  assert.deepEqual(compareOuter(doubledLayers,variedLayers).ordered_geometry_e_sum_ratio_summary,
    {comparable_layers:2,not_comparable_layers:0,min:2,median:3,max:4});
  assert.equal(motion.delta_nominal_xy_seconds,-1);
  assert.equal(compareOuter(original,fast).rows[0].delta_nominal_xy_seconds,null);
  const partial=layerWitness(layerCode(['G1 X10 E0.1','G1 Y10 E0.1 F600']));
  assert.equal(partial['outer wall'][0].known_feedrate_strokes,1);
  assert.equal(partial['outer wall'][0].nominal_xy_seconds,null);
  const inverse=layerWitness('G90\nM83\nG93\nG1 Z0.5\n; FEATURE: Outer wall\nG1 X10 E0.1 F600');
  assert.equal(inverse['outer wall'][0].known_feedrate_strokes,0);
  assert.equal(inverse['outer wall'][0].nominal_xy_seconds,null);
  const malformed=structuredClone(partial);
  malformed['outer wall'][0].nominal_xy_seconds=1;
  assert.throws(()=>compareOuter(original,malformed),/Incomplete feedrate witness/);
  console.log('PASS: equal geometry can differ in commanded E and nominal XY seconds; unknown F stays unknown');
  // Two equal-length strokes: swapping E or F preserves the totals but
  // changes which location receives that extrusion or speed command.
  const sequence=layerWitness(layerCode(['G1 X10 E0.1 F600','G1 Y10 E0.2 F1200']));
  const eSwap=layerWitness(layerCode(['G1 X10 E0.2 F600','G1 Y10 E0.1 F1200']));
  const fSwap=layerWitness(layerCode(['G1 X10 E0.1 F1200','G1 Y10 E0.2 F600']));
  const same=compareOuter(sequence,sequence).rows[0];
  assert.equal(same.ordered_positive_e_equal,true);
  assert.equal(same.ordered_feedrate_equal,true);
  const eDiff=compareOuter(sequence,eSwap).rows[0];
  assert.equal(eDiff.delta_positive_e_axis_sum,0);
  assert.equal(eDiff.ordered_geometry_e_sum_ratio,1); // Aggregate match does not erase ordered E mismatch.
  assert.equal(eDiff.delta_nominal_xy_seconds,0);
  assert.equal(eDiff.ordered_positive_e_equal,false);
  assert.equal(eDiff.ordered_feedrate_equal,true);
  const fDiff=compareOuter(sequence,fSwap).rows[0];
  assert.equal(fDiff.delta_positive_e_axis_sum,0);
  assert.equal(fDiff.delta_nominal_xy_seconds,0);
  assert.equal(fDiff.ordered_positive_e_equal,true);
  assert.equal(fDiff.ordered_feedrate_equal,false);
  assert.equal(compareOuter(sequence,partial).rows[0].ordered_feedrate_equal,null);
  assert.equal(compareOuter(original,split).rows[0].ordered_positive_e_equal,null);
  assert.equal(compareOuter(original,reversed).rows[0].ordered_feedrate_equal,null);
  const badSequence=structuredClone(partial);
  badSequence['outer wall'][0].ordered_feedrate_1e6_sha256='a'.repeat(64);
  assert.throws(()=>compareOuter(sequence,badSequence),/Incomplete feedrate sequence/);
  console.log('PASS: swapped E or F commands detected despite equal totals and XYZ; incomparable sequences remain null');
  // The actual report interface must fail closed on old aggregate-only logs,
  // swapped generators/cases and different source fixtures.
  for(const generator of ['classic','arachne']){
    const identity={source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
      native_desktop_parity:false,printer_ready:false};
    const native={...identity,upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
      native_only:true,native_wasm_equal_inputs:false,
      cases:bridgeFlowCases.map(([label,detect,extra])=>({label,detect,extra,roles:sequence}))};
    const wasm={...identity,fixture:'one-sided shelf; '+(generator==='classic'?'Classic':'Arachne')+'; raw native-json; no supports',
      restricted_admission:false,result:'observed_extra_overhang_perimeters',
      cases:cases.map(([label,detect,extra],i)=>({detect,extra,layer_roles:i===1?eSwap:sequence}))};
    const compared=compareShelfReports(native,wasm,generator);
    assert.equal(compared.comparisons[0].roles['outer wall'].rows[0].ordered_positive_e_equal,true);
    assert.equal(compared.comparisons[1].roles['outer wall'].rows[0].ordered_positive_e_equal,false);
    assert.equal(compared.native_desktop_parity,false);
    assert.equal(compared.effective_config_identity_verified,false);
    assert.equal(compared.extra_wall_effect_contrast['outer wall'].totals.delta_positive_e_axis_sum,0);
    assert.equal(compared.extra_wall_effect_contrast['outer wall'].totals.delta_xy_mm,0);
    assert.throws(()=>compareShelfReports(native,wasm,generator==='classic'?'arachne':'classic'),/Wrong generator/);
    assert.throws(()=>compareShelfReports(native,{...wasm,source_stl_sha256:'0'.repeat(64)},generator),/fixture identity/);
    const missing=structuredClone(wasm);delete missing.cases[0].layer_roles;
    assert.throws(()=>compareShelfReports(native,missing,generator),/Fresh WASM layer witness/);
    const swapped=structuredClone(wasm);[swapped.cases[0],swapped.cases[1]]=[swapped.cases[1],swapped.cases[0]];
    assert.throws(()=>compareShelfReports(native,swapped,generator),/case extra mismatch/);
    const wrong=structuredClone(native);wrong.cases[1].label='joint-on';
    assert.throws(()=>compareShelfReports(wrong,wasm,generator),/Native case label/);
  }
  console.log('PASS: actual native/raw WASM report comparator rejects wrong fixture, route, cases and aggregate-only reports');
  const p=x=>[x,2,3],seg=(a,b)=>[...a,...b],s=(a,b)=>seg(p(a),p(b));
  const cover=collinearCoverageRows;
  assert.deepEqual(cover([s(-10,10)]),cover([s(10,0),s(-10,0)]));
  assert.notDeepEqual(cover([s(-10,10)]),cover([s(-10,-1),s(0,10)]));
  assert.notDeepEqual(cover([s(-10,10)]),cover([s(-10,1),s(0,10)]));
  assert.deepEqual(cover([s(0,10),s(3,7)]),cover([s(0,3),s(3,7),s(3,7),s(7,10)]));
  assert.notDeepEqual(cover([s(0,10),s(0,10)]),cover([s(0,10)]));
  assert.deepEqual(cover([seg([0,0,0],[6,9,3])]),
    cover([seg([2,3,1],[0,0,0]),seg([2,3,1],[6,9,3])]));
  assert.notDeepEqual(cover([s(0,10)]),cover([seg([0,3,3],[10,3,3])]));
  assert.notDeepEqual(cover([s(0,10)]),cover([seg([0,2,4],[10,2,4])]));
  assert.notDeepEqual(cover([s(0,10)]),cover([s(0,10),s(5,5)]));
  assert.throws(()=>cover([[0,0,0,NaN,1,2]]),/Unsafe quantized/);
  assert.throws(()=>cover([[0,0,0,1,2,Number.MAX_SAFE_INTEGER+1]]),/Unsafe quantized/);
  console.log('PASS: exact lattice coverage ignores collinear subdivision but preserves gaps, overlaps, offsets and multiplicity');
  for(const generator of ['classic','arachne']){
    const rows=historicalWasm[generator].map((c,i)=>({...c,label:i===0?'joint-flow-base':'joint-flow-on'}));
    const perfect=historicalComparison(generator,rows);
    assert.ok(perfect.every(c=>Object.values(c.roles).every(v=>v.role_witness_equal)));
    const altered=structuredClone(rows);
    altered[1].roles['overhang wall'].ordered_xyz_001mm_sha256='a'.repeat(64);
    const mismatch=historicalComparison(generator,altered)[1].roles['overhang wall'];
    assert.equal(mismatch.delta_xy_mm,0);
    assert.equal(mismatch.delta_strokes,0);
    assert.equal(mismatch.ordered_xyz_equal,false);
    assert.equal(mismatch.role_witness_equal,false);
    const differentCount=structuredClone(rows);
    differentCount[1].roles['inner wall'].strokes++;
    assert.equal(historicalComparison(generator,differentCount)[1].roles['inner wall'].role_witness_equal,false);
    assert.throws(()=>historicalComparison(generator,[rows[1],rows[0]]));
    assert.throws(()=>historicalComparison(generator,rows.slice(0,1)));
    assert.throws(()=>historicalComparison(generator,[{...rows[0],roles:{}},rows[1]]));
  }
  assert.throws(()=>historicalComparison('unknown',[]));
  console.log('PASS: frozen historical role comparison distinguishes length, count and ordered hash; rejects mismatched cases');
}
const [,,mode,dir,generator,...unexpected]=process.argv;
if(mode==='--self-test'&&!dir&&!generator&&!unexpected.length)selfTest();
else if(mode==='--prepare'&&dir&&generator&&!unexpected.length)prepare(dir,generator);
else if(mode==='--measure'&&dir&&generator&&!unexpected.length)measure(dir,generator);
else if(mode==='--compare-reports'&&dir&&generator&&unexpected.length===1)
  console.log(JSON.stringify(compareShelfReports(readWitnessReport(dir),readWitnessReport(generator),unexpected[0])));
else throw Error('Expected --self-test, --prepare DIR GENERATOR, --measure DIR GENERATOR or --compare-reports NATIVE_JSON WASM_JSON GENERATOR');
