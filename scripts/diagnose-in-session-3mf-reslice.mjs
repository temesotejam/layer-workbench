import {syntheticPoseFootprint,syntheticPosePolygon,insideSyntheticPolygon,syntheticPoseHeightBounds,isBoundedSyntheticTranslation} from './synthetic-3mf-pose.mjs';
// Isolated-Chrome / synthetic Core 3MF ONLY: test whether an imported
// session can be sliced, privately edited, and re-sliced IN THAT SAME SESSION.
// There is no 3MF->STL flattening, best-effort export, or setObjects() here.
// The bridge still rebuilds temporary Slic3r::Model values from a normalized
// mesh blob on each slice: this is NOT persistent native Model mutation,
// desktop-project semantic parity, or printer-safe G-code.
import {GENERIC_PLA_TEST_CONFIG} from './slice-stl.mjs';
import {inspectSyntheticCubeExtrusion, requireEditedCubeToolpathShift}
  from './diagnose-edited-3mf-toolpaths.mjs';
import {parseGcodeToolpaths,isPlanarLayerSegment} from './gcode-preview-parser.mjs';

const encode = value => new TextEncoder().encode(JSON.stringify(value));
const decode = new TextDecoder('utf-8',{fatal:true});
const TEST_PROFILE = Object.freeze({
  ...GENERIC_PLA_TEST_CONFIG,
  // Unlike init(JSON), initProfile(project.3mf) does not set the bridge's
  // absolute-extrusion default. This synthetic profile opts into it explicitly.
  use_relative_e_distances:0,
});
const REQUEST = Object.freeze({
  schemaVersion:'0.7.0',plateSelection:'selected',
  includeGcode:true,includeStatistics:false,
});

// Reusable, test-only slice operation for an already initialized synthetic
// session. It does not apply profiles, export, or replace the project.
// The caller owns the profile and verified geometry; raw bytes stay internal
// to the diagnostic caller and are never an approval for physical printing.
export async function sliceBoundedSyntheticGcode(session) {
  const before=await session.getManifest();
  if(before?.schemaVersion!=='0.7.0'||before.plates?.length!==1||
     typeof before.plates[0]?.id!=='string'||!before.plates[0].id)
    throw new Error('Expected one stable synthetic native plate');
  const plateId=before.plates[0].id;
  const snapshot=JSON.stringify(before);
  const response=await session.slice({...REQUEST,plateIds:[plateId]});
  const plates=response?.plateResults;
  const assets=plates?.[0]?.assets?.filter(a=>a.kind==='gcode');
  if(response?.schemaVersion!=='0.7.0'||plates?.length!==1||
     plates[0].plateId!==plateId||assets?.length!==1||
     typeof assets[0].id!=='string'||!assets[0].id)
    throw new Error('In-session 3MF slice produced no unique selected-plate G-code');
  const bytes=await session.getAsset(assets[0].id);
  if(!(bytes instanceof Uint8Array)||bytes.length<200||bytes.length>12_000_000)
    throw new Error('In-session 3MF G-code is missing or exceeds test bounds');
  const gcode=decode.decode(bytes);
  if(JSON.stringify(await session.getManifest())!==snapshot)
    throw new Error('Synthetic slice changed the native manifest');
  return {gcode,gcodeBytes:bytes.length};
}

