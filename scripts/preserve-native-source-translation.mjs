// CI/local diagnostic only: reconstruct the original CLI-authored package
// after one verified private WASM manifest translation. Never merge stale
// metadata from the original into a regenerated mesh/ID hierarchy.
// This is not the native session export API or a general 3MF editor.
import {unzipSync,zipSync} from '../node_modules/fflate/esm/browser.js';
import {preflight3mfZipVerified} from './preflight-3mf-zip.mjs';
import {validatePrepareRelativeLinear,applyPrepareRelativeLinear} from './prepare-relative-linear.mjs';

const CORE='http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
const MAIN='3D/3dmodel.model';
const reject=()=>{throw new Error('Unsupported source-preserving 3MF build edit');};
const equalBytes=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

export function translationDelta(before,after){
  for(const matrix of [before,after]){
    if(!Array.isArray(matrix)||matrix.length!==16||
       matrix.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e6)||
       matrix[12]!==0||matrix[13]!==0||matrix[14]!==0||matrix[15]!==1)reject();
  }
  if(before.some((v,i)=>![3,7,11].includes(i)&&v!==after[i]))reject();
  const delta=[3,7,11].map(i=>after[i]-before[i]);
  if(delta.every(v=>v===0)||delta.some(v=>Math.abs(v)>1000))reject();
  return delta;
}

