// Isolated acceptance: official native v2.5.0 CLI project -> WASM.
// The fixture and full profiles are generated on this runner only.
// The translated mode edits offline; private-edit probes the existing test-only
// C ABI manifest mutation, not persistent Slic3r::Model or metadata preservation.
// No G-code generation, printing, or production engine activation.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {auditNative3mfWorldFacetGroups,auditNative3mfWorldFacetWinding}
  from './audit-native-3mf-world-facets.mjs';

const args=process.argv.slice(2);
const rotationCases={x:['x',30],y:['y',-30],
  'x-negative':['x',-15.5],'y-positive':['y',15.5],z:['z',30]};
const rotationKey=args[0]?.match(/^--(?:browser-)?rotate-(.+)$/)?.[1];
const browserRotation=args[0]?.startsWith('--browser-rotate-')===true;
const rotation=Object.hasOwn(rotationCases,rotationKey)?rotationCases[rotationKey]:null;
const browserScale=args[0]==='--browser-scale';
const browserComposite=args[0]==='--browser-composite';
const scaleFactors=(browserScale||browserComposite)?[1.25,0.8,1.1]:null;
const translated=args[0]==='--translated';
const privateEdit=args[0]==='--private-edit';
const rotated=rotation!==null;
const validRotation=rotated&&(browserRotation||['x','y'].includes(rotationKey));
assert.ok(args.length===0||(args.length===1&&(translated||privateEdit||validRotation||browserScale||browserComposite)));
const variant=rotated?'rotated-'+rotationKey:browserScale?'scaled':browserComposite?'composite':translated?'translated':null;
const source=await readFile('native-cli-output/'+
  (variant&&!browserRotation&&!browserScale&&!browserComposite?`native-v250-project-${variant}.3mf`:'native-v250-project.3mf'));
assert.ok(source.length>300 && source.length<=4_000_000);
assert.equal(source.readUInt32LE(0),0x04034b50);
const baselineGroups=JSON.parse(await readFile('native-cli-output/native-world-facets.json','utf8'));
assert.deepEqual(baselineGroups.map(group=>group.length),[12,12]);
// Independent oracle: translate only the first original world-facet group.
// Do not derive the expected geometry from the edited archive or the WASM.
const delta=[12,-7,0];
// Private edit selects the left-hand fixture by its native X anchor, not
// manifest enumeration order. The independent Core world geometry oracle
// chooses the left-hand build by bounds; a wrong association fails the test.
const ranges=baselineGroups.map(group=>{
  const xs=group.flat().map(vertex=>vertex[0]);
  return {min:Math.min(...xs),max:Math.max(...xs)};
});
const left=ranges[0].min<ranges[1].min?0:1;
if(privateEdit)assert.ok(ranges[left].max+delta[0]<ranges[1-left].min,
  'Private fixture must remain spatially separable after translation');
const editedIndex=privateEdit?left:0;
// The pivot is taken from the ORIGINAL native Core build XML in CI,
// not from the candidate. Apply an independent Cartesian rotation to
// original world facets, rather than reusing the editor's matrix composer.
const pivot=(rotated||browserScale||browserComposite)?JSON.parse(await readFile('native-cli-output/native-first-build-pivot.json','utf8')):null;
if(rotated||browserScale||browserComposite)assert.ok(Array.isArray(pivot)&&pivot.length===3&&pivot.every(Number.isFinite));
function expectedVertex(vertex,index){
  if(index!==editedIndex)return vertex;
  if(browserComposite){
    const [x,y,z]=vertex.map((v,i)=>(v-pivot[i])*scaleFactors[i]);
    const a=15.5*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
    return [c*x-s*y,s*x+c*y,z].map((v,i)=>v+pivot[i]+delta[i]);
  }
  if(browserScale)return vertex.map((v,i)=>pivot[i]+(v-pivot[i])*scaleFactors[i]);
  if(rotated){
    const [x,y,z]=vertex.map((v,i)=>v-pivot[i]);
    const [axis,degrees]=rotation;
    const c=Math.cos(degrees*Math.PI/180),s=Math.sin(degrees*Math.PI/180);
    // Independent Cartesian basis rotation of original world vertices.
    const local=axis==='x'?[x,c*y-s*z,s*y+c*z]:
      axis==='y'?[c*x+s*z,y,-s*x+c*z]:[c*x-s*y,s*x+c*y,z];
    return local.map((v,i)=>v+pivot[i]);
  }
  return vertex.map((v,i)=>v+((translated||privateEdit)?delta[i]:0));
}
const groups=baselineGroups.map((group,index)=>group.map(facet=>
  facet.map(vertex=>expectedVertex(vertex,index))));
