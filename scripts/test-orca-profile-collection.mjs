import assert from 'node:assert/strict';
import {resolveOrcaProfileCollection as resolve, resolveOrcaProfileFamily} from './orca-profile-collection.mjs';
const profiles=[
 {type:'machine',name:'base printer',nozzle_diameter:'0.4',printable_height:'250',machine_start_gcode:'G28'},
 {type:'machine',name:'TestPrinter 0.4 nozzle',inherits:'base printer',printable_height:'256'},
 {type:'filament',name:'Generic PLA @System',filament_type:['PLA'],nozzle_temperature:'210',bed_temperature:'55'},
 {type:'filament',name:'Generic PLA @TestPrinter',inherits:'Generic PLA @System',nozzle_temperature:'215',compatible_printers:['TestPrinter 0.4 nozzle']},
 {type:'process',name:'fdm_process_common',layer_height:'0.2',wall_loops:'2'},
 {type:'process',name:'0.16mm Fine @TestPrinter',inherits:'fdm_process_common',layer_height:'0.16',sparse_infill_density:'22',compatible_printers:['TestPrinter 0.4 nozzle']},
];
const selection={machine:'TestPrinter 0.4 nozzle',filament:'Generic PLA @TestPrinter',process:'0.16mm Fine @TestPrinter'};
const result=resolve(profiles,selection);
// Native include diffs cannot be silently omitted from applied lab settings.
for(const [type,ancestor,leaf] of [
  ['machine','base printer',selection.machine],
  ['filament','Generic PLA @System',selection.filament],
  ['process','fdm_process_common',selection.process]
]){
  for(const includes of [['other'],null,'other',{},[null]]){
    const changed=profiles.map(p=>p.name===ancestor?{...p,includes}:
      p.name===leaf?{...p,includes:[]}:p);
    assert.throws(()=>resolveOrcaProfileFamily(changed,type,leaf),/Unsupported Orca profile includes/);
    assert.throws(()=>resolve(changed,selection),/Unsupported Orca profile includes/);
  }
  const leafIncluded=profiles.map(p=>p.name===leaf?{...p,includes:['other']}:p);
  assert.throws(()=>resolve(leafIncluded,selection),/Unsupported Orca profile includes/);
  const empty=profiles.map(p=>p.name===ancestor||p.name===leaf?{...p,includes:[]}:p);
  const emptyResult=resolve(empty,selection);
  // The selected source record remains intact; compare the applied settings
  // and other resolved fields separately from that raw metadata.
  assert.deepEqual(emptyResult[type].record.includes,[]);
  const {record:rawEmpty,...effectiveEmpty}=emptyResult[type];
  const {record:rawOriginal,...effectiveOriginal}=result[type];
  assert.deepEqual(effectiveEmpty,effectiveOriginal);
}
assert.deepEqual(resolve([...profiles,{type:'process',name:'Unused include preset',
  includes:['other']}],selection),result);
console.log('PASS: restricted profile application rejects unimplemented native includes in selected ancestry');
// Invalid compatibility metadata must fail closed in both public resolver
// entry points, not just when the complete machine/filament/process collection
// is supplied. In particular, a string must never act like a substring list.
const badCompatibility=[
  'TestPrinter 0.4 nozzle',null,3,{},[''],['  '],[9],
  [['TestPrinter 0.4 nozzle']],
  ['TestPrinter 0.4 nozzle','TestPrinter 0.4 nozzle'],
  ['x'.repeat(161)],
  Array(1025).fill('Unused printer')
];
for(const compatible_printers of badCompatibility) {
  const badRecords=profiles.map(p=>p.name==='Generic PLA @TestPrinter'
    ? {...p,compatible_printers}:p);
  assert.throws(
    ()=>resolveOrcaProfileFamily(badRecords,'filament','Generic PLA @TestPrinter'),
    /Invalid compatible_printers/);
  assert.throws(()=>resolve(badRecords,selection),/Invalid compatible_printers/);
}
const multiCompatible=profiles.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,compatible_printers:['TestPrinter 0.4 nozzle','Other printer 0.4 nozzle']}:p);
assert.deepEqual(resolveOrcaProfileFamily(multiCompatible,'filament',
  'Generic PLA @TestPrinter').compatible,
  ['TestPrinter 0.4 nozzle','Other printer 0.4 nozzle']);
assert.equal(resolve(multiCompatible,selection).filament.name,'Generic PLA @TestPrinter');
assert.throws(()=>resolve(multiCompatible,{...selection,machine:'base printer'}),/not compatible/);
console.log('PASS: exact compatible_printers metadata is validated in direct family and collection resolvers');

assert.deepEqual(result.machine.chain,['base printer','TestPrinter 0.4 nozzle']);
assert.equal(result.machine.settings.nozzle_diameter,'0.4');
assert.equal(result.machine.settings.printable_height,'256');
assert.equal(result.filament.settings.nozzle_temperature,'215');
assert.equal(result.filament.settings.filament_type,'PLA');
assert.ok(!result.filament.unsupported.includes('filament_type'));
// A non-PLA or ambiguous native material vector must never be forwarded
// through the generic-PLA-only candidate, including child overrides.
for(const material of [['PETG'],['ABS'],['PLA','PETG'],[],['pla'],['PLA '],'PLA',[null]]){
  const materialProfiles=profiles.map(p=>p.name==='Generic PLA @TestPrinter'
    ? {...p,filament_type:material}:p);
  assert.throws(()=>resolve(materialProfiles,selection),/Only single-slot PLA filament_type/);
}
assert.equal(resolve(profiles.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_type:['PLA']}:p),selection).filament.settings.filament_type,'PLA');
assert.equal(result.process.settings.layer_height,'0.16');
// Outer wall line width is an independent source-pinned native process key.
// Exercise inherited base, child precedence and rejection of relative widths.
const outerWidthProfiles=profiles.map(rec=>{
  if(rec.name==='fdm_process_common')
    return {...rec,line_width:'0.45',outer_wall_line_width:'0.4'};
  if(rec.name==='0.16mm Fine @TestPrinter')
    return {...rec,outer_wall_line_width:'0.42'};
  return rec;
});
const outerResolved=resolve(outerWidthProfiles,selection);
assert.equal(outerResolved.process.settings.line_width,'0.45');
assert.equal(outerResolved.process.settings.outer_wall_line_width,'0.42');
assert.ok(!outerResolved.process.unsupported.includes('outer_wall_line_width'));
const outerInherited=resolve(outerWidthProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.outer_wall_line_width;return child;
}),selection);
assert.equal(outerInherited.process.settings.outer_wall_line_width,'0.4');
assert.equal(resolve(outerWidthProfiles.map(rec=>
  rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,outer_wall_line_width:['0.42']}:rec),selection)
  .process.settings.outer_wall_line_width,'0.42',
  'Native one-nozzle arrays must be normalized without changing units');
for(const bad of ['105%',0,'2.01',['0.42','0.45'],null,'auto']){
  assert.throws(()=>resolve(outerWidthProfiles.map(rec=>
    rec.name==='0.16mm Fine @TestPrinter'
      ? {...rec,outer_wall_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
// Native bridge_flow follows process inheritance, with no inferred default.
const bridgeFlowProfiles=profiles.map(p=>p.name==="fdm_process_common"
  ? {...p,bridge_flow:'0.95'}:p.name==="0.16mm Fine @TestPrinter"
    ? {...p,bridge_flow:'0.55'}:p);
assert.equal(resolve(bridgeFlowProfiles,selection).process.settings.bridge_flow,'0.55');
assert.equal(resolve(bridgeFlowProfiles.map(p=>{
  if(p.name!=="0.16mm Fine @TestPrinter")return p;
  const child={...p};delete child.bridge_flow;return child;
}),selection).process.settings.bridge_flow,'0.95');
for(const bad of ['95%',0,'2.01',['0.55','0.95'],null,'auto'])
  assert.throws(()=>resolve(bridgeFlowProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,bridge_flow:bad}:p),selection),/Invalid|Multi-extruder|test limits/);
assert.equal(result.process.settings.bridge_flow,undefined);
console.log('PASS: native bridge_flow inheritance and safe scalar bounds');
// Source-pinned internal_bridge_flow is an independent native process key, not
// an alias of bridge_flow. Keep ancestor inheritance and child precedence.
const internalBridgeProfiles=profiles.map(p=>p.name==="fdm_process_common"
  ? {...p,bridge_flow:'0.95',internal_bridge_flow:'0.9'}
  : p.name==="0.16mm Fine @TestPrinter"
    ? {...p,bridge_flow:'0.55',internal_bridge_flow:'1'}:p);
const internalChild=resolve(internalBridgeProfiles,selection).process;
assert.equal(internalChild.settings.internal_bridge_flow,'1');
assert.equal(internalChild.settings.bridge_flow,'0.55');
assert.ok(!internalChild.unsupported.includes('internal_bridge_flow'));
const internalInherited=resolve(internalBridgeProfiles.map(p=>{
  if(p.name!=="0.16mm Fine @TestPrinter")return p;
  const child={...p};delete child.internal_bridge_flow;return child;
}),selection).process;
assert.equal(internalInherited.settings.internal_bridge_flow,'0.9');
assert.equal(internalInherited.settings.bridge_flow,'0.55');
for(const bad of ['95%',0,'2.01',['0.9','1'],null,'auto'])
  assert.throws(()=>resolve(internalBridgeProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,internal_bridge_flow:bad}:p),selection),/Invalid|Multi-extruder|test limits/);
assert.equal(result.process.settings.internal_bridge_flow,undefined);
console.log('PASS: independent internal_bridge_flow source inheritance and scalar bounds');
assert.equal(result.process.settings.outer_wall_line_width,undefined);
console.log('PASS: independent outer-wall width inheritance and bounds');
// The child overrides its inherited inner-wall width without changing outer
// or general widths. Missing values are not fabricated from other settings.
const innerWidthProfiles=profiles.map(rec=>{
  if(rec.name==='fdm_process_common')
    return {...rec,line_width:'0.45',outer_wall_line_width:'0.4',inner_wall_line_width:'0.46'};
  if(rec.name==='0.16mm Fine @TestPrinter')
    return {...rec,inner_wall_line_width:'0.5'};
  return rec;
});
const innerResolved=resolve(innerWidthProfiles,selection);
assert.equal(innerResolved.process.settings.inner_wall_line_width,'0.5');
assert.equal(innerResolved.process.settings.line_width,'0.45');
assert.equal(innerResolved.process.settings.outer_wall_line_width,'0.4');
assert.ok(!innerResolved.process.unsupported.includes('inner_wall_line_width'));
const innerInherited=resolve(innerWidthProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.inner_wall_line_width;return child;
}),selection);
assert.equal(innerInherited.process.settings.inner_wall_line_width,'0.46');
assert.equal(resolve(innerWidthProfiles.map(rec=>
  rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,inner_wall_line_width:['0.5']}:rec),selection)
  .process.settings.inner_wall_line_width,'0.5',
  'Single-nozzle native width vector must normalize to absolute mm');
for(const bad of ['105%',0,'2.01',['0.45','0.5'],null,'auto']){
  assert.throws(()=>resolve(innerWidthProfiles.map(rec=>
    rec.name==='0.16mm Fine @TestPrinter'
      ? {...rec,inner_wall_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.inner_wall_line_width,undefined);
console.log('PASS: inherited and overridden inner-wall width, one-nozzle normalization and bounds');
// Native sparse-infill width must follow its own parent/child precedence,
// without overwriting wall widths or deriving a missing value.
const sparseWidthProfiles=profiles.map(rec=>{
  if(rec.name==='fdm_process_common')
    return {...rec,line_width:'0.42',inner_wall_line_width:'0.45',sparse_infill_line_width:'0.44'};
  if(rec.name==='0.16mm Fine @TestPrinter')
    return {...rec,sparse_infill_line_width:'0.5'};
  return rec;
});
const sparseResolved=resolve(sparseWidthProfiles,selection);
assert.equal(sparseResolved.process.settings.sparse_infill_line_width,'0.5');
assert.equal(sparseResolved.process.settings.line_width,'0.42');
assert.equal(sparseResolved.process.settings.inner_wall_line_width,'0.45');
assert.ok(!sparseResolved.process.unsupported.includes('sparse_infill_line_width'));
const sparseInherited=resolve(sparseWidthProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.sparse_infill_line_width;return child;
}),selection);
assert.equal(sparseInherited.process.settings.sparse_infill_line_width,'0.44');
assert.equal(resolve(sparseWidthProfiles.map(rec=>
  rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,sparse_infill_line_width:['0.5']}:rec),selection)
  .process.settings.sparse_infill_line_width,'0.5');
for(const bad of ['105%',0,'2.01',['0.45','0.5'],null,'auto']){
  assert.throws(()=>resolve(sparseWidthProfiles.map(rec=>
    rec.name==='0.16mm Fine @TestPrinter'
      ? {...rec,sparse_infill_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.sparse_infill_line_width,undefined);
console.log('PASS: independent sparse infill width inheritance, precedence and bounded input');
assert.ok(result.machine.unsupported.includes('machine_start_gcode'));
assert.throws(()=>resolve(profiles,{...selection,machine:'wrong printer'}),/Missing/);
assert.throws(()=>resolve(profiles.map(p=>p.name==='Generic PLA @TestPrinter'?{...p,compatible_printers:['Other printer']}:p),selection),/not compatible/);
assert.throws(()=>resolve([...profiles,{...profiles[0]}],selection),/Duplicate/);
assert.throws(()=>resolve(profiles.map(p=>p.name==='fdm_process_common'?{...p,inherits:'0.16mm Fine @TestPrinter'}:p),selection),/cycle/);
// Explicit plate selection is required: never silently treat hot_plate_temp
// as a generic bed temperature, nor forward first-layer temperatures implicitly.
const withPlate=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp:['65'],hot_plate_temp_initial_layer:['70']} : p);
const implicit=resolve(withPlate,selection);
assert.equal(implicit.filament.settings.bed_temperature,'55');
assert.equal(implicit.filament.selectedBed,null);
assert.ok(implicit.filament.unsupported.includes('hot_plate_temp'));
const explicit=resolve(withPlate,selection,{plateType:'hot'});
assert.equal(explicit.filament.settings.bed_temperature,'65');
assert.deepEqual(explicit.filament.selectedBed,{
  plateType:'hot',source:'Generic PLA @System',bed_temperature:'65',
  initialLayerSource:'Generic PLA @System',initialLayerTemperature:'70'
});
assert.deepEqual(explicit.filament.settings.hot_plate_temp_initial_layer,['70']);
assert.deepEqual(explicit.filament.settings.hot_plate_temp,['65']);
assert.equal(explicit.filament.settings.curr_bed_type,'High Temp Plate');
assert.equal(implicit.filament.settings.curr_bed_type,undefined);
assert.ok(!explicit.filament.unsupported.includes('hot_plate_temp'));
assert.ok(!explicit.filament.unsupported.includes('hot_plate_temp_initial_layer'));
assert.ok(!Object.hasOwn(implicit.filament.settings,'hot_plate_temp_initial_layer'));
const withoutInitial=resolve(profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp:['65']} : p),selection,{plateType:'hot'});
assert.equal(withoutInitial.filament.selectedBed.initialLayerTemperature,null);
assert.ok(!Object.hasOwn(withoutInitial.filament.settings,'hot_plate_temp_initial_layer'));
// Native enum values are distinct from visible UI labels. Validate all six
// paired steady/first-layer keys and inheritance, not only the hot plate.
const sixPlates=[
  ["cool","Cool Plate","cool_plate_temp","32","36"],
  ["engineering","Engineering Plate","eng_plate_temp","60","65"],
  ["hot","High Temp Plate","hot_plate_temp","65","70"],
  ["textured","Textured PEI Plate","textured_plate_temp","58","63"],
  ["textured-cool","Textured Cool Plate","textured_cool_plate_temp","38","42"],
  ["supertack","Supertack Plate","supertack_plate_temp","40","44"]
];
const sixProfiles=profiles.map(p=>p.name==="Generic PLA @System"
  ? {...p,...Object.fromEntries(sixPlates.flatMap(([, ,key,steady,initial])=>
      [[key,[steady]],[key+"_initial_layer",[initial]]]))} : p);
for(const [plateType,nativeName,key,steady,initial] of sixPlates){
  const selected=resolve(sixProfiles,selection,{plateType});
  assert.equal(selected.filament.settings.curr_bed_type,nativeName);
  assert.equal(selected.filament.settings.bed_temperature,steady);
  assert.deepEqual(selected.filament.settings[key],[steady]);
  assert.deepEqual(selected.filament.settings[key+"_initial_layer"],[initial]);
  assert.deepEqual(selected.filament.selectedBed,{
    plateType,source:"Generic PLA @System",bed_temperature:steady,
    initialLayerSource:"Generic PLA @System",initialLayerTemperature:initial
  });
  assert.ok(!selected.filament.unsupported.includes(key));
  assert.ok(!selected.filament.unsupported.includes(key+"_initial_layer"));
  const others=sixPlates.filter(([other])=>other!==plateType);
  for(const [, ,otherKey] of others)
    assert.equal(selected.filament.settings[otherKey],undefined,
      "never forward temperatures for an unselected bed");
  const noInitial=resolve(sixProfiles.map(p=>p.name==="Generic PLA @System"
    ? Object.fromEntries(Object.entries(p).filter(([k])=>k!==key+"_initial_layer")) : p),
    selection,{plateType});
  assert.equal(noInitial.filament.selectedBed.initialLayerTemperature,null);
  assert.equal(noInitial.filament.settings[key+"_initial_layer"],undefined);
  for(const bad of [["0"],["-1"],["121"],["20","30"],["n/a"]]){
    const modified=sixProfiles.map(p=>p.name==="Generic PLA @System"
      ? {...p,[key]:bad} : p);
    assert.throws(()=>resolve(modified,selection,{plateType}),
      /unsupported|Invalid|Multi-extruder|test limits/);
  }
  const missing=sixProfiles.map(p=>p.name==="Generic PLA @System"
    ? Object.fromEntries(Object.entries(p).filter(([k])=>k!==key)) : p);
  assert.throws(()=>resolve(missing,selection,{plateType}),/temperature missing/);
}
assert.equal(resolve(sixProfiles,selection).filament.settings.curr_bed_type,undefined);
assert.throws(()=>resolve(sixProfiles,selection,{plateType:"Smooth High Temp Plate"}),/Unsupported Orca plate type/);
assert.throws(()=>resolve(sixProfiles,selection,{plateType:"__proto__"}),/Unsupported Orca plate type/);
assert.throws(()=>resolve(sixProfiles.map(p=>p.name==="Generic PLA @System"
  ? {...p,textured_plate_temp_initial_layer:["0"]} : p),selection,{plateType:"textured"}),
  /first layer is unsupported/);

assert.throws(()=>resolve(withPlate,selection,{plateType:'unknown'}),/Unsupported Orca plate type/);
assert.throws(()=>resolve(withPlate.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp:['150']} : p),selection,{plateType:'hot'}),/test limits/);
assert.throws(()=>resolve(withPlate.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp:['55','65']} : p),selection,{plateType:'hot'}),/Multi-extruder/);
assert.throws(()=>resolve(withPlate.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp_initial_layer:['75','80']} : p),selection,{plateType:'hot'}),/Multi-extruder/);
assert.throws(()=>resolve(withPlate.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp_initial_layer:['-5']} : p),selection,{plateType:'hot'}),/Invalid numeric value|test limits/);
assert.throws(()=>resolve(withPlate.map(p=>p.name==='Generic PLA @System'
  ? {...p,hot_plate_temp_initial_layer:['140']} : p),selection,{plateType:'hot'}),/test limits/);
