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
}
const [,,mode,dir,generator,...unexpected]=process.argv;
if(mode==='--self-test'&&!dir&&!generator&&!unexpected.length)selfTest();
else if(mode==='--prepare'&&dir&&generator&&!unexpected.length)prepare(dir,generator);
else if(mode==='--measure'&&dir&&generator&&!unexpected.length)measure(dir,generator);
else throw Error('Expected --self-test, --prepare DIR GENERATOR or --measure DIR GENERATOR');
