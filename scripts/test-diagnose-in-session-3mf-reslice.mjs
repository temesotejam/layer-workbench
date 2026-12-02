// Pure Node regression for in-session import/edit/slice orchestration.
// Mock G-code is synthetic; ONLY the separate isolated Chrome job tests WASM.
import assert from 'node:assert/strict';
import {diagnoseImported3mfInSessionReslice,sliceBoundedSyntheticGcode,sliceSyntheticCubeEvidence}
  from './diagnose-in-session-3mf-reslice.mjs';

const makeGcode=(x,width=20,y=90,height=20,levels=[5,10,15],siblingLevels=null)=>{
  let e=1;
  // Closed inset rectangles provide independent XY edge evidence on each
  // interior layer; a single horizontal line cannot establish a cube width.
  const outline=(lo,w,z,lowY=90,h=20)=>{
    const a=lo+0.4,b=lo+w-0.4,c=lowY+0.4,d=lowY+h-0.4;
    return [
      `G0 X${a} Y${c} Z${z}`,
      `G1 X${b} Y${c} E${++e}`,
      `G1 X${b} Y${d} E${++e}`,
      `G1 X${a} Y${d} E${++e}`,
      `G1 X${a} Y${c} E${++e}`,
    ];
  };
  return ['G21','G90','M82','G1 X90 Y95 Z0.2','G1 X100 Y95 E1',
    ...(siblingLevels===null
      ?levels.flatMap(z=>[...outline(90,20,z),...outline(x,width,z,y,height)])
      :[...siblingLevels.flatMap(z=>outline(90,20,z)),...levels.flatMap(z=>outline(x,width,z,y,height))]),
    '','; synthetic unit test, not machine instructions '.repeat(8)
  ].join('\n');
};
const cloned=x=>JSON.parse(JSON.stringify(x));
const matrix=x=>[1,0,0,x,0,1,0,90,0,0,1,0,0,0,0,1];
const source=new Uint8Array(400);source.set([0x50,0x4b]);
function mockedEngine({stale=false,staleScale=false,staleRotation=false,badConfig=false,ignoreUndo=false}={}){
  const calls=[];
  let manifest={
    schemaVersion:'0.7.0',
    plates:[{id:'plate-0',index:0}],
    objects:[{id:'o0'},{id:'o1'}],
    instances:[
      {id:'i0',transform:{matrix:matrix(90)}},
      {id:'i1',transform:{matrix:matrix(150)}}
    ]
  };
  const heap=new Uint8Array(10000);
  let moved=false,scaled=false,rotated=false,disposed=false;
  const module={
    HEAPU8:heap,_malloc:()=>32,_free:()=>{},
    _orcawasm_project_edit_instance_transform:(handle,pointer,len)=>{
      assert.equal(handle,123);
      const obj=JSON.parse(new TextDecoder().decode(heap.slice(pointer,pointer+len)));
      assert.equal(obj.instanceId,'i1');
      assert.ok(obj.matrix[3]===180 || obj.matrix[3]===150);
      assert.ok(obj.matrix[0]===1 || obj.matrix[0]===0.5 || obj.matrix[0]===0);
      if(obj.matrix[0]===0) assert.deepEqual(obj.matrix.slice(0,8),[0,-1,0,150,0.5,0,0,90]);
      if(obj.matrix[3]===150 && obj.matrix[0]===1 && ignoreUndo){
        calls.push('privateUndoIgnored');
        return 0; // deliberately broken native behavior
      }
      manifest.instances[1].transform.matrix=obj.matrix;
      moved=obj.matrix[3]===180;
      scaled=obj.matrix[0]===0.5;
      rotated=obj.matrix[0]===0;
      calls.push(moved?'privateEdit':scaled?'privateScale':rotated?'privateRotate':'privateUndo');
      return 0;
    }
  };
  const session={
    binding:{module},live:()=>123,
    initProfile:async(format,bytes)=>{
      assert.equal(format,'project.3mf');
      assert.deepEqual(bytes,source);calls.push('initProfile');
    },
    getManifest:async()=>cloned(manifest),
    applyProfile:async(format,bytes)=>{
      assert.equal(format,'orca.native-json');
      const cfg=JSON.parse(new TextDecoder().decode(bytes));
      assert.equal(cfg.use_relative_e_distances,0);
      assert.equal(cfg.bed_size_x,256);
      calls.push('applyProfile');
      if(badConfig) throw Error('config refused');
    },
    slice:async request=>{
      assert.equal(request.plateSelection,'selected');
      assert.deepEqual(request.plateIds,['plate-0']);
      calls.push('slice');
      return {schemaVersion:'0.7.0',plateResults:[
        {plateId:'plate-0',assets:[{kind:'gcode',id:'test-gcode'}]}
      ]};
    },
    getAsset:async()=>{
      calls.push('getAsset');
      const narrowX=(scaled&&!staleScale)||(rotated&&staleRotation);
      const narrowY=rotated&&!staleRotation;
      const x=stale?150:moved?180:narrowX?155:150;
      return new TextEncoder().encode(makeGcode(x,narrowX?10:20,narrowY?95:90,narrowY?10:20));
    },
    setObjects:()=>{throw Error('UNSAFE: setObjects called');},
    export:()=>{throw Error('UNSAFE: archive export called');},
    dispose:async()=>{calls.push('dispose');disposed=true;},
  };
  return {engine:{
    createSession:async()=>{calls.push('createSession');return session;},
    threeMfToStl:()=>{throw Error('UNSAFE: flatten called');},
  },calls,isDisposed:()=>disposed};
}
const happy=mockedEngine();
const report=await diagnoseImported3mfInSessionReslice(happy.engine,source);
assert.equal(report.status,'PASS');
assert.equal(report.imported3mfReslicedInSameSession,true);
assert.equal(report.editUndoReslicedInSameSession,true);
assert.equal(report.centeredLocalXScaleReslicedInSameSession,true);
assert.equal(report.centeredScaledZRotationReslicedInSameSession,true);
assert.deepEqual(report.rotated.widths.target.boundsMm,[150.4,169.6,95.4,104.6]);
assert.deepEqual(report.rotated.widths.sibling,report.before.widths.sibling);
assert.deepEqual(report.scaled.widths.target.boundsMm,[155.4,164.6,90.4,109.6]);
assert.deepEqual(report.scaled.widths.sibling,report.before.widths.sibling);
assert.deepEqual(report.restored.widths,report.before.widths);
assert.deepEqual(report.restored.regions,report.before.regions);
assert.deepEqual(report.restored.regionLayers,report.before.regionLayers);
assert.equal(report.persistentNativeModelMutation,false);
assert.equal(report.nativeDesktopGcodeParity,false);
assert.deepEqual(happy.calls,[
  'createSession','initProfile','applyProfile','slice','getAsset',
  'privateEdit','slice','getAsset',
  'privateScale','slice','getAsset',
  'privateRotate','slice','getAsset',
  'privateUndo','slice','getAsset','dispose'
]);
assert.equal(happy.isDisposed(),true);
const stale=mockedEngine({stale:true});
await assert.rejects(diagnoseImported3mfInSessionReslice(stale.engine,source),
  /Private scale deposition bounds mismatch: target/);
