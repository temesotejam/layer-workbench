# Current browser candidate archive identity

The browser tests use build [45299832437](https://github.com/temesotejam/layer-workbench/actions/runs/45299832437), audit 45299832458, artifact 14880258925. This is **not** historical parity replay artifact 14871278509 (build 45284215349). As of 2026-12-20 both are unexpired: current browser candidate expires 2026-12-24 01:39:37 UTC, older replay 2026-12-23 23:09:21 UTC.

For an existing owner-held current browser ZIP, run:

    python3 scripts/verify_browser_candidate_archive.py --verify-only /path/to/candidate.zip

This checks the pinned ZIP digest and size, safe fixed ZIP members, WASM header, UTF-8 JS, and exact member sizes and hashes used by the browser gate. It does not extract, run, publish, upload, renew or substitute the binary. The separate CI metadata preflight checks live availability and the original run identity; an offline copy is not a CI input. GitHub retention settings do not retroactively extend existing artifacts. The read-only workflow downloads the exact existing artifact to runner temporary storage, verifies it and removes it; no new artifact is uploaded.

The pinned upstream [AGPL license](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/LICENSE.txt), [adapter notices](https://github.com/Hiosdra/OrcaWasm/blob/60a09e04f1990be39c8f6f35dffef1a2c9e224c4/NOTICE.md) and [workspace build source](https://github.com/temesotejam/layer-workbench/tree/5ab0f3e2cea0306f7fab1f0268c798935c355e28) are provenance references, not complete corresponding-source or third-party license clearance. See V250_ACCEPTED_ARTIFACT_INTEGRITY.md for the separate older replay audit. No new binary redistribution until the unresolved license/source questions are addressed. No Pages activation, engine rebuild, G-code parity claim or print approval.
