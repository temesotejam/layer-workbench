// CI-only source/serialized config witness. Never infer the active internal
// filament slot from a vector or treat serialized metadata as engine state.
// Pinned Orca GCode.cpp append_full_config emits "; key = value" inside
// CONFIG_BLOCK_START/END using the pre-expansion full_print_config snapshot.
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';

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
function serializedSnapshot(code){
  let phase=0;
  const values=Object.create(null);
  for(const line of code.split(/\r?\n/)){
    if(line==='; CONFIG_BLOCK_START'){assert.equal(phase,0,'Duplicate or nested config block');phase=1;continue;}
    if(line==='; CONFIG_BLOCK_END'){assert.equal(phase,1,'Unexpected config end');phase=2;continue;}
    if(phase!==1)continue;
    const m=/^; ([a-z_]+) = (.*)$/.exec(line);
    if(!m||(!keys.includes(m[1])&&m[1]!==variantKey))continue;
    assert.ok(!Object.hasOwn(values,m[1]),'Duplicate config key: '+m[1]);
    values[m[1]]=m[1]===variantKey?serializedVariants(m[2]):vector(m[1],m[2].split(','));
  }
  assert.equal(phase,2,'Missing or unterminated config block');
  return Object.fromEntries([...keys,variantKey].map(k=>[k,values[k]??null]));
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
  console.log('PASS: shelf cap serialized config witness and fail-closed controls');
}
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else if(args.length===3){
  const [profilePath,gcodePath,generator]=args;
  assert.ok(statSync(profilePath).size<1_000_000&&statSync(gcodePath).size<20_000_000,'Input too large');
  console.log('NATIVE_SHELF_CAP_CONFIG '+JSON.stringify(report(JSON.parse(readFileSync(profilePath,'utf8')),readFileSync(gcodePath,'utf8'),generator)));
}else throw Error('Expected --self-test or FILAMENT_JSON GCODE GENERATOR');
