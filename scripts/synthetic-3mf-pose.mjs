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
