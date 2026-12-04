import {createConcaveLSectionWitness,createRotatedConcaveLSectionWitness,createRectangularHoleSectionWitness,createRotatedRectangularHoleSectionWitness,inspectRotatedRectangularHoleWallDeposition} from './diagnose-concave-core-sections.mjs';
import assert from 'node:assert/strict';
import {createConvexSectionWitness,createMultiLevelConvexSectionWitness,inspectMultiLevelInteriorDeposition,inspectSlopedInteriorDeposition,createBoundedSlopedPoseWitness,createBoundedMultiLevelPoseWitness,createBoundedConcaveLPoseWitness,createBoundedRectangularHolePoseWitness} from './diagnose-sloped-core-sections.mjs';
import {insideSyntheticPolygon} from './synthetic-3mf-pose.mjs';

// Analytic expectations from the separately authored fixture dimensions,
// not from native output or the intersection/hull implementation.
export function checkSlopedCoreSections(facets) {
  assert.equal(facets.length,20);
  const groups=[facets.slice(0,8),facets.slice(8)];
  const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6, a+' != '+b);
  const check=(w,t,h,expected,area,dx=0,dy=0)=>{
    const section=w.sectionAt(t*h);
    assert.equal(section.polygon.length,expected.length);
    close(section.areaMm2,area);
    for(const [x,y] of expected)
      assert.ok(section.polygon.some(p=>Math.hypot(p[0]-x-dx,p[1]-y-dy)<1e-6),'Missing analytic corner');
    // The returned ring must be CCW for endpoint containment.
    assert.ok(insideSyntheticPolygon(expected.reduce((s,p)=>s+p[0],0)/expected.length+dx,
      expected.reduce((s,p)=>s+p[1],0)/expected.length+dy,section.polygon,0));
  };
  const tri=createConvexSectionWitness(groups[0]);
  const square=createConvexSectionWitness(groups[1]);
  const moved=createConvexSectionWitness(groups[0].map(f=>f.map(([x,y,z])=>[x+25,y+15,z])));
  assert.deepEqual(tri.zBoundsMm,[0,12]);
  assert.deepEqual(square.zBoundsMm,[0,14]);
  for(const t of [0,0.25,0.5,0.75,1]){
    const triangle=[[152+2*t,91+2*t],[164-4*t,91+2*t],[152+2*t,101-3*t]];
    const box=[[90+4*t,90+4*t],[106-4*t,90+4*t],[106-4*t,106-4*t],[90+4*t,106-4*t]];
    check(tri,t,12,triangle,60*(1-t/2)**2);
    check(moved,t,12,triangle,60*(1-t/2)**2,25,15);
    check(square,t,14,box,(16-8*t)**2);
  }
  // Independently verify affine cross-sections: positive XY determinant
  // scales area, while the Z scale changes the section sampling height.
  const affinePoint=([x,y])=>{
    const u=(x-150)*0.75,v=(y-90)*1.25;
    return [205+Math.sqrt(3)*u/2-v/2,135+u/2+Math.sqrt(3)*v/2];
  };
  const affine=createConvexSectionWitness(groups[0].map(f=>f.map(([x,y,z])=>[...affinePoint([x,y]),z*0.8])));
  close(affine.zBoundsMm[1],9.6);
  for(const t of [0,0.25,0.5,0.75,1]){
    const triangle=[[152+2*t,91+2*t],[164-4*t,91+2*t],[152+2*t,101-3*t]];
    check(affine,t,affine.zBoundsMm[1],triangle.map(affinePoint),60*(1-t/2)**2*0.75*1.25);
  }
  // Pose guard controls: both geometry and the fixed-layer diagnostic bounds.
  const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  const builds=[{key:1,matrix:matrix(150,90)},{key:2,matrix:matrix(90,90)}];
  const project=createBoundedSlopedPoseWitness(groups,builds);
  assert.deepEqual(project(builds),groups);
  const changed=m=>[{...builds[0],matrix:m},builds[1]];
  assert.deepEqual(project(changed(matrix(175,105)))[0],groups[0].map(f=>f.map(([x,y,z])=>[x+25,y+15,z])));
  const c=Math.cos(Math.PI/6),s=Math.sin(Math.PI/6);
  const transformed=project(changed([0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,0,0,0.8,0,77,7,0,1]));
  for(let i=0;i<groups[0].length;i++)for(let j=0;j<3;j++){
    const [x,y,z]=groups[0][i][j],expected=[...affinePoint([x,y]),z*0.8];
    transformed[0][i][j].forEach((v,k)=>close(v,expected[k]));
  }
  assert.deepEqual(transformed[1],groups[1]);
  const bad=next=>assert.throws(()=>project(next),/Unsupported bounded sloped pose/);
  const tweak=(index,value)=>{const m=matrix(150,90);m[index]=value;return changed(m);};
  bad(changed(matrix(90,90))); // overlap
  bad(changed(matrix(235,90))); // vertex outside the bed margin
  bad(changed(matrix(110,90))); // only 6 mm between AABBs
  bad(tweak(4,0.2)); // shear
  bad(tweak(0,-1)); // reflection
  bad(tweak(14,1)); // lifted from bed
  bad(tweak(10,0.81)); // off the fixed 0.2 mm layer grid
  bad(tweak(10,0.5)); // outside scale range
  bad([builds[1],builds[0]]); // reordered keys
  bad([builds[0],{...builds[1],key:1}]);
  bad(tweak(0,NaN));
  assert.throws(()=>createBoundedSlopedPoseWitness(groups,changed(matrix(150.1,90))),/Unsupported bounded sloped pose/);
  // Returned geometry must not alias captured source geometry.
  transformed[0][0][0][0]=0;
  assert.deepEqual(project(builds),groups);
  console.log('PASS: bounded sloped pose guard accepts independent affine geometry and refuses overlap, bed, shear, reflection and layer-grid violations');
  // A stroke fitting the bottom footprint must not be mistaken for an
  // upper-layer stroke. Translation must invalidate the old coordinates.
  const insideStroke=(a,b,section)=>[a,b].every(p=>insideSyntheticPolygon(...p,section.polygon,0));
  assert.ok(insideStroke([153,92],[162,92],tri.sectionAt(0)));
  assert.equal(insideStroke([153,92],[162,92],tri.sectionAt(9)),false);
  assert.ok(insideStroke([155,94],[157,94],tri.sectionAt(9)));
  assert.equal(insideStroke([155,94],[157,94],moved.sectionAt(9)),false);
  assert.ok(insideStroke([180,109],[182,109],moved.sectionAt(9)));
  assert.equal(tri.sectionAt(-0.01),null);
  assert.equal(tri.sectionAt(12.01),null);
  assert.throws(()=>tri.sectionAt(NaN),/Invalid section height/);
  const reject=fs=>assert.throws(()=>createConvexSectionWitness(fs),/Unsupported bounded convex section mesh/);
  reject(groups[0].slice(1));
  reject([...groups[0],groups[0][0]]);
  reject(groups[0].map(([a,b,c])=>[a,c,b]));
  reject(groups[0].map((f,i)=>i===0?[f[0],f[0],f[2]]:f));
  reject(groups[0].map(f=>f.map(p=>p[2]===12&&p[0]===154?[p[0],p[1],11]:p)));
  reject(groups[1].map(f=>f.map(p=>p[0]===106&&p[1]===106&&p[2]===0?[94,94,0]:p)));
  reject(groups[0].concat(groups[1]));
  // Small modal G-code controls for actual parsed planar extrusion.
  const makeGcode=(omit=false)=>{
    const out=['G90','M83'];
    for(let i=5;i<=70;i++){
      const z=i/5;
      if(i===20&&omit)continue;
      const strokes=[[[97,97],[99,97]]];
      if(i<=60)strokes.push([[156,94],[157,94]]);
      for(const [a,b] of strokes){
        out.push('G0 X'+a[0]+' Y'+a[1]+' Z'+z);
        out.push('G1 X'+b[0]+' Y'+b[1]+' E0.1');
      }
    }
    return out.join('\n');
  };
  const valid=makeGcode();
  const result=inspectSlopedInteriorDeposition(valid,groups);
  assert.deepEqual(result.map(r=>r.layers),[56,66]);
  assert.throws(()=>inspectSlopedInteriorDeposition(makeGcode(true),groups),/continuity mismatch/);
  assert.throws(()=>inspectSlopedInteriorDeposition(valid+'\nG0 X153 Y92 Z9\nG1 X162 Y92 E0.1',groups),/Unexpected sloped interior/);
  assert.throws(()=>inspectSlopedInteriorDeposition(valid+'\nG0 X156 Y94 Z13\nG1 X157 Y94 E0.1',groups),/Unexpected sloped interior/);
  assert.throws(()=>inspectSlopedInteriorDeposition(valid,[groups[0].map(f=>f.map(([x,y,z])=>[x+25,y+15,z])),groups[1]]),/Unexpected sloped interior/);
  console.log('PASS: sloped midpoint deposition controls reject gaps, stale base footprint, stale pose and overheight strokes');
  console.log('PASS: independent sloped Core triangle-plane sections at five heights, analytic areas/corners, translated and stale-footprint controls, invalid mesh refusal');
}

