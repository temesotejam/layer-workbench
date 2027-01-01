// Opt-in localhost /?engineLab=1: bridge the Prepare selection to the
// previously verified candidate, without deploying that binary to Pages.
// Mesh-only STL and OBJ (locally converted to STL); checked affine transforms.
// Native CAD/STEP, OBJ materials, and full printer profiles remain unsupported.
import { loadSelectedEngine, checkIsolation } from "./probe-engine.mjs";
import { sliceMultiStlWithEngine } from "./slice-stl.mjs";
import {readTestProcessFile} from "./test-process-profile.mjs";
import {readProcessPresetBundle} from "./process-preset-inheritance.mjs";
import {readOrcaProfileCollection} from "./orca-profile-collection.mjs";
import {listVendorProfileEntries,resolveSparseIndexedOrcaFamily,resolveSparseIndexedOrcaProfiles,resolveFullSparseIndexedOrcaFamily,inspectIndexedOrcaMachineDefaults} from "./orca-vendor-index.mjs";
import {createLayerPreview} from "./gcode-layer-preview.mjs";
import {objToBinaryStl} from "./obj-to-stl.mjs";
import {inspectNative3mf} from "./inspect-native-3mf.mjs";
import {openPrivateViewerEditSession} from "./bridge-viewer-centered-transform.mjs";
import {MAX_WORLD_FACETS,auditNative3mfWorldFacetGroups,auditNative3mfWorldFacetWinding} from "./audit-native-3mf-world-facets.mjs";
import * as THREE from "three";
import {validatePrepareRelativeLinear} from "./prepare-relative-linear.mjs";

// Pinned PrintConfig.cpp:777-795,6271-6324 and PresetBundle.cpp:5246-5251.
// Compare only explicitly declared single-slot defaults. Native selection uses
// effective extruder/nozzle state, which this local source inspection lacks.
// In particular, missing raw keys are not proof of native default values.
function inspectDeclaredMachineVariant(full, selected) {
  if(!selected)return null;
  const read=(key,allowed)=>{
    if(!Object.hasOwn(full.settings,key))return {status:'not-declared',value:null,source:null};
    const raw=full.settings[key], value=Array.isArray(raw)&&raw.length===1?raw[0]:raw;
    const source=full.sourceIdentityByKey[key]??null;
    return typeof value==='string'&&allowed.includes(value)
      ? {status:'explicit',value,source}
      : {status:'unresolved',value:null,source};
  };
  const extruderType=read('extruder_type',['Direct Drive','Bowden']);
  const defaultNozzleVolumeType=read('default_nozzle_volume_type',
    ['Standard','High Flow','Hybrid','TPU High Flow','E3D High Flow','Extra High Flow']);
  const declaredVariant=extruderType.value&&defaultNozzleVolumeType.value
    ? extruderType.value+' '+defaultNozzleVolumeType.value:null;
  return {selectedVariant:selected,extruderType,defaultNozzleVolumeType,declaredVariant,
    comparison:declaredVariant===null?'unknown':declaredVariant===selected?'matches-declared-default':'differs-from-declared-default',
    requiresNativeSelectionResolution:true,usableForPrinting:false};
}

// Only the opt-in isolated viewer uses this bounded geometry witness. The
// importer applies a *translation-only* -128 mm root mapping. Undo exactly
// that mapping before comparing with native Core 3MF world millimeters.
// Reject edited/ambiguous roots or missing/oversized geometry; never transmit
// vertex data to UI text, logging or the published website.
function collectUnedited3mfWorldFacets(entries, allowEdited=false) {
  if (!Array.isArray(entries) || !entries.length ||
      entries.some(e=>(!allowEdited && e.modified) || !e.sourceRoot || e.sourceRoot!==entries[0].sourceRoot))
    return null;
  const root=entries[0].sourceRoot;
  if (![root.position.x,root.position.y,root.position.z].every(Number.isFinite) ||
      [root.rotation.x,root.rotation.y,root.rotation.z].some(v=>Math.abs(v)>1e-8) ||
      [root.scale.x,root.scale.y,root.scale.z].some(v=>Math.abs(v-1)>1e-8))
    return null;
  const facets=[];
  const groups=[];
  try {
    root.updateMatrixWorld(true);
    for (const entry of entries) {
      const group=[];
      entry.object.traverse(node=>{
        if (!node.isMesh) return;
        const position=node.geometry?.getAttribute('position');
        const index=node.geometry?.index;
        const count=index?.count ?? position?.count;
        const draw=node.geometry?.drawRange;
        if (!position || position.itemSize!==3 || !Number.isSafeInteger(count) ||
            count<3 || count%3!==0 || facets.length+count/3>MAX_WORLD_FACETS ||
            (draw && (draw.start!==0 ||
             (Number.isFinite(draw.count) && draw.count<count))))
          throw new Error('Unsupported browser 3MF facet representation');
        for (let i=0;i<count;i+=3) {
          const triangle=[];
          for(let j=0;j<3;j++) {
            const vertex=index ? index.getX(i+j) : i+j;
            if (!Number.isSafeInteger(vertex) || vertex<0 || vertex>=position.count)
              throw new Error('Invalid 3MF browser vertex index');
            const p=new THREE.Vector3().fromBufferAttribute(position,vertex)
              .applyMatrix4(node.matrixWorld);
            triangle.push([p.x-root.position.x,p.y-root.position.y,p.z-root.position.z]);
          }
          facets.push(triangle);
          group.push(triangle);
        }
      });
      if (!group.length) throw new Error('Empty 3MF viewer build');
      groups.push(group);
    }
  } catch (_error) {return null;}
  return facets.length ? {facets,groups} : null;
}

// ThreeMFLoader r180 represents a direct mesh resource as a group of
// meshes; component resources add nested groups. Restrict this hypothesis
// to a single identity-local mesh per build and an unedited complete root.
// These are VIEWER-local bounds, not native or source XML vertex readback.
function collectUnedited3mfLocalBuilds(entries, geometry) {
  if (!geometry || entries.length<2 || entries.length>64) return null;
  const root=entries[0].sourceRoot;
  if (!root || root.children.length!==entries.length ||
      new Set(entries.map(e=>e.object)).size!==entries.length ||
      entries.some(e=>e.modified || e.sourceRoot!==root || e.object.parent!==root))
    return null;
  const identity=new THREE.Matrix4().elements;
  let totalVertices=0;
  const builds=[];
  for (const {object} of entries) {
    if (!object.isGroup || object.children.length!==1) return null;
    const mesh=object.children[0];
    if (!mesh.isMesh || mesh.children.length ||
        !mesh.matrix.elements.every((v,i)=>Number.isFinite(v)&&Math.abs(v-identity[i])<=1e-8))
      return null;
    const position=mesh.geometry?.getAttribute('position');
    if (!position || position.itemSize!==3 || !Number.isSafeInteger(position.count) ||
        position.count<3 || (totalVertices+=position.count)>3*MAX_WORLD_FACETS)
      return null;
    const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
    for(let i=0;i<position.count;i++) {
      const vertex=[position.getX(i),position.getY(i),position.getZ(i)];
      if (!vertex.every(Number.isFinite)) return null;
      for(let axis=0;axis<3;axis++) {
        min[axis]=Math.min(min[axis],vertex[axis]);
        max[axis]=Math.max(max[axis],vertex[axis]);
      }
    }
    builds.push({matrix:Array.from(object.matrixWorld.elements),bounds:{min,max}});
  }
  return builds;
}


 // Explicit localhost-only index browser: metadata selection, not a preset
 // installation. Inspect only explicit local payload maps; never fetch paths or modify slice fields.
