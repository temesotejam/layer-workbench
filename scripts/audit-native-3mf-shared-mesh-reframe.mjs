// Read-only hypothesis test: a native/viewer translation-anchor discrepancy
// might be produced by one local mesh-origin reframe shared by >=3 instances.
// This cannot recover native vertices or prove pivot conventions. All IDs,
// matrices, inferred offsets, and raw coordinates remain private.
const unavailable = Object.freeze({reframe:'unavailable',comparedInstances:0});
const finite = x => typeof x==='number' && Number.isFinite(x) && Math.abs(x)<=1e7;
const validAffine = (m,column) => Array.isArray(m) && m.length===16 && Array.from(m).every(finite) &&
  (column ? [3,7,11] : [12,13,14]).every(i=>Math.abs(m[i])<1e-8) &&
  Math.abs(m[15]-1)<1e-8;
const fromNative = i => {
  const m=i?.transform?.matrix;
  return validAffine(m,false) ? {linear:[m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]],
    translation:[m[3],m[7],m[11]]} : null;
};
const fromViewer = m => validAffine(m,true) ?
  {linear:[m[0],m[4],m[8],m[1],m[5],m[9],m[2],m[6],m[10]],
    translation:[m[12],m[13],m[14]]} : null;
const near=(a,b,t)=>a.every((v,i)=>Math.abs(v-b[i])<=t);
const difference=(a,b)=>a.map((v,i)=>v-b[i]);
const multiply=(matrix,vector)=>[0,1,2].map(r=>[0,1,2].reduce((s,c)=>s+matrix[r*3+c]*vector[c],0));
// Solve from independent rows across ALL relative transforms. Individual
// rotation differences are rank two (the rotation axis is invariant), but
// rotations about different axes can jointly determine all three components.
function solve3(rows) {
  rows=rows.map(row=>row.slice());
  const threshold=Math.max(1e-6,1e-8*Math.max(...rows.flatMap(row=>row.slice(0,3).map(Math.abs))));
  for(let k=0;k<3;k++){
    let pivot=k;
    for(let r=k+1;r<rows.length;r++)if(Math.abs(rows[r][k])>Math.abs(rows[pivot][k]))pivot=r;
    if(Math.abs(rows[pivot][k])<threshold)return null;
    [rows[k],rows[pivot]]=[rows[pivot],rows[k]];
    for(let r=k+1;r<rows.length;r++) {
      const ratio=rows[r][k]/rows[k][k];
      for(let c=k;c<=3;c++)rows[r][c]-=ratio*rows[k][c];
    }
  }
  const result=[0,0,0];
  for(let r=2;r>=0;r--)result[r]=(rows[r][3]-[r+1,r+2].filter(c=>c<3)
    .reduce((s,c)=>s+rows[r][c]*result[c],0))/rows[r][r];
  return result.every(finite)?result:null;
}