// Test-only deposition witness for independently projected, disjoint
// upright prism regions (two by default; up to eight only for explicit tests).
// This neither admits an archive nor verifies every G-code command.
// Require both endpoints in exactly one expected polygon.
export function inspectPrismInteriorDeposition(gcode,regions,{allowThreeBuilds=false,allowMultiBuilds=false}={}) {
  const limit=allowMultiBuilds===true?8:allowThreeBuilds===true?3:2;
  if(!Array.isArray(regions)||regions.length<2||regions.length>limit||
     regions.some(r=>!Array.isArray(r?.polygon)||r.polygon.length<3||
       !Array.isArray(r?.z)||r.z.length!==2||r.z[0]!==0||
       !Number.isFinite(r.z[1])||r.z[1]<2))
    throw new Error('Invalid prism deposition regions');
  const parsed=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:300_000});
  const levels=regions.map(()=>new Set());
  for(const layer of parsed.layers){
    if(layer.z<1)continue;
    for(const p of layer.segments){
      if(!p.extrusion||!isPlanarLayerSegment(p,layer.z))continue;
      const matches=regions.map((r,i)=>insideSyntheticPolygon(p.x1,p.y1,r.polygon)&&
        insideSyntheticPolygon(p.x2,p.y2,r.polygon)?i:-1).filter(i=>i>=0);
      if(matches.length!==1||layer.z>regions[matches[0]].z[1]+0.25)
        throw new Error('Unexpected prism/cube interior deposition');
      levels[matches[0]].add(layer.z);
    }
  }
  return levels.map((set,i)=>{
    const z=[...set].sort((a,b)=>a-b);
    const gap=z.reduce((g,v,j)=>j?Math.max(g,v-z[j-1]):g,0);
    if(z.length<3||z[0]>1.5||z.at(-1)<regions[i].z[1]-0.6||gap>TEST_PROFILE.layer_height+0.002)
      throw new Error('Prism/cube height or layer continuity mismatch: '+i);
    return {layers:z.length,maxGapMm:gap,zBoundsMm:[z[0],z.at(-1)]};
  });
}

// Called only after the isolated owner verifies the exact prism fixture and
// previously synchronized world geometry. Never return raw G-code.
export async function sliceSyntheticPrismEvidence(session,regions,{includePreview=false,allowThreeBuilds=false,allowMultiBuilds=false}={}) {
  const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
  const evidence={deposition:inspectPrismInteriorDeposition(gcode,regions,{allowThreeBuilds,allowMultiBuilds}),gcodeBytes,printApproved:false};
  if(!includePreview)return evidence;
  const preview=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:200_000});
  if(!preview.layers.length||!preview.extrusions)throw new Error('No synthetic prism preview paths');
  return {evidence,preview};
}

// Bounded, opt-in sloped owner only; no raw G-code leaves this wrapper.
export async function sliceSyntheticSlopedEvidence(session,groups,{includePreview=false}={}) {
  return sliceSyntheticConvexEvidence(session,groups,includePreview,false);
}

// Probe-only bounded multilevel owner; retain the separate extent oracle.
export async function sliceSyntheticMultiLevelEvidence(session,groups,{includePreview=false}={}) {
  return sliceSyntheticConvexEvidence(session,groups,includePreview,true);
}

async function sliceSyntheticConvexEvidence(session,groups,includePreview,multilevel) {
  const {inspectSlopedInteriorDeposition,inspectMultiLevelInteriorDeposition}=await import('./diagnose-sloped-core-sections.mjs');
  const inspect=multilevel?inspectMultiLevelInteriorDeposition:inspectSlopedInteriorDeposition;
  const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
  const evidence={deposition:inspect(gcode,groups),gcodeBytes,
    printApproved:false,nativeDesktopGcodeParity:false};
  if(!includePreview)return evidence;
  const preview=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:200_000});
  if(!preview.layers.length||!preview.extrusions)throw new Error('No synthetic sloped preview paths');
  return {evidence,preview};
}

// Isolated bounded L owner only. No raw G-code leaves the wrapper.
export async function sliceSyntheticConcaveLEvidence(session,groups,{includePreview=false}={}) {
  const {inspectRotatedConcaveLInteriorDeposition}=await import('./diagnose-concave-core-sections.mjs');
  const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
  const evidence={deposition:inspectRotatedConcaveLInteriorDeposition(gcode,groups),gcodeBytes,
    printApproved:false,nativeDesktopGcodeParity:false};
  if(!includePreview)return evidence;
  const preview=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:200_000});
  if(!preview.layers.length||!preview.extrusions)throw new Error('No synthetic concave L preview paths');
  return {evidence,preview};
}

