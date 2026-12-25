// Frozen synthetic Chrome diagnostics, not machine output or authenticated provenance.
// Source: https://github.com/temesotejam/layer-workbench/actions/runs/51756788697/job/160002344117
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const fixture=fileURLToPath(new URL('./fixtures/shelf-cap-matrix-51756788697.json',import.meta.url));
const script=fileURLToPath(new URL('./test-fresh-shelf-flow.mjs',import.meta.url));
const records=JSON.parse(readFileSync(fixture,'utf8'));
const report=JSON.parse(execFileSync(process.execPath,[script,'--offline-matrix-report',fixture],{encoding:'utf8',maxBuffer:4_000_000}));
assert.equal(report.wasm_sha256,'45bcad8844343c6e63843d6fdf24d7eb99094f68ac76f181d721af57e870b2ef');
assert.equal(report.js_sha256,'b9d7bc18df91f2e903cb641798ab2173585d970a86ea7235fe2a7ecc47aca9af');
for(const key of ['provenance_authenticated','causal_cap_verified','physical_flow_verified','native_desktop_parity','printer_ready']) assert.equal(report[key],false);
const near=(v,expected,tol=1e-8)=>assert.ok(Number.isFinite(v)&&Math.abs(v-expected)<=tol,`Unexpected ratio ${v}; expected ${expected}`);
for(const record of records){
  const results=report.by_generator[record.generator];
  for(const role of ['outer wall','inner wall']){
    const group=results[role];
    assert.deepEqual([group.comparable,group.incomplete,group.inconsistent],[47,0,0]);
    for(const row of group.rows){
      near(row.nominal_time_interaction_ratio,1);
      near(row.extrusion_interaction_ratio,1,1e-5);
      for(const key of ['low_flow_status','high_flow_status','cap100_status','cap098_status']) assert.equal(row[key],'fixed-feedrate-consistent');
    }
  }
  const low=record.flow_response_by_cap.low['overhang wall'].rows;
  const high=record.flow_response_by_cap.high['overhang wall'].rows;
  assert.equal(low.length,1);assert.equal(high.length,1);
  assert.equal(low[0].z_mm,8.2);assert.equal(high[0].z_mm,8.2);
  assert.equal(low[0].status,'other-timing-response');
  near(low[0].positive_e_ratio,0.98,1e-5);
  near(low[0].nominal_xy_time_ratio,0.98278,1e-5);
  assert.equal(high[0].status,'fixed-feedrate-consistent');
  near(high[0].nominal_xy_time_ratio,1);
  const cap100=record.cap_timing_at_fixed_flow['100']['overhang wall'].rows;
  const cap098=record.cap_timing_at_fixed_flow['098']['overhang wall'].rows;
  assert.equal(cap100.length,1);assert.equal(cap098.length,1);
  const overhang=results['overhang wall'];
  if(record.generator==='classic'){
    assert.deepEqual([overhang.comparable,overhang.incomplete,overhang.inconsistent],[1,0,0]);
    near(overhang.rows[0].nominal_time_interaction_ratio,1.0175213213988308);
    for(const [edge,t] of [[cap100[0],0.6370360754800792],[cap098[0],0.6481977893012155]]){
      assert.equal(edge.status,'higher-cap-shorter-nominal-time');near(edge.positive_e_ratio,1);near(edge.nominal_xy_time_ratio,t);
    }
  }else{
    assert.equal(record.generator,'arachne');
    assert.deepEqual([overhang.comparable,overhang.incomplete,overhang.inconsistent],[0,1,0]);
    assert.deepEqual(overhang.rows,[]);
    for(const edge of [cap100[0],cap098[0]]){assert.equal(edge.status,'geometry-or-order-changed');assert.equal(edge.nominal_xy_time_ratio,undefined);}
  }
}
console.log('PASS: measured cap matrix: 188 ordinary-wall closures, one Classic overhang closure, one non-comparable Arachne overhang');