assert.equal(stale.isDisposed(),true);
const ignoredScale=mockedEngine({staleScale:true});
await assert.rejects(diagnoseImported3mfInSessionReslice(ignoredScale.engine,source),
  /Private scale deposition bounds mismatch: target/);
assert.equal(ignoredScale.isDisposed(),true);
const ignoredRotation=mockedEngine({staleRotation:true});
await assert.rejects(diagnoseImported3mfInSessionReslice(ignoredRotation.engine,source),
  /Private scale deposition bounds mismatch: target/);
assert.equal(ignoredRotation.isDisposed(),true);
const staleUndo=mockedEngine({ignoreUndo:true});
await assert.rejects(diagnoseImported3mfInSessionReslice(staleUndo.engine,source),
  /Undo did not restore/);
assert.equal(staleUndo.isDisposed(),true);
const invalid=mockedEngine({badConfig:true});
await assert.rejects(diagnoseImported3mfInSessionReslice(invalid.engine,source),
  /config refused/);
assert.equal(invalid.isDisposed(),true);
await assert.rejects(diagnoseImported3mfInSessionReslice(happy.engine,new Uint8Array(0)),
  /Invalid bounded/);
console.log('PASS: in-session Core 3MF slice → edit → scale → rotate → undo with strict multi-layer XY edge witnesses and stale edit/scale/rotation rejection');

// Selected-plate gate: reject ambiguous assets, wrong plate and native
// manifest changes after a slice, independently of geometry parsing.
for(const kind of ['wrongPlate','duplicateGcode','mutatedManifest','shortAsset']){
  const manifest={schemaVersion:'0.7.0',plates:[{id:'p'}],instances:[]};
  const session={getManifest:async()=>cloned(manifest),slice:async()=>{
    if(kind==='mutatedManifest')manifest.instances.push({id:'changed'});
    return {schemaVersion:'0.7.0',plateResults:[{plateId:kind==='wrongPlate'?'q':'p',
      assets:kind==='duplicateGcode'?[{kind:'gcode',id:'a'},{kind:'gcode',id:'b'}]:[{kind:'gcode',id:'a'}]}]};
  },getAsset:async()=>new Uint8Array(kind==='shortAsset'?20:300)};
  await assert.rejects(sliceBoundedSyntheticGcode(session));
}
console.log('PASS: bounded synthetic slice rejects wrong plate, duplicate G-code, native manifest mutation and short asset');

const previewMock=mockedEngine();
const previewSession=await previewMock.engine.createSession();
const aggregate=await sliceSyntheticCubeEvidence(previewSession);
assert.equal(aggregate.preview,undefined);
const withPreview=await sliceSyntheticCubeEvidence(previewSession,{includePreview:true});
assert.deepEqual(withPreview.evidence,aggregate);
assert.equal(withPreview.gcode,undefined);
assert.equal(withPreview.preview.extrusions,aggregate.extrusionSegments);
assert.ok(withPreview.preview.layers.length>=3);
assert.ok(withPreview.preview.segments<=200_000);
await previewSession.dispose();
console.log('PASS: explicit bounded parsed preview preserves evidence and does not expose raw G-code');

// A verified viewer pose must be matched by deposited edges, not merely by
// triangle readback or nonempty paths. Independent mock outlines expose stale
// full-size and incorrect native-centered half-scale output.
for(const [pose,x,width,pass] of [
  ['baseline',150,20,true],['moved',180,20,true],['half-x',150,10,true],
  ['half-x',150,20,false],['half-x',155,10,false],['moved',150,20,false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(makeGcode(x,width));
  try{
    if(pass){
      const result=await sliceSyntheticCubeEvidence(s,{targetPose:pose,includePreview:true});
      assert.equal(result.evidence.targetPose,pose);
      assert.deepEqual(result.evidence.widths.target.boundsMm,[x+0.4,x+width-0.4,90.4,109.6]);
      assert.equal(result.gcode,undefined);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:pose}),/deposition bounds mismatch/);
  }finally{await s.dispose();}
}
console.log('PASS: pose-specific multilayer deposition gate rejects stale and wrong-pivot scale paths');

