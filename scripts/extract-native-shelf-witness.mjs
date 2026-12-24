// Extract only synthetic role witnesses from the exact successful native CI job.
// No raw G-code, profile, or engine redistribution; never assert effective-profile identity.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {join} from 'node:path';

function extract(log,generator){
  const marker='NATIVE_'+generator.toUpperCase()+'_LAYER_ROLE_WITNESS ';
  const lines=log.split(/\r?\n/).filter(line=>line.includes(marker));
  if(lines.length!==1)throw Error('Expected exactly one '+marker);
  const value=JSON.parse(lines[0].slice(lines[0].indexOf(marker)+marker.length));
  if(value.source_stl_sha256!=='fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402'||
     value.upstream_commit!=='40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19'||
     value.native_only!==true||value.native_wasm_equal_inputs!==false||
     value.native_desktop_parity!==false||value.printer_ready!==false||
     !Array.isArray(value.cases)||value.cases.length!==2||
     value.cases[0].label!=='joint-flow-base'||value.cases[1].label!=='joint-flow-on')throw Error('Invalid native witness provenance');
  return value;
}
function validateRun(run,jobs){
  if(run.id!==51679844856||run.head_sha!=='0d1bbcc89577d30133e325cfe2430359cffbee83'||run.event!=='pull_request'||run.status!=='completed'||run.conclusion!=='success')throw Error('Pinned native run mismatch');
  const match=jobs.filter(j=>j.id===159752410139);
  if(match.length!==1||match[0].name!=='native-shelf'||match[0].status!=='completed'||match[0].conclusion!=='success')throw Error('Pinned native job mismatch');
}

function selfTest(){
  const sample={upstream_commit:'40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19',
    source_stl_sha256:'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402',
    cases:[{label:'joint-flow-base'},{label:'joint-flow-on'}],native_only:true,
    native_wasm_equal_inputs:false,native_desktop_parity:false,printer_ready:false};
  for(const generator of ['classic','arachne']){
    const marker='NATIVE_'+generator.toUpperCase()+'_LAYER_ROLE_WITNESS ';
    const line='2026-12-24T22:40:00Z '+marker+JSON.stringify(sample);
    assert.deepEqual(extract('other output\r\n'+line+'\r\n',generator),sample);
    for(const bad of ['',line+'\n'+line,marker+'{invalid',marker+'{}'])
      assert.throws(()=>extract(bad,generator));
    assert.throws(()=>extract(marker+JSON.stringify({...sample,printer_ready:true}),generator));
  }
  const run={id:51679844856,head_sha:'0d1bbcc89577d30133e325cfe2430359cffbee83',event:'pull_request',status:'completed',conclusion:'success'};
  const job={id:159752410139,name:'native-shelf',status:'completed',conclusion:'success'};
  validateRun(run,[job]);
  assert.throws(()=>validateRun({...run,head_sha:'wrong'},[job]));
  assert.throws(()=>validateRun(run,[{...job,conclusion:'failure'}]));
  assert.throws(()=>validateRun(run,[job,job]));
  console.log('PASS: pinned run identity and unique native role witness extraction');
}
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else if(args.length===4){
  const [runPath,jobsPath,logPath,outDir]=args;
  for(const path of [runPath,jobsPath,logPath])assert.ok(statSync(path).size>0&&statSync(path).size<=20_000_000,'Input outside diagnostic size budget');
  validateRun(JSON.parse(readFileSync(runPath,'utf8')),JSON.parse(readFileSync(jobsPath,'utf8')).jobs);
  const log=readFileSync(logPath,'utf8');
  const reports=['classic','arachne'].map(g=>[g,extract(log,g)]);
  for(const [g,report] of reports)writeFileSync(join(outDir,'native-'+g+'.json'),JSON.stringify(report),{flag:'wx',mode:0o600});
  console.log('PASS: exact prior native run 51679844856 / job 159752410139; two local witness files extracted');
}else throw Error('Expected --self-test or RUN_JSON JOBS_JSON LOG OUTPUT_DIR');