// Independent three-ring convex fixture: square lower cap (8 mm), wider
// middle ring (16 mm), square upper cap (8 mm). The analytic half-width
// is 4+2*z/3 below z=6 and 12-2*z/3 above it.
export function checkMultiLevelConvexSections() {

  const build=(radii)=>{
    const rings=radii.map((r,k)=>[[-r,-r],[r,-r],[r,r],[-r,r]]
      .map(([x,y])=>[100+x,100+y,6*k]));
    const facets=[];
    for(let k=0;k<rings.length-1;k++)for(let i=0;i<4;i++){
      const j=(i+1)%4,a=rings[k],b=rings[k+1];
      facets.push([a[i],a[j],b[j]],[a[i],b[j],b[i]]);
    }
    const a=rings[0],b=rings.at(-1);
    facets.push([a[0],a[2],a[1]],[a[0],a[3],a[2]],
      [b[0],b[1],b[2]],[b[0],b[2],b[3]]);
    return facets;
  };
  const facets=build([4,8,4]);
  assert.equal(facets.length,20);
  const w=createMultiLevelConvexSectionWitness(facets);
  assert.deepEqual(w.zBoundsMm,[0,12]);
  const check=(w,z,r,cx=100,cy=100,sx=1,sy=1)=>{
    const section=w.sectionAt(z);
    assert.equal(section.polygon.length,4);
    assert.ok(Math.abs(section.areaMm2-4*r*r*sx*sy)<1e-6);
    for(const x of [-r,r])for(const y of [-r,r])
      assert.ok(section.polygon.some(p=>Math.hypot(p[0]-cx-sx*x,p[1]-cy-sy*y)<1e-6));
  };
  for(const z of [0,1.5,3,5.9,6,6.1,9,10.5,12]){
    const r=8-2*Math.abs(z-6)/3;
    check(w,z,r);
    const affine=createMultiLevelConvexSectionWitness(facets.map(f=>f.map(([x,y,h])=>
      [180+0.75*(x-100),130+1.25*(y-100),0.8*h])));
    check(affine,z*0.8,r,180,130,0.75,1.25);
  }
  assert.equal(w.sectionAt(-0.01),null);
  assert.equal(w.sectionAt(12.01),null);
  // The previously admitted two-level runtime path must remain closed.
  const reject=fs=>assert.throws(()=>createMultiLevelConvexSectionWitness(fs),/Unsupported bounded convex section mesh/);
  assert.throws(()=>createConvexSectionWitness(facets),/Unsupported bounded convex section mesh/);
  reject(build([8,4,8])); // nonconvex waist
  reject(facets.slice(1)); // open edge
  reject([...facets,facets[0]]); // duplicate face
  reject(facets.map(([a,b,c])=>[a,c,b])); // inward orientation
  reject(build([4,8])); // old two-level geometry is not this experiment
  // A center-only toolpath could pass mere containment. Require the
  // independent perimeter extents on both slopes and the wider ring.
  const groups=[facets,facets.map(f=>f.map(([x,y,z])=>[x+50,y,z]))];
  // Independent multilevel pose guard. The old gate stays strict.
  const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  const builds=[{key:1,matrix:matrix(100,100)},{key:2,matrix:matrix(150,100)}];
  const project=createBoundedMultiLevelPoseWitness(groups,builds);
  assert.deepEqual(project(builds),groups);
  assert.throws(()=>createBoundedSlopedPoseWitness(groups,builds),/Unsupported bounded convex section mesh/);
  const changed=m=>[{...builds[0],matrix:m},builds[1]];
  assert.deepEqual(project(changed(matrix(100.25,125.5)))[0],
    groups[0].map(f=>f.map(([x,y,z])=>[x+0.25,y+25.5,z])));
  const c=Math.sqrt(3)/2,s=0.5;
  const affine=project(changed([0.75*c,0.75*s,0,0,-1.25*s,1.25*c,0,0,0,0,1.1,0,80-128,140-128,0,1]));
  for(let i=0;i<facets.length;i++)for(let j=0;j<3;j++){
    const [x,y,z]=facets[i][j],u=(x-100)*0.75,v=(y-100)*1.25;
    const expected=[80+c*u-s*v,140+s*u+c*v,z*1.1];
    affine[0][i][j].forEach((n,k)=>assert.ok(Math.abs(n-expected[k])<1e-6));
  }
  assert.deepEqual(affine[1],groups[1]);
  const bad=next=>assert.throws(()=>project(next),/Unsupported bounded sloped pose/);
  const tweak=(i,v)=>{const m=matrix(100,100);m[i]=v;return changed(m);};
  bad(changed(matrix(150,100))); // overlap
  bad(changed(matrix(125,100))); // AABB gap 9 mm
  bad(changed(matrix(20,100))); // full footprint outside bed margin
  bad(tweak(4,0.2)); // shear
  bad(tweak(0,-1)); // reflection
  bad(tweak(14,1)); // lifted
  bad(tweak(10,0.81)); // off layer grid
  bad(tweak(10,0.5)); // outside scale limits
  bad(tweak(0,NaN));
  bad([builds[1],builds[0]]);
  bad([builds[0],{...builds[1],key:1}]);
  assert.throws(()=>createBoundedMultiLevelPoseWitness(groups,changed(matrix(100.1,100))),/Unsupported bounded sloped pose/);
  affine[0][0][0][0]=0;
  assert.deepEqual(project(builds),groups);
  console.log('PASS: independent multilevel pose guard accepts affine and restore; rejects overlap, clearance, bed, shear, reflection, lift, layer grid and key violations');
  const gcode=(mode='valid')=>{
    const out=['G90','M83'];
    for(let k=5;k<=60;k++){
      if(mode==='gap'&&k===30)continue;
      const z=k/5, r=8-2*Math.abs(z-0.1-6)/3-0.25;
      for(const cx of [100,150]){
        const h=mode==='center'?1:mode==='narrow'?Math.min(r,3.75):r;
        const corners=[[-h,-h],[h,-h],[h,h],[-h,h],[-h,-h]];
        out.push('G0 X'+(cx-h)+' Y'+(100-h)+' Z'+z);
        for(const [x,y] of corners.slice(1))out.push('G1 X'+(cx+x)+' Y'+(100+y)+' E0.1');
      }
    }
    return out.join('\n');
  };
  const evidence=inspectMultiLevelInteriorDeposition(gcode(),groups);
  assert.deepEqual(evidence.map(r=>r.layers),[56,56]);
  for(const region of evidence){
    assert.equal(region.extentSamples.length,3);
    assert.ok(region.extentSamples[1].xySpanMm[0]>region.extentSamples[0].xySpanMm[0]+4);
    assert.ok(region.extentSamples[1].xySpanMm[0]>region.extentSamples[2].xySpanMm[0]+4);
  }
  for(const mode of ['center','narrow'])assert.throws(()=>inspectMultiLevelInteriorDeposition(gcode(mode),groups),/extent mismatch/);
  assert.throws(()=>inspectMultiLevelInteriorDeposition(gcode('gap'),groups),/continuity mismatch|Missing multilevel/);
  assert.throws(()=>inspectMultiLevelInteriorDeposition(gcode()+'\nG0 X95 Y100 Z13\nG1 X105 Y100 E0.1',groups),/Unexpected sloped interior/);
  assert.throws(()=>inspectSlopedInteriorDeposition(gcode(),groups),/Unsupported bounded convex section mesh/);
  console.log('PASS: multilevel deposition rejects center-only, missing wider ring, missing layer and overheight controls');
  console.log('PASS: independent multilevel convex sections at caps, middle ring and both slopes, affine analytic areas/corners, concave/open/duplicate/inward refusal and unchanged two-level gate');
}


