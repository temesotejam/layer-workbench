import {parseGcodeToolpaths,isPlanarLayerSegment} from './gcode-preview-parser.mjs';
// CI-only independent bounded orthogonal concave prism witness.
// No runtime admission, general mesh repair, native slice or printing claim.
export function createConcaveLSectionWitness(facets) {
  // Independent, CI-only orthogonal L prism. No runtime or archive admission.
  const eps=1e-7,fail=()=>{throw new Error('Unsupported bounded concave L prism');};
  const key=p=>JSON.stringify(p), cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  if(!Array.isArray(facets)||facets.length!==20||!Array.from(facets).every(f=>Array.isArray(f)&&f.length===3&&Array.from(f).every(p=>Array.isArray(p)&&p.length===3&&Array.from(p).every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))))fail();
  const points=[...new Map(facets.flat().map(p=>[key(p),p.slice()])).values()];
  const axes=[0,1,2].map(i=>[...new Set(points.map(p=>p[i]))].sort((a,b)=>a-b));
  const [xs,ys,zs]=axes;
  if(points.length!==12||xs.length!==3||ys.length!==3||zs.length!==2||
     axes.some(a=>a.some((v,i)=>i&&v-a[i-1]<0.01)))fail();
  const [lo,hi]=zs;
  const lower=new Set(points.filter(p=>p[2]===lo).map(p=>key(p.slice(0,2))));
  const upper=new Set(points.filter(p=>p[2]===hi).map(p=>key(p.slice(0,2))));
  if(lower.size!==6||upper.size!==6||[...lower].some(k=>!upper.has(k)))fail();
  // The missing outer corner determines the notch orientation. Build the
  // expected boundary from its three occupied grid rectangles, not a hull.
  const missing=[[0,0],[0,2],[2,0],[2,2]].filter(([i,j])=>!lower.has(key([xs[i],ys[j]])));
  if(missing.length!==1)fail();
  const [mi,mj]=missing[0], ix=i=>xs[mi===2?i:2-i],iy=j=>ys[mj===2?j:2-j];
  const ring=[[0,0],[2,0],[2,1],[1,1],[1,2],[0,2]].map(([i,j])=>[ix(i),iy(j)]);
  if((mi===2)!==(mj===2))ring.reverse();
  if(ring.some(p=>!lower.has(key(p))))fail();
  const area=(xs[2]-xs[0])*(ys[2]-ys[0])-Math.abs(ix(2)-ix(1))*Math.abs(iy(2)-iy(1));
  const onSegment=(p,a,b)=>Math.abs(cross(a,b,p))<=eps&&p.every((v,i)=>v>=Math.min(a[i],b[i])-eps&&v<=Math.max(a[i],b[i])+eps);
  const contains=p=>{
    if(!Array.isArray(p)||p.length!==2||!Array.from(p).every(Number.isFinite))return false;
    if(ring.some((a,i)=>onSegment(p,a,ring[(i+1)%6])))return true;
    let inside=false;
    for(let i=0,j=5;i<6;j=i++){
      const a=ring[i],b=ring[j];
      if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
    }
    return inside;
  };
  const containsStroke=(a,b)=>{
    if(!contains(a)||!contains(b))return false;
    const t=[0,1];
    // Split at every grid line; each open interval belongs to one cell or
    // boundary. Endpoint-only containment would accept a notch-crossing chord.
    for(const [i,values] of [[0,xs],[1,ys]])if(b[i]!==a[i])for(const v of values){
      const u=(v-a[i])/(b[i]-a[i]);if(u>0&&u<1)t.push(u);
    }
    t.sort((u,v)=>u-v);
    return t.slice(1).every((v,i)=>{const u=(t[i]+v)/2;return contains(a.map((x,j)=>x+u*(b[j]-x)));});
  };
  const edges=new Map(),faces=new Set(),sides=Array(6).fill(0),capArea=[0,0],capCount=[0,0];
  for(const f of facets){
    const ids=f.map(key),fk=ids.slice().sort().join('|');
    if(new Set(ids).size!==3||faces.has(fk))fail();faces.add(fk);
    for(let i=0;i<3;i++){
      const a=ids[i],b=ids[(i+1)%3],k=[a,b].sort().join('|'),e=edges.get(k)??[0,0];
      e[0]++;e[1]+=a<b?1:-1;edges.set(k,e);
    }
    const xy=f.map(p=>p.slice(0,2)), signed=cross(...xy);
    if(f.every(p=>p[2]===f[0][2])){
      const j=f[0][2]===lo?0:1;
      if((j===0?-signed:signed)<=eps||xy.some((a,i)=>!containsStroke(a,xy[(i+1)%3])))fail();
      capArea[j]+=Math.abs(signed)/2;capCount[j]++;
    }else{
      const j=ring.findIndex((a,i)=>xy.every(p=>key(p)===key(a)||key(p)===key(ring[(i+1)%6])));
      if(j<0||new Set(xy.map(key)).size!==2)fail();
      const [a,b,c]=f,u=b.map((x,i)=>x-a[i]),v=c.map((x,i)=>x-a[i]);
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2]];
      const p=ring[j],q=ring[(j+1)%6];
      if(n[0]*(q[1]-p[1])-n[1]*(q[0]-p[0])<=eps)fail();
      sides[j]++;
    }
  }
  if([...edges.values()].some(([count,balance])=>count!==2||balance!==0)||
     sides.some(n=>n!==2)||capCount.some(n=>n!==4)||capArea.some(a=>Math.abs(a-area)>eps))fail();
  return Object.freeze({
    zBoundsMm:Object.freeze([lo,hi]),
    sectionAt(z){
      if(!Number.isFinite(z))throw new Error('Invalid section height');
      if(z<lo||z>hi)return null;
      return {polygon:ring.map(p=>p.slice()),areaMm2:area};
    },
    containsStroke(z,a,b){return Number.isFinite(z)&&z>=lo&&z<=hi&&containsStroke(a,b);}
  });
}