function installLocalProfileIndexPicker(root, isBusy) {
  if(!checkIsolation() || !['localhost','127.0.0.1','[::1]'].includes(location.hostname) ||
     new URLSearchParams(location.search).get('engineLab')!=='1' ||
     new URLSearchParams(location.search).get('profileIndex')!=='1') return;
  const section=document.createElement('section');
  section.id='lab-profile-index-picker';
  section.innerHTML=`
    <h3>Local Orca vendor index (metadata only)</h3>
    <label>Vendor index JSON <input id="lab-index-file" type="file" accept=".json"></label>
    <label>Profile family <select id="lab-index-family" disabled>
      <option value="machine">Printer preset</option>
      <option value="filament">Filament preset</option>
      <option value="process">Process preset</option>
    </select></label>
    <label>Indexed name <select id="lab-index-entry" disabled></select></label>
    <p id="lab-index-status" role="status">No index loaded.</p>
    <p id="lab-index-detail"></p>
    <label>Selected chain files JSON (path to record map) <input id="lab-index-chain-file" type="file" accept=".json" disabled></label>
    <p id="lab-index-chain-status" role="status">Choose an indexed name first.</p>
    <pre id="lab-index-chain-detail"></pre>
    <small>Local inspection only. Supply exactly the selected preset and its inherited records in one JSON object keyed by indexed sub_path. One vendor/family only; restricted settings, no plate or extruder variant inference. Compatibility and engine application are not verified. No downloads or printing.</small>
    <h4>Local three-profile compatibility inspection</h4>
    <label>Inspect explicit bed mapping <select id="lab-index-set-plate">
      <option value="none">No explicit bed mapping</option>
      <option value="hot">High Temp Plate</option>
      <option value="cool">Cool Plate</option>
      <option value="engineering">Engineering Plate</option>
      <option value="textured">Textured PEI Plate</option>
      <option value="textured-cool">Textured Cool Plate</option>
      <option value="supertack">Supertack Plate</option>
    </select></label>
    <label>Inspect exact filament extruder variant (optional) <input id="lab-index-set-variant" type="text" maxlength="120" placeholder="Direct Drive Standard"></label>
    <label>Explicit sources and selection JSON <input id="lab-index-set-file" type="file" accept=".json"></label>
    <p id="lab-index-set-status" role="status">No profile set loaded.</p>
    <pre id="lab-index-set-detail"></pre>
    <button id="lab-index-set-stage" type="button" disabled>Stage inspected set for restricted slice test</button>
    <p id="lab-index-set-stage-status" role="status">No transfer requested.</p>
    <small>Explicit local copy into empty slice input fields only; no slicing or native compatibility decision. The staged copy remains separate when inspection changes. Clear the slice inputs manually before staging another set. Not print-ready.</small>
    <small>Declared printer defaults are looked up only in the supplied index for the corresponding selected family. Missing from this index does not mean absent upstream; a declared default is not a native selection or a compatibility result.</small>
    <small>Supply machine, filament and process sources (index and files) and selected names in one JSON object. Restricted compatible_printers list check only. Missing raw keys include metadata; source attribution is not effective engine configuration. Explicit bed mapping inspects filament temperatures only, not printer bed compatibility. An exact extruder variant selects a native volumetric speed vector entry. The declared machine default comparison is advisory, not verified machine compatibility. Changing either clears the loaded set. No conditional compatibility, variant inference, installation or engine application.</small>`;
  root.querySelector('h3').after(section);
  const file=section.querySelector('#lab-index-file');
  const family=section.querySelector('#lab-index-family');
  const entry=section.querySelector('#lab-index-entry');
  const status=section.querySelector('#lab-index-status');
  const detail=section.querySelector('#lab-index-detail');
  const chainFile=section.querySelector('#lab-index-chain-file');
  const chainStatus=section.querySelector('#lab-index-chain-status');
  const chainDetail=section.querySelector('#lab-index-chain-detail');
  let generation=0, chainGeneration=0, rawIndex=null, inventory=null, visible=[];
  const setFile=section.querySelector('#lab-index-set-file');
  const setStatus=section.querySelector('#lab-index-set-status');
  const setDetail=section.querySelector('#lab-index-set-detail');
  const setPlate=section.querySelector('#lab-index-set-plate');
  const setVariant=section.querySelector('#lab-index-set-variant');
  const stage=section.querySelector('#lab-index-set-stage');
  const stageStatus=section.querySelector('#lab-index-set-stage-status');
  let setGeneration=0, stageCandidate=null;
  function invalidateStageCandidate(){
    stageCandidate=null;
    stage.disabled=true;
  }
  stage.addEventListener('click',()=>{
    if(!stageCandidate||isBusy()) {
      stageStatus.textContent='Transfer refused: no current inspected set or slice operation busy.';
      return;
    }
    const target=root.querySelector('#lab-orca-profiles');
    const names=Object.fromEntries(['machine','filament','process'].map(type=>
      [type,root.querySelector('#lab-orca-'+type)]));
    const plate=root.querySelector('#lab-orca-plate');
    const variant=root.querySelector('#lab-orca-filament-variant');
    if(target.files?.length||root.querySelector('#lab-process').files?.length||
       root.querySelector('#lab-preset-bundle').files?.length||
       root.querySelector('#lab-preset-name').value||variant.value||plate.value!=='none'||
       Object.values(names).some(input=>input.value)) {
      stageStatus.textContent='Transfer refused: clear existing slice profile inputs first.';
      return;
    }
    const {file,selection,plateType,filamentVariant}=stageCandidate;
    // The actual slice reader trims names and requires exact explicit selection.
    if(Object.entries(names).some(([type,input])=>
       selection[type]!==selection[type].trim()||selection[type].length>input.maxLength)||
       filamentVariant.length>variant.maxLength||
       !Array.from(plate.options).some(option=>option.value===plateType)){
      stageStatus.textContent='Transfer refused: selection cannot be represented by slice controls.';
      return;
    }
    try{
      const transfer=new DataTransfer();
      // Copy the original local bytes, not a flattened or modified profile.
      transfer.items.add(new File([file],'inspected-set.json',{type:'application/json'}));
      target.files=transfer.files;
      for(const [type,input] of Object.entries(names))input.value=selection[type];
      plate.value=plateType;
      variant.value=filamentVariant;
      stageStatus.textContent='Staged restricted slice inputs only. No engine invoked.';
    }catch(error){
      stageStatus.textContent='Transfer failed: '+String(error.message);
    }
  });
  function resetInspectedSet(){
    invalidateStageCandidate();
    ++setGeneration;
    setFile.value='';
    setDetail.textContent='';
    setStatus.textContent='No profile set loaded.';
  }
  setPlate.addEventListener('change',resetInspectedSet);
  setVariant.addEventListener('input',resetInspectedSet);
  setFile.addEventListener('change',async()=>{
    const current=++setGeneration, selected=setFile.files?.[0];
    invalidateStageCandidate();
    setDetail.textContent='';
    setStatus.textContent=selected?'Reading local profile set…':'No profile set loaded.';
    if(!selected)return;
    try{
      if(selected.size===0||selected.size>512*1024)throw new Error('Expected a nonempty profile set up to 512 KiB');
      const payload=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
      if(current!==setGeneration)return;
      const raw=JSON.parse(payload);
      const exactKeys=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
        Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
      const types=['machine','filament','process'];
      if(!exactKeys(raw,['sources','selection'])||!exactKeys(raw.selection,types)||
         !exactKeys(raw.sources,types)||!types.every(type=>exactKeys(raw.sources[type],['index','files'])))
        throw new Error('Expected explicit machine/filament/process sources and selection');
      const filamentVariant=setVariant.value.trim();
      const resolved=resolveSparseIndexedOrcaProfiles(raw.sources,raw.selection,
        {plateType:setPlate.value==='none'?undefined:setPlate.value,
          filamentVariant:filamentVariant||undefined});
      // Attribute raw keys absent from the restricted settings to the exact
      // winning inherited record. This is not the engine's effective config.
      let machineDeclaredDefaults=null, machineDeclaredVariant=null;
      const inspected=Object.fromEntries(types.map(type=>{
        const {index,files}=raw.sources[type];
        const full=resolveFullSparseIndexedOrcaFamily(index,files,type,raw.selection[type]);
        const restricted=resolved[type];
        if(type==='machine'){
          // Each family is explicitly supplied by the user; do not merge or
          // guess across same-vendor partial indices, or select a default.
          machineDeclaredVariant=inspectDeclaredMachineVariant(full,filamentVariant);
          const processIndex=raw.sources.process.index, filamentIndex=raw.sources.filament.index;
          const p=inspectIndexedOrcaMachineDefaults(full,[processIndex]);
          const f=inspectIndexedOrcaMachineDefaults(full,[filamentIndex]);
          const scope=index=>({vendor:index.name,version:index.version});
          machineDeclaredDefaults={
            process:{index:scope(processIndex),reference:p.process,source:p.processSource,
              selectedName:raw.selection.process,matchesSelectedName:p.process===null?null:p.process.name===raw.selection.process},
            filament:{index:scope(filamentIndex),references:f.filaments,source:f.filamentSource,
              selectedName:raw.selection.filament,matchesFirstDeclaredName:f.filaments?.length?f.filaments[0].name===raw.selection.filament:null},
            requiresNativeSelectionResolution:true,usableForPrinting:false
          };
        }
        if(full.chain.length!==restricted.chain.length ||
           full.chain.some((name,i)=>name!==restricted.chain[i]))
          throw new Error('Full and restricted profile chains differ');
        const excluded=new Set(restricted.unsupported);
        const missingFromRestrictedSettings=Object.keys(full.settings).sort()
          .filter(key=>!Object.hasOwn(restricted.settings,key))
          .map(key=>({key,source:full.sourceIdentityByKey[key],flaggedUnsupported:excluded.has(key)}));
        return [type,{name:restricted.name,source:resolved.sources[type],chain:restricted.chain,
          settings:restricted.settings,unsupportedCount:excluded.size,
          ...(type==='filament'?{selectedBed:restricted.selectedBed,selectedFilamentVariant:restricted.selectedFilamentVariant}:{}),
          fullRawKeyCount:Object.keys(full.settings).length,missingFromRestrictedSettings}];
      }));
      setDetail.textContent=JSON.stringify({...inspected,machineDeclaredDefaults,machineDeclaredVariant},null,2);
      setStatus.textContent='Profile set resolved (restricted list check only; not applied).';
      stageCandidate={file:selected,selection:raw.selection,plateType:setPlate.value,filamentVariant};
      stage.disabled=false;
    }catch(error){
      if(current!==setGeneration)return;
      setDetail.textContent='';
      setStatus.textContent='Profile set rejected: '+String(error.message);
    }
  });
  function chosenEntry(){
    return entry.value===''?null:visible[Number(entry.value)]??null;
  }
  function resetChain(){
    ++chainGeneration;
    chainFile.value='';
    chainFile.disabled=!chosenEntry();
    chainDetail.textContent='';
    chainStatus.textContent=chosenEntry()?'Choose a local chain file map.':'Choose an indexed name first.';
  }
  function render(){
    visible=inventory?inventory.entries.filter(e=>e.type===family.value):[];
    entry.replaceChildren(new Option('Choose an indexed name',''));
    visible.forEach((e,i)=>entry.add(new Option(e.name,String(i))));
    entry.value='';
    family.disabled=!inventory;
    entry.disabled=!visible.length;
    detail.textContent='';
    resetChain();
  }
  render();
  family.addEventListener('change',render);
  entry.addEventListener('change',()=>{
    const chosen=chosenEntry();
    resetChain();
    detail.textContent=chosen&&inventory
      ? inventory.vendor+' / '+inventory.version+' / '+chosen.type+' / '+chosen.path
      : '';
  });
  chainFile.addEventListener('change',async()=>{
    const current=++chainGeneration;
    const chosen=chosenEntry(), index=rawIndex, selected=chainFile.files?.[0];
    chainDetail.textContent='';
    chainStatus.textContent=selected?'Reading local chain…':'Choose a local chain file map.';
    if(!selected||!chosen||!index)return;
    try{
      if(selected.size===0||selected.size>512*1024)throw new Error('Expected a nonempty chain map up to 512 KiB');
      const payload=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
      if(current!==chainGeneration)return;
      const resolved=resolveSparseIndexedOrcaFamily(index,JSON.parse(payload),chosen.type,chosen.name);
      chainDetail.textContent=JSON.stringify({
        source:resolved.source,chain:resolved.chain,settings:resolved.settings,
        unsupportedCount:resolved.unsupported.length
      },null,2);
      chainStatus.textContent='Chain resolved (restricted inspection only; not applied).';
    }catch(error){
      if(current!==chainGeneration)return;
      chainDetail.textContent='';
      chainStatus.textContent='Chain rejected: '+String(error.message);
    }
  });
  file.addEventListener('change',async()=>{
    const current=++generation;
    rawIndex=null;
    inventory=null;
    render();
    const selected=file.files?.[0];
    status.textContent=selected?'Reading local index…':'No index loaded.';
    if(!selected)return;
    try{
      if(selected.size===0||selected.size>512*1024)throw new Error('Expected a nonempty index up to 512 KiB');
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
      const parsed=JSON.parse(text);
      const listed=listVendorProfileEntries(parsed);
      if(current!==generation)return;
      rawIndex=parsed;
      inventory=listed;
      status.textContent='Indexed '+listed.entries.length+' entries from '+listed.vendor+' (metadata only).';
      render();
    }catch(error){
      if(current!==generation)return;
      rawIndex=null;
      inventory=null;
      render();
      status.textContent='Index rejected: '+String(error.message);
    }
  });
}