assert.throws(()=>resolve(profiles,selection,{plateType:'hot'}),/Selected hot plate temperature missing/);
// Nozzle temperature's first-layer native vector is separate from steady
// nozzle_temperature. Inheritance and child overrides must preserve that.
const nozzleBase=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,nozzle_temperature_initial_layer:['235']} : p);
const inheritedNozzle=resolve(nozzleBase,selection);
assert.deepEqual(inheritedNozzle.filament.settings.nozzle_temperature_initial_layer,['235']);
assert.equal(inheritedNozzle.filament.settings.nozzle_temperature,'215');
assert.ok(!inheritedNozzle.filament.unsupported.includes('nozzle_temperature_initial_layer'));
const nozzleChild=nozzleBase.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,nozzle_temperature_initial_layer:['245']} : p);
assert.deepEqual(resolve(nozzleChild,selection).filament.settings.nozzle_temperature_initial_layer,['245']);
assert.equal(resolve(profiles,selection).filament.settings.nozzle_temperature_initial_layer,undefined);
for(const bad of [['235','245'],['305'],['0'],['oops']]){
  assert.throws(()=>resolve(nozzleBase.map(p=>p.name==='Generic PLA @System'
    ? {...p,nozzle_temperature_initial_layer:bad} : p),selection),
    /Multi-extruder|Invalid numeric value|test limits/);
}
// The pinned v2.5.0 common PLA profile contains a one-slot diameter vector.
// It is independent of nozzle count, selected extruder variant and flow ratio.
const diameterBase=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,filament_diameter:['1.75']} : p);
const inheritedDiameter=resolve(diameterBase,selection);
assert.deepEqual(inheritedDiameter.filament.settings.filament_diameter,['1.75']);
assert.ok(!inheritedDiameter.filament.unsupported.includes('filament_diameter'));
const diameterChild=diameterBase.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_diameter:['2.85']} : p);
assert.deepEqual(resolve(diameterChild,selection).filament.settings.filament_diameter,['2.85']);
assert.equal(resolve(profiles,selection).filament.settings.filament_diameter,undefined);
for(const bad of [['1.75','2.85'],['0.9'],['3.01'],[],['bad'],{},['-1']]){
  assert.throws(()=>resolve(diameterBase.map(p=>p.name==='Generic PLA @System'
    ? {...p,filament_diameter:bad}:p),selection),
    /Multi-extruder|Invalid|test limits/);
}
// Native filament flow factor is a per-extruder vector. Validate its
// actual profile inheritance, overrides, single-filament shape, and bounds.
const flowBase=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,filament_flow_ratio:['0.98']} : p);
const inheritedFlow=resolve(flowBase,selection);
assert.deepEqual(inheritedFlow.filament.settings.filament_flow_ratio,['0.98']);
assert.ok(!inheritedFlow.filament.unsupported.includes('filament_flow_ratio'));
const flowChild=flowBase.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_flow_ratio:['1.05']} : p);
assert.deepEqual(resolve(flowChild,selection).filament.settings.filament_flow_ratio,['1.05']);
assert.equal(resolve(profiles,selection).filament.settings.filament_flow_ratio,undefined);
for(const bad of [['1','1.2'],['0.49'],['1.51'],['NaN'],[],['-1'],{}]){
  assert.throws(()=>resolve(flowBase.map(p=>p.name==='Generic PLA @System'
    ? {...p,filament_flow_ratio:bad} : p),selection),
    /Multi-extruder|Invalid|test limits/);
}
// A six-value Generic PLA flow cap refers to six explicitly named variants.
const variants=['Direct Drive Standard','Direct Drive High Flow','Direct Drive Extra High Flow',
  'Bowden Standard','Bowden High Flow','Bowden Extra High Flow'];
const limits=['12','21','40','12','21','30'];
const variantProfiles=profiles.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_extruder_variant:variants,filament_max_volumetric_speed:limits}:p);
const omitted=resolve(variantProfiles,selection);
assert.equal(omitted.filament.settings.filament_max_volumetric_speed,undefined);
assert.ok(omitted.filament.unsupported.includes('filament_max_volumetric_speed'));
const dd=resolve(variantProfiles,selection,{filamentVariant:'Direct Drive High Flow'});
assert.deepEqual(dd.filament.settings.filament_max_volumetric_speed,['21']);
assert.equal(dd.filament.selectedFilamentVariant.index,1);
const bowden=resolve(variantProfiles,selection,{filamentVariant:'Bowden Extra High Flow'});
assert.deepEqual(bowden.filament.settings.filament_max_volumetric_speed,['30']);
assert.equal(bowden.filament.selectedFilamentVariant.index,5);
assert.throws(()=>resolve(variantProfiles,selection,{filamentVariant:'Unknown'}),/not found/);
assert.throws(()=>resolve(variantProfiles.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_extruder_variant:variants.slice(1)}:p),selection,
  {filamentVariant:'Direct Drive Standard'}),/mismatched/);
assert.throws(()=>resolve(variantProfiles.map(p=>p.name==='Generic PLA @TestPrinter'
  ? {...p,filament_max_volumetric_speed:['0',...limits.slice(1)]}:p),selection,
  {filamentVariant:'Direct Drive Standard'}),/test limits/);
const single=resolve(profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,filament_max_volumetric_speed:['12']}:p),selection);
assert.deepEqual(single.filament.settings.filament_max_volumetric_speed,['12']);
// A single limit is not necessarily for the explicitly selected extruder
// variant. Verify actual native slot metadata before acknowledging a choice.
const oneSlotVariant=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,filament_extruder_variant:['Direct Drive Standard'],
     filament_max_volumetric_speed:['12']}:p);
const oneSlotExplicit=resolve(oneSlotVariant,selection,
  {filamentVariant:'Direct Drive Standard'});
assert.deepEqual(oneSlotExplicit.filament.settings.filament_max_volumetric_speed,['12']);
assert.deepEqual(oneSlotExplicit.filament.selectedFilamentVariant,{
  name:'Direct Drive Standard',index:0,source:'Generic PLA @System',maxVolumetricSpeed:'12'
});
for(const chosen of ['Bowden Standard','Direct Drive High Flow','',
  '__proto__',null,1]) {
  assert.throws(()=>resolve(oneSlotVariant,selection,{filamentVariant:chosen}),
    /Invalid selected filament variant|not found/,
    'Explicit mismatched or invalid single-slot selection must fail closed');
}
const unnamedSingle=profiles.map(p=>p.name==='Generic PLA @System'
  ? {...p,filament_max_volumetric_speed:['12']}:p);
assert.throws(()=>resolve(unnamedSingle,selection,
  {filamentVariant:'Direct Drive Standard'}),
  /Invalid or mismatched filament extruder variant vector/,
  'An unnamed one-slot limit must not silently satisfy an explicit selection');
for(const variants of [[],['Direct Drive Standard','Bowden Standard'],
  [''],[null],['Direct Drive Standard','Direct Drive Standard']]) {
  const invalid=profiles.map(p=>p.name==='Generic PLA @System'
    ? {...p,filament_extruder_variant:variants,
      filament_max_volumetric_speed:['12']}:p);
  assert.throws(()=>resolve(invalid,selection,
    {filamentVariant:'Direct Drive Standard'}),
    /Invalid or mismatched filament extruder variant vector/);
}
assert.equal(single.filament.selectedFilamentVariant,null,
  'Without an explicit variant, a single preset limit must remain unlabelled');
console.log('PASS: explicit one-slot flow variant requires exact source metadata; implicit scalar behavior preserved');
// Orca process presets inherit top/bottom solid shell counts independently.
// Only bounded scalar single-extruder values are applied to the test bridge.
const shellProfiles=profiles.map(p=>{
  if(p.name==='fdm_process_common')
    return {...p,top_shell_layers:'4',bottom_shell_layers:'3'};
  if(p.name==='0.16mm Fine @TestPrinter')
    return {...p,bottom_shell_layers:'2'};
  return p;
});
const shellResult=resolve(shellProfiles,selection);
assert.equal(shellResult.process.settings.top_shell_layers,'4');
assert.equal(shellResult.process.settings.bottom_shell_layers,'2');
assert.ok(!shellResult.process.unsupported.includes('top_shell_layers'));
assert.ok(!shellResult.process.unsupported.includes('bottom_shell_layers'));
assert.equal(resolve(profiles,selection).process.settings.top_shell_layers,undefined);
for(const bad of ['-1','13','2.5','nan',[],['2','3'],{},null]) {
  assert.throws(()=>resolve(shellProfiles.map(p=>p.name==='fdm_process_common'
    ? {...p,top_shell_layers:bad}:p),selection),/Invalid|out of test limits|Multi-extruder/);
}
assert.throws(()=>resolve(shellProfiles.map(p=>p.name==='0.16mm Fine @TestPrinter'
  ? {...p,bottom_shell_layers:'13'}:p),selection),/out of test limits/);
// First-layer height is an independent native process key, not a substitute
// for layer_height or a percentage of it. Inheritance must retain both.
const heightProfiles=profiles.map(p=>{
  if(p.name==='fdm_process_common')return {...p,initial_layer_print_height:'0.28'};
  if(p.name==='0.16mm Fine @TestPrinter')return {...p,initial_layer_print_height:'0.24'};
  return p;
});
const heights=resolve(heightProfiles,selection);
assert.equal(heights.process.settings.layer_height,'0.16');
assert.equal(heights.process.settings.initial_layer_print_height,'0.24');
assert.ok(!heights.process.unsupported.includes('initial_layer_print_height'));
const inheritedHeight=resolve(heightProfiles.map(p=>p.name==='0.16mm Fine @TestPrinter'
  ? {...p,initial_layer_print_height:undefined} : p).map(p=>{
    if(p.name==='0.16mm Fine @TestPrinter'){
      const copy={...p}; delete copy.initial_layer_print_height; return copy;
    }
    return p;
  }),selection);
assert.equal(inheritedHeight.process.settings.initial_layer_print_height,'0.28');
assert.equal(resolve(profiles,selection).process.settings.initial_layer_print_height,undefined);
for(const bad of ['75%',0,'0.51','bad',['0.2','0.3'],null]){
  assert.throws(()=>resolve(heightProfiles.map(p=>p.name==='0.16mm Fine @TestPrinter'
    ? {...p,initial_layer_print_height:bad}:p),selection),
    /Invalid|Multi-extruder|test limits/);
}
console.log('PASS: independent inherited and overridden initial-layer height, bad values rejected');
// Official process speeds are absolute millimetres/second when numeric.
 // Never interpret relative percentage strings as absolute feedrates.
const speedProfiles=profiles.map(p=>{
  if(p.name==='fdm_process_common')
    return {...p,outer_wall_speed:'45',inner_wall_speed:'70',travel_speed:'130'};
  if(p.name==='0.16mm Fine @TestPrinter')
    return {...p,outer_wall_speed:'38'};
  return p;
});
const speeds=resolve(speedProfiles,selection);
assert.deepEqual(
  {outer_wall_speed:speeds.process.settings.outer_wall_speed,
   inner_wall_speed:speeds.process.settings.inner_wall_speed,
   travel_speed:speeds.process.settings.travel_speed},
  {outer_wall_speed:'38',inner_wall_speed:'70',travel_speed:'130'});
for(const key of ['outer_wall_speed','inner_wall_speed','travel_speed'])
  assert.ok(!speeds.process.unsupported.includes(key));
for(const bad of ['50%','bad','0','-5',['45','60'],null]){
  assert.throws(()=>resolve(speedProfiles.map(p=>p.name==='0.16mm Fine @TestPrinter'
    ? {...p,outer_wall_speed:bad}:p),selection),/Invalid|Multi-extruder|test limits/);
}
assert.throws(()=>resolve(speedProfiles.map(p=>p.name==='fdm_process_common'
  ? {...p,travel_speed:'1501'}:p),selection),/test limits/);
// Official pinned OrcaSlicer v2.5.0 Creality Ender-3 Pro 0.20mm Standard
// has four separate absolute-mm/s process speeds (60 / 50 / 30 / 30).
// Preserve their independent inheritance; never substitute outer/inner speed.
// Source: OrcaSlicer 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19
// resources/profiles/Creality/process/0.20mm Standard @Creality Ender3 Pro 0.4.json
const nativeDepositionSpeeds={
  sparse_infill_speed:'60',internal_solid_infill_speed:'50',
  top_surface_speed:'30',gap_infill_speed:'30'
};
const nativeSpeedProfiles=profiles.map(p=>{
  if(p.name==='fdm_process_common')
    return {...p,sparse_infill_speed:'55',internal_solid_infill_speed:'48',
      top_surface_speed:'26',gap_infill_speed:'24'};
  if(p.name==='0.16mm Fine @TestPrinter')
    return {...p,...nativeDepositionSpeeds};
  return p;
});
const resolvedDeposition=resolve(nativeSpeedProfiles,selection);
for(const [key,value] of Object.entries(nativeDepositionSpeeds)){
  assert.equal(resolvedDeposition.process.settings[key],value);
  assert.ok(!resolvedDeposition.process.unsupported.includes(key));
  const inherited=resolve(nativeSpeedProfiles.map(p=>{
    if(p.name!=='0.16mm Fine @TestPrinter')return p;
    const copy={...p};delete copy[key];return copy;
  }),selection);
  const common={sparse_infill_speed:'55',internal_solid_infill_speed:'48',
    top_surface_speed:'26',gap_infill_speed:'24'};
  assert.equal(inherited.process.settings[key],common[key],
    key+' must be inherited independently');
  for(const bad of ['50%','0','801',['50','60'],null,'fast']){
    const modified=nativeSpeedProfiles.map(p=>p.name==='0.16mm Fine @TestPrinter'
      ? {...p,[key]:bad}:p);
    assert.throws(()=>resolve(modified,selection),
      /Invalid|Multi-extruder|test limits/,key+' must reject '+String(bad));
  }
}
for(const key of Object.keys(nativeDepositionSpeeds))
  assert.equal(resolve(profiles,selection).process.settings[key],undefined);
console.log('PASS: pinned v2.5.0 four deposition speed fields; independent overrides/inheritance, relative/invalid values rejected');
console.log('PASS: inherited, bounded absolute mm/s process speeds and fail-closed percentage/array rejection');
console.log('PASS: real process field names top/bottom shell counts inherit and validate independently');

console.log('PASS: exact filament extruder variant maps multi-value volumetric cap; no variant keeps unsupported');
console.log('PASS: native single-filament flow ratio inherited/overridden as vector; invalid inputs rejected');
console.log('PASS: separate inherited native first-layer nozzle temperature vector and bounds');
console.log('PASS: explicit inherited steady and first-layer hot plate temperatures, native vector shape, fail-closed validation');
console.log('PASS: Orca-style three-domain inheritance, compatibility and unsupported option reporting');

// The actual Orca process fields are native string enums, never a percentage
// or an invented boolean. Child overrides replace inherited values.
const gapEnumProfiles=profiles.map(p=>{
  if(p.name==="fdm_process_common")
    return {...p,wall_generator:"arachne",gap_fill_target:"topbottom"};
  if(p.name==="0.16mm Fine @TestPrinter")
    return {...p,wall_generator:"classic",gap_fill_target:"everywhere"};
  return p;
});
const gapEnumSelection=resolve(gapEnumProfiles,selection);
assert.equal(gapEnumSelection.process.settings.wall_generator,"classic");
assert.equal(gapEnumSelection.process.settings.gap_fill_target,"everywhere");
for(const key of ["wall_generator","gap_fill_target"])
  assert.ok(!gapEnumSelection.process.unsupported.includes(key));
const inheritedEnums=resolve(gapEnumProfiles.map(p=>{
  if(p.name!=="0.16mm Fine @TestPrinter")return p;
  const child={...p};
  delete child.wall_generator;
  delete child.gap_fill_target;
  return child;
}),selection);
assert.equal(inheritedEnums.process.settings.wall_generator,"arachne");
assert.equal(inheritedEnums.process.settings.gap_fill_target,"topbottom");
for(const [key,bad] of [
  ["wall_generator",["Classic","auto",["classic"],null,0]],
  ["gap_fill_target",["top/bottom","all",["everywhere"],null,0]],
]) for(const value of bad) {
  assert.throws(()=>resolve(gapEnumProfiles.map(p=>
    p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:value}:p),selection),
    /Invalid native process enum/);
}
// The actual pinned Creality process inheritance uses crosshatch in common
// and grid in the CR-10 0.20mm child. Exercise exact override precedence
// separately from numeric density (which retains percent syntax).
const fillBase=profiles.map(p=>p.name==="fdm_process_common"
  ? {...p,sparse_infill_pattern:"crosshatch"} : p);
const fillChild=fillBase.map(p=>p.name==="0.16mm Fine @TestPrinter"
  ? {...p,sparse_infill_pattern:"grid"} : p);
assert.equal(resolve(fillBase,selection).process.settings.sparse_infill_pattern,"crosshatch");
assert.equal(resolve(fillChild,selection).process.settings.sparse_infill_pattern,"grid");
assert.ok(!resolve(fillChild,selection).process.unsupported.includes("sparse_infill_pattern"));
for(const bad of ["Grid","gyroid","",["grid"],null,0]){
  assert.throws(()=>resolve(fillBase.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,sparse_infill_pattern:bad} : p),selection),/Invalid native process enum/);
}
// Native internal solid infill pattern is distinct from sparse infill. The
// pinned CR-10 0.20mm child selects monotonic; never default it by inference.
const solidPatternProfiles=fillChild.map(p=>p.name==="0.16mm Fine @TestPrinter"
  ? {...p,internal_solid_infill_pattern:"monotonic"}:p);