// Deliberately narrow lexical edit for the pinned two-build CLI fixture.
// DOM validation checks the lexical match; do not serialize the document,
// as doing so would change opaque XML, namespace declarations and whitespace.
function editMainXml(xml,index,edit){
  if(typeof xml!=='string'||xml.length>2_000_000||
     /<!DOCTYPE|<!ENTITY|<!--|<!\[CDATA\[/i.test(xml)||
     ![0,1].includes(index))reject();
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  const root=doc.documentElement;
  if(root.localName!=='model'||root.namespaceURI!==CORE||
     doc.getElementsByTagName('parsererror').length||
     (root.getAttribute('unit')||'millimeter')!=='millimeter')reject();
  const builds=[...root.children].filter(e=>e.namespaceURI===CORE&&e.localName==='build');
  const items=builds.length===1?[...builds[0].children]:[];
  if(items.length!==2||items.some(e=>e.namespaceURI!==CORE||e.localName!=='item'))reject();
  const blocks=[...xml.matchAll(/<build(?:\s[^<>]*)?>[\s\S]*?<\/build\s*>/g)];
  if(blocks.length!==1)reject();
  const block=blocks[0];
  const tags=[...block[0].matchAll(/<item\s[^<>]*\/>/g)];
  if(tags.length!==2)reject();
  for(let i=0;i<2;i++){
    const tag=tags[i][0];
    const ids=[...tag.matchAll(/\sobjectid\s*=\s*(["'])([0-9]+)\1/g)];
    const attrs=[...tag.matchAll(/\stransform\s*=\s*(["'])([0-9eE+.\-\s]+)\1/g)];
    if(ids.length!==1||ids[0][2]!==items[i].getAttribute('objectid')||
       attrs.length!==1||attrs[0][2]!==items[i].getAttribute('transform'))reject();
  }
  const tag=tags[index];
  const match=[...tag[0].matchAll(/\stransform\s*=\s*(["'])([0-9eE+.\-\s]+)\1/g)][0];
  const tokens=match[2].trim().split(/\s+/);
  if(tokens.length!==12||tokens.some(v=>!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(v)))reject();
  const numbers=tokens.map(Number);
  if(numbers.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6))reject();
  const [a,b,c,d,e,f,g,h,i]=numbers;
  if(Math.abs(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g))<1e-10)reject();
  edit(tokens,numbers);
  if(tokens.some(v=>!Number.isFinite(Number(v))||Math.abs(Number(v))>1e6))reject();
  const valueStart=block.index+tag.index+match.index+match[0].indexOf(match[1])+1;
  return xml.slice(0,valueStart)+tokens.join(' ')+xml.slice(valueStart+match[2].length);
}

export function translateMainXml(xml,index,delta){
  if(!Array.isArray(delta)||delta.length!==3||
     delta.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1000)||
     delta.every(v=>v===0))reject();
  return editMainXml(xml,index,(tokens,numbers)=>{
    for(let axis=0;axis<3;axis++)tokens[9+axis]=String(numbers[9+axis]+delta[axis]);
  });
}

// Bounded world-axis rotation for the two-build CLI fixture only.
// Core stores a row-vector 4x3 affine matrix. Rotate its linear rows in
// world space, leaving the original translation tokens exactly untouched.
export function rotateMainXml(xml,index,axis,degrees){
  return rotateMainXmlWithin(xml,index,axis,degrees,30);
}

function rotateMainXmlWithin(xml,index,axis,degrees,max,min=1){
  if(!['x','y','z'].includes(axis)||typeof degrees!=='number'||
     !Number.isFinite(degrees)||Math.abs(degrees)<min||Math.abs(degrees)>max)reject();
  const c=Math.cos(degrees*Math.PI/180),s=Math.sin(degrees*Math.PI/180);
  return editMainXml(xml,index,(tokens,numbers)=>{
    for(let row=0;row<3;row++){
      const j=row*3,[x,y,z]=numbers.slice(j,j+3);
      const v=axis==='x'?[x,c*y-s*z,s*y+c*z]:
        axis==='y'?[c*x+s*z,y,-s*x+c*z]:[c*x-s*y,s*x+c*y,z];
      for(let k=0;k<3;k++)tokens[j+k]=String(v[k]);
    }
  });
}

// Bounded positive world-axis scaling about the original build anchor.
export function scaleMainXml(xml,index,factors){
  return scaleMainXmlWithin(xml,index,factors,0.75,1.25);
}

function scaleMainXmlWithin(xml,index,factors,min,max){
  if(!Array.isArray(factors)||factors.length!==3||
     Array.from(factors).some(v=>typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)||
     factors.every(v=>v===1))reject();
  return editMainXml(xml,index,(tokens,numbers)=>{
    for(let j=0;j<9;j++)tokens[j]=String(numbers[j]*factors[j%3]);
    const [a,b,c,d,e,f,g,h,i]=tokens.slice(0,9).map(Number);
    if(Math.abs(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g))<1e-10)reject();
  });
}

async function preserveNativeSource(source,optIn,edit){
  if(optIn!==true||globalThis.crossOriginIsolated!==true||
     !['localhost','127.0.0.1'].includes(globalThis.location?.hostname))reject();
  const summary=await preflight3mfZipVerified(source);
  if(summary.expandedBytes>8_000_000||summary.entries>32)reject();
  const members=unzipSync(source);
  const names=Object.keys(members);
  if(names.length!==summary.entries||!Object.hasOwn(members,MAIN)||
     !Object.hasOwn(members,'Metadata/project_settings.config')||
     !Object.hasOwn(members,'Metadata/model_settings.config')||
     !Object.hasOwn(members,'3D/_rels/3dmodel.model.rels')||
     names.filter(n=>n.startsWith('3D/')&&n.endsWith('.model')).length!==3)reject();
  const decode=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const encode=new TextEncoder();
  const original=decode.decode(members[MAIN]);
  if(!equalBytes(encode.encode(original),members[MAIN]))reject();
  members[MAIN]=encode.encode(edit(original));
  const result=zipSync(members,{level:6});
  const checked=await preflight3mfZipVerified(result);
  if(checked.entries!==summary.entries)reject();
  return result;
}

export async function preserveNativeSourceTranslation(source,{index,before,after,optIn}={}){
  translationDelta(before,after);
  return preserveNativeSource(source,optIn,xml=>translateMainXml(xml,index,translationDelta(before,after)));
}

export async function preserveNativeSourceRotation(source,{index,axis,degrees,optIn}={}){
  return preserveNativeSource(source,optIn,xml=>rotateMainXml(xml,index,axis,degrees));
}

export async function preserveNativeSourceScale(source,{index,factors,optIn}={}){
  return preserveNativeSource(source,optIn,xml=>scaleMainXml(xml,index,factors));
}

// Atomic bounded composition in the fixed order scale -> rotate -> translate.
// Explicit neutral components are allowed for UI callers; malformed inputs,
// unsupported nonzero edits and a completely unchanged request are refused.
// Every actual edit is validated; ZIP is rebuilt only after all succeed.
export async function preserveNativeSourceComposite(source,{index,factors,axis,degrees,delta,optIn}={}){
  if(!Array.isArray(factors)||factors.length!==3||
     Array.from(factors).some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0.75||v>1.25)||
     !['x','y','z'].includes(axis)||typeof degrees!=='number'||!Number.isFinite(degrees)||
     (degrees!==0&&(Math.abs(degrees)<1||Math.abs(degrees)>30))||
     !Array.isArray(delta)||delta.length!==3||
     Array.from(delta).some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1000))reject();
  const scale=factors.some(v=>v!==1),rotate=degrees!==0,translate=delta.some(v=>v!==0);
  if(!scale&&!rotate&&!translate)reject();
  return preserveNativeSource(source,optIn,xml=>{
    let result=xml;
    if(scale)result=scaleMainXml(result,index,factors);
    if(rotate)result=rotateMainXml(result,index,axis,degrees);
    if(translate)result=translateMainXml(result,index,delta);
    return result;
  });
}

// Atomic translation of one or both distinct builds in the bounded source.
// Validate the entire request before touching the original archive.
export async function preserveNativeSourceTranslations(source,{changes,optIn}={}){
  if(!Array.isArray(changes)||changes.length<1||changes.length>2)reject();
  const validated=Array.from(changes,change=>{
    if(!change||![0,1].includes(change.index)||!Array.isArray(change.delta)||
       change.delta.length!==3||Array.from(change.delta).some(v=>
         typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1000)||
       change.delta.every(v=>v===0))reject();
    return {index:change.index,delta:[...change.delta]};
  });
  if(new Set(validated.map(c=>c.index)).size!==validated.length)reject();
  return preserveNativeSource(source,optIn,xml=>{
    let result=xml;
    for(const {index,delta} of validated)result=translateMainXml(result,index,delta);
    return result;
  });
}

// Bounded Prepare single-axis rotation after optional world-axis scale: require the viewer's original pivot
// to agree with the source build anchor before composing a rotation.
// Translations alone retain the previous lexical path.
export async function preserveNativeSourceRigidZ(source,{changes,optIn,fullRotation=false}={}){
  if(!Array.isArray(changes)||changes.length<1||changes.length>2)reject();
  const vector=(v,limit)=>Array.isArray(v)&&v.length===3&&
    Array.from(v).every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=limit);
  const validated=Array.from(changes,change=>{
    if(!change||![0,1].includes(change.index)||!vector(change.delta,1000)||
       !vector(change.pivot,1e6)||typeof change.degrees!=='number'||
       !Number.isFinite(change.degrees)||
       (change.axis!==undefined&&!['x','y','z'].includes(change.axis))||
       (change.factor!==undefined&&(typeof change.factor!=='number'||!Number.isFinite(change.factor)||change.factor<0.5||change.factor>1.5))||
       (change.factors!==undefined&&(change.factor!==undefined||!vector(change.factors,1.5)||change.factors.some(v=>v<0.5)))||
       (change.degrees!==0&&(Math.abs(change.degrees)<0.1||Math.abs(change.degrees)>180))||
       (change.relativeLinear===undefined&&change.rotationXY===undefined&&change.rotationXYZ===undefined&&change.degrees===0&&(change.factor??1)===1&&(change.factors??[1,1,1]).every(v=>v===1)&&change.delta.every(v=>v===0)))reject();
    const factors=change.factors?[...change.factors]:Array(3).fill(change.factor??1);
    const axis=change.axis??"z";
    const xy=change.rotationXY;
    if(xy!==undefined&&(!Array.isArray(xy)||xy.length!==2||
       Array.from(xy).some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)<1)||
       Math.abs(xy[0])+Math.abs(xy[1])>60||change.degrees!==0||axis!=='z'))reject();
    const xyz=change.rotationXYZ;
    if(xyz!==undefined&&(!Array.isArray(xyz)||xyz.length!==3||
       Array.from(xyz).some(v=>typeof v!=='number'||!Number.isFinite(v)||(v!==0&&Math.abs(v)<1))||
       xyz.filter(v=>v!==0).length<2||
       xyz.reduce((sum,v)=>sum+Math.abs(v),0)>60||xy!==undefined||
       change.degrees!==0||axis!=='z'))reject();
    let relativeLinear=null;
    if(change.relativeLinear!==undefined){
      if(fullRotation!==true||axis!=='z'||change.degrees!==0||xy!==undefined||xyz!==undefined||factors.some(v=>v!==1))reject();
      relativeLinear=validatePrepareRelativeLinear(change.relativeLinear);
      // Exact identity is not a linear edit. Do not rewrite the original
      // linear tokens for a translation-only request, or accept a no-op.
      // No epsilon here: small real rotations must not be discarded.
      if(relativeLinear.every((v,i)=>v===(i%4===0?1:0))){
        if(change.delta.every(v=>v===0))reject();
        relativeLinear=null;
      }
    }
    return {index:change.index,delta:[...change.delta],pivot:[...change.pivot],axis,degrees:change.degrees,factors,rotationXY:xy===undefined?null:[...xy],rotationXYZ:xyz===undefined?null:[...xyz],relativeLinear};
  });
  if(new Set(validated.map(c=>c.index)).size!==validated.length)reject();
  return preserveNativeSource(source,optIn,xml=>{
    let result=xml;
    for(const {index,delta,pivot,axis,degrees,factors,rotationXY,rotationXYZ,relativeLinear} of validated){
      const scale=factors.some(v=>v!==1);
      if(degrees!==0||scale||rotationXY||rotationXYZ||relativeLinear){
        // Inspect the original XML anchor; do not infer it from mesh bounds.
        editMainXml(result,index,(_tokens,numbers)=>{
          if(pivot.some((v,i)=>Math.abs(v-numbers[9+i])>1e-6))reject();
        });
      }
      // Only this verified Prepare path admits the wider experimental bounds.
      if(relativeLinear)result=editMainXml(result,index,(tokens,numbers)=>{
        for(let j=0;j<9;j+=3){
          const values=applyPrepareRelativeLinear(relativeLinear,numbers.slice(j,j+3));
          for(let k=0;k<3;k++)tokens[j+k]=String(values[k]);
        }
        const [a,b,c,d,e,f,g,h,i]=tokens.slice(0,9).map(Number);
        if(Math.abs(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g))<1e-10)reject();
      });
      if(scale)result=scaleMainXmlWithin(result,index,factors,0.5,1.5);
      if(degrees!==0)result=rotateMainXmlWithin(result,index,axis,degrees,180,0.1);
      // Column-vector Rx * Ry: apply world Y first, then world X.
      if(rotationXY){
        result=rotateMainXmlWithin(result,index,'y',rotationXY[1],60);
        result=rotateMainXmlWithin(result,index,'x',rotationXY[0],60);
      }
      // Column-vector Rx * Ry * Rz: apply Z, Y, X in that order.
      if(rotationXYZ){
        for(const k of [2,1,0])if(rotationXYZ[k]!==0)result=rotateMainXmlWithin(result,index,['x','y','z'][k],rotationXYZ[k],60);
      }
      if(delta.some(v=>v!==0))result=translateMainXml(result,index,delta);
    }
    return result;
  });
}
