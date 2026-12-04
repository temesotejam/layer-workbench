// CI-only command witness, not firmware simulation or physical acceleration.
// Exact print acceleration output forms from pinned v2.5.0 GCodeWriter.cpp.
export function countPrintAccelerationCommands(code) {
  if (typeof code !== 'string' || code.length > 20_000_000)
    throw new Error('Invalid acceleration witness input');
  const counts = new Map();
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.split(';', 1)[0].trim();
    // Do not treat travel-only M204 T, machine limits, metadata or comments as print commands.
    let match = /^M204\s+[PS](\d+)\s*$/i.exec(line);
    if (!match)
      match = /^SET_VELOCITY_LIMIT\s+ACCEL=(\d+)(?:\s+(?:ACCEL_TO_DECEL|MINIMUM_CRUISE_RATIO|SQUARE_CORNER_VELOCITY)=\d+(?:\.\d+)?)*\s*$/i.exec(line);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isSafeInteger(value) || value <= 0) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a - b));
}

export function auditAccelerationCommandPair(baseline, changed, before, after) {
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) ||
      before <= 0 || after <= 0 || before === after)
    throw new Error('Expected distinct positive integer diagnostic targets');
  const a = countPrintAccelerationCommands(baseline);
  const b = countPrintAccelerationCommands(changed);
  // At least two occurrences each: a single startup command is insufficient.
  return {
    baseline_expected_count: a[before] ?? 0,
    changed_expected_count: b[after] ?? 0,
    baseline_other_count: a[after] ?? 0,
    changed_other_count: b[before] ?? 0,
    matches: (a[before] ?? 0) >= 2 && (b[after] ?? 0) >= 2 &&
      !a[after] && !b[before],
    physical_acceleration_verified: false,
    role_modal_attribution_verified: false,
    native_parity_verified: false,
  };
}

 
// Associate a bounded, source-pinned print-command subset with actual tagged
// linear deposition in file order. This is not a firmware motion planner.
// Unknown/malformed acceleration writes invalidate the witness until a new
// recognized command. Travel-only M204 T never changes the print setpoint.
export function auditOuterWallModalAcceleration(code, parseToolpaths, target, firstLayerTarget) {
  return auditRoleModalAcceleration(code,parseToolpaths,target,firstLayerTarget,'outer wall');
}

// Infill may be absent on the first layer. Anchor its layer classification to
// actual outer-wall deposition, never to the first occurrence of infill.
export function auditInfillModalAcceleration(code,parseToolpaths,feature,target,firstLayerTarget) {
  if(!['sparse infill','internal solid infill'].includes(feature))
    throw new Error('Unsupported infill witness role');
  return auditRoleModalAcceleration(code,parseToolpaths,target,firstLayerTarget,feature);
}

// A real arch may have conventional bridge deposition on only one Z plane.
// Require both exact bridge roles independently in the caller.
export function auditBridgeModalAcceleration(code,parseToolpaths,feature,target,firstLayerTarget) {
  if(!['bridge','internal bridge'].includes(feature))
    throw new Error('Unsupported bridge witness role');
  return auditRoleModalAcceleration(code,parseToolpaths,target,firstLayerTarget,feature,1);
}

// Pinned GCodeWriter::set_jerk_xy / set_accel_and_jerk wire subset.
 // A scalar witness requires both Marlin axes to equal the requested value.
 // Unrecognized writes invalidate the previous value instead of hiding clamps.
export function auditOuterWallModalJerk(code,parseToolpaths,target,firstLayerTarget) {
  return auditRoleModalAcceleration(code,parseToolpaths,target,firstLayerTarget,'outer wall',2,true);
}
function readJerkControl(line,detected,mm,previous) {
  const marlin=/^M205\s+X(\d+(?:\.\d+)?)\s+Y(\d+(?:\.\d+)?)(?:\s+Z\d+(?:\.\d+)?\s+E\d+(?:\.\d+)?)?\s*$/i.exec(line);
  const repetier=/^M207\s+X(\d+(?:\.\d+)?)\s*$/i.exec(line);
  const klipper=/^SET_VELOCITY_LIMIT(?:\s+ACCEL=\d+(?:\s+(?:ACCEL_TO_DECEL|MINIMUM_CRUISE_RATIO)=\d+(?:\.\d+)?)?)?\s+SQUARE_CORNER_VELOCITY=(\d+(?:\.\d+)?)\s*$/i.exec(line);
  const match=marlin||repetier||klipper;
  if(match){
    const value=Number(match[1]);
    return mm&&Number.isFinite(value)&&value>0&&(!marlin||value===Number(marlin[2]))?value:null;
  }
  if(/^M0*(205|207|566|501|502)(?=[A-Z\s]|$)/i.test(detected)||
     (/^SET_VELOCITY_LIMIT(?=\s|$)/i.test(detected)&&/SQUARE_CORNER_VELOCITY/i.test(detected)))
    return null;
  return previous;
}