export function checkConcaveLSections() {
  checkRectangularHoleSections();
  // Independently triangulate the known L outline, with the reentrant corner
  // as the fan root. 14*5 + 6*7 = 112 mm², not the convex hull's 140 mm².
  const ring=[[0,0],[14,0],[14,5],[6,5],[6,12],[0,12]];
  const build=(fx=1,fy=1,dx=0,dy=0)=>{
    const a=ring.map(([x,y])=>[dx+fx*x,dy+fy*y,0]),b=a.map(([x,y])=>[x,y,12]);
    const fs=[];
    for(let i=0;i<6;i++){const j=(i+1)%6;fs.push([a[i],a[j],b[j]],[a[i],b[j],b[i]]);}
    for(const [i,j,k] of [[3,4,5],[3,5,0],[3,0,1],[3,1,2]])fs.push([a[i],a[k],a[j]],[b[i],b[j],b[k]]);
    return fx*fy<0?fs.map(([a,b,c])=>[a,c,b]):fs;
  };
  const fs=build(),w=createConcaveLSectionWitness(fs);
  assert.deepEqual(w.zBoundsMm,[0,12]);
  for(const z of [0,0.1,6,11.9,12]){
    const s=w.sectionAt(z);assert.equal(s.areaMm2,112);assert.equal(s.polygon.length,6);
    assert.ok(w.containsStroke(z,[1,10],[5,10]));
    assert.ok(w.containsStroke(z,[8,1],[13,4]));
    assert.ok(w.containsStroke(z,[6,5],[6,12])); // boundary
    assert.equal(w.containsStroke(z,[2,10],[12,2]),false); // endpoints valid, chord crosses notch
    assert.equal(w.containsStroke(z,[8,8],[9,9]),false);
  }
  for(const [fx,fy] of [[-1,1],[1,-1],[-1,-1],[1,1]]){
    const v=createConcaveLSectionWitness(build(fx,fy,100,120)),p=([x,y])=>[100+fx*x,120+fy*y];
    assert.equal(v.sectionAt(6).areaMm2,112);
    assert.ok(v.containsStroke(6,p([8,1]),p([13,4])));
    assert.equal(v.containsStroke(6,p([2,10]),p([12,2])),false);
  }
  assert.equal(w.sectionAt(-0.1),null);
  assert.equal(w.sectionAt(12.1),null);
  assert.equal(w.containsStroke(13,[1,1],[2,2]),false);
  assert.equal(w.containsStroke(6,[NaN,1],[2,2]),false);
  assert.throws(()=>w.sectionAt(NaN),/Invalid section height/);
  const reject=f=>assert.throws(()=>createConcaveLSectionWitness(f),/Unsupported bounded concave L prism/);
  reject(fs.slice(1));reject([...fs.slice(1),fs[1]]);
  reject(fs.map(([a,b,c])=>[a,c,b]));
  reject(fs.map((f,i)=>i===0?[f[0],f[2],f[1]]:f));
  reject(fs.map(f=>f.map(([x,y,z])=>[x===6&&y===5?7:x,y,z])));
  reject(fs.map(f=>f.map(([x,y,z])=>[x,y,z===12&&x===14?11:z])));
  // Independently transform the analytic L: positive anisotropic scale
  // followed by a proper Z rotation, including near-axis and reversed axes.
  for(const angle of [0,0.001,17,30,90,137,225,359.999]){
    const t=angle*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
    const p=([x,y])=>[180.25+1.25*c*x-0.75*s*y,115.5+1.25*s*x+0.75*c*y];
    const rotated=build().map(f=>f.map(([x,y,z])=>[...p([x,y]),z*1.1]));
    const v=createRotatedConcaveLSectionWitness(rotated);
    for(const z of [0,6,13.2]){
      const section=v.sectionAt(z);
      assert.ok(Math.abs(section.areaMm2-105)<1e-6);
      for(const q of ring.map(p))assert.ok(section.polygon.some(r=>Math.hypot(r[0]-q[0],r[1]-q[1])<1e-6));
      assert.ok(v.containsStroke(z,p([1,10]),p([5,10])));
      assert.ok(v.containsStroke(z,p([6,5]),p([6,12])));
      assert.equal(v.containsStroke(z,p([2,10]),p([12,2])),false);
      assert.equal(v.containsStroke(z,p([8,8]),p([9,9])),false);
    }
    assert.equal(v.containsStroke(14,p([1,1]),p([2,2])),false);
    assert.equal(v.containsStroke(6,[NaN,0],p([1,1])),false);
    if(angle===30)assert.throws(()=>createConcaveLSectionWitness(rotated),/Unsupported bounded concave L prism/);
    // Changing returned or caller-owned geometry cannot change the witness.
    v.sectionAt(6).polygon[0][0]=999;
    rotated[0][0][0]=999;
    assert.ok(v.containsStroke(6,p([1,10]),p([5,10])));
  }
  const rejectRotated=f=>assert.throws(()=>createRotatedConcaveLSectionWitness(f),/Unsupported bounded rotated concave L prism/);
  rejectRotated(build().map(f=>f.map(([x,y,z])=>[x+0.2*y,y,z]))); // shear
  rejectRotated(build().map(f=>f.map(([x,y,z])=>[x+z/12,y,z]))); // tilted side
  rejectRotated(build().map(([a,b,c])=>[a,c,b])); // inward
  rejectRotated(build().slice(1)); // open mesh
  console.log('PASS: independent rotated L sections, analytic area/corners and complete notch chords at eight angles; shear, tilt, inward and open mesh refusal; old gate unchanged');
  // The source, projected pose and independent analytic geometry must agree.
  // Reject invalid poses before the CI-owned native relay can receive them.
  const source=[build(1,1,150,90),build(-1,-1,90,90)];
  const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  const builds=[{key:1,matrix:matrix(150,90)},{key:2,matrix:matrix(90,90)}];
  const project=createBoundedConcaveLPoseWitness(source,builds);
  assert.deepEqual(project(builds),source);
  const c=Math.sqrt(3)/2,sn=0.5;
  const affine=[1.25*c,1.25*sn,0,0,-0.75*sn,0.75*c,0,0,0,0,1.1,0,77,7,0,1];
  const changed=m=>[{...builds[0],matrix:m},builds[1]];
  const actual=project(changed(affine));
  const expected=source[0].map(f=>f.map(([x,y,z])=>
    [205+1.25*c*(x-150)-0.75*sn*(y-90),135+1.25*sn*(x-150)+0.75*c*(y-90),1.1*z]));
  assert.ok(actual[0].flat(2).every((v,i)=>Math.abs(v-expected.flat(2)[i])<1e-6));
  assert.deepEqual(actual[1],source[1]);
  assert.ok(Math.abs(createRotatedConcaveLSectionWitness(actual[0]).sectionAt(6).areaMm2-105)<1e-6);
  const bad=next=>assert.throws(()=>project(next),/Unsupported bounded concave pose/);
  const withValue=(i,v)=>{const m=matrix(150,90);m[i]=v;return changed(m);};
  for(const [i,v] of [[0,-1],[0,1.6],[4,0.2],[2,0.01],[10,0.75],[10,0.93],[14,1],[0,NaN]])bad(withValue(i,v));
  bad(changed(matrix(80,90))); // overlap
  bad(changed(matrix(99.75,90))); // less than 10 mm clearance
  bad(changed(matrix(230,90))); // outside bounded bed
  assert.deepEqual(project(changed(matrix(100,90)))[1],source[1]); // exact clearance
  bad([builds[1],builds[0]]);
  bad([builds[0],{...builds[1],key:1}]);
  assert.throws(()=>createBoundedConcaveLPoseWitness(source,[builds[0],{...builds[1],key:1}]),/Unsupported bounded concave pose/);
  assert.throws(()=>createBoundedConcaveLPoseWitness([source[0].slice(1),source[1]],builds),/Unsupported bounded concave L prism/);
  assert.throws(()=>createBoundedSlopedPoseWitness(source,builds),/Unsupported bounded convex section mesh/);
  assert.throws(()=>createBoundedMultiLevelPoseWitness(source,builds),/Unsupported bounded convex section mesh/);
  const baseline=project(builds);
  actual[0][0][0][0]=999;source[0][0][0][0]=999;
  assert.deepEqual(project(builds),baseline);
  console.log('PASS: independent bounded concave pose accepts affine, fixed sibling and restore; refuses clearance, overlap, bed, shear, reflection, lift, layer grid and key violations');
  // Witness must own its geometry and leave the previous convex gate closed.
  if(createConvexSectionWitness)assert.throws(()=>createConvexSectionWitness(fs),/Unsupported bounded convex section mesh/);
  const s=w.sectionAt(6);s.polygon[0][0]=999;fs[0][0][0]=999;
  assert.equal(w.sectionAt(6).areaMm2,112);assert.ok(w.containsStroke(6,[1,1],[2,2]));
  console.log('PASS: independent bounded concave L sections, reflected orientations, notch-crossing chord refusal and unchanged convex gate');
}


