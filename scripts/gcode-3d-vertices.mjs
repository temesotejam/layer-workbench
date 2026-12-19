// Pure geometry helper for the localhost-only G-code 3D diagnostic.
// Legacy parsed records without z1/z2 are assumed horizontal at layer Z;
// new parser records preserve the actual source/destination heights.
export function gcodeSegment3DVertices(segment,layerZ){
  const z1=segment.z1??layerZ;
  const z2=segment.z2??layerZ;
  const coordinates=[segment.x1,segment.y1,z1,segment.x2,segment.y2,z2];
  if(!coordinates.every(Number.isFinite))
    throw new Error("Invalid G-code preview segment coordinates");
  return coordinates;
}

// Independent diagnostic envelope, NOT Orca/libvgcode bead geometry.
// Only explicitly annotated horizontal G1 deposition is eligible. No joins,
// rounded ends, inferred dimensions, arc tessellation, or physical prediction.
// G-code Z is the top of this illustrative rectangular cross-section.
export const PLANAR_BEAD_TRIANGLES=Object.freeze([
  0,2,1, 0,3,2, 4,5,6, 4,6,7,
  0,1,5, 0,5,4, 1,2,6, 1,6,5,
  2,3,7, 2,7,6, 3,0,4, 3,4,7,
]);
export function planarBeadEnvelope(segment){
  if(segment?.extrusion!==true || segment.wipe===true || segment.sourceMotion!=="G1")
    return null;
  const {x1,y1,z1,x2,y2,z2,annotatedWidthMm:w,annotatedHeightMm:h}=segment;
  if(![x1,y1,z1,x2,y2,z2].every(v=>Number.isFinite(v)&&Math.abs(v)<=100_000) ||
     z1!==z2 || ![w,h].every(v=>Number.isFinite(v)&&v>0&&v<=100))
    return null;
  const dx=x2-x1,dy=y2-y1,L=Math.hypot(dx,dy);
  // Reject degenerate or numerically tiny primitives before a future Float32
  // rendering step; this bound is diagnostic, not a machine tolerance.
  if(L<1e-6||w<1e-6||h<1e-6)return null;
  const nx=-dy/L*w/2,ny=dx/L*w/2,bottom=z1-h;
  const xy=[x1+nx,y1+ny,x1-nx,y1-ny,x2-nx,y2-ny,x2+nx,y2+ny];
  const positions=[];
  for(const z of [bottom,z1])
    for(let i=0;i<xy.length;i+=2)positions.push(xy[i],xy[i+1],z);
  // An indexed mesh is only useful if its edges survive Float32 conversion.
  // Check the horizontal face area and height after conversion; no implicit
  // fallback width or layer-Z substitution is allowed.
  const p=positions.map(Math.fround);
  const ax=p[3]-p[0],ay=p[4]-p[1],bx=p[9]-p[0],by=p[10]-p[1];
  const cx=p[9]-p[6],cy=p[10]-p[7],ex=p[3]-p[6],ey=p[4]-p[7];
  if(ax*by-ay*bx<=0 || cx*ey-cy*ex<=0 || p[14]<=p[2])
    return null;
  return {positions,indices:PLANAR_BEAD_TRIANGLES};
}


// Candidate for shared-template instancing of our own rectangular envelope.
// Unit template vertex order matches PLANAR_BEAD_TRIANGLES; no native geometry
// is copied. Matrices use Three.js/WebGL column-major storage (64 bytes).
export const PLANAR_BEAD_INSTANCE_TEMPLATE=Object.freeze([
  0,0.5,0, 0,-0.5,0, 1,-0.5,0, 1,0.5,0,
  0,0.5,1, 0,-0.5,1, 1,-0.5,1, 1,0.5,1,
]);
// Three.js r180 setIndex selects Uint32 when any index >= 65535
// (fixed primitive-restart index). Each expanded envelope has 8 vertices
// and 36 indices. Appending one to <=8190 envelopes costs 168 bytes,
// less than a separate 168-byte template plus a 64-byte matrix.
// At 8191 the entire index buffer widens; above it, another bead costs
// 240 bytes. Leave the separate instance in either case.
export function canAppendSingletonBead(expandedCount){
  return Number.isSafeInteger(expandedCount)&&expandedCount>=0&&expandedCount<=8190;
}

export function planarBeadInstanceMatrix(segment){
  const envelope=planarBeadEnvelope(segment);
  if(!envelope)return null;
  const {x1,y1,z1,x2,y2,annotatedWidthMm:w,annotatedHeightMm:h}=segment;
  const dx=x2-x1,dy=y2-y1,L=Math.hypot(dx,dy);
  const matrix=new Float32Array([
    dx,dy,0,0, -dy/L*w,dx/L*w,0,0, 0,0,h,0, x1,y1,z1-h,1,
  ]);
  // Large offsets and very small dimensions can lose precision in an instance
  // transform even if the old expanded mesh survived. Keep the existing mesh
  // as fallback unless representative Float32 evaluation orders agree with it
  // within a conservative absolute AND relative error budget. This CPU guard
  // is not a proof of identical GPU arithmetic.
  const limit=Math.min(1e-5,L*0.01,w*0.01,h*0.01);
  const f=Math.fround;
  for(let i=0;i<24;i+=3){
    const [u,v,t]=PLANAR_BEAD_INSTANCE_TEMPLATE.slice(i,i+3);
    for(let axis=0;axis<3;axis++){
      const a=matrix[axis]*u,b=matrix[4+axis]*v,c=matrix[8+axis]*t,d=matrix[12+axis];
      const target=f(envelope.positions[i+axis]);
      for(const candidate of [
        f(a+b+c+d),
        f(f(f(f(a)+f(b))+f(c))+d),
        f(f(f(d+f(a))+f(b))+f(c)),
      ]){
        if(!Number.isFinite(candidate)||Math.abs(candidate-target)>limit)return null;
      }
    }
  }
  return matrix;
}
