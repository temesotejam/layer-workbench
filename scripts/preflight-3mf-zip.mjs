// Bounded ZIP envelope preflight for untrusted 3MF inspection on isolated localhost.
// Checks central/local directory coherence before passing a compressed file to
// native WASM. The synchronous preflight checks STORED CRC32, while the async
// verified preflight additionally streams DEFLATE members with bounded output
// and checks their exact expanded size and CRC32. This does not validate 3MF XML
// or guarantee that a compliant archive cannot trigger a native parser defect.
// Deliberately reject ZIP64, split archives, encryption and exotic methods.
export const MAX_3MF_ZIP_MEMBERS = 512;
export const MAX_3MF_ZIP_EXPANDED_BYTES = 128 * 1024 * 1024;
const MAX_MEMBER = 64 * 1024 * 1024;
const fail = () => { throw new Error('Unsupported or unsafe 3MF ZIP envelope.'); };

// CRC32 of raw ZIP STORED (method 0) bytes. DEFLATE CRC is verified in
// preflight3mfZipVerified() using the browser/Node deflate-raw stream.
// Use an unsigned result so checksum 0xffffffff is compared correctly.
const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < CRC32_TABLE.length; n++) {
  let c = n;
  for (let bit = 0; bit < 8; bit++)
    c = (c & 1) ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  CRC32_TABLE[n] = c >>> 0;
}
function crc32Stored(bytes, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++)
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// OPC part names prohibit percent-encoded unreserved characters (M1.8).
// Reject malformed escapes and encoded ASCII controls as well. Keep the
// existing conservative separator/colon/percent exclusions; do not decode
// or rewrite names handed to a different ZIP reader.
function hasUnsafePartEscape(name) {
  if (/%(?![0-9a-f]{2})/i.test(name)) return true;
  for (const match of name.matchAll(/%([0-9a-f]{2})/gi)) {
    const octet = Number.parseInt(match[1], 16);
    if (octet < 0x20 || octet === 0x7f ||
        /[A-Za-z0-9._~-]/.test(String.fromCharCode(octet)) ||
        [0x25, 0x2f, 0x3a, 0x5c].includes(octet)) return true;
  }
  return false;
}

