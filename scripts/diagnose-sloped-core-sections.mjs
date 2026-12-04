import {createConcaveLSectionWitness,createRotatedConcaveLSectionWitness,createRectangularHoleSectionWitness,createRotatedRectangularHoleSectionWitness} from './diagnose-concave-core-sections.mjs';
import {insideSyntheticPolygon} from './synthetic-3mf-pose.mjs';
import {parseGcodeToolpaths,isPlanarLayerSegment} from './gcode-preview-parser.mjs';
// CI-only independent section witness for small convex two-level synthetic
// Core meshes. Not an archive gate, mesh repair, general contour slicer,
// Orca layer-Z convention, G-code equivalence or print-safety assertion.
const EPS=1e-7;
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const cross3=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross2=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const fail=()=>{throw new Error('Unsupported bounded convex section mesh');};
const point=p=>Array.isArray(p)&&p.length===3&&Array.from(p).every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1000);

function hull(points) {
  const ordered=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const unique=[];
  for(const p of ordered)if(!unique.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<=EPS))unique.push(p);
  const half=ps=>{
    const h=[];
    for(const p of ps){
      while(h.length>=2&&cross2(h.at(-2),h.at(-1),p)<=EPS)h.pop();
      h.push(p);
    }
    return h;
  };
  const polygon=half(unique).slice(0,-1).concat(half(unique.slice().reverse()).slice(0,-1));
  if(polygon.length<3)fail();
  return polygon;
}

// Keep the existing runtime-facing two-level witness strict. The broader
// variant is exported only for the CI-owned multilevel geometry experiment.
export function createConvexSectionWitness(facets) {
  return createSectionWitness(facets,2,2);
}

export function createMultiLevelConvexSectionWitness(facets) {
  return createSectionWitness(facets,3,8);
}

function createSectionWitness(facets,minLevels,maxLevels) {
  if(!Array.isArray(facets)||facets.length<8||facets.length>60||
    !Array.from(facets).every(f=>Array.isArray(f)&&f.length===3&&Array.from(f).every(point)))fail();
  const vertices=[],index=new Map(),edges=new Map(),faces=new Set();
  const ids=facets.map(f=>f.map(p=>{
    const key=JSON.stringify(p);
    if(!index.has(key)){index.set(key,vertices.length);vertices.push(p.slice());}
    return index.get(key);
  }));
  const levels=[...new Set(vertices.map(p=>p[2]))].sort((a,b)=>a-b);
  const loZ=levels[0],hiZ=levels.at(-1);
  if(levels.length<minLevels||levels.length>maxLevels||hiZ-loZ<=EPS||
    vertices.length>32||[loZ,hiZ].some(z=>vertices.filter(p=>p[2]===z).length<3))fail();
  // In the multilevel experiment require real nondegenerate end caps,
  // and reject near-coincident height levels rather than guessing a plane.
  if(minLevels>2){
    if(levels.some((z,i)=>i>0&&z-levels[i-1]<=EPS))fail();
    for(const z of [loZ,hiZ])hull(vertices.filter(p=>p[2]===z).map(p=>p.slice(0,2)));
  }
  for(const f of ids){
    if(new Set(f).size!==3)fail();
    const key=f.slice().sort((a,b)=>a-b).join(',');
    if(faces.has(key))fail();faces.add(key);
    const [a,b,c]=f.map(i=>vertices[i]);
    const n=cross3(sub(b,a),sub(c,a)),length=Math.hypot(...n);
    if(length<=EPS)fail();
    // Each outward facet must be a supporting plane of the complete mesh.
    // Reject inward winding and nonconvex input before using a convex hull.
    const signed=vertices.map(p=>dot(n,sub(p,a))/length);
    if(signed.some(d=>d>EPS)||!signed.some(d=>d<-EPS))fail();
    for(let j=0;j<3;j++){
      const u=f[j],v=f[(j+1)%3],lo=Math.min(u,v),hi=Math.max(u,v),k=lo+','+hi;
      const e=edges.get(k)??{lo,hi,count:0,balance:0};
      e.count++;e.balance+=u<v?1:-1;edges.set(k,e);
    }
  }
  if([...edges.values()].some(e=>e.count!==2||e.balance!==0)||
    vertices.length-edges.size+faces.size!==2)fail();
  // A closed, connected mesh is required; no disconnected convex hull fill.
  const reached=new Set([0]);
  for(let i=0;i<vertices.length;i++)for(const {lo,hi} of edges.values()){
    if(reached.has(lo)||reached.has(hi)){reached.add(lo);reached.add(hi);}
  }
  if(reached.size!==vertices.length)fail();
  return Object.freeze({
    zBoundsMm:Object.freeze([loZ,hiZ]),
    sectionAt(z){
      if(typeof z!=='number'||!Number.isFinite(z))throw new Error('Invalid section height');
      if(z<loZ||z>hiZ)return null;
      const points=vertices.filter(p=>p[2]===z).map(p=>p.slice(0,2));
      for(const {lo,hi} of edges.values()){
        const a=vertices[lo],b=vertices[hi];
        if((a[2]<z&&z<b[2])||(b[2]<z&&z<a[2])){
          const t=(z-a[2])/(b[2]-a[2]);
          points.push([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])]);
        }
      }
      const polygon=hull(points);
      const areaMm2=polygon.reduce((s,p,i)=>s+cross2(polygon[0],p,polygon[(i+1)%polygon.length]),0)/2;
      if(!(areaMm2>EPS))fail();
      return {polygon,areaMm2};
    }
  });
}


