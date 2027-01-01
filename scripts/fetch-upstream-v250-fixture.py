#!/usr/bin/env python3
"""Fetch a narrow real OrcaSlicer v2.5.0 profile fixture only inside CI.

No upstream copyrighted profile JSON is committed or published. This fetches
a narrow, pinned set of real machine, process and filament profiles.
"""
import argparse
import hashlib
import json
import pathlib
import urllib.parse
import urllib.request

COMMIT = "40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19"
ROOT = f"https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/{COMMIT}/resources/profiles/"
FILAMENTS = ["fdm_filament_common", "fdm_filament_pla", "Generic PLA @System"]
MACHINES = ["fdm_machine_common", "fdm_creality_common", "Creality CR-10 0.4 nozzle"]
PROCESSES = ["fdm_process_common", "fdm_process_creality_common", "0.20mm Standard @Creality CR-10 0.4 nozzle"]


def fetch(relative):
    if ".." in relative or relative.startswith("/"):
        raise ValueError("unsafe relative path")
    url = ROOT + urllib.parse.quote(relative, safe="/")
    request = urllib.request.Request(url, headers={"User-Agent": "layer-workbench-pinned-fixture-check"})
    with urllib.request.urlopen(request, timeout=35) as response:
        data = response.read(1_000_001)
    if len(data) > 1_000_000:
        raise ValueError("upstream file unexpectedly large")
    print(f"UPSTREAM {relative}: {len(data)} bytes SHA256 {hashlib.sha256(data).hexdigest()}")
    return json.loads(data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--creality-default-filament", action="store_true",
                        help="fetch the CR-10 declared filament chain for offline inspection")
    args = parser.parse_args()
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

    # Keep the existing machine/process and generic PLA fixtures unchanged.
    # Only the profile verification workflow opts into these extra CI-only files.
    if args.creality_default_filament:
        names = {"fdm_filament_common", "fdm_filament_pla", "CR-PLA @CR-10-all"}
        selected = [item for item in creality_index["filament_list"] if item["name"] in names]
        if len(selected) != len(names) or {item["name"] for item in selected} != names:
            raise ValueError("Pinned Creality default filament index missing chain")
        default_files = {}
        for item in selected:
            relative = item["sub_path"]
            default_files[relative] = fetch("Creality/" + relative)
        default_fixture = {
            "upstream_commit": COMMIT,
            "vendor_index": {
                "name": creality_index["name"], "version": creality_index["version"],
                "machine_model_list": [], "machine_list": [], "process_list": [],
                "filament_list": selected,
            },
            "files": default_files,
        }
        pathlib.Path("upstream-v250-creality-default-filament-fixture.json").write_text(
            json.dumps(default_fixture, ensure_ascii=False), encoding="utf-8")

        # Positive same-alias exclusion witness: two additional pinned files,
        # sharing only the already fetched vendor-local ancestors.
        machine_name = "Creality Ender-5 Max 0.4 nozzle"
        filament_name = "Generic PLA @Creality Ender-5Max-all"
        exclusion_entries = {}
        exclusion_files = {}
        for section, expected, cached in (
            ("machine_list", {"fdm_machine_common", "fdm_creality_common", machine_name}, creality_files),
            ("filament_list", {"fdm_filament_common", filament_name}, default_files),
        ):
            matches = [item for item in creality_index[section] if item["name"] in expected]
            if len(matches) != len(expected) or {item["name"] for item in matches} != expected:
                raise ValueError("Pinned exclusion witness missing chain: " + section)
            exclusion_entries[section] = matches
            for item in matches:
                relative = item["sub_path"]
                exclusion_files[relative] = cached[relative] if relative in cached else fetch("Creality/" + relative)
        pathlib.Path("upstream-v250-creality-exclusion-fixture.json").write_text(
            json.dumps({"upstream_commit": COMMIT,
                        "vendor_index": {"name": creality_index["name"],
                                         "version": creality_index["version"],
                                         "machine_model_list": [], "process_list": [],
                                         **exclusion_entries},
                        "files": exclusion_files}, ensure_ascii=False), encoding="utf-8")

    # A single pinned model record, independent of the filament test selection.
    model = fetch("BBL/machine/Bambu Lab H2S.json")
    pathlib.Path("upstream-v250-bed-model-fixture.json").write_text(
        json.dumps({"upstream_commit": COMMIT, "model": model}, ensure_ascii=False),
        encoding="utf-8")


if __name__ == "__main__":
    main()