// Probe-only bounded rectangular annulus owner. Select the strict orthogonal
// witness when applicable; oblique geometry uses the separately tested rigid
// frame witness. Never retry a failed deposition check with a weaker oracle.
export async function sliceSyntheticRectangularHoleEvidence(session,groups,{includePreview=false}={}) {
  const {createRectangularHoleSectionWitness,inspectRectangularHoleWallDeposition,
    inspectRotatedRectangularHoleWallDeposition}=await import('./diagnose-concave-core-sections.mjs');
  let orthogonal=true;
  try{groups.forEach(createRectangularHoleSectionWitness);}catch{orthogonal=false;}
  const inspect=orthogonal?inspectRectangularHoleWallDeposition:inspectRotatedRectangularHoleWallDeposition;
  const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
  const evidence={deposition:inspect(gcode,groups),gcodeBytes,
    printApproved:false,nativeDesktopGcodeParity:false};
  if(!includePreview)return evidence;
  const preview=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:200_000});
  if(!preview.layers.length||!preview.extrusions)throw new Error('No synthetic rectangular hole preview paths');
  return {evidence,preview};
}

export async function applySynthetic3mfTestProfile(session) {
  await session.applyProfile('orca.native-json',encode(TEST_PROFILE));
}

export async function sliceSyntheticCubeEvidence(session,{includePreview=false,targetPose=null}={}) {
  const footprint=targetPose===null?null:syntheticPoseFootprint(targetPose);
  const targetX=footprint?.x,targetY=footprint?.y;
  const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
  const evidence={...inspectSyntheticCubeExtrusion(gcode),gcodeBytes,printApproved:false};
  if(targetX){
    const dynamic=isBoundedSyntheticTranslation(targetPose);
    const widths=inspectInteriorWidths(gcode,targetX,targetY,{requireContainment:true,targetPolygon:syntheticPosePolygon(targetPose),dynamic});
    requireInteriorWidths(widths,targetX,targetY);
    if(widths.unexpectedInteriorSegments!==0)
      throw new Error('Synthetic slice has unexpected interior deposition outside verified footprints');
    const active=footprint.region;
    const inactive=active==='moved'?'original':'moved';
    if(!dynamic&&(evidence.regions[inactive]!==0||
       ['unchanged',active].some(k=>evidence.regionLayers[k]<3||evidence.regionZSpanMm[k]<6)))
      throw new Error('Synthetic slice deposition region does not match verified pose');
    evidence.widths=widths;
    // Fixed historical region counters are not an acceptance oracle for
    // translated poses. Instead require computed XY edges and full height
    // continuity per disjoint footprint.
    if(dynamic)evidence.legacyRegionsApplicable=false;
    if(targetPose==='half-z'||dynamic)evidence.vertical=inspectVerticalDeposition(gcode,targetPose);
    evidence.targetPose=targetPose;
  }
  // The exact-fixture UI may receive bounded parsed segments, never raw G-code.
  if(!includePreview)return evidence;
  const preview=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:200_000});
  if(!preview.layers.length||!preview.extrusions)throw new Error('No synthetic preview paths');
  return {evidence,preview};
}

