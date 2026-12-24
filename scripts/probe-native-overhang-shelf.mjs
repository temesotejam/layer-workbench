// Native-only, full source-pinned CR-10 diagnostic, never print approval.
// Match the historical WASM role witness, not its complete effective profile.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {parseGcodeToolpaths} from './gcode-preview-parser.mjs';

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
function witness(code){
  const parsed=parseGcodeToolpaths(code);
  assert.equal(parsed.skippedMalformedMotion,0);
  assert.equal(parsed.skippedArcs,0);
  return Object.fromEntries(['outer wall','inner wall','overhang wall'].map(role=>{
    const hash=createHash('sha256');
    let strokes=0,total=0;
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
      total+=len;strokes++;
      hash.update(JSON.stringify([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000)))+'\n');
    }
    return [role,{strokes,xy_mm:Number(total.toFixed(6)),ordered_xyz_001mm_sha256:hash.digest('hex')}];
  }));
}
// Diagnostic only: subdivision-invariant coverage of exactly collinear
// quantized segments. Not a tolerance-based or extrusion/sequence match.
function collinearCoverageRows(rows){
  // Exact integer-micrometre XYZ lattice. The canonical primitive direction,
  // line moment (p x d) and projected interval (p dot d) identify a 3D line
  // without floating-point slopes, and preserve repeated/overlapping passes.
  const abs=x=>x<0n?-x:x;
  const gcd=(a,b)=>{a=abs(a);b=abs(b);while(b){[a,b]=[b,a%b];}return a;};
  const lines=new Map(),points=new Map();
  for(const row of rows){
    if(row.length!==6||!row.every(Number.isSafeInteger))throw Error('Unsafe quantized coverage coordinate');
    const p=row.slice(0,3).map(BigInt),q=row.slice(3).map(BigInt);
    let d=q.map((x,i)=>x-p[i]);
    const g=d.reduce(gcd,0n);
    if(g===0n){
      // A nonzero physical stroke may collapse during quantization.
      // Keep the point multiplicity instead of silently dropping it.
      const key=p.join(',');
      points.set(key,(points.get(key)??0)+1);
      continue;
    }
    d=d.map(x=>x/g);
    if(d.find(x=>x!==0n)<0n)d=d.map(x=>-x);
    const moment=[p[1]*d[2]-p[2]*d[1],p[2]*d[0]-p[0]*d[2],p[0]*d[1]-p[1]*d[0]];
    const key=[...d,...moment].join(',');
    const project=a=>a.reduce((sum,x,i)=>sum+x*d[i],0n);
    let lo=project(p),hi=project(q);
    if(lo>hi)[lo,hi]=[hi,lo];
    if(!lines.has(key))lines.set(key,new Map());
    const events=lines.get(key);
    events.set(lo,(events.get(lo)??0)+1);
    events.set(hi,(events.get(hi)??0)-1);
  }
  const result=[];
  for(const key of [...lines.keys()].sort()){
    const events=[...lines.get(key)].filter(([,n])=>n!==0).sort(([a],[b])=>a<b?-1:a>b?1:0);
    let count=0,previous=null;
    for(const [at,delta] of events){
      if(count>0)result.push(['line',key,String(previous),String(at),count]);
      count+=delta;
      if(count<0)throw Error('Invalid coverage multiplicity');
      previous=at;
    }
    if(count!==0)throw Error('Unbalanced coverage intervals');
  }
  for(const key of [...points.keys()].sort())result.push(['point',key,points.get(key)]);
  return result;
}
// Native-side layer witnesses for future exact-pinned WASM replay. Preserve
// segment multiplicity: an undirected hash removes only direction and order,
// NOT subdivision, overlaps, extrusion amount, or geometric tolerance.
function layerWitness(code){
  const aggregate=witness(code),parsed=parseGcodeToolpaths(code);
  const roles=Object.fromEntries(Object.keys(aggregate).map(role=>[role,[]]));
  const digest=rows=>createHash('sha256').update(rows.map(v=>JSON.stringify(v)+'\n').join('')).digest('hex');
  for(const [role,layers] of Object.entries(roles)){
    let count=0,total=0;
    const all=[];
    for(const layer of parsed.layers){
      const ordered=[];
      let length=0;
      for(const s of layer.segments){
        if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
        const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
        const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000));
        ordered.push(xyz);
        length+=len;
      }
      if(!ordered.length)continue;
      const undirected=ordered.map(xyz=>{
        const a=xyz.slice(0,3),b=xyz.slice(3);
        return JSON.stringify(a)<=JSON.stringify(b)?xyz:[...b,...a];
      }).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
      all.push(...ordered);
      count+=ordered.length;total+=length;
      layers.push({z_mm:layer.z,strokes:ordered.length,xy_mm:Number(length.toFixed(6)),
        ordered_xyz_001mm_sha256:digest(ordered),
        undirected_segment_multiset_001mm_sha256:digest(undirected),
        collinear_coverage_multiset_001mm_sha256:digest(collinearCoverageRows(ordered))});
    }
    assert.equal(count,aggregate[role].strokes);
    assert.equal(Number(total.toFixed(6)),aggregate[role].xy_mm);
    assert.equal(digest(all),aggregate[role].ordered_xyz_001mm_sha256);
  }
  return roles;
}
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
  const layerCases=bridgeFlowCases.map(([label,detect,extra])=>{
    const path=join(dir,generator,label,'plate_1.gcode'),size=statSync(path).size;
    assert.ok(size>=1024&&size<=20_000_000,'G-code size outside fixture budget');
    const roles=layerWitness(readFileSync(path,'utf8'));
    assert.ok(roles['outer wall'].length>0);
    return {label,detect,extra,roles};
  });
  console.log('NATIVE_'+generator.toUpperCase()+'_LAYER_ROLE_WITNESS '+JSON.stringify({
    upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    cases:layerCases,native_only:true,historical_wasm_layer_data_available:false,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false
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
else throw Error('Expected --self-test, --prepare DIR GENERATOR or --measure DIR GENERATOR');
