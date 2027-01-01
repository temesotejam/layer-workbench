"""Read-only source identity witness for current browser candidate 45299832437."""
import re
import subprocess

from verify_accepted_wasm_sources import LOCK, WORKSPACE, api, verify_blob

SOURCE = "5ab0f3e2cea0306f7fab1f0268c798935c355e28"
# Original main build checkout, confirmed in job 138129272710.
# Ten workspace build/notice files have the same blob identities as the
# historical replay checkout; that does NOT imply identical compiled output.
WORKSPACE_EXTRA = {
    "scripts/test-v250-private-instance-edit.mjs": "6816cd08f8e9c9f0d9c5a79a9ae5231533887ee5",
    "scripts/test_patch_orcawasm_3mf_object_export.py": "bfed08ae3698092b22ad9014c427302579d9d502",
    "scripts/test-v250-native-multiobject-export.mjs": "757ec15d1fe0c5f0dc540bc53617f784fc21cc4b",
    "scripts/test_patch_orcawasm_support_smoke.py": "8212098689353c6dc91838e6b197cac4e26bc7a9",
    "scripts/test-v250-imported-replacement-guard.mjs": "f6246b9b79033d03d1097113529c8bce2902a022",
    "scripts/make_3mf_two_build_fixture.py": "f01dc724d8844f2eef5de74a294bd85bb64170fb",
}
ADAPTER_EXTRA = {
    # Pin the actual vendored C ABI and README describing the private origin.
    # These are adapter-side witnesses, not the originating API release.
    "bridge/oneslicer_api.h": "885c23da40ae99aec507ff2db1dc52ca272e9ac9",
    "README.md": "41cacb8f152d7a7469ffed1585e9b25d0acf33fb",
    "wasm/oneslicer/engine-binding.js": "129a432c36616223f5870e16e54eac158d33b27d",
    "wasm/oneslicer/oneslicer-emscripten-glue.js": "4e389e10403b8574bec69af89b8e18931414cd21",
    "wasm/oneslicer/oneslicer-conformance.mjs": "572913eef6a9d53dc5dd7ff01fc5155c264069bb",
    "scripts/conformance.mjs": "8a4c58aac4880308fac7889184aacb9b725d93b8",
    "scripts/binding-test.mjs": "44b9dde70f319eade8346cc11b19580de091ee7c",
    "scripts/smoke-test.mjs": "6c40ef8efc01262706992015ba34aa2146ec78e1",
}


def candidate_lock():
    workspace, adapter, upstream = LOCK
    if workspace[0] != WORKSPACE or adapter[0] != "Hiosdra/OrcaWasm" or upstream[0] != "OrcaSlicer/OrcaSlicer":
        raise ValueError("Unexpected historical lock layout")
    if workspace[2].keys() & WORKSPACE_EXTRA.keys() or adapter[2].keys() & ADAPTER_EXTRA.keys():
        raise ValueError("Overlapping source witness paths")
    return (
        (WORKSPACE, SOURCE, {**workspace[2], **WORKSPACE_EXTRA}),
        (adapter[0], adapter[1], {**adapter[2], **ADAPTER_EXTRA}),
        upstream,
    )


def source_failure_kind(error):
    """Bounded diagnostics only; never expose arbitrary API stderr or source bytes."""
    if isinstance(error, subprocess.CalledProcessError):
        stderr = error.stderr
        if isinstance(stderr, bytes):
            stderr = stderr.decode("ascii", errors="replace")
        match = re.search(r"\bHTTP (401|403|404|429|5[0-9]{2})\b", stderr or "")
        return f"http-{match.group(1)}" if match else "api-command-failed"
    if isinstance(error, subprocess.TimeoutExpired):
        return "api-timeout"
    if isinstance(error, OSError):
        return "api-unavailable"
    return "invalid-source-response-or-identity"


def verify_vendored_api_declarations(path, data):
    """Check declared ABI version and generated-file notices, not API origin."""
    if path == "bridge/oneslicer_api.h":
        expected = {
            b"MAJOR": b"0", b"MINOR": b"7", b"PATCH": b"0",
            b"STRING": b'"0.7.0"',
        }
        for name, value in expected.items():
            declarations = re.findall(
                rb"(?m)^#define[ \t]+ONESLICER_API_VERSION_" + name
                + rb"[ \t]+([^\r\n]+)", data)
            if declarations != [value]:
                raise ValueError("unexpected vendored API version declaration")
    elif path in ("wasm/oneslicer/oneslicer-emscripten-glue.js",
                  "wasm/oneslicer/oneslicer-conformance.mjs"):
        # Check only the leading generated-file notice, not a later comment.
        header = data.split(b"*/", 1)[0]
        if (not header.startswith(b"/*")
                or b"one-slicer-api 0.7.0 " not in header
                or b"SPDX-License-Identifier: Apache-2.0" not in header
                or b"Copyright one-slicer-api contributors." not in header):
            raise ValueError("unexpected vendored API generated-file notice")


