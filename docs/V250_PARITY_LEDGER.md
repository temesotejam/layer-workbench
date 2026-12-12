# OrcaSlicer v2.5.0 desktop ↔ WebAssembly parity ledger

Updated: 2026-11-12 (JST). This is an **evidence ledger, not a declaration of parity**.

## Proven on CI candidate

Source: official OrcaSlicer `v2.5.0` checkout plus pinned Hiosdra/OrcaWasm `60a09e04f1990be39c8f6f35dffef1a2c9e224c4`, with the tracked v2.5.0 adapter. Latest engine [candidate run 43144590877](https://github.com/temesotejam/layer-workbench/actions/runs/43144590877) (2026-11-12 02:54–03:08 UTC) compiled and linked `slicer-mt.js` (148 KiB) and `slicer-mt.wasm` (30 MiB before ZIP compression). API 0.7.0 conformance, async binding, and Node smoke tests all passed. The [corresponding patch audit 43144590811](https://github.com/temesotejam/layer-workbench/actions/runs/43144590811) passed. [Artifact 13911536781](https://github.com/temesotejam/layer-workbench/actions/runs/43144590877/artifacts/13911536781) is a 9,027,864-byte ZIP, reported unexpired (expires 2026-12-12 03:08 UTC); upload SHA-256: `e0b15f85900600fd163fc055fd141f3907278fa89af41a78d0aec90c27ff0855`.

Verified tests include synthetic mesh and selected/all-plate slicing, G-code output, 3MF basic load/export, transforms and placement, arrangement, profile operations, support enforcer/blocker modifier behavior, async slicing/progress, cancellation, and a subsequent slice. These tests show **working headless core paths**, not desktop equivalence.

The earlier candidate reported `engine.version=2.4.2` from a hardcoded string in the pinned bridge. The adapter changed the capability string to `2.5.0` and CI now checks it before building. The latest candidate's runtime smoke test confirms `OrcaSlicer 2.5.0`. This remains a **metadata fix only**, not proof that all APIs or features were ported.

## Known gaps against the desktop

| Area | Evidence / limitation | Parity verdict |
| --- | --- | --- |
| wxWidgets desktop UI, viewport and Gizmos | `SLIC3R_GUI=OFF` headless WASM build | Not ported; browser UI separate |
| Full model editing (cut, split, boolean, lay-on-face, repair, face painting) | Current one-slicer-api 0.7.0 bridge lacks complete desktop editing surface | Not demonstrated |
| Texture-to-color and texture painting | `TexturePainting.cpp` and `TextureToColor/TextureToColor.cpp` excluded for WASM due to unported OpenCV | Unsupported in candidate |
| Texture displacement bake and UV editor | Desktop GUI and image/paint workflow not connected to a browser bridge | Not demonstrated |
| Parametric design/CAD | Build explicitly sets `SLIC3R_CAD=OFF` | Unsupported in candidate |
| Python desktop plugins | Embedded Python build disabled for headless WASM; no browser plugin host | Unsupported |
| Printer discovery, device management and cloud | Native OS services and desktop integrations not available through this engine | Not ported |
| Complete 3MF semantic round-trip | Basic cases tested; textures, paint attributes, opaque entries and all printer metadata not covered | Unknown |
| Exact desktop G-code equality | No same-source native v2.5.0 vs WASM golden comparison | **Not proven** |
| Browser deployment | `SharedArrayBuffer` requires cross-origin isolation; GitHub Pages/browser host not certified | **Not proven** |
| Version shown by capability JSON | Latest runtime smoke test reports `OrcaSlicer 2.5.0` and API 0.7.0 conformance passes | Verified metadata, not feature parity |

## Required acceptance tests before any “same as desktop” claim

1. Build unmodified desktop CLI from exact official `v2.5.0` commit, record the git SHA and compiler/dependency versions.
2. Feed identical STL, OBJ and 3MF projects with identical printer/filament/process profiles into desktop CLI and WASM; compare geometry, plate placements, slice statistics, and parsed G-code motion/extrusion/toolpaths. Normalize only nondeterministic timestamps and paths. Record numeric differences, not just exit codes.
3. Cover seams, bridges, overhangs, support-enforcer/blocker, adaptive layers, multi-material, multi-plate, intricate thin walls and stress/cancellation cases, plus v2.5.0 new features explicitly.
4. Round-trip real projects with opaque metadata, paint masks, texture assets and printer settings; inspect missing entries/attributes against native output.
5. Test editor functionality and rendering in an isolated browser, including pthread/SharedArrayBuffer, worker cancellation and large files; verify web-page integration separately.
6. Implement or explicitly mark missing desktop-only features unsupported. Do not claim functional equivalence while any key feature is missing.

## Release policy

A successful WebAssembly candidate with green CI is **a valid headless slicing engine candidate**. It is **not a feature-complete OrcaSlicer desktop replica**, and does not authorize publishing an unverified WASM build to the public site. Preserve upstream source, third-party notices and existing working deployment.

## 2026-11-12: G-code comparison harness

The repo now includes `scripts/compare_gcode.py` for deterministic ordered G-code command comparison and `scripts/test_compare_gcode.py` for its unit tests. [CI #43148106810](https://github.com/temesotejam/layer-workbench/actions/runs/43148106810) passed. It normalizes numeric formatting and ignores comments but retains every command in sequence, including extrusion, temperature and printer-specific commands. It emits JSON with raw input SHA-256 values and up to 15 first differences.

**Important:** comparator unit tests passing is not a native-vs-WASM parity result. No paired native and WASM files from identical model, profiles and options have been supplied to this comparator yet. The native official v2.5.0 output must be obtained from its CLI (or the official Linux release) using a documented pinned fixture before parity can be assessed. No unverified output is marked identical. Example:

```bash
python3 scripts/compare_gcode.py --native results/native.gcode --wasm results/wasm.gcode --report results/parity.json
```

The current strict comparator does not claim semantic equivalence of differently ordered but potentially functionally equivalent G-code; it will deliberately fail closed until a difference is reviewed.

## 2026-11-12 14:21 JST: Latest CI evidence refresh

The latest candidate #43144590877 remains successful; no newer candidate run or in-progress duplicate was present at this check. Its job logs explicitly show: API conformance **all pass** (engine creation, capabilities, project manifest, selected-plate G-code asset, profile application, conversion and error paths); binding **all pass** (async slice progress, cancellation and successful re-slice); smoke **all pass** (synthetic mesh, basic 3MF, native project/profile export, transforms/arrangement, support modifier changes and configured profiles). The five comparator **unit** tests also passed in #43148106810, but no native-vs-WASM same-input G-code parity run has occurred.

Current public-site [deployment #43157710791](https://github.com/temesotejam/layer-workbench/actions/runs/43157710791) and [browser Prepare static validation #43157686401](https://github.com/temesotejam/layer-workbench/actions/runs/43157686401) succeeded. These do **not** demonstrate the WASM engine running in-browser. The frontend uses Three.js and is not yet the full OrcaSlicer GUI.

Remaining release blockers: real browser tests of STL/OBJ/3MF + native project manifest, pthread/SharedArrayBuffer hosting, 3MF semantics/texture and paint metadata, native-vs-WASM G-code comparison on pinned inputs, UI/Gizmo behavioral parity, device/printing features, and optional CAD/plugin paths. No candidate WASM was deployed to the public site.

## 2026-11-13: fail-closed G-code comparison diagnostics

The strict comparator now refuses to report a match for two identical empty,
comment-only or non-motion inputs. Each side must contain at least one G0/G1/G2/G3
motion command; this is only an input sanity gate, not a slicer or print-safety
certification. Invalid UTF-8 is rejected instead of silently replacing distinct
corrupt bytes with identical replacement characters. The JSON report retains
the first 15 ordered command differences, counts **all** mismatching command
positions, and adds exact decimal WASM-minus-native parameter deltas when
numeric command words align. These changes do not weaken exact command checks.
The comparator's unit tests exercise these guards. **No native v2.5.0 vs WASM
paired golden-file comparison has been performed by these tests.**

## 2026-11-13: optional extrusion-fixture acceptance gate

The strict G-code comparator accepts `--min-extrusion-moves N` (default **0**, preserving the previous comparison behavior).
For native-vs-WASM *slicing* fixture checks, supply a threshold such as `--min-extrusion-moves 100` only after examining that fixture's expected extrusion count.
It requires each output to contain at least N G1/G2/G3 lines with a positive E word and an XY movement or arc radius/center; E-only priming, pure travels, retractions and zero E values do not satisfy the gate.
The JSON output reports `native_extrusion_moves`, `wasm_extrusion_moves` and `minimum_extrusion_moves`.
This is a limited syntactic check: absolute E values and firmware/modal behavior are **not** simulated, and matching counts do **not** imply correct deposition or machine safety.
It prevents an identical all-travel fixture from being accepted as a representative printed G-code parity test.
Existing exact ordered command checks remain unchanged. No paired official-native v2.5.0 vs WASM full-profile comparison has been performed.

## 2026-11-13: extrusion-state fixture gate correction

The optional `--min-extrusion-moves` gate now evaluates the **change in E** rather than treating every positive absolute E word as new extrusion. It handles `M82` (absolute E), `M83` (relative E), and `G92 E...` position resets; absolute-E retractions and relative-E negative moves do not increase the count. E-only priming updates the baseline without being counted as a deposition path. Four focused regression cases were added. Initial E mode is assumed absolute; tool switching, vendor-specific extrusion modes, E-unit conversion, and firmware side effects remain outside this simple fixture sanity check. **No native vs WASM official full-profile parity result is claimed.**

## 2026-11-13: reproducible paired-fixture manifest generation

The local CLI `scripts/make_parity_manifest.py` records SHA-256 digests for five **already generated** files in each of `native/` and `wasm/`: `model.stl`, `machine.json`, `filament.json`, `process.json`, and `gcode.gcode`. Each directory must contain its own input files, copied from the same fixed fixture. Example:

```bash
python3 scripts/make_parity_manifest.py --engine native --directory results/native
python3 scripts/make_parity_manifest.py --engine wasm --directory results/wasm
python3 scripts/check_parity_pair.py --native-manifest results/native/manifest.json --wasm-manifest results/wasm/manifest.json --min-extrusion-moves 100 --report results/parity.json
```

Generation is *not* G-code slicing; it verifies supplied files and cannot authenticate how they were produced. The upstream commit in this manifest is a declared pin, not a measurement of the actual binary. A genuine native-vs-WASM acceptance result additionally requires separately recorded CLI/binary hashes, toolchain provenance, exact slicer settings and real engine-generated G-code. The test suite uses synthetic fixtures and **does not establish G-code parity**. Never send this unvalidated G-code to a printer.

The manifest generator, strict comparator and command-line fail-closed cases
passed [CI #43339006849](https://github.com/temesotejam/layer-workbench/actions/runs/43339006849)
after restoring the optional extrusion gate argument in commit
[`ee6d841`](https://github.com/temesotejam/layer-workbench/commit/ee6d84125388f40c0ae09c5ac8c944784919c407).

## 2026-11-13: preserve actual browser-WASM G-code for paired comparison

The isolated Chrome probe now writes the **actual G-code bytes returned by the pinned WASM candidate** to `parity-output/wasm.gcode`, together with a summary containing the raw SHA-256, byte count, parsed layer count, extrusion-segment count and travel-segment count. The browser workflow archives this diagnostic output for 14 days. This makes the WASM side inspectable and reusable rather than only printing a transient console summary.

The fixture is still the synthetic 12-triangle cube with the browser probe's generic PLA development profile. It is **not** the selected official Creality/OrcaFilamentLibrary full profile, and no matching native CLI G-code is produced by this workflow. The artifact is diagnostic only and must not be sent to a printer. The next acceptance gate is a separately built, source-pinned native v2.5.0 CLI on the exact same STL/profile/options, with native binary and toolchain hashes recorded before using `check_parity_pair.py`.

## 2026-11-13: multi-material G-code audit for single-nozzle and multi-extruder workflows

Added `scripts/orca-multimaterial-gcode-audit.mjs` and a focused Node test. The read-only analyzer extracts Orca's CONFIG_BLOCK fields for `filament_map`, nozzle diameter, flow ratio, nozzle temperature, maximum volumetric speed, flush matrix, prime-tower enable/width and nozzle-volume type. It separately counts standard tool selectors (`T0..T255`), AMS-related `M620/M621/M620.1` commands, and prime-tower `M624/M625` markers. It classifies a repeated map to one physical nozzle separately from a map spanning multiple physical extruders. It rejects a map that references a non-existent nozzle and a non-square flush matrix.

The new tests include both a four-filament/single-physical-extruder fixture and a four-physical-extruder fixture. This prevents treating “four filament slots” as “four independent nozzles”. The parser is syntactic and vendor-aware only at the command-family level; it does not execute macros, infer AMS hardware identity, decode M624 payloads, interpret firmware state, or certify printer safety. User-supplied G-code remains local and is not copied into the public repository. GitHub Actions result for this latest commit is pending/unavailable at the time of this note.

### 2026-11-13: exclude X1E T255 filament-unload sentinel from material audit

The user-supplied X1E-style file contains a terminal `M620 S255`, `T255`, `M621 S255` unload sequence, separate from ordinary `T0` and `T3` selectors. The non-executable audit now records `commands.unloadToolSentinelCount` separately and excludes `T255` from `distinctToolIds` and normal tool-selection counts. `T1000` and `T1100` remain vendor/reserved commands and are not counted as regular material selectors. The synthetic regression fixture covers these commands. This classification is a bounded diagnostic convention, not a firmware toolchanger implementation. The user's real file is not committed to the public repository.


## 2026-11-13: archive-level 3MF preservation gate (not semantic round-trip parity)

A new read-only, standard-library comparator, `scripts/compare_3mf_metadata.py`, records a SHA-256 for each ZIP member **after decompression**, checks bounded ZIP member counts/sizes and unsafe names (traversal, duplicate entries, symlink, encrypted members), and rejects missing 3MF content-type and model parts. Its default `--scope all` reports added, missing and byte-changed archive members even if the ZIP order/compression differs. An explicitly requested `--scope metadata` compares only `Metadata/` members to diagnose whether Orca-specific metadata survived model edits; it never claims to check geometry, non-Metadata relationships, textures or other project contents in that mode. An empty metadata selection is rejected. Neither comparison is a semantic compatibility or print-safety proof.

The included synthetic unit tests exercise equal content in differently ordered ZIPs, changed/extra metadata, changed model geometry, path traversal, duplicate members and empty-metadata guards; a new lightweight workflow `test-3mf-parity.yml` runs them without rebuilding the WASM engine. A user-provided desktop-created project (retained outside the repository) was checked locally as an **input self-baseline**, with 15 archive files including project settings, per-object model settings, and object meshes. That self-check proves only the archive is readable, not that WASM preserved it or that desktop OrcaSlicer will open a rewritten copy.

Once the WASM candidate actually exports a 3MF from this same project, compare that output against the original and inspect changed members. For non-transforming import/export, first run `--scope all`; for intentional transforms, use metadata-only as a *diagnostic* and separately verify geometry, transform hierarchy and references. Never upload real user project bytes to public CI, and never treat a metadata-only match as full 3MF parity.

## 2026-11-13: real browser WASM 3MF archive round-trip gate

[Chrome run #43407690338](https://github.com/temesotejam/layer-workbench/actions/runs/43407690338) **PASS**. A real isolated Chrome instance used the pinned v2.5.0 WASM engine to export a synthetic one-object STL project to native 3MF, reimport it via the native project-profile API, verify a one-instance manifest, convert the 3MF to a binary STL with 12 triangles, and re-export the untouched project with `preservation:"require"`. The 3MF archive bytes matched exactly. `compare_3mf_metadata.py --scope all` on those actual engine-produced files also passed; the CI job archived the evidence. The test is in `scripts/test-browser-3mf-roundtrip.mjs`, invoked through `scripts/test-engine-probe.mjs`.

The first trial runs FAILED because the project mapped-preview API returns `UNSUPPORTED` (the candidate does not implement mapped STEP previews). This is now recorded as `mappedPreviewSupported:false`; **`threeMfToStl` is a flattened geometry conversion, not a mapped preview and not a project editing API**. No original desktop-created 3MF was round-tripped through this gate. Desktop reopen, metadata after actual edits, multi-object placement, and source model hierarchy parity are unverified. The initial synthetic archive is created by the engine being tested, so this proves self-consistency only. No public deployment of WASM or 3MF editor features was made.

## 2026-11-13: variant-index CI failure and source-backed fix

[Profile CI #43390845126](https://github.com/temesotejam/layer-workbench/actions/runs/43390845126) FAILED on `Ambiguous Orca variant fallback`, caused by a JS port that rejected two variant entries sharing the same extruder ID. Pinned `PrintConfig.cpp::find_variant_index` instead takes the first matching ID (or `-1` if none), while `get_config_index_base` clamps missing-ID `-1` to zero. This was fixed and tested. The next CI failure exposed a stale real-U1 assertion: the inherited official `extruder_variant_list` has four strings, each `Direct Drive Standard,Direct Drive High Flow`, rather than being absent. The test now asserts the pinned values. [Profile run #43408017939](https://github.com/temesotejam/layer-workbench/actions/runs/43408017939) **PASS**. No multi-nozzle WASM setting forwarding was enabled.


## 2026-11-13: inspect real WASM-exported 3MF core scene structure

Added a read-only core-scene auditor, `scripts/audit_3mf_scene.py`, following the
[3MF Core Specification](https://github.com/3MFConsortium/spec_core/blob/master/3MF%20Core%20Specification.md).
Unlike the earlier ZIP member-hash comparator, this parses `3D/*.model` XML to
inventory resource objects, direct mesh triangle/vertex counts, component
references, `<build>` items and their raw **12-number 3MF transform vectors**
without confusing 3MF row-vector matrices with native Orca/WASM transforms.
The existing ZIP inventory enforces size/path bounds first; malformed IDs,
unresolved component/build references, invalid triangle indices, DTD/entity
markup, nonfinite transforms and external-part build references fail closed.
Cross-part OPC relationships, assembly-cycle detection, textures, printer
settings, image preservation and native editing are NOT implemented here.
The report deliberately does not claim native/desktop semantic equivalence.

[3MF audit unit CI #43413108463](https://github.com/temesotejam/layer-workbench/actions/runs/43413108463)
**PASS**. [Isolated Chrome CI #43413188356](https://github.com/temesotejam/layer-workbench/actions/runs/43413188356)
**PASS**: after real WASM 3MF export and untouched preservation testing, the
new scene gate inspected the actual generated `.3mf` and verified exactly one
build item and at least 12 mesh triangles. It writes
`parity-output/browser-3mf-scene.json` to the CI-only diagnostic artifact.
The same Chrome run continues to check native 3MF-to-STL conversion and
existing Prepare/slice tests, while mapped face-ID preview remains unavailable.
The geometry/build verification is stronger than identical ZIP bytes alone,
but still uses a synthetic cube exported by WASM, not a desktop-created
multi-object project. Transform changes followed by native export, face-ID
mapping and desktop OrcaSlicer reopen remain outstanding.

## 2026-11-13: bounded same-part 3MF component instance and transform audit

To make the native 3MF → editable browser viewport acceptance gate more precise, `scripts/three_mf_instance_expansion.py` now expands *same-part* core 3MF component assemblies into concrete mesh instance diagnostics. `scripts/audit_3mf_scene.py` records per-instance build-item index, mesh resource ID, component ancestry, 3MF effective transform and referenced triangle count. It also reports totals for resolved mesh instances and their instanced triangles **separately** from unique resource mesh triangles, so two placements of the same mesh are not mistaken for one printable placement.

The transform composition follows the [3MF Core Specification §3.3](https://github.com/3MFConsortium/spec_core/blob/master/3MF%20Core%20Specification.md): 12-number row-major affine 4×4 matrices with row-vector application, where a child component's transform precedes its parent and the build-item transform. The source inspector does **not** pretend this is a native Orca/WASM matrix representation. Unresolved or external component parts, cycles (including unused cyclic resources), excessive nesting, transformed coordinate overflow and exponential instance expansion are rejected rather than flattened silently. Expansion is capped at 4096 mesh instances and 64 component levels, so valid but unusually large projects may be refused by this diagnostic.

[3MF lightweight CI #43418231408](https://github.com/temesotejam/layer-workbench/actions/runs/43418231408) **PASS** (4 archive-comparison + 4 integrated scene-audit + 6 composition/graph unit tests); existing Chrome source changes also trigger its browser probe but do not change the WASM engine or published application. A real browser-generated 3MF must still be treated as a self-consistency fixture, not a desktop-authored document. **Not demonstrated:** mesh face-ID preview, full import of desktop 3MF, applying a native transform edit, semantic settings/metadata preservation after edits, desktop reopen or multi-tool printing. This audit is an inspection aid and does not certify printer-ready output.

## 2026-11-13: 3MF scene vertex bounds and conservative instance extents

The read-only `audit_3mf_scene.py` now validates all core mesh vertex
`x/y/z` coordinates as present, finite and within a diagnostic magnitude
limit, instead of accepting NaN/Infinity or missing coordinates simply because
triangle indices were in range. For each mesh resource it records local vertex
axis-aligned bounds. The existing same-part component/build expansion now
applies the **3MF row-vector** transform to the eight corners of those local
bounds and reports `conservativeWorldBounds` for every resolved mesh instance.
This reports a guaranteed enclosing AABB, **not** the exact post-rotation
vertex AABB or a viewport rendering; quantities remain in the model's source
coordinate unit, not assumed millimetres. Empty vertex lists report null
bounds; extreme transformed coordinates are rejected.

Added rotated/translated, repeated-placement and malformed-vertex regression
coverage. This is a safety/geometry-inspection step toward comparing a
native 3MF scene with a future WebGL viewport; it neither implements 3MF
editing nor proves parity with desktop OrcaSlicer. The pinned WASM candidate
and the published application remain unchanged.

## 2026-11-13: source-unit-aware 3MF viewport extent diagnostic

The read-only scene audit now validates the 3MF Core `model/@unit` enumeration
(`micron`, `millimeter`, `centimeter`, `inch`, `foot`, `meter`),
with the specification's default of millimetres when omitted
([3MF Core §3.3](https://github.com/3MFConsortium/spec_core/blob/master/3MF%20Core%20Specification.md)).
It exposes each model part's `unit` and `millimetersPerUnit`, and adds
`conservativeWorldBoundsMm` for every resolved mesh instance. Original
`transform3mf`, `localBounds` and `conservativeWorldBounds` retain their
**source-file units**; no native transforms or mesh files are rewritten.
Unknown units and excessive normalized world bounds fail closed.
This avoids treating a 1-inch cube as a 1-mm cube in a future viewport
comparison. It is still a conservative AABB inspection, not a native
WebGL/OrcaSlicer geometry or machine-printing parity result.

## 2026-11-13: actual WASM 3MF-to-STL geometry comparison gate

A new read-only `scripts/check_3mf_stl_bounds.py` and unit suite compare the **actual** converted STL from isolated Chrome `threeMfToStl()` with the original WASM-generated core 3MF. The script derives **exact used-triangle bounds** after same-part component/build transforms, converts the 3MF model unit into millimetres, and checks placed triangle count and global XYZ extents against binary STL vertices with 0.05 mm tolerance. This is not a comparison of conservative boxes: rotation and nontrivial parent transforms are covered in regression tests. The Chrome probe now archives both the actual 3MF and conversion STL plus a JSON deltas report. The gate rejects missing or non-finite STL vertices, excessive triangles and multi-part scenes outside supported cross-part semantics. Even if it passes, it is self-conversion of a synthetic cube, **not** a desktop-authored 3MF acceptance test, complete mesh correspondence, face-ID mapping, metadata parity, GUI rendering or print certification. The public page and engine build remain unchanged.

## 2026-11-14: fail-closed 3MF → STL interior-vertex diagnostic

The previous `check_3mf_stl_bounds.py` acceptance gate compared placed
triangle counts and exact global XYZ bounds, which could incorrectly accept
a deformed interior vertex without changing the overall bounding box.
It now also compares the **sorted per-axis coordinates of every placed triangle
vertex** (including repeated vertices), using the same explicit millimetre
tolerance as the bounds check (default 0.05 mm). Sorting makes the test
independent of triangle order, vertex order and winding; source triangle
instances are expanded and transformed before comparison. The STL and expanded
3MF remain subject to the 200,000-triangle diagnostic limit.

A regression now deliberately moves one vertex 0.5 mm while preserving the
triangle count and the entire XYZ bounding box: the new gate **fails**, while
reordered/winding-reversed triangles and float32 rounding below tolerance
**pass**. The JSON report includes
`axisDistributionDeviationsMm` and
`maxAxisDistributionDeviationMm`. A count mismatch fails without attempting
an axis-rank comparison.

[3MF unit tests #43462674350](https://github.com/temesotejam/layer-workbench/actions/runs/43462674350)
**PASS**, and the
[real isolated Chrome/WASM integration #43462674348](https://github.com/temesotejam/layer-workbench/actions/runs/43462674348)
**PASS** on commit `5e4d60e`. This validates the existing WASM-generated
synthetic 3MF-to-STL conversion more strictly, not native desktop compatibility.
Independent XYZ multisets are **not** a full correspondence/topology proof:
vertex positions can be exchanged between triangles without changing any
axis-wise multiset. Face IDs, 3MF settings, edited-project export and native
desktop round-trip are still unverified. Do not use this check to certify
printer-ready G-code.


## 2026-11-14: real browser two-object 3MF export reveals a hierarchy-preservation gap

The isolated Chrome test now starts from **two separate, synthetic 12-triangle STL
objects** with independently supplied project instance IDs and different X
positions. The original WASM `setObjects` session reports **2 meshes, 2
objects and 2 instances**, and native `project.3mf` export succeeds.
The archive's actual flattened native `threeMfToStl` result retains **24
triangles**, spatially divided into **12+12 disjoint mesh clusters**, and
the read-only 3MF/STL geometry checker reports **0.0 mm** max coordinate
deviation (0.05 mm allowable tolerance).

However, **the exported 3MF does NOT preserve the original two-object
hierarchy**. The measured archive has **2 resource records but only 1
`<build>` item**, a **single combined 24-triangle mesh resource** (plus
one component wrapper), and the new native `initProfile` /
`getManifest` sequence reports **1 object and 1 instance**. The
single placed mesh spans X=88..168 mm in the exported model. Therefore
the two original movable objects have become a single assembly/mesh for
the tested export path. The correct result is **geometry retained,
object/instance editability lost**. Source API instance translations
are not preserved as two independent native build transforms.

The first strict two-object round-trip gate
[Chrome CI #43467971644](https://github.com/temesotejam/layer-workbench/actions/runs/43467971644)
**FAILED** specifically on the loss of distinct imported instances.
After inspecting the failure rather than disguising it, the test was
changed into an explicit **capability-gap diagnostic**: it checks
that two source objects and both 12-triangle spatial clusters exist,
records `multiObjectRoundTripSupported:false`, and leaves future
native hierarchy preservation as a separate unsatisfied acceptance
criterion. [Chrome CI #43468246862](https://github.com/temesotejam/layer-workbench/actions/runs/43468246862)
**PASS** as a diagnostic; **not** a multi-object round-trip parity PASS.

This is a synthetic WASM-authored input, not a desktop-created 3MF.
There is still no verified mapped face-ID preview, native transform
editing on a reimported project, preservation of desktop metadata,
native G-code parity or printer-safe output. The targeted next change
is to inspect and repair the v2.5.0 WASM native export/import model
hierarchy path, while keeping the already-built engine isolated from
public Pages until that bridge and its tests are validated.


## 2026-11-14: opt-in native 3MF plate-origin viewport mapping (experimental)

The existing public Prepare viewer previously auto-centered every imported file,
including 3MF. That erased the absolute plate placement when the 3MF
`<build>` already carries translations. The isolated localhost
`?engineLab=1` viewport now keeps the ThreeMFLoader-provided build transforms,
mapping only the native 256 mm plate origin by (-128, -128) in X/Y; it does
**not** lower the original Z geometry to zero or independently center components.
The normal public viewport behavior is unchanged.

The same pinned WASM two-cube exported 3MF fixture used in the native API
diagnostic is loaded into the actual browser WebGL viewer by a new Chrome
acceptance check. The isolated read-only `__layer3mfViewportAudit` reports
the imported scene bounds and verifies the 80 mm X extent and the two separated
regions around the centered plate; it is inaccessible without isolated
localhost and explicit `?engineLab=1`. Actual [isolated Chrome CI #43478647654](https://github.com/temesotejam/layer-workbench/actions/runs/43478647654) **PASS**; the job log contains the explicit `PASS: isolated 3MF viewport native build placement` assertion. [Public Prepare Chrome smoke #43478647657](https://github.com/temesotejam/layer-workbench/actions/runs/43478647657), [static validation #43478647860](https://github.com/temesotejam/layer-workbench/actions/runs/43478647860), and [Pages deployment #43478647579](https://github.com/temesotejam/layer-workbench/actions/runs/43478647579) also passed. These success results are limited to the tested synthetic scene and existing smoke; not full 3MF parity. This is only **viewport geometry placement**.
The current native exporter merges the two source objects, and the browser
still imports the 3MF as one selectable entry; there is **no proof of native
multi-object editability, arbitrary desktop 3MF metadata preservation, full
3MF model coordinate semantics, native transform editing, save/reopen, or
G-code parity**. The published page does not load WASM automatically.

## 2026-11-14: local per-build-item 3MF viewport selection (staged)

In the isolated localhost `?engineLab=1` diagnostic, the Three.js r180
`ThreeMFLoader` project root exposes a child per 3MF Core `<build>` item.
The local viewer now creates **one selectable entry per top-level build item**
without flattening component descendants, re-centering individual objects,
or changing the source archive. Numeric X/Y/Z movement, rotation and scale
are **browser scene edits only**; deletion of one entry leaves its sibling
in the viewport. Inputs with no renderable build geometry or more than 64
items fail closed. Public normal-mode imports stay grouped as before.
The engine-lab panel now loads only on isolated localhost with explicit opt-in.

An independent, deterministic, synthetic Core 3MF fixture has **two build
items** for the same cube resource at native X=90 and X=150 mm. CI first checks
its source structure using `audit_3mf_scene.py`, then the actual Chrome
viewport checks two separately selectable meshes, individual world bounds,
a +5 mm edit of only the second viewer item and selective removal. This
does NOT repair the WASM candidate's observed two-object native 3MF export
collapse (2 objects → 1) or provide native project transform/save parity.
No desktop-created project, metadata preservation, mapped face IDs or real
printer G-code is certified by this test.

## 2026-11-14: staged native 3MF object-preservation patch (not yet a verified engine)

The observed native WASM 3MF export path merged all manifest instances into a
single binary STL mesh before writing a 3MF. A **fail-closed patch candidate**
in `scripts/patch-orcawasm-3mf-object-export.py` now replaces only that
pinned export branch, constructing a separate native `ModelObject` for each
manifest instance via the existing `build_project_plate_model` bridge helper,
then invoking `write_project_model_3mf`. The desktop upstream source is left
untouched, and the patch is **not** applied to the published application.

The patch's three unit tests exercise the exact branch, reject changed/duplicate
anchors and reject a second application. The lightweight audit clones the pinned
OrcaWasm source, validates these anchors, and applies the patch in a disposable
checkout. This is **source-path preparation only**: correctness, object hierarchy
on exported files, runtime errors, metadata, and desktop compatibility cannot
be declared until a **new** candidate WASM build, isolated Chrome multi-object
round-trip, and desktop-created 3MF comparisons pass. The previously verified
WASM candidate #43144590877 is unchanged.

## 2026-11-14: isolated Chrome acceptance for newly rebuilt native 3MF candidate

A separate `verify-native-3mf-candidate.yml` workflow now triggers **only after a successful** `Build v2.5.0 WebAssembly candidate` run, downloads the artifact from that exact run, and uses `scripts/test-candidate-browser-3mf.mjs` in isolated Chrome. The strict gate requires two native objects, two reimported instances, 24 retained triangles and separate placements, followed by independent Core 3MF structure and STL geometry diagnostics. It cannot silently downgrade a hierarchy failure into a diagnostic PASS. The existing browser integration workflow remains pinned to the previous known-good candidate #43144590877. The new workflow does not publish any candidate to the Pages app. This is an **acceptance plan, not a passed runtime test** until the new candidate has finished building and the downstream Chrome workflow reports success. Desktop-created 3MF, metadata parity, full native G-code parity and print safety remain separate unverified gates.


## 2026-11-14: rebuilt 3MF exporter compiles; independent smoke regression blocks release

[Candidate run #43502341006](https://github.com/temesotejam/layer-workbench/actions/runs/43502341006)
**FAILED** after the experimental per-instance 3MF exporter **compiled and linked**
successfully (339/339 build steps, 30 MiB `slicer-mt.wasm`). Its pinned
OrcaWasm `build-local-wsl.sh` then ran its embedded smoke suite and reported
**one functional failure**:
`support-enforcer did not change support output from the automatic-support baseline`.
The remaining smoke cases displayed in the log passed, but that does not erase
this failure. The smoke suite exited with code 1, so the build job was FAIL,
no verified candidate WASM artifact was released, and the downstream Chrome
verification was skipped. The exporter patch's native multi-object runtime
assertions were **not reached**. This is not a C++ compile failure and must not
be reported as a verified multi-object fix. The relationship between this
support-enforcer failure and the exporter change is not yet established.

To obtain independent evidence without weakening that smoke assertion, the
candidate workflow now validates the **exact pinned terminal smoke invocation**
in the disposable OrcaWasm builder script, removes only that embedded duplicate,
then runs the *unchanged* upstream `scripts/smoke-test.mjs` once in its
existing fail-closed CI test step. If the source trailer drifts, the workflow
stops instead of silently removing a different block. The multi-object 3MF
runtime test explicitly runs when compilation succeeded, even if the separate
smoke gate failed. No artifact is released from a failed job. The heavy WASM
build is still triggered only for source/CI changes, not for documentation or
routine monitoring. This change is **test orchestration only**, not a confirmed
engine or UI behavior fix.

See [workflow commit dca4cc4](https://github.com/temesotejam/layer-workbench/commit/dca4cc472e9f92ba93464ddb6d4d9c050f327959)
and [new candidate run #43505545279](https://github.com/temesotejam/layer-workbench/actions/runs/43505545279).
At the time of this note the new run has not yet established the strict
two-object hierarchy acceptance result. Follow-up: read its native export test
and smoke logs separately, investigate the support-enforcer assertion if it
still fails, then require isolated Chrome and desktop-created 3MF fixtures
before changing the candidate's release status.

## 2026-11-14: independent 3MF hierarchy gate passes; support smoke still blocks release

[Rebuilt candidate #43505545279](https://github.com/temesotejam/layer-workbench/actions/runs/43505545279)
completed as **FAIL**. C++ build, API 0.7.0 conformance and asynchronous
binding checks passed. Importantly, the previously unreachable independent
native 3MF regression now ran and logged
`PASS: rebuilt candidate preserves two native 3MF objects, two instances, 24 STL triangles`.
That is direct **Node/WASM evidence for the synthetic two-object case**,
NOT a clean candidate release or an isolated Chrome result. No artifact was
released; the downstream workflow was skipped.

The one blocking test was the original support modifier scenario, again
failing on `support-enforcer did not change support output from the
automatic-support baseline`. The same pinned smoke source passed twice
against the earlier candidate #43144590877, so an engine regression cannot
be excluded. Inspection of the pinned test found its generic-PLA test
configuration set `support_type` and `support_threshold_angle` but did
**not explicitly set `support_enable`**. The separate Voron modifier
fixture explicitly enables supports and passed. This is a plausible source
of test sensitivity, **not yet a proven root cause**.

The next candidate stages a small fail-closed patch to **only the smoke
fixture setup** in the disposable pinned OrcaWasm checkout, adding
`support_enable: 1`. It retains the original strict requirement that
support-enforcer and support-blocker actually change sliced G-code relative
to baseline; no assertion or C++ engine behavior is weakened. Both the
lightweight audit and candidate build unit-test the exact anchor and reject
source drift. If this still fails, treat it as a real functional regression
and investigate the native support-modifier pipeline, not as permission
to skip the smoke gate. The experimental 3MF export patch is unchanged,
and WASM is not published. An isolated Chrome acceptance and desktop
3MF comparison remain required even if the next candidate passes.

## 2026-11-14: object-preserving 3MF candidate and strict absolute placements verified in Chrome

The experimental exporter candidate [build #43517364379](https://github.com/temesotejam/layer-workbench/actions/runs/43517364379) **PASS** (API conformance, asynchronous binding, generic support modifier smoke, independent native two-object export). Explicit `support_enable: 1` in the *test fixture* resolved the previously blocking support-enforcer smoke failure **for this candidate**; it does not by itself establish a general support-modifier correctness proof. The binary is not deployed to the public site.

The corresponding [isolated Chrome workflow #43519230388](https://github.com/temesotejam/layer-workbench/actions/runs/43519230388) **PASS**, requiring two native 3MF objects, two reimported instances, 24 retained triangles and a matching 3MF/STL geometry diagnostic. Stronger per-object XYZ assertions subsequently ran on the same successful **pinned** candidate without repeating the heavy engine build: [placement check #43526517692](https://github.com/temesotejam/layer-workbench/actions/runs/43526517692) **PASS**. Its synthetic 20-mm cubes are verified individually at X=90..110 and X=150..170 mm, Y=90..110 mm, Z=0..20 mm, tolerance 0.05 mm. This goes beyond the earlier 60-mm centroid-separation check by checking absolute plate coordinates and both bodies independently.

The **older** approved-to-date isolated WASM binary (#43144590877) instead returned X=88 mm for the first cube in this stronger comparison, causing [legacy verification #43526450440](https://github.com/temesotejam/layer-workbench/actions/runs/43526450440) to **FAIL** when the new strict assertion was initially applied to both generations. This does *not* show a regression in the rebuilt exporter. The Chrome test now has explicit `requireExactPlacement` behavior: the legacy workflow retains its earlier geometry/hierarchy-gap diagnostic and reports whether exact placement matches, whereas the accepted-candidate workflow **must** reject any deviation greater than 0.05 mm. Do not interpret a legacy diagnostic PASS as newly validated absolute-placement support.

**Still unverified:** desktop-authored OrcaSlicer 3MF round trips, project metadata/profile preservation, native transform editing after reimport, true mesh/face identity, same-full-profile desktop-vs-WASM G-code, multi-extruder support, production deployment and actual printer safety. The next feature milestone is independent edit-and-resave of one imported object through an upstream-native model transform API rather than rebuilding a flattened STL or modifying only the Three.js scene.

## 2026-11-14: isolated native manifest instance edit → 3MF export/reimport gate

A new strictly scoped test now edits the **second** 0.7.0 project manifest
instance (Z 90° rotation, 1.5 nonuniform scale and translation) while leaving
the first instance unchanged. It sends the original two synthetic STL blobs
and edited manifest to the *existing* `session.setObjects` API, exports the
new rebuilt v2.5.0 WASM candidate's native `project.3mf`, reimports that file,
and independently checks 2 objects, 2 instances, 24 triangles and exact XYZ
bounds of both bodies (0.05 mm tolerance). The source geometry is never edited
in Three.js or flattened into one object for this test. The CI archives the
actual edited 3MF, converted STL and diagnostic report, and validates their
core structure and STL geometry using the existing read-only Python tools.

**Critical scope limit:** This uses `setObjects` to replace a session whose
source is *two synthetic STL blobs*. It is **not** a native instance-transform
mutation on a project loaded via `initProfile('project.3mf',...)`, and cannot
preserve its opaque metadata; the source is neither desktop-authored nor
print-ready. The pure JS transform adapter rejects missing/duplicate IDs,
non-finite/singular/perspective matrices and oversized inputs. Its acceptance
workflow reuses candidate artifact #43517364379 and does **not** rebuild the
heavy C++ engine, enable WASM on Pages, or claim desktop editing parity.

Next blocker: expose and verify a native bridge operation that can apply a
selective transform directly to an **imported** 3MF project while reporting
whether settings, per-object metadata and non-native archive entries can be
preserved. Do not conflate manifest replacement with lossless 3MF editing.

**Verified outcome (2026-11-14 JST):** [isolated accepted-candidate Chrome run
#43528571920](https://github.com/temesotejam/layer-workbench/actions/runs/43528571920)
**PASS** for the new browser-native manifest edit test and existing strict
placement test. The browser wrote a two-object native edited 3MF, reimported
2 objects / 2 instances, retained 24 triangles, and satisfied the independent
per-object STL bounds checks: unchanged first cube X=90..110 mm, changed second
cube X=145..175 mm (local Y scale 1.5 with 90° Z rotation), both within
0.05 mm of their expected XYZ bounds. The workflow also archived the edited
3MF/STL pair and structural/geometry reports. Candidate source and WASM binary
were unchanged; the published Pages app did not enable the experimental engine.

The initial test run [#43528453883](https://github.com/temesotejam/layer-workbench/actions/runs/43528453883)
**FAIL** because a Node assertion object was unavailable inside Playwright's
browser evaluation context. It was replaced with browser-local fail-closed
assertions in commit `d75083f`; the rerun passed. That test-harness error did
not indicate a confirmed native-export defect. The remaining imported-3MF
native editing and metadata-preservation acceptance criteria above are **still
unmet**.

## 2026-11-14: independently generated 3MF Core -> actual WASM native import gate

An **independent Core 3MF fixture** generated by
`scripts/make_3mf_two_build_fixture.py`, rather than by the WASM exporter,
was newly passed to the accepted v2.5.0 candidate inside COOP/COEP-isolated
Chrome. It has one shared 20-mm cube resource and **two separate build
placements** at X=90 and X=150 mm. This probes native imports from outside
the engine's self-generated project archives, without using real user
files or claiming compatibility with OrcaSlicer desktop metadata.

[First Chrome run #43536942667](https://github.com/temesotejam/layer-workbench/actions/runs/43536942667)
**PASS**: `threeMfToStl` yielded 24 triangles, correctly placed at
X=90..110 and X=150..170 mm, and `initProfile('project.3mf', bytes)`
accepted this externally generated Core file. The native manifest reported
API 0.7.0, 2 meshes, 2 objects, 2 instances and 1 plate. An untouched
`preservation:'require'` export was **byte-identical** to the 1052-byte
input archive. Its STL coordinates were also checked using the independent
`check_3mf_stl_bounds.py` diagnostic.

The exploratory result is now promoted to **strict assertions** in the
accepted-candidate Chrome regression test, reusing the already successful
WASM artifact (#43517364379) with no heavy rebuild. Source file and
diagnostic report remain in CI-only evidence; no WASM binary is added to
Pages. Unsupported imports and preservation failures will now fail this
acceptance gate instead of being quietly reported as success.

**Still NOT established:** desktop OrcaSlicer-authored full 3MF compatibility,
modified-then-preserved archive metadata, transformations on a project
already loaded via `initProfile`, component hierarchy beyond the tested
Core fixture, arbitrary printer profile retention, G-code parity or
print safety. Next implementation step is an upstream-native, transactional
instance transform operation for imported project state, together with
metadata and object-identity comparison on re-export.

**Strict acceptance follow-up:** [Chrome run #43537269103](https://github.com/temesotejam/layer-workbench/actions/runs/43537269103)
**PASS** on the pinned native candidate. In addition to the earlier
diagnostic observations, the test now actively FAILS if independent Core
3MF import rejects the file, changes the two-object/two-instance native
hierarchy, produces wrong STL geometry, or fails untouched byte-for-byte
preservation. This still does not exercise imported-object mutations.

**Pages CI reliability note:** [deployment #43537269008](https://github.com/temesotejam/layer-workbench/actions/runs/43537269008)
failed even though upload succeeded. The deploy action initially saw zero
`github-pages` artifacts, and a failed-job rerun uploaded a second artifact
with the same name, leading to a duplicate-artifact error. The deployment
workflow now separates artifact upload and deployment into dependent jobs.
This is CI orchestration only; the published app and WASM release policy are
unchanged. New deployment results must be checked before declaring the
hosting issue resolved.


## 2026-11-14: proposed fail-closed safety guard for imported 3MF replacement

Source audit of pinned OrcaWasm \`oneslicer_project_set_objects\` found a
metadata-preservation false-positive: importing a 3MF retains source ZIP bytes,
but subsequent \`setObjects\` **clears** those bytes and sets
\`native_project_dirty=false\`. A later \`export("project.3mf",
{preservation:"require"})\` can then succeed even though the imported
project was discarded. Similarly, an imported project with a dirty manifest
but no unrecognized ZIP entries is not inherently losslessly regenerated.

The staged, pinned-source-only bridge patch adds a sticky
\`native_project_replaced\` bit until \`reset_project\`, and refuses
\`preservation=require\` after imported-project replacement **or** dirty
native project mutation. \`preservation=best-effort\` remains possible after
replacement but emits an explicit \`native-project-replaced\` data-loss
warning. This does not recover discarded metadata, expose a native
instance-transform operation, or validate desktop-authored projects.

The new isolated-Chrome regression starts from the independently generated
two-build Core 3MF. It asserts a byte-identical untouched export, replaces
the imported project with a synthetic single cube using \`setObjects\`,
requires strict preservation to **reject** that destructive action, and
requires a best-effort data-loss warning. The test is only enabled on the
**new rebuilt candidate** via \`CHECK_REPLACEMENT_GUARD=1\` and is not
applied to the previously accepted #43517364379 binary. No WASM is
enabled on the public Pages build. Audit, build and Chrome statuses must
be checked from GitHub Actions before treating this safety patch as verified.


## 2026-11-14: independently gated rebuilt-WASM imported-3MF preservation regression

[Candidate build #43543086458](https://github.com/temesotejam/layer-workbench/actions/runs/43543086458)
**FAIL** in the *generic support-enforcer smoke test*, despite successful C++ compile,
API conformance, asynchronous binding checks, and the independent **two native
3MF objects / two instances / 24 STL triangles** regression. Adding an explicit
`support_enable: 1` to that pinned smoke fixture did not resolve the lack
of a G-code change; this is **not** evidence that the imported 3MF preservation
guard fails. No candidate WASM artifact was approved/uploaded and the dependent
isolated Chrome workflow was skipped. Do not weaken the smoke assertion or
describe this build as green.

Added `scripts/test-v250-imported-replacement-guard.mjs` as a **separate strict
Node/WASM runtime gate**, called immediately after compilation and before the
potentially failing support-modifier smoke. It consumes a *fresh, independently
generated Core 3MF with two build placements* (not desktop-authored), verifies
the byte-identical untouched `preservation=require` export, intentionally
replaces it with a one-object synthetic STL using `setObjects`, demands a
specific strict-preservation refusal, requires
`warnings[].code = native-project-replaced` for best-effort export, and
checks that re-importing a fresh clean project resets the sticky guard.
A JSON-only report is archived even when an unrelated smoke step fails;
the unapproved WASM binary is **never** archived by this report step.

The smoke step is now independently gated on completed compilation rather
than the earlier guard's pass, so both failures are visible. The build job
still FAILS when either guard or smoke fails, and the Chrome acceptance
workflow still requires a fully successful candidate build. These are new
test/CI changes, **not yet an observed PASS for the new guard test**.
The next build's specific runtime outcome must be inspected before approving
or attempting broader 3MF metadata editing. No public production feature,
printer G-code, or metadata-lossless edit is enabled by this change.

## 2026-11-14: rebuilt 3MF preservation guard — successful Chrome acceptance

The newly patched OrcaSlicer v2.5.0 WASM [candidate build #43547498902](https://github.com/temesotejam/layer-workbench/actions/runs/43547498902) **PASS**: C++ build, API conformance, asynchronous binding, independent imported-Core-3MF replacement guard, support-enforcer/blocker smoke and the two-object native 3MF export regression. The imported guard's Node execution explicitly confirmed that a clean import can be exported byte-identically with `preservation=require`, that `setObjects` replacement causes a strict refusal, that `best-effort` returns a `native-project-replaced` data-loss warning, and that importing a new clean 3MF resets that state.

The follow-on [isolated Chrome acceptance #43549216937](https://github.com/temesotejam/layer-workbench/actions/runs/43549216937) initially **FAIL** at an acceptance-*harness* dependency: the separate Chrome job tried to open `parity-output/independent-core-two-build.3mf` even though this fixture was created only in the earlier build job and was not part of its artifact. The previously completed browser checks of two separate objects, 24 triangles, exact placements and transform/edit/reimport had already passed. No WASM failure was established by this missing-file error.

Commit [`76d4330`](https://github.com/temesotejam/layer-workbench/commit/76d43308a4539b369525901d0eae664620df3961) updates `scripts/test-candidate-browser-3mf.mjs` to regenerate the deterministic, independent synthetic Core fixture **inside the Chrome test job** using the pinned local Python generator, then reject an empty/non-ZIP file before sending it to the engine. No fixture is published or downloaded from an untrusted URL. This does not change the engine or production UI and therefore did **not** trigger a heavy candidate rebuild.

A targeted **rerun of the failed Chrome job only**, using the exact previously successful WASM artifact, passed in [#43549216937, attempt 2](https://github.com/temesotejam/layer-workbench/actions/runs/43549216937). The log explicitly includes: independent Core import with two objects/two placements and correct bounds, untouched byte-identical source archive export, imported-project replacement strict refusal, and the best-effort metadata-loss warning. The independent accepted-candidate Chrome regression [#43554148587](https://github.com/temesotejam/layer-workbench/actions/runs/43554148587) and Pages [#43554148585](https://github.com/temesotejam/layer-workbench/actions/runs/43554148585) also passed after the script change.

**Still not demonstrated:** native in-place mutation on an *imported* 3MF (without destructive `setObjects` replacement), desktop-authored full-project 3MF compatibility, opaque metadata preservation after editing, native desktop versus WASM full-profile G-code parity, or a production-isolated browser host. A successful strict **refusal** to discard metadata is a safety improvement, not lossless editing. The public Pages app still must not enable unverified WASM slicing.

## 2026-11-14: strict placed-triangle membership diagnostic

The independent read-only `check_3mf_stl_bounds.py` now compares **sorted
3D vertex triples within each placed triangle** (and then sorts triangles),
in addition to existing triangle count, AABB and independent per-axis vertex
coordinate distributions. It reports `maxTriangleVertexDeviationMm` and
fails if the new deviation exceeds the explicit millimetre tolerance.
The new regression swaps complete XYZ vertices **between** two triangles:
the old AABB and axis-distribution checks would both pass at zero error,
but the changed triangle membership must now FAIL. Winding and triangle order
remain intentionally irrelevant. The 200,000-triangle diagnostic cap remains.

This sorted, tolerance-based comparison can conservatively reject near-tied
vertices whose ordering changes under floating-point rounding; it does not
prove indexed mesh topology, face/vertex identity, normals, material metadata,
desktop OrcaSlicer parity or print safety. It is a stricter WASM 3MF→STL
regression gate, **not** a native G-code comparison. CI execution results for
this patch must be checked separately; success must not be presumed.

## 2026-11-14: fail-closed G-code preview word parsing

The localhost-only experimental G-code 2D/3D preview now validates **all** of
each G0/G1/G2/G3/G92 movement's numeric words before changing its modal XYZE
state. Previously, a global regex could accept `X10` from the malformed
`G1 X10oops Y5 E1`, silently drawing a credible but incorrect extrusion.
Malformed, duplicate, checksum-bearing, and unsupported-axis commands are
omitted as an entire movement and counted as `skippedMalformedMotion`; a
subsequent valid movement retains the last valid endpoint. Feedrate and common
nongeometric numeric F/S/P fields are parsed but not interpreted. Compact
`G1X10Y20` and `N15G1X20` are supported. To avoid an ambiguous compact
`X1E2`, exponential values require signed exponents such as `X1E+2`.

This is conservative diagnostic rendering, not validation of arbitrary
printer firmware G-code syntax or safe toolpath reconstruction. In particular,
checksummed input is omitted rather than accepting unchecked checksums;
vendor macros, firmware retraction semantics, actual nozzle/material mapping,
and native OrcaSlicer preview parity are still unsupported. A local parser
regression explicitly proves no phantom path is drawn for malformed commands.
The WASM engine and published slicing capabilities are unchanged.

## 2026-11-14: compact motion words in strict native/WASM G-code comparison

The read-only native-vs-WASM comparator `scripts/compare_gcode.py` now
recognizes **fully valid compact G0/G1/G2/G3 words**, including
`G1X10Y20E1`, `N15G01X10E1`, signed exponent coordinates and mixed
spaced/compact numeric parameters. It normalizes their numeric values and
counts extrusion-state fixture moves with the same strict ordered comparison
as spaced motion lines. Previously, compact lines could be mistaken for
non-motion and cause false fixture diagnostics or omit numeric mismatch
details. A malformed or checksummed compact line is retained verbatim rather
than partially converted, and unrelated vendor M-code text is left untouched.
New unit tests cover equivalent formatting, numbered lines, parameter deltas,
malformed words and vendor-command conservatism.

This **does not execute G-code**, validate machine-specific syntax, establish
any native OrcaSlicer v2.5.0 vs WASM output parity, or relax differences
in the motion-command order. The true paired full-profile comparison is
still outstanding; test and CI status must be checked independently.


## 2026-11-14: bounded absolute process speed profile bridge (candidate CI)

The opt-in localhost-only Orca profile adapter now recognizes three native
process keys, `outer_wall_speed`, `inner_wall_speed`, and `travel_speed`,
as **absolute numeric millimetres/second** values. The restricted flat
process override parser accepts the same keys. The diagnostic input bounds
are 1–800 mm/s for wall speeds and 1–1500 mm/s for travel speed; these are
parser bounds, **not** a claim that any attached printer supports those speeds.
Inheritance is resolved before forwarding. Percent-relative speed strings,
multi-nozzle arrays, nonnumeric values and values outside the bounds are
rejected rather than guessed. Existing unsupported fields remain excluded.

A new isolated-Chrome regression compares actual candidate-WASM G-code
generated with the same STL/transform, layer height and shell count before
and after changing only these three process speed overrides. It requires
the engine to finish and the G-code SHA-256 to change. Hash difference alone
does not establish exact feedrate semantics, full-profile fidelity or native
desktop G-code parity. The corresponding pinned upstream Creality fixture
will continue running in its separate read-only CI job. **CI results for this
new change must be observed separately, not assumed PASS.**

No engine binary, production public-site slicing or printer-ready profile
is enabled by this change. Next work remains true native in-place 3MF
editing and full native-vs-WASM paired same-input comparison.


## 2026-11-14: observed native-WASM process speed test PASS

[Pin-verified upstream profile CI #43574539971](https://github.com/temesotejam/layer-workbench/actions/runs/43574539971)
**PASS** on commit `31e94fc`. The real upstream v2.5.0 Creality CR-10
0.20 mm chain resolved `outer_wall_speed=25`, `inner_wall_speed=30`
and `travel_speed=120` mm/s; 228 process keys in that selected chain
remain unsupported, and neither a full printer configuration nor real
printability has been verified.

[Isolated Chrome CI #43574539928](https://github.com/temesotejam/layer-workbench/actions/runs/43574539928)
**PASS**: two STL objects on one native plate, the same layer height and shell
count, then bounded numeric wall/travel speeds were changed through the
restricted `orca.native-json` profile operation. The browser's genuine WASM
G-code bytes changed and the read-only path preview remained functional.
This is an integration smoke and hash-difference check; it does not prove
specific native feedrates, official full-profile parity or safe real printing.
[Pages #43574539931](https://github.com/temesotejam/layer-workbench/actions/runs/43574539931)
**PASS**; the unverified WASM engine was not enabled on Pages.


## 2026-11-14: independent native first-layer height bridge (CI pending)

The localhost-only restricted process adapter now accepts OrcaSlicer's
`initial_layer_print_height` independently of `layer_height`, within a
conservative 0.06–0.50 mm diagnostic range. Flat test overrides and inherited
raw process profiles both forward only a finite absolute millimetre value;
percentage strings, arrays and out-of-range values fail closed. No
machine-specific first-layer calibration or real printer safety is implied.

The isolated Chrome acceptance test has a stronger observable gate than a
G-code hash: with the same two-STL fixture and unchanged wall, speed and
regular layer settings, it alters only the first-layer height to 0.26 mm
and checks the first **deposited** G-code layer's Z position. This assumes
an unrafted flat synthetic cube with no printer-specific Z offset; it is
not a general firmware simulator or full-profile parity test. **The new
GitHub Actions result must be inspected separately; do not presume PASS.**
No engine source/pthread build material was modified, and no new WASM engine
was authorized for the public Pages deployment.

## 2026-11-14: modal commanded G-code feedrate in local Preview (CI pending)

The read-only G-code toolpath parser now retains each G0/G1/G2/G3 segment's
**modal commanded F** in mm/min (including G20/G21 unit conversion and
carry-forward for moves without a fresh F). It rejects nonpositive and
implausibly large F words before mutating XYZE/modal state. Missing F is
represented as `null`, never inferred. The isolated 2D layer diagnostic
shows the minimum and maximum commanded F of the layer's deposition segments
in mm/s, or explicitly reports that F is unavailable. The actual candidate
WASM Chrome acceptance probe now requires positive modal F on its deposited
G-code segments, rather than relying on a source-only parser unit test.

This is **not** actual head speed or elapsed time: firmware acceleration,
jerk, cooling, flow limits and printer execution are not simulated. No speed
color mapping, verified machine profile, physical printer output or published
WASM slicing is enabled. CI status must be inspected after this commit.

## 2026-11-14: bounded Preview feedrange and stronger speed-effect gate (CI pending)

The 2D layer's commanded-F minimum/maximum calculation now uses a constant-
stack loop rather than spreading an untrusted segment array into Math.min/max,
which can throw for a valid 200,000-segment diagnostic. The isolated Chrome
acceptance test also compares distinct **deposited G-code F words** between
unchanged profile geometry and wall/travel-only speed overrides. This closes
the prior gap where a changed G-code SHA could reflect metadata alone. These
are G-code command values, **not** measured physical toolhead speeds or Orca
desktop native-vs-WASM parity. CI outcome must be confirmed independently.

## 2026-11-14: investigation of process speed smoke false positive (CI pending)

[Chrome #43584553138](https://github.com/temesotejam/layer-workbench/actions/runs/43584553138)
**FAIL**: when the diagnostic only raised outer/inner wall and travel speed
limits (35/65/110 mm/s), the actual native WASM deposited extrusion F words
were unchanged despite different output G-code hashes. Therefore the prior
hash-only acceptance was too weak; we retract any claim that that specific
speed-change fixture proved a real feedrate change. This can happen when
other path/cooling/flow speed caps dominate, or when the native adapter does
not apply the intended fields. The next safe fixture explicitly lowers the
requested outer/inner wall speeds to 5/8 mm/s and travel speed to 20 mm/s,
then compares physical G-code F words. If it also fails, native config
application must be diagnosed rather than masking the failure.


## 2026-11-14: surgical single-build Core 3MF transform edit (CI PASS)

[3MF audit CI #43587392241](https://github.com/temesotejam/layer-workbench/actions/runs/43587392241) **PASS** on commit `cdfc073`: 4 new focused cases and all previously existing 3MF archive/scene/geometry tests pass. Earlier attempts failed on a test syntax typo and an assertion message mismatch, both fixed; neither failure demonstrated a production or WASM defect.

A new **offline diagnostic** `scripts/edit_3mf_build_transform.py` edits one
explicit `3D/3dmodel.model` Core `<build><item transform="...">` attribute
in an *independently generated* two-placement 3MF. It selects by zero-based
build-item index and uses the **3MF 12-number row-vector convention** (not a
Three.js or one-slicer-api native 4×4 matrix). It checks the existing scene
with the bounded 3MF audit, refuses malformed/singular transforms, ambiguous
attribute syntax, invalid ZIP paths, multi-model parts, missing transforms,
overwrites and in-place source writes. After writing a separate archive, it
verifies exactly one decompressed ZIP member changed, other build placements
and mesh counts survived, and all other ZIP member payloads (including opaque
metadata files) match byte-for-byte after decompression. A new synthetic
unit suite checks these cases through the lightweight 3MF CI workflow.

**Limits:** This is neither a new WASM API nor an OrcaSlicer desktop-created
3MF edit. Other ZIP members' bytes are preserved, but their semantic
consistency with the changed model transform is *not guaranteed*. Even
`3D/3dmodel.model` is only changed by a narrow, explicitly present attribute
replacement, not a full native project metadata update. Archive compression
bytes may change. It is intentionally not wired into the public browser UI,
does not certify desktop reopening/G-code or real printing. Next gate is
an imported-3MF **native in-place** session edit with metadata-aware semantics
and independent browser/desktop validation.

### 2026-11-14: edited Core archive imported by accepted native WASM

[Isolated Chrome #43587544199](https://github.com/temesotejam/layer-workbench/actions/runs/43587544199) **PASS** with the previously accepted (not rebuilt) v2.5.0 WASM candidate. A separately generated Core 3MF was surgically edited at build index 1, shifting that 20 mm synthetic cube from X=150–170 to X=180–200 mm while retaining the first placement X=90–110 mm. The isolated browser imported the edited archive through the native 3MF project API, verified two native objects/instances, 24 flattened triangles with the changed XYZ bounds, and byte-identical `preservation=require` export of the **already edited, then untouched** archive. It does **not** demonstrate in-session native editing, editing a real desktop 3MF, semantics of opaque metadata after a change, or native-vs-WASM G-code parity. No new engine binary or public slicer behavior was enabled.

## 2026-11-14: unit-aware relative Core build placement move (CI pending)

The offline Core 3MF editor now accepts `--translate-mm DX DY DZ` as an
alternative to replacing the full 12-value transform. The selected item's
world-axis movement is converted from mm to the model's declared `unit`,
and only translation slots 9–11 change; existing rotation, scale and sibling
placements are retained. The synthetic regression covers a previously
rotated/nonuniformly scaled item, an `inch` model, opaque-member retention,
and invalid/no-op input rejection. The accepted-candidate isolated Chrome
test now uses the relative +30 mm X operation to exercise actual WASM import
of the edited 3MF. This is NOT native in-session 3MF editing, desktop 3MF
parity, G-code parity, or print validation. CI results must be checked.
[3MF archive unit/audit CI #43590683393](https://github.com/temesotejam/layer-workbench/actions/runs/43590683393)
**PASS** for the new relative move and existing archive/scene suites.
[Accepted-candidate isolated Chrome #43590683455](https://github.com/temesotejam/layer-workbench/actions/runs/43590683455)
**PASS** with a +30 mm relative X move on the second Core build item:
two native objects/instances, 24 triangles, exact modified absolute placement,
and untouched-export byte identity of the *already edited* archive.
[Pages #43590683405](https://github.com/temesotejam/layer-workbench/actions/runs/43590683405)
**PASS**; no WASM binary or unverified slicing was deployed.


## 2026-11-14: selected Core 3MF build Z rotation (CI PASS)

The offline diagnostic editor now additionally accepts `--rotate-z-deg 90`
to post-compose a selected build item's 3MF row-vector linear transform with
a world-Z rotation. The pivot is the item's **existing translation anchor**,
not its mesh center or bed center. The translation, other build placements,
triangle mesh payloads and unrelated decompressed ZIP members remain intact.
The bounded input refuses nonfinite, no-op and >360-degree requests. Unit tests
exercise a 90-degree rotation, pre-existing nonuniform scale, unrelated ZIP
metadata and invalid inputs. The accepted-candidate Chrome gate checks a
rotated independent Core cube's exact bounds and untouched archive export.

**Not established:** true in-session native project transform editing, the
correct pivot of desktop OrcaSlicer gizmos, metadata semantic consistency
after an edit, a desktop-created project round-trip or printable G-code.
No public WASM or new candidate engine binary is enabled.

[3MF archive CI #43596516386](https://github.com/temesotejam/layer-workbench/actions/runs/43596516386)
**PASS** for Python regression plus existing scene and preservation suites.
[Accepted WASM Chrome #43596516338](https://github.com/temesotejam/layer-workbench/actions/runs/43596516338)
**PASS**: independently generated Core 3MF with the second 20 mm cube
rotated +90 degrees around its build translation imported into the native
v2.5.0 WASM engine. The first cube remained unchanged, the rotated cube's
X bounds changed from 150–170 mm to 130–150 mm while Y/Z bounds stayed
fixed, two instances and 24 triangles were retained, and the *already edited*
Core archive exported byte-identically with `preservation=require`.
[Pages #43596516391](https://github.com/temesotejam/layer-workbench/actions/runs/43596516391)
**PASS** with diagnostic code only; no candidate WASM deployment.


## 2026-11-14: local-axis nonuniform scale of a Core 3MF build item

The offline diagnostic editor `scripts/edit_3mf_build_transform.py` now accepts
`--scale-local SX SY SZ` with bounded strictly positive, dimensionless
factors. It pre-multiplies the selected build-item matrix by a row-vector
scale (local axes), preserving the existing build translation as the pivot.
It does not interpret the pivot as the mesh center, decompose rotation/shear,
or change other build items. Negative/mirror, zero, no-op and out-of-range
factors fail closed; unrelated ZIP members are compared after decompression.
Synthetic tests cover existing nonuniform rotation, an opaque metadata member,
model unit independence, and invalid inputs.

The pinned isolated-Chrome acceptance adds a nonuniform scale of a synthetic
two-build Core 3MF and checks its resulting XYZ bounds and untouched native
WASM re-export. This does **not** establish native-session edits or
desktop-authored Orca 3MF metadata compatibility. CI confirmed **PASS** in [archive preservation and 3MF edit unit tests #43603906325](https://github.com/temesotejam/layer-workbench/actions/runs/43603906325) (13 edit tests including 3 new scaling tests), and [isolated Chrome/WASM 3MF placement test #43603906304](https://github.com/temesotejam/layer-workbench/actions/runs/43603906304). The Chrome job logs explicitly show the nonuniform XYZ bounds and untouched export gate passing. No candidate rebuild or
public engine deployment is required.


## 2026-11-15: support modifier CI recovered; private 3MF C ABI called in isolated Chrome (PASS)

Candidate [#43639277062](https://github.com/temesotejam/layer-workbench/actions/runs/43639277062) **PASS** on PR #5 after correcting only the pinned synthetic support smoke fixture. The real WASM job logs show API conformance, asynchronous binding, native multi-object 3MF, private imported-instance edit, and **both** role-specific support-enforcer and support-blocker G-code-difference assertions passing. This is a smoke fixture adjustment, **not** evidence that real printer support generation or desktop G-code parity is identical. [PR #5](https://github.com/temesotejam/layer-workbench/pull/5) merged at `9c6b58540f62bb0ae49e4892f65efb7d4683c19c`. No heavyweight duplicate build was launched.

[Isolated Chrome CI #43647874026](https://github.com/temesotejam/layer-workbench/actions/runs/43647874026) **PASS** using the **exact successful candidate #43639277062** and a localhost COOP/COEP server. New `scripts/test-browser-3mf-private-instance-edit.mjs` invokes `_orcawasm_project_edit_instance_transform` directly through the pinned test-only `session.binding.module` bridge, instead of relying on the earlier Node-only private C smoke. For an independently generated two-object Core 3MF the browser test proves: unchanged-source byte-identical export, rejected invalid edits leave the entire manifest unchanged, +30 mm X transform on the second instance only, unchanged first instance and object hierarchy, strict preservation refusal after editing, and best-effort 3MF re-import with the modified placement. [PR #6](https://github.com/temesotejam/layer-workbench/pull/6) merged at `cbdcb2ce62d58f6e464833ddb9e87d9acf20e87e`. The accepted-candidate Chrome workflow is pinned to successful run #43639277062 rather than rebuilding the engine, and the experimental C symbol is **never added to the public UI**.

**Remaining critical limitations:** the private API updates only the in-memory session's project manifest, not the underlying `Slic3r::Model` or full Orca project hierarchy; best-effort export is not lossless and may discard opaque metadata. This synthetic 3MF was not authored by desktop OrcaSlicer. Full-profile native-vs-WASM G-code equality, printer-specific settings, production COOP/COEP deployment, and full desktop UI parity remain unverified. Do not claim safe-to-print output or deploy this unverified engine to public Pages.

## 2026-11-15: experimental private 3MF instance edit changes re-sliced XY deposition

[Isolated Chrome accepted-candidate CI #43654454882](https://github.com/temesotejam/layer-workbench/actions/runs/43654454882) **PASS** for the pinned OrcaSlicer v2.5.0 WASM artifact #43639277062. A private test-only C API translates one instance of an independently created two-cube Core 3MF by +30 mm X; the unchanged instance remains at X=90..110 mm, the second moves from X=150..170 mm to X=180..200 mm. After validating the edited manifest, 3MF export and native WASM-flattened STL bounds, the new `scripts/diagnose-edited-3mf-toolpaths.mjs` independently flattens the **before and after** archives via the actual WASM `threeMfToStl()`, starts fresh sessions using the **same fixed generic PLA test configuration**, and slices the two flattened STL documents. The G-code preview parser then requires deposited XY segments in the original second-cube region **only before** the edit, in its shifted region **only after**, and in the untouched first-cube region in both cases; travel-only lines and first-layer priming are excluded. A local synthetic G-code unit test proves the rejection behavior as well. This goes beyond validating manifest numbers or flattened STL coordinates: the test confirms a corresponding change in a newly generated WASM G-code toolpath.

**Critical boundary:** this is best-effort edited-3MF export → native WASM STL flattening → new generic-profile STL slicing. It does **not** slice the modified `Slic3r::Model` in place, prove native imported-project 3MF slicing, preserve all opaque Orca metadata, reproduce official full printer/filament/process profiles, compare native desktop and WASM G-code, or certify printable output. The generated G-code stays inside the ephemeral CI test, and the production Pages engine remains disabled. Next: validate editing and re-slicing directly through the native `Slic3r::Model` state and then compare same-STL/full-profile native desktop and WASM G-code.

## 2026-11-15: imported 3MF edited and re-sliced within one WASM session (isolated Chrome)

[Merged PR #14](https://github.com/temesotejam/layer-workbench/pull/14) adds
`scripts/diagnose-in-session-3mf-reslice.mjs` and a fail-closed test to
investigate whether the imported 3MF project can be sliced **without** the
previous best-effort 3MF export → `threeMfToStl()` → new STL session path.
[Chrome CI #43678749964](https://github.com/temesotejam/layer-workbench/actions/runs/43678749964)
**PASS** for the first candidate run: an *independently generated two-cube Core 3MF*
was imported through `initProfile('project.3mf')`; a bounded synthetic PLA
profile (including explicit absolute E mode) was applied; `session.slice()`
returned test-only G-code; the existing private C ABI moved only the second
instance by +30 mm X; and `session.slice()` succeeded **again on the same
imported session**. The pre-existing multi-layer toolpath checker required
both 20 mm cubes' deposited XY paths to occupy their correct old/new regions
at 3+ interior Z levels spanning 6+ mm. No host-side STL flattening,
`setObjects()`, best-effort 3MF export, or replacement session was used
in this new diagnostic. Node mocks also require rejected/stale G-code to fail.

**Important engine boundary, verified against pinned Hiosdra/OrcaWasm source:**
`oneslicer_init_profile` loads a native Orca `Slic3r::Model` then
`append_native_model_project` serializes its raw geometry into a normalized
STL mesh blob/manifest. The `oneslicer_project_slice` path calls
`build_project_plate_model` to construct a **new temporary** native
`Slic3r::Model` for each slice. The private instance edit mutates the
manifest, **not** a persistent native `Model`. The observation is therefore
an in-session native slicing integration milestone, **not** true persistent
`Slic3r::Model` editing, 3MF metadata preservation, native desktop G-code
parity, real printer-profile support, or printable output. The Chrome test
still loads an existing vetted candidate on localhost COOP/COEP and does
not deploy WASM to Pages.

## 2026-11-15: same-session imported Core 3MF edit → undo → third native WASM slice

[Merged PR #15](https://github.com/temesotejam/layer-workbench/pull/15)
adds a third real isolated-Chrome slice to the existing synthetic two-cube
Core 3MF test. After the initial session.slice() and a +30 mm private
manifest instance translation, the test confirms the second slice deposits
on the shifted cube. It then restores the **original instance matrix using
the same private C ABI and the same imported WASM session**, requires the
full imported manifest to match its original snapshot, and checks the third
slice deposits on the original cube rather than reusing the shifted paths.
The independent G-code parser requires 3+ interior Z layers spanning 6+ mm;
the restored and initial per-region deposition counts, occupied layers and
Z spans must agree. A negative Node regression simulates an API that falsely
reports successful undo but leaves the changed manifest, which is rejected.

[PR Chrome/Node CI #43682447900](https://github.com/temesotejam/layer-workbench/actions/runs/43682447900)
**PASS** using the already accepted WASM candidate artifact
#43639277062. No engine rebuild or new published WASM artifact was required.
This verifies reversible **manifest-driven** three-phase synthetic toolpaths,
not a native persistent Slic3r::Model mutation, lossless desktop 3MF
metadata preservation, native-vs-WASM G-code parity, or printable output.
The next structural milestone is to retain native object/volume semantics
across imported project edits rather than regenerating a temporary model
from flattened mesh data on every slice.

## 2026-11-16: conservative G17 arc geometry fixture gate (CI PASS)

The optional `--min-extrusion-moves` acceptance gate previously counted
`G2 X1 E1` as deposited arc motion even though it specifies no center/radius,
and counted zero-radius or geometrically impossible arc commands. This could
let a synthetic pair satisfy the minimum-deposition **fixture** requirement
without corresponding valid circular paths. The gate now recognizes only
geometrically plausible `G17` arcs with a nonzero I/J center or a feasible
R chord; it rejects ambiguous combined R+I/J, unsupported G18/G19,
zero-radius/full-circle R, and mismatched endpoint radii. It tracks
G90.1/G91.1 center interpretation and G20/G21 unit changes. Positive-E
linear G1 counting and strict ordered G-code comparison remain unchanged.

Focused unit cases cover invalid, full-circle, valid radius, non-XY-plane,
absolute-center and inch-unit input. Initial [PR CI #43736737376](https://github.com/temesotejam/layer-workbench/actions/runs/43736737376)
failed because the restored-G17 synthetic fixture had inconsistent radii; the
fixture was corrected, and [PR CI #43736798426](https://github.com/temesotejam/layer-workbench/actions/runs/43736798426)
**PASS** (comparator and dependent parity tests). This is a **conservative sanity filter**
that can undercount supported-but-unmodeled firmware arcs, not a full G-code
interpreter, a slicer parity result, proof of deposited volume or printable
output. In particular, an identical pair of synthetic commands is not
proof of native OrcaSlicer v2.5.0 versus WASM equivalence.

## 2026-11-16: fail-closed G-code fixture syntax sanity gate

The **optional** `--min-extrusion-moves` checker no longer treats a motion
line as a valid deposition fixture if its numeric words are ambiguous:
duplicate axes/extrusion parameters, opaque or malformed tokens, embedded
G/M/N/T opcode words, or unsupported checksums cause a conservative **zero
deposition count**. Malformed G92 resets also invalidate counting, including
subsequent moves whose coordinate baseline would be unknown. A normal valid
feed-rate word or a geometrically valid G17 arc remains countable. These rules
are deliberately conservative; some firmware extensions may be undercounted,
and the main ordered command comparison is unchanged.

This prevents a **synthetic self-identical bad file** from satisfying the
minimum-deposition acceptance gate. It does **not** validate a physical
printer's G-code dialect, prove native/WASM source provenance or provide
desktop v2.5.0 toolpath parity. Lightweight CI for this change:
[PR #27 comparator](https://github.com/temesotejam/layer-workbench/pull/27).


## 2026-11-17: positive E commanded-length metric for parity diagnostics

The strict native-versus-WASM G-code comparator now reports each input's
`native_counted_positive_e_mm` / `wasm_counted_positive_e_mm` and the signed
`counted_positive_e_delta_mm` (WASM minus native). These numbers add **positive
filament-axis E deltas only on the same XY extrusion moves counted by the
existing conservative fixture gate**; G92 resets, absolute/relative E,
G20/G21 unit conversions, E-only priming, negative retractions, travel moves
and supported G17 I/J or R arcs follow the existing modal checks. If ambiguous
motion syntax invalidates that gate, the E totals are `null` instead of
misleadingly zero. Positive E length is not volume, mass, flow calibration,
physical deposited filament, or printer-safety evidence.

The added metrics are diagnostic only: strict ordered command matching,
input-hash provenance checks, and the existing minimum-deposition gate still
determine `match`. In particular, this does **not** establish an identical
full-profile native-vs-WASM comparison. The fixture pair must first carry
identical, separately sourced model and effective profile data.

## 2026-11-17: counted G1 deposited XY length diagnostic

The strict comparator now reports `native_counted_linear_xy_moves`,
`wasm_counted_linear_xy_moves`, `native_counted_linear_xy_mm`,
`wasm_counted_linear_xy_mm` and signed `counted_linear_xy_delta_mm`
(WASM minus native, rounded to 0.000001 mm). It sums Euclidean
**straight-line XY path length only for positive-E G1 moves already accepted
by the conservative deposition gate**. It follows G90/G91, G92 XY resets,
G20/G21 units, M82/M83 and E resets, and rejects stationary XY priming.
Supported G17 G2/G3 arcs still contribute to the pre-existing E/count
diagnostics, **but their curved lengths do not enter this new linear-only
metric**. Unknown/ambiguous move syntax produces `null` linear totals,
not a misleading zero.

Synthetic regression checks include a 3–4–5 diagonal, a radius-defined
full-circle arc exclusion, stationary priming, inch-to-mm transitions,
G92 ambiguity, and a changed XY path with unchanged commanded E. This is
only a geometry-sensitive **diagnostic**; neither matching totals nor
matching strict commands authenticate executable provenance or prove
native-vs-WASM full-profile slicing parity. No WASM binary, official
profile file or public Pages engine switch is changed. No G-code is
certified for printing.


## 2026-11-21: G28 homing discontinuity in diagnostic G-code Preview

The read-only `scripts/gcode-preview-parser.mjs` previously ignored `G28`,
which could draw a fictitious extrusion/travel segment from a pre-home XYZ
position to the first commanded post-home position. The parser now marks
homed axes as **unknown** (all XYZ for a bare `G28` or unrecognised vendor
flags). The first subsequent absolute motion that re-establishes the
affected axes is **not** drawn: its start remains unknown. A fully explicit
`G92` for the affected axes can re-anchor without such an omitted move.
Relative moves alone cannot restore a known origin. The diagnostic exposes
`skippedUnlocatedMotions` and counts a skipped unlocated arc with
`skippedArcs`; regressions cover full/partial home, G92, vendor flags,
and arcs. This does **not** implement firmware-specific home offsets, actual
homing motion, printer state, or physical G-code compatibility. Existing
production/public engine integration remains unchanged.


## 2026-11-21: G53 machine-space and G54–G59.3 workspace Preview discontinuities

The bounded, read-only `scripts/gcode-preview-parser.mjs` cannot know the
firmware's native-to-work-coordinate offset. It now treats standalone and
same-line machine-workspace `G53` commands, and work-coordinate selection
`G54`–`G59.3`, as unknown XYZ discontinuities rather than rendering a
phantom straight segment connecting positions from incompatible coordinate
systems. The first subsequent full absolute XYZ move re-establishes an
endpoint but is not drawn; an explicit `G92` can re-anchor selected axes.
The additional `skippedWorkspaceCommands` counter distinguishes these
omitted commands from invalid syntax or absent arc support.

For `G53 G0/G1` with an opaque or explicit E change, the E origin is also
considered unknown until an explicit `G92 E` or absolute E re-anchor. The
re-anchor stroke is omitted instead of fabricating a travel/deposition label.
These guards are conservative across firmware variants: a workspace switch
may be a no-op on a particular printer, and the diagnostic may hide valid
paths. The implementation does not reconstruct offsets, execute G53 motion,
interpret CNC machine state, certify generated G-code, or enable public
Pages WASM features. Regression coverage uses synthetic source lines only.

## 2026-11-21: explicit tool-change E discontinuity in diagnostic G-code Preview

The isolated read-only G-code Preview no longer assumes that absolute E
coordinates are comparable across a **change between distinct valid T0–T254
selectors**. Marlin's [multi-extruder documentation](https://marlinfw.org/docs/features/multi_extruder.html)
states that tool changes can reset the extruder position, and recommends
`G92 E0` after switching tools when using `M82`; other firmware and
multi-material configurations can differ. The parser therefore marks the
absolute E origin unknown on a distinct explicit tool switch, omits the
first post-switch absolute-E stroke, and resumes after an explicit `G92 E`
or that first absolute E re-anchor. Repeated selection of the same tool
does not invalidate it; the reserved T255 unload label and out-of-range
vendor T commands are not treated as ordinary physical tool selections.
Relative-E (`M83`) moves can still use their own signed E word to classify
extrusion, while a later return to `M82` again requires an absolute anchor.

Regression fixtures cover low-to-high and high-to-low E register changes,
explicit `G92 E` recovery, unchanged tool reselection, T255/T1000, and a
relative-to-absolute E mode transition. This is a conservative **preview
classification safeguard**, not full Marlin/OrcaSlicer G-code interpretation:
implicit tool selection, tool-change macros, firmware-specific offsets,
XYZ/toolhead repositioning, and real-world deposition remain unverified.
These local changes do not enable production WASM or certify print-safe G-code.


## 2026-11-23: bounded requested-heater setpoint diagnostics

The native/WASM G-code comparator now includes an independent **read-only
diagnostic** for explicit `M104/M109` nozzle and `M140/M190` bed setpoints.
It preserves command type, S/R mode and explicit T tool selection, compares
their **ordered** request lists, counts all differences and provides at most
15 bounded examples. A Celsius delta is reported only when command, heater,
mode and tool agree. An implicit tool is deliberately `null`, not inferred.

Unknown/opaque heater requests (macros, extra or conflicting words, malformed
temperatures or tool indexes) make the diagnostic unavailable (`null`),
not a fabricated zero difference. It does **not** change strict ordered
G-code matching, compare actual heater readings, establish profile parity,
interpret other firmware heater commands or certify printing safety.
Synthetic comparator regression tests alone are not the still-missing
official v2.5.0 native-versus-WASM **same STL/full profile** G-code comparison.

## 2026-11-23: Marlin chamber heater requests in G-code diagnostics

The bounded, read-only native/WASM heater comparison now recognizes explicit Marlin-style `M141 S...` (set chamber target without waiting) and `M191 S...`/`M191 R...` (set target and wait), in addition to nozzle (`M104`/`M109`) and bed (`M140`/`M190`) commands. Chamber requests are reported with `heater: chamber`; command type and S/R waiting mode are preserved rather than treating a set and a wait as interchangeable. `M104`, `M140` and `M141` with an `R` word are now **unknown** instead of inferred as supported requests. Extra heater selectors (`P`, `H`, chamber `T`), compact forms, macros and firmware-specific semantics remain unsupported and cause unknown diagnostics, not a fabricated temperature delta of zero. Sources: [Marlin M141](https://marlinfw.org/docs/gcode/M141.html) and [Marlin M191](https://marlinfw.org/docs/gcode/M191.html). This compares commanded targets only, not actual temperatures, correctness of printed G-code or native/WASM equivalence. Comparator equality remains strict and independent of this optional diagnostic.


## 2026-11-26: explicit fan request comparison (diagnostic only)

The source-pinned [GCodeWriter.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp)
emits M106 S PWM requests, indexed P2/P3 requests and other flavor-specific
forms. The strict native/WASM comparator now separately compares ordered
explicit M106 S (optional P) and M107 (optional P) events. It retains absent
selectors rather than assuming P0 and reports at most fifteen difference
examples, with a signed PWM-word delta only for aligned M106 commands with
the same selector. Ambiguous syntax, P-only M106, M126/M127, unknown
parameters and out-of-range values produce an unavailable diagnostic.
This is not an effective firmware fan-state simulation, physical duty-cycle
measurement, profile equivalence proof or printable-output validation.
Strict G-code equality is unchanged; no engine or public WASM change.


## 2026-11-26: exact numeric-word canonicalization for strict comparison

Python Decimal.normalize() uses the active decimal context (normally 28
significant digits). Consequently different numeric words could previously
be rounded to the same canonical command. The comparator now removes trailing
coefficient zeros using the exact Decimal tuple, preserving sign and value
without context rounding. Unrepresentable words stay opaque. Regressions
exercise distinct long-precision K words and mathematically equal exponent
spellings. Ordinary opcode spelling and command order remain unchanged.
This fixes the ordered command equality gate only: geometric and optional
heater/fan metrics still have their own numerical limits. It does not reduce
engine differences, prove full-profile equivalence, or enable public WASM.


## 2026-11-26: restricted native infill/wall overlap percent forwarding

The source-pinned v2.5.0 `PrintConfig.cpp` declares `infill_wall_overlap`
as coPercent relative to `inner_wall_line_width`. The actual Creality
CR-10 0.20mm Standard process inheritance supplies 25%, then 23%, then 30%.
The restricted localhost collection and native-json override parser now
preserve this explicit percentage (bounded 0–100%, scalar percent string
only). No arbitrary absolute widths, vectors, executable strings or inferred
default are accepted. The existing inner wall width remains independent.
Tests cover inheritance, invalid inputs before session creation, mocked
native-json transport and the CI-only pinned official records. This adds
one forwarded process key, not proof of actual WASM application or reduced
sparse-infill toolpath mismatch. No engine build, native comparison fixture,
official profile redistribution or public Pages engine enablement is changed.


## 2026-11-26: isolated WASM infill/wall overlap geometry acceptance gate

The pinned v2.5.0 [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp) applies the overlap to the infill region on interior layers (with separate top/bottom handling). The isolated Chrome test now varies only `infill_wall_overlap` from 0% to the pinned CR-10 30%, holding the two-STL scene, 35% grid density and line widths fixed. It requires nonempty feature-tagged positive-E planar linear sparse-infill strokes on both sides and a change in the sorted unoriented XY stroke multiset (1 µm coordinate resolution). G-code header, feedrate, extrusion amount or traversal-order-only changes do not satisfy this witness. The JSON diagnostic records path lengths and counts. This is an acceptance gate, not a claim of the physical overlap amount, native/WASM parity or printer safety. No engine rebuild or public WASM enablement.


## 2026-11-26: overlap geometry gate observed result and sparse-area threshold forwarding

The [isolated Chrome run #45827827954](https://github.com/temesotejam/layer-workbench/actions/runs/45827827954) passed the 0% vs 30% overlap witness: 9,794 sparse XY strokes on both sides, with total commanded path length 63,103.937958 vs 64,526.527736 mm. This demonstrates a real WASM geometry response in the synthetic fixture, not a reduction in native/WASM mismatch.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) declares `minimum_sparse_infill_area` as coFloat in square millimetres (minimum zero, native default 15), replacing small sparse regions with internal solid infill. The pinned CR-10 0.20mm Standard explicitly selects 10. The localhost-only adapter now forwards this as an independent bounded absolute scalar (0–10,000 mm² local test cap, not an upstream maximum); percentages, vectors and invalid values fail closed, and missing values are not invented. Tests cover inheritance, direct validation, native-json transport and the CI-only official child. A real small-region sparse-to-solid deposition witness and desktop comparison remain necessary. No engine rebuild, public engine enablement or print-safety claim.


## 2026-11-26: minimum sparse infill area real WASM acceptance gate

The pinned v2.5.0 [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) describes replacing sparse regions below the area threshold with internal solid infill; [ExtrusionEntity.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/ExtrusionEntity.cpp) identifies the two explicit role names. The isolated Chrome witness contrasts 0 and 10,000 mm² on the existing two-STL scene at fixed grid 35%, one top/bottom shell and zero minimum shell thickness. Both runs use the same geometry and otherwise identical overrides. It counts only planar G1 XY positive-E strokes with exact sparse/internal-solid tags, rejects skipped arcs or malformed motion, and requires sparse path length to decrease while internal-solid path length increases, including on at least two common Z levels. The JSON report records both totals and the matching Z levels. This is a high-threshold response experiment, not verification of the CR-10 10 mm² production setting, exact region area classification, native equivalence, or print readiness. The gate is pending real Chrome CI; no engine rebuild or public WASM enablement.


## 2026-11-27: real sparse-area high-threshold response and CR-10 selective witness

The [isolated Chrome run #45842528367](https://github.com/temesotejam/layer-workbench/actions/runs/45842528367) passed the high-threshold witness: sparse deposition changed from 10,209 strokes (66,193.635050 mm) to zero; internal solid changed from zero to 29,273 strokes (185,087.252327 mm). These are commanded XY path lengths, not measured polymer volume or native parity.

The pinned [LayerRegion.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/LayerRegion.cpp) compares interior expansion-zone ExPolygon area with a scaled threshold using <=, not the external STL bounding box. The new local-only witness compares 0 to the CR-10 profile's actual 10 mm² value on the same two-STL plate, with the right-hand cube scaled to 4.6 mm in XY and two walls fixed for both models. A spatially separate large cube acts as a negative control. The gate requires small-region sparse deposition to disappear and solid deposition to increase on at least two common layers, while large-cube sparse deposition remains and its sparse/solid lengths remain within 1% (0.01 mm minimum tolerance). Crossing the fixed X separator is an error. The previous scales and wall count are restored. Pending real Chrome CI; this does not establish exact internal polygon areas, full-profile native parity, print safety or production WASM readiness. No official profile bytes or engine artifact are changed.


## 2026-11-27: CR-10 selective response result and combined setting gate

[Isolated Chrome #45858671329](https://github.com/temesotejam/layer-workbench/actions/runs/45858671329) passed the 0 vs 10 mm² selective witness. The small control changed from 615 sparse strokes (1,623.069271 mm) to 1,722 internal-solid strokes (2,399.358909 mm) and zero sparse strokes; the large control retained 5,658 sparse strokes (44,751.339994 mm) in both runs. These are commanded XY path lengths only.

The pinned [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp) changes the interior infill region using overlap, while [LayerRegion.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/LayerRegion.cpp) compares post-perimeter ExPolygon area to the threshold. A new isolated test holds the same two STL controls, two walls and grid density at 35%, and explicitly exercises (overlap, area) pairs (30%, 0), (30%, 10), (0%, 10). At 30% overlap the small control must switch on at least two common Z layers while the large control's unordered unoriented sparse XY stroke multiset (1 µm resolution, including Z and multiplicity) is preserved. At 10 mm² the large control's stroke geometry must respond to overlap. This is a joint setting response witness, not the complete CR-10 profile or a direct desktop comparison. It fails closed on cross-separator deposition and unparsed arcs/motion. Pending real Chrome CI; no engine rebuild or production enablement.


## 2026-11-27: combined CR-10 infill witness and restricted anchor forwarding

[Isolated Chrome #45866036098](https://github.com/temesotejam/layer-workbench/actions/runs/45866036098) passed the combined witness: at 30% overlap, the small region changed from 615 sparse strokes (1,681.214441 mm) to 1,722 internal-solid strokes (2,399.358909 mm). Large sparse geometry remained identical when changing the area threshold from 0 to 10 mm² (45,310.002869 mm); at 10 mm² changing overlap from 0% to 30% changed geometry (44,050.085153 to 45,310.002869 mm). These are tagged commanded paths, not desktop or full-profile parity.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) declares both `infill_anchor` and `infill_anchor_max` as coFloatOrPercent relative to sparse_infill_line_width. The pinned CR-10 child specifies 400% and 20 mm respectively. The localhost-only adapter now forwards both independently, accepting bounded nonnegative absolute mm (0–1000, including the native unlimited sentinel) or explicit percentages (0–1000%, a local cap), without converting units or inventing missing keys. Zero has distinct native semantics for the two settings. Tests cover independent inheritance, invalid inputs before session creation, native-json mock transport and CI-only official records. Actual anchor toolpath response and same-full-profile native/WASM comparison remain unproven. No engine artifact, official profile redistribution or public WASM enablement.


## 2026-11-27: isolated sparse-anchor geometry response gate

The [pinned profile check #45868318047](https://github.com/temesotejam/layer-workbench/actions/runs/45868318047) and [isolated Chrome #45868318050](https://github.com/temesotejam/layer-workbench/actions/runs/45868318050) passed the restricted anchor forwarding PR. The pinned [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp) converts percent values using spacing and clamps length to maximum; [FillBase.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/FillBase.hpp) selects the old connection path for max below 0.05 mm. The new isolated witness uses the same two synthetic STLs, fixed grid 35%, sparse line width 0.45 mm, overlap 30%, and area threshold 0. It compares (length, max) (0,0), (400%,0), (0,20), (400%,20); if the open-anchor response is absent at 20 mm, it also compares (0,1) and (400%,1). It requires max-zero invariance, actual unordered positive-E sparse XY stroke geometry change at the pinned maximum, and length response at a fixed positive maximum. The latter may be a short-max diagnostic rather than a verified CR-10 length response. The report is numeric/boolean only; pending real Chrome CI. It does not identify exact anchor arc lengths, prove complete CR-10 effective profile or native G-code parity, or enable public WASM or printing. Existing strict native comparison remains failing.

## 2026-11-27: sparse anchor witness result and restricted infill combination forwarding

[Isolated Chrome #45876382228](https://github.com/temesotejam/layer-workbench/actions/runs/45876382228) passed all three anchor conditions at the pinned maximum without the short-max fallback. The (length,max) pairs (0,0), (400%,0), (0,20), (400%,20) produced respectively 8,591 / 8,591 / 9,204 / 9,794 sparse strokes and 61,607.803343 / 61,607.803343 / 63,403.304343 / 64,187.992343 mm of tagged commanded XY length. Zero-max geometry was invariant; both the positive-max and fixed-20-mm length changes altered actual unordered stroke geometry. This is not a measurement of anchor arc length or native parity.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines `infill_combination` as coBool, default false, to combine sparse infill of multiple layers while retaining original wall layer heights. The pinned CR-10 0.20mm child explicitly selects "0". The localhost-only resolver and native-json parser admit only exact serialized "0"/"1"; arrays, JSON bools, numbers, arbitrary strings and inferred defaults are excluded. Regressions cover explicit disabled child precedence, missing values, both transport states, invalid pre-session inputs and the CI-only real pinned child. Actual multi-layer combination response is not established by forwarding; it requires a separate Z-layer role-specific witness. No engine rebuild, public WASM activation, native parity or print safety claim.


## 2026-11-27: isolated sparse infill combination Z-cadence witness

The [pinned profile check #45884747169](https://github.com/temesotejam/layer-workbench/actions/runs/45884747169) and [isolated Chrome #45884747439](https://github.com/temesotejam/layer-workbench/actions/runs/45884747439) passed restricted boolean forwarding. Source-pinned [PrintObject.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintObject.cpp) skips the first layer and groups compatible interior sparse regions subject to the nozzle diameter and maximum combination height; the pinned PrintConfig default for the latter is 100%. The new local-only real WASM witness contrasts serialized 0 and 1 on the same two synthetic STLs, with fixed 0.16 mm layers, 0.4 mm nozzle, grid 35%, zero sparse-area threshold, and one top/bottom shell. It counts feature-tagged positive-E planar G1 XY strokes on integer-micrometre Z levels, requires identical nonempty wall Z sets and at least two interior 0.32 mm sparse gaps (baseline sparse at all three 0.16 mm levels, combined sparse at the endpoints only, walls at all three in both runs). The JSON report retains role-specific Z sets and counts. This is a Z-cadence witness, not a measurement of the combined bead height, volume, full-profile or desktop G-code parity. Pending isolated Chrome CI; no engine rebuild or public WASM enablement.


## 2026-11-27: real combination cadence result and bounded maximum height cap

[Isolated Chrome #45896805177](https://github.com/temesotejam/layer-workbench/actions/runs/45896805177) passed the combination witness: sparse XY strokes fell from 10,209 to 5,146, with wall strokes unchanged at 4,000 and wall Z levels identical. Interior sparse deposition exhibited the expected 0.32 mm gaps.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines `infill_combination_max_layer_height` as coFloatOrPercent, native default 100%; [PrintObject.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintObject.cpp) evaluates it relative to the smaller relevant nozzle and clamps positive values to that nozzle, while zero uses the nozzle diameter. None of the three pinned CR-10 process ancestors explicitly sets the key; preserve absence, not an injected default. The restricted adapter accepts nonnegative absolute mm (local cap 2 mm) and explicit 0–100% scalars without unit conversion. Unit, inheritance, mock transport and pinned missing-key regressions are included. With combination on, the additional real Chrome witness compares 50% and 0.20 mm (one 0.16 mm layer) against 100% and zero (two layers with the 0.4 mm nozzle). Wall Z levels must stay unchanged and equivalent caps must have identical sparse Z sets. Pending CI; no proof of physical extrusion height, full native parity, production enablement or print safety. No engine rebuild.

## 2026-11-27: combination cap observed result and bounded bottom surface flow

[Isolated Chrome #45900848516](https://github.com/temesotejam/layer-workbench/actions/runs/45900848516) passed: 50% and 0.20 mm retain 10,209 sparse strokes at 0.16 mm intervals; 100% and zero use two-layer combination at 0.32 mm. Wall Z levels are unchanged, with 4,000 strokes in every case. [Pinned profile CI #45900848534](https://github.com/temesotejam/layer-workbench/actions/runs/45900848534) also passed.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines bottom_solid_infill_flow_ratio as coFloat (native 0–2, default 1); the pinned CR-10 process child explicitly sets 1. The distinct top_solid_infill_flow_ratio is a nullable nozzle-vector option, intentionally still unsupported. [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp) multiplies erBottomSurface extrusion by the scalar, separately from erTopSolidInfill. The localhost adapter accepts positive 0.1–2 scalar values only, preserves absence and rejects percent/vector inputs. Regressions cover inheritance, mock transport and pinned source files. Real isolated Chrome compares 1 against 0.75 on the same two STL fixture, requiring tagged positive-E planar G1 strokes, bottom E/XY ratio near 0.75, top near 1, and stable XY lengths. Pending CI. Commanded E is not a measured material flow or native parity proof. No engine build, official profile redistribution, or public enablement.


## 2026-11-27: observed bottom flow and bounded single-slot top flow

[Isolated Chrome #45908059815](https://github.com/temesotejam/layer-workbench/actions/runs/45908059815) passed the bottom flow witness. Changing 1 to 0.75 reduced commanded bottom E from 52.84719 to 39.63539 mm at identical 1547.507108 mm XY length (239 strokes); top E remained 41.88594 mm at 1711.742883 mm XY (133 strokes). [Pinned profile CI #45908059796](https://github.com/temesotejam/layer-workbench/actions/runs/45908059796) passed. These are commanded E-axis lengths, not physical polymer measurements.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) registers top_solid_infill_flow_ratio as nullable coFloats, range 0–2 and default one slot at 1; [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp) uses NOZZLE_CONFIG for erTopSolidInfill, independently of the bottom scalar. The pinned CR-10 child stores the explicit serialized string "1". The pinned [OrcaWasm bridge](https://github.com/Hiosdra/OrcaWasm/blob/60a09e04f1990be39c8f6f35dffef1a2c9e224c4/bridge/slicer.cpp) supports native-json arrays by serialization before strict deserialization. The restricted adapter accepts one explicit positive slot (local range 0.1–2) as a number, numeric string or one-element array and forwards a canonical one-element string array. Nullable sentinels, zero, multiple slots and unsupported values fail closed. Missing settings stay absent. The local Chrome witness contrasts 1 and 0.75 with top/bottom E-per-XY and stable path-length assertions; pending CI, not desktop parity. No engine rebuild, public WASM enablement or print approval.


## 2026-11-27: observed top surface flow and combined flow factorial witness

[Isolated Chrome #45913115240](https://github.com/temesotejam/layer-workbench/actions/runs/45913115240) passed: single-slot top flow 1 to 0.75 reduced commanded top E from 41.88594 to 31.41445 mm at unchanged 1711.742883 mm XY length (133 strokes), while bottom E remained 52.84719 mm at 1547.507108 mm XY (239 strokes). [Pinned profile #45913115317](https://github.com/temesotejam/layer-workbench/actions/runs/45913115317) also passed. These are commanded filament-axis lengths, not physical deposited volume.

Pinned [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp) applies mutually exclusive role-specific top nozzle-vector and bottom scalar multipliers after the common print/filament flow. The new isolated Chrome factorial test explicitly slices the identical two-STL fixture at (bottom, top) values (1,1), (0.75,1), (1,1.25), and (0.75,1.25). It requires tagged planar G1 positive-E deposition in both skin roles and inner/outer walls; role-specific E/XY must track the corresponding multiplier within 0.02 of baseline ratio, and wall E/XY must stay at 1 within the same tolerance. Each role must preserve its complete unordered unoriented XYZ stroke multiset at 1 micrometre quantization, including multiplicities. The numeric/boolean report excludes raw G-code and path coordinates. The test is pending real Chrome CI. It does not prove local extrusion volume, multi-nozzle or full-profile equivalence, native G-code parity, public WASM enablement, or print safety. No engine rebuild.


## 2026-11-27: combined surface-flow result and precise preset syntax audit

[Isolated Chrome #45921845582](https://github.com/temesotejam/layer-workbench/actions/runs/45921845582) passed the four-way surface-flow witness. The combined case produced bottom E 39.63539 mm (baseline 52.84719) and top E 52.35742 mm (baseline 41.88594), while inner and outer wall E remained 1565.85171 and 568.95107 mm. All four role stroke multisets were invariant in every condition at 1 micrometre quantization. These are commanded filament-axis lengths, not physical flow or desktop equivalence.

The [pinned coverage audit #45921787338](https://github.com/temesotejam/layer-workbench/actions/runs/45921787338) reported 109 machine, 191 process and 68 filament native keys not forwarded (the full-materialization audit's counting convention). Its sole unexplained overlapping raw value was process top_solid_infill_flow_ratio (string to array(1)). Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) declares nullable coFloats, native 0–2; the local adapter intentionally emits one canonical string slot in the positive 0.1–2 range. The audit now recognizes only this explicit bounded scalar-to-vector syntax, not null/zero, percentages, noncanonical or multi-slot output, mismatched values or bottom-flow conversion. Regressions retain the raw difference and all false parity/print flags. Pending pinned real-profile CI; no new forwarding, no effective full-profile equivalence, no engine rebuild or public enablement.


## 2026-11-27: missing preset key role inventory (read-only)

[Pinned profile CI #45926689750](https://github.com/temesotejam/layer-workbench/actions/runs/45926689750) passed the top-flow syntax audit: machine/process/filament had respectively 111/240/73 source keys, 2/49/5 overlapping keys, and 109/191/68 missing keys. All five raw value differences now have restricted syntax-only explanations, not semantic equivalence.

The audit now partitions missing keys into a narrow explicit set of preset-record metadata (see pinned [Config.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Config.cpp#L942-L973)), printer-compatibility fields for process/filament (see pinned [Preset.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Preset.cpp#L940-L970)), and unclassified keys requiring review. Unclassified does not mean a known slicing option. No key is removed from the original missing-key count, no values are logged, and no metadata is dropped from source profiles. Compatibility fields may affect preset selection. Tests require a disjoint exhaustive partition and keep unknown fields, custom G-code, and unrelated default selection fields unclassified. This is an inventory only; no effective config, engine, public WASM, or print-safety changes. Pending CI.


## 2026-11-27: restricted classic thin-wall forwarding

[Pinned profile audit #45929424249](https://github.com/temesotejam/layer-workbench/actions/runs/45929424249) passed: missing-key roles across machine/process/filament were 10 metadata, 3 compatibility, and 355 unclassified (368 total). These are counts for the selected fixture before this change, not effective engine config parity.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines detect_thin_wall as coBool, default false. [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp) uses the option in classic perimeter generation. The source-pinned CR-10 process chain explicitly specifies 0 -> 0 -> 1 and selects classic walls. The localhost-only adapter now forwards exact string 0/1 independently of wall_generator, preserves absence, and rejects malformed input. Regression tests cover inheritance, explicit override, pre-session rejection, mocked native-json transport and CI-only pinned profiles. No thin-wall geometry witness yet; no Arachne behavior or print readiness claim, no public WASM enablement or engine rebuild. Pending CI.


## 2026-11-27: isolated classic thin-wall distal deposition witness

[Pinned profile #45936896640](https://github.com/temesotejam/layer-workbench/actions/runs/45936896640) and [isolated Chrome #45936896652](https://github.com/temesotejam/layer-workbench/actions/runs/45936896652) passed the restricted forwarding change. Pinned [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L1570-L1605) constructs medial-axis paths with minimum width nozzle diameter / 3 when detect_thin_wall is enabled, and emits thin-wall paths as erExternalPerimeter (around line 277). The new isolated Prepare witness uses one explicitly triangulated closed OBJ prism (10 x 10 mm body, connected 12 x 0.30 mm spur, 3 mm height), fixed classic 0.42 mm widths and 0.20 mm layers, toggling only detect_thin_wall. It excludes first-layer and nonplanar/nonpositive-E strokes, requires actual outer-wall deposition on at least three common broad-body Z levels, no distal spur strokes when disabled, and positive distal outer-wall deposition on at least three levels when enabled. The distal half-plane length is clipped at the common broad-body-relative X threshold; it is not a measurement of line width or deposited material. The JSON report contains only counts, layer Z levels, and length totals. Pending real Chrome CI. No engine rebuild, public WASM enablement, desktop parity or print safety claim.


## 2026-11-27: observed thin-wall deposition and restricted wall-order forwarding

[Isolated Chrome #45944574306](https://github.com/temesotejam/layer-workbench/actions/runs/45944574306) passed: OFF/ON distal spur strokes 0/14, commanded distal XY length 0/137.06 mm; both broad-body controls retained the same 14 Z levels from 0.4 to 3.0 mm. This is commanded geometry, not measured printed material or desktop parity.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2756-L2777) defines wall_sequence as coEnum with three exact tokens, default inner wall/outer wall; the pinned CR-10 child explicitly selects that token. Pinned [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L1858-L1869) changes perimeter ordering and applies sandwich mode after the first layer with sufficient walls. The restricted localhost adapter accepts only the three exact tokens, preserves absence, and rejects legacy combined wall/infill strings, display labels, vectors and invalid inputs. Tests cover inheritance, mock override precedence and the real pinned child. The isolated Chrome test compares chronological tagged positive-E inner/outer deposition on a single cube, with two classic walls and fixed non-first/interior Z levels. It requires both wall roles on at least ten layers, identical Z sets, and correct first wall role at each sampled layer. Pending CI. The three-wall sandwich mode is forwarded but not geometrically tested. No engine rebuild, public WASM activation, native G-code parity or printer safety claim.


## 2026-11-27: observed two-wall order and isolated three-wall sandwich witness

[Isolated Chrome #45952701442](https://github.com/temesotejam/layer-workbench/actions/runs/45952701442) passed the corrected STL-specific status assertion and the chronological two-wall gate: 89/89 sampled interior Z levels start with actual inner deposition in Inner/Outer mode and 89/89 start with actual outer deposition in Outer/Inner mode. [Pinned profile #45952701451](https://github.com/temesotejam/layer-workbench/actions/runs/45952701451) also passed.

Pinned [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L1858-L1968) applies the classic sandwich algorithm after the first layer and with sufficient wall loops; the reorder puts inset 2 before inset 0 and inset 1 in a simple three-wall contour. The new localhost-only cube witness holds three wall loops and all other settings constant, testing all three exact wall-order tokens. It requires chronological positive-E planar G1 role runs Inner/Outer, Outer/Inner and Inner/Outer/Inner respectively, identical sampled Z levels, and the final mode's outer XY spans greater than the adjacent inner spans, in turn greater than the deeper inner spans (100 micrometre separation in each axis). Numeric span evidence is a limited ordering witness on the synthetic cube, not a measurement of wall thickness or a general native geometry comparison. The existing two-wall assertions remain unchanged. Pending real Chrome CI; no engine rebuild, public enablement, desktop parity or print readiness claim.


## 2026-11-27: observed three-wall order and missing custom G-code hook inventory

[Isolated Chrome #45959857485](https://github.com/temesotejam/layer-workbench/actions/runs/45959857485) passed: all three classic wall sequences matched the expected positive-E role runs on 89/89 sampled layers per mode; the sandwich mode also matched the nested XY span criterion on 89/89 layers. This is a cube witness, not native desktop parity.

Pinned [Preset.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Preset.cpp#L1537) lists the three filament custom G-code hooks; its [machine option list](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Preset.cpp#L1615) lists ten machine hooks. Pinned PrintConfig.cpp declares their scalar coString and vector coStrings types respectively (lines 1516, 2503–2521, 5295–5312, 6985–7006, 8101–8119). The read-only profile coverage audit now classifies exact unforwarded hook keys by family, and separately reports blank, nonempty, or unrecognized-shape presence without copying the scripts. Nonempty includes comments/placeholders and does not prove actual execution; blank does not establish effective native behavior. Wrong-family and unknown names remain unclassified, and all keys stay in the original missing count. Tests cover privacy, shape, family and partition. Pending pinned-profile CI. No custom G-code forwarding/execution, engine rebuild, public WASM activation, full native parity or print readiness.


## 2026-11-27: observed missing custom G-code hooks and single-wall surface controls

[Pinned profile CI #45968259500](https://github.com/temesotejam/layer-workbench/actions/runs/45968259500) passed. The full-materialization audit found 109/189/68 missing machine/process/filament keys; 7 of these are known custom G-code hooks (five nonempty, two blank). No script text was disclosed, and no hooks were executed. This remains a coverage report, not parity.

The pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines only_one_wall_top and only_one_wall_first_layer as independent coBool options. The pinned CR-10 child explicitly sets top=1, first=0. The localhost restricted bridge now accepts only exact serialized 0/1, preserving inheritance, absence and explicit override. The pinned [PerimeterGenerator.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp) gates these switches on the corresponding nonzero shell layer count and sets loop_number=0 for the relevant classic surface. The isolated Chrome witness uses a flat cube with two walls, nonzero top and bottom shells, and explicit (top,first) combinations (0,0),(1,0),(0,1). It checks positive-E planar inner/outer wall strokes at first, last and interior Z levels, not just option echoes. Pending CI. Stepped surfaces, Arachne, shell-disabled conditions, native desktop parity and print safety remain unverified. No engine rebuild or public activation.


## 2026-11-27: observed classic single-wall deposition and independent shell gates

[Isolated Chrome #45976842238](https://github.com/temesotejam/layer-workbench/actions/runs/45976842238) and [pinned profiles #45976842216](https://github.com/temesotejam/layer-workbench/actions/runs/45976842216) passed. On the 20 mm cube, each of the three modes retained 100 wall Z levels. First/last inner-wall XY length was 74.92/74.92 mm (both off), 74.92/0 mm (top only), and 0/74.92 mm (first only); outer-wall length was 78.28 mm at each end in all modes. These are commanded XY lengths, not measured material.

Pinned [PerimeterGenerator.cpp lines 614–633](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L614-L633) gates each toggle by its corresponding positive shell layer count, not density. The isolated classic cube regression now adds the both-on factorial corner, plus matched toggles OFF/OFF and ON/ON for shell-count pairs (0,2) and (2,0) with both minimum shell thicknesses explicitly zero. It requires the nonzero shell's surface to lose inner-wall deposition, the zero shell's surface and all interior layers to preserve their inner-wall XY lengths within 0.0001 mm, outer-wall lengths to remain fixed within that tolerance in each matched pair, and wall Z cadence to remain unchanged. The controls must have real positive-E inner and outer deposition. Numeric reports exclude raw G-code. Pending real Chrome CI; no production code, engine rebuild, public activation, Arachne/stepped-surface parity or print readiness claim.


## 2026-11-27: classic shell-gate result and Arachne flat-cube witness

[Isolated Chrome #45982803588](https://github.com/temesotejam/layer-workbench/actions/runs/45982803588) passed the simultaneous classic toggles and both zero-shell matched pairs. Each pair retained 100 wall Z levels. With top/bottom shells (0,2), first/last inner XY lengths changed from 74.92/74.92 to 0/74.92 mm; with (2,0), they changed from 74.92/74.92 to 74.92/0 mm. Outer XY length remained 78.28 mm at each end. The both-on nonzero-shell case also passed. This is commanded deposition, not print safety or native parity.

Pinned [PerimeterGenerator.cpp lines 2681–2738](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L2681-L2738) gates both one-wall options independently in the separate Arachne implementation. The isolated test now uses the same flat cube, with Arachne and both shell counts positive, in all four toggle combinations. It requires actual positive-E planar G1 inner and outer wall deposition in the control, unchanged wall Z cadence, loss of inner deposition only at the selected endpoint(s), and positive interior inner-wall lengths. Numeric report records per-layer role lengths without raw G-code. No assumption of exact XY lengths across different perimeter algorithms. Pending real Chrome CI; Arachne zero-shell/stepped-surface behavior, native desktop parity and print safety remain unverified. No engine rebuild or production activation.


## 2026-11-27: observed Arachne flat-cube surfaces and independent shell gates

[Isolated Chrome #45994766096](https://github.com/temesotejam/layer-workbench/actions/runs/45994766096) passed all four Arachne flat-cube toggle combinations. First/last inner-wall commanded XY lengths were 75.088/75.088 mm (both off), 75.088/0 mm (top only), 0/75.088 mm (first only), and 0/0 mm (both on). Each retained all 100 wall Z levels and inner deposition on all 98 interior levels. Outer-wall XY length at both endpoints was 78.28 mm.

Pinned [PerimeterGenerator.cpp lines 2678–2738](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PerimeterGenerator.cpp#L2678-L2738) independently gates Arachne's top and first toggles via has_top_shell_layers and has_bottom_shell_layers. The new matched cube witness compares OFF/OFF and ON/ON with shell-count pairs (0,2), (2,0), and (0,0), and minimum shell thicknesses zero. It requires unchanged Z cadence, positive outer deposition, positive inner deposition for controls and unaffected layers, and zero inner deposition at enabled surfaces. Both-zero pairs additionally require all wall-role XY lengths to match within 0.0001 mm. Variable-width Arachne geometry is not assumed to equal classic geometry. Numeric evidence is saved before the assertions. Pending real Chrome CI; stepped geometry, desktop G-code parity, print readiness and public WASM activation remain unverified. No engine rebuild.


## 2026-11-27: observed Arachne shell gates and restricted seam-position forwarding

[Isolated Chrome #46000298437](https://github.com/temesotejam/layer-workbench/actions/runs/46000298437) passed all three Arachne matched shell pairs. With top/bottom shell counts (0,2), first/last inner XY lengths changed from 75.088/75.088 to 0/75.088 mm; with (2,0), to 75.088/0 mm. Both-zero preserved all wall-role lengths within 0.0001 mm. Each pair retained 100 Z levels and endpoint outer XY lengths of 78.28 mm.

Pinned [PrintConfig.cpp lines 6510–6525](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6510-L6525) declares seam_position as coEnum with nearest, aligned, aligned_back, back, random. The actual pinned CR-10 process chain resolves nearest -> aligned -> aligned. The restricted localhost adapter now retains exact tokens, preserves absence, validates inheritance and explicit overrides, and rejects display labels, vectors and malformed values before session creation. Unit, mocked native application and pinned-profile CI must pass. This only verifies forwarding, not seam placement geometry or determinism (especially random), native desktop parity or print safety. No engine rebuild or public activation.


## 2026-11-28: pinned seam setting verified; rear/random outer-wall start witness

[Profile CI #46015285135](https://github.com/temesotejam/layer-workbench/actions/runs/46015285135) and [isolated Chrome #46015285157](https://github.com/temesotejam/layer-workbench/actions/runs/46015285157) passed on PR #286. The profile log explicitly confirmed that the actual CR-10 inherited seam_position=aligned reaches the restricted process adapter. Those tests do not measure seam geometry.

Pinned [SeamPlacer.cpp lines 1170–1265](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/SeamPlacer.cpp#L1170-L1265) prioritizes high Y for spRear after paint, overhang and embedded-point constraints. [Lines 1366–1450](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/SeamPlacer.cpp#L1366-L1450) choose a viable edge position for spRandom with a coordinate-derived pseudorandom seed. The new isolated classic cube witness compares back and random on the unchanged single STL, using the first actual positive-E planar G1 outer-wall stroke start per interior Z level as a seam proxy. It requires at least 30 layers, matched Z cadence and cube XY bounds, all rear starts within 1 mm of the high-Y wall, and at least five random front-half layers and distinct 0.1 mm-quantized starts. Numeric synthetic-fixture evidence is recorded without raw G-code. Pending real Chrome CI. This is neither internal candidate identity nor native desktop equivalence; aligned, aligned_back, nearest, painted seams and scarf seams remain geometrically unverified. No engine rebuild, public activation or print-readiness claim.


## 2026-11-28: observed rear/random seam starts and restricted machine retraction vectors

[Isolated Chrome #46023188996](https://github.com/temesotejam/layer-workbench/actions/runs/46023188996) passed: rear mode had 89/89 starts within 1 mm of the high-Y edge, 1 distinct 0.1 mm-quantized start; random had 23/89 rear-band, 46/89 front-half and 81 distinct starts. Matched Z cadence and cube bounds passed. These are synthetic outer-wall start proxies, not desktop seam identity or general parity.

Pinned [PrintConfig.cpp lines 6141–6148](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6141-L6148) and [6462–6476](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6462-L6476) define retraction_length, retraction_speed, and deretraction_speed as coFloats (mm, mm/s, mm/s). Zero length disables retraction; zero deretraction speed is native fallback. Pinned CR-10 child explicitly supplies scalar 0.8, 40, 40 over its parent one-slot vectors. The restricted local resolver normalizes only these fields to explicit one-slot vectors and session.init independently validates them (local bounds 0–10 mm, 1–100 mm/s, 0–100 mm/s respectively). Absence is preserved; malformed, percent, negative and multi-slot values fail closed. Unit and pinned-profile tests check inheritance, shapes and mock native init. Pending CI. Actual E-axis retraction/deretraction commands, interactions with wipe, firmware retraction, filament overrides, and native parity remain unverified. No public activation, engine rebuild or print-readiness claim.


## 2026-11-28: pinned machine retraction vectors verified; real E-axis motion witness

[Profile CI #46026894814](https://github.com/temesotejam/layer-workbench/actions/runs/46026894814) and [isolated Chrome #46026894847](https://github.com/temesotejam/layer-workbench/actions/runs/46026894847) passed on PR #288's corrected head. The official CR-10 profile resolves retraction_length=[0.8], retraction_speed=[40], deretraction_speed=[40] in native one-slot serialized vectors. These CI passes verify transfer and existing regressions, not actual retraction motion.

Pinned [GCodeWriter.cpp lines 1457–1536](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1457-L1536) emits E-only G1 retract/recovery with feedrates in mm/min; pinned PrintConfig.cpp defines zero deretraction_speed as fallback to retraction_speed. The isolated two-STL witness holds other settings constant and compares five machine settings: (length mm, retract mm/s, recovery mm/s) (0.8,40,40), (1.6,40,40), (0.8,25,40), (0.8,40,30), (0.8,25,0). It tracks explicit M82/M83 and G92 E, excludes spatial E moves, startup and unpaired motions, and requires at least ten observed pure-E retract/recover pairs separated by XY travel in each case. Every observed pair must match commanded length/recovery within 0.001 mm and both feedrates within 0.01 mm/min; zero recovery speed uses the retract feed. Synthetic parser controls cover relative/absolute E, no travel and spatial retraction. Numeric evidence only, no raw G-code. Pending real Chrome CI. This tests single-tool commanded motion, not wipe, firmware retraction, full profiles, native parity, physical extrusion or print readiness. No engine rebuild or public activation.

## 2026-11-28: observed machine retraction motion and minimum travel threshold

[Isolated Chrome #46035962404](https://github.com/temesotejam/layer-workbench/actions/runs/46035962404) passed all five two-STL retraction controls: each had 502/502 matched paired E-only travel witnesses. Length 0.8/1.6 mm and feeds 2400, 1500 and 1800 mm/min matched the selected settings, including the zero deretraction-speed fallback to 1500. This is commanded motion, not desktop parity or measured material.

Pinned [PrintConfig.cpp lines 6111–6116](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6111-L6116) declares retraction_minimum_travel as coFloats in mm. The official CR-10 chain resolves one-slot 2 -> one-slot 2 -> scalar 1. Pinned [GCode.cpp lines 10714–10719](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10714-L10719) skips retraction for travel shorter than this threshold. The localhost-only restricted bridge now accepts 0–100 mm, retains absence and explicit zero, normalizes one-slot vectors, rejects malformed/multi-slot values and independently validates native session.init. Pinned profile and mock init tests verify inheritance and forwarding. The real two-STL witness compares 0 vs 100 mm with identical retract length/speeds; it requires fewer paired E-only travel retractions at the higher threshold, without assuming all other retraction causes disappear. Numeric reports only. Pending real CI; exact distance boundaries, wipe, firmware retraction, filament overrides, native desktop parity and print safety remain unverified. No engine rebuild or public activation.


## 2026-11-28: observed travel threshold and restricted Z-hop height forwarding

[Pinned profile CI #46044096833](https://github.com/temesotejam/layer-workbench/actions/runs/46044096833) and [isolated Chrome #46044096822](https://github.com/temesotejam/layer-workbench/actions/runs/46044096822) passed PR #290. On the same two synthetic STL models, thresholds 0 and 100 mm produced 1399 and 0 observed paired E-only travel retractions, with all low-threshold pairs matching commanded length and speeds. This is an extreme-threshold witness, not proof of the exact 1 mm boundary or all retraction causes.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines z_hop as coFloats in mm, bounded 0–5. The pinned Creality chain uses [0] -> [0.4] -> scalar 0.4. The restricted localhost bridge preserves absence and explicit zero, normalizes to a single-slot string vector, rejects invalid and multi-slot values and independently validates native session.init. Pinned profile, inheritance and mocked init tests cover this forwarding. The coverage audit now labels only canonical in-bounds scalar-to-vector representations of these five explicitly supported machine options as syntax-only hints; every raw difference remains in review, and no semantic or native G-code equivalence is inferred. Negative tests cover range, units, cardinality, canonical shape and unknown keys. Pending CI; actual Z-hop motion, lift type (including CR-10 Auto Lift), lift boundaries, surface restrictions and wipe are not verified or forwarded here. No engine rebuild, public WASM activation or print-readiness claim.


## 2026-11-28: verified Z-hop forwarding and same-layer motion witness

[Pinned profiles #46055419488](https://github.com/temesotejam/layer-workbench/actions/runs/46055419488) and [isolated Chrome #46055419727](https://github.com/temesotejam/layer-workbench/actions/runs/46055419727) passed PR #291. This verifies bounded forwarding and prior regressions, not actual lift geometry.

Pinned [GCodeWriter.cpp lines 901–975](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L901-L975) and [1000–1095](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1000-L1095) set lift height and allow diagonal slope motion; unlift restores nominal layer Z (lines 1541–1546). The isolated two-STL witness compares heights 0, 0.4 and 0.8 mm with identical retraction settings, using modal XYZ and E commands. It measures peak Z only between real same-layer positive-E XY depositions with a matched pure-E retract/recover and intervening XY travel, excludes layer transitions, and tests synthetic zero, normal, slope, relative/absolute and incomplete controls. Requires at least ten qualifying pairs per case, no positive lift for zero, and at least ten positive peaks within 0.002 mm of each nonzero setting, with all measured positive peaks matching. Numeric report only. Pending actual Chrome CI. This does not verify lift type selection, all travel events, surface/height gates, native desktop parity, physical collision clearance or print readiness. No engine rebuild or public activation.


## 2026-11-28: observed same-layer Z-hop and restricted lift mode/angle forwarding

[Isolated Chrome #46057989637](https://github.com/temesotejam/layer-workbench/actions/runs/46057989637) passed PR #292: 1275 qualifying paired same-layer witnesses at each of 0, 0.4 and 0.8 mm, no positive rise at zero and all 1275 positive rises at each nonzero height matching within 0.002 mm. This is commanded geometry, not physical clearance or all lift modes.

Pinned [PrintConfig.cpp lines 679–685](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L679-L685) and [6218–6240](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6218-L6240) define z_hop_types as coEnums with four exact tokens and travel_slope as coFloats in degrees (1–90). The pinned Creality machine chain resolves Normal Lift -> absent -> Auto Lift, and travel_slope absent -> absent -> 3. The local restricted bridge now forwards one-slot vectors for both, preserves absence, rejects display labels, unknown tokens, multi-slot arrays and out-of-range angles before native init; tests cover pinned profile inheritance and mocked init. Raw profile audit differences remain visible. Pending CI; actual Auto/Normal/Slope/Spiral path geometry, lift gates, filament overrides, native desktop parity and physical print readiness are not proven. No engine rebuild or production activation.


## 2026-11-28: verified lift-option forwarding; normal/slope ascent geometry witness

[Pinned profiles #46070314177](https://github.com/temesotejam/layer-workbench/actions/runs/46070314177) and [isolated Chrome #46070314253](https://github.com/temesotejam/layer-workbench/actions/runs/46070314253) passed PR #293. The pinned CR-10 resolves Auto Lift and 3 degrees, but those runs did not identify actual ascent paths.

Pinned [GCodeWriter.cpp lines 1000–1095](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1000-L1095) emits a vertical move for Normal Lift and computes a linear ascent with XY length dz/tan(angle) for eligible long Slope Lift travels. The existing same-layer retraction witness now optionally classifies actual upward linear moves and measures their angles from modal XYZ deltas; arcs are separately classified, never inferred from endpoint slope. Three synthetic controls exercise vertical, 45-degree diagonal and arc cases. Three real slices of the same two-STL fixture hold hop at 0.4 mm, compare Normal Lift at 45 degrees with Slope Lift at 15 and 45 degrees, and require all observed positive heights to match within 0.002 mm. Normal needs at least ten vertical-only witnesses and no matching-angle diagonals; each Slope case needs at least ten actual configured-angle ascents within 0.5 degrees. Short travels may be steeper; do not demand all slopes match. Numeric report only. Pending real Chrome CI. Auto/Spiral selection and fallback, boundary geometry, near-90-degree quantization, full native equivalence and physical print safety remain unverified. No engine rebuild or public activation.


## 2026-11-28: observed normal/slope ascent and restricted absolute lift-height gates

[Isolated Chrome #46075948803](https://github.com/temesotejam/layer-workbench/actions/runs/46075948803) passed PR #294. Each mode had 1275 positive same-layer witnesses matching 0.4 mm; Normal had 1275 vertical-only and zero configured-angle diagonals, Slope 15 and 45 degrees had respectively 380 and 1274 configured-angle ascents (0.5 degree tolerance). Short moves are not required to attain the configured slope. This does not establish Auto/Spiral geometry or desktop equivalence.

Pinned [PrintConfig.cpp lines 6242–6254](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6242-L6254) defines retract_lift_above and retract_lift_below as coFloats in absolute mm, default zero. [GCodeWriter.cpp lines 901–954](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L901-L954) checks Z >= above and (Z <= below or below == 0) in lazy and eager lifts. The pinned CR-10 has explicit zero for both. The restricted single-tool localhost adapter accepts finite nonnegative 0–1000 mm (local diagnostic bound, not upstream maximum), preserves absence and explicit zero, validates again before native init, and tests inheritance and pinned data. The same-layer real WASM witness compares above/below pairs 5/0, 0/10 and 5/10 mm with fixed Normal Lift 0.4 mm, requires at least ten witnesses inside and outside each gate, excludes 0.002 mm around threshold boundaries and checks actual Z rise. Pending CI. Exact boundary behavior, Auto/Spiral, filament overrides, surface selection, full desktop parity and physical print safety remain unverified. No engine rebuild or public activation.


## 2026-11-28: observed absolute lift-height gates and restricted arc-fitting mode

[Profile CI #46081313947](https://github.com/temesotejam/layer-workbench/actions/runs/46081313947) and [isolated Chrome #46081313990](https://github.com/temesotejam/layer-workbench/actions/runs/46081313990) passed PR #295. At above/below 5/0, 0/10, 5/10 mm, enabled/disabled witnesses numbered 987/279, 567/708 and 279/987 respectively; all matched the commanded 0.4 mm lift or zero rise. Nine boundary witnesses were excluded for each 5 mm lower gate. Exact boundary and physical clearance are not established.

Pinned [PrintConfig.cpp lines 256–261, 4426–4444](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L4426-L4444) defines enable_arc_fitting as coEnum disabled/enabled/sparse_infill, default disabled. [Lines 9889–9894](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L9889-L9894) explicitly translate legacy string booleans. The pinned CR-10 process chain uses absent -> "0" -> "0". The restricted local collection normalizes only those legacy strings for this key and passes exact enum tokens to the existing native process application; direct overrides require canonical tokens, malformed values fail closed, absence remains absent. Unit, mocked init/application and pinned profile tests pending CI. This is needed to independently control the two spiral lift output paths in [GCodeWriter.cpp lines 1200–1277](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1200-L1277), which selects linear approximation when disabled and G2/G3 otherwise. Actual arc geometry, legacy normalization in the full desktop workflow, Auto/Spiral behavior, G-code parity and print safety remain unverified. No engine rebuild or public activation.

## 2026-11-28: verified arc-mode forwarding and conservative profile audit refinement

[Pinned profile CI #46083137540](https://github.com/temesotejam/layer-workbench/actions/runs/46083137540) and [isolated Chrome #46083137613](https://github.com/temesotejam/layer-workbench/actions/runs/46083137613) passed PR #296; this confirms transfer and previous regressions, not actual spiral geometry. The full-native versus restricted audit in that profile run had five unexplained raw-value differences: machine travel_slope, retract_lift_above, retract_lift_below, z_hop_types and process enable_arc_fitting. Its full-native counts were 111/240/73 and not-forwarded counts 100/185/68 (machine/process/filament); do not conflate this with the resolver's unsupported-key counts, which exclude record metadata and use a different denominator.

The read-only audit now recognizes bounded canonical one-slot numeric conversion for the three additional verified machine options, exact scalar-to-single-slot native lift-mode enum conversion, and the source-pinned legacy arc-fitting string conversion ([PrintConfig.cpp 9889–9894](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L9889-L9894)). Raw differences remain in the review list; malformed, changed, unknown, out-of-range and multi-slot cases stay unexplained. Tests check both sides and parity/print flags remain false. Pending CI. This audit-only step does not reduce missing keys or prove effective profile equivalence; actual spiral G1 vs G3 motion remains a separate next gate. No engine rebuild or public activation.


## 2026-11-28: verified syntax audit and actual spiral-output witness

[Pinned profile CI #46089531086](https://github.com/temesotejam/layer-workbench/actions/runs/46089531086) passed PR #297: native keys 111/240/73, forwarded overlap 11/55/5, not forwarded 100/185/68; all 15 raw differences remain listed, with zero unexplained representation differences under the restricted audit. This is not full profile equivalence.

Pinned [GCodeWriter.cpp lines 1019–1042 and 1200–1277](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1200-L1277) selects a full rising CCW linear polygon (8–128 segments) with arc fitting disabled, or G17/G3 P1 with nonzero I/J and unchanged XY with arc fitting enabled. Bed-boundary and unknown-position fallbacks are allowed. The same-layer E-retract/recover witness now identifies these two commanded path classes; the polygon classifier requires continuous upward moves, closure within 0.003 mm and positive signed area, not just a rising slope. Synthetic controls cover full polygons, G3 P1, missing P, wrong plane, displaced endpoint, zero center offset and simple slopes. Two real slices hold Spiral Lift, 0.4 mm height, 15 degree travel slope and fixture fixed, varying only enable_arc_fitting. Require at least ten intended witnesses per mode and all observed positive heights within 0.002 mm; reject rising arcs when disabled and full rising polygons when enabled. Numeric evidence only, pending real Chrome CI. This does not establish exact circle radius/shape, all fallback conditions, Auto Lift, native desktop parity, firmware compatibility or print safety. No engine rebuild or public activation.


## 2026-11-28: observed Spiral Lift and initial Auto Lift flat-wall witness

[Isolated Chrome #46098259379](https://github.com/temesotejam/layer-workbench/actions/runs/46098259379) passed PR #298. Each arc mode had 1275 same-layer positive excursions and all matched 0.4 mm within 0.002 mm. Disabled: 1275 closed rising G1 polygons, zero rising arcs. Enabled: 1275 G17/G3 P1 witnesses, zero rising linear polygons. This is commanded motion, not physical clearance or firmware support.

Pinned [GCode.cpp lines 10715–10836](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10715-L10836) chooses spiral when the clipped initial travel intersects recent overhang regions, slope otherwise. The first Auto Lift test reuses the same two-STL flat-wall fixture, 0.4 mm hop, 45 degree angle and enabled arc fitting. It classifies single diagonal, vertical and explicit full-turn arc ascents separately; mixed/unknown paths are not silently labelled. Synthetic controls distinguish those categories and reject nonmatching arc or polygon paths. Require at least ten real configured-angle slope witnesses, correct positive hop heights and no rising linear spiral polygons with arc fitting enabled. Report counts for other slopes, vertical, spiral and unclassified cases. Real Chrome CI pending. Overhang-driven selection, boundary fallbacks, native parity and physical print safety remain unverified. No engine rebuild or public activation.

## 2026-11-28: observed flat-wall Auto Lift and sloped-sphere differential probe

[Isolated Chrome #46102677576](https://github.com/temesotejam/layer-workbench/actions/runs/46102677576) passed PR #299: 1275 same-layer positive witnesses, all at 0.4 mm within 0.002 mm, 1274 configured 45-degree slopes and one other slope, zero spiral/vertical/unclassified. This establishes the flat-wall control, not overhang selection.

Pinned [GCode.cpp 10715–10836](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10715-L10836) checks the first clipped travel segment against overhang polygons from the previous 0.4 mm Z window and selects Spiral or Slope. The new isolated Chrome probe reuses the existing synthetic sloped sphere OBJ and slices it twice with identical explicit single-tool raw profiles (0.4 mm lift, 45-degree slope, arc fitting enabled, support disabled), changing only forced Slope versus Auto. Both require actual same-layer paired retraction witnesses and matching rise height; forced Slope must have at least ten configured slopes and no full spiral rise. Report numeric classifications and whether Auto actually emits a full rising G17/G3 P1 turn. No Auto spiral observed is explicitly inconclusive, never proof of overhang selection. Even a positive witness does not prove intersection geometry, exact branch selection for every travel, desktop equivalence, or physical print safety. Pending real Chrome CI. No engine rebuild or production activation.


## 2026-11-28: observed Auto Lift on sloped sphere; restricted machine wipe forwarding

[Isolated Chrome #46105973387](https://github.com/temesotejam/layer-workbench/actions/runs/46105973387) passed PR #300: both modes had 566 same-layer positive lifts matching 0.4 mm. Forced Slope had 557 configured-angle slopes, nine other slopes, zero spiral; Auto had 470 configured slopes, nine other slopes and 87 explicit full spiral rises. Both had zero vertical/unclassified. This establishes an Auto-versus-forced path difference on this sloped fixture, not independent proof of every overhang intersection, desktop parity or physical clearance.

Pinned [PrintConfig.cpp 6118–6133](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6118-L6133) and [8230–8246](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8230-L8246) define retract_before_wipe (coPercents), wipe (coBools) and wipe_distance (coFloats, mm). Pinned CR-10 chain has wipe ["1"] -> ["1"] -> "1", before-wipe ["70%"] -> ["70%"] -> "70%", distance absent -> absent -> "2". The isolated resolver and independent native-init validator now accept only one-slot explicit values, preserve absence and zero, reject malformed/multiple slots and bound distance to 0–20 mm (local limit) and percentage to 0–100%. Unit, mocked init and pinned upstream tests added; CI pending. Actual wipe geometry, retract_after_wipe, filament overrides, native parity and printer safety remain unverified. No engine rebuild or public activation.

## 2026-11-28: verified machine wipe forwarding; actual XY/E witness

[Pinned profile CI #46111132775](https://github.com/temesotejam/layer-workbench/actions/runs/46111132775) and [isolated Chrome #46111132708](https://github.com/temesotejam/layer-workbench/actions/runs/46111132708) passed PR #301, which is merged. These runs prove restricted forwarding and prior browser regressions, not wipe geometry.

Pinned [GCode.cpp 535–605](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L535-L605), [685–744](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L685-L744) and [10839–10863](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10839-L10863) limit wipe path length, distribute negative E over its segments, and perform remaining retraction after the wipe. Speed and available path length may increase pre-retraction beyond the requested fraction; it is a lower bound, not an equality assertion.

The isolated Chrome regression now compares four cases on the same two-STL fixture with 0.8 mm retract/recover, 40 mm/s, no Z-hop or arc fitting: wipe disabled at 2 mm/70%, enabled at zero distance/70%, enabled at 2 mm/70%, and enabled at 2 mm/100%. A motion-only parser tracks explicit XYZ/E modes, absolute E reset, same-layer travel and recovery followed by deposition. Six synthetic controls cover relative/absolute E, relative XYZ, normal pure-E travel, layer changes and missing travel. Require at least ten paired witnesses per case, total retraction and recovery within 0.002 mm of 0.8 mm, at least ten actual negative-E XY wipe witnesses in the 2 mm/70% case, path length at most 2.02 mm and pre-retraction at least 0.558 mm for those witnesses. Controls must have zero simultaneous negative-E XY witnesses. The 100% control does not forbid zero-E wipe movement. Numeric artifact only; pending real browser CI. This intentionally excludes arcs, unpaired moves and layer changes; it is not exhaustive wipe-path fidelity, after-wipe setting support, desktop parity, firmware or printer safety. No engine rebuild or production activation.


## 2026-11-28: observed actual wipe motion; restricted post-wipe percentage forwarding

[Isolated Chrome #46116506939](https://github.com/temesotejam/layer-workbench/actions/runs/46116506939) passed PR #302: each of the four cases had 1275 paired same-layer retract/recover witnesses matching 0.8 mm. Only the enabled 2 mm / 70% pre-retract case had simultaneous negative E and XY (1275 witnesses); maximum path 2.0011122 mm and maximum negative E during wipe 0.24001 mm. The controls do not rule out zero-E XY wipe motion.

Pinned [PrintConfig.cpp 6125–6133](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6125-L6133) defines retract_after_wipe as coPercents, default zero. [Extruder.cpp 209–213](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Extruder.cpp#L209-L213) clamps it to the remainder after the before-wipe fraction. The isolated single-tool resolver and independent init validator now preserve absence and canonicalize explicitly bounded 0–100% tokens, without pre-clamping the requested pair or fabricating defaults. The pinned CR-10 chain omits the key in all three records. Inheritance, explicit zero, invalid vectors, and mock native init tests cover forwarding, including a requested sum greater than 100% to ensure upstream owns the clamp. Actual E distribution and clamp behavior remain to be verified in Chrome. Pending CI. No engine rebuild, public activation, native desktop equivalence or physical print safety claim.


## 2026-11-28: post-wipe forwarding verified; actual positive-wipe split and syntax audit

[Pinned profiles #46118856340](https://github.com/temesotejam/layer-workbench/actions/runs/46118856340) and [isolated Chrome #46118856343](https://github.com/temesotejam/layer-workbench/actions/runs/46118856343) passed PR #303; these establish restricted forwarding and previous regressions, not post-wipe motion. The pinned CR-10 resolver still has 94/181/63 unsupported keys; the separate full-native audit has 97/185/68 not-forwarded keys, with three unexplained raw machine differences (wipe, wipe_distance, retract_before_wipe). The audit now recognizes only the corresponding bounded single-slot conversions, including retract_after_wipe if present, and retains all raw differences for review. Tests reject malformed/changed/multi-slot values. No claim of semantic equivalence.

Pinned [GCode.cpp 535–605](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L535-L605) reserves the requested post-wipe fraction, limits simultaneous retract by available path and speed, and adds excess to pre-wipe retraction; [10839–10863](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10839-L10863) completes the remaining retract after the wipe. The existing same-layer linear motion witness now separately counts pure-E retract after negative-E XY and before travel. Relative/absolute E synthetic controls check 0.56/0.08/0.16 mm splits. With the same two-STL fixture and fixed 0.8 mm retract, 2 mm wipe and 70% pre-retract, add a 20% post case versus explicit zero. Require at least ten positive-wipe witnesses, preserved total/recovery, at least 0.158 mm post-retract and at most 0.082 mm concurrent retract in that case; prior path bounds remain. These are commanded E distances, not physical material flow. Zero-E wipe paths and the >100% combined clamp are NOT proven by this parser; a separate witness is needed. Pending real Chrome CI. No engine rebuild or public activation.


## 2026-11-28: verified post-wipe reserve and zero-E over-budget clamp witness

[Pinned profiles #46122931945](https://github.com/temesotejam/layer-workbench/actions/runs/46122931945) and [isolated Chrome #46122931946](https://github.com/temesotejam/layer-workbench/actions/runs/46122931946) passed PR #304, now merged. All five cases had 1275 paired same-layer witnesses matching 0.8 mm retract/recovery. The 70% before / 20% after case had 1275 positive wipe witnesses, maximum XY 2.0011122 mm, maximum concurrent E 0.08 mm and post-wipe E 0.16 mm on all observed pairs (floating-point rounding). Full-native audit has 97/185/68 not-forwarded keys; all 18 raw-value differences remain, zero unexplained representation differences under this restricted syntax audit. Resolver unsupported 94/181/63 is a separate metric. No effective full-profile equivalence.

Pinned [Extruder.cpp 203–213](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Extruder.cpp#L203-L213) clamps post-wipe fraction to the remainder after pre-wipe. [GCode.cpp 535–605, 685–744](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L685-L744) permits zero-E wipe moves and brackets them with reserved wipe tags ([GCodeProcessor.cpp 105–106, 138–139](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L105-L139)). The existing same-layer parser now counts actual linear XY inside closed wipe markers, separates zero-E tagged movement from ordinary travel and assigns subsequent pure E to post-wipe. Synthetic positive and malformed/empty/unclosed/layer-changing controls pass 37 assertions including previous cases. Real isolated Chrome adds two cases, 70/30 and 70/60 requested before/after, keeping 0.8 mm retract, 2 mm wipe, 40 mm/s, zero hop and disabled arcs. Both must preserve total/recovery, emit no concurrent negative-E XY, have at least ten bounded tagged zero-E witnesses each with 0.56/0.24 mm split within 0.002 mm, and retain equal paired and tagged witness counts. No assumption that untagged travel is wiping. Pending Chrome CI; this does not establish all clamp settings, firmware behavior, full native parity or print safety. No engine rebuild or public activation.


## 2026-11-28: observed over-budget clamp and restricted wipe speed forwarding

[Isolated Chrome #46126422061](https://github.com/temesotejam/layer-workbench/actions/runs/46126422061) passed PR #305, now merged. Both requested 70/30 and 70/60 cases had 1275 paired same-layer retraction/recovery witnesses, 1275 bounded zero-E tagged XY wipes, and 1275 matching 0.56/0.24 mm splits; maximum tagged XY 2.0011122 mm. The 100/0 control also had 1275 zero-E tagged wipes. All seven cases had 1275 pairs matching total retract and recovery. This is commanded motion only.

Pinned [PrintConfig.cpp 6655–6661](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6655-L6661) and [6713–6723](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6713-L6723) define scalar role_based_wipe_speed (coBool) and wipe_speed (coFloatOrPercent, relative to travel_speed). Both are process settings, not machine vectors. Pinned CR-10 child sets 1 and 80%, both absent in ancestors. The restricted local resolver and direct override parser preserve the explicit unit and switch, refuse malformed/vector values, and cap absolute speed at 1500 mm/s and relative at 200% (local test limits, not universal upstream caps). Zero and absence remain distinct. Upstream owns speed selection and minimum 10 mm/s in GCode.cpp 535–605. Unit, mock application and pinned real-profile tests added; CI pending. Actual commanded feedrate, role-based selection, native desktop parity and physical print safety remain unverified. No engine rebuild or public activation.


## 2026-11-28: verified wipe speed forwarding; fixed modal F witness

[Pinned profiles #46132088659](https://github.com/temesotejam/layer-workbench/actions/runs/46132088659) and [isolated Chrome #46132088654](https://github.com/temesotejam/layer-workbench/actions/runs/46132088654) passed PR #306, merged as ae5673e8a5f0252ceab3a14b89df11ba1ed44936. They verify forwarding and prior motion regressions, not speed semantics.

Pinned [GCode.cpp 685–744](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L685-L744) resolves absolute or travel-relative wipe_speed (or writer current speed in role-based mode), clamps at 10 mm/s, and sets F once inside the native wipe tags before linear XY moves. The isolated Chrome test now verifies commanded modal F on actual tagged zero-E wipe XY, not header settings or F-only lines alone. With travel 80 mm/s, role-based OFF, the prior 70/30 zero-E split, and the same two-STL fixture, add absolute 35 mm/s (F2100), 50% (F2400), and 5 mm/s (F600 after clamp). Require at least ten closed tagged actual-motion witnesses per case, preserved retract/recovery and XY bounds, and all tagged XY moves at expected F within 0.1 mm/min. Missing, malformed, duplicate or changed F must not count as a fixed-feed witness. Existing and new synthetic parser tests passed 43 assertions in a standalone JS execution. Real browser CI pending; cooling/post-processing may expose differences, which must not be masked by loosening the expected values. Role-based motion, nonzero-E speed interaction, desktop parity, physical feedrate and print safety remain unverified. No engine rebuild or production activation.


## 2026-11-28: fixed-feed witness failure and modal F correction

[Isolated Chrome #46136770128](https://github.com/temesotejam/layer-workbench/actions/runs/46136770128) failed PR #307: 35 mm/s and the 5 mm/s minimum-clamped to 10 mm/s each matched all 1275 tagged zero-E wipes; the 50% of 80 mm/s case had all 1275 paired and bounded wipes but no F inside the marker. This is consistent with the preceding 40 mm/s pure-E retract having the same F2400. Pinned [CoolingBuffer.cpp 983–1012](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/CoolingBuffer.cpp#L983-L1012) explicitly removes duplicate F words and redundant wipe speed lines. The witness now tracks the actual modal F from previous motion and F-only commands instead of resetting at WIPE_START, reports inherited-feed witnesses, rejects missing/malformed/duplicate or changing incompatible feed and invalidates on unit/feed-mode changes and unsupported G commands. The expected F and tolerance are unchanged. An additional 50% of 100 mm/s (F3000) control separates the requested percentage from the 40 mm/s retract speed. All 50 standalone synthetic assertions pass, including inherited F and negative controls; real Chrome rerun pending. The cause is supported by upstream postprocessing but actual inherited F2400 is not yet verified by the corrected real-output test. No engine rebuild or production activation.


## 2026-11-28: verified modal wipe feed; test speed-limited concurrent retract

[Isolated Chrome #46141620809](https://github.com/temesotejam/layer-workbench/actions/runs/46141620809) passed PR #307, merged as ccbe7c00fa92bcdd9fc18a189e56e0d359f19303. Each of four fixed-speed cases had 1275 closed tagged zero-E wipes at the expected F (2100, 2400, 3000, 600), zero missing feed. All 1275 of the 50% of 80 mm/s case inherited F2400, directly confirming the redundant-feed hypothesis; the 50% of 100 mm/s control did not inherit it. This is commanded speed, not physical speed.

Pinned [GCode.cpp 535–605](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L535-L605) limits concurrent retraction by retract speed times wipe path length divided by wipe speed; excess is moved to pre-retract. [685–744](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L685-L744) distributes the remaining E over tagged XY segments. Add two cases to the same two-STL fixture: total 0.8 mm, 70% before, zero after, 2 mm wipe, 2 mm/s retraction, fixed wipe 20 vs 40 mm/s. Nominal concurrent E 0.20 vs 0.10 mm and pre-retract 0.60 vs 0.70 mm. Require all observed paired retracts to have closed tagged actual XY/negative E, correct modal F, matching bounded path, E split within 0.002 mm using observed path length, preserved total/recovery, and a strictly separated concurrent E range. Synthetic positive and negative cases exercise the stricter predicate. Real browser CI pending. This is not a role-based speed test, full native equivalence or physical print validation. No engine rebuild or public activation.


## 2026-11-28: speed-budget witness passes individually; correct cross-case path comparison

[Isolated Chrome #46145095695](https://github.com/temesotejam/layer-workbench/actions/runs/46145095695) failed PR #308 only at the final cross-case extrema assertion. Each speed case had 1275 paired same-layer retract/recover witnesses, all 1275 matching the existing per-path speed budget, F, E split and path bounds. Concurrent E ranges were 0.02371–0.20001 mm at 20 mm/s and 0.01186–0.10000 mm at 40 mm/s. The ranges overlap because actual wipe path lengths differ (upstream caps the available path by wipe_distance, rather than guaranteeing 2 mm). The previous assertion incorrectly compared the shortest slow path with the longest fast path. The correction sorts observed paths by length, requires equal counts, matched lengths within 0.002 mm, half concurrent E at twice the speed within 0.004 mm on every matched pair, and strictly less E in the fast case. Both cases are below the configured 0.24 mm concurrent budget. Existing individual witness checks are unchanged. Synthetic controls cover overlapping extrema, differing path lengths, incorrect E scaling and unequal counts. Real isolated Chrome revalidation pending. No engine rebuild or public activation; not desktop parity or physical print safety.


## 2026-11-28: matched-path speed budget verified; positive role-based wipe witness

[Isolated Chrome #46154016136](https://github.com/temesotejam/layer-workbench/actions/runs/46154016136) passed PR #308, merged as 7abab74ea2030f43c472d4b134bea35f3105db95. All 1275 matched-length pairs had the expected half concurrent E at twice the speed; maximum path delta 0 mm and maximum |Eslow - 2 Efast| 0.00001 mm. Both speed cases retained all 1275 individual budget and total/recovery witnesses. This is emitted command evidence, not physical retraction or desktop parity.

Pinned [GCode.cpp 685–744](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L685-L744) uses writer current speed for role_based_wipe_speed and clamps to at least 10 mm/s. [GCodeWriter.cpp 852–871](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L852-L871) stores the current speed, whereas [1479–1505](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1479-L1505) emits pure-E retract F without changing that stored speed. Add a role-enabled case with conflicting fixed 5 mm/s setting, compared to the existing role-disabled F600 control, same two-STL fixture, zero concurrent E, fixed 70/30 split. The parser records actual preceding positive-E linear deposition modal F separately from retract F and invalidates stale evidence after intervening XY, unknown G commands and mode resets. Require no missing wipe feed, equal paired/tagged counts versus the fixed control, and at least ten matched tagged wipe motions above F600 spanning at least two distinct preceding deposition feeds. Report all unmatched, missing deposition and floor counts rather than claim exact writer-state equivalence (cooling can rewrite final F). All 67 standalone synthetic assertions passed, including seven new role-feed assertions; real Chrome CI pending. This is a positive role-speed witness only, not exhaustive role/overhang/cooling behavior, native desktop parity or print safety. No engine rebuild or public activation.

## 2026-11-29: observed role-based wipe; nullable filament retraction override

[Isolated Chrome #46156468495](https://github.com/temesotejam/layer-workbench/actions/runs/46156468495) passed PR #309, merged as 4de8cbb075f140111dcbffa1a1a5e6fe9df150cc. All 1275 tagged zero-E wipes matched preceding positive-E deposition feed, with five distinct F values (1800,2250,3000,3600,6000 mm/min), zero unmatched, missing deposition, missing wipe feed or fixed-floor witnesses. This is a representative commanded-motion observation, not proof of all role/cooling behavior.

Pinned [PrintConfig.cpp 8784–8820](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8784-L8820) creates nullable extruder override options from machine definitions; [Config.hpp 943–950](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Config.hpp#L943-L950) explicitly deserializes nil. Pinned Generic PLA inherits ["nil"] for filament_retraction_length, filament_retraction_speed and filament_deretraction_speed from fdm_filament_common. The restricted resolver and independent init validator now retain one-slot native vectors for these three keys, including explicit nil clearing an inherited numeric value, absence and allowed zero. Bounds 0–10 mm, 1–100 mm/s and 0–100 mm/s match the local machine diagnostic limits. No multi-slot or scalar guessing; machine keys remain independent. Tests include pinned real profiles, synthetic inheritance, malformed direct init, and four isolated Chrome motion cases with fixed machine 0.8 mm/40/40 mm/s: absent, inherited 1.6/25/30, explicit child nil, child 1.2/20/0 with expected native recovery fallback. Require at least ten real paired pure-E travel events per case and every observed pair within prior length/feed tolerances. CI pending; no physical print safety, multi-tool mapping or full desktop parity claim. No engine rebuild or public activation.


## 2026-11-29: native filament retraction verified; nullable filament Z-hop height

[Official profiles #46163550429](https://github.com/temesotejam/layer-workbench/actions/runs/46163550429) and [isolated Chrome #46163550395](https://github.com/temesotejam/layer-workbench/actions/runs/46163550395) passed PR #310, merged as fd8eee273499ce458eb80a7600b759088ef833d7. Each of the four cases had 502/502 matched paired pure-E retract/recovery witnesses: absent 0.8 mm/40/40 mm/s, inherited 1.6/25/30, explicit nil 0.8/40/40, child override 1.2/20/20 (recovery setting zero). The resolver now reports 94/179/60 unsupported keys; the separate native coverage audit reports 97/183/65 not-forwarded keys, not equivalence.

Pinned [PrintConfig.cpp 97–109](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L97-L109), [6193–6200](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6193-L6200) and [8782–8811](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8782-L8811) define filament_z_hop as a nullable float vector, range 0–5 mm. The pinned common filament profile defines ["nil"]; PLA base and Generic PLA @System omit the key. Extend the restricted resolver and independent init validator with exact one-slot height, including inherited, explicit nil and explicit zero. Keep machine height separate. Four isolated Chrome cases keep machine Normal Lift at 0.4 mm and compare absent, inherited 0.8 mm, child nil and child zero, requiring real same-layer paired travel witnesses and matching actual positive Z excursions (none for zero). Forwarding and motion tests pending CI. Filament lift type, height gates, multi-tool variants, full native parity and physical print safety are not established. No engine rebuild or public activation.


## 2026-11-29: observed filament Z-hop height; nullable filament lift mode

[Official profiles #46165629046](https://github.com/temesotejam/layer-workbench/actions/runs/46165629046) and [isolated Chrome #46165629084](https://github.com/temesotejam/layer-workbench/actions/runs/46165629084) passed PR #312, merged as 961894857f128c26f5edbbc43f94bc47fcff8a9c. All four cases produced 1275 paired same-layer travel witnesses each: absent 0.4 mm, inherited 0.8 mm, explicit nil 0.4 mm (all positive excursions matched), explicit zero (zero positive excursions). The official resolver counts 94/179/59 unsupported machine/process/filament fields, not full-profile equivalence.

Pinned [PrintConfig.cpp 6218–6225](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6218-L6225), [8806–8811](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8806-L8811) and [Config.hpp 2270–2304](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Config.hpp#L2270-L2304) define a nullable native enum vector with exact Auto Lift, Normal Lift, Slope Lift, Spiral Lift, or nil tokens. Pinned common filament profile supplies ["nil"]. Resolver and independent init validator retain exactly one slot, nearest definition, explicit nil and separate machine mode; reject scalar, invalid and multi-slot values. Add resolver/mock/pinned tests and four actual isolated Chrome cases with fixed machine Normal Lift, height 0.4 mm, slope 15 degrees: absent, inherited Slope Lift, explicit child nil, and explicit child Slope Lift overriding Normal Lift parent. Require real positive same-layer witnesses, matching lift heights, vertical-only normal controls and actual configured-angle slope witnesses. Forwarding and motion tests pending CI; Auto/Spiral filament motion, multi-tool, full native parity and print safety not established. No engine rebuild or public activation.

## 2026-11-29: verified filament lift mode; nullable filament wipe toggle/distance

[Official profiles #46174043184](https://github.com/temesotejam/layer-workbench/actions/runs/46174043184) and [isolated Chrome #46174043136](https://github.com/temesotejam/layer-workbench/actions/runs/46174043136) passed PR #313, merged as ea1980cdff6a66216c03584fab419842dfa49f6e. All four mode cases had 1275/1275 positive 0.4 mm lifts; absent and explicit nil had 1275 vertical-only, inherited and explicit child Slope Lift had 1275 sloped (380 at configured 15 degrees within tolerance). No other rising moves. Auto/Spiral filament motion remains unverified.

Pinned [PrintConfig.cpp 112–115](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L112-L115), [8230–8245](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8230-L8245) and [8782–8811](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8782-L8811) define filament_wipe as a nullable bool vector and filament_wipe_distance as a nullable float vector. Pinned fdm_filament_common supplies ["nil"] for both; PLA base and Generic PLA @System omit both. Support exact single-slot 0/1/nil toggle and locally bounded 0–20 mm/nil distance at both resolver and independent init boundary. Keep machine keys independent and reject unsupported shapes. Add seven isolated Chrome controls with fixed 70/30 split and machine distance 2 mm; test absence, inherited disable, nil reset, inherited 0.5 mm, distance nil, explicit zero, and enable overriding disabled machine. Require real paired total/recovery E, closed tagged zero-E XY on positive cases and no tagged XY on disabled/zero cases, plus observed configured path cap. Tests pending; no public engine activation, full desktop equivalence, multi-tool mapping, or physical print safety.


## 2026-11-29: verified filament wipe toggle/distance; nullable wipe percentages

[Official profiles #46181412056](https://github.com/temesotejam/layer-workbench/actions/runs/46181412056) and [isolated Chrome #46181412051](https://github.com/temesotejam/layer-workbench/actions/runs/46181412051) passed PR #314, merged as 88934e7f522a39b389b5503376bbfc5505c63544. Seven cases had 1275/1275 matched total/recovery E each; enabled 2 mm cases had max 2.001112 mm, inherited 0.5 mm case max 0.500632 mm, disabled and zero-distance cases had no tagged XY. Official resolver gaps now 94/179/56, not native equivalence.

Pinned [PrintConfig.cpp 97–122](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L97-L122), [6118–6133](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6118-L6133) and [8782–8811](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8782-L8811) define nullable filament_retract_before_wipe and filament_retract_after_wipe coPercents vectors; native after amount is clamped by remaining budget. Pinned Generic PLA chain has nil before and absent after; do not fabricate a missing value. Restrict each to exact single-slot nil or 0–100% token independently in resolver and init, canonicalize decimals, reject missing unit and unsupported shapes. Six actual Chrome controls test inheritance, nil clearing, independent overrides, clamping and explicit zero, with real tagged XY and expected pure-E split plus total/recovery. CI pending. No engine rebuild, public activation, full native equivalence or physical print validation.

Preflight parser review: a zero pre-retract can start with WIPE_START before any negative E. Open a witness at the marker only after deposition; require nonzero total negative E plus travel/recovery before accepting a pair. Add synthetic zero-before and missing-negative-E controls. This is a test-code fix, not a candidate engine change; real CI still required.


## 2026-11-29: verified filament wipe percentages; nullable filament minimum travel

[Official profiles #46185127297](https://github.com/temesotejam/layer-workbench/actions/runs/46185127297) and [isolated Chrome #46185127287](https://github.com/temesotejam/layer-workbench/actions/runs/46185127287) passed PR #315, merged as 8941fac0049c7c758de6e963d939efeb0c59e1f8. Six cases each matched 1275/1275 tagged XY and total/recovery E witnesses, including explicit zero pre-retract and clamped 80/20 split. Concurrent E was zero in these controls; this does not establish all percentage combinations or physical print safety.

Pinned [PrintConfig.cpp 106–115](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L106-L115), [6111–6116](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6111-L6116) and [GCode.cpp 10714–10719](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10714-L10719) establish nullable filament_retraction_minimum_travel and native travel-length comparison. Pinned common filament supplies ["nil"]; both PLA descendants omit the key. Add exact one-slot nullable float forwarding with local 0–100 mm bounds, resolver and independent init tests, and real Chrome absent/inherited high/child nil/explicit zero cases compared against previously measured machine-only 0/100 mm controls. Require matching paired retract counts and all observed retract/recovery lengths and feeds; other retraction causes may remain at the high threshold. CI pending. Layer-change retraction is independent and remains future work. No engine rebuild, public activation, or full native parity claim.


## 2026-11-29: verified filament minimum travel; machine and filament layer-change retraction

[Official profiles #46191292548](https://github.com/temesotejam/layer-workbench/actions/runs/46191292548) and [isolated Chrome #46191292559](https://github.com/temesotejam/layer-workbench/actions/runs/46191292559) passed PR #316, merged as cb0ba82cfdf0b89272208444e86092714d67f2ab. Absent, child nil and explicit zero each had 1399/1399 paired retract/recover witnesses with the correct amount and feeds; inherited 100 mm had zero, matching the machine-only control. This fixture does not establish all retraction causes.

Pinned [PrintConfig.cpp 97–122](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L97-L122), [6135–6140](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6135-L6140), and GCode::change_layer define machine coBools and nullable filament_retract_when_changing_layer. Pinned CR-10 machine chain specifies 1; common filament has ["nil"], both descendants omit it. Preserve exact one-slot machine 0/1 and filament 0/1/nil in resolver and independent init. Add synthetic tests and six actual Chrome controls, high minimum travel, no wipe or lift, tracking real deposition-height increases and paired pure-E moves, including inherited on, nil reset and explicit on/off. Require positive difference between machine controls and exact matched counts by effective setting, with E and F checks. CI pending; no physical print safety, native parity, public activation or candidate rebuild.


## 2026-11-29: observed layer-change retraction; explain exact audit representation

[Official profiles #46196572437](https://github.com/temesotejam/layer-workbench/actions/runs/46196572437) and [isolated Chrome #46196572411](https://github.com/temesotejam/layer-workbench/actions/runs/46196572411) passed PR #317's initial commit. Each of six conditions observed 124 real deposition height changes: machine off, nil clearing on and explicit filament off each had zero retract pairs; machine on, inherited filament on and explicit filament on each had 124/124 matched pairs (0.8 mm, F2400 retract/recovery). No full desktop or physical print equivalence is implied. The official audit had one unexplained machine raw shape, retract_when_changing_layer string to array(1), even though the adapter explicitly validates exact 0/1 tokens. Recognize only the same exact token in one slot as syntax-only evidence; retain review, reject changed tokens, nil, booleans, numbers, whitespace, nested or multi-slot vectors and unrelated keys. New audit regression pending CI. No engine rebuild or public activation.

## 2026-11-29: layer-change audit verified; bounded restart compensation

[Official profiles #46198583369](https://github.com/temesotejam/layer-workbench/actions/runs/46198583369) and [isolated Chrome #46198583351](https://github.com/temesotejam/layer-workbench/actions/runs/46198583351) passed the final PR #317 head, merged as 6b674380d690ec3dcd6805af54afce525883d940.

Pinned [PrintConfig.cpp 6446–6452](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6446-L6452) and nullable filament override list at 107, [GCodeWriter.cpp 1459–1465](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L1459-L1465), [Extruder.cpp 122–136](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Extruder.cpp#L122-L136) define extra recovery E independent of retract length. The selected CR-10 chain has zero (parent arrays and child scalar); Generic PLA common supplies nil and descendants omit. Forward nonnegative one-slot 0–2 mm only (local diagnostic bounds, not upstream limits); negative values, toolchange and multi-slot variants remain unsupported. Independently validate resolver and init, recognize only exact bounded canonical audit conversion, test actual pinned values. Five isolated Chrome cases compare measured E recovery against 0.8 mm retraction plus effective extra, with high minimum travel, no wipe/lift, layer-change on; require all measured pairs and deposition changes to match the earlier control. CI pending. No production activation, engine rebuild, full desktop parity or physical print certification.


## 2026-11-29: verified restart compensation; nullable filament Z-hop height gates

[Official profiles #46205955040](https://github.com/temesotejam/layer-workbench/actions/runs/46205955040) and [isolated Chrome #46205955015](https://github.com/temesotejam/layer-workbench/actions/runs/46205955015) passed PR #318, merged as 0dca5f152a6cc3591ebb14e99a0b9d5163ceebde. Five cases each matched 124/124 actual layer-change retract/recovery pairs (620 total): retract 0.8 mm, recovery respectively 0.8, 1.0, 1.1, 1.0, 0.8 mm, all F2400. No desktop or physical print equivalence is implied.

Pinned [PrintConfig.cpp 95–125](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L95-L125), [6202–6216](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6202-L6216), [8782–8811](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L8782-L8811), and [GCodeWriter.cpp 906–915, 939–948](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCodeWriter.cpp#L906-L948) define nullable coFloats lift boundaries and use the filament configuration column. Despite the override-list comment questioning use, the writer explicitly reads both boundaries by that column. The pinned common/PLA/Generic PLA @System records all omit both filament keys; preserve absence. Independently validate exact single-slot nil or 0–1000 mm (local bounds) at resolver and init. Six isolated Chrome cases compare absent, inherited, nil clearing, explicit zero, and independently cleared lower/upper gates using the prior same-layer machine controls. Exclude only the same 0.002 mm threshold boundary as the prior test. Require exact matching enabled/disabled witness counts and heights. CI pending; no engine rebuild, public activation, multi-tool, full native equivalence or physical print validation.


## 2026-11-29: verified filament lift bounds and advanced modes; Core frame sign control

[Isolated Chrome #46209910921](https://github.com/temesotejam/layer-workbench/actions/runs/46209910921) passed the six height-gate cases in PR #319, merged as 60f6a9a00f370fbc8908b0139ae13e10ed7df563. [Isolated Chrome #46215438179](https://github.com/temesotejam/layer-workbench/actions/runs/46215438179) passed PR #320, merged as 2c852235933d219cb21e7102c106e81ca87aff00: all five advanced filament mode cases had 1275/1275 matched height witnesses. Linear Spiral had 1275 linear witnesses; each of the two arc Spiral cases had 1275 arc witnesses; each of two Auto cases had 1274 configured slope and one other slope witness. Flat-wall controls only; overhang selection remains unverified.

For issue #179, pinned upstream Model.cpp ModelVolume::center_geometry_after_creation shifts mesh vertices by negative local bounding-box center and compensates volume translation. That is a plausible frame-normalization clue, not evidence of how the one-slicer-api manifest exposes instance transforms. The isolated synthetic Core sign A/B test now also imports both archives directly, compares native affine multisets by unique linear matrices (including absolute translation, 0.05 mm), and tests raw source anchors versus independently predicted XY and XYZ bounding-box center shifts with the existing common-offset classifier. All three distinct Core builds are required; no native mesh vertices are read back, no fit is assumed, and only status labels/counts are logged. Require the previously observed raw mismatch to remain visible. Actual Chrome CI pending. No public activation, engine rebuild, native editing or print approval.


## 2026-11-29: observed XYZ center fit; compensated Core local-origin rebase

[Isolated Chrome #46216356497](https://github.com/temesotejam/layer-workbench/actions/runs/46216356497) passed PR #321, merged as d3f44179847d7ad346dd97a778e758125959de2c. Both winding variants have three unique linear matches and identical absolute native affine anchors (0.05 mm). Raw and XY-center predictions remain instance-dependent; the XYZ bounding-center prediction gives common-offset for all three. This is a synthetic fit, not native mesh-local readback. Pinned [Model.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Model.cpp) ModelVolume::center_geometry_after_creation translates vertices by negative bounding-box center and compensates volume translation.

Add an independent positive-volume Core rebase control: shift all eight mesh vertices by (7,-3,11) mm and compensate the three build translations by minus the transformed shift. Python verifies all 24 world vertices and unchanged triangle indices and linear terms. Real isolated Chrome compares the new native affine multiset against the original positive fixture, independently checks all 36 converted world facets, and reports raw versus XYZ-center offset classifications. A negative invariance result is retained, not masked. No runtime mapping or correction, native vertex readback, production activation, engine rebuild or desktop/print parity claim. CI pending.


## 2026-11-29: verified Core local-origin rebase; asymmetric center discriminator

[Isolated Chrome #46221382977](https://github.com/temesotejam/layer-workbench/actions/runs/46221382977), [Prepare #46221382959](https://github.com/temesotejam/layer-workbench/actions/runs/46221382959), and [native CLI #46221382963](https://github.com/temesotejam/layer-workbench/actions/runs/46221382963) passed PR #322, merged as 3ebc665cdfc0545a39e293a1b8b2fc3e17be00f7. Three unique linear matches retained native absolute translations within 0.05 mm after compensated local rebase; raw anchors remained instance-dependent, XYZ center prediction was common-offset, all 36 world facets consistent. Pin these observed results. The pinned upstream ModelVolume::center_geometry_after_creation uses bounding_box().center(), but a cube cannot distinguish it from the arithmetic vertex mean. Add a synthetic positive three-build control with vertex 6 shifted from (20,20,20) to (28,20,20), bounding center (14,10,10) versus vertex mean (11,10,10), independently exported source world facets, and actual WASM classification against both hypotheses. No hypothesis assumed true before CI, no runtime correction, native mesh readback, public activation, or print parity claim.


## 2026-11-29: verified asymmetric bounding center; distinct-resource center discriminator

[Isolated Chrome #46228138471](https://github.com/temesotejam/layer-workbench/actions/runs/46228138471), [Prepare #46228138457](https://github.com/temesotejam/layer-workbench/actions/runs/46228138457), and [native CLI #46228138418](https://github.com/temesotejam/layer-workbench/actions/runs/46228138418) passed PR #323, merged as 341278f4b8329bf62abb97345bd7d68fb9d0f9f3. Actual three-build asymmetric results: raw and vertex mean instance-dependent, bounding-box center common-offset, all 36 independently extracted world facets consistent. Enforce these measured classifications as regression assertions; the result is consistent with source-pinned ModelVolume::center_geometry_after_creation but does not expose native mesh-local vertices.

Reuse the independent reversed distinct-resource fixture (object 2: 10 x 15 x 25 mm, object 1: 20 mm cube with nonuniform scale and rotation). Compare actual native affine classification with raw source anchors, respective local centers, incorrect shared cube center and swapped centers. Require all 24 independently extracted world facets and two evaluated affine matches in each control. No center hypothesis for this distinct-resource case is assumed true before measurement; log only bounded classifications and counts. CI pending. No runtime correction, public activation, native mesh readback, engine rebuild, or desktop/print parity claim.


## 2026-11-29: verified distinct-resource centers; repeated linear map control

[Isolated Chrome #46230002245](https://github.com/temesotejam/layer-workbench/actions/runs/46230002245) passed PR #324, merged as cf02443a7b60e5aa95b542a11d361bb906c3ad68. Both reversed distinct resources have consistent world facets (24/24); only their individual bounding centers give a common-offset classification (2 instances). Raw, shared cube center, and swapped centers are all instance-dependent. Pin all four observed classifications.

Add a reversed two-resource control with identical identity linear maps, different local centers and distinct translations. Independently verify fixture object references, center positions, transforms and all 24 converted world facets. The affine matcher must either find a unique common-offset assignment or report ambiguity (zero attributed instances); log all four center hypotheses without assuming their outcomes before actual WASM execution. This tests repeated linear maps without deriving identity from array order. Source-pinned ModelVolume::center_geometry_after_creation still supports the local bounding-center hypothesis; no native local vertex readback, runtime coordinate correction, engine rebuild, public activation or desktop/print parity claim. CI pending.


## 2026-11-29: verified identical linear maps; reusable source-local bounds audit

[Isolated Chrome #46234178995](https://github.com/temesotejam/layer-workbench/actions/runs/46234178995) passed PR #325, merged as cbb2b04d44640ab19a28d17e110d7080c36735b0. The reversed two-resource fixture with identical linear maps retained all 24 independently exported world facets. Raw, shared and swapped center predictions were ambiguous (0 attributed instances); only per-resource centers produced a common-offset classification (2 instances). Pin the measured result.

Extract a bounded, read-only source-local bounds-center hypothesis into audit-native-3mf-frame-offsets.mjs: use t + A*c for c=(min+max)/2, never mutate a matrix or disclose coordinates/IDs, reject invalid bounds and matrices. Input pairing of each local bounds record to its source build is the caller's responsibility; the audit does not infer native object identity. Regression tests cover nonuniform rotation, distinct centers, repeated linear transforms, compensated rebase, swapped bounds, immutability and invalid inputs. The actual isolated WASM probe compares this helper against the independent manually specified center hypotheses for both reversed distinct-resource fixtures; no public runtime path changed. Source basis: pinned ModelVolume::center_geometry_after_creation. CI pending. No native local vertex readback, full 3MF round-trip, public activation, engine rebuild or desktop/print parity claim.


## 2026-11-29: integrate viewer-local bounds hypothesis into isolated Prepare inspector

[Isolated Chrome #46239174029](https://github.com/temesotejam/layer-workbench/actions/runs/46239174029) and [archive audit #46239174032](https://github.com/temesotejam/layer-workbench/actions/runs/46239174032) passed PR #326, merged as 75492a8ccb411d61a567d154c2f3eee4e46d454b. Both distinct-resource controls (including repeated identity linear maps) return common-offset for two instances using the extracted helper, consistent with the independent manual center hypothesis and all 24 world facets each.

The read-only inspector now accepts optional viewer-local build bounds and reports a separate classification without replacing the raw affine/anchor diagnostics. In the opt-in isolated Prepare path, collect bounded position attributes only for an unedited complete build root with one direct identity-local mesh per build; nested or multi-mesh builds, missing/invalid geometry and edited roots yield unavailable. ThreeMFLoader r180's buildGroup/buildComposite shapes informed this conservative restriction. These are rendered viewer-local bounds, not native or original XML vertex readback. Pinned upstream ModelVolume::center_geometry_after_creation is the hypothesis, not a proof of native correspondence. Test optional inspector input, no mutation, malformed/missing bounds and real Prepare controls for rotated, reversed distinct and three shared builds. CI pending; no engine rebuild, native edits, export, slicing approval or public activation.

## 2026-11-29: verified Prepare bounds-center diagnostic; withhold comparisons after viewer-only edits

[Isolated Chrome #46247104669](https://github.com/temesotejam/layer-workbench/actions/runs/46247104669) and [archive audit #46247104681](https://github.com/temesotejam/layer-workbench/actions/runs/46247104681) passed PR #327, merged as 9989978ea20971002a36f1f354aca68d01a85c88. Rotated, distinct reversed and three shared direct-mesh builds satisfy the viewer-local bounds-center common-offset hypothesis (2, 2 and 3 matched instances respectively); raw anchor mismatch remains explicit. Pinned upstream ModelVolume::center_geometry_after_creation confirms a mesh bounding-box centering operation, not proof of native object correspondence.

The native inspector reads the original archive, not current browser-only edits. Previously raw transform comparisons could still run after edits, and a deleted build could feed a partial world-facet witness. The isolated Prepare caller now supplies its visible source build count and edit flag; if edited or count differs from native original, keep native archive counts/relations but withhold all viewer witnesses, skip conversion and explain why. Count agreement alone is not proof of original geometry or identity. Standalone explicit geometry probes without a count retain their existing behavior. Add mock regression cases and real Chrome checks immediately after moving and deleting one of the two original build items, requiring unavailable comparisons, unchanged viewport and disabled slice. CI pending. No engine rebuild, public activation, native edit/export, desktop parity or physical print claim.


## 2026-11-29: verified edited-viewer scope; private affine translation acceptance gate

[Isolated Chrome #46248412748](https://github.com/temesotejam/layer-workbench/actions/runs/46248412748) and [archive audit #46248412749](https://github.com/temesotejam/layer-workbench/actions/runs/46248412749) passed PR #328, merged as 68089f09a494a0b70d8a026ca3582fdf9336cf23. Real Chrome confirms all viewer witnesses withheld after move/remove, viewport unchanged and slice disabled.

Extend the existing isolated private manifest edit proof from translation-only cubes to the reversed, distinct-resource Core fixture with a +30-degree Z rotation and nonuniform scale. Identify the target using its unique 3x3 linear block (not enumeration order); add +30 mm world X translation only. Require the whole manifest except that target matrix unchanged, dirty strict export rejected, and actual best-effort archive flattened by native WASM to match 24 independently extracted Core facets with only the rotated source translated. Original unedited facets are a negative control. The private ABI contract comes from patch_orcawasm_private_instance_edit.py; pinned upstream ModelVolume::center_geometry_after_creation documents local bounds centering. This is a synthetic test of manifest edit and best-effort export, not persistent Slic3r::Model mutation, source metadata preservation, live UI sync or desktop/print parity. CI pending; no engine rebuild or production activation.


The initial [legacy isolated Chrome #46256120025](https://github.com/temesotejam/layer-workbench/actions/runs/46256120025) failed before mutation with `Private test ABI unavailable`. Its workflow pins build #43144590877, which predates the private transform ABI; the dedicated accepted-placement workflow instead pins #45284215349 (successful private-edit build). Move the complete affine gate, independent reversed-resource fixture and facet extraction to the existing candidate browser runner, after its required private edit proof. Preserve all strict geometry, sibling, negative-control and preservation assertions, and retain the aggregate JSON witness. The legacy probe retains its read-only checks. No skipped assertion, new WASM build or public activation. Both CI gates pending.


## 2026-11-29: verified private affine translation; centered-pivot edit controls

[Accepted candidate Chrome #46261033798](https://github.com/temesotejam/layer-workbench/actions/runs/46261033798) and [legacy isolated Chrome #46261033768](https://github.com/temesotejam/layer-workbench/actions/runs/46261033768) passed PR #329, merged as 6f3a3ffd441f14486b61139f5245526f1f40ef63. Actual rotated/nonuniform distinct-resource translation matches all 24 independent source facets; original-facet negative control mismatches, sibling manifest unchanged and dirty strict preservation refused.

Extend the same pinned private ABI test: hold native translation fixed and pre-multiply the original linear block by world Z +90 degrees; separately post-multiply the original block by local factors (0.8, 1.2, 1). Use the independently extracted source box's world bounds center as the pivot hypothesis, not a native readback. Check all 24 facets after each edit, preserve the full sibling manifest, reject original-facet equality for changed operations, and restore the original matrix and facets in the same session. Require strict preservation rejection even after geometry restoration (dirty state is not archive byte restoration). Pinned upstream ModelVolume::center_geometry_after_creation uses the local bounds center; the private bridge only replaces a manifest matrix and clears outputs. CI pending: pivot equivalence is a hypothesis, not an established edit convention. No persistent native Model mutation, UI sync, metadata parity, engine rebuild or public activation.


## 2026-11-29: centered private affine export verified; same-session scale deposition gate

[Accepted candidate Chrome #46262754749](https://github.com/temesotejam/layer-workbench/actions/runs/46262754749) passed PR #330, merged as 94cd0b783e76df5cb1953f6bc49e65774b76d9ae. The rotated distinct-resource fixture matches 24/24 independently extracted oriented Core facets for baseline, translation, centered world-Z rotation, local XY scale and exact matrix restore. Original facets mismatch for each nonzero edit and match after restore; dirty strict preservation remains refused, sibling manifest unchanged. This is geometry/export evidence, not direct slicing for these affine changes.

Extend the prior direct same-session synthetic two-cube slice gate: after the +30 mm X translation, replace the private matrix with the original matrix's local X column halved, leaving its center fixed. Independently predict target X=155..165 mm instead of 150..170 mm, Y=90..110 mm unchanged. Measure full positive-E planar G1 strokes within the broad original ROI, excluding first-layer and extreme Z bands; require aggregate XY bounds within 1 mm of each expected edge and both edges on at least three occupied layers, including the unedited sibling. The existing translation and restore gates remain; require restored region/layer and width evidence equal to baseline. Pinned upstream Model.cpp ModelVolume::center_geometry_after_creation uses the local bounding-box center; prior accepted export provides independent centered-pivot evidence. Actual same-session scale deposition CI pending. No external STL flattening, setObjects, public activation, engine rebuild, persistent Model mutation, native full-profile G-code parity or print approval.


## 2026-11-30: same-session scale deposition verified; centered rotation gate

[Accepted candidate Chrome #46278451770](https://github.com/temesotejam/layer-workbench/actions/runs/46278451770) passed PR #331, merged as baf292e480f741cc18909749a8f08cc97b185460. The actual positive-E planar interior-layer bounds for the target changed from X=150.225..169.775 to 155.225..164.775 mm, Y=90.225..109.775 unchanged. All 93 occupied interior layers met the four-edge gate before/after scale and after restore; sibling bounds and layer counts unchanged. No desktop or print parity.

Extend the same private candidate diagnostic by rotating the already half-scaled rectangle +90 degrees about its center (pre-multiply the 3x3 block, retain XYZ translation). Independent predicted footprint X=150..170 and Y=95..105 mm; a square alone cannot witness this rotation by bounds. Keep the full original ROI, four-edge multi-layer gates, sibling deposition equality, vertical coverage and exact restored evidence. Mock negative control deliberately returns the stale pre-rotation rectangle. Upstream pinned Model.cpp center_geometry_after_creation uses mesh bounding-box center; prior accepted affine export supports the pivot hypothesis. Actual direct rotation CI pending. No public activation, new WASM build, persistent Model mutation, full desktop-project parity or print approval.


## 2026-11-30: verified centered rotation deposition; viewer-origin pivot bridge gate

[Accepted candidate Chrome #46280058029](https://github.com/temesotejam/layer-workbench/actions/runs/46280058029) passed PR #332, merged as 5483ae9812e6ed8265f7946a46fa9722265fe3f5. The half-scaled target's deposited bounds changed from X=155.225..164.775, Y=90.225..109.775 to X=150.225..169.775, Y=95.225..104.775 mm on +90 degree rotation. All 93 interior layers matched each stage, sibling unchanged, exact original bounds restored. Synthetic profile, no desktop or print parity.

Before connecting Prepare edits to native state, test the distinct-resource reversed-order fixture's viewer-origin versus native-center pivot. The synthetic column-major viewer baseline uses independent source build transforms and the Prepare -128 mm XY root translation; require the existing two-build common-offset bounds-center audit. Convert a world-Z +90 degree viewer-anchor rotation using the new linear block and delta of t+A*c with c=(10,10,10), cancelling the fixed frame offset. Compare actual native best-effort exported and converted facets to independent Python source facets rotated about (90,90,0); require wrong fixed-native-center pivot to mismatch and exact restore to match. Pinned upstream Model.cpp center_geometry_after_creation supports the hypothesis. This is a test-only bridge math gate, not live Three.js editing, UI synchronization, persistent Model mutation or full 3MF preservation. No engine build or public activation. CI pending.


## 2026-11-30: verified viewer-origin rotation; reusable guarded bridge

[Accepted candidate Chrome #46285658966](https://github.com/temesotejam/layer-workbench/actions/runs/46285658966) passed main 567d0dac78c35af10587c6a2a467657ae9c1f91c after PR #333. The viewer-origin edit matched 24/24 independent facets; fixed-native-center negative control mismatched; original restored, sibling unchanged and strict dirty preservation rejected. Extract the math into a pure development-only helper; require finite bounded affine matrices, positive determinant, orthogonal columns, verified baseline linear block and explicit fixed frame offset within 0.05 mm, and valid local bounds. Reject malformed inputs, wrong pair/offset, shear and reflection. The caller still owns independent instance identity and source geometry verification. Add independent numeric unit tests and replace inline math in the existing real WASM fixture without changing its oracle or gates. CI pending; no live Prepare sync, production activation, new engine build, desktop equivalence or print approval. Source: pinned ModelVolume::center_geometry_after_creation.


## 2026-11-30: fixed-frame candidates from the actual Prepare viewport

[Accepted candidate Chrome #46293748056](https://github.com/temesotejam/layer-workbench/actions/runs/46293748056) and [Pages #46293748050](https://github.com/temesotejam/layer-workbench/actions/runs/46293748050) passed main 477b1d517925368a4102fbbc609e5a57382a5090 after PR #334. Connect the guarded centered bridge to the existing read-only Prepare inspector using actual direct-build Three.js world matrices and local mesh bounds, independently known +128 mm XY bed offset, original build count and consistent/separable flattened facets. Require exactly one candidate edge per build and distinct native indices; fail closed on ambiguous or missing matches, never infer offset or order. Report aggregate candidate count only; no stable mesh-ID mapping, session retention, native mutation, export, printing or production activation. Real reversed distinct-resource fixture and edited/deleted negative gates plus mock and pure helper tests added. CI pending. Upstream basis: pinned ModelVolume::center_geometry_after_creation uses local mesh bounding-box center.


## 2026-11-30: verified Prepare candidate audit; private same-session ID gate

[Isolated Chrome #46297629332](https://github.com/temesotejam/layer-workbench/actions/runs/46297629332), [archive audit #46297629367](https://github.com/temesotejam/layer-workbench/actions/runs/46297629367) and [accepted candidate #46297629405](https://github.com/temesotejam/layer-workbench/actions/runs/46297629405) passed PR #335, merged as 6c1a06d0426e82b9d78354f9c231ac6541be32be. Real Prepare reversed distinct-resource fixture reported unique-candidates (2 matched instances), 24 world triangles, unchanged viewport, and no slicing enabled.

The development-only resolver now binds fixed-frame candidates to instance IDs from one live manifest snapshot, requiring API 0.7.0, one plate, unique valid IDs, valid references and affine matrices. Test repeated linear transforms with separated positions, reversed instance/build order, missing/duplicate IDs, broken references, wrong frame and ambiguous placement; the inspector remains aggregate-only. Use the resolver in the accepted private-edit browser fixture before any mutation, cross-check against the independent unique linear target and preserve the existing independent 24-facet, sibling, strict-preservation and restoration gates. No IDs are logged or retained across sessions. The caller must still verify geometry and session freshness; this is not per-mesh identity, live UI editing or desktop parity. Upstream pinned ModelVolume::center_geometry_after_creation and private edit ABI instanceId/matrix contract rechecked. CI pending; no engine rebuild or public activation.


## 2026-11-30: actual Prepare numeric translation matrix acceptance gate

[Accepted candidate Chrome #46301634236](https://github.com/temesotejam/layer-workbench/actions/runs/46301634236), [legacy Chrome #46301634256](https://github.com/temesotejam/layer-workbench/actions/runs/46301634256) and [archive audit #46301634331](https://github.com/temesotejam/layer-workbench/actions/runs/46301634331) passed PR #336, merged as b88121b96200f3da102a5100d3382803d9f64d86. Actual private ID-selected edits matched 24 independent source facets, sibling manifest remained unchanged and strict dirty preservation was refused.

In the existing accepted-candidate test, import the same independently authored reversed distinct-resource fixture in the real isolated Prepare page, select build 2 and change its X input from 90 to 120 mm. Capture its actual Three.js world matrix before/after via the existing opt-in localhost audit, require unchanged sibling and exact translation-only delta, then relay these synthetic fixture matrices via the CI harness to the separate engine probe's private session. Require independent Core baseline matrices, same-session candidate ID resolution, guarded centered bridge, full independent 24-facet export oracle, stale geometry mismatch, sibling manifest and dirty strict preservation guards. Pinned upstream ModelVolume::center_geometry_after_creation supports the center hypothesis. CI pending. This is a harness-level link, not live Prepare/native UI sync or persistent Model mutation; no public activation, source-archive write, 3MF slicing enablement, new engine build, desktop parity or physical print approval.


## 2026-11-30: verified actual Prepare translation; actual numeric rotation and reverse edit

[Accepted candidate Chrome #46311165115](https://github.com/temesotejam/layer-workbench/actions/runs/46311165115), [Prepare smoke #46311165216](https://github.com/temesotejam/layer-workbench/actions/runs/46311165216) and [static validation #46311165121](https://github.com/temesotejam/layer-workbench/actions/runs/46311165121) passed PR #337, squash-merged as 89d816a1ab78ddb175aea0e988e8f1d2db672136. The actual X input edit produced a +30 mm world translation, the private session geometry matched 24/24 independent source facets, stale geometry mismatched, sibling manifest unchanged and dirty strict preservation refused.

Extend the same opt-in isolated Prepare fixture by reversing X to 90 mm, changing its actual Z rotation input from 30 to 120 degrees, and reversing the angle to 30 degrees. Check the full actual matrices against independent +90 degree world-Z rotation about the original build anchor; require sibling unchanged and baseline restored. Relay the captured rotation to the existing private same-session bridge rather than synthesizing the edited matrix. Keep the independent Core facets oracle, wrong-pivot negative control, strict dirty preservation refusal, unchanged sibling and exact original-matrix restoration. Also bridge the actual reverse numeric edit from a fresh manifest read of the accepted rotation and check that the original native matrix and facets are recovered. Pinned upstream Model.cpp ModelVolume::center_geometry_after_creation was rechecked, as was the Prepare numeric change handler. CI pending. This remains harness-only, not automatic UI sync, Undo button testing, native desktop G-code parity, persistent Model mutation, production activation or physical print approval. No engine rebuild.


## 2026-11-30: verified actual Prepare rotation and reverse edit; local scale history gate

[Accepted candidate Chrome #46316397961](https://github.com/temesotejam/layer-workbench/actions/runs/46316397961) passed PR #338, merged as 4e067e8f9f9e740ebb5e2a0122b3162b2680b80d. Actual Prepare Z rotation 30→120→30 matched 24/24 independent source facets after rotation and restoration; wrong fixed-native-center pivot mismatched; sibling manifest unchanged and strict dirty preservation rejected.

Extend the isolated test harness with actual Prepare local X scale 1.5→0.75, Undo, Redo and final Undo button clicks. Require independent Three.js matrix expectations, unchanged sibling, same-session native bridge from each current manifest, independent source facets scaled around the build origin, wrong native-center scale pivot negative control, exact matrix restoration within tolerance and strict dirty preservation refusal. Pinned upstream ModelVolume::center_geometry_after_creation and existing viewer transform/history handlers rechecked. Actual CI pending. No automatic UI synchronization, production activation, new engine build, metadata/desktop parity or print approval.


## 2026-11-30: verified actual Prepare scale history; guarded private session relay

[Accepted candidate Chrome #46322051887](https://github.com/temesotejam/layer-workbench/actions/runs/46322051887) passed PR #339, squash-merged as aa83ba5958b2e31438f33cd757271d088f2e7e0e. Real Prepare local X scale and Undo/Redo/Undo matched all 24 independent source facets at every step, with the wrong-pivot negative control and strict dirty preservation refusal intact.

Extract a reusable development-only private relay. Bind stable build keys to a single verified manifest; retain the last accepted viewer matrices and full native manifest, read back the whole manifest before and after each edit, skip exact no-ops, reject stale state, changed build order/count and multiple simultaneous edits, and invalidate after any failed edit/readback (caller must discard session, not retry). Concurrent requests are refused while busy. The caller still owns independent original geometry, bounds, stable build identity, session exclusivity and disposal. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. Add mock safety tests and use the relay for the existing real Prepare scale/Undo/Redo fixture; explicitly exercise a stale native edit negative control, retaining all independent geometry and preservation gates. CI pending. This remains harness-only, not live UI sync, atomic multi-object editing, persistent Model mutation, full 3MF preservation, engine rebuild, public activation, desktop equivalence or print approval.

## 2026-11-30: guarded relay verified; private session ownership and geometry readback gate

[Accepted candidate Chrome #46327440073](https://github.com/temesotejam/layer-workbench/actions/runs/46327440073), [archive audit #46327440090](https://github.com/temesotejam/layer-workbench/actions/runs/46327440090) and [isolated Chrome #46327440102](https://github.com/temesotejam/layer-workbench/actions/runs/46327440102) passed PR #340, squash-merged as 1f344e1bce1b73e0945aa0907fe5ddc4a6fb0806. The real history fixture retained all independent 24-facet and stale-native-state guards.

Add a development-only session owner requiring explicit `private3mfEdit=1` on cross-origin isolated localhost. Preflight the original bounded ZIP, require independent original flattened/separable viewer facets and fixed +128 mm XY centered mapping, allocate and retain the private native session, use the existing guarded relay and private affine C ABI, and compare the actual best-effort export converted to STL against the independent expected facets for each changed state. Return only aggregate counts and a changed flag; no handles, IDs, exports or G-code leave the owner. Refuse concurrent operations, dispose on any rejected sync, and make close idempotent. The existing fixture exercises actual Prepare translation/restoration matrices and a stale independent geometry negative control, with no production UI wiring. Pinned upstream ModelVolume::center_geometry_after_creation and existing private ABI rechecked. CI pending. This is bounded synthetic geometry evidence, not metadata parity, full desktop 3MF preservation, native persistent Model mutation, public WASM activation or physical print approval; no engine rebuild.


## 2026-11-30: verified owned private session; application-owned manual snapshot controls

[Accepted candidate Chrome #46334943972](https://github.com/temesotejam/layer-workbench/actions/runs/46334943972), [isolated Chrome #46334943771](https://github.com/temesotejam/layer-workbench/actions/runs/46334943771), and [archive audit #46334943768](https://github.com/temesotejam/layer-workbench/actions/runs/46334943768) passed PR #341, squash-merged as ffe35a387e35b6185e2dec0a7551bb2462ec41bf. The session owner verified actual Prepare translation/restoration against independent 24-facet source geometry and rejected a stale witness, disposing the session.

Add explicit manual open/verify/close controls only on isolated localhost with both engineLab=1 and private3mfEdit=1. The app owns the private session, collects current viewer matrices and bounded facets, requires one unchanged direct-build archive topology and fixed root frame, compares snapshots before/after asynchronous verification and closes on failure. No automatic synchronization or stale-snapshot claim, no native IDs/export/G-code exposure, no public activation or engine rebuild. Actual candidate Chrome acceptance is pending; test visible controls with move, Undo, no-op, topology rejection and ordinary lab absence. Full 3MF preservation and desktop parity remain unverified.


## 2026-11-30: verified application-owned manual session; explicit committed-edit opt-in

[Accepted candidate Chrome #46337625724](https://github.com/temesotejam/layer-workbench/actions/runs/46337625724), [isolated Chrome #46337625792](https://github.com/temesotejam/layer-workbench/actions/runs/46337625792) and [archive audit #46337625741](https://github.com/temesotejam/layer-workbench/actions/runs/46337625741) passed PR #342, squash-merged as 8740e0850a937eb1008eeed1add1b8117fc5891c. The actual Prepare controls verified move, Undo, no-op and topology rejection, all with the existing 24-facet geometry gate.

Add a separate unchecked-by-default checkbox inside the existing isolated localhost private diagnostic only. The viewer emits a commit event after a recorded 3MF transform or history restoration, not during drag updates. The active private owner verifies committed snapshots automatically when explicitly enabled; conflicts while busy and changed topology invalidate the session, and closing clears the opt-in. Manual verification remains available. Actual browser acceptance adds committed numeric scale and Undo/Redo/Undo without pressing the verify button, a final no-op readback and automatic topology rejection; completed drag event wiring is not separately exercised. Pinned upstream ModelVolume::center_geometry_after_creation and existing private session contract rechecked. CI pending. No engine rebuild, save, slicing, live drag synchronization, public activation, full desktop equivalence or print approval.


## 2026-11-30: accepted automatic committed edit verification; synthetic owned-session reslice gate

[Accepted real Chrome #46345669737](https://github.com/temesotejam/layer-workbench/actions/runs/46345669737), [isolated Chrome #46345669765](https://github.com/temesotejam/layer-workbench/actions/runs/46345669765), [Prepare smoke #46345669761](https://github.com/temesotejam/layer-workbench/actions/runs/46345669761), [static #46345669746](https://github.com/temesotejam/layer-workbench/actions/runs/46345669746) and [archive audit #46345669732](https://github.com/temesotejam/layer-workbench/actions/runs/46345669732) passed PR #343, squash-merged as ec62bd21501d4f93e2b34d50da7ec19474e9e0df. The real Prepare test verified automatic committed scale/Undo/Redo/Undo and topology rejection; completed drag and concurrent commit timing remain untested.

Extract bounded selected-plate synthetic slicing from the proven same-session harness, require one G-code asset and unchanged native manifest, and add a separate opt-in synthetic owner reslice path only in engine-probe.html (not Prepare). Apply the generic synthetic profile once before the relay, keep the same owner/session and exclusive guard, refuse dirty snapshot slicing and discard on failure, return only aggregate extrusion region evidence. The independent two-cube fixture verifies initial, +30 mm, and restored deposition plus dirty/closed-session rejection. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. Real Chrome CI pending. This is not a general 3MF profile gate, automatic Prepare slicing, metadata preservation, persistent native Model mutation, desktop G-code parity or print approval. No engine rebuild or public activation.


## 2026-11-30: accepted owned synthetic reslice; exact-fixture Prepare gate

[Accepted candidate #46351246282](https://github.com/temesotejam/layer-workbench/actions/runs/46351246282), [isolated Chrome #46351246292](https://github.com/temesotejam/layer-workbench/actions/runs/46351246292) and [archive audit #46351246258](https://github.com/temesotejam/layer-workbench/actions/runs/46351246258) passed PR #344, squash-merged as 1a040ce7ca61364e6a2f6989643315915d677b1e. Same-session moved/restored deposition and dirty/closed refusal passed.

Add a reproducible STORED ZIP fixture and require its exact SHA-256 before native import on the synthetic path, rather than relying on entry/facet counts alone. Only baseline and +30 mm X target poses may be sliced. Add a separate explicit private3mfSlice=1 Prepare button under the existing isolated localhost edit gate; refuse dirty or conflicting snapshots and display aggregate evidence only. Ordinary edit mode remains non-slicing. Actual Chrome test covers exact archive versus same-content non-allowlisted archive, real UI baseline/move/Undo, restored evidence, dirty refusal and no G-code download. Upstream pinned ModelVolume::center_geometry_after_creation rechecked. CI pending. No arbitrary 3MF slicing, profile equivalence, public activation, engine rebuild, save or print approval.

## 2026-11-30: accepted exact-fixture Prepare reslice; bounded local preview

[Accepted candidate #46356508174](https://github.com/temesotejam/layer-workbench/actions/runs/46356508174), [archive audit #46356508127](https://github.com/temesotejam/layer-workbench/actions/runs/46356508127), [native CLI #46356508134](https://github.com/temesotejam/layer-workbench/actions/runs/46356508134), [Prepare smoke #46356508213](https://github.com/temesotejam/layer-workbench/actions/runs/46356508213) and [isolated Chrome #46356508159](https://github.com/temesotejam/layer-workbench/actions/runs/46356508159) passed PR #345, squash-merged as 5f4e7a06af22020d09a35bf075bf9ceee4fa5866. Actual UI baseline/+30mm/Undo deposition and dirty refusal passed.

Reuse the existing local bounded parser and 2D/3D line renderers for the exact stored fixture only. The existing three explicit isolation gates, archive hash, pose restrictions and selected-plate manifest guard remain unchanged. Return parsed data only on the explicit preview request; raw G-code never leaves the diagnostic owner. Clear prior download links at session open and clear preview on committed edits, topology change, manual verification, reslice start, failure or close. UI status and CI artifacts retain aggregate evidence only. Test actual rendered segment counts, linked layer selection, invalidation after move/Undo, dirty refusal and absent download link. No arbitrary archive support, production activation, engine rebuild, full native Preview parity or print approval. CI pending.


## 2026-11-30: accepted bounded Preview; anchored scale reslice and pose-specific deposition gate

[Accepted candidate #46364143812](https://github.com/temesotejam/layer-workbench/actions/runs/46364143812), [isolated Chrome #46364143884](https://github.com/temesotejam/layer-workbench/actions/runs/46364143884), [preview geometry #46364143802](https://github.com/temesotejam/layer-workbench/actions/runs/46364143802) and [archive audit #46364143718](https://github.com/temesotejam/layer-workbench/actions/runs/46364143718) passed PR #346, squash-merged as 257e677f391bf84f5de7660821a871215b0cbed0. The actual Prepare fixture displayed both line previews, linked layer selection, cleared stale previews and refused dirty slicing without G-code export.

Expand only the exact stored archive's second build to the independently known local-X half-scale pose at the Core anchor (150,90,0). For all three approved poses, require independently expected XY edge coverage on multiple interior Z layers and no paths in the other disjoint target region before exposing a parsed Preview. Reject stale full-width output and the wrong native-centered half-scale in mock tests. Actual Prepare scale/Undo tests require X=150..160, unchanged sibling and restored deposition, with existing shape/readback, hash, dirty and isolation guards intact. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. CI pending. No arbitrary archive/profile support, arbitrary transform slicing, engine rebuild, public activation, native desktop equivalence or print approval.


## 2026-11-30: accepted anchored half-X reslice; full parsed interior footprint containment

[Accepted candidate #46368459622](https://github.com/temesotejam/layer-workbench/actions/runs/46368459622), [archive audit #46368459623](https://github.com/temesotejam/layer-workbench/actions/runs/46368459623) and [isolated Chrome #46368459671](https://github.com/temesotejam/layer-workbench/actions/runs/46368459671) passed PR #347, squash-merged as 54fa3cf8fe39eee74cb7b8bf63d2bccba1350226. Actual Prepare half-X scale and Undo deposition, linked 2D/3D Preview and dirty refusal passed.

The positive edge/coverage witnesses could still admit unrelated parsed extrusion outside both expected regions. For the existing exact hash and pose gate only, require every parsed planar positive-deposition segment on interior layers 1..19.5 mm to have both endpoints within the SAME independently known footprint (1 mm tolerance); this rejects cross-footprint bridges, stray third footprints and stale extra scaled-edge deposition. Add four negative and two positive mock controls and assert zero unexpected segments for actual Prepare baseline, moved, restored and scaled output. Travel, first/top layers, nonplanar motions and unparsed commands are not certified by this check. No arbitrary model/profile support, no native desktop parity, no public activation, no raw G-code output, no engine rebuild and no physical print approval. CI pending.


## 2026-11-30: accepted interior containment; composed anchored scale/rotation gate

[Accepted real candidate #46377510842](https://github.com/temesotejam/layer-workbench/actions/runs/46377510842) passed PR #348, squash-merged as 5ae47d054cb7b452a152a16c09f93e27c433812b. The bounded planar interior gate checks full segments against either independent footprint, rejects stray deposition and retains existing positive edge witnesses.

Add exactly one composed pose to the stored-fixture allowlist: local half-X, Core anchor (170,90,0), world Z +90 degrees. Independent expected footprint is X=150..170, Y=90..100. Preserve the 1 mm tolerance, shape readback, containment, unchanged sibling, isolation and no-export gates. Five mock controls exercise the rotated rectangle and stale/wrong-pivot/wrong-anchor output; real Prepare numeric edits and two Undo operations must recover the previous half-X deposition, then the baseline. Pinned upstream ModelVolume::center_geometry_after_creation rechecked; no native ABI change or engine rebuild. CI pending. Not arbitrary 3MF or arbitrary affine slicing, full G-code validation, native desktop parity or physical print approval.


## 2026-11-30: accepted composed quarter-turn; shared source-corner footprint oracle

[Accepted candidate #46384910687](https://github.com/temesotejam/layer-workbench/actions/runs/46384910687), [archive audit #46384910701](https://github.com/temesotejam/layer-workbench/actions/runs/46384910701) and [isolated Chrome #46384910668](https://github.com/temesotejam/layer-workbench/actions/runs/46384910668) passed PR #349, squash-merged as 2b46d8513237e0c483419307beaa929a9918f8c4.

Centralize the explicit canonical pose allowlist and calculate XY expectations from all eight independent 20 mm source-cube corners (stored fixture generator), not from the native output. Preserve the fixed +128 mm frame, exact archive hash, unchanged sibling, bounded interior containment and no-export gates. Add one approved moved half-X pose at (180,90,0), independently expected X=180..190, Y=90..110. Mock controls cover old poses, invalid admission and stale/wrong-pivot output; real Prepare move/Undo must retain the same sibling and restore the previous half-scale deposition. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. CI pending. This is a restricted exact-fixture refactor, not arbitrary 3MF or arbitrary affine slicing, full profile equivalence, public activation or physical print approval. No engine rebuild.


## 2026-11-30: accepted source-corner oracle; oblique convex footprint

[Accepted candidate #46393165926](https://github.com/temesotejam/layer-workbench/actions/runs/46393165926), [isolated Chrome #46393165783](https://github.com/temesotejam/layer-workbench/actions/runs/46393165783) and [archive audit #46393165994](https://github.com/temesotejam/layer-workbench/actions/runs/46393165994) passed PR #350, squash-merged as 31ec71ec9979b889507b8774ae5f2ec896646c56.

Use the transformed CCW source-corner polygon for full-segment interior containment instead of accepting its entire axis-aligned bounding box. Keep independent bounds/edge witnesses, 1 mm perpendicular tolerance, exact archive hash and existing isolation/no-export gates. Add one explicit half-XY +30 degree pose anchored at (160,90,0), expected bounds X=155..168.660254, Y=90..103.660254. Unit controls include a correct rotated outline, a false axis-aligned outline with the same AABB, and stray corner deposition. Real Prepare test covers actual numeric edit, reslice and three Undo operations. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. CI pending; no arbitrary affine/mesh support, full 3MF preservation, native G-code equivalence, engine rebuild, public activation or print approval.


## 2026-11-30: accepted oblique polygon; anchored half-Z deposition gate

[Accepted candidate #46406626433](https://github.com/temesotejam/layer-workbench/actions/runs/46406626433), [isolated Chrome #46406626337](https://github.com/temesotejam/layer-workbench/actions/runs/46406626337) and [archive audit #46406626347](https://github.com/temesotejam/layer-workbench/actions/runs/46406626347) passed PR #351, squash-merged as 64ac048333845520446a1c3a31cbf2bbcf72bf81.

Add exactly one allowed Z-only half-scale pose at the unchanged Core anchor. Its independent source-corner Z range is 0..10 mm versus the unchanged sibling's 0..20 mm. Keep XY witnesses, check full parsed planar positive-deposition segments from Z=1 upward (including above the prior 19.5 mm interior ceiling), require low and upper layer witnesses for both objects and reject stale upper paths. Mock controls include stale full height, shortened sibling, raised target, missing upper witness, stray upper extrusion and travel. Actual Prepare numeric Z scale, reslice and Undo test added; CI pending. Pinned upstream ModelVolume::center_geometry_after_creation rechecked. Only the exact archive, explicit isolated localhost diagnostic, generic synthetic profile and approved pose are admitted. This is not arbitrary Z/mesh slicing, a complete G-code interpreter, native parity or physical print approval. No engine rebuild, raw G-code export or public activation.


## 2026-11-30: accepted half-Z; interior layer continuity witness

[Accepted candidate #46418627257](https://github.com/temesotejam/layer-workbench/actions/runs/46418627257), [archive audit #46418627277](https://github.com/temesotejam/layer-workbench/actions/runs/46418627277) and [isolated Chrome #46418627302](https://github.com/temesotejam/layer-workbench/actions/runs/46418627302) passed PR #352, squash-merged as 1c4ef34e0c98be5826b22833fcfcda32feb28ff2.

For the exact half-Z pose only, endpoint witnesses could admit missing interior layers. Sort occupied parsed planar deposition levels separately for each cube and reject any adjacent gap exceeding the fixed 0.2 mm synthetic layer height plus 0.002 mm parser tolerance. Record the maximum gap; retain the previous low/upper witness and footprint gates. Dense independent mock controls cover a missing layer in either cube, sparse endpoint witnesses and the existing height/travel controls. Real Prepare acceptance checks maximum gap for both cubes. Pinned upstream PrintConfig.cpp defines layer_height as a scalar in mm. CI pending. Not an assertion of every path or physical print safety, no wider pose admission, no profile parity, engine rebuild or public activation.


## 2026-11-30: accepted half-Z layer continuity; bounded XY translation family

[Accepted candidate #46425096144](https://github.com/temesotejam/layer-workbench/actions/runs/46425096144) passed PR #353, squash-merged as dc9d41cdf37586f1ed708c54aea18e6651ae8988. The exact half-Z fixture now rejects interior layer gaps larger than 0.202 mm.

Replace the fixed translation-only pose enumeration with a bounded integer XY translation family of the exact stored second cube (X=135..215, Y=30..215 mm, unchanged identity linear transform and Z=0). The unchanged sibling is separated in X; retain bed margin, hash, independent facet/readback, isolation and no-export gates. Named existing poses retain their prior checks. New poses require dynamically derived XY edge witnesses, polygon containment and per-object continuous-height witnesses; historical fixed ROI counters are marked non-applicable for them. Independent mock and actual Prepare (165,125) translation and Undo tests added. CI pending; no arbitrary archive, general affine editing, engine rebuild, native desktop parity, public activation or print approval. Pinned upstream ModelVolume::center_geometry_after_creation rechecked.

 
## 2026-11-30: accepted bounded XY translation; composed half-X family

[Accepted candidate #46431874400](https://github.com/temesotejam/layer-workbench/actions/runs/46431874400), [isolated Chrome #46431874305](https://github.com/temesotejam/layer-workbench/actions/runs/46431874305) and [archive audit #46431875605](https://github.com/temesotejam/layer-workbench/actions/runs/46431875605) passed PR #354, squash-merged as 13edac0f60dc8c250f3d4430af6b934bb9709120.

Admit the same bounded integer XY anchor family for exactly local X=0.5, Y=Z=1 and identity rotation, preserving canonical names at existing anchors, exact stored archive, unchanged sibling, independent world-facet readback and isolation/no-export restrictions. The dynamic footprint, polygon and continuous-height gates are shared with unit-scale translations. Independent mock controls and actual Prepare (165,125) + half-X reslice and Undo require the new 10x20 mm footprint and the restored full-width translated evidence. Pinned upstream Model.cpp centering and Geometry.cpp scaling semantics and LICENSE.txt rechecked. CI pending; not arbitrary affine/3MF, full native profile or G-code parity, public WASM, printing, or engine rebuild.


## 2026-12-01: accepted translated half-X; bounded independent positive XYZ scale family

[Accepted candidate #46443490097](https://github.com/temesotejam/layer-workbench/actions/runs/46443490097), [isolated Chrome #46443489938](https://github.com/temesotejam/layer-workbench/actions/runs/46443489938) and [archive audit #46443489908](https://github.com/temesotejam/layer-workbench/actions/runs/46443489908) passed PR #355, squash-merged as 3ddb352b29f602907d097c58465966ab43234d8b.

Generalize the same exact stored fixture at integer XY anchors to independently chosen positive diagonal X/Y/Z scale factors 0.5, 0.75, 1, or 1.25, represented by integer quarter-units. Keep existing canonical labels, fixed sibling, bed margins (maximum endpoint 240 mm on the 256 mm synthetic bed), hash, private geometry readback, dynamic polygon, continuous layer, isolation and no-export gates. Reject noncanonical alias, out-of-range, fractional anchor, negative, zero, shear and non-quarter transforms. Independent mocks and real Prepare acceptance cover (165,125), 0.75/1.25/0.5 scaling (15x25x10 mm), stale dimensions, missing layer and Undo. Upstream pinned Geometry.cpp positive scaling semantics and AGPL-3.0 rechecked. CI pending; not general 3MF/rotation, full effective profile equivalence, native G-code parity, production WASM activation or print approval. No engine rebuild.


## 2026-12-01: accepted independent axis scales; bounded Z rotation with nonuniform scales

[Accepted candidate #46452254105](https://github.com/temesotejam/layer-workbench/actions/runs/46452254105), [isolated Chrome #46452253639](https://github.com/temesotejam/layer-workbench/actions/runs/46452253639) and [archive audit #46452253612](https://github.com/temesotejam/layer-workbench/actions/runs/46452253612) passed PR #356, squash-merged as 651ed58ba06d8d9ceacbe829660f21a1d448ffdd.

Extend the exact stored fixture only to integer XY anchors, positive independent quarter-unit scales, and Z-axis rotations in 30-degree steps (Rz * S). Check all four rotated XY corners against X=125..240 and Y=15..240 mm, preserving sibling separation and bed margins, canonical old labels, exact archive hash, independent geometry readback, polygon, height continuity, localhost opt-in and no-export gates. Reject off-grid angles, negative scales, shear, tilt, unsafe corners and aliases. Independent mock controls and real Prepare acceptance add a +30 degree rotation of the 15x25x10 mm target at (165,125), with independently expected bounds X=152.5..177.990381, Y=125..154.150635 and Undo back to the nonuniform unrotated state. Pinned upstream Geometry.cpp explicitly composes translation * rotation * scale * mirror; AGPL-3.0 LICENSE.txt rechecked. CI pending. Not arbitrary 3MF, full effective profile or native G-code parity, public WASM activation, or print approval. No engine rebuild.


## 2026-12-01: accepted bounded Z rotation; independent convex upright-prism oracle

[Accepted candidate #46462785301](https://github.com/temesotejam/layer-workbench/actions/runs/46462785301), [isolated Chrome #46462785283](https://github.com/temesotejam/layer-workbench/actions/runs/46462785283) and [archive audit #46462785366](https://github.com/temesotejam/layer-workbench/actions/runs/46462785366) passed PR #357, squash-merged as 56c6ce7de7b11212bf713145dfcdaf2300c52589.

Separate the expected geometry calculation from the hard-coded cube dimensions: a pure oracle projects an independently specified strictly convex CCW right-prism polygon and local Z interval through a positive upright orthogonal-scale affine transform and explicit frame offset. It rejects self-intersection, concavity, collinearity, duplicate/nonfinite vertices, reflection, shear, tilt and invalid bounds. Existing exact-fixture polygon, XY and Z witnesses now use the shared oracle without changing the hash, admitted poses, layer criteria, or no-export restrictions. Independent non-cube triangle and rectangular-prism unit controls exercise nonzero local origins, unequal dimensions and rotated nonuniform scale; no new archive admission. Pinned upstream Geometry.cpp uses rotation * scale; AGPL-3.0 LICENSE.txt rechecked. CI pending. Next: independently generated non-cube Core archive and proof of source shape/instance association. No arbitrary 3MF, native parity, engine rebuild, public activation or print approval.


## 2026-12-01: accepted upright-prism oracle; independent non-cube Core edit witness

[Accepted candidate #46482858205](https://github.com/temesotejam/layer-workbench/actions/runs/46482858205) passed PR #358, squash-merged as b7ed70c5860f3e646d11f844cc94a1a722f969b6.

Add a separate stored Core fixture with a positively wound triangular prism (8 facets, nonzero local XY origin) and cube (12 facets). Its build order is right then left, opposite placement order. The Python source-facet witness and independent prism oracle agree on the initial bounds. The existing isolated Chrome private session owner must verify the full 20-facet geometry before edit, map both centered instances without assuming manifest order, translate the prism +25/+15 mm, preserve the cube and restore the original world facets. Assert rejection from the exact-cube reslice gate. This is a test-harness edit/readback only; no non-cube slicing, public activation, arbitrary 3MF preservation, or print approval. Pinned upstream Model.cpp bounding-box centering and AGPL-3.0 LICENSE.txt rechecked. CI pending; no engine rebuild.


## 2026-12-01: accepted non-cube edit readback; test-only same-session prism reslice

[Accepted candidate #46489108070](https://github.com/temesotejam/layer-workbench/actions/runs/46489108070) passed PR #359, squash-merged as bd427d868342b9b73d645cc794f71559586cf592.

Extend the isolated candidate acceptance harness, not the owner/UI admission gate, to slice the independent triangle-prism/cube Core fixture before and after a private +25/+15 mm prism translation and after restoration in one session. Verify each exported/reimported world-facet witness against independent source geometry and require parsed planar interior deposition inside the corresponding disjoint convex polygon, with per-object height bounds and maximum 0.202 mm layer gap. Use only the synthetic test profile; retain no raw G-code or project export in this witness, report aggregate evidence and printApproved=false. The existing non-cube owner reslice rejection remains an explicit regression. Pinned upstream Model.cpp centering and AGPL-3.0 LICENSE.txt rechecked. CI pending; no arbitrary 3MF, production activation, desktop profile or G-code equivalence, engine rebuild or print approval.


## 2026-12-01: accepted private prism reslice; oblique nonuniform prism affine witness

[Accepted candidate #46500532610](https://github.com/temesotejam/layer-workbench/actions/runs/46500532610) passed PR #360, squash-merged as c514931e34aaaa55e8a289020632acbe9d938883. The real isolated Chrome log confirms prism/cube source facets and interior deposition before translation, after translation and after restoration.

Extend only that test-harness session to a disjoint anchor (195,130,0), positive local XYZ scales (1.5,1.25,0.8), and +30 degree Z rotation of the non-cube prism. Independently transform the original source facets using the authored Core translation, check all expected bounds against the upright-prism oracle, reject stale facets, require interior polygon containment and per-object height/continuity, reduced prism layer count and unchanged cube layer summary. Restore the original geometry and deposition summary. Upstream pinned Geometry.cpp composes translation * rotation * scale * mirror; AGPL-3.0 LICENSE.txt rechecked. Only aggregate evidence is recorded. CI pending; exact-cube owner/UI admission unchanged, no arbitrary 3MF, native profile or G-code parity, public activation, engine rebuild or print approval.


## 2026-12-01: accepted actual Prepare prism editing; reusable prism deposition oracle

[Accepted candidate #46520203037](https://github.com/temesotejam/layer-workbench/actions/runs/46520203037) passed PR #362, squash-merged as b7e945c40e62ad89ccf967728677b0357a853741. The actual Prepare owner opened the independent prism/cube archive, moved the prism, undid the move and checked the unchanged sibling; non-cube reslice stayed disabled.

Move the existing non-cube same-session deposition witness out of the isolated Chrome harness into the shared diagnostic module, retaining the fixed 0.2 mm layer profile, height and convex-polygon gates. Reject ambiguous attribution to more than one region rather than selecting the first. Add independent synthetic unit controls for stale translated paths, the triangle's AABB false positive, cross-object deposition, missing layers in either region, stale upper deposition and missing target. The real candidate harness calls the same oracle; CI pending. The source region and source-facet comparisons stay in the harness. No changes to the exact-cube archive/pose admission, public Pages behavior, engine build, or print approval. Pinned upstream Geometry.cpp and AGPL-3.0 LICENSE.txt rechecked. This is a preparatory diagnostic refactor, not general 3MF reslice admission.


## 2026-12-01: exact prism Prepare reslice admission (explicit localhost opt-in)

[Accepted candidate #46529846420](https://github.com/temesotejam/layer-workbench/actions/runs/46529846420) passed PR #363, squash-merged as f3d06e5afed241ee952df8e7996340c7ff69cdd1. Add a separate privatePrismSlice=1 opt-in alongside engineLab/private3mfEdit/private3mfSlice; require the exact reproducible stored prism/cube SHA-256, the independently authored 8/12 facet groups and the baseline or X=175 mm prism pose with fixed cube. Reuse the previously synchronized native geometry guard and shared interior deposition oracle; return only aggregate evidence and bounded parsed preview to the UI. The candidate Chrome test exercises baseline, numeric X edit, Undo, 2D/3D preview and invalidation, no download. Existing no-prism-opt-in rejection retained. Pinned upstream Geometry.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; no general 3MF admission, arbitrary affine, public activation, engine rebuild, native full-profile or G-code parity, or print approval.


## 2026-12-01: accepted exact prism Prepare reslice; exact oblique pose through UI

[Candidate #46539966692](https://github.com/temesotejam/layer-workbench/actions/runs/46539966692), [isolated Chrome #46539966708](https://github.com/temesotejam/layer-workbench/actions/runs/46539966708) and [archive audit #46539966581](https://github.com/temesotejam/layer-workbench/actions/runs/46539966581) passed PR #364, squash-merged as d4ea18e90e2bf69544ca9cff1a38ec794039c8d2. Admit only one additional previously independently verified prism pose: anchor (195,130,0) mm, local scale (1.5,1.25,0.8), +30 degree Z rotation. Keep original exact archive hash, independent world-facet verification, fixed sibling, opt-in and no-export gates. Add pure admission controls for invalid transforms and actual Prepare numeric edits, reslice, both previews, independent deposition comparison and six-step Undo. Pinned Geometry.cpp confirms translation * rotation * scale * mirror; AGPL-3.0 LICENSE.txt reviewed. CI pending; no arbitrary 3MF admission, public activation, engine rebuild, native parity or print approval.


## 2026-12-01: accepted oblique prism Prepare reslice; bounded integer XY translation

PR #365 passed [candidate #46551396221](https://github.com/temesotejam/layer-workbench/actions/runs/46551396221), [isolated Chrome #46551396172](https://github.com/temesotejam/layer-workbench/actions/runs/46551396172), and [archive audit #46551396122](https://github.com/temesotejam/layer-workbench/actions/runs/46551396122); squash-merged as 720e8d73034030423b9f60a225375de21c0ce941. Candidate log confirms actual Prepare oblique edit, reslice, both previews and Undo. Expand the exact stored triangular-prism fixture only to integer XY anchors X=135..215, Y=30..215 mm at identity linear transform and zero Z, with fixed cube. Independent local triangle bounds X=2..12, Y=1..7 ensure bed margin and disjoint sibling. Unit tests cover endpoints, fractional/out-of-range/raised rejection; real Prepare moves to (190,115), checks geometry/deposition, both previews and Undo. Pinned upstream Geometry.cpp transform offset and AGPL-3.0 LICENSE.txt rechecked. Existing exact hash, isolated localhost opt-ins, no-export and full geometry verification remain. CI pending; not arbitrary 3MF, public activation, engine rebuild, full profile equivalence or print approval.

## 2026-12-01: accepted bounded prism XY; independent diagonal scale admission

PR #366 passed [candidate #46559260429](https://github.com/temesotejam/layer-workbench/actions/runs/46559260429), [isolated Chrome #46559260377](https://github.com/temesotejam/layer-workbench/actions/runs/46559260377), and [archive audit #46559260365](https://github.com/temesotejam/layer-workbench/actions/runs/46559260365); squash-merged as 3feb3fec6c09b20e99371b50d30ab1c12de78ed7. The candidate log confirms real Prepare reslicing and Undo with local previews and no G-code export. Extend only the pinned triangular-prism archive to independent positive diagonal scales 0.75, 1, 1.25, 1.5 at bounded integer XY anchors and zero Z, retaining the exact oblique pose. Source triangle bounds prove conservative separation and bed margins. Add unit endpoint, invalid affine and off-grid cases and real Prepare scale (1.25,0.75,1.25) at (190,115) with 12.5 mm expected height, unchanged sibling, preview invalidation and five-step Undo. Upstream pinned Geometry.cpp composes translation * rotation * scale * mirror; AGPL-3.0 LICENSE.txt consulted. CI pending. No arbitrary 3MF, public activation, engine rebuild, full profile or native G-code parity, or print approval.


## 2026-12-01: accepted independent prism XYZ scale; bounded Z rotation

PR #367 passed [candidate #46565919981](https://github.com/temesotejam/layer-workbench/actions/runs/46565919981), [isolated Chrome #46565919902](https://github.com/temesotejam/layer-workbench/actions/runs/46565919902), and [archive audit #46565919910](https://github.com/temesotejam/layer-workbench/actions/runs/46565919910); squash-merged as ef71808ab2294d7d807f715d70012beb71228620. The candidate log confirms real Prepare diagonal scale, height, unchanged sibling and Undo. Extend the pinned prism archive to 30-degree Z rotation steps with the existing bounded integer XY anchors and positive quarter-unit scales, rejecting projected triangle bounds outside X=125..240 and Y=15..240 mm. Retain the exact historical oblique pose. Unit tests exercise all nonzero steps, independent bounds, invalid rotation/shear and margin violations; actual Prepare test adds +90 degrees at (190,115) with scales (1.25,0.75,1.25), reslice, previews and Undo. Pinned upstream Geometry.cpp confirms translation * rotation * scale * mirror; AGPL-3.0 LICENSE.txt rechecked. CI pending. No general 3MF, production activation, engine rebuild, full-profile equivalence, G-code parity or print approval.


## 2026-12-01: accepted bounded prism Z rotation; source-derived upright prism oracle

PR #368 passed [candidate #46571398535](https://github.com/temesotejam/layer-workbench/actions/runs/46571398535), [isolated Chrome #46571398496](https://github.com/temesotejam/layer-workbench/actions/runs/46571398496), and [archive audit #46571398514](https://github.com/temesotejam/layer-workbench/actions/runs/46571398514); squash-merged as f169cc08f07b2c8dceb79a5fd4c647496cf96ba8. Derive the independent upright convex prism footprint and height directly from authored source world facets at known translation-only anchors, not the hard-coded triangle/cube dimensions in the same-session acceptance harness. Require exact two congruent vertex rings, strictly convex polygon, bounded face count, paired directed edges, nonduplicate faces, consistent cap area and side diagonals. Unit controls cover triangle, rectangle and pentagon, nonzero origin, reversed face ordering and winding, damaged topology. The actual candidate test uses derived regions for baseline, translation, oblique scale/rotation and restoration while retaining independent world-facet bounds and deposition checks. Pinned upstream Model.cpp bounding-box centering and AGPL-3.0 LICENSE.txt reviewed. This is test-only; exact archive hash and UI pose gates unchanged. No arbitrary 3MF admission, full native profile/G-code parity, production WASM activation, engine rebuild or print approval. CI pending.


## 2026-12-01: accepted source-derived prism oracle; alternate pentagonal Core witness

PR #369 passed [candidate #46576786671](https://github.com/temesotejam/layer-workbench/actions/runs/46576786671), [isolated Chrome #46576786613](https://github.com/temesotejam/layer-workbench/actions/runs/46576786613), and [archive audit #46576786637](https://github.com/temesotejam/layer-workbench/actions/runs/46576786637); squash-merged as 0886b3ba8817663ff7b3a6f5fedcff676abdb9ee. Add an explicit alternate pentagonal-prism fixture (16 facets, nonzero local XY origin, 12 mm height) alongside the unchanged triangle/cube archive. Reuse the private candidate test witness with source-derived bounds and explicit per-build facet grouping: baseline, +25/+15 translation, Rz * S oblique transformation, source world facets, stale-facet rejection, interior deposition and restoration, with unchanged cube layer summary. No archive hash or UI admission expansion; no raw G-code exported. Pinned upstream Geometry.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; not arbitrary 3MF, full native profiles/G-code parity, production WASM or print approval. No engine rebuild.


## 2026-12-01: accepted alternate pentagonal witness; exact alternate Prepare admission

PR #370 passed [candidate #46583913655](https://github.com/temesotejam/layer-workbench/actions/runs/46583913655), squash-merged as 9e8ad6b4500a3604fb46eb23d303affe41c6d458. Its Chrome log confirms the separate 16-facet prism and fixed 12-facet cube same-session translation, oblique affine, deposition and restoration. Admit that second reproducible stored archive by SHA-256 only, with matching per-build facet counts and the existing isolated localhost opt-ins. The alternate pentagon permits baseline (150,90), translation (175,105) and the independently witnessed oblique (195,130) Rz(+30)*S(1.5,1.25,0.8), all at Z=0 with unchanged cube. The broader triangle pose family is unchanged. Add independent pose/bounds/rejection controls and real Prepare numeric edit, reslice, 2D/3D preview, eight-step Undo, unverified pose rejection and no-download regression. Pinned upstream Geometry.cpp composition and AGPL-3.0 LICENSE.txt rechecked. CI pending; not arbitrary archive admission, desktop metadata/full profile/G-code parity, public WASM activation or print approval. No engine rebuild.


## 2026-12-01: accepted exact pentagon Prepare; source-derived region cross-check

PR #371 passed [candidate #46592141541](https://github.com/temesotejam/layer-workbench/actions/runs/46592141541), [isolated Chrome #46592141420](https://github.com/temesotejam/layer-workbench/actions/runs/46592141420) and [archive audit #46592141585](https://github.com/temesotejam/layer-workbench/actions/runs/46592141585); squash-merged as e45a34a2362eb02724988e2b2ecf4834e5f5e9aa. Derive the source regions once from the original viewer facet groups and known translation-only anchors inside the isolated owner. Cross-check the full cyclic convex polygon and XYZ ranges against the exact fixture region at baseline and before each synthetic slice; use the derived region for deposition checking. The independent topology, same-AABB different footprint, height, group order and unverified pose controls must pass. Exact SHA-256 archive admission, per-fixture allowed poses, native facet audit, synthetic profile, isolation and no-download gates remain unchanged. Pinned upstream Geometry.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; no general archive admission, full-profile/native G-code parity, production activation, engine rebuild or print approval.


## 2026-12-01: accepted source-derived region cross-check; stored Core part equivalence diagnostic

PR #372 passed [candidate #46605002270](https://github.com/temesotejam/layer-workbench/actions/runs/46605002270), [archive audit #46605002342](https://github.com/temesotejam/layer-workbench/actions/runs/46605002342) and [isolated Chrome #46605002191](https://github.com/temesotejam/layer-workbench/actions/runs/46605002191); squash-merged as 9f9bba974a0edf7a1bbf99b77f212cf3ce874f05. Add a narrow diagnostic comparing the literal bytes of the three expected stored Core OPC parts, independent of archive entry ordering and DOS timestamps. Reuse structural/CRC preflight, reject compression, alternate names, descriptors, extras/comments, nonregular entries and unindexed local-record gaps in this diagnostic. Regression controls distinguish payload edits from container-only repacks; no data or member names are returned. Existing preflight behavior and exact SHA-256 admission remain unchanged; this helper is not wired into the owner or public UI. This is a first step toward independently verified repacks, not arbitrary XML equivalence or general 3MF admission. Pinned upstream Format/bbs_3mf.cpp reviewed (miniz-based reader); no copied upstream code. CI pending; actual generated Core archive repack and isolated WASM equivalence are still required before considering admission changes. No engine rebuild, production WASM activation, full-profile/native G-code parity or print approval.


## 2026-12-01: accepted stored Core comparison; actual generated repack witness

PR #373 passed [archive audit #46614568187](https://github.com/temesotejam/layer-workbench/actions/runs/46614568187), [isolated Chrome #46614568527](https://github.com/temesotejam/layer-workbench/actions/runs/46614568527) and [native project browser #46614568281](https://github.com/temesotejam/layer-workbench/actions/runs/46614568281); squash-merged as e2be57c6778a952527b4925b8120532b06a55da5. Independently repack the generated triangle and pentagon Core packages using Python zipfile with reversed member ordering and changed DOS timestamps. Require distinct raw SHA-256, identical stored member payloads, and exact independent source facets. Reject triangle-vs-pentagon payload equality. In isolated Chrome repeat the complete four-state private WASM witness for the repacked pentagon and compare deposition summaries and edit status to the original. The triangle repack is checked at package and source-facet level only. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; no changes to actual Prepare archive admission, production deployment, engine build, full-profile/native G-code parity or print approval.

## 2026-12-01: accepted repack witness; deterministic canonical stored Core fixture reconstruction

PR #374 passed [candidate #46619881506](https://github.com/temesotejam/layer-workbench/actions/runs/46619881506), squash-merged as 04707409319305ce9882377d62feb60bb5d3fd3f. Real isolated Chrome verified the pentagon repack's baseline, translation, affine and restored deposition. Add a test-only reconstruction of the three strictly preflighted STORED Core parts in fixed order with the independent Python generator's ZIP32 headers, timestamp, flags and attributes. Never reuse raw repack metadata. Unit controls cover deterministic output, idempotence, payload mutations and malformed archives. Require both independently generated prism repacks to reconstruct byte-for-byte to the existing pinned archive SHA-256, and extend the real WASM four-state witness to the triangular repack. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted. No admission changes: future owner integration must check canonical hashes and feed only verified canonical bytes, not raw repacks. CI pending. No production WASM activation, engine rebuild, native full-profile/G-code parity or print approval.

## 2026-12-01: accepted canonical reconstruction; isolated prism repack admission

PR #375 passed [candidate #46636819730](https://github.com/temesotejam/layer-workbench/actions/runs/46636819730), [archive audit #46636819806](https://github.com/temesotejam/layer-workbench/actions/runs/46636819806), [native browser #46636819662](https://github.com/temesotejam/layer-workbench/actions/runs/46636819662) and [isolated Chrome #46636819774](https://github.com/temesotejam/layer-workbench/actions/runs/46636819774); merged as 36ca269b6044ee09fcaff5729c528d56def733f6. In the explicit isolated prism synthetic owner only, canonicalize the strictly preflighted STORED Core package before checking the two existing SHA-256 digests. Feed only the verified canonical bytes to both native conversion and native session initialization. Preserve original viewer geometry witness, exact pose gates, cube-only admission, opt-ins, and no-download behavior. Exercise independently repacked triangle and pentagon through actual Prepare controls and reject a CRC-valid XML whitespace mutation before native conversion or session creation. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; not arbitrary 3MF admission or XML semantic equality, production activation, engine rebuild, full-profile/native G-code parity or print approval.


## 2026-12-01: accepted canonical Prepare admission; bounded DEFLATE canonical witness

PR #376 passed [accepted candidate #46643919815](https://github.com/temesotejam/layer-workbench/actions/runs/46643919815), [isolated Chrome #46643919709](https://github.com/temesotejam/layer-workbench/actions/runs/46643919709) and [archive audit #46643919937](https://github.com/temesotejam/layer-workbench/actions/runs/46643919937); squash-merged as 2f00f91f9893d0acd68de4cf800153e9c832f5b0. Add a diagnostic-only async canonicalizer for the same three Core parts, allowing method 8 or mixed STORED/DEFLATE with the existing strict local/central record rules, no descriptors, extras or comments, and 1,000,000-byte input, expanded-total and canonical-output caps. Use an owned snapshot and reuse the bounded raw-DEFLATE stream with exact CRC/size verification. Reconstruct the existing deterministic STORED archive, never pass raw compressed bytes to WASM. Unit controls cover mixed/reordered archives, mutation during async verification, malformed payloads, CRC/length mismatch and expansion caps. Independently generate compressed triangular and pentagonal Python ZIP repacks and require exact pinned STORED byte equality in Node and real isolated Chrome; existing canonical STORED WASM/Prepare tests remain. Pinned upstream Format/bbs_3mf.cpp (miniz reader) and AGPL-3.0 LICENSE.txt checked. No change to owner admission, public Pages WASM, native engine build, G-code export or print approval. CI pending. This is container normalization evidence, not arbitrary XML/3MF or full-profile/native G-code parity.


## 2026-12-01: accepted bounded DEFLATE witness; isolated compressed prism Prepare admission

PR #377 passed [candidate #46650790922](https://github.com/temesotejam/layer-workbench/actions/runs/46650790922), [isolated Chrome #46650791037](https://github.com/temesotejam/layer-workbench/actions/runs/46650791037), [native browser #46650790797](https://github.com/temesotejam/layer-workbench/actions/runs/46650790797) and [archive audit #46650790902](https://github.com/temesotejam/layer-workbench/actions/runs/46650790902); squash-merged as ce863974186d67e2a10073e35a88db21c2c4e535. Use the bounded async canonicalizer only inside the existing explicitly opted-in synthetic prism owner. Take an owned archive snapshot, retain preflight, exact canonical SHA-256 admission and geometry/pose checks, and pass only canonical STORED bytes to both native methods. Exercise independently compressed triangle and pentagon archives through real Prepare controls; retain stored repack private witnesses and reject CRC-valid changed XML in both container formats before either native method runs. Existing cube-only and generic inspection paths are not widened. The pinned upstream bbs_3mf.cpp and AGPL-3.0 LICENSE.txt were consulted; no upstream source copied. CI pending. Still limited to the two known fixture payloads, not arbitrary 3MF, semantic XML equality, full-profile G-code parity, production WASM activation or print approval.


## 2026-12-01: accepted DEFLATE Prepare admission; restricted Core XML layout witness

PR #378 passed [candidate #46660285000](https://github.com/temesotejam/layer-workbench/actions/runs/46660285000), [archive audit #46660282090](https://github.com/temesotejam/layer-workbench/actions/runs/46660282090) and [isolated Chrome #46660282031](https://github.com/temesotejam/layer-workbench/actions/runs/46660282031); squash-merged as 5853d3aa0201be934c1374f3ed68ab4179c851a9. Candidate logs confirm both compressed prism Prepare flows, Undo and changed-XML rejection before native calls. Add a browser-only diagnostic that compares literal OPC routing parts and ordered Core model element trees with sorted attribute names and exact parsed values, ignoring element indentation only. Reject unsupported namespaces/attributes/elements, DTD/entity references, comments, processing instructions and malformed XML; reuse the bounded canonical ZIP verifier. This is not XML schema validation or a general semantic equality oracle. Independently reserialize both fixtures with Python ElementTree, require matching source facets and a different canonical archive digest, compare in isolated Chrome, and reject changed build placement and DTD controls. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted, no upstream source copied. No owner admission changes: the original exact SHA-256 gate remains. CI pending; no engine rebuild, public WASM activation, full native profile/G-code parity or print approval.

## 2026-12-02: accepted XML layout witness; deterministic XML fixture reconstruction

PR #379 passed [candidate #46682759769](https://github.com/temesotejam/layer-workbench/actions/runs/46682759769), [isolated Chrome #46682759720](https://github.com/temesotejam/layer-workbench/actions/runs/46682759720), [archive audit #46682759381](https://github.com/temesotejam/layer-workbench/actions/runs/46682759381) and [native browser #46682759626](https://github.com/temesotejam/layer-workbench/actions/runs/46682759626); squash-merged as 13b344a249914f007fc8f0c88568c59e36c79076. The bounded dependency download fix passed; the native browser log records 14,063 equal ordered commands in the native-only round-trip comparison, not native/WASM G-code parity. Reuse the restricted Core XML tree witness to reconstruct the generator's exact model XML (fixed declaration, attribute order, empty leaves, no indentation), preserve literal OPC routing parts, and rebuild deterministic STORED ZIP with recalculated CRC. Refuse attribute values requiring escaping. In isolated Chrome require both independently reserialized DEFLATE fixtures to reconstruct the exact original pinned bytes, verify idempotence, and reject DTD/unsupported attributes while retaining changed pose/vertex distinctions. This is test-only, not schema validation or general XML canonicalization. The existing owner admission remains byte-digest-only; no raw reconstructed XML passed to WASM by this change. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted. CI pending; no production activation, engine rebuild, arbitrary 3MF admission, full-profile/native G-code parity or print approval.


## 2026-12-02: accepted XML reconstruction; isolated Prepare XML-layout admission

PR #380 passed [candidate #46699885299](https://github.com/temesotejam/layer-workbench/actions/runs/46699885299), [isolated Chrome #46699885611](https://github.com/temesotejam/layer-workbench/actions/runs/46699885611), [archive audit #46699885466](https://github.com/temesotejam/layer-workbench/actions/runs/46699885466) and [native browser #46699885699](https://github.com/temesotejam/layer-workbench/actions/runs/46699885699); squash-merged as e5ad6faaa551e42d6d1b47d15563b12e837ddb5e. Route only the explicitly opted-in synthetic prism owner through the verified restricted Core XML reconstruction, keeping the two pinned archive digests, original facet/pose checks, fixed sibling, capacity limits and preview-only/no-download guard. The actual Prepare browser tests now load independent Python XML-layout DEFLATE archives for both prisms; changed placement/geometry and DTD/unknown attribute controls must fail before native conversion or session allocation. Existing ZIP-only equivalence tests remain. This is still the exact two fixture payloads, not arbitrary XML/3MF support. The prior ledger records the pinned upstream reader/license consultation; fresh upstream fetch was unavailable in this run. CI pending. No engine change, public activation, full-profile/native-WASM parity or print approval.


## 2026-12-02: accepted XML-layout Prepare; independent direct Core source topology witness

PR #381 passed [candidate #46705489412](https://github.com/temesotejam/layer-workbench/actions/runs/46705489412), [isolated Chrome #46705489438](https://github.com/temesotejam/layer-workbench/actions/runs/46705489438), [archive audit #46705489266](https://github.com/temesotejam/layer-workbench/actions/runs/46705489266) and [native browser #46705489307](https://github.com/temesotejam/layer-workbench/actions/runs/46705489307); squash-merged as 0f46dff6e1442cc5c5417d3a3e5ced6a3bb459ee. Add test-only direct Core source audit, without an exact model digest: bounded integer geometry, two unique direct meshes and builds, outward consistently wound convex upright prism topology, translation-only placement, disjoint conservative bed bounds, literal reference OPC routing, and ordered world facets matched to the independent Python extractor. No model coordinates or IDs returned. Add a third independent hexagonal prism with negative local XY coordinates and 15 mm height, compressed XML-layout source witness, invalid index/duplicate ID/overlap/routing/witness controls, and a private four-state WASM deposition test. Existing owner hashes, admission, UI, and export restrictions are unchanged. Pinned upstream Format/bbs_3mf.cpp (miniz reader) and AGPL-3.0 LICENSE.txt consulted; no upstream source copied. CI pending. Not general OPC/schema validation, arbitrary 3MF import, full-profile/native G-code parity, production WASM activation, engine rebuild or print approval.


## 2026-12-02: accepted direct Core topology; bounded shape-derived pose witness

PR #382 passed [candidate #46725500325](https://github.com/temesotejam/layer-workbench/actions/runs/46725500325), [isolated Chrome #46725500237](https://github.com/temesotejam/layer-workbench/actions/runs/46725500237), [archive audit #46725500235](https://github.com/temesotejam/layer-workbench/actions/runs/46725500235) and [native browser #46725500295](https://github.com/temesotejam/layer-workbench/actions/runs/46725500295); squash-merged as 26881ff47292785938c1c257985f1b121c312fa2. Candidate logs confirm the three shape topology witnesses and private hexagon reslice. Add a test-only shape-derived pose closure: translation-only integer source anchors, stable distinct build keys, fixed second build, positive 0.75–1.5 XYZ scales, 30-degree Z steps, projected 15–240 mm XY bounds, 0–60 mm Z bounds and at least 10 mm conservative AABB separation along one XY axis. Verify negative controls for overlap, bed edge and sibling movement before native session creation in each private prism witness, then compare projected regions at every verified real WASM state with the existing oracle and independent world facets. Add Node controls for invalid transforms, keys, malformed topology and retained source snapshots. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream source copied. CI pending. No owner/Prepare admission change, arbitrary 3MF compatibility, native full-profile/G-code parity, engine rebuild, production WASM activation or print approval.


## 2026-12-02: accepted bounded pose witness; fixed-route canonical handoff

PR #383 passed [candidate #46736402341](https://github.com/temesotejam/layer-workbench/actions/runs/46736402341), [archive audit #46736402197](https://github.com/temesotejam/layer-workbench/actions/runs/46736402197) and [isolated Chrome #46736402172](https://github.com/temesotejam/layer-workbench/actions/runs/46736402172); squash-merged as 82f7c25134bbeb11bec14a931eee942df050d811. Introduce a test-only canonical handoff under isolated localhost and explicit private3mfSlice opt-in. Reconstruct the bounded ZIP and restricted model XML, require both OPC routing parts to match the literal independent Python fixture generator, and audit the exact reconstructed bytes against an owned ordered integer facet witness. Share the direct prism topology validator with the prior reference-based diagnostic. Require the private WASM harness to initialize from these verified bytes rather than raw archives; exercise the independently compressed XML-layout hexagon through all four existing states. Reject changed routing even when a caller supplies a matching changed reference to the old diagnostic, reversed facets, and non-isolated execution. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. This does not change actual Prepare owner admission, allow arbitrary 3MF, enable public WASM, rebuild the engine, establish native full-profile/G-code parity or approve printing.

## 2026-12-02: accepted canonical handoff; direct prism Prepare owner experiment

PR #384 passed [candidate #46741405000](https://github.com/temesotejam/layer-workbench/actions/runs/46741405000), [archive audit #46741404922](https://github.com/temesotejam/layer-workbench/actions/runs/46741404922), [isolated Chrome #46741405125](https://github.com/temesotejam/layer-workbench/actions/runs/46741405125) and [native browser #46741405056](https://github.com/temesotejam/layer-workbench/actions/runs/46741405056); squash-merged as 357ec3173ef5ff615d42c68e2ee095658718a8cc. Add a separate explicit privateDirectPrismSlice=1 opt-in in addition to the existing isolated localhost engineLab/private3mfEdit/private3mfSlice/privatePrismSlice gates. The private owner now verifies canonical bytes against original ordered viewer facets, binds the source-derived bounded pose witness before native calls, and rejects an unsupported pose before relay synchronization. The old cube/triangle/pentagon digest and pose gates remain unchanged without this additional flag. Test real Prepare compressed XML-layout hexagon baseline, translation, oblique affine, Undo and overlap rejection against independent WASM deposition; verify previews and no G-code export. CI pending: ordered Three.js facet correspondence and end-to-end behavior must pass before acceptance. Pinned upstream Format/bbs_3mf.cpp and AGPL-3.0 LICENSE.txt retrieved; no upstream source copied. Still exactly two convex upright integer-coordinate prisms, first build editable, fixed routing and 1 MB cap; no arbitrary 3MF, native full-profile/G-code parity, engine rebuild, public WASM activation or print approval.


## 2026-12-02: accepted direct Prepare owner; bounded continuous yaw

PR #385 passed [candidate #46756822815](https://github.com/temesotejam/layer-workbench/actions/runs/46756822815), [archive audit #46756822667](https://github.com/temesotejam/layer-workbench/actions/runs/46756822667) and [isolated Chrome #46756822755](https://github.com/temesotejam/layer-workbench/actions/runs/46756822755); squash-merged as 36925693d7152b07a400145d5ea6842f758240ff. Remove the artificial 30-degree yaw grid only from the explicitly opted-in bounded direct-prism pose closure. Retain positive Rz*S reconstruction, zero Z translation, integer XY anchors, scale range, conservative bed and sibling clearance, source topology and fixed sibling. Unit tests project three non-grid angles independently and reject overlap, out-of-bed poses and tilt. Add a fifth hexagon state at +15 degrees in the private WASM witness and actual Prepare, with independent half-angle world facets, native export/readback and deposition comparison, both previews and Undo to baseline. Keep legacy exact fixture gates unchanged. Pinned upstream 3MF reader header and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending; not general 3MF compatibility, native full-profile/G-code parity, engine rebuild, public activation or print approval.


## 2026-12-02: accepted continuous yaw; bounded fractional edited XY

PR #386 passed [candidate #46768044249](https://github.com/temesotejam/layer-workbench/actions/runs/46768044249), [archive audit #46768044311](https://github.com/temesotejam/layer-workbench/actions/runs/46768044311) and [isolated Chrome #46768044277](https://github.com/temesotejam/layer-workbench/actions/runs/46768044277); squash-merged as be9e719ef9271d45ef8780f5ab33143d24c88077. Candidate logs confirm five independent deposition states including +15-degree yaw. Remove only the integer restriction on edited XY anchors in the private direct-prism pose closure; initial source vertices and anchors remain integer, with fixed sibling, positive Rz*S, zero Z translation, scale range, bed and 10 mm conservative clearance unchanged. Unit tests check fractional translated bounds and reject fractional source anchors, sibling movement and near-edge/overlap poses. Add a sixth hexagon state with +0.5/+0.25 mm translation from the yaw state, comparing independent world facets, native export/readback and actual Prepare deposition, previews and Undo. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. Not fractional source mesh admission, arbitrary 3MF, full-profile/native G-code parity, engine rebuild, public activation or print approval.


## 2026-12-02: accepted fractional edited XY; bounded fractional source vertices

PR #387 passed [candidate #46771863398](https://github.com/temesotejam/layer-workbench/actions/runs/46771863398), [archive audit #46771863258](https://github.com/temesotejam/layer-workbench/actions/runs/46771863258), and [isolated Chrome #46771863467](https://github.com/temesotejam/layer-workbench/actions/runs/46771863467); squash-merged as 4c59730a40e67cd0dfee891eb7847b45b7c9b680. The candidate log confirms six deposition states including fractional XY and continuous yaw. Extend only the private direct-prism source witness to a bounded quarter-mm vertex grid (binary-exact at these coordinate magnitudes), keeping canonical integer IDs, triangle indices, initial translation, topology, routing, limits, fixed sibling and explicit localhost opt-ins. No tolerance added to the ordered source-facet equality. Add an independently generated 15.25 mm high fractional hexagon, compressed XML-layout roundtrip, off-grid and wrong-facet rejection, unit pose tests and both independent real WASM and actual Prepare six-state regressions, retaining the original integer hexagon. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. This is deliberately not arbitrary decimal/exponent support, general 3MF compatibility, native full-profile/G-code parity, engine rebuild, public activation or print approval.


## 2026-12-02: accepted quarter-mm source vertices; quarter-mm initial XY anchors

PR #388 passed [candidate #46782453875](https://github.com/temesotejam/layer-workbench/actions/runs/46782453875), [isolated Chrome #46782453751](https://github.com/temesotejam/layer-workbench/actions/runs/46782453751), [native browser #46782453817](https://github.com/temesotejam/layer-workbench/actions/runs/46782453817), and [archive audit #46782453837](https://github.com/temesotejam/layer-workbench/actions/runs/46782453837); squash-merged as db07a3791a4b1fa3afeb7c20d064510c126cf79b. Candidate log confirms independent deposition in six states for integer and quarter-grid Prepare owners. Extend only private direct Core initial XY translation to the exact quarter-mm grid, retaining integer IDs/indices, translation-only zero-Z source poses, fixed sibling, routing, topology, bounds and isolation. Independently author fractional initial anchors for both builds in the quarter-grid hexagon fixture; update the independent facet oracle and actual Prepare checks, and reject an off-grid anchor with matching world facets. Integer fixtures remain unchanged. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. No engine rebuild, public activation, arbitrary 3MF compatibility, full-profile/native-WASM G-code parity or print approval.


## 2026-12-02: accepted quarter-mm initial anchors; second build translation experiment

PR #389 passed [candidate #46795674383](https://github.com/temesotejam/layer-workbench/actions/runs/46795674383), [archive audit #46795674363](https://github.com/temesotejam/layer-workbench/actions/runs/46795674363), [isolated Chrome #46795674320](https://github.com/temesotejam/layer-workbench/actions/runs/46795674320), and [native browser #46795674352](https://github.com/temesotejam/layer-workbench/actions/runs/46795674352) after correcting test anchor scope and expected displacement; squash-merged as 1cbc5c4beec9d006d5c945873fd56c3b44ea40be. The isolated direct-prism experiment opts into second-build XY translation only, retaining first-build transform bounds, source topology, routing, 1 MB cap and 10 mm clearance. Default pose witness and exact-fixture paths retain the fixed sibling. The existing relay still rejects simultaneous multi-instance edits. Add independent bounds, overlap, bed-edge, second rotation/scale/Z rejection, real WASM and actual Prepare second-build move/Undo regression with first build unchanged. Upstream pinned 3MF source and license retrieval failed in this run; rely on prior recorded review, no upstream code copied or ABI changes. CI pending. No general 3MF compatibility, native full-profile/G-code parity, engine rebuild, public activation or print approval.


## 2026-12-02: accepted second-build translation; bounded second-build upright affine experiment

PR #390 passed [candidate #46807163536](https://github.com/temesotejam/layer-workbench/actions/runs/46807163536), [archive audit #46807163398](https://github.com/temesotejam/layer-workbench/actions/runs/46807163398), and [isolated Chrome #46807163465](https://github.com/temesotejam/layer-workbench/actions/runs/46807163465); squash-merged as 18384f82fd6ff5a63290d085fc2b47d60c3a98a8. Candidate log confirms second-build translation and Undo, independent deposition and fixed first build. Reuse the existing positive upright Rz*S gate for the second build only in the explicit private direct Core owner. Default fixed sibling and previous translation-only option remain; source admission, conservative bed/clearance, single-instance relay and no-print/no-download restrictions unchanged. Independently project a translated second cube with local scales 0.75/1.25/0.8 and +30 degree yaw, reject shear/reflection/tilt/Z translation/out-of-bounds, compare actual WASM geometry and deposition, and exercise Prepare edit and Undo with first build unchanged. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream source copied. CI pending; no general 3MF, native full-profile/G-code parity, engine rebuild or public activation.


## 2026-12-02: accepted second-build affine; three-build source and pose diagnostic

PR #391 passed [candidate #46811953132](https://github.com/temesotejam/layer-workbench/actions/runs/46811953132), [archive audit #46811953142](https://github.com/temesotejam/layer-workbench/actions/runs/46811953142) and [isolated Chrome #46811953345](https://github.com/temesotejam/layer-workbench/actions/runs/46811953345); squash-merged as be6860e726c1b449d802797d024a4b532fce6477. Candidate log confirms second-build oblique nonuniform scaling and Undo with fixed first build. Add explicit three-build source/pose diagnostic option only, with all pairwise separation checks, unique keys/resources, bounded topology and exact ordered facets; default two-build paths and Prepare owner remain unchanged. Generate independently authored triangle, cube and pentagon with 36 facets; test third movement, pairwise conflicts, count/key rejection and real WASM read-only world geometry. Upstream pinned source/license refetch failed; prior recorded review applies, no upstream source copied. CI pending. No three-build Prepare/slice admission, G-code parity, engine rebuild, public activation or print approval.


## 2026-12-02: accepted three-build source; isolated three-build same-session reslice

PR #392 passed [candidate #46822011534](https://github.com/temesotejam/layer-workbench/actions/runs/46822011534), [archive audit #46822011324](https://github.com/temesotejam/layer-workbench/actions/runs/46822011324), [isolated Chrome #46822011457](https://github.com/temesotejam/layer-workbench/actions/runs/46822011457), and [native browser #46822011382](https://github.com/temesotejam/layer-workbench/actions/runs/46822011382); squash-merged as 6cd1b7fdf0c2a5fa471b994ac8a5d03fa1ac66ba. Candidate log confirms 36 independent world facets and three separable builds. Add explicit three-build opt-in to the interior deposition oracle only, keeping default two-build checks, and independent mock controls for missing third/layer, stale footprint/height and cross-object extrusion. Exercise a private isolated same-session slice, third-only fractional XY translation into disjoint region, and restore, checking every independently projected facet group, native export/readback, per-region continuous deposition and stale geometry/path rejection. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. Prepare admission, single-edit relay, public Pages engine gate, candidate artifact and no-print/no-download restrictions unchanged. No full-profile or native G-code parity claim.


## 2026-12-02: accepted three-build reslice; explicit Prepare owner integration

PR #393 passed [candidate #46829342583](https://github.com/temesotejam/layer-workbench/actions/runs/46829342583); squash-merged as 8aa6df1ef7cbe5e61a781488d702082377cac761. Log confirms independent baseline, third-build fractional XY move and restore, with stale facet/deposition rejection. Add separate localhost `privateThreePrismSlice=1` opt-in on top of existing direct-prism gates, forwarding the already verified three-build source, pose and deposition options through the Prepare session owner. Default two-build paths unchanged. Actual Prepare browser test covers default refusal, three-build opening, third-only fractional XY edit, Undo, fixed siblings, independent deposition comparison, local 2D/3D preview and overlap rejection at sync. Existing pose bounds, single-change relay, no-download/print policy and public engine gate retained. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt fetched; no upstream code copied. CI pending; third affine UI, arbitrary meshes, native full-profile/G-code parity and public activation remain unverified.


## 2026-12-02: accepted three-build Prepare translation; third-build affine regression

PR #394 passed [candidate #46834557575](https://github.com/temesotejam/layer-workbench/actions/runs/46834557575), [archive audit #46834557237](https://github.com/temesotejam/layer-workbench/actions/runs/46834557237), and [isolated Chrome #46834557514](https://github.com/temesotejam/layer-workbench/actions/runs/46834557514); squash-merged as 6d6a8acae749b05bbc309d3769222348bd62f627. Candidate log confirms explicit three-build Prepare baseline, third XY edit, Undo, both previews and overlap refusal. The existing third-build pose gate already accepts upright positive affine edits, so add coverage rather than expand admission: independently project the third pentagonal prism at (210.5,205.25) with local scales 0.75/1.25/0.8 and yaw +30 degrees; verify all 36 world facets, all three deposition regions, shortened third layer stack, unchanged siblings, stale-state rejection and restoration, then exercise the actual Prepare controls and Undo. Unit tests include third-build affine bounds and invalid transform rejection. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt fetched; no upstream code copied. CI pending. No engine changes, public activation, download or print approval, full-profile/G-code parity claim.


## 2026-12-02: accepted third-build affine; bounded multi-build source diagnostic

PR #395 passed [candidate #46846012834](https://github.com/temesotejam/layer-workbench/actions/runs/46846012834), [archive audit #46846012840](https://github.com/temesotejam/layer-workbench/actions/runs/46846012840) and [isolated Chrome #46846013012](https://github.com/temesotejam/layer-workbench/actions/runs/46846013012); squash-merged as fbcddd5f2ade7617c963beb9fa7ab55d98b98cef. Candidate log confirms third-build affine, independent deposition, Undo, both previews and no G-code export. Add explicit diagnostic-only allowMultiBuilds option with 2–8 source meshes, total 256 facets and unchanged per-mesh limits, exact ordered facets and all pairwise clearance. Default and three-build modes unchanged; no Prepare owner changes. Add independent four-build fixture (44 facets), real WASM read-only world/partition test, four-build pose edit, eight-build unit cap and negative cases. Pinned upstream source/license refetch failed; prior recorded review applies, no upstream code copied. CI pending. No four-build slice/Prepare admission, engine rebuild, full-profile/native G-code parity, public activation or print approval.


## 2026-12-02: accepted multi-build source; bounded four-build same-session reslice

PR #396 passed [candidate #46855257389](https://github.com/temesotejam/layer-workbench/actions/runs/46855257389), [isolated Chrome #46855257260](https://github.com/temesotejam/layer-workbench/actions/runs/46855257260), [archive audit #46855257288](https://github.com/temesotejam/layer-workbench/actions/runs/46855257288) and [native browser #46855257308](https://github.com/temesotejam/layer-workbench/actions/runs/46855257308); squash-merged as d2fa363596432bea6b12c846265ebaf3a594edd6. Extend the test-only deposition oracle to 2–8 regions only under explicit boolean allowMultiBuilds; retain default and three-build bounds. Reuse the existing real-WASM same-session witness for four independent direct prisms, fourth-only fractional XY move and restore, all facets and deposition, stale geometry/path refusal; retain three-build affine regression. Unit controls exercise four/eight regions, nine refusal, omitted layers, cross-region/stale/overheight strokes. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending. No Prepare admission change, arbitrary meshes, engine rebuild, public activation, native full-profile/G-code parity or print approval.


## 2026-12-02: accepted four-build reslice; explicit bounded multi-build Prepare owner

PR #397 passed [candidate #46865908235](https://github.com/temesotejam/layer-workbench/actions/runs/46865908235); squash-merged as f771712f8d2a920279ed9251f3546c61924db6f9. The actual browser log confirms four-build same-session baseline, fourth-only fractional XY edit and restore, independent facets and deposition. Introduce separate isolated localhost privateMultiPrismSlice=1 opt-in, requiring the existing direct-prism and synthetic-slice gates, passing the existing 2–8-build/256-facet source and pose checks through the private owner and deposition/preview wrapper. Default and three-build modes retain their limits. Add actual four-build Prepare translation, Undo, unchanged sibling snapshots, independent deposition comparison, both previews, three-build-mode refusal, overlap rejection and no-download checks. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt fetched; no upstream code copied. CI pending: four-build UI regression is not yet proven, and eight-build actual WASM/UI remains untested. No engine rebuild, public activation, arbitrary 3MF, full-profile/native G-code parity or print approval.

## 2026-12-02: accepted four-build Prepare; eight-build boundary regression

PR #398 passed [candidate #46872892164](https://github.com/temesotejam/layer-workbench/actions/runs/46872892164), [isolated Chrome #46872892054](https://github.com/temesotejam/layer-workbench/actions/runs/46872892054) and [archive audit #46872892261](https://github.com/temesotejam/layer-workbench/actions/runs/46872892261); squash-merged as ed858482c90cccc3137249806f612d10eaa02858. Actual log confirms four-build Prepare baseline, last-build translation and Undo, both previews and overlap refusal. Add independent eight-build Core fixture (76 facets), reuse the same-session oracle with explicit per-build facet counts and all eight independent regions, and run the actual Prepare translation/Undo/overlap/no-download regression at both four and eight builds. Preserve existing source, pose, size, isolation and single-change limits; no runtime owner or engine changes. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt retrieved; no upstream source copied. CI pending; eight-build real-WASM/UI, arbitrary meshes, full-profile/native G-code parity and public activation remain unverified.


## 2026-12-02: accepted eight-build Prepare; non-prismatic geometry-only regression

PR #399 passed [candidate #46884373007](https://github.com/temesotejam/layer-workbench/actions/runs/46884373007); squash-merged as b8a9f34091c96969d9eba84886edec3e3c2de64e. The actual isolated Chrome log confirms eight-build Prepare baseline, last-build XY edit, Undo, both previews, overlap refusal and no G-code export. Shift focus from object count to shape coverage: independently generate a triangular frustum and a square frustum with different top and bottom rings (20 total facets), and compare actual WASM import, separated world-facet groups, private geometry-only translation and restoration against the independently extracted Core facets. Require both the constant-section topology oracle and the direct-prism archive gate to reject the sloped source; the geometry-only owner must not expose slicing. No runtime admission changes, no slice oracle changes, no public activation or print approval. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt fetched; no upstream source copied. CI pending. Next investigate independent height-dependent cross-sections before any sloped geometry reslice path. Arbitrary 3MF, full-profile/native G-code parity remain unverified.

## 2026-12-02: accepted sloped geometry; independent convex cross-section witness

PR #400 passed [candidate #46902047768](https://github.com/temesotejam/layer-workbench/actions/runs/46902047768); squash-merged as 7cd05051ce3dd3275b6fd59d2d61a326a8a865ee. Actual Chrome log confirms two independently authored sloped frusta, geometry-only translation/restoration and direct-prism slice refusal. Add CI-only bounded convex two-level triangle-plane edge intersections and CCW hull witness; reject malformed, open, duplicate, inward, nonconvex and disconnected input with bounded topology/supporting-plane checks. Compare independently extracted source facets to analytic triangle and square sections at five heights, translated triangle, stale bottom/old-pose strokes, and out-of-height cases. Review pinned upstream src/libslic3r/TriangleMeshSlicer.hpp and AGPL-3.0 LICENSE.txt at 40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19; no upstream code copied. This witness describes geometric cross-sections at explicit Z, including caps, not Orca slicing plane/print-Z conventions or offset/simplification behavior. CI pending. No runtime import or admission changes, no actual sloped G-code comparison, no engine rebuild, no public activation or print approval. Next compare independently selected interior layer planes and actual bounded WASM toolpaths after verification.


## 2026-12-03: accepted convex sections; fixed-layer sloped baseline deposition experiment

PR #401 initially failed its pre-existing exact-fixture automatic edit wait (#46908730821); event-count and idle-state synchronization fixes passed [candidate #46924334927](https://github.com/temesotejam/layer-workbench/actions/runs/46924334927), then squash-merged as a98bdfd1eed8a1559226faa9392b8ff10531099d. Pinned upstream [PrintObjectSlice.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintObjectSlice.cpp) compute_slice_z uses layer midpoint absent ZAA; new_layers sets print_z to hi plus object_print_z_min. Layer.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. Use a separate CI-owned synthetic two-frustum session on isolated localhost, the existing fixed 0.2 mm test profile, geometric sections at print Z minus 0.1 mm, 0.3 mm endpoint tolerance, continuous interior layer coverage and independent stale footprint/pose, missing-layer and overheight controls. The midpoint/no-raft assumption is restricted to this diagnostic, not a proof of effective full-profile settings. Ignore first-layer adhesion and nonplanar paths; no general contour/command coverage or native parity. Keep raw G-code within test page and return bounded numeric evidence only. Existing direct-prism and Prepare geometry-only refusal remain unchanged. CI pending. No engine rebuild, public activation or print approval.


## 2026-12-03: accepted sloped baseline deposition; same-session fractional translation and restore

PR #402 passed [candidate #46929879769](https://github.com/temesotejam/layer-workbench/actions/runs/46929879769); squash-merged as 68ce4b2522f4e24091810cc58b7d616d38a4e6d8. Actual Chrome log confirms independent midpoint containment for both synthetic frusta. Extend the existing CI-only session to verify baseline, triangle-only fractional XY translation (+25.5,+15.25 mm), and restore through the existing private relay. Compare all 20 independent world facets and partition, per-object layer stacks, unchanged sibling deposition summary, restored summaries, and explicitly reject stale facets and old-pose deposition. Require both local opt-ins, retain fixed 0.2 mm/no-raft midpoint assumption and 0.3 mm tolerance. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved. New regression pending; no runtime archive admission or Prepare controls changed, no engine rebuild, public activation, raw G-code publication or print approval. Full-profile/native G-code parity remains unverified.


## 2026-12-03: accepted sloped translation; oblique nonuniform affine regression

PR #403 passed [candidate #46937180031](https://github.com/temesotejam/layer-workbench/actions/runs/46937180031); squash-merged as b02da7b915825f5367f629063e0645f69726a512. Actual Chrome log confirms two-frustum same-session fractional XY edit, independent facets and deposition, stale pose rejection and restoration. Extend the CI-owned session with a disjoint 30-degree Z rotation, positive XYZ scale (0.75, 1.25, 0.8), independent world facets, 9.6 mm target height, fixed-layer coverage, unchanged sibling and two-stage restoration. Add analytic affine section corner/area controls (XY determinant 0.9375). Keep both local opt-ins and existing midpoint/no-raft/0.3 mm tolerance; no runtime admission changes. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved. New regression pending; no engine rebuild, public activation, native full-profile/G-code parity or print approval.


## 2026-12-03: accepted sloped affine; bounded pose precondition before Prepare integration

PR #404 passed [candidate #46946783601](https://github.com/temesotejam/layer-workbench/actions/runs/46946783601); squash-merged as 6ed33f15550bca93c63bf397f4c75034c0f7236a. Actual Chrome log confirms 30-degree affine reslice, fixed sibling, stale path refusal and restoration. Add a CI-only two-build pose witness before the private relay: independently captured source facets, quarter-mm translation-only initial poses, positive upright Rz*S (0.75–1.5), bed-touching fixed 0.2 mm layer grid (2–20 mm), 15–240 mm footprint and conservative 10 mm AABB clearance. Compare projected facets with the existing independent analytic expectations before real WASM edits; add negative controls for overlap, bed bounds, shear, reflection, lifted pose, non-grid height, invalid scale and key identity. No archive admission or Prepare UI changes. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt rechecked; no upstream implementation copied. CI pending; no engine rebuild, public activation, native G-code parity or print approval.


## 2026-12-03: accepted sloped pose guard; separate bounded archive witness

PR #405 passed [candidate #46957714637](https://github.com/temesotejam/layer-workbench/actions/runs/46957714637), including the independent pose guard and existing real-WASM regressions; squash-merged as c75b834749fc31b1d166be76fd7e18b19f3518df. Add a separate CI-only sloped canonical ZIP/XML witness under existing localhost edit and slice opt-ins. Reuse pinned OPC routes, bounded direct meshes, literal translation grid, outward closed convex two-level topology, independent ordered facet groups and initial anchors, fixed height grid and conservative bed/clearance limits. Require distinct cap footprints for each object; leave the old prism gate unchanged. Canonicalize before the existing real-WASM session, test idempotence, swapped ordered witnesses, valid-but-stale translated witness and truncated ZIP rejection. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. CI pending. No Prepare admission, engine rebuild, public WASM activation, raw G-code export, native G-code parity or print approval.


## 2026-12-03: accepted sloped archive; isolated session owner proof

PR #406 passed candidate #46965180164, isolated Chrome #46965180132, archive audit #46965180193 and native browser #46965180138; squash-merged as d5bd4f25ba234bf39dea1567f407de1b3b9f0870. Add a separate privateSlopedCoreSlice=1 probe-only gate requiring the existing edit/slice/isolation checks and rejecting conflicting prism modes. Bind canonical source and bounded independent pose before native edits, verify readback facets and partition, and expose numeric deposition / local parsed preview only. Real browser regression compares owner baseline, fractional XY edit and restore against the existing independent session, tests default/conflicting mode refusal and rejects implicit edits with session closure. Prepare route deliberately remains closed until CI passes. Pinned upstream PrintObjectSlice.cpp midpoint and AGPL-3.0 LICENSE.txt rechecked; no upstream code copied. CI pending; no engine rebuild, public activation, raw G-code export, native parity or print approval.


## 2026-12-03: accepted sloped owner; isolated Prepare UI integration

PR #407 passed [candidate #46976614524](https://github.com/temesotejam/layer-workbench/actions/runs/46976614524), [isolated Chrome #46976616027](https://github.com/temesotejam/layer-workbench/actions/runs/46976616027), and [archive audit #46976614456](https://github.com/temesotejam/layer-workbench/actions/runs/46976614456); squash-merged as 2abb454b92bb0565504615c0d97e849339255c0c. Extend the existing owner to the isolated Prepare root/index route only with explicit engineLab, private3mfEdit, private3mfSlice and privateSlopedCoreSlice flags, retaining conflicting prism refusal and bounded archive/pose/deposition checks. Add actual Prepare regression against the independent two-frustum baseline, fractional XY and Undo, fixed sibling, preview invalidation, both previews, missing/conflicting opt-in refusal, overlap refusal and no raw G-code export. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt fetched; no upstream implementation copied. New CI pending. No engine rebuild, arbitrary 3MF admission, public activation, native parity or print approval.


## 2026-12-03: accepted sloped Prepare translation; affine UI regression

PR #408 passed [candidate #46993076432](https://github.com/temesotejam/layer-workbench/actions/runs/46993076432), [isolated Chrome #46993076419](https://github.com/temesotejam/layer-workbench/actions/runs/46993076419) and [archive audit #46993076451](https://github.com/temesotejam/layer-workbench/actions/runs/46993076451); squash-merged as 01c9d2c6f37da00b1cca3d571bb58c234449d695. Actual candidate log confirms Prepare baseline, fractional XY, Undo, previews and opt-in/overlap refusal. Extend only the real Prepare regression to the previously independent disjoint affine witness: anchor (205,135), yaw +30 degrees and XYZ scales (0.75,1.25,0.8), compare the independently specified world matrix and deposition, fixed sibling, preview invalidation and both previews, then undo six field changes to the moved pose and two to the original pose with a reslice at each. Existing bounded two-level convex meshes, fixed 0.2 mm/no-raft profile, isolation and no-export gates remain unchanged. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved; no upstream implementation copied. CI pending. No runtime admission expansion, engine rebuild, public activation, full-profile/native G-code parity or print approval.


## 2026-12-03: accepted sloped Prepare affine; bounded multilevel section witness

PR #409 passed [candidate #46995704511](https://github.com/temesotejam/layer-workbench/actions/runs/46995704511), including the actual Prepare oblique affine and two-stage Undo log; squash-merged as 5794495a4d570e9419103958b8cdf4d02f2e8cf7. Introduce a separate CI-only convex section variant for 3–8 distinct vertex heights (existing 60 facet/32 vertex caps, nondegenerate end caps and closed outward convex topology); preserve the two-level runtime witness and all existing archive/pose/slice gates. Independently construct a three-ring square mesh with a wider middle ring and compare analytic corners and area at caps, on both slopes, and at the middle vertex plane, including positive nonuniform affine scaling. Refuse concave waist, open/duplicate/inward mesh and verify the old two-level witness still refuses the new fixture. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending. No native multilevel slice yet, no runtime admission expansion, engine rebuild, public activation, native G-code parity or print approval.

## 2026-12-03: accepted multilevel geometry; isolated real-WASM baseline deposition

PR #410 passed [candidate #47011333802](https://github.com/temesotejam/layer-workbench/actions/runs/47011333802); squash-merged as 07dc14dbf5ef8796f2d597289ff65ca69abd3074. Actual log confirms analytic section corners/area on both slopes and the middle plane, affine and invalid mesh controls. Add independent Python-authored three-ring square fixtures (12 and 14 mm tall, 40 total facets), verify native import and session export against independently extracted ordered world facets and object partition, then slice only in the CI-owned isolated localhost session using both existing private flags. Separate multilevel deposition oracle retains the fixed 0.2 mm/no-raft midpoint assumption and 0.3 mm endpoint containment; additionally require independent XY extent agreement within 1 mm at print Z=2,6,10 mm to refuse center-only or missing-wider-ring deposition. Unit controls also reject missing layers, overheight paths, and the old two-level oracle admitting the new mesh. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved; no upstream implementation copied. CI pending. No runtime archive/pose/Prepare admission expansion, engine rebuild, public activation, raw G-code export, native full-profile/G-code parity or print approval.


## 2026-12-03: accepted multilevel baseline; same-session affine edit experiment

PR #411 passed [candidate #47014897163](https://github.com/temesotejam/layer-workbench/actions/runs/47014897163); squash-merged as 1d6334ed43323f7195dd3d6b4a17e3b9640bece4. Actual Chrome log confirms independent forty world facets, continuous fixed-layer deposition and three sampled extents. Extend only the CI-owned isolated session with fractional XY translation (+25.5,+15.25 mm), disjoint 30-degree Z rotation and positive nonuniform XYZ scale (0.75,1.25,1.1), plus two-stage restore. Independently compute transformed world facets, reject stale geometry and deposition, check fixed sibling summaries, 13.2 mm expected height and layer counts 56/62/66, and compare restored numeric summaries. Preserve 0.2 mm/no-raft midpoint and extent tolerances, existing runtime two-level admission, no raw G-code export. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed. CI pending; no engine rebuild, public activation, arbitrary 3MF, native full-profile/G-code parity or print approval.


## 2026-12-03: accepted multilevel affine edit; separate bounded pose guard

PR #412 passed [candidate #47026166616](https://github.com/temesotejam/layer-workbench/actions/runs/47026166616); squash-merged as 011210001f1e875db453414db3a0fec122522553. Actual Chrome log confirms same-session fractional XY, oblique XYZ scale, two-stage restoration, forty world facets, extent samples and stale pose refusal. Share the existing bounded upright pose projection implementation through a separate CI-only multilevel wrapper, leaving the original two-level entry point strict. Add independent affine geometry, restored source, fixed sibling, bed/clearance, overlap, shear, reflection, lift, fixed-layer grid, key order and duplicate-key controls; apply the guard before the CI-owned native relay and compare to independently calculated affine coordinates. This is not archive admission; the multilevel deposition witness additionally requires all three fixed sample heights. Pinned upstream PrintObjectSlice.cpp midpoint and AGPL-3.0 LICENSE.txt checked; no upstream code copied. CI pending. No engine rebuild, runtime admission expansion, public activation, native parity, raw G-code export or print approval.

## 2026-12-03: accepted multilevel pose guard; separate canonical Core archive witness

PR #413 passed [candidate #47034727354](https://github.com/temesotejam/layer-workbench/actions/runs/47034727354); squash-merged as 11cb1a0b038bea403e3a0751c3e0e995cf06a509. Real Chrome log confirms independent multilevel pose checks, forty world facets, deposition extents, restoration and invalid pose refusal. Add a separate CI-only multilevel canonical ZIP/XML witness with pinned OPC routing, direct mesh topology, exact ordered world facets and pose binding. Equal end caps are allowed only when a different intermediate vertex-plane section exists; preserve the two-level path and its existing restrictions. Snapshot bounded input bytes and witnesses before the first asynchronous operation. Add real Chrome regression for canonicalization idempotence, DEFLATE/XML repack equivalence, caller mutation, reversed order, stale valid pose, truncated ZIP and old gate refusal, then feed the verified canonical bytes to the existing native session. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt reviewed; no upstream code copied. CI pending. No runtime owner/Prepare admission expansion, engine rebuild, public activation, raw G-code export, full-profile/native G-code parity or print approval.


## 2026-12-03: accepted multilevel archive; isolated session owner proof

PR #414 passed [candidate #47039023474](https://github.com/temesotejam/layer-workbench/actions/runs/47039023474), [isolated Chrome #47039023566](https://github.com/temesotejam/layer-workbench/actions/runs/47039023566), [archive audit #47039023485](https://github.com/temesotejam/layer-workbench/actions/runs/47039023485) and [native browser #47039023633](https://github.com/temesotejam/layer-workbench/actions/runs/47039023633); squash-merged as a0ef59d5c28ac80694376ac64b58f623e4dc2035. Introduce separate privateMultiLevelCoreSlice=1 probe-only owner gate with existing isolation/edit/slice flags, canonical ordered multilevel archive and independent pose witnesses, extent-aware deposition and local parsed preview only. Real candidate test compares repacked fixture owner baseline, fractional XY and restoration to independent native session summaries; rejects default/two-level/conflicting/Prepare route access and closes after implicit edit attempt. Fixed 0.2 mm/no-raft midpoint and three extent samples remain diagnostic limits. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. CI pending; no Prepare admission, public activation, engine rebuild, arbitrary 3MF, native G-code parity or print approval.


## 2026-12-03: accepted multilevel owner; isolated Prepare translation and Undo

PR #415 passed [candidate #47050088972](https://github.com/temesotejam/layer-workbench/actions/runs/47050088972), [isolated Chrome #47050089331](https://github.com/temesotejam/layer-workbench/actions/runs/47050089331), and [archive audit #47050088960](https://github.com/temesotejam/layer-workbench/actions/runs/47050088960); squash-merged as 3e975727a4c3bd5ad8b0d2c01eee45711fd184ae. Candidate log confirms repacked source, baseline/XY/restore extent evidence and stale-session closure. Admit the already verified multilevel owner on isolated Prepare root/index only with engineLab and existing private edit/slice/multilevel flags; preserve all archive, pose, extent and conflicting-mode checks. Add actual Prepare regression with repacked three-ring fixture against independent baseline, fractional XY and two Undo steps, fixed sibling, both previews and invalidation, missing/conflicting flag and overlap refusal. Keep Prepare-without-engineLab refusal in probe test. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. CI pending. No arbitrary 3MF admission, public activation, engine rebuild, raw G-code export, native parity or print approval.


## 2026-12-03: accepted multilevel Prepare translation; affine UI regression

PR #416 passed [candidate #47058148934](https://github.com/temesotejam/layer-workbench/actions/runs/47058148934), [isolated Chrome #47058148818](https://github.com/temesotejam/layer-workbench/actions/runs/47058148818), and [archive audit #47058148758](https://github.com/temesotejam/layer-workbench/actions/runs/47058148758); squash-merged as 3e27b5aa7b49fccc8e2b3e703f5c44750d098084. Actual candidate log confirms Prepare baseline, fractional XY, Undo, both previews and opt-in/overlap refusal. Extend only the Prepare regression to the independently verified multilevel affine pose at (205,135), yaw +30 degrees and XYZ scales (0.75,1.25,1.1). Compare the independently specified 4x4 world matrix and all deposition summaries including sampled extents, fixed sibling, preview invalidation and both previews, then undo six field edits to the moved pose and two to the original pose with reslice at each. Existing bounded 3–8-level convex geometry, fixed 0.2 mm/no-raft and no-export gates unchanged. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved; no upstream code copied. CI pending. No runtime admission expansion, engine rebuild, public activation, arbitrary 3MF, native parity or print approval.


## 2026-12-03: accepted multilevel Prepare affine; bounded concave L section witness

PR #417 passed [candidate #47060431756](https://github.com/temesotejam/layer-workbench/actions/runs/47060431756), including the actual Prepare nonuniform affine and two-stage Undo log; squash-merged as 5367744cf3dbf239b92084aa88734d326aa16c62. Add a separate CI-only orthogonal, constant-section L prism witness (12 vertices, 20 triangles, two Z planes), with all four notch orientations, outward faces, paired directed edges, side and cap coverage, and independent analytic area 112 mm² for the fixture. Check the entire extrusion chord by splitting at grid lines, not just endpoints: a chord crossing the missing quadrant must fail even if both endpoints are inside. Test mirrored orientations, invalid meshes, out-of-height strokes, immutable captured geometry, and unchanged convex rejection. Pure JavaScript preflight passed independently, excluding the imported old convex module; repository/browser CI pending. Initial upstream retrieval failed under the former owner; the pinned OrcaSlicer/OrcaSlicer PrintObjectSlice.cpp midpoint code and AGPL-3.0 LICENSE.txt were subsequently retrieved and reviewed. No upstream implementation copied. The browser candidate test invokes the concave checks explicitly. No runtime admission, native concave slice, arbitrary concave mesh, engine rebuild, public activation, G-code export or print approval.


## 2026-12-03: accepted concave L geometry; isolated real-WASM deposition baseline

PR #418 passed [candidate #47069124096](https://github.com/temesotejam/layer-workbench/actions/runs/47069124096), including the actual independent L section and notch chord refusal log; squash-merged as 70b6eb265d55cc1868ef8d7fcbd4075844f8433b. Add separate Python-authored, opposite-notch orthogonal L meshes (12 and 14 mm height, areas 112 and 152 mm², 40 total facets). Verify native import and session export world facets and partition, then invoke the existing bounded synthetic profile and native WASM slice only in the CI-owned isolated localhost session. Inspect parsed planar deposition centerlines from Z=1 mm on the fixed 0.2 mm grid, with full chord containment in exactly one region and three 1 mm extent samples. Synthetic G-code controls reject a notch-crossing chord, overheight, missing layer and center-only paths. This is not a general concave slicer, exact curved path/firmware interpreter, full profile or print safety proof. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt retrieved; no upstream code copied. CI pending; no runtime admission, engine rebuild, public activation or raw G-code export.


## 2026-12-03: accepted concave baseline and E precision; same-session orthogonal L edit

PR #419 passed candidate #47078901120 and was merged as 0eb21a11299c797994f2ca156c7d438fbd02203c. PR #420 passed preview #47079881664, isolated Chrome #47079881629 and native CLI #47079881832, then squash-merged as b3b0d9b549adbb3122f0fbe6037e09cecbdc6c29. Extend only the independent CI-owned two-L session with fractional XY translation (+25.5,+15.25), an exact +90 degree Z rotation and positive XYZ scale (1.25,0.75,1.1) at (205,135), and two-stage restoration. Compare all 40 world facets and partition, independent orthogonal L deposition and sample extents, 56/62/66 layer expectations, unchanged sibling, stale geometry and stale deposition refusal, and restored summaries. Quarter-turn preserves the orthogonal oracle; general oblique concave sections still unverified. Existing 0.2 mm/no-raft fixed-grid diagnostic and isolation flags retained. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending; no runtime admission, engine rebuild, public activation, raw G-code export, native full-profile parity or print approval.


## 2026-12-03: accepted orthogonal concave reslice; rotated L section oracle

PR #421 passed [candidate #47092692371](https://github.com/temesotejam/layer-workbench/actions/runs/47092692371); squash-merged as dc27a2c63ba2705847abba3cdc1ad7f1b6252b7d. Actual Chrome log confirms opposite-notch L baseline, fractional XY, quarter-turn nonuniform XYZ, two-stage restore, forty world facets, chord containment and stale pose refusal. Add a separate CI-only upright rotated L witness: recover a proper XY frame from a side edge, canonicalize round-off within 1e-8 mm, then reuse the existing strict orthogonal topology and full-chord validator. Independently test analytic area/corners and valid/invalid chords at eight angles with nonuniform scale; reject shear, tilt, open and inward meshes, preserve prior gate. Pinned upstream PrintObjectSlice.cpp midpoint and AGPL-3.0 LICENSE.txt reviewed; no upstream code copied. New CI pending. No real oblique reslice yet, runtime expansion, engine rebuild, public activation, raw G-code export, native parity or print approval.


## 2026-12-03: accepted rotated L section witness; isolated oblique reslice regression

PR #422 passed [candidate #47099856586](https://github.com/temesotejam/layer-workbench/actions/runs/47099856586), including the actual eight-angle independent section and notch chord log; squash-merged as 7fd3aef50434a71cc096af9c54ff4e5e4477157c. Add a separate rotated L deposition entry point sharing the strict fixed-layer, separated-AABB, full chord and sampled extent checks; leave the original orthogonal gate strict. Add rotated synthetic positive, notch-crossing and missing-layer controls, then a CI-owned +30 degree nonuniform XYZ edit and restoration, with independent world facets, unchanged sibling, 62/66 expected layers and stale geometry/deposition refusal. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending; no runtime admission, engine rebuild, public activation, raw G-code export, native G-code parity or print approval.


## 2026-12-03: accepted oblique concave reslice; separate bounded pose guard

PR #423 passed [candidate #47115618252](https://github.com/temesotejam/layer-workbench/actions/runs/47115618252); squash-merged as c6d44ad0bfd8e970f06929bd59acd46d24435287. Actual Chrome log confirms +30-degree nonuniform XYZ concave reslice, full chord and extent evidence, fixed sibling and restoration. Share the bounded upright pose projection via a separate CI-only concave L entry point: strict orthogonal source topology, positive upright affine, rotated notch witness, source/key ownership, 10–20 mm fixed 0.2 mm height, bounded bed and 10 mm AABB clearance. Existing convex entry points retain their original 2 mm minimum and error labels. Test analytic transformed geometry, exact clearance, fixed sibling, invalid poses, old-gate refusal, and snapshot isolation. Check all independent expected coordinates before sending edits to the CI-owned real native relay. The acceptance workflow uses the pinned successful candidate #45284215349, not a newly built artifact. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream code copied. New CI pending; no runtime admission, engine rebuild, public activation, general concave geometry, native full-profile parity, raw G-code export or print approval.


## 2026-12-04 JST: accepted concave pose; separate canonical L Core archive witness

PR #424 passed [candidate #47125940826](https://github.com/temesotejam/layer-workbench/actions/runs/47125940826) and was squash-merged as 539e3aa29aead9104c0d4052f02f1ddbf9c4bab6. Add a separate CI-only constant-section L archive entry point, retaining the two convex gates and their variable-section checks. Reuse canonical ZIP/XML/OPC routing, exact quarter-grid direct mesh and ordered world-facet checks, the strict L topology witness, bounded pose validation and 10–20 mm height. Snapshot inputs before awaiting. Test idempotence, DEFLATE/XML repack equivalence, old convex gate refusal, reversed build order, stale valid pose, truncated ZIP and caller mutation; pass only verified canonical bytes to the existing isolated native concave regression. Pinned upstream Format/bbs_3mf.hpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending; no runtime/Prepare admission, engine rebuild, public activation, raw G-code export, native G-code parity or print approval.

## 2026-12-04 JST: accepted concave archive; isolated bounded L session owner

PR #425 passed [candidate #47134501762](https://github.com/temesotejam/layer-workbench/actions/runs/47134501762), archive audit #47134501788, isolated Chrome #47134501901 and native CLI #47134502147; squash-merged as 8309799d77e2dc41beb8759f198791905fc34dad. Add a separate `privateConcaveLCoreSlice=1` mode for the isolated engine-probe only, not Prepare. Reuse the canonical L archive, independently projected pose, world-facet/partition guards, rotated L chord and extent witness, and bounded local preview. The owner regression compares baseline, +30 degree nonuniform XYZ and restored deposition to the independent raw-session results; rejects old/default modes, six conflicting flags, Prepare even with engineLab, and unsynchronized slicing with session closure. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream code copied. New CI pending; no engine rebuild, public activation, raw G-code export, general concave geometry, full native G-code parity or print approval.


## 2026-12-04 JST: accepted concave owner; bounded L Prepare admission

PR #426 passed [candidate #47142166622](https://github.com/temesotejam/layer-workbench/actions/runs/47142166622), [isolated Chrome #47142166656](https://github.com/temesotejam/layer-workbench/actions/runs/47142166656) and [archive audit #47142166728](https://github.com/temesotejam/layer-workbench/actions/runs/47142166728); squash-merged as 2091f5429f954a1549f8c26476217fadd23428db. Actual candidate log confirms owner preview, independent oblique affine and restored deposition, conflicting-mode refusal and stale-session closure. Allow the same bounded L owner on isolated Prepare root/index only with engineLab, edit, slice and L flags; preserve all independent archive, pose, full chord and extent gates. Actual UI regression exercises repacked archive, fractional XY, +30 degree nonuniform XYZ and two-stage Undo, fixed sibling, preview invalidation, both previews, missing L/engineLab and conflicting flag refusal, overlap and no download. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending; not general concave 3MF, native full-profile/G-code parity, public activation or print approval. No engine rebuild.


## 2026-12-04 JST: accepted concave Prepare; independent rectangular through-hole witness

PR #427 passed [candidate #47154360992](https://github.com/temesotejam/layer-workbench/actions/runs/47154360992), isolated Chrome #47154360983 and archive audit #47154361276; squash-merged as 331f346fc2e22bc3415aa267b2158302b758e76b. Actual candidate log confirms explicit concave L Prepare baseline, fractional XY, oblique nonuniform affine, two-stage Undo, independent deposition, both previews and missing/conflicting flag and overlap refusal. Add a distinct CI-only orthogonal rectangular annulus witness: sixteen vertices, thirty-two oriented triangles, exactly one complete diagonal choice per cap/wall quad, off-center rectangular inner ring and full-chord open-hole intersection. Test analytic 272 mm² section, both diagonal variants, tangent/boundary strokes, crossing chords, bad winding, filled hole, invalid topology and old gate refusal. Pinned upstream PrintObjectSlice.cpp (ExPolygons/slice_mesh_ex) and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. This is a narrow synthetic section test, not general polygon or mesh validation, native through-hole slicing, runtime admission, engine rebuild, public activation, raw G-code export, native G-code parity or print approval. CI pending.


## 2026-12-04 JST: accepted rectangular hole section; real isolated baseline

PR #428 passed [candidate #47172980743](https://github.com/temesotejam/layer-workbench/actions/runs/47172980743), including its independent annulus section log; squash-merged as f1b7b1b88b9914cd65c02d5b08a34995ab03cdb2. Add two independently authored rectangular annulus Core meshes, 64 world triangles, areas 272/296 mm² and heights 12/14 mm. Reuse the bounded planar deposition centerline checks with a separate rectangular-hole entry point. Synthetic positive, hole-crossing chord and missing-layer controls precede a real isolated raw WASM session on the existing pinned artifact. Require independent world facets and partition, 56/66 interior layers and sampled outer extents. This is not a proof of deposited bead width or full inner-wall coverage, arbitrary hole shapes, transform/edit, full native G-code parity, runtime admission, public activation or print approval. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending; no engine rebuild or raw G-code export.


## 2026-12-04 JST: accepted rectangular through-hole baseline; sampled inner-edge coverage

PR #429 passed [candidate #47183630868](https://github.com/temesotejam/layer-workbench/actions/runs/47183630868); squash-merged as 03fff95882d8534e4069fea396dbcea96a81d3fe. Real isolated Chrome log confirms 64 world facets, fixed-layer continuity and full chord hole exclusion. The previous oracle accepted an outer-only synthetic path. Add a separate CI-only stricter entry point requiring at least 90% union of projected parallel positive-deposition centerline intervals on the material side within 1 mm of each of four inner edges at Z=2,6,10 mm, for both fixtures. Duplicate intervals cannot increase coverage. Controls include outer-only, one missing sampled edge, repeated half-edge and full split strokes. Retain the original oracle and its height/outer extent/full chord guards. The actual pinned WASM baseline now emits per-edge coverage ratios only. Pinned upstream PrintObjectSlice.cpp (ExPolygons/slice_mesh_ex) and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. Pure coverage helper controls passed; browser CI pending. This is sampled centerline evidence, not continuous closed perimeter topology, all-layer inner wall coverage, bead width, arbitrary holes, native G-code parity or print safety. No runtime admission, engine rebuild, public activation or raw G-code export.


## 2026-12-04 JST: accepted sampled inner-edge coverage; rectangular annulus affine relay regression

PR #430 passed [candidate #47194136079](https://github.com/temesotejam/layer-workbench/actions/runs/47194136079); squash-merged as 3aa7fc8af1012e6614a60b97ebc3fb136df31d55. The isolated Chrome log confirms full chord exclusion and sampled inner-edge coverage. Extend the CI-only raw relay to move the first rectangular annulus +25.5/+15.25 mm, then apply a quarter-turn and positive XYZ scales 1.25/0.75/1.1 at a separated anchor. Independently compute expected 64 world facets and partition for baseline, move, affine and two restoration steps; reject stale geometry and deposition; retain the existing fixed-layer and sampled inner-edge gates, expect 255/296 mm² and 62/66 interior layers after affine, and compare restored deposition with the prior states. This uses the existing pinned candidate and private localhost flags only; no new runtime admission, general rotated-hole support, all-layer perimeter guarantee, native full-profile/G-code parity, public activation, raw G-code export or print approval. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. Browser CI pending; no engine rebuild.


## 2026-12-04 JST: accepted orthogonal hole affine regression; oblique rectangular hole witness

PR #431 passed [candidate #47202403660](https://github.com/temesotejam/layer-workbench/actions/runs/47202403660) and was squash-merged as eb3004ec3db9ca450606a16d63a801d3a68ced37. Add a separate rotated rectangular-hole entry point using the existing rigid side-edge frame recovery, four coordinate values per axis, exact cap/wall topology, and local-frame inner-edge coverage. Preserve the strict orthogonal and L gates. Snap projected mesh coordinates and hole stroke endpoints only within 1e-8 mm. Test eight angles, analytic 255 mm² after nonuniform XY, all outer/inner corners, boundary and hole-crossing strokes, missing edge and duplicated half-edge rejection with real preview parser on synthetic oblique G-code, and shear/tilt/open/reversed mesh refusal. Independent V8 extracted hole controls passed (unrelated convex rejection stubbed; full repository/Chrome CI pending). Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. No real oblique WASM reslice yet, runtime admission, public activation, engine rebuild, raw G-code export, arbitrary hole shapes, native full-profile parity or print approval.


## 2026-12-04 JST: accepted rotated annulus oracle; oblique real WASM relay regression

PR #432 passed [candidate #47212625736](https://github.com/temesotejam/layer-workbench/actions/runs/47212625736); squash-merged as 04db2d784dcf4395420a129a782b60ce1de1ff23. Extend the CI-only raw rectangular annulus relay with a +30 degree positive nonuniform XYZ (1.25/0.75/1.1) pose after the existing quarter-turn and restoration. Independently project all 64 world facets, require separable groups, reject stale facets and stale deposition in both directions, use the new rigid-frame chord and sampled inner-edge oracle only for the oblique pose, and require 255/296 mm², 62/66 interior layers, fixed sibling deposition evidence and exact restored deposition. Coverage order is normalized for the rigid-frame sibling only. The old orthogonal gate is unchanged. Pinned upstream PrintObjectSlice.cpp (ExPolygons/slice_mesh_ex) and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. Browser CI pending; no runtime admission, public activation, general holes, all-layer bead/perimeter guarantee, raw G-code export, native desktop G-code parity, print approval or engine rebuild.


## 2026-12-04 JST: oblique annulus real Chrome coverage failure and quantization regression

[Candidate #47224727019](https://github.com/temesotejam/layer-workbench/actions/runs/47224727019) failed in the new oblique wall oracle at print Z=2, after independent world-facet checks. Pinned upstream `src/libslic3r/GCodeWriter.hpp` declares XYZ digits 3 (standard), 4 (high precision); `GCodeWriter.cpp` rounds emitted coordinates. The earlier 1e-5 mm normal-difference gate did not model that output precision. A parsed synthetic 30-degree fixture at 3 decimal places reproduces the same coverage failure with the old oracle. Bound only the rotated witness's normal-difference tolerance by sqrt(2)*0.001+1e-8 mm (two endpoint rounding errors); keep the orthogonal default, material-side distance, full-chord exclusion and >=90% union coverage unchanged. Add 3/4 decimal controls for valid inset perimeter paths, missing/duplicated half-edge, 0.01 mm nonparallel stroke and hole crossing; emit failed group and coverage ratios. Isolated V8 execution of the rectangular-hole controls with the real parser and real convex rejection passed after modification; not a full repository or browser run. This establishes an oracle precision defect, not yet the sole cause of the real WASM failure. PR #433 stays unmerged pending real Chrome; no new runtime admission, public activation, print approval or engine rebuild. Upstream AGPL-3.0 license checked; no upstream implementation copied.

## 2026-12-04 JST: accepted quantized oblique annulus reslice; independent bounded pose guard

PR #433 passed [candidate #47235937295](https://github.com/temesotejam/layer-workbench/actions/runs/47235937295) and [final-head candidate #47235973935](https://github.com/temesotejam/layer-workbench/actions/runs/47235973935); squash-merged as 35f8e053c5062d16cb23763cc998f619bdb7bb4d. Actual Chrome log confirms 30-degree nonuniform XYZ, sampled inner-edge coverage, independent facets, stale pose refusal, fixed sibling and restoration. Add a separate CI-only rectangular annulus pose entry point with strict orthogonal source and rotated section witnesses, fixed layer grid, 10–20 mm height, positive upright affine and 10 mm AABB clearance. Check all independently calculated coordinates before raw relay sync. Tests cover baseline, affine, fixed sibling, snapshot ownership, bed/clearance, invalid matrices, key order and duplicates, and old gate refusal. The complete rectangular-hole test function passed 305 assertions in an independent V8 harness using the fetched actual geometry and parser modules and a local assertion shim; not a full Node/Chrome run. Pinned upstream PrintObjectSlice.cpp (ExPolygons/slice_mesh_ex) and AGPL-3.0 LICENSE.txt retrieved; no upstream implementation copied. CI pending. No archive or runtime admission expansion, public activation, engine rebuild, raw G-code export, native desktop G-code parity or print approval.


## 2026-12-04 JST: accepted rectangular annulus pose guard; isolated archive witness

PR #434 passed [candidate #47243791495](https://github.com/temesotejam/layer-workbench/actions/runs/47243791495) and was squash-merged as af1098b4d0fa948a0391e9d4a11cc92d63a9e54e. Introduce a separate CI-only rectangular-hole Core archive entry point using the existing isolated dual-opt-in ZIP/XML normalization, literal routing verification, ordered world-facet comparison and the accepted bounded pose guard. Validate the exact outer and inner topology with the rectangular-hole witness and require constant outer and inner sections, 10–20 mm height, fixed layer grid, outward cap winding and clearance. The previous convex, multilevel and concave-L gates remain unchanged. Add real Chrome controls for DEFLATE/XML repack equivalence, idempotence, snapshot ownership, old gates, swapped and stale ordered witnesses, missing facet and truncated archive refusal. The existing actual 64-facet WASM relay and deposition checks now consume only the canonical archive. V8 syntax compilation of both changed scripts passed (module imports stripped for compilation only); local Git DNS failed, full Node and Chrome tests pending. Pinned upstream src/libslic3r/Format/3mf.cpp and AGPL-3.0 LICENSE.txt retrieved for reference; no upstream implementation copied. No runtime or Prepare admission, arbitrary holes, public activation, raw G-code export, print approval, desktop G-code parity or engine rebuild.


## 2026-12-04 JST: accepted rectangular annulus archive; isolated bounded owner

PR #435 passed [candidate #47251023542](https://github.com/temesotejam/layer-workbench/actions/runs/47251023542), archive audit #47251023534, isolated Chrome #47251023543 and native CLI #47251023584; squash-merged as ba7bb31565310c0e2c44c3daa533de57bb10edf0. Add a separate probe-only `privateRectangularHoleCoreSlice=1` owner under isolated localhost dual opt-in, retaining canonical annulus archive, bounded pose, independent world facets and partition, full chord exclusion, fixed-layer continuity and sampled inner-edge coverage. Select orthogonal or oblique deposition witness from geometry before slicing; never retry failed deposition with another witness. Compare baseline, 30-degree nonuniform XYZ and restoration to the separate raw-session oracle; require local preview, no raw G-code, old/default/conflicting/missing flags and non-probe routes rejected, including Prepare with engineLab, and unsynchronized slice closes session. Pinned upstream PrintObjectSlice.cpp and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. CI pending; no Prepare admission, public activation, native full-profile/G-code parity, print approval or engine rebuild.

## 2026-12-04 JST: accepted rectangular annulus owner; explicit isolated Prepare integration

PR #436 passed [candidate #47253380677](https://github.com/temesotejam/layer-workbench/actions/runs/47253380677), isolated Chrome #47253380698 and archive audit #47253380725; squash-merged as 883590fa9d032c026ebbe3b9f32da46316cc2da5. Actual candidate log confirms isolated annulus owner baseline, oblique nonuniform XYZ, restoration, raw relay deposition equality, preview and stale-session closure. Extend only the explicit rectangular-hole owner to the isolated Prepare route with engineLab=1 and both private flags; preserve localhost/COOP/COEP, strict archive/pose, conflicting mode and unknown route refusal. Add actual Prepare regression for independent baseline, fractional XY, +30-degree nonuniform XYZ, two-stage Undo, sibling stability, both previews, missing flags and overlap refusal; verify raw G-code download remains unavailable. Pinned upstream PrintObjectSlice.cpp (ExPolygons/slice_mesh_ex) and AGPL-3.0 LICENSE.txt retrieved; no upstream implementation copied. V8 syntax compilation of changed scripts with imports removed for compilation only passed; actual Node/Chrome CI pending. No public activation, arbitrary holes, native desktop G-code parity, print approval or engine rebuild.


## 2026-12-04 JST: accepted rectangular-hole Prepare; resume full-profile gap reduction

PR #437 passed [candidate #47263097670](https://github.com/temesotejam/layer-workbench/actions/runs/47263097670), isolated Chrome #47263097860 and archive audit #47263097510; squash-merged as 028de1c8ac8d27e89f3bc3e4dd28e6e6b1d390aa. Actual Chrome log confirms baseline, fractional XY, oblique nonuniform affine, two-stage Undo, both previews and missing/conflicting flag and overlap refusal, no G-code export. Resume profile parity work: pinned upstream PrintConfig.cpp declares reduce_infill_retraction as coBool, GCode.cpp uses it only for eligible non-perimeter travel inside internal regions with sparse infill enabled. The pinned CR-10 chain has 0 -> 1 -> 1. Forward only exact serialized scalar 0/1 in the existing restricted localhost process path; preserve absence and explicit child override. Add parser, inheritance, mocked native-json application and real pinned profile assertions. AGPL-3.0 LICENSE.txt reviewed; no upstream code or original profile files copied. CI pending; no actual engine retraction behavior, native/WASM equality, public activation, print approval or engine rebuild claimed.


## 2026-12-04 JST: accepted reduce-infill-retraction; three independent solid/bridge controls

PR #438 passed [pinned profiles #47267019855](https://github.com/temesotejam/layer-workbench/actions/runs/47267019855) and [isolated Chrome #47267019858](https://github.com/temesotejam/layer-workbench/actions/runs/47267019858); squash-merged as 4245fa1dfa3fad59f42c1bfa5b1d8d9e1b9d39cd. Add exact scalar 0/1 forwarding for detect_narrow_internal_solid_infill, thick_bridges and thick_internal_bridges. Pinned upstream PrintConfig.cpp declares each coBool; Fill/Fill.cpp independently chooses narrow internal concentric infill and thick bridge flow by surface type. The CR-10 child explicitly pins 1/0/1, absent in both ancestors. Preserve absence, independent overrides and invalid-token rejection, add mocked native-json forwarding and real pinned profile assertions. 108 isolated V8 checks using actual modified parser/resolver with imports removed passed; not a full Node or Chrome run. AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. Runtime toolpath effects, effective full profile parity, public activation and print approval remain unverified. No engine rebuild.


## 2026-12-04 JST: accepted solid/bridge bools; external bridge scalar units

PR #439 passed pinned profiles #47280601226 and isolated Chrome #47280601318; squash-merged as 3471d0f97172f808c630306f034b70fea032aff9. Pinned PrintConfig.cpp declares bridge_angle coFloat 0..180 degrees (0 automatic, 180 zero absolute direction), bridge_density coPercent 10..125. The selected CR-10 child explicitly pins 0 and 100%; both parent records omit them. Preserve explicit percentage units and the zero sentinel via shared strict scalar parser; reject vectors and invalid ranges. Add parser, inheritance, mocked native-json and actual pinned fixture assertions. 46 isolated V8 parser/family assertions passed; full Node/Chrome pending. AGPL-3.0 LICENSE.txt consulted; no upstream implementation or raw profile copied. No engine path-effect proof, full-profile parity, public activation, print approval or engine rebuild.


## 2026-12-04 JST: accepted external bridge units; native acceleration vectors

PR #440 passed pinned profiles #47282442880 and isolated Chrome #47282442875; squash-merged as cce0709e7af545aa56b4d517e6f6ad0cc7d737ba. Pinned upstream PrintConfig.cpp declares six absolute nullable coFloats (default/travel/initial-layer/outer-wall/inner-wall/top-surface acceleration) and three nullable coFloatsOrPercents (bridge/sparse/internal-solid acceleration). GCode.cpp reads nozzle-specific values; relative bridge acceleration refers to outer-wall acceleration, other two to default acceleration. CR-10 official chain checked at the pinned upstream commit. Convert only explicit scalar or one-slot input into native one-slot vectors; preserve zero and percent units; reject nil, multi-slot, nested and out-of-range tokens. Local diagnostic ceilings 20000 mm/s² and 200%, not printer limits. Parser, family, mocked native-json and pinned fixture regression added. 201 independent V8 checks of actual modified parser and family resolver passed; full Node/Chrome pending. AGPL-3.0 license checked; no upstream implementation or raw profile copied. No actual acceleration-command parity, public activation, print approval or engine rebuild.


## 2026-12-04 JST: accepted acceleration forwarding; independent syntax-only audit

PR #441 passed pinned profiles #47293432738 and isolated Chrome #47293432629; squash-merged as b3f744060b1738685ded447e89a36534a719bbb3. Independent read-only audit now recognizes exact scalar-to-single-nozzle-vector syntax for the nine source-pinned acceleration keys (six coFloats, three coFloatsOrPercents). Keep all raw differences and parity/print flags unchanged. Reject changed values, units, unrelated keys, nil, multiple slots and local out-of-range values. Pinned PrintConfig.cpp and AGPL-3.0 LICENSE.txt rechecked; no upstream implementation copied. 829 independent V8 assertions across the existing and new audit suite passed using a lightweight assertion shim; full Node and real-profile CI pending. No new option forwarding, engine behavior proof, public activation or engine rebuild.


## 2026-12-04 JST: accepted acceleration syntax audit; executable command witness

PR #442 passed [pinned profiles #47301098173](https://github.com/temesotejam/layer-workbench/actions/runs/47301098173); squash-merged as 63773bdba26c3047e72396b1129852bdcb8cb298. The log reports machine/process/filament 15/12/2 syntax-only hints and zero unexplained raw differences; 104/424 keys overlap, 320 remain unforwarded. Add an independent CI-only executable acceleration command witness based on pinned upstream GCodeWriter.cpp (M204 P/S and Klipper ACCEL forms) and GCode.cpp (outer-wall role selection and first-layer precedence). In the existing isolated Chrome two-STL scene, change only outer_wall_acceleration from 137 to 263 mm/s² with other settings fixed. Require repeated matching executable commands, cross-absence of the other target, and at least 12 genuine tagged outer-wall XY extrusion strokes in each slice. Ignore comments, metadata, travel-only M204 T and machine-limit commands; synthetic negative controls reject stale, missing, malformed and single startup-only evidence. Seven independent V8 command-witness controls passed; browser CI pending. The command response gate does not associate each motion with modal acceleration, prove physical acceleration, native full-profile equality, print safety or public WASM readiness. Diagnostic targets chosen to avoid typical caps, not verified machine capabilities. Pinned AGPL-3.0 license reviewed; no upstream implementation copied, no engine rebuild or public activation.


## 2026-12-04 JST: accepted executable acceleration response; tagged modal witness

PR #443 passed [isolated Chrome #47315833204](https://github.com/temesotejam/layer-workbench/actions/runs/47315833204), squash-merged as 8913c40bae05e32c509558caec2cf34082df9663. Actual log shows 132 expected executable commands per slice, zero cross-target commands, 536 tagged outer-wall strokes per slice. New CI-only modal witness uses opt-in parser source-line provenance, scans the bounded pinned GCodeWriter.cpp M204 P/S/T and Klipper ACCEL subset in original file order, checks first-layer 500 and subsequent outer-wall 137/263 mm/s², rejects overwritten/unknown values, and requires at least two later layers. Pinned upstream GCode.cpp first-layer precedence and role selection, GCodeWriter.cpp, and AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. Ten synthetic V8 checks using actual modified parser/auditor passed with an assertion shim; full Node/Chrome CI pending. Source-line metadata is off by default; no public engine activation, firmware simulation, physical acceleration, effective full-profile parity, print approval or engine rebuild claimed.


## 2026-12-04 JST: accepted outer-wall modal witness; relative infill role witness

PR #444 passed isolated Chrome #47325520588, preview #47325520617 and native CLI #47325520522; squash-merged as c1c218dcbb0ecf7a9a8339b779f340214b13d072. The actual Chrome log confirms 8 first-layer and 528 later outer-wall strokes (66 later layers) in each case, zero modal mismatches or unknowns. Extend the same CI-only modal tracker to exact `Sparse infill` and `Internal solid infill` roles; anchor first-layer classification to actual outer-wall deposition because infill may start later. Reject absent anchors, pre-anchor paths, malformed or skipped arc motion and missing role evidence. Pinned GCode.cpp resolves both infill percentages against default acceleration; ExtrusionEntity.cpp confirms exact role tags. With default 500 and outer-wall 137, test 40%/60% then 70%/60% and 40%/50% separately, demanding that the unchanged role retain its setpoint. Synthetic controls and actual Chrome tests added. AGPL-3.0 LICENSE.txt checked; no upstream code copied. No public activation, engine rebuild, physical acceleration, native full-profile equivalence or print approval. Real Chrome validation pending.


## 2026-12-04 JST: accepted relative infill modal witness; bridge reference regression

PR #445 passed [isolated Chrome #47326680292](https://github.com/temesotejam/layer-workbench/actions/runs/47326680292) and was squash-merged as 3eb6c15b8f1721f56d4a4d3b759ca036dc03b88b. Actual log confirms 5971 sparse and 843 internal-solid later-layer G1 deposition strokes per case, zero mismatches across three cases. Pinned upstream GCode.cpp and ExtrusionEntity.hpp confirm external and internal bridge infill share the outer-wall acceleration percentage reference (not default). Reuse the real watertight arch with default/first-layer acceleration 500, outer 400, bridge 50%; independently vary bridge to 75% and outer to 300, expecting 200/300/150 mm/s² respectively. Require exact bridge and internal bridge tags, actual modal positive-E planar G1 strokes, unchanged tagged deposition sequence and normal outer-wall control. A bridge may occur on just one Z plane; require at least 12 later strokes and one later plane for each bridge role, keep existing outer/infill thresholds and refuse unsupported role strokes. Add 11 synthetic controls and ensure auditor-only edits trigger browser CI. Independent V8 controls using actual parser and auditor passed; full Node/Chrome pending. Pinned AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. No new profile forwarding, physical acceleration, effective full-profile or native parity, public activation, print approval or engine rebuild.

## 2026-12-04 JST: accepted bridge modal witness; bounded process jerk vectors

PR #446 passed [isolated Chrome #47342735727](https://github.com/temesotejam/layer-workbench/actions/runs/47342735727) and was squash-merged as 5231f4052cc2dd9f21f52df8e25e2e575752b744. Actual log confirms 103 external and 176 internal bridge later-layer strokes per case, zero mismatches across 200/300/150 mm/s² cases and unchanged tagged deposition sequence. Pinned upstream PrintConfig.cpp declares seven nullable absolute process jerk coFloats and initial_layer_travel_jerk as nullable coFloatsOrPercents relative to travel_jerk. GCode.cpp uses first-layer and feature precedence and firmware-specific writer commands. The pinned CR-10 child sets all seven absolute jerk values to 8; the relative key is absent from its chain. Preserve explicit one-slot numeric/percent units; reject nil, multiple slots, unknown keys and invalid input. Local diagnostic ceilings 100 mm/s and 200%, not machine limits. Add independent syntax-only audit, parser, inheritance, mocked native-json and real pinned profile controls. No default synthesis, machine jerk limit forwarding, junction deviation forwarding, actual jerk-command parity, full-profile equality, public activation, print approval or engine rebuild. AGPL-3.0 LICENSE.txt consulted; no upstream implementation copied. CI pending.

## 2026-12-05 JST: accepted jerk vectors; close partial-deposition witness gap

PR #447 passed pinned profiles #47352498211 and isolated Chrome #47352498358; squash-merged as a923afb0a0a93042e862790bb5223f3e8b95c4d4. Actual pinned profile log reports machine/process/filament 16/79/16 overlapping keys (111/424 total), 313 not forwarded and zero unexplained raw representation differences. Before adding a jerk command witness, close a false-positive path in the existing acceleration audit: valid linear subsets previously hid rendered arcs and nonplanar extrusion for outer wall and infill, and skipped malformed/arc motion for outer wall. Apply the existing bridge-only unsupported-role guard to all roles; apply skipped-motion guard to outer wall as well. 15 independent V8 cases using the actual parser and auditor passed (three positive and twelve negative cases; eight negatives had incorrectly passed before). Retain original role thresholds and limited G1 scope; this does not expand arc support, change generated G-code, establish native/firmware equivalence or prove print safety. Pinned upstream source retrieval was unavailable during this run; no upstream implementation or licensing changes. Real Chrome regression pending. No engine rebuild or public activation.


## 2026-12-05 JST: accepted omitted-deposition guard; ambiguous modal control spellings

PR #448 passed [isolated Chrome #47362294188](https://github.com/temesotejam/layer-workbench/actions/runs/47362294188) and was squash-merged as b01986fd8595446e3276e93323b1f88464b3edf6. The preview parser accepts leading-zero G words, compact line numbers and parenthetical comments, but the CI-only acceleration witness could retain an earlier setpoint when a later unit/control word used those spellings. Detect such unit and acceleration writes and invalidate the witness; do not broaden the accepted print command grammar. Require a plain metric reset and a fresh recognized acceleration command before certifying subsequent deposition. Eight reproduced false positives and five valid controls: all 13 pass after the change in independent V8 with actual parser/auditor; formal isolated Chrome pending. This is a limited diagnostic fix, not firmware interpretation. Pinned upstream files could not be retrieved in this run, so new jerk semantics were not implemented; no upstream code copied, profile transfer changes, engine rebuild, public activation, print approval or native equivalence claimed.


## 2026-12-05 JST: accepted ambiguous acceleration control fix; outer-wall jerk witness

PR #449 passed isolated Chrome #47367459241; squash-merged as 48e50885fbf5dca5544cc3f59e9ea1e32a0d4ea0. Pinned upstream GCodeWriter.cpp (set_jerk_xy and set_accel_and_jerk), GCode.cpp role and first-layer precedence, and AGPL-3.0 LICENSE.txt retrieved again. Add CI-only modal jerk witness for outer-wall planar positive-E linear strokes: strict M205 equal X/Y (optional Z/E), M207 X and Klipper SQUARE_CORNER_VELOCITY forms, invalidation on ambiguous writes and unit changes. Reuse the established deposition and provenance guard; no change to ordinary preview. Two real Chrome cases change only outer_wall_jerk 2 to 3 mm/s, initial layer 4, other process jerks 5; clamp or missing evidence fails rather than weakening the test. 22 independent V8 synthetic controls passed using actual parser and auditor; actual Chrome pending. No physical motion, general firmware semantics, full-profile equivalence, native parity, print approval, public activation or engine rebuild claimed.


## 2026-12-05 JST: accepted outer-wall jerk witness; machine-limit variant shape audit

PR #450 passed isolated Chrome #47383637384; squash-merged as 7bfaea59e95ffc3bbb2a241c6ed7d202bb43363f. The actual log confirms 8 initial and 528 later outer-wall strokes per case (66 later planes), zero unknown/mismatch for 2 and 3 mm/s. Pinned PrintConfig.cpp declares machine limits as coFloats and explicitly lists two-variant options; GCodeWriter.cpp selects stride two with offset zero (current print mode TODO), and GCode.cpp uses a separate machine-limit emission gate. The pinned CR-10 ancestor has flat single and two-slot arrays while the child stores 15 limits as two comma-pair rows, including distinct slots for E speed, retract acceleration and XY jerk. Add CI-only missing-key shape classification for this exact option family, without flattening or selecting a variant. Keep raw differences, coverage counts, unsupported keys and parity flags unchanged; do not expose values. Synthetic malformed, differing and repeated-row controls added. AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. No native deserialization equivalence, new forwarding, public activation, engine rebuild or print approval claimed. CI pending.


## 2026-12-05 JST: accepted machine shape audit; raw WASM machine-limit wire witness

PR #451 passed [pinned profiles #47397400678](https://github.com/temesotejam/layer-workbench/actions/runs/47397400678); squash-merged as 6eba94c835cca503cc4e96d2376229342f03e5e6. Actual pinned log retains 111/424 overlap and 313 missing, with all 15 machine-limit shapes classified (11 equal-slot, 4 distinct-slot repeated pairs). Pinned OrcaSlicer Config.cpp JSON array deserialization, PrintConfig.cpp stride-2 normal/silent normalization and GCodeWriter.cpp normal-mode extraction and print-acceleration clamp were consulted; also Hiosdra/OrcaWasm bridge/slicer.cpp at 60a09e04f1990be39c8f6f35dffef1a2c9e224c4 confirms compatibility init may silently skip options. Add CI-only direct API experiment with four synthetic variants: repeated comma-pair rows, equivalent flat vector, silent-only change, normal-slot change. Require modal outer-wall commands 137/137/137/263 mm/s² with the unchanged 100 mm/s² first-layer control and 500 requested normal acceleration. Real candidate validation pending. No public adapter changes, automatic flattening, new forwarded profile keys, physical-motion proof, print approval, engine rebuild or full-profile equality. AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied.


## 2026-12-05 JST: accepted raw cap witness; restricted extruding-cap forwarding only

PR #452 passed [isolated Chrome #47399366648](https://github.com/temesotejam/layer-workbench/actions/runs/47399366648); squash-merged as 3ebfeef3602baa416485ef6184e191acb7632b0c. Actual log: four cases each 4 initial and 396 later outer-wall strokes across 99 later layers, zero unknown/mismatched strokes. Use that empirical evidence and the preceding pinned source review for exactly one machine key: machine_max_acceleration_extruding. Retain verbatim two identical pair rows or four repeated flat string slots, positive bounded 0 < value <= 20000 mm/s² (local ceiling only). Other shapes stay unsupported in resolver; direct init rejects them before session creation. Nearest explicit definition wins; no inherited fallback when child is unsupported. The real pinned CR-10 child and mock init transport have dedicated assertions; route the existing four-case browser probe through resolver and restricted init. No other machine cap, full native deserialization equivalence, print readiness or public activation claimed. Fresh upstream retrieval failed in this run; no new upstream semantics inferred or code copied. CI pending, no engine rebuild.


## 2026-12-05 JST: accepted restricted extruding cap; separate travel cap experiment

PR #453 passed [pinned profiles #47417936383](https://github.com/temesotejam/layer-workbench/actions/runs/47417936383) and [isolated Chrome #47417936365](https://github.com/temesotejam/layer-workbench/actions/runs/47417936365), squash-merged as 3f89284a56030464fd0c067ab2c7eac2dc4f8792. Actual logs retain 400 outer-wall strokes per case with zero mismatches and 112/424 overlapping keys, 312 unforwarded, zero unexplained raw representation differences. Pinned GCodeWriter.cpp lines 100, 162-166, 433-454 establish separate Marlin 2 travel acceleration and M204 T output; GCode.cpp lines 10523-10566 establish initial and short-travel precedence; PrintConfig.cpp declares machine_max_acceleration_travel as coFloats. Add CI-only raw travel cap wire probe for the same four normal/silent cases, with requested travel and outer acceleration 500, initial-layer travel 100 and independent print cap 389. Require the travel setpoint on bracketed planar XY travel at deposited planes and the independent outer-wall print setpoint; unsupported command spellings invalidate evidence. Eight synthetic V8 checks used actual parser/auditor and passed; real Chrome remains pending. No travel-key forwarding in the restricted adapter, general firmware simulation, physical acceleration, full native parity, print approval, public engine activation or engine rebuild. Pinned AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied.

## 2026-12-05 JST: logical-layer travel audit after failed diagnostic

PR #454 diagnostic run [47431513741](https://github.com/temesotejam/layer-workbench/actions/runs/47431513741) failed: all four conditions had two strokes at later physical Z with M204 T100, neither adjacent deposition at the same plane, neither E word nor active wipe marker. Pinned GCode.hpp on_first_layer() uses logical layer id and bottom_z, GCode.cpp emits layer tags and selects travel acceleration using that logical state, and GCodeProcessor.cpp defines both exact layer marker variants. Physical Z alone can misclassify first-layer lifted XY as a future layer; reproduce that failure using the actual parser. Require explicit marker groups with one monotonically increasing corroborated deposition plane each, reject missing/ambiguous anchors, and test every bracketed planar XY stroke including off-plane travel (also when not coincident with a deposition plane). Retain at least one first and 12 later on-plane travel strokes across at least two later logical layers; zero mismatches still mandatory, no tolerance or removal of failing strokes. Bounded numerical off-plane evidence (no XY or raw G-code). 19 independent V8 assertions passed; actual Chrome pending, real cause still conditional on the new evidence. No new forwarded key, production activation, engine rebuild, physical acceleration, native parity or print approval. Pinned AGPL-3.0 LICENSE.txt checked; no upstream implementation copied.


## 2026-12-05 JST: accepted logical-layer travel witness; restricted travel cap forwarding

PR #454 passed [isolated Chrome #47440895082](https://github.com/temesotejam/layer-workbench/actions/runs/47440895082), squash-merged as eac62924423f226f8c91204c6e7eb82d73f736db. Each of four cases had 3 first-layer and 372 later travel strokes, 197 off-plane strokes, 100 corroborated layer markers, zero unknown/mismatched strokes; the two first-layer lifted XY strokes at Z=0.6 used T100. Independent outer-wall print control: 400 strokes per case, zero mismatches. Pinned GCodeWriter.cpp and AGPL-3.0 LICENSE.txt rechecked; actual pinned CR-10 travel cap pair rows are ["500,500","500,500"]. Expand only machine_max_acceleration_travel with the existing repeated-pair/repeated-flat positive bounded wire validator (20000 mm/s² local diagnostic ceiling, not printer rating). Preserve nearest definition even if unsupported, keep print/travel independent, reject invalid direct init before session creation. Add inherited/mocked-init/real pinned controls and remove raw injection from existing real WASM witness so it exercises the restricted resolver and init. New CI pending; no other cap forwarding, physical-motion proof, native G-code equality, print approval, production activation or heavy engine rebuild.


## 2026-12-05 JST: accepted restricted travel cap; retract envelope emission witness

PR #455 passed [pinned profiles #47453448719](https://github.com/temesotejam/layer-workbench/actions/runs/47453448719) and [isolated Chrome #47453448726](https://github.com/temesotejam/layer-workbench/actions/runs/47453448726); squash-merged as c8b3da704b1bb208fa1addbe3c56d27219b6065f. Pinned upstream GCode.cpp (print_machine_envelope, lines 5433–5505) emits the Marlin 2 combined M204 P/R/T only behind emit_machine_limits_to_gcode, using normal slots of the physical tools in use. PrintConfig.cpp defines retract acceleration as coFloats and the emission gate as coBool; GCodeWriter.cpp later emits separate P/T commands. Add a raw CI-only localhost witness for four repeated pair/flat normal/silent cases and one disabled gate. Require exactly one combined pre-layer command with independent P389/T457 controls and R137 or R263, or zero R commands with emission disabled; reject ambiguous/duplicate/late commands and require layer markers. Report counts only, never raw G-code. Twelve synthetic V8 assertions using the actual new helper passed. Real candidate CI pending. No production adapter key additions, physical acceleration, print approval, native full-profile equality, public activation or engine rebuild. Pinned AGPL-3.0 LICENSE.txt reviewed; no upstream code copied.


## 2026-12-05 JST: accepted retract envelope witness; restricted retract-cap forwarding

PR #456 passed [isolated Chrome #47460859168](https://github.com/temesotejam/layer-workbench/actions/runs/47460859168), squash-merged as 3314adfa04d9e8d2275108dcbfdde0876890bfbd. Actual log: four enabled cases each one matching pre-layer combined M204, zero unexpected, 100 layer markers; disabled case zero R commands and 100 markers. Pinned upstream GCode.cpp confirms the emission gate also emits M201/M203/M205 and junction deviation from other machine options. Do not forward that gate yet, because those options remain unverified. Extend only machine_max_acceleration_retracting using the existing witnessed pair/flat validator, nearest definition and 20000 mm/s² diagnostic ceiling. Pinned CR-10 child explicitly contains ["500,1000","500,1000"] and emission gate "1"; preserve the cap, report the gate unsupported, and reject direct gate injection at the restricted adapter. Route the real five-case CI witness through restricted profile resolution/init with only the gate and Marlin 2 flavor explicitly set by the isolated diagnostic. Add resolver, mocked-init and pinned profile assertions. AGPL-3.0 LICENSE.txt rechecked; no upstream implementation copied. CI pending; no full envelope equivalence, physical motion proof, native parity, public activation, print approval or engine rebuild claimed.


## 2026-12-05 JST: accepted restricted retract cap; eight-axis envelope witness

PR #457 passed [pinned profiles #47467138711](https://github.com/temesotejam/layer-workbench/actions/runs/47467138711) and [isolated Chrome #47467138619](https://github.com/temesotejam/layer-workbench/actions/runs/47467138619); squash-merged as 243a5527fc10598993285a5f4878c6f2c3323d98. Actual logs report machine/process/filament overlap 19/79/16 (114/424), 310 unforwarded, zero unexplained raw differences, and all five restricted retract-envelope cases with 100 layer markers each and no unexpected R commands. Pinned GCode.cpp print_machine_envelope emits Marlin 2 M201/M203 with rounded normal-slot values for X/Y/Z/E (RRF speed factor differs); PrintConfig.cpp lists these eight machine keys among variant-2 options. Reuse the existing five local isolated slices to inject eight raw diagnostic keys with distinct normal/silent values, pair/flat equivalents, silent-only and normal changes, and disabled emission. Require exactly one canonical pre-layer command per type and all four values per command, or zero when disabled; reject duplicates, late and ambiguous writes. Seventeen independent V8 synthetic controls passed; real Chrome pending. No new restricted profile forwarding, general firmware parser, motion/print approval, native parity, public activation or heavy build. Pinned AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied.


## 2026-12-05 JST: accepted axis witness and strict comparator; restricted eight-axis forwarding

PR #458 passed [isolated Chrome #47473164395](https://github.com/temesotejam/layer-workbench/actions/runs/47473164395), with all five cases, 100 layer markers each, one matching M201/M203 each when enabled and zero when disabled. PR #459 passed comparator and native CLI 3MF browser CI (#47473704646, #47473704643), squash-merged as 72b32bdf51f7822e3640501591cb75d5010de825. Extend the restricted resolver/init allowlist by eight witnessed axis acceleration and speed keys only, preserve repeated pair/flat tokens and nearest explicit definition, apply positive local ceilings 20000 mm/s² and 2000 mm/s (not printer ratings). Pinned CR-10 child source and GCode.cpp envelope normal-slot/rounding and AGPL-3.0 LICENSE.txt rechecked. Add pinned, inherited and mocked-init controls; reuse the five real WASM cases through the restricted path without raw axis injection. Keep machine-limit emission gate and jerk options unsupported; the explicit localhost CI-only gate remains. CI pending; no physical motion, full native parity, print approval, public activation or engine rebuild claimed.


## 2026-12-05 JST: accepted axis forwarding; machine jerk envelope witness

PR #460 passed [pinned profiles #47483227135](https://github.com/temesotejam/layer-workbench/actions/runs/47483227135) and [isolated Chrome #47483227164](https://github.com/temesotejam/layer-workbench/actions/runs/47483227164); squash-merged as 824147230badcae3a241f2201ebe2e5498b1570b. CI reports machine/process/filament overlap 27/79/16 (122/424), 302 unforwarded, zero unexplained raw differences, and all five axis cases with one correct M201/M203 when enabled, none disabled, 100 layer markers each. Pinned GCode.cpp (5499–5505), GCodeWriter.cpp set_jerk_xy, PrintConfig.cpp (variant-2 list) and AGPL-3.0 LICENSE.txt reviewed. Add four raw CI-only jerk keys to the same five isolated slices, with fractional distinct normal/silent values. Audit exactly one canonical pre-layer M205 XYZE when enabled, none disabled; distinguish legitimate XY-only adjustments and J commands, reject malformed or duplicate full writes. 18 independent V8 synthetic controls passed; actual browser CI pending. No new restricted jerk forwarding, junction deviation witness, motion clamp proof, print approval, native parity, public activation or heavy build claimed.


## 2026-12-05 JST: accepted jerk envelope witness; restricted four-axis forwarding

PR #461 passed [isolated Chrome #47484947217](https://github.com/temesotejam/layer-workbench/actions/runs/47484947217); squash-merged as 005dcd3d3da33aca013bb8878b982afe4697ac76. Actual logs show four enabled cases each one matching M205 XYZE, no unexpected writes, and 100 layer markers per case; disabled case none. Pinned GCode.cpp emits two-decimal normal-slot jerk values; PrintConfig.cpp declares coFloats in mm/s. Pinned CR-10 child has repeated pair rows X/Y 10,8, Z 0.4,0.4, E 5,5. Extend only four witnessed jerk keys through the restricted resolver and init, preserving repeated pair/flat tokens and nearest explicit definition; positive local diagnostic ceiling 100 mm/s, zero/unwitnessed shapes remain unsupported. Add inherited, mocked-init and pinned fixture checks and use the existing five real WASM cases via restricted transfer rather than raw jerk injection. Keep junction deviation and emission gate unsupported; the latter can also emit input shaping. No physical motion or print safety, full native parity, public activation or engine rebuild claimed. Pinned AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. CI pending.


## 2026-12-05 JST: accepted jerk forwarding; explicit junction deviation witness

PR #462 passed [pinned profiles #47493359377](https://github.com/temesotejam/layer-workbench/actions/runs/47493359377) and [isolated Chrome #47493359360](https://github.com/temesotejam/layer-workbench/actions/runs/47493359360); squash-merged as bb21320dc2303d0461d3636c8ba702d0658c0cfd. CI reports machine/process/filament overlap 31/79/16 (126/424), 298 unforwarded and zero unexplained raw differences. Five jerk cases passed with 100 layer markers each; J commands occurred once with emission enabled and not when disabled, but their values were not yet independently checked. Pinned upstream GCode.cpp print_machine_envelope, GCodeWriter.cpp set_junction_deviation and PrintConfig.cpp (coFloats 0–0.3 mm, variant-2 list) confirm the Marlin 2 positive-only three-decimal J behavior. Add raw localhost CI-only pair/flat normal/silent values 0.037/0.083 mm, silent-only and normal changes, disabled emission and one additional zero-normal slice. Explicitly disable input shaping for this probe. Require exactly one canonical pre-layer M205 J with correct value when positive and enabled, otherwise no J; reject ambiguous, duplicate and late writes. 24 independent V8 assertions passed; actual Chrome pending. Pinned CR-10 chain uses legacy marlin and has no explicit junction deviation in the three inspected files; this synthetic Marlin 2 witness is not evidence of CR-10 firmware equivalence. AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied. No new restricted key, production activation, print approval, native parity or heavy rebuild.


## 2026-12-05 JST: accepted junction witness; restricted explicit junction deviation forwarding

PR #463 passed [isolated Chrome #47496172506](https://github.com/temesotejam/layer-workbench/actions/runs/47496172506), squash-merged as 471ee6aea46997cf2578162957d345fc3c79ac16. Actual log: six cases, 100 layer markers each, four exact positive J commands and zero in both disabled/zero controls, no unexpected commands. Pinned PrintConfig.cpp declares 0–0.3 mm and GCodeWriter.cpp emits positive values at three decimals. Extend only explicit machine_max_junction_deviation through the shared restricted resolver/init wire validator: repeated pair/flat forms, zero allowed only for this key, exact three-decimal representability (trailing zeroes retained), no fallback for an invalid child. The pinned CR-10 legacy Marlin chain lacks this key; assert no synthesized default, so the 126/424 selected-chain overlap is not expected to change. Reuse the six real browser cases through restricted resolution/init; the emission gate and input shaping remain CI-only overrides. No physical motion, native parity, print approval, public activation or heavy rebuild claimed. AGPL-3.0 LICENSE.txt rechecked. CI pending.


## 2026-12-05 JST: accepted explicit junction forwarding; firmware-specific input shaping envelope witness

PR #464 passed [pinned profiles #47504370209](https://github.com/temesotejam/layer-workbench/actions/runs/47504370209) and [isolated Chrome #47504370198](https://github.com/temesotejam/layer-workbench/actions/runs/47504370198), squash-merged as cfc4155869af43ab9800f178d48a05335869825c. Actual logs: 126/424 overlap, 298 unforwarded, zero unexplained raw representation differences; six junction cases with 100 layer markers each and no unexpected writes. Pinned GCode.cpp print_machine_envelope (5433–5522) places input shaping behind the Marlin/RRF-only machine envelope gate, excludes legacy Marlin, and emits only X for RRF or both axes for Marlin 2 except Disable; GCodeWriter.cpp (641–724) specifies frequency/damping formats and the separate Klipper writer branch; PrintConfig.cpp (5569–5618) declares bool, enum and scalar float keys. Thus the Klipper writer alone is not proof that ordinary slicing emits a command. Add nine isolated raw native-json witness cases: positive and explicit Disable for Marlin 2/RRF, Marlin 2 shaping and envelope gates off, RRF Default zero X with nonzero Y, legacy/Klipper excluded. Require ordered canonical commands before first layer, no unexpected writes and layer markers, report counts only. 26 independent synthetic V8 controls passed with the actual new auditor. Preserve the six existing restricted envelope cases, no new restricted keys or public activation. Real Chrome CI pending; no firmware execution, print approval, native parity or engine rebuild claimed. Pinned AGPL-3.0 LICENSE.txt reviewed; no upstream implementation copied.


## 2026-12-05 JST: accepted firmware-specific shaping witness; restricted scalar forwarding

PR #465 passed [isolated Chrome #47509429417](https://github.com/temesotejam/layer-workbench/actions/runs/47509429417), squash-merged as 7e9b53b273f529fb03d381809436f89666732b56. Actual log: nine cases, 100 layer markers per case, five matching commands across the four emitting cases, zero unexpected commands and five no-emission controls. Pinned upstream PrintConfig.cpp (5569–5618), GCodeWriter.cpp (641–724) and AGPL-3.0 LICENSE.txt rechecked. Forward six explicitly defined scalar keys through restricted inheritance/init only, retaining exact strings, bool 0/1, the three witnessed type tokens (Default/ZVD/Disable), 0–1000 Hz at exact two-decimal output precision and 0–1 damping at exact three-decimal output precision. Other enum values and invalid children remain unsupported, no fallback or synthesized settings; direct init rejects unwitnessed inputs. Pinned CR-10 chain has no explicit shaping keys, so its selected-chain overlap remains 126/424. Reuse nine real browser cases through restricted resolution/init without raw shaping injection; flavor and machine-envelope gate remain explicit isolated CI overrides only. Add inherited, mocked-init and pinned absence controls. Independent V8 validation of the scalar helper passed 48 cases; full CI pending. No physical firmware execution, full native parity, public activation, print approval or heavy engine rebuild claimed.


## 2026-12-05 JST: accepted restricted shaping forwarding; combined firmware envelope witness

PR #466 passed [pinned profiles #47511335251](https://github.com/temesotejam/layer-workbench/actions/runs/47511335251) and [isolated Chrome #47511335219](https://github.com/temesotejam/layer-workbench/actions/runs/47511335219), squash-merged as 356ea3190ecb19e8e03698a07a585e4ec64a5545. Actual Chrome log: all nine shaping cases with 100 layer markers per case and no unexpected commands. Pinned GCode.cpp print_machine_envelope (5433–5522) and GCodeWriter.cpp acceleration, jerk and junction writer branches confirm RRF M203/M566 use mm/min, legacy Marlin emits print acceleration in the travel slot, RRF M204 has P/T without R, and only Marlin 2 emits a positive junction deviation. Audit the ordered full machine envelope in the existing nine shaping slices and two additional disabled-envelope slices (RRF, legacy Marlin); require exact commands before the first layer, distinguish canonical single-acceleration and XY-only adjustments, reject extra/late/malformed envelope commands. 32 independent V8 controls using the new auditor passed. Actual Chrome pending; the fixture remains synthetic single-tool with explicitly set diagnostic firmware and envelope gate. No change to the restricted adapter or public activation; do not enable gate forwarding until the relevant explicit options and firmware-specific defaults are proven safe. No physical motion, print approval, native full-profile equality or heavy engine rebuild claimed. Pinned AGPL-3.0 LICENSE.txt rechecked; no upstream implementation copied.

## 2026-12-05 JST: accepted combined firmware envelope witness; atomic restricted controls

PR #467 passed [isolated Chrome #47517260317](https://github.com/temesotejam/layer-workbench/actions/runs/47517260317), squash-merged as 2f027c411b40d0a1087648ea2c6db3b9ad5020e0. Pinned GCode.cpp (5433–5522), PrintConfig.cpp and AGPL-3.0 LICENSE.txt rechecked. Permit the explicit flavor and emission switch only as an atomic pair in a complete single-tool restricted bundle: all 16 witnessed machine limit vectors and all six witnessed shaping scalars must be explicitly present and valid, even when the selected firmware or disabled gate does not use every option. No default synthesis or invalid-child fallback. Only marlin, marlin2 and reprapfirmware tokens and exact string 0/1 are allowed; incomplete official CR-10 still reports both controls unsupported. Direct init rejects partial pairs before session allocation. Route ten existing complete Chrome envelope cases through the restricted resolver/init without raw control injection; retain Klipper as a raw isolated excluded-flavor control. New CI pending. No public activation, full-profile/native parity, physical firmware safety, print approval or heavy engine rebuild claimed.


## 2026-12-05 JST: accepted atomic envelope controls; explicit vs omitted shaping defaults

PR #468 passed [pinned profiles #47521672621](https://github.com/temesotejam/layer-workbench/actions/runs/47521672621) and [isolated Chrome #47521672603](https://github.com/temesotejam/layer-workbench/actions/runs/47521672603), squash-merged as 8fda2b611a6e7bda5345e3708788d0eb53f3b385. Actual Chrome log: eleven cases, 100 layer markers each, 31 matching envelope commands, zero unexpected commands. Pinned upstream PrintConfig.cpp (5569–5618) declares shaping defaults false/Default/0/0/0.1/0.1; GCode.cpp (5433–5522) gates shaping output behind the machine envelope and shaping boolean. AGPL-3.0 LICENSE.txt rechecked. Add three same-WASM paired comparisons (legacy Marlin, Marlin 2, RRF) of omitted shaping keys with isolated raw firmware/gate override versus all six explicit upstream defaults via restricted controls. Require both envelope audits, absent shaping commands, layer markers and identical ordered non-comment command lines on the fixed synthetic single-tool cube. Eight synthetic comparison controls passed independently. Real browser CI pending; this is observational output equivalence only, not proof of native effective configuration equality, not authorization to synthesize defaults or relax the atomic bundle, and not print approval. No changes to public UI or engine build inputs.


## 2026-12-05 JST: accepted shaping omission witness; explicit vs omitted junction default

PR #469 passed [isolated Chrome #47526280250](https://github.com/temesotejam/layer-workbench/actions/runs/47526280250), squash-merged as dfd0d5d3689e8fa75dc8b12f01d9e6f58ec8003d. Actual logs show matching ordered non-comment command counts 6171 (legacy Marlin), 5418 (Marlin 2), 5417 (RRF), zero differences in all three pairs, 100 layer markers per slice and no shaping writes. Pinned PrintConfig.cpp (5444–5452) declares machine_max_junction_deviation as coFloats default 0.01 mm, and GCode.cpp (5433–5522) selects the normal physical-tool slot. Add three same-candidate pairs comparing genuine key omission with explicit repeated default pairs, requiring Marlin 2 M205 J0.010 and no J writes for legacy Marlin/RRF, exact remaining envelope and ordered non-comment commands. Assert actual init key absence/presence; only omitted side uses isolated raw flavor/gate override. Eight independent helper assertions passed; real Chrome pending. AGPL-3.0 LICENSE.txt rechecked. No default synthesis, restricted adapter relaxation, effective full-profile/native equivalence, print approval, production activation or heavy engine rebuild claimed.


## 2026-12-06 JST: accepted junction omission; joint omissions and pinned CR-10 envelope subset

PR #470 passed [isolated Chrome #47533026070](https://github.com/temesotejam/layer-workbench/actions/runs/47533026070), squash-merged as 0878fed9a0430ee448b1d5e1adb2bcfb9aaf3e3a. Actual matching non-comment command counts 6171/5420/5417 (legacy Marlin/Marlin 2/RRF), zero mismatches, 100 layers per slice and one correct Marlin 2 J command. Pinned PrintConfig.cpp and GCode.cpp plus AGPL-3.0 LICENSE.txt rechecked. Add joint omission of all seven previously witnessed defaults versus explicit values in all three firmware modes with the envelope enabled and disabled. In CI only, fetch the existing source-pinned CR-10 fixture outside parity-output and independently check its 15 real explicit machine limit vectors, original legacy flavor/gate and seven absent keys with a paired real WASM test using the same synthetic cube and remaining generic settings. No executable upstream start/end scripts or full profile forwarded. Seven independent joint audit assertions passed; actual Chrome CI pending. No default synthesis, gate relaxation, native parity, physical motion/print approval, production activation or heavy engine rebuild.


## 2026-12-06 JST: accepted joint omission witness; restricted controls for genuinely absent defaults

PR #471 passed [isolated Chrome #47540376443](https://github.com/temesotejam/layer-workbench/actions/runs/47540376443), squash-merged as 825903d46047c96ad3bc35594b9d2659d6b7ee8b. Actual matching non-comment counts: 6171/6167 (legacy Marlin enabled/disabled), 5420/5415 (Marlin 2), 5417/5413 (RRF), 5970 (pinned CR-10 envelope subset); zero differences. Pinned PrintConfig.cpp (5444–5452, 5569–5618), GCode.cpp (5433–5522) and AGPL-3.0 LICENSE.txt rechecked. Relax the restricted atomic flavor/emission gate only when all seven witnessed optional keys are genuinely absent together; continue requiring all fifteen remaining explicit valid vectors. Do not synthesize defaults or treat rejected source values as omitted. Mixed omission and unsupported flavor remain excluded; init revalidates the bundle and rejects unsupported optional source metadata. Route seven existing paired Chrome probes through the restricted path on both sides and test the actual pinned inheritance chain. This is not full effective config equality, native parity, printer safety, public activation or a heavy engine rebuild. New CI pending.


## 2026-12-06 JST: accepted restricted CR-10 envelope; elephant-foot geometry witness

PR #472 passed [pinned profiles #47544298628](https://github.com/temesotejam/layer-workbench/actions/runs/47544298628) and [isolated Chrome #47544298649](https://github.com/temesotejam/layer-workbench/actions/runs/47544298649), squash-merged as 4f1152dcb61944584a5e3bc5bdb912759b06b70d. Actual logs show 33/79/16 overlap (128/424), 296 unforwarded, zero unexplained raw representation differences and seven joint-omission pairs with 39973 matching non-comment commands. Pinned CR-10 child sets elefant_foot_compensation=0.15 mm, elefant_foot_compensation_layers=1; PrintConfig.cpp (1102–1120) declares nonnegative absolute compensation and positive layer count, PrintObjectSlice.cpp (1447–1462) gates on no raft and linearly tapers the offset. AGPL-3.0 LICENSE.txt reviewed. Add two isolated raw native-json slices of the same placed synthetic cube with classic walls, no raft, one compensation layer and zero XY contour/hole offsets; change only amount 0 to 0.15. Audit actual tagged positive-E G1 outer-wall extents at equal Z, require all four first-layer edges inward by 0.15 +/- 0.06 mm and later layers unchanged within 0.02 mm. Five synthetic controls checked on equivalent helper; actual helper and real WASM pending CI. No new restricted profile keys, full-profile equivalence, physical measurement, print approval, public activation or heavy rebuild claimed.


## 2026-12-06 JST: accepted elephant-foot geometry witness; restricted one-layer forwarding

PR #473 passed [isolated Chrome #47550473882](https://github.com/temesotejam/layer-workbench/actions/runs/47550473882), squash-merged as 6ad8324321334eef22410ff23ca86acb7dc9ac4a. Actual first-layer tagged outer-wall bounds 128.225..147.775 mm on both axes became 128.375..147.625 mm; 100 layers each, later bounds unchanged within the witness tolerance. Pinned PrintConfig.cpp (1102–1120), PrintObjectSlice.cpp (1447–1462), CR-10 child amount 0.15/layers 1 and AGPL-3.0 LICENSE.txt rechecked. Admit only scalar absolute amount 0..0.15 mm and layer count 1 through the restricted process path; no vector coercion, percent, fallback, inferred defaults or multi-layer claim. Add inheritance, mocked native transfer, actual pinned profile and isolated actual adapter geometry checks. Raw diagnostic remains as a separate control. New CI pending; no physical dimensional accuracy, native full-profile equivalence, production activation or heavy engine rebuild claimed.

## 2026-12-06 JST: accepted restricted one-layer elephant foot; three-layer taper witness

PR #474 passed [pinned profiles #47554167305](https://github.com/temesotejam/layer-workbench/actions/runs/47554167305) and [isolated Chrome #47554167304](https://github.com/temesotejam/layer-workbench/actions/runs/47554167304), squash-merged as 1b66b86c7b6908405b1231e9d7a32c63ca84f410. Actual restricted adapter G-code shows first-layer outer-wall bounds 128.225..147.775 becoming 128.375..147.625 mm on both axes, 100 layers and unchanged later bounds. Pinned profile audit now 33/81/16 overlap (130/424), 294 not forwarded, zero unexplained raw representation differences. Rechecked pinned PrintConfig.cpp (1102–1120), PrintObjectSlice.cpp (1447–1462) and AGPL-3.0 LICENSE.txt. Add two raw native-json isolated Chrome slices at N=3, same placed classic cube/no raft/zero XY offsets; compare amount 0 vs 0.15 mm. Source formula A*(N-layer_id)/N predicts four-edge inward offsets 0.15/0.10/0.05/0 mm, 0.02 mm tolerance per edge, matched 0.2 mm Z grid and no changes after the third layer. Eight synthetic controls passed on the witness algorithm; actual committed script and real WASM pending CI. Restricted adapter remains limited to one layer; no native parity, printer approval, public activation or heavy engine rebuild.


## 2026-12-06 JST: accepted three-layer taper; restricted 1..3-layer forwarding candidate

PR #475 passed [isolated Chrome #47561634588](https://github.com/temesotejam/layer-workbench/actions/runs/47561634588), squash-merged as 7d2fefe971a24d310d8da35bbb934171327fb81a. The real raw WASM pair has 100 layers each; all four outer-wall edges move inward 0.15/0.10/0.05/0 mm on Z=0.2/0.4/0.6/0.8 mm, unchanged thereafter within 0.02 mm. Pinned PrintConfig.cpp (1102–1120) declares coInt min 1; PrintObjectSlice.cpp (1447–1462) confirms the linear taper; AGPL-3.0 LICENSE.txt rechecked. Propose restricted integer counts 1..3, keeping absolute amount 0..0.15 mm and rejecting fractions, vectors, percentages, and counts above three. Add parser, inheritance and mocked-init/override regressions and actual restricted 2- and 3-layer paired slices, requiring 100 layers and four-edge geometry at each matched Z. Two-layer case is new and must pass CI before merging; no expansion of public activation, native parity, print approval, or engine build inputs. Selected official CR-10 keys unchanged (130/424 previously confirmed).


## 2026-12-06 JST: accepted restricted 1–3 layer elephant foot; signed XY contour witness

PR #476 passed [pinned profiles #47570855912](https://github.com/temesotejam/layer-workbench/actions/runs/47570855912) and [isolated Chrome #47570855883](https://github.com/temesotejam/layer-workbench/actions/runs/47570855883), squash-merged as 616b63d9e86594a08fc97047e7f3626fcd6886e1. Actual restricted two-layer inward offsets 0.15/0.075/0 mm and three-layer 0.15/0.10/0.05/0 mm on all four edges, 100 layers. Pinned upstream PrintConfig.cpp (8544–8558) defines signed scalar mm hole and contour compensation with zero defaults; PrintObjectSlice.cpp (1408–1510) applies separate signed offsets with painting caveats. AGPL-3.0 LICENSE.txt reviewed. Add two CI-only raw native-json slices of the same placed 20 mm classic cube, with no raft, elephant foot and hole offset zero. Compare +0.15 and -0.15 mm contour against existing zero baseline; require all four tagged positive-E G1 outer-wall edges to move by the signed offset within 0.02 mm on each of the same 100 layers. Nine synthetic controls executed against the same audit function, including wrong sign, missing layer, wrong Z, asymmetric offset, NaN and missing strokes. Actual Chrome CI pending. This does not establish hole compensation, multi-material or painted geometry, full desktop parity, physical accuracy, restricted profile forwarding, public activation or print readiness. No heavy WASM rebuild.


## 2026-12-06 JST: accepted signed contour witness; restricted signed contour forwarding

PR #477 passed [isolated Chrome #47575249046](https://github.com/temesotejam/layer-workbench/actions/runs/47575249046), squash-merged as 692a42b87d31082f12ce9e9a6be2a9d7a0a5c557. Actual 100-layer raw witness, both axes: zero span 19.55 mm, -0.15 gives 19.25 mm, +0.15 gives 19.85 mm; all four bounds pass per-layer tolerance. Pinned PrintConfig.cpp (8544–8558), PrintObjectSlice.cpp (1443–1510), all three CR-10 process chain records and AGPL-3.0 LICENSE.txt rechecked. Restrict signed contour to absolute scalar -0.15..0.15 mm with at most 0.001 mm precision (local bound; only endpoints directly witnessed), preserving explicit zero and rejecting ratios, vectors, invalid child and excess precision. Hole remains unsupported. Add parser, inheritance, mocked adapter, pinned profile and actual restricted paired geometry regressions; retain raw witness separately. Expected selected-chain overlap +1, not confirmed until CI. No production activation, physical accuracy, native full-profile equivalence, print approval or heavy rebuild. CI pending.


## 2026-12-06 JST: accepted restricted contour; independent signed through-hole witness

PR #478 passed [pinned profiles #47581259474](https://github.com/temesotejam/layer-workbench/actions/runs/47581259474) and [isolated Chrome #47581259462](https://github.com/temesotejam/layer-workbench/actions/runs/47581259462), squash-merged as 746d09c395bee358e40e27533d75d00a4da7ad7d. Actual restricted signed contour width 19.25/19.55/19.85 mm on both axes at -0.15/0/+0.15 mm, 100 layers; pinned overlap 33/82/16 = 131/424, 293 unforwarded, zero unexplained representation differences. Pinned PrintConfig.cpp (8544–8558) and PrintObjectSlice.cpp (1408–1510) define independently signed contour and hole offsets, with painting caveats; AGPL-3.0 LICENSE.txt rechecked. Add a CI-only watertight 20×20×2 mm square ring with 10×10 mm through-hole, five same-candidate raw native-json slices (zero, hole ±0.15, contour +0.15, contour +0.15 with hole -0.15). Require actual tagged planar positive-E G1 edges for both boundaries at all ten Z levels and independent signed four-edge offsets within 0.02 mm. Thirteen synthetic controls passed against the committed audit functions before CI; actual WASM results pending. The fixture uses single-tool classic walls, no raft, zero elephant foot. No hole forwarding, public activation, physical accuracy, native parity, print approval or heavy rebuild.


## 2026-12-06 JST: accepted independent signed hole witness; restricted hole forwarding candidate

PR #479 passed [isolated Chrome #47583809873](https://github.com/temesotejam/layer-workbench/actions/runs/47583809873), squash-merged as c63520638b675c79a080a3d29b01192571eaa19b. Actual raw 10-layer ring pairs: outer span 19.55 mm at zero and 19.85 mm at contour +0.15; hole span 10.45 mm at zero, 10.15 mm at -0.15, 10.75 mm at +0.15. Combined opposite-signed offsets preserve independent four-edge geometry. All four comparisons passed. Pinned PrintConfig.cpp (8544–8558), PrintObjectSlice.cpp (1408–1510) and AGPL-3.0 LICENSE.txt rechecked. Admit independently signed absolute scalar hole values -0.15..0.15 mm with at most 0.001 mm precision, preserving explicit zero and absence; reject vectors, percentages, out-of-range and malformed children. Retain the raw witness and add five restricted adapter slices with the same ring and zero elephant foot, test independent inheritance, invalid inputs and official zero values. Forty-three direct V8 parser cases passed; full CI pending. Expected selected-chain overlap 132/424, not confirmed until CI. No public activation, engine changes, native full-profile equivalence, painted/multitool geometry or physical printing claim.


## 2026-12-06 JST: accepted restricted signed hole; combined XY and elephant-foot taper witness

PR #480 passed [pinned profiles #47589369343](https://github.com/temesotejam/layer-workbench/actions/runs/47589369343) and [isolated Chrome #47589369359](https://github.com/temesotejam/layer-workbench/actions/runs/47589369359), squash-merged as 6ec1cda80049d983f1a5987cf5e03d4353d81458. Actual restricted ring spans (both axes): outer 19.55/19.85 mm for contour 0/+0.15, hole 10.15/10.45/10.75 mm for -0.15/0/+0.15; all ten layers and four signed comparisons passed. Pinned overlap 33/83/16 = 132/424, 292 unforwarded, zero unexplained raw representation differences. Pinned upstream PrintObjectSlice.cpp (1443–1490) applies signed XY offsets before elephant-foot correction in the single-region branch; ElephantFootCompensation.cpp processes both contours and holes with width-dependent protection. AGPL-3.0 LICENSE.txt rechecked. Add four real WASM slices across raw and restricted routes: (+0.15,-0.15) and (-0.15,+0.15) contour/hole with 0.15 mm elephant foot over three layers. On the thick square-ring fixture only, hypothesize outer signed displacement c-d and hole h+d, where d=0.15*max(0,1-i/3); require all eight edges per layer within 0.02 mm and agreement across routes. Report full layer witnesses; nine new and thirteen prior synthetic auditor controls passed on actual helper. Real Chrome pending. This is a geometric hypothesis, not a general law for narrow features or painted/multi-region objects. No new production settings, engine build change, native parity, physical accuracy or print approval.


## 2026-12-06 JST: accepted combined geometry; absolute and nozzle-relative seam-gap witness

PR #481 passed [isolated Chrome #47595159280](https://github.com/temesotejam/layer-workbench/actions/runs/47595159280), squash-merged as e3a993515f7b0ddc93987ff3735047d96e61e1eb. Actual log confirms both opposite signed XY pairs and three-layer elephant-foot taper on all ten layers, raw and restricted routes agree. For +0.15 contour/-0.15 hole, first/second/third/fourth outer spans are 19.55/19.65/19.75/19.85 mm and hole spans 10.45/10.35/10.25/10.15 mm. Pinned upstream PrintConfig.cpp (6535–6555) defines seam_gap as scalar coFloatOrPercent relative to nozzle diameter with 10% default, and GCode.cpp (6657–6671, 8575–8584) clips regular non-spiral, non-scarf loops. Pinned CR-10 child sets 10%; AGPL-3.0 LICENSE.txt rechecked. Add CI-only raw native-json cube slices with explicit zero gap, 10%, 0.04 mm, 50% on 0.4 mm nozzle. Check all 100 matching Z levels of tagged planar positive-E G1 outer-wall deposition length, require reduction 0.04/0.04/0.20 mm within 0.012 mm and unchanged bounds within 0.02 mm; require absolute and relative 0.04 mm length agreement. Twelve synthetic controls executed against the exact new helpers; real Chrome pending. This is a restricted geometry witness only (classic cube, no scarf, vase, XY or elephant-foot correction); not a seam-placement, actual extrusion strength, full-profile/native equivalence, physical print approval, new production key or engine rebuild claim.


## 2026-12-06 JST: accepted raw seam-gap witness; restricted scalar forwarding candidate

PR #482 passed [isolated Chrome #47602671663](https://github.com/temesotejam/layer-workbench/actions/runs/47602671663), squash-merged as 275229b805f1c380073e390a8ef2249b7e4f5759. Actual tagged outer-wall lengths shortened by 0.04 mm (10% and explicit 0.04) and 0.20 mm (50%), all 100 layers with unchanged bounds within tolerance. Rechecked pinned PrintConfig.cpp (6535–6543), GCode.cpp (8575–8585) and AGPL-3.0 LICENSE.txt. The CR-10 child explicitly sets seam_gap=10%; both process parents omit it. Preserve the native coFloatOrPercent unit through restricted parser, inheritance and manual override; local caps 0..0.20 mm or 0..50%, at most three decimal places, no inferred defaults, vectors or negative values. Twenty-six direct parser controls passed on actual edited source before commit. Add six restricted real WASM slices (zero baseline, 0%, 10%, 0.04, 50%, 0.2), requiring each 100-layer length/bounds witness and raw geometry agreement. The 0% and explicit 0.2 cases are new. Pinned overlap expected 133/424, not confirmed before CI. No claim of general nozzle/geometry or scarf/spiral mode parity, native G-code equality, print approval, public activation or heavy engine rebuild. Full CI pending.


## 2026-12-06 JST: accepted restricted seam gap; small perimeter speed witness

PR #483 passed [pinned profiles #47607318739](https://github.com/temesotejam/layer-workbench/actions/runs/47607318739) and [isolated Chrome #47607318772](https://github.com/temesotejam/layer-workbench/actions/runs/47607318772), squash-merged as 0490a5ea9dc33b54aac835f823b5e1ef8f9e75cf. Actual restricted 100-layer outer-wall length deltas 0/0.04/0.04/0.20/0.20 mm for 0%/10%/0.04/50%/0.2, all raw comparisons pass. Pinned overlap 33/84/16 = 133/424, 291 unforwarded, zero unexplained representation differences. Pinned PrintConfig.cpp (2714–2734) declares nullable per-nozzle coFloatsOrPercents speed and coFloats threshold; libslic3r.h SMALL_PERIMETER_LENGTH computes 2*pi*radius in scaled units; GCode.cpp (8588–8593, 8674–8676) applies the small-loop speed to nonbridge perimeters, percentages relative to outer wall speed. CR-10 child specifies 50% and radius 0; AGPL-3.0 LICENSE.txt reviewed. Add four CI-only raw native-json slices of the existing 20 mm classic cube; radius threshold 0/5/20 mm and 50% or absolute 6 mm/s, normal and first-layer wall speed 12 mm/s, cooling slowdown disabled and volumetric cap raised only inside the diagnostic. Require matched 100 Z layers, unchanged outer bounds and deposited lengths within 0.02 mm, all tagged planar positive-E outer-wall modal F within 1 mm/min of 720 (nonqualifying), 360 (qualifying later layers), first layer 720. Ten synthetic auditor controls passed; actual Chrome pending. This hypothesis is not a measured velocity, profile forwarding, full native parity, print approval, public activation or engine rebuild.

## 2026-12-06 JST: accepted raw small perimeter witness; bounded one-slot forwarding candidate

PR #484 passed [isolated Chrome #47611598722](https://github.com/temesotejam/layer-workbench/actions/runs/47611598722), squash-merged as f25fd75b322553a2baa38a592cad5104578fbad4. Actual 100-layer cube outer path length 78.2 mm, bounds unchanged, modal F 720 mm/min for radius 0/5, 360 for radius 20 with 50% or 6 mm/s after first layer (first layer 720). Rechecked pinned PrintConfig.cpp (2714–2734), GCode.cpp (8588–8593, 8674–8676), CR-10 child scalar 50%/0 and AGPL-3.0 LICENSE.txt. Preserve native one-slot arrays, accept explicit speed 1..12 mm/s or 1..100% and radius 0..20 mm with three decimal places; reject zero speed (native fallback not witnessed), nil, invalid units and multi-slot inputs. Add parser, inheritance, mocked adapter, pinned profile and independent syntax audit regressions. Four real restricted adapter slices check actual forwarded arrays and same 100-layer geometry/modal F against raw baseline. CI-only session wrapper injects exactly the raw cooling/volumetric test controls; no new cooling API or public activation. Full CI pending. Expected overlap 135/424, not confirmed; no full native parity, physical speed or print approval.


## 2026-12-06 JST: accepted bounded small perimeter; independent solid-skin overlap witness

PR #485 passed [pinned profiles #47613974421](https://github.com/temesotejam/layer-workbench/actions/runs/47613974421) and [isolated Chrome #47613974425](https://github.com/temesotejam/layer-workbench/actions/runs/47613974425), squash-merged as b4737f600aa073e0b6bba28f5c0ca566b7ccb720. Actual restricted four 100-layer cube slices: 78.2 mm outer perimeter unchanged, F720 for radii 0/5, F360 for radius 20 with 50% or 6 mm/s after first layer (first layer F720). Pinned overlap 33/86/16 = 135/424, 289 unforwarded, zero unexplained raw representation differences. Pinned upstream PrintConfig.cpp (5042–5053) declares top_bottom_infill_wall_overlap as coPercent default 25%; PerimeterGenerator.cpp (2035–2075) uses it separately from sparse overlap in Classic perimeter generation, with geometry-dependent inset/spacing. All three selected CR-10 process records omit this key; no implicit default forwarding or selected-chain count increase. AGPL-3.0 LICENSE.txt rechecked. Add two CI-only raw native-json slices of the same classic cube at 0%/30% solid-skin overlap, sparse overlap fixed 30%. Require changed unordered top and bottom tagged planar positive-E G1 geometry at 1 um resolution, and identical outer wall and central (Z 5–15 mm) sparse geometry, with nonempty witnesses. Nine synthetic auditor controls passed on exact functions. Real Chrome pending. This is a bounded hypothesis about path geometry, not proof of physical overlap, strength, native equivalence, public activation or print readiness. No engine build inputs changed.


## 2026-12-06 JST: accepted independent solid overlap witness; restricted forwarding candidate

PR #486 passed [isolated Chrome #47618268643](https://github.com/temesotejam/layer-workbench/actions/runs/47618268643), squash-merged as 25df9183c9351c1ab3a2eeef7d3a439d17b56949. Actual top and bottom stroke counts 132→133 each; changed geometry at 1 um resolution, unchanged 1071 mid-height sparse and 400 outer-wall strokes. Pinned PrintConfig.cpp (5042–5053) confirms coPercent relative to inner_wall_line_width and default 25%; AGPL-3.0 LICENSE.txt checked. Admit explicit scalar 0..30% with at most three decimal places, independent sparse overlap, no default synthesis or selected-chain count increase (135/424). Add parser, inheritance, mocked adapter, pinned absence and two isolated restricted real WASM geometry tests; CI-only fixture wrapper keeps raw-only controls out of the adapter. Require both per-role witnesses to match accepted raw geometry exactly at audit resolution. Full CI pending. No physical print approval, native parity, public activation or heavy engine rebuild.


## 2026-12-06 JST: accepted restricted solid overlap; independent fixed skin direction witness

PR #487 passed [pinned profiles #47624682693](https://github.com/temesotejam/layer-workbench/actions/runs/47624682693) and [isolated Chrome #47624682710](https://github.com/temesotejam/layer-workbench/actions/runs/47624682710), squash-merged as d35eaf9557116a4eefce1145f063dd0c499cf53f. Actual restricted solid-overlap witnesses matched raw baseline and candidate exactly at 1 um resolution: top and bottom counts 132→133; central sparse 1071 and outer wall 400 unchanged. Selected-chain overlap 33/86/16 = 135/424, 289 unforwarded, zero unexplained representation differences. Pinned PrintConfig.cpp (3661–3690) defines independent coFloat top_layer_direction and bottom_layer_direction in degrees, with -1 following solid direction; Fill/Fill.cpp (1052–1058) selects fixed angles independently; AGPL-3.0 LICENSE.txt checked. Add three CI-only raw native-json cube slices (top/bottom 0/0, 90/0, 0/90), using the accepted Classic cube witness, fixed sparse direction 45 degrees, model-angle alignment off and ironing off. Compare long tagged planar positive-E G1 strokes at 1 um resolution; selected skin must change dominant axis (at least 80% of stroke length among strokes >=2 mm), unselected skin, central sparse and outer wall multisets must remain identical. Eleven synthetic controls passed on the new auditor. Real Chrome pending. Axis mapping is not asserted to match the input angle convention; no -1 fallback, arbitrary angles, adapter forwarding, physical strength, full native parity, public activation, print approval or engine rebuild claim.


## 2026-12-06 JST: accepted independent fixed skin direction witness; bounded forwarding candidate

PR #488 passed [isolated Chrome #47629280021](https://github.com/temesotejam/layer-workbench/actions/runs/47629280021), squash-merged as 6103148abe5b44da1920e9120af324b360b675e3. Actual top and bottom each independently change from X to Y at 0 to 90 degrees, 49 long strokes and 890.276 mm on the selected axis; other skin, mid-height sparse and outer wall unchanged. Rechecked pinned PrintConfig.cpp (3661–3690), Fill/Fill.cpp (1052–1069), AGPL-3.0 LICENSE.txt and the three selected CR-10 process records (both keys absent). Admit only explicit scalar -1, 0 or 90; -1 is a native default sentinel, not a negative fixed angle. Do not synthesize defaults or accept other angles/vectors. Add parser, inheritance, mocked adapter, pinned absence, four restricted WASM slices compared against exact raw role geometry and two new raw slices checking explicit -1 against omission. Model alignment and ironing controls stay CI-only; no new production activation or engine inputs. Full CI pending; no claim of arbitrary angles, template/model alignment, ironing, native full-profile equivalence, physical print approval or selected-chain count increase (135/424).


## 2026-12-06 JST: accepted restricted cardinal skin directions; noncardinal raw witness

PR #489 passed [pinned profiles #47634011560](https://github.com/temesotejam/layer-workbench/actions/runs/47634011560) and [isolated Chrome #47634011574](https://github.com/temesotejam/layer-workbench/actions/runs/47634011574), squash-merged as 49ea3566bfc0f6c056b62c74a0c5d7e743570cf0. All four restricted geometry cases matched raw; explicit -1/-1 matched omission. Cardinal skins had 49 long strokes and 890.276 mm per selected face; automatic skins had 63 long strokes and about 864.278 mm. Selected-chain overlap 33/86/16 = 135/424, 289 unforwarded, zero unexplained raw representation differences. Pinned PrintConfig.cpp (3661–3690) and Fill/Fill.cpp (1052–1070) confirm scalar fixed angles and separate alignment offset; AGPL-3.0 LICENSE.txt checked. Add three CI-only raw native-json slices using the existing cube and alignment/ironing disabled, at top/bottom 45/0, 0/135 and 22.5/0. For strokes >=2 mm, compare actual unoriented angle modulo 180 degrees with target within 0.5 degrees and require >=80% of long-stroke length aligned, changed selected skin and exact other skin, central sparse and outer-wall multisets at 1 um resolution. Fifteen synthetic controls passed on the exact new functions. Real WASM CI pending; no adapter range expansion yet. This is a bounded geometric hypothesis, not a proof for arbitrary angles, rotated models, ironing, full native parity, print approval, public activation or engine rebuild.


## 2026-12-06 JST: accepted noncardinal skin witness; decimal range forwarding candidate

PR #490 passed [isolated Chrome #47643420939](https://github.com/temesotejam/layer-workbench/actions/runs/47643420939), squash-merged as eece1bbfe025fffb581077932c295793fec6e135. Actual long-stroke length fractions aligned within 0.5 degrees: 1.0 for 45, 135 and 22.5 degrees; 63, 63 and 58 strokes, lengths 864.278, 864.278 and 865.637 mm, other roles unchanged. Rechecked pinned PrintConfig.cpp (3661–3692), Fill/Fill.cpp (1048–1073) and AGPL-3.0 LICENSE.txt. Expand restricted explicit scalar validation to -1 or 0..360 degrees, up to three meaningful decimal places, keeping prior trailing-zero spellings and rejecting fractions below zero, vectors, percentages and nondecimal tokens. Extend parser, inheritance and mocked adapter regressions. CI-only restricted slices compare exact role geometry against the accepted raw three noncardinal cases plus new paired raw/restricted 360/180 and 0.001/359.999 boundary cases; no assumption that periodic angles produce identical ordered paths. Real boundary witnesses pending. No selected-chain count increase, full native parity, model alignment or ironing parity, print approval, public activation or engine rebuild.


## 2026-12-06 JST: accepted decimal skin directions; automatic solid direction witness

PR #491 passed [pinned profiles #47644764552](https://github.com/temesotejam/layer-workbench/actions/runs/47644764552) and [isolated Chrome #47644764542](https://github.com/temesotejam/layer-workbench/actions/runs/47644764542), squash-merged as 5a40c3f3dea43b09da7fc65d4391acd6be2afa5c. All five restricted cases matched raw role geometry, including 360/180 and 0.001/359.999; all selected long-stroke alignment fractions were 1.0 at 0.5 degree tolerance. This tolerance does not establish physical 0.001 degree angular resolution. Selected-chain overlap remains 33/86/16 = 135/424, unforwarded 289, unexplained raw representation differences zero.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp) defines scalar solid_infill_direction, 0..360 degrees, default 45. [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp) distinguishes sparse angle, fixed top/bottom angle, and normal solid angle with optional rotation template. LICENSE.txt checked (AGPL-3.0). Add four CI-only raw cube slices: solid angle 45 or 0 with both skin directions -1 or both fixed 0; sparse angle fixed 45, alignment and ironing disabled, solid template empty. Compare >=2 mm long positive-E skin strokes modulo 90 degrees (allow layerwise perpendicular orientation), >=80% of length within 0.5 degrees; require both automatic skins changed, fixed skins unchanged and exact central sparse/outer-wall geometry in each pair at 1 um. Eleven synthetic controls added, not yet executed independently. Internal solid and bridge roles, rotation template semantics, model rotation and full native parity remain unverified. No adapter forwarding or public activation, no printer-ready claim, no engine rebuild.


## 2026-12-06 JST: accepted automatic solid direction witness; bounded forwarding candidate

PR #492 passed [isolated Chrome #47652079948](https://github.com/temesotejam/layer-workbench/actions/runs/47652079948), squash-merged as baf4b7f15d43c318789a8b08ca9254c13d350e41. Actual automatic skins had 63 long strokes each at 45 degrees and 49 each at 0, all aligned fractions 1.0; fixed skins and central sparse/outer-wall geometry unchanged. Rechecked pinned PrintConfig.cpp and Fill/Fill.cpp and AGPL-3.0 LICENSE.txt. All three pinned CR-10 process records omit solid_infill_direction. Admit only witnessed scalar 0 or 45 degrees with explicit zero inheritance; no synthesized default, negative sentinel, vectors or arbitrary angles. Add parser, inheritance, mocked adapter, pinned absence and four restricted real WASM slices requiring raw role geometry equality. Empty rotation template remains CI-only. No selected-chain count increase expected, no full native parity, internal-solid/bridge/template/model-rotation parity, print approval, public activation or engine rebuild. CI pending.


## 2026-12-07 JST: accepted restricted solid direction; decimal normal direction witness

PR #493 passed [pinned profiles #47657021038](https://github.com/temesotejam/layer-workbench/actions/runs/47657021038) and [isolated Chrome #47657021035](https://github.com/temesotejam/layer-workbench/actions/runs/47657021035), squash-merged as f0c6ef54e8ec9aef4a6ec6a812fdbd4e841feb6d. All four restricted 0/45 degree cases matched raw role geometry (automatic and fixed skins); selected-chain overlap remains 33/86/16 = 135/424, 289 unforwarded, zero unexplained raw representation differences. Rechecked pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L3661-L3669) (scalar 0..360 degrees), [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp#L1047-L1065) (fixed skin priority, normal solid rotation and optional model alignment), and AGPL-3.0 LICENSE.txt. Add six CI-only raw cube slices (22.5, 120, 360 degrees, each with automatic and fixed-zero skins). Require both automatic skin axis-family alignment within 0.5 degrees for at least 80% of long-stroke length, changed automatic geometry for 22.5/120 relative to zero, unchanged central sparse and outer wall and fixed skin role geometry at 1 um. Do not assume 360 and 0 ordered or unordered geometry is identical. Nine synthetic auditor controls executed on the actual helper before commit; actual WASM CI pending. No adapter range expansion yet; internal solid, bridge, nonempty rotation template and model alignment remain untested. No public activation, engine rebuild, native parity or print approval.


## 2026-12-07 JST: accepted decimal solid witness; bounded scalar range forwarding candidate

PR #494 passed [isolated Chrome #47665451233](https://github.com/temesotejam/layer-workbench/actions/runs/47665451233), squash-merged as de7846e745360a59689919f907ceb9fc9c396b5f. Automatic skins at 22.5, 120 and 360 degrees had 58, 61 and 49 long strokes per face, aligned length fractions 1.0; fixed skin and unrelated geometry unchanged; 360 matched zero on this fixture. Rechecked pinned PrintConfig.cpp (3661–3669), Fill/Fill.cpp (1047–1065), and AGPL-3.0 LICENSE.txt. Extend normal solid scalar validation to 0..360 with at most three meaningful decimal places, no negative sentinel, vectors, percent or exponent string. Add parser, inheritance and mocked forwarding tests; six restricted slices compare exact role geometry against accepted raw cases, plus paired raw/restricted 0.001 and 359.999 automatic skin boundary slices. No physical angular precision, internal solid, bridge, template, rotated model, native parity, print approval or public activation claim. Selected-chain overlap count not expected to change. Full CI pending. No engine build inputs changed.


## 2026-12-07 JST: accepted decimal normal solid forwarding; simple rotation list witness

PR #495 passed [pinned profiles #47671685849](https://github.com/temesotejam/layer-workbench/actions/runs/47671685849) and [isolated Chrome #47671685831](https://github.com/temesotejam/layer-workbench/actions/runs/47671685831), squash-merged as 96aa48621408676e8cbcc703eecfec1340c9b4fa. All eight restricted cases matched raw role geometry including 0.001/359.999; selected-chain overlap remains 33/86/16 = 135/424, 289 unforwarded, zero unexplained raw representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L4758-L4782) defines scalar string rotation lists; [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp#L84-L254) uses object-relative layer index modulo list length for plain numeric lists, and fixed skin priority at lines 1047–1065. AGPL-3.0 LICENSE.txt checked. Add four raw CI-only cube slices with solid rotation lists 0,30 and 30,0, both automatic and fixed-zero skins, no raft, alignment or ironing. Audit per-skin-Z 180-degree direction (not axis family), use sorted outer-wall Z levels as layer index for this full-height cube, require at least two observed phases and >=80% long-stroke length within 0.5 degrees; fixed skins, sparse and outer-wall geometry must remain unchanged at 1 um. Eleven synthetic auditor controls passed in preflight. Actual WASM CI pending; no adapter forwarding, internal solid or advanced template syntax, other layer schedules, native parity, print approval, public activation or engine rebuild claim.


## 2026-12-07 JST: accepted raw solid rotation witness; restricted string forwarding candidate

PR #496 passed [isolated Chrome #47678906120](https://github.com/temesotejam/layer-workbench/actions/runs/47678906120), squash-merged as 1766e38216b28c58a51ff6df9276905f484e2b5d. Actual 100-layer cube: object layer indices 0 and 99 use 0/30 or 30/0 respectively; both skins show aligned fractions 1.0, 49 long strokes for 0 degrees and 61 for 30 degrees, while fixed skins and unrelated geometry remain unchanged. Rechecked pinned upstream PrintConfig.cpp (4758–4782), Fill/Fill.cpp (84–254), AGPL-3.0 LICENSE.txt and all three selected CR-10 source process records (key absent). Admit only exact native coString tokens "0,30", "30,0" and explicit empty string (clear/fallback); reject arrays, alternate syntax, whitespace and unverified angles rather than infer semantics. Inherited strings and manual override use the same allow-list; no default synthesized. Align stale scalar direction range metadata with its existing 0..360 validator. Add parser, inheritance, mocked adapter and pinned absence tests plus six actual restricted WASM cases compared at 1 um to the four accepted raw list cases and two empty-template controls. Fixture-only override is omitted when the adapter supplies the template; assert exact forwarded wire string including empty. CI pending; no selected-chain overlap increase expected, no internal-solid/advanced syntax/raft or native full-profile parity, public activation, engine rebuild or printer approval.


## 2026-12-07 JST: accepted restricted solid rotation lists; independent sparse rotation witness

PR #497 passed [pinned profiles #47680149499](https://github.com/temesotejam/layer-workbench/actions/runs/47680149499) and [isolated Chrome #47680149571](https://github.com/temesotejam/layer-workbench/actions/runs/47680149571), squash-merged as dee02f0580c265cb055c4f93c939423ed3ab56ff. All six restricted solid rotation list / explicit clear cases matched raw role geometry; selected-chain overlap 33/86/16 = 135/424, unforwarded 289, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L4758-L4782), [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp#L1037-L1056), FillBase.cpp (454–461), FillRectilinear.cpp (2755–2778) and AGPL-3.0 LICENSE.txt checked. Add four raw CI-only classic cube slices with rectilinear 25% sparse infill, no combination, one multiline and zero anchors, fixed zero skins, empty solid template, sparse rotation empty or 0,30 / 30,0, with base-angle 0/90 override control. Require every observed outer-wall Z in 5–15 mm to have at least four long sparse strokes (>=2 mm), >=80% aligned length within 0.5 degrees of expected object-layer modulo phase, changed phase and unchanged top/bottom/outer-wall multisets at 1 um, and identical selected role geometry when base angle changes under the same template. Ten synthetic controls passed on the actual auditor. Real Chrome pending; no adapter forwarding, advanced syntax, other infill patterns, native desktop parity, physical print approval, public activation or engine rebuild claim.


## 2026-12-07 JST: accepted sparse rotation witness; restricted sparse string forwarding candidate

PR #498 passed [isolated Chrome #47687922893](https://github.com/temesotejam/layer-workbench/actions/runs/47687922893), squash-merged as 25dc007eb6c6d105e9a53a39530c7be8d628580c. Actual 100-layer cube: all 51 central layers (Z 5–15 mm) in each of three candidate cases align 100% within the long-stroke tolerance; 0 degrees yields 13 strokes and 30 degrees yields 15. Reversed phase changes the sparse paths; 0/90 base angle gives identical selected role geometry under the same template; skins and walls are unchanged. Pinned upstream PrintConfig.cpp (4758–4782), Fill/Fill.cpp (1037–1065), AGPL-3.0 LICENSE.txt and all three selected CR-10 process records (key absent) rechecked. Admit only exact native coString values "", "0,30", "30,0", independent of the solid template and base direction; no default synthesized. Add parser, inheritance, mocked forwarding, pinned absence tests and four actual adapter-vs-raw role geometry comparisons, including explicit clear and base-angle override. Rectilinear pattern, density, combination, multiline and anchor fixture values remain CI-only, not admitted through this new setting's forwarding path. Assert exact wire values, reject advanced syntax and arrays. CI pending; no other patterns, arbitrary list semantics, native full-profile parity, public activation, engine rebuild or printer approval.


## 2026-12-07 JST: accepted restricted sparse rotation lists; longer plain-list witnesses

PR #499 passed [pinned profiles #47691917793](https://github.com/temesotejam/layer-workbench/actions/runs/47691917793) and [isolated Chrome #47691917800](https://github.com/temesotejam/layer-workbench/actions/runs/47691917800), squash-merged as 5a18acbd4062b0a057beff13579452cb2ea608b1. Four restricted sparse template cases (empty, 0,30, 30,0 and base-angle override) exactly matched raw role geometry. Selected-chain overlap 33/86/16 = 135/424, 289 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L4758-L4782), [Fill.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Fill/Fill.cpp#L84-L254) and AGPL-3.0 LICENSE.txt checked. Add four CI-only raw slices: sparse 0,22.5,120 and 0,30,60,90 on existing rectilinear cube, require every phase and every central layer to pass existing 0.5 degree / 80% alignment and unchanged unrelated roles; solid 0,30,60,90 with automatic and fixed zero skins, compare existing skin/role witness. Solid outermost skins expose phases 0 and 3 only, not all phases. No adapter expansion, advanced syntax, full native parity, public activation, engine rebuild or print approval. Real CI pending.


## 2026-12-07 JST: accepted longer raw rotation witnesses; sparse-only forwarding candidate

PR #500 passed [isolated Chrome #47702435407](https://github.com/temesotejam/layer-workbench/actions/runs/47702435407), squash-merged as afbf1092acb12e08dc1b4eef8682796e2685f195. The existing probe asserts every phase and all selected central layers for both sparse lists, and only outermost skin phases for the solid list. Rechecked pinned PrintConfig.cpp (4758–4782), Fill/Fill.cpp (84–254), and AGPL-3.0 LICENSE.txt. Extend only sparse admission to exact strings `0,22.5,120` and `0,30,60,90`, preserving prior exact values and explicit clear. The existing inheritance path shares validation. Extend parser, inheritance and mocked forwarding tests and add two restricted real-WASM comparisons against the raw witnesses. Solid admission is unchanged because the middle phases were not witnessed. No arbitrary syntax, native desktop parity, print approval, public activation or engine rebuild; CI pending.


## 2026-12-07 JST: accepted longer sparse lists; object flow multiplier witness

PR #501 passed [pinned profiles #47705595373](https://github.com/temesotejam/layer-workbench/actions/runs/47705595373) and [isolated Chrome #47705595315](https://github.com/temesotejam/layer-workbench/actions/runs/47705595315), squash-merged as 43f075d3f4e4acbfc78464be530770d21b5708ae. Both longer sparse list adapter cases exactly matched raw selected role geometry. Selected-chain overlap 33/86/16 = 135/424, unforwarded 289, zero unexplained raw representation differences. Shift to an actual unforwarded selected-chain process key: pinned CR-10 child explicitly sets print_flow_ratio to "1", both parents omit it. Upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2933-L2944) defines scalar coFloat (0.01..2, default 1); [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9474-L9485) multiplies the geometric flow by print and filament factors before role-specific factors. AGPL-3.0 LICENSE.txt verified. Four raw CI-only slices: baseline 1*1, 0.95*1, 1.05*1 and 1.05*0.8, explicit unity skin multipliers. Require at least four positive-E planar G1 strokes in each of five selected roles, identical unoriented XYZ segment multisets at 1 um, measured total E/XY ratio within 0.015 of expected product. Ten synthetic controls passed before commit. Real WASM CI pending. No adapter forwarding yet, no selected-chain count increase, no physical flow calibration, native desktop parity, public activation, engine rebuild or print approval. Strict native comparison remains failing (#45704156131); not changed here.


## 2026-12-07 JST: accepted object-flow witness; bounded scalar forwarding candidate

PR #502 passed [isolated Chrome #47715697997](https://github.com/temesotejam/layer-workbench/actions/runs/47715697997), squash-merged as 252d9d73e0343c74e98bc1b100de03093b511dec. All five selected roles retain their 1 um geometry and show E/XY ratios 0.95, 1.05 and 0.84 (1.05 * 0.8); maximum absolute ratio error < 0.000006. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2933-L2944), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9474-L9485), LICENSE.txt and selected CR-10 process records checked. Admit only scalar print_flow_ratio in the recommended 0.95..1.05 interval, at most three decimal places, preserving explicit neutral 1 and absent values. Share the validator across inherited and manual settings. Reject percentages, vectors and out-of-range values. Add parser, inheritance, mocked native-json and pinned official child value 1 tests; four restricted actual WASM comparisons against raw witnesses require identical quantized role geometry and E/XY relative error <=1e-5. Other flow factors in those slices remain CI-only fixture controls (not evidence of new filament adapter behavior). Expected selected-chain overlap 33/87/16 = 136/424; CI pending. Intermediate ratios and other roles not independently witnessed, no native desktop parity, public WASM activation, engine rebuild or printer approval.


## 2026-12-07 JST: accepted object flow forwarding; explicit outer brim width witness

PR #503 passed [pinned profiles #47720446639](https://github.com/temesotejam/layer-workbench/actions/runs/47720446639) and [isolated Chrome #47720446623](https://github.com/temesotejam/layer-workbench/actions/runs/47720446623), squash-merged as 88e355ea91596a5033897d1fec829aea0418933c. Four restricted object-flow cases matched raw role geometry and E/XY within 1e-5; selected-chain forwarding 33/87/16 = 136/424, 288 unforwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2067-L2076) defines scalar brim_width 0..100 mm, [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L494-L508) quantizes the requested width to flow spacing, and [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L10354-L10355) distinguishes Skirt and Brim tags. AGPL-3.0 LICENSE.txt checked. All three selected CR-10 process records specify brim_width "5"; child uses auto_brim and gap 0.2 mm. Add four CI-only raw cube cases: explicit outer_only width 0, 2 and 5 mm, plus no_brim width 5; fix gap 0.2 mm and disable skirt/support. Require positive planar Brim strokes confined to first wall Z, growing stroke count, total length and all four bounding margins (>1 mm increase from 2 to 5), empty paths for zero/no_brim, unchanged first-wall bounds and upper wall/sparse geometry at 1 um. Nine synthetic controls executed successfully on the actual helper. Real WASM CI pending. No auto brim, gap, holes, painted ears, physical adhesion, adapter forwarding, public activation, native full-profile parity, printer approval or engine rebuild claim. Strict native comparison remains failed (#45704156131).


## 2026-12-07 JST: accepted outer brim witness; bounded width forwarding candidate

PR #504 passed [isolated Chrome #47727272108](https://github.com/temesotejam/layer-workbench/actions/runs/47727272108), squash-merged as d64b2c6d17f86c980d74e9e159f9c611aa8fc4b2. Raw widths 0/2/5 mm and no_brim 5 mm: zero/disabled produce no brim; 2 mm produces 108 strokes, 345.173 mm length and 1.835 mm margin; 5 mm produces 454 strokes, 1157.962 mm length and 5.091 mm margin. First layer Z 0.2 mm only; wall bounds and upper geometry unchanged. Pinned upstream PrintConfig.cpp (2067–2076), Brim.cpp (494–508), AGPL-3.0 LICENSE.txt checked. Admit only scalar absolute brim_width 0..5 mm at most three decimal places, retaining explicit zero and absence; share inheritance/manual validator. Pinned selected CR-10 chain width 5; auto_brim and gap remain unsupported, not silently mapped or admitted. Add parser, inheritance, mock native-json and pinned source tests and four raw-vs-forwarded real-WASM comparisons of 1 um brim/upper geometry and path length; type/gap only injected privately in CI witness. Expected overlap 33/88/16 = 137/424, not yet confirmed. Intermediate widths, auto and inner brim, physical adhesion, public activation, desktop parity and print approval remain unverified. No engine rebuild requested.


## 2026-12-07 JST: accepted bounded brim width; explicit brim-object gap witness

PR #505 passed [pinned profiles #47733591814](https://github.com/temesotejam/layer-workbench/actions/runs/47733591814) and [isolated Chrome #47733590591](https://github.com/temesotejam/layer-workbench/actions/runs/47733590591), squash-merged as e74d5d86015440a263b707009bc0cb8862f80a88. Four restricted width/type-control cases matched raw geometry. Selected-chain overlap 33/88/16 = 137/424, 287 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2141-L2149) defines scalar brim_object_gap 0..2 mm; [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L583-L594) offsets the explicit outer brim inner contour and builds the outer contour from it. AGPL-3.0 LICENSE.txt checked. Add four raw CI-only cases with width 5 mm: outer_only gaps 0, 0.2 and 0.6 mm plus no_brim at 0.6 mm. Measure straight brim centerlines crossing each cube midline for the innermost margin and existing outer bounds for the outermost margin; require displacement relative to zero within 0.08 mm of the requested gap on every side, empty disabled paths, unchanged first wall bounds and upper geometry. Eight synthetic controls passed. This is a cube-specific path witness, not physical clearance or adhesion. Raw WASM CI pending; no new adapter admission, auto/inner brim, public activation, engine rebuild, desktop parity or print approval. Strict native comparison remains failing (#45704156131).


## 2026-12-07 JST: accepted outer brim gap witness; bounded gap forwarding candidate

PR #506 passed [isolated Chrome #47756452654](https://github.com/temesotejam/layer-workbench/actions/runs/47756452654), squash-merged as 36b59aa7efc4f44abb0cd7c6241e42556c6db4aa. At fixed 5 mm outer brim the measured inner centreline margins for gap 0/0.2/0.6 mm are 0.414/0.614/1.014 mm (one side 1.0125 mm); outer margins 4.891/5.091/5.491 mm; all central coverage 100%, upper geometry unchanged, disabled control empty. Prior near-axis measurement failure resolved with 0.01 mm normal-drift classification, preserving 0.08 mm displacement gate and 25% coverage gate. Pinned upstream PrintConfig.cpp (2141–2149) defines scalar 0..2 mm; Brim.cpp (583–594) and AGPL-3.0 LICENSE.txt checked. Selected CR-10 source chain gap absent/0.1/0.2. Admit only scalar gap 0..0.6 mm with at most three meaningful decimal places, explicit zero and absence preserved; type remains unsupported. Parser, inheritance, mock native-json, pinned source and four actual raw-vs-adapter geometry comparisons added. Expected selected-chain overlap 33/89/16 = 138/424, not yet confirmed. No auto/inner brim, native parity, physical adhesion, public activation, engine rebuild or print approval. CI pending.


## 2026-12-07 JST: accepted bounded brim gap; auto-brim width-independence witness

PR #507 passed [pinned profiles #47757660055](https://github.com/temesotejam/layer-workbench/actions/runs/47757660055) and [isolated Chrome #47757659986](https://github.com/temesotejam/layer-workbench/actions/runs/47757659986), squash-merged as 4622ac287c7b687ea48067878b1256eb5152fb54. Selected-chain coverage 33/89/16 = 138/424, 286 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2114-L2139) defines auto_brim as a separate native enum token; [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L548-L576) derives the auto width and applies an additional narrow-footprint rule. AGPL-3.0 LICENSE.txt checked. Add six raw CI-only slices: unchanged 20 mm cube and a copy scaled in XY to 4 x 4 x 20 mm, each auto_brim at manual widths 0 and 5, plus no_brim at width 5. Require identical first-layer tagged brim geometry under both manual widths, no brim in disabled control, unchanged model wall bounds and selected upper geometry; require positive four-sided outer brim on the narrow column so a silent no-op cannot pass. Nine synthetic predicate controls included; actual CI pending. Save raw fixture G-code and bounded report for failure localization. Sparse-infill witness remains mandatory for previous tests, optional only for these narrow-column/cube auto tests. This is not a proof of all auto heuristics, physical adhesion, native desktop parity, print approval or production activation. No adapter forwarding or engine rebuild in this change. Strict native comparison remains failing (#45704156131).


## 2026-12-07 JST: accepted automatic brim witness; bounded type forwarding candidate

PR #508 passed [isolated Chrome #47771056853](https://github.com/temesotejam/layer-workbench/actions/runs/47771056853), squash-merged as 749b6644996265c77cf00f9a9b940c84dc3d0101. Both 20 mm cube auto widths produce no brim; 4 x 4 x 20 mm column yields identical 260 strokes, 219.120895 mm length and 3.463 mm margins at manual widths 0 and 5. Both disabled controls empty; upper geometry unchanged. Pinned PrintConfig.cpp (2114–2139), Brim.cpp (548–576), AGPL-3.0 LICENSE.txt verified. Admit only exact auto_brim, outer_only, no_brim scalar tokens, preserve absence and explicit overrides; reject inner, ears, painted, leading-edge and arrays. Add inheritance, parser, mock native-json, pinned CR-10 and seven raw-vs-adapter real-WASM cases without private type injection. Expected selected chain 33/90/16 = 139/424, pending CI. No full auto heuristic, physical adhesion, desktop parity, public WASM activation or engine rebuild claimed.


## 2026-12-07 JST: accepted bounded brim modes; inner/combined through-hole witness

PR #509 passed [pinned profiles #47773280604](https://github.com/temesotejam/layer-workbench/actions/runs/47773280604) and [isolated Chrome #47773280516](https://github.com/temesotejam/layer-workbench/actions/runs/47773280516), squash-merged as 7bd52923d7416572271a828fe657ad2c1bb1744e. All seven raw-vs-adapter cases matched. Selected-chain overlap 33/90/16 = 139/424, 285 not forwarded, zero unexplained representation differences. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2114-L2139), [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L580-L614) and AGPL-3.0 LICENSE.txt checked. Add four raw CI-only slices on the existing watertight 40 mm square ring (1.5 mm wall, 8 mm high), converted to binary STL: no_brim, outer_only, inner_only, outer_and_inner, width 5 mm and gap 0.2 mm. Classify actual positive-E planar first-layer Brim strokes with endpoint and midpoint tests against conservative disjoint interior/exterior regions; ambiguous strokes fail rather than being ignored. Require positive inner/outer witnesses in respective modes, disabled empty, and unchanged selected upper geometry. Six synthetic predicate assertions included, actual Chrome CI pending. Keep raw G-code and numeric diagnostics. No admission of new tokens until real witness passes; no native desktop parity, physical adhesion, public activation, engine rebuild or print approval. Strict native comparison remains unresolved.


## 2026-12-07 JST: accepted ring brim witness; bounded inner-mode forwarding candidate

PR #510 passed [isolated Chrome #47784664059](https://github.com/temesotejam/layer-workbench/actions/runs/47784664059), squash-merged as e7139d5c1aff7fa96a3c0f7e849b011a3c11c986. On the 40 x 40 mm, 1.5 mm wall, 8 mm tall ring, raw no_brim/outer_only/inner_only/outer_and_inner gave respectively (inner,outer) stroke counts (0,0), (0,458), (286,0), (286,458), inner length 1516.1473155 mm and outer length 2117.9585638 mm where present, no ambiguous strokes, first Z 0.2 mm and unchanged selected upper geometry. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2114-L2139), [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L580-L614), AGPL-3.0 LICENSE.txt checked. Add exactly inner_only and outer_and_inner to the shared scalar validator; retain rejection of painted, ears, leading-edge and malformed values. Extend parser, inheritance and mocked native-json precedence tests, plus four raw-vs-adapter WASM comparisons at 1 um on the same ring, with identical region counts and length within 0.001 mm; five comparison controls and raw/restricted G-code diagnostics. No private brim type injection. Selected-chain overlap expected unchanged 139/424 (brim_type already counted); actual new CI pending. No arbitrary shape, physical adhesion, native desktop parity, printer approval, public activation or engine rebuild claim.


## 2026-12-07 JST: accepted inner brim forwarding; mouse-ear corner witness

PR #511 passed [pinned profiles #47794822726](https://github.com/temesotejam/layer-workbench/actions/runs/47794822726) and [isolated Chrome #47794822722](https://github.com/temesotejam/layer-workbench/actions/runs/47794822722), squash-merged as 41d38b99e2dfda30fc496a5d66830cb3057bae7a. Selected-chain overlap unchanged 33/90/16 = 139/424, 285 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2182-L2209) defines angle 0..180 degrees, default 125, detection length default 1 mm; [Brim.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Brim.cpp#L351-L390) constructs automatic ears at detected corners; AGPL-3.0 LICENSE.txt checked. Add four raw CI-only 20 mm cube slices at width 5 mm and gap 0.2 mm: no_brim and outer_only controls, brim_ears at angle 0 and 125, detection length 1, outer-only ears. Require positive first-layer strokes in all four 6 mm-radius corner neighborhoods, no off-corner strokes, shorter path than full outer brim, no strokes at angle zero, unchanged selected upper geometry and wall bounds. Eight predicate controls, raw G-code and report included; CI pending. Corner radius is fixture-specific diagnostic, not a native setting or physical adhesion claim. No new adapter token, public activation, engine rebuild, desktop parity or print approval. Strict native comparison #45704156131 still fails.


## 2026-12-07 JST: accepted mouse-ear witness; bounded type and angle forwarding candidate

PR #512 passed [isolated Chrome #47801316983](https://github.com/temesotejam/layer-workbench/actions/runs/47801316983), squash-merged as 3abf52b247ff8d870bb8481ac625211a3c0acdd7. At 125 degrees ears give four corner counts 136/137/137/136, 546 strokes, 400.137804 mm, zero off-corner strokes, first Z 0.2 mm; angle zero and disabled are empty; outer control 454 strokes, 1157.961541 mm and 48 off-corner strokes. Selected upper geometry unchanged. Pinned upstream PrintConfig.cpp (2114–2139, 2182–2209), Brim.cpp (351–390), AGPL-3.0 LICENSE.txt checked. Add exact brim_ears token and scalar brim_ears_max_angle 0..125 degrees (at most three meaningful decimal places; endpoints witnessed). Preserve explicit zero and absence. Four raw-vs-adapter comparisons require identical quantized geometry and corner counts, length within 0.001 mm; five comparison controls. Detection length 1 mm and outer-only true are still private fixture controls, not new adapter settings. Pinned chain presence/absence check added; actual coverage count pending. No general shape, intermediate-angle, physical adhesion, desktop parity, public activation, engine rebuild or print approval claim. Strict native comparison #45704156131 remains failed.


## 2026-12-07 JST: accepted bounded mouse-ear forwarding; raw brim-flow witness

PR #513 passed [pinned profiles #47821982414](https://github.com/temesotejam/layer-workbench/actions/runs/47821982414) and [isolated Chrome #47821982350](https://github.com/temesotejam/layer-workbench/actions/runs/47821982350), squash-merged as d8427fca5c6e2382510dded20bc12942fbc837d3. All four raw/restricted mouse-ear cases matched; positive case 546 strokes, 400.137804 mm, no off-corner strokes. Selected-chain overlap 33/91/16 = 140/424, 284 not forwarded, zero unexplained representation differences. The watchdog controls passed; the earlier intermittent stall's root cause is not established. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2151-L2160) defines brim_flow_ratio (0..2), and [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9480-L9489) applies the factor to erBrim. AGPL-3.0 LICENSE.txt checked. Add raw CI-only cube cases 1/0.8/1.2 at fixed filament/object flow 1 and outer brim width 5 mm, gap 0.2 mm. Require unchanged 1 um brim geometry and positive tagged E/XY ratio within 0.015 of requested factor, and unchanged geometry and E/XY of five non-brim control roles within existing tolerance. Six synthetic predicate controls, raw G-code and diagnostic report; CI pending. No new adapter admission, first-layer flow interaction or combined filament/object factor verification, physical adhesion, public activation, native desktop parity, engine rebuild or print approval. Strict native comparison #45704156131 remains failing.


## 2026-12-07 JST: accepted brim-flow witness; bounded scalar forwarding candidate

PR #514 passed [isolated Chrome #47836714195](https://github.com/temesotejam/layer-workbench/actions/runs/47836714195), squash-merged as 4bc5bf6e14f090a14751009a92108ebb0f8e5d0b. All three raw cases 1/0.8/1.2 retain 454 brim strokes, 1157.961541 mm XY, and five independent non-brim role geometries and E/XY. Commanded positive E is 39.19556/31.35645/47.03467 mm; ratios 1/0.800000051/1.199999949. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L2151-L2160), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9474-L9489), selected CR-10 source chain and AGPL-3.0 LICENSE.txt checked. Admit only scalar brim_flow_ratio 0.8..1.2 at most three meaningful decimal places; preserve absence and explicit neutral 1. Selected source chain omits it, so expected overlap stays 140/424; other profiles and manual overrides can now be validated. Add parser, inheritance, mock native-json and pinned-source absence tests. Three raw-vs-adapter real-WASM comparisons require identical brim and five non-brim role geometry and E/XY relative difference <=1e-5. Unity filament and skin factors remain CI fixture controls, not new adapter admission. No combined non-unity factors, first-layer-flow interaction, arbitrary geometry, physical flow, native desktop parity, public activation, engine rebuild or print approval claimed. New CI pending. Strict native comparison remains failing (#45704156131).


## 2026-12-08 JST: accepted bounded brim-flow forwarding; raw first-layer flow master-switch witness

PR #515 passed [pinned profiles #47845166147](https://github.com/temesotejam/layer-workbench/actions/runs/47845166147) and [isolated Chrome #47845166185](https://github.com/temesotejam/layer-workbench/actions/runs/47845166185), squash-merged as e5074918541919e9297059c0b98e73b573d9a04d. All three raw/restricted brim-flow factors match on all six selected roles, 454 brim strokes and 1157.961541 mm XY; selected-chain overlap 33/91/16 = 140/424, 284 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1766-L1781) defines set_other_flow_ratios (default false) and first_layer_flow_ratio (0..2); [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516) gates first-layer multiplication and excludes brim and skirt. AGPL-3.0 LICENSE.txt checked. Add four raw CI-only cube cases: switch on at 1, switch off at 1.2, switch on at 0.8 and 1.2. Fixed unity object, filament and other role multipliers, positive outer brim. Split actual tagged positive-E G1 strokes by measured first-wall Z, require independent first-layer outer/inner wall, brim, upper outer/inner walls, sparse infill and top-surface witnesses; compare all observed selected role groups for identical 1 um quantized XY/Z geometry and E/XY ratios within 0.015 of expected. First-layer model deposition must follow the enabled factor, disabled control and brim/upper groups must stay at 1. Eight synthetic controls included, real CI pending. Skirt excluded from fixture, combined non-unity filament/object factors and other role factors not witnessed; no adapter admission, desktop parity, physical flow or print approval, production activation or engine rebuild. Strict native comparison #45704156131 remains failing.


## 2026-12-08 JST: accepted raw first-layer witness; bounded gate and ratio forwarding candidate

PR #516 passed [isolated Chrome #47855687234](https://github.com/temesotejam/layer-workbench/actions/runs/47855687234), squash-merged as 5bae842b68a075d4e05e2cd1f5ddf1a922422597. All four raw cases pass: enabled unity, disabled 1.2, enabled 0.8 and 1.2; first-layer bottom/inner/outer flow follows factor only when enabled; brim has 454 strokes and 39.19556 mm commanded E in all cases; selected upper geometry and E/XY unchanged. Pinned PrintConfig.cpp (1766–1781), GCode.cpp (9492–9516), AGPL-3.0 LICENSE.txt rechecked. Admit exact scalar master switch strings 0/1 and scalar first_layer_flow_ratio 0.8..1.2, at most three meaningful decimals, preserving explicit disabled/neutral and independent absence. Parser, inherited source, mocked native-json precedence and pinned source tests plus four raw-vs-adapter actual WASM comparisons with 1 um quantized geometry and E/XY ratio tolerance 1e-5. Eight other gated role multipliers remain unity private fixture controls, not forwarded; other source settings may remain unsupported and partial profiles are not equivalent. Skirt, combined non-unity factors, physical printing, native desktop parity and public WASM activation unverified. No engine rebuild. CI pending; strict native comparison #45704156131 still fails.


## 2026-12-08 JST: accepted first-layer flow forwarding; independent role-flow witness

PR #517 passed [pinned profiles #47876741455](https://github.com/temesotejam/layer-workbench/actions/runs/47876741455) and [isolated Chrome #47876742105](https://github.com/temesotejam/layer-workbench/actions/runs/47876742105), squash-merged as 77d1026d791462e88aa47c283dfff96eba5ed9a0. All four restricted/raw comparisons matched on eight selected layer/role groups; selected-chain overlap remains 33/91/16 = 140/424, 284 not forwarded, zero unexplained representation differences. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1782-L1818) and [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516), AGPL-3.0 LICENSE.txt checked. Add six raw CI-only cube cases using outer_wall_flow_ratio, inner_wall_flow_ratio, sparse_infill_flow_ratio with disabled control, three independent non-unity controls, and two combined first-layer/role cases. Require unchanged quantized geometry and positive E/XY following each independently expected product (absolute ratio tolerance 0.015), with unaffected brim and upper top surface controls. Six predicate assertions including wrong-role, disabled-switch and brim-leak controls; write fixture G-code and JSON diagnostic. Reuse identical unity raw baseline from prior first-layer witness. No new adapter admission until actual CI passes; overhang, gap, solid infill and support roles, non-unity filament/object factors, native parity, physical flow, public activation and print approval remain unverified. No engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted role-flow witness; bounded role forwarding candidate

PR #518 passed [isolated Chrome #47883195914](https://github.com/temesotejam/layer-workbench/actions/runs/47883195914), squash-merged as f8af2cdc2aea01672e8e46862eeb9aa13f7ef7c6. All six raw cases and eight layer/role groups matched; combined first-layer wall ratios include 0.959998697, 1.440005684 and 0.640002526. All quantized geometries equal; maximum absolute ratio error below 0.000006. Pinned PrintConfig.cpp (1782 onward), GCode.cpp (9492–9516), AGPL-3.0 LICENSE.txt checked. Admit scalar outer_wall_flow_ratio, inner_wall_flow_ratio and sparse_infill_flow_ratio 0.8..1.2, at most three meaningful decimals, preserving independent absence, neutral and disabled values. Parser, inheritance, mock native-json and pinned source tests added. Remove private injection of these three admitted keys, explicitly pass unity in prior first-layer adapter witness, and compare six restricted slices to direct API at 1 um geometry and E/XY tolerance 1e-5. Other role factors remain private unity fixture controls. New CI pending; no general geometry, physical flow, full upstream range, native desktop parity, public activation, engine rebuild or print approval claimed.


## 2026-12-08 JST: accepted wall/sparse flow forwarding; raw internal-solid flow witness

PR #519 passed [pinned profiles #47895251316](https://github.com/temesotejam/layer-workbench/actions/runs/47895251316) and [isolated Chrome #47895251173](https://github.com/temesotejam/layer-workbench/actions/runs/47895251173), squash-merged as 7e40347fe5113ea359926a92eb588c79e580c96c. All six restricted/raw comparisons matched; selected-chain overlap remains 33/91/16 = 140/424, 284 not forwarded, zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1818-L1830), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516) and AGPL-3.0 LICENSE.txt checked. Add five raw CI-only cube cases for internal_solid_infill_flow_ratio with disabled control, 0.8/1.2 enabled and a combined first-layer factor. Force a positive internal solid witness with fixture-only minimum_sparse_infill_area=10000; require actual tagged upper internal-solid deposition (not top/bottom or bridge), unchanged 1 um quantized geometry and expected E/XY ratios within 0.015, unaffected wall/skin/brim controls, and seven synthetic assertions including missing witness, incorrect role and geometry change. The threshold is not a production default; no adapter admission, arbitrary geometry, other unsupported role factors, physical flow, native desktop parity, public activation, engine rebuild or print approval. New real CI pending; strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted internal-solid flow witness; bounded forwarding candidate

PR #520 passed [isolated Chrome #47914922262](https://github.com/temesotejam/layer-workbench/actions/runs/47914922262), squash-merged as a38bcac09ef220946f53638bcd28c6f0635731de. The earlier failed test incorrectly required sparse infill on the solid-only fixture; the corrected helper retains the default sparse requirement elsewhere. All five raw cases and eight layer/role groups pass. Upper internal solid deposition retains 13524 strokes and 89174.093863 mm XY; commanded E at 1/0.8/1.2 is 2795.78761/2236.62999/3354.94523 mm (ratios 1/0.799999965/1.200000035). Disabled control stays at 1; combined first-layer 1.2 and solid 0.8 separately match expected groups; brim unchanged. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1818-L1832), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516), AGPL-3.0 LICENSE.txt checked. Admit scalar internal_solid_infill_flow_ratio 0.8..1.2, at most three meaningful decimal places, preserving independent absence, neutral and disabled values. Extend parser, inheritance, mock native-json and pinned source tests; remove private injection of this newly admitted key and compare five restricted slices to direct API at 1 um quantized geometry and E/XY tolerance 1e-5. Prior first-layer and role witnesses explicitly forward neutral solid flow. The 10000 mm2 sparse-area threshold remains a fixture condition, not a production default. Other unsupported role multipliers remain private unity controls. New CI pending. No arbitrary geometry, physical extrusion, full upstream range, native desktop parity, public activation, engine rebuild or print approval claimed. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted internal-solid forwarding; raw gap-fill flow witness

PR #521 passed [pinned profiles #47933458263](https://github.com/temesotejam/layer-workbench/actions/runs/47933458263) and [isolated Chrome #47933458262](https://github.com/temesotejam/layer-workbench/actions/runs/47933458262), squash-merged as 0e713422662a5722c7c3b9cf8d813380c6b4f7e7. Five restricted/direct cases and eight selected role/layer groups matched (40 checks, all internal-solid E/XY ratios relative to raw equal 1); selected chain remains 33/91/16 = 140/424 with zero unexplained representation differences. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1833-L1843), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516) and AGPL-3.0 LICENSE.txt checked. The earlier Prepare ring speed witness has 756 tagged gap segments in both baseline and candidate, but does not establish flow behavior. Add four raw native-json gap_fill_flow_ratio cases on the existing binary ring STL (40 x 40 x 8 mm, 1.5 mm walls): unity, disabled 0.8, enabled 0.8 and 1.2. Require real gap and outer-wall witnesses, equal 1 um quantized XYZ geometry for every observed deposition role, and E/XY within 0.015 of the expected ratio, with other factors unity. Eight synthetic assertions cover correct flow, gate, wrong role, absent gap, geometry and skipped arcs. The raw fixture differs from the earlier Prepare speed fixture; presence of gap paths is a hard acceptance condition, not assumed. CI pending. No adapter admission, full range, combined first-layer factors, physical flow, native desktop parity, production activation, engine rebuild or print approval. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted raw gap-flow witness; bounded forwarding candidate

PR #522 passed [isolated Chrome #47941412202](https://github.com/temesotejam/layer-workbench/actions/runs/47941412202), squash-merged as 511064eb0be753b5e4eafb4860bb48ec9f0bc91b. All four cases and two observed deposition roles matched. Gap paths retain 756 strokes and 4147.331643 mm XY; commanded E at 1/0.8/1.2 is 329.91733/263.93387/395.90080 mm (ratios 1/0.800000018/1.200000012). Disabled control stays at 1; outer walls remain 216 strokes and 364.8504 mm E. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1833-L1843), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516) and AGPL-3.0 LICENSE.txt checked. Admit scalar gap_fill_flow_ratio 0.8..1.2, at most three meaningful decimal places, preserving independent absence, neutral and disabled settings. Extend parser, inheritance, mock native-json and pinned profile checks. Remove private gap-flow unity injection, explicitly forward unity in earlier restricted witnesses, and compare the four restricted ring slices against corresponding raw cases (1 um geometry and E/XY tolerance 1e-5). Raw density is 35%; adapter receives scalar 35. CI pending. No arbitrary geometry, combined first-layer/gap multipliers, full upstream range, physical flow, native desktop parity, public activation, engine rebuild or print approval claimed. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted gap-flow forwarding; raw overhang/support role witness

PR #523 passed [pinned profiles #47953754295](https://github.com/temesotejam/layer-workbench/actions/runs/47953754295) and [isolated Chrome #47953754401](https://github.com/temesotejam/layer-workbench/actions/runs/47953754401), squash-merged as f97f7ff61cd9fe9d892660c3e7ff240b4732b19a. Four restricted/direct cases and both measured roles matched exactly in E/XY; 756 gap strokes, 4147.331643 mm XY and 216 outer wall strokes remain; selected-chain overlap 33/91/16 = 140/424, 284 not forwarded, unexplained=0. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1803-L1863), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9492-L9516) and AGPL-3.0 LICENSE.txt checked. Existing Prepare sphere log on #47953754401 shows 144 overhang-wall, 1489 support and 586 support-interface positive-E segments. These are prior geometry witnesses, not raw flow witnesses. Convert the same synthetic sphere OBJ to STL for a raw-only isolated test with normal auto support and 70-degree threshold; add six cases (unity, disabled 0.8 all, individual 0.8 per role, combined 1.2). Require all three tagged roles plus outer-wall control, unchanged 1 um quantized XYZ geometry for every observed deposition role, E/XY ratio within 0.015 of independently expected factor, and eight synthetic controls. Archive diagnostic report only for new sphere cases. The raw fixture may differ from Prepare, and any absent role, unclassified extrusion, arc or unexpected geometry must fail, not be treated as success. No new adapter admission, first-layer composition, physical flow, native desktop parity, public activation, engine rebuild or print approval. Real CI pending. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted raw sphere flow witness; bounded forwarding candidate

PR #524 passed [isolated Chrome #47956521072](https://github.com/temesotejam/layer-workbench/actions/runs/47956521072), squash-merged as 20127cf6c5de7c41f017c8d580246291a1d96ac4. Six raw cases across ten observed deposition roles matched (60 checks); all quantized geometries equal. Raw sphere overhang/body/interface have 144/1485/1425 strokes, baseline E 7.06941/185.09599/82.30260 mm and combined 1.2 E 8.48328/222.11534/98.76307 mm. Maximum absolute E/XY ratio error 1.698e-6. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L1803-L1863), [GCode.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode.cpp#L9474-L9516) and AGPL-3.0 LICENSE.txt checked. Admit only scalar overhang_flow_ratio, support_flow_ratio and support_interface_flow_ratio 0.8..1.2, at most three meaningful decimal places, preserve independent absence, neutral and disabled values. Extend parser, inheritance, mock native-json and pinned-source tests. Remove private role unity injection; explicitly forward unity in previous witnesses. Compare six adapter sphere cases to corresponding raw cases with 1 um quantized geometry and E/XY ratio tolerance 1e-5. Support type and threshold remain adapter's existing diagnostic constants, not newly admitted; raw init differs from adapter and density representation 20% vs 20 must pass real comparison. CI pending; no combined first-layer factors, physical printing, full upstream range, native desktop parity, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted sphere role-flow forwarding; raw positive support-threshold witness

PR #525 passed [pinned profiles #47974719018](https://github.com/temesotejam/layer-workbench/actions/runs/47974719018) and [isolated Chrome #47974719111](https://github.com/temesotejam/layer-workbench/actions/runs/47974719111), merged as 197811d3e70b1523ce0d4f5b027e1e6976f9cf5e. The corrected comparison accepts the sphere without a gap-fill role: all six restricted/raw cases and all ten observed roles match (60 checks). Selected-chain overlap remains 33/91/16 = 140/424; 284 not forwarded, unexplained=0. All nine previously targeted role/first-layer flow ratios are now bounded forwarding witnesses, not full-range or physical flow parity.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7654-L7667) declares support_threshold_angle as an integer 0..90 degrees, default 30; zero switches normal supports to threshold overlap, so exclude it. AGPL-3.0 LICENSE.txt rechecked. The restricted adapter currently fixes 70 degrees when enable_support is explicit. Add a raw-only sphere witness: same positive-support fixture, all other settings fixed, two additional slices at 10 and 45 degrees against existing 70-degree unity-flow baseline. Require actual outer-wall deposition on each valid parsed case, positive body and interface at 70, and a greater combined tagged support XY length at 70 than 10 by >0.01 mm. Record the 45-degree result without requiring monotonic geometry. Seven synthetic assertions reject absent/malformed/unchanged/reversed witnesses and missing controls. Preserve diagnostic G-code and JSON; CI pending. No new adapter admission or change to public behavior; zero-angle overlap, tree/manual supports, arbitrary geometry, full-profile equivalence, desktop parity, physical printing and public WASM activation remain unverified. No engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted positive support-threshold witness; bounded forwarding candidate

PR #526 passed [isolated Chrome #47986673003](https://github.com/temesotejam/layer-workbench/actions/runs/47986673003), squash-merged as 04515fa1b6368de2e49f06be8843ac4eac4fdb79. On the fixed raw sphere, tagged support XY length at 10/45/70 degrees is 0/3671.598497/7214.796856 mm; body strokes 0/492/1485, interface strokes 0/1425/1425, outer-wall strokes 1168 each. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7654-L7667) and AGPL-3.0 checked; the three pinned CR-10 process-chain records each serialize angle 30 with enable_support 0. Admit positive integer 10..70 degrees only, preserve absence, inheritance and manual precedence. Never infer an enable_support toggle from an imported angle; explicit toggle retains previous normal(auto) and 70-degree fallback if no angle is given. Add parser/inheritance/mock/pinned source tests and real direct-vs-restricted comparisons at 10/30/45/70 degrees, including the legitimate absent support role at 10; require same role set, 1 um geometry and E/XY within 1e-5. New CI pending. No zero-angle overlap mode, tree/manual supports, full-range or arbitrary-geometry equivalence, native desktop parity, physical printing, public activation or engine rebuild claimed. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted positive support threshold forwarding; raw zero-angle overlap witness

PR #527 passed [pinned profiles #47993333086](https://github.com/temesotejam/layer-workbench/actions/runs/47993333086) and [isolated Chrome #47993333089](https://github.com/temesotejam/layer-workbench/actions/runs/47993333089), squash-merged as 5a2e2d0cc0b93473644834d0881d9f150c69eb8f. All four positive-angle direct/restricted witnesses matched. At 10/30/45/70 degrees, support XY is 0/761.885897/3671.598497/7214.796856 mm. Selected-chain overlap is 33/92/16 = 141/424, not-forwarded 283, unexplained=0. Prior main Chrome #47993049150 failed a 120-second wait in the final filament-wipe case; the same case passed on #527, so an intermittent timeout is suspected, not proven fixed. No timeout increase or disabled test.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7654-L7676), [SupportMaterial.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportMaterial.cpp#L1529-L1533), AGPL-3.0 LICENSE.txt checked: support_threshold_overlap is float-or-percent, default 50%; zero angle selects overlap for normal supports. Add five raw-only isolated sphere cases: zero angle at 10/50/90%, positive 45 degrees at 10/90%. Require real tagged support growth from 10 to 90% in zero-angle mode, actual outer-wall controls and unchanged observed geometry and E/XY versus the existing 45-degree raw baseline for both positive-angle controls. Six synthetic acceptance/negative assertions; preserve G-code and JSON diagnostics. Middle overlap is recorded without strict monotonicity requirement. No adapter admission, absolute mm form, tree/manual supports, public activation, native parity, print approval or engine rebuild. CI pending; strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted zero-angle overlap witness; bounded forwarding candidate

PR #528 passed [isolated Chrome #47994865245](https://github.com/temesotejam/layer-workbench/actions/runs/47994865245), squash-merged as e6d57660816baa23ee5773ef31cc63b622a8ac79. Zero-angle 10/50/90% support XY lengths: 761.885897/3671.598497/7214.796856 mm, with body strokes 0/492/1485 and interface 403/1425/1425. Both 45-degree controls match the prior positive-angle baseline (3671.598497 mm), outer wall 1168 strokes throughout. Pinned PrintConfig.cpp 7654–7676, Support/SupportMaterial.cpp 1525–1540 and AGPL-3.0 LICENSE.txt rechecked. Admit angle zero separately from 10..70 and explicit scalar percentages 10..90% (max three fractional digits); require a resolved explicit percentage for zero at the adapter boundary, preserving inheritance and manual precedence. Never infer support enablement. Absolute mm, tree/manual supports, omitted-overlap default in zero mode, full ranges, arbitrary shapes, native parity, physical printing and public activation remain unverified. All three pinned CR-10 process records omit the overlap key, so no selected-chain count increase is expected. Compare five restricted/raw cases with unchanged role sets, 1 um geometry and E/XY tolerance 1e-5. CI pending, no engine rebuild. Previous main Chrome timeout recovered on #47994692999; root cause not established. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted zero-angle overlap forwarding; raw support spacing witness

PR #529 passed [pinned profiles #48010186650](https://github.com/temesotejam/layer-workbench/actions/runs/48010186650) and [isolated Chrome #48010186579](https://github.com/temesotejam/layer-workbench/actions/runs/48010186579), squash-merged as f40bfce8f5efb4c49c95e182234d683a8172f290. All five restricted/direct overlap cases matched, across 49 observed role comparisons, with E/XY ratios exactly 1 and equal quantized geometry. Zero-angle 10/50/90% support XY 761.885897/3671.598497/7214.796856 mm; both 45-degree controls 3671.598497 mm. Prior main isolated Chrome #48009924493 passed. Selected-chain overlap remains 141/424 (283 not forwarded); the new key is absent in that chain.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7515-L7523) and [base spacing definition](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7590-L7597) declare scalar mm settings, defaults 0.5 and 2.5 respectively. [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L124-L133) computes actual spacing with extrusion-flow spacing added, and separate interface/base densities; AGPL-3.0 LICENSE.txt checked. Add five raw-only normal(auto) 70-degree sphere cases, base/interface spacing pairs 2.5/0.5, 1/0.5, 4/0.5, 2.5/0.2, 2.5/0.8 mm. Require positive actual body, interface and outer-wall tagged deposition in all cases, larger respective support XY at smaller spacing, unchanged quantized outer-wall geometry and E/XY, and seven synthetic positive/negative assertions. Preserve G-code and per-role metrics in diagnostic artifacts. No assertion of independent non-target support geometry, bottom-interface separation, zero-spacing behavior, adapter admission, full-range equivalence, native desktop parity, public activation, physical printing or engine rebuild. Real CI pending. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted normal support spacing witness; bounded forwarding and solid interface candidate

PR #530 passed [isolated Chrome #48017714764](https://github.com/temesotejam/layer-workbench/actions/runs/48017714764), squash-merged as 633fad20fb2d937f22b145e99b95fc5e1ce09929. Body XY at base 1/2.5/4 mm (interface .5) is 4812.421914/5047.366382/4533.320489 mm, not monotonic about the default. Interface XY at .2/.5/.8 mm (base 2.5) is 2706.577613/2167.430475/1950.225064 mm. Base spacing also changes interface paths; outer-wall geometry and E/XY remain unchanged. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7515-L7600), [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L124-L133), AGPL-3.0 and three pinned Creality process records rechecked: base 2/2.5/2.5, top interface 0/.5/.5. The zero ancestor prevents safe admission of positive-only interface spacing without rejecting the actual chain. Add an explicit sixth raw solid-interface zero case requiring positive role witnesses, more interface XY than .8 mm and unchanged outer walls; then compare all six raw/restricted pairs with unchanged role sets, 1 um geometry and E/XY tolerance 1e-5. Candidate scalar mm bounds: base 1..4, interface 0 or .2.. .8, at most three meaningful decimals. Preserve absence, inheritance, independent manual precedence and no implicit support toggle. CI pending; zero admission is contingent on the new actual WASM witness and equivalence checks. No bottom interface, arbitrary geometry, full range, native desktop parity, print approval, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.

## 2026-12-08 JST: accepted support spacing forwarding; raw top-interface layer-count witness

PR #531 passed [pinned profiles #48022718503](https://github.com/temesotejam/layer-workbench/actions/runs/48022718503) and [isolated Chrome #48022718511](https://github.com/temesotejam/layer-workbench/actions/runs/48022718511), squash-merged as 4a6a641c01388bc09f6ed61d825da58cb8fe3250. All six restricted/direct spacing cases match; at base 2.5 mm, explicit zero top-interface spacing gives 2372 interface strokes and 3680.7651075 mm XY, versus 1425 and 2167.4304745 mm at 0.5 mm. Selected-chain overlap 33/94/16 = 143/424; 281 not forwarded, unexplained=0. Previous main Chrome #48022297358 was cancelled, not a pass; cancellation root cause not established.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7483-L7512) declares integer top interface count (minimum 0, default 3) and bottom count (minimum -1, default 0; -1 means same as top). [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L83-L90) switches interface flow to base when both counts are zero; AGPL-3.0 LICENSE.txt checked. Add three raw-only sphere cases at top counts 0/1/3, explicit bottom 0. Require actual positive body and outer-wall paths, no tagged interface at zero, positive interface at 1 and 3 with different quantized geometry and XY length, unchanged outer-wall geometry and E/XY. Seven synthetic assertions and diagnostic G-code/JSON. No strict monotonicity assumed; tagged interface paths do not independently prove exact interface layer count. CI pending; no new adapter admission, bottom-interface witnesses, arbitrary geometry, full-range equivalence, desktop parity, physical printing, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted raw top-interface layer witness; bounded top-count forwarding candidate

PR #532 passed [isolated Chrome #48038682837](https://github.com/temesotejam/layer-workbench/actions/runs/48038682837), squash-merged as 1c8dab1a79208c3ac90eb89424b852870d34966a. With bottom count explicitly zero, top 0/1/3 yields interface strokes 0/1295/1425, interface XY 0/1772.583859/2167.430475 mm, E 0/67.29036/82.30260 mm, outer-wall strokes 1168 unchanged. Pinned PrintConfig.cpp 7483–7512 and AGPL-3.0 checked again. Pinned Creality common/process records each specify top 2; bottom is absent in the root but 2 in both descendants. Add scalar integer top 0..3 only, preserve absence, explicit zero, independent support toggle and manual precedence. Add raw 2-layer reference and compare all four raw/restricted cases with identical tagged role sets, 1 um geometry and E/XY tolerance 1e-5. Bottom count is still deliberately unforwarded, so this is NOT full pinned CR-10 support equivalence; raw references use bottom 0, and the restricted adapter leaves bottom unspecified. CI pending, including the previously unwitnessed count 2. No public activation, print approval, engine rebuild, arbitrary geometry, exact spatial interface layer count or desktop parity. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted top interface forwarding; on-model bottom-interface witness

PR #533 passed [pinned profiles #48048046490](https://github.com/temesotejam/layer-workbench/actions/runs/48048046490) and [isolated Chrome #48048046489](https://github.com/temesotejam/layer-workbench/actions/runs/48048046489), squash-merged as f2a49a961f96afcf920a3af5c3111b68963a2163. All four restricted/direct top count cases matched across 39 role comparisons. At top count 2, interface strokes 1351, XY 1969.984451 mm, E 75.08632 mm; bottom still unforwarded. Selected-chain overlap 33/95/16 = 144/424, not-forwarded 280, unexplained=0. Previous main Chrome #48047750864 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7483-L7514), support-on-build-plate-only, bridge-no-support and small-overhang definitions, [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L83-L90), and AGPL-3.0 LICENSE.txt checked. Add a raw-only connected C-solid with elevated floor Z4 and cantilever underside Z16. Check closed oriented edges and analytic volume before conversion. With top count fixed at zero, normal auto support and on-model support explicitly allowed, compare bottom 0/1/2. Require no interface at zero; real positive tagged interface deposition above the floor (Z4–7 mm) at both positive counts, different quantized interface geometry, and unchanged outer-wall geometry/E per XY. Six synthetic acceptance/negative assertions and diagnostic G-code/JSON. CI pending; exact layer counts, negative one/same-as-top, bottom spacing and full range, adapter admission, desktop parity and physical printing remain unverified. No public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted raw bottom-interface witness; bounded bottom-count forwarding candidate

PR #534 passed [isolated Chrome #48055068600](https://github.com/temesotejam/layer-workbench/actions/runs/48055068600), squash-merged as a96d3e9bf9d21bd49525bbc044b97d5bbc58f9e2. With top count zero on the elevated-floor C-solid, bottom 0/1/2 yields interface strokes near Z4–7 of 0/68/136, interface XY 0/703.705151/1407.377994 mm, E 0/26.79501/57.89364 mm; outer wall 321 strokes preserved. Pinned upstream PrintConfig.cpp 7483–7514 and SupportParameters.hpp 83–90, AGPL-3.0 LICENSE.txt checked. Admit scalar integer bottom 0..2, preserve independent top count, absence, explicit zero, manual precedence, no automatic support enablement. Pinned CR-10 chain bottom values absent/2/2; expect one additional selected-chain key. Sentinel -1 (same as top), 3 and higher remain rejected pending witnesses. Three raw/restricted comparisons use the same C-solid with top=0 and matched unity flow settings. Six not-yet-admitted fixture-only controls (build-plate-only, critical-only, small-overhang removal, bridge-no-support, top and bottom Z distance) are injected only in the isolated CI wrapper, never the tested count. Require near-floor deposition for positive counts, absent interface at zero, equal observed role sets, 1 um quantized geometry and E/XY tolerance 1e-5. CI pending; this is not full CR-10 support equivalence, arbitrary geometry, exact layer count, native desktop parity, print approval or public WASM activation. No engine rebuild. Previous main Chrome #48054725303 cancelled during probe; cause not established. Strict native comparison #45704156131 remains failed.


## 2026-12-08 JST: accepted bottom-interface forwarding; raw same-as-top sentinel witness

PR #535 passed [pinned profiles #48068191023](https://github.com/temesotejam/layer-workbench/actions/runs/48068191023) and [isolated Chrome #48068191033](https://github.com/temesotejam/layer-workbench/actions/runs/48068191033), squash-merged as 1155f613d8f876455022de44bb9677064107510d. All three restricted/direct bottom-count cases matched across 32 observed role comparisons. Selected-chain overlap 33/96/16 = 145/424; not-forwarded 279, unexplained=0. Previous main Chrome #48067800444 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7483-L7514) and [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L19-L25) specify bottom -1 as same as current top; AGPL-3.0 LICENSE.txt checked. Reuse the unchanged elevated C-solid native fixture config and compare explicit bottom equal to top vs raw -1 for top 0/1/2/3. Require absence of interface at zero, real near-floor deposition at positive counts, and matching observed role sets, 1 um geometry and E/XY tolerance 1e-5 across each pair. Seven new slices (reuse existing explicit zero reference), seven synthetic assertions, G-code and JSON diagnostics. CI pending. The restricted adapter still rejects -1 and >=3; no new setting admission, exact spatial layer count, native desktop parity, public activation, physical printing or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted same-as-top raw witness; bounded sentinel forwarding candidate

PR #536 passed [isolated Chrome #48072940834](https://github.com/temesotejam/layer-workbench/actions/runs/48072940834), squash-merged as 73ef5c880bba2a74eb603dfe690a4ad731cab765. Raw explicit bottom equal to top and raw -1 match for top 0/1/2/3, near-floor interface strokes 0/68/136/204 respectively. Previous main Chrome #48072636838 passed. Pinned upstream PrintConfig.cpp 7483–7514, SupportParameters.hpp 19–25 and AGPL-3.0 LICENSE.txt rechecked. Extend the existing scalar bottom count to -1 or 0..3, preserve the sentinel itself through inheritance and manual top override so the native engine follows the final top value. Reject other negatives, fractional counts, arrays, units and values above 3. No automatic enable_support. Five restricted-vs-raw C-solid comparisons: sentinel with each top 0..3, plus explicit bottom three at top three. Preserve existing explicit bottom 0/1/2 witnesses, role geometry and E/XY comparison, fixture-only controls, and diagnostic-only scope. CI pending, no selected-chain key count increase expected. No native desktop parity, arbitrary geometry, full range, exact spatial count, printer readiness, public WASM activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted bottom sentinel forwarding; raw bottom spacing witness

PR #537 passed [pinned profiles #48091180512](https://github.com/temesotejam/layer-workbench/actions/runs/48091180512) and [isolated Chrome #48091180940](https://github.com/temesotejam/layer-workbench/actions/runs/48091180940), squash-merged as 9e589af58c0a09f00094bcb072b37ca5d9b3287f. All five restricted/direct cases match; near-floor strokes for bottom -1 at top 0/1/2/3 and explicit 3 at top 3 are 0/68/136/204/204. Selected-chain overlap remains 33/96/16 = 145/424, not-forwarded 279, unexplained=0. Previous main Chrome #48090797498 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7525-L7532) declares scalar bottom spacing in mm, min 0, default .5, zero means solid; [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L124-L133) computes bottom density separately from top. AGPL-3.0 LICENSE.txt rechecked. Reuse the elevated-floor C-solid with top count zero, bottom two, top spacing .5, and compare raw bottom spacing 0/.2/.5/.8 mm. Require positive tagged near-floor deposition, outer-wall geometry and E/XY preservation, greater interface XY at zero and .2 than .8 and distinct interface geometry. Eight synthetic positive/negative assertions; retain original raw/restricted count cases and diagnostic G-code/JSON. No assumption of strictly monotonic intermediate response or exact spatial layer count. New key remains unforwarded; CI pending, no full-range or arbitrary geometry equivalence, native desktop parity, printer readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted raw bottom spacing; bounded forwarding candidate

PR #538 passed [isolated Chrome #48104187842](https://github.com/temesotejam/layer-workbench/actions/runs/48104187842), squash-merged as 1dd1c8e795c5077442fba42e51295acbf267d6e3. Bottom spacing 0/.2/.5/.8 mm yields near-floor interface strokes 302/206/136/110 and interface XY 3167.660/2063.636/1407.378/1082.197 mm; outer wall 321 strokes unchanged. Pinned upstream PrintConfig.cpp 7525–7533, SupportParameters.hpp 124–133 and AGPL-3.0 LICENSE.txt rechecked. Pinned CR-10 chain omits bottom spacing in both parents and sets .5 in the leaf. Admit scalar mm 0 or .2.. .8 (three decimal precision), preserve explicit zero, omission, independent top spacing and manual precedence; no automatic support enablement. Compare four restricted slices against independent raw references using the same C-solid, with positive near-floor interface deposition, equal observed role sets, 1 um geometry and E/XY tolerance 1e-5. CI pending; expect one additional selected-chain key only after verification. No full-range or arbitrary geometry equivalence, native desktop parity, physical printing, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted bottom spacing forwarding; normal support base-pattern witness

PR #539 passed [pinned profiles #48110445478](https://github.com/temesotejam/layer-workbench/actions/runs/48110445478) and [isolated Chrome #48110445644](https://github.com/temesotejam/layer-workbench/actions/runs/48110445644), squash-merged as bd042baf66d28c529dababb4c107b1632ed12eac. All four restricted/direct cases matched across 44 observed role comparisons (11 per case), near-floor interface strokes 302/206/136/110. Selected-chain overlap 33/97/16 = 146/424, not-forwarded 278, unexplained=0. Previous main Chrome #48110087132 and Pages #48110087177 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7546-L7572) defines support_base_pattern as an enum; default normal support is documented as rectilinear, tree behavior differs. [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L145-L151) selects honeycomb separately. AGPL-3.0 LICENSE.txt checked. New raw-only normal(auto) C-solid witness with both interface counts zero, explicit default/rectilinear/honeycomb, actual positive tagged support deposition, default vs rectilinear base geometry/E-per-XY match, honeycomb distinct base geometry and preserved outer wall geometry/E-per-XY. Seven synthetic positive/negative checks and three real slices; diagnostics only. No restricted admission, grid/lightning/hollow or tree claims, arbitrary geometry, full native desktop parity, print readiness, public activation or engine rebuild. CI pending. Strict native comparison #45704156131 remains failed.

## 2026-12-09 JST: accepted normal support base-pattern witness; bounded forwarding candidate

PR #540 passed [isolated Chrome #48127417423](https://github.com/temesotejam/layer-workbench/actions/runs/48127417423), squash-merged as fb5a5bd4e47becd9fcf4d2b0995331e4b390f138. Raw normal(auto) C-solid with interfaces zero: default/rectilinear both 1207 support strokes, 13029.219717 mm XY; honeycomb 6109 strokes, 15685.571759 mm XY. Outer wall 321 strokes unchanged. Previous main Chrome #48127183317 and pinned profiles #48127182882 passed. Pinned upstream PrintConfig.cpp enum and AGPL-3.0 LICENSE.txt rechecked; all three pinned CR-10 process ancestors serialize rectilinear. Admit only exact default/rectilinear/honeycomb tokens, preserve omission and manual precedence, reject other patterns, non-string and UI labels. Never infer support enablement. Compare three restricted C-solid slices against independent raw references for role set, 1 um geometry and E/XY. CI pending; expect one extra selected-chain key only if verified. Normal support only, no tree/grid/lightning/hollow equivalence, desktop G-code parity, public activation, physical print readiness or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted normal support base-pattern forwarding; raw interface-pattern witness

PR #541 passed [pinned profiles #48134865076](https://github.com/temesotejam/layer-workbench/actions/runs/48134865076) and [isolated Chrome #48134864252](https://github.com/temesotejam/layer-workbench/actions/runs/48134864252), squash-merged as 962732c3fdc1c14f96587781534ce0c83f35e87b. All three restricted/direct base-pattern cases matched (10 observed roles per case). Selected-chain overlap 33/98/16 = 147/424, not-forwarded 277, unexplained=0. Previous main Chrome #48134555379 and Pages #48134555451 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7570-L7587) lists support_interface_pattern (auto/rectilinear/concentric/spiralinset/rectilinear_interlaced/grid); [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L145-L164) chooses concentric for auto zero-gap contact or explicit concentric, otherwise the density-dependent rectilinear/support-base path for auto/rectilinear. AGPL-3.0 LICENSE.txt rechecked. Add raw-only elevated C-solid cases auto/rectilinear/concentric with normal(auto), fixed rectilinear base, top count 0, bottom count 2, bottom spacing .5 mm and positive bottom Z gap .2 mm. Require actual near-floor tagged interface deposition, matching auto vs rectilinear contact geometry/E-per-XY, distinct concentric contact geometry, and unchanged outer-wall geometry/E-per-XY. Nine synthetic acceptance/negative assertions plus three real slices, diagnostic G-code/JSON. CI pending; no adapter admission, zero-gap or soluble-support equivalence, top contact, grid/spiral/interlaced or arbitrary geometry claims. No engine rebuild, public activation, native desktop parity or printing approval. Strict native comparison #45704156131 remains failed.

## 2026-12-09 JST: accepted raw interface-pattern witness; bounded forwarding candidate

PR #542 passed [isolated Chrome #48150280883](https://github.com/temesotejam/layer-workbench/actions/runs/48150280883), squash-merged as ebeab5baf2fee94e627fa004c1bb38481d824b2e. Raw normal(auto) elevated C-solid, positive bottom gap .2 mm, top=0, bottom=2: auto/rectilinear each 136 near-floor strokes, 1407.377994 mm XY, E 57.89364 mm; concentric 104 strokes, 1396.514504 mm XY, E 57.44564 mm. Outer wall 321 strokes unchanged. Previous main Chrome #48150018384, pinned profiles #48150018261 and Pages #48150018132 passed. Pinned upstream PrintConfig.cpp 7570–7587, SupportParameters.hpp 145–164 and AGPL-3.0 LICENSE.txt rechecked; CR-10 process parents omit the interface pattern and the leaf explicitly sets auto. Admit exact auto/rectilinear/concentric only, preserve omission, independent base pattern and manual precedence; reject other tokens and non-string values. Never infer enable_support. Compare three restricted C-solid slices to independent raw references with positive near-floor deposition, equal role sets, quantized geometry and E/XY, and repeat the pattern-effect predicate. CI pending; expect one additional selected-chain key if verified. No zero-gap/soluble/top-contact, other patterns, arbitrary geometry, desktop parity, public activation, printing approval or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted normal interface-pattern forwarding; raw positive bottom Z distance witness

PR #543 passed [pinned profiles #48160676412](https://github.com/temesotejam/layer-workbench/actions/runs/48160676412) and [isolated Chrome #48160676436](https://github.com/temesotejam/layer-workbench/actions/runs/48160676436), squash-merged as c905a46d239c7f263f6b9ac117d67c61c8eda9d6. Auto/rectilinear/concentric restricted-direct comparisons match; near-floor strokes 136/136/104. Selected-chain key overlap 33/99/16 = 148/424, not-forwarded 276, unexplained=0. Previous main Chrome #48160404515 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7400-L7424) declares bottom Z distance as a nonnegative float in mm (default .2). [Slicing.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Slicing.cpp#L95-L113) makes zero top gap override bottom gap when bottom interface layers exist; AGPL-3.0 LICENSE.txt checked. Hold top Z gap positive (.2 mm), top count zero, bottom count two and both patterns rectilinear on the existing elevated C-solid. Reuse the .2 mm raw reference and add .5/.8 mm raw bottom Z distance cases. Require actual tagged planar positive-E contact deposition near floor, increasing first contact deposition Z by >50 um between adjacent cases, and unchanged outer-wall geometry/E-per-XY. Eight synthetic assertions (including invalid geometry and absent extrusion); diagnostic JSON and two new G-code fixtures. This is a deliberately bounded hypothesis about emitted deposition heights, not an exact physical clearance measurement; layer scheduling can quantize the response. CI pending; zero-gap override, top gap, arbitrary range, restricted admission, native desktop parity and print readiness unverified. No public activation or engine rebuild. Strict native comparison #45704156131 remains failed; full effective profile equivalence is still unverified.

## 2026-12-09 JST: accepted positive bottom Z distance witness; bounded forwarding candidate

PR #544 passed [isolated Chrome #48167288119](https://github.com/temesotejam/layer-workbench/actions/runs/48167288119), squash-merged as 49ca716438e6568e427fdf97ef379aecab16f4b3. Actual near-floor contact deposition Z for requested .2/.5/.8 mm was 4.400/4.700/5.000 mm (first), 4.699/4.999/5.299 mm (last), 136 strokes each; observed=true. Previous main pinned profiles #48166957549, Chrome #48166957559 and Pages #48166957555 passed. Pinned PrintConfig.cpp 7400–7424, Slicing.cpp 95–113, AGPL-3.0 LICENSE.txt and actual CR-10 process chain rechecked; parents omit bottom Z distance, leaf sets .2 mm. Admit positive scalar .2–.8 mm, maximum three decimal places, preserve omission and manual precedence; reject zero, other out-of-range, vectors and percentages. Never infer enable_support. CI-only injection of the fixed .2 mm bottom gap remains only for earlier tests that omit the new key; the three new comparisons require the explicit gap from the real adapter, not injection. Top Z gap remains fixed .2 mm in CI, not admitted. Compare all observed roles, quantized geometry and E/XY and repeat the contact-Z response predicate. CI pending; expect one additional selected-chain key only if verified. No exact physical gap, zero-gap override, arbitrary geometry, desktop parity, public activation, printing approval or engine rebuild. Strict native comparison #45704156131 remains failed (10610 commands, 810.36 mm unmatched sparse paths each direction; effective full profile equivalence false).


## 2026-12-09 JST: accepted positive bottom Z distance forwarding; raw positive top Z distance witness

PR #545 passed [pinned profiles #48185757269](https://github.com/temesotejam/layer-workbench/actions/runs/48185757269) and [isolated Chrome #48185757240](https://github.com/temesotejam/layer-workbench/actions/runs/48185757240), squash-merged as 3ad3efdbc30db32b6d0a4b36e1b6cf855fbd4df2. Three restricted/direct cases matched actual deposition at 4.400/4.700/5.000 mm first Z, 136 strokes each; selected-chain overlap 33/100/16 = 149/424, not-forwarded 275, unexplained=0. Previous main Chrome #48185479380 and Pages #48185479644 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7394-L7411) defines top Z distance as nonnegative float mm (default .2); layer scheduling may round it. [Slicing.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Slicing.cpp#L89-L113) defines asymmetric zero-contact behavior. AGPL-3.0 LICENSE.txt checked. Raw-only C-solid witness fixes bottom gap .2, bottom count 0, top count 2, rectilinear base/interface, and compares top gap .2/.5/.8. Measure tagged positive-E planar interface strokes in the Z12–16 mm roof region, requiring at least four strokes and decreasing last deposition Z by >50 um for adjacent cases, while preserving outer-wall geometry/E per XY. Nine synthetic assertions including wrong region, zero extrusion and malformed geometry; three raw slices and diagnostic JSON. Hypothesis pending CI; no exact physical clearance, zero-gap, arbitrary geometry, restricted admission, native desktop parity, print readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains failed (10610 commands and 810.36 mm unmatched sparse paths each direction; effective full profile equivalence false).

## 2026-12-09 JST: accepted positive top Z distance witness; bounded forwarding candidate

PR #546 passed [isolated Chrome #48196440982](https://github.com/temesotejam/layer-workbench/actions/runs/48196440982), squash-merged as 4fd84d5b874b6b772459ffa5b9fb039a3ebaf0c0. Raw .2/.5/.8 mm top gaps yielded first Z 15.451/15.151/14.851 mm, last Z 15.750/15.450/15.150 mm, 154 strokes each; observed=true. Prior main pinned profiles #48196267231, Chrome #48196267344 and Pages #48196267343 passed. Pinned PrintConfig.cpp 7394–7424, Slicing.cpp 89–113, AGPL-3.0 LICENSE.txt and actual CR-10 chain checked: top gap .15/.2/.2 mm. Resolve the nearest top definition before validation; a shadowed .15 must not reject the valid .2 leaf, but effective .15 remains unadmitted. Admit positive scalar .2–.8 mm (max three decimal places); reject zero, vectors, percentages and unverified range. Preserve omission, independent bottom gap and manual precedence; never infer enable_support. CI-only fixed gap injection is disabled for explicitly tested top and bottom settings; three new restricted-vs-raw comparisons require real forwarding, all observed role geometry/E per XY, and decreasing roof contact Z. CI pending; expect one more selected-chain key if verified. No zero-gap, exact physical clearance, arbitrary geometry, native desktop parity, print readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains failed; full effective profile equivalence unverified.

## 2026-12-09 JST: accepted positive top Z distance; raw zero-gap bottom contact witness

PR #547 passed [pinned profiles #48198110704](https://github.com/temesotejam/layer-workbench/actions/runs/48198110704) and [isolated Chrome #48198110733](https://github.com/temesotejam/layer-workbench/actions/runs/48198110733), squash-merged as 96ceb505bf3e1e66226ada187b0219d2ec64c981. Three restricted/direct cases matched first/last roof contact Z 15.451/15.750, 15.151/15.450, 14.851/15.150 mm, 154 strokes each and all 33 observed role comparisons. Previous main Chrome #48197790605 and Pages #48197790601 passed. Selected-chain overlap expected 33/101/16 = 150/424 (274 not forwarded).

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7394-L7424), [Slicing.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Slicing.cpp#L89-L113) and gap assignment at L160–200, [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L145-L164), and AGPL-3.0 LICENSE.txt checked. Bottom contact with interface layers uses zero gap if either top or bottom Z gap is zero. On the elevated C-solid with top count zero, bottom count two and fixed rectilinear contact, add three raw slices (top/bottom .2/0, 0/.2, 0/.8), reusing the .2/.2 positive reference. Require actual tagged near-floor deposition, first Z lowered by >50 um for explicit zero bottom and zero top, and equal measured role geometry/E per XY for both zero-top cases. Do not require positive-vs-zero outer wall equality because zero contact may change bridge/object extrusion. Seven synthetic assertions; diagnostic G-code/JSON only. Hypothesis pending CI. No zero-gap adapter admission, top contact, auto/concentric equivalence, soluble material, exact physical gap, native desktop parity, printing approval, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.


## 2026-12-09 JST: accepted raw zero bottom contact; explicit zero forwarding candidate

PR #548 passed [isolated Chrome #48206742903](https://github.com/temesotejam/layer-workbench/actions/runs/48206742903), squash-merged as b1993730fc1b59d49968b09012c53d27ed2d2676. Positive top/bottom .2/.2 first/last Z 4.400/4.699 mm; .2/0 gives 4.200/4.496; 0/.2 and 0/.8 both 4.200/4.494, 136 near-floor strokes in all cases. Observed=true. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7394-L7424), [Slicing.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Slicing.cpp#L89-L113) and AGPL-3.0 LICENSE.txt rechecked. Extend existing restricted scalar validation to admit exact zero in addition to .2–.8 mm, preserving explicit zero, independent serialized companion setting, inheritance and manual precedence. Reject intermediate unverified positive values below .2, negatives, vectors and percentages; no support auto-enable. Add three restricted-vs-raw comparisons using the existing C-solid and require contact Z/role geometry/E per XY equality plus the asymmetric contact predicate. Compare each pair separately: explicit bottom zero and zero top differ in last Z by 2 um. CI pending; selected-chain key count unchanged. This is a bottom-contact witness with top interface count zero, not a proof of top interface, auto/concentric, soluble material, arbitrary geometry, physical gap, native desktop parity or print readiness. No public activation or engine rebuild. Strict native comparison #45704156131 remains failed.

## 2026-12-09 JST: accepted explicit zero Z forwarding; zero-contact automatic interface pattern witness

PR #549 passed [pinned profiles #48214906223](https://github.com/temesotejam/layer-workbench/actions/runs/48214906223) and [isolated Chrome #48214906252](https://github.com/temesotejam/layer-workbench/actions/runs/48214906252), squash-merged as 063af756ca24c7513cb57c1523810359d21ec26a. Three raw/restricted cases agree at first/last Z 4.200/4.496, 4.200/4.494, 4.200/4.494 mm (136 strokes each); all 31 observed role comparisons passed. Selected-chain overlap 33/101/16 = 150/424, not-forwarded 274, unexplained=0. Previous main Chrome #48214666176 and Pages #48214666078 passed.

Pinned upstream [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L145-L164), [Slicing.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Slicing.cpp#L89-L113) and AGPL-3.0 LICENSE.txt checked. Without top interface layers, the auto pattern uses the bottom zero-gap flag, selecting concentric for zero contact. The new test fixes top count 0, bottom count 2, top Z gap 0, bottom Z gap .2 mm, and adds auto/concentric slices through raw and restricted APIs (four new slices); reuse the independently generated rectilinear control. Require actual near-floor tagged positive-E deposition, unchanged outer walls within this gap regime, complete measured role geometry/E per XY equivalence for auto vs concentric and raw vs restricted, and different interface geometry from rectilinear. Nine synthetic assertions reject absent, altered, wrong-region and non-extruding paths. CI pending. No new adapter settings, no upper contact or soluble material equivalence, physical clearance, native desktop parity, public activation, printing approval or engine rebuild. Strict native comparison #45704156131 remains unresolved as previously recorded.


## 2026-12-09 JST: accepted zero-contact pattern witness; raw support/object XY clearance

PR #550 passed [isolated Chrome #48222549474](https://github.com/temesotejam/layer-workbench/actions/runs/48222549474), squash-merged as 83f82f5c3c858d65ec6c1635da3fea63b7c99273. Auto/concentric each produced 104 near-floor strokes (Z 4.200–4.494 mm, XY 1396.514504 mm, commanded E 57.0264 mm), versus rectilinear 136 strokes. All 20 restricted/raw role comparisons matched; raw and restricted pattern predicates true. Previous main Chrome #48222391514, pinned profiles #48222391632 and Pages #48222391561 passed. Selected-chain overlap unchanged (150/424).

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7340-L7348) defines support_object_xy_distance as a scalar mm (0–10); [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L102-L103) separates general and first-layer XY gaps; [SupportMaterial.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportMaterial.cpp#L3332-L3393) trims by gap for overlapping layers, with exceptions. AGPL-3.0 LICENSE.txt checked. Raw-only normal support C-solid witness fixes both interfaces to zero and both Z distances .2 mm; compare explicit .2/.6/1.2 mm XY gap. Use positive-E planar role geometry from the existing parser, at mid-web Z7–13 mm, clip support strokes to central half of wall Y span, measure facing centerline envelope separation with at least four strokes and two support Z levels, reject overlap, require increases >50 um and unchanged outer-wall geometry/E per XY. Eleven synthetic assertions (clipping, wrong order, overlap, missing/invalid deposition, outer-wall drift). Three raw slices with diagnostic JSON. This is a hypothesis pending CI, not physical edge clearance, same-Z nearest distance, first-layer XY clearance, arbitrary geometry, restricted adapter admission, native desktop parity or print readiness. No public activation or engine rebuild. Strict native comparison #45704156131 remains failed (10610 commands, 810.36 mm unmatched sparse paths each direction; full effective profile equivalence unverified).

## 2026-12-09 JST: accepted raw support/object XY witness; bounded forwarding candidate

PR #551 passed [isolated Chrome #48230216410](https://github.com/temesotejam/layer-workbench/actions/runs/48230216410), squash-merged as 7a79c79ed76edcbd5999546dd2bf0f78828caf56. For requested .2/.6/1.2 mm, mid-web facing centerline gaps were .593/.993/1.593 mm, 140 clipped support strokes and 20 Z levels each; outer wall unchanged, observed=true. Previous main Chrome #48229973650 and Pages #48229973845 passed.

Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7340-L7348), [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L102-L103) and AGPL-3.0 LICENSE.txt rechecked. Actual CR-10 process chain serializes .5/.35/.35 mm. Admit only scalar absolute .2–1.2 mm (three decimals), preserve inheritance, omission, manual precedence and independent Z gaps; reject zero, first-layer XY gap and unverified ranges/units. Do not infer support enablement. Three restricted slices compare against raw references for identical measured mid-web clearance and all observed role geometry/E per XY; also repeat the increasing-clearance predicate. CI pending; expect one additional selected-chain key if verified. No physical edge clearance, first-layer or tree support, arbitrary geometry, desktop parity, print readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains failed (10610 commands, 810.36 mm unmatched sparse paths each direction; effective full profile equivalence unverified).


## 2026-12-09 JST: accepted normal XY forwarding; first-layer XY gap witness

PR #552 passed [pinned profiles #48237745988](https://github.com/temesotejam/layer-workbench/actions/runs/48237745988) and [isolated Chrome #48237745922](https://github.com/temesotejam/layer-workbench/actions/runs/48237745922), squash-merged as 7c529996072b14dd19894b830461c506c56e650f. All 30 observed restricted/raw role comparisons match; for .2/.6/1.2 mm the measured mid-web centerline gaps are .593/.993/1.593 mm in both paths, 140 clipped support strokes and 20 Z levels each. Pinned selected-chain overlap 33/102/16 = 151/424, not-forwarded 273, unexplained=0. Previous main Chrome #48237515246 and Pages #48237515436 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7350-L7359), [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L102-L103), [SupportCommon.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportCommon.cpp#L541-L556) and AGPL-3.0 LICENSE.txt checked: the first-layer gap independently trims expanded support column bases. New raw-only test removes the elevated floor of the C-solid to make a closed inverted-L witness (analytic volume 4640 mm³); fixes normal gap .2, first-layer height .25, base expansion 2 mm, no interfaces/raft/brim. Vary only first-layer gap .2/.6/1.2 mm. Require positive-E planar tagged strokes at Z .25, increasing facing centerline clearance (>50 um per step), unchanged mid-web centerline clearance and unchanged outer wall geometry/E per XY. Eight synthetic assertions; three raw slices and diagnostic JSON. CI pending: no first-layer key admission, physical edge clearance, arbitrary geometry, tree support, desktop parity, print readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.

## 2026-12-09 JST: accepted first-layer XY witness; bounded forwarding candidate

PR #553 passed [isolated Chrome #48245722125](https://github.com/temesotejam/layer-workbench/actions/runs/48245722125), squash-merged as 66bf2fcf92a30659eeed801d156f30dacd9f967e. Requested .2/.6/1.2 mm yielded first-layer facing centerline gaps .620/1.020/1.620 mm, 74/73/72 support strokes, one Z plane each; mid-web gap .593 mm, 140 strokes and 20 Z levels each, observed=true. Previous main Chrome #48245367893 passed. Pinned upstream PrintConfig.cpp L7350-L7359 (coFloat 0–10 mm, default .2), SupportCommon.cpp L541-L556 and AGPL-3.0 LICENSE.txt rechecked. Pinned CR-10 process chain omits the key: do not forward a synthesized default, so selected-chain overlap is expected to remain 151/424. Admit only .2–1.2 mm absolute scalar with three decimal places, independent of normal gap and support enablement; preserve omission, inheritance and manual precedence. Three restricted slices use the same inverted L, fixed 2 mm base expansion only in the isolated CI wrapper, and require matching raw first/mid-web clearance, all observed role geometry/E per XY and independent first-layer effect. CI pending. No physical edge clearance, arbitrary geometry, tree support, desktop parity, print readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.

## 2026-12-09 JST: accepted first-layer XY forwarding; raw first-layer support expansion witness

PR #554 merged as e74e1f47122873f1bc25de8b1d1a7e1fd85042cd; [pinned profiles #48254128496](https://github.com/temesotejam/layer-workbench/actions/runs/48254128496), [isolated Chrome #48254128439](https://github.com/temesotejam/layer-workbench/actions/runs/48254128439), and post-merge [profiles #48255179433](https://github.com/temesotejam/layer-workbench/actions/runs/48255179433), [Chrome #48255179477](https://github.com/temesotejam/layer-workbench/actions/runs/48255179477), [Pages #48255179496](https://github.com/temesotejam/layer-workbench/actions/runs/48255179496) passed. Selected-chain overlap unchanged (151/424).

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L6082-L6090), [SupportCommon.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportCommon.cpp#L449-L556), and AGPL-3.0 LICENSE.txt checked: nonnegative raft_first_layer_expansion inflates support bases with first-layer object trimming (belt case excluded). Raw-only flat-bed inverted-L witness fixes both XY gaps .2 mm, no raft/brim/interfaces and first Z .25 mm. Compare 0/2/4 mm, reusing existing 2 mm raw slice and adding two slices. Require at least four planar positive-E role strokes and increasing maximum X away from web (>500 um each step), unchanged mid-web clearance and outer wall geometry/E per XY. Nine synthetic assertions, diagnostic JSON. Hypothesis pending CI; no adapter admission, physical adhesion, exact polygon offset, raft/tree/belt equivalence, desktop parity, printing approval, public activation or engine rebuild. Strict native comparison #45704156131 remains failed.

## 2026-12-09 JST: accepted raw first-layer expansion witness; bounded forwarding candidate

PR #556 passed [isolated Chrome #48262996496](https://github.com/temesotejam/layer-workbench/actions/runs/48262996496), squash-merged as a5319361184cd8b6f4b178287cee5d40154b3bd6. For 0/2/4 mm expansion, maximum first-layer support centerline X was 162.171/164.171/166.171 mm, strokes 152/181/212; unchanged mid-web clearance .593 mm (140 strokes, 20 Z planes) and outer walls, observed=true. Pinned PrintConfig.cpp L6082-L6090 and SupportCommon.cpp L449-L470 and AGPL-3.0 LICENSE.txt rechecked. Official CR-10 process chain omits the key in both parents and explicitly sets 2 in the leaf. Admit scalar 0–4 mm at three-decimal precision, including explicit zero, independent of gap and support enablement; preserve omission and manual precedence. Three restricted slices pass the actual expansion setting (no fixture injection) and require envelope, mid-web and observed role geometry/E per XY equivalence against raw. CI pending; expect selected-chain overlap 152/424 if verified. No physical adhesion, exact polygon offset, raft/tree/belt equivalence, native desktop parity, printing approval, public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.

 
## 2026-12-09 JST: accepted first-layer expansion forwarding; raw signed normal-support expansion witness

PR #557 passed [pinned profiles #48273069584](https://github.com/temesotejam/layer-workbench/actions/runs/48273069584) and [isolated Chrome #48273069506](https://github.com/temesotejam/layer-workbench/actions/runs/48273069506), squash-merged as 496619919b4c4567ac97dfce73a29e669faf511f. For 0/2/4 mm, raw and restricted maximum first-layer support X 162.171/164.171/166.171 mm, 152/181/212 first-layer strokes, identical facing mid-web clearance .593 mm. All 30 observed restricted/raw role geometry and E/XY comparisons matched. Selected-chain overlap 152/424 from pinned profiles, not-forwarded 272. Previous main Chrome #48272777752 and Pages #48272777181 passed.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7599-L7605) defines signed scalar support_expansion (mm, default 0), and [SupportMaterial.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportMaterial.cpp#L1605-L1610) expands/shrinks overhang polygons before accumulating them. AGPL-3.0 LICENSE.txt checked. Raw-only elevated C-solid normal support witness fixes both Z gaps and normal XY gap .2 mm, no interfaces, varies only -1/0/+1 mm with explicit zero control. Require positive-E planar support at Z7–13 mm with >=4 strokes and >=2 distinct planes, increasing maximum X away from web (>200 um per step), unchanged outer-wall geometry/E per XY. Ten synthetic assertions, three raw slices and JSON diagnostics of XY envelopes and facing centerline gap. Pending CI; does not assert exact polygon offset, physical clearance, tree support, arbitrary geometry, adapter admission, native desktop parity, printing approval or public activation. No engine rebuild. Strict native comparison #45704156131 still failed (10610 commands, 810.36 mm unmatched sparse paths each direction; full effective profile equivalence unverified).


### 2026-12-09 JST: signed expansion witness failed; grid-aware follow-up

[Chrome #48283501563](https://github.com/temesotejam/layer-workbench/actions/runs/48283501563) failed the strict monotonic predicate, not the WASM build. Explicit -1/0/+1 mm produced mid-web max X 162.198/162.198/165.064 mm, all with 400 support strokes and 20 Z planes; facing centerline clearance remained .593 mm. The pinned [SupportMaterial.cpp L695-L752](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportMaterial.cpp#L695-L752) derives grid resolution from pattern spacing plus flow spacing and aligns bounds to the grid; the 2.866 mm observed step is consistent with grid snapping (hypothesis, not proven). The same source L1608 calls expand for nonzero signed values, while [ClipperUtils.hpp L396-L407](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/ClipperUtils.hpp#L396-L407) asserts positive expand delta in assertion-enabled builds; signed behavior needs native release comparison before admission. Retain -1/0/+1 and add -4 mm, larger than the observed grid step. Require ordered nondecreasing max X for negative cases, >200 um shrink at -4 and growth at +1, and unchanged outer walls. Synthetic guards reject no shrink, no growth, reversal, sub-threshold effects and altered outer walls. No signed setting admission or change to engine/production. CI pending; no native parity claim.


## 2026-12-09 JST: accepted signed raw normal expansion; nonnegative forwarding candidate

PR #558 passed [isolated Chrome #48293717613](https://github.com/temesotejam/layer-workbench/actions/runs/48293717613), squash-merged as 6753f54ba6c7540d8502c7e5f1ca87330ff5e84e. Requested -4/-1/0/+1 mm gave max X 159.332/162.198/162.198/165.064 mm, strokes 260/400/400/400, 20 Z levels each; facing clearance 2.611/.593/.593/.593 mm. Observed=true; the earlier -1 vs 0 strict inequality failed in #48283501563. This is consistent with support-grid quantization, not proof of exact offset or native parity. Pinned upstream PrintConfig.cpp L7599–7605 defines signed scalar support_expansion; ClipperUtils.hpp L396–407 asserts positive delta in expand(). Negative values are intentionally withheld from the restricted adapter until native negative behavior is independently verified; only absolute 0–1 mm at three-decimal precision is admitted, preserving explicit zero, inheritance, omission, independent base expansion and manual precedence. CR-10 selected chain omits key in both parents and explicitly sets 0 in leaf. Two restricted slices (0/+1) compare independently against the raw envelope, clearance, and all measured role geometry/E per XY, and require growth. AGPL-3.0 LICENSE.txt checked; no upstream profile data committed. CI pending; expect selected-chain overlap 153/424 if verified. No engine rebuild, public activation, physical clearance/adhesion, negative forwarding, tree support, desktop parity or print readiness. Native strict comparison #45704156131 remains unresolved.


## 2026-12-09 JST: accepted normal-support forwarding and Prepare dense inputs; Z-only preview classification

PR #559 passed [pinned profiles #48304106606](https://github.com/temesotejam/layer-workbench/actions/runs/48304106606) and [isolated Chrome #48304106570](https://github.com/temesotejam/layer-workbench/actions/runs/48304106570), merged as b7c0ab22ffd7f3e2e1a04dc9562081acbe4a5d2b. Main [Chrome #48305596060](https://github.com/temesotejam/layer-workbench/actions/runs/48305596060), [profiles #48305595900](https://github.com/temesotejam/layer-workbench/actions/runs/48305595900) and [Pages #48305595873](https://github.com/temesotejam/layer-workbench/actions/runs/48305595873) passed. Negative support expansion still withheld. PR #560 passed [browser Prepare #48305797135](https://github.com/temesotejam/layer-workbench/actions/runs/48305797135), squash-merged as fa7924d76c368e1f8515f00a0a3164f014c608cd.

Pinned [GCodeProcessor.cpp L5235-L5251](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5235-L5251) distinguishes Z-only positive E travel from XY extrusion and stationary unretraction. AGPL-3.0 LICENSE.txt checked. The isolated preview previously classified any positive E linear XYZ move as extrusion. Restrict linear deposition to XY displacement, retain modal E updates and vertical travel geometry, keep sloped XY deposition and arcs unchanged. Synthetic M82/M83 witnesses check path geometry, counts, feature attribution and E delta after both Z-only and E-only commands. Pending CI; not a full native preview port (wipe, arc classification, firmware dialect, physical deposition and printer readiness remain outside this proof). No engine rebuild or public engine activation.

## 2026-12-09 JST: preview wipe classification candidate

PR #561 passed [preview #48314822704](https://github.com/temesotejam/layer-workbench/actions/runs/48314822704), [isolated Chrome #48314822831](https://github.com/temesotejam/layer-workbench/actions/runs/48314822831) and [native CLI probe #48314822405](https://github.com/temesotejam/layer-workbench/actions/runs/48314822405), squash-merged as c5af94e4fc76b5ae9f9ba2e6d47c4355b9045ee0. This does not establish strict native slice parity.

Pinned upstream [GCodeProcessor.cpp tags L105-L106](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L105-L106), [L4485-L4494](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L4485-L4494), [L5235-L5251](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5235-L5251) and arc discretization L6233 give Wipe precedence over normal move types. AGPL-3.0 LICENSE.txt checked. Recognize exact standalone WIPE_START/END markers in the isolated parser; do not confuse wipe tower markers or arbitrary inline comments. Keep modal E and geometry (including bounded arcs), mark wipe segments with wipe:true and use the existing non-deposition/travel bucket (no dedicated color yet). Four synthetic witnesses cover M82/M83, a positive-E arc, and false marker avoidance. Pending CI; no full native preview/firmware interpretation, physical extrusion, print safety, public engine activation or engine rebuild claim.


## 2026-12-10 JST: accepted wipe classification; stationary E point-event candidate

PR #562 passed [preview #48326588220](https://github.com/temesotejam/layer-workbench/actions/runs/48326588220), [native CLI smoke #48326588197](https://github.com/temesotejam/layer-workbench/actions/runs/48326588197), and [isolated Chrome #48326588177](https://github.com/temesotejam/layer-workbench/actions/runs/48326588177), squash-merged as 4d440eecd71e9040bacbaaa8851d4a70983fbc35.

Pinned [GCodeProcessor.cpp L5235–5251](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5235-L5251) distinguishes stationary signed E from moving travel/extrusion, with wipe precedence. AGPL-3.0 LICENSE.txt checked. The diagnostic parser now proposes separate located stationary linear retract/unretract point records with signed commanded E in mm, tool label and optional source line. Use the existing E/XYZ tolerances, unknown-origin guards and shared segment/event budget; preserve geometric counts, existing layers and modal E. Synthetic tests cover M82/M83, moving negative E, wipe suppression, G92, unknown tool/home position, inch conversion and mixed budget exhaustion. CI pending. No UI markers/filter, G10/G11 firmware retract interpretation, physical retraction amount, engine rebuild, production engine activation, desktop parity or print readiness claim. Strict native same-archive comparison #45704156131 remains unresolved.


## 2026-12-10 JST: stationary event forwarding accepted; opt-in firmware retract intent

PR #563 passed [preview #48339160015](https://github.com/temesotejam/layer-workbench/actions/runs/48339160015), [isolated Chrome #48339160012](https://github.com/temesotejam/layer-workbench/actions/runs/48339160012) and [native CLI #48339160437](https://github.com/temesotejam/layer-workbench/actions/runs/48339160437), squash-merged as a262917b124d2c1bf92d11741fc14f1df35f5807.

Pinned upstream [GCodeProcessor.cpp L6399–6447](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L6399-L6447) emulates G10/G11 with profile-dependent E/F and restores the modal feedrate; G22/G23 store retract/unretract vertices. AGPL-3.0 LICENSE.txt checked. Add explicit parser-only firmwareRetractionCommands:true opt-in, bare commands only: G10 is dialect ambiguous, and no firmware profile is established. Record located, bounded point intent with commandedDeltaEMm:null, original source command and tool label, never fabricate distance or modify explicit E/XYZ/F registers. Preserve linear mode only for recognized bare commands; keep conservative existing behavior otherwise. Wipe precedence, unknown origin and shared point/segment limits retained. Synthetic witnesses cover M82/M83, opt-out, arguments, unknown origin, wipe, source lines, modal speed and bounds. CI pending. No automatic UI enablement, dedicated marker drawing, profile-aware firmware simulation, physical printing approval, engine rebuild or public WASM activation. Strict native archive comparison #45704156131 remains failed.


## 2026-12-10 JST: accepted firmware intent; isolated wipe path display candidate

PR #564 passed [preview #48351911336](https://github.com/temesotejam/layer-workbench/actions/runs/48351911336), [native CLI #48351911344](https://github.com/temesotejam/layer-workbench/actions/runs/48351911344) and [isolated Chrome #48351911369](https://github.com/temesotejam/layer-workbench/actions/runs/48351911369), squash-merged as 7c595530073de70012fe047d541a669dfd4569b0. Pinned upstream [GCodeProcessor.cpp L5235–5251](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5235-L5251) treats Wipe as a separate move type with precedence; AGPL-3.0 LICENSE.txt checked. The localhost diagnostic 2D/3D previews propose a dedicated magenta wipe palette and wipe-only filter, populated only when the bounded parser reports explicitly tagged wipe paths. Retain the all-path and deposition filter semantics, layer grouping, extrusion counts and WASM output. Unit and synthetic actual-Chrome tests cover distinct feature names, normal travel, selected path counts and clearing. Pending CI; the chosen color is a diagnostic choice, not native color parity. No point marker rendering, firmware opt-in change, public engine activation, engine rebuild or print readiness claim. Strict comparison #45704156131 remains failed.


## 2026-12-10 JST: accepted wipe display; bounded retract/unretract point display candidate

PR #565 passed [preview #48364411472](https://github.com/temesotejam/layer-workbench/actions/runs/48364411472) and [isolated Chrome #48364411590](https://github.com/temesotejam/layer-workbench/actions/runs/48364411590), squash-merged as 6740d322228f1ec91fff27b4f1cede4584c85e0a. Pinned upstream [GCodeProcessor.cpp L5235–5251](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5235-L5251) distinguishes stationary retract/unretract from travel and wipe; AGPL-3.0 LICENSE.txt checked. Group explicit-E point events only at matching rounded existing destination-Z layers, report omitted unmatched events, keep segment counts separate. Propose red/blue 2D circles and 3D points with separate filters, layer visibility and clearing tests. Coincident markers may overlap; diagnostic colors/sizes are not desktop parity. No firmware opt-in change, physical E simulation, print readiness, engine rebuild or public WASM activation. CI pending. Strict native comparison #45704156131 remains failed.


## 2026-12-10 JST: accepted retract markers; global relative E preview candidate

PR #566 passed [preview #48376713837](https://github.com/temesotejam/layer-workbench/actions/runs/48376713837) and [isolated Chrome #48376713957](https://github.com/temesotejam/layer-workbench/actions/runs/48376713957), squash-merged as 47c29b03eb31d7c182ccdfceaba591fb3518bbb5. Pinned upstream [GCodeProcessor.cpp L5253-L5275](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5253-L5275), [L5753-L5755](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5753-L5755) and modal handlers L6519-L6527/L6584-L6592 establish that E is relative when G91 OR M83 is active in the desktop preview. AGPL-3.0 LICENSE.txt checked. The existing diagnostic parser treated M82 as absolute even during G91, causing a false negative E delta on forward deposition and misclassified stationary events. Compute one effective E mode for linear/arc position, signed delta and unknown-register re-anchoring. Regression covers modal restoration, arc continuation and tool-change unknown E origin. Old behavior reproduced; parser suite executed with a lightweight V8 assertion shim; standard Node and Chrome CI pending. This is pinned desktop preview semantics, not a claim about all firmware dialects. No engine rebuild, G-code generation change, public WASM enablement or printing approval. Strict native comparison #45704156131 remains failed.


## 2026-12-10 JST: accepted relative E mode; located XYZ G92 origin candidate

PR #567 passed [preview #48388602595](https://github.com/temesotejam/layer-workbench/actions/runs/48388602595), [native CLI #48388602619](https://github.com/temesotejam/layer-workbench/actions/runs/48388602619) and [isolated Chrome #48388602916](https://github.com/temesotejam/layer-workbench/actions/runs/48388602916), squash-merged as 178f73737e6a9c3bf5b0dd02dedee64588db0e70.

Pinned upstream [GCodeProcessor.cpp L5253–5270](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5253-L5270) and [G92 L6529–6573](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L6529-L6573) keep physical XYZ and update logical origin offsets. AGPL-3.0 LICENSE.txt checked. Propose explicit XYZ G92 offsets on known coordinates; absolute motion and explicit absolute arc centers use offsets, relative moves and E reset semantics stay independent. Preserve existing diagnostic re-anchor behavior for unknown XYZ, discard stale offsets on first absolute re-anchor. Bounded logical coordinates; bare G92, unknown-origin physical equivalence and belt-specific transforms remain outside this proof. Synthetic regression reproduced the old phantom jump; 24 PASS log groups under a V8 assertion shim after change; actual Node/Chrome CI pending. No native engine, production activation, physical print readiness or strict same-archive parity claim.


## 2026-12-10 JST: accepted located G92; bare G92 origin candidate

PR #568 passed [preview #48411528135](https://github.com/temesotejam/layer-workbench/actions/runs/48411528135), [native CLI #48411528155](https://github.com/temesotejam/layer-workbench/actions/runs/48411528155), and [isolated Chrome #48411528108](https://github.com/temesotejam/layer-workbench/actions/runs/48411528108), squash-merged as bdb9fea3ecf8dc125ea44c09754366274d08f111. The previous feature-filter failure was corrected without relaxing unmatched-layer rejection.

Pinned upstream [GCodeProcessor.cpp L6529–6575](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L6529-L6575) sets origins for all axes on bare G92, but not on unknown-axis arguments. [L5253–5270](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/GCode/GCodeProcessor.cpp#L5253-L5270) applies origin plus absolute word, with relative moves independent. AGPL-3.0 LICENSE.txt checked. Update located XYZ and known E origins, retain upstream explicit E assignment semantics in the known frame, discard stale E offset when re-anchoring an unknown register; preserve unknown XYZ policy. Reject overflow from inch E reset. Synthetic regression fails old parser and passes new parser under lightweight V8 assertion shim (25 PASS log groups); standard Node/Chrome CI pending. Not a general firmware G92 specification, full desktop arc/unknown-origin/physical parity, engine rebuild, public activation or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted bare G92; raw automatic tree support witness candidate

PR #569 passed [preview #48422585292](https://github.com/temesotejam/layer-workbench/actions/runs/48422585292), [native CLI #48422584372](https://github.com/temesotejam/layer-workbench/actions/runs/48422584372), and [isolated Chrome #48422584308](https://github.com/temesotejam/layer-workbench/actions/runs/48422584308), squash-merged as 6ed09fc4fb78ee895731d5294abaf3d1f9b38f30.

Pinned upstream [PrintConfig.cpp L7323–7338](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7323-L7338) defines distinct normal(auto) and tree(auto) tokens; [L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) defines default support style (strategy-dependent). AGPL-3.0 LICENSE.txt checked. Propose a raw-only pair of isolated Chrome slices using the existing closed elevated C-solid, same explicit default style, zero expansion, equal XY/Z gaps and no interface layers. Change only support_type. Require real tagged positive-E planar support body paths at >=2 mid-web Z levels for both, different sorted mid-web segment multisets, and unchanged outer-wall geometry and E/XY. Five synthetic assertions reject unchanged paths, first-layer-only changes, missing middle layers, or altered outer walls. Numeric-only diagnostic raw-auto-tree-support-type.json; no new raw G-code artifact. CI pending. This tests response to a strategy token, not tree topology, branch parameter behavior, adapter admission, native desktop parity, print readiness or public activation. No engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw automatic tree strategy; explicit override candidate

PR #570 passed [isolated Chrome #48432674210](https://github.com/temesotejam/layer-workbench/actions/runs/48432674210), squash-merged as fb44065ab260beb55e3b50a0c06104da2cc8b6a2. Raw normal(auto) versus tree(auto) produced 400 versus 21,398 positive-E mid-web planar strokes at 20 versus 24 Z levels; total support XY 13,076.3137 versus 20,703.8868 mm, with outer wall invariant. Pinned upstream [PrintConfig.cpp L7323–7338](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7323-L7338), [L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) and AGPL-3.0 LICENSE.txt inspected. Propose explicit localhost override of only normal(auto)/tree(auto), requiring enable_support=1, fixed default style, rejecting nonzero normal expansion for tree. Both init/native-json transport tested, no silent vendor profile admission or manual enforcer/style support. Compare actual restricted C-solid slices to the independent raw references for all role geometry and E/XY and require mid-web strategy effect. Numeric-only report; CI pending. No topology, native desktop parity, printer readiness or public activation claim. No engine rebuild.


## 2026-12-10 JST: accepted restricted auto tree strategy; raw strong tree style witness candidate

PR #571 passed [pinned profiles #48441832771](https://github.com/temesotejam/layer-workbench/actions/runs/48441832771) and [isolated Chrome #48441832710](https://github.com/temesotejam/layer-workbench/actions/runs/48441832710), squash-merged as 361161e5bbd101e8c4d51f7ff8ae2bf5eda26275. Restricted normal(auto)/tree(auto) match the independent raw role geometry and E/XY (mid-web 400/21398 strokes at 20/24 Z levels). Only explicit local overrides are admitted; vendor preset style/strategy admission remains unchanged.

Pinned upstream [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) defines tree_strong and default (Grid/Organic); [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) distinguishes the strong strategy. AGPL-3.0 LICENSE.txt checked. Reuse the preceding raw default tree(auto) measurement and add one raw slice with only support_style changed to tree_strong, using the same C-solid, gaps, pattern and flow controls. Reuse the existing guarded rawTreeTypeEffect predicate (both cases need actual positive-E mid-web support at multiple levels, distinct segment multisets and unchanged outer walls). Report numeric-only raw-tree-strong-style.json. CI pending; a distinct path is evidence of response, not proof of branch topology, physical strength, material efficiency, native parity or print readiness. No style adapter admission, engine rebuild or public activation. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw strong tree style; explicit restricted forwarding candidate

PR #572 passed [isolated Chrome #48450181555](https://github.com/temesotejam/layer-workbench/actions/runs/48450181555), squash-merged as 2cd51fa26a5944be107770a1c348a37986baf999. Default versus tree_strong: 21,398 versus 17,690 mid-web strokes, 24 versus 20 Z levels, total support XY 20,703.8868 versus 24,345.1386 mm; outer wall invariant. Pinned upstream [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) and AGPL-3.0 LICENSE.txt checked. Propose only explicit tree_strong with explicit enable_support=1 and tree(auto), never from a selected profile; implicit default unchanged, other styles withheld. Verify both init/native-json and rejection before session creation. One additional restricted C-solid slice against independent raw oracle, require identical role geometry and E/XY and a changed mid-web path versus restricted default. Numeric-only report; CI pending. No native engine rebuild, topology/strength claim, public activation or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted restricted strong tree; raw slim tree witness candidate

PR #573 passed [pinned profiles #48458298998](https://github.com/temesotejam/layer-workbench/actions/runs/48458298998) and [isolated Chrome #48458299055](https://github.com/temesotejam/layer-workbench/actions/runs/48458299055), squash-merged as 2334e012384e462ec55e4bcf83b2bef41abcd501. Restricted tree_strong matched independent raw geometry and E/XY for all ten measured roles; support 45,669 total strokes, 17,690 mid-web strokes at 20 levels, 24,345.1386 mm XY and 1,054.00939 mm commanded E. Explicit overrides only, no vendor preset admission.

Pinned upstream [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) defines tree_slim and [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) selects a slim strategy; AGPL-3.0 LICENSE.txt inspected. Reuse the raw default tree reference and add one raw tree_slim slice with identical elevated C-solid, gaps, pattern and flow controls. Require real mid-web support at multiple levels, distinct segment multisets and preserved outer walls using existing rawTreeTypeEffect with its negative witnesses. Numeric-only raw-tree-slim-style.json; CI pending. No adapter admission, topology/material savings/physical strength proof, engine rebuild, public activation, native desktop parity or print readiness claim. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw slim tree; explicit restricted forwarding candidate

PR #574 passed [isolated Chrome #48466007358](https://github.com/temesotejam/layer-workbench/actions/runs/48466007358/job/148878090869), squash-merged as 2dd48cb54651ca37d19b8792a61d6339b4ba5277. Default versus tree_slim: 21,398 versus 18,802 mid-web strokes, 24 versus 20 Z levels, total support XY 20,703.8868 versus 23,923.7672 mm, commanded E 778.37054 versus 1,037.58570 mm; outer wall invariant. Pinned upstream [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) and AGPL-3.0 LICENSE.txt inspected. Admit only explicit tree_slim with the existing explicit enable_support=1 and tree(auto) gate. Existing generic slice-stl forwarding is unchanged. Check both API boundaries and all existing strong-style rejection cases for both styles; unverified styles remain rejected. One additional restricted C-solid slice compared with independent raw slim geometry and E/XY plus distinct mid-web paths versus restricted default. CI pending. No vendor preset admission, native engine rebuild, topology/strength/material savings claim, public activation, native desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted restricted slim tree; raw hybrid tree witness candidate

PR #575 passed [pinned profiles #48473598264](https://github.com/temesotejam/layer-workbench/actions/runs/48473598264) and [isolated Chrome #48473598255](https://github.com/temesotejam/layer-workbench/actions/runs/48473598255/job/148903644356), squash-merged as b0213bc404fd7e6615e3d588d6a2a4fe862775b6. Restricted tree_slim matched independent raw geometry and E/XY for all ten measured roles; support 47,606 total strokes, 18,802 mid-web strokes at 20 levels, 23,923.7672 mm XY and 1,037.58570 mm commanded E. Explicit overrides only.

Pinned upstream [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641) defines tree_hybrid for flat overhangs; [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) has hybrid-specific default pattern handling. AGPL-3.0 LICENSE.txt checked. Add one raw C-solid slice with only support_style changed to tree_hybrid, reuse the default baseline and existing guarded rawTreeTypeEffect (distinct positive-E mid-web support at multiple levels, outer wall invariant). Numeric-only raw-tree-hybrid-style.json; CI pending. Explicit rectilinear fixture does not establish default-pattern fallback behavior. No new adapter admission, hybrid topology/material/strength proof, native desktop parity, engine rebuild, public activation or printing approval. Strict native comparison #45704156131 remains unresolved.

## 2026-12-10 JST: accepted raw hybrid tree; explicit restricted forwarding candidate

PR #576 passed [isolated Chrome #48481189558](https://github.com/temesotejam/layer-workbench/actions/runs/48481189558/job/148928933199), squash-merged as e22ed5a2baa282d03f2bbb6b48c21bf021cff940. Default versus tree_hybrid: 21,398 versus 18,700 mid-web strokes, 24 versus 20 Z levels, total support XY 20,703.8868 versus 24,077.4387 mm, commanded E 778.37054 versus 1,042.96786 mm; outer wall invariant. Rechecked pinned [PrintConfig.cpp L7617–7641](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7617-L7641), [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) and AGPL-3.0 LICENSE.txt. Admit tree_hybrid only with the existing explicit enable_support=1 and tree(auto) gate. Existing generic slice-stl forwarding remains unchanged. Reuse both API-boundary tests and rejection tests for implicit activation, incompatible type, nonzero expansion and vendor profile admission; reject malformed enum tokens. Add one restricted C-solid slice to compare independent raw role geometry and E/XY, and require distinct mid-web paths relative to restricted default. CI pending. Explicit rectilinear does not prove default pattern fallback; no topology, native desktop parity, printer readiness, public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted restricted hybrid tree; raw non-Organic branch diameter candidate

PR #577 passed [pinned profiles #48489137603](https://github.com/temesotejam/layer-workbench/actions/runs/48489137603) and [isolated Chrome #48489137614](https://github.com/temesotejam/layer-workbench/actions/runs/48489137614/job/148955415730), squash-merged as 1d47d7ce026827164b4dcf2345ff621a06b57d13. Restricted tree_hybrid matched raw role geometry and E/XY for all ten measured roles; support 47,705 total strokes, 18,700 mid-web strokes at 20 levels, 24,077.4387 mm XY and 1,042.96786 mm commanded E. Explicit overrides only; default pattern fallback not verified.

Pinned upstream [PrintConfig.cpp L7927–7935](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7927-L7935) defines tree_support_branch_diameter as float 1–10 mm, default 5 mm; the Organic diameter is a separate setting. [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) derives the base radius from this diameter, and L1551–1552 uses the radius in toolpath generation. AGPL-3.0 LICENSE.txt inspected. Raw C-solid test varies only the explicit diameter (2 versus 8 mm) with tree_strong and fixed rectilinear; require positive-E mid-web support on multiple levels, distinct sorted paths, and invariant outer walls via the existing five-case guarded witness. Numeric-only raw-tree-branch-diameter.json. No actual diameter or topology measurement, adapter admission, vendor profile support, native desktop parity, print readiness, public activation or engine rebuild. CI pending; strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw non-Organic branch diameter; restricted forwarding candidate

PR #578 passed [isolated Chrome #48497673508](https://github.com/temesotejam/layer-workbench/actions/runs/48497673508/job/148983892825), squash-merged as faade0023feb8c2615954e371c853556afacddcd. Diameter 2 versus 8 mm in tree_strong: 27,304 versus 5,917 mid-web strokes, 20 Z levels each, total support XY 19,164.9213 versus 22,107.9715 mm, commanded E 825.94317 versus 944.61628 mm; outer wall invariant. Pinned upstream [PrintConfig.cpp L7927–7935](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7927-L7935) defines a coFloat 1..10 mm; [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) reads half the diameter as base radius (clamped). AGPL-3.0 LICENSE.txt checked. Local bound 2..8 mm only, at most three decimal places; explicit enable_support=1, tree(auto), tree_strong required; deny vendor profile admission at the adapter boundary and reject Organic alias. Forward via native-json only; no new init key. Two restricted slices compared against independent raw oracles for all measured roles and mid-web effect; numeric-only report; CI pending. Interior values are validated but not individually sliced. No physical diameter/topology proof, native desktop parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted restricted branch diameter; raw non-Organic branch angle candidate

PR #579 passed [pinned profiles #48506835636](https://github.com/temesotejam/layer-workbench/actions/runs/48506835636) and [isolated Chrome #48506835639](https://github.com/temesotejam/layer-workbench/actions/runs/48506835639/job/149014757462), squash-merged as 36fb85894f3cd8bf53d0f1fb272a779ce23a28d9. At 2 and 8 mm both restricted slices matched all ten measured role geometries and E/XY ratios against independent raw oracles; support 67,107 / 16,348 total strokes, 27,304 / 5,917 mid-web strokes at 20 levels each, XY 19,164.9213 / 22,107.9715 mm and commanded E 825.94317 / 944.61628 mm. Restricted diameter is native-json only; no vendor admission.

Pinned upstream [PrintConfig.cpp L7834–7843](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7834-L7843) defines non-Organic tree_support_branch_angle as coFloat 0..60 degrees, default 40; Organic uses a separate key. [TreeSupport.cpp L2863–2868](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L2863-L2868) uses tan(angle) in the node movement bound. AGPL-3.0 LICENSE.txt inspected. Add two raw strong-tree C-solid slices, explicit 5 mm diameter, 10 versus 55 degrees, other controls identical. Reuse the guarded rawTreeTypeEffect witness for distinct positive-E mid-web geometry at multiple levels and invariant outer walls; numeric-only raw-tree-branch-angle.json. CI pending. No measured maximum branch slope, topology, adapter admission, vendor profile support, engine rebuild, native desktop parity, public activation or print readiness. Strict native comparison #45704156131 remains failed.


## 2026-12-10 JST: accepted raw strong-tree branch angle; restricted forwarding candidate

PR #580 passed [isolated Chrome #48516814640](https://github.com/temesotejam/layer-workbench/actions/runs/48516814640/job/149048941712), squash-merged as 64d0c627a9f1d8b828383f7dd63781163be6c190. With diameter fixed at 5 mm, angles 10 vs 55 degrees produced 29,280 vs 15,615 mid-web strokes at 20 Z levels each; support XY 32,495.6778 vs 20,478.8268 mm, commanded E 1,420.16266 vs 887.01881 mm; outer walls invariant. Pinned [PrintConfig.cpp L7834–7843](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7834-L7843) defines coFloat 0..60 degrees; AGPL-3.0 LICENSE.txt checked. Restrict local explicit override to 10..55 degrees, at most three decimal places, explicit enable_support=1, tree(auto), tree_strong and branch diameter=5 mm. Reject vendor admission, Organic alias and unverified combinations before session creation; native-json only. Two restricted slices must match independent raw role geometry and E/XY and show distinct mid-web paths. Numeric-only report; CI pending. Interior values validated but not individually sliced. No physical angle/topology proof, native desktop parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted restricted branch angle; raw non-Organic diameter-angle candidate

PR #581 passed [pinned profiles #48527339254](https://github.com/temesotejam/layer-workbench/actions/runs/48527339254) and [isolated Chrome #48527339345](https://github.com/temesotejam/layer-workbench/actions/runs/48527339345/job/149085443297), squash-merged as 37bbe7455c9b1af3499e61da7acb3e384bcfe84d. At 10 and 55 degrees (5 mm diameter), restricted slices matched all ten measured roles against independent raw oracles: E/XY ratio 1 and geometry equal for each; total support strokes 63,943 / 41,192, mid-web strokes 29,280 / 15,615 at 20 levels each; support XY 32,495.6778 / 20,478.8268 mm and commanded E 1,420.16266 / 887.01881 mm. Explicit native-json only, no vendor admission.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7937-L7948) defines tree_support_branch_diameter_angle as coFloat 0..15 degrees, default 5. Despite its Organic UI description, non-Organic [TreeSupport.cpp L692](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L692) reads the key and [L1978–2000](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1978-L2000) uses its radian factor in the radius calculation above the tip, subject to clamping. AGPL-3.0 LICENSE.txt checked. Add two independent raw C-solid slices with tree_strong, diameter 5 mm, movement angle 40 degrees and diameter angle 0 vs 15 degrees; all other fixture controls fixed. Existing guarded rawTreeTypeEffect requires changed positive-E mid-web support paths at multiple levels and invariant outer walls. Numeric-only raw-tree-branch-diameter-angle.json. CI pending. No measured taper angle, topology, Organic behavior, adapter admission, vendor support, engine rebuild, native desktop parity, public activation or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw strong-tree diameter angle; restricted forwarding candidate

PR #582 passed [isolated Chrome #48537628472](https://github.com/temesotejam/layer-workbench/actions/runs/48537628472/job/149121078955), squash-merged as 4383b73401bb45d001c1fbce78818f6a2f69ef11. At diameter angle 0 vs 15 degrees (fixed diameter 5 mm, movement angle 40), mid-web strokes were 17,605 vs 6,403 at 20 levels each, support XY 22,107.2369 vs 23,354.2832 mm and commanded E 958.44595 vs 997.58141 mm; outer walls invariant. Pinned upstream [PrintConfig.cpp L7937–7948](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7937-L7948), [TreeSupport.cpp L681–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L681-L698) and AGPL-3.0 LICENSE.txt checked. Admit explicit scalar 0..15 degrees only, at most three decimal places, with explicit enable_support=1, tree(auto), tree_strong, diameter=5 and movement angle=40; reject selected process profile admission even if overwritten. Native-json only, not init. Independent raw-vs-restricted endpoint role geometry and E/XY witness; numeric-only report, CI pending. Interior settings validated but not individually sliced. No measured taper, Organic behavior, full native parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.

## 2026-12-10 JST: accepted restricted diameter angle; raw strong-tree branch distance candidate

PR #583 passed [pinned profiles #48547947272](https://github.com/temesotejam/layer-workbench/actions/runs/48547947272) and [isolated Chrome #48547946968](https://github.com/temesotejam/layer-workbench/actions/runs/48547946968/job/149157003471), squash-merged as 24064708758a84ad54cac51b15d1b5329f61385e. At taper 0 and 15 degrees, restricted slices matched independent raw geometry and E/XY ratios for all ten measured roles at each endpoint: support total strokes 46,532 / 23,181, mid-web strokes 17,605 / 6,403 at 20 Z levels each, XY 22,107.2369 / 23,354.2832 mm and commanded E 958.44595 / 997.58141 mm. Explicit localhost native-json only; no vendor admission.

Pinned upstream [PrintConfig.cpp L7869–7877](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7869-L7877) defines non-Organic tree_support_branch_distance as coFloat 1..10 mm, default 5, and Organic uses a separate key. [TreeSupport.cpp L3659–3684](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L3659-L3684) derives point_spread and bounds the grid sampling step by half max_bridge_length; [L3835–3840](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L3835-L3840) uses the spread for edge sampling. AGPL-3.0 LICENSE.txt inspected. Raw elevated C-solid strong-tree test changes distance 2 vs 8 mm, with diameter 5 mm, movement angle 40 degrees, taper 5 degrees and other controls fixed. Require distinct positive-E mid-web paths over multiple levels and invariant outer walls via existing guarded rawTreeTypeEffect. Numeric-only raw-tree-branch-distance.json; CI pending. No actual node spacing measurement, adapter admission, Organic behavior, full native parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-10 JST: accepted raw strong-tree branch distance; restricted forwarding candidate

PR #584 passed [isolated Chrome #48558763884](https://github.com/temesotejam/layer-workbench/actions/runs/48558763884/job/149195080667), squash-merged as 7f3e91175e6255b67ab9fa6b68acf09d7b36ef65. At 2 vs 8 mm (diameter 5 mm, movement angle 40 degrees, taper 5 degrees), mid-web strokes were 17,060 vs 19,121 at 20 levels each, support XY 25,428.2080 vs 23,438.8632 mm and commanded E 1,099.02689 vs 1,012.85297 mm; outer walls invariant. Pinned upstream [PrintConfig.cpp L7869–7877](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7869-L7877) defines coFloat 1..10 mm; AGPL-3.0 LICENSE.txt checked. Admit explicit scalar 2..8 mm only, at most three decimal places, with explicit enable_support=1, tree(auto), tree_strong, diameter=5, movement angle=40 and taper=5; reject selected process admission even if overwritten and reject Organic alias. Native-json only, not init. Two restricted endpoints must match independent raw role geometry and E/XY and show distinct mid-web paths. Numeric-only report; CI pending. Interior values validated but not individually sliced. No actual node spacing measurement, Organic behavior, full native parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.

## 2026-12-11 JST: accepted restricted branch distance; raw strong-tree wall count candidate

PR #585 passed [pinned profiles #48570602668](https://github.com/temesotejam/layer-workbench/actions/runs/48570602668) and [isolated Chrome #48570602696](https://github.com/temesotejam/layer-workbench/actions/runs/48570602696/job/149237260848), squash-merged as c0075b68f1c139d36199947567cbfc8659cf1007. At branch distance 2 and 8 mm, all ten measured roles matched independent raw geometry and E/XY at each endpoint. mid-web strokes 17,060 / 19,121 at 20 levels each; support XY 25,428.2080 / 23,438.8632 mm and commanded E 1,099.02689 / 1,012.85297 mm. Explicit localhost native-json only; no vendor admission.

Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7960-L7968) defines tree_support_wall_count as coInt 0..2, default 0 (auto, not zero walls). [TreeSupport.cpp L1535–1540](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1535-L1540) reads the count, and [L2863–2869](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L2863-L2869) also uses max(1,count) in the branch movement bound. AGPL-3.0 LICENSE.txt inspected. Two independent raw elevated C-solid strong-tree slices vary wall count 1 vs 2 with diameter 5 mm, movement angle 40 degrees, taper 5 degrees and branch distance 5 mm fixed. Require distinct positive-E mid-web support paths at multiple levels and invariant model outer walls with existing guarded rawTreeTypeEffect. Numeric-only raw-tree-wall-count.json; CI pending. Does not measure actual wall counts, test auto or Organic, admit adapter/vendor settings, establish native desktop parity or print readiness, rebuild engine or activate public WASM. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw strong-tree wall count; restricted forwarding candidate

PR #586 passed [isolated Chrome #48583078025](https://github.com/temesotejam/layer-workbench/actions/runs/48583078025/job/149281891268), squash-merged as 42a8da420f8e4675e2fb57df4fff9a156246bccc. At wall counts 1 and 2 (diameter 5 mm, movement angle 40 degrees, taper 5 degrees, branch distance 5 mm), mid-web strokes were 14,660 / 24,024 at 20 Z levels each, support XY 21,203.1933 / 29,236.5575 mm and commanded E 915.01377 / 1269.85003 mm; outer walls invariant. Pinned upstream [PrintConfig.cpp L7960–7968](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7960-L7968) defines coInt 0..2, default 0 (auto); AGPL-3.0 LICENSE.txt checked. Admit explicit scalar integer 1 or 2 only with explicit enable_support=1, tree(auto), tree_strong, diameter=5, movement angle=40, taper=5 and distance=5. Reject selected process admission even if overwritten. Native-json only, not init. Both restricted cases must match independent raw role geometry and E/XY and show distinct mid-web paths; numeric-only report, CI pending. No actual cross-section wall count measurement, auto, Organic behavior, full native parity, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.

## 2026-12-11 JST: accepted restricted wall count; raw strong-tree auto wall count candidate

PR #587 passed [pinned profiles #48595626558](https://github.com/temesotejam/layer-workbench/actions/runs/48595626558) and [isolated Chrome #48595626390](https://github.com/temesotejam/layer-workbench/actions/runs/48595626390/job/149327326521), squash-merged as 82aedfe644277d6a78b9649269bf25856dc368bf. All ten measured roles match independent raw geometry and E/XY for each explicit count: support total strokes 36,768 / 62,322, mid-web strokes 14,660 / 24,024 at 20 levels each, XY 21,203.1933 / 29,236.5575 mm and commanded E 915.01377 / 1269.85003 mm. Localhost explicit native-json only.

Pinned upstream [PrintConfig.cpp L7960–7975](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7960-L7975) specifies 0 as automatic wall count, not zero walls. [TreeSupport.cpp L1776–1819](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1776-L1819) handles minimum wall count and auto extra walls; the non-Organic infill decision in [L686–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L686-L698) reads the base pattern rather than the tree_support_with_infill boolean. AGPL-3.0 LICENSE.txt checked. Do not assume that boolean controls strong-tree infill. Instead compare two independent raw sessions with the wall count omitted vs explicit 0, same geometry controls and C-solid fixture. Require positive multi-level support and equal role geometry and E/XY; record comparisons to explicit 1 and 2 without requiring distinct geometry. Numeric-only raw-tree-auto-wall-count.json; CI pending. No adapter admission, actual wall count measurement, Organic parity, desktop equivalence, print approval, engine rebuild or public activation. Strict native comparison #45704156131 remains unresolved.

## 2026-12-11 JST: accepted raw auto walls; restricted automatic wall forwarding candidate

PR #588 passed [isolated Chrome #48606879497](https://github.com/temesotejam/layer-workbench/actions/runs/48606879497/job/149368177939), squash-merged as a76ae382e491c5a9dc8250d896c2b7ee647e7889. Omitted and explicit zero matched all ten measured roles and identical mid-web envelope (17,690 strokes, 20 Z levels); support total strokes 45,669, XY 24,345.1386 mm and commanded E 1,054.00939 mm. In this fixture auto support geometry differs from both fixed counts 1 and 2; all other measured roles match. Pinned upstream [PrintConfig.cpp L7960–7968](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7960-L7968) and [TreeSupport.cpp L1776–1819](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1776-L1819), AGPL-3.0 LICENSE.txt checked. Admit explicit scalar integer 0 in the existing localhost strong-tree guard, with all four fixed branch controls and support enabled; preserve native-json-only forwarding and refuse inherited count including 0 even if overwritten. Unit and mock regressions cover numeric/string zero, malformed zero, non-witnessed combinations, and source rejection. Compare independent restricted zero to both raw zero and raw omitted across ten roles with positive matching mid-web support; numeric-only report; CI pending. No actual wall count measurement, Organic behavior, native desktop parity, vendor inheritance, public activation, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted automatic walls; raw strong-tree base pattern candidate

PR #589 passed [pinned profiles #48618833088](https://github.com/temesotejam/layer-workbench/actions/runs/48618833088) and [isolated Chrome #48618832758](https://github.com/temesotejam/layer-workbench/actions/runs/48618832758/job/149411194801), squash-merged as 902d411d6c2cd5fdd835ae691671f273a4d7bb7b. Restricted explicit 0 matched both independent raw explicit zero and omitted oracles across all ten measured roles (geometry and E/XY ratios 1); 45,669 support strokes, 17,690 mid-web strokes across 20 levels, XY 24,345.1386 mm and commanded E 1,054.00939 mm. Localhost explicit native-json only.

Pinned upstream [PrintConfig.cpp L7546–7572](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7546-L7572) defines the hollow/default/rectilinear enum, and [TreeSupport.cpp L686–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L686-L698) determines non-Organic infill from the base pattern (hollow maps to smpNone); AGPL-3.0 LICENSE.txt checked. Reuse the raw rectilinear explicit-auto-wall C-solid oracle and slice independent hollow and default cases with the same fixed branch controls and wall count 0. Require positive distinct mid-web support paths relative to rectilinear and invariant outer walls. Record hollow/default geometry and E/XY comparison without assuming complete equality, and report numeric-only metrics. This observes path effects, not separate internal infill geometry or actual wall counts. CI pending; no adapter admission, public activation, native desktop parity, printer readiness or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw strong-tree base patterns; restricted hollow forwarding candidate

PR #590 passed [isolated Chrome #48630772109](https://github.com/temesotejam/layer-workbench/actions/runs/48630772109/job/149453798759), squash-merged as 5eb60beef5f80812545be6bf9a6f86a7bbaf3c6d. Rectilinear / hollow / default mid-web strokes: 17,690 / 23,725 / 23,725, each at 20 levels; support XY 24,345.1386 / 22,863.6627 / 22,863.6627 mm and commanded E 1,054.00939 / 988.46480 / 988.46480 mm. Hollow and default matched all ten measured roles in this fixture. Pinned [PrintConfig.cpp L7546–7572](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7546-L7572) and [TreeSupport.cpp L686–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L686-L698), AGPL-3.0 LICENSE.txt checked. Admit hollow only as explicit localhost native-json with enable_support=1, tree(auto), tree_strong, fixed diameter 5, movement angle 40, taper 5, branch distance 5, auto wall count 0 and top/bottom interfaces 0. Reject inherited hollow even if overwritten; collection enum unchanged. Preserve existing normal/default admission. Compare three restricted pattern cases with independent raw oracles for role geometry/E per XY and positive mid-web changes. CI pending; no internal infill topology measurement, Organic, desktop parity, public activation, printer readiness or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted hollow; raw strong-tree Lightning candidate

PR #591 passed [pinned profiles #48642564059](https://github.com/temesotejam/layer-workbench/actions/runs/48642564059) and [isolated Chrome #48642563887](https://github.com/temesotejam/layer-workbench/actions/runs/48642563887/job/149495822232), squash-merged as 0a12083b4d1191aa7c42b9a545f6567d283c22a4. Restricted rectilinear, hollow and default each matched its independent raw oracle across ten measured roles, E/XY ratios 1. Support strokes 45,669 / 57,944 / 57,944; mid-web strokes 17,690 / 23,725 / 23,725 at 20 levels; support XY 24,345.1386 / 22,863.6627 / 22,863.6627 mm; commanded E 1,054.00939 / 988.46480 / 988.46480 mm. Localhost explicit native-json only.

Pinned upstream [PrintConfig.cpp L7546–7572](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7546-L7572) documents Lightning only for Slim/Strong/Hybrid trees. [TreeSupport.cpp L686–698](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L686-L698) sets ipLightning; [L2647–2708](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L2647-L2708) constructs the generator from contours and overhangs with adjusted density; AGPL-3.0 LICENSE.txt checked. Add one raw independent strong-tree Lightning slice, using the same C-solid and fixed controls, versus existing hollow and rectilinear oracles. Require actual positive-E multi-level mid-web paths distinct from both and invariant outer-wall geometry/E per XY using the existing guarded predicate and negative witnesses. A failure is evidence to investigate, not grounds to weaken the gate. Numeric-only raw-strong-tree-lightning.json; CI pending. No Lightning topology proof, adapter admission, inherited settings, public activation, desktop parity, printer readiness or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Lightning; restricted forwarding candidate

PR #592 passed [isolated Chrome #48653813961](https://github.com/temesotejam/layer-workbench/actions/runs/48653813961/job/149536070177), squash-merged as e74aaefac4c93a8c6ca1c2fa56df91cf2609d3ec. Rectilinear / hollow / Lightning support strokes: 45,669 / 57,944 / 52,231; mid-web strokes: 17,690 / 23,725 / 19,791, each at 20 levels; support XY 24,345.1386 / 22,863.6627 / 21,650.8320 mm and commanded E 1,054.00939 / 988.46480 / 934.81142 mm. Lightning differed from both with model outer walls invariant. Pinned upstream [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7546-L7572), [TreeSupport.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L2647-L2708) and AGPL-3.0 LICENSE.txt checked. Admit explicit localhost native-json Lightning only under the existing strong-tree auto-wall guard, additionally requiring explicit base spacing 2.5 mm and support line width 0.42 mm. Reject inherited Lightning even if overridden, malformed tokens and unwitnessed combinations; leave collection enum unchanged. Independent restricted slice must match raw role geometry/E per XY and mid-web envelope, with distinct support effects relative to restricted hollow and rectilinear. Numeric-only diagnostic; CI pending. No separate Lightning topology proof, vendor inheritance, other tree styles, public activation, full native parity, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted Lightning; raw strong-tree grid and honeycomb candidate

PR #593 passed [pinned profiles #48664811075](https://github.com/temesotejam/layer-workbench/actions/runs/48664811075) and [isolated Chrome #48664811074](https://github.com/temesotejam/layer-workbench/actions/runs/48664811074/job/149574951254), squash-merged as 5726d837c6f24d21596f464b51ccb250d7903941. Restricted Lightning matched the independent raw oracle in all ten measured roles (E/XY ratios 1); support strokes 52,231, mid-web strokes 19,791 at 20 levels, XY 21,650.8320 mm, commanded E 934.81142 mm. Explicit localhost native-json only, fixed spacing and line width.

Pinned upstream [PrintConfig.cpp L7544–7566](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7544-L7566) lists both rectilinear-grid and honeycomb. [SupportParameters.hpp L133–145](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L133-L145) selects honeycomb separately but does not distinguish grid from rectilinear; [TreeSupport.cpp L1777–1810](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1777-L1810) uses that base filler for non-bed tree areas. Normal support has a separate grid branch in [SupportCommon.cpp L1566](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportCommon.cpp#L1566). AGPL-3.0 LICENSE.txt checked. Test the narrow hypothesis that grid matches rectilinear and honeycomb differs in the existing strong-tree C-solid with fixed auto walls and density controls. Independent raw sessions, full measured-role geometry and E/XY comparison for grid, positive multi-level mid-web and invariant model outer walls for honeycomb. Numeric-only report, CI pending. A failed hypothesis requires investigation, not relaxed acceptance. No new adapter admission, no global equivalence claim, no internal infill topology proof, no public activation, no engine rebuild, no printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw strong-tree grid/honeycomb; restricted forwarding candidate

PR #594 passed [isolated Chrome #48674557842](https://github.com/temesotejam/layer-workbench/actions/runs/48674557842/job/149609057973), squash-merged as 82f8fcb5bd4d603726b2f034854286bb38460723. Rectilinear / grid / honeycomb support strokes 45,669 / 45,669 / 44,024; mid-web strokes 17,690 / 17,690 / 16,796 at 20 levels each; support XY 24,345.1386 / 24,345.1386 / 24,345.1715 mm; commanded E 1,054.00939 / 1,054.00939 / 1,054.00888 mm. Grid matched all ten measured roles; honeycomb changed mid-web geometry with invariant model outer walls, despite nearly identical total XY/E. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7544-L7566), [SupportParameters.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L133-L145) and AGPL-3.0 LICENSE.txt checked. Admit explicit grid only in the existing strong-tree auto-wall/no-interface guard with explicit spacing 2.5 mm and width 0.42 mm. Reject inherited grid even when overridden and leave collection enum unchanged. Honeycomb is already admitted for normal support; do not narrow or widen its previous contract. Independently test both restricted tree patterns against raw oracles and retain grid alias/honeycomb distinct-path checks; numeric-only report, CI pending. No global grid equivalence, actual honeycomb topology proof, vendor admission, public activation, full native parity, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted grid/honeycomb; explicit Organic and diameter raw candidate

PR #595 passed [pinned profiles #48683514118](https://github.com/temesotejam/layer-workbench/actions/runs/48683514118) and [isolated Chrome #48683514107](https://github.com/temesotejam/layer-workbench/actions/runs/48683514107/job/149640235989), squash-merged as b591f2c94e1167d43978089951dd016483721524. Both restricted cases matched their independent raw references; grid matched rectilinear and honeycomb changed mid-web paths. Mid-web strokes 17,690 / 16,796, 20 levels each. Explicit grid remains bounded to the strong-tree fixture; no global alias or honeycomb topology proof.

Pinned upstream [PrintConfig.cpp L463](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L463) maps the explicit token to `organic` (not tree_organic). [SupportParameters.hpp L208–221](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L208-L221) resolves default tree style to Organic; [TreeSupport.cpp L1905–1906](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport.cpp#L1905-L1906) dispatches to the separate 3D tree generator. [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) reads Organic-specific diameter, distance and movement angle; [PrintConfig.cpp L7951–7958](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7951-L7958) bounds diameter at 1–10 mm, default 2 mm. AGPL-3.0 LICENSE.txt checked.

Add three independent raw isolated C-solid sessions: explicit Organic with diameter omitted vs the existing default-tree oracle (all measured roles and positive mid-web envelope); explicit Organic diameter 2 vs 5 mm (only the Organic diameter changes; require distinct positive multi-level mid-web paths and unchanged model outer walls). Numeric-only report; CI pending. No assumption that setting echo proves behavior, no adapter admission or public activation, no full native parity, no rebuild or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic style/diameter; restricted forwarding candidate

PR #596 passed [isolated Chrome #48692039743](https://github.com/temesotejam/layer-workbench/actions/runs/48692039743/job/149669632695), squash-merged as b8416ec2ca14efb40c7d2181ac0bf4c359d47b83. Explicit Organic matched default style; omitted / 2 / 5 mm cases had 60,295 / 60,295 / 52,493 support strokes, mid-web 21,398 / 21,398 / 17,874 strokes at 24 levels, XY 20,703.8868 / 20,703.8868 / 26,340.8130 mm, commanded E 778.37054 / 778.37054 / 992.41334 mm. Pinned [PrintConfig.cpp L7951–7958](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7951-L7958), [SupportParameters.hpp L208–221](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/SupportParameters.hpp#L208-L221) and AGPL-3.0 LICENSE.txt checked. Admit explicit organic style with existing three-field opt-in, and only the witnessed diameter endpoints 2 and 5 mm with explicit zero interfaces, rectilinear, spacing 2.5 mm and width 0.42 mm. Reject inherited diameter even if overridden, mixed non-Organic geometry keys and unwitnessed diameter values. Independent restricted cases must match their raw role geometry/E per XY and positive mid-web envelope and retain diameter path effect. CI pending; no public activation, branch geometry measurement, full native parity, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted Organic style/diameter; raw branch distance candidate

PR #597 passed [pinned profiles #48699849278](https://github.com/temesotejam/layer-workbench/actions/runs/48699849278) and [isolated Chrome #48699849311](https://github.com/temesotejam/layer-workbench/actions/runs/48699849311/job/149696395369), squash-merged as 31143c8cf63abc650ad01e113858d266ea466cc2. All three restricted Organic cases (omitted / 2 / 5 mm diameter) matched independent raw oracles in all ten measured roles, E/XY ratio 1, identical mid-web envelopes (21,398 / 21,398 / 17,874 strokes, 24 levels each); support XY 20,703.8868 / 20,703.8868 / 26,340.8130 mm. This does not measure actual branch diameter or establish native desktop parity.

Pinned upstream [PrintConfig.cpp L7879–7886](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7879-L7886) defines Organic branch distance as a distinct float (1–10 mm, default 1 mm); [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) passes it to Organic generation. AGPL-3.0 LICENSE.txt checked. Add two independent raw C-solid sessions with explicit Organic diameter 2 mm and branch distance 1 / 5 mm, all other settings identical to the existing omitted-distance oracle. Require default alias equality for the 1 mm case, and distinct positive multi-level mid-web paths with unchanged model outer walls for the 5 mm case. CI pending; no adapter admission, actual node-spacing measurement, production activation, engine rebuild or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic branch distance; restricted forwarding candidate

PR #598 passed [isolated Chrome #48707449849](https://github.com/temesotejam/layer-workbench/actions/runs/48707449849/job/149722111781), squash-merged as 27d7f99040ae5612064738db1861d17f95c0c8d9. With diameter fixed at 2 mm, omitted and explicit distance 1 mm matched all ten measured roles (E/XY ratio 1). Distance 1 / 5 mm yielded 60,295 / 49,146 support strokes, 21,398 / 18,969 mid-web strokes at 24 levels each, support XY 20,703.8868 / 16,530.9177 mm and commanded E 778.37054 / 621.16408 mm. Model outer walls were unchanged. Pinned [PrintConfig.cpp L7879–7887](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7879-L7887), [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only explicit distance endpoints 1 and 5 mm with explicit Organic diameter 2 mm and its existing fixed context; reject inherited distance even if overridden, missing controls and unwitnessed values. Independent adapter slices must match the raw role geometry/E per XY, mid-web envelopes and preserve the distance effect. CI pending. No actual node spacing measurement, full desktop parity, public activation, engine rebuild or printer readiness.


## 2026-12-11 JST: accepted restricted Organic distance; raw maximum branch angle candidate

PR #599 passed [pinned profiles #48714990792](https://github.com/temesotejam/layer-workbench/actions/runs/48714990792) and [isolated Chrome #48714990854](https://github.com/temesotejam/layer-workbench/actions/runs/48714990854/job/149747206554), squash-merged as d9025a9f2cc3be145aff14bcd033fa6cab91cfcc. Both restricted distance endpoints matched the independent raw oracles across all ten measured roles; mid-web strokes 21,398 / 18,969 at 24 levels. The initial unit failure was a stale rejection assertion, corrected by 6afc99e892bf4177224d033ce2412b6ca95c40f4. Explicit localhost native-json only; not actual node spacing or desktop parity.

Pinned upstream [PrintConfig.cpp L7846–7866](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7866) defines the separate Organic maximum angle (0–60 degrees, default 40) and preferred angle (default 25); [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) converts angles to radians and clamps preferred below maximum. AGPL-3.0 LICENSE.txt checked. Add independent raw C-solid cases for explicit maximum 40, 30 and 55 degrees, diameter 2 mm and distance 1 mm fixed. Both alternatives exceed preferred 25, avoiding a change due to that clamp. Require the default alias to match all measured roles and mid-web envelope, all cases to retain positive multi-level support and unchanged model outer walls, and at least one alternative to change actual mid-web paths; record each effect separately. Only a witnessed alternative is eligible for subsequent adapter work. Numeric-only diagnostic, CI pending. No adapter admission, actual geometric angle measurement, production activation, full native parity, printer readiness or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic maximum angle; restricted forwarding candidate

PR #600 passed [isolated Chrome #48722350725](https://github.com/temesotejam/layer-workbench/actions/runs/48722350725/job/149771588053), squash-merged as de6a413a94a6e8f4d2e038623fb0fc79774ea979. Explicit 40 degrees matched omitted default across ten measured roles. With diameter 2 mm and distance 1 mm, angles 40 / 30 / 55 degrees produced 60,295 / 61,632 / 55,455 support strokes, mid-web 21,398 / 21,752 / 19,320 at 24 levels each, XY 20,703.8868 / 20,837.6975 / 19,618.1425 mm, commanded E 778.37054 / 782.06449 / 736.28406 mm. Both alternatives changed mid-web paths and retained outer walls. Pinned [PrintConfig.cpp L7846–7866](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7866), [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only explicit maximum angles 30, 40, 55 degrees with explicit diameter 2 and distance 1 and their existing fixture guards. Reject inherited maximum angle even if overridden, mixed or missing controls and unwitnessed values. Independent adapter slices must match all measured raw roles and mid-web envelopes and retain both alternate effects. Numeric-only diagnostic, CI pending; no preferred-angle admission, geometry angle measurement, vendor inheritance, public activation, engine rebuild, full desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted Organic maximum angle; raw preferred branch angle candidate

PR #601 passed [pinned profiles #48730095972](https://github.com/temesotejam/layer-workbench/actions/runs/48730095972) and [isolated Chrome #48730095910](https://github.com/temesotejam/layer-workbench/actions/runs/48730095910/job/149797054444), squash-merged as 9ed20cbfc260e0a7117313cf026dd28df010967b. All three restricted maximum angles (40/30/55 degrees) matched the independent raw oracles in all ten measured roles, geometry and E/XY ratio 1, and identical mid-web envelopes with 21,398 / 21,752 / 19,320 strokes at 24 levels. This is not a measurement of actual branch angle.

Pinned upstream [PrintConfig.cpp L7857–7866](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7857-L7866) defines tree_support_angle_slow as a separate float (10–85 degrees, default 25); [TreeSupportCommon.hpp L104–105](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L104-L105) clamps preferred below maximum. AGPL-3.0 LICENSE.txt checked. Add independent raw C-solid cases at preferred angles 25, 10 and 35 degrees with explicit maximum 40, Organic diameter 2 and distance 1. All three avoid clamping at the maximum. Require explicit 25 to match the omitted default in all measured roles and mid-web envelope, positive multi-level support and unchanged model outer walls in all cases, and at least one alternate to change mid-web paths. Report effects separately; only witnessed alternatives are eligible for future restricted admission. Numeric-only diagnostic, CI pending. No adapter admission, public activation, full native parity, printer readiness or engine rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic preferred angle; restricted forwarding candidate

PR #602 passed [isolated Chrome #48738176617](https://github.com/temesotejam/layer-workbench/actions/runs/48738176617/job/149823640096), squash-merged as 3003dfa717f22ff3a134c4c67eb271bfe545531d. Explicit 25 matched omitted default across ten measured roles. Preferred 25 / 10 / 35 degrees at fixed max 40, diameter 2 and distance 1 gave support strokes 60,295 / 70,151 / 48,568; mid-web 21,398 / 27,337 / 15,646 at 24 levels; XY 20,703.8868 / 22,069.7366 / 17,160.5918 mm; E 778.37054 / 832.64887 / 644.31049 mm. Both alternatives changed paths with invariant outer walls. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7857-L7866), [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit explicit 10, 25, 35 degrees only with explicit max 40 and its transitive Organic guard. Reject inherited preferred angle even if overridden, missing/mixed controls and unwitnessed values. Independent restricted slices must match raw measured roles and mid-web envelope and retain both alternate effects. CI pending; numeric-only localhost diagnostic, no actual angle measurement, vendor inheritance, public activation, engine rebuild, full desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted Organic preferred angle; raw tip diameter candidate

PR #603 passed [pinned profiles #48746843676](https://github.com/temesotejam/layer-workbench/actions/runs/48746843676) and [isolated Chrome #48746843758](https://github.com/temesotejam/layer-workbench/actions/runs/48746843758/job/149852519718), squash-merged as e8374cc2d2fe20bb5e3c8e8143039f12505d9512. All three restricted preferred angles (25/10/35 degrees) matched the independent raw oracles across ten measured roles with E/XY ratio 1 and identical mid-web envelopes: 21,398 / 27,337 / 15,646 strokes at 24 levels, respectively. No actual branch angle measurement or desktop parity.

Pinned upstream [PrintConfig.cpp L7915–7923](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7915-L7923) defines tree_support_tip_diameter as a float (0.1–100 mm, default 0.8 mm); [TreeSupportCommon.hpp L106–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L106-L110) clamps the effective tip to the Organic branch diameter. AGPL-3.0 LICENSE.txt checked. Add independent raw C-solid cases with tip 0.8 / 0.6 / 1.2 mm, all below the fixed branch diameter 2 mm; distance 1 mm, maximum angle 40 degrees and preferred angle 25 degrees fixed. Require explicit 0.8 to match the omitted default across all measured roles, unchanged outer walls and positive support in multiple levels near the roof (Z13–16 mm) and mid-web. Record near-roof and mid-web path changes separately; require at least one alternate to change either region. Numeric-only diagnostic, CI pending. No adapter admission, actual geometric tip diameter measurement, vendor inheritance, public activation, engine rebuild, full desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic tip diameter; restricted forwarding candidate

PR #604 passed [isolated Chrome #48756146979](https://github.com/temesotejam/layer-workbench/actions/runs/48756146979/job/149883983343), squash-merged as 3502a84206e4fd42fbc1ebb89bb4e8d8b1c5fcd1. Explicit 0.8 matched the omitted default. Tip 0.8 / 0.6 / 1.2 mm at fixed Organic diameter 2, distance 1, maximum 40 and preferred 25 gave support strokes 60,295 / 64,389 / 62,268; mid-web 21,398 / 22,401 / 21,268 at 24 levels; near-roof 20,616 / 24,997 / 23,167 strokes at 11 levels; XY 20,703.8868 / 20,838.6709 / 20,997.2087 mm; commanded E 778.37054 / 783.87147 / 789.39112 mm. Both alternatives changed upper and mid-web paths with unchanged model outer walls. Pinned [PrintConfig.cpp L7916–7925](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7916-L7925), [TreeSupportCommon.hpp L106–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L106-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only explicit 0.6, 0.8 and 1.2 mm with explicit preferred 25 and its transitive Organic guards. Reject inherited values even if overridden, missing/mixed controls and unwitnessed values. Independent restricted slices must match raw roles, E/XY, exact sorted near-roof strokes and mid-web envelopes, and preserve both alternate effects. CI pending; no measured actual tip diameter, vendor inheritance, public activation, engine rebuild, full desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.

## 2026-12-11 JST: accepted restricted Organic tip diameter; raw branch density candidate

PR #605 passed [pinned profiles #48765738844](https://github.com/temesotejam/layer-workbench/actions/runs/48765738844) and [isolated Chrome #48765738969](https://github.com/temesotejam/layer-workbench/actions/runs/48765738969/job/149916869061), squash-merged as c1b5b53360ee85fd4705c37635de747c51b636be. All three restricted tip cases (0.8/0.6/1.2 mm) matched their independent raw oracles across measured roles and exact sorted near-roof paths; near-roof strokes 20,616 / 24,997 / 23,167 at 11 levels, mid-web 21,398 / 22,401 / 21,268 at 24 levels. This is not actual geometric tip diameter or desktop parity.

Pinned upstream [PrintConfig.cpp L7888–7903](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7888-L7903) defines tree_support_top_rate as a percent (minimum 5, max_literal 35, default 30); [TreeSupportCommon.hpp L108](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L108) passes it to the Organic settings; [TreeSupport3D.cpp L1315](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport3D.cpp#L1315) uses it in the inverse-density connection length. AGPL-3.0 LICENSE.txt checked. Add independent raw C-solid cases for 30%, 5%, 35% with tip 0.8 mm, diameter 2 mm, distance 1 mm, max 40 and preferred 25 fixed. Require explicit 30% to match the omitted default across measured roles, positive multi-level support near roof and mid-web, invariant outer walls, and at least one alternative to change either region. Record each effect separately, numeric-only. CI pending; no adapter admission, actual tip density measurement, vendor inheritance, public activation, engine rebuild, native desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw Organic branch density; restricted forwarding candidate

PR #606 passed [isolated Chrome #48775099482](https://github.com/temesotejam/layer-workbench/actions/runs/48775099482/job/149948841656), squash-merged as b1c2ee26558b4e3b3910b6287ec3333c0e1d6d1d. Explicit 30% matched the omitted default across ten measured roles. Density 30 / 5 / 35% at fixed Organic diameter 2, distance 1, maximum 40, preferred 25 and tip 0.8 gave support strokes 60,295 / 24,088 / 65,978; mid-web 21,398 / 9,617 / 23,130 at 24 levels; near-roof 20,616 / 4,053 / 25,624 at 11 levels; XY 20,703.8868 / 9,460.6125 / 21,834.7460 mm; E 778.37054 / 352.08314 / 822.46685 mm. Both alternatives changed paths with invariant model outer walls. Pinned [PrintConfig.cpp L7888–7903](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7888-L7903), [TreeSupport3D.cpp L1315](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport3D.cpp#L1315), AGPL-3.0 LICENSE.txt rechecked. Accept explicit percent strings 5%, 30%, 35% only, normalizing trailing decimal zeroes, rejecting bare numbers and inherited values even with a manual override. Require explicit tip 0.8 and its transitive Organic guards. Independent restricted slices must match raw roles, E/XY, exact sorted near-roof strokes and mid-web envelope, and retain both alternate effects. CI pending; no measured actual contact density, vendor inheritance, public activation, engine rebuild, native desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted restricted Organic density; paired geometry witness candidate

PR #607 passed [pinned profiles #48784480694](https://github.com/temesotejam/layer-workbench/actions/runs/48784480694) and [isolated Chrome #48784480687](https://github.com/temesotejam/layer-workbench/actions/runs/48784480687/job/149981166666), squash-merged as 3e5176d967c9bb4f84f96bace21971e1d1ea84a0. Restricted 30/5/35% matched independent raw sessions in all ten measured roles, E/XY ratio 1, exact sorted upper strokes (20,616 / 4,053 / 25,624 at 11 levels) and mid-web envelopes (21,398 / 9,617 / 23,130 at 24 levels). This is not actual contact density or desktop parity.

Pinned [TreeSupportCommon.hpp L103–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110), [PrintConfig.cpp L7846–7923](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7923) and AGPL-3.0 LICENSE.txt rechecked. Begin two paired raw cases (diameter/distance 5/5 mm, max/preferred 40/25; diameter/distance 2/1 mm, max/preferred 55/35). Tip 0.8 mm and density 30% fixed. Reuse existing baseline and one-factor independent oracles, record changes versus each (not assuming additive effects). Require positive upper/mid-web deposition, invariant outer walls and changed support versus the baseline for both pairs. Results pending. Do not relax adapter guards yet; no vendor inheritance, public activation, native desktop parity, actual branch geometry measurement, engine rebuild or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-11 JST: accepted raw paired Organic geometry; exact paired forwarding candidate

PR #608 passed [isolated Chrome #48794327052](https://github.com/temesotejam/layer-workbench/actions/runs/48794327052/job/150015365378), squash-merged as a9e788e87b0f1c9df64ce5368a01b1ee0ba2cf3c. Diameter/distance 5/5 mm with max/preferred 40/25 generated 45,933 support strokes, 18,464 mid-web strokes (24 levels), 15,960 upper strokes (11 levels), XY 21,689.1984 mm and E 819.33000 mm. Diameter/distance 2/1 mm with max/preferred 55/35 generated 46,925 support strokes, 14,435 mid-web strokes (24 levels), 19,035 upper strokes (11 levels), XY 16,688.8290 mm and E 625.33383 mm. Both pairs changed paths versus baseline and both single-factor witnesses with unchanged outer walls. Pinned [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only these two exact explicit six-control tuples (tip 0.8 mm, density 30%), preserving inherited-value rejection and existing fixture guards. Independent restricted sessions must match raw role geometry/E per XY, exact upper strokes and mid-web envelope. CI pending. No arbitrary combination, continuous range, actual branch geometry measurement, vendor inheritance, public activation, engine rebuild, desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted paired geometry forwarding; raw tip/density pair candidate

PR #609 passed [pinned profiles #48804840410](https://github.com/temesotejam/layer-workbench/actions/runs/48804840410) and [isolated Chrome #48804840345](https://github.com/temesotejam/layer-workbench/actions/runs/48804840345/job/150052283303), squash-merged as 2858e47156485ddd7635b3e4a3d13864f3f87794. Both restricted tuples matched independent raw sessions across ten measured roles each, ratio 1, exact near-roof strokes (15,960 / 19,035) and mid-web envelopes (18,464 / 14,435 strokes at 24 levels). Omitted, altered and inherited controls were rejected.

Next raw witnesses: tip/density 0.6 mm/5% and 1.2 mm/35%, fixed branch diameter 2 mm, distance 1 mm, maximum/preferred 40/25 degrees. Reuse independent baseline and corresponding single-factor oracles; record both comparisons, require changed support versus baseline, positive upper/mid-web multi-level deposition and invariant model outer walls. Pinned [PrintConfig.cpp L7888–7925](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7888-L7925), [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110), [TreeSupport3D.cpp L1315](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupport3D.cpp#L1315) and AGPL-3.0 license header rechecked. CI pending; no adapter relaxation, actual contact geometry measurement, vendor inheritance, public activation, engine rebuild, native desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted raw Organic tip/density pairs; exact forwarding candidate

PR #610 passed [isolated Chrome #48816026627](https://github.com/temesotejam/layer-workbench/actions/runs/48816026627/job/150091841167), squash-merged as 95f7fa21b88e23010898fb5d2e4fff60b1d7fa0f. Tip/density 0.6 mm/5% and 1.2 mm/35% yielded support strokes 24,050 / 65,940; mid-web 9,439 / 22,789 at 24 levels; upper 3,777 / 24,453 at 11 levels; XY 9,369.4373 / 22,595.6805 mm; E 348.47793 / 849.98199 mm. Both differed from baseline and each single-factor oracle with unchanged outer walls. Pinned [PrintConfig.cpp L7888–7925](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7888-L7925), [TreeSupportCommon.hpp L101–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only these exact two explicit tip/density pairs with fixed diameter 2, distance 1, max/preferred 40/25 and unchanged fixture/inheritance guards. Reject cross-pairs and missing context; omitting density retains the existing single-tip path. Independent restricted Chrome sessions must match raw role geometry/E per XY, exact upper strokes and mid-web envelope. CI pending; no arbitrary combinations, continuous values, actual contact geometry measurement, vendor inheritance, public activation, engine rebuild, native desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted tip/density forwarding; fractional joint raw witnesses

PR #611 passed [pinned profiles #48827432284](https://github.com/temesotejam/layer-workbench/actions/runs/48827432284) and [isolated Chrome #48827432267](https://github.com/temesotejam/layer-workbench/actions/runs/48827432267/job/150132390795), squash-merged as 5a31e26a72a4541f53410a1dec7b7e60fc8a7563. Both restricted tip/density pairs matched independent raw sessions across ten roles each, E/XY ratio 1, exact near-roof strokes (3,777 / 24,453 at 11 levels) and mid-web envelopes (9,439 / 22,789 at 24 levels).

Next, raw-only joint fractional controls (diameter/distance/max/preferred/tip/density): 2.5 mm / 1.5 mm / 42.5 deg / 27.5 deg / 0.9 mm / 22.5%; 3.5 mm / 3.5 mm / 47.5 deg / 32.5 deg / 1.1 mm / 32.5%. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7960) defines float/percent inputs, and [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110) clamps preferred angle and tip diameter. Both tuples are inside those limits and avoid clamping. AGPL-3.0 license header rechecked. Require positive multi-level upper and middle deposition, invariant model outer walls, and paths distinct from baseline and each other; numeric-only report. CI pending. This tests joint interior values, not independent effect of each control or arbitrary continuous ranges. No adapter relaxation, inheritance, public activation, actual geometric measurement, engine rebuild, native desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted raw joint fractional Organic controls; exact forwarding candidate

PR #612 passed [isolated Chrome #48838730802](https://github.com/temesotejam/layer-workbench/actions/runs/48838730802/job/150172522493), squash-merged as 162c3efe38766832dbc7d6f991532ec268a6d081. Joint tuples A (2.5/1.5/42.5/27.5/0.9/22.5%) and B (3.5/3.5/47.5/32.5/1.1/32.5%) yielded support strokes 47,085 / 45,349; mid-web 17,483 / 15,408 at 24 levels; upper 16,633 / 16,660 at 11 levels; XY 17,759.5491 / 21,204.0527 mm; E 668.25309 / 799.12826 mm. Both differed from baseline and each other, with invariant outer walls. Pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7925), [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110) and AGPL-3.0 LICENSE.txt rechecked. Admit only the exact two six-control tuples (canonical decimal tokens with optional trailing zeros), not independent fractional inputs. Retain fixture, inheritance and type guards; reject partial/mixed/malformed tuples. Compare independently sliced restricted sessions to raw role geometry/E per XY, exact upper strokes and mid-web envelope. CI pending. No arbitrary combinations, continuous range, independent effects, actual branch geometry measurement, vendor inheritance, public activation, engine rebuild, native desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted fractional forwarding; separate range validation from admission

PR #613 passed [pinned profiles #48849796300](https://github.com/temesotejam/layer-workbench/actions/runs/48849796300) and [isolated Chrome #48849795687](https://github.com/temesotejam/layer-workbench/actions/runs/48849795687/job/150211863488), squash-merged as 493d4d8b7a2e554d745e1d1fdf9645c55b15a0a5. Both restricted fractional tuples matched ten measured roles each (E/XY ratio 1), exact upper strokes 16,633 / 16,660 at 11 levels and mid-web envelopes 17,483 / 15,408 at 24 levels; support XY 17,759.5491 / 21,204.0527 mm and E 668.25309 / 799.12826 mm.

Candidate: centralize six-control scalar/percent normalization and upstream bounds in `normalizeNonClampingOrganicGeometry`, keeping exact witnessed admission unchanged. Pinned [PrintConfig.cpp L7846–7960](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7960), [TreeSupportCommon.hpp L103–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110), [libslic3r.h](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/libslic3r.h) (EPSILON=1e-4 radians in the angle clamp) and AGPL-3.0 LICENSE.txt rechecked. A local three-decimal wire policy requires preferred angle at least 0.006 degrees below maximum and tip no larger than branch diameter. Density bounds 5–35% use the upstream min/max_literal; this is a conservative policy, not a reproduction of every desktop input/clamping behavior. Tests exercise boundary, malformed, inherited and valid-but-unwitnessed inputs; no newly admitted slice. CI pending. Next: independent raw/restricted differential sampling within a bounded continuous policy before broadening admission. No vendor inheritance, public activation, engine rebuild, desktop parity or printer readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted range validator; bounded interior admission candidate

PR #614 passed [pinned profiles #48860633770](https://github.com/temesotejam/layer-workbench/actions/runs/48860633770) and [isolated Chrome #48860633848](https://github.com/temesotejam/layer-workbench/actions/runs/48860633848), squash-merged as 4940429a18001a93232022e516ba76905a5ca20a. Candidate replaces exact fractional tuple admission with a conservative six-field interior box spanned by the two previous witnesses: diameter 2.5–3.5 mm, distance 1.5–3.5 mm, max angle 42.5–47.5 deg, preferred 27.5–32.5 deg, tip 0.9–1.1 mm, density 22.5–32.5%. Keep upstream non-clamping checks, thousandth precision, all six manual fields, no-interface rectilinear fixture and inherited-value rejection. Rechecked pinned [PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7960), [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110) and AGPL-3.0 LICENSE.txt header. Add 12 just-outside unit cases and independent raw/restricted Chrome sessions for one new interior and two crossed corners, retaining original cases and geometry/E checks. CI pending; finite samples do not verify every input, independent effect, actual support geometry, vendor inheritance, public activation, native desktop parity or printer readiness. No WASM build changes. Native strict comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted bounded interior; default-connected Organic candidate

PR #615 passed [pinned profiles #48871273730](https://github.com/temesotejam/layer-workbench/actions/runs/48871273730) and [isolated Chrome #48871273709](https://github.com/temesotejam/layer-workbench/actions/runs/48871273709/job/150288108659), squash-merged as 3fe5f3c992bf4baed4917e31669ed54f4ee28df0. All five independent raw/restricted cases matched ten measured roles each, upper strokes and mid-web envelopes. The three new interior/cross-corner cases gave support strokes 52,897 / 44,254 / 45,978, XY 23,270.7940 / 17,484.5713 / 18,573.2335 mm, E 876.16383 / 657.20124 / 702.87474 mm, upper strokes 18,478 / 13,891 / 20,600 and mid-web strokes 19,056 / 16,854 / 16,908.

Candidate: connect the six-control bounded policy to the already witnessed default geometry by lowering diameter/distance/maximum/preferred/tip minima to 2 mm / 1 mm / 40 deg / 25 deg / 0.8 mm; retain all previous maxima and density 22.5–32.5%. The six explicit fields, non-clamping validation, three-decimal grammar, inheritance rejection and fixture guards remain required. Recheck [pinned PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7925), [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L110) and AGPL-3.0 license header. Add full default and three new fractional/mixed boundary unit cases, just-outside edges and independent raw/restricted Chrome cases (2.25/1.25/41.25/26.25/0.85/27.375%; 2/3.5/40/32.5/1.1/22.5%; 3.5/1/47.5/25/0.8/32.5%). CI pending. Finite sampling does not establish every combination or independent effects; no vendor inheritance, actual branch geometry measurement, public activation, engine rebuild, desktop parity or print readiness. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted default-connected Organic box; full density dimension candidate

PR #616 passed [pinned profiles #48881583762](https://github.com/temesotejam/layer-workbench/actions/runs/48881583762) and [isolated Chrome #48881583667](https://github.com/temesotejam/layer-workbench/actions/runs/48881583667/job/150324270898), squash-merged as 6076388dcfbb716a9503acff2965e4d4974cdb99. All eight independent raw/restricted cases matched ten measured roles each, upper strokes and mid-web envelopes. Three new cases gave support strokes 54,305 / 35,003 / 58,627, XY 19,073.7781 / 11,503.1021 / 26,296.3950 mm, E 716.39124 / 434.08382 / 990.54588 mm, upper strokes 18,665 / 14,185 / 20,868 and mid-web strokes 20,060 / 13,732 / 20,365.

Candidate: expand only density from 22.5–32.5% to the pinned upstream 5–35% literal limits within the existing six-control bounded box. Rechecked [PrintConfig.cpp L7888–7903](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7888-L7903), [TreeSupportCommon.hpp L103–110](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L103-L110) and AGPL-3.0 LICENSE.txt header. Retain all five geometry ranges, thousandth precision, explicit six-field context, non-clamping, fixture guards and inherited-value rejection. Single-key density admission is unchanged. Add lower/upper and fractional interior samples (2.25/1.25/41.25/26.25/0.85/5%; 3.125/2.625/44.375/29.125/1.025/17.125%; 3.5/1/47.5/25/0.8/35%) to independent raw/restricted Chrome comparisons. Update unit/forwarding negatives to reject 4.999% and 35.001%, while retaining valid-upstream but out-of-box geometry rejection. CI pending; finite samples do not establish all combinations, true contact density, inherited profiles, native desktop parity or printer readiness. No public activation or WASM rebuild. Strict native comparison #45704156131 remains unresolved.


## 2026-12-12 JST: accepted full density dimension; bounded spacing expansion candidate

PR #617 passed [pinned profiles #48891103093](https://github.com/temesotejam/layer-workbench/actions/runs/48891103093) and [isolated Chrome #48891103029](https://github.com/temesotejam/layer-workbench/actions/runs/48891103029/job/150357568856), squash-merged as dcd68d053b99ead786faf4a727f38ed66b9049bf. All eleven independent raw/restricted cases matched ten measured roles each, upper strokes and mid-web envelopes. Three new density samples gave support strokes 25,742 / 48,514 / 59,809, XY 10,428.0421 / 21,578.2860 / 26,561.3592 mm, E 388.89985 / 811.86390 / 1001.02399 mm, upper strokes 4,648 / 16,002 / 23,473 and mid-web strokes 10,526 / 17,652 / 20,068.

Candidate: extend only the six-control spacing bound from 1–3.5 to 1–5 mm, bridging to the independently witnessed 5 mm setting, not the upstream maximum of 10 mm. Rechecked [pinned PrintConfig.cpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7846-L7925), [TreeSupportCommon.hpp](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L112) and AGPL-3.0 LICENSE.txt header. Add independent raw/restricted cases at spacing 3.501, 4.25 and 5 mm, retain all prior cases, and reject 5.001 mm before engine allocation. Keep explicit six-field context, fixture guards, non-clamping validation, thousandth precision, inherited-value rejection and standalone admission unchanged. CI pending; finite samples do not establish all combinations, true branch geometry, inherited profiles, native parity or print readiness. No public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.

## 2026-12-12 JST: accepted spacing expansion; bounded diameter candidate

PR #618 passed [pinned profiles #48899715665](https://github.com/temesotejam/layer-workbench/actions/runs/48899715665) and [isolated Chrome #48899715657](https://github.com/temesotejam/layer-workbench/actions/runs/48899715657/job/150387321778), squash-merged as 1803008de25f37c4d1ff459710964080c95fc56b. All fourteen independent raw/restricted samples matched ten roles each, upper strokes and mid-web envelopes. The three new spacing samples yielded support strokes 22,019 / 43,589 / 50,577, XY 8,695.6285 / 19,483.3835 / 22,021.1229 mm and E 325.25903 / 732.42191 / 828.42685 mm, upper strokes 4,635 / 13,634 / 16,806, mid-web strokes 9,342 / 16,001 / 18,973.

Candidate: extend only the six-control diameter bound from 2–3.5 to 2–5 mm (5 mm independently witnessed previously). Pinned [PrintConfig.cpp L7950–7959](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/PrintConfig.cpp#L7950-L7959), [TreeSupportCommon.hpp L101–112](https://github.com/OrcaSlicer/OrcaSlicer/blob/40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19/src/libslic3r/Support/TreeSupportCommon.hpp#L101-L112) and AGPL-3.0 LICENSE.txt rechecked. Add diameter 3.501 / 4.25 / 5 mm raw/restricted samples holding all other controls identical to the previous three spacing samples; reject 5.001 mm before engine allocation, retain standalone admission and every other bound/fixture/inheritance guard. CI pending. Finite samples do not establish the entire Cartesian product, physical branch geometry, vendor inheritance, native desktop parity or print readiness. No public activation or engine rebuild. Strict native comparison #45704156131 remains unresolved.