// A positive witness in both expected boxes is insufficient when other
// interior extrusion is present. Reject extra objects, cross-box bridges,
// and stale deposition just beyond a scaled edge. Travel and first-layer
// priming remain outside the scope of this interior-only check.
for(const [label,pose,width,extra,pass] of [
  ['third footprint','baseline',20,'G0 X220 Y100 Z10\nG1 X230 Y100 E1',false],
  ['bridge','baseline',20,'G0 X100 Y100 Z10\nG1 X155 Y100 E1',false],
  ['outside Y','baseline',20,'G0 X155 Y120 Z10\nG1 X165 Y120 E1',false],
  ['stale scaled edge','half-x',10,'G0 X162 Y95 Z10\nG1 X165 Y95 E1',false],
  ['outside travel','baseline',20,'G0 X220 Y100 Z10\nG0 X230 Y100',true],
  ['first layer priming','baseline',20,'G0 X220 Y100 Z0.2\nG1 X230 Y100 E1',true],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(makeGcode(150,width)+'\nG92 E0\n'+extra+'\n');
  try{
    if(pass){
      const result=await sliceSyntheticCubeEvidence(s,{targetPose:pose,includePreview:true});
      assert.equal(result.evidence.widths.unexpectedInteriorSegments,0,label);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:pose,includePreview:true}),
      /deposition bounds mismatch|unexpected interior deposition/,label);
  }finally{await s.dispose();}
}
console.log('PASS: synthetic interior containment rejects extra footprint, crossing, out-of-Y and stale scaled-edge deposition; travel/priming allowed');

// The asymmetric rotated half-scale must deposit the shortened dimension
// along Y, not merely pass the old X bounds or rotate about the mesh center.
for(const [label,x,w,y,h,pass] of [
  ['quarter turn',150,20,90,10,true],
  ['stale unrotated scale',150,10,90,20,false],
  ['stale baseline',150,20,90,20,false],
  ['wrong centered pivot',150,20,95,10,false],
  ['wrong anchor X',130,20,90,10,false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(makeGcode(x,w,y,h));
  try{
    if(pass){
      const result=await sliceSyntheticCubeEvidence(s,{targetPose:'quarter-half-x',includePreview:true});
      assert.deepEqual(result.evidence.widths.target.boundsMm,[150.4,169.6,90.4,99.6]);
      assert.equal(result.evidence.widths.unexpectedInteriorSegments,0);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:'quarter-half-x',includePreview:true}),
      /deposition bounds mismatch|unexpected interior deposition/,label);
  }finally{await s.dispose();}
}
console.log('PASS: approved anchored quarter-turn footprint rejects stale, wrong-center and wrong-anchor paths');

// Independent fixed numeric expectations for all approved source transforms.
const {requireSyntheticPose,syntheticPoseFootprint}=await import('./synthetic-3mf-pose.mjs');
for(const [name,x,y,region] of [
  ['baseline',[150,170],[90,110],'original'],
  ['moved',[180,200],[90,110],'moved'],
  ['half-x',[150,160],[90,110],'original'],
  ['moved-half-x',[180,190],[90,110],'moved'],
  ['quarter-half-x',[150,170],[90,100],'original'],
])assert.deepEqual(syntheticPoseFootprint(name),{x,y,region});
const build=(x,sx=1)=>({matrix:[sx,0,0,0,0,1,0,0,0,0,1,0,x-128,-38,0,1]});
assert.equal(requireSyntheticPose([build(90),build(180,0.5)],true),'moved-half-x');
for(const [builds,edited] of [
  [[build(90),build(180,0.5)],false],
  [[build(91),build(180,0.5)],true],
  [[build(90),build(134,0.5)],true],
  [[build(90),build(180,0.6)],true],
])assert.throws(()=>requireSyntheticPose(builds,edited),/Synthetic reslice supports only/);
for(const name of ['toString','__proto__','unknown'])assert.throws(()=>syntheticPoseFootprint(name),/Unknown synthetic slice pose/);
for(const [x,width,pass] of [[180,10,true],[180,20,false],[150,10,false],[185,10,false]]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(makeGcode(x,width));
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:'moved-half-x',includePreview:true});
      assert.deepEqual(evidence.widths.target.boundsMm,[180.4,189.6,90.4,109.6]);
      assert.equal(evidence.regions.original,0);
      assert.equal(evidence.widths.unexpectedInteriorSegments,0);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:'moved-half-x'}),/deposition bounds mismatch|unexpected interior deposition/);
  }finally{await s.dispose();}
}
console.log('PASS: independent canonical source-corner footprints and moved half-X stale/pivot rejection');

