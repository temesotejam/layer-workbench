// Shared native/isolated-Chrome shelf diagnostics. Not print approval.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {parseGcodeToolpaths} from './gcode-preview-parser.mjs';

export function witness(code){
  const parsed=parseGcodeToolpaths(code);
  assert.equal(parsed.skippedMalformedMotion,0);
  assert.equal(parsed.skippedArcs,0);
  return Object.fromEntries(['outer wall','inner wall','overhang wall'].map(role=>{
    const hash=createHash('sha256');
    let strokes=0,total=0;
    for(const layer of parsed.layers)for(const s of layer.segments){
      if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
      assert.equal(s.sourceMotion,'G1');
      assert.ok([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2,s.commandedPositiveEMm].every(Number.isFinite));
      assert.ok(s.commandedPositiveEMm>0);
      const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
      if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
      total+=len;strokes++;
      hash.update(JSON.stringify([s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000)))+'\n');
    }
    return [role,{strokes,xy_mm:Number(total.toFixed(6)),ordered_xyz_001mm_sha256:hash.digest('hex')}];
  }));
}
// Diagnostic only: subdivision-invariant coverage of exactly collinear
// quantized segments. Not a tolerance-based or extrusion/sequence match.
export function collinearCoverageRows(rows){
  // Exact integer-micrometre XYZ lattice. The canonical primitive direction,
  // line moment (p x d) and projected interval (p dot d) identify a 3D line
  // without floating-point slopes, and preserve repeated/overlapping passes.
  const abs=x=>x<0n?-x:x;
  const gcd=(a,b)=>{a=abs(a);b=abs(b);while(b){[a,b]=[b,a%b];}return a;};
  const lines=new Map(),points=new Map();
  for(const row of rows){
    if(row.length!==6||!row.every(Number.isSafeInteger))throw Error('Unsafe quantized coverage coordinate');
    const p=row.slice(0,3).map(BigInt),q=row.slice(3).map(BigInt);
    let d=q.map((x,i)=>x-p[i]);
    const g=d.reduce(gcd,0n);
    if(g===0n){
      // A nonzero physical stroke may collapse during quantization.
      // Keep the point multiplicity instead of silently dropping it.
      const key=p.join(',');
      points.set(key,(points.get(key)??0)+1);
      continue;
    }
    d=d.map(x=>x/g);
    if(d.find(x=>x!==0n)<0n)d=d.map(x=>-x);
    const moment=[p[1]*d[2]-p[2]*d[1],p[2]*d[0]-p[0]*d[2],p[0]*d[1]-p[1]*d[0]];
    const key=[...d,...moment].join(',');
    const project=a=>a.reduce((sum,x,i)=>sum+x*d[i],0n);
    let lo=project(p),hi=project(q);
    if(lo>hi)[lo,hi]=[hi,lo];
    if(!lines.has(key))lines.set(key,new Map());
    const events=lines.get(key);
    events.set(lo,(events.get(lo)??0)+1);
    events.set(hi,(events.get(hi)??0)-1);
  }
  const result=[];
  for(const key of [...lines.keys()].sort()){
    const events=[...lines.get(key)].filter(([,n])=>n!==0).sort(([a],[b])=>a<b?-1:a>b?1:0);
    let count=0,previous=null;
    for(const [at,delta] of events){
      if(count>0)result.push(['line',key,String(previous),String(at),count]);
      count+=delta;
      if(count<0)throw Error('Invalid coverage multiplicity');
      previous=at;
    }
    if(count!==0)throw Error('Unbalanced coverage intervals');
  }
  for(const key of [...points.keys()].sort())result.push(['point',key,points.get(key)]);
  return result;
}
// Native-side layer witnesses for future exact-pinned WASM replay. Preserve
// segment multiplicity: an undirected hash removes only direction and order,
// NOT subdivision, overlaps, extrusion amount, or geometric tolerance.
export function layerWitness(code){
  const aggregate=witness(code),parsed=parseGcodeToolpaths(code);
  const roles=Object.fromEntries(Object.keys(aggregate).map(role=>[role,[]]));
  const digest=rows=>createHash('sha256').update(rows.map(v=>JSON.stringify(v)+'\n').join('')).digest('hex');
  for(const [role,layers] of Object.entries(roles)){
    let count=0,total=0;
    const all=[];
    for(const layer of parsed.layers){
      const ordered=[],orderedE=[],orderedF=[];
      let length=0,positiveE=0,nominalSeconds=0,knownFeedrateStrokes=0;
      for(const s of layer.segments){
        if(s.feature!==role||!s.extrusion||layer.z<=0.25)continue;
        const len=Math.hypot(s.x2-s.x1,s.y2-s.y1);
        if(len<=0.001||Math.abs(s.z2-s.z1)>0.0005)continue;
        const xyz=[s.x1,s.y1,s.z1,s.x2,s.y2,s.z2].map(v=>Math.round(v*1000));
        ordered.push(xyz);
        length+=len;
        assert.ok(Number.isFinite(s.commandedPositiveEMm)&&s.commandedPositiveEMm>0);
        positiveE+=s.commandedPositiveEMm;
        // Keep command distribution, not merely the aggregate. Use parser
        // values rounded to 9 E-axis and 6 feedrate decimal places.
        orderedE.push(Number(s.commandedPositiveEMm.toFixed(9)));
        const knownF=Number.isFinite(s.feedrateMmMin)&&s.feedrateMmMin>0;
        orderedF.push(knownF?Number(s.feedrateMmMin.toFixed(6)):null);
        // Command witness only: no acceleration, dwell, travel or physical extrusion inference.
        if(knownF){
          nominalSeconds+=60*len/s.feedrateMmMin;
          knownFeedrateStrokes++;
        }
      }
      if(!ordered.length)continue;
      const undirected=ordered.map(xyz=>{
        const a=xyz.slice(0,3),b=xyz.slice(3);
        return JSON.stringify(a)<=JSON.stringify(b)?xyz:[...b,...a];
      }).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);
      all.push(...ordered);
      count+=ordered.length;total+=length;
      assert.ok(Number.isFinite(positiveE)&&Number.isFinite(nominalSeconds));
      layers.push({z_mm:layer.z,strokes:ordered.length,xy_mm:Number(length.toFixed(6)),
        // Sum of parser-reported positive E-axis commands on these selected strokes,
        // not deposited volume or a physical filament-length claim for arbitrary dialects.
        positive_e_axis_sum:Number(positiveE.toFixed(9)),
        known_feedrate_strokes:knownFeedrateStrokes,
        nominal_xy_seconds:knownFeedrateStrokes===ordered.length?Number(nominalSeconds.toFixed(9)):null,
        ordered_xyz_001mm_sha256:digest(ordered),
        ordered_positive_e_1e9_sha256:digest(orderedE),
        // A partial or unknown feedrate sequence is not a comparable witness.
        ordered_feedrate_1e6_sha256:knownFeedrateStrokes===ordered.length?digest(orderedF):null,
        undirected_segment_multiset_001mm_sha256:digest(undirected),
        collinear_coverage_multiset_001mm_sha256:digest(collinearCoverageRows(ordered))});
    }
    assert.equal(count,aggregate[role].strokes);
    assert.equal(Number(total.toFixed(6)),aggregate[role].xy_mm);
    assert.equal(digest(all),aggregate[role].ordered_xyz_001mm_sha256);
  }
  return roles;
}