if(rotated||browserScale||browserComposite){
  assert.ok(groups[0].some((f,i)=>f.some((v,j)=>v.some((n,k)=>
    Math.abs(n-baselineGroups[0][i][j][k])>0.05))),'Edit must change world facets');
}
const browser=await chromium.launch({channel:'chrome',headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage();
  const response=await page.goto('http://127.0.0.1:8766/engine-probe.html',
    {waitUntil:'domcontentloaded'});
  assert.equal(response?.status(),200);
  assert.equal(await page.evaluate(()=>crossOriginIsolated),true);
  for(const [selector,name,mimeType] of [
    ['#engine-js','slicer-mt.js','text/javascript'],
    ['#engine-wasm','slicer-mt.wasm','application/wasm']
  ]) {
    await page.locator(selector).setInputFiles({
      name,mimeType,buffer:await readFile('engine-test-artifacts/'+name)
    });
  }
  await page.locator('#probe').click();
  await page.waitForFunction(()=>{
    const message=document.querySelector('#probe-output')?.textContent??'';
    return message.includes('"family": "OrcaSlicer"')||message.startsWith('FAILED:');
  },null,{timeout:90000});
  const capability=JSON.parse(await page.locator('#probe-output').innerText());
  assert.equal(capability.engine.family,'OrcaSlicer');
  assert.equal(capability.engine.version,'2.5.0');
  assert.equal(capability.api.version,'0.7.0');
  // Keep geometry conversion and untouched archive preservation independent.
  const result=await page.evaluate(async ({encoded,privateEdit,delta,editedIndex,browserRotation,rotation,browserScale,browserComposite,scaleFactors})=>{
    let source=new Uint8Array(encoded);
    if(browserRotation){
      const {preserveNativeSourceRotation}=await import('./scripts/preserve-native-source-translation.mjs');
      const options={index:editedIndex,axis:rotation[0],degrees:rotation[1],optIn:true};
      for(const invalid of [{...options,optIn:false},{...options,degrees:0},
        {...options,degrees:0.999},{...options,degrees:-0.999},
        {...options,degrees:30.001},{...options,degrees:-30.001},
        {...options,degrees:NaN},{...options,degrees:Infinity},{...options,degrees:'15'},
        {...options,axis:'w'},{...options,index:2}]){
        let refused=false;
        try{await preserveNativeSourceRotation(source,invalid);}catch(_){refused=true;}
        if(!refused)throw new Error('Unsafe browser rotation accepted');
      }
      source=await preserveNativeSourceRotation(source,options);
    }
    if(browserScale){
      const {preserveNativeSourceScale}=await import('./scripts/preserve-native-source-translation.mjs');
      const options={index:editedIndex,factors:scaleFactors,optIn:true};
      for(const invalid of [{...options,optIn:false},{...options,index:2},
        {...options,factors:[1,1,1]},{...options,factors:[0.749,1,1]},
        {...options,factors:[1,1.251,1]},{...options,factors:[-1,1,1]},
        {...options,factors:[NaN,1,1]},{...options,factors:[1,Infinity,1]},
        {...options,factors:['1.1',1,1]},{...options,factors:[1,1]},
        {...options,factors:[1,,1]},{...options,factors:null}]){
        let refused=false;
        try{await preserveNativeSourceScale(source,invalid);}catch(_){refused=true;}
        if(!refused)throw new Error('Unsafe browser scaling accepted');
      }
      source=await preserveNativeSourceScale(source,options);
    }
    if(browserComposite){
      const {preserveNativeSourceComposite,scaleMainXml,rotateMainXml,translateMainXml}=await import('./scripts/preserve-native-source-translation.mjs');
      const {unzipSync}=await import('./node_modules/fflate/esm/browser.js');
      const options={index:editedIndex,factors:scaleFactors,axis:'z',degrees:15.5,delta,optIn:true};
      const baseline=source.slice();
      for(const invalid of [{...options,optIn:false},{...options,index:2},
        {...options,factors:[1,0,1]},{...options,degrees:31},
        {...options,axis:'w'},{...options,factors:[1,1,1],degrees:0,delta:[0,0,0]},
        {...options,delta:[1,,1]},{...options,delta:[1,NaN,1]},
        {...options,delta:[1001,0,0]},{...options,factors:[1,,1]},
        {...options,degrees:0.5},{...options,degrees:'0'},
        {...options,axis:'w',degrees:0},{...options,delta:undefined}]){
        let refused=false;
        try{await preserveNativeSourceComposite(source,invalid);}catch(_){refused=true;}
        if(!refused)throw new Error('Unsafe browser composite accepted');
      }
      // Exercise every nonempty subset against the previously accepted
      // individual lexical operations, preserving all sibling member bytes.
      const members=unzipSync(source),main='3D/3dmodel.model';
      const original=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(members[main]);
      for(let mask=1;mask<8;mask++){
        const request={...options,factors:mask&1?options.factors:[1,1,1],
          degrees:mask&2?options.degrees:0,delta:mask&4?options.delta:[0,0,0]};
        let expected=original;
        if(mask&1)expected=scaleMainXml(expected,editedIndex,options.factors);
        if(mask&2)expected=rotateMainXml(expected,editedIndex,options.axis,options.degrees);
        if(mask&4)expected=translateMainXml(expected,editedIndex,options.delta);
        const actual=unzipSync(await preserveNativeSourceComposite(source,request));
        if(Object.keys(actual).length!==Object.keys(members).length)
          throw new Error('Composite subset changed member count');
        for(const [name,bytes] of Object.entries(members)){
          const want=name===main?new TextEncoder().encode(expected):bytes;
          const got=actual[name];
          if(!got||got.length!==want.length||!got.every((v,i)=>v===want[i]))
            throw new Error('Composite subset differs from individual edits');
        }
      }
      console.log('PASS: seven nonempty browser composite operation subsets');
      const edited=await preserveNativeSourceComposite(source,options);
      if(source.length!==baseline.length||!source.every((v,i)=>v===baseline[i]))
        throw new Error('Composite mutated original source');
      source=edited;
    }
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    if(!crossOriginIsolated||!engine?.createSession||!engine?.threeMfToStl)
      throw new Error('Isolated diagnostic engine unavailable');
    const session=await engine.createSession();
    try {
      await session.initProfile('project.3mf',source);
      let manifest=await session.getManifest();
      const exported=await session.export('project.3mf',{
        schemaVersion:'0.7.0',preservation:'require',includeSliceArtifacts:false
      });
      const preserved=await session.getAsset(exported.asset.id);
      const untouchedByteIdentical=preserved instanceof Uint8Array &&
        preserved.length===source.length && preserved.every((value,i)=>value===source[i]);
      if(!untouchedByteIdentical)throw new Error('Untouched source bytes changed');
      let geometrySource=source, strictRejected=false, manifestOnlyTargetChanged=false;
      let sourcePreservingArchive=null,sourcePreservingStl=null;
      if(privateEdit){
        if(manifest.instances?.length!==2||manifest.objects?.length!==2||manifest.meshes?.length!==2)
          throw new Error('Unexpected private edit fixture hierarchy');
        const before=manifest;
        const ordered=[...before.instances].sort((a,b)=>a.transform.matrix[3]-b.transform.matrix[3]);
        if(!ordered.every(i=>typeof i.id==='string'&&i.transform.matrix.length===16&&i.transform.matrix.every(Number.isFinite))||
            ordered[0].id===ordered[1].id||ordered[1].transform.matrix[3]-ordered[0].transform.matrix[3]<=20)
          throw new Error('Native fixture X-anchor selection is ambiguous');
        const target=ordered[0];
        const changed=[...target.transform.matrix];
        for(let axis=0;axis<3;axis++)changed[3+4*axis]+=delta[axis];
        const mod=session.binding?.module,handle=session.live?.();
        if(!handle||typeof mod?._orcawasm_project_edit_instance_transform!=='function'||
            typeof mod._malloc!=='function'||!mod.HEAPU8||typeof mod._free!=='function')
          throw new Error('Private test-only transform ABI unavailable');
        const request=new TextEncoder().encode(JSON.stringify({instanceId:target.id,matrix:changed}));
        const pointer=mod._malloc(request.length);
        if(!pointer)throw new Error('Private transform allocation failed');
        try {
          mod.HEAPU8.set(request,pointer);
          if(mod._orcawasm_project_edit_instance_transform(handle,pointer,request.length)!==0)
            throw new Error('Private official-project transform failed');
        } finally {mod._free(pointer);}
        const expected=JSON.parse(JSON.stringify(before));
        expected.instances.find(i=>i.id===target.id).transform.matrix=changed;
        manifestOnlyTargetChanged=JSON.stringify(await session.getManifest())===JSON.stringify(expected);
        if(!manifestOnlyTargetChanged)throw new Error('Private transform changed unrelated manifest fields');
        const {preserveNativeSourceTranslation}=await import('./scripts/preserve-native-source-translation.mjs');
        const observed=(await session.getManifest()).instances.find(i=>i.id===target.id).transform.matrix;
        const options={index:editedIndex,before:target.transform.matrix,after:observed,optIn:true};
        // Invalid/non-translation requests and absent explicit opt-in must fail.
        for(const invalid of [{...options,optIn:false},{...options,after:options.before},
          {...options,after:options.after.map((v,i)=>i===0?v+1:v)}]){
          let refused=false;
          try {await preserveNativeSourceTranslation(source,invalid);}catch(_){refused=true;}
          if(!refused)throw new Error('Unsafe source-preserving translation accepted');
        }
        sourcePreservingArchive=await preserveNativeSourceTranslation(source,options);
        const preservingSession=await engine.createSession();
        try {
          await preservingSession.initProfile('project.3mf',sourcePreservingArchive);
          const m=await preservingSession.getManifest();
          if(m.objects?.length!==2||m.meshes?.length!==2||m.instances?.length!==2||m.plates?.length!==1)
            throw new Error('Source-preserving project reimport changed hierarchy');
        }finally{await preservingSession.dispose();}
        sourcePreservingStl=await engine.threeMfToStl(sourcePreservingArchive);
        if(!(sourcePreservingStl instanceof Uint8Array)||sourcePreservingStl.length!==84+50*24)
          throw new Error('Expected source-preserving 24-face STL');
        try {await session.export('project.3mf',{
          schemaVersion:'0.7.0',preservation:'require',includeSliceArtifacts:false
        });}catch(_){strictRejected=true;}
        if(!strictRejected)throw new Error('UNSAFE: private edit accepted strict preservation');
        const best=await session.export('project.3mf',{
          schemaVersion:'0.7.0',preservation:'best-effort',includeSliceArtifacts:false
        });
        geometrySource=await session.getAsset(best.asset.id);
        if(!(geometrySource instanceof Uint8Array)||geometrySource.length<300||geometrySource.length>4_000_000||
            geometrySource[0]!==0x50||geometrySource[1]!==0x4b)
          throw new Error('Invalid best-effort edited project ZIP');
        const reopened=await engine.createSession();
        try {
          await reopened.initProfile('project.3mf',geometrySource);
          manifest=await reopened.getManifest();
          if(manifest.objects?.length!==2||manifest.meshes?.length!==2||manifest.instances?.length!==2||manifest.plates?.length!==1)
            throw new Error('Best-effort official project reimport changed fixture hierarchy');
        } finally {await reopened.dispose();}
      }
      const stl=await engine.threeMfToStl(geometrySource);
      if(!(stl instanceof Uint8Array)||stl.length!==84+50*24)
        throw new Error('Expected bounded 24-face binary STL');
      return {stl:Array.from(stl),manifest:{
        schemaVersion:manifest?.schemaVersion,
        objects:manifest?.objects?.length,
        meshes:manifest?.meshes?.length,
        instances:manifest?.instances?.length,
        plates:manifest?.plates?.length
      },untouchedByteIdentical,strictRejected,manifestOnlyTargetChanged,
        privateEditedArchive:privateEdit?Array.from(geometrySource):null,
        sourcePreservingArchive:privateEdit?Array.from(sourcePreservingArchive):null,
        sourcePreservingStl:privateEdit?Array.from(sourcePreservingStl):null,
        browserEditedArchive:(browserRotation||browserScale||browserComposite)?Array.from(source):null};
    } finally { await session.dispose(); }
  },{encoded:Array.from(source),privateEdit,delta,editedIndex,browserRotation,rotation,browserScale,browserComposite,scaleFactors});
  const stl=new Uint8Array(result.stl);
  const geometry=auditNative3mfWorldFacetGroups(stl,groups,0.05);
  const winding=auditNative3mfWorldFacetWinding(stl,groups.flat(),0.05);
  console.log('NATIVE_CLI_TO_WASM_3MF '+JSON.stringify({
    fixture:privateEdit?'private-left-build-translation':variant?((browserRotation||browserScale||browserComposite)?'browser-first-build-':'offline-first-build-')+variant:'untouched-native',
    sourceSha256:createHash('sha256').update(source).digest('hex'),
    manifest:result.manifest,geometry,winding,
    untouchedByteIdentical:result.untouchedByteIdentical,
    ...(privateEdit?{strictPreservationRejected:result.strictRejected,
      manifestOnlyTargetChanged:result.manifestOnlyTargetChanged,
      preservation:'best-effort',persistentNativeModelMutation:false}: {})
  }));
  assert.deepEqual(geometry,{partition:'separable',comparedBuilds:2,comparedTriangles:24});
  assert.equal(result.manifest.schemaVersion,'0.7.0');
  assert.equal(result.manifest.instances,2);
  if(rotated||browserScale||browserComposite){
    assert.equal(result.manifest.objects,2);
    assert.equal(result.manifest.meshes,2);
    assert.equal(result.manifest.plates,1);
  }
  assert.deepEqual(winding,{winding:'consistent',comparedTriangles:24});
  assert.equal(result.untouchedByteIdentical,true);
  if(browserRotation||browserScale||browserComposite){
    const archive=Buffer.from(result.browserEditedArchive);
    assert.ok(archive.length>300&&archive.length<=4_000_000);
    await writeFile(`native-cli-output/browser-source-${variant}.3mf`,archive,{flag:'wx'});
    console.log('PASS: browser source-preserving '+variant+' and isolated WASM world geometry');
  }
  if(privateEdit){
    assert.equal(result.strictRejected,true);
    assert.equal(result.manifestOnlyTargetChanged,true);
    // CI-generated synthetic project only; pass the exact audited bytes to
    // the official desktop CLI in this disposable runner. Never publish it.
    const preservingStl=new Uint8Array(result.sourcePreservingStl);
    assert.deepEqual(auditNative3mfWorldFacetGroups(preservingStl,groups,0.05),
      {partition:'separable',comparedBuilds:2,comparedTriangles:24});
    assert.deepEqual(auditNative3mfWorldFacetWinding(preservingStl,groups.flat(),0.05),
      {winding:'consistent',comparedTriangles:24});
    const preservingArchive=Buffer.from(result.sourcePreservingArchive);
    assert.ok(preservingArchive.length>300&&preservingArchive.length<=4_000_000);
    await writeFile('native-cli-output/browser-source-preserving-edited.3mf',preservingArchive,{flag:'wx'});
    console.log('BROWSER_SOURCE_PRESERVING_TRANSLATION '+JSON.stringify({buildIndex:editedIndex,
      geometry:'pass',winding:'pass',nativeExportApi:false,metadataSemanticParity:false}));
    const editedArchive=Buffer.from(result.privateEditedArchive);
    assert.ok(editedArchive.length>300 && editedArchive.length<=4_000_000);
    assert.equal(editedArchive.readUInt32LE(0),0x04034b50);
    await writeFile('native-cli-output/wasm-private-edited.3mf',editedArchive,{flag:'wx'});
    console.log('WASM_PRIVATE_EDITED_SHA256 '+createHash('sha256').update(editedArchive).digest('hex'));
    console.log('PASS: private in-session manifest translation of official CLI project -> best-effort 3MF reimport and oriented geometry; strict preservation rejected; not persistent native Model mutation or metadata parity');
  }else{
    console.log('PASS: '+(variant?((browserRotation||browserScale||browserComposite)?'browser ':'offline ')+variant+' native CLI project':'untouched native CLI project')+
      ' -> isolated WASM geometry and byte preservation; not in-session edit or desktop metadata parity');
  }
} finally {await browser.close();}
