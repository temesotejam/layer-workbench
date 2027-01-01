// Real-browser acceptance check for the public Prepare frontend.
// No WASM candidate binaries are published or used by this test.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { findViewerSpace, arrangeViewerSpaces } from './prepare-find-space.mjs';

// Pure geometry regressions run before starting Chrome.
const testPlate = [-128,-128,128,128];
assert.deepEqual(findViewerSpace([0,0,20,20], [], testPlate), {dx:0,dy:0});
assert.deepEqual(findViewerSpace([0,0,20,20], [[0,0,20,20]], testPlate), {dx:-25,dy:0});
assert.deepEqual(findViewerSpace([120,0,140,20], [], testPlate), {dx:-17,dy:0});
assert.equal(findViewerSpace([0,0,250,250], [], testPlate), null);
assert.equal(findViewerSpace([0,0,20,20], [testPlate], testPlate), null);
assert.throws(() => findViewerSpace([0,0,NaN,20], [], testPlate), RangeError);
console.log('PASS: viewer free-space geometry regressions (6)');
const packBoxes = [[0,0,20,20],[0,0,20,20],[0,0,30,30]];
const packMoves = arrangeViewerSpaces(packBoxes,testPlate);
assert.ok(packMoves);
const packed = packBoxes.map((b,i) => b.map((v,j)=>v+(j%2?packMoves[i].dy:packMoves[i].dx)));
assert.deepEqual(arrangeViewerSpaces(packed,testPlate),packed.map(()=>({dx:0,dy:0})));
assert.equal(arrangeViewerSpaces([[0,0,240,240],[0,0,240,240]],testPlate),null);
assert.throws(()=>arrangeViewerSpaces([[0,0,NaN,20]],testPlate),RangeError);
console.log('PASS: viewer batch placement geometry regressions');

