import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {preflight3mfZip,preflight3mfZipVerified,sameStoredCoreParts,canonicalStoredCoreFixtureZip,canonicalCompressedCoreFixtureZip} from './preflight-3mf-zip.mjs';

// A deterministic stored ZIP: tests ZIP integrity, not 3MF XML semantics.
// Deliberately use a bit-by-bit CRC implementation independent of the preflight.
function fixtureCrc32(bytes) {
  let crc = 0xffffffff;
  for (const value of bytes) {
    crc ^= value;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function fixture(members=[{name:'3D/3dmodel.model',data:'x'}], options={}) {
  const encoder=new TextEncoder();
  const localParts=[], directoryParts=[];
  let offset=0;
  for (const m of members) {
    const name=encoder.encode(m.name), raw=m.raw ?? encoder.encode(m.data ?? 'x');
    const data=m.method===8 ? new Uint8Array(deflateRawSync(raw)) : raw;
    const crc=fixtureCrc32(raw);
    const localExtra=m.localExtra ?? new Uint8Array();
    const centralExtra=m.centralExtra ?? new Uint8Array();
    const descriptor = m.descriptor ? new Uint8Array(m.signedDescriptor ? 16 : 12) : new Uint8Array();
    if (m.descriptor) {
      const dv=new DataView(descriptor.buffer);
      const start=m.signedDescriptor ? 4 : 0;
      if (m.signedDescriptor) dv.setUint32(0,0x08074b50,true);
      dv.setUint32(start,crc,true);
      dv.setUint32(start+4,data.length,true);
      dv.setUint32(start+8,m.size??raw.length,true);
    }
    const local=new Uint8Array(30+name.length+localExtra.length+data.length+descriptor.length);
    const lv=new DataView(local.buffer);
    lv.setUint32(0,0x04034b50,true);
    lv.setUint16(4,20,true);
    lv.setUint16(6,m.flags??0,true);
    lv.setUint16(8,m.method??0,true);
    lv.setUint32(14,m.descriptor?0:crc,true);
    lv.setUint32(18,m.descriptor?0:data.length,true);
    lv.setUint32(22,m.descriptor?0:(m.size??raw.length),true);
    lv.setUint16(26,name.length,true);
    lv.setUint16(28,localExtra.length,true);
    local.set(name,30);
    local.set(localExtra,30+name.length);
    local.set(data,30+name.length+localExtra.length);
    local.set(descriptor,30+name.length+localExtra.length+data.length);
    localParts.push(local);
    const dir=new Uint8Array(46+name.length+centralExtra.length);
    const dv=new DataView(dir.buffer);
    dv.setUint32(0,0x02014b50,true);
    dv.setUint16(4,20,true); dv.setUint16(6,20,true);
    dv.setUint16(8,m.flags??0,true);
    dv.setUint16(10,m.method??0,true);
    dv.setUint32(16,crc,true);
    dv.setUint32(20,data.length,true);
    dv.setUint32(24,m.size??raw.length,true);
    dv.setUint16(28,name.length,true);
    dv.setUint16(30,centralExtra.length,true);
    dv.setUint32(38,m.external??0,true);
    dv.setUint32(42,offset,true);
    dir.set(name,46);
    dir.set(centralExtra,46+name.length);
    directoryParts.push(dir);
    offset+=local.length;
  }
  const dirBytes=directoryParts.reduce((a,b)=>a+b.length,0);
  const end=new Uint8Array(22), ev=new DataView(end.buffer);
  ev.setUint32(0,0x06054b50,true);
  ev.setUint16(8,members.length,true);
  ev.setUint16(10,members.length,true);
  ev.setUint32(12,dirBytes,true);
  ev.setUint32(16,offset,true);
  const all=[...localParts,...directoryParts,end];
  const output=new Uint8Array(all.reduce((a,b)=>a+b.length,0));
  let cursor=0;
  for(const part of all){output.set(part,cursor);cursor+=part.length;}
  if(options.trailingByte) return Uint8Array.from([...output,0]);
  return output;
}

const valid=fixture();
assert.deepEqual(preflight3mfZip(valid),{entries:1,expandedBytes:1});
assert.equal(fixtureCrc32(new TextEncoder().encode('123456789')),0xcbf43926,
  'independent CRC fixture must match the standard test vector');
// Changes to STORED file data must be rejected even when both ZIP headers
// and any data descriptor still contain perfectly matching (stale) CRCs.
const corruptedStored=valid.slice();
corruptedStored[30+new TextEncoder().encode('3D/3dmodel.model').length] ^= 1;
assert.throws(()=>preflight3mfZip(corruptedStored),/unsafe 3MF ZIP/);
const forgedStored=valid.slice();
const forgedView=new DataView(forgedStored.buffer);
const directoryOffset=forgedView.getUint32(forgedStored.length-22+16,true);
forgedView.setUint32(14,0,true);
forgedView.setUint32(directoryOffset+16,0,true);
assert.throws(()=>preflight3mfZip(forgedStored),/unsafe 3MF ZIP/);
assert.deepEqual(preflight3mfZip(fixture([{name:'empty.model',data:''}])),
  {entries:1,expandedBytes:0});
assert.deepEqual(preflight3mfZip(fixture([
  {name:'[Content_Types].xml',data:'hello'},
  {name:'3D/3dmodel.model',data:'abc'},
])),{entries:2,expandedBytes:8});
assert.deepEqual(preflight3mfZip(fixture([{name:'3D/name%20with%20space.model'}])),
  {entries:1,expandedBytes:1});
for(const candidate of [
  new Uint8Array([0x50,0x4b,0x03,0x04]),
  fixture([{name:'../escape.model'}]),
  fixture([{name:'/absolute.model'}]),
  fixture([{name:'C:/drive.model'}]),
  fixture([{name:'3D\\bad.model'}]),
  fixture([{name:'3D//double.model'}]),
  fixture([{name:'3D/./dot.model'}]),
  fixture([{name:'3D/../parent.model'}]),
  // Different OPC URI decoders must never disagree about member identity.
  fixture([{name:'3D/%2e%2e/parent.model'}]),
  fixture([{name:'3D/safe%2fname.model'}]),
  fixture([{name:'3D/%5cwindows.model'}]),
  fixture([{name:'C%3a/drive.model'}]),
  fixture([{name:'3D/%00nul.model'}]),
  fixture([{name:'3D/%25encoded.model'}]),
  fixture([{name:'3D/control\nline.model'}]),
  fixture([{name:'3D/control\rline.model'}]),
  fixture([{name:'3D/control\tline.model'}]),
  fixture([{name:'a.model'},{name:'A.model'}]),
  fixture([{name:'3D/caf\u00e9.model',flags:0x0800},{name:'3D/cafe\u0301.model',flags:0x0800}]),
  fixture([{name:'a.model',flags:1}]),
  fixture([{name:'a.model',method:12}]),
  fixture([{name:'a.model',size:128*1024*1024}]),
  fixture([{name:'a.model',external:0o120777<<16}]),
  fixture(undefined,{trailingByte:true}),
]) assert.throws(()=>preflight3mfZip(candidate),/unsafe 3MF ZIP/);
// OPC M1.8: unreserved ASCII must not be percent-encoded, even if
// no literal alias is present. Reject malformed escapes and encoded controls.
for(const name of [
  '3D/%41.model','3D/%7a.model','3D/%30.model','3D/%2D.model',
  '3D/%5f.model','3D/%7E.model','3D/name%.model','3D/name%2.model',
  '3D/name%GG.model','3D/%09.model','3D/%1f.model','3D/%7F.model'
]){
  const archive=fixture([{name}]);
  assert.throws(()=>preflight3mfZip(archive),/unsafe 3MF ZIP/,name);
  await assert.rejects(preflight3mfZipVerified(archive),/unsafe 3MF ZIP/,name);
}
// Valid encoded space and multibyte URI spellings remain supported by
// this envelope check, without claiming full URI/IRI resolution.
for(const name of ['3D/name%20with%20space.model','3D/caf%C3%A9.model','3D/a-b_0~.model']){
  const archive=fixture([{name}]);
  assert.deepEqual(preflight3mfZip(archive),{entries:1,expandedBytes:1});
  assert.deepEqual(await preflight3mfZipVerified(archive),{entries:1,expandedBytes:1});
}
console.log('PASS: OPC unreserved escapes, malformed escapes and encoded controls rejected; valid encoded names retained');
/* URI/IRI alias detection is conservative and does not rename ZIP members. */
for (const names of [
  ['3D/café.model','3D/caf%C3%A9.model'],
  ['3D/CAFÉ.model','3D/caf%c3%a9.model'],
  ['3D/caf%C3%A9.model','3D/cafe%CC%81.model'],
  ['3D/模型.model','3D/%E6%A8%A1%E5%9E%8B.model'],
]) {
  for (const order of [names,names.slice().reverse()]) {
    const archive=fixture(order.map(name=>({name,flags:0x0800})));
    assert.throws(()=>preflight3mfZip(archive),/unsafe 3MF ZIP/);
    await assert.rejects(preflight3mfZipVerified(archive),/unsafe 3MF ZIP/);
  }
}
for (const name of ['3D/%FF.model','3D/%C3.model','3D/%C0%AF.model','3D/%ED%A0%80.model']) {
  const archive=fixture([{name}]);
  assert.throws(()=>preflight3mfZip(archive),/unsafe 3MF ZIP/);
  await assert.rejects(preflight3mfZipVerified(archive),/unsafe 3MF ZIP/);
}
// Distinct Unicode names and distinct reserved-character URI spellings
// remain separate; the original encoded spelling is never rewritten.
for (const names of [
  ['3D/caf%C3%A9.model','3D/caf%C3%A8.model'],
  ['3D/a%3Bb.model','3D/a;b.model'],
  ['3D/%E6%A8%A1%E5%9E%8B.model','3D/other.model'],
]) {
  const archive=fixture(names.map(name=>({name,flags:0x0800})));
  assert.deepEqual(preflight3mfZip(archive),{entries:2,expandedBytes:2});
  assert.deepEqual(await preflight3mfZipVerified(archive),{entries:2,expandedBytes:2});
}
console.log('PASS: UTF-8 URI/IRI alias collisions rejected without decoding ASCII reserved escapes');
const invalidOffsets=valid.slice();
const d=new DataView(invalidOffsets.buffer);
d.setUint32(invalidOffsets.length-22+16,0xffffffff,true);
assert.throws(()=>preflight3mfZip(invalidOffsets),/unsafe 3MF ZIP/);
const invalidLocalName=valid.slice();
invalidLocalName[30]=0x61;
assert.throws(()=>preflight3mfZip(invalidLocalName),/unsafe 3MF ZIP/);
// A second parser must not be able to use different local/central lengths or
// overlapping record ranges to see a different archive structure.
for (const [headerOffset,value] of [[14,17],[18,2],[22,2]]) {
  const invalid=valid.slice();
  new DataView(invalid.buffer).setUint32(headerOffset,value,true);
  assert.throws(()=>preflight3mfZip(invalid),/unsafe 3MF ZIP/);
}
const overlap=fixture([{name:'a.model',data:'x'},{name:'b.model',data:'y'}]);
// This shifts the first payload one byte into the next local file header,
// without affecting the central directory's original offsets.
new DataView(overlap.buffer).setUint16(28,1,true);
assert.throws(()=>preflight3mfZip(overlap),/unsafe 3MF ZIP/);
// Both signed and unsigned standard streaming data descriptors are supported.
for (const signedDescriptor of [false,true]) {
  const member={name:'3D/3dmodel.model',data:'abc',flags:8,descriptor:true,signedDescriptor};
  const streamed=fixture([member]);
  assert.deepEqual(preflight3mfZip(streamed),{entries:1,expandedBytes:3});
  const invalid=streamed.slice();
  const crcOffset=30+new TextEncoder().encode(member.name).length+3+
    (signedDescriptor?4:0);
  new DataView(invalid.buffer).setUint32(crcOffset,7,true);
  assert.throws(()=>preflight3mfZip(invalid),/unsafe 3MF ZIP/);
}
// A real four-byte CRC32 preimage of the optional descriptor magic.
// Both valid layouts must work, and forged sizes must still fail closed.
{
  const raw=Uint8Array.of(0xac,0x0a,0x7a,0xd5);
  assert.equal(fixtureCrc32(raw),0x08074b50);
  for(const method of [0,8]) for(const signedDescriptor of [false,true]){
    const member={name:'3D/3dmodel.model',raw,method,flags:8,descriptor:true,signedDescriptor};
    const zip=fixture([member,{name:'next.xml',data:'next'}]);
    const expected={entries:2,expandedBytes:8};
    assert.deepEqual(preflight3mfZip(zip),expected);
    assert.deepEqual(await preflight3mfZipVerified(zip),expected);
    const compressedLength=method===8?deflateRawSync(raw).length:raw.length;
    const descriptorOffset=30+new TextEncoder().encode(member.name).length+compressedLength;
    for(const fieldOffset of [4,8]){
      const forged=zip.slice();
      const view=new DataView(forged.buffer);
      view.setUint32(descriptorOffset+(signedDescriptor?4:0)+fieldOffset,99,true);
      assert.throws(()=>preflight3mfZip(forged),/unsafe 3MF ZIP/);
      await assert.rejects(preflight3mfZipVerified(forged),/unsafe 3MF ZIP/);
    }
  }
  console.log('PASS: descriptor CRC equal to optional signature, both layouts and methods; forged sizes rejected');
}
// Setting the descriptor flag without an actual descriptor is unsafe.
assert.throws(()=>preflight3mfZip(fixture([{name:'x.model',data:'abc',flags:8}])),
  /unsafe 3MF ZIP/);
// Known metadata extras are still permitted when well-formed; the preflight
// intentionally rejects only fields that could override path/offset semantics.
const timestampExtra=Uint8Array.from([0x55,0x54,0x01,0x00,0x01]);
assert.deepEqual(preflight3mfZip(fixture([{
  name:'3D/3dmodel.model', data:'abc',
  localExtra:timestampExtra, centralExtra:timestampExtra,
}])),{entries:1,expandedBytes:3});
const unicodePath=Uint8Array.from([0x75,0x70,0x05,0x00,0x01,0,0,0,0]);
const zip64Extra=Uint8Array.from([0x01,0x00,0,0]);
const malformedExtra=Uint8Array.from([0x55,0x54,0x06,0x00,0]);
for(const extra of [unicodePath,zip64Extra,malformedExtra]) {
  for(const side of ['localExtra','centralExtra'])
    assert.throws(()=>preflight3mfZip(fixture([{
      name:'3D/3dmodel.model',data:'abc',[side]:extra,
    }])),/unsafe 3MF ZIP/);
}
// Unsupported general-purpose bits can alter decompression/header semantics.
// UTF-8 bit 11 remains accepted.
assert.deepEqual(preflight3mfZip(fixture([{name:'3D/3dmodel.model',flags:0x0800}]))
  ,{entries:1,expandedBytes:1});
for(const flags of [0x0010,0x0020,0x0040,0x2000,0x4000,0x8000,0x0002]) {
  assert.throws(()=>preflight3mfZip(fixture([{
    name:'3D/3dmodel.model',flags,
  }])),/unsafe 3MF ZIP/);
}
// Method 8 is raw DEFLATE. Structural validation alone must NOT approve
// corrupt compressed data or forged size/CRC fields before native import.
const compressedName='3D/3dmodel.model';
const compressed=fixture([{name:compressedName,data:'hello compressed model',method:8}]);
const expectedCompressed={entries:1,expandedBytes:'hello compressed model'.length};
assert.deepEqual(preflight3mfZip(compressed),expectedCompressed);
assert.deepEqual(await preflight3mfZipVerified(compressed),expectedCompressed);
assert.deepEqual(await preflight3mfZipVerified(valid),{entries:1,expandedBytes:1});
assert.deepEqual(await preflight3mfZipVerified(fixture([
  {name:'[Content_Types].xml',data:'type info',method:8},
  {name:'3D/3dmodel.model',data:'cube',method:0},
])),{entries:2,expandedBytes:13});
for(const signedDescriptor of [false,true]) {
  const streamed=fixture([{name:compressedName,data:'streamed deflate',method:8,
    flags:8,descriptor:true,signedDescriptor}]);
  assert.deepEqual(await preflight3mfZipVerified(streamed),
    {entries:1,expandedBytes:'streamed deflate'.length});
}
const corruptDeflate=compressed.slice();
corruptDeflate[30+new TextEncoder().encode(compressedName).length] ^= 1;
assert.deepEqual(preflight3mfZip(corruptDeflate),expectedCompressed,
  'The structural checker intentionally does not decompress method 8');
await assert.rejects(preflight3mfZipVerified(corruptDeflate),/unsafe 3MF ZIP/);
const forgedDeflateCrc=compressed.slice();
const forgedDeflateView=new DataView(forgedDeflateCrc.buffer);
const forgedDeflateDir=forgedDeflateView.getUint32(forgedDeflateCrc.length-22+16,true);
forgedDeflateView.setUint32(14,0,true);
forgedDeflateView.setUint32(forgedDeflateDir+16,0,true);
assert.deepEqual(preflight3mfZip(forgedDeflateCrc),expectedCompressed);
await assert.rejects(preflight3mfZipVerified(forgedDeflateCrc),/unsafe 3MF ZIP/);
const forgedDeflateSize=fixture([{name:compressedName,data:'longer than claimed',method:8,size:1}]);
assert.deepEqual(preflight3mfZip(forgedDeflateSize),{entries:1,expandedBytes:1});
await assert.rejects(preflight3mfZipVerified(forgedDeflateSize),/unsafe 3MF ZIP/);
const compressedBomb=fixture([{name:compressedName,data:'A'.repeat(512*1024),method:8,size:1}]);
await assert.rejects(preflight3mfZipVerified(compressedBomb),/unsafe 3MF ZIP/);
const originalDecompressionStream=globalThis.DecompressionStream;
try {
  globalThis.DecompressionStream=undefined;
  await assert.rejects(preflight3mfZipVerified(compressed),/unsafe 3MF ZIP/);
} finally {
  globalThis.DecompressionStream=originalDecompressionStream;
}
console.log('PASS: bounded 3MF ZIP preflight verifies STORED/DEFLATE CRC, declared expansion limits, local records, overlaps, descriptors, extras and flags');

// Diagnostic only: raw ZIP identity is not necessary for identical stored
// XML bytes, but this does not change the exact archive admission gate.
{
  const members=[
    {name:'[Content_Types].xml',data:'<Types/>'},
    {name:'_rels/.rels',data:'<Relationships/>'},
    {name:'3D/3dmodel.model',data:'<model/>'}
  ];
  const source=fixture(members);
  const repacked=fixture(members.slice().reverse());
  // Change DOS dates in local and central records without touching payload.
  const view=new DataView(repacked.buffer);
  view.setUint16(12,0x5821,true);
  const dir=view.getUint32(repacked.length-22+16,true);
  view.setUint16(dir+14,0x5821,true);
  const before=source.slice(), after=repacked.slice();
  assert.notDeepEqual(source,repacked);
  assert.equal(sameStoredCoreParts(source,repacked),true);
  assert.equal(sameStoredCoreParts(repacked,source),true);
  assert.deepEqual(source,before);assert.deepEqual(repacked,after);
  const canonical=canonicalStoredCoreFixtureZip(source);
  assert.deepEqual(canonicalStoredCoreFixtureZip(repacked),canonical);
  assert.deepEqual(canonicalStoredCoreFixtureZip(canonical),canonical);
  assert.equal(sameStoredCoreParts(source,canonical),true);
  assert.deepEqual(preflight3mfZip(canonical),preflight3mfZip(source));
  assert.deepEqual(source,before);assert.deepEqual(repacked,after);
  for (const i of [0,1,2]){
    const changed=fixture(members.map((m,j)=>j===i?{...m,data:m.data+' '}:m));
    assert.notDeepEqual(canonicalStoredCoreFixtureZip(changed),canonical);
  }
  for(const i of [0,1,2]){
    const changed=members.map((m,j)=>j===i?{...m,data:m.data.replace('/', ' ')}:m);
    assert.equal(sameStoredCoreParts(source,fixture(changed)),false);
    const longer=members.map((m,j)=>j===i?{...m,data:m.data+' '}:m);
    assert.equal(sameStoredCoreParts(source,fixture(longer)),false);
  }
  const withModel=patch=>fixture(members.map((m,i)=>i===2?{...m,...patch}:m));
  for(const other of [
    fixture(members.slice(1)),fixture([...members,{name:'extra.xml'}]),
    withModel({name:'3D/3DMODEL.model'}),withModel({method:8}),
    withModel({flags:8,descriptor:true}),withModel({external:0x10}),
    withModel({localExtra:timestampExtra}),withModel({centralExtra:timestampExtra})
  ]){
    assert.throws(()=>sameStoredCoreParts(source,other),/unsafe 3MF ZIP/);
    assert.throws(()=>canonicalStoredCoreFixtureZip(other),/unsafe 3MF ZIP/);
  }
  const corrupt=source.slice();
  corrupt[30+members[0].name.length]^=1;
  assert.throws(()=>sameStoredCoreParts(source,corrupt),/unsafe 3MF ZIP/);
  // Insert an unindexed byte before the central directory, updating its EOCD
  // location. Ordinary preflight permits this gap; the narrow comparison does not.
  const sv=new DataView(source.buffer), cd=sv.getUint32(source.length-22+16,true);
  const gap=new Uint8Array(source.length+1);
  gap.set(source.subarray(0,cd));gap.set(source.subarray(cd),cd+1);
  new DataView(gap.buffer).setUint32(gap.length-22+16,cd+1,true);
  assert.equal(preflight3mfZip(gap).entries,3);
  assert.throws(()=>sameStoredCoreParts(source,gap),/unsafe 3MF ZIP/);
  assert.throws(()=>canonicalStoredCoreFixtureZip(gap),/unsafe 3MF ZIP/);
  assert.throws(()=>canonicalStoredCoreFixtureZip(corrupt),/unsafe 3MF ZIP/);
  console.log('PASS: narrow stored Core part equivalence across repack, changed parts and ambiguous container rejection; exact admission unchanged');
}

 // Independent node:zlib repacks, not authorization to send raw compressed bytes to WASM.
{
  const members=[
    {name:'[Content_Types].xml',data:'<Types/>'},
    {name:'_rels/.rels',data:'<Relationships/>'},
    {name:'3D/3dmodel.model',data:'<model/>'}
  ];
  const expected=canonicalStoredCoreFixtureZip(fixture(members));
  const allDeflated=fixture(members.map(m=>({...m,method:8})).reverse());
  const mixed=fixture(members.map((m,i)=>({...m,method:i===2?8:0})));
  const before=allDeflated.slice();
  for(const zip of [allDeflated,mixed,expected]){
    assert.deepEqual(await canonicalCompressedCoreFixtureZip(zip),expected);
    assert.deepEqual(preflight3mfZip(await canonicalCompressedCoreFixtureZip(zip)),
      preflight3mfZip(expected));
  }
  assert.deepEqual(allDeflated,before);
  // Owned snapshot survives mutation after the first asynchronous decoder read.
  const mutable=Buffer.from(allDeflated);
  const pending=canonicalCompressedCoreFixtureZip(mutable);
  mutable.fill(0);
  assert.deepEqual(await pending,expected);
  const changed=fixture(members.map((m,i)=>({...m,method:8,data:i===2?m.data+' ':m.data})));
  assert.notDeepEqual(await canonicalCompressedCoreFixtureZip(changed),expected);
  const withModel=patch=>fixture(members.map((m,i)=>i===2?{...m,method:8,...patch}:m));
  for(const invalid of [
    fixture(members.slice(1)),
    fixture([...members,{name:'extra.xml',method:8}]),
    withModel({name:'3D/3DMODEL.model'}),
    withModel({flags:8,descriptor:true}),
    withModel({localExtra:timestampExtra}),
    withModel({centralExtra:timestampExtra}),
    withModel({external:0x10}),
    withModel({data:'A'.repeat(1_000_001)}),
    withModel({data:'A'.repeat(512*1024),size:1}),
    withModel({size:1})
  ]) await assert.rejects(canonicalCompressedCoreFixtureZip(invalid),/unsafe 3MF ZIP/);
  const corrupt=allDeflated.slice();
  corrupt[30+members[2].name.length]^=1;
  await assert.rejects(canonicalCompressedCoreFixtureZip(corrupt),/unsafe 3MF ZIP/);
  const badCrc=allDeflated.slice(), view=new DataView(badCrc.buffer);
  const cd=view.getUint32(badCrc.length-22+16,true);
  view.setUint32(14,0,true);view.setUint32(cd+16,0,true);
  await assert.rejects(canonicalCompressedCoreFixtureZip(badCrc),/unsafe 3MF ZIP/);
  const saved=globalThis.DecompressionStream;
  try {
    globalThis.DecompressionStream=undefined;
    await assert.rejects(canonicalCompressedCoreFixtureZip(allDeflated),/unsafe 3MF ZIP/);
  } finally { globalThis.DecompressionStream=saved; }
  console.log('PASS: bounded compressed Core canonical witness; exact Prepare admission unchanged');
}

 
// No browser or opt-in in Node: this handoff must fail before processing
// even an otherwise valid archive or returning reconstructed bytes.
{
  const {canonicalVerifiedDirectCorePrismZip}=await import('./preflight-3mf-zip.mjs');
  await assert.rejects(canonicalVerifiedDirectCorePrismZip(fixture(),[]),
    /requires isolated localhost opt-in/);
  console.log('PASS: canonical direct Core handoff unavailable outside isolated localhost opt-in');
}


 // APPNOTE 4.3.1: exactly one EOCD. Keep ordinary comments, but reject
 // two end-aligned EOCD candidates instead of choosing the last ZIP view.
{
  const withComment=(zip,comment)=>{
    const out=new Uint8Array(zip.length+comment.length);
    out.set(zip);out.set(comment,zip.length);
    new DataView(out.buffer).setUint16(zip.length-2,comment.length,true);
    return out;
  };
  const ordinary=withComment(valid,new TextEncoder().encode('ordinary comment'));
  assert.deepEqual(preflight3mfZip(ordinary),{entries:1,expandedBytes:1});
  assert.deepEqual(await preflight3mfZipVerified(ordinary),{entries:1,expandedBytes:1});
  // A second self-consistent ZIP inside the first EOCD's comment.
  // Its local and central offsets are absolute in the combined container.
  const inner=fixture([{name:'other.model',data:'different'}]);
  const iv=new DataView(inner.buffer),eocd=inner.length-22;
  const cd=iv.getUint32(eocd+16,true);
  iv.setUint32(cd+42,valid.length,true);
  iv.setUint32(eocd+16,cd+valid.length,true);
  const ambiguous=withComment(valid,inner);
  assert.throws(()=>preflight3mfZip(ambiguous),/unsafe 3MF ZIP/);
  await assert.rejects(preflight3mfZipVerified(ambiguous),/unsafe 3MF ZIP/);
  console.log('PASS: ordinary ZIP comments accepted; competing end-aligned EOCD candidates rejected');
}

// TextDecoder normally strips an initial UTF-8 BOM. A ZIP filename is
// not a BOM-prefixed text stream. Reject this ambiguous character even
// when written as a percent-encoded URI octet sequence.
{
  for (const name of ['\uFEFF3D/3dmodel.model','%EF%BB%BF3D/3dmodel.model',
    '3D/\uFEFFtexture.png','3D/%ef%bb%bftexture.png','3D/a\uFEFFb.model']) {
    for (const method of [0,8]) {
      const zip=fixture([{name,method,flags:0x0800}]);
      assert.throws(()=>preflight3mfZip(zip),/unsafe 3MF ZIP/);
      await assert.rejects(preflight3mfZipVerified(zip),/unsafe 3MF ZIP/);
    }
  }
  for (const name of ['3D/3dmodel.model','3D/caf%C3%A9.model','3D/模型.model']) {
    const zip=fixture([{name,flags:0x0800}]);
    assert.deepEqual(preflight3mfZip(zip),{entries:1,expandedBytes:1});
    assert.deepEqual(await preflight3mfZipVerified(zip),{entries:1,expandedBytes:1});
  }
  console.log('PASS: ZIP filename BOM ambiguity rejected in literal and URI forms; ordinary UTF-8 retained');
}

// OPC M1.9/M1.10: reject terminal dots at every segment, not only "." / "..".
// Internal dots, standard relationship names and content type names remain valid.
for (const name of ['3D/.../part.model','3D/part.model.','3D/folder./part.model',
  '3D/....','Metadata/data../value.xml','3D/folder%2E/part.model']) {
  for (const method of [0,8]) {
    const zip=fixture([{name,method}]);
    assert.throws(()=>preflight3mfZip(zip),/unsafe 3MF ZIP/,name);
    await assert.rejects(preflight3mfZipVerified(zip),/unsafe 3MF ZIP/,name);
  }
}
for (const name of ['3D/folder.v2/part.v2.model','3D/part..model','_rels/.rels','[Content_Types].xml']) {
  for (const method of [0,8]) {
    const zip=fixture([{name,method}]);
    assert.deepEqual(preflight3mfZip(zip),{entries:1,expandedBytes:1});
    assert.deepEqual(await preflight3mfZipVerified(zip),{entries:1,expandedBytes:1});
  }
}
console.log('PASS: OPC terminal-dot segments rejected; internal dots and package control names retained');

// Raw non-ASCII ZIP names require an explicit UTF-8 flag in this restricted
// gate. ASCII URI escapes do not need that flag; never rewrite the name.
for(const method of [0,8]) {
  for(const name of ['3D/café.model','3D/模型.model']) {
    const ambiguous=fixture([{name,method,flags:0}]);
    assert.throws(()=>preflight3mfZip(ambiguous),/unsafe 3MF ZIP/,name);
    await assert.rejects(preflight3mfZipVerified(ambiguous),/unsafe 3MF ZIP/,name);
    const flagged=fixture([{name,method,flags:0x0800}]);
    assert.deepEqual(preflight3mfZip(flagged),{entries:1,expandedBytes:1});
    assert.deepEqual(await preflight3mfZipVerified(flagged),{entries:1,expandedBytes:1});
  }
  for(const flags of [0,0x0800]) {
    for(const name of ['3D/part.model','3D/caf%C3%A9.model']) {
      const zip=fixture([{name,method,flags}]);
      assert.deepEqual(preflight3mfZip(zip),{entries:1,expandedBytes:1});
      assert.deepEqual(await preflight3mfZipVerified(zip),{entries:1,expandedBytes:1});
    }
  }
}
console.log('PASS: non-ASCII raw ZIP names require explicit UTF-8 flag; ASCII URI forms retained');
