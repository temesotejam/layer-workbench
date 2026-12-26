// CI-only source/serialized config witness. Never infer the active internal
// filament slot from a vector or treat serialized metadata as engine state.
// Pinned Orca GCode.cpp append_full_config emits "; key = value" inside
// CONFIG_BLOCK_START/END using the pre-expansion full_print_config snapshot.
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const keys=['filament_max_volumetric_speed','filament_flow_ratio','filament_adaptive_volumetric_speed','filament_diameter'];
function vector(key,values){
  assert.ok(Array.isArray(values)&&values.length>=1&&values.length<=64,'Invalid vector length: '+key);
  return values.map(v=>{
    assert.ok(typeof v==='string'&&/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v),'Invalid numeric token: '+key);
    const n=Number(v);
    assert.ok(Number.isFinite(n)&&(key==='filament_adaptive_volumetric_speed'?[0,1].includes(n):n>0),'Invalid value: '+key);
    return n;
  });
}
// Scope is the six named variants in the pinned Generic PLA @System profile.
const variantKey='filament_extruder_variant';
const knownVariants=new Set(['Direct Drive Standard','Direct Drive High Flow','Direct Drive Extra High Flow',
  'Bowden Standard','Bowden High Flow','Bowden Extra High Flow']);
function variantVector(values){
  assert.ok(Array.isArray(values)&&values.length>=1&&values.length<=6,'Invalid variant vector length');
  assert.ok(values.every(v=>knownVariants.has(v)),'Unknown filament variant');
  assert.equal(new Set(values).size,values.length,'Duplicate filament variant');
  return values;
}
// ConfigOptionStrings serializes space-containing strings in quotes and
// separates them with semicolons (pinned Config.cpp escape_strings_cstyle).
// Deliberately not a generic C-style string decoder.
function serializedVariants(value){
  return variantVector(value.split(';').map(token=>{
    assert.ok(/^"[A-Za-z ]+"$/.test(token),'Unsupported serialized variant token');
    return token.slice(1,-1);
  }));
}
function capProjection(input,snapshot,sourceVariants,outputVariants){
  const caps=input.filament_max_volumetric_speed, out=snapshot.filament_max_volumetric_speed;
  const candidates=caps&&out?.length===1?caps.flatMap((v,i)=>v===out[0]?[i]:[]):[];
  const labelsAligned=sourceVariants!==null&&caps!==null&&sourceVariants.length===caps.length;
  const labeledCandidates=labelsAligned?candidates.map(i=>sourceVariants[i]):null;
  let classification='not-comparable';
  if(caps&&out?.length===1){
    if(!candidates.length)classification='value-not-in-source';
    else if(!labelsAligned||outputVariants?.length!==1)classification='value-match-only';
    else classification=labeledCandidates.includes(outputVariants[0])?'serialized-label-and-value-match':'serialized-label-value-conflict';
  }
  return {source_variants:sourceVariants,serialized_variants:outputVariants,
    matching_source_indices_zero_based:candidates,matching_source_variants:labeledCandidates,
    classification,active_filament_slot_verified:false};
}
function sourceSnapshot(profile){
  assert.equal(profile.name,'Generic PLA @System');
  return Object.fromEntries(keys.map(k=>[k,Object.hasOwn(profile,k)?vector(k,profile[k]):null]));
}
// Pinned PrintConfig.cpp: nozzle-indexed nullable coBools and
// coFloatsOrPercents; filament-indexed cooling bool. GCode.cpp L9693-L9780
// uses both speed and fan transitions to split emitted paths. Retain units,
// nil and vector cardinality; a serialized vector is not an active slot.
// Pinned PrintConfig.cpp: overhang_fan_threshold is a non-nullable coEnums
// filament vector; Config.hpp serializes enum wire tokens separated by commas.
const fanThresholdTokens=new Set(['0%','10%','25%','50%','75%','95%']);
const thresholdKey='overhang_fan_threshold';
function fanThresholdVector(value){
  const tokens=value.split(',');
  assert.ok(tokens.length>=1&&tokens.length<=64,'Invalid fan threshold vector length');
  assert.ok(tokens.every(v=>fanThresholdTokens.has(v)),'Invalid fan threshold enum token');
  return tokens;
}
const overhangTypes=Object.freeze({
  enable_overhang_speed:'nullable-bool-vector',
  slowdown_for_curled_perimeters:'bool-vector',
  overhang_1_4_speed:'nullable-speed-vector',
  overhang_2_4_speed:'nullable-speed-vector',
  overhang_3_4_speed:'nullable-speed-vector',
  overhang_4_4_speed:'nullable-speed-vector',
  enable_overhang_bridge_fan:'bool-vector',
  slow_down_for_layer_cooling:'bool-vector',
  detect_overhang_wall:'bool',
  extra_perimeters_on_overhangs:'bool'
});
function overhangValue(key,value){
  const type=overhangTypes[key];
  assert.ok(type);
  const tokens=value.split(',');
  assert.ok(tokens.length>=1&&tokens.length<=64,'Invalid overhang vector length: '+key);
  if(type==='bool')assert.equal(tokens.length,1,'Expected scalar: '+key);
  const parsed=tokens.map(token=>{
    if(token==='nil'&&type.startsWith('nullable-'))return null;
    if(type.endsWith('bool-vector')||type==='bool'){
      assert.ok(token==='0'||token==='1','Invalid overhang boolean: '+key);
      return token==='1';
    }
    assert.ok(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?%?$/.test(token),'Invalid overhang speed: '+key);
    const percent=token.endsWith('%'),n=Number(percent?token.slice(0,-1):token);
    assert.ok(Number.isFinite(n)&&n>=0,'Invalid overhang speed value: '+key);
    return {value:n,unit:percent?'percent':'mm/s'};
  });
  return type==='bool'?parsed[0]:parsed;
}
export function serializedSnapshot(code){
  let phase=0;
  const values=Object.create(null);
  for(const line of code.split(/\r?\n/)){
    if(line==='; CONFIG_BLOCK_START'){assert.equal(phase,0,'Duplicate or nested config block');phase=1;continue;}
    if(line==='; CONFIG_BLOCK_END'){assert.equal(phase,1,'Unexpected config end');phase=2;continue;}
    if(phase!==1)continue;
    const m=/^; ([a-z][a-z0-9_]*) = (.*)$/.exec(line);
    if(!m||(!keys.includes(m[1])&&m[1]!==variantKey&&m[1]!==thresholdKey&&!Object.hasOwn(overhangTypes,m[1])))continue;
    assert.ok(!Object.hasOwn(values,m[1]),'Duplicate config key: '+m[1]);
    values[m[1]]=Object.hasOwn(overhangTypes,m[1])?overhangValue(m[1],m[2]):m[1]===variantKey?serializedVariants(m[2]):m[1]===thresholdKey?fanThresholdVector(m[2]):vector(m[1],m[2].split(','));
  }
  assert.equal(phase,2,'Missing or unterminated config block');
  return Object.fromEntries([...keys,variantKey,thresholdKey,...Object.keys(overhangTypes)].map(k=>[k,values[k]??null]));
}
function report(source,serialized,generator){
  assert.ok(['classic','arachne'].includes(generator));
  const input=sourceSnapshot(source), parsed=serializedSnapshot(serialized);
  const snapshot=Object.fromEntries(keys.map(k=>[k,parsed[k]]));
  const projection=capProjection(input,snapshot,Object.hasOwn(source,variantKey)?variantVector(source[variantKey]):null,parsed[variantKey]);
  const comparison=Object.fromEntries(keys.map(k=>[k,input[k]===null||snapshot[k]===null?'missing-source-or-snapshot':
    JSON.stringify(input[k])===JSON.stringify(snapshot[k])?'same-vector':'different-vector']));
  return {generator,source_profile_vectors:input,serialized_config_vectors:snapshot,comparison,
    cap_projection:projection,
    serialized_overhang_controls:Object.fromEntries(Object.keys(overhangTypes).map(k=>[k,parsed[k]])),
    serialized_overhang_fan_threshold:parsed[thresholdKey],
    overhang_active_nozzle_or_filament_slot_verified:false,
    source_sha256:createHash('sha256').update(JSON.stringify(source)).digest('hex'),
    gcode_sha256:createHash('sha256').update(serialized).digest('hex'),
    active_filament_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false};
}
function selfTest(){
  const src={name:'Generic PLA @System',filament_max_volumetric_speed:['12','21','40','12','21','30'],
    filament_flow_ratio:['0.98'],filament_diameter:['1.75']};
  const body='; CONFIG_BLOCK_START\n; filament_max_volumetric_speed = 12,21,40,12,21,30\n; filament_flow_ratio = 0.98\n; filament_adaptive_volumetric_speed = 0\n; filament_diameter = 1.75\n; ignored_secret = do-not-report\n; CONFIG_BLOCK_END';
  const r=report(src,'; filament_flow_ratio = 1\n'+body,'classic');
  assert.equal(r.comparison.filament_max_volumetric_speed,'same-vector');
  assert.equal(r.comparison.filament_adaptive_volumetric_speed,'missing-source-or-snapshot');
  assert.equal(r.active_filament_slot_verified,false);
  assert.ok(!JSON.stringify(r).includes('do-not-report'));
  assert.equal(report(src,body.replace('12,21,40,12,21,30','12'),'arachne').comparison.filament_max_volumetric_speed,'different-vector');
  assert.equal(report(src,body.replace('; filament_flow_ratio = 0.98\n',''),'classic').serialized_config_vectors.filament_flow_ratio,null);
  for(const bad of [body+ '\n'+body,body.replace('; CONFIG_BLOCK_END',''),body.replace('0.98','NaN'),
    body.replace('0.98','0.98, '),body.replace('0.98','0'),body.replace('speed = 0','speed = 2'),
    body.replace('; filament_flow_ratio = 0.98','; filament_flow_ratio = 0.98\n; filament_flow_ratio = 1')]){
    assert.throws(()=>serializedSnapshot(bad));
  }
  assert.throws(()=>sourceSnapshot({...src,filament_flow_ratio:0.98}));
  assert.throws(()=>report(src,body,'unknown'));
  const variants=[...knownVariants];
  const withVariants={...src,[variantKey]:variants};
  const singleton=body.replace('12,21,40,12,21,30','12');
  const labeled=singleton.replace('; CONFIG_BLOCK_END','; filament_extruder_variant = "Bowden Standard"\n; CONFIG_BLOCK_END');
  const projected=report(withVariants,labeled,'classic').cap_projection;
  assert.deepEqual(projected.matching_source_indices_zero_based,[0,3]);
  assert.deepEqual(projected.matching_source_variants,['Direct Drive Standard','Bowden Standard']);
  assert.equal(projected.classification,'serialized-label-and-value-match');
  assert.equal(projected.active_filament_slot_verified,false);
  assert.equal(report(withVariants,singleton,'classic').cap_projection.classification,'value-match-only');
  assert.equal(report(withVariants,labeled.replace('Bowden Standard','Bowden High Flow'),'classic').cap_projection.classification,'serialized-label-value-conflict');
  assert.equal(report(withVariants,labeled.replace('speed = 12','speed = 2'),'classic').cap_projection.classification,'value-not-in-source');
  assert.equal(report(withVariants,body,'classic').cap_projection.classification,'not-comparable');
  assert.equal(report({...withVariants,[variantKey]:['Bowden Standard']},labeled,'classic').cap_projection.classification,'value-match-only');
  assert.throws(()=>report(withVariants,labeled.replace('"Bowden Standard"','"Unknown"'),'classic'));
  assert.throws(()=>report(withVariants,labeled.replace('"Bowden Standard"','"Bowden Standard";"Bowden Standard"'),'classic'));
  assert.throws(()=>report(withVariants,labeled.replace('"Bowden Standard"','Bowden Standard'),'classic'));
  assert.throws(()=>report({...withVariants,[variantKey]:['Bowden Standard','Bowden Standard']},labeled,'classic'));
  const overhang=body.replace('; CONFIG_BLOCK_END',[
    '; enable_overhang_speed = 1,nil',
    '; slowdown_for_curled_perimeters = 0',
    '; overhang_1_4_speed = 0,25%,nil',
    '; overhang_2_4_speed = 25',
    '; overhang_3_4_speed = 25%',
    '; overhang_4_4_speed = 0%',
    '; enable_overhang_bridge_fan = 1',
    '; slow_down_for_layer_cooling = 0',
    '; detect_overhang_wall = 1',
    '; extra_perimeters_on_overhangs = 0',
    '; CONFIG_BLOCK_END'].join('\n'));
  const controls=report(src,overhang,'classic').serialized_overhang_controls;
  assert.deepEqual(controls.enable_overhang_speed,[true,null]);
  assert.deepEqual(controls.overhang_1_4_speed,[{value:0,unit:'mm/s'},{value:25,unit:'percent'},null]);
  assert.notDeepEqual(controls.overhang_2_4_speed,controls.overhang_3_4_speed);
  assert.deepEqual(controls.overhang_4_4_speed,[{value:0,unit:'percent'}]);
  assert.equal(controls.extra_perimeters_on_overhangs,false);
  assert.equal(report(src,body,'classic').serialized_overhang_controls.overhang_1_4_speed,null);
  assert.equal(report(src,overhang,'classic').overhang_active_nozzle_or_filament_slot_verified,false);
  for(const bad of [
    overhang.replace('1,nil','2,nil'),
    overhang.replace('25%,nil','25%%,nil'),
    overhang.replace('25%,nil','-1%,nil'),
    overhang.replace('25%,nil','1e999,nil'),
    overhang.replace('25%,nil','25%,'),
    overhang.replace('detect_overhang_wall = 1','detect_overhang_wall = 1,0'),
    overhang.replace('bridge_fan = 1','bridge_fan = nil'),
    overhang.replace('overhang_4_4_speed = 0%','overhang_4_4_speed = 0%\n; overhang_4_4_speed = 0'),
  ])assert.throws(()=>serializedSnapshot(bad));
  // Preserve the six enum labels and order. Never project a vector onto an active slot.
  const thresholdBlock=value=>body.replace('; CONFIG_BLOCK_END','; overhang_fan_threshold = '+value+'\n; CONFIG_BLOCK_END');
  for(const token of fanThresholdTokens)assert.deepEqual(serializedSnapshot(thresholdBlock(token))[thresholdKey],[token]);
  const mixed='95%,0%,25%,25%';
  const mixedReport=report(src,thresholdBlock(mixed),'classic');
  assert.deepEqual(mixedReport.serialized_overhang_fan_threshold,mixed.split(','));
  assert.equal(mixedReport.overhang_active_nozzle_or_filament_slot_verified,false);
  assert.equal(report(src,body,'classic').serialized_overhang_fan_threshold,null);
  assert.equal(serializedSnapshot('; overhang_fan_threshold = 50%\n'+body)[thresholdKey],null);
  for(const invalid of ['','nil','0','15%','25.0%','100%','-1%','25%,','25%,nil','25%, 50%',Array(65).fill('25%').join(',')])
    assert.throws(()=>serializedSnapshot(thresholdBlock(invalid)));
  assert.throws(()=>serializedSnapshot(thresholdBlock('25%\n; overhang_fan_threshold = 50%')));
  console.log('PASS: source-pinned overhang fan threshold enum vector and refusal tests');
  console.log('PASS: shelf cap serialized config witness and fail-closed controls');
  console.log('PASS: overhang serialized speed units, nullable vectors, cooling controls and refusal tests');
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else if(args.length===3){
  const [profilePath,gcodePath,generator]=args;
  assert.ok(statSync(profilePath).size<1_000_000&&statSync(gcodePath).size<20_000_000,'Input too large');
  console.log('NATIVE_SHELF_CAP_CONFIG '+JSON.stringify(report(JSON.parse(readFileSync(profilePath,'utf8')),readFileSync(gcodePath,'utf8'),generator)));
}else throw Error('Expected --self-test or FILAMENT_JSON GCODE GENERATOR');
}