function scan3mfZip(bytes, deflatedMembers=null, storedParts=null, allowCoreDeflate=false) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22 || bytes.length > 8 * 1024 * 1024) fail();
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = offset => v.getUint16(offset, true);
  const u32 = offset => v.getUint32(offset, true);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === bytes.length) {
      // Two end-aligned candidates can describe different ZIP views.
      // Refuse ambiguity rather than choosing a reader-specific winner.
      if (end !== -1) fail();
      end = i;
    }
  }
  if (end < 0 || u16(end + 4) !== 0 || u16(end + 6) !== 0 ||
      u16(end + 8) !== u16(end + 10)) fail();
  const count = u16(end + 10);
  const directorySize = u32(end + 12);
  const directoryStart = u32(end + 16);
  if (!count || count > MAX_3MF_ZIP_MEMBERS || directorySize === 0xffffffff ||
      directoryStart === 0xffffffff || directoryStart + directorySize !== end) fail();
  // ZIP member names are length-delimited identifiers, not text streams.
  // Preserve a leading UTF-8 BOM so it cannot silently become another name.
  const decoder = new TextDecoder('utf-8', {fatal:true,ignoreBOM:true});
  // Unicode Path (0x7075) can change the effective filename in ZIP readers.
  // ZIP64 (0x0001) can change size/offset interpretation. Fail closed rather
  // than disagreeing with the native parser about an archive member.
  const inspectExtra = (start, size) => {
    const limit = start + size;
    if (limit > bytes.length) fail();
    for (let pos = start; pos < limit;) {
      if (pos + 4 > limit) fail();
      const type = u16(pos), length = u16(pos + 2);
      pos += 4;
      if (pos + length > limit || type === 0x7075 || type === 0x0001) fail();
      pos += length;
    }
  };
  const seen = new Set();
  const localRanges = [];
  let offset = directoryStart;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) fail();
    const flags = u16(offset + 8);
    const method = u16(offset + 10);
    const crc = u32(offset + 16);
    const compressed = u32(offset + 20);
    const uncompressed = u32(offset + 24);
    const nameSize = u16(offset + 28);
    const extraSize = u16(offset + 30);
    const commentSize = u16(offset + 32);
    const externalAttributes = u32(offset + 38);
    const local = u32(offset + 42);
    const length = 46 + nameSize + extraSize + commentSize;
    if (offset + length > end || !nameSize || u16(offset + 34) !== 0 ||
        compressed === 0xffffffff || uncompressed === 0xffffffff ||
        local === 0xffffffff || (flags & ~(method === 8 ? 0x080e : 0x0808)) !== 0 ||
        (method !== 0 && method !== 8) || compressed > bytes.length ||
        uncompressed > MAX_MEMBER || (uncompressed && !compressed) ||
        (method === 0 && compressed !== uncompressed) ||
        ((externalAttributes >>> 16) & 0o170000) === 0o120000) fail();
    inspectExtra(offset + 46 + nameSize, extraSize);
    // APPNOTE 4.4.4 / Appendix D: without the UTF-8 language flag,
    // non-ASCII name bytes may be interpreted as legacy CP437 by another
    // reader. This restricted inspection gate does not guess encodings.
    const nameBytes=bytes.subarray(offset + 46, offset + 46 + nameSize);
    if (!(flags & 0x0800) && nameBytes.some(byte=>byte>=0x80)) fail();
    let name;
    try { name = decoder.decode(nameBytes); }
    catch { fail(); }
    // Reject traversal, drive/absolute paths, backslashes, NUL, duplicates and
    // noncanonical separators; never expose member names in diagnostics.
    // ZIP member paths become OPC part URIs inside 3MF importers. Encoded
    // separators, dot, NUL, colon, or percent can produce ambiguous paths
    // after URI decoding. Canonicalize only for duplicate detection.
    // For collision detection only, align literal Unicode with UTF-8 URI
    // escapes (RFC 3987). Leave ASCII escapes intact: decoding reserved
    // characters could collapse distinct URI names. Reject undecodable
    // non-ASCII octets in this restricted inspection envelope.
    let canonicalName;
    try {
      canonicalName = name.replace(/(?:%[89a-f][0-9a-f])+/gi,
        encoded => decodeURIComponent(encoded)).normalize('NFC').toLowerCase();
    } catch { fail(); }
    if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0') ||
        name.includes(':') || /[\x00-\x1f\x7f]/.test(name) ||
        canonicalName.includes('\uFEFF') || hasUnsafePartEscape(name) ||
        // OPC M1.9/M1.10: no segment may end in a dot (including all-dot names).
        // Keep internal dots and the existing package relationship names intact.
        name.split('/').some(part => part.endsWith('.')) ||
        name.includes('//') || seen.has(canonicalName)) fail();
    seen.add(canonicalName);
    if (local + 30 > directoryStart || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method) fail();
    const localNameSize = u16(local + 26);
    const localExtraSize = u16(local + 28);
    const dataStart = local + 30 + localNameSize + localExtraSize;
    if (localNameSize !== nameSize || dataStart + compressed > directoryStart) fail();
    inspectExtra(local + 30 + localNameSize, localExtraSize);
    for (let j = 0; j < nameSize; j++) {
      if (bytes[local + 30 + j] !== bytes[offset + 46 + j]) fail();
    }
    const dataEnd = dataStart + compressed;
    // A corrupted STORED member can otherwise pass matching ZIP headers.
    // Record bounded DEFLATE ranges for the separate async integrity gate.
    if (method === 0 && crc32Stored(bytes, dataStart, dataEnd) !== crc) fail();
    if (method === 8 && deflatedMembers !== null)
      deflatedMembers.push({start:dataStart,end:dataEnd,expandedBytes:uncompressed,crc});
    const usesDescriptor = (flags & 0x0008) !== 0;
    const localCrc = u32(local + 14);
    const localCompressed = u32(local + 18);
    const localUncompressed = u32(local + 22);
    // Without a descriptor, local and central headers must agree on CRC and
    // lengths. Otherwise two ZIP readers can interpret different boundaries.
    if (!usesDescriptor && (localCrc !== crc || localCompressed !== compressed ||
        localUncompressed !== uncompressed)) fail();
    // Streaming ZIP writers may use zero placeholders with flag bit 3, but
    // populated local values must still agree with the central directory.
    if (usesDescriptor && ((localCrc !== 0 && localCrc !== crc) ||
        (localCompressed !== 0 && localCompressed !== compressed) ||
        (localUncompressed !== 0 && localUncompressed !== uncompressed))) fail();
    let recordEnd = dataEnd;
    if (usesDescriptor) {
      // APPNOTE 4.3.9: either 12-byte unsigned or 16-byte signed ZIP32.
      // CRC32 itself may equal the optional signature. Require exactly one
      // layout to agree with the central record, not just a leading magic.
      const matches = start => start + 12 <= directoryStart &&
        u32(start) === crc && u32(start + 4) === compressed &&
        u32(start + 8) === uncompressed;
      const unsigned = matches(dataEnd);
      const signed = dataEnd + 4 <= directoryStart &&
        u32(dataEnd) === 0x08074b50 && matches(dataEnd + 4);
      if (unsigned === signed) fail();
      recordEnd = dataEnd + (signed ? 16 : 12);
    }
    if (storedParts !== null) {
      // Narrow diagnostic: no alternative filename, attributes identifying
      // a non-regular entry, descriptors, extras, comments or compression.
      const type=(externalAttributes >>> 16) & 0o170000;
      if ((method!==0 && !(allowCoreDeflate && method===8)) ||
          (flags & ~(allowCoreDeflate && method===8 ? 0x0806 : 0x0800))!==0 || extraSize || localExtraSize ||
          commentSize || (externalAttributes & 0x10)!==0 ||
          (type!==0 && type!==0o100000)) fail();
      storedParts.push({name,start:dataStart,end:dataEnd,method,expandedBytes:uncompressed,crc});
    }
    localRanges.push([local, recordEnd]);
    expanded += uncompressed;
    if (expanded > MAX_3MF_ZIP_EXPANDED_BYTES) fail();
    offset += length;
  }
  if (offset !== end) fail();
  // Reject overlapping local headers, data and optional descriptors. The
  // central directory alone must not alias records or point into payloads.
  localRanges.sort((a,b) => a[0] - b[0]);
  for (let i = 1; i < localRanges.length; i++) {
    if (localRanges[i][0] < localRanges[i - 1][1]) fail();
  }
  if (storedParts !== null && (localRanges[0][0]!==0 ||
      localRanges.at(-1)[1]!==directoryStart || u16(end+20)!==0 ||
      localRanges.some((r,i)=>i>0 && r[0]!==localRanges[i-1][1]))) fail();
  return Object.freeze({entries:count, expandedBytes:expanded});
}