function auditRoleModalAcceleration(code, parseToolpaths, target, firstLayerTarget, feature, minLaterLayers=2, jerk=false) {
  if (![target,firstLayerTarget].every(v=>Number.isSafeInteger(v)&&v>0)||target===firstLayerTarget)
    throw new Error('Invalid role diagnostic targets');
  const parsed=parseToolpaths(code,{includeSourceLine:true});
  const all=parsed.layers.flatMap(l=>l.segments);
  const deposition=s=>s.extrusion&&s.sourceMotion==='G1'&&
    s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<1e-7&&
    Math.hypot(s.x2-s.x1,s.y2-s.y1)>1e-4;
  const strokes=all.filter(s=>s.feature===feature&&deposition(s)).sort((a,b)=>a.sourceLine-b.sourceLine);
  const outer=feature==='outer wall'?strokes:all.filter(s=>s.feature==='outer wall'&&deposition(s));
  if(strokes.some(s=>!Number.isSafeInteger(s.sourceLine)||s.sourceLine<1))
    throw new Error('Missing source-line provenance');
  const firstZ=outer.length?outer.reduce((min,s)=>Math.min(min,s.z2),Infinity):null;
  let modal=null,mm=true,index=0,lineNo=0;
  const report={first_layer_z:firstZ,first_layer_strokes:0,later_strokes:0,
    first_layer_mismatches:0,later_mismatches:0,unknown_strokes:0,later_layers:0,
    matches:false,physical_acceleration_verified:false,native_parity_verified:false};
  if(jerk) report.physical_jerk_verified=false;
  const laterLayers=new Set();
  for(const raw of code.split(/\r?\n/)){
    lineNo++;
    const line=raw.split(';',1)[0].trim().replace(/^N\d+\s+/i,'');
    // The preview accepts leading-zero G words, compact line numbers and
    // parenthesized comments. Detect those spellings even when the narrow
    // command witness cannot certify them. Do not retain a stale setpoint.
    const detected=raw.split(';',1)[0].replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
    const unit=/^G0*(20|21)(?=[A-Z\s]|$)/i.exec(detected);
    if(unit){
      mm=unit[1]==='21'&&/^G21\s*$/i.test(line);
      modal=null;
    }
    if(jerk) modal=readJerkControl(line,detected,mm,modal);
    else {
    const print=/^M204\s+[PS](\d+)\s*$/i.exec(line)||
      /^SET_VELOCITY_LIMIT\s+ACCEL=(\d+)(?:\s+(?:ACCEL_TO_DECEL|MINIMUM_CRUISE_RATIO|SQUARE_CORNER_VELOCITY)=\d+(?:\.\d+)?)*\s*$/i.exec(line);
    if(print){
      const n=Number(print[1]);modal=mm&&Number.isSafeInteger(n)&&n>0?n:null;
    }else if((/^M0*204(?=\s|[A-Z]|$)/i.test(detected)&&!/^M204\s+T\d+\s*$/i.test(line))||
      (/^SET_VELOCITY_LIMIT(?=\s|$)/i.test(detected)&&/(?:^|\s)ACCEL(?=\s|=|$)/i.test(detected))){
      modal=null;
    }
    }
    while(index<strokes.length&&strokes[index].sourceLine===lineNo){
      const s=strokes[index++];
      const first=Math.abs(s.z2-firstZ)<1e-7;
      if(first)report.first_layer_strokes++;
      else{report.later_strokes++;laterLayers.add(s.z2.toFixed(6));}
      if(modal===null)report.unknown_strokes++;
      if(modal!==(first?firstLayerTarget:target)){
        if(first)report.first_layer_mismatches++;else report.later_mismatches++;
      }
    }
  }
  report.later_layers=laterLayers.size;
  const infill=feature!=='outer wall';
  if(infill){
    report.feature=feature;
    report.before_anchor_strokes=strokes.filter(s=>firstZ!==null&&s.z2<firstZ-1e-7).length;
  }
  // All role witnesses cover only planar, positive-E linear deposition.
  // Never certify a role after silently dropping unsupported deposition or
  // malformed/skipped arcs, even when enough valid strokes remain.
  report.unsupported_motion=(parsed.skippedArcs??0)+(parsed.skippedMalformedMotion??0);
  report.unsupported_role_strokes=all.filter(s=>s.feature===feature&&s.extrusion&&!deposition(s)).length;
  report.matches=index===strokes.length&&firstZ!==null&&
    !report.unsupported_motion&&
    (infill?!report.before_anchor_strokes:report.first_layer_strokes>0)&&
    report.later_strokes>=12&&report.later_layers>=minLaterLayers&&
    !report.unsupported_role_strokes&&
    !report.first_layer_mismatches&&!report.later_mismatches&&!report.unknown_strokes;
  return report;
}


