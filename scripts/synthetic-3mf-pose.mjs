// Exact stored two-cube fixture only (make_3mf_two_build_fixture.py).
// Column-major Three.js matrices, fixed +128 mm native XY frame.
// Canonical transforms plus bounded integer XY anchors and positive quarter-step axis scales and bounded Z rotations; no arbitrary affine admission.
const matrix=(x,sx=1)=>[sx,0,0,0,0,1,0,0,0,0,1,0,x-128,90-128,0,1];
// Keep the fixed sibling disjoint in X and leave generous bed margins.
const translatedMatrix=(x,y,sx=1)=>[sx,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
const safeXY=(x,y)=>Number.isInteger(x)&&Number.isInteger(y)&&x>=135&&x<=215&&y>=30&&y<=215;
function translatedCoordinates(name){
  const m=typeof name==='string'&&/^(translated|translated-half-x):(\d{3}):(\d{2,3})$/.exec(name);
  if(!m)return null;
  const [,kind,xText,yText]=m;
  const x=Number(xText),y=Number(yText);
  return safeXY(x,y)&&name===`${kind}:${x}:${y}`&&!(y===90&&(x===150||x===180))
    ?[x,y,kind==='translated-half-x'?0.5:1]:null;
}
const c30=Math.sqrt(3)/4, s30=0.25;
const POSES=Object.freeze({
  baseline:matrix(150),
  moved:matrix(180),
  'half-x':matrix(150,0.5),
  'half-z':[1,0,0,0,0,1,0,0,0,0,0.5,0,150-128,90-128,0,1],
  'moved-half-x':matrix(180,0.5),
  'oblique-half-xy':[c30,s30,0,0,-s30,c30,0,0,0,0,1,0,160-128,90-128,0,1],
  'quarter-half-x':[0,0.5,0,0,-1,0,0,0,0,0,1,0,170-128,90-128,0,1],
});
const match=(actual,expected)=>Array.isArray(actual)&&actual.length===16&&
  expected.every((v,i)=>Number.isFinite(actual[i])&&Math.abs(actual[i]-v)<1e-6);

// Integer quarter-units avoid ambiguous floating-point pose names. Positive
// diagonal scales only; at the maximum anchor the 25 mm cube ends at 240 mm
// on the 256 mm bed. The fixed sibling remains separated in X.
const safeQuarter=q=>Number.isInteger(q)&&q>=2&&q<=5;
const scaledMatrix=(x,y,qx,qy,qz)=>[qx/4,0,0,0,0,qy/4,0,0,0,0,qz/4,0,x-128,y-128,0,1];
function scaledCoordinates(name){
  const m=typeof name==='string'&&/^scaled:(\d{3}):(\d{2,3}):([2-5]):([2-5]):([2-5])$/.exec(name);
  if(!m)return null;
  const [x,y,qx,qy,qz]=m.slice(1).map(Number);
  // Preserve existing public diagnostic labels, without duplicate aliases.
  if(!safeXY(x,y)||![qx,qy,qz].every(safeQuarter)||
     name!==`scaled:${x}:${y}:${qx}:${qy}:${qz}`||
     (qy===4&&qz===4&&(qx===4||qx===2)))return null;
  const args=[x,y,qx,qy,qz];
  return Object.values(POSES).some(p=>match(scaledMatrix(...args),p))?null:args;
}
// Rz * S, preserving the exact Core anchor. Admit only nonzero 30-degree
// steps and the existing positive quarter-unit scales. Check every rotated
// corner against conservative bed and sibling separation margins.
const rotatedMatrix=(x,y,qx,qy,qz,k)=>{
  const a=k*Math.PI/6,c=Math.cos(a),s=Math.sin(a);
  return [c*qx/4,s*qx/4,0,0,-s*qy/4,c*qy/4,0,0,0,0,qz/4,0,x-128,y-128,0,1];
};
function rotatedCoordinates(name){
  const m=typeof name==='string'&&/^rotated:(\d{3}):(\d{2,3}):([2-5]):([2-5]):([2-5]):(\d{1,2})$/.exec(name);
  if(!m)return null;
  const [x,y,qx,qy,qz,k]=m.slice(1).map(Number);
  if(!safeXY(x,y)||![qx,qy,qz].every(safeQuarter)||!Number.isInteger(k)||k<1||k>11||
     name!==`rotated:${x}:${y}:${qx}:${qy}:${qz}:${k}`)return null;
  const args=[x,y,qx,qy,qz,k],a=rotatedMatrix(...args);
  if(Object.values(POSES).some(p=>match(a,p)))return null;
  for(const u of [0,20])for(const v of [0,20]){
    const px=x+a[0]*u+a[4]*v,py=y+a[1]*u+a[5]*v;
    if(px<125-1e-9||px>240+1e-9||py<15-1e-9||py>240+1e-9)return null;
  }
  return args;
}
// Historical export name retained: all bounded families share the dynamic
// independent XY polygon, source-corner height and continuous-layer oracle.
export const isBoundedSyntheticTranslation=name=>translatedCoordinates(name)!==null||scaledCoordinates(name)!==null||rotatedCoordinates(name)!==null;

export function requireSyntheticPose(builds,allowEdited) {
  if(Array.isArray(builds)&&builds.length===2&&match(builds[0]?.matrix,matrix(90))){
    for(const [name,m] of Object.entries(POSES)){
      if((name==='baseline'||allowEdited)&&match(builds[1]?.matrix,m))return name;
    }
    const actual=builds[1]?.matrix;
    if(allowEdited&&Array.isArray(actual)){
      const x=Math.round(actual[12]+128),y=Math.round(actual[13]+128);
      for(const [kind,sx] of [['translated',1],['translated-half-x',0.5]]){
        const name=`${kind}:${x}:${y}`;
        if(isBoundedSyntheticTranslation(name)&&match(actual,translatedMatrix(x,y,sx)))return name;
      }
      const qx=Math.round(actual[0]*4),qy=Math.round(actual[5]*4),qz=Math.round(actual[10]*4);
      const name=`scaled:${x}:${y}:${qx}:${qy}:${qz}`;
      if(scaledCoordinates(name)&&match(actual,scaledMatrix(x,y,qx,qy,qz)))return name;
      const rx=Math.round(Math.hypot(actual[0],actual[1])*4);
      const ry=Math.round(Math.hypot(actual[4],actual[5])*4);
      const k=(Math.round(Math.atan2(actual[1],actual[0])*6/Math.PI)+12)%12;
      const rotated=`rotated:${x}:${y}:${rx}:${ry}:${qz}:${k}`;
      if(rotatedCoordinates(rotated)&&match(actual,rotatedMatrix(x,y,rx,ry,qz,k)))return rotated;
    }
  }
  throw new Error('Synthetic reslice supports only explicitly approved stored-fixture poses');
}

function poseMatrix(name) {
  if(typeof name==='string'&&Object.hasOwn(POSES,name))return POSES[name];
  const xy=translatedCoordinates(name);
  if(xy)return translatedMatrix(...xy);
  const scaled=scaledCoordinates(name);
  if(scaled)return scaledMatrix(...scaled);
  const rotated=rotatedCoordinates(name);
  if(rotated)return rotatedMatrix(...rotated);
  throw new Error('Unknown synthetic slice pose');
}

// Pure geometric oracle for an independently specified, strictly convex,
// upright right prism. Not an archive parser or a general mesh admission
// gate. The caller must prove source geometry and frame independently.
// Column-major affine matrix; positive orthogonal XY scale/rotation only.
export function projectUprightPrism(polygon,zRange,m,frame) {
  const finite=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=100000;
  const vector=(v,n)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(finite);
  if(!Array.isArray(polygon)||polygon.length<3||polygon.length>64||
     !Array.from(polygon).every(p=>vector(p,2))||
     !vector(zRange,2)||zRange[0]>=zRange[1]||!vector(m,16)||!vector(frame,3))
    throw new Error('Invalid independent upright prism');
  const eps=1e-8;
  // All other vertices must lie strictly to the left of every directed
  // edge. Unlike local turn checks, this also rejects self-intersecting
  // star orderings, duplicate points and collinear edges.
  function requireConvex(points) {
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length];
      const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
      if(length<=eps)throw new Error('Invalid convex prism polygon');
      for(let j=0;j<points.length;j++){
        if(j===i||j===(i+1)%points.length)continue;
        const p=points[j];
        if((dx*(p[1]-a[1])-dy*(p[0]-a[0]))/length<=eps)
          throw new Error('Invalid convex prism polygon');
      }
    }
  }
  requireConvex(polygon);
  const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[4],m[5]);
  if([2,3,6,7,8,9,11].some(i=>Math.abs(m[i])>eps)||
     Math.abs(m[15]-1)>eps||sx<=eps||sy<=eps||m[10]<=eps||
     m[0]*m[5]-m[1]*m[4]<=0||
     Math.abs(m[0]*m[4]+m[1]*m[5])/(sx*sy)>eps)
    throw new Error('Unsupported upright prism transform');
  const points=polygon.map(([x,y])=>[
    m[0]*x+m[4]*y+m[12]+frame[0],m[1]*x+m[5]*y+m[13]+frame[1]]);
  const z=zRange.map(h=>m[10]*h+m[14]+frame[2]);
  if(!points.every(p=>vector(p,2))||!vector(z,2)||z[1]-z[0]<=eps)
    throw new Error('Invalid projected prism bounds');
  requireConvex(points);
  const bounds=axis=>[Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))];
  return {polygon:points,x:bounds(0),y:bounds(1),z};
}

