import {requireSyntheticPose,projectUprightPrism,deriveSourcePrism,createBoundedDirectPrismPoseWitness,boundedDirectPrismBuildLimit} from './synthetic-3mf-pose.mjs';
import {auditNative3mfRelations} from './audit-native-3mf-relations.mjs';
import {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups,MAX_WORLD_FACETS} from './audit-native-3mf-world-facets.mjs';
import {preflight3mfZipVerified,canonicalCoreFixtureXmlZip,canonicalVerifiedDirectCorePrismZip,canonicalVerifiedSlopedCoreZip,canonicalVerifiedMultiLevelCoreZip,canonicalVerifiedConcaveLCoreZip,canonicalVerifiedRectangularHoleCoreZip} from './preflight-3mf-zip.mjs';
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

// Private opt-in diagnostic relay. Caller verifies independent geometry and
// stable build keys. No UI activation, persistence or multi-build transaction.
// Stale state or failed write invalidates the relay; discard the session.
export async function createPrivateViewerEditRelay({session,builds,frameOffset,writeTransform}) {
  if(typeof session?.getManifest!=='function'||typeof writeTransform!=='function'||
     !Array.isArray(builds)||builds.length<2||builds.length>64||
     builds.some(b=>!Number.isSafeInteger(b?.key)||b.key<1)||
     new Set(builds.map(b=>b.key)).size!==builds.length)
    throw new Error('Invalid private relay setup');
  const clone=value=>JSON.parse(JSON.stringify(value));
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const baseline=clone(builds);
  const frame=clone(frameOffset);
  let expected=clone(await session.getManifest());
  const ids=resolveViewerCandidateInstanceIds(expected,baseline,frame);
  if(!ids)throw new Error('Unverified private relay mapping');
  let matrices=baseline.map(b=>b.matrix);
  let busy=false,invalid=false;
  async function sync(next,{requireUnchanged=false}={}) {
    if(invalid||busy)throw new Error('Private relay invalid or busy');
    busy=true;
    try {
      if(!Array.isArray(next)||next.length!==baseline.length||
         next.some((b,i)=>b?.key!==baseline[i].key||!Array.isArray(b.matrix)||
           b.matrix.length!==16||!Array.from(b.matrix).every(Number.isFinite)))
        throw new Error('Changed or invalid viewer build set');
      const requested=next.map(b=>b.matrix.slice());
      const live=await session.getManifest();
      if(!same(live,expected))throw new Error('Stale native manifest');
      const changed=requested.map((m,i)=>same(m,matrices[i])?-1:i).filter(i=>i>=0);
      if(requireUnchanged&&changed.length)throw new Error('Synthetic slice requires a previously verified snapshot');
      if(changed.length>1)throw new Error('Multiple edits are not an atomic transaction');
      if(!changed.length)return Object.freeze({changed:false});
      const i=changed[0],id=ids[i];
      const native=expected.instances.find(item=>item.id===id);
      const matrix=bridgeViewerCenteredTransform(native.transform.matrix,matrices[i],
        requested[i],baseline[i].bounds,frame);
      const predicted=clone(expected);
      predicted.instances.find(item=>item.id===id).transform.matrix=matrix.slice();
      await writeTransform(id,matrix.slice());
      const actual=await session.getManifest();
      if(!same(actual,predicted))throw new Error('Unexpected native edit readback');
      expected=predicted;
      matrices=requested;
      return Object.freeze({changed:true});
    }catch(error){
      invalid=true;
      throw error;
    }finally{busy=false;}
  }
  return Object.freeze({sync});
}