// CI-only constant-section, disjoint L prisms on a fixed 0.2 mm layer grid.
// Test parsed planar deposition centerlines from Z=1 mm onward; first-layer
// adhesion and full native G-code/firmware/print equivalence are not asserted.
export function inspectConcaveLInteriorDeposition(gcode,facetGroups) {
  return inspectBoundedLInteriorDeposition(gcode,facetGroups,createConcaveLSectionWitness);
}

// Separate CI-only entry point; the orthogonal gate above remains strict.
export function inspectRotatedConcaveLInteriorDeposition(gcode,facetGroups) {
  return inspectBoundedLInteriorDeposition(gcode,facetGroups,createRotatedConcaveLSectionWitness);
}

// CI-only rectangular hole deposition centerlines; not bead-width or print safety.
export function inspectRectangularHoleInteriorDeposition(gcode,facetGroups) {
  return inspectBoundedLInteriorDeposition(gcode,facetGroups,createRectangularHoleSectionWitness,'rectangular hole');
}

// CI-only sampled inner-edge coverage, not a bead-width or perimeter topology proof.
export function inspectRectangularHoleWallDeposition(gcode,facetGroups) {
  return inspectBoundedLInteriorDeposition(gcode,facetGroups,createRectangularHoleSectionWitness,'rectangular hole',true);
}

// Separate CI-only oblique hole gate; old orthogonal entry points remain strict.
export function inspectRotatedRectangularHoleWallDeposition(gcode,facetGroups) {
  return inspectBoundedLInteriorDeposition(gcode,facetGroups,createRotatedRectangularHoleSectionWitness,'rotated rectangular hole',true);
}

