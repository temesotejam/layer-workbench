#!/usr/bin/env python3
"""Fetch a narrow real OrcaSlicer v2.5.0 profile fixture only inside CI.

No upstream copyrighted profile JSON is committed or published. This fetches
a narrow, pinned set of real machine, process and filament profiles.
"""
import hashlib
import json
import math
import pathlib
import time
import urllib.error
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
    # Retry only transient gateway/service failures, without changing the
    # pinned URL or relaxing JSON and size checks. Permanent HTTP failures
    # (including 404) remain immediate, fail-closed errors.
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=35) as response:
                data = response.read(1_000_001)
            break
        except urllib.error.HTTPError as exc:
            if exc.code not in (502, 503, 504) or attempt == 2:
                raise
            exc.close()
            delay = 2 ** (attempt + 1)
            print(f"UPSTREAM {relative}: HTTP {exc.code}, retry in {delay}s", flush=True)
            time.sleep(delay)
    if len(data) > 1_000_000:
        raise ValueError("upstream file unexpectedly large")
    print(f"UPSTREAM {relative}: {len(data)} bytes SHA256 {hashlib.sha256(data).hexdigest()}")
    return json.loads(data, object_pairs_hook=unique_json_object,
                      parse_constant=reject_json_constant,
                      parse_float=finite_json_float)


def unique_json_object(pairs):
    """Reject ambiguous repeated keys, including inside nested objects."""
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate key in pinned profile JSON")
        result[key] = value
    return result


def reject_json_constant(value):
    # Python accepts these extensions by default; JSON.parse does not.
    raise ValueError("Non-JSON numeric constant in pinned profile: " + value)


def finite_json_float(token):
    # JSON's numeric grammar permits 1e400, but binary64 decoding yields
    # infinity. Python json.dumps would then emit non-JSON Infinity, and
    # JavaScript JSON.parse rejects that fixture. Reject at the input
    # boundary instead of silently converting or dropping the value.
    # See RFC 8259 section 6 (range/precision interoperability).
    value = float(token)
    if not math.isfinite(value):
        raise ValueError("Non-finite numeric value in pinned profile JSON")
    return value


def select_chain(index, section, expected):
    """Select exactly one entry per expected name, with distinct domain paths."""
    domain = {"machine_list": "machine", "process_list": "process",
              "filament_list": "filament"}[section]
    wanted = set(expected)
    selected = []
    names = set()
    paths = set()
    for item in index[section]:
        name = item["name"]
        if name not in wanted:
            continue
        relative = item["sub_path"]
        if not isinstance(relative, str):
            raise ValueError("Invalid pinned profile path: " + section)
        parts = relative.split("/")
        if (len(parts) < 2 or parts[0] != domain
                or any(not part or part in (".", "..") for part in parts)
                or ".." in relative or "\\" in relative
                or any(ord(ch) < 32 or ord(ch) == 127 for ch in relative)
                or not relative.endswith(".json")):
            raise ValueError("Invalid pinned profile path: " + section)
        if name in names or relative in paths:
            raise ValueError("Duplicate pinned profile name or path: " + section)
        names.add(name)
        paths.add(relative)
        selected.append(item)
    if names != wanted:
        raise ValueError("Pinned upstream index missing chain: " + section)
    return selected


def fetch_chain_records(vendor, section, expected, selected):
    """Verify downloaded record identity and the declared root-to-leaf chain."""
    domain = {"machine_list": "machine", "process_list": "process",
              "filament_list": "filament"}[section]
    parents = dict(zip(expected, [None] + list(expected[:-1])))
    files = {}
    for item in selected:
        relative = item["sub_path"]
        name = item["name"]
        record = fetch(vendor + "/" + relative)
        if (not isinstance(record, dict) or record.get("name") != name
                or record.get("type") != domain):
            raise ValueError("Pinned profile record name/type mismatch: " + relative)
        parent = record.get("inherits")
        if parents[name] is None:
            valid_parent = parent is None or parent == ""
        else:
            valid_parent = isinstance(parent, str) and parent == parents[name]
        if not valid_parent:
            raise ValueError("Pinned profile inheritance mismatch: " + relative)
        files[relative] = record
    return files


def main():
    index = fetch("OrcaFilamentLibrary.json")
    entries = select_chain(index, "filament_list", FILAMENTS)
    files = fetch_chain_records("OrcaFilamentLibrary", "filament_list",
                                FILAMENTS, entries)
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
        selected = select_chain(creality_index, section, expected)
        selected_sections[section] = selected
        creality_files.update(fetch_chain_records("Creality", section, expected, selected))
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

    # A single pinned model record, independent of the filament test selection.
    model = fetch("BBL/machine/Bambu Lab H2S.json")
    pathlib.Path("upstream-v250-bed-model-fixture.json").write_text(
        json.dumps({"upstream_commit": COMMIT, "model": model}, ensure_ascii=False),
        encoding="utf-8")


if __name__ == "__main__":
    main()
