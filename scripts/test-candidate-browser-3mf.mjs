// Strict isolated-Chrome acceptance for a newly rebuilt OrcaSlicer WASM
// candidate. Never publishes engine binaries, G-code or printer profiles.
import assert from 'node:assert/strict';
import {checkSlopedCoreSections,checkMultiLevelConvexSections,checkConcaveLSections} from './test-sloped-core-sections.mjs';
import {readFile, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {sameStoredCoreParts,canonicalStoredCoreFixtureZip,canonicalCompressedCoreFixtureZip} from './preflight-3mf-zip.mjs';
import {chromium} from 'playwright';
import {checkBrowserMultiObject3mf} from './test-browser-3mf-multiobject.mjs';
import {checkNativeManifestEditRoundTrip} from './test-browser-3mf-native-edit.mjs';
import {probeIndependentCore3mfImport} from './test-browser-3mf-independent-core-import.mjs';
import {checkImportedProjectReplacementGuard} from './test-browser-3mf-import-replacement-guard.mjs';
import {checkBrowserPrivateImportedInstanceEdit} from './test-browser-3mf-private-instance-edit.mjs';

const base = process.env.ENGINE_PROBE_URL ?? 'http://127.0.0.1:8766/';
const artifactDir = process.env.ENGINE_ARTIFACT_DIR ?? 'engine-test-artifacts';
const triangles = [
  [[0,0,0],[20,0,0],[20,20,0]], [[0,0,0],[20,20,0],[0,20,0]],
  [[0,0,20],[20,20,20],[20,0,20]], [[0,0,20],[0,20,20],[20,20,20]],
  [[0,0,0],[20,0,20],[20,0,0]], [[0,0,0],[0,0,20],[20,0,20]],
  [[0,20,0],[20,20,0],[20,20,20]], [[0,20,0],[20,20,20],[0,20,20]],
  [[0,0,0],[0,20,0],[0,20,20]], [[0,0,0],[0,20,20],[0,0,20]],
  [[20,0,0],[20,0,20],[20,20,20]], [[20,0,0],[20,20,20],[20,20,0]],
];
const cube = Buffer.alloc(84 + 50 * triangles.length);
cube.writeUInt32LE(triangles.length,80);
triangles.forEach((triangle,i) => triangle.forEach((vertex,v) =>
  vertex.forEach((value,axis) =>
    cube.writeFloatLE(value,84 + i*50 + 12 + v*12 + axis*4))));

const browser = await chromium.launch({
  channel:'chrome',headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage','--enable-webgl',
    '--use-angle=swiftshader','--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage();
  const response = await page.goto(base + 'engine-probe.html?private3mfEdit=1&private3mfSlice=1',{waitUntil:'domcontentloaded'});
  assert.equal(response?.status(),200);
  assert.equal(await page.evaluate(() => crossOriginIsolated),true,'COOP/COEP missing');
  await page.locator('#engine-js').setInputFiles({
    name:'slicer-mt.js',mimeType:'text/javascript',
    buffer:await readFile(artifactDir+'/slicer-mt.js'),
  });
  await page.locator('#engine-wasm').setInputFiles({
    name:'slicer-mt.wasm',mimeType:'application/wasm',
    buffer:await readFile(artifactDir+'/slicer-mt.wasm'),
  });
  await page.locator('#probe').click();
  await page.waitForFunction(() => {
    const message = document.querySelector('#probe-output')?.textContent ?? '';
    return message.includes('"family": "OrcaSlicer"') || message.startsWith('FAILED:');
  },null,{timeout:90000});
  const output = await page.locator('#probe-output').innerText();
  if(output.startsWith('FAILED:'))throw new Error(output);
  const capability = JSON.parse(output);
  assert.equal(capability.engine.family,'OrcaSlicer');
  assert.equal(capability.engine.version,'2.5.0');
  assert.equal(capability.api.version,'0.7.0');
  const result = await checkBrowserMultiObject3mf(page,cube,'parity-output',{requireExactPlacement:true});
  assert.equal(result.supported,true,
    'Native 3MF reimport lost separate objects/instances; not parity');
  assert.equal(result.instances,2);
  assert.equal(result.triangles,24);
  assert.equal(result.placementVerified,true,'3MF per-object world-space positions must match input');
  console.log('PASS: real isolated Chrome v2.5.0 WASM retains 2 distinct objects, 2 instances and exact XYZ bounds');
  // The accepted binary uses a different export path than the legacy probe.
  // Record shared resource identity separately from successful placement.
  // This is a diagnostic: do not turn an expanded object graph into parity.
  if (process.env.CHECK_ACCEPTED_SHARED_MESH === '1') {
    const shared = await checkBrowserMultiObject3mf(page,cube,'parity-output',{
      sharedMesh:true,requireExactPlacement:false
    });
    console.log('DIAGNOSTIC: accepted shared-mesh export '+JSON.stringify(shared));
    // The same resource must support distinct per-instance linear transforms.
    // Keep the evidence even if the new, stricter affine gate fails in CI.
    const affine = await checkBrowserMultiObject3mf(page,cube,'parity-output',{
      sharedMesh:true,affineShared:true,requireExactPlacement:false
    });
    console.log('DIAGNOSTIC: accepted shared-mesh affine export '+JSON.stringify(affine));
    // Non-right-angle rotation exposes errors hidden by orthogonal cube bounds.
    const oblique = await checkBrowserMultiObject3mf(page,cube,'parity-output',{
      sharedMesh:true,obliqueShared:true,requireExactPlacement:false
    });
    console.log('DIAGNOSTIC: accepted shared-mesh oblique export '+JSON.stringify(oblique));
    assert.equal(oblique.supported,true,'Oblique shared export lost hierarchy or placement');
    assert.deepEqual(oblique.sourceFacetAudit,{
      partition:'separable',comparedBuilds:2,comparedTriangles:24
    },'Oblique shared export differs from original transformed STL facets');
  }
  const edited = await checkNativeManifestEditRoundTrip(page,cube);
  assert.equal(edited.triangles,24);
  console.log('PASS: native 3MF export/reimport after isolated instance-only rotation, scale and translation; source is synthetic STL, not desktop 3MF');
  // This verification also runs after a standalone successful WASM build.
  // Its CI job has a fresh filesystem; the build job's synthetic 3MF fixture
  // is NOT included in the uploaded WASM artifact. Recreate it explicitly
  // rather than accidentally depending on a previous job's working tree.
  const independentPath='parity-output/independent-core-two-build.3mf';
  execFileSync('python3',[
    'scripts/make_3mf_two_build_fixture.py','--output',independentPath
  ],{stdio:'inherit'});
  const independent=await readFile(independentPath);
  assert.ok(independent.length>300 && independent[0]===0x50 && independent[1]===0x4b,
    'Independent Core 3MF fixture generation failed');
  // Distinct non-cube source mesh: verify independently extracted world
  // facets, same-session pairing, translation and reversal. The fixture is
  // NOT admitted to the cube-only reslice path and no UI is enabled.
  const prismPath='parity-output/private-prism-core.3mf';
  const prismFacetsPath='parity-output/private-prism-source-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--output',prismPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',prismPath,
    '--output',prismFacetsPath],{stdio:'inherit'});
  const prismSource=JSON.parse(await readFile(prismFacetsPath,'utf8'));
  assert.equal(prismSource.builds,2);
  assert.equal(prismSource.comparedTriangles,20);
  const prismWitness=await page.evaluate(async ({archive,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {projectUprightPrism}=await import('/scripts/synthetic-3mf-pose.mjs');
    const groups=[facets.slice(0,8),facets.slice(8)];
    // Core XML lists the right-hand prism before the left-hand cube.
    // Coordinates below are authored independently of native manifest order.
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[2,1,0],max:[12,7,10]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[20,20,20]}}
    ];
    const projected=projectUprightPrism([[2,1],[12,1],[2,7]],[0,10],
      builds[0].matrix,[128,128,0]);
    const points=groups[0].flat();
    for(const [axis,range] of [projected.x,projected.y,projected.z].entries()){
      if(Math.min(...points.map(p=>p[axis]))!==range[0]||
         Math.max(...points.map(p=>p[axis]))!==range[1])
        throw new Error('Independent source prism bounds disagree with geometry oracle');
    }
    const input={engine,archive:new Uint8Array(archive),builds,facetGroups:groups};
    let rejected=false;
    try{
      const forbidden=await openPrivateViewerEditSession({...input,syntheticSlice:true});
      await forbidden.close();
    }catch(error){rejected=String(error.message).includes('two-cube probe');}
    if(!rejected)throw new Error('Non-cube archive must remain outside synthetic reslice gate');
    const owner=await openPrivateViewerEditSession(input);
    try{
      const original=await owner.sync(builds,facets);
      const moved=[{...builds[0],matrix:matrix(175,105)},builds[1]];
      const movedFacets=facets.map((face,i)=>face.map(p=>i<8?[p[0]+25,p[1]+15,p[2]]:p));
      const edited=await owner.sync(moved,movedFacets);
      const restored=await owner.sync(builds,facets);
      return {original,edited,restored,resliceRejected:rejected,printApproved:false};
    }finally{await owner.close();}
  },{archive:Array.from(await readFile(prismPath)),facets:prismSource.facets});
  assert.deepEqual(prismWitness.original,{changed:false,comparedTriangles:20});
  assert.deepEqual(prismWitness.edited,{changed:true,comparedTriangles:20});
  assert.deepEqual(prismWitness.restored,{changed:true,comparedTriangles:20});
  assert.equal(prismWitness.resliceRejected,true);
  await writeFile('parity-output/private-prism-core-edit.json',JSON.stringify(prismWitness,null,2)+'\n');
  console.log('PASS: independent triangular prism and cube Core source, private native translation and restore, cube-only reslice rejection');
  // First non-upright-prism geometry regression: tapered triangular and
  // square frusta. Geometry editing only; the constant-section slice oracle
  // is deliberately not extended to sloped walls.
  const slopedPath='parity-output/private-sloped-core.3mf';
  const slopedFacetsPath='parity-output/private-sloped-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--sloped','--output',slopedPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',slopedPath,'--output',slopedFacetsPath],{stdio:'inherit'});
  const slopedSource=JSON.parse(await readFile(slopedFacetsPath,'utf8'));
  assert.equal(slopedSource.builds,2);
  assert.equal(slopedSource.comparedTriangles,20);
  checkSlopedCoreSections(slopedSource.facets);
  checkMultiLevelConvexSections();
  checkConcaveLSections();
  // First rectangular annulus baseline: generated independently of WASM.
  // Only CI-owned synthetic bytes reach the raw diagnostic session.
  const holePath='parity-output/private-hole-core.3mf';
  const holeFacetsPath='parity-output/private-hole-facets.json';
  const holeRepackPath='parity-output/private-hole-repacked.3mf';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--rectangular-hole','--output',holePath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',holePath,'--output',holeFacetsPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',holePath,'--deflate','--xml-layout','--output',holeRepackPath],{stdio:'inherit'});
  const holeSource=JSON.parse(await readFile(holeFacetsPath,'utf8'));
  assert.equal(holeSource.builds,2);
  assert.equal(holeSource.comparedTriangles,64);
  const holeGroups=[holeSource.facets.slice(0,32),holeSource.facets.slice(32)];
  const {createRectangularHoleSectionWitness,inspectRectangularHoleInteriorDeposition,inspectRectangularHoleWallDeposition}=await import('./diagnose-concave-core-sections.mjs');
  assert.deepEqual(holeGroups.map(g=>createRectangularHoleSectionWitness(g).sectionAt(6).areaMm2),[272,296]);
  const syntheticHole=(omit=false,innerMode='none')=>{
    const lines=['G90','M83'];
    for(let k=5;k<=70;k++){
      lines.push('G0 Z'+(k/5));
      for(const [i,g] of holeGroups.entries()){
        const w=createRectangularHoleSectionWitness(g);
        if(k/5>w.zBoundsMm[1]||(omit&&k===25&&i===0))continue;
        const section=w.sectionAt(k/5),ring=section.polygon;
        for(let j=0;j<4;j++){
          const [x,y]=ring[j], [u,v]=ring[(j+1)%4];
          lines.push('G0 X'+x+' Y'+y,'G1 X'+u+' Y'+v+' E1');
        }
        if(innerMode!=='none'){
          const h=section.holes[0];
          for(let j=0;j<4;j++){
            const a=h[j],b=h[(j+1)%4];
            const dx=Math.sign(b[0]-a[0]),dy=Math.sign(b[1]-a[1]);
            const p=[a[0]-.3*dy,a[1]+.3*dx],q=[b[0]-.3*dy,b[1]+.3*dx];
            const bad=k===30&&i===0&&j===0;
            if(bad&&innerMode==='missing')continue;
            if(bad&&innerMode==='duplicates')for(let n=0;n<4;n++)
              lines.push('G0 X'+p[0]+' Y'+p[1],'G1 X'+((p[0]+q[0])/2)+' Y'+((p[1]+q[1])/2)+' E1');
            else {
              const mid=p.map((v,j)=>(v+q[j])/2);
              lines.push('G0 X'+p[0]+' Y'+p[1],'G1 X'+mid[0]+' Y'+mid[1]+' E1','G1 X'+q[0]+' Y'+q[1]+' E1');
            }
          }
        }
      }
    }
    return lines.join('\n')+'\n';
  };
  const holeGood=syntheticHole();
  assert.deepEqual(inspectRectangularHoleInteriorDeposition(holeGood,holeGroups).map(r=>r.layers),[56,66]);
  assert.throws(()=>inspectRectangularHoleInteriorDeposition(holeGood+'G0 Z6\nG0 X151 Y96\nG1 X169 Y96 E1\n',holeGroups),/Unexpected rectangular hole interior deposition/);
  assert.throws(()=>inspectRectangularHoleInteriorDeposition(syntheticHole(true),holeGroups),/rectangular hole height or layer continuity mismatch/);
  // Outer-only paths previously passed. Require actual sampled near-inner-edge
  // centerline coverage, with split strokes and duplicate/missing-edge controls.
  assert.throws(()=>inspectRectangularHoleWallDeposition(holeGood,holeGroups),/inner edge coverage mismatch/);
  for(const mode of ['missing','duplicates'])
    assert.throws(()=>inspectRectangularHoleWallDeposition(syntheticHole(false,mode),holeGroups),/inner edge coverage mismatch/);
  const wallSynthetic=inspectRectangularHoleWallDeposition(syntheticHole(false,'complete'),holeGroups);
  assert.deepEqual(wallSynthetic.map(r=>r.extentSamples.map(s=>s.innerEdgeCoverage)),Array.from({length:2},()=>Array.from({length:3},()=>[1,1,1,1])));
  const holeReport=await page.evaluate(async ({archive,repacked,facets})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfEdit')!=='1'||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated rectangular hole baseline test');
    const {createRectangularHoleSectionWitness,createRotatedRectangularHoleSectionWitness,inspectRectangularHoleWallDeposition,inspectRotatedRectangularHoleWallDeposition}=await import('/scripts/diagnose-concave-core-sections.mjs');
    const {createBoundedRectangularHolePoseWitness}=await import('/scripts/diagnose-sloped-core-sections.mjs');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const engine=globalThis.__layerDiagnosticEngine.engine,rawBytes=new Uint8Array(archive);
    if(rawBytes.length>1_000_000||facets.length!==64)throw new Error('Unexpected rectangular hole fixture');
    const groups=[facets.slice(0,32),facets.slice(32)];
    const sectionAreas=groups.map(g=>createRectangularHoleSectionWitness(g).sectionAt(6).areaMm2);
    const checkWorld=(stl,expected=groups)=>{
      const world=auditNative3mfWorldFacets(stl,expected.flat());
      const partition=auditNative3mfWorldFacetGroups(stl,expected);
      if(world.facets!=='consistent'||world.comparedTriangles!==64||
         partition.partition!=='separable'||partition.comparedBuilds!==2)
        throw new Error('Rectangular hole native world facets differ from independent source');
    };
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[0,0,0],max:[20,16,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[18,20,14]}}
    ];
    const {canonicalVerifiedRectangularHoleCoreZip,canonicalVerifiedConcaveLCoreZip,
      canonicalVerifiedSlopedCoreZip,canonicalVerifiedMultiLevelCoreZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const verify=canonicalVerifiedRectangularHoleCoreZip;
    const bytes=await verify(rawBytes,groups,builds);
    const sameBytes=candidate=>bytes.length===candidate.length&&bytes.every((v,i)=>v===candidate[i]);
    if(!sameBytes(await verify(bytes,groups,builds))||
       !sameBytes(await verify(new Uint8Array(repacked),groups,builds)))
      throw new Error('Rectangular hole canonical bytes differ after repack or repeated normalization');
    const refuseArchive=async(candidate,g,b,check=verify)=>{
      let rejected=false;
      try{await check(candidate,g,b);}catch{rejected=true;}
      if(!rejected)throw new Error('Invalid rectangular hole archive witness accepted');
    };
    for(const old of [canonicalVerifiedConcaveLCoreZip,canonicalVerifiedSlopedCoreZip,canonicalVerifiedMultiLevelCoreZip])
      await refuseArchive(rawBytes,groups,builds,old);
    await refuseArchive(rawBytes,[groups[1],groups[0]],[builds[1],builds[0]]);
    const shifted=groups.map((g,i)=>i?g:g.map(f=>f.map(([x,y,z])=>[x+1,y,z])));
    await refuseArchive(rawBytes,shifted,[{...builds[0],matrix:matrix(151,90)},builds[1]]);
    await refuseArchive(rawBytes,[groups[0].slice(1),groups[1]],builds);
    await refuseArchive(rawBytes.slice(0,-1),groups,builds);
    const mutable=rawBytes.slice(),mutableGroups=structuredClone(groups),mutableBuilds=structuredClone(builds);
    const pending=verify(mutable,mutableGroups,mutableBuilds);
    mutable.fill(0);mutableGroups[0][0][0][0]+=1;mutableBuilds[0].matrix[12]+=1;
    if(!sameBytes(await pending))throw new Error('Rectangular hole archive snapshot changed during verification');
    checkWorld(await engine.threeMfToStl(bytes));
    console.log('PASS: isolated rectangular hole archive canonicalization, repack equivalence, ordered immutable witness, old gates, stale pose and truncated ZIP refusal');
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',bytes);
      const manifest=await session.getManifest();
      if(manifest.instances?.length!==2||manifest.objects?.length!==2||manifest.plates?.length!==1)
        throw new Error('Expected two rectangular hole objects on one native plate');
      await applySynthetic3mfTestProfile(session);
      // CI-only raw relay: no runtime admission or new Prepare flag.
      const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');

      const projectPose=createBoundedRectangularHolePoseWitness(groups,builds);
      const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
      const movedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])),groups[1]];
      const affine=[{...builds[0],matrix:[0,1.25,0,0,-0.75,0,0,0,
        0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
      const affineGroups=[groups[0].map(f=>f.map(([x,y,z])=>
        [205-(y-90)*0.75,135+(x-150)*1.25,z*1.1])),groups[1]];
      // Compose a separate oblique pose and independent world vertices.
      const theta=Math.PI/6,c=Math.cos(theta),s=Math.sin(theta);
      const oblique=[{...builds[0],matrix:[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
        0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
      const obliqueGroups=[groups[0].map(f=>f.map(([x,y,z])=>
        [205+(x-150)*1.25*c-(y-90)*0.75*s,135+(x-150)*1.25*s+(y-90)*0.75*c,z*1.1])),groups[1]];
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Rectangular hole edit allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Rectangular hole private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expected,stale=null,rotated=false,staleRotated=false)=>{
        const projected=projectPose(next).flat(3),reference=expected.flat(3);
        if(projected.length!==reference.length||projected.some((v,i)=>Math.abs(v-reference[i])>1e-6))
          throw new Error('Rectangular hole pose precondition differs from independent affine expectation');
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        checkWorld(stl,expected);
        if(stale&&auditNative3mfWorldFacets(stl,stale.flat()).facets!=='mismatch')
          throw new Error('Stale rectangular hole facets did not reject');
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=(rotated?inspectRotatedRectangularHoleWallDeposition:inspectRectangularHoleWallDeposition)(gcode,expected);
        if(stale){
          let refused=false;
          try{(staleRotated?inspectRotatedRectangularHoleWallDeposition:inspectRectangularHoleWallDeposition)(gcode,stale);}
          catch(error){refused=String(error.message).includes('Unexpected '+(staleRotated?'rotated ':'')+'rectangular hole interior deposition');}
          if(!refused)throw new Error('Stale rectangular hole deposition accepted');
        }
        return {changed:state.changed,deposition,gcodeBytes,comparedTriangles:64,
          sectionAreas:expected.map(g=>(rotated?createRotatedRectangularHoleSectionWitness:createRectangularHoleSectionWitness)(g).sectionAt(6).areaMm2),
          printApproved:false,nativeDesktopGcodeParity:false};
      };
      const baseline=await witness(builds,groups);
      const edited=await witness(moved,movedGroups,groups);
      const transformed=await witness(affine,affineGroups,movedGroups);
      const affineRestored=await witness(moved,movedGroups,affineGroups);
      const obliqueTransformed=await witness(oblique,obliqueGroups,movedGroups,true);
      const obliqueRestored=await witness(moved,movedGroups,obliqueGroups,false,true);
      const restored=await witness(builds,groups,movedGroups);
      return {...baseline,sectionAreas,edited,transformed,affineRestored,obliqueTransformed,obliqueRestored,restored};
    }finally{await session.dispose();}
  },{archive:Array.from(await readFile(holePath)),repacked:Array.from(await readFile(holeRepackPath)),facets:holeSource.facets});
  assert.deepEqual(holeReport.sectionAreas,[272,296]);
  assert.deepEqual(holeReport.deposition.map(r=>r.layers),[56,66]);
  assert.equal(holeReport.changed,false);
  for(const state of [holeReport.edited,holeReport.transformed,holeReport.affineRestored,holeReport.obliqueTransformed,holeReport.obliqueRestored,holeReport.restored])
    assert.equal(state.changed,true);
  assert.deepEqual(holeReport.edited.deposition.map(r=>r.layers),[56,66]);
  assert.deepEqual(holeReport.transformed.deposition.map(r=>r.layers),[62,66]);
  assert.deepEqual(holeReport.transformed.sectionAreas,[255,296]);
  assert.deepEqual(holeReport.affineRestored.deposition,holeReport.edited.deposition);
  assert.deepEqual(holeReport.obliqueTransformed.deposition.map(r=>r.layers),[62,66]);
  assert.ok(Math.abs(holeReport.obliqueTransformed.deposition[0].zBoundsMm[1]-13.2)<0.002);
  for(const [i,area] of [255,296].entries())
    assert.ok(Math.abs(holeReport.obliqueTransformed.sectionAreas[i]-area)<1e-7);
  // The rigid witness may choose another starting edge for the fixed sibling.
  // Compare its coverage multiset as well as its unchanged layer/extent evidence.
  const normalizedSibling=r=>({...r,extentSamples:r.extentSamples.map(s=>({...s,
    innerEdgeCoverage:s.innerEdgeCoverage.map(v=>Math.round(v*1e7)/1e7).sort((a,b)=>a-b)}))});
  assert.deepEqual(normalizedSibling(holeReport.obliqueTransformed.deposition[1]),normalizedSibling(holeReport.deposition[1]));
  assert.deepEqual(holeReport.obliqueRestored.deposition,holeReport.edited.deposition);
  assert.deepEqual(holeReport.restored.deposition,holeReport.deposition);
  for(const state of [holeReport,holeReport.edited,holeReport.transformed,holeReport.affineRestored,holeReport.obliqueTransformed,holeReport.obliqueRestored,holeReport.restored]){
    for(const r of state.deposition){
      assert.equal(r.extentSamples.length,3);
      for(const s of r.extentSamples){
        assert.equal(s.innerEdgeCoverage.length,4);
        assert.ok(s.innerEdgeCoverage.every(v=>Number.isFinite(v)&&v>=0.9-1e-8&&v<=1+1e-8));
      }
    }
    assert.equal(state.comparedTriangles,64);
    assert.equal(state.printApproved,false);
    assert.equal(state.nativeDesktopGcodeParity,false);
    assert.equal('gcode' in state,false);
  }
  await writeFile('parity-output/private-rectangular-hole-deposition.json',JSON.stringify(holeReport,null,2)+'\n');
  console.log('PASS: real isolated WASM rectangular through-hole baseline, fractional XY, quarter-turn nonuniform XYZ, two-stage restoration, 64 independent world facets, fixed-layer continuity, full chord hole exclusion and sampled inner-edge coverage; no runtime admission or raw G-code export');
  console.log('PASS: real isolated WASM rectangular through-hole +30 degree nonuniform XYZ, independent pose guard and facets, sampled inner-edge coverage, stale-pose refusal, fixed sibling and restoration');
  // The raw-session report above is independent of the probe-only owner.
  const holeOwnerReport=await page.evaluate(async ({raw,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const groups=[facets.slice(0,32),facets.slice(32)];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[0,0,0],max:[20,16,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[18,20,14]}}
    ];
    const input={engine,archive:new Uint8Array(raw),builds,facetGroups:groups,syntheticSlice:true};
    const refuse=async operation=>{try{await operation();}catch{return true;}return false;};
    const refusedOpen=()=>refuse(async()=>{const unexpected=await openPrivateViewerEditSession(input);await unexpected.close();});
    const saved=location.href,url=new URL(saved);
    if(!await refusedOpen())throw new Error('Default slice gate accepted rectangular hole owner');
    try{
      for(const flag of ['privateSlopedCoreSlice','privateMultiLevelCoreSlice','privateConcaveLCoreSlice']){
        const old=new URL(url);old.searchParams.set(flag,'1');history.replaceState(null,'',old);
        if(!await refusedOpen())throw new Error('Old owner accepted rectangular hole source');
      }
      url.searchParams.set('privateRectangularHoleCoreSlice','1');
      for(const flag of ['privateSlopedCoreSlice','privateMultiLevelCoreSlice','privateConcaveLCoreSlice','privatePrismSlice','privateDirectPrismSlice','privateThreePrismSlice','privateMultiPrismSlice']){
        const conflict=new URL(url);conflict.searchParams.set(flag,'1');history.replaceState(null,'',conflict);
        if(!await refusedOpen())throw new Error('Conflicting rectangular hole owner accepted: '+flag);
      }
      for(const flag of ['private3mfEdit','private3mfSlice']){
        const missing=new URL(url);missing.searchParams.delete(flag);history.replaceState(null,'',missing);
        if(!await refusedOpen())throw new Error('Missing opt-in accepted: '+flag);
      }
      for(const pathname of ['/','/index.html','/unsupported.html']){
        const other=new URL(url);other.pathname=pathname;other.searchParams.delete('engineLab');
        if(pathname==='/unsupported.html')other.searchParams.set('engineLab','1');
        history.replaceState(null,'',other);
        if(!await refusedOpen())throw new Error('Rectangular hole owner admitted unapproved route');
      }
      history.replaceState(null,'',url);
      const owner=await openPrivateViewerEditSession(input);
      const theta=Math.PI/6,c=Math.cos(theta),s=Math.sin(theta);
      const oblique=[{...builds[0],matrix:[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
        0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
      const obliqueFacets=groups[0].map(f=>f.map(([x,y,z])=>
        [205+(x-150)*1.25*c-(y-90)*0.75*s,135+(x-150)*1.25*s+(y-90)*0.75*c,z*1.1])).concat(groups[1]);
      try{
        const baseline=await owner.sliceSynthetic(builds,facets,{includePreview:true});
        if(!baseline.preview.layers.length||!baseline.preview.extrusions||
           'gcode' in baseline||'gcode' in baseline.preview)
          throw new Error('Missing or unsafe rectangular hole owner preview');
        const edited=await owner.sync(oblique,obliqueFacets);
        const transformed=await owner.sliceSynthetic(oblique,obliqueFacets);
        const restored=await owner.sync(builds,facets);
        const restoredSlice=await owner.sliceSynthetic(builds,facets);
        if(!edited.changed||!restored.changed||edited.comparedTriangles!==64||restored.comparedTriangles!==64)
          throw new Error('Rectangular hole owner edit not committed');
        if(!await refuse(()=>owner.sliceSynthetic(oblique,obliqueFacets))||
           !await refuse(()=>owner.sync(builds,facets)))
          throw new Error('Rectangular hole owner allowed implicit edit or failed to close');
        return {baseline:baseline.evidence,transformed,restored:restoredSlice,
          previewLayers:baseline.preview.layers.length};
      }finally{await owner.close();}
    }finally{history.replaceState(null,'',saved);}
  },{raw:Array.from(await readFile(holeRepackPath)),facets:holeSource.facets});
  for(const [key,reference] of [['baseline',null],['transformed','obliqueTransformed'],['restored','restored']]){
    const expected=reference?holeReport[reference]:holeReport;
    assert.deepEqual(holeOwnerReport[key].deposition,expected.deposition);
    assert.equal(holeOwnerReport[key].printApproved,false);
    assert.equal(holeOwnerReport[key].nativeDesktopGcodeParity,false);
    assert.equal('gcode' in holeOwnerReport[key],false);
  }
  assert.ok(holeOwnerReport.previewLayers>40);
  console.log('PASS: isolated rectangular hole owner, repacked canonical source, oblique XYZ and restore evidence, preview, old/conflicting/missing flags, unapproved route refusal and stale-session closure');
  // Independent Python-authored opposite-notch L prisms; no runtime admission.
  const concavePath='parity-output/private-concave-core.3mf';
  const concaveFacetsPath='parity-output/private-concave-facets.json';
  const concaveRepackPath='parity-output/private-concave-repacked.3mf';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--concave','--output',concavePath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',concavePath,'--output',concaveFacetsPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',concavePath,'--deflate','--xml-layout','--output',concaveRepackPath],{stdio:'inherit'});
  const concaveSource=JSON.parse(await readFile(concaveFacetsPath,'utf8'));
  assert.equal(concaveSource.builds,2);
  assert.equal(concaveSource.comparedTriangles,40);
  const concaveGroups=[concaveSource.facets.slice(0,20),concaveSource.facets.slice(20)];
  const {inspectConcaveLInteriorDeposition,inspectRotatedConcaveLInteriorDeposition}=await import('./diagnose-concave-core-sections.mjs');
  // Independent positive and negative controls exercise the complete
  // G-code oracle, rather than only the underlying polygon predicate.
  const insetRings=[
    [[150.25,90.25],[163.75,90.25],[163.75,94.75],[155.75,94.75],[155.75,101.75],[150.25,101.75]],
    [[89.75,89.75],[74.25,89.75],[74.25,84.25],[83.25,84.25],[83.25,76.25],[89.75,76.25]]
  ];
  const syntheticConcave=(omit=false,centerOnly=false,firstTransform=p=>p)=>{
    const lines=['G21','G90','M83'];
    for(let k=5;k<=70;k++)for(const [i,ring] of insetRings.entries()){
      if(i===0&&(k>60||(omit&&k===31)))continue;
      const points=(centerOnly&&i===0?[[151,91],[152,91]]:ring).map(p=>i===0?firstTransform(p):p);
      lines.push('G0 Z'+(k/5).toFixed(1),'G0 X'+points[0][0]+' Y'+points[0][1]);
      for(const p of [...points.slice(1),points[0]])lines.push('G1 X'+p[0]+' Y'+p[1]+' E1');
    }
    return lines.join('\n')+'\n';
  };
  const knownGood=syntheticConcave();
  assert.deepEqual(inspectConcaveLInteriorDeposition(knownGood,concaveGroups).map(r=>r.layers),[56,66]);
  assert.throws(()=>inspectConcaveLInteriorDeposition(knownGood+'G0 Z6\nG0 X152 Y100\nG1 X162 Y92 E1\n',concaveGroups),/Unexpected concave interior deposition/);
  assert.throws(()=>inspectConcaveLInteriorDeposition(knownGood+'G0 Z12.2\nG0 X151 Y91\nG1 X152 Y91 E1\n',concaveGroups),/Unexpected concave interior deposition/);
  assert.throws(()=>inspectConcaveLInteriorDeposition(syntheticConcave(true),concaveGroups),/Concave height or layer continuity mismatch/);
  assert.throws(()=>inspectConcaveLInteriorDeposition(syntheticConcave(false,true),concaveGroups),/Concave deposition extent mismatch/);
  console.log('PASS: concave fixed-layer G-code oracle rejects notch chord, overheight, missing layer and center-only deposition');
  // Independent rotated G-code controls: preserve the original Z grid and
  // rotate the first L by 30 degrees at a disjoint position.
  const rt=Math.PI/6,rc=Math.cos(rt),rs=Math.sin(rt);
  const rotateControl=([x,y])=>[205+rc*(x-150)-rs*(y-90),135+rs*(x-150)+rc*(y-90)];
  const rotatedControlGroups=[concaveGroups[0].map(f=>f.map(p=>[...rotateControl(p),p[2]])),concaveGroups[1]];
  const rotatedGood=syntheticConcave(false,false,rotateControl);
  assert.deepEqual(inspectRotatedConcaveLInteriorDeposition(rotatedGood,rotatedControlGroups).map(r=>r.layers),[56,66]);
  assert.throws(()=>inspectConcaveLInteriorDeposition(rotatedGood,rotatedControlGroups),/Unsupported bounded concave L prism/);
  const notchA=rotateControl([152,100]),notchB=rotateControl([162,92]);
  assert.throws(()=>inspectRotatedConcaveLInteriorDeposition(rotatedGood+'G0 Z6\nG0 X'+notchA[0]+' Y'+notchA[1]+'\nG1 X'+notchB[0]+' Y'+notchB[1]+' E1\n',rotatedControlGroups),/Unexpected concave interior deposition/);
  assert.throws(()=>inspectRotatedConcaveLInteriorDeposition(syntheticConcave(true,false,rotateControl),rotatedControlGroups),/Concave height or layer continuity mismatch/);
  console.log('PASS: rotated L fixed-grid deposition control and notch chord refusal; orthogonal gate unchanged');
  const concaveReport=await page.evaluate(async ({archive,repacked,facets})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfEdit')!=='1'||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated concave baseline test');
    const {createConcaveLSectionWitness,inspectConcaveLInteriorDeposition,inspectRotatedConcaveLInteriorDeposition}=await import('/scripts/diagnose-concave-core-sections.mjs');
    const {createConvexSectionWitness,createBoundedConcaveLPoseWitness}=await import('/scripts/diagnose-sloped-core-sections.mjs');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const engine=globalThis.__layerDiagnosticEngine.engine,rawBytes=new Uint8Array(archive);
    if(rawBytes.length>1_000_000||facets.length!==40)throw new Error('Unexpected concave fixture');
    const groups=[facets.slice(0,20),facets.slice(20)];
    const sectionAreas=groups.map((g,i)=>{
      const w=createConcaveLSectionWitness(g);
      if(w.zBoundsMm[0]!==0||w.zBoundsMm[1]!==[12,14][i]||
         w.sectionAt(6).areaMm2!==[112,152][i])throw new Error('Unexpected concave source section');
      let refused=false;
      try{createConvexSectionWitness(g);}catch(error){refused=String(error.message).includes('Unsupported bounded convex section mesh');}
      if(!refused)throw new Error('Convex runtime witness accepted concave fixture');
      return w.sectionAt(6).areaMm2;
    });
    const checkWorld=(stl,expected=groups)=>{
      const world=auditNative3mfWorldFacets(stl,expected.flat());
      const partition=auditNative3mfWorldFacetGroups(stl,expected);
      if(world.facets!=='consistent'||world.comparedTriangles!==40||
         partition.partition!=='separable'||partition.comparedBuilds!==2)
        throw new Error('Concave native world facets differ from independently extracted source');
    };
    const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[0,0,0],max:[14,12,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[-16,-14,0],max:[0,0,14]}}
    ];
    const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
    const movedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])),groups[1]];
    const projectPose=createBoundedConcaveLPoseWitness(groups,builds);
    const {canonicalVerifiedConcaveLCoreZip,canonicalVerifiedSlopedCoreZip,canonicalVerifiedMultiLevelCoreZip}=
      await import('/scripts/preflight-3mf-zip.mjs');
    const bytes=await canonicalVerifiedConcaveLCoreZip(rawBytes,groups,builds);
    const sameBytes=candidate=>bytes.length===candidate.length&&bytes.every((v,i)=>v===candidate[i]);
    if(!sameBytes(await canonicalVerifiedConcaveLCoreZip(bytes,groups,builds))||
       !sameBytes(await canonicalVerifiedConcaveLCoreZip(new Uint8Array(repacked),groups,builds)))
      throw new Error('Concave canonical bytes differ after repack or repeated normalization');
    const refuseArchive=async (candidate,g,b,verify=canonicalVerifiedConcaveLCoreZip)=>{
      let rejected=false;
      try{await verify(candidate,g,b);}catch{rejected=true;}
      if(!rejected)throw new Error('Invalid concave archive witness accepted');
    };
    await refuseArchive(rawBytes,groups,builds,canonicalVerifiedSlopedCoreZip);
    await refuseArchive(rawBytes,groups,builds,canonicalVerifiedMultiLevelCoreZip);
    await refuseArchive(rawBytes,[groups[1],groups[0]],[builds[1],builds[0]]);
    await refuseArchive(rawBytes,movedGroups,moved);
    await refuseArchive(rawBytes.slice(0,-1),groups,builds);
    const mutable=rawBytes.slice(),mutableGroups=structuredClone(groups),mutableBuilds=structuredClone(builds);
    const pending=canonicalVerifiedConcaveLCoreZip(mutable,mutableGroups,mutableBuilds);
    mutable.fill(0);mutableGroups[0][0][0][0]+=1;mutableBuilds[0].matrix[12]+=1;
    if(!sameBytes(await pending))throw new Error('Concave archive snapshot changed during verification');
    checkWorld(await engine.threeMfToStl(bytes));
    console.log('PASS: isolated concave L archive canonicalization, repack equivalence, immutable ordered witness, convex gate, stale pose and truncated ZIP refusal');
    // Exact quarter-turn retains the independent orthogonal L oracle.
    const affine=[{...builds[0],matrix:[0,1.25,0,0,-0.75,0,0,0,
      0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
    const affineGroups=[groups[0].map(f=>f.map(([x,y,z])=>
      [205-(y-90)*0.75,135+(x-150)*1.25,z*1.1])),groups[1]];
    // An independently composed oblique pose, after the existing quarter-turn
    // regression. Keep a disjoint stale pose for both geometry and deposition.
    const theta=Math.PI/6,c=Math.cos(theta),s=Math.sin(theta);
    const oblique=[{...builds[0],matrix:[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
      0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
    const obliqueGroups=[groups[0].map(f=>f.map(([x,y,z])=>
      [205+(x-150)*1.25*c-(y-90)*0.75*s,135+(x-150)*1.25*s+(y-90)*0.75*c,z*1.1])),groups[1]];
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',bytes);
      const manifest=await session.getManifest();
      if(manifest.instances?.length!==2||manifest.objects?.length!==2||manifest.plates?.length!==1)
        throw new Error('Expected two concave objects on one native plate');
      await applySynthetic3mfTestProfile(session);
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Concave edit allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Concave private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expected,stale=null,rotated=false,staleRotated=false)=>{
        const projected=projectPose(next).flat(3),reference=expected.flat(3);
        if(projected.length!==reference.length||projected.some((v,i)=>Math.abs(v-reference[i])>1e-6))
          throw new Error('Concave pose precondition differs from independent affine expectation');
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        checkWorld(stl,expected);
        if(stale&&auditNative3mfWorldFacets(stl,stale.flat()).facets!=='mismatch')
          throw new Error('Stale concave facets did not reject');
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=(rotated?inspectRotatedConcaveLInteriorDeposition:inspectConcaveLInteriorDeposition)(gcode,expected);
        if(stale){
          let refused=false;
          try{(staleRotated?inspectRotatedConcaveLInteriorDeposition:inspectConcaveLInteriorDeposition)(gcode,stale);}
          catch(error){refused=String(error.message).includes('Unexpected concave interior deposition');}
          if(!refused)throw new Error('Stale concave deposition accepted');
        }
        return {changed:state.changed,deposition,gcodeBytes,comparedTriangles:40,
          printApproved:false,nativeDesktopGcodeParity:false};
      };
      const baseline=await witness(builds,groups);
      const edited=await witness(moved,movedGroups,groups);
      const transformed=await witness(affine,affineGroups,movedGroups);
      const affineRestored=await witness(moved,movedGroups,affineGroups);
      const obliqueTransformed=await witness(oblique,obliqueGroups,movedGroups,true);
      const obliqueRestored=await witness(moved,movedGroups,obliqueGroups,false,true);
      const restored=await witness(builds,groups,movedGroups);
      return {sectionAreas,...baseline,edited,transformed,affineRestored,obliqueTransformed,obliqueRestored,restored};
    }finally{await session.dispose();}
  },{archive:Array.from(await readFile(concavePath)),repacked:Array.from(await readFile(concaveRepackPath)),facets:concaveSource.facets});
  assert.deepEqual(concaveReport.sectionAreas,[112,152]);
  assert.deepEqual(concaveReport.deposition.map(r=>r.layers),[56,66]);
  assert.equal(concaveReport.changed,false);
  assert.deepEqual(concaveReport.edited.deposition.map(r=>r.layers),[56,66]);
  assert.deepEqual(concaveReport.transformed.deposition.map(r=>r.layers),[62,66]);
  assert.ok(Math.abs(concaveReport.transformed.deposition[0].zBoundsMm[1]-13.2)<0.002);
  assert.deepEqual(concaveReport.obliqueTransformed.deposition.map(r=>r.layers),[62,66]);
  assert.ok(Math.abs(concaveReport.obliqueTransformed.deposition[0].zBoundsMm[1]-13.2)<0.002);
  for(const state of [concaveReport,concaveReport.edited,concaveReport.transformed,
    concaveReport.affineRestored,concaveReport.obliqueTransformed,concaveReport.obliqueRestored,concaveReport.restored]){
    if(state!==concaveReport)assert.equal(state.changed,true);
    assert.equal(state.comparedTriangles,40);
    assert.equal(state.printApproved,false);
    assert.equal(state.nativeDesktopGcodeParity,false);
    assert.deepEqual(state.deposition[1],concaveReport.deposition[1]);
    for(const r of state.deposition){
      assert.ok(r.segments>100);
      assert.equal(r.extentSamples.length,3);
    }
  }
  assert.deepEqual(concaveReport.affineRestored.deposition,concaveReport.edited.deposition);
  assert.deepEqual(concaveReport.obliqueRestored.deposition,concaveReport.edited.deposition);
  assert.deepEqual(concaveReport.restored.deposition,concaveReport.deposition);
  await writeFile('parity-output/private-concave-core-deposition.json',JSON.stringify(concaveReport,null,2)+'\n');
  console.log('PASS: real isolated WASM opposite-notch concave L baseline, fractional XY, quarter-turn nonuniform XYZ scale and two-stage restore; forty world facets, full planar chord containment, stale pose refusal; no runtime admission or raw G-code export');
  console.log('PASS: real isolated WASM concave L +30 degree oblique nonuniform XYZ, independent pose guard, full chord and extent witnesses, fixed sibling and pose restoration');
  // Independent raw-session baseline above remains the oracle for the owner.
  const concaveOwnerReport=await page.evaluate(async ({raw,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const groups=[facets.slice(0,20),facets.slice(20)];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[0,0,0],max:[14,12,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[-16,-14,0],max:[0,0,14]}}
    ];
    const input={engine,archive:new Uint8Array(raw),builds,facetGroups:groups,syntheticSlice:true};
    const refuse=async operation=>{try{await operation();}catch{return true;}return false;};
    const refusedOpen=()=>refuse(async()=>{const unexpected=await openPrivateViewerEditSession(input);await unexpected.close();});
    const saved=location.href,url=new URL(saved);
    if(!await refusedOpen())throw new Error('Default slice gate accepted concave L owner');
    try{
      for(const flag of ['privateSlopedCoreSlice','privateMultiLevelCoreSlice']){
        const old=new URL(url);old.searchParams.set(flag,'1');
        history.replaceState(null,'',old);
        if(!await refusedOpen())throw new Error('Convex owner accepted concave L source');
      }
      url.searchParams.set('privateConcaveLCoreSlice','1');
      for(const flag of ['privateSlopedCoreSlice','privateMultiLevelCoreSlice','privatePrismSlice','privateDirectPrismSlice','privateThreePrismSlice','privateMultiPrismSlice']){
        const conflict=new URL(url);conflict.searchParams.set(flag,'1');
        history.replaceState(null,'',conflict);
        if(!await refusedOpen())throw new Error('Conflicting concave L owner accepted: '+flag);
      }
      const prepare=new URL(url);prepare.pathname='/index.html';prepare.searchParams.delete('engineLab');
      history.replaceState(null,'',prepare);
      if(!await refusedOpen())throw new Error('Concave L owner admitted Prepare without engineLab');
      prepare.pathname='/unsupported.html';prepare.searchParams.set('engineLab','1');
      history.replaceState(null,'',prepare);
      if(!await refusedOpen())throw new Error('Concave L owner admitted unrelated route');
      history.replaceState(null,'',url);
      const owner=await openPrivateViewerEditSession(input);
      const theta=Math.PI/6,c=Math.cos(theta),s=Math.sin(theta);
      const oblique=[{...builds[0],matrix:[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
        0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
      const obliqueFacets=groups[0].map(f=>f.map(([x,y,z])=>
        [205+(x-150)*1.25*c-(y-90)*0.75*s,135+(x-150)*1.25*s+(y-90)*0.75*c,z*1.1])).concat(groups[1]);
      try{
        const baseline=await owner.sliceSynthetic(builds,facets,{includePreview:true});
        if(!baseline.preview.layers.length||!baseline.preview.extrusions||
           'gcode' in baseline||'gcode' in baseline.preview)
          throw new Error('Missing or unsafe concave L owner preview');
        const edited=await owner.sync(oblique,obliqueFacets);
        const transformed=await owner.sliceSynthetic(oblique,obliqueFacets);
        const restored=await owner.sync(builds,facets);
        const restoredSlice=await owner.sliceSynthetic(builds,facets);
        if(!edited.changed||!restored.changed||edited.comparedTriangles!==40||restored.comparedTriangles!==40)
          throw new Error('Concave L owner edit not committed');
        if(!await refuse(()=>owner.sliceSynthetic(oblique,obliqueFacets))||
           !await refuse(()=>owner.sync(builds,facets)))
          throw new Error('Concave L owner allowed implicit edit or failed to close');
        return {baseline:baseline.evidence,transformed,restored:restoredSlice,
          previewLayers:baseline.preview.layers.length};
      }finally{await owner.close();}
    }finally{history.replaceState(null,'',saved);}
  },{raw:Array.from(await readFile(concaveRepackPath)),facets:concaveSource.facets});
  for(const [key,reference] of [['baseline',null],['transformed','obliqueTransformed'],['restored','restored']]){
    const expected=reference?concaveReport[reference]:concaveReport;
    assert.deepEqual(concaveOwnerReport[key].deposition,expected.deposition);
    assert.equal(concaveOwnerReport[key].printApproved,false);
    assert.equal(concaveOwnerReport[key].nativeDesktopGcodeParity,false);
    assert.equal('gcode' in concaveOwnerReport[key],false);
  }
  assert.ok(concaveOwnerReport.previewLayers>40);
  console.log('PASS: isolated concave L owner, repacked canonical source, oblique XYZ and restore evidence, preview, default/convex/conflicting/Prepare-without-engineLab/unrelated route refusal and stale-session closure');
  // Separate CI-owned archive, generated locally; no user archive admission.
  const multilevelPath='parity-output/private-multilevel-core.3mf';
  const multilevelFacetsPath='parity-output/private-multilevel-facets.json';
  const multilevelRepackPath='parity-output/private-multilevel-repacked.3mf';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--multilevel','--output',multilevelPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',multilevelPath,'--output',multilevelFacetsPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',multilevelPath,'--deflate','--xml-layout','--output',multilevelRepackPath],{stdio:'inherit'});
  const multilevelSource=JSON.parse(await readFile(multilevelFacetsPath,'utf8'));
  assert.equal(multilevelSource.builds,2);
  assert.equal(multilevelSource.comparedTriangles,40);
  const multilevelReport=await page.evaluate(async ({raw,repacked,facets})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfEdit')!=='1'||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated multilevel baseline test');
    const {createMultiLevelConvexSectionWitness,createConvexSectionWitness,inspectMultiLevelInteriorDeposition,createBoundedMultiLevelPoseWitness,createBoundedSlopedPoseWitness}=await import('/scripts/diagnose-sloped-core-sections.mjs');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const engine=globalThis.__layerDiagnosticEngine.engine,rawBytes=new Uint8Array(raw);
    if(rawBytes.length>1_000_000||facets.length!==40)throw new Error('Unexpected multilevel fixture');
    const groups=[facets.slice(0,20),facets.slice(20)];
    for(const [i,g] of groups.entries()){
      const w=createMultiLevelConvexSectionWitness(g);
      if(w.zBoundsMm[0]!==0||w.zBoundsMm[1]!==[12,14][i])
        throw new Error('Unexpected multilevel source bounds');
      let refused=false;
      try{createConvexSectionWitness(g);}catch(error){refused=String(error.message).includes('Unsupported bounded convex section mesh');}
      if(!refused)throw new Error('Two-level runtime witness accepted multilevel source');
    }
    const checkWorld=(stl,expected)=>{
      const world=auditNative3mfWorldFacets(stl,expected.flat());
      const partition=auditNative3mfWorldFacetGroups(stl,expected);
      if(world.facets!=='consistent'||world.comparedTriangles!==40||
         partition.partition!=='separable'||partition.comparedBuilds!==2)
        throw new Error('Multilevel native world facets differ from independently extracted source');
    };
    // Only the independently generated CI fixture is used here. Keep the
    // two-level runtime admission unchanged; no arbitrary pose input.
    const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[-8,-8,0],max:[8,8,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[-1,-1,0],max:[17,17,14]}}
    ];
    const projectPose=createBoundedMultiLevelPoseWitness(groups,builds);
    const {canonicalVerifiedMultiLevelCoreZip,canonicalVerifiedSlopedCoreZip}=
      await import('/scripts/preflight-3mf-zip.mjs');
    const bytes=await canonicalVerifiedMultiLevelCoreZip(rawBytes,groups,builds);
    const sameBytes=candidate=>bytes.length===candidate.length&&bytes.every((v,i)=>v===candidate[i]);
    if(!sameBytes(await canonicalVerifiedMultiLevelCoreZip(bytes,groups,builds))||
       !sameBytes(await canonicalVerifiedMultiLevelCoreZip(new Uint8Array(repacked),groups,builds)))
      throw new Error('Multilevel canonical bytes differ after repack or repeated normalization');
    const refuseArchive=async (candidate,g,b,verify=canonicalVerifiedMultiLevelCoreZip)=>{
      let rejected=false;
      try{await verify(candidate,g,b);}catch{rejected=true;}
      if(!rejected)throw new Error('Invalid multilevel archive witness accepted');
    };
    await refuseArchive(rawBytes,groups,builds,canonicalVerifiedSlopedCoreZip);
    await refuseArchive(rawBytes,[groups[1],groups[0]],[builds[1],builds[0]]);
    const shiftedBuilds=[{...builds[0],matrix:matrix(151,90)},builds[1]];
    const shiftedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+1,y,z])),groups[1]];
    await refuseArchive(rawBytes,shiftedGroups,shiftedBuilds);
    await refuseArchive(rawBytes.slice(0,-1),groups,builds);
    // Verify that caller mutation after invoking the async helper cannot change
    // the bytes or independent witnesses that are actually checked.
    const mutable=rawBytes.slice(),mutableGroups=structuredClone(groups),mutableBuilds=structuredClone(builds);
    const pending=canonicalVerifiedMultiLevelCoreZip(mutable,mutableGroups,mutableBuilds);
    mutable.fill(0);mutableGroups[0][0][0][0]+=1;mutableBuilds[0].matrix[12]+=1;
    if(!sameBytes(await pending))throw new Error('Multilevel archive snapshot changed while awaiting verification');
    checkWorld(await engine.threeMfToStl(bytes),groups);
    console.log('PASS: isolated multilevel archive canonicalization, repack equivalence, immutable ordered witness and old gate, stale witness and truncated ZIP refusal');
    let oldGuardRefused=false;
    try{createBoundedSlopedPoseWitness(groups,builds);}
    catch(error){oldGuardRefused=String(error.message).includes('Unsupported bounded convex section mesh');}
    if(!oldGuardRefused)throw new Error('Two-level pose gate accepted multilevel fixture');
    for(const m of [matrix(90,90),matrix(235,90),matrix(120,90)]){
      let refused=false;
      try{projectPose([{...builds[0],matrix:m},builds[1]]);}
      catch(error){refused=String(error.message).includes('Unsupported bounded sloped pose');}
      if(!refused)throw new Error('Invalid multilevel pose accepted');
    }
    const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
    const movedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])),groups[1]];
    const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
    const affine=[{...builds[0],matrix:[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,1.1,0,205-128,135-128,0,1]},builds[1]];
    const affineGroups=[groups[0].map(f=>f.map(([x,y,z])=>{
      const u=(x-150)*0.75,v=(y-90)*1.25;
      return [205+Math.sqrt(3)*u/2-v/2,135+u/2+Math.sqrt(3)*v/2,z*1.1];
    })),groups[1]];
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',bytes);
      const manifest=await session.getManifest();
      if(manifest.instances?.length!==2||manifest.objects?.length!==2||manifest.plates?.length!==1)
        throw new Error('Expected two multilevel objects on one native plate');
      await applySynthetic3mfTestProfile(session);
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Multilevel edit allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Multilevel private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expected,stale=null)=>{
        const projected=projectPose(next);
        if(projected.some((group,i)=>group.some((f,j)=>f.some((p,k)=>
          p.some((v,l)=>Math.abs(v-expected[i][j][k][l])>1e-6)))))
          throw new Error('Multilevel pose projection differs from independent affine expectation');
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        checkWorld(stl,expected);
        if(stale&&auditNative3mfWorldFacets(stl,stale.flat()).facets!=='mismatch')
          throw new Error('Stale multilevel facets did not reject');
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=inspectMultiLevelInteriorDeposition(gcode,expected);
        if(stale){
          let refused=false;
          try{inspectMultiLevelInteriorDeposition(gcode,stale);}
          catch(error){refused=String(error.message).includes('Unexpected sloped interior deposition');}
          if(!refused)throw new Error('Stale multilevel deposition accepted');
        }
        return {changed:state.changed,deposition,gcodeBytes,comparedTriangles:40,
          printApproved:false,nativeDesktopGcodeParity:false};
      };
      const baseline=await witness(builds,groups);
      const edited=await witness(moved,movedGroups,groups);
      const transformed=await witness(affine,affineGroups,movedGroups);
      const affineRestored=await witness(moved,movedGroups,affineGroups);
      const restored=await witness(builds,groups,movedGroups);
      return {baseline,edited,transformed,affineRestored,restored};
    }finally{await session.dispose();}
  },{raw:Array.from(await readFile(multilevelPath)),repacked:Array.from(await readFile(multilevelRepackPath)),facets:multilevelSource.facets});
  const {baseline:multiBase,edited:multiEdit,transformed:multiAffine,
    affineRestored:multiAffineRestored,restored:multiRestored}=multilevelReport;
  assert.equal(multiBase.changed,false);
  assert.deepEqual(multiBase.deposition.map(r=>r.layers),[56,66]);
  assert.deepEqual(multiEdit.deposition.map(r=>r.layers),[56,66]);
  assert.deepEqual(multiAffine.deposition.map(r=>r.layers),[62,66]);
  assert.ok(Math.abs(multiAffine.deposition[0].zBoundsMm[1]-13.2)<0.002);
  for(const [name,state] of Object.entries(multilevelReport)){
    assert.equal(state.changed,name!=='baseline');
    assert.equal(state.comparedTriangles,40);
    assert.equal(state.printApproved,false);
    assert.equal(state.nativeDesktopGcodeParity,false);
    assert.deepEqual(state.deposition[1],multiBase.deposition[1]);
    for(const r of state.deposition){
      assert.ok(r.segments>100);
      assert.equal(r.extentSamples.length,3);
    }
  }
  for(const r of multiBase.deposition){
    assert.ok(r.extentSamples[1].xySpanMm[0]>r.extentSamples[0].xySpanMm[0]+2);
    assert.ok(r.extentSamples[1].xySpanMm[0]>r.extentSamples[2].xySpanMm[0]+1);
  }
  assert.deepEqual(multiAffineRestored.deposition,multiEdit.deposition);
  assert.deepEqual(multiRestored.deposition,multiBase.deposition);
  await writeFile('parity-output/private-multilevel-core-deposition.json',JSON.stringify(multilevelReport,null,2)+'\n');
  console.log('PASS: real isolated WASM multilevel baseline, same-session fractional XY and oblique XYZ scale, two-stage restore, independent pose guard, forty world facets and deposition extents, stale pose refused; no runtime admission or raw G-code export');

  // Owner regression, independent baseline above remains the oracle.
  const multilevelOwnerReport=await page.evaluate(async ({raw,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const groups=[facets.slice(0,20),facets.slice(20)];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[-8,-8,0],max:[8,8,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[-1,-1,0],max:[17,17,14]}}
    ];
    const input={engine,archive:new Uint8Array(raw),builds,facetGroups:groups,syntheticSlice:true};
    const refuse=async operation=>{try{await operation();}catch{return true;}return false;};
    const refusedOpen=()=>refuse(async()=>{const unexpected=await openPrivateViewerEditSession(input);await unexpected.close();});
    const saved=location.href,url=new URL(saved);
    if(!await refusedOpen())throw new Error('Default slice gate accepted multilevel owner');
    try{
      const old=new URL(url);old.searchParams.set('privateSlopedCoreSlice','1');
      history.replaceState(null,'',old);
      if(!await refusedOpen())throw new Error('Two-level owner accepted multilevel source');
      url.searchParams.set('privateMultiLevelCoreSlice','1');
      for(const flag of ['privateSlopedCoreSlice','privatePrismSlice','privateDirectPrismSlice','privateThreePrismSlice','privateMultiPrismSlice']){
        const conflict=new URL(url);conflict.searchParams.set(flag,'1');
        history.replaceState(null,'',conflict);
        if(!await refusedOpen())throw new Error('Conflicting multilevel owner accepted: '+flag);
      }
      const prepare=new URL(url);prepare.pathname='/index.html';prepare.searchParams.delete('engineLab');
      history.replaceState(null,'',prepare);
      if(!await refusedOpen())throw new Error('Multilevel owner admitted Prepare without engineLab');
      history.replaceState(null,'',url);
      const owner=await openPrivateViewerEditSession(input);
      const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
      const movedFacets=groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])).concat(groups[1]);
      try{
        const baseline=await owner.sliceSynthetic(builds,facets,{includePreview:true});
        if(!baseline.preview.layers.length||!baseline.preview.extrusions)
          throw new Error('Missing multilevel owner preview');
        const edited=await owner.sync(moved,movedFacets);
        const movedSlice=await owner.sliceSynthetic(moved,movedFacets);
        const restored=await owner.sync(builds,facets);
        const restoredSlice=await owner.sliceSynthetic(builds,facets);
        if(!edited.changed||!restored.changed||edited.comparedTriangles!==40||restored.comparedTriangles!==40)
          throw new Error('Multilevel owner edit not committed');
        if(!await refuse(()=>owner.sliceSynthetic(moved,movedFacets))||
           !await refuse(()=>owner.sync(builds,facets)))
          throw new Error('Multilevel owner allowed implicit edit or failed to close');
        return {baseline:baseline.evidence,moved:movedSlice,restored:restoredSlice,
          previewLayers:baseline.preview.layers.length};
      }finally{await owner.close();}
    }finally{history.replaceState(null,'',saved);}
  },{raw:Array.from(await readFile(multilevelRepackPath)),facets:multilevelSource.facets});
  for(const [key,reference] of [['baseline','baseline'],['moved','edited'],['restored','restored']]){
    assert.deepEqual(multilevelOwnerReport[key].deposition,multilevelReport[reference].deposition);
    assert.equal(multilevelOwnerReport[key].printApproved,false);
    assert.equal(multilevelOwnerReport[key].nativeDesktopGcodeParity,false);
    assert.equal('gcode' in multilevelOwnerReport[key],false);
  }
  assert.ok(multilevelOwnerReport.previewLayers>40);
  console.log('PASS: isolated multilevel session owner, repacked canonical source, baseline/XY/restore extent evidence, local preview, old/default/conflicting/Prepare-without-engineLab refusal and stale-session closure');

  const slopedReport=await page.evaluate(async ({raw,facets})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfEdit')!=='1')
      throw new Error('Expected isolated geometry-only opt-in');
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const {deriveSourcePrism}=await import('/scripts/synthetic-3mf-pose.mjs');
    const bytes=new Uint8Array(raw),groups=[facets.slice(0,8),facets.slice(8)];
    const anchors=[[150,90,0],[90,90,0]];
    for(let i=0;i<groups.length;i++){
      let refused=false;
      try{deriveSourcePrism(groups[i],anchors[i]);}
      catch(error){refused=String(error.message).includes('Unsupported source upright prism topology');}
      if(!refused)throw new Error('Sloped model unexpectedly admitted by constant-section oracle');
    }
    // The full archive gate must also refuse, specifically on topology.
    let sourceRejected=false;
    try{await canonicalVerifiedDirectCorePrismZip(bytes,facets,{allowMultiBuilds:true});}
    catch(error){sourceRejected=String(error.message).includes('Unsupported source upright prism topology');}
    if(!sourceRejected)throw new Error('Sloped archive did not fail the direct-prism topology gate');
    const stl=await engine.threeMfToStl(bytes);
    const world=auditNative3mfWorldFacets(stl,facets);
    const partition=auditNative3mfWorldFacetGroups(stl,groups);
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[2,1,0],max:[14,11,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[16,16,14]}}
    ];
    const owner=await openPrivateViewerEditSession({engine,archive:bytes,builds,facetGroups:groups});
    try{
      if('sliceSynthetic' in owner)throw new Error('Geometry-only owner exposed slicing');
      const baseline=await owner.sync(builds,facets);
      const moved=[{...builds[0],matrix:matrix(175,105)},builds[1]];
      const movedFacets=facets.map((f,i)=>f.map(([x,y,z])=>i<8?[x+25,y+15,z]:[x,y,z]));
      const edited=await owner.sync(moved,movedFacets);
      const restored=await owner.sync(builds,facets);
      return {world,partition,baseline,edited,restored,sourceRejected,printApproved:false};
    }finally{await owner.close();}
  },{raw:Array.from(await readFile(slopedPath)),facets:slopedSource.facets});
  assert.equal(slopedReport.world.facets,'consistent');
  assert.equal(slopedReport.world.comparedTriangles,20);
  assert.equal(slopedReport.partition.partition,'separable');
  assert.equal(slopedReport.partition.comparedBuilds,2);
  assert.deepEqual(slopedReport.baseline,{changed:false,comparedTriangles:20});
  assert.deepEqual(slopedReport.edited,{changed:true,comparedTriangles:20});
  assert.deepEqual(slopedReport.restored,{changed:true,comparedTriangles:20});
  assert.equal(slopedReport.sourceRejected,true);
  assert.equal(slopedReport.printApproved,false);
  await writeFile('parity-output/private-sloped-core-edit.json',JSON.stringify(slopedReport,null,2)+'\n');
  console.log('PASS: two independently authored sloped frusta, native geometry translation and restore, direct-prism slice refusal');

  // CI-owned session only. Keep the real Prepare archive/owner gates closed.
  // A source-specific synthetic same-session witness, never arbitrary input.
  const slopedDeposition=await page.evaluate(async ({raw,facets})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfEdit')!=='1'||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated synthetic sloped test');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const {inspectSlopedInteriorDeposition,createBoundedSlopedPoseWitness}=await import('/scripts/diagnose-sloped-core-sections.mjs');
    const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const rawBytes=new Uint8Array(raw);
    if(rawBytes.length>1_000_000||facets.length!==20)throw new Error('Unexpected synthetic fixture');
    const {canonicalVerifiedSlopedCoreZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const groups=[facets.slice(0,8),facets.slice(8)];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[2,1,0],max:[14,11,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[16,16,14]}}
    ];
    const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
    // Expected world geometry is computed independently of the native relay.
    const movedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])),groups[1]];
    // Disjoint pose: stale-path rejection must not rely on overlapping footprints.
    const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
    const affine=[{...builds[0],matrix:[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,0.8,0,205-128,135-128,0,1]},builds[1]];
    const affineGroups=[groups[0].map(f=>f.map(([x,y,z])=>{
      const u=(x-150)*0.75,v=(y-90)*1.25;
      return [205+Math.sqrt(3)*u/2-v/2,135+u/2+Math.sqrt(3)*v/2,z*0.8];
    })),groups[1]];
    const projectPose=createBoundedSlopedPoseWitness(groups,builds);
    const bytes=await canonicalVerifiedSlopedCoreZip(rawBytes,groups,builds);
    const recanonical=await canonicalVerifiedSlopedCoreZip(bytes,groups,builds);
    if(bytes.length!==recanonical.length||bytes.some((v,i)=>v!==recanonical[i]))
      throw new Error('Sloped archive canonicalization is not idempotent');
    const refuse=async (candidate,g,b)=>{
      let rejected=false;
      try{await canonicalVerifiedSlopedCoreZip(candidate,g,b);}catch{rejected=true;}
      if(!rejected)throw new Error('Invalid sloped archive witness accepted');
    };
    // Each witness remains a valid convex pose, but no longer matches the
    // exact source bytes (order, partition or initial translation).
    await refuse(rawBytes,[groups[1],groups[0]],[builds[1],builds[0]]);
    const shiftedBuilds=[{...builds[0],matrix:matrix(151,90)},builds[1]];
    const shiftedGroups=[groups[0].map(f=>f.map(([x,y,z])=>[x+1,y,z])),groups[1]];
    await refuse(rawBytes,shiftedGroups,shiftedBuilds);
    await refuse(rawBytes.slice(0,-1),groups,builds);
    console.log('PASS: isolated sloped canonical source and ordered pose binding, stale witness and truncated ZIP refusal');
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',bytes);
      const manifest=await session.getManifest();
      if(manifest.instances?.length!==2||manifest.objects?.length!==2||manifest.plates?.length!==1)
        throw new Error('Expected two synthetic sloped builds on one plate');
      await applySynthetic3mfTestProfile(session);
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Sloped edit allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Sloped private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expected,stale=null)=>{
        const projected=projectPose(next);
        const actual=projected.flat(3),reference=expected.flat(3);
        if(actual.length!==reference.length||actual.some((v,i)=>Math.abs(v-reference[i])>1e-6))
          throw new Error('Sloped pose precondition disagrees with independent geometry');
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        if(auditNative3mfWorldFacets(stl,expected.flat()).facets!=='consistent'||
           auditNative3mfWorldFacetGroups(stl,expected).partition!=='separable')
          throw new Error('Sloped same-session facet mismatch');
        if(stale&&auditNative3mfWorldFacets(stl,stale.flat()).facets!=='mismatch')
          throw new Error('Stale sloped facets did not reject');
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=inspectSlopedInteriorDeposition(gcode,expected);
        if(stale){
          let refused=false;
          try{inspectSlopedInteriorDeposition(gcode,stale);}
          catch(error){refused=String(error.message).includes('Unexpected sloped interior deposition');}
          if(!refused)throw new Error('Stale sloped deposition accepted');
        }
        return {changed:state.changed,deposition,gcodeBytes,printApproved:false,nativeDesktopGcodeParity:false};
      };
      const baseline=await witness(builds,groups);
      const edited=await witness(moved,movedGroups,groups);
      const transformed=await witness(affine,affineGroups,movedGroups);
      const affineRestored=await witness(moved,movedGroups,affineGroups);
      const restored=await witness(builds,groups,movedGroups);
      return {baseline,edited,transformed,affineRestored,restored};
    }finally{await session.dispose();}
  },{raw:Array.from(await readFile(slopedPath)),facets:slopedSource.facets});
  assert.equal(slopedDeposition.baseline.changed,false);
  assert.equal(slopedDeposition.edited.changed,true);
  assert.equal(slopedDeposition.restored.changed,true);
  for(const state of Object.values(slopedDeposition)){
    assert.equal(state.printApproved,false);
    assert.equal(state.nativeDesktopGcodeParity,false);
    assert.equal(state.deposition.length,2);
    assert.ok(state.deposition.every(r=>r.layers>40&&r.segments>100));
    assert.deepEqual(state.deposition[1],slopedDeposition.baseline.deposition[1]);
  }
  assert.equal(slopedDeposition.transformed.changed,true);
  assert.equal(slopedDeposition.affineRestored.changed,true);
  assert.deepEqual(slopedDeposition.baseline.deposition.map(r=>r.layers),[56,66]);
  assert.deepEqual(slopedDeposition.transformed.deposition.map(r=>r.layers),[44,66]);
  assert.ok(Math.abs(slopedDeposition.transformed.deposition[0].zBoundsMm[1]-9.6)<0.002);
  assert.deepEqual(slopedDeposition.affineRestored.deposition,slopedDeposition.edited.deposition);
  assert.deepEqual(slopedDeposition.edited.deposition.map(r=>[r.layers,r.zBoundsMm]),slopedDeposition.baseline.deposition.map(r=>[r.layers,r.zBoundsMm]));
  assert.deepEqual(slopedDeposition.restored.deposition,slopedDeposition.baseline.deposition);
  await writeFile('parity-output/private-sloped-core-deposition.json',JSON.stringify(slopedDeposition,null,2)+'\n');
  console.log('PASS: independent sloped midpoint sections contain real WASM synthetic baseline interior deposition; same-session fractional XY edit, oblique nonuniform XYZ scale and restore, stale facets and deposition refused; no UI slice admission or raw G-code export');
  // Separate real owner proof, before enabling the Prepare route. Keep the
  // independent session above as a second oracle for its numeric summaries.
  const slopedOwnerReport=await page.evaluate(async ({raw,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const groups=[facets.slice(0,8),facets.slice(8)];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=[
      {key:1,matrix:matrix(150,90),bounds:{min:[2,1,0],max:[14,11,12]}},
      {key:2,matrix:matrix(90,90),bounds:{min:[0,0,0],max:[16,16,14]}}
    ];
    const input={engine,archive:new Uint8Array(raw),builds,facetGroups:groups,syntheticSlice:true};
    const refuse=async operation=>{
      try{await operation();}catch{return true;}
      return false;
    };
    const refusedOpen=async()=>refuse(async()=>{
      const unexpected=await openPrivateViewerEditSession(input);
      await unexpected.close();
    });
    if(!await refusedOpen())throw new Error('Default slice gate accepted sloped owner');
    const saved=location.href,url=new URL(saved);
    url.searchParams.set('privateSlopedCoreSlice','1');
    history.replaceState(null,'',url);
    try{
      const conflicting=new URL(url);conflicting.searchParams.set('privatePrismSlice','1');
      history.replaceState(null,'',conflicting);
      if(!await refusedOpen())throw new Error('Conflicting sloped/prism gates accepted');
      history.replaceState(null,'',url);
      const owner=await openPrivateViewerEditSession(input);
      const moved=[{...builds[0],matrix:matrix(175.5,105.25)},builds[1]];
      const movedFacets=groups[0].map(f=>f.map(([x,y,z])=>[x+25.5,y+15.25,z])).concat(groups[1]);
      try{
        const baseline=await owner.sliceSynthetic(builds,facets,{includePreview:true});
        if(!baseline.preview.layers.length||!baseline.preview.extrusions)
          throw new Error('Missing sloped owner preview');
        const edited=await owner.sync(moved,movedFacets);
        const movedSlice=await owner.sliceSynthetic(moved,movedFacets);
        const restored=await owner.sync(builds,facets);
        const restoredSlice=await owner.sliceSynthetic(builds,facets);
        if(!edited.changed||!restored.changed)throw new Error('Sloped owner edit not committed');
        if(!await refuse(()=>owner.sliceSynthetic(moved,movedFacets))||
           !await refuse(()=>owner.sync(builds,facets)))
          throw new Error('Sloped owner allowed implicit edit or failed to close');
        return {baseline:baseline.evidence,moved:movedSlice,restored:restoredSlice,
          previewLayers:baseline.preview.layers.length};
      }finally{await owner.close();}
    }finally{history.replaceState(null,'',saved);}
  },{raw:Array.from(await readFile(slopedPath)),facets:slopedSource.facets});
  for(const [key,reference] of [['baseline','baseline'],['moved','edited'],['restored','restored']]){
    assert.deepEqual(slopedOwnerReport[key].deposition,slopedDeposition[reference].deposition);
    assert.equal(slopedOwnerReport[key].printApproved,false);
    assert.equal(slopedOwnerReport[key].nativeDesktopGcodeParity,false);
    assert.equal('gcode' in slopedOwnerReport[key],false);
  }
  assert.ok(slopedOwnerReport.previewLayers>40);
  console.log('PASS: isolated sloped session owner canonical source, baseline/XY/restore deposition, local preview, default/conflicting gate refusal and stale-session closure');
  // Three-source diagnostic only: do not change the existing Prepare owner.
  const triplePath='parity-output/private-three-prism-core.3mf';
  const tripleFacetsPath='parity-output/private-three-prism-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--three-builds','--output',triplePath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',triplePath,'--output',tripleFacetsPath],{stdio:'inherit'});
  const tripleSource=JSON.parse(await readFile(tripleFacetsPath,'utf8'));
  assert.equal(tripleSource.builds,3);
  assert.equal(tripleSource.comparedTriangles,36);
  const tripleReport=await page.evaluate(async ({raw,facets})=>{
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const {createBoundedDirectPrismPoseWitness}=await import('/scripts/synthetic-3mf-pose.mjs');
    const bytes=new Uint8Array(raw),options={allowThreeBuilds:true};
    async function rejected(operation){
      try{await operation();}catch{return true;}
      return false;
    }
    if(!await rejected(()=>canonicalVerifiedDirectCorePrismZip(bytes,facets)))
      throw new Error('Default source gate accepted three builds');
    const canonical=await canonicalVerifiedDirectCorePrismZip(bytes,facets,options);
    const bad=structuredClone(facets);bad.at(-1)[0][0]+=0.25;
    if(!await rejected(()=>canonicalVerifiedDirectCorePrismZip(bytes,bad,options)))
      throw new Error('Three-source gate accepted mismatched facets');
    const groups=[facets.slice(0,8),facets.slice(8,20),facets.slice(20)];
    const builds=[[150,90],[90,90],[175,165]].map(([x,y],i)=>({
      key:i+1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1]
    }));
    const regions=createBoundedDirectPrismPoseWitness(groups,builds,options)(builds,false);
    const stl=await globalThis.__layerDiagnosticEngine.engine.threeMfToStl(canonical);
    return {world:auditNative3mfWorldFacets(stl,facets),partition:auditNative3mfWorldFacetGroups(stl,groups),third:regions[2].x};
  },{raw:Array.from(await readFile(triplePath)),facets:tripleSource.facets});
  assert.equal(tripleReport.world.facets,'consistent');
  assert.equal(tripleReport.world.comparedTriangles,36);
  assert.equal(tripleReport.partition.partition,'separable');
  assert.equal(tripleReport.partition.comparedBuilds,3);
  assert.deepEqual(tripleReport.third,[176,190]);
  console.log('PASS: explicit three-build canonical source, independent ordered facets and real WASM read-only geometry; existing Prepare admission unchanged');
  // Four distinct direct meshes: read-only multi-build source and real WASM witness.
  const fourPath='parity-output/private-four-prism-core.3mf';
  const fourFacetsPath='parity-output/private-four-prism-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--four-builds','--output',fourPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',fourPath,'--output',fourFacetsPath],{stdio:'inherit'});
  const fourSource=JSON.parse(await readFile(fourFacetsPath,'utf8'));
  assert.equal(fourSource.builds,4);
  assert.equal(fourSource.comparedTriangles,44);
  const fourReport=await page.evaluate(async ({raw,facets})=>{
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const {createBoundedDirectPrismPoseWitness}=await import('/scripts/synthetic-3mf-pose.mjs');
    const bytes=new Uint8Array(raw),options={allowMultiBuilds:true};
    async function rejected(operation){try{await operation();}catch{return true;}return false;}
    for(const old of [{},{allowThreeBuilds:true},{allowMultiBuilds:1}])
      if(!await rejected(()=>canonicalVerifiedDirectCorePrismZip(bytes,facets,old)))
        throw new Error('Existing source gate accepted four builds');
    const canonical=await canonicalVerifiedDirectCorePrismZip(bytes,facets,options);
    const bad=structuredClone(facets);bad.at(-1)[0][0]+=0.25;
    if(!await rejected(()=>canonicalVerifiedDirectCorePrismZip(bytes,bad,options)))
      throw new Error('Multi-source gate accepted mismatched facets');
    const groups=[facets.slice(0,8),facets.slice(8,20),facets.slice(20,36),facets.slice(36)];
    const builds=[[150,90],[90,90],[175,165],[55,175]].map(([x,y],i)=>({
      key:i+1,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1]
    }));
    const regions=createBoundedDirectPrismPoseWitness(groups,builds,options)(builds,false);
    const stl=await globalThis.__layerDiagnosticEngine.engine.threeMfToStl(canonical);
    return {world:auditNative3mfWorldFacets(stl,facets),partition:auditNative3mfWorldFacetGroups(stl,groups),fourth:regions[3].x};
  },{raw:Array.from(await readFile(fourPath)),facets:fourSource.facets});
  assert.equal(fourReport.world.facets,'consistent');
  assert.equal(fourReport.world.comparedTriangles,44);
  assert.equal(fourReport.partition.partition,'separable');
  assert.equal(fourReport.partition.comparedBuilds,4);
  assert.deepEqual(fourReport.fourth,[53,63]);
  console.log('PASS: explicit multi-build canonical source, four independent direct meshes and real WASM read-only geometry; existing Prepare admission unchanged');
  // Shared bounded same-session slice/edit/restore witness, still test-only.
  const eightPath='parity-output/private-eight-prism-core.3mf';
  const eightFacetsPath='parity-output/private-eight-prism-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--eight-builds','--output',eightPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',eightPath,'--output',eightFacetsPath],{stdio:'inherit'});
  const eightSource=JSON.parse(await readFile(eightFacetsPath,'utf8'));
  assert.equal(eightSource.builds,8);
  assert.equal(eightSource.comparedTriangles,76);
  const runMultiPrismSlice=(raw,facets,multi=false,eight=false)=>page.evaluate(async ({raw,facets,multi,eight})=>{
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated three-build slice test');
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {auditNative3mfWorldFacets,auditNative3mfWorldFacetGroups}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const {deriveSourcePrism,createBoundedDirectPrismPoseWitness}=await import('/scripts/synthetic-3mf-pose.mjs');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode,inspectPrismInteriorDeposition}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const options=multi?{allowMultiBuilds:true,allowSecondAffine:true}:{allowThreeBuilds:true,allowSecondAffine:true};
    const verified=await canonicalVerifiedDirectCorePrismZip(new Uint8Array(raw),facets,options);
    const counts=[8,12,16,...(multi?[8]:[]),...(eight?[8,8,8,8]:[])];
    let offset=0;
    const groups=counts.map(n=>{const group=facets.slice(offset,offset+n);offset+=n;return group;});
    if(offset!==facets.length)throw new Error('Unexpected independent fixture facet count');
    const anchors=[[150,90,0],[90,90,0],[175,165,0],...(multi?[[55,175,0]]:[]),
      ...(eight?[[40,40,0],[110,35,0],[190,35,0],[115,175,0]]:[])];
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const builds=groups.map((group,i)=>{
      const {polygon,zRange}=deriveSourcePrism(group,anchors[i]);
      return {key:i+1,matrix:matrix(...anchors[i]),bounds:{
        min:[Math.min(...polygon.map(p=>p[0])),Math.min(...polygon.map(p=>p[1])),zRange[0]],
        max:[Math.max(...polygon.map(p=>p[0])),Math.max(...polygon.map(p=>p[1])),zRange[1]]}};
    });
    const gate=createBoundedDirectPrismPoseWitness(groups,builds,options);
    const target=builds.length-1;
    const [mx,my]=eight?[125.5,205.25]:multi?[65.5,205.25]:[210.5,205.25];
    const [ox,oy]=anchors[target];
    const moved=[...builds.slice(0,target),{...builds[target],matrix:matrix(mx,my)}];
    const movedGroups=[...groups.slice(0,target),groups[target].map(f=>f.map(([x,y,z])=>[x+mx-ox,y+my-oy,z]))];
    const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
    const affine=[...builds.slice(0,2),{...builds[2],matrix:[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,0.8,0,210.5-128,205.25-128,0,1]}];
    // Independent projection of the original source triangles, not the pose oracle.
    const affineGroups=[...groups.slice(0,2),groups[2].map(f=>f.map(([x,y,z])=>{
      const u=(x-175)*0.75,v=(y-165)*1.25;
      return [210.5+Math.sqrt(3)*u/2-v/2,205.25+u/2+Math.sqrt(3)*v/2,z*0.8];
    }))];
    for(const [x,y] of [[150,90],[90,90],[240,205]]){
      let refused=false;
      try{gate([...builds.slice(0,target),{...builds[target],matrix:matrix(x,y)}],true);}catch{refused=true;}
      if(!refused)throw new Error('Unsafe third-build pose accepted');
    }
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',verified);
      await applySynthetic3mfTestProfile(session);
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Third-build allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Third-build private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expectedGroups,stale=null)=>{
        const regions=gate(next,stale!==null);
        for(const [i,faces] of expectedGroups.entries()){
          for(const [axis,range] of [regions[i].x,regions[i].y,regions[i].z].entries()){
            const values=faces.flat().map(p=>p[axis]);
            if(Math.abs(Math.min(...values)-range[0])>1e-6||
               Math.abs(Math.max(...values)-range[1])>1e-6)
              throw new Error('Third-build independent region mismatch');
          }
        }
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        if(auditNative3mfWorldFacets(stl,expectedGroups.flat()).facets!=='consistent'||
           auditNative3mfWorldFacetGroups(stl,expectedGroups).partition!=='separable')
          throw new Error('Three-build same-session facet mismatch');
        if(stale&&auditNative3mfWorldFacets(stl,stale.groups.flat()).facets!=='mismatch')
          throw new Error('Stale third-build facets did not reject');
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=inspectPrismInteriorDeposition(gcode,regions,options);
        if(stale){
          const old=gate(stale.builds,true);
          let refused=false;
          try{inspectPrismInteriorDeposition(gcode,old,options);}catch{refused=true;}
          if(!refused)throw new Error('Stale third-build deposition accepted');
        }
        return {changed:state.changed,gcodeBytes,deposition,printApproved:false};
      };
      const baseline=await witness(builds,groups);
      const edited=await witness(moved,movedGroups,{builds,groups});
      if(multi){
        const restored=await witness(builds,groups,{builds:moved,groups:movedGroups});
        return {baseline,edited,restored};
      }
      const transformed=await witness(affine,affineGroups,{builds:moved,groups:movedGroups});
      const affineRestored=await witness(moved,movedGroups,{builds:affine,groups:affineGroups});
      const restored=await witness(builds,groups,{builds:moved,groups:movedGroups});
      return {baseline,edited,transformed,affineRestored,restored};
    }finally{await session.dispose();}
  },{raw:Array.from(raw),facets,multi,eight});
  const tripleSlice=await runMultiPrismSlice(await readFile(triplePath),tripleSource.facets);
  assert.equal(tripleSlice.baseline.changed,false);
  assert.equal(tripleSlice.edited.changed,true);
  assert.equal(tripleSlice.restored.changed,true);
  assert.equal(tripleSlice.transformed.changed,true);
  assert.equal(tripleSlice.affineRestored.changed,true);
  assert.equal(tripleSlice.baseline.deposition.length,3);
  assert.deepEqual(tripleSlice.transformed.deposition.slice(0,2),tripleSlice.baseline.deposition.slice(0,2));
  assert.ok(tripleSlice.transformed.deposition[2].layers<tripleSlice.baseline.deposition[2].layers);
  assert.ok(tripleSlice.transformed.deposition[2].zBoundsMm[1]<=9.85);
  assert.deepEqual(tripleSlice.affineRestored.deposition,tripleSlice.edited.deposition);
  assert.deepEqual(tripleSlice.edited.deposition,tripleSlice.baseline.deposition);
  assert.deepEqual(tripleSlice.restored.deposition,tripleSlice.baseline.deposition);
  assert.ok(Object.values(tripleSlice).every(s=>s.printApproved===false));
  await writeFile('parity-output/private-three-prism-reslice.json',JSON.stringify(tripleSlice,null,2)+'\n');
  console.log('PASS: three-build same-session baseline, third-build fractional XY translation, nonuniform scale, oblique rotation and restore; all independent world facets and interior deposition; no download');
  const fourSlice=await runMultiPrismSlice(await readFile(fourPath),fourSource.facets,true);
  assert.equal(fourSlice.baseline.changed,false);
  assert.equal(fourSlice.edited.changed,true);
  assert.equal(fourSlice.restored.changed,true);
  assert.equal(fourSlice.baseline.deposition.length,4);
  assert.deepEqual(fourSlice.edited.deposition,fourSlice.baseline.deposition);
  assert.deepEqual(fourSlice.restored.deposition,fourSlice.baseline.deposition);
  assert.ok(Object.values(fourSlice).every(s=>s.printApproved===false));
  await writeFile('parity-output/private-four-prism-reslice.json',JSON.stringify(fourSlice,null,2)+'\n');
  console.log('PASS: four-build same-session slice, fourth fractional XY edit and restore; all independent facets and deposition; no download');
  const eightSlice=await runMultiPrismSlice(await readFile(eightPath),eightSource.facets,true,true);
  assert.equal(eightSlice.baseline.changed,false);
  assert.equal(eightSlice.edited.changed,true);
  assert.equal(eightSlice.restored.changed,true);
  assert.equal(eightSlice.baseline.deposition.length,8);
  assert.deepEqual(eightSlice.edited.deposition,eightSlice.baseline.deposition);
  assert.deepEqual(eightSlice.restored.deposition,eightSlice.baseline.deposition);
  assert.ok(Object.values(eightSlice).every(s=>s.printApproved===false));
  await writeFile('parity-output/private-eight-prism-reslice.json',JSON.stringify(eightSlice,null,2)+'\n');
  console.log('PASS: eight-build same-session slice, eighth fractional XY edit and restore; all independent facets and deposition; no download');
  // Independent non-cube same-session deposition witness. Test runner only:
  // do not broaden the existing exact-cube owner/UI reslice authorization.
  const runPrismSliceWitness=async (archive,facets,prismFaceCount,anchors=[[150,90,0],[90,90,0]])=>page.evaluate(async ({archive,facets,prismFaceCount,anchors})=>{
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {auditNative3mfWorldFacets}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const {applySynthetic3mfTestProfile,sliceBoundedSyntheticGcode,inspectPrismInteriorDeposition}=await import('/scripts/diagnose-in-session-3mf-reslice.mjs');
    const {projectUprightPrism,deriveSourcePrism,createBoundedDirectPrismPoseWitness}=await import('/scripts/synthetic-3mf-pose.mjs');
    if(!crossOriginIsolated||!['localhost','127.0.0.1','[::1]'].includes(location.hostname)||
       new URLSearchParams(location.search).get('private3mfSlice')!=='1')
      throw new Error('Expected isolated test-only prism slice');
    const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
    const groups=[facets.slice(0,prismFaceCount),facets.slice(prismFaceCount)];
    const sourceRegions=groups.map((group,i)=>deriveSourcePrism(group,anchors[i]));
    const builds=sourceRegions.map(({polygon,zRange},i)=>({
      key:i+1,matrix:matrix(...anchors[i]),
      bounds:{min:[Math.min(...polygon.map(p=>p[0])),Math.min(...polygon.map(p=>p[1])),zRange[0]],
        max:[Math.max(...polygon.map(p=>p[0])),Math.max(...polygon.map(p=>p[1])),zRange[1]]}
    }));
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    const verifiedArchive=await canonicalVerifiedDirectCorePrismZip(new Uint8Array(archive),facets);
    const boundedPose=createBoundedDirectPrismPoseWitness(groups,builds,{allowSecondAffine:true});
    // These controls must reject before any native session or relay allocation.
    for(const bad of [
      [{...builds[0],matrix:matrix(90,90)},builds[1]],
      [{...builds[0],matrix:matrix(240,90)},builds[1]],
      [builds[0],{...builds[1],matrix:matrix(150,90)}]
    ]){
      let refused=false;
      try{boundedPose(bad,true);}catch{refused=true;}
      if(!refused)throw new Error('Unsafe source-derived prism pose accepted');
    }
    const moved=[{...builds[0],matrix:matrix(175,105)},builds[1]];
    const movedFacets=facets.map((face,i)=>face.map(p=>i<prismFaceCount?[p[0]+(175-anchors[0][0]),p[1]+(105-anchors[0][1]),p[2]]:p));
    // Oblique Rz * S around the authored nonzero local mesh origin, not
    // the native centered mesh. Move to a disjoint region so stale paths
    // from either previous pose cannot satisfy the deposition witness.
    const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
    const affine=[{...builds[0],matrix:[1.5*c,1.5*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,0.8,0,195-128,130-128,0,1]},builds[1]];
    // Independent source facets in world coordinates: subtract the authored
    // Core translation, apply local scales then +30 degrees, add new anchor.
    // Do not derive this witness from the native readback or oracle matrix.
    const affineFacets=facets.map((face,i)=>face.map(([x,y,z])=>{
      if(i>=prismFaceCount)return [x,y,z];
      const u=(x-anchors[0][0])*1.5,v=(y-anchors[0][1])*1.25;
      return [195+Math.sqrt(3)*u/2-v/2,130+u/2+Math.sqrt(3)*v/2,z*0.8];
    }));
    const session=await engine.createSession();
    try{
      await session.initProfile('project.3mf',verifiedArchive);
      await applySynthetic3mfTestProfile(session);
      const mod=session.binding.module,handle=session.live();
      const relay=await createPrivateViewerEditRelay({session,builds,frameOffset:[128,128,0],
        writeTransform:async(instanceId,m)=>{
          const req=new TextEncoder().encode(JSON.stringify({instanceId,matrix:m}));
          const ptr=mod._malloc(req.length);
          if(!ptr)throw new Error('Prism edit allocation failed');
          try{
            mod.HEAPU8.set(req,ptr);
            if(mod._orcawasm_project_edit_instance_transform(handle,ptr,req.length)!==0)
              throw new Error('Prism private edit rejected');
          }finally{mod._free(ptr);}
        }});
      const witness=async(next,expected,staleExpected=null)=>{
        const bounded=boundedPose(next,staleExpected!==null);
        const state=await relay.sync(next);
        const exported=await session.export('project.3mf',{schemaVersion:'0.7.0',
          includeSliceArtifacts:false,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(exported.asset.id));
        if(auditNative3mfWorldFacets(stl,expected).facets!=='consistent')
          throw new Error('Prism same-session source facet mismatch');
        if(staleExpected&&auditNative3mfWorldFacets(stl,staleExpected).facets!=='mismatch')
          throw new Error('Stale prism facet negative control did not reject');
        const regions=sourceRegions.map(({polygon,zRange},i)=>
          projectUprightPrism(polygon,zRange,next[i].matrix,[128,128,0]));
        if(JSON.stringify(bounded)!==JSON.stringify(regions))
          throw new Error('Bounded source-derived pose projection disagrees');
        // Cross-check the independent facet witness against the oracle's
        // expected bounds for each prism/cube, including nonzero local origin.
        for(const [i,faces] of [expected.slice(0,prismFaceCount),expected.slice(prismFaceCount)].entries()){
          const points=faces.flat();
          for(const [axis,range] of [regions[i].x,regions[i].y,regions[i].z].entries()){
            const values=points.map(p=>p[axis]);
            if(Math.abs(Math.min(...values)-range[0])>1e-6||
               Math.abs(Math.max(...values)-range[1])>1e-6)
              throw new Error('Prism/cube independent facet/oracle bounds mismatch');
          }
        }
        const {gcode,gcodeBytes}=await sliceBoundedSyntheticGcode(session);
        const deposition=inspectPrismInteriorDeposition(gcode,regions);
        return {changed:state.changed,gcodeBytes,deposition,printApproved:false};
      };
      const baseline=await witness(builds,facets);
      const edited=await witness(moved,movedFacets,facets);
      const transformed=await witness(affine,affineFacets,movedFacets);
      // Extra non-grid yaw only for the hexagonal source; retain all prior
      // 30-degree witnesses and compare independent half-angle geometry.
      let continuousYaw=null,fractionalXY=null,previous=affineFacets;
      if(prismFaceCount===20){
        const c15=Math.cos(Math.PI/12),s15=Math.sin(Math.PI/12);
        const rotated=[{...builds[0],matrix:[1.5*c15,1.5*s15,0,0,-1.25*s15,1.25*c15,0,0,
          0,0,0.8,0,195-128,130-128,0,1]},builds[1]];
        const C=Math.sqrt(2+Math.sqrt(3))/2,S=Math.sqrt(2-Math.sqrt(3))/2;
        const rotatedFacets=facets.map((face,i)=>face.map(([x,y,z])=>{
          if(i>=prismFaceCount)return [x,y,z];
          const u=(x-anchors[0][0])*1.5,v=(y-anchors[0][1])*1.25;
          return [195+C*u-S*v,130+S*u+C*v,z*0.8];
        }));
        continuousYaw=await witness(rotated,rotatedFacets,affineFacets);
        const fractionalMatrix=rotated[0].matrix.slice();
        fractionalMatrix[12]+=0.5;
        fractionalMatrix[13]+=0.25;
        const fractional=[{...rotated[0],matrix:fractionalMatrix},rotated[1]];
        const fractionalFacets=rotatedFacets.map((face,i)=>face.map(([x,y,z])=>
          i<prismFaceCount?[x+0.5,y+0.25,z]:[x,y,z]));
        fractionalXY=await witness(fractional,fractionalFacets,rotatedFacets);
        previous=fractionalFacets;
      }
      const restored=await witness(builds,facets,previous);
      let secondMoved=null,secondAffine=null,secondAffineRestored=null,secondRestored=null;
      if(anchors[1][0]!==90){
        const second=[builds[0],{...builds[1],matrix:matrix(55,anchors[1][1])}];
        const secondFacets=facets.map((f,i)=>f.map(([x,y,z])=>
          i<prismFaceCount?[x,y,z]:[x+(55-anchors[1][0]),y,z]));
        secondMoved=await witness(second,secondFacets,facets);
        const a=[builds[0],{...builds[1],matrix:[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
          0,0,0.8,0,55-128,anchors[1][1]-128,0,1]}];
        const expected=facets.map((face,i)=>face.map(([x,y,z])=>{
          if(i<prismFaceCount)return [x,y,z];
          const u=(x-anchors[1][0])*0.75,v=(y-anchors[1][1])*1.25;
          return [55+Math.sqrt(3)*u/2-v/2,anchors[1][1]+u/2+Math.sqrt(3)*v/2,z*0.8];
        }));
        secondAffine=await witness(a,expected,secondFacets);
        secondAffineRestored=await witness(second,secondFacets,expected);
        secondRestored=await witness(builds,facets,secondFacets);
      }
      return {baseline,edited,transformed,restored,...(continuousYaw?{continuousYaw,fractionalXY}:{}),
        ...(secondMoved?{secondMoved,secondAffine,secondAffineRestored,secondRestored}:{})};
    }finally{await session.dispose();}
  },{archive,facets,prismFaceCount,anchors});
  const prismSliceWitness=await runPrismSliceWitness(Array.from(await readFile(prismPath)),prismSource.facets,8);

  assert.equal(prismSliceWitness.baseline.changed,false);
  assert.equal(prismSliceWitness.edited.changed,true);
  assert.equal(prismSliceWitness.transformed.changed,true);
  assert.equal(prismSliceWitness.restored.changed,true);
  assert.ok(prismSliceWitness.transformed.deposition[0].zBoundsMm[1]<=8.25);
  assert.ok(prismSliceWitness.transformed.deposition[0].layers<prismSliceWitness.baseline.deposition[0].layers);
  assert.deepEqual(prismSliceWitness.transformed.deposition[1],prismSliceWitness.baseline.deposition[1]);
  assert.equal(prismSliceWitness.transformed.printApproved,false);
  assert.deepEqual(prismSliceWitness.baseline.deposition,prismSliceWitness.restored.deposition);
  await writeFile('parity-output/private-prism-core-reslice.json',JSON.stringify(prismSliceWitness,null,2)+'\n');
  console.log('PASS: independent prism/cube source facets and interior deposition before same-session translation, after nonuniform XYZ scale and oblique Z rotation, and after restore; no G-code export');
  console.log('PRIVATE_PRISM_AFFINE_LAYER_WITNESS '+JSON.stringify({
    baseline:prismSliceWitness.baseline.deposition,
    transformed:prismSliceWitness.transformed.deposition,
    restored:prismSliceWitness.restored.deposition,printApproved:false
  }));
  // A second independently authored convex prism, different topology and
  // dimensions. Same private relay and oracle; no archive admission changes.
  const pentagonPath='parity-output/private-pentagon-core.3mf';
  const pentagonFacetsPath='parity-output/private-pentagon-source-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--pentagon','--output',pentagonPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',pentagonPath,
    '--output',pentagonFacetsPath],{stdio:'inherit'});
  const pentagonSource=JSON.parse(await readFile(pentagonFacetsPath,'utf8'));
  assert.equal(pentagonSource.builds,2);
  assert.equal(pentagonSource.comparedTriangles,28);
  const pentagonWitness=await runPrismSliceWitness(
    Array.from(await readFile(pentagonPath)),pentagonSource.facets,16);
  assert.equal(pentagonWitness.baseline.changed,false);
  for(const key of ['edited','transformed','restored']){
    assert.equal(pentagonWitness[key].changed,true);
    assert.equal(pentagonWitness[key].printApproved,false);
  }
  assert.ok(pentagonWitness.transformed.deposition[0].zBoundsMm[1]<=9.85);
  assert.ok(pentagonWitness.transformed.deposition[0].layers<pentagonWitness.baseline.deposition[0].layers);
  assert.deepEqual(pentagonWitness.transformed.deposition[1],pentagonWitness.baseline.deposition[1]);
  assert.deepEqual(pentagonWitness.restored.deposition,pentagonWitness.baseline.deposition);
  await writeFile('parity-output/private-pentagon-core-reslice.json',JSON.stringify(pentagonWitness,null,2)+'\n');
  console.log('PASS: alternate pentagonal prism/cube source facets and same-session deposition, translation, oblique affine and restoration; no G-code export');
  // A third shape is deliberately outside the pinned owner admission list.
  // Cross-check original XML topology against independent Python world facets
  // before the private test-only four-state WASM witness.
  const hexPath='parity-output/private-hexagon-core.3mf';
  const hexFacetsPath='parity-output/private-hexagon-source-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--hexagon','--output',hexPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',hexPath,
    '--output',hexFacetsPath],{stdio:'inherit'});
  const hexSource=JSON.parse(await readFile(hexFacetsPath,'utf8'));
  assert.equal(hexSource.comparedTriangles,32);
  const reference=await readFile(prismPath),hexBytes=await readFile(hexPath);
  const auditSource=(raw,expected)=>page.evaluate(async({raw,reference,expected})=>{
    const {auditDirectCorePrismSource}=await import('/scripts/preflight-3mf-zip.mjs');
    return auditDirectCorePrismSource(new Uint8Array(raw),new Uint8Array(reference),expected);
  },{raw:Array.from(raw),reference:Array.from(reference),expected});
  for(const [raw,source,count] of [
    [reference,prismSource,8],[await readFile(pentagonPath),pentagonSource,16],
    [hexBytes,hexSource,20]
  ]){
    assert.deepEqual(await auditSource(raw,source.facets),{
      builds:2,comparedTriangles:count+12,facetCounts:[count,12],admission:false
    });
  }
  const hexLayout=hexPath.replace(/\.3mf$/,'-layout.3mf');
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',hexPath,
    '--deflate','--xml-layout','--output',hexLayout],{stdio:'inherit'});
  assert.deepEqual(await auditSource(await readFile(hexLayout),hexSource.facets),{
    builds:2,comparedTriangles:32,facetCounts:[20,12],admission:false
  });
  const rewriteHex=async(suffix,part,oldText,newText)=>{
    const target=hexPath.replace(/\.3mf$/,suffix+'.3mf');
    execFileSync('python3',['-c',
      'import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1]) as src, zipfile.ZipFile(sys.argv[2], "w") as dst:\n for item in src.infolist():\n  data=src.read(item.filename)\n  if item.filename==sys.argv[3]:\n   old,new=sys.argv[4].encode(),sys.argv[5].encode()\n   assert old in data\n   data=data.replace(old,new,1)\n  dst.writestr(item,data)',
      hexPath,target,part,oldText,newText],{stdio:'inherit'});
    return readFile(target);
  };
  for(const [suffix,part,oldText,newText] of [
    ['-index','3D/3dmodel.model','v1="0"','v1="99"'],
    ['-duplicate-id','3D/3dmodel.model','id="2" type','id="1" type'],
    ['-overlap','3D/3dmodel.model','150 90 0','90 90 0'],
    ['-route','_rels/.rels','Id="rel0"','Id="other"']
  ]){
    const bad=await rewriteHex(suffix,part,oldText,newText);
    await assert.rejects(()=>auditSource(bad,hexSource.facets),/Unsupported or unsafe 3MF ZIP envelope/);
  }
  await assert.rejects(()=>auditSource(hexBytes,hexSource.facets.slice().reverse()),
    /Unsupported or unsafe 3MF ZIP envelope/);
  const verifyCanonical=(raw,expected)=>page.evaluate(async({raw,expected})=>{
    const {canonicalVerifiedDirectCorePrismZip}=await import('/scripts/preflight-3mf-zip.mjs');
    return Array.from(await canonicalVerifiedDirectCorePrismZip(new Uint8Array(raw),expected));
  },{raw:Array.from(raw),expected});
  const hexLayoutBytes=await readFile(hexLayout);
  assert.deepEqual(Buffer.from(await verifyCanonical(hexLayoutBytes,hexSource.facets)),hexBytes,
    'Independently reserialized compressed hexagon must reconstruct the audited stored bytes');
  assert.deepEqual(Buffer.from(await verifyCanonical(hexBytes,hexSource.facets)),hexBytes);
  await assert.rejects(()=>verifyCanonical(hexBytes,hexSource.facets.slice().reverse()),
    /Unsupported or unsafe 3MF ZIP envelope/);
  const badRoute=await rewriteHex('-route-fixed','_rels/.rels','Id="rel0"','Id="other"');
  await assert.rejects(()=>verifyCanonical(badRoute,hexSource.facets),
    /Unsupported or unsafe 3MF ZIP envelope/);
  // The reference-based witness alone would accept two identically changed
  // routing parts. The new handoff must not trust such a reference.
  const matchedBad=await page.evaluate(async({raw,expected})=>{
    const {auditDirectCorePrismSource}=await import('/scripts/preflight-3mf-zip.mjs');
    return auditDirectCorePrismSource(new Uint8Array(raw),new Uint8Array(raw),expected);
  },{raw:Array.from(badRoute),expected:hexSource.facets});
  assert.equal(matchedBad.admission,false);
  assert.equal(matchedBad.comparedTriangles,32);
  const quarterPath='parity-output/private-quarter-grid-core.3mf';
  const quarterFacetsPath='parity-output/private-quarter-grid-source-facets.json';
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--quarter-grid','--output',quarterPath],{stdio:'inherit'});
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',quarterPath,'--output',quarterFacetsPath],{stdio:'inherit'});
  const quarterSource=JSON.parse(await readFile(quarterFacetsPath,'utf8'));
  assert.equal(quarterSource.comparedTriangles,32);
  const quarterBytes=await readFile(quarterPath);
  const quarterLayout=quarterPath.replace(/\.3mf$/,'-layout.3mf');
  execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',quarterPath,'--deflate','--xml-layout','--output',quarterLayout],{stdio:'inherit'});
  const quarterLayoutBytes=await readFile(quarterLayout);
  assert.deepEqual(await auditSource(quarterLayoutBytes,quarterSource.facets),{builds:2,comparedTriangles:32,facetCounts:[20,12],admission:false});
  assert.deepEqual(Buffer.from(await verifyCanonical(quarterLayoutBytes,quarterSource.facets)),quarterBytes);
  const offGrid=await rewriteHex('-off-grid','3D/3dmodel.model','x="-3"','x="-3.125"');
  await assert.rejects(()=>auditSource(offGrid,hexSource.facets),/Unsupported or unsafe 3MF ZIP envelope/);
  await assert.rejects(()=>verifyCanonical(quarterBytes,hexSource.facets),/Unsupported or unsafe 3MF ZIP envelope/);
  const offGridAnchor=await rewriteHex('-off-grid-anchor','3D/3dmodel.model','150 90 0','150.125 90 0');
  const offGridAnchorFacets=hexSource.facets.map((f,i)=>f.map(([x,y,z])=>[x+(i<20?0.125:0),y,z]));
  await assert.rejects(()=>auditSource(offGridAnchor,offGridAnchorFacets),/Unsupported or unsafe 3MF ZIP envelope/);
  const quarterWitness=await runPrismSliceWitness(Array.from(quarterLayoutBytes),quarterSource.facets,20,[[150.5,90.25,0],[90.25,89.5,0]]);
  for(const key of ['edited','transformed','continuousYaw','fractionalXY','restored']){
    assert.equal(quarterWitness[key].changed,true);
    assert.equal(quarterWitness[key].printApproved,false);
    assert.deepEqual(quarterWitness[key].deposition[1],quarterWitness.baseline.deposition[1]);
  }
  assert.deepEqual(quarterWitness.restored.deposition,quarterWitness.baseline.deposition);
  for(const key of ['secondMoved','secondAffine','secondAffineRestored','secondRestored']){
    assert.equal(quarterWitness[key].changed,true);
    assert.equal(quarterWitness[key].printApproved,false);
    assert.deepEqual(quarterWitness[key].deposition[0],quarterWitness.baseline.deposition[0]);
  }
  assert.ok(quarterWitness.secondAffine.deposition[1].layers<quarterWitness.secondMoved.deposition[1].layers);
  assert.deepEqual(quarterWitness.secondAffineRestored.deposition,quarterWitness.secondMoved.deposition);
  assert.deepEqual(quarterWitness.secondRestored.deposition,quarterWitness.baseline.deposition);
  await writeFile('parity-output/private-quarter-grid-core-reslice.json',JSON.stringify(quarterWitness,null,2)+'\n');
  const hexWitness=await runPrismSliceWitness(Array.from(hexLayoutBytes),hexSource.facets,20);
  console.log('PASS: fixed OPC route and exact source topology verified on canonical bytes before private WASM session; compressed hexagon input normalized, changed routing and reordered facets rejected');
  assert.equal(hexWitness.baseline.changed,false);
  for(const key of ['edited','transformed','restored']){
    assert.equal(hexWitness[key].changed,true);
    assert.equal(hexWitness[key].printApproved,false);
  }
  assert.ok(hexWitness.transformed.deposition[0].zBoundsMm[1]<=12.25);
  assert.ok(hexWitness.transformed.deposition[0].layers<hexWitness.baseline.deposition[0].layers);
  assert.deepEqual(hexWitness.transformed.deposition[1],hexWitness.baseline.deposition[1]);
  assert.equal(hexWitness.continuousYaw.changed,true);
  assert.equal(hexWitness.continuousYaw.printApproved,false);
  assert.deepEqual(hexWitness.continuousYaw.deposition[1],hexWitness.baseline.deposition[1]);
  assert.equal(hexWitness.fractionalXY.changed,true);
  assert.equal(hexWitness.fractionalXY.printApproved,false);
  assert.deepEqual(hexWitness.fractionalXY.deposition[1],hexWitness.baseline.deposition[1]);
  assert.deepEqual(hexWitness.restored.deposition,hexWitness.baseline.deposition);
  await writeFile('parity-output/private-hexagon-core-reslice.json',JSON.stringify(hexWitness,null,2)+'\n');
  console.log('PASS: bounded direct Core XML topology and independent source facets for three prism shapes; hexagon private reslice only, no admission or G-code export');
  // Repack actual generated Core packages with independent Python zipfile.
  // Check different raw SHA-256, identical literal members and source facets.
  // Both prisms exercise the complete private WASM witness and canonical bytes;
  // The separate Prepare acceptance below checks canonical admission.
  const repackedFixtures=[];
  for(const [originalPath,source,faceCount] of [
    [prismPath,prismSource,8],[pentagonPath,pentagonSource,16]
  ]){
    const repackedPath=originalPath.replace(/\.3mf$/,'-repacked.3mf');
    const repackedFacetsPath=repackedPath.replace(/\.3mf$/,'-facets.json');
    execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',originalPath,
      '--output',repackedPath],{stdio:'inherit'});
    const original=await readFile(originalPath), repacked=await readFile(repackedPath);
    const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
    assert.notEqual(hash(original),hash(repacked),'Container-only repack must differ by SHA-256');
    assert.equal(sameStoredCoreParts(original,repacked),true,'Stored Core payload bytes must match');
    const canonical=canonicalStoredCoreFixtureZip(repacked);
    assert.deepEqual(Buffer.from(canonical),original,'Reconstruction must reproduce independent Python archive exactly');
    const expectedHash=faceCount===8
      ?'1e329a2ad5393d56527f487a80e72ed0718ed5defbb62c3960632275f0d89981'
      :'e7ea138342bcf7a796630a256267b6619a7dfbfd7f71805204ff217a527e6ca5';
    assert.equal(hash(canonical),expectedHash,'Reconstruction must match existing exact admission hash');
    assert.deepEqual(canonicalStoredCoreFixtureZip(canonical),canonical);
    // Independently generated DEFLATE archives must reproduce the exact
    // pinned canonical bytes in both Node and the actual isolated Chrome.
    // Raw compressed input is never passed to the native engine.
    const compressedPath=originalPath.replace(/\.3mf$/,'-deflated.3mf');
    execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',originalPath,
      '--deflate','--output',compressedPath],{stdio:'inherit'});
    const compressed=await readFile(compressedPath);
    assert.notEqual(hash(compressed),expectedHash);
    assert.deepEqual(Buffer.from(await canonicalCompressedCoreFixtureZip(compressed)),original);
    const chromeCanonical=await page.evaluate(async raw=>{
      const {canonicalCompressedCoreFixtureZip}=await import('/scripts/preflight-3mf-zip.mjs');
      return Array.from(await canonicalCompressedCoreFixtureZip(new Uint8Array(raw)));
    },Array.from(compressed));
    assert.deepEqual(Buffer.from(chromeCanonical),original,'Chrome DEFLATE canonical bytes differ');
    console.log('PASS: Python DEFLATE repack reconstructs pinned STORED bytes in Node and isolated Chrome ('+faceCount+' prism facets)');
    execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',repackedPath,
      '--output',repackedFacetsPath],{stdio:'inherit'});
    // Independently reserialize Core XML. ZIP-only normalization differs,
    // but the isolated prism owner must reconstruct the original pinned digest.
    const layoutPath=originalPath.replace(/\.3mf$/,'-xml-layout.3mf');
    const layoutFacetsPath=layoutPath.replace(/\.3mf$/,'-facets.json');
    execFileSync('python3',['scripts/make_3mf_prism_fixture.py','--repack-source',originalPath,
      '--deflate','--xml-layout','--output',layoutPath],{stdio:'inherit'});
    const layout=await readFile(layoutPath);
    assert.notEqual(hash(await canonicalCompressedCoreFixtureZip(layout)),hash(original),
      'ZIP-only normalization must not reproduce the pinned archive digest');
    execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',layoutPath,
      '--output',layoutFacetsPath],{stdio:'inherit'});
    const layoutSource=JSON.parse(await readFile(layoutFacetsPath,'utf8'));
    assert.deepEqual(layoutSource.facets,source.facets,'Independent XML reserialization changed source facets');
    const xmlLayoutEqual=(a,b)=>page.evaluate(async({a,b})=>{
      const {sameCoreFixtureXmlLayout}=await import('/scripts/preflight-3mf-zip.mjs');
      return sameCoreFixtureXmlLayout(new Uint8Array(a),new Uint8Array(b));
    },{a:Array.from(a),b:Array.from(b)});
    assert.equal(await xmlLayoutEqual(original,layout),true);
    const xmlCanonical=raw=>page.evaluate(async bytes=>{
      const {canonicalCoreFixtureXmlZip}=await import('/scripts/preflight-3mf-zip.mjs');
      return Array.from(await canonicalCoreFixtureXmlZip(new Uint8Array(bytes)));
    },Array.from(raw));
    const restored=Buffer.from(await xmlCanonical(layout));
    assert.deepEqual(restored,original,'Independent XML layout must reconstruct exact pinned archive');
    assert.equal(hash(restored),expectedHash);
    assert.deepEqual(Buffer.from(await xmlCanonical(original)),original);
    assert.deepEqual(Buffer.from(await xmlCanonical(restored)),restored,'XML reconstruction must be idempotent');
    // Negative controls: alter only a build transform; introduce a DTD.
    const rewriteModel=(suffix,oldText,newText)=>{
      const target=layoutPath.replace(/\.3mf$/,suffix+'.3mf');
      execFileSync('python3',['-c',
        'import sys, zipfile\nwith zipfile.ZipFile(sys.argv[1]) as src, zipfile.ZipFile(sys.argv[2], "w") as dst:\n for item in src.infolist():\n  data=src.read(item.filename)\n  if item.filename=="3D/3dmodel.model":\n   old,new=sys.argv[3].encode(),sys.argv[4].encode()\n   assert old in data\n   data=data.replace(old,new,1)\n  dst.writestr(item,data)',
        layoutPath,target,oldText,newText],{stdio:'inherit'});
      return readFile(target);
    };
    const moved=await rewriteModel('-moved','150 90 0','151 90 0');
    assert.equal(await xmlLayoutEqual(original,moved),false,'Changed build transform must not compare equal');
    const dtd=await rewriteModel('-dtd','<model','<!DOCTYPE model><model');
    await assert.rejects(()=>xmlLayoutEqual(original,dtd),/Unsupported or unsafe 3MF ZIP envelope/);
    assert.notEqual(hash(Buffer.from(await xmlCanonical(moved))),expectedHash,
      'Reconstruction must not erase a changed transform');
    await assert.rejects(()=>xmlCanonical(dtd),/Unsupported or unsafe 3MF ZIP envelope/);
    const changedVertex=await rewriteModel('-vertex','x="0"','x="1"');
    assert.notEqual(hash(Buffer.from(await xmlCanonical(changedVertex))),expectedHash,
      'Reconstruction must not erase changed geometry');
    const unknown=await rewriteModel('-unknown','<vertex ','<vertex extra="1" ');
    await assert.rejects(()=>xmlCanonical(unknown),/Unsupported or unsafe 3MF ZIP envelope/);
    console.log('PASS: restricted Core XML reconstruction matches pinned archive and preserves changed pose/vertex distinctions');
    console.log('PASS: browser Core XML layout witness ignores indentation and attribute ordering, not placement or DTD');
    const repackedSource=JSON.parse(await readFile(repackedFacetsPath,'utf8'));
    assert.equal(repackedSource.builds,source.builds);
    assert.equal(repackedSource.comparedTriangles,source.comparedTriangles);
    assert.deepEqual(repackedSource.facets,source.facets,'Independent Core source facets differ after repack');
    repackedFixtures.push({bytes:repacked,compressed,layout,moved,changedVertex,dtd,unknown,source:repackedSource,faceCount});
  }
  assert.equal(sameStoredCoreParts(repackedFixtures[0].bytes,repackedFixtures[1].bytes),false,
    'Different source geometries must not compare equal');
  const triangleRepack=repackedFixtures[0];
  const triangleRepackWitness=await runPrismSliceWitness(
    Array.from(triangleRepack.bytes),triangleRepack.source.facets,triangleRepack.faceCount);
  for(const key of ['baseline','edited','transformed','restored']){
    assert.equal(triangleRepackWitness[key].changed,prismSliceWitness[key].changed);
    assert.deepEqual(triangleRepackWitness[key].deposition,prismSliceWitness[key].deposition,
      'Repacked triangular prism deposition differs at '+key);
    assert.equal(triangleRepackWitness[key].printApproved,false);
  }
  const alternateRepack=repackedFixtures[1];
  const repackWitness=await runPrismSliceWitness(
    Array.from(alternateRepack.bytes),alternateRepack.source.facets,alternateRepack.faceCount);
  for(const key of ['baseline','edited','transformed','restored']){
    assert.equal(repackWitness[key].changed,pentagonWitness[key].changed);
    assert.deepEqual(repackWitness[key].deposition,pentagonWitness[key].deposition,
      'Repacked pentagon deposition differs at '+key);
    assert.equal(repackWitness[key].printApproved,false);
  }
  await writeFile('parity-output/private-core-repack-witness.json',JSON.stringify({
    verifiedStoredCorePackages:2,distinctPayloadRejected:true,
    canonicalPinnedArchiveMatches:2,triangleSameSessionDeposition:triangleRepackWitness,
    pentagonSameSessionDeposition:repackWitness,printApproved:false
  },null,2)+'\n');
  console.log('PASS: actual triangle and pentagon Core ZIP repacks preserve member bytes and independent source facets; both repacks match pinned canonical archives and real WASM baseline, translation, affine and restore deposition; no admission or G-code export');
  // Use the exact rebuilt candidate from CI to invoke the private C ABI
  // inside real isolated Chrome, not only in Node's direct WASM harness.
  // The helper asserts atomic rejection, sibling identity and lossy-export guard.
  const privateResult=await checkBrowserPrivateImportedInstanceEdit(
    page,new Uint8Array(independent));
  assert.equal(privateResult.reimportObjects,2);
  const scaleWitness=privateResult.inSessionImported3mfToolpathDiagnostic;
  assert.equal(scaleWitness.centeredLocalXScaleReslicedInSameSession,true);
  assert.equal(scaleWitness.centeredScaledZRotationReslicedInSameSession,true);
  assert.equal(scaleWitness.printApproved,false);
  assert.deepEqual(scaleWitness.restored.widths,scaleWitness.before.widths);
  console.log('PRIVATE_3MF_SAME_SESSION_SCALE_WIDTH '+JSON.stringify({
    before:scaleWitness.before.widths,scaled:scaleWitness.scaled.widths,
    rotated:scaleWitness.rotated.widths,restored:scaleWitness.restored.widths,printApproved:false
  }));
  // The legacy general probe pins #43144590877, predating this private ABI.
  // Run this gate only here, with the rebuilt candidate already required by
  // checkBrowserPrivateImportedInstanceEdit; do not weaken or skip the gate.
  const distinctPath='parity-output/private-rotated-distinct.3mf';
  const distinctFacetsPath='parity-output/private-rotated-distinct-source-facets.json';
  execFileSync('python3',[
    'scripts/make_3mf_two_build_fixture.py','--output',distinctPath,
    '--rotated-scaled','--distinct-objects','--reverse-build-order'
  ],{stdio:'inherit'});
  execFileSync('python3',[
    'scripts/export_core_fixture_facets.py','--input',distinctPath,'--output',distinctFacetsPath
  ],{stdio:'inherit'});
  const distinctArchive=Array.from(await readFile(distinctPath));
  const distinctSource=JSON.parse(await readFile(distinctFacetsPath,'utf8'));
  assert.equal(distinctSource.builds,2);
  assert.equal(distinctSource.comparedTriangles,24);
  // Capture an actual numeric Prepare edit in a separate isolated page.
  // Only the test harness relays matrices to the private engine session;
  // the application still has no native editing or 3MF slicing route.
  const prepare=await browser.newPage({viewport:{width:1440,height:900}});
  let prepareBefore,prepareAfter,prepareRotated,prepareRestored,prepareScaled,prepareUndo,prepareRedo,prepareFinalUndo;
  try {
    const response=await prepare.goto(base+'?engineLab=1',{waitUntil:'domcontentloaded'});
    assert.equal(response?.status(),200);
    assert.equal(await prepare.evaluate(()=>globalThis.crossOriginIsolated),true);
    await prepare.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await prepare.locator('#model-file').setInputFiles({
      name:'private-rotated-distinct.3mf',mimeType:'model/3mf',
      buffer:Buffer.from(distinctArchive)
    });
    await prepare.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    prepareBefore=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(prepareBefore.map(item=>item.buildIndex),[1,2]);
    assert.ok(prepareBefore.every(item=>item.meshCount===1&&
      item.buildWorldMatrix?.length===16&&item.buildWorldMatrix.every(Number.isFinite)));
    await prepare.locator('#object-tree [data-object-id]').nth(1).click();
    assert.ok(Math.abs(Number(await prepare.locator('#transform-x').inputValue())-90)<0.01);
    await prepare.locator('#transform-x').fill('120');
    await prepare.locator('#transform-x').press('Tab');
    prepareAfter=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(prepareAfter[0],prepareBefore[0],'Prepare sibling must not move');
    assert.deepEqual(prepareAfter.map(item=>item.buildIndex),[1,2]);
    assert.ok(prepareAfter[1].buildWorldMatrix.every((v,i)=>
      Math.abs(v-prepareBefore[1].buildWorldMatrix[i]-(i===12?30:0))<1e-5),
      'Numeric Prepare edit must change only the target world X translation');
    // Restore translation, then rotate around the actual viewer build origin.
    await prepare.locator('#transform-x').fill('90');
    await prepare.locator('#transform-x').press('Tab');
    const back=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(back[0],prepareBefore[0],'Translation restore must preserve sibling');
    assert.deepEqual(back.map(item=>item.buildIndex),[1,2]);
    assert.ok(back[1].buildWorldMatrix.every((v,i)=>Math.abs(v-prepareBefore[1].buildWorldMatrix[i])<1e-5),
      'Translation restore must return original matrix');
    assert.ok(Math.abs(Number(await prepare.locator('#transform-rz').inputValue())-30)<0.01);
    await prepare.locator('#transform-rz').fill('120');
    await prepare.locator('#transform-rz').press('Tab');
    prepareRotated=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(prepareRotated[0],prepareBefore[0],'Prepare rotation must preserve sibling');
    assert.deepEqual(prepareRotated.map(item=>item.buildIndex),[1,2]);
    const expectedRotation=prepareBefore[1].buildWorldMatrix.slice();
    for(let col=0;col<3;col++){
      expectedRotation[4*col]=-prepareBefore[1].buildWorldMatrix[4*col+1];
      expectedRotation[4*col+1]=prepareBefore[1].buildWorldMatrix[4*col];
    }
    assert.ok(prepareRotated[1].buildWorldMatrix.every((v,i)=>Math.abs(v-expectedRotation[i])<1e-5),
      'Numeric Prepare rotation must be +90 degrees about the original build origin');
    await prepare.locator('#transform-rz').fill('30');
    await prepare.locator('#transform-rz').press('Tab');
    prepareRestored=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(prepareRestored[0],prepareBefore[0],'Prepare restore must preserve sibling');
    assert.deepEqual(prepareRestored.map(item=>item.buildIndex),[1,2]);
    assert.ok(prepareRestored[1].buildWorldMatrix.every((v,i)=>
      Math.abs(v-prepareBefore[1].buildWorldMatrix[i])<1e-5),'Prepare rotation restore must return original matrix');
    // Exercise the real history buttons after one local-axis scale change.
    assert.ok(Math.abs(Number(await prepare.locator('#transform-sx').inputValue())-1.5)<0.01);
    await prepare.locator('#transform-sx').fill('0.75');
    await prepare.locator('#transform-sx').press('Tab');
    prepareScaled=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const expectedScale=prepareBefore[1].buildWorldMatrix.map((v,i)=>i<3?v*0.5:v);
    const checkHistoryMatrix=(snapshot,expected,label)=>{
      assert.deepEqual(snapshot.map(item=>item.buildIndex),[1,2],label+' build order');
      assert.deepEqual(snapshot[0],prepareBefore[0],label+' sibling');
      assert.ok(snapshot[1].buildWorldMatrix.every((v,i)=>Math.abs(v-expected[i])<1e-5),
        label+' target world matrix');
    };
    checkHistoryMatrix(prepareScaled,expectedScale,'Prepare local X half-scale');
    await prepare.locator('#undo-viewer').click();
    prepareUndo=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    checkHistoryMatrix(prepareUndo,prepareBefore[1].buildWorldMatrix,'Prepare Undo');
    await prepare.locator('#redo-viewer').click();
    prepareRedo=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    checkHistoryMatrix(prepareRedo,expectedScale,'Prepare Redo');
    await prepare.locator('#undo-viewer').click();
    prepareFinalUndo=await prepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    checkHistoryMatrix(prepareFinalUndo,prepareBefore[1].buildWorldMatrix,'Prepare final Undo');
    assert.equal(await prepare.locator('#lab-slice').isDisabled(),true);
    assert.equal(await prepare.locator('#lab-private-open').count(),0,'Ordinary lab must not expose private edit controls');
    assert.equal(await prepare.locator('#lab-private-auto').count(),0,'Ordinary lab must not expose automatic verification');
  } finally {await prepare.close();}
  // First affine edit control beyond the translation-only cube pair:
  // select the rotated source resource by its unique linear block, never
  // by manifest order. Only world X translation changes. Independent
  // source facets (reversed build order) remain the geometry oracle.
  const affineEdit=await page.evaluate(async ({archive,facets,prepareBefore,prepareAfter,prepareRotated,prepareRestored,prepareScaled,prepareUndo,prepareRedo,prepareFinalUndo})=>{
    if(!globalThis.crossOriginIsolated)throw new Error('Isolated Chrome required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {auditNative3mfWorldFacets}=await import('/scripts/audit-native-3mf-world-facets.mjs');
    const source=new Uint8Array(archive);
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const baseline=auditNative3mfWorldFacets(await engine.threeMfToStl(source),facets);
    if(baseline.facets!=='consistent'||baseline.comparedTriangles!==24)
      throw new Error('Independent original affine geometry must match');
    const session=await engine.createSession();
    try {
      await session.initProfile('project.3mf',source);
      const before=await session.getManifest();
      if(before.instances?.length!==2||before.objects?.length!==2)
        throw new Error('Unexpected affine-edit fixture hierarchy');
      const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
      const linear=[1.5*c,-0.75*s,0,1.5*s,0.75*c,0,0,0,1.25];
      const indices=[0,1,2,4,5,6,8,9,10];
      const candidates=before.instances.filter(item=>{
        const m=item.transform?.matrix;
        return Array.isArray(m)&&m.length===16&&m.every(Number.isFinite)&&
          indices.every((k,i)=>Math.abs(m[k]-linear[i])<=1e-5);
      });
      if(candidates.length!==1)throw new Error('Rotated edit target not uniquely identified');
      // Resolve the ID in this live session, independently cross-checking
      // the rotated target against the earlier linear-only oracle.
      const {resolveViewerCandidateInstanceIds}=await import('/scripts/bridge-viewer-centered-transform.mjs');
      // Independent Core fixture oracle remains separate from the actual
      // Three.js matrices captured before and after the UI operation.
      const expectedViewer=[1.5*c,1.5*s,0,0,-0.75*s,0.75*c,0,0,0,0,1.25,0,-38,-38,0,1];
      const expectedSibling=[1,0,0,0,0,1,0,0,0,0,1,0,22,-38,0,1];
      const viewer=prepareBefore[1].buildWorldMatrix;
      const siblingViewer=prepareBefore[0].buildWorldMatrix;
      if(!viewer.every((v,i)=>Math.abs(v-expectedViewer[i])<1e-5)||
         !siblingViewer.every((v,i)=>Math.abs(v-expectedSibling[i])<1e-5))
        throw new Error('Actual Prepare baseline differs from independent Core transform');
      const builds=[
        {matrix:siblingViewer,bounds:{min:[0,0,0],max:[10,15,25]}},
        {matrix:viewer,bounds:{min:[0,0,0],max:[20,20,20]}}
      ];
      const frame=[128,128,0];
      const ids=resolveViewerCandidateInstanceIds(before,builds,frame);
      if(!ids||ids.length!==2||ids[1]!==candidates[0].id||ids[0]===ids[1])
        throw new Error('Same-session candidate ID does not match independent target');
      const reversed=resolveViewerCandidateInstanceIds({...before,instances:before.instances.slice().reverse()},builds,frame);
      const reversedBuilds=resolveViewerCandidateInstanceIds(before,builds.slice().reverse(),frame);
      if(!same(ids,reversed)||!same(ids.slice().reverse(),reversedBuilds)||
         resolveViewerCandidateInstanceIds(before,builds,[0,0,0])!==null||
         resolveViewerCandidateInstanceIds(before,[builds[1],builds[1]],frame)!==null)
        throw new Error('Candidate ID reorder or rejection controls failed');
      const target=before.instances.find(item=>item.id===ids[1]);
      const {bridgeViewerCenteredTransform,createPrivateViewerEditRelay}=await import('/scripts/bridge-viewer-centered-transform.mjs');
      const matrix=bridgeViewerCenteredTransform(target.transform.matrix,viewer,
        prepareAfter[1].buildWorldMatrix,builds[1].bounds,frame);
      if(!matrix.every((v,i)=>Math.abs(v-target.transform.matrix[i]-(i===3?30:0))<1e-5))
        throw new Error('Actual Prepare matrix bridge did not produce the expected native translation');
      const mod=session.binding?.module,handle=session.live?.();
      if(!handle||typeof mod?._orcawasm_project_edit_instance_transform!=='function'||
         typeof mod._malloc!=='function'||typeof mod._free!=='function'||!mod.HEAPU8)
        throw new Error('Private test ABI unavailable');
      const apply=async next=>{
        const request=new TextEncoder().encode(JSON.stringify({instanceId:target.id,matrix:next}));
        const ptr=mod._malloc(request.length);
        if(!ptr)throw new Error('Private request allocation failed');
        try{
          mod.HEAPU8.set(request,ptr);
          if(mod._orcawasm_project_edit_instance_transform(handle,ptr,request.length)!==0)
            throw new Error('Private affine edit rejected');
        }finally{mod._free(ptr);}
        const expected=JSON.parse(JSON.stringify(before));
        expected.instances.find(item=>item.id===target.id).transform.matrix=next;
        if(!same(await session.getManifest(),expected))
          throw new Error('Affine edit changed unrelated manifest data');
      };
      await apply(matrix);
      const opts={schemaVersion:'0.7.0',includeSliceArtifacts:false};
      let strictRejected=false;
      try{await session.export('project.3mf',{...opts,preservation:'require'});}
      catch(_){strictRejected=true;}
      if(!strictRejected)throw new Error('Dirty import incorrectly accepted strict preservation');
      const exported=await session.export('project.3mf',{...opts,preservation:'best-effort'});
      const bytes=await session.getAsset(exported.asset.id);
      const editedStl=await engine.threeMfToStl(bytes);
      // Python extracted 12 triangles per build in Core order: first
      // unrotated sibling, then rotated/nonuniform target. This expected
      // change is independent of native export and manifest enumeration.
      const expectedFacets=facets.map((tri,i)=>tri.map(p=>
        i<12?p.slice():[p[0]+30,p[1],p[2]]));
      // Probe the centered native pivot with independent world-space geometry.
      // Source item 1 is a box: its transformed AABB center equals its
      // transformed local bounds center. Do not derive the oracle from WASM.
      const points=facets.slice(12).flat();
      const center=[0,1,2].map(k=>(Math.min(...points.map(p=>p[k]))+
        Math.max(...points.map(p=>p[k])))/2);
      const original=target.transform.matrix;
      const rotated=original.slice(),scaled=original.slice();
      // Pre-multiply the 3x3 linear block by world Rz(+90), leaving the
      // native translation fixed. Separately post-multiply by local scale.
      for(let k=0;k<3;k++){
        rotated[k]=-original[4+k];
        rotated[4+k]=original[k];
      }
      for(let k=0;k<3;k++){
        scaled[4*k]=original[4*k]*0.8;
        scaled[4*k+1]=original[4*k+1]*1.2;
      }
      const geometryFor=fn=>facets.map((tri,i)=>tri.map(p=>i<12?p.slice():fn(p)));
      const rotatedFacets=geometryFor(p=>[
        center[0]-(p[1]-center[1]),center[1]+(p[0]-center[0]),p[2]]);
      const scaledFacets=geometryFor(p=>{
        const x=p[0]-center[0],y=p[1]-center[1];
        const u=0.8*(c*x+s*y),v=1.2*(-s*x+c*y);
        return [center[0]+c*u-s*v,center[1]+s*u+c*v,p[2]];
      });
      const evidence=async oracle=>{
        const best=await session.export('project.3mf',{...opts,preservation:'best-effort'});
        const stl=await engine.threeMfToStl(await session.getAsset(best.asset.id));
        let rejected=false;
        try{await session.export('project.3mf',{...opts,preservation:'require'});}
        catch(_){rejected=true;}
        return {geometry:auditNative3mfWorldFacets(stl,oracle),
          unchangedControl:auditNative3mfWorldFacets(stl,facets),
          strictRejected:rejected};
      };
      const probe=async (next,oracle)=>{await apply(next);return evidence(oracle);};
      const rotation=await probe(rotated,rotatedFacets);
      const scale=await probe(scaled,scaledFacets);
      // Restore the exact original matrix. Dirty strict preservation is
      // deliberately still refused; geometry restoration is not byte recovery.
      // Bridge a viewer-origin rotation to the centered native matrix. The
      // actual viewer baseline was checked against the known Core transforms and
      // the Prepare root's -128 mm XY mapping, not native matrix readback.
      // First require the previously validated common-offset hypothesis for
      // BOTH builds; no mapping by enumeration or metadata is inferred.
      const {auditNative3mfBoundsCenterOffsets}=await import('/scripts/audit-native-3mf-frame-offsets.mjs');
      const centerAudit=auditNative3mfBoundsCenterOffsets(before.instances,builds);
      if(centerAudit.frame!=='common-offset'||centerAudit.comparedInstances!==2)
        throw new Error('Viewer/native centered frame baseline not established');
      // Use the real Prepare rotation, not a synthetic edited matrix.
      const viewerEdited=prepareRotated[1].buildWorldMatrix;
      // A native centered mesh sees the viewer position of c=(10,10,10).
      // Delta of t+A*c cancels the fixed bed offset. Unlike the earlier
      // centered rotation, a viewer-origin rotation changes native t.
      const bridged=bridgeViewerCenteredTransform(original,viewer,viewerEdited,
        {min:[0,0,0],max:[20,20,20]},[128,128,0]);
      if(Math.hypot(bridged[3]-original[3],bridged[7]-original[7])<1)
        throw new Error('Viewer-origin control did not distinguish the two pivots');
      const anchorFacets=geometryFor(p=>[90-(p[1]-90),90+(p[0]-90),p[2]]);
      const viewerAnchorRotation=await probe(bridged,anchorFacets);
      // The old fixed-native-center result must NOT satisfy the viewer
      // origin oracle. This distinguishes frame conversion from a rotation
      // that happens to produce identical bounding dimensions.
      const wrongPivot=await probe(rotated,anchorFacets);
      // Restore from the actual UI matrix after the reverse numeric edit.
      // First return to the accepted rotation, because the preceding
      // negative-control probe intentionally used a different pivot.
      await apply(bridged);
      const rotatedLive=(await session.getManifest()).instances.find(item=>item.id===target.id);
      const restoreMatrix=bridgeViewerCenteredTransform(rotatedLive.transform.matrix,viewerEdited,
        prepareRestored[1].buildWorldMatrix,builds[1].bounds,frame);
      if(!restoreMatrix.every((v,i)=>Math.abs(v-original[i])<1e-5))
        throw new Error('Actual Prepare restore did not recover original native matrix');
      const restored=await probe(restoreMatrix,facets);
      // Keep the existing exact-original-matrix restoration control too.
      const exactRestored=await probe(original,facets);
      // Independent source-facet oracle: halve the local X coordinate
      // about the original viewer build origin (90,90), not native center.
      const anchorScaleFacets=geometryFor(p=>{
        const x=p[0]-90,y=p[1]-90;
        const u=0.5*(c*x+s*y),v=-s*x+c*y;
        return [90+c*u-s*v,90+s*u+c*v,p[2]];
      });
      // Keep one guarded relay alive across the entire real UI history.
      // It derives the prior state internally and rechecks the full native
      // manifest before and after each edit, instead of trusting the harness.
      const snapshot=items=>items.map(item=>({key:item.buildIndex,matrix:item.buildWorldMatrix}));
      const relay=await createPrivateViewerEditRelay({session,
        builds:builds.map((b,i)=>({...b,...snapshot(prepareRestored)[i]})),frameOffset:frame,
        writeTransform:async (id,matrix)=>{
          if(id!==target.id)throw new Error('Unexpected history target');
          await apply(matrix);
        }});
      if((await relay.sync(snapshot(prepareRestored))).changed)
        throw new Error('Unchanged viewport must not write a native edit');
      const relayStep=async (next,oracle)=>{
        if(!(await relay.sync(snapshot(next))).changed)
          throw new Error('Expected one native history edit');
        const live=(await session.getManifest()).instances.find(item=>item.id===target.id);
        return {matrix:live.transform.matrix,evidence:await evidence(oracle)};
      };
      const viewerScale=await relayStep(prepareScaled,anchorScaleFacets);
      const viewerUndo=await relayStep(prepareUndo,facets);
      const viewerRedo=await relayStep(prepareRedo,anchorScaleFacets);
      const viewerFinalUndo=await relayStep(prepareFinalUndo,facets);
      const wrongScaleMatrix=viewerScale.matrix.slice();
      for(const k of [3,7,11])wrongScaleMatrix[k]=original[k];
      if(Math.hypot(viewerScale.matrix[3]-original[3],viewerScale.matrix[7]-original[7])<1)
        throw new Error('Scale pivot control must distinguish viewer origin from native center');
      const wrongScalePivot=await probe(wrongScaleMatrix,anchorScaleFacets);
      let staleRejected=false;
      try{await relay.sync(snapshot(prepareFinalUndo));}
      catch(error){staleRejected=error.message==='Stale native manifest';}
      if(!staleRejected)throw new Error('Out-of-band native edit must invalidate relay');
      await apply(original);
      for(const restoredMatrix of [viewerUndo.matrix,viewerFinalUndo.matrix]){
        if(!restoredMatrix.every((v,i)=>Math.abs(v-original[i])<1e-5))
          throw new Error('Actual Prepare Undo must recover original native matrix');
      }
      if(!viewerRedo.matrix.every((v,i)=>Math.abs(v-viewerScale.matrix[i])<1e-5))
        throw new Error('Actual Prepare Redo must recover scaled native matrix');
      return {baseline,edited:auditNative3mfWorldFacets(editedStl,expectedFacets),
        unchangedControl:auditNative3mfWorldFacets(editedStl,facets),
        rotation,scale,viewerAnchorRotation,wrongPivot,centerAudit,restored,exactRestored,
        viewerScale:viewerScale.evidence,viewerUndo:viewerUndo.evidence,viewerRedo:viewerRedo.evidence,viewerFinalUndo:viewerFinalUndo.evidence,wrongScalePivot,
        uniqueLinearTarget:true,sameSessionCandidateIdVerified:true,actualPrepareTranslationVerified:true,actualPrepareRotationVerified:true,actualPrepareScaleHistoryVerified:true,guardedHistoryRelayVerified:true,staleRelayRejected:staleRejected,siblingManifestUnchanged:true,strictRejected,
        persistentNativeModelMutation:false,desktopParity:false,printApproved:false};
    }finally{await session.dispose();}
  },{archive:distinctArchive,facets:distinctSource.facets,prepareBefore,prepareAfter,prepareRotated,prepareRestored,prepareScaled,prepareUndo,prepareRedo,prepareFinalUndo});
  await writeFile('parity-output/private-rotated-translation.json',JSON.stringify(affineEdit,null,2)+'\n');
  console.log('NATIVE_3MF_ROTATED_PRIVATE_TRANSLATION '+JSON.stringify(affineEdit));
  assert.deepEqual(affineEdit.edited,{facets:'consistent',comparedTriangles:24},
    'Best-effort affine edit must translate the target without distorting it or moving its sibling');
  assert.equal(affineEdit.unchangedControl.facets,'mismatch',
    'The original geometry must no longer match after a nonzero translation');
  assert.equal(affineEdit.strictRejected,true);
  assert.equal(affineEdit.sameSessionCandidateIdVerified,true);
  assert.equal(affineEdit.actualPrepareTranslationVerified,true);
  assert.equal(affineEdit.actualPrepareRotationVerified,true);
  console.log('PASS: actual numeric Prepare translation matrices -> private same-session WASM edit -> independent 24-facet geometry (test harness only)');
  assert.deepEqual(affineEdit.centerAudit,{frame:'common-offset',comparedInstances:2});
  assert.equal(affineEdit.wrongPivot.geometry.facets,'mismatch','Fixed native center is the wrong viewer-origin pivot');
  for(const operation of ['rotation','scale','viewerAnchorRotation','restored','exactRestored']){
    const evidence=affineEdit[operation];
    assert.deepEqual(evidence.geometry,{facets:'consistent',comparedTriangles:24},
      operation+' must match independent centered-pivot geometry and retain sibling');
    assert.equal(evidence.unchangedControl.facets,['restored','exactRestored'].includes(operation)?'consistent':'mismatch');
    assert.equal(evidence.strictRejected,true,operation+' must not claim strict preservation');
  }

  console.log('PASS: actual numeric Prepare rotation and reverse edit -> private WASM centered bridge -> independent 24-facet geometry (test harness only)');
  assert.equal(affineEdit.actualPrepareScaleHistoryVerified,true);
  assert.equal(affineEdit.guardedHistoryRelayVerified,true);
  assert.equal(affineEdit.staleRelayRejected,true);
  assert.equal(affineEdit.wrongScalePivot.geometry.facets,'mismatch','Native center must not match viewer-origin scale');
  for(const operation of ['viewerScale','viewerUndo','viewerRedo','viewerFinalUndo']){
    const evidence=affineEdit[operation];
    assert.deepEqual(evidence.geometry,{facets:'consistent',comparedTriangles:24},
      operation+' must match independent source geometry and retain sibling');
    assert.equal(evidence.unchangedControl.facets,['viewerUndo','viewerFinalUndo'].includes(operation)?'consistent':'mismatch');
    assert.equal(evidence.strictRejected,true,operation+' must not claim strict preservation');
  }
  console.log('PASS: actual Prepare local X scale and Undo/Redo/Undo -> private WASM bridge -> independent 24-facet geometry (test harness only)');

  // The new owner, unlike the previous harness relay, allocates, checks,
  // mutates and disposes its own session without handing out native IDs.
  const ownedEdit=await page.evaluate(async ({archive,facets,before,after,restored})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const snapshot=items=>items.map(item=>({key:item.buildIndex,matrix:item.buildWorldMatrix}));
    const builds=snapshot(before).map((b,i)=>({...b,bounds:{min:[0,0,0],
      max:i===0?[10,15,25]:[20,20,20]}}));
    const input={engine,archive:new Uint8Array(archive),builds,
      facetGroups:[facets.slice(0,12),facets.slice(12)]};
    const translated=facets.map((tri,i)=>tri.map(p=>i<12?p.slice():[p[0]+30,p[1],p[2]]));
    const owned=await openPrivateViewerEditSession(input);
    try {
      const initial=await owned.sync(snapshot(before),facets);
      const moved=await owned.sync(snapshot(after),translated);
      const back=await owned.sync(snapshot(restored),facets);
      // Correct manifest change with a stale independent geometry witness
      // must still fail, dispose the owned session, and refuse another edit.
      let staleGeometryRejected=false,closedRejected=false;
      try{await owned.sync(snapshot(after),facets);}
      catch(error){staleGeometryRejected=error.message==='Private edit geometry mismatch';}
      try{await owned.sync(snapshot(restored),facets);}
      catch(error){closedRejected=error.message==='Private session closed or busy';}
      return {initial,moved,back,staleGeometryRejected,closedRejected,
        surface:Object.keys(owned).sort()};
    } finally {await owned.close();await owned.close();}
  },{archive:distinctArchive,facets:distinctSource.facets,before:prepareBefore,
    after:prepareAfter,restored:prepareRestored});
  assert.deepEqual(ownedEdit,{initial:{changed:false,comparedTriangles:24},
    moved:{changed:true,comparedTriangles:24},back:{changed:true,comparedTriangles:24},
    staleGeometryRejected:true,closedRejected:true,surface:['close','sync']});
  console.log('PASS: owned private 3MF session: original geometry, actual Prepare move and restore, stale geometry rejection, disposal and closed-session rejection');
  await writeFile('parity-output/private-owned-session.json',JSON.stringify(ownedEdit,null,2)+'\n');

  // Exercise the new owner-held reslice only on the independent two-cube
  // fixture, using its source facets and exact known build matrices.
  const storedFixturePath='parity-output/private-synthetic-stored.3mf';
  execFileSync('python3',['scripts/make_3mf_two_build_fixture.py','--output',storedFixturePath,'--stored'],{stdio:'inherit'});
  const storedFixture=await readFile(storedFixturePath);
  const independentFacetsPath='parity-output/private-synthetic-source-facets.json';
  execFileSync('python3',['scripts/export_core_fixture_facets.py','--input',
    independentPath,'--output',independentFacetsPath],{stdio:'inherit'});
  const independentFacets=JSON.parse(await readFile(independentFacetsPath,'utf8')).facets;
  const ownedSlices=await page.evaluate(async ({archive,unapprovedArchive,facets})=>{
    const engine=globalThis.__layerDiagnosticEngine.engine;
    const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
    const {requireEditedCubeToolpathShift}=await import('/scripts/diagnose-edited-3mf-toolpaths.mjs');
    const matrix=x=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,90-128,0,1];
    const builds=[90,150].map((x,i)=>({key:i+1,matrix:matrix(x),
      bounds:{min:[0,0,0],max:[20,20,20]}}));
    const moved=[builds[0],{...builds[1],matrix:matrix(180)}];
    const shifted=facets.map((t,i)=>t.map(p=>i<12?p.slice():[p[0]+30,p[1],p[2]]));
    let unapprovedRejected=false;
    try{
      const rejected=await openPrivateViewerEditSession({engine,archive:new Uint8Array(unapprovedArchive),
        builds,facetGroups:[facets.slice(0,12),facets.slice(12)],syntheticSlice:true});
      await rejected.close();
    }catch(error){unapprovedRejected=error.message.includes('exact stored two-cube fixture');}
    const owner=await openPrivateViewerEditSession({engine,archive:new Uint8Array(archive),
      builds,facetGroups:[facets.slice(0,12),facets.slice(12)],syntheticSlice:true});
    try{
      await owner.sync(builds,facets);
      const before=await owner.sliceSynthetic(builds,facets);
      await owner.sync(moved,shifted);
      const after=await owner.sliceSynthetic(moved,shifted);
      requireEditedCubeToolpathShift(before,after);
      await owner.sync(builds,facets);
      const restored=await owner.sliceSynthetic(builds,facets);
      requireEditedCubeToolpathShift(restored,after);
      let dirtyRejected=false,closedRejected=false;
      try{await owner.sliceSynthetic(moved,shifted);}
      catch(error){dirtyRejected=error.message==='Synthetic slice requires a previously verified snapshot';}
      try{await owner.sync(builds,facets);}
      catch(error){closedRejected=error.message==='Private session closed or busy';}
      return {before,after,restored,dirtyRejected,closedRejected,unapprovedRejected};
    }finally{await owner.close();}
  },{archive:Array.from(storedFixture),unapprovedArchive:Array.from(independent),facets:independentFacets});
  assert.equal(ownedSlices.unapprovedRejected,true);
  assert.equal(ownedSlices.dirtyRejected,true);
  assert.equal(ownedSlices.closedRejected,true);
  for(const key of ['regions','regionLayers','regionZSpanMm'])
    assert.deepEqual(ownedSlices.restored[key],ownedSlices.before[key]);
  for(const result of [ownedSlices.before,ownedSlices.after,ownedSlices.restored])
    assert.equal(result.printApproved,false);
  console.log('PASS: owned synthetic private session reslice, moved deposition, restored deposition, dirty snapshot and closed-session rejection; no G-code export');
  await writeFile('parity-output/private-owned-synthetic-reslice.json',JSON.stringify(ownedSlices,null,2)+'\n');

  const external=await probeIndependentCore3mfImport(page,new Uint8Array(independent));
  // Validate a genuine modified Core 3MF archive in the accepted native WASM
  // importer. The offline edit changes exactly one build transform and leaves
  // every other decompressed ZIP member intact. Still not desktop 3MF parity.
  const changedCorePath='parity-output/edited-core-build.3mf';
  execFileSync('python3',[
    'scripts/edit_3mf_build_transform.py',
    '--input',independentPath,'--output',changedCorePath,
    '--build-index','1','--translate-mm','30','0','0'
  ],{stdio:'inherit'});
  const changedCore=await readFile(changedCorePath);
  assert.ok(changedCore.length>300 && !changedCore.equals(independent),
    'Surgical Core edit did not change archive');
  const changedImport=await probeIndependentCore3mfImport(
    page,new Uint8Array(changedCore),'parity-output/edited-core',180);
  assert.equal(changedImport.nativeProjectImport.preservationRequireByteIdentical,true);
  console.log('PASS: standalone one-build Core 3MF transform edit -> native WASM import -> changed XYZ placement and untouched archive export');
  // A second independent file edit exercises 3MF row-vector Z rotation
  // around the build item's translation, not around its mesh center.
  // The second cube's X bounds change from [150,170] to [130,150];
  // the first cube and both Y/Z bounds remain unchanged.
  const rotatedCorePath='parity-output/rotated-core-build.3mf';
  execFileSync('python3',[
    'scripts/edit_3mf_build_transform.py',
    '--input',independentPath,'--output',rotatedCorePath,
    '--build-index','1','--rotate-z-deg','90'
  ],{stdio:'inherit'});
  const rotatedCore=await readFile(rotatedCorePath);
  assert.ok(rotatedCore.length>300 && !rotatedCore.equals(independent),
    'Core build Z rotation did not change archive');
  const rotatedImport=await probeIndependentCore3mfImport(
    page,new Uint8Array(rotatedCore),'parity-output/rotated-core',130);
  assert.equal(rotatedImport.nativeProjectImport.preservationRequireByteIdentical,true);
  console.log('PASS: independent Core 3MF +90 degree Z build rotation -> native WASM import -> rotated XYZ bounds and untouched export');

  // Positive local-axis nonuniform scale changes only the selected build
  // instance. The first cube retains 90..110 mm XYZ bounds; the second
  // grows to 150..180 X, 90..105 Y, and 0..10 Z.
  const scaledCorePath='parity-output/scaled-core-build.3mf';
  execFileSync('python3',[
    'scripts/edit_3mf_build_transform.py',
    '--input',independentPath,'--output',scaledCorePath,
    '--build-index','1','--scale-local','1.5','0.75','0.5'
  ],{stdio:'inherit'});
  const scaledCore=await readFile(scaledCorePath);
  assert.ok(scaledCore.length>300 && !scaledCore.equals(independent),
    'Core build local scaling did not change archive');
  const scaledImport=await probeIndependentCore3mfImport(
    page,new Uint8Array(scaledCore),'parity-output/scaled-core',150,[30,15,10]);
  assert.equal(scaledImport.nativeProjectImport.preservationRequireByteIdentical,true);
  console.log('PASS: independent Core 3MF local-axis scaling -> WASM import -> nonuniform XYZ bounds and untouched export');

  console.log('DIAGNOSTIC: independently generated 3MF Core native import status='+external.nativeProjectImport.status+
    ', flattened STL conversion='+external.flattenedConversion.status);
  if (process.env.CHECK_REPLACEMENT_GUARD === '1') {
    await checkImportedProjectReplacementGuard(page,new Uint8Array(independent),new Uint8Array(cube));
  }
  // Test application-owned session through visible controls only, after
  // releasing the separate probe engine. The test does not relay matrices.
  await page.close();
  const live=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await live.goto(base+'?engineLab=1&private3mfEdit=1',{waitUntil:'domcontentloaded'});
    await live.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await live.locator('#model-file').setInputFiles({name:'private.3mf',mimeType:'model/3mf',
      buffer:Buffer.from(distinctArchive)});
    await live.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    await live.locator('#lab-js').setInputFiles({name:'slicer-mt.js',mimeType:'text/javascript',
      buffer:await readFile(artifactDir+'/slicer-mt.js')});
    await live.locator('#lab-wasm').setInputFiles({name:'slicer-mt.wasm',mimeType:'application/wasm',
      buffer:await readFile(artifactDir+'/slicer-mt.wasm')});
    await live.locator('#lab-load').click();
    await live.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    await live.locator('#lab-private-open').click();
    await live.locator('#lab-private-status').getByText('PASS: opened private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await live.locator('#object-tree [data-object-id]').nth(1).click();
    await live.locator('#transform-x').fill('120');
    await live.locator('#transform-x').press('Tab');
    await live.locator('#lab-private-sync').click();
    await live.locator('#lab-private-status').getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await live.locator('#undo-viewer').click();
    await live.locator('#lab-private-sync').click();
    await live.locator('#lab-private-status').getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await live.locator('#lab-private-sync').click();
    await live.locator('#lab-private-status').getByText('PASS: unchanged private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    assert.equal(await live.locator('#lab-slice').isDisabled(),true);
    assert.equal(await live.locator('#lab-private-reslice').count(),0);
    // Explicit opt-in: the app, not the harness, now forwards committed edits.
    const auto=live.locator('#lab-private-auto');
    assert.equal(await auto.isChecked(),false);
    await auto.check();
    const edited=()=>live.locator('#lab-private-status').getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await live.locator('#transform-sx').fill('0.75');
    await live.locator('#transform-sx').press('Tab');
    await edited();
    await live.locator('#undo-viewer').click();
    await edited();
    await live.locator('#redo-viewer').click();
    await edited();
    await live.locator('#undo-viewer').click();
    await edited();
    await live.locator('#lab-private-sync').click();
    await live.locator('#lab-private-status').getByText('PASS: unchanged private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    // Adding a new archive changes the build set: automatically close rather than mutate.
    await live.locator('#model-file').setInputFiles({name:'extra.stl',mimeType:'model/stl',buffer:cube});
    await live.locator('#object-count').getByText('3 objects').waitFor({timeout:30000});
    await live.locator('#lab-private-status').getByText('FAILED: private session closed; viewport was not changed.').waitFor({timeout:90000});
    assert.equal(await live.locator('#lab-private-sync').isDisabled(),true);
    assert.equal(await auto.isChecked(),false);
    assert.equal(await auto.isDisabled(),true);
    console.log('PASS: actual Prepare controls own and verify private manual move/Undo, automatic committed scale/Undo/Redo/Undo, no-op and topology rejection; no slicing');
  }finally{await live.close();}
  // The exact stored fixture uses a separate explicit opt-in. Exercise the
  // real application controls without relaying any matrices from the harness.
  // Explicitly opt in to the exact canonical prism archive/pose gate in actual Prepare.
  // No harness-supplied transforms or native IDs enter the app.
  const prismPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await prismPrepare.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privatePrismSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await prismPrepare.evaluate(()=>globalThis.crossOriginIsolated),true);
    await prismPrepare.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await prismPrepare.locator('#model-file').setInputFiles({name:'prism.3mf',
      mimeType:'model/3mf',buffer:repackedFixtures[0].layout});
    await prismPrepare.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const snapshot=()=>prismPrepare.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    const matrix=x=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,90-128,0,1];
    const sameMatrix=(actual,expected)=>actual?.length===16&&
      actual.every((v,i)=>Number.isFinite(v)&&Math.abs(v-expected[i])<1e-5);
    assert.ok(sameMatrix(before[0].buildWorldMatrix,matrix(150)));
    assert.ok(sameMatrix(before[1].buildWorldMatrix,matrix(90)));
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await prismPrepare.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await prismPrepare.locator('#lab-load').click();
    await prismPrepare.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    // Valid CRCs are insufficient: altered coordinates and build transforms
    // must still fail the exact digest, and unsafe XML must fail preflight.
    // The independently generated XML-layout inputs above are positive cases.
    const controls=repackedFixtures[0];
    const negativeCases=[
      [controls.moved,'Synthetic reslice requires the exact stored prism fixture'],
      [controls.changedVertex,'Synthetic reslice requires the exact stored prism fixture'],
      [await canonicalCompressedCoreFixtureZip(controls.moved),'Synthetic reslice requires the exact stored prism fixture'],
      [await canonicalCompressedCoreFixtureZip(controls.changedVertex),'Synthetic reslice requires the exact stored prism fixture'],
      [controls.dtd,'Unsupported or unsafe 3MF ZIP envelope.'],
      [controls.unknown,'Unsupported or unsafe 3MF ZIP envelope.']
    ];
    for(const [rejectedArchive,expectedError] of negativeCases){
    const rejection=await prismPrepare.evaluate(async raw=>{
      const {openPrivateViewerEditSession}=await import('/scripts/bridge-viewer-centered-transform.mjs');
      let calls=0;
      try{
        await openPrivateViewerEditSession({
          engine:{threeMfToStl(){calls++;throw Error('unexpected native conversion');},
            createSession(){calls++;throw Error('unexpected native session');}},
          archive:new Uint8Array(raw),builds:[{},{}],
          facetGroups:[Array(8).fill([]),Array(12).fill([])],syntheticSlice:true
        });
        return {calls,error:null};
      }catch(error){return {calls,error:error.message};}
    },Array.from(rejectedArchive));
    assert.deepEqual(rejection,{calls:0,error:expectedError});
    }
    console.log('PASS: changed geometry/placement, DTD and unsupported attributes rejected before native calls');
    await prismPrepare.locator('#lab-private-open').click();
    const diagnostic=prismPrepare.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    await waitStatus('PASS: opened private snapshot; 20 triangles.');
    const reslice=async()=>{
      await prismPrepare.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(evidence.printApproved,false);
      assert.equal(evidence.deposition.length,2);
      assert.equal(await prismPrepare.locator('#lab-download').isVisible(),false);
      assert.equal(await prismPrepare.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),true);
      assert.ok(Number(await prismPrepare.locator('#lab-3d-canvas').getAttribute('data-segment-count'))>0);
      return evidence.deposition;
    };
    const initial=await reslice();
    assert.deepEqual(initial,prismSliceWitness.baseline.deposition);
    await prismPrepare.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await prismPrepare.locator('#transform-x').inputValue())-150)<0.01);
    await prismPrepare.locator('#transform-x').fill('175');
    await prismPrepare.locator('#transform-x').press('Tab');
    const verify=async(expected,changed)=>{
      const current=await snapshot();
      assert.deepEqual(current.map(item=>item.buildIndex),[1,2]);
      assert.deepEqual(current[1],before[1],'Cube sibling changed');
      assert.ok(sameMatrix(current[0].buildWorldMatrix,expected),'Prism viewport transform mismatch');
      const sync=prismPrepare.locator('#lab-private-sync');
      await sync.click();
      await waitStatus('PASS: '+(changed?'edited':'unchanged')+' private snapshot; 20 triangles.');
      // Wait for the button to be re-enabled, not merely an old status.
      await sync.waitFor({state:'visible'});
      await prismPrepare.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await verify(matrix(175),true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    const moved=await reslice();
    assert.deepEqual(moved[1],initial[1]);
    assert.equal(moved[0].layers,initial[0].layers);
    await prismPrepare.locator('#undo-viewer').click();
    await verify(matrix(150),true);
    await verify(matrix(150),false);
    assert.equal(await prismPrepare.locator('#lab-slice').isDisabled(),true);
    const restored=await reslice();
    assert.deepEqual(restored,initial);
    // Additional bounded XY translation, with independent source-facet
    // verification and the shared polygon/height/deposition oracle.
    for(const [id,value] of [['transform-x','190'],['transform-y','115']]){
      await prismPrepare.locator('#'+id).fill(value);
      await prismPrepare.locator('#'+id).press('Tab');
    }
    const translated=matrix(190);translated[13]=115-128;
    await verify(translated,true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),false);
    const movedXY=await reslice();
    assert.equal(movedXY[0].layers,initial[0].layers);
    assert.deepEqual(movedXY[1],initial[1]);
    for(let i=0;i<2;i++)await prismPrepare.locator('#undo-viewer').click();
    await verify(matrix(150),true);
    assert.deepEqual(await reslice(),initial);
    // Bounded diagonal scale at a different anchor, using actual numeric
    // controls, independently expected geometry and vertical layer bounds.
    for(const [id,value] of [['transform-x','190'],['transform-y','115'],
      ['transform-sx','1.25'],['transform-sy','0.75'],['transform-sz','1.25']]){
      await prismPrepare.locator('#'+id).fill(value);
      await prismPrepare.locator('#'+id).press('Tab');
    }
    const diagonal=[1.25,0,0,0,0,0.75,0,0,0,0,1.25,0,62,-13,0,1];
    await verify(diagonal,true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),false);
    const scaled=await reslice();
    assert.ok(scaled[0].layers>initial[0].layers);
    assert.ok(scaled[0].zBoundsMm[1]>=11.9&&scaled[0].zBoundsMm[1]<=12.75);
    assert.deepEqual(scaled[1],initial[1]);
    for(let i=0;i<5;i++)await prismPrepare.locator('#undo-viewer').click();
    await verify(matrix(150),true);
    assert.deepEqual(await reslice(),initial);
    console.log('PASS: exact prism Prepare independent XYZ scales at a different anchor, height witness, fixed sibling and Undo');
    // A new quarter-turn at a different anchor and scale, independent of
    // the original oblique pose. The actual Prepare controls supply edits.
    for(const [id,value] of [['transform-x','190'],['transform-y','115'],
      ['transform-sx','1.25'],['transform-sy','0.75'],['transform-sz','1.25'],['transform-rz','90']]){
      await prismPrepare.locator('#'+id).fill(value);
      await prismPrepare.locator('#'+id).press('Tab');
    }
    const quarter=[0,1.25,0,0,-0.75,0,0,0,0,0,1.25,0,62,-13,0,1];
    await verify(quarter,true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),false);
    const turned=await reslice();
    assert.equal(turned[0].layers,scaled[0].layers);
    assert.ok(turned[0].zBoundsMm[1]>=11.9&&turned[0].zBoundsMm[1]<=12.75);
    assert.deepEqual(turned[1],initial[1]);
    for(let i=0;i<6;i++)await prismPrepare.locator('#undo-viewer').click();
    await verify(matrix(150),true);
    assert.deepEqual(await reslice(),initial);
    console.log('PASS: exact prism Prepare bounded quarter-turn with independent XYZ scale, fixed sibling, both previews and Undo');
    // Exercise the independently verified non-cube affine pose through
    // actual numeric Prepare inputs. Do not slice intermediate poses.
    for(const [id,value] of [['transform-x','195'],['transform-y','130'],
      ['transform-sx','1.5'],['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']]){
      await prismPrepare.locator('#'+id).fill(value);
      await prismPrepare.locator('#'+id).press('Tab');
    }
    const obliqueMatrix=[3*Math.sqrt(3)/4,0.75,0,0,-0.625,5*Math.sqrt(3)/8,0,0,0,0,0.8,0,67,2,0,1];
    await verify(obliqueMatrix,true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),false);
    const oblique=await reslice();
    assert.deepEqual(oblique,prismSliceWitness.transformed.deposition);
    assert.ok(oblique[0].layers<initial[0].layers);
    assert.deepEqual(oblique[1],initial[1]);
    for(let i=0;i<6;i++)await prismPrepare.locator('#undo-viewer').click();
    await verify(matrix(150),true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.deepEqual(await reslice(),initial);
    await prismPrepare.locator('#lab-private-close').click();
    await waitStatus('Private session closed.');
    assert.equal(await prismPrepare.locator('#lab-private-sync').isDisabled(),true);
    assert.equal(await prismPrepare.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await prismPrepare.locator('.gcode-3d-preview').isVisible(),false);
    console.log('PASS: explicitly opted-in canonical Core XML/DEFLATE prism Prepare reslice before move, after move, oblique nonuniform scale and undo; verified deposition and local 2D/3D preview, no G-code export');
  }finally{await prismPrepare.close();}
  // Real application owner with the alternate exact stored fixture. Compare
  // against the independent same-session witness above, without passing IDs
  // or transforms to the owner. Only the three validated poses are admitted.
  const pentagonPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=pentagonPrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privatePrismSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'pentagon.3mf',mimeType:'model/3mf',buffer:repackedFixtures[1].layout});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 28 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(evidence.printApproved,false);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[1],before[1]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 28 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    const edit=async(fields)=>{
      for(const [id,value] of fields){
        await ui.locator('#'+id).fill(value);
        await ui.locator('#'+id).press('Tab');
      }
      await sync();
    };
    await slice(pentagonWitness.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-150)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-90)<0.01);
    await edit([['transform-x','175'],['transform-y','105']]);
    await slice(pentagonWitness.edited.deposition);
    await edit([['transform-x','195'],['transform-y','130'],['transform-sx','1.5'],
      ['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']]);
    await slice(pentagonWitness.transformed.deposition);
    for(let i=0;i<8;i++)await ui.locator('#undo-viewer').click();
    await sync();
    const restored=await snapshot();
    assert.ok(restored[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(pentagonWitness.restored.deposition);
    // A valid edit is not automatically a permitted synthetic slice pose.
    await edit([['transform-x','176']]);
    await ui.locator('#lab-private-reslice').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: canonical DEFLATE repacked pentagon Prepare baseline, translation, oblique affine, Undo, both previews and unverified pose rejection; no G-code export');
  }finally{await pentagonPrepare.close();}

  // First real Prepare owner flow without a pinned fixture digest. Compare
  // against the independent hexagon WASM witness, not just output existence.
  for(const [label,sourceBytes,sourceWitness] of [['integer-hexagon',hexLayoutBytes,hexWitness],['quarter-grid',quarterLayoutBytes,quarterWitness]]){
  const directPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=directPrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privatePrismSlice=1&privateDirectPrismSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'direct-'+label+'.3mf',mimeType:'model/3mf',buffer:sourceBytes});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 32 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(evidence.printApproved,false);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const sync=async(fixedIndex=1)=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[fixedIndex],before[fixedIndex]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 32 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    const edit=async fields=>{
      for(const [id,value] of fields){
        await ui.locator('#'+id).fill(value);
        await ui.locator('#'+id).press('Tab');
      }
    };
    await slice(sourceWitness.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-(label==='quarter-grid'?150.5:150))<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-(label==='quarter-grid'?90.25:90))<0.01);
    await edit([['transform-x','175'],['transform-y','105']]);
    await sync();
    await slice(sourceWitness.edited.deposition);
    await edit([['transform-x','195'],['transform-y','130'],['transform-sx','1.5'],
      ['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']]);
    await sync();
    await slice(sourceWitness.transformed.deposition);
    await edit([['transform-rz','15']]);
    await sync();
    await slice(sourceWitness.continuousYaw.deposition);
    await edit([['transform-x','195.5'],['transform-y','130.25']]);
    await sync();
    await slice(sourceWitness.fractionalXY.deposition);
    for(let i=0;i<11;i++)await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(sourceWitness.restored.deposition);
    if(label==='quarter-grid'){
      await ui.locator('#object-tree [data-object-id]').nth(1).click();
      assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-90.25)<0.01);
      await edit([['transform-x','55']]);
      await sync(0);
      await slice(sourceWitness.secondMoved.deposition);
      await edit([['transform-sx','0.75'],['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']]);
      await sync(0);
      await slice(sourceWitness.secondAffine.deposition);
      for(let i=0;i<4;i++)await ui.locator('#undo-viewer').click();
      await sync(0);
      await slice(sourceWitness.secondAffineRestored.deposition);
      await ui.locator('#undo-viewer').click();
      await sync(0);
      assert.ok((await snapshot())[1].buildWorldMatrix.every((v,i)=>Math.abs(v-before[1].buildWorldMatrix[i])<1e-5));
      await slice(sourceWitness.secondRestored.deposition);
      await ui.locator('#object-tree [data-object-id]').nth(0).click();
      console.log('PASS: second direct Core build XY translation, oblique nonuniform scale and Undo, independent deposition and fixed first build');
    }
    // An overlapping pose must fail during sync, not only when slicing.
    await edit([['transform-x','90']]);
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: bounded direct Core '+label+' Prepare owner, independent deposition in six states including fractional XY and 15-degree yaw, overlap rejected during sync, no G-code export');
  }finally{await directPrepare.close();}
  }


  // The private Prepare owner must still reject three builds without the new
  // explicit opt-in. Then exercise real controls against the independent oracle.
  const triplePrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=triplePrepare;
    const tripleUrl=base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privatePrismSlice=1&privateDirectPrismSlice=1';
    const loadTriple=async(url)=>{
      await ui.goto(url,{waitUntil:'domcontentloaded'});
      assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
      await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
      await ui.locator('#model-file').setInputFiles({name:'direct-three.3mf',mimeType:'model/3mf',buffer:await readFile(triplePath)});
      await ui.locator('#object-count').getByText('3 objects').waitFor({timeout:30000});
      for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
        await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
      await ui.locator('#lab-load').click();
      await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    };
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    await loadTriple(tripleUrl);
    await ui.locator('#lab-private-open').click();
    await waitStatus('FAILED: private session not opened.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    await loadTriple(tripleUrl+'&privateThreePrismSlice=1');
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2,3]);
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 36 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(evidence.printApproved,false);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot()).slice(0,2),before.slice(0,2));
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 36 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(tripleSlice.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(2).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-175)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-165)<0.01);
    await edit('transform-x','210.5');
    await edit('transform-y','205.25');
    await sync();
    await slice(tripleSlice.edited.deposition);
    for(const [id,value] of [['transform-sx','0.75'],['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']])
      await edit(id,value);
    await sync();
    await slice(tripleSlice.transformed.deposition);
    for(let i=0;i<4;i++)await ui.locator('#undo-viewer').click();
    await sync();
    await slice(tripleSlice.affineRestored.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[2].buildWorldMatrix.every((v,i)=>Math.abs(v-before[2].buildWorldMatrix[i])<1e-5));
    await slice(tripleSlice.restored.deposition);
    // Move the third build onto the first; the owner must close at sync.
    await edit('transform-x','150');
    await edit('transform-y','90');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: explicit three-build Prepare owner baseline, third XY and upright affine edits, Undo, both previews and overlap refusal; default denied and no G-code export');
  }finally{await triplePrepare.close();}

  // Exercise both the accepted four-build case and the eight-build boundary.
  for(const {count,triangles,path,result,oldX,oldY,newX,newY} of [
    {count:4,triangles:44,path:fourPath,result:fourSlice,oldX:55,oldY:175,newX:65.5,newY:205.25},
    {count:8,triangles:76,path:eightPath,result:eightSlice,oldX:115,oldY:175,newX:125.5,newY:205.25},
  ]){
  const multiPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=multiPrepare;
    const url=base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privatePrismSlice=1&privateDirectPrismSlice=1';
    const loadMulti=async flags=>{
      await ui.goto(url+flags,{waitUntil:'domcontentloaded'});
      assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
      await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
      await ui.locator('#model-file').setInputFiles({name:`direct-${count}.3mf`,mimeType:'model/3mf',buffer:await readFile(path)});
      await ui.locator('#object-count').getByText(`${count} objects`).waitFor({timeout:30000});
      for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
        await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
      await ui.locator('#lab-load').click();
      await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    };
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    // The earlier three-build gate must not authorize the fourth build.
    await loadMulti('&privateThreePrismSlice=1');
    await ui.locator('#lab-private-open').click();
    await waitStatus('FAILED: private session not opened.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    await loadMulti('&privateMultiPrismSlice=1');
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),Array.from({length:count},(_,i)=>i+1));
    await ui.locator('#lab-private-open').click();
    await waitStatus(`PASS: opened private snapshot; ${triangles} triangles.`);
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(evidence.printApproved,false);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(evidence.deposition.length,count);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot()).slice(0,count-1),before.slice(0,count-1));
      await ui.locator('#lab-private-sync').click();
      await waitStatus(`PASS: edited private snapshot; ${triangles} triangles.`);
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(result.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(count-1).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-oldX)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-oldY)<0.01);
    await edit('transform-x',String(newX));
    await edit('transform-y',String(newY));
    await sync();
    await slice(result.edited.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[count-1].buildWorldMatrix.every((v,i)=>Math.abs(v-before[count-1].buildWorldMatrix[i])<1e-5));
    await slice(result.restored.deposition);
    // Moving onto the third build must close the diagnostic without preview.
    await edit('transform-x','175');
    await edit('transform-y','165');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log(`PASS: explicit ${count}-build Prepare owner baseline, last-build XY edit, Undo, both previews and overlap refusal; three-build gate denied and no G-code export`);
  }finally{await multiPrepare.close();}
  }

  // Actual Prepare UI admission remains a separate localhost opt-in. Compare
  // all three states against the independently authored sloped session above.
  const slopedPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=slopedPrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privateSlopedCoreSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'sloped-core.3mf',mimeType:'model/3mf',buffer:await readFile(slopedPath)});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    // The owner must recheck flags, not trust the already-rendered controls.
    const saved=ui.url();
    for(const flag of ['missing','conflicting']){
      await ui.evaluate(flag=>{
        const url=new URL(location.href);
        if(flag==='missing')url.searchParams.delete('privateSlopedCoreSlice');
        else url.searchParams.set('privatePrismSlice','1');
        history.replaceState(null,'',url);
      },flag);
      await ui.locator('#lab-private-open').click();
      await waitStatus('FAILED: private session not opened.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-open')?.disabled);
      assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
      await ui.evaluate(url=>history.replaceState(null,'',url),saved);
    }
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 20 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(evidence.printApproved,false);
      assert.equal(evidence.nativeDesktopGcodeParity,false);
      assert.equal('gcode' in evidence,false);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[1],before[1]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 20 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(slopedDeposition.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-150)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-90)<0.01);
    await edit('transform-x','175.5');
    await edit('transform-y','105.25');
    await sync();
    await slice(slopedDeposition.edited.deposition);
    const movedPose=(await snapshot())[0].buildWorldMatrix;
    // Match the independent disjoint affine witness, not a transform derived
    // from the viewer or its relay. Each field is one committed Undo step.
    for(const [id,value] of [['transform-x','205'],['transform-y','135'],
      ['transform-sx','0.75'],['transform-sy','1.25'],['transform-sz','0.8'],['transform-rz','30']])
      await edit(id,value);
    await sync();
    const c=Math.sqrt(3)/2,s=0.5;
    const expectedMatrix=[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,0.8,0,205-128,135-128,0,1];
    const assertPose=(actual,expected)=>{
      assert.equal(actual.length,16);
      assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<1e-5),
        'Unexpected sloped Prepare world matrix');
    };
    assertPose((await snapshot())[0].buildWorldMatrix,expectedMatrix);
    await slice(slopedDeposition.transformed.deposition);
    for(let i=0;i<6;i++)await ui.locator('#undo-viewer').click();
    await sync();
    assertPose((await snapshot())[0].buildWorldMatrix,movedPose);
    await slice(slopedDeposition.affineRestored.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(slopedDeposition.restored.deposition);
    await edit('transform-x','90');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: explicit sloped Core Prepare baseline, fractional XY, oblique nonuniform affine and two-stage Undo, independent deposition, both previews, missing/conflicting flag and overlap refusal; no G-code export');
  }finally{await slopedPrepare.close();}

  // Actual Prepare UI admission remains a separate localhost opt-in. Compare
  // all three states against the independently authored multilevel session above.
  const multilevelPrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=multilevelPrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privateMultiLevelCoreSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'multilevel-core.3mf',mimeType:'model/3mf',buffer:await readFile(multilevelRepackPath)});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    // The owner must recheck flags, not trust the already-rendered controls.
    const saved=ui.url();
    for(const flag of ['missing','conflicting']){
      await ui.evaluate(flag=>{
        const url=new URL(location.href);
        if(flag==='missing')url.searchParams.delete('privateMultiLevelCoreSlice');
        else url.searchParams.set('privatePrismSlice','1');
        history.replaceState(null,'',url);
      },flag);
      await ui.locator('#lab-private-open').click();
      await waitStatus('FAILED: private session not opened.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-open')?.disabled);
      assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
      await ui.evaluate(url=>history.replaceState(null,'',url),saved);
    }
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 40 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(evidence.printApproved,false);
      assert.equal(evidence.nativeDesktopGcodeParity,false);
      assert.equal('gcode' in evidence,false);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[1],before[1]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 40 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(multilevelReport.baseline.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-150)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-90)<0.01);
    await edit('transform-x','175.5');
    await edit('transform-y','105.25');
    await sync();
    await slice(multilevelReport.edited.deposition);
    const movedPose=(await snapshot())[0].buildWorldMatrix;
    // Match the independent multilevel affine witness, not the viewer's own
    // transform. Each committed field is one Undo step.
    for(const [id,value] of [['transform-x','205'],['transform-y','135'],
      ['transform-sx','0.75'],['transform-sy','1.25'],['transform-sz','1.1'],['transform-rz','30']])
      await edit(id,value);
    await sync();
    const c=Math.sqrt(3)/2,s=0.5;
    const expectedMatrix=[0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,
      0,0,1.1,0,205-128,135-128,0,1];
    const assertPose=(actual,expected)=>{
      assert.equal(actual.length,16);
      assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<1e-5),
        'Unexpected multilevel Prepare world matrix');
    };
    assertPose((await snapshot())[0].buildWorldMatrix,expectedMatrix);
    await slice(multilevelReport.transformed.deposition);
    for(let i=0;i<6;i++)await ui.locator('#undo-viewer').click();
    await sync();
    assertPose((await snapshot())[0].buildWorldMatrix,movedPose);
    await slice(multilevelReport.affineRestored.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(multilevelReport.restored.deposition);
    await edit('transform-x','90');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: explicit multilevel Core Prepare baseline, fractional XY, oblique nonuniform affine and two-stage Undo, independent deposition, both previews, missing/conflicting flag and overlap refusal; no G-code export');
  }finally{await multilevelPrepare.close();}

  // Separate explicit isolated Prepare regression for the bounded L owner.
  const concavePrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=concavePrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privateConcaveLCoreSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'concave-l-core.3mf',mimeType:'model/3mf',buffer:await readFile(concaveRepackPath)});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    // The owner must recheck flags, not trust the already-rendered controls.
    const saved=ui.url();
    for(const flag of ['missing','conflicting','missingEngineLab']){
      await ui.evaluate(flag=>{
        const url=new URL(location.href);
        if(flag==='missing')url.searchParams.delete('privateConcaveLCoreSlice');
        else if(flag==='missingEngineLab')url.searchParams.delete('engineLab');
        else url.searchParams.set('privatePrismSlice','1');
        history.replaceState(null,'',url);
      },flag);
      await ui.locator('#lab-private-open').click();
      await waitStatus('FAILED: private session not opened.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-open')?.disabled);
      assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
      await ui.evaluate(url=>history.replaceState(null,'',url),saved);
    }
    assert.match(await ui.locator('#lab-private-reslice').innerText(),/concave L Core/);
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 40 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(evidence.printApproved,false);
      assert.equal(evidence.nativeDesktopGcodeParity,false);
      assert.equal('gcode' in evidence,false);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[1],before[1]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 40 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(concaveReport.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-150)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-90)<0.01);
    await edit('transform-x','175.5');
    await edit('transform-y','105.25');
    await sync();
    await slice(concaveReport.edited.deposition);
    const movedPose=(await snapshot())[0].buildWorldMatrix;
    // Match the independent concave L affine witness, not the viewer's own
    // transform. Each committed field is one Undo step.
    for(const [id,value] of [['transform-x','205'],['transform-y','135'],
      ['transform-sx','1.25'],['transform-sy','0.75'],['transform-sz','1.1'],['transform-rz','30']])
      await edit(id,value);
    await sync();
    const c=Math.sqrt(3)/2,s=0.5;
    const expectedMatrix=[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
      0,0,1.1,0,205-128,135-128,0,1];
    const assertPose=(actual,expected)=>{
      assert.equal(actual.length,16);
      assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<1e-5),
        'Unexpected concave L Prepare world matrix');
    };
    assertPose((await snapshot())[0].buildWorldMatrix,expectedMatrix);
    await slice(concaveReport.obliqueTransformed.deposition);
    for(let i=0;i<6;i++)await ui.locator('#undo-viewer').click();
    await sync();
    assertPose((await snapshot())[0].buildWorldMatrix,movedPose);
    await slice(concaveReport.obliqueRestored.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(concaveReport.restored.deposition);
    await edit('transform-x','90');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: explicit concave L Core Prepare baseline, fractional XY, oblique nonuniform affine and two-stage Undo, independent deposition, both previews, missing/conflicting flag and overlap refusal; no G-code export');
  }finally{await concavePrepare.close();}

  // Separate explicit isolated Prepare regression for the bounded rectangular annulus owner.
  const holePrepare=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    const ui=holePrepare;
    await ui.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1&privateRectangularHoleCoreSlice=1',{waitUntil:'domcontentloaded'});
    assert.equal(await ui.evaluate(()=>globalThis.crossOriginIsolated),true);
    await ui.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await ui.locator('#model-file').setInputFiles({name:'rectangular-hole-core.3mf',mimeType:'model/3mf',buffer:await readFile(holeRepackPath)});
    await ui.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await ui.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await ui.locator('#lab-load').click();
    await ui.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    const diagnostic=ui.locator('#lab-private-status');
    const waitStatus=message=>diagnostic.getByText(message,{exact:false}).waitFor({timeout:90000});
    const snapshot=()=>ui.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    const before=await snapshot();
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    // The owner must recheck flags, not trust the already-rendered controls.
    const saved=ui.url();
    for(const flag of ['missing','conflicting','missingEngineLab','missingEdit','missingSlice']){
      await ui.evaluate(flag=>{
        const url=new URL(location.href);
        if(flag==='missing')url.searchParams.delete('privateRectangularHoleCoreSlice');
        else if(flag==='missingEngineLab')url.searchParams.delete('engineLab');
        else if(flag==='missingEdit')url.searchParams.delete('private3mfEdit');
        else if(flag==='missingSlice')url.searchParams.delete('private3mfSlice');
        else url.searchParams.set('privatePrismSlice','1');
        history.replaceState(null,'',url);
      },flag);
      await ui.locator('#lab-private-open').click();
      await waitStatus('FAILED: private session not opened.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-open')?.disabled);
      assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
      await ui.evaluate(url=>history.replaceState(null,'',url),saved);
    }
    assert.match(await ui.locator('#lab-private-reslice').innerText(),/rectangular through-hole Core/);
    await ui.locator('#lab-private-open').click();
    await waitStatus('PASS: opened private snapshot; 64 triangles.');
    const slice=async expected=>{
      await ui.locator('#lab-private-reslice').click();
      await waitStatus('PASS: synthetic reslice;');
      const evidence=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.deepEqual(evidence.deposition,expected);
      assert.equal(evidence.printApproved,false);
      assert.equal(evidence.nativeDesktopGcodeParity,false);
      assert.equal('gcode' in evidence,false);
      assert.equal(await ui.locator('#lab-download').isVisible(),false);
      assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await ui.locator('#lab-slice').isDisabled(),true);
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),true);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),true);
    };
    const edit=async(id,value)=>{
      await ui.locator('#'+id).fill(value);
      await ui.locator('#'+id).press('Tab');
    };
    const sync=async()=>{
      assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
      assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
      assert.deepEqual((await snapshot())[1],before[1]);
      await ui.locator('#lab-private-sync').click();
      await waitStatus('PASS: edited private snapshot; 64 triangles.');
      await ui.waitForFunction(()=>!document.querySelector('#lab-private-sync')?.disabled);
    };
    await slice(holeReport.deposition);
    await ui.locator('#object-tree [data-object-id]').nth(0).click();
    assert.ok(Math.abs(Number(await ui.locator('#transform-x').inputValue())-150)<0.01);
    assert.ok(Math.abs(Number(await ui.locator('#transform-y').inputValue())-90)<0.01);
    await edit('transform-x','175.5');
    await edit('transform-y','105.25');
    await sync();
    await slice(holeReport.edited.deposition);
    const movedPose=(await snapshot())[0].buildWorldMatrix;
    // Match the independent rectangular through-hole affine witness, not the viewer's own
    // transform. Each committed field is one Undo step.
    for(const [id,value] of [['transform-x','205'],['transform-y','135'],
      ['transform-sx','1.25'],['transform-sy','0.75'],['transform-sz','1.1'],['transform-rz','30']])
      await edit(id,value);
    await sync();
    const c=Math.sqrt(3)/2,s=0.5;
    const expectedMatrix=[1.25*c,1.25*s,0,0,-0.75*s,0.75*c,0,0,
      0,0,1.1,0,205-128,135-128,0,1];
    const assertPose=(actual,expected)=>{
      assert.equal(actual.length,16);
      assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<1e-5),
        'Unexpected rectangular through-hole Prepare world matrix');
    };
    assertPose((await snapshot())[0].buildWorldMatrix,expectedMatrix);
    await slice(holeReport.obliqueTransformed.deposition);
    for(let i=0;i<6;i++)await ui.locator('#undo-viewer').click();
    await sync();
    assertPose((await snapshot())[0].buildWorldMatrix,movedPose);
    await slice(holeReport.obliqueRestored.deposition);
    await ui.locator('#undo-viewer').click();
    await ui.locator('#undo-viewer').click();
    await sync();
    assert.ok((await snapshot())[0].buildWorldMatrix.every((v,i)=>Math.abs(v-before[0].buildWorldMatrix[i])<1e-5));
    await slice(holeReport.restored.deposition);
    await edit('transform-x','90');
    await ui.locator('#lab-private-sync').click();
    await waitStatus('FAILED: private session closed; viewport was not changed.');
    assert.equal(await ui.locator('#lab-private-reslice').isDisabled(),true);
    assert.equal(await ui.locator('.gcode-layer-preview').isVisible(),false);
    assert.equal(await ui.locator('.gcode-3d-preview').isVisible(),false);
    assert.equal(await ui.locator('#lab-download').getAttribute('href'),null);
    console.log('PASS: explicit rectangular through-hole Core Prepare baseline, fractional XY, oblique nonuniform affine and two-stage Undo, independent deposition, both previews, missing/conflicting flag and overlap refusal; no G-code export');
  }finally{await holePrepare.close();}

  const reslicePage=await browser.newPage({viewport:{width:1440,height:900}});
  try{
    await reslicePage.goto(base+'?engineLab=1&private3mfEdit=1&private3mfSlice=1',{waitUntil:'domcontentloaded'});
    await reslicePage.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    await reslicePage.locator('#model-file').setInputFiles({name:'fixture.3mf',mimeType:'model/3mf',buffer:storedFixture});
    await reslicePage.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
      await reslicePage.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile(artifactDir+'/'+name)});
    await reslicePage.locator('#lab-load').click();
    await reslicePage.locator('#lab-status').getByText('Ready: OrcaSlicer 2.5.0').waitFor({timeout:90000});
    await reslicePage.locator('#lab-private-open').click();
    const diagnostic=reslicePage.locator('#lab-private-status');
    await diagnostic.getByText('PASS: opened private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    const planar=reslicePage.locator('.gcode-layer-preview');
    const spatial=reslicePage.locator('.gcode-3d-preview');
    const assertPreviewCleared=async()=>{
      assert.equal(await planar.isVisible(),false);
      assert.equal(await spatial.isVisible(),false);
      assert.equal(await reslicePage.locator('#lab-3d-canvas').getAttribute('data-segment-count'),'0');
    };
    const reslice=async()=>{
      await reslicePage.locator('#lab-private-reslice').click();
      await diagnostic.getByText('PASS: synthetic reslice;',{exact:false}).waitFor({timeout:90000});
      const result=JSON.parse((await diagnostic.innerText()).split('PASS: synthetic reslice; ')[1]);
      assert.equal(result.printApproved,false);
      assert.equal(await reslicePage.locator('#lab-download').isVisible(),false);
      assert.equal(await reslicePage.locator('#lab-download').getAttribute('href'),null);
      assert.equal(await planar.isVisible(),true);
      assert.equal(await spatial.isVisible(),true);
      assert.ok(Number(await reslicePage.locator('#lab-3d-canvas').getAttribute('data-segment-count'))>=result.extrusionSegments);
      const range=reslicePage.locator('#lab-layer-range');
      const layer=await range.evaluate(el=>{
        el.value=String(Math.floor(Number(el.max)/2));
        el.dispatchEvent(new Event('input',{bubbles:true}));
        return el.value;
      });
      assert.equal(await reslicePage.locator('#lab-3d-layer-range').inputValue(),layer);
      assert.ok(Number(await reslicePage.locator('#lab-toolpath-canvas').getAttribute('data-segment-count'))>0);
      assert.ok(Number(await reslicePage.locator('#lab-3d-canvas').getAttribute('data-visible-segments'))>0);
      return result;
    };
    const initial=await reslice();
    await reslicePage.locator('#lab-private-auto').check();
    await reslicePage.locator('#object-tree [data-object-id]').nth(1).click();
    await reslicePage.locator('#transform-x').fill('180');
    await reslicePage.locator('#transform-x').press('Tab');
    await diagnostic.getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await assertPreviewCleared();
    const moved=await reslice();
    const {requireEditedCubeToolpathShift}=await import('./diagnose-edited-3mf-toolpaths.mjs');
    requireEditedCubeToolpathShift(initial,moved);
    await reslicePage.locator('#undo-viewer').click();
    await diagnostic.getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await assertPreviewCleared();
    const restored=await reslice();
    for(const key of ['regions','regionLayers','regionZSpanMm'])assert.deepEqual(restored[key],initial[key]);
    // Scale at the actual Core build anchor, not the native mesh center.
    await reslicePage.locator('#transform-sx').fill('0.5');
    await reslicePage.locator('#transform-sx').press('Tab');
    await diagnostic.getByText('PASS: edited private snapshot; 24 triangles.',{exact:false}).waitFor({timeout:90000});
    await assertPreviewCleared();
    const scaled=await reslice();
    assert.equal(scaled.targetPose,'half-x');
    assert.equal(initial.widths.unexpectedInteriorSegments,0);
    assert.equal(moved.widths.unexpectedInteriorSegments,0);
    assert.equal(restored.widths.unexpectedInteriorSegments,0);
    assert.equal(scaled.widths.unexpectedInteriorSegments,0);
    assert.ok(scaled.widths.target.edgeMatchedLayers>=3);
    assert.ok(scaled.widths.target.boundsMm.every((v,i)=>Math.abs(v-[150,160,90,110][i])<=1));
    assert.deepEqual(scaled.widths.sibling,initial.widths.sibling);
    // Apply two additional actual UI commits. Rotate the asymmetric local
    // half-X shape around the new Core anchor, not the native mesh center.
    // The same PASS text is reused for each automatic commit. Observe the
    // actual viewer commit event and wait for the owner to become idle before
    // issuing another edit; never accept a stale PASS or hide a closed owner.
    await reslicePage.evaluate(()=>{
      globalThis.__testExactFixtureCommits=0;
      document.addEventListener('layer-private-viewer-commit',()=>{
        globalThis.__testExactFixtureCommits++;
      });
    });
    let expectedCommits=0;
    const edited=async()=>{
      expectedCommits++;
      const state=await reslicePage.waitForFunction(expected=>{
        const status=document.querySelector('#lab-private-status')?.textContent??'';
        const commits=globalThis.__testExactFixtureCommits;
        const idle=document.querySelector('#lab-private-sync')?.disabled===false;
        const auto=document.querySelector('#lab-private-auto')?.checked===true;
        if(status.startsWith('FAILED:'))return {outcome:'closed',commits,auto};
        if(commits>expected)return {outcome:'extra-commit',commits,auto};
        if(idle&&commits===expected&&status.startsWith('PASS: edited private snapshot; 24 triangles.'))
          return {outcome:'edited',commits,auto};
        if(idle&&commits===expected&&status.startsWith('PASS: unchanged private snapshot;'))
          return {outcome:'unchanged',commits,auto};
        return false;
      },expectedCommits,{timeout:90000}).then(h=>h.jsonValue()).catch(async error=>{
        const state=await reslicePage.evaluate(()=>({
          commits:globalThis.__testExactFixtureCommits,
          auto:document.querySelector('#lab-private-auto')?.checked===true,
          idle:document.querySelector('#lab-private-sync')?.disabled===false,
          status:(document.querySelector('#lab-private-status')?.textContent??'').split(';')[0].slice(0,100)
        }));
        throw new Error('Exact-fixture automatic edit did not settle: '+JSON.stringify({expectedCommits,...state}),{cause:error});
      });
      assert.deepEqual(state,{outcome:'edited',commits:expectedCommits,auto:true});
    };
    // New approved translation of the half-scale object. Its footprint
    // comes from source corners, with an independent numeric CI oracle.
    await reslicePage.locator('#transform-x').fill('180');
    await reslicePage.locator('#transform-x').press('Tab');
    await edited();
    await assertPreviewCleared();
    const movedHalf=await reslice();
    assert.equal(movedHalf.targetPose,'moved-half-x');
    assert.equal(movedHalf.widths.unexpectedInteriorSegments,0);
    assert.ok(movedHalf.widths.target.boundsMm.every((v,i)=>Math.abs(v-[180,190,90,110][i])<=1));
    assert.deepEqual(movedHalf.widths.sibling,initial.widths.sibling);
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const movedHalfRestored=await reslice();
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(movedHalfRestored[key],scaled[key]);
    // Non-axis-aligned pose: independently expected footprint is a 10 mm
    // square rotated 30 degrees at the Core anchor (160,90,0).
    for(const [id,value] of [['transform-sy','0.5'],['transform-x','160'],['transform-rz','30']]){
      await reslicePage.locator('#'+id).fill(value);
      await reslicePage.locator('#'+id).press('Tab');
      await edited();
    }
    await assertPreviewCleared();
    const oblique=await reslice();
    assert.equal(oblique.targetPose,'oblique-half-xy');
    assert.equal(oblique.widths.unexpectedInteriorSegments,0);
    assert.ok(oblique.widths.target.edgeMatchedLayers>=3);
    assert.ok(oblique.widths.target.boundsMm.every((v,i)=>Math.abs(v-[155,168.660254,90,103.660254][i])<=1));
    assert.deepEqual(oblique.widths.sibling,initial.widths.sibling);
    for(let i=0;i<3;i++){
      await reslicePage.locator('#undo-viewer').click();
      await edited();
    }
    await assertPreviewCleared();
    const obliqueRestored=await reslice();
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(obliqueRestored[key],scaled[key]);
    await reslicePage.locator('#transform-x').fill('170');
    await reslicePage.locator('#transform-x').press('Tab');
    await edited();
    await reslicePage.locator('#transform-rz').fill('90');
    await reslicePage.locator('#transform-rz').press('Tab');
    await edited();
    await assertPreviewCleared();
    const quarter=await reslice();
    assert.equal(quarter.targetPose,'quarter-half-x');
    assert.equal(quarter.widths.unexpectedInteriorSegments,0);
    assert.ok(quarter.widths.target.edgeMatchedLayers>=3);
    assert.ok(quarter.widths.target.boundsMm.every((v,i)=>Math.abs(v-[150,170,90,100][i])<=1));
    assert.deepEqual(quarter.widths.sibling,initial.widths.sibling);
    // Undo rotation and anchor translation; the original half-scale
    // geometry and deposited evidence must be recovered in the same session.
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const quarterRestored=await reslice();
    assert.equal(quarterRestored.targetPose,'half-x');
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(quarterRestored[key],scaled[key]);
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const scaleRestored=await reslice();
    assert.equal(scaleRestored.targetPose,'baseline');
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(scaleRestored[key],initial[key]);
    // Z-only edit leaves the XY footprint unchanged. Check actual deposited
    // upper and lower witnesses for both builds, not just geometry readback.
    await reslicePage.locator('#transform-sz').fill('0.5');
    await reslicePage.locator('#transform-sz').press('Tab');
    await edited();
    await assertPreviewCleared();
    const halfZ=await reslice();
    assert.equal(halfZ.targetPose,'half-z');
    assert.equal(halfZ.widths.unexpectedInteriorSegments,0);
    assert.ok(halfZ.vertical.target.boundsMm[0]<=1.5);
    assert.ok(Math.abs(halfZ.vertical.target.boundsMm[1]-10)<=0.6);
    assert.ok(Math.abs(halfZ.vertical.sibling.boundsMm[1]-20)<=0.6);
    for(const r of Object.values(halfZ.vertical))assert.ok(r.maxLayerGapMm>0&&r.maxLayerGapMm<=0.202);
    assert.deepEqual(halfZ.widths.sibling,initial.widths.sibling);
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const halfZRestored=await reslice();
    assert.equal(halfZRestored.targetPose,'baseline');
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(halfZRestored[key],initial[key]);
    // First non-enumerated XY translation of the exact source fixture.
    for(const [id,value] of [['transform-x','165'],['transform-y','125']]){
      await reslicePage.waitForFunction(()=>document.querySelector('#lab-private-sync')?.disabled===false);
      assert.equal(await reslicePage.locator('#lab-private-auto').isChecked(),true);
      const field=reslicePage.locator('#'+id);
      assert.notEqual(Number(await field.inputValue()),Number(value),'Expected an actual '+id+' change');
      await field.fill(value);
      await field.press('Tab');
      await edited();
      assert.equal(Number(await field.inputValue()),Number(value));
    }
    await assertPreviewCleared();
    const translated=await reslice();
    assert.equal(translated.targetPose,'translated:165:125');
    assert.equal(translated.legacyRegionsApplicable,false);
    assert.ok(translated.widths.target.boundsMm.every((v,i)=>Math.abs(v-[165,185,125,145][i])<=1));
    assert.deepEqual(translated.widths.sibling,initial.widths.sibling);
    for(const r of Object.values(translated.vertical))assert.ok(r.maxLayerGapMm>0&&r.maxLayerGapMm<=0.202);
    // Compose the new XY anchor with the existing local half-X edit.
    await reslicePage.locator('#transform-sx').fill('0.5');
    await reslicePage.locator('#transform-sx').press('Tab');
    await edited();
    await assertPreviewCleared();
    const translatedHalf=await reslice();
    assert.equal(translatedHalf.targetPose,'translated-half-x:165:125');
    assert.equal(translatedHalf.legacyRegionsApplicable,false);
    assert.ok(translatedHalf.widths.target.boundsMm.every((v,i)=>Math.abs(v-[165,175,125,145][i])<=1));
    assert.deepEqual(translatedHalf.widths.sibling,initial.widths.sibling);
    for(const r of Object.values(translatedHalf.vertical))assert.ok(r.maxLayerGapMm>0&&r.maxLayerGapMm<=0.202);
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const translatedHalfRestored=await reslice();
    assert.equal(translatedHalfRestored.targetPose,translated.targetPose);
    for(const key of ['widths','vertical'])assert.deepEqual(translatedHalfRestored[key],translated[key]);
    // A non-enumerated nonuniform XYZ edit, including expansion on Y.
    for(const [id,value] of [['transform-sx','0.75'],['transform-sy','1.25'],['transform-sz','0.5']]){
      await reslicePage.locator('#'+id).fill(value);
      await reslicePage.locator('#'+id).press('Tab');
      await edited();
    }
    await assertPreviewCleared();
    const generalScaled=await reslice();
    assert.equal(generalScaled.targetPose,'scaled:165:125:3:5:2');
    assert.equal(generalScaled.legacyRegionsApplicable,false);
    assert.ok(generalScaled.widths.target.boundsMm.every((v,i)=>Math.abs(v-[165,180,125,150][i])<=1));
    assert.deepEqual(generalScaled.widths.sibling,initial.widths.sibling);
    assert.ok(Math.abs(generalScaled.vertical.target.boundsMm[1]-10)<=0.6);
    assert.ok(Math.abs(generalScaled.vertical.sibling.boundsMm[1]-20)<=0.6);
    for(const r of Object.values(generalScaled.vertical))assert.ok(r.maxLayerGapMm>0&&r.maxLayerGapMm<=0.202);
    // Compose an oblique Z rotation with the preceding nonuniform XYZ scale.
    await reslicePage.locator('#transform-rz').fill('30');
    await reslicePage.locator('#transform-rz').press('Tab');
    await edited();
    await assertPreviewCleared();
    const generalRotated=await reslice();
    assert.equal(generalRotated.targetPose,'rotated:165:125:3:5:2:1');
    assert.equal(generalRotated.legacyRegionsApplicable,false);
    assert.equal(generalRotated.widths.unexpectedInteriorSegments,0);
    assert.ok(generalRotated.widths.target.boundsMm.every((v,i)=>Math.abs(v-[152.5,177.990381,125,154.150635][i])<=1));
    assert.deepEqual(generalRotated.widths.sibling,initial.widths.sibling);
    assert.ok(Math.abs(generalRotated.vertical.target.boundsMm[1]-10)<=0.6);
    assert.ok(Math.abs(generalRotated.vertical.sibling.boundsMm[1]-20)<=0.6);
    for(const r of Object.values(generalRotated.vertical))assert.ok(r.maxLayerGapMm>0&&r.maxLayerGapMm<=0.202);
    await reslicePage.locator('#undo-viewer').click();
    await edited();
    await assertPreviewCleared();
    const generalRotationRestored=await reslice();
    assert.equal(generalRotationRestored.targetPose,generalScaled.targetPose);
    for(const key of ['widths','vertical'])assert.deepEqual(generalRotationRestored[key],generalScaled[key]);
    for(let i=0;i<3;i++){await reslicePage.locator('#undo-viewer').click();await edited();}
    await assertPreviewCleared();
    const generalRestored=await reslice();
    assert.equal(generalRestored.targetPose,translated.targetPose);
    for(const key of ['widths','vertical'])assert.deepEqual(generalRestored[key],translated[key]);
    for(let i=0;i<2;i++){await reslicePage.locator('#undo-viewer').click();await edited();}
    await assertPreviewCleared();
    const translatedRestored=await reslice();
    assert.equal(translatedRestored.targetPose,'baseline');
    for(const key of ['regions','regionLayers','regionZSpanMm','widths'])assert.deepEqual(translatedRestored[key],initial[key]);
    await reslicePage.locator('#lab-private-auto').uncheck();
    await reslicePage.locator('#transform-x').fill('180');
    await reslicePage.locator('#transform-x').press('Tab');
    await reslicePage.locator('#lab-private-reslice').click();
    await diagnostic.getByText('FAILED: private session closed; viewport was not changed.').waitFor({timeout:90000});
    assert.equal(await reslicePage.locator('#lab-private-reslice').isDisabled(),true);
    await assertPreviewCleared();
    console.log('PASS: actual Prepare exact-fixture reslice, anchored half-X scale and Undo deposition, 2D/3D paths, linked layer control, invalidation and dirty refusal; no G-code export');
    await writeFile('parity-output/private-prepare-synthetic-reslice.json',JSON.stringify({initial,moved,restored,scaled,movedHalf,movedHalfRestored,oblique,obliqueRestored,quarter,quarterRestored,scaleRestored,halfZ,halfZRestored,translated,translatedHalf,translatedHalfRestored,generalScaled,generalRotated,generalRotationRestored,generalRestored,translatedRestored},null,2)+'\n');
  }finally{await reslicePage.close();}
} finally {
  await browser.close();
}