export function preflight3mfZip(bytes, deflatedMembers=null) {
  return scan3mfZip(bytes,deflatedMembers);
}

// Diagnostic-only proof of byte-identical parts in two narrowly bounded,
// STORED synthetic Core packages, independent of ZIP entry order/timestamps.
// Not XML semantic equality or authorization to pass either archive to WASM.
// No member data or names escape; existing exact archive admission is unchanged.
const STORED_CORE_NAMES=['[Content_Types].xml','_rels/.rels','3D/3dmodel.model'];
function storedCoreParts(bytes, allowDeflate=false) {
  if (!(bytes instanceof Uint8Array) || bytes.length>1_000_000) fail();
  const members=[];
  const summary=scan3mfZip(bytes,null,members,allowDeflate);
  if (allowDeflate && summary.expandedBytes>1_000_000) fail();
  if (summary.entries!==STORED_CORE_NAMES.length ||
      !STORED_CORE_NAMES.every(n=>members.some(m=>m.name===n))) fail();
  return STORED_CORE_NAMES.map(n=>members.find(m=>m.name===n));
}
export function sameStoredCoreParts(a,b) {
  const left=storedCoreParts(a),right=storedCoreParts(b);
  return left.every((m,i)=>{
    const n=right[i], length=m.end-m.start;
    if (length!==n.end-n.start) return false;
    for (let j=0;j<length;j++) if (a[m.start+j]!==b[n.start+j]) return false;
    return true;
  });
}

// Test-only deterministic STORED fixture reconstruction. Discard container
// metadata completely, rather than trusting another parser to interpret it.
// Match the independent Python fixture generator's fixed ZIP32 headers.
// This is NOT authorization; a future caller must pin the canonical hash
// and pass ONLY verified canonical bytes (never the raw repack) to WASM.
export function canonicalStoredCoreFixtureZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length>1_000_000) fail();
  const source=bytes.slice();
  const parts=storedCoreParts(source).map(m=>({
    name:new TextEncoder().encode(m.name),
    data:source.subarray(m.start,m.end),
    crc:crc32Stored(source,m.start,m.end)
  }));
  return writeCanonicalStoredCore(parts);
}

