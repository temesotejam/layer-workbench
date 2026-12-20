// Isolated localhost UI regression; synthetic commands, no engine or printer use.
import {chromium} from "playwright";
import assert from "node:assert/strict";
const base=process.env.ENGINE_PROBE_URL||"http://127.0.0.1:8766/";
const url=new URL(base);
assert.ok(["127.0.0.1","localhost"].includes(url.hostname),"localhost only");
const browser=await chromium.launch({channel:"chrome",headless:true,
  args:["--no-sandbox","--disable-dev-shm-usage","--enable-webgl","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
try {
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const response=await page.goto(new URL("?engineLab=1",url).href,{waitUntil:"domcontentloaded"});
  assert.equal(response.status(),200);
  const result=await page.evaluate(async()=>{
    if(!crossOriginIsolated)throw new Error("COOP/COEP missing");
    const {parseGcodeToolpaths}=await import("./scripts/gcode-preview-parser.mjs");
    const {createThreeDToolpathPreview}=await import("./scripts/gcode-3d-preview.mjs");
    const root=document.createElement("div");
    document.body.appendChild(root);
    const preview=createThreeDToolpathPreview(root);
    const parsed=parseGcodeToolpaths(["M83","M104 S220","G1 Z0.2","G1 X1 E1",
      "M140 S0","G1 X2 E1","M190 S50","G1 X3 E1","M140 S65","G1 X4 E1",
      "G1 X5","M140 S60 P1","G1 X6 E1"].join("\n"));
    preview.show(parsed);
    const select=root.querySelector("#lab-3d-color-mode");
    const host=root.querySelector("#lab-3d-canvas");
    const legend=root.querySelector("#lab-3d-color-legend");
    const snapshot=()=>({mode:host.dataset.colorMode,classes:Number(host.dataset.activeColorClasses),
      segments:Number(host.dataset.segmentCount),legend:legend.textContent});
    const choose=value=>{select.value=value;select.dispatchEvent(new Event("change"));return snapshot();};
    const nozzle=choose("temperature");
    const bed=choose("bed-temperature");
    const back=choose("tool");
    preview.clear();
    const cleared=snapshot();
    root.remove();
    return {nozzle,bed,back,cleared};
  });
  assert.equal(result.nozzle.mode,"temperature");
  assert.equal(result.nozzle.classes,1);
  assert.equal(result.bed.mode,"bed-temperature");
  assert.equal(result.bed.classes,4); // unknown, zero, 50 and 65
  assert.match(result.bed.legend,/explicit bed setpoint.*not measured/);
  assert.equal(result.bed.segments,result.nozzle.segments);
  assert.equal(result.back.segments,result.bed.segments);
  assert.equal(result.back.mode,"tool");
  assert.equal(result.cleared.mode,"tool");
  assert.equal(result.cleared.segments,0);
  console.log("PASS: isolated Chrome bed palette mode, independent nozzle, unknown/zero classes, unchanged path count and clear");
} finally {await browser.close();}