export function auditNative3mfSharedMeshReframe(manifest,viewerMatrices,toleranceMm=0.05,linearTolerance=1e-5){
  if(!manifest || !Array.isArray(manifest.instances) || !Array.isArray(manifest.objects) ||
      !Array.isArray(manifest.meshes) || !Array.isArray(viewerMatrices) ||
      manifest.instances.length<2 || manifest.instances.length>64 ||
      viewerMatrices.length!==manifest.instances.length ||
      !Number.isFinite(toleranceMm) || toleranceMm<=0 || toleranceMm>0.1 ||
      !Number.isFinite(linearTolerance) || linearTolerance<=0 || linearTolerance>1e-3)
    return unavailable;
  const a=manifest.instances.map(fromNative),b=viewerMatrices.map(fromViewer);
  // Match the existing linear/frame audit's determinant floor. A full-rank
  // stack of relative matrices does not make a collapsed individual build
  // an invertible mesh frame. Reflections remain eligible.
  const determinant=l=>l[0]*(l[4]*l[8]-l[5]*l[7])-
    l[1]*(l[3]*l[8]-l[5]*l[6])+l[2]*(l[3]*l[7]-l[4]*l[6]);
  // An absolute determinant alone misses severe anisotropy or cancellation
  // (e.g. diag(1e7, 1e-5, 1)). Bound the reciprocal infinity-norm
  // condition number using the adjugate; no inverse or raw values are exposed.
  // This is a diagnostic policy, not the native importer's LU threshold.
  const normInf=l=>Math.max(...[0,3,6].map(i=>
    Math.abs(l[i])+Math.abs(l[i+1])+Math.abs(l[i+2])));
  const wellConditioned=l=>{
    const d=Math.abs(determinant(l));
    if(!Number.isFinite(d)||d<1e-8)return false;
    const [a,b,c,e,f,g,h,i,j]=l;
    const adj=[f*j-g*i,c*i-b*j,b*g-c*f,
      g*h-e*j,a*j-c*h,c*e-a*g,
      e*i-f*h,b*h-a*i,a*f-b*e];
    const rcond=d/(normInf(l)*normInf(adj));
    return Number.isFinite(rcond)&&rcond>=1e-8;
  };
  if([...a,...b].some(x=>!x || !wellConditioned(x.linear)))return unavailable;
  // Require a unique GLOBAL bijection, not a singleton candidate per row.
  // A row can have two nearby matrices while another row forces one of
  // those choices. Conversely, nonempty rows need not admit any bijection.
  // A translation/local-origin reframe cannot account for a reflection.
  // Coefficient proximity alone can equate opposite nonzero determinants.
  const pairs=a.map(x=>b.flatMap((y,j)=>
    Math.sign(determinant(x.linear))===Math.sign(determinant(y.linear)) &&
    near(x.linear,y.linear,linearTolerance)?[j]:[]));
  const n=a.length;
  function findMatching(forbiddenI=-1,forbiddenJ=-1){
    const owner=Array(n).fill(-1);
    function augment(i,seen){
      for(const j of pairs[i]){
        if(seen[j]||(i===forbiddenI&&j===forbiddenJ))continue;
        seen[j]=true;
        if(owner[j]===-1||augment(owner[j],seen)){
          owner[j]=i;
          return true;
        }
      }
      return false;
    }
    for(let i=0;i<n;i++)if(!augment(i,Array(n).fill(false)))return null;
    const mapping=Array(n);
    for(let j=0;j<n;j++)mapping[owner[j]]=j;
    return mapping;
  }
  const mapping=findMatching();
  if(!mapping)return Object.freeze({reframe:'linear-mismatch',comparedInstances:0});
  // Any alternative perfect matching omits at least one matched edge.
  // At most n+1 bounded augmenting-path searches (n <= 64); no factorial
  // enumeration and no translation-based tie breaking for this hypothesis.
  if(mapping.some((j,i)=>findMatching(i,j)!==null))
    return Object.freeze({reframe:'ambiguous',comparedInstances:0});
  const meshIds=new Set(), objectMesh=new Map();
  for(const item of manifest.meshes){
    if(typeof item?.id!=='string' || !item.id || meshIds.has(item.id))return unavailable;
    meshIds.add(item.id);
  }
  for(const obj of manifest.objects){
    if(typeof obj?.id!=='string'||!obj.id||objectMesh.has(obj.id)||!meshIds.has(obj.meshId))return unavailable;
    objectMesh.set(obj.id,obj.meshId);
  }
  const groups=new Map();
  for(let i=0;i<manifest.instances.length;i++){
    const mesh=objectMesh.get(manifest.instances[i].objectId);
    if(mesh===undefined)return unavailable;
    if(!groups.has(mesh))groups.set(mesh,[]);
    groups.get(mesh).push(i);
  }
  // Two instances always admit an exact-fit candidate when linear differences
  // are invertible. Require at least three observations and full stacked rank.
  const eligible=[...groups.values()].filter(g=>g.length>=3);
  if(!eligible.length)return Object.freeze({reframe:'insufficient-shared-instances',comparedInstances:0});
  let compared=0;
  const fittedRoots=[];
  for(const group of eligible){
    const delta=i=>difference(a[i].translation,b[mapping[i]].translation);
    // Even a rank-deficient group can disprove the shared-origin hypothesis.
    // If two native linear rows are identical, their local-reframe terms
    // cancel exactly on that axis. No common root can fit both deltas if
    // their difference exceeds twice the per-observation tolerance.
    // Use exact coefficient equality, not the pairing tolerance: without
    // a bound on the unknown pivot, a small nonzero row difference is not
    // an invariant. The small margin avoids floating-point boundary noise.
    const deltas=group.map(delta);
    for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++){
      const left=a[group[i]].linear,right=a[group[j]].linear;
      for(let axis=0;axis<3;axis++){
        const k=axis*3;
        if(left[k]===right[k] && left[k+1]===right[k+1] &&
            left[k+2]===right[k+2] &&
            Math.abs(deltas[i][axis]-deltas[j][axis])>2*toleranceMm+1e-8)
          return Object.freeze({reframe:'hypothesis-mismatch',comparedInstances:group.length});
      }
    }
    const base=group[0];
    const rows=group.slice(1).flatMap(index=>{
      const linear=difference(a[index].linear,a[base].linear);
      const translation=difference(delta(index),delta(base));
      return [0,1,2].map(r=>[...linear.slice(3*r,3*r+3),translation[r]]);
    });
    const solution=solve3(rows);
    if(!solution || solution.some(n=>Math.abs(n)>1e4))continue;
    const offset=difference(delta(base),multiply(a[base].linear,solution));
    if(!group.every(i=>near(difference(delta(i),multiply(a[i].linear,solution)),offset,toleranceMm)))
      return Object.freeze({reframe:'hypothesis-mismatch',comparedInstances:group.length});
    fittedRoots.push(offset);
    compared+=group.length;
  }
  // Different meshes may have different local origins, but this hypothesis
  // proposes ONE common root translation. Independent fits with incompatible
  // roots are not evidence of that hypothesis. Test every pair so manifest
  // group order cannot select a privileged root. This tests the fitted
  // hypotheses, not the existence of an arbitrary noisy joint fit.
  if(fittedRoots.some((root,i)=>fittedRoots.slice(i+1).some(other=>
    !near(root,other,toleranceMm))))
    return Object.freeze({reframe:'hypothesis-mismatch',comparedInstances:compared});
  // Do not advertise a consistent hypothesis for all eligible meshes if
  // only some groups supplied a bounded, full-rank solution.
  const eligibleInstances=eligible.reduce((sum,group)=>sum+group.length,0);
  const reframe=compared===0?'underdetermined':
    compared===eligibleInstances?'hypothesis-consistent':'hypothesis-partial';
  return Object.freeze({reframe,comparedInstances:compared});
}