// CI-only fixed 0.2 mm, bed-touching, no-raft synthetic frusta witness.
// OrcaSlicer v2.5.0 PrintObjectSlice.cpp: compute_slice_z uses the midpoint
// when ZAA is inactive; new_layers uses hi + object_print_z_min for print Z.
// This deliberately tests the midpoint hypothesis, not full profile parity.
export function inspectSlopedInteriorDeposition(gcode,facetGroups) {
  return inspectFixedLayerConvexDeposition(gcode,facetGroups,createConvexSectionWitness,false);
}

// CI-only baseline for two independent multilevel convex meshes. The
// existing runtime-facing two-level entry point never selects this mode.
export function inspectMultiLevelInteriorDeposition(gcode,facetGroups) {
  return inspectFixedLayerConvexDeposition(gcode,facetGroups,createMultiLevelConvexSectionWitness,true);
}

function inspectFixedLayerConvexDeposition(gcode,facetGroups,createWitness,checkExtents) {
  if(!Array.isArray(facetGroups)||facetGroups.length!==2)throw new Error('Expected two synthetic sloped groups');
  const regions=facetGroups.map(createWitness);
  if(regions.some(r=>r.zBoundsMm[0]!==0||r.zBoundsMm[1]<2||r.zBoundsMm[1]>20))
    throw new Error('Unsupported synthetic sloped Z bounds');
  const parsed=parseGcodeToolpaths(gcode,{maxChars:12_000_000,maxSegments:300_000});
  const levels=regions.map(()=>new Map());
  const extentSamples=regions.map(()=>[]);
  const sampleZ=[2,6,10];
  // Exclude first-layer adhesion/priming; no arbitrary upper cut-off.
  for(const layer of parsed.layers){
    if(layer.z<1)continue;
    const segments=layer.segments.filter(p=>p.extrusion&&isPlanarLayerSegment(p,layer.z));
    if(!segments.length)continue;
    if(Math.abs(layer.z/0.2-Math.round(layer.z/0.2))>0.005)
      throw new Error('Unexpected fixed synthetic layer height');
    const sections=regions.map(r=>r.sectionAt(layer.z-0.1));
    const sample=checkExtents&&sampleZ.some(z=>Math.abs(z-layer.z)<0.002);
    const extents=regions.map(()=>[Infinity,-Infinity,Infinity,-Infinity]);
    for(const p of segments){
      const matches=sections.map((s,i)=>s&&
        insideSyntheticPolygon(p.x1,p.y1,s.polygon,0.3)&&
        insideSyntheticPolygon(p.x2,p.y2,s.polygon,0.3)?i:-1).filter(i=>i>=0);
      if(matches.length!==1)throw new Error('Unexpected sloped interior deposition at print Z '+layer.z);
      const m=levels[matches[0]];
      m.set(layer.z,(m.get(layer.z)??0)+1);
      if(sample){
        const e=extents[matches[0]];
        e[0]=Math.min(e[0],p.x1,p.x2);e[1]=Math.max(e[1],p.x1,p.x2);
        e[2]=Math.min(e[2],p.y1,p.y2);e[3]=Math.max(e[3],p.y1,p.y2);
      }
    }
    if(sample)for(const [i,e] of extents.entries()){
      const polygon=sections[i]?.polygon;
      if(!polygon)throw new Error('Missing multilevel sample section');
      const x=polygon.map(p=>p[0]),y=polygon.map(p=>p[1]);
      const expected=[Math.min(...x),Math.max(...x),Math.min(...y),Math.max(...y)];
      // Outer perimeter centres are inset from the section boundary.
      // A 1 mm bound allows that inset but rejects centre-only paths and
      // a missing wider intermediate ring. Not exact contour equivalence.
      if(e.some((v,j)=>!Number.isFinite(v)||Math.abs(v-expected[j])>1))
        throw new Error('Multilevel deposition extent mismatch at print Z '+layer.z);
      extentSamples[i].push({zMm:layer.z,xySpanMm:[e[1]-e[0],e[3]-e[2]]});
    }
  }
  return levels.map((m,i)=>{
    const z=[...m.keys()].sort((a,b)=>a-b);
    const gap=z.reduce((g,v,j)=>j?Math.max(g,v-z[j-1]):g,0);
    if(z.length<3||z[0]>1.002||z.at(-1)<regions[i].zBoundsMm[1]-0.202||gap>0.202)
      throw new Error('Sloped height or layer continuity mismatch: '+i);
    if(checkExtents&&(extentSamples[i].length!==sampleZ.length||
       sampleZ.some(z=>!extentSamples[i].some(e=>Math.abs(e.zMm-z)<0.002))))
      throw new Error('Missing multilevel deposition extent sample');
    return {layers:z.length,zBoundsMm:[z[0],z.at(-1)],maxGapMm:gap,
      segments:[...m.values()].reduce((a,b)=>a+b,0),
      ...(checkExtents?{extentSamples:extentSamples[i]}:{})};
  });
}