const solidPattern=resolve(solidPatternProfiles,selection).process;
assert.equal(solidPattern.settings.internal_solid_infill_pattern,"monotonic");
assert.equal(solidPattern.settings.sparse_infill_pattern,"grid");
assert.ok(!solidPattern.unsupported.includes("internal_solid_infill_pattern"));
assert.equal(resolve(fillChild,selection).process.settings.internal_solid_infill_pattern,undefined);
// PrintConfig.cpp at the pinned native commit explicitly enumerates
// rectilinear as another valid internal solid pattern, not as sparse fill.
const solidRectilinear=resolve(solidPatternProfiles.map(p=>
  p.name==="0.16mm Fine @TestPrinter"
    ? {...p,internal_solid_infill_pattern:"rectilinear"}:p),selection).process;
assert.equal(solidRectilinear.settings.internal_solid_infill_pattern,"rectilinear");
assert.equal(solidRectilinear.settings.sparse_infill_pattern,"grid");
for(const bad of ["Monotonic","grid","zig-zag","",["monotonic"],null,0]) {
  assert.throws(()=>resolve(fillChild.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,internal_solid_infill_pattern:bad}:p),selection),/Invalid native process enum/);
}
console.log("PASS: source-pinned native monotonic/rectilinear internal solid enums are independent and fail-closed");
console.log("PASS: source-pinned crosshatch -> grid infill-pattern inheritance and strict enums");
console.log("PASS: inherited native process wall-generator and gap-fill enums reach restricted adapter; invalid forms rejected");

const topWidthRecords=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,line_width:'0.45',top_surface_line_width:'0.4'} :
  rec.name==='0.16mm Fine @TestPrinter' ? {...rec,top_surface_line_width:'0.42'}:rec);
const topWidth=resolve(topWidthRecords,selection).process;
assert.equal(topWidth.settings.top_surface_line_width,'0.42');
assert.equal(topWidth.settings.line_width,'0.45');
assert.ok(!topWidth.unsupported.includes('top_surface_line_width'));
const topInherited=topWidthRecords.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const copy={...rec};delete copy.top_surface_line_width;return copy;
});
assert.equal(resolve(topInherited,selection).process.settings.top_surface_line_width,'0.4');
assert.equal(resolve(topWidthRecords.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,top_surface_line_width:['0.42']}:rec),selection).process.settings.top_surface_line_width,'0.42');
for(const bad of ['105%',0,'2.01',['0.42','0.5'],null,'auto']){
  assert.throws(()=>resolve(topWidthRecords.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,top_surface_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.top_surface_line_width,undefined);
console.log('PASS: top-surface width inheritance, independent override and safety bounds');

// Source-pinned internal solid infill width uses a separate native field.
// The parent, child and missing-key paths must preserve its identity.
const solidWidthProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,line_width:'0.42',sparse_infill_line_width:'0.45',
      top_surface_line_width:'0.4',internal_solid_infill_line_width:'0.4'} :
    rec.name==='0.16mm Fine @TestPrinter'
      ? {...rec,internal_solid_infill_line_width:'0.45'}:rec);
const solidWidth=resolve(solidWidthProfiles,selection).process;
assert.equal(solidWidth.settings.internal_solid_infill_line_width,'0.45');
assert.equal(solidWidth.settings.line_width,'0.42');
assert.equal(solidWidth.settings.sparse_infill_line_width,'0.45');
assert.equal(solidWidth.settings.top_surface_line_width,'0.4');
assert.ok(!solidWidth.unsupported.includes('internal_solid_infill_line_width'));
const inheritedSolid=solidWidthProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.internal_solid_infill_line_width;return child;
});
assert.equal(resolve(inheritedSolid,selection).process.settings.internal_solid_infill_line_width,'0.4');
assert.equal(resolve(solidWidthProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,internal_solid_infill_line_width:['0.45']}:rec),selection)
  .process.settings.internal_solid_infill_line_width,'0.45');
for(const bad of ['105%',0,'2.01',['0.45','0.5'],null,'auto']){
  assert.throws(()=>resolve(solidWidthProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,internal_solid_infill_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.internal_solid_infill_line_width,undefined);
console.log('PASS: internal-solid width inheritance and child override, one-nozzle normalization and fail-closed bounds');

// Native initial-layer width is a separate process field and must honor
// parent/child precedence instead of inheriting generic line_width.
const firstWidthRecords=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,line_width:'0.42',initial_layer_line_width:'0.42'}:
  rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_line_width:'0.5'}:rec);
const firstWidth=resolve(firstWidthRecords,selection).process;
assert.equal(firstWidth.settings.initial_layer_line_width,'0.5');
assert.equal(firstWidth.settings.line_width,'0.42');
assert.ok(!firstWidth.unsupported.includes('initial_layer_line_width'));
const firstInherited=firstWidthRecords.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.initial_layer_line_width;return child;
});
assert.equal(resolve(firstInherited,selection).process.settings.initial_layer_line_width,'0.42');
assert.equal(resolve(firstWidthRecords.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,initial_layer_line_width:['0.5']}:rec),selection)
  .process.settings.initial_layer_line_width,'0.5');
for(const bad of ['110%',0,'2.01',['0.5','0.6'],null,'auto']){
  assert.throws(()=>resolve(firstWidthRecords.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_line_width:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.initial_layer_line_width,undefined);
console.log('PASS: pinned first-layer width inherits independently, normalizes one slot and rejects invalid formats');

// First-layer perimeter speed must inherit independently from the native
// process chain; no fabricated defaults, percentage or multi-tool coercion.
const firstSpeedProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,initial_layer_speed:'20',outer_wall_speed:'30'}:
  rec.name==='0.16mm Fine @TestPrinter' ? {...rec,initial_layer_speed:'15'}:rec);
const firstSpeed=resolve(firstSpeedProfiles,selection).process;
assert.equal(firstSpeed.settings.initial_layer_speed,'15');
assert.equal(firstSpeed.settings.outer_wall_speed,'30');
assert.ok(!firstSpeed.unsupported.includes('initial_layer_speed'));
const inheritedSpeed=firstSpeedProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.initial_layer_speed;return child;
});
assert.equal(resolve(inheritedSpeed,selection).process.settings.initial_layer_speed,'20');
assert.equal(resolve(firstSpeedProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,initial_layer_speed:['15']}:rec),selection).process.settings.initial_layer_speed,'15');
for(const bad of ['50%',0,'801',['15','20'],null,'auto']){
  assert.throws(()=>resolve(firstSpeedProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_speed:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.initial_layer_speed,undefined);
console.log('PASS: first-layer speed inheritance, single-nozzle normalization and strict input limits');

// The pinned CR-10 first-layer infill speed overrides independently of
// first-layer perimeter speed and is never inferred when absent.
const firstInfillProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,initial_layer_speed:'20',initial_layer_infill_speed:'25'}:
  rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_speed:'15',initial_layer_infill_speed:'20'}:rec);
const firstInfill=resolve(firstInfillProfiles,selection).process;
assert.equal(firstInfill.settings.initial_layer_speed,'15');
assert.equal(firstInfill.settings.initial_layer_infill_speed,'20');
assert.ok(!firstInfill.unsupported.includes('initial_layer_infill_speed'));
const inheritedFirstInfill=firstInfillProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.initial_layer_infill_speed;return child;
});
assert.equal(resolve(inheritedFirstInfill,selection).process.settings.initial_layer_infill_speed,'25');
assert.equal(resolve(firstInfillProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,initial_layer_infill_speed:['20']}:rec),selection)
  .process.settings.initial_layer_infill_speed,'20');
for(const bad of ['50%',0,'801',['20','30'],null,'auto']){
  assert.throws(()=>resolve(firstInfillProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_infill_speed:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
}
assert.equal(result.process.settings.initial_layer_infill_speed,undefined);
console.log('PASS: independent first-layer infill speed parent/child, one slot and strict bounds');

// Support width, body speed and interface speed must be independently inherited,
// with no synthetic defaults for missing native process settings.
const supportKeys=['support_line_width','support_speed','support_interface_speed'];
const supportDefaults={support_line_width:'0.42',support_speed:'40',support_interface_speed:'80'};
const supportOverrides={support_line_width:'0.4',support_speed:'30',support_interface_speed:'25'};
const supportProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,...supportDefaults}:rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,...supportOverrides}:rec);
const supportResult=resolve(supportProfiles,selection).process;
for(const key of supportKeys) {
  assert.equal(supportResult.settings[key],supportOverrides[key]);
  assert.ok(!supportResult.unsupported.includes(key));
  const inherited=supportProfiles.map(rec=>{
    if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
    const child={...rec};delete child[key];return child;
  });
  assert.equal(resolve(inherited,selection).process.settings[key],supportDefaults[key]);
  assert.equal(resolve(supportProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,[key]:[supportOverrides[key]]}:rec),selection).process.settings[key],
    supportOverrides[key]);
  for(const bad of ['50%',0,key==='support_line_width'?2.01:801,
    ['20','30'],null,'auto'])
    assert.throws(()=>resolve(supportProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
      ? {...rec,[key]:bad}:rec),selection),/Invalid|Multi-extruder|test limits/);
  assert.equal(result.process.settings[key],undefined,'No fabricated '+key);
}
console.log('PASS: bounded independent source-pinned support profile inheritance and vector rejection');


// CR-10 v2.5.0 style skirt count must inherit and override independently.
const skirtProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,skirt_loops:'1'} : rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_loops:'2'} : rec);
assert.equal(resolve(skirtProfiles,selection).process.settings.skirt_loops,'2');
assert.equal(resolve(skirtProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.skirt_loops;return child;
}),selection).process.settings.skirt_loops,'1');
assert.equal(resolve(skirtProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,skirt_loops:['2']} : rec),selection).process.settings.skirt_loops,'2');
for(const bad of ['2%',2.5,-1,11,'auto',['2','3'],null]) {
  assert.throws(()=>resolve(skirtProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_loops:bad}:rec),selection),/Invalid|Multi-extruder|test limits/);
}
assert.ok(!resolve(skirtProfiles,selection).process.unsupported.includes('skirt_loops'));
console.log('PASS: native skirt_loops selection, inheritance and bounded integer validation');

// Native coFloat skirt_distance (0..60 mm) inherits independently of skirt_loops.
const skirtDistanceProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,skirt_distance:'2'} : rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_distance:'8.5'} : rec);
assert.equal(resolve(skirtDistanceProfiles,selection).process.settings.skirt_distance,'8.5');
assert.equal(resolve(skirtDistanceProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.skirt_distance;return child;
}),selection).process.settings.skirt_distance,'2');
for(const value of ['0','60']) {
  assert.equal(resolve(skirtDistanceProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_distance:value}:rec),selection).process.settings.skirt_distance,value);
}
for(const bad of ['2%',-1,60.01,['2','3'],null,'auto']) {
  assert.throws(()=>resolve(skirtDistanceProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_distance:bad}:rec),selection),/Invalid|Multi-extruder|test limits/);
}
assert.ok(!resolve(skirtDistanceProfiles,selection).process.unsupported.includes('skirt_distance'));
console.log('PASS: native skirt_distance inheritance, bounded floating-point and invalid input rejection');

// Three-level native skirt height must override/inherit independently of
// skirt loops or distance without inventing a missing default.
const skirtHeightProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,skirt_height:'2'} : rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_height:'3'} : rec);
assert.equal(resolve(skirtHeightProfiles,selection).process.settings.skirt_height,'3');
assert.equal(resolve(skirtHeightProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.skirt_height;return child;
}),selection).process.settings.skirt_height,'2');
assert.equal(resolve(skirtHeightProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,skirt_height:['3']}:rec),selection).process.settings.skirt_height,'3');
for (const bad of ['0',21,2.5,'2%',['2','3'],null])
  assert.throws(()=>resolve(skirtHeightProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_height:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/);
assert.ok(!resolve(skirtHeightProfiles,selection).process.unsupported.includes('skirt_height'));
assert.equal(result.process.settings.skirt_height,undefined);
console.log('PASS: source-pinned skirt_height inherits as an independent bounded integer');

// The source-pinned child overrides an ancestor's independent coFloat skirt
// speed; absence must not fabricate one from travel or perimeter speed.
const skirtSpeedProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,skirt_speed:'50'} : rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_speed:'20'} : rec);
const skirtSpeedResolved=resolve(skirtSpeedProfiles,selection);
assert.equal(skirtSpeedResolved.process.settings.skirt_speed,'20');
assert.ok(!skirtSpeedResolved.process.unsupported.includes('skirt_speed'));
assert.equal(resolve(skirtSpeedProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.skirt_speed;return child;
}),selection).process.settings.skirt_speed,'50');
assert.equal(resolve(skirtSpeedProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,skirt_speed:['20']}:rec),selection).process.settings.skirt_speed,'20');
for(const bad of ['-1','301','20%',null,'auto',['20','30']])
  assert.throws(()=>resolve(skirtSpeedProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,skirt_speed:bad}:rec),selection),/Invalid|Multi-extruder|test limits/);
assert.equal(result.process.settings.skirt_speed,undefined);
console.log('PASS: source-pinned independent skirt_speed inheritance and strict mm/s bounds');

// Native CR-10 v2.5.0 process has infill_direction=45 degrees. A child may
// override the angle, or inherit it without fabricating missing defaults.
const directionProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,infill_direction:'45'} : rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,infill_direction:'30'} : rec);
const directionResolved=resolve(directionProfiles,selection);
assert.equal(directionResolved.process.settings.infill_direction,'30');
assert.ok(!directionResolved.process.unsupported.includes('infill_direction'));
assert.equal(resolve(directionProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.infill_direction;return child;
}),selection).process.settings.infill_direction,'45');
assert.equal(resolve(directionProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
  ? {...rec,infill_direction:['30']}:rec),selection).process.settings.infill_direction,'30');
for(const bad of [-1,'360.01','45%',null,'auto',['30','45']])
  assert.throws(()=>resolve(directionProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,infill_direction:bad}:rec),selection),/Invalid|Multi-extruder|test limits/);
assert.equal(result.process.settings.infill_direction,undefined);
console.log('PASS: bounded native infill_direction inheritance, angle and bad input rejection');

// Pinned CR-10 child uses ensure_all independently of shell layer counts.
// The source-pinned native PrintConfig.cpp defines exactly four wire tokens.
const guardedProcess=profiles.map(p=>p.name==='fdm_process_common'
  ? {...p,ensure_vertical_shell_thickness:'ensure_moderate'} :
    p.name==='0.16mm Fine @TestPrinter'
      ? {...p,ensure_vertical_shell_thickness:'ensure_all'} : p);
const guardedResolved=resolve(guardedProcess,selection).process;
assert.equal(guardedResolved.settings.ensure_vertical_shell_thickness,'ensure_all');
assert.ok(!guardedResolved.unsupported.includes('ensure_vertical_shell_thickness'));
assert.equal(resolve(guardedProcess.map(p=>{
  if(p.name!=='0.16mm Fine @TestPrinter')return p;
  const rec={...p};delete rec.ensure_vertical_shell_thickness;return rec;
}),selection).process.settings.ensure_vertical_shell_thickness,'ensure_moderate');
assert.equal(resolve(profiles,selection).process.settings.ensure_vertical_shell_thickness,undefined);
for(const mode of ['none','ensure_critical_only','ensure_moderate','ensure_all'])
  assert.equal(resolve(guardedProcess.map(p=>p.name==='0.16mm Fine @TestPrinter'
    ? {...p,ensure_vertical_shell_thickness:mode}:p),selection)
    .process.settings.ensure_vertical_shell_thickness,mode);
for(const bad of ['all','critical only','1','0','',null,true,0,
  ['ensure_all'],['ensure_all','none'],{}])
  assert.throws(()=>resolve(guardedProcess.map(p=>p.name==='0.16mm Fine @TestPrinter'
    ? {...p,ensure_vertical_shell_thickness:bad}:p),selection),
    /Invalid native process enum/,'Invalid native vertical-shell enum must fail closed');
console.log('PASS: vertical shell enum native inheritance, wire values and invalid rejection');

// Real Orca schema has separate minimum shell thicknesses (mm), which
// override zero or absent ancestors independently of shell layer counts.
const shellThicknessParents=profiles.map(p=>p.name==='fdm_process_common'
  ? {...p,top_shell_thickness:'0.6',bottom_shell_thickness:'0.4'} :
    p.name==='0.16mm Fine @TestPrinter'
      ? {...p,top_shell_thickness:'0.8',bottom_shell_thickness:'0'} : p);
const thickResolved=resolve(shellThicknessParents,selection).process;
assert.equal(thickResolved.settings.top_shell_thickness,'0.8');
assert.equal(thickResolved.settings.bottom_shell_thickness,'0');
assert.equal(thickResolved.settings.wall_loops,'2');
assert.ok(!thickResolved.unsupported.includes('top_shell_thickness'));
assert.ok(!thickResolved.unsupported.includes('bottom_shell_thickness'));
const inheritedThickness=resolve(shellThicknessParents.map(p=>{
  if(p.name!=='0.16mm Fine @TestPrinter')return p;
  const child={...p};delete child.top_shell_thickness;
  delete child.bottom_shell_thickness;return child;
}),selection).process;
assert.equal(inheritedThickness.settings.top_shell_thickness,'0.6');
assert.equal(inheritedThickness.settings.bottom_shell_thickness,'0.4');
for(const key of ['top_shell_thickness','bottom_shell_thickness']) {
  assert.equal(resolve(shellThicknessParents.map(p=>p.name==='0.16mm Fine @TestPrinter'
    ? {...p,[key]:['0.8']}:p),selection).process.settings[key],'0.8');
  for(const bad of ['1.2%','-1','5.01',['0.8','1.2'],null,'auto'])
    assert.throws(()=>resolve(shellThicknessParents.map(p=>
      p.name==='0.16mm Fine @TestPrinter'?{...p,[key]:bad}:p),selection),
      /Invalid|Multi-extruder|test limits/);
}
assert.equal(resolve(profiles,selection).process.settings.top_shell_thickness,undefined);
console.log('PASS: source native top/bottom shell thickness, inheritance, zero-disable, one-slot bounds');

