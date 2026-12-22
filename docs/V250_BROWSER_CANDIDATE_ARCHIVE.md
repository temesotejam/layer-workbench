# Current browser candidate archive identity

The browser tests use build [45299832437](https://github.com/temesotejam/layer-workbench/actions/runs/45299832437), audit 45299832458, artifact 14880258925. This is **not** historical parity replay artifact 14871278509 (build 45284215349). As of 2026-12-20 both are unexpired: current browser candidate expires 2026-12-24 01:39:37 UTC, older replay 2026-12-23 23:09:21 UTC.

For an existing owner-held current browser ZIP, run:

    python3 scripts/verify_browser_candidate_archive.py --verify-only /path/to/candidate.zip

This checks the pinned ZIP digest and size, safe fixed ZIP members, WASM header, UTF-8 JS, and exact member sizes and hashes used by the browser gate. It does not extract, run, publish, upload, renew or substitute the binary. The separate CI metadata preflight checks live availability and the original run identity; an offline copy is not a CI input. GitHub retention settings do not retroactively extend existing artifacts. The read-only workflow downloads the exact existing artifact to runner temporary storage, verifies it and removes it; no new artifact is uploaded.

The pinned upstream [AGPL license](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/LICENSE.txt), [adapter notices](https://github.com/Hiosdra/OrcaWasm/blob/60a09e04f1990be39c8f6f35dffef1a2c9e224c4/NOTICE.md) and [workspace build source](https://github.com/temesotejam/layer-workbench/tree/5ab0f3e2cea0306f7fab1f0268c798935c355e28) are provenance references, not complete corresponding-source or third-party license clearance. See V250_ACCEPTED_ARTIFACT_INTEGRITY.md for the separate older replay audit. No new binary redistribution until the unresolved license/source questions are addressed. No Pages activation, engine rebuild, G-code parity claim or print approval.

## 2026-12-20: current browser candidate source witness

The original [build job 138129272710](https://github.com/temesotejam/layer-workbench/actions/runs/45299832437/job/138129272710) confirms the actual checkout was main commit 5ab0f3e2cea0306f7fab1f0268c798935c355e28, not the historical replay PR merge commit. The OrcaWasm and OrcaSlicer checkouts match the two pinned revisions above; EMSDK reports 3.1.74. The ten historical workspace build/notice blob identities also match at the current checkout. That does **not** explain the distinct WASM digests or establish identical cached dependency bytes.

A separate read-only CI candidate reuses the bounded source byte guard and checks 32 selected files at the current workspace, pinned adapter and pinned upstream commits (including six extra workspace test/fixture files and six adapter binding/conformance files). The adapter NOTICE identifies Apache-2.0 one-slicer-api 0.7.0 glue; the generated glue carries its own SPDX and copyright header. The full originating API release/notice, historical cache identities, static link membership and complete corresponding-source obligations remain open. No binary is copied or published, no build is triggered, and no historical lock is changed. CI pending.

## 2026-12-20: historical dependency-cache lineage witness

Original Actions job logs show a material difference between the two candidates: [donor run 45273619537](https://github.com/temesotejam/layer-workbench/actions/runs/45273619537/job/138039567044) missed the dependency cache and saved its own key before failing the support-enforcer smoke assertion; [replay run 45284215349](https://github.com/temesotejam/layer-workbench/actions/runs/45284215349/job/138076188507) restored that exact key successfully, then saved its own key; [browser run 45299832437](https://github.com/temesotejam/layer-workbench/actions/runs/45299832437/job/138129272710) missed the dependency cache and saved a newly built key. All three report an EMSDK cache miss; both successful builds download the same EMSDK release identifier c2655005234810c7c42e02a18e4696554abe0352. The donor's later smoke failure does not prove its dependency cache was corrupt. Cache-path divergence is an observed build-input difference, not a proven cause of the different WASM digests. The cache may include both installed dependencies and compiler outputs; exact historical bytes remain unknown.

The read-only cache-lineage CI checks these fixed job IDs and exact expected cache events, rejects missing/conflicting/oversized evidence, and reports only bounded labels, never publishes raw job logs or binaries. It does not renew retention, rebuild the engine, establish link membership or grant redistribution clearance. The one-slicer-api 0.7.0 NOTICE claim (Apache-2.0) still lacks independent originating release verification. Original expirations remain unchanged. CI pending.


## 2026-12-21: observed dependency build inventory

The original browser candidate job records 17 selected static archive creation witnesses (Assimp, Draco, Eigen BLAS/LAPACK, NLopt, libnoise, selected OCCT toolkits, oneTBB, bundled admesh/mcut/Clipper2/Qhull/libnest2d, libslic3r, bridge), three Emscripten port retrieval URLs (zlib 1.2.13, libpng 1.6.39, jpeg v9c), four configure-version groups (Boost 1.83.0, EXPAT 2.5.0, NLopt 2.7.1, OCCT 7.8.1), and the final slicer-mt.js executable link step. The new bounded read-only parser checks these selected witnesses, rejects missing/duplicate/conflicting or late evidence, and prints counts only. This inventory is deliberately non-exhaustive.

The pinned adapter [wasm CMake](https://github.com/Hiosdra/OrcaWasm/blob/60a09e04f1990be39c8f6f35dffef1a2c9e224c4/wasm/CMakeLists.txt) declares slicer -> orca_web_bridge, and [bridge CMake](https://github.com/Hiosdra/OrcaWasm/blob/60a09e04f1990be39c8f6f35dffef1a2c9e224c4/bridge/CMakeLists.txt) declares orca_web_bridge -> libslic3r; archive creation alone does not prove archive/object inclusion in the final WASM. The actual final linker command/map, dependency source hashes and full notices remain necessary. CI pending; no new build, binary redistribution or Pages activation.

Owner-held offline preservation remains urgent and separate from distribution clearance: [current ZIP](https://github.com/temesotejam/layer-workbench/actions/runs/45299832437/artifacts/14880258925) and [historical replay ZIP](https://github.com/temesotejam/layer-workbench/actions/runs/45284215349/artifacts/14871278509) can be downloaded by an authorized repository reader before expiration, then kept outside public hosting and verified using their respective archive guards. This change does not claim that a durable copy has been saved.

## 2026-12-21: cross-candidate name evidence (candidate)

Compare the two exact original ZIPs before expiry with the existing bounded name/function-layout parser and separate identity guards. The pinned adapter CMake uses --profiling-funcs; the [NLopt v2.7.1 Luksan notice](https://github.com/stevengj/nlopt/blob/09b3c2a6da71cabcb98d2c8facc6b83d2321ed71/src/algs/luksan/COPYRIGHT) identifies special redistribution restrictions. Report bounded imported/defined and source-group counts, not arbitrary names. Equal counts cannot establish equal functions, source attribution, exact link membership or explain distinct WASM digests. Upstream AGPL-3.0 reviewed. No engine rebuild, publication, new retention, or parity relaxation. Offline owner-held ZIPs can use the same script after expiry; CI does not retain a copy. CI pending.

## 2026-12-21: exact binary section and body witness

Extend the existing read-only cross-candidate workflow with ordered section identity (encoded and payload SHA-256), bounded changed-section reports, and exact code-body payload comparison by defined ordinal only when the type/import/function sections and counts match. The [WebAssembly binary format](https://www.w3.org/TR/wasm-core/) distinguishes core sections from custom metadata. Body matching is not instruction normalization or semantic equivalence, and matching ordinals are not a proof of source-function identity. Synthetic tests cover metadata-only differences, repeated custom sections, code changes, layout changes and malformed input. The existing archive identity gates remain unchanged. No binary distribution, retention renewal, new engine build or public activation. CI pending.

## 2026-12-21: single changed body follow-up

PR #810 passed [real archive CI 50658013975](https://github.com/temesotejam/layer-workbench/actions/runs/50658013975/job/156314269188): the code section alone differs, with equal payload size 22,363,308 bytes; 1 of 28,815 defined body payloads differs, at function index 14250. The follow-up reports bounded metadata name evidence and exact body lengths/digests plus equal-length positional byte mismatch count and offset range for up to 12 changed indices. It does not decode instructions, establish source identity or claim semantic equivalence. Different lengths do not get a misleading positional mismatch count; long or nonprintable names are not emitted. No new binary upload or runtime activation. CI pending.

## 2026-12-21: independent instruction-boundary witness (candidate)

Use Ubuntu 24.04 WABT `wasm-objdump -d` (Apache-2.0, upstream 1.0.34 format reviewed) only in the read-only comparison CI, after both original ZIP identity gates. Verify the selected disassembly's offsets and bytes against the actual sole changed function body, compare local declarations, opcode sequences, exact instruction multisets and bounded changed spans. No raw instruction operands or binary files are published; report the installed decoder version. Refuse missing or incomplete decoding rather than interpreting raw byte offsets as instructions. This is not semantic equivalence, source or license clearance, G-code parity, engine rebuild, artifact retention renewal, or Pages activation. CI pending.


## 2026-12-21: legacy exception scope boundary witness (candidate)

PR #812 passed [real instruction CI](https://github.com/temesotejam/layer-workbench/actions/runs/50664480149/job/156334417109). The exact alignment inserts a try at browser ordinal 1939 and replaces replay ordinals 1985–1986 (delegate, try) with a browser delegate. The read-only follow-up reconstructs lexical control scopes from the byte-verified WABT rows, resolves each legacy delegate label after removing its current try from the control stack, and reports bounded scopes whose opening or closing boundary intersects the alignment change. Target kind, lexical ordinal, clause phase and call counts are structural witnesses, not effective handler routing, execution counts, or semantic equivalence. See the [legacy exception proposal](https://github.com/WebAssembly/exception-handling/blob/main/proposals/exception-handling/legacy/Exceptions.md) for relative delegate labels; targeting a catch or non-try block does not automatically mean that block catches the exception. Regression controls cover nested scopes, function targets, catch phase, changed boundaries and refusal. Pinned OrcaSlicer AGPL-3.0 reviewed. No engine changes, archive upload, retention renewal, public activation or print approval. CI pending.


## 2026-12-21: owner-held offline backup pair

PR #813 passed [real archive comparison 50670877579](https://github.com/temesotejam/layer-workbench/actions/runs/50670877579) and merged as 3403fa348ea8b9e5bc70039898398952b6f14aec. Both changed bodies have 90 try scopes and 74 delegate closures; changed scope boundaries differ. This is lexical evidence, not semantic equivalence.

Keep the two original ZIPs separately on owner-controlled storage outside the published site or working tree. Download them from the two original Actions artifact links above before expiry. For an existing pair, even after GitHub expiry, run:

    python3 scripts/verify_v250_owner_backup.py --replay /path/to/layer-workbench-14871278509.zip --browser /path/to/layer-workbench-14880258925.zip

This calls both fixed identity guards and additionally verifies the replay member digests, emits only fixed artifact/run IDs and verified archive/member digests, refuses swapped originals and never extracts, executes or uploads files. The new CI tests the actual original pair and swapped refusal in temporary runner storage; it does not retain a copy. It is not an automatic recovery source for online CI after expiry, a license clearance, or permission to distribute either binary. No engine rebuild, retention extension, or public activation. CI pending.

## 2026-12-22: explicit offline browser restore (candidate)

After expiry, an authorized owner can restore the current browser candidate from the two saved original ZIPs, without relying on a remote artifact or replacing the historical replay baseline:

    python3 scripts/verify_v250_owner_backup.py --replay /path/to/replay.zip --browser /path/to/browser.zip --restore-browser-to /private/local/new-directory --json-only

The destination must be a new directory, with an existing parent, outside the working tree and public hosting. The owner-backup helper now rejects destinations inside its own checkout, including paths through symlinked parents. It cannot identify arbitrary external web roots or protect against concurrent filesystem changes; choose an owner-controlled private parent. Both pinned original identities are checked before the extraction guard revalidates the current browser ZIP digest and writes only the two fixed files. The default mode still performs no extraction. Use the restored files only in the explicit localhost isolated browser lab described in BROWSER_WASM_INTEGRATION.md. This operation does not run the binary, restore online CI availability, extend retention, authorize redistribution, or establish G-code parity or print readiness. CI exercises actual original restoration in temporary storage and rejects an existing destination. CI pending.

## 2026-12-22: independent offline guard regression gate (candidate)

The owner-backup workflow now runs the historical archive, current browser archive and pair-restore synthetic regression suites in an independent `offline-regression` job with read-only contents permission and no artifact download. Changes to any of the three guards or their tests trigger this workflow. The existing `backup-pair` job depends on that result and still requires both original live artifacts, metadata identity, unexpired availability, exact hashes and restoration; only that job receives Actions read permission. A missing or expired artifact remains a failure of the live gate, never a skip or a replacement baseline. After expiry, synthetic regressions can still be evaluated independently, but a green offline job does not prove live artifact availability, real Chrome execution, native G-code parity, distribution clearance or print readiness. No engine or published Pages change. CI pending.
