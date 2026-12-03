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