// Official v2.5.0 CR-10 inherits top skin monotonicline from Creality common,
// then overrides it to monotonic in its 0.20mm child. Bottom is independent.
const skinRecords=[
  {type:"process",name:"Skin Base",top_surface_pattern:"monotonicline",bottom_surface_pattern:"monotonic"},
  {type:"process",name:"Skin Child",inherits:"Skin Base",top_surface_pattern:"monotonic"}
];
const skinResolved=resolveOrcaProfileFamily(skinRecords,"process","Skin Child");
assert.equal(skinResolved.settings.top_surface_pattern,"monotonic");
assert.equal(skinResolved.settings.bottom_surface_pattern,"monotonic");
assert.ok(!skinResolved.unsupported.includes("top_surface_pattern"));
assert.ok(!skinResolved.unsupported.includes("bottom_surface_pattern"));
const skinBase=resolveOrcaProfileFamily(skinRecords,"process","Skin Base");
assert.equal(skinBase.settings.top_surface_pattern,"monotonicline");
const skinRect=resolveOrcaProfileFamily([
  {...skinRecords[0],bottom_surface_pattern:"rectilinear"},skinRecords[1]
],"process","Skin Child");
assert.equal(skinRect.settings.bottom_surface_pattern,"rectilinear");
assert.equal(skinRect.settings.top_surface_pattern,"monotonic");
for(const key of ["top_surface_pattern","bottom_surface_pattern"]){
  for(const bad of ["Concentric","",["monotonic"],null,123,"__proto__"])
    assert.throws(()=>resolveOrcaProfileFamily([
      {type:"process",name:"Bad Skin",[key]:bad}
    ],"process","Bad Skin"),/native process enum/,key+" rejects "+String(bad));
}
console.log("PASS: independent top/bottom surface pattern inheritance and fail-closed native enums");

// Pinned v2.5.0 first-layer travel is a native coFloatOrPercent, not mm/s.
// Validate both child precedence and parent inheritance without changing units.
const relativeTravelProfiles=profiles.map(rec=>rec.name==='fdm_process_common'
  ? {...rec,travel_speed:'200',initial_layer_travel_speed:'125%'}
  :rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_travel_speed:['50%']}:rec);
assert.equal(resolve(relativeTravelProfiles,selection).process.settings.initial_layer_travel_speed,'50%');
const travelInherited=relativeTravelProfiles.map(rec=>{
  if(rec.name!=='0.16mm Fine @TestPrinter')return rec;
  const child={...rec};delete child.initial_layer_travel_speed;return child;
});
assert.equal(resolve(travelInherited,selection).process.settings.initial_layer_travel_speed,'125%');
assert.equal(resolve(relativeTravelProfiles,selection).process.settings.travel_speed,'200');
for(const bad of ['0%','201%','50%%','auto',null,0,1501,['50%','60%'],{},'50% G28'])
  assert.throws(()=>resolve(relativeTravelProfiles.map(rec=>rec.name==='0.16mm Fine @TestPrinter'
    ? {...rec,initial_layer_travel_speed:bad}:rec),selection),
    /Invalid|Multi-extruder|test limits/,String(bad));
console.log('PASS: native first-layer travel percent is preserved with single-slot inheritance and invalid values rejected');

const overlapProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,infill_wall_overlap:"25%"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,infill_wall_overlap:"30%"} : rec);
const overlap=resolve(overlapProfiles,selection).process;
assert.equal(overlap.settings.infill_wall_overlap,"30%");
assert.ok(!overlap.unsupported.includes("infill_wall_overlap"));
assert.equal(resolve(overlapProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child.infill_wall_overlap;return child;
}),selection).process.settings.infill_wall_overlap,"25%");
assert.equal(result.process.settings.infill_wall_overlap,undefined);
for(const bad of [30,"30",["30%"],null,"-1%","101%","30% G28"])
  assert.throws(()=>resolve(overlapProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,infill_wall_overlap:bad}:rec),selection),/Invalid|safe test range/);
console.log("PASS: native infill/wall overlap percent inheritance and rejection");

const areaProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,minimum_sparse_infill_area:"15"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,minimum_sparse_infill_area:"10"} : rec);
const area=resolve(areaProfiles,selection).process;
assert.equal(area.settings.minimum_sparse_infill_area,"10");
assert.ok(!area.unsupported.includes("minimum_sparse_infill_area"));
assert.equal(resolve(areaProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child.minimum_sparse_infill_area;return child;
}),selection).process.settings.minimum_sparse_infill_area,"15");
assert.equal(result.process.settings.minimum_sparse_infill_area,undefined);
for(const bad of [-1,10000.01,"10%",["10"],null,true])
  assert.throws(()=>resolve(areaProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,minimum_sparse_infill_area:bad}:rec),selection),/Invalid|safe test range/);
console.log("PASS: native minimum sparse-infill area inheritance and rejection");

const anchorProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,infill_anchor:"100%",infill_anchor_max:"10"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,infill_anchor:"400%",infill_anchor_max:"20"} : rec);
const anchor=resolve(anchorProfiles,selection).process;
for(const [key,childValue,parentValue] of [["infill_anchor","400%","100%"],["infill_anchor_max","20","10"]]){
  assert.equal(anchor.settings[key],childValue);
  assert.ok(!anchor.unsupported.includes(key));
  assert.equal(resolve(anchorProfiles.map(rec=>{
    if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
    const child={...rec};delete child[key];return child;
  }),selection).process.settings[key],parentValue);
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [-1,"1001%","20mm",["20"],null,true])
    assert.throws(()=>resolve(anchorProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
      ? {...rec,[key]:bad}:rec),selection),/Invalid|safe test range/);
}
console.log("PASS: native infill anchor lengths independently inherit without unit conversion");

const combinationProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,infill_combination:"1"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,infill_combination:"0"} : rec);
const combination=resolve(combinationProfiles,selection).process;
assert.equal(combination.settings.infill_combination,"0");
assert.ok(!combination.unsupported.includes("infill_combination"));
assert.equal(resolve(combinationProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child.infill_combination;return child;
}),selection).process.settings.infill_combination,"1");
assert.equal(result.process.settings.infill_combination,undefined);
for(const bad of [0,1,true,"2","true",["1"],null])
  assert.throws(()=>resolve(combinationProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,infill_combination:bad}:rec),selection),/Invalid native process enum/);
console.log("PASS: explicit disabled child overrides enabled inherited infill combination");

const combinationCapKey="infill_combination_max_layer_height";
const capProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,[combinationCapKey]:"100%"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[combinationCapKey]:"0.20"} : rec);
const capResult=resolve(capProfiles,selection).process;
assert.equal(capResult.settings[combinationCapKey],"0.2");
assert.ok(!capResult.unsupported.includes(combinationCapKey));
assert.equal(resolve(capProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child[combinationCapKey];return child;
}),selection).process.settings[combinationCapKey],"100%");
assert.equal(result.process.settings[combinationCapKey],undefined);
for(const bad of [-1,"101%",["50%"],null,true])
  assert.throws(()=>resolve(capProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[combinationCapKey]:bad}:rec),selection),/Invalid|safe test range/);
console.log("PASS: independent combination height cap inheritance and missing-value preservation");

const bottomFlowKey="bottom_solid_infill_flow_ratio";
const bottomFlowProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,[bottomFlowKey]:"1"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[bottomFlowKey]:"0.75"} : rec);
const bottomFlow=resolve(bottomFlowProfiles,selection).process;
assert.equal(bottomFlow.settings[bottomFlowKey],"0.75");
assert.ok(!bottomFlow.unsupported.includes(bottomFlowKey));
assert.equal(resolve(bottomFlowProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child[bottomFlowKey];return child;
}),selection).process.settings[bottomFlowKey],"1");
assert.equal(result.process.settings[bottomFlowKey],undefined);
for(const bad of [0,-1,"75%",["1"],null,true])
  assert.throws(()=>resolve(bottomFlowProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[bottomFlowKey]:bad}:rec),selection),/Invalid|safe test range/);
console.log("PASS: independent bottom surface flow inheritance and absence preservation");

const topFlowKey="top_solid_infill_flow_ratio";
const topFlowProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,[topFlowKey]:"1"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[topFlowKey]:["0.75"]} : rec);
const topFlow=resolve(topFlowProfiles,selection).process;
assert.deepEqual(topFlow.settings[topFlowKey],["0.75"]);
assert.ok(!topFlow.unsupported.includes(topFlowKey));
assert.deepEqual(resolve(topFlowProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child[topFlowKey];return child;
}),selection).process.settings[topFlowKey],["1"]);
assert.equal(result.process.settings[topFlowKey],undefined);
for(const bad of [0,"75%",["1","0.75"],null,["nil"],[null],true])
  assert.throws(()=>resolve(topFlowProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,[topFlowKey]:bad}:rec),selection),/Invalid|safe test range/);
console.log("PASS: independent one-slot top flow inheritance and absence preservation");

const thinWallProfiles=profiles.map(rec=>rec.name==="fdm_process_common"
  ? {...rec,detect_thin_wall:"0"} : rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,detect_thin_wall:"1",wall_generator:"classic"} : rec);
const thinWall=resolve(thinWallProfiles,selection).process;
assert.equal(thinWall.settings.detect_thin_wall,"1");
assert.equal(thinWall.settings.wall_generator,"classic");
assert.ok(!thinWall.unsupported.includes("detect_thin_wall"));
assert.equal(resolve(thinWallProfiles.map(rec=>{
  if(rec.name!=="0.16mm Fine @TestPrinter")return rec;
  const child={...rec};delete child.detect_thin_wall;return child;
}),selection).process.settings.detect_thin_wall,"0");
assert.equal(result.process.settings.detect_thin_wall,undefined);
for(const bad of [0,1,true,"2","true",["1"],null])
  assert.throws(()=>resolve(thinWallProfiles.map(rec=>rec.name==="0.16mm Fine @TestPrinter"
    ? {...rec,detect_thin_wall:bad}:rec),selection),/Invalid native process enum/);
console.log("PASS: classic thin-wall child precedence and absence preservation");

const orderProfiles=profiles.map(p=>p.name==="fdm_process_common"
  ? {...p,wall_sequence:"inner wall/outer wall"} : p.name==="0.16mm Fine @TestPrinter"
    ? {...p,wall_sequence:"outer wall/inner wall"} : p);
const wallOrderResolved=resolve(orderProfiles,selection).process;
assert.equal(wallOrderResolved.settings.wall_sequence,"outer wall/inner wall");
assert.ok(!wallOrderResolved.unsupported.includes("wall_sequence"));
assert.equal(resolve(orderProfiles.map(p=>{
  if(p.name!=="0.16mm Fine @TestPrinter")return p;
  const child={...p};delete child.wall_sequence;return child;
}),selection).process.settings.wall_sequence,"inner wall/outer wall");
assert.equal(resolve(orderProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
  ? {...p,wall_sequence:"inner-outer-inner wall"}:p),selection).process.settings.wall_sequence,"inner-outer-inner wall");
assert.equal(result.process.settings.wall_sequence,undefined);
for(const bad of ["Inner/Outer","inner wall/outer wall/infill",0,true,null,["outer wall/inner wall"]])
  assert.throws(()=>resolve(orderProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,wall_sequence:bad}:p),selection),/Invalid native process enum/);
console.log("PASS: wall order inheritance, explicit child and absence preservation");

for(const key of ["only_one_wall_top","only_one_wall_first_layer"]){
  const surfaceProfiles=profiles.map(p=>p.name==="fdm_process_common"
    ? {...p,[key]:"0"} : p.name==="0.16mm Fine @TestPrinter" ? {...p,[key]:"1"} : p);
  const surface=resolve(surfaceProfiles,selection).process;
  assert.equal(surface.settings[key],"1");
  assert.ok(!surface.unsupported.includes(key));
  assert.equal(resolve(surfaceProfiles.map(p=>{
    if(p.name!=="0.16mm Fine @TestPrinter")return p;
    const child={...p};delete child[key];return child;
  }),selection).process.settings[key],"0");
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [0,true,"2",["1"],null])
    assert.throws(()=>resolve(surfaceProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
      ? {...p,[key]:bad}:p),selection),/Invalid native process enum/);
}
console.log("PASS: single-wall surface toggle inheritance and absence");

const seamProfiles=profiles.map(p=>p.name==="fdm_process_common"
  ? {...p,seam_position:"nearest"}:p.name==="0.16mm Fine @TestPrinter"
    ? {...p,seam_position:"aligned"}:p);
const seamResolved=resolve(seamProfiles,selection).process;
assert.equal(seamResolved.settings.seam_position,"aligned");
assert.ok(!seamResolved.unsupported.includes("seam_position"));
assert.equal(resolve(seamProfiles.map(p=>{
  if(p.name!=="0.16mm Fine @TestPrinter")return p;
  const child={...p};delete child.seam_position;return child;
}),selection).process.settings.seam_position,"nearest");
assert.equal(result.process.settings.seam_position,undefined);
for(const bad of ["Aligned",0,true,null,["aligned"]])
  assert.throws(()=>resolve(seamProfiles.map(p=>p.name==="0.16mm Fine @TestPrinter"
    ? {...p,seam_position:bad}:p),selection),/Invalid native process enum/);
console.log("PASS: seam-position inheritance, override and absence");

{
  const parent={retraction_length:["5"],retraction_speed:["60"],deretraction_speed:["40"],retraction_minimum_travel:["2"],z_hop:["0.4"],travel_slope:["3"]};
  const child={retraction_length:"0.8",retraction_speed:"40",deretraction_speed:"0",retraction_minimum_travel:"0",z_hop:"0",travel_slope:"90"};
  const withRetraction=profiles.map(p=>p.name==="base printer"?{...p,...parent}:
    p.name===selection.machine?{...p,...child}:p);
  const machine=resolve(withRetraction,selection).machine;
  for(const [key,value] of Object.entries(child)){
    assert.deepEqual(machine.settings[key],[value]);
    assert.ok(!machine.unsupported.includes(key));
    assert.equal(result.machine.settings[key],undefined);
    const inherited=withRetraction.map(p=>{
      if(p.name!==selection.machine)return p;
      const record={...p};delete record[key];return record;
    });
    assert.deepEqual(resolve(inherited,selection).machine.settings[key],parent[key]);
    for(const bad of [[],["1","2"],"1%","1,2",null,true,{},["nil"],"-1","101"]){
      assert.throws(()=>resolve(withRetraction.map(p=>p.name===selection.machine
        ? {...p,[key]:bad}:p),selection),/Multi-extruder|Invalid|out of test limits/);
    }
  }
  assert.throws(()=>resolve(withRetraction.map(p=>p.name===selection.machine
    ? {...p,retraction_speed:"0"}:p),selection),/out of test limits/);
  assert.throws(()=>resolve(withRetraction.map(p=>p.name===selection.machine
    ? {...p,z_hop:"5.01"}:p),selection),/out of test limits/);
  assert.deepEqual(resolve(withRetraction.map(p=>p.name===selection.machine
    ? {...p,z_hop:"5"}:p),selection).machine.settings.z_hop,["5"]);
}
console.log("PASS: bounded machine retraction inheritance, one-slot vectors and absence");

{
  const withMode=profiles.map(p=>p.name==="base printer"?{...p,z_hop_types:["Normal Lift"]}:p);
  assert.deepEqual(resolve(withMode,selection).machine.settings.z_hop_types,["Normal Lift"]);
  assert.equal(result.machine.settings.z_hop_types,undefined);
  for(const mode of ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift"]){
    for(const value of [mode,[mode]]){
      const machine=resolve(withMode.map(p=>p.name===selection.machine?{...p,z_hop_types:value}:p),selection).machine;
      assert.deepEqual(machine.settings.z_hop_types,[mode]);
      assert.ok(!machine.unsupported.includes("z_hop_types"));
    }
  }
  for(const bad of [[],["Auto Lift","Normal Lift"],"Auto","auto lift"," Auto Lift",null,1,true,{},["nil"]])
    assert.throws(()=>resolve(withMode.map(p=>p.name===selection.machine?{...p,z_hop_types:bad}:p),selection),/Invalid single-tool native Z-hop type/);
  for(const bad of ["0","90.01"])
    assert.throws(()=>resolve(withMode.map(p=>p.name===selection.machine?{...p,travel_slope:bad}:p),selection),/out of test limits/);
}
console.log("PASS: exact native Z-hop enum tokens and bounded traveling angle");

{
  const gates={retract_lift_above:["5"],retract_lift_below:["10"]};
  const inherited=profiles.map(p=>p.name==="base printer"?{...p,...gates}:p);
  for(const [key,value] of Object.entries(gates)){
    assert.equal(result.machine.settings[key],undefined);
    assert.deepEqual(resolve(inherited,selection).machine.settings[key],value);
    const child=value=>inherited.map(p=>p.name===selection.machine?{...p,[key]:value}:p);
    for(const valid of ["0",["0"],"1000"]){
      const m=resolve(child(valid),selection).machine;
      assert.deepEqual(m.settings[key],[Array.isArray(valid)?valid[0]:valid]);
      assert.ok(!m.unsupported.includes(key));
    }
    for(const bad of [[],["1","2"],"1%","-1","1000.01",null,true,{},["nil"]])
      assert.throws(()=>resolve(child(bad),selection),/Multi-extruder|Invalid|out of test limits/);
  }
}
console.log("PASS: independent absolute Z-hop gates, inheritance and explicit zero");

{
  const key="enable_arc_fitting";
  const base=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0"}:p);
  assert.equal(result.process.settings[key],undefined);
  assert.equal(resolve(base,selection).process.settings[key],"disabled");
  const child=value=>base.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:value}:p);
  for(const [value,expected] of [["0","disabled"],["FALSE","disabled"],["1","enabled"],["True","enabled"],["disabled","disabled"],["enabled","enabled"],["sparse_infill","sparse_infill"]]){
    const actual=resolve(child(value),selection).process;
    assert.equal(actual.settings[key],expected);
    assert.ok(!actual.unsupported.includes(key));
  }
  for(const bad of ["Enabled"," 0","sparse infill",0,1,true,false,null,["enabled"],{}])
    assert.throws(()=>resolve(child(bad),selection),/Invalid native process enum/);
}
console.log("PASS: native arc-fitting inheritance, legacy string conversion and absence");

{
  const values={wipe:["1"],wipe_distance:["2"],retract_before_wipe:["70%"],retract_after_wipe:["20%"]};
  const inherited=profiles.map(p=>p.name==="base printer"?{...p,...values}:p);
  const child=(key,value)=>inherited.map(p=>p.name===selection.machine?{...p,[key]:value}:p);
  for(const [key,value] of Object.entries(values)){
    assert.equal(result.machine.settings[key],undefined);
    assert.deepEqual(resolve(inherited,selection).machine.settings[key],value);
    const zero=key==="retract_before_wipe"||key==="retract_after_wipe"?"0%":"0";
    for(const token of [zero,[zero],value[0],value]){
      const machine=resolve(child(key,token),selection).machine;
      assert.deepEqual(machine.settings[key],Array.isArray(token)?token:[token]);
      assert.ok(!machine.unsupported.includes(key));
    }
  }
  for(const bad of [[],["0","1"],"true",true,1,null,{},["nil"]])
    assert.throws(()=>resolve(child("wipe",bad),selection),/Invalid single-tool native wipe/);
  for(const bad of [[],["1","2"],"-1","21","2%",null,true,{}])
    assert.throws(()=>resolve(child("wipe_distance",bad),selection),/Multi-extruder|Invalid|out of test limits/);
  for(const bad of [[],["0%","70%"],"70","70mm","-1%","101%","1e1%",70,null,true,{}])
    for(const key of ["retract_before_wipe","retract_after_wipe"])
      assert.throws(()=>resolve(child(key,bad),selection),/Invalid single-tool native retract-(before|after)-wipe/);
  // Preserve the independently requested percentage; upstream Extruder clamps the combined value.
  assert.deepEqual(resolve(child("retract_after_wipe","80%"),selection).machine.settings.retract_after_wipe,["80%"]);
  assert.deepEqual(resolve(child("retract_after_wipe","100.00%"),selection).machine.settings.retract_after_wipe,["100%"]);
}
console.log("PASS: machine wipe toggle, distance and before-wipe percent inheritance");