// Diagnostic-only extension for small DEFLATE or mixed Core packages. Never
// feed the original compressed bytes to WASM. No change to owner admission.
export async function canonicalCompressedCoreFixtureZip(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length>1_000_000) fail();
  // Use an owned copy even for Node Buffer (whose slice() is a view).
  const source=new Uint8Array(bytes);
  const members=storedCoreParts(source,true);
  const parts=[];
  for (const m of members) {
    let data;
    if (m.method===0) data=source.subarray(m.start,m.end);
    else data=await readVerifiedDeflate(source,m,true);
    parts.push({name:new TextEncoder().encode(m.name),data,crc:m.crc});
  }
  // Keep output inside the same cap as the synchronous canonical fixture path.
  const out=writeCanonicalStoredCore(parts);
  if (out.length>1_000_000) fail();
  return out;
}

function writeCanonicalStoredCore(parts) {
  const localSize=parts.reduce((n,p)=>n+30+p.name.length+p.data.length,0);
  const centralSize=parts.reduce((n,p)=>n+46+p.name.length,0);
  const out=new Uint8Array(localSize+centralSize+22);
  const v=new DataView(out.buffer);
  const u16=(p,n)=>v.setUint16(p,n,true),u32=(p,n)=>v.setUint32(p,n,true);
  let local=0,central=localSize;
  for(const {name,data,crc} of parts){
    // All reserved/unused fields remain zero, ASCII names, method STORED.
    u32(local,0x04034b50);u16(local+4,20);u16(local+12,0x5021);
    u32(local+14,crc);u32(local+18,data.length);u32(local+22,data.length);
    u16(local+26,name.length);
    out.set(name,local+30);out.set(data,local+30+name.length);
    u32(central,0x02014b50);u16(central+4,0x0314);u16(central+6,20);
    u16(central+14,0x5021);u32(central+16,crc);
    u32(central+20,data.length);u32(central+24,data.length);
    u16(central+28,name.length);u32(central+38,0x01800000);
    u32(central+42,local);out.set(name,central+46);
    local+=30+name.length+data.length;central+=46+name.length;
  }
  u32(central,0x06054b50);u16(central+8,parts.length);u16(central+10,parts.length);
  u32(central+12,centralSize);u32(central+16,localSize);
  return out;
}

// Call this (not just the synchronous envelope check) before passing an
// untrusted 3MF to native WASM. ZIP method 8 is raw DEFLATE, not zlib-wrapped.
// Stream each member and reject inflated sizes larger than the central record,
// so an archive with forged tiny size declarations cannot allocate unbounded
// decompressed data. No payload, path or private identifier is returned.
export async function preflight3mfZipVerified(bytes) {
  const deflated=[];
  const summary=preflight3mfZip(bytes,deflated);
  if (!deflated.length) return summary;
  if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function') fail();
  for (const member of deflated) await readVerifiedDeflate(bytes,member,false);
  return summary;
}

async function readVerifiedDeflate(bytes,member,collect) {
    if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function') fail();
    const output=collect ? new Uint8Array(member.expandedBytes) : null;
    let reader;
    try {
      reader=new Blob([bytes.subarray(member.start,member.end)]).stream()
        .pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      let expanded=0;
      let crc=0xffffffff;
      for (;;) {
        const {done,value}=await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array) ||
            expanded + value.byteLength > member.expandedBytes) fail();
        if (output) output.set(value,expanded);
        expanded+=value.byteLength;
        for (const byte of value)
          crc=CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
      }
      if (expanded !== member.expandedBytes ||
          ((crc ^ 0xffffffff) >>> 0) !== member.crc) fail();
    } catch {
      // Deflate decoder exceptions must not expose user-controlled bytes.
      fail();
    } finally {
      if (reader) {
        try { await reader.cancel(); } catch { /* decompression may have failed */ }
        reader.releaseLock();
      }
    }
    return output;
}


