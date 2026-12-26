// Read-only metadata preflight; never downloads, executes, or authenticates engine bytes.
import { readFileSync, statSync } from "node:fs";

function requireCandidateArtifact(payload, runId, headSha) {
  const name = "layer-workbench-orcaslicer-v2.5.0-wasm";
  if (!Number.isSafeInteger(runId) || runId <= 0 || !/^[0-9a-f]{40}$/.test(headSha)) throw new Error("invalid expected run identity");
  if (!payload || !Array.isArray(payload.artifacts) || !Number.isSafeInteger(payload.total_count) || payload.total_count !== payload.artifacts.length || payload.total_count > 100) throw new Error("incomplete or malformed artifact inventory");
  const matches = payload.artifacts.filter(a => a && a.name === name);
  if (matches.length === 0) throw new Error("candidate binary artifact absent; successful build or report-only artifact is not a downloadable engine; same-run browser evidence is separate");
  if (matches.length !== 1) throw new Error("ambiguous candidate binary artifact");
  const a = matches[0];
  if (a.expired !== false || !Number.isSafeInteger(a.id) || a.id <= 0 || !Number.isSafeInteger(a.size_in_bytes) || a.size_in_bytes <= 0) throw new Error("candidate artifact expired or invalid");
  if (a.workflow_run?.id !== runId || a.workflow_run?.head_sha !== headSha) throw new Error("candidate artifact run identity mismatch");
  return {artifact_id:a.id,run_id:runId,head_sha:headSha,size_in_bytes:a.size_in_bytes};
}

function selfTest() {
  const sha = "a".repeat(40), run = 42;
  const good = {name:"layer-workbench-orcaslicer-v2.5.0-wasm",id:9,expired:false,size_in_bytes:123,workflow_run:{id:run,head_sha:sha}};
  const report = {name:"experimental-3mf-provenance-report",id:10,expired:false,size_in_bytes:869,workflow_run:{id:run,head_sha:sha}};
  const inventory = (...artifacts) => ({total_count:artifacts.length,artifacts});
  const check = requireCandidateArtifact(inventory(report,good),run,sha);
  if(check.artifact_id!==9 || check.run_id!==42 || check.head_sha!==sha || check.size_in_bytes!==123) throw new Error("valid inventory failed");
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
    [{total_count:2,artifacts:[good]},/incomplete/],
    [{total_count:0,artifacts:null},/malformed/],
  ];
  for(const [data,expected] of cases) {
    let caught; try { requireCandidateArtifact(data,run,sha); } catch(e){caught=e;}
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