// Marlin 2 separate travel acceleration witness. Only certify linear planar
// XY travel bracketed by real deposition. Horizontal Z-hop travel can
// coincide with a future print plane; physical Z is not the logical layer.
// Require explicit layer markers corroborated by deposition in this fixture.
// Startup, shutdown, nonplanar and E-only motion remain outside this witness.
export function auditMarlinTravelModalAcceleration(code,parseToolpaths,target,firstLayerTarget) {
  if(![target,firstLayerTarget].every(v=>Number.isSafeInteger(v)&&v>0)||target===firstLayerTarget)
    throw new Error('Invalid travel diagnostic targets');
  const parsed=parseToolpaths(code,{includeSourceLine:true});
  const all=parsed.layers.flatMap(l=>l.segments);
  const planar=s=>Math.abs(s.z2-s.z1)<1e-7&&Math.hypot(s.x2-s.x1,s.y2-s.y1)>1e-4;
  const deposition=all.filter(s=>s.extrusion&&s.sourceMotion==='G1'&&s.commandedPositiveEMm>0&&planar(s))
    .sort((a,b)=>a.sourceLine-b.sourceLine);
  const firstZ=deposition.length?deposition.reduce((z,s)=>Math.min(z,s.z2),Infinity):null;
  const candidates=deposition.length?all.filter(s=>!s.extrusion&&planar(s)&&
    s.sourceLine>deposition[0].sourceLine&&s.sourceLine<deposition.at(-1).sourceLine):[];
  // Single-object, non-belt, monotone-layer diagnostic only. Associate
  // source lines with logical layers independently of acceleration values.
  const lines=code.split(/\r?\n/), markerLines=[];
  for(let i=0;i<lines.length;i++)if(/^;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(lines[i].trim()))markerLines.push(i+1);
  const logicalLayer=line=>{
    let lo=0,hi=markerLines.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(markerLines[mid]<line)lo=mid+1;else hi=mid;}
    return lo-1;
  };
  const layerPlanes=new Map();
  for(const s of deposition){
    const id=logicalLayer(s.sourceLine);
    if(id<0)continue;
    if(!layerPlanes.has(id))layerPlanes.set(id,new Set());
    layerPlanes.get(id).add(s.z2.toFixed(6));
  }
  const validLayerPlanes=markerLines.map((_,i)=>{
    const set=layerPlanes.get(i);return set?.size===1?Number([...set][0]):null;
  });
  const validLayers=validLayerPlanes.length>=3&&validLayerPlanes.every((z,i)=>z!==null&&z>0&&
    (i===0?Math.abs(z-firstZ)<1e-6:z>validLayerPlanes[i-1]));
  const strokes=candidates.filter(s=>['G0','G1'].includes(s.sourceMotion)).sort((a,b)=>a.sourceLine-b.sourceLine);
  if([...deposition,...candidates].some(s=>!Number.isSafeInteger(s.sourceLine)||s.sourceLine<1))
    throw new Error('Missing travel source-line provenance');
  const report={first_layer_z:firstZ,first_layer_strokes:0,later_strokes:0,first_layer_mismatches:0,
    later_mismatches:0,unknown_strokes:0,later_layers:0,unsupported_motion:(parsed.skippedArcs??0)+(parsed.skippedMalformedMotion??0),
    unsupported_travel_strokes:candidates.length-strokes.length,matches:false,
    logical_layer_markers:markerLines.length,logical_layer_anchors_valid:validLayers,
    unanchored_strokes:0,off_plane_strokes:0,off_plane_mismatches:0,
    on_plane_first_strokes:0,on_plane_later_strokes:0,
    physical_acceleration_verified:false,native_parity_verified:false};
  // Bounded numeric-only evidence for failures; never export raw commands or XY.
  report.mismatch_samples=[];
  report.off_plane_samples=[];
  const layers=new Set();
  let modal=null,mm=true,index=0,lineNo=0,depositionIndex=0,wipeActive=false,modalLine=null;
  for(const raw of code.split(/\r?\n/)){
    lineNo++;
    if(/^;\s*WIPE_START\s*$/i.test(raw.trim()))wipeActive=true;
    if(/^;\s*WIPE_END\s*$/i.test(raw.trim()))wipeActive=false;
    const line=raw.split(';',1)[0].trim().replace(/^N\d+\s+/i,'');
    const detected=raw.split(';',1)[0].replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
    const unit=/^G0*(20|21)(?=[A-Z\s]|$)/i.exec(detected);
    if(unit){mm=unit[1]==='21'&&/^G21\s*$/i.test(line);modal=null;modalLine=lineNo;}
    const travel=/^M204\s+T(\d+)\s*$/i.exec(line);
    if(travel){
      const n=Number(travel[1]);modal=mm&&Number.isSafeInteger(n)&&n>0?n:null;modalLine=lineNo;
    }else if((/^M0*204(?=[A-Z\s]|$)/i.test(detected)&&!/^M204\s+P\d+\s*$/i.test(line))||
      /^M0*(501|502)(?=[A-Z\s]|$)/i.test(detected)||
      /^SET_VELOCITY_LIMIT(?=\s|$)/i.test(detected)){
      modal=null;modalLine=lineNo;
    }
    while(index<strokes.length&&strokes[index].sourceLine===lineNo){
      const s=strokes[index++],id=logicalLayer(s.sourceLine),first=id===0;
      const anchored=validLayers&&id>=0&&validLayerPlanes[id]!=null;
      const offPlane=anchored&&Math.abs(s.z2-validLayerPlanes[id])>1e-6;
      if(!anchored)report.unanchored_strokes++;
      if(first){report.first_layer_strokes++;if(anchored&&!offPlane)report.on_plane_first_strokes++;}
      else{report.later_strokes++;if(anchored&&!offPlane){report.on_plane_later_strokes++;layers.add(id);}}
      if(modal===null)report.unknown_strokes++;
      const expected=anchored?(first?firstLayerTarget:target):null;
      if(offPlane){
        report.off_plane_strokes++;
        if(report.off_plane_samples.length<16)report.off_plane_samples.push({source_line:s.sourceLine,
          logical_layer:id,logical_plane:validLayerPlanes[id],commanded_z:s.z2,expected,observed:modal});
      }
      if(!anchored||modal!==expected){
        if(offPlane)report.off_plane_mismatches++;
        if(first)report.first_layer_mismatches++;else report.later_mismatches++;
        if(report.mismatch_samples.length<16){
          while(depositionIndex<deposition.length&&deposition[depositionIndex].sourceLine<s.sourceLine)depositionIndex++;
          const before=deposition[depositionIndex-1],after=deposition[depositionIndex];
          report.mismatch_samples.push({
            source_line:s.sourceLine,modal_source_line:modalLine,
            expected,observed:modal,first_layer:first,
            logical_layer:id,logical_plane:validLayerPlanes[id]??null,commanded_z:s.z2,
            previous_deposition_same_plane:!!before&&Math.abs(before.z2-s.z2)<1e-7,
            next_deposition_same_plane:!!after&&Math.abs(after.z2-s.z2)<1e-7,
            // Only a canonical spaced E word indicator, not an extrusion sign or firmware classification.
            explicit_e_word:/\sE[+-]?(?:\d|\.)/i.test(line),
            wipe_marker_active:wipeActive,
          });
        }
      }
    }
  }
  report.later_layers=layers.size;
  report.matches=index===strokes.length&&firstZ!==null&&validLayers&&!report.unanchored_strokes&&
    report.on_plane_first_strokes>0&&report.on_plane_later_strokes>=12&&report.later_layers>=2&&!report.unsupported_motion&&
    !report.unsupported_travel_strokes&&!report.unknown_strokes&&!report.first_layer_mismatches&&!report.later_mismatches;
  return report;
}
