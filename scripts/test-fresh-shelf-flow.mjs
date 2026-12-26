// Diagnostic only: synthetic shelf, explicit native filament flow vector.
// Same-run freshly built engine, locally selected bytes, no printer output or publication.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {makeOverhangShelfStl} from './overhang-shelf-fixture.mjs';
import {layerWitness} from './overhang-shelf-role-witness.mjs';
import {serializedSnapshot} from './audit-shelf-cap-config.mjs';

const roles=['outer wall','inner wall','overhang wall'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fixtureSha='fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402';
const upstream='40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19';

function index(rows){
  assert.ok(Array.isArray(rows));
  const result=new Map();
  for(const row of rows){
    assert.ok(Number.isFinite(row.z_mm)&&!result.has(row.z_mm),'Invalid or duplicate Z');
    assert.ok(Number.isInteger(row.strokes)&&row.strokes>0);
    assert.ok(Number.isFinite(row.positive_e_axis_sum)&&row.positive_e_axis_sum>0);
    assert.match(row.ordered_xyz_001mm_sha256,/^[a-f0-9]{64}$/);
    assert.ok(row.ordered_feedrate_1e6_sha256===null||
      /^[a-f0-9]{64}$/.test(row.ordered_feedrate_1e6_sha256));
    result.set(row.z_mm,row);
  }
  return result;
}
function compare(a,b,expected){
  const x=index(a),y=index(b);
  const summary={baseline_layers:x.size,candidate_layers:y.size,missing_or_added:0,
    geometry_or_order_changed:0,feedrate_unknown:0,feedrate_changed:0,
    comparable:0,within_0005:0,ratio_min:null,ratio_median:null,ratio_max:null};
  const ratios=[];
  for(const z of new Set([...x.keys(),...y.keys()])){
    const l=x.get(z),r=y.get(z);
    if(!l||!r){summary.missing_or_added++;continue;}
    if(l.strokes!==r.strokes||l.ordered_xyz_001mm_sha256!==r.ordered_xyz_001mm_sha256){
      summary.geometry_or_order_changed++;continue;
    }
    if(l.ordered_feedrate_1e6_sha256===null||r.ordered_feedrate_1e6_sha256===null){
      summary.feedrate_unknown++;continue;
    }
    if(l.ordered_feedrate_1e6_sha256!==r.ordered_feedrate_1e6_sha256){
      summary.feedrate_changed++;continue;
    }
    const ratio=r.positive_e_axis_sum/l.positive_e_axis_sum;
    assert.ok(Number.isFinite(ratio));
    ratios.push(ratio);
    if(Math.abs(ratio-expected)<=0.0005)summary.within_0005++;
  }
  ratios.sort((a,b)=>a-b);
  summary.comparable=ratios.length;
  if(ratios.length){
    const m=Math.floor(ratios.length/2);
    summary.ratio_min=ratios[0];
    summary.ratio_median=ratios.length%2?ratios[m]:(ratios[m-1]+ratios[m])/2;
    summary.ratio_max=ratios.at(-1);
  }
  return summary;
}
function compareRoles(a,b,expected){
  return Object.fromEntries(roles.map(role=>[role,compare(a[role],b[role],expected)]));
}
// Separate diagnostic: retain matched-geometry layers even when the F hash
// changes. The strict extrusion comparison above remains unchanged.
// GCode.cpp at the pinned upstream revision uses effective mm3/mm (including
// filament_flow_ratio) in the volumetric speed cap. A constant aggregate E/T
// is only consistent with a cap, not proof of a cap or a per-stroke match.
function flowTimingContrast(a,b,expected){
  assert.ok(Number.isFinite(expected)&&expected>0&&Math.abs(expected-1)>0.001);
  const x=index(a),y=index(b),rows=[];
  const near=(v,target)=>Math.abs(v-target)<=0.0005;
  for(const z of [...new Set([...x.keys(),...y.keys()])].sort((a,b)=>a-b)){
    const l=x.get(z),r=y.get(z);
    if(!l||!r){rows.push({z_mm:z,status:'missing-or-added'});continue;}
    if(l.strokes!==r.strokes||l.ordered_xyz_001mm_sha256!==r.ordered_xyz_001mm_sha256){
      rows.push({z_mm:z,status:'geometry-or-order-changed'});continue;
    }
    if(l.ordered_feedrate_1e6_sha256===null||r.ordered_feedrate_1e6_sha256===null){
      rows.push({z_mm:z,status:'feedrate-unknown'});continue;
    }
    for(const row of [l,r]){
      assert.equal(row.known_feedrate_strokes,row.strokes);
      assert.ok(Number.isFinite(row.nominal_xy_seconds)&&row.nominal_xy_seconds>0,'Invalid nominal XY time');
    }
    const e=r.positive_e_axis_sum/l.positive_e_axis_sum;
    const t=r.nominal_xy_seconds/l.nominal_xy_seconds;
    const rate=e/t;
    assert.ok([e,t,rate].every(v=>Number.isFinite(v)&&v>0));
    const changed=l.ordered_feedrate_1e6_sha256!==r.ordered_feedrate_1e6_sha256;
    const status=!near(e,expected)?'extrusion-response-differs':
      changed&&near(t,expected)&&near(rate,1)?'aggregate-constant-e-rate-consistent':
      !changed&&near(t,1)?'fixed-feedrate-consistent':'other-timing-response';
    rows.push({z_mm:z,status,feedrate_sequence_changed:changed,
      positive_e_ratio:e,nominal_xy_time_ratio:t,aggregate_e_per_nominal_second_ratio:rate});
  }
  return {rows,causal_cap_verified:false,physical_flow_verified:false};
}
// Synthetic diagnostic only: 2 mm³/s is the pinned PrintConfig default;
// 20 mm³/s is a deliberately higher experimental control, not a printer preset.
// Explicitly disable the adaptive setting in ALL four arms. Never vary the
// cap and flow together when estimating a main effect.
const capCases=Object.freeze([
  ['low-100','2','1'],['low-098','2','0.98'],
  ['high-100','20','1'],['high-098','20','0.98']
].map(Object.freeze));
function capSettings(fixed,cap,ratio){
  assert.ok(capCases.some(([,c,r])=>c===cap&&r===ratio),'Unknown synthetic cap arm');
  for(const key of ['filament_max_volumetric_speed','filament_flow_ratio','filament_adaptive_volumetric_speed'])
    assert.ok(!Object.hasOwn(fixed,key),'Unexpected fixed input '+key);
  return {...fixed,filament_max_volumetric_speed:[cap],filament_flow_ratio:[ratio],
    filament_adaptive_volumetric_speed:['0']};
}
// At fixed flow, keep geometry-matched layers even when a different cap
// changes the F sequence. Strict compareRoles is retained as a separate gate.
// Ratios describe the selected XY commands, never actual elapsed/print time.
function capTimingContrast(a,b){
  const x=index(a),y=index(b),rows=[];
  const near=(v,target)=>Math.abs(v-target)<=0.0005;
  for(const z of [...new Set([...x.keys(),...y.keys()])].sort((a,b)=>a-b)){
    const l=x.get(z),r=y.get(z);
    if(!l||!r){rows.push({z_mm:z,status:'missing-or-added'});continue;}
    if(l.strokes!==r.strokes||l.ordered_xyz_001mm_sha256!==r.ordered_xyz_001mm_sha256){
      rows.push({z_mm:z,status:'geometry-or-order-changed'});continue;
    }
    if(l.ordered_feedrate_1e6_sha256===null||r.ordered_feedrate_1e6_sha256===null){
      rows.push({z_mm:z,status:'feedrate-unknown'});continue;
    }
    for(const row of [l,r]){
      assert.equal(row.known_feedrate_strokes,row.strokes);
      assert.ok(Number.isFinite(row.nominal_xy_seconds)&&row.nominal_xy_seconds>0,'Invalid nominal XY time');
    }
    const e=r.positive_e_axis_sum/l.positive_e_axis_sum;
    const t=r.nominal_xy_seconds/l.nominal_xy_seconds;
    const rate=e/t;
    assert.ok([e,t,rate].every(v=>Number.isFinite(v)&&v>0));
    const changed=l.ordered_feedrate_1e6_sha256!==r.ordered_feedrate_1e6_sha256;
    const status=!near(e,1)?'extrusion-response-differs':
      !changed&&!near(t,1)?'inconsistent-timing-witness':
      !changed?'fixed-feedrate-consistent':
      near(t,1)?'changed-feedrate-similar-aggregate-time':
      t<1?'higher-cap-shorter-nominal-time':'higher-cap-longer-nominal-time';
    rows.push({z_mm:z,status,feedrate_sequence_changed:changed,
      positive_e_ratio:e,nominal_xy_time_ratio:t,aggregate_e_per_nominal_second_ratio:rate});
  }
  return {rows,causal_cap_verified:false,physical_flow_verified:false};
}
// Distinguish sequence, direction, subdivision and coverage without relaxing
// the strict ordered comparison. Coverage is exact on the 0.001 mm lattice,
// including multiplicity; it is not continuous geometry or print equivalence.
function capGeometryContrast(a,b){
  const x=index(a),y=index(b),rows=[];
  const fields=['undirected_segment_multiset_001mm_sha256','collinear_coverage_multiset_001mm_sha256'];
  for(const row of [...x.values(),...y.values()])
    for(const field of fields)assert.match(row[field],/^[a-f0-9]{64}$/);
  for(const z of [...new Set([...x.keys(),...y.keys()])].sort((a,b)=>a-b)){
    const l=x.get(z),r=y.get(z);
    if(!l||!r){rows.push({z_mm:z,status:'missing-or-added'});continue;}
    const ordered=l.ordered_xyz_001mm_sha256===r.ordered_xyz_001mm_sha256;
    const undirected=l[fields[0]]===r[fields[0]];
    const coverage=l[fields[1]]===r[fields[1]];
    const sameCount=l.strokes===r.strokes;
    assert.ok(!ordered||undirected&&sameCount,'Contradictory ordered geometry witness');
    assert.ok(!undirected||coverage&&sameCount,'Contradictory undirected geometry witness');
    const status=ordered?'ordered-match':undirected?'order-or-direction-differs':
      coverage?'segment-partition-differs-coverage-matches':'quantized-coverage-differs';
    rows.push({z_mm:z,status,baseline_strokes:l.strokes,candidate_strokes:r.strokes});
  }
  return {rows,coordinate_quantization_mm:0.001,strict_parity_gate_unchanged:true};
}
// Native serialized metadata witness: run 51793825252 / job 160121251097.
// Both wall generators reported 12 mm3/s, 0.98, 1.75 mm, adaptive OFF
// and Direct Drive Standard. The variant label is NOT applied here:
// explicit scalar-slot vectors isolate the cap without asserting profile identity.
function nativeCapSettings(fixed,cap){
  assert.ok(['12','20'].includes(cap),'Unknown native-cap diagnostic arm');
  for(const key of ['filament_max_volumetric_speed','filament_flow_ratio','filament_adaptive_volumetric_speed','filament_diameter','filament_extruder_variant'])
    assert.ok(!Object.hasOwn(fixed,key),'Unexpected fixed input '+key);
  return {...fixed,filament_max_volumetric_speed:[cap],filament_flow_ratio:['0.98'],
    filament_adaptive_volumetric_speed:['0'],filament_diameter:['1.75']};
}
// Explicit localhost-only 2x2 diagnostic, same scalar process / one-slot
// filament wire format as the earlier native-cap and native speed/fan probes.
// Keep the numeric speeds fixed in all arms. A requested setting is not
// an active engine setting until independently witnessed.
const speedFanCases=Object.freeze([
  ['s1-f1','1','1'],['s0-f1','0','1'],['s1-f0','1','0'],['s0-f0','0','0']
].map(Object.freeze));
const speedFanEdges=[['s1-f1','s0-f1'],['s1-f0','s0-f0'],['s1-f1','s1-f0'],['s0-f1','s0-f0']];
function speedFanSettings(fixed,speed,fan){
  assert.ok(speedFanCases.some(([,s,f])=>s===speed&&f===fan),'Unknown speed/fan arm');
  assert.equal(fixed.detect_overhang_wall,'1');
  assert.equal(fixed.extra_perimeters_on_overhangs,'1');
  const controls={enable_overhang_speed:speed,enable_overhang_bridge_fan:[fan],
    overhang_1_4_speed:'0',overhang_2_4_speed:'50%',overhang_3_4_speed:'30%',overhang_4_4_speed:'10%',
    slowdown_for_curled_perimeters:'0',slow_down_for_layer_cooling:['1']};
  for(const k of Object.keys(controls))assert.ok(!Object.hasOwn(fixed,k),'Unexpected fixed input '+k);
  return {...nativeCapSettings(fixed,'12'),...controls};
}
function speedFanSnapshot(code,speed,fan){
  // Some adapters omit CONFIG_BLOCK entirely. Preserve that uncertainty,
  // but a present malformed/duplicate block is not accepted.
  if(!code.includes('; CONFIG_BLOCK_START')&&!code.includes('; CONFIG_BLOCK_END'))
    return {status:'missing-config-block',controls:null,serialized_overhang_fan_threshold:null};
  const p=serializedSnapshot(code);
  const expected={enable_overhang_speed:[speed==='1'],enable_overhang_bridge_fan:[fan==='1'],
    overhang_1_4_speed:[{value:0,unit:'mm/s'}],overhang_2_4_speed:[{value:50,unit:'percent'}],
    overhang_3_4_speed:[{value:30,unit:'percent'}],overhang_4_4_speed:[{value:10,unit:'percent'}],
    slowdown_for_curled_perimeters:[false],slow_down_for_layer_cooling:[true],
    detect_overhang_wall:true,extra_perimeters_on_overhangs:true};
  const controls=Object.fromEntries(Object.keys(expected).map(k=>[k,
    p[k]===null?'missing':JSON.stringify(p[k])===JSON.stringify(expected[k])?'matches-request':'differs-from-request']));
  // Record the unrequested threshold separately: do not change the ten-control
  // acceptance gate or infer the effective filament slot from this snapshot.
  return {status:Object.values(controls).every(v=>v==='matches-request')?'serialized-controls-match':'serialized-controls-not-verified',controls,
    serialized_overhang_fan_threshold:p.overhang_fan_threshold};
}
function summarizeSpeedFan(results){
  return summarizeShelfEdges(results,speedFanCases.map(([label])=>label),speedFanEdges);
}
function summarizeShelfEdges(results,labels,edges){
  assert.deepEqual(Object.keys(results).sort(),[...labels].sort());
  const comparisons={};
  for(const [a,b] of edges){
    comparisons[a+'__'+b]=Object.fromEntries(roles.map(role=>{
      const x=index(results[a][role]),y=index(results[b][role]);
      assert.ok(x.size&&y.size,'Missing role '+role);
      const rows=capGeometryContrast(results[a][role],results[b][role]).rows;
      const counts={};
      for(const row of rows)counts[row.status]=(counts[row.status]??0)+1;
      const focus=rows.find(r=>Math.abs(r.z_mm-8.2)<1e-6)??null;
      const l=focus?x.get(focus.z_mm):null,r=focus?y.get(focus.z_mm):null;
      const f='ordered_feedrate_1e6_sha256';
      const comparable=focus?.status==='ordered-match'&&l?.[f]!=null&&r?.[f]!=null;
      const knownTime=l&&r&&[l,r].every(v=>Number.isFinite(v.nominal_xy_seconds)&&v.nominal_xy_seconds>=0);
      return [role,{counts,strict:compare(results[a][role],results[b][role],1),
        focus_z_8_2:focus?{geometry:focus.status,feed_equal:comparable?l[f]===r[f]:null,
          delta_nominal_xy_seconds:knownTime?Number((r.nominal_xy_seconds-l.nominal_xy_seconds).toFixed(9)):null}:null}];
    }));
  }
  return {comparisons,active_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false};
}
// Native threshold reference: run 51885232521 / job 160413804379.
// Keep the speed/fan controls fixed and vary only the one-slot enum vector.
// Native reference is 50%; upstream PrintConfig.cpp defaults to Overhang_threshold_bridge (95%).
// The omitted arm observes the serialized WASM value, rather than assuming native preset inheritance.
const thresholdTokens=Object.freeze(['0%','10%','25%','50%','75%','95%']);
const thresholdArms=Object.freeze(['omitted',...thresholdTokens]);
function thresholdSettings(fixed,label){
  assert.ok(thresholdArms.includes(label),'Unknown threshold arm');
  assert.ok(!Object.hasOwn(fixed,'overhang_fan_threshold'),'Unexpected fixed threshold');
  const base=speedFanSettings(fixed,'0','1');
  return label==='omitted'?base:{...base,overhang_fan_threshold:[label]};
}
function verifyThresholdVector(vector,label){
  assert.ok(Array.isArray(vector)&&vector.length===1&&thresholdTokens.includes(vector[0]),
    'Missing or invalid serialized one-slot threshold');
  if(label!=='omitted')assert.deepEqual(vector,[label]);
}
function thresholdSnapshot(code,label){
  assert.ok(thresholdArms.includes(label));
  const witness=speedFanSnapshot(code,'0','1');
  assert.equal(witness.status,'serialized-controls-match','Speed/fan controls not verified');
  const snapshot=serializedSnapshot(code);
  verifyThresholdVector(snapshot.overhang_fan_threshold,label);
  for(const [key,value] of Object.entries({filament_max_volumetric_speed:[12],
    filament_flow_ratio:[0.98],filament_adaptive_volumetric_speed:[0],filament_diameter:[1.75]}))
    assert.deepEqual(snapshot[key],value,'Unexpected serialized '+key);
  const {overhang_fan_threshold:ignored,...controls}=snapshot;
  return {threshold:snapshot.overhang_fan_threshold,controls};
}
function summarizeThreshold(results,snapshots){
  assert.deepEqual(Object.keys(snapshots).sort(),[...thresholdArms].sort());
  for(const label of thresholdArms){
    verifyThresholdVector(snapshots[label].threshold,label);
    assert.deepEqual(snapshots[label].controls,snapshots['50%'].controls,'Other tracked serialized controls changed');
  }
  const omitted=snapshots.omitted.threshold[0];
  const edges=[['omitted','50%'],...thresholdTokens.map(t=>['50%',t])];
  if(omitted!=='50%')edges.push(['omitted',omitted]);
  const summary=summarizeShelfEdges(results,thresholdArms,edges);
  return {...summary,reference_threshold:'50%',serialized_thresholds:thresholdTokens,
    omitted_serialized_threshold:omitted,omitted_matches_native_reference:omitted==='50%',
    upstream_config_default_threshold:'95%',
    tracked_serialized_controls_equal:true,serialized_witnesses:snapshots};
}
function thresholdSelfTest(){
  const fixed={detect_overhang_wall:'1',extra_perimeters_on_overhangs:'1'};
  const base=thresholdSettings(fixed,'omitted');
  for(const t of thresholdTokens)assert.deepEqual(thresholdSettings(fixed,t),{...base,overhang_fan_threshold:[t]});
  assert.ok(!Object.hasOwn(base,'overhang_fan_threshold'));
  assert.throws(()=>thresholdSettings(fixed,'15%'));
  assert.throws(()=>thresholdSettings({...fixed,overhang_fan_threshold:['50%']},'0%'));
  const block=t=>['; CONFIG_BLOCK_START','; enable_overhang_speed = 0','; enable_overhang_bridge_fan = 1',
    '; overhang_1_4_speed = 0','; overhang_2_4_speed = 50%','; overhang_3_4_speed = 30%',
    '; overhang_4_4_speed = 10%','; slowdown_for_curled_perimeters = 0','; slow_down_for_layer_cooling = 1',
    '; detect_overhang_wall = 1','; extra_perimeters_on_overhangs = 1',
    '; filament_max_volumetric_speed = 12','; filament_flow_ratio = 0.98','; filament_adaptive_volumetric_speed = 0',
    '; filament_diameter = 1.75','; overhang_fan_threshold = '+t,'; CONFIG_BLOCK_END'].join('\n');
  const snapshots=Object.fromEntries(thresholdArms.map(t=>[t,thresholdSnapshot(block(t==='omitted'?'50%':t),t)]));
  assert.deepEqual(thresholdSnapshot(block('95%'),'omitted').threshold,['95%']);
  assert.throws(()=>thresholdSnapshot(block('25%'),'50%'));
  assert.throws(()=>thresholdSnapshot(block('95%,95%'),'omitted'));
  assert.throws(()=>thresholdSnapshot(block('15%'),'omitted'));
  assert.throws(()=>thresholdSnapshot(block('50%').replace('; overhang_fan_threshold = 50%\n',''),'omitted'));
  assert.throws(()=>thresholdSnapshot(block('50%,50%'),'50%'));
  assert.throws(()=>thresholdSnapshot(block('50%').replace('1.75','2.85'),'50%'));
  assert.throws(()=>thresholdSnapshot(block('50%').replace('bridge_fan = 1','bridge_fan = 0'),'50%'));
  assert.throws(()=>thresholdSnapshot('G90','50%'));
  const witness=moves=>layerWitness('G90\nM83\nG1 X0 Y0 Z8.2 F1200\n;TYPE:Overhang wall\n'+moves+'\n')['overhang wall'];
  const a=witness('G1 X10 E1'),b=witness('G1 X5 E0.5\nG1 X10 E0.5');
  const results=Object.fromEntries(thresholdArms.map(t=>[t,Object.fromEntries(roles.map(role=>[role,t==='0%'?b:a]))]));
  const report=summarizeThreshold(results,snapshots);
  assert.equal(report.comparisons['50%__0%']['inner wall'].focus_z_8_2.geometry,'segment-partition-differs-coverage-matches');
  assert.equal(report.comparisons['50%__0%']['inner wall'].focus_z_8_2.delta_nominal_xy_seconds,0);
  assert.equal(report.comparisons['omitted__50%']['inner wall'].focus_z_8_2.feed_equal,true);
  assert.equal(report.native_desktop_parity,false);
  assert.equal(report.omitted_serialized_threshold,'50%');
  assert.equal(report.omitted_matches_native_reference,true);
  const actualDefault={...snapshots,omitted:thresholdSnapshot(block('95%'),'omitted')};
  const differentDefault=summarizeThreshold(results,actualDefault);
  assert.equal(differentDefault.omitted_serialized_threshold,'95%');
  assert.equal(differentDefault.omitted_matches_native_reference,false);
  assert.ok(differentDefault.comparisons['omitted__95%']);
  assert.ok(differentDefault.comparisons['omitted__50%']);
  const bad=structuredClone(snapshots);bad['95%'].controls.filament_diameter=[2.85];
  assert.throws(()=>summarizeThreshold(results,bad));
  assert.throws(()=>summarizeThreshold({...results,extra:results.omitted},snapshots));
  console.log('PASS: isolated WASM six-threshold arms, omitted-default witness and fail-closed comparison');
}
function speedFanSelfTest(){
  const fixed={detect_overhang_wall:'1',extra_perimeters_on_overhangs:'1'};
  const arms=speedFanCases.map(([label,s,f])=>[label,speedFanSettings(fixed,s,f)]);
  assert.equal(new Set(arms.map(([,v])=>JSON.stringify(v))).size,4);
  for(const [,v] of arms){
    assert.deepEqual(v.filament_max_volumetric_speed,['12']);
    assert.deepEqual(v.filament_flow_ratio,['0.98']);
    assert.equal(v.overhang_2_4_speed,'50%');
    assert.deepEqual(v.slow_down_for_layer_cooling,['1']);
  }
  assert.throws(()=>speedFanSettings(fixed,'2','1'));
  assert.throws(()=>speedFanSettings({...fixed,enable_overhang_speed:'1'},'0','1'));
  assert.throws(()=>speedFanSettings({...fixed,detect_overhang_wall:'0'},'0','1'));
  assert.equal(speedFanSnapshot('G90','1','1').status,'missing-config-block');
  assert.equal(speedFanSnapshot('G90','1','1').serialized_overhang_fan_threshold,null);
  const block='; CONFIG_BLOCK_START\n; enable_overhang_speed = 0\n; enable_overhang_bridge_fan = 1\n; CONFIG_BLOCK_END';
  const snapshot=speedFanSnapshot(block,'1','1');
  assert.equal(snapshot.status,'serialized-controls-not-verified');
  assert.equal(snapshot.controls.enable_overhang_speed,'differs-from-request');
  assert.equal(snapshot.controls.enable_overhang_bridge_fan,'matches-request');
  assert.equal(snapshot.controls.overhang_1_4_speed,'missing');
  assert.equal(snapshot.serialized_overhang_fan_threshold,null);
  const withThreshold=token=>block.replace('; CONFIG_BLOCK_END','; overhang_fan_threshold = '+token+'\n; CONFIG_BLOCK_END');
  assert.deepEqual(speedFanSnapshot(withThreshold('50%'),'1','1').serialized_overhang_fan_threshold,['50%']);
  assert.deepEqual(speedFanSnapshot(withThreshold('25%,95%'),'1','1').serialized_overhang_fan_threshold,['25%','95%']);
  assert.equal(speedFanSnapshot(withThreshold('50%'),'1','1').status,snapshot.status);
  assert.throws(()=>speedFanSnapshot(withThreshold('15%'),'1','1'));
  assert.throws(()=>speedFanSnapshot(block+'\n'+block,'1','1'));
  const make=moves=>layerWitness('G90\nM83\nG1 X0 Y0 Z8.2 F1200\n;TYPE:Overhang wall\n'+moves+'\n')['overhang wall'];
  const a=make('G1 X10 E1'),b=make('G1 X5 E0.5\nG1 X10 E0.5');
  const result=Object.fromEntries(speedFanCases.map(([label,s])=>[label,Object.fromEntries(roles.map(role=>[role,s==='1'?a:b]))]));
  const report=summarizeSpeedFan(result);
  assert.equal(report.comparisons['s1-f1__s0-f1']['outer wall'].focus_z_8_2.geometry,'segment-partition-differs-coverage-matches');
  assert.equal(report.comparisons['s1-f1__s0-f1']['outer wall'].focus_z_8_2.delta_nominal_xy_seconds,0);
  assert.equal(report.comparisons['s1-f1__s1-f0']['outer wall'].focus_z_8_2.feed_equal,true);
  assert.equal(report.native_desktop_parity,false);
  assert.throws(()=>summarizeSpeedFan({...result,'s0-f0':{}}));
  console.log('PASS: isolated WASM speed/fan factorial settings, serialized witness and independent geometry/timing controls');
}
function summarizeNativeCap(native,results){
  assert.deepEqual(Object.keys(results).sort(),['12','20']);
  for(const role of roles)for(const source of [native,results['12'],results['20']])
    assert.ok(Array.isArray(source[role])&&source[role].length>0,'Missing shelf role '+role);
  return {
    native_serialized_config_run:51793825252,native_serialized_config_job:160121251097,
    native_serialized_variant:'Direct Drive Standard',variant_label_applied:false,
    native_role_reference_run:51679844856,native_role_reference_job:159752410139,
    requested_cap_mm3_s:[12,20],requested_flow_ratio:0.98,requested_filament_diameter_mm:1.75,
    requested_adaptive_volumetric_speed:false,
    native_to_wasm_by_cap:Object.fromEntries(['12','20'].map(cap=>[cap,{
      strict:compareRoles(native,results[cap],1),
      geometry:Object.fromEntries(roles.map(role=>[role,capGeometryContrast(native[role],results[cap][role])]))
    }])),
    wasm_cap_timing:Object.fromEntries(roles.map(role=>[role,capTimingContrast(results['12'][role],results['20'][role])])),
    wasm_cap_geometry:Object.fromEntries(roles.map(role=>[role,capGeometryContrast(results['12'][role],results['20'][role])])),
    active_filament_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false
  };
}
function summarizeCapMatrix(results){
  assert.deepEqual(Object.keys(results).sort(),capCases.map(([label])=>label).sort());
  for(const [label] of capCases){
    assert.deepEqual(Object.keys(results[label]).sort(),roles.slice().sort());
    for(const role of roles)assert.ok(index(results[label][role]).size>0,'Missing role '+role);
  }
  return {flow_response_by_cap:Object.fromEntries(['low','high'].map(cap=>[cap,
    Object.fromEntries(roles.map(role=>[role,flowTimingContrast(
      results[cap+'-100'][role],results[cap+'-098'][role],0.98)]))])),
    cap_response_at_fixed_flow:Object.fromEntries(['100','098'].map(flow=>[flow,
      compareRoles(results['low-'+flow],results['high-'+flow],1)])),
    cap_timing_at_fixed_flow:Object.fromEntries(['100','098'].map(flow=>[flow,
      Object.fromEntries(roles.map(role=>[role,capTimingContrast(
        results['low-'+flow][role],results['high-'+flow][role])]))])),
    cap_geometry_at_fixed_flow:Object.fromEntries(['100','098'].map(flow=>[flow,
      Object.fromEntries(roles.map(role=>[role,capGeometryContrast(
        results['low-'+flow][role],results['high-'+flow][role])]))])),
    // The first contrast can localize a timing response. The second verifies
    // whether changing the cap alters F at fixed flow. Neither alone proves
    // the cap is binding; cooling and other speed constraints remain possible.
    causal_cap_verified:false,effective_config_identity_verified:false,
    native_desktop_parity:false,printer_ready:false};
}
// Offline interaction analysis of the four already measured pairwise edges.
// Require common geometry-matched Z and ratio closure; no new slicing.
function matrixInteraction(m){
  const unavailable=new Set(['missing-or-added','geometry-or-order-changed','feedrate-unknown']);
  const allowed=new Set(['extrusion-response-differs','aggregate-constant-e-rate-consistent',
    'fixed-feedrate-consistent','other-timing-response','inconsistent-timing-witness',
    'changed-feedrate-similar-aggregate-time','higher-cap-shorter-nominal-time',
    'higher-cap-longer-nominal-time',...unavailable]);
  const read=contrast=>{
    assert.equal(contrast.causal_cap_verified,false);
    assert.equal(contrast.physical_flow_verified,false);
    assert.ok(Array.isArray(contrast.rows)&&contrast.rows.length<=10000);
    const rows=new Map();
    for(const row of contrast.rows){
      assert.ok(Number.isFinite(row.z_mm)&&!rows.has(row.z_mm),'Invalid/duplicate matrix Z');
      assert.ok(allowed.has(row.status),'Unknown matrix status');
      if(!unavailable.has(row.status)){
        assert.equal(typeof row.feedrate_sequence_changed,'boolean');
        const {positive_e_ratio:e,nominal_xy_time_ratio:t,aggregate_e_per_nominal_second_ratio:q}=row;
        assert.ok([e,t,q].every(v=>Number.isFinite(v)&&v>0),'Invalid matrix ratios');
        assert.ok(Math.abs(Math.log(e)-Math.log(t)-Math.log(q))<=1e-8,'Inconsistent E/T');
      }
      rows.set(row.z_mm,row);
    }
    return rows;
  };
  return Object.fromEntries(roles.map(role=>{
    const edges=[m.flow_response_by_cap.low[role],m.flow_response_by_cap.high[role],
      m.cap_timing_at_fixed_flow['100'][role],m.cap_timing_at_fixed_flow['098'][role]].map(read);
    const counts={comparable:0,incomplete:0,inconsistent:0};
    const rows=[];
    for(const z of [...new Set(edges.flatMap(e=>[...e.keys()]))].sort((a,b)=>a-b)){
      const [low,high,cap100,cap098]=edges.map(e=>e.get(z));
      if([low,high,cap100,cap098].some(row=>!row||unavailable.has(row.status))){
        counts.incomplete++;continue;
      }
      if([low,high,cap100,cap098].some(row=>row.status==='inconsistent-timing-witness')){
        counts.inconsistent++;continue;
      }
      const interaction=key=>{
        const a=Math.log(high[key])-Math.log(low[key]);
        const b=Math.log(cap098[key])-Math.log(cap100[key]);
        if(Math.abs(a-b)>1e-8)return null;
        const ratio=Math.exp(a);
        return Number.isFinite(ratio)&&ratio>0?ratio:null;
      };
      const e=interaction('positive_e_ratio'),t=interaction('nominal_xy_time_ratio');
      if(e===null||t===null){counts.inconsistent++;continue;}
      counts.comparable++;
      rows.push({z_mm:z,extrusion_interaction_ratio:e,nominal_time_interaction_ratio:t,
        low_flow_status:low.status,high_flow_status:high.status,
        cap100_status:cap100.status,cap098_status:cap098.status});
    }
    return [role,{...counts,rows}];
  }));
}
function offlineMatrixReport(records){
  assert.ok(Array.isArray(records)&&records.length===2,'Expected two generator records');
  assert.deepEqual(records.map(r=>r.generator).sort(),['arachne','classic']);
  for(const r of records){
    assert.equal(r.source_stl_sha256,fixtureSha);assert.equal(r.upstream_commit,upstream);
    assert.match(r.wasm_sha256,/^[a-f0-9]{64}$/);assert.match(r.js_sha256,/^[a-f0-9]{64}$/);
    assert.deepEqual(r.cap_mm3_s,[2,20]);assert.deepEqual(r.flow_ratio,[1,0.98]);
    assert.equal(r.adaptive_volumetric_speed,false);
    for(const key of ['causal_cap_verified','effective_config_identity_verified','native_desktop_parity','printer_ready'])
      assert.equal(r[key],false);
    assert.equal(r.wasm_sha256,records[0].wasm_sha256);assert.equal(r.js_sha256,records[0].js_sha256);
  }
  return {source_stl_sha256:fixtureSha,upstream_commit:upstream,
    wasm_sha256:records[0].wasm_sha256,js_sha256:records[0].js_sha256,
    by_generator:Object.fromEntries(records.map(r=>[r.generator,matrixInteraction(r)])),
    provenance_authenticated:false,causal_cap_verified:false,physical_flow_verified:false,
    native_desktop_parity:false,printer_ready:false};
}
function selfTest(){
  speedFanSelfTest();
  thresholdSelfTest();
  const row={z_mm:1,strokes:2,positive_e_axis_sum:2,ordered_xyz_001mm_sha256:'a'.repeat(64),
    ordered_feedrate_1e6_sha256:'b'.repeat(64),
    undirected_segment_multiset_001mm_sha256:'c'.repeat(64),
    collinear_coverage_multiset_001mm_sha256:'d'.repeat(64)};
  const scaled={...row,positive_e_axis_sum:1.96};
  assert.equal(compare([row],[scaled],0.98).within_0005,1);
  assert.equal(compare([row],[row],0.98).within_0005,0);
  assert.equal(compare([row],[{...scaled,ordered_xyz_001mm_sha256:'c'.repeat(64)}],0.98).geometry_or_order_changed,1);
  assert.equal(compare([row],[{...scaled,ordered_feedrate_1e6_sha256:null}],0.98).feedrate_unknown,1);
  assert.equal(compare([row],[{...scaled,ordered_feedrate_1e6_sha256:'c'.repeat(64)}],0.98).feedrate_changed,1);
  assert.equal(compare([row],[{...scaled,z_mm:2}],0.98).missing_or_added,2);
  assert.equal(compare([row],[],0.98).ratio_median,null);
  assert.throws(()=>compare([row,row],[scaled],0.98));
  assert.throws(()=>compare([row],[{...scaled,positive_e_axis_sum:0}],0.98));
  assert.throws(()=>compare([row],[{...scaled,ordered_feedrate_1e6_sha256:undefined}],0.98));
  // The 0.98 flow case predicts 0.98 nominal time only if the effective
  // path is fully limited by a constant volumetric cap; test alternatives.
  const timed={...row,known_feedrate_strokes:2,nominal_xy_seconds:10};
  const capped={...timed,positive_e_axis_sum:1.96,nominal_xy_seconds:9.8,ordered_feedrate_1e6_sha256:'c'.repeat(64)};
  const timing=b=>flowTimingContrast([timed],[b],0.98).rows[0];
  assert.equal(timing(capped).status,'aggregate-constant-e-rate-consistent');
  assert.ok(Math.abs(timing(capped).aggregate_e_per_nominal_second_ratio-1)<1e-12);
  assert.equal(timing({...timed,positive_e_axis_sum:1.96}).status,'fixed-feedrate-consistent');
  assert.equal(timing({...capped,nominal_xy_seconds:9.9}).status,'other-timing-response');
  assert.equal(timing({...capped,nominal_xy_seconds:10}).status,'other-timing-response');
  assert.equal(timing({...capped,positive_e_axis_sum:2}).status,'extrusion-response-differs');
  assert.equal(timing({...capped,ordered_feedrate_1e6_sha256:null}).status,'feedrate-unknown');
  assert.equal(timing({...capped,ordered_xyz_001mm_sha256:'d'.repeat(64)}).status,'geometry-or-order-changed');
  assert.equal(flowTimingContrast([timed],[],0.98).rows[0].status,'missing-or-added');
  assert.throws(()=>timing({...capped,nominal_xy_seconds:0}));
  assert.throws(()=>timing({...capped,known_feedrate_strokes:1}));
  assert.throws(()=>flowTimingContrast([timed,timed],[capped],0.98));
  assert.equal(flowTimingContrast([timed],[capped],0.98).causal_cap_verified,false);
  const geometry=b=>capGeometryContrast([row],[b]).rows[0].status;
  assert.equal(geometry(row),'ordered-match');
  assert.equal(geometry({...row,ordered_xyz_001mm_sha256:'e'.repeat(64)}),'order-or-direction-differs');
  assert.equal(geometry({...row,strokes:3,ordered_xyz_001mm_sha256:'e'.repeat(64),
    undirected_segment_multiset_001mm_sha256:'f'.repeat(64)}),'segment-partition-differs-coverage-matches');
  assert.equal(geometry({...row,ordered_xyz_001mm_sha256:'e'.repeat(64),
    undirected_segment_multiset_001mm_sha256:'f'.repeat(64),
    collinear_coverage_multiset_001mm_sha256:'0'.repeat(64)}),'quantized-coverage-differs');
  assert.equal(capGeometryContrast([row],[]).rows[0].status,'missing-or-added');
  assert.throws(()=>geometry({...row,strokes:3}));
  assert.throws(()=>geometry({...row,undirected_segment_multiset_001mm_sha256:undefined}));
  assert.throws(()=>geometry({...row,collinear_coverage_multiset_001mm_sha256:'f'.repeat(64)}));
  // Exercise the actual shared parser and witness, not just invented hashes.
  const sample=moves=>layerWitness('G90\nM83\nG1 X0 Y0 Z1 F1200\n;TYPE:Overhang wall\n'+moves+'\n')['overhang wall'];
  const straight=sample('G1 X10 E1');
  const split=sample('G1 X5 E0.5\nG1 X10 E0.5');
  const reversed=sample('G0 X10\nG1 X0 E1');
  const shifted=sample('G1 X10 Y1 E1');
  assert.equal(straight.length,1);
  assert.equal(capGeometryContrast(straight,split).rows[0].status,'segment-partition-differs-coverage-matches');
  assert.equal(capGeometryContrast(straight,reversed).rows[0].status,'order-or-direction-differs');
  assert.equal(capGeometryContrast(straight,shifted).rows[0].status,'quantized-coverage-differs');
  console.log('PASS: cap geometry distinguishes order/direction, partition and quantized coverage');
  const fixed={wall_generator:'classic',bridge_speed:'40'};
  const arms=Object.fromEntries(capCases.map(([label,cap,ratio])=>[label,capSettings(fixed,cap,ratio)]));
  assert.deepEqual(Object.keys(arms).sort(),['high-098','high-100','low-098','low-100']);
  for(const [label,cap,ratio] of capCases){
    assert.deepEqual(arms[label],{...fixed,filament_max_volumetric_speed:[cap],
      filament_flow_ratio:[ratio],filament_adaptive_volumetric_speed:['0']});
  }
  assert.throws(()=>capSettings(fixed,'0','1'));
  assert.throws(()=>capSettings({...fixed,filament_flow_ratio:['1']},'2','1'));
  const forRoles=row=>Object.fromEntries(roles.map(role=>[role,[row]]));
  const high={...timed,nominal_xy_seconds:5,ordered_feedrate_1e6_sha256:'d'.repeat(64)};
  assert.deepEqual(nativeCapSettings(fixed,'12'),{...fixed,filament_max_volumetric_speed:['12'],
    filament_flow_ratio:['0.98'],filament_adaptive_volumetric_speed:['0'],filament_diameter:['1.75']});
  assert.deepEqual(nativeCapSettings(fixed,'20').filament_max_volumetric_speed,['20']);
  assert.throws(()=>nativeCapSettings(fixed,'2'));
  for(const key of ['filament_max_volumetric_speed','filament_flow_ratio','filament_adaptive_volumetric_speed','filament_diameter','filament_extruder_variant'])
    assert.throws(()=>nativeCapSettings({...fixed,[key]:['1']},'12'));
  const pair={'12':forRoles(timed),'20':forRoles(high)};
  const matched=summarizeNativeCap(forRoles(timed),pair);
  assert.equal(matched.native_to_wasm_by_cap['12'].strict['overhang wall'].within_0005,1);
  assert.equal(matched.native_to_wasm_by_cap['20'].strict['overhang wall'].feedrate_changed,1);
  assert.equal(matched.wasm_cap_timing['overhang wall'].rows[0].status,'higher-cap-shorter-nominal-time');
  assert.equal(matched.wasm_cap_geometry['overhang wall'].rows[0].status,'ordered-match');
  assert.equal(matched.effective_config_identity_verified,false);
  assert.throws(()=>summarizeNativeCap(forRoles(timed),{'12':pair['12']}));
  assert.throws(()=>summarizeNativeCap(forRoles(timed),{...pair,'20':{...pair['20'],'overhang wall':[]}}));
  console.log('PASS: native-serialized 12 vs 20 cap arm, fixed flow and diameter, strict and geometry comparisons');
  const matrix={'low-100':forRoles(timed),'low-098':forRoles(capped),
    'high-100':forRoles(high),'high-098':forRoles({...high,positive_e_axis_sum:1.96})};
  const m=summarizeCapMatrix(matrix);
  assert.equal(m.flow_response_by_cap.low['overhang wall'].rows[0].status,'aggregate-constant-e-rate-consistent');
  assert.equal(m.flow_response_by_cap.high['overhang wall'].rows[0].status,'fixed-feedrate-consistent');
  assert.equal(m.cap_response_at_fixed_flow['100']['overhang wall'].feedrate_changed,1);
  assert.equal(m.causal_cap_verified,false);
  const ct=m.cap_timing_at_fixed_flow['100']['overhang wall'].rows[0];
  assert.equal(ct.status,'higher-cap-shorter-nominal-time');
  assert.equal(ct.positive_e_ratio,1);
  assert.equal(ct.nominal_xy_time_ratio,0.5);
  assert.equal(ct.aggregate_e_per_nominal_second_ratio,2);
  assert.equal(m.cap_timing_at_fixed_flow['098']['overhang wall'].rows[0].status,'higher-cap-shorter-nominal-time');
  assert.equal(m.cap_timing_at_fixed_flow['100']['overhang wall'].causal_cap_verified,false);
  const capTiming=b=>capTimingContrast([timed],[b]).rows[0];
  assert.equal(capTiming(timed).status,'fixed-feedrate-consistent');
  assert.equal(capTiming({...high,nominal_xy_seconds:10}).status,'changed-feedrate-similar-aggregate-time');
  assert.equal(capTiming({...high,nominal_xy_seconds:11}).status,'higher-cap-longer-nominal-time');
  assert.equal(capTiming({...high,positive_e_axis_sum:1.9}).status,'extrusion-response-differs');
  assert.equal(capTiming({...timed,nominal_xy_seconds:5}).status,'inconsistent-timing-witness');
  assert.equal(capTiming({...high,ordered_feedrate_1e6_sha256:null}).status,'feedrate-unknown');
  assert.equal(capTiming({...high,ordered_xyz_001mm_sha256:'e'.repeat(64)}).status,'geometry-or-order-changed');
  assert.equal(capTimingContrast([timed],[]).rows[0].status,'missing-or-added');
  assert.throws(()=>capTiming({...high,nominal_xy_seconds:0}));
  assert.throws(()=>capTiming({...high,known_feedrate_strokes:1}));
  console.log('PASS: fixed-flow cap timing contrasts preserve changed feedrates and contradictory controls');
  assert.throws(()=>summarizeCapMatrix({...matrix,'high-098':{...matrix['high-098'],'overhang wall':[]}}));
  assert.throws(()=>summarizeCapMatrix({...matrix,extra:matrix['low-100']}));
  const interaction=matrixInteraction(m)['overhang wall'];
  assert.equal(interaction.comparable,1);
  assert.ok(Math.abs(interaction.rows[0].nominal_time_interaction_ratio-1/0.98)<1e-12);
  assert.ok(Math.abs(interaction.rows[0].extrusion_interaction_ratio-1)<1e-12);
  const missing=structuredClone(m);
  missing.cap_timing_at_fixed_flow['100']['overhang wall'].rows=[];
  assert.equal(matrixInteraction(missing)['overhang wall'].incomplete,1);
  const contradictory=structuredClone(m);
  const edge=contradictory.cap_timing_at_fixed_flow['100']['overhang wall'].rows[0];
  edge.nominal_xy_time_ratio=0.6;edge.aggregate_e_per_nominal_second_ratio=1/0.6;
  assert.equal(matrixInteraction(contradictory)['overhang wall'].inconsistent,1);
  edge.aggregate_e_per_nominal_second_ratio=1;
  assert.throws(()=>matrixInteraction(contradictory));
  const records=['classic','arachne'].map(generator=>({...m,generator,
    source_stl_sha256:fixtureSha,upstream_commit:upstream,wasm_sha256:'a'.repeat(64),
    js_sha256:'b'.repeat(64),cap_mm3_s:[2,20],flow_ratio:[1,0.98],adaptive_volumetric_speed:false}));
  assert.equal(offlineMatrixReport(records).provenance_authenticated,false);
  assert.throws(()=>offlineMatrixReport([records[0],{...records[1],wasm_sha256:'c'.repeat(64)}]));
  assert.throws(()=>offlineMatrixReport([records[0],records[0]]));
  console.log('PASS: offline four-edge common-layer interaction, closure and provenance refusal controls');
  console.log('PASS: independent synthetic 2x2 cap/flow arms, timing contrasts and refusal controls');
  console.log('PASS: separate flow timing contrast; fixed, capped, mixed, unknown and malformed controls');
  console.log('PASS: shelf flow witness positive, negative, missing, unknown and malformed controls');
}
async function run(referenceDir,mode='flow'){
  selfTest();
  const {chromium}=await import('playwright');
  const js=await readFile('orcawasm/artifacts/slicer-mt.js');
  const wasm=await readFile('orcawasm/artifacts/slicer-mt.wasm');
  const stl=makeOverhangShelfStl();
  assert.equal(sha(stl),fixtureSha);
  const browser=await chromium.launch({channel:'chrome',headless:true,
    args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
    const page=await browser.newPage();
    const url='http://127.0.0.1:8766/engine-probe.html';
    const response=await page.goto(url,{waitUntil:'domcontentloaded'});
    assert.equal(response.status(),200);
    assert.equal(new URL(page.url()).origin,new URL(url).origin);
    assert.equal(await page.evaluate(()=>crossOriginIsolated&&typeof SharedArrayBuffer==='function'),true);
    await page.locator('#engine-js').setInputFiles({name:'slicer-mt.js',mimeType:'text/javascript',buffer:js});
    await page.locator('#engine-wasm').setInputFiles({name:'slicer-mt.wasm',mimeType:'application/wasm',buffer:wasm});
    await page.locator('#probe').click();
    await page.waitForFunction(()=>{
      const t=document.querySelector('#probe-output')?.textContent??'';
      return t.includes('"family": "OrcaSlicer"')||t.startsWith('FAILED:');
    },null,{timeout:90000});
    const cap=JSON.parse(await page.locator('#probe-output').innerText());
    assert.equal(cap.api.version,'0.7.0');assert.equal(cap.engine.family,'OrcaSlicer');assert.equal(cap.engine.version,'2.5.0');
    for(const generator of ['classic','arachne']){
      const native=JSON.parse(await readFile(join(referenceDir,'native-'+generator+'.json'),'utf8'));
      assert.equal(native.source_stl_sha256,fixtureSha);
      assert.equal(native.upstream_commit,upstream);
      assert.equal(native.native_only,true);
      assert.equal(native.native_wasm_equal_inputs,false);
      assert.equal(native.native_desktop_parity,false);
      assert.equal(native.printer_ready,false);
      assert.equal(native.cases[1].label,'joint-flow-on');
      const results={},snapshots={};
      // Reproduce the raw shelf ON case; only the filament vector changes.
      const fixed={wall_generator:generator,wall_loops:'2',
        top_shell_layers:'3',bottom_shell_layers:'3',top_surface_pattern:'monotonic',bottom_surface_pattern:'monotonic',
        sparse_infill_pattern:'grid',sparse_infill_density:'20%',infill_wall_overlap:'30%',
        line_width:'0.42',inner_wall_line_width:'0.45',outer_wall_line_width:'0.42',solid_infill_line_width:'0.42',
        raft_layers:'0',spiral_mode:'0',seam_position:'back',seam_slope_type:'none',enable_arc_fitting:'disabled',
        elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:'0',
        top_bottom_infill_wall_overlap:'30%',layer_height:'0.25',outer_wall_speed:'12',inner_wall_speed:'16',
        travel_speed:'50',bridge_speed:'40',enable_support:'0',brim_type:'no_brim',skirt_loops:'0',
        detect_overhang_wall:'1',extra_perimeters_on_overhangs:'1'};
      const conditions=mode==='threshold'?thresholdArms.map(label=>[label,thresholdSettings(fixed,label)]):
        mode==='speed-fan'?speedFanCases.map(([label,s,f])=>[label,speedFanSettings(fixed,s,f)]):
        mode==='native-cap'?['12','20'].map(cap=>[cap,nativeCapSettings(fixed,cap)]):
        mode==='matrix'?capCases.map(([label,cap,ratio])=>[label,capSettings(fixed,cap,ratio)]):
        ['omitted','1','0.98'].map(ratio=>[ratio,{...fixed,...(ratio==='omitted'?{}:{filament_flow_ratio:[ratio]})}]);
      for(const [ratio,settings] of conditions){
        const code=await page.evaluate(async({bytes,settings})=>{
          if(!crossOriginIsolated||location.hostname!=='127.0.0.1')throw Error('Isolated localhost required');
          const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
          const encode=v=>new TextEncoder().encode(JSON.stringify(v));
          const source=new Uint8Array(bytes);
          const session=await globalThis.__layerDiagnosticEngine.engine.createSession();
          try{
            await session.init(encode(GENERIC_PLA_TEST_CONFIG));
            await session.applyProfile('orca.native-json',encode(settings));
            await session.setObjects(source,makeSingleStlManifest(source));
            const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
            const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
            if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw Error('Missing shelf asset');
            return new TextDecoder().decode(await session.getAsset(asset.id));
          }finally{await session.dispose();}
        },{bytes:Array.from(stl),settings});
        assert.ok(code.length>1000&&code.length<20_000_000);
        results[ratio]=layerWitness(code);
        if(mode==='threshold')snapshots[ratio]=thresholdSnapshot(code,ratio);
        if(mode==='speed-fan'){
          const [,speed,fan]=speedFanCases.find(([label])=>label===ratio);
          snapshots[ratio]=speedFanSnapshot(code,speed,fan);
        }
        for(const role of roles)assert.ok(results[ratio][role].length>0,'Missing shelf role '+role);
      }
      if(mode==='threshold'){
        console.log('FRESH_SHELF_THRESHOLD '+JSON.stringify({generator,source_stl_sha256:fixtureSha,
          upstream_commit:upstream,wasm_sha256:sha(wasm),js_sha256:sha(js),
          native_reference_run:51885232521,native_reference_job:160413804379,...summarizeThreshold(results,snapshots)}));
        continue;
      }
      if(mode==='speed-fan'){
        console.log('FRESH_SHELF_SPEED_FAN '+JSON.stringify({generator,source_stl_sha256:fixtureSha,
          upstream_commit:upstream,wasm_sha256:sha(wasm),js_sha256:sha(js),
          native_reference_run:51830642304,serialized_witnesses:snapshots,...summarizeSpeedFan(results)}));
        continue;
      }
      if(mode==='native-cap'){
        console.log('FRESH_SHELF_NATIVE_CAP '+JSON.stringify({generator,source_stl_sha256:fixtureSha,
          upstream_commit:upstream,wasm_sha256:sha(wasm),js_sha256:sha(js),
          ...summarizeNativeCap(native.cases[1].roles,results)}));
        continue;
      }
      if(mode==='matrix'){
        console.log('FRESH_SHELF_VOLUMETRIC_MATRIX '+JSON.stringify({generator,
          source_stl_sha256:fixtureSha,upstream_commit:upstream,wasm_sha256:sha(wasm),js_sha256:sha(js),
          cap_mm3_s:[2,20],flow_ratio:[1,0.98],adaptive_volumetric_speed:false,
          ...summarizeCapMatrix(results)}));
        continue;
      }
      const omittedToExplicit=compareRoles(results.omitted,results['1'],1);
      const explicitFlowResponse=compareRoles(results['1'],results['0.98'],0.98);
      const overhangFlowTiming=flowTimingContrast(results['1']['overhang wall'],results['0.98']['overhang wall'],0.98);
      console.log('FRESH_SHELF_OVERHANG_FLOW_TIMING '+JSON.stringify({generator,source_stl_sha256:fixtureSha,
        wasm_sha256:sha(wasm),js_sha256:sha(js),flow_from:1,flow_to:0.98,...overhangFlowTiming}));
      const nativeToExplicit100=compareRoles(native.cases[1].roles,results['1'],1);
      const nativeToExplicit098=compareRoles(native.cases[1].roles,results['0.98'],1);
      // Report both supporting and contradictory evidence; do not equate a
      // completed diagnostic with confirmation of the hypothesis.
      for(const role of ['outer wall','inner wall'])assert.ok(explicitFlowResponse[role].comparable>0,'No comparable ordinary-wall layers');
      console.log('FRESH_SHELF_FLOW_CONTRAST '+JSON.stringify({generator,case:'on',source_stl_sha256:fixtureSha,
        wasm_sha256:sha(wasm),js_sha256:sha(js),native_run:51679844856,native_job:159752410139,
        tolerance_absolute_ratio:0.0005,omittedToExplicit,explicitFlowResponse,nativeToExplicit100,nativeToExplicit098,
        effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false}));
    }
  }finally{await browser.close();}
}
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else if(args.length===2&&args[0]==='--offline-matrix-report'){
  const input=await readFile(args[1],'utf8');
  assert.ok(input.length<=4_000_000,'Matrix record input too large');
  console.log(JSON.stringify(offlineMatrixReport(JSON.parse(input)),null,2));
}
else if(args.length===1)await run(args[0]);
// Opt-in only on a fresh verified candidate, with the existing isolated
// diagnostic server and native reference directory. No new build is triggered
// just by adding this experiment.
else if(args.length===2&&args[0]==='--volumetric-matrix')await run(args[1],'matrix');
else if(args.length===2&&args[0]==='--native-cap')await run(args[1],'native-cap');
else if(args.length===2&&args[0]==='--speed-fan')await run(args[1],'speed-fan');
else if(args.length===2&&args[0]==='--threshold')await run(args[1],'threshold');
else throw Error('Expected --self-test, NATIVE_REFERENCE_DIR, --volumetric-matrix NATIVE_REFERENCE_DIR, --native-cap NATIVE_REFERENCE_DIR, --speed-fan NATIVE_REFERENCE_DIR --threshold NATIVE_REFERENCE_DIR or --offline-matrix-report RECORDS_JSON');