// Analytic off-center rectangular through-hole: 20*16 - 8*6 = 272 mm².
function checkRectangularHoleSections() {
  const build=(alternate=false)=>{
    const o=[[0,0],[20,0],[20,16],[0,16]],h=[[4,3],[12,3],[12,9],[4,9]];
    const rings=[o,h].flatMap(r=>[0,12].map(z=>r.map(p=>[...p,z])));
    const [ob,ot,hb,ht]=rings,fs=[];
    const quad=(a,b,c,d)=>fs.push(...(alternate?[[a,b,d],[b,c,d]]:[[a,b,c],[a,c,d]]));
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      quad(ot[i],ot[j],ht[j],ht[i]);quad(ob[i],hb[i],hb[j],ob[j]);
      quad(ob[i],ob[j],ot[j],ot[i]);quad(hb[i],ht[i],ht[j],hb[j]);
    }
    return fs;
  };
  for(const alternate of [false,true]){
    const fs=build(alternate),w=createRectangularHoleSectionWitness(fs.slice().reverse());
    assert.deepEqual(w.zBoundsMm,[0,12]);
    for(const z of [0,1,6,12]){
      const section=w.sectionAt(z);
      assert.equal(section.areaMm2,272);
      assert.deepEqual(section.polygon,[[0,0],[20,0],[20,16],[0,16]]);
      assert.deepEqual(section.holes,[[[4,9],[12,9],[12,3],[4,3]]]);
      assert.ok(w.containsStroke(z,[1,1],[19,1]));
      assert.ok(w.containsStroke(z,[4,3],[12,3])); // boundary
      assert.ok(w.containsStroke(z,[1,6],[6,1])); // touches only corner
      assert.equal(w.containsStroke(z,[1,6],[19,6]),false);
      assert.equal(w.containsStroke(z,[8,1],[8,15]),false);
      assert.equal(w.containsStroke(z,[1,1],[19,15]),false);
      assert.equal(w.containsStroke(z,[6,5],[6,5]),false);
      assert.equal(w.containsStroke(z,[-1,1],[2,1]),false);
      assert.equal(w.containsStroke(z,[NaN,1],[2,1]),false);
    }
    assert.equal(w.sectionAt(-0.1),null);assert.equal(w.sectionAt(12.1),null);
    assert.equal(w.containsStroke(13,[1,1],[2,1]),false);
    assert.throws(()=>w.sectionAt(NaN),/Invalid section height/);
    const copy=w.sectionAt(6);copy.holes[0][0][0]=999;
    fs[0][0][0]=999;assert.equal(w.sectionAt(6).holes[0][0][0],4);
  }
  const fs=build(),reject=f=>assert.throws(()=>createRectangularHoleSectionWitness(f),/Unsupported bounded rectangular hole prism/);
  reject(fs.slice(1));
  reject([...fs.slice(1),fs[1]]);
  reject(fs.map(([a,b,c])=>[a,c,b]));
  reject(fs.map((f,i)=>i===0?[[4,3,12],[12,3,12],[12,9,12]]:f)); // filled hole
  reject(fs.map(f=>f.map(([x,y,z])=>[x===4?0:x,y,z]))); // touching outer boundary
  reject(fs.map(f=>f.map(([x,y,z])=>[x,y,z===12&&x===4?11:z]))); // non-upright
  assert.throws(()=>createConcaveLSectionWitness(fs),/Unsupported bounded concave L prism/);
  assert.throws(()=>createConvexSectionWitness(fs),/Unsupported bounded convex section mesh/);
  console.log('PASS: independent rectangular through-hole section, two cap diagonals, analytic area, hole-crossing chord and invalid topology refusal');
  // Independently transform the fixture and analytic test points; the witness
  // must recover its frame from the mesh, not the test's known angle.
  for(const angle of [0,0.001,17,30,90,137,225,359.999]){
    const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
    const xy=([x,y])=>[120+c*1.25*x-s*0.75*y,80+s*1.25*x+c*0.75*y];
    const rotated=build().map(f=>f.map(([x,y,z])=>[...xy([x,y]),z]));
    const w=createRotatedRectangularHoleSectionWitness(rotated);
    const section=w.sectionAt(6);
    assert.ok(Math.abs(section.areaMm2-255)<1e-7);
    for(const [actual,expected] of [[section.polygon,[[0,0],[20,0],[20,16],[0,16]]],
      [section.holes[0],[[4,3],[12,3],[12,9],[4,9]]]]){
      for(const p of expected.map(xy))assert.ok(actual.some(q=>Math.hypot(p[0]-q[0],p[1]-q[1])<1e-7));
    }
    for(const [a,b,ok] of [[[1,1],[19,1],true],[[4,3],[12,3],true],
      [[1,6],[19,6],false],[[8,1],[8,15],false],[[6,5],[6,5],false],
      [[-1,1],[2,1],false]])assert.equal(w.containsStroke(6,xy(a),xy(b)),ok);
    const edgeStrokes=[[[4,2.7],[12,2.7]],[[12.3,3],[12.3,9]],
      [[12,9.3],[4,9.3]],[[3.7,9],[3.7,3]]].map(([a,b])=>{
      const [x1,y1]=xy(a),[x2,y2]=xy(b);return {x1,y1,x2,y2};
    });
    assert.ok(w.localInnerEdgeCoverage(6,edgeStrokes).every(v=>Math.abs(v-1)<1e-8));
    assert.ok(w.localInnerEdgeCoverage(6,edgeStrokes.slice(1)).some(v=>v===0));
    const copy=w.sectionAt(6);copy.holes[0][0][0]=999;
    assert.ok(w.sectionAt(6).holes[0][0][0]!==999);
  }
  const rejectRotated=f=>assert.throws(()=>createRotatedRectangularHoleSectionWitness(f),/Unsupported bounded rotated rectangular hole prism/);
  rejectRotated(fs.map(f=>f.map(([x,y,z])=>[x+0.1*y,y,z])));
  rejectRotated(fs.map(f=>f.map(([x,y,z])=>[x+0.1*z,y,z])));
  rejectRotated(fs.slice(1));rejectRotated(fs.map(([a,b,c])=>[a,c,b]));
  const oblique=fs.map(f=>f.map(([x,y,z])=>[(x-y)/Math.SQRT2,(x+y)/Math.SQRT2,z]));
  assert.throws(()=>createRectangularHoleSectionWitness(oblique),/Unsupported bounded rectangular hole prism/);
  // Independent bounded pose witness: analytic coordinates, immutable source,
  // strict previous gates, invalid matrices and clearance before native calls.
  const source=[150,90].map(x=>build().map(f=>f.map(([u,v,z])=>[x+u,90+v,z])));
  const matrix=(x,y)=>[1,0,0,0,0,1,0,0,0,0,1,0,x-128,y-128,0,1];
  const builds=[{key:1,matrix:matrix(150,90)},{key:2,matrix:matrix(90,90)}];
  const project=createBoundedRectangularHolePoseWitness(source,builds);
  assert.deepEqual(project(builds),source);
  const cos=Math.sqrt(3)/2,sin=0.5;
  const affine=[1.25*cos,1.25*sin,0,0,-0.75*sin,0.75*cos,0,0,0,0,1.1,0,77,7,0,1];
  const changed=m=>[{...builds[0],matrix:m},builds[1]];
  const actual=project(changed(affine));
  const expected=source[0].map(f=>f.map(([x,y,z])=>
    [205+1.25*cos*(x-150)-0.75*sin*(y-90),135+1.25*sin*(x-150)+0.75*cos*(y-90),1.1*z]));
  assert.ok(actual[0].flat(2).every((v,i)=>Math.abs(v-expected.flat(2)[i])<1e-6));
  assert.deepEqual(actual[1],source[1]);
  assert.ok(Math.abs(createRotatedRectangularHoleSectionWitness(actual[0]).sectionAt(6).areaMm2-255)<1e-6);
  const bad=next=>assert.throws(()=>project(next),/Unsupported bounded rectangular hole pose/);
  for(const [i,v] of [[0,-1],[0,1.6],[4,0.2],[2,0.01],[10,0.75],[10,0.93],[14,1],[0,NaN]]){
    const m=matrix(150,90);m[i]=v;bad(changed(m));
  }
  bad(changed(matrix(100,90))); // overlap
  bad(changed(matrix(119.75,90))); // insufficient clearance
  bad(changed(matrix(230,90))); // outside bed
  assert.deepEqual(project(changed(matrix(120,90)))[1],source[1]); // exact clearance
  bad([builds[1],builds[0]]);
  bad([builds[0],{...builds[1],key:1}]);
  assert.throws(()=>createBoundedRectangularHolePoseWitness(source,[builds[0],{...builds[1],key:1}]),/Unsupported bounded rectangular hole pose/);
  assert.throws(()=>createBoundedRectangularHolePoseWitness([source[0].slice(1),source[1]],builds),/Unsupported bounded rectangular hole prism/);
  assert.throws(()=>createBoundedConcaveLPoseWitness(source,builds),/Unsupported bounded concave L prism/);
  assert.throws(()=>createBoundedSlopedPoseWitness(source,builds),/Unsupported bounded convex section mesh/);
  assert.throws(()=>createBoundedMultiLevelPoseWitness(source,builds),/Unsupported bounded convex section mesh/);
  const baseline=project(builds);
  actual[0][0][0][0]=999;source[0][0][0][0]=999;
  assert.deepEqual(project(builds),baseline);
  console.log('PASS: independent bounded rectangular hole pose, fixed sibling, restore and invalid matrix, clearance, bed and key refusal');
  // Full parser/coverage integration at 30 degrees, two separated objects.
  const angle=Math.PI/6,c=Math.cos(angle),s=Math.sin(angle);
  const xy=([x,y],i)=>[80+80*i+c*x-s*y,80+s*x+c*y];
  const groups=[0,1].map(i=>build().map(f=>f.map(([x,y,z])=>[...xy([x,y],i),z])));
  const synthetic=(mode='complete',digits=9)=>{
    const lines=['G90','M83'];
    for(let k=5;k<=60;k++){
      lines.push('G0 Z'+k/5);
      for(let i=0;i<2;i++){
        const stroke=(a,b)=>{
          const p=xy(a,i),q=xy(b,i);
          lines.push('G0 X'+p[0].toFixed(digits)+' Y'+p[1].toFixed(digits),'G1 X'+q[0].toFixed(digits)+' Y'+q[1].toFixed(digits)+' E1');
        };
        // Real perimeter centers are inset; avoid rounding exact outer
        // boundary coordinates outside the material in the quantized case.
        const ring=digits===9?[[0,0],[20,0],[20,16],[0,16]]:[[0.2,0.2],[19.8,0.2],[19.8,15.8],[0.2,15.8]];
        for(let j=0;j<4;j++)stroke(ring[j],ring[(j+1)%4]);
        const edges=[[[4,2.7],[12,2.7]],[[12.3,3],[12.3,9]],[[12,9.3],[4,9.3]],[[3.7,9],[3.7,3]]];
        for(const [j,[a,b]] of edges.entries()){
          if(k===30&&i===0&&j===0&&mode==='missing')continue;
          if(k===30&&i===0&&j===0&&mode==='duplicates'){
            for(let n=0;n<4;n++)stroke(a,a.map((v,m)=>(v+b[m])/2));
          }else if(k===30&&i===0&&j===0&&mode==='nonparallel')stroke(a,[b[0],b[1]-0.01]);
          else stroke(a,b);
        }
        if(k===30&&i===0&&mode==='crossing')stroke([1,6],[19,6]);
      }
    }
    return lines.join('\n')+'\n';
  };
  assert.deepEqual(inspectRotatedRectangularHoleWallDeposition(synthetic(),groups).map(r=>r.layers),[56,56]);
  for(const mode of ['missing','duplicates'])assert.throws(()=>inspectRotatedRectangularHoleWallDeposition(synthetic(mode),groups),/inner edge coverage mismatch/);
  assert.throws(()=>inspectRotatedRectangularHoleWallDeposition(synthetic('crossing'),groups),/Unexpected rotated rectangular hole interior deposition/);
  for(const digits of [3,4]){
    const report=inspectRotatedRectangularHoleWallDeposition(synthetic('complete',digits),groups);
    assert.deepEqual(report.map(r=>r.layers),[56,56]);
    assert.ok(report.every(r=>r.extentSamples.every(s=>s.innerEdgeCoverage.every(v=>v>=0.9))));
    for(const mode of ['missing','duplicates','nonparallel'])assert.throws(()=>inspectRotatedRectangularHoleWallDeposition(synthetic(mode,digits),groups),/inner edge coverage mismatch/);
    assert.throws(()=>inspectRotatedRectangularHoleWallDeposition(synthetic('crossing',digits),groups),/Unexpected rotated rectangular hole interior deposition/);
  }
  console.log('PASS: independent rotated rectangular hole frame, eight angles, inner-edge coverage and parsed oblique deposition controls at 3, 4 and 9 decimals');
}
