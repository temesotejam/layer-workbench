"""Read-only source witness for historical accepted WASM. Not a license clearance."""
import base64
import hashlib
import json
import subprocess

WORKSPACE = "temesotejam/layer-workbench"
ANCHOR = "provenance/accepted-v250-45284215349"
SOURCE = "7c68250a7d239a0bb89dad6fc3c2744d56ffd6e0"
LOCK = (
    (WORKSPACE, SOURCE, {
        ".github/workflows/build-wasm-candidate.yml": "1efa2b21e1f793c55134008e60c62eff4a9acef4",
        "THIRD_PARTY_NOTICES.md": "7b55eca14f2027e316cee3d257b2ec0f653531dd",
        "scripts/adapt-orcawasm-v2.5.0.py": "10ebd0597674e260072f71e7ebc16f72a6e5e451",
        "scripts/patch-orcawasm-3mf-object-export.py": "63a03145059f855b0112429c880585128f66e203",
        "scripts/patch-orcawasm-support-smoke.py": "c818c1a0ae4879f22b301d183527882b6c2243b4",
        "scripts/patch_orcawasm_preservation_guard.py": "fbcaf7fcc5b52a9280f956db8645d033087fe637",
        "scripts/patch_orcawasm_private_instance_edit.py": "5c6bd6c2aca2a4dc31e4cecb5dd3abf2e0854cee",
        "scripts/prepare-wasm-runner.sh": "64d0ab061169b9382b4e45f020123839ebfe4cca",
        "scripts/build-assimp-wasm.sh": "d467ad2a852738c5df28fd229285e90eeda05977",
        "scripts/build-draco-wasm.sh": "0b84159dc66727c4eb9acd4239fe6cbc5dfafb59",
    }),
    ("Hiosdra/OrcaWasm", "60a09e04f1990be39c8f6f35dffef1a2c9e224c4", {
        "LICENSE": "be3f7b28e564e7dd05eaf59d64adba1a4065ac0e",
        "NOTICE.md": "176f871233426b3836db64cf1a99cca629b788bb",
        "bridge/slicer.cpp": "62a9858010c53d597afcce3fab08aaa14c3cde4f",
        "patches/apply.py": "d4531bc578ac51f8d610f3e96701467bb2fac8f7",
        "scripts/build-local-wsl.sh": "d83202911d500fe917f2368b76d8bdb3e0f87b26",
        "wasm/CMakeLists.txt": "0735ce7bd4cb322d5c290ac819edf5ee84cca7ca",
    }),
    ("OrcaSlicer/OrcaSlicer", "40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19", {
        "LICENSE.txt": "dba13ed2ddf783ee8118c6a581dbf75305f816a3",
        "CMakeLists.txt": "6a3405b0156971901088bcf68efd2d6a3f5899e2",
    }),
)
MAX_BYTES = 1_000_000


def blob_id(data):
    # Git object identity, not a new cryptographic authenticity assertion.
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data,
                        usedforsecurity=False).hexdigest()


def verify_blob(item, path, expected):
    if not isinstance(item, dict):
        raise ValueError("invalid contents response")
    size = item.get("size")
    encoded = item.get("content")
    if (item.get("type") != "file" or item.get("path") != path
            or item.get("sha") != expected or item.get("encoding") != "base64"
            or type(size) is not int or not 0 < size <= MAX_BYTES
            or not isinstance(encoded, str) or len(encoded) > 2 * MAX_BYTES):
        raise ValueError("source identity or envelope mismatch")
    data = base64.b64decode("".join(encoded.split()), validate=True)
    if len(data) != size or blob_id(data) != expected:
        raise ValueError("source byte identity mismatch")


def api(endpoint):
    result = subprocess.run(["gh", "api", "--hostname", "github.com", endpoint],
                            check=True, capture_output=True, timeout=45)
    return json.loads(result.stdout)


def verify_sources(fetch=api):
    anchor = fetch(f"repos/{WORKSPACE}/git/ref/heads/{ANCHOR}")
    if anchor.get("object", {}).get("sha") != SOURCE:
        raise ValueError("historical checkout anchor moved")
    count = 0
    for repo, ref, files in LOCK:
        for path, expected in files.items():
            verify_blob(fetch(f"repos/{repo}/contents/{path}?ref={ref}"), path, expected)
            count += 1
            print(f"PASS {repo}@{ref[:8]}:{path}")
    return count


if __name__ == "__main__":
    count = verify_sources()
    print(f"PASS: {count} selected source blobs and historical branch anchor; "
          "NOT complete corresponding-source or redistribution clearance")