def verify_vendored_abi_exports(header, cmake):
    """Compare declared C ABI names to configured exports, not binary capabilities.

    Intentionally limited to the pinned header and literal CMake list syntax.
    No C preprocessor or CMake evaluation; reject unsupported list syntax.
    """
    header = re.sub(rb"/\*.*?\*/|//[^\r\n]*", b"", header, flags=re.S)
    declared = re.findall(
        rb"(?m)^[ \t]*(?:oneslicer_session_t|oneslicer_status_t|void|const char\*)"
        rb"[ \t]+(oneslicer_[a-z0-9_]+)[ \t]*\(", header)
    cmake = re.sub(rb"(?m)^[ \t]*#[^\r\n]*", b"", cmake)
    lists = re.findall(rb'"-sEXPORTED_FUNCTIONS=\[([^\]]*)\]"', cmake)
    if len(lists) != 1 or not declared or len(set(declared)) != len(declared):
        raise ValueError("unexpected vendored ABI declarations or export list")
    entries = lists[0].replace(b"\\\n", b"\n").replace(b"\\\r\n", b"\n").split(b",")
    exported = []
    for entry in entries:
        match = re.fullmatch(rb"'(_[a-zA-Z0-9_]+)'", entry.strip())
        if not match:
            raise ValueError("unexpected vendored ABI export syntax")
        exported.append(match.group(1))
    if len(exported) != len(set(exported)):
        raise ValueError("duplicate vendored ABI export")
    public = {name[1:] for name in exported if name.startswith(b"_oneslicer_")}
    if public != set(declared):
        raise ValueError("vendored ABI declaration/export mismatch")
    return len(public)


def verify_candidate_sources(fetch=api):
    count = 0
    incomplete = 0
    total = 0
    for repo, ref, files in candidate_lock():
        total += len(files)
        passed = 0
        abi_sources = {}
        for path, expected in files.items():
            try:
                data = verify_blob(fetch(f"repos/{repo}/contents/{path}?ref={ref}"), path, expected)
                if repo == "Hiosdra/OrcaWasm":
                    verify_vendored_api_declarations(path, data)
                    if path in ("bridge/oneslicer_api.h", "wasm/CMakeLists.txt"):
                        abi_sources[path] = data
                        if len(abi_sources) == 2:
                            abi_count = verify_vendored_abi_exports(
                                abi_sources["bridge/oneslicer_api.h"], abi_sources["wasm/CMakeLists.txt"])
                            print(f"VENDORED_ABI {abi_count} declared C symbols match configured exports; "
                                  "NOT binary exports or runtime capability proof", flush=True)
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError, ValueError) as error:
                # A repository may be unavailable to this runner. Keep the
                # immutable lock, stop requests to that repository and inspect
                # the remaining independent repositories. Never treat skipped
                # files as verified or use a substitute revision.
                print(f"FAIL {repo}@{ref[:8]}:{path} ({source_failure_kind(error)})", flush=True)
                break
            count += 1
            passed += 1
            print(f"PASS {repo}@{ref[:8]}:{path}", flush=True)
        incomplete += len(files) - passed
        print(f"SOURCE_WITNESS {repo}@{ref[:8]} verified={passed}/{len(files)} "
              f"status={'complete' if passed == len(files) else 'incomplete'}", flush=True)
    if incomplete:
        raise ValueError(f"source witness incomplete: verified {count}/{total}; "
                         f"{incomplete} failed or not checked")
    if any(repo == "Hiosdra/OrcaWasm" for repo, _, _ in candidate_lock()):
        print("VENDORED_API 0.7.0 header and generated notices checked; "
              "originating release and full API license text NOT independently verified")
    return count


if __name__ == "__main__":
    print(f"PASS: {verify_candidate_sources()} selected current candidate source blobs; "
          "NOT full corresponding source, historical cache, reproducibility or redistribution clearance")
