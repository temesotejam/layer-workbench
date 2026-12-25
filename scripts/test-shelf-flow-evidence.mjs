import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Offline diagnostic only. A successful comparison does not certify a printer,
// complete G-code parity, or even equality of the effective full profiles.
const generators=['classic','arachne'];
const roles=['outer wall','inner wall','overhang wall'];
const pairs=['omittedToExplicit','explicitFlowResponse','nativeToExplicit100','nativeToExplicit098'];
const digest=/^[0-9a-f]{64}$/;
function checkCounts(s,tolerance,target){
  const fields=['baseline_layers','candidate_layers','missing_or_added','geometry_or_order_changed',
    'feedrate_unknown','feedrate_changed','comparable','within_0005'];
  for(const key of fields) assert.ok(Number.isSafeInteger(s[key])&&s[key]>=0,key);
  const union=s.geometry_or_order_changed+s.feedrate_unknown+s.feedrate_changed+s.comparable+s.missing_or_added;
  assert.equal(2*union-s.missing_or_added,s.baseline_layers+s.candidate_layers);
  assert.ok(s.missing_or_added>=Math.abs(s.baseline_layers-s.candidate_layers));
  assert.ok(s.within_0005<=s.comparable);
  const values=[s.ratio_min,s.ratio_median,s.ratio_max];
  if(!s.comparable){assert.deepEqual(values,[null,null,null]);return;}
  assert.ok(values.every(v=>Number.isFinite(v)&&v>0));
  assert.ok(values[0]<=values[1]&&values[1]<=values[2]);
  const inside=v=>Math.abs(v-target)<=tolerance;
  if(s.within_0005===s.comparable)assert.ok(inside(values[0])&&inside(values[2]));
  if(s.within_0005===0)assert.ok(!inside(values[0])&&!inside(values[2]));
}
export function summarize(evidence){
  assert.equal(evidence.source_run,51718643711);
  assert.equal(evidence.source_job,159879692846);
  assert.equal(evidence.source_head,'9c6dc803a35d906098b986884c98dde92017d699');
  assert.equal(evidence.source_step,'Exercise fresh candidate and shelf flow in isolated Chrome without binary upload');
  assert.equal(evidence.source_step_conclusion,'success');
  assert.equal(evidence.reports.length,2);
  assert.deepEqual(evidence.reports.map(r=>r.generator).sort(),generators.slice().sort());
  const rows=[];
  for(const r of evidence.reports){
    assert.equal(r.case,'on');
    assert.equal(r.source_stl_sha256,'fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402');
    assert.equal(r.native_run,51679844856);assert.equal(r.native_job,159752410139);
    for(const key of ['wasm_sha256','js_sha256']){
      assert.match(r[key],digest);assert.equal(r[key],evidence.reports[0][key]);
    }
    for(const key of ['effective_config_identity_verified','native_desktop_parity','printer_ready'])assert.equal(r[key],false);
    assert.equal(r.tolerance_absolute_ratio,0.0005);
    for(const pair of pairs){
      assert.deepEqual(Object.keys(r[pair]).sort(),roles.slice().sort());
      for(const role of roles)checkCounts(r[pair][role],r.tolerance_absolute_ratio,pair==='explicitFlowResponse'?0.98:1);
    }
    for(const role of roles){
      const omitted=r.omittedToExplicit[role], response=r.explicitFlowResponse[role];
      const before=r.nativeToExplicit100[role],after=r.nativeToExplicit098[role];
      // Do not infer matching layer identities from equal aggregate counts.
      rows.push({generator:r.generator,role,
        default_matches_explicit_100:omitted.comparable>0&&omitted.within_0005===omitted.comparable&&
          omitted.comparable===omitted.baseline_layers&&omitted.comparable===omitted.candidate_layers,
        response_comparable:response.comparable,response_in_tolerance:response.within_0005,
        response_feedrate_changed:response.feedrate_changed,
        before_comparable:before.comparable,before_in_tolerance:before.within_0005,
        after_comparable:after.comparable,after_in_tolerance:after.within_0005,
        after_unmatched_geometry:after.geometry_or_order_changed,
        before_median_error_pct:before.ratio_median===null?null:100*(before.ratio_median-1),
        after_median_error_pct:after.ratio_median===null?null:100*(after.ratio_median-1),
        status:after.comparable===0?'not-comparable':after.within_0005===after.comparable?'all-comparable-within-tolerance':'residual-difference'});
    }
  }
  return {rows,native_desktop_parity:false,printer_ready:false};
}
const evidence=JSON.parse(readFileSync(new URL('./fixtures/shelf-flow-witness-51718643711.json',import.meta.url),'utf8'));
const report=summarize(evidence);
const ordinary=report.rows.filter(r=>r.role!=='overhang wall');
const overhang=report.rows.filter(r=>r.role==='overhang wall');
assert.equal(ordinary.length,4);
assert.ok(ordinary.every(r=>r.default_matches_explicit_100&&r.response_comparable===47&&r.response_in_tolerance===47&&
  r.before_comparable===46&&r.before_in_tolerance===0&&r.after_comparable===46&&r.after_in_tolerance===46&&r.after_unmatched_geometry===1));
assert.ok(overhang.every(r=>r.response_feedrate_changed===1&&r.response_comparable===0&&r.status==='not-comparable'));
for(const mutate of [
  e=>e.reports.pop(),
  e=>e.reports[1].wasm_sha256='a'.repeat(64),
  e=>e.reports[0].native_desktop_parity=true,
  e=>e.reports[0].nativeToExplicit098['outer wall'].within_0005=47,
  e=>e.reports[0].nativeToExplicit098['overhang wall'].ratio_median=1,
  e=>e.reports[0].nativeToExplicit098['outer wall'].ratio_max=2,
]){
  const copy=structuredClone(evidence);mutate(copy);assert.throws(()=>summarize(copy));
}
console.log(JSON.stringify(report,null,2));
console.log('PASS: shelf flow evidence accounting and six malformed controls; not full parity');