// Exact reproducible synthetic fixture from make_3mf_two_build_fixture.py --stored.
const SYNTHETIC_ARCHIVE_SHA256='43517990facc404a7101f9e0ea3010e80c110b2e22166c81686dd0b57f4e5ec0';
const PRISM_ARCHIVE_SHA256='1e329a2ad5393d56527f487a80e72ed0718ed5defbb62c3960632275f0d89981';
const PENTAGON_ARCHIVE_SHA256='e7ea138342bcf7a796630a256267b6619a7dfbfd7f71805204ff217a527e6ca5';
async function requireSyntheticArchive(bytes,prism=false) {
  const hash=await globalThis.crypto.subtle.digest('SHA-256',bytes);
  const hex=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  if(prism&&hex===PENTAGON_ARCHIVE_SHA256)return 'pentagon';
  if(hex!==(prism?PRISM_ARCHIVE_SHA256:SYNTHETIC_ARCHIVE_SHA256))throw new Error(prism?'Synthetic reslice requires the exact stored prism fixture':'Synthetic reslice requires the exact stored two-cube fixture');
  return prism?'triangle':'cube';
}
// Exact independent prism fixture, build order and source anchor are pinned.
// Admit bounded integer XY anchors, quarter-step positive scales and 30-degree
// Z rotations with conservative projected bed/sibling margins; retain the exact oblique pose.
export function requirePrismRegions(builds,allowEdited) {
  const matrix=(x,y=90,sx=1,sy=1,sz=1)=>[sx,0,0,0,0,sy,0,0,0,0,sz,0,x-128,y-128,0,1];
  const c=Math.sqrt(3)/2,s=0.5;
  const oblique=[1.5*c,1.5*s,0,0,-1.25*s,1.25*c,0,0,0,0,0.8,0,195-128,130-128,0,1];
  const match=(a,b)=>Array.isArray(a)&&a.length===16&&b.every((v,i)=>Number.isFinite(a[i])&&Math.abs(a[i]-v)<1e-6);
  const actual=builds?.[0]?.matrix;
  // Positive diagonal quarter-unit scales 0.75..1.5, zero Z, integral
  // anchor. The source triangle lies in local X=2..12 and Y=1..7:
  // X remains within 136.5..233, Y within 30.75..225.5, separated
  // from the fixed cube X=90..110 on the 256 mm bed.
  const x=Math.round(actual?.[12]+128),y=Math.round(actual?.[13]+128);
  const q=[0,5,10].map(i=>Math.round(actual?.[i]*4));
  const scaled=x>=135&&x<=215&&y>=30&&y<=215&&q.every(v=>v>=3&&v<=6)&&
    match(actual,matrix(x,y,...q.map(v=>v/4)));
  const rx=Math.round(Math.hypot(actual?.[0],actual?.[1])*4);
  const ry=Math.round(Math.hypot(actual?.[4],actual?.[5])*4);
  const k=(Math.round(Math.atan2(actual?.[1],actual?.[0])*6/Math.PI)+12)%12;
  const angle=k*Math.PI/6,rc=Math.cos(angle),rs=Math.sin(angle);
  const rotated=[rc*rx/4,rs*rx/4,0,0,-rs*ry/4,rc*ry/4,0,0,0,0,q[2]/4,0,x-128,y-128,0,1];
  let safeRotation=false;
  if(x>=135&&x<=215&&y>=30&&y<=215&&k>=1&&k<=11&&
     [rx,ry,q[2]].every(v=>v>=3&&v<=6)&&match(actual,rotated)) {
    const region=projectUprightPrism([[2,1],[12,1],[2,7]],[0,10],actual,[128,128,0]);
    safeRotation=region.x[0]>=125&&region.x[1]<=240&&region.y[0]>=15&&region.y[1]<=240;
  }
  if(!Array.isArray(builds)||builds.length!==2||!match(builds[1]?.matrix,matrix(90))||
     !(match(actual,matrix(150))||(allowEdited&&(scaled||safeRotation||match(actual,oblique)))))
    throw new Error('Unsupported exact prism fixture pose');
  return [projectUprightPrism([[2,1],[12,1],[2,7]],[0,10],builds[0].matrix,[128,128,0]),
    projectUprightPrism([[0,0],[20,0],[20,20],[0,20]],[0,20],builds[1].matrix,[128,128,0])];
}
// The alternate exact stored pentagon is admitted only at independently
// verified poses, not the wider triangle family. Archive selection is by hash.
export function requirePentagonRegions(builds,allowEdited){
  const at=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  const c=Math.sqrt(3)/2,s=0.5;
  const oblique=[1.5*c,1.5*s,0,0,-1.25*s,1.25*c,0,0,0,0,0.8,0,67,2,0,1];
  const match=(a,b)=>Array.isArray(a)&&a.length===16&&b.every((v,i)=>Number.isFinite(a[i])&&Math.abs(a[i]-v)<1e-6);
  const actual=builds?.[0]?.matrix;
  if(!Array.isArray(builds)||builds.length!==2||!match(builds[1]?.matrix,at(90,90))||
     !(match(actual,at(150,90))||(allowEdited&&(match(actual,at(175,105))||match(actual,oblique)))))
    throw new Error('Unsupported exact pentagon fixture pose');
  return [projectUprightPrism([[1,2],[13,2],[15,7],[9,12],[1,8]],[0,12],actual,[128,128,0]),
    projectUprightPrism([[0,0],[20,0],[20,20],[0,20]],[0,20],builds[1].matrix,[128,128,0])];
}
// Derive the deposition regions once from the original viewer facet groups.
// The exact archive and pose gate still decides admission; this independent
// cross-check must agree on the full convex footprint, not just its AABB.
// No shape data is exposed beyond the isolated diagnostic owner.
export function createSourcePrismRegionWitness(groups,builds,requireRegions){
  const frame=[128,128,0];
  const baseline=requireRegions(builds,false);
  if(!Array.isArray(groups)||groups.length!==2)
    throw new Error('Missing source prism facet groups');
  const source=groups.map((group,i)=>{
    const m=builds[i].matrix;
    return deriveSourcePrism(group,[m[12]+frame[0],m[13]+frame[1],m[14]]);
  });
  const near=(a,b)=>Math.abs(a-b)<=1e-6;
  const same=(a,b)=>a.polygon.length===b.polygon.length&&
    a.polygon.some((_,offset)=>a.polygon.every((p,i)=>
      p.every((v,j)=>near(v,b.polygon[(i+offset)%b.polygon.length][j]))))&&
    ['x','y','z'].every(axis=>a[axis].every((v,i)=>near(v,b[axis][i])));
  function project(next,expected){
    const regions=source.map(({polygon,zRange},i)=>
      projectUprightPrism(polygon,zRange,next[i].matrix,frame));
    if(!regions.every((r,i)=>same(r,expected[i])))
      throw new Error('Source prism footprint disagrees with exact fixture');
    return regions;
  }
  project(builds,baseline);
  return (next,allowEdited)=>project(next,requireRegions(next,allowEdited));
}
// Local diagnostic session owner: no handle, IDs, archive, G-code or export
// escapes this boundary. The caller must supply original independent viewer
// geometry and stable direct-build keys, then fresh geometry for each edit.
// Do not use for public Pages, arbitrary 3MF preservation or printing.
export async function openPrivateViewerEditSession({engine,archive,builds,facetGroups,syntheticSlice=false}) {
  const loc=globalThis.location;
  if(globalThis.crossOriginIsolated!==true||
     !['localhost','127.0.0.1','[::1]'].includes(loc?.hostname)||
     new URLSearchParams(loc.search).get('private3mfEdit')!=='1')
    throw new Error('Private 3MF edit requires isolated localhost opt-in');
  if(!(archive instanceof Uint8Array)||archive.length<4||archive.length>8*1024*1024||
     !Array.isArray(builds)||builds.length<2||builds.length>64||
     !Array.isArray(facetGroups)||facetGroups.length!==builds.length||
     facetGroups.some(g=>!Array.isArray(g)||g.length<1)||
     facetGroups.reduce((n,g)=>n+g.length,0)>MAX_WORLD_FACETS||
     typeof engine?.threeMfToStl!=='function'||typeof engine?.createSession!=='function')
    throw new Error('Invalid private session input');
  let bytes=new Uint8Array(archive);
  const originalBuilds=structuredClone(builds);
  const groups=structuredClone(facetGroups), originalFacets=groups.flat();
  const zip=await preflight3mfZipVerified(bytes);
  // Legacy slicing requires exact independently generated fixture payloads.
  // The separate direct-prism opt-in verifies canonical bytes and geometry.
  // Neither path is a general archive/profile validator.
  let synthetic=null,prism=false,prismRegions=null,directPrism=false,threePrism=false,multiPrism=false,slopedPose=null,multilevel=false,concaveL=false,rectangularHole=false;
  if(syntheticSlice){
    const params=new URLSearchParams(loc.search);
    prism=params.get('privatePrismSlice')==='1';
    directPrism=params.get('privateDirectPrismSlice')==='1';
    threePrism=params.get('privateThreePrismSlice')==='1';
    multiPrism=params.get('privateMultiPrismSlice')==='1';
    const sloped=params.get('privateSlopedCoreSlice')==='1';
    multilevel=params.get('privateMultiLevelCoreSlice')==='1';
    concaveL=params.get('privateConcaveLCoreSlice')==='1';
    rectangularHole=params.get('privateRectangularHoleCoreSlice')==='1';
    // The new annulus owner is probe-only, even with Prepare's engineLab flag.
    if(rectangularHole&&(!loc.pathname.endsWith('/engine-probe.html')||sloped||multilevel||concaveL||prism||directPrism||threePrism||multiPrism))
      throw new Error('Rectangular hole Core owner requires separate isolated probe mode');
    // Separate isolated Prepare opt-in; preserve all archive and pose checks.
    const prepareRoute=(loc.pathname.endsWith('/')||loc.pathname.endsWith('/index.html'))&&params.get('engineLab')==='1';
    if(concaveL&&(!(loc.pathname.endsWith('/engine-probe.html')||prepareRoute)||sloped||multilevel||prism||directPrism||threePrism||multiPrism))
      throw new Error('Concave L Core owner requires separate isolated probe or Prepare mode');
    if(multilevel&&(!(loc.pathname.endsWith('/engine-probe.html')||prepareRoute)||sloped||prism||directPrism||threePrism||multiPrism))
      throw new Error('Multilevel Core owner requires separate isolated probe or Prepare mode');
    if(sloped&&(!(loc.pathname.endsWith('/engine-probe.html')||prepareRoute)||prism||directPrism||threePrism||multiPrism))
      throw new Error('Sloped Core owner requires separate isolated probe or Prepare mode');
    if((threePrism||multiPrism)&&!directPrism)throw new Error('Multiple prisms require explicit direct prism opt-in');
    if(directPrism&&!prism)throw new Error('Direct prism requires explicit prism opt-in');
    if(!(loc.pathname.endsWith('/engine-probe.html')||params.get('engineLab')==='1')||
       params.get('private3mfSlice')!=='1'||
       bytes.length>1_000_000||zip.entries!==3||groups.length>boundedDirectPrismBuildLimit({allowThreeBuilds:threePrism,allowMultiBuilds:multiPrism})||
       (rectangularHole?groups.length!==2||groups.some(g=>g.length!==32):concaveL?groups.length!==2||groups.some(g=>g.length!==20):(sloped||multilevel)?groups.length!==2||groups.some(g=>g.length<8||g.length>60):directPrism?groups.some(g=>g.length<8||g.length>60):
         prism?(![8,16].includes(groups[0].length)||groups[1].length!==12):groups.some(g=>g.length!==12)))
      throw new Error('Synthetic reslice requires the isolated two-cube probe or explicit prism probe');
    // Only in the explicit browser prism path, rebuild bounded ZIP and
    // restricted model XML before checking the unchanged pinned digests.
    // Both native methods receive exact verified fixture bytes, never input XML.
    if(sloped||multilevel||concaveL||rectangularHole){
      const canonical=rectangularHole?canonicalVerifiedRectangularHoleCoreZip:concaveL?canonicalVerifiedConcaveLCoreZip:multilevel?canonicalVerifiedMultiLevelCoreZip:canonicalVerifiedSlopedCoreZip;
      bytes=await canonical(bytes,groups,originalBuilds);
      const {createBoundedSlopedPoseWitness,createBoundedMultiLevelPoseWitness,createBoundedConcaveLPoseWitness,createBoundedRectangularHolePoseWitness}=await import('./diagnose-sloped-core-sections.mjs');
      const poseWitness=rectangularHole?createBoundedRectangularHolePoseWitness:concaveL?createBoundedConcaveLPoseWitness:multilevel?createBoundedMultiLevelPoseWitness:createBoundedSlopedPoseWitness;
      slopedPose=poseWitness(groups,originalBuilds);
    }else if(directPrism){
      // Separate explicit experiment; the legacy digest gates are unchanged.
      // Verify the exact canonical archive against the original viewer facets
      // and bind the bounded pose oracle before either native call.
      bytes=await canonicalVerifiedDirectCorePrismZip(bytes,originalFacets,{allowThreeBuilds:threePrism,allowMultiBuilds:multiPrism});
      prismRegions=createBoundedDirectPrismPoseWitness(groups,originalBuilds,{allowSecondAffine:true,allowThreeBuilds:threePrism,allowMultiBuilds:multiPrism});
    }else{
      if(prism)bytes=await canonicalCoreFixtureXmlZip(bytes);
      const fixture=await requireSyntheticArchive(bytes,prism);
      if(prism){
        if(groups[0].length!==(fixture==='pentagon'?16:8))throw new Error('Synthetic prism fixture facet count mismatch');
        prismRegions=fixture==='pentagon'?requirePentagonRegions:requirePrismRegions;
        prismRegions=createSourcePrismRegionWitness(groups,originalBuilds,prismRegions);
      }else requireSyntheticPose(originalBuilds,false);
    }
    synthetic=await import('./diagnose-in-session-3mf-reslice.mjs');
  }
  const initial=await engine.threeMfToStl(bytes);
  if(auditNative3mfWorldFacets(initial,originalFacets).facets!=='consistent'||
     auditNative3mfWorldFacetGroups(initial,groups).partition!=='separable')
    throw new Error('Unverified original 3MF geometry');
  let session=null, closed=false, busy=false;
  async function dispose() {
    if(closed)return;
    closed=true;
    const owned=session;
    session=null;
    if(owned&&typeof owned.dispose==='function')await owned.dispose();
  }
  try {
    session=await engine.createSession();
    if(typeof session?.initProfile!=='function'||typeof session?.getManifest!=='function'||
       typeof session?.export!=='function'||typeof session?.getAsset!=='function'||
       typeof session?.dispose!=='function')
      throw new Error('Private session API unavailable');
    await session.initProfile('project.3mf',bytes);
    if(synthetic)await synthetic.applySynthetic3mfTestProfile(session);
    const mod=session.binding?.module,handle=session.live?.();
    if(!handle||typeof mod?._orcawasm_project_edit_instance_transform!=='function'||
       typeof mod._malloc!=='function'||typeof mod._free!=='function'||!mod.HEAPU8)
      throw new Error('Private edit ABI unavailable');
    const relay=await createPrivateViewerEditRelay({session,builds:originalBuilds,
      frameOffset:[128,128,0],writeTransform:async(instanceId,matrix)=>{
        const request=new TextEncoder().encode(JSON.stringify({instanceId,matrix}));
        const ptr=mod._malloc(request.length);
        if(!ptr)throw new Error('Private request allocation failed');
        try {
          mod.HEAPU8.set(request,ptr);
          if(mod._orcawasm_project_edit_instance_transform(handle,ptr,request.length)!==0)
            throw new Error('Private affine edit rejected');
        } finally {mod._free(ptr);}
      }});
    let lastStl=initial.slice();
    // Called exclusively under the same busy guard by sync and test slice.
    async function verify(next,expectedFacets,requireUnchanged=false) {
        if(!Array.isArray(expectedFacets)||expectedFacets.length!==originalFacets.length)
          throw new Error('Missing or changed geometry witness');
        const witness=structuredClone(expectedFacets);
        // In the direct-prism experiment reject out-of-scope poses before
        // any native edit. Own the matrices across asynchronous readback.
        let projected=null;
        if(slopedPose){next=structuredClone(next);projected=slopedPose(next);}
        if(directPrism){next=structuredClone(next);prismRegions(next,true);}
        const result=await relay.sync(next,{requireUnchanged});
        if(result.changed) {
          const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
            includeSliceArtifacts:false,preservation:'best-effort'});
          lastStl=(await engine.threeMfToStl(await session.getAsset(exported.asset.id))).slice();
        }
        const geometry=auditNative3mfWorldFacets(lastStl,witness);
        if(geometry.facets!=='consistent')throw new Error('Private edit geometry mismatch');
        if(projected&&(auditNative3mfWorldFacets(lastStl,projected.flat()).facets!=='consistent'||
           auditNative3mfWorldFacetGroups(lastStl,projected).partition!=='separable'))
          throw new Error('Private sloped pose or partition mismatch');
        return Object.freeze({changed:result.changed,comparedTriangles:geometry.comparedTriangles});
    }
    async function runExclusive(operation) {
      if(closed||busy)throw new Error('Private session closed or busy');
      busy=true;
      try {return await operation();}
      catch(error){await dispose();throw error;}
      finally{busy=false;}
    }
    async function sync(next,expectedFacets) {
      return runExclusive(()=>verify(next,expectedFacets));
    }
    async function sliceSynthetic(next,expectedFacets,{includePreview=false}={}) {
      return runExclusive(async()=>{
        // No implicit edit on the slice path. A changed snapshot is rejected
        // and the session discarded, rather than slicing a stale state.
        if(directPrism||slopedPose)next=structuredClone(next);
        await verify(next,expectedFacets,true);
        if(slopedPose){
          const slice=rectangularHole?synthetic.sliceSyntheticRectangularHoleEvidence:concaveL?synthetic.sliceSyntheticConcaveLEvidence:multilevel?synthetic.sliceSyntheticMultiLevelEvidence:synthetic.sliceSyntheticSlopedEvidence;
          return Object.freeze(await slice(session,slopedPose(next),{includePreview}));
        }
        if(prism)return Object.freeze(await synthetic.sliceSyntheticPrismEvidence(session,prismRegions(next,true),{includePreview,allowThreeBuilds:threePrism,allowMultiBuilds:multiPrism}));
        const targetPose=requireSyntheticPose(next,true);
        return Object.freeze(await synthetic.sliceSyntheticCubeEvidence(session,{includePreview,targetPose}));
      });
    }
    async function close() {
      if(busy)throw new Error('Private session busy');
      await dispose();
    }
    return Object.freeze(synthetic?{sync,close,sliceSynthetic}:{sync,close});
  } catch(error) {
    await dispose();
    throw error;
  }
}