// Independent oblique-square oracle: use explicit world coordinates, not
// the implementation's matrix or polygon, to construct the deposition.
const {syntheticPosePolygon,insideSyntheticPolygon}=await import('./synthetic-3mf-pose.mjs');
const obliqueBounds=[155,168.6602540378444,90,103.6602540378444];
const oblique=syntheticPoseFootprint('oblique-half-xy');
assert.ok([...oblique.x,...oblique.y].every((v,i)=>Math.abs(v-obliqueBounds[i])<1e-9));
assert.equal(oblique.region,'original');
const poly=syntheticPosePolygon('oblique-half-xy');
assert.equal(insideSyntheticPolygon(162,97,poly),true);
assert.equal(insideSyntheticPolygon(155.4,90.4,poly),false);
assert.equal(insideSyntheticPolygon(168.2,103.2,poly),false);
const obliqueMatrix=[0.4330127018922193,0.25,0,0,-0.25,0.4330127018922193,0,0,0,0,1,0,32,-38,0,1];
assert.equal(requireSyntheticPose([build(90),{matrix:obliqueMatrix}],true),'oblique-half-xy');
assert.throws(()=>requireSyntheticPose([build(90),{matrix:obliqueMatrix}],false),/Synthetic reslice supports only/);
const rotatedOutline=[[160.146410,90.546410],[168.113844,95.146410],[163.513844,103.113844],[155.546410,98.513844]];
function obliqueMockGcode(){
  let e=0;
  const outline=(points,z)=>[
    'G0 X'+points[0][0]+' Y'+points[0][1]+' Z'+z,
    ...[...points.slice(1),points[0]].map(([x,y])=>'G1 X'+x+' Y'+y+' E'+(++e))
  ];
  const sibling=[[90.4,90.4],[109.6,90.4],[109.6,109.6],[90.4,109.6]];
  return ['G21','G90','M82',...[5,10,15].flatMap(z=>[...outline(sibling,z),...outline(rotatedOutline,z)])].join('\n');
}
for(const [label,gcode,pass] of [
  ['rotated inset square',obliqueMockGcode(),true],
  ['same AABB but axis-aligned square',makeGcode(155,13.6602540378444,90,13.6602540378444),false],
  ['stray deposition within AABB but outside polygon',obliqueMockGcode()+'\nG92 E0\nG0 X155.4 Y90.4 Z10\nG1 X156 Y90.4 E1\n',false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const result=await sliceSyntheticCubeEvidence(s,{targetPose:'oblique-half-xy',includePreview:true});
      assert.equal(result.evidence.widths.unexpectedInteriorSegments,0);
      assert.ok(result.evidence.widths.target.edgeMatchedLayers>=3);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:'oblique-half-xy',includePreview:true}),/unexpected interior deposition/,label);
  }finally{await s.dispose();}
}
console.log('PASS: oblique convex footprint rejects deposition in empty AABB corners');

 // Independent Z-only fixtures: identical XY footprints, different heights.
const {syntheticPoseHeightBounds}=await import('./synthetic-3mf-pose.mjs');
assert.deepEqual(syntheticPoseHeightBounds('half-z'),[0,10]);
assert.deepEqual(syntheticPoseHeightBounds('baseline'),[0,20]);
const halfZMatrix=[1,0,0,0,0,1,0,0,0,0,0.5,0,22,-38,0,1];
assert.equal(requireSyntheticPose([build(90),{matrix:halfZMatrix}],true),'half-z');
assert.throws(()=>requireSyntheticPose([build(90),{matrix:halfZMatrix}],false),/Synthetic reslice supports only/);
const denseLevels=(from,to)=>Array.from({length:Math.round((to-from)/0.2)+1},(_,i)=>Number((from+i*0.2).toFixed(3)));
const targetDense=denseLevels(1,9.8),siblingDense=denseLevels(1,19.8);
function verticalMock(targetLevels,siblingLevels=siblingDense){
  let e=0;
  const outline=(x,z)=>[
    `G0 X${x+0.4} Y90.4 Z${z}`,
    `G1 X${x+19.6} Y90.4 E${++e}`,
    `G1 X${x+19.6} Y109.6 E${++e}`,
    `G1 X${x+0.4} Y109.6 E${++e}`,
    `G1 X${x+0.4} Y90.4 E${++e}`,
  ];
  return ['G21','G90','M82',...siblingLevels.flatMap(z=>outline(90,z)),
    ...targetLevels.flatMap(z=>outline(150,z))].join('\n');
}
const validVertical=verticalMock(targetDense);
for(const [label,gcode,pass] of [
  ['correct half-height',validVertical,true],
  ['stale full height',verticalMock(siblingDense),false],
  ['missing upper witness',verticalMock(denseLevels(1,8)),false],
  ['raised target',verticalMock(denseLevels(3,9.8)),false],
  ['shortened sibling',verticalMock(targetDense,denseLevels(1,15)),false],
  ['missing target interior layer',verticalMock(targetDense.filter(z=>z!==5)),false],
  ['missing sibling interior layer',verticalMock(targetDense,siblingDense.filter(z=>z!==12)),false],
  ['sparse endpoints and witnesses',verticalMock([1,4,7,9.8]),false],
  ['stray upper target',validVertical+'\nG92 E0\nG0 X155 Y95 Z21\nG1 X160 Y95 E1\n',false],
  ['upper travel',validVertical+'\nG0 X155 Y95 Z21\nG0 X160 Y95\n',true],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:'half-z',includePreview:true});
      assert.deepEqual(evidence.vertical.target.boundsMm,[1,9.8]);
      assert.deepEqual(evidence.vertical.sibling.boundsMm,[1,19.8]);
      assert.equal(evidence.vertical.target.occupiedLayers,45);
      assert.equal(evidence.vertical.sibling.occupiedLayers,95);
      for(const r of Object.values(evidence.vertical))assert.ok(Math.abs(r.maxLayerGapMm-0.2)<1e-9);
      assert.equal(evidence.printApproved,false);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:'half-z'}),
      /Unexpected vertical synthetic deposition|Synthetic height deposition bounds mismatch|Synthetic height deposition layer gap/,label);
  }finally{await s.dispose();}
}
console.log('PASS: anchored half-Z deposition rejects stale height, missing witnesses, shifted height and stray upper paths');

 // Dynamic translation still admits only the exact source cube and identity
 // linear block; verify source-frame bounds independently of the native slice.