// Independent world-space bounds from the synthetic Core fixture, not from
// the native manifest or exported STL. Only full positive-E planar G1 strokes
// inside each original cube ROI contribute; ignore first-layer skirt/priming.
function inspectInteriorWidths(gcode,targetX,targetY,{requireContainment=false,targetPolygon=null,dynamic=false}={}) {
  const parsed=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:300_000});
  const result={};
  if(requireContainment){
    // Width witnesses alone can miss a third object or an extruded bridge
    // between the two ROIs. Check every parsed planar interior deposition
    // segment, including rendered arc pieces, against ONE expected convex polygon (not merely its AABB).
    // The 1 mm tolerance matches the existing independent edge gate.
    // Deliberately exclude first/top layers and nonplanar paths: this is a
    // synthetic interior diagnostic, not complete G-code or print validation.
    if(!targetPolygon)throw new Error('Missing independent synthetic footprint polygon');
    const polygons=[[[90,90],[110,90],[110,110],[90,110]],targetPolygon];
    let unexpected=0;
    for(const layer of parsed.layers){
      if(layer.z<1||layer.z>19.5)continue;
      for(const p of layer.segments){
        if(!p.extrusion||!isPlanarLayerSegment(p,layer.z))continue;
        if(!polygons.some(poly=>insideSyntheticPolygon(p.x1,p.y1,poly)&&insideSyntheticPolygon(p.x2,p.y2,poly)))unexpected++;
      }
    }
    result.unexpectedInteriorSegments=unexpected;
  }
  for(const [name,range] of [['sibling',[90,110]],['target',targetX]]) {
    const yRange=name==='sibling'?[90,110]:targetY;
    const roi=name==='sibling'?[89,111]:dynamic?[range[0]-1,range[1]+1]:targetX[0]>=179?[179,201]:[149,171];
    const roiY=dynamic&&name==='target'?[yRange[0]-1,yRange[1]+1]:[89,111];
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    let occupiedLayers=0,edgeMatchedLayers=0;
    for(const layer of parsed.layers) {
      if(layer.z<1||layer.z>19.5)continue;
      let lo=Infinity,hi=-Infinity,ly=Infinity,hy=-Infinity;
      for(const p of layer.segments) {
        if(!p.extrusion||p.sourceMotion!=='G1'||!(p.commandedPositiveEMm>0)||
           !isPlanarLayerSegment(p,layer.z)||
           p.x1<roi[0]||p.x1>roi[1]||p.x2<roi[0]||p.x2>roi[1]||
           p.y1<roiY[0]||p.y1>roiY[1]||p.y2<roiY[0]||p.y2>roiY[1])continue;
        lo=Math.min(lo,p.x1,p.x2);hi=Math.max(hi,p.x1,p.x2);
        ly=Math.min(ly,p.y1,p.y2);hy=Math.max(hy,p.y1,p.y2);
      }
      if(!Number.isFinite(lo))continue;
      occupiedLayers++;
      minX=Math.min(minX,lo);maxX=Math.max(maxX,hi);
      minY=Math.min(minY,ly);maxY=Math.max(maxY,hy);
      // Allow nozzle-center inset, but require both edges in the same layer.
      if(Math.abs(lo-range[0])<=1&&Math.abs(hi-range[1])<=1&&
         Math.abs(ly-yRange[0])<=1&&Math.abs(hy-yRange[1])<=1)edgeMatchedLayers++;
    }
    result[name]={occupiedLayers,edgeMatchedLayers,
      boundsMm:occupiedLayers?[minX,maxX,minY,maxY]:null};
  }
  return result;
}

// Exact half-Z or bounded XY-only pose. Use independently transformed source corners, not
// native manifest dimensions. Exclude first-layer priming, but do not truncate
// at the old 19.5 mm interior ceiling: stale high deposition must be visible.
function inspectVerticalDeposition(gcode,targetPose) {
  const parsed=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:300_000});
  const regions=[
    {name:'sibling',polygon:[[90,90],[110,90],[110,110],[90,110]],z:[0,20]},
    {name:'target',polygon:syntheticPosePolygon(targetPose),z:syntheticPoseHeightBounds(targetPose)}
  ];
  const result={};
  const levels=regions.map(()=>new Set());
  for(const layer of parsed.layers){
    if(layer.z<1)continue;
    for(const p of layer.segments){
      if(!p.extrusion||!isPlanarLayerSegment(p,layer.z))continue;
      const i=regions.findIndex(r=>insideSyntheticPolygon(p.x1,p.y1,r.polygon)&&
        insideSyntheticPolygon(p.x2,p.y2,r.polygon));
      if(i<0||layer.z>regions[i].z[1]+0.25)
        throw new Error('Unexpected vertical synthetic deposition');
      levels[i].add(layer.z);
    }
  }
  for(const [i,r] of regions.entries()){
    const values=[...levels[i]].sort((a,b)=>a-b);
    const min=Math.min(...values),max=Math.max(...values);
    // 0.2 mm synthetic layer profile; admit 0.6 mm upper witness inset,
    // require a low witness near the start of the checked interior.
    if(values.length<3||min>1.5||max<r.z[1]-0.6)
      throw new Error('Synthetic height deposition bounds mismatch: '+r.name);
    // This exact fixture uses a fixed 0.2 mm layer profile. Endpoint
    // witnesses alone can pass a hollow sequence with missing interior layers.
    // Allow 0.002 mm for the parser's millimetre rounding, not a whole layer.
    const maxGap=values.reduce((gap,z,j)=>j?Math.max(gap,z-values[j-1]):gap,0);
    if(maxGap>TEST_PROFILE.layer_height+0.002)
      throw new Error('Synthetic height deposition layer gap: '+r.name);
    result[r.name]={occupiedLayers:values.length,boundsMm:[min,max],maxLayerGapMm:maxGap};
  }
  return result;
}

