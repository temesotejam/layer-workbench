// Shared geometry-only fixture. Preserve the exact historical raw WASM STL bytes.
// A matching STL hash is not a native/WASM G-code parity result.
import {objToBinaryStl} from './obj-to-stl.mjs';

export function makeOverhangShelfStl() {
  const shelfOutline=[[0,0],[10,0],[10,8],[24,8],[24,12],[0,12],[0,8]];
  const shelfVertices=[...shelfOutline.map(([x,z])=>[x,0,z]),
    ...shelfOutline.map(([x,z])=>[x,18,z])];
  const shelfFaces=[];
  for(const [a,b,c] of [[0,1,2],[0,2,6],[6,2,5],[2,3,4],[2,4,5]]){
    shelfFaces.push([a+1,b+1,c+1],[c+8,b+8,a+8]);
  }
  for(let i=0;i<shelfOutline.length;i++){
    const j=(i+1)%shelfOutline.length;
    shelfFaces.push([i+1,i+8,j+8],[i+1,j+8,j+1]);
  }
  return objToBinaryStl([...shelfVertices.map(v=>'v '+v.join(' ')),
    ...shelfFaces.map(v=>'f '+v.join(' '))].join('\n')+'\n');
}
