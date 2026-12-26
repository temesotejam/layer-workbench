// Native-only shelf diagnostic: isolate overhang speed and fan enable flags.
// Source: OrcaSlicer 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19
// GCode.cpp 9693-9780. No executable output is retained or redistributed.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {layerWitness} from './overhang-shelf-role-witness.mjs';
const cases=[['s1-f1','1','1'],['s0-f1','0','1'],['s1-f0','1','0'],['s0-f0','0','0']];
import {serializedSnapshot} from './audit-shelf-cap-config.mjs';
const thresholds=['0%','10%','25%','50%','75%','95%'];
const thresholdLabel=t=>'threshold-'+t.slice(0,-1);
const roles=['outer wall','inner wall','overhang wall'];
const ordered='ordered_xyz_001mm_sha256',segments='undirected_segment_multiset_001mm_sha256',
  coverage='collinear_coverage_multiset_001mm_sha256',feed='ordered_feedrate_1e6_sha256';
const audit=fileURLToPath(new URL('./audit-shelf-cap-config.mjs',import.meta.url));
const readJson=p=>JSON.parse(readFileSync(p,'utf8'));
const writeJson=(p,v)=>writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx',mode:0o600});
function settings(processProfile,filament,speed,fan){
  assert.ok(['0','1'].includes(speed)&&['0','1'].includes(fan));
  assert.equal(processProfile.enable_overhang_speed,'1');
  assert.equal(processProfile.detect_overhang_wall,'1');
  assert.equal(processProfile.extra_perimeters_on_overhangs,'1');
  assert.equal(filament.name,'Generic PLA @System');
  return [{...processProfile,enable_overhang_speed:speed},
    {...filament,enable_overhang_bridge_fan:[''+fan]}];
}
function thresholdSettings(p,f,t){
  assert.ok(thresholds.includes(t),'Unsupported threshold');
  const [process,filament]=settings(p,f,'0','1');
  return [process,{...filament,overhang_fan_threshold:[t]}];
}
function prepare(dir,generator){
  const processProfile=readJson(join(dir,'shelf-'+generator+'-joint-flow-on.json'));
  const filament=readJson(join(dir,'filament.json'));
  for(const [label,speed,fan] of cases){
    const [p,f]=settings(processProfile,filament,speed,fan);
    writeJson(join(dir,generator+'-'+label+'-process.json'),p);
    writeJson(join(dir,generator+'-'+label+'-filament.json'),f);
  }
  for(const t of thresholds){
    const [p,f]=thresholdSettings(processProfile,filament,t),label=thresholdLabel(t);
    writeJson(join(dir,generator+'-'+label+'-process.json'),p);
    writeJson(join(dir,generator+'-'+label+'-filament.json'),f);
  }
}
function index(rows){
  assert.ok(Array.isArray(rows)&&rows.length<=2000);
  const m=new Map();
  for(const row of rows){
    assert.ok(Number.isFinite(row.z_mm)&&!m.has(row.z_mm));
    for(const key of [ordered,segments,coverage])assert.match(row[key],/^[a-f0-9]{64}$/);
    assert.ok(row[feed]===null||/^[a-f0-9]{64}$/.test(row[feed]));
    assert.ok(row.nominal_xy_seconds===null||(Number.isFinite(row.nominal_xy_seconds)&&row.nominal_xy_seconds>=0));
    m.set(row.z_mm,row);
  }
  return m;
}
function compare(a,b){
  return Object.fromEntries(roles.map(role=>{
    const x=index(a[role]),y=index(b[role]);
    const rows=[...new Set([...x.keys(),...y.keys()])].sort((v,w)=>v-w).map(z=>{
      const before=x.get(z),after=y.get(z);
      if(!before||!after)return {z_mm:z,geometry:before?'before-only':'after-only',feed_equal:null,delta_nominal_xy_seconds:null};
      const eq=[ordered,segments,coverage].map(k=>before[k]===after[k]);
      assert.ok(!eq[0]||eq[1]&&eq[2]);assert.ok(!eq[1]||eq[2]);
      return {z_mm:z,geometry:eq[0]?'ordered':eq[1]?'segments':eq[2]?'coverage':'different',
        feed_equal:eq[0]&&before[feed]!==null&&after[feed]!==null?before[feed]===after[feed]:null,
        delta_nominal_xy_seconds:before.nominal_xy_seconds===null||after.nominal_xy_seconds===null?null:
          Number((after.nominal_xy_seconds-before.nominal_xy_seconds).toFixed(9))};
    });
    const counts={};for(const row of rows)counts[row.geometry]=(counts[row.geometry]??0)+1;
    return [role,{counts,ordered_feed_changed:rows.filter(r=>r.feed_equal===false).length,
      ordered_feed_comparable:rows.filter(r=>r.feed_equal!==null).length,
      focus_z_8_2:rows.find(r=>Math.abs(r.z_mm-8.2)<1e-6)??null}];
  }));
}
function measure(dir,profiles,generator){
  const result={};
  for(const [label,speed,fan] of cases){
    const path=join(dir,generator,label,'plate_1.gcode');
    assert.ok(statSync(path).size>=1024&&statSync(path).size<=20_000_000);
    const line=execFileSync(process.execPath,[audit,join(profiles,generator+'-'+label+'-filament.json'),path,generator],{encoding:'utf8'}).trim();
    assert.ok(line.startsWith('NATIVE_SHELF_CAP_CONFIG '));
    const c=JSON.parse(line.slice('NATIVE_SHELF_CAP_CONFIG '.length)).serialized_overhang_controls;
    assert.deepEqual(c.enable_overhang_speed,[speed==='1']);
    assert.deepEqual(c.enable_overhang_bridge_fan,[fan==='1']);
    assert.equal(c.detect_overhang_wall,true);assert.equal(c.extra_perimeters_on_overhangs,true);
    result[label]=layerWitness(readFileSync(path,'utf8'));
    assert.ok(result[label]['outer wall'].length>0);
  }
  const comparisons={};
  for(const [a,b] of [['s1-f1','s0-f1'],['s1-f0','s0-f0'],['s1-f1','s1-f0'],['s0-f1','s0-f0']])
    comparisons[a+'__'+b]=compare(result[a],result[b]);
  console.log('NATIVE_SHELF_SPEED_FAN '+JSON.stringify({generator,comparisons,
    serialized_controls_verified:true,active_slot_verified:false,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false}));
}
// Compare only tracked serialized fields; not a claim of internal config identity.
function thresholdWitness(code,t,reference){
  const snapshot=serializedSnapshot(code);
  assert.deepEqual(snapshot.overhang_fan_threshold,[t]);
  assert.deepEqual(snapshot.enable_overhang_speed,[false]);
  assert.deepEqual(snapshot.enable_overhang_bridge_fan,[true]);
  assert.equal(snapshot.detect_overhang_wall,true);
  assert.equal(snapshot.extra_perimeters_on_overhangs,true);
  const {overhang_fan_threshold:ignored,...controls}=snapshot;
  if(reference)assert.deepEqual(controls,reference,'Other tracked serialized controls changed');
  return controls;
}
function measureThreshold(dir,generator){
  const result={};
  const readArm=label=>{
    const path=join(dir,generator,label,'plate_1.gcode');
    assert.ok(statSync(path).size>=1024&&statSync(path).size<=20_000_000);
    return readFileSync(path,'utf8');
  };
  const base=readArm('s0-f1'),reference=thresholdWitness(base,'50%');
  const baseline=layerWitness(base);
  for(const t of thresholds){
    const code=readArm(thresholdLabel(t));
    thresholdWitness(code,t,reference);
    result[t]=layerWitness(code);
    assert.ok(roles.every(role=>result[t][role].length>0),'Missing role witness');
  }
  console.log('NATIVE_SHELF_THRESHOLD '+JSON.stringify({generator,reference_threshold:'50%',
    serialized_thresholds:thresholds,tracked_serialized_controls_equal:true,
    explicit_vs_inherited_50:compare(baseline,result['50%']),
    comparisons:Object.fromEntries(thresholds.map(t=>[t,compare(result['50%'],result[t])])),
    active_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false}));
}
function selfTest(){
  const p={enable_overhang_speed:'1',detect_overhang_wall:'1',extra_perimeters_on_overhangs:'1',other:'keep'};
  const f={name:'Generic PLA @System',other:['keep']};
  const [p2,f2]=settings(p,f,'0','1');
  assert.deepEqual(p2,{...p,enable_overhang_speed:'0'});
  assert.deepEqual(f2,{...f,enable_overhang_bridge_fan:['1']});
  assert.equal(p.enable_overhang_speed,'1');assert.ok(!Object.hasOwn(f,'enable_overhang_bridge_fan'));
  assert.throws(()=>settings({...p,detect_overhang_wall:'0'},f,'1','1'));
  const row={z_mm:8.2,[ordered]:'a'.repeat(64),[segments]:'b'.repeat(64),[coverage]:'c'.repeat(64),[feed]:'d'.repeat(64),nominal_xy_seconds:1};
  const data=r=>Object.fromEntries(roles.map(k=>[k,[r]]));
  assert.equal(compare(data(row),data({...row,[feed]:'e'.repeat(64)}))['outer wall'].ordered_feed_changed,1);
  assert.equal(compare(data(row),data({...row,[ordered]:'e'.repeat(64)}))['outer wall'].focus_z_8_2.geometry,'segments');
  assert.equal(compare(data(row),data({...row,[feed]:null}))['outer wall'].ordered_feed_comparable,0);
  assert.throws(()=>compare(data(row),data({...row,[coverage]:'e'.repeat(64)})));
  for(const t of thresholds){
    const [tp,tf]=thresholdSettings(p,f,t);
    assert.deepEqual(tp,{...p,enable_overhang_speed:'0'});
    assert.deepEqual(tf,{...f,enable_overhang_bridge_fan:['1'],overhang_fan_threshold:[t]});
  }
  assert.equal(new Set(thresholds.map(thresholdLabel)).size,6);
  assert.throws(()=>thresholdSettings(p,f,'15%'));
  assert.ok(!Object.hasOwn(f,'overhang_fan_threshold'));
  const block=t=>['; CONFIG_BLOCK_START','; enable_overhang_speed = 0','; enable_overhang_bridge_fan = 1',
    '; detect_overhang_wall = 1','; extra_perimeters_on_overhangs = 1','; overhang_fan_threshold = '+t,
    '; filament_diameter = 1.75','; CONFIG_BLOCK_END'].join('\n');
  const ref=thresholdWitness(block('50%'),'50%');
  for(const t of thresholds)assert.deepEqual(thresholdWitness(block(t),t,ref),ref);
  assert.throws(()=>thresholdWitness(block('25%'),'50%',ref));
  assert.throws(()=>thresholdWitness(block('50%').replace('1.75','2.85'),'50%',ref));
  assert.throws(()=>thresholdWitness(block('50%').replace('bridge_fan = 1','bridge_fan = 0'),'50%',ref));
  console.log('PASS: native six-threshold single-control preparation and serialized witness refusal tests');
  console.log('PASS: native shelf speed/fan independent controls and geometry/feed classification');
}
const [mode,a,b,c]=process.argv.slice(2);
if(mode==='--self-test')selfTest();
else if(mode==='--prepare'&&['classic','arachne'].includes(b))prepare(a,b);
else if(mode==='--measure'&&['classic','arachne'].includes(c))measure(a,b,c);
else if(mode==='--measure-threshold'&&['classic','arachne'].includes(b))measureThreshold(a,b);
else throw Error('Expected --self-test, --prepare PROFILES GENERATOR, --measure OUTPUT PROFILES GENERATOR, or --measure-threshold OUTPUT GENERATOR');