// Browser-only diagnostic witness for the small direct Core fixture dialect.
// OPC routing parts must stay byte-identical. Only model element layout and
// attribute order are ignored; child order and parsed attribute values are not.
// This does NOT authorize import, canonical XML, general 3MF or native parity.
export async function sameCoreFixtureXmlLayout(a,b) {
  const left=await canonicalCompressedCoreFixtureZip(a);
  const right=await canonicalCompressedCoreFixtureZip(b);
  const partsA=storedCoreParts(left),partsB=storedCoreParts(right);
  for(let i=0;i<2;i++){
    const x=partsA[i],y=partsB[i];
    if(x.end-x.start!==y.end-y.start)return false;
    for(let j=0;j<x.end-x.start;j++)if(left[x.start+j]!==right[y.start+j])return false;
  }
  return JSON.stringify(coreFixtureXmlTree(left,partsA[2]))===JSON.stringify(coreFixtureXmlTree(right,partsB[2]));
}

function coreFixtureXmlTree(bytes,part) {
    if(typeof DOMParser!=='function')fail();
    let xml;
    try{xml=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(part.start,part.end));}
    catch{fail();}
    // No DTD, entities, comments, CDATA, processing instructions or BOM.
    // Only the generator's fixed declaration (or none) is accepted.
    xml=xml.replace(/^<\?xml version="1\.0" encoding="UTF-8"\?>/,'');
    if(/[^\x09\x0a\x0d\x20-\x7e]|<!|<\?|&/.test(xml))fail();
    const ns='http://schemas.microsoft.com/3dmanufacturing/core/2015/02';
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const attrs={model:['unit','xmlns'],resources:[],object:['id','type'],mesh:[],
      vertices:[],vertex:['x','y','z'],triangles:[],triangle:['v1','v2','v3'],
      build:[],item:['objectid','transform']};
    const children={model:['resources','build'],resources:['object'],object:['mesh'],
      mesh:['vertices','triangles'],vertices:['vertex'],triangles:['triangle'],build:['item'],
      vertex:[],triangle:[],item:[]};
    const visit=(node,depth)=>{
      const name=node.localName;
      if(depth>6||node.namespaceURI!==ns||node.prefix||
        !Object.hasOwn(attrs,name))fail();
      const actual=Array.from(node.attributes,a=>[a.name,a.value]).sort((x,y)=>x[0]<y[0]?-1:x[0]>y[0]?1:0);
      if(JSON.stringify(actual.map(a=>a[0]))!==JSON.stringify([...attrs[name]].sort()))fail();
      if(name==='model'&&(node.getAttribute('xmlns')!==ns||node.getAttribute('unit')!=='millimeter'))fail();
      const nested=[];
      for(const child of node.childNodes){
        if(child.nodeType===3&&/^[\x09\x0a\x0d ]*$/.test(child.nodeValue))continue;
        if(child.nodeType!==1||!children[name].includes(child.localName))fail();
        nested.push(visit(child,depth+1));
      }
      return [name,actual,nested];
    };
    if(doc.documentElement?.localName!=='model'||doc.childNodes.length!==1)fail();
    return visit(doc.documentElement,0);
}