// Measure union of projected intervals from parallel deposition strokes on
// the material side, at most 1 mm from each inner edge. Repeated passes
// cannot inflate coverage. Require 90% on every edge at every sample.
function innerEdgeCoverage(hole,segments,parallelTolerance=1e-5) {
  return hole.map((a,i)=>{
    const b=hole[(i+1)%hole.length],axis=a[0]===b[0]?1:0,normal=1-axis;
    const lo=Math.min(a[axis],b[axis]),hi=Math.max(a[axis],b[axis]);
    // Hole ring is clockwise: material is on the left of its directed edge.
    const sign=(axis===0?1:-1)*Math.sign(b[axis]-a[axis]);
    const intervals=[];
    for(const p of segments){
      const u=[p.x1,p.y1],v=[p.x2,p.y2];
      const d1=sign*(u[normal]-a[normal]),d2=sign*(v[normal]-a[normal]);
      if(d1<0||d2<0||d1>1||d2>1||Math.abs(d1-d2)>parallelTolerance)continue;
      const start=Math.max(lo,Math.min(u[axis],v[axis])),end=Math.min(hi,Math.max(u[axis],v[axis]));
      if(end>start)intervals.push([start,end]);
    }
    intervals.sort((a,b)=>a[0]-b[0]);
    let covered=0,end=lo;
    for(const [a,b] of intervals){covered+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
    return covered/(hi-lo);
  });
}

function inspectBoundedLInteriorDeposition(gcode,facetGroups,createWitness,kind='concave',checkInnerEdges=false) {
  if(!Array.isArray(facetGroups)||facetGroups.length!==2)
    throw new Error('Expected two '+(kind==='concave'?'concave L':kind)+' fixture groups');
  const regions=facetGroups.map(createWitness);
  if(regions.some(r=>r.zBoundsMm[0]!==0||r.zBoundsMm[1]<10||r.zBoundsMm[1]>20||
      Math.abs(r.zBoundsMm[1]/0.2-Math.round(r.zBoundsMm[1]/0.2))>1e-7))
    throw new Error('Unsupported '+kind+' fixed-layer height');
  const boxes=regions.map(r=>{
    const p=r.sectionAt(0).polygon,x=p.map(v=>v[0]),y=p.map(v=>v[1]);
    return [Math.min(...x),Math.max(...x),Math.min(...y),Math.max(...y)];
  });
  const [a,b]=boxes;
  if(Math.max(b[0]-a[1],a[0]-b[1],b[2]-a[3],a[2]-b[3])<10)
    throw new Error('Expected separated '+kind+' fixture footprints');
  const parsed=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:300_000});
  const levels=regions.map(()=>new Map()),samples=regions.map(()=>[]);
  const sampleZ=[2,6,10];
  for(const layer of parsed.layers){
    if(layer.z<1)continue;
    const segments=layer.segments.filter(p=>p.extrusion&&isPlanarLayerSegment(p,layer.z));
    if(!segments.length)continue;
    if(Math.abs(layer.z/0.2-Math.round(layer.z/0.2))>0.005)
      throw new Error('Unexpected '+kind+' fixed-layer height');
    const sample=sampleZ.some(z=>Math.abs(z-layer.z)<0.002);
    const extents=regions.map(()=>[Infinity,-Infinity,Infinity,-Infinity]);
    const sampledSegments=checkInnerEdges&&sample?regions.map(()=>[]):null;
    for(const p of segments){
      const matches=regions.map((r,i)=>r.containsStroke(layer.z-0.1,[p.x1,p.y1],[p.x2,p.y2])?i:-1)
        .filter(i=>i>=0);
      if(matches.length!==1)
        throw new Error('Unexpected '+kind+' interior deposition at print Z '+layer.z);
      const i=matches[0],m=levels[i];
      m.set(layer.z,(m.get(layer.z)??0)+1);
      if(sample){
        if(sampledSegments)sampledSegments[i].push(p);
        const e=extents[i];
        e[0]=Math.min(e[0],p.x1,p.x2);e[1]=Math.max(e[1],p.x1,p.x2);
        e[2]=Math.min(e[2],p.y1,p.y2);e[3]=Math.max(e[3],p.y1,p.y2);
      }
    }
    if(sample)for(const [i,e] of extents.entries()){
      if(e.some((v,j)=>!Number.isFinite(v)||Math.abs(v-boxes[i][j])>1))
        throw new Error((kind==='concave'?'Concave':kind)+' deposition extent mismatch at print Z '+layer.z);
      const record={zMm:layer.z,xySpanMm:[e[1]-e[0],e[3]-e[2]]};
      if(sampledSegments){
        const hole=regions[i].sectionAt(layer.z-0.1).holes[0];
        const coverage=regions[i].localInnerEdgeCoverage?.(layer.z-0.1,sampledSegments[i])??innerEdgeCoverage(hole,sampledSegments[i]);
        if(coverage.some(v=>v<0.9-1e-8))
          throw new Error('Rectangular hole inner edge coverage mismatch at print Z '+layer.z+' group '+i+' ratios '+JSON.stringify(coverage));
        record.innerEdgeCoverage=coverage;
      }
      samples[i].push(record);
    }
  }
  return levels.map((m,i)=>{
    const z=[...m.keys()].sort((a,b)=>a-b),height=regions[i].zBoundsMm[1];
    const gap=z.reduce((g,v,j)=>j?Math.max(g,v-z[j-1]):g,0);
    if(z.length!==Math.round(height/0.2)-4||Math.abs(z[0]-1)>0.002||
       Math.abs(z.at(-1)-height)>0.002||gap>0.202)
      throw new Error((kind==='concave'?'Concave':kind)+' height or layer continuity mismatch: '+i);
    if(samples[i].length!==sampleZ.length)
      throw new Error('Missing '+kind+' deposition extent sample');
    return {layers:z.length,zBoundsMm:[z[0],z.at(-1)],maxGapMm:gap,
      segments:[...m.values()].reduce((a,b)=>a+b,0),extentSamples:samples[i]};
  });
}