// Keep the exact source cube and known viewer/native frame. The generic
// oracle does not broaden the existing hash or pose admission rules.
function projectSyntheticPose(name) {
  return projectUprightPrism([[0,0],[20,0],[20,20],[0,20]],[0,20],
    poseMatrix(name),[128,128,0]);
}
export function syntheticPosePolygon(name) {
  return projectSyntheticPose(name).polygon;
}

// For a convex CCW polygon, both endpoints inside all expanded halfplanes
// imply the entire segment is inside. Tolerance is perpendicular world mm.
export function insideSyntheticPolygon(x,y,polygon,tolerance=1) {
  return polygon.every(([ax,ay],i)=>{
    const [bx,by]=polygon[(i+1)%polygon.length];
    const dx=bx-ax,dy=by-ay;
    return dx*(y-ay)-dy*(x-ax)>=-tolerance*Math.hypot(dx,dy);
  });
}

export function syntheticPoseHeightBounds(name) {
  return projectSyntheticPose(name).z;
}

export function syntheticPoseFootprint(name) {
  const {x,y}=projectSyntheticPose(name);
  return {x,y,region:isBoundedSyntheticTranslation(name)?'translated':x[0]>=179?'moved':'original'};
}

// Derive a bounded prism oracle from independently authored world facets at a
// known translation-only source anchor. Not a general 3MF admission gate.
export function deriveSourcePrism(facets,anchor){
  // Strict test-only recognition: exactly two congruent convex vertex rings,
  // no welding, no Steiner points, no holes, closed consistently wound faces.
  const fail=()=>{throw new Error('Unsupported source upright prism topology');};
  const finite=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=100000;
  const point=p=>Array.isArray(p)&&p.length===3&&Array.from(p).every(finite);
  if(!point(anchor)||!Array.isArray(facets)||facets.length<8||facets.length>60||
     !Array.from(facets).every(f=>Array.isArray(f)&&f.length===3&&Array.from(f).every(point)))fail();
  const local=facets.map(f=>f.map(p=>p.map((v,i)=>v-anchor[i])));
  const z=[...new Set(local.flat().map(p=>p[2]))].sort((a,b)=>a-b);
  if(z.length!==2||z[1]-z[0]<=1e-8)fail();
  const key=p=>JSON.stringify(p.slice(0,2));
  const rings=z.map(h=>new Map(local.flat().filter(p=>p[2]===h).map(p=>[key(p),p.slice(0,2)])));
  const n=rings[0].size;
  if(n<3||n>16||rings[1].size!==n||[...rings[0].keys()].some(k=>!rings[1].has(k))||facets.length!==4*n-4)fail();
  const polygon=[...rings[0].values()];
  const center=[0,1].map(i=>polygon.reduce((s,p)=>s+p[i],0)/n);
  polygon.sort((a,b)=>Math.atan2(a[1]-center[1],a[0]-center[0])-Math.atan2(b[1]-center[1],b[0]-center[0]));
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    if(j===i||j===(i+1)%n)continue;
    if(cross(polygon[i],polygon[(i+1)%n],polygon[j])<=1e-8)fail();
  }
  const indices=new Map(polygon.map((p,i)=>[key(p),i]));
  const edges=new Map(),seen=new Set(),caps=[[],[]],sides=Array.from({length:n},()=>[]);
  for(const f of local){
    const ids=f.map(p=>indices.get(key(p))+n*z.indexOf(p[2]));
    if(new Set(ids).size!==3)fail();
    const faceKey=ids.slice().sort((a,b)=>a-b).join(',');
    if(seen.has(faceKey))fail();seen.add(faceKey);
    for(let j=0;j<3;j++){
      const a=ids[j],b=ids[(j+1)%3],k=[Math.min(a,b),Math.max(a,b)].join(',');
      const e=edges.get(k)??[0,0];e[0]++;e[1]+=a<b?1:-1;edges.set(k,e);
    }
    const levels=ids.map(i=>Math.floor(i/n));
    if(levels.every(l=>l===levels[0])){
      const area=cross(...f);
      if(Math.abs(area)<=1e-8)fail();
      caps[levels[0]].push(area);
    }else{
      const xy=[...new Set(ids.map(i=>i%n))];
      if(xy.length!==2)fail();
      const i=(xy[0]+1)%n===xy[1]?xy[0]:(xy[1]+1)%n===xy[0]?xy[1]:-1;
      if(i<0)fail();
      sides[i].push(ids);
    }
  }
  if([...edges.values()].some(([count,balance])=>count!==2||balance!==0))fail();
  const area=polygon.reduce((sum,p,i)=>sum+cross(center,p,polygon[(i+1)%n]),0);
  if(caps.some(c=>c.length!==n-2||c.some(a=>Math.sign(a)!==Math.sign(c[0]))||
     Math.abs(Math.abs(c.reduce((s,a)=>s+a,0))-area)>1e-8*Math.max(1,area))||
     Math.sign(caps[0][0])===Math.sign(caps[1][0]))fail();
  for(const side of sides){
    if(side.length!==2||new Set(side.flat()).size!==4)fail();
    const diagonal=side[0].filter(i=>side[1].includes(i));
    if(diagonal.length!==2||diagonal[0]%n===diagonal[1]%n||
       Math.floor(diagonal[0]/n)===Math.floor(diagonal[1]/n))fail();
  }
  return {polygon,zRange:z};
}


