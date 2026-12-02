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

export function createConvexSectionWitness(facets) {
  if(!Array.isArray(facets)||facets.length<8||facets.length>60||
    !Array.from(facets).every(f=>Array.isArray(f)&&f.length===3&&Array.from(f).every(point)))fail();
  const vertices=[],index=new Map(),edges=new Map(),faces=new Set();
  const ids=facets.map(f=>f.map(p=>{
    const key=JSON.stringify(p);
    if(!index.has(key)){index.set(key,vertices.length);vertices.push(p.slice());}
    return index.get(key);
  }));
  const levels=[...new Set(vertices.map(p=>p[2]))].sort((a,b)=>a-b);
  if(levels.length!==2||levels[1]-levels[0]<=EPS||
    vertices.length>32||levels.some(z=>vertices.filter(p=>p[2]===z).length<3))fail();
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
    zBoundsMm:Object.freeze(levels.slice()),
    sectionAt(z){
      if(typeof z!=='number'||!Number.isFinite(z))throw new Error('Invalid section height');
      if(z<levels[0]||z>levels[1])return null;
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
