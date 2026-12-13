// Local Prepare-only relative linear transform, column-major, R * positive diagonal S.
// No Euler extraction: exact and near-gimbal-lock poses are ordinary matrices.
export function validatePrepareRelativeLinear(matrix){
  if(!Array.isArray(matrix)||matrix.length!==9||Array.from(matrix).some(v=>typeof v!=='number'||!Number.isFinite(v)))throw new Error('Unsupported relative linear matrix');
  const columns=[0,3,6].map(i=>matrix.slice(i,i+3));
  const scales=columns.map(c=>Math.hypot(...c));
  if(scales.some(v=>v<0.5-1e-10||v>1.5+1e-10))throw new Error('Unsupported relative scale');
  const [a,b,c]=columns.map((col,i)=>col.map(v=>v/scales[i]));
  const dot=(u,v)=>u.reduce((s,n,i)=>s+n*v[i],0);
  const det=dot(a,[b[1]*c[2]-b[2]*c[1],b[2]*c[0]-b[0]*c[2],b[0]*c[1]-b[1]*c[0]]);
  if([dot(a,b),dot(a,c),dot(b,c),det-1].some(v=>Math.abs(v)>1e-8))throw new Error('Unsupported shear or reflection');
  return [...matrix];
}

export function applyPrepareRelativeLinear(matrix,point){
  return [0,1,2].map(i=>matrix[i]*point[0]+matrix[3+i]*point[1]+matrix[6+i]*point[2]);
}
