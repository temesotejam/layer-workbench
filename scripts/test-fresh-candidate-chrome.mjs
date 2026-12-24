// Same-run fresh candidate smoke. No archived identity, upload, or print approval.
// Deliberately separate from the full historical pinned browser gate.
import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeParityCubeStl} from './parity-cube-fixture.mjs';
import {parseGcodeToolpaths} from './gcode-preview-parser.mjs';
import {auditWasmCubeDeposition} from './audit-wasm-cube-deposition.mjs';

const base='http://127.0.0.1:8766/';
const dir='orcawasm/artifacts';
const js=await readFile(dir+'/slicer-mt.js');
const wasm=await readFile(dir+'/slicer-mt.wasm');
assert.ok(js.length>0&&wasm.length>8);
assert.deepEqual([...wasm.subarray(0,8)],[0,97,115,109,1,0,0,0]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
console.log('FRESH_CANDIDATE_INPUT '+JSON.stringify({js_sha256:sha(js),wasm_sha256:sha(wasm),js_bytes:js.length,wasm_bytes:wasm.length}));
const browser=await chromium.launch({channel:'chrome',headless:true,
  args:['--no-sandbox','--disable-dev-shm-usage','--enable-webgl','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const response=await page.goto(base+'engine-probe.html',{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200);
  assert.equal(new URL(page.url()).origin,new URL(base).origin);
  assert.equal(await page.evaluate(()=>crossOriginIsolated&&typeof SharedArrayBuffer==='function'),true);
  await page.locator('#engine-js').setInputFiles({name:'slicer-mt.js',mimeType:'text/javascript',buffer:js});
  await page.locator('#engine-wasm').setInputFiles({name:'slicer-mt.wasm',mimeType:'application/wasm',buffer:wasm});
  await page.locator('#probe').click();
  await page.waitForFunction(()=>{
    const text=document.querySelector('#probe-output')?.textContent??'';
    return text.includes('"family": "OrcaSlicer"')||text.startsWith('FAILED:');
  },null,{timeout:90000});
  const text=await page.locator('#probe-output').innerText();
  if(text.startsWith('FAILED:'))throw Error(text);
  const cap=JSON.parse(text);
  assert.equal(cap.api.version,'0.7.0');
  assert.equal(cap.engine.family,'OrcaSlicer');
  assert.equal(cap.engine.version,'2.5.0');
  await page.locator('#slice-stl').setInputFiles({name:'cube-test.stl',mimeType:'model/stl',buffer:makeParityCubeStl()});
  await page.locator('#slice-model').click();
  await page.waitForFunction(()=>{
    const text=document.querySelector('#slice-output')?.textContent??'';
    return text.startsWith('PASS:')||text.startsWith('FAILED:');
  },null,{timeout:120000});
  assert.match(await page.locator('#slice-output').innerText(),/PASS: G-code generated/);
  const link=page.locator('#download-gcode');
  assert.equal(await link.isVisible(),true);
  const code=await link.evaluate(async anchor=>{
    if(!anchor.href.startsWith('blob:'))throw Error('Expected local blob');
    const result=await fetch(anchor.href);
    if(!result.ok)throw Error('Cannot read generated G-code');
    return result.text();
  });
  assert.ok(code.length>1000&&code.length<20_000_000);
  const parsed=parseGcodeToolpaths(code);
  assert.equal(parsed.skippedMalformedMotion,0);
  assert.equal(parsed.layers.length>=2,true);
  assert.ok(parsed.extrusions>10);
  assert.equal(auditWasmCubeDeposition(parsed).passed,true);
  const rates=parsed.layers.flatMap(layer=>layer.segments).filter(s=>s.extrusion&&Number.isFinite(s.feedrateMmMin)).map(s=>s.feedrateMmMin);
  assert.ok(rates.length>10&&rates.every(f=>f>0));
  console.log('PASS: fresh candidate initialized in isolated Chrome and deposited the cube fixture; '+JSON.stringify({gcode_sha256:sha(code),layers:parsed.layers.length,extrusions:parsed.extrusions,previous_archive_equivalence:false,printer_ready:false}));
}finally{
  await browser.close();
}