const xyBuild=(x,y)=>({matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1]});
assert.equal(requireSyntheticPose([build(90),xyBuild(165,125)],true),'translated:165:125');
assert.deepEqual(syntheticPoseFootprint('translated:165:125'),{x:[165,185],y:[125,145],region:'translated'});
assert.deepEqual(syntheticPoseHeightBounds('translated:165:125'),[0,20]);
for(const [x,y,edited] of [[165,125,false],[134,125,true],[216,125,true],[165,29,true],[165,216,true],[165.5,125,true]])
  assert.throws(()=>requireSyntheticPose([build(90),xyBuild(x,y)],edited),/Synthetic reslice supports only/);
for(const name of ['translated:165:0125','translated:150:90','translated:165:216'])
  assert.throws(()=>syntheticPoseFootprint(name),/Unknown synthetic slice pose/);
const shiftedLevels=denseLevels(1,19.8);
for(const [label,gcode,pass] of [
  ['translated XY',makeGcode(165,20,125,20,shiftedLevels),true],
  ['stale original',makeGcode(150,20,90,20,shiftedLevels),false],
  ['wrong Y',makeGcode(165,20,120,20,shiftedLevels),false],
  ['missing interior layer',makeGcode(165,20,125,20,shiftedLevels.filter(z=>z!==5)),false],
  ['stray above old ceiling',makeGcode(165,20,125,20,shiftedLevels)+'\nG92 E0\nG0 X230 Y130 Z21\nG1 X240 Y130 E1\n',false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:'translated:165:125',includePreview:true});
      assert.deepEqual(evidence.widths.target.boundsMm,[165.4,184.6,125.4,144.6]);
      assert.equal(evidence.legacyRegionsApplicable,false);
      assert.equal(evidence.vertical.target.occupiedLayers,95);
      assert.equal(evidence.vertical.sibling.occupiedLayers,95);
      assert.equal(evidence.printApproved,false);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:'translated:165:125'}),
      /deposition bounds mismatch|unexpected interior deposition|Unexpected vertical synthetic deposition|Synthetic height deposition layer gap/,label);
  }finally{await s.dispose();}
}
console.log('PASS: bounded integer XY translation uses independently computed footprint and continuous height; stale, wrong-Y, missing-layer and upper-stray paths refused');

 
// Same exact source fixture, independently expected local-X half-width
// at a non-enumerated translated anchor. No general affine admission.
const shiftedHalfBuild=(x,y,sx=0.5)=>({matrix:[sx,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1]});
const shiftedHalfPose='translated-half-x:165:125';
assert.equal(requireSyntheticPose([build(90),shiftedHalfBuild(165,125)],true),shiftedHalfPose);
assert.deepEqual(syntheticPoseFootprint(shiftedHalfPose),{x:[165,175],y:[125,145],region:'translated'});
assert.deepEqual(syntheticPoseHeightBounds(shiftedHalfPose),[0,20]);
for(const [x,y,sx,edited] of [[165,125,0.5,false],[134,125,0.5,true],[165,216,0.5,true],[165.5,125,0.5,true],[165,125,0.6,true],[165,125,-0.5,true]]){
  assert.throws(()=>requireSyntheticPose([build(90),shiftedHalfBuild(x,y,sx)],edited),/Synthetic reslice supports only/);
}
for(const name of ['translated-half-x:150:90','translated-half-x:165:0125','translated-half-x:216:125'])
  assert.throws(()=>syntheticPoseFootprint(name),/Unknown synthetic slice pose/);
for(const [label,gcode,pass] of [
  ['translated half-X',makeGcode(165,10,125,20,shiftedLevels),true],
  ['stale full-width',makeGcode(165,20,125,20,shiftedLevels),false],
  ['wrong centered pivot',makeGcode(170,10,125,20,shiftedLevels),false],
  ['wrong Y',makeGcode(165,10,120,20,shiftedLevels),false],
  ['missing layer',makeGcode(165,10,125,20,shiftedLevels.filter(z=>z!==5)),false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:shiftedHalfPose,includePreview:true});
      assert.deepEqual(evidence.widths.target.boundsMm,[165.4,174.6,125.4,144.6]);
      assert.equal(evidence.legacyRegionsApplicable,false);
      assert.equal(evidence.vertical.target.occupiedLayers,95);
      assert.equal(evidence.vertical.sibling.occupiedLayers,95);
      assert.equal(evidence.printApproved,false);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:shiftedHalfPose}),
      /deposition bounds mismatch|unexpected interior deposition|Unexpected vertical synthetic deposition|Synthetic height deposition layer gap/,label);
  }finally{await s.dispose();}
}
console.log('PASS: translated half-X exact fixture requires independent narrow footprint and continuous height; stale, wrong-pivot, wrong-Y and missing-layer output refused');

 
// A new bounded family: independent nonuniform positive X/Y/Z scales in
// quarter-units, at integer XY anchors. Use literal expected dimensions.
const generalScaleBuild=(x,y,sx,sy,sz)=>({matrix:[sx,0,0,0,0,sy,0,0,0,0,sz,0,x-128,y-128,0,1]});
const generalPose='scaled:165:125:3:5:2';
const generalBuild=generalScaleBuild(165,125,0.75,1.25,0.5);
assert.equal(requireSyntheticPose([build(90),generalBuild],true),generalPose);
assert.deepEqual(syntheticPoseFootprint(generalPose),{x:[165,180],y:[125,150],region:'translated'});
assert.deepEqual(syntheticPoseHeightBounds(generalPose),[0,10]);
assert.equal(requireSyntheticPose([build(90),generalScaleBuild(215,215,1.25,1.25,1.25)],true),'scaled:215:215:5:5:5');
assert.deepEqual(syntheticPoseFootprint('scaled:215:215:5:5:5'),{x:[215,240],y:[215,240],region:'translated'});
assert.deepEqual(syntheticPoseHeightBounds('scaled:215:215:5:5:5'),[0,25]);
for(const candidate of [
  generalScaleBuild(165,125,0.25,1,1),generalScaleBuild(165,125,1,1.5,1),
  generalScaleBuild(165,125,1,1,0),generalScaleBuild(165,125,1,1,-0.5),
  generalScaleBuild(165,125,0.6,1,1),generalScaleBuild(216,125,1.25,1,1),
  generalScaleBuild(165,125.5,1,0.75,1),
  {matrix:generalBuild.matrix.map((v,i)=>i===4?0.1:v)},
])assert.throws(()=>requireSyntheticPose([build(90),candidate],true),/Synthetic reslice supports only/);
assert.throws(()=>requireSyntheticPose([build(90),generalBuild],false),/Synthetic reslice supports only/);
for(const name of ['scaled:165:0125:3:5:2','scaled:165:125:1:5:2','scaled:165:125:4:4:4','scaled:165:125:2:4:4','scaled:150:90:4:4:2'])
  assert.throws(()=>syntheticPoseFootprint(name),/Unknown synthetic slice pose/);
