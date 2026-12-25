// Offline diagnostic for FRESH_SHELF_NATIVE_CAP records, never a parity gate.
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
const roles=['outer wall','inner wall','overhang wall'];
const caps=['12','20'];
const fixture='fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402';
const upstream='40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19';
const statuses=['quantized-coverage-differs','segment-partition-differs-coverage-matches','order-or-direction-differs','ordered-match'];
const exactKeys=(o,keys)=>assert.deepEqual(Object.keys(o).sort(),[...keys].sort());
const count=(o,k)=>{assert.ok(Number.isSafeInteger(o[k])&&o[k]>=0&&o[k]<=10000,'Invalid count '+k);return o[k];};
function geometry(report){
  assert.equal(report.coordinate_quantization_mm,0.001);
  assert.equal(report.strict_parity_gate_unchanged,true);
  assert.ok(Array.isArray(report.rows)&&report.rows.length>0&&report.rows.length<=10000);
  const out=new Map();
  for(const row of report.rows){
    assert.ok(Number.isFinite(row.z_mm)&&!out.has(row.z_mm),'Invalid or duplicate Z');
    assert.ok(statuses.includes(row.status)||row.status==='missing-or-added','Unknown geometry status');
    if(row.status!=='missing-or-added'){
      for(const k of ['baseline_strokes','candidate_strokes'])assert.ok(Number.isSafeInteger(row[k])&&row[k]>0);
      if(statuses.indexOf(row.status)>=2)assert.equal(row.baseline_strokes,row.candidate_strokes);
    }
    out.set(row.z_mm,row);
  }
  return out;
}
function checkStrict(s,g){
  for(const k of ['baseline_layers','candidate_layers','missing_or_added','geometry_or_order_changed','feedrate_unknown','feedrate_changed','comparable','within_0005'])count(s,k);
  assert.ok(s.baseline_layers>0&&s.candidate_layers>0);
  assert.equal(s.baseline_layers+s.candidate_layers,2*g.size-s.missing_or_added);
  const rows=[...g.values()];
  assert.equal(s.missing_or_added,rows.filter(x=>x.status==='missing-or-added').length);
  assert.equal(s.geometry_or_order_changed,rows.filter(x=>statuses.indexOf(x.status)>=0&&x.status!=='ordered-match').length);
  assert.equal(s.feedrate_unknown+s.feedrate_changed+s.comparable,rows.filter(x=>x.status==='ordered-match').length);
  assert.ok(s.within_0005<=s.comparable);
  const values=[s.ratio_min,s.ratio_median,s.ratio_max];
  if(s.comparable===0)assert.deepEqual(values,[null,null,null]);
  else assert.ok(values.every(x=>Number.isFinite(x)&&x>0)&&values[0]<=values[1]&&values[1]<=values[2]);
}
function audit(records){
  assert.ok(Array.isArray(records)&&records.length===2);
  assert.deepEqual(records.map(r=>r.generator).sort(),['arachne','classic']);
  const byGenerator={};
  for(const r of records){
    assert.equal(r.source_stl_sha256,fixture);assert.equal(r.upstream_commit,upstream);
    for(const k of ['wasm_sha256','js_sha256']){
      assert.match(r[k],/^[a-f0-9]{64}$/);assert.equal(r[k],records[0][k]);
    }
    assert.equal(r.native_serialized_config_run,51793825252);
    assert.equal(r.native_serialized_config_job,160121251097);
    assert.equal(r.native_role_reference_run,51679844856);
    assert.equal(r.native_role_reference_job,159752410139);
    assert.equal(r.native_serialized_variant,'Direct Drive Standard');
    assert.deepEqual(r.requested_cap_mm3_s,[12,20]);
    assert.equal(r.requested_flow_ratio,0.98);assert.equal(r.requested_filament_diameter_mm,1.75);
    for(const k of ['variant_label_applied','requested_adaptive_volumetric_speed','active_filament_slot_verified','effective_config_identity_verified','native_desktop_parity','printer_ready'])assert.equal(r[k],false);
    exactKeys(r.native_to_wasm_by_cap,caps);
    for(const cap of caps){
      exactKeys(r.native_to_wasm_by_cap[cap].strict,roles);
      exactKeys(r.native_to_wasm_by_cap[cap].geometry,roles);
    }
    exactKeys(r.wasm_cap_geometry,roles);
    exactKeys(r.wasm_cap_timing,roles);
    byGenerator[r.generator]=Object.fromEntries(roles.map(role=>{
      const a=r.native_to_wasm_by_cap['12'],b=r.native_to_wasm_by_cap['20'];
      const l=geometry(a.geometry[role]),h=geometry(b.geometry[role]);
      checkStrict(a.strict[role],l);checkStrict(b.strict[role],h);
      assert.equal(a.strict[role].baseline_layers,b.strict[role].baseline_layers);
      const w=geometry(r.wasm_cap_geometry[role]);
      const t=r.wasm_cap_timing[role];
      assert.equal(t.causal_cap_verified,false);assert.equal(t.physical_flow_verified,false);
      assert.ok(Array.isArray(t.rows)&&t.rows.length===w.size);
      const seen=new Set();
      const timingStatuses=['feedrate-unknown','extrusion-response-differs','inconsistent-timing-witness','fixed-feedrate-consistent','changed-feedrate-similar-aggregate-time','higher-cap-shorter-nominal-time','higher-cap-longer-nominal-time'];
      for(const row of t.rows){
        assert.ok(w.has(row.z_mm)&&!seen.has(row.z_mm));seen.add(row.z_mm);
        const g=w.get(row.z_mm).status;
        if(g==='missing-or-added')assert.equal(row.status,g);
        else if(g!=='ordered-match')assert.equal(row.status,'geometry-or-order-changed');
        else {
          assert.ok(timingStatuses.includes(row.status));
          if(row.status!=='feedrate-unknown'){
            const e=row.positive_e_ratio,s=row.nominal_xy_time_ratio,q=row.aggregate_e_per_nominal_second_ratio;
            assert.ok([e,s,q].every(v=>Number.isFinite(v)&&v>0));
            assert.ok(Math.abs(Math.log(e)-Math.log(s)-Math.log(q))<=1e-8);
          }
        }
      }
      const summary={common_native_geometry_layers:0,closer_at_12:0,closer_at_20:0,same_geometry_class:0,unavailable:0,
        strict_comparable_at_12:a.strict[role].comparable,strict_comparable_at_20:b.strict[role].comparable,
        strict_e_within_tolerance_at_12:a.strict[role].within_0005,strict_e_within_tolerance_at_20:b.strict[role].within_0005};
      for(const z of new Set([...l.keys(),...h.keys(),...w.keys()])){
        const x=l.get(z),y=h.get(z),v=w.get(z);
        if(!x||!y||!v||[x,y,v].some(q=>q.status==='missing-or-added')){summary.unavailable++;continue;}
        assert.equal(x.baseline_strokes,y.baseline_strokes);
        assert.equal(x.candidate_strokes,v.baseline_strokes);
        assert.equal(y.candidate_strokes,v.candidate_strokes);
        // Equality is transitive at each nested geometry level.
        const i=statuses.indexOf(x.status),j=statuses.indexOf(y.status),k=statuses.indexOf(v.status);
        const ranks=[i,j,k].sort((a,b)=>a-b);
        assert.equal(ranks[0],ranks[1],'Contradictory three-way geometry witness');
        summary.common_native_geometry_layers++;
        summary[i>j?'closer_at_12':i<j?'closer_at_20':'same_geometry_class']++;
      }
      return [role,summary];
    }));
  }
  return {by_generator:byGenerator,metric:'ordinal quantized geometry classes only; not geometric distance',
    provenance_authenticated:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false};
}
function selfTest(){
  const geom=(status)=>({coordinate_quantization_mm:0.001,strict_parity_gate_unchanged:true,rows:[{z_mm:1,status,baseline_strokes:2,candidate_strokes:2}]});
  const strict=(match)=>({baseline_layers:1,candidate_layers:1,missing_or_added:0,geometry_or_order_changed:match?0:1,
    feedrate_unknown:0,feedrate_changed:0,comparable:match?1:0,within_0005:match?1:0,ratio_min:match?1:null,ratio_median:match?1:null,ratio_max:match?1:null});
  const all=f=>Object.fromEntries(roles.map(role=>[role,f()]));
  const record=generator=>({generator,source_stl_sha256:fixture,upstream_commit:upstream,wasm_sha256:'a'.repeat(64),js_sha256:'b'.repeat(64),
    native_serialized_config_run:51793825252,native_serialized_config_job:160121251097,native_role_reference_run:51679844856,native_role_reference_job:159752410139,
    native_serialized_variant:'Direct Drive Standard',variant_label_applied:false,requested_cap_mm3_s:[12,20],requested_flow_ratio:0.98,
    requested_filament_diameter_mm:1.75,requested_adaptive_volumetric_speed:false,active_filament_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false,
    native_to_wasm_by_cap:{'12':{strict:all(()=>strict(true)),geometry:all(()=>geom('ordered-match'))},
    '20':{strict:all(()=>strict(false)),geometry:all(()=>geom('order-or-direction-differs'))}},
    wasm_cap_geometry:all(()=>geom('order-or-direction-differs')),
    wasm_cap_timing:all(()=>({causal_cap_verified:false,physical_flow_verified:false,rows:[{z_mm:1,status:'geometry-or-order-changed'}]}))});
  const input=[record('classic'),record('arachne')];
  assert.equal(audit(input).by_generator.classic['outer wall'].closer_at_12,1);
  const bad=mutate=>{const copy=structuredClone(input);mutate(copy);assert.throws(()=>audit(copy));};
  bad(c=>c[1].wasm_sha256='c'.repeat(64));
  bad(c=>c[0].native_to_wasm_by_cap['12'].strict['outer wall'].comparable=0);
  bad(c=>c[0].wasm_cap_geometry['outer wall'].rows[0].status='ordered-match');
  bad(c=>c[0].wasm_cap_timing['outer wall'].rows[0].status='missing-or-added');
  bad(c=>c[0].native_to_wasm_by_cap['20'].geometry['outer wall'].rows.push({...c[0].native_to_wasm_by_cap['20'].geometry['outer wall'].rows[0]}));
  console.log('PASS: native-cap offline three-way geometry, strict-count, timing and identity refusal controls');
}
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--self-test')selfTest();
else if(args.length===1){
  assert.ok(statSync(args[0]).size<=4_000_000,'Input exceeds diagnostic budget');
  console.log(JSON.stringify(audit(JSON.parse(readFileSync(args[0],'utf8'))),null,2));
}else throw Error('Expected --self-test or RECORDS_JSON');