// Separate CI-only witness for upright L prisms with an arbitrary common
// in-plane rotation. Resolve a rigid local frame from an actual side edge,
// never from a hull or the native toolpaths. The strict orthogonal witness
// still validates topology and containment after numerical canonicalization.
export function createRotatedConcaveLSectionWitness(facets) {
  return createRotatedUprightWitness(facets,20,3,createConcaveLSectionWitness,'concave L');
}

export function createRotatedRectangularHoleSectionWitness(facets) {
  return createRotatedUprightWitness(facets,32,4,createRectangularHoleSectionWitness,'rectangular hole');
}

function createRotatedUprightWitness(facets,facetCount,axisCount,createWitness,kind) {
  const fail=()=>{throw new Error('Unsupported bounded rotated '+kind+' prism');};
  if(!Array.isArray(facets)||facets.length!==facetCount||!Array.from(facets).every(f=>
    Array.isArray(f)&&f.length===3&&Array.from(f).every(p=>
      Array.isArray(p)&&p.length===3&&Array.from(p).every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))))fail();
  const side=facets.find(f=>f.some(p=>p[2]!==f[0][2]));
  if(!side)fail();
  const pair=side.filter((p,i)=>side.some((q,j)=>i!==j&&p[2]===q[2]));
  if(pair.length!==2)fail();
  const [a,b]=pair,dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  if(len<0.01)fail();
  const ox=a[0],oy=a[1],c=dx/len,s=dy/len;
  const local=([x,y])=>[c*(x-ox)+s*(y-oy),-s*(x-ox)+c*(y-oy)];
  const world=([u,v])=>[ox+c*u-s*v,oy+s*u+c*v];
  const projected=facets.map(f=>f.map(p=>[...local(p),p[2]]));
  // Only collapse round-off within 1e-8 mm. A skewed/twisted mesh must
  // not be projected onto a different, valid L merely to pass the oracle.
  const axes=[0,1].map(i=>{
    const values=projected.flat().map(p=>p[i]).sort((a,b)=>a-b),unique=[];
    for(const v of values)if(!unique.length||v-unique.at(-1)>1e-8)unique.push(v);
    if(unique.length!==axisCount)fail();
    return unique;
  });
  const snap=(v,i)=>{
    const found=axes[i].find(x=>Math.abs(x-v)<=1e-8);
    if(found===undefined)fail();
    return found;
  };
  let witness;
  try{
    witness=createWitness(projected.map(f=>f.map(([u,v,z])=>[snap(u,0),snap(v,1),z])));
  }catch{fail();}
  const point=p=>Array.isArray(p)&&p.length===2&&Array.from(p).every(Number.isFinite);
  // Only the hole gate needs endpoint round-off correction for its exact
  // axis-aligned containment test. Do not broaden the existing L gate.
  const localStroke=p=>local(p).map((v,i)=>kind==='rectangular hole'?
    (axes[i].find(x=>Math.abs(x-v)<=1e-8)??v):v);
  return Object.freeze({
    zBoundsMm:witness.zBoundsMm,
    sectionAt(z){
      const section=witness.sectionAt(z);
      return section&&{polygon:section.polygon.map(world),areaMm2:section.areaMm2,
        ...(section.holes?{holes:section.holes.map(r=>r.map(world))}:{})};
    },
    containsStroke(z,a,b){return point(a)&&point(b)&&witness.containsStroke(z,localStroke(a),localStroke(b));},
    ...(kind==='rectangular hole'?{localInnerEdgeCoverage(z,segments){
      const hole=witness.sectionAt(z).holes[0];
      return innerEdgeCoverage(hole,segments.map(p=>{
        const [x1,y1]=localStroke([p.x1,p.y1]),[x2,y2]=localStroke([p.x2,p.y2]);
        return {x1,y1,x2,y2};
      // GCodeWriter.hpp at pinned v2.5.0 emits XYZ to 3 decimals (4 in
      // high precision). Two rounded endpoints can differ along the local
      // normal by at most sqrt(2)*0.001 mm. Only relax parallelism, not
      // material-side distance, hole containment or the 90% union gate.
      }),Math.SQRT2*0.001+1e-8);
    }}:{})
  });
}