const generalMock=(w,h,levels=targetDense)=>makeGcode(165,w,125,h,levels,siblingDense);
for(const [label,gcode,pass] of [
  ['correct 15x25x10',generalMock(15,25),true],
  ['stale full width',generalMock(20,25),false],
  ['stale Y dimension',generalMock(15,20),false],
  ['stale full height',generalMock(15,25,siblingDense),false],
  ['missing target layer',generalMock(15,25,targetDense.filter(z=>z!==5)),false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:generalPose,includePreview:true});
      assert.deepEqual(evidence.widths.target.boundsMm,[165.4,179.6,125.4,149.6]);
      assert.equal(evidence.vertical.target.occupiedLayers,45);
      assert.equal(evidence.vertical.sibling.occupiedLayers,95);
      assert.equal(evidence.printApproved,false);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:generalPose}),
      /deposition bounds mismatch|unexpected interior deposition|Unexpected vertical synthetic deposition|Synthetic height deposition layer gap/,label);
  }finally{await s.dispose();}
}
console.log('PASS: bounded independent XYZ scales admit quarter-step positive diagonals only and reject stale dimensions or layer gaps');

 // Independent nonuniform rotated rectangle: 15x25x10 mm, +30 degrees,
 // Core anchor (165,125). Literal rotation coefficients and bounds.
const r30=0.8660254037844386;
const rotatedBuild=(x,y,angle,sx=0.75,sy=1.25,sz=0.5)=>{
  const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
  return {matrix:[c*sx,s*sx,0,0,-s*sy,c*sy,0,0,0,0,sz,0,x-128,y-128,0,1]};
};
const rotatedPose='rotated:165:125:3:5:2:1';
assert.equal(requireSyntheticPose([build(90),rotatedBuild(165,125,30)],true),rotatedPose);
const rotatedBounds=[152.5,177.99038105676658,125,154.15063509461098];
const rf=syntheticPoseFootprint(rotatedPose);
assert.ok([...rf.x,...rf.y].every((v,i)=>Math.abs(v-rotatedBounds[i])<1e-9));
assert.equal(rf.region,'translated');
assert.deepEqual(syntheticPoseHeightBounds(rotatedPose),[0,10]);
for(let k=1;k<12;k++)
  assert.equal(requireSyntheticPose([build(90),rotatedBuild(175,125,k*30)],true),'rotated:175:125:3:5:2:'+k);
for(const candidate of [
  rotatedBuild(135,125,90),rotatedBuild(215,215,30),
  rotatedBuild(165,125,31),rotatedBuild(165,125,30,-0.75),
  rotatedBuild(165,125,30,0.6),rotatedBuild(165,125.5,30),
  {matrix:rotatedBuild(165,125,30).matrix.map((v,i)=>i===4?v+0.01:v)},
  {matrix:rotatedBuild(165,125,30).matrix.map((v,i)=>i===2?0.01:v)},
])assert.throws(()=>requireSyntheticPose([build(90),candidate],true),/Synthetic reslice supports only/);
assert.throws(()=>requireSyntheticPose([build(90),rotatedBuild(165,125,30)],false),/Synthetic reslice supports only/);
for(const name of ['rotated:165:0125:3:5:2:1','rotated:165:125:3:5:2:01',
  'rotated:165:125:3:5:2:0','rotated:165:125:3:5:2:12','rotated:135:125:3:5:2:3',
  'rotated:160:90:2:2:4:1','rotated:170:90:2:4:4:3'])
  assert.throws(()=>syntheticPoseFootprint(name),/Unknown synthetic slice pose/);

function denseRotatedMock(points,levels=targetDense){
  let e=0;
  const outline=(p,z)=>[
    `G0 X${p[0][0]} Y${p[0][1]} Z${z}`,
    ...[...p.slice(1),p[0]].map(([x,y])=>`G1 X${x} Y${y} E${++e}`)
  ];
  const sib=[[90.4,90.4],[109.6,90.4],[109.6,109.6],[90.4,109.6]];
  return ['G21','G90','M82',...siblingDense.flatMap(z=>outline(sib,z)),...levels.flatMap(z=>outline(points,z))].join('\n');
}
const insetRotated=[[0.4,0.4],[14.6,0.4],[14.6,24.6],[0.4,24.6]]
  .map(([x,y])=>[165+r30*x-0.5*y,125+0.5*x+r30*y]);