// Test-only pose witness for independently audited direct Core prisms (two by default).
// Derive local geometry once, optionally allow second-build translation or affine edits, and bound the
// actual projected footprints instead of relying on fixture-specific AABBs.
// This is not archive admission or a general mesh/print safety validator.
// Explicit diagnostic-only extension, not passed by the Prepare owner.
export function boundedDirectPrismBuildLimit({allowThreeBuilds=false,allowMultiBuilds=false}={}){
  return allowMultiBuilds===true?8:allowThreeBuilds===true?3:2;
}
export function createBoundedDirectPrismPoseWitness(groups,builds,{allowSecondTranslation=false,allowSecondAffine=false,allowThreeBuilds=false,allowMultiBuilds=false}={}){
  const limit=boundedDirectPrismBuildLimit({allowThreeBuilds,allowMultiBuilds});
  const fail=()=>{throw new Error('Unsupported bounded direct prism pose');};
  const frame=[128,128,0],eps=1e-6;
  const matrixOk=m=>Array.isArray(m)&&m.length===16&&Array.from(m).every(Number.isFinite);
  const same=(a,b)=>matrixOk(a)&&matrixOk(b)&&a.every((v,i)=>Math.abs(v-b[i])<=eps);
  const translation=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  if(!Array.isArray(groups)||!Array.isArray(builds)||
     builds.length<2||builds.length>limit||groups.length!==builds.length||
     Array.from(groups).some(g=>!Array.isArray(g))||
     (allowMultiBuilds===true&&groups.reduce((n,g)=>n+g.length,0)>256)||
     Array.from(builds).some(b=>!Number.isSafeInteger(b?.key)||!matrixOk(b.matrix))||
     new Set(builds.map(b=>b.key)).size!==builds.length)fail();
  const keys=builds.map(b=>b.key),original=builds.map(b=>b.matrix.slice());
  const anchor=m=>[m[12]+128,m[13]+128,0];
  const gridAnchor=m=>anchor(m).slice(0,2).every(v=>Number.isSafeInteger(v*4)&&v>=15&&v<=240);
  const source=groups.map((group,i)=>{
    const m=original[i];
    if(!gridAnchor(m)||!same(m,translation(...anchor(m))))fail();
    const region=deriveSourcePrism(group,anchor(m));
    if(region.zRange[0]!==0||region.zRange[1]>40||
       region.polygon.some(p=>p.some(v=>!Number.isSafeInteger(v*4)||Math.abs(v)>64))||
       !Number.isSafeInteger(region.zRange[1]*4))fail();
    return region;
  });
  // Apply exactly the same positive upright affine gate to either opted-in build.
  function requireAffine(m){
    // Source anchors use the exact quarter-mm grid; edited anchors may be continuous.
    if(!anchor(m).slice(0,2).every(v=>v>=15&&v<=240))fail();
    const sx=Math.hypot(m[0],m[1]),sy=Math.hypot(m[4],m[5]),sz=m[10];
    if([sx,sy,sz].some(v=>v<0.75-eps||v>1.5+eps))fail();
    // Recover the continuous Z angle, but still require a positive Rz*S
    // matrix and the same independent projected bed/sibling bounds.
    const angle=Math.atan2(m[1],m[0]);
    const c=Math.cos(angle),s=Math.sin(angle);
    const expected=[sx*c,sx*s,0,0,-sy*s,sy*c,0,0,0,0,sz,0,m[12],m[13],0,1];
    if(!same(m,expected))fail();
  }
  function requirePose(next,allowEdited){
    if(!Array.isArray(next)||next.length!==keys.length||Array.from(next).some((b,i)=>b?.key!==keys[i]||!matrixOk(b.matrix)))fail();
    const m=next[0].matrix,second=next[1].matrix;
    if(allowEdited!==true&&next.some((b,i)=>!same(b.matrix,original[i])))fail();
    requireAffine(m);
    // The relay still rejects more than one changed instance per synchronization.
    if(allowSecondAffine===true)requireAffine(second);
    else if(allowSecondTranslation===true){
      if(!anchor(second).slice(0,2).every(v=>v>=15&&v<=240)||
         !same(second,translation(...anchor(second))))fail();
    }else if(!same(second,original[1]))fail();
    for(let i=2;i<next.length;i++)requireAffine(next[i].matrix);
    const regions=source.map(({polygon,zRange},i)=>projectUprightPrism(polygon,zRange,next[i].matrix,frame));
    if(regions.some(r=>r.x[0]<15||r.x[1]>240||r.y[0]<15||r.y[1]>240||
        Math.abs(r.z[0])>eps||r.z[1]>60))fail();
    for(let i=0;i<regions.length;i++)for(let j=i+1;j<regions.length;j++){
      const a=regions[i],b=regions[j];
      if(!(a.x[1]+10<=b.x[0]||b.x[1]+10<=a.x[0]||
           a.y[1]+10<=b.y[0]||b.y[1]+10<=a.y[0]))fail();
    }
    return regions;
  }
  requirePose(builds,false);
  return requirePose;
}