// CI-only independent witness for an upright rectangular prism with one
// strictly interior rectangular through-hole. Only the four corresponding
// cap strips and eight wall quads (either diagonal) are admitted. This is
// deliberately not a general polygon/mesh repair or runtime admission path.
export function createRectangularHoleSectionWitness(facets) {
  const fail=()=>{throw new Error('Unsupported bounded rectangular hole prism');};
  if(!Array.isArray(facets)||facets.length!==32||!Array.from(facets).every(f=>
    Array.isArray(f)&&f.length===3&&Array.from(f).every(p=>
      Array.isArray(p)&&p.length===3&&Array.from(p).every(v=>Number.isFinite(v)&&Math.abs(v)<=1000))))fail();
  const axes=[0,1,2].map(i=>[...new Set(facets.flat().map(p=>p[i]))].sort((a,b)=>a-b));
  const [xs,ys,zs]=axes;
  if(xs.length!==4||ys.length!==4||zs.length!==2||
      axes.some(a=>a.some((v,i)=>i&&v-a[i-1]<0.01)))fail();
  const rectangle=(x0,x1,y0,y1)=>[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  const outer=rectangle(xs[0],xs[3],ys[0],ys[3]),inner=rectangle(xs[1],xs[2],ys[1],ys[2]);
  const [lo,hi]=zs;
  const at=(ring,i,z)=>[...ring[i],z];
  const quads=[];
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    const cap=z=>[at(outer,i,z),at(outer,j,z),at(inner,j,z),at(inner,i,z)];
    quads.push(cap(hi),cap(lo).reverse(),
      [at(outer,i,lo),at(outer,j,lo),at(outer,j,hi),at(outer,i,hi)],
      [at(inner,j,lo),at(inner,i,lo),at(inner,i,hi),at(inner,j,hi)]);
  }
  // Cyclic permutations retain winding; reversal does not. Require exactly
  // one complete triangulation of each strip, not just total area or counts.
  const faceKey=f=>[0,1,2].map(i=>JSON.stringify([f[i],f[(i+1)%3],f[(i+2)%3]])).sort()[0];
  const faces=new Set(facets.map(faceKey));
  if(faces.size!==32)fail();
  for(const [a,b,c,d] of quads){
    const choices=[[[a,b,c],[a,c,d]],[[a,b,d],[b,c,d]]].map(pair=>pair.map(faceKey));
    const matches=choices.filter(pair=>pair.every(k=>faces.has(k)));
    if(matches.length!==1)fail();
    for(const k of matches[0])faces.delete(k);
  }
  if(faces.size)fail();
  const inside=p=>p[0]>=xs[0]&&p[0]<=xs[3]&&p[1]>=ys[0]&&p[1]<=ys[3]&&
    !(p[0]>xs[1]&&p[0]<xs[2]&&p[1]>ys[1]&&p[1]<ys[2]);
  const point=p=>Array.isArray(p)&&p.length===2&&Array.from(p).every(Number.isFinite);
  const inHeight=z=>Number.isFinite(z)&&z>=lo&&z<=hi;
  const area=(xs[3]-xs[0])*(ys[3]-ys[0])-(xs[2]-xs[1])*(ys[2]-ys[1]);
  return Object.freeze({
    zBoundsMm:Object.freeze([lo,hi]),
    sectionAt(z){
      if(!Number.isFinite(z))throw new Error('Invalid section height');
      if(!inHeight(z))return null;
      return {polygon:outer.map(p=>p.slice()),holes:[inner.slice().reverse().map(p=>p.slice())],areaMm2:area};
    },
    containsStroke(z,a,b){
      if(!inHeight(z)||!point(a)||!point(b)||!inside(a)||!inside(b))return false;
      // Intersect the parameter interval with the open hole on both axes.
      // A nonempty intersection rejects the entire chord even if its endpoints
      // lie in material. Touching the hole boundary alone is permitted.
      let start=0,end=1;
      for(let i=0;i<2;i++){
        const axis=axes[i],delta=b[i]-a[i];
        if(delta===0){
          if(a[i]<=axis[1]||a[i]>=axis[2])return true;
          continue;
        }
        const t1=(axis[1]-a[i])/delta,t2=(axis[2]-a[i])/delta;
        start=Math.max(start,Math.min(t1,t2));end=Math.min(end,Math.max(t1,t2));
        if(start>=end)return true;
      }
      return false;
    }
  });
}