export function installPrepareEngineLab({getSelection, getEntries, onStatus}) {
  const panel = document.querySelector(".slice-area");
  if (!panel) throw new Error("Prepare slice panel not found.");
  const root = document.createElement("section");
  root.className = "engine-lab";
  root.innerHTML = `
    <h3>Local WASM slicing test</h3>
    <p id="lab-isolation"></p>
    <label>Verified slicer-mt.js <input id="lab-js" type="file" accept=".js"></label>
    <label>Verified slicer-mt.wasm <input id="lab-wasm" type="file" accept=".wasm"></label>
    <button id="lab-load" disabled>Load local engine</button>
    <label>Optional process overrides (.json, restricted test fields) <input id="lab-process" type="file" accept=".json"></label>
    <label>Orca-style process preset bundle (.json, supported fields only) <input id="lab-preset-bundle" type="file" accept=".json"></label>
    <label>Preset name <input id="lab-preset-name" type="text" maxlength="120" placeholder="e.g. Strong"></label>
    <label>Optional raw Orca machine/filament/process collection (.json) <input id="lab-orca-profiles" type="file" accept=".json"></label>
    <label>Machine preset name <input id="lab-orca-machine" type="text" maxlength="160"></label>
    <label>Filament preset name <input id="lab-orca-filament" type="text" maxlength="160"></label>
    <label>Test bed mapping <select id="lab-orca-plate">
      <option value="none">No plate-specific mapping (fixture defaults)</option>
      <option value="hot">High Temp Plate (explicit)</option>
      <option value="cool">Cool Plate (explicit)</option>
      <option value="engineering">Engineering Plate (explicit)</option>
      <option value="textured">Textured PEI Plate (explicit)</option>
      <option value="textured-cool">Textured Cool Plate (explicit)</option>
      <option value="supertack">Supertack Plate (explicit)</option>
    </select></label>
    <label>Filament extruder variant (exact name, optional) <input id="lab-orca-filament-variant" type="text" maxlength="120" placeholder="Direct Drive Standard"></label>
    <small>Exact extruder variant selection is required for multi-value filament volumetric speed limits; without it no limit is guessed. Real printer extruder-type matching is not yet validated. Manufacturer scripts and generated G-code remain non-print-ready.</small>
    <small>An explicitly chosen plate selects one of six pinned OrcaSlicer v2.5.0 native bed-temperature key pairs; selection is never inferred. Unsupported or zero-temperature plate settings are refused, and first-layer values are forwarded only when present. This is an isolated development-only test, not printer-profile validation. Inherited first-layer nozzle temperature and bounded (0.5–1.5) single-filament flow ratio are forwarded as native vectors; isolated Chrome tests confirmed changes in actual M104 and G1 E commands. Multi-value flow ratios are rejected. Multi-value volumetric flow limits require an explicit, exact extruder-variant selection; real printer/nozzle compatibility is not verified. Manufacturer startup scripts, complete material settings and desktop G-code parity remain unverified; generated G-code is not print-ready.</small>
    <label>Process preset name <input id="lab-orca-process" type="text" maxlength="160"></label>
    <small>OBJ is locally triangulated to binary STL for this isolated test. Units are assumed millimeters; materials, UVs, groups and colors are not preserved. No STEP import, CAD edits or print-safety verification.</small>
    <button id="lab-inspect-3mf" disabled>Inspect selected native 3MF (read only)</button>
    <small>Local 3MF diagnostic only (8 MiB maximum). The WASM engine independently reads the original archive and returns manifest counts; no edit, native viewport sync or 3MF save is claimed. Unknown or incompatible projects are refused.</small>
    <label><input id="lab-assume-linear-e" type="checkbox"> Estimate nominal flow using the selected profile diameter (assume one filament, length E and feed in length/min; not measured)</label>
    <small>Off by default. No diameter is inferred. Explicit incompatible E/feed modes disable this diagnostic.</small>
    <button id="lab-slice" disabled>Slice STL/OBJ plate (test only)</button>
    <a id="lab-download" hidden download="prepare-test.gcode">Download test G-code</a>
    <p id="lab-status" role="status" aria-live="polite">No engine loaded.</p>
  `;
  panel.appendChild(root);
  installLocalProfileIndexPicker(root,()=>busy);
  const preview=createLayerPreview(root);
  // Separate explicit diagnostic gate; no edit controls in the ordinary lab.
  const privateEnabled=checkIsolation() &&
    ['localhost','127.0.0.1','[::1]'].includes(location.hostname) &&
    new URLSearchParams(location.search).get('private3mfEdit')==='1';
  const sourceSaveEnabled=checkIsolation() && !privateEnabled &&
    ['localhost','127.0.0.1'].includes(location.hostname) &&
    new URLSearchParams(location.search).get('source3mfSave')==='1';
  const fullRotationEnabled=sourceSaveEnabled&&new URLSearchParams(location.search).get('source3mfFullRotation')==='1';
  if(sourceSaveEnabled){
    const controls=document.createElement('section');
    controls.innerHTML=`<h4>Local source-preserving 3MF bounded edit test</h4>
      <button id="lab-source-capture" disabled>Verify original 3MF</button>
      <button id="lab-source-save" disabled>Verify and download moved 3MF</button>
      <small>Two-build native multipart projects only. Verify the unedited viewport, then move, rotate about a single world axis (X/Y/Z: 0.1–180 degrees principal rotation from original pose), or scale (50–150% per world axis before relative single-axis rotation) either build about its matching source pivot. Combined XY, XZ, YZ and XYZ rotation (sum of absolute angles at most 60 degrees) after bounded world-axis scale is also supported; shear, changed topology and ambiguous geometry are refused. Original project unchanged; metadata semantics and printing not certified.</small>
      ${fullRotationEnabled?'<small>Experimental direct matrix rotation enabled: arbitrary proper rotation with 50–150% positive axis scale. No shear or reflection; same source/geometry checks.</small>':''}
      <p id="lab-source-status" role="status">No verified source.</p>`;
    root.appendChild(controls);
  }
  const syntheticEnabled=privateEnabled&&new URLSearchParams(location.search).get('private3mfSlice')==='1';
  const prismEnabled=syntheticEnabled&&new URLSearchParams(location.search).get('privatePrismSlice')==='1';
  const directPrismEnabled=prismEnabled&&new URLSearchParams(location.search).get('privateDirectPrismSlice')==='1';
  const threePrismEnabled=directPrismEnabled&&new URLSearchParams(location.search).get('privateThreePrismSlice')==='1';
  const multiPrismEnabled=directPrismEnabled&&new URLSearchParams(location.search).get('privateMultiPrismSlice')==='1';
  const slopedEnabled=syntheticEnabled&&new URLSearchParams(location.search).get('privateSlopedCoreSlice')==='1';
  const multilevelEnabled=syntheticEnabled&&new URLSearchParams(location.search).get('privateMultiLevelCoreSlice')==='1';
  const concaveEnabled=syntheticEnabled&&new URLSearchParams(location.search).get('privateConcaveLCoreSlice')==='1';
  const rectangularHoleEnabled=syntheticEnabled&&new URLSearchParams(location.search).get('privateRectangularHoleCoreSlice')==='1';
  if(privateEnabled){
    const controls=document.createElement('section');
    controls.innerHTML=`<h4>Private 3MF edit diagnostic (verified snapshots)</h4>
      <button id="lab-private-open" disabled>Open private edit session</button>
      <button id="lab-private-sync" disabled>Verify current viewport edit</button>
      <button id="lab-private-close" disabled>Close private edit session</button>
      <label><input id="lab-private-auto" type="checkbox" disabled> Verify committed edits automatically</label>
      <small>Off by default. Numeric edits, completed drags and Undo/Redo only; no live drag synchronization. A conflicting edit or topology change closes the diagnostic session.</small>
      ${rectangularHoleEnabled?'<button id="lab-private-reslice" disabled>Reslice verified rectangular through-hole Core meshes (test only)</button><small>Two separate closed constant-section rectangular annuli only (16 vertices and 32 triangles each), 10–20 mm height, fixed 0.2 mm layers, quarter-mm source and initial XY grid, upright positive Z rotation and XYZ scales 0.75–1.5. Bounded footprints and at least 10 mm conservative separation; independent full-chord exclusion and sampled inner-edge coverage. No conflicting modes. Local 2D/3D preview only. No G-code download or printing.</small>':concaveEnabled?'<button id="lab-private-reslice" disabled>Reslice verified concave L Core meshes (test only)</button><small>Two separate closed constant-section orthogonal L prisms only (12 vertices and 20 triangles each), 10–20 mm height, fixed 0.2 mm layers, quarter-mm source and initial XY grid, upright positive Z rotation and XYZ scales 0.75–1.5. Bounded footprints, at least 10 mm conservative separation and independent full chord and extent checks. No conflicting modes. Local 2D/3D preview only. No G-code download or printing.</small>':multilevelEnabled?'<button id="lab-private-reslice" disabled>Reslice verified multilevel Core meshes (test only)</button><small>Two separate closed convex meshes with 3–8 vertex heights, maximum 32 vertices and 60 triangles per mesh, fixed 0.2 mm layers and independent extent checks at 2, 6 and 10 mm. Quarter-mm source and initial XY grid, upright positive Z rotation and XYZ scales 0.75–1.5, bounded footprints and at least 10 mm conservative separation. No conflicting slice modes. Local 2D/3D preview only. No G-code download or printing.</small>':slopedEnabled?'<button id="lab-private-reslice" disabled>Reslice verified sloped Core meshes (test only)</button><small>Two separate convex two-level meshes only, fixed 0.2 mm layers, 2–20 mm height, quarter-mm source and initial XY grid, positive upright Z rotation and XYZ scale 0.75–1.5. Bounded footprints, at least 10 mm conservative separation, no conflicting prism modes. Local 2D/3D preview only. No G-code download or printing.</small>':directPrismEnabled?'<button id="lab-private-reslice" disabled>Reslice verified direct Core prisms (test only)</button><small>'+ (multiPrismEnabled?'Two to eight (256 total facets maximum)':threePrismEnabled?'Two or three':'Two') +' separate convex upright prisms, quarter-mm source vertex and initial XY translation grid, fixed routing, 1 MB cap. Each build may translate in bounded fractional XY, use continuous Z rotation and XYZ scales 0.75–1.5 (one changed instance per verification). Zero Z translation, bounded footprints and at least 10 mm conservative separation. Local 2D/3D preview only. No G-code download or printing.</small>':prismEnabled?'<button id="lab-private-reslice" disabled>Reslice verified prism fixture (test only)</button><small>Exact stored triangular prism and cube (strict equivalent STORED/DEFLATE repacks and restricted Core XML layout canonicalized (1 MB cap)); alternate exact pentagonal prism and cube (same repack rule) allowed only at original pose, anchor (175,105,0) with identity scale/rotation, or anchor (195,130,0) with local scales 1.5/1.25/0.8 and Z rotation +30 degrees. For the triangular prism: original position, integer XY anchors (X=135..215 mm, Y=30..215 mm) with independent XYZ scales of 0.75, 1, 1.25 or 1.5, zero Z and Z-axis rotation in 30-degree steps (rotated triangle must stay within conservative bed/sibling margins), or exact prism anchor (195,130,0) mm with local XYZ scales 1.5/1.25/0.8 and Z rotation +30 degrees, with fixed cube. Local 2D/3D preview only. No G-code download or printing.</small>':syntheticEnabled?'<button id="lab-private-reslice" disabled>Reslice verified synthetic fixture (test only)</button><small>Only the exact stored two-cube fixture at baseline, +30 mm X, anchored half-X scale, moved half-X at X=180 mm, its approved quarter-turn at X=170 mm, half-XY at X=160 mm and +30 degrees, anchored half-Z scale, or integer XY translation (X=135..215 mm, Y=30..215 mm) with independent positive X/Y/Z scales of 0.5, 0.75, 1 or 1.25 and Z rotation in 30-degree steps (rotated corners must remain inside conservative bed and sibling separation margins) is supported. Local 2D/3D line preview of the last verified snapshot; cleared on committed edits or session close. No G-code download or printing.</small>':''}
      <p id="lab-private-status" role="status">No private session. No save or printing.</p>`;
    root.appendChild(controls);
  }
  const $ = sel => root.querySelector(sel);
  const js = $("#lab-js");
  const wasm = $("#lab-wasm");
  const load = $("#lab-load");
  const slice = $("#lab-slice");
  const inspect = $("#lab-inspect-3mf");
  const processFile = $("#lab-process");
  const presetBundle = $("#lab-preset-bundle");
  const presetName = $("#lab-preset-name");
  const rawProfiles = $("#lab-orca-profiles");
  const rawMachine = $("#lab-orca-machine");
  const rawFilament = $("#lab-orca-filament");
  const rawVariant = $("#lab-orca-filament-variant");
  const rawPlate = $("#lab-orca-plate");
  const rawProcess = $("#lab-orca-process");
  const download = $("#lab-download");
  const status = $("#lab-status");
  const isolated = checkIsolation();
  $("#lab-isolation").textContent = isolated
    ? "Cross-origin isolated localhost: enabled."
    : "Requires localhost with COOP/COEP headers; disabled on GitHub Pages.";
  let loaded = null;
  let downloadUrl = null;
  let busy = false;
  let privateEdit=null;
  const privateOpen=$("#lab-private-open"),privateSync=$("#lab-private-sync"),
    privateClose=$("#lab-private-close"),privateStatus=$("#lab-private-status"),
    privateAuto=$("#lab-private-auto"),privateReslice=$("#lab-private-reslice");
  const sourceCapture=$("#lab-source-capture"),sourceSave=$("#lab-source-save"),
    sourceStatus=$("#lab-source-status");
  let sourceBaseline=null;
  // Unlike the direct-mesh private manifest path, nested external components
  // may be present here. The full oriented geometry must independently agree.
  function sourceSnapshot(baseline=null){
    const entries=getEntries(),first=entries[0],parent=first?.sourceRoot;
    if(entries.length!==2||!parent||!first.file||first.file.size>8*1024*1024||
       parent.children.length!==2||
       entries.some((e,i)=>e.format!=='3mf'||e.file!==first.file||
         e.sourceRoot!==parent||e.object!==parent.children[i]||e.buildIndex!==i+1||
         (!baseline&&e.modified))||
       !parent.position.toArray().every((v,i)=>v===[-128,-128,0][i])||
       (baseline&&(baseline.file!==first.file||baseline.parent!==parent||
         entries.some((e,i)=>e.id!==baseline.ids[i]||e.object!==baseline.objects[i]))))
      throw new Error('Unsupported or changed 3MF source');
    const geometry=collectUnedited3mfWorldFacets(entries,!!baseline);
    if(!geometry)throw new Error('Unsupported source geometry');
    const matrices=entries.map(e=>Array.from(e.object.matrixWorld.elements));
    if(matrices.some(m=>m.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6)||
      m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1))throw new Error('Invalid viewport affine matrix');
    return {file:first.file,parent,ids:entries.map(e=>e.id),objects:entries.map(e=>e.object),
      matrices,geometry};
  }
  function sameSourceSnapshot(a,b){
    return JSON.stringify(a.matrices)===JSON.stringify(b.matrices)&&
      JSON.stringify(a.geometry.groups)===JSON.stringify(b.geometry.groups);
  }
  async function verifySourceGeometry(bytes,snapshot){
    const stl=await loaded.engine.threeMfToStl(bytes);
    const groups=auditNative3mfWorldFacetGroups(stl,snapshot.geometry.groups,0.05);
    const winding=auditNative3mfWorldFacetWinding(stl,snapshot.geometry.facets,0.05);
    if(groups.partition!=='separable'||groups.comparedBuilds!==2||
       groups.comparedTriangles!==snapshot.geometry.facets.length||
       winding.winding!=='consistent'||winding.comparedTriangles!==groups.comparedTriangles)
      throw new Error('Source geometry does not match viewport');
    return groups.comparedTriangles;
  }
  function privateSnapshot(baseline=null){
    const entries=getEntries(),first=entries[0],root=first?.sourceRoot;
    if(entries.length<2||entries.length>64||!root||!first.file||
       first.file.size>8*1024*1024||root.children.length!==entries.length||
       entries.some(e=>e.format!=='3mf'||e.file!==first.file||e.sourceRoot!==root||
         e.object.parent!==root||!Number.isSafeInteger(e.buildIndex))||
       new Set(entries.map(e=>e.buildIndex)).size!==entries.length||
       !root.position.toArray().every((v,i)=>Math.abs(v-[-128,-128,0][i])<1e-8)||
       (baseline&&(baseline.file!==first.file||baseline.root!==root||
         entries.length!==baseline.entries.length||entries.some((e,i)=>
           e.id!==baseline.entries[i].id||e.object!==baseline.entries[i].object||
           e.buildIndex!==baseline.entries[i].buildIndex))))
      throw new Error('Changed or unsupported viewer topology');
    const geometry=collectUnedited3mfWorldFacets(entries,!!baseline);
    if(!geometry)throw new Error('Unsupported viewer geometry');
    const builds=baseline ? entries.map(e=>({key:e.buildIndex,
      matrix:Array.from(e.object.matrixWorld.elements)})) :
      collectUnedited3mfLocalBuilds(entries,geometry)?.map((b,i)=>({...b,key:entries[i].buildIndex}));
    if(!builds)throw new Error('Unsupported direct-build layout');
    return {file:first.file,root,entries:entries.map(e=>({id:e.id,object:e.object,buildIndex:e.buildIndex})),
      builds,geometry};
  }
  const sameMatrices=(a,b)=>JSON.stringify(a.builds.map(x=>x.matrix))===
    JSON.stringify(b.builds.map(x=>x.matrix));
  async function closePrivate(){
    const previous=privateEdit;
    privateEdit=null;
    if(syntheticEnabled)preview.clear();
    if(privateAuto)privateAuto.checked=false;
    if(previous)await previous.owner.close();
  }
  const refresh = () => {
    load.disabled = busy || !isolated || !js.files?.length || !wasm.files?.length || !!loaded;
    const entries = getEntries();
    inspect.disabled = busy || !!privateEdit || !loaded || getSelection()?.format !== "3mf";
    if(sourceSaveEnabled){
      sourceCapture.disabled=busy||!loaded||entries.length!==2||entries.some(e=>e.format!=='3mf'||e.modified);
      sourceSave.disabled=busy||!loaded||!sourceBaseline;
    }
    if(privateEnabled){
      privateOpen.disabled=busy||!loaded||!!privateEdit||entries.length<2||entries.some(e=>e.format!=="3mf"||e.modified);
      privateSync.disabled=busy||!privateEdit;
      privateClose.disabled=busy||!privateEdit;
      privateAuto.disabled=busy||!privateEdit;
      if(privateReslice)privateReslice.disabled=busy||!privateEdit;
    }
    slice.disabled = busy || !!privateEdit || !loaded || entries.length === 0 || entries.length > 24 ||
      entries.some(e => !["stl","obj"].includes(e.format) || !e.file || e.file.size > 20 * 1024 * 1024) ||
      entries.reduce((sum,e)=>sum+e.file.size,0) > 80 * 1024 * 1024;
  };
  js.addEventListener("change", refresh);
  wasm.addEventListener("change", refresh);
  const selectionObserver = new MutationObserver(()=>{
    refresh();
    if(privateEdit){
      const entries=getEntries(),prior=privateEdit.baseline.entries;
      if(entries.length!==prior.length||entries.some((e,i)=>
         e.id!==prior[i].id||e.object!==prior[i].object||e.buildIndex!==prior[i].buildIndex))
        requestAutoVerification();
    }
  });
  selectionObserver.observe(document.querySelector("#object-tree"), {childList:true, subtree:true});
  // Observe user-visible transform updates as well as object selection changes.
  const transformObserver = new MutationObserver(refresh);
  transformObserver.observe(document.querySelector("#transform-status"), {childList:true, characterData:true, subtree:true});
  load.addEventListener("click", async () => {
    busy = true;
    refresh();
    status.textContent = "Starting local OrcaSlicer WASM…";
    try {
      loaded = await loadSelectedEngine(js.files[0], wasm.files[0]);
      status.textContent = "Ready: " + loaded.capabilities.engine.family + " " + loaded.capabilities.engine.version;
      onStatus("Local engine loaded. STL/OBJ triangle meshes can be sliced on one plate using generic PLA test settings.");
    } catch (error) {
      status.textContent = "FAILED loading engine: " + error.message;
    } finally {
      busy = false;
      refresh();
    }
  });
  if(sourceSaveEnabled){
    sourceCapture.addEventListener('click',async()=>{
      if(busy||!loaded)return;
      sourceBaseline=null;
      busy=true;refresh();sourceStatus.textContent='Verifying original source…';
      try{
        const baseline=sourceSnapshot();
        const bytes=new Uint8Array(await baseline.file.arrayBuffer());
        const {preflight3mfZipVerified}=await import('./preflight-3mf-zip.mjs');
        const summary=await preflight3mfZipVerified(bytes);
        if(summary.expandedBytes>8_000_000||summary.entries>32)
          throw new Error('Source exceeds bounded archive limits');
        const count=await verifySourceGeometry(bytes,baseline);
        if(!sameSourceSnapshot(baseline,sourceSnapshot(baseline)))
          throw new Error('Viewport changed while verifying');
        sourceBaseline={...baseline,bytes};
        sourceStatus.textContent='PASS: original source verified; '+count+' triangles.';
      }catch(_error){sourceStatus.textContent='FAILED: original source not verified.';}
      finally{busy=false;refresh();}
    });
    sourceSave.addEventListener('click',async()=>{
      if(busy||!loaded||!sourceBaseline)return;
      busy=true;refresh();sourceStatus.textContent='Verifying moved source…';
      try{
        const baseline=sourceBaseline,current=sourceSnapshot(baseline);
        const changed=[];
        for(let i=0;i<2;i++){
          const before=baseline.matrices[i],after=current.matrices[i];
          const delta=[12,13,14].map(j=>after[j]-before[j]);
          const pivot=[before[12]+128,before[13]+128,before[14]];
          let axis="z",degrees=0,factors=[1,1,1],rotationXY,rotationXYZ,relativeLinear;
          if(before.some((v,j)=>![12,13,14].includes(j)&&v!==after[j])){
            // Derive B A^-1 from the two linear blocks (no translation).
            // Accept a bounded rotation times positive diagonal scale.
            const linear=m=>new THREE.Matrix4().fromArray(m).setPosition(0,0,0);
            const original=linear(before),edited=linear(after);
            if(Math.abs(original.determinant())<1e-10)throw new Error('Degenerate source linear block');
            const relative=edited.clone().multiply(original.clone().invert()).elements;
            if(fullRotationEnabled){
              relativeLinear=validatePrepareRelativeLinear([0,1,2,4,5,6,8,9,10].map(j=>relative[j]));
              const reconstructed=new THREE.Matrix4().fromArray(relative).multiply(original).elements;
              if(reconstructed.some((v,j)=>![12,13,14].includes(j)&&Math.abs(v-after[j])>1e-8))
                throw new Error('Source affine reconstruction mismatch');
            }else{
            // Only snap floating-point noise at existing inclusive limits.
            // The strict archive validator and full affine/geometry checks remain.
            const snap=(v,limits)=>limits.find(n=>Math.abs(v-n)<1e-10)??v;
            const degreesFromRadians=v=>snap(v*180/Math.PI,[-180,-60,-30,-1,-0.1,0,0.1,1,30,60,180]);
            factors=[0,4,8].map(j=>Math.hypot(...relative.slice(j,j+3)))
              .map(v=>snap(v,[0.5,1,1.5]));
            if(factors.some(v=>!Number.isFinite(v)||v<0.5||v>1.5))
              throw new Error('Unsupported scale factor');
            const [sx,sy,sz]=factors;
            const matches=m=>m.elements.every((v,j)=>Math.abs(v-relative[j])<=1e-8);
            const zAngle=Math.atan2(relative[1],relative[0]);
            let angle=zAngle;
            let expected=new THREE.Matrix4().makeRotationZ(zAngle).scale(new THREE.Vector3(sx,sy,sz));
            if(!matches(expected)){
              // Use two entries from the same column so anisotropic scale
              // cancels in atan2, including when the X and Z factors differ.
              const xAngle=Math.atan2(relative[6],relative[5]);
              const yAngle=Math.atan2(relative[8],relative[10]);
              const rx=new THREE.Matrix4().makeRotationX(xAngle).scale(new THREE.Vector3(sx,sy,sz));
              const ry=new THREE.Matrix4().makeRotationY(yAngle).scale(new THREE.Vector3(sx,sy,sz));
              if(matches(rx)){axis='x';angle=xAngle;expected=rx;}
              else if(matches(ry)){axis='y';angle=yAngle;expected=ry;}
              else {
                const x=Math.atan2(relative[6],relative[5]);
                // These entries belong to different columns: remove their
                // individual positive scales before extracting Y.
                const y=Math.atan2(relative[8]/sz,relative[0]/sx);
                const xy=new THREE.Matrix4().makeRotationX(x).multiply(new THREE.Matrix4().makeRotationY(y)).scale(new THREE.Vector3(sx,sy,sz));
                const angles=[x,y].map(degreesFromRadians);
                if(matches(xy)&&angles.every(v=>Number.isFinite(v)&&Math.abs(v)>=1)&&
                   Math.abs(angles[0])+Math.abs(angles[1])<=60){
                  rotationXY=angles;angle=0;expected=xy;
                }else{
                  // Relative Rx * Ry * Rz * S: normalize the column
                  // containing sin(Y), then verify the full scaled matrix.
                  // The bounded angles exclude near-gimbal-lock poses.
                  const x3=Math.atan2(-relative[9],relative[10]);
                  const y3=Math.asin(Math.max(-1,Math.min(1,relative[8]/sz)));
                  const z3=Math.atan2(-relative[4]/sy,relative[0]/sx);
                  const xyz=new THREE.Matrix4().makeRotationX(x3)
                    .multiply(new THREE.Matrix4().makeRotationY(y3))
                    .multiply(new THREE.Matrix4().makeRotationZ(z3)).scale(new THREE.Vector3(sx,sy,sz));
                  const a3=[x3,y3,z3].map(degreesFromRadians);
                  // A neutral X or Y axis also represents XZ/YZ without inventing a rotation.
                  if(!matches(xyz)||a3.filter(v=>v!==0).length<2||a3.some(v=>!Number.isFinite(v)||(v!==0&&Math.abs(v)<1))||
                     a3.reduce((sum,v)=>sum+Math.abs(v),0)>60)
                    throw new Error('Unsupported combined XYZ rotation');
                  rotationXYZ=a3;angle=0;expected=xyz;
                }
              }
            }
            degrees=degreesFromRadians(angle);
            if(expected.multiply(original).elements.some((v,j)=>![12,13,14].includes(j)&&Math.abs(v-after[j])>1e-8))
              throw new Error('Source affine reconstruction mismatch');
            if(degrees!==0&&(Math.abs(degrees)<0.1||Math.abs(degrees)>180))
              throw new Error('Unsupported rotation angle');
            }
          }
          if(relativeLinear||rotationXY||rotationXYZ||degrees!==0||factors.some(v=>v!==1)||delta.some(v=>v!==0))changed.push({index:i,delta,pivot,axis,degrees,factors,rotationXY,rotationXYZ,relativeLinear});
        }
        if(!changed.length)throw new Error('Edit at least one build');
        const {preserveNativeSourceRigidZ}=await import('./preserve-native-source-translation.mjs');
        const result=await preserveNativeSourceRigidZ(baseline.bytes,{changes:changed,optIn:true,fullRotation:fullRotationEnabled});
        const count=await verifySourceGeometry(result,current);
        if(!sameSourceSnapshot(current,sourceSnapshot(baseline)))
          throw new Error('Viewport changed while verifying save');
        const url=URL.createObjectURL(new Blob([result],{type:'model/3mf'}));
        const link=document.createElement('a');
        link.href=url;link.download='verified-moved-source.3mf';
        root.appendChild(link);
        try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
        sourceStatus.textContent='PASS: moved source verified; '+count+' triangles; download requested.';
      }catch(_error){sourceStatus.textContent='FAILED: no verified 3MF download.';}
      finally{busy=false;refresh();}
    });
  }
  if(privateEnabled){
    privateOpen.addEventListener('click',async()=>{
      if(busy||!loaded||privateEdit)return;
      busy=true;refresh();
      privateStatus.textContent='Opening private session…';
      if(syntheticEnabled){
        preview.clear();
        download.hidden=true;
        download.removeAttribute('href');
        if(downloadUrl)URL.revokeObjectURL(downloadUrl);
        downloadUrl=null;
      }
      let owner=null;
      try{
        const baseline=privateSnapshot();
        owner=await openPrivateViewerEditSession({engine:loaded.engine,
          archive:new Uint8Array(await baseline.file.arrayBuffer()),builds:baseline.builds,
          facetGroups:baseline.geometry.groups,syntheticSlice:syntheticEnabled});
        if(!sameMatrices(baseline,privateSnapshot(baseline)))throw new Error('Viewport changed while opening');
        const result=await owner.sync(baseline.builds,baseline.geometry.facets);
        if(!sameMatrices(baseline,privateSnapshot(baseline)))throw new Error('Viewport changed while opening');
        privateEdit={owner,baseline,conflictingCommit:false};
        privateStatus.textContent='PASS: opened private snapshot; '+result.comparedTriangles+' triangles. '+(syntheticEnabled?'Synthetic fixture only; no G-code export.':'No save or slicing.');
      }catch(_error){
        if(owner)await owner.close();
        privateStatus.textContent='FAILED: private session not opened.';
      }finally{busy=false;refresh();}
    });
    privateSync.addEventListener('click',verifyPrivate);
    if(privateReslice)privateReslice.addEventListener('click',async()=>{
      if(busy||!privateEdit)return;
      busy=true;refresh();
      preview.clear();
      privateStatus.textContent='Reslicing verified synthetic fixture…';
      try{
        const {owner,baseline}=privateEdit;
        const current=privateSnapshot(baseline);
        const result=await owner.sliceSynthetic(current.builds,current.geometry.facets,{includePreview:true});
        if(privateEdit.conflictingCommit||!sameMatrices(current,privateSnapshot(baseline)))
          throw new Error('Viewport changed during reslice');
        preview.showParsed(result.preview);
        privateStatus.textContent='PASS: synthetic reslice; '+JSON.stringify(result.evidence);
      }catch(_error){
        await closePrivate();
        privateStatus.textContent='FAILED: private session closed; viewport was not changed.';
      }finally{busy=false;refresh();}
    });
    document.addEventListener('layer-private-viewer-commit',requestAutoVerification);
    privateClose.addEventListener('click',async()=>{
      if(busy||!privateEdit)return;
      busy=true;refresh();
      try{await closePrivate();privateStatus.textContent='Private session closed.';}
      finally{busy=false;refresh();}
    });
  }
  // Do not queue writes behind an in-flight verification. The existing
  // session is invalidated rather than claiming an unverified latest state.
  function requestAutoVerification(){
    if(!privateEdit)return;
    if(syntheticEnabled)preview.clear();
    if(busy){privateEdit.conflictingCommit=true;return;}
    if(!privateAuto?.checked)return;
    void verifyPrivate();
  }
  async function verifyPrivate(){
      if(busy||!privateEdit)return;
      busy=true;refresh();
      if(syntheticEnabled)preview.clear();
      privateStatus.textContent='Verifying private snapshot…';
      try{
        const {owner,baseline}=privateEdit;
        const current=privateSnapshot(baseline);
        const result=await owner.sync(current.builds,current.geometry.facets);
        if(privateEdit.conflictingCommit||!sameMatrices(current,privateSnapshot(baseline)))
          throw new Error('Viewport changed during verification');
        privateStatus.textContent='PASS: '+(result.changed?'edited':'unchanged')+' private snapshot; '+
          result.comparedTriangles+' triangles. '+(syntheticEnabled?'Synthetic fixture only; no G-code export.':'No save or slicing.');
      }catch(_error){
        await closePrivate();
        privateStatus.textContent='FAILED: private session closed; viewport was not changed.';
      }finally{busy=false;refresh();}
  }
  inspect.addEventListener("click", async () => {
    const selected = getSelection();
    if (privateEdit || !loaded || selected?.format !== "3mf" || !selected.file) return;
    busy = true;
    refresh();
    status.textContent = "Inspecting selected original 3MF in native WASM (read only)…";
    try {
      // Three.js matrixWorld uses column-major storage; only take the
      // translation anchor, not the mesh or arbitrary model metadata.
      // No native ID↔browser ID matching is implied by this diagnostic.
      const selectedEntries = getEntries().filter(entry =>
        entry.format === "3mf" && entry.file === selected.file);
      const viewerMatrices = [];
      const viewerAnchors = selectedEntries.map(entry => {
        entry.object.updateMatrixWorld(true);
        const m = Array.from(entry.object.matrixWorld.elements);
        viewerMatrices.push(m);
        return [m[12],m[13],m[14]];
      });
      const geometry=collectUnedited3mfWorldFacets(selectedEntries);
      const report = await inspectNative3mf(loaded.engine, selected.file, {
        viewerBuildCount:selectedEntries.length,
        viewerEdited:selectedEntries.some(entry=>entry.modified!==false),
        viewerAnchors,viewerMatrices,viewerFacets:geometry?.facets??null,
        viewerFacetGroups:geometry?.groups??null,
        viewerLocalBuilds:collectUnedited3mfLocalBuilds(selectedEntries,geometry),
        // The existing Core Prepare root mapping is -128 mm in XY.
        // Do not infer the frame from the native anchors being matched.
        viewerFrameOffset:[128,128,0],
      });
      const visible = selectedEntries.length;
      const countMatch = visible === report.instances;
      status.textContent = "Native 3MF read-only import: " + report.objects + " objects, " +
        report.instances + " instances, " + report.meshes + " meshes, " + report.plates +
        " plates. Browser build items: " + visible + ". " +
        (countMatch ? "Counts agree (transforms and settings NOT verified)." :
          "COUNT MISMATCH: do not assume native/viewer hierarchy matches.") +
        (report.viewerScope==="edited" ? " Viewer comparisons unavailable: browser-only edits; native archive is original." :
          report.viewerScope==="count-mismatch" ? " Viewer comparisons unavailable: build count differs from native original." : "") +
        " Native manifest relations: IDs " + report.relations.ids +
        ", links " + report.relations.references + ", affine matrices " +
        report.relations.affineMatrices + ". Native/viewer anchor spacing: " +
        report.placement.spacing + " (" + report.placement.comparedPairs +
        " pairs). Native/viewer linear parts: " + report.linear.linear +
        " (" + report.linear.comparedInstances + " instances)." +
        " Native/viewer affine frame offsets: " + report.frameOffsets.frame +
        " (" + report.frameOffsets.comparedInstances + " uniquely matched instances)." +
        " Viewer-local bounds center hypothesis: " + report.boundsCenterOffsets.frame +
        " (" + report.boundsCenterOffsets.comparedInstances + " matched instances; not proof)." +
        " Shared native mesh local-origin hypothesis: " + report.sharedMeshReframe.reframe +
        " (" + report.sharedMeshReframe.comparedInstances + " matched shared-mesh instances; not proof)." +
        " Native-converted/viewer world facets: " + report.worldFacets.facets +
        " (" + report.worldFacets.comparedTriangles + " triangles)." +
        " Native-converted/viewer facet winding (vertex order only): " + report.worldWinding.winding +
        " (" + report.worldWinding.comparedTriangles + " triangles; not mesh-ID parity)." +
        " Viewer build-facet partition: " + report.worldGroups.partition +
        " (" + report.worldGroups.comparedBuilds + " viewer builds)." +
        " Fixed-frame centered candidates: " + report.centeredCandidates.status +
        " (" + report.centeredCandidates.matched + " matched instances; not identity proof)." +
        " Flattened geometry only; no native instance correspondence." +
        " Imported metadata, edits and native viewport synchronization unverified." +
        " No edit, export or print approval.";
      onStatus("Local WASM imported the original 3MF for a read-only hierarchy diagnostic. " +
        "The displayed Three.js scene is still independent of the native engine.");
    } catch (_error) {
      status.textContent = "Native 3MF inspection FAILED: unsupported, malformed or oversized project. " +
        "The browser model was not changed.";
    } finally {
      busy = false;
      refresh();
    }
  });
  slice.addEventListener("click", async () => {
    const selected = getEntries();
    if (privateEdit || !loaded || selected.length === 0 || selected.length > 24 ||
        selected.some(e => !["stl","obj"].includes(e.format) || !e.file)) {
      status.textContent = "This test supports up to 24 STL or OBJ meshes on one plate; STEP must be converted separately.";
      return;
    }
    busy = true;
    refresh();
    download.hidden = true;
    preview.clear();
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = null;
    const assumeSingleLinearE = isolated && $("#lab-assume-linear-e").checked;
    status.textContent = "Slicing " + selected.length + " model(s)…";
    try {
      const models = await Promise.all(selected.map(async e => {
        e.object.updateMatrixWorld(true);
        return {
          bytes:e.format === "stl"
            ? new Uint8Array(await e.file.arrayBuffer())
            : objToBinaryStl(new TextDecoder("utf-8",{fatal:true}).decode(await e.file.arrayBuffer())),
          viewerElements:Array.from(e.object.matrixWorld.elements),
        };
      }));
      if ([processFile.files?.length, presetBundle.files?.length, rawProfiles.files?.length].filter(Boolean).length>1)
        throw new Error("Use either the flat process fragment OR the inherited preset bundle, not both.");
      // Never silently fall back to the generic fixture when the UI explicitly
      // requests an Orca bed; it would ignore the selected heater profile.
      if (rawPlate.value!=="none" && !rawProfiles.files?.length)
        throw new Error("Explicit bed selection requires a raw Orca profile collection.");
      if (rawVariant.value.trim() && !rawProfiles.files?.length)
        throw new Error("Explicit filament variant requires a raw Orca profile collection.");
      const nativeCollection = rawProfiles.files?.length
        ? await readOrcaProfileCollection(rawProfiles.files[0],{
          machine:rawMachine.value.trim(),filament:rawFilament.value.trim(),process:rawProcess.value.trim(),
        }, {plateType:rawPlate.value==="none" ? undefined : rawPlate.value,
          filamentVariant:rawVariant.value.trim() || undefined})
        : null;
      const chosenPreset = presetBundle.files?.length
        ? await readProcessPresetBundle(presetBundle.files[0],presetName.value.trim())
        : null;
      // The collection is already resolved by the slice adapter. Passing its
      // settings again as manual overrides loses provenance and can trigger
      // explicit-only guards or synthesize support defaults for inherited OFF.
      const processOverrides = nativeCollection ? null
        : chosenPreset?.settings ?? await readTestProcessFile(processFile.files?.[0]);
      const result = await sliceMultiStlWithEngine(loaded.engine, models, progress => {
        status.textContent = "Slicing: " + (progress?.percent ?? "?") + "% · " + (progress?.stage ?? "");
      }, processOverrides, nativeCollection, {assumeSingleLinearE});
      downloadUrl = URL.createObjectURL(new Blob([result.gcode], {type: "text/plain"}));
      download.href = downloadUrl;
      download.hidden = false;
      let previewInfo = "";
      try {
        const pathData = preview.show(new TextDecoder().decode(result.gcode),result.previewOptions);
        previewInfo = " Preview: " + pathData.layers.length + " Z levels.";
        if(assumeSingleLinearE) previewInfo += pathData.flowEstimateEnabled
          ? " Nominal flow enabled (assumed single-filament length E)."
          : " Nominal flow unavailable (missing explicit diameter or incompatible mode).";
      } catch (previewError) {
        previewInfo = " Preview unavailable: " + previewError.message;
      }
      const bedInfo = nativeCollection?.filament.selectedBed;
      const speedVariant = nativeCollection?.filament.selectedFilamentVariant;
      const unsupported = nativeCollection
        ? [nativeCollection.machine,nativeCollection.filament,nativeCollection.process].reduce((n,v)=>n+v.unsupported.length,0) : 0;
      status.textContent = "PASS: " + selected.length + " " +
        (selected.every(e=>e.format==="stl") ? "STL model(s)" : "STL/OBJ mesh model(s)") +
        " → " + result.gcode.byteLength +
        " G-code bytes. Restricted test profiles with " + (nativeCollection ? "Orca raw preset selection ("+rawMachine.value+" / "+rawFilament.value+" / "+rawProcess.value+"), "+unsupported+" unsupported keys excluded"+(bedInfo ? ", explicitly mapped "+bedInfo.plateType+" bed "+bedInfo.bed_temperature+" °C"+(bedInfo.initialLayerTemperature!==null ? " and native first-layer "+bedInfo.plateType+" bed "+bedInfo.initialLayerTemperature+" °C" : " (first layer unspecified)") : "") : chosenPreset ? "inherited process preset (" + chosenPreset.chain.join(" > ") + ")" : processOverrides ? "test overrides" : "default process") + ";" + previewInfo + " Do not print without validating.";
      if(speedVariant) console.log("Selected native volumetric limit:",speedVariant);
      onStatus("Test WASM sliced imported STL/OBJ geometry and displayed transforms on one plate; generic PLA settings only.");
    } catch (error) {
      status.textContent = "FAILED slicing: " + error.message;
    } finally {
      busy = false;
      refresh();
    }
  });
  refresh();
  return {refresh};
}