// CI-only pose precondition for the fixed-layer two-frustum experiment.
// The source facets are captured independently of the native relay. This is
// not a ZIP admission gate or permission to slice user-provided archives.
export function createBoundedSlopedPoseWitness(groups,builds) {
  return createBoundedUprightPoseWitness(groups,builds,createConvexSectionWitness);
}

// Separate CI-only multilevel pose experiment; not runtime admission.
export function createBoundedMultiLevelPoseWitness(groups,builds) {
  return createBoundedUprightPoseWitness(groups,builds,createMultiLevelConvexSectionWitness);
}

// Separate CI-only L prism pose experiment. The initial mesh is orthogonal;
// the rotated witness checks the projected geometry, including the notch.
export function createBoundedConcaveLPoseWitness(groups,builds) {
  if(!Array.isArray(groups)||groups.length!==2||!Array.from(groups).every(Array.isArray))
    throw new Error('Unsupported bounded concave pose');
  groups.forEach(createConcaveLSectionWitness);
  return createBoundedUprightPoseWitness(groups,builds,createRotatedConcaveLSectionWitness,
    10,'Unsupported bounded concave pose');
}

// Separate CI-only rectangular annulus guard. Do not expand archive or UI
// admission; use strict orthogonal source topology and rotated hole topology.
export function createBoundedRectangularHolePoseWitness(groups,builds) {
  if(!Array.isArray(groups)||groups.length!==2||!Array.from(groups).every(Array.isArray))
    throw new Error('Unsupported bounded rectangular hole pose');
  groups.forEach(createRectangularHoleSectionWitness);
  return createBoundedUprightPoseWitness(groups,builds,createRotatedRectangularHoleSectionWitness,
    10,'Unsupported bounded rectangular hole pose');
}

