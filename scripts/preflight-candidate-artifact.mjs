// Read-only preflight and raw archive integrity check; never downloads, extracts or executes engine bytes.
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Stable GitHub repository ID; the consumer is deliberately limited to this repository.
const REPOSITORY_ID = 1453622619;

function requireCandidateArtifact(payload, runId, headSha, now = Date.now()) {
  const name = "layer-workbench-orcaslicer-v2.5.0-wasm";
  if (!Number.isSafeInteger(runId) || runId <= 0 || !/^[0-9a-f]{40}$/.test(headSha)) throw new Error("invalid expected run identity");
  if (!payload || !Array.isArray(payload.artifacts) || !Number.isSafeInteger(payload.total_count) || payload.total_count !== payload.artifacts.length || payload.total_count > 100) throw new Error("incomplete or malformed artifact inventory");
  const matches = payload.artifacts.filter(a => a && a.name === name);
  if (matches.length === 0) throw new Error("candidate binary artifact absent; successful build or report-only artifact is not a downloadable engine; same-run browser evidence is separate");
  if (matches.length !== 1) throw new Error("ambiguous candidate binary artifact");
  const a = matches[0];
  if (a.expired !== false || !Number.isSafeInteger(a.id) || a.id <= 0 || !Number.isSafeInteger(a.size_in_bytes) || a.size_in_bytes <= 0) throw new Error("candidate artifact expired or invalid");
  if (a.workflow_run?.id !== runId || a.workflow_run?.head_sha !== headSha) throw new Error("candidate artifact run identity mismatch");
  if (a.workflow_run.repository_id !== REPOSITORY_ID || a.workflow_run.head_repository_id !== REPOSITORY_ID) throw new Error("candidate artifact repository identity mismatch");
  if (typeof a.digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(a.digest)) throw new Error("candidate artifact digest missing or malformed");
  // GitHub REST supplies UTC timestamps with second precision. Round-trip
  // validation rejects normalized impossible dates as well as ambiguous zones.
  const expiry = typeof a.expires_at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(a.expires_at) ? Date.parse(a.expires_at) : NaN;
  if (!Number.isFinite(expiry) || new Date(expiry).toISOString() !== a.expires_at.replace(/Z$/, ".000Z")) throw new Error("candidate artifact expiry malformed");
  if (!Number.isFinite(now) || expiry <= now) throw new Error("candidate artifact expiry reached");
  return {artifact_id:a.id,run_id:runId,head_sha:headSha,size_in_bytes:a.size_in_bytes,digest:a.digest,expires_at:a.expires_at};
}

// Bound the raw ZIP check to the historical archive guard's 12 MB ceiling.
const MAX_ARCHIVE = 12_000_000;
function verifyArchiveBytes(path, candidate) {
  const {size_in_bytes:size, digest} = candidate;
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE ||
      typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error("archive identity or size outside local guard");
  // Nonblocking + no-follow on Linux: refuse FIFOs and final-component symlinks.
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = fstatSync(fd);
    if (!before.isFile() || before.size !== size) throw new Error("archive size or type mismatch");
    const hash = createHash("sha256"), buffer = Buffer.alloc(65536);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buffer, 0, Math.min(buffer.length, size - total + 1), null);
      if (n === 0) break;
      total += n;
      if (total > size) throw new Error("archive grew during verification");
      hash.update(buffer.subarray(0, n));
    }
    const after = fstatSync(fd);
    if (total !== size || after.size !== size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new Error("archive changed during verification");
    if ("sha256:" + hash.digest("hex") !== digest) throw new Error("archive digest mismatch");
    return { ...candidate, archive_bytes_verified:true, members_verified:false, browser_execution_verified:false };
  } finally { closeSync(fd); }
}

function archiveSelfTest() {
  const directory = mkdtempSync(join(tmpdir(), "candidate-archive-test-"));
  try {
    const path = join(directory, "fixture.zip");
    // Opaque synthetic bytes, deliberately NOT a valid engine or ZIP.
    const bytes = Buffer.alloc(70000, 23);
    writeFileSync(path, bytes);
    const candidate = {size_in_bytes:bytes.length,digest:"sha256:"+createHash("sha256").update(bytes).digest("hex")};
    const receipt = verifyArchiveBytes(path,candidate);
    if (!receipt.archive_bytes_verified || receipt.members_verified !== false || receipt.browser_execution_verified !== false) throw new Error("archive receipt scope");
    const reject = (file, metadata, expected) => {
      let caught; try { verifyArchiveBytes(file,metadata); } catch(e) { caught=e; }
      if (!caught || !expected.test(caught.message)) throw new Error("expected archive failure: "+expected);
    };
    reject(path,{...candidate,size_in_bytes:bytes.length-1},/size/);
    reject(path,{...candidate,size_in_bytes:MAX_ARCHIVE+1},/guard/);
    reject(path,{...candidate,digest:"sha256:bad"},/guard/);
    reject(directory,candidate,/size or type/);
    reject(join(directory,"absent.zip"),candidate,/ENOENT/);
    bytes[65536] ^= 1;
    writeFileSync(path,bytes);
    reject(path,candidate,/digest mismatch/);
    writeFileSync(path,bytes.subarray(0,100));
    reject(path,candidate,/size/);
    return 8;
  } finally { rmSync(directory,{recursive:true,force:true}); }
}