const goodRotated=denseRotatedMock(insetRotated);
for(const [label,gcode,pass] of [
  ['correct oblique nonuniform footprint',goodRotated,true],
  ['stale unrotated rectangle',generalMock(15,25),false],
  ['axis-aligned same AABB',makeGcode(152.5,25.49038105676658,125,29.15063509461098,targetDense,siblingDense),false],
  ['missing layer',denseRotatedMock(insetRotated,targetDense.filter(z=>z!==5)),false],
  ['stale upper height',denseRotatedMock(insetRotated,siblingDense),false],
]){
  const s=await mockedEngine().engine.createSession();
  s.getAsset=async()=>new TextEncoder().encode(gcode);
  try{
    if(pass){
      const {evidence}=await sliceSyntheticCubeEvidence(s,{targetPose:rotatedPose,includePreview:true});
      assert.equal(evidence.widths.unexpectedInteriorSegments,0);
      assert.equal(evidence.vertical.target.occupiedLayers,45);
      assert.equal(evidence.vertical.sibling.occupiedLayers,95);
      assert.equal(evidence.printApproved,false);
    }else await assert.rejects(sliceSyntheticCubeEvidence(s,{targetPose:rotatedPose}),
      /deposition bounds mismatch|unexpected interior deposition|Unexpected vertical synthetic deposition|Synthetic height deposition layer gap/,label);
  }finally{await s.dispose();}
}
console.log('PASS: bounded Z rotation with independent nonuniform scale, bed and sibling margins, polygon and height controls');


// Independent non-cube geometry: a source triangle prism with nonzero
// local origin and unequal extents. +90 deg Rz * S and frame offset.
const {projectUprightPrism}=await import('./synthetic-3mf-pose.mjs');
const triangle=[[2,1],[12,1],[2,7]];
const prismMatrix=[0,0.5,0,0,-1.5,0,0,0,0,0,2,0,37,-3,4,1];
const prism=projectUprightPrism(triangle,[-2,8],prismMatrix,[128,128,0]);
assert.deepEqual(prism,{
  polygon:[[163.5,126],[163.5,131],[154.5,126]],
  x:[154.5,163.5],y:[126,131],z:[0,20]
});
assert.equal(insideSyntheticPolygon(161,127,prism.polygon,0),true);
assert.equal(insideSyntheticPolygon(155,130,prism.polygon,0),false);
const uprightIdentity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const rectangle=projectUprightPrism([[-3,-2],[7,-2],[7,4],[-3,4]],[2,9],uprightIdentity,[0,0,0]);
assert.deepEqual([rectangle.x,rectangle.y,rectangle.z],[[-3,7],[-2,4],[2,9]]);
for(const bad of [
  [...triangle].reverse(),[[0,0],[4,0],[2,1],[4,4],[0,4]],
  [[0,0],[4,4],[0,4],[4,0]],[[0,0],[2,0],[4,0],[0,4]],
  [[0,0],[4,0],[4,0],[0,4]],[[0,0],[NaN,0],[0,4]],[],
  Array.from({length:5},(_,i)=>[Math.cos(4*Math.PI*i/5),Math.sin(4*Math.PI*i/5)])
])assert.throws(()=>projectUprightPrism(bad,[0,10],uprightIdentity,[0,0,0]),/prism/);
for(const [i,v] of [[0,-1],[4,0.1],[2,0.1],[8,0.1],[10,0],[15,0]]){
  const bad=uprightIdentity.slice();bad[i]=v;
  assert.throws(()=>projectUprightPrism(triangle,[0,10],bad,[0,0,0]),/prism/);
}
assert.throws(()=>projectUprightPrism(triangle,[10,0],uprightIdentity,[0,0,0]),/prism/);
assert.throws(()=>projectUprightPrism(triangle,[0,10],uprightIdentity,[100000,0,0]),/prism/);
console.log('PASS: independent upright prism oracle handles a non-cube triangle and rectangular prism; rejects invalid source polygons and transforms');


// Independent triangular-prism deposition controls. All mock moves are
// synthetic, not printer instructions. Actual WASM uses the same oracle.
const {inspectPrismInteriorDeposition}=await import('./diagnose-in-session-3mf-reslice.mjs');
const triRegion=projectUprightPrism([[152,91],[162,91],[152,97]],[0,10],uprightIdentity,[0,0,0]);
const cubeRegion=projectUprightPrism([[90,90],[110,90],[110,110],[90,110]],[0,20],uprightIdentity,[0,0,0]);
const prismRegions=[triRegion,cubeRegion];
const prismLevels=Array.from({length:46},(_,i)=>Number((1+i*0.2).toFixed(3)));
const cubeLevels=Array.from({length:96},(_,i)=>Number((1+i*0.2).toFixed(3)));
function prismMock({target=prismLevels,sibling=cubeLevels,points=[[153,92],[159,92]],extra=[]}={}){
  let e=0;
  const stroke=(p,z)=>[`G0 X${p[0][0]} Y${p[0][1]} Z${z}`,`G1 X${p[1][0]} Y${p[1][1]} E${++e}`];
  return ['G21','G90','M82',...sibling.flatMap(z=>stroke([[91,91],[109,91]],z)),
    ...target.flatMap(z=>stroke(points,z)),...extra.flatMap(([p,z])=>stroke(p,z))].join('\n');
}
const prismEvidence=inspectPrismInteriorDeposition(prismMock(),prismRegions);
assert.deepEqual(prismEvidence.map(r=>[r.layers,r.zBoundsMm]),[[46,[1,10]],[96,[1,20]]]);
assert.ok(prismEvidence.every(r=>r.maxGapMm<=0.202));
for(const [label,options] of [
  ['stale translated footprint',{points:[[178,107],[184,107]]}],
  ['triangle AABB false positive',{points:[[159,96],[161,96]]}],
  ['cross-object stroke',{extra:[[[[91,91],[153,92]],5]]}],
  ['missing prism layer',{target:prismLevels.filter(z=>z!==5)}],
  ['missing cube layer',{sibling:cubeLevels.filter(z=>z!==5)}],
  ['stale prism height',{extra:[[[[153,92],[159,92]],11]]}],
  ['missing target',{target:[]}],
])assert.throws(()=>inspectPrismInteriorDeposition(prismMock(options),prismRegions),
  /Unexpected prism\/cube interior deposition|Prism\/cube height or layer continuity mismatch/,label);