// Restricted browser-only reconstruction of the exact generator layout.
// Not an admission validator: the isolated prism owner must separately match
// the pinned archive digest and verify original geometry and pose.
export async function canonicalCoreFixtureXmlZip(bytes) {
  const canonical=await canonicalCompressedCoreFixtureZip(bytes);
  const members=storedCoreParts(canonical);
  const tree=coreFixtureXmlTree(canonical,members[2]);
  const order={model:['unit','xmlns'],resources:[],object:['id','type'],mesh:[],
    vertices:[],vertex:['x','y','z'],triangles:[],triangle:['v1','v2','v3'],
    build:[],item:['objectid','transform']};
  const serialize=([name,attrs,children])=>{
    const values=new Map(attrs);
    // Refuse anything requiring XML escaping, rather than emit new markup
    // or silently change a parsed attribute's value.
    const attributes=order[name].map(key=>{
      const value=values.get(key);
      if(typeof value!=='string'||/[^\x20-\x7e]|["<>&]/.test(value))fail();
      return ' '+key+'="'+value+'"';
    }).join('');
    const start='<'+name+attributes;
    if(['vertex','triangle','item'].includes(name))return start+'/>';
    return start+'>'+children.map(serialize).join('')+'</'+name+'>';
  };
  const model=new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>'+serialize(tree));
  const parts=members.map((m,i)=>{
    const data=i===2?model:canonical.subarray(m.start,m.end);
    return {name:new TextEncoder().encode(m.name),data,crc:crc32Stored(data,0,data.length)};
  });
  const out=writeCanonicalStoredCore(parts);
  if(out.length>1_000_000)fail();
  return out;
}


// Test-only source witness: validate direct-mesh topology independently of
// the fixture digest. Routing must match the reference literally; the caller
// supplies independent ordered world facets. Never authorizes native import.
export async function auditDirectCorePrismSource(bytes,reference,expectedFacets) {
  const canonical=await canonicalCompressedCoreFixtureZip(bytes);
  const pinned=await canonicalCompressedCoreFixtureZip(reference);
  const parts=storedCoreParts(canonical),refParts=storedCoreParts(pinned);
  for(let i=0;i<2;i++){
    const a=parts[i],b=refParts[i];
    if(a.end-a.start!==b.end-b.start)fail();
    for(let j=0;j<a.end-a.start;j++)
      if(canonical[a.start+j]!==pinned[b.start+j])fail();
  }
  return auditCanonicalDirectCorePrism(canonical,parts[2],expectedFacets);
}

// The two literal routing parts are from the independently authored Python
// test generator, not from caller-supplied reference bytes or upstream code.
const DIRECT_CORE_ROUTES=Object.freeze([
  "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\n<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\n<Default Extension=\"model\" ContentType=\"application/vnd.ms-package.3dmanufacturing-3dmodel+xml\"/>\n</Types>",
  "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\n<Relationship Id=\"rel0\" Type=\"http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel\" Target=\"/3D/3dmodel.model\"/>\n</Relationships>"
]);

// Test-only handoff: normalize XML and ZIP, pin OPC routing independently of
// the input, then audit the exact bytes that the isolated harness will use.
// This never enables the Prepare owner or authorizes arbitrary 3MF import.
export async function canonicalVerifiedDirectCorePrismZip(bytes,expectedFacets,{allowThreeBuilds=false,allowMultiBuilds=false}={}) {
  const loc=globalThis.location;
  if(globalThis.crossOriginIsolated!==true||
     !['localhost','127.0.0.1','[::1]'].includes(loc?.hostname)||
     new URLSearchParams(loc.search).get('private3mfSlice')!=='1')
    throw new Error('Direct Core prism verification requires isolated localhost opt-in');
  const {boundedDirectPrismBuildLimit}=await import('./synthetic-3mf-pose.mjs');
  const limit=boundedDirectPrismBuildLimit({allowThreeBuilds,allowMultiBuilds});
  if(!Array.isArray(expectedFacets)||expectedFacets.length<16||expectedFacets.length>Math.min(256,60*limit)||
     !Array.from(expectedFacets).every(face=>Array.isArray(face)&&face.length===3&&
       Array.from(face).every(p=>Array.isArray(p)&&p.length===3&&
         Array.from(p).every(v=>Number.isFinite(v)&&Math.abs(v)<=320&&Number.isSafeInteger(v*4)))))fail();
  const witness=structuredClone(expectedFacets);
  const canonical=await canonicalCoreFixtureXmlZip(bytes);
  const parts=storedCoreParts(canonical);
  for(let i=0;i<2;i++){
    const part=parts[i],literal=new TextEncoder().encode(DIRECT_CORE_ROUTES[i]);
    if(part.end-part.start!==literal.length)fail();
    for(let j=0;j<literal.length;j++)if(canonical[part.start+j]!==literal[j])fail();
  }
  await auditCanonicalDirectCorePrism(canonical,parts[2],witness,limit);
  return canonical;
}

// Separate CI-only sloped archive witness. Do not broaden the prism path or
// allow the private Prepare owner to infer admission from this result.
export async function canonicalVerifiedSlopedCoreZip(bytes,expectedGroups,expectedBuilds) {
  return canonicalVerifiedBoundedCoreZip(bytes,expectedGroups,expectedBuilds,'sloped');
}

// CI-only multilevel witness; no Prepare/owner admission or export permission.
export async function canonicalVerifiedMultiLevelCoreZip(bytes,expectedGroups,expectedBuilds) {
  return canonicalVerifiedBoundedCoreZip(bytes,expectedGroups,expectedBuilds,'multilevel');
}

// CI-only constant-section L archive; never grants runtime or Prepare admission.
export async function canonicalVerifiedConcaveLCoreZip(bytes,expectedGroups,expectedBuilds) {
  return canonicalVerifiedBoundedCoreZip(bytes,expectedGroups,expectedBuilds,'concaveL');
}

// CI-only rectangular through-hole archive; never grants runtime or Prepare admission.
export async function canonicalVerifiedRectangularHoleCoreZip(bytes,expectedGroups,expectedBuilds) {
  return canonicalVerifiedBoundedCoreZip(bytes,expectedGroups,expectedBuilds,'rectangularHole');
}

async function canonicalVerifiedBoundedCoreZip(bytes,expectedGroups,expectedBuilds,mode) {
  const loc=globalThis.location,params=new URLSearchParams(loc?.search??'');
  if(globalThis.crossOriginIsolated!==true||
     !['localhost','127.0.0.1','[::1]'].includes(loc?.hostname)||
     params.get('private3mfEdit')!=='1'||params.get('private3mfSlice')!=='1')
    throw new Error('Sloped Core verification requires isolated localhost opt-ins');
  if(!(bytes instanceof Uint8Array)||bytes.length<22||bytes.length>8*1024*1024)fail();
  // Snapshot before the first await, including the bounded input archive.
  const groups=structuredClone(expectedGroups),builds=structuredClone(expectedBuilds);
  const source=new Uint8Array(bytes);
  const {createBoundedSlopedPoseWitness,createBoundedMultiLevelPoseWitness,createBoundedConcaveLPoseWitness,createBoundedRectangularHolePoseWitness}=
    await import('./diagnose-sloped-core-sections.mjs');
  const poseWitness=mode==='rectangularHole'?createBoundedRectangularHolePoseWitness:
    mode==='concaveL'?createBoundedConcaveLPoseWitness:
    mode==='multilevel'?createBoundedMultiLevelPoseWitness:createBoundedSlopedPoseWitness;
  poseWitness(groups,builds);
  const canonical=await canonicalCoreFixtureXmlZip(source);
  const parts=storedCoreParts(canonical);
  for(let i=0;i<2;i++){
    const part=parts[i],literal=new TextEncoder().encode(DIRECT_CORE_ROUTES[i]);
    if(part.end-part.start!==literal.length)fail();
    for(let j=0;j<literal.length;j++)if(canonical[part.start+j]!==literal[j])fail();
  }
  await auditCanonicalDirectCorePrism(canonical,parts[2],groups.flat(),2,{groups,builds,multilevel:mode==='multilevel',concaveL:mode==='concaveL',rectangularHole:mode==='rectangularHole'});
  return canonical;
}

async function auditCanonicalDirectCorePrism(canonical,modelPart,expectedFacets,limit,sloped=null) {
  const {deriveSourcePrism}=await import('./synthetic-3mf-pose.mjs');
  const sections=sloped?await import('./diagnose-sloped-core-sections.mjs'):null;
  const sectionWitness=sloped?.rectangularHole?
    (await import('./diagnose-concave-core-sections.mjs')).createRectangularHoleSectionWitness:
    sloped?.concaveL?
    (await import('./diagnose-concave-core-sections.mjs')).createConcaveLSectionWitness:
    sections?(sloped.multilevel?sections.createMultiLevelConvexSectionWitness:
      sections.createConvexSectionWitness):null;
  const tree=coreFixtureXmlTree(canonical,modelPart);
  const fields=node=>Object.fromEntries(node[1]);
  const children=(node,names)=>{
    if(node[2].length!==names.length||names.some((n,i)=>node[2][i][0]!==n))fail();
    return node[2];
  };
  // Source geometry: exact binary-representable quarter-mm grid; IDs,
  // triangle indices remain canonical integers; initial XY uses the same grid.
  const integer=(value,min,max)=>{
    if(typeof value!=='string'||!/^(?:0|-?[1-9][0-9]*)$/.test(value))fail();
    const n=Number(value);
    if(!Number.isSafeInteger(n)||n<min||n>max)fail();
    return n;
  };
  const coordinate=(value,min=-64,max=64)=>{
    if(typeof value!=='string'||!/^-?(?:0|[1-9][0-9]*)(?:\.(?:25|5|75))?$/.test(value))fail();
    const n=Number(value);
    if(!Number.isSafeInteger(n*4)||n<min||n>max||Object.is(n,-0))fail();
    return n;
  };
  const [resources,build]=children(tree,['resources','build']);
  const count=build[2].length;
  if(count<2||count>limit||resources[2].length!==count)fail();
  const meshes=new Map();
  for(const object of resources[2]){
    const a=fields(object),id=integer(a.id,1,2147483647);
    if(a.type!=='model'||meshes.has(id))fail();
    const [mesh]=children(object,['mesh']);
    const [vs,ts]=children(mesh,['vertices','triangles']);
    if(vs[2].length<6||vs[2].length>32||ts[2].length<8||ts[2].length>60)fail();
    const vertices=vs[2].map(node=>{
      const a=fields(node);
      return ['x','y','z'].map(k=>coordinate(a[k]));
    });
    if(new Set(vertices.map(p=>JSON.stringify(p))).size!==vertices.length)fail();
    const faces=ts[2].map(node=>{
      const a=fields(node);
      const ids=['v1','v2','v3'].map(k=>integer(a[k],0,vertices.length-1));
      if(new Set(ids).size!==3)fail();
      return ids;
    });
    if(new Set(faces.flat()).size!==vertices.length)fail();
    const facets=faces.map(f=>f.map(i=>vertices[i]));
    const section=sectionWitness?sectionWitness(facets):null;
    const region=section?{zRange:section.zBoundsMm}:deriveSourcePrism(facets,[0,0,0]);
    if(section){
      const [lo,hi]=region.zRange;
      // Equal end caps are legitimate for a multilevel mesh with a wider
      // middle ring. Require variation at a vertex plane; preserve the old
      // two-level rule and reject constant-section subdivided prisms.
      const sectionKey=z=>{
        const at=section.sectionAt(z);
        return JSON.stringify(sloped.rectangularHole?[at.polygon,at.holes]:at.polygon);
      };
      const base=sectionKey(lo);
      const levels=sloped.multilevel?[...new Set(vertices.map(p=>p[2]))]:[hi];
      const varies=levels.some(z=>sectionKey(z)!==base);
      const constant=sloped.concaveL||sloped.rectangularHole;
      if(lo!==0||hi<(constant?10:2)||hi>20||
         Math.abs(hi/0.2-Math.round(hi/0.2))>1e-6||
         (constant?varies:!varies))fail();
    }
    // The geometry oracle accepts both consistent windings; this narrower
    // witness requires outward caps and positive volume.
    for(const [a,b,c] of facets){
      if(a[2]!==b[2]||b[2]!==c[2])continue;
      const area=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      if((a[2]===region.zRange[0]&&area>=0)||(a[2]===region.zRange[1]&&area<=0))fail();
    }
    if(region.zRange[0]!==0||region.zRange[1]>40)fail();
    meshes.set(id,facets);
  }
  const used=new Set(),world=[],counts=[],bounds=[];
  for(const item of build[2]){
    const a=fields(item),id=integer(a.objectid,1,2147483647);
    if(!meshes.has(id)||used.has(id))fail();
    used.add(id);
    const raw=a.transform.split(' ');
    if(raw.length!==12||raw.slice(0,9).join(' ')!=='1 0 0 0 1 0 0 0 1')fail();
    const anchor=[coordinate(raw[9],0,256),coordinate(raw[10],0,256),integer(raw[11],0,0)];
    if(anchor[2]!==0)fail();
    const facets=meshes.get(id);
    const placed=facets.map(face=>face.map(p=>p.map((v,i)=>v+anchor[i])));
    if(sloped){
      const i=counts.length,m=sloped.builds[i].matrix;
      if(anchor[0]!==m[12]+128||anchor[1]!==m[13]+128||
         JSON.stringify(placed)!==JSON.stringify(sloped.groups[i]))fail();
    }
    const points=placed.flat(),x=points.map(p=>p[0]),y=points.map(p=>p[1]);
    const box=[Math.min(...x),Math.max(...x),Math.min(...y),Math.max(...y)];
    if(box[0]<15||box[1]>240||box[2]<15||box[3]>240)fail();
    bounds.push(box);counts.push(facets.length);world.push(...placed);
  }
  for(let i=0;i<bounds.length;i++)for(let j=i+1;j<bounds.length;j++){
    const a=bounds[i],b=bounds[j];
    if(!(a[1]+10<=b[0]||b[1]+10<=a[0]||a[3]+10<=b[2]||b[3]+10<=a[2]))fail();
  }
  if(!Array.isArray(expectedFacets)||expectedFacets.length!==world.length||
     JSON.stringify(world)!==JSON.stringify(expectedFacets))fail();
  return Object.freeze({builds:count,comparedTriangles:world.length,facetCounts:Object.freeze(counts),admission:false});
}