function selfTest() {
  const sha = "a".repeat(40), run = 42, now = Date.parse("2026-12-26T00:00:00Z");
  const good = {name:"layer-workbench-orcaslicer-v2.5.0-wasm",id:9,expired:false,size_in_bytes:123,digest:"sha256:"+"c".repeat(64),expires_at:"2026-12-27T00:00:00Z",workflow_run:{id:run,head_sha:sha,repository_id:REPOSITORY_ID,head_repository_id:REPOSITORY_ID}};
  const report = {name:"experimental-3mf-provenance-report",id:10,expired:false,size_in_bytes:869,workflow_run:{id:run,head_sha:sha}};
  const inventory = (...artifacts) => ({total_count:artifacts.length,artifacts});
  const check = requireCandidateArtifact(inventory(report,good),run,sha,now);
  if(check.artifact_id!==9 || check.run_id!==42 || check.head_sha!==sha || check.size_in_bytes!==123 || check.digest!==good.digest || check.expires_at!==good.expires_at) throw new Error("valid inventory failed");
  const cases = [
    [inventory(),/absent/],
    [inventory(report),/absent/],
    [inventory(good,{...good,id:11}),/ambiguous/],
    [inventory({...good,expired:true}),/expired/],
    [inventory({...good,expired:undefined}),/expired/],
    [inventory({...good,size_in_bytes:0}),/invalid/],
    [inventory({...good,id:0}),/invalid/],
    [inventory({...good,workflow_run:{id:43,head_sha:sha}}),/identity mismatch/],
    [inventory({...good,workflow_run:{id:run,head_sha:"b".repeat(40)}}),/identity mismatch/],
    [inventory({...good,workflow_run:null}),/identity mismatch/],
    [inventory({...good,workflow_run:{...good.workflow_run,repository_id:1}}),/repository identity/],
    [inventory({...good,workflow_run:{...good.workflow_run,head_repository_id:1}}),/repository identity/],
    [inventory({...good,workflow_run:{...good.workflow_run,head_repository_id:undefined}}),/repository identity/],
    [inventory({...good,digest:undefined}),/digest/],
    [inventory({...good,digest:"sha256:123"}),/digest/],
    [inventory({...good,digest:"sha1:"+"c".repeat(40)}),/digest/],
    [inventory({...good,expires_at:undefined}),/expiry malformed/],
    [inventory({...good,expires_at:"2026-12-27T00:00:00+00:00"}),/expiry malformed/],
    [inventory({...good,expires_at:"2027-02-30T00:00:00Z"}),/expiry malformed/],
    [inventory({...good,expires_at:"2026-12-25T23:59:59Z"}),/expiry reached/],
    [inventory({...good,expires_at:"2026-12-26T00:00:00Z"}),/expiry reached/],
    [{total_count:2,artifacts:[good]},/incomplete/],
    [{total_count:0,artifacts:null},/malformed/],
  ];
  for(const [data,expected] of cases) {
    let caught; try { requireCandidateArtifact(data,run,sha,now); } catch(e){caught=e;}
    if(!caught || !expected.test(caught.message)) throw new Error("expected preflight failure: "+expected);
  }
  return cases.length+1;
}

try {
  if (process.argv.length === 3 && process.argv[2] === "--self-test") {
    console.log("PASS: "+selfTest()+" candidate artifact inventory checks (metadata only)");
    console.log("PASS: "+archiveSelfTest()+" raw archive integrity checks (synthetic bytes only)");
  } else {
    const [path, id, sha, mode, archive] = process.argv.slice(2);
    const verify = process.argv.length === 7 && mode === "--verify-archive";
    if ((!verify && process.argv.length !== 5) || !/^[1-9][0-9]*$/.test(id) || !statSync(path).isFile() || statSync(path).size > 1024*1024) throw new Error("invalid preflight arguments or oversized metadata");
    const candidate = requireCandidateArtifact(JSON.parse(readFileSync(path,"utf8")),Number(id),sha);
    if (verify) {
      console.log(JSON.stringify(verifyArchiveBytes(archive,candidate)));
      console.log("Raw archive bytes match live metadata; ZIP members, license clearance and browser execution remain unverified");
    } else {
      console.log(JSON.stringify(candidate));
      console.log("Candidate metadata available; archive bytes and browser execution remain unverified");
    }
  }
} catch(e) {
  console.error("Candidate artifact preflight failed: "+e.message);
  process.exitCode=1;
}
