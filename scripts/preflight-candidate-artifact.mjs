// Read-only metadata preflight; never downloads, executes, or authenticates engine bytes.
import { readFileSync, statSync } from "node:fs";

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
  } else {
    const [path, id, sha] = process.argv.slice(2);
    if (process.argv.length !== 5 || !/^[1-9][0-9]*$/.test(id) || !statSync(path).isFile() || statSync(path).size > 1024*1024) throw new Error("invalid preflight arguments or oversized metadata");
    console.log(JSON.stringify(requireCandidateArtifact(JSON.parse(readFileSync(path,"utf8")),Number(id),sha)));
    console.log("Candidate metadata available; archive bytes and browser execution remain unverified");
  }
} catch(e) {
  console.error("Candidate artifact preflight failed: "+e.message);
  process.exitCode=1;
}