function createBoundedUprightPoseWitness(groups,builds,createWitness,minHeight=2,errorMessage='Unsupported bounded sloped pose') {
  const refuse=()=>{throw new Error(errorMessage);};
  const eps=1e-6;
  const matrixOk=m=>Array.isArray(m)&&m.length===16&&Array.from(m).every(Number.isFinite);
  const same=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=eps);
  const validBuild=b=>Number.isSafeInteger(b?.key)&&matrixOk(b.matrix);
  if(!Array.isArray(groups)||groups.length!==2||!Array.isArray(builds)||builds.length!==2||
     !Array.from(builds).every(validBuild)||builds[0].key===builds[1].key)refuse();
  const keys=builds.map(b=>b.key),initial=builds.map(b=>b.matrix.slice());
  const anchor=m=>[m[12]+128,m[13]+128,0];
  const anchorOk=m=>anchor(m).slice(0,2).every(v=>v>=15&&v<=240);
  const locals=groups.map((group,i)=>{
    const m=initial[i],a=anchor(m);
    if(!anchorOk(m)||!a.every(v=>Number.isSafeInteger(v*4))||
       !same(m,[1,0,0,0,0,1,0,0,0,0,1,0,m[12],m[13],0,1]))refuse();
    createWitness(group);
    const local=group.map(f=>f.map(p=>sub(p,a)));
    if(local.flat().some(p=>p.some(v=>Math.abs(v)>64||!Number.isSafeInteger(v*4))))refuse();
    return local;
  });
  function project(next) {
    if(!Array.isArray(next)||next.length!==2||
       !Array.from(next).every((b,i)=>validBuild(b)&&b.key===keys[i]))refuse();
    const projected=locals.map((local,i)=>{
      const m=next[i].matrix;
      if(!anchorOk(m))refuse();
      const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[4],m[5]),sz=m[10];
      if([sx,sy,sz].some(v=>v<0.75-eps||v>1.5+eps))refuse();
      const angle=Math.atan2(m[1],m[0]),c=Math.cos(angle),s=Math.sin(angle);
      if(!same(m,[sx*c,sx*s,0,0,-sy*s,sy*c,0,0,0,0,sz,0,m[12],m[13],0,1]))refuse();
      // Use the accepted upright matrix, never the discarded near-zero terms.
      const a=anchor(m);
      const world=local.map(f=>f.map(([x,y,z])=>[
        a[0]+m[0]*x+m[4]*y,a[1]+m[1]*x+m[5]*y,sz*z
      ]));
      const w=createWitness(world),[lo,hi]=w.zBoundsMm;
      if(lo!==0||hi<minHeight||hi>20||Math.abs(hi/0.2-Math.round(hi/0.2))>eps)refuse();
      return world;
    });
    const boxes=projected.map(group=>{
      const p=group.flat(),x=p.map(v=>v[0]),y=p.map(v=>v[1]);
      return [Math.min(...x),Math.max(...x),Math.min(...y),Math.max(...y)];
    });
    if(boxes.some(b=>b[0]<15||b[1]>240||b[2]<15||b[3]>240))refuse();
    const [a,b]=boxes;
    if(!(a[1]+10<=b[0]||b[1]+10<=a[0]||a[3]+10<=b[2]||b[3]+10<=a[2]))refuse();
    return projected;
  }
  project(builds);
  return project;
}