{
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,wipe_speed:"80%",role_based_wipe_speed:"1"}:p);
  const child=(fields)=>parent.map(p=>p.name===selection.process?{...p,...fields}:p);
  assert.equal(result.process.settings.wipe_speed,undefined);
  assert.equal(result.process.settings.role_based_wipe_speed,undefined);
  assert.equal(resolve(parent,selection).process.settings.wipe_speed,"80%");
  assert.equal(resolve(parent,selection).process.settings.role_based_wipe_speed,"1");
  const resolved=resolve(child({wipe_speed:"35.5",role_based_wipe_speed:"0"}),selection).process;
  assert.equal(resolved.settings.wipe_speed,"35.5");
  assert.equal(resolved.settings.role_based_wipe_speed,"0");
  assert.ok(!resolved.unsupported.includes("wipe_speed")&&!resolved.unsupported.includes("role_based_wipe_speed"));
  assert.equal(resolve(child({wipe_speed:"0%"}),selection).process.settings.wipe_speed,"0%");
  for(const bad of [["80%"],"201%","-1","1501",null,true])
    assert.throws(()=>resolve(child({wipe_speed:bad}),selection),/Invalid|safe test range/);
  for(const bad of [["1"],"2",1,true,null])
    assert.throws(()=>resolve(child({role_based_wipe_speed:bad}),selection),/Invalid native process enum/);
}
console.log("PASS: native wipe speed and role-based switch inheritance");

{
  const keys=["filament_retraction_length","filament_retraction_speed","filament_deretraction_speed"];
  const parentValues=["1.6","25","30"];
  const childValues=["0","40","0"];
  const parent=profiles.map(p=>p.name==="Generic PLA @System"
    ? {...p,...Object.fromEntries(keys.map((k,i)=>[k,[parentValues[i]]]))}:p);
  const change=(key,value)=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
  for(const [i,key] of keys.entries()){
    assert.equal(result.filament.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).filament.settings[key],[parentValues[i]]);
    assert.deepEqual(resolve(change(key,[childValues[i]]),selection).filament.settings[key],[childValues[i]]);
    const cleared=resolve(change(key,["nil"]),selection).filament;
    assert.deepEqual(cleared.settings[key],["nil"]);
    assert.ok(!cleared.unsupported.includes(key));
    for(const bad of ["nil","1",[],["nil","1"],[null],[true],[["1"]],["-1"],["1%"],["101"],["NIL"]])
      assert.throws(()=>resolve(change(key,bad),selection),/Expected single-tool|Invalid|test limits/);
  }
  assert.throws(()=>resolve(change("filament_retraction_speed",["0"]),selection),/test limits/);
  assert.throws(()=>resolve(change("filament_retraction_length",["10.01"]),selection),/test limits/);
}
console.log("PASS: nullable single-tool filament retraction vectors, inheritance, explicit nil and strict bounds");

{
  const key="filament_z_hop";
  const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[key]:["0.8"]}:p);
  const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
  assert.equal(result.filament.settings[key],undefined);
  assert.deepEqual(resolve(parent,selection).filament.settings[key],["0.8"]);
  for(const token of ["0","0.6","5","nil"]){
    const f=resolve(change([token]),selection).filament;
    assert.deepEqual(f.settings[key],[token]);
    assert.ok(!f.unsupported.includes(key));
  }
  for(const bad of ["0.4","nil",[],["0","1"],[[0.4]],[null],[true],["-0.1"],["5.01"],["0.4%"],["NIL"]])
    assert.throws(()=>resolve(change(bad),selection),/Expected single-tool|Invalid|test limits/);
}
console.log("PASS: nullable single-tool filament Z-hop height and explicit zero/nil");
{
  const key="filament_retraction_minimum_travel";
  const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[key]:["100"]}:p);
  const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
  assert.equal(result.filament.settings[key],undefined);
  assert.deepEqual(resolve(parent,selection).filament.settings[key],["100"]);
  for(const token of ["0","2.5","100","nil"]){
    const f=resolve(change([token]),selection).filament;
    assert.deepEqual(f.settings[key],[token]);
    assert.ok(!f.unsupported.includes(key));
  }
  for(const bad of ["0","nil",[],["0","100"],[["0"]],[null],[true],["-0.1"],["100.01"],["2%"],["NIL"]])
    assert.throws(()=>resolve(change(bad),selection),/Expected single-tool|Invalid|test limits/);
}
console.log("PASS: nullable filament travel threshold inheritance and explicit zero/nil");

{
  const key="filament_z_hop_types";
  const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[key]:["Slope Lift"]}:p);
  const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
  assert.equal(result.filament.settings[key],undefined);
  assert.deepEqual(resolve(parent,selection).filament.settings[key],["Slope Lift"]);
  for(const token of ["Auto Lift","Normal Lift","Slope Lift","Spiral Lift","nil"]){
    const f=resolve(change([token]),selection).filament;
    assert.deepEqual(f.settings[key],[token]);
    assert.ok(!f.unsupported.includes(key));
  }
  for(const bad of ["Slope Lift","nil",[],["Normal Lift","Slope Lift"],[["Slope Lift"]],[null],[true],[0],["NIL"],["slope lift"],["Slope Lift "],[""]])
    assert.throws(()=>resolve(change(bad),selection),/Invalid single-tool nullable filament Z-hop type/);
}
console.log("PASS: exact nullable filament Z-hop mode inheritance and nil clearing");

{
  for(const [key,values,bad] of [
    ["filament_wipe",["1","0","nil"],[["true"],[true],[0],["2"],["NIL"]]],
    ["filament_retract_when_changing_layer",["1","0","nil"],[["true"],[true],[0],["2"],["NIL"]]],
    ["filament_wipe_distance",["0.5","0","20","nil"],[["-1"],["20.01"],["1%"],[true]]],
  ]){
    const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[key]:[values[0]]}:p);
    const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
    assert.equal(result.filament.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).filament.settings[key],[values[0]]);
    for(const token of values){
      const f=resolve(change([token]),selection).filament;
      assert.deepEqual(f.settings[key],[token]);
      assert.ok(!f.unsupported.includes(key));
    }
    for(const v of [...bad,"nil",[],["nil","1"],[["1"]],[null]])
      assert.throws(()=>resolve(change(v),selection),/Expected single-tool|Invalid|test limits/);
  }
}
console.log("PASS: independent nullable filament wipe toggle and distance inheritance");

{
  for(const key of ["filament_retract_before_wipe","filament_retract_after_wipe"]){
    const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[key]:["40%"]}:p);
    const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
    assert.equal(result.filament.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).filament.settings[key],["40%"]);
    for(const [token,expected] of [["nil","nil"],["0%","0%"],["100%","100%"],["12.50%","12.5%"]]){
      const f=resolve(change([token]),selection).filament;
      assert.deepEqual(f.settings[key],[expected]);
      assert.ok(!f.unsupported.includes(key));
    }
    for(const bad of ["nil",[],["nil","1%"],[["1%"]],[null],[1],["1"],["-1%"],["100.01%"],["NaN%"],["1e1%"],[" 1%"]])
      assert.throws(()=>resolve(change(bad),selection),/Invalid single-tool nullable filament wipe percent/);
  }
}
console.log("PASS: nullable filament wipe percentage inheritance, explicit zero and nil");

{
  const key="retract_when_changing_layer";
  const parent=profiles.map(p=>p.name==="base printer"?{...p,[key]:["1"]}:p);
  assert.equal(result.machine.settings[key],undefined);
  assert.deepEqual(resolve(parent,selection).machine.settings[key],["1"]);
  for(const token of ["0","1"])for(const value of [token,[token]]){
    const m=resolve(parent.map(p=>p.name===selection.machine?{...p,[key]:value}:p),selection).machine;
    assert.deepEqual(m.settings[key],[token]);
    assert.ok(!m.unsupported.includes(key));
  }
  for(const bad of ["nil","true",true,0,null,[],["0","1"],[["1"]],["nil"]])
    assert.throws(()=>resolve(parent.map(p=>p.name===selection.machine?{...p,[key]:bad}:p),selection),/Invalid single-tool native/);
}
console.log("PASS: exact machine layer-change toggle inheritance and explicit zero");

{
  const key="retract_restart_extra", fk="filament_retract_restart_extra";
  const parent=profiles.map(p=>p.name==="base printer"?{...p,[key]:["0.2"]}:
    p.name==="Generic PLA @System"?{...p,[fk]:["0.3"]}:p);
  assert.equal(result.machine.settings[key],undefined);
  assert.equal(result.filament.settings[fk],undefined);
  assert.deepEqual(resolve(parent,selection).machine.settings[key],["0.2"]);
  assert.deepEqual(resolve(parent,selection).filament.settings[fk],["0.3"]);
  const machine=value=>resolve(parent.map(p=>p.name===selection.machine?{...p,[key]:value}:p),selection).machine;
  const filament=value=>resolve(parent.map(p=>p.name===selection.filament?{...p,[fk]:value}:p),selection).filament;
  for(const token of ["0","0.25","2"]){
    for(const value of [token,[token]])assert.deepEqual(machine(value).settings[key],[token]);
    assert.deepEqual(filament([token]).settings[fk],[token]);
    assert.ok(!machine(token).unsupported.includes(key));
    assert.ok(!filament([token]).unsupported.includes(fk));
  }
  assert.deepEqual(filament(["nil"]).settings[fk],["nil"]);
  for(const value of ["-0.1","2.01","1%",true,null,[],["0","1"],[["1"]],["nil"]])
    assert.throws(()=>machine(value),/Invalid|test limits|Multi-extruder/);
  for(const value of ["0.2","nil",[],["0","1"],[["1"]],[null],[true],["-0.1"],["2.01"],["1%"]])
    assert.throws(()=>filament(value),/Invalid|test limits|Expected single-tool/);
}
console.log("PASS: bounded machine and nullable filament restart compensation inheritance");

{
  const keys=["filament_retract_lift_above","filament_retract_lift_below"];
  const parent=profiles.map(p=>p.name==="Generic PLA @System"?{...p,[keys[0]]:["5"],[keys[1]]:["10"]}:p);
  for(const [i,key] of keys.entries()){
    const change=value=>parent.map(p=>p.name===selection.filament?{...p,[key]:value}:p);
    assert.equal(result.filament.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).filament.settings[key],[i===0?"5":"10"]);
    for(const token of ["0","2.5","1000","nil"]){
      const f=resolve(change([token]),selection).filament;
      assert.deepEqual(f.settings[key],[token]);
      assert.deepEqual(f.settings[keys[1-i]],[i===0?"10":"5"]);
      assert.ok(!f.unsupported.includes(key));
    }
    for(const bad of ["0","nil",[],["0","1"],[["1"]],[null],[true],["-1"],["1000.01"],["1%"],["NIL"]])
      assert.throws(()=>resolve(change(bad),selection),/Expected single-tool|Invalid|test limits/);
  }
}
console.log("PASS: independent nullable filament lift gates, explicit zero and nil");

{
  const key="reduce_infill_retraction";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"1"}:p);
  const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  assert.equal(result.process.settings[key],undefined);
  assert.equal(resolve(parent,selection).process.settings[key],"1");
  const resolved=resolve(child("0"),selection).process;
  assert.equal(resolved.settings[key],"0");
  assert.ok(!resolved.unsupported.includes(key));
  for(const bad of [0,1,true,false,"true","2"," 1 ",["1"],null])
    assert.throws(()=>resolve(child(bad),selection),/Invalid native process enum/);
}
console.log("PASS: reduce-infill-retraction inherits, overrides and preserves absence");

{
  const keys=["detect_narrow_internal_solid_infill","thick_bridges","thick_internal_bridges"];
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...Object.fromEntries(keys.map(k=>[k,"1"]))}:p);
  for(const key of keys){
    const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
    assert.equal(result.process.settings[key],undefined);
    assert.equal(resolve(parent,selection).process.settings[key],"1");
    const resolved=resolve(child("0"),selection).process;
    assert.equal(resolved.settings[key],"0");
    assert.ok(!resolved.unsupported.includes(key));
    for(const sibling of keys.filter(k=>k!==key))assert.equal(resolved.settings[sibling],"1");
    for(const bad of [0,1,true,false,"true","2"," 1 ",["1"],null])
      assert.throws(()=>resolve(child(bad),selection),/Invalid native process enum/);
  }
}
console.log("PASS: independent narrow solid infill and thick bridge inheritance");

 {
   const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,bridge_angle:"45",bridge_density:"100%"}:p);
   const child=overrides=>parent.map(p=>p.name===selection.process?{...p,...overrides}:p);
   for(const [key,value] of Object.entries({bridge_angle:"45",bridge_density:"100%"})){
     assert.equal(result.process.settings[key],undefined);
     assert.equal(resolve(parent,selection).process.settings[key],value);
   }
   const resolved=resolve(child({bridge_angle:"0",bridge_density:"125%"}),selection).process;
   assert.equal(resolved.settings.bridge_angle,"0");
   assert.equal(resolved.settings.bridge_density,"125%");
   for(const key of ["bridge_angle","bridge_density"])assert.ok(!resolved.unsupported.includes(key));
   for(const overrides of [{bridge_angle:["45"]},{bridge_angle:"181"},{bridge_angle:"45%"},
     {bridge_density:"100"},{bridge_density:"126%"},{bridge_density:["100%"]}])
     assert.throws(()=>resolve(child(overrides),selection),/Invalid|outside the safe test range/);
 }
 console.log("PASS: independent external bridge angle and density inheritance");

{
  const values={default_acceleration:"10000",travel_acceleration:"700",initial_layer_acceleration:"500",
    outer_wall_acceleration:"500",inner_wall_acceleration:"500",top_surface_acceleration:"500",
    bridge_acceleration:"50%",sparse_infill_acceleration:"100%",internal_solid_infill_acceleration:"100%"};
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...values}:p);
  const child=overrides=>parent.map(p=>p.name===selection.process?{...p,...overrides}:p);
  const resolved=resolve(child({default_acceleration:"500",bridge_acceleration:["75%"]}),selection).process;
  for(const [key,value] of Object.entries(values)){
    assert.equal(result.process.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).process.settings[key],[value]);
    assert.deepEqual(resolved.settings[key],[key==="default_acceleration"?"500":key==="bridge_acceleration"?"75%":value]);
    assert.ok(!resolved.unsupported.includes(key));
  }
  for(const invalid of [{default_acceleration:"100%"},{bridge_acceleration:["50%","75%"]},
    {travel_acceleration:null},{sparse_infill_acceleration:"nil"}])
    assert.throws(()=>resolve(child(invalid),selection),/Invalid|outside the safe test range/);
}
console.log("PASS: independent inherited acceleration units and overrides");

{
  const values=Object.fromEntries(["default_jerk","outer_wall_jerk","inner_wall_jerk","top_surface_jerk","infill_jerk","initial_layer_jerk","travel_jerk","initial_layer_travel_jerk"].map(k=>[k,k==="initial_layer_travel_jerk"?"100%":"8"]));
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...values}:p);
  const child=overrides=>parent.map(p=>p.name===selection.process?{...p,...overrides}:p);
  const resolved=resolve(child({outer_wall_jerk:["6.5"],initial_layer_travel_jerk:"50%"}),selection).process;
  for(const [key,value] of Object.entries(values)){
    assert.equal(result.process.settings[key],undefined);
    assert.deepEqual(resolve(parent,selection).process.settings[key],[value]);
    assert.deepEqual(resolved.settings[key],[key==="outer_wall_jerk"?"6.5":key==="initial_layer_travel_jerk"?"50%":value]);
    assert.ok(!resolved.unsupported.includes(key));
  }
  for(const invalid of [{default_jerk:"100%"},{outer_wall_jerk:["8","9"]},{travel_jerk:null},{initial_layer_travel_jerk:"nil"}])
    assert.throws(()=>resolve(child(invalid),selection),/Invalid|outside the safe test range/);
}
console.log("PASS: independent inherited jerk slots and first-layer travel overrides");

// Only the empirically witnessed repeated pair / flat wire representations.
for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting","machine_max_acceleration_x","machine_max_acceleration_y","machine_max_acceleration_z","machine_max_acceleration_e","machine_max_speed_x","machine_max_speed_y","machine_max_speed_z","machine_max_speed_e"]){
  const family=(parent,child)=>resolveOrcaProfileFamily(profiles.map(p=>p.name==="base printer"?{...p,[key]:parent}:p.name==="TestPrinter 0.4 nozzle"&&child!==undefined?{...p,[key]:child}:p),"machine","TestPrinter 0.4 nozzle");
  const rows=["137,263","137,263"],flat=["263","137","263","137"];
  assert.deepEqual(family(rows).settings[key],rows);
  assert.deepEqual(family(["500"],rows).settings[key],rows);
  assert.deepEqual(family(rows,flat).settings[key],flat);
  for(const invalid of [null,[],["500"],["500","500"],["1,2","3,4"],["1","2","3","4"],["0,2","0,2"],["20001,2","20001,2"],["1%,2","1%,2"],["1,2",,"1,2"],["1,2\n","1,2\n"]]){
    const result=family(rows,invalid);
    assert.equal(result.settings[key],undefined);
    assert.ok(result.unsupported.includes(key));
  }
  if(key.startsWith("machine_max_speed_")){
    assert.deepEqual(family(["2000,1","2000,1"]).settings[key],["2000,1","2000,1"]);
    const tooFast=family(rows,["2001,1","2001,1"]);
    assert.equal(tooFast.settings[key],undefined);
    assert.ok(tooFast.unsupported.includes(key));
  }
  console.log("PASS: witnessed machine cap shapes, nearest-definition precedence and unsupported fallback");
}

// An invalid explicit travel cap must not suppress a separately valid print cap.
{
  const records=profiles.map(p=>p.name==="base printer"?{...p,machine_max_acceleration_extruding:["389,389","389,389"],machine_max_acceleration_travel:["137,263","137,263"]}:p.name==="TestPrinter 0.4 nozzle"?{...p,machine_max_acceleration_travel:["500"]}:p);
  const machine=resolveOrcaProfileFamily(records,"machine","TestPrinter 0.4 nozzle");
  assert.deepEqual(machine.settings.machine_max_acceleration_extruding,["389,389","389,389"]);
  assert.equal(machine.settings.machine_max_acceleration_travel,undefined);
  assert.ok(machine.unsupported.includes("machine_max_acceleration_travel"));
}

