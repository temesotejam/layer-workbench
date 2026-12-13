// Actual Prepare controls -> source-preserving translation download.
// Only the CI-authored official native multipart fixture is exercised.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright';

const original=await readFile('native-cli-output/native-v250-project.3mf');
const browser=await chromium.launch({channel:'chrome',headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage','--enable-webgl',
    '--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({acceptDownloads:true});
  // Keep the same pinned Three.js version as index.html without CDN variability.
  await page.route('https://cdn.jsdelivr.net/npm/three@0.180.0/**',async route=>{
    const path=new URL(route.request().url()).pathname.slice('/npm/three@0.180.0/'.length);
    if(!/^[A-Za-z0-9_./-]+\.js$/.test(path)||path.split('/').includes('..'))return route.abort();
    await route.fulfill({path:resolve('node_modules/three',path),
      contentType:'application/javascript',headers:{'access-control-allow-origin':'*',
        'cross-origin-resource-policy':'cross-origin'}});
  });
  const base='http://127.0.0.1:8766/';
  await page.goto(base+'?engineLab=1');
  await page.locator('#lab-load').waitFor();
  assert.equal(await page.locator('#lab-source-save').count(),0);
  await page.goto(base+'?engineLab=1&source3mfSave=1');
  assert.equal(await page.evaluate(()=>crossOriginIsolated),true);
  await page.locator('#lab-source-capture').waitFor();
  await page.locator('#model-file').setInputFiles({name:'official.3mf',mimeType:'model/3mf',buffer:original});
  await page.waitForFunction(()=>document.querySelectorAll('#object-tree [data-object-id]').length===2);
  for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],
    ['#lab-wasm','slicer-mt.wasm','application/wasm']]){
    await page.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile('engine-test-artifacts/'+name)});
  }
  await page.locator('#lab-load').click();
  await page.waitForFunction(()=>!document.querySelector('#lab-source-capture')?.disabled,null,{timeout:90000});
  const waitResult=()=>page.waitForFunction(()=>/^(PASS|FAILED):/.test(document.querySelector('#lab-source-status')?.textContent??''));
  await page.locator('#lab-source-capture').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: original source verified; 24 triangles/);
  let downloads=0;
  page.on('download',()=>downloads++);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,0);
  await page.locator('#object-tree [data-object-id]').nth(0).click();
  const edit=async(id,value)=>{
    await page.locator(id).fill(String(value));
    await page.locator(id).press('Tab');
  };
  const x=Number(await page.locator('#transform-x').inputValue());
  const y=Number(await page.locator('#transform-y').inputValue());
  assert.ok(Number.isFinite(x)&&Number.isFinite(y));
  await edit('#transform-x',x+12);
  await edit('#transform-y',y-7);
  const downloaded=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  const download=await downloaded;
  assert.equal(download.suggestedFilename(),'verified-moved-source.3mf');
  await download.saveAs('native-cli-output/browser-prepare-translated.3mf');
  assert.equal(downloads,1);
  // The next save starts from the original archive, not the first download.
  // Both displayed builds now have independent translation deltas.
  await page.locator('#object-tree [data-object-id]').nth(1).click();
  const x2=Number(await page.locator('#transform-x').inputValue());
  const y2=Number(await page.locator('#transform-y').inputValue());
  assert.ok(Number.isFinite(x2)&&Number.isFinite(y2));
  await edit('#transform-x',x2+8);
  await edit('#transform-y',y2+4);
  const bothDownloaded=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await bothDownloaded).saveAs('native-cli-output/browser-prepare-translated-both.3mf');
  assert.equal(downloads,2);
  const invalid=await page.evaluate(async()=>{
    const {preserveNativeSourceTranslations}=await import('/scripts/preserve-native-source-translation.mjs');
    const a={index:0,delta:[1,0,0]};
    const cases=[[],[a,a],[a,{index:1,delta:[0,0,0]}],
      [a,{index:1,delta:[1,,0]}],[a,{index:2,delta:[1,0,0]}],
      [a,{index:1,delta:[1001,0,0]}],new Array(1)];
    let refused=0;
    for(const changes of cases){
      try{await preserveNativeSourceTranslations(new Uint8Array(),{changes,optIn:true});}
      catch(e){if(e.message==='Unsupported source-preserving 3MF build edit')refused++;}
    }
    return refused;
  });
  assert.equal(invalid,7);
  // Rotate build 0 about its original source anchor while preserving both moves.
  await page.locator('#object-tree [data-object-id]').nth(0).click();
  const rz=Number(await page.locator('#transform-rz').inputValue());
  assert.ok(Number.isFinite(rz));
  await edit('#transform-rz',rz+15);
  const rigidDownloaded=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await rigidDownloaded).saveAs('native-cli-output/browser-prepare-rigid-z.3mf');
  assert.equal(downloads,3);
  // Undo rotation, then redo it. Both saves must still use original source.
  for(const [button,name] of [['#undo-viewer','undo'],['#redo-viewer','redo']]){
    await page.locator(button).click();
    const d=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await d).saveAs('native-cli-output/browser-prepare-rigid-'+name+'.3mf');
  }
  assert.equal(downloads,5);
  // An oversized single-axis scale is refused. Complete a uniform 110%
  // scale on the same rotated build and require a verified source download.
  const scales=await Promise.all(['sx','sy','sz'].map(async key=>Number(await page.locator('#transform-'+key).inputValue())));
  assert.deepEqual(scales,[1,1,1]);
  await edit('#transform-sx',1.6);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,5);
  await edit('#transform-sx',1.1);
  await edit('#transform-sy',1.1);
  await edit('#transform-sz',1.1);
  const scaled=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await scaled).saveAs('native-cli-output/browser-prepare-uniform-scale.3mf');
  assert.equal(downloads,6);
  // Real GUI nonuniform scale on the rotated first build, keeping both moves.
  for(const [key,value] of [['sx',1.2],['sy',0.8],['sz',1.1]])await edit('#transform-'+key,value);
  const nonuniform=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await nonuniform).saveAs('native-cli-output/browser-prepare-nonuniform-scale.3mf');
  assert.equal(downloads,7);
  // Reject an otherwise uniform factor outside the supported range.
  for(const key of ['sx','sy','sz'])await edit('#transform-'+key,1.6);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,7);
  for(const key of ['sx','sy','sz'])await edit('#transform-'+key,1);
  // A nonzero rotation below 0.1 degrees remains outside the verified path.
  await edit('#transform-rz',rz+0.09);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,7);
  // Restore original Z pose and exercise single-axis tilt via real numeric controls.
  await edit('#transform-rz',rz);
  const rx=Number(await page.locator('#transform-rx').inputValue());
  const ry=Number(await page.locator('#transform-ry').inputValue());
  assert.ok(Number.isFinite(rx)&&Number.isFinite(ry));
  for(const [key,value,name] of [['rx',rx+15,'x'],['ry',ry-15,'y']]){
    await edit('#transform-'+key,value);
    const tilted=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await tilted).saveAs('native-cli-output/browser-prepare-rotated-'+name+'.3mf');
    await edit('#transform-'+key,key==='rx'?rx:ry);
  }
  assert.equal(downloads,9);
  await edit('#transform-rx',rx+10);
  await edit('#transform-ry',ry-10);
  const xy=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await xy).saveAs('native-cli-output/browser-prepare-rotated-xy.3mf');
  assert.equal(downloads,10);
  // Over-budget pure XY and over-budget three-axis rotation remain refused.
  await edit('#transform-rx',rx+55);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,10);
  await edit('#transform-rx',rx+10);
  await edit('#transform-rz',rz+55);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,10);
  await edit('#transform-rz',rz);
  await edit('#transform-ry',ry);
  await edit('#transform-rx',rx);
  // A different X/Z factor exercises the same-column Y angle calculation.
  for(const [key,value] of [['sx',1.2],['sy',0.8],['sz',1.1]])await edit('#transform-'+key,value);
  for(const [key,value,name] of [['rx',rx+15,'x'],['ry',ry-15,'y']]){
    await edit('#transform-'+key,value);
    const tilted=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await tilted).saveAs('native-cli-output/browser-prepare-scaled-rotated-'+name+'.3mf');
    await edit('#transform-'+key,key==='rx'?rx:ry);
  }
  assert.equal(downloads,12);
  // Nonuniform scale followed by bounded combined X/Y rotation.
  await edit('#transform-rx',rx+10);
  await edit('#transform-ry',ry-10);
  const scaledXY=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await scaledXY).saveAs('native-cli-output/browser-prepare-scaled-rotated-xy.3mf');
  assert.equal(downloads,13);
  // Scale must not bypass the combined angle gates.
  await edit('#transform-rx',rx+55);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,13);
  await edit('#transform-rx',rx+10);
  await edit('#transform-rz',rz+55);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,13);
  await edit('#transform-rz',rz);
  await edit('#transform-sz',1.6);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,13);
  // Pure XYZ relative rotation, retaining both original-source translations.
  for(const key of ['sx','sy','sz'])await edit('#transform-'+key,1);
  await edit('#transform-rz',rz+5);
  const xyz=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await xyz).saveAs('native-cli-output/browser-prepare-rotated-xyz.3mf');
  assert.equal(downloads,14);
  // The same three-axis pose with anisotropic world-axis scale.
  for(const [key,value] of [['sx',1.2],['sy',0.8],['sz',1.1]])await edit('#transform-'+key,value);
  const scaledXYZ=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await scaledXYZ).saveAs('native-cli-output/browser-prepare-scaled-rotated-xyz.3mf');
  assert.equal(downloads,15);
  await edit('#transform-sz',1.6);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,15);
  // Both formerly unsupported two-axis pairs, with the same anisotropic scale.
  await edit('#transform-sz',1.1);
  for(const [ax,ay,name] of [[10,0,'xz'],[0,-10,'yz']]){
    await edit('#transform-rx',rx+ax);
    await edit('#transform-ry',ry+ay);
    const pair=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await pair).saveAs('native-cli-output/browser-prepare-scaled-rotated-'+name+'.3mf');
  }
  assert.equal(downloads,17);
  // The new path must still refuse a YZ pair beyond the combined-angle bound.
  await edit('#transform-ry',ry-58);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,17);
  // Inclusive angle and scale endpoints must survive floating-point extraction.
  await edit('#transform-rx',rx);
  await edit('#transform-ry',ry);
  for(const [key,value] of [['sx',0.75],['sy',1.25],['sz',1]])await edit('#transform-'+key,value);
  for(const [angle,name] of [[1,'min'],[-30,'max']]){
    await edit('#transform-rz',rz+angle);
    const edge=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await edge).saveAs('native-cli-output/browser-prepare-boundary-'+name+'.3mf');
  }
  assert.equal(downloads,19);
  // The wider Prepare-only endpoints must also survive a real GUI edit.
  for(const [key,value] of [['sx',0.5],['sy',1.5],['sz',1]])await edit('#transform-'+key,value);
  await edit('#transform-rz',rz+15);
  const wide=page.waitForEvent('download',{timeout:30000});
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
  await (await wide).saveAs('native-cli-output/browser-prepare-wide-scale.3mf');
  assert.equal(downloads,20);
  // Wider Z-only rotation endpoints on the same anisotropically scaled build.
  for(const [angle,name] of [[60,'positive'],[-60,'negative'],[90,'quarter-positive'],[-90,'quarter-negative'],[180,'half-positive'],[-180,'half-negative'],[0.1,'fine-positive'],[-0.1,'fine-negative']]){
    await edit('#transform-rz',rz+angle);
    const turn=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await turn).saveAs('native-cli-output/browser-prepare-wide-z-'+name+'.3mf');
  }
  assert.equal(downloads,28);
  // Restore the original test pose; all other guards must still apply.
  await edit('#transform-rz',rz+15);
  for(const [key,value,restore] of [['sx',0.499,0.5],['sy',1.501,1.5],['rz',rz-0.09,rz+15],['rz',rz+0.09,rz+15]]){
    await edit('#transform-'+key,value);
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
    assert.equal(downloads,28);
    await edit('#transform-'+key,restore);
  }
  // Single-axis tilt with wide anisotropic scale; retain the original source anchor.
  await edit('#transform-rz',rz);
  for(const [key,base,axis] of [['rx',rx,'x'],['ry',ry,'y']])for(const [angle,sign] of [[60,'positive'],[-60,'negative'],[90,'quarter-positive'],[-90,'quarter-negative'],[180,'half-positive'],[-180,'half-negative'],[0.1,'fine-positive'],[-0.1,'fine-negative']]){
    const name=axis+'-'+sign;
    await edit('#transform-'+key,base+angle);
    const tilted=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await tilted).saveAs('native-cli-output/browser-prepare-wide-tilt-'+name+'.3mf');
    await edit('#transform-'+key,base);
  }
  assert.equal(downloads,44);
  // Below-minimum single-axis tilts must still fail; angles are principal modulo 360.
  for(const key of ['rx','ry']){
    const base=key==='rx'?rx:ry;
    await edit('#transform-'+key,base+0.09);
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
    assert.equal(downloads,44);
    await edit('#transform-'+key,base);
  }
  // Wider combined poses, including the inclusive 60-degree XY boundary.
  for(const [name,ax,ay,az] of [["wide-xy",30,-30,0],["wide-xyz",20,-25,10],["wide-xz",35,0,-15],["wide-yz",0,35,-15]]){
    for(const [key,value] of [['rx',rx+ax],['ry',ry+ay],['rz',rz+az]])await edit('#transform-'+key,value);
    const rotated=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();
    await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await rotated).saveAs('native-cli-output/browser-prepare-scaled-rotated-'+name+'.3mf');
  }
  assert.equal(downloads,48);
  for(const [key,value] of [['rx',rx+30],['ry',ry-30.01],['rz',rz]])await edit('#transform-'+key,value);
  await page.locator('#lab-source-save').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,48);
  // Separate explicit opt-in, leaving all original bounded-path assertions intact.
  await page.goto(base+'?engineLab=1&source3mfSave=1&source3mfFullRotation=1');
  assert.equal(await page.evaluate(()=>crossOriginIsolated),true);
  await page.locator('#lab-source-capture').waitFor();
  await page.locator('#model-file').setInputFiles({name:'official.3mf',mimeType:'model/3mf',buffer:original});
  await page.waitForFunction(()=>document.querySelectorAll('#object-tree [data-object-id]').length===2);
  for(const [id,name,type] of [['#lab-js','slicer-mt.js','text/javascript'],['#lab-wasm','slicer-mt.wasm','application/wasm']])
    await page.locator(id).setInputFiles({name,mimeType:type,buffer:await readFile('engine-test-artifacts/'+name)});
  await page.locator('#lab-load').click();
  await page.waitForFunction(()=>!document.querySelector('#lab-source-capture')?.disabled,null,{timeout:90000});
  await page.locator('#lab-source-capture').click();
  await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: original source verified; 24 triangles/);
  await page.locator('#object-tree [data-object-id]').nth(1).click();
  await edit('#transform-x',x2+8);await edit('#transform-y',y2+4);
  await page.locator('#object-tree [data-object-id]').nth(0).click();
  await edit('#transform-x',x+12);await edit('#transform-y',y-7);
  for(const [key,value] of [['sx',0.5],['sy',1.5],['sz',1]])await edit('#transform-'+key,value);
  for(const [name,ax,ay,az] of [["full-gimbal-positive",20,90,10],["full-gimbal-negative",-20,-90,10],["full-near-gimbal",20,89.9,-10],["full-large",120,-110,145]]){
    for(const [key,value] of [['rx',rx+ax],['ry',ry+ay],['rz',rz+az]])await edit('#transform-'+key,value);
    const rotated=page.waitForEvent('download',{timeout:30000});
    await page.locator('#lab-source-save').click();await waitResult();
    assert.match(await page.locator('#lab-source-status').innerText(),/^PASS: moved source verified; 24 triangles/);
    await (await rotated).saveAs('native-cli-output/browser-prepare-scaled-rotated-'+name+'.3mf');
  }
  assert.equal(downloads,52);
  await edit('#transform-sx',0.499);
  await page.locator('#lab-source-save').click();await waitResult();
  assert.match(await page.locator('#lab-source-status').innerText(),/^FAILED:/);
  assert.equal(downloads,52);
  console.log('PASS: explicit direct-matrix Prepare gimbal-lock and wide rotations, invalid scale refusal');
  console.log('PASS: actual Prepare rotation/scale endpoints and full principal Z/scale, full principal single-axis X/Y tilt, fine principal endpoints, below-minimum and outside-scale refusal, bounded rotations, translations and history');
}finally{await browser.close();}