assert.throws(()=>inspectPrismInteriorDeposition(prismMock(),[triRegion,triRegion]),
  /Unexpected prism\/cube interior deposition/);
console.log('PASS: shared prism interior deposition oracle rejects stale geometry, triangle AABB false positive, cross-object paths, missing layers and stale height');

 
// Three-build deposition is opt-in, with every region required and no
// tolerance for extrusion into an old footprint or across object boundaries.
const thirdRegion=projectUprightPrism([[176,167],[188,167],[190,172],[184,177],[176,173]],[0,12],uprightIdentity,[0,0,0]);
const thirdLevels=Array.from({length:56},(_,i)=>Number((1+i*0.2).toFixed(3)));
const thirdStrokes=levels=>levels.map(z=>[[[177,168],[185,168]],z]);
const tripleRegions=[...prismRegions,thirdRegion],tripleOptions={allowThreeBuilds:true};
const tripleGcode=prismMock({extra:thirdStrokes(thirdLevels)});
assert.throws(()=>inspectPrismInteriorDeposition(tripleGcode,tripleRegions),/Invalid prism deposition regions/);
assert.deepEqual(inspectPrismInteriorDeposition(tripleGcode,tripleRegions,tripleOptions).map(r=>[r.layers,r.zBoundsMm]),
  [[46,[1,10]],[96,[1,20]],[56,[1,12]]]);
for(const extra of [
  [],thirdStrokes(thirdLevels.filter(z=>z!==5)),
  [...thirdStrokes(thirdLevels),[[[177,168],[185,168]],13]],
  [...thirdStrokes(thirdLevels),[[[185,168],[153,92]],5]],
  [...thirdStrokes(thirdLevels),[[[211,208],[219,208]],5]]
])assert.throws(()=>inspectPrismInteriorDeposition(prismMock({extra}),tripleRegions,tripleOptions),
  /Unexpected prism\/cube interior deposition|Prism\/cube height or layer continuity mismatch/);
assert.throws(()=>inspectPrismInteriorDeposition(tripleGcode,[...tripleRegions,thirdRegion],tripleOptions),
  /Invalid prism deposition regions/);
console.log('PASS: explicit three-build deposition, missing third/layer, stale height/footprint and cross-object rejection');


// Bounded multi-build diagnostic only; default and three-build limits remain.
const multiOptions={allowMultiBuilds:true};
const extraRegions=[[53,176],[25,40],[65,40],[105,40],[145,40]].map(([x,y])=>
  projectUprightPrism([[x,y],[x+10,y],[x+10,y+8],[x,y+8]],[0,8],uprightIdentity,[0,0,0]));
const extraLevels=Array.from({length:36},(_,i)=>Number((1+i*0.2).toFixed(3)));
const strokesFor=(region,levels=extraLevels)=>levels.map(z=>[
  [[region.x[0]+1,region.y[0]+1],[region.x[0]+7,region.y[0]+1]],z]);
const fourRegions=[...tripleRegions,extraRegions[0]];
const fourExtra=[...thirdStrokes(thirdLevels),...strokesFor(extraRegions[0])];
const fourGcode=prismMock({extra:fourExtra});
for(const options of [{},{allowThreeBuilds:true},{allowMultiBuilds:1}])
  assert.throws(()=>inspectPrismInteriorDeposition(fourGcode,fourRegions,options),/Invalid prism deposition regions/);
assert.deepEqual(inspectPrismInteriorDeposition(fourGcode,fourRegions,multiOptions).map(r=>r.layers),[46,96,56,36]);
const eightRegions=[...tripleRegions,...extraRegions];
const eightGcode=prismMock({extra:[...thirdStrokes(thirdLevels),...extraRegions.flatMap(r=>strokesFor(r))]});
assert.deepEqual(inspectPrismInteriorDeposition(eightGcode,eightRegions,multiOptions).map(r=>r.layers),[46,96,56,36,36,36,36,36]);
assert.throws(()=>inspectPrismInteriorDeposition(eightGcode,[...eightRegions,extraRegions[0]],multiOptions),/Invalid prism deposition regions/);
for(const extra of [thirdStrokes(thirdLevels),
  [...thirdStrokes(thirdLevels),...strokesFor(extraRegions[0],extraLevels.filter(z=>z!==5))],
  [...fourExtra,[[[54,177],[177,168]],5]],
  [...fourExtra,[[[54,177],[60,177]],9]],
  [...fourExtra,[[[75,205],[81,205]],5]]])
  assert.throws(()=>inspectPrismInteriorDeposition(prismMock({extra}),fourRegions,multiOptions),
    /Unexpected prism\/cube interior deposition|Prism\/cube height or layer continuity mismatch/);
console.log('PASS: explicit four/eight-build deposition, default and nine-build refusal, missing region/layer and stale or cross-region strokes');
