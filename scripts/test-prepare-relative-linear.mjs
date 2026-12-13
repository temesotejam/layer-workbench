import assert from 'node:assert/strict';
import {validatePrepareRelativeLinear,applyPrepareRelativeLinear} from './prepare-relative-linear.mjs';
const rot=(p,x,y,z)=>{let [a,b,c]=p;[x,y,z]=[x,y,z].map(n=>n*Math.PI/180);[a,b]=[Math.cos(z)*a-Math.sin(z)*b,Math.sin(z)*a+Math.cos(z)*b];[a,c]=[Math.cos(y)*a+Math.sin(y)*c,-Math.sin(y)*a+Math.cos(y)*c];return [a,Math.cos(x)*b-Math.sin(x)*c,Math.sin(x)*b+Math.cos(x)*c]};
let count=0,max=0;
for(const x of [-180,-20,0,20,180])for(const y of [-180,-90.0001,-90,-89.9999,0,89.9999,90,90.0001,180])for(const z of [-180,-10,0,10,180])for(const s of [[.5,1.5,1],[1,1,1],[1.5,.5,.75]]){
 const m=[0,1,2].flatMap(i=>rot([0,1,2].map(j=>i===j?s[j]:0),x,y,z));
 const p=[2,-3,5],a=applyPrepareRelativeLinear(validatePrepareRelativeLinear(m),p),e=rot(p.map((n,i)=>n*s[i]),x,y,z);
 max=Math.max(max,...a.map((n,i)=>Math.abs(n-e[i])));count++;
}
assert.equal(count,675);assert.ok(max<1e-12);
const ident=[1,0,0,0,1,0,0,0,1];
for(const m of [[1,0,0,.1,1,0,0,0,1],[-1,0,0,0,1,0,0,0,1],[.499,0,0,0,1,0,0,0,1],[1,0,0,0,1.501,0,0,0,1],[0,0,0,0,1,0,0,0,1],[NaN,...ident.slice(1)],new Array(9),ident.slice(1)])assert.throws(()=>validatePrepareRelativeLinear(m));
console.log('PASS: '+count+' matrix poses, 8 invalid matrices rejected, max error '+max);
