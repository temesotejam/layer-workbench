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
# Release-tag snapshots resolved on 2026-12-18; not proof of historical cached inputs.
DEPENDENCY_NOTICE_LOCK = (
    ("assimp/assimp", "c35200e38ea8f058812b83de2ef32c6093b0ece2", {
        "LICENSE": "acaaf016ee370fb6bb6ede8d7cb47861a6f680b0",
        "contrib/zlib/LICENSE": "ab8ee6f71428c3e4646b12b64ad387cde33462e5",
        "contrib/zlib/README": "41777d06d7e13271b0d71b05f80878ba2d698f2e",
    }),
    ("google/draco", "8786740086a9f4d83f44aa83badfbea4dce7a1b5", {
        "LICENSE": "30109545483a9b9889532c2bd5254c6fee4eb121",
    }),
    ("nlohmann/json", "9cca280a4d0ccf0c08f47a99aa71d1b0e52f8d03", {
        "LICENSE.MIT": "1c1f7a690d815db3a79ea3d4c9138a497e2e7702",
    }),
    ("USCiLab/cereal", "ebef1e929807629befafbb2918ea1a08c7194554", {
        "LICENSE": "e3efbec440095e2a566493b3afc1f87a1236fa5e",
    }),
    ("uxlfoundation/oneTBB", "8603fefcc672f90561ae348dbd60f81f38e8a8e3", {
        "LICENSE.txt": "261eeb9e9f8b2b4b0d119366dda99c6fd7d35c64",
        "third-party-programs.txt": "c088429c2eb0b35fe798686c7bd172e99f30b22f",
    }),
    ("Open-Cascade-SAS/OCCT", "bd2a789f15235755ce4d1a3b07379a2e062fdc2e", {
        "LICENSE_LGPL_21.txt": "732811e4f1faf71870b7350f211b26e00d7bfbe9",
        "OCCT_LGPL_EXCEPTION.txt": "263d14ef75d9172e59213d880605729eed3041fc",
    }),
    ("libexpat/libexpat", "654d2de0da85662fcc7644a7acd7c2dd2cfb21f0", {
        "expat/COPYING": "ce9e5939291e45f9633f540efc6ae58a26c041ef",
    }),
    ("stevengj/nlopt", "09b3c2a6da71cabcb98d2c8facc6b83d2321ed71", {
        "COPYING": "f3d4c84c2b0748726458b8626423d665eb617d73",
        "src/algs/luksan/COPYRIGHT": "8e2f44e288352fd2efec7d48fb282360aa1e6d6e",
        "src/algs/cobyla/COPYRIGHT": "f5e0d951eae1e09270581c54f0e33cca8691be05",
        "src/algs/slsqp/COPYRIGHT": "dbdb06203355a240e2e2444f47689e140d04f351",
        "src/algs/bobyqa/COPYRIGHT": "ef653d496c8ed8ac6b3d3bee5bd5d3c74ec2eabe",
    }),
    ("CGAL/cgal", "28811b671a12b5caa9e3688569dadbc6b3728fe6", {
        "LICENSE.md": "a0cf2daa92e6a28eb09301310afb1322769d8218",
        "Installation/LICENSE": "858658468a5dcabdf64b6dd7de0d6d723c0f23cd",
        "Installation/LICENSE.GPL": "ae0725d8014cb2722268be0a882b1a4eba35fc87",
        "Installation/LICENSE.LGPL": "1cd6ad68146f1a943ec41de57e778850ce51d581",
    }),
    ("boostorg/boost", "564e2ac16907019696cdaba8a93e3588ec596062", {
        "LICENSE_1_0.txt": "36b7cd93cdfbac762f5be4c6ce276df2ea6305c2",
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
    for repo, ref, files in LOCK + DEPENDENCY_NOTICE_LOCK:
        for path, expected in files.items():
            verify_blob(fetch(f"repos/{repo}/contents/{path}?ref={ref}"), path, expected)
            count += 1
            print(f"PASS {repo}@{ref[:8]}:{path}")
    return count


if __name__ == "__main__":
    count = verify_sources()
    print(f"PASS: {count} selected source and dependency notice blobs and historical branch anchor; "
          "NOT complete corresponding-source or redistribution clearance")