function requireInteriorWidths(evidence,targetX,targetY) {
  for(const [name,range] of [['sibling',[90,110]],['target',targetX]]) {
    const r=evidence[name],expected=[...range,...(name==='sibling'?[90,110]:targetY)];
    if(r.occupiedLayers<3||r.edgeMatchedLayers<3||
       !r.boundsMm||r.boundsMm.some((x,i)=>Math.abs(x-expected[i])>1))
      throw new Error('Private scale deposition bounds mismatch: '+name+' '+JSON.stringify(r));
  }
}

export async function diagnoseImported3mfInSessionReslice(engine, source) {
  if (!engine || typeof engine.createSession!=='function' ||
      !(source instanceof Uint8Array) || source.byteLength<300 ||
      source.byteLength>1_000_000 || source[0]!==0x50 || source[1]!==0x4b)
    throw new Error('Invalid bounded imported Core 3MF session probe');
  const session=await engine.createSession();
  try {
    await session.initProfile('project.3mf',source);
    const beforeManifest=await session.getManifest();
    if (beforeManifest?.instances?.length!==2 ||
        beforeManifest?.objects?.length!==2 ||
        beforeManifest?.plates?.length!==1)
      throw new Error('Expected two Core instances on exactly one native plate');
    const plate=beforeManifest.plates[0];
    if (typeof plate?.id!=='string' || !plate.id)
      throw new Error('Imported Core 3MF lacks a stable plate identifier');

    // A Core 3MF has no trusted printer settings. Explicitly apply a bounded,
    // SYNTHETIC generic test profile rather than treating defaults as printable.
    await applySynthetic3mfTestProfile(session);
    const slice=async (targetX=[150,170],targetY=[90,110]) => {
      const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
      const widths=inspectInteriorWidths(gcode,targetX,targetY);
      requireInteriorWidths(widths,targetX,targetY);
      return {...inspectSyntheticCubeExtrusion(gcode),widths,gcodeBytes};
    };
    const before=await slice();

    // PRIVATE ABI: never expose this C symbol through the public engine/UI.
    const mod=session.binding?.module, handle=session.live?.();
    if(!handle || typeof mod?._orcawasm_project_edit_instance_transform!=='function' ||
       typeof mod._malloc!=='function' || typeof mod._free!=='function' ||
       !(mod.HEAPU8 instanceof Uint8Array))
      throw new Error('Pinned private imported-instance C ABI unavailable');

    const target=beforeManifest.instances[1];
    const original=[...target.transform.matrix], shifted=[...original];
    if(original.length!==16 || !original.every(Number.isFinite))
      throw new Error('Invalid native Core instance matrix');
    shifted[3]+=30;
    const applyPrivateTransform=matrix=>{
      const request=encode({instanceId:target.id,matrix});
      const pointer=mod._malloc(request.length);
      if(!pointer) throw new Error('Private C request allocation failed');
      let rc;
      try {
        mod.HEAPU8.set(request,pointer);
        rc=mod._orcawasm_project_edit_instance_transform(handle,pointer,request.length);
      } finally { mod._free(pointer); }
      if(rc!==0) throw new Error('Private same-session 3MF transform edit rejected');
    };
    applyPrivateTransform(shifted);

    const afterManifest=await session.getManifest();
    const expected=JSON.parse(JSON.stringify(beforeManifest));
    expected.instances[1].transform.matrix=shifted;
    if(JSON.stringify(afterManifest)!==JSON.stringify(expected))
      throw new Error('Same-session edit mutated other imported project state');
    // Slice once more without export/reimport, flattening, or setObjects().
    // This proves the manifest edit reaches the bridge's temporary native
    // Slic3r::Model builder, NOT that a persistent Model was edited in place.
    const after=await slice([180,200]);
    requireEditedCubeToolpathShift(before,after);

    // Replace the translated transform with a centered local-X half-scale.
    // The original target is an axis-aligned 20 mm cube at X=150..170,
    // so keeping its native center fixed predicts X=155..165 and unchanged
    // Y/Z. The original ROI is deliberately used to catch stale outer paths.
    const scaledMatrix=original.slice();
    for(let row=0;row<3;row++)scaledMatrix[row*4]*=0.5;
    applyPrivateTransform(scaledMatrix);
    expected.instances[1].transform.matrix=scaledMatrix;
    if(JSON.stringify(await session.getManifest())!==JSON.stringify(expected))
      throw new Error('Same-session scale changed unrelated imported state');
    const scaled=await slice([155,165]);
    if(scaled.regions.moved!==0||scaled.regions.original===0||
       scaled.regionLayers.original<3||scaled.regionZSpanMm.original<6)
      throw new Error('Scaled target lost its original XY region or vertical coverage');

    // A cube alone cannot distinguish a 90-degree rotation by its bounds.
    // Rotate the half-scaled 10x20 mm rectangle around its native center:
    // Rz(+90) * A changes the linear block, not the translation.
    // Independent expected footprint: X=150..170, Y=95..105, same Z.
    const rotatedMatrix=scaledMatrix.slice();
    for(let col=0;col<3;col++){
      rotatedMatrix[col]=-scaledMatrix[4+col];
      rotatedMatrix[4+col]=scaledMatrix[col];
    }
    applyPrivateTransform(rotatedMatrix);
    expected.instances[1].transform.matrix=rotatedMatrix;
    if(JSON.stringify(await session.getManifest())!==JSON.stringify(expected))
      throw new Error('Same-session rotation changed unrelated imported state');
    const rotated=await slice([150,170],[95,105]);
    if(rotated.regions.moved!==0||rotated.regions.original===0||
       rotated.regionLayers.original<3||rotated.regionZSpanMm.original<6)
      throw new Error('Rotated target lost its original XY region or vertical coverage');
    for(const stage of [scaled,rotated]){
      if(JSON.stringify(stage.widths.sibling)!==JSON.stringify(before.widths.sibling))
        throw new Error('Sibling deposition bounds changed during centered edit');
    }

    // An edit/undo sequence must not reuse the preceding slice or retain
    // stale placement state. Revert using the SAME private ABI and session.
    // This is a synthetic diagnostic, not a general production undo feature.
    applyPrivateTransform(original);
    const restoredManifest=await session.getManifest();
    if(JSON.stringify(restoredManifest)!==JSON.stringify(beforeManifest))
      throw new Error('Undo did not restore the imported Core manifest exactly');
    const restored=await slice();
    // The original and restored placements must both be on the old cube,
    // while the intermediate slice must be at its shifted position.
    requireEditedCubeToolpathShift(restored,after);
    for(const key of ['regions','regionLayers','regionZSpanMm','widths']){
      if(JSON.stringify(restored[key])!==JSON.stringify(before[key]))
        throw new Error('Undo did not restore the original deposited 3D '+key);
    }
    return {
      status:'PASS',source:'independent synthetic two-cube Core 3MF',
      imported3mfReslicedInSameSession:true,
      editUndoReslicedInSameSession:true,
      centeredLocalXScaleReslicedInSameSession:true,
      centeredScaledZRotationReslicedInSameSession:true,
      noExternalStlFlattening:true,noSetObjects:true,
      temporaryNativeModelBuiltForEachSlice:true,
      persistentNativeModelMutation:false,
      source3mfMetadataFullyPreserved:false,
      nativeDesktopGcodeParity:false,printApproved:false,
      before,after,scaled,rotated,restored,
    };
  } finally {
    await session.dispose();
  }
}
