import {auditNative3mfRelations} from './audit-native-3mf-relations.mjs';
// Development-only pure coordinate bridge for one already identified, direct
// Core mesh. Caller must independently verify identity, original geometry and
// fixed viewer/native frame offset. No engine mutation, runtime wiring or
// preservation guarantee; a successful conversion is only a transform candidate.
export function bridgeViewerCenteredTransform(nativeBefore,viewerBefore,viewerAfter,bounds,frameOffset) {
  const finite=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=100000;
  const vector=(v,n)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(finite);
  const rowMajor=m=>Array.from({length:16},(_,i)=>m[(i%4)*4+Math.floor(i/4)]);
  function valid(m) {
    if(!vector(m,16)||[12,13,14].some(i=>Math.abs(m[i])>1e-8)||Math.abs(m[15]-1)>1e-8)
      return false;
    const det=m[0]*(m[5]*m[10]-m[6]*m[9])-m[1]*(m[4]*m[10]-m[6]*m[8])+m[2]*(m[4]*m[9]-m[5]*m[8]);
    if(!Number.isFinite(det)||det<1e-8)return false;
    // Restrict this test bridge to rotation and positive orthogonal scales.
    // Do not infer support for reflection or shear from the affine algebra.
    const cols=[0,1,2].map(i=>[m[i],m[4+i],m[8+i]]);
    const lengths=cols.map(v=>Math.hypot(...v));
    return lengths.every(v=>v>1e-8)&&cols.every((a,i)=>cols.every((b,j)=>
      i===j||Math.abs(a.reduce((sum,v,k)=>sum+v*b[k],0))/(lengths[i]*lengths[j])<=1e-5));
  }
  if(!vector(viewerBefore,16)||!vector(viewerAfter,16)||!valid(nativeBefore)||
     !vector(bounds?.min,3)||!vector(bounds?.max,3)||!vector(frameOffset,3)||
     bounds.min.some((v,i)=>v>bounds.max[i]))
    throw new Error('Invalid centered transform bridge input');
  const before=rowMajor(viewerBefore),after=rowMajor(viewerAfter);
  if(!valid(before)||!valid(after))
    throw new Error('Unsupported viewer transform');
  const center=bounds.min.map((v,i)=>(v+bounds.max[i])/2);
  const centered=(m,axis)=>m[4*axis+3]+center.reduce((sum,v,col)=>sum+m[4*axis+col]*v,0);
  for(let axis=0;axis<3;axis++){
    for(let col=0;col<3;col++)if(Math.abs(nativeBefore[4*axis+col]-before[4*axis+col])>1e-5)
      throw new Error('Unverified baseline linear mapping');
    if(Math.abs(nativeBefore[4*axis+3]-centered(before,axis)-frameOffset[axis])>0.05)
      throw new Error('Unverified baseline center offset');
  }
  const out=Array.from(after);
  for(let axis=0;axis<3;axis++)
    out[4*axis+3]=nativeBefore[4*axis+3]+centered(after,axis)-centered(before,axis);
  if(!valid(out))throw new Error('Invalid converted native transform');
  return out;
}

// Conservative, read-only candidate pairing under a KNOWN frame offset.
// Require exactly one passing edge for each viewer build and each native
// instance; never resolve ambiguity using order. This is not mesh-ID proof.
// Only aggregate labels/counts leave this helper.
function centeredCandidateIndices(instances,builds,frameOffset) {
  const report=(status,matched=0)=>Object.freeze({status,matched});
  if(!Array.isArray(instances)||!Array.isArray(builds)||
     builds.length<2||builds.length>64||instances.length!==builds.length||
     !Array.isArray(frameOffset)||frameOffset.length!==3||
     !Array.from(frameOffset).every(Number.isFinite))
    return report('unavailable');
  const candidates=[];
  for(const build of builds) {
    const matches=[];
    for(let i=0;i<instances.length;i++) {
      try {
        bridgeViewerCenteredTransform(instances[i]?.transform?.matrix,
          build?.matrix,build?.matrix,build?.bounds,frameOffset);
        matches.push(i);
      } catch (_error) { /* Unsupported or nonmatching edge. */ }
    }
    candidates.push(matches);
  }
  if(candidates.some(row=>row.length===0))return report('no-match');
  if(candidates.some(row=>row.length!==1)||
     new Set(candidates.map(row=>row[0])).size!==instances.length)
    return report('ambiguous');
  return Object.freeze({status:'unique-candidates',matched:builds.length,
    indices:Object.freeze(candidates.map(row=>row[0]))});
}

// Keep the inspector's public diagnostic aggregate-only.
export function auditViewerCenteredCandidates(instances,builds,frameOffset) {
  const {status,matched}=centeredCandidateIndices(instances,builds,frameOffset);
  return Object.freeze({status,matched});
}

// Private diagnostic session only: bind uniquely paired build indices to
// instance IDs from the SAME manifest snapshot. Callers must establish
// independent source geometry, retain the session and revalidate before edits.
// Never display, persist, or reuse these IDs across sessions. This is not
// native mesh identity or a general-purpose editing authorization.
export function resolveViewerCandidateInstanceIds(manifest,builds,frameOffset) {
  if(manifest?.schemaVersion!=='0.7.0'||manifest.plates?.length!==1)
    return null;
  const relations=auditNative3mfRelations(manifest);
  if(relations.ids!=='unique'||relations.references!=='valid'||relations.affineMatrices!=='valid')
    return null;
  const match=centeredCandidateIndices(manifest.instances,builds,frameOffset);
  if(match.status!=='unique-candidates')return null;
  return Object.freeze(match.indices.map(index=>manifest.instances[index].id));
}
