// Offline comparison of native and WASM speed/fan factorial response summaries.
// Aggregate agreement is not layer-by-layer equality or evidence of identical settings.
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
const generators=['arachne','classic'];
const roles=['outer wall','inner wall','overhang wall'];
const arms=['s1-f1','s0-f1','s1-f0','s0-f0'];
const edges=['s1-f1__s0-f1','s1-f0__s0-f0','s1-f1__s1-f0','s0-f1__s0-f0'];
const fields=['enable_overhang_speed','enable_overhang_bridge_fan','overhang_1_4_speed','overhang_2_4_speed','overhang_3_4_speed','overhang_4_4_speed','slowdown_for_curled_perimeters','slow_down_for_layer_cooling','detect_overhang_wall','extra_perimeters_on_overhangs'];
const nativeNames={ordered:'ordered',segments:'segments',coverage:'coverage',different:'different','before-only':'missing','after-only':'missing'};
const wasmNames={'ordered-match':'ordered','order-or-direction-differs':'segments','segment-partition-differs-coverage-matches':'coverage','quantized-coverage-differs':'different','missing-or-added':'missing'};
const categories=['ordered','segments','coverage','different','missing'];
const keys=(o,expected)=>assert.deepEqual(Object.keys(o).sort(),[...expected].sort());
const count=v=>{assert.ok(Number.isSafeInteger(v)&&v>=0&&v<=10000,'Invalid count');return v;};
const fixture='fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402';
const upstream='40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19';
function normalize(row,names,isWasm){
  const counts=Object.fromEntries(categories.map(k=>[k,0]));
  for(const [k,v] of Object.entries(row.counts)){
    assert.ok(Object.hasOwn(names,k),'Unknown geometry class '+k);
    counts[names[k]]+=count(v);
  }
  const total=Object.values(counts).reduce((a,b)=>a+b,0);
  assert.ok(total>0&&total<=10000);
  let comparable,changed;
  if(isWasm){
    const s=row.strict;
    for(const k of ['baseline_layers','candidate_layers','missing_or_added','geometry_or_order_changed','feedrate_unknown','feedrate_changed','comparable','within_0005'])count(s[k]);
    assert.equal(s.baseline_layers+s.candidate_layers,2*total-counts.missing);
    assert.equal(s.missing_or_added,counts.missing);
    assert.equal(s.geometry_or_order_changed,counts.segments+counts.coverage+counts.different);
    assert.equal(s.feedrate_unknown+s.feedrate_changed+s.comparable,counts.ordered);
    assert.ok(s.within_0005<=s.comparable);
    comparable=s.feedrate_changed+s.comparable;changed=s.feedrate_changed;
  }else{
    comparable=count(row.ordered_feed_comparable);changed=count(row.ordered_feed_changed);
  }
  assert.ok(changed<=comparable&&comparable<=counts.ordered);
  let focus=null;
  if(row.focus_z_8_2!==null){
    const f=row.focus_z_8_2;
    if(!isWasm)assert.equal(f.z_mm,8.2);
    assert.ok(Object.hasOwn(names,f.geometry),'Unknown focus class');
    const geometry=names[f.geometry];
    assert.ok(counts[geometry]>0,'Focus class absent in counts');
    assert.ok([true,false,null].includes(f.feed_equal));
    if(geometry!=='ordered')assert.equal(f.feed_equal,null);
    if(f.feed_equal===true)assert.ok(comparable>changed);
    if(f.feed_equal===false)assert.ok(changed>0);
    const t=f.delta_nominal_xy_seconds;
    assert.ok(t===null||Number.isFinite(t));
    if(geometry==='missing')assert.equal(t,null);
    focus={geometry,feed_equal:f.feed_equal,delta_nominal_xy_seconds:t};
  }
  return {counts,total,comparable,changed,focus};
}
function snapshots(s){
  keys(s,arms);
  return Object.fromEntries(arms.map(arm=>{
    const w=s[arm];
    if(w.status==='missing-config-block')assert.equal(w.controls,null);
    else{
      keys(w.controls,fields);
      assert.ok(Object.values(w.controls).every(v=>['missing','matches-request','differs-from-request'].includes(v)));
      assert.equal(w.status,Object.values(w.controls).every(v=>v==='matches-request')?'serialized-controls-match':'serialized-controls-not-verified');
    }
    return [arm,w.status];
  }));
}
function closure(rows){
  const t=edges.map(e=>rows[e].focus?.delta_nominal_xy_seconds);
  if(!t.every(Number.isFinite))return null;
  const residual=t[0]+t[3]-t[2]-t[1];
  assert.ok(Math.abs(residual)<=1e-8,'Inconsistent factorial focus time differences');
  return residual;
}
function audit(native,wasm){
  assert.equal(native.run_id,51830642304);
  assert.equal(native.job_id,160238493904);
  assert.equal(native.commit,'da23b8bfecb26f060a9712f19d36743dc1561ffd');
  for(const rows of [native.records,wasm]){
    assert.ok(Array.isArray(rows)&&rows.length===2);
    assert.deepEqual(rows.map(r=>r.generator).sort(),generators);
  }
  const by_generator={};
  for(const generator of generators){
    const n=native.records.find(r=>r.generator===generator),w=wasm.find(r=>r.generator===generator);
    assert.equal(n.serialized_controls_verified,true);
    for(const k of ['active_slot_verified','native_wasm_equal_inputs','native_desktop_parity','printer_ready'])assert.equal(n[k],false);
    for(const k of ['active_slot_verified','effective_config_identity_verified','native_desktop_parity','printer_ready'])assert.equal(w[k],false);
    assert.equal(w.source_stl_sha256,fixture);assert.equal(w.upstream_commit,upstream);
    assert.equal(w.native_reference_run,native.run_id);
    for(const k of ['wasm_sha256','js_sha256']){
      assert.match(w[k],/^[a-f0-9]{64}$/);assert.equal(w[k],wasm[0][k]);
    }
    const serialized=snapshots(w.serialized_witnesses);
    for(const v of [n,w]){
      keys(v.comparisons,edges);
      for(const edge of edges)keys(v.comparisons[edge],roles);
    }
    const by_role={};
    for(const role of roles){
      const left={},right={},comparison={};
      for(const edge of edges){
        const a=left[edge]=normalize(n.comparisons[edge][role],nativeNames,false);
        const b=right[edge]=normalize(w.comparisons[edge][role],wasmNames,true);
        const af=a.focus,bf=b.focus;
        const time=af&&bf&&Number.isFinite(af.delta_nominal_xy_seconds)&&Number.isFinite(bf.delta_nominal_xy_seconds);
        comparison[edge]={
          native:a,wasm:b,
          geometry_histogram_equal:categories.every(k=>a.counts[k]===b.counts[k]),
          focus_geometry_class_equal:af&&bf?af.geometry===bf.geometry:null,
          focus_feed_equality_agrees:af?.feed_equal!=null&&bf?.feed_equal!=null?af.feed_equal===bf.feed_equal:null,
          focus_time_effect_difference_seconds:time?bf.delta_nominal_xy_seconds-af.delta_nominal_xy_seconds:null
        };
      }
      by_role[role]={edges:comparison,native_time_closure_residual:closure(left),wasm_time_closure_residual:closure(right)};
    }
    by_generator[generator]={serialized,all_serialized_controls_match:Object.values(serialized).every(s=>s==='serialized-controls-match'),by_role};
  }
  return {by_generator,comparison_scope:'aggregate geometry counts and focus-layer responses only; not cross-engine path equality',
    provenance_authenticated:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false};
}
function selfTest(native){
  // Translate saved native summary into a fabricated WASM-shaped record.
  // This tests schema normalization, not WASM behavior.
  const reverse={ordered:'ordered-match',segments:'order-or-direction-differs',coverage:'segment-partition-differs-coverage-matches',different:'quantized-coverage-differs'};
  const wasm=native.records.map(n=>{
    const comparisons=Object.fromEntries(edges.map(e=>[e,Object.fromEntries(roles.map(role=>{
      const a=n.comparisons[e][role],total=Object.values(a.counts).reduce((x,y)=>x+y,0);
      const ordered=a.counts.ordered??0,changed=a.ordered_feed_changed,comparable=a.ordered_feed_comparable-changed;
      return [role,{counts:Object.fromEntries(Object.entries(a.counts).map(([k,v])=>[reverse[k],v])),
        strict:{baseline_layers:total,candidate_layers:total,missing_or_added:0,geometry_or_order_changed:total-ordered,feedrate_unknown:ordered-a.ordered_feed_comparable,feedrate_changed:changed,comparable,within_0005:comparable},
        focus_z_8_2:{...a.focus_z_8_2,geometry:reverse[a.focus_z_8_2.geometry]}}];
    }))]));
    return {generator:n.generator,source_stl_sha256:fixture,upstream_commit:upstream,wasm_sha256:'a'.repeat(64),js_sha256:'b'.repeat(64),native_reference_run:native.run_id,
      active_slot_verified:false,effective_config_identity_verified:false,native_desktop_parity:false,printer_ready:false,comparisons,
      serialized_witnesses:Object.fromEntries(arms.map(a=>[a,{status:'serialized-controls-match',controls:Object.fromEntries(fields.map(k=>[k,'matches-request']))}]))};
  });
  const out=audit(native,wasm);
  for(const g of generators)for(const role of roles)for(const e of edges){
    const row=out.by_generator[g].by_role[role].edges[e];
    assert.equal(row.geometry_histogram_equal,true);assert.equal(row.focus_geometry_class_equal,true);
    assert.equal(row.focus_time_effect_difference_seconds,0);
  }
  assert.equal(out.native_desktop_parity,false);
  const partial=structuredClone(wasm);
  partial[0].serialized_witnesses['s1-f1']={status:'missing-config-block',controls:null};
  partial[0].comparisons[edges[0]]['outer wall'].focus_z_8_2.delta_nominal_xy_seconds=null;
  const p=audit(native,partial).by_generator[partial[0].generator];
  assert.equal(p.all_serialized_controls_match,false);
  assert.equal(p.by_role['outer wall'].wasm_time_closure_residual,null);
  assert.equal(p.by_role['outer wall'].edges[edges[0]].focus_time_effect_difference_seconds,null);
  const bad=mutate=>{const copy=structuredClone(wasm);mutate(copy);assert.throws(()=>audit(native,copy));};
  bad(c=>c[0].wasm_sha256='c'.repeat(64));
  bad(c=>c[0].comparisons[edges[0]]['outer wall'].strict.comparable++);
  bad(c=>c[0].comparisons[edges[0]]['outer wall'].focus_z_8_2.delta_nominal_xy_seconds+=1);
  bad(c=>c[0].serialized_witnesses['s1-f1'].controls.enable_overhang_speed='missing');
  bad(c=>c[0].native_desktop_parity=true);
  console.log('PASS: speed/fan response normalization, timing closure, uncertainty and fail-closed controls (synthetic WASM record)');
}
const read=p=>{assert.ok(statSync(p).size<=4_000_000,'Input exceeds diagnostic budget');return JSON.parse(readFileSync(p,'utf8'));};
const [a,b,...rest]=process.argv.slice(2);
assert.ok(a&&b&&rest.length===0,'Expected --self-test NATIVE_JSON or NATIVE_JSON WASM_RECORDS_JSON');
if(a==='--self-test')selfTest(read(b));
else console.log(JSON.stringify(audit(read(a),read(b)),null,2));