// Do not enable emission of unverified axis envelope defaults through a profile.
{
  const records=profiles.map(p=>p.name==="base printer"?{...p,emit_machine_limits_to_gcode:"1"}:p);
  const machine=resolveOrcaProfileFamily(records,"machine","TestPrinter 0.4 nozzle");
  assert.equal(machine.settings.emit_machine_limits_to_gcode,undefined);
  assert.ok(machine.unsupported.includes("emit_machine_limits_to_gcode"));
}

// Four source-pinned fractional jerk caps: preserve repeated wire tokens, not a
// synthesized default. Zero and unwitnessed representations remain unsupported.
for (const axis of ["x","y","z","e"]) {
  const key="machine_max_jerk_"+axis;
  const family=(parent,child)=>resolveOrcaProfileFamily(profiles.map(p=>p.name==="base printer"?{...p,[key]:parent}:p.name==="TestPrinter 0.4 nozzle"&&child!==undefined?{...p,[key]:child}:p),"machine","TestPrinter 0.4 nozzle");
  const rows=["7.25,8.50","7.25,8.50"],flat=["0.4","100","0.4","100"];
  assert.deepEqual(family(rows).settings[key],rows);
  assert.deepEqual(family(["5"],rows).settings[key],rows);
  assert.deepEqual(family(rows,flat).settings[key],flat);
  assert.ok(!family(rows).unsupported.includes(key));
  for(const invalid of [null,[],["5"],["5","5"],["1,2","3,4"],["1","2","3","4"],["0,2","0,2"],["100.01,2","100.01,2"],["1%,2","1%,2"],["1,2\n","1,2\n"]]){
    const resolved=family(rows,invalid);
    assert.equal(resolved.settings[key],undefined);
    assert.ok(resolved.unsupported.includes(key));
  }
}
console.log("PASS: four fractional machine jerk caps, nearest explicit definition and restricted ceiling");

// Junction deviation: explicit zero is valid here, not for the other machine caps.
{
  const key="machine_max_junction_deviation";
  const family=(parent,child)=>resolveOrcaProfileFamily(profiles.map(p=>p.name==="base printer"?{...p,[key]:parent}:p.name==="TestPrinter 0.4 nozzle"&&child!==undefined?{...p,[key]:child}:p),"machine","TestPrinter 0.4 nozzle");
  const rows=["0.037,0.083","0.037,0.083"];
  for(const wire of [["0.037,0.083","0.037,0.083"],["0.037","0.083","0.037","0.083"],["0,0.083","0,0.083"],["0.3","0","0.3","0"],["0.0370,0.000","0.0370,0.000"]]){
    assert.deepEqual(family(wire).settings[key],wire);
    assert.deepEqual(family(rows,wire).settings[key],wire);
    assert.ok(!family(rows,wire).unsupported.includes(key));
  }
  for(const wire of [null,[],["0.037"],["0.037","0.083"],["0.037,0.083","0.083,0.037"],["0.037","0.083","0.037","0.084"],["-0.001,0.083","-0.001,0.083"],["0.301,0.083","0.301,0.083"],["0.0001,0.083","0.0001,0.083"],["0.037,0.0831","0.037,0.0831"],["0.037,0.083\n","0.037,0.083\n"],["0.037,3e-2","0.037,3e-2"],[0,0,0,0]]){
    const resolved=family(rows,wire);
    assert.equal(resolved.settings[key],undefined);
    assert.ok(resolved.unsupported.includes(key));
  }
  const absent=resolveOrcaProfileFamily(profiles,"machine","TestPrinter 0.4 nozzle");
  assert.equal(absent.settings[key],undefined);
}
console.log("PASS: junction deviation zero, precise bounded wire, nearest explicit definition and no synthesized default");

// The nearest explicit shaping scalar wins, including zero; invalid children
// remain unsupported rather than falling back to a valid inherited command.
{
  const cases=[
    ["input_shaping_emit",["0","1"],[0,true,"true","1\n",["1"],null]],
    ["input_shaping_type",["Default","ZVD","Disable"],["MZV","default","ZVD\n",["ZVD"],null]],
    ["input_shaping_freq_x",["0","37.25","49.50","1000","1000.000"],["1000.01","-1","0.001","3e1"," 1","1\n",["1"],1,null]],
    ["input_shaping_freq_y",["0","49.50"],["0.001","NaN",null]],
    ["input_shaping_damp_x",["0","0.123","1.000"],["1.001","0.0001","-0.1",["0.1"],null]],
    ["input_shaping_damp_y",["0","0.234"],["0.2341","1.01",null]]
  ];
  const family=(key,parent,child)=>resolveOrcaProfileFamily(profiles.map(p=>p.name==="base printer"?{...p,[key]:parent}:p.name==="TestPrinter 0.4 nozzle"&&child!==undefined?{...p,[key]:child}:p),"machine","TestPrinter 0.4 nozzle");
  const absent=resolveOrcaProfileFamily(profiles,"machine","TestPrinter 0.4 nozzle");
  for(const [key,good,bad] of cases){
    assert.equal(absent.settings[key],undefined);
    for(const value of good){
      assert.equal(family(key,value).settings[key],value);
      assert.equal(family(key,good[0],value).settings[key],value);
      assert.ok(!family(key,good[0],value).unsupported.includes(key));
    }
    for(const value of bad){
      const resolved=family(key,good[0],value);
      assert.equal(resolved.settings[key],undefined);
      assert.ok(resolved.unsupported.includes(key));
    }
  }
}
console.log("PASS: input shaping scalar inheritance, exact tokens, zero, unsupported types and invalid-child controls");

// Full explicit envelope controls must be resolved atomically, never via defaults.
{
  const bundle={gcode_flavor:"marlin2",emit_machine_limits_to_gcode:"1",
    input_shaping_emit:"0",input_shaping_type:"Default",input_shaping_freq_x:"0",
    input_shaping_freq_y:"0",input_shaping_damp_x:"0",input_shaping_damp_y:"0"};
  for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting",
    ...["acceleration","speed","jerk"].flatMap(kind=>["x","y","z","e"].map(axis=>"machine_max_"+kind+"_"+axis))])
    bundle[key]=["1,2","1,2"];
  bundle.machine_max_junction_deviation=["0.037,0.083","0.037,0.083"];
  const resolve=(parent,child={})=>resolveOrcaProfileFamily([
    {type:"machine",name:"parent",nozzle_diameter:"0.4",printable_height:"250",...parent},
    {type:"machine",name:"child",inherits:"parent",...child}
  ],"machine","child");
  for(const flavor of ["marlin","marlin2","reprapfirmware"])for(const gate of ["0","1"]){
    const result=resolve(bundle,{gcode_flavor:flavor,emit_machine_limits_to_gcode:gate});
    assert.equal(result.settings.gcode_flavor,flavor);
    assert.equal(result.settings.emit_machine_limits_to_gcode,gate);
    assert.ok(!result.unsupported.includes("gcode_flavor"));
    assert.ok(!result.unsupported.includes("emit_machine_limits_to_gcode"));
  }
  for(const key of Object.keys(bundle)){
    const parent={...bundle};delete parent[key];
    const result=resolve(parent);
    assert.equal(result.settings.gcode_flavor,undefined);
    assert.equal(result.settings.emit_machine_limits_to_gcode,undefined);
  }
  const optional=["machine_max_junction_deviation","input_shaping_emit","input_shaping_type",
    "input_shaping_freq_x","input_shaping_freq_y","input_shaping_damp_x","input_shaping_damp_y"];
  const omitted=Object.fromEntries(Object.entries(bundle).filter(([key])=>!optional.includes(key)));
  for(const flavor of ["marlin","marlin2","reprapfirmware"])for(const gate of ["0","1"]){
    const result=resolve(omitted,{gcode_flavor:flavor,emit_machine_limits_to_gcode:gate});
    assert.equal(result.settings.gcode_flavor,flavor);
    assert.equal(result.settings.emit_machine_limits_to_gcode,gate);
    for(const key of optional)assert.ok(!Object.hasOwn(result.settings,key));
  }
  for(const key of optional)for(const value of [null,bundle[key]]){
    const result=resolve(omitted,{[key]:value});
    assert.equal(result.settings.gcode_flavor,undefined);
    assert.equal(result.settings.emit_machine_limits_to_gcode,undefined);
  }
  for(const key of Object.keys(omitted)){
    const partial={...omitted};delete partial[key];
    assert.equal(resolve(partial).settings.gcode_flavor,undefined);
  }
  for(const child of [{gcode_flavor:"klipper"},{gcode_flavor:["marlin2"]},{emit_machine_limits_to_gcode:true},
    {emit_machine_limits_to_gcode:"1\n"},{machine_max_speed_x:["1"]},{input_shaping_type:"MZV"}]){
    const result=resolve(bundle,child);
    assert.equal(result.settings.gcode_flavor,undefined);
    assert.equal(result.settings.emit_machine_limits_to_gcode,undefined);
    assert.ok(result.unsupported.includes("gcode_flavor"));
    assert.ok(result.unsupported.includes("emit_machine_limits_to_gcode"));
  }
}
console.log("PASS: complete explicit inherited machine envelope controls; incomplete and invalid-child controls remain unsupported");

// Restricted elephant-foot scalars: child precedence, absence, and no vector coercion.
{
  const amount="elefant_foot_compensation", layers="elefant_foot_compensation_layers";
  const records=profiles.map(p=>p.name==="fdm_process_common"?{...p,[amount]:"0.1"}:
    p.name===selection.process?{...p,[amount]:"0.15",[layers]:"1"}:p);
  const selected=resolve(records,selection).process;
  assert.equal(selected.settings[amount],"0.15");
  assert.equal(selected.settings[layers],"1");
  assert.ok(!selected.unsupported.includes(amount)&&!selected.unsupported.includes(layers));
  const inherited=resolve(records.map(p=>{if(p.name!==selection.process)return p;const v={...p};delete v[amount];delete v[layers];return v;}),selection).process;
  assert.equal(inherited.settings[amount],"0.1");
  assert.equal(inherited.settings[layers],undefined);
  for(const n of ["2","3"]){
    const child=resolve(records.map(p=>p.name===selection.process?{...p,[layers]:n}:p),selection).process;
    assert.equal(child.settings[layers],n);
    assert.equal(child.settings[amount],"0.15");
  }
  const parentLayers=resolve(records.map(p=>{
    if(p.name==="fdm_process_common")return {...p,[layers]:"3"};
    if(p.name===selection.process){const v={...p};delete v[layers];return v;}
    return p;
  }),selection).process;
  assert.equal(parentLayers.settings[layers],"3");
  for(const [key,values] of [[amount,[-1,"0.16","15%",["0.15"],null,true]],[layers,[0,4,"1.5","2.5","3%",["3"],null,true]]])
    for(const bad of values)assert.throws(()=>resolve(records.map(p=>p.name===selection.process?{...p,[key]:bad}:p),selection),/Invalid|safe test range/);
  assert.equal(result.process.settings[amount],undefined);
  assert.equal(result.process.settings[layers],undefined);
}

// Signed contour inheritance: explicit zero clears a negative ancestor, absence
// retains it; invalid child must not fall back or be treated as omitted.
{
  const key="xy_contour_compensation",hole="xy_hole_compensation";
  const records=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"-0.15",[hole]:"0.15"}:
    p.name===selection.process?{...p,[key]:"0",[hole]:"0"}:p);
  const child=resolve(records,selection).process;
  assert.equal(child.settings[key],"0");
  assert.ok(!child.unsupported.includes(key));
  assert.ok(!child.unsupported.includes(hole));
  assert.equal(child.settings[hole],"0");
  const holeInherited=resolve(records.map(p=>{if(p.name!==selection.process)return p;const v={...p};delete v[hole];return v;}),selection).process;
  assert.equal(holeInherited.settings[hole],"0.15");
  assert.equal(holeInherited.settings[key],"0");
  const both=resolve(records.map(p=>p.name===selection.process?{...p,[key]:"0.15",[hole]:"-0.15"}:p),selection).process;
  assert.equal(both.settings[hole],"-0.15");
  assert.equal(both.settings[key],"0.15");
  for(const bad of ["-0.151","0.0001","15%",["0.15"],null,true])
    assert.throws(()=>resolve(records.map(p=>p.name===selection.process?{...p,[hole]:bad}:p),selection),/Invalid|safe test range/);
  assert.equal(result.process.settings[hole],undefined);
  const inherited=resolve(records.map(p=>{if(p.name!==selection.process)return p;const v={...p};delete v[key];return v;}),selection).process;
  assert.equal(inherited.settings[key],"-0.15");
  assert.equal(resolve(records.map(p=>p.name===selection.process?{...p,[key]:"0.15"}:p),selection).process.settings[key],"0.15");
  for(const bad of ["-0.151","0.0001","15%",["0.15"],null,true])
    assert.throws(()=>resolve(records.map(p=>p.name===selection.process?{...p,[key]:bad}:p),selection),/Invalid|safe test range/);
  assert.equal(result.process.settings[key],undefined);
}

 // Keep the explicit source unit and zero rather than guessing nozzle diameter.
 {
   const key="seam_gap";
   const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"10%"}:p);
   const child=v=>parent.map(p=>p.name===selection.process?{...p,[key]:v}:p);
   assert.equal(result.process.settings[key],undefined);
   assert.equal(resolve(parent,selection).process.settings[key],"10%");
   for(const v of ["0","0%","0.04","50%"]){
     const selected=resolve(child(v),selection).process;
     assert.equal(selected.settings[key],v);
     assert.ok(!selected.unsupported.includes(key));
   }
   for(const bad of ["-1%","51%","0.201","0.0001",["10%"],null,true])
     assert.throws(()=>resolve(child(bad),selection),/Invalid|safe test range/);
 }

// Scalar official records and explicit single-slot child overrides preserve units.
{
  const speed="small_perimeter_speed",threshold="small_perimeter_threshold";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[speed]:"50%",[threshold]:"20"}:p);
  const child=values=>parent.map(p=>p.name===selection.process?{...p,...values}:p);
  for(const key of [speed,threshold])assert.equal(result.process.settings[key],undefined);
  assert.deepEqual(resolve(parent,selection).process.settings[speed],["50%"]);
  assert.deepEqual(resolve(parent,selection).process.settings[threshold],["20"]);
  const chosen=resolve(child({[speed]:["6"],[threshold]:"0"}),selection).process;
  assert.deepEqual(chosen.settings[speed],["6"]);
  assert.deepEqual(chosen.settings[threshold],["0"]);
  for(const key of [speed,threshold])assert.ok(!chosen.unsupported.includes(key));
  for(const values of [{[speed]:"0%"},{[speed]:["6","6"]},{[threshold]:"5%"},{[threshold]:null},{[threshold]:"20.001"}])
    assert.throws(()=>resolve(child(values),selection),/Invalid|safe test range/);
}

{
  const key="top_bottom_infill_wall_overlap";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"25%",infill_wall_overlap:"30%"}:p);
  const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  assert.equal(result.process.settings[key],undefined);
  assert.equal(resolve(parent,selection).process.settings[key],"25%");
  const resolved=resolve(child("0%"),selection).process;
  assert.equal(resolved.settings[key],"0%");
  assert.equal(resolved.settings.infill_wall_overlap,"30%");
  assert.ok(!resolved.unsupported.includes(key));
  for(const bad of [30,["30%"],null,"31%","0.0001%"])
    assert.throws(()=>resolve(child(bad),selection),/Invalid|safe test range/);
}


{
  const top="top_layer_direction",bottom="bottom_layer_direction";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[top]:"90",[bottom]:"0"}:p);
  const child=values=>parent.map(p=>p.name===selection.process?{...p,...values}:p);
  for(const k of [top,bottom])assert.equal(result.process.settings[k],undefined);
  assert.equal(resolve(parent,selection).process.settings[top],"90");
  const resolved=resolve(child({[top]:"0",[bottom]:"-1"}),selection).process;
  assert.equal(resolved.settings[top],"0");assert.equal(resolved.settings[bottom],"-1");
  const diagonal=resolve(child({[top]:"22.500",[bottom]:"135"}),selection).process;
  assert.equal(diagonal.settings[top],"22.5");assert.equal(diagonal.settings[bottom],"135");
  for(const k of [top,bottom]){
    assert.ok(!resolved.unsupported.includes(k));
    for(const bad of [361,22.5001,-2,"90%",["90"],null])assert.throws(()=>resolve(child({[k]:bad}),selection),/Invalid/);
  }
}

{
  const key="solid_infill_direction";
  assert.equal(result.process.settings[key],undefined);
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"45",infill_direction:"90",top_layer_direction:"-1"}:p);
  const child=values=>parent.map(p=>p.name===selection.process?{...p,...values}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"45");
  const settings=resolve(child({[key]:"0"}),selection).process.settings;
  assert.equal(settings[key],"0");assert.equal(settings.infill_direction,"90");assert.equal(settings.top_layer_direction,"-1");
  for(const [value,expected] of [[22.5,"22.5"],["359.999","359.999"],[360,"360"]]){
    const decimal=resolve(child({[key]:value}),selection).process.settings;
    assert.equal(decimal[key],expected);assert.equal(decimal.infill_direction,"90");assert.equal(decimal.top_layer_direction,"-1");
  }
  for(const bad of [-1,360.001,22.5001,"45%",["45"]])assert.throws(()=>resolve(child({[key]:bad}),selection),/Invalid/);
}

{
  const key="solid_infill_rotate_template";
  assert.equal(result.process.settings[key],undefined);
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0,30",solid_infill_direction:"45",top_layer_direction:"-1"}:p);
  const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0,30");
  for(const value of ["30,0",""]){
    const settings=resolve(child(value),selection).process.settings;
    assert.equal(settings[key],value);
    assert.equal(settings.solid_infill_direction,"45");assert.equal(settings.top_layer_direction,"-1");
  }
  for(const bad of [null,["0","30"],"+5#5","0,90","0,30\n"])
    assert.throws(()=>resolve(child(bad),selection),/Unsupported native enum value/);
}

{
  const key="sparse_infill_rotate_template";
  assert.equal(result.process.settings[key],undefined);
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0,30",solid_infill_rotate_template:"30,0",infill_direction:"90"}:p);
  const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0,30");
  for(const value of ["30,0","0,22.5,120","0,30,60,90",""]){
    const settings=resolve(child(value),selection).process.settings;
    assert.equal(settings[key],value);
    assert.equal(settings.solid_infill_rotate_template,"30,0");assert.equal(settings.infill_direction,"90");
  }
  for(const bad of [null,["0","30"],"+5#5","0,90","0,22.50,120","0,30\n"])
    assert.throws(()=>resolve(child(bad),selection),/Unsupported native enum value/);
}

