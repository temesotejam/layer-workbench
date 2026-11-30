// Exact stored two-cube fixture only (make_3mf_two_build_fixture.py).
// Column-major Three.js matrices, fixed +128 mm native XY frame.
// Canonical pose allowlist remains explicit; no arbitrary affine admission.
const matrix=(x,sx=1)=>[sx,0,0,0,0,1,0,0,0,0,1,0,x-128,90-128,0,1];
const POSES=Object.freeze({
  baseline:matrix(150),
  moved:matrix(180),
  'half-x':matrix(150,0.5),
  'moved-half-x':matrix(180,0.5),
  'quarter-half-x':[0,0.5,0,0,-1,0,0,0,0,0,1,0,170-128,90-128,0,1],
});
const match=(actual,expected)=>Array.isArray(actual)&&actual.length===16&&
  expected.every((v,i)=>Number.isFinite(actual[i])&&Math.abs(actual[i]-v)<1e-6);

export function requireSyntheticPose(builds,allowEdited) {
  if(Array.isArray(builds)&&builds.length===2&&match(builds[0]?.matrix,matrix(90))){
    for(const [name,m] of Object.entries(POSES)){
      if((name==='baseline'||allowEdited)&&match(builds[1]?.matrix,m))return name;
    }
  }
  throw new Error('Synthetic reslice supports only explicitly approved stored-fixture poses');
}

export function syntheticPoseFootprint(name) {
  if(typeof name!=='string'||!Object.hasOwn(POSES,name))throw new Error('Unknown synthetic slice pose');
  const m=POSES[name];
  // Compute bounds from all eight independent source cube corners rather
  // than duplicate manually entered per-pose XY limits or native readback.
  const points=[];
  for(const x of [0,20])for(const y of [0,20])for(const z of [0,20]){
    points.push([m[0]*x+m[4]*y+m[8]*z+m[12]+128,
      m[1]*x+m[5]*y+m[9]*z+m[13]+128,
      m[2]*x+m[6]*y+m[10]*z+m[14]]);
  }
  const bounds=axis=>[Math.min(...points.map(p=>p[axis])),Math.max(...points.map(p=>p[axis]))];
  const x=bounds(0),y=bounds(1);
  return {x,y,region:x[0]>=179?'moved':'original'};
}
