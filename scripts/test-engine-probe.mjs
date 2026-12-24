// Real browser smoke: probe the archived v2.5.0 candidate only on isolated
// localhost, never by publishing a WASM engine to GitHub Pages.
import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseGcodeToolpaths} from './gcode-preview-parser.mjs';
import {auditAccelerationCommandPair,countPrintAccelerationCommands,auditOuterWallModalAcceleration,auditInfillModalAcceleration,auditBridgeModalAcceleration,auditOuterWallModalJerk,auditMarlinTravelModalAcceleration} from './audit-wasm-acceleration-commands.mjs';
import {makeGapRingObj} from './gap-ring-fixture.mjs';
import {makeBridgeArchObj} from './bridge-arch-fixture.mjs';
import {makeOverhangShelfStl} from './overhang-shelf-fixture.mjs';
import {witness as shelfRoleWitness,layerWitness as shelfLayerWitness} from './overhang-shelf-role-witness.mjs';
import {makeSupportSphereObj} from './support-sphere-fixture.mjs';
import {auditVerticalShellDeposition} from './vertical-shell-diagnostic.mjs';
import {auditSurfaceSkinPattern} from './surface-skin-diagnostic.mjs';
import {compareFirstLayerTravelFeedrates} from './initial-layer-travel-diagnostic.mjs';
import {makeParityCubeStl, PARITY_CUBE_STL_SHA256} from './parity-cube-fixture.mjs';
import {auditWasmCubeDeposition} from './audit-wasm-cube-deposition.mjs';
import {auditWasmSkirtDistance} from './audit-wasm-skirt-distance.mjs';
import {auditBridgeSpeedSegments,auditInternalBridgeFlowSegments} from './bridge-feature-diagnostic.mjs';
import {auditSupportDeposition,auditSupportSpeedEffect} from './support-feature-diagnostic.mjs';
import {auditSupportWidthEffect} from './support-extrusion-diagnostic.mjs';
import {checkBrowser3mfRoundTrip} from './test-browser-3mf-roundtrip.mjs';
import {checkBrowserMultiObject3mf} from './test-browser-3mf-multiobject.mjs';
import {extractVendorProfileRecords} from './orca-vendor-index.mjs';
const base = process.env.ENGINE_PROBE_URL || 'http://127.0.0.1:8766/';
const artifactDir = process.env.ENGINE_ARTIFACT_DIR || 'engine-test-artifacts';
const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('console', m => {
  if (m.type() === 'error') console.error('[browser]', m.text());
});
try {
  const response = await page.goto(base + 'engine-probe.html', {waitUntil:'domcontentloaded'});
  assert.equal(response.status(), 200);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true, 'COOP/COEP isolation missing');
  await page.locator('#engine-js').setInputFiles({
    name: 'slicer-mt.js',
    mimeType: 'text/javascript',
    buffer: await readFile(artifactDir + '/slicer-mt.js'),
  });
  await page.locator('#engine-wasm').setInputFiles({
    name: 'slicer-mt.wasm',
    mimeType: 'application/wasm',
    buffer: await readFile(artifactDir + '/slicer-mt.wasm'),
  });
  await page.locator('#probe').click();
  await page.waitForFunction(() => {
    const text = document.querySelector('#probe-output')?.textContent ?? '';
    return text.includes('"family": "OrcaSlicer"') || text.startsWith('FAILED:');
  }, null, {timeout: 90000});
  const text = await page.locator('#probe-output').innerText();
  if (text.startsWith('FAILED:')) throw new Error(text);
  const capabilities = JSON.parse(text);
  assert.equal(capabilities.api.version, '0.7.0');
  assert.equal(capabilities.engine.family, 'OrcaSlicer');
  assert.equal(capabilities.engine.version, '2.5.0');
  console.log('PASS: browser loaded pthread WASM engine with isolated headers and v2.5.0 capabilities');
  // A reproducible 12-triangle cube, identical to the standalone Prepare
  // browser smoke fixture. Verify the actual engine exports a G-code asset.
  // Exact same source STL bytes are also used by the official native CLI
  // fixture; profile/placement equivalence is NOT implied by a shared model.
  const cube = makeParityCubeStl();
  // Real 3MF archive path through the same trusted browser-loaded WASM:
  // native export -> native project reimport -> geometry conversion ->
  // preservation=require export. This is deliberately a synthetic fixture.
  const native3mf = await checkBrowser3mfRoundTrip(page,cube);
  const multi3mf = await checkBrowserMultiObject3mf(page,cube);
  console.log('MULTIOBJECT_3MF_DIAGNOSTIC '+JSON.stringify(multi3mf));
  if (!multi3mf.supported) console.log('KNOWN GAP: native two-object 3MF reimport parity not established');
  else console.log('PASS: two-object WASM native 3MF reimport and conversion');
  // Same native mesh/object referenced by TWO separate placed instances.
  // This detects an exporter that silently flattens instancing while still
  // keeping all 24 triangles in the converted STL.
  const shared3mf = await checkBrowserMultiObject3mf(page,cube,'parity-output',{sharedMesh:true});
  console.log('SHARED_MESH_3MF_DIAGNOSTIC '+JSON.stringify(shared3mf));
  if (!shared3mf.supported) console.log('KNOWN GAP: shared-mesh 3MF instance hierarchy not retained');
  else console.log('PASS: shared-mesh native WASM 3MF hierarchy and geometry preserved');
  console.log('PASS: browser native WASM 3MF round-trip, ' +
    native3mf.triangles+' converted geometry triangles, mapped preview supported='+
    native3mf.mappedPreviewSupported+', sha256='+native3mf.sha256);
  await page.locator('#slice-stl').setInputFiles({
    name: 'cube-test.stl', mimeType: 'model/stl', buffer: cube,
  });
  await page.locator('#slice-model').click();
  await page.waitForFunction(() => {
    const text = document.querySelector('#slice-output')?.textContent ?? '';
    return text.startsWith('PASS:') || text.startsWith('FAILED:');
  }, null, {timeout: 120000});
  const sliceResult = await page.locator('#slice-output').innerText();
  if (sliceResult.startsWith('FAILED:')) throw new Error(sliceResult);
  assert.match(sliceResult, /PASS: G-code generated/);
  assert.equal(await page.locator('#download-gcode').isVisible(), true);
  // Validate the ACTUAL G-code bytes returned by the engine, not only the
  // presence of a download link. The fixture is generic/test-only, not printable.
  const wasmGcode = await page.locator('#download-gcode').evaluate(async anchor => {
    if (!anchor.href.startsWith('blob:')) throw new Error('Expected local G-code blob URL');
    const response = await fetch(anchor.href);
    if (!response.ok) throw new Error('Cannot read generated G-code');
    return response.text();
  });
  assert.ok(wasmGcode.length > 1000 && wasmGcode.length < 20_000_000,
    'Actual WASM G-code is empty or exceeds diagnostic limits');
  const parsedGcode = parseGcodeToolpaths(wasmGcode);
  // Independent output-side witness: scene/manifest may claim translation
  // (128,128,0) without the engine actually depositing at that position.
  const wasmPlacement = auditWasmCubeDeposition(parsedGcode);
  console.log('WASM_CUBE_DEPOSITION_AUDIT '+JSON.stringify(wasmPlacement));
  assert.equal(wasmPlacement.passed,true,
    'Actual browser G-code deposition does not occupy the pinned placed cube envelope');
  assert.ok(parsedGcode.layers.length >= 2, 'Expected multiple sliced Z layers');
  assert.ok(parsedGcode.extrusions > 10, 'Expected positive extrusion toolpaths');
  const commandedRates=parsedGcode.layers.flatMap(layer=>layer.segments)
    .filter(segment=>segment.extrusion && Number.isFinite(segment.feedrateMmMin))
    .map(segment=>segment.feedrateMmMin);
  assert.ok(commandedRates.length > 10 && commandedRates.every(f=>f>0),
    'Actual WASM G-code must expose positive modal F on deposited segments');
  console.log('PASS: actual native WASM G-code deposited segments expose bounded commanded F, not measured velocity');
  const actualGcodeHash = createHash('sha256').update(wasmGcode, 'utf8').digest('hex');
  const parityDir = process.env.PARITY_OUTPUT_DIR || 'parity-output';
  await mkdir(parityDir, {recursive:true});

  // Source-pinned CR-10 elephant-foot compensation witness (CI-only raw native-json).
  // Hold the same placed cube, classic walls and one compensation layer fixed.
  // Raw control; the restricted adapter below separately covers 1..3 layers.
  function outerWallLayerSpans(parsed) {
    assert.equal(parsed.skippedArcs,0);
    assert.equal(parsed.skippedMalformedMotion,0);
    const layers=new Map();
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!=='outer wall'||s.extrusion!==true)continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      if(Math.abs(s.z1-s.z2)>0.0005||Math.hypot(s.x2-s.x1,s.y2-s.y1)<0.001)continue;
      const z=Math.round(s.z2*1000);
      const b=layers.get(z)||{xmin:Infinity,xmax:-Infinity,ymin:Infinity,ymax:-Infinity,strokes:0};
      b.xmin=Math.min(b.xmin,s.x1,s.x2);b.xmax=Math.max(b.xmax,s.x1,s.x2);
      b.ymin=Math.min(b.ymin,s.y1,s.y2);b.ymax=Math.max(b.ymax,s.y1,s.y2);b.strokes++;
      layers.set(z,b);
    }
    return [...layers].sort((a,b)=>a[0]-b[0]).map(([z,b])=>({z_um:z,...b,x_span:b.xmax-b.xmin,y_span:b.ymax-b.ymin}));
  }
  function auditElephantFoot(base,compensated) {
    const near=(a,b,t)=>Math.abs(a-b)<=t;
    if(base.length<3||base.length!==compensated.length)return false;
    if(!base.every((b,i)=>{
      const c=compensated[i];
      if(![b,c].every(v=>v.strokes>=4&&v.x_span>18&&v.y_span>18)||b.z_um!==c.z_um)return false;
      if(i===0)return ['xmin','ymin'].every(k=>near(c[k]-b[k],0.15,0.06))&&
        ['xmax','ymax'].every(k=>near(b[k]-c[k],0.15,0.06));
      return ['xmin','xmax','ymin','ymax'].every(k=>near(c[k],b[k],0.02));
    }))return false;
    return near(base[0].z_um,200,1);
  }
  const syntheticSpans=[200,400,600].map(z=>({z_um:z,xmin:128,xmax:148,ymin:128,ymax:148,x_span:20,y_span:20,strokes:4}));
  const syntheticCompensated=syntheticSpans.map((s,i)=>i?{...s}:{...s,xmin:128.15,xmax:147.85,ymin:128.15,ymax:147.85,x_span:19.7,y_span:19.7});
  assert.equal(auditElephantFoot(syntheticSpans,syntheticCompensated),true);
  assert.equal(auditElephantFoot(syntheticSpans,syntheticSpans),false);
  assert.equal(auditElephantFoot(syntheticSpans,syntheticCompensated.slice(0,2)),false);
  assert.equal(auditElephantFoot(syntheticSpans,syntheticCompensated.map((s,i)=>i===1?{...s,xmin:s.xmin+0.15}:s)),false);
  assert.equal(auditElephantFoot(syntheticSpans,syntheticCompensated.map((s,i)=>i===0?{...s,strokes:0}:s)),false);
  const sliceElephantFoot=async (amount,layers='1',contour='0')=>page.evaluate(async ({bytes,amount,layers,contour})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const stl=new Uint8Array(bytes),session=await engine.createSession();
    try {
      await session.init(encode(GENERIC_PLA_TEST_CONFIG));
      await session.applyProfile('orca.native-json',encode({
        wall_generator:'classic',raft_layers:'0',elefant_foot_compensation_layers:layers,
        elefant_foot_compensation:amount,xy_contour_compensation:contour,xy_hole_compensation:'0'
      }));
      await session.setObjects(stl,makeSingleStlManifest(stl));
      const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing elephant-foot diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    } finally {await session.dispose();}
  },{bytes:Array.from(cube),amount,layers,contour});
  const elephantBase=outerWallLayerSpans(parseGcodeToolpaths(await sliceElephantFoot('0')));
  const elephantCompensated=outerWallLayerSpans(parseGcodeToolpaths(await sliceElephantFoot('0.15')));
  const elephantReport={baseline_first:elephantBase[0],compensated_first:elephantCompensated[0],
    layer_count:elephantBase.length,compensated_layer_count:elephantCompensated.length,
    matches:auditElephantFoot(elephantBase,elephantCompensated),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_ELEPHANT_FOOT_COMPENSATION '+JSON.stringify(elephantReport));
  await writeFile(parityDir+'/elephant-foot-compensation.json',JSON.stringify(elephantReport,null,2)+'\n');
  assert.equal(elephantReport.matches,true,'Expected 0.15 mm inward outer-wall motion on first layer only');
  console.log('PASS: first-layer outer-wall geometry responds to source-pinned elephant-foot amount');

  // CI-only: pinned PrintObjectSlice.cpp tapers amount by (N-layer_id)/N.
  // Compare two otherwise identical raw profiles with N=3.
  function auditElephantFootTaper(base,compensated,n=3) {
    if(!Number.isInteger(n)||n<1||n>3||base.length<n+1||base.length!==compensated.length)return false;
    return base.every((b,i)=>{
      const c=compensated[i];
      if(![b,c].every(v=>v.strokes>=4&&v.x_span>18&&v.y_span>18)||b.z_um!==c.z_um)return false;
      if(b.z_um!==200*(i+1))return false;
      const expected=i<n?0.15*(n-i)/n:0;
      const tolerance=0.02;
      const deltas=[c.xmin-b.xmin,b.xmax-c.xmax,c.ymin-b.ymin,b.ymax-c.ymax];
      return deltas.every(v=>Number.isFinite(v)&&Math.abs(v-expected)<=tolerance);
    });
  }
  const taperSyntheticBase=[200,400,600,800,1000].map(z=>({z_um:z,xmin:128,xmax:148,ymin:128,ymax:148,x_span:20,y_span:20,strokes:4}));
  const taperShift=ds=>taperSyntheticBase.map((b,i)=>({...b,xmin:b.xmin+ds[i],xmax:b.xmax-ds[i],ymin:b.ymin+ds[i],ymax:b.ymax-ds[i],x_span:b.x_span-2*ds[i],y_span:b.y_span-2*ds[i]}));
  const taperGood=taperShift([0.15,0.10,0.05,0,0]);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperShift([0.15,0.075,0,0,0]),2),true);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood,2),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood,4),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood),true);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperSyntheticBase),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperShift([0.15,0.15,0.15,0,0])),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperShift([0.15,0,0,0,0])),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperShift([0.15,0.10,0.05,0.05,0])),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood.slice(0,4)),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood.map((b,i)=>i===1?{...b,z_um:401}:b)),false);
  assert.equal(auditElephantFootTaper(taperSyntheticBase,taperGood.map((b,i)=>i===2?{...b,ymax:b.ymax+0.05}:b)),false);
  const taperBase=outerWallLayerSpans(parseGcodeToolpaths(await sliceElephantFoot('0','3')));
  const taperCandidate=outerWallLayerSpans(parseGcodeToolpaths(await sliceElephantFoot('0.15','3')));
  const taperReport={amount_mm:0.15,compensation_layers:3,expected_inward_mm:[0.15,0.10,0.05,0],
    layer_count:taperBase.length,candidate_layer_count:taperCandidate.length,
    first_four:taperBase.slice(0,4).map((b,i)=>{
      const c=taperCandidate[i];
      return {z_um:b.z_um,inward_mm:c?[c.xmin-b.xmin,b.xmax-c.xmax,c.ymin-b.ymin,b.ymax-c.ymax]:null};
    }),matches:auditElephantFootTaper(taperBase,taperCandidate),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_ELEPHANT_FOOT_TAPER '+JSON.stringify(taperReport));
  await writeFile(parityDir+'/elephant-foot-taper.json',JSON.stringify(taperReport,null,2)+'\n');
  assert.equal(taperReport.matches,true,'Expected three-layer elephant-foot linear taper and unchanged later layers');
  console.log('PASS: source-pinned three-layer elephant-foot taper in isolated WASM');
  // Exercise the real restricted adapter, not the preceding raw native-json control.
  const sliceRestrictedElephantFoot=async (amount,layers='1',contour=null)=>page.evaluate(async ({bytes,amount,layers,contour})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const result=await sliceMultiStlWithEngine(globalThis.__layerDiagnosticEngine?.engine,
      [{bytes:new Uint8Array(bytes)}],null,{wall_generator:'classic',elefant_foot_compensation:amount,elefant_foot_compensation_layers:layers,...(contour===null?{}:{xy_contour_compensation:contour})});
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(cube),amount,layers,contour});
  const restrictedElephantBase=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0')));
  const restrictedElephantCompensated=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0.15')));
  const restrictedElephantReport={baseline_first:restrictedElephantBase[0],compensated_first:restrictedElephantCompensated[0],
    layer_count:restrictedElephantBase.length,compensated_layer_count:restrictedElephantCompensated.length,
    matches:auditElephantFoot(restrictedElephantBase,restrictedElephantCompensated),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ELEPHANT_FOOT '+JSON.stringify(restrictedElephantReport));
  await writeFile(parityDir+'/restricted-elephant-foot.json',JSON.stringify(restrictedElephantReport,null,2)+'\n');
  assert.equal(restrictedElephantReport.matches,true,'Restricted adapter must preserve first-layer compensation');
  console.log('PASS: restricted profile adapter produces first-layer elephant-foot geometry');
  for(const n of [2,3]){
    const base=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0',String(n))));
    const candidate=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0.15',String(n))));
    const report={amount_mm:0.15,compensation_layers:n,layer_count:base.length,candidate_layer_count:candidate.length,
      first_four:base.slice(0,4).map((b,i)=>{const c=candidate[i];return {z_um:b.z_um,inward_mm:c?[c.xmin-b.xmin,b.xmax-c.xmax,c.ymin-b.ymin,b.ymax-c.ymax]:null};}),
      matches:base.length===100&&auditElephantFootTaper(base,candidate,n),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_RESTRICTED_ELEPHANT_FOOT_TAPER '+JSON.stringify(report));
    await writeFile(parityDir+'/restricted-elephant-foot-taper-'+n+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Restricted adapter must preserve '+n+'-layer compensation taper');
  }


  // Match the three previously isolated native geometry effects on the real
  // restricted adapter, keeping the generic test machine/material unchanged.
  // This is a geometry witness, not a claim of equal full profiles or G-code.
  function auditOfficialWallBounds(base,candidate) {
    if(base.length!==100||candidate.length!==100)return false;
    return base.every((b,i)=>{
      const c=candidate[i], z=200*(i+1), delta=i===0?0.175:-0.015;
      if(b.z_um!==z||c.z_um!==z||b.strokes<4||c.strokes<4)return false;
      const near=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<=0.002;
      return [b,c].every(v=>near((v.xmin+v.xmax)/2,138)&&near((v.ymin+v.ymax)/2,138))&&
        ['xmin','ymin'].every(k=>near(c[k]-b[k],delta))&&
        ['xmax','ymax'].every(k=>near(b[k]-c[k],delta));
    });
  }
  const wallControl=Array.from({length:100},(_,i)=>({z_um:200*(i+1),
    xmin:128.225,xmax:147.775,ymin:128.225,ymax:147.775,strokes:4}));
  const wallExpected=wallControl.map((b,i)=>{
    const d=i===0?0.175:-0.015;
    return {...b,xmin:b.xmin+d,xmax:b.xmax-d,ymin:b.ymin+d,ymax:b.ymax-d};
  });
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected),true);
  assert.equal(auditOfficialWallBounds(wallControl,wallControl),false);
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected.slice(1)),false);
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected.map((v,i)=>i===0?{...v,xmin:NaN}:v)),false);
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected.map((v,i)=>i===2?{...v,z_um:601}:v)),false);
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected.map((v,i)=>i===2?{...v,xmin:v.xmin+0.03,xmax:v.xmax+0.03}:v)),false);
  assert.equal(auditOfficialWallBounds(wallControl,wallExpected.map((v,i)=>i===2?{...v,strokes:0}:v)),false);
  const sliceWallBounds=async overrides=>page.evaluate(async ({bytes,overrides})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))
      throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const result=await sliceMultiStlWithEngine(globalThis.__layerDiagnosticEngine?.engine,
      [{bytes:new Uint8Array(bytes)}],null,{wall_generator:'classic',
        elefant_foot_compensation_layers:'1',...overrides});
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(cube),overrides});
  const wallBaselineOverrides={outer_wall_line_width:'0.45',initial_layer_line_width:'0.45',elefant_foot_compensation:'0'};
  const wallOfficialOverrides={outer_wall_line_width:'0.42',initial_layer_line_width:'0.5',elefant_foot_compensation:'0.15'};
  const wallBaseline=outerWallLayerSpans(parseGcodeToolpaths(await sliceWallBounds(wallBaselineOverrides)));
  const wallOfficial=outerWallLayerSpans(parseGcodeToolpaths(await sliceWallBounds(wallOfficialOverrides)));
  const wallGeneric=outerWallLayerSpans(parsedGcode);
  const sameBounds=(a,b)=>a.length===100&&b.length===100&&a.every((v,i)=>v.z_um===b[i].z_um&&
    ['xmin','xmax','ymin','ymax'].every(k=>Math.abs(v[k]-b[i][k])<=0.002));
  const officialWallReport={fixture:'same placed 20 mm cube, restricted test profile',
    baseline_overrides:wallBaselineOverrides,official_overrides:wallOfficialOverrides,
    generic_matches_explicit_baseline:sameBounds(wallGeneric,wallBaseline),
    layer_count:wallOfficial.length,baseline_first:wallBaseline[0],official_first:wallOfficial[0],
    baseline_last:wallBaseline.at(-1),official_last:wallOfficial.at(-1),
    expected_native_first_span_mm:19.20,expected_native_normal_span_mm:19.58,
    matches_native_observed_spans:wallOfficial.length===100&&wallOfficial.every((v,i)=>
      ['x_span','y_span'].every(k=>Math.abs(v[k]-(i===0?19.20:19.58))<=0.002)),
    matches_native_measured_delta:auditOfficialWallBounds(wallBaseline,wallOfficial),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_OFFICIAL_WALL_BOUNDS '+JSON.stringify(officialWallReport));
  await writeFile(parityDir+'/restricted-official-wall-bounds.json',JSON.stringify(officialWallReport,null,2)+'\n');
  assert.equal(officialWallReport.matches_native_measured_delta,true,'Expected inverse native wall bounds intervention on WASM');
  assert.equal(officialWallReport.matches_native_observed_spans,true,'Expected measured native outer-wall spans on all 100 layers');
  console.log('PASS: restricted WASM official three-option outer-wall bounds witness, not full profile parity');

  // CR-10 shell count intervention, with the now-witnessed official wall
  // geometry held fixed. The generic adapter uses three top/bottom layers;
  // isolate count changes before enabling the official minimum top thickness.
  // Never infer full profile equivalence from role-tagged planar G1 metrics.
  const shellRoles=['internal solid infill','internal bridge','bridge','top surface','bottom surface','sparse infill'];
  function shellRoleCensus(parsed, roles=shellRoles) {
    assert.equal(parsed.skippedMalformedMotion,0);
    assert.equal(parsed.skippedArcs,0);
    assert.equal(parsed.renderedArcs,0);
    const layers=Array.from({length:100},(_,i)=>({z_um:200*(i+1),
      roles:Object.fromEntries(roles.map(role=>[role,{strokes:0,xy_mm:0,e_mm:0}]))}));
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(!s.extrusion||!roles.includes(s.feature))continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      const xy=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(xy<0.001||Math.abs(s.z1-s.z2)>0.0005)continue;
      const i=Math.round(s.z2/0.2)-1;
      assert.ok(i>=0&&i<100&&Math.abs(s.z2-(i+1)*0.2)<=0.0005,'Unexpected shell deposition Z');
      const m=layers[i].roles[s.feature];m.strokes++;m.xy_mm+=xy;m.e_mm+=s.commandedPositiveEMm;
    }
    return layers;
  }
  const shellSolid=l=>shellRoles.filter(role=>role!=='sparse infill').reduce((n,k)=>n+l.roles[k].xy_mm,0);
  const shellGrowth=(a,b,z)=>shellSolid(b[z-1])-shellSolid(a[z-1]);
  const synthShell=(feature,z)=>({feature,extrusion:true,sourceMotion:'G1',x1:1,y1:1,z1:z,
    x2:3,y2:1,z2:z,commandedPositiveEMm:0.1});
  const syntheticShell=segments=>({layers:[{segments}],skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0});
  const shellSynthetic=shellRoleCensus(syntheticShell([synthShell('internal solid infill',0.8),
    synthShell('sparse infill',0.8),synthShell('internal solid infill',0.8),synthShell('outer wall',0.8)]));
  assert.equal(shellSynthetic[3].roles['internal solid infill'].strokes,2);
  assert.equal(shellSolid(shellSynthetic[3]),4);
  assert.equal(shellSynthetic[3].roles['sparse infill'].xy_mm,2);
  assert.equal(shellSolid(shellSynthetic[4]),0);
  assert.throws(()=>shellRoleCensus(syntheticShell([synthShell('internal solid infill',0.81)])));
  assert.throws(()=>shellRoleCensus({...syntheticShell([]),renderedArcs:1}));
  assert.throws(()=>shellRoleCensus(syntheticShell([{...synthShell('internal solid infill',0.8),commandedPositiveEMm:NaN}])));
  const shellCases={
    control:{top_shell_layers:'3',bottom_shell_layers:'3',top_shell_thickness:'0'},
    top_count:{top_shell_layers:'5',bottom_shell_layers:'3',top_shell_thickness:'0'},
    bottom_count:{top_shell_layers:'3',bottom_shell_layers:'4',top_shell_thickness:'0'},
    both_counts:{top_shell_layers:'5',bottom_shell_layers:'4',top_shell_thickness:'0'},
    official_shell:{top_shell_layers:'5',bottom_shell_layers:'4',top_shell_thickness:'0.8'},
  };
  const shellResults={};
  for(const [name,settings] of Object.entries(shellCases)){
    const parsed=parseGcodeToolpaths(await sliceWallBounds({...wallOfficialOverrides,
      bottom_shell_thickness:'0',enable_arc_fitting:'disabled',...settings}));
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial),'Shell count test must hold official wall bounds');
    shellResults[name]=shellRoleCensus(parsed);
    assert.ok(shellResults[name][49].roles['sparse infill'].xy_mm>0,'Missing central sparse infill control');
  }
  const sc=shellResults.control,st=shellResults.top_count,sb=shellResults.bottom_count;
  const shellEffects={top_added_layer_96_mm:shellGrowth(sc,st,96),top_added_layer_97_mm:shellGrowth(sc,st,97),
    bottom_added_layer_4_mm:shellGrowth(sc,sb,4),
    combined_internal_solid_xy_delta_mm:shellResults.official_shell.reduce((n,l,i)=>
      n+l.roles['internal solid infill'].xy_mm-sc[i].roles['internal solid infill'].xy_mm,0)};
  const shellTotals=layers=>Object.fromEntries(shellRoles.map(k=>[k,layers.reduce((m,l)=>{
    const r=l.roles[k];return {strokes:m.strokes+r.strokes,xy_mm:m.xy_mm+r.xy_mm,e_mm:m.e_mm+r.e_mm};
  },{strokes:0,xy_mm:0,e_mm:0})]));
  const shellReport={fixture:'same placed cube, official wall controls, generic remaining profile',
    fixed:{...wallOfficialOverrides,bottom_shell_thickness:'0',enable_arc_fitting:'disabled'},
    cases:shellCases,effects:shellEffects,
    totals:Object.fromEntries(Object.entries(shellResults).map(([k,v])=>[k,shellTotals(v)])),
    layers:Object.fromEntries(Object.entries(shellResults).map(([k,v])=>[k,v.filter((_,i)=>i<7||i>=93||i===49)])),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_SHELL_COUNTS '+JSON.stringify({...shellReport,layers:undefined}));
  await writeFile(parityDir+'/restricted-official-shell-counts.json',JSON.stringify(shellReport,null,2)+'\n');
  assert.ok(shellEffects.top_added_layer_96_mm>0&&shellEffects.top_added_layer_97_mm>0,
    'Expected solid deposition growth on the two additional top shell layers');
  assert.ok(shellEffects.bottom_added_layer_4_mm>0,'Expected solid deposition growth on the additional bottom shell layer');
  assert.ok(shellEffects.combined_internal_solid_xy_delta_mm>0,'Expected net internal-solid XY growth');
  console.log('PASS: restricted official shell count intervention changes actual tagged solid deposition, not full profile parity');

  // Quantify the role-specific response at the two actual pinned Creality
  // widths, rather than the existing broad 0.32/0.72 motion-only smoke test.
  // Keep the official wall and shell witnesses, independent widths and pattern
  // fixed; an omitted key is a diagnostic reference, not an inferred default.
  const solidWidthFixed={...wallOfficialOverrides,...shellCases.official_shell,
    bottom_shell_thickness:'0',enable_arc_fitting:'disabled',
    line_width:'0.42',inner_wall_line_width:'0.45',sparse_infill_line_width:'0.45',
    top_surface_line_width:'0.42',internal_solid_infill_pattern:'monotonic'};
  const solidWidthCases={omitted:{},ancestor:{internal_solid_infill_line_width:'0.4'},
    official:{internal_solid_infill_line_width:'0.45'}};
  function solidWidthMetric(layers){
    const role='internal solid infill',m=shellTotals(layers)[role];
    assert.ok(m.strokes>0&&Number.isFinite(m.xy_mm)&&m.xy_mm>0&&
      Number.isFinite(m.e_mm)&&m.e_mm>0,'Missing measured internal solid deposition');
    return {...m,e_per_xy_mm:m.e_mm/m.xy_mm,
      z_levels:layers.filter(l=>l.roles[role].strokes>0).map(l=>l.z_um)};
  }
  assert.equal(solidWidthMetric(shellSynthetic).e_per_xy_mm,0.05);
  assert.throws(()=>solidWidthMetric(shellRoleCensus(syntheticShell([]))));
  const solidWidthResults={};
  for(const [name,settings] of Object.entries(solidWidthCases)){
    const parsed=parseGcodeToolpaths(await sliceWallBounds({...solidWidthFixed,...settings}));
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial),'Solid width must hold official outer bounds');
    const layers=shellRoleCensus(parsed);
    assert.ok(layers[49].roles['sparse infill'].xy_mm>0,'Missing central sparse control');
    solidWidthResults[name]={internal_solid:solidWidthMetric(layers),totals:shellTotals(layers)};
  }
  const solidWidthRatio=solidWidthResults.official.internal_solid.e_per_xy_mm/
    solidWidthResults.ancestor.internal_solid.e_per_xy_mm;
  const solidWidthReport={fixture:'same placed cube, restricted generic machine/material',
    fixed:solidWidthFixed,cases:solidWidthCases,results:solidWidthResults,
    official_to_ancestor_e_per_xy_ratio:solidWidthRatio,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_CR10_SOLID_WIDTH_ROLE '+JSON.stringify(solidWidthReport));
  await writeFile(parityDir+'/restricted-cr10-solid-width-role.json',JSON.stringify(solidWidthReport,null,2)+'\n');
  assert.ok(Number.isFinite(solidWidthRatio)&&solidWidthRatio>1.02,
    'Expected increased tagged commanded filament E per XY length at official 0.45 vs 0.4 mm');
  console.log('PASS: CR-10 internal solid width increases actual role-specific commanded E per XY length, not native parity');

  // Quantify the CR-10 top single-wall option with the already witnessed
  // official widths and shell counts. Only the top toggle differs.
  const topWallFixed={...solidWidthFixed,...solidWidthCases.official,
    wall_loops:'2',only_one_wall_first_layer:'0',top_surface_pattern:'monotonic',
    bottom_surface_pattern:'monotonic',sparse_infill_pattern:'grid',
    // Direct restricted process input uses a numeric percentage; raw Orca JSON uses '15%'.
    sparse_infill_density:15,infill_wall_overlap:'30%'};
  function topWallRoleMetrics(parsed){
    const layers=shellRoleCensus(parsed);
    const walls=Array.from({length:100},()=>({strokes:0,xy_mm:0,e_mm:0}));
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(!s.extrusion||s.feature!=='inner wall')continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      const xy=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(xy<0.001||Math.abs(s.z1-s.z2)>0.0005)continue;
      const i=Math.round(s.z2/0.2)-1;
      assert.ok(i>=0&&i<100&&Math.abs(s.z2-(i+1)*0.2)<=0.0005);
      walls[i].strokes++;walls[i].xy_mm+=xy;walls[i].e_mm+=s.commandedPositiveEMm;
    }
    return layers.map((l,i)=>({z_um:l.z_um,inner_wall:walls[i],
      top_surface:l.roles['top surface'],sparse_infill:l.roles['sparse infill']}));
  }
  const topWallSynthetic=topWallRoleMetrics(syntheticShell([
    synthShell('inner wall',20),synthShell('top surface',20),synthShell('sparse infill',10)]));
  assert.equal(topWallSynthetic[99].inner_wall.xy_mm,2);
  assert.equal(topWallSynthetic[99].top_surface.e_mm,0.1);
  assert.equal(topWallSynthetic[49].sparse_infill.strokes,1);
  assert.equal(topWallSynthetic[98].inner_wall.strokes,0);
  assert.throws(()=>topWallRoleMetrics(syntheticShell([synthShell('inner wall',19.91)])));
  // Preserve a numeric all-layer witness from the exact same official-top
  // intervention, not the unrelated generic G-code artifact. No extra slice.
  const allCr10Roles=['outer wall','inner wall',...shellRoles];
  const allCr10Synthetic=shellRoleCensus(syntheticShell([
    synthShell('outer wall',0.2),synthShell('inner wall',0.2),
    synthShell('internal solid infill',0.4),synthShell('sparse infill',10),
    synthShell('top surface',20),{...synthShell('outer wall',0.2),x2:1.0001},
    {...synthShell('inner wall',0.2),z1:0.19},synthShell('skirt',0.2)
  ]),allCr10Roles);
  assert.equal(allCr10Synthetic.length,100);
  assert.equal(allCr10Synthetic[0].roles['outer wall'].strokes,1);
  assert.equal(allCr10Synthetic[0].roles['inner wall'].strokes,1);
  assert.equal(allCr10Synthetic[1].roles['internal solid infill'].xy_mm,2);
  assert.equal(allCr10Synthetic[49].roles['sparse infill'].e_mm,0.1);
  assert.equal(allCr10Synthetic[99].roles['top surface'].strokes,1);
  assert.equal(allCr10Synthetic[2].roles['inner wall'].strokes,0);
  assert.equal(Object.hasOwn(allCr10Synthetic[0].roles,'skirt'),false);
  assert.throws(()=>shellRoleCensus(syntheticShell([synthShell('outer wall',0.21)]),allCr10Roles));
  assert.throws(()=>shellRoleCensus(syntheticShell([
    {...synthShell('inner wall',0.2),commandedPositiveEMm:Infinity}]),allCr10Roles));
  let allCr10Witness;
  const topWallResults={};
  for(const toggle of ['0','1']){
    const code=await sliceWallBounds({...topWallFixed,only_one_wall_top:toggle});
    const parsed=parseGcodeToolpaths(code);
    const layers=topWallRoleMetrics(parsed);
    const bounds=outerWallLayerSpans(parsed);
    assert.equal(bounds.length,100,'Top wall witness requires all outer layers');
    assert.ok(layers[0].inner_wall.xy_mm>1&&layers[49].inner_wall.xy_mm>1&&
      layers[49].sparse_infill.xy_mm>0&&layers[99].top_surface.xy_mm>1,
      'Top wall witness requires first, middle and top deposition controls');
    if(toggle==='1'){
      const census=shellRoleCensus(parsed,allCr10Roles);
      assert.ok(census.every((l,i)=>l.z_um===bounds[i].z_um&&
        l.roles['outer wall'].strokes===bounds[i].strokes&&l.roles['outer wall'].xy_mm>0));
      for(const [i,l] of layers.entries()){
        assert.deepEqual(census[i].roles['inner wall'],l.inner_wall);
        assert.deepEqual(census[i].roles['top surface'],l.top_surface);
        assert.deepEqual(census[i].roles['sparse infill'],l.sparse_infill);
      }
      assert.ok(census.some(l=>l.roles['internal solid infill'].xy_mm>0));
      assert.ok(census[0].roles['bottom surface'].xy_mm>0);
      assert.equal(census[99].roles['inner wall'].strokes,0);
      const totals=Object.fromEntries(allCr10Roles.map(role=>[role,
        census.reduce((m,l)=>({strokes:m.strokes+l.roles[role].strokes,
          xy_mm:m.xy_mm+l.roles[role].xy_mm,e_mm:m.e_mm+l.roles[role].e_mm}),
        {strokes:0,xy_mm:0,e_mm:0})]));
      allCr10Witness={schema:1,fixture:'same placed cube, restricted generic machine/material',
        version:'2.5.0',api:'0.7.0',source_stl_sha256:createHash('sha256').update(cube).digest('hex'),
        decoded_gcode_utf8_sha256:createHash('sha256').update(code,'utf8').digest('hex'),
        explicit_process:{wall_generator:'classic',elefant_foot_compensation_layers:'1',
          ...topWallFixed,only_one_wall_top:toggle},
        roles:allCr10Roles,layers:census,totals,
        limits:'Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; eight selected roles only; no raw restricted G-code archived.',
        native_desktop_parity:false,printer_ready:false};
      assert.equal(allCr10Witness.source_stl_sha256,PARITY_CUBE_STL_SHA256);
    }
    topWallResults[toggle]={first:layers[0],middle:layers[49],last:layers[99],
      inner_wall_active_layers:layers.filter(l=>l.inner_wall.strokes>0).map(l=>l.z_um),
      outer_bounds_match_prior_witness:sameBounds(bounds,wallOfficial)};
  }
  const topWallOff=topWallResults['0'],topWallOn=topWallResults['1'];
  const topWallReport={fixture:'same placed cube, restricted generic machine/material',
    fixed:topWallFixed,cases:topWallResults,
    top_surface_xy_delta_mm:topWallOn.last.top_surface.xy_mm-topWallOff.last.top_surface.xy_mm,
    top_surface_e_delta_mm:topWallOn.last.top_surface.e_mm-topWallOff.last.top_surface.e_mm,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_CR10_TOP_WALL_ROLE '+JSON.stringify(topWallReport));
  await writeFile(parityDir+'/restricted-cr10-top-wall-role.json',JSON.stringify(topWallReport,null,2)+'\n');
  assert.ok(topWallOff.last.inner_wall.xy_mm>1,'Disabled control needs top inner wall');
  assert.equal(topWallOn.last.inner_wall.strokes,0,'Official top single wall must remove top inner wall');
  assert.ok(topWallReport.top_surface_xy_delta_mm>0,'Expected more top surface deposition space');
  console.log('PASS: CR-10 top single-wall role response on restricted adapter, not native parity');
  assert.ok(allCr10Witness&&allCr10Witness.layers.length===100);
  await writeFile(parityDir+'/restricted-cr10-all-layer-role.json',JSON.stringify(allCr10Witness,null,2)+'\n');
  console.log('WASM_CR10_ALL_LAYER_ROLE_TOTALS '+JSON.stringify(allCr10Witness.totals));
  console.log('PASS: restricted CR-10 numeric all-layer role witness, not native parity');
  
  // Reverse the native 0.98 -> 1 intervention on the same restricted cube.
  // Both explicit cases use identical validated machine/process collections;
  // only the single-tool native filament vector changes. The earlier omitted
  // material witness is a reference, not an inferred engine default.
  const flowProcess={...allCr10Witness.explicit_process,layer_height:0.2};
  const flowWitness=async (ratio,overrides=flowProcess,fixture=cube,inheritedProcess=null)=>page.evaluate(async ({bytes,process,ratio,inheritedProcess})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))
      throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine,makeRestrictedInitConfig}=await import('./scripts/slice-stl.mjs');
    const collection={machine:{settings:{nozzle_diameter:0.4,printable_height:250}},
      filament:{settings:{nozzle_temperature:220,bed_temperature:55,filament_flow_ratio:[ratio]}},
      process:{settings:{layer_height:0.2}}};
    if(inheritedProcess){
      const {resolveOrcaProfileFamily}=await import('./scripts/orca-profile-collection.mjs');
      collection.process=resolveOrcaProfileFamily([
        {type:'process',name:'precise-parent',...inheritedProcess.parent},
        {type:'process',name:'precise-child',inherits:'precise-parent',...inheritedProcess.child}
      ],'process','precise-child');
      if(collection.process.settings.precise_outer_wall!==inheritedProcess.expected)
        throw new Error('Inherited precise-wall flag not resolved');
    }
    const config=makeRestrictedInitConfig(collection);
    if(config.filament_flow_ratio.length!==1||config.filament_flow_ratio[0]!==String(Number(ratio)))
      throw new Error('Explicit native flow vector not preserved');
    const result=await sliceMultiStlWithEngine(globalThis.__layerDiagnosticEngine?.engine,
      [{bytes:new Uint8Array(bytes)}],null,process,collection);
    return {text:new TextDecoder().decode(result.gcode),config};
  },{bytes:Array.from(fixture),process:overrides,ratio,inheritedProcess});
  const flowTotals=layers=>Object.fromEntries(allCr10Roles.map(role=>[role,
    layers.reduce((m,l)=>({strokes:m.strokes+l.roles[role].strokes,
      xy_mm:m.xy_mm+l.roles[role].xy_mm,e_mm:m.e_mm+l.roles[role].e_mm}),
    {strokes:0,xy_mm:0,e_mm:0})]));
  const sameFlowGeometry=(a,b)=>a.strokes===b.strokes&&
    Number.isFinite(a.xy_mm)&&Number.isFinite(b.xy_mm)&&Math.abs(a.xy_mm-b.xy_mm)<=1e-6;
  const scalesToOfficial=(a,b)=>sameFlowGeometry(a,b)&&a.strokes>0&&a.xy_mm>0&&
    Number.isFinite(a.e_mm)&&Number.isFinite(b.e_mm)&&a.e_mm>0&&b.e_mm>0&&
    Math.abs(b.e_mm/a.e_mm-0.98)<=0.0005;
  const flowControl={strokes:4,xy_mm:10,e_mm:1};
  assert.ok(scalesToOfficial(flowControl,{...flowControl,e_mm:0.98}));
  assert.ok(!scalesToOfficial(flowControl,flowControl));
  assert.ok(!scalesToOfficial(flowControl,{...flowControl,xy_mm:11,e_mm:0.98}));
  assert.ok(!scalesToOfficial(flowControl,{...flowControl,e_mm:NaN}));
  assert.ok(!scalesToOfficial({strokes:0,xy_mm:0,e_mm:0},{strokes:0,xy_mm:0,e_mm:0}));
  const flowCases={};
  for(const ratio of ['1','0.98']){
    const {text,config}=await flowWitness(ratio);
    const parsed=parseGcodeToolpaths(text),bounds=outerWallLayerSpans(parsed);
    assert.ok(sameBounds(bounds,wallOfficial),'Explicit flow must retain official wall bounds');
    const layers=shellRoleCensus(parsed,allCr10Roles);
    assert.ok(layers[49].roles['sparse infill'].xy_mm>0);
    flowCases[ratio]={config,layers,totals:flowTotals(layers),
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  const flow100=flowCases['1'],flow098=flowCases['0.98'];
  assert.deepEqual(Object.keys(flow100.config).filter(k=>
    JSON.stringify(flow100.config[k])!==JSON.stringify(flow098.config[k])),['filament_flow_ratio']);
  assert.deepEqual(Object.keys(flow100.config),Object.keys(flow098.config));
  const flowRoles=Object.fromEntries(allCr10Roles.map(role=>{
    const a=flow100.totals[role],b=flow098.totals[role];
    const matching=flow100.layers.filter((l,i)=>sameFlowGeometry(l.roles[role],flow098.layers[i].roles[role])).length;
    const active=flow100.layers.filter(l=>l.roles[role].strokes>0).length;
    const scaled=flow100.layers.filter((l,i)=>scalesToOfficial(l.roles[role],flow098.layers[i].roles[role])).length;
    return [role,{omitted:allCr10Witness.totals[role],explicit_100:a,explicit_098:b,
      unchanged_count_and_length_layers:matching,active_layers:active,scaled_active_layers:scaled,
      commanded_e_ratio:a.e_mm>0?b.e_mm/a.e_mm:null}];
  }));
  for(const role of ['outer wall','top surface']){
    const m=flowRoles[role];
    assert.equal(m.unchanged_count_and_length_layers,100,role);
    assert.ok(m.active_layers>0&&m.scaled_active_layers===m.active_layers,role);
    assert.ok(scalesToOfficial(m.explicit_100,m.explicit_098),role);
  }
  const flowReport={schema:1,source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_process:flowProcess,explicit_init:{'1':flow100.config,'0.98':flow098.config},
    decoded_gcode_utf8_sha256:{'1':flow100.decoded_gcode_utf8_sha256,'0.98':flow098.decoded_gcode_utf8_sha256},
    roles:flowRoles,limits:'Numeric restricted WASM intervention; same count/length is not identical strokes, commanded E is not physical flow; omitted reference is not a default inference.',
    native_desktop_parity:false,printer_ready:false};
  await writeFile(parityDir+'/restricted-cr10-filament-flow-role.json',JSON.stringify(flowReport,null,2)+'\n');
  console.log('WASM_CR10_FILAMENT_FLOW_ROLE '+JSON.stringify(flowRoles));
  console.log('PASS: explicit restricted CR-10 PLA flow ratio changes actual role E with outer/top geometry controls, not native parity');

  // LayerRegion::bridging_flow uses bridge_flow for both thick bridge kinds;
  // GCode additionally multiplies internal bridge deposition by internal_bridge_flow.
  // Isolate the official external-named factor on this *internal* bridge fixture.
  const bridgeFixed={...flowProcess,internal_bridge_flow:1,thick_internal_bridges:'1',thick_bridges:'0'};
  const bridgeCases={};
  const bridgeRole='internal bridge';
  for(const factor of [1,0.95]){
    const process={...bridgeFixed,bridge_flow:factor};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=shellRoleCensus(parsed,allCr10Roles);
    const totals=flowTotals(layers);
    const active=layers.filter(l=>l.roles[bridgeRole].xy_mm>0).map(l=>l.z_um);
    assert.ok(active.length>0&&totals[bridgeRole].e_mm>0);
    bridgeCases[String(factor)]={process,totals,active_z_um:active,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  const bridgeBase=bridgeCases['1'],bridgeOfficial=bridgeCases['0.95'];
  assert.deepEqual(Object.keys(bridgeBase.process).filter(k=>
    JSON.stringify(bridgeBase.process[k])!==JSON.stringify(bridgeOfficial.process[k])),['bridge_flow']);
  const bridgePerXY=m=>m.xy_mm>0&&m.e_mm>0&&Number.isFinite(m.xy_mm)&&Number.isFinite(m.e_mm)
    ?m.e_mm/m.xy_mm:null;
  const bridgeRatio=(a,b)=>{
    const x=bridgePerXY(a),y=bridgePerXY(b);
    return x!==null&&y!==null?y/x:null;
  };
  const bridgeWithinExpected=(a,b)=>{
    const ratio=bridgeRatio(a,b);
    return ratio!==null&&Number.isFinite(ratio)&&Math.abs(ratio-0.95)<=0.003;
  };
  assert.ok(bridgeWithinExpected({xy_mm:10,e_mm:1},{xy_mm:20,e_mm:1.9}));
  assert.ok(!bridgeWithinExpected({xy_mm:10,e_mm:1},{xy_mm:10,e_mm:1}));
  assert.ok(!bridgeWithinExpected({xy_mm:0,e_mm:0},{xy_mm:0,e_mm:0}));
  assert.ok(!bridgeWithinExpected({xy_mm:10,e_mm:1},{xy_mm:10,e_mm:NaN}));
  const bridgeReport={schema:1,source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,cases:bridgeCases,
    prior_flow098:flow098.totals[bridgeRole],
    internal_bridge_e_per_xy_ratio:bridgeRatio(bridgeBase.totals[bridgeRole],bridgeOfficial.totals[bridgeRole]),
    limits:'Restricted numeric witness; bridge spacing and stroke counts may change; no effective default or native parity inference.',
    native_desktop_parity:false,printer_ready:false};
  await writeFile(parityDir+'/restricted-cr10-bridge-flow-coupling.json',JSON.stringify(bridgeReport,null,2)+'\n');
  console.log('WASM_CR10_BRIDGE_FLOW_COUPLING '+JSON.stringify(bridgeReport));
  assert.ok(bridgeWithinExpected(bridgeBase.totals[bridgeRole],bridgeOfficial.totals[bridgeRole]),
    'Official bridge_flow must scale tagged internal bridge E/XY on this thick bridge fixture');
  console.log('PASS: bridge_flow coupling to internal bridge E/XY, not native parity');

  // Raw CI-only witness: precise_outer_wall is not admitted by the restricted
  // override allow-list yet. Keep the validated process and exact same project,
  // then add only the source-pinned coBool at the native-json boundary.
  // Classic InnerOuter spacing changes from mean widths to mean spacings
  // (PerimeterGenerator.cpp, Flow.cpp) when the precise-wall toggle is disabled.
  const preciseFixed={...bridgeOfficial.process,wall_sequence:'inner wall/outer wall'};
  const preciseSlice=async flag=>page.evaluate(async ({bytes,process,config,flag})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname)||
       !['0','1'].includes(flag))throw new Error('Local isolated precise-wall diagnostic required');
    const {parseTestProcessOverrides}=await import('./scripts/test-process-profile.mjs');
    const {makeMultiStlProject}=await import('./scripts/multi-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const normalized=parseTestProcessOverrides(process);
    const project=makeMultiStlProject([{bytes:new Uint8Array(bytes)}]);
    const session=await globalThis.__layerDiagnosticEngine.engine.createSession();
    try {
      await session.init(encode(config));
      await session.applyProfile('orca.native-json',encode({...normalized,precise_outer_wall:flag}));
      await session.setObjects(project.blob,project.manifest);
      const response=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',
        plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=response?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(response?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing precise-wall diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    } finally {await session.dispose();}
  },{bytes:Array.from(cube),process:preciseFixed,config:flow098.config,flag});
  // Coordinate-sensitive witness for the selected tagged cube strokes.
  // Integer micrometres and ASCII decimal tokens permit independent native
  // reproduction. Hashes retain multiplicity; no coordinates/G-code archived.
  // Translation-normalized endpoint multisets under the eight signed XY
  // permutations. This is a diagnostic for the square cube only: no actual
  // rotation, reflection or translation is applied to the slicing input.
  const cr10Symmetries=[
    ['identity',(x,y)=>[x,y]],['rotate90',(x,y)=>[-y,x]],
    ['rotate180',(x,y)=>[-x,-y]],['rotate270',(x,y)=>[y,-x]],
    ['reflectX',(x,y)=>[-x,y]],['reflectY',(x,y)=>[x,-y]],
    ['swapXY',(x,y)=>[y,x]],['negSwapXY',(x,y)=>[-y,-x]]
  ];
  function cr10ShapeWitness(strokes,digest){
    const points=strokes.map(s=>s.map(p=>p.split(',').map(Number)));
    const normalized=transform=>{
      const mapped=points.map(s=>s.map(([x,y])=>transform(x,y)));
      let minX=Infinity,minY=Infinity;
      for(const s of mapped)for(const [x,y] of s){minX=Math.min(minX,x);minY=Math.min(minY,y);}
      return digest(mapped.map(s=>s.map(([x,y])=>[x-minX,y-minY].join(',')).sort().join('>')).sort());
    };
    // Squared integer lengths preserve multiplicity but discard location and
    // direction; useful as a separate, weaker diagnostic.
    const lengths=points.map(([[x1,y1],[x2,y2]])=>{
      const n=(x2-x1)**2+(y2-y1)**2;
      assert.ok(Number.isSafeInteger(n));
      return String(n);
    });
    const directions=points.map(([[x1,y1],[x2,y2]])=>{
      let dx=x2-x1,dy=y2-y1;
      if(dx<0||(dx===0&&dy<0)){dx=-dx;dy=-dy;}
      return [dx,dy].join(',');
    });
    return {strokes:strokes.length,
      length_squared_multiset_sha256:digest(lengths.sort()),
      undirected_vector_multiset_sha256:digest(directions.sort()),
      normalized_undirected_sha256:Object.fromEntries(
        cr10Symmetries.map(([key,transform])=>[key,normalized(transform)]))};
  }
  // A multiplicity-preserving coverage witness of quantized planar strokes.
  // Exact collinear split points cancel in the signed endpoint event map.
  // No path order, direction, E values, or raw coordinates are archived.
  function cr10CoverageWitness(strokes,digest){
    const lines=new Map(),points=new Map();
    const gcd=(a,b)=>{while(b){[a,b]=[b,a%b];}return a;};
    let length=0;
    for(const stroke of strokes){
      const [[x1,y1],[x2,y2]]=stroke.map(p=>p.split(',').map(Number));
      assert.ok([x1,y1,x2,y2].every(Number.isSafeInteger));
      let dx=x2-x1,dy=y2-y1;
      length+=Math.hypot(dx,dy);
      if(dx===0&&dy===0){
        const key=stroke[0];points.set(key,(points.get(key)||0)+1);continue;
      }
      const g=gcd(Math.abs(dx),Math.abs(dy));
      dx/=g;dy/=g;
      if(dx<0||(dx===0&&dy<0)){dx=-dx;dy=-dy;}
      const offset=dx*y1-dy*x1,t1=dx*x1+dy*y1,t2=dx*x2+dy*y2;
      assert.ok([offset,t1,t2].every(Number.isSafeInteger));
      const key=[dx,dy,offset].join(',');
      if(!lines.has(key))lines.set(key,new Map());
      const events=lines.get(key),lo=Math.min(t1,t2),hi=Math.max(t1,t2);
      events.set(lo,(events.get(lo)||0)+1);
      events.set(hi,(events.get(hi)||0)-1);
    }
    const tokens=[];
    for(const [key,events] of lines){
      let multiplicity=0;
      for(const [t,delta] of [...events].sort((a,b)=>a[0]-b[0])){
        if(!delta)continue;
        multiplicity+=delta;
        assert.ok(multiplicity>=0);
        tokens.push('L:'+key+':'+t+':'+delta);
      }
      assert.equal(multiplicity,0);
    }
    for(const [key,count] of points)tokens.push('P:'+key+':'+count);
    assert.ok(Number.isSafeInteger(Math.round(length)));
    return {strokes:strokes.length,quantized_length_um:Math.round(length),
      collapsed_strokes:[...points.values()].reduce((a,b)=>a+b,0),
      collinear_coverage_sha256:digest(tokens.sort())};
  }
  const coverageDigest=tokens=>createHash('sha256').update(tokens.join('\n'),'ascii').digest('hex');
  const cov=strokes=>cr10CoverageWitness(strokes,coverageDigest);
  const whole=cov([['0,0','600,800']]);
  const split=cov([['600,800','300,400'],['0,0','300,400']]);
  assert.equal(whole.collinear_coverage_sha256,split.collinear_coverage_sha256);
  assert.equal(whole.quantized_length_um,split.quantized_length_um);
  assert.equal(whole.quantized_length_um,1000);
  assert.notEqual(whole.strokes,split.strokes);
  assert.notEqual(whole.collinear_coverage_sha256,cov([['0,0','600,800'],['0,0','300,400']]).collinear_coverage_sha256);
  assert.notEqual(whole.collinear_coverage_sha256,cov([['1,0','601,800']]).collinear_coverage_sha256);
  assert.notEqual(whole.collinear_coverage_sha256,cov([['0,0','150,200'],['300,400','600,800']]).collinear_coverage_sha256);
  assert.equal(cov([['0,0','0,0']]).collapsed_strokes,1);
  assert.notEqual(cov([]).collinear_coverage_sha256,cov([['0,0','0,0']]).collinear_coverage_sha256);
  function cr10StrokeFingerprints(parsed, roles=allCr10Roles, gridUm=1, phaseUm=0, shapeOnly=false) {
    assert.ok([1,10,100].includes(gridUm)&&[0,gridUm/2].includes(phaseUm));
    assert.ok(Number.isInteger(phaseUm));
    assert.equal(parsed.skippedMalformedMotion,0);
    assert.equal(parsed.skippedArcs,0);
    assert.equal(parsed.renderedArcs,0);
    const layers=Array.from({length:100},(_,i)=>({z_um:200*(i+1),
      roles:Object.fromEntries(roles.map(role=>[role,[]]))}));
    const um=n=>{
      assert.ok(Number.isFinite(n)&&Math.abs(n)<=10000,'Invalid cube coordinate');
      // First reproduce the original integer-micrometre encoding, then bin
      // those integers. The shifted grid is a second boundary control.
      return Math.floor((Math.round(n*1000)+phaseUm)/gridUm+0.5);
    };
    let count=0;
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(!s.extrusion||!roles.includes(s.feature))continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      if(Math.hypot(s.x2-s.x1,s.y2-s.y1)<0.001||Math.abs(s.z1-s.z2)>0.0005)continue;
      const i=Math.round(s.z2/0.2)-1;
      assert.ok(i>=0&&i<100&&Math.abs(s.z2-(i+1)*0.2)<=0.0005);
      assert.ok(++count<=100000,'Cube fingerprint budget exceeded');
      const start=[um(s.x1),um(s.y1)].join(','),end=[um(s.x2),um(s.y2)].join(',');
      layers[i].roles[s.feature].push([start,end]);
    }
    const digest=tokens=>createHash('sha256').update(tokens.join('\n'),'ascii').digest('hex');
    return layers.map(l=>({z_um:l.z_um,roles:Object.fromEntries(roles.map(role=>{
      const strokes=l.roles[role],directed=strokes.map(p=>p.join('>'));
      const undirected=strokes.map(p=>[...p].sort().join('>'));
      if(shapeOnly==='coverage'){
        assert.equal(gridUm,1);assert.equal(phaseUm,0);
        return [role,cr10CoverageWitness(strokes,digest)];
      }
      if(shapeOnly){
        assert.equal(gridUm,1);assert.equal(phaseUm,0);
        return [role,cr10ShapeWitness(strokes,digest)];
      }
      return [role,{strokes:strokes.length,
        ordered_directed_sha256:digest(directed),
        unordered_directed_sha256:digest([...directed].sort()),
        unordered_undirected_sha256:digest(undirected.sort())}];
    }))}));
  }
  const fingerprintA=synthShell('outer wall',0.2);
  const fingerprintB={...fingerprintA,y1:2,y2:2};
  const fingerprintReverse={...fingerprintA,x1:fingerprintA.x2,x2:fingerprintA.x1};
  const fingerprintOf=segments=>cr10StrokeFingerprints(syntheticShell(segments))[0].roles['outer wall'];
  const fpAB=fingerprintOf([fingerprintA,fingerprintB]),fpBA=fingerprintOf([fingerprintB,fingerprintA]);
  assert.notEqual(fpAB.ordered_directed_sha256,fpBA.ordered_directed_sha256);
  assert.equal(fpAB.unordered_directed_sha256,fpBA.unordered_directed_sha256);
  const fpReverse=fingerprintOf([fingerprintReverse,fingerprintB]);
  assert.notEqual(fpAB.unordered_directed_sha256,fpReverse.unordered_directed_sha256);
  assert.equal(fpAB.unordered_undirected_sha256,fpReverse.unordered_undirected_sha256);
  assert.notEqual(fpAB.unordered_undirected_sha256,fingerprintOf([fingerprintA,fingerprintA]).unordered_undirected_sha256);
  assert.notEqual(fingerprintOf([fingerprintA]).unordered_undirected_sha256,
    fingerprintOf([{...fingerprintA,y1:1.01,y2:1.01}]).unordered_undirected_sha256);
  assert.equal(fingerprintOf([]).strokes,0);
  assert.throws(()=>fingerprintOf([{...fingerprintA,x1:NaN}]));
  const rawPreciseFingerprints={};
  const preciseCases={};
  for(const flag of ['1','0']){
    const code=await preciseSlice(flag),parsed=parseGcodeToolpaths(code);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=shellRoleCensus(parsed,allCr10Roles);
    rawPreciseFingerprints[flag]=cr10StrokeFingerprints(parsed);
    preciseCases[flag]={layers,totals:flowTotals(layers),
      decoded_gcode_utf8_sha256:createHash('sha256').update(code,'utf8').digest('hex')};
  }
  const expectedInnerGain=8*0.2*(1-Math.PI/4);
  const preciseGainMatches=(a,b)=>a.strokes===4&&b.strokes===4&&
    Number.isFinite(a.xy_mm)&&Number.isFinite(b.xy_mm)&&a.xy_mm>0&&b.xy_mm>0&&
    Math.abs(b.xy_mm-a.xy_mm-expectedInnerGain)<=0.006;
  const preciseMock={strokes:4,xy_mm:74.8};
  assert.ok(preciseGainMatches(preciseMock,{...preciseMock,xy_mm:75.144}));
  assert.ok(!preciseGainMatches(preciseMock,preciseMock));
  assert.ok(!preciseGainMatches(preciseMock,{...preciseMock,xy_mm:NaN}));
  assert.ok(!preciseGainMatches(preciseMock,{strokes:0,xy_mm:75.144}));
  assert.ok(!preciseGainMatches(preciseMock,{...preciseMock,xy_mm:74.456}));
  const preciseOn=preciseCases['1'],preciseOff=preciseCases['0'];
  const innerRole='inner wall';
  const preciseDeltas=preciseOn.layers.map((l,i)=>{
    const a=l.roles[innerRole],b=preciseOff.layers[i].roles[innerRole];
    assert.equal(l.z_um,preciseOff.layers[i].z_um);
    return {z_um:l.z_um,on:a,off:b,xy_delta_mm:b.xy_mm-a.xy_mm,
      matches_expected:preciseGainMatches(a,b)};
  });
  const preciseReport={schema:1,source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,fixed_process:preciseFixed,expected_inner_xy_gain_mm:expectedInnerGain,
    cases:preciseCases,inner_wall_deltas:preciseDeltas,
    limits:'Raw isolated CI witness only; same outer bounds are not stroke identity; no inference of omitted defaults, full native profile parity or print safety.',
    native_desktop_parity:false,printer_ready:false};
  await writeFile(parityDir+'/cr10-raw-precise-wall-spacing.json',JSON.stringify(preciseReport,null,2)+'\n');
  console.log('WASM_CR10_PRECISE_WALL_SPACING '+JSON.stringify({
    expected_inner_xy_gain_mm:expectedInnerGain,matching_normal_layers:preciseDeltas.slice(1,99).filter(l=>l.matches_expected).length,
    first:preciseDeltas[0],middle:preciseDeltas[49],last:preciseDeltas[99],
    on:preciseOn.totals,off:preciseOff.totals}));
  // Normal-height layers only; the first layer has separate width/foot
  // settings and the last layer has official single-wall top enabled.
  assert.ok(preciseDeltas.slice(1,99).every(l=>l.matches_expected),
    'Disabling precise_outer_wall must expand the classic square inner path by the rounded-rectangle spacing prediction');
  assert.equal(preciseDeltas[99].on.strokes,0);
  assert.equal(preciseDeltas[99].off.strokes,0);
  console.log('PASS: raw precise-wall spacing response, not restricted admission or native parity');

  // Reuse the exact raw witness as the reference, but now exercise the real
  // restricted adapter (including the profile collection + manual merge).
  // Compare tagged per-height role counts/lengths/E, not G-code byte equality.
  const restrictedPreciseCases={};
  const restrictedPreciseFingerprints={};
  // The native diagnostic matched all wall strata but 96 infill strata
  // differed at 1 um. Keep the original hashes; collect independent coarser
  // grids on the exact same restricted OFF output without a new slice.
  const resolutionGrids=[[10,0],[10,5],[100,0],[100,50]];
  const resolutionFingerprint=(segments,g,p)=>cr10StrokeFingerprints(
    syntheticShell(segments),allCr10Roles,g,p)[0].roles['outer wall'];
  const resA={...fingerprintA,x1:1.001,x2:2.001,y1:3.001,y2:3.001};
  const shiftRes=(s,d)=>({...s,x1:s.x1+d,x2:s.x2+d,y1:s.y1+d,y2:s.y2+d});
  const resTiny=shiftRes(resA,0.001),resLarge=shiftRes(resA,0.2);
  assert.notEqual(resolutionFingerprint([resA],1,0).ordered_directed_sha256,
    resolutionFingerprint([resTiny],1,0).ordered_directed_sha256);
  for(const [g,p] of resolutionGrids){
    const a=resolutionFingerprint([resA],g,p);
    assert.equal(a.ordered_directed_sha256,resolutionFingerprint([resTiny],g,p).ordered_directed_sha256);
    assert.notEqual(a.ordered_directed_sha256,resolutionFingerprint([resLarge],g,p).ordered_directed_sha256);
    assert.equal(a.strokes,1);
    assert.notEqual(a.unordered_directed_sha256,
      resolutionFingerprint([{...resA,x1:resA.x2,x2:resA.x1}],g,p).unordered_directed_sha256);
    assert.equal(resolutionFingerprint([],g,p).strokes,0);
  }
  // At 10 um a 1 um change across an unshifted bin boundary is
  // detected there but can disappear on the shifted grid.
  const edgeA={...resA,x1:1.004},edgeB={...resA,x1:1.005};
  assert.notEqual(resolutionFingerprint([edgeA],10,0).ordered_directed_sha256,
    resolutionFingerprint([edgeB],10,0).ordered_directed_sha256);
  assert.equal(resolutionFingerprint([edgeA],10,5).ordered_directed_sha256,
    resolutionFingerprint([edgeB],10,5).ordered_directed_sha256);
  const shapeOf=segments=>cr10StrokeFingerprints(
    syntheticShell(segments),allCr10Roles,1,0,true)[0].roles['outer wall'];
  const shapeA={...resA,x1:1,x2:3,y1:2,y2:2};
  const shapeB={...resA,x1:1,x2:1,y1:2,y2:5};
  const shape=shapeOf([shapeA,shapeB]);
  const moveShape=(s,transform)=>{
    const [x1,y1]=transform(s.x1,s.y1),[x2,y2]=transform(s.x2,s.y2);
    return {...s,x1,y1,x2,y2};
  };
  const translated=shapeOf([shapeA,shapeB].map(s=>moveShape(s,(x,y)=>[x+4,y-7])));
  assert.deepEqual(shape,translated);
  const reflected=shapeOf([shapeA,shapeB].map(s=>moveShape(s,(x,y)=>[-x,y])));
  assert.notEqual(shape.normalized_undirected_sha256.identity,reflected.normalized_undirected_sha256.identity);
  assert.equal(shape.normalized_undirected_sha256.reflectX,reflected.normalized_undirected_sha256.identity);
  const rotated=shapeOf([shapeA,shapeB].map(s=>moveShape(s,(x,y)=>[-y,x])));
  assert.equal(shape.normalized_undirected_sha256.rotate90,rotated.normalized_undirected_sha256.identity);
  assert.equal(shape.length_squared_multiset_sha256,rotated.length_squared_multiset_sha256);
  assert.notEqual(shape.undirected_vector_multiset_sha256,rotated.undirected_vector_multiset_sha256);
  assert.notEqual(shapeOf([shapeA,shapeA]).length_squared_multiset_sha256,shape.length_squared_multiset_sha256);
  assert.equal(shapeOf([]).normalized_undirected_sha256.identity,createHash('sha256').update('').digest('hex'));
  let restrictedShape=null;
  let restrictedResolution=null;
  for(const flag of ['1','0']){
    const process={...preciseFixed};
    // Keep all existing manual controls, except the three witnessed fields
    // supplied through a real synthetic parent/child resolver.
    delete process.wall_generator;delete process.wall_sequence;
    const inheritedProcess={parent:{layer_height:0.2,wall_generator:'classic',
      wall_sequence:'inner wall/outer wall',precise_outer_wall:'1'},
      child:flag==='0'?{precise_outer_wall:'0'}:{},expected:flag};
    const {text,config}=await flowWitness('0.98',process,cube,inheritedProcess);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=shellRoleCensus(parsed,allCr10Roles);
    assert.equal(layers.length,100);
    let compared=0;
    for(const [i,layer] of layers.entries()){
      const raw=preciseCases[flag].layers[i];
      assert.equal(layer.z_um,raw.z_um);
      for(const role of allCr10Roles){
        const a=raw.roles[role],b=layer.roles[role];
        assert.ok(sameFlowGeometry(a,b),`Restricted precise-wall XY/count mismatch: ${flag}/${layer.z_um}/${role}`);
        assert.ok(Number.isFinite(a.e_mm)&&Number.isFinite(b.e_mm)&&Math.abs(a.e_mm-b.e_mm)<=0.0001,
          `Restricted precise-wall E mismatch: ${flag}/${layer.z_um}/${role}`);
        compared++;
      }
    }
    assert.equal(compared,800);
    restrictedPreciseFingerprints[flag]=cr10StrokeFingerprints(parsed);
    if(flag==='0'){
      restrictedShape=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,true);
      for(const [i,l] of restrictedShape.entries()){
        const exact=restrictedPreciseFingerprints[flag][i];
        assert.equal(l.z_um,exact.z_um);
        for(const role of allCr10Roles)assert.equal(l.roles[role].strokes,exact.roles[role].strokes);
      }
      restrictedResolution=resolutionGrids.map(([grid_um,phase_um])=>({
        grid_um,phase_um,layers:cr10StrokeFingerprints(parsed,allCr10Roles,grid_um,phase_um)}));
      for(const grid of restrictedResolution){
        for(const [i,l] of grid.layers.entries()){
          const exact=restrictedPreciseFingerprints[flag][i];
          assert.equal(l.z_um,exact.z_um);
          for(const role of allCr10Roles)assert.equal(l.roles[role].strokes,exact.roles[role].strokes);
        }
      }
    }
    restrictedPreciseCases[flag]={compared_strata:compared,totals:flowTotals(layers),
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  await writeFile(parityDir+'/cr10-restricted-precise-wall-spacing.json',JSON.stringify({
    schema:1,source_stl_sha256:allCr10Witness.source_stl_sha256,
    fixed_process:preciseFixed,explicit_init:flow098.config,cases:restrictedPreciseCases,
    limits:'Restricted adapter versus raw localhost diagnostic, not desktop or exact stroke parity.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_RESTRICTED_PRECISE_WALL '+JSON.stringify(restrictedPreciseCases));
  console.log('PASS: restricted precise-wall matches 1600 raw role-height aggregates, not native parity');

  // Record the full role-height hash grid from the already computed slices.
  // An empty stratum is not evidence of matching deposition.
  const fingerprintKeys=['ordered_directed_sha256','unordered_directed_sha256','unordered_undirected_sha256'];
  const fingerprintComparisons={};
  for(const flag of ['1','0']){
    const raw=rawPreciseFingerprints[flag],restricted=restrictedPreciseFingerprints[flag];
    const totals={active_strata:0,...Object.fromEntries(fingerprintKeys.map(k=>[k,0]))};
    for(const [i,l] of raw.entries()){
      assert.equal(l.z_um,restricted[i].z_um);
      for(const role of allCr10Roles){
        const a=l.roles[role],b=restricted[i].roles[role];
        assert.equal(a.strokes,preciseCases[flag].layers[i].roles[role].strokes);
        assert.equal(b.strokes,a.strokes);
        if(a.strokes===0)continue;
        totals.active_strata++;
        for(const k of fingerprintKeys)if(a[k]===b[k])totals[k]++;
      }
    }
    assert.ok(totals.active_strata>=100);
    fingerprintComparisons[flag]=totals;
  }
  await writeFile(parityDir+'/cr10-precise-wall-stroke-fingerprints.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    fixed_process:preciseFixed,explicit_init:flow098.config,roles:allCr10Roles,
    coordinate_encoding:'Round XY to integer micrometres (floor(x*1000+0.5)); x,y>x,y ASCII tokens; LF separator, no trailing LF; ASCII lexical sort for unordered forms and endpoint reversal.',
    filter:'Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; selected roles only.',
    cases:Object.fromEntries(['0','1'].map(flag=>[flag,{
      raw:rawPreciseFingerprints[flag],restricted:restrictedPreciseFingerprints[flag],
      decoded_gcode_utf8_sha256:{raw:preciseCases[flag].decoded_gcode_utf8_sha256,restricted:restrictedPreciseCases[flag].decoded_gcode_utf8_sha256},
      active_strata_comparison:fingerprintComparisons[flag]}])),
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_STROKE_FINGERPRINT_COMPARISON '+JSON.stringify(fingerprintComparisons));
  assert.equal(restrictedResolution?.length,4);
  await writeFile(parityDir+'/cr10-restricted-stroke-resolution.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    fixed_process:{...preciseFixed,precise_outer_wall:'0'},explicit_init:flow098.config,
    decoded_gcode_utf8_sha256:restrictedPreciseCases['0'].decoded_gcode_utf8_sha256,
    roles:allCr10Roles,
    encoding:'First round XY to integer micrometres u=floor(mm*1000+0.5), then bin=floor((u+phase_um)/grid_um+0.5). Same ASCII endpoint tokens, sorting and hashing as exact witness.',
    filter:'Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; selected roles only.',
    grids:restrictedResolution,
    limits:'Coarse bin agreement is not a metric tolerance or exact geometry; bin boundaries can split nearby points. No native comparison, E, speed, travel or print parity.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('PASS: four coarse-grid CR-10 restricted fingerprints; native comparison pending');
  assert.equal(restrictedShape?.length,100);
  await writeFile(parityDir+'/cr10-restricted-stroke-shape.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    fixed_process:{...preciseFixed,precise_outer_wall:'0'},explicit_init:flow098.config,
    decoded_gcode_utf8_sha256:restrictedPreciseCases['0'].decoded_gcode_utf8_sha256,
    roles:allCr10Roles,transforms:cr10Symmetries.map(([key])=>key),
    encoding:'Round XY to integer micrometres; transform signed XY permutation; subtract per-stratum minimum X and Y; ASCII x,y>x,y tokens, endpoint and stroke lexical sorting; LF SHA-256. Vector tokens use canonical undirected integer dx,dy; squared lengths use integer decimal tokens. Both sorted with duplicates.',
    filter:'Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; selected roles only.',
    layers:restrictedShape,
    limits:'Translation and signed permutation hashes diagnose quantized shape only, discard absolute placement, direction and order. No metric tolerance, cause attribution, native comparison or print parity.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('PASS: restricted CR-10 stroke shape witness; native comparison pending');

  // Reverse the native quarter-turn intervention on the same restricted cube.
  // Explicit 45 and 135 differ in exactly one key. The omitted reference is
  // not evidence of the effective default, template or model-alignment mode.
  assert.equal(preciseFixed.sparse_infill_pattern,'grid');
  assert.ok(!Object.hasOwn(preciseFixed,'infill_direction'));
  function gridAngleTransitions(base,candidate){
    assert.equal(base.length,100);assert.equal(candidate.length,100);
    const rows=[];
    for(const [i,l] of base.entries()){
      assert.equal(l.z_um,candidate[i].z_um);
      for(const role of allCr10Roles){
        const a=l.roles[role],b=candidate[i].roles[role];
        const equal=a.strokes===b.strokes&&fingerprintKeys.every(k=>a[k]===b[k]);
        if(['outer wall','inner wall'].includes(role))assert.ok(equal,'Grid angle changed wall control');
        rows.push({z_um:l.z_um,role,baseline_strokes:a.strokes,candidate_strokes:b.strokes,
          ordered_match:a.ordered_directed_sha256===b.ordered_directed_sha256&&a.strokes===b.strokes,
          undirected_match:a.unordered_undirected_sha256===b.unordered_undirected_sha256&&a.strokes===b.strokes});
      }
    }
    const sparse=rows.filter(r=>r.role==='sparse infill'&&(r.baseline_strokes||r.candidate_strokes));
    assert.ok(sparse.length>0&&sparse.some(r=>r.baseline_strokes>0)&&sparse.some(r=>r.candidate_strokes>0));
    return {active_sparse_strata:sparse.length,ordered_matches:sparse.filter(r=>r.ordered_match).length,
      undirected_matches:sparse.filter(r=>r.undirected_match).length,rows};
  }
  const gridMock=segments=>cr10StrokeFingerprints(syntheticShell(segments));
  const gridMockA={...fingerprintA,feature:'sparse infill'};
  const gridMockB={...fingerprintB,feature:'sparse infill'};
  const gridMockBase=gridMock([fingerprintA,gridMockA]);
  assert.equal(gridAngleTransitions(gridMockBase,gridMockBase).ordered_matches,1);
  assert.equal(gridAngleTransitions(gridMockBase,gridMock([fingerprintA,gridMockB])).ordered_matches,0);
  assert.throws(()=>gridAngleTransitions(gridMockBase,gridMock([fingerprintB,gridMockA])));
  assert.throws(()=>gridAngleTransitions(gridMock([]),gridMock([])));
  const gridAngleCases={};
  for(const angle of ['45','135']){
    const process={...preciseFixed,precise_outer_wall:'0',infill_direction:angle};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed);
    const census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    gridAngleCases[angle]={process,layers,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex'),
      against_omitted:gridAngleTransitions(restrictedPreciseFingerprints['0'],layers)};
  }
  assert.deepEqual(gridAngleCases['135'].process,{...gridAngleCases['45'].process,infill_direction:'135'});
  const explicitGridTransition=gridAngleTransitions(gridAngleCases['45'].layers,gridAngleCases['135'].layers);
  await writeFile(parityDir+'/cr10-restricted-grid-angle.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,omitted_reference_sha256:restrictedPreciseCases['0'].decoded_gcode_utf8_sha256,
    cases:gridAngleCases,explicit_transition:explicitGridTransition,
    limits:'Same restricted cube, explicit angle only; no inference of omitted default, full profile, native parity or print safety.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_GRID_ANGLE '+JSON.stringify({
    against_omitted:Object.fromEntries(Object.entries(gridAngleCases).map(([k,v])=>{
      const {rows,...summary}=v.against_omitted;return [k,summary];
    })),
    explicit_transition:Object.fromEntries(Object.entries(explicitGridTransition).filter(([k])=>k!=='rows'))}));
  console.log('PASS: restricted CR-10 explicit grid angle intervention measured; native comparison pending');

  // Isolate the missing sparse rotation-template setting in the same CR-10
  // restricted grid fixture, not the separate rectilinear template test.
  // Upstream Fill.cpp switches fixed_angle when the template is nonempty.
  // An unchanged clear is a valid result; do not infer an omitted default.
  assert.ok(!Object.hasOwn(preciseFixed,'sparse_infill_rotate_template'));
  const gridTemplateCases={};
  for(const [label,angle,template] of [
    ['clear45','45',''],['clear135','135',''],['list45','45','0,30']
  ]){
    const process={...gridAngleCases[angle].process,sparse_infill_rotate_template:template};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed);
    const census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    // Reuse the existing square slices; retain ordered fingerprints alongside
    // the multiplicity-preserving collinear witness for native pairing.
    const coverage_layers=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage');
    assert.equal(coverage_layers.length,layers.length);
    for(const [i,l] of coverage_layers.entries()){
      assert.equal(l.z_um,layers[i].z_um);
      for(const role of allCr10Roles)
        assert.equal(l.roles[role].strokes,layers[i].roles[role].strokes);
    }
    gridTemplateCases[label]={process,layers,coverage_layers,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex'),
      against_omitted_template:gridAngleTransitions(gridAngleCases[angle].layers,layers)};
  }
  // Equal undirected strokes must yield equal coverage, even if their
  // traversal direction/order differs. A mismatch is diagnostic, not failure.
  function squareCoverageResponse(left,right){
    assert.equal(left.layers.length,right.layers.length);
    const result={active_strata:0,coverage_matches:0,exact_mismatches_with_equal_coverage:0,
      sum_abs_length_delta_um:0,sparse_coverage_mismatch_z_um:[]};
    for(const [i,l] of left.layers.entries()){
      const r=right.layers[i],lc=left.coverage_layers[i],rc=right.coverage_layers[i];
      assert.equal(l.z_um,r.z_um);
      assert.equal(l.z_um,lc.z_um);
      assert.equal(l.z_um,rc.z_um);
      for(const role of allCr10Roles){
        const a=l.roles[role],b=r.roles[role],ca=lc.roles[role],cb=rc.roles[role];
        if(!a.strokes&&!b.strokes)continue;
        result.active_strata++;
        const same=ca.collinear_coverage_sha256===cb.collinear_coverage_sha256;
        if(a.unordered_undirected_sha256===b.unordered_undirected_sha256)assert.ok(same);
        const delta=Math.abs(ca.quantized_length_um-cb.quantized_length_um);
        result.sum_abs_length_delta_um+=delta;
        if(same){
          assert.ok(delta<=1);
          result.coverage_matches++;
          if(a.ordered_directed_sha256!==b.ordered_directed_sha256)result.exact_mismatches_with_equal_coverage++;
        }else if(role==='sparse infill')result.sparse_coverage_mismatch_z_um.push(l.z_um);
      }
    }
    return result;
  }
  const squareMock=segments=>{
    const parsed=syntheticShell(segments);
    return {layers:cr10StrokeFingerprints(parsed),
      coverage_layers:cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage')};
  };
  const squareMockBase=squareMock([gridMockA]);
  const squareMockChanged=squareMock([gridMockB]);
  assert.equal(squareCoverageResponse(squareMockBase,squareMockBase).coverage_matches,1);
  assert.equal(squareCoverageResponse(squareMockBase,squareMockChanged).coverage_matches,0);
  assert.deepEqual(squareCoverageResponse(squareMockBase,squareMockChanged).sparse_coverage_mismatch_z_um,[200]);
  const squareCoverageResponses={
    clear_angle:squareCoverageResponse(gridTemplateCases.clear45,gridTemplateCases.clear135),
    list_vs_clear:squareCoverageResponse(gridTemplateCases.clear45,gridTemplateCases.list45)};
  const squareSelf=squareCoverageResponse(gridTemplateCases.clear45,gridTemplateCases.clear45);
  assert.equal(squareSelf.active_strata,300);
  assert.equal(squareSelf.coverage_matches,squareSelf.active_strata);
  assert.equal(squareSelf.exact_mismatches_with_equal_coverage,0);
  assert.equal(squareSelf.sum_abs_length_delta_um,0);
  assert.deepEqual(squareSelf.sparse_coverage_mismatch_z_um,[]);
  const gridTemplateTransitions={
    clear_angle:gridAngleTransitions(gridTemplateCases.clear45.layers,gridTemplateCases.clear135.layers),
    list_vs_clear:gridAngleTransitions(gridTemplateCases.clear45.layers,gridTemplateCases.list45.layers)};
  assert.deepEqual(gridTemplateCases.list45.process,
    {...gridTemplateCases.clear45.process,sparse_infill_rotate_template:'0,30'});
  assert.deepEqual(gridTemplateCases.clear135.process,
    {...gridTemplateCases.clear45.process,infill_direction:'135'});
  const summarizeGridTemplate=({rows,...summary})=>({...summary,
    changed_sparse_z_um:rows.filter(r=>r.role==='sparse infill'&&
      (r.baseline_strokes||r.candidate_strokes)&&!r.ordered_match).map(r=>r.z_um)});
  assert.deepEqual(summarizeGridTemplate(gridAngleTransitions(gridMockBase,gridMockBase)).changed_sparse_z_um,[]);
  assert.deepEqual(summarizeGridTemplate(gridAngleTransitions(gridMockBase,
    gridMock([fingerprintA,gridMockB]))).changed_sparse_z_um,[200]);
  await writeFile(parityDir+'/cr10-restricted-grid-template.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,reference_gcode_digests:Object.fromEntries(
      Object.entries(gridAngleCases).map(([k,v])=>[k,v.decoded_gcode_utf8_sha256])),
    cases:gridTemplateCases,transitions:gridTemplateTransitions,
    coverage_responses:squareCoverageResponses,
    limits:'Explicit empty and existing allowlisted list in the same grid fixture. No default, fixed-angle cause, full native parity or print safety inference.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_GRID_TEMPLATE '+JSON.stringify({
    against_omitted_template:Object.fromEntries(Object.entries(gridTemplateCases).map(
      ([k,v])=>[k,summarizeGridTemplate(v.against_omitted_template)])),
    transitions:Object.fromEntries(Object.entries(gridTemplateTransitions).map(
      ([k,v])=>[k,summarizeGridTemplate(v)]))}));
  console.log('WASM_CR10_SQUARE_COVERAGE '+JSON.stringify(squareCoverageResponses));
  console.log('PASS: CR-10 explicit sparse template isolation measured; native comparison pending');

  // Exercise the restricted localhost adapter, not a fixture-only injection.
  // Observe and assert the native JSON wire value without modifying the payload.
  const alignProcess=gridTemplateCases.clear45.process;
  assert.ok(!Object.hasOwn(alignProcess,'align_infill_direction_to_model'));
  const alignSlice=async (flag,viewerElements=null)=>page.evaluate(async ({bytes,process,flag,viewerElements})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname)||
       !['0','1'].includes(flag))throw new Error('Local isolated model-alignment diagnostic required');
    const {sliceMultiStlWithEngine,makeRestrictedInitConfig}=await import('./scripts/slice-stl.mjs');
    const collection={machine:{settings:{nozzle_diameter:0.4,printable_height:250}},
      filament:{settings:{nozzle_temperature:220,bed_temperature:55,filament_flow_ratio:['0.98']}},
      process:{settings:{layer_height:0.2}}};
    let applied=0;
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const wrapper={createSession:async()=>{
      const session=await engine.createSession();
      return {
        init:(...args)=>session.init(...args),
        setObjects:(...args)=>session.setObjects(...args),
        slice:(...args)=>session.slice(...args),
        getAsset:(...args)=>session.getAsset(...args),
        dispose:()=>session.dispose(),
        applyProfile:(kind,payload)=>{
          if(kind!=='orca.native-json'||++applied!==1)throw new Error('Unexpected alignment diagnostic profile');
          const data=JSON.parse(new TextDecoder().decode(payload));
          if(data.align_infill_direction_to_model!==flag)throw new Error('Restricted alignment forwarding mismatch');
          return session.applyProfile(kind,payload);
        }
      };
    }};
    // The rotated positive control now exercises inherited profile resolution,
    // while the unrotated cases retain the independently tested manual path.
    let overrides={...process,align_infill_direction_to_model:flag};
    if(viewerElements!==null){
      const {resolveOrcaProfileFamily}=await import('./scripts/orca-profile-collection.mjs');
      const inherited=resolveOrcaProfileFamily([
        {type:'process',name:'alignment parent',layer_height:'0.2',align_infill_direction_to_model:'1'},
        {type:'process',name:'alignment child',inherits:'alignment parent',
          ...(flag==='0'?{align_infill_direction_to_model:'0'}:{})}
      ],'process','alignment child');
      if(inherited.settings.align_infill_direction_to_model!==flag||
         inherited.unsupported.includes('align_infill_direction_to_model'))
        throw new Error('Inherited alignment diagnostic resolution mismatch');
      collection.process=inherited;
      overrides={...process};
    }
    const result=await sliceMultiStlWithEngine(wrapper,[{bytes:new Uint8Array(bytes),viewerElements}],null,
      overrides,collection);
    if(applied!==1)throw new Error('Alignment diagnostic did not apply exactly once');
    return {text:new TextDecoder().decode(result.gcode),config:makeRestrictedInitConfig(collection)};
  },{bytes:Array.from(cube),process:alignProcess,flag,viewerElements});
  const alignmentCases={};
  for(const flag of ['0','1']){
    const {text,config}=await alignSlice(flag);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed);
    const census=shellRoleCensus(parsed,allCr10Roles);
    const coverage_layers=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage');
    for(const [i,l] of layers.entries())for(const role of allCr10Roles){
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
      assert.equal(l.roles[role].strokes,coverage_layers[i].roles[role].strokes);
    }
    const item={process:{...alignProcess,align_infill_direction_to_model:flag},layers,coverage_layers,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
    assert.equal(squareCoverageResponse(item,item).active_strata,300);
    alignmentCases[flag]=item;
  }
  assert.deepEqual(alignmentCases['1'].process,
    {...alignmentCases['0'].process,align_infill_direction_to_model:'1'});
  const alignmentResponses={};
  for(const [name,a,b] of [
    ['omitted_vs_off',gridTemplateCases.clear45,alignmentCases['0']],
    ['omitted_vs_on',gridTemplateCases.clear45,alignmentCases['1']],
    ['off_vs_on',alignmentCases['0'],alignmentCases['1']]
  ]){
    const transition=gridAngleTransitions(a.layers,b.layers);
    alignmentResponses[name]={...summarizeGridTemplate(transition),coverage:squareCoverageResponse(a,b)};
    assert.equal(alignmentResponses[name].active_sparse_strata,91);
  }
  await writeFile(parityDir+'/cr10-grid-model-alignment.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,reference_gcode_sha256:gridTemplateCases.clear45.decoded_gcode_utf8_sha256,
    cases:alignmentCases,responses:alignmentResponses,
    limits:'Explicit raw coBool on the same unrotated square. A null response cannot establish forwarding on rotated instances or effective defaults; no native parity or print safety.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_GRID_MODEL_ALIGNMENT '+JSON.stringify(alignmentResponses));
  console.log('PASS: CR-10 raw model-alignment switch isolation measured; native comparison pending');

  // Rotate the original instance about its XY center, not STL vertices.
  // A 30-degree turn is distinct from the Grid pattern's 90-degree symmetry.
  const rotationDegrees=30,theta=rotationDegrees*Math.PI/180;
  const rc=Math.cos(theta),rs=Math.sin(theta);
  const rotatedViewer=[rc,rs,0,0,-rs,rc,0,0,0,0,1,0,
    10-10*rc+10*rs,10-10*rs-10*rc,0,1];
  const rotatedCases={};
  // Length-weighted 5-degree bins modulo 90 for long planar sparse moves.
  function sparseOrientation(parsed){
    const bins=Array(18).fill(0);
    for(const l of parsed.layers)for(const q of l.segments){
      if(q.feature!=='sparse infill'||q.extrusion!==true||q.sourceMotion!=='G1')continue;
      const dx=q.x2-q.x1,dy=q.y2-q.y1,len=Math.hypot(dx,dy);
      if(!Number.isFinite(len)||len<2||Math.abs(q.z2-q.z1)>0.0005)continue;
      const deg=Math.atan2(dy,dx)*180/Math.PI;
      const index=Math.floor((((deg%90)+90)%90+2.5)/5)%18;
      bins[index]+=len;
    }
    return bins.map(v=>Math.round(v*1000));
  }
  const orientationFixture=deg=>({layers:[{segments:[{feature:'sparse infill',
    extrusion:true,sourceMotion:'G1',x1:0,y1:0,z1:0.2,
    x2:10*Math.cos(deg*Math.PI/180),y2:10*Math.sin(deg*Math.PI/180),z2:0.2}]}]});
  assert.equal(sparseOrientation(orientationFixture(45))[9],10000);
  assert.equal(sparseOrientation(orientationFixture(75))[15],10000);
  assert.deepEqual(sparseOrientation(orientationFixture(45)),sparseOrientation(orientationFixture(135)));
  for(const flag of ['0','1']){
    const {text,config}=await alignSlice(flag,rotatedViewer);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text),walls=outerWallLayerSpans(parsed);
    assert.equal(walls.length,100);
    for(const [i,w] of walls.entries()){
      const b=wallOfficial[i];
      assert.equal(w.z_um,b.z_um);
      assert.ok(Math.abs(w.x_span-b.x_span*(rc+rs))<0.15&&
        Math.abs(w.y_span-b.y_span*(rc+rs))<0.15,'Rotated wall envelope missing');
      assert.ok(Math.abs((w.xmin+w.xmax)/2-138)<0.15&&
        Math.abs((w.ymin+w.ymax)/2-138)<0.15,'Rotated wall center displaced');
    }
    const layers=cr10StrokeFingerprints(parsed);
    const coverage_layers=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage');
    const census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles){
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
      assert.equal(l.roles[role].strokes,coverage_layers[i].roles[role].strokes);
    }
    const orientation_um=sparseOrientation(parsed);
    assert.ok(orientation_um.reduce((a,b)=>a+b,0)>0,'No long sparse moves');
    rotatedCases[flag]={process:{...alignProcess,align_infill_direction_to_model:flag},
      layers,coverage_layers,orientation_um,walls,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  assert.deepEqual(rotatedCases['1'].process,{...rotatedCases['0'].process,align_infill_direction_to_model:'1'});
  const rotatedTransition=gridAngleTransitions(rotatedCases['0'].layers,rotatedCases['1'].layers);
  assert.equal(rotatedTransition.active_sparse_strata,91);
  const rotatedResponse={...summarizeGridTemplate(rotatedTransition),
    coverage:squareCoverageResponse(rotatedCases['0'],rotatedCases['1']),
    orientation_um:Object.fromEntries(Object.entries(rotatedCases).map(([k,v])=>[k,v.orientation_um]))};
  assert.equal(rotatedResponse.coverage.sparse_coverage_mismatch_z_um.length,91,'Alignment must change all witnessed sparse strata');
  for(const [flag,index] of [['0',9],['1',15]]){
    const bins=rotatedCases[flag].orientation_um;
    assert.equal(bins.indexOf(Math.max(...bins)),index,'Unexpected dominant Grid orientation after restricted forwarding');
  }
  await writeFile(parityDir+'/cr10-grid-rotated-model-alignment.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,rotationDegrees,viewerElements:rotatedViewer,
    orientation_encoding:'Length in um of planar G1 sparse strokes >=2 mm, nearest 5 degrees modulo 90',
    cases:rotatedCases,response:rotatedResponse,native_desktop_parity:false,printer_ready:false,
    limits:'Restricted localhost adapter forwarding on rotated CR-10 Grid; native prior diagnostic is not full profile or G-code parity.'
  },null,2)+'\n');
  console.log('WASM_CR10_ROTATED_MODEL_ALIGNMENT '+JSON.stringify(rotatedResponse));
  console.log('PASS: rotated CR-10 alignment response measured; native comparison pending');

  // Keep the official sparse angle and empty sparse template fixed; vary only
  // the already allowlisted solid direction. Record all roles, including any
  // unexpected sparse response, rather than assuming independent geometry.
  const solidDirectionBase=gridTemplateCases.clear45;
  assert.ok(!Object.hasOwn(solidDirectionBase.process,'solid_infill_direction'));
  function summarizeCr10RoleResponse(transition){
    return Object.fromEntries(allCr10Roles.map(role=>{
      const active=transition.rows.filter(r=>r.role===role&&(r.baseline_strokes||r.candidate_strokes));
      return [role,{active_strata:active.length,ordered_matches:active.filter(r=>r.ordered_match).length,
        undirected_matches:active.filter(r=>r.undirected_match).length,
        changed_z_um:active.filter(r=>!r.ordered_match).map(r=>r.z_um)}];
    }));
  }
  const syntheticSolidA={...fingerprintA,feature:'internal solid infill'};
  const syntheticSolidB={...fingerprintB,feature:'internal solid infill'};
  const syntheticSolidBase=gridMock([fingerprintA,gridMockA,syntheticSolidA]);
  const syntheticSolidChanged=gridMock([fingerprintA,gridMockA,syntheticSolidB]);
  const syntheticSolidReport=summarizeCr10RoleResponse(gridAngleTransitions(syntheticSolidBase,syntheticSolidChanged));
  assert.deepEqual(syntheticSolidReport['internal solid infill'].changed_z_um,[200]);
  assert.equal(syntheticSolidReport['sparse infill'].ordered_matches,1);
  assert.equal(syntheticSolidReport['bridge'].active_strata,0);
  const solidDirectionCases={};
  for(const angle of ['45','135']){
    const process={...solidDirectionBase.process,solid_infill_direction:angle};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed),census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    const transition=gridAngleTransitions(solidDirectionBase.layers,layers);
    const summary=summarizeCr10RoleResponse(transition);
    assert.ok(summary['internal solid infill'].active_strata>0);
    solidDirectionCases[angle]={process,layers,against_omitted:summary,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  assert.deepEqual(solidDirectionCases['135'].process,{...solidDirectionCases['45'].process,solid_infill_direction:'135'});
  const solidDirectionResponse=summarizeCr10RoleResponse(gridAngleTransitions(
    solidDirectionCases['45'].layers,solidDirectionCases['135'].layers));
  await writeFile(parityDir+'/cr10-restricted-solid-direction.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,reference_process:solidDirectionBase.process,
    reference_gcode_sha256:solidDirectionBase.decoded_gcode_utf8_sha256,
    cases:solidDirectionCases,explicit_transition:solidDirectionResponse,
    limits:'Single solid-angle intervention; no effective default, native parity or print safety inference.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_SOLID_DIRECTION '+JSON.stringify({
    against_omitted:Object.fromEntries(Object.entries(solidDirectionCases).map(([k,v])=>[k,v.against_omitted])),
    explicit_transition:solidDirectionResponse}));
  console.log('PASS: CR-10 explicit solid direction intervention measured; native comparison pending');

  // Fixed skin angles bypass the automatic solid-angle branch in pinned Fill.cpp.
  // Isolate one key at a time, with an explicit automatic (-1) reference.
  const skinBase=solidDirectionCases['45'];
  for(const key of ['top_layer_direction','bottom_layer_direction'])
    assert.ok(!Object.hasOwn(skinBase.process,key),'Expected omitted skin control: '+key);
  function skinResponse(base,candidate){
    const report=summarizeCr10RoleResponse(gridAngleTransitions(base,candidate));
    for(const role of ['top surface','bottom surface']){
      assert.ok(base.some(l=>l.roles[role].strokes>0),'Missing reference '+role);
      assert.ok(candidate.some(l=>l.roles[role].strokes>0),'Missing candidate '+role);
    }
    return report;
  }
  const mockTop={...fingerprintA,feature:'top surface'};
  const mockBottom={...fingerprintA,feature:'bottom surface'};
  const mockSkinBase=gridMock([fingerprintA,gridMockA,mockTop,mockBottom]);
  const mockSkinTop=gridMock([fingerprintA,gridMockA,{...fingerprintB,feature:'top surface'},mockBottom]);
  const mockSkinBottom=gridMock([fingerprintA,gridMockA,mockTop,{...fingerprintB,feature:'bottom surface'}]);
  assert.deepEqual(skinResponse(mockSkinBase,mockSkinTop)['top surface'].changed_z_um,[200]);
  assert.equal(skinResponse(mockSkinBase,mockSkinTop)['bottom surface'].ordered_matches,1);
  assert.deepEqual(skinResponse(mockSkinBase,mockSkinBottom)['bottom surface'].changed_z_um,[200]);
  assert.equal(skinResponse(mockSkinBase,mockSkinBottom)['top surface'].ordered_matches,1);
  assert.throws(()=>skinResponse(mockSkinBase,gridMock([fingerprintA,gridMockA,mockTop])));
  const skinCases={};
  for(const [label,top,bottom] of [['automatic','-1','-1'],['top0','0','-1'],['bottom0','-1','0']]){
    const process={...skinBase.process,top_layer_direction:top,bottom_layer_direction:bottom};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed),census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    skinCases[label]={process,layers,against_omitted:skinResponse(skinBase.layers,layers),
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  assert.deepEqual(skinCases.top0.process,{...skinCases.automatic.process,top_layer_direction:'0'});
  assert.deepEqual(skinCases.bottom0.process,{...skinCases.automatic.process,bottom_layer_direction:'0'});
  const skinTransitions={
    top_only:skinResponse(skinCases.automatic.layers,skinCases.top0.layers),
    bottom_only:skinResponse(skinCases.automatic.layers,skinCases.bottom0.layers)};
  await writeFile(parityDir+'/cr10-restricted-fixed-skin-direction.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,reference_process:skinBase.process,
    reference_gcode_sha256:skinBase.decoded_gcode_utf8_sha256,cases:skinCases,transitions:skinTransitions,
    limits:'Fixed top or bottom angle at 0 versus explicit -1; omitted settings and model alignment not inferred. Restricted fixture only.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_FIXED_SKIN_DIRECTION '+JSON.stringify({
    against_omitted:Object.fromEntries(Object.entries(skinCases).map(([k,v])=>[k,v.against_omitted])),
    transitions:skinTransitions}));
  console.log('PASS: CR-10 fixed skin direction interventions measured; native comparison pending');

  // Pinned Fill.cpp selects the solid template only when a fixed skin angle
  // does not override it. Keep the same cube, explicit automatic skins and
  // sparse settings; compare empty and literal template with the omitted case.
  const solidTemplateBase=skinCases.automatic;
  assert.ok(!Object.hasOwn(solidTemplateBase.process,'solid_infill_rotate_template'));
  function solidTemplateResponse(base,candidate){
    const report=skinResponse(base,candidate);
    for(const role of ['internal solid infill','sparse infill']){
      assert.ok(base.some(l=>l.roles[role].strokes>0),'Missing reference '+role);
      assert.ok(candidate.some(l=>l.roles[role].strokes>0),'Missing candidate '+role);
    }
    return report;
  }
  const mockSolidTemplateBase=gridMock([fingerprintA,gridMockA,mockTop,mockBottom,syntheticSolidA]);
  const mockSolidTemplateChanged=gridMock([fingerprintA,gridMockA,mockTop,mockBottom,syntheticSolidB]);
  const mockSolidTemplateReport=solidTemplateResponse(mockSolidTemplateBase,mockSolidTemplateChanged);
  assert.deepEqual(mockSolidTemplateReport['internal solid infill'].changed_z_um,[200]);
  assert.equal(mockSolidTemplateReport['sparse infill'].ordered_matches,1);
  assert.throws(()=>solidTemplateResponse(mockSolidTemplateBase,mockSkinBase));
  assert.deepEqual(solidTemplateResponse(mockSolidTemplateBase,mockSolidTemplateBase)['internal solid infill'].changed_z_um,[]);
  const solidTemplateCases={};
  for(const [label,template] of [['clear',''],['list','0,30']]){
    const process={...solidTemplateBase.process,solid_infill_rotate_template:template};
    const {text,config}=await flowWitness('0.98',process);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text);
    assert.ok(sameBounds(outerWallLayerSpans(parsed),wallOfficial));
    const layers=cr10StrokeFingerprints(parsed),census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    solidTemplateCases[label]={process,layers,against_omitted:solidTemplateResponse(solidTemplateBase.layers,layers),
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  assert.deepEqual(solidTemplateCases.list.process,{...solidTemplateCases.clear.process,solid_infill_rotate_template:'0,30'});
  const solidTemplateTransition=solidTemplateResponse(solidTemplateCases.clear.layers,solidTemplateCases.list.layers);
  await writeFile(parityDir+'/cr10-restricted-solid-template.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',source_stl_sha256:allCr10Witness.source_stl_sha256,
    explicit_init:flow098.config,reference_process:solidTemplateBase.process,
    reference_gcode_sha256:solidTemplateBase.decoded_gcode_utf8_sha256,cases:solidTemplateCases,
    explicit_transition:solidTemplateTransition,
    limits:'Restricted cube, automatic skins, empty versus literal solid template; no effective default or native parity inference.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_SOLID_TEMPLATE '+JSON.stringify({
    against_omitted:Object.fromEntries(Object.entries(solidTemplateCases).map(([k,v])=>[k,v.against_omitted])),
    explicit_transition:solidTemplateTransition}));
  console.log('PASS: CR-10 solid template intervention measured; native comparison pending');

  // Break the square fixture's 90-degree rotational symmetry without changing
  // Z, winding, triangle order, or the original pinned cube bytes.
  // This remains a local restricted diagnostic; not native profile parity.
  function rectangularGridFixture(source, width=14) {
    assert.ok(Number.isInteger(width)&&width>0&&width<=20,'Invalid fixture Y width');
    const result=Buffer.from(source);
    assert.equal(result.readUInt32LE(80),12);
    assert.equal(result.length,84+50*12);
    for(let i=0;i<12;i++)for(let v=0;v<3;v++){
      const offset=84+50*i+12+12*v+4;
      const y=result.readFloatLE(offset);
      assert.ok(y===0||y===20);
      result.writeFloatLE(y===20?width:0,offset);
    }
    return result;
  }
  const rectangle=rectangularGridFixture(cube);
  assert.notEqual(createHash('sha256').update(rectangle).digest('hex'),PARITY_CUBE_STL_SHA256);
  assert.equal(createHash('sha256').update(cube).digest('hex'),PARITY_CUBE_STL_SHA256);
  for(let i=0;i<12;i++)for(let v=0;v<3;v++){
    const offset=84+50*i+12+12*v;
    assert.equal(rectangle.readFloatLE(offset),cube.readFloatLE(offset));
    assert.equal(rectangle.readFloatLE(offset+4),cube.readFloatLE(offset+4)*0.7);
    assert.equal(rectangle.readFloatLE(offset+8),cube.readFloatLE(offset+8));
  }
  assert.throws(()=>rectangularGridFixture(Buffer.alloc(84)));
  const rectangleCases={};
  let rectangleWalls;
  // 30 degrees is a non-orthogonal positive control: Grid's two perpendicular
  // sweeps need not have distinct geometry after a 90-degree change.
  for(const angle of ['45','135','30']){
    const process={...gridTemplateCases.clear45.process,infill_direction:angle};
    const {text,config}=await flowWitness('0.98',process,rectangle);
    assert.deepEqual(config,flow098.config);
    const parsed=parseGcodeToolpaths(text),walls=outerWallLayerSpans(parsed);
    assert.equal(walls.length,100);
    assert.ok(walls.every(w=>w.strokes>=4&&Math.abs(w.x_span-w.y_span-6)<=0.02),
      'Non-square fixture must remain non-square after slicing');
    if(rectangleWalls)assert.ok(sameBounds(rectangleWalls,walls));
    else rectangleWalls=walls;
    const layers=cr10StrokeFingerprints(parsed),census=shellRoleCensus(parsed,allCr10Roles);
    for(const [i,l] of layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
    assert.ok(layers.some(l=>l.roles['sparse infill'].strokes>0));
    const coverage_layers=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage');
    for(const [i,l] of coverage_layers.entries())for(const role of allCr10Roles)
      assert.equal(l.roles[role].strokes,layers[i].roles[role].strokes);
    rectangleCases[angle]={process,layers,coverage_layers,
      decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
  }
  const rectangleResponses={};
  for(const angle of ['135','30']){
    assert.deepEqual(rectangleCases[angle].process,{...rectangleCases['45'].process,infill_direction:angle});
    rectangleResponses[angle]=summarizeCr10RoleResponse(gridAngleTransitions(
      rectangleCases['45'].layers,rectangleCases[angle].layers));
  }
  // Non-response is retained as evidence, never silently replaced by another angle.
  await writeFile(parityDir+'/cr10-restricted-rectangular-grid-angle.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',dimensions_mm:[20,14,20],
    source_stl_sha256:createHash('sha256').update(rectangle).digest('hex'),
    parent_stl_sha256:PARITY_CUBE_STL_SHA256,explicit_init:flow098.config,
    cases:rectangleCases,transitions_from_45:rectangleResponses,
    limits:'Non-square restricted Grid fixture; scalar angle response only, not native parity.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_RECTANGULAR_GRID_ANGLE '+JSON.stringify(rectangleResponses));
  console.log('PASS: rectangular Grid angle response measured; native comparison pending');

  // Intermediate-width probes: preserve all process keys except the angle
  // and all STL bytes except Y vertices. Do not compare absolute coordinates
  // across different geometries as if they were a parity metric.
  assert.deepEqual(rectangularGridFixture(cube,20),cube);
  for(const invalidWidth of [0,21,NaN,19.5])
    assert.throws(()=>rectangularGridFixture(cube,invalidWidth));
  const widthCases={};
  for(const width of [19,16]){
    const fixture=rectangularGridFixture(cube,width);
    const fixtureHash=createHash('sha256').update(fixture).digest('hex');
    assert.notEqual(fixtureHash,PARITY_CUBE_STL_SHA256);
    assert.notEqual(fixtureHash,createHash('sha256').update(rectangle).digest('hex'));
    // Check exact bytes, including untouched normal vectors, winding and attributes.
    const recovered=Buffer.from(fixture);
    for(let i=0;i<12;i++)for(let v=0;v<3;v++){
      const offset=84+50*i+12+12*v+4;
      assert.equal(fixture.readFloatLE(offset),cube.readFloatLE(offset)===20?width:0);
      recovered.writeFloatLE(cube.readFloatLE(offset),offset);
    }
    assert.deepEqual(recovered,cube);
    const cases={};
    let referenceWalls;
    for(const angle of ['45','135']){
      const process={...gridTemplateCases.clear45.process,infill_direction:angle};
      const {text,config}=await flowWitness('0.98',process,fixture);
      assert.deepEqual(config,flow098.config);
      const parsed=parseGcodeToolpaths(text);
      const walls=outerWallLayerSpans(parsed);
      assert.equal(walls.length,100);
      assert.ok(walls.every((w,i)=>w.z_um===200*(i+1)&&w.strokes>=4&&
        Math.abs(w.x_span-w.y_span-(20-width))<=0.02),'Fixture width was not preserved');
      if(referenceWalls)assert.ok(sameBounds(referenceWalls,walls));
      else referenceWalls=walls;
      const layers=cr10StrokeFingerprints(parsed),census=shellRoleCensus(parsed,allCr10Roles);
      assert.equal(layers.length,100);
      for(const [i,l] of layers.entries())for(const role of allCr10Roles)
        assert.equal(l.roles[role].strokes,census[i].roles[role].strokes);
      for(const role of ['sparse infill','internal solid infill','top surface','bottom surface'])
        assert.ok(layers.some(l=>l.roles[role].strokes>0),'Missing '+role);
      const coverage_layers=cr10StrokeFingerprints(parsed,allCr10Roles,1,0,'coverage');
      for(const [i,l] of coverage_layers.entries())for(const role of allCr10Roles)
        assert.equal(l.roles[role].strokes,layers[i].roles[role].strokes);
      cases[angle]={process,layers,coverage_layers,
        decoded_gcode_utf8_sha256:createHash('sha256').update(text,'utf8').digest('hex')};
    }
    assert.deepEqual(cases['135'].process,{...cases['45'].process,infill_direction:'135'});
    widthCases[width]={dimensions_mm:[20,width,20],source_stl_sha256:fixtureHash,cases,
      transition_45_to_135:summarizeCr10RoleResponse(gridAngleTransitions(
        cases['45'].layers,cases['135'].layers))};
  }
  assert.notEqual(widthCases[19].source_stl_sha256,widthCases[16].source_stl_sha256);
  assert.equal(createHash('sha256').update(cube).digest('hex'),PARITY_CUBE_STL_SHA256);
  await writeFile(parityDir+'/cr10-restricted-intermediate-grid-widths.json',JSON.stringify({
    schema:1,version:'2.5.0',api:'0.7.0',parent_stl_sha256:PARITY_CUBE_STL_SHA256,
    explicit_init:flow098.config,width_cases:widthCases,
    limits:'Restricted geometry sweep. Within-width angle responses only; native pairing pending.',
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  console.log('WASM_CR10_INTERMEDIATE_GRID_WIDTHS '+JSON.stringify(Object.fromEntries(
    Object.entries(widthCases).map(([width,v])=>[width,v.transition_45_to_135]))));
  console.log('PASS: intermediate-width Grid witnesses measured; native comparison pending');











  // CI-only signed contour compensation witness. Source-pinned PrintConfig.cpp
  // and PrintObjectSlice.cpp define positive as outward and negative as inward.
  // Keep elephant-foot and hole compensation at zero; compare actual G1 deposition.
  function auditSignedContour(base,candidate,offset) {
    if(![-0.15,0.15].includes(offset)||base.length!==100||candidate.length!==base.length)return false;
    return base.every((b,i)=>{
      const c=candidate[i];
      if(![b,c].every(v=>v.strokes>=4&&v.x_span>18&&v.y_span>18&&v.z_um===200*(i+1)))return false;
      const deltas=[b.xmin-c.xmin,c.xmax-b.xmax,b.ymin-c.ymin,c.ymax-b.ymax];
      return deltas.every(v=>Number.isFinite(v)&&Math.abs(v-offset)<=0.02);
    });
  }
  const contourFixture=Array.from({length:100},(_,i)=>({z_um:200*(i+1),xmin:128.225,xmax:147.775,ymin:128.225,ymax:147.775,x_span:19.55,y_span:19.55,strokes:4}));
  const contourShift=d=>contourFixture.map(b=>({...b,xmin:b.xmin-d,xmax:b.xmax+d,ymin:b.ymin-d,ymax:b.ymax+d,x_span:b.x_span+2*d,y_span:b.y_span+2*d}));
  for(const [c,d,e] of [[contourShift(.15),.15,true],[contourShift(-.15),-.15,true],[contourFixture,.15,false],[contourShift(-.15),.15,false],[contourShift(.15).slice(1),.15,false],[contourShift(.15).map((b,i)=>i===25?{...b,ymax:b.ymax-.05}:b),.15,false],[contourShift(.15).map((b,i)=>i===50?{...b,z_um:b.z_um+1}:b),.15,false],[contourShift(.15).map((b,i)=>i===60?{...b,xmin:NaN}:b),.15,false],[contourShift(.15).map((b,i)=>i===1?{...b,strokes:0}:b),.15,false]]){
    assert.equal(auditSignedContour(contourFixture,c,d),e);
  }
  for(const offset of [-0.15,0.15]){
    const candidate=outerWallLayerSpans(parseGcodeToolpaths(await sliceElephantFoot('0','1',String(offset))));
    const report={offset_mm:offset,baseline_first:elephantBase[0],candidate_first:candidate[0],
      baseline_last:elephantBase.at(-1),candidate_last:candidate.at(-1),
      baseline_layers:elephantBase.length,candidate_layers:candidate.length,
      matches:auditSignedContour(elephantBase,candidate,offset),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_SIGNED_XY_CONTOUR '+JSON.stringify(report));
    await writeFile(parityDir+'/xy-contour-'+(offset>0?'positive':'negative')+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Expected signed XY contour offset on all 100 layers: '+offset);
  }

  // Same signed geometry through the actual restricted adapter; raw witness
  // remains independent. The explicit zero baseline is not a synthesized default.
  const restrictedContourBase=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0','1','0')));
  for(const offset of [-0.15,0.15]){
    const candidate=outerWallLayerSpans(parseGcodeToolpaths(await sliceRestrictedElephantFoot('0','1',String(offset))));
    const report={offset_mm:offset,baseline_first:restrictedContourBase[0],candidate_first:candidate[0],
      baseline_last:restrictedContourBase.at(-1),candidate_last:candidate.at(-1),
      baseline_layers:restrictedContourBase.length,candidate_layers:candidate.length,
      matches:auditSignedContour(restrictedContourBase,candidate,offset),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_RESTRICTED_SIGNED_XY_CONTOUR '+JSON.stringify(report));
    await writeFile(parityDir+'/restricted-xy-contour-'+(offset>0?'positive':'negative')+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Restricted adapter must preserve signed contour on all 100 layers: '+offset);
  }


  // Raw native-json witness only: separate signed hole and contour compensation
  // on a watertight 20x20x2 mm ring with a 10x10 mm through-hole.
  // No adapter relaxation; the real sliced paths must prove both boundaries.
  function makeHoleRingObj(){
    const square=(lo,hi,z)=>[[lo,lo,z],[hi,lo,z],[hi,hi,z],[lo,hi,z]];
    const vertices=[...square(0,20,0),...square(5,15,0),...square(0,20,2),...square(5,15,2)];
    const faces=[];
    const quad=(a,b,c,d)=>faces.push([a,b,c],[a,c,d]);
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      quad(i+1,j+1,j+9,i+9);
      quad(j+5,i+5,i+13,j+13);
      quad(i+9,j+9,j+13,i+13);
      quad(j+1,i+1,i+5,j+5);
    }
    return [...vertices.map(v=>'v '+v.join(' ')),...faces.map(f=>'f '+f.join(' '))].join('\n')+'\n';
  }

  function squareRingWallBounds(parsed){
    if(parsed.skippedArcs!==0||parsed.renderedArcs!==0||parsed.skippedMalformedMotion!==0)return null;
    const byZ=new Map(),center=138;
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!=='outer wall'||s.extrusion!==true)continue;
      if(s.sourceMotion!=='G1'||![s.x1,s.y1,s.x2,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)||s.commandedPositiveEMm<=0)return null;
      if(Math.abs(s.z1-s.z2)>0.0005)return null;
      const dx=Math.abs(s.x2-s.x1),dy=Math.abs(s.y2-s.y1);
      const xSide=dx<=0.002&&dy>=1,ySide=dy<=0.002&&dx>=1;
      if(!xSide&&!ySide)continue; // corner/short seam fragments cannot witness a straight edge
      const a=xSide?'x':'y',p=xSide?(s.x1+s.x2)/2:(s.y1+s.y2)/2;
      const radius=Math.abs(p-center);
      const band=radius>=9&&radius<=11?'outer':radius>=4&&radius<=6?'hole':null;
      if(!band)return null;
      const side=a+(p<center?'min':'max'),z=Math.round(s.z2*1000);
      const row=byZ.get(z)||{z_um:z,outer:{},hole:{}};
      const old=row[band][side];
      if(old!==undefined&&Math.abs(old-p)>0.01)return null;
      row[band][side]=p;byZ.set(z,row);
    }
    const rows=[...byZ.values()].sort((a,b)=>a.z_um-b.z_um);
    const sides=['xmin','xmax','ymin','ymax'];
    if(rows.length!==10||rows.some((v,i)=>v.z_um!==200*(i+1)||['outer','hole'].some(k=>sides.some(s=>!Number.isFinite(v[k][s])))))return null;
    return rows;
  }

  function auditSquareRingOffsets(base,candidate,contour,hole,foot=0,footLayers=1){
    if(!base||!candidate||base.length!==10||candidate.length!==10||
      ![contour,hole,foot].every(Number.isFinite)||foot<0||!Number.isInteger(footLayers)||footLayers<1||footLayers>3)return false;
    return base.every((b,i)=>{
      const c=candidate[i];
      if(b.z_um!==200*(i+1)||c.z_um!==b.z_um)return false;
      const taper=foot*Math.max(0,1-i/footLayers);
      return [['outer',contour-taper],['hole',hole+taper]].every(([k,d])=>{
        if(!b[k]||!c[k])return false;
        const deltas=[b[k].xmin-c[k].xmin,c[k].xmax-b[k].xmax,b[k].ymin-c[k].ymin,c[k].ymax-b[k].ymax];
        return deltas.every(v=>Number.isFinite(v)&&Math.abs(v-d)<=0.02);
      });
    });
  }

  function syntheticRing(contour=0,hole=0){
    const layers=Array.from({length:10},(_,i)=>{
      const z=(i+1)*0.2,segments=[];
      for(const radius of [9.775+contour,5.225+hole]){
        const lo=138-radius,hi=138+radius;
        const corners=[[lo,lo],[hi,lo],[hi,hi],[lo,hi]];
        for(let j=0;j<4;j++){
          const a=corners[j],b=corners[(j+1)%4];
          segments.push({x1:a[0],y1:a[1],x2:b[0],y2:b[1],z1:z,z2:z,sourceMotion:'G1',feature:'outer wall',extrusion:true,commandedPositiveEMm:0.1});
        }
      }
      return {segments};
    });
    return {layers,skippedArcs:0,renderedArcs:0,skippedMalformedMotion:0};
  }

  function runRingControls(){
    const b=squareRingWallBounds(syntheticRing());
    const p=squareRingWallBounds(syntheticRing(0,.15));
    const n=squareRingWallBounds(syntheticRing(0,-.15));
    const c=squareRingWallBounds(syntheticRing(.15,0));
    const both=squareRingWallBounds(syntheticRing(.15,-.15));
    const missing=syntheticRing();missing.layers[2].segments.splice(4,4);
    const fake=syntheticRing();fake.layers[2].segments[4].extrusion=false;
    const wrongZ=syntheticRing();wrongZ.layers[4].segments.forEach(s=>{s.z1+=.01;s.z2+=.01;});
    const malformed=syntheticRing();malformed.layers[0].segments[4].commandedPositiveEMm=NaN;
    return [!!b,auditSquareRingOffsets(b,p,0,.15),auditSquareRingOffsets(b,n,0,-.15),auditSquareRingOffsets(b,c,.15,0),auditSquareRingOffsets(b,both,.15,-.15),!auditSquareRingOffsets(b,p,0,-.15),!auditSquareRingOffsets(b,both,.15,0),!auditSquareRingOffsets(b,b,0,.15),squareRingWallBounds(missing)===null,squareRingWallBounds(fake)===null,squareRingWallBounds(wrongZ)===null,squareRingWallBounds(malformed)===null,squareRingWallBounds({...syntheticRing(),renderedArcs:1})===null];
  }
  for(const passed of runRingControls())assert.equal(passed,true,'Square-ring geometry auditor control');
  // Thick square-ring hypothesis: XY offsets precede the tapered inward material
  // offset. Thin walls and painted/multiple regions are deliberately excluded.
  function runCombinedRingControls(){
    const base=squareRingWallBounds(syntheticRing());
    const make=(contour,hole,foot,n,reverseHole=false,extra=false)=>{
      const fixture=syntheticRing();
      fixture.layers=fixture.layers.map((_,i)=>{
        const d=foot*Math.max(0,1-i/n)+(extra&&i===n?0.05:0);
        return syntheticRing(contour-d,hole+(reverseHole?-d:d)).layers[i];
      });
      return squareRingWallBounds(fixture);
    };
    const good=make(.15,-.15,.15,3);
    return [auditSquareRingOffsets(base,good,.15,-.15,.15,3),
      auditSquareRingOffsets(base,make(-.15,.15,.15,3),-.15,.15,.15,3),
      !auditSquareRingOffsets(base,good,.15,-.15,0,3),
      !auditSquareRingOffsets(base,good,.15,-.15,.15,2),
      !auditSquareRingOffsets(base,make(.15,-.15,.15,3,true),.15,-.15,.15,3),
      !auditSquareRingOffsets(base,make(.15,-.15,.15,3,false,true),.15,-.15,.15,3),
      !auditSquareRingOffsets(base,good,.15,-.15,NaN,3),
      !auditSquareRingOffsets(base,good,.15,-.15,.15,0),
      !auditSquareRingOffsets(base,good,.15,-.15,.15,1.5)];
  }
  for(const passed of runCombinedRingControls())assert.equal(passed,true,'Combined ring taper auditor control');
  const {objToBinaryStl}=await import('./obj-to-stl.mjs');
  const holeRing=objToBinaryStl(makeHoleRingObj());
  assert.equal(new DataView(holeRing.buffer,holeRing.byteOffset,holeRing.byteLength).getUint32(80,true),32);
  const sliceHoleRing=async(contour,hole,foot=0,footLayers=1)=>page.evaluate(async({bytes,contour,hole,foot,footLayers})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const stl=new Uint8Array(bytes),session=await engine.createSession();
    try{
      await session.init(encode(GENERIC_PLA_TEST_CONFIG));
      await session.applyProfile('orca.native-json',encode({wall_generator:'classic',raft_layers:'0',
        elefant_foot_compensation:foot,elefant_foot_compensation_layers:footLayers,
        xy_contour_compensation:contour,xy_hole_compensation:hole}));
      await session.setObjects(stl,makeSingleStlManifest(stl));
      const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing square-ring diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    }finally{await session.dispose();}
  },{bytes:Array.from(holeRing),contour:String(contour),hole:String(hole),foot:String(foot),footLayers:String(footLayers)});
  const holeBaseline=squareRingWallBounds(parseGcodeToolpaths(await sliceHoleRing(0,0)));
  assert.ok(holeBaseline,'Expected both independently tagged outer and hole walls on all ten baseline layers');
  for(const [contour,hole] of [[0,-0.15],[0,0.15],[0.15,0],[0.15,-0.15]]){
    const candidate=squareRingWallBounds(parseGcodeToolpaths(await sliceHoleRing(contour,hole)));
    const report={contour_mm:contour,hole_mm:hole,baseline_first:holeBaseline[0],candidate_first:candidate?.[0]??null,
      baseline_last:holeBaseline.at(-1),candidate_last:candidate?.at(-1)??null,
      baseline_layers:holeBaseline.length,candidate_layers:candidate?.length??0,
      matches:auditSquareRingOffsets(holeBaseline,candidate,contour,hole),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_SIGNED_XY_HOLE_RING '+JSON.stringify(report));
    await writeFile(parityDir+'/xy-hole-ring-'+contour+'-'+hole+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Expected independent signed contour/hole offsets on all ten layers');
  }

  // Separate restricted adapter witness: never inject raw hole settings.
  const sliceRestrictedRing=async(contour,hole,foot=0,footLayers=1)=>page.evaluate(async({bytes,contour,hole,foot,footLayers})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const result=await sliceMultiStlWithEngine(globalThis.__layerDiagnosticEngine?.engine,
      [{bytes:new Uint8Array(bytes)}],null,{wall_generator:'classic',elefant_foot_compensation:foot,
        elefant_foot_compensation_layers:footLayers,xy_contour_compensation:contour,xy_hole_compensation:hole});
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(holeRing),contour:String(contour),hole:String(hole),foot:String(foot),footLayers:String(footLayers)});
  const restrictedRingBase=squareRingWallBounds(parseGcodeToolpaths(await sliceRestrictedRing(0,0)));
  assert.ok(restrictedRingBase,'Expected both boundaries via restricted adapter');
  assert.equal(auditSquareRingOffsets(holeBaseline,restrictedRingBase,0,0),true,'Restricted baseline must match raw ring geometry');
  for(const [contour,hole] of [[0,-0.15],[0,0.15],[0.15,0],[0.15,-0.15]]){
    const candidate=squareRingWallBounds(parseGcodeToolpaths(await sliceRestrictedRing(contour,hole)));
    const report={contour_mm:contour,hole_mm:hole,baseline_first:restrictedRingBase[0],candidate_first:candidate?.[0]??null,
      baseline_last:restrictedRingBase.at(-1),candidate_last:candidate?.at(-1)??null,
      baseline_layers:restrictedRingBase.length,candidate_layers:candidate?.length??0,
      matches:auditSquareRingOffsets(restrictedRingBase,candidate,contour,hole),
      raw_baseline_geometry_matches:auditSquareRingOffsets(holeBaseline,candidate,contour,hole),
      native_desktop_parity:false,printer_ready:false};
    console.log('WASM_RESTRICTED_XY_HOLE_RING '+JSON.stringify(report));
    await writeFile(parityDir+'/restricted-xy-hole-ring-'+contour+'-'+hole+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Restricted adapter must preserve independent signed contour and hole offsets');
    assert.equal(report.raw_baseline_geometry_matches,true,'Restricted geometry must also match raw baseline offsets');
  }

  // Test the existing restricted settings together, not a new production feature.
  for(const [contour,hole] of [[.15,-.15],[-.15,.15]]){
    const foot=.15,footLayers=3;
    const raw=squareRingWallBounds(parseGcodeToolpaths(await sliceHoleRing(contour,hole,foot,footLayers)));
    const restricted=squareRingWallBounds(parseGcodeToolpaths(await sliceRestrictedRing(contour,hole,foot,footLayers)));
    const report={contour_mm:contour,hole_mm:hole,foot_mm:foot,foot_layers:footLayers,
      raw_layers:raw,restricted_layers:restricted,raw_baseline_layers:holeBaseline,restricted_baseline_layers:restrictedRingBase,
      raw_matches:auditSquareRingOffsets(holeBaseline,raw,contour,hole,foot,footLayers),
      restricted_matches:auditSquareRingOffsets(restrictedRingBase,restricted,contour,hole,foot,footLayers),
      routes_agree:auditSquareRingOffsets(raw,restricted,0,0),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_COMBINED_XY_ELEPHANT_FOOT '+JSON.stringify(report));
    await writeFile(parityDir+'/combined-xy-elephant-foot-'+contour+'-'+hole+'.json',JSON.stringify(report,null,2)+'\n');
    assert.ok(report.raw_matches&&report.restricted_matches&&report.routes_agree,
      'Expected independent XY offsets followed by a three-layer material-inward taper on both ring boundaries');
  }

  // CI-only raw native-json seam gap witness: pinned upstream GCode.cpp
  // clips the loop by the absolute gap or nozzle-relative percentage.
  // Compare actual outer-wall deposited length, not comments or settings.
  function seamOuterLengths(parsed) {
    if(parsed.skippedArcs!==0||parsed.renderedArcs!==0||parsed.skippedMalformedMotion!==0)return null;
    const rows=new Map();
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!=='outer wall'||s.extrusion!==true)continue;
      if(s.sourceMotion!=='G1'||![s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite)||s.commandedPositiveEMm<=0||Math.abs(s.z1-s.z2)>0.0005)return null;
      const z=Math.round(s.z2*1000),d=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(d<=0)return null;
      const b=rows.get(z)||{z_um:z,length_mm:0,strokes:0,xmin:Infinity,ymin:Infinity,xmax:-Infinity,ymax:-Infinity};
      b.length_mm+=d;b.strokes++;
      b.xmin=Math.min(b.xmin,s.x1,s.x2);b.xmax=Math.max(b.xmax,s.x1,s.x2);
      b.ymin=Math.min(b.ymin,s.y1,s.y2);b.ymax=Math.max(b.ymax,s.y1,s.y2);
      rows.set(z,b);
    }
    const result=[...rows.values()].sort((a,b)=>a.z_um-b.z_um);
    if(result.length!==100||result.some((b,i)=>b.z_um!==200*(i+1)||b.strokes<4||b.length_mm<70||b.length_mm>85))return null;
    return result;
  }

  function auditSeamLength(base,candidate,expected) {
    if(!base||!candidate||base.length!==100||candidate.length!==100||![0,0.04,0.20].includes(expected))return false;
    return base.every((b,i)=>{
      const c=candidate[i];
      return b.z_um===200*(i+1)&&c.z_um===b.z_um&&
        [b.length_mm,c.length_mm].every(Number.isFinite)&&
        Math.abs(b.length_mm-c.length_mm-expected)<=0.012&&
        ['xmin','xmax','ymin','ymax'].every(k=>Number.isFinite(b[k])&&Number.isFinite(c[k])&&Math.abs(b[k]-c[k])<=0.02);
    });
  }

  function runSeamGapControls() {
    const make=gap=>({skippedArcs:0,renderedArcs:0,skippedMalformedMotion:0,layers:Array.from({length:100},(_,i)=>{
      const z=(i+1)*0.2,pts=[[128,128],[148,128],[148,148],[128,148],[128,128+gap]];
      return {segments:pts.slice(1).map((b,j)=>({x1:pts[j][0],y1:pts[j][1],x2:b[0],y2:b[1],z1:z,z2:z,feature:'outer wall',extrusion:true,sourceMotion:'G1',commandedPositiveEMm:0.1}))};
    })});
    const b=seamOuterLengths(make(0)),p=seamOuterLengths(make(.04)),q=seamOuterLengths(make(.2));
    const missing=make(.04);missing.layers.pop();
    const malformed=make(.04);malformed.layers[4].segments[0].commandedPositiveEMm=NaN;
    const shifted=make(.04);for(const s of shifted.layers[3].segments){s.x1+=.05;s.x2+=.05;}
    const fake=make(.04);fake.layers[2].segments[0].extrusion=false;
    return [!!b,auditSeamLength(b,p,.04),auditSeamLength(b,q,.2),auditSeamLength(p,p,0),!auditSeamLength(b,b,.04),!auditSeamLength(b,q,.04),!auditSeamLength(b,seamOuterLengths(shifted),.04),seamOuterLengths(missing)===null,seamOuterLengths(malformed)===null,seamOuterLengths(fake)===null,seamOuterLengths({...make(.04),renderedArcs:1})===null,!auditSeamLength(b,p,NaN)];
  }
  for(const passed of runSeamGapControls())assert.equal(passed,true,'Seam gap length auditor control');
  const sliceSeamGap=async gap=>page.evaluate(async({bytes,gap})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const stl=new Uint8Array(bytes),session=await engine.createSession();
    try{
      await session.init(encode(GENERIC_PLA_TEST_CONFIG));
      await session.applyProfile('orca.native-json',encode({wall_generator:'classic',raft_layers:'0',
        spiral_mode:'0',seam_slope_type:'none',seam_position:'back',enable_arc_fitting:'disabled',
        elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:gap}));
      await session.setObjects(stl,makeSingleStlManifest(stl));
      const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing seam-gap diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    }finally{await session.dispose();}
  },{bytes:Array.from(cube),gap});
  const seamGapBase=seamOuterLengths(parseGcodeToolpaths(await sliceSeamGap('0')));
  assert.ok(seamGapBase,'Expected 100 layers of planar outer-wall deposition for zero seam gap');
  const seamGapResults={};
  for(const [gap,expected] of [['10%',.04],['0.04',.04],['50%',.2]]){
    const candidate=seamOuterLengths(parseGcodeToolpaths(await sliceSeamGap(gap)));
    const report={gap,expected_mm:expected,baseline_layers:seamGapBase,candidate_layers:candidate,
      length_delta_mm:candidate?.map((b,i)=>seamGapBase[i].length_mm-b.length_mm)??null,
      matches:auditSeamLength(seamGapBase,candidate,expected),native_desktop_parity:false,printer_ready:false};
    console.log('WASM_SEAM_GAP '+JSON.stringify({gap,expected_mm:expected,matches:report.matches,
      first:report.length_delta_mm?.[0],last:report.length_delta_mm?.at(-1),layers:candidate?.length??0}));
    await writeFile(parityDir+'/seam-gap-'+gap.replace('%','pct')+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(report.matches,true,'Expected source-pinned seam clipping length and unchanged outer bounds: '+gap);
    seamGapResults[gap]=candidate;
  }
  assert.equal(auditSeamLength(seamGapResults['10%'],seamGapResults['0.04'],0),true,
    '10% of a 0.4 mm nozzle must match explicit 0.04 mm in deposited outer-wall length');

  // Exercise the same geometric witness through the restricted adapter.
  // Keep the raw probe above separate; do not relax any other native key.
  const sliceRestrictedSeamGap=async gap=>page.evaluate(async({bytes,gap})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const result=await sliceMultiStlWithEngine(globalThis.__layerDiagnosticEngine?.engine,
      [{bytes:new Uint8Array(bytes)}],null,{wall_generator:'classic',seam_position:'back',
        enable_arc_fitting:'disabled',elefant_foot_compensation:'0',
        xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:gap});
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(cube),gap});
  const restrictedSeamBase=seamOuterLengths(parseGcodeToolpaths(await sliceRestrictedSeamGap('0')));
  assert.equal(auditSeamLength(seamGapBase,restrictedSeamBase,0),true,'Restricted seam-gap zero baseline matches raw outer geometry');
  for(const [gap,expected,rawToken] of [['0%',0,null],['10%',.04,'10%'],['0.04',.04,'0.04'],['50%',.2,'50%'],['0.2',.2,'50%']]){
    const candidate=seamOuterLengths(parseGcodeToolpaths(await sliceRestrictedSeamGap(gap)));
    const matches=auditSeamLength(restrictedSeamBase,candidate,expected);
    const rawMatches=auditSeamLength(rawToken===null?seamGapBase:seamGapResults[rawToken],candidate,0);
    const report={gap,expected_mm:expected,baseline_layers:restrictedSeamBase,candidate_layers:candidate,
      length_delta_mm:candidate?.map((b,i)=>restrictedSeamBase[i].length_mm-b.length_mm)??null,
      matches,raw_matches:rawMatches,native_desktop_parity:false,printer_ready:false};
    console.log('WASM_RESTRICTED_SEAM_GAP '+JSON.stringify({gap,expected_mm:expected,matches,raw_matches:rawMatches,
      first:report.length_delta_mm?.[0],last:report.length_delta_mm?.at(-1),layers:candidate?.length??0}));
    await writeFile(parityDir+'/restricted-seam-gap-'+gap.replace('%','pct')+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(matches,true,'Restricted seam clipping length and unchanged outer bounds: '+gap);
    assert.equal(rawMatches,true,'Restricted/raw seam geometry mismatch: '+gap);
  }

  // CI-only raw native-json small perimeter speed/threshold witness.
  // Pinned upstream GCode.cpp compares loop length to 2*pi*threshold radius.
  // Cube outer perimeter ~78 mm: radius 5 is below, radius 20 above.
  // No cooling slowdown, high volumetric cap, equal first-layer/base wall speeds.
  function smallPerimeterRates(parsed) {
    if(parsed.skippedArcs!==0||parsed.renderedArcs!==0||parsed.skippedMalformedMotion!==0)return null;
    const rows=new Map();
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!=='outer wall'||s.extrusion!==true)continue;
      if(s.sourceMotion!=='G1'||![s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm,s.feedrateMmMin].every(Number.isFinite)||s.commandedPositiveEMm<=0||s.feedrateMmMin<=0||Math.abs(s.z1-s.z2)>0.0005)return null;
      const z=Math.round(s.z2*1000),length=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(length<=0)return null;
      const b=rows.get(z)||{z_um:z,length_mm:0,strokes:0,xmin:Infinity,ymin:Infinity,xmax:-Infinity,ymax:-Infinity,min_f:Infinity,max_f:-Infinity};
      b.length_mm+=length;b.strokes++;
      b.xmin=Math.min(b.xmin,s.x1,s.x2);b.xmax=Math.max(b.xmax,s.x1,s.x2);
      b.ymin=Math.min(b.ymin,s.y1,s.y2);b.ymax=Math.max(b.ymax,s.y1,s.y2);
      b.min_f=Math.min(b.min_f,s.feedrateMmMin);b.max_f=Math.max(b.max_f,s.feedrateMmMin);
      rows.set(z,b);
    }
    const out=[...rows.values()].sort((a,b)=>a.z_um-b.z_um);
    return out.length===100&&out.every((b,i)=>b.z_um===200*(i+1)&&b.strokes>=4&&b.length_mm>=70&&b.length_mm<=85)?out:null;
  }

  function auditSmallPerimeterRates(base,candidate,expected) {
    if(!base||!candidate||base.length!==100||candidate.length!==100||![360,720].includes(expected))return false;
    return base.every((b,i)=>{
      const c=candidate[i];
      return b.z_um===200*(i+1)&&c.z_um===b.z_um&&
        ['length_mm','xmin','xmax','ymin','ymax'].every(k=>Number.isFinite(b[k])&&Number.isFinite(c[k])&&Math.abs(b[k]-c[k])<=0.02)&&
        ['min_f','max_f'].every(k=>Number.isFinite(b[k])&&Number.isFinite(c[k])&&Math.abs(b[k]-720)<=1&&Math.abs(c[k]-(i===0?720:expected))<=1);
    });
  }

  function smallPerimeterControls(){
    const make=f=>({skippedArcs:0,renderedArcs:0,skippedMalformedMotion:0,layers:Array.from({length:100},(_,i)=>{
      const z=(i+1)*.2,pts=[[128,128],[148,128],[148,148],[128,148],[128,128]];
      return {segments:pts.slice(1).map((b,j)=>({x1:pts[j][0],y1:pts[j][1],x2:b[0],y2:b[1],z1:z,z2:z,feature:'outer wall',extrusion:true,sourceMotion:'G1',commandedPositiveEMm:.1,feedrateMmMin:i===0?720:f}))};
    })});
    const base=smallPerimeterRates(make(720)),slow=smallPerimeterRates(make(360));
    const wrong=make(360);wrong.layers[2].segments[1].feedrateMmMin=720;
    const shift=make(360);for(const s of shift.layers[3].segments){s.x1+=.05;s.x2+=.05;}
    const missing=make(360);missing.layers.pop();
    const nan=make(360);nan.layers[3].segments[0].feedrateMmMin=NaN;
    const first=make(360);first.layers[0].segments[0].feedrateMmMin=360;
    return [!!base,auditSmallPerimeterRates(base,base,720),auditSmallPerimeterRates(base,slow,360),!auditSmallPerimeterRates(base,base,360),!auditSmallPerimeterRates(base,smallPerimeterRates(wrong),360),!auditSmallPerimeterRates(base,smallPerimeterRates(shift),360),smallPerimeterRates(missing)===null,smallPerimeterRates(nan)===null,!auditSmallPerimeterRates(base,smallPerimeterRates(first),360),smallPerimeterRates({...make(360),renderedArcs:1})===null];
  }
  for(const ok of smallPerimeterControls())assert.equal(ok,true,'Small perimeter modal F auditor control');
  const sliceSmallPerimeter=async (threshold,speed)=>page.evaluate(async({bytes,threshold,speed})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const stl=new Uint8Array(bytes),session=await engine.createSession();
    try{
      await session.init(encode({...GENERIC_PLA_TEST_CONFIG,slow_down_for_layer_cooling:'0',filament_max_volumetric_speed:'20'}));
      await session.applyProfile('orca.native-json',encode({wall_generator:'classic',raft_layers:'0',
        spiral_mode:'0',seam_slope_type:'none',seam_position:'back',enable_arc_fitting:'disabled',
        elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:'0',
        outer_wall_speed:'12',inner_wall_speed:'12',initial_layer_speed:'12',small_perimeter_threshold:threshold,
        small_perimeter_speed:speed}));
      await session.setObjects(stl,makeSingleStlManifest(stl));
      const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing small-perimeter diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    }finally{await session.dispose();}
  },{bytes:Array.from(cube),threshold,speed});
  const smallBase=smallPerimeterRates(parseGcodeToolpaths(await sliceSmallPerimeter('0','50%')));
  assert.ok(smallBase,'Expected 100 layers of outer-wall deposition for zero small-perimeter threshold');
  for(const [threshold,speed,expected] of [['5','50%',720],['20','50%',360],['20','6',360]]){
    const candidate=smallPerimeterRates(parseGcodeToolpaths(await sliceSmallPerimeter(threshold,speed)));
    const matches=auditSmallPerimeterRates(smallBase,candidate,expected);
    const report={threshold_radius_mm:Number(threshold),speed,expected_nonfirst_f_mm_min:expected,
      baseline_layers:smallBase,candidate_layers:candidate,matches,native_desktop_parity:false,printer_ready:false};
    console.log('WASM_SMALL_PERIMETER_SPEED '+JSON.stringify({threshold,speed,expected,matches,
      baseline_first:smallBase[0],baseline_second:smallBase[1],first:candidate?.[0],second:candidate?.[1],last:candidate?.at(-1),layers:candidate?.length??0}));
    await writeFile(parityDir+'/small-perimeter-'+threshold+'-'+speed.replace('%','pct')+'.json',JSON.stringify(report,null,2)+'\n');
    assert.equal(matches,true,'Small-perimeter threshold and modal feedrate with unchanged outer geometry: '+threshold+' '+speed);
  }

  // Use the actual restricted adapter and native vector serialization. Only
  // CI injects the same cooling/flow isolation used by the raw witness above.
  const sliceRestrictedSmallPerimeter=async(threshold,speed)=>page.evaluate(async({bytes,threshold,speed})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const native=globalThis.__layerDiagnosticEngine?.engine;
    let forwarded=null;
    const testEngine={createSession:async()=>{
      const session=await native.createSession();
      return {
        init:encoded=>session.init(new TextEncoder().encode(JSON.stringify({
          ...JSON.parse(new TextDecoder().decode(encoded)),slow_down_for_layer_cooling:'0',filament_max_volumetric_speed:'20'}))),
        applyProfile:(kind,encoded)=>{
          forwarded=JSON.parse(new TextDecoder().decode(encoded));
          return session.applyProfile(kind,encoded);
        },
        setObjects:(...args)=>session.setObjects(...args),slice:(...args)=>session.slice(...args),
        getAsset:(...args)=>session.getAsset(...args),dispose:()=>session.dispose()
      };
    }};
    const result=await sliceMultiStlWithEngine(testEngine,[{bytes:new Uint8Array(bytes)}],null,{
      wall_generator:'classic',seam_position:'back',enable_arc_fitting:'disabled',
      elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:'0',
      outer_wall_speed:'12',inner_wall_speed:'12',initial_layer_speed:'12',
      small_perimeter_threshold:threshold,small_perimeter_speed:speed});
    if(JSON.stringify(forwarded?.small_perimeter_threshold)!==JSON.stringify([threshold])||
       JSON.stringify(forwarded?.small_perimeter_speed)!==JSON.stringify([speed]))
      throw new Error('Restricted small perimeter vector was not forwarded');
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(cube),threshold,speed});
  for(const [threshold,speed,expected] of [['0','50%',720],['5','50%',720],['20','50%',360],['20','6',360]]){
    const candidate=smallPerimeterRates(parseGcodeToolpaths(await sliceRestrictedSmallPerimeter(threshold,speed)));
    const matches=auditSmallPerimeterRates(smallBase,candidate,expected);
    console.log('WASM_RESTRICTED_SMALL_PERIMETER '+JSON.stringify({threshold,speed,expected,matches,
      first:candidate?.[0],second:candidate?.[1],last:candidate?.at(-1),layers:candidate?.length??0}));
    await writeFile(parityDir+'/restricted-small-perimeter-'+threshold+'-'+speed.replace('%','pct')+'.json',
      JSON.stringify({threshold,speed,expected,matches,raw_baseline_layers:smallBase,candidate_layers:candidate,
        native_desktop_parity:false,printer_ready:false},null,2)+'\n');
    assert.equal(matches,true,'Restricted small perimeter native nozzle-slot geometry/rate: '+threshold+' '+speed);
  }


  // CI-only classic cube: distinguish external solid skin overlap from the
  // separately configured sparse overlap. Compare direction/order-independent
  // planar, positive-E G1 segment multisets at 1 um resolution.
  function solidOverlapWitness(parsed) {
    if(!parsed||parsed.skippedMalformedMotion!==0||parsed.skippedArcs!==0||parsed.renderedArcs!==0)return null;
    const groups={top:[],bottom:[],sparse:[],wall:[]};
    const roles={'top surface':'top','bottom surface':'bottom','sparse infill':'sparse','outer wall':'wall'};
    for(const layer of parsed.layers)for(const s of layer.segments){
      const role=roles[s.feature];
      if(!role||s.extrusion!==true)continue;
      if(s.sourceMotion!=='G1'||![s.x1,s.y1,s.x2,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)||
          s.commandedPositiveEMm<=0||Math.abs(s.z1-s.z2)>0.0005)return null;
      const z=Math.round(s.z2*1000);
      if(role==='sparse'&&(z<5000||z>15000))continue;
      const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(len<=0)return null;
      const points=[[s.x1,s.y1],[s.x2,s.y2]].map(p=>p.map(v=>Math.round(v*1000)).join(',')).sort();
      groups[role].push(z+':'+points.join('>'));
    }
    for(const key of Object.keys(groups)){
      if(groups[key].length<4)return null;
      groups[key].sort();
    }
    return groups;
  }
  function compareSolidOverlap(a,b){
    if(!a||!b)return {matches:false,roles:null};
    const roles=Object.fromEntries(Object.keys(a).map(k=>[k,{
      before:a[k].length,after:b[k].length,
      same:JSON.stringify(a[k])===JSON.stringify(b[k])
    }]));
    return {matches:!roles.top.same&&!roles.bottom.same&&roles.sparse.same&&roles.wall.same,roles};
  }
  function solidOverlapControls(){
    const make=()=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:
      ['top surface','bottom surface','sparse infill','outer wall'].flatMap((feature,i)=>
        Array.from({length:4},(_,j)=>({feature,extrusion:true,sourceMotion:'G1',commandedPositiveEMm:.1,
          x1:0,y1:j,x2:10,y2:j,z1:[20,.2,10,10][i],z2:[20,.2,10,10][i]})))}]});
    const before=make(),after=make();
    for(const s of after.layers[0].segments)if(s.feature.endsWith('surface'))s.x2+=.1;
    const a=solidOverlapWitness(before),b=solidOverlapWitness(after);
    const reversed=make();
    reversed.layers[0].segments.reverse();
    for(const s of reversed.layers[0].segments)[s.x1,s.x2]=[s.x2,s.x1];
    const contaminated=make();
    for(const s of contaminated.layers[0].segments)s.x2+=.1;
    const oneRole=make();oneRole.layers[0].segments[0].x2+=.1;
    const missing=make();missing.layers[0].segments=missing.layers[0].segments.filter(s=>s.feature!=='bottom surface');
    const malformed=make();malformed.layers[0].segments[0].x1=NaN;
    return [!!a,compareSolidOverlap(a,b).matches,!compareSolidOverlap(a,a).matches,
      !compareSolidOverlap(a,solidOverlapWitness(reversed)).matches,
      !compareSolidOverlap(a,solidOverlapWitness(contaminated)).matches,
      !compareSolidOverlap(a,solidOverlapWitness(oneRole)).matches,
      solidOverlapWitness(missing)===null,solidOverlapWitness(malformed)===null,
      solidOverlapWitness({...before,skippedArcs:1})===null];
  }

  for(const ok of solidOverlapControls())assert.equal(ok,true,'Solid skin overlap auditor control');
  // Node-side timeout: Playwright page.evaluate does not honor locator timeouts.
  // Fail the CI case rather than silently consuming the whole job timeout.
  async function boundedSolidSlice(label, operation, timeoutMs=90000, report=console.log) {
    let timer;
    report('SOLID_SLICE_BEGIN '+label);
    try {
      const result=await Promise.race([
        Promise.resolve().then(operation),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('SOLID_SLICE_TIMEOUT '+label+' after '+timeoutMs+' ms')),timeoutMs);})
      ]);
      report('SOLID_SLICE_END '+label);
      return result;
    } catch(error) {
      report('SOLID_SLICE_ERROR '+label+': '+error.message);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  {
    const events=[], report=v=>events.push(v);
    assert.equal(await boundedSolidSlice('control-ok',()=>42,1000,report),42);
    await assert.rejects(boundedSolidSlice('control-error',()=>{throw new Error('synthetic failure');},1000,report),/synthetic failure/);
    await assert.rejects(boundedSolidSlice('control-timeout',()=>new Promise(()=>{}),10,report),/SOLID_SLICE_TIMEOUT control-timeout/);
    assert.equal(events.filter(v=>v.startsWith('SOLID_SLICE_END')).length,1);
    assert.equal(events.filter(v=>v.startsWith('SOLID_SLICE_ERROR')).length,2);
    console.log('PASS: solid slice watchdog success, exception and timeout controls');
  }
  const sliceSolidOverlap=async (overlap,directions={},fixture=cube)=>boundedSolidSlice(
    'raw '+JSON.stringify({overlap,directions,fixtureBytes:fixture.length}),
    ()=>page.evaluate(async({bytes,overlap,directions})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const engine=globalThis.__layerDiagnosticEngine?.engine;
    const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
    const encode=v=>new TextEncoder().encode(JSON.stringify(v));
    const stl=new Uint8Array(bytes),session=await engine.createSession();
    try{
      await session.init(encode(GENERIC_PLA_TEST_CONFIG));
      await session.applyProfile('orca.native-json',encode({wall_generator:'classic',wall_loops:'2',
        top_shell_layers:'3',bottom_shell_layers:'3',top_surface_pattern:'monotonic',bottom_surface_pattern:'monotonic',
        sparse_infill_pattern:'grid',sparse_infill_density:'15%',infill_wall_overlap:'30%',
        line_width:'0.42',inner_wall_line_width:'0.45',outer_wall_line_width:'0.42',solid_infill_line_width:'0.42',
        raft_layers:'0',spiral_mode:'0',seam_position:'back',seam_slope_type:'none',enable_arc_fitting:'disabled',
        elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:'0',
        top_bottom_infill_wall_overlap:overlap,...directions}));
      await session.setObjects(stl,makeSingleStlManifest(stl));
      const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
      const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
      if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing solid overlap diagnostic asset');
      return new TextDecoder().decode(await session.getAsset(asset.id));
    }finally{await session.dispose();}
  },{bytes:Array.from(fixture),overlap,directions}));
  const solidOverlapBase=solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('0%')));
  const solidOverlap30=solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('30%')));
  const solidOverlapReport={native_key:'top_bottom_infill_wall_overlap',baseline:'0%',candidate:'30%',
    fixed_sparse_overlap:'30%',...compareSolidOverlap(solidOverlapBase,solidOverlap30),
    native_desktop_parity:false,physical_overlap_verified:false,printer_ready:false};
  console.log('WASM_SOLID_SKIN_OVERLAP '+JSON.stringify(solidOverlapReport));
  await writeFile(parityDir+'/solid-skin-wall-overlap.json',JSON.stringify(solidOverlapReport,null,2)+'\n');
  assert.equal(solidOverlapReport.matches,true,'Solid overlap must change top and bottom deposition, not outer wall or mid-height sparse geometry');

  // Same raw fixture through restricted adapter; CI-only controls stay private.
  const sliceRestrictedSolidOverlap=async (overlap,directions=null,printFlowFilament=null,brimFixtureType=null,fixture=cube,onModelSupport=false)=>boundedSolidSlice(
    'restricted '+JSON.stringify({overlap,directions,printFlowFilament,brimFixtureType,fixtureBytes:fixture.length,onModelSupport}),
    ()=>page.evaluate(async({bytes,overlap,directions,printFlowFilament,brimFixtureType,onModelSupport})=>{
    if(!crossOriginIsolated||!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('Local isolated diagnostic required');
    const {sliceMultiStlWithEngine}=await import('./scripts/slice-stl.mjs');
    const native=globalThis.__layerDiagnosticEngine?.engine;
    let forwarded=null;
    const sparseRotation=!!directions&&Object.hasOwn(directions,'sparse_infill_rotate_template');
    const fixtureOnly={solid_infill_line_width:'0.42',raft_layers:'0',spiral_mode:'0',seam_slope_type:'none',
      // Fixed CI-only controls for supports starting on the elevated floor. Never inject the tested layer counts.
      ...(onModelSupport?{support_on_build_plate_only:'0',support_critical_regions_only:'0',support_remove_small_overhang:'0',
        bridge_no_support:'0',...(Object.hasOwn(directions??{},'support_bottom_z_distance')?{}:{support_bottom_z_distance:'0.2'}),...(Object.hasOwn(directions??{},'support_top_z_distance')?{}:{support_top_z_distance:'0.2'})}:{}),
      // Rectilinear is not admitted by the restricted pattern adapter; keep this exact witness fixture private.
      ...(Object.hasOwn(directions??{},'support_object_first_layer_gap')&&!Object.hasOwn(directions??{},'raft_first_layer_expansion')?{raft_first_layer_expansion:'2'}:{}),
       ...(sparseRotation?{sparse_infill_pattern:'rectilinear',sparse_infill_density:'25%',infill_combination:'0',fill_multiline:'1',infill_anchor:'0',infill_anchor_max:'0'}:{}),
      ...(directions?{align_infill_direction_to_model:'0',ironing_type:'no ironing'}:{}),
      ...(brimFixtureType!==null?{brim_type:brimFixtureType,...(Object.hasOwn(directions??{},'brim_object_gap')?{}:{brim_object_gap:'0.2'})}:{}),
      // Only the two still-unsupported mouse-ear fixture controls are injected.
      ...(Object.hasOwn(directions??{},'brim_ears_max_angle')?{brim_ears_detection_length:'1',brim_ears_outer_only:'1'}:{}),
      ...(printFlowFilament!==null?{filament_flow_ratio:[String(printFlowFilament)],top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',sparse_infill_rotate_template:'',solid_infill_rotate_template:''}:{}),
      ...(directions&&Object.hasOwn(directions,'solid_infill_direction')&&!Object.hasOwn(directions,'solid_infill_rotate_template')?{solid_infill_rotate_template:''}:{})};
    const testEngine={createSession:async()=>{
      const session=await native.createSession();
      return {
        init:(...args)=>session.init(...args),
        applyProfile:(kind,encoded)=>{
          forwarded=JSON.parse(new TextDecoder().decode(encoded));
          if(Object.keys(fixtureOnly).some(k=>Object.hasOwn(forwarded,k)))throw new Error('Unexpected diagnostic-only override');
          return session.applyProfile(kind,new TextEncoder().encode(JSON.stringify({...forwarded,...fixtureOnly})));
        },
        setObjects:(...args)=>session.setObjects(...args),slice:(...args)=>session.slice(...args),
        getAsset:(...args)=>session.getAsset(...args),dispose:()=>session.dispose()
      };
    }};
    const result=await sliceMultiStlWithEngine(testEngine,[{bytes:new Uint8Array(bytes)}],null,{
      wall_generator:'classic',wall_loops:'2',top_shell_layers:'3',bottom_shell_layers:'3',
      top_surface_pattern:'monotonic',bottom_surface_pattern:'monotonic',
      ...(sparseRotation?{}:{sparse_infill_pattern:'grid',sparse_infill_density:15}),
      infill_wall_overlap:'30%',line_width:'0.42',inner_wall_line_width:'0.45',
      outer_wall_line_width:'0.42',seam_position:'back',enable_arc_fitting:'disabled',
      elefant_foot_compensation:'0',xy_contour_compensation:'0',xy_hole_compensation:'0',seam_gap:'0',
      top_bottom_infill_wall_overlap:overlap,...(directions?{...(printFlowFilament===null?{infill_direction:'45'}:{}),...directions}:{})});
    if(directions&&Object.entries(directions).some(([k,v])=>Array.isArray(v)
      ? JSON.stringify(forwarded?.[k])!==JSON.stringify(v) : forwarded?.[k]!==v))
      throw new Error('Diagnostic direction setting not forwarded verbatim');
    if(forwarded?.top_bottom_infill_wall_overlap!==overlap||forwarded?.infill_wall_overlap!=='30%')
      throw new Error('Independent scalar overlap settings were not forwarded');
    return new TextDecoder().decode(result.gcode);
  },{bytes:Array.from(fixture),overlap,directions,printFlowFilament,brimFixtureType,onModelSupport}));
  const restrictedSolidBase=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('0%')));
  const restrictedSolid30=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%')));
  const restrictedSolidReport={...compareSolidOverlap(restrictedSolidBase,restrictedSolid30),
    raw_baseline_equal:JSON.stringify(restrictedSolidBase)===JSON.stringify(solidOverlapBase),
    raw_candidate_equal:JSON.stringify(restrictedSolid30)===JSON.stringify(solidOverlap30),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_SOLID_SKIN_OVERLAP '+JSON.stringify(restrictedSolidReport));
  await writeFile(parityDir+'/restricted-solid-skin-wall-overlap.json',JSON.stringify(restrictedSolidReport,null,2)+'\n');
  assert.equal(restrictedSolidReport.matches,true);
  assert.equal(restrictedSolidReport.raw_baseline_equal,true);
  assert.equal(restrictedSolidReport.raw_candidate_equal,true);


  // CI-only fixed skin directions: isolate top and bottom with identical cube,
  // sparse fill direction and explicit model-alignment off. Long planar strokes
  // must switch dominant axis; linking strokes need not be axis-aligned.
  function skinAxis(strokes) {
    if(!Array.isArray(strokes)||strokes.length<4)return null;
    let x=0,y=0,other=0,n=0;
    for(const stroke of strokes){
      const m=/^(-?\d+):(-?\d+),(-?\d+)>(-?\d+),(-?\d+)$/.exec(stroke);
      if(!m)return null;
      const [,z,x1,y1,x2,y2]=m.map(Number);
      if(![z,x1,y1,x2,y2].every(Number.isSafeInteger))return null;
      const dx=Math.abs(x2-x1),dy=Math.abs(y2-y1),len=Math.hypot(dx,dy);
      if(len<2000)continue;
      n++;
      if(dy<=3)x+=len;
      else if(dx<=3)y+=len;
      else other+=len;
    }
    const total=x+y+other;
    if(n<4||!total)return null;
    const axis=x/total>=.8?'X':y/total>=.8?'Y':null;
    return {axis,long_strokes:n,x_mm:x/1000,y_mm:y/1000,other_mm:other/1000};
  }
  function compareSkinDirection(base,candidate,role) {
    if(!base||!candidate||!['top','bottom'].includes(role))return {matches:false};
    const before=skinAxis(base[role]),after=skinAxis(candidate[role]);
    const other=['top','bottom','sparse','wall'].filter(k=>k!==role);
    const unchanged=Object.fromEntries(other.map(k=>[k,Array.isArray(base[k])&&base[k].length>=4&&JSON.stringify(base[k])===JSON.stringify(candidate[k])]));
    return {matches:!!before?.axis&&!!after?.axis&&before.axis!==after.axis&&Object.values(unchanged).every(Boolean),role,before,after,unchanged};
  }
  {
    const x=Array.from({length:4},(_,i)=>'20000:0,'+(i*400)+'>10000,'+(i*400));
    const y=Array.from({length:4},(_,i)=>'20000:'+(i*400)+',0>'+(i*400)+',10000');
    const diag=Array.from({length:4},(_,i)=>'20000:0,'+(i*400)+'>10000,'+(10000+i*400));
    const b={top:x,bottom:x,sparse:x,wall:x};
    for(const ok of [skinAxis(x)?.axis==='X',skinAxis(y)?.axis==='Y',skinAxis(diag)?.axis===null,
      skinAxis(['invalid'])===null,skinAxis([...x.slice(0,3),'invalid'])===null,
      compareSkinDirection(b,{...b,top:y},'top').matches,
      compareSkinDirection(b,{...b,bottom:y},'bottom').matches,
      !compareSkinDirection(b,b,'top').matches,!compareSkinDirection(b,{...b,top:y,sparse:y},'top').matches,
      !compareSkinDirection(b,{...b,top:diag},'top').matches,!compareSkinDirection(b,{...b,top:y,wall:[]},'top').matches])
      assert.equal(ok,true,'Fixed skin direction auditor control');
  }
  const sliceFixedSkin=async(top,bottom)=>solidOverlapWitness(parseGcodeToolpaths(
    await sliceSolidOverlap('30%',{top_layer_direction:String(top),bottom_layer_direction:String(bottom),
      align_infill_direction_to_model:'0',infill_direction:'45',ironing_type:'no ironing'})));
  const fixedSkinBase=await sliceFixedSkin(0,0);
  const fixedSkinTop=await sliceFixedSkin(90,0);
  const fixedSkinBottom=await sliceFixedSkin(0,90);
  const fixedSkinReport={baseline:[0,0],top:compareSkinDirection(fixedSkinBase,fixedSkinTop,'top'),
    bottom:compareSkinDirection(fixedSkinBase,fixedSkinBottom,'bottom'),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_FIXED_SKIN_DIRECTIONS '+JSON.stringify(fixedSkinReport));
  await writeFile(parityDir+'/fixed-skin-directions.json',JSON.stringify(fixedSkinReport,null,2)+'\n');
  assert.equal(fixedSkinReport.top.matches,true,'Top fixed direction changes only top skin geometry');
  assert.equal(fixedSkinReport.bottom.matches,true,'Bottom fixed direction changes only bottom skin geometry');

  // Verify restricted forwarding against raw paths, plus explicit -1 versus omitted defaults.
  const directionControls={align_infill_direction_to_model:'0',infill_direction:'45',ironing_type:'no ironing'};
  const omittedSkin=solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('30%',directionControls)));
  const autoSkin=await sliceFixedSkin(-1,-1);
  assert.equal(JSON.stringify(autoSkin),JSON.stringify(omittedSkin),'Explicit native -1 must match omitted fixture defaults');
  const restrictedSkin=async(top,bottom)=>solidOverlapWitness(parseGcodeToolpaths(
    await sliceRestrictedSolidOverlap('30%',{top_layer_direction:String(top),bottom_layer_direction:String(bottom)})));
  const restrictedCases=[];
  for(const [top,bottom,raw] of [[0,0,fixedSkinBase],[90,0,fixedSkinTop],[0,90,fixedSkinBottom],[-1,-1,autoSkin]]){
    const actual=await restrictedSkin(top,bottom);
    const equal=JSON.stringify(raw)===JSON.stringify(actual);
    restrictedCases.push({top,bottom,raw_equal:equal,top_axis:skinAxis(actual.top),bottom_axis:skinAxis(actual.bottom)});
    assert.equal(equal,true,'Restricted skin geometry must equal raw for '+top+'/'+bottom);
  }
  const restrictedSkinReport={cases:restrictedCases,explicit_auto_matches_omission:true,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_FIXED_SKIN_DIRECTIONS '+JSON.stringify(restrictedSkinReport));
  await writeFile(parityDir+'/restricted-fixed-skin-directions.json',JSON.stringify(restrictedSkinReport,null,2)+'\n');


  // CI-only raw noncardinal fixed skin angles; retain exact restricted bounds until witnessed.
  function skinAngleWitness(strokes,target){
    if(!Array.isArray(strokes)||strokes.length<4||!Number.isFinite(target))return null;
    let total=0,aligned=0,n=0;
    for(const stroke of strokes){
      const m=/^(-?\d+):(-?\d+),(-?\d+)>(-?\d+),(-?\d+)$/.exec(stroke);
      if(!m)return null;
      const [,z,x1,y1,x2,y2]=m.map(Number);
      if(![z,x1,y1,x2,y2].every(Number.isSafeInteger))return null;
      const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy);
      if(len<2000)continue;
      const angle=Math.atan2(dy,dx)*180/Math.PI;
      const error=Math.abs(((angle-target+90)%180+180)%180-90);
      total+=len;n++;
      if(error<=.5)aligned+=len;
    }
    if(n<4||!total)return null;
    return {target_deg:target,long_strokes:n,total_mm:total/1000,aligned_mm:aligned/1000,aligned_fraction:aligned/total,matches:aligned/total>=.8};
  }

  function compareNoncardinalSkin(base,candidate,role,target){
    if(!base||!candidate||!['top','bottom'].includes(role))return {matches:false};
    const before=skinAngleWitness(base[role],0),after=skinAngleWitness(candidate[role],target);
    const other=['top','bottom','sparse','wall'].filter(k=>k!==role);
    const unchanged=Object.fromEntries(other.map(k=>[k,Array.isArray(base[k])&&base[k].length>=4&&JSON.stringify(base[k])===JSON.stringify(candidate[k])]));
    const changed=JSON.stringify(base[role])!==JSON.stringify(candidate[role]);
    return {matches:!!before?.matches&&!!after?.matches&&changed&&Object.values(unchanged).every(Boolean),role,before,after,changed,unchanged};
  }

  function noncardinalSkinControls(){
    const strokes=(dx,dy)=>Array.from({length:5},(_,i)=>`20000:${i*400},${i*400}>${i*400+dx},${i*400+dy}`);
    const x=strokes(10000,0),d45=strokes(10000,10000),d135=strokes(-10000,10000),d225=strokes(-10000,-10000),d22=strokes(10000,4142);
    const base={top:x,bottom:x,sparse:x,wall:x};
    return [skinAngleWitness(x,0)?.matches,skinAngleWitness(d45,45)?.matches,skinAngleWitness(d225,45)?.matches,skinAngleWitness(d135,135)?.matches,skinAngleWitness(d22,22.5)?.matches,
      !skinAngleWitness(d135,45)?.matches,!skinAngleWitness(x,22.5)?.matches,skinAngleWitness([...d45,'bad'],45)===null,skinAngleWitness(d45.slice(0,3),45)===null,
      skinAngleWitness(d45,NaN)===null,!skinAngleWitness([...d45,...x],45)?.matches,
      compareNoncardinalSkin(base,{...base,top:d45},'top',45).matches,
      compareNoncardinalSkin(base,{...base,bottom:d135},'bottom',135).matches,
      !compareNoncardinalSkin(base,{...base,top:d45,sparse:d45},'top',45).matches,
      !compareNoncardinalSkin(base,base,'top',45).matches];
  }
  for(const ok of noncardinalSkinControls())assert.equal(ok,true,'Noncardinal skin angle auditor control');
  const noncardinalCases=[], restrictedNoncardinalCases=[];
  for(const [top,bottom,role,target] of [[45,0,'top',45],[0,135,'bottom',135],[22.5,0,'top',22.5]]){
    const actual=await sliceFixedSkin(top,bottom);
    noncardinalCases.push({top,bottom,...compareNoncardinalSkin(fixedSkinBase,actual,role,target)});
    const forwarded=await restrictedSkin(top,bottom);
    restrictedNoncardinalCases.push({top,bottom,raw_equal:JSON.stringify(actual)===JSON.stringify(forwarded),...compareNoncardinalSkin(fixedSkinBase,forwarded,role,target)});
  }
  // Boundary and wraparound cases: compare raw and restricted geometry, not assumed identical paths at 0/360.
  for(const [top,bottom] of [[360,180],[0.001,359.999]]){
    const raw=await sliceFixedSkin(top,bottom), forwarded=await restrictedSkin(top,bottom);
    const topAngle=skinAngleWitness(forwarded.top,top), bottomAngle=skinAngleWitness(forwarded.bottom,bottom);
    const unchanged=['sparse','wall'].every(k=>JSON.stringify(fixedSkinBase[k])===JSON.stringify(forwarded[k]));
    restrictedNoncardinalCases.push({top,bottom,raw_equal:JSON.stringify(raw)===JSON.stringify(forwarded),topAngle,bottomAngle,unchanged,matches:!!topAngle?.matches&&!!bottomAngle?.matches&&unchanged});
  }
  const noncardinalReport={cases:noncardinalCases,restricted_cases:restrictedNoncardinalCases,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NONCARDINAL_FIXED_SKIN_DIRECTIONS '+JSON.stringify(noncardinalReport));
  await writeFile(parityDir+'/noncardinal-fixed-skin-directions.json',JSON.stringify(noncardinalReport,null,2)+'\n');
  assert.ok(noncardinalCases.every(c=>c.matches),'Noncardinal fixed angle must orient only the selected skin');
  assert.ok(restrictedNoncardinalCases.length===5&&restrictedNoncardinalCases.every(c=>c.matches&&c.raw_equal),'Restricted skin angles must match raw geometry and orientation');
  

  // CI-only: native solid direction controls automatic skins independently of sparse direction.
  // The normal solid pattern can rotate 90 degrees between layers, so compare axis families.
  function solidDirectionFamily(strokes,target){
    if(!Array.isArray(strokes)||!Number.isFinite(target))return null;
    let total=0,aligned=0,count=0;
    for(const stroke of strokes){
      const m=/^(-?\d+):(-?\d+),(-?\d+)>(-?\d+),(-?\d+)$/.exec(stroke);
      if(!m)return null;
      const [,z,x1,y1,x2,y2]=m.map(Number);
      if(![z,x1,y1,x2,y2].every(Number.isSafeInteger))return null;
      const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy);
      if(len<2000)continue;
      const error=Math.abs(((Math.atan2(dy,dx)*180/Math.PI-target+45)%90+90)%90-45);
      total+=len;count++;
      if(error<=.5)aligned+=len;
    }
    return count>=4&&total>0?{target_deg:target,long_strokes:count,aligned_fraction:aligned/total,matches:aligned/total>=.8}:null;
  }
  function compareAutomaticSolidDirection(a,b,fixedA,fixedB){
    if(![a,b,fixedA,fixedB].every(v=>v&&['top','bottom','sparse','wall'].every(k=>Array.isArray(v[k])&&v[k].length>=4)))return {matches:false};
    const same=(x,y,k)=>JSON.stringify(x[k])===JSON.stringify(y[k]);
    const auto45=Object.fromEntries(['top','bottom'].map(k=>[k,solidDirectionFamily(a[k],45)]));
    const auto0=Object.fromEntries(['top','bottom'].map(k=>[k,solidDirectionFamily(b[k],0)]));
    const changed=['top','bottom'].every(k=>!same(a,b,k));
    const automaticUntouched=['sparse','wall'].every(k=>same(a,b,k));
    const fixedUntouched=['top','bottom','sparse','wall'].every(k=>same(fixedA,fixedB,k));
    return {auto45,auto0,changed,automaticUntouched,fixedUntouched,
      matches:changed&&automaticUntouched&&fixedUntouched&&[...Object.values(auto45),...Object.values(auto0)].every(v=>v?.matches)};
  }
  function solidDirectionControls(){
    const make=(dx,dy)=>Array.from({length:5},(_,i)=>`20000:${i*500},0>${i*500+dx},${dy}`);
    const x=make(10000,0),y=make(0,10000),d=make(10000,10000),e=make(-10000,10000);
    const fixed={top:x,bottom:x,sparse:d,wall:x},a={...fixed,top:d,bottom:e},b={...fixed,top:y,bottom:x};
    return [solidDirectionFamily([...x,...y],0)?.matches,solidDirectionFamily([...d,...e],45)?.matches,
      !solidDirectionFamily(d,0)?.matches,solidDirectionFamily(x.slice(0,3),0)===null,
      solidDirectionFamily([...x,'invalid'],0)===null,solidDirectionFamily(x,NaN)===null,
      compareAutomaticSolidDirection(a,b,fixed,fixed).matches,
      !compareAutomaticSolidDirection(a,a,fixed,fixed).matches,
      !compareAutomaticSolidDirection(a,{...b,sparse:x},fixed,fixed).matches,
      !compareAutomaticSolidDirection(a,b,fixed,{...fixed,top:y}).matches,
      !compareAutomaticSolidDirection(null,b,fixed,fixed).matches];
  }
  for(const ok of solidDirectionControls())assert.equal(ok,true,'Automatic solid direction auditor control');
  const solidDirectionSlice=async(angle,skin)=>solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('30%',{
    ...directionControls,solid_infill_direction:String(angle),solid_infill_rotate_template:'',
    top_layer_direction:String(skin),bottom_layer_direction:String(skin)})));
  const automatic45=await solidDirectionSlice(45,-1),automatic0=await solidDirectionSlice(0,-1);
  const fixed45=await solidDirectionSlice(45,0),fixed0=await solidDirectionSlice(0,0);
  const solidDirectionReport={...compareAutomaticSolidDirection(automatic45,automatic0,fixed45,fixed0),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_AUTOMATIC_SOLID_DIRECTION '+JSON.stringify(solidDirectionReport));
  await writeFile(parityDir+'/automatic-solid-infill-direction.json',JSON.stringify(solidDirectionReport,null,2)+'\n');
  assert.equal(solidDirectionReport.matches,true,'Solid direction must affect automatic skins without changing fixed skins or central sparse/outer-wall geometry');
  const restrictedSolidDirections=[];
  for(const [angle,skin,raw] of [[45,-1,automatic45],[0,-1,automatic0],[45,0,fixed45],[0,0,fixed0]]){
    const actual=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      solid_infill_direction:String(angle),top_layer_direction:String(skin),bottom_layer_direction:String(skin)})));
    assert.ok(actual,'Missing restricted solid direction geometry');
    restrictedSolidDirections.push({angle,skin,raw_equal:JSON.stringify(actual)===JSON.stringify(raw)});
  }
  console.log('WASM_RESTRICTED_SOLID_DIRECTION '+JSON.stringify(restrictedSolidDirections));
  await writeFile(parityDir+'/restricted-solid-infill-direction.json',JSON.stringify({cases:restrictedSolidDirections,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSolidDirections.every(c=>c.raw_equal),'Restricted solid direction must reproduce raw geometry');

  // CI-only decimal/noncardinal solid-direction witness. Fixed skins must ignore it.
  function compareAdditionalSolidDirection(auto, fixed, baseline, fixedBaseline, angle){
    const roles=['top','bottom','sparse','wall'];
    if(!Number.isFinite(angle)||angle<0||angle>360||
      ![auto,fixed,baseline,fixedBaseline].every(v=>v&&roles.every(k=>Array.isArray(v[k])&&v[k].length>=4)))return {matches:false};
    const same=(a,b,k)=>JSON.stringify(a[k])===JSON.stringify(b[k]);
    const skins=Object.fromEntries(['top','bottom'].map(k=>[k,solidDirectionFamily(auto[k],angle)]));
    const untouched=['sparse','wall'].every(k=>same(auto,baseline,k));
    const fixedUntouched=roles.every(k=>same(fixed,fixedBaseline,k));
    const changed=['top','bottom'].every(k=>!same(auto,baseline,k));
    // 360 belongs to the zero-degree family; do not require different coordinates.
    const distinctFamily=angle%90!==0;
    return {angle,skins,untouched,fixedUntouched,changed,
      matches:untouched&&fixedUntouched&&(!distinctFamily||changed)&&Object.values(skins).every(v=>v?.matches)};
  }
  function additionalSolidDirectionControls(){
    const make=(dx,dy)=>Array.from({length:5},(_,i)=>'20000:'+i*500+',0>'+(i*500+dx)+','+dy);
    const x=make(10000,0),d=make(10000,4142),e=make(-5000,8660);
    const base={top:x,bottom:x,sparse:x,wall:x},a={...base,top:d,bottom:d},b={...base,top:e,bottom:e};
    return [compareAdditionalSolidDirection(a,base,base,base,22.5).matches,
      compareAdditionalSolidDirection(b,base,base,base,120).matches,
      compareAdditionalSolidDirection(base,base,base,base,360).matches,
      !compareAdditionalSolidDirection(a,base,base,base,120).matches,
      !compareAdditionalSolidDirection({...a,wall:d},base,base,base,22.5).matches,
      !compareAdditionalSolidDirection(a,{...base,bottom:d},base,base,22.5).matches,
      !compareAdditionalSolidDirection({...a,bottom:x},base,base,base,22.5).matches,
      !compareAdditionalSolidDirection(a,base,base,base,361).matches,
      !compareAdditionalSolidDirection(null,base,base,base,22.5).matches];
  }
  for(const ok of additionalSolidDirectionControls())assert.equal(ok,true,'Decimal solid direction auditor control');
  const additionalSolidDirections=[],restrictedDecimalSolidDirections=[];
  for(const angle of [22.5,120,360]){
    const auto=await solidDirectionSlice(angle,-1),fixed=await solidDirectionSlice(angle,0);
    additionalSolidDirections.push(compareAdditionalSolidDirection(auto,fixed,automatic0,fixed0,angle));
    for(const [skin,raw] of [[-1,auto],[0,fixed]]){
      const actual=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
        solid_infill_direction:String(angle),top_layer_direction:String(skin),bottom_layer_direction:String(skin)})));
      restrictedDecimalSolidDirections.push({angle,skin,raw_equal:!!actual&&JSON.stringify(actual)===JSON.stringify(raw)});
    }
  }
  console.log('WASM_DECIMAL_SOLID_DIRECTION '+JSON.stringify(additionalSolidDirections));
  await writeFile(parityDir+'/decimal-solid-infill-direction.json',JSON.stringify({cases:additionalSolidDirections,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(additionalSolidDirections.length===3&&additionalSolidDirections.every(c=>c.matches),'Decimal solid directions must preserve fixed skins and unrelated geometry');
  // Compare boundary decimals with their own raw geometry, not an assumed periodic equivalent.
  for(const angle of [0.001,359.999]){
    const raw=await solidDirectionSlice(angle,-1);
    const actual=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      solid_infill_direction:String(angle),top_layer_direction:'-1',bottom_layer_direction:'-1'})));
    const roles=['top','bottom','sparse','wall'];
    const complete=!!raw&&!!actual&&roles.every(k=>Array.isArray(raw[k])&&raw[k].length>=4);
    restrictedDecimalSolidDirections.push({angle,skin:-1,raw_equal:complete&&JSON.stringify(actual)===JSON.stringify(raw)});
  }
  console.log('WASM_RESTRICTED_DECIMAL_SOLID_DIRECTION '+JSON.stringify(restrictedDecimalSolidDirections));
  await writeFile(parityDir+'/restricted-decimal-solid-infill-direction.json',JSON.stringify({cases:restrictedDecimalSolidDirections,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedDecimalSolidDirections.length===8&&restrictedDecimalSolidDirections.every(c=>c.raw_equal),'Restricted decimal solid direction must reproduce raw role geometry');



  // CI-only simple rotation lists: absolute object-layer modulo, no metalanguage.
  function auditSolidRotationTemplate(auto,fixed,baseline,fixedBaseline,angles) {
    const roles=['top','bottom','sparse','wall'];
    if(!Array.isArray(angles)||angles.length<2||angles.some(a=>!Number.isFinite(a)||a<0||a>360)||
       ![auto,fixed,baseline,fixedBaseline].every(v=>v&&roles.every(k=>Array.isArray(v[k])&&v[k].length>=4)))return {matches:false};
    const zOf=s=>typeof s==='string'&&/^-?\d+:/.test(s)?Number(s.split(':',1)[0]):NaN;
    const levels=[...new Set(auto.wall.map(zOf))].sort((a,b)=>a-b);
    if(levels.some(z=>!Number.isSafeInteger(z))||levels.length<angles.length*2)return {matches:false};
    const reports={};
    for(const role of ['top','bottom']){
      const byZ=new Map();
      for(const stroke of auto[role]){
        const m=/^(-?\d+):(-?\d+),(-?\d+)>(-?\d+),(-?\d+)$/.exec(stroke);
        if(!m)return {matches:false};
        const [,z,x1,y1,x2,y2]=m.map(Number);
        if(![z,x1,y1,x2,y2].every(Number.isSafeInteger)||!levels.includes(z))return {matches:false};
        if(!byZ.has(z))byZ.set(z,{total:0,aligned:0,count:0});
        const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy);
        if(len<2000)continue;
        const target=angles[levels.indexOf(z)%angles.length];
        const error=Math.abs(((Math.atan2(dy,dx)*180/Math.PI-target+90)%180+180)%180-90);
        const v=byZ.get(z);v.total+=len;v.count++;if(error<=.5)v.aligned+=len;
      }
      reports[role]=[...byZ].sort((a,b)=>a[0]-b[0]).map(([z,v])=>({z_mm:z/1000,index:levels.indexOf(z),target_deg:angles[levels.indexOf(z)%angles.length],long_strokes:v.count,aligned_fraction:v.total?v.aligned/v.total:0,matches:v.count>=4&&v.total>0&&v.aligned/v.total>=.8}));
    }
    const same=(a,b,k)=>JSON.stringify(a[k])===JSON.stringify(b[k]);
    const untouched=['wall','sparse'].every(k=>same(auto,baseline,k));
    const fixedUntouched=roles.every(k=>same(fixed,fixedBaseline,k));
    const observed=Object.values(reports).flat();
    const distinct=new Set(observed.map(v=>v.target_deg%180)).size>=2;
    return {matches:untouched&&fixedUntouched&&distinct&&observed.every(v=>v.matches),
      layer_count:levels.length,angles,reports,untouched,fixedUntouched,distinct};
  }

  function solidRotationTemplateControls(){
    const make=(z,dx,dy)=>Array.from({length:5},(_,i)=>`${z}:${i*400},0>${i*400+dx},${dy}`);
    const x=z=>make(z,10000,0),d=z=>make(z,10000,5774);
    const wall=[200,400,600,800].flatMap(x),base={top:x(800),bottom:x(200),sparse:x(400),wall};
    const a={...base,top:d(800)},b={...base,bottom:d(200)};
    const audit=(auto,fixed=base,angles=[0,30])=>auditSolidRotationTemplate(auto,fixed,base,base,angles);
    return [audit(a).matches,audit(b,base,[30,0]).matches,
      !audit(base).matches,!audit(b).matches,!audit({...a,sparse:d(400)}).matches,
      !audit(a,{...base,top:d(800)}).matches,!audit({...a,top:d(900)}).matches,
      !audit({...a,top:[...a.top,'bad']}).matches,!audit({...a,wall:x(200)}).matches,
      !audit(a,base,[0,NaN]).matches,!audit({...a,top:[]}).matches];
  }
  for(const ok of solidRotationTemplateControls())assert.equal(ok,true,'Solid rotation template auditor control');
  const rotationTemplateSlice=async(angles,skin)=>solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('30%',{
    ...directionControls,solid_infill_direction:'0',solid_infill_rotate_template:angles.join(','),
    top_layer_direction:String(skin),bottom_layer_direction:String(skin)})));
  const rotationTemplateCases=[];
  const rotationTemplateAutos=[],rotationTemplateFixed=[];
  for(const angles of [[0,30],[30,0]]){
    const auto=await rotationTemplateSlice(angles,-1),fixed=await rotationTemplateSlice(angles,0);
    rotationTemplateAutos.push(auto);rotationTemplateFixed.push(fixed);
    rotationTemplateCases.push(auditSolidRotationTemplate(auto,fixed,automatic0,fixed0,angles));
  }
  const rotationPhaseChanged=!!rotationTemplateAutos[0]&&!!rotationTemplateAutos[1]&&['top','bottom'].every(k=>
    JSON.stringify(rotationTemplateAutos[0][k])!==JSON.stringify(rotationTemplateAutos[1][k]));
  const rotationTemplateReport={cases:rotationTemplateCases,phase_changed:rotationPhaseChanged,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SOLID_ROTATION_TEMPLATE '+JSON.stringify(rotationTemplateReport));
  await writeFile(parityDir+'/solid-rotation-template.json',JSON.stringify(rotationTemplateReport,null,2)+'\n');
  assert.ok(rotationPhaseChanged&&rotationTemplateCases.every(c=>c.matches),
    'Simple solid rotation lists must follow object-layer modulo while fixed skins and unrelated roles remain unchanged');

  // The tested native string must come from the restricted adapter, not fixtureOnly.
  const restrictedRotationCases=[];
  for(const [template,auto,fixed] of [['0,30',rotationTemplateAutos[0],rotationTemplateFixed[0]],
    ['30,0',rotationTemplateAutos[1],rotationTemplateFixed[1]],['',automatic0,fixed0]]){
    for(const [skin,raw] of [[-1,auto],[0,fixed]]){
      const actual=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
        solid_infill_direction:'0',solid_infill_rotate_template:template,
        top_layer_direction:String(skin),bottom_layer_direction:String(skin)})));
      const complete=!!raw&&!!actual&&['top','bottom','sparse','wall'].every(k=>Array.isArray(raw[k])&&raw[k].length>=4);
      restrictedRotationCases.push({template,skin,raw_equal:complete&&JSON.stringify(actual)===JSON.stringify(raw)});
    }
  }
  console.log('WASM_RESTRICTED_SOLID_ROTATION_TEMPLATE '+JSON.stringify(restrictedRotationCases));
  await writeFile(parityDir+'/restricted-solid-rotation-template.json',JSON.stringify({cases:restrictedRotationCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedRotationCases.length===6&&restrictedRotationCases.every(c=>c.raw_equal),
    'Restricted solid rotation lists and explicit clear must match raw role geometry');


  // CI-only sparse rectilinear template: audit every central layer, not just skins.
  function auditSparseRotationTemplate(base,candidate,angles){
    const roles=['top','bottom','sparse','wall'];
    if(!Array.isArray(angles)||angles.length<2||angles.some(a=>!Number.isFinite(a)||a<0||a>360)||
       ![base,candidate].every(v=>v&&roles.every(k=>Array.isArray(v[k])&&v[k].length>=4)))return {matches:false};
    const zOf=s=>typeof s==='string'&&/^-?\d+:/.test(s)?Number(s.split(':',1)[0]):NaN;
    const levels=[...new Set(candidate.wall.map(zOf))].sort((a,b)=>a-b);
    if(levels.some(z=>!Number.isSafeInteger(z)))return {matches:false};
    const expected=levels.filter(z=>z>=5000&&z<=15000);
    if(expected.length<angles.length*2)return {matches:false};
    const byZ=new Map();
    for(const stroke of candidate.sparse){
      const z=zOf(stroke);
      if(!expected.includes(z))return {matches:false};
      if(!byZ.has(z))byZ.set(z,[]);
      byZ.get(z).push(stroke);
    }
    const reports=expected.map(z=>{
      const index=levels.indexOf(z),target=angles[index%angles.length];
      const report=skinAngleWitness(byZ.get(z),target);
      return {z_mm:z/1000,index,target_deg:target,long_strokes:report?.long_strokes??0,
        aligned_fraction:report?.aligned_fraction??0,matches:report?.matches===true};
    });
    const same=(a,b,k)=>JSON.stringify(a[k])===JSON.stringify(b[k]);
    const untouched=['top','bottom','wall'].every(k=>same(base,candidate,k));
    const distinct=new Set(reports.map(v=>v.target_deg%180)).size>=2;
    const changed=!same(base,candidate,'sparse');
    return {matches:untouched&&distinct&&changed&&reports.every(v=>v.matches),
      layer_count:levels.length,central_layers:reports.length,untouched,distinct,changed,reports};
  }

  function sparseRotationTemplateControls(){
    const make=(z,dx,dy)=>Array.from({length:5},(_,i)=>z+':'+i*400+',0>'+(i*400+dx)+','+dy);
    const levels=[4800,5000,5200,5400,5600];
    const x=z=>make(z,10000,0),d=z=>make(z,10000,5774);
    const wall=levels.flatMap(x),base={top:x(5600),bottom:x(4800),sparse:levels.slice(1).flatMap(x),wall};
    const a={...base,sparse:[...d(5000),...x(5200),...d(5400),...x(5600)]};
    const b={...base,sparse:[...x(5000),...d(5200),...x(5400),...d(5600)]};
    const audit=(v,angles=[0,30])=>auditSparseRotationTemplate(base,v,angles);
    return [audit(a).matches,audit(b,[30,0]).matches,!audit(b).matches,!audit(base).matches,
      !audit({...a,top:d(5600)}).matches,!audit({...a,wall:wall.slice(5)}).matches,
      !audit({...a,sparse:a.sparse.filter(s=>!s.startsWith('5200:'))}).matches,
      !audit({...a,sparse:[...a.sparse,'5000:bad']}).matches,
      !audit({...a,sparse:[...a.sparse,...x(5800)]}).matches,!audit(a,[0,NaN]).matches];
  }

  for(const ok of sparseRotationTemplateControls())assert.equal(ok,true,'Sparse rotation template auditor control');
  const sparseRotationSlice=async(template,angle)=>solidOverlapWitness(parseGcodeToolpaths(await sliceSolidOverlap('30%',{
    ...directionControls,sparse_infill_pattern:'rectilinear',sparse_infill_density:'25%',
    infill_combination:'0',fill_multiline:'1',infill_anchor:'0',infill_anchor_max:'0',
    infill_direction:String(angle),sparse_infill_rotate_template:template,
    solid_infill_rotate_template:'',top_layer_direction:'0',bottom_layer_direction:'0'})));
  const sparseRotationBase=await sparseRotationSlice('',45);
  const sparseRotationA=await sparseRotationSlice('0,30',0);
  const sparseRotationB=await sparseRotationSlice('30,0',0);
  const sparseRotationOverride=await sparseRotationSlice('0,30',90);
  const sparseRotationCases=[auditSparseRotationTemplate(sparseRotationBase,sparseRotationA,[0,30]),
    auditSparseRotationTemplate(sparseRotationBase,sparseRotationB,[30,0]),
    auditSparseRotationTemplate(sparseRotationBase,sparseRotationOverride,[0,30])];
  const sparseRotationReport={cases:sparseRotationCases,
    phase_changed:!!sparseRotationA&&!!sparseRotationB&&JSON.stringify(sparseRotationA.sparse)!==JSON.stringify(sparseRotationB.sparse),
    base_angle_ignored:!!sparseRotationA&&!!sparseRotationOverride&&JSON.stringify(sparseRotationA)===JSON.stringify(sparseRotationOverride),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SPARSE_ROTATION_TEMPLATE '+JSON.stringify(sparseRotationReport));
  await writeFile(parityDir+'/sparse-rotation-template.json',JSON.stringify(sparseRotationReport,null,2)+'\n');
  assert.ok(sparseRotationReport.phase_changed&&sparseRotationReport.base_angle_ignored&&sparseRotationCases.every(c=>c.matches),
    'Sparse rectilinear rotation list must follow layer phase and override base angle without changing other roles');

  // Compare the exact restricted adapter string (including explicit clear) to the raw witness.
  const restrictedSparseRotationCases=[];
  for(const [template,angle,raw] of [['',45,sparseRotationBase],['0,30',0,sparseRotationA],
    ['30,0',0,sparseRotationB],['0,30',90,sparseRotationOverride]]){
    const actual=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      sparse_infill_rotate_template:template,infill_direction:String(angle),solid_infill_rotate_template:'',
      top_layer_direction:'0',bottom_layer_direction:'0'})));
    const complete=!!raw&&!!actual&&['top','bottom','sparse','wall'].every(k=>Array.isArray(raw[k])&&raw[k].length>=4);
    restrictedSparseRotationCases.push({template,angle,raw_equal:complete&&JSON.stringify(actual)===JSON.stringify(raw)});
  }
  console.log('WASM_RESTRICTED_SPARSE_ROTATION_TEMPLATE '+JSON.stringify(restrictedSparseRotationCases));
  await writeFile(parityDir+'/restricted-sparse-rotation-template.json',JSON.stringify({cases:restrictedSparseRotationCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSparseRotationCases.length===4&&restrictedSparseRotationCases.every(c=>c.raw_equal),
    'Restricted sparse rotation lists and explicit clear must match raw role geometry');

  // Longer plain lists: compare accepted sparse raw witnesses with restricted adapter forwarding.
  // Pinned upstream Fill.cpp uses object-relative layer index modulo numeric list length.
  const longerSparseLists=[[0,22.5,120],[0,30,60,90]];
  const longerSparseReports=[];
  const restrictedLongerSparseReports=[];
  for(const angles of longerSparseLists){
    const actual=await sparseRotationSlice(angles.join(','),0);
    const report=auditSparseRotationTemplate(sparseRotationBase,actual,angles);
    const observedPhases=new Set((report.reports??[]).map(v=>v.index%angles.length));
    const everyPhase=observedPhases.size===angles.length;
    longerSparseReports.push({...report,angles,every_phase:everyPhase});
    const template=angles.join(',');
    const forwarded=solidOverlapWitness(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      sparse_infill_rotate_template:template,infill_direction:'0',solid_infill_rotate_template:'',
      top_layer_direction:'0',bottom_layer_direction:'0'})));
    const complete=!!actual&&!!forwarded&&['top','bottom','sparse','wall'].every(k=>Array.isArray(actual[k])&&actual[k].length>=4);
    restrictedLongerSparseReports.push({template,raw_equal:complete&&JSON.stringify(forwarded)===JSON.stringify(actual)});
  }
  console.log('WASM_RESTRICTED_LONGER_SPARSE_ROTATION_LISTS '+JSON.stringify(restrictedLongerSparseReports));
  await writeFile(parityDir+'/restricted-longer-sparse-rotation-lists.json',JSON.stringify({cases:restrictedLongerSparseReports,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedLongerSparseReports.length===2&&restrictedLongerSparseReports.every(v=>v.raw_equal),
    'Longer restricted sparse lists must match raw role geometry');
  const longerSolidAngles=[0,30,60,90];
  const longerSolidAuto=await rotationTemplateSlice(longerSolidAngles,-1);
  const longerSolidFixed=await rotationTemplateSlice(longerSolidAngles,0);
  const longerSolidReport=auditSolidRotationTemplate(longerSolidAuto,longerSolidFixed,automatic0,fixed0,longerSolidAngles);
  // The 100-layer cube exposes phases 0 and 3 at its outermost skins; it
  // does not witness the middle phases of a four-element solid list.
  const longerRotationReport={sparse:longerSparseReports,solid:longerSolidReport,
    solid_all_phases_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_LONGER_ROTATION_LISTS '+JSON.stringify(longerRotationReport));
  await writeFile(parityDir+'/longer-rotation-lists.json',JSON.stringify(longerRotationReport,null,2)+'\n');
  assert.ok(longerSparseReports.length===2&&longerSparseReports.every(v=>v.matches&&v.every_phase)&&longerSolidReport.matches,
    'Longer plain rotation lists must follow object-layer modulo and preserve unrelated geometry');


  // CI-only object flow multiplier witness. Same geometry, distinct filament factor.
  function measurePrintFlow(parsed) {
    if(!parsed||parsed.skippedMalformedMotion!==0||parsed.skippedArcs!==0||parsed.renderedArcs!==0||!Array.isArray(parsed.layers))return null;
    const roles=Object.fromEntries(['outer wall','inner wall','sparse infill','top surface','bottom surface'].map(k=>[k,{xy_mm:0,e_mm:0,geometry:[]}]));
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(!Object.hasOwn(roles,s.feature)||s.extrusion!==true)continue;
      const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2];
      if(s.sourceMotion!=='G1'||![...xyz,s.commandedPositiveEMm].every(Number.isFinite)||s.commandedPositiveEMm<=0||Math.abs(s.z2-s.z1)>0.0005)return null;
      const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(len<=0)return null;
      const points=[xyz.slice(0,3),xyz.slice(3)].map(p=>p.map(v=>Math.round(v*1000)).join(',')).sort();
      const v=roles[s.feature];v.xy_mm+=len;v.e_mm+=s.commandedPositiveEMm;v.geometry.push(points.join('/'));
    }
    for(const v of Object.values(roles)){
      if(v.geometry.length<4||!Number.isFinite(v.xy_mm)||!Number.isFinite(v.e_mm)||v.xy_mm<=0||v.e_mm<=0)return null;
      v.geometry.sort();
    }
    return roles;
  }

  function comparePrintFlow(base,candidate,expected) {
    if(!base||!candidate||!Number.isFinite(expected)||expected<=0)return {matches:false};
    const reports={};
    for(const [role,b] of Object.entries(base)){
      const v=candidate[role];
      if(!v)return {matches:false};
      const geometry_equal=JSON.stringify(b.geometry)===JSON.stringify(v.geometry);
      const ratio=(v.e_mm/v.xy_mm)/(b.e_mm/b.xy_mm);
      reports[role]={strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm,ratio,expected,geometry_equal,
        matches:geometry_equal&&Number.isFinite(ratio)&&Math.abs(ratio-expected)<=0.015};
    }
    return {matches:Object.keys(reports).length===5&&Object.values(reports).every(v=>v.matches),reports};
  }

  function printFlowControls(){
    const make=(factor=1)=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:
      ['outer wall','inner wall','sparse infill','top surface','bottom surface'].flatMap((feature,i)=>
        Array.from({length:5},(_,j)=>({feature,extrusion:true,sourceMotion:'G1',x1:0,x2:10,y1:j,y2:j,z1:i+1,z2:i+1,commandedPositiveEMm:0.2*factor})))}]});
    const base=measurePrintFlow(make()),low=measurePrintFlow(make(.95)),high=measurePrintFlow(make(1.05)),product=measurePrintFlow(make(.84));
    const moved=make(1.05);moved.layers[0].segments[0].x2+=.1;
    const missing=make(1.05);missing.layers[0].segments=missing.layers[0].segments.filter(s=>s.feature!=='inner wall');
    const wrongRole=make(1.05);wrongRole.layers[0].segments[0].commandedPositiveEMm*=2;
    const malformed=make(1.05);malformed.layers[0].segments[0].commandedPositiveEMm=NaN;
    return [comparePrintFlow(base,low,.95).matches,comparePrintFlow(base,high,1.05).matches,
      comparePrintFlow(base,product,.84).matches,!comparePrintFlow(base,base,.95).matches,
      !comparePrintFlow(base,measurePrintFlow(moved),1.05).matches,measurePrintFlow(missing)===null,
      !comparePrintFlow(base,measurePrintFlow(wrongRole),1.05).matches,measurePrintFlow(malformed)===null,
      measurePrintFlow({...make(),skippedArcs:1})===null,!comparePrintFlow(base,product,1.05).matches];
  }
  for(const ok of printFlowControls())assert.equal(ok,true,'Object flow auditor control');
  const printFlowSlice=async(print,filament)=>measurePrintFlow(parseGcodeToolpaths(await sliceSolidOverlap('30%',{
    print_flow_ratio:String(print),filament_flow_ratio:[String(filament)],
    top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
    align_infill_direction_to_model:'0',ironing_type:'no ironing',sparse_infill_rotate_template:'',solid_infill_rotate_template:''
  })));
  const printFlowBase=await printFlowSlice(1,1);
  const printFlowCases=[],restrictedPrintFlowCases=[];
  const restrictedPrintFlowSlice=async(print,filament)=>measurePrintFlow(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{print_flow_ratio:String(print)},filament)));
  const restrictedPrintFlowBase=await restrictedPrintFlowSlice(1,1);
  function exactPrintFlowComparison(raw,forwarded) {
    const report=comparePrintFlow(raw,forwarded,1);
    return {...report,matches:report.matches&&Object.values(report.reports??{}).every(v=>Math.abs(v.ratio-1)<=1e-5)};
  }
  restrictedPrintFlowCases.push({print:1,filament:1,...exactPrintFlowComparison(printFlowBase,restrictedPrintFlowBase)});
  for(const [print,filament] of [[.95,1],[1.05,1],[1.05,.8]]){
    const actual=await printFlowSlice(print,filament);
    printFlowCases.push({print,filament,...comparePrintFlow(printFlowBase,actual,print*filament)});
    const forwarded=await restrictedPrintFlowSlice(print,filament);
    restrictedPrintFlowCases.push({print,filament,...exactPrintFlowComparison(actual,forwarded)});
  }
  const printFlowReport={cases:printFlowCases,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_PRINT_FLOW_RATIO '+JSON.stringify(printFlowReport));
  await writeFile(parityDir+'/print-flow-ratio.json',JSON.stringify(printFlowReport,null,2)+'\n');
  assert.ok(printFlowCases.length===3&&printFlowCases.every(v=>v.matches),
    'Object flow must multiply filament flow for each selected role without changing its planar geometry');
  console.log('WASM_RESTRICTED_PRINT_FLOW_RATIO '+JSON.stringify(restrictedPrintFlowCases));
  await writeFile(parityDir+'/restricted-print-flow-ratio.json',JSON.stringify({cases:restrictedPrintFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedPrintFlowCases.length===4&&restrictedPrintFlowCases.every(v=>v.matches),
    'Restricted object flow must match raw role geometry and E/XY');


  // CI-only outer brim width witness; disable skirt to isolate explicit native Brim tags.
  function measureOuterBrim(parsed,{requireSparse=true}={}){
    if(!parsed||parsed.skippedMalformedMotion!==0||parsed.skippedArcs!==0||parsed.renderedArcs!==0||!Array.isArray(parsed.layers))return null;
    const walls=[],brim=[],upper=[];
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.extrusion!==true||!['outer wall','sparse infill','brim'].includes(s.feature))continue;
      const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2];
      if(s.sourceMotion!=='G1'||![...xyz,s.commandedPositiveEMm].every(Number.isFinite)||
         s.commandedPositiveEMm<=0||Math.abs(s.z2-s.z1)>0.0005)return null;
      const length=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(length<=0)return null;
      const points=[xyz.slice(0,3),xyz.slice(3)];
      const sig=points.map(p=>p.map(v=>Math.round(v*1000)).join(',')).sort().join('/');
      const row={z:Math.round(s.z2*1000),points,length,sig,feature:s.feature};
      if(s.feature==='brim')brim.push(row);
      else {upper.push(row);if(s.feature==='outer wall')walls.push(row);}
    }
    if(!walls.length)return null;
    const firstZ=walls.reduce((a,v)=>Math.min(a,v.z),Infinity);
    const firstWalls=walls.filter(v=>v.z===firstZ);
    const bounds=rows=>{
      const b=[Infinity,Infinity,-Infinity,-Infinity];
      for(const {points} of rows)for(const [x,y] of points){
        b[0]=Math.min(b[0],x);b[1]=Math.min(b[1],y);b[2]=Math.max(b[2],x);b[3]=Math.max(b[3],y);
      }
      return b;
    };
    const wallBounds=bounds(firstWalls);
    const upperGeometry=upper.filter(v=>v.z>firstZ).map(v=>v.feature+':'+v.sig).sort();
    if(firstWalls.length<4||upperGeometry.length<4||(requireSparse&&!upper.some(v=>v.z>firstZ&&v.feature==='sparse infill'))||
       !upper.some(v=>v.z>firstZ&&v.feature==='outer wall')||brim.some(v=>v.z!==firstZ))return null;
    const b=brim.length?bounds(brim):null;
    const margins=b?[wallBounds[0]-b[0],wallBounds[1]-b[1],b[2]-wallBounds[2],b[3]-wallBounds[3]]:null;
    return {first_z_mm:firstZ/1000,wall_bounds:wallBounds,upperGeometry,brim_strokes:brim.length,
      brim_length_mm:brim.reduce((a,v)=>a+v.length,0),margins_mm:margins,brimGeometry:brim.map(v=>v.sig).sort()};
  }

  function compareOuterBrim(base,narrow,wide,disabled){
    if([base,narrow,wide,disabled].some(v=>!v))return {matches:false};
    const sameGeometry=[narrow,wide,disabled].every(v=>v.first_z_mm===base.first_z_mm&&
      JSON.stringify(v.wall_bounds)===JSON.stringify(base.wall_bounds)&&
      JSON.stringify(v.upperGeometry)===JSON.stringify(base.upperGeometry));
    const empty=[base,disabled].every(v=>v.brim_strokes===0&&v.brim_length_mm===0&&v.margins_mm===null);
    const grows=narrow.brim_strokes>=4&&wide.brim_strokes>narrow.brim_strokes&&
      wide.brim_length_mm>narrow.brim_length_mm&&narrow.margins_mm?.length===4&&wide.margins_mm?.length===4&&
      narrow.margins_mm.every((v,i)=>Number.isFinite(v)&&v>0&&wide.margins_mm[i]>v+1);
    const summary=v=>({first_z_mm:v.first_z_mm,wall_bounds:v.wall_bounds,brim_strokes:v.brim_strokes,brim_length_mm:v.brim_length_mm,margins_mm:v.margins_mm});
    return {matches:!!(sameGeometry&&empty&&grows),sameGeometry,empty,grows:!!grows,
      zero:summary(base),narrow:summary(narrow),wide:summary(wide),disabled:summary(disabled)};
  }

  function brimWidthControls(){
    const ring=(r,z,feature)=>[[-r,-r],[r,-r],[r,r],[-r,r]].map(([x,y],i,a)=>{
      const [x2,y2]=a[(i+1)%4];return {feature,extrusion:true,sourceMotion:'G1',x1:x,y1:y,z1:z,x2,y2,z2:z,commandedPositiveEMm:1};
    });
    const make=(radii=[])=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:[
      ...ring(10,.2,'outer wall'),...ring(10,.4,'outer wall'),...ring(8,.4,'sparse infill'),
      ...radii.flatMap(r=>ring(r,.2,'brim'))]}]});
    const b=measureOuterBrim(make()),n=measureOuterBrim(make([11,12])),w=measureOuterBrim(make([11,12,13,14,15]));
    const wrongZ=make([11]);wrongZ.layers[0].segments.at(-1).z1=.4;wrongZ.layers[0].segments.at(-1).z2=.4;
    const moved=make([11,12,13,14,15]);moved.layers[0].segments[4].x2+=.1;
    const badE=make([11]);badE.layers[0].segments.at(-1).commandedPositiveEMm=NaN;
    return [compareOuterBrim(b,n,w,b).matches,!compareOuterBrim(b,n,n,b).matches,
      !compareOuterBrim(b,n,w,n).matches,!compareOuterBrim(n,n,w,b).matches,
      !compareOuterBrim(b,n,measureOuterBrim(moved),b).matches,measureOuterBrim(wrongZ)===null,
      measureOuterBrim(badE)===null,measureOuterBrim({...make(),renderedArcs:1})===null,
      !compareOuterBrim(b,w,n,b).matches];
  }
  for(const ok of brimWidthControls())assert.equal(ok,true,'Outer brim width auditor control');
  const brimWidthSlice=async(width,type)=>measureOuterBrim(parseGcodeToolpaths(await sliceSolidOverlap('30%',{
    brim_type:type,brim_width:String(width),brim_object_gap:'0.2',skirt_loops:'0',infill_direction:'45',
    enable_support:'0',ironing_type:'no ironing',align_infill_direction_to_model:'0'
  })));
  const brimWitnessCases=[[0,'outer_only'],[2,'outer_only'],[5,'outer_only'],[5,'no_brim']];
  const rawBrimCases=[];
  for(const [width,type] of brimWitnessCases)rawBrimCases.push(await brimWidthSlice(width,type));
  const brimWidthReport={...compareOuterBrim(...rawBrimCases),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_OUTER_BRIM_WIDTH '+JSON.stringify(brimWidthReport));
  await writeFile(parityDir+'/outer-brim-width.json',JSON.stringify(brimWidthReport,null,2)+'\n');
  assert.equal(brimWidthReport.matches,true,'Outer brim must grow with width on first layer only; explicit zero/no-brim suppress paths and preserve wall bounds/upper geometry');

  // Only width passes through the new adapter path. Type/gap remain CI-only controls.
  const restrictedBrimCases=[];
  for(const [i,[width,type]] of brimWitnessCases.entries()){
    const raw=rawBrimCases[i];
    const actual=measureOuterBrim(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      brim_width:String(width),skirt_loops:'0',enable_support:'0'
    },null,type)));
    const matches=!!(raw&&actual&&raw.first_z_mm===actual.first_z_mm&&
      JSON.stringify(raw.wall_bounds)===JSON.stringify(actual.wall_bounds)&&
      JSON.stringify(raw.upperGeometry)===JSON.stringify(actual.upperGeometry)&&
      JSON.stringify(raw.brimGeometry)===JSON.stringify(actual.brimGeometry)&&
      Math.abs(raw.brim_length_mm-actual.brim_length_mm)<=0.001);
    restrictedBrimCases.push({width,type,brim_strokes:actual?.brim_strokes??null,matches});
  }
  console.log('WASM_RESTRICTED_BRIM_WIDTH '+JSON.stringify(restrictedBrimCases));
  await writeFile(parityDir+'/restricted-brim-width.json',JSON.stringify({cases:restrictedBrimCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBrimCases.length===4&&restrictedBrimCases.every(v=>v.matches),'Restricted brim width must match raw brim and upper geometry');


  // CI-only gap witness, fixed explicit outer brim width 5 mm.
  function measureBrimGap(parsed){
    const base=measureOuterBrim(parsed);
    if(!base)return null;
    if(base.brim_strokes===0)return {...base,innerMargins:null,innerCoverage:null};
    const [xmin,ymin,xmax,ymax]=base.wall_bounds;
    const sides=[[],[],[],[]];
    const dx=xmax-xmin,dy=ymax-ymin;
    if(!(dx>0&&dy>0))return null;
    // Sample the middle half of each cube side, not one exact midpoint.
    // A perimeter start/stop seam can leave the midpoint itself uncovered.
    // The real 0.6 mm witness contains a 20 mm bottom stroke with 0.003 mm
    // normal drift (127.199 -> 127.196). Treat only <=0.01 mm absolute drift
    // as near-axis; the gap displacement tolerance and coverage gate stay fixed.
    const add=(i,margin,a,b,lo,hi)=>{
      const start=Math.max(Math.min(a,b),lo),end=Math.min(Math.max(a,b),hi);
      if(margin>0&&end>start)sides[i].push({margin,start,end});
    };
    for(const layer of parsed.layers)for(const v of layer.segments){
      if(v.feature!=='brim'||v.extrusion!==true)continue;
      if(Math.abs(v.x2-v.x1)<=0.01){
        const x=(v.x1+v.x2)/2,lo=ymin+dy/4,hi=ymax-dy/4;
        if(x<xmin)add(0,xmin-x,v.y1,v.y2,lo,hi);
        if(x>xmax)add(2,x-xmax,v.y1,v.y2,lo,hi);
      }
      if(Math.abs(v.y2-v.y1)<=0.01){
        const y=(v.y1+v.y2)/2,lo=xmin+dx/4,hi=xmax-dx/4;
        if(y<ymin)add(1,ymin-y,v.x1,v.x2,lo,hi);
        if(y>ymax)add(3,y-ymax,v.x1,v.x2,lo,hi);
      }
    }
    const inner=sides.map(rows=>rows.reduce((m,r)=>Math.min(m,r.margin),Infinity));
    // Require actual continuous/fragmented straight-line evidence near the
    // nearest observed margin; do not silently substitute a farther loop.
    // Union of intervals prevents overlapping segments inflating coverage.
    const coverage=sides.map((rows,i)=>{
      const intervals=rows.filter(r=>r.margin-inner[i]<=0.02)
        .map(r=>[r.start,r.end]).sort((a,b)=>a[0]-b[0]);
      let sum=0,end=-Infinity;
      for(const [a,b] of intervals){
        if(b>end){sum+=b-Math.max(a,end);end=b;}
      }
      return sum/((i%2===0?dy:dx)/2);
    });
    if(!inner.every(Number.isFinite)||inner.some((v,i)=>v<=0||v>base.margins_mm[i])||
       coverage.some(v=>v<0.25))return null;
    return {...base,innerMargins:inner,innerCoverage:coverage};
  }

  function compareBrimGap(zero,small,large,disabled){
    if([zero,small,large,disabled].some(v=>!v))return {matches:false};
    const sameGeometry=[small,large,disabled].every(v=>v.first_z_mm===zero.first_z_mm&&
      JSON.stringify(v.wall_bounds)===JSON.stringify(zero.wall_bounds)&&
      JSON.stringify(v.upperGeometry)===JSON.stringify(zero.upperGeometry));
    const empty=disabled.brim_strokes===0&&disabled.brim_length_mm===0&&disabled.innerMargins===null;
    const bounded=[zero,small,large].every(v=>v.brim_strokes>=4&&v.innerMargins?.length===4&&v.margins_mm?.length===4);
    // Compare centreline displacement, not physical gap/adhesion; width remains fixed.
    const shifts=bounded&&[[small,0.2],[large,0.6]].every(([v,d])=>
      v.innerMargins.every((m,i)=>Math.abs(m-zero.innerMargins[i]-d)<=0.08&&
        Math.abs(v.margins_mm[i]-zero.margins_mm[i]-d)<=0.08));
    const summary=v=>({first_z_mm:v.first_z_mm,brim_strokes:v.brim_strokes,brim_length_mm:v.brim_length_mm,
      inner_centerline_margins_mm:v.innerMargins,inner_central_band_coverage:v.innerCoverage,outer_centerline_margins_mm:v.margins_mm});
    return {matches:!!(sameGeometry&&empty&&shifts),sameGeometry,empty,shifts:!!shifts,
      zero:summary(zero),small:summary(small),large:summary(large),disabled:summary(disabled)};
  }

  function brimGapControls(){
    const ring=(r,z,feature)=>[[-r,-r],[r,-r],[r,r],[-r,r]].map(([x,y],i,a)=>{
      const [x2,y2]=a[(i+1)%4];return {feature,extrusion:true,sourceMotion:'G1',x1:x,y1:y,z1:z,x2,y2,z2:z,commandedPositiveEMm:1};
    });
    const make=(gap,disabled=false)=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:[
      ...ring(10,.2,'outer wall'),...ring(10,.4,'outer wall'),...ring(8,.4,'sparse infill'),
      ...(disabled?[]:[...ring(10.4+gap,.2,'brim'),...ring(15+gap,.2,'brim')])]}]});
    const z=measureBrimGap(make(0)),a=measureBrimGap(make(.2)),b=measureBrimGap(make(.6)),off=measureBrimGap(make(.6,true));
    const moved=make(.6);moved.layers[0].segments[4].x2+=.1;
    const missing=make(.6);missing.layers[0].segments=missing.layers[0].segments.filter(v=>v.feature!=='brim'||v.y1!==v.y2);
    const outerOnlyShift=make(.6);outerOnlyShift.layers[0].segments.splice(12,4,...ring(10.4,.2,'brim'));
    // Split the innermost bottom stroke around the exact centreline.
    const split=make(.6),stroke=split.layers[0].segments[12];
    split.layers[0].segments.splice(12,1,{...stroke,x2:-.3},{...stroke,x1:.3});
    // Replay the observed 3 um normal drift on the innermost bottom stroke.
    const nearAxis=make(.6);
    nearAxis.layers[0].segments[12].y1+=.003;
    // An oblique near-wall crossing must not count as a parallel brim stroke.
    const oblique=make(.6);
    oblique.layers[0].segments.push({...stroke,x1:-5,x2:5,y1:-10.1,y2:-10.13});
    // A tiny near-wall spur must not count as sufficient nearest-loop evidence.
    const spur=make(.6);
    spur.layers[0].segments.push({...stroke,x1:-.1,x2:.1,y1:-10.1,y2:-10.1});
    return [compareBrimGap(z,a,b,off).matches,
      compareBrimGap(z,a,measureBrimGap(split),off).matches,
      compareBrimGap(z,a,measureBrimGap(nearAxis),off).matches,
      compareBrimGap(z,a,measureBrimGap(oblique),off).matches,measureBrimGap(spur)===null,!compareBrimGap(z,z,b,off).matches,
      !compareBrimGap(z,a,a,off).matches,!compareBrimGap(z,a,b,b).matches,
      !compareBrimGap(z,a,measureBrimGap(moved),off).matches,measureBrimGap(missing)===null,
      !compareBrimGap(z,a,measureBrimGap(outerOnlyShift),off).matches,
      measureBrimGap({...make(.6),skippedArcs:1})===null];
  }
  for(const ok of brimGapControls())assert.equal(ok,true,'Outer brim gap auditor control');
  const gapSlice=async(gap,type)=>{
    const gcode=await sliceSolidOverlap('30%',{
      brim_type:type,brim_width:'5',brim_object_gap:String(gap),skirt_loops:'0',infill_direction:'45',
      enable_support:'0',ironing_type:'no ironing',align_infill_direction_to_model:'0'
    });
    // Keep raw fixture G-code in CI diagnostics even if the assertion fails.
    await writeFile(parityDir+'/outer-brim-gap-'+type+'-'+gap+'.gcode',gcode);
    return measureBrimGap(parseGcodeToolpaths(gcode));
  };
  const rawGapCases=[];
  for(const [gap,type] of [[0,'outer_only'],[.2,'outer_only'],[.6,'outer_only'],[.6,'no_brim']])
    rawGapCases.push(await gapSlice(gap,type));
  const gapReport={...compareBrimGap(...rawGapCases),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_OUTER_BRIM_GAP '+JSON.stringify(gapReport));
  await writeFile(parityDir+'/outer-brim-gap.json',JSON.stringify(gapReport,null,2)+'\n');
  assert.equal(gapReport.matches,true,'Explicit brim gap must displace inner and outer centreline margins without changing upper geometry');

  // The gap and width now pass through the adapter; type stays CI-only.
  const restrictedGapCases=[];
  for(const [i,[gap,type]] of [[0,'outer_only'],[.2,'outer_only'],[.6,'outer_only'],[.6,'no_brim']].entries()){
    const raw=rawGapCases[i];
    const actual=measureBrimGap(parseGcodeToolpaths(await sliceRestrictedSolidOverlap('30%',{
      brim_width:'5',brim_object_gap:String(gap),skirt_loops:'0',enable_support:'0'
    },null,type)));
    const matches=!!(raw&&actual&&raw.first_z_mm===actual.first_z_mm&&
      JSON.stringify(raw.wall_bounds)===JSON.stringify(actual.wall_bounds)&&
      JSON.stringify(raw.upperGeometry)===JSON.stringify(actual.upperGeometry)&&
      JSON.stringify(raw.brimGeometry)===JSON.stringify(actual.brimGeometry)&&
      Math.abs(raw.brim_length_mm-actual.brim_length_mm)<=0.001);
    restrictedGapCases.push({gap,type,brim_strokes:actual?.brim_strokes??null,matches});
  }
  console.log('WASM_RESTRICTED_BRIM_GAP '+JSON.stringify(restrictedGapCases));
  await writeFile(parityDir+'/restricted-brim-gap.json',JSON.stringify({cases:restrictedGapCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedGapCases.length===4&&restrictedGapCases.every(v=>v.matches),'Restricted brim gap must match raw brim and upper geometry');

  // CI-only auto brim: upstream derives width from footprint/height, not manual width.
  // Keep the pinned parity cube untouched; scale a copy for a small-adhesion-area column.
  const autoBrimColumn=Buffer.from(cube);
  for(let i=0;i<autoBrimColumn.readUInt32LE(80);i++)for(let v=0;v<3;v++)for(let axis=0;axis<2;axis++){
    const offset=84+i*50+12+v*12+axis*4;
    autoBrimColumn.writeFloatLE(autoBrimColumn.readFloatLE(offset)*0.2,offset);
  }
  function compareAutoBrim(zero,wide,disabled,requirePositive){
    if([zero,wide,disabled].some(v=>!v))return {matches:false};
    const sameModel=[wide,disabled].every(v=>v.first_z_mm===zero.first_z_mm&&
      JSON.stringify(v.wall_bounds)===JSON.stringify(zero.wall_bounds)&&
      JSON.stringify(v.upperGeometry)===JSON.stringify(zero.upperGeometry));
    const widthIndependent=zero.brim_strokes===wide.brim_strokes&&
      JSON.stringify(zero.brimGeometry)===JSON.stringify(wide.brimGeometry)&&
      Math.abs(zero.brim_length_mm-wide.brim_length_mm)<=0.001;
    const disabledEmpty=disabled.brim_strokes===0&&disabled.brim_length_mm===0&&disabled.brimGeometry.length===0;
    const positiveOuter=zero.brim_strokes>=4&&zero.brim_length_mm>0&&zero.margins_mm?.length===4&&
      zero.margins_mm.every(v=>Number.isFinite(v)&&v>0);
    const validAuto=positiveOuter||(!requirePositive&&zero.brim_strokes===0&&zero.brim_length_mm===0&&zero.brimGeometry.length===0);
    const summary=v=>({first_z_mm:v.first_z_mm,wall_bounds:v.wall_bounds,brim_strokes:v.brim_strokes,
      brim_length_mm:v.brim_length_mm,margins_mm:v.margins_mm});
    return {matches:!!(sameModel&&widthIndependent&&disabledEmpty&&validAuto),sameModel,widthIndependent,disabledEmpty,
      positiveOuter:!!positiveOuter,manual_zero:summary(zero),manual_five:summary(wide),disabled:summary(disabled)};
  }
  function autoBrimControls(){
    const empty={first_z_mm:.2,wall_bounds:[-2,-2,2,2],upperGeometry:['wall'],brim_strokes:0,brim_length_mm:0,brimGeometry:[],margins_mm:null};
    const positive={...empty,brim_strokes:4,brim_length_mm:24,brimGeometry:['a','b','c','d'],margins_mm:[1,1,1,1]};
    return [compareAutoBrim(positive,positive,empty,true).matches,compareAutoBrim(empty,empty,empty,false).matches,
      !compareAutoBrim(empty,empty,empty,true).matches,!compareAutoBrim(empty,positive,empty,false).matches,
      !compareAutoBrim(positive,positive,positive,true).matches,
      !compareAutoBrim(positive,{...positive,upperGeometry:['changed']},empty,true).matches,
      !compareAutoBrim(positive,{...positive,brimGeometry:['a','b','c','changed']},empty,true).matches,
      !compareAutoBrim({...positive,margins_mm:[-1,1,1,1]},positive,empty,true).matches,
      !compareAutoBrim(null,positive,empty,true).matches];
  }
  for(const ok of autoBrimControls())assert.equal(ok,true,'Auto brim auditor control');
  const autoBrimSlice=async(fixture,label,width,type)=>{
    const gcode=await sliceSolidOverlap('30%',{brim_type:type,brim_width:String(width),brim_object_gap:'0.2',
      skirt_loops:'0',enable_support:'0',infill_direction:'45',ironing_type:'no ironing',align_infill_direction_to_model:'0'},fixture);
    await writeFile(parityDir+'/auto-brim-'+label+'-'+type+'-'+width+'.gcode',gcode);
    return measureOuterBrim(parseGcodeToolpaths(gcode),{requireSparse:false});
  };
  const autoBrimReports=[],restrictedBrimTypeCases=[];
  for(const [fixture,label,requirePositive] of [[cube,'cube-20mm',false],[autoBrimColumn,'column-4x4x20mm',true]]){
    const zero=await autoBrimSlice(fixture,label,0,'auto_brim');
    const wide=await autoBrimSlice(fixture,label,5,'auto_brim');
    const disabled=await autoBrimSlice(fixture,label,5,'no_brim');
    autoBrimReports.push({fixture:label,requirePositive,...compareAutoBrim(zero,wide,disabled,requirePositive)});
    for(const [width,type,raw] of [[0,"auto_brim",zero],[5,"auto_brim",wide],[5,"no_brim",disabled]]){
      // No private brim-type injection: validate actual adapter forwarding.
      const actual=measureOuterBrim(parseGcodeToolpaths(await sliceRestrictedSolidOverlap("30%",{
        brim_type:type,brim_width:String(width),brim_object_gap:"0.2",skirt_loops:"0",enable_support:"0"
      },null,null,fixture)),{requireSparse:false});
      const matches=!!(raw&&actual&&raw.first_z_mm===actual.first_z_mm&&
        JSON.stringify(raw.wall_bounds)===JSON.stringify(actual.wall_bounds)&&
        JSON.stringify(raw.upperGeometry)===JSON.stringify(actual.upperGeometry)&&
        JSON.stringify(raw.brimGeometry)===JSON.stringify(actual.brimGeometry)&&
        Math.abs(raw.brim_length_mm-actual.brim_length_mm)<=0.001);
      restrictedBrimTypeCases.push({fixture:label,width,type,brim_strokes:actual?.brim_strokes??null,matches});
    }
  }
  console.log('WASM_AUTO_BRIM_WIDTH_INDEPENDENCE '+JSON.stringify(autoBrimReports));
  await writeFile(parityDir+'/auto-brim-width-independence.json',JSON.stringify({cases:autoBrimReports,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(autoBrimReports.every(v=>v.matches),'Auto brim must be independent of manual width, preserve model geometry, and produce a positive outer brim on the narrow column');

  // Explicit outer-only control also uses the real adapter, not private injection.
  const explicitOuter=measureOuterBrim(parseGcodeToolpaths(await sliceRestrictedSolidOverlap("30%",{
    brim_type:"outer_only",brim_width:"5",brim_object_gap:"0.2",skirt_loops:"0",enable_support:"0"
  })));
  const rawOuter=await brimWidthSlice(5,"outer_only");
  restrictedBrimTypeCases.push({fixture:"cube-20mm",width:5,type:"outer_only",brim_strokes:explicitOuter?.brim_strokes??null,
    matches:!!(explicitOuter&&rawOuter&&explicitOuter.first_z_mm===rawOuter.first_z_mm&&
      JSON.stringify(explicitOuter.wall_bounds)===JSON.stringify(rawOuter.wall_bounds)&&
      JSON.stringify(explicitOuter.upperGeometry)===JSON.stringify(rawOuter.upperGeometry)&&
      JSON.stringify(explicitOuter.brimGeometry)===JSON.stringify(rawOuter.brimGeometry)&&
      Math.abs(explicitOuter.brim_length_mm-rawOuter.brim_length_mm)<=0.001)});
  console.log("WASM_RESTRICTED_BRIM_TYPE "+JSON.stringify(restrictedBrimTypeCases));
  await writeFile(parityDir+"/restricted-brim-type.json",JSON.stringify({cases:restrictedBrimTypeCases,native_desktop_parity:false,printer_ready:false},null,2)+"\n");
  assert.ok(restrictedBrimTypeCases.length===7&&restrictedBrimTypeCases.every(v=>v.matches),"Restricted brim modes must match direct API geometry");

  // Through-hole witness: distinguish inner, outer, both and disabled brim.
  // Convert the existing watertight ring OBJ to a binary STL for the same raw API.
  const ringObj=makeGapRingObj({outer:40,wall:1.5,height:8});
  const ringVertices=[],ringFaces=[];
  for(const line of ringObj.split('\n')){
    if(line.startsWith('v '))ringVertices.push(line.slice(2).split(' ').map(Number));
    if(line.startsWith('f '))ringFaces.push(line.slice(2).split(' ').map(v=>Number(v)-1));
  }
  assert.equal(ringVertices.length,16);assert.equal(ringFaces.length,32);
  const ringStl=Buffer.alloc(84+50*ringFaces.length);
  ringStl.writeUInt32LE(ringFaces.length,80);
  for(const [i,face] of ringFaces.entries()){
    const [a,b,c]=face.map(v=>ringVertices[v]);
    const u=b.map((v,j)=>v-a[j]),v=c.map((v,j)=>v-a[j]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const norm=Math.hypot(...n);assert.ok(norm>0);
    [...n.map(x=>x/norm),...a,...b,...c].forEach((x,j)=>ringStl.writeFloatLE(x,84+50*i+4*j));
  }
  function classifyRingBrim(parsed){
    const base=measureOuterBrim(parsed,{requireSparse:false});
    if(!base)return null;
    const [xmin,ymin,xmax,ymax]=base.wall_bounds;
    // The fixture is 40 mm across with a 1.5 mm wall. Use conservative
    // regions separated by a dead band rather than guessing mixed strokes.
    if(xmax-xmin<38||xmax-xmin>40||ymax-ymin<38||ymax-ymin>40)return null;
    const point=(x,y)=>x<xmin-.1||x>xmax+.1||y<ymin-.1||y>ymax+.1?'outer':
      x>xmin+1&&x<xmax-1&&y>ymin+1&&y<ymax-1?'inner':'ambiguous';
    const counts={inner:0,outer:0,ambiguous:0},lengths={inner:0,outer:0,ambiguous:0};
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.extrusion!==true||s.feature!=='brim')continue;
      const a=point(s.x1,s.y1),b=point(s.x2,s.y2),m=point((s.x1+s.x2)/2,(s.y1+s.y2)/2);
      const role=a===b&&b===m?a:'ambiguous';
      counts[role]++;lengths[role]+=Math.hypot(s.x2-s.x1,s.y2-s.y1);
    }
    return {...base,counts,lengths};
  }
  function ringModeMatches(modes){
    if(modes.length!==4||modes.some(v=>!v))return false;
    const [off,outer,inner,both]=modes;
    const same=modes.every(v=>v.first_z_mm===off.first_z_mm&&
      JSON.stringify(v.wall_bounds)===JSON.stringify(off.wall_bounds)&&
      JSON.stringify(v.upperGeometry)===JSON.stringify(off.upperGeometry)&&
      v.counts.ambiguous===0&&v.counts.inner+v.counts.outer===v.brim_strokes);
    const positive=(v,k)=>v.counts[k]>=4&&v.lengths[k]>0;
    return same&&off.brim_strokes===0&&outer.counts.inner===0&&positive(outer,'outer')&&
      inner.counts.outer===0&&positive(inner,'inner')&&positive(both,'inner')&&positive(both,'outer');
  }
  {
    const base={first_z_mm:.2,wall_bounds:[0,0,40,40],upperGeometry:['wall'],brim_strokes:0,
      counts:{inner:0,outer:0,ambiguous:0},lengths:{inner:0,outer:0,ambiguous:0}};
    const make=(inner,outer,ambiguous=0)=>({...base,brim_strokes:inner+outer+ambiguous,
      counts:{inner,outer,ambiguous},lengths:{inner:inner*10,outer:outer*10,ambiguous:ambiguous*10}});
    const o=make(0,4),i=make(4,0),b=make(4,4);
    assert.ok(ringModeMatches([base,o,i,b]));
    assert.ok(!ringModeMatches([base,o,o,b]));
    assert.ok(!ringModeMatches([base,o,i,o]));
    assert.ok(!ringModeMatches([base,o,i,make(4,4,1)]));
    assert.ok(!ringModeMatches([base,o,{...i,upperGeometry:['changed']},b]));
    assert.ok(!ringModeMatches([null,o,i,b]));
  }
  const ringModes=['no_brim','outer_only','inner_only','outer_and_inner'];
  const ringResults=[];
  for(const type of ringModes){
    const gcode=await sliceSolidOverlap('30%',{brim_type:type,brim_width:'5',brim_object_gap:'0.2',
      skirt_loops:'0',enable_support:'0',infill_direction:'45',ironing_type:'no ironing',
      align_infill_direction_to_model:'0'},ringStl);
    await writeFile(parityDir+'/ring-brim-'+type+'.gcode',gcode);
    ringResults.push(classifyRingBrim(parseGcodeToolpaths(gcode)));
  }
  const ringReport={matches:ringModeMatches(ringResults),cases:ringModes.map((type,i)=>{
    const v=ringResults[i];return {type,counts:v?.counts??null,lengths_mm:v?.lengths??null,
      first_z_mm:v?.first_z_mm??null,wall_bounds:v?.wall_bounds??null};
  }),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RING_BRIM_MODES '+JSON.stringify(ringReport));
  await writeFile(parityDir+'/ring-brim-modes.json',JSON.stringify(ringReport,null,2)+'\n');
  assert.equal(ringReport.matches,true,'Ring brim modes must select the correct inside/outside regions and preserve upper geometry');
  // Exercise all four modes through the real restricted adapter without
  // injecting brim_type privately. The helper also asserts the exact wire values.
  function sameRingBrim(raw,actual){
    if(!raw||!actual||raw.first_z_mm!==actual.first_z_mm||
       actual.counts.ambiguous!==0||raw.brim_strokes!==actual.brim_strokes||
       !Number.isFinite(raw.brim_length_mm)||!Number.isFinite(actual.brim_length_mm))return false;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    return same(raw.wall_bounds,actual.wall_bounds)&&same(raw.upperGeometry,actual.upperGeometry)&&
      same(raw.brimGeometry,actual.brimGeometry)&&same(raw.counts,actual.counts)&&
      ['inner','outer','ambiguous'].every(k=>Number.isFinite(raw.lengths[k])&&
        Number.isFinite(actual.lengths[k])&&Math.abs(raw.lengths[k]-actual.lengths[k])<=0.001)&&
      Math.abs(raw.brim_length_mm-actual.brim_length_mm)<=0.001;
  }
  // Negative controls ensure the comparison cannot pass on a wrong mode or geometry.
  assert.ok(sameRingBrim(ringResults[2],ringResults[2]));
  assert.ok(!sameRingBrim(ringResults[2],ringResults[1]));
  assert.ok(!sameRingBrim(ringResults[2],{...ringResults[2],brimGeometry:['changed']}));
  assert.ok(!sameRingBrim(ringResults[2],{...ringResults[2],upperGeometry:['changed']}));
  assert.ok(!sameRingBrim(ringResults[2],null));
  const restrictedRingResults=[];
  for(const type of ringModes){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:type,brim_width:'5',
      brim_object_gap:'0.2',skirt_loops:'0',enable_support:'0'},null,null,ringStl);
    await writeFile(parityDir+'/restricted-ring-brim-'+type+'.gcode',gcode);
    restrictedRingResults.push(classifyRingBrim(parseGcodeToolpaths(gcode)));
  }
  const restrictedRingReport={matches:ringModeMatches(restrictedRingResults),cases:ringModes.map((type,i)=>{
    const actual=restrictedRingResults[i];
    return {type,counts:actual?.counts??null,lengths_mm:actual?.lengths??null,
      matches:sameRingBrim(ringResults[i],actual)};
  }),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_RING_BRIM '+JSON.stringify(restrictedRingReport));
  await writeFile(parityDir+'/restricted-ring-brim.json',JSON.stringify(restrictedRingReport,null,2)+'\n');
  assert.ok(restrictedRingReport.matches&&restrictedRingReport.cases.every(v=>v.matches),
    'Restricted ring brim modes must match direct API geometry and regions');

  // CI-only mouse-ear witness: distinguish localized sharp-corner pads from
  // a full outer brim. The 20 mm cube separates the 6 mm corner neighborhoods.
  function measureMouseEarBrim(parsed){
    const base=measureOuterBrim(parsed);
    if(!base)return null;
    const [xmin,ymin,xmax,ymax]=base.wall_bounds;
    if(xmax-xmin<19||xmax-xmin>21||ymax-ymin<19||ymax-ymin>21)return null;
    const corners=[[xmin,ymin],[xmax,ymin],[xmax,ymax],[xmin,ymax]];
    const counts=[0,0,0,0];let away=0;
    for(const layer of parsed.layers)for(const v of layer.segments){
      if(v.extrusion!==true||v.feature!=='brim')continue;
      const i=corners.findIndex(([x,y])=>
        Math.hypot(v.x1-x,v.y1-y)<=6&&Math.hypot(v.x2-x,v.y2-y)<=6);
      if(i<0)away++;else counts[i]++;
    }
    return {...base,counts,away};
  }
  function mouseEarMatches(cases){
    if(cases.length!==4||cases.some(v=>!v))return false;
    const [off,outer,zero,ears]=cases;
    const same=cases.every(v=>v.first_z_mm===off.first_z_mm&&
      JSON.stringify(v.wall_bounds)===JSON.stringify(off.wall_bounds)&&
      JSON.stringify(v.upperGeometry)===JSON.stringify(off.upperGeometry)&&
      v.counts.reduce((a,b)=>a+b,0)+v.away===v.brim_strokes);
    return same&&off.brim_strokes===0&&zero.brim_strokes===0&&
      outer.away>0&&outer.brim_length_mm>ears.brim_length_mm&&
      ears.brim_length_mm>0&&ears.away===0&&ears.counts.every(n=>n>0);
  }
  {
    const base={first_z_mm:.2,wall_bounds:[0,0,20,20],upperGeometry:['wall'],
      brim_strokes:0,brim_length_mm:0,counts:[0,0,0,0],away:0};
    const ears={...base,brim_strokes:8,brim_length_mm:24,counts:[2,2,2,2]};
    const outer={...ears,brim_strokes:12,brim_length_mm:80,away:4};
    assert.ok(mouseEarMatches([base,outer,base,ears]));
    assert.ok(!mouseEarMatches([base,outer,base,base]));
    assert.ok(!mouseEarMatches([base,outer,ears,ears]));
    assert.ok(!mouseEarMatches([base,outer,base,outer]));
    assert.ok(!mouseEarMatches([base,outer,base,{...ears,counts:[2,2,4,0]}]));
    assert.ok(!mouseEarMatches([base,outer,base,{...ears,upperGeometry:['changed']}]));
    assert.ok(!mouseEarMatches([base,outer,base,{...ears,counts:[2,2,2,3]}]));
    assert.ok(!mouseEarMatches([base,outer,null,ears]));
  }
  const mouseEarCases=[['no_brim',125],['outer_only',125],['brim_ears',0],['brim_ears',125]];
  const mouseEarResults=[];
  for(const [type,angle] of mouseEarCases){
    const gcode=await sliceSolidOverlap('30%',{brim_type:type,brim_width:'5',
      brim_object_gap:'0.2',brim_ears_max_angle:String(angle),brim_ears_detection_length:'1',
      brim_ears_outer_only:'1',skirt_loops:'0',enable_support:'0',infill_direction:'45',
      ironing_type:'no ironing',align_infill_direction_to_model:'0'});
    await writeFile(parityDir+'/mouse-ear-'+type+'-'+angle+'.gcode',gcode);
    mouseEarResults.push(measureMouseEarBrim(parseGcodeToolpaths(gcode)));
  }
  const mouseEarReport={matches:mouseEarMatches(mouseEarResults),cases:mouseEarCases.map(([type,angle],i)=>{
    const v=mouseEarResults[i];return {type,angle,counts:v?.counts??null,away:v?.away??null,
      brim_strokes:v?.brim_strokes??null,brim_length_mm:v?.brim_length_mm??null,
      first_z_mm:v?.first_z_mm??null,wall_bounds:v?.wall_bounds??null};
  }),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_MOUSE_EAR_BRIM '+JSON.stringify(mouseEarReport));
  await writeFile(parityDir+'/mouse-ear-brim.json',JSON.stringify(mouseEarReport,null,2)+'\n');
  assert.equal(mouseEarReport.matches,true,'Mouse ears must be localized to all four cube corners, vanish at zero angle, and preserve selected upper geometry');
  // Actual restricted native-json comparison: type and angle must be forwarded, not injected.
  function sameMouseEar(raw,actual){
    if(!raw||!actual||raw.first_z_mm!==actual.first_z_mm||raw.brim_strokes!==actual.brim_strokes||
       raw.away!==actual.away||!Number.isFinite(raw.brim_length_mm)||!Number.isFinite(actual.brim_length_mm))return false;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    return same(raw.wall_bounds,actual.wall_bounds)&&same(raw.upperGeometry,actual.upperGeometry)&&
      same(raw.brimGeometry,actual.brimGeometry)&&same(raw.counts,actual.counts)&&
      Math.abs(raw.brim_length_mm-actual.brim_length_mm)<=0.001;
  }
  assert.ok(sameMouseEar(mouseEarResults[3],mouseEarResults[3]));
  assert.ok(!sameMouseEar(mouseEarResults[3],mouseEarResults[2]));
  assert.ok(!sameMouseEar(mouseEarResults[3],{...mouseEarResults[3],brimGeometry:['changed']}));
  assert.ok(!sameMouseEar(mouseEarResults[3],{...mouseEarResults[3],upperGeometry:['changed']}));
  assert.ok(!sameMouseEar(mouseEarResults[3],null));
  const restrictedMouseEarResults=[];
  for(const [type,angle] of mouseEarCases){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:type,brim_width:'5',
      brim_object_gap:'0.2',brim_ears_max_angle:String(angle),skirt_loops:'0',enable_support:'0'});
    await writeFile(parityDir+'/restricted-mouse-ear-'+type+'-'+angle+'.gcode',gcode);
    restrictedMouseEarResults.push(measureMouseEarBrim(parseGcodeToolpaths(gcode)));
  }
  const restrictedMouseEarReport={matches:mouseEarMatches(restrictedMouseEarResults),cases:mouseEarCases.map(([type,angle],i)=>{
    const v=restrictedMouseEarResults[i];return {type,angle,counts:v?.counts??null,away:v?.away??null,
      brim_length_mm:v?.brim_length_mm??null,matches:sameMouseEar(mouseEarResults[i],v)};
  }),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_MOUSE_EAR_BRIM '+JSON.stringify(restrictedMouseEarReport));
  await writeFile(parityDir+'/restricted-mouse-ear-brim.json',JSON.stringify(restrictedMouseEarReport,null,2)+'\n');
  assert.ok(restrictedMouseEarReport.matches&&restrictedMouseEarReport.cases.every(v=>v.matches),
    'Restricted mouse-ear type and angle must match raw WASM geometry');


  // CI-only brim flow witness: compare commanded positive E per XY mm at
  // fixed geometry and independently gate five non-brim deposition roles.
  function measureBrimFlow(parsed){
    const brim=measureOuterBrim(parsed), controls=measurePrintFlow(parsed);
    if(!brim||!controls||brim.brim_strokes<4||brim.brim_length_mm<=0)return null;
    let e=0;
    for(const layer of parsed.layers)for(const s of layer.segments)
      if(s.extrusion===true&&s.feature==='brim')e+=s.commandedPositiveEMm;
    if(!Number.isFinite(e)||e<=0)return null;
    return {brim,controls,e};
  }
  function compareBrimFlow(base,actual,expected){
    if(!base||!actual||!Number.isFinite(expected)||expected<=0)return {matches:false};
    const a=base.brim,b=actual.brim;
    const geometry_equal=JSON.stringify(a.brimGeometry)===JSON.stringify(b.brimGeometry)&&
      a.first_z_mm===b.first_z_mm&&a.brim_strokes===b.brim_strokes&&
      Math.abs(a.brim_length_mm-b.brim_length_mm)<=0.001;
    const ratio=(actual.e/b.brim_length_mm)/(base.e/a.brim_length_mm);
    const controls=comparePrintFlow(base.controls,actual.controls,1);
    return {matches:geometry_equal&&controls.matches&&Number.isFinite(ratio)&&Math.abs(ratio-expected)<=0.015,
      geometry_equal,expected,ratio,brim_strokes:b.brim_strokes,xy_mm:b.brim_length_mm,e_mm:actual.e,controls};
  }
  {
    const roles=Object.fromEntries(['outer wall','inner wall','sparse infill','top surface','bottom surface']
      .map(k=>[k,{geometry:['a','b','c','d'],xy_mm:40,e_mm:4}]));
    const base={brim:{first_z_mm:.2,brim_strokes:4,brim_length_mm:40,brimGeometry:['a','b','c','d']},controls:roles,e:4};
    const low={...base,e:3.2};
    assert.ok(compareBrimFlow(base,low,.8).matches);
    assert.ok(!compareBrimFlow(base,base,.8).matches);
    assert.ok(!compareBrimFlow(base,{...low,brim:{...low.brim,brimGeometry:['changed']}},.8).matches);
    assert.ok(!compareBrimFlow(base,{...low,controls:{...roles,'outer wall':{...roles['outer wall'],e_mm:3.2}}},.8).matches);
    assert.ok(!compareBrimFlow(base,{...low,e:NaN},.8).matches);
    assert.ok(!compareBrimFlow(base,null,.8).matches);
  }
  const brimFlowCases=[];
  for(const factor of [1,.8,1.2]){
    const gcode=await sliceSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:String(factor),print_flow_ratio:'1',filament_flow_ratio:['1'],
      top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      skirt_loops:'0',enable_support:'0',ironing_type:'no ironing',
      align_infill_direction_to_model:'0',sparse_infill_rotate_template:'',solid_infill_rotate_template:''});
    await writeFile(parityDir+'/brim-flow-'+factor+'.gcode',gcode);
    brimFlowCases.push(measureBrimFlow(parseGcodeToolpaths(gcode)));
  }
  const brimFlowReport={cases:[1,.8,1.2].map((factor,i)=>({factor,
    ...compareBrimFlow(brimFlowCases[0],brimFlowCases[i],factor)})),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_BRIM_FLOW_RATIO '+JSON.stringify(brimFlowReport));
  await writeFile(parityDir+'/brim-flow-ratio.json',JSON.stringify(brimFlowReport,null,2)+'\n');
  assert.ok(brimFlowReport.cases.every(v=>v.matches),
    'Brim flow must scale tagged positive E/XY without changing brim geometry or non-brim control deposition');

  // Compare raw and actual adapter slices at the same factor, with a tighter E/XY gate.
  function exactBrimFlowComparison(raw,forwarded){
    const report=compareBrimFlow(raw,forwarded,1);
    return {...report,matches:report.matches&&Math.abs(report.ratio-1)<=1e-5&&
      Object.values(report.controls.reports).every(v=>Math.abs(v.ratio-1)<=1e-5)};
  }
  {
    const roles=Object.fromEntries(['outer wall','inner wall','sparse infill','top surface','bottom surface']
      .map(k=>[k,{geometry:['a','b','c','d'],xy_mm:40,e_mm:4}]));
    const base={brim:{first_z_mm:.2,brim_strokes:4,brim_length_mm:40,brimGeometry:['a','b','c','d']},controls:roles,e:4};
    assert.ok(exactBrimFlowComparison(base,base).matches);
    assert.ok(!exactBrimFlowComparison(base,{...base,e:4.001}).matches);
    assert.ok(!exactBrimFlowComparison(base,{...base,controls:{...roles,'outer wall':{...roles['outer wall'],e_mm:4.001}}}).matches);
    assert.ok(!exactBrimFlowComparison(base,null).matches);
  }
  const restrictedBrimFlowCases=[];
  for(const [i,factor] of [1,.8,1.2].entries()){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',
      brim_object_gap:'0.2',brim_flow_ratio:String(factor),print_flow_ratio:'1',skirt_loops:'0',enable_support:'0'},1);
    await writeFile(parityDir+'/restricted-brim-flow-'+factor+'.gcode',gcode);
    const actual=measureBrimFlow(parseGcodeToolpaths(gcode));
    restrictedBrimFlowCases.push({factor,...exactBrimFlowComparison(brimFlowCases[i],actual)});
  }
  console.log('WASM_RESTRICTED_BRIM_FLOW_RATIO '+JSON.stringify(restrictedBrimFlowCases));
  await writeFile(parityDir+'/restricted-brim-flow-ratio.json',JSON.stringify({cases:restrictedBrimFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBrimFlowCases.length===3&&restrictedBrimFlowCases.every(v=>v.matches),
    'Restricted brim flow must match direct API geometry and E/XY for all six selected roles');



  // Raw CI-only first-layer flow witness. Split tagged deposition by actual Z,
  // not layer array index; the native master switch must gate the multiplier
  // and brim must remain exempt even when first-layer model flow changes.
  function measureLayerFlow(parsed,{extraRoles=[],replaceSparse=false}={}){
    // A solid-only fixture still needs first/upper walls and brim, but
    // cannot satisfy the sparse-infill prerequisite of the brim helper.
    const brim=measureOuterBrim(parsed,{requireSparse:!replaceSparse});
    if(!brim||brim.brim_strokes<4)return null;
    const first=Math.round(brim.first_z_mm*1000), roles={};
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.extrusion!==true||!['brim','outer wall','inner wall','sparse infill','top surface','bottom surface',...extraRoles].includes(s.feature))continue;
      const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2], e=s.commandedPositiveEMm;
      if(s.sourceMotion!=='G1'||![...xyz,e].every(Number.isFinite)||e<=0||Math.abs(s.z2-s.z1)>0.0005)return null;
      const z=Math.round(s.z2*1000),len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(z<first||len<=0||(s.feature==='brim'&&z!==first))return null;
      const key=(z===first?'first:':'upper:')+s.feature;
      const v=roles[key]??={xy_mm:0,e_mm:0,geometry:[]};
      v.xy_mm+=len;v.e_mm+=e;
      v.geometry.push([xyz.slice(0,3),xyz.slice(3)].map(p=>p.map(n=>Math.round(n*1000)).join(',')).sort().join('/'));
    }
    const required=['first:brim','first:outer wall','first:inner wall','upper:outer wall','upper:inner wall',
      replaceSparse?'upper:internal solid infill':'upper:sparse infill','upper:top surface'];
    if(required.some(k=>!roles[k]||roles[k].geometry.length<4))return null;
    for(const v of Object.values(roles)){
      if(!Number.isFinite(v.xy_mm)||!Number.isFinite(v.e_mm)||v.xy_mm<=0||v.e_mm<=0)return null;
      v.geometry.sort();
    }
    return {first,roles};
  }
  function compareLayerFlow(base,actual,firstMultiplier,tolerance=0.015,roleMultipliers={}){
    if(!base||!actual||base.first!==actual.first||!Number.isFinite(firstMultiplier)||firstMultiplier<=0)return {matches:false};
    const keys=Object.keys(base.roles).sort();
    if(!keys.length||JSON.stringify(keys)!==JSON.stringify(Object.keys(actual.roles).sort()))return {matches:false};
    const reports={};
    for(const k of keys){
      const a=base.roles[k],b=actual.roles[k];
      const expected=(k.startsWith('first:')&&k!=='first:brim'?firstMultiplier:1)*(roleMultipliers[k.split(':')[1]]??1);
      const ratio=(b.e_mm/b.xy_mm)/(a.e_mm/a.xy_mm);
      const geometry_equal=JSON.stringify(a.geometry)===JSON.stringify(b.geometry);
      reports[k]={expected,ratio,geometry_equal,strokes:b.geometry.length,xy_mm:b.xy_mm,e_mm:b.e_mm,
        matches:geometry_equal&&Number.isFinite(ratio)&&Math.abs(ratio-expected)<=tolerance};
    }
    return {matches:Object.values(reports).every(v=>v.matches),reports};
  }
  {
    const ring=(feature,z,scale=1)=>Array.from({length:4},(_,i)=>({
      extrusion:true,feature,sourceMotion:'G1',x1:0,y1:i,z1:z,x2:10,y2:i,z2:z,commandedPositiveEMm:scale}));
    const make=(first=1,brim=1)=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:[
      ...ring('brim',.2,brim),...ring('outer wall',.2,first),...ring('inner wall',.2,first),...ring('bottom surface',.2,first),
      ...ring('outer wall',.4),...ring('inner wall',.4),...ring('sparse infill',.4),...ring('top surface',.4)]}]});
    const base=measureLayerFlow(make()),low=measureLayerFlow(make(.8));
    assert.ok(compareLayerFlow(base,low,.8).matches);
    assert.ok(!compareLayerFlow(base,base,.8).matches);
    assert.ok(compareLayerFlow(low,low,1,1e-5).matches);
    assert.ok(!compareLayerFlow(low,base,1,1e-5).matches);
    assert.ok(!compareLayerFlow(base,measureLayerFlow(make(.8,.8)),.8).matches);
    const upper=make(.8);upper.layers[0].segments.at(-1).commandedPositiveEMm*=2;
    assert.ok(!compareLayerFlow(base,measureLayerFlow(upper),.8).matches);
    const moved=make(.8);moved.layers[0].segments[4].x2+=.1;
    assert.ok(!compareLayerFlow(base,measureLayerFlow(moved),.8).matches);
    const missing=make(.8);missing.layers[0].segments=missing.layers[0].segments.filter(s=>s.feature!=='inner wall');
    assert.equal(measureLayerFlow(missing),null);
    assert.ok(!compareLayerFlow(base,null,.8).matches);
    assert.equal(measureLayerFlow({...make(),skippedArcs:1}),null);
  }
  const firstLayerCases=[[true,1],[false,1.2],[true,.8],[true,1.2]];
  const firstLayerResults=[];
  for(const [enabled,factor] of firstLayerCases){
    const gcode=await sliceSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',filament_flow_ratio:['1'],
      top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      set_other_flow_ratios:enabled?'1':'0',first_layer_flow_ratio:String(factor),
      outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',overhang_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      skirt_loops:'0',enable_support:'0',ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''});
    await writeFile(parityDir+'/first-layer-flow-'+Number(enabled)+'-'+factor+'.gcode',gcode);
    firstLayerResults.push(measureLayerFlow(parseGcodeToolpaths(gcode)));
  }
  const firstLayerFlowReport={cases:firstLayerCases.map(([enabled,factor],i)=>({enabled,factor,
    ...compareLayerFlow(firstLayerResults[0],firstLayerResults[i],enabled?factor:1)})),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_FIRST_LAYER_FLOW '+JSON.stringify(firstLayerFlowReport));
  await writeFile(parityDir+'/first-layer-flow.json',JSON.stringify(firstLayerFlowReport,null,2)+'\n');
  assert.ok(firstLayerFlowReport.cases.every(v=>v.matches),
    'First-layer flow must respect master switch, preserve geometry, and exempt brim and upper selected deposition');

  const restrictedFirstLayerCases=[];
  for(const [i,[enabled,factor]] of firstLayerCases.entries()){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',set_other_flow_ratios:enabled?'1':'0',first_layer_flow_ratio:String(factor),
      outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',skirt_loops:'0',enable_support:'0'},1);
    await writeFile(parityDir+'/restricted-first-layer-flow-'+Number(enabled)+'-'+factor+'.gcode',gcode);
    restrictedFirstLayerCases.push({enabled,factor,...compareLayerFlow(firstLayerResults[i],measureLayerFlow(parseGcodeToolpaths(gcode)),1,1e-5)});
  }
  console.log('WASM_RESTRICTED_FIRST_LAYER_FLOW '+JSON.stringify(restrictedFirstLayerCases));
  await writeFile(parityDir+'/restricted-first-layer-flow.json',JSON.stringify({cases:restrictedFirstLayerCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedFirstLayerCases.length===4&&restrictedFirstLayerCases.every(v=>v.matches),
    'Restricted first-layer flow must match direct API geometry and E/XY for all selected layer/role groups');

  // CI-only role flow witness: use the same cube and independent layer/role
  // geometry accounting as the first-layer witness. No new adapter admission.
  // Disabled master control must ignore every role factor; enabled controls
  // must isolate the requested roles and multiply first-layer wall factors.
  const roleFlowCases=[
    {enabled:false,first:1,outer:.8,inner:1.2,sparse:.8},
    {enabled:true,first:1,outer:.8,inner:1,sparse:1},
    {enabled:true,first:1,outer:1,inner:1.2,sparse:1},
    {enabled:true,first:1,outer:1,inner:1,sparse:.8},
    {enabled:true,first:1.2,outer:.8,inner:1.2,sparse:1.2},
    {enabled:true,first:.8,outer:1.2,inner:.8,sparse:1.2}
  ];
  function expectedRoleFlow(base,actual,c){
    return compareLayerFlow(base,actual,c.enabled?c.first:1,.015,c.enabled?
      {'outer wall':c.outer,'inner wall':c.inner,'sparse infill':c.sparse}:{});
  }
  {
    const base=firstLayerResults[0];
    const simulated=(c)=>({first:base.first,roles:Object.fromEntries(Object.entries(base.roles).map(([k,v])=>{
      const role=k.split(':')[1];
      const factor=c.enabled?(k.startsWith('first:')&&role!=='brim'?c.first:1)*
        ({'outer wall':c.outer,'inner wall':c.inner,'sparse infill':c.sparse}[role]??1):1;
      return [k,{...v,e_mm:v.e_mm*factor}];
    }))});
    assert.ok(roleFlowCases.every(c=>expectedRoleFlow(base,simulated(c),c).matches));
    assert.ok(!expectedRoleFlow(base,base,roleFlowCases[1]).matches);
    assert.ok(!expectedRoleFlow(base,simulated(roleFlowCases[4]),roleFlowCases[5]).matches);
    assert.ok(!expectedRoleFlow(base,simulated({...roleFlowCases[0],enabled:true}),roleFlowCases[0]).matches);
    const c=roleFlowCases[4],wrong=simulated(c);
    wrong.roles['first:brim'].e_mm*=c.first;
    assert.ok(!expectedRoleFlow(base,wrong,c).matches);
    assert.ok(!expectedRoleFlow(base,null,c).matches);
  }
  const roleFlowReports=[], roleFlowResults=[];
  for(const [i,c] of roleFlowCases.entries()){
    const gcode=await sliceSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',filament_flow_ratio:['1'],
      top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      set_other_flow_ratios:c.enabled?'1':'0',first_layer_flow_ratio:String(c.first),
      outer_wall_flow_ratio:String(c.outer),inner_wall_flow_ratio:String(c.inner),
      sparse_infill_flow_ratio:String(c.sparse),overhang_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      skirt_loops:'0',enable_support:'0',ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''});
    await writeFile(parityDir+'/role-flow-'+i+'.gcode',gcode);
    const measured=measureLayerFlow(parseGcodeToolpaths(gcode));
    roleFlowResults.push(measured);
    roleFlowReports.push({...c,...expectedRoleFlow(firstLayerResults[0],measured,c)});
  }
  const roleFlowReport={cases:roleFlowReports,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_ROLE_FLOW '+JSON.stringify(roleFlowReport));
  await writeFile(parityDir+'/role-flow.json',JSON.stringify(roleFlowReport,null,2)+'\n');
  assert.ok(roleFlowReports.length===6&&roleFlowReports.every(v=>v.matches),
    'Role flow must obey master switch, isolate selected roles, compose with first-layer multiplier, and preserve geometry');

  const restrictedRoleFlowCases=[];
  for(const [i,c] of roleFlowCases.entries()){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',set_other_flow_ratios:c.enabled?'1':'0',first_layer_flow_ratio:String(c.first),
      outer_wall_flow_ratio:String(c.outer),inner_wall_flow_ratio:String(c.inner),sparse_infill_flow_ratio:String(c.sparse),
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',skirt_loops:'0',enable_support:'0'},1);
    await writeFile(parityDir+'/restricted-role-flow-'+i+'.gcode',gcode);
    restrictedRoleFlowCases.push({...c,...compareLayerFlow(roleFlowResults[i],measureLayerFlow(parseGcodeToolpaths(gcode)),1,1e-5)});
  }
  console.log('WASM_RESTRICTED_ROLE_FLOW '+JSON.stringify(restrictedRoleFlowCases));
  await writeFile(parityDir+'/restricted-role-flow.json',JSON.stringify({cases:restrictedRoleFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedRoleFlowCases.length===6&&restrictedRoleFlowCases.every(v=>v.matches),
    'Restricted role flow must match direct API geometry and E/XY for all six cases');

  // A high sparse-region area threshold creates a positive internal-solid
  // witness on the cube; it is a fixture control, not a proposed default.
  // Do not infer this role from the top/bottom surface or bridge tags.
  const internalSolidMeasureOptions={extraRoles:['internal solid infill'],replaceSparse:true};
  const internalSolidCases=[
    {enabled:true,first:1,solid:1},
    {enabled:false,first:1.2,solid:0.8},
    {enabled:true,first:1,solid:0.8},
    {enabled:true,first:1,solid:1.2},
    {enabled:true,first:1.2,solid:0.8}
  ];
  function expectedInternalSolidFlow(base,actual,c){
    return compareLayerFlow(base,actual,c.enabled?c.first:1,.015,
      c.enabled?{'internal solid infill':c.solid}:{});
  }
  {
    const ring=(feature,z)=>Array.from({length:4},(_,i)=>({
      extrusion:true,feature,sourceMotion:'G1',x1:0,y1:i,z1:z,x2:10,y2:i,z2:z,commandedPositiveEMm:1}));
    const make=()=>({skippedMalformedMotion:0,skippedArcs:0,renderedArcs:0,layers:[{segments:[
      ...ring('brim',.2),...ring('outer wall',.2),...ring('inner wall',.2),...ring('bottom surface',.2),
      ...ring('outer wall',.4),...ring('inner wall',.4),...ring('internal solid infill',.4),...ring('top surface',.6)]}]});
    const base=measureLayerFlow(make(),internalSolidMeasureOptions);
    assert.ok(base?.roles['upper:internal solid infill']);
    assert.equal(measureLayerFlow(make()),null,'Default flow witness must still require sparse infill');
    const sparseOnly=make();
    for(const seg of sparseOnly.layers[0].segments)if(seg.feature==='internal solid infill')seg.feature='sparse infill';
    assert.ok(measureLayerFlow(sparseOnly)?.roles['upper:sparse infill']);
    assert.equal(measureLayerFlow(sparseOnly,internalSolidMeasureOptions),null,'Solid witness must not accept sparse infill as a substitute');
    const simulate=c=>{const p=make();for(const seg of p.layers[0].segments){
      if(c.enabled&&seg.z2===.2&&seg.feature!=='brim')seg.commandedPositiveEMm*=c.first;
      if(c.enabled&&seg.feature==='internal solid infill')seg.commandedPositiveEMm*=c.solid;
    }return p;};
    assert.ok(internalSolidCases.every(c=>expectedInternalSolidFlow(base,measureLayerFlow(simulate(c),internalSolidMeasureOptions),c).matches));
    assert.ok(!expectedInternalSolidFlow(base,base,internalSolidCases[2]).matches);
    const wrong=simulate(internalSolidCases[4]);wrong.layers[0].segments.at(-1).commandedPositiveEMm*=.8;
    assert.ok(!expectedInternalSolidFlow(base,measureLayerFlow(wrong,internalSolidMeasureOptions),internalSolidCases[4]).matches);
    const missing=make();missing.layers[0].segments=missing.layers[0].segments.filter(s=>s.feature!=='internal solid infill');
    assert.equal(measureLayerFlow(missing,internalSolidMeasureOptions),null);
    assert.ok(!expectedInternalSolidFlow(base,null,internalSolidCases[0]).matches);
    const moved=simulate(internalSolidCases[2]);moved.layers[0].segments.find(s=>s.feature==='internal solid infill').x2+=.1;
    assert.ok(!expectedInternalSolidFlow(base,measureLayerFlow(moved,internalSolidMeasureOptions),internalSolidCases[2]).matches);
  }
  const internalSolidResults=[];
  for(const [i,c] of internalSolidCases.entries()){
    const gcode=await sliceSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',filament_flow_ratio:['1'],
      top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      minimum_sparse_infill_area:'10000',set_other_flow_ratios:c.enabled?'1':'0',first_layer_flow_ratio:String(c.first),
      outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',overhang_flow_ratio:'1',
      internal_solid_infill_flow_ratio:String(c.solid),gap_fill_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      skirt_loops:'0',enable_support:'0',ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''});
    await writeFile(parityDir+'/internal-solid-flow-'+i+'.gcode',gcode);
    const parsedSolid=parseGcodeToolpaths(gcode);
    const measuredSolid=measureLayerFlow(parsedSolid,internalSolidMeasureOptions);
    if(!measuredSolid)console.log('WASM_INTERNAL_SOLID_MEASURE_REJECTED '+JSON.stringify({case:i,
      features:parsedSolid.extrusionSegmentsByFeature,skippedMalformedMotion:parsedSolid.skippedMalformedMotion,
      skippedArcs:parsedSolid.skippedArcs,renderedArcs:parsedSolid.renderedArcs}));
    internalSolidResults.push(measuredSolid);
  }
  const internalSolidFlowReport={cases:internalSolidCases.map((c,i)=>({...c,
    ...expectedInternalSolidFlow(internalSolidResults[0],internalSolidResults[i],c)})),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_INTERNAL_SOLID_FLOW '+JSON.stringify(internalSolidFlowReport));
  await writeFile(parityDir+'/internal-solid-flow.json',JSON.stringify(internalSolidFlowReport,null,2)+'\n');
  assert.ok(internalSolidFlowReport.cases.every(v=>v.matches),
    'Internal solid flow must have a positive tagged witness, obey the gate, preserve geometry and isolate other roles');

  // The admitted internal-solid factor must now pass the same restricted
  // native-json boundary as the other admitted role multipliers.
  const restrictedInternalSolidFlowCases=[];
  for(const [i,c] of internalSolidCases.entries()){
    const gcode=await sliceRestrictedSolidOverlap('30%',{brim_type:'outer_only',brim_width:'5',brim_object_gap:'0.2',
      brim_flow_ratio:'1',print_flow_ratio:'1',minimum_sparse_infill_area:'10000',
      set_other_flow_ratios:c.enabled?'1':'0',first_layer_flow_ratio:String(c.first),
      outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:String(c.solid),gap_fill_flow_ratio:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',skirt_loops:'0',enable_support:'0'},1);
    await writeFile(parityDir+'/restricted-internal-solid-flow-'+i+'.gcode',gcode);
    restrictedInternalSolidFlowCases.push({...c,...compareLayerFlow(internalSolidResults[i],
      measureLayerFlow(parseGcodeToolpaths(gcode),internalSolidMeasureOptions),1,1e-5)});
  }
  console.log('WASM_RESTRICTED_INTERNAL_SOLID_FLOW '+JSON.stringify(restrictedInternalSolidFlowCases));
  await writeFile(parityDir+'/restricted-internal-solid-flow.json',JSON.stringify({
    cases:restrictedInternalSolidFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedInternalSolidFlowCases.length===5&&restrictedInternalSolidFlowCases.every(v=>v.matches),
    'Restricted internal solid flow must match direct API geometry and E/XY for all five cases');

  // Raw CI-only gap flow witness on the existing watertight narrow ring.
  // Require positive tagged gap deposition and unchanged non-gap controls.
  function measureGapFlow(parsed,requiredRoles=['gap fill','outer wall']){
    if(parsed.skippedMalformedMotion||parsed.skippedArcs||parsed.renderedArcs)return null;
    const roles=Object.create(null);
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.extrusion!==true)continue;
      const role=['gap fill','gap infill'].includes(s.feature)?'gap fill':s.feature;
      const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2],e=s.commandedPositiveEMm;
      const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(typeof role!=='string'||!role||s.sourceMotion!=='G1'||![...xyz,e,len].every(Number.isFinite)||
        e<=0||len<=0||Math.abs(s.z2-s.z1)>0.0005)return null;
      const v=roles[role]??={geometry:[],xy_mm:0,e_mm:0};
      v.geometry.push([xyz.slice(0,3),xyz.slice(3)].map(p=>p.map(n=>Math.round(n*1000)).join(',')).sort().join('/'));
      v.xy_mm+=len;v.e_mm+=e;
    }
    if(requiredRoles.some(k=>!roles[k]||roles[k].geometry.length<4))return null;
    for(const v of Object.values(roles)){
      if(!Number.isFinite(v.xy_mm)||!Number.isFinite(v.e_mm)||v.xy_mm<=0||v.e_mm<=0)return null;
      v.geometry.sort();
    }
    return roles;
  }
  function compareGapFlow(base,actual,enabled,factor,tolerance=.015,roleFactors={'gap fill':factor}){
    if(!base||!actual||!Number.isFinite(factor)||factor<=0||
      Object.entries(roleFactors).some(([k,v])=>!Object.hasOwn(base,k)||!Number.isFinite(v)||v<=0))return {matches:false};
    const keys=Object.keys(base).sort();
    if(!keys.length||JSON.stringify(keys)!==JSON.stringify(Object.keys(actual).sort()))return {matches:false};
    const reports=Object.create(null);
    for(const k of keys){
      const a=base[k],b=actual[k],expected=enabled&&Object.hasOwn(roleFactors,k)?roleFactors[k]:1;
      const ratio=(b.e_mm/b.xy_mm)/(a.e_mm/a.xy_mm);
      const geometry_equal=JSON.stringify(a.geometry)===JSON.stringify(b.geometry);
      reports[k]={expected,ratio,geometry_equal,strokes:b.geometry.length,xy_mm:b.xy_mm,e_mm:b.e_mm,
        matches:geometry_equal&&Number.isFinite(ratio)&&Math.abs(ratio-expected)<=tolerance};
    }
    return {matches:Object.values(reports).every(v=>v.matches),reports};
  }
  {
    const make=(gap=1,wall=1)=>({layers:[{segments:['gap infill','outer wall'].flatMap(feature=>
      Array.from({length:4},(_,i)=>({extrusion:true,feature,sourceMotion:'G1',x1:0,y1:i,z1:.2,
        x2:10,y2:i,z2:.2,commandedPositiveEMm:feature==='gap infill'?gap:wall})))}]});
    const base=measureGapFlow(make());
    assert.ok(compareGapFlow(base,measureGapFlow(make(.8)),true,.8).matches);
    assert.ok(compareGapFlow(base,measureGapFlow(make()),false,.8).matches);
    assert.ok(!compareGapFlow(base,measureGapFlow(make()),true,.8).matches);
    assert.ok(!compareGapFlow(base,measureGapFlow(make(.8)),false,.8).matches);
    assert.ok(!compareGapFlow(base,measureGapFlow(make(.8,.8)),true,.8).matches);
    const absent=make();absent.layers[0].segments=absent.layers[0].segments.filter(s=>s.feature==='outer wall');
    assert.equal(measureGapFlow(absent),null);
    const moved=make(.8);moved.layers[0].segments[0].x2+=.1;
    assert.ok(!compareGapFlow(base,measureGapFlow(moved),true,.8).matches);
    assert.equal(measureGapFlow({...make(),skippedArcs:1}),null);
  }
  const gapFlowCases=[{enabled:true,factor:1},{enabled:false,factor:.8},
    {enabled:true,factor:.8},{enabled:true,factor:1.2}];
  const gapFlowMeasurements=[];
  for(const [i,c] of gapFlowCases.entries()){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.3',wall_generator:'classic',
      gap_fill_target:'everywhere',wall_loops:'2',outer_wall_speed:'5',inner_wall_speed:'8',
      travel_speed:'20',sparse_infill_density:'35%',set_other_flow_ratios:c.enabled?'1':'0',
      gap_fill_flow_ratio:String(c.factor),first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',
      inner_wall_flow_ratio:'1',overhang_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      print_flow_ratio:'1',filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],
      bottom_solid_infill_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0',enable_support:'0',
      ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''},ringStl);
    await writeFile(parityDir+'/gap-flow-'+i+'.gcode',code);
    const parsed=parseGcodeToolpaths(code),measured=measureGapFlow(parsed);
    if(!measured)console.log('WASM_GAP_FLOW_MEASURE_REJECTED '+JSON.stringify({case:i,
      features:parsed.extrusionSegmentsByFeature,skippedMalformedMotion:parsed.skippedMalformedMotion,
      skippedArcs:parsed.skippedArcs,renderedArcs:parsed.renderedArcs}));
    gapFlowMeasurements.push(measured);
  }
  const gapFlowReport={cases:gapFlowCases.map((c,i)=>({...c,
    ...compareGapFlow(gapFlowMeasurements[0],gapFlowMeasurements[i],c.enabled,c.factor)})),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_GAP_FLOW '+JSON.stringify(gapFlowReport));
  await writeFile(parityDir+'/gap-flow.json',JSON.stringify(gapFlowReport,null,2)+'\n');
  assert.ok(gapFlowReport.cases.length===4&&gapFlowReport.cases.every(v=>v.matches),
    'Gap flow must have positive tagged deposition, obey the master switch, preserve geometry and isolate other roles');

  // Compare the same narrow ring through the restricted adapter. Only still
  // unsupported fixture controls may be injected; gap flow must be forwarded.
  const restrictedGapFlowCases=[];
  for(const [i,c] of gapFlowCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{
      layer_height:'0.3',wall_generator:'classic',gap_fill_target:'everywhere',
      wall_loops:'2',outer_wall_speed:'5',inner_wall_speed:'8',travel_speed:'20',
      sparse_infill_density:'35',set_other_flow_ratios:c.enabled?'1':'0',
      gap_fill_flow_ratio:String(c.factor),first_layer_flow_ratio:'1',
      outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',print_flow_ratio:'1',brim_type:'no_brim',
      overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',skirt_loops:'0',enable_support:'0'},1,null,ringStl);
    await writeFile(parityDir+'/restricted-gap-flow-'+i+'.gcode',code);
    restrictedGapFlowCases.push({...c,...compareGapFlow(gapFlowMeasurements[i],
      measureGapFlow(parseGcodeToolpaths(code)),false,1,1e-5)});
  }
  console.log('WASM_RESTRICTED_GAP_FLOW '+JSON.stringify(restrictedGapFlowCases));
  await writeFile(parityDir+'/restricted-gap-flow.json',JSON.stringify({
    cases:restrictedGapFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedGapFlowCases.length===4&&restrictedGapFlowCases.every(v=>v.matches),
    'Restricted gap flow must match direct API geometry and E/XY for all four cases');


  // Raw native-json only: use the previously witnessed sphere geometry,
  // not the adapter, to isolate the remaining three gated flow options.
  const sphereFlowRoles=['overhang wall','support','support interface','outer wall'];
  const measureSphereFlow=parsed=>measureGapFlow(parsed,sphereFlowRoles);
  const compareSphereFlow=(a,b,c)=>compareGapFlow(a,b,c.enabled,1,.015,{
    'overhang wall':c.overhang,'support':c.support,'support interface':c.interface});
  // Raw-vs-adapter equality is independent of the gap-fill fixture's default
  // role map. Sphere geometry need not contain a gap-fill role at all.
  const compareRestrictedSphereFlow=(raw,restricted)=>compareGapFlow(raw,restricted,false,1,1e-5,{});
  {
    const synthetic=(overhang=1,support=1,iface=1,outer=1)=>({layers:[{segments:
      sphereFlowRoles.flatMap((feature,j)=>Array.from({length:4},(_,i)=>({
        extrusion:true,feature,sourceMotion:'G1',x1:0,y1:i+j*4,z1:.2,x2:10,y2:i+j*4,z2:.2,
        commandedPositiveEMm:[overhang,support,iface,outer][j]})))}]});
    const base=measureSphereFlow(synthetic());
    const c={enabled:true,overhang:.8,support:1.2,interface:.8};
    const good=measureSphereFlow(synthetic(.8,1.2,.8));
    assert.ok(compareSphereFlow(base,good,c).matches);
    assert.ok(compareSphereFlow(base,base,{...c,enabled:false}).matches);
    assert.ok(!compareSphereFlow(base,good,{...c,enabled:false}).matches);
    assert.ok(!compareSphereFlow(base,measureSphereFlow(synthetic(.8,.8,1.2)),c).matches);
    assert.ok(!compareSphereFlow(base,measureSphereFlow(synthetic(.8,1.2,.8,.8)),c).matches);
    const absent=synthetic();absent.layers[0].segments=absent.layers[0].segments.filter(s=>s.feature!=='support interface');
    assert.equal(measureSphereFlow(absent),null);
    const moved=synthetic(.8,1.2,.8);moved.layers[0].segments[0].x2+=.01;
    assert.ok(!compareSphereFlow(base,measureSphereFlow(moved),c).matches);
    assert.equal(measureSphereFlow({...synthetic(),skippedArcs:1}),null);
    // Regression for PR #525: the previous call inherited a mandatory gap
    // role even with the flow switch disabled and rejected all sphere cases.
    assert.ok(!Object.hasOwn(base,'gap fill'));
    assert.ok(!compareGapFlow(base,base,false,1,1e-5).matches);
    assert.ok(compareRestrictedSphereFlow(base,base).matches);
    assert.ok(compareRestrictedSphereFlow(good,good).matches);
    assert.ok(!compareRestrictedSphereFlow(base,good).matches);
    assert.ok(!compareRestrictedSphereFlow(good,measureSphereFlow(moved)).matches);
    assert.ok(!compareRestrictedSphereFlow(base,measureSphereFlow(absent)).matches);
    const missingExtraRole={...base};delete missingExtraRole['outer wall'];
    assert.ok(!compareRestrictedSphereFlow(base,missingExtraRole).matches);
  }
  const sphereFlowStl=objToBinaryStl(makeSupportSphereObj());
  const sphereFlowCases=[
    {enabled:true,overhang:1,support:1,interface:1},
    {enabled:false,overhang:.8,support:.8,interface:.8},
    {enabled:true,overhang:.8,support:1,interface:1},
    {enabled:true,overhang:1,support:.8,interface:1},
    {enabled:true,overhang:1,support:1,interface:.8},
    {enabled:true,overhang:1.2,support:1.2,interface:1.2},
  ];
  const sphereFlowMeasurements=[];
  for(const [i,c] of sphereFlowCases.entries()){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:c.enabled?'1':'0',overhang_flow_ratio:String(c.overhang),
      support_flow_ratio:String(c.support),support_interface_flow_ratio:String(c.interface),
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      print_flow_ratio:'1',filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],
      bottom_solid_infill_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0',
      ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''},sphereFlowStl);
    const parsed=parseGcodeToolpaths(code),measured=measureSphereFlow(parsed);
    await writeFile(parityDir+'/sphere-flow-'+i+'.gcode',code);
    if(!measured)console.log('WASM_SPHERE_FLOW_MEASURE_REJECTED '+JSON.stringify({case:i,
      features:parsed.extrusionSegmentsByFeature,skippedMalformedMotion:parsed.skippedMalformedMotion,
      skippedArcs:parsed.skippedArcs,renderedArcs:parsed.renderedArcs}));
    sphereFlowMeasurements.push(measured);
  }
  const sphereFlowReport={fixture:'same synthetic support sphere converted to STL; raw isolated native-json',
    cases:sphereFlowCases.map((c,i)=>({...c,...compareSphereFlow(sphereFlowMeasurements[0],sphereFlowMeasurements[i],c)})),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SPHERE_ROLE_FLOW '+JSON.stringify(sphereFlowReport));
  await writeFile(parityDir+'/sphere-role-flow.json',JSON.stringify(sphereFlowReport,null,2)+'\n');
  assert.ok(sphereFlowReport.cases.length===6&&sphereFlowReport.cases.every(v=>v.matches),
    'Sphere flow must isolate overhang, support body and interface, obey gate and retain actual tagged geometry');

  // Direct API experiment on the already witnessed support sphere. The
  // pinned v2.5.0 GCode.cpp computes speed from overlap and reference speed;
  // set every bin equally, without claiming a role tag identifies a bin.
  const overhangSpeedWitness=(parsed,samples={})=>{
    assert.equal(parsed.skippedMalformedMotion,0);
    assert.equal(parsed.skippedArcs,0);
    return Object.fromEntries(['overhang wall','outer wall'].map(role=>{
      const lengths=new Map(),geometry=createHash('sha256');
      const ordered=[];samples[role]=ordered;
      let total=0,strokes=0;
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
        assert.equal(s.sourceMotion,'G1');
        assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.feedrateMmMin,s.commandedPositiveEMm].every(Number.isFinite));
        assert.ok(s.feedrateMmMin>0&&s.commandedPositiveEMm>0);
        const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
        const f=Number(s.feedrateMmMin.toFixed(3));
        lengths.set(f,(lengths.get(f)??0)+len);
        ordered.push([s.feedrateMmMin,len]);
        total+=len;strokes++;
        geometry.update(JSON.stringify([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000)))+'\n');
      }
      assert.ok(strokes>0&&total>0,'Missing deposited '+role+' witness');
      const bins=[...lengths].sort(([a],[b])=>a-b);
      let cumulative=0;
      const median=bins.find(([,length])=>(cumulative+=length)>=total/2)[0];
      return [role,{strokes,xy_mm:Number(total.toFixed(6)),weighted_median_f_mm_min:median,
        low_f_xy_mm:Number(bins.filter(([f])=>f<=120.01).reduce((sum,[,len])=>sum+len,0).toFixed(6)),
        distinct_f_count:bins.length,ordered_xyz_001mm_sha256:geometry.digest('hex')}];
    }));
  };
  const speedEffect=(offLow,offHigh,onLow,onHigh)=>{
    const disabledStable=JSON.stringify(offLow)===JSON.stringify(offHigh);
    // GCode.cpp estimates overlap for perimeter paths as well as bridges.
    // A feature label is not an overlap bin; check each role independently.
    const roles=Object.fromEntries(['overhang wall','outer wall'].map(role=>{
      const c=onLow[role],d=onHigh[role];
      const sameGeometry=c.strokes===d.strokes&&Math.abs(c.xy_mm-d.xy_mm)<=0.001&&
        c.ordered_xyz_001mm_sha256===d.ordered_xyz_001mm_sha256;
      const lowerMedian=c.weighted_median_f_mm_min<d.weighted_median_f_mm_min;
      const moreLowF=c.low_f_xy_mm>d.low_f_xy_mm+0.01;
      return [role,{same_ordered_geometry:sameGeometry,lower_median_f:lowerMedian,
        additional_low_f_xy_mm:Number((c.low_f_xy_mm-d.low_f_xy_mm).toFixed(6)),
        response:disabledStable&&sameGeometry&&(lowerMedian||moreLowF)}];
    }));
    const overhangResponse=roles['overhang wall'].response,outerResponse=roles['outer wall'].response;
    return {disabled_controls_stable:disabledStable,enabled_overhang_speed_response:overhangResponse,
      enabled_outer_wall_speed_response:outerResponse,role_response:roles,
      result:overhangResponse?'observed_raw_overhang_feedrate_response':
        outerResponse?'observed_raw_outer_wall_feedrate_response':'inconclusive',
      native_desktop_parity:false,printer_ready:false};
  };
  {
    const synthetic=(f,outerF=720,x=20)=>overhangSpeedWitness(parseGcodeToolpaths([
      'G90','M83','G1 Z0.5 F1200','; FEATURE: Overhang wall','G1 X10 E0.1 F'+f,
      '; FEATURE: Outer wall','G1 X'+x+' E0.1 F'+outerF].join('\n')));
    const a=synthetic(720),b=synthetic(120),c=synthetic(480);
    assert.equal(speedEffect(a,a,b,c).result,'observed_raw_overhang_feedrate_response');
    assert.equal(speedEffect(a,a,c,c).result,'inconclusive');
    assert.equal(speedEffect(a,b,b,c).result,'inconclusive');
    const outerLow=synthetic(720,120),outerHigh=synthetic(720,480);
    assert.equal(speedEffect(a,a,outerLow,outerHigh).result,'observed_raw_outer_wall_feedrate_response');
    assert.equal(speedEffect(a,a,outerLow,outerHigh).enabled_overhang_speed_response,false);
    assert.equal(speedEffect(a,a,outerLow,synthetic(720,480,21)).result,'inconclusive');
    assert.equal(speedEffect(a,outerLow,outerLow,outerHigh).result,'inconclusive');
  }
  const pairedFeedrate=(baseline,candidate,before,after)=>{
    if(baseline.strokes!==candidate.strokes||Math.abs(baseline.xy_mm-candidate.xy_mm)>0.001||
      baseline.ordered_xyz_001mm_sha256!==candidate.ordered_xyz_001mm_sha256||
      before.length!==baseline.strokes||after.length!==candidate.strokes)return {same_ordered_geometry:false};
    let slower=0,faster=0,unchanged=0,maxDelta=0;
    for(let i=0;i<before.length;i++){
      const delta=after[i][0]-before[i][0],len=before[i][1];
      maxDelta=Math.max(maxDelta,Math.abs(delta));
      if(delta< -0.01)slower+=len;else if(delta>0.01)faster+=len;else unchanged+=len;
    }
    const round=v=>Number(v.toFixed(6));
    return {same_ordered_geometry:true,slower_xy_mm:round(slower),faster_xy_mm:round(faster),
      unchanged_xy_mm:round(unchanged),max_abs_delta_f_mm_min:round(maxDelta)};
  };
  {
    const a={strokes:2,xy_mm:30,ordered_xyz_001mm_sha256:'same'};
    const before=[[720,10],[480,20]],after=[[120,10],[600,20]];
    assert.deepEqual(pairedFeedrate(a,a,before,after),{same_ordered_geometry:true,
      slower_xy_mm:10,faster_xy_mm:20,unchanged_xy_mm:0,max_abs_delta_f_mm_min:600});
    assert.equal(pairedFeedrate(a,{...a,ordered_xyz_001mm_sha256:'different'},before,after).same_ordered_geometry,false);
    assert.equal(pairedFeedrate(a,a,before.slice(0,1),after).same_ordered_geometry,false);
    assert.equal(pairedFeedrate(a,a,before,before).unchanged_xy_mm,30);
  }
  const overhangSpeedCases=[],overhangSpeedSamples=[];
  const sliceOverhangSpeeds=async(enabled,speeds)=>sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      brim_type:'no_brim',skirt_loops:'0',enable_overhang_speed:[enabled?'1':'0'],
      ...Object.fromEntries(speeds.map((speed,i)=>['overhang_'+(i+1)+'_4_speed',[String(speed)]]))
    },sphereFlowStl);
  for(const enabled of [false,true])for(const speed of [2,8]){
    const code=await sliceOverhangSpeeds(enabled,Array(4).fill(speed));
    const samples={};
    overhangSpeedCases.push({enabled,speed_mm_s:speed,roles:overhangSpeedWitness(parseGcodeToolpaths(code),samples)});
    overhangSpeedSamples.push(samples);
  }
  const overhangSpeedReport={fixture:'same support sphere; raw native-json; all four bins equal',
    source_stl_sha256:createHash('sha256').update(sphereFlowStl).digest('hex'),
    cases:overhangSpeedCases,...speedEffect(...overhangSpeedCases.map(c=>c.roles)),
    limits:'Role-tagged planar positive-E F only; not individual overlap bins, complete path equivalence, or measured speed.'};
  console.log('WASM_RAW_OVERHANG_SPEED '+JSON.stringify(overhangSpeedReport));
  await writeFile(parityDir+'/raw-overhang-speed.json',JSON.stringify(overhangSpeedReport,null,2)+'\n');
  // A valid experiment may be inconclusive. No restricted adapter change.
  // Lower exactly one native bin from 8 to 2 mm/s; keep all other inputs fixed.
  // Only pair speeds when the ordered planar geometry agrees at 0.001 mm.
  // Keep this distinct from the browser URL `base` in the enclosing scope.
  const overhangBaselineRoles=overhangSpeedCases[3].roles;
  const compareOverhangSamples=(roles,samples)=>Object.fromEntries(Object.keys(overhangBaselineRoles).map(role=>
    [role,pairedFeedrate(overhangBaselineRoles[role],roles[role],overhangSpeedSamples[3][role],samples[role])]));
  const allLow=compareOverhangSamples(overhangSpeedCases[2].roles,overhangSpeedSamples[2]);
  const controlsValid=overhangSpeedReport.disabled_controls_stable&&Object.values(allLow).every(v=>v.same_ordered_geometry)&&
    Object.values(allLow).some(v=>v.slower_xy_mm>0.01);
  const independent=[];
  for(let bin=0;bin<4;bin++){
    const speeds=Array(4).fill(8);speeds[bin]=2;
    const samples={},roles=overhangSpeedWitness(parseGcodeToolpaths(await sliceOverhangSpeeds(true,speeds)),samples);
    const comparison=compareOverhangSamples(roles,samples);
    const matched=Object.values(comparison).every(v=>v.same_ordered_geometry);
    const slowed=Object.values(comparison).some(v=>v.slower_xy_mm>0.01);
    const accelerated=Object.values(comparison).some(v=>v.faster_xy_mm>0.01);
    independent.push({changed_key:'overhang_'+(bin+1)+'_4_speed',speeds_mm_s:speeds,comparison,
      result:!controlsValid||!matched?'inconclusive':slowed&&accelerated?'mixed_response':
        slowed?'observed_slowdown':accelerated?'observed_acceleration':'no_observed_response'});
  }
  const singleBinReport={source_stl_sha256:overhangSpeedReport.source_stl_sha256,
    baseline_speeds_mm_s:[8,8,8,8],controls_valid:controlsValid,all_low_comparison:allLow,cases:independent,
    native_desktop_parity:false,printer_ready:false,
    limits:'Single-setting sensitivity on this fixture; not a geometric overlap-bin assignment, percent equivalence or full path parity.'};
  console.log('WASM_RAW_OVERHANG_SINGLE_BIN '+JSON.stringify(singleBinReport));
  await writeFile(parityDir+'/raw-overhang-single-bin.json',JSON.stringify(singleBinReport,null,2)+'\n');

  // GCode.cpp (pinned v2.5.0) resolves percentage speeds against a
  // role-dependent reference, capped by volumetric flow and scarf speed.
  // On this fixture outer_wall_speed=12, so compare 50% with 6 mm/s.
  // Do not infer inner-wall or bridge equivalence from an outer-wall match.
  const classifyOverhangPercent=(absoluteVsBaseline,percentVsBaseline,percentVsAbsolute,validControls)=>{
    if(!validControls||![absoluteVsBaseline,percentVsBaseline,percentVsAbsolute].every(v=>v.same_ordered_geometry))
      return 'inconclusive_geometry_or_controls';
    if(absoluteVsBaseline.slower_xy_mm<=0.01||percentVsBaseline.slower_xy_mm<=0.01||
      absoluteVsBaseline.faster_xy_mm>0.01||percentVsBaseline.faster_xy_mm>0.01)
      return 'inconclusive_no_clean_slowdown';
    return percentVsAbsolute.max_abs_delta_f_mm_min<=0.01
      ?'observed_outer_wall_percent_equivalence':'observed_outer_wall_feedrate_difference';
  };
  {
    const slowed={same_ordered_geometry:true,slower_xy_mm:10,faster_xy_mm:0,max_abs_delta_f_mm_min:120};
    const equal={...slowed,slower_xy_mm:0,max_abs_delta_f_mm_min:0};
    assert.equal(classifyOverhangPercent(slowed,slowed,equal,true),'observed_outer_wall_percent_equivalence');
    assert.equal(classifyOverhangPercent(slowed,slowed,{...equal,max_abs_delta_f_mm_min:1},true),'observed_outer_wall_feedrate_difference');
    assert.equal(classifyOverhangPercent(slowed,equal,equal,true),'inconclusive_no_clean_slowdown');
    assert.equal(classifyOverhangPercent(slowed,slowed,{same_ordered_geometry:false},true),'inconclusive_geometry_or_controls');
    assert.equal(classifyOverhangPercent(slowed,slowed,equal,false),'inconclusive_geometry_or_controls');
  }
  const percentWitnessCases=[];
  for(const token of ['6','50%']){
    const samples={};
    const code=await sliceOverhangSpeeds(true,Array(4).fill(token));
    const roles=overhangSpeedWitness(parseGcodeToolpaths(code),samples);
    percentWitnessCases.push({token,roles,samples,versus_8mm_s:compareOverhangSamples(roles,samples)});
  }
  const [absoluteWitness,relativeWitness]=percentWitnessCases;
  const percentVsAbsolute=Object.fromEntries(Object.keys(absoluteWitness.roles).map(role=>
    [role,pairedFeedrate(absoluteWitness.roles[role],relativeWitness.roles[role],
      absoluteWitness.samples[role],relativeWitness.samples[role])]));
  const overhangPercentReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    configured_outer_wall_mm_s:12,configured_inner_wall_mm_s:16,controls_valid:controlsValid,
    cases:percentWitnessCases.map(({token,roles,versus_8mm_s})=>({token,roles,versus_8mm_s})),
    percent_vs_absolute:percentVsAbsolute,
    result:classifyOverhangPercent(absoluteWitness.versus_8mm_s['outer wall'],
      relativeWitness.versus_8mm_s['outer wall'],percentVsAbsolute['outer wall'],controlsValid),
    native_desktop_parity:false,printer_ready:false,
    limits:'Outer-wall planar positive-E feedrate witness only; not other roles, all reference-speed limits, individual bins, full path parity or actual printer speed.'};
  console.log('WASM_RAW_OVERHANG_PERCENT '+JSON.stringify(overhangPercentReport));
  await writeFile(parityDir+'/raw-overhang-percent.json',JSON.stringify(overhangPercentReport,null,2)+'\n');

  // Pinned CR-10 Standard tuple: 0,50%,30%,10% (real profile test).
  // GCode.cpp substitutes 100% when a resolved speed is below 0.5 mm/s.
  // Verify the sentinel in context before any restricted admission.
  const classifyMixedOverhang=(mixed,explicit,positive,valid)=>{
    if(!valid||![mixed,explicit,positive].every(v=>v.same_ordered_geometry))
      return 'inconclusive_geometry_or_controls';
    if(mixed.slower_xy_mm<=0.01||mixed.faster_xy_mm>0.01||
       positive.slower_xy_mm<=0.01||positive.faster_xy_mm>0.01)
      return 'inconclusive_no_clean_slowdown';
    return explicit.max_abs_delta_f_mm_min<=0.01
      ?'observed_mixed_tuple_zero_sentinel_equivalence':'observed_zero_sentinel_difference';
  };
  {
    const slow={same_ordered_geometry:true,slower_xy_mm:10,faster_xy_mm:0,max_abs_delta_f_mm_min:60};
    const equal={...slow,slower_xy_mm:0,max_abs_delta_f_mm_min:0};
    assert.equal(classifyMixedOverhang(slow,equal,slow,true),'observed_mixed_tuple_zero_sentinel_equivalence');
    assert.equal(classifyMixedOverhang(slow,{...equal,max_abs_delta_f_mm_min:1},slow,true),'observed_zero_sentinel_difference');
    assert.equal(classifyMixedOverhang(slow,equal,equal,true),'inconclusive_no_clean_slowdown');
    assert.equal(classifyMixedOverhang(slow,{same_ordered_geometry:false},slow,true),'inconclusive_geometry_or_controls');
    assert.equal(classifyMixedOverhang(slow,equal,slow,false),'inconclusive_geometry_or_controls');
  }
  const mixedOverhangCases=[];
  for(const [id,tokens] of [
    ['reference',['100%','100%','100%','100%']],
    ['pinned-cr10-tuple',['0','50%','30%','10%']],
    ['explicit-reference',['100%','50%','30%','10%']],
    ['first-bin-positive-control',['10%','50%','30%','10%']]
  ]){
    const samples={};
    const code=await sliceOverhangSpeeds(true,tokens);
    const roles=overhangSpeedWitness(parseGcodeToolpaths(code),samples);
    mixedOverhangCases.push({id,tokens,roles,samples});
  }
  const [mixedRef,mixedPinned,mixedExplicit,mixedPositive]=mixedOverhangCases;
  const compareMixed=(a,b)=>Object.fromEntries(Object.keys(a.roles).map(role=>
    [role,pairedFeedrate(a.roles[role],b.roles[role],a.samples[role],b.samples[role])]));
  const mixedVsRef=compareMixed(mixedRef,mixedPinned);
  const explicitVsMixed=compareMixed(mixedPinned,mixedExplicit);
  const positiveVsMixed=compareMixed(mixedPinned,mixedPositive);
  const mixedOverhangReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    configured_outer_wall_mm_s:12,configured_inner_wall_mm_s:16,
    cases:mixedOverhangCases.map(({id,tokens,roles})=>({id,tokens,roles})),
    mixed_vs_reference:mixedVsRef,explicit_reference_vs_mixed:explicitVsMixed,
    first_bin_positive_control_vs_mixed:positiveVsMixed,
    result:classifyMixedOverhang(mixedVsRef['outer wall'],explicitVsMixed['outer wall'],
      positiveVsMixed['outer wall'],controlsValid),
    native_desktop_parity:false,restricted_admission:false,printer_ready:false,
    limits:'Same diagnostic sphere and generic settings; only the five pinned CR-10 overhang tokens, not the full official profile. Outer-wall planar positive-E feedrate witness, not all roles or physical speed.'};
  console.log('WASM_RAW_OVERHANG_MIXED_CR10 '+JSON.stringify(mixedOverhangReport));
  await writeFile(parityDir+'/raw-overhang-mixed-cr10.json',JSON.stringify(mixedOverhangReport,null,2)+'\n');

  // Repeat the same four cases through the bounded process adapter. Its
  // fixed support/infill controls are shared across cases; compare within
  // this fixture rather than asserting raw/native equality across paths.
  const restrictedMixedCases=[];
  for(const {id,tokens} of mixedOverhangCases){
    const directions={layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',sparse_infill_density:'20',
      bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',
      support_interface_speed:'30',brim_type:'no_brim',skirt_loops:'0',
      enable_overhang_speed:['1'],
      ...Object.fromEntries(tokens.map((token,i)=>['overhang_'+(i+1)+'_4_speed',[token]]))};
    const samples={};
    const code=await sliceRestrictedSolidOverlap('30%',directions,null,null,sphereFlowStl);
    const roles=overhangSpeedWitness(parseGcodeToolpaths(code),samples);
    restrictedMixedCases.push({id,tokens,roles,samples});
  }
  const [restrictedRef,restrictedPinned,restrictedExplicit,restrictedPositive]=restrictedMixedCases;
  const restrictedMixed=compareMixed(restrictedRef,restrictedPinned);
  const restrictedExplicitDiff=compareMixed(restrictedPinned,restrictedExplicit);
  const restrictedPositiveDiff=compareMixed(restrictedPinned,restrictedPositive);
  const restrictedMixedResult=classifyMixedOverhang(restrictedMixed['outer wall'],
    restrictedExplicitDiff['outer wall'],restrictedPositiveDiff['outer wall'],controlsValid);
  const restrictedMixedReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    cases:restrictedMixedCases.map(({id,tokens,roles})=>({id,tokens,roles})),
    mixed_vs_reference:restrictedMixed,explicit_reference_vs_mixed:restrictedExplicitDiff,
    first_bin_positive_control_vs_mixed:restrictedPositiveDiff,result:restrictedMixedResult,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_OVERHANG_MIXED_CR10 '+JSON.stringify(restrictedMixedReport));
  await writeFile(parityDir+'/restricted-overhang-mixed-cr10.json',JSON.stringify(restrictedMixedReport,null,2)+'\n');
  assert.equal(restrictedMixedResult,'observed_mixed_tuple_zero_sentinel_equivalence',
    'Restricted overhang tuple must retain zero equivalence and both positive slowdown controls');

  // Pinned v2.5.0 PerimeterGenerator.cpp gates lower-slice overhang
  // classification on detect_overhang_wall (coBool). The CR-10 child sets 1.
  // Unlike changing speed bins, toggling detection may change segmentation.
  // Do not reuse the paired-feedrate equality requirement across ON/OFF.
  const detectionWitness=parsed=>{
    assert.equal(parsed.skippedMalformedMotion,0);
    assert.equal(parsed.skippedArcs,0);
    return Object.fromEntries(['outer wall','inner wall','overhang wall'].map(role=>{
      const geometry=createHash('sha256');
      let strokes=0,total=0;
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
        assert.equal(s.sourceMotion,'G1');
        assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
        assert.ok(s.commandedPositiveEMm>0);
        const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
        total+=len;strokes++;
        geometry.update(JSON.stringify([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000)))+'\n');
      }
      return [role,{strokes,xy_mm:Number(total.toFixed(6)),ordered_xyz_001mm_sha256:geometry.digest('hex')}];
    }));
  };
  const classifyOverhangDetection=(on,off,repeat)=>{
    if(JSON.stringify(on)!==JSON.stringify(repeat))return 'inconclusive_repeatability';
    if(![on,off].every(v=>v['outer wall'].strokes>0&&v['outer wall'].xy_mm>0))
      return 'inconclusive_missing_outer_wall';
    const a=on['overhang wall'],b=off['overhang wall'];
    if(a.strokes===0||a.xy_mm<=0.01)return 'inconclusive_missing_positive_control';
    if(b.strokes===0&&b.xy_mm===0)return 'observed_overhang_role_detection';
    return 'overhang_role_persists_when_disabled';
  };
  {
    const example=(withOverhang,x=20)=>detectionWitness(parseGcodeToolpaths([
      'G90','M83','G1 Z0.5 F1200','; FEATURE: Outer wall','G1 X10 E0.1 F720',
      ...(withOverhang?['; FEATURE: Overhang wall','G1 X'+x+' E0.1 F120']:[])
    ].join('\n')));
    const on=example(true),off=example(false);
    assert.equal(classifyOverhangDetection(on,off,on),'observed_overhang_role_detection');
    assert.equal(classifyOverhangDetection(on,on,on),'overhang_role_persists_when_disabled');
    assert.equal(classifyOverhangDetection(on,off,example(true,21)),'inconclusive_repeatability');
    assert.equal(classifyOverhangDetection(off,off,off),'inconclusive_missing_positive_control');
    const missing={...off,'outer wall':off['inner wall']};
    assert.equal(classifyOverhangDetection(on,missing,on),'inconclusive_missing_outer_wall');
  }
  const detectionCases=[];
  for(const flag of ['1','0','1']){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:flag,extra_perimeters_on_overhangs:'0',
      enable_overhang_speed:['1'],overhang_1_4_speed:['0'],overhang_2_4_speed:['50%'],
      overhang_3_4_speed:['30%'],overhang_4_4_speed:['10%']},sphereFlowStl);
    detectionCases.push({detect_overhang_wall:flag,roles:detectionWitness(parseGcodeToolpaths(code))});
  }
  const detectionReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    fixture:'same support sphere; raw native-json; explicit ON/OFF/ON',
    cases:detectionCases,result:classifyOverhangDetection(...detectionCases.map(c=>c.roles)),
    native_desktop_parity:false,restricted_admission:false,printer_ready:false,
    limits:'Role-tagged planar positive-E paths above first layer only; classification evidence, not full geometry or speed equivalence.'};
  console.log('WASM_RAW_DETECT_OVERHANG_WALL '+JSON.stringify(detectionReport));
  await writeFile(parityDir+'/raw-detect-overhang-wall.json',JSON.stringify(detectionReport,null,2)+'\n');

  // Independently exercise the Arachne perimeter path. Preserve the Classic
  // report and do not infer either generator's behavior from the other.
  const arachneDetectionCases=[];
  for(const flag of ['1','0','1']){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'arachne',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:flag,extra_perimeters_on_overhangs:'0',
      enable_overhang_speed:['1'],overhang_1_4_speed:['0'],overhang_2_4_speed:['50%'],
      overhang_3_4_speed:['30%'],overhang_4_4_speed:['10%']},sphereFlowStl);
    arachneDetectionCases.push({detect_overhang_wall:flag,roles:detectionWitness(parseGcodeToolpaths(code))});
  }
  const arachneDetectionReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    fixture:'same support sphere; raw native-json; Arachne; explicit ON/OFF/ON',
    cases:arachneDetectionCases,result:classifyOverhangDetection(...arachneDetectionCases.map(c=>c.roles)),
    native_desktop_parity:false,restricted_admission:false,printer_ready:false,
    limits:'Role-tagged planar positive-E paths above first layer only; classification evidence, not full geometry or speed equivalence.'};
  console.log('WASM_RAW_ARACHNE_DETECT_OVERHANG_WALL '+JSON.stringify(arachneDetectionReport));
  await writeFile(parityDir+'/raw-arachne-detect-overhang-wall.json',JSON.stringify(arachneDetectionReport,null,2)+'\n');

  // Admission gate: independently exercise the exact scalar through the
  // restricted adapter. Its CI-only fixture differs from the raw path;
  // require repeatability and positive/negative controls within each generator.
  const restrictedDetectionReports=[];
  for(const generator of ['classic','arachne']){
    const cases=[];
    for(const flag of ['1','0','1']){
      const code=await sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:generator,
        wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
        sparse_infill_density:'20',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
        support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
        brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:flag,
        enable_overhang_speed:['1'],overhang_1_4_speed:['0'],overhang_2_4_speed:['50%'],
        overhang_3_4_speed:['30%'],overhang_4_4_speed:['10%']},null,null,sphereFlowStl);
      cases.push({detect_overhang_wall:flag,roles:detectionWitness(parseGcodeToolpaths(code))});
    }
    restrictedDetectionReports.push({generator,cases,result:classifyOverhangDetection(...cases.map(c=>c.roles))});
  }
  const restrictedDetectionReport={source_stl_sha256:singleBinReport.source_stl_sha256,
    generators:restrictedDetectionReports,native_desktop_parity:false,printer_ready:false,
    limits:'Restricted diagnostic fixture; role-tagged positive-E paths, not complete geometry or native parity.'};
  console.log('WASM_RESTRICTED_DETECT_OVERHANG_WALL '+JSON.stringify(restrictedDetectionReport));
  await writeFile(parityDir+'/restricted-detect-overhang-wall.json',JSON.stringify(restrictedDetectionReport,null,2)+'\n');
  for(const report of restrictedDetectionReports)
    assert.equal(report.result,'observed_overhang_role_detection',report.generator+' restricted detection witness');

  // Pinned PerimeterGenerator.cpp: apply_extra_perimeters requires detection,
  // non-spiral mode, lower slices and wall_loops > 0. Use a one-sided shelf:
  // unlike a bridge between two anchors, its unsupported interior is wide.
  const shelfStl=makeOverhangShelfStl();
  const classifyExtraOverhang=(base,on,off,offExtra,repeat)=>{
    const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    if(![base,on,off,offExtra,repeat].every(v=>v['outer wall'].strokes>0))
      return 'inconclusive_missing_wall';
    if(!equal(on,repeat))return 'inconclusive_repeatability';
    if(!equal(off,offExtra))return 'unexpected_effect_without_detection';
    if(off['overhang wall'].strokes!==0||base['overhang wall'].strokes===0)
      return 'inconclusive_detection_control';
    if(on['overhang wall'].xy_mm>base['overhang wall'].xy_mm+0.01)
      return 'observed_extra_overhang_perimeters';
    return 'inconclusive_no_extra_path';
  };
  {
    const summary=(n,outer=1)=>({'outer wall':{strokes:outer},'overhang wall':{strokes:n,xy_mm:n}});
    const base=summary(2),on=summary(5),off=summary(0);
    assert.equal(classifyExtraOverhang(base,on,off,off,on),'observed_extra_overhang_perimeters');
    assert.equal(classifyExtraOverhang(base,on,off,base,on),'unexpected_effect_without_detection');
    assert.equal(classifyExtraOverhang(base,on,off,off,base),'inconclusive_repeatability');
    assert.equal(classifyExtraOverhang(base,base,off,off,base),'inconclusive_no_extra_path');
    assert.equal(classifyExtraOverhang(off,on,off,off,on),'inconclusive_detection_control');
    assert.equal(classifyExtraOverhang(base,on,summary(0,0),off,on),'inconclusive_missing_wall');
  }
  const extraOverhangCases=[];
  for(const [detect,extra] of [['1','0'],['1','1'],['0','0'],['0','1'],['1','1']]){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'0',
      brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:detect,
      extra_perimeters_on_overhangs:extra},shelfStl);
    const roles=detectionWitness(parseGcodeToolpaths(code));
    assert.deepEqual(shelfRoleWitness(code),roles,'Shared shelf role summary differs from existing independent browser summary');
    extraOverhangCases.push({detect,extra,roles,layer_roles:shelfLayerWitness(code)});
  }
  const extraOverhangReport={source_stl_sha256:createHash('sha256').update(shelfStl).digest('hex'),
    fixture:'one-sided shelf; Classic; raw native-json; no supports',
    cases:extraOverhangCases,result:classifyExtraOverhang(...extraOverhangCases.map(c=>c.roles)),
    native_desktop_parity:false,restricted_admission:false,printer_ready:false};
  console.log('WASM_RAW_EXTRA_OVERHANG_PERIMETERS '+JSON.stringify(extraOverhangReport));
  await writeFile(parityDir+'/raw-extra-overhang-perimeters.json',JSON.stringify(extraOverhangReport,null,2)+'\n');
  assert.equal(extraOverhangReport.result,'observed_extra_overhang_perimeters',
    'Extra perimeter witness must increase overhang-wall length only with detection enabled');

  // Arachne reaches the same upstream apply_extra_perimeters helper via
  // its own wall generator. Require an independent witness, not equality
  // with Classic; keep both reports and the existing Classic gate.
  const arachneExtraOverhangCases=[];
  for(const [detect,extra] of [['1','0'],['1','1'],['0','0'],['0','1'],['1','1']]){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'arachne',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'0',
      brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:detect,
      extra_perimeters_on_overhangs:extra},shelfStl);
    const roles=detectionWitness(parseGcodeToolpaths(code));
    assert.deepEqual(shelfRoleWitness(code),roles,'Shared shelf role summary differs from existing independent browser summary');
    arachneExtraOverhangCases.push({detect,extra,roles,layer_roles:shelfLayerWitness(code)});
  }
  const arachneExtraOverhangReport={source_stl_sha256:createHash('sha256').update(shelfStl).digest('hex'),
    fixture:'one-sided shelf; Arachne; raw native-json; no supports',
    cases:arachneExtraOverhangCases,result:classifyExtraOverhang(...arachneExtraOverhangCases.map(c=>c.roles)),
    native_desktop_parity:false,restricted_admission:false,printer_ready:false};
  console.log('WASM_RAW_ARACHNE_EXTRA_OVERHANG_PERIMETERS '+JSON.stringify(arachneExtraOverhangReport));
  await writeFile(parityDir+'/raw-arachne-extra-overhang-perimeters.json',JSON.stringify(arachneExtraOverhangReport,null,2)+'\n');
  assert.equal(arachneExtraOverhangReport.result,'observed_extra_overhang_perimeters',
    'Arachne extra perimeter witness must increase overhang-wall length only with detection enabled');

  // Restricted admission: use the same shelf and independent controls for
  // both generators. The tested toggles must enter via the adapter, not
  // the diagnostic-only fixture injection.
  const restrictedExtraReports=[];
  for(const generator of ['classic','arachne']){
    const cases=[];
    for(const [detect,extra] of [['1','0'],['1','1'],['0','0'],['0','1'],['1','1']]){
      const code=await sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:generator,
        wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
        sparse_infill_density:'20',bridge_speed:'40',enable_support:'0',
        brim_type:'no_brim',skirt_loops:'0',detect_overhang_wall:detect,
        extra_perimeters_on_overhangs:extra},null,null,shelfStl);
      const roles=detectionWitness(parseGcodeToolpaths(code));
      assert.deepEqual(shelfRoleWitness(code),roles,'Shared shelf role summary differs from existing independent browser summary');
      cases.push({detect,extra,roles,layer_roles:shelfLayerWitness(code)});
    }
    restrictedExtraReports.push({generator,cases,result:classifyExtraOverhang(...cases.map(c=>c.roles))});
  }
  const restrictedExtraReport={source_stl_sha256:createHash('sha256').update(shelfStl).digest('hex'),
    fixture:'one-sided shelf; restricted adapter; no supports',generators:restrictedExtraReports,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_EXTRA_OVERHANG_PERIMETERS '+JSON.stringify(restrictedExtraReport));
  await writeFile(parityDir+'/restricted-extra-overhang-perimeters.json',JSON.stringify(restrictedExtraReport,null,2)+'\n');
  for(const report of restrictedExtraReports)
    assert.equal(report.result,'observed_extra_overhang_perimeters',report.generator+' restricted extra perimeter witness');

  // Raw-only native threshold witness. A larger positive angle requests
  // support on more slopes; zero selects a different overlap mode and is excluded.
  // Reuse the existing 70-degree unity sphere measurement, varying only angle.
  const thresholdSummary=roles=>{
    if(!roles||!roles['outer wall'])return null;
    const body=roles.support,iface=roles['support interface'];
    const supportXY=(body?.xy_mm??0)+(iface?.xy_mm??0);
    return {outer_strokes:roles['outer wall'].geometry.length,
      body_strokes:body?.geometry.length??0,interface_strokes:iface?.geometry.length??0,
      support_xy_mm:supportXY};
  };
  const thresholdEffect=(low,high)=>!!(low&&high&&
    low.outer_strokes>=4&&high.outer_strokes>=4&&
    high.body_strokes>0&&high.interface_strokes>0&&
    Number.isFinite(low.support_xy_mm)&&Number.isFinite(high.support_xy_mm)&&
    low.support_xy_mm>=0&&high.support_xy_mm-low.support_xy_mm>0.01);
  {
    const low={outer_strokes:4,body_strokes:0,interface_strokes:0,support_xy_mm:0};
    const high={outer_strokes:4,body_strokes:4,interface_strokes:4,support_xy_mm:10};
    assert.ok(thresholdEffect(low,high));
    assert.ok(!thresholdEffect(high,high));
    assert.ok(!thresholdEffect(high,low));
    assert.ok(!thresholdEffect(null,high));
    assert.ok(!thresholdEffect(low,{...high,outer_strokes:0}));
    assert.ok(!thresholdEffect(low,{...high,interface_strokes:0}));
    assert.ok(!thresholdEffect(low,{...high,support_xy_mm:NaN}));
  }
  const thresholdCases=[],thresholdMeasurements=[];
  for(const angle of [10,30,45]){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:String(angle),support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      print_flow_ratio:'1',filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],
      bottom_solid_infill_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0',
      ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''},sphereFlowStl);
    const parsed=parseGcodeToolpaths(code);
    const roles=measureGapFlow(parsed,['outer wall']);
    thresholdMeasurements.push(roles);
    const measured=thresholdSummary(roles);
    await writeFile(parityDir+'/sphere-support-threshold-'+angle+'.gcode',code);
    thresholdCases.push({angle,measured});
  }
  thresholdMeasurements.push(sphereFlowMeasurements[0]);
  thresholdCases.push({angle:70,measured:thresholdSummary(sphereFlowMeasurements[0])});
  const thresholdReport={fixture:'same raw sphere STL; normal auto support; positive angles only',
    cases:thresholdCases,observed:thresholdCases.every(c=>c.measured!==null)&&
      thresholdEffect(thresholdCases[0].measured,thresholdCases.at(-1).measured),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_THRESHOLD '+JSON.stringify(thresholdReport));
  await writeFile(parityDir+'/sphere-support-threshold.json',JSON.stringify(thresholdReport,null,2)+'\n');
  assert.ok(thresholdReport.observed,
    'Positive support threshold must change actual tagged support deposition on the fixed sphere');

  // Compare each positive angle through the actual adapter. No required support
  // role at 10 degrees: the raw result legitimately has none, but both role
  // sets, geometry and E/XY still have to agree with the direct API.
  const restrictedThresholdCases=[];
  for(const [i,{angle}] of thresholdCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{
      layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20',bridge_speed:'40',enable_support:'1',
      support_threshold_angle:String(angle),support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      print_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0'},1,null,sphereFlowStl);
    await writeFile(parityDir+'/restricted-sphere-support-threshold-'+angle+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall']);
    restrictedThresholdCases.push({angle,measured:thresholdSummary(roles),
      ...compareRestrictedSphereFlow(thresholdMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_THRESHOLD '+JSON.stringify(restrictedThresholdCases));
  await writeFile(parityDir+'/restricted-sphere-support-threshold.json',JSON.stringify({
    cases:restrictedThresholdCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedThresholdCases.length===4&&restrictedThresholdCases.every(c=>c.matches),
    'Restricted support threshold must match direct API geometry and E/XY for all four positive angles');

  // Zero angle switches normal(auto) to overlap-based support detection.
  // Keep the positive angle controls separate: changing overlap must not
  // silently change the result when angle-based detection is selected.
  const supportOverlapCases=[],supportOverlapMeasurements=[];
  for(const [angle,overlap] of [[0,'10%'],[0,'50%'],[0,'90%'],[45,'10%'],[45,'90%']]){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:String(angle),support_threshold_overlap:overlap,
      support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      print_flow_ratio:'1',filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],
      bottom_solid_infill_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0',
      ironing_type:'no ironing',align_infill_direction_to_model:'0',
      sparse_infill_rotate_template:'',solid_infill_rotate_template:''},sphereFlowStl);
    await writeFile(parityDir+'/sphere-support-overlap-'+angle+'-'+parseInt(overlap,10)+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall']);
    const measured=thresholdSummary(roles);
    supportOverlapMeasurements.push(roles);
    supportOverlapCases.push({angle,overlap,measured,
      positiveAngleControl:angle===45?compareRestrictedSphereFlow(thresholdMeasurements[2],roles):null});
  }
  const overlapEffect=cases=>cases.length===5&&cases.every(c=>c.measured&&
    c.measured.outer_strokes>=4&&Number.isFinite(c.measured.support_xy_mm)&&c.measured.support_xy_mm>=0)&&
    cases.slice(0,3).every((c,i)=>c.angle===0&&c.overlap===['10%','50%','90%'][i])&&
    thresholdEffect(cases[0].measured,cases[2].measured)&&
    cases.slice(3).every((c,i)=>c.angle===45&&c.overlap===['10%','90%'][i]&&c.positiveAngleControl?.matches===true);
  {
    const low={outer_strokes:4,body_strokes:0,interface_strokes:0,support_xy_mm:0};
    const high={outer_strokes:4,body_strokes:4,interface_strokes:4,support_xy_mm:10};
    const good=[[0,'10%',low],[0,'50%',high],[0,'90%',high],
      [45,'10%',high],[45,'90%',high]].map(([angle,overlap,measured])=>({
        angle,overlap,measured,positiveAngleControl:{matches:true}}));
    assert.ok(overlapEffect(good));
    assert.ok(!overlapEffect(good.slice(0,4)));
    assert.ok(!overlapEffect(good.map((c,i)=>i===2?{...c,measured:low}:c)));
    assert.ok(!overlapEffect(good.map((c,i)=>i===1?{...c,measured:null}:c)));
    assert.ok(!overlapEffect(good.map((c,i)=>i===3?{...c,positiveAngleControl:{matches:false}}:c)));
    assert.ok(!overlapEffect(good.map((c,i)=>i===4?{...c,angle:0}:c)));
  }
  const supportOverlapReport={fixture:'same raw sphere STL; normal auto support; zero angle overlap and positive angle controls',
    cases:supportOverlapCases,observed:overlapEffect(supportOverlapCases),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_THRESHOLD_OVERLAP '+JSON.stringify(supportOverlapReport));
  await writeFile(parityDir+'/sphere-support-threshold-overlap.json',JSON.stringify(supportOverlapReport,null,2)+'\n');
  assert.ok(supportOverlapReport.observed,
    'Zero-angle overlap must affect real tagged support paths while positive angle ignores overlap');

  // Compare the same five overlap cases through the real bounded adapter.
  const restrictedSupportOverlapCases=[];
  for(const [i,{angle,overlap}] of supportOverlapCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',sparse_infill_density:'20',bridge_speed:'40',
      enable_support:'1',support_threshold_angle:String(angle),support_threshold_overlap:overlap,
      support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0'},1,null,sphereFlowStl);
    await writeFile(parityDir+'/restricted-sphere-support-overlap-'+angle+'-'+parseInt(overlap,10)+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall']);
    restrictedSupportOverlapCases.push({angle,overlap,measured:thresholdSummary(roles),
      ...compareRestrictedSphereFlow(supportOverlapMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_THRESHOLD_OVERLAP '+JSON.stringify(restrictedSupportOverlapCases));
  await writeFile(parityDir+'/restricted-sphere-support-overlap.json',JSON.stringify({cases:restrictedSupportOverlapCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSupportOverlapCases.length===5&&restrictedSupportOverlapCases.every(c=>c.matches),
    'Restricted support overlap must match direct API role set, geometry and E/XY in all five cases');

  // Raw normal-support spacing witness. Hold each other spacing constant.
  // Use actual tagged extrusion, not the serialized configuration comments.
  const spacingCases=[{base:'2.5',iface:'0.5'},{base:'1',iface:'0.5'},
    {base:'4',iface:'0.5'},{base:'2.5',iface:'0.2'},{base:'2.5',iface:'0.8'},{base:'2.5',iface:'0'}];
  const spacingEffect=(measurements)=>{
    if(measurements.length!==spacingCases.length||measurements.some(m=>!m||
      ['outer wall','support','support interface'].some(k=>!m[k]||
        m[k].geometry.length<4||!Number.isFinite(m[k].xy_mm)||m[k].xy_mm<=0||
        !Number.isFinite(m[k].e_mm)||m[k].e_mm<=0)))return false;
    const [baseline,denseBase,sparseBase,denseInterface,sparseInterface,solidInterface]=measurements;
    const outer=m=>({'outer wall':m['outer wall']});
    return measurements.every(m=>compareRestrictedSphereFlow(outer(baseline),outer(m)).matches)&&
      denseBase.support.xy_mm-sparseBase.support.xy_mm>0.01&&
      denseInterface['support interface'].xy_mm-sparseInterface['support interface'].xy_mm>0.01&&
      solidInterface['support interface'].xy_mm-sparseInterface['support interface'].xy_mm>0.01;
  };
  {
    const synthetic=(body,iface,outer=10)=>{
      const role=(xy_mm)=>({xy_mm,e_mm:xy_mm/10,geometry:['a','b','c','d']});
      return {'outer wall':role(outer),support:role(body),'support interface':role(iface)};
    };
    const valid=[synthetic(10,10),synthetic(20,10),synthetic(5,10),
      synthetic(10,20),synthetic(10,5),synthetic(10,25)];
    assert.ok(spacingEffect(valid));
    assert.ok(!spacingEffect(valid.slice(0,4)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===2?valid[1]:m)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===4?valid[3]:m)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===5?valid[4]:m)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===1?{...m,support:undefined}:m)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===1?{...m,support:{...m.support,xy_mm:NaN}}:m)));
    assert.ok(!spacingEffect(valid.map((m,i)=>i===2?{...m,'outer wall':{...m['outer wall'],geometry:['a','b','c','e']}}:m)));
  }
  const supportSpacingMeasurements=[];
  for(const [i,c] of spacingCases.entries()){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      support_base_pattern_spacing:c.base,support_interface_spacing:c.iface,
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',
      filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      brim_type:'no_brim',skirt_loops:'0',ironing_type:'no ironing',
      align_infill_direction_to_model:'0',sparse_infill_rotate_template:'',solid_infill_rotate_template:''},sphereFlowStl);
    await writeFile(parityDir+'/sphere-support-spacing-'+i+'.gcode',code);
    supportSpacingMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const supportSpacingReport={fixture:'raw sphere STL; normal auto support at 70 degrees; spacing in mm',
    cases:spacingCases.map((c,i)=>({...c,roles:supportSpacingMeasurements[i]?
      Object.fromEntries(Object.entries(supportSpacingMeasurements[i]).map(([k,v])=>[k,
        {strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null})),
    observed:spacingEffect(supportSpacingMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_SPACING '+JSON.stringify(supportSpacingReport));
  await writeFile(parityDir+'/sphere-support-spacing.json',JSON.stringify(supportSpacingReport,null,2)+'\n');
  assert.ok(supportSpacingReport.observed,
    'Normal support base and interface spacing must change respective tagged paths while outer walls stay unchanged');

  // Six direct/restricted pairs, including explicit solid interface zero.
  const restrictedSupportSpacingCases=[];
  for(const [i,c] of spacingCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',sparse_infill_density:'20',bridge_speed:'40',
      enable_support:'1',support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      support_base_pattern_spacing:c.base,support_interface_spacing:c.iface,
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0'},1,null,sphereFlowStl);
    await writeFile(parityDir+'/restricted-sphere-support-spacing-'+i+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    restrictedSupportSpacingCases.push({...c,...compareRestrictedSphereFlow(supportSpacingMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_SPACING '+JSON.stringify(restrictedSupportSpacingCases));
  await writeFile(parityDir+'/restricted-sphere-support-spacing.json',JSON.stringify({cases:restrictedSupportSpacingCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSupportSpacingCases.length===6&&restrictedSupportSpacingCases.every(c=>c.matches),
    'Restricted support spacing must match raw API role set, geometry and E/XY in all six cases');

  // Raw top-interface layer witness. Explicitly disable bottom interfaces
  // so that a zero top count must remove interface deposition, not just its label.
  const topInterfaceCases=[0,1,3];
  function topInterfaceEffect(measurements){
    if(measurements.length!==topInterfaceCases.length||measurements.some(m=>!m||
      ['outer wall','support'].some(k=>!m[k]||m[k].geometry.length<4||
        !Number.isFinite(m[k].xy_mm)||m[k].xy_mm<=0||!Number.isFinite(m[k].e_mm)||m[k].e_mm<=0)))return false;
    const [zero,one,three]=measurements,role='support interface';
    if(Object.hasOwn(zero,role)||[one,three].some(m=>!m[role]||m[role].geometry.length<4||
      !Number.isFinite(m[role].xy_mm)||m[role].xy_mm<=0||!Number.isFinite(m[role].e_mm)||m[role].e_mm<=0))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return measurements.every(m=>compareRestrictedSphereFlow(outer(zero),outer(m)).matches)&&
      JSON.stringify(one[role].geometry)!==JSON.stringify(three[role].geometry)&&
      Math.abs(one[role].xy_mm-three[role].xy_mm)>0.01;
  }
  {
    const role=(xy_mm,geometry=['a','b','c','d'])=>({xy_mm,e_mm:xy_mm/10,geometry});
    const zero={'outer wall':role(10),support:role(20)};
    const one={...zero,'support interface':role(5)};
    const three={...zero,'support interface':role(12,['a','b','c','e'])};
    assert.ok(topInterfaceEffect([zero,one,three]));
    assert.ok(!topInterfaceEffect([zero,one]));
    assert.ok(!topInterfaceEffect([one,one,three]));
    assert.ok(!topInterfaceEffect([zero,zero,three]));
    assert.ok(!topInterfaceEffect([zero,one,one]));
    assert.ok(!topInterfaceEffect([zero,one,{...three,'support interface':role(NaN)}]));
    assert.ok(!topInterfaceEffect([zero,one,{...three,'outer wall':role(10,['a','b','c','e'])}]));
  }
  const topInterfaceForwardCases=[...topInterfaceCases,2];
  const topInterfaceMeasurements=[];
  for(const [i,layers] of topInterfaceForwardCases.entries()){
    const code=await sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:'normal(auto)',
      support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      support_base_pattern_spacing:'2.5',support_interface_spacing:'0.5',
      support_interface_top_layers:String(layers),support_interface_bottom_layers:'0',
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',
      filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      brim_type:'no_brim',skirt_loops:'0',ironing_type:'no ironing',
      align_infill_direction_to_model:'0',sparse_infill_rotate_template:'',solid_infill_rotate_template:''},sphereFlowStl);
    await writeFile(parityDir+'/sphere-top-interface-layers-'+i+'.gcode',code);
    topInterfaceMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const topInterfaceReport={fixture:'raw sphere STL; normal auto support at 70 degrees; bottom interface layers 0',
    cases:topInterfaceForwardCases.map((layers,i)=>({layers,roles:topInterfaceMeasurements[i]?
      Object.fromEntries(Object.entries(topInterfaceMeasurements[i]).map(([k,v])=>[k,
        {strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null})),
    observed:topInterfaceEffect(topInterfaceMeasurements.slice(0,topInterfaceCases.length)),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_TOP_INTERFACE_LAYERS '+JSON.stringify(topInterfaceReport));
  await writeFile(parityDir+'/sphere-top-interface-layers.json',JSON.stringify(topInterfaceReport,null,2)+'\n');
  assert.ok(topInterfaceReport.observed,
    'Zero top and bottom interface layers must remove interface deposition; positive top counts must change real interface paths with unchanged outer walls');


  // Preserve the existing top-only comparison with the bottom count omitted
  // in the restricted adapter and explicit zero in the raw reference.
  const restrictedTopInterfaceCases=[];
  for(const [i,layers] of topInterfaceForwardCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',sparse_infill_density:'20',bridge_speed:'40',
      enable_support:'1',support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      support_base_pattern_spacing:'2.5',support_interface_spacing:'0.5',support_interface_top_layers:String(layers),
      set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0'},1,null,sphereFlowStl);
    await writeFile(parityDir+'/restricted-sphere-top-interface-layers-'+i+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),layers===0?['outer wall','support']:['outer wall','support','support interface']);
    const raw=topInterfaceMeasurements[i];
    assert.ok(raw&&roles&&(layers===0?!Object.hasOwn(raw,'support interface')&&!Object.hasOwn(roles,'support interface'):
      !!raw['support interface']&&!!roles['support interface']),'Expected actual interface presence/absence for top count '+layers);
    restrictedTopInterfaceCases.push({layers,...compareRestrictedSphereFlow(raw,roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_TOP_INTERFACE_LAYERS '+JSON.stringify(restrictedTopInterfaceCases));
  await writeFile(parityDir+'/restricted-sphere-top-interface-layers.json',JSON.stringify({cases:restrictedTopInterfaceCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedTopInterfaceCases.length===4&&restrictedTopInterfaceCases.every(c=>c.matches),
    'Restricted top interface count must match raw API role set, geometry and E/XY in all four cases');

  // Bottom interface witness: a connected C-shaped solid has a broad
  // elevated floor directly below its cantilever. A sphere on the bed
  // cannot establish that supports start on printed material.
  function makeBottomInterfaceFixture(includeFloor=true){
    const axes=[[0,6,34],[0,20],[0,4,16,20]];
    const occupied=([x,y,z])=>x>=0&&x<2&&y===0&&z>=0&&z<3&&(x===0||z===2||(includeFloor&&z===0));
    const vertices=[],faces=[],ids=new Map();
    const id=p=>{
      const key=p.join(',');
      if(!ids.has(key)){vertices.push(p);ids.set(key,vertices.length);}
      return ids.get(key);
    };
    for(let x=0;x<2;x++)for(let z=0;z<3;z++){
      const cell=[x,0,z];
      if(!occupied(cell))continue;
      for(let a=0;a<3;a++)for(const sign of [-1,1]){
        const neighbor=[...cell];neighbor[a]+=sign;
        if(occupied(neighbor))continue;
        const b=(a+1)%3,c=(a+2)%3;
        const quad=[[0,0],[1,0],[1,1],[0,1]].map(([u,v])=>{
          const p=[...cell];p[a]+=sign>0?1:0;p[b]+=u;p[c]+=v;
          return id(p.map((n,i)=>axes[i][n]));
        });
        if(sign<0)quad.reverse();
        faces.push([quad[0],quad[1],quad[2]],[quad[0],quad[2],quad[3]]);
      }
    }
    // Each undirected edge occurs twice with opposite orientation. Verify
    // positive signed volume independently from the occupied cells.
    const edges=new Map();let volume=0;
    for(const face of faces){
      for(let i=0;i<3;i++){
        const a=face[i],b=face[(i+1)%3],key=[a,b].sort((x,y)=>x-y).join(',');
        const edge=edges.get(key)??{n:0,balance:0};edge.n++;edge.balance+=a<b?1:-1;edges.set(key,edge);
      }
      const [a,b,c]=face.map(n=>vertices[n-1]);
      volume+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
    }
    assert.ok([...edges.values()].every(e=>e.n===2&&e.balance===0),'Bottom witness mesh must be closed and oriented');
    assert.ok(Math.abs(volume-(includeFloor?6880:4640))<1e-6,'Support witness mesh volume must equal the analytic solid volume');
    return [...vertices.map(v=>'v '+v.join(' ')),...faces.map(f=>'f '+f.join(' '))].join('\n')+'\n';
  }
  const bottomFixture=objToBinaryStl(makeBottomInterfaceFixture());
  const firstLayerSupportFixture=objToBinaryStl(makeBottomInterfaceFixture(false));
  // Top count is zero in every case, so only a bottom interface can appear.
  // Additionally require actual tagged deposition near the elevated floor
  // (Z=4 mm), rather than relying on an interface label anywhere on the part.
  function bottomInterfaceNearFloor(roles){
    const iface=roles?.['support interface'];
    if(!iface||!Number.isFinite(iface.xy_mm)||iface.xy_mm<=0||
      !Number.isFinite(iface.e_mm)||iface.e_mm<=0)return 0;
    return iface.geometry.filter(g=>{
      const points=g.split('/').map(p=>p.split(',').map(Number));
      return points.length===2&&points.every(p=>p.length===3&&p.every(Number.isFinite)&&p[2]>4000&&p[2]<=7000);
    }).length;
  }
  function bottomInterfaceEffect(cases){
    if(cases.length!==3||cases.some(m=>!m||!m['outer wall']||!m.support))return false;
    const [zero,one,two]=cases;
    if(Object.hasOwn(zero,'support interface')||bottomInterfaceNearFloor(one)<4||bottomInterfaceNearFloor(two)<4)return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(zero),outer(m)).matches)&&
      JSON.stringify(one['support interface'].geometry)!==JSON.stringify(two['support interface'].geometry);
  }
  {
    const role=(z=4500,n=4)=>({xy_mm:10,e_mm:1,geometry:Array.from({length:n},(_,i)=>'0,'+i+','+z+'/1000,'+i+','+z)});
    const zero={'outer wall':role(),support:role()},one={...zero,'support interface':role()};
    const two={...zero,'support interface':role(4750,5)};
    assert.ok(bottomInterfaceEffect([zero,one,two]));
    assert.ok(!bottomInterfaceEffect([one,one,two]));
    assert.ok(!bottomInterfaceEffect([zero,zero,two]));
    assert.ok(!bottomInterfaceEffect([zero,one,one]));
    assert.ok(!bottomInterfaceEffect([zero,one,{...two,'support interface':role(15000)}]));
    assert.ok(!bottomInterfaceEffect([zero,one,{...two,'outer wall':role(5000)}]));
  }
  const sliceBottomInterfaceFixture=(top,bottom,bottomSpacing,basePattern,interfacePattern,bottomZGap=0.2,topZGap=0.2,xyGap,firstGap,firstExpansion=2,normalExpansion,supportType='normal(auto)',supportStyle,branchDiameter,branchAngle,diameterAngle,branchDistance,treeWallCount,organicDiameter,organicDistance,organicAngle,organicPreferredAngle,organicTipDiameter,organicTopRate)=>sliceSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',
      wall_loops:'2',outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20%',bridge_speed:'40',enable_support:'1',support_type:supportType,
      ...(supportStyle===undefined?{}:{support_style:supportStyle}),
      ...(branchDiameter===undefined?{}:{tree_support_branch_diameter:String(branchDiameter)}),
      ...(branchAngle===undefined?{}:{tree_support_branch_angle:String(branchAngle)}),
      ...(diameterAngle===undefined?{}:{tree_support_branch_diameter_angle:String(diameterAngle)}),
      ...(branchDistance===undefined?{}:{tree_support_branch_distance:String(branchDistance)}),
      ...(treeWallCount===undefined?{}:{tree_support_wall_count:String(treeWallCount)}),
      ...(organicDiameter===undefined?{}:{tree_support_branch_diameter_organic:String(organicDiameter)}),
      ...(organicDistance===undefined?{}:{tree_support_branch_distance_organic:String(organicDistance)}),
      ...(organicAngle===undefined?{}:{tree_support_branch_angle_organic:String(organicAngle)}),
      ...(organicPreferredAngle===undefined?{}:{tree_support_angle_slow:String(organicPreferredAngle)}),
      ...(organicTipDiameter===undefined?{}:{tree_support_tip_diameter:String(organicTipDiameter)}),
      ...(organicTopRate===undefined?{}:{tree_support_top_rate:String(organicTopRate)+'%'}),
      support_on_build_plate_only:'0',support_critical_regions_only:'0',support_remove_small_overhang:'0',
      bridge_no_support:'0',support_threshold_angle:'70',support_line_width:'0.42',
      support_speed:'30',support_interface_speed:'30',support_base_pattern_spacing:'2.5',
      support_interface_spacing:'0.5',support_interface_top_layers:String(top),
      support_interface_bottom_layers:String(bottom),...(bottomSpacing===undefined?{}:{support_bottom_interface_spacing:String(bottomSpacing)}),support_bottom_z_distance:String(bottomZGap),
      ...(basePattern===undefined?{}:{support_base_pattern:basePattern}),
      ...(interfacePattern===undefined?{}:{support_interface_pattern:interfacePattern}),
      support_top_z_distance:String(topZGap),...(xyGap===undefined?{}:{support_object_xy_distance:String(xyGap)}),
      ...(normalExpansion===undefined?{}:{support_expansion:String(normalExpansion)}),
       ...(firstGap===undefined?{}:{support_object_first_layer_gap:String(firstGap),initial_layer_print_height:'0.25',raft_first_layer_expansion:String(firstExpansion)}),set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',support_interface_flow_ratio:'1',
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',sparse_infill_flow_ratio:'1',
      internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',
      filament_flow_ratio:['1'],top_solid_infill_flow_ratio:['1'],bottom_solid_infill_flow_ratio:'1',
      brim_type:'no_brim',skirt_loops:'0',ironing_type:'no ironing',
      align_infill_direction_to_model:'0',sparse_infill_rotate_template:'',solid_infill_rotate_template:''},firstGap===undefined?bottomFixture:firstLayerSupportFixture);
  const bottomInterfaceMeasurements=[];
  for(const layers of [0,1,2]){
    const code=await sliceBottomInterfaceFixture(0,layers);
    await writeFile(parityDir+'/on-model-bottom-interface-'+layers+'.gcode',code);
    bottomInterfaceMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const bottomInterfaceReport={fixture:'connected C-solid 34x20x20 mm; elevated floor Z4; roof underside Z16',
    top_layers:0,cases:[0,1,2].map((layers,i)=>{
      const m=bottomInterfaceMeasurements[i];
      return {layers,near_floor_strokes:bottomInterfaceNearFloor(m),roles:m?
        Object.fromEntries(Object.entries(m).map(([k,v])=>[k,{strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null};
    }),observed:bottomInterfaceEffect(bottomInterfaceMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_BOTTOM_INTERFACE_LAYERS '+JSON.stringify(bottomInterfaceReport));
  await writeFile(parityDir+'/on-model-bottom-interface-layers.json',JSON.stringify(bottomInterfaceReport,null,2)+'\n');
  assert.ok(bottomInterfaceReport.observed,
    'With top disabled, bottom counts must change real interface paths above the elevated floor and preserve outer walls');

  // Same C-solid through the actual restricted adapter. Only the fixed
  // unadmitted fixture controls above are injected in CI; both counts must
  // come from validated process settings, never from the fixture injection.
  const sliceRestrictedBottomFixture=(top,bottom,bottomSpacing,basePattern,interfacePattern,bottomZGap,topZGap,xyGap,firstGap,firstExpansion,normalExpansion,supportType,supportStyle,branchDiameter,branchAngle,diameterAngle,branchDistance,treeWallCount,organicDiameter,organicDistance,organicAngle,organicPreferredAngle,organicTipDiameter,organicTopRate)=>sliceRestrictedSolidOverlap('30%',{layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',sparse_infill_density:'20',bridge_speed:'40',
      enable_support:'1',...(supportType===undefined?{}:{support_type:supportType}),...(supportStyle===undefined?{}:{support_style:supportStyle}),...(branchDiameter===undefined?{}:{tree_support_branch_diameter:String(branchDiameter)}),...(branchAngle===undefined?{}:{tree_support_branch_angle:String(branchAngle)}),...(diameterAngle===undefined?{}:{tree_support_branch_diameter_angle:String(diameterAngle)}),...(branchDistance===undefined?{}:{tree_support_branch_distance:String(branchDistance)}),...(treeWallCount===undefined?{}:{tree_support_wall_count:String(treeWallCount)}),...(organicDiameter===undefined?{}:{tree_support_branch_diameter_organic:String(organicDiameter)}),...(organicDistance===undefined?{}:{tree_support_branch_distance_organic:String(organicDistance)}),...(organicAngle===undefined?{}:{tree_support_branch_angle_organic:String(organicAngle)}),...(organicPreferredAngle===undefined?{}:{tree_support_angle_slow:String(organicPreferredAngle)}),...(organicTipDiameter===undefined?{}:{tree_support_tip_diameter:String(organicTipDiameter)}),...(organicTopRate===undefined?{}:{tree_support_top_rate:String(organicTopRate)+"%"}),support_threshold_angle:'70',support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      support_base_pattern_spacing:'2.5',support_interface_spacing:'0.5',support_interface_top_layers:String(top),
      support_interface_bottom_layers:String(bottom),...(bottomSpacing===undefined?{}:{support_bottom_interface_spacing:String(bottomSpacing)}),
      ...(basePattern===undefined?{}:{support_base_pattern:basePattern}),
      ...(interfacePattern===undefined?{}:{support_interface_pattern:interfacePattern}),
      ...(bottomZGap===undefined?{}:{support_bottom_z_distance:String(bottomZGap)}),
      ...(topZGap===undefined?{}:{support_top_z_distance:String(topZGap)}),
      ...(xyGap===undefined?{}:{support_object_xy_distance:String(xyGap)}),
       ...(firstGap===undefined?{}:{support_object_first_layer_gap:String(firstGap),initial_layer_print_height:'0.25'}),
       ...(firstExpansion===undefined?{}:{raft_first_layer_expansion:String(firstExpansion)}),
       ...(normalExpansion===undefined?{}:{support_expansion:String(normalExpansion)}),set_other_flow_ratios:'1',overhang_flow_ratio:'1',support_flow_ratio:'1',
      support_interface_flow_ratio:'1',first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',print_flow_ratio:'1',
      brim_type:'no_brim',skirt_loops:'0'},1,null,firstGap===undefined?bottomFixture:firstLayerSupportFixture,true);
  const restrictedBottomInterfaceCases=[];
  for(const layers of [0,1,2]){
    const code=await sliceRestrictedBottomFixture(0,layers);
    await writeFile(parityDir+'/restricted-on-model-bottom-interface-'+layers+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),layers===0?['outer wall','support']:['outer wall','support','support interface']);
    const raw=bottomInterfaceMeasurements[layers];
    assert.ok(raw&&roles&&(layers===0?!Object.hasOwn(raw,'support interface')&&!Object.hasOwn(roles,'support interface'):
      bottomInterfaceNearFloor(raw)>=4&&bottomInterfaceNearFloor(roles)>=4),'Expected actual bottom interface presence/absence for count '+layers);
    restrictedBottomInterfaceCases.push({layers,...compareRestrictedSphereFlow(raw,roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_BOTTOM_INTERFACE_LAYERS '+JSON.stringify(restrictedBottomInterfaceCases));
  await writeFile(parityDir+'/restricted-on-model-bottom-interface-layers.json',JSON.stringify({cases:restrictedBottomInterfaceCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBottomInterfaceCases.length===3&&restrictedBottomInterfaceCases.every(c=>c.matches),
    'Restricted bottom interface count must match raw API role set, geometry and E/XY in all three cases');

  // The upstream -1 sentinel resolves to the current top count, not a
  // constant. Keep the raw native JSON witness as an independent oracle.
  function sameAsTopBottomEffect(top,explicit,sentinel){
    if(!explicit||!sentinel||!explicit.support||!sentinel.support||
      !explicit['outer wall']||!sentinel['outer wall'])return false;
    const haveExpectedInterface=m=>top===0?!Object.hasOwn(m,'support interface'):
      bottomInterfaceNearFloor(m)>=4;
    return haveExpectedInterface(explicit)&&haveExpectedInterface(sentinel)&&
      compareRestrictedSphereFlow(explicit,sentinel).matches;
  }
  {
    const role=(z=4500,n=4)=>({xy_mm:10,e_mm:1,geometry:Array.from({length:n},(_,i)=>'0,'+i+','+z+'/1000,'+i+','+z)});
    const zero={'outer wall':role(),support:role()};
    const positive={...zero,'support interface':role()};
    assert.ok(sameAsTopBottomEffect(0,zero,zero));
    assert.ok(sameAsTopBottomEffect(2,positive,positive));
    assert.ok(!sameAsTopBottomEffect(0,positive,positive));
    assert.ok(!sameAsTopBottomEffect(2,zero,zero));
    assert.ok(!sameAsTopBottomEffect(2,positive,zero));
    assert.ok(!sameAsTopBottomEffect(2,positive,{...positive,'support interface':role(4600)}));
    assert.ok(!sameAsTopBottomEffect(2,positive,{...positive,'support interface':{...role(),e_mm:2}}));
  }
  const sameAsTopCases=[], restrictedSameAsTopCases=[];
  for(const top of [0,1,2,3]){
    const measurements=[];
    for(const bottom of [top,-1]){
      // Reuse the already measured explicit zero/zero fixture.
      if(top===0&&bottom===0){measurements.push(bottomInterfaceMeasurements[0]);continue;}
      const code=await sliceBottomInterfaceFixture(top,bottom);
      await writeFile(parityDir+'/on-model-bottom-same-as-top-'+top+'-'+bottom+'.gcode',code);
      measurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
    }
    const [explicit,sentinel]=measurements;
    sameAsTopCases.push({top_layers:top,explicit_bottom:top,sentinel_bottom:-1,
      explicit_near_floor:bottomInterfaceNearFloor(explicit),
      sentinel_near_floor:bottomInterfaceNearFloor(sentinel),
      comparison:explicit&&sentinel?compareRestrictedSphereFlow(explicit,sentinel):null,
      matches:sameAsTopBottomEffect(top,explicit,sentinel)});
    // Compare the actual restricted adapter against the raw sentinel, not just
    // against itself; explicit three gets its own comparison.
    for(const bottom of top===3?[-1,3]:[-1]){
      const code=await sliceRestrictedBottomFixture(top,bottom);
      await writeFile(parityDir+'/restricted-on-model-bottom-same-as-top-'+top+'-'+bottom+'.gcode',code);
      const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
      const raw=bottom===-1?sentinel:explicit;
      restrictedSameAsTopCases.push({top_layers:top,bottom_layers:bottom,
        near_floor:bottomInterfaceNearFloor(roles),comparison:compareRestrictedSphereFlow(raw,roles),
        matches:sameAsTopBottomEffect(top,raw,roles)});
    }
  }
  const sameAsTopReport={cases:sameAsTopCases,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_BOTTOM_SAME_AS_TOP '+JSON.stringify(sameAsTopReport));
  await writeFile(parityDir+'/on-model-bottom-same-as-top.json',JSON.stringify(sameAsTopReport,null,2)+'\n');
  assert.ok(sameAsTopCases.length===4&&sameAsTopCases.every(c=>c.matches),
    'Raw bottom -1 must match explicit current top count, including zero and real on-model interfaces');
  console.log('WASM_RESTRICTED_SUPPORT_BOTTOM_SAME_AS_TOP '+JSON.stringify(restrictedSameAsTopCases));
  await writeFile(parityDir+'/restricted-on-model-bottom-same-as-top.json',JSON.stringify({cases:restrictedSameAsTopCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSameAsTopCases.length===5&&restrictedSameAsTopCases.every(c=>c.matches),
    'Restricted bottom -1 and explicit three must match the raw native API');

  // Raw bottom spacing witness and independent restricted adapter comparison.
  // Keep top disabled to isolate bottom contact deposition.
  function bottomSpacingEffect(cases){
    if(cases.length!==4||cases.some(m=>!m||!m['outer wall']||!m.support||
      bottomInterfaceNearFloor(m)<4))return false;
    const [solid,dense,baseline,sparse]=cases;
    const iface=m=>m['support interface'];
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(baseline),outer(m)).matches)&&
      iface(solid).xy_mm>iface(sparse).xy_mm+0.01&&
      iface(dense).xy_mm>iface(sparse).xy_mm+0.01&&
      JSON.stringify(iface(solid).geometry)!==JSON.stringify(iface(sparse).geometry)&&
      JSON.stringify(iface(dense).geometry)!==JSON.stringify(iface(sparse).geometry);
  }
  {
    const role=(n=4,z=4500)=>({xy_mm:n*10,e_mm:n,geometry:Array.from({length:n},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const base={'outer wall':role(),support:role()};
    const withInterface=(n,z)=>({...base,'support interface':role(n,z)});
    const solid=withInterface(12),dense=withInterface(9),baseline=withInterface(6),sparse=withInterface(4);
    assert.ok(bottomSpacingEffect([solid,dense,baseline,sparse]));
    assert.ok(!bottomSpacingEffect([sparse,dense,baseline,sparse]));
    assert.ok(!bottomSpacingEffect([solid,sparse,baseline,sparse]));
    assert.ok(!bottomSpacingEffect([solid,dense,base,sparse]));
    assert.ok(!bottomSpacingEffect([solid,dense,baseline,withInterface(4,15000)]));
    assert.ok(!bottomSpacingEffect([solid,dense,baseline,{...sparse,'outer wall':role(4,5000)}]));
    assert.ok(!bottomSpacingEffect([solid,dense,baseline,{...sparse,'outer wall':{...role(),e_mm:8}}]));
    assert.ok(!bottomSpacingEffect([solid,dense,baseline,{...sparse,'support interface':{...role(),xy_mm:NaN}}]));
  }
  const bottomSpacingValues=[0,0.2,0.5,0.8],bottomSpacingMeasurements=[];
  for(const spacing of bottomSpacingValues){
    const code=await sliceBottomInterfaceFixture(0,2,spacing);
    await writeFile(parityDir+'/on-model-bottom-spacing-'+spacing+'.gcode',code);
    bottomSpacingMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const bottomSpacingReport={top_layers:0,bottom_layers:2,top_spacing_mm:0.5,
    cases:bottomSpacingValues.map((spacing,i)=>{
      const m=bottomSpacingMeasurements[i];
      return {spacing_mm:spacing,near_floor_strokes:bottomInterfaceNearFloor(m),roles:m?
        Object.fromEntries(Object.entries(m).map(([k,v])=>[k,{strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null};
    }),observed:bottomSpacingEffect(bottomSpacingMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_SUPPORT_BOTTOM_INTERFACE_SPACING '+JSON.stringify(bottomSpacingReport));
  await writeFile(parityDir+'/on-model-bottom-spacing.json',JSON.stringify(bottomSpacingReport,null,2)+'\n');
  assert.ok(bottomSpacingReport.observed,
    'With top disabled, smaller bottom interface spacing must change actual interface deposition above the floor and preserve outer walls');

  const restrictedBottomSpacingCases=[];
  for(const [i,spacing] of bottomSpacingValues.entries()){
    const code=await sliceRestrictedBottomFixture(0,2,spacing);
    await writeFile(parityDir+'/restricted-on-model-bottom-spacing-'+spacing+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    assert.ok(roles&&bottomInterfaceNearFloor(roles)>=4,'Expected actual on-model interface for spacing '+spacing);
    restrictedBottomSpacingCases.push({spacing_mm:spacing,near_floor_strokes:bottomInterfaceNearFloor(roles),
      ...compareRestrictedSphereFlow(bottomSpacingMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_SUPPORT_BOTTOM_INTERFACE_SPACING '+JSON.stringify(restrictedBottomSpacingCases));
  await writeFile(parityDir+'/restricted-on-model-bottom-spacing.json',JSON.stringify({cases:restrictedBottomSpacingCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBottomSpacingCases.length===4&&restrictedBottomSpacingCases.every(c=>c.matches),
    'Restricted bottom spacing must match raw native API role set, geometry and E/XY in all four cases');

  // Raw normal-support base-pattern reference for restricted forwarding.
  // Disable both interfaces so only the base pattern is under test.
  function basePatternEffect(cases){
    if(cases.length!==3||cases.some(m=>!m||!m['outer wall']||!m.support||
      Object.hasOwn(m,'support interface')||
      !Number.isFinite(m.support.xy_mm)||m.support.xy_mm<=0||
      !Number.isFinite(m.support.e_mm)||m.support.e_mm<=0||m.support.geometry.length<4))return false;
    const [automatic,rectilinear,honeycomb]=cases;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(automatic),outer(m)).matches)&&
      compareRestrictedSphereFlow({support:automatic.support},{support:rectilinear.support}).matches&&
      JSON.stringify(rectilinear.support.geometry)!==JSON.stringify(honeycomb.support.geometry);
  }
  {
    const role=(z=4500)=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const a={'outer wall':role(),support:role()},b={...a,support:role(4750)};
    assert.ok(basePatternEffect([a,a,b]));
    assert.ok(!basePatternEffect([a,a,a]));
    assert.ok(!basePatternEffect([a,b,b]));
    assert.ok(!basePatternEffect([a,a,{...b,'outer wall':role(5000)}]));
    assert.ok(!basePatternEffect([a,a,{...b,'support interface':role()}]));
    assert.ok(!basePatternEffect([a,a,{...b,support:{...b.support,e_mm:0}}]));
    assert.ok(!basePatternEffect([a,a,null]));
  }
  const basePatternValues=['default','rectilinear','honeycomb'],basePatternMeasurements=[];
  for(const pattern of basePatternValues){
    const code=await sliceBottomInterfaceFixture(0,0,undefined,pattern);
    await writeFile(parityDir+'/normal-support-base-pattern-'+pattern+'.gcode',code);
    basePatternMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const basePatternReport={fixture:'elevated C-solid; normal(auto); both interfaces zero',
    cases:basePatternValues.map((pattern,i)=>{
      const m=basePatternMeasurements[i];
      return {pattern,roles:m?Object.fromEntries(Object.entries(m).map(([k,v])=>
        [k,{strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null};
    }),observed:basePatternEffect(basePatternMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_BASE_PATTERN '+JSON.stringify(basePatternReport));
  await writeFile(parityDir+'/normal-support-base-pattern.json',JSON.stringify(basePatternReport,null,2)+'\n');
  assert.ok(basePatternReport.observed,
    'Normal support default must match rectilinear; honeycomb must change real base paths while preserving outer walls');

  const restrictedBasePatternCases=[];
  for(const [i,pattern] of basePatternValues.entries()){
    const code=await sliceRestrictedBottomFixture(0,0,undefined,pattern);
    await writeFile(parityDir+'/restricted-normal-support-base-pattern-'+pattern+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    assert.ok(roles&&roles.support&&roles.support.geometry.length>=4&&!Object.hasOwn(roles,'support interface'),
      'Expected real base support only for '+pattern);
    restrictedBasePatternCases.push({pattern,...compareRestrictedSphereFlow(basePatternMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_BASE_PATTERN '+JSON.stringify(restrictedBasePatternCases));
  await writeFile(parityDir+'/restricted-normal-support-base-pattern.json',JSON.stringify({cases:restrictedBasePatternCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBasePatternCases.length===3&&restrictedBasePatternCases.every(c=>c.matches),
    'Restricted normal support patterns must match raw native API role set, geometry and E/XY');

  // Independent raw interface-pattern reference for restricted forwarding.
  // Positive bottom Z gap and top=0 isolate the non-soluble on-model contact.
  function interfacePatternEffect(cases){
    if(cases.length!==3||cases.some(m=>!m||!m['outer wall']||!m.support||
      !Number.isFinite(m.support.xy_mm)||m.support.xy_mm<=0||
      !Number.isFinite(m.support.e_mm)||m.support.e_mm<=0||
      m.support.geometry.length<4||bottomInterfaceNearFloor(m)<4))return false;
    const [automatic,rectilinear,concentric]=cases;
    const outer=m=>({'outer wall':m['outer wall']});
    const contact=m=>({'support interface':m['support interface']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(automatic),outer(m)).matches)&&
      compareRestrictedSphereFlow(contact(automatic),contact(rectilinear)).matches&&
      JSON.stringify(rectilinear['support interface'].geometry)!==JSON.stringify(concentric['support interface'].geometry);
  }
  {
    const role=(z=4500)=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const a={'outer wall':role(),support:role(),'support interface':role()};
    const c={...a,'support interface':role(4750)};
    assert.ok(interfacePatternEffect([a,a,c]));
    assert.ok(!interfacePatternEffect([a,a,a]));
    assert.ok(!interfacePatternEffect([a,c,c]));
    assert.ok(!interfacePatternEffect([a,a,{...c,'outer wall':role(5000)}]));
    assert.ok(!interfacePatternEffect([a,a,{'outer wall':role(),support:role()}]));
    assert.ok(!interfacePatternEffect([a,a,{...c,'support interface':role(15000)}]));
    assert.ok(!interfacePatternEffect([a,a,{...c,'support interface':{...role(4750),e_mm:0}}]));
    assert.ok(!interfacePatternEffect([a,{...a,'support interface':{...role(),e_mm:2}},c]));
    assert.ok(!interfacePatternEffect([a,a,null]));
  }
  const interfacePatternValues=['auto','rectilinear','concentric'],interfacePatternMeasurements=[];
  for(const pattern of interfacePatternValues){
    const code=await sliceBottomInterfaceFixture(0,2,0.5,'rectilinear',pattern);
    await writeFile(parityDir+'/normal-support-interface-pattern-'+pattern+'.gcode',code);
    interfacePatternMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const interfacePatternReport={fixture:'elevated C-solid; normal(auto); top=0, bottom=2; bottom Z gap=0.2 mm; base rectilinear',
    cases:interfacePatternValues.map((pattern,i)=>{
      const m=interfacePatternMeasurements[i];
      return {pattern,near_floor_strokes:bottomInterfaceNearFloor(m),roles:m?Object.fromEntries(Object.entries(m).map(([k,v])=>
        [k,{strokes:v.geometry.length,xy_mm:v.xy_mm,e_mm:v.e_mm}])):null};
    }),observed:interfacePatternEffect(interfacePatternMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_INTERFACE_PATTERN '+JSON.stringify(interfacePatternReport));
  await writeFile(parityDir+'/normal-support-interface-pattern.json',JSON.stringify(interfacePatternReport,null,2)+'\n');
  assert.ok(interfacePatternReport.observed,
    'Positive-gap auto must match rectilinear contact; concentric must change real on-model interface paths while preserving outer walls');

  const restrictedInterfacePatternCases=[],restrictedInterfacePatternMeasurements=[];
  for(const [i,pattern] of interfacePatternValues.entries()){
    const code=await sliceRestrictedBottomFixture(0,2,0.5,'rectilinear',pattern);
    await writeFile(parityDir+'/restricted-normal-support-interface-pattern-'+pattern+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    assert.ok(roles&&bottomInterfaceNearFloor(roles)>=4,'Expected actual on-model contact for '+pattern);
    restrictedInterfacePatternMeasurements.push(roles);
    restrictedInterfacePatternCases.push({pattern,near_floor_strokes:bottomInterfaceNearFloor(roles),
      ...compareRestrictedSphereFlow(interfacePatternMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_INTERFACE_PATTERN '+JSON.stringify(restrictedInterfacePatternCases));
  await writeFile(parityDir+'/restricted-normal-support-interface-pattern.json',JSON.stringify({cases:restrictedInterfacePatternCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedInterfacePatternCases.length===3&&restrictedInterfacePatternCases.every(c=>c.matches)&&
    interfacePatternEffect(restrictedInterfacePatternMeasurements),
    'Restricted interface tokens must match independent raw native roles, geometry and E/XY and preserve the observed pattern effect');

  // Independent raw positive bottom Z gap witness. Fixed positive top gap
  // avoids Orca's special zero-top-gap override of bottom contact.
  // Measure actual deposition Z, not a serialized config value.
  function bottomContactZ(roles){
    if(bottomInterfaceNearFloor(roles)<4)return null;
    const z=[];
    for(const g of roles['support interface'].geometry){
      const p=g.split('/').map(v=>v.split(',').map(Number));
      if(p.length!==2||p.some(v=>v.length!==3||!v.every(Number.isFinite)))return null;
      if(p[0][2]===p[1][2]&&p[0][2]>4000&&p[0][2]<=7000)z.push(p[0][2]);
    }
    return z.length>=4?{first_z_um:Math.min(...z),last_z_um:Math.max(...z),strokes:z.length}:null;
  }
  function bottomZGapEffect(cases){
    if(cases.length!==3||cases.some(m=>!m||!m['outer wall']||!m.support||
      !(m.support.xy_mm>0)||!(m.support.e_mm>0)))return false;
    const contacts=cases.map(bottomContactZ);
    if(contacts.some(c=>!c))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    // Layer scheduling/quantization may alter the magnitude; require
    // increasing measured deposition height, not exact requested gap.
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[0]),outer(m)).matches)&&
      contacts[1].first_z_um>contacts[0].first_z_um+50&&
      contacts[2].first_z_um>contacts[1].first_z_um+50;
  }
  {
    const role=z=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const model=z=>({'outer wall':role(4000),support:role(8000),'support interface':role(z)});
    const a=model(4500),b=model(4750),c=model(5000);
    assert.ok(bottomZGapEffect([a,b,c]));
    assert.ok(!bottomZGapEffect([a,a,c]));
    assert.ok(!bottomZGapEffect([a,c,b]));
    assert.ok(!bottomZGapEffect([a,b,model(15000)]));
    assert.ok(!bottomZGapEffect([a,b,{...c,'outer wall':role(4250)}]));
    assert.ok(!bottomZGapEffect([a,b,{...c,'support interface':{...role(5000),e_mm:0}}]));
    assert.ok(!bottomZGapEffect([a,b,null]));
    assert.equal(bottomContactZ({...a,'support interface':{...role(4500),geometry:[...role(4500).geometry,'bad']}}),null);
  }
  const bottomZGapValues=[0.2,0.5,0.8],bottomZGapMeasurements=[interfacePatternMeasurements[1]];
  for(const gap of bottomZGapValues.slice(1)){
    const code=await sliceBottomInterfaceFixture(0,2,0.5,'rectilinear','rectilinear',gap);
    await writeFile(parityDir+'/normal-support-bottom-z-gap-'+gap+'.gcode',code);
    bottomZGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const bottomZGapReport={fixture:'elevated C-solid; normal(auto); top=0, bottom=2; top Z gap=0.2 mm; fixed rectilinear contact',
    cases:bottomZGapValues.map((gap,i)=>({requested_gap_mm:gap,contact:bottomContactZ(bottomZGapMeasurements[i])})),
    observed:bottomZGapEffect(bottomZGapMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_BOTTOM_Z_GAP '+JSON.stringify(bottomZGapReport));
  await writeFile(parityDir+'/normal-support-bottom-z-gap.json',JSON.stringify(bottomZGapReport,null,2)+'\n');
  assert.ok(bottomZGapReport.observed,
    'Increasing positive bottom Z distance must raise actual on-model interface deposition while preserving outer wall geometry/E per XY');

  const restrictedBottomZGapCases=[],restrictedBottomZGapMeasurements=[];
  for(const [i,gap] of bottomZGapValues.entries()){
    const code=await sliceRestrictedBottomFixture(0,2,0.5,'rectilinear','rectilinear',gap);
    await writeFile(parityDir+'/restricted-normal-support-bottom-z-gap-'+gap+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    assert.ok(roles&&bottomContactZ(roles),'Expected actual on-model contact for bottom gap '+gap);
    restrictedBottomZGapMeasurements.push(roles);
    restrictedBottomZGapCases.push({gap_mm:gap,contact:bottomContactZ(roles),
      ...compareRestrictedSphereFlow(bottomZGapMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_BOTTOM_Z_GAP '+JSON.stringify(restrictedBottomZGapCases));
  await writeFile(parityDir+'/restricted-normal-support-bottom-z-gap.json',JSON.stringify({cases:restrictedBottomZGapCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedBottomZGapCases.length===3&&restrictedBottomZGapCases.every(c=>c.matches)&&
    bottomZGapEffect(restrictedBottomZGapMeasurements),
    'Restricted bottom Z gaps must match independent raw native role geometry/E per XY and preserve the contact Z response');

  // Independent raw positive top Z gap witness: isolate roof contact by disabling
  // the bottom interface. The roof underside of the closed C-solid is Z16.
  function topContactZ(roles){
    const iface=roles?.['support interface'];
    if(!iface||!Array.isArray(iface.geometry)||!Number.isFinite(iface.xy_mm)||iface.xy_mm<=0||
      !Number.isFinite(iface.e_mm)||iface.e_mm<=0)return null;
    const z=[];
    for(const g of iface.geometry){
      const p=g.split('/').map(v=>v.split(',').map(Number));
      if(p.length!==2||p.some(v=>v.length!==3||!v.every(Number.isFinite)))return null;
      if(p[0][2]===p[1][2]&&p[0][2]>=12000&&p[0][2]<16000&&
        (p[0][0]!==p[1][0]||p[0][1]!==p[1][1]))z.push(p[0][2]);
    }
    return z.length>=4?{first_z_um:Math.min(...z),last_z_um:Math.max(...z),strokes:z.length}:null;
  }
  function topZGapEffect(cases){
    if(cases.length!==3||cases.some(m=>!m||!m['outer wall']||!m.support||
      !(m.support.xy_mm>0)||!(m.support.e_mm>0)))return false;
    const contacts=cases.map(topContactZ);
    if(contacts.some(c=>!c))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[0]),outer(m)).matches)&&
      contacts[0].last_z_um>contacts[1].last_z_um+50&&
      contacts[1].last_z_um>contacts[2].last_z_um+50;
  }
  {
    const role=z=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const model=z=>({'outer wall':role(16000),support:role(8000),'support interface':role(z)});
    const a=model(15800),b=model(15500),c=model(15200);
    assert.ok(topZGapEffect([a,b,c]));
    assert.ok(!topZGapEffect([a,a,c]));
    assert.ok(!topZGapEffect([a,c,b]));
    assert.ok(!topZGapEffect([a,b,model(4500)]));
    assert.ok(!topZGapEffect([a,b,{...c,'outer wall':role(16250)}]));
    assert.ok(!topZGapEffect([a,b,{...c,'support interface':{...role(15200),e_mm:0}}]));
    assert.ok(!topZGapEffect([a,b,null]));
    assert.equal(topContactZ(model(16000)),null);
    assert.equal(topContactZ({...a,'support interface':{...role(15800),geometry:[...role(15800).geometry,'bad']}}),null);
  }
  const topZGapValues=[0.2,0.5,0.8],topZGapMeasurements=[];
  for(const gap of topZGapValues){
    const code=await sliceBottomInterfaceFixture(2,0,0.5,'rectilinear','rectilinear',0.2,gap);
    await writeFile(parityDir+'/normal-support-top-z-gap-'+gap+'.gcode',code);
    topZGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const topZGapReport={fixture:'elevated C-solid; normal(auto); top=2, bottom=0; bottom Z gap=0.2 mm; fixed rectilinear contact',
    cases:topZGapValues.map((gap,i)=>({requested_gap_mm:gap,contact:topContactZ(topZGapMeasurements[i])})),
    observed:topZGapEffect(topZGapMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_TOP_Z_GAP '+JSON.stringify(topZGapReport));
  await writeFile(parityDir+'/normal-support-top-z-gap.json',JSON.stringify(topZGapReport,null,2)+'\n');
  assert.ok(topZGapReport.observed,
    'Increasing positive top Z distance must lower actual near-roof interface deposition while preserving outer wall geometry/E per XY');

  const restrictedTopZGapCases=[],restrictedTopZGapMeasurements=[];
  for(const [i,gap] of topZGapValues.entries()){
    const code=await sliceRestrictedBottomFixture(2,0,0.5,'rectilinear','rectilinear',0.2,gap);
    await writeFile(parityDir+'/restricted-normal-support-top-z-gap-'+gap+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    assert.ok(roles&&topContactZ(roles),'Expected actual roof contact for top gap '+gap);
    restrictedTopZGapMeasurements.push(roles);
    restrictedTopZGapCases.push({gap_mm:gap,contact:topContactZ(roles),
      ...compareRestrictedSphereFlow(topZGapMeasurements[i],roles)});
  }
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_TOP_Z_GAP '+JSON.stringify(restrictedTopZGapCases));
  await writeFile(parityDir+'/restricted-normal-support-top-z-gap.json',JSON.stringify({cases:restrictedTopZGapCases,
    native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedTopZGapCases.length===3&&restrictedTopZGapCases.every(c=>c.matches)&&
    topZGapEffect(restrictedTopZGapMeasurements),
    'Restricted top Z gaps must match independent raw native role geometry/E per XY and preserve the roof Z response');

  // Raw-only zero-gap witness: Slicing.cpp makes a positive bottom
  // distance ineffective when top Z is zero and bottom interface exists.
  // Keep top interface count zero to isolate the elevated-floor contact.
  function zeroBottomContactEffect(positive,explicitZero,zeroTopA,zeroTopB){
    const contacts=[positive,explicitZero,zeroTopA,zeroTopB].map(bottomContactZ);
    if(contacts.some(c=>!c))return false;
    const [p,z,a,b]=contacts;
    if(!(p.first_z_um>z.first_z_um+50&&p.first_z_um>a.first_z_um+50&&
      a.first_z_um===b.first_z_um&&a.last_z_um===b.last_z_um&&a.strokes===b.strokes))return false;
    // Compare complete measured roles only within the same zero-top regime;
    // zero contact may intentionally change object extrusion/bridge roles.
    return compareRestrictedSphereFlow(zeroTopA,zeroTopB).matches;
  }
  {
    const role=z=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/10000,'+i+','+z)});
    const model=z=>({'outer wall':role(4000),support:role(8000),'support interface':role(z)});
    const p=model(4800),z=model(4200),a=model(4250),b=model(4250);
    assert.ok(zeroBottomContactEffect(p,z,a,b));
    assert.ok(!zeroBottomContactEffect(p,p,a,b));
    assert.ok(!zeroBottomContactEffect(p,z,p,p));
    assert.ok(!zeroBottomContactEffect(p,z,a,model(4350)));
    assert.ok(!zeroBottomContactEffect(p,z,a,{...b,'outer wall':role(4250)}));
    assert.ok(!zeroBottomContactEffect(p,z,a,{'outer wall':role(4000),support:role(8000)}));
    assert.ok(!zeroBottomContactEffect(p,z,a,{...b,'support interface':{...role(4250),e_mm:0}}));
  }
  const zeroBottomCases=[{top:0.2,bottom:0},{top:0,bottom:0.2},{top:0,bottom:0.8}];
  const zeroBottomMeasurements=[];
  for(const c of zeroBottomCases){
    const code=await sliceBottomInterfaceFixture(0,2,0.5,'rectilinear','rectilinear',c.bottom,c.top);
    await writeFile(parityDir+'/normal-support-zero-contact-'+c.top+'-'+c.bottom+'.gcode',code);
    zeroBottomMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']));
  }
  const zeroBottomReport={
    fixture:'elevated C-solid; normal(auto); top layers=0, bottom layers=2; rectilinear contact',
    positive_control:{top:0.2,bottom:0.2,contact:bottomContactZ(bottomZGapMeasurements[0])},
    cases:zeroBottomCases.map((c,i)=>({...c,contact:bottomContactZ(zeroBottomMeasurements[i])})),
    observed:zeroBottomContactEffect(bottomZGapMeasurements[0],...zeroBottomMeasurements),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_ZERO_BOTTOM_CONTACT '+JSON.stringify(zeroBottomReport));
  await writeFile(parityDir+'/normal-support-zero-bottom-contact.json',JSON.stringify(zeroBottomReport,null,2)+'\n');
  assert.ok(zeroBottomReport.observed,
    'Zero bottom or zero top gap must lower on-model deposition; zero top must mask positive bottom gap with interface layers');

  // Explicit zero must survive the actual restricted adapter without fixture
  // injection or rewriting the other gap. Compare each raw case separately:
  // explicit bottom-zero and zero-top need not share identical deposition Z.
  const restrictedZeroBottomCases=[],restrictedZeroBottomMeasurements=[];
  for(const [i,c] of zeroBottomCases.entries()){
    const code=await sliceRestrictedBottomFixture(0,2,0.5,'rectilinear','rectilinear',c.bottom,c.top);
    await writeFile(parityDir+'/restricted-normal-support-zero-contact-'+c.top+'-'+c.bottom+'.gcode',code);
    const roles=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support','support interface']);
    const contact=bottomContactZ(roles),rawContact=bottomContactZ(zeroBottomMeasurements[i]);
    assert.ok(contact&&rawContact,'Expected actual on-model deposition in both zero-contact paths');
    restrictedZeroBottomMeasurements.push(roles);
    restrictedZeroBottomCases.push({...c,contact,raw_contact:rawContact,
      contact_matches:contact.first_z_um===rawContact.first_z_um&&contact.last_z_um===rawContact.last_z_um&&contact.strokes===rawContact.strokes,
      ...compareRestrictedSphereFlow(zeroBottomMeasurements[i],roles)});
  }
  const restrictedZeroBottomReport={cases:restrictedZeroBottomCases,
    observed:zeroBottomContactEffect(restrictedBottomZGapMeasurements[0],...restrictedZeroBottomMeasurements),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_ZERO_BOTTOM_CONTACT '+JSON.stringify(restrictedZeroBottomReport));
  await writeFile(parityDir+'/restricted-normal-support-zero-bottom-contact.json',JSON.stringify(restrictedZeroBottomReport,null,2)+'\n');
  assert.ok(restrictedZeroBottomCases.length===3&&restrictedZeroBottomCases.every(c=>c.matches&&c.contact_matches)&&restrictedZeroBottomReport.observed,
    'Restricted zero-contact cases must match each direct raw case and preserve the asymmetric bottom-contact response');


  // With no top interface layers, upstream chooses the contact pattern from
  // zero_gap_interface_bottom. A zero top gap with positive bottom gap is
  // sufficient. Reuse the independently sliced rectilinear zero-top control.
  function zeroContactPatternEffect(automatic,rectilinear,concentric){
    const cases=[automatic,rectilinear,concentric];
    if(cases.some(m=>!bottomContactZ(m)||!m['outer wall']||!m.support||
      !Number.isFinite(m.support.xy_mm)||m.support.xy_mm<=0||
      !Number.isFinite(m.support.e_mm)||m.support.e_mm<=0||
      !Array.isArray(m.support.geometry)||m.support.geometry.length<4))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(automatic),outer(m)).matches)&&
      compareRestrictedSphereFlow(automatic,concentric).matches&&
      JSON.stringify(rectilinear['support interface'].geometry)!==JSON.stringify(concentric['support interface'].geometry);
  }
  {
    const role=(z=4200,dx=10000)=>({xy_mm:10,e_mm:1,geometry:Array.from({length:4},(_,i)=>
      '0,'+i+','+z+'/'+dx+','+i+','+z)});
    const a={'outer wall':role(4000),support:role(8000),'support interface':role()};
    const r={...a,'support interface':role(4200,9000)};
    assert.ok(zeroContactPatternEffect(a,r,a));
    assert.ok(!zeroContactPatternEffect(a,a,a));
    assert.ok(!zeroContactPatternEffect(a,a,r));
    assert.ok(!zeroContactPatternEffect(a,r,{...a,'support interface':role(15000)}));
    assert.ok(!zeroContactPatternEffect(a,r,{...a,'support interface':{...role(),e_mm:0}}));
    assert.ok(!zeroContactPatternEffect(a,r,{...a,'outer wall':role(4000,9000)}));
    assert.ok(!zeroContactPatternEffect(a,r,{...a,support:role(8000,9000)}));
    assert.ok(!zeroContactPatternEffect(a,r,{...a,'support interface':{...role(),e_mm:2}}));
    assert.ok(!zeroContactPatternEffect(a,r,null));
  }
  const zeroPatternValues=['auto','concentric'],zeroPatternRaw=[],zeroPatternRestricted=[];
  for(const pattern of zeroPatternValues){
    const raw=await sliceBottomInterfaceFixture(0,2,0.5,'rectilinear',pattern,0.2,0);
    const restricted=await sliceRestrictedBottomFixture(0,2,0.5,'rectilinear',pattern,0.2,0);
    await writeFile(parityDir+'/normal-support-zero-contact-pattern-'+pattern+'.gcode',raw);
    await writeFile(parityDir+'/restricted-normal-support-zero-contact-pattern-'+pattern+'.gcode',restricted);
    zeroPatternRaw.push(measureGapFlow(parseGcodeToolpaths(raw),['outer wall','support','support interface']));
    zeroPatternRestricted.push(measureGapFlow(parseGcodeToolpaths(restricted),['outer wall','support','support interface']));
  }
  const zeroPatternCases=zeroPatternValues.map((pattern,i)=>({pattern,
    raw_contact:bottomContactZ(zeroPatternRaw[i]),restricted_contact:bottomContactZ(zeroPatternRestricted[i]),
    ...compareRestrictedSphereFlow(zeroPatternRaw[i],zeroPatternRestricted[i])}));
  const zeroPatternReport={
    fixture:'elevated C-solid; normal(auto); top layers=0, bottom layers=2; top Z gap=0, bottom Z gap=0.2 mm',
    rectilinear_control:bottomContactZ(zeroBottomMeasurements[1]),
    cases:zeroPatternCases,
    raw_observed:zeroContactPatternEffect(zeroPatternRaw[0],zeroBottomMeasurements[1],zeroPatternRaw[1]),
    restricted_observed:zeroContactPatternEffect(zeroPatternRestricted[0],restrictedZeroBottomMeasurements[1],zeroPatternRestricted[1]),
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_ZERO_CONTACT_PATTERN '+JSON.stringify(zeroPatternReport));
  await writeFile(parityDir+'/normal-support-zero-contact-pattern.json',JSON.stringify(zeroPatternReport,null,2)+'\n');
  assert.ok(zeroPatternCases.every(c=>c.raw_contact&&c.restricted_contact&&c.matches)&&
    zeroPatternReport.raw_observed&&zeroPatternReport.restricted_observed,
    'At zero bottom contact, auto must match concentric, differ from rectilinear and survive restricted forwarding');


  // Raw normal-support XY separation witness. The C-solid has only its
  // vertical web at mid-height (Z7–13 mm). Measure the facing outer-wall
  // and support centerline envelope within the central half of the web Y
  // span; clip segments to that strip instead of dropping crossing strokes.
  function midWebSupportClearance(roles,{zMin=7000,zMax=13000,minLevels=2}={}){
    const collect=role=>{
      if(!role||!Array.isArray(role.geometry)||!(role.xy_mm>0)||!(role.e_mm>0)||
        !Number.isFinite(role.xy_mm)||!Number.isFinite(role.e_mm))return null;
      const segments=[];
      for(const g of role.geometry){
        const p=g.split('/').map(v=>v.split(',').map(Number));
        if(p.length!==2||p.some(v=>v.length!==3||!v.every(Number.isFinite)))return null;
        if(p[0][2]===p[1][2]&&p[0][2]>=zMin&&p[0][2]<=zMax&&
          (p[0][0]!==p[1][0]||p[0][1]!==p[1][1]))segments.push(p);
      }
      return segments.length>=4?segments:null;
    };
    const wall=collect(roles?.['outer wall']),support=collect(roles?.support);
    if(!wall||!support)return null;
    let right=-Infinity,yMin=Infinity,yMax=-Infinity;
    for(const pair of wall)for(const [x,y] of pair){
      right=Math.max(right,x);yMin=Math.min(yMin,y);yMax=Math.max(yMax,y);
    }
    if(!(yMax-yMin>1000))return null;
    const lo=yMin+(yMax-yMin)/4,hi=yMax-(yMax-yMin)/4;
    let left=Infinity,strokes=0;const zLevels=new Set();
    for(const [[x1,y1,z],[x2,y2]] of support){
      const dy=y2-y1;
      let t0=0,t1=1;
      if(dy===0){if(y1<lo||y1>hi)continue;}
      else{
        const a=(lo-y1)/dy,b=(hi-y1)/dy;
        t0=Math.max(0,Math.min(a,b));t1=Math.min(1,Math.max(a,b));
        if(t1<=t0)continue;
      }
      left=Math.min(left,x1+(x2-x1)*t0,x1+(x2-x1)*t1);
      strokes++;zLevels.add(z);
    }
    if(strokes<4||zLevels.size<minLevels||!Number.isFinite(left)||left<right)return null;
    return {wall_right_x_um:right,support_left_x_um:Math.round(left),
      centerline_clearance_um:Math.round(left-right),support_strokes:strokes,support_z_levels:zLevels.size};
  }
  function supportXYGapEffect(cases){
    if(cases.length!==3)return false;
    const metrics=cases.map(midWebSupportClearance);
    if(metrics.some(m=>!m))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[0]),outer(m)).matches)&&
      metrics[1].centerline_clearance_um>metrics[0].centerline_clearance_um+50&&
      metrics[2].centerline_clearance_um>metrics[1].centerline_clearance_um+50;
  }
  {
    const role=geometry=>({geometry,xy_mm:10,e_mm:1});
    const wall=role([7000,8000].flatMap(z=>['0,0,'+z+'/6000,0,'+z,'6000,0,'+z+'/6000,20000,'+z]));
    const model=x=>({'outer wall':wall,support:role([8000,9000].flatMap(z=>
      [x+',0,'+z+'/'+x+',20000,'+z,(x+1000)+',0,'+z+'/'+(x+1000)+',20000,'+z]))});
    const a=model(6500),b=model(6900),c=model(7500);
    assert.equal(midWebSupportClearance(a).centerline_clearance_um,500);
    assert.ok(supportXYGapEffect([a,b,c]));
    assert.ok(!supportXYGapEffect([a,a,c]));
    assert.ok(!supportXYGapEffect([a,c,b]));
    assert.equal(midWebSupportClearance(model(5900)),null);
    assert.equal(midWebSupportClearance({...a,support:{...a.support,e_mm:0}}),null);
    assert.equal(midWebSupportClearance({...a,support:role(['bad',...a.support.geometry])}),null);
    assert.equal(midWebSupportClearance({...a,support:role(a.support.geometry.slice(0,2))}),null);
    // An outside-strip segment must not set the facing minimum; a crossing
    // diagonal contributes its clipped endpoint rather than its remote start.
    assert.equal(midWebSupportClearance({...a,support:role([...a.support.geometry,'0,0,8000/1000,1000,8000'])}).centerline_clearance_um,500);
    assert.equal(midWebSupportClearance({...a,support:role([...a.support.geometry,'6000,0,8000/6400,10000,8000'])}).centerline_clearance_um,200);
    assert.ok(!supportXYGapEffect([a,b,{...c,'outer wall':role(wall.geometry.map(g=>g.replace('6000','5999')))}]));
  }
  const supportXYGapValues=[0.2,0.6,1.2],supportXYGapMeasurements=[];
  for(const gap of supportXYGapValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,gap);
    await writeFile(parityDir+'/normal-support-object-xy-gap-'+gap+'.gcode',code);
    supportXYGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const supportXYGapReport={fixture:'elevated C-solid; normal(auto); no interfaces; mid-web Z7–13 mm, central half Y span',
    cases:supportXYGapValues.map((gap,i)=>({requested_gap_mm:gap,clearance:midWebSupportClearance(supportXYGapMeasurements[i])})),
    observed:supportXYGapEffect(supportXYGapMeasurements),physical_clearance_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_OBJECT_XY_GAP '+JSON.stringify(supportXYGapReport));
  await writeFile(parityDir+'/normal-support-object-xy-gap.json',JSON.stringify(supportXYGapReport,null,2)+'\n');
  assert.ok(supportXYGapReport.observed,
    'Increasing support/object XY distance must increase the measured mid-web facing centerline envelope clearance while preserving outer walls');

  // Same independent raw references versus the real restricted profile path.
  // The tested XY gap is never supplied by the CI-only fixture wrapper.
  const restrictedXYGapMeasurements=[];
  for(const gap of supportXYGapValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,gap);
    await writeFile(parityDir+'/restricted-normal-support-object-xy-gap-'+gap+'.gcode',code);
    restrictedXYGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedXYGapCases=supportXYGapValues.map((gap,i)=>{
    const raw=midWebSupportClearance(supportXYGapMeasurements[i]),restricted=midWebSupportClearance(restrictedXYGapMeasurements[i]);
    return {requested_gap_mm:gap,raw,restricted,clearance_matches:!!raw&&!!restricted&&JSON.stringify(raw)===JSON.stringify(restricted),
      ...compareRestrictedSphereFlow(supportXYGapMeasurements[i],restrictedXYGapMeasurements[i])};
  });
  const restrictedXYGapReport={fixture:supportXYGapReport.fixture,cases:restrictedXYGapCases,
    observed:supportXYGapEffect(restrictedXYGapMeasurements),physical_clearance_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_OBJECT_XY_GAP '+JSON.stringify(restrictedXYGapReport));
  await writeFile(parityDir+'/restricted-normal-support-object-xy-gap.json',JSON.stringify(restrictedXYGapReport,null,2)+'\n');
  assert.ok(restrictedXYGapCases.length===3&&restrictedXYGapCases.every(c=>c.matches&&c.clearance_matches)&&restrictedXYGapReport.observed,
    'Restricted XY gap must preserve the raw facing clearance, all observed role geometry/E per XY, and increasing clearance');

  // The C-solid has an elevated floor that prevents a meaningful bed-contact
  // measurement. Remove that floor; the inverted L keeps the upright and roof.
  // Fixed normal gap and base expansion isolate the first-layer trimming key.
  const firstLayerClearance=m=>midWebSupportClearance(m,{zMin:250,zMax:250,minLevels:1});
  function firstLayerSupportGapEffect(cases){
    if(cases.length!==3)return false;
    const first=cases.map(firstLayerClearance),upper=cases.map(m=>midWebSupportClearance(m));
    if(first.some(m=>!m)||upper.some(m=>!m))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[0]),outer(m)).matches)&&
      upper.every(m=>m.centerline_clearance_um===upper[0].centerline_clearance_um)&&
      first[1].centerline_clearance_um>first[0].centerline_clearance_um+50&&
      first[2].centerline_clearance_um>first[1].centerline_clearance_um+50;
  }
  {
    const role=geometry=>({geometry,xy_mm:10,e_mm:1});
    const wall=role([250,7000,8000].flatMap(z=>[
      '0,0,'+z+'/6000,0,'+z,'6000,0,'+z+'/6000,20000,'+z,
      '6000,20000,'+z+'/0,20000,'+z,'0,20000,'+z+'/0,0,'+z]));
    const model=(x,upper=6500)=>({'outer wall':wall,support:role([250,7000,8000].flatMap(z=>
      Array.from({length:4},(_,i)=>{const a=(z===250?x:upper)+1000*i;return a+',0,'+z+'/'+a+',20000,'+z;})))});
    const a=model(6500),b=model(6900),c=model(7500);
    assert.equal(firstLayerClearance(a).centerline_clearance_um,500);
    assert.ok(firstLayerSupportGapEffect([a,b,c]));
    assert.ok(!firstLayerSupportGapEffect([a,a,c]));
    assert.ok(!firstLayerSupportGapEffect([a,c,b]));
    assert.ok(!firstLayerSupportGapEffect([a,b,model(7500,6600)]));
    assert.equal(firstLayerClearance({...a,support:role(a.support.geometry.filter(g=>!g.includes(',250/')))}),null);
    assert.equal(firstLayerClearance(model(5900)),null);
    assert.ok(!firstLayerSupportGapEffect([a,b,{...c,'outer wall':role(wall.geometry.map(g=>g.replace('6000','5999')))}]));
  }
  const firstLayerGapValues=[0.2,0.6,1.2],firstLayerGapMeasurements=[];
  for(const gap of firstLayerGapValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,gap);
    await writeFile(parityDir+'/normal-support-first-layer-gap-'+gap+'.gcode',code);
    firstLayerGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const firstLayerGapReport={fixture:'inverted L; normal(auto); no interfaces/raft/brim; first Z .25 mm; normal gap .2 mm; base expansion 2 mm',
    cases:firstLayerGapValues.map((gap,i)=>({requested_gap_mm:gap,first_layer:firstLayerClearance(firstLayerGapMeasurements[i]),
      mid_web:midWebSupportClearance(firstLayerGapMeasurements[i])})),
    observed:firstLayerSupportGapEffect(firstLayerGapMeasurements),physical_clearance_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_FIRST_LAYER_GAP '+JSON.stringify(firstLayerGapReport));
  await writeFile(parityDir+'/normal-support-first-layer-gap.json',JSON.stringify(firstLayerGapReport,null,2)+'\n');
  assert.ok(firstLayerGapReport.observed,'Increasing support/object first-layer gap must increase bed-plane facing centerline clearance while preserving mid-web clearance and outer walls');

  const restrictedFirstLayerGapMeasurements=[];
  for(const gap of firstLayerGapValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,gap);
    await writeFile(parityDir+'/restricted-normal-support-first-layer-gap-'+gap+'.gcode',code);
    restrictedFirstLayerGapMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedFirstLayerGapCases=firstLayerGapValues.map((gap,i)=>{
    const raw=firstLayerGapMeasurements[i],restricted=restrictedFirstLayerGapMeasurements[i];
    const rawFirst=firstLayerClearance(raw),restrictedFirst=firstLayerClearance(restricted);
    const rawMid=midWebSupportClearance(raw),restrictedMid=midWebSupportClearance(restricted);
    return {requested_gap_mm:gap,raw_first:rawFirst,restricted_first:restrictedFirst,raw_mid:rawMid,restricted_mid:restrictedMid,
      clearance_matches:!!rawFirst&&!!restrictedFirst&&!!rawMid&&!!restrictedMid&&
        JSON.stringify(rawFirst)===JSON.stringify(restrictedFirst)&&JSON.stringify(rawMid)===JSON.stringify(restrictedMid),
      ...compareRestrictedSphereFlow(raw,restricted)};
  });
  const restrictedFirstLayerGapReport={fixture:firstLayerGapReport.fixture,cases:restrictedFirstLayerGapCases,
    observed:firstLayerSupportGapEffect(restrictedFirstLayerGapMeasurements),physical_clearance_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_FIRST_LAYER_GAP '+JSON.stringify(restrictedFirstLayerGapReport));
  await writeFile(parityDir+'/restricted-normal-support-first-layer-gap.json',JSON.stringify(restrictedFirstLayerGapReport,null,2)+'\n');
  assert.ok(restrictedFirstLayerGapCases.length===3&&restrictedFirstLayerGapCases.every(c=>c.matches&&c.clearance_matches)&&restrictedFirstLayerGapReport.observed,
    'Restricted first-layer gap must preserve raw bed and mid-web clearance, observed role geometry/E per XY and independent first-layer effect');

  // Vary only support base expansion, reusing the 2 mm raw baseline.
  // Measure emitted centerline envelope, not the polygon or physical bead edge.
  function firstSupportEnvelope(roles){
    const role=roles?.support;
    if(!Array.isArray(role?.geometry)||!Number.isFinite(role.xy_mm)||role.xy_mm<=0||
      !Number.isFinite(role.e_mm)||role.e_mm<=0)return null;
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,strokes=0;
    for(const g of role.geometry){
      if(typeof g!=='string')return null;
      const p=g.split('/').map(v=>v.split(',').map(Number));
      if(p.length!==2||p.some(v=>v.length!==3||!v.every(Number.isFinite)))return null;
      if(p.some(v=>v[2]!==250)||(p[0][0]===p[1][0]&&p[0][1]===p[1][1]))continue;
      for(const [x,y] of p){
        minX=Math.min(minX,x);maxX=Math.max(maxX,x);
        minY=Math.min(minY,y);maxY=Math.max(maxY,y);
      }
      strokes++;
    }
    return strokes>=4&&maxX>minX&&maxY>minY?
      {min_x_um:minX,max_x_um:maxX,min_y_um:minY,max_y_um:maxY,strokes}:null;
  }
  function firstSupportExpansionEffect(cases){
    if(cases.length!==3)return false;
    const env=cases.map(firstSupportEnvelope),mid=cases.map(m=>midWebSupportClearance(m));
    if(env.some(m=>!m)||mid.some(m=>!m))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[0]),outer(m)).matches)&&
      mid.every(m=>m.centerline_clearance_um===mid[0].centerline_clearance_um)&&
      env[1].max_x_um>env[0].max_x_um+500&&env[2].max_x_um>env[1].max_x_um+500;
  }
  {
    const role=geometry=>({geometry,xy_mm:10,e_mm:1});
    const wall=role([7000,8000].flatMap(z=>['0,0,'+z+'/6000,0,'+z,'6000,0,'+z+'/6000,20000,'+z]));
    const model=(right,upper=6500)=>({'outer wall':wall,support:role([
      ...[250,7000,8000].flatMap(z=>Array.from({length:4},(_,i)=>{
        const x=z===250?right-i*1000:upper+i*1000;
        return x+',0,'+z+'/'+x+',20000,'+z;
      }))])});
    const a=model(30000),b=model(32000),c=model(34000);
    assert.equal(firstSupportEnvelope(a).max_x_um,30000);
    assert.ok(firstSupportExpansionEffect([a,b,c]));
    assert.ok(!firstSupportExpansionEffect([a,a,c]));
    assert.ok(!firstSupportExpansionEffect([a,c,b]));
    assert.ok(!firstSupportExpansionEffect([a,b,model(34000,6600)]));
    assert.equal(firstSupportEnvelope({...a,support:{...a.support,e_mm:0}}),null);
    assert.equal(firstSupportEnvelope({...a,support:role(a.support.geometry.filter(g=>!g.includes(',250/')))}),null);
    assert.equal(firstSupportEnvelope({...a,support:role([...a.support.geometry,'bad'])}),null);
    assert.ok(!firstSupportExpansionEffect([a,b,{...c,'outer wall':role(wall.geometry.map(g=>g.replace('6000','5999')))}]));
  }
  const supportExpansionValues=[0,2,4],supportExpansionMeasurements=[];
  for(const expansion of supportExpansionValues){
    if(expansion===2){supportExpansionMeasurements.push(firstLayerGapMeasurements[0]);continue;}
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,0.2,expansion);
    await writeFile(parityDir+'/normal-support-first-layer-expansion-'+expansion+'.gcode',code);
    supportExpansionMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const supportExpansionReport={fixture:'inverted L; normal(auto); no interfaces/raft/brim; first Z .25 mm; both XY gaps .2 mm',
    cases:supportExpansionValues.map((expansion,i)=>({requested_expansion_mm:expansion,
      first_layer_envelope:firstSupportEnvelope(supportExpansionMeasurements[i]),
      mid_web:midWebSupportClearance(supportExpansionMeasurements[i])})),
    observed:firstSupportExpansionEffect(supportExpansionMeasurements),physical_adhesion_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_FIRST_LAYER_EXPANSION '+JSON.stringify(supportExpansionReport));
  await writeFile(parityDir+'/normal-support-first-layer-expansion.json',JSON.stringify(supportExpansionReport,null,2)+'\n');
  assert.ok(supportExpansionReport.observed,'Increasing first-layer expansion must extend the bed-plane support centerline envelope away from the web while preserving mid-web clearance and outer walls');

  // The expansion must come from the actual adapter, not fixture injection.
  const restrictedSupportExpansionMeasurements=[];
  for(const expansion of supportExpansionValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,0.2,expansion);
    await writeFile(parityDir+'/restricted-normal-support-first-layer-expansion-'+expansion+'.gcode',code);
    restrictedSupportExpansionMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedSupportExpansionCases=supportExpansionValues.map((expansion,i)=>{
    const raw=supportExpansionMeasurements[i],restricted=restrictedSupportExpansionMeasurements[i];
    const rawEnvelope=firstSupportEnvelope(raw),restrictedEnvelope=firstSupportEnvelope(restricted);
    const rawMid=midWebSupportClearance(raw),restrictedMid=midWebSupportClearance(restricted);
    return {requested_expansion_mm:expansion,raw_envelope:rawEnvelope,restricted_envelope:restrictedEnvelope,
      raw_mid:rawMid,restricted_mid:restrictedMid,
      envelope_matches:!!rawEnvelope&&!!restrictedEnvelope&&!!rawMid&&!!restrictedMid&&
        JSON.stringify(rawEnvelope)===JSON.stringify(restrictedEnvelope)&&JSON.stringify(rawMid)===JSON.stringify(restrictedMid),
      ...compareRestrictedSphereFlow(raw,restricted)};
  });
  const restrictedSupportExpansionReport={fixture:supportExpansionReport.fixture,cases:restrictedSupportExpansionCases,
    observed:firstSupportExpansionEffect(restrictedSupportExpansionMeasurements),physical_adhesion_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_FIRST_LAYER_EXPANSION '+JSON.stringify(restrictedSupportExpansionReport));
  await writeFile(parityDir+'/restricted-normal-support-first-layer-expansion.json',JSON.stringify(restrictedSupportExpansionReport,null,2)+'\n');
  assert.ok(restrictedSupportExpansionCases.length===3&&restrictedSupportExpansionCases.every(c=>c.matches&&c.envelope_matches)&&restrictedSupportExpansionReport.observed,
    'Restricted expansion must preserve raw envelope, mid-web clearance and measured role geometry/E per XY');


  // Normal support expansion is signed and changes overhang polygons, not
  // just the first-layer footprint. Observe middle layers of the C-solid,
  // with unchanged normal XY clearance setting and no support interfaces.
  function midSupportEnvelope(roles){
    const role=roles?.support;
    if(!Array.isArray(role?.geometry)||!Number.isFinite(role.xy_mm)||role.xy_mm<=0||
      !Number.isFinite(role.e_mm)||role.e_mm<=0)return null;
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,strokes=0;
    const levels=new Set();
    for(const g of role.geometry){
      if(typeof g!=='string'||! /^-?\d+,-?\d+,-?\d+\/-?\d+,-?\d+,-?\d+$/.test(g))return null;
      const p=g.split('/').map(v=>v.split(',').map(Number));
      if(p.some(v=>!v.every(Number.isSafeInteger)))return null;
      const [[x1,y1,z1],[x2,y2,z2]]=p;
      if(z1!==z2||z1<7000||z1>13000||(x1===x2&&y1===y2))continue;
      minX=Math.min(minX,x1,x2);maxX=Math.max(maxX,x1,x2);
      minY=Math.min(minY,y1,y2);maxY=Math.max(maxY,y1,y2);
      strokes++;levels.add(z1);
    }
    return strokes>=4&&levels.size>=2&&maxX>minX&&maxY>minY?
      {min_x_um:minX,max_x_um:maxX,min_y_um:minY,max_y_um:maxY,strokes,z_levels:levels.size}:null;
  }
  function normalSupportExpansionEffect(cases){
    // Grid-based support can quantize a small offset into the same cell.
    // Order is [-4,-1,0,+1]; require a real shrink at -4 and growth at +1,
    // while allowing a plateau at -1 without asserting exact offsets.
    if(cases.length!==4)return false;
    const env=cases.map(midSupportEnvelope);
    if(env.some(m=>!m)||cases.some(m=>!m?.['outer wall']))return false;
    const outer=m=>({'outer wall':m['outer wall']});
    return cases.every(m=>compareRestrictedSphereFlow(outer(cases[2]),outer(m)).matches)&&
      env[0].max_x_um<=env[1].max_x_um&&env[1].max_x_um<=env[2].max_x_um&&
      env[2].max_x_um>env[0].max_x_um+200&&env[3].max_x_um>env[2].max_x_um+200;
  }
  {
    const role=geometry=>({geometry,xy_mm:10,e_mm:1});
    const wall=role([7000,8000].flatMap(z=>['0,0,'+z+'/6000,0,'+z,'6000,0,'+z+'/6000,20000,'+z]));
    const model=right=>({'outer wall':wall,support:role([7000,8000].flatMap(z=>
      Array.from({length:4},(_,i)=>{const x=right-i*1000;return x+',0,'+z+'/'+x+',20000,'+z;})))});
    const a=model(29000),b=model(30000),c=model(31000);
    assert.equal(midSupportEnvelope(a).max_x_um,29000);
    assert.equal(midSupportEnvelope({...a,support:role([...a.support.geometry,'0,0,250/99999,99999,250'])}).max_x_um,29000);
    assert.ok(normalSupportExpansionEffect([a,b,b,c]));
    assert.ok(normalSupportExpansionEffect([a,a,b,c]));
    assert.ok(!normalSupportExpansionEffect([a,b,c]));
    assert.ok(!normalSupportExpansionEffect([b,b,b,c]));
    assert.ok(!normalSupportExpansionEffect([a,c,b,c]));
    assert.ok(!normalSupportExpansionEffect([a,b,b,model(30100)]));
    assert.ok(!normalSupportExpansionEffect([model(29900),b,b,c]));
    assert.equal(midSupportEnvelope({...a,support:{...a.support,e_mm:0}}),null);
    assert.equal(midSupportEnvelope({...a,support:role(a.support.geometry.slice(0,4))}),null);
    assert.equal(midSupportEnvelope({...a,support:role([...a.support.geometry,'1,,8000/2,3,8000'])}),null);
    assert.ok(!normalSupportExpansionEffect([a,b,b,{...c,'outer wall':role(wall.geometry.map(g=>g.replace('6000','5999')))}]));
  }
  const normalExpansionValues=[-4,-1,0,1],normalExpansionMeasurements=[];
  for(const expansion of normalExpansionValues){
    // Explicit zero control, not an assumption about the engine default.
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,expansion);
    await writeFile(parityDir+'/normal-support-signed-expansion-'+expansion+'.gcode',code);
    normalExpansionMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const normalExpansionReport={
    fixture:'elevated C-solid; normal(auto); no interfaces; XY gap .2 mm; mid-web Z7–13 mm',
    cases:normalExpansionValues.map((expansion,i)=>({requested_expansion_mm:expansion,
      mid_web_envelope:midSupportEnvelope(normalExpansionMeasurements[i]),
      facing_clearance:midWebSupportClearance(normalExpansionMeasurements[i])})),
    observed:normalSupportExpansionEffect(normalExpansionMeasurements),native_desktop_parity:false,printer_ready:false};
  console.log('WASM_NORMAL_SUPPORT_SIGNED_EXPANSION '+JSON.stringify(normalExpansionReport));
  await writeFile(parityDir+'/normal-support-signed-expansion.json',JSON.stringify(normalExpansionReport,null,2)+'\n');
  assert.ok(normalExpansionReport.observed,
    'Signed normal support expansion must shrink at -4 mm and grow at +1 mm versus zero (allowing a -1 mm grid plateau), while preserving outer walls');

  // Only nonnegative settings are admitted: upstream expand() asserts positive delta.
  // Use independent raw zero/+1 references, never inject the setting in the CI wrapper.
  const restrictedNormalExpansionCases=[];
  for(const expansion of [0,1]){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,expansion);
    await writeFile(parityDir+'/restricted-normal-support-expansion-'+expansion+'.gcode',code);
    const restricted=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const raw=normalExpansionMeasurements[normalExpansionValues.indexOf(expansion)];
    const rawEnvelope=midSupportEnvelope(raw),restrictedEnvelope=midSupportEnvelope(restricted);
    const rawClearance=midWebSupportClearance(raw),restrictedClearance=midWebSupportClearance(restricted);
    restrictedNormalExpansionCases.push({requested_expansion_mm:expansion,raw_envelope:rawEnvelope,restricted_envelope:restrictedEnvelope,
      raw_clearance:rawClearance,restricted_clearance:restrictedClearance,
      envelope_matches:!!rawEnvelope&&!!restrictedEnvelope&&JSON.stringify(rawEnvelope)===JSON.stringify(restrictedEnvelope),
      clearance_matches:!!rawClearance&&!!restrictedClearance&&JSON.stringify(rawClearance)===JSON.stringify(restrictedClearance),
      ...compareRestrictedSphereFlow(raw,restricted)});
  }
  const restrictedNormalExpansionReport={fixture:normalExpansionReport.fixture,cases:restrictedNormalExpansionCases,
    observed:restrictedNormalExpansionCases.every(c=>c.matches&&c.envelope_matches&&c.clearance_matches)&&
      (restrictedNormalExpansionCases[1].restricted_envelope?.max_x_um??0)>(restrictedNormalExpansionCases[0].restricted_envelope?.max_x_um??Infinity)+200,
    negative_values_admitted:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_NORMAL_SUPPORT_EXPANSION '+JSON.stringify(restrictedNormalExpansionReport));
  await writeFile(parityDir+'/restricted-normal-support-expansion.json',JSON.stringify(restrictedNormalExpansionReport,null,2)+'\n');
  assert.ok(restrictedNormalExpansionReport.observed,'Restricted normal expansion must preserve raw envelope, clearance, role geometry/E per XY and positive expansion effect');


  // Raw-only support strategy witness: same closed C-solid and explicit
  // default style; change only support_type. No profile admission yet.
  function rawTreeTypeEffect(normal,tree){
    const a=midSupportEnvelope(normal),b=midSupportEnvelope(tree);
    if(!a||!b||!normal['outer wall']||!tree['outer wall'])return false;
    const outer=m=>({'outer wall':m['outer wall']});
    if(!compareRestrictedSphereFlow(outer(normal),outer(tree)).matches)return false;
    // Compare the actual positive-E planar body paths in the middle of the
    // web, not first-layer brim differences, config echo, or raw G-code hash.
    const mid=m=>m.support.geometry.filter(g=>{
      const [[x1,y1,z1],[x2,y2,z2]]=g.split('/').map(v=>v.split(',').map(Number));
      return z1===z2&&z1>=7000&&z1<=13000&&(x1!==x2||y1!==y2);
    }).sort();
    return JSON.stringify(mid(normal))!==JSON.stringify(mid(tree));
  }
  {
    const role=geometry=>({geometry,xy_mm:10,e_mm:1});
    const model=offset=>({'outer wall':role(['0,0,7000/6000,0,7000']),
      support:role([7000,8000].flatMap(z=>Array.from({length:4},(_,i)=>{
        const x=10000+offset+i*1000;return x+',0,'+z+'/'+x+',20000,'+z;
      })))});
    const a=model(0),b=model(500);
    assert.ok(rawTreeTypeEffect(a,b));
    assert.ok(!rawTreeTypeEffect(a,a));
    assert.ok(!rawTreeTypeEffect(a,{...a,support:role([...a.support.geometry,'0,0,250/1000,0,250'])}));
    assert.ok(!rawTreeTypeEffect(a,{...b,support:role(b.support.geometry.slice(0,4))}));
    assert.ok(!rawTreeTypeEffect(a,{...b,'outer wall':role(['0,0,7000/5999,0,7000'])}));
  }
  const rawSupportTypes=['normal(auto)','tree(auto)'],rawSupportTypeMeasurements=[];
  for(const type of rawSupportTypes){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,type,'default');
    rawSupportTypeMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawSupportTypeReport={
    fixture:'same elevated C-solid; default style; no interfaces/raft/brim; XY gap .2 mm; mid-web Z7–13 mm',
    cases:rawSupportTypes.map((type,i)=>({requested_type:type,mid_web_envelope:midSupportEnvelope(rawSupportTypeMeasurements[i]),
      support_xy_mm:rawSupportTypeMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawSupportTypeMeasurements[i]?.support?.e_mm??null})),
    observed:rawTreeTypeEffect(...rawSupportTypeMeasurements),
    restricted_admission:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_AUTO_TREE_SUPPORT_TYPE '+JSON.stringify(rawSupportTypeReport));
  await writeFile(parityDir+'/raw-auto-tree-support-type.json',JSON.stringify(rawSupportTypeReport,null,2)+'\n');
  assert.ok(rawSupportTypeReport.observed,'Raw tree(auto) must change actual mid-web support body paths versus normal(auto), with outer walls preserved');

  // Independent raw oracle above; the strategy is supplied only through the
  // real restricted adapter, never through fixtureOnly injection.
  const restrictedTreeMeasurements=[];
  for(const type of rawSupportTypes){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,type);
    restrictedTreeMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedTreeCases=rawSupportTypes.map((type,i)=>({
    requested_type:type,mid_web_envelope:midSupportEnvelope(restrictedTreeMeasurements[i]),
    ...compareRestrictedSphereFlow(rawSupportTypeMeasurements[i],restrictedTreeMeasurements[i])
  }));
  const restrictedTreeReport={fixture:rawSupportTypeReport.fixture,cases:restrictedTreeCases,
    observed:rawTreeTypeEffect(...restrictedTreeMeasurements)&&restrictedTreeCases.every(c=>c.matches),
    tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_AUTO_TREE_SUPPORT_TYPE '+JSON.stringify(restrictedTreeReport));
  await writeFile(parityDir+'/restricted-auto-tree-support-type.json',JSON.stringify(restrictedTreeReport,null,2)+'\n');
  assert.ok(restrictedTreeReport.observed,'Restricted automatic strategy must preserve raw role geometry and E/XY and change mid-web support paths');

  // Raw-only style witness. The default tree result above is reused rather
  // than slicing it again. No new style is admitted through the adapter.
  const strongTreeCode=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong');
  const strongTreeMeasurement=measureGapFlow(parseGcodeToolpaths(strongTreeCode),['outer wall','support']);
  const rawTreeStyleMeasurements=[rawSupportTypeMeasurements[1],strongTreeMeasurement];
  const rawTreeStyleReport={
    fixture:rawSupportTypeReport.fixture,
    cases:['default','tree_strong'].map((style,i)=>({
      requested_type:'tree(auto)',requested_style:style,
      mid_web_envelope:midSupportEnvelope(rawTreeStyleMeasurements[i]),
      support_xy_mm:rawTreeStyleMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeStyleMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeStyleMeasurements),
    restricted_admission:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false
  };
  console.log('WASM_RAW_TREE_STRONG_STYLE '+JSON.stringify(rawTreeStyleReport));
  await writeFile(parityDir+'/raw-tree-strong-style.json',JSON.stringify(rawTreeStyleReport,null,2)+'\n');
  assert.ok(rawTreeStyleReport.observed,'Raw tree_strong must change actual mid-web support paths versus default tree style, with outer walls preserved');

  // Style comes through the restricted adapter, never fixtureOnly injection.
  // Reuse the already validated restricted default tree reference.
  const restrictedStrongCode=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong');
  const restrictedStrong=measureGapFlow(parseGcodeToolpaths(restrictedStrongCode),['outer wall','support']);
  const restrictedStrongComparison=compareRestrictedSphereFlow(strongTreeMeasurement,restrictedStrong);
  const restrictedStrongReport={fixture:rawTreeStyleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    mid_web_envelope:midSupportEnvelope(restrictedStrong),...restrictedStrongComparison,
    observed:restrictedStrongComparison.matches&&rawTreeTypeEffect(restrictedTreeMeasurements[1],restrictedStrong),
    tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_STRONG_STYLE '+JSON.stringify(restrictedStrongReport));
  await writeFile(parityDir+'/restricted-tree-strong-style.json',JSON.stringify(restrictedStrongReport,null,2)+'\n');
  assert.ok(restrictedStrongReport.observed,'Restricted tree_strong must match raw role geometry and E/XY and change mid-web support paths versus restricted default');

  // Raw-only slim style witness; reuse the measured default tree baseline.
  // No adapter admission: the only changed native fixture option is support_style.
  const slimTreeCode=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_slim');
  const slimTreeMeasurement=measureGapFlow(parseGcodeToolpaths(slimTreeCode),['outer wall','support']);
  const slimTreeMeasurements=[rawSupportTypeMeasurements[1],slimTreeMeasurement];
  const rawSlimTreeReport={
    fixture:'same elevated C-solid; tree(auto); no interfaces/raft/brim; XY gap .2 mm; mid-web Z7–13 mm',
    cases:['default','tree_slim'].map((style,i)=>({
      requested_type:'tree(auto)',requested_style:style,
      mid_web_envelope:midSupportEnvelope(slimTreeMeasurements[i]),
      support_xy_mm:slimTreeMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:slimTreeMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...slimTreeMeasurements),
    restricted_admission:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false
  };
  console.log('WASM_RAW_TREE_SLIM_STYLE '+JSON.stringify(rawSlimTreeReport));
  await writeFile(parityDir+'/raw-tree-slim-style.json',JSON.stringify(rawSlimTreeReport,null,2)+'\n');
  assert.ok(rawSlimTreeReport.observed,'Raw tree_slim must change actual mid-web support paths versus default tree style, with outer walls preserved');

  // Explicit restricted style must match the independent raw slim oracle.
  const restrictedSlimCode=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_slim');
  const restrictedSlim=measureGapFlow(parseGcodeToolpaths(restrictedSlimCode),['outer wall','support']);
  const restrictedSlimComparison=compareRestrictedSphereFlow(slimTreeMeasurement,restrictedSlim);
  const restrictedSlimReport={fixture:rawSlimTreeReport.fixture,requested_type:'tree(auto)',requested_style:'tree_slim',
    mid_web_envelope:midSupportEnvelope(restrictedSlim),...restrictedSlimComparison,
    observed:restrictedSlimComparison.matches&&rawTreeTypeEffect(restrictedTreeMeasurements[1],restrictedSlim),
    tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_SLIM_STYLE '+JSON.stringify(restrictedSlimReport));
  await writeFile(parityDir+'/restricted-tree-slim-style.json',JSON.stringify(restrictedSlimReport,null,2)+'\n');
  assert.ok(restrictedSlimReport.observed,'Restricted tree_slim must match raw role geometry and E/XY and change mid-web support paths versus restricted default');

  // Raw-only hybrid style witness: reuse the same measured C-solid baseline.
  // Keep the adapter allowlist unchanged until this independent test passes.
  const hybridTreeCode=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_hybrid');
  const hybridTreeMeasurement=measureGapFlow(parseGcodeToolpaths(hybridTreeCode),['outer wall','support']);
  const hybridTreeMeasurements=[rawSupportTypeMeasurements[1],hybridTreeMeasurement];
  const rawHybridTreeReport={
    fixture:rawSlimTreeReport.fixture,
    cases:['default','tree_hybrid'].map((style,i)=>({
      requested_type:'tree(auto)',requested_style:style,
      mid_web_envelope:midSupportEnvelope(hybridTreeMeasurements[i]),
      support_xy_mm:hybridTreeMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:hybridTreeMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...hybridTreeMeasurements),
    restricted_admission:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false
  };
  console.log('WASM_RAW_TREE_HYBRID_STYLE '+JSON.stringify(rawHybridTreeReport));
  await writeFile(parityDir+'/raw-tree-hybrid-style.json',JSON.stringify(rawHybridTreeReport,null,2)+'\n');
  assert.ok(rawHybridTreeReport.observed,'Raw tree_hybrid must change actual mid-web support paths versus default tree style, with outer walls preserved');

  // Restricted admission uses the independently witnessed explicit rectilinear fixture.
  // Never inject support_style via the fixture-only native settings path.
  const restrictedHybridCode=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_hybrid');
  const restrictedHybrid=measureGapFlow(parseGcodeToolpaths(restrictedHybridCode),['outer wall','support']);
  const restrictedHybridComparison=compareRestrictedSphereFlow(hybridTreeMeasurement,restrictedHybrid);
  const restrictedHybridReport={fixture:rawHybridTreeReport.fixture,requested_type:'tree(auto)',requested_style:'tree_hybrid',
    mid_web_envelope:midSupportEnvelope(restrictedHybrid),...restrictedHybridComparison,
    observed:restrictedHybridComparison.matches&&rawTreeTypeEffect(restrictedTreeMeasurements[1],restrictedHybrid),
    default_pattern_fallback_verified:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_HYBRID_STYLE '+JSON.stringify(restrictedHybridReport));
  await writeFile(parityDir+'/restricted-tree-hybrid-style.json',JSON.stringify(restrictedHybridReport,null,2)+'\n');
  assert.ok(restrictedHybridReport.observed,'Restricted tree_hybrid must match raw role geometry and E/XY and change mid-web support paths versus restricted default');


  // Raw non-Organic branch diameter witness: use the strong style, not the
  // Organic-specific diameter key. Both cases set the diameter explicitly.
  // All other fixture settings, including base pattern, remain identical.
  const rawTreeDiameters=[2,8],rawTreeDiameterMeasurements=[];
  for(const diameter of rawTreeDiameters){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',diameter);
    rawTreeDiameterMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawTreeDiameterReport={fixture:rawHybridTreeReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    varied_key:'tree_support_branch_diameter',
    cases:rawTreeDiameters.map((diameter,i)=>({
      requested_diameter_mm:diameter,mid_web_envelope:midSupportEnvelope(rawTreeDiameterMeasurements[i]),
      support_xy_mm:rawTreeDiameterMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeDiameterMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeDiameterMeasurements),
    restricted_admission:false,branch_diameter_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_BRANCH_DIAMETER '+JSON.stringify(rawTreeDiameterReport));
  await writeFile(parityDir+'/raw-tree-branch-diameter.json',JSON.stringify(rawTreeDiameterReport,null,2)+'\n');
  assert.ok(rawTreeDiameterReport.observed,'Raw non-Organic branch diameter must change actual mid-web support paths with outer walls preserved');

  // Independent raw oracles above; only validated native-json supplies diameter.
  const restrictedTreeDiameterMeasurements=[];
  for(const diameter of rawTreeDiameters){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',diameter);
    restrictedTreeDiameterMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedDiameterCases=rawTreeDiameters.map((diameter,i)=>({
    requested_diameter_mm:diameter,mid_web_envelope:midSupportEnvelope(restrictedTreeDiameterMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeDiameterMeasurements[i],restrictedTreeDiameterMeasurements[i])
  }));
  const restrictedDiameterReport={fixture:rawTreeDiameterReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    varied_key:'tree_support_branch_diameter',cases:restrictedDiameterCases,
    observed:rawTreeTypeEffect(...restrictedTreeDiameterMeasurements)&&restrictedDiameterCases.every(c=>c.matches),
    branch_diameter_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_BRANCH_DIAMETER '+JSON.stringify(restrictedDiameterReport));
  await writeFile(parityDir+'/restricted-tree-branch-diameter.json',JSON.stringify(restrictedDiameterReport,null,2)+'\n');
  assert.ok(restrictedDiameterReport.observed,'Restricted branch diameter must match independent raw role geometry and E/XY at both endpoints and change mid-web paths');

  // Raw non-Organic branch angle: the desktop drop_nodes routine uses tan(angle)
  // to bound movement. Keep diameter explicit and all other fixture controls fixed.
  // This is an effect witness, not a measurement of the maximum branch slope.
  const rawTreeAngles=[10,55],rawTreeAngleMeasurements=[];
  for(const angle of rawTreeAngles){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,angle);
    rawTreeAngleMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawTreeAngleReport={fixture:rawTreeDiameterReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,varied_key:'tree_support_branch_angle',
    cases:rawTreeAngles.map((angle,i)=>({
      requested_angle_deg:angle,mid_web_envelope:midSupportEnvelope(rawTreeAngleMeasurements[i]),
      support_xy_mm:rawTreeAngleMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeAngleMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeAngleMeasurements),
    restricted_admission:false,branch_angle_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_BRANCH_ANGLE '+JSON.stringify(rawTreeAngleReport));
  await writeFile(parityDir+'/raw-tree-branch-angle.json',JSON.stringify(rawTreeAngleReport,null,2)+'\n');
  assert.ok(rawTreeAngleReport.observed,'Raw non-Organic branch angle must change actual mid-web support paths with outer walls preserved');

  // Independent raw oracles above; the angle and fixed diameter must come from validated native-json.
  const restrictedTreeAngleMeasurements=[];
  for(const angle of rawTreeAngles){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,angle);
    restrictedTreeAngleMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedAngleCases=rawTreeAngles.map((angle,i)=>({
    requested_angle_deg:angle,mid_web_envelope:midSupportEnvelope(restrictedTreeAngleMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeAngleMeasurements[i],restrictedTreeAngleMeasurements[i])
  }));
  const restrictedAngleReport={fixture:rawTreeAngleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,varied_key:'tree_support_branch_angle',cases:restrictedAngleCases,
    observed:rawTreeTypeEffect(...restrictedTreeAngleMeasurements)&&restrictedAngleCases.every(c=>c.matches),
    branch_angle_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_BRANCH_ANGLE '+JSON.stringify(restrictedAngleReport));
  await writeFile(parityDir+'/restricted-tree-branch-angle.json',JSON.stringify(restrictedAngleReport,null,2)+'\n');
  assert.ok(restrictedAngleReport.observed,'Restricted branch angle must match independent raw role geometry and E/XY at both endpoints and change mid-web paths');

  // Non-Organic branch thickening: despite the Organic UI label, the
  // upstream TreeSupport radius routine also reads this key. Keep branch
  // diameter and movement angle fixed; this is not a measured taper angle.
  const rawTreeDiameterAngles=[0,15],rawTreeDiameterAngleMeasurements=[];
  for(const diameterAngle of rawTreeDiameterAngles){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,diameterAngle);
    rawTreeDiameterAngleMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawTreeDiameterAngleReport={fixture:rawTreeAngleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,varied_key:'tree_support_branch_diameter_angle',
    cases:rawTreeDiameterAngles.map((angle,i)=>({
      requested_diameter_angle_deg:angle,mid_web_envelope:midSupportEnvelope(rawTreeDiameterAngleMeasurements[i]),
      support_xy_mm:rawTreeDiameterAngleMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeDiameterAngleMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeDiameterAngleMeasurements),
    restricted_admission:false,diameter_angle_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_BRANCH_DIAMETER_ANGLE '+JSON.stringify(rawTreeDiameterAngleReport));
  await writeFile(parityDir+'/raw-tree-branch-diameter-angle.json',JSON.stringify(rawTreeDiameterAngleReport,null,2)+'\n');
  assert.ok(rawTreeDiameterAngleReport.observed,'Raw strong-tree branch diameter angle must change actual mid-web support paths with outer walls preserved');
 
  // Both endpoints must pass through the restricted adapter, not fixture injection.
  const restrictedTreeDiameterAngleMeasurements=[];
  for(const diameterAngle of rawTreeDiameterAngles){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,diameterAngle);
    restrictedTreeDiameterAngleMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedDiameterAngleCases=rawTreeDiameterAngles.map((angle,i)=>({
    requested_diameter_angle_deg:angle,mid_web_envelope:midSupportEnvelope(restrictedTreeDiameterAngleMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeDiameterAngleMeasurements[i],restrictedTreeDiameterAngleMeasurements[i])
  }));
  const restrictedDiameterAngleReport={fixture:rawTreeDiameterAngleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,varied_key:'tree_support_branch_diameter_angle',cases:restrictedDiameterAngleCases,
    observed:rawTreeTypeEffect(...restrictedTreeDiameterAngleMeasurements)&&restrictedDiameterAngleCases.every(c=>c.matches),
    diameter_angle_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_BRANCH_DIAMETER_ANGLE '+JSON.stringify(restrictedDiameterAngleReport));
  await writeFile(parityDir+'/restricted-tree-branch-diameter-angle.json',JSON.stringify(restrictedDiameterAngleReport,null,2)+'\n');
  assert.ok(restrictedDiameterAngleReport.observed,'Restricted branch diameter angle must match independent raw role geometry and E/XY at both endpoints and change mid-web paths');

  // Non-Organic contact sampling distance. Keep the other branch geometry
  // explicit; observe the generated paths, not a measured node spacing.
  const rawTreeBranchDistances=[2,8],rawTreeBranchDistanceMeasurements=[];
  for(const distance of rawTreeBranchDistances){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,distance);
    rawTreeBranchDistanceMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawTreeBranchDistanceReport={fixture:rawTreeAngleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,varied_key:'tree_support_branch_distance',
    cases:rawTreeBranchDistances.map((distance,i)=>({
      requested_branch_distance_mm:distance,mid_web_envelope:midSupportEnvelope(rawTreeBranchDistanceMeasurements[i]),
      support_xy_mm:rawTreeBranchDistanceMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeBranchDistanceMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeBranchDistanceMeasurements),
    restricted_admission:false,node_spacing_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_BRANCH_DISTANCE '+JSON.stringify(rawTreeBranchDistanceReport));
  await writeFile(parityDir+'/raw-tree-branch-distance.json',JSON.stringify(rawTreeBranchDistanceReport,null,2)+'\n');
  assert.ok(rawTreeBranchDistanceReport.observed,'Raw non-Organic branch distance must change actual mid-web support paths with outer walls preserved');

  // Both distance endpoints must reach native-json via the restricted adapter.
  const restrictedTreeBranchDistanceMeasurements=[];
  for(const distance of rawTreeBranchDistances){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,distance);
    restrictedTreeBranchDistanceMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedBranchDistanceCases=rawTreeBranchDistances.map((distance,i)=>({
    requested_branch_distance_mm:distance,mid_web_envelope:midSupportEnvelope(restrictedTreeBranchDistanceMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeBranchDistanceMeasurements[i],restrictedTreeBranchDistanceMeasurements[i])
  }));
  const restrictedBranchDistanceReport={fixture:rawTreeBranchDistanceReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,varied_key:'tree_support_branch_distance',cases:restrictedBranchDistanceCases,
    observed:rawTreeTypeEffect(...restrictedTreeBranchDistanceMeasurements)&&restrictedBranchDistanceCases.every(c=>c.matches),
    node_spacing_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_BRANCH_DISTANCE '+JSON.stringify(restrictedBranchDistanceReport));
  await writeFile(parityDir+'/restricted-tree-branch-distance.json',JSON.stringify(restrictedBranchDistanceReport,null,2)+'\n');
  assert.ok(restrictedBranchDistanceReport.observed,'Restricted branch distance must match independent raw role geometry and E/XY at both endpoints and change mid-web paths');

  // Explicit non-Organic support wall count. Zero is auto, not zero walls.
  // Hold all branch geometry controls fixed; count can also change node motion.
  const rawTreeWallCounts=[1,2],rawTreeWallCountMeasurements=[];
  for(const count of rawTreeWallCounts){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,count);
    rawTreeWallCountMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const rawTreeWallCountReport={fixture:rawTreeAngleReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,varied_key:'tree_support_wall_count',
    cases:rawTreeWallCounts.map((count,i)=>({
      requested_wall_count:count,mid_web_envelope:midSupportEnvelope(rawTreeWallCountMeasurements[i]),
      support_xy_mm:rawTreeWallCountMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeWallCountMeasurements[i]?.support?.e_mm??null
    })),
    observed:rawTreeTypeEffect(...rawTreeWallCountMeasurements),
    restricted_admission:false,wall_count_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_WALL_COUNT '+JSON.stringify(rawTreeWallCountReport));
  await writeFile(parityDir+'/raw-tree-wall-count.json',JSON.stringify(rawTreeWallCountReport,null,2)+'\n');
  assert.ok(rawTreeWallCountReport.observed,'Raw strong-tree wall count must change actual mid-web support paths with outer walls preserved');
  const restrictedTreeWallCountMeasurements=[];
  for(const count of rawTreeWallCounts){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,5,count);
    restrictedTreeWallCountMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedTreeWallCountCases=rawTreeWallCounts.map((count,i)=>({
    requested_wall_count:count,mid_web_envelope:midSupportEnvelope(restrictedTreeWallCountMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeWallCountMeasurements[i],restrictedTreeWallCountMeasurements[i])
  }));
  const restrictedTreeWallCountReport={fixture:rawTreeWallCountReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,varied_key:'tree_support_wall_count',cases:restrictedTreeWallCountCases,
    observed:rawTreeTypeEffect(...restrictedTreeWallCountMeasurements)&&restrictedTreeWallCountCases.every(c=>c.matches),
    wall_count_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_WALL_COUNT '+JSON.stringify(restrictedTreeWallCountReport));
  await writeFile(parityDir+'/restricted-tree-wall-count.json',JSON.stringify(restrictedTreeWallCountReport,null,2)+'\n');
  assert.ok(restrictedTreeWallCountReport.observed,'Restricted wall count must match independent raw role geometry and E/XY for both explicit counts and change mid-web paths');

  // Zero means automatic support wall selection, not zero deposition.
  // Compare independent raw default and explicit zero sessions; do not
  // require auto to differ from either explicit count for every fixture.
  const rawTreeAutoWallMeasurements=[];
  for(const count of [undefined,0]){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,count);
    rawTreeAutoWallMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const [defaultTreeWalls,autoTreeWalls]=rawTreeAutoWallMeasurements;
  const autoWallComparison=compareRestrictedSphereFlow(defaultTreeWalls,autoTreeWalls);
  const autoWallEnvelope=midSupportEnvelope(autoTreeWalls);
  const defaultWallEnvelope=midSupportEnvelope(defaultTreeWalls);
  const rawTreeAutoWallReport={fixture:rawTreeWallCountReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,
    varied_key:'tree_support_wall_count',baseline:'omitted',candidate:0,
    default_envelope:defaultWallEnvelope,auto_envelope:autoWallEnvelope,
    comparison:autoWallComparison,explicit_count_comparisons:rawTreeWallCounts.map((count,i)=>({
      count,...compareRestrictedSphereFlow(rawTreeWallCountMeasurements[i],autoTreeWalls)})),
    observed:!!defaultWallEnvelope&&!!autoWallEnvelope&&autoWallComparison.matches&&
      JSON.stringify(defaultWallEnvelope)===JSON.stringify(autoWallEnvelope),
    restricted_admission:false,wall_count_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_TREE_AUTO_WALL_COUNT '+JSON.stringify(rawTreeAutoWallReport));
  await writeFile(parityDir+'/raw-tree-auto-wall-count.json',JSON.stringify(rawTreeAutoWallReport,null,2)+'\n');
  assert.ok(rawTreeAutoWallReport.observed,'Raw explicit auto wall count must preserve default positive support and all role geometry/E per XY');

  // A third independent session forwards explicit automatic 0 through the
  // real restricted adapter; match both the omitted and explicit raw oracles.
  const restrictedTreeAutoCode=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,5,0);
  const restrictedTreeAutoMeasurement=measureGapFlow(parseGcodeToolpaths(restrictedTreeAutoCode),['outer wall','support']);
  const restrictedTreeAutoEnvelope=midSupportEnvelope(restrictedTreeAutoMeasurement);
  const restrictedTreeAutoVsRaw=compareRestrictedSphereFlow(autoTreeWalls,restrictedTreeAutoMeasurement);
  const restrictedTreeAutoVsDefault=compareRestrictedSphereFlow(defaultTreeWalls,restrictedTreeAutoMeasurement);
  const restrictedTreeAutoReport={fixture:rawTreeAutoWallReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,
    varied_key:'tree_support_wall_count',requested_wall_count:0,mid_web_envelope:restrictedTreeAutoEnvelope,
    raw_auto_comparison:restrictedTreeAutoVsRaw,raw_default_comparison:restrictedTreeAutoVsDefault,
    observed:!!restrictedTreeAutoEnvelope&&restrictedTreeAutoVsRaw.matches&&restrictedTreeAutoVsDefault.matches&&
      JSON.stringify(restrictedTreeAutoEnvelope)===JSON.stringify(autoWallEnvelope),
    wall_count_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_TREE_AUTO_WALL_COUNT '+JSON.stringify(restrictedTreeAutoReport));
  await writeFile(parityDir+'/restricted-tree-auto-wall-count.json',JSON.stringify(restrictedTreeAutoReport,null,2)+'\n');
  assert.ok(restrictedTreeAutoReport.observed,'Restricted explicit auto wall count must match both raw auto and omitted role geometry/E per XY and positive mid-web support');

  // Non-Organic tree infill is selected by the base pattern, not by
  // tree_support_with_infill. Reuse the independent raw auto-wall
  // rectilinear oracle above; explicitly slice hollow and default.
  const rawTreeFillPatterns=['rectilinear','hollow','default'];
  const rawTreeFillMeasurements=[autoTreeWalls];
  for(const pattern of rawTreeFillPatterns.slice(1)){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,pattern,'rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,0);
    rawTreeFillMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const [treeFilled,treeHollow,treeDefault]=rawTreeFillMeasurements;
  const rawTreeFillReport={fixture:rawTreeAutoWallReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,fixed_wall_count:0,
    varied_key:'support_base_pattern',cases:rawTreeFillPatterns.map((pattern,i)=>({
      requested_base_pattern:pattern,mid_web_envelope:midSupportEnvelope(rawTreeFillMeasurements[i]),
      support_xy_mm:rawTreeFillMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:rawTreeFillMeasurements[i]?.support?.e_mm??null
    })),
    hollow_vs_default:compareRestrictedSphereFlow(treeHollow,treeDefault),
    observed:rawTreeTypeEffect(treeFilled,treeHollow)&&rawTreeTypeEffect(treeFilled,treeDefault),
    internal_infill_geometry_verified:false,restricted_admission:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_STRONG_TREE_BASE_PATTERN '+JSON.stringify(rawTreeFillReport));
  await writeFile(parityDir+'/raw-strong-tree-base-pattern.json',JSON.stringify(rawTreeFillReport,null,2)+'\n');
  assert.ok(rawTreeFillReport.observed,'Raw strong-tree hollow and default must change positive mid-web support paths versus rectilinear, with model outer walls preserved');

  // Compare the newly admitted hollow and existing default tokens through
  // independent restricted adapter sessions, preserving raw oracles per token.
  const restrictedTreeFillMeasurements=[restrictedTreeAutoMeasurement];
  for(const pattern of rawTreeFillPatterns.slice(1)){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,pattern,'rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,5,0);
    restrictedTreeFillMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedTreeFillCases=rawTreeFillPatterns.map((pattern,i)=>({
    requested_base_pattern:pattern,mid_web_envelope:midSupportEnvelope(restrictedTreeFillMeasurements[i]),
    ...compareRestrictedSphereFlow(rawTreeFillMeasurements[i],restrictedTreeFillMeasurements[i])
  }));
  const restrictedTreeFillReport={fixture:rawTreeFillReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    varied_key:'support_base_pattern',fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,fixed_wall_count:0,
    cases:restrictedTreeFillCases,
    observed:restrictedTreeFillCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(rawTreeFillMeasurements[i])))&&
      rawTreeTypeEffect(restrictedTreeFillMeasurements[0],restrictedTreeFillMeasurements[1])&&rawTreeTypeEffect(restrictedTreeFillMeasurements[0],restrictedTreeFillMeasurements[2]),
    internal_infill_geometry_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_STRONG_TREE_BASE_PATTERN '+JSON.stringify(restrictedTreeFillReport));
  await writeFile(parityDir+'/restricted-strong-tree-base-pattern.json',JSON.stringify(restrictedTreeFillReport,null,2)+'\n');
  assert.ok(restrictedTreeFillReport.observed,'Restricted strong-tree patterns must match their raw role paths and preserve distinct support effects');

  // Lightning is a separate generator in non-Organic tree support. Do
  // Keep the independent raw path oracle when admitting a restricted adapter
  // case. It must remain distinct from the hollow and rectilinear oracles.
  const rawTreeLightningCode=await sliceBottomInterfaceFixture(0,0,0.5,'lightning','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,0);
  const treeLightning=measureGapFlow(parseGcodeToolpaths(rawTreeLightningCode),['outer wall','support']);
  const lightningVsHollow=rawTreeTypeEffect(treeHollow,treeLightning);
  const lightningVsRectilinear=rawTreeTypeEffect(treeFilled,treeLightning);
  const rawTreeLightningReport={fixture:rawTreeFillReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,fixed_wall_count:0,
    varied_key:'support_base_pattern',cases:[['rectilinear',treeFilled],['hollow',treeHollow],['lightning',treeLightning]].map(([pattern,m])=>({
      requested_base_pattern:pattern,mid_web_envelope:midSupportEnvelope(m),
      support_strokes:m?.support?.geometry.length??null,support_xy_mm:m?.support?.xy_mm??null,support_e_mm:m?.support?.e_mm??null
    })),
    distinct_from_hollow:lightningVsHollow,distinct_from_rectilinear:lightningVsRectilinear,
    observed:lightningVsHollow&&lightningVsRectilinear,
    lightning_topology_verified:false,restricted_admission:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_STRONG_TREE_LIGHTNING '+JSON.stringify(rawTreeLightningReport));
  await writeFile(parityDir+'/raw-strong-tree-lightning.json',JSON.stringify(rawTreeLightningReport,null,2)+'\n');
  assert.ok(rawTreeLightningReport.observed,'Raw strong-tree lightning must produce positive multi-level mid-web paths distinct from hollow and rectilinear with unchanged model outer walls');

  // Compare an independent restricted Lightning slice against the raw witness.
  const restrictedTreeLightningCode=await sliceRestrictedBottomFixture(0,0,0.5,'lightning','rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,5,0);
  const restrictedTreeLightning=measureGapFlow(parseGcodeToolpaths(restrictedTreeLightningCode),['outer wall','support']);
  const lightningComparison=compareRestrictedSphereFlow(treeLightning,restrictedTreeLightning);
  const restrictedLightningEnvelope=midSupportEnvelope(restrictedTreeLightning);
  const restrictedLightningReport={fixture:rawTreeLightningReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',requested_base_pattern:'lightning',
    fixed_base_spacing_mm:2.5,fixed_support_line_width_mm:0.42,mid_web_envelope:restrictedLightningEnvelope,...lightningComparison,
    observed:lightningComparison.matches&&!!restrictedLightningEnvelope&&JSON.stringify(restrictedLightningEnvelope)===JSON.stringify(midSupportEnvelope(treeLightning))&&
      rawTreeTypeEffect(restrictedTreeFillMeasurements[0],restrictedTreeLightning)&&rawTreeTypeEffect(restrictedTreeFillMeasurements[1],restrictedTreeLightning),
    lightning_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_STRONG_TREE_LIGHTNING '+JSON.stringify(restrictedLightningReport));
  await writeFile(parityDir+'/restricted-strong-tree-lightning.json',JSON.stringify(restrictedLightningReport,null,2)+'\n');
  assert.ok(restrictedLightningReport.observed,'Restricted strong-tree Lightning must match independent raw role paths and preserve distinct support effects');

  // Grid and rectilinear share the non-Organic base filler selection in
  // SupportParameters; honeycomb has its own filler. Test both hypotheses
  // in independent raw sessions before broadening adapter admission.
  const rawTreeGridCode=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear-grid','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,0);
  const rawTreeHoneycombCode=await sliceBottomInterfaceFixture(0,0,0.5,'honeycomb','rectilinear',0.2,0.2,0.2,undefined,2,0,'tree(auto)','tree_strong',5,40,5,5,0);
  const treeGrid=measureGapFlow(parseGcodeToolpaths(rawTreeGridCode),['outer wall','support']);
  const treeHoneycomb=measureGapFlow(parseGcodeToolpaths(rawTreeHoneycombCode),['outer wall','support']);
  const gridComparison=compareRestrictedSphereFlow(treeFilled,treeGrid);
  const gridEnvelope=midSupportEnvelope(treeGrid);
  const gridMatches=gridComparison.matches&&!!gridEnvelope&&JSON.stringify(gridEnvelope)===JSON.stringify(midSupportEnvelope(treeFilled));
  const honeycombDistinct=rawTreeTypeEffect(treeFilled,treeHoneycomb);
  const rawTreeGridHoneycombReport={fixture:rawTreeFillReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    fixed_branch_diameter_mm:5,fixed_branch_angle_deg:40,fixed_diameter_angle_deg:5,fixed_branch_distance_mm:5,fixed_wall_count:0,
    fixed_base_spacing_mm:2.5,fixed_support_line_width_mm:0.42,varied_key:'support_base_pattern',
    cases:[['rectilinear',treeFilled],['rectilinear-grid',treeGrid],['honeycomb',treeHoneycomb]].map(([pattern,m])=>({
      requested_base_pattern:pattern,mid_web_envelope:midSupportEnvelope(m),
      support_strokes:m?.support?.geometry.length??null,support_xy_mm:m?.support?.xy_mm??null,support_e_mm:m?.support?.e_mm??null
    })),grid_matches_rectilinear:gridMatches,grid_comparison:gridComparison,honeycomb_distinct_from_rectilinear:honeycombDistinct,
    observed:gridMatches&&honeycombDistinct,internal_infill_geometry_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_STRONG_TREE_GRID_HONEYCOMB '+JSON.stringify(rawTreeGridHoneycombReport));
  await writeFile(parityDir+'/raw-strong-tree-grid-honeycomb.json',JSON.stringify(rawTreeGridHoneycombReport,null,2)+'\n');
  assert.ok(gridMatches,'Raw strong-tree grid must match the rectilinear role paths and positive mid-web envelope in this fixture');
  assert.ok(honeycombDistinct,'Raw strong-tree honeycomb must produce distinct positive multi-level mid-web paths with unchanged model outer walls');

  // Witness the newly admitted grid token and the already admitted honeycomb
  // token in independent restricted strong-tree sessions against raw oracles.
  const restrictedGridHoneycombMeasurements=[];
  for(const pattern of ['rectilinear-grid','honeycomb']){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,pattern,'rectilinear',0.2,0.2,0.2,undefined,undefined,0,'tree(auto)','tree_strong',5,40,5,5,0);
    restrictedGridHoneycombMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const gridHoneycombOracles=[treeGrid,treeHoneycomb];
  const restrictedGridHoneycombCases=['rectilinear-grid','honeycomb'].map((pattern,i)=>({
    requested_base_pattern:pattern,mid_web_envelope:midSupportEnvelope(restrictedGridHoneycombMeasurements[i]),
    ...compareRestrictedSphereFlow(gridHoneycombOracles[i],restrictedGridHoneycombMeasurements[i])
  }));
  const restrictedGridAlias=compareRestrictedSphereFlow(restrictedTreeFillMeasurements[0],restrictedGridHoneycombMeasurements[0]).matches;
  const restrictedHoneycombEffect=rawTreeTypeEffect(restrictedTreeFillMeasurements[0],restrictedGridHoneycombMeasurements[1]);
  const restrictedGridHoneycombReport={fixture:rawTreeGridHoneycombReport.fixture,requested_type:'tree(auto)',requested_style:'tree_strong',
    cases:restrictedGridHoneycombCases,grid_matches_rectilinear:restrictedGridAlias,honeycomb_distinct_from_rectilinear:restrictedHoneycombEffect,
    observed:restrictedGridHoneycombCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(gridHoneycombOracles[i])))&&restrictedGridAlias&&restrictedHoneycombEffect,
    internal_infill_geometry_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_STRONG_TREE_GRID_HONEYCOMB '+JSON.stringify(restrictedGridHoneycombReport));
  await writeFile(parityDir+'/restricted-strong-tree-grid-honeycomb.json',JSON.stringify(restrictedGridHoneycombReport,null,2)+'\n');
  assert.ok(restrictedGridHoneycombReport.observed,'Restricted grid and honeycomb must match independent raw role geometry/E per XY and preserve observed pattern effects');

  // Organic is the upstream default tree style, but explicit admission and
  // Organic-specific geometry controls are not yet witnessed by this adapter.
  // Keep the same C-solid and support controls as the raw default-tree oracle.
  const organicMeasurements=[];
  for(const diameter of [undefined,2,5]){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter);
    organicMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const organicDefault=rawSupportTypeMeasurements[1];
  const organicAlias=compareRestrictedSphereFlow(organicDefault,organicMeasurements[0]);
  const organicDefaultEnvelope=midSupportEnvelope(organicDefault);
  const organicExplicitEnvelope=midSupportEnvelope(organicMeasurements[0]);
  const organicAliasMatches=organicAlias.matches&&!!organicDefaultEnvelope&&!!organicExplicitEnvelope&&
    JSON.stringify(organicDefaultEnvelope)===JSON.stringify(organicExplicitEnvelope);
  const organicDiameterEffect=rawTreeTypeEffect(organicMeasurements[1],organicMeasurements[2]);
  const organicRawReport={fixture:rawSupportTypeReport.fixture,requested_type:'tree(auto)',requested_style:'organic',
    default_style_alias_matches:organicAliasMatches,alias_comparison:organicAlias,
    cases:[null,2,5].map((diameter,i)=>({requested_organic_branch_diameter_mm:diameter,
      mid_web_envelope:midSupportEnvelope(organicMeasurements[i]),
      support_strokes:organicMeasurements[i]?.support?.geometry?.length??null,
      support_xy_mm:organicMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:organicMeasurements[i]?.support?.e_mm??null})),
    diameter_changes_mid_web:organicDiameterEffect,observed:organicAliasMatches&&organicDiameterEffect,
    restricted_admission:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_STYLE_DIAMETER '+JSON.stringify(organicRawReport));
  await writeFile(parityDir+'/raw-organic-style-diameter.json',JSON.stringify(organicRawReport,null,2)+'\n');
  assert.ok(organicAliasMatches,'Explicit Organic must match default tree geometry and E/XY in the raw C-solid fixture');
  assert.ok(organicDiameterEffect,'Organic-specific branch diameter must change positive multi-level mid-web paths with unchanged outer walls');

  // Independently slice all three Organic cases through the restricted adapter.
  const restrictedOrganic=[];
  for(const diameter of [undefined,2,5]){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter);
    restrictedOrganic.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicCases=[null,2,5].map((diameter,i)=>({
    requested_organic_branch_diameter_mm:diameter,
    mid_web_envelope:midSupportEnvelope(restrictedOrganic[i]),
    ...compareRestrictedSphereFlow(organicMeasurements[i],restrictedOrganic[i])
  }));
  const restrictedOrganicReport={fixture:organicRawReport.fixture,cases:restrictedOrganicCases,
    observed:restrictedOrganicCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicMeasurements[i])))&&rawTreeTypeEffect(restrictedOrganic[1],restrictedOrganic[2]),
    branch_diameter_measured:false,tree_topology_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_STYLE_DIAMETER '+JSON.stringify(restrictedOrganicReport));
  await writeFile(parityDir+'/restricted-organic-style-diameter.json',JSON.stringify(restrictedOrganicReport,null,2)+'\n');
  assert.ok(restrictedOrganicReport.observed,'Restricted Organic style and diameter must match independent raw role geometry/E per XY and preserve the diameter effect');

  // Raw Organic-specific node spacing: keep all other settings identical to
  // the explicit 2 mm diameter oracle. Keep raw sessions independent of the adapter.
  const organicDistanceMeasurements=[];
  for(const distance of [1,5]){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,distance);
    organicDistanceMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const organicDistanceDefault=compareRestrictedSphereFlow(organicMeasurements[1],organicDistanceMeasurements[0]);
  const organicDistanceDefaultEnvelope=midSupportEnvelope(organicDistanceMeasurements[0]);
  const organicDistanceDefaultMatches=organicDistanceDefault.matches&&!!organicDistanceDefaultEnvelope&&
    JSON.stringify(organicDistanceDefaultEnvelope)===JSON.stringify(midSupportEnvelope(organicMeasurements[1]));
  const organicDistanceEffect=rawTreeTypeEffect(organicDistanceMeasurements[0],organicDistanceMeasurements[1]);
  const organicDistanceReport={fixture:organicRawReport.fixture,requested_style:'organic',fixed_organic_branch_diameter_mm:2,
    varied_key:'tree_support_branch_distance_organic',default_matches_explicit_one:organicDistanceDefaultMatches,
    default_comparison:organicDistanceDefault,cases:[1,5].map((distance,i)=>({
      requested_organic_branch_distance_mm:distance,mid_web_envelope:midSupportEnvelope(organicDistanceMeasurements[i]),
      support_strokes:organicDistanceMeasurements[i]?.support?.geometry?.length??null,
      support_xy_mm:organicDistanceMeasurements[i]?.support?.xy_mm??null,
      support_e_mm:organicDistanceMeasurements[i]?.support?.e_mm??null})),
    distance_changes_mid_web:organicDistanceEffect,observed:organicDistanceDefaultMatches&&organicDistanceEffect,
    restricted_admission:false,actual_node_distance_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_BRANCH_DISTANCE '+JSON.stringify(organicDistanceReport));
  await writeFile(parityDir+'/raw-organic-branch-distance.json',JSON.stringify(organicDistanceReport,null,2)+'\n');
  assert.ok(organicDistanceDefaultMatches,'Explicit Organic branch distance 1 mm must match the omitted default in the same fixture');
  assert.ok(organicDistanceEffect,'Organic-specific branch distance must change positive multi-level mid-web paths while retaining outer walls');

  // Independent restricted sessions must match the raw distance oracles.
  const restrictedOrganicDistance=[];
  for(const distance of [1,5]){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,distance);
    restrictedOrganicDistance.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicDistanceCases=[1,5].map((distance,i)=>({
    requested_organic_branch_distance_mm:distance,
    mid_web_envelope:midSupportEnvelope(restrictedOrganicDistance[i]),
    ...compareRestrictedSphereFlow(organicDistanceMeasurements[i],restrictedOrganicDistance[i])
  }));
  const restrictedOrganicDistanceReport={fixture:organicRawReport.fixture,fixed_organic_branch_diameter_mm:2,cases:restrictedOrganicDistanceCases,
    observed:restrictedOrganicDistanceCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicDistanceMeasurements[i])))&&rawTreeTypeEffect(restrictedOrganicDistance[0],restrictedOrganicDistance[1]),
    actual_node_distance_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_BRANCH_DISTANCE '+JSON.stringify(restrictedOrganicDistanceReport));
  await writeFile(parityDir+'/restricted-organic-branch-distance.json',JSON.stringify(restrictedOrganicDistanceReport,null,2)+'\n');
  assert.ok(restrictedOrganicDistanceReport.observed,'Restricted Organic branch distance must match independent raw role geometry/E per XY and preserve the distance effect');

  // Raw Organic maximum branch angle, keeping diameter 2 mm and distance
  // 1 mm fixed. Both alternative angles exceed the upstream preferred 25 deg,
  // avoiding a simultaneous change from the preferred-angle clamp.
  const organicAngleValues=[40,30,55],organicAngleMeasurements=[];
  for(const angle of organicAngleValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,angle);
    organicAngleMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const organicAngleAlias=compareRestrictedSphereFlow(organicDistanceMeasurements[0],organicAngleMeasurements[0]);
  const organicAngleAliasEnvelope=midSupportEnvelope(organicAngleMeasurements[0]);
  const organicAngleAliasMatches=organicAngleAlias.matches&&!!organicAngleAliasEnvelope&&
    JSON.stringify(organicAngleAliasEnvelope)===JSON.stringify(midSupportEnvelope(organicDistanceMeasurements[0]));
  const organicAngleCases=organicAngleValues.map((angle,i)=>({
    requested_organic_branch_angle_deg:angle,mid_web_envelope:midSupportEnvelope(organicAngleMeasurements[i]),
    support_strokes:organicAngleMeasurements[i]?.support?.geometry?.length??null,
    support_xy_mm:organicAngleMeasurements[i]?.support?.xy_mm??null,
    support_e_mm:organicAngleMeasurements[i]?.support?.e_mm??null,
    changes_mid_web_vs_40:i===0?false:rawTreeTypeEffect(organicAngleMeasurements[0],organicAngleMeasurements[i]),
    outer_wall_matches:!!organicAngleMeasurements[0]?.['outer wall']&&!!organicAngleMeasurements[i]?.['outer wall']&&
      compareRestrictedSphereFlow({'outer wall':organicAngleMeasurements[0]['outer wall']},{'outer wall':organicAngleMeasurements[i]['outer wall']}).matches
  }));
  const organicAngleReport={fixture:organicRawReport.fixture,requested_style:'organic',
    varied_key:'tree_support_branch_angle_organic',fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,
    default_preferred_angle_deg:25,default_matches_explicit_40:organicAngleAliasMatches,default_comparison:organicAngleAlias,
    cases:organicAngleCases,observed:organicAngleAliasMatches&&organicAngleCases.every(c=>!!c.mid_web_envelope&&c.outer_wall_matches)&&
      organicAngleCases.slice(1).some(c=>c.changes_mid_web_vs_40),
    restricted_admission:false,actual_branch_angle_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_BRANCH_ANGLE '+JSON.stringify(organicAngleReport));
  await writeFile(parityDir+'/raw-organic-branch-angle.json',JSON.stringify(organicAngleReport,null,2)+'\n');
  assert.ok(organicAngleReport.observed,'Organic maximum branch angle must preserve the default alias and outer walls, and at least one alternative must change positive multi-level mid-web paths');

  // Independently sliced restricted maximum-angle cases: all three values
  // were observed in the raw C-solid, with both alternatives changing paths.
  const restrictedOrganicAngle=[];
  for(const angle of organicAngleValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,angle);
    restrictedOrganicAngle.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicAngleCases=organicAngleValues.map((angle,i)=>({
    requested_organic_branch_angle_deg:angle,mid_web_envelope:midSupportEnvelope(restrictedOrganicAngle[i]),
    ...compareRestrictedSphereFlow(organicAngleMeasurements[i],restrictedOrganicAngle[i])
  }));
  const restrictedOrganicAngleReport={fixture:organicRawReport.fixture,fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,
    cases:restrictedOrganicAngleCases,
    observed:restrictedOrganicAngleCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicAngleMeasurements[i])))&&
      restrictedOrganicAngle.slice(1).every(m=>rawTreeTypeEffect(restrictedOrganicAngle[0],m)),
    actual_branch_angle_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_BRANCH_ANGLE '+JSON.stringify(restrictedOrganicAngleReport));
  await writeFile(parityDir+'/restricted-organic-branch-angle.json',JSON.stringify(restrictedOrganicAngleReport,null,2)+'\n');
  assert.ok(restrictedOrganicAngleReport.observed,'Restricted Organic maximum angle must match independent raw role geometry/E per XY and preserve both witnessed angle effects');

  // Raw Organic preferred angle: keep maximum 40 degrees, diameter 2 mm
  // and distance 1 mm fixed. All tested preferred values avoid the max clamp.
  const organicPreferredValues=[25,10,35],organicPreferredMeasurements=[];
  for(const preferred of organicPreferredValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,preferred);
    organicPreferredMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const organicPreferredAlias=compareRestrictedSphereFlow(organicAngleMeasurements[0],organicPreferredMeasurements[0]);
  const organicPreferredEnvelope=midSupportEnvelope(organicPreferredMeasurements[0]);
  const organicPreferredAliasMatches=organicPreferredAlias.matches&&!!organicPreferredEnvelope&&
    JSON.stringify(organicPreferredEnvelope)===JSON.stringify(midSupportEnvelope(organicAngleMeasurements[0]));
  const organicPreferredCases=organicPreferredValues.map((preferred,i)=>({
    requested_preferred_angle_deg:preferred,mid_web_envelope:midSupportEnvelope(organicPreferredMeasurements[i]),
    support_strokes:organicPreferredMeasurements[i]?.support?.geometry?.length??null,
    support_xy_mm:organicPreferredMeasurements[i]?.support?.xy_mm??null,
    support_e_mm:organicPreferredMeasurements[i]?.support?.e_mm??null,
    changes_mid_web_vs_25:i===0?false:rawTreeTypeEffect(organicPreferredMeasurements[0],organicPreferredMeasurements[i]),
    outer_wall_matches:!!organicPreferredMeasurements[0]?.['outer wall']&&!!organicPreferredMeasurements[i]?.['outer wall']&&
      compareRestrictedSphereFlow({'outer wall':organicPreferredMeasurements[0]['outer wall']},{'outer wall':organicPreferredMeasurements[i]['outer wall']}).matches
  }));
  const organicPreferredReport={fixture:organicRawReport.fixture,requested_style:'organic',
    varied_key:'tree_support_angle_slow',fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,
    fixed_maximum_angle_deg:40,default_matches_explicit_25:organicPreferredAliasMatches,default_comparison:organicPreferredAlias,
    cases:organicPreferredCases,observed:organicPreferredAliasMatches&&organicPreferredCases.every(c=>!!c.mid_web_envelope&&c.outer_wall_matches)&&
      organicPreferredCases.slice(1).some(c=>c.changes_mid_web_vs_25),
    restricted_admission:false,actual_branch_angle_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_PREFERRED_ANGLE '+JSON.stringify(organicPreferredReport));
  await writeFile(parityDir+'/raw-organic-preferred-angle.json',JSON.stringify(organicPreferredReport,null,2)+'\n');
  assert.ok(organicPreferredReport.observed,'Organic preferred branch angle must preserve the default alias and outer walls, and at least one alternative must change positive multi-level mid-web paths');

  // Independent restricted preferred-angle sessions against the raw oracle.
  const restrictedOrganicPreferred=[];
  for(const preferred of organicPreferredValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,preferred);
    restrictedOrganicPreferred.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicPreferredCases=organicPreferredValues.map((preferred,i)=>({
    requested_preferred_angle_deg:preferred,mid_web_envelope:midSupportEnvelope(restrictedOrganicPreferred[i]),
    ...compareRestrictedSphereFlow(organicPreferredMeasurements[i],restrictedOrganicPreferred[i])
  }));
  const restrictedOrganicPreferredReport={fixture:organicRawReport.fixture,fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,fixed_maximum_angle_deg:40,
    cases:restrictedOrganicPreferredCases,
    observed:restrictedOrganicPreferredCases.every((c,i)=>c.matches&&!!c.mid_web_envelope&&JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicPreferredMeasurements[i])))&&
      restrictedOrganicPreferred.slice(1).every(m=>rawTreeTypeEffect(restrictedOrganicPreferred[0],m)),
    actual_branch_angle_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_PREFERRED_ANGLE '+JSON.stringify(restrictedOrganicPreferredReport));
  await writeFile(parityDir+'/restricted-organic-preferred-angle.json',JSON.stringify(restrictedOrganicPreferredReport,null,2)+'\n');
  assert.ok(restrictedOrganicPreferredReport.observed,'Restricted Organic preferred angle must match independent raw role geometry/E per XY and preserve both witnessed effects');

  // Raw Organic tip diameter: keep all previously witnessed branch controls
  // fixed. Upstream clamps the tip to the branch diameter (2 mm here).
  const organicTipValues=[0.8,0.6,1.2],organicTipMeasurements=[];
  for(const tip of organicTipValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,tip);
    organicTipMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  // Inspect actual planar support deposition near the underside (Z16),
  // rather than relying on the requested option or first-layer brim.
  const organicTipUpper=m=>(m?.support?.geometry??[]).filter(g=>{
    const [[x1,y1,z1],[x2,y2,z2]]=g.split('/').map(v=>v.split(',').map(Number));
    return z1===z2&&z1>=13000&&z1<16000&&(x1!==x2||y1!==y2);
  }).sort();
  const organicTipAlias=compareRestrictedSphereFlow(organicPreferredMeasurements[0],organicTipMeasurements[0]);
  const organicTipBaseline=organicTipMeasurements[0],organicTipUpperBaseline=organicTipUpper(organicTipBaseline);
  const organicTipCases=organicTipValues.map((tip,i)=>{
    const m=organicTipMeasurements[i],upper=organicTipUpper(m);
    return {requested_tip_diameter_mm:tip,mid_web_envelope:midSupportEnvelope(m),
      upper_strokes:upper.length,upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      support_strokes:m?.support?.geometry?.length??null,support_xy_mm:m?.support?.xy_mm??null,
      support_e_mm:m?.support?.e_mm??null,
      changes_upper_vs_default:i>0&&JSON.stringify(upper)!==JSON.stringify(organicTipUpperBaseline),
      changes_mid_web_vs_default:i>0&&rawTreeTypeEffect(organicTipBaseline,m),
      outer_wall_matches:!!organicTipBaseline?.['outer wall']&&!!m?.['outer wall']&&
        compareRestrictedSphereFlow({'outer wall':organicTipBaseline['outer wall']},{'outer wall':m['outer wall']}).matches};
  });
  const organicTipReport={fixture:organicRawReport.fixture,requested_style:'organic',
    varied_key:'tree_support_tip_diameter',fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,
    fixed_maximum_angle_deg:40,fixed_preferred_angle_deg:25,
    default_matches_explicit_0_8:organicTipAlias.matches,default_comparison:organicTipAlias,
    cases:organicTipCases,observed:organicTipAlias.matches&&organicTipCases.every(c=>!!c.mid_web_envelope&&
      c.outer_wall_matches&&c.upper_strokes>0&&c.upper_levels>=2&&c.support_xy_mm>0&&c.support_e_mm>0)&&
      organicTipCases.slice(1).some(c=>c.changes_upper_vs_default||c.changes_mid_web_vs_default),
    restricted_admission:false,actual_tip_diameter_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_TIP_DIAMETER '+JSON.stringify(organicTipReport));
  await writeFile(parityDir+'/raw-organic-tip-diameter.json',JSON.stringify(organicTipReport,null,2)+'\n');
  assert.ok(organicTipReport.observed,'Organic tip diameter must preserve the default alias and outer walls, and at least one alternate must change positive support deposition near the roof or in the mid-web');

  // Independent restricted tip cases, including the near-roof geometry.
  const restrictedOrganicTip=[];
  for(const tip of organicTipValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,tip);
    restrictedOrganicTip.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicTipCases=organicTipValues.map((tip,i)=>{
    const m=restrictedOrganicTip[i],upper=organicTipUpper(m);
    return {requested_tip_diameter_mm:tip,mid_web_envelope:midSupportEnvelope(m),
      upper_strokes:upper.length,upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      upper_matches_raw:JSON.stringify(upper)===JSON.stringify(organicTipUpper(organicTipMeasurements[i])),
      ...compareRestrictedSphereFlow(organicTipMeasurements[i],m)};
  });
  const restrictedOrganicTipReport={fixture:organicRawReport.fixture,fixed_organic_branch_diameter_mm:2,
    fixed_organic_branch_distance_mm:1,fixed_maximum_angle_deg:40,fixed_preferred_angle_deg:25,
    cases:restrictedOrganicTipCases,observed:restrictedOrganicTipCases.every((c,i)=>c.matches&&
      c.upper_matches_raw&&c.upper_strokes>0&&c.upper_levels>=2&&!!c.mid_web_envelope&&
      JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicTipMeasurements[i])))&&
      restrictedOrganicTip.slice(1).every(m=>rawTreeTypeEffect(restrictedOrganicTip[0],m)&&
        JSON.stringify(organicTipUpper(m))!==JSON.stringify(organicTipUpper(restrictedOrganicTip[0]))),
    actual_tip_diameter_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_TIP_DIAMETER '+JSON.stringify(restrictedOrganicTipReport));
  await writeFile(parityDir+'/restricted-organic-tip-diameter.json',JSON.stringify(restrictedOrganicTipReport,null,2)+'\n');
  assert.ok(restrictedOrganicTipReport.observed,'Restricted Organic tip diameter must match independent raw role geometry/E per XY, near-roof strokes and mid-web envelope, and preserve both alternate effects');

  // Raw Organic branch density is a percent, not a scalar distance.
  // Hold the tip and all previously witnessed branch controls constant.
  const organicDensityValues=[30,5,35],organicDensityMeasurements=[];
  for(const density of organicDensityValues){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,0.8,density);
    organicDensityMeasurements.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const organicDensityBaseline=organicDensityMeasurements[0],organicDensityUpper=organicTipUpper(organicDensityBaseline);
  const organicDensityAlias=compareRestrictedSphereFlow(organicTipMeasurements[0],organicDensityBaseline);
  const organicDensityCases=organicDensityValues.map((density,i)=>{
    const m=organicDensityMeasurements[i],upper=organicTipUpper(m);
    return {requested_branch_density_percent:density,mid_web_envelope:midSupportEnvelope(m),
      upper_strokes:upper.length,upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      support_strokes:m?.support?.geometry?.length??null,support_xy_mm:m?.support?.xy_mm??null,
      support_e_mm:m?.support?.e_mm??null,
      changes_upper_vs_30:i>0&&JSON.stringify(upper)!==JSON.stringify(organicDensityUpper),
      changes_mid_web_vs_30:i>0&&rawTreeTypeEffect(organicDensityBaseline,m),
      outer_wall_matches:!!organicDensityBaseline?.['outer wall']&&!!m?.['outer wall']&&
        compareRestrictedSphereFlow({'outer wall':organicDensityBaseline['outer wall']},{'outer wall':m['outer wall']}).matches};
  });
  const organicDensityReport={fixture:organicRawReport.fixture,requested_style:'organic',
    varied_key:'tree_support_top_rate',fixed_organic_branch_diameter_mm:2,fixed_organic_branch_distance_mm:1,
    fixed_maximum_angle_deg:40,fixed_preferred_angle_deg:25,fixed_tip_diameter_mm:0.8,
    default_matches_explicit_30:organicDensityAlias.matches,default_comparison:organicDensityAlias,
    cases:organicDensityCases,observed:organicDensityAlias.matches&&organicDensityCases.every(c=>!!c.mid_web_envelope&&
      c.outer_wall_matches&&c.upper_strokes>0&&c.upper_levels>=2&&c.support_xy_mm>0&&c.support_e_mm>0)&&
      organicDensityCases.slice(1).some(c=>c.changes_upper_vs_30||c.changes_mid_web_vs_30),
    restricted_admission:false,actual_tip_density_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_BRANCH_DENSITY '+JSON.stringify(organicDensityReport));
  await writeFile(parityDir+'/raw-organic-branch-density.json',JSON.stringify(organicDensityReport,null,2)+'\n');
  assert.ok(organicDensityReport.observed,'Organic branch density must preserve the default alias and outer walls, and at least one alternative must change positive support deposition near the roof or in the mid-web');

  // Independent restricted percent cases, compared against raw sessions.
  const restrictedOrganicDensity=[];
  for(const density of organicDensityValues){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,0.8,density);
    restrictedOrganicDensity.push(measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']));
  }
  const restrictedOrganicDensityCases=organicDensityValues.map((density,i)=>{
    const m=restrictedOrganicDensity[i],upper=organicTipUpper(m);
    return {requested_branch_density_percent:density,mid_web_envelope:midSupportEnvelope(m),
      upper_strokes:upper.length,upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      upper_matches_raw:JSON.stringify(upper)===JSON.stringify(organicTipUpper(organicDensityMeasurements[i])),
      ...compareRestrictedSphereFlow(organicDensityMeasurements[i],m)};
  });
  const restrictedOrganicDensityReport={fixture:organicRawReport.fixture,fixed_organic_branch_diameter_mm:2,
    fixed_organic_branch_distance_mm:1,fixed_maximum_angle_deg:40,fixed_preferred_angle_deg:25,fixed_tip_diameter_mm:0.8,
    cases:restrictedOrganicDensityCases,observed:restrictedOrganicDensityCases.every((c,i)=>c.matches&&
      c.upper_matches_raw&&c.upper_strokes>0&&c.upper_levels>=2&&!!c.mid_web_envelope&&
      JSON.stringify(c.mid_web_envelope)===JSON.stringify(midSupportEnvelope(organicDensityMeasurements[i])))&&
      restrictedOrganicDensity.slice(1).every(m=>rawTreeTypeEffect(restrictedOrganicDensity[0],m)&&
        JSON.stringify(organicTipUpper(m))!==JSON.stringify(organicTipUpper(restrictedOrganicDensity[0]))),
    actual_tip_density_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_BRANCH_DENSITY '+JSON.stringify(restrictedOrganicDensityReport));
  await writeFile(parityDir+'/restricted-organic-branch-density.json',JSON.stringify(restrictedOrganicDensityReport,null,2)+'\n');
  assert.ok(restrictedOrganicDensityReport.observed,'Restricted Organic branch density must match independent raw role geometry/E per XY, near-roof strokes and mid-web envelope, and preserve both alternate effects');


  // Witness two paired controls before relaxing the one-factor adapter guards.
  // Reuse the already independent one-factor oracles rather than re-slicing
  // the full factorial grid. A paired effect need not be additive.
  const organicPairs=[
    {id:'diameter-distance',diameter:5,distance:5,maximum:40,preferred:25,
      singleA:organicMeasurements[2],singleB:organicDistanceMeasurements[1]},
    {id:'maximum-preferred-angle',diameter:2,distance:1,maximum:55,preferred:35,
      singleA:organicAngleMeasurements[2],singleB:organicPreferredMeasurements[2]}
  ];
  const organicPairCases=[],organicPairMeasurements=[];
  for(const {id,diameter,distance,maximum,preferred,singleA,singleB} of organicPairs){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter,distance,maximum,preferred,0.8,30);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const upper=organicTipUpper(m);
    organicPairMeasurements.push(m);
    const baseline=organicDensityBaseline;
    const outerWallMatches=!!baseline?.['outer wall']&&!!m?.['outer wall']&&
      compareRestrictedSphereFlow({'outer wall':baseline['outer wall']},{'outer wall':m['outer wall']}).matches;
    const envelope=midSupportEnvelope(m);
    const changes=(reference)=>!!reference&&!!m&&
      (rawTreeTypeEffect(reference,m)||JSON.stringify(organicTipUpper(reference))!==JSON.stringify(upper));
    organicPairCases.push({id,diameter_mm:diameter,distance_mm:distance,maximum_deg:maximum,preferred_deg:preferred,
      tip_mm:0.8,density_percent:30,mid_web_envelope:envelope,upper_strokes:upper.length,
      upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      support_strokes:m?.support?.geometry?.length??null,support_xy_mm:m?.support?.xy_mm??null,
      support_e_mm:m?.support?.e_mm??null,outer_wall_matches:outerWallMatches,
      changes_vs_baseline:changes(baseline),changes_vs_first_only:changes(singleA),changes_vs_second_only:changes(singleB)});
  }
  const organicPairReport={fixture:organicRawReport.fixture,cases:organicPairCases,
    observed:organicPairCases.every(c=>c.outer_wall_matches&&c.changes_vs_baseline&&
      !!c.mid_web_envelope&&c.upper_strokes>0&&c.upper_levels>=2&&c.support_xy_mm>0&&c.support_e_mm>0),
    restricted_admission:false,branch_geometry_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_PAIRED_GEOMETRY '+JSON.stringify(organicPairReport));
  await writeFile(parityDir+'/raw-organic-paired-geometry.json',JSON.stringify(organicPairReport,null,2)+'\n');
  assert.ok(organicPairReport.observed,'Paired Organic controls must preserve model outer walls and generate changed positive multi-level support relative to the baseline');

  // Independent restricted sessions must preserve each exact paired witness.
  const restrictedOrganicPairCases=[];
  for(const [i,{id,diameter,distance,maximum,preferred}] of organicPairs.entries()){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter,distance,maximum,preferred,0.8,30);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const raw=organicPairMeasurements[i],upper=organicTipUpper(m),envelope=midSupportEnvelope(m);
    restrictedOrganicPairCases.push({id,diameter_mm:diameter,distance_mm:distance,maximum_deg:maximum,preferred_deg:preferred,
      mid_web_envelope:envelope,upper_strokes:upper.length,
      upper_matches_raw:JSON.stringify(upper)===JSON.stringify(organicTipUpper(raw)),
      mid_web_matches_raw:!!envelope&&JSON.stringify(envelope)===JSON.stringify(midSupportEnvelope(raw)),
      ...compareRestrictedSphereFlow(raw,m)});
  }
  const restrictedOrganicPairReport={fixture:organicRawReport.fixture,cases:restrictedOrganicPairCases,
    observed:restrictedOrganicPairCases.length===2&&restrictedOrganicPairCases.every(c=>c.matches&&c.upper_strokes>0&&c.upper_matches_raw&&c.mid_web_matches_raw),
    branch_geometry_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_PAIRED_GEOMETRY '+JSON.stringify(restrictedOrganicPairReport));
  await writeFile(parityDir+'/restricted-organic-paired-geometry.json',JSON.stringify(restrictedOrganicPairReport,null,2)+'\n');
  assert.ok(restrictedOrganicPairReport.observed,'Both exact Organic pairs must match independent raw role geometry/E per XY, exact upper strokes and mid-web envelope');

  // Tip size and top density both influence the Organic roof sampling.
  // Retain independent raw measurements for the restricted forwarding oracle.
  const organicTipDensityPairs=[
    {tip:0.6,density:5,index:1},
    {tip:1.2,density:35,index:2}
  ];
  const organicTipDensityPairCases=[],organicTipDensityPairMeasurements=[];
  for(const {tip,density,index} of organicTipDensityPairs){
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,tip,density);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const upper=organicTipUpper(m),envelope=midSupportEnvelope(m);
    organicTipDensityPairMeasurements.push(m);
    const baseline=organicDensityBaseline;
    const changes=reference=>!!reference&&!!m&&
      (rawTreeTypeEffect(reference,m)||JSON.stringify(organicTipUpper(reference))!==JSON.stringify(upper));
    organicTipDensityPairCases.push({tip_mm:tip,density_percent:density,mid_web_envelope:envelope,
      upper_strokes:upper.length,upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      support_strokes:m?.support?.geometry?.length??null,support_xy_mm:m?.support?.xy_mm??null,
      support_e_mm:m?.support?.e_mm??null,
      outer_wall_matches:!!baseline?.['outer wall']&&!!m?.['outer wall']&&
        compareRestrictedSphereFlow({'outer wall':baseline['outer wall']},{'outer wall':m['outer wall']}).matches,
      changes_vs_baseline:changes(baseline),changes_vs_tip_only:changes(organicTipMeasurements[index]),
      changes_vs_density_only:changes(organicDensityMeasurements[index])});
  }
  const organicTipDensityPairReport={fixture:organicRawReport.fixture,cases:organicTipDensityPairCases,
    observed:organicTipDensityPairCases.length===2&&organicTipDensityPairCases.every(c=>
      c.outer_wall_matches&&c.changes_vs_baseline&&!!c.mid_web_envelope&&c.mid_web_envelope.z_levels>=2&&
      c.upper_strokes>0&&c.upper_levels>=2&&c.support_xy_mm>0&&c.support_e_mm>0),
    restricted_admission:false,actual_tip_density_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_TIP_DENSITY_PAIRS '+JSON.stringify(organicTipDensityPairReport));
  await writeFile(parityDir+'/raw-organic-tip-density-pairs.json',JSON.stringify(organicTipDensityPairReport,null,2)+'\n');
  assert.ok(organicTipDensityPairReport.observed,'Organic tip/density pairs must preserve model outer walls and change positive multi-level support versus baseline');

  const restrictedOrganicTipDensityPairCases=[];
  for(const [i,{tip,density}] of organicTipDensityPairs.entries()){
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,2,1,40,25,tip,density);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const raw=organicTipDensityPairMeasurements[i],upper=organicTipUpper(m),envelope=midSupportEnvelope(m);
    restrictedOrganicTipDensityPairCases.push({tip_mm:tip,density_percent:density,
      mid_web_envelope:envelope,upper_strokes:upper.length,
      upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      upper_matches_raw:JSON.stringify(upper)===JSON.stringify(organicTipUpper(raw)),
      mid_web_matches_raw:!!envelope&&JSON.stringify(envelope)===JSON.stringify(midSupportEnvelope(raw)),
      ...compareRestrictedSphereFlow(raw,m)});
  }
  const restrictedOrganicTipDensityPairReport={fixture:organicRawReport.fixture,cases:restrictedOrganicTipDensityPairCases,
    observed:restrictedOrganicTipDensityPairCases.length===2&&restrictedOrganicTipDensityPairCases.every(c=>
      c.matches&&c.upper_matches_raw&&c.mid_web_matches_raw&&c.upper_strokes>0&&c.upper_levels>=2&&c.mid_web_envelope.z_levels>=2),
    actual_tip_density_measured:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_TIP_DENSITY_PAIRS '+JSON.stringify(restrictedOrganicTipDensityPairReport));
  await writeFile(parityDir+'/restricted-organic-tip-density-pairs.json',JSON.stringify(restrictedOrganicTipDensityPairReport,null,2)+'\n');
  assert.ok(restrictedOrganicTipDensityPairReport.observed,'Both exact Organic tip/density pairs must match independent raw role geometry/E per XY, upper strokes and mid-web envelope');

  // Interior fractional values across all six controls: independent raw oracle.
  // Two original witnesses plus interior/cross-corner differential samples.
  // Finite samples do not prove individual effects or an entire range.
  const organicFractionalTuples=[
    {diameter:2.5,distance:1.5,maximum:42.5,preferred:27.5,tip:0.9,density:22.5},
    {diameter:3.5,distance:3.5,maximum:47.5,preferred:32.5,tip:1.1,density:32.5},
    {diameter:3.125,distance:2.625,maximum:44.375,preferred:29.125,tip:1.025,density:27.375},
    {diameter:2.5,distance:3.5,maximum:47.5,preferred:27.5,tip:1.1,density:22.5},
    {diameter:3.5,distance:1.5,maximum:42.5,preferred:32.5,tip:0.9,density:32.5},
    // Bridge the old fractional box to the already witnessed default geometry.
    {diameter:2.25,distance:1.25,maximum:41.25,preferred:26.25,tip:0.85,density:27.375},
    {diameter:2,distance:3.5,maximum:40,preferred:32.5,tip:1.1,density:22.5},
    {diameter:3.5,distance:1,maximum:47.5,preferred:25,tip:0.8,density:32.5},
    // Expand only the density dimension to its upstream literal limits.
    {diameter:2.25,distance:1.25,maximum:41.25,preferred:26.25,tip:0.85,density:5},
    {diameter:3.125,distance:2.625,maximum:44.375,preferred:29.125,tip:1.025,density:17.125},
    {diameter:3.5,distance:1,maximum:47.5,preferred:25,tip:0.8,density:35},
    // Connect bounded spacing to the previously witnessed 5 mm value.
    {diameter:2.25,distance:3.501,maximum:41.25,preferred:26.25,tip:0.85,density:5},
    {diameter:3.125,distance:4.25,maximum:44.375,preferred:29.125,tip:1.025,density:17.125},
    {diameter:3.25,distance:5,maximum:47.5,preferred:25.25,tip:0.95,density:35},
    // Same remaining controls as the three spacing samples; vary only diameter.
    {diameter:3.501,distance:3.501,maximum:41.25,preferred:26.25,tip:0.85,density:5},
    {diameter:4.25,distance:4.25,maximum:44.375,preferred:29.125,tip:1.025,density:17.125},
    {diameter:5,distance:5,maximum:47.5,preferred:25.25,tip:0.95,density:35},
    // Same remaining controls as the diameter samples; vary only maximum angle.
    {diameter:3.501,distance:3.501,maximum:47.501,preferred:26.25,tip:0.85,density:5},
    {diameter:4.25,distance:4.25,maximum:51.25,preferred:29.125,tip:1.025,density:17.125},
    {diameter:5,distance:5,maximum:55,preferred:25.25,tip:0.95,density:35},
    // Vary only preferred angle from the maximum-angle samples; both old edges crossed.
    {diameter:3.501,distance:3.501,maximum:47.501,preferred:10,tip:0.85,density:5},
    {diameter:4.25,distance:4.25,maximum:51.25,preferred:17.125,tip:1.025,density:17.125},
    {diameter:5,distance:5,maximum:55,preferred:35,tip:0.95,density:35},
    {diameter:3.501,distance:3.501,maximum:47.501,preferred:24.999,tip:0.85,density:5},
    {diameter:4.25,distance:4.25,maximum:51.25,preferred:32.501,tip:1.025,density:17.125},
    // Vary only the tip diameter, crossing both old edges.
    {diameter:3.501,distance:3.501,maximum:47.501,preferred:10,tip:0.6,density:5},
    {diameter:4.25,distance:4.25,maximum:51.25,preferred:17.125,tip:0.725,density:17.125},
    {diameter:5,distance:5,maximum:55,preferred:35,tip:1.2,density:35},
    {diameter:3.501,distance:3.501,maximum:47.501,preferred:24.999,tip:0.799,density:5},
    {diameter:4.25,distance:4.25,maximum:51.25,preferred:32.501,tip:1.101,density:17.125},
    // Previously rejected cross-pairs now fall within the complete bounded tuple.
    {diameter:2,distance:1,maximum:40,preferred:25,tip:0.6,density:35},
    {diameter:2,distance:1,maximum:40,preferred:25,tip:1.2,density:5}
  ];
  const organicFractionalCases=[],organicFractionalMeasurements=[];
  for(const tuple of organicFractionalTuples){
    const {diameter,distance,maximum,preferred,tip,density}=tuple;
    const code=await sliceBottomInterfaceFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,2,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter,distance,maximum,preferred,tip,density);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const baseline=organicDensityBaseline,upper=organicTipUpper(m),envelope=midSupportEnvelope(m);
    organicFractionalMeasurements.push(m);
    organicFractionalCases.push({tuple,mid_web_envelope:envelope,upper_strokes:upper.length,
      upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      support_strokes:m?.support?.geometry?.length??null,support_xy_mm:m?.support?.xy_mm??null,
      support_e_mm:m?.support?.e_mm??null,
      outer_wall_matches:!!baseline?.['outer wall']&&!!m?.['outer wall']&&
        compareRestrictedSphereFlow({'outer wall':baseline['outer wall']},{'outer wall':m['outer wall']}).matches,
      changes_vs_baseline:!!m&&(rawTreeTypeEffect(baseline,m)||
        JSON.stringify(organicTipUpper(baseline))!==JSON.stringify(upper))});
  }
  const [fractionalA,fractionalB]=organicFractionalMeasurements;
  const fractionalDistinct=!!fractionalA&&!!fractionalB&&(rawTreeTypeEffect(fractionalA,fractionalB)||
    JSON.stringify(organicTipUpper(fractionalA))!==JSON.stringify(organicTipUpper(fractionalB)));
  const organicFractionalReport={fixture:organicRawReport.fixture,cases:organicFractionalCases,
    distinct_joint_outputs:fractionalDistinct,
    observed:fractionalDistinct&&organicFractionalCases.length===organicFractionalTuples.length&&organicFractionalCases.every(c=>
      c.outer_wall_matches&&c.changes_vs_baseline&&!!c.mid_web_envelope&&c.mid_web_envelope.z_levels>=2&&
      c.upper_strokes>0&&c.upper_levels>=2&&c.support_xy_mm>0&&c.support_e_mm>0),
    individual_effects_verified:false,continuous_range_verified:false,restricted_admission:false,
    native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RAW_ORGANIC_FRACTIONAL_TUPLES '+JSON.stringify(organicFractionalReport));
  await writeFile(parityDir+'/raw-organic-fractional-tuples.json',JSON.stringify(organicFractionalReport,null,2)+'\n');
  assert.ok(organicFractionalReport.observed,'Fractional Organic tuples must preserve outer walls and produce distinct positive multi-level support paths');

  const restrictedOrganicFractionalCases=[];
  for(const [i,tuple] of organicFractionalTuples.entries()){
    const {diameter,distance,maximum,preferred,tip,density}=tuple;
    const code=await sliceRestrictedBottomFixture(0,0,0.5,'rectilinear','rectilinear',0.2,0.2,0.2,undefined,undefined,0,
      'tree(auto)','organic',undefined,undefined,undefined,undefined,undefined,diameter,distance,maximum,preferred,tip,density);
    const m=measureGapFlow(parseGcodeToolpaths(code),['outer wall','support']);
    const raw=organicFractionalMeasurements[i],upper=organicTipUpper(m),envelope=midSupportEnvelope(m);
    restrictedOrganicFractionalCases.push({tuple,mid_web_envelope:envelope,upper_strokes:upper.length,
      upper_levels:new Set(upper.map(g=>g.split('/')[0].split(',')[2])).size,
      upper_matches_raw:JSON.stringify(upper)===JSON.stringify(organicTipUpper(raw)),
      mid_web_matches_raw:!!envelope&&JSON.stringify(envelope)===JSON.stringify(midSupportEnvelope(raw)),
      ...compareRestrictedSphereFlow(raw,m)});
  }
  const restrictedOrganicFractionalReport={fixture:organicRawReport.fixture,cases:restrictedOrganicFractionalCases,
    observed:restrictedOrganicFractionalCases.length===organicFractionalTuples.length&&restrictedOrganicFractionalCases.every(c=>
      c.matches&&c.upper_matches_raw&&c.mid_web_matches_raw&&c.upper_strokes>0&&c.upper_levels>=2&&c.mid_web_envelope.z_levels>=2),
    continuous_range_verified:false,individual_effects_verified:false,native_desktop_parity:false,printer_ready:false};
  console.log('WASM_RESTRICTED_ORGANIC_FRACTIONAL_TUPLES '+JSON.stringify(restrictedOrganicFractionalReport));
  await writeFile(parityDir+'/restricted-organic-fractional-tuples.json',JSON.stringify(restrictedOrganicFractionalReport,null,2)+'\n');
  assert.ok(restrictedOrganicFractionalReport.observed,'All sampled bounded fractional Organic tuples must match independent raw role geometry/E per XY, upper strokes and mid-web envelope');

  // The same sphere and six settings through the restricted profile adapter.
  // The omitted angle retains the existing explicit-toggle 70-degree fallback.
  // No role multiplier is injected in the test-only native wrapper.
  const restrictedSphereFlowCases=[];
  for(const [i,c] of sphereFlowCases.entries()){
    const code=await sliceRestrictedSolidOverlap('30%',{
      layer_height:'0.25',wall_generator:'classic',wall_loops:'2',
      outer_wall_speed:'12',inner_wall_speed:'16',travel_speed:'50',
      sparse_infill_density:'20',bridge_speed:'40',enable_support:'1',
      support_line_width:'0.42',support_speed:'30',support_interface_speed:'30',
      set_other_flow_ratios:c.enabled?'1':'0',overhang_flow_ratio:String(c.overhang),
      support_flow_ratio:String(c.support),support_interface_flow_ratio:String(c.interface),
      first_layer_flow_ratio:'1',outer_wall_flow_ratio:'1',inner_wall_flow_ratio:'1',
      sparse_infill_flow_ratio:'1',internal_solid_infill_flow_ratio:'1',gap_fill_flow_ratio:'1',
      print_flow_ratio:'1',brim_type:'no_brim',skirt_loops:'0'},1,null,sphereFlowStl);
    const parsed=parseGcodeToolpaths(code),measured=measureSphereFlow(parsed);
    await writeFile(parityDir+'/restricted-sphere-flow-'+i+'.gcode',code);
    if(!measured)console.log('WASM_RESTRICTED_SPHERE_FLOW_MEASURE_REJECTED '+JSON.stringify({case:i,
      features:parsed.extrusionSegmentsByFeature,skippedMalformedMotion:parsed.skippedMalformedMotion,
      skippedArcs:parsed.skippedArcs,renderedArcs:parsed.renderedArcs}));
    restrictedSphereFlowCases.push({...c,...compareRestrictedSphereFlow(sphereFlowMeasurements[i],measured)});
  }
  console.log('WASM_RESTRICTED_SPHERE_ROLE_FLOW '+JSON.stringify(restrictedSphereFlowCases));
  await writeFile(parityDir+'/restricted-sphere-role-flow.json',JSON.stringify({
    cases:restrictedSphereFlowCases,native_desktop_parity:false,printer_ready:false},null,2)+'\n');
  assert.ok(restrictedSphereFlowCases.length===6&&restrictedSphereFlowCases.every(v=>v.matches),
    'Restricted sphere role flow must match direct API geometry and E/XY for all six cases');

  await writeFile(parityDir + '/wasm.gcode', wasmGcode, 'utf8');
  await writeFile(parityDir + '/wasm-gcode-summary.json', JSON.stringify({
    engine:'OrcaSlicer WASM candidate', version:'2.5.0', api:'0.7.0',
    fixture:'synthetic 12-triangle cube; generic PLA development profile only',
    source_stl_sha256:PARITY_CUBE_STL_SHA256,
    gcode_sha256:actualGcodeHash, bytes:Buffer.byteLength(wasmGcode,'utf8'),
    layers:parsedGcode.layers.length, extrusion_segments:parsedGcode.extrusions,
    travel_segments:parsedGcode.travels,
    gcode_deposition_placement_witness:wasmPlacement
  }, null, 2) + '\n');

  console.log('PASS: actual WASM G-code content: ' +
    parsedGcode.layers.length + ' layers, ' + parsedGcode.extrusions +
    ' extrusion segments; sha256=' + actualGcodeHash);
  console.log('PASS: browser STL → WASM project → slice → G-code asset');

  // CI-only raw API experiment: the pinned OrcaWasm compatibility init
  // joins coFloats array elements with commas and can silently skip errors.
  // Test both actual CR-10-style pair rows and an explicitly flat vector,
  // with distinct normal/silent slots through the restricted localhost adapter.
  const machineLimitReport={},travelLimitReport={};
  // Positive and negative controls for the travel-specific modal witness.
  const travelControl=(extra='')=>{
    const lines=['G90','M83','G92 X0 Y0 Z0 E0'];
    for(let i=0;i<3;i++){
      lines.push(';LAYER_CHANGE','G1 Z'+((i+1)*.2).toFixed(1),'M204 T'+(i?137:100),';TYPE:Outer wall','G1 X2 E0.2');
      for(let j=0;j<8;j++){
        lines.push('M204 P500');
        if(i===1&&j===0&&extra)lines.push(extra);
        lines.push('G1 X3','G1 X2 E0.2');
      }
    }
    return lines.join('\n');
  };
  assert.ok(auditMarlinTravelModalAcceleration(travelControl(),parseGcodeToolpaths,137,100).matches);
  for(const extra of ['M204 T263','M204 S500','N12M204 T263','(x) M204 T263','M501','G20','SET_VELOCITY_LIMIT ACCEL=500'])
    assert.equal(auditMarlinTravelModalAcceleration(travelControl(extra),parseGcodeToolpaths,137,100).matches,false,extra);

  // A first-layer hop can land exactly on a future deposition plane. It
  // remains first-layer travel, and a wrong T setpoint must still fail.
  const hopped=travelControl().replace('G1 X2 E0.2\nM204 P500','G1 X2 E0.2\nG1 Z0.4\nG1 X3\nG1 Z0.2\nM204 P500');
  const hopWitness=auditMarlinTravelModalAcceleration(hopped,parseGcodeToolpaths,137,100);
  assert.ok(hopWitness.matches);
  assert.equal(hopWitness.off_plane_strokes,1);
  assert.equal(hopWitness.first_layer_strokes,8);
  assert.equal(hopWitness.on_plane_first_strokes,7);
  assert.equal(auditMarlinTravelModalAcceleration(hopped.replace('G1 Z0.4\nG1 X3','G1 Z0.4\nM204 T137\nG1 X3'),parseGcodeToolpaths,137,100).matches,false);
  assert.equal(auditMarlinTravelModalAcceleration(hopped.replaceAll(';LAYER_CHANGE',';unverified'),parseGcodeToolpaths,137,100).matches,false);
  assert.equal(auditMarlinTravelModalAcceleration(hopped.replace(';LAYER_CHANGE',';LAYER_CHANGE\n;LAYER_CHANGE'),parseGcodeToolpaths,137,100).matches,false);
  assert.equal(auditMarlinTravelModalAcceleration(hopped.replace('G1 Z0.4\nG1 X3','G1 Z0.4\nG1 X3 E0.2'),parseGcodeToolpaths,137,100).matches,false);
  assert.ok(auditMarlinTravelModalAcceleration(hopped.replaceAll(';LAYER_CHANGE','; CHANGE_LAYER'),parseGcodeToolpaths,137,100).matches);
  const offFuture=hopped.replace('G1 Z0.4\nG1 X3','G1 Z0.35\nG1 X3');
  assert.equal(auditMarlinTravelModalAcceleration(offFuture,parseGcodeToolpaths,137,100).off_plane_strokes,1);
  assert.equal(auditMarlinTravelModalAcceleration(offFuture.replace('G1 Z0.35\nG1 X3','G1 Z0.35\nM204 T137\nG1 X3'),parseGcodeToolpaths,137,100).matches,false);
  console.log('PASS: Marlin travel modal witness synthetic controls');
  for(const [name,wire,expected,travel=false] of [
    ['pair-rows',['137,263','137,263'],137],
    ['flat-vector',['137','263','137','263'],137],
    ['silent-only-change',['137,389','137,389'],137],
    ['normal-change',['263,137','263,137'],263],
    ['pair-rows',['137,263','137,263'],137,true],
    ['flat-vector',['137','263','137','263'],137,true],
    ['silent-only-change',['137,389','137,389'],137,true],
    ['normal-change',['263,137','263,137'],263,true],
  ]){
    const code=await page.evaluate(async ({bytes,wire,travel})=>{
      if(!globalThis.crossOriginIsolated || location.hostname!=='127.0.0.1' && location.hostname!=='localhost')
        throw new Error('Machine limit probe requires isolated localhost');
      const engine=globalThis.__layerDiagnosticEngine?.engine;
      const {GENERIC_PLA_TEST_CONFIG,makeSingleStlManifest,makeRestrictedInitConfig}=await import('./scripts/slice-stl.mjs');
      const {resolveOrcaProfileFamily}=await import('./scripts/orca-profile-collection.mjs');
      const machine=resolveOrcaProfileFamily([
        {type:'machine',name:'base',nozzle_diameter:'0.4',printable_height:'250',machine_max_acceleration_extruding:['500']},
        {type:'machine',name:'witness',inherits:'base',machine_max_acceleration_extruding:travel?['389,389','389,389']:wire,...(travel?{machine_max_acceleration_travel:wire}:{})}
      ],'machine','witness');
      const config=makeRestrictedInitConfig({machine,filament:{settings:{nozzle_temperature:'220',filament_type:'PLA'}}});
      if(JSON.stringify(config.machine_max_acceleration_extruding)!==JSON.stringify(travel?['389,389','389,389']:wire))
        throw new Error('Restricted cap wire changed before native init');
      if(travel&&JSON.stringify(config.machine_max_acceleration_travel)!==JSON.stringify(wire))
        throw new Error('Restricted travel cap wire changed before native init');
      const stl=new Uint8Array(bytes);
      const encode=x=>new TextEncoder().encode(JSON.stringify(x));
      const session=await engine.createSession();
      try {
        await session.init(encode({...config,gcode_flavor:'marlin2'}));
        // Strict API 0.7 process application; keep requested acceleration
        // higher than all diagnostic machine limits except the unchanged first-layer control.
        await session.applyProfile('orca.native-json',encode({
          default_acceleration:['500'],initial_layer_acceleration:['100'],
          outer_wall_acceleration:['500'],inner_wall_acceleration:['500'],
          travel_acceleration:['500'],top_surface_acceleration:['500'],
          ...(travel?{initial_layer_travel_acceleration:['100'],bridge_acceleration:['100%']}:{}),
        }));
        await session.setObjects(stl,makeSingleStlManifest(stl));
        const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',
          plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
        const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
        if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing diagnostic G-code asset');
        return new TextDecoder().decode(await session.getAsset(asset.id));
      } finally { await session.dispose(); }
    },{bytes:Array.from(cube),wire,travel});
    const witness=auditOuterWallModalAcceleration(code,parseGcodeToolpaths,travel?389:expected,100);
    if(travel)travelLimitReport[name]={travel:auditMarlinTravelModalAcceleration(code,parseGcodeToolpaths,expected,100),print:witness};
    else machineLimitReport[name]=witness;
  }
  await writeFile(parityDir+'/machine-limit-wire-witness.json',JSON.stringify(machineLimitReport,null,2)+'\n');
  console.log('WASM_MACHINE_LIMIT_WIRE_WITNESS '+JSON.stringify(machineLimitReport));
  assert.ok(Object.values(machineLimitReport).every(w=>w.matches),
    'Machine acceleration cap or normal/silent slot wire witness failed');
  console.log('PASS: raw pair-row/flat-vector machine cap and normal-mode slot response on synthetic WASM deposition');
  await writeFile(parityDir+'/machine-travel-limit-wire-witness.json',JSON.stringify(travelLimitReport,null,2)+'\n');
  console.log('WASM_MACHINE_TRAVEL_LIMIT_WIRE_WITNESS '+JSON.stringify(travelLimitReport));
  assert.ok(Object.values(travelLimitReport).every(w=>w.travel.matches&&w.print.matches),
    'Separate Marlin travel cap or independent print-control witness failed');
  console.log('PASS: restricted travel cap pair/flat wire and independent print acceleration on real WASM');

  // Pinned OrcaSlicer GCode::print_machine_envelope emits M204 P/R/T only
  // when emit_machine_limits_to_gcode is enabled for Marlin 2. R is a
  // firmware setpoint, not a measured acceleration or a retract-speed F word.
  // The three caps now use restricted resolution/init. Only the explicit
  // CI emission switch is injected: other axis envelope keys remain unverified.
  function auditRetractEnvelope(code, enabled, expectedR) {
    let firstLayer=false, rCommands=0, matching=0, unexpected=0, markers=0;
    for(const raw of code.split(/\r?\n/)){
      if(/^\s*;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw)){
        firstLayer=true; markers++; continue;
      }
      const line=raw.split(';',1)[0].trim();
      const normalized=line.replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
      if(!/^M0*204(?=\s|[A-Z]|$)/i.test(normalized)||!/R/i.test(normalized))continue;
      rCommands++;
      const m=/^M204\s+P(\d+)\s+R(\d+)\s+T(\d+)\s*$/i.exec(line);
      if(enabled&&!firstLayer&&m&&Number(m[1])===389&&Number(m[2])===expectedR&&Number(m[3])===457)matching++;
      else unexpected++;
    }
    return {r_commands:rCommands,matching,unexpected,layer_markers:markers,
      matches:markers>=2&&unexpected===0&&(enabled?rCommands===1&&matching===1:rCommands===0)};
  }
  const envelopeControl='M204 P389 R137 T457 ; machine envelope\n;LAYER_CHANGE\nM204 P100\n;LAYER_CHANGE\nM204 T457';
  assert.ok(auditRetractEnvelope(envelopeControl,true,137).matches);
  assert.ok(auditRetractEnvelope(envelopeControl.split('\n').slice(1).join('\n'),false,137).matches);
  for(const bad of [
    envelopeControl.replace('R137','R263'),
    envelopeControl.replace('P389','P388'),
    envelopeControl.replace('T457','T456'),
    envelopeControl.replace('R137','R137 R263'),
    envelopeControl+'\nM204 R137',
    'N12'+envelopeControl,
    '(start) '+envelopeControl,
    envelopeControl.replaceAll(';LAYER_CHANGE',';not a layer'),
    envelopeControl.replace('M204 P389 R137 T457 ; machine envelope\n','')+'\nM204 P389 R137 T457'
  ])assert.equal(auditRetractEnvelope(bad,true,137).matches,false);
  assert.equal(auditRetractEnvelope(envelopeControl,false,137).matches,false);
  function auditAxisEnvelope(code, enabled, expected) {
    let markers=0;
    const commands={M201:0,M203:0}, matching={M201:0,M203:0}, unexpected={M201:0,M203:0};
    for(const raw of code.split(/\r?\n/)){
      if(/^\s*;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw)){markers++;continue;}
      const line=raw.split(';',1)[0].trim();
      const normalized=line.replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
      const kind=/^M0*(201|203)(?=[^0-9]|$)/i.exec(normalized);
      if(!kind)continue;
      const key='M'+kind[1];
      commands[key]++;
      const canonical=/^M(201|203)\s+X(\d+)\s+Y(\d+)\s+Z(\d+)\s+E(\d+)\s*$/i.exec(line);
      if(enabled&&markers===0&&canonical&&canonical.slice(2).every((v,i)=>Number(v)===expected[key][i]))matching[key]++;
      else unexpected[key]++;
    }
    return {commands,matching,unexpected,layer_markers:markers,
      matches:markers>=2&&Object.keys(commands).every(k=>unexpected[k]===0&&(enabled?commands[k]===1&&matching[k]===1:commands[k]===0))};
  }
  // Fixed upstream Marlin 2 M201/M203 envelope uses the normal slot of each axis.
  // Keep eight keys raw/CI-only until actual candidate behavior is witnessed.
  const axisExpected={"M201":[311,421,53,619],"M203":[131,143,9,37]};
  const axisControl="M201 X311 Y421 Z53 E619\nM203 X131 Y143 Z9 E37\n;LAYER_CHANGE\nM204 P100\n;CHANGE_LAYER";
  const axisDisabled=axisControl.split('\n').slice(2).join('\n');
  assert.ok(auditAxisEnvelope(axisControl,true,axisExpected).matches);
  assert.ok(auditAxisEnvelope(axisDisabled,false,axisExpected).matches);
  assert.ok(auditAxisEnvelope(axisControl.replace('E619','E619 ; acceleration'),true,axisExpected).matches);
  for(const bad of [
    axisControl.replace('M203','M0203'),axisControl.replace('X311','X421'),
    axisControl.replace('E37','E38'),axisControl.replace('Z53',''),
    axisControl.replace('E619','E619 E620'),axisControl+'\nM203 X131 Y143 Z9 E37',
    'N12'+axisControl,'(start) '+axisControl,
    axisControl.replace(';LAYER_CHANGE',';unrelated'),
    axisControl.replace('M201','M201.0'),
    axisControl.replace('M203 X131 Y143 Z9 E37\n','')+'\nM203 X131 Y143 Z9 E37',
    axisDisabled
  ])assert.equal(auditAxisEnvelope(bad,true,axisExpected).matches,false);
  assert.equal(auditAxisEnvelope(axisControl,false,axisExpected).matches,false);
  assert.equal(auditAxisEnvelope(axisDisabled+'\nM0201 X1',false,axisExpected).matches,false);
  function auditJerkEnvelope(code, enabled, expected) {
    let markers=0, full=0, matching=0, unexpected=0, xyAdjustments=0, junctionAdjustments=0;
    for(const raw of code.split(/\r?\n/)){
      if(/^\s*;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw)){markers++;continue;}
      const line=raw.split(';',1)[0].trim();
      const normalized=line.replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
      if(!/^M0*205(?=[^0-9]|$)/i.test(normalized))continue;
      // Orca's envelope has all four axes; writer's XY adjustment and J are separate.
      const canonical=/^M205\s+X(\d+\.\d{2})\s+Y(\d+\.\d{2})\s+Z(\d+\.\d{2})\s+E(\d+\.\d{2})$/i.exec(line);
      if(canonical){
        full++;
        if(enabled&&markers===0&&canonical.slice(1).every((v,i)=>Number(v)===expected[i]))matching++;
        else unexpected++;
      }else if(/^M205\s+X\d+(?:\.\d+)?\s+Y\d+(?:\.\d+)?$/i.test(line))xyAdjustments++;
      else if(/^M205\s+J\d+(?:\.\d+)?$/i.test(line))junctionAdjustments++;
      else unexpected++;
    }
    return {full,matching,unexpected,xy_adjustments:xyAdjustments,junction_adjustments:junctionAdjustments,
      layer_markers:markers,matches:markers>=2&&unexpected===0&&(enabled?full===1&&matching===1:full===0)};
  }
  const jerkExpected=[7.25,8.5,0.75,2.25];
  for(const [code,enabled,want] of [["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,true],["M205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",false,true],["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X7.25 Y8.5\n;CHANGE_LAYER",true,true],["M205 X7.25 Y8.50 Z0.75 E2.26 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X8.50 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 Z0.75 E2.25 E3.00 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 X7.25 Y8.50 Z0.75 E2.25",true,false],["N12M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["(start) M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M0205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;unrelated\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",false,false],["M205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 Z0.75",false,false],["M205.0 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,false],["M205 X7.25 Y8.50 Z0.75 E2.25 ; limits\nM205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5 E2\n;CHANGE_LAYER",true,false],["M205 J0.01\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 X7.25 Y8.50 Z0.75 E2.25",true,false]])
    assert.equal(auditJerkEnvelope(code,enabled,jerkExpected).matches,want);
  // Marlin 2 emits a positive junction deviation once, at three decimal places.
  // Zero explicitly disables the J command; do not infer a value from profile text.
  function auditJunctionEnvelope(code, enabled, expected) {
    let markers=0, commands=0, matching=0, unexpected=0;
    const required=enabled&&expected>0;
    for(const raw of code.split(/\r?\n/)){
      if(/^\s*;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw)){markers++;continue;}
      const line=raw.split(';',1)[0].trim();
      const normalized=line.replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
      if(!/^M0*205(?=[^0-9]|$)/i.test(normalized)||!/[jJ]/.test(normalized.slice(normalized.match(/^M0*205/i)[0].length)))continue;
      commands++;
      const canonical=/^M205\s+J(\d+\.\d{3})$/i.exec(line);
      if(required&&markers===0&&canonical&&Number(canonical[1])===expected)matching++;
      else unexpected++;
    }
    return {commands,matching,unexpected,layer_markers:markers,
      matches:markers>=2&&unexpected===0&&(required?commands===1&&matching===1:commands===0)};
  }
  for(const [code,enabled,expected,want] of [["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,true],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0,true],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",false,0.037,true],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.083,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",false,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 J0.037",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 J0.037",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 J0.038 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 X5 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM0205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nN12M205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\n(start) M205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.0370 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J-0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205.0 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037*12 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.037 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;unrelated",true,0.037,false],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\n;M205 J0.037\n(M205 J0.037)",false,0.037,true],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 X5 Y5 ; J test",false,0.037,true],["M205 X7.25 Y8.50 Z0.75 E2.25\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER\nM205 J0.000",true,0,false],["M205 X7.25 Y8.50 Z0.75 E2.25\nM205 J0.083 ; Junction Deviation\n;LAYER_CHANGE\nM205 X5 Y5\n;CHANGE_LAYER",true,0.083,true]])
    assert.equal(auditJunctionEnvelope(code,enabled,expected).matches,want);
  const sliceMachineEnvelope=async inputs=>page.evaluate(async ({bytes,wire,enabled,axisConfig,jerkConfig,junctionWire,flavor='marlin2',shaping={input_shaping_emit:'0'},restrictedControls=false,print=['389,389','389,389'],travel=['457,457','457,457'],printableHeight='250',minFeed={},relativeDiagnostic,zOffsetDiagnostic,restrictedZeroOffset=false} )=>{
      if(!globalThis.crossOriginIsolated || location.hostname!=='127.0.0.1' && location.hostname!=='localhost')
        throw new Error('Machine envelope probe requires isolated localhost');
      const engine=globalThis.__layerDiagnosticEngine?.engine;
      const {makeRestrictedInitConfig,makeSingleStlManifest}=await import('./scripts/slice-stl.mjs');
      const {resolveOrcaProfileFamily}=await import('./scripts/orca-profile-collection.mjs');
      const machine=resolveOrcaProfileFamily([
        {type:'machine',name:'base',nozzle_diameter:'0.4',printable_height:printableHeight,machine_max_acceleration_retracting:['500']},
        {type:'machine',name:'witness',inherits:'base',machine_max_acceleration_extruding:print,
          machine_max_acceleration_travel:travel,machine_max_acceleration_retracting:wire,...axisConfig,...jerkConfig,...(junctionWire===undefined?{}:{machine_max_junction_deviation:junctionWire}),...shaping,...minFeed,
          ...(restrictedZeroOffset?{z_offset:'0'}:{}),
          ...(relativeDiagnostic==='restricted-pinned-layer-reset'?{
            use_relative_e_distances:'1',before_layer_change_gcode:';BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n'
          }:{}),
          ...(restrictedControls?{gcode_flavor:flavor,emit_machine_limits_to_gcode:enabled?'1':'0'}:{})}
      ],'machine','witness');
      const config=makeRestrictedInitConfig({machine,filament:{settings:{nozzle_temperature:'220',filament_type:'PLA'}}});
      for(const [key,value] of Object.entries({machine_max_acceleration_extruding:print,
        machine_max_acceleration_travel:travel,machine_max_acceleration_retracting:wire,...axisConfig,...jerkConfig,...(junctionWire===undefined?{}:{machine_max_junction_deviation:junctionWire}),...shaping}))
        if(JSON.stringify(config[key])!==JSON.stringify(value))throw new Error('Restricted machine envelope wire changed');
      for(const key of ['machine_min_extruding_rate','machine_min_travel_rate'])
        if(Object.hasOwn(config,key)!==Object.hasOwn(minFeed,key)||config[key]!==minFeed[key])
          throw new Error('Restricted zero minimum feedrate wire changed: '+key);
      if(Object.hasOwn(config,'machine_max_junction_deviation')!==(junctionWire!==undefined))
        throw new Error('Unexpected restricted junction default');
      if(restrictedControls){
        if(config.gcode_flavor!==flavor||config.emit_machine_limits_to_gcode!==(enabled?'1':'0'))
          throw new Error('Complete restricted envelope controls were not forwarded');
      }else if(Object.hasOwn(config,'emit_machine_limits_to_gcode')||Object.hasOwn(config,'gcode_flavor'))
        throw new Error('Unexpected restricted envelope controls');
      for(const key of ['input_shaping_emit','input_shaping_type','input_shaping_freq_x','input_shaping_freq_y','input_shaping_damp_x','input_shaping_damp_y'])
        if(Object.hasOwn(config,key)!==Object.hasOwn(shaping,key))throw new Error('Unexpected restricted shaping default');
      const stl=new Uint8Array(bytes), encode=x=>new TextEncoder().encode(JSON.stringify(x));
      const session=await engine.createSession();
      try {
        const nativeConfig=restrictedControls?config:{...config,gcode_flavor:flavor,
          emit_machine_limits_to_gcode:enabled?'1':'0'};
        // The restricted case must have received both keys via the real resolver
        // and makeRestrictedInitConfig. Other closed diagnostic controls bypass it.
        if(relativeDiagnostic==='restricted-pinned-layer-reset'){
          if(nativeConfig.use_relative_e_distances!=='1'||
             nativeConfig.before_layer_change_gcode!==';BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n')
            throw new Error('Restricted relative E pair was not forwarded');
        }else if(relativeDiagnostic!==undefined){
          if(flavor!=='marlin'||!restrictedControls||!['missing-reset','with-reset','pinned-layer-reset'].includes(relativeDiagnostic))
            throw new Error('Invalid relative E diagnostic case');
          nativeConfig.use_relative_e_distances='1';
          if(relativeDiagnostic==='with-reset')
            nativeConfig.before_layer_change_gcode=';LW_RELATIVE_RESET\nG92 E0\n';
          // Exact source-pinned literal, not caller-controlled executable G-code.
          if(relativeDiagnostic==='pinned-layer-reset')
            nativeConfig.before_layer_change_gcode=';BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n';
        }
        // The restricted path must preserve exact zero without a diagnostic override.
        if(restrictedZeroOffset){
          if(!restrictedControls||flavor!=='marlin'||zOffsetDiagnostic!==undefined||nativeConfig.z_offset!=='0')
            throw new Error('Restricted neutral Z offset was not forwarded');
        }else if(Object.hasOwn(nativeConfig,'z_offset'))throw new Error('Unexpected restricted Z offset');
        // Closed CI-only positive control; no user-controlled Z compensation is admitted.
        if(zOffsetDiagnostic!==undefined){
          if(flavor!=='marlin'||!restrictedControls||!['0','0.1'].includes(zOffsetDiagnostic))
            throw new Error('Invalid Z offset diagnostic case');
          nativeConfig.z_offset=zOffsetDiagnostic;
        }
        await session.init(encode(nativeConfig));
        await session.setObjects(stl,makeSingleStlManifest(stl));
        const result=await session.slice({schemaVersion:'0.7.0',plateSelection:'selected',
          plateIds:['plate-0'],includeGcode:true,includeStatistics:true});
        const asset=result?.plateResults?.find(p=>p.plateId==='plate-0')?.assets?.find(a=>a.kind==='gcode');
        if(result?.schemaVersion!=='0.7.0'||!asset?.id)throw new Error('Missing envelope diagnostic asset');
        return new TextDecoder().decode(await session.getAsset(asset.id));
      } finally {await session.dispose();}
    },inputs);
  let shapingFixture;
  const junctionEnvelopeReport={};
  const jerkEnvelopeReport={};
  const axisEnvelopeReport={};
  const retractEnvelopeReport={};
  for(const [name,wire,expected,enabled] of [
    ['pair-rows',['137,263','137,263'],137,true],
    ['flat-vector',['137','263','137','263'],137,true],
    ['silent-only-change',['137,389','137,389'],137,true],
    ['normal-change',['263,137','263,137'],263,true],
    ['emission-disabled',['137,263','137,263'],137,false],
    ['zero-junction',['137,263','137,263'],137,true],
  ]){
    const axisConfig={}, axisCaseExpected={M201:[],M203:[]};
    const axes=['x','y','z','e'];
    for(const [command,prefix,normal,silent] of [
      ['M201','machine_max_acceleration_',axisExpected.M201,[501,601,71,701]],
      ['M203','machine_max_speed_',axisExpected.M203,[181,193,13,47]]
    ])for(let i=0;i<axes.length;i++){
      const n=name==='normal-change'?silent[i]:normal[i];
      const q=name==='normal-change'?normal[i]:name==='silent-only-change'?silent[i]+1:silent[i];
      axisCaseExpected[command].push(n);
      axisConfig[prefix+axes[i]]=name==='flat-vector'?[String(n),String(q),String(n),String(q)]:[`${n},${q}`,`${n},${q}`];
    }
    const jerkConfig={}, jerkCaseExpected=[];
    for(const [i,axis] of axes.entries()){
      const normal=jerkExpected[i], silent=[11.5,12.75,1.25,4.5][i];
      const n=name==='normal-change'?silent:normal;
      const q=name==='normal-change'?normal:name==='silent-only-change'?silent+1:silent;
      jerkCaseExpected.push(n);
      jerkConfig['machine_max_jerk_'+axis]=name==='flat-vector'?[String(n),String(q),String(n),String(q)]:[`${n},${q}`,`${n},${q}`];
    }
    const junctionNormal=name==='zero-junction'?0:name==='normal-change'?0.083:0.037;
    const junctionSilent=name==='normal-change'?0.037:name==='silent-only-change'?0.127:0.083;
    const junctionWire=name==='flat-vector'?[String(junctionNormal),String(junctionSilent),String(junctionNormal),String(junctionSilent)]:[`${junctionNormal},${junctionSilent}`,`${junctionNormal},${junctionSilent}`];
    const inputs={bytes:Array.from(cube),wire,enabled,axisConfig,jerkConfig,junctionWire};
    if(name==='pair-rows')shapingFixture=inputs;
    const code=await sliceMachineEnvelope(inputs);
    retractEnvelopeReport[name]=auditRetractEnvelope(code,enabled,expected);
    axisEnvelopeReport[name]=auditAxisEnvelope(code,enabled,axisCaseExpected);
    jerkEnvelopeReport[name]=auditJerkEnvelope(code,enabled,jerkCaseExpected);
    junctionEnvelopeReport[name]=auditJunctionEnvelope(code,enabled,junctionNormal);
  }
  await writeFile(parityDir+'/machine-retract-envelope-witness.json',JSON.stringify(retractEnvelopeReport,null,2)+'\n');
  console.log('WASM_MACHINE_RETRACT_ENVELOPE_WITNESS '+JSON.stringify(retractEnvelopeReport));
  assert.ok(Object.values(retractEnvelopeReport).every(w=>w.matches),
    'Marlin 2 machine retract envelope wire or explicit emission gate failed');
  console.log('PASS: restricted machine retract envelope normal/silent wire and CI-only emission control');
  await writeFile(parityDir+'/machine-axis-envelope-witness.json',JSON.stringify(axisEnvelopeReport,null,2)+'\n');
  console.log('WASM_MACHINE_AXIS_ENVELOPE_WITNESS '+JSON.stringify(axisEnvelopeReport));
  assert.ok(Object.values(axisEnvelopeReport).every(w=>w.matches),
    'Marlin 2 machine axis envelope normal/silent wire or explicit emission gate failed');
  console.log('PASS: restricted eight-axis acceleration/speed envelope wire and CI-only emission control');
  await writeFile(parityDir+'/machine-jerk-envelope-witness.json',JSON.stringify(jerkEnvelopeReport,null,2)+'\n');
  console.log('WASM_MACHINE_JERK_ENVELOPE_WITNESS '+JSON.stringify(jerkEnvelopeReport));
  assert.ok(Object.values(jerkEnvelopeReport).every(w=>w.matches),
    'Marlin 2 machine jerk envelope wire or explicit emission gate failed');
  console.log('PASS: restricted four-axis machine jerk envelope normal/silent wire and CI-only emission control');

  await writeFile(parityDir+'/machine-junction-envelope-witness.json',JSON.stringify(junctionEnvelopeReport,null,2)+'\n');
  console.log('WASM_MACHINE_JUNCTION_ENVELOPE_WITNESS '+JSON.stringify(junctionEnvelopeReport));
  assert.ok(Object.values(junctionEnvelopeReport).every(w=>w.matches),
    'Marlin 2 machine junction deviation wire or explicit emission gate failed');
  console.log('PASS: restricted junction deviation normal/silent wire, zero and CI-only emission control');

  // Pinned print_machine_envelope is gated to Marlin/RRF, not Klipper.
  // Exercise the restricted scalar wire through profile resolution/init;
  // the flavor and machine envelope gate are still isolated CI-only controls.
  function auditInputShapingEnvelope(code, expected) {
    let layerMarkers=0, commands=0, matching=0, unexpected=0;
    for(const raw of code.split(/\r?\n/)){
      if(/^;(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw.trim()))layerMarkers++;
      const line=raw.split(';',1)[0].trim();
      if(!line || /^\([^()]*\)$/.test(line))continue;
      // Fail closed on compact, numbered, prefixed or otherwise ambiguous writes.
      if(!/M0*593(?!\d)|SET_INPUT_SHAPER/i.test(line))continue;
      const index=commands++;
      if(layerMarkers===0 && line===expected[index])matching++;
      else unexpected++;
    }
    return {commands,matching,unexpected,layer_markers:layerMarkers,
      matches:layerMarkers>=2&&commands===expected.length&&matching===expected.length&&unexpected===0};
  }
  const shapingControls=[["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],true],["M593 P\"ZVD\" F37.25 S0.123 ; comment\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 P\"ZVD\" F37.25 S0.123"],true],["M593 F0.00 D0.000\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 F0.00 D0.000"],true],["M593 F0.00 S0.000\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 F0.00 S0.000"],true],[";LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",[],true],[";M593 X F37.25\n(M593)\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",[],true],["M593 Y F49.50 D0.234\nM593 X F37.25 D0.123\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\nM593 X F37.25 D0.123\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER\nM593 X F37.25 D0.123",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123\n;LAYER_CHANGE\nM593 Y F49.50 D0.234\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.26 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 S0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M0593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["N12M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["(start) M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123*12\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],[";LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER\nSET_INPUT_SHAPER SHAPER_FREQ_X=37.25",[],false],["SET_INPUT_SHAPER SHAPER_FREQ_X=37.25\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",[],false],["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",[],false],["M593 F0.00 S0.000\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",[],false],["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123\nM593 Y F49.50 D0.234",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 X F37.25 D0.123 D0.123\nM593 Y F49.50 D0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"],false],["M593 P\"ZVD\" F37.25 S0.123\nM593 F49.50 S0.234\n;LAYER_CHANGE\nG1 X10 Y10 E1\n;CHANGE_LAYER",["M593 P\"ZVD\" F37.25 S0.123"],false]];
  for(const [code,expected,want] of shapingControls)
    assert.equal(auditInputShapingEnvelope(code,expected).matches,want);
  // Verify the complete pre-layer envelope in the existing shaping slices,
  // not just the shaping commands. RRF uses mm/min for speed and jerk;
  // legacy Marlin uses the print acceleration for the envelope travel limit.
  // The fixture is single-tool, with explicit witnessed normal/silent slots.
  function auditCombinedFirmwareEnvelope(code, expected) {
    let markers=0, commands=0, matching=0, unexpected=0;
    for(const raw of code.split(/\r?\n/)){
      if(/^\s*;\s*(?:LAYER_CHANGE|CHANGE_LAYER)\s*$/.test(raw)){markers++;continue;}
      const line=raw.split(';',1)[0].trim();
      const normalized=line.replace(/\([^)]*\)/g,'').trim().replace(/^N\d+\s*/i,'');
      if(!/^M0*(201|203|204|205|566)(?=[^0-9]|$)/i.test(normalized))continue;
      // Writer's single acceleration setpoint or XY-only jerk adjustment
      // is not the full envelope. Do not exempt malformed spellings.
      if(/^M204\s+[PST]\d+$/.test(line) ||
         /^M205\s+X\d+(?:\.\d+)?\s+Y\d+(?:\.\d+)?$/.test(line))continue;
      const index=commands++;
      if(markers===0 && line===expected[index])matching++;
      else unexpected++;
    }
    return {commands,matching,unexpected,layer_markers:markers,
      matches:markers>=2&&commands===expected.length&&matching===expected.length&&unexpected===0};
  }
  const expectedFirmwareEnvelope={
    marlin2:['M201 X311 Y421 Z53 E619','M203 X131 Y143 Z9 E37',
      'M204 P389 R137 T457','M205 X7.25 Y8.50 Z0.75 E2.25','M205 J0.037'],
    marlin:['M201 X311 Y421 Z53 E619','M203 X131 Y143 Z9 E37',
      'M204 P389 R137 T389','M205 X7.25 Y8.50 Z0.75 E2.25'],
    reprapfirmware:['M201 X311 Y421 Z53 E619','M203 X7860 Y8580 Z540 E2220',
      'M204 P389 T457','M566 X435.00 Y510.00 Z45.00 E135.00'],
  };
  const layers='\n;LAYER_CHANGE\nM204 P100\nM205 X5 Y5\n;CHANGE_LAYER\nM204 T457';
  const controls=[];
  for(const envelope of Object.values(expectedFirmwareEnvelope)){
    const block=envelope.join('\n');
    controls.push([block+layers,envelope,true],
      [block+' ; envelope'+layers,envelope,true],
      [envelope.slice(1).join('\n')+layers,envelope,false],
      [block+layers+'\n'+envelope[0],envelope,false],
      [block.replace('M201','N12M201')+layers,envelope,false],
      [block.replace('M201','M0201')+layers,envelope,false],
      [block.replace('X311','X312')+layers,envelope,false],
      [block+layers,[],false]);
  }
  const rrf=expectedFirmwareEnvelope.reprapfirmware;
  const legacy=expectedFirmwareEnvelope.marlin;
  controls.push([layers,[],true],
    [rrf.join('\n').replace('X7860','X131')+layers,rrf,false],
    [rrf.join('\n').replace('M566','M205')+layers,rrf,false],
    [rrf.join('\n').replace('M204 P389 T457','M204 P389 R137 T457')+layers,rrf,false],
    [legacy.join('\n').replace('T389','T457')+layers,legacy,false],
    [legacy.join('\n')+'\nM205 J0.037'+layers,legacy,false],
    [layers+'\nM566 X435.00 Y510.00 Z45.00 E135.00',[],false],
    [layers.replace(';CHANGE_LAYER',';not a layer'),[],false]);
  for(const [code,expected,want] of controls)
    assert.equal(auditCombinedFirmwareEnvelope(code,expected).matches,want);
  const combinedFirmwareEnvelopeReport={};
  const inputShapingReport={};
  const positiveShaping={input_shaping_emit:'1',input_shaping_type:'Default',
    input_shaping_freq_x:'37.25',input_shaping_freq_y:'49.50',
    input_shaping_damp_x:'0.123',input_shaping_damp_y:'0.234'};
  const marlinShapingExpected=["M593 X F37.25 D0.123","M593 Y F49.50 D0.234"];
  const rrfShapingExpected=["M593 P\"ZVD\" F37.25 S0.123"];
  assert.ok(shapingFixture,'Missing isolated machine envelope fixture');
  for(const [name,flavor,enabled,overrides,expected] of [
    ['marlin2-positive','marlin2',true,{},marlinShapingExpected],
    ['marlin2-disable-type','marlin2',true,{input_shaping_type:'Disable'},['M593 F0.00 D0.000']],
    ['marlin2-shaping-off','marlin2',true,{input_shaping_emit:'0'},[]],
    ['marlin2-envelope-off','marlin2',false,{},[]],
    ['rrf-positive','reprapfirmware',true,{input_shaping_type:'ZVD'},rrfShapingExpected],
    ['rrf-disable-type','reprapfirmware',true,{input_shaping_type:'Disable'},['M593 F0.00 S0.000']],
    ['rrf-default-zero','reprapfirmware',true,{input_shaping_freq_x:'0',input_shaping_damp_x:'0'},[]],
    ['legacy-excluded','marlin',true,{},[]],
    ['klipper-envelope-excluded','klipper',true,{input_shaping_type:'ZVD'},[]],
    ['rrf-envelope-off','reprapfirmware',false,{input_shaping_type:'ZVD'},[]],
    ['legacy-envelope-off','marlin',false,{},[]],
  ]){
    const code=await sliceMachineEnvelope({...shapingFixture,flavor,enabled,
      shaping:{...positiveShaping,...overrides},restrictedControls:flavor!=='klipper'});
    inputShapingReport[name]=auditInputShapingEnvelope(code,expected);
    combinedFirmwareEnvelopeReport[name]=auditCombinedFirmwareEnvelope(code,
      enabled?(expectedFirmwareEnvelope[flavor]??[]):[]);
  }
  await writeFile(parityDir+'/machine-input-shaping-envelope-witness.json',JSON.stringify(inputShapingReport,null,2)+'\n');
  console.log('WASM_MACHINE_INPUT_SHAPING_ENVELOPE_WITNESS '+JSON.stringify(inputShapingReport));
  assert.ok(Object.values(inputShapingReport).every(w=>w.matches),
    'Firmware-specific machine input shaping envelope witness failed');
  console.log('PASS: isolated Marlin 2/RRF input shaping emission, disable and excluded-flavor controls');
  await writeFile(parityDir+'/machine-combined-firmware-envelope-witness.json',
    JSON.stringify(combinedFirmwareEnvelopeReport,null,2)+'\n');
  console.log('WASM_COMBINED_FIRMWARE_ENVELOPE_WITNESS '+JSON.stringify(combinedFirmwareEnvelopeReport));
  assert.ok(Object.values(combinedFirmwareEnvelopeReport).every(w=>w.matches),
    'Combined firmware-specific machine envelope witness failed');


  // Upstream PrintConfig.cpp (pinned v2.5.0, 5569-5618) declares these
  // six defaults. Compare omission with explicit defaults on identical inputs.
  // The omitted side uses the existing raw, isolated firmware/gate diagnostic
  // override: it must not be mistaken for permission to synthesize settings.
  function compareShapingDefaultCommands(omitted,explicit){
    const commands=code=>code.split(/\r?\n/).map(line=>line.split(';',1)[0].trim()).filter(Boolean);
    const a=commands(omitted), b=commands(explicit);
    let mismatches=0;
    for(let i=0;i<Math.max(a.length,b.length);i++)if(a[i]!==b[i])mismatches++;
    return {omitted_commands:a.length,explicit_commands:b.length,mismatches,
      matches:a.some(line=>/^G1\s/.test(line))&&b.some(line=>/^G1\s/.test(line))&&mismatches===0};
  }
  for(const [a,b,want] of [["G1 X1\n; a","G1 X1 ; b",true],["G1 X1","G1 X2",false],["G1 X1\nM593 F0","G1 X1",false],[";a",";b",false],["M201 X1","M201 X1",false],["G1 X1\nG1 X2","G1 X2\nG1 X1",false],["G1 X1\r\nG1 X2","G1 X1\nG1 X2",true],["G1 X1","G1 X1\nG1 X1",false]])
    assert.equal(compareShapingDefaultCommands(a,b).matches,want);
  const shapingDefaults={input_shaping_emit:'0',input_shaping_type:'Default',
    input_shaping_freq_x:'0',input_shaping_freq_y:'0',
    input_shaping_damp_x:'0.1',input_shaping_damp_y:'0.1'};
  const shapingDefaultReport={};
  for(const flavor of ['marlin','marlin2','reprapfirmware']){
    const omitted=await sliceMachineEnvelope({...shapingFixture,flavor,enabled:true,
      shaping:{},restrictedControls:false});
    const explicit=await sliceMachineEnvelope({...shapingFixture,flavor,enabled:true,
      shaping:shapingDefaults,restrictedControls:true});
    const omittedEnvelope=auditCombinedFirmwareEnvelope(omitted,expectedFirmwareEnvelope[flavor]);
    const explicitEnvelope=auditCombinedFirmwareEnvelope(explicit,expectedFirmwareEnvelope[flavor]);
    const omittedShaping=auditInputShapingEnvelope(omitted,[]);
    const explicitShaping=auditInputShapingEnvelope(explicit,[]);
    const commandComparison=compareShapingDefaultCommands(omitted,explicit);
    shapingDefaultReport[flavor]={omittedEnvelope,explicitEnvelope,omittedShaping,explicitShaping,
      commandComparison,matches:omittedEnvelope.matches&&explicitEnvelope.matches&&
        omittedShaping.matches&&explicitShaping.matches&&commandComparison.matches,
      effective_full_profile_equivalence_verified:false,usable_for_printing:false};
  }
  await writeFile(parityDir+'/machine-shaping-default-omission-witness.json',
    JSON.stringify(shapingDefaultReport,null,2)+'\n');
  console.log('WASM_MACHINE_SHAPING_DEFAULT_OMISSION_WITNESS '+JSON.stringify(shapingDefaultReport));
  assert.ok(Object.values(shapingDefaultReport).every(w=>w.matches),
    'Omitted vs explicit upstream shaping defaults diverged in isolated WASM');
  console.log('PASS: isolated shaping-default omission vs explicit command sequence; no full profile parity');

  // Pinned PrintConfig.cpp declares the junction deviation default as 0.01 mm.
  // The omitted side must truly omit the key; the raw firmware/gate override
  // remains confined to the localhost diagnostic, not the restricted adapter.
  const junctionDefaultReport={};
  for(const flavor of ['marlin','marlin2','reprapfirmware']){
    const enabled=true;
    const junctionWire=['0.01,0.01','0.01,0.01'];
    const omitted=await sliceMachineEnvelope({...shapingFixture,flavor,enabled,
      shaping:shapingDefaults,junctionWire:undefined,restrictedControls:false});
    const explicit=await sliceMachineEnvelope({...shapingFixture,flavor,enabled,
      shaping:shapingDefaults,junctionWire,restrictedControls:true});
    const expected=expectedFirmwareEnvelope[flavor].map(command=>command==='M205 J0.037'?'M205 J0.010':command);
    const omittedEnvelope=auditCombinedFirmwareEnvelope(omitted,expected);
    const explicitEnvelope=auditCombinedFirmwareEnvelope(explicit,expected);
    const omittedJunction=auditJunctionEnvelope(omitted,flavor==='marlin2',0.01);
    const explicitJunction=auditJunctionEnvelope(explicit,flavor==='marlin2',0.01);
    const omittedShaping=auditInputShapingEnvelope(omitted,[]);
    const explicitShaping=auditInputShapingEnvelope(explicit,[]);
    const commandComparison=compareShapingDefaultCommands(omitted,explicit);
    junctionDefaultReport[flavor]={omittedEnvelope,explicitEnvelope,omittedJunction,explicitJunction,
      omittedShaping,explicitShaping,commandComparison,
      matches:omittedEnvelope.matches&&explicitEnvelope.matches&&omittedJunction.matches&&
        explicitJunction.matches&&omittedShaping.matches&&explicitShaping.matches&&commandComparison.matches,
      effective_full_profile_equivalence_verified:false,usable_for_printing:false};
  }
  await writeFile(parityDir+'/machine-junction-default-omission-witness.json',
    JSON.stringify(junctionDefaultReport,null,2)+'\n');
  console.log('WASM_MACHINE_JUNCTION_DEFAULT_OMISSION_WITNESS '+JSON.stringify(junctionDefaultReport));
  assert.ok(Object.values(junctionDefaultReport).every(w=>w.matches),
    'Omitted vs explicit upstream junction default diverged in isolated WASM');
  console.log('PASS: isolated junction-default omission vs explicit command sequence; no full profile parity');

  // Recheck the witnessed joint omission through the restricted gate (no raw injection).
  // Also exercise the exact pinned CR-10 envelope subset fetched only in CI.
  // The remaining machine/process/filament settings are still synthetic.
  function auditJointDefaults(omitted,explicit,expected,expectJunction){
    const omittedEnvelope=auditCombinedFirmwareEnvelope(omitted,expected);
    const explicitEnvelope=auditCombinedFirmwareEnvelope(explicit,expected);
    const omittedJunction=auditJunctionEnvelope(omitted,expectJunction,0.01);
    const explicitJunction=auditJunctionEnvelope(explicit,expectJunction,0.01);
    const omittedShaping=auditInputShapingEnvelope(omitted,[]);
    const explicitShaping=auditInputShapingEnvelope(explicit,[]);
    const commandComparison=compareShapingDefaultCommands(omitted,explicit);
    return {omittedEnvelope,explicitEnvelope,omittedJunction,explicitJunction,
      omittedShaping,explicitShaping,commandComparison,
      matches:[omittedEnvelope,explicitEnvelope,omittedJunction,explicitJunction,
        omittedShaping,explicitShaping,commandComparison].every(w=>w.matches),
      effective_full_profile_equivalence_verified:false,usable_for_printing:false};
  }
  const jointDefaultsReport={};
  const defaultJunctionWire=['0.01,0.01','0.01,0.01'];
  const validJointControl=expectedFirmwareEnvelope.marlin2.map(c=>c==='M205 J0.037'?'M205 J0.010':c);
  const jointBody='\n;LAYER_CHANGE\nG1 X1 Y1 E1\n;CHANGE_LAYER\nG1 X2 Y2 E2';
  const jointControl=validJointControl.join('\n')+jointBody;
  assert.ok(auditJointDefaults(jointControl,jointControl,validJointControl,true).matches);
  for(const invalid of [jointControl.replace('J0.010','J0.011'),jointControl.replace('G1 X2','G1 X3'),
    jointControl+'\nM593 F0.00 D0.000',jointControl.replace(';CHANGE_LAYER',';unrelated')])
    assert.equal(auditJointDefaults(jointControl,invalid,validJointControl,true).matches,false);
  assert.ok(auditJointDefaults(jointBody,jointBody,[],false).matches);
  assert.equal(auditJointDefaults(jointBody,jointControl,[],false).matches,false);
  for(const flavor of ['marlin','marlin2','reprapfirmware'])for(const enabled of [true,false]){
    const omitted=await sliceMachineEnvelope({...shapingFixture,flavor,enabled,
      shaping:{},junctionWire:undefined,restrictedControls:true});
    const explicit=await sliceMachineEnvelope({...shapingFixture,flavor,enabled,
      shaping:shapingDefaults,junctionWire:defaultJunctionWire,restrictedControls:true});
    const expected=enabled?expectedFirmwareEnvelope[flavor].map(c=>c==='M205 J0.037'?'M205 J0.010':c):[];
    jointDefaultsReport[flavor+'-'+(enabled?'enabled':'disabled')]=
      auditJointDefaults(omitted,explicit,expected,enabled&&flavor==='marlin2');
  }
  if(process.env.PINNED_CR10_ENVELOPE_FIXTURE){
    const fixture=JSON.parse(await readFile(process.env.PINNED_CR10_ENVELOPE_FIXTURE,'utf8'));
    assert.equal(fixture.upstream_commit,'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19');
    const {records}=extractVendorProfileRecords(fixture.vendor_index,fixture.files);
    const chain=['fdm_machine_common','fdm_creality_common','Creality CR-10 0.4 nozzle']
      .map(name=>records.find(p=>p.name===name));
    assert.ok(chain.every(Boolean));
    assert.equal(chain[1].inherits,chain[0].name);
    assert.equal(chain[2].inherits,chain[1].name);
    const raw=Object.assign({},...chain);
    assert.equal(raw.gcode_flavor,'marlin');
    assert.equal(raw.emit_machine_limits_to_gcode,'1');
    assert.deepEqual(raw.nozzle_diameter,['0.4']);
    assert.equal(raw.printable_height,'400');
    for(const key of ['machine_max_junction_deviation',...Object.keys(shapingDefaults)])
      assert.ok(!Object.hasOwn(raw,key),'Pinned CR-10 omission changed: '+key);
    const axes=['x','y','z','e'];
    const axisConfig={},jerkConfig={};
    for(const axis of axes){
      for(const kind of ['acceleration','speed']){
        const key='machine_max_'+kind+'_'+axis;axisConfig[key]=raw[key];
      }
      const key='machine_max_jerk_'+axis;jerkConfig[key]=raw[key];
    }
    const inputs={bytes:Array.from(cube),flavor:raw.gcode_flavor,enabled:true,
      print:raw.machine_max_acceleration_extruding,travel:raw.machine_max_acceleration_travel,
      wire:raw.machine_max_acceleration_retracting,axisConfig,jerkConfig,printableHeight:raw.printable_height};
    const omitted=await sliceMachineEnvelope({...inputs,shaping:{},junctionWire:undefined,restrictedControls:true});
    const explicit=await sliceMachineEnvelope({...inputs,shaping:shapingDefaults,junctionWire:defaultJunctionWire,restrictedControls:true});
    // Independent expected commands from the pinned CR-10 child and legacy Marlin writer.
    const expected=['M201 X500 Y500 Z500 E5000','M203 X500 Y500 Z10 E50',
      'M204 P500 R500 T500','M205 X10.00 Y10.00 Z0.40 E5.00'];
    jointDefaultsReport['pinned-cr10-envelope-subset']=auditJointDefaults(omitted,explicit,expected,false);
    // Same pinned legacy Marlin envelope, with only the two explicit zero
    // floors added. Compare all ordered commands without relaxing the gate.
    const minFeed={};
    for(const key of ['machine_min_extruding_rate','machine_min_travel_rate']){
      assert.equal(raw[key],'0,0');minFeed[key]=raw[key];
    }
    const withMinFeed=await sliceMachineEnvelope({...inputs,shaping:{},junctionWire:undefined,restrictedControls:true,minFeed});
    jointDefaultsReport['pinned-cr10-zero-min-feed']=auditJointDefaults(omitted,withMinFeed,expected,false);
    // Pinned PrintConfig.cpp:7306–7313 default 0; GCode.cpp:8448–8465
    // applies the offset to emitted layer Z. Require a nonzero positive
    // control so a silently ignored field cannot pass the neutral test.
    assert.equal(raw.z_offset,'0');
    const offsetInputs={...inputs,shaping:{},junctionWire:undefined,restrictedControls:true};
    const zeroOffset=await sliceMachineEnvelope({...offsetInputs,zOffsetDiagnostic:'0'});
    const positiveOffset=await sliceMachineEnvelope({...offsetInputs,zOffsetDiagnostic:'0.1'});
    const zeroComparison=auditJointDefaults(omitted,zeroOffset,expected,false);
    const restrictedZero=await sliceMachineEnvelope({...offsetInputs,restrictedZeroOffset:true});
    const restrictedComparison=auditJointDefaults(zeroOffset,restrictedZero,expected,false);
    function offsetLayerWitness(a,b,deltaUm){
      return a.length>=10&&a.length===b.length&&a.every((v,i)=>{
        const w=b[i];
        return v.strokes>=4&&v.strokes===w.strokes&&
          Math.abs(w.z_um-v.z_um-deltaUm)<=1&&
          ['xmin','xmax','ymin','ymax'].every(k=>Math.abs(w[k]-v[k])<=0.002);
      });
    }
    const controlLayers=Array.from({length:10},(_,i)=>({z_um:200*(i+1),strokes:4,xmin:1,xmax:21,ymin:1,ymax:21}));
    const shiftedControl=controlLayers.map(v=>({...v,z_um:v.z_um+100}));
    assert.ok(offsetLayerWitness(controlLayers,shiftedControl,100));
    assert.equal(offsetLayerWitness(controlLayers,controlLayers,100),false);
    assert.equal(offsetLayerWitness(controlLayers,shiftedControl.slice(1),100),false);
    assert.equal(offsetLayerWitness(controlLayers,shiftedControl.map((v,i)=>i? v:{...v,xmax:22}),100),false);
    const baseOffsetLayers=outerWallLayerSpans(parseGcodeToolpaths(omitted));
    const zeroOffsetLayers=outerWallLayerSpans(parseGcodeToolpaths(zeroOffset));
    const positiveOffsetLayers=outerWallLayerSpans(parseGcodeToolpaths(positiveOffset));
    const zeroMatches=offsetLayerWitness(baseOffsetLayers,zeroOffsetLayers,0);
    const positiveMatches=offsetLayerWitness(baseOffsetLayers,positiveOffsetLayers,100);
    const restrictedMatches=offsetLayerWitness(zeroOffsetLayers,outerWallLayerSpans(parseGcodeToolpaths(restrictedZero)),0);
    const offsetReport={zeroComparison,restrictedComparison,restricted_zero_layer_match:restrictedMatches,
      layer_count:baseOffsetLayers.length,
      zero_layer_match:zeroMatches,positive_control_layer_match:positiveMatches,
      positive_control_max_z_delta_error_um:baseOffsetLayers.length===positiveOffsetLayers.length&&baseOffsetLayers.length?
        Math.max(...baseOffsetLayers.map((v,i)=>Math.abs(positiveOffsetLayers[i].z_um-v.z_um-100))):null,
      full_profile_parity_established:false,usable_for_printing:false};
    await writeFile(parityDir+'/machine-z-offset-witness.json',JSON.stringify(offsetReport,null,2)+'\n');
    console.log('WASM_MACHINE_Z_OFFSET_WITNESS '+JSON.stringify(offsetReport));
    assert.ok(zeroComparison.matches&&zeroMatches&&positiveMatches&&restrictedComparison.matches&&restrictedMatches,
      'Pinned zero Z offset, restricted forwarding or +0.1 mm positive control failed');
    // Pinned Print.cpp 2746–2766 validates a layer reset for relative E on
    // legacy Marlin. Reproduce the failed PR, then isolate the missing dependency.
    assert.equal(raw.use_relative_e_distances,'1');
    assert.equal(raw.before_layer_change_gcode,';BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n');
    const diagnosticInputs={...inputs,shaping:{},junctionWire:undefined,restrictedControls:true};
    await assert.rejects(()=>sliceMachineEnvelope({...diagnosticInputs,relativeDiagnostic:'missing-reset'}),
      /Relative extruder addressing requires resetting the extruder position/);
    const relativeCode=await sliceMachineEnvelope({...diagnosticInputs,relativeDiagnostic:'with-reset'});
    const lines=relativeCode.split(/\r?\n/);
    const commands=lines.map(line=>line.split(';')[0].trim());
    const modes=commands.filter(line=>/^M8[23](?:\s|$)/.test(line));
    const markers=lines.flatMap((line,i)=>line.trim()===';LW_RELATIVE_RESET'?[i]:[]);
    const relativeWalls=outerWallLayerSpans(parseGcodeToolpaths(relativeCode));
    const omittedWalls=outerWallLayerSpans(parseGcodeToolpaths(omitted));
    const sameOuterBounds=relativeWalls.length>1&&relativeWalls.length===omittedWalls.length&&
      relativeWalls.every((wall,i)=>wall.z_um===omittedWalls[i].z_um&&wall.strokes===omittedWalls[i].strokes&&
        ['xmin','xmax','ymin','ymax'].every(k=>Math.abs(wall[k]-omittedWalls[i][k])<=0.002));
    // Compare physical commanded E increments, not absolute E words. Keep the
    // previous bounds/count gate; matching bounds alone can hide wrong deposition.
    function compareRelativeWallDeposition(base,candidate){
      const axes=['x1','y1','z1','x2','y2','z2'];
      const valid=s=>s&&s.sourceMotion==='G1'&&[...axes,'commandedPositiveEMm'].every(k=>Number.isFinite(s[k]))&&s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<=0.0005&&Math.hypot(s.x2-s.x1,s.y2-s.y1)>=0.001;
      const report={matches:false,baseline_strokes:base.length,relative_strokes:candidate.length,layers:0,max_xyz_error_mm:0,max_stroke_e_error_mm:0,max_layer_e_relative_error:0,baseline_e_mm:0,relative_e_mm:0};
      if(!base.length||base.length!==candidate.length||!base.every(valid)||!candidate.every(valid))return report;
      const layers=new Map();
      for(let i=0;i<base.length;i++){
        const a=base[i],b=candidate[i],z=Math.round(a.z2*1000);
        if(z!==Math.round(b.z2*1000))return report;
        for(const k of axes)report.max_xyz_error_mm=Math.max(report.max_xyz_error_mm,Math.abs(a[k]-b[k]));
        report.max_stroke_e_error_mm=Math.max(report.max_stroke_e_error_mm,Math.abs(a.commandedPositiveEMm-b.commandedPositiveEMm));
        const sum=layers.get(z)||[0,0];
        sum[0]+=a.commandedPositiveEMm;sum[1]+=b.commandedPositiveEMm;layers.set(z,sum);
        report.baseline_e_mm+=a.commandedPositiveEMm;report.relative_e_mm+=b.commandedPositiveEMm;
      }
      report.layers=layers.size;
      for(const [a,b] of layers.values())report.max_layer_e_relative_error=Math.max(report.max_layer_e_relative_error,Math.abs(b/a-1));
      report.matches=report.layers>=2&&report.max_xyz_error_mm<=0.002&&report.max_stroke_e_error_mm<=0.00005&&report.max_layer_e_relative_error<=0.001;
      return report;
    }
    const syntheticDeposition=[0.2,0.4].map(z=>({sourceMotion:'G1',x1:0,y1:0,z1:z,x2:10,y2:0,z2:z,commandedPositiveEMm:0.3}));
    assert.ok(compareRelativeWallDeposition(syntheticDeposition,syntheticDeposition).matches);
    assert.ok(compareRelativeWallDeposition(syntheticDeposition,syntheticDeposition.map(s=>({...s,commandedPositiveEMm:0.30001}))).matches);
    for(const invalid of [syntheticDeposition.slice(1),[...syntheticDeposition].reverse(),
      syntheticDeposition.map((s,i)=>i?{...s,commandedPositiveEMm:0.31}:s),
      syntheticDeposition.map((s,i)=>i?{...s,x2:9}:s),
      syntheticDeposition.map(s=>({...s,commandedPositiveEMm:0})),
      syntheticDeposition.map(s=>({...s,commandedPositiveEMm:NaN}))])
      assert.equal(compareRelativeWallDeposition(syntheticDeposition,invalid).matches,false);
    const wallStrokes=code=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedMalformedMotion,0);
      assert.equal(parsed.skippedArcs,0);
      return parsed.layers.flatMap(layer=>layer.segments.filter(s=>s.feature==='outer wall'&&s.extrusion===true));
    };
    const baselineModes=omitted.split(/\r?\n/).map(line=>line.split(';')[0].trim()).filter(line=>/^M8[23](?:\s|$)/.test(line));
    const deposition=compareRelativeWallDeposition(wallStrokes(omitted),wallStrokes(relativeCode));
    const depositionReport={baseline_modes:baselineModes,relative_modes:modes,...deposition,
      restricted_profile_forwarding:false,native_parity_verified:false,usable_for_printing:false};
    await writeFile(parityDir+'/machine-relative-e-deposition-witness.json',JSON.stringify(depositionReport,null,2)+'\n');
    console.log('WASM_MACHINE_RELATIVE_E_DEPOSITION_WITNESS '+JSON.stringify(depositionReport));
    assert.ok(baselineModes.length>0&&baselineModes.every(mode=>/^M82(?:\s|$)/.test(mode)),'Expected absolute E baseline');
    assert.equal(deposition.layers,relativeWalls.length,'Deposition comparison must cover all wall layers');
    assert.ok(deposition.matches,'Relative E changed ordered outer-wall geometry or physical commanded extrusion');
    const relativeReport={missing_reset_rejected:true,modes,layer_reset_markers:markers.length,
      exact_reset_after_every_marker:markers.every(i=>commands[i+1]==='G92 E0'),
      outer_wall_layers:relativeWalls.length,same_outer_bounds:sameOuterBounds,
      restricted_profile_forwarding:false,native_parity_verified:false,usable_for_printing:false};
    await writeFile(parityDir+'/machine-relative-e-reset-witness.json',JSON.stringify(relativeReport,null,2)+'\n');
    console.log('WASM_MACHINE_RELATIVE_E_RESET_WITNESS '+JSON.stringify(relativeReport));
    assert.ok(modes.length>0&&modes.every(mode=>/^M83(?:\s|$)/.test(mode)), 'Expected actual relative E mode');
    assert.equal(markers.length,relativeWalls.length,'Expected a reset at every cube layer');
    assert.ok(relativeReport.exact_reset_after_every_marker,'Missing exact G92 E0 after layer marker');
    assert.ok(sameOuterBounds,'Relative E changed the cube outer wall bounds or stroke counts');
    // The source-pinned layer script includes a native placeholder and may
    // behave differently from the minimal reset witness. Verify it separately
    // before considering an atomic restricted adapter mapping.
    const pinnedRelative=await sliceMachineEnvelope({...diagnosticInputs,relativeDiagnostic:'pinned-layer-reset'});
    const pinnedLines=pinnedRelative.split(/\r?\n/);
    const pinnedCommands=pinnedLines.map(line=>line.split(';')[0].trim()).filter(Boolean);
    const pinnedModes=pinnedCommands.filter(line=>/^M8[23](?:\s|$)/.test(line));
    const pinnedMarkers=pinnedLines.flatMap((line,i)=>line.trim()===';BEFORE_LAYER_CHANGE'?[i]:[]);
    const pinnedResetCount=pinnedMarkers.filter(i=>/^;\s*[-+]?\d+(?:\.\d+)?$/.test(pinnedLines[i+1]?.trim()??'')&&pinnedLines[i+2]?.trim()==='G92 E0').length;
    const pinnedDeposition=compareRelativeWallDeposition(wallStrokes(relativeCode),wallStrokes(pinnedRelative));
    // Ignore only comments/blank lines: the two relative-mode slices should
    // produce exactly the same complete executable command sequence.
    const minimalCommands=commands.filter(Boolean);
    const sameCommands=pinnedCommands.length===minimalCommands.length&&pinnedCommands.every((line,i)=>line===minimalCommands[i]);
    const pinnedReport={modes:pinnedModes,markers:pinnedMarkers.length,expanded_layer_z_and_reset:pinnedResetCount,
      executable_command_count:pinnedCommands.length,same_commands_as_minimal_reset:sameCommands,
      deposition:pinnedDeposition,restricted_profile_forwarding:false,native_parity_verified:false,usable_for_printing:false};
    await writeFile(parityDir+'/machine-relative-e-pinned-layer-witness.json',JSON.stringify(pinnedReport,null,2)+'\n');
    console.log('WASM_MACHINE_RELATIVE_E_PINNED_LAYER_WITNESS '+JSON.stringify(pinnedReport));
    assert.deepEqual(pinnedModes,modes);
    assert.equal(pinnedMarkers.length,relativeWalls.length);
    assert.equal(pinnedResetCount,pinnedMarkers.length,'Expected expanded layer Z comment followed by exact reset');
    assert.ok(sameCommands,'Pinned layer script changed executable relative-mode commands');
    assert.ok(pinnedDeposition.matches,'Pinned layer script changed ordered wall deposition');
    const forwardedRelative=await sliceMachineEnvelope({...diagnosticInputs,relativeDiagnostic:'restricted-pinned-layer-reset'});
    const forwardedCommands=forwardedRelative.split(/\r?\n/).map(line=>line.split(';')[0].trim()).filter(Boolean);
    const forwardedMatches=forwardedCommands.length===pinnedCommands.length&&forwardedCommands.every((line,i)=>line===pinnedCommands[i]);
    const forwardedDeposition=compareRelativeWallDeposition(wallStrokes(pinnedRelative),wallStrokes(forwardedRelative));
    const forwardedReport={command_count:forwardedCommands.length,same_commands_as_pinned_diagnostic:forwardedMatches,
      deposition:forwardedDeposition,restricted_profile_forwarding:true,native_parity_verified:false,usable_for_printing:false};
    await writeFile(parityDir+'/machine-relative-e-restricted-pair-witness.json',JSON.stringify(forwardedReport,null,2)+'\n');
    console.log('WASM_MACHINE_RELATIVE_E_RESTRICTED_PAIR_WITNESS '+JSON.stringify(forwardedReport));
    assert.ok(forwardedMatches,'Restricted relative E pair changed executable commands');
    assert.ok(forwardedDeposition.matches,'Restricted relative E pair changed wall deposition');
    console.log('PASS: fixed relative E reset pair through restricted localhost adapter');
    assert.equal(raw.use_firmware_retraction,'0');
    assert.equal(raw.retraction_length,'0.8');
    assert.equal(raw.retraction_speed,'40');
  }else console.log('SKIP: pinned CR-10 envelope subset (local fixture not supplied)');
  await writeFile(parityDir+'/machine-joint-default-omission-witness.json',JSON.stringify(jointDefaultsReport,null,2)+'\n');
  console.log('WASM_MACHINE_JOINT_DEFAULT_OMISSION_WITNESS '+JSON.stringify(jointDefaultsReport));
  assert.ok(Object.values(jointDefaultsReport).every(w=>w.matches),'Joint omitted/explicit machine defaults diverged');
  console.log('PASS: isolated joint default omission vs explicit command sequence; no full profile parity');

  // Integration gate: the exact STL imported into the Prepare WebGL view
  // is the file passed to WASM in an opt-in local-only test.
  const prepare = await browser.newPage({ viewport: {width: 1440, height: 900} });
  try {
    const response = await prepare.goto(base + '?engineLab=1', {waitUntil: 'domcontentloaded'});
    assert.equal(response.status(), 200);
    await prepare.locator('#viewport-canvas canvas').waitFor({state:'visible', timeout:90000});
    await prepare.locator('#model-file').setInputFiles({
      name: 'prepare-cube.stl', mimeType: 'model/stl', buffer: cube,
    });
    await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
    await prepare.locator('#lab-js').setInputFiles({
      name:'slicer-mt.js', mimeType:'text/javascript',
      buffer:await readFile(artifactDir + '/slicer-mt.js'),
    });
    await prepare.locator('#lab-wasm').setInputFiles({
      name:'slicer-mt.wasm', mimeType:'application/wasm',
      buffer:await readFile(artifactDir + '/slicer-mt.wasm'),
    });
    await prepare.locator('#lab-load').click();
    await prepare.waitForFunction(() => {
      const text = document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('Ready:') || text.startsWith('FAILED');
    }, null, {timeout:120000});
    const loaded = await prepare.locator('#lab-status').innerText();
    assert.match(loaded, /^Ready: OrcaSlicer 2\.5\.0/);
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text = document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    }, null, {timeout:120000});
    const result = await prepare.locator('#lab-status').innerText();
    assert.match(result, /^PASS: 1 STL model\(s\)/);
    assert.equal(await prepare.locator('#lab-download').isVisible(), true);
    assert.equal(await prepare.locator('.gcode-layer-preview').isVisible(),true);
    const previewLayerCount=await prepare.locator('#lab-layer-range').getAttribute('max');
    assert.ok(Number(previewLayerCount)>0,'Expected multiple G-code layers');
    const initialPreviewStats=await prepare.locator('#lab-preview-stats').innerText();
    assert.match(initialPreviewStats,/extrusion segments/);
    assert.ok(Number(await prepare.locator('#lab-toolpath-canvas').getAttribute('data-segment-count'))>0);
    await prepare.locator('#lab-layer-range').fill('0');
    assert.match(await prepare.locator('#lab-layer-info').innerText(),/^1\//);
    assert.equal(await prepare.locator('#lab-3d-layer-range').inputValue(),'0',
      'Selecting 2D layer must update the 3D layer picker');
    assert.equal(await prepare.locator('.gcode-3d-preview').isVisible(),true);
    assert.equal(await prepare.locator('#lab-3d-canvas canvas').isVisible(),true);
    assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count'))>0);
    const initial3DMax=Number(await prepare.locator('#lab-3d-layer-range').getAttribute('max'));
    assert.ok(initial3DMax>0);
    await prepare.locator('#lab-3d-layer-range').fill('0');
    assert.equal(await prepare.locator('#lab-layer-range').inputValue(),'0',
      'Selecting 3D layer must update the 2D layer picker');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-layers'),'1');
    await prepare.locator('#lab-3d-layer-range').fill(String(initial3DMax));
    assert.equal(await prepare.locator('#lab-layer-range').inputValue(),String(initial3DMax));
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-layers'),String(initial3DMax+1));
    // The isolated 3D viewer can inspect one Z layer without mutating the
    // actual WASM G-code or rebuilding its toolpath geometries.
    const fullLayerSegments=Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments'));
    assert.ok(fullLayerSegments>0);
    const middleLayer=Math.floor(initial3DMax/2);
    await prepare.locator('#lab-3d-layer-range').fill(String(middleLayer));
    assert.equal(await prepare.locator('#lab-layer-range').inputValue(),String(middleLayer));
    assert.match(await prepare.locator('#lab-layer-info').innerText(),new RegExp(`^${middleLayer+1}/`));
    const cumulativeSegments=Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments'));
    await prepare.locator('#lab-3d-layer-mode').selectOption('single');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-layer-mode'),'single');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-layers'),'1');
    const singleLayerSegments=Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments'));
    assert.ok(singleLayerSegments>0&&singleLayerSegments<=cumulativeSegments&&cumulativeSegments<=fullLayerSegments);
    // Palette changes should preserve the chosen Z layer and display mode.
    await prepare.locator('#lab-3d-color-mode').selectOption('speed');
    assert.equal(await prepare.locator('#lab-3d-layer-range').inputValue(),String(middleLayer));
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-layer-mode'),'single');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments')),singleLayerSegments);
    await prepare.locator('#lab-3d-color-mode').selectOption('tool');
    await prepare.locator('#lab-3d-layer-mode').selectOption('through');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-layers'),String(middleLayer+1));
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments')),cumulativeSegments);
    await prepare.locator('#lab-3d-layer-range').fill(String(initial3DMax));
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-visible-segments')),fullLayerSegments);
    console.log('PASS: real Chrome/WASM synchronized 2D/3D layer pickers, single-layer visibility and palette switch');
    // Exercise the actual localhost 2D -> 3D feature selector with real
    // WASM-generated G-code. A selected type must filter deposition without
    // treating all travels as part of the selected type.
    const featureChoices=await prepare.locator('#lab-feature-filter option').count();
    assert.ok(featureChoices>=2,'Expected at least one deposition category');
    const featureKey=await prepare.locator('#lab-feature-filter option').nth(1).getAttribute('value');
    assert.notEqual(featureKey,'all');
    const all3DSegments=Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count'));
    assert.ok(all3DSegments>0);
    await prepare.locator('#lab-feature-filter').selectOption(featureKey);
    const selected3DSegments=Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count'));
    assert.ok(selected3DSegments>0 && selected3DSegments<all3DSegments,
      'Selecting deposition type must hide non-matching toolpaths (including travel)');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-feature-filter'),featureKey);
    await prepare.locator('#lab-feature-filter').selectOption('all');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments,
      'Restoring all paths must restore full 3D diagnostic geometry');
    console.log('PASS: actual Chrome feature select filters both 2D and 3D G-code previews without changing WASM output');
    // Guaranteed tagged-wipe witness independent of whether this printer
    // fixture emits wipes. Use a separate temporary isolated preview.
    const wipeWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const root=document.createElement('div');
      document.body.append(root);
      const preview=createLayerPreview(root);
      try{
        preview.show(['M83','G1 Z0.2',';TYPE:Outer wall','; LINE_WIDTH: 0.4','; LAYER_HEIGHT: 0.2','G1 X10 E1',
          ';WIPE_START','G1 X12 E-0.2','G1 X14 E0.1',';WIPE_END','G0 X16','G1 X20 E1'].join('\n'));
        const select=root.querySelector('#lab-feature-filter');
        const two=root.querySelector('#lab-toolpath-canvas');
        const three=root.querySelector('#lab-3d-canvas');
        const count=()=>[Number(two.dataset.segmentCount),Number(two.dataset.wipeSegmentCount),
          Number(three.dataset.segmentCount),Number(three.dataset.wipeSegmentCount)];
        const all=count();
        select.value='wipe';select.dispatchEvent(new Event('change'));
        const wipe=count();
        select.value='feature:outer wall';select.dispatchEvent(new Event('change'));
        const outer=count();
        select.value='travel';select.dispatchEvent(new Event('change'));
        const travel=count();
        select.value='all';select.dispatchEvent(new Event('change'));
        const restored=count();
        const toggle=root.querySelector('#lab-3d-bead-envelope');
        const color=root.querySelector('#lab-3d-color-mode');
        const meshCount=()=>[three.dataset.beadMode,Number(three.dataset.segmentCount),
          Number(three.dataset.beadCount),Number(three.dataset.lineSegmentCount),
          Number(three.dataset.visibleBeadCount),Number(three.dataset.renderedBeadTriangles)];
        const lineDefault=meshCount();
        toggle.checked=true;toggle.dispatchEvent(new Event('change'));
        const meshAll=meshCount();
        const instanceToggle=root.querySelector('#lab-3d-bead-instancing');
        const instanceCount=()=>[Number(three.dataset.instancedBeadCount),Number(three.dataset.expandedBeadCount)];
        const bufferBytes=()=>['beadPositionBytes','beadIndexBytes','beadMatrixBytes','beadBufferBytes']
          .map(key=>Number(three.dataset[key]));
        const expandedDefault=instanceCount(),expandedBytes=bufferBytes();
        instanceToggle.checked=true;instanceToggle.dispatchEvent(new Event('change'));
        const instancedAll=meshCount(),instancedCounts=instanceCount(),instancedBytes=bufferBytes();
        select.value='wipe';select.dispatchEvent(new Event('change'));
        const meshWipe=meshCount(),instancedWipeCounts=instanceCount(),wipeBytes=bufferBytes();
        select.value='feature:outer wall';select.dispatchEvent(new Event('change'));
        const meshOuter=meshCount();
        color.value='width';color.dispatchEvent(new Event('change'));
        const meshWidth=meshCount(),instancedWidthCounts=instanceCount();
        select.value='all';select.dispatchEvent(new Event('change'));
        const meshRestored=meshCount();
        instanceToggle.checked=false;instanceToggle.dispatchEvent(new Event('change'));
        const expandedRestored=instanceCount();
        toggle.checked=false;toggle.dispatchEvent(new Event('change'));
        const lineRestored=meshCount();
        // Two deliberately thick synthetic beads resolve multiple interior faces
        // at the default camera distance. Read the actual framebuffer in the
        // same task as the synchronous render, before browser compositing.
        color.value="tool";toggle.checked=true;instanceToggle.checked=true;
        preview.show(["M83","G1 Z4",";TYPE:Outer wall","; LINE_WIDTH: 8",
          "; LAYER_HEIGHT: 4","G1 X20 E0.5","G1 X40 E0.5"].join("\n"));
        select.value="feature:outer wall";select.dispatchEvent(new Event("change"));
        const gl=three.querySelector("canvas").getContext("webgl2");
        const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        const pixels=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        // Count warm, locally uniform interior pixels, excluding background
        // and most antialiased edges. Do not pin platform-specific RGB values.
        const faces=new Map();
        for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
          const i=(y*w+x)*4,r=pixels[i],g=pixels[i+1],b=pixels[i+2];
          if(!(r>g+12&&g>b+12))continue;
          if(![-4,4,-4*w,4*w].every(d=>pixels[i+d]===r&&pixels[i+d+1]===g&&pixels[i+d+2]===b))continue;
          const k=r+","+g+","+b;faces.set(k,(faces.get(k)??0)+1);
        }
        const shadedFaces=[...faces.values()].filter(n=>n>=20).length>=2;
        const shadedInstanceCounts=instanceCount();
        // A lone eligible bead uses the unchanged expanded geometry even with
        // instancing enabled. Separate layers are separate drawing batches.
        preview.show(["M83","G1 Z0.2",";TYPE:Outer wall","; LINE_WIDTH: 0.4",
          "; LAYER_HEIGHT: 0.2","G1 X10 E1"].join("\n"));
        const singleton={counts:instanceCount(),bytes:bufferBytes(),triangles:meshCount()[5]};
        preview.show(["M83","G1 Z0.2",";TYPE:Outer wall","; LINE_WIDTH: 0.4",
          "; LAYER_HEIGHT: 0.2","G1 X10 E1","G1 Z0.4","G1 X20 E1"].join("\n"));
        const twoSingletons={counts:instanceCount(),bytes:bufferBytes()};
        // Keep both beads within the preview camera's far plane. The original
        // ~100,000 mm offset put the entire mesh beyond it after auto-fit,
        // yielding zero rendered triangles regardless of the command prefix.
        // This moderate offset still fails the stricter instance guard.
        const {planarBeadEnvelope,planarBeadInstanceMatrix}=await import('/scripts/gcode-3d-vertices.mjs');
        const fallback={extrusion:true,sourceMotion:"G1",x1:500.001,y1:500.001,z1:0.2,
          x2:509.011,y2:501.019,z2:0.2,annotatedWidthMm:0.4,annotatedHeightMm:0.2};
        const eligible={...fallback,x1:0,y1:0,x2:10,y2:0};
        if(!planarBeadEnvelope(fallback)||planarBeadInstanceMatrix(fallback)!==null||
          !planarBeadInstanceMatrix(eligible))throw new Error('Mixed singleton witness no longer exercises both geometry paths');
        // A small mixed batch should use one exact expanded mesh instead.
        preview.show(["M83","G1 Z0.2",";TYPE:Outer wall","; LINE_WIDTH: 0.4",
          "; LAYER_HEIGHT: 0.2","G1 X10 E1","G0 X500.001 Y500.001",
          "G1 X509.011 Y501.019 E1"].join("\n"));
        const mixedSingleton={counts:instanceCount(),bytes:bufferBytes()};
        const prefix=root.querySelector('#lab-command-prefix');
        const setPrefix=n=>{prefix.value=String(n);prefix.dispatchEvent(new Event('input'));};
        const prefixBeads=()=>[Number(three.dataset.visibleBeadCount),Number(three.dataset.renderedBeadTriangles)];
        setPrefix(2);const mixedPrefix=prefixBeads();
        setPrefix(0);const mixedEmpty=prefixBeads();
        setPrefix(prefix.max);const mixedFull=prefixBeads();
        preview.show(['M83','G1 Z0.2','; LINE_WIDTH: 0.4','; LAYER_HEIGHT: 0.2','G1 X10 E1','G1 X20 E1'].join('\n'));
        setPrefix(2);const instancedPrefix=prefixBeads();
        instanceToggle.checked=false;instanceToggle.dispatchEvent(new Event('change'));
        const expandedPrefix=prefixBeads();
        const THREE=await import('three');
        const indexWitness=new THREE.BufferGeometry();
        indexWitness.setIndex([65534]);const beforeIndexWidth=indexWitness.index.array.BYTES_PER_ELEMENT;
        indexWitness.setIndex([65535]);const afterIndexWidth=indexWitness.index.array.BYTES_PER_ELEMENT;
        indexWitness.dispose();
        const indexWidths=[beforeIndexWidth,afterIndexWidth];
        // Single-group, many-bead witness; count allocated arrays rather than
        // treating every index as 32-bit or ignoring per-group template cost.
        const manyBeads=['M83','G1 Z0.2',';TYPE:Outer wall','; LINE_WIDTH: 0.4','; LAYER_HEIGHT: 0.2',
          ...Array.from({length:128},(_,i)=>'G1 X'+(i%2?10:20)+' E0.01')].join('\n');
        instanceToggle.checked=false;
        preview.show(manyBeads);
        const manyExpanded={counts:instanceCount(),bytes:bufferBytes()};
        instanceToggle.checked=true;instanceToggle.dispatchEvent(new Event('change'));
        const manyInstanced={counts:instanceCount(),bytes:bufferBytes()};
        // Explicit upper bound: do not silently omit any path above the cap.
        toggle.checked=true;
        preview.show(['M83','G1 Z0.2','; LINE_WIDTH: 0.4','; LAYER_HEIGHT: 0.2',
          ...Array.from({length:20_001},(_,i)=>'G1 X'+(i%2?10:20)+' E0.01')].join('\n'));
        const limit=meshCount(),limitInstances=instanceCount(),limitBytes=bufferBytes();
        preview.clear();
        return {all,wipe,outer,travel,restored,cleared:count(),lineDefault,meshAll,meshWipe,meshOuter,
          meshWidth,meshRestored,lineRestored,shadedFaces,limit,meshCleared:meshCount(),unchecked:!toggle.checked,
          expandedDefault,instancedAll,instancedCounts,instancedWipeCounts,instancedWidthCounts,expandedRestored,
          shadedInstanceCounts,limitInstances,clearedInstances:instanceCount(),instanceUnchecked:!instanceToggle.checked,
          expandedBytes,instancedBytes,wipeBytes,singleton,twoSingletons,mixedSingleton,mixedPrefix,mixedEmpty,mixedFull,instancedPrefix,expandedPrefix,indexWidths,manyExpanded,manyInstanced,limitBytes,clearedBytes:bufferBytes()};
      }finally{preview.clear();root.remove();}
    });
    assert.deepEqual(wipeWitness,{all:[5,2,6,2],wipe:[2,2,2,2],outer:[2,0,2,0],travel:[1,0,2,0],restored:[5,2,6,2],cleared:[0,0,0,0],
      lineDefault:['line',6,0,6,0,0],meshAll:['envelope',6,2,4,2,24],
      meshWipe:['envelope',2,0,2,0,0],meshOuter:['envelope',2,2,0,2,24],
      meshWidth:['envelope',2,2,0,2,24],meshRestored:['envelope',6,2,4,2,24],
      lineRestored:['line',6,0,6,0,0],shadedFaces:true,limit:['limit',20_002,0,20_002,0,0],
      meshCleared:['line',0,0,0,0,0],unchecked:true,
      expandedDefault:[0,2],instancedAll:['envelope',6,2,4,2,24],instancedCounts:[2,0],instancedWipeCounts:[0,0],
      instancedWidthCounts:[2,0],expandedRestored:[0,2],shadedInstanceCounts:[2,0],limitInstances:[0,0],clearedInstances:[0,0],instanceUnchecked:true,
      expandedBytes:[192,144,0,336],instancedBytes:[96,72,128,296],wipeBytes:[0,0,0,0],
      singleton:{counts:[0,1],bytes:[96,72,0,168],triangles:12},
      twoSingletons:{counts:[0,2],bytes:[192,144,0,336]},
      mixedSingleton:{counts:[0,2],bytes:[192,144,0,336]},mixedPrefix:[1,12],mixedEmpty:[0,0],mixedFull:[2,24],instancedPrefix:[1,12],expandedPrefix:[1,12],indexWidths:[2,4],manyExpanded:{counts:[0,128],bytes:[12288,9216,0,21504]},
      manyInstanced:{counts:[128,0],bytes:[96,72,8192,8360]},limitBytes:[0,0,0,0],clearedBytes:[0,0,0,0]});
    console.log('BEAD_BUFFER_CENSUS '+JSON.stringify({expanded:wipeWitness.manyExpanded,instanced:wipeWitness.manyInstanced,singleton:wipeWitness.singleton,twoSingletons:wipeWitness.twoSingletons,mixedSingleton:wipeWitness.mixedSingleton,indexWidths:wipeWitness.indexWidths}));
    console.log('PASS: isolated Chrome rectangular bead triangles, shaded face pixels, filters, palette, line fallback, cap and reset');
    console.log('PASS: actual isolated Chrome travel-only and wipe-only 2D/3D filtering and clearing on tagged synthetic G-code');
    // A stationary viewport must stop issuing WebGL draws while remaining
    // responsive to layer changes, canvas size, camera input and clear/show.
    const demandWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const root=document.createElement('div');document.body.append(root);
      const preview=createLayerPreview(root);
      const source=['M83','G1 Z0.2','G1 X10 E1','G1 Z0.4','G1 X20 E1'].join('\n');
      const frames=async n=>{for(let i=0;i<n;i++)await new Promise(resolve=>requestAnimationFrame(resolve));};
      try{
        preview.show(source);
        const host=root.querySelector('#lab-3d-canvas');
        const count=()=>Number(host.dataset.renderCount);
        await frames(12);const idleStart=count();await frames(8);
        const idle=count()===idleStart&&idleStart>0;
        const slider=root.querySelector('#lab-3d-layer-range');
        slider.value='0';slider.dispatchEvent(new Event('input'));
        const layer=count()>idleStart&&host.dataset.visibleLayers==='1';
        await frames(4);const beforeResize=count();
        host.style.width='280px';await frames(8);
        const resized=count()>beforeResize;
        const beforeWheel=count();
        host.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true,cancelable:true}));
        await frames(4);const camera=count()>beforeWheel;
        // Clear while a camera update can still be pending.
        preview.clear();const beforeClear=count();await frames(8);
        const cleared=count()===beforeClear;
        preview.show(source);await frames(8);
        return {idle,layer,resized,camera,cleared,reopened:count()>beforeClear};
      }finally{preview.clear();root.remove();}
    });
    assert.deepEqual(demandWitness,{idle:true,layer:true,resized:true,camera:true,cleared:true,reopened:true});
    console.log('PASS: isolated Chrome 3D demand rendering, idle, layer, resize, camera and clear/reopen');
    // Compare actual canvas pixels rather than trusting a declared frame.
    const fixedFrameWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const root=document.createElement('div');document.body.append(root);
      const preview=createLayerPreview(root);
      const source=['M83','G1 Z0.2',';TYPE:Outer wall','G1 X10 E1',
        'G1 Z0.4','G0 X0','G1 X10 E1',';TYPE:Inner wall','G1 X100 E1'].join('\n');
      try{
        preview.show(source);
        const canvas=root.querySelector('#lab-toolpath-canvas');
        const range=root.querySelector('#lab-layer-range');
        const select=root.querySelector('#lab-feature-filter');
        const ctx=canvas.getContext('2d');
        const orangeColumn=x=>{
          const p=ctx.getImageData(x,0,1,canvas.height).data;
          for(let i=0;i<p.length;i+=4)
            if(p[i]>150&&p[i]>p[i+1]+20&&p[i+1]>p[i+2]+20)return true;
          return false;
        };
        const sample=()=>[orangeColumn(30),orangeColumn(200)];
        const full=sample();
        range.value='0';range.dispatchEvent(new Event('input'));
        const earlier=sample();
        range.value='1';range.dispatchEvent(new Event('input'));
        const outerKey='feature:outer wall'; // parser normalizes feature names
        if(!Array.from(select.options).some(option=>option.value===outerKey))
          throw new Error('Expected normalized outer wall filter option');
        select.value=outerKey;select.dispatchEvent(new Event('change'));
        if(select.value!==outerKey||canvas.dataset.segmentCount!=='1')
          throw new Error('Expected exactly one selected planar outer-wall segment');
        const filtered=sample();
        preview.clear();
        preview.show(['M83','G1 Z0.2','G1 X10 E1'].join('\n'));
        return {full,earlier,filtered,newProject:sample()};
      }finally{preview.clear();root.remove();}
    });
    assert.deepEqual(fixedFrameWitness,{full:[true,true],earlier:[true,false],
      filtered:[true,false],newProject:[true,true]});
    console.log('PASS: isolated Chrome 2D fixed project frame across layers, features and new project');
    // A source-command prefix includes all chords of an arc at once and
    // stationary events in their original sequence, before feature filtering.
    const prefixWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const {parseGcodeToolpaths}=await import('/scripts/gcode-preview-parser.mjs');
      const root=document.createElement('div');document.body.append(root);
      const preview=createLayerPreview(root);
      const source=['M83','G0 X10 Z0.2','G3 X0 Y10 I-10 J0 E1','G1 E-1',
        'G1 X0 Y20 E1','G1 Z0.4','G1 X10 E1'].join('\n');
      try{
        const data=preview.show(source);
        const arcChords=data.layers[0].segments.filter(s=>s.sourceLine===3).length;
        const prefix=root.querySelector('#lab-command-prefix');
        const layer=root.querySelector('#lab-layer-range');
        const threeLayer=root.querySelector('#lab-3d-layer-range');
        const select=root.querySelector('#lab-feature-filter');
        const canvas=root.querySelector('#lab-toolpath-canvas');
        const host=root.querySelector('#lab-3d-canvas');
        const counts=()=>[Number(canvas.dataset.segmentCount),Number(canvas.dataset.retractionEventCount)];
        const set=(control,value,event='input')=>{control.value=String(value);control.dispatchEvent(new Event(event));};
        set(layer,0);
        const counts3=()=>[Number(host.dataset.visibleSegments),Number(host.dataset.visibleRetractionEvents)];
        const full=counts(),max=Number(prefix.max),threeFull=counts3();
        const endpoint=()=>root.querySelector('#lab-command-endpoint').textContent;
        const requireEndpoint=(line,x,y,z)=>{
          const expected='Represented line '+line+' endpoint · X '+x.toFixed(3)+' Y '+y.toFixed(3)+' Z '+z.toFixed(3)+' mm';
          if(endpoint()!==expected)throw new Error('Incorrect represented endpoint: '+endpoint());
        };
        const marker=root.querySelector('#lab-command-endpoint-marker');
        const THREE=await import('three');
        const gl=host.querySelector('canvas').getContext('webgl2');
        // Read actual 3D pixels in the same task as synchronous WebGL render.
        const marker3Center=()=>{
          const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
          const pixels=new Uint8Array(w*h*4);
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          let n=0,sx=0,sy=0;
          for(let i=0;i<pixels.length;i+=4){
            if(pixels[i]<25&&pixels[i+1]>200&&pixels[i+2]>235){
              const p=i/4;sx+=p%w;sy+=Math.floor(p/w);n++;
            }
          }
          return n?[sx/n,sy/n]:null;
        };
        const requireMarker3=(x,y,z)=>{
          const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
          // Independent expected projection of this known 0..10 × 0..20 ×
          // 0..0.4 fixture, using the initial preview camera and fixed framing.
          const expectedCamera=new THREE.PerspectiveCamera(45,w/h,0.1,100000);
          expectedCamera.up.set(0,0,1);
          expectedCamera.position.set(61,-60,52.7);
          expectedCamera.lookAt(5,10,0.2);
          expectedCamera.updateMatrixWorld(true);
          const p=new THREE.Vector3(x,y,z).project(expectedCamera);
          const center=marker3Center();
          if(host.dataset.endpointMarkerVisible!=='true'||!center||
             Math.abs(center[0]-(p.x+1)*w/2)>3||
             Math.abs(center[1]-(p.y+1)*h/2)>3)
            throw new Error('Incorrect 3D endpoint marker: '+JSON.stringify({center,expected:[(p.x+1)*w/2,(p.y+1)*h/2]}));
        };
        const requireNoMarker3=()=>{
          if(host.dataset.endpointMarkerVisible!=='false'||marker3Center())
            throw new Error('Unexpected 3D endpoint marker');
        };
        // Witness actual rendered cyan pixels, not just a DOM status flag.
        const markerCenter=()=>{
          const {data}=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
          let n=0,sx=0,sy=0;
          for(let i=0;i<data.length;i+=4){
            if(data[i]===0&&data[i+1]===229&&data[i+2]===255&&data[i+3]===255){
              const p=i/4;sx+=p%canvas.width;sy+=Math.floor(p/canvas.width);n++;
            }
          }
          return n?[sx/n,sy/n]:null;
        };
        const requireMarker=(x,y)=>{
          const center=markerCenter();
          // Fixed frame x=0..10, y=0..20, 16.5 pixels/mm.
          if(!center||Math.abs(center[0]-(97.5+16.5*x))>2||
             Math.abs(center[1]-(345-16.5*y))>2)
            throw new Error('Incorrect 2D endpoint marker: '+JSON.stringify(center));
        };
        requireEndpoint(5,0,20,0.2);
        if(marker.checked||markerCenter())throw new Error('Endpoint marker must be opt-in');
        requireNoMarker3();
        marker.checked=true;marker.dispatchEvent(new Event('change'));
        requireMarker(0,20);requireMarker3(0,20,0.2);
        set(prefix,0);const empty=counts(),empty3=counts3();
        if(!endpoint().includes('unavailable')||markerCenter())throw new Error('Empty prefix claims an endpoint');
        requireNoMarker3();
        set(prefix,1);const travel=counts(),travel3=counts3();
        requireEndpoint(2,10,0,0.2);requireMarker(10,0);requireMarker3(10,0,0.2);
        set(prefix,2);const arc=counts(),arc3=counts3();
        requireEndpoint(3,0,10,0.2);requireMarker(0,10);requireMarker3(0,10,0.2);
        set(prefix,3);const retract=counts(),retract3=counts3();
        requireEndpoint(4,0,10,0.2);requireMarker3(0,10,0.2);
        set(select,'event:retract','change');const filtered=counts(),filtered3=counts3();
        requireEndpoint(4,0,10,0.2);requireMarker(0,10);requireMarker3(0,10,0.2);
        set(select,'all','change');const preserved=prefix.value==='3';
        const preserved3=counts3();
        set(prefix,4);const restored=counts(),restored3=counts3();
        set(threeLayer,1);requireEndpoint(7,10,20,0.4);requireMarker3(10,20,0.4);
        set(threeLayer,0);requireEndpoint(5,0,20,0.2);requireMarker3(0,20,0.2);
        marker.checked=false;marker.dispatchEvent(new Event('change'));requireNoMarker3();
        marker.checked=true;marker.dispatchEvent(new Event('change'));requireMarker3(0,20,0.2);
        const reset=prefix.value===prefix.max&&counts()[0]===full[0]&&counts3()[0]===threeFull[0];
        // Earlier layers stay complete while the selected layer is empty.
        set(layer,1);set(prefix,0);const earlierComplete=counts3();
        set(root.querySelector('#lab-3d-layer-mode'),'single','change');const singleEmpty=counts3();
        // Playback uses the same slider/render path and stops on user edits.
        set(layer,0);
        const play=root.querySelector('#lab-command-playback');
        const rate=root.querySelector('#lab-command-playback-rate');
        const isPlaying=()=>play.textContent==='Pause command prefix';
        const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
        const waitFor=async predicate=>{
          for(let i=0;i<120;i++){if(predicate())return;await delay(50);}
          throw new Error('Command playback did not advance or stop');
        };
        if(play.disabled||rate.disabled||rate.value!=='5'||isPlaying())throw new Error('Playback should be available but opt-in at the default rate');
        play.click();
        if(!isPlaying()||prefix.value!=='0'||counts()[0]!==0||counts3()[0]!==0)
          throw new Error('Playing from full must restart both views at zero');
        await waitFor(()=>Number(prefix.value)>0);
        play.click();
        const pausedPrefix=prefix.value;
        if(isPlaying())throw new Error('Pause did not stop playback');
        await delay(300);
        if(prefix.value!==pausedPrefix)throw new Error('Paused playback advanced');
        play.click();
        await waitFor(()=>!isPlaying());
        if(prefix.value!==prefix.max||counts()[0]!==full[0]||counts3()[0]!==threeFull[0])
          throw new Error('Playback did not restore complete synchronized views');
        requireEndpoint(5,0,20,0.2);
        // Inspect the real timer request on a partial prefix (no synchronous redraw).
        // Preserve the native timer and restore it immediately, even on failure.
        const startAtRate=(value,expectedDelay)=>{
          set(rate,value,'change');
          const nativeTimeout=window.setTimeout,requested=[];
          window.setTimeout=function(fn,ms,...args){requested.push(ms);return nativeTimeout.call(window,fn,ms,...args);};
          try{play.click();}finally{window.setTimeout=nativeTimeout;}
          if(!isPlaying()||!requested.includes(expectedDelay))throw new Error('Incorrect command playback delay '+value);
        };
        set(prefix,1);startAtRate('1',1000);
        set(rate,'10','change');
        if(isPlaying()||prefix.value!=='1')throw new Error('Rate change must pause without moving prefix');
        await delay(1100);
        if(prefix.value!=='1')throw new Error('Rate change retained a stale timer');
        startAtRate('10',100);
        await waitFor(()=>!isPlaying());
        if(prefix.value!==prefix.max||counts()[0]!==full[0]||counts3()[0]!==threeFull[0])throw new Error('Fast rate lost synchronized completion');
        set(rate,'invalid','change');
        if(rate.value!=='5')throw new Error('Invalid rate did not restore default');
        set(prefix,1);startAtRate('5',200);play.click();
        play.click();set(prefix,2);
        await delay(300);
        if(isPlaying()||prefix.value!=='2')throw new Error('Manual scrub did not cancel playback');
        play.click();set(threeLayer,1);
        await delay(300);
        if(isPlaying()||prefix.value!==prefix.max)throw new Error('Layer change did not cancel playback');
        const across=root.querySelector('#lab-command-playback-across');
        if(across.disabled||across.checked)throw new Error('Cross-layer playback should be opt-in');
        set(root.querySelector('#lab-3d-layer-mode'),'through','change');
        set(layer,0);
        across.checked=true;across.dispatchEvent(new Event('change'));
        set(rate,'10','change');
        play.click();
        await waitFor(()=>!isPlaying());
        if(layer.value!=='1'||threeLayer.value!=='1'||prefix.value!==prefix.max||
           counts()[0]!==1||counts3()[0]!==threeFull[0]+2)
          throw new Error('Cross-layer playback lost synchronized completion');
        requireEndpoint(7,10,20,0.4);
        set(layer,0);set(prefix,1);play.click();
        across.checked=false;across.dispatchEvent(new Event('change'));
        await delay(300);
        if(isPlaying()||prefix.value!=='1')throw new Error('Continuation change retained timer');
        preview.show(source+'\nG1 Z0.2\nG1 X20 E1');
        if(!across.disabled||across.checked)throw new Error('Interleaved Z groups permit false source-order playback');
        preview.show(source);
        set(rate,'10','change');play.click();
        preview.showParsed(parseGcodeToolpaths(source));
        await delay(300);
        if(!play.disabled||!rate.disabled||rate.value!=='5'||isPlaying()||!across.disabled||across.checked)throw new Error('Legacy data retained playback or rate');
        const missing=prefix.disabled&&root.querySelector('#lab-command-prefix-info').textContent.includes('unavailable');
        if(!endpoint().includes('unavailable')||marker.checked||markerCenter())throw new Error('Legacy metadata claims endpoint');
        marker.checked=true;marker.dispatchEvent(new Event('change'));
        if(markerCenter())throw new Error('Legacy metadata draws endpoint marker');
        requireNoMarker3();
        preview.show(source);
        set(rate,'1','change');play.click();
        preview.clear();
        await delay(300);
        if(isPlaying()||!play.disabled||!rate.disabled||rate.value!=='5'||prefix.value!=='0'||!across.disabled||across.checked)throw new Error('Clear retained playback or rate');
        if(endpoint()!==''||marker.checked||markerCenter()||host.dataset.endpointMarkerVisible!=='false')throw new Error('Cleared preview retains endpoint');
        return {arcChords,max,full,empty,travel,arc,retract,filtered,preserved,threeFull,empty3,travel3,arc3,retract3,filtered3,preserved3,restored3,earlierComplete,singleEmpty,restored,reset,missing,cleared:prefix.disabled&&prefix.value==='0'};
      }finally{preview.clear();root.remove();}
    });
    const chords=prefixWitness.arcChords;
    assert.ok(chords>1);
    assert.deepEqual(prefixWitness,{arcChords:chords,max:4,full:[chords+1,1],empty:[0,0],
      travel:[0,0],arc:[chords,0],retract:[chords,1],filtered:[0,1],preserved:true,
      threeFull:[chords+2,1],empty3:[0,0],travel3:[1,0],arc3:[chords+1,0],retract3:[chords+1,1],filtered3:[0,1],preserved3:[chords+1,1],restored3:[chords+2,1],earlierComplete:[chords+2,1],singleEmpty:[0,0],restored:[chords+1,1],reset:true,missing:true,cleared:true});
    console.log('PASS: isolated Chrome shared 2D/3D command prefix with atomic arcs, events, filter and layer reset');
    console.log('PASS: isolated Chrome opt-in command playback, bounded rate delays, rate-change cancellation, pause/resume, completion, scrub, layer, legacy and clear');
    // Prove the actual DOM preview consumes explicit caller dialect options;
    // a synthetic command fixture avoids adding another native slice.
    const dialectWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const root=document.createElement('div');document.body.append(root);
      const preview=createLayerPreview(root);
      const source='T0\nG1 X10 E1\nN17T-1\nG1 X20 E100\nG1 X30 E101\nN18T0\nG1 X40 E200\nG1 X50 E201';
      try{
        const snapshot=options=>{
          const parsed=preview.show(source,options);
          return {extrusions:parsed.extrusions,omitted:parsed.skippedUnlocatedMotions,
            tools:parsed.layers.flatMap(l=>l.segments.map(s=>s.toolId)),
            two:Number(root.querySelector('#lab-toolpath-canvas').dataset.segmentCount),
            three:Number(root.querySelector('#lab-3d-canvas').dataset.segmentCount)};
        };
        return {explicit:snapshot({gcodeFlavor:'reprapfirmware'}),omitted:snapshot(undefined)};
      }finally{preview.clear();root.remove();}
    });
    assert.deepEqual(dialectWitness,{explicit:{extrusions:3,omitted:2,tools:[0,null,0],two:3,three:3},
      omitted:{extrusions:5,omitted:0,tools:[0,0,0,0,0],two:5,three:5}});
    console.log('PASS: isolated Chrome explicit RepRap preview context and omitted-context reset, compact tool selectors');
    // Separate point events and layer visibility on an explicit-E fixture.
    const pointWitness=await prepare.evaluate(async()=>{
      const {createLayerPreview}=await import('/scripts/gcode-layer-preview.mjs');
      const root=document.createElement('div');document.body.append(root);
      const preview=createLayerPreview(root);
      try{
        preview.show(['M83','G1 Z0.2',';TYPE:Outer wall','G1 X10 E1','G1 E-1','G0 X12','G1 E1','G1 Z0.4','G1 X20 E1','G1 E-1'].join('\n'));
        const select=root.querySelector('#lab-feature-filter'),two=root.querySelector('#lab-toolpath-canvas'),three=root.querySelector('#lab-3d-canvas');
        const range=root.querySelector('#lab-layer-range'),mode=root.querySelector('#lab-3d-layer-mode');
        const count=()=>[Number(two.dataset.retractionEventCount),Number(three.dataset.retractionEventCount),Number(three.dataset.visibleRetractionEvents),Number(three.dataset.segmentCount)];
        const all=count();
        select.value='event:retract';select.dispatchEvent(new Event('change'));
        const retract=count();
        range.value='0';range.dispatchEvent(new Event('input'));
        const earlier=count();
        mode.value='single';mode.dispatchEvent(new Event('change'));
        const single=count();
        select.value='event:unretract';select.dispatchEvent(new Event('change'));
        const unretract=count();
        preview.clear();
        return {all,retract,earlier,single,unretract,cleared:count()};
      }finally{preview.clear();root.remove();}
    });
    assert.deepEqual(pointWitness,{all:[1,3,3,5],retract:[1,2,2,0],earlier:[1,2,1,0],single:[1,2,1,0],unretract:[1,1,1,0],cleared:[0,0,0,0]});
    console.log('PASS: isolated Chrome retract/unretract point filters, layer synchronization and clearing');
    // Palette changes must not mutate toolpaths actually generated by WASM.
    await prepare.locator('#lab-3d-color-mode').selectOption('speed');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'speed');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-active-color-classes'))>0);
    assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),/not measured/);
    await prepare.locator('#lab-feature-filter').selectOption(featureKey);
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),selected3DSegments);
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'speed');
    await prepare.locator('#lab-feature-filter').selectOption('all');
    await prepare.locator('#lab-3d-color-mode').selectOption('tool');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'tool');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    console.log('PASS: real Chrome 3D commanded-F palette toggles without mutating WASM toolpaths');
    await prepare.locator('#lab-3d-color-mode').selectOption('fan');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'fan');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-active-color-classes'))>0);
    assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),/Fan unknown.*explicit part fan PWM.*not measured/);
    await prepare.locator('#lab-feature-filter').selectOption(featureKey);
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),selected3DSegments);
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'fan');
    await prepare.locator('#lab-feature-filter').selectOption('all');
    await prepare.locator('#lab-3d-color-mode').selectOption('tool');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    console.log('PASS: real Chrome fan PWM palette preserves filtered and total segment counts');
    await prepare.locator('#lab-3d-color-mode').selectOption('temperature');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'temperature');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-active-color-classes'))>0);
    assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),/Temperature unknown.*explicit nozzle setpoint.*not measured/);
    await prepare.locator('#lab-feature-filter').selectOption(featureKey);
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),selected3DSegments);
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'temperature');
    await prepare.locator('#lab-feature-filter').selectOption('all');
    await prepare.locator('#lab-3d-color-mode').selectOption('tool');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    console.log('PASS: real Chrome nozzle setpoint palette preserves filtered and total segment counts');
    await prepare.locator('#lab-3d-color-mode').selectOption('pa');
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'pa');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-active-color-classes'))>0);
    assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),/PA unknown.*last PA command, any target; not effective per-tool PA or measured pressure/);
    await prepare.locator('#lab-feature-filter').selectOption(featureKey);
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),selected3DSegments);
    assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),'pa');
    await prepare.locator('#lab-feature-filter').selectOption('all');
    await prepare.locator('#lab-3d-color-mode').selectOption('tool');
    assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    console.log('PASS: real Chrome last PA command palette preserves filtered and total segment counts');
    for(const [mode,legend] of [["width",/Width unknown.*explicit line width annotation.*not inferred or measured bead geometry/],["height",/Height unknown.*explicit layer height annotation.*not inferred or measured bead geometry/]]) {
      await prepare.locator('#lab-3d-color-mode').selectOption(mode);
      assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),mode);
      assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
      assert.ok(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-active-color-classes'))>0);
      assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),legend);
      await prepare.locator('#lab-feature-filter').selectOption(featureKey);
      assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),selected3DSegments);
      assert.equal(await prepare.locator('#lab-3d-canvas').getAttribute('data-color-mode'),mode);
      await prepare.locator('#lab-feature-filter').selectOption('all');
      await prepare.locator('#lab-3d-color-mode').selectOption('tool');
      assert.equal(Number(await prepare.locator('#lab-3d-canvas').getAttribute('data-segment-count')),all3DSegments);
    }
    console.log('PASS: real Chrome annotated dimension palettes preserve filtered and total segment counts');

    console.log('PASS: 3D WASM G-code toolpaths, orbit canvas, and adjustable visible layer range');
    console.log('PASS: actual WASM G-code rendered as navigable layer toolpaths');
    console.log('PASS: Prepare UI selected STL → local WASM → G-code download');
    const initialHash = await prepare.locator('#lab-download').evaluate(async link => {
      const bytes = await (await fetch(link.href)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256',bytes);
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
    });
    // Make a genuine UI edit and ensure it affects the native WASM result.
    await prepare.locator('#transform-x').fill('10');
    await prepare.locator('#transform-x').press('Tab');
    await prepare.locator('#transform-rz').fill('90');
    await prepare.locator('#transform-rz').press('Tab');
    await prepare.locator('#transform-sx').fill('1.2');
    await prepare.locator('#transform-sx').press('Tab');
    assert.equal(await prepare.locator('#lab-slice').isEnabled(),true);
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text = document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    }, null, {timeout:120000});
    const transformedResult = await prepare.locator('#lab-status').innerText();
    assert.ok(transformedResult.startsWith('PASS: 1 STL model(s)'), transformedResult);
    const transformedHash = await prepare.locator('#lab-download').evaluate(async link => {
      const bytes = await (await fetch(link.href)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256',bytes);
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(transformedHash,initialHash,'Native output must change after Prepare transform');
    console.log('PASS: numeric Prepare position/rotation/scale alter real WASM G-code');
    // A second STL must appear as another native object, and change the
    // generated G-code. Keep the translated objects separated on the plate.
    await prepare.locator('#model-file').setInputFiles({
      name: 'second-cube.stl', mimeType: 'model/stl', buffer: cube,
    });
    await prepare.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    await prepare.locator('#transform-x').fill('45');
    await prepare.locator('#transform-x').press('Tab');
    assert.equal(await prepare.locator('#lab-slice').isEnabled(), true);
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text = document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    }, null, {timeout:120000});
    const multiStatus = await prepare.locator('#lab-status').innerText();
    assert.ok(multiStatus.startsWith('PASS: 2 STL model(s)'), multiStatus);
    const multiHash = await prepare.locator('#lab-download').evaluate(async link => {
      const bytes = await (await fetch(link.href)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(multiHash,transformedHash,'Adding second native model must change G-code');
    console.log('PASS: two Prepare STL objects → one native plate → distinct WASM G-code');
    // Browser-only duplicate/drop-to-bed editing must also reach the real
    // local WASM one-plate manifest, not merely change a Three.js object.
    // Keep the existing two-independent-file test above, and restore two
    // objects afterwards so all later process-profile cases remain unchanged.
    const sourceX=Number(await prepare.locator('#transform-x').inputValue());
    const sourceY=Number(await prepare.locator('#transform-y').inputValue());
    const sourceZ=Number(await prepare.locator('#transform-z').inputValue());
    assert.equal(await prepare.locator('#duplicate-object').isEnabled(),true);
    const twoModelGcode=await prepare.locator('#lab-download').evaluate(async link=>
      (await fetch(link.href)).text());
    await prepare.locator('#duplicate-object').click();
    await prepare.locator('#object-count').getByText('3 objects').waitFor({timeout:30000});
    assert.ok(Math.abs(Number(await prepare.locator('#transform-x').inputValue())-sourceX-20)<0.001);
    assert.ok(Math.abs(Number(await prepare.locator('#transform-y').inputValue())-sourceY-20)<0.001);
    await prepare.locator('#transform-z').fill('31');
    await prepare.locator('#transform-z').press('Tab');
    await prepare.locator('#drop-to-bed').click();
    assert.ok(Math.abs(Number(await prepare.locator('#transform-z').inputValue())-sourceZ)<0.001,
      'Drop to bed must restore the duplicated cube to its original physical Z');
    assert.equal(await prepare.locator('#lab-slice').isEnabled(),true);
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent||'';
      return state.startsWith('PASS:')||state.startsWith('FAILED');
    },null,{timeout:120000});
    const clonedStatus=await prepare.locator('#lab-status').innerText();
    assert.match(clonedStatus,/^PASS: 3 STL model\(s\)/);
    const threeModelGcode=await prepare.locator('#lab-download').evaluate(async link=>
      (await fetch(link.href)).text());
    // Compare actual deposited XY extents above the initial skirt/layer:
    // the duplicate is offset +20 mm in X and Y, so its toolpaths must
    // expand both envelopes. Headers, mesh counts and G-code hashes alone
    // are insufficient evidence that the third object was really sliced.
    const upperDepositionEnvelope=code=>{
      const paths=parseGcodeToolpaths(code).layers.flatMap(layer=>layer.segments)
        .filter(s=>s.extrusion && Number.isFinite(s.z2) &&
          s.z2>2 && s.z2<18 &&
          [s.x1,s.y1,s.x2,s.y2].every(Number.isFinite));
      assert.ok(paths.length>50,'Insufficient upper-layer XY deposition for duplication witness');
      return paths.reduce((out,s)=>({
        x:Math.max(out.x,s.x1,s.x2), y:Math.max(out.y,s.y1,s.y2),
      }),{x:-Infinity,y:-Infinity});
    };
    const beforeClone=upperDepositionEnvelope(twoModelGcode);
    const afterClone=upperDepositionEnvelope(threeModelGcode);
    assert.ok(afterClone.x>beforeClone.x+8 && afterClone.y>beforeClone.y+8,
      'Duplicated STL must expand real WASM deposition XY extents; '+
      JSON.stringify({beforeClone,afterClone}));
    await prepare.locator('#remove-object').click();
    await prepare.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    assert.ok(Math.abs(Number(await prepare.locator('#transform-x').inputValue())-sourceX)<0.001,
      'Deleting duplicate must preserve the source STL transform');
    assert.equal(await prepare.locator('#lab-slice').isEnabled(),true);
    console.log('PASS: Prepare duplicate + Drop to bed → 3 real native WASM STL instances, expanded deposited XY, source preserved');
    // Process override must be applied through the actual one-slicer-api
    // profile operation, not merely reflected in the DOM.
    await prepare.locator('#lab-process').setInputFiles({
      name:'test-process.json', mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({layer_height:0.3,wall_loops:3})),
    });
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const overrideStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(overrideStatus.startsWith('PASS: 2 STL model(s)'),overrideStatus);
    const overrideGcode=await prepare.locator('#lab-download').evaluate(async link =>
      (await fetch(link.href)).text());
    const overrideHash = await prepare.locator('#lab-download').evaluate(async link => {
      const digest=await crypto.subtle.digest('SHA-256',await (await fetch(link.href)).arrayBuffer());
      return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(overrideHash,multiHash,'Process override must alter actual native G-code');
    assert.equal(await prepare.locator('.gcode-layer-preview').isVisible(),true);
    const afterOverrideLayers=Number(await prepare.locator('#lab-layer-range').getAttribute('max'))+1;
    assert.ok(afterOverrideLayers>0);
    console.log('PASS: process override produces fresh layer preview ('+afterOverrideLayers+' Z levels)');
    console.log('PASS: local process override → native applyProfile → distinct G-code');
    // Real one-slicer-api application: change ONLY process speed fields while
    // retaining the existing layer/shell settings, then compare native output.
    // This does not establish any machine's real print speed or G-code parity.
    await prepare.locator('#lab-process').setInputFiles({
      name:'test-process-speeds.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({
        layer_height:0.3,wall_loops:3,
        outer_wall_speed:5,inner_wall_speed:8,travel_speed:20,
      })),
    });
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const speedStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(speedStatus.startsWith('PASS: 2 STL model(s)'),speedStatus);
    const speedHash=await prepare.locator('#lab-download').evaluate(async link=>{
      const digest=await crypto.subtle.digest('SHA-256',await (await fetch(link.href)).arrayBuffer());
      return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(speedHash,overrideHash,'Native output must respond to speed-only process changes');
    // Intentionally set speed ceilings below measured original extrusion F
    // (which was ~12–25 mm/s) to make this a meaningful engine test.
    // A G-code SHA change could be *only* a profile comment. Inspect the
    // commanded extrusion feedrate words parsed from the actual native output.
    const positiveExtrusionFeedrates=code=>[...new Set(
      parseGcodeToolpaths(code).layers.flatMap(layer=>layer.segments)
        .filter(s=>s.extrusion && Number.isFinite(s.feedrateMmMin) && s.feedrateMmMin>0)
        .map(s=>Math.round(s.feedrateMmMin*100)/100)
    )].sort((a,b)=>a-b);
    const overrideFeeds=positiveExtrusionFeedrates(overrideGcode);
    const speedGcode=await prepare.locator('#lab-download').evaluate(async link=>
      (await fetch(link.href)).text());
    const speedFeeds=positiveExtrusionFeedrates(speedGcode);
    assert.ok(overrideFeeds.length>0 && speedFeeds.length>0,'Missing deposited feedrates in native output');
    assert.notDeepEqual(speedFeeds,overrideFeeds,
      'Process speed overrides changed only headers, not deposited G-code F values');
    console.log('PASS: native WASM process speed overrides change commanded extrusion F values, not just metadata');
    // Narrow real-engine gate for one newly bridged v2.5.0 speed key.
    // Hold every other process setting fixed; a header/hash-only change must
    // not pass. The two 20 mm cubes include top-solid deposition, but the
    // resulting G-code is diagnostic and must never be used for printing.
    await prepare.locator('#lab-process').setInputFiles({
      name:'test-top-surface-speed.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({
        layer_height:0.3,wall_loops:3,
        outer_wall_speed:5,inner_wall_speed:8,travel_speed:20,
        top_surface_speed:2,
      })),
    });
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const topSpeedStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(topSpeedStatus.startsWith('PASS: 2 STL model(s)'),topSpeedStatus);
    const topSpeedGcode=await prepare.locator('#lab-download').evaluate(async link=>
      (await fetch(link.href)).text());
    const topFeeds=positiveExtrusionFeedrates(topSpeedGcode);
    assert.ok(topFeeds.length>0,'Top-surface override produced no deposited G-code');
    assert.notDeepEqual(topFeeds,speedFeeds,
      'Top-surface override changed metadata only, not actual extrusion F values');
    const newSlowTopFeeds=topFeeds.filter(f=>f>0 && f<=150 &&
      !speedFeeds.some(baseline=>Math.abs(baseline-f)<0.01));
    assert.ok(newSlowTopFeeds.length>0,
      'top_surface_speed=2 mm/s produced no new low commanded extrusion F; '+
      'baseline='+JSON.stringify(speedFeeds)+' candidate='+JSON.stringify(topFeeds));
    console.log('PASS: real Chrome/WASM top_surface_speed=2 mm/s changes deposited F, newly slow mm/min='+
      JSON.stringify(newSlowTopFeeds));
    // Check a second newly bridged native v2.5.0 deposition-speed key.
    // Both runs use the same two-cube STL plate and process settings, with
    // explicit nonzero sparse infill density. ONLY sparse_infill_speed changes.
    // Inspect deposited F commands: a changed G-code hash or header is not proof.
    const sparseInfillSettings={
      layer_height:0.3,wall_loops:3,
      outer_wall_speed:5,inner_wall_speed:8,travel_speed:20,
      sparse_infill_density:35,
    };
    const sliceSparseInfill=async(name,settings)=>{
      await prepare.locator('#lab-process').setInputFiles({
        name,mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(settings)),
      });
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(() => {
        const text=document.querySelector('#lab-status')?.textContent || '';
        return text.startsWith('PASS:') || text.startsWith('FAILED');
      },null,{timeout:120000});
      const status=await prepare.locator('#lab-status').innerText();
      assert.ok(status.startsWith('PASS: 2 STL model(s)'),status);
      return prepare.locator('#lab-download').evaluate(async link=>
        (await fetch(link.href)).text());
    };
    // Negative controls for the command witness are executed by the same CI.
    {
      const a='M204 P137\nM204 S137 ; adjust acceleration\nM204 T263\n; M204 P263';
      const b='SET_VELOCITY_LIMIT ACCEL=263\nSET_VELOCITY_LIMIT ACCEL=263 SQUARE_CORNER_VELOCITY=5\nM204 T137';
      assert.equal(auditAccelerationCommandPair(a,b,137,263).matches,true);
      for(const bad of [a,'; M204 P263\n; M204 P263','M204 T263\nM204 T263',
        'M204 P263',b+'\nM204 P137'])
        assert.equal(auditAccelerationCommandPair(a,bad,137,263).matches,false);
      assert.deepEqual(countPrintAccelerationCommands('M204 P137junk\nM204 P137 P263\nM201 X137 Y137\nM204 S0\nSET_VELOCITY_LIMIT ACCEL_TO_DECEL=137'),{});
    }
    // Source-line modal controls: the same command counts are insufficient
    // when the commands are overwritten before the tagged deposition.
    {
      const first='G90\nM83\nG1 Z0.2\nM204 P500\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const later=(z,cmd)=>'\nG1 Z'+z+'\n'+cmd+'\nM204 T999\n; FEATURE: Outer wall\n'+
        Array.from({length:6},(_,i)=>'G1 X'+(i%2?1:2)+' E0.1').join('\n');
      const good=first+later(0.5,'M204 P137')+later(0.8,'M204 S137');
      const check=code=>auditOuterWallModalAcceleration(code,parseGcodeToolpaths,137,500);
      assert.equal(check(good).matches,true);
      assert.equal(check(good.replace('M204 P137','M204 P137\nM204 P500')).matches,false);
      assert.equal(check(good.replace('M204 S137','; M204 S137\nM204 P500')).matches,false);
      assert.equal(check(good.replace('M204 S137','M204 P137 P500')).unknown_strokes,6);
      assert.equal(check(good.replace('M204 P500','M204 P137')).first_layer_mismatches,1);
      assert.equal(check(good.replace('M204 P137','SET_VELOCITY_LIMIT ACCEL=137')).matches,true);
      assert.equal(check(good.replace('M204 S137','N12 M204 P500')).matches,false);
      assert.equal(check(good.replace('M204 S137','G20\nM204 S137')).matches,false);
      assert.equal(check(first).matches,false);
      assert.equal('sourceLine' in parseGcodeToolpaths(good).layers.flatMap(l=>l.segments)[0],false);
    }
    // A valid linear subset cannot certify a role if other deposition was omitted.
    {
      const first='G90\nM83\nG1 Z0.2\nM204 P500\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const later=(z,feature)=>'\nG1 Z'+z+'\nM204 P137\n; FEATURE: '+feature+'\n'+
        Array.from({length:6},(_,i)=>'G1 X'+(i%2?1:2)+' E0.1').join('\n');
      for(const [tag,feature] of [['Outer wall','outer wall'],['Sparse infill','sparse infill'],['Internal solid infill','internal solid infill']]){
        const good=first+later(0.5,tag)+later(0.8,tag);
        const check=code=>feature==='outer wall'?
          auditOuterWallModalAcceleration(code,parseGcodeToolpaths,137,500):
          auditInfillModalAcceleration(code,parseGcodeToolpaths,feature,137,500);
        assert.equal(check(good).matches,true);
        for(const tail of ['G2 X2 Y0 I0.5 J0 E0.1','G1 X2 Z0.9 E0.1','G2 X2 Y0 E0.1','G1 X2oops E0.1']){
          const report=check(good+'\n'+tail);
          assert.equal(report.matches,false,feature+': '+tail);
          assert.ok(report.unsupported_motion+report.unsupported_role_strokes>0);
        }
      }
      console.log('PASS: modal acceleration witnesses reject partially omitted role deposition');
    }
    // Unit/control words must not hide behind spellings accepted by the
    // preview parser, or leave the prior acceleration silently certified.
    {
      const first='G90\nM83\nG1 Z0.2\nM204 P500\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const later=(z,cmd)=>'\nG1 Z'+z+'\nM204 P137\n'+cmd+'\n; FEATURE: Outer wall\n'+
        Array.from({length:6},(_,i)=>'G1 X'+(i%2?1:2)+' E0.1').join('\n');
      const check=code=>auditOuterWallModalAcceleration(code,parseGcodeToolpaths,137,500);
      for(const cmd of ['G020','N12G20','(units) G20','G20X0',
        'N12M204 P500','(change) M204 P500','M0204 P500',
        '(change) SET_VELOCITY_LIMIT ACCEL=500']){
        assert.equal(check(first+later(0.5,'')+later(0.8,cmd)).matches,false,cmd);
      }
      for(const cmd of ['','; G20','(G20)','M204 T999','G20\nG21\nM204 P137']){
        assert.equal(check(first+later(0.5,'')+later(0.8,cmd)).matches,true,cmd);
      }
      console.log('PASS: modal acceleration refuses ambiguous control spellings');
    }
    // Synthetic controls for the independent modal jerk witness.
    {
      const first='G90\nM83\nG1 Z0.2\nM205 X4 Y4\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const later=(z,cmd)=>'\nG1 Z'+z+'\n'+cmd+'\n; FEATURE: Outer wall\n'+
        Array.from({length:6},(_,i)=>'G1 X'+(i%2?1:2)+' E0.1').join('\n');
      const check=code=>auditOuterWallModalJerk(code,parseGcodeToolpaths,2,4);
      const good=first+later(0.5,'M205 X2 Y2')+later(0.8,'M205 X2.0 Y2 Z0.3 E2');
      assert.equal(check(good).matches,true);
      for(const cmd of ['M205 X2 Y3','M205 X2','M205 X2 Y2 X3','M205 X0 Y0',
        'N12M205 X3 Y3','(change) M205 X3 Y3','M0205 X3 Y3',
        'SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=3','M566 X120 Y120','G020','M501',
        'M205 X2 Y2\nM205 X3 Y3','M205 X2 Y2\nG2 X1 Y0 I0.5 J0 E0.1']){
        assert.equal(check(good.replace('M205 X2.0 Y2 Z0.3 E2', 'M205 X2 Y2\n'+cmd)).matches,false,cmd);
      }
      for(const cmd of ['M207 X2','SET_VELOCITY_LIMIT SQUARE_CORNER_VELOCITY=2',
        'SET_VELOCITY_LIMIT ACCEL=500 MINIMUM_CRUISE_RATIO=0.5 SQUARE_CORNER_VELOCITY=2',
        'M205 X2 Y2\nSET_VELOCITY_LIMIT ACCEL=500','M205 X2 Y2\n; M205 X3 Y3',
        'G20\nG21\nM205 X2 Y2']){
        assert.equal(check(good.replace('M205 X2.0 Y2 Z0.3 E2',cmd)).matches,true,cmd);
      }
      assert.equal(check(good.replace('M205 X4 Y4','M205 X2 Y2')).matches,false);
      assert.equal(check(first).matches,false);
    }
    // Pinned GCode.cpp first-layer/default/outer-wall jerk precedence.
    // Diagnostic targets below typical machine caps; a clamp fails the witness.
    {
      const settings={...sparseInfillSettings,default_jerk:'5',initial_layer_jerk:'4',
        inner_wall_jerk:'5',top_surface_jerk:'5',infill_jerk:'5',travel_jerk:'5'};
      const report={};
      for(const [name,target] of [['baseline',2],['changed',3]]){
        const code=await sliceSparseInfill('test-outer-wall-jerk-'+name+'.json',
          {...settings,outer_wall_jerk:String(target)});
        report[name]=auditOuterWallModalJerk(code,parseGcodeToolpaths,target,4);
      }
      await writeFile(parityDir+'/outer-wall-jerk-modal.json',JSON.stringify(report,null,2)+'\n');
      assert.ok(report.baseline.matches&&report.changed.matches,
        'Outer-wall deposition modal jerk mismatch: '+JSON.stringify(report));
      console.log('PASS: actual WASM tagged outer-wall modal jerk witness: '+JSON.stringify(report));
    }
    // Independently witness executable acceleration commands, not profile text/hash.
    // These two slices differ ONLY in outer_wall_acceleration. Low distinct
    // targets avoid common machine ceilings; a real clamp or unsupported wire
    // form is a test failure, not an excuse to relax this diagnostic.
    {
      const settings={...sparseInfillSettings,default_acceleration:'500',
        initial_layer_acceleration:'500',inner_wall_acceleration:'500',
        travel_acceleration:'500',top_surface_acceleration:'500'};
      const before=await sliceSparseInfill('test-outer-wall-acceleration-a.json',
        {...settings,outer_wall_acceleration:'137'});
      const after=await sliceSparseInfill('test-outer-wall-acceleration-b.json',
        {...settings,outer_wall_acceleration:'263'});
      const outerStrokes=code=>parseGcodeToolpaths(code).layers.flatMap(l=>l.segments)
        .filter(s=>s.feature==='outer wall'&&s.extrusion&&s.sourceMotion==='G1'&&
          s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<1e-7&&
          Math.hypot(s.x2-s.x1,s.y2-s.y1)>1e-4).length;
      const report={...auditAccelerationCommandPair(before,after,137,263),
        baseline_outer_strokes:outerStrokes(before),changed_outer_strokes:outerStrokes(after)};
      await writeFile(parityDir+'/outer-wall-acceleration-commands.json',JSON.stringify(report,null,2)+'\n');
      assert.ok(report.baseline_outer_strokes>=12&&report.changed_outer_strokes>=12,
        'Need genuine tagged outer-wall XY deposition in both acceleration probes');
      assert.ok(report.matches,'Outer-wall setting must alter repeated executable acceleration words: '+JSON.stringify(report));
      const modal={baseline:auditOuterWallModalAcceleration(before,parseGcodeToolpaths,137,500),
        changed:auditOuterWallModalAcceleration(after,parseGcodeToolpaths,263,500)};
      await writeFile(parityDir+'/outer-wall-acceleration-modal.json',JSON.stringify(modal,null,2)+'\n');
      assert.ok(modal.baseline.matches&&modal.changed.matches,
        'Outer-wall deposition modal acceleration mismatch: '+JSON.stringify(modal));
      console.log('PASS: actual WASM tagged outer-wall modal command witness: '+JSON.stringify(modal));
      console.log('PASS: actual WASM acceleration-command response (not role-modal, native or physical parity): '+JSON.stringify(report));
    }
    // Percent values resolve against default_acceleration in the pinned
    // GCode.cpp (not the outer-wall setting). Change one infill role at a
    // time and require the other role to retain its own modal setpoint.
    {
      const first='G90\nM83\nG1 Z0.2\nM204 P500\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const layer=(z,sparse,solid)=>'\nG1 Z'+z+'\nM204 P'+sparse+
        '\n; FEATURE: Sparse infill\n'+Array.from({length:6},(_,i)=>'G1 X'+(i%2?1:2)+' E0.1').join('\n')+
        '\nM204 P'+solid+'\n; FEATURE: Internal solid infill\n'+
        Array.from({length:6},(_,i)=>'G1 Y'+(i%2?1:2)+' E0.1').join('\n');
      const good=first+layer(0.5,200,300)+layer(0.8,200,300);
      const witness=(code,feature,target)=>auditInfillModalAcceleration(code,parseGcodeToolpaths,feature,target,500);
      assert.equal(witness(good,'sparse infill',200).matches,true);
      assert.equal(witness(good,'internal solid infill',300).matches,true);
      assert.equal(witness(good,'sparse infill',200).first_layer_strokes,0);
      assert.equal(witness(good,'sparse infill',300).matches,false);
      assert.equal(witness(good.replaceAll('M204 P200','M204 P200\nM204 P500'),'sparse infill',200).matches,false);
      assert.equal(witness(good.replaceAll('Sparse infill','Outer wall'),'sparse infill',200).matches,false);
      assert.equal(witness(good.replace('Outer wall','Skirt'),'sparse infill',200).matches,false);
      assert.equal(witness(good.replace('G1 Z0.5','G1 Z0.1'),'sparse infill',200).matches,false);
      assert.equal(witness(good.replace('M204 P300','M204 P300 P200'),'internal solid infill',300).unknown_strokes,6);
      assert.throws(()=>witness(good,'outer wall',200));
      const settings={...sparseInfillSettings,default_acceleration:'500',
        initial_layer_acceleration:'500',outer_wall_acceleration:'137',
        inner_wall_acceleration:'500',travel_acceleration:'500',top_surface_acceleration:'500',
        sparse_infill_acceleration:'40%',internal_solid_infill_acceleration:'60%'};
      const cases=[
        ['baseline',settings,200,300],
        ['sparse_changed',{...settings,sparse_infill_acceleration:'70%'},350,300],
        ['solid_changed',{...settings,internal_solid_infill_acceleration:'50%'},200,250],
      ];
      const report={};
      for(const [name,profile,sparseTarget,solidTarget] of cases){
        const code=await sliceSparseInfill('test-relative-infill-acceleration-'+name+'.json',profile);
        report[name]={sparse:witness(code,'sparse infill',sparseTarget),
          solid:witness(code,'internal solid infill',solidTarget)};
      }
      await writeFile(parityDir+'/relative-infill-acceleration-modal.json',JSON.stringify(report,null,2)+'\n');
      assert.ok(Object.values(report).every(r=>r.sparse.matches&&r.solid.matches),
        'Relative infill modal acceleration mismatch: '+JSON.stringify(report));
      console.log('PASS: actual WASM relative infill role modal command witness: '+JSON.stringify(report));
    }
    const sparseBaselineGcode=await sliceSparseInfill(
      'test-sparse-infill-baseline.json',sparseInfillSettings);
    // Source-pinned v2.5.0 Creality stores crosshatch in its common preset
    // and grid in the CR-10 0.20mm child. Prove the selected setting reaches
    // actual WASM XY deposition geometry; a changed profile footer/hash alone
    // does not establish that the infill algorithm was exercised.
    const gridGcode=await sliceSparseInfill('test-native-grid-infill.json',
      {...sparseInfillSettings,sparse_infill_pattern:'grid'});
    const crosshatchGcode=await sliceSparseInfill('test-native-crosshatch-infill.json',
      {...sparseInfillSettings,sparse_infill_pattern:'crosshatch'});
    const depositionXY=code=>parseGcodeToolpaths(code).layers.flatMap(layer=>layer.segments)
      .filter(segment=>segment.extrusion &&
        Math.hypot(segment.x2-segment.x1,segment.y2-segment.y1)>0.0001)
      .map(segment=>[segment.x1,segment.y1,segment.x2,segment.y2,segment.z2]
        .map(n=>Math.round(n*1000)/1000).join(','));
    const gridPaths=depositionXY(gridGcode);
    const crosshatchPaths=depositionXY(crosshatchGcode);
    assert.ok(gridPaths.length>=100 && crosshatchPaths.length>=100,
      'Native infill-pattern check requires real deposited XY paths for both enum values');
    assert.notDeepEqual(gridPaths,crosshatchPaths,
      'grid/crosshatch must alter deposited XY geometry, not only G-code metadata');
    console.log('PASS: source-pinned grid vs crosshatch reaches real Chrome WASM deposited XY geometry; '+
      'segments='+gridPaths.length+'/'+crosshatchPaths.length);
    // Exercise bridge_speed against the real isolated candidate. A pair of
    // independent cubes has no guaranteed bridge geometry, so this probes
    // acceptance and nonempty deposition only, NOT bridge F or native parity.
    const bridgeProbe=await sliceSparseInfill(
      'test-bridge-speed-opt-in.json',
      {...sparseInfillSettings,bridge_speed:2});
    assert.ok(parseGcodeToolpaths(bridgeProbe).extrusions>10,
      'Real WASM rejected bridge_speed or generated no deposited geometry');
    console.log('PASS: isolated Chrome/WASM accepts bounded bridge_speed and slices; '+
      'bridge-feature speed effects remain unverified');
    const sparseSlowGcode=await sliceSparseInfill(
      'test-sparse-infill-slow.json',
      {...sparseInfillSettings,sparse_infill_speed:2});
    const sparseBaselineFeeds=positiveExtrusionFeedrates(sparseBaselineGcode);
    const sparseSlowFeeds=positiveExtrusionFeedrates(sparseSlowGcode);
    assert.ok(sparseBaselineFeeds.length>0 && sparseSlowFeeds.length>0,
      'Sparse-infill profile test produced no deposited G-code feedrates');
    const newSlowSparseFeeds=sparseSlowFeeds.filter(f=>f>0 && f<=150 &&
      !sparseBaselineFeeds.some(baseline=>Math.abs(baseline-f)<0.01));
    assert.ok(newSlowSparseFeeds.length>0,
      'sparse_infill_speed=2 mm/s produced no new low deposited F value; '+
      'baseline='+JSON.stringify(sparseBaselineFeeds)+
      ' candidate='+JSON.stringify(sparseSlowFeeds));
    console.log('PASS: real Chrome/WASM sparse_infill_speed=2 mm/s changes deposited F, new slow mm/min='+
      JSON.stringify(newSlowSparseFeeds));
    // Third newly bridged process-speed option: use the same two-cube
    // geometry and identical diagnostic settings as the sparse baseline.
    // Only internal_solid_infill_speed changes. Require actual XY+E feedrate
    // change rather than accepting profile comments or a G-code hash.
    // This fixture has top/bottom solid shells and interior solid infill;
    // a production printer profile or desktop-native parity is NOT asserted.
    const internalSolidSlowGcode=await sliceSparseInfill(
      'test-internal-solid-infill-slow.json',
      {...sparseInfillSettings,internal_solid_infill_speed:2});
    const internalSolidBaselineFeeds=positiveExtrusionFeedrates(sparseBaselineGcode);
    const internalSolidSlowFeeds=positiveExtrusionFeedrates(internalSolidSlowGcode);
    assert.ok(internalSolidBaselineFeeds.length>0&&internalSolidSlowFeeds.length>0,
      'Internal-solid-speed test produced no deposited G-code feedrates');
    const newSlowInternalSolidFeeds=internalSolidSlowFeeds.filter(f=>f>0&&f<=150&&
      !internalSolidBaselineFeeds.some(baseline=>Math.abs(baseline-f)<0.01));
    assert.ok(newSlowInternalSolidFeeds.length>0,
      'internal_solid_infill_speed=2 mm/s produced no new low deposited F value; '+
      'baseline='+JSON.stringify(internalSolidBaselineFeeds)+
      ' candidate='+JSON.stringify(internalSolidSlowFeeds));
    console.log('PASS: real Chrome/WASM internal_solid_infill_speed=2 mm/s changes deposited F, new slow mm/min='+
      JSON.stringify(newSlowInternalSolidFeeds));
    // Change ONLY the first-layer height while retaining the previous layer,
    // wall and speed settings. Verify a changed physical extrusion Z, not just
    // a G-code hash/header difference. Generic test PLA; never printer-ready.
    const firstExtrusionZ = code => parseGcodeToolpaths(code).layers
      .find(layer => layer.segments.some(segment => segment.extrusion))?.z;
    const baselineSpeedGcode=await prepare.locator('#lab-download').evaluate(async link =>
      (await fetch(link.href)).text());
    const baselineFirstZ=firstExtrusionZ(baselineSpeedGcode);
    assert.ok(Number.isFinite(baselineFirstZ),'Missing baseline deposited G-code layer');
    await prepare.locator('#lab-process').setInputFiles({
      name:'test-first-layer-height.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({
        layer_height:0.3,wall_loops:3,
        outer_wall_speed:35,inner_wall_speed:65,travel_speed:110,
        initial_layer_print_height:0.26,
      })),
    });
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const firstHeightStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(firstHeightStatus.startsWith('PASS: 2 STL model(s)'),firstHeightStatus);
    const heightGcode=await prepare.locator('#lab-download').evaluate(async link =>
      (await fetch(link.href)).text());
    const firstHeightZ=firstExtrusionZ(heightGcode);
    assert.ok(Number.isFinite(firstHeightZ),'Missing overridden deposited G-code layer');
    assert.ok(Math.abs(firstHeightZ-0.26)<0.03,
      'Native first deposited Z does not match selected first-layer height: '+firstHeightZ);
    assert.ok(Math.abs(firstHeightZ-baselineFirstZ)>0.03,
      'Native first deposited Z did not respond to first-layer-only override: '+baselineFirstZ+' -> '+firstHeightZ);
    console.log('PASS: native first-layer-only override changed deposited Z from '+baselineFirstZ+' to '+firstHeightZ+' mm');
    // Resolve 3 levels of a restricted Orca-style inherited process bundle,
    // apply its final settings and prove the actual output differs.
    await prepare.locator('#lab-process').setInputFiles([]);
    await prepare.locator('#lab-preset-bundle').setInputFiles({
      name:'process-bundle.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({presets:[
        {name:'Base',type:'process',settings:{layer_height:0.2,wall_loops:2}},
        {name:'Fine',type:'process',inherits:'Base',settings:{layer_height:0.12}},
        {name:'Strong Fine',type:'process',inherits:'Fine',settings:{wall_loops:4,sparse_infill_density:24}},
      ]})),
    });
    await prepare.locator('#lab-preset-name').fill('Strong Fine');
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const inheritedStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(inheritedStatus.startsWith('PASS: 2 STL model(s)'),inheritedStatus);
    assert.match(inheritedStatus,/Base > Fine > Strong Fine/);
    const inheritedHash=await prepare.locator('#lab-download').evaluate(async link=>{
      const digest=await crypto.subtle.digest('SHA-256',await(await fetch(link.href)).arrayBuffer());
      return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(inheritedHash,overrideHash,'Inherited preset must alter actual WASM G-code');
    console.log('PASS: 3-level process inheritance → native applyProfile → distinct G-code');
    // Select actual Orca-style flat machine/filament/process JSON record shapes,
    // inherited from named bases. Unsupported executable G-code keys excluded.
    await prepare.locator('#lab-preset-bundle').setInputFiles([]);
    const rawOrca = [
      {type:'machine',name:'test machine base',nozzle_diameter:'0.4',printable_height:'250',machine_start_gcode:'G28'},
      {type:'machine',name:'TestPrinter 0.4 nozzle',inherits:'test machine base'},
      {type:'filament',name:'Generic PLA @System',filament_diameter:['1.75'],nozzle_temperature:'210',nozzle_temperature_initial_layer:['235'],bed_temperature:'55',hot_plate_temp:['65'],hot_plate_temp_initial_layer:['75']},
      {type:'filament',name:'Generic PLA @TestPrinter',inherits:'Generic PLA @System',nozzle_temperature:'215',compatible_printers:['TestPrinter 0.4 nozzle']},
      {type:'process',name:'process base',layer_height:'0.2',wall_loops:'2'},
      {type:'process',name:'0.16 Fine @TestPrinter',inherits:'process base',layer_height:'0.16',wall_loops:'4',compatible_printers:['TestPrinter 0.4 nozzle']},
    ];
    const indexedRawOrca={
        vendor_index:{
          name:'Test Vendor',version:'01.00.00.00',
          machine_model_list:[],
          machine_list:rawOrca.filter(p=>p.type==='machine').map(p=>({name:p.name,sub_path:'machine/'+p.name+'.json'})),
          filament_list:rawOrca.filter(p=>p.type==='filament').map(p=>({name:p.name,sub_path:'filament/'+p.name+'.json'})),
          process_list:rawOrca.filter(p=>p.type==='process').map(p=>({name:p.name,sub_path:'process/'+p.name+'.json'})),
        },
        files:Object.fromEntries(rawOrca.map(p=>[p.type+'/'+p.name+'.json',p])),
    };
    const uploadRawOrca=async()=>prepare.locator('#lab-orca-profiles').setInputFiles({
      name:'orca-records.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(indexedRawOrca)),
    });
    // Exercise the same sparse three-source format as the local picker in
    // the real engine path; later tests retain the original indexed fixture.
    const sparseSelection={machine:'TestPrinter 0.4 nozzle',filament:'Generic PLA @TestPrinter',process:'0.16 Fine @TestPrinter'};
    const sparseSources=Object.fromEntries(['machine','filament','process'].map(type=>[type,{
      index:{name:type==='filament'?'Test Filament Library':'Test Vendor',version:'01.00.00.00',
        [type+'_list']:indexedRawOrca.vendor_index[type+'_list']},
      files:Object.fromEntries(Object.entries(indexedRawOrca.files).filter(([,rec])=>rec.type===type))
    }]));
    await prepare.locator('#lab-orca-profiles').setInputFiles({
      name:'explicit-sparse-set.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({sources:sparseSources,selection:sparseSelection}))
    });
    await prepare.locator('#lab-orca-machine').fill('TestPrinter 0.4 nozzle');
    await prepare.locator('#lab-orca-filament').fill('Generic PLA @TestPrinter');
    await prepare.locator('#lab-orca-process').fill('0.16 Fine @TestPrinter');
    assert.equal(await prepare.locator('#lab-assume-linear-e').isChecked(),false);
    await prepare.locator('#lab-assume-linear-e').check();
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const nativeStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(nativeStatus.startsWith('PASS: 2 STL model(s)'),nativeStatus);
    assert.match(nativeStatus,/Orca raw preset selection/);
    assert.match(nativeStatus,/3 unsupported keys excluded/);
    assert.match(nativeStatus,/Nominal flow enabled/);
    console.log('PASS: explicit sparse three-source bundle through actual isolated Prepare WASM slice');
    await uploadRawOrca();
    // The default highest Z can be a final Z-hop/travel layer, not deposition.
    // Select a real planar extrusion layer from the generated download, and
    // require the exact formatted range, not merely a status/label match.
    const nominalFlowWitness=await prepare.locator('#lab-download').evaluate(async link=>{
      const {parseGcodeToolpaths,isPlanarLayerSegment}=await import('./scripts/gcode-preview-parser.mjs');
      const parsed=parseGcodeToolpaths(await(await fetch(link.href)).text(),{assumedLinearFilamentDiameterMm:1.75});
      for(let index=parsed.layers.length-1;index>=0;index--){
        const layer=parsed.layers[index];
        let min=Infinity,max=-Infinity,unknown=0;
        for(const segment of layer.segments){
          if(!segment.extrusion||!isPlanarLayerSegment(segment,layer.z))continue;
          const value=segment.estimatedCommandedFlowMm3S;
          if(!Number.isFinite(value)||value<=0){unknown++;continue;}
          min=Math.min(min,value);max=Math.max(max,value);
        }
        if(Number.isFinite(min))return {index,min:min.toFixed(3),max:max.toFixed(3),unknown};
      }
      return null;
    });
    assert.ok(nominalFlowWitness,'Real WASM download must contain a planar linear-E flow witness');
    const selectNominalFlowLayer=async index=>prepare.locator('#lab-layer-range').evaluate((slider,value)=>{
      slider.value=String(value);
      slider.dispatchEvent(new Event('input',{bubbles:true}));
    },index);
    await selectNominalFlowLayer(nominalFlowWitness.index);
    assert.ok((await prepare.locator('#lab-layer-info').innerText()).includes(
      `nominal linear-E flow ${nominalFlowWitness.min}–${nominalFlowWitness.max} mm³/s (assumed diameter; ${nominalFlowWitness.unknown} unknown)`),
      'Selected planar layer must display the calculated range from the actual G-code');
    console.log('PASS: actual WASM planar nominal-flow range',JSON.stringify(nominalFlowWitness));
    const flowColorSelect=prepare.locator('#lab-3d-color-mode');
    const flowCanvas=prepare.locator('#lab-3d-canvas');
    const flowOption=flowColorSelect.locator('option[value="flow"]');
    assert.equal(await flowOption.evaluate(o=>o.disabled||o.hidden),false);
    const flowGeometry=await flowCanvas.evaluate(el=>({
      segments:el.dataset.segmentCount,visible:el.dataset.visibleSegments,
      layerMode:el.dataset.layerMode,filter:el.dataset.featureFilter
    }));
    assert.ok(Number(flowGeometry.segments)>0);
    await flowColorSelect.selectOption('flow');
    assert.equal(await flowCanvas.getAttribute('data-color-mode'),'flow');
    assert.ok(Number(await flowCanvas.getAttribute('data-active-color-classes'))>0);
    assert.deepEqual(await flowCanvas.evaluate(el=>({
      segments:el.dataset.segmentCount,visible:el.dataset.visibleSegments,
      layerMode:el.dataset.layerMode,filter:el.dataset.featureFilter
    })),flowGeometry);
    assert.match(await prepare.locator('#lab-3d-color-legend').innerText(),/nominal linear-E flow; assumed diameter, commanded F, not measured/);
    console.log('PASS: real WASM nominal-flow color mode preserves geometry and layer/filter state');
    await prepare.locator('#lab-assume-linear-e').uncheck();
    const nativeHash=await prepare.locator('#lab-download').evaluate(async link=>{
      const digest=await crypto.subtle.digest('SHA-256',await(await fetch(link.href)).arrayBuffer());
      return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(nativeHash,inheritedHash,'Three-domain raw Orca settings must change WASM output');
    console.log('PASS: indexed Orca vendor machine+filament+process inheritance → WASM G-code');

    // These two real Orca process options were previously discarded as
    // unsupported. Confirm that an inherited bounded override changes the
    // sliced MOTION commands, not only G-code configuration comments.
    const baselineShellGcode=await prepare.locator('#lab-download').evaluate(async link=>
      await(await fetch(link.href)).text());
    rawOrca[4].top_shell_layers='5';
    rawOrca[4].bottom_shell_layers='4';
    await uploadRawOrca();
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent||'';
      return text.startsWith('PASS:')||text.startsWith('FAILED');
    },null,{timeout:120000});
    const shellStatus=await prepare.locator('#lab-status').innerText();
    assert.match(shellStatus,/^PASS: 2 STL model\(s\)/);
    assert.match(shellStatus,/3 unsupported keys excluded/);
    // With opt-in off, check a deposition layer rather than a possibly
    // empty/travel-only default layer (which could hide a stale estimate).
    const offDepositionLayer=await prepare.locator('#lab-download').evaluate(async link=>{
      const {parseGcodeToolpaths,isPlanarLayerSegment}=await import('./scripts/gcode-preview-parser.mjs');
      const parsed=parseGcodeToolpaths(await(await fetch(link.href)).text());
      return parsed.layers.findIndex(layer=>layer.segments.some(segment=>
        segment.extrusion&&isPlanarLayerSegment(segment,layer.z)));
    });
    assert.ok(offDepositionLayer>=0,'Opt-out fixture must contain planar deposition');
    await selectNominalFlowLayer(offDepositionLayer);
    assert.doesNotMatch(await prepare.locator('#lab-layer-info').innerText(),/nominal linear-E flow/);
    assert.doesNotMatch(shellStatus,/Nominal flow enabled/);
    assert.equal(await flowOption.evaluate(o=>o.disabled&&o.hidden),true);
    assert.equal(await flowColorSelect.inputValue(),'tool');
    assert.equal(await flowCanvas.getAttribute('data-color-mode'),'tool');
    console.log('PASS: nominal flow opt-out hides estimate on actual planar deposition and disables flow palette');
    const shellGcode=await prepare.locator('#lab-download').evaluate(async link=>
      await(await fetch(link.href)).text());
    const motionOnly=text=>text.split(/\r?\n/).map(line=>line.split(';')[0].trim())
      .filter(line=>/^(?:N\d+\s+)?G[0123]\b/i.test(line));
    assert.notDeepEqual(motionOnly(shellGcode),motionOnly(baselineShellGcode),
      'Inherited top/bottom solid shell settings must affect actual WASM movement, not only comments');
    console.log('PASS: inherited Orca top/bottom shell counts change WASM G-code motion commands');
    delete rawOrca[4].top_shell_layers;
    delete rawOrca[4].bottom_shell_layers;
    await uploadRawOrca();

    // A source-pinned CR-10 process uses absolute line_width=0.42 mm.
    // The restricted localhost adapter accepts only millimetres; prove the
    // real engine changes deposited motion, not just a header or JSON echo.
    const sliceWithLineWidth=async (width,key='line_width')=>{
      rawOrca[4][key]=width;
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const state=document.querySelector('#lab-status')?.textContent||'';
        return state.startsWith('PASS:')||state.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      return prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
    };

    // Source-pinned CR-10 child explicitly uses ensure_all; demonstrate that
    // the localhost-isolated WASM engine accepts the exact enum and generates
    // actual positive-E XY deposition. This does NOT prove a geometry change:
    // the current two-STL fixture lacks a controlled sloped-wall witness.
    const protectedShell=await sliceWithLineWidth('ensure_all',
      'ensure_vertical_shell_thickness');
    const protectedPaths=parseGcodeToolpaths(protectedShell);
    assert.equal(protectedPaths.skippedMalformedMotion,0,
      'Protected-shell proof cannot accept malformed movements');
    assert.ok(protectedPaths.layers.flatMap(l=>l.segments)
      .filter(s=>s.extrusion && Number.isFinite(s.commandedPositiveEMm)
        && s.commandedPositiveEMm>0 &&
        Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.0001).length>100,
      'Native vertical-shell enum must be accepted by real WASM slicing with genuine XY deposition');
    delete rawOrca[4].ensure_vertical_shell_thickness;
    await uploadRawOrca();
    console.log('PASS: source-pinned vertical shell ensure_all accepted by isolated WASM (no path-parity claim)');

    // Source-pinned native PrintConfig.cpp includes both monotonic and
    // rectilinear for INTERNAL SOLID infill; the CR-10 child selects monotonic.
    // Hold the exact same two-STL scene and other settings constant. Accept
    // only actual feature-tagged horizontal, positive-filament-E G1 XY strokes;
    // a changed header/hash or a sparse/top-surface path must not pass.
    const monotonicSolid=await sliceWithLineWidth('monotonic','internal_solid_infill_pattern');
    const rectilinearSolid=await sliceWithLineWidth('rectilinear','internal_solid_infill_pattern');
    const internalSolidDeposition=code=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedMalformedMotion,0,
        'Internal solid comparison cannot ignore malformed motion');
      assert.equal(parsed.skippedArcs,0,
        'Internal solid comparison cannot silently omit arcs');
      return parsed.layers.flatMap(layer=>layer.segments)
        .filter(s=>s.extrusion && s.feature==='internal solid infill'
          && Number.isFinite(s.commandedPositiveEMm) && s.commandedPositiveEMm>0
          && Number.isFinite(s.z1) && Number.isFinite(s.z2)
          && Math.abs(s.z1-s.z2)<1e-7
          && Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.0001)
        .map(s=>[s.x1,s.y1,s.x2,s.y2,s.z2].map(n=>
          Math.round(n*1000)/1000).join(','));
    };
    const solidMonotonicPaths=internalSolidDeposition(monotonicSolid);
    const solidRectilinearPaths=internalSolidDeposition(rectilinearSolid);
    assert.ok(solidMonotonicPaths.length>10 && solidRectilinearPaths.length>10,
      'Both native internal solid patterns require real tagged positive-E XY deposition: '
        +solidMonotonicPaths.length+'/'+solidRectilinearPaths.length);
    assert.notDeepEqual(solidMonotonicPaths,solidRectilinearPaths,
      'Internal solid monotonic vs rectilinear must change tagged deposition stroke sequence, not only metadata');
    await writeFile(parityDir+'/internal-solid-pattern-deposition.json',
      JSON.stringify({
        fixture:'same isolated two-STL Prepare scene; generic PLA; diagnostic only',
        native_key:'internal_solid_infill_pattern',
        baseline:'monotonic',candidate:'rectilinear',
        feature:'internal solid infill',
        baseline_tagged_positive_e_xy_strokes:solidMonotonicPaths.length,
        candidate_tagged_positive_e_xy_strokes:solidRectilinearPaths.length,
        tagged_stroke_sequence_changed:true,
        full_native_profile_parity:false,printer_safe:false,public_pages_enabled:false
      },null,2)+'\n');
    delete rawOrca[4].internal_solid_infill_pattern;
    await uploadRawOrca();
    console.log('PASS: native internal solid monotonic/rectilinear changes real feature-tagged WASM G1 deposition sequence');

    // Independent v2.5.0 top/bottom surface patterns from the pinned CR-10
    // child. This is a real two-STL localhost engine acceptance witness,
    // not yet a controlled per-feature pattern-response or native parity test.
    for (const [surfaceKey,token] of [
      ['top_surface_pattern','monotonic'],
      ['bottom_surface_pattern','monotonic']
    ]) {
      const surfaceCode=await sliceWithLineWidth(token,surfaceKey);
      const surfacePaths=parseGcodeToolpaths(surfaceCode);
      assert.equal(surfacePaths.skippedMalformedMotion,0,
        'Native surface pattern acceptance must not skip malformed G-code');
      assert.ok(surfacePaths.layers.flatMap(l=>l.segments)
        .filter(seg=>seg.extrusion && Number.isFinite(seg.commandedPositiveEMm)
          && seg.commandedPositiveEMm>0 &&
          Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1)>0.0001).length>100,
        surfaceKey+' must generate real deposited XY motion in isolated Chrome');
      delete rawOrca[4][surfaceKey];
      await uploadRawOrca();
    }
    console.log('PASS: native top/bottom surface skin pattern values accepted in real isolated WASM');
    // Diagnostic follow-up: unlike the source-pinned ingestion test above,
    // compare real tagged outer-skin positive-E XY paths on an IDENTICAL
    // two-STL scene, changing exactly one enum at a time. Monotonic is the
    // official CR-10 child token; rectilinear is another native coEnum token.
    // Record a missing/no-change effect as inconclusive, never as a parity PASS.
    for (const [surfaceKey,feature] of [
      ['top_surface_pattern','top surface'],
      ['bottom_surface_pattern','bottom surface'],
    ]) {
      const monotonic=await sliceWithLineWidth('monotonic',surfaceKey);
      const rectilinear=await sliceWithLineWidth('rectilinear',surfaceKey);
      const audit=auditSurfaceSkinPattern(
        parseGcodeToolpaths(monotonic),parseGcodeToolpaths(rectilinear),feature);
      assert.ok(audit.baseline.all_feature_positive_e_xy_strokes>100 &&
        audit.candidate.all_feature_positive_e_xy_strokes>100,
        surfaceKey+' A/B runs must both contain actual WASM planar positive-E XY motion');
      const report={
        fixture:'identical two STL objects, fixed other development-profile keys',
        engine:'pinned v2.5.0 WASM; isolated localhost opt-in',
        changed_native_key:surfaceKey,baseline:'monotonic',candidate:'rectilinear',
        ...audit
      };
      await writeFile(parityDir+'/'+surfaceKey.replaceAll('_','-')+'-deposition.json',
        JSON.stringify(report,null,2)+'\n');
      console.log('SURFACE_SKIN_PATTERN_DIAGNOSTIC '+JSON.stringify(report));
      // The pinned candidate/fixture has now demonstrated changes in both
      // independent outer-skin roles. Treat a lost/missing tag or an unchanged
      // geometry signature as a regression, not as a silently green smoke.
      assert.equal(audit.result,'observed_tagged_skin_geometry_difference',
        surfaceKey+' must change genuine tagged skin geometry: '+JSON.stringify(report));
      assert.equal(audit.changed_geometry_z_count>0,true,
        surfaceKey+' must have at least one changed deposited Z stratum');
      console.log('PASS: '+surfaceKey+' changes exact feature-tagged skin XY geometry (not desktop parity)');
      delete rawOrca[4][surfaceKey];
      await uploadRawOrca();
    }

    // Pinned GCode.cpp multiplies erBottomSurface extrusion by this scalar.
    // Compare actual positive E per XY mm, not metadata, against an
    // independent top-surface control. Keep the single-nozzle scene fixed.
    {
      const key='bottom_solid_infill_flow_ratio', prior=rawOrca[4][key];
      try {
        const measure=code=>{
          const p=parseGcodeToolpaths(code);
          assert.equal(p.skippedMalformedMotion,0);
          assert.equal(p.skippedArcs,0);
          const roles=Object.fromEntries(['bottom surface','top surface'].map(role=>
            [role,{strokes:0,xy_mm:0,e_mm:0}]));
          for(const layer of p.layers)for(const seg of layer.segments){
            if(!Object.hasOwn(roles,seg.feature)||!seg.extrusion)continue;
            assert.equal(seg.sourceMotion,'G1');
            assert.ok([seg.x1,seg.x2,seg.y1,seg.y2,seg.z1,seg.z2,seg.commandedPositiveEMm].every(Number.isFinite));
            assert.ok(seg.commandedPositiveEMm>0);
            const len=Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1);
            if(Math.abs(seg.z2-seg.z1)>0.0005||len<0.001)continue;
            const v=roles[seg.feature];v.strokes++;v.xy_mm+=len;v.e_mm+=seg.commandedPositiveEMm;
          }
          for(const v of Object.values(roles)){
            assert.ok(v.strokes>=12&&v.xy_mm>0&&v.e_mm>0,'Need real tagged skin deposition');
            v.e_per_xy_mm=v.e_mm/v.xy_mm;
          }
          return roles;
        };
        const base=measure(await sliceWithLineWidth('1',key));
        const reduced=measure(await sliceWithLineWidth('0.75',key));
        const ratio=role=>reduced[role].e_per_xy_mm/base[role].e_per_xy_mm;
        const report={base,reduced,bottom_ratio:ratio('bottom surface'),
          top_ratio:ratio('top surface'),desktop_native_parity:false,printer_ready:false};
        await writeFile(parityDir+'/bottom-surface-flow.json',JSON.stringify(report,null,2)+'\n');
        console.log('WASM_BOTTOM_SURFACE_FLOW '+JSON.stringify(report));
        for(const role of Object.keys(base)){
          assert.ok(Math.abs(reduced[role].xy_mm/base[role].xy_mm-1)<0.005,
            role+' XY length must remain within 0.5%');
        }
        assert.ok(Math.abs(report.bottom_ratio-0.75)<0.02,'Bottom positive E/XY must track flow multiplier');
        assert.ok(Math.abs(report.top_ratio-1)<0.02,'Top positive E/XY must remain independent');
        console.log('PASS: bottom surface flow changes real tagged E/XY without changing top flow');
      } finally {
        if(prior===undefined)delete rawOrca[4][key];else rawOrca[4][key]=prior;
        await uploadRawOrca();
      }
    }

    // Pinned top flow is a nullable nozzle option, unlike bottom scalar.
    // Compare actual tagged deposition on the single-tool fixture.
    {
      const key='top_solid_infill_flow_ratio', prior=rawOrca[4][key];
      try {
        const measure=code=>{
          const p=parseGcodeToolpaths(code);
          assert.equal(p.skippedMalformedMotion,0);
          assert.equal(p.skippedArcs,0);
          const roles=Object.fromEntries(['bottom surface','top surface'].map(role=>
            [role,{strokes:0,xy_mm:0,e_mm:0}]));
          for(const layer of p.layers)for(const seg of layer.segments){
            if(!Object.hasOwn(roles,seg.feature)||!seg.extrusion)continue;
            assert.equal(seg.sourceMotion,'G1');
            assert.ok([seg.x1,seg.x2,seg.y1,seg.y2,seg.z1,seg.z2,seg.commandedPositiveEMm].every(Number.isFinite));
            assert.ok(seg.commandedPositiveEMm>0);
            const len=Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1);
            if(Math.abs(seg.z2-seg.z1)>0.0005||len<0.001)continue;
            const v=roles[seg.feature];v.strokes++;v.xy_mm+=len;v.e_mm+=seg.commandedPositiveEMm;
          }
          for(const v of Object.values(roles)){
            assert.ok(v.strokes>=12&&v.xy_mm>0&&v.e_mm>0,'Need real tagged skin deposition');
            v.e_per_xy_mm=v.e_mm/v.xy_mm;
          }
          return roles;
        };
        const base=measure(await sliceWithLineWidth('1',key));
        const reduced=measure(await sliceWithLineWidth(['0.75'],key));
        const ratio=role=>reduced[role].e_per_xy_mm/base[role].e_per_xy_mm;
        const report={base,reduced,bottom_ratio:ratio('bottom surface'),
          top_ratio:ratio('top surface'),desktop_native_parity:false,printer_ready:false};
        await writeFile(parityDir+'/top-surface-flow.json',JSON.stringify(report,null,2)+'\n');
        console.log('WASM_TOP_SURFACE_FLOW '+JSON.stringify(report));
        for(const role of Object.keys(base)){
          assert.ok(Math.abs(reduced[role].xy_mm/base[role].xy_mm-1)<0.005,
            role+' XY length must remain within 0.5%');
        }
        assert.ok(Math.abs(report.top_ratio-0.75)<0.02,'Top positive E/XY must track nozzle multiplier');
        assert.ok(Math.abs(report.bottom_ratio-1)<0.02,'Bottom positive E/XY must remain independent');
        console.log('PASS: top surface nozzle flow changes actual E/XY without changing bottom flow');
      } finally {
        if(prior===undefined)delete rawOrca[4][key];else rawOrca[4][key]=prior;
        await uploadRawOrca();
      }
    }

    // Simultaneous scalar bottom and single-slot top flow: factorial
    // witness, with the walls as an independent negative control. Compare
    // actual unoriented XYZ stroke multisets, not just total path length.
    {
      const bottomKey='bottom_solid_infill_flow_ratio';
      const topKey='top_solid_infill_flow_ratio';
      const prior=Object.fromEntries([bottomKey,topKey].map(k=>[k,rawOrca[4][k]]));
      try {
        const measure=code=>{
          const p=parseGcodeToolpaths(code);
          assert.equal(p.skippedMalformedMotion,0);
          assert.equal(p.skippedArcs,0);
          const roles=Object.fromEntries(['bottom surface','top surface','outer wall','inner wall']
            .map(role=>[role,{strokes:0,xy_mm:0,e_mm:0,geometry:[]}]));
          for(const layer of p.layers)for(const seg of layer.segments){
            if(!Object.hasOwn(roles,seg.feature)||!seg.extrusion)continue;
            assert.equal(seg.sourceMotion,'G1');
            const xyz=[seg.x1,seg.y1,seg.z1,seg.x2,seg.y2,seg.z2];
            assert.ok([...xyz,seg.commandedPositiveEMm].every(Number.isFinite));
            assert.ok(seg.commandedPositiveEMm>0);
            const len=Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1);
            if(Math.abs(seg.z2-seg.z1)>0.0005||len<0.001)continue;
            const points=[xyz.slice(0,3),xyz.slice(3)].map(point=>
              point.map(v=>Math.round(v*1000)).join(',')).sort();
            const v=roles[seg.feature];
            v.strokes++;v.xy_mm+=len;v.e_mm+=seg.commandedPositiveEMm;
            v.geometry.push(points.join('/'));
          }
          for(const v of Object.values(roles)){
            assert.ok(v.strokes>=12&&v.xy_mm>0&&v.e_mm>0,'Need actual skin and wall deposition');
            v.geometry.sort();
            v.e_per_xy_mm=v.e_mm/v.xy_mm;
          }
          return roles;
        };
        const slice=async(bottom,top)=>{
          rawOrca[4][bottomKey]=bottom;
          return measure(await sliceWithLineWidth([top],topKey));
        };
        const base=await slice('1','1');
        const bottomOnly=await slice('0.75','1');
        const topOnly=await slice('1','1.25');
        const combined=await slice('0.75','1.25');
        const results={};
        for(const [label,run,expectedBottom,expectedTop] of [
          ['bottom_only',bottomOnly,0.75,1],
          ['top_only',topOnly,1,1.25],
          ['combined',combined,0.75,1.25]
        ]){
          results[label]={};
          for(const role of Object.keys(base)){
            const b=base[role],v=run[role];
            const expected=role==='bottom surface'?expectedBottom:role==='top surface'?expectedTop:1;
            const ratio=v.e_per_xy_mm/b.e_per_xy_mm;
            const geometryEqual=v.geometry.length===b.geometry.length&&
              v.geometry.every((stroke,i)=>stroke===b.geometry[i]);
            results[label][role]={strokes:v.strokes,xy_mm:v.xy_mm,e_mm:v.e_mm,
              ratio,expected,geometry_equal:geometryEqual};
          }
        }
        const report={fixture:'same two STL controls; explicit bottom scalar and top one-slot array',
          base:Object.fromEntries(Object.entries(base).map(([role,{geometry,...metrics}])=>[role,metrics])),
          results,desktop_native_parity:false,printer_ready:false};
        await writeFile(parityDir+'/combined-surface-flow.json',JSON.stringify(report,null,2)+'\n');
        console.log('WASM_COMBINED_SURFACE_FLOW '+JSON.stringify(report));
        for(const [label,roles] of Object.entries(results))for(const [role,v] of Object.entries(roles)){
          assert.ok(v.geometry_equal,label+' '+role+' must preserve unoriented XYZ geometry at 1 um');
          assert.ok(Math.abs(v.ratio-v.expected)<0.02,label+' '+role+' E/XY must track independent multiplier');
        }
        console.log('PASS: simultaneous top/bottom flow independently changes real tagged E/XY with unchanged wall controls');
      } finally {
        for(const key of [bottomKey,topKey]){
          if(prior[key]===undefined)delete rawOrca[4][key];else rawOrca[4][key]=prior[key];
        }
        await uploadRawOrca();
      }
    }

    // Native 2.5.0 thickness settings are a minimum solid depth in mm,
    // independent of top/bottom solid-layer counts. Use one-layer shells
    // and contrast 0 mm (off) vs 1.6 mm (on) over the SAME two-STL scene.
    // Require real positive-E toolpath geometry, never header/hash alone.
    rawOrca[4].top_shell_layers='1';
    rawOrca[4].bottom_shell_layers='1';
    rawOrca[4].sparse_infill_density='15%';
    const thinShell=await sliceWithLineWidth('0','top_shell_thickness');
    const thickShell=await sliceWithLineWidth('1.6','top_shell_thickness');
    const realDepositedStrokes=gcode=>{
      const parsed=parseGcodeToolpaths(gcode);
      assert.equal(parsed.skippedMalformedMotion,0,'Cannot compare malformed shell toolpaths');
      assert.equal(parsed.skippedArcs,0,'Cannot silently discard shell arcs');
      return parsed.layers.flatMap(l=>l.segments).filter(s=>s.extrusion &&
        Number.isFinite(s.commandedPositiveEMm) && s.commandedPositiveEMm>0 &&
        Math.hypot(s.x2-s.x1,s.y2-s.y1)>1e-5).map(s=>
          [s.feature,s.z2,s.x1,s.y1,s.x2,s.y2].map(x=>typeof x==='number'
            ? Math.round(x*1000)/1000 : x).join(','));
    };
    const thinStrokes=realDepositedStrokes(thinShell);
    const thickStrokes=realDepositedStrokes(thickShell);
    assert.ok(thinStrokes.length>100 && thickStrokes.length>100,
      'Both shell thickness tests require substantial deposited lines');
    assert.notDeepEqual(thinStrokes,thickStrokes,
      'Minimum top thickness 0 -> 1.6 mm must change real deposited XY G1 paths');
    delete rawOrca[4].top_shell_thickness;
    delete rawOrca[4].top_shell_layers;
    delete rawOrca[4].bottom_shell_layers;
    delete rawOrca[4].sparse_infill_density;
    await uploadRawOrca();
    console.log('PASS: minimum top shell thickness changes actual isolated Chrome/WASM deposited XY toolpaths');

    // The official CR-10 bottom_shell_thickness=0 means "no minimum floor",
    // not "remove the bottom". Exercise the independent minimum explicitly
    // with both solid-layer counts fixed to one and top thickness fixed at 0.
    // Only deposited, planar, positive-E XY paths in the first 1.6 mm count;
    // upper-layer differences or configuration/header echoes cannot pass.
    rawOrca[4].top_shell_layers='1';
    rawOrca[4].bottom_shell_layers='1';
    rawOrca[4].top_shell_thickness='0';
    rawOrca[4].sparse_infill_density='15%';
    const bottomFloorOff=await sliceWithLineWidth('0','bottom_shell_thickness');
    const bottomFloorOn=await sliceWithLineWidth('1.6','bottom_shell_thickness');
    const bottomLayerStrokes=gcode=>{
      const parsed=parseGcodeToolpaths(gcode);
      assert.equal(parsed.skippedMalformedMotion,0,
        'Bottom shell probe cannot ignore malformed motion');
      assert.equal(parsed.skippedArcs,0,
        'Bottom shell probe cannot silently ignore arc deposition');
      const layers=new Map();
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(!s.extrusion || !Number.isFinite(s.commandedPositiveEMm) ||
          s.commandedPositiveEMm<=0 || !Number.isFinite(s.z1) ||
          !Number.isFinite(s.z2) || Math.abs(s.z1-s.z2)>1e-6 ||
          s.z2>1.600001 || ![s.x1,s.y1,s.x2,s.y2].every(Number.isFinite) ||
          Math.hypot(s.x2-s.x1,s.y2-s.y1)<=1e-5)continue;
        const z=Math.round(s.z2*1000)/1000;
        const stroke=[s.feature||'(unlabelled)',s.x1,s.y1,s.x2,s.y2]
          .map(v=>typeof v==='number'?Math.round(v*1000)/1000:v).join(',');
        if(!layers.has(z))layers.set(z,[]);
        layers.get(z).push(stroke);
      }
      return [...layers.entries()].sort((a,b)=>a[0]-b[0])
        .map(([z,strokes])=>({z,strokes:strokes.sort()}));
    };
    const bottomOffLayers=bottomLayerStrokes(bottomFloorOff);
    const bottomOnLayers=bottomLayerStrokes(bottomFloorOn);
    const offCount=bottomOffLayers.reduce((n,l)=>n+l.strokes.length,0);
    const onCount=bottomOnLayers.reduce((n,l)=>n+l.strokes.length,0);
    assert.ok(bottomOffLayers.length>=4 && bottomOnLayers.length>=4 &&
      offCount>100 && onCount>100,
      'Both bottom shell slices need substantial real XY+E paths near the build plate');
    const offByZ=new Map(bottomOffLayers.map(l=>[l.z,l.strokes]));
    const onByZ=new Map(bottomOnLayers.map(l=>[l.z,l.strokes]));
    const changedBottomZ=[...new Set([...offByZ.keys(),...onByZ.keys()])]
      .sort((a,b)=>a-b).filter(z=>
        JSON.stringify(offByZ.get(z)||[])!==JSON.stringify(onByZ.get(z)||[]));
    const bottomShellReport={
      fixture:'same two-STL localhost-only scene; generic test PLA',
      changed_native_key:'bottom_shell_thickness',baseline_mm:0,candidate_mm:1.6,
      fixed_top_shell_thickness_mm:0,fixed_top_shell_layers:1,
      fixed_bottom_shell_layers:1,fixed_sparse_infill_density_percent:15,
      inspected_deposition_z_max_mm:1.6,
      baseline_inspected_layers:bottomOffLayers.length,
      candidate_inspected_layers:bottomOnLayers.length,
      baseline_positive_e_xy_strokes:offCount,
      candidate_positive_e_xy_strokes:onCount,
      changed_deposition_z_mm:changedBottomZ,
      native_desktop_parity:false,print_safe:false,public_pages_enabled:false,
    };
    await writeFile(parityDir+'/bottom-shell-thickness-deposition.json',
      JSON.stringify(bottomShellReport,null,2)+'\n');
    console.log('BOTTOM_SHELL_THICKNESS_DEPOSITION '+JSON.stringify(bottomShellReport));
    assert.ok(changedBottomZ.some(z=>z>0.300001 && z<=1.600001),
      'Bottom thickness 0 -> 1.6 mm must change genuine XY+E paths ABOVE the first layer and near the bed: '+
      JSON.stringify(bottomShellReport));
    for(const key of ['bottom_shell_thickness','top_shell_thickness',
      'top_shell_layers','bottom_shell_layers','sparse_infill_density'])
      delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: independent minimum bottom shell thickness changes deposited lower-layer XY paths');

    // The pinned 0.20mm CR-10 child specifies skirt_loops=2. On the same
    // two-STL isolated scene, compare actual G0/G1 paths with only skirt count
    // changed (0 -> 2). A settings echo, G-code comment or SHA is insufficient.
    const skirtOffMotion=motionOnly(await sliceWithLineWidth('0','skirt_loops'));
    const skirtOnMotion=motionOnly(await sliceWithLineWidth('2','skirt_loops'));
    assert.ok(skirtOffMotion.length>100&&skirtOnMotion.length>100,
      'Skirt probe requires substantive real G-code paths');
    assert.ok(skirtOnMotion.length>skirtOffMotion.length,
      'Two skirt loops must add G0/G1 movements rather than only metadata');
    assert.notDeepEqual(skirtOffMotion,skirtOnMotion,
      'Native skirt_loops must change isolated WASM motion commands');
    delete rawOrca[4].skirt_loops;
    await uploadRawOrca();
    console.log('PASS: source-pinned skirt_loops 0 -> 2 adds real WASM G-code moves');

    // Keep two source-pinned loops on the same two-STL bed and change ONLY
    // skirt_distance (upstream coFloat, mm). Verify actual G0/G1 trajectories,
    // not profile comments, metadata echoes, or G-code hashes.
    rawOrca[4].skirt_loops='2';
    const nearSkirtGcode=await sliceWithLineWidth('1','skirt_distance');
    const farSkirtGcode=await sliceWithLineWidth('8','skirt_distance');
    const nearSkirtMotion=motionOnly(nearSkirtGcode);
    const farSkirtMotion=motionOnly(farSkirtGcode);
    assert.ok(nearSkirtMotion.length>100&&farSkirtMotion.length>100,
      'Skirt distance test needs substantive real WASM paths');
    assert.notDeepEqual(nearSkirtMotion,farSkirtMotion,
      'Native skirt_distance 1 -> 8 mm must alter real G0/G1 paths, not only metadata');
    // Independent geometric witness: only explicit Skirt-tagged positive-E
    // planar XY paths count. Exclude header echoes, prime lines and travel.
    const skirtGeometry=auditWasmSkirtDistance(
      parseGcodeToolpaths(nearSkirtGcode),parseGcodeToolpaths(farSkirtGcode));
    console.log('WASM_SKIRT_DISTANCE_GEOMETRY '+JSON.stringify(skirtGeometry));
    await writeFile(parityDir+'/skirt-distance-geometry.json',
      JSON.stringify({fixture:'two synthetic STLs; localhost only; 2 skirts; 1 vs 8 mm',
        ...skirtGeometry},null,2)+'\n');
    assert.equal(skirtGeometry.passed,true,
      'Skirt-tagged deposited XY envelope did not expand with skirt_distance');
    delete rawOrca[4].skirt_distance;
    delete rawOrca[4].skirt_loops;
    await uploadRawOrca();
    console.log('PASS: source-pinned skirt_distance 1 -> 8 mm changes real WASM motion G-code');

    // Fixed two-STL plate and two loops, 2mm skirt distance; vary ONLY
    // native skirt_height 1 vs 3. Count actual positive-E, Skirt-tagged
    // horizontal XY deposition by Z; travel, comments, and non-skirt
    // extrusions must not be counted as evidence.
    rawOrca[4].skirt_loops='2';
    rawOrca[4].skirt_distance='2';
    const skirtOne=await sliceWithLineWidth('1','skirt_height');
    const skirtThree=await sliceWithLineWidth('3','skirt_height');
    const depositedSkirtLayers=gcode=>{
      const parsed=parseGcodeToolpaths(gcode);
      assert.equal(parsed.skippedArcs,0,'Cannot verify skirt height when arcs are skipped');
      assert.equal(parsed.skippedMalformedMotion,0,'Cannot verify skirt height with malformed motion');
      const byZ=new Map();
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(s.feature!=='skirt'||s.extrusion!==true||!Number.isFinite(s.z1)||
           !Number.isFinite(s.z2)||Math.abs(s.z2-s.z1)>0.0005||
           Math.hypot(s.x2-s.x1,s.y2-s.y1)<=1e-6)continue;
        const key=(Math.round(s.z2*1000)/1000).toFixed(3);
        const record=byZ.get(key)||{segments:0,bounds:[[Infinity,-Infinity],[Infinity,-Infinity]]};
        record.segments++;
        for(const pt of [[s.x1,s.y1],[s.x2,s.y2]])for(let axis=0;axis<2;axis++){
          record.bounds[axis][0]=Math.min(record.bounds[axis][0],pt[axis]);
          record.bounds[axis][1]=Math.max(record.bounds[axis][1],pt[axis]);
        }
        byZ.set(key,record);
      }
      return [...byZ].sort((a,b)=>Number(a[0])-Number(b[0]));
    };
    const shortSkirt=depositedSkirtLayers(skirtOne);
    const tallSkirt=depositedSkirtLayers(skirtThree);
    const sameFirst=shortSkirt.length>0&&tallSkirt.length>0&&
      shortSkirt[0][0]===tallSkirt[0][0]&&
      [0,1].every(a=>[0,1].every(b=>
        Math.abs(shortSkirt[0][1].bounds[a][b]-tallSkirt[0][1].bounds[a][b])<=0.1));
    const skirtHeightWitness={short_layers_mm:shortSkirt.map(x=>Number(x[0])),
      tall_layers_mm:tallSkirt.map(x=>Number(x[0])),
      short_segments:shortSkirt.map(x=>x[1].segments),
      tall_segments:tallSkirt.map(x=>x[1].segments),
      same_first_layer_envelope:sameFirst,parity_pass:false};
    console.log('WASM_SKIRT_HEIGHT_DEPOSITION '+JSON.stringify(skirtHeightWitness));
    await writeFile(parityDir+'/skirt-height-deposition.json',
      JSON.stringify({fixture:'two synthetic STLs; 2 loops; 2 mm distance; 1 vs 3 layers',
        ...skirtHeightWitness},null,2)+'\n');
    assert.equal(shortSkirt.length,1,'One-layer skirt must deposit on exactly one Z level');
    assert.equal(tallSkirt.length,3,'Three-layer skirt must deposit on exactly three Z levels');
    assert.ok(shortSkirt.every(x=>x[1].segments>=4)&&tallSkirt.every(x=>x[1].segments>=4),
      'Require multiple genuinely deposited segments on every Skirt-tagged level');
    assert.ok(sameFirst,'Skirt height must preserve first-layer XY envelope');
    delete rawOrca[4].skirt_height;
    delete rawOrca[4].skirt_distance;
    delete rawOrca[4].skirt_loops;
    await uploadRawOrca();
    console.log('PASS: isolated WASM skirt_height adds real Skirt-tagged deposited Z levels');

    // Pinned CR-10 0.20mm process specifies native skirt_speed=20 mm/s.
    // Keep scene, loop count, distance and height constant. Only this
    // absolute speed changes to 3 mm/s. A header-only difference cannot pass.
    rawOrca[4].skirt_loops='2';
    rawOrca[4].skirt_distance='2';
    rawOrca[4].skirt_height='1';
    const normalSkirtSpeed=await sliceWithLineWidth('20','skirt_speed');
    const slowSkirtSpeed=await sliceWithLineWidth('3','skirt_speed');
    const skirtSpeedWitness=code=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedArcs,0,'Skirt speed audit must parse every arc');
      assert.equal(parsed.skippedMalformedMotion,0,'Skirt speed audit must parse every motion');
      const deposited=parsed.layers.flatMap(layer=>layer.segments).filter(s=>
        s.feature==='skirt' && s.extrusion===true &&
        Number.isFinite(s.z1) && Number.isFinite(s.z2) &&
        Math.abs(s.z2-s.z1)<0.0005 &&
        Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.000001);
      assert.ok(deposited.length>=8,'Need genuine tagged skirt deposition, not comments/travel');
      assert.ok(deposited.every(s=>Number.isFinite(s.feedrateMmMin)&&s.feedrateMmMin>0),
        'Missing commanded F on skirt deposition');
      const bounds=[Infinity,-Infinity,Infinity,-Infinity];
      let xyLength=0;
      const feedrates=new Set();
      for(const s of deposited){
        xyLength+=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        bounds[0]=Math.min(bounds[0],s.x1,s.x2);
        bounds[1]=Math.max(bounds[1],s.x1,s.x2);
        bounds[2]=Math.min(bounds[2],s.y1,s.y2);
        bounds[3]=Math.max(bounds[3],s.y1,s.y2);
        feedrates.add(Math.round(s.feedrateMmMin*100)/100);
      }
      return {segments:deposited.length,xy_length_mm:xyLength,
        xy_bounds_mm:bounds,feedrates_mm_min:[...feedrates].sort((a,b)=>a-b)};
    };
    const normalSkirt=skirtSpeedWitness(normalSkirtSpeed);
    const slowSkirt=skirtSpeedWitness(slowSkirtSpeed);
    assert.equal(slowSkirt.segments,normalSkirt.segments,
      'Changing only skirt speed should preserve deposited segment count');
    assert.ok(Math.abs(slowSkirt.xy_length_mm-normalSkirt.xy_length_mm)<=0.02,
      'Speed-only override changed geometric skirt path length');
    assert.ok(slowSkirt.xy_bounds_mm.every((v,i)=>
      Math.abs(v-normalSkirt.xy_bounds_mm[i])<=0.05),
      'Speed-only override changed skirt XY envelope');
    const newlySlow=slowSkirt.feedrates_mm_min.filter(f=>f>0&&f<=240&&
      !normalSkirt.feedrates_mm_min.some(b=>Math.abs(b-f)<0.01));
    const skirtSpeedDiagnostic={fixture:'two synthetic STL; 2 skirt loops; 2mm distance; 1 layer',
      baseline_speed_mm_s:20,experiment_speed_mm_s:3,
      baseline:normalSkirt,experiment:slowSkirt,new_low_feedrates_mm_min:newlySlow,
      desktop_native_parity:false,printer_ready:false};
    console.log('WASM_SKIRT_SPEED_DEPOSITION '+JSON.stringify(skirtSpeedDiagnostic));
    await writeFile(parityDir+'/skirt-speed-deposition.json',
      JSON.stringify(skirtSpeedDiagnostic,null,2)+'\n');
    assert.ok(newlySlow.length>0,
      'Skirt speed 3 mm/s must introduce a new slower F on genuinely deposited skirt-tagged XY paths');
    delete rawOrca[4].skirt_speed;
    delete rawOrca[4].skirt_height;
    delete rawOrca[4].skirt_distance;
    delete rawOrca[4].skirt_loops;
    await uploadRawOrca();
    console.log('PASS: native skirt_speed independently changes actual skirt-tagged positive-E XY feedrate');

    // Source-pinned CR-10 v2.5.0 has a native 45-degree infill direction.
    // Hold two-STL geometry, 35% density and grid pattern constant; change
    // only infill_direction. Metadata/header/hash-only changes cannot pass.
    rawOrca[4].sparse_infill_pattern='grid';
    rawOrca[4].sparse_infill_density='35%';
    const infillAtZero=await sliceWithLineWidth('0','infill_direction');
    const infillAtThirty=await sliceWithLineWidth('30','infill_direction');
    const infillOrientationWitness=code=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedArcs,0,'Cannot verify infill angle with skipped arcs');
      assert.equal(parsed.skippedMalformedMotion,0,'Cannot verify infill angle with malformed motion');
      const histogram=new Map();
      let depositedSegments=0;
      for(const layer of parsed.layers)for(const s of layer.segments){
        const feature=String(s.feature||'');
        if(!s.extrusion||!feature.includes('infill')||
           /solid|bridge|surface|gap|support/.test(feature)||
           !Number.isFinite(s.z1)||!Number.isFinite(s.z2)||
           Math.abs(s.z1-s.z2)>0.0005)continue;
        const dx=s.x2-s.x1,dy=s.y2-s.y1;
        if(Math.hypot(dx,dy)<1)continue;
        const degrees=(Math.atan2(dy,dx)*180/Math.PI+360)%180;
        const bin=(Math.round(degrees/5)*5)%180;
        histogram.set(bin,(histogram.get(bin)||0)+1);
        depositedSegments++;
      }
      assert.ok(depositedSegments>=12,'Need actual feature-tagged sparse-infill XY extrusion');
      return {depositedSegments,angle_bins_degrees:Object.fromEntries(
        [...histogram.entries()].sort((a,b)=>a[0]-b[0]).map(([a,n])=>[String(a),n]))};
    };
    const infillWitness={baseline_angle_degrees:0,test_angle_degrees:30,
      baseline:infillOrientationWitness(infillAtZero),
      test:infillOrientationWitness(infillAtThirty),
      desktop_native_parity:false,printer_ready:false};
    assert.notDeepEqual(infillWitness.baseline.angle_bins_degrees,
      infillWitness.test.angle_bins_degrees,
      'Native infill_direction must change positive-E sparse-infill XY orientation, not metadata');
    await writeFile(parityDir+'/infill-direction-deposition.json',
      JSON.stringify(infillWitness,null,2)+'\n');
    console.log('PASS: isolated WASM sparse-infill deposition rotates with native infill_direction');
    delete rawOrca[4].infill_direction;
    delete rawOrca[4].sparse_infill_pattern;
    delete rawOrca[4].sparse_infill_density;
    await uploadRawOrca();

    // Pinned v2.5.0 PerimeterGenerator.cpp uses the overlap percentage
    // when expanding the infill region on interior layers. Keep geometry,
    // density, pattern and widths fixed; vary only this native coPercent.
    Object.assign(rawOrca[4],{
      sparse_infill_pattern:'grid',sparse_infill_density:'35%',
      line_width:'0.42',inner_wall_line_width:'0.45',outer_wall_line_width:'0.42',
      sparse_infill_line_width:'0.45'
    });
    const noOverlap=await sliceWithLineWidth('0%','infill_wall_overlap');
    const pinnedOverlap=await sliceWithLineWidth('30%','infill_wall_overlap');
    const overlapWitness=(code,side='all')=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedMalformedMotion,0,'Overlap witness cannot ignore malformed motion');
      assert.equal(parsed.skippedArcs,0,'Overlap witness cannot omit unsupported arcs');
      const paths=[];
      let totalLength=0;
      for(const layer of parsed.layers)for(const s of layer.segments){
        const feature=String(s.feature||'');
        if(!s.extrusion||!feature.includes('infill')||
           /solid|bridge|surface|gap|support/.test(feature))continue;
        assert.equal(s.sourceMotion,'G1','Need linear sparse-infill deposition, not tessellated arcs');
        assert.ok(Number.isFinite(s.commandedPositiveEMm)&&s.commandedPositiveEMm>0,
          'Need positive commanded filament-axis E');
        assert.ok(Number.isFinite(s.z1)&&Number.isFinite(s.z2),'Missing sparse-infill Z');
        if(Math.abs(s.z1-s.z2)>0.0005)continue;
        const length=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(length<0.001)continue;
        const point=(x,y)=>[Math.round(x*1000),Math.round(y*1000)].join(',');
        if(side!=='all'){
          assert.ok(Math.max(s.x1,s.x2)<165||Math.min(s.x1,s.x2)>165,
            'Combined infill witness requires disjoint left/right deposition');
          if((s.x1>165?'right':'left')!==side)continue;
        }
        // Ignore traversal direction and ordering. A reorder or F/E-only
        // change must not masquerade as a change to XY stroke geometry.
        const ends=[point(s.x1,s.y1),point(s.x2,s.y2)].sort();
        paths.push(Math.round(s.z2*1000)+':'+ends.join(':'));
        totalLength+=length;
      }
      assert.ok(paths.length>=12,'Need feature-tagged sparse-infill XY deposition in both runs');
      return {paths:paths.sort(),totalLength};
    };
    const overlap0=overlapWitness(noOverlap),overlap30=overlapWitness(pinnedOverlap);
    const overlapReport={
      fixture:'same two-STL localhost Prepare scene; grid 35%; fixed line widths',
      native_key:'infill_wall_overlap',baseline:'0%',candidate:'30%',
      baseline_sparse_xy_strokes:overlap0.paths.length,
      candidate_sparse_xy_strokes:overlap30.paths.length,
      baseline_sparse_path_mm:overlap0.totalLength,
      candidate_sparse_path_mm:overlap30.totalLength,
      geometry_changed:JSON.stringify(overlap0.paths)!==JSON.stringify(overlap30.paths),
      desktop_native_parity:false,physical_overlap_verified:false,printer_ready:false
    };
    await writeFile(parityDir+'/infill-wall-overlap-deposition.json',
      JSON.stringify(overlapReport,null,2)+'\n');
    console.log('WASM_INFILL_WALL_OVERLAP_DEPOSITION '+JSON.stringify(overlapReport));
    assert.ok(overlapReport.geometry_changed,
      '0% -> 30% infill/wall overlap must change real unordered sparse-infill XY stroke geometry');
    for(const key of ['infill_wall_overlap','sparse_infill_pattern','sparse_infill_density',
      'line_width','inner_wall_line_width','outer_wall_line_width','sparse_infill_line_width'])
      delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: native infill_wall_overlap changes real tagged WASM sparse-infill geometry');

    // Pinned v2.5.0 PrintConfig.cpp: minimum_sparse_infill_area replaces
    // small sparse regions by internal solid infill. Contrast zero with a
    // deliberately high threshold, not the production CR-10 value of 10.
    // Same existing two-STL scene, density, pattern and shell counts.
    Object.assign(rawOrca[4],{
      sparse_infill_pattern:'grid',sparse_infill_density:'35%',
      top_shell_layers:'1',bottom_shell_layers:'1',
      top_shell_thickness:'0',bottom_shell_thickness:'0'
    });
    const areaOff=await sliceWithLineWidth('0','minimum_sparse_infill_area');
    const areaOn=await sliceWithLineWidth('10000','minimum_sparse_infill_area');
    const areaWitness=(code,side='all')=>{
      const parsed=parseGcodeToolpaths(code);
      assert.equal(parsed.skippedArcs,0,'Sparse area witness cannot ignore arcs');
      assert.equal(parsed.skippedMalformedMotion,0,'Sparse area witness cannot ignore malformed motion');
      const byZ=new Map();
      for(const layer of parsed.layers)for(const seg of layer.segments){
        const role=seg.feature==='sparse infill'?'sparse':
          seg.feature==='internal solid infill'?'solid':null;
        if(!role||!seg.extrusion)continue;
        assert.equal(seg.sourceMotion,'G1','Require actual linear infill strokes');
        assert.ok(Number.isFinite(seg.commandedPositiveEMm)&&seg.commandedPositiveEMm>0,
          'Require positive commanded filament E');
        assert.ok([seg.x1,seg.y1,seg.x2,seg.y2,seg.z1,seg.z2].every(Number.isFinite),
          'Require finite XYZ coordinates');
        if(Math.abs(seg.z2-seg.z1)>0.0005)continue;
        const length=Math.hypot(seg.x2-seg.x1,seg.y2-seg.y1);
        if(length<0.001)continue;
        if(side!=='all'){
          // The two original Prepare placements are separated by native X=165.
          // Do not silently assign a stroke crossing that empty gap.
          assert.ok(Math.max(seg.x1,seg.x2)<165||Math.min(seg.x1,seg.x2)>165,
            'Selective area witness requires disjoint left/right deposition');
          if((seg.x1>165?'right':'left')!==side)continue;
        }
        const z=Math.round(seg.z2*1000)/1000;
        const counts=byZ.get(z)||{sparse:0,solid:0,sparse_mm:0,solid_mm:0};
        counts[role]++;
        counts[role+'_mm']+=length;
        byZ.set(z,counts);
      }
      return byZ;
    };
    const area0=areaWitness(areaOff),area10000=areaWitness(areaOn);
    const areaTotals=byZ=>[...byZ.values()].reduce((sum,v)=>({
      sparse:sum.sparse+v.sparse,solid:sum.solid+v.solid,
      sparse_mm:sum.sparse_mm+v.sparse_mm,solid_mm:sum.solid_mm+v.solid_mm
    }),{sparse:0,solid:0,sparse_mm:0,solid_mm:0});
    const areaBaseline=areaTotals(area0),areaCandidate=areaTotals(area10000);
    const switchedZ=[...area0.keys()].filter(z=>{
      const a=area0.get(z),b=area10000.get(z);
      return b&&a.sparse>=3&&a.sparse_mm-b.sparse_mm>1&&b.solid_mm-a.solid_mm>1;
    }).sort((a,b)=>a-b);
    const areaReport={
      fixture:'same two synthetic STLs; grid 35%; one top/bottom shell; isolated Chrome',
      native_key:'minimum_sparse_infill_area',baseline_mm2:0,candidate_mm2:10000,
      baseline:areaBaseline,candidate:areaCandidate,
      sparse_decreased_solid_increased_z_mm:switchedZ,
      cr10_threshold_10_verified:false,desktop_native_parity:false,printer_ready:false
    };
    await writeFile(parityDir+'/minimum-sparse-infill-area-deposition.json',
      JSON.stringify(areaReport,null,2)+'\n');
    console.log('WASM_MINIMUM_SPARSE_INFILL_AREA_DEPOSITION '+JSON.stringify(areaReport));
    assert.ok(areaBaseline.sparse>=12,'Need actual baseline sparse deposition');
    assert.ok(areaCandidate.sparse_mm<areaBaseline.sparse_mm&&
      areaCandidate.solid_mm>areaBaseline.solid_mm&&switchedZ.length>=2,
      'High area threshold must decrease sparse and increase internal solid XY deposition on multiple shared Z levels: '+JSON.stringify(areaReport));
    // The official CR-10 process uses 10 mm². LayerRegion.cpp applies the
    // threshold to post-perimeter ExPolygon area (<=), not STL XY area.
    // Shrink only the second cube's XY dimensions to 4.6 mm, keep the large
    // separated cube as a same-slice negative control, and fix two walls.
    // This is a selective response witness, not an exact polygon-area audit.
    await prepare.locator('#object-tree [data-object-id]').nth(1).click();
    assert.equal(Number(await prepare.locator('#transform-x').inputValue()),45,
      'The right-hand cube must be selected');
    const setAreaScale=async(axis,value)=>{
      const field=prepare.locator('#transform-s'+axis);
      await field.fill(String(value));
      await field.press('Tab');
      assert.equal(Number(await field.inputValue()),Number(value));
    };
    const priorSx=await prepare.locator('#transform-sx').inputValue();
    const priorSy=await prepare.locator('#transform-sy').inputValue();
    const priorWalls=rawOrca[5].wall_loops;
    try {
      await setAreaScale('x',0.23);
      await setAreaScale('y',0.23);
      rawOrca[5].wall_loops='2';
      const selectiveOff=await sliceWithLineWidth('0','minimum_sparse_infill_area');
      const selectiveTen=await sliceWithLineWidth('10','minimum_sparse_infill_area');
      const small0=areaWitness(selectiveOff,'right'),small10=areaWitness(selectiveTen,'right');
      const large0=areaWitness(selectiveOff,'left'),large10=areaWitness(selectiveTen,'left');
      const selectiveZ=[...small0.keys()].filter(z=>{
        const a=small0.get(z),b=small10.get(z),c=large0.get(z),d=large10.get(z);
        return b&&c&&d&&a.sparse_mm>0.1&&b.sparse_mm<0.001&&
          b.solid_mm>a.solid_mm+0.1&&c.sparse_mm>1&&d.sparse_mm>1&&
          Math.abs(d.sparse_mm-c.sparse_mm)<=Math.max(0.01,c.sparse_mm*0.01)&&
          Math.abs(d.solid_mm-c.solid_mm)<=Math.max(0.01,c.solid_mm*0.01);
      }).sort((a,b)=>a-b);
      const selectiveReport={
        fixture:'same large left cube and scaled 4.6 mm XY right cube; two walls; grid 35%',
        native_key:'minimum_sparse_infill_area',baseline_mm2:0,candidate_mm2:10,
        small_baseline:areaTotals(small0),small_candidate:areaTotals(small10),
        large_baseline:areaTotals(large0),large_candidate:areaTotals(large10),
        selective_switch_z_mm:selectiveZ,exact_region_area_verified:false,
        desktop_native_parity:false,printer_ready:false
      };
      await writeFile(parityDir+'/minimum-sparse-infill-area-cr10-selectivity.json',
        JSON.stringify(selectiveReport,null,2)+'\n');
      console.log('WASM_MINIMUM_SPARSE_INFILL_AREA_CR10_SELECTIVITY '+JSON.stringify(selectiveReport));
      assert.ok(selectiveZ.length>=2,
        'At 10 mm² the small region must switch while the large control retains sparse deposition: '+JSON.stringify(selectiveReport));
      console.log('PASS: 10 mm² native threshold selectively switches small-region WASM deposition');

      // Exercise both source-pinned CR-10 values together, not just isolated
      // key toggles. Keep the same geometry and other overrides fixed.
      // At 30% overlap, compare 0 vs 10 mm²; at 10 mm² compare 0 vs 30%.
      // Large-object sparse geometry is a negative control for the area
      // threshold and a positive control for overlap.
      const priorOverlap=rawOrca[4].infill_wall_overlap;
      try {
        rawOrca[4].infill_wall_overlap='30%';
        const overlap30Area0=await sliceWithLineWidth('0','minimum_sparse_infill_area');
        const overlap30Area10=await sliceWithLineWidth('10','minimum_sparse_infill_area');
        rawOrca[4].infill_wall_overlap='0%';
        const overlap0Area10=await sliceWithLineWidth('10','minimum_sparse_infill_area');
        const small30Area0=areaWitness(overlap30Area0,'right');
        const small30Area10=areaWitness(overlap30Area10,'right');
        const large30Area0=overlapWitness(overlap30Area0,'left');
        const large30Area10=overlapWitness(overlap30Area10,'left');
        const large0Area10=overlapWitness(overlap0Area10,'left');
        const bothZ=[...small30Area0.keys()].filter(z=>{
          const a=small30Area0.get(z),b=small30Area10.get(z);
          return b&&a.sparse_mm>0.1&&b.sparse_mm<0.001&&b.solid_mm>a.solid_mm+0.1;
        }).sort((a,b)=>a-b);
        const geometryPreserved=JSON.stringify(large30Area0.paths)===JSON.stringify(large30Area10.paths);
        const overlapChangesGeometry=JSON.stringify(large0Area10.paths)!==JSON.stringify(large30Area10.paths);
        const combinedReport={
          fixture:'same two STL controls; two walls; grid 35%; isolated Chrome',
          overlap_percent:[0,30],minimum_area_mm2:[0,10],
          small_30pct_area0:areaTotals(small30Area0),
          small_30pct_area10:areaTotals(small30Area10),
          small_switch_z_mm:bothZ,
          large_30pct_area0_mm:large30Area0.totalLength,
          large_30pct_area10_mm:large30Area10.totalLength,
          large_0pct_area10_mm:large0Area10.totalLength,
          large_threshold_geometry_preserved:geometryPreserved,
          large_overlap_geometry_changed:overlapChangesGeometry,
          exact_region_area_verified:false,full_profile_applied:false,
          desktop_native_parity:false,printer_ready:false
        };
        await writeFile(parityDir+'/combined-cr10-infill-overlap-area.json',
          JSON.stringify(combinedReport,null,2)+'\n');
        console.log('WASM_COMBINED_CR10_INFILL_OVERLAP_AREA '+JSON.stringify(combinedReport));
        assert.ok(bothZ.length>=2,
          '30% overlap plus 10 mm² area must selectively solidify the small control: '+JSON.stringify(combinedReport));
        assert.ok(geometryPreserved,
          'Area threshold alone must preserve large control sparse stroke multiset');
        assert.ok(overlapChangesGeometry,
          'Overlap must change large sparse stroke geometry with the area threshold enabled');
        console.log('PASS: combined CR-10 overlap and minimum area independently affect real WASM deposition');
      } finally {
        if(priorOverlap===undefined)delete rawOrca[4].infill_wall_overlap;
        else rawOrca[4].infill_wall_overlap=priorOverlap;
      }
    } finally {
      rawOrca[5].wall_loops=priorWalls;
      await setAreaScale('x',priorSx);
      await setAreaScale('y',priorSy);
    }
    for(const key of ['minimum_sparse_infill_area','sparse_infill_pattern',
      'sparse_infill_density','top_shell_layers','bottom_shell_layers',
      'top_shell_thickness','bottom_shell_thickness'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: native sparse area threshold changes real sparse/solid tagged WASM deposition');

    // Pinned Fill.cpp converts relative anchor lengths using spacing and
    // clamps length to max; FillParams::dont_connect() selects the legacy
    // connection path at max=0. Keep both settings explicit, including zeros.
    // The 20 mm pair uses the source-pinned CR-10 max. If that geometry
    // permits all joins, a 1 mm positive max probes the open-anchor fallback.
    const anchorKeys=['infill_anchor','infill_anchor_max','sparse_infill_pattern',
      'sparse_infill_density','sparse_infill_line_width','infill_wall_overlap',
      'minimum_sparse_infill_area'];
    const anchorPrior=new Map(anchorKeys.map(k=>[k,rawOrca[4][k]]));
    try {
      Object.assign(rawOrca[4],{sparse_infill_pattern:'grid',
        sparse_infill_density:'35%',sparse_infill_line_width:'0.45',
        infill_wall_overlap:'30%',minimum_sparse_infill_area:'0'});
      const anchorCase=async(length,max)=>{
        rawOrca[4].infill_anchor_max=max;
        const gcode=await sliceWithLineWidth(length,'infill_anchor');
        return overlapWitness(gcode);
      };
      const sameAnchorGeometry=(a,b)=>JSON.stringify(a.paths)===JSON.stringify(b.paths);
      const bothZero=await anchorCase('0','0');
      const lengthOnly=await anchorCase('400%','0');
      const maxOnly=await anchorCase('0','20');
      const pinnedBoth=await anchorCase('400%','20');
      const zeroMaxInvariant=sameAnchorGeometry(bothZero,lengthOnly);
      const maxResponse=!sameAnchorGeometry(lengthOnly,pinnedBoth);
      const pinnedLengthResponse=!sameAnchorGeometry(maxOnly,pinnedBoth);
      const summarizeAnchor=a=>({strokes:a.paths.length,xy_length_mm:a.totalLength});
      const anchorReport={
        fixture:'same two synthetic STLs; grid 35%; overlap 30%; fixed sparse width',
        both_zero:summarizeAnchor(bothZero),length400_max0:summarizeAnchor(lengthOnly),
        length0_max20:summarizeAnchor(maxOnly),length400_max20:summarizeAnchor(pinnedBoth),
        zero_max_geometry_invariant:zeroMaxInvariant,
        pinned_max_geometry_changed:maxResponse,
        pinned_length_geometry_changed:pinnedLengthResponse,
        desktop_native_parity:false,full_profile_applied:false,printer_ready:false
      };
      if(!pinnedLengthResponse){
        const shortMaxOnly=await anchorCase('0','1');
        const shortMaxBoth=await anchorCase('400%','1');
        anchorReport.length0_max1=summarizeAnchor(shortMaxOnly);
        anchorReport.length400_max1=summarizeAnchor(shortMaxBoth);
        anchorReport.short_max_length_geometry_changed=!sameAnchorGeometry(shortMaxOnly,shortMaxBoth);
      }
      await writeFile(parityDir+'/sparse-infill-anchor-deposition.json',
        JSON.stringify(anchorReport,null,2)+'\n');
      console.log('WASM_SPARSE_INFILL_ANCHOR_DEPOSITION '+JSON.stringify(anchorReport));
      assert.ok(zeroMaxInvariant,
        'Zero max must bypass open-anchor length on the same synthetic scene');
      assert.ok(maxResponse,
        '0 to 20 mm max must change actual sparse XY stroke geometry at fixed 400% length');
      assert.ok(pinnedLengthResponse||anchorReport.short_max_length_geometry_changed,
        'Open-anchor length must change actual sparse XY geometry at a fixed positive max: '+JSON.stringify(anchorReport));
      console.log('PASS: native sparse anchor max and open-anchor length affect tagged WASM XY geometry');
    } finally {
      for(const [key,value] of anchorPrior){
        if(value===undefined)delete rawOrca[4][key];
        else rawOrca[4][key]=value;
      }
      await uploadRawOrca();
    }

    // Pinned PrintObject::combine_infill skips the first layer, groups
    // adjacent sparse regions up to the nozzle/cap height, and keeps walls
    // at their original layer heights. Here 0.16 mm layers and the 0.4 mm
    // nozzle permit pairs (0.32 mm) with the native default 100% cap.
    const combinationKeys=['infill_combination','infill_combination_max_layer_height','sparse_infill_pattern',
      'sparse_infill_density','minimum_sparse_infill_area','top_shell_layers',
      'bottom_shell_layers','top_shell_thickness','bottom_shell_thickness'];
    const combinationPrior=new Map(combinationKeys.map(k=>[k,rawOrca[4][k]]));
    try {
      assert.equal(rawOrca[5].layer_height,'0.16');
      assert.equal(rawOrca[0].nozzle_diameter,'0.4');
      Object.assign(rawOrca[4],{sparse_infill_pattern:'grid',
        sparse_infill_density:'35%',minimum_sparse_infill_area:'0',
        top_shell_layers:'1',bottom_shell_layers:'1',
        top_shell_thickness:'0',bottom_shell_thickness:'0'});
      const combinationLayers=code=>{
        const parsed=parseGcodeToolpaths(code);
        assert.equal(parsed.skippedMalformedMotion,0,'Cannot omit malformed motion');
        assert.equal(parsed.skippedArcs,0,'Cannot omit unsupported arcs');
        const sparse=new Set(),walls=new Set();
        let sparseStrokes=0,wallStrokes=0;
        for(const layer of parsed.layers)for(const s of layer.segments){
          const role=s.feature==='sparse infill'?sparse:
            (s.feature==='outer wall'||s.feature==='inner wall')?walls:null;
          if(!role||!s.extrusion)continue;
          assert.equal(s.sourceMotion,'G1');
          assert.ok(Number.isFinite(s.commandedPositiveEMm)&&s.commandedPositiveEMm>0);
          assert.ok([s.x1,s.y1,s.x2,s.y2,s.z1,s.z2].every(Number.isFinite));
          if(Math.abs(s.z2-s.z1)>0.0005||Math.hypot(s.x2-s.x1,s.y2-s.y1)<0.001)continue;
          role.add(Math.round(s.z2*1000));
          if(role===sparse)sparseStrokes++;else wallStrokes++;
        }
        const sorted=set=>[...set].sort((a,b)=>a-b);
        return {sparse:sorted(sparse),walls:sorted(walls),sparseStrokes,wallStrokes};
      };
      const off=combinationLayers(await sliceWithLineWidth('0','infill_combination'));
      const on=combinationLayers(await sliceWithLineWidth('1','infill_combination'));
      const onSparse=new Set(on.sparse),offSparse=new Set(off.sparse);
      const offWalls=new Set(off.walls),onWalls=new Set(on.walls);
      // Count complete interior triplets: baseline sparse deposition at all
      // three 0.16-mm levels, combined sparse at both ends but not middle,
      // and walls at all three levels in both slices.
      const combinedGaps=off.sparse.filter(z=>!onSparse.has(z)&&
        offSparse.has(z-160)&&offSparse.has(z+160)&&
        onSparse.has(z-160)&&onSparse.has(z+160)&&
        [z-160,z,z+160].every(v=>offWalls.has(v)&&onWalls.has(v)));
      const report={fixture:'same two synthetic STLs; 0.16 mm layers; 0.4 mm nozzle; grid 35%',
        native_key:'infill_combination',baseline:'0',candidate:'1',
        off,on,combined_gap_z_mm:combinedGaps.map(z=>z/1000),
        desktop_native_parity:false,combined_extrusion_height_verified:false,printer_ready:false};
      await writeFile(parityDir+'/sparse-infill-combination-deposition.json',
        JSON.stringify(report,null,2)+'\n');
      console.log('WASM_SPARSE_INFILL_COMBINATION '+JSON.stringify(report));
      assert.ok(off.sparseStrokes>=12&&on.sparseStrokes>=12&&off.wallStrokes>=12&&on.wallStrokes>=12,
        'Need actual sparse and wall deposition in both runs');
      assert.deepEqual(on.walls,off.walls,'Wall deposition Z levels must remain unchanged');
      assert.ok(on.sparse.length<off.sparse.length&&combinedGaps.length>=2,
        'Combination must omit sparse deposition at interior Z levels while retaining adjacent sparse and walls: '+JSON.stringify(report));
      console.log('PASS: native infill_combination changes real sparse deposition Z cadence without removing wall levels');

      // Keep combination enabled. The 0.4 mm nozzle makes 50% equivalent
      // to 0.20 mm (one 0.16 mm layer); 100% and zero use the full nozzle.
      const capKey='infill_combination_max_layer_height';
      const half=combinationLayers(await sliceWithLineWidth('50%',capKey));
      const absolute=combinationLayers(await sliceWithLineWidth('0.20',capKey));
      const full=combinationLayers(await sliceWithLineWidth('100%',capKey));
      const zero=combinationLayers(await sliceWithLineWidth('0',capKey));
      for(const result of [half,absolute,full,zero]){
        assert.deepEqual(result.walls,off.walls,'Cap must not remove wall Z levels');
        assert.ok(result.sparseStrokes>=12&&result.wallStrokes>=12);
      }
      assert.deepEqual(half.sparse,off.sparse,'50% must prevent two-layer combination');
      assert.deepEqual(absolute.sparse,half.sparse,'Equivalent absolute and percent cap must match Z levels');
      assert.deepEqual(full.sparse,on.sparse,'100% must reproduce default combined Z levels');
      assert.deepEqual(zero.sparse,full.sparse,'Zero must use nozzle diameter, not disable combination');
      const capReport={half,absolute,full,zero,desktop_native_parity:false,printer_ready:false};
      await writeFile(parityDir+'/sparse-infill-combination-cap.json',JSON.stringify(capReport,null,2)+'\n');
      console.log('WASM_SPARSE_INFILL_COMBINATION_CAP '+JSON.stringify(capReport));
      console.log('PASS: combination height cap controls real sparse Z levels; equivalent units and zero sentinel verified');
    } finally {
      for(const [key,value] of combinationPrior){
        if(value===undefined)delete rawOrca[4][key];
        else rawOrca[4][key]=value;
      }
      await uploadRawOrca();
    }

    const narrowWidthMotion=motionOnly(await sliceWithLineWidth('0.35'));
    const broadWidthMotion=motionOnly(await sliceWithLineWidth('0.65'));
    assert.ok(narrowWidthMotion.length>100&&broadWidthMotion.length>100,
      'Line-width probe requires actual G0/G1 deposited trajectories');
    assert.notDeepEqual(narrowWidthMotion,broadWidthMotion,
      'Changing only native line_width must alter actual WASM motion/extrusion, not metadata');
    delete rawOrca[4].line_width;
    await uploadRawOrca();
    console.log('PASS: absolute process line_width 0.35 -> 0.65 changes real localhost WASM motion G-code');

    // Hold the common width constant and change ONLY the native outer-wall
    // width. This specifically tests one extra source-pinned CR-10 key, not
    // an alias of line_width. Compare real motion commands, not metadata.
    rawOrca[4].line_width='0.42';
    const narrowOuterMotion=motionOnly(await sliceWithLineWidth('0.32','outer_wall_line_width'));
    const broadOuterMotion=motionOnly(await sliceWithLineWidth('0.72','outer_wall_line_width'));
    assert.ok(narrowOuterMotion.length>100&&broadOuterMotion.length>100,
      'Outer-wall width probe needs substantive real G-code motion');
    assert.notDeepEqual(narrowOuterMotion,broadOuterMotion,
      'Changing only outer_wall_line_width must change actual WASM motion, not headers');
    delete rawOrca[4].outer_wall_line_width;
    delete rawOrca[4].line_width;
    await uploadRawOrca();
    console.log('PASS: outer_wall_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // Hold both the common and outer-wall widths fixed. Vary only inner
    // walls and compare real motion paths, not source JSON or G-code headers.
    rawOrca[4].line_width='0.42';
    rawOrca[4].outer_wall_line_width='0.42';
    const narrowInnerMotion=motionOnly(await sliceWithLineWidth('0.32','inner_wall_line_width'));
    const broadInnerMotion=motionOnly(await sliceWithLineWidth('0.72','inner_wall_line_width'));
    assert.ok(narrowInnerMotion.length>100&&broadInnerMotion.length>100,
      'Inner-wall width probe needs substantive real G-code motion');
    assert.notDeepEqual(narrowInnerMotion,broadInnerMotion,
      'Changing only inner_wall_line_width must change WASM motion, not headers');
    delete rawOrca[4].inner_wall_line_width;
    delete rawOrca[4].outer_wall_line_width;
    delete rawOrca[4].line_width;
    await uploadRawOrca();
    console.log('PASS: inner_wall_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // Pin the other native widths and ensure actual sparse infill paths
    // respond to this independent source-pinned CR-10 process setting.
    rawOrca[4].line_width='0.42';
    rawOrca[4].outer_wall_line_width='0.42';
    rawOrca[4].inner_wall_line_width='0.45';
    rawOrca[4].sparse_infill_density='25%';
    const narrowSparseMotion=motionOnly(await sliceWithLineWidth('0.32','sparse_infill_line_width'));
    const broadSparseMotion=motionOnly(await sliceWithLineWidth('0.72','sparse_infill_line_width'));
    assert.ok(narrowSparseMotion.length>100&&broadSparseMotion.length>100,
      'Sparse-infill width probe needs substantive real G-code motion');
    assert.notDeepEqual(narrowSparseMotion,broadSparseMotion,
      'Changing only sparse_infill_line_width must change WASM motion, not headers');
    for(const key of ['sparse_infill_line_width','sparse_infill_density',
      'inner_wall_line_width','outer_wall_line_width','line_width'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: sparse_infill_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // Pinned v2.5.0 CR-10 top-surface width must affect actual G0/G1 motion.
    // Hold every other width and top-shell count constant during comparison.
    rawOrca[4].line_width='0.42';
    rawOrca[4].outer_wall_line_width='0.42';
    rawOrca[4].inner_wall_line_width='0.45';
    rawOrca[4].sparse_infill_line_width='0.45';
    rawOrca[4].top_shell_layers='5';
    const narrowTopMotion=motionOnly(await sliceWithLineWidth('0.32','top_surface_line_width'));
    const broadTopMotion=motionOnly(await sliceWithLineWidth('0.72','top_surface_line_width'));
    assert.ok(narrowTopMotion.length>100&&broadTopMotion.length>100,
      'Top-surface width probe needs substantive motion commands');
    assert.notDeepEqual(narrowTopMotion,broadTopMotion,
      'Changing only top_surface_line_width must change real WASM motion');
    for(const key of ['top_surface_line_width','top_shell_layers','sparse_infill_line_width',
      'inner_wall_line_width','outer_wall_line_width','line_width'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: top_surface_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // Pin independent widths and solid-shell counts; vary only the pinned
    // CR-10 internal solid infill width, and inspect G0/G1 motion rather than
    // relying on metadata, G-code comments or hash changes.
    rawOrca[4].line_width='0.42';
    rawOrca[4].outer_wall_line_width='0.42';
    rawOrca[4].inner_wall_line_width='0.45';
    rawOrca[4].sparse_infill_line_width='0.45';
    rawOrca[4].top_surface_line_width='0.42';
    rawOrca[4].sparse_infill_density='25%';
    rawOrca[4].top_shell_layers='5';
    rawOrca[4].bottom_shell_layers='4';
    const narrowSolidMotion=motionOnly(await sliceWithLineWidth('0.32','internal_solid_infill_line_width'));
    const broadSolidMotion=motionOnly(await sliceWithLineWidth('0.72','internal_solid_infill_line_width'));
    assert.ok(narrowSolidMotion.length>100&&broadSolidMotion.length>100,
      'Internal-solid width probe needs substantive real motion');
    assert.notDeepEqual(narrowSolidMotion,broadSolidMotion,
      'Changing only internal_solid_infill_line_width must alter WASM G-code motion');
    for(const key of ['internal_solid_infill_line_width','bottom_shell_layers',
      'top_shell_layers','sparse_infill_density','top_surface_line_width',
      'sparse_infill_line_width','inner_wall_line_width','outer_wall_line_width',
      'line_width'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: internal_solid_infill_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // Source-pinned CR-10 first-layer width differs from common line_width.
    // Keep all other widths and the first-layer height unchanged; require a
    // difference in real G0/G1 motion, not only a config echo or G-code header.
    rawOrca[4].line_width='0.42';
    rawOrca[4].outer_wall_line_width='0.42';
    rawOrca[4].inner_wall_line_width='0.45';
    rawOrca[4].initial_layer_print_height='0.2';
    const narrowFirstMotion=motionOnly(await sliceWithLineWidth('0.32','initial_layer_line_width'));
    const broadFirstMotion=motionOnly(await sliceWithLineWidth('0.72','initial_layer_line_width'));
    assert.ok(narrowFirstMotion.length>100&&broadFirstMotion.length>100,
      'First-layer width probe needs substantive real motion commands');
    assert.notDeepEqual(narrowFirstMotion,broadFirstMotion,
      'Changing only initial_layer_line_width must alter real WASM G-code motion');
    for(const key of ['initial_layer_line_width','initial_layer_print_height',
      'inner_wall_line_width','outer_wall_line_width','line_width'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: initial_layer_line_width 0.32 -> 0.72 changes real isolated WASM G-code');

    // First-layer perimeter speed is an independent source-pinned process
    // setting (CR-10: 15mm/s). Compare actual modal F on positive-E first
    // layer toolpaths, not header comments, config echoes or G-code SHA.
    const firstLayerFeeds=code=>{
      const layer=parseGcodeToolpaths(code).layers.find(l=>
        l.segments.some(s=>s.extrusion&&Number.isFinite(s.feedrateMmMin)));
      assert.ok(layer,'First-layer speed test requires deposited toolpaths');
      const speeds=layer.segments.filter(s=>s.extrusion&&
        Number.isFinite(s.feedrateMmMin)&&s.feedrateMmMin>0)
        .map(s=>Math.round(s.feedrateMmMin*100)/100);
      assert.ok(speeds.length>10,'First-layer speed test requires substantive extrusion');
      return [...new Set(speeds)].sort((a,b)=>a-b);
    };
    const slowFirstGcode=await sliceWithLineWidth('5','initial_layer_speed');
    const pinnedFirstGcode=await sliceWithLineWidth('15','initial_layer_speed');
    const slowFirstFeeds=firstLayerFeeds(slowFirstGcode);
    const pinnedFirstFeeds=firstLayerFeeds(pinnedFirstGcode);
    assert.notDeepEqual(slowFirstFeeds,pinnedFirstFeeds,
      'Changing only initial_layer_speed must affect real first-layer extrusion F values');
    delete rawOrca[4].initial_layer_speed;
    await uploadRawOrca();
    console.log('PASS: source-pinned initial_layer_speed 5 -> 15 changes real first-layer WASM extrusion feedrates',
      JSON.stringify({slowFirstFeeds,pinnedFirstFeeds}));

    // Keep geometry and other process settings fixed; compare actual modal
    // travel F at identical first-layer planar XY paths (not hash/comments).
    rawOrca[4].travel_speed='80';
    rawOrca[4].initial_layer_print_height='0.2';
    const relativeTravelCode=await sliceWithLineWidth('50%','initial_layer_travel_speed');
    const fullTravelCode=await sliceWithLineWidth('100%','initial_layer_travel_speed');
    const travelWitness=compareFirstLayerTravelFeedrates(
      parseGcodeToolpaths(relativeTravelCode),parseGcodeToolpaths(fullTravelCode));
    console.log('WASM_INITIAL_LAYER_TRAVEL_F '+JSON.stringify(travelWitness));
    await writeFile(parityDir+'/first-layer-travel-feedrates.json',
      JSON.stringify({fixture:'same two synthetic STL; travel_speed 80 mm/s',
        percent_50:'50%',percent_100:'100%',...travelWitness},null,2)+'\n');
    assert.ok(travelWitness.same_deposition_geometry,
      'Speed-only A/B must preserve first-layer deposited geometry');
    assert.ok(travelWitness.matched_travels>=2,
      'Require paired first-layer XY travel, not metadata differences');
    assert.ok(travelWitness.faster_at_100_percent>0,
      '50% -> 100% did not increase actual first-layer travel modal F');
    delete rawOrca[4].initial_layer_travel_speed;
    delete rawOrca[4].initial_layer_print_height;
    delete rawOrca[4].travel_speed;
    await uploadRawOrca();
    console.log('PASS: first-layer 50% vs 100% changes real isolated WASM commanded travel F (desktop parity unproven)');

    // Independent native first-layer infill speed (CR-10 20 mm/s) must
    // affect actual first-layer deposited feedrates while first-layer
    // perimeter speed stays fixed at the pinned 15 mm/s. Compare G-code
    // motion, not profile text or file hashes; this is localhost-only.
    rawOrca[4].initial_layer_speed='15';
    const slowInfillGcode=await sliceWithLineWidth('5','initial_layer_infill_speed');
    const pinnedInfillGcode=await sliceWithLineWidth('20','initial_layer_infill_speed');
    const slowInfillFeeds=firstLayerFeeds(slowInfillGcode);
    const pinnedInfillFeeds=firstLayerFeeds(pinnedInfillGcode);
    assert.notDeepEqual(slowInfillFeeds,pinnedInfillFeeds,
      'Changing only first-layer infill speed must change actual deposited first-layer feedrates');
    delete rawOrca[4].initial_layer_infill_speed;
    delete rawOrca[4].initial_layer_speed;
    await uploadRawOrca();
    console.log('PASS: source-pinned initial_layer_infill_speed 5 -> 20 changes real first-layer WASM extrusion feedrates',
      JSON.stringify({slowInfillFeeds,pinnedInfillFeeds}));

    // Ingestion-only probe: these two cubes do NOT require support, and
    // enable_support is deliberately blocked. Never call this support parity.
    rawOrca[4].support_line_width='0.42';
    rawOrca[4].support_interface_speed='30';
    const supportConfiguredGcode=await sliceWithLineWidth('30','support_speed');
    assert.ok(motionOnly(supportConfiguredGcode).length>100,
      'Native-json support parameter ingestion failed in the real WASM engine');
    // A guarded baseline for future support-enabled test fixtures: the
    // source-pinned CR-10 child has enable_support=0, and the localhost
    // override allow-list intentionally forbids enabling it. Record actual
    // feature-tagged G-code (not the profile comment) as a negative control.
    const supportDisabledAudit=auditSupportDeposition(
      parseGcodeToolpaths(supportConfiguredGcode));
    await writeFile(parityDir+'/support-disabled-feature-diagnostic.json',
      JSON.stringify({
        fixture:'two synthetic cubes; source-pinned support generation disabled',
        ...supportDisabledAudit
      },null,2)+'\n');
    assert.equal(supportDisabledAudit.result,'no_tagged_support_body_or_interface',
      'Support-off baseline unexpectedly contains tagged support deposition');
    console.log('PASS: real WASM support-disabled negative control has no tagged support body/interface XY extrusion');

    for(const key of ['support_line_width','support_speed',
      'support_interface_speed'])delete rawOrca[4][key];
    await uploadRawOrca();
    console.log('PASS: real isolated WASM accepts native support width and body/interface speed (support disabled; no support toolpath proof)');

    // Test the deliberately opt-in plate mapping through the *real* engine.
    // Default profile used 55C. Inherited upstream-style hot_plate_temp=65C
    // should be passed into session.init only after selecting the hot plate.
    await prepare.locator('#lab-orca-plate').selectOption('hot');
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent || '';
      return text.startsWith('PASS:') || text.startsWith('FAILED');
    },null,{timeout:120000});
    const hotStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(hotStatus.startsWith('PASS: 2 STL model(s)'),hotStatus);
    assert.match(hotStatus,/explicitly mapped hot bed 65/);
    assert.match(hotStatus,/native first-layer hot bed 75/);
    assert.match(hotStatus,/1 unsupported keys excluded/);
    const hotHash=await prepare.locator('#lab-download').evaluate(async link=>{
      const digest=await crypto.subtle.digest('SHA-256',await(await fetch(link.href)).arrayBuffer());
      return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.notEqual(hotHash,nativeHash,'Explicit hot-plate temperature must change actual WASM output');
    console.log('PASS: explicit selected hot plate (65 C) changes real WASM G-code');

    // Change ONLY the explicit initial layer hot-bed temperature. A SHA
    // difference alone does not prove the G-code contains thermal commands:
    // the generated header can include config text without driving heaters.
    const hotText=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    rawOrca[2].hot_plate_temp_initial_layer=['85'];
    await uploadRawOrca();
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent||'';
      return text.startsWith('PASS:')||text.startsWith('FAILED');
    },null,{timeout:120000});
    const warmerStatus=await prepare.locator('#lab-status').innerText();
    assert.match(warmerStatus,/native first-layer hot bed 85/);
    const warmerText=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    const thermalCommands=text=>text.split(/\r?\n/).filter(line=>/^M(?:140|190)\b/i.test(line.trim()));
    const before=thermalCommands(hotText);
    const after=thermalCommands(warmerText);
    console.log('HOT_PLATE_THERMAL_COMMANDS',JSON.stringify({before:before.slice(0,8),after:after.slice(0,8)}));
    assert.notDeepEqual(after,before,'Initial layer hot plate temperature must change real bed heater G-code (not merely metadata)');
    console.log('PASS: explicit first-layer hot plate temperature changes real WASM bed heater commands');

    // The non-hot plate must be selectable through the REAL isolated Prepare UI,
    // and cause actual bed-heater instructions. A changed hash/header alone is
    // insufficient evidence; this fixture is never approved for printing.
    rawOrca[2].textured_plate_temp=['50'];
    rawOrca[2].textured_plate_temp_initial_layer=['70'];
    await uploadRawOrca();
    await prepare.locator('#lab-orca-plate').selectOption('textured');
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent||'';
      return text.startsWith('PASS:')||text.startsWith('FAILED');
    },null,{timeout:120000});
    const texturedStatus=await prepare.locator('#lab-status').innerText();
    assert.match(texturedStatus,/^PASS: 2 STL model\(s\)/);
    assert.match(texturedStatus,/explicitly mapped textured bed 50/);
    assert.match(texturedStatus,/native first-layer textured bed 70/);
    const texturedText=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    const texturedHeaters=thermalCommands(texturedText);
    assert.ok(texturedHeaters.length>0,'Expected native bed-heater commands on textured plate');
    assert.ok(texturedHeaters.some(line=>/\bS70\b/.test(line)),
      'Textured first-layer setting did not produce actual 70 C heater command');
    assert.notDeepEqual(texturedHeaters,after,
      'Switching hot to textured plate must change actual bed-heater commands');
    console.log('TEXTURED_PLATE_THERMAL_COMMANDS',JSON.stringify(texturedHeaters.slice(0,8)));
    console.log('PASS: local-only textured PEI plate selection changes real WASM heater commands');
    // The v2.5.0 profile resolver supports six bed enums; prove that each
    // remaining enum actually drives first-layer AND steady heater commands
    // in the isolated Chrome WASM engine. These are controlled synthetic
    // temperatures, NOT manufacturer-approved printer settings.
    const additionalBedFixtures = [
      ["cool", "cool_plate_temp", 32, 36],
      ["engineering", "eng_plate_temp", 60, 65],
      ["textured-cool", "textured_cool_plate_temp", 38, 42],
      ["supertack", "supertack_plate_temp", 40, 44],
    ];
    for (const [plateType, nativeKey, steady, firstLayer] of additionalBedFixtures) {
      rawOrca[2][nativeKey] = [String(steady)];
      rawOrca[2][nativeKey + "_initial_layer"] = [String(firstLayer)];
      await uploadRawOrca();
      await prepare.locator('#lab-orca-plate').selectOption(plateType);
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(() => {
        const text = document.querySelector('#lab-status')?.textContent || '';
        return text.startsWith('PASS:') || text.startsWith('FAILED');
      }, null, {timeout:120000});
      const plateStatus = await prepare.locator('#lab-status').innerText();
      assert.ok(plateStatus.startsWith('PASS: 2 STL model(s)'), plateStatus);
      assert.ok(plateStatus.includes('explicitly mapped ' + plateType + ' bed ' + steady),
        'Selected ' + plateType + ' steady bed temperature not acknowledged: ' + plateStatus);
      assert.ok(plateStatus.includes('native first-layer ' + plateType + ' bed ' + firstLayer),
        'Selected ' + plateType + ' first-layer bed temperature not acknowledged: ' + plateStatus);
      const plateText = await prepare.locator('#lab-download').evaluate(async link =>
        await (await fetch(link.href)).text());
      const heaters = thermalCommands(plateText).join('\n');
      assert.match(heaters, new RegExp('^M190\\s+S' + firstLayer + '(?:\\s|$)', 'm'),
        'First-layer M190 heater command missing for ' + plateType);
      assert.match(heaters, new RegExp('^M140\\s+S' + steady + '(?:\\s|$)', 'm'),
        'Steady M140 heater command missing for ' + plateType);
      assert.notDeepEqual(thermalCommands(plateText), texturedHeaters,
        'Different bed types must not reuse textured PEI heater commands');
      // Check the actual preview state on tagged model walls, not just the
      // presence of heater commands (which could occur outside deposition).
      // The startup purge and end sequence are deliberately not witnesses.
      const wallLayers = parseGcodeToolpaths(plateText).layers.map(layer => ({
        z: layer.z,
        walls: layer.segments.filter(s => s.extrusion === true && s.feature === 'outer wall'),
      })).filter(layer => layer.walls.length > 0);
      assert.ok(wallLayers.length >= 2, plateType + ': need at least two outer-wall layers');
      const firstWall = wallLayers[0];
      const laterWalls = wallLayers.slice(1);
      const firstSetpoints = [...new Set(firstWall.walls.map(s => s.commandedBedTempC))];
      const laterSetpoints = [...new Set(laterWalls.flatMap(layer =>
        layer.walls.map(s => s.commandedBedTempC)))];
      assert.deepEqual(firstSetpoints, [firstLayer], plateType + ': first wall bed setpoint');
      assert.deepEqual(laterSetpoints, [steady], plateType + ': later wall bed setpoint');
      console.log('PASS: ' + plateType + ' real WASM preview outer-wall bed setpoints',
        JSON.stringify({firstZ:firstWall.z,firstSetpoints,laterSetpoints,wallLayers:wallLayers.length}));
      console.log('PASS: ' + plateType + ' real WASM bed commands M190 S' +
        firstLayer + ' and M140 S' + steady);
    }
    console.log('PASS: all six opt-in v2.5.0 bed types exercised in isolated Chrome (synthetic temperatures)');
    // Restore hot plate for the independent first-layer nozzle test below.
    await prepare.locator('#lab-orca-plate').selectOption('hot');

    // Independent initial nozzle temperature. The WASM test must observe
    // M104/M109 tool-heater commands, not merely config comments or a new
    // generated G-code hash. The steady nozzle temperature stays unchanged.
    rawOrca[2].nozzle_temperature_initial_layer=['245'];
    await uploadRawOrca();
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const text=document.querySelector('#lab-status')?.textContent||'';
      return text.startsWith('PASS:')||text.startsWith('FAILED');
    },null,{timeout:120000});
    const warmerNozzleStatus=await prepare.locator('#lab-status').innerText();
    assert.ok(warmerNozzleStatus.startsWith('PASS: 2 STL model(s)'),warmerNozzleStatus);
    const warmerNozzleText=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    const toolHeaterCommands=text=>text.split(/\r?\n/).filter(line=>/^M(?:104|109)\b/i.test(line.trim()));
    const toolBefore=toolHeaterCommands(warmerText);
    const toolAfter=toolHeaterCommands(warmerNozzleText);
    console.log('FIRST_LAYER_NOZZLE_COMMANDS',JSON.stringify({before:toolBefore.slice(0,10),after:toolAfter.slice(0,10)}));
    // Actual pinned WASM logs show generated M104 S235 → M104 S245 for
    // the initial layer, while the later steady M104 S215 is unchanged.
    // Match commands specifically: a different file hash or G-code comment
    // is NOT proof of a real tool-heater command.
    assert.match(toolBefore.join('\n'),/^M104 S235\b/m);
    assert.match(toolAfter.join('\n'),/^M104 S245\b/m);
    assert.match(toolBefore.join('\n'),/^M104 S215\b/m);
    assert.match(toolAfter.join('\n'),/^M104 S215\b/m);
    assert.notDeepEqual(toolAfter,toolBefore,'Initial layer nozzle temperature must change real M104/M109 commands (not just metadata)');
    console.log('PASS: initial-layer M104 S235 -> S245; later M104 S215 unchanged in real WASM G-code');
    // Require modal nozzle setpoints on actual tagged outer-wall extrusion
    // rather than heater commands appearing anywhere in the output. This
    // single-extruder fixture uses unaddressed M104/M109 (pinned
    // GCodeWriter.cpp); do not infer temperatures for other tool contexts.
    const nozzleWallWitness = (code, initial, label) => {
      const layers = parseGcodeToolpaths(code).layers.map(layer => ({
        z: layer.z,
        walls: layer.segments.filter(s => s.extrusion === true && s.feature === 'outer wall'),
      })).filter(layer => layer.walls.length > 0);
      assert.ok(layers.length >= 2, label + ': need at least two outer-wall layers');
      assert.equal(layers[0].z, 0.2, label + ': first model wall must be on the initial layer');
      const first = [...new Set(layers[0].walls.map(s => s.commandedNozzleTempC))];
      const later = [...new Set(layers.slice(1).flatMap(layer =>
        layer.walls.map(s => s.commandedNozzleTempC)))];
      assert.deepEqual(first, [initial], label + ': first wall nozzle setpoint');
      assert.deepEqual(later, [215], label + ': later wall nozzle setpoint');
      return {first, later, wallLayers: layers.length};
    };
    const nozzleBeforeWitness = nozzleWallWitness(warmerText, 235, 'baseline nozzle');
    const nozzleAfterWitness = nozzleWallWitness(warmerNozzleText, 245, 'warmer nozzle');
    assert.equal(nozzleBeforeWitness.wallLayers, nozzleAfterWitness.wallLayers,
      'Nozzle witness fixtures must have comparable wall-layer counts');
    console.log('PASS: real WASM preview outer-wall nozzle setpoints',
      JSON.stringify({before:nozzleBeforeWitness,after:nozzleAfterWitness}));

    // Exercise the unchanged, CI-fetched official Generic PLA chain through
    // the same isolated Prepare UI. Machine/process remain synthetic; this
    // is a restricted filament witness, not a real printer or desktop parity.
    if(process.env.PINNED_CR10_ENVELOPE_FIXTURE){
      const official=JSON.parse(await readFile('upstream-v250-filament-fixture.json','utf8'));
      assert.equal(official.upstream_commit,'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19');
      const {records}=extractVendorProfileRecords(official.vendor_index,official.files);
      assert.equal(records.length,3);
      const selected='Generic PLA @System';
      assert.ok(records.some(p=>p.type==='filament'&&p.name===selected));
      const profiles=[...rawOrca.filter(p=>p.type!=='filament'),...records];
      await prepare.locator('#lab-orca-profiles').setInputFiles({
        name:'pinned-pla-restricted.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify({profiles})),
      });
      await prepare.locator('#lab-orca-filament').fill(selected);
      await prepare.locator('#lab-orca-filament-variant').fill('');
      await prepare.locator('#lab-orca-plate').selectOption('hot');
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const s=document.querySelector('#lab-status')?.textContent||'';
        return s.startsWith('PASS:')||s.startsWith('FAILED');
      },null,{timeout:120000});
      const state=await prepare.locator('#lab-status').innerText();
      assert.ok(state.startsWith('PASS: 2 STL model(s)'),state);
      assert.match(state,/explicitly mapped hot bed 55/);
      assert.match(state,/native first-layer hot bed 55/);
      const gcode=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const layers=parseGcodeToolpaths(gcode).layers.map(layer=>({
        z:layer.z,walls:layer.segments.filter(s=>s.extrusion===true&&s.feature==='outer wall'),
      })).filter(layer=>layer.walls.length>0);
      assert.ok(layers.length>=2,'Pinned PLA requires substantive model wall layers');
      assert.equal(layers[0].z,0.2,'Pinned PLA witness initial wall Z');
      const summarize=ls=>({
        nozzle:[...new Set(ls.flatMap(l=>l.walls.map(s=>s.commandedNozzleTempC)))],
        bed:[...new Set(ls.flatMap(l=>l.walls.map(s=>s.commandedBedTempC)))],
        walls:ls.reduce((n,l)=>n+l.walls.length,0),
      });
      const first=summarize(layers.slice(0,1)),later=summarize(layers.slice(1));
      for(const phase of [first,later]){
        assert.deepEqual(phase.nozzle,[220],'Pinned PLA nozzle setpoint');
        assert.deepEqual(phase.bed,[55],'Pinned PLA selected hot bed setpoint');
      }
      console.log('PASS: source-pinned Generic PLA actual WASM outer-wall temperature witness',
        JSON.stringify({upstream:official.upstream_commit,plate:'hot',first,later,wallLayers:layers.length}));
      // Real three-source selection through the same restricted Prepare input.
      // Keep the CI-fetched originals untouched and never export raw G-code.
      const cr10=JSON.parse(await readFile(process.env.PINNED_CR10_ENVELOPE_FIXTURE,'utf8'));
      assert.equal(cr10.upstream_commit,official.upstream_commit);
      const realSelection={machine:'Creality CR-10 0.4 nozzle',filament:selected,
        process:'0.20mm Standard @Creality CR-10 0.4 nozzle'};
      const realSources={filament:{index:official.vendor_index,files:official.files}};
      for(const type of ['machine','process'])realSources[type]={index:cr10.vendor_index,
        files:Object.fromEntries(Object.entries(cr10.files).filter(([,record])=>record.type===type))};
      for(const type of ['machine','filament','process'])assert.equal(Object.keys(realSources[type].files).length,3);
      const realBytes=Buffer.from(JSON.stringify({sources:realSources,selection:realSelection}));
      assert.ok(realBytes.length<=512*1024);
      await prepare.locator('#lab-orca-profiles').setInputFiles({
        name:'pinned-real-three-source.json',mimeType:'application/json',buffer:realBytes,
      });
      for(const type of ['machine','filament','process'])
        await prepare.locator('#lab-orca-'+type).fill(realSelection[type]);
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const s=document.querySelector('#lab-status')?.textContent||'';
        return s.startsWith('PASS:')||s.startsWith('FAILED');
      },null,{timeout:120000});
      const realState=await prepare.locator('#lab-status').innerText();
      assert.ok(realState.startsWith('PASS: 2 STL model(s)'),realState);
      const excluded=Number(realState.match(/(\d+) unsupported keys excluded/)?.[1]);
      assert.ok(Number.isInteger(excluded)&&excluded>0,'Restricted slice must disclose excluded settings');
      assert.match(realState,/explicitly mapped hot bed 55/);
      const realGcode=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      assert.ok(realGcode.length>1000&&realGcode.length<20_000_000,'Bounded real profile G-code required');
      const realWalls=parseGcodeToolpaths(realGcode).layers.map(layer=>({
        z:layer.z,walls:layer.segments.filter(s=>s.extrusion===true&&s.feature==='outer wall'),
      })).filter(layer=>layer.walls.length>0);
      assert.ok(realWalls.length>=3,'Pinned Standard requires at least three deposited wall layers');
      assert.ok(Math.abs(realWalls[0].z-0.2)<0.001,'Pinned Standard first-layer Z');
      for(let i=1;i<realWalls.length;i++)
        assert.ok(Math.abs(realWalls[i].z-realWalls[i-1].z-0.2)<0.001,'Pinned Standard deposited wall Z step');
      const realFirst=summarize(realWalls.slice(0,1)),realLater=summarize(realWalls.slice(1));
      for(const phase of [realFirst,realLater]){
        assert.deepEqual(phase.nozzle,[220],'Pinned real three-source nozzle setpoint');
        assert.deepEqual(phase.bed,[55],'Pinned real three-source hot bed setpoint');
      }
      // Both source cubes are 20 mm tall and separated by native X=165
      // in this fixed Prepare fixture (same split as the area witness).
      // A combined layer census can pass if the engine drops one object.
      // Require positive-E planar XY outer-wall strokes in each region on
      // every expected layer, and reject strokes crossing the empty gap.
      assert.equal(realWalls.length,100,'Both fixture cubes are 20 mm tall at 0.2 mm');
      const regionCounts={left:0,right:0};
      // Independent size/traversal witness: four repeated strokes or a
      // collapsed contour can otherwise satisfy the regional stroke census.
      // The original fixture uses 20 mm cubes (one was edited to scale 1.2).
      // Broad bounds allow either retained or restored XY scale and normal
      // wall inset; this does not assert exact desktop placement or bead width.
      const extentSummary=Object.fromEntries(['left','right'].map(side=>[side,
        {minSpanX:Infinity,maxSpanX:0,minSpanY:Infinity,maxSpanY:0,xyMm:0,commandedEMm:0}]));
      for(const layer of realWalls){
        const counts={left:0,right:0};
        const extents=Object.fromEntries(['left','right'].map(side=>[side,
          {minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity,dx:0,dy:0,xyMm:0,e:0}]));
        for(const s of layer.walls){
          assert.ok([s.x1,s.y1,s.x2,s.y2,s.z1,s.z2].every(Number.isFinite),
            'Require finite wall coordinates');
          assert.ok(Math.abs(s.z1-s.z2)<0.001,'Require planar outer-wall strokes');
          if(Math.hypot(s.x2-s.x1,s.y2-s.y1)<0.001)continue;
          assert.equal(s.sourceMotion,'G1','Cube outer walls must be linear');
          assert.ok(Number.isFinite(s.commandedPositiveEMm)&&s.commandedPositiveEMm>0,
            'Require positive commanded filament E');
          const left=Math.max(s.x1,s.x2)<165;
          const right=Math.min(s.x1,s.x2)>165;
          assert.ok(left||right,'Wall crosses the fixture separation plane');
          const side=left?'left':'right';
          counts[side]++;
          const b=extents[side];
          b.minX=Math.min(b.minX,s.x1,s.x2); b.maxX=Math.max(b.maxX,s.x1,s.x2);
          b.minY=Math.min(b.minY,s.y1,s.y2); b.maxY=Math.max(b.maxY,s.y1,s.y2);
          const dx=Math.abs(s.x2-s.x1),dy=Math.abs(s.y2-s.y1);
          b.dx+=dx; b.dy+=dy; b.xyMm+=Math.hypot(dx,dy); b.e+=s.commandedPositiveEMm;
          assert.ok(Math.min(dx,dy)<0.05,'Fixed axis-aligned cube wall must not traverse diagonally');
        }
        assert.ok(counts.left>=4&&counts.right>=4,
          'Both separated cube walls required at Z='+layer.z);
        for(const side of ['left','right']){
          const b=extents[side],w=b.maxX-b.minX,h=b.maxY-b.minY;
          assert.ok(w>=18.5&&w<=25.5&&h>=18.5&&h<=25.5,
            'Unexpected cube wall span at '+side+' Z='+layer.z+': '+w+' x '+h);
          // A rectangular perimeter traverses each axis twice. Allow up to
          // 1 mm of seam gap and rounding, but reject repeated/missing sides.
          assert.ok(Math.abs(b.dx-2*w)<=1&&Math.abs(b.dy-2*h)<=1,
            'Incomplete or repeated cube perimeter at '+side+' Z='+layer.z);
          const q=extentSummary[side];
          q.minSpanX=Math.min(q.minSpanX,w); q.maxSpanX=Math.max(q.maxSpanX,w);
          q.minSpanY=Math.min(q.minSpanY,h); q.maxSpanY=Math.max(q.maxSpanY,h);
          q.xyMm+=b.xyMm; q.commandedEMm+=b.e;
        }
        regionCounts.left+=counts.left;
        regionCounts.right+=counts.right;
      }
      console.log('PASS: pinned real three-source independent two-region wall witness',
        JSON.stringify({wallLayers:realWalls.length,regionCounts,splitXmm:165,
          full_profile_parity:false,usable_for_printing:false}));
      console.log('PASS: pinned real three-source per-layer cube extent and traversal witness',
        JSON.stringify({wallLayers:realWalls.length,regions:extentSummary,
          full_profile_parity:false,usable_for_printing:false}));
      console.log('PASS: pinned real three-source restricted Prepare WASM deposition witness',
        JSON.stringify({upstream:official.upstream_commit,excluded,first:realFirst,later:realLater,
          wallLayers:realWalls.length,layerHeightMm:0.2,full_profile_parity:false,usable_for_printing:false}));
      await prepare.locator('#lab-orca-machine').fill('TestPrinter 0.4 nozzle');
      await prepare.locator('#lab-orca-process').fill('0.16 Fine @TestPrinter');
      await uploadRawOrca();
      await prepare.locator('#lab-orca-filament').fill('Generic PLA @TestPrinter');
    }else console.log('SKIP: pinned PLA wall witness (local CI source fixtures not supplied)');

    // Verify actual numeric extrusion instead of merely a changed config
    // footer/header or SHA. This controlled two-STL print differs ONLY in the
    // single-extruder inherited native filament_flow_ratio (0.80 -> 1.20).
    const sliceWithFlowRatio=async ratio=>{
      rawOrca[2].filament_flow_ratio=[ratio];
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const text=document.querySelector('#lab-status')?.textContent||'';
        return text.startsWith('PASS:')||text.startsWith('FAILED');
      },null,{timeout:120000});
      const state=await prepare.locator('#lab-status').innerText();
      assert.ok(state.startsWith('PASS: 2 STL model(s)'),state);
      return prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    };
    const lowFlowText=await sliceWithFlowRatio('0.80');
    const highFlowText=await sliceWithFlowRatio('1.20');
    // Select XY extrusion motions, not M104/M140 commands, header metadata,
    // pure E retracts or travel-only moves.
    const extrusionValues=text=>text.split(/\r?\n/).map(line=>{
      const code=line.split(';')[0].trim();
      if(!/^G1\s/i.test(code)||!/\b[XY]-?\d/.test(code))return null;
      const match=code.match(/(?:^|\s)E(-?\d+(?:\.\d+)?)/i);
      return match?Number(match[1]):null;
    }).filter(n=>n!==null&&Number.isFinite(n));
    const lowE=extrusionValues(lowFlowText).slice(0,120);
    const highE=extrusionValues(highFlowText).slice(0,120);
    console.log('FLOW_RATIO_EXTRUSION_SAMPLES',JSON.stringify({
      lowCount:lowE.length,highCount:highE.length,low:lowE.slice(0,8),high:highE.slice(0,8)
    }));
    assert.ok(lowE.length>=30,'Expected genuine XY extrusion movements for flow check');
    assert.equal(lowE.length,highE.length,'Same print should retain comparable XY extrusion movements');
    const changed=lowE.filter((value,i)=>Math.abs(value-highE[i])>0.00001).length;
    assert.ok(changed>=10,'Actual numeric E extrusion values must respond to native flow ratio; G-code metadata alone is insufficient');
    console.log('PASS: native filament_flow_ratio 0.80 -> 1.20 changes '+changed+' real XY G1 E extrusion numbers');

    // Pinned GCode.cpp computes E/mm from geometric volume times the
    // filament flow ratio divided by the bare filament cross-section.
    // Reuse both slices and measure modal positive-E per deposited XY mm
    // by wall phase, rather than comparing arbitrary absolute E words.
    const wallFlowWitness = code => {
      const parsed = parseGcodeToolpaths(code);
      assert.equal(parsed.skippedMalformedMotion,0);
      assert.equal(parsed.skippedArcs,0);
      const phases = {first:{strokes:0,xy_mm:0,e_mm:0},later:{strokes:0,xy_mm:0,e_mm:0}};
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(s.feature!=='outer wall'||!s.extrusion)continue;
        assert.equal(s.sourceMotion,'G1');
        assert.ok([s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
        assert.ok(s.commandedPositiveEMm>0);
        const xy=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(Math.abs(s.z2-s.z1)>0.0005||xy<0.001)continue;
        const phase=phases[Math.abs(layer.z-0.2)<0.0005?'first':'later'];
        phase.strokes++;phase.xy_mm+=xy;phase.e_mm+=s.commandedPositiveEMm;
      }
      for(const v of Object.values(phases)){
        assert.ok(v.strokes>=8&&v.xy_mm>0&&v.e_mm>0,'Need substantive tagged wall deposition in both phases');
        v.e_per_xy_mm=v.e_mm/v.xy_mm;
      }
      return phases;
    };
    const wallFlowLow=wallFlowWitness(lowFlowText),wallFlowHigh=wallFlowWitness(highFlowText);
    const wallFlowReport={low:wallFlowLow,high:wallFlowHigh,expected_ratio:1.5,
      observed_ratios:Object.fromEntries(Object.keys(wallFlowLow).map(k=>
        [k,wallFlowHigh[k].e_per_xy_mm/wallFlowLow[k].e_per_xy_mm])),
      desktop_native_parity:false,printer_ready:false};
    await writeFile(parityDir+'/filament-flow-wall-ratio.json',JSON.stringify(wallFlowReport,null,2)+'\n');
    console.log('WASM_FILAMENT_WALL_FLOW '+JSON.stringify(wallFlowReport));
    for(const k of Object.keys(wallFlowLow)){
      assert.ok(Math.abs(wallFlowHigh[k].xy_mm/wallFlowLow[k].xy_mm-1)<0.005,
        k+' wall XY length must remain within 0.5%');
      assert.ok(Math.abs(wallFlowReport.observed_ratios[k]-1.5)<0.02,
        k+' wall modal positive E/XY must scale with filament flow ratio');
    }
    console.log('PASS: filament flow ratio 0.80 -> 1.20 scales actual first/later wall E per XY mm');

    // Native filament_diameter is a physical filament cross-section option.
    // Verify an actual difference in XY G1 E commands, not only config text
    // or a G-code hash, while the remaining test conditions stay fixed.
    rawOrca[2].filament_flow_ratio=['0.98'];
    const sliceWithDiameter=async diameter=>{
      rawOrca[2].filament_diameter=[diameter];
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      const state=await prepare.locator('#lab-status').innerText();
      assert.ok(state.startsWith('PASS: 2 STL model(s)'),state);
      return prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    };
    const smallDiameterText=await sliceWithDiameter('1.75');
    const largeDiameterText=await sliceWithDiameter('2.85');
    const smallDiameterE=extrusionValues(smallDiameterText).slice(0,120);
    const largeDiameterE=extrusionValues(largeDiameterText).slice(0,120);
    assert.ok(smallDiameterE.length>=30,'Filament diameter probe needs real XY E extrusion');
    assert.equal(smallDiameterE.length,largeDiameterE.length,
      'Diameter-only change should preserve comparable XY deposition commands');
    const diameterChanged=smallDiameterE.filter((v,i)=>Math.abs(v-largeDiameterE[i])>0.00001).length;
    assert.ok(diameterChanged>=10,
      'Native filament_diameter must affect actual XY G1 E, not only G-code metadata');
    console.log('PASS: filament_diameter 1.75 -> 2.85 alters '+diameterChanged+
      ' real XY E values in accepted Chrome WASM');
    // Pinned Extruder.hpp:76 defines the bare filament area as pi*d^2/4.
    // With geometry and flow multipliers fixed, commanded E per XY mm
    // scales inversely with that area, not inversely with diameter alone.
    const diameterSmall=wallFlowWitness(smallDiameterText);
    const diameterLarge=wallFlowWitness(largeDiameterText);
    const expectedDiameterRatio=(1.75/2.85)**2;
    const diameterReport={small_diameter_mm:1.75,large_diameter_mm:2.85,
      small:diameterSmall,large:diameterLarge,expected_large_to_small_ratio:expectedDiameterRatio,
      observed_ratios:Object.fromEntries(Object.keys(diameterSmall).map(k=>
        [k,diameterLarge[k].e_per_xy_mm/diameterSmall[k].e_per_xy_mm])),
      desktop_native_parity:false,printer_ready:false};
    await writeFile(parityDir+'/filament-diameter-wall-ratio.json',JSON.stringify(diameterReport,null,2)+'\n');
    console.log('WASM_FILAMENT_DIAMETER_WALL_FLOW '+JSON.stringify(diameterReport));
    for(const k of Object.keys(diameterSmall)){
      assert.equal(diameterLarge[k].strokes,diameterSmall[k].strokes,
        k+' wall stroke count must remain unchanged for diameter-only fixture');
      assert.ok(Math.abs(diameterLarge[k].xy_mm/diameterSmall[k].xy_mm-1)<0.005,
        k+' wall XY length must remain within 0.5%');
      assert.ok(Math.abs(diameterReport.observed_ratios[k]/expectedDiameterRatio-1)<0.01,
        k+' wall modal positive E/XY must scale inversely with filament area (1% relative tolerance)');
    }
    console.log('PASS: filament diameter 1.75 -> 2.85 scales actual first/later wall E per XY mm by inverse area');
    rawOrca[2].filament_diameter=['1.75'];

    // The official v2.5.0 Generic PLA multi-value max flow setting uses
    // extruder VARIANTS, not multiple filament slots. Test the actual WASM
    // G-code F feedrate, not the config trailer/hash or a fake session.
    rawOrca[3].filament_extruder_variant=[
      'Direct Drive Standard','Direct Drive High Flow','Direct Drive Extra High Flow',
      'Bowden Standard','Bowden High Flow','Bowden Extra High Flow',
    ];
    // Use two far-apart, bounded diagnostic caps to expose a real slowdown.
    rawOrca[3].filament_max_volumetric_speed=['0.7','40','40','0.7','40','40'];
    rawOrca[2].filament_flow_ratio=['0.98'];
    await uploadRawOrca();
    const sliceWithVariant=async variant=>{
      await prepare.locator('#lab-orca-filament-variant').fill(variant);
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const s=document.querySelector('#lab-status')?.textContent||'';
        return s.startsWith('PASS:')||s.startsWith('FAILED');
      },null,{timeout:120000});
      const state=await prepare.locator('#lab-status').innerText();
      assert.ok(state.startsWith('PASS: 2 STL model(s)'),state);
      return prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
    };
    const limitedText=await sliceWithVariant('Direct Drive Standard');
    const fastText=await sliceWithVariant('Direct Drive High Flow');
    // Track modal F of XY+E moves; Orca often sets F on only the first move
    // of a path. Exclude travel-only and pure E retract commands.
    const extrusionFeeds=text=>{
      let feed=NaN;
      const rates=[];
      for(const line of text.split(/\r?\n/)){
        const code=line.split(';')[0].trim();
        if(!/^G1(?:\s|$)/i.test(code))continue;
        const f=code.match(/(?:^|\s)F(\d+(?:\.\d+)?)/i);
        if(f)feed=Number(f[1]);
        if(/(?:^|\s)E-?\d/.test(code)&&/(?:^|\s)[XY]-?\d/.test(code)&&Number.isFinite(feed))
          rates.push(feed);
      }
      return rates;
    };
    const slow=extrusionFeeds(limitedText),quick=extrusionFeeds(fastText);
    const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
    console.log('MAX_VOLUMETRIC_SPEED_FEEDS',JSON.stringify({
      slowCount:slow.length,quickCount:quick.length,
      slowMedian:median(slow),quickMedian:median(quick),
      slowMax:Math.max(...slow),quickMax:Math.max(...quick),
      slowSample:slow.slice(0,8),quickSample:quick.slice(0,8)
    }));
    assert.ok(slow.length>=20&&quick.length>=20,'Missing real extrusion feedrates');
    assert.ok(median(slow)<median(quick),
      'Selected native volumetric cap must change actual XY extrusion F rate, not merely metadata');
    console.log('PASS: explicit extruder-variant 0.7 vs 40 mm3/s changes median native G1 extrusion feedrate');

    // Pinned GCode.cpp:9647–9649 caps speed by effective mm3_per_mm.
    // For this single-filament, linear-E fixture, reconstruct nominal
    // commanded volume per second from modal positive E, XY length and F.
    const wallCapWitness=code=>{
      const parsed=parseGcodeToolpaths(code,{assumedLinearFilamentDiameterMm:1.75});
      assert.equal(parsed.flowEstimateEnabled,true,'Require linear-E flow estimation');
      assert.equal(parsed.skippedMalformedMotion,0);
      assert.equal(parsed.skippedArcs,0);
      const phases={first:{strokes:0,xy_mm:0,min:Infinity,max:0},later:{strokes:0,xy_mm:0,min:Infinity,max:0}};
      for(const layer of parsed.layers)for(const s of layer.segments){
        if(s.feature!=='outer wall'||!s.extrusion)continue;
        assert.equal(s.sourceMotion,'G1');
        const xy=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        assert.ok(Number.isFinite(xy)&&xy>=0.001&&Math.abs(s.z2-s.z1)<=0.0005,
          'Expected planar nonzero wall strokes in the cap fixture');
        const q=s.estimatedCommandedFlowMm3S;
        assert.ok(Number.isFinite(q)&&q>0,'Every wall stroke needs a known positive nominal flow');
        const p=phases[Math.abs(layer.z-0.2)<0.0005?'first':'later'];
        p.strokes++;p.xy_mm+=xy;p.min=Math.min(p.min,q);p.max=Math.max(p.max,q);
      }
      for(const p of Object.values(phases))
        assert.ok(p.strokes>=8&&p.xy_mm>0,'Need substantive walls in both phases');
      return phases;
    };
    const capReport={diameter_mm:1.75,limited_cap_mm3_s:0.7,fast_cap_mm3_s:40,
      limited:wallCapWitness(limitedText),fast:wallCapWitness(fastText),
      tolerance_mm3_s:0.01,desktop_native_parity:false,printer_ready:false};
    await writeFile(parityDir+'/filament-volumetric-cap-wall.json',JSON.stringify(capReport,null,2)+'\n');
    console.log('WASM_FILAMENT_VOLUMETRIC_CAP_WALL '+JSON.stringify(capReport));
    for(const k of Object.keys(capReport.limited)){
      const low=capReport.limited[k],high=capReport.fast[k];
      assert.equal(low.strokes,high.strokes,k+' cap-only wall stroke count');
      assert.ok(Math.abs(low.xy_mm/high.xy_mm-1)<0.005,k+' cap-only XY length');
      assert.ok(low.max<=0.71,k+' limited wall nominal flow must respect 0.7 mm3/s with 0.01 rounding allowance');
      assert.ok(high.max<=40.01,k+' high-cap wall nominal flow must respect 40 mm3/s');
      assert.ok(high.max>0.8,k+' high-cap control must demonstrably exceed the lower cap');
    }
    console.log('PASS: selected volumetric cap bounds actual first/later wall nominal commanded flow');


    // Native GCodeWriter emits pure-E G1 retract/unretract with speeds
    // multiplied by 60. Compare paired travel events, never profile comments.
    const retractionPairs=code=>{
      let mode=null,e=0,feed=NaN,deposited=false,pending=null;
      const pairs=[];
      for(const line of code.split(/\r?\n/)){
        const words=line.split(';')[0].trim().split(/\s+/);
        const cmd=words[0].toUpperCase();
        const args=Object.fromEntries(words.slice(1)
          .filter(w=>/^[XYZEF][+-]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(w))
          .map(w=>[w[0].toUpperCase(),Number(w.slice(1))]));
        if(cmd==='M82'||cmd==='M83'){mode=cmd;continue;}
        if(cmd==='G92'){if(Object.hasOwn(args,'E'))e=args.E;continue;}
        if(!['G0','G1','G2','G3'].includes(cmd))continue;
        if(Object.hasOwn(args,'F'))feed=args.F;
        const xy=Object.hasOwn(args,'X')||Object.hasOwn(args,'Y');
        const spatial=xy||Object.hasOwn(args,'Z');
        if(!Object.hasOwn(args,'E')){
          if(xy&&pending)pending.travel=true;
          continue;
        }
        if(mode===null)continue;
        const delta=mode==='M83'?args.E:args.E-e;
        e=mode==='M83'?e+delta:args.E;
        if(xy&&delta>0.00001){deposited=true;pending=null;continue;}
        if(spatial||cmd!=='G1'||!deposited||!Number.isFinite(feed)){
          pending=null;continue;
        }
        if(delta< -0.00001)pending={length:-delta,retractFeed:feed,travel:false};
        else if(delta>0.00001){
          if(pending?.travel)pairs.push({length:pending.length,
            retractFeed:pending.retractFeed,recovery:delta,recoveryFeed:feed});
          pending=null;
        }
      }
      return pairs;
    };
    for(const fixture of [
      'M83\nG1 X1 E0.1\nG1 E-0.8 F2400\nG1 X5\nG1 E0.8 F1800',
      'M82\nG92 E10\nG1 X1 E10.1\nG1 E9.3 F2400\nG1 X5\nG1 E10.1 F1800',
    ]){
      const pairs=retractionPairs(fixture);
      assert.equal(pairs.length,1);
      assert.ok(Math.abs(pairs[0].length-0.8)<0.00001&&
        Math.abs(pairs[0].recovery-0.8)<0.00001);
      assert.equal(pairs[0].retractFeed,2400);
      assert.equal(pairs[0].recoveryFeed,1800);
    }
    assert.equal(retractionPairs('M83\nG1 X1 E0.1\nG1 E-0.8 F2400\nG1 E0.8 F1800').length,0);
    assert.equal(retractionPairs('M83\nG1 X1 E0.1\nG1 X2 E-0.8 F2400\nG1 X5\nG1 E0.8 F1800').length,0);
    const retractionCases=[
      {length:0.8,retract:40,recovery:40},
      {length:1.6,retract:40,recovery:40},
      {length:0.8,retract:25,recovery:40},
      {length:0.8,retract:40,recovery:30},
      {length:0.8,retract:25,recovery:0},
    ];
    // Keep the same two-STL scene, temperatures, process and variant.
    // Parent vectors and child scalars exercise the newly added wire adapter.
    const retractionReport=[];
    for(const test of retractionCases){
      Object.assign(rawOrca[0],{retraction_length:['5'],retraction_speed:['60'],deretraction_speed:['60']});
      Object.assign(rawOrca[1],{retraction_length:String(test.length),
        retraction_speed:String(test.retract),deretraction_speed:String(test.recovery)});
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=retractionPairs(code);
      const matched=pairs.filter(p=>Math.abs(p.length-test.length)<0.001&&
        Math.abs(p.recovery-test.length)<0.001&&
        Math.abs(p.retractFeed-test.retract*60)<0.01&&
        Math.abs(p.recoveryFeed-(test.recovery||test.retract)*60)<0.01);
      retractionReport.push({...test,pairs:pairs.length,matched:matched.length,
        sample:pairs.slice(0,5)});
      console.log('MACHINE_RETRACTION_MOTION '+JSON.stringify(retractionReport.at(-1)));
      // Use the already proven Prepare two-STL retraction fixture, rather than
      // the direct session.init relative-E envelope fixture (which produced no
      // observed negative E twice). Compare the first positive-length control.
      // retractionPairs tracks M82/M83 and G92; a negative literal E is not
      // necessary for a real retraction in absolute mode.
      if(test===retractionCases[0]){
        assert.ok(!Object.hasOwn(rawOrca[1],'use_firmware_retraction'));
        rawOrca[1].use_firmware_retraction='0';
        let offCode;
        try {
          await uploadRawOrca();
          await prepare.locator('#lab-slice').click();
          await prepare.waitForFunction(()=>{
            const status=document.querySelector('#lab-status')?.textContent||'';
            return status.startsWith('PASS:')||status.startsWith('FAILED');
          },null,{timeout:120000});
          assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
          offCode=await prepare.locator('#lab-download').evaluate(async link=>
            await(await fetch(link.href)).text());
        } finally {delete rawOrca[1].use_firmware_retraction;}
        const executable=gcode=>gcode.split(/\r?\n/).map(line=>line.split(';')[0].trim()).filter(Boolean);
        const a=executable(code),b=executable(offCode),offPairs=retractionPairs(offCode);
        const firmwareCount=commands=>commands.filter(line=>/^G(?:10|11|22|23)(?:\s|$)/i.test(line)).length;
        const offReport={fixture:'verified Prepare two-STL travel retraction fixture',
          command_count:a.length,explicit_command_count:b.length,
          same_commands:a.length===b.length&&a.every((line,i)=>line===b[i]),
          omitted_pairs:pairs.length,explicit_pairs:offPairs.length,
          omitted_matched:matched.length,
          omitted_firmware_retract_commands:firmwareCount(a),explicit_firmware_retract_commands:firmwareCount(b),
          native_parity_verified:false,relative_e_combination_verified:false,usable_for_printing:false};
        await writeFile(parityDir+'/machine-firmware-retraction-off-witness.json',JSON.stringify(offReport,null,2)+'\n');
        console.log('WASM_MACHINE_FIRMWARE_RETRACTION_OFF_WITNESS '+JSON.stringify(offReport));
        assert.ok(offReport.same_commands,'Explicit firmware retraction OFF changed ordered commands');
        assert.ok(pairs.length>=10,'Expected at least ten actual paired travel retractions');
        assert.equal(matched.length,pairs.length,'Baseline retract/recovery length and feed must match');
        assert.deepEqual(offPairs,pairs,'Explicit OFF changed actual paired E-axis retractions');
        assert.equal(offReport.omitted_firmware_retract_commands,0);
        assert.equal(offReport.explicit_firmware_retract_commands,0);
        console.log('PASS: explicit pinned firmware retraction OFF retains actual Prepare E-axis travel retractions');
        // Use the proven Prepare travel fixture with the source-pinned
        // legacy Marlin envelope; vary only firmware retraction OFF.
        if(process.env.PINNED_CR10_ENVELOPE_FIXTURE){
          const fixture=JSON.parse(await readFile(process.env.PINNED_CR10_ENVELOPE_FIXTURE,'utf8'));
          assert.equal(fixture.upstream_commit,'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19');
          const {records}=extractVendorProfileRecords(fixture.vendor_index,fixture.files);
          const chain=['fdm_machine_common','fdm_creality_common','Creality CR-10 0.4 nozzle']
            .map(name=>records.find(p=>p.name===name));
          assert.ok(chain.every(Boolean));
          assert.equal(chain[1].inherits,chain[0].name);
          assert.equal(chain[2].inherits,chain[1].name);
          const source=Object.assign({},...chain);
          const keys=['gcode_flavor','emit_machine_limits_to_gcode','use_relative_e_distances','before_layer_change_gcode',
            'machine_max_acceleration_extruding','machine_max_acceleration_travel','machine_max_acceleration_retracting',
            ...['acceleration','speed','jerk'].flatMap(kind=>['x','y','z','e'].map(axis=>'machine_max_'+kind+'_'+axis))];
          assert.equal(source.use_relative_e_distances,'1');
          assert.equal(source.before_layer_change_gcode,';BEFORE_LAYER_CHANGE\n;[layer_z]\nG92 E0\n');
          assert.equal(source.use_firmware_retraction,'0');
          const child=rawOrca[1],snapshot={...child};
          const sliceRelative=async()=>{
            await uploadRawOrca();
            await prepare.locator('#lab-slice').click();
            await prepare.waitForFunction(()=>{
              const status=document.querySelector('#lab-status')?.textContent||'';
              return status.startsWith('PASS:')||status.startsWith('FAILED');
            },null,{timeout:120000});
            assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
            return prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
          };
          let relativeOmitted,relativeOff;
          try {
            for(const key of keys){
              assert.ok(Object.hasOwn(source,key),'Missing pinned relative E envelope key '+key);
              child[key]=source[key];
            }
            relativeOmitted=await sliceRelative();
            child.use_firmware_retraction=source.use_firmware_retraction;
            relativeOff=await sliceRelative();
          } finally {
            for(const key of [...keys,'use_firmware_retraction'])delete child[key];
            Object.assign(child,snapshot);
          }
          const inspect=code=>{
            const cmds=executable(code),lines=code.split(/\r?\n/).map(l=>l.trim());
            const modes=cmds.filter(l=>/^M8[23](?:\s|$)/i.test(l));
            const markers=lines.flatMap((l,i)=>l===';BEFORE_LAYER_CHANGE'?[i]:[]);
            const resets=markers.filter(i=>/^;\s*[-+]?\d+(?:\.\d+)?$/.test(lines[i+1]??'')&&lines[i+2]==='G92 E0').length;
            const actualPairs=retractionPairs(code);
            const matching=actualPairs.filter(p=>Math.abs(p.length-test.length)<0.001&&
              Math.abs(p.recovery-test.length)<0.001&&Math.abs(p.retractFeed-test.retract*60)<0.01&&
              Math.abs(p.recoveryFeed-test.recovery*60)<0.01);
            return {cmds,actualPairs,report:{command_count:cmds.length,modes,markers:markers.length,
              exact_layer_resets:resets,pairs:actualPairs.length,matched_pairs:matching.length,
              firmware_retract_commands:firmwareCount(cmds)}};
          };
          const relA=inspect(relativeOmitted),relB=inspect(relativeOff);
          const relativeOffReport={fixture:'Prepare two-STL with source-pinned legacy Marlin envelope and layer reset',
            omission:relA.report,explicit_off:relB.report,
            same_commands:relA.cmds.length===relB.cmds.length&&relA.cmds.every((l,i)=>l===relB.cmds[i]),
            native_parity_verified:false,usable_for_printing:false};
          await writeFile(parityDir+'/machine-relative-e-firmware-off-witness.json',JSON.stringify(relativeOffReport,null,2)+'\n');
          console.log('WASM_MACHINE_RELATIVE_E_FIRMWARE_OFF_WITNESS '+JSON.stringify(relativeOffReport));
          for(const {report} of [relA,relB]){
            assert.ok(report.modes.length>0&&report.modes.every(m=>/^M83(?:\s|$)/i.test(m)),'Require actual relative E mode');
            assert.ok(report.markers>1&&report.exact_layer_resets===report.markers,'Require expanded pinned layer resets');
            assert.ok(report.pairs>=10,'Require nonzero real relative E travel retractions');
            assert.equal(report.matched_pairs,report.pairs,'Require matching relative E retract and recovery distances and feeds');
            assert.equal(report.firmware_retract_commands,0);
          }
          assert.ok(relativeOffReport.same_commands,'Explicit firmware OFF changed relative E ordered commands');
          assert.deepEqual(relA.actualPairs,relB.actualPairs,'Explicit firmware OFF changed relative E travel retraction pairs');
          console.log('PASS: relative E with fixed layer reset and explicit firmware retraction OFF retains actual Prepare travel retractions');
        }else console.log('SKIP: relative E firmware OFF combination (pinned fixture not supplied)');

      }
    }
    await writeFile(parityDir+'/machine-retraction-motion.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:retractionReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of retractionReport){
      assert.ok(test.pairs>=10,'Expected actual paired pure-E travel retractions: '+JSON.stringify(test));
      assert.equal(test.matched,test.pairs,'Retraction length and both feedrates must match: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed'])delete record[key];
    console.log('PASS: real machine retraction length, independent speeds and zero-speed fallback');

    // Same fixture and witness; distinguish native filament override from
    // machine baseline and explicitly clear inherited numeric overrides.
    const filamentRetractKeys=["filament_retraction_length","filament_retraction_speed","filament_deretraction_speed"];
    const filamentRetractCases=[
      {name:"absent",parent:null,child:null,expected:[0.8,40,40]},
      {name:"inherited",parent:["1.6","25","30"],child:null,expected:[1.6,25,30]},
      {name:"explicit nil",parent:["1.6","25","30"],child:["nil","nil","nil"],expected:[0.8,40,40]},
      {name:"child zero recovery",parent:["1.6","25","30"],child:["1.2","20","0"],expected:[1.2,20,20]},
    ];
    const filamentRetractReport=[];
    Object.assign(rawOrca[1],{retraction_length:"0.8",retraction_speed:"40",deretraction_speed:"40"});
    for(const test of filamentRetractCases){
      for(const [record,values] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]])
        for(const [i,key] of filamentRetractKeys.entries()){
          delete record[key];
          if(values)record[key]=[values[i]];
        }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=retractionPairs(code);
      const [length,retract,recovery]=test.expected;
      const matched=pairs.filter(p=>Math.abs(p.length-length)<0.001&&
        Math.abs(p.recovery-length)<0.001&&
        Math.abs(p.retractFeed-retract*60)<0.01&&
        Math.abs(p.recoveryFeed-recovery*60)<0.01);
      filamentRetractReport.push({...test,pairs:pairs.length,matched:matched.length,sample:pairs.slice(0,5)});
      console.log('FILAMENT_RETRACTION_MOTION '+JSON.stringify(filamentRetractReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-retraction-motion.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:filamentRetractReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of filamentRetractReport){
      assert.ok(test.pairs>=10,'Expected actual filament override travel retractions: '+JSON.stringify(test));
      assert.equal(test.matched,test.pairs,'Filament override length and both feeds must match: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(2,4))
      for(const key of filamentRetractKeys)delete record[key];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed'])delete rawOrca[1][key];
    console.log('PASS: native filament retraction inheritance, explicit nil and child override motion');

    // Pinned GCode::needs_retraction rejects travel shorter than the
    // configured threshold. Compare two extreme bounded thresholds on
    // the identical fixture, keeping the verified retract length/speeds.
    // Layer changes and other retract causes may remain, so do not require
    // zero pairs at the high threshold.
    const thresholdReport=[];
    for(const threshold of [0,100]){
      Object.assign(rawOrca[0],{retraction_minimum_travel:['2']});
      Object.assign(rawOrca[1],{retraction_length:'0.8',
        retraction_speed:'40',deretraction_speed:'40',
        retraction_minimum_travel:String(threshold)});
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=retractionPairs(code);
      const matched=pairs.filter(p=>Math.abs(p.length-0.8)<0.001&&
        Math.abs(p.recovery-0.8)<0.001&&
        Math.abs(p.retractFeed-2400)<0.01&&Math.abs(p.recoveryFeed-2400)<0.01);
      thresholdReport.push({threshold,pairs:pairs.length,matched:matched.length});
      console.log('MACHINE_RETRACTION_TRAVEL_THRESHOLD '+JSON.stringify(thresholdReport.at(-1)));
    }
    await writeFile(parityDir+'/machine-retraction-travel-threshold.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:thresholdReport,desktop_native_parity:false,printer_ready:false},null,2));
    assert.ok(thresholdReport[0].pairs>=10,'Expected real low-threshold travel retractions');
    assert.ok(thresholdReport[1].pairs<thresholdReport[0].pairs,
      'Higher minimum travel must reduce paired travel retractions on this fixture');
    for(const test of thresholdReport)
      assert.equal(test.matched,test.pairs,'Remaining paired retracts must retain length and speeds');
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel'])delete record[key];
    console.log('PASS: minimum travel threshold changes real paired retraction count');

    // Cross-check the effective nullable filament threshold against the
    // machine-only controls above. Other retraction causes may remain.
    const filamentThresholdKey='filament_retraction_minimum_travel';
    const filamentThresholdCases=[
      {name:'absent',machine:0,parent:null,child:null,effective:0},
      {name:'inherited high',machine:0,parent:'100',child:null,effective:100},
      {name:'child nil clears high',machine:0,parent:'100',child:'nil',effective:0},
      {name:'explicit zero overrides high machine',machine:100,parent:'100',child:'0',effective:0},
    ];
    const filamentThresholdReport=[];
    for(const test of filamentThresholdCases){
      Object.assign(rawOrca[0],{retraction_minimum_travel:['2']});
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:String(test.machine)});
      for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        delete record[filamentThresholdKey];
        if(value!==null)record[filamentThresholdKey]=[value];
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=retractionPairs(code);
      const matched=pairs.filter(p=>Math.abs(p.length-0.8)<0.001&&
        Math.abs(p.recovery-0.8)<0.001&&
        Math.abs(p.retractFeed-2400)<0.01&&Math.abs(p.recoveryFeed-2400)<0.01);
      const control=thresholdReport.find(v=>v.threshold===test.effective);
      filamentThresholdReport.push({...test,pairs:pairs.length,matched:matched.length,controlPairs:control.pairs});
      console.log('FILAMENT_RETRACTION_TRAVEL_THRESHOLD '+JSON.stringify(filamentThresholdReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-retraction-travel-threshold.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:filamentThresholdReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of filamentThresholdReport){
      assert.equal(test.pairs,test.controlPairs,'Filament threshold must match machine-only control: '+JSON.stringify(test));
      assert.equal(test.matched,test.pairs,'Remaining paired retracts must retain length and feeds: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(2,4))delete record[filamentThresholdKey];
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel'])delete record[key];
    console.log('PASS: native nullable filament travel threshold matches low/high machine controls');

    // With wipe and Z-hop disabled, identify real deposition-height changes
    // bracketed by pure-E retract and recovery, not by profile or layer tags.
    const layerRetracts=code=>{
      let xyzMode=null,eMode=null,e=0,f=NaN,pos={X:NaN,Y:NaN,Z:NaN};
      let lastZ=NaN,trial=null;
      const changes=[],eps=0.00001;
      for(const line of code.split(/\r?\n/)){
        const words=line.split(';')[0].trim().split(/\s+/),cmd=words[0].toUpperCase();
        const args=Object.fromEntries(words.slice(1)
          .filter(w=>/^[XYZEF][+-]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(w))
          .map(w=>[w[0].toUpperCase(),Number(w.slice(1))]));
        if(cmd==='G90'||cmd==='G91'){xyzMode=cmd;continue;}
        if(cmd==='M82'||cmd==='M83'){eMode=cmd;continue;}
        if(cmd==='G28'||cmd==='G92'){
          if(cmd==='G28'||['X','Y','Z'].some(k=>Object.hasOwn(args,k))){
            trial=null;lastZ=NaN;
            for(const k of ['X','Y','Z'])if(cmd==='G28'||Object.hasOwn(args,k))
              pos[k]=cmd==='G28'?NaN:args[k];
          }
          if(cmd==='G92'&&Object.hasOwn(args,'E'))e=args.E;
          continue;
        }
        if(cmd==='G20'||cmd==='G93'||cmd==='G95'){trial=null;lastZ=NaN;continue;}
        if(!['G0','G1','G2','G3'].includes(cmd))continue;
        const prev={...pos};
        for(const k of ['X','Y','Z'])if(Object.hasOwn(args,k))
          pos[k]=xyzMode==='G90'?args[k]:xyzMode==='G91'?pos[k]+args[k]:NaN;
        if(Object.hasOwn(args,'F'))f=args.F;
        const xy=Math.hypot(pos.X-prev.X,pos.Y-prev.Y)>eps;
        const spatial=['X','Y','Z'].some(k=>Object.hasOwn(args,k));
        const de=Object.hasOwn(args,'E')?(eMode==='M83'?args.E:eMode==='M82'?args.E-e:NaN):0;
        if(Object.hasOwn(args,'E'))e=eMode==='M83'?e+de:args.E;
        if(!Number.isFinite(pos.Z)||!Number.isFinite(de)){trial=null;lastZ=NaN;continue;}
        if(xy&&de>eps){
          if(Number.isFinite(lastZ)&&pos.Z>lastZ+eps&&Math.abs(pos.Z-prev.Z)<eps)
            changes.push({from:lastZ,to:pos.Z,pair:trial?.recovered&&trial.rise?trial:null});
          lastZ=pos.Z;trial=null;continue;
        }
        if(!spatial&&cmd==='G1'&&de< -eps){
          trial=Number.isFinite(lastZ)&&Math.abs(pos.Z-lastZ)<eps&&Number.isFinite(f)?
            {length:-de,retractFeed:f,rise:false,recovered:false}:null;
          continue;
        }
        if(!trial)continue;
        if(de< -eps||pos.Z<lastZ-eps){trial=null;continue;}
        if(pos.Z>lastZ+eps&&de===0&&!trial.recovered)trial.rise=true;
        if(!spatial&&cmd==='G1'&&de>eps&&Number.isFinite(f)&&!trial.recovered){
          trial.recovered=true;trial.recovery=de;trial.recoveryFeed=f;
        }else if(de>eps)trial=null;
      }
      return changes;
    };
    const layerFixture='G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\n';
    for(const [tail,expected] of [
      ['G1 E-0.8 F2400\nG1 Z0.4\nG1 E0.8 F2400\nG1 X2 E0.1',1],
      ['G1 Z0.4\nG1 X2 E0.1',0],
      ['G1 E-0.8 F2400\nG1 Z0.4\nG1 X2 E0.1',0],
      ['G1 E-0.8 F2400\nG1 Z0.4\nG1 Z0.2\nG1 E0.8 F2400\nG1 X2 E0.1',0],
      ['G1 E-0.8 F2400\nG1 E0.8 F2400\nG1 Z0.4\nG1 X2 E0.1',0],
    ])assert.equal(layerRetracts(layerFixture+tail).filter(x=>x.pair).length,expected);
    const lcKey='retract_when_changing_layer',lfKey='filament_retract_when_changing_layer';
    const lcCases=[
      {name:'machine off',machine:'0',parent:null,child:null,effective:'0'},
      {name:'machine on',machine:'1',parent:null,child:null,effective:'1'},
      {name:'inherit on',machine:'0',parent:'1',child:null,effective:'1'},
      {name:'nil clears on',machine:'0',parent:'1',child:'nil',effective:'0'},
      {name:'explicit off',machine:'1',parent:'1',child:'0',effective:'0'},
      {name:'explicit on',machine:'0',parent:'0',child:'1',effective:'1'},
    ];
    const lcReport=[];
    for(const test of lcCases){
      rawOrca[0][lcKey]=['1'];
      Object.assign(rawOrca[1],{[lcKey]:test.machine,retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:'100',z_hop:'0',wipe:'0'});
      for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        delete record[lfKey];if(value!==null)record[lfKey]=[value];
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
      const changes=layerRetracts(code),pairs=changes.filter(x=>x.pair);
      const matched=pairs.filter(({pair:p})=>Math.abs(p.length-0.8)<0.001&&
        Math.abs(p.recovery-0.8)<0.001&&Math.abs(p.retractFeed-2400)<0.01&&Math.abs(p.recoveryFeed-2400)<0.01);
      lcReport.push({...test,changes:changes.length,pairs:pairs.length,matched:matched.length,sample:pairs.slice(0,3)});
      console.log('LAYER_CHANGE_RETRACTION '+JSON.stringify(lcReport.at(-1)));
    }
    await writeFile(parityDir+'/layer-change-retraction.json',JSON.stringify({
      fixture:'same two STL; high travel threshold, no wipe or Z-hop; isolated localhost',
      cases:lcReport,desktop_native_parity:false,printer_ready:false},null,2));
    assert.ok(lcReport[0].changes>=10,'Expected actual deposition-height changes');
    assert.ok(lcReport[1].pairs>=10&&lcReport[1].pairs>lcReport[0].pairs,'Machine layer toggle must increase actual paired layer retractions');
    for(const test of lcReport){
      const control=lcReport[Number(test.effective)];
      assert.equal(test.changes,control.changes,'Layer change count mismatch');
      assert.equal(test.pairs,control.pairs,'Effective layer-change toggle mismatch: '+JSON.stringify(test));
      assert.equal(test.matched,test.pairs,'Layer retract/recovery amount or feed mismatch');
    }
    delete rawOrca[0][lcKey];
    for(const key of [lcKey,'retraction_length','retraction_speed','deretraction_speed','retraction_minimum_travel','z_hop','wipe'])
      delete rawOrca[1][key];
    for(const record of rawOrca.slice(2,4))delete record[lfKey];
    console.log('PASS: actual layer-change retract pairs match machine controls and nullable filament override');
    
    // Reuse the actual deposition-height witness with high travel threshold
    // and no lift/wipe; separate recovery extra from the negative E amount.
    const extraKey='retract_restart_extra', extraFilament='filament_retract_restart_extra';
    const extraCases=[
      {name:'machine zero',machine:'0',parent:null,child:null,extra:0},
      {name:'machine positive',machine:'0.2',parent:null,child:null,extra:0.2},
      {name:'inherit filament',machine:'0.2',parent:'0.3',child:null,extra:0.3},
      {name:'nil clears',machine:'0.2',parent:'0.3',child:'nil',extra:0.2},
      {name:'explicit zero',machine:'0.2',parent:'0.3',child:'0',extra:0},
    ];
    const extraReport=[];
    for(const test of extraCases){
      rawOrca[0][extraKey]=['0.1'];
      Object.assign(rawOrca[1],{[extraKey]:test.machine,retract_when_changing_layer:'1',
        retraction_length:'0.8',retraction_speed:'40',deretraction_speed:'40',
        retraction_minimum_travel:'100',z_hop:'0',wipe:'0'});
      for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        delete record[extraFilament];if(value!==null)record[extraFilament]=[value];
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
      const changes=layerRetracts(code),pairs=changes.filter(x=>x.pair);
      const matched=pairs.filter(({pair:p})=>Math.abs(p.length-0.8)<0.001&&
        Math.abs(p.recovery-(0.8+test.extra))<0.001&&
        Math.abs(p.retractFeed-2400)<0.01&&Math.abs(p.recoveryFeed-2400)<0.01);
      extraReport.push({...test,changes:changes.length,pairs:pairs.length,matched:matched.length,sample:pairs.slice(0,3)});
      console.log('RETRACTION_RESTART_EXTRA '+JSON.stringify(extraReport.at(-1)));
    }
    await writeFile(parityDir+'/retraction-restart-extra.json',JSON.stringify({
      fixture:'same two STL; forced layer retraction; no wipe/lift; localhost only',
      cases:extraReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of extraReport){
      assert.equal(test.changes,lcReport[1].changes,'Deposition-height count must match prior control');
      assert.equal(test.pairs,lcReport[1].pairs,'All layer retraction pairs must be retained');
      assert.ok(test.pairs>=10,'Expected real retract/recovery pairs');
      assert.equal(test.matched,test.pairs,'Restart compensation must affect recovery only: '+JSON.stringify(test));
    }
    delete rawOrca[0][extraKey];
    for(const key of [extraKey,'retract_when_changing_layer','retraction_length','retraction_speed',
      'deretraction_speed','retraction_minimum_travel','z_hop','wipe'])delete rawOrca[1][key];
    for(const record of rawOrca.slice(2,4))delete record[extraFilament];
    console.log('PASS: actual restart compensation changes recovery E only, including filament inheritance and nil');




    // Measure a bounded same-layer retract/travel/recover witness using
    // actual modal XYZ and E motion, not comments or Z option echoes.
    // Preserve the height-only witness and optionally classify the ascending moves.
    // A full rising polygon must return to its XY start, remain continuous,
    // and wind counterclockwise; a straight slope or a backtrack is not a spiral.
    function isClosedLinearRise(moves){
      if(moves.length<8||moves.length>128||moves.some(m=>!m.linear))return false;
      const start=moves[0].from,end=moves.at(-1).to;
      const dist=(a,b)=>Math.hypot(a.X-b.X,a.Y-b.Y);
      const tol=0.003;
      if(!Number.isFinite(dist(start,end))||dist(start,end)>tol||end.Z<=start.Z)return false;
      let twiceArea=0;
      for(let i=0;i<moves.length;i++){
        const {from:a,to:b}=moves[i];
        if(!Number.isFinite(dist(a,b))||dist(a,b)<=0.00001||b.Z<=a.Z||
          (i&&(dist(moves[i-1].to,a)>tol||Math.abs(moves[i-1].to.Z-a.Z)>tol)))return false;
        twiceArea+=(a.X-start.X)*(b.Y-start.Y)-(a.Y-start.Y)*(b.X-start.X);
      }
      return twiceArea>0.00001;
    }
    const sameLayerHopWitness=function sameLayerHopWitness(code,details=false){
  let xyzMode=null,eMode=null,e=0,pos={X:NaN,Y:NaN,Z:NaN},lastZ=NaN,trial=null;
  const excursions=[];
  let plane=null;
  const eps=0.00001;
  for(const line of code.split(/\r?\n/)){
    const words=line.split(';')[0].trim().split(/\s+/), cmd=words[0].toUpperCase();
    const args=Object.fromEntries(words.slice(1)
      .filter(w=>/^[XYZEIJP][+-]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(w))
      .map(w=>[w[0].toUpperCase(),Number(w.slice(1))]));
    if(['G17','G18','G19'].includes(cmd)){plane=cmd;continue;}
    if(cmd==='G90'||cmd==='G91'){xyzMode=cmd;continue;}
    if(cmd==='M82'||cmd==='M83'){eMode=cmd;continue;}
    if(cmd==='G28'||cmd==='G92'){
      if(cmd==='G28'||['X','Y','Z'].some(k=>Object.hasOwn(args,k))){
        trial=null;lastZ=NaN;
        for(const k of ['X','Y','Z'])if(cmd==='G28'||Object.hasOwn(args,k))
          pos[k]=cmd==='G28'?NaN:args[k];
      }
      if(cmd==='G92'&&Object.hasOwn(args,'E'))e=args.E;
      continue;
    }
    if(!['G0','G1','G2','G3'].includes(cmd))continue;
    const prev={...pos};
    for(const k of ['X','Y','Z'])if(Object.hasOwn(args,k))
      pos[k]=xyzMode==='G90'?args[k]:xyzMode==='G91'?pos[k]+args[k]:NaN;
    const xy=Math.hypot(pos.X-prev.X,pos.Y-prev.Y)>eps;
    const spatial=['X','Y','Z'].some(k=>Object.hasOwn(args,k));
    let de=0;
    if(Object.hasOwn(args,'E')){
      de=eMode==='M83'?args.E:eMode==='M82'?args.E-e:NaN;
      e=eMode==='M83'?e+de:args.E;
    }
    if(xy&&de>eps){
      if(trial?.recovered&&trial.travel&&Number.isFinite(pos.Z)&&
        Math.abs(pos.Z-trial.base)<eps&&Math.abs(prev.Z-pos.Z)<eps)
        excursions.push(details?{base:trial.base,height:trial.peak-trial.base,vertical:trial.vertical,
          slopes:trial.slopes,otherRise:trial.otherRise,
          spiralArcs:trial.spiralArcs,spiralLinear:isClosedLinearRise(trial.risingMoves)}:trial.peak-trial.base);
      trial=null;
      lastZ=Number.isFinite(pos.Z)&&Math.abs(prev.Z-pos.Z)<eps?pos.Z:NaN;
      continue;
    }
    if(!Number.isFinite(pos.Z)||!Number.isFinite(de)){trial=null;lastZ=NaN;continue;}
    if(!spatial&&cmd==='G1'&&de< -eps){
      trial=Number.isFinite(lastZ)&&Math.abs(pos.Z-lastZ)<eps?
        {base:lastZ,peak:lastZ,length:-de,travel:false,recovered:false,
          vertical:0,slopes:[],otherRise:0,spiralArcs:0,risingMoves:[]}:null;
      continue;
    }
    if(!trial)continue;
    if(de< -eps||pos.Z<trial.base-eps){trial=null;continue;}
    trial.peak=Math.max(trial.peak,pos.Z);
    const dz=pos.Z-prev.Z, dxy=Math.hypot(pos.X-prev.X,pos.Y-prev.Y);
    if(details&&dz>eps){
      if(cmd==='G3'&&plane==='G17'&&args.P===1&&dxy<=eps&&Math.abs(de)<eps&&
        Math.hypot(args.I??0,args.J??0)>eps)trial.spiralArcs++;
      trial.risingMoves.push({linear:['G0','G1'].includes(cmd)&&Math.abs(de)<eps,
        from:prev,to:{...pos}});
      if(!['G0','G1'].includes(cmd)||!Number.isFinite(dxy)||Math.abs(de)>=eps)
        trial.otherRise++;
      else if(dxy<=eps)trial.vertical++;
      else trial.slopes.push(Math.atan2(dz,dxy)*180/Math.PI);
    }
    if(xy&&Math.abs(de)<eps)trial.travel=true;
    if(de>eps){
      if(spatial||trial.recovered||Math.abs(de-trial.length)>0.001){trial=null;continue;}
      trial.recovered=true;
    }
  }
  return excursions;
};
    for(const [fixture,expected] of [["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 X5\nG1 E0.8\nG1 X6 E0.1",[0]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 Z0.6\nG1 X5\nG1 Z0.2\nG1 E0.8\nG1 X6 E0.1",[0.4]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 X2 Z1.0\nG1 X5\nG1 Z0.2\nG1 E0.8\nG1 X6 E0.1",[0.8]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 Z0.6\nG1 X5\nG1 Z0.4\nG1 E0.8\nG1 X6 E0.1",[]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 Z0.6\nG1 Z0.2\nG1 E0.8\nG1 X6 E0.1",[]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG1 X5 Z0.4\nG1 E0.8\nG1 X6 E0.1",[]],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\nG91\nG1 X4 Z0.4\nG1 Z-0.4\nG90\nG1 E0.8\nG1 X6 E0.1",[0.4]],["G90\nM82\nG92 E10\nG1 X0 Y0 Z0.2\nG1 X1 E10.1\nG1 E9.3\nG1 X5 Z0.6\nG1 Z0.2\nG1 E10.1\nG1 X6 E10.2",[0.4]]]){
      const got=sameLayerHopWitness(fixture);
      assert.equal(got.length,expected.length);
      assert.ok(got.every((v,i)=>Math.abs(v-expected[i])<0.000001));
    }
    const hopReport=[];
    for(const height of [0,0.4,0.8]){
      Object.assign(rawOrca[0],{z_hop:['0.2']});
      Object.assign(rawOrca[1],{retraction_length:'0.8',
        retraction_speed:'40',deretraction_speed:'40',
        retraction_minimum_travel:'0',z_hop:String(height)});
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const rises=sameLayerHopWitness(code);
      const positive=rises.filter(v=>v>0.001);
      hopReport.push({height,pairs:rises.length,positive:positive.length,
        matched:positive.filter(v=>Math.abs(v-height)<0.002).length,
        min:positive.length?Math.min(...positive):null,
        max:positive.length?Math.max(...positive):null});
      console.log('MACHINE_Z_HOP_MOTION '+JSON.stringify(hopReport.at(-1)));
    }
    await writeFile(parityDir+'/machine-z-hop-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:hopReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of hopReport){
      assert.ok(test.pairs>=10,'Expected real same-layer travel witnesses: '+JSON.stringify(test));
      if(test.height===0)assert.equal(test.positive,0,'Disabled hop must not rise above same-layer Z');
      else {
        assert.ok(test.matched>=10,'Expected real configured-height lift excursions: '+JSON.stringify(test));
        assert.equal(test.matched,test.positive,'Observed positive excursions must match height: '+JSON.stringify(test));
      }
    }
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel','z_hop'])delete record[key];
    console.log('PASS: real same-layer Z-hop heights including explicit zero');

    // Hold the machine height and mode fixed. Native filament overrides must
    // distinguish an absent option, a parent value, explicit nil and zero.
    const filamentHopKey='filament_z_hop';
    const filamentHopCases=[
      {name:'absent',parent:null,child:null,height:0.4},
      {name:'inherited',parent:'0.8',child:null,height:0.8},
      {name:'explicit nil',parent:'0.8',child:'nil',height:0.4},
      {name:'explicit zero',parent:'0.8',child:'0',height:0},
    ];
    const filamentHopReport=[];
    Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
      deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',z_hop_types:'Normal Lift'});
    for(const test of filamentHopCases){
      for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        delete record[filamentHopKey];
        if(value!==null)record[filamentHopKey]=[value];
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const rises=sameLayerHopWitness(code);
      const positive=rises.filter(v=>v>0.001);
      filamentHopReport.push({...test,pairs:rises.length,positive:positive.length,
        matched:positive.filter(v=>Math.abs(v-test.height)<0.002).length,
        min:positive.length?Math.min(...positive):null,max:positive.length?Math.max(...positive):null});
      console.log('FILAMENT_Z_HOP_MOTION '+JSON.stringify(filamentHopReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-z-hop-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:filamentHopReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of filamentHopReport){
      assert.ok(test.pairs>=10,'Expected real same-layer travel witnesses: '+JSON.stringify(test));
      if(test.height===0)assert.equal(test.positive,0,'Explicit filament zero must disable hop');
      else {
        assert.ok(test.matched>=10,'Expected real configured-height lift excursions: '+JSON.stringify(test));
        assert.equal(test.matched,test.positive,'Every positive excursion must match effective height');
      }
    }
    for(const record of rawOrca.slice(2,4))delete record[filamentHopKey];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','z_hop_types'])delete rawOrca[1][key];
    console.log('PASS: native filament Z-hop height, inheritance, explicit nil and zero motion');

    // Distinguish actual upward motion, not option echoes or lift comments.
    // A short slope travel may use a steeper straight diagonal, and a
    // spiral may fall back to a normal lift. Do not infer either from peak.
    const liftFixture='G90\nM83\nG1 X0 Y0 Z0.2\nG1 X1 E0.1\nG1 E-0.8\n';
    const liftFinish='\nG1 X5\nG1 Z0.2\nG1 E0.8\nG1 X6 E0.1';
    const verticalControl=sameLayerHopWitness(liftFixture+'G1 Z0.6'+liftFinish,true);
    assert.equal(verticalControl.length,1);
    assert.equal(verticalControl[0].vertical,1);
    assert.deepEqual(verticalControl[0].slopes,[]);
    const slopeControl=sameLayerHopWitness(liftFixture+'G1 X1.4 Z0.6'+liftFinish,true);
    assert.equal(slopeControl.length,1);
    assert.equal(slopeControl[0].vertical,0);
    assert.ok(Math.abs(slopeControl[0].slopes[0]-45)<0.000001);
    const arcControl=sameLayerHopWitness(liftFixture+'G2 X1 Z0.6 I0.1 J0'+liftFinish,true);
    assert.equal(arcControl.length,1);
    assert.equal(arcControl[0].otherRise,1);
    assert.deepEqual(arcControl[0].slopes,[]);
    const modeReport=[];
    for(const [mode,angle] of [['Normal Lift',45],['Slope Lift',15],['Slope Lift',45]]){
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
        z_hop_types:mode,travel_slope:String(angle)});
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const observed=sameLayerHopWitness(code,true);
      const positive=observed.filter(v=>v.height>0.001);
      const matchingHeight=positive.filter(v=>Math.abs(v.height-0.4)<0.002);
      modeReport.push({mode,angle,pairs:observed.length,positive:positive.length,
        matchingHeight:matchingHeight.length,
        verticalOnly:matchingHeight.filter(v=>v.vertical>0&&!v.slopes.length&&!v.otherRise).length,
        matchingSlope:matchingHeight.filter(v=>v.slopes.some(a=>Math.abs(a-angle)<0.5)).length,
        otherRise:matchingHeight.filter(v=>v.otherRise>0).length});
      console.log('MACHINE_Z_HOP_MODE_MOTION '+JSON.stringify(modeReport.at(-1)));
    }
    await writeFile(parityDir+'/machine-z-hop-mode-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:modeReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of modeReport){
      assert.ok(test.positive>=10,'Expected positive same-layer lifts: '+JSON.stringify(test));
      assert.equal(test.matchingHeight,test.positive,'Lift height must be preserved');
      if(test.mode==='Normal Lift'){
        assert.ok(test.verticalOnly>=10,'Expected real vertical lift moves');
        assert.equal(test.matchingSlope,0,'Normal lift must not emit configured-angle diagonal witnesses');
      }else assert.ok(test.matchingSlope>=10,'Expected actual configured-angle ascent: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel','z_hop','z_hop_types','travel_slope'])delete record[key];
    console.log('PASS: real Normal Lift and two Slope Lift angles on same-layer moves');

    // Keep the machine mode and height fixed; verify the nullable filament
    // override using real ascent geometry rather than only a config echo.
    const filamentModeKey='filament_z_hop_types';
    const filamentModeCases=[
      {name:'absent',parent:null,child:null,mode:'Normal Lift'},
      {name:'inherited',parent:'Slope Lift',child:null,mode:'Slope Lift'},
      {name:'explicit nil',parent:'Slope Lift',child:'nil',mode:'Normal Lift'},
      {name:'explicit child',parent:'Normal Lift',child:'Slope Lift',mode:'Slope Lift'},
    ];
    const filamentModeReport=[];
    Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
      deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
      z_hop_types:'Normal Lift',travel_slope:'15'});
    for(const test of filamentModeCases){
      for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        delete record[filamentModeKey];
        if(value!==null)record[filamentModeKey]=[value];
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const observed=sameLayerHopWitness(code,true);
      const positive=observed.filter(v=>v.height>0.001);
      const matched=positive.filter(v=>Math.abs(v.height-0.4)<0.002);
      filamentModeReport.push({...test,pairs:observed.length,positive:positive.length,
        matchingHeight:matched.length,
        verticalOnly:matched.filter(v=>v.vertical>0&&!v.slopes.length&&!v.otherRise).length,
        matchingSlope:matched.filter(v=>v.slopes.some(a=>Math.abs(a-15)<0.5)).length,
        anySlope:matched.filter(v=>v.slopes.length>0).length,
        otherRise:matched.filter(v=>v.otherRise>0).length});
      console.log('FILAMENT_Z_HOP_MODE_MOTION '+JSON.stringify(filamentModeReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-z-hop-mode-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:filamentModeReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of filamentModeReport){
      assert.ok(test.positive>=10,'Expected real same-layer lifts: '+JSON.stringify(test));
      assert.equal(test.matchingHeight,test.positive,'Filament mode must preserve lift height');
      if(test.mode==='Normal Lift'){
        assert.equal(test.verticalOnly,test.positive,'Normal lift must remain vertical');
        assert.equal(test.anySlope,0,'Normal lift must not emit diagonal ascent');
        assert.equal(test.otherRise,0,'Normal lift must not emit other rising moves');
      }else assert.ok(test.matchingSlope>=10,'Expected actual 15-degree ascent: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(2,4))delete record[filamentModeKey];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','z_hop_types','travel_slope'])delete rawOrca[1][key];
    console.log('PASS: native filament Z-hop mode inheritance and explicit nil motion');

    // Compare independent absolute-Z limits using actual same-layer pairs.
    // Ignore 0.002 mm near a threshold to avoid decimal rounding ambiguity.
    // Normal Lift isolates the height gate from slope/spiral selection.
    const gateReport=[];
    for(const [above,below] of [[5,0],[0,10],[5,10]]){
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
        z_hop_types:'Normal Lift',retract_lift_above:String(above),retract_lift_below:String(below)});
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const observed=sameLayerHopWitness(code,true);
      const away=observed.filter(v=>Math.abs(v.base-above)>0.002&&
        (!below||Math.abs(v.base-below)>0.002));
      const enabled=away.filter(v=>v.base>=above&&(!below||v.base<=below));
      const disabled=away.filter(v=>v.base<above||(below>0&&v.base>below));
      gateReport.push({above,below,pairs:observed.length,enabled:enabled.length,
        enabledMatched:enabled.filter(v=>Math.abs(v.height-0.4)<0.002).length,
        disabled:disabled.length,disabledMatched:disabled.filter(v=>Math.abs(v.height)<0.002).length,
        boundaryExcluded:observed.length-away.length});
      console.log('MACHINE_Z_HOP_HEIGHT_GATES '+JSON.stringify(gateReport.at(-1)));
    }
    await writeFile(parityDir+'/machine-z-hop-height-gates.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:gateReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of gateReport){
      assert.ok(test.enabled>=10&&test.disabled>=10,'Need witnesses inside and outside height gates: '+JSON.stringify(test));
      assert.equal(test.enabledMatched,test.enabled,'Enabled Z-hop height must match');
      assert.equal(test.disabledMatched,test.disabled,'Disabled Z-hop must not rise');
    }
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel','z_hop','z_hop_types','retract_lift_above','retract_lift_below'])delete record[key];
    console.log('PASS: real same-layer Z-hop absolute height gates');

    // Compare each effective filament gate to the earlier machine-only controls.
    const liftGateKeys=['filament_retract_lift_above','filament_retract_lift_below'];
    const filamentGateCases=[
      {name:'absent',machine:[5,10],parent:null,child:null,effective:[5,10]},
      {name:'inherited',machine:[0,0],parent:['5','10'],child:null,effective:[5,10]},
      {name:'nil clears both',machine:[5,10],parent:['0','0'],child:['nil','nil'],effective:[5,10]},
      {name:'zero overrides both',machine:[5,10],parent:['5','10'],child:['0','0'],effective:[0,0]},
      {name:'independent lower nil',machine:[0,0],parent:['5','10'],child:['nil',null],effective:[0,10]},
      {name:'independent upper nil',machine:[0,0],parent:['5','10'],child:[null,'nil'],effective:[5,0]},
    ];
    const filamentGateReport=[];
    for(const test of filamentGateCases){
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
        z_hop_types:'Normal Lift',retract_lift_above:String(test.machine[0]),retract_lift_below:String(test.machine[1])});
      for(const [record,values] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
        for(const [i,key] of liftGateKeys.entries()){
          delete record[key];
          if(values&&values[i]!==null)record[key]=[values[i]];
        }
      }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>await(await fetch(link.href)).text());
      const [above,below]=test.effective, observed=sameLayerHopWitness(code,true);
      const away=observed.filter(v=>Math.abs(v.base-above)>0.002&&(!below||Math.abs(v.base-below)>0.002));
      const enabled=away.filter(v=>v.base>=above&&(!below||v.base<=below));
      const disabled=away.filter(v=>v.base<above||(below>0&&v.base>below));
      filamentGateReport.push({...test,pairs:observed.length,enabled:enabled.length,
        enabledMatched:enabled.filter(v=>Math.abs(v.height-0.4)<0.002).length,
        disabled:disabled.length,disabledMatched:disabled.filter(v=>Math.abs(v.height)<0.002).length,
        boundaryExcluded:observed.length-away.length});
      console.log('FILAMENT_Z_HOP_HEIGHT_GATES '+JSON.stringify(filamentGateReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-z-hop-height-gates.json',JSON.stringify({
      fixture:'same-layer two synthetic STL models; localhost only',
      cases:filamentGateReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of filamentGateReport){
      assert.ok(test.enabled>=10,'Expected actual enabled lift witnesses');
      assert.equal(test.enabledMatched,test.enabled,'Enabled filament lift must match 0.4 mm');
      assert.equal(test.disabledMatched,test.disabled,'Disabled filament lift must remain zero');
      assert.equal(test.pairs,gateReport[0].pairs,'Expected same number of paired travel witnesses');
      const control=gateReport.find(v=>v.above===test.effective[0]&&v.below===test.effective[1]);
      if(control){
        for(const key of ['enabled','disabled','boundaryExcluded'])assert.equal(test[key],control[key],'Filament gate must match machine control: '+key);
      }else{
        assert.deepEqual(test.effective,[0,0]);
        assert.equal(test.disabled,0,'Explicit zero must remove both limits');
        assert.equal(test.boundaryExcluded,0);
        assert.equal(test.enabled,test.pairs);
      }
    }
    for(const record of rawOrca.slice(2,4))for(const key of liftGateKeys)delete record[key];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed','retraction_minimum_travel',
      'z_hop','z_hop_types','retract_lift_above','retract_lift_below'])delete rawOrca[1][key];
    console.log('PASS: actual nullable filament lift gates match machine controls');

    // The pinned writer emits either 8–128 rising G1 segments returning to
    // the original XY or a G17/G3 P1 full turn with nonzero I/J and rising Z.
    // Isolate the mode switch; normal-lift fallbacks are allowed.
    const spiralPolygon=Array.from({length:8},(_,i)=>{
      const t=(i+1)/8,a=Math.PI+2*Math.PI*t;
      return 'G1 X'+(1.2+0.2*Math.cos(a)).toFixed(5)+' Y'+
        (0.2*Math.sin(a)).toFixed(5)+' Z'+(0.2+0.4*t).toFixed(5);
    }).join('\n');
    const spiralWitness=(body)=>sameLayerHopWitness(liftFixture+body+liftFinish,true)[0];
    assert.equal(spiralWitness(spiralPolygon).spiralLinear,true);
    assert.equal(spiralWitness(spiralPolygon).spiralArcs,0);
    assert.equal(spiralWitness('G17\nG3 Z0.6 I0.2 J0 P1').spiralArcs,1);
    assert.equal(spiralWitness('G17\nG3 Z0.6 I0.2 J0 P1').spiralLinear,false);
    assert.equal(spiralWitness('G17\nG3 Z0.6 I0.2 J0').spiralArcs,0);
    assert.equal(spiralWitness('G18\nG3 Z0.6 I0.2 J0 P1').spiralArcs,0);
    assert.equal(spiralWitness('G17\nG3 X1.1 Z0.6 I0.2 J0 P1').spiralArcs,0);
    assert.equal(spiralWitness('G17\nG3 Z0.6 I0 J0 P1').spiralArcs,0);
    assert.equal(spiralWitness('G1 X1.4 Z0.6').spiralLinear,false);
    const spiralReport=[];
    for(const arcMode of ['disabled','enabled']){
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
        deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
        z_hop_types:'Spiral Lift',travel_slope:'15'});
      rawOrca[5].enable_arc_fitting=arcMode;
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const observed=sameLayerHopWitness(code,true);
      const positive=observed.filter(v=>v.height>0.001);
      const matching=positive.filter(v=>Math.abs(v.height-0.4)<0.002);
      spiralReport.push({arcMode,pairs:observed.length,positive:positive.length,
        matchingHeight:matching.length,linear:matching.filter(v=>v.spiralLinear).length,
        arcs:matching.filter(v=>v.spiralArcs>0).length,
        otherRise:matching.filter(v=>v.otherRise>0).length});
      console.log('MACHINE_SPIRAL_LIFT_MOTION '+JSON.stringify(spiralReport.at(-1)));
    }
    await writeFile(parityDir+'/machine-spiral-lift-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        cases:spiralReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of spiralReport){
      assert.ok(test.positive>=10,'Need actual spiral-lift travel witnesses: '+JSON.stringify(test));
      assert.equal(test.matchingHeight,test.positive,'Lift height must be preserved');
      if(test.arcMode==='disabled'){
        assert.ok(test.linear>=10,'Expected full rising G1 polygons: '+JSON.stringify(test));
        assert.equal(test.otherRise,0,'Disabled arc fitting must not emit rising arcs');
      }else{
        assert.ok(test.arcs>=10,'Expected full rising G17/G3 P1 turns: '+JSON.stringify(test));
        assert.equal(test.linear,0,'Enabled arc fitting must not emit rising G1 polygons');
      }
    }
    delete rawOrca[5].enable_arc_fitting;
    for(const record of rawOrca.slice(0,2))
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel','z_hop','z_hop_types','travel_slope'])delete record[key];
    console.log('PASS: actual Spiral Lift with linear and arc fitting modes');

    // Auto selects slope vs spiral based on nearby overhang intersection.
    // The existing two-STL fixture is the first (flat-wall) control, not a
    // proof that the overhang branch or every fallback has been exercised.
    const autoAngle=45;
    const classifyAutoRise=v=>{
      if(v.spiralArcs===1&&v.otherRise===1&&!v.vertical&&!v.slopes.length&&!v.spiralLinear)
        return 'spiral';
      if(!v.spiralArcs&&!v.otherRise&&!v.spiralLinear&&v.vertical===1&&!v.slopes.length)
        return 'vertical';
      if(!v.spiralArcs&&!v.otherRise&&!v.spiralLinear&&!v.vertical&&v.slopes.length===1)
        return Math.abs(v.slopes[0]-autoAngle)<0.5?'configuredSlope':'otherSlope';
      return 'unclassified';
    };
    assert.equal(classifyAutoRise(verticalControl[0]),'vertical');
    assert.equal(classifyAutoRise(slopeControl[0]),'configuredSlope');
    assert.equal(classifyAutoRise(spiralWitness('G17\nG3 Z0.6 I0.2 J0 P1')),'spiral');
    assert.equal(classifyAutoRise(spiralWitness(spiralPolygon)),'unclassified');
    assert.equal(classifyAutoRise(arcControl[0]),'unclassified');
    Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
      deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
      z_hop_types:'Auto Lift',travel_slope:String(autoAngle)});
    rawOrca[5].enable_arc_fitting='enabled';
    await uploadRawOrca();
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(()=>{
      const status=document.querySelector('#lab-status')?.textContent||'';
      return status.startsWith('PASS:')||status.startsWith('FAILED');
    },null,{timeout:120000});
    assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
    const autoCode=await prepare.locator('#lab-download').evaluate(async link=>
      await(await fetch(link.href)).text());
    const autoObserved=sameLayerHopWitness(autoCode,true);
    const autoPositive=autoObserved.filter(v=>v.height>0.001);
    const autoMatching=autoPositive.filter(v=>Math.abs(v.height-0.4)<0.002);
    const autoReport={angle:autoAngle,pairs:autoObserved.length,
      positive:autoPositive.length,matchingHeight:autoMatching.length,
      configuredSlope:0,otherSlope:0,spiral:0,vertical:0,unclassified:0};
    for(const v of autoMatching)autoReport[classifyAutoRise(v)]++;
    console.log('MACHINE_AUTO_LIFT_MOTION '+JSON.stringify(autoReport));
    await writeFile(parityDir+'/machine-auto-lift-motion.json',
      JSON.stringify({fixture:'same-layer two synthetic STL models; localhost only',
        case:autoReport,overhang_selection_verified:false,desktop_native_parity:false,
        printer_ready:false},null,2));
    assert.ok(autoReport.positive>=10,'Need actual Auto Lift witnesses');
    assert.equal(autoReport.matchingHeight,autoReport.positive,'Auto Lift must preserve hop height');
    assert.ok(autoReport.configuredSlope>=10,
      'Expected actual configured-angle Auto Lift slopes on flat-wall fixture: '+JSON.stringify(autoReport));
    assert.equal(autoMatching.filter(v=>v.spiralLinear).length,0,
      'Arc-enabled Auto Lift must not emit rising linear spiral polygons');
    delete rawOrca[5].enable_arc_fitting;
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','z_hop_types','travel_slope'])delete rawOrca[1][key];
    console.log('PASS: actual Auto Lift flat-wall slope witness; overhang selection not verified');

    // Compare nullable filament Spiral/Auto modes with real machine-only
    // controls above on the exact same two-STL flat-wall fixture.
    const filamentAdvancedLiftCases=[
      {name:'inherited linear spiral',machine:'Normal Lift',parent:'Spiral Lift',child:null,mode:'Spiral Lift',arcMode:'disabled'},
      {name:'inherited arc spiral',machine:'Normal Lift',parent:'Spiral Lift',child:null,mode:'Spiral Lift',arcMode:'enabled'},
      {name:'nil restores machine spiral',machine:'Spiral Lift',parent:'Normal Lift',child:'nil',mode:'Spiral Lift',arcMode:'enabled'},
      {name:'child selects auto',machine:'Normal Lift',parent:'Spiral Lift',child:'Auto Lift',mode:'Auto Lift',arcMode:'enabled'},
      {name:'nil restores machine auto',machine:'Auto Lift',parent:'Spiral Lift',child:'nil',mode:'Auto Lift',arcMode:'enabled'},
    ];
    const filamentAdvancedLiftReport=[];
    try {
      for(const test of filamentAdvancedLiftCases){
        Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
          deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0.4',
          z_hop_types:test.machine,travel_slope:String(test.mode==='Auto Lift'?autoAngle:15)});
        for(const [record,value] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]]){
          delete record.filament_z_hop_types;
          if(value!==null)record.filament_z_hop_types=[value];
        }
        rawOrca[5].enable_arc_fitting=test.arcMode;
        await uploadRawOrca();
        await prepare.locator('#lab-slice').click();
        await prepare.waitForFunction(()=>{
          const status=document.querySelector('#lab-status')?.textContent||'';
          return status.startsWith('PASS:')||status.startsWith('FAILED');
        },null,{timeout:120000});
        assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
        const code=await prepare.locator('#lab-download').evaluate(async link=>
          await(await fetch(link.href)).text());
        const observed=sameLayerHopWitness(code,true);
        const positive=observed.filter(v=>v.height>0.001);
        const matching=positive.filter(v=>Math.abs(v.height-0.4)<0.002);
        const report={...test,pairs:observed.length,positive:positive.length,matchingHeight:matching.length};
        let control;
        if(test.mode==='Spiral Lift'){
          Object.assign(report,{linear:matching.filter(v=>v.spiralLinear).length,
            arcs:matching.filter(v=>v.spiralArcs>0).length,
            otherRise:matching.filter(v=>v.otherRise>0).length});
          control=spiralReport.find(v=>v.arcMode===test.arcMode);
        }else{
          Object.assign(report,{configuredSlope:0,otherSlope:0,spiral:0,vertical:0,unclassified:0});
          for(const v of matching)report[classifyAutoRise(v)]++;
          assert.equal(matching.filter(v=>v.spiralLinear).length,0);
          control=autoReport;
        }
        filamentAdvancedLiftReport.push(report);
        console.log('FILAMENT_ADVANCED_LIFT_MOTION '+JSON.stringify(report));
        assert.ok(control&&control.positive>=10,'Expected nonempty machine control');
        for(const key of Object.keys(control).filter(k=>k!=='arcMode'&&k!=='angle'))
          assert.equal(report[key],control[key],test.name+' differs from machine control: '+key);
      }
    } finally {
      for(const record of rawOrca.slice(2,4))delete record.filament_z_hop_types;
      delete rawOrca[5].enable_arc_fitting;
      for(const key of ['retraction_length','retraction_speed','deretraction_speed',
        'retraction_minimum_travel','z_hop','z_hop_types','travel_slope'])delete rawOrca[1][key];
      await writeFile(parityDir+'/filament-advanced-lift-motion.json',JSON.stringify({
        fixture:'same-layer two synthetic STL models; localhost only',
        cases:filamentAdvancedLiftReport,overhang_selection_verified:false,
        desktop_native_parity:false,printer_ready:false},null,2));
    }
    console.log('PASS: actual nullable filament Spiral and Auto Lift match machine controls');




    // Observe negative E during real XY motion; comments alone are not a witness.
    // Restrict to same-layer linear, single-tool retract/travel/recover pairs.
    function wipeMotionWitness(code){
      const eps=0.00001, pairs=[];
      let xyz=null, emode=null, e=0, pos={X:NaN,Y:NaN,Z:NaN}, deposited=false, trial=null;
      // Final G-code may omit redundant F words (CoolingBuffer). Keep the
      // commanded modal feed across markers, but never invent a missing value.
      let modalFeed=null, lastDepositFeed=null, metric=true, unitsPerMinute=true;
      const invalidate=()=>{trial=null;deposited=false;lastDepositFeed=null;};
      const newTrial=()=>({depositFeed:lastDepositFeed,total:0,before:0,after:0,wipeE:0,wipeXY:0,
        tagOpen:false,tagClosed:false,taggedXY:0,taggedE:0,tagExplicitFeed:false,inheritedTaggedFeed:0,
        missingTaggedFeed:0,minTaggedFeed:Infinity,maxTaggedFeed:0,travel:false,recovered:false,recovery:0});
      for(const line of code.split(/\r?\n/)){
        const marker=line.trim();
        if(/^;\s*WIPE_START\s*$/.test(marker)){
          // A zero pre-retract can begin with the tagged wipe itself.
          if(!trial&&deposited)trial=newTrial();
          if(trial){
            if(trial.tagOpen||trial.tagClosed||trial.travel||trial.recovered){invalidate();continue;}
            trial.tagOpen=true;
            trial.tagExplicitFeed=false;
          }
          continue;
        }
        if(/^;\s*WIPE_END\s*$/.test(marker)){
          if(trial){
            if(!trial.tagOpen){invalidate();continue;}
            trial.tagOpen=false;trial.tagClosed=true;
          }
          continue;
        }
        const words=line.split(';')[0].trim().split(/\s+/), cmd=words[0].toUpperCase();
        const args=Object.fromEntries(words.slice(1).filter(w=>/^[XYZE][+-]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(w)).map(w=>[w[0].toUpperCase(),Number(w.slice(1))]));
        if(cmd==='G90'||cmd==='G91'){xyz=cmd;continue;}
        if(cmd==='G20'||cmd==='G21'){metric=cmd==='G21';modalFeed=null;invalidate();continue;}
        if(['G93','G94','G95'].includes(cmd)){unitsPerMinute=cmd==='G94';modalFeed=null;invalidate();continue;}
        if(cmd==='M82'||cmd==='M83'){emode=cmd;continue;}
        if(cmd==='G28'||cmd==='G92'){
          if(cmd==='G28'||['X','Y','Z'].some(k=>Object.hasOwn(args,k))){
            modalFeed=null;
            invalidate();
            for(const k of ['X','Y','Z'])if(cmd==='G28'||Object.hasOwn(args,k))pos[k]=cmd==='G28'?NaN:args[k];
          }
          if(cmd==='G92'&&Object.hasOwn(args,'E'))e=args.E;
          continue;
        }
        if(['G10','G11'].includes(cmd)||/^T\d+$/.test(cmd)){modalFeed=null;invalidate();continue;}
        if(!['G0','G1','G2','G3'].includes(cmd)){
          // Unknown G commands can change motion interpretation. Do not carry F across them.
          if(/^G\d/.test(cmd)&&cmd!=='G4'){modalFeed=null;lastDepositFeed=null;}
          continue;
        }
        const feeds=words.slice(1).filter(w=>/^F/i.test(w));
        if(feeds.length){
          const value=feeds.length===1&&/^F[+]?(?:\d+(?:\.\d*)?|\.\d+)$/i.test(feeds[0])?Number(feeds[0].slice(1)):NaN;
          modalFeed=metric&&unitsPerMinute&&Number.isFinite(value)&&value>0?value:null;
          if(trial?.tagOpen)trial.tagExplicitFeed=true;
        }
        const prev={...pos};
        for(const k of ['X','Y','Z'])if(Object.hasOwn(args,k))pos[k]=xyz==='G90'?args[k]:xyz==='G91'?pos[k]+args[k]:NaN;
        let de=0;
        if(Object.hasOwn(args,'E')){
          de=emode==='M83'?args.E:emode==='M82'?args.E-e:NaN;
          e=emode==='M83'?e+de:args.E;
        }
        const dxy=Math.hypot(pos.X-prev.X,pos.Y-prev.Y),dz=pos.Z-prev.Z;
        if(!['G0','G1'].includes(cmd)||![dxy,dz,de].every(Number.isFinite)||Math.abs(dz)>eps){invalidate();continue;}
        // Tags identify the wipe window; require actual linear same-layer XY.
        // Zero-E movement outside this window remains ordinary travel.
        if(trial?.tagOpen){
          if(de>eps|| (de< -eps&&dxy<=eps)){invalidate();continue;}
          if(dxy>eps){
            trial.taggedXY+=dxy;trial.taggedE+=Math.max(0,-de);
            if(modalFeed===null)trial.missingTaggedFeed++;
            else {
              if(!trial.tagExplicitFeed)trial.inheritedTaggedFeed++;
              trial.minTaggedFeed=Math.min(trial.minTaggedFeed,modalFeed);
              trial.maxTaggedFeed=Math.max(trial.maxTaggedFeed,modalFeed);
            }
          }
          if(Math.abs(de)<=eps)continue;
        }
        if(dxy>eps&&de>eps){
          if(trial?.recovered&&trial.travel&&trial.total>eps)pairs.push(trial);
          trial=null;deposited=true;lastDepositFeed=modalFeed;continue;
        }
        if(de< -eps){
          if(!deposited||trial?.travel||trial?.recovered){invalidate();continue;}
          trial??=newTrial();
          trial.total-=de;
          if(dxy>eps){trial.wipeXY+=dxy;trial.wipeE-=de;}
          else if(!trial.wipeXY&&!(trial.tagClosed&&trial.taggedXY>eps))trial.before-=de;
          else trial.after-=de;
          continue;
        }
        if(!trial){if(dxy>eps)lastDepositFeed=null;continue;}
        if(dxy>eps&&Math.abs(de)<=eps){trial.travel=true;continue;}
        if(de>eps){
          if(dxy>eps||!trial.travel||trial.recovered){invalidate();continue;}
          trial.recovered=true;trial.recovery=de;
        }
      }
      return pairs;
    }
    for(const [fixture,n,xy] of [["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X3 E0.1\nG1 E-0.56\nG1 X2 E-0.12\nG1 X1 E-0.12\nG1 X6\nG1 E0.8\nG1 X7 E0.1",1,2],["G90\nM82\nG92 E10\nG1 X0 Y0 Z0.2\nG1 X3 E10.1\nG1 E9.54\nG1 X2 E9.42\nG1 X1 E9.3\nG92 E0\nG1 X6\nG1 E0.8\nG1 X7 E0.9",1,2],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X3 E0.1\nG1 E-0.8\nG1 X6\nG1 E0.8\nG1 X7 E0.1",1,0],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X3 E0.1\nG1 E-0.56\nG1 X2 E-0.24\nG1 Z0.4\nG1 X6\nG1 E0.8\nG1 X7 E0.1",0,0],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X3 E0.1\nG1 E-0.56\nG1 X2 E-0.24\nG1 E0.8\nG1 X7 E0.1",0,0],["G90\nM83\nG1 X0 Y0 Z0.2\nG1 X3 E0.1\nG1 E-0.56\nG91\nG1 X-1 E-0.12\nG1 X-1 E-0.12\nG1 X5\nG1 E0.8\nG1 X1 E0.1",1,2]]){
      const pairs=wipeMotionWitness(fixture);
      assert.equal(pairs.length,n);
      assert.ok(pairs.every(v=>Math.abs(v.wipeXY-xy)<0.000001&&
        Math.abs(v.total-0.8)<0.000001&&Math.abs(v.recovery-0.8)<0.000001));
    }
    // Explicit post-wipe E must be distinguished from the initial pure-E move.
    // A zero-E XY move is not a negative-E wipe witness and cannot prove a split.
    for(const mode of ['M83','M82']){
      const relative=mode==='M83';
      const code=['G90',mode,'G92 E0','G1 X0 Y0 Z0.2','G1 X3 E0.1',
        'G1 E'+(relative?'-0.56':'-0.46'),
        'G1 X1 E'+(relative?'-0.08':'-0.54'),
        'G1 E'+(relative?'-0.16':'-0.70'),
        'G1 X6','G1 E'+(relative?'0.8':'0.10'),
        'G1 X7 E'+(relative?'0.1':'0.20')].join('\n');
      const [pair,...rest]=wipeMotionWitness(code);
      assert.ok(pair&&rest.length===0,'Expected one complete post-wipe witness');
      for(const [key,want] of Object.entries({before:0.56,wipeE:0.08,after:0.16,total:0.8,recovery:0.8,wipeXY:2}))
        assert.ok(Math.abs(pair[key]-want)<0.000001,'Post-wipe synthetic '+mode+' '+key);
    }
    // A zero-E wipe must be witnessed by actual XY inside a closed native
    // marker pair, not inferred from an absent simultaneous negative-E move.
    const zeroWipeCode=['G90','M83','G1 X0 Y0 Z0.2','G1 X3 E0.1',
      'G1 E-0.56','; WIPE_START','G1 X2 E0','G1 X1','; WIPE_END',
      'G1 E-0.24','G1 X6','G1 E0.8','G1 X7 E0.1'].join('\n');
    const isTaggedZeroWipe=v=>v.tagClosed&&!v.tagOpen&&v.taggedXY>0.00001&&
      v.taggedE<=0.00001&&v.wipeXY<=0.00001;
    const [zeroPair,...zeroRest]=wipeMotionWitness(zeroWipeCode);
    assert.ok(zeroPair&&zeroRest.length===0&&isTaggedZeroWipe(zeroPair));
    for(const [key,want] of Object.entries({before:0.56,after:0.24,taggedXY:2,total:0.8,recovery:0.8}))
      assert.ok(Math.abs(zeroPair[key]-want)<0.000001,'Tagged zero-E synthetic '+key);
    for(const malformed of [
      zeroWipeCode.replace('; WIPE_START','; ordinary comment').replace('; WIPE_END','; ordinary comment'),
      zeroWipeCode.replace('; WIPE_END','; missing end'),
      zeroWipeCode.replace('G1 X2 E0\nG1 X1\n',''),
      zeroWipeCode.replace('G1 X2 E0','G1 X2 E-0.01'),
      zeroWipeCode.replace('G1 X2 E0','G1 X2 Z0.4 E0'),
    ]) assert.equal(wipeMotionWitness(malformed).filter(isTaggedZeroWipe).length,0,
      'Incomplete, empty, nonzero-E or layer-changing markers are not zero-E wipe evidence');
    // With 0% pre-retract the wipe marker can precede every negative E.
    // Keep the same real XY, closure and nonzero total requirements.
    const noPre=zeroWipeCode.replace('G1 E-0.56\n','').replace('G1 E-0.24','G1 E-0.8');
    const noPrePairs=wipeMotionWitness(noPre);
    assert.equal(noPrePairs.length,1);
    assert.ok(isTaggedZeroWipe(noPrePairs[0]));
    assert.ok(Math.abs(noPrePairs[0].before)<0.000001&&Math.abs(noPrePairs[0].after-0.8)<0.000001);
    assert.equal(wipeMotionWitness(noPre.replace('G1 E-0.8\n','')).length,0,
      'A tagged XY path without negative E cannot prove a retract/recover pair');
    const hasWipeFeed=(v,expected)=>isTaggedZeroWipe(v)&&v.missingTaggedFeed===0&&
      Math.abs(v.minTaggedFeed-expected)<0.1&&Math.abs(v.maxTaggedFeed-expected)<0.1;
    const feedFixture=zeroWipeCode.replace('; WIPE_START','; WIPE_START\nG1 F2100');
    assert.equal(wipeMotionWitness(feedFixture).filter(v=>hasWipeFeed(v,2100)).length,1,
      'Explicit F-only command inside wipe applies modally to subsequent XY');
    const inheritedFixture=zeroWipeCode.replace('G1 E-0.56','G1 E-0.56 F2100');
    assert.equal(wipeMotionWitness(inheritedFixture).filter(v=>hasWipeFeed(v,2100)&&v.inheritedTaggedFeed===2).length,1,
      'Redundant F removed by postprocessing: inherit actual prior retract feed on both XY moves');
    assert.equal(wipeMotionWitness(inheritedFixture.replace('G1 X1','G1 X1 F2100')).filter(v=>hasWipeFeed(v,2100)&&v.inheritedTaggedFeed===1).length,1);
    for(const invalidFeed of [
      zeroWipeCode,
      inheritedFixture.replace('F2100','F2400'),
      inheritedFixture.replace('; WIPE_START','G1 Fbad\n; WIPE_START'),
      inheritedFixture.replace('; WIPE_START','G1 F2100 F2400\n; WIPE_START'),
      inheritedFixture.replace('; WIPE_START','G93\n; WIPE_START'),
      inheritedFixture.replace('; WIPE_START','G20\n; WIPE_START'),
      feedFixture.replace('G1 X1','G1 X1 F2400'),
      feedFixture.replace('G1 F2100','G1 F0'),
      feedFixture.replace('G1 F2100','G1 Fbad'),
      feedFixture.replace('G1 F2100','G1 F2100 F2400'),
    ]) assert.equal(wipeMotionWitness(invalidFeed).filter(v=>hasWipeFeed(v,2100)).length,0,
      'Missing, changed, invalid or unsupported-mode feed is not fixed-speed evidence');
    // Upstream limits the simultaneous E amount by retract speed * path / wipe speed.
    // Require closed tagged XY with the actual fixed modal F, not merely a total-E match.
    const hasSpeedBudget=(v,test)=>{
      const eps=0.002;
      const expectedE=Math.min(0.8*(100-test.before-test.after)/100,
        test.retractSpeed*v.taggedXY/(test.expectedF/60));
      return v.tagClosed&&!v.tagOpen&&v.taggedXY>0.00001&&v.taggedE>0.00001&&
        v.taggedXY<=test.distance+0.02&&v.missingTaggedFeed===0&&
        Math.abs(v.minTaggedFeed-test.expectedF)<0.1&&Math.abs(v.maxTaggedFeed-test.expectedF)<0.1&&
        Math.abs(v.taggedXY-v.wipeXY)<0.00001&&Math.abs(v.taggedE-v.wipeE)<eps&&
        Math.abs(v.wipeE-expectedE)<eps&&
        Math.abs(v.before-(0.8-expectedE-0.8*test.after/100))<eps&&
        Math.abs(v.after-0.8*test.after/100)<eps;
    };
    const budgetFixture=['G90','M83','G1 X0 Y0 Z0.2','G1 X3 E0.1',
      'G1 E-0.6 F120','; WIPE_START','G1 F1200','G1 X1 E-0.2',
      '; WIPE_END','G1 X6','G1 E0.8','G1 X7 E0.1'].join('\n');
    const budgetTest={before:70,after:0,distance:2,retractSpeed:2,expectedF:1200};
    assert.equal(wipeMotionWitness(budgetFixture).filter(v=>hasSpeedBudget(v,budgetTest)).length,1);
    for(const malformed of [
      budgetFixture.replace('E-0.6','E-0.56').replace('E-0.2','E-0.24'),
      budgetFixture.replace('F1200','F2400'),
      budgetFixture.replace('; WIPE_END','; missing end'),
      budgetFixture.replace('G1 X1 E-0.2','G1 X2 E-0.2'),
    ]) assert.equal(wipeMotionWitness(malformed).filter(v=>hasSpeedBudget(v,budgetTest)).length,0,
      'Wrong split, feed, missing marker or shorter path must not prove speed budget');
    // Compare like path lengths, not extrema across differently sized paths.
    // Both fixed-speed cases are unsaturated: 2 * 2.02 / 20 < 0.24 mm.
    // Sort by length to avoid assuming identical G-code event ordering.
    const compareWipeBudgets=(slow,fast)=>{
      const ordered=items=>[...items].sort((a,b)=>a.taggedXY-b.taggedXY||a.wipeE-b.wipeE);
      const a=ordered(slow),b=ordered(fast);
      let matching=0,maxPathDelta=0,maxRatioError=0;
      for(let i=0;i<Math.min(a.length,b.length);i++){
        const pathDelta=Math.abs(a[i].taggedXY-b[i].taggedXY);
        const ratioError=Math.abs(a[i].wipeE-2*b[i].wipeE);
        maxPathDelta=Math.max(maxPathDelta,pathDelta);
        maxRatioError=Math.max(maxRatioError,ratioError);
        if(pathDelta<0.002&&ratioError<0.004&&a[i].wipeE>b[i].wipeE)matching++;
      }
      return {slow:a.length,fast:b.length,matching,maxPathDelta,maxRatioError};
    };
    // Short paths overlap the E range of longer fast paths; that is valid.
    const shortSlow={taggedXY:0.24,wipeE:0.024},longSlow={taggedXY:2,wipeE:0.2};
    const shortFast={taggedXY:0.24,wipeE:0.012},longFast={taggedXY:2,wipeE:0.1};
    assert.equal(compareWipeBudgets([longSlow,shortSlow],[shortFast,longFast]).matching,2);
    assert.equal(compareWipeBudgets([shortSlow],[{...shortFast,taggedXY:0.3}]).matching,0);
    assert.equal(compareWipeBudgets([longSlow],[{...longFast,wipeE:0.12}]).matching,0);
    assert.equal(compareWipeBudgets([shortSlow],[{...shortFast,wipeE:0.024}]).matching,0);
    assert.notEqual(compareWipeBudgets([shortSlow,longSlow],[shortFast]).slow,
      compareWipeBudgets([shortSlow,longSlow],[shortFast]).fast);
    // Writer::set_speed stores the extrusion feed separately from pure-E retract.
    // Final cooling postprocessing may rewrite deposition speeds, so count
    // disagreements explicitly; only matching emitted commands are evidence.
    const roleWipeEvidence=v=>isTaggedZeroWipe(v)&&
      Number.isFinite(v.depositFeed)&&v.depositFeed>600&&
      hasWipeFeed(v,v.depositFeed);
    const roleFixture=feedFixture.replace('G1 X3 E0.1','G1 X3 E0.1 F2100')
      .replace('G1 E-0.56','G1 E-0.56 F2400');
    assert.equal(wipeMotionWitness(roleFixture).filter(roleWipeEvidence).length,1);
    for(const [i,invalid] of [
      roleFixture.replace('G1 X3 E0.1 F2100','G1 X3 E0.1'),
      roleFixture.replace('G1 X3 E0.1 F2100','G1 X3 E0.1 F2400'),
      roleFixture.replace('G1 F2100','G1 F600'),
      roleFixture.replace('G1 E-0.56','G1 X4\nG1 E-0.56'),
      roleFixture.replace('G1 X3 E0.1 F2100','G1 X3 E0.1 F600').replace('G1 F2100','G1 F600'),
      roleFixture.replace('G1 E-0.56','G53\nG1 E-0.56'),
    ].entries()) assert.equal(wipeMotionWitness(invalid).filter(roleWipeEvidence).length,0,
      'Missing, stale, fixed-floor or different deposition feed is not a role-speed witness: '+i);
    const wipeReport=[],budgetWitnesses=new Map();
    for(const test of [
      {enabled:'0',distance:2,before:70,after:0},
      {enabled:'1',distance:0,before:70,after:0},
      {enabled:'1',distance:2,before:70,after:0},
      {enabled:'1',distance:2,before:100,after:0},
      {enabled:'1',distance:2,before:70,after:20},
      {enabled:'1',distance:2,before:70,after:30},
      {enabled:'1',distance:2,before:70,after:60},
      // Zero concurrent E isolates the speed witness from retraction budget.
      {enabled:'1',distance:2,before:70,after:30,speed:'35',expectedF:2100},
      {enabled:'1',distance:2,before:70,after:30,speed:'50%',expectedF:2400},
      {enabled:'1',distance:2,before:70,after:30,speed:'50%',travel:100,expectedF:3000},
      {enabled:'1',distance:2,before:70,after:30,speed:'5',expectedF:600},
      // 2 mm at 20/40 mm/s permits 0.20/0.10 mm E at 2 mm/s (budget 0.24).
      {enabled:'1',distance:2,before:70,after:0,speed:'20',expectedF:1200,retractSpeed:2},
      {enabled:'1',distance:2,before:70,after:0,speed:'40',expectedF:2400,retractSpeed:2},
      // Same geometry and zero concurrent E; fixed 5 mm/s is a conflicting control.
      {enabled:'1',distance:2,before:70,after:30,speed:'5',role:true},
    ]){
      Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:String(test.retractSpeed??40),
        deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0',
        wipe:test.enabled,wipe_distance:String(test.distance),
        retract_before_wipe:String(test.before)+'%',retract_after_wipe:String(test.after)+'%'});
      if(test.speed!==undefined)Object.assign(rawOrca[5],{
        travel_speed:String(test.travel??80),role_based_wipe_speed:test.role?'1':'0',wipe_speed:test.speed});
      rawOrca[5].enable_arc_fitting='disabled';
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=wipeMotionWitness(code);
      const wiping=pairs.filter(v=>v.wipeXY>0.00001);
      const zeroTagged=pairs.filter(isTaggedZeroWipe);
      if(test.retractSpeed!==undefined)budgetWitnesses.set(test.speed,
        wiping.map(v=>({taggedXY:v.taggedXY,wipeE:v.wipeE})));
      wipeReport.push({...test,pairs:pairs.length,wiping:wiping.length,
        zeroTagged:zeroTagged.length,
        ...(test.role?{
          roleMatching:zeroTagged.filter(roleWipeEvidence).length,
          roleDistinctMatchingFeeds:[...new Set(zeroTagged.filter(roleWipeEvidence).map(v=>v.depositFeed))].sort((a,b)=>a-b),
          roleUnmatched:zeroTagged.filter(v=>!roleWipeEvidence(v)).length,
          roleMissingDeposit:zeroTagged.filter(v=>!Number.isFinite(v.depositFeed)).length,
          roleFixedFloor:zeroTagged.filter(v=>hasWipeFeed(v,600)).length,
          roleMissingWipeFeed:zeroTagged.filter(v=>v.missingTaggedFeed>0).length,
        }:{}),
        ...(test.expectedF!==undefined&&test.retractSpeed===undefined?{
          matchingFeed:zeroTagged.filter(v=>hasWipeFeed(v,test.expectedF)).length,
          missingFeed:zeroTagged.filter(v=>v.missingTaggedFeed>0).length,
          inheritedFeed:zeroTagged.filter(v=>v.inheritedTaggedFeed>0).length,
          observedMinF:zeroTagged.length?Math.min(...zeroTagged.map(v=>v.minTaggedFeed)):null,
          observedMaxF:zeroTagged.length?Math.max(...zeroTagged.map(v=>v.maxTaggedFeed)):null,
        }:{}),
        ...(test.retractSpeed!==undefined?{
          matchingSpeedBudget:wiping.filter(v=>hasSpeedBudget(v,test)).length,
          minConcurrentE:wiping.length?Math.min(...wiping.map(v=>v.wipeE)):null,
          maxConcurrentE:wiping.length?Math.max(...wiping.map(v=>v.wipeE)):null,
          minBeforeE:wiping.length?Math.min(...wiping.map(v=>v.before)):null,
          maxBeforeE:wiping.length?Math.max(...wiping.map(v=>v.before)):null,
        }:{}),
        zeroTaggedBounded:zeroTagged.filter(v=>v.taggedXY<=test.distance+0.02).length,
        zeroTaggedClampSplit:zeroTagged.filter(v=>Math.abs(v.before-0.56)<0.002&&
          Math.abs(v.after-0.24)<0.002).length,
        maxZeroTaggedXY:zeroTagged.reduce((m,v)=>Math.max(m,v.taggedXY),0),
        matchingTotal:pairs.filter(v=>Math.abs(v.total-0.8)<0.002&&
          Math.abs(v.recovery-0.8)<0.002).length,
        boundedWipes:wiping.filter(v=>v.wipeXY<=test.distance+0.02&&
          v.before>=0.8*test.before/100-0.002).length,
        maxWipeXY:wiping.reduce((m,v)=>Math.max(m,v.wipeXY),0),
        maxWipeE:wiping.reduce((m,v)=>Math.max(m,v.wipeE),0),
        minAfter:wiping.length?Math.min(...wiping.map(v=>v.after)):null,
        maxAfter:wiping.length?Math.max(...wiping.map(v=>v.after)):null,
        matchingAfter:wiping.filter(v=>v.after>=0.8*test.after/100-0.002&&
          v.wipeE<=0.8*(100-test.before-test.after)/100+0.002&&
          Math.abs(v.before+v.wipeE+v.after-v.total)<0.002).length});
      console.log('MACHINE_WIPE_MOTION '+JSON.stringify(wipeReport.at(-1)));
    }
    const speedBudgetComparison=compareWipeBudgets(budgetWitnesses.get('20'),budgetWitnesses.get('40'));
    console.log('MACHINE_WIPE_SPEED_BUDGET_COMPARISON '+JSON.stringify(speedBudgetComparison));
    await writeFile(parityDir+'/machine-wipe-motion.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:wipeReport,speedBudgetComparison,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of wipeReport){
      assert.ok(test.pairs>=10,'Need actual same-layer paired retracts: '+JSON.stringify(test));
      assert.equal(test.matchingTotal,test.pairs,'Total E retract/recovery must match');
      if(test.enabled==='1'&&test.distance>0&&test.before===70&&test.after>=30){
        assert.equal(test.wiping,0,'Zero remaining budget must not emit negative-E XY');
        assert.ok(test.zeroTagged>=10,'Need observed tagged zero-E wipe XY, not just absent negative E');
        assert.equal(test.zeroTaggedBounded,test.zeroTagged,'Tagged wipe path bound must hold');
        assert.equal(test.zeroTaggedClampSplit,test.zeroTagged,'Effective 70/30 split must hold');
        if(test.expectedF!==undefined)assert.equal(test.matchingFeed,test.zeroTagged,
          'Every tagged zero-E wipe must have the expected commanded F: '+JSON.stringify(test));
        if(test.role){
          assert.equal(test.roleMissingWipeFeed,0,'Role-speed wipe must have actual modal F');
          assert.ok(test.roleMatching>=10&&test.roleDistinctMatchingFeeds.length>=2,
            'Need actual role-dependent speeds matching at least two distinct preceding deposition feeds: '+JSON.stringify(test));
          // This is a positive witness, not a claim that every final F is identical
          // to the pre-cooling writer state. Keep all unmatched counts in the report.
        }
      }else if(test.enabled==='1'&&test.distance>0&&test.before<100){
        assert.ok(test.wiping>=10,'Need actual simultaneous XY/negative E witnesses');
        assert.equal(test.boundedWipes,test.wiping,'Wipe path bound and minimum pre-retract must hold');
        assert.equal(test.matchingAfter,test.wiping,'Positive wipe witnesses must respect post-wipe reserve and remaining E budget');
        if(test.retractSpeed!==undefined){
          assert.equal(test.wiping,test.pairs,'Every paired retract in speed-budget fixture must have simultaneous XY/E');
          assert.equal(test.matchingSpeedBudget,test.wiping,'Actual tagged XY/E and F must respect upstream speed budget: '+JSON.stringify(test));
        }
      }else assert.equal(test.wiping,0,'No simultaneous XY/negative E expected in control');
    }
    assert.equal(speedBudgetComparison.slow,speedBudgetComparison.fast,'Speed-budget fixture must retain the same number of paths');
    assert.equal(speedBudgetComparison.matching,speedBudgetComparison.slow,
      'Matched path lengths must show half the concurrent E at twice the speed: '+JSON.stringify(speedBudgetComparison));
    const role=wipeReport.find(v=>v.role);
    const fixedFloor=wipeReport.find(v=>v.speed==='5'&&!v.role);
    assert.equal(role.pairs,fixedFloor.pairs,'Role and fixed-floor controls must retain paired retractions');
    assert.equal(role.zeroTagged,fixedFloor.zeroTagged,'Role and fixed-floor controls must retain tagged wipes');
    const exact=wipeReport.find(v=>v.before===70&&v.after===30&&v.enabled==='1');
    const clamped=wipeReport.find(v=>v.before===70&&v.after===60&&v.enabled==='1');
    assert.equal(clamped.pairs,exact.pairs,'Over-budget setting must preserve paired retraction count');
    assert.equal(clamped.zeroTagged,exact.zeroTagged,'Over-budget setting must preserve tagged zero-E witness count');
    delete rawOrca[5].enable_arc_fitting;
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','wipe','wipe_distance','retract_before_wipe','retract_after_wipe'])delete rawOrca[1][key];
    for(const key of ['travel_speed','role_based_wipe_speed','wipe_speed'])delete rawOrca[5][key];
    console.log('PASS: actual wipe and retract motion including explicit post-wipe reserve, tagged zero-E clamp, fixed modal feed and positive role-speed witnesses; unmatched role feeds remain reported');

    // Verify nullable filament wipe toggle and distance independently of the
    // machine settings using closed, tagged, actual zero-E XY wipe motions.
    const fwKeys=['filament_wipe','filament_wipe_distance'];
    const fwCases=[
      {name:'absent',machine:'1',parent:[null,null],child:[null,null],distance:2},
      {name:'inherited off',machine:'1',parent:['0',null],child:[null,null],distance:0},
      {name:'child nil clears off',machine:'1',parent:['0',null],child:['nil',null],distance:2},
      {name:'inherited short',machine:'1',parent:[null,'0.5'],child:[null,null],distance:0.5},
      {name:'child nil clears distance',machine:'1',parent:[null,'0.5'],child:[null,'nil'],distance:2},
      {name:'child zero distance',machine:'1',parent:[null,'0.5'],child:[null,'0'],distance:0},
      {name:'child enables machine off',machine:'0',parent:['0',null],child:['1',null],distance:2},
    ];
    const fwReport=[];
    Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
      deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0',
      wipe_distance:'2',retract_before_wipe:'70%',retract_after_wipe:'30%'});
    rawOrca[5].enable_arc_fitting='disabled';
    for(const test of fwCases){
      rawOrca[1].wipe=test.machine;
      for(const [record,values] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]])
        for(const [i,key] of fwKeys.entries()){
          delete record[key];
          if(values[i]!==null)record[key]=[values[i]];
        }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=wipeMotionWitness(code);
      const tagged=pairs.filter(isTaggedZeroWipe);
      fwReport.push({...test,pairs:pairs.length,tagged:tagged.length,
        matchingTotal:pairs.filter(v=>Math.abs(v.total-0.8)<0.002&&Math.abs(v.recovery-0.8)<0.002).length,
        concurrent:pairs.filter(v=>v.wipeXY>0.00001).length,
        actualTaggedXY:pairs.filter(v=>v.taggedXY>0.00001).length,
        bounded:tagged.filter(v=>v.taggedXY<=test.distance+0.02).length,
        maxDistance:tagged.reduce((m,v)=>Math.max(m,v.taggedXY),0)});
      console.log('FILAMENT_WIPE_MOTION '+JSON.stringify(fwReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-wipe-motion.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:fwReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of fwReport){
      assert.ok(test.pairs>=10,'Need real paired retracts: '+JSON.stringify(test));
      assert.equal(test.matchingTotal,test.pairs,'Preserve total and recovery E');
      assert.equal(test.concurrent,0,'Zero concurrent E budget');
      if(test.distance===0){
        assert.equal(test.actualTaggedXY,0,'Disabled or zero distance cannot move along tagged wipe');
      }else{
        assert.ok(test.tagged>=10,'Need real closed tagged wipe XY: '+JSON.stringify(test));
        assert.equal(test.bounded,test.tagged,'Every observed tagged wipe respects distance');
        assert.equal(test.actualTaggedXY,test.tagged,'Every tagged XY wipe must be a valid zero-E witness');
        assert.ok(Math.abs(test.maxDistance-test.distance)<0.02,'Fixture must witness configured cap: '+JSON.stringify(test));
      }
    }
    for(const record of rawOrca.slice(2,4))for(const key of fwKeys)delete record[key];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','wipe','wipe_distance','retract_before_wipe','retract_after_wipe'])delete rawOrca[1][key];
    delete rawOrca[5].enable_arc_fitting;
    console.log('PASS: native nullable filament wipe toggle and distance actual XY motion');

    // Keep the total retraction and zero concurrent-E budget fixed while
    // changing the two nullable filament percentages independently.
    const fpKeys=['filament_retract_before_wipe','filament_retract_after_wipe'];
    const fpCases=[
      {name:'absent',parent:[null,null],child:[null,null],before:70,after:30},
      {name:'inherited split',parent:['40%','60%'],child:[null,null],before:40,after:60},
      {name:'child nil clears both',parent:['40%','60%'],child:['nil','nil'],before:70,after:30},
      {name:'before only clamps after',parent:[null,null],child:['80%',null],before:80,after:20},
      {name:'after only sets reserve',parent:['40%',null],child:[null,'60%'],before:40,after:60},
      {name:'explicit zero before',parent:['40%','100%'],child:['0%',null],before:0,after:100},
    ];
    const fpReport=[];
    Object.assign(rawOrca[1],{retraction_length:'0.8',retraction_speed:'40',
      deretraction_speed:'40',retraction_minimum_travel:'0',z_hop:'0',
      wipe:'1',wipe_distance:'2',retract_before_wipe:'70%',retract_after_wipe:'30%'});
    rawOrca[5].enable_arc_fitting='disabled';
    for(const test of fpCases){
      for(const [record,values] of [[rawOrca[2],test.parent],[rawOrca[3],test.child]])
        for(const [i,key] of fpKeys.entries()){
          delete record[key];
          if(values[i]!==null)record[key]=[values[i]];
        }
      await uploadRawOrca();
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),/^PASS: 2 STL model\(s\)/);
      const code=await prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
      const pairs=wipeMotionWitness(code);
      const tagged=pairs.filter(isTaggedZeroWipe);
      const matching=tagged.filter(v=>v.taggedXY<=2.02&&
        Math.abs(v.before-0.8*test.before/100)<0.002&&
        Math.abs(v.after-0.8*test.after/100)<0.002&&
        Math.abs(v.total-0.8)<0.002&&Math.abs(v.recovery-0.8)<0.002).length;
      fpReport.push({...test,pairs:pairs.length,tagged:tagged.length,matching,
        concurrent:pairs.filter(v=>v.wipeXY>0.00001).length});
      console.log('FILAMENT_WIPE_PERCENT_MOTION '+JSON.stringify(fpReport.at(-1)));
    }
    await writeFile(parityDir+'/filament-wipe-percent-motion.json',
      JSON.stringify({fixture:'same two synthetic STL models; localhost only',
        cases:fpReport,desktop_native_parity:false,printer_ready:false},null,2));
    for(const test of fpReport){
      assert.ok(test.pairs>=10,'Need real paired retracts: '+JSON.stringify(test));
      assert.equal(test.tagged,test.pairs,'Every pair must have closed tagged zero-E XY: '+JSON.stringify(test));
      assert.equal(test.concurrent,0,'No simultaneous negative E expected');
      assert.equal(test.matching,test.pairs,'Effective pre/post E split and total/recovery must match: '+JSON.stringify(test));
    }
    for(const record of rawOrca.slice(2,4))for(const key of fpKeys)delete record[key];
    for(const key of ['retraction_length','retraction_speed','deretraction_speed',
      'retraction_minimum_travel','z_hop','wipe','wipe_distance','retract_before_wipe','retract_after_wipe'])delete rawOrca[1][key];
    delete rawOrca[5].enable_arc_fitting;
    console.log('PASS: native nullable filament wipe percentage split actual XY/E motion');

    // Selecting a native bed without raw Orca profiles must never fall back
    // to generic PLA output while silently ignoring the selected heater.
    await prepare.locator('#lab-orca-profiles').setInputFiles([]);
    await prepare.locator('#lab-orca-plate').selectOption('textured');
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() =>
      (document.querySelector('#lab-status')?.textContent||'').startsWith('FAILED slicing:'),
      null,{timeout:120000});
    assert.match(await prepare.locator('#lab-status').innerText(),
      /Explicit bed selection requires a raw Orca profile collection/);
    assert.equal(await prepare.locator('#lab-download').isVisible(),false);
    console.log('PASS: explicit bed selection without profiles fails closed; no test G-code download');

    // Geometry-only OBJ is now converted into bounded binary STL locally,
    // then passed to the SAME accepted OrcaSlicer WASM engine. Materials and
    // OBJ units remain outside this diagnostic acceptance scope.
    await prepare.locator('#lab-orca-plate').selectOption('none');
    await prepare.locator('#lab-orca-filament-variant').fill('');
    await prepare.locator('#lab-preset-bundle').setInputFiles([]);
    await prepare.locator('#lab-process').setInputFiles([]);
    await prepare.locator('#remove-object').click();
    await prepare.locator('#remove-object').click();
    await prepare.locator('#object-count').getByText('0 objects').waitFor({timeout:30000});
    const cubeObj = [
      'v 0 0 0','v 20 0 0','v 20 20 0','v 0 20 0',
      'v 0 0 20','v 20 0 20','v 20 20 20','v 0 20 20',
      'f 1 4 3 2','f 5 6 7 8','f 1 2 6 5',
      'f 2 3 7 6','f 3 4 8 7','f 4 1 5 8',
    ].join('\n');
    await prepare.locator('#model-file').setInputFiles({
      name:'cube-from-obj.obj',mimeType:'text/plain',buffer:Buffer.from(cubeObj),
    });
    await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
    assert.equal(await prepare.locator('#lab-slice').isEnabled(),true);
    await prepare.locator('#lab-slice').click();
    await prepare.waitForFunction(() => {
      const s=document.querySelector('#lab-status')?.textContent||'';
      return s.startsWith('PASS:') || s.startsWith('FAILED');
    },null,{timeout:120000});
    const objStatus=await prepare.locator('#lab-status').innerText();
    assert.match(objStatus,/^PASS: 1 STL\/OBJ mesh model\(s\)/);
    assert.equal(await prepare.locator('#lab-download').isVisible(),true);
    const objGcode=await prepare.locator('#lab-download').evaluate(async link=>
      await (await fetch(link.href)).text());
    const objPaths=parseGcodeToolpaths(objGcode);
    assert.ok(objPaths.layers.length>=3 && objPaths.extrusions>100,
      'OBJ geometry must produce actual multilayer native G-code deposition');
    console.log('PASS: OBJ displayed in Prepare -> bounded mesh-only STL conversion -> real WASM multilayer G-code ('+
      objPaths.layers.length+' layers, '+objPaths.extrusions+' extrusion segments; not print-ready)');

    // The pinned Orca documentation describes a narrow classic-wall gap
    // between perimeters. Probe a watertight 1.5 mm hollow ring rather than
    // assuming that an unrelated solid wedge contains gap-fill toolpaths.
    // This shape remains diagnostic-only; wall-generation mode is not proven.
    await prepare.locator('#remove-object').click();
    await prepare.locator('#object-count').getByText('0 objects').waitFor();
    await prepare.locator('#model-file').setInputFiles({
      name:'gap-test-ring.obj',mimeType:'text/plain',
      buffer:Buffer.from(makeGapRingObj()),
    });
    await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
    const gapSettings={
      layer_height:0.3,wall_loops:2,outer_wall_speed:5,
      inner_wall_speed:8,travel_speed:20,sparse_infill_density:35,
      // Explicit classic walls can expose narrow-perimeter gap fill that
      // Arachne's adaptive width might absorb. This is a diagnostic probe,
      // not evidence of gap paths until feature-tagged G-code confirms them.
      wall_generator:'classic',gap_fill_target:'everywhere',
    };
    const sliceRing=async(name,settings,expectedStatus=/^PASS: 1 STL\/OBJ mesh model\(s\)/)=>{
      await prepare.locator('#lab-process').setInputFiles({
        name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(settings)),
      });
      await prepare.locator('#lab-slice').click();
      await prepare.waitForFunction(()=>{
        const status=document.querySelector('#lab-status')?.textContent||'';
        return status.startsWith('PASS:')||status.startsWith('FAILED');
      },null,{timeout:120000});
      assert.match(await prepare.locator('#lab-status').innerText(),expectedStatus);
      return prepare.locator('#lab-download').evaluate(async link=>
        await(await fetch(link.href)).text());
    };
    const ringBaseline=await sliceRing('gap-ring-baseline.json',gapSettings);
    const ringSlow=await sliceRing('gap-ring-slow.json',
      {...gapSettings,gap_infill_speed:2});
    const baselineFeeds=positiveExtrusionFeedrates(ringBaseline);
    const candidateFeeds=positiveExtrusionFeedrates(ringSlow);
    const newSlowFeeds=candidateFeeds.filter(f=>f>0&&f<=150&&
      !baselineFeeds.some(baseline=>Math.abs(baseline-f)<0.01));
    // Any new low F in generic extrusion is insufficient evidence of gap
    // speed support. An explicit ;TYPE: or ;FEATURE: marker must accompany
    // actual positive-E geometry before accepting a feature-specific PASS.
    const taggedGapMoves=code=>parseGcodeToolpaths(code).layers.flatMap(layer=>layer.segments)
      .filter(segment=>segment.extrusion&&
        (segment.feature==='gap infill'||segment.feature==='gap fill')&&
        Number.isFinite(segment.feedrateMmMin)&&segment.feedrateMmMin>0);
    const baselineGap=taggedGapMoves(ringBaseline);
    const candidateGap=taggedGapMoves(ringSlow);
    const gapRates=moves=>[...new Set(moves.map(s=>
      Math.round(s.feedrateMmMin*100)/100))].sort((a,b)=>a-b);
    const baselineGapFeeds=gapRates(baselineGap);
    const candidateGapFeeds=gapRates(candidateGap);
    const newSlowGapFeeds=candidateGapFeeds.filter(f=>f<=150&&
      !baselineGapFeeds.some(v=>Math.abs(v-f)<0.01));
    const verified=baselineGap.length>0&&candidateGap.length>0&&
      newSlowGapFeeds.length>0;
    const status=verified?'observed_tagged_gap_feedrate_effect':
      candidateGap.length>0||baselineGap.length>0?
      'gap_paths_observed_but_feedrate_unverified':
      newSlowFeeds.length>0?'inconclusive_unattributed_feedrate_change':
      'inconclusive_no_tagged_gap_paths';
    const gapReport={
      fixture:'watertight 40 x 40 x 8 mm OBJ ring with 1.5 mm walls (localhost only)',
      explicit_wall_generator:'classic',explicit_gap_fill_target:'everywhere',
      setting:'gap_infill_speed',candidate_mm_s:2,
      baseline_feedrates_mm_min:baselineFeeds,
      candidate_feedrates_mm_min:candidateFeeds,
      new_slow_feedrates_mm_min:newSlowFeeds,
      baseline_tagged_gap_extrusion_segments:baselineGap.length,
      candidate_tagged_gap_extrusion_segments:candidateGap.length,
      baseline_tagged_gap_feedrates_mm_min:baselineGapFeeds,
      candidate_tagged_gap_feedrates_mm_min:candidateGapFeeds,
      new_slow_tagged_gap_feedrates_mm_min:newSlowGapFeeds,
      result:status,native_desktop_parity:false,printer_safe:false,
    };
    await writeFile(parityDir+'/gap-ring-feature-diagnostic.json',
      JSON.stringify(gapReport,null,2)+'\n');
    console.log('GAP_RING_DIAGNOSTIC '+JSON.stringify(gapReport));
    // Classic/everywhere produced tagged gap deposition in the accepted
    // pinned Chrome run. Regressions must now FAIL rather than returning an
    // inconclusive green CI, including if only unrelated feedrates change.
    assert.ok(baselineGap.length>0 && candidateGap.length>0,
      'Expected real tagged gap-fill deposition in BOTH classic-mode slices: '+
      JSON.stringify(gapReport));
    assert.ok(verified && newSlowGapFeeds.some(f=>Math.abs(f-120)<0.01),
      'Expected target gap-feature extrusion feedrate F120 (2 mm/s): '+
      JSON.stringify(gapReport));
    console.log('PASS: tagged WASM gap-fill extrusion responds with F120 when gap_infill_speed=2; '+
      'baseline/candidate feature segments='+baselineGap.length+'/'+candidateGap.length);


    // Pinned classic thin walls are emitted as external perimeters.
    // Connected 0.30 mm wide, 12 mm long spur on a 10 mm square body;
    // explicit triangles (not concave OBJ n-gons) form a closed prism.
    {
      const xy=[[0,0],[10,0],[10,4.85],[22,4.85],[22,5.15],[10,5.15],[10,10],[0,10]];
      const cap=[[0,1,2],[0,2,5],[0,5,6],[0,6,7],[2,3,4],[2,4,5]];
      const obj=[0,3].flatMap(z=>xy.map(([x,y])=>'v '+x+' '+y+' '+z));
      for(const [a,b,c] of cap){
        obj.push('f '+[c+1,b+1,a+1].join(' '));
        obj.push('f '+[a+9,b+9,c+9].join(' '));
      }
      for(let i=0;i<xy.length;i++){
        const j=(i+1)%xy.length;
        obj.push('f '+[i+1,j+1,j+9].join(' '),'f '+[i+1,j+9,i+9].join(' '));
      }
      await prepare.locator('#remove-object').click();
      await prepare.locator('#object-count').getByText('0 objects').waitFor();
      await prepare.locator('#model-file').setInputFiles({
        name:'classic-thin-wall-spur.obj',mimeType:'text/plain',buffer:Buffer.from(obj.join('\n')+'\n'),
      });
      await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
      const settings={layer_height:0.2,initial_layer_print_height:0.2,wall_loops:2,
        wall_generator:'classic',line_width:0.42,outer_wall_line_width:0.42,
        inner_wall_line_width:0.42,outer_wall_speed:12,inner_wall_speed:16,
        travel_speed:50,sparse_infill_density:20};
      const outer=code=>{
        const p=parseGcodeToolpaths(code);
        assert.equal(p.skippedMalformedMotion,0);
        assert.equal(p.skippedArcs,0);
        return p.layers.flatMap(layer=>layer.segments).filter(s=>
          s.feature==='outer wall'&&s.extrusion&&s.sourceMotion==='G1'&&
          [s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)&&
          s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<0.0005&&s.z2>=0.4-0.0005&&
          Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
      };
      const off=outer(await sliceRing('classic-thin-wall-off.json',{...settings,detect_thin_wall:'0'}));
      const on=outer(await sliceRing('classic-thin-wall-on.json',{...settings,detect_thin_wall:'1'}));
      assert.ok(off.length>=12&&on.length>=12,'Both slices require actual outer-wall deposition');
      // The same geometry is not moved. Relative X from the broad body's
      // left outer wall removes the global bed offset. Clip crossing strokes
      // at the distal threshold rather than requiring both endpoints inside.
      const left=segments=>segments.reduce((x,s)=>Math.min(x,s.x1,s.x2),Infinity);
      const x0=left(off),cut=x0+12;
      assert.ok(Math.abs(left(on)-x0)<0.25,'Broad body reference shifted unexpectedly');
      const summary=segments=>{
        const body=segments.filter(s=>Math.max(s.x1,s.x2)<x0+8);
        const distalLength=s=>{
          const lo=Math.min(s.x1,s.x2),hi=Math.max(s.x1,s.x2);
          const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
          return hi<=cut?0:lo>=cut?len:len*(hi-cut)/(hi-lo);
        };
        const spur=segments.filter(s=>distalLength(s)>0.001);
        const levels=ss=>[...new Set(ss.map(s=>Math.round(s.z2*1000)))].sort((a,b)=>a-b);
        return {body_strokes:body.length,body_z_um:levels(body),spur_strokes:spur.length,
          spur_z_um:levels(spur),spur_xy_mm:spur.reduce((n,s)=>n+distalLength(s),0)};
      };
      const report={off:summary(off),on:summary(on),native_desktop_parity:false,printer_ready:false};
      await writeFile(parityDir+'/classic-thin-wall-deposition.json',JSON.stringify(report,null,2)+'\n');
      console.log('CLASSIC_THIN_WALL_DEPOSITION '+JSON.stringify(report));
      assert.ok(report.off.body_z_um.length>=3&&report.on.body_strokes>=12,
        'Broad body needs real multilayer control deposition');
      assert.deepEqual(report.off.body_z_um,report.on.body_z_um,'Broad body layer cadence must remain fixed');
      assert.equal(report.off.spur_strokes,0,'Disabled classic thin wall must not deposit distal spur');
      assert.ok(report.on.spur_z_um.length>=3&&report.on.spur_xy_mm>5,
        'Enabled classic thin wall must deposit actual tagged distal spur strokes');
      console.log('PASS: classic thin-wall switch adds real distal outer-wall deposition; not native parity');
    }

    // A single ordinary cube isolates chronological wall order from thin-wall,
    // brim-first-layer and multiple-island effects. Inspect actual positive-E
    // strokes in parser insertion order, NOT just comments or role totals.
    {
      await prepare.locator('#remove-object').click();
      await prepare.locator('#object-count').getByText('0 objects').waitFor();
      await prepare.locator('#model-file').setInputFiles({
        name:'wall-order-cube.stl',mimeType:'model/stl',buffer:cube,
      });
      await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
      const settings={layer_height:0.2,initial_layer_print_height:0.2,wall_loops:2,
        wall_generator:'classic',line_width:0.42,outer_wall_line_width:0.42,
        inner_wall_line_width:0.42,outer_wall_speed:12,inner_wall_speed:16,
        travel_speed:50,sparse_infill_density:20,top_shell_layers:2,bottom_shell_layers:2};
      const summarize=code=>{
        const p=parseGcodeToolpaths(code);
        assert.equal(p.skippedMalformedMotion,0);
        assert.equal(p.skippedArcs,0);
        const layers=[];
        for(const layer of p.layers){
          const strokes=layer.segments.filter(s=>s.extrusion&&s.sourceMotion==='G1'&&
            (s.feature==='outer wall'||s.feature==='inner wall')&&
            [s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)&&
            s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<0.0005&&s.z2>1&&s.z2<19&&
            Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
          if(!strokes.length)continue;
          const roles=strokes.map(s=>s.feature);
          assert.ok(roles.includes('inner wall')&&roles.includes('outer wall'),
            'Both wall roles must deposit in each sampled interior layer');
          layers.push({z_um:Math.round(strokes[0].z2*1000),first:roles[0],
            inner:roles.filter(r=>r==='inner wall').length,outer:roles.filter(r=>r==='outer wall').length});
        }
        return layers;
      };
      const innerFirst=summarize(await sliceRing('wall-order-inner-first.json',
        {...settings,wall_sequence:'inner wall/outer wall'},/^PASS: 1 STL model\(s\)/));
      const outerFirst=summarize(await sliceRing('wall-order-outer-first.json',
        {...settings,wall_sequence:'outer wall/inner wall'},/^PASS: 1 STL model\(s\)/));
      const report={inner_first:innerFirst,outer_first:outerFirst,native_desktop_parity:false,printer_ready:false};
      await writeFile(parityDir+'/classic-wall-order.json',JSON.stringify(report,null,2)+'\n');
      console.log('CLASSIC_WALL_ORDER '+JSON.stringify({inner_layers:innerFirst.length,outer_layers:outerFirst.length,
        inner_first_matches:innerFirst.filter(l=>l.first==='inner wall').length,
        outer_first_matches:outerFirst.filter(l=>l.first==='outer wall').length}));
      assert.ok(innerFirst.length>=10&&outerFirst.length>=10,'Need multiple interior layers');
      assert.deepEqual(innerFirst.map(l=>l.z_um),outerFirst.map(l=>l.z_um),'Wall layer cadence changed');
      assert.ok(innerFirst.every(l=>l.first==='inner wall'),'Inner/outer must start with actual inner deposition');
      assert.ok(outerFirst.every(l=>l.first==='outer wall'),'Outer/inner must start with actual outer deposition');
      console.log('PASS: actual classic wall deposition order responds to native enum; no native parity asserted');

      // Three classic walls: the pinned sandwich algorithm places the deeper
      // inner loop before the outer loop and the adjacent inner loop after it.
      // Keep this separate from the established two-wall gate above.
      const summarizeThree=code=>{
        const p=parseGcodeToolpaths(code);
        assert.equal(p.skippedMalformedMotion,0);
        assert.equal(p.skippedArcs,0);
        const layers=[];
        for(const layer of p.layers){
          const strokes=layer.segments.filter(s=>s.extrusion&&s.sourceMotion==='G1'&&
            (s.feature==='outer wall'||s.feature==='inner wall')&&
            [s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)&&
            s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<0.0005&&s.z2>1&&s.z2<19&&
            Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
          if(!strokes.length)continue;
          const runs=[];
          for(const s of strokes){
            if(runs.at(-1)?.role!==s.feature)runs.push({role:s.feature,strokes:[]});
            runs.at(-1).strokes.push(s);
          }
          layers.push({z_um:Math.round(strokes[0].z2*1000),runs:runs.map(run=>{
            const xs=run.strokes.flatMap(s=>[s.x1,s.x2]);
            const ys=run.strokes.flatMap(s=>[s.y1,s.y2]);
            return {role:run.role,count:run.strokes.length,
              span_x_um:Math.round((Math.max(...xs)-Math.min(...xs))*1000),
              span_y_um:Math.round((Math.max(...ys)-Math.min(...ys))*1000)};
          })});
        }
        return layers;
      };
      const modes=['inner wall/outer wall','outer wall/inner wall','inner-outer-inner wall'];
      const results=[];
      for(let i=0;i<modes.length;i++){
        results.push(summarizeThree(await sliceRing('wall-order-three-'+i+'.json',
          {...settings,wall_loops:3,wall_sequence:modes[i]},/^PASS: 1 STL model\(s\)/)));
      }
      const expected=['inner wall|outer wall','outer wall|inner wall','inner wall|outer wall|inner wall'];
      const observed=results.map((layers,i)=>({mode:modes[i],layers:layers.length,
        role_matches:layers.filter(l=>l.runs.map(r=>r.role).join('|')===expected[i]).length}));
      const hasNestedSpans=l=>{
        if(l.runs.length!==3)return false;
        const [deep,outer,adjacent]=l.runs;
        return ['span_x_um','span_y_um'].every(k=>
          outer[k]>adjacent[k]+100&&adjacent[k]>deep[k]+100&&deep[k]>0);
      };
      const nestedMatches=results[2].filter(hasNestedSpans).length;
      await writeFile(parityDir+'/classic-three-wall-order.json',JSON.stringify({
        modes,results,observed,nested_matches:nestedMatches,native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('CLASSIC_THREE_WALL_ORDER '+JSON.stringify({observed,nested_matches:nestedMatches}));
      for(let i=0;i<results.length;i++){
        assert.ok(results[i].length>=10,'Need multiple three-wall interior layers');
        assert.deepEqual(results[i].map(l=>l.z_um),results[0].map(l=>l.z_um),'Three-wall cadence changed');
        assert.equal(observed[i].role_matches,results[i].length,'Unexpected three-wall chronological role runs: '+modes[i]);
      }
      assert.equal(nestedMatches,results[2].length,
        'Sandwich must deposit the deeper inner loop, outer loop, then adjacent inner loop');
      console.log('PASS: classic three-wall sandwich role and nested-span witness; no native parity asserted');

      // Independent surface toggles on the same flat-topped cube, with
      // nonzero top/bottom shells and explicit classic two-wall mode.
      const surfaceLayers=code=>{
        const p=parseGcodeToolpaths(code);
        assert.equal(p.skippedMalformedMotion,0);
        assert.equal(p.skippedArcs,0);
        const layers=[];
        for(const layer of p.layers){
          const strokes=layer.segments.filter(s=>s.extrusion&&s.sourceMotion==='G1'&&
            (s.feature==='outer wall'||s.feature==='inner wall')&&
            [s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)&&
            s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<0.0005&&
            Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
          if(!strokes.length)continue;
          const length=role=>strokes.filter(s=>s.feature===role)
            .reduce((total,s)=>total+Math.hypot(s.x2-s.x1,s.y2-s.y1),0);
          layers.push({z_um:Math.round(strokes[0].z2*1000),
            inner_mm:length('inner wall'),outer_mm:length('outer wall')});
        }
        return layers.sort((a,b)=>a.z_um-b.z_um);
      };
      const surfaceResults=[];
      for(const [top,first] of [['0','0'],['1','0'],['0','1']]){
        const code=await sliceRing('single-wall-surfaces-'+top+first+'.json',
          {...settings,wall_sequence:'inner wall/outer wall',
            only_one_wall_top:top,only_one_wall_first_layer:first},/^PASS: 1 STL model\(s\)/);
        surfaceResults.push(surfaceLayers(code));
      }
      const [bothOff,topOnly,firstOnly]=surfaceResults;
      await writeFile(parityDir+'/classic-single-wall-surfaces.json',JSON.stringify({
        both_off:bothOff,top_only:topOnly,first_only:firstOnly,
        native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('CLASSIC_SINGLE_WALL_SURFACES '+JSON.stringify(surfaceResults.map(layers=>({
        layers:layers.length,first:layers[0],last:layers.at(-1)
      }))));
      assert.ok(bothOff.length>=10,'Need first, last and interior wall layers');
      for(const layers of surfaceResults){
        assert.deepEqual(layers.map(l=>l.z_um),bothOff.map(l=>l.z_um),'Surface toggle changed wall Z cadence');
        assert.ok(layers.every(l=>l.outer_mm>1),'Outer wall must remain present');
      }
      assert.ok(bothOff[0].inner_mm>1&&bothOff.at(-1).inner_mm>1,'Both-off control must have inner walls at both ends');
      assert.equal(topOnly.at(-1).inner_mm,0,'Top-only must remove the last-layer inner wall');
      assert.equal(firstOnly[0].inner_mm,0,'First-only must remove the first-layer inner wall');
      assert.ok(topOnly[0].inner_mm>1&&firstOnly.at(-1).inner_mm>1,'Opposite surface must retain its inner wall');
      for(let i=1;i<bothOff.length-1;i++){
        assert.ok(bothOff[i].inner_mm>1&&topOnly[i].inner_mm>1&&firstOnly[i].inner_mm>1,
          'Interior of flat cube must retain inner walls');
      }
      console.log('PASS: independent top and first layer classic single-wall deposition; not native parity');

      // Complete the nonzero-shell factorial, then compare matched zero-shell
      // controls. The source-pinned has_*_shell_layers gates depend on layer
      // count, not fill density. Never infer a wall effect from a profile echo.
      const bothOn=surfaceLayers(await sliceRing('single-wall-surfaces-11.json',
        {...settings,wall_sequence:'inner wall/outer wall',
          only_one_wall_top:'1',only_one_wall_first_layer:'1'},/^PASS: 1 STL model\(s\)/));
      const assertCadence=(actual,control)=>{
        assert.deepEqual(actual.map(l=>l.z_um),control.map(l=>l.z_um),
          'Single-wall shell gate changed wall Z cadence');
        assert.ok(actual.every(l=>l.outer_mm>1),'Outer wall must remain present');
      };
      assertCadence(bothOn,bothOff);
      assert.equal(bothOn[0].inner_mm,0,'Both-on must remove first-layer inner wall');
      assert.equal(bothOn.at(-1).inner_mm,0,'Both-on must remove last-layer inner wall');
      assert.ok(bothOn.slice(1,-1).every(l=>l.inner_mm>1),'Both-on must retain interior inner walls');
      const gated=[];
      for(const [topShell,bottomShell] of [[0,2],[2,0]]){
        const shellSettings={...settings,wall_sequence:'inner wall/outer wall',
          top_shell_layers:topShell,bottom_shell_layers:bottomShell,
          top_shell_thickness:0,bottom_shell_thickness:0};
        const pair=[];
        for(const toggle of ['0','1']){
          pair.push(surfaceLayers(await sliceRing('single-wall-shell-'+topShell+bottomShell+'-'+toggle+'.json',
            {...shellSettings,only_one_wall_top:toggle,only_one_wall_first_layer:toggle},
            /^PASS: 1 STL model\(s\)/)));
        }
        const [off,on]=pair;
        assert.ok(off.length>=10,'Zero-shell control must contain first, last and interior walls');
        assertCadence(off,bothOff);
        assertCadence(on,off);
        assert.ok(off.every(l=>l.inner_mm>1),'Zero-shell OFF control must have actual inner deposition');
        for(let i=0;i<off.length;i++){
          const remove=(i===0&&bottomShell>0)||(i===off.length-1&&topShell>0);
          if(remove)assert.equal(on[i].inner_mm,0,'Nonzero shell must permit the corresponding single-wall toggle');
          else assert.ok(Math.abs(on[i].inner_mm-off[i].inner_mm)<0.0001,
            'Disabled shell or interior must preserve inner-wall XY length');
          assert.ok(Math.abs(on[i].outer_mm-off[i].outer_mm)<0.0001,
            'Outer-wall XY length must remain unchanged');
        }
        gated.push({top_shell_layers:topShell,bottom_shell_layers:bottomShell,off,on});
      }
      await writeFile(parityDir+'/classic-single-wall-shell-gates.json',JSON.stringify({
        both_on:bothOn,gated,native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('CLASSIC_SINGLE_WALL_SHELL_GATES '+JSON.stringify(gated.map(g=>({
        top:g.top_shell_layers,bottom:g.bottom_shell_layers,layers:g.on.length,
        off_first:g.off[0],on_first:g.on[0],off_last:g.off.at(-1),on_last:g.on.at(-1)
      }))));
      console.log('PASS: classic simultaneous toggles and independent zero-shell gates; not native parity');

      // Arachne has a separate perimeter generator; do not infer its behavior
      // from the classic result. Test the flat cube before stepped surfaces.
      const arachneResults=[];
      for(const [top,first] of [['0','0'],['1','0'],['0','1'],['1','1']]){
        const code=await sliceRing('arachne-single-wall-'+top+first+'.json',
          {...settings,wall_generator:'arachne',wall_sequence:'inner wall/outer wall',
            only_one_wall_top:top,only_one_wall_first_layer:first},/^PASS: 1 STL model\(s\)/);
        arachneResults.push({top,first,layers:surfaceLayers(code)});
      }
      const arachneControl=arachneResults[0].layers;
      const arachneSummary=arachneResults.map(({top,first,layers})=>({
        top,first,layers:layers.length,first_layer:layers[0],last_layer:layers.at(-1),
        interior_with_inner:layers.slice(1,-1).filter(l=>l.inner_mm>1).length
      }));
      await writeFile(parityDir+'/arachne-single-wall-surfaces.json',JSON.stringify({
        results:arachneResults,native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('ARACHNE_SINGLE_WALL_SURFACES '+JSON.stringify(arachneSummary));
      assert.ok(arachneControl.length>=10&&arachneControl.every(l=>l.inner_mm>1),
        'Arachne control must deposit actual inner walls on all cube layers');
      for(const {top,first,layers} of arachneResults){
        assertCadence(layers,arachneControl);
        assert.equal(layers[0].inner_mm===0,first==='1',
          'Arachne first layer must follow its own toggle');
        assert.equal(layers.at(-1).inner_mm===0,top==='1',
          'Arachne final layer must follow its own toggle');
        if(first==='0')assert.ok(layers[0].inner_mm>1,'Arachne first-layer inner deposition missing');
        if(top==='0')assert.ok(layers.at(-1).inner_mm>1,'Arachne top-layer inner deposition missing');
        assert.ok(layers.slice(1,-1).every(l=>l.inner_mm>1),
          'Arachne flat cube must retain interior inner deposition');
      }
      console.log('PASS: Arachne independent and simultaneous flat-cube surface toggles; not native parity');

      // Arachne uses its own shell gates. Compare matched OFF/OFF and
      // ON/ON profiles; explicitly disable minimum shell thickness.
      const arachneGated=[];
      for(const [topShell,bottomShell] of [[0,2],[2,0],[0,0]]){
        const shellSettings={...settings,wall_generator:'arachne',
          wall_sequence:'inner wall/outer wall',
          top_shell_layers:topShell,bottom_shell_layers:bottomShell,
          top_shell_thickness:0,bottom_shell_thickness:0};
        const pair=[];
        for(const toggle of ['0','1']){
          pair.push(surfaceLayers(await sliceRing('arachne-single-wall-shell-'+topShell+bottomShell+'-'+toggle+'.json',
            {...shellSettings,only_one_wall_top:toggle,only_one_wall_first_layer:toggle},
            /^PASS: 1 STL model\(s\)/)));
        }
        arachneGated.push({top_shell_layers:topShell,bottom_shell_layers:bottomShell,
          off:pair[0],on:pair[1]});
      }
      await writeFile(parityDir+'/arachne-single-wall-shell-gates.json',JSON.stringify({
        gated:arachneGated,native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('ARACHNE_SINGLE_WALL_SHELL_GATES '+JSON.stringify(arachneGated.map(g=>({
        top:g.top_shell_layers,bottom:g.bottom_shell_layers,layers:g.on.length,
        off_first:g.off[0],on_first:g.on[0],off_last:g.off.at(-1),on_last:g.on.at(-1)
      }))));
      for(const {top_shell_layers:topShell,bottom_shell_layers:bottomShell,off,on} of arachneGated){
        assertCadence(off,arachneControl);
        assertCadence(on,off);
        assert.ok(off.every(l=>l.inner_mm>1),'Arachne shell OFF control must deposit inner walls');
        for(let i=0;i<off.length;i++){
          const remove=(i===0&&bottomShell>0)||(i===off.length-1&&topShell>0);
          if(remove)assert.equal(on[i].inner_mm,0,'Arachne nonzero shell must permit its surface toggle');
          else assert.ok(on[i].inner_mm>1,'Arachne zero shell or interior must retain inner deposition');
          // When both shell counts are zero, both toggles are ineffective
          // in upstream; all wall-role XY lengths must match the control.
          if(topShell===0&&bottomShell===0){
            for(const role of ['inner_mm','outer_mm']){
              assert.ok(Math.abs(on[i][role]-off[i][role])<0.0001,
                'Arachne both-zero shell gates must preserve '+role);
            }
          }
        }
      }
      console.log('PASS: Arachne independent zero-shell gates and both-zero no-op; not native parity');

      // On the unchanged flat cube, compare the start of the first actual
      // outer-wall extrusion in each interior layer. This is a bounded
      // seam-location proxy (not the internal native seam candidate).
      // Pinned SeamPlacer.cpp prefers larger Y for Rear, whereas Random
      // selects a position along viable edges using a coordinate-derived seed.
      const seamStarts=code=>{
        const p=parseGcodeToolpaths(code);
        assert.equal(p.skippedMalformedMotion,0);
        assert.equal(p.skippedArcs,0);
        const layers=[];
        for(const layer of p.layers){
          const outer=layer.segments.filter(s=>s.feature==='outer wall'&&
            s.extrusion&&s.sourceMotion==='G1'&&
            [s.x1,s.x2,s.y1,s.y2,s.z1,s.z2,s.commandedPositiveEMm].every(Number.isFinite)&&
            s.commandedPositiveEMm>0&&Math.abs(s.z2-s.z1)<0.0005&&s.z2>1&&s.z2<19&&
            Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
          if(!outer.length)continue;
          const xs=outer.flatMap(s=>[s.x1,s.x2]),ys=outer.flatMap(s=>[s.y1,s.y2]);
          const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
          assert.ok(maxX-minX>19&&maxY-minY>19,'Need full outer cube contour');
          const first=outer[0];
          layers.push({z_um:Math.round(first.z2*1000),start_x_mm:first.x1,start_y_mm:first.y1,
            min_x_mm:minX,max_x_mm:maxX,min_y_mm:minY,max_y_mm:maxY,
            rear_offset_mm:maxY-first.y1});
        }
        return layers;
      };
      const seamSettings={...settings,wall_sequence:'inner wall/outer wall'};
      const rear=seamStarts(await sliceRing('seam-back.json',
        {...seamSettings,seam_position:'back'},/^PASS: 1 STL model\(s\)/));
      const random=seamStarts(await sliceRing('seam-random.json',
        {...seamSettings,seam_position:'random'},/^PASS: 1 STL model\(s\)/));
      const summary=layers=>({layers:layers.length,
        rear_band:layers.filter(l=>l.rear_offset_mm<=1).length,
        front_half:layers.filter(l=>l.start_y_mm<(l.min_y_mm+l.max_y_mm)/2).length,
        distinct_starts:new Set(layers.map(l=>[Math.round(l.start_x_mm*10),Math.round(l.start_y_mm*10)].join(','))).size});
      const seamReport={rear:summary(rear),random:summary(random)};
      await writeFile(parityDir+'/classic-seam-starts.json',JSON.stringify({
        ...seamReport,rear_layers:rear,random_layers:random,native_desktop_parity:false,printer_ready:false
      },null,2)+'\n');
      console.log('CLASSIC_SEAM_STARTS '+JSON.stringify(seamReport));
      assert.ok(rear.length>=30&&random.length>=30,'Need multiple real outer contours');
      assert.deepEqual(rear.map(l=>l.z_um),random.map(l=>l.z_um),'Seam mode must preserve wall Z cadence');
      for(let i=0;i<rear.length;i++){
        for(const k of ['min_x_mm','max_x_mm','min_y_mm','max_y_mm'])
          assert.ok(Math.abs(rear[i][k]-random[i][k])<0.25,'Seam mode must preserve cube bounds: '+k);
      }
      assert.equal(seamReport.rear.rear_band,rear.length,'Rear mode must begin near the high-Y edge');
      assert.ok(seamReport.random.front_half>=5&&seamReport.random.distinct_starts>=5,
        'Random mode must produce varied outer starts, including the front half');
      console.log('PASS: classic rear and random modes change actual outer-wall start locations; not native parity');
    }

    // A through-tunnel bridge arch gives the slicer a real unsupported roof.
    // Unlike the earlier two cubes this shape has a geometric bridge region,
    // but evidence must still come from tagged positive-E native G-code.
    await prepare.locator('#remove-object').click();
    await prepare.locator('#object-count').getByText('0 objects').waitFor();
    await prepare.locator('#model-file').setInputFiles({
      name:'bridge-arch-diagnostic.obj',mimeType:'text/plain',
      buffer:Buffer.from(makeBridgeArchObj()),
    });
    await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
    const bridgeSettings={
      layer_height:0.25,wall_loops:2,outer_wall_speed:12,
      inner_wall_speed:16,travel_speed:50,sparse_infill_density:20,
      wall_generator:'classic',bridge_speed:40,
    };
    const bridgeBaseline=await sliceRing('bridge-arch-baseline.json',bridgeSettings);
    const bridgeSlow=await sliceRing('bridge-arch-2mm-s.json',
      {...bridgeSettings,bridge_speed:2});
    const bridgeBaselinePaths=parseGcodeToolpaths(bridgeBaseline);
    const bridgeSlowPaths=parseGcodeToolpaths(bridgeSlow);
    assert.ok(bridgeBaselinePaths.extrusions>50&&bridgeSlowPaths.extrusions>50,
      'Bridge arch must produce real multilayer deposited G-code in BOTH runs');
    const allSegments=paths=>paths.layers.flatMap(layer=>layer.segments);
    const bridgeReport={
      fixture:'watertight 40x20x15 mm OBJ arch; 16x20 mm open tunnel to Z10',
      setting:'bridge_speed',baseline_mm_s:40,candidate_mm_s:2,
      ...auditBridgeSpeedSegments(allSegments(bridgeBaselinePaths),
        allSegments(bridgeSlowPaths),120),
      baseline_layers:bridgeBaselinePaths.layers.length,
      candidate_layers:bridgeSlowPaths.layers.length,
      baseline_total_extrusions:bridgeBaselinePaths.extrusions,
      candidate_total_extrusions:bridgeSlowPaths.extrusions,
    };
    await writeFile(parityDir+'/bridge-arch-feature-diagnostic.json',
      JSON.stringify(bridgeReport,null,2)+'\n');
    console.log('BRIDGE_ARCH_DIAGNOSTIC '+JSON.stringify(bridgeReport));
    // Both slices have now emitted 279 explicit bridge-tagged segments in
    // real isolated Chrome. Treat losing tagged bridge deposition or the new
    // F120 response as a regression, not an inconclusive green build.
    assert.ok(bridgeReport.baseline_tagged_bridge_extrusion_segments>0 &&
      bridgeReport.candidate_tagged_bridge_extrusion_segments>0 &&
      bridgeReport.target_feedrate_observed,
      'Expected new F120 on genuine tagged bridge extrusion: '+
      JSON.stringify(bridgeReport));
    console.log('PASS: tagged WASM bridge extrusion changes to F120 on actual arch geometry');


    // Both external and internal bridge roles use the outer-wall acceleration
    // as their percentage reference, not default acceleration (pinned GCode.cpp).
    // Change the percentage and reference separately on the same real arch.
    {
      const first='G90\nM83\nG1 Z0.2\nM204 P500\n; FEATURE: Outer wall\nG1 X1 E0.1';
      const role=(tag,axis)=>'\n; FEATURE: '+tag+'\n'+
        Array.from({length:12},(_,i)=>'G1 '+axis+(i%2?1:2)+' E0.1').join('\n');
      const good=first+'\nG1 Z0.5\nM204 P200'+role('Bridge','X')+role('Internal bridge','Y');
      const witness=(code,feature,target=200)=>auditBridgeModalAcceleration(code,parseGcodeToolpaths,feature,target,500);
      assert.equal(witness(good,'bridge').matches,true);
      assert.equal(witness(good,'internal bridge').matches,true);
      assert.equal(witness(good,'bridge').later_layers,1);
      assert.equal(witness(good,'bridge',300).matches,false);
      assert.equal(witness(good.replace('M204 P200','M204 P200\nM204 P500'),'bridge').matches,false);
      assert.equal(witness(good.replace('FEATURE: Internal bridge','FEATURE: Not internal bridge'),'internal bridge').matches,false);
      assert.equal(witness(good.replace('FEATURE: Outer wall','FEATURE: Skirt'),'bridge').matches,false);
      assert.equal(witness(good.replace('G1 Z0.5','G1 Z0.1'),'bridge').matches,false);
      assert.equal(witness(good.replace('M204 P200','M204 P200 P300'),'bridge').matches,false);
      assert.equal(witness(good.replace('G1 X2 E0.1','G1 X2 Z0.6 E0.1'),'bridge').matches,false);
      assert.throws(()=>witness(good,'outer wall'));
      const settings={...bridgeSettings,default_acceleration:'500',
        initial_layer_acceleration:'500',inner_wall_acceleration:'500',
        travel_acceleration:'500',top_surface_acceleration:'500',
        outer_wall_acceleration:'400',bridge_acceleration:'50%'};
      const cases=[
        ['baseline',settings,200,400],
        ['percent_changed',{...settings,bridge_acceleration:'75%'},300,400],
        ['reference_changed',{...settings,outer_wall_acceleration:'300'},150,300],
      ];
      const report={};
      const signatures={};
      for(const [name,profile,target,outerTarget] of cases){
        const code=await sliceRing('bridge-arch-modal-'+name+'.json',profile);
        report[name]={expected_bridge_mm_s2:target,expected_outer_wall_mm_s2:outerTarget,
          external:witness(code,'bridge',target),internal:witness(code,'internal bridge',target),
          outer:auditOuterWallModalAcceleration(code,parseGcodeToolpaths,outerTarget,500)};
        signatures[name]=parseGcodeToolpaths(code).layers.flatMap(l=>l.segments)
          .filter(s=>['bridge','internal bridge'].includes(s.feature)&&s.extrusion&&
            s.sourceMotion==='G1'&&s.commandedPositiveEMm>0)
          .map(s=>[s.feature,s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm]);
      }
      report.bridge_deposition_sequence_preserved=
        ['percent_changed','reference_changed'].every(name=>
          JSON.stringify(signatures[name])===JSON.stringify(signatures.baseline));
      await writeFile(parityDir+'/relative-bridge-acceleration-modal.json',JSON.stringify(report,null,2)+'\n');
      assert.ok(cases.every(([name])=>report[name].external.matches&&report[name].internal.matches&&report[name].outer.matches),
        'Relative bridge modal acceleration mismatch: '+JSON.stringify(report));
      assert.ok(report.bridge_deposition_sequence_preserved,
        'Acceleration-only bridge probe must retain tagged deposition sequence');
      console.log('PASS: actual WASM relative bridge role modal command witness: '+JSON.stringify(report));
    }

    // Native bridge_flow independently scales extrusion, NOT bridge F.
    // Use the exact same unsupported-roof arch, speeds and process options.
    // Evaluate real tagged positive-E XY G1 lines; a changed header, total
    // unclassified E, or G-code SHA is not a flow witness.
    const bridgeFlowLow=await sliceRing('bridge-arch-flow-055.json',
      {...bridgeSettings,bridge_flow:0.55});
    const bridgeLowPaths=parseGcodeToolpaths(bridgeFlowLow);
    const bridgeLinearE=paths=>paths.layers.flatMap(layer=>layer.segments)
      .filter(s=>s.extrusion && String(s.feature||'').includes('bridge') &&
        Number.isFinite(s.commandedPositiveEMm) && s.commandedPositiveEMm>0)
      .map(s=>s.commandedPositiveEMm);
    const baselineBridgeE=bridgeLinearE(bridgeBaselinePaths);
    const reducedBridgeE=bridgeLinearE(bridgeLowPaths);
    assert.ok(baselineBridgeE.length>10 && reducedBridgeE.length>10,
      'Both slices must contain actual bridge-tagged G1 XY+E paths');
    const sumBridgeE=items=>items.reduce((sum,value)=>sum+value,0);
    const baselineBridgeESum=sumBridgeE(baselineBridgeE);
    const reducedBridgeESum=sumBridgeE(reducedBridgeE);
    assert.ok(reducedBridgeESum>0 &&
      reducedBridgeESum<baselineBridgeESum*0.95,
      'bridge_flow=0.55 must reduce actual tagged bridge positive E, not only metadata: '+
      JSON.stringify({baselineBridgeESum,reducedBridgeESum}));
    console.log('PASS: isolated WASM bridge_flow=0.55 reduces tagged bridge G1 commanded E; '+
      JSON.stringify({baselineBridgeESum,reducedBridgeESum,
        baselineTaggedSegments:baselineBridgeE.length,
        candidateTaggedSegments:reducedBridgeE.length}));


    // Internal bridging is a distinct native flow option. Probe two
    // identical actual Chrome/WASM arch slices with explicit fixed regular
    // bridge_flow=0.95 and only internal_bridge_flow changed (1 -> 0.55).
    // The arch may have *no* internal-bridge deposition: record that as
    // inconclusive, never as a PASS on conventional Bridge paths.
    const internalFlowSettings={...bridgeSettings,bridge_flow:0.95};
    const internalFlowBase=await sliceRing('bridge-arch-internal-flow-100.json',
      {...internalFlowSettings,internal_bridge_flow:1});
    const internalFlowReduced=await sliceRing('bridge-arch-internal-flow-055.json',
      {...internalFlowSettings,internal_bridge_flow:0.55});
    const internalFlowReport={
      fixture:'same watertight 40x20x15 mm arch (localhost only)',
      changed_native_key:'internal_bridge_flow',
      baseline_multiplier:1,candidate_multiplier:0.55,
      fixed_bridge_flow:0.95,
      ...auditInternalBridgeFlowSegments(
        allSegments(parseGcodeToolpaths(internalFlowBase)),
        allSegments(parseGcodeToolpaths(internalFlowReduced))),
    };
    await writeFile(parityDir+'/bridge-arch-internal-flow-diagnostic.json',
      JSON.stringify(internalFlowReport,null,2)+'\n');
    console.log('INTERNAL_BRIDGE_FLOW_DIAGNOSTIC '+JSON.stringify(internalFlowReport));
    // This pinned real-engine arch emitted 180 internal and 107 ordinary
    // bridge-positive-E G1 segments in the first accepted run. Promote
    // the independently measured effect to a hard CI acceptance gate:
    // a header/hash-only or ordinary-bridge-only change must now FAIL.
    assert.equal(internalFlowReport.result,'observed_internal_bridge_flow_effect',
      'Expected reduced *internal* tagged E and unchanged external bridge control: '+
      JSON.stringify(internalFlowReport));
    console.log('PASS: actual tagged internal bridge E decreases while external bridge control remains stable');

    // A first REAL positive support-generation gate. This is an explicitly
    // opted-in native enable_support=1 on the isolated localhost fixture,
    // NEVER the default public experience or a physical-printer setting.
    // Reuse the *same* watertight arch with an unsupported horizontal roof;
    // compare tagged positive-E XY deposition with only the support toggle
    // changed. A header flag or a bridge feature cannot count as support.
    const supportArchSettings={
      ...bridgeSettings,
      support_line_width:0.42,support_speed:30,support_interface_speed:30,
    };
    const archSupportOff=await sliceRing('bridge-arch-support-off.json',
      {...supportArchSettings,enable_support:'0'});
    const archSupportOn=await sliceRing('bridge-arch-support-on.json',
      {...supportArchSettings,enable_support:'1'});
    const supportOffAudit=auditSupportDeposition(parseGcodeToolpaths(archSupportOff));
    const supportOnAudit=auditSupportDeposition(parseGcodeToolpaths(archSupportOn));
    const supportArchReport={
      fixture:'watertight 40x20x15 mm OBJ arch; 16x20 mm unsupported tunnel to Z10',
      engine:'pinned v2.5.0 WASM candidate; isolated localhost opt-in',
      changed_native_key:'enable_support',baseline:'0',candidate:'1',
      baseline_audit:supportOffAudit,candidate_audit:supportOnAudit,
      native_desktop_parity:false,printer_safe:false,public_pages_enabled:false,
    };
    await writeFile(parityDir+'/bridge-arch-support-on-feature-diagnostic.json',
      JSON.stringify(supportArchReport,null,2)+'\n');
    console.log('BRIDGE_ARCH_SUPPORT_DIAGNOSTIC '+JSON.stringify(supportArchReport));
    assert.equal(supportOffAudit.result,'no_tagged_support_body_or_interface',
      'Disabled support produced positive-E XY support feature paths');
    // A fully bridged arch need not generate auto-support, even when enabled.
    // Keep this diagnostic as a NEGATIVE/INCONCLUSIVE control instead of
    // turning legitimate bridge behavior into a false positive or CI failure.
    console.log('BRIDGE_SUPPORT_CLASSIFICATION '+supportOnAudit.result);

    // The pinned native support-modifier smoke uses a sphere underside at
    // support_threshold_angle=10. The source-pinned PrintConfig tooltip
    // clarifies that only slopes BELOW the threshold request support;
    // the prior 10-degree probe gave zero. Probe a sphere with 70 degrees
    // using identical geometry and all process keys for OFF and ON runs.
    // No G-code hash, config metadata, or bridge-only tag can pass this gate.
    await prepare.locator('#remove-object').click();
    await prepare.locator('#object-count').getByText('0 objects').waitFor();
    await prepare.locator('#model-file').setInputFiles({
      name:'low-poly-support-sphere.obj',mimeType:'text/plain',
      buffer:Buffer.from(makeSupportSphereObj()),
    });
    await prepare.locator('#object-count').getByText('1 object').waitFor({timeout:30000});
    // The flat-wall Auto witness cannot exercise the overhang branch. Reuse
    // the existing sloped sphere, holding process and machine values fixed
    // except for the explicit lift mode. A missing spiral is inconclusive,
    // not evidence that Auto overhang selection is implemented correctly.
    // Reuse the actual sloped sphere with an inherited OFF negative control.
    const sphereLiftRecords = [
      {type:'machine',name:'test machine base',nozzle_diameter:'0.4',printable_height:'250'},
      {type:'machine',name:'TestPrinter 0.4 nozzle',inherits:'test machine base',
        retraction_length:'0.8',retraction_speed:'40',deretraction_speed:'40',
        retraction_minimum_travel:'0',z_hop:'0.4',travel_slope:'45'},
      {type:'filament',name:'Generic PLA @System',filament_diameter:['1.75'],
        nozzle_temperature:'210',bed_temperature:'55'},
      {type:'filament',name:'Generic PLA @TestPrinter',inherits:'Generic PLA @System',
        compatible_printers:['TestPrinter 0.4 nozzle']},
      {type:'process',name:'process base',layer_height:'0.2',wall_loops:'2',enable_support:'0',support_type:'normal(auto)',support_style:'default',
        support_on_build_plate_only:'0',support_critical_regions_only:'0',support_remove_small_overhang:'1',
        bridge_no_support:'0',support_angle:'0',support_interface_loop_pattern:'0',independent_support_layer_height:'1',
        support_filament:'0',support_interface_filament:'0',support_interface_not_for_body:'1',raft_layers:'0',enforce_support_layers:'0',
        raft_contact_distance:'0.1',raft_expansion:'1.5',raft_first_layer_density:'90%',max_bridge_length:'10',tree_support_auto_brim:'1',tree_support_brim_width:'3',
        tree_support_branch_angle_organic:'40',tree_support_angle_slow:'25',tree_support_tip_diameter:'0.8',tree_support_top_rate:'30%',tree_support_branch_diameter_organic:'2',tree_support_branch_distance_organic:'1',tree_support_branch_diameter:'2',tree_support_branch_angle:'45',tree_support_branch_diameter_angle:'5',tree_support_branch_distance:'5',tree_support_wall_count:'0',
        ironing_type:'no ironing',ironing_flow:'15%',ironing_spacing:'0.1',ironing_speed:'20',
        spiral_mode:'0',spiral_mode_smooth:'0',spiral_mode_max_xy_smoothing:'200%',
        enable_prime_tower:'1',prime_tower_width:'60',prime_tower_brim_width:'3',prime_volume:'45',
        wipe_tower_bridging:'10',wipe_tower_cone_angle:'0',wipe_tower_extra_spacing:'100%',wipe_tower_no_sparse_layers:'0',wipe_tower_rotation_angle:'0',flush_into_infill:'0',flush_into_support:'1'},
      {type:'process',name:'0.16 Fine @TestPrinter',inherits:'process base',
        layer_height:'0.16',wall_loops:'4',enable_arc_fitting:'enabled',enable_prime_tower:'0',
        compatible_printers:['TestPrinter 0.4 nozzle']},
    ];
    const sphereLiftCases=[];
    const overhangOffDefaults={make_overhang_printable:"0",make_overhang_printable_angle:"55",make_overhang_printable_hole_size:"0"};
    let baselineOuterGeometry;
    // Same sphere, same Slope Lift, same resolved settings except the three
    // explicit OFF tokens. Compare nonempty undirected G1 outer-wall geometry.
    const outerGeometry=strokes=>strokes.map(s=>{
      const point=(x,y,z)=>[x,y,z].map(n=>Math.round(n*1000)).join(',');
      return [point(s.x1,s.y1,s.z1),point(s.x2,s.y2,s.z2)].sort().join('/');
    }).sort();
    await prepare.locator('#lab-process').setInputFiles([]);
    try {
      for(const [mode,explicitOverhangOff] of [['Slope Lift',false],['Slope Lift',true],['Auto Lift',true]]){
        sphereLiftRecords[1].z_hop_types=mode;
        if(explicitOverhangOff) Object.assign(sphereLiftRecords[4],overhangOffDefaults);
        await prepare.locator('#lab-orca-profiles').setInputFiles({
          name:'sphere-lift-records.json',mimeType:'application/json',
          buffer:Buffer.from(JSON.stringify({vendor_index:indexedRawOrca.vendor_index,
            files:Object.fromEntries(sphereLiftRecords.map(p=>[p.type+'/'+p.name+'.json',p]))})),
        });
        await prepare.locator('#lab-orca-machine').fill('TestPrinter 0.4 nozzle');
        await prepare.locator('#lab-orca-filament').fill('Generic PLA @TestPrinter');
        await prepare.locator('#lab-orca-process').fill('0.16 Fine @TestPrinter');
        await prepare.locator('#lab-slice').click();
        await prepare.waitForFunction(()=>{
          const status=document.querySelector('#lab-status')?.textContent||'';
          return status.startsWith('PASS:')||status.startsWith('FAILED');
        },null,{timeout:120000});
        const status=await prepare.locator('#lab-status').innerText();
        assert.match(status,/^PASS: 1 STL\/OBJ mesh model\(s\)/);
        assert.match(status,/Orca raw preset selection/);
        const code=await prepare.locator('#lab-download').evaluate(async link=>
          await(await fetch(link.href)).text());
        const sphereToolpaths=parseGcodeToolpaths(code);
        // Pinned ExtrusionEntity::role_to_string(erWipeTower) is "Prime tower".
        // Single-filament negative control only, not enabled/multi-material parity.
        const primeTowerStrokes=sphereToolpaths.layers.flatMap(layer=>layer.segments).filter(s=>
          s.extrusion && (s.feature==='prime tower' || s.feature==='wipe tower'));
        assert.equal(primeTowerStrokes.length,0,'Explicit inherited prime tower OFF must not emit tagged tower deposition');
        console.log('PASS: inherited prime tower OFF sphere negative control ('+mode+')');
        const supportAudit=auditSupportDeposition(sphereToolpaths);
        const outerStrokes=sphereToolpaths.layers.flatMap(layer=>layer.segments).filter(s=>
          s.feature==='outer wall' && s.extrusion && s.sourceMotion==='G1' &&
          s.commandedPositiveEMm>0 && Math.hypot(s.x2-s.x1,s.y2-s.y1)>0.001);
        assert.ok(outerStrokes.length>10,'Need real planar outer-wall deposition for spiral OFF control');
        assert.ok(outerStrokes.every(s=>Number.isFinite(s.z1)&&Number.isFinite(s.z2)&&Math.abs(s.z2-s.z1)<0.00001),
          'Spiral OFF must preserve planar tagged linear outer-wall deposition');
        const geometry=outerGeometry(outerStrokes);
        if(!explicitOverhangOff){baselineOuterGeometry=geometry;continue;}
        if(mode==='Slope Lift'){
          assert.deepEqual(geometry,baselineOuterGeometry,
            'Explicit overhang modification OFF must preserve tagged linear outer-wall geometry');
          console.log('PASS: overhang modification OFF versus omitted on same sphere: '+geometry.length+' G1 outer-wall strokes (0.001mm quantization)');
        }
        console.log('PASS: inherited spiral OFF planar outer-wall control ('+mode+'): '+outerStrokes.length);
        assert.equal(supportAudit.result,'no_tagged_support_body_or_interface',
          'Inherited OFF must not produce tagged support deposition on the sloped sphere');
        assert.equal(supportAudit.roles.ironing.extrusion_xy_segments,0,
          'Explicit inherited no ironing must not produce tagged ironing on the sloped sphere');
        console.log('PASS: inherited disabled ironing sphere negative control ('+mode+')');
        console.log('PASS: inherited support OFF + normal(auto) + default style + region/layout/material + raft defaults sphere negative control ('+mode+')');
        const observed=sameLayerHopWitness(code,true);
        const positive=observed.filter(v=>v.height>0.001);
        const matching=positive.filter(v=>Math.abs(v.height-0.4)<0.002);
        const report={mode,pairs:observed.length,positive:positive.length,
          matchingHeight:matching.length,configuredSlope:0,otherSlope:0,
          spiral:0,vertical:0,unclassified:0};
        for(const v of matching)report[classifyAutoRise(v)]++;
        sphereLiftCases.push(report);
        console.log('MACHINE_AUTO_LIFT_SPHERE_CASE '+JSON.stringify(report));
      }
      const [forced,automatic]=sphereLiftCases;
      const result=automatic.spiral>0?'observed_auto_spiral_on_sloped_fixture':
        'inconclusive_no_auto_spiral_observed';
      await writeFile(parityDir+'/machine-auto-lift-sphere.json',
        JSON.stringify({fixture:'same synthetic sloped sphere OBJ; isolated localhost',
          cases:sphereLiftCases,result,overhang_intersection_verified:false,
          desktop_native_parity:false,printer_ready:false},null,2));
      for(const test of sphereLiftCases){
        assert.ok(test.positive>=10,'Need real same-layer sphere lift witnesses');
        assert.equal(test.matchingHeight,test.positive,'Sphere lift must preserve hop height');
      }
      assert.ok(forced.configuredSlope>=10,'Need a positive forced-slope control');
      assert.equal(forced.spiral,0,'Forced Slope Lift must not emit full spiral rises');
      console.log('MACHINE_AUTO_LIFT_SPHERE_RESULT '+result);
    } finally {
      await prepare.locator('#lab-orca-profiles').setInputFiles([]);
    }

    // Previously ensure_all only proved profile acceptance on two cubes.
    // The sphere has real sloped sidewalls. Hold the same geometry and all
    // process values fixed, varying ONLY the pinned native vertical-shell
    // enum. Compare explicit internal-solid tagged positive-E planar XY lines,
    // never a changed header, total G-code hash or unrelated wall feature.
    // A lack of an observed path difference is an INCONCLUSIVE measurement,
    // not an invented pass; the geometry may not trigger this native mode.
    const slopeShellSettings={
      ...supportArchSettings,enable_support:'0',
      top_shell_layers:1,bottom_shell_layers:1,
      top_shell_thickness:0,bottom_shell_thickness:0,
      sparse_infill_density:15,
    };
    const slopeNoEnsure=await sliceRing('sphere-vertical-shell-none.json',
      {...slopeShellSettings,ensure_vertical_shell_thickness:'none'});
    const slopeEnsureAll=await sliceRing('sphere-vertical-shell-all.json',
      {...slopeShellSettings,ensure_vertical_shell_thickness:'ensure_all'});
    const slopeShellAudit=auditVerticalShellDeposition(
      parseGcodeToolpaths(slopeNoEnsure),parseGcodeToolpaths(slopeEnsureAll));
    const slopeShellReport={
      fixture:'unchanged watertight sloped 20 mm low-poly sphere OBJ, single plate',
      engine:'pinned v2.5.0 WASM; isolated localhost opt-in',
      changed_native_key:'ensure_vertical_shell_thickness',
      baseline:'none',candidate:'ensure_all',
      fixed_process:{
        enable_support:'0',top_shell_layers:1,bottom_shell_layers:1,
        top_shell_thickness_mm:0,bottom_shell_thickness_mm:0,
        sparse_infill_density_percent:15,
      },
      ...slopeShellAudit,
    };
    await writeFile(parityDir+'/sphere-vertical-shell-mode-deposition.json',
      JSON.stringify(slopeShellReport,null,2)+'\n');
    console.log('VERTICAL_SHELL_SLOPE_DIAGNOSTIC '+JSON.stringify(slopeShellReport));
    assert.ok(slopeShellAudit.baseline.positive_e_xy_strokes_all_features>100 &&
      slopeShellAudit.candidate.positive_e_xy_strokes_all_features>100,
      'Both sloped geometry modes must generate genuine positive-E planar XY paths');
    // The pinned candidate produced distinct, explicitly tagged internal
    // solid deposition in both runs in the first accepted real Chrome job.
    // Guard against regressions: no inconclusive green for this fixture.
    assert.equal(slopeShellAudit.result,
      'observed_internal_solid_stroke_signature_difference',
      'Changing only vertical-shell mode must alter genuine internal-solid XY deposition: '+
      JSON.stringify(slopeShellReport));
    assert.ok(slopeShellAudit.changed_internal_solid_z_count>0,
      'Expected at least one changed internal-solid Z stratum');
    console.log('PASS: vertical shell enum changes tagged internal-solid XY strokes on the sloped sphere (not native parity)');

    const sphereSupportOff=await sliceRing('sphere-support-off.json',
      {...supportArchSettings,enable_support:'0'});
    const sphereSupportOn=await sliceRing('sphere-support-on.json',
      {...supportArchSettings,enable_support:'1'});
    const sphereOffAudit=auditSupportDeposition(parseGcodeToolpaths(sphereSupportOff));
    const sphereOnAudit=auditSupportDeposition(parseGcodeToolpaths(sphereSupportOn));
    // Archive bounded evidence about the actual G-code as well as parsed
    // feature paths. This distinguishes an ignored toggle from a parser
    // classification gap without retaining printer-executable G-code.
    const summarizeSphereGcode=text=>{
      const parsed=parseGcodeToolpaths(text);
      const byFeature=Object.create(null);
      for(const layer of parsed.layers)for(const segment of layer.segments){
        if(!segment.extrusion)continue;
        const feature=String(segment.feature||'(unlabelled)').toLowerCase();
        byFeature[feature]=(byFeature[feature]||0)+1;
      }
      const lines=text.split(/\r?\n/);
      const comments=lines.filter(line=>
        /^\s*;\s*(?:TYPE|FEATURE)\s*:/i.test(line));
      const motion=lines.map(line=>line.split(';')[0].trim())
        .filter(line=>/^G(?:0|1|2|3)(?:\s|$)/i.test(line))
        .map(line=>line.replace(/\s+/g,' '));
      return {
        sha256:createHash('sha256').update(text).digest('hex'),
        utf8_bytes:Buffer.byteLength(text),
        extrusion_segments:parsed.extrusions,
        gcode_motion_commands:motion.length,
        gcode_motion_sha256:createHash('sha256').update(motion.join(String.fromCharCode(10))).digest('hex'),
        parsed_positive_e_features:Object.fromEntries(
          Object.entries(byFeature).sort((a,b)=>b[1]-a[1]).slice(0,24)),
        tagged_comment_count:comments.length,
        support_tagged_comment_count:comments.filter(line=>/support/i.test(line)).length,
      };
    };
    const sphereOutputDifference={
      disabled:summarizeSphereGcode(sphereSupportOff),
      enabled:summarizeSphereGcode(sphereSupportOn),
      exact_gcode_equal:sphereSupportOff===sphereSupportOn,
    };
    console.log('SPHERE_SUPPORT_GCODE_SUMMARY '+JSON.stringify(sphereOutputDifference));
    const sphereReport={
      fixture:'watertight 20 mm diameter low-poly sphere, lower point at Z0',
      engine:'pinned v2.5.0 WASM candidate; isolated localhost opt-in',
      fixed_native_support_type:'normal(auto)',fixed_threshold_angle_degrees:70,
      changed_native_key:'enable_support',baseline:0,candidate:1,
      baseline_audit:sphereOffAudit,candidate_audit:sphereOnAudit,
      gcode_evidence:sphereOutputDifference,
      native_desktop_parity:false,printer_safe:false,public_pages_enabled:false,
    };
    await writeFile(parityDir+'/sphere-support-on-feature-diagnostic.json',
      JSON.stringify(sphereReport,null,2)+'\n');
    console.log('SPHERE_SUPPORT_DIAGNOSTIC '+JSON.stringify(sphereReport));
    assert.equal(sphereOffAudit.result,'no_tagged_support_body_or_interface',
      'Disabled sphere auto-support produced positive-E XY support deposition');
    assert.equal(sphereOnAudit.result,'tagged_support_body_or_interface_observed',
      'Enabled sphere must generate genuine tagged support body/interface XY deposition');
    assert.ok(sphereOnAudit.roles.body.extrusion_xy_segments>0 ||
      sphereOnAudit.roles.interface.extrusion_xy_segments>0,
      'Support-enabled sphere changed only metadata or unrelated toolpaths');

    // Source-pinned v2.5.0 speed settings were previously accepted by the
    // native-json adapter while support was OFF. Here require real tagged
    // positive-E XY support movement with support ON and a changed role-
    // specific F, leaving the sphere, support toggle, width, threshold,
    // and every other process key identical to the positive baseline.
    // Low 3 mm/s is deliberately diagnostic: capped high speeds in the
    // support-on baseline need not equal the configured 30 mm/s.
    const sphereBodySlow=await sliceRing('sphere-support-body-3mm-s.json',
      {...supportArchSettings,enable_support:'1',support_speed:3});
    const sphereInterfaceSlow=await sliceRing('sphere-support-interface-3mm-s.json',
      {...supportArchSettings,enable_support:'1',support_interface_speed:3});
    const referenceSupportPaths=parseGcodeToolpaths(sphereSupportOn);
    const bodySlowPaths=parseGcodeToolpaths(sphereBodySlow);
    const interfaceSlowPaths=parseGcodeToolpaths(sphereInterfaceSlow);
    const bodySpeedEffect=auditSupportSpeedEffect(
      referenceSupportPaths,bodySlowPaths,'body',180);
    const interfaceSpeedEffect=auditSupportSpeedEffect(
      referenceSupportPaths,interfaceSlowPaths,'interface',180);
    const speedReport={
      fixture:'same watertight 20 mm diameter support-enabled sphere',
      engine:'pinned v2.5.0 WASM; isolated localhost opt-in',
      fixed_enable_support:'1',fixed_support_threshold_angle_degrees:70,
      baseline_support_body_mm_s:30,baseline_support_interface_mm_s:30,
      body_candidate:{changed_native_key:'support_speed',value_mm_s:3,
        ...bodySpeedEffect},
      interface_candidate:{changed_native_key:'support_interface_speed',value_mm_s:3,
        ...interfaceSpeedEffect},
      native_desktop_parity:false,printer_safe:false,public_pages_enabled:false,
    };
    await writeFile(parityDir+'/sphere-support-role-speed-diagnostic.json',
      JSON.stringify(speedReport,null,2)+'\n');
    console.log('SPHERE_SUPPORT_ROLE_SPEED_DIAGNOSTIC '+JSON.stringify(speedReport));
    assert.equal(bodySpeedEffect.result,'observed_tagged_support_feedrate_effect',
      'Support body 3 mm/s must produce a new tagged F180 on unchanged gross geometry: '+
      JSON.stringify(bodySpeedEffect));
    assert.equal(interfaceSpeedEffect.result,'observed_tagged_support_feedrate_effect',
      'Support interface 3 mm/s must produce a new tagged F180 on unchanged gross geometry: '+
      JSON.stringify(interfaceSpeedEffect));
    console.log('PASS: actual isolated WASM support body and interface independently respond to low-speed overrides with role-tagged F180; no native parity asserted');

    // The previous pass only proved support speed. Compare support-line
    // width using two identical support-enabled sphere sessions, changing
    // ONLY the absolute support_line_width 0.32 -> 0.72 mm. Require a real
    // role-tagged positive-E G1 XY material-feed change; reject header-only
    // differences. The scanner accounts for M82/M83 and G92 E. This
    // represents commanded filament length, not volume or desktop parity.
    const sphereWidthNarrow=await sliceRing('sphere-support-width-032mm.json',
      {...supportArchSettings,enable_support:'1',support_line_width:0.32});
    const sphereWidthWide=await sliceRing('sphere-support-width-072mm.json',
      {...supportArchSettings,enable_support:'1',support_line_width:0.72});
    const supportWidthEffect=auditSupportWidthEffect(
      sphereWidthNarrow,sphereWidthWide);
    const widthReport={
      fixture:'same watertight 20 mm support-enabled sphere',
      fixed_enable_support:'1',fixed_support_threshold_angle_degrees:70,
      changed_native_key:'support_line_width',
      narrow_width_mm:0.32,wide_width_mm:0.72,
      ...supportWidthEffect,
      public_pages_enabled:false,
    };
    await writeFile(parityDir+'/sphere-support-width-filament-diagnostic.json',
      JSON.stringify(widthReport,null,2)+'\n');
    console.log('SPHERE_SUPPORT_WIDTH_FILAMENT_DIAGNOSTIC '+
      JSON.stringify(widthReport));
    assert.equal(supportWidthEffect.result,
      'observed_support_body_filament_feed_difference',
      'Support line width must alter actually deposited, role-tagged G1 XY filament E: '+
      JSON.stringify(supportWidthEffect));
    console.log('PASS: actual isolated WASM support line width changes role-tagged positive-E XY filament feed; no native parity asserted');

    console.log('PASS: actual isolated WASM sphere produces support-tagged positive-E XY motion only when explicitly enabled; no native parity asserted');



  } finally {
    await prepare.close();
  }
  // Separate isolated, explicitly opted-in 3MF viewport acceptance gate.
  // Candidate #45299832437 preserves the two distinct native resources.
  // Require both browser build items and their independent placed bounds;
  // a flattened single item must no longer satisfy this pinned gate.
  const mfPage = await browser.newPage({viewport:{width:1440,height:900}});
  try {
    const response = await mfPage.goto(base + '?engineLab=1', {waitUntil:'domcontentloaded'});
    assert.equal(response.status(),200);
    await mfPage.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
    assert.equal(multi3mf.supported,true,'Pinned candidate must preserve the distinct native 3MF resources and placements');
    await mfPage.locator('#model-file').setInputFiles({
      name:'wasm-multiobject-native.3mf',mimeType:'model/3mf',
      buffer:await readFile('parity-output/wasm-multiobject-3mf.3mf'),
    });
    await mfPage.locator('#object-count').getByText('2 objects',{exact:true}).waitFor({timeout:30000});
    assert.match(await mfPage.locator('#file-status').innerText(),/isolated 3MF build-item selection/);
    const bounds = await mfPage.evaluate(() => globalThis.__layer3mfViewportAudit?.());
    assert.ok(Array.isArray(bounds) && bounds.length===2,'Both native 3MF build items must be visible');
    assert.deepEqual(bounds.map(item=>item.buildIndex),[1,2]);
    const ordered=[...bounds].sort((a,b)=>a.boundsMm.min[0]-b.boundsMm.min[0]);
    // Source fixture uses 20 mm and 10 mm tall meshes at (90,90) and
    // (150,90), respectively. Only the viewer's -128 mm XY offset applies.
    const expected=[
      {min:[-38,-38,0],max:[-18,-18,20]},
      {min:[22,-38,0],max:[42,-18,10]},
    ];
    for (const [i,item] of ordered.entries()) {
      assert.ok(item.meshCount>=1,'ThreeMFLoader produced no visible mesh');
      assert.equal(item.mode,'isolated-3mf-plate-origin-only');
      assert.ok(Math.abs(item.viewerPosition[0]+128)<1e-5);
      assert.ok(Math.abs(item.viewerPosition[1]+128)<1e-5);
      for (const side of ['min','max']) for (let axis=0;axis<3;axis++) {
        const value=item.boundsMm[side][axis];
        assert.ok(Number.isFinite(value) && Math.abs(value-expected[i][side][axis])<=0.05,
          'Native 3MF viewport item '+i+' '+side+' axis '+axis+': '+value);
      }
    }
    console.log('PASS: isolated native 3MF viewport preserves two distinct build items and independent XYZ bounds; no desktop parity asserted');

    // Clear both viewer entries independently; original archive is unchanged.
    await mfPage.locator('#remove-object').click();
    await mfPage.locator('#object-count').getByText('1 object',{exact:true}).waitFor();
    await mfPage.locator('#remove-object').click();
    await mfPage.locator('#object-count').getByText('0 objects',{exact:true}).waitFor();
    assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),[]);
    // Independent Core fixture with two distinct build placements.
    await mfPage.locator('#model-file').setInputFiles({
      name:'synthetic-two-build.3mf',mimeType:'model/3mf',
      buffer:await readFile('parity-output/two-build-items.3mf'),
    });
    await mfPage.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const before=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(before.map(item=>item.buildIndex),[1,2]);
    // Real end-to-end test for the read-only Prepare 3MF inspector. Unlike
    // its mock unit tests, this loads the pinned pthread WASM candidate and
    // sends the original selected Core archive through the actual UI button.
    // The browser viewer remains independent of the native engine.
    assert.equal(await mfPage.locator('#lab-inspect-3mf').isDisabled(),true,
      '3MF inspection must require an explicitly loaded local engine');
    assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true,
      'Native 3MF inspection must never enable unvalidated slicing');
    await mfPage.locator('#lab-js').setInputFiles({
      name:'slicer-mt.js',mimeType:'text/javascript',
      buffer:await readFile(artifactDir+'/slicer-mt.js'),
    });
    await mfPage.locator('#lab-wasm').setInputFiles({
      name:'slicer-mt.wasm',mimeType:'application/wasm',
      buffer:await readFile(artifactDir+'/slicer-mt.wasm'),
    });
    await mfPage.locator('#lab-load').click();
    await mfPage.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent??'';
      return state.startsWith('Ready:')||state.startsWith('FAILED');
    },null,{timeout:120000});
    assert.match(await mfPage.locator('#lab-status').innerText(),
      /^Ready: OrcaSlicer 2\.5\.0/);
    assert.equal(await mfPage.locator('#lab-inspect-3mf').isEnabled(),true,
      'A selected 3MF must enable read-only native inspection');
    await mfPage.locator('#lab-inspect-3mf').click();
    await mfPage.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent??'';
      return state.startsWith('Native 3MF read-only import:')||
        state.startsWith('Native 3MF inspection FAILED:');
    },null,{timeout:90000});
    const inspection=await mfPage.locator('#lab-status').innerText();
    assert.match(inspection,/^Native 3MF read-only import: .*2 instances,/,
      'Native WASM must expose both independent Core 3MF build placements');
    assert.match(inspection,/Browser build items: 2\. Counts agree/);
    assert.match(inspection,/Native manifest relations: IDs (unique|duplicate|unavailable), links (valid|broken|unavailable|unverified), affine matrices (valid|invalid|unavailable)\./,
      'The real WASM response must disclose only bounded relation classifications');
    // This particular two-build Core fixture has matching transform-anchor
    // separation, independent of the global -128 mm browser bed offset.
    // This is NOT a general object/mesh placement identity test.
    assert.match(inspection,/Native\/viewer anchor spacing: consistent \(1 pairs\)/);
    // A second, independent real-browser gate compares native and viewer
    // 3x3 affine linear parts; no instance-ID correspondence is assumed.
    assert.match(inspection,/Native\/viewer linear parts: consistent \(2 instances\)/);
    assert.match(inspection,/Native\/viewer affine frame offsets: common-offset \(2 uniquely matched instances\)/,
      'Two identical linear maps with distinct anchors require a unique common-translation assignment');
    assert.match(inspection,/Shared native mesh local-origin hypothesis: ambiguous \(0 matched shared-mesh instances; not proof\)\./,
      'Duplicate linear transformations do not identify native/viewer mesh frame pairs');
    assert.match(inspection,/Native-converted\/viewer world facets: consistent \(24 triangles\)/);
    assert.match(inspection,/Viewer build-facet partition: separable \(2 viewer builds\)/);
    console.log('NATIVE_3MF_LINEAR_PARITY '+
      inspection.match(/Native\/viewer linear parts: [^.]+\./)[0]);
    console.log('NATIVE_3MF_ANCHOR_SPACING '+
      inspection.match(/Native\/viewer anchor spacing: [^.]+\./)[0]);
    console.log('NATIVE_3MF_RELATION_AUDIT '+inspection.match(/Native manifest relations: IDs [^.]+\./)[0]);
    assert.match(inspection,/No edit, export or print approval\./);
    assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),before,
      'Read-only native 3MF inspection must not alter the Three.js viewport');
    assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true,
      'Inspecting a 3MF must not enable unsupported native slicing');
    console.log('PASS: selected original two-build 3MF -> real isolated Prepare WASM inspector -> two native instances; viewport unchanged and no slice enabled');
    assert.ok(before.every(item=>item.meshCount>0),'Expected a renderable mesh per build entry');
    assert.ok(Math.abs(before[0].boundsMm.min[0]+38)<0.01);
    assert.ok(Math.abs(before[0].boundsMm.max[0]+18)<0.01);
    assert.ok(Math.abs(before[1].boundsMm.min[0]-22)<0.01);
    assert.ok(Math.abs(before[1].boundsMm.max[0]-42)<0.01);
    await mfPage.locator('#object-tree [data-object-id]').nth(1).click();
    assert.ok(Math.abs(Number(await mfPage.locator('#transform-x').inputValue())-150)<0.01,
      'Build 2 transform input must expose its original 3MF X position');
    await mfPage.locator('#transform-x').fill('155');
    await mfPage.locator('#transform-x').press('Tab');
    const edited=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.ok(Math.abs(edited[1].boundsMm.min[0]-before[1].boundsMm.min[0]-5)<0.01,
      'Editing build 2 must translate only its own mesh in the viewer');
    assert.deepEqual(edited[0].boundsMm,before[0].boundsMm,
      'Editing build 2 must not move build 1');
    const inspectChangedViewer=async(reason, expectedViewport)=>{
      await mfPage.locator('#lab-inspect-3mf').click();
      await mfPage.waitForFunction(()=>{
        const state=document.querySelector('#lab-status')?.textContent??'';
        return state.startsWith('Native 3MF read-only import:')||
          state.startsWith('Native 3MF inspection FAILED:');
      },null,{timeout:90000});
      const result=await mfPage.locator('#lab-status').innerText();
      assert.match(result,/^Native 3MF read-only import: .*2 instances,/);
      assert.ok(result.includes(reason),result);
      for(const witness of [
        'Native/viewer anchor spacing: unavailable (0 pairs)',
        'Native/viewer linear parts: unavailable (0 instances)',
        'Native/viewer affine frame offsets: unavailable (0 uniquely matched instances)',
        'Viewer-local bounds center hypothesis: unavailable (0 matched instances; not proof)',
        'Native-converted/viewer world facets: unavailable (0 triangles)',
        'Viewer build-facet partition: unavailable (0 viewer builds)',
        'Fixed-frame centered candidates: unavailable (0 matched instances; not identity proof)',
      ]) assert.ok(result.includes(witness),witness);
      assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),expectedViewport);
      assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true);
    };
    await inspectChangedViewer('Viewer comparisons unavailable: browser-only edits; native archive is original.',edited);
    await mfPage.locator('#remove-object').click();
    await mfPage.locator('#object-count').getByText('1 object').waitFor();
    const afterDelete=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.equal(afterDelete.length,1);
    assert.equal(afterDelete[0].buildIndex,1);
    assert.deepEqual(afterDelete[0].boundsMm,before[0].boundsMm);
    await mfPage.locator('#object-tree [data-object-id]').first().click();
    await inspectChangedViewer('Viewer comparisons unavailable: build count differs from native original.',afterDelete);
    console.log('PASS: edited and deleted 3MF viewer comparisons withheld against original WASM archive; viewport unchanged and slice disabled');
    console.log('PASS: isolated two-build 3MF viewport has separate selectable/editable viewer instances; native export/save remains unavailable');

    // The previous fixture was translation-only. Test a genuinely rotated,
    // nonuniformly scaled Core 3MF in real Chrome and with the real pthread
    // WASM engine, not only with synthetic JavaScript audit matrices.
    await mfPage.locator('#remove-object').click();
    await mfPage.locator('#object-count').getByText('0 objects').waitFor();
    await mfPage.locator('#model-file').setInputFiles({
      name:'two-build-rotated-scaled.3mf',mimeType:'model/3mf',
      buffer:await readFile('parity-output/two-build-rotated-scaled.3mf'),
    });
    await mfPage.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const rotatedBefore=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(rotatedBefore.map(item=>item.buildIndex),[1,2]);
    assert.ok(rotatedBefore.every(item=>item.meshCount>0),'Each affine fixture build must render');
    const approx=(actual,expected)=>Math.abs(actual-expected)<0.02;
    // Independent corners of a 20-mm cube under local (1.5,.75,1.25)
    // scale, 30-degree Z rotation and Core translation (90,90,0);
    // the viewer then subtracts the centered 128-mm plate offset.
    const first=rotatedBefore[0].boundsMm;
    assert.ok(approx(first.min[0],-45.5) && approx(first.max[0],-12.01923789) &&
      approx(first.min[1],-38) && approx(first.max[1],-10.00961894) &&
      approx(first.min[2],0) && approx(first.max[2],25),
      'Rotated/scaled 3MF first build must retain its independent world-space bounds');
    const second=rotatedBefore[1].boundsMm;
    assert.ok(approx(second.min[0],22) && approx(second.max[0],42) &&
      approx(second.min[1],-38) && approx(second.max[1],-18) &&
      approx(second.min[2],0) && approx(second.max[2],20),
      'Unedited sibling build must preserve its original bounds');
    assert.equal(await mfPage.locator('#lab-inspect-3mf').isEnabled(),true);
    await mfPage.locator('#lab-inspect-3mf').click();
    await mfPage.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent??'';
      return state.startsWith('Native 3MF read-only import:')||
        state.startsWith('Native 3MF inspection FAILED:');
    },null,{timeout:90000});
    const rotatedReport=await mfPage.locator('#lab-status').innerText();
    assert.match(rotatedReport,/^Native 3MF read-only import: .*2 instances,/);
    assert.match(rotatedReport,/Viewer-local bounds center hypothesis: common-offset \(2 matched instances; not proof\)\./,
      'Direct mesh local bounds must explain the measured frame gap without changing the scene');
    // Real WASM normalizes the imported rotated/scaled Core transform so
    // its exposed instance translation anchors do NOT retain the same
    // separation as ThreeMFLoader build-item anchors. Record this as a
    // reproducible known gap; never label the complete placement as parity.
    assert.match(rotatedReport,/Native\/viewer anchor spacing: mismatch \(1 pairs\)/);
    console.log('KNOWN GAP: rotated/nonuniform Core 3MF native/viewer transform-anchor spacing mismatch; mesh-level world parity unverified');
    assert.match(rotatedReport,/Native\/viewer linear parts: consistent \(2 instances\)/);
    assert.match(rotatedReport,/Native\/viewer affine frame offsets: instance-dependent \(2 uniquely matched instances\)/,
      'Rotated native/viewer anchor gap cannot be explained by one global bed translation');
    assert.match(rotatedReport,/Shared native mesh local-origin hypothesis: insufficient-shared-instances \(0 matched shared-mesh instances; not proof\)\./,
      'Two transforms cannot independently validate a shared local mesh reframe hypothesis');
    assert.match(rotatedReport,/Native-converted\/viewer world facets: consistent \(24 triangles\)/,
      'Rotated Core triangles must match native WASM converted geometry');
    assert.match(rotatedReport,/Viewer build-facet partition: separable \(2 viewer builds\)/,
      'Rotated native facets must remain separable by their visible builds');
    console.log('NATIVE_3MF_WORLD_FACETS '+
      rotatedReport.match(/Native-converted\/viewer world facets: [^.]+\./)[0]);
    assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),
      rotatedBefore,'Read-only inspection of rotated/scaled 3MF must not modify the viewport');
    assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true,
      'Rotated/scaled 3MF diagnostics must not enable unsupported slicing');
    console.log('PASS: real isolated Chrome/WASM rotated/nonuniform Core 3MF: linear terms consistent, independent Three.js world bounds verified; native anchor spacing MISMATCH explicitly retained, no print approval');

    // The two previous builds reference the SAME cube mesh. That cannot
    // reveal every wrong objectid -> mesh mapping. In this independent test
    // the second resource has a different size, while the <build> item order
    // is reversed (object 2 first, transformed object 1 second).
    for (const remaining of [1, 0]) {
      await mfPage.locator('#object-tree [data-object-id]').first().click();
      await mfPage.locator('#remove-object').click();
      await mfPage.locator('#object-count')
        .getByText(remaining === 1 ? '1 object' : '0 objects').waitFor();
    }
    await mfPage.locator('#model-file').setInputFiles({
      name:'two-build-distinct-reversed.3mf', mimeType:'model/3mf',
      buffer:await readFile('parity-output/two-build-distinct-reversed.3mf'),
    });
    await mfPage.locator('#object-count').getByText('2 objects').waitFor({timeout:30000});
    const distinctBefore=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(distinctBefore.map(item=>item.buildIndex),[1,2]);
    assert.ok(distinctBefore.every(item=>item.meshCount>0));
    // Build item 1 now uses object 2: (10 x 15 x 25) mm at (150,90,0).
    // Build item 2 uses object 1: rotated/nonuniform 20-mm cube at (90,90,0).
    const distinctFirst=distinctBefore[0].boundsMm;
    const distinctSecond=distinctBefore[1].boundsMm;
    assert.ok(approx(distinctFirst.min[0],22) && approx(distinctFirst.max[0],32) &&
      approx(distinctFirst.min[1],-38) && approx(distinctFirst.max[1],-23) &&
      approx(distinctFirst.min[2],0) && approx(distinctFirst.max[2],25),
      'Reordered first build must use the distinct second resource, not the original cube');
    assert.ok(approx(distinctSecond.min[0],-45.5) && approx(distinctSecond.max[0],-12.01923789) &&
      approx(distinctSecond.min[1],-38) && approx(distinctSecond.max[1],-10.00961894) &&
      approx(distinctSecond.min[2],0) && approx(distinctSecond.max[2],25),
      'Reordered second build must retain the rotated/scaled original resource');
    await mfPage.locator('#lab-inspect-3mf').click();
    await mfPage.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent??'';
      return state.startsWith('Native 3MF read-only import:')||
        state.startsWith('Native 3MF inspection FAILED:');
    },null,{timeout:90000});
    const distinctReport=await mfPage.locator('#lab-status').innerText();
    assert.match(distinctReport,/^Native 3MF read-only import: .*2 instances,/);
    assert.match(distinctReport,/Viewer-local bounds center hypothesis: common-offset \(2 matched instances; not proof\)\./,
      'Direct mesh local bounds must explain the measured frame gap without changing the scene');
    assert.match(distinctReport,/Native-converted\/viewer world facets: consistent \(24 triangles\)/,
      'Real WASM and viewer must agree on BOTH distinct resources after build reordering');
    assert.match(distinctReport,/Viewer build-facet partition: separable \(2 viewer builds\)/,
      'Distinct/reordered builds must be separable without relying on item order');
    assert.match(distinctReport,/Fixed-frame centered candidates: unique-candidates \(2 matched instances; not identity proof\)\./,
      'Actual Three.js direct-build transforms must pair with native matrices under the fixed bed frame');
    console.log('NATIVE_3MF_CENTERED_CANDIDATES '+distinctReport.match(/Fixed-frame centered candidates: [^.]+\./)[0]);
    assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),
      distinctBefore,'Distinct/reversed Core inspection must not change the viewport');
    assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true,
      'Unverified 3MF project slicing must remain disabled');
    console.log('NATIVE_3MF_VIEWER_BOUNDS '+distinctReport.match(/Viewer-local bounds center hypothesis: [^.]+\./)[0]);
    console.log('PASS: real Chrome/WASM distinct two-resource 3MF with reversed build order: 24 world triangles consistent; no edit/export/print approval');


    // Three different affine transforms referencing a single shared Core
    // mesh make the reframe residual test independent of a two-instance fit.
    // This is still a read-only local diagnostic, NOT 3MF save/slice parity.
    for (const remaining of [1, 0]) {
      await mfPage.locator('#object-tree [data-object-id]').first().click();
      await mfPage.locator('#remove-object').click();
      await mfPage.locator('#object-count')
        .getByText(remaining === 1 ? '1 object' : '0 objects').waitFor();
    }
    await mfPage.locator('#model-file').setInputFiles({
      name:'three-build-shared-mesh.3mf', mimeType:'model/3mf',
      buffer:await readFile('parity-output/three-build-shared-mesh.3mf'),
    });
    await mfPage.locator('#object-count').getByText('3 objects').waitFor({timeout:30000});
    const threeBefore=await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.());
    assert.deepEqual(threeBefore.map(item=>item.buildIndex),[1,2,3]);
    assert.ok(threeBefore.every(item=>item.meshCount>0));
    const thirdBounds=threeBefore[2].boundsMm;
    assert.ok(approx(thirdBounds.min[0],67) && approx(thirdBounds.max[0],83) &&
      approx(thirdBounds.min[1],-38) && approx(thirdBounds.max[1],-14) &&
      approx(thirdBounds.min[2],0) && approx(thirdBounds.max[2],18),
      'Independent third Core transform bounds must match a 0.8/1.2/0.9 scale');
    await mfPage.locator('#lab-inspect-3mf').click();
    await mfPage.waitForFunction(()=>{
      const state=document.querySelector('#lab-status')?.textContent??'';
      return state.startsWith('Native 3MF read-only import:')||
        state.startsWith('Native 3MF inspection FAILED:');
    },null,{timeout:90000});
    const threeReport=await mfPage.locator('#lab-status').innerText();
    assert.match(threeReport,/^Native 3MF read-only import: .*3 instances,/);
    assert.match(threeReport,/Viewer-local bounds center hypothesis: common-offset \(3 matched instances; not proof\)\./,
      'Direct mesh local bounds must explain the measured frame gap without changing the scene');
    assert.match(threeReport,/Native\/viewer linear parts: consistent \(3 instances\)/);
    assert.match(threeReport,/Native-converted\/viewer world facets: consistent \(36 triangles\)/);
    assert.match(threeReport,/Viewer build-facet partition: separable \(3 viewer builds\)/);
    // The previous geometry check deliberately ignored face orientation.
    // Real pinned WASM must now report an independent, bounded winding
    // classification. Mixed/reversed is a diagnostic gap, never parity PASS.
    assert.match(threeReport,
      /Native-converted\/viewer facet winding \(vertex order only\): (consistent|reversed|mixed|ambiguous) \(36 triangles; not mesh-ID parity\)/,
      'The real Chrome/WASM winding witness must evaluate all 36 converted facets');
    console.log('NATIVE_3MF_WORLD_WINDING '+
      threeReport.match(/Native-converted\/viewer facet winding \(vertex order only\): [^.]+\./)[0]);

    // Independent source-of-truth comparison: the source Core triangle indices
    // and row-vector affines were extracted from the actual fixture ZIP by
    // Python, NOT from ThreeMFLoader or the WASM STL converter. The *other*
    // browser tab holds only the locally selected pinned WASM candidate.
    // Do not expose original vertices, file contents, or engine on Pages.
    const coreSource = JSON.parse(await readFile(
      'parity-output/three-build-source-facets.json','utf8'));
    assert.equal(coreSource.source,'synthetic-core-indices');
    assert.equal(coreSource.builds,3);
    assert.equal(coreSource.comparedTriangles,36);
    const coreArchive = Array.from(await readFile('parity-output/three-build-shared-mesh.3mf'));
    const nativeVsSource = await page.evaluate(async ({facets,archive}) => {
      const engine=window.__layerDiagnosticEngine?.engine;
      if(typeof engine?.threeMfToStl!=='function')
        throw new Error('Pinned WASM Core conversion is unavailable in isolated Chrome');
      const {auditNative3mfWorldFacets,auditNative3mfWorldFacetWinding} =
        await import('./scripts/audit-native-3mf-world-facets.mjs');
      const {auditNative3mfStlNormalAlignment} =
        await import('./scripts/audit-native-3mf-stl-normals.mjs');
      const nativeStl=await engine.threeMfToStl(new Uint8Array(archive));
      return {
        shape:auditNative3mfWorldFacets(nativeStl,facets),
        winding:auditNative3mfWorldFacetWinding(nativeStl,facets),
        normals:auditNative3mfStlNormalAlignment(nativeStl),
      };
    },{facets:coreSource.facets,archive:coreArchive});
    assert.deepEqual(nativeVsSource.shape,
      {facets:'consistent',comparedTriangles:36},
      'Core source geometry MUST match the independently converted native STL');
    assert.equal(nativeVsSource.winding.comparedTriangles,36);
    assert.ok(['aligned','opposed','mixed','inconsistent','unavailable'].includes(
      nativeVsSource.normals.normalAlignment));
    assert.equal(nativeVsSource.normals.comparedTriangles,
      nativeVsSource.normals.normalAlignment==='unavailable' ? 0 : 36,
      'STL normal-field witness must never invent partial triangle coverage');
    console.log('NATIVE_3MF_STL_NORMAL_FIELD: '+
      nativeVsSource.normals.normalAlignment+
      ' (advisory facet normals vs STL vertex winding; not Core importer parity)');
    assert.ok(['consistent','reversed','mixed','ambiguous'].includes(
      nativeVsSource.winding.winding),
      'Source/Core to WASM orientation must be independently classified');
    const wasmVsViewer=threeReport.split(
      'Native-converted/viewer facet winding (vertex order only): ')[1]
      ?.split(' (36 triangles;')[0];
    assert.ok(wasmVsViewer,'Native vs viewer orientation witness must be present');
    // Immutable pinned v2.5.0 candidate exhibits an explicit known gap:
    // the flattened STL reverses the original source Core facet order.
    // Require this evidence to be reviewed if the pinned artifact ever differs;
    // do NOT treat reversal as a successful orientation parity result.
    assert.equal(nativeVsSource.winding.winding,'reversed',
      'Pinned native WASM must retain its observed Core-source winding discrepancy');
    assert.equal(wasmVsViewer,'reversed',
      'Pinned native WASM versus ThreeMFLoader winding discrepancy changed');
    console.log('NATIVE_3MF_SOURCE_CORE_WINDING: original Core -> WASM '+
      nativeVsSource.winding.winding+'; WASM -> ThreeMFLoader '+wasmVsViewer+
      ' (36 synthetic triangles; orientation only, not mesh or print parity)');

    // Controlled sign flip: this independent Core fixture changes ONLY
    // triangle v2/v3 order. Its vertices, three build transforms, objects
    // and world geometry are identical to the negative-volume baseline.
    // If the importer repairs negative signed volume on load, the original
    // negative source should read "reversed" (above) but the positive
    // source should read "consistent" when independently converted to STL.
    // Both are inspected locally; never enable these bytes on public Pages.
    const positiveSource = JSON.parse(await readFile(
      'parity-output/three-build-positive-source-facets.json','utf8'));
    assert.equal(positiveSource.source,'synthetic-core-indices');
    assert.equal(positiveSource.builds,3);
    assert.equal(positiveSource.comparedTriangles,36);
    const positiveArchive = Array.from(await readFile(
      'parity-output/three-build-positive-winding.3mf'));
    const positiveNative = await page.evaluate(async ({facets,archive}) => {
      const engine=window.__layerDiagnosticEngine?.engine;
      if(typeof engine?.threeMfToStl!=='function')
        throw new Error('Pinned WASM Core conversion is unavailable');
      const {auditNative3mfWorldFacets,auditNative3mfWorldFacetWinding} =
        await import('./scripts/audit-native-3mf-world-facets.mjs');
      const nativeStl=await engine.threeMfToStl(new Uint8Array(archive));
      return {
        shape:auditNative3mfWorldFacets(nativeStl,facets),
        winding:auditNative3mfWorldFacetWinding(nativeStl,facets),
      };
    },{facets:positiveSource.facets,archive:positiveArchive});
    assert.deepEqual(positiveNative.shape,
      {facets:'consistent',comparedTriangles:36},
      'Positive Core winding must preserve the same 36 world triangle locations');
    assert.equal(positiveNative.winding.comparedTriangles,36);
    console.log('NATIVE_3MF_SIGN_CONTROL: negative-volume Core -> WASM '+
      nativeVsSource.winding.winding+'; positive-volume Core -> WASM '+
      positiveNative.winding.winding+
      ' (36 synthetic faces each; unchanged world geometry, not print parity)');
    assert.equal(positiveNative.winding.winding,'consistent',
      'A positive-volume control should not receive the baseline negative-volume face flip');
    console.log('PASS: real pinned WASM Core negative/positive signed-volume '+
      'control isolates importer auto-orientation as the cause of source/STL winding reversal');

    // Independently test whether the known native translation-frame gap
    // survives the signed-volume control, and whether the source cube's
    // local bounding-box center explains it. Fixture only: no raw matrices,
    // coordinates or IDs leave this evaluation. A fit is not mesh readback.
    // Rebase the synthetic local mesh while preserving every world vertex.
    // The independent Python fixture test checks the Core affine arithmetic.
    execFileSync('python3',['scripts/make_3mf_two_build_fixture.py',
      '--output','parity-output/three-build-rebased-origin.3mf','--rotated-scaled',
      '--third-shared-mesh','--positive-winding','--rebase-local-origin']);
    const rebasedArchive=Array.from(await readFile('parity-output/three-build-rebased-origin.3mf'));
    // Independent asymmetric shape: distinguish bounding-box center from vertex mean.
    execFileSync('python3',['scripts/make_3mf_two_build_fixture.py',
      '--output','parity-output/three-build-asymmetric.3mf','--rotated-scaled',
      '--third-shared-mesh','--positive-winding','--asymmetric-mesh']);
    execFileSync('python3',['scripts/export_core_fixture_facets.py',
      '--input','parity-output/three-build-asymmetric.3mf',
      '--output','parity-output/three-build-asymmetric-source-facets.json']);
    const asymmetricArchive=Array.from(await readFile('parity-output/three-build-asymmetric.3mf'));
    const asymmetricSource=JSON.parse(await readFile(
      'parity-output/three-build-asymmetric-source-facets.json','utf8'));
    assert.equal(asymmetricSource.source,'synthetic-core-indices');
    assert.equal(asymmetricSource.builds,3);
    assert.equal(asymmetricSource.comparedTriangles,36);
    // Reuse the independently generated reversed two-resource fixture. Its
    // mesh centers differ; a single shared local center must not be assumed.
    execFileSync('python3',['scripts/export_core_fixture_facets.py',
      '--input','parity-output/two-build-distinct-reversed.3mf',
      '--output','parity-output/two-build-distinct-source-facets.json']);
    const distinctArchive=Array.from(await readFile('parity-output/two-build-distinct-reversed.3mf'));
    const distinctSource=JSON.parse(await readFile(
      'parity-output/two-build-distinct-source-facets.json','utf8'));
    assert.equal(distinctSource.source,'synthetic-core-indices');
    assert.equal(distinctSource.builds,2);
    assert.equal(distinctSource.comparedTriangles,24);
    // Different resource centers with identical linear maps: geometry must
    // remain intact, but raw transforms alone may not identify the instances.
    execFileSync('python3',['scripts/make_3mf_two_build_fixture.py',
      '--output','parity-output/two-build-distinct-identity.3mf',
      '--distinct-objects','--reverse-build-order']);
    execFileSync('python3',['scripts/export_core_fixture_facets.py',
      '--input','parity-output/two-build-distinct-identity.3mf',
      '--output','parity-output/two-build-distinct-identity-facets.json']);
    const identityArchive=Array.from(await readFile('parity-output/two-build-distinct-identity.3mf'));
    const identitySource=JSON.parse(await readFile(
      'parity-output/two-build-distinct-identity-facets.json','utf8'));
    assert.equal(identitySource.source,'synthetic-core-indices');
    assert.equal(identitySource.builds,2);
    assert.equal(identitySource.comparedTriangles,24);
    const frameSignReport=await page.evaluate(async ({negative,positive,rebased,facets,asymmetric,asymmetricFacets,distinct,distinctFacets,identity,identityFacets})=>{
      if(!globalThis.crossOriginIsolated)throw new Error('Isolated Chrome required');
      const engine=globalThis.__layerDiagnosticEngine?.engine;
      const {auditNative3mfFrameOffsets,auditNative3mfBoundsCenterOffsets}=await import('./scripts/audit-native-3mf-frame-offsets.mjs');
      const angle=Math.PI/6, c=Math.cos(angle), s=Math.sin(angle);
      // Independently specified Core build transforms (column-major).
      const source=[
        [1.5*c,1.5*s,0,0,-0.75*s,0.75*c,0,0,0,0,1.25,0,90,90,0,1],
        [1,0,0,0,0,1,0,0,0,0,1,0,150,90,0,1],
        [0.8,0,0,0,0,1.2,0,0,0,0,0.9,0,195,90,0,1],
      ];
      const read=async (archive,count=3)=>{
        const session=await engine.createSession();
        try {
          await session.initProfile('project.3mf',new Uint8Array(archive));
          const manifest=await session.getManifest();
          if(manifest?.schemaVersion!=='0.7.0'||manifest.instances?.length!==count||
             manifest.objects?.length!==count||manifest.meshes?.length!==count)
            throw new Error('Unexpected synthetic Core manifest cardinality');
          const instances=manifest.instances;
          const matrices=instances.map(item=>item?.transform?.matrix);
          if(matrices.some(m=>!Array.isArray(m)||m.length!==16||!m.every(Number.isFinite)))
            throw new Error('Missing native affine for fixture');
          return instances;
        } finally { await session.dispose(); }
      };
      const a=await read(negative), b=await read(positive), rebasedInstances=await read(rebased);
      const shiftMatrix=(m,center)=>{
        const out=m.slice();
        for(let axis=0;axis<3;axis++)
          out[12+axis]+=m[axis]*center[0]+m[4+axis]*center[1]+m[8+axis]*center[2];
        return out;
      };
      const shifted=center=>source.map(m=>shiftMatrix(m,center));
      const classify=instances=>({
        raw:auditNative3mfFrameOffsets(instances,source),
        xyCenter:auditNative3mfFrameOffsets(instances,shifted([10,10,0])),
        xyzCenter:auditNative3mfFrameOffsets(instances,shifted([10,10,10])),
      });
      // Compare actual native affine multisets between sign variants without
      // ignoring translation. Unique 3x3 matrices distinguish these builds;
      // array order or numeric native IDs are not correspondence evidence.
      const linear=[0,1,2,4,5,6,8,9,10], translation=[3,7,11];
      const compareAbsolute=(left,right)=>{
        const choices=left.map(item=>right.flatMap((other,j)=>
          linear.every(k=>Math.abs(item.transform.matrix[k]-other.transform.matrix[k])<=1e-5)?[j]:[]));
        const unique=choices.every(x=>x.length===1)&&new Set(choices.map(x=>x[0])).size===3;
        const invariant=unique&&left.every((item,i)=>translation.every(k=>
          Math.abs(item.transform.matrix[k]-right[choices[i][0]].transform.matrix[k])<=0.05));
        return {unique,invariant};
      };
      const sign=compareAbsolute(a,b);
      const origin=compareAbsolute(b,rebasedInstances);
      const {auditNative3mfWorldFacets}=await import('./scripts/audit-native-3mf-world-facets.mjs');
      const rebasedStl=await engine.threeMfToStl(new Uint8Array(rebased));
      const asymmetricInstances=await read(asymmetric);
      const asymmetricStl=await engine.threeMfToStl(new Uint8Array(asymmetric));
      const distinctInstances=await read(distinct,2);
      const distinctStl=await engine.threeMfToStl(new Uint8Array(distinct));
      // Build order is object 2 then object 1. The second resource's
      // dimensions are (10,15,25), rather than (20,20,20).
      const distinctMatrices=[source[1],source[0]];
      const distinctCenters=[[5,7.5,12.5],[10,10,10]];
      const classifyDistinct=centers=>auditNative3mfFrameOffsets(distinctInstances,
        distinctMatrices.map((m,i)=>shiftMatrix(m,centers[i])));
      const identityInstances=await read(identity,2);
      const identityStl=await engine.threeMfToStl(new Uint8Array(identity));
      // Reversed build order: object 2 at (150,90,0), object 1 at (90,90,0).
      const identityMatrices=[source[1],shiftMatrix(source[1],[-60,0,0])];
      const classifyIdentity=centers=>auditNative3mfFrameOffsets(identityInstances,
        identityMatrices.map((m,i)=>shiftMatrix(m,centers[i])));
      const coreBounds=[{min:[0,0,0],max:[10,15,25]},{min:[0,0,0],max:[20,20,20]}];
      const withBounds=(instances,matrices)=>auditNative3mfBoundsCenterOffsets(instances,
        matrices.map((matrix,i)=>({matrix,bounds:coreBounds[i]})).reverse());
      return {negative:classify(a),positive:classify(b),unique:sign.unique,signInvariant:sign.invariant,
        rebase:{...origin,
          raw:auditNative3mfFrameOffsets(rebasedInstances,shifted([-7,3,-11])),
          // (t - A*d) + A*(center+d) = t + A*center.
          xyzCenter:auditNative3mfFrameOffsets(rebasedInstances,shifted([10,10,10])),
          world:auditNative3mfWorldFacets(rebasedStl,facets)},
        asymmetric:{
          raw:auditNative3mfFrameOffsets(asymmetricInstances,source),
          boundsCenter:auditNative3mfFrameOffsets(asymmetricInstances,shifted([14,10,10])),
          vertexMean:auditNative3mfFrameOffsets(asymmetricInstances,shifted([11,10,10])),
          world:auditNative3mfWorldFacets(asymmetricStl,asymmetricFacets)},
        distinct:{
          raw:auditNative3mfFrameOffsets(distinctInstances,distinctMatrices),
          perMeshCenter:classifyDistinct(distinctCenters),
          boundsAudit:withBounds(distinctInstances,distinctMatrices),
          sharedCubeCenter:classifyDistinct([[10,10,10],[10,10,10]]),
          swappedCenters:classifyDistinct([...distinctCenters].reverse()),
          world:auditNative3mfWorldFacets(distinctStl,distinctFacets)},
        identicalLinearDistinct:{
          raw:auditNative3mfFrameOffsets(identityInstances,identityMatrices),
          perMeshCenter:classifyIdentity(distinctCenters),
          boundsAudit:withBounds(identityInstances,identityMatrices),
          sharedCubeCenter:classifyIdentity([[10,10,10],[10,10,10]]),
          swappedCenters:classifyIdentity([...distinctCenters].reverse()),
          world:auditNative3mfWorldFacets(identityStl,identityFacets)},
        nativeMeshVerticesReadBack:false,desktopParity:false};
    },{negative:coreArchive,positive:positiveArchive,rebased:rebasedArchive,facets:positiveSource.facets,
      asymmetric:asymmetricArchive,asymmetricFacets:asymmetricSource.facets,
      distinct:distinctArchive,distinctFacets:distinctSource.facets,
      identity:identityArchive,identityFacets:identitySource.facets});
    console.log('NATIVE_3MF_FRAME_SIGN_CENTER '+JSON.stringify(frameSignReport));

    assert.deepEqual(frameSignReport.negative.raw,{frame:'instance-dependent',comparedInstances:3},
      'Previously observed native Core frame gap must remain explicit');
    assert.equal(frameSignReport.unique,true,'Signed-volume control requires unique linear matches');
    assert.equal(frameSignReport.signInvariant,true,'Core winding alone changed native affine placement');
    assert.deepEqual(frameSignReport.positive,frameSignReport.negative,
      'Winding variants must give identical frame-hypothesis classifications');
    for(const key of ['xyCenter','xyzCenter']){
      assert.ok(['common-offset','instance-dependent'].includes(frameSignReport.negative[key].frame),
        'Center hypothesis must be evaluated, not silently unavailable');
      assert.equal(frameSignReport.negative[key].comparedInstances,3);
    }
    assert.deepEqual(frameSignReport.positive.xyzCenter,{frame:'common-offset',comparedInstances:3},
      'Previously observed XYZ center fit must remain explicit');
    assert.equal(frameSignReport.rebase.unique,true,'Rebase requires unique linear matches');
    assert.deepEqual(frameSignReport.rebase.world,{facets:'consistent',comparedTriangles:36},
      'Rebased Core conversion must preserve independently extracted world facets');
    // Pin the measured result of #46221382977 for this candidate and fixture.
    assert.equal(frameSignReport.rebase.invariant,true,'Observed native rebase invariance changed');
    assert.deepEqual(frameSignReport.rebase.raw,{frame:'instance-dependent',comparedInstances:3});
    assert.deepEqual(frameSignReport.rebase.xyzCenter,{frame:'common-offset',comparedInstances:3});
    console.log('NATIVE_3MF_ORIGIN_REBASE '+JSON.stringify(frameSignReport.rebase));
    assert.deepEqual(frameSignReport.asymmetric.world,{facets:'consistent',comparedTriangles:36},
      'Asymmetric Core conversion must preserve independently extracted world facets');
    // Pin the actual observation from #46228138471, not a presumed fit.
    assert.deepEqual(frameSignReport.asymmetric.raw,{frame:'instance-dependent',comparedInstances:3});
    assert.deepEqual(frameSignReport.asymmetric.boundsCenter,{frame:'common-offset',comparedInstances:3});
    assert.deepEqual(frameSignReport.asymmetric.vertexMean,{frame:'instance-dependent',comparedInstances:3});
    console.log('NATIVE_3MF_ASYMMETRIC_CENTER '+JSON.stringify(frameSignReport.asymmetric));
    assert.deepEqual(frameSignReport.distinct.world,{facets:'consistent',comparedTriangles:24},
      'Both distinct Core resources must preserve independently extracted world facets');
    // Pin the observed #46230002245 result, including both negative controls.
    for(const key of ['raw','sharedCubeCenter','swappedCenters'])
      assert.deepEqual(frameSignReport.distinct[key],{frame:'instance-dependent',comparedInstances:2});
    assert.deepEqual(frameSignReport.distinct.perMeshCenter,{frame:'common-offset',comparedInstances:2});
    console.log('NATIVE_3MF_DISTINCT_CENTERS '+JSON.stringify(frameSignReport.distinct));
    assert.deepEqual(frameSignReport.identicalLinearDistinct.world,{facets:'consistent',comparedTriangles:24});
    // Observed on #46234178995: only the per-resource centers resolve the
    // repeated linear transforms. Keep all negative controls explicit.
    for(const key of ['raw','sharedCubeCenter','swappedCenters'])
      assert.deepEqual(frameSignReport.identicalLinearDistinct[key],{frame:'ambiguous',comparedInstances:0});
    assert.deepEqual(frameSignReport.identicalLinearDistinct.perMeshCenter,{frame:'common-offset',comparedInstances:2});
    for(const key of ['distinct','identicalLinearDistinct'])
      assert.deepEqual(frameSignReport[key].boundsAudit,frameSignReport[key].perMeshCenter,
        'Reusable bounds audit must agree with the independent synthetic center control: '+key);
    console.log('NATIVE_3MF_IDENTICAL_LINEAR_DISTINCT '+JSON.stringify(frameSignReport.identicalLinearDistinct));
    await writeFile('parity-output/core-frame-sign-center-summary.json',
      JSON.stringify(frameSignReport,null,2)+'\n');

    // Observed in the pinned v2.5.0 WASM: one shared Core resource is
    // imported as THREE separate native manifest meshes/objects. Therefore
    // a mesh-ID-based "shared local origin" solver has zero eligible groups;
    // never infer a common pivot from matching world-space geometry alone.
    assert.match(threeReport,/^Native 3MF read-only import: 3 objects, 3 instances, 3 meshes,/,
      'Pin the real native normalization cardinality, not the original Core resource count');
    assert.match(threeReport,/Shared native mesh local-origin hypothesis: insufficient-shared-instances \(0 matched shared-mesh instances; not proof\)\./,
      'Distinct native mesh IDs must not be silently grouped by source Core object ID');
    console.log('KNOWN GAP: pinned native 3MF importer expands one shared Core mesh to 3 native meshes; shared-mesh reframe residual is not identifiable from native mesh IDs alone');
    assert.deepEqual(await mfPage.evaluate(()=>globalThis.__layer3mfViewportAudit?.()),
      threeBefore,'Third shared-mesh 3MF inspection must not alter viewport');
    assert.equal(await mfPage.locator('#lab-slice').isDisabled(),true,
      'The synthetic three-build 3MF must not enable unverified printer slicing');
    console.log('PASS: real isolated Chrome/WASM three-build source-mesh duplication detected without false reframe parity; 36 world facets consistent; no printing');



  } finally {
    await mfPage.close();
  }
} finally {
  await browser.close();
}