{
  const key="print_flow_ratio";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.95"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.95");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"1"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"1");assert.ok(!actual.unsupported.includes(key));
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [0,1.1,"95%",["1"],null,true])
    assert.throws(()=>resolve(child.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: object flow inheritance, explicit neutral override and absent value");

{
  const key="brim_width";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"5"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"5");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0",brim_type:"auto_brim",brim_object_gap:"0.2"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"0");assert.ok(!actual.unsupported.includes(key));
  assert.equal(actual.settings.brim_object_gap,"0.2");
  assert.equal(actual.settings.brim_type,"auto_brim");assert.ok(!actual.unsupported.includes("brim_type"));
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [-1,5.001,"5%",["5"],null,true])
    assert.throws(()=>resolve(child.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: brim width inheritance and explicit zero; explicit auto type retained");

{
  const key="brim_object_gap";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.2"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.2");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"0");assert.ok(!actual.unsupported.includes(key));
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [-1,0.601,"20%",["0.2"],null,true])
    assert.throws(()=>resolve(child.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: brim gap inheritance and explicit zero");

{
  const key="brim_type";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"auto_brim"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"auto_brim");
  for(const mode of ["outer_only","inner_only","outer_and_inner","no_brim","brim_ears"]){
    const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:mode}:p);
    const actual=resolve(child,selection).process;
    assert.equal(actual.settings[key],mode);assert.ok(!actual.unsupported.includes(key));
  }
  for(const bad of ["painted","leading_edge_only",["auto_brim"],null]){
    const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p);
    assert.throws(()=>resolve(child,selection),/Unsupported/);
  }
  assert.equal(result.process.settings[key],undefined);
}
console.log("PASS: brim type inheritance, override, absence and rejection");

{
  const key="brim_ears_max_angle";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"125"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"125");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0",brim_type:"brim_ears"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"0");assert.equal(actual.settings.brim_type,"brim_ears");
  assert.ok(!actual.unsupported.includes(key));assert.equal(result.process.settings[key],undefined);
  for(const bad of [-1,126,"125%",["125"],null,true])
    assert.throws(()=>resolve(child.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: mouse-ear angle inheritance and explicit zero");

{
  const key="brim_flow_ratio";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.8"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.8");
  for(const value of ["1","1.2"]){
    const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:value,print_flow_ratio:"1.05"}:p);
    const actual=resolve(child,selection).process;
    assert.equal(actual.settings[key],value);
    assert.equal(actual.settings.print_flow_ratio,"1.05");
    assert.ok(!actual.unsupported.includes(key));
  }
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [0,0.799,1.201,"80%",["1"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: brim flow inheritance, explicit neutral override and rejection");

{
  const key="first_layer_flow_ratio",gate="set_other_flow_ratios";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.8",[gate]:"1"}:p);
  const inherited=resolve(parent,selection).process.settings;
  assert.equal(inherited[key],"0.8");assert.equal(inherited[gate],"1");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"1",[gate]:"0"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"1");assert.equal(actual.settings[gate],"0");
  assert.ok(!actual.unsupported.includes(key)&&!actual.unsupported.includes(gate));
  assert.equal(result.process.settings[key],undefined);assert.equal(result.process.settings[gate],undefined);
  for(const [k,bad] of [[key,"80%"],[key,1.201],[gate,true],[gate,["1"]]])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[k]:bad}:p),selection),/Invalid|Unsupported/);
}
console.log("PASS: first-layer flow inheritance and explicit disabled/neutral override");

for(const key of ["outer_wall_flow_ratio","inner_wall_flow_ratio","sparse_infill_flow_ratio","internal_solid_infill_flow_ratio","gap_fill_flow_ratio","overhang_flow_ratio","support_flow_ratio","support_interface_flow_ratio"]){
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.8",set_other_flow_ratios:"1"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.8");
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"1",set_other_flow_ratios:"0"}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"1");assert.equal(actual.settings.set_other_flow_ratios,"0");
  assert.ok(!actual.unsupported.includes(key));assert.equal(result.process.settings[key],undefined);
  for(const bad of [0,1.201,"80%",["1"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid/);
}
console.log("PASS: role flow inheritance and explicit neutral/disabled override");


{
  const key="support_threshold_angle";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"30"}:p);
  const inherited=resolve(parent,selection).process;
  assert.equal(inherited.settings[key],"30");
  assert.equal(inherited.settings.enable_support,undefined);
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:45}:p);
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"45");assert.ok(!actual.unsupported.includes(key));
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [1,9,71,45.5,"45%",["45"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: positive support threshold inheritance without support opt-in");

{
  const key="support_threshold_overlap";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"50%"}:p);
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,support_threshold_angle:"0",[key]:"90%"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"50%");
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"90%");assert.equal(actual.settings.support_threshold_angle,"0");
  assert.equal(actual.settings.enable_support,undefined);assert.ok(!actual.unsupported.includes(key));
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [50,"0.2","9%","91%",["50%"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: support overlap inheritance and independent zero-angle override");

{
  const base="support_base_pattern_spacing",iface="support_interface_spacing";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[base]:"2",[iface]:"0"}:p);
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[base]:2.5,[iface]:"0.5"}:p);
  assert.equal(resolve(parent,selection).process.settings[iface],"0");
  assert.equal(resolve(parent,selection).process.settings[base],"2");
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[base],"2.5");assert.equal(actual.settings[iface],"0.5");
  assert.equal(actual.settings.enable_support,undefined);
  for(const key of [base,iface]){
    assert.ok(!actual.unsupported.includes(key));assert.equal(result.process.settings[key],undefined);
    for(const bad of ["50%",["0.5"],null,true])
      assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
  }
}
console.log("PASS: support spacing inheritance, explicit zero and independent support toggle");

{
  const key="support_interface_top_layers",bottom="support_interface_bottom_layers";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"3",[bottom]:"2"}:p);
  const child=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"3");
  const actual=resolve(child,selection).process;
  assert.equal(actual.settings[key],"0");
  assert.equal(actual.settings[bottom],"2");
  assert.ok(!actual.unsupported.includes(bottom));
  const zeroBottom=resolve(child.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[bottom]:0}:p),selection).process;
  assert.equal(zeroBottom.settings[bottom],"0");
  assert.equal(result.process.settings[bottom],undefined);
  const sentinelParent=parent.map(p=>p.name==="fdm_process_common"?{...p,[bottom]:"-1"}:p);
  const sentinelChild=resolve(sentinelParent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:1}:p),selection).process;
  assert.equal(sentinelChild.settings[key],"1");
  assert.equal(sentinelChild.settings[bottom],"-1");
  assert.equal(sentinelChild.settings.enable_support,undefined);
  assert.ok(!sentinelChild.unsupported.includes(bottom));
  const explicitThree=resolve(sentinelParent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[bottom]:3}:p),selection).process;
  assert.equal(explicitThree.settings[bottom],"3");
  for(const bad of [-2,4,-1.5,1.5,["-1"],["2"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[bottom]:bad}:p),selection),/Invalid|outside/);
  assert.ok(!actual.unsupported.includes(key));
  assert.equal(actual.settings.enable_support,undefined);
  assert.equal(result.process.settings[key],undefined);
  for(const bad of [4,-1,"1.5",["2"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: top and bottom interface count inheritance and independent zero");

{
  const key="support_bottom_interface_spacing",top="support_interface_spacing";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0",[top]:"0.5"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0");
  const actual=resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0.8}:p),selection).process;
  assert.equal(actual.settings[key],"0.8");assert.equal(actual.settings[top],"0.5");
  assert.equal(actual.settings.enable_support,undefined);
  assert.equal(result.process.settings[key],undefined);
  assert.ok(!actual.unsupported.includes(key));
  for(const bad of [-1,0.1,0.81,"0.2345","50%",["0.5"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: independent bottom interface spacing inheritance and explicit zero");

{
  const key="support_base_pattern";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"default"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"default");
  for(const pattern of ["rectilinear","honeycomb"]){
    const actual=resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:pattern}:p),selection).process;
    assert.equal(actual.settings[key],pattern);assert.ok(!actual.unsupported.includes(key));
    assert.equal(actual.settings.enable_support,undefined);
  }
  assert.equal(result.process.settings[key],undefined);
  for(const value of ["rectilinear-grid","lightning","hollow","Default","Rectilinear"," honeycomb","",0,true,null,["default"]])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:value}:p),selection),/Invalid native process enum/);
}
console.log("PASS: normal support base pattern inheritance, omission and rejection");

{
  const key="support_interface_pattern";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"auto",support_base_pattern:"honeycomb"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"auto");
  for(const pattern of ["rectilinear","concentric"]){
    const actual=resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:pattern}:p),selection).process;
    assert.equal(actual.settings[key],pattern);assert.ok(!actual.unsupported.includes(key));
    assert.equal(actual.settings.support_base_pattern,"honeycomb");
    assert.equal(actual.settings.enable_support,undefined);
  }
  assert.equal(result.process.settings[key],undefined);
  for(const value of ["spiralinset","rectilinear_interlaced","grid","default","Auto","Rectilinear"," concentric","",0,true,null,["auto"]])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:value}:p),selection),/Invalid native process enum/);
}
console.log("PASS: support interface pattern inheritance, independence, omission and rejection");

{
  const key="support_bottom_z_distance",spacing="support_bottom_interface_spacing";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.2",[spacing]:"0.5"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.2");
  const actual=resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0.8}:p),selection).process;
  assert.equal(actual.settings[key],"0.8");assert.equal(actual.settings[spacing],"0.5");
  assert.equal(actual.settings.enable_support,undefined);assert.equal(result.process.settings[key],undefined);
  assert.ok(!actual.unsupported.includes(key));
  const zero=resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0}:p),selection).process;
  assert.equal(zero.settings[key],"0");assert.equal(zero.settings[spacing],"0.5");
  assert.equal(zero.settings.enable_support,undefined);
  for(const bad of [-1,0.001,0.199,0.801,"0.2345","50%",["0.5"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: positive bottom Z gap inheritance, omission and independent interface spacing");

{
  const key="support_top_z_distance",other="support_bottom_z_distance";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.15",[other]:"0.2"}:p);
  assert.throws(()=>resolve(parent,selection),/Invalid|outside/);
  const leaf=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0.2"}:p);
  const effective=resolve(leaf,selection).process;
  assert.equal(effective.settings[key],"0.2");assert.equal(effective.settings[other],"0.2");
  assert.equal(effective.settings.enable_support,undefined);assert.equal(result.process.settings[key],undefined);
  assert.ok(!effective.unsupported.includes(key));
  const zero=resolve(leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0}:p),selection).process;
  assert.equal(zero.settings[key],"0");assert.equal(zero.settings[other],"0.2");
  assert.equal(zero.settings.enable_support,undefined);
  for(const bad of [-1,0.001,0.15,0.199,0.801,"0.2345","50%",["0.5"],null,true])
    assert.throws(()=>resolve(leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
  const changed=resolve(leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:0.8}:p),selection).process;
  assert.equal(changed.settings[key],"0.8");assert.equal(changed.settings[other],"0.2");
}
console.log("PASS: effective top Z gap inheritance, shadowed common .15, omission and independent bottom gap");

{
  const key="support_object_xy_distance",other="support_bottom_z_distance";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0.5",[other]:"0.2",support_object_first_layer_gap:"0.7"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0.5");
  const leaf=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0.35"}:p);
  const actual=resolve(leaf,selection).process;
  assert.equal(actual.settings[key],"0.35");assert.equal(actual.settings[other],"0.2");
  assert.equal(actual.settings.enable_support,undefined);assert.equal(result.process.settings[key],undefined);
  assert.ok(!actual.unsupported.includes(key));assert.ok(!actual.unsupported.includes("support_object_first_layer_gap"));
  const first="support_object_first_layer_gap";
  assert.equal(actual.settings[first],"0.7");assert.equal(result.process.settings[first],undefined);
  const firstLeaf=leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[first]:"0.6"}:p);
  const firstActual=resolve(firstLeaf,selection).process;
  assert.equal(firstActual.settings[first],"0.6");assert.equal(firstActual.settings[key],"0.35");
  for(const bad of [0,0.199,1.201,"0.2345","50%",["0.6"],null,true])
    assert.throws(()=>resolve(firstLeaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[first]:bad}:p),selection),/Invalid|outside/);
  for(const bad of [0,0.199,1.201,"0.2345","50%",["0.6"],null,true])
    assert.throws(()=>resolve(parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: bounded support XY gap inheritance, omission and independent first-layer gap validation");

{
  const key="raft_first_layer_expansion",gap="support_object_first_layer_gap";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"2",[gap]:"0.6"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"2");
  assert.equal(result.process.settings[key],undefined);
  const leaf=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0"}:p);
  const actual=resolve(leaf,selection).process;
  assert.equal(actual.settings[key],"0");assert.equal(actual.settings[gap],"0.6");
  assert.equal(actual.settings.enable_support,undefined);assert.ok(!actual.unsupported.includes(key));
  for(const bad of [-1,4.001,"0.1234","50%",["2"],null,true])
    assert.throws(()=>resolve(leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: first-layer expansion inheritance, explicit zero, independent gap and omission");

{
  const key="support_expansion",base="raft_first_layer_expansion";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"1",[base]:"2"}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"1");
  assert.equal(result.process.settings[key],undefined);
  const leaf=parent.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:"0"}:p);
  const actual=resolve(leaf,selection).process;
  assert.equal(actual.settings[key],"0");assert.equal(actual.settings[base],"2");
  assert.equal(actual.settings.enable_support,undefined);assert.ok(!actual.unsupported.includes(key));
  for(const bad of [-4,-1,1.001,"0.1234","50%",["1"],null,true])
    assert.throws(()=>resolve(leaf.map(p=>p.name==="0.16mm Fine @TestPrinter"?{...p,[key]:bad}:p),selection),/Invalid|outside/);
}
console.log("PASS: normal expansion inheritance, explicit zero, independent base expansion and omission");

 // A witnessed model-alignment scalar may come from the selected process
 // chain, but omission is not a request to synthesize the native default.
{
  const key="align_infill_direction_to_model";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"1"}:p);
  const child=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  const inherited=resolve(parent,selection).process;
  assert.equal(inherited.settings[key],"1");
  assert.ok(!inherited.unsupported.includes(key));
  for(const flag of ["0","1"]){
    const resolved=resolve(child(flag),selection).process;
    assert.equal(resolved.settings[key],flag);
    assert.equal(resolved.settings.layer_height,result.process.settings.layer_height);
    assert.ok(!resolved.unsupported.includes(key));
  }
  assert.ok(!Object.hasOwn(result.process.settings,key));
  for(const bad of [null,0,1,true,false,["1"],[],"true","false","1\n"," 1","2",""])
    assert.throws(()=>resolve(child(bad),selection),/Invalid native process enum/);
}
console.log("PASS: model alignment exact scalar inheritance, child OFF, absent default and rejected malformed values");

// The pinned CR-10 precise-wall flag is admitted only for explicit Classic
// InnerOuter. Nearest child definition wins; no default or context inference.
{
  const key="precise_outer_wall";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"1",wall_generator:"classic",wall_sequence:"inner wall/outer wall"}:p);
  const leaf=changes=>parent.map(p=>p.name===selection.process?{...p,...changes}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"1");
  const off=resolve(leaf({[key]:"0"}),selection).process;
  assert.equal(off.settings[key],"0");assert.ok(!off.unsupported.includes(key));
  assert.ok(!Object.hasOwn(result.process.settings,key));
  for(const changes of [{wall_generator:"arachne"},{wall_sequence:"outer wall/inner wall"},{wall_sequence:"inner-outer-inner wall"}]){
    const other=resolve(leaf(changes),selection).process;
    assert.ok(!Object.hasOwn(other.settings,key));assert.ok(other.unsupported.includes(key));
  }
  for(const bad of [0,1,true,false,null,["1"],"2","1\n"," 1"])
    assert.throws(()=>resolve(leaf({[key]:bad}),selection),/native enum/);
  const missing=profiles.map(p=>p.name===selection.process?{...p,[key]:"0"}:p);
  const absent=resolve(missing,selection).process;
  assert.ok(!Object.hasOwn(absent.settings,key));assert.ok(absent.unsupported.includes(key));
}
console.log("PASS: precise-wall inheritance restricted to explicit Classic InnerOuter");


// Support OFF alone is safe to inherit; ON and malformed native tokens
// remain unsupported, with no fallback to a parent's OFF.
{
  const key="enable_support";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,[key]:"0"}:p);
  const leaf=value=>parent.map(p=>p.name===selection.process?{...p,[key]:value}:p);
  assert.equal(resolve(parent,selection).process.settings[key],"0");
  assert.ok(!resolve(parent,selection).process.unsupported.includes(key));
  assert.equal(resolve(leaf("0"),selection).process.settings[key],"0");
  assert.ok(!Object.hasOwn(result.process.settings,key));
  for(const value of ["1",0,1,true,false,null,["0"]," 0","0\n"]){
    const actual=resolve(leaf(value),selection).process;
    assert.ok(!Object.hasOwn(actual.settings,key));
    assert.ok(actual.unsupported.includes(key));
  }
  const childOff=leaf("0").map(p=>p.name==="fdm_process_common"?{...p,[key]:"1"}:p);
  assert.equal(resolve(childOff,selection).process.settings[key],"0");
}
console.log("PASS: inherited support OFF only; nearest unsupported child is never replaced by parent OFF");


// Normal-auto is only admitted with an explicit resolved support OFF.
{
  const key="support_type";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,enable_support:"0",[key]:"normal(auto)"}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  const inherited=resolve(parent,selection).process;
  assert.equal(inherited.settings[key],"normal(auto)");assert.ok(!inherited.unsupported.includes(key));
  assert.equal(resolve(leaf({[key]:"normal(auto)"}),selection).process.settings[key],"normal(auto)");
  assert.equal(result.process.settings[key],undefined);
  for(const extra of [{enable_support:"1"},{enable_support:0},...[ "tree(auto)","normal(manual)","tree(manual)","normal(auto) ",["normal(auto)"],null,true ].map(value=>({[key]:value}))]){
    const actual=resolve(leaf(extra),selection).process;
    assert.equal(actual.settings[key],undefined);assert.ok(actual.unsupported.includes(key));
  }
  const withoutToggle=parent.map(p=>{const {enable_support,...rest}=p;return rest;});
  assert.equal(resolve(withoutToggle,selection).process.settings[key],undefined);
}
console.log("PASS: inherited normal-auto support strategy only in explicit OFF context");

