#!/usr/bin/env python3
"""Fetch a narrow real OrcaSlicer v2.5.0 profile fixture only inside CI.

No upstream copyrighted profile JSON is committed or published. This fetches
a narrow, pinned set of real machine, process and filament profiles.
"""
import errno
import hashlib
import http.client
import json
import pathlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

COMMIT = "40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19"
ROOT = f"https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/{COMMIT}/resources/profiles/"
FILAMENTS = ["fdm_filament_common", "fdm_filament_pla", "Generic PLA @System"]
MACHINES = ["fdm_machine_common", "fdm_creality_common", "Creality CR-10 0.4 nozzle"]
PROCESSES = ["fdm_process_common", "fdm_process_creality_common", "0.20mm Standard @Creality CR-10 0.4 nozzle"]


def is_transient_fetch_error(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in (500, 502, 503, 504)
    if isinstance(exc, urllib.error.URLError):
        exc = exc.reason
    return (isinstance(exc, (TimeoutError, http.client.IncompleteRead))
            or isinstance(exc, OSError) and exc.errno in
            (errno.ECONNRESET, errno.ECONNABORTED, errno.ETIMEDOUT))


def fetch(relative):
    if ".." in relative or relative.startswith("/"):
        raise ValueError("unsafe relative path")
    url = ROOT + urllib.parse.quote(relative, safe="/")
    request = urllib.request.Request(url, headers={"User-Agent": "layer-workbench-pinned-fixture-check"})
    # Retry only transient transport/server errors; never retry a bad
    # path, certificate failure, invalid JSON or oversized response.
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=35) as response:
                data = response.read(1_000_001)
            break
        except (urllib.error.URLError, OSError, http.client.IncompleteRead) as exc:
            if attempt == 2 or not is_transient_fetch_error(exc):
                raise
            print(f"RETRY {relative}: attempt {attempt + 1}/3 failed "
                  f"({type(exc).__name__}); retrying", file=sys.stderr)
            time.sleep(2 ** attempt)
    if len(data) > 1_000_000:
        raise ValueError("upstream file unexpectedly large")
    print(f"UPSTREAM {relative}: {len(data)} bytes SHA256 {hashlib.sha256(data).hexdigest()}")
    return json.loads(data)


def main():
    index = fetch("OrcaFilamentLibrary.json")
    entries = [entry for entry in index["filament_list"] if entry["name"] in FILAMENTS]
    if len(entries) != 3:
        raise ValueError("Pinned upstream filament index missing expected chain")
    files = {}
    for item in entries:
        relative = item["sub_path"]
        files[relative] = fetch("OrcaFilamentLibrary/" + relative)
    subset = {
        "vendor_index": {
            "name": index["name"], "version": index["version"],
            "machine_model_list": [], "machine_list": [], "process_list": [],
            "filament_list": entries,
        },
        "files": files,
        "upstream_commit": COMMIT,
    }
    path = pathlib.Path("upstream-v250-filament-fixture.json")
    path.write_text(json.dumps(subset, ensure_ascii=False), encoding="utf-8")
    print("Prepared pinned actual OrcaSlicer filament fixture:", path)

    # Separately fetch Creality's genuine machine and process profiles.
    # Keep the official source shape; do not replace inheritance or values.
    creality_index = fetch("Creality.json")
    # Metadata-only enumeration test: reuse the two downloaded source indexes.
    # No extra remote downloads, raw profile publication or settings forwarding.
    pathlib.Path("upstream-v250-full-indexes.json").write_text(
        json.dumps({"upstream_commit": COMMIT, "indexes": [index, creality_index]},
                   ensure_ascii=False), encoding="utf-8")
    selected_sections = {}
    creality_files = {}
    for section, expected in (("machine_list", MACHINES), ("process_list", PROCESSES)):
        selected = [item for item in creality_index[section] if item["name"] in expected]
        if len(selected) != len(expected):
            raise ValueError("Pinned upstream Creality index missing chain: " + section)
        selected_sections[section] = selected
        for item in selected:
            relative = item["sub_path"]
            creality_files[relative] = fetch("Creality/" + relative)
    creality_subset = {
        "vendor_index": {
            "name": creality_index["name"], "version": creality_index["version"],
            "machine_model_list": [], "filament_list": [],
            "machine_list": selected_sections["machine_list"],
            "process_list": selected_sections["process_list"],
        },
        "files": creality_files,
        "upstream_commit": COMMIT,
    }
    machine_path = pathlib.Path("upstream-v250-creality-fixture.json")
    machine_path.write_text(json.dumps(creality_subset, ensure_ascii=False), encoding="utf-8")
    print("Prepared pinned actual OrcaSlicer Creality machine/process fixture:", machine_path)

    # Separate CI-only fixture; retain the existing six-record machine/process
    # fixture and Generic PLA witness unchanged. Only the dedicated profile
    # workflow opts into these three extra pinned downloads.
    if "--cr10-default-filament" in sys.argv[1:]:
        expected = ["fdm_filament_common", "fdm_filament_pla", "CR-PLA @CR-10-all"]
        selected = [item for item in creality_index["filament_list"] if item["name"] in expected]
        if sorted(item["name"] for item in selected) != sorted(expected):
            raise ValueError("Pinned Creality default filament chain mismatch")
        default_files = {}
        for item in selected:
            relative = item["sub_path"]
            if relative != "filament/" + item["name"] + ".json":
                raise ValueError("Unexpected pinned Creality filament path")
            default_files[relative] = fetch("Creality/" + relative)
        default_subset = {
            "vendor_index": {
                "name": creality_index["name"], "version": creality_index["version"],
                "machine_model_list": [], "machine_list": [], "process_list": [],
                "filament_list": selected,
            },
            "files": default_files,
            "upstream_commit": COMMIT,
        }
        pathlib.Path("upstream-v250-cr10-default-filament-fixture.json").write_text(
            json.dumps(default_subset, ensure_ascii=False), encoding="utf-8")

    # A single pinned model record, independent of the filament test selection.
    model = fetch("BBL/machine/Bambu Lab H2S.json")
    pathlib.Path("upstream-v250-bed-model-fixture.json").write_text(
        json.dumps({"upstream_commit": COMMIT, "model": model}, ensure_ascii=False),
        encoding="utf-8")


if __name__ == "__main__":
    main()