const site = process.env.UI_TEST_URL || 'http://127.0.0.1:8765/';
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--enable-webgl',
         '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('response', response => {
  if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`);
});

function makeBinarySTL(dimensions = [20,20,20]) {
  const result = Buffer.alloc(84 + 50 * 12);
  result.write('Layer Workbench browser smoke cube', 0, 'ascii');
  const triangles = [
    [[0,0,0],[20,0,0],[20,20,0]], [[0,0,0],[20,20,0],[0,20,0]],
    [[0,0,20],[20,20,20],[20,0,20]], [[0,0,20],[0,20,20],[20,20,20]],
    [[0,0,0],[20,0,20],[20,0,0]], [[0,0,0],[0,0,20],[20,0,20]],
    [[0,20,0],[20,20,0],[20,20,20]], [[0,20,0],[20,20,20],[0,20,20]],
    [[0,0,0],[0,20,0],[0,20,20]], [[0,0,0],[0,20,20],[0,0,20]],
    [[20,0,0],[20,0,20],[20,20,20]], [[20,0,0],[20,20,20],[20,20,0]],
  ];
  result.writeUInt32LE(triangles.length, 80);
  for (let i = 0; i < triangles.length; i++) {
    const offset = 84 + i * 50;
    triangles[i].forEach((vertex, vertexIndex) =>
      vertex.forEach((component, axis) =>
        result.writeFloatLE(component * dimensions[axis] / 20, offset + 12 + vertexIndex * 12 + axis * 4)));
  }
  return result;
}

try {
  await page.goto(site, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.locator('#viewport-canvas canvas').waitFor({ state: 'visible', timeout: 90000 });
  assert.equal(await page.title(), 'Layer Workbench');

  // Exercise the actual index picker with local file input, but without an
  // engine artifact. Normal isolated lab and nonisolated page must not expose it.
  const picker = page.locator('#lab-profile-index-picker');
  const isolated = await page.evaluate(() => globalThis.crossOriginIsolated === true);
  if(process.env.UI_TEST_PINNED_PROFILES==='1')assert.equal(isolated,true,'pinned profile test requires isolation');
  if(isolated && new URL(site).searchParams.get('engineLab')==='1')
    await page.locator('#lab-status').waitFor({state:'attached',timeout:30000});
  assert.equal(await picker.count(),0,'picker requires additional explicit opt-in');
  const pickerURL=new URL(site);
  pickerURL.searchParams.set('engineLab','1');
  pickerURL.searchParams.set('profileIndex','1');
  await page.goto(pickerURL.href,{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});
  if(isolated){
    await picker.waitFor({state:'attached',timeout:30000});
    const indexFile=page.locator('#lab-index-file');
    const family=page.locator('#lab-index-family');
    const entry=page.locator('#lab-index-entry');
    const status=page.locator('#lab-index-status');
    const detail=page.locator('#lab-index-detail');
    assert.equal(await family.isDisabled(),true);
    assert.equal(await entry.isDisabled(),true);
    const metadata={name:'Test Vendor',version:'01.02.03.04',
      machine_list:[{name:'Same name',sub_path:'machine/test.json'}],
      filament_list:[{name:'Same name',sub_path:'filament/test.json'}],
      process_list:[{name:'<img src=x onerror=alert(1)>',sub_path:'process/test.json'}],
      machine_model_list:[{name:'Model only',sub_path:'machine/model.json'}]};
    const upload=async (value)=>indexFile.setInputFiles({
      name:'vendor.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))
    });
    await upload(metadata);
    await status.getByText('Indexed 4 entries from Test Vendor (metadata only).',{exact:true}).waitFor();
    assert.equal(await entry.inputValue(),'');
    assert.deepEqual(await entry.locator('option').allTextContents(),['Choose an indexed name','Same name']);
    await entry.selectOption('0');
    assert.equal(await detail.textContent(),'Test Vendor / 01.02.03.04 / machine / machine/test.json');
    await family.selectOption('filament');
    assert.equal(await entry.inputValue(),'');
    assert.equal(await detail.textContent(),'');
    await entry.selectOption('0');
    assert.match(await detail.textContent(),/filament\/test\.json$/);
    await family.selectOption('process');
    assert.deepEqual(await entry.locator('option').allTextContents(),
      ['Choose an indexed name','<img src=x onerror=alert(1)>']);
    assert.equal(await picker.locator('img').count(),0,'index labels must be inert text');
    await entry.selectOption('0');
    assert.equal(await page.locator('#lab-orca-process').inputValue(),'','metadata cannot alter slice selection');
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    await upload({...metadata,version:['01.02.03.04']});
    await status.getByText(/Index rejected:/).waitFor();
    assert.equal(await family.isDisabled(),true);
    assert.equal(await entry.isDisabled(),true);
    assert.equal(await detail.textContent(),'');
    await upload({name:'Library',version:'01.02.03.04',filament_list:metadata.filament_list});
    await status.getByText('Indexed 1 entries from Library (metadata only).',{exact:true}).waitFor();
    assert.equal(await entry.isDisabled(),true,'replacement must not retain previous process options');
    await family.selectOption('filament');
    assert.deepEqual(await entry.locator('option').allTextContents(),['Choose an indexed name','Same name']);
    assert.equal(await entry.inputValue(),'');
    await indexFile.setInputFiles([]);
    await status.getByText('No index loaded.',{exact:true}).waitFor();
    assert.equal(await entry.isDisabled(),true);
    assert.equal(await detail.textContent(),'');
    console.log('PASS: isolated local index picker family selection, inert labels, replacement/refusal and no slice application');
    const chainFile=page.locator('#lab-index-chain-file');
    const chainStatus=page.locator('#lab-index-chain-status');
    const chainDetail=page.locator('#lab-index-chain-detail');
    assert.equal(await chainFile.isDisabled(),true);
    const chainIndex={name:'Test Vendor',version:'01.02.03.04',process_list:[
      {name:'Base',sub_path:'process/Base.json'},
      {name:'Fine',sub_path:'process/Fine.json'},
      {name:'Other',sub_path:'process/Other.json'}]};
    const records={
      'process/Base.json':{type:'process',name:'Base',layer_height:'0.2',wall_loops:'2'},
      'process/Fine.json':{type:'process',name:'Fine',inherits:'Base',layer_height:'0.16'}
    };
    const uploadChain=async value=>chainFile.setInputFiles({
      name:'chain.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))
    });
    await upload(chainIndex);
    await status.getByText('Indexed 3 entries from Test Vendor (metadata only).',{exact:true}).waitFor();
    await family.selectOption('process');
    assert.equal(await chainFile.isDisabled(),true);
    await entry.selectOption('1');
    assert.equal(await chainFile.isEnabled(),true);
    await uploadChain(records);
    await chainStatus.getByText('Chain resolved (restricted inspection only; not applied).',{exact:true}).waitFor();
    const inspected=JSON.parse(await chainDetail.textContent());
    assert.deepEqual(inspected.chain,['Base','Fine']);
    assert.equal(inspected.settings.layer_height,'0.16');
    assert.equal(inspected.settings.wall_loops,'2');
    assert.equal(inspected.source.loadedRecords,2);
    assert.equal(await page.locator('#lab-orca-process').inputValue(),'');
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    await uploadChain({'process/Fine.json':records['process/Fine.json']});
    await chainStatus.getByText(/Chain rejected:.*Missing inherited profile/).waitFor();
    assert.equal(await chainDetail.textContent(),'');
    await uploadChain({...records,'process/Other.json':{name:'Other',type:'process'}});
    await chainStatus.getByText(/Chain rejected:.*Unused sparse profile file/).waitFor();
    await uploadChain(records);
    await chainStatus.getByText(/Chain resolved/).waitFor();
    await entry.selectOption('0');
    assert.equal(await chainFile.inputValue(),'');
    assert.equal(await chainDetail.textContent(),'');
    await uploadChain({'process/Base.json':records['process/Base.json']});
    await chainStatus.getByText(/Chain resolved/).waitFor();
    await family.selectOption('machine');
    assert.equal(await chainFile.isDisabled(),true);
    assert.equal(await chainDetail.textContent(),'');
    await indexFile.setInputFiles([]);
    await status.getByText('No index loaded.',{exact:true}).waitFor();
    assert.equal(await chainFile.isDisabled(),true);
    console.log('PASS: local indexed chain inspection, inherited values, missing/unused rejection, reset and no engine application');

    const setFile=page.locator('#lab-index-set-file');
    const setPlate=page.locator('#lab-index-set-plate');
    const setVariant=page.locator('#lab-index-set-variant');
    const sliceVariant=page.locator('#lab-orca-filament-variant');
    assert.equal(await setPlate.inputValue(),'none');
    const setStatus=page.locator('#lab-index-set-status');
    const setDetail=page.locator('#lab-index-set-detail');
    const stageSet=page.locator('#lab-index-set-stage');
    const stageStatus=page.locator('#lab-index-set-stage-status');
    const sliceProfiles=page.locator('#lab-orca-profiles');
    const sliceNames=Object.fromEntries(['machine','filament','process'].map(type=>
      [type,page.locator('#lab-orca-'+type)]));
    const clearStaged=async()=>{
      await sliceProfiles.setInputFiles([]);
      for(const input of Object.values(sliceNames))await input.fill('');
      await page.locator('#lab-orca-plate').selectOption('none');
      await sliceVariant.fill('');
    };
    assert.equal(await stageSet.isDisabled(),true);
    const selection={machine:'Test Printer',filament:'Generic PLA',process:'Fine'};
    const source=(type,vendor,record)=>({
      index:{name:vendor,version:'01.02.03.04',
        [type+'_list']:[{name:record.name,sub_path:type+'/test.json'}]},
      files:{[type+'/test.json']:{type,...record}}
    });
    const sources={
      machine:source('machine','Printer Vendor',{name:selection.machine,nozzle_diameter:['0.4'],printable_height:'250'}),
      filament:source('filament','Filament Library',{name:selection.filament,nozzle_temperature:['210'],bed_temperature:['55'],compatible_printers:[selection.machine]}),
      process:source('process','Printer Vendor',{name:selection.process,layer_height:'0.16',wall_loops:'2',compatible_printers:[selection.machine]})
    };
    // Source provenance should follow the winning inherited record, without
    // exposing unsupported raw values (including arbitrary script-like strings).
    sources.machine.index.machine_list.unshift({name:'Base Printer',sub_path:'machine/base.json'});
    sources.machine.files['machine/base.json']={name:'Base Printer',type:'machine',
      diagnostic_inherited:'DO_NOT_DISPLAY_RAW_PARENT',diagnostic_shadowed:'DO_NOT_DISPLAY_RAW_OLD'};
    Object.assign(sources.machine.files['machine/test.json'],{inherits:'Base Printer',
      diagnostic_shadowed:'DO_NOT_DISPLAY_RAW_CHILD'});
    const uploadSet=async value=>setFile.setInputFiles({
      name:'set.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))
    });
    const bundle={sources,selection};
    await uploadSet(bundle);
    await setStatus.getByText('Profile set resolved (restricted list check only; not applied).',{exact:true}).waitFor();
    const profileSet=JSON.parse(await setDetail.textContent());
    assert.equal(profileSet.machine.settings.nozzle_diameter,'0.4');
    assert.equal(profileSet.filament.settings.nozzle_temperature,'210');
    assert.equal(profileSet.filament.selectedBed,null);
    assert.equal(profileSet.filament.selectedFilamentVariant,null);
    assert.equal(profileSet.filament.source.vendor,'Filament Library');
    assert.equal(profileSet.process.settings.layer_height,'0.16');
    assert.deepEqual(profileSet.process.chain,['Fine']);
    assert.deepEqual(profileSet.machine.chain,['Base Printer','Test Printer']);
    assert.equal(profileSet.machine.unsupportedCount,2);
    assert.equal(profileSet.machine.fullRawKeyCount,4);
    assert.deepEqual(profileSet.machine.missingFromRestrictedSettings,[
      {key:'diagnostic_inherited',source:{vendor:'Printer Vendor',version:'01.02.03.04',
        name:'Base Printer',path:'machine/base.json'},flaggedUnsupported:true},
      {key:'diagnostic_shadowed',source:{vendor:'Printer Vendor',version:'01.02.03.04',
        name:'Test Printer',path:'machine/test.json'},flaggedUnsupported:true}
    ]);
    assert.equal((await setDetail.textContent()).includes('DO_NOT_DISPLAY_RAW_'),false);
    assert.deepEqual(profileSet.process.missingFromRestrictedSettings,[
      {key:'compatible_printers',source:{vendor:'Printer Vendor',version:'01.02.03.04',
        name:'Fine',path:'process/test.json'},flaggedUnsupported:false}
    ]);
    assert.equal(profileSet.machineDeclaredDefaults.process.reference,null);
    assert.equal(profileSet.machineDeclaredDefaults.filament.references,null);
    const declared=structuredClone(bundle);
    Object.assign(declared.sources.machine.files['machine/base.json'],{
      default_print_profile:'Fine',default_filament_profile:['Vendor PLA','Generic PLA']
    });
    await uploadSet(declared);
    await setStatus.getByText(/Profile set resolved/).waitFor();
    const defaults=JSON.parse(await setDetail.textContent()).machineDeclaredDefaults;
    assert.equal(defaults.process.reference.status,'indexed');
    assert.equal(defaults.process.source,'Base Printer');
    assert.equal(defaults.process.matchesSelectedName,true);
    assert.deepEqual(defaults.filament.references.map(x=>[x.name,x.status]),[
      ['Vendor PLA','not-in-supplied-indices'],['Generic PLA','indexed']
    ]);
    assert.equal(defaults.filament.matchesFirstDeclaredName,false);
    assert.equal(defaults.requiresNativeSelectionResolution,true);
    assert.equal(defaults.usableForPrinting,false);
    assert.equal(await page.locator('#lab-orca-machine').inputValue(),'');
    assert.equal(await page.locator('#lab-orca-filament').inputValue(),'');
    assert.equal(await page.locator('#lab-orca-process').inputValue(),'');
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    console.log('PASS: inherited machine default references scoped to supplied family indices, no automatic selection');
    await sliceNames.process.fill('Existing choice');
    await stageSet.click();
    await stageStatus.getByText(/Transfer refused: clear existing/).waitFor();
    assert.equal(await sliceNames.process.inputValue(),'Existing choice');
    assert.equal(await sliceProfiles.inputValue(),'');
    await sliceNames.process.fill('');
    await stageSet.click();
    await stageStatus.getByText(/Staged restricted slice inputs only/).waitFor();
    for(const type of Object.keys(selection))assert.equal(await sliceNames[type].inputValue(),selection[type]);
    const staged=await sliceProfiles.evaluate(async input=>JSON.parse(await input.files[0].text()));
    assert.deepEqual(staged,declared);
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    await stageSet.click();
    await stageStatus.getByText(/Transfer refused: clear existing/).waitFor();
    await clearStaged();
    console.log('PASS: explicit local slice input staging preserves selected names and original bytes; conflicts refused');
    // Compare explicitly declared raw machine defaults, without treating
    // them as active native extruder state or silently selecting a variant.
    const variantBundle=structuredClone(bundle);
    const baseMachine=variantBundle.sources.machine.files['machine/base.json'];
    Object.assign(baseMachine,{extruder_type:['Bowden'],default_nozzle_volume_type:['Standard']});
    Object.assign(variantBundle.sources.filament.files['filament/test.json'],{
      filament_extruder_variant:['Bowden Standard','Direct Drive High Flow'],
      filament_max_volumetric_speed:['12','21']
    });
    await setVariant.fill('Bowden Standard');
    await uploadSet(variantBundle);
    await setStatus.getByText(/Profile set resolved/).waitFor();
    let declaredVariant=JSON.parse(await setDetail.textContent()).machineDeclaredVariant;
    assert.equal(declaredVariant.declaredVariant,'Bowden Standard');
    assert.equal(declaredVariant.extruderType.source.name,'Base Printer');
    assert.equal(declaredVariant.comparison,'matches-declared-default');
    assert.equal(declaredVariant.usableForPrinting,false);
    await setVariant.fill('Direct Drive High Flow');
    await uploadSet(variantBundle);
    await setStatus.getByText(/Profile set resolved/).waitFor();
    declaredVariant=JSON.parse(await setDetail.textContent()).machineDeclaredVariant;
    assert.equal(declaredVariant.comparison,'differs-from-declared-default');
    assert.equal(declaredVariant.requiresNativeSelectionResolution,true);
    // Multiple slots or unrecognized raw values cannot be inferred.
    baseMachine.extruder_type=['Bowden','Direct Drive'];
    baseMachine.default_nozzle_volume_type=['DO_NOT_DISPLAY_RAW_VARIANT'];
    await uploadSet(variantBundle);
    await setStatus.getByText(/Profile set resolved/).waitFor();
    declaredVariant=JSON.parse(await setDetail.textContent()).machineDeclaredVariant;
    assert.equal(declaredVariant.comparison,'unknown');
    assert.equal(declaredVariant.extruderType.status,'unresolved');
    assert.equal(declaredVariant.defaultNozzleVolumeType.value,null);
    assert.equal((await setDetail.textContent()).includes('DO_NOT_DISPLAY_RAW_VARIANT'),false);
    assert.equal(await sliceVariant.inputValue(),'');
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    await setVariant.fill('');
    console.log('PASS: declared machine variant comparison is advisory; malformed/multi-slot defaults stay unknown');
    for(const type of ['filament','process']){
      const bad=structuredClone(bundle);
      bad.sources[type].files[type+'/test.json'].compatible_printers=['Other Printer'];
      await uploadSet(bad);
      await setStatus.getByText(/Profile set rejected:.*not compatible/).waitFor();
      assert.equal(await setDetail.textContent(),'');
      assert.equal(await stageSet.isDisabled(),true);
      await uploadSet(bundle);
      await setStatus.getByText(/Profile set resolved/).waitFor();
    }
    await uploadSet({...bundle,options:{}});
    await setStatus.getByText(/Profile set rejected:.*explicit/).waitFor();
    assert.equal(await setDetail.textContent(),'');
    await uploadSet(bundle);
    await setStatus.getByText(/Profile set resolved/).waitFor();
    await setFile.setInputFiles([]);
    await setStatus.getByText('No profile set loaded.',{exact:true}).waitFor();
    assert.equal(await setDetail.textContent(),'');
    assert.equal(await page.locator('#lab-orca-process').inputValue(),'');
    assert.equal(await page.locator('#lab-slice').isDisabled(),true);
    console.log('PASS: local sparse three-profile set inspection, explicit compatibility rejection, reset and no engine application');

    // CI-only pinned source records; never commit or upload the fixture JSON.
    if(process.env.UI_TEST_PINNED_PROFILES==='1'){
      const [pla,cr]=await Promise.all([
        'upstream-v250-filament-fixture.json','upstream-v250-creality-fixture.json'
      ].map(async name=>JSON.parse(await readFile(name,'utf8'))));
      const pinned='40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19';
      assert.equal(pla.upstream_commit,pinned);
      assert.equal(cr.upstream_commit,pinned);
      const realSelection={machine:'Creality CR-10 0.4 nozzle',filament:'Generic PLA @System',
        process:'0.20mm Standard @Creality CR-10 0.4 nozzle'};
      // Use the genuine selected index entries, not synthetic presets or a
      // duplicated full catalog that could exceed the UI's 512 KiB limit.
      const realSources={filament:{index:pla.vendor_index,files:pla.files}};
      for(const type of ['machine','process'])realSources[type]={index:cr.vendor_index,
        files:Object.fromEntries(Object.entries(cr.files).filter(([,record])=>record.type===type))};
      const realBundle={sources:realSources,selection:realSelection};
      assert.ok(Buffer.byteLength(JSON.stringify(realBundle),'utf8')<=512*1024);
      await uploadSet(realBundle);
      await setStatus.getByText('Profile set resolved (restricted list check only; not applied).',{exact:true}).waitFor();
      const inspectedReal=JSON.parse(await setDetail.textContent());
      const {resolveOrcaProfileFamily}=await import('./orca-profile-collection.mjs');
      for(const type of ['machine','filament','process']){
        const expected=resolveOrcaProfileFamily(Object.values(realSources[type].files),type,realSelection[type]);
        assert.equal(inspectedReal[type].name,realSelection[type]);
        assert.ok(isDeepStrictEqual(inspectedReal[type].settings,expected.settings),type+' restricted settings differ');
        assert.deepEqual(inspectedReal[type].chain,expected.chain);
        assert.equal(inspectedReal[type].chain.length,3);
        assert.equal(inspectedReal[type].source.loadedRecords,3);
        assert.equal(inspectedReal[type].source.vendor,type==='filament'?'OrcaFilamentLibrary':'Creality');
        assert.equal(inspectedReal[type].unsupportedCount,expected.unsupported.length);
        assert.ok(inspectedReal[type].unsupportedCount>0);
        // Independently enumerate the winning raw keys in chain order.
        const records=Object.entries(realSources[type].files);
        const rawSources=new Map();
        for(const name of expected.chain){
          const [path,record]=records.find(([,record])=>record.name===name);
          for(const key of Object.keys(record)){
            if(['name','type','inherits'].includes(key))continue;
            rawSources.set(key,{vendor:realSources[type].index.name,
              version:realSources[type].index.version,name,path});
          }
        }
        assert.equal(inspectedReal[type].fullRawKeyCount,rawSources.size);
        assert.deepEqual(inspectedReal[type].missingFromRestrictedSettings,
          [...rawSources.keys()].sort().filter(key=>!Object.hasOwn(expected.settings,key))
            .map(key=>({key,source:rawSources.get(key),flaggedUnsupported:expected.unsupported.includes(key)})));
      }
      const realDefaults=inspectedReal.machineDeclaredDefaults;
      assert.equal(realDefaults.process.reference.name,realSelection.process);
      assert.equal(realDefaults.process.reference.status,'indexed');
      assert.equal(realDefaults.process.matchesSelectedName,true);
      assert.equal(realDefaults.filament.index.vendor,'OrcaFilamentLibrary');
      assert.deepEqual(realDefaults.filament.references.map(x=>[x.name,x.status]),[
        ['CR-PLA @CR-10-all','not-in-supplied-indices']
      ]);
      assert.equal(realDefaults.filament.matchesFirstDeclaredName,false);
      assert.equal(realDefaults.usableForPrinting,false);
      console.log('PASS: pinned CR-10 declared defaults distinguished from selected Generic PLA in actual Chrome');
      assert.equal(inspectedReal.machine.settings.nozzle_diameter,'0.4');
      assert.equal(inspectedReal.filament.settings.nozzle_temperature,'220');
      assert.deepEqual(inspectedReal.filament.settings.filament_flow_ratio,['0.98']);
      assert.equal(inspectedReal.process.settings.layer_height,'0.2');
      // Same explicit file format accepted by the actual slice input reader.
      // Exercise it in Chrome with the real pinned records, not a mocked resolver.
      const readerResult=await page.evaluate(async ({bundle,selection})=>{
        const {readOrcaProfileCollection}=await import('./scripts/orca-profile-collection.mjs');
        const file=new File([JSON.stringify(bundle)],'explicit-set.json',{type:'application/json'});
        const resolved=await readOrcaProfileCollection(file,selection);
        let rejected=false;
        try{await readOrcaProfileCollection(file,{...selection,process:'Other preset'});}
        catch(error){rejected=/matching explicit/.test(error.message);}
        return {rejected,settings:Object.fromEntries(['machine','filament','process'].map(t=>[t,resolved[t].settings]))};
      },{bundle:realBundle,selection:realSelection});
      assert.ok(readerResult.rejected,'Mismatching explicit selection must fail closed');
      for(const type of ['machine','filament','process'])
        assert.ok(isDeepStrictEqual(readerResult.settings[type],inspectedReal[type].settings),type+' slice reader settings differ');
      console.log('PASS: real pinned sparse bundle accepted by restricted slice input reader; mismatched selection rejected (no engine invocation)');
      // Exercise the explicit inspection-only plate selector against real
      // native vectors. A material temperature is not printer compatibility.
      const slicePlate=page.locator('#lab-orca-plate');
      const originalSlicePlate=await slicePlate.inputValue();
      for(const [plate,nativeName,key,temp] of [
        ['hot','High Temp Plate','hot_plate_temp','55'],
        ['cool','Cool Plate','cool_plate_temp','35'],
        ['textured','Textured PEI Plate','textured_plate_temp','55'],
        ['supertack','Supertack Plate','supertack_plate_temp','45']
      ]){
        await setPlate.selectOption(plate);
        assert.equal(await setFile.inputValue(),'');
        assert.equal(await setDetail.textContent(),'');
        await uploadSet(realBundle);
        await setStatus.getByText('Profile set resolved (restricted list check only; not applied).',{exact:true}).waitFor();
        const mapped=JSON.parse(await setDetail.textContent());
        assert.equal(mapped.filament.selectedBed.plateType,plate);
        assert.equal(mapped.filament.selectedBed.bed_temperature,temp);
        assert.equal(mapped.filament.selectedBed.initialLayerTemperature,temp);
        assert.equal(mapped.filament.settings.curr_bed_type,nativeName);
        assert.deepEqual(mapped.filament.settings[key],[temp]);
        assert.deepEqual(mapped.filament.settings[key+'_initial_layer'],[temp]);
        assert.ok(!mapped.filament.missingFromRestrictedSettings.some(e=>e.key===key||e.key===key+'_initial_layer'));
        assert.deepEqual(mapped.machine,inspectedReal.machine);
        assert.deepEqual(mapped.process,inspectedReal.process);
        assert.equal(await slicePlate.inputValue(),originalSlicePlate);
        assert.equal(await page.locator('#lab-slice').isDisabled(),true);
        if(plate==='hot'){
          await stageSet.click();
          await stageStatus.getByText(/Staged restricted slice inputs only/).waitFor();
          const actual=await page.evaluate(async ()=>{
            const {readOrcaProfileCollection}=await import('./scripts/orca-profile-collection.mjs');
            const get=id=>document.getElementById(id);
            const selection=Object.fromEntries(['machine','filament','process'].map(t=>
              [t,get('lab-orca-'+t).value]));
            const result=await readOrcaProfileCollection(get('lab-orca-profiles').files[0],selection,
              {plateType:get('lab-orca-plate').value});
            return Object.fromEntries(['machine','filament','process'].map(t=>[t,result[t].settings]));
          });
          for(const type of Object.keys(realSelection))
            assert.ok(isDeepStrictEqual(actual[type],mapped[type].settings),type+' staged settings differ');
          assert.equal(await slicePlate.inputValue(),'hot');
          assert.equal(await page.locator('#lab-slice').isDisabled(),true);
          await clearStaged();
          console.log('PASS: pinned CR-10 staged file and explicit hot bed reach actual restricted slice reader, no engine invocation');
        }
      }
      for(const [plate,error] of [
        ['engineering',/Profile set rejected:.*unsupported by filament/],
        ['textured-cool',/Profile set rejected:.*plate temperature missing/]
      ]){
        await setPlate.selectOption(plate);
        await uploadSet(realBundle);
        await setStatus.getByText(error).waitFor();
        assert.equal(await setDetail.textContent(),'');
        assert.equal(await slicePlate.inputValue(),originalSlicePlate);
      }
      await setPlate.selectOption('none');
      await uploadSet(realBundle);
      await setStatus.getByText(/Profile set resolved/).waitFor();
      assert.deepEqual(JSON.parse(await setDetail.textContent()),inspectedReal);
      console.log('PASS: four pinned explicit bed mappings, two rejected plates, reset and no slice application');
      // Real Generic PLA contains six flow limits. Select one explicitly;
      // never infer a CR-10 hardware variant from a matching material name.
      assert.equal(inspectedReal.filament.selectedFilamentVariant,null);
      assert.ok(!Object.hasOwn(inspectedReal.filament.settings,'filament_max_volumetric_speed'));
      await setVariant.fill('Direct Drive High Flow');
      assert.equal(await setFile.inputValue(),'');
      assert.equal(await setDetail.textContent(),'');
      assert.equal(await stageSet.isDisabled(),true);
      await setPlate.selectOption('hot');
      await uploadSet(realBundle);
      await setStatus.getByText(/Profile set resolved/).waitFor();
      const variantMapped=JSON.parse(await setDetail.textContent());
      assert.deepEqual(variantMapped.filament.selectedFilamentVariant,{
        name:'Direct Drive High Flow',index:1,source:'Generic PLA @System',maxVolumetricSpeed:'21'
      });
      assert.deepEqual(variantMapped.filament.settings.filament_max_volumetric_speed,['21']);
      assert.equal(variantMapped.filament.selectedBed.bed_temperature,'55');
      assert.equal(variantMapped.machineDeclaredVariant.comparison,'unknown');
      assert.equal(variantMapped.machineDeclaredVariant.extruderType.status,'not-declared');
      assert.equal(variantMapped.machineDeclaredVariant.defaultNozzleVolumeType.status,'not-declared');
      assert.equal(variantMapped.machineDeclaredVariant.usableForPrinting,false);
      assert.equal(await sliceVariant.inputValue(),'');
      await sliceVariant.fill('Existing variant');
      await stageSet.click();
      await stageStatus.getByText(/Transfer refused: clear existing/).waitFor();
      assert.equal(await sliceVariant.inputValue(),'Existing variant');
      assert.equal(await sliceProfiles.inputValue(),'');
      await sliceVariant.fill('');
      await stageSet.click();
      await stageStatus.getByText(/Staged restricted slice inputs only/).waitFor();
      assert.equal(await sliceVariant.inputValue(),'Direct Drive High Flow');
      const stagedVariant=await page.evaluate(async ()=>{
        const {readOrcaProfileCollection}=await import('./scripts/orca-profile-collection.mjs');
        const get=id=>document.getElementById(id);
        const selection=Object.fromEntries(['machine','filament','process'].map(t=>[t,get('lab-orca-'+t).value]));
        const result=await readOrcaProfileCollection(get('lab-orca-profiles').files[0],selection,
          {plateType:get('lab-orca-plate').value,filamentVariant:get('lab-orca-filament-variant').value});
        return {settings:result.filament.settings,variant:result.filament.selectedFilamentVariant};
      });
      assert.deepEqual(stagedVariant.settings,variantMapped.filament.settings);
      assert.deepEqual(stagedVariant.variant,variantMapped.filament.selectedFilamentVariant);
      // Changing inspection must not overwrite the already-staged copy.
      await setVariant.fill('Nonexistent variant');
      assert.equal(await stageSet.isDisabled(),true);
      assert.equal(await sliceVariant.inputValue(),'Direct Drive High Flow');
      await uploadSet(realBundle);
      await setStatus.getByText(/Profile set rejected:.*variant not found/).waitFor();
      assert.equal(await setDetail.textContent(),'');
      assert.equal(await stageSet.isDisabled(),true);
      assert.equal(await sliceVariant.inputValue(),'Direct Drive High Flow');
      assert.equal(await page.locator('#lab-slice').isDisabled(),true);
      await clearStaged();
      await setVariant.fill('');
      await setPlate.selectOption('none');
      await uploadSet(realBundle);
      await setStatus.getByText(/Profile set resolved/).waitFor();
      assert.deepEqual(JSON.parse(await setDetail.textContent()),inspectedReal);
      console.log('PASS: pinned explicit filament variant and bed staged together, unknown variant rejected, no engine invocation');
      // Remove a genuine inherited record; a previous successful result must
      // not remain visible and the engine controls must stay untouched.
      const incomplete=structuredClone(realBundle);
      const parentPath=Object.keys(incomplete.sources.filament.files).find(path=>
        incomplete.sources.filament.files[path].name==='fdm_filament_pla');
      assert.ok(parentPath);
      delete incomplete.sources.filament.files[parentPath];
      await uploadSet(incomplete);
      await setStatus.getByText(/Profile set rejected:.*Missing inherited profile/).waitFor();
      assert.equal(await setDetail.textContent(),'');
      await setFile.setInputFiles([]);
      await setStatus.getByText('No profile set loaded.',{exact:true}).waitFor();
      assert.equal(await page.locator('#lab-orca-process').inputValue(),'');
      assert.equal(await page.locator('#lab-slice').isDisabled(),true);
      console.log('PASS: pinned real v2.5.0 CR-10, Generic PLA and Standard profile set in isolated Chrome (nine records; inspection only)');
    }



  }else{
    assert.equal(await picker.count(),0,'nonisolated page must not expose picker even with flags');
    console.log('PASS: nonisolated opt-in cannot expose local index picker');
  }
  await page.goto(site,{waitUntil:'domcontentloaded',timeout:60000});
  await page.locator('#viewport-canvas canvas').waitFor({state:'visible',timeout:90000});

  const placementButton = page.locator('#check-placement');
  const placementStatus = page.locator('#placement-status');
  const findSpaceButton = page.locator('#find-space');
  const findSpaceRotateButton = page.locator('#find-space-rotate');
  assert.equal(await findSpaceRotateButton.isDisabled(), true);
  const arrangeAllButton = page.locator('#arrange-all');
  const arrangeAllRotateButton = page.locator('#arrange-all-rotate');
  assert.equal(await arrangeAllRotateButton.isDisabled(),true);
  assert.equal(await arrangeAllButton.isDisabled(), true);
  assert.equal(await findSpaceButton.isDisabled(), true);
  assert.equal(await placementButton.isDisabled(), true);
  const initialStatus = await page.locator('#file-status').innerText();
  assert.match(initialStatus, /Ready|No model/);

  await page.locator('#model-file').setInputFiles({
    name: 'test-cube.stl',
    mimeType: 'model/stl',
    buffer: makeBinarySTL(),
  });
  await page.locator('#object-count').getByText('1 object').waitFor({ timeout: 30000 });
  await page.getByRole('button', { name: /test-cube\.stl/i }).waitFor();
  assert.equal(await page.locator('[data-transform="translate"]').isEnabled(), true);
  assert.equal(await page.locator('[data-transform="rotate"]').isEnabled(), true);
  assert.equal(await page.locator('[data-transform="scale"]').isEnabled(), true);

  await page.locator('[data-transform="rotate"]').click();
  assert.equal(await page.locator('[data-transform="rotate"]').evaluate(el => el.classList.contains('active-tool')), true);
  await page.locator('[data-transform="scale"]').click();
  assert.equal(await page.locator('[data-transform="scale"]').evaluate(el => el.classList.contains('active-tool')), true);
  await page.locator('[data-transform="translate"]').click();
  await page.locator('#fit-view').click();

  // Top and Front must visibly change the real WebGL camera without touching
  // the model transform, selecting an engine, or changing the original STL.
  const modelX = await page.locator('#transform-x').inputValue();
  const topButton = page.locator('[data-view-orientation="top"]');
  const frontButton = page.locator('[data-view-orientation="front"]');
  const threeDButton = page.locator('[data-view-orientation="3d"]');
  assert.equal(await topButton.isEnabled(), true);
  assert.equal(await frontButton.isEnabled(), true);
  await topButton.click();
  await page.locator('#fit-view').click();
  assert.equal(await topButton.getAttribute('aria-pressed'), 'true');
  assert.equal(await threeDButton.getAttribute('aria-pressed'), 'false');
  const topView = await page.locator('#viewport-canvas canvas').screenshot();
  await frontButton.click();
  await page.locator('#fit-view').click();
  assert.equal(await frontButton.getAttribute('aria-pressed'), 'true');
  const frontView = await page.locator('#viewport-canvas canvas').screenshot();
  assert.equal(topView.equals(frontView), false,
    'Top and Front must render different camera directions');
  assert.equal(await page.locator('#transform-x').inputValue(), modelX,
    'switching views must not edit the selected model');
  const directionTransforms = await Promise.all(
    ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue()));
  for (const [mode,label] of [['left','Left'],['right','Right'],['rear','Rear'],['bottom','Bottom']]) {
    const button = page.locator('[data-view-orientation="'+mode+'"]');
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('[data-view-orientation][aria-pressed="true"]').count(), 1);
    assert.equal(await page.locator('#view-direction-label').innerText(), label);
    await page.locator('#fit-all-view').click();
    assert.deepEqual(await Promise.all(
      ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue())),
      directionTransforms, 'camera direction must not edit transforms');
  }
  // The bed used to be double-sided and would obscure the entire cube from
  // below. Check actual rendered pixels away from the central transform axes.
  const underside = await page.locator('#viewport-canvas canvas').screenshot();
  const contrast = await page.evaluate(async data => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const sample = document.createElement('canvas');
    sample.width = img.width; sample.height = img.height;
    const ctx = sample.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const luminance = (x,y) => {
      const pixels = ctx.getImageData(Math.round(img.width*x)-3, Math.round(img.height*y)-3,7,7).data;
      const values = [];
      for (let i=0;i<pixels.length;i+=4) values.push((pixels[i]+pixels[i+1]+pixels[i+2])/3);
      return values.sort((a,b)=>a-b)[24];
    };
    return luminance(.55,.55) - luminance(.75,.75);
  }, underside.toString('base64'));
  assert.ok(contrast > 12, `Bottom must reveal the cube instead of the opaque bed (contrast ${contrast})`);
  await threeDButton.click();
  assert.equal(await threeDButton.getAttribute('aria-pressed'), 'true');
  assert.equal(await frontButton.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#view-direction-label').innerText(), '3D');

  // Switch the real render camera, zoom it, and switch back without edits.
  const projectionButton = page.locator('#toggle-projection');
  await topButton.click();
  const perspectiveTop = await page.locator('#viewport-canvas canvas').screenshot();
  await projectionButton.click();
  assert.equal(await projectionButton.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#projection-label').innerText(), 'Orthographic');
  assert.equal(await topButton.getAttribute('aria-pressed'), 'true');
  const orthoTop = await page.locator('#viewport-canvas canvas').screenshot();
  assert.equal(perspectiveTop.equals(orthoTop), false, 'projection switch must change rendering');
  await page.locator('#viewport-canvas canvas').hover();
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(300);
  const zoomedOrtho = await page.locator('#viewport-canvas canvas').screenshot();
  assert.equal(orthoTop.equals(zoomedOrtho), false, 'orthographic wheel zoom must change rendering');
  await frontButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Orthographic');
  await projectionButton.click();
  assert.equal(await projectionButton.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('#projection-label').innerText(), 'Perspective');
  await threeDButton.click();
  assert.deepEqual(await Promise.all(
    ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue())),
    directionTransforms, 'projection changes must not edit transforms');

  // Automatic projection is opt-in (matching desktop's default preference).
  const autoProjection = page.locator('#auto-projection');
  assert.equal(await autoProjection.getAttribute('aria-pressed'), 'false');
  await autoProjection.click();
  assert.equal(await autoProjection.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#projection-label').innerText(), 'Perspective');
  await topButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Orthographic');
  await threeDButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Perspective');
  await projectionButton.click(); // manual orthographic holds in oblique view
  await threeDButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Orthographic');
  await frontButton.click(); // axial view releases manual hold
  await threeDButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Perspective');
  await autoProjection.click();
  await topButton.click();
  assert.equal(await page.locator('#projection-label').innerText(), 'Perspective');
  await threeDButton.click();
  assert.deepEqual(await Promise.all(
    ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue())),
    directionTransforms, 'auto projection must not edit transforms');

  // Browser transforms can be undone, redone, or replaced with a new edit.
  const undoButton = page.locator('#undo-viewer');
  const redoButton = page.locator('#redo-viewer');
  assert.equal(await undoButton.isDisabled(), true);
  assert.equal(await redoButton.isDisabled(), true);
  const xBeforeEdit = Number(await page.locator('#transform-x').inputValue());
  await page.locator('#transform-x').fill(String(xBeforeEdit + 13));
  await page.locator('#transform-x').press('Tab');
  assert.equal(await undoButton.isEnabled(), true);
  await undoButton.click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), xBeforeEdit);
  await redoButton.click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), xBeforeEdit + 13);
  await undoButton.click();
  await page.locator('#transform-x').fill(String(xBeforeEdit + 7));
  await page.locator('#transform-x').press('Tab');
  assert.equal(await redoButton.isDisabled(), true, 'new edits must invalidate redo');
  await undoButton.click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), xBeforeEdit);

  // Dropping onto the logical plate must use actual transformed geometry
  // rather than resetting Z blindly. This is a browser-only layout operation.
  const dropToBedButton = page.locator('#drop-to-bed');
  assert.equal(await dropToBedButton.isEnabled(), true);
  const originalZ = Number(await page.locator('#transform-z').inputValue());
  await page.locator('#transform-z').fill('25');
  await page.locator('#transform-z').press('Tab');
  await dropToBedButton.click();
  assert.ok(Math.abs(Number(await page.locator('#transform-z').inputValue()) - originalZ) < 0.001,
    'drop-to-bed must return translated cube to its physical bed height');
  assert.match(await page.locator('#file-status').innerText(), /viewer bed Z=0/);
  await undoButton.click();
  assert.equal(Number(await page.locator('#transform-z').inputValue()), 25,
    'drop-to-bed must be undoable');
  await redoButton.click();
  assert.ok(Math.abs(Number(await page.locator('#transform-z').inputValue()) - originalZ) < 0.001,
    'redo must restore drop-to-bed');
  assert.equal(await page.locator('#transform-x').inputValue(), modelX,
    'drop-to-bed must preserve horizontal placement');

  // Duplication is a viewer-only STL/OBJ operation, with independent object
  // transforms and independent selection highlights (not a native 3MF edit).
  const duplicateButton = page.locator('#duplicate-object');
  assert.equal(await duplicateButton.isEnabled(), true);
  const originalX = Number(await page.locator('#transform-x').inputValue());
  const originalY = Number(await page.locator('#transform-y').inputValue());
  await duplicateButton.click();
  await page.locator('#object-count').getByText('2 objects').waitFor();
  assert.equal(await undoButton.isEnabled(), true,
    'loose mesh duplication must be undoable');
  await undoButton.click();
  await page.locator('#object-count').getByText('1 object').waitFor();
  assert.equal(await page.locator('#project-label').innerText(), 'test-cube.stl');
  assert.equal(Number(await page.locator('#transform-x').inputValue()), originalX,
    'undoing duplication must leave the original placement unchanged');
  assert.equal(await redoButton.isEnabled(), true);
  await redoButton.click();
  await page.locator('#object-count').getByText('2 objects').waitFor();
  assert.equal(await page.locator('#object-tree [data-object-id]').count(), 2);
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX - 20) < 0.001,
    'redo must restore the same independent duplicate');
  assert.match(await page.locator('#file-status').innerText(), /browser-only duplication/);
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX - 20) < 0.001);
  assert.ok(Math.abs(Number(await page.locator('#transform-y').inputValue()) - originalY - 20) < 0.001);
  const duplicateX = Number(await page.locator('#transform-x').inputValue());
  const duplicateY = Number(await page.locator('#transform-y').inputValue());
  await page.locator('#transform-z').fill('31');
  await page.locator('#transform-z').press('Tab');
  await dropToBedButton.click();
  assert.ok(Math.abs(Number(await page.locator('#transform-z').inputValue()) - originalZ) < 0.001,
    'dropping the duplicate must use its own world bounds');
  assert.equal(Number(await page.locator('#transform-x').inputValue()), duplicateX);
  assert.equal(Number(await page.locator('#transform-y').inputValue()), duplicateY);
  await page.locator('#transform-x').fill('57');
  await page.locator('#transform-x').press('Tab');
  assert.equal(Number(await page.locator('#transform-x').inputValue()), 57);
  await undoButton.click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), duplicateX);
  await redoButton.click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), 57);
  await page.locator('#object-tree [data-object-id]').first().click();
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX) < 0.001,
    'editing the duplicated object must not move its source');
  assert.equal(await duplicateButton.isEnabled(), true);
  await page.locator('#object-tree [data-object-id]').last().click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), 57,
    'duplicate transform must persist when selection changes');

  // Center uses the actual transformed bounds, preserves Z and rotation/scale,
  // and must not move the source or create history for an already centered model.
  const centerButton = page.locator('#center-on-bed');
  assert.equal(await centerButton.isEnabled(), true);
  const centerKeys = ['x','y','z','rx','ry','rz','sx','sy','sz'];
  const readCenterTransforms = () => Promise.all(centerKeys.map(k =>
    page.locator('#transform-'+k).inputValue()));
  const beforeCenter = await readCenterTransforms();
  await centerButton.click();
  const centered = await readCenterTransforms();
  assert.ok(Math.abs(Number(centered[0]) - originalX) < 0.001);
  assert.ok(Math.abs(Number(centered[1]) - originalY) < 0.001);
  assert.deepEqual(centered.slice(2), beforeCenter.slice(2));
  assert.match(await page.locator('#file-status').innerText(), /overlaps not checked/);
  const placementHistory = [await undoButton.isEnabled(), await redoButton.isEnabled()];
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Within viewer plate XY.*XY bounding-box overlaps: 1.*XY convex-hull candidates: 1; unavailable: 0/);
  assert.deepEqual(await readCenterTransforms(), centered);
  assert.deepEqual([await undoButton.isEnabled(), await redoButton.isEnabled()], placementHistory);
  await centerButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already centered/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), beforeCenter, 'centering must be undoable in one step');
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(), centered);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), beforeCenter);
  assert.match(await placementStatus.innerText(), /Check the selected mesh/);
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /XY bounding-box overlaps: 0.*XY convex-hull candidates: 0; unavailable: 0/);
  await page.locator('#object-tree [data-object-id]').first().click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), originalX);
  assert.equal(Number(await page.locator('#transform-y').inputValue()), originalY);
  await page.locator('#object-tree [data-object-id]').last().click();

  // Resolve a real centered overlap while keeping the other object fixed.
  await centerButton.click();
  const overlapping = await readCenterTransforms();
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(), /free viewer AABB space/);
  const separated = await readCenterTransforms();
  assert.notDeepEqual(separated.slice(0,2), overlapping.slice(0,2));
  assert.deepEqual(separated.slice(2), overlapping.slice(2));
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Within viewer plate XY.*overlaps: 0/);
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already has 5 mm/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), overlapping);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(), separated);
  await undoButton.click();
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), beforeCenter);
  await page.locator('#object-tree [data-object-id]').first().click();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), originalX);
  assert.equal(Number(await page.locator('#transform-y').inputValue()), originalY);
  await page.locator('#object-tree [data-object-id]').last().click();

  // Batch arrangement retains selection and uses one reversible action.
  await centerButton.click();
  const beforeBatch = await readCenterTransforms();
  assert.equal(await arrangeAllButton.isEnabled(), true);
  const selectedBeforeBatch = await page.locator('#object-tree .active').getAttribute('data-object-id');
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(), /Arranged all loose meshes/);
  const afterBatch = await readCenterTransforms();
  assert.deepEqual(afterBatch.slice(2), beforeBatch.slice(2));
  assert.equal(await page.locator('#object-tree .active').getAttribute('data-object-id'),selectedBeforeBatch);
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Within viewer plate XY.*overlaps: 0/);
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already have 5 mm/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(),beforeBatch);
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /overlaps: 1/);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(),afterBatch);
  await undoButton.click();
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(),beforeCenter);

  // Framing all visible objects must differ from framing only the selected
  // displaced duplicate, and must not change selection, placement or history.
  const transformsBeforeFit = await Promise.all(
    ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue()));
  const historyBeforeFit = [await undoButton.isEnabled(), await redoButton.isEnabled()];
  await topButton.click();
  await page.locator('#fit-view').click();
  const selectedFrame = await page.locator('#viewport-canvas canvas').screenshot();
  await page.locator('#fit-all-view').click();
  const allFrame = await page.locator('#viewport-canvas canvas').screenshot();
  assert.equal(selectedFrame.equals(allFrame), false,
    'Fit all must reframe the displaced source and duplicate together');
  assert.deepEqual(await Promise.all(
    ['x','y','z','rx','ry','rz','sx','sy','sz'].map(k => page.locator('#transform-'+k).inputValue())),
    transformsBeforeFit, 'Fit all must not change selected transforms');
  assert.deepEqual([await undoButton.isEnabled(), await redoButton.isEnabled()], historyBeforeFit);
  assert.equal(await page.locator('#object-count').innerText(), '2 objects');
  assert.equal(await page.locator('#object-tree [data-object-id]').last().evaluate(
    el => el.classList.contains('active')), true);
  await threeDButton.click();

  await mkdir('browser-test-artifacts', { recursive: true });
  await page.screenshot({ path: 'browser-test-artifacts/prepare-loaded.png', fullPage: true });
  assert.equal(errors.length, 0, 'Uncaught browser errors: ' + errors.join('; '));

  await page.locator('#remove-object').click();
  await page.locator('#object-count').getByText('1 object').waitFor();
  assert.equal(await undoButton.isEnabled(), true,
    'loose mesh deletion must be undoable without reviving previous transforms');
  assert.equal(await page.locator('#project-label').innerText(), 'test-cube.stl');
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX) < 0.001,
    'deleting the duplicate must retain its source geometry and transform');
  await undoButton.click();
  await page.locator('#object-count').getByText('2 objects').waitFor();
  assert.equal(Number(await page.locator('#transform-x').inputValue()), 57,
    'undo deletion must restore the exact independently edited copy');
  await redoButton.click();
  await page.locator('#object-count').getByText('1 object').waitFor();
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX) < 0.001);
  await page.locator('#remove-object').click();
  await page.locator('#object-count').getByText('0 objects').waitFor();
  assert.equal(await page.locator('[data-transform="translate"]').isDisabled(), true);
  assert.equal(await duplicateButton.isDisabled(), true);
  assert.equal(await dropToBedButton.isDisabled(), true);
  assert.equal(await centerButton.isDisabled(), true);
  assert.equal(await undoButton.isEnabled(), true,
    'deleting the final loose STL must remain reversible');
  await undoButton.click();
  await page.locator('#object-count').getByText('1 object').waitFor();
  assert.ok(Math.abs(Number(await page.locator('#transform-x').inputValue()) - originalX) < 0.001);
  await redoButton.click();
  await page.locator('#object-count').getByText('0 objects').waitFor();
  assert.equal(await undoButton.isEnabled(), true);
  await page.locator('#fit-all-view').click();
  assert.equal(await page.locator('#object-count').innerText(), '0 objects');

  // A sloped tetrahedron has no vertex at the local AABB's (y=0,z=0)
  // corner. With +45° X rotation its exact minimum Z is 20/sqrt(2).
  // The cached-box fast path would wrongly report zero and leave it floating.
  await page.locator('#model-file').setInputFiles({
    name: 'sloped-tetra.obj',
    mimeType: 'text/plain',
    buffer: Buffer.from('v 0 0 20\nv 20 0 20\nv 0 20 0\nv 0 20 20\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n'),
  });
  await page.locator('#object-count').getByText('1 object').waitFor();
  const rx = page.locator('#transform-rx'), ry = page.locator('#transform-ry');
  assert.equal(await rx.isEnabled(), true);
  assert.equal(await ry.isEnabled(), true);
  await rx.fill('45'); await rx.press('Tab');
  assert.equal(Number(await rx.inputValue()), 45);
  await ry.fill('20'); await ry.press('Tab');
  assert.equal(Number(await ry.inputValue()), 20);
  await undoButton.click();
  assert.equal(Number(await rx.inputValue()), 45);
  assert.equal(Number(await ry.inputValue()), 0);
  await redoButton.click();
  assert.equal(Number(await ry.inputValue()), 20);
  await undoButton.click();
  assert.equal(Number(await ry.inputValue()), 0);
  const tetraBefore = await readCenterTransforms();
  assert.equal(Number(tetraBefore[2]), 0);
  await dropToBedButton.click();
  const tetraAfter = await readCenterTransforms();
  assert.ok(Math.abs(Number(tetraAfter[2]) + 20 / Math.sqrt(2)) < 0.001,
    'drop must place rotated actual vertices on Z=0, not cached box corners');
  assert.deepEqual(tetraAfter.slice(0,2), tetraBefore.slice(0,2));
  assert.deepEqual(tetraAfter.slice(3), tetraBefore.slice(3));
  await dropToBedButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already touches/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), tetraBefore);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(), tetraAfter);
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Within viewer plate XY.*touches bed.*overlaps: 0/);
  await page.locator('#transform-x').fill('150');
  await page.locator('#transform-x').press('Tab');
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Outside viewer plate/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(), tetraAfter);
  await page.locator('#remove-object').click();
  await page.locator('#object-count').getByText('0 objects').waitFor();
  assert.equal(await rx.isDisabled(), true);
  assert.equal(await ry.isDisabled(), true);

  // Exercise the actual corner-seeded fallback, not only a pure helper test.
  // Two centered 100 x 200 footprints cannot fit by retaining the first
  // footprint at its initial location on a 256 mm bed with 5 mm clearance.
  const tallFixture = name => ({name, mimeType:'model/stl',
    buffer:makeBinarySTL([100,200,20])});
  const readAllTransforms = async () => {
    const nodes = page.locator('#object-tree [data-object-id]');
    const states = [];
    for (let i=0; i<await nodes.count(); i++) {
      await nodes.nth(i).click();
      states.push(await readCenterTransforms());
    }
    return states;
  };
  await page.locator('#model-file').setInputFiles([
    tallFixture('corner-a.stl'), tallFixture('corner-b.stl'),
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  const cornerBefore = await readAllTransforms();
  assert.deepEqual(cornerBefore.map(s=>s.slice(0,2).map(Number)),[[-50,-100],[-50,-100]]);
  const cornerSelection = await page.locator('#object-tree .active').getAttribute('data-object-id');
  assert.equal(findViewerSpace([-50,-100,50,100],[[-50,-100,50,100]],testPlate),null);
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(), /Arranged all loose meshes/);
  assert.equal(await page.locator('#object-tree .active').getAttribute('data-object-id'),cornerSelection);
  const cornerAfter = await readAllTransforms();
  assert.deepEqual(cornerAfter.map(s=>s.slice(0,2).map(Number)),[[-123,-123],[-18,-100]]);
  assert.deepEqual(cornerAfter.map(s=>s.slice(2)),cornerBefore.map(s=>s.slice(2)));
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already have 5 mm/);
  await undoButton.click();
  assert.deepEqual(await readAllTransforms(),cornerBefore,'one undo restores both corner moves');
  await redoButton.click();
  assert.deepEqual(await readAllTransforms(),cornerAfter,'one redo restores both corner moves');

  // Three such footprints cannot fit without changing orientation. The
  // failed search must preserve every object and must not record history.
  await page.locator('#model-file').setInputFiles(tallFixture('corner-c.stl'));
  await page.locator('#object-count').getByText('3 objects').waitFor();
  // Real pointer selection must remain possible when more than two models
  // are loaded. The formerly horizontal flex list overflowed into the canvas.
  const treeLayout = await page.locator('#object-tree').evaluate(tree => {
    const bounds = tree.getBoundingClientRect();
    return {
      scrollWidth: tree.scrollWidth, clientWidth: tree.clientWidth,
      rows: [...tree.querySelectorAll('[data-object-id]')].map(row => {
        const r = row.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {left:r.left-bounds.left,right:bounds.right-r.right,
          top:r.top,bottom:r.bottom,hit:!!hit && row.contains(hit)};
      }),
    };
  });
  assert.equal(treeLayout.rows.length,3);
  assert.ok(treeLayout.scrollWidth <= treeLayout.clientWidth + 1,'object list must not overflow horizontally');
  for (const [i,row] of treeLayout.rows.entries()) {
    assert.ok(row.left >= -1 && row.right >= -1 && row.hit,'object row must remain within sidebar and receive pointer events');
    if (i) assert.ok(row.top >= treeLayout.rows[i-1].bottom-1,'object rows must stack vertically');
  }
  const impossibleBefore = await readAllTransforms();
  assert.equal(await undoButton.isDisabled(),true,'import resets viewer history');
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(), /No complete greedy viewer arrangement; nothing moved/);
  assert.equal(await undoButton.isDisabled(),true);
  assert.equal(await redoButton.isDisabled(),true);
  assert.deepEqual(await readAllTransforms(),impossibleBefore);
  for (let remaining=2; remaining>=0; remaining--) {
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: corner-seeded actual browser packing, batch undo/redo and atomic failure');

  // Explicit rotation fallback: a fixed full-height obstacle leaves only a narrow strip.
  await page.locator('#model-file').setInputFiles([
    {name:'fixed-strip.stl',mimeType:'model/stl',buffer:makeBinarySTL([150,246,20])},
    {name:'rotate-strip.stl',mimeType:'model/stl',buffer:makeBinarySTL([120,60,20])},
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  await page.getByRole('button',{name:/fixed-strip\.stl/i}).click();
  for (const [key,value] of [['x','-123'],['y','-123']]) {
    await page.locator('#transform-'+key).fill(value);
    await page.locator('#transform-'+key).press('Tab');
  }
  const fixedBefore=await readCenterTransforms();
  await page.getByRole('button',{name:/rotate-strip\.stl/i}).click();
  const rotationBefore=await readCenterTransforms();
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(), /No free viewer AABB placement/);
  assert.deepEqual(await readCenterTransforms(),rotationBefore);
  await findSpaceRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(), /Rotated selected mesh/);
  const rotationAfter=await readCenterTransforms();
  assert.equal(Number(rotationAfter[5]),90);
  assert.deepEqual([rotationAfter[2],...rotationAfter.slice(6)],[rotationBefore[2],...rotationBefore.slice(6)]);
  await placementButton.click();
  assert.match(await placementStatus.innerText(), /Within viewer plate XY.*overlaps: 0/);
  await findSpaceRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(), /already has 5 mm/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(),rotationBefore);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(),rotationAfter);
  await page.getByRole('button',{name:/fixed-strip\.stl/i}).click();
  assert.deepEqual(await readCenterTransforms(),fixedBefore);
  for (let remaining=1;remaining>=0;remaining--) {
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: explicit quarter-turn placement, fixed obstacle and reversible transform');

  await page.locator('#model-file').setInputFiles([
    {name:'batch-wide.stl',mimeType:'model/stl',buffer:makeBinarySTL([200,100,20])},
    {name:'batch-tall.stl',mimeType:'model/stl',buffer:makeBinarySTL([100,200,20])},
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  const batchRotateBefore=await readAllTransforms();
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(),/No complete greedy/);
  assert.deepEqual(await readAllTransforms(),batchRotateBefore);
  assert.equal(await arrangeAllRotateButton.isEnabled(),true);
  await arrangeAllRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/Arranged all loose meshes with \+90° turns/);
  const batchRotateAfter=await readAllTransforms();
  assert.deepEqual(batchRotateAfter.map(s=>Number(s[5])),[90,0]);
  assert.deepEqual(batchRotateAfter.map(s=>[s[2],...s.slice(6)]),batchRotateBefore.map(s=>[s[2],...s.slice(6)]));
  for(const name of ['batch-wide.stl','batch-tall.stl']){
    await page.getByRole('button',{name}).click();
    await placementButton.click();
    assert.match(await placementStatus.innerText(),/Within viewer plate XY.*overlaps: 0/);
  }
  await arrangeAllRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/already have 5 mm/);
  await undoButton.click();
  assert.deepEqual(await readAllTransforms(),batchRotateBefore);
  await redoButton.click();
  assert.deepEqual(await readAllTransforms(),batchRotateAfter);
  for(let remaining=1;remaining>=0;remaining--){
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: batch quarter-turn arrangement and atomic undo/redo');

  // Two opposing triangular projections fill overlapping 200 mm AABBs.
  // AABB packing is impossible, but a small diagonal hull translation works.
  const triFixture=(name,opposite)=>({name,mimeType:'text/plain',buffer:Buffer.from(
    (opposite ? 'v 200 200 0\nv 0 200 0\nv 200 0 0\nv 200 200 20\n' :
      'v 0 0 0\nv 200 0 0\nv 0 200 0\nv 0 0 20\n')+
    'f 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n')});
  await page.locator('#model-file').setInputFiles([
    triFixture('hull-fixed.obj',true),triFixture('hull-move.obj',false),
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  await page.getByRole('button',{name:/hull-fixed\.obj/i}).click();
  const hullFixedBefore=await readCenterTransforms();
  await page.getByRole('button',{name:/hull-move\.obj/i}).click();
  const hullBefore=await readCenterTransforms();
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(),/free viewer convex-hull space/);
  const hullAfter=await readCenterTransforms();
  assert.notDeepEqual(hullAfter.slice(0,2),hullBefore.slice(0,2));
  assert.deepEqual(hullAfter.slice(2),hullBefore.slice(2));
  await placementButton.click();
  assert.match(await placementStatus.innerText(),/Within viewer plate XY.*XY bounding-box overlaps: 1.*XY convex-hull candidates: 0; unavailable: 0/);
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(),/already has 5 mm viewer convex-hull clearance/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(),hullBefore);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(),hullAfter);
  await page.getByRole('button',{name:/hull-fixed\.obj/i}).click();
  assert.deepEqual(await readCenterTransforms(),hullFixedBefore);
  for(let remaining=1;remaining>=0;remaining--){
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: selected convex-hull fallback and reversible translation');

  // Upper-left and upper-right triangles cannot separate at the original
  // orientation on this bed. A positive world-Z turn makes them complementary.
  await page.locator('#model-file').setInputFiles([
    triFixture('hull-turn-fixed.obj',true),
    {name:'hull-turn-move.obj',mimeType:'text/plain',buffer:Buffer.from(
      'v 0 200 0\nv 0 0 0\nv 200 200 0\nv 0 200 20\n'+
      'f 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n')},
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  await page.getByRole('button',{name:'hull-turn-fixed.obj'}).click();
  const turnFixedBefore=await readCenterTransforms();
  await page.getByRole('button',{name:'hull-turn-move.obj'}).click();
  const turnHullBefore=await readCenterTransforms();
  await findSpaceButton.click();
  assert.match(await page.locator('#file-status').innerText(),/No free viewer AABB placement/);
  assert.deepEqual(await readCenterTransforms(),turnHullBefore);
  await findSpaceRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/Rotated selected mesh .*free viewer convex-hull space/);
  const turnHullAfter=await readCenterTransforms();
  assert.equal(Number(turnHullAfter[5]),90);
  assert.deepEqual([turnHullAfter[2],...turnHullAfter.slice(6)],[turnHullBefore[2],...turnHullBefore.slice(6)]);
  await placementButton.click();
  assert.match(await placementStatus.innerText(),/Within viewer plate XY.*XY bounding-box overlaps: 1.*XY convex-hull candidates: 0; unavailable: 0/);
  await findSpaceRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/already has 5 mm viewer convex-hull clearance/);
  await undoButton.click();
  assert.deepEqual(await readCenterTransforms(),turnHullBefore);
  await redoButton.click();
  assert.deepEqual(await readCenterTransforms(),turnHullAfter);
  await page.getByRole('button',{name:'hull-turn-fixed.obj'}).click();
  assert.deepEqual(await readCenterTransforms(),turnFixedBefore);
  for(let remaining=1;remaining>=0;remaining--){
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: selected convex-hull quarter turn and reversible transform');

  await page.locator('#model-file').setInputFiles([
    triFixture('batch-hull-a.obj',false),triFixture('batch-hull-b.obj',true),
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  const batchHullBefore=await readAllTransforms();
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(),/Arranged all loose meshes \(5 mm viewer convex-hull clearance/);
  const batchHullAfter=await readAllTransforms();
  assert.notDeepEqual(batchHullAfter,batchHullBefore);
  assert.deepEqual(batchHullAfter.map(s=>s.slice(2)),batchHullBefore.map(s=>s.slice(2)));
  for (const name of ['batch-hull-a.obj','batch-hull-b.obj']) {
    await page.getByRole('button',{name}).click();
    await placementButton.click();
    assert.match(await placementStatus.innerText(),/Within viewer plate XY.*XY bounding-box overlaps: 1.*XY convex-hull candidates: 0; unavailable: 0/);
  }
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(),/already have 5 mm viewer convex-hull clearance/);
  await undoButton.click();
  assert.deepEqual(await readAllTransforms(),batchHullBefore);
  await redoButton.click();
  assert.deepEqual(await readAllTransforms(),batchHullAfter);
  for(let remaining=1;remaining>=0;remaining--){
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: batch convex-hull fallback and atomic undo/redo');

  await page.locator('#model-file').setInputFiles([
    {name:'batch-hull-turn-a.obj',mimeType:'text/plain',buffer:Buffer.from(
      'v 0 200 0\nv 0 0 0\nv 200 200 0\nv 0 200 20\n'+
      'f 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n')},
    triFixture('batch-hull-turn-b.obj',true),
  ]);
  await page.locator('#object-count').getByText('2 objects').waitFor();
  const batchHullTurnBefore=await readAllTransforms();
  await arrangeAllButton.click();
  assert.match(await page.locator('#file-status').innerText(),/No complete greedy viewer arrangement/);
  assert.deepEqual(await readAllTransforms(),batchHullTurnBefore);
  assert.equal(await undoButton.isDisabled(),true);
  await arrangeAllRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/Arranged all loose meshes with \+90° turns \(5 mm viewer convex-hull clearance/);
  const batchHullTurnAfter=await readAllTransforms();
  assert.deepEqual(batchHullTurnAfter.map(s=>Number(s[5])),[90,0]);
  assert.deepEqual(batchHullTurnAfter.map(s=>[s[2],...s.slice(6)]),batchHullTurnBefore.map(s=>[s[2],...s.slice(6)]));
  for (const name of ['batch-hull-turn-a.obj','batch-hull-turn-b.obj']) {
    await page.getByRole('button',{name}).click();
    await placementButton.click();
    assert.match(await placementStatus.innerText(),/Within viewer plate XY.*XY bounding-box overlaps: 1.*XY convex-hull candidates: 0; unavailable: 0/);
  }
  await arrangeAllRotateButton.click();
  assert.match(await page.locator('#file-status').innerText(),/already have 5 mm viewer convex-hull clearance/);
  await undoButton.click();
  assert.deepEqual(await readAllTransforms(),batchHullTurnBefore);
  await redoButton.click();
  assert.deepEqual(await readAllTransforms(),batchHullTurnAfter);
  for(let remaining=1;remaining>=0;remaining--){
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText(remaining+' object'+(remaining===1?'':'s'),{exact:true}).waitFor();
  }
  console.log('PASS: batch convex-hull quarter turns and atomic undo/redo');

  // Reversible deletion must also preserve 3MF scene roots. The normal
  // public viewport treats a Core 3MF as one viewer item; the explicitly
  // opted-in isolated lab exposes its two build items independently.
  const is3mfBuildLab = await page.evaluate(() =>
    globalThis.crossOriginIsolated === true &&
    new URLSearchParams(location.search).get('engineLab') === '1');
  await page.locator('#model-file').setInputFiles({
    name: 'synthetic-two-build.3mf',
    mimeType: 'model/3mf',
    buffer: await readFile('browser-test-artifacts/viewer-two-build.3mf'),
  });
  const expected3mfCount = is3mfBuildLab ? 2 : 1;
  await page.locator('#object-count').getByText(expected3mfCount + (expected3mfCount === 1 ? ' object' : ' objects')).waitFor();
  assert.equal(await duplicateButton.isDisabled(), true, '3MF duplication remains unsupported');
  assert.equal(await dropToBedButton.isDisabled(), true, 'native 3MF bed editing remains unsupported');
  assert.equal(await centerButton.isDisabled(), true, 'native 3MF centering remains unsupported');
  assert.equal(await placementButton.isDisabled(), true, '3MF placement check remains unsupported');
  assert.equal(await findSpaceButton.isDisabled(), true, '3MF arrangement remains unsupported');
  assert.equal(await findSpaceRotateButton.isDisabled(), true, '3MF rotation placement remains unsupported');
  assert.equal(await arrangeAllButton.isDisabled(), true, '3MF batch arrangement remains unsupported');
  assert.equal(await arrangeAllRotateButton.isDisabled(),true,'3MF batch rotation remains unsupported');
  assert.equal(await rx.isDisabled(), true, 'new numeric X rotation is loose-mesh only');
  assert.equal(await ry.isDisabled(), true, 'new numeric Y rotation is loose-mesh only');
  assert.equal(await undoButton.isDisabled(), true, 'import must clear preceding STL history');
  await page.locator('#remove-object').click();
  await page.locator('#object-count').getByText((expected3mfCount-1) + (expected3mfCount-1 === 1 ? ' object' : ' objects')).waitFor();
  assert.equal(await undoButton.isEnabled(), true, '3MF viewport deletion must be undoable');
  await undoButton.click();
  await page.locator('#object-count').getByText(expected3mfCount + (expected3mfCount === 1 ? ' object' : ' objects')).waitFor();
  assert.equal(await page.locator('#object-tree [data-object-id]').count(), expected3mfCount,
    'Undo must restore the same 3MF build items or scene root');
  await redoButton.click();
  await page.locator('#object-count').getByText((expected3mfCount-1) + (expected3mfCount-1 === 1 ? ' object' : ' objects')).waitFor();
  await undoButton.click();
  await page.locator('#object-count').getByText(expected3mfCount + (expected3mfCount === 1 ? ' object' : ' objects')).waitFor();
  if (is3mfBuildLab) {
    // Delete both build items, including the last one that detaches the
    // shared 3MF root; Undo restores that root with its original hierarchy.
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText('1 object').waitFor();
    await page.locator('#remove-object').click();
    await page.locator('#object-count').getByText('0 objects').waitFor();
    assert.equal(await undoButton.isEnabled(), true);
    await undoButton.click();
    await page.locator('#object-count').getByText('1 object').waitFor();
    assert.equal(await page.locator('#object-tree [data-object-id]').count(), 1);
    await redoButton.click();
    await page.locator('#object-count').getByText('0 objects').waitFor();
  }
  assert.equal(errors.length, 0, 'Uncaught 3MF browser errors: ' + errors.join('; '));
  console.log('PASS: WebGL, STL/OBJ editing history and reversible 3MF viewport deletion (' +
    (is3mfBuildLab ? 'isolated per-build' : 'public single-root') + ')');
} catch (error) {
  await mkdir('browser-test-artifacts', { recursive: true });
  await page.screenshot({ path: 'browser-test-artifacts/prepare-failure.png', fullPage: true,
    mask: [page.locator('#lab-profile-index-picker')] }).catch(() => {});
  console.error('Browser errors:', errors);
  throw error;
} finally {
  await browser.close();
}