// Collection-only default style, preserving explicit OFF and normal-auto context.
{
  const key="support_style";
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,enable_support:"0",support_type:"normal(auto)",[key]:"default"}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  const inherited=resolve(parent,selection).process;
  assert.equal(inherited.settings[key],"default");assert.ok(!inherited.unsupported.includes(key));
  assert.equal(resolve(leaf({[key]:"default"}),selection).process.settings[key],"default");
  assert.equal(result.process.settings[key],undefined);
  for(const extra of [{enable_support:"1"},{support_type:"tree(auto)"},...["grid","snug","organic","default ",["default"],null,true].map(value=>({[key]:value}))]){
    const actual=resolve(leaf(extra),selection).process;
    assert.equal(actual.settings[key],undefined);assert.ok(actual.unsupported.includes(key));
  }
}
console.log("PASS: inherited default support style only with explicit OFF and normal-auto");


// Restricted region defaults: nearest definition wins; no synthetic defaults.
{
  const expected={support_on_build_plate_only:"0",support_critical_regions_only:"0",support_remove_small_overhang:"1",bridge_no_support:"0",support_angle:"0",support_interface_loop_pattern:"0",independent_support_layer_height:"1",support_filament:"0",support_interface_filament:"0",support_interface_not_for_body:"1",raft_layers:"0",enforce_support_layers:"0",raft_contact_distance:"0.1",raft_expansion:"1.5",raft_first_layer_density:"90%",max_bridge_length:"10",tree_support_auto_brim:"1",tree_support_brim_width:"3",tree_support_branch_angle_organic:"40",tree_support_angle_slow:"25",tree_support_tip_diameter:"0.8",tree_support_top_rate:"30%",tree_support_branch_diameter_organic:"2",tree_support_branch_distance_organic:"1",tree_support_branch_diameter:"2",tree_support_branch_angle:"45",tree_support_branch_diameter_angle:"5",tree_support_branch_distance:"5",tree_support_wall_count:"0"};
  const context={enable_support:"0",support_type:"normal(auto)",support_style:"default"};
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...context,...expected}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  for(const [key,value] of Object.entries(expected)){
    const inherited=resolve(parent,selection).process;
    assert.equal(inherited.settings[key],value);assert.ok(!inherited.unsupported.includes(key));
    assert.equal(resolve(leaf({[key]:value}),selection).process.settings[key],value);
    assert.equal(result.process.settings[key],undefined);
    for(const extra of [{enable_support:"1"},{support_type:"tree(auto)"},{support_style:"grid"},
      ...[value==="0"?"1":"0",Number(value),true,false,null,[value],value+" ",...(value.endsWith("%")?[value.slice(0,-1),"91%"]:[])].map(v=>({[key]:v}))]){
      const actual=resolve(leaf(extra),selection).process;
      assert.ok(!Object.hasOwn(actual.settings,key));assert.ok(actual.unsupported.includes(key));
    }
  }
}
console.log("PASS: explicit inherited pinned support region/layout/material and raft defaults; no fallback or implicit activation");

// Disabled ironing is independently gated: nearest selector/value wins.
{
  const expected={ironing_type:"no ironing",ironing_flow:"15%",ironing_spacing:"0.1",ironing_speed:"20",ironing_angle:"0",ironing_pattern:"rectilinear"};
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...expected}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  for(const [key,value] of Object.entries(expected)){
    const inherited=resolve(parent,selection).process;
    assert.equal(inherited.settings[key],value);assert.ok(!inherited.unsupported.includes(key));
    assert.equal(resolve(leaf({[key]:value}),selection).process.settings[key],value);
    assert.equal(result.process.settings[key],undefined);
    for(const bad of ["top",0,true,null,[value],value+" ",...(value.endsWith("%")?[value.slice(0,-1)]:[])]){
      const rejected=resolve(leaf({[key]:bad}),selection).process;
      assert.ok(!Object.hasOwn(rejected.settings,key));assert.ok(rejected.unsupported.includes(key));
    }
  }
  const legacy=resolve(leaf({ironing_angle:"-1",ironing_pattern:"zig-zag"}),selection).process;
  assert.equal(legacy.settings.ironing_angle,"0");
  assert.equal(legacy.settings.ironing_pattern,"rectilinear");
  assert.equal(legacy.record.ironing_angle,"-1");
  assert.equal(legacy.record.ironing_pattern,"zig-zag");
  for(const key of ["ironing_angle","ironing_pattern"])assert.ok(!legacy.unsupported.includes(key));
  for(const [key,bad] of [["ironing_angle","-2"],["ironing_angle","360"],["ironing_pattern","concentric"]]){
    const rejected=resolve(leaf({[key]:bad}),selection).process;
    assert.equal(rejected.settings[key],undefined);assert.ok(rejected.unsupported.includes(key));
  }
  const enabled=resolve(leaf({ironing_type:"top"}),selection).process;
  for(const key of Object.keys(expected)){
    assert.ok(!Object.hasOwn(enabled.settings,key));assert.ok(enabled.unsupported.includes(key));
  }
  const missing=resolve(profiles.map(p=>p.name===selection.process?{...p,ironing_flow:"15%"}:p),selection).process;
  assert.ok(missing.unsupported.includes("ironing_flow"));assert.equal(missing.settings.ironing_flow,undefined);
  const overridden=resolve(leaf({ironing_speed:"15"}),selection).process;
  assert.equal(overridden.settings.ironing_speed,undefined);assert.ok(overridden.unsupported.includes("ironing_speed"));
}
console.log("PASS: disabled ironing exact tokens; nearest child and missing selector fail closed");

 
// Pinned spiral OFF settings; smoothing remains inactive and percent units survive.
{
  const expected={spiral_mode:"0",spiral_mode_smooth:"0",spiral_mode_max_xy_smoothing:"200%"};
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...expected}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  for(const [key,value] of Object.entries(expected)){
    const inherited=resolve(parent,selection).process;
    assert.equal(inherited.settings[key],value);assert.ok(!inherited.unsupported.includes(key));
    assert.equal(resolve(leaf({[key]:value}),selection).process.settings[key],value);
    assert.equal(result.process.settings[key],undefined);
    for(const bad of ["1",0,true,null,[value],value+" ",...(value.endsWith("%")?["200","201%"]:[])]){
      const rejected=resolve(leaf({[key]:bad}),selection).process;
      assert.ok(!Object.hasOwn(rejected.settings,key));assert.ok(rejected.unsupported.includes(key));
    }
  }
  const enabled=resolve(leaf({spiral_mode:"1"}),selection).process;
  for(const key of Object.keys(expected)){
    assert.ok(!Object.hasOwn(enabled.settings,key));assert.ok(enabled.unsupported.includes(key));
  }
  const missing=resolve(profiles.map(p=>p.name===selection.process?{...p,spiral_mode_max_xy_smoothing:"200%"}:p),selection).process;
  assert.ok(missing.unsupported.includes("spiral_mode_max_xy_smoothing"));
  assert.equal(missing.settings.spiral_mode_max_xy_smoothing,undefined);
}
console.log("PASS: spiral OFF exact tokens, nearest child and missing selector fail closed");

// Preserve pinned geometry-modification OFF tokens, never synthesize a selector.
{
  const expected={make_overhang_printable:"0",make_overhang_printable_angle:"55",make_overhang_printable_hole_size:"0"};
  const parent=profiles.map(p=>p.name==="fdm_process_common"?{...p,...expected}:p);
  const leaf=extra=>parent.map(p=>p.name===selection.process?{...p,...extra}:p);
  for(const [key,value] of Object.entries(expected)){
    const inherited=resolve(parent,selection).process;
    assert.equal(inherited.settings[key],value);assert.ok(!inherited.unsupported.includes(key));
    assert.equal(resolve(leaf({[key]:value}),selection).process.settings[key],value);
    assert.equal(result.process.settings[key],undefined);
    for(const bad of ["1",0,true,null,[value],value+" ",...(key.endsWith("angle")?["54","55%","91"]:[])]){
      const rejected=resolve(leaf({[key]:bad}),selection).process;
      assert.ok(!Object.hasOwn(rejected.settings,key));assert.ok(rejected.unsupported.includes(key));
    }
  }
  const enabled=resolve(leaf({make_overhang_printable:"1"}),selection).process;
  for(const key of Object.keys(expected)){
    assert.ok(!Object.hasOwn(enabled.settings,key));assert.ok(enabled.unsupported.includes(key));
  }
  const missing=resolve(profiles.map(p=>p.name===selection.process?{...p,make_overhang_printable_angle:"55"}:p),selection).process;
  assert.ok(missing.unsupported.includes("make_overhang_printable_angle"));
  assert.equal(missing.settings.make_overhang_printable_angle,undefined);
}
console.log("PASS: overhang modification OFF exact tokens and fail-closed inheritance");

 // Prime tower OFF child must override ON ancestors without synthesizing fields.
{
  const expected={enable_prime_tower:"0",prime_tower_width:"60",prime_tower_brim_width:"3",prime_volume:"45",wipe_tower_bridging:"10",wipe_tower_cone_angle:"0",wipe_tower_extra_spacing:"100%",wipe_tower_no_sparse_layers:"0",wipe_tower_rotation_angle:"0",flush_into_infill:"0",flush_into_support:"1"};
  const parents=profiles.map(p=>p.name==="fdm_process_common"?{...p,...expected,enable_prime_tower:"1"}:p);
  const leaf=extra=>parents.map(p=>p.name===selection.process?{...p,...extra}:p);
  for(const key of Object.keys(expected)){
    const off=resolve(leaf({enable_prime_tower:"0"}),selection).process;
    assert.equal(off.settings[key],expected[key]);assert.ok(!off.unsupported.includes(key));
    const enabled=resolve(parents,selection).process;
    assert.ok(!Object.hasOwn(enabled.settings,key));assert.ok(enabled.unsupported.includes(key));
    for(const bad of [expected[key]==="1"?"0":"1",0,true,null,[expected[key]],expected[key]+" "]){
      const rejected=resolve(leaf({enable_prime_tower:"0",[key]:bad}),selection).process;
      assert.ok(!Object.hasOwn(rejected.settings,key));assert.ok(rejected.unsupported.includes(key));
    }
  }
  const missing=resolve(profiles.map(p=>p.name===selection.process?{...p,prime_tower_width:"60"}:p),selection).process;
  assert.ok(missing.unsupported.includes("prime_tower_width"));
  const missingSpacingSelector=resolve(profiles.map(p=>p.name===selection.process?{...p,wipe_tower_extra_spacing:"100%"}:p),selection).process;
  assert.ok(missingSpacingSelector.unsupported.includes("wipe_tower_extra_spacing"));
  for(const bad of ["100","101%","99%",100]){
    const rejected=resolve(leaf({enable_prime_tower:"0",wipe_tower_extra_spacing:bad}),selection).process;
    assert.ok(!Object.hasOwn(rejected.settings,"wipe_tower_extra_spacing"));
    assert.ok(rejected.unsupported.includes("wipe_tower_extra_spacing"));
  }
  const explicitOnly=resolve(profiles.map(p=>p.name===selection.process?{...p,enable_prime_tower:"0"}:p),selection).process;
  assert.equal(explicitOnly.settings.enable_prime_tower,"0");
  assert.ok(!Object.hasOwn(explicitOnly.settings,"prime_tower_width"));
  assert.ok(!Object.hasOwn(explicitOnly.settings,"flush_into_support"));
  const objectScope=resolve(leaf({enable_prime_tower:"0",flush_into_objects:"0"}),selection).process;
  assert.ok(objectScope.unsupported.includes("flush_into_objects"));
  assert.ok(!Object.hasOwn(objectScope.settings,"flush_into_objects"));
}
console.log("PASS: prime tower OFF child overrides ON ancestor; missing and invalid tokens fail closed");

// Explicit zero floors only; nearest unsupported value must not revive a parent.
for(const key of ["machine_min_extruding_rate","machine_min_travel_rate"]) {
  const family=(parent,child)=>resolveOrcaProfileFamily([
    {type:"machine",name:"zero parent",nozzle_diameter:"0.4",printable_height:"250",...parent},
    {type:"machine",name:"zero child",inherits:"zero parent",...child}
  ],"machine","zero child");
  const accepted=family({[key]:["0","0"]},{[key]:"0,0"});
  assert.equal(accepted.settings[key],"0,0");
  assert.ok(!accepted.unsupported.includes(key));
  assert.equal(family({[key]:"0,0"},{}).settings[key],"0,0");
  assert.equal(family({},{}).settings[key],undefined);
  for(const bad of ["0","0,1","1,0","-1,0","0,0,0","0,0\n",["0","0"],null,0]) {
    const rejected=family({[key]:"0,0"},{[key]:bad});
    assert.equal(rejected.settings[key],undefined);
    assert.ok(rejected.unsupported.includes(key));
  }
}
console.log("PASS: exact pinned zero minimum feedrates and no invalid-child fallback");

 // Relative E and layer scripts must remain unsupported in the normal adapter
 // until the paired native validation and output witnesses are established.
 {
   const family=resolveOrcaProfileFamily([
     {type:"machine",name:"relative base",nozzle_diameter:"0.4",printable_height:"250",use_relative_e_distances:"1"},
     {type:"machine",name:"relative child",inherits:"relative base",before_layer_change_gcode:"G92 E0\n"}
   ],"machine","relative child");
   for(const key of ["use_relative_e_distances","before_layer_change_gcode"]){
     assert.equal(family.settings[key],undefined);
     assert.ok(family.unsupported.includes(key));
   }
 }
 console.log("PASS: relative E and executable layer script remain outside restricted collection");

// Exact pinned reset pair only, with complete witnessed legacy Marlin envelope.
{
  const template=";BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n";
  const pair={use_relative_e_distances:"1",before_layer_change_gcode:template};
  const envelope={gcode_flavor:"marlin",emit_machine_limits_to_gcode:"1"};
  for(const key of ["machine_max_acceleration_extruding","machine_max_acceleration_travel","machine_max_acceleration_retracting",
    ...["acceleration","speed","jerk"].flatMap(kind=>["x","y","z","e"].map(axis=>"machine_max_"+kind+"_"+axis))])
    envelope[key]=["1,2","1,2"];
  const resolve=(parent,child={})=>resolveOrcaProfileFamily([
    {type:"machine",name:"pair parent",nozzle_diameter:"0.4",printable_height:"250",...parent},
    {type:"machine",name:"pair child",inherits:"pair parent",...child}
  ],"machine","pair child");
  const accepted=resolve({...envelope,use_relative_e_distances:"1"},{before_layer_change_gcode:template});
  for(const [key,value] of Object.entries(pair)){
    assert.equal(accepted.settings[key],value);
    assert.ok(!accepted.unsupported.includes(key));
  }
  for(const child of [{use_relative_e_distances:"0"},{use_relative_e_distances:1},
    {before_layer_change_gcode:template+"M104 S290\n"},{before_layer_change_gcode:null},
    {before_layer_change_gcode:template.replaceAll("\n","\r\n")},{gcode_flavor:"marlin2"},
    {emit_machine_limits_to_gcode:"0"},{machine_max_speed_x:["1"]}]){
    const rejected=resolve({...envelope,...pair},child);
    for(const key of Object.keys(pair)){
      assert.equal(rejected.settings[key],undefined);
      assert.ok(rejected.unsupported.includes(key));
    }
  }
  for(const key of Object.keys(pair)){
    const missing={...envelope,...pair};delete missing[key];
    const rejected=resolve(missing);
    for(const k of Object.keys(pair))assert.equal(rejected.settings[k],undefined);
  }
}
console.log("PASS: exact relative E reset pair requires complete witnessed legacy Marlin context");

 // Explicit firmware retraction OFF: no synthesized default or invalid-child fallback.
{
  const key="use_firmware_retraction";
  const family=(parent,child)=>resolveOrcaProfileFamily([
    {type:"machine",name:"firmware parent",nozzle_diameter:"0.4",printable_height:"250",...parent},
    {type:"machine",name:"firmware child",inherits:"firmware parent",...child}
  ],"machine","firmware child");
  for(const [parent,child] of [[{[key]:"0"},{}],[{[key]:"1"},{[key]:"0"}]]){
    const accepted=family(parent,child);
    assert.equal(accepted.settings[key],"0");
    assert.ok(!accepted.unsupported.includes(key));
  }
  assert.equal(family({},{}).settings[key],undefined);
  for(const bad of ["1","false","0 ","0\n",0,false,["0"],null]){
    const rejected=family({[key]:"0"},{[key]:bad});
    assert.equal(rejected.settings[key],undefined);
    assert.ok(rejected.unsupported.includes(key));
  }
}
console.log("PASS: explicit firmware retraction OFF only; invalid child does not revive parent");

 // Only the exact source-pinned neutral Z offset is supported.
{
  const key="z_offset";
  const family=(parent,child)=>resolveOrcaProfileFamily([
    {type:"machine",name:"offset parent",nozzle_diameter:"0.4",printable_height:"250",...parent},
    {type:"machine",name:"offset child",inherits:"offset parent",...child}
  ],"machine","offset child");
  for(const [parent,child] of [[{[key]:"0"},{}],[{[key]:"0.1"},{[key]:"0"}]]){
    const accepted=family(parent,child);
    assert.equal(accepted.settings[key],"0");
    assert.ok(!accepted.unsupported.includes(key));
  }
  assert.equal(family({},{}).settings[key],undefined);
  for(const bad of ["0.1","-0.1","0.0","-0","0 ","0\n",0,false,["0"],null]){
    const rejected=family({[key]:"0"},{[key]:bad});
    assert.equal(rejected.settings[key],undefined);
    assert.ok(rejected.unsupported.includes(key));
  }
}
console.log("PASS: exact neutral Z offset only; invalid child does not revive parent");

// Profile family identifiers are exact JSON string tokens. Arrays that
// stringify to a valid type and Object.prototype names are not domains.
{
  for(const type of [["machine"],["filament"],["process"],"constructor","toString","__proto__",null,42,{}, "Machine"]){
    const malformed=[...profiles,{type,name:"unselected malformed record"}];
    assert.throws(()=>resolve(malformed,selection),/Unknown Orca profile type/);
    assert.throws(()=>resolveOrcaProfileFamily(malformed,"machine",selection.machine),/Unknown Orca profile type/);
  }
  const disguised=profiles.map(p=>p.name===selection.machine?{...p,type:["machine"]}:p);
  assert.throws(()=>resolve(disguised,selection),/Unknown Orca profile type/);
  for(const type of [["machine"],"constructor","__proto__"])
    assert.throws(()=>resolveOrcaProfileFamily(profiles,type,selection.machine),/Unknown Orca profile type/);
  assert.equal(resolve(profiles,selection).machine.name,selection.machine);
}
console.log("PASS: exact profile domain strings reject coercion and inherited property names in both resolvers");
