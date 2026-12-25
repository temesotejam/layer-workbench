// Diagnostic only: synthetic shelf, explicit native filament flow vector.
// Same-run freshly built engine, locally selected bytes, no printer output or publication.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {makeOverhangShelfStl} from './overhang-shelf-fixture.mjs';
import {layerWitness} from './overhang-shelf-role-witness.mjs';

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
    // The first contrast can localize a timing response. The second verifies
    // whether changing the cap alters F at fixed flow. Neither alone proves
    // the cap is binding; cooling and other speed constraints remain possible.
    causal_cap_verified:false,effective_config_identity_verified:false,
    native_desktop_parity:false,printer_ready:false};
}
function selfTest(){
  const row={z_mm:1,strokes:2,positive_e_axis_sum:2,ordered_xyz_001mm_sha256:'a'.repeat(64),
    ordered_feedrate_1e6_sha256:'b'.repeat(64)};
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
  console.log('PASS: independent synthetic 2x2 cap/flow arms, timing contrasts and refusal controls');
  console.log('PASS: separate flow timing contrast; fixed, capped, mixed, unknown and malformed controls');
  console.log('PASS: shelf flow witness positive, negative, missing, unknown and malformed controls');
}
async function run(referenceDir,volumetricMatrix=false){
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
      const results={};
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
      const conditions=volumetricMatrix?capCases.map(([label,cap,ratio])=>[label,capSettings(fixed,cap,ratio)]):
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
        for(const role of roles)assert.ok(results[ratio][role].length>0,'Missing shelf role '+role);
      }
      if(volumetricMatrix){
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
else if(args.length===1)await run(args[0]);
// Opt-in only on a fresh verified candidate, with the existing isolated
// diagnostic server and native reference directory. No new build is triggered
// just by adding this experiment.
else if(args.length===2&&args[0]==='--volumetric-matrix')await run(args[1],true);
else throw Error('Expected --self-test, NATIVE_REFERENCE_DIR or --volumetric-matrix NATIVE_REFERENCE_DIR');
