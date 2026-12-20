"""Read-only comparison of exact v2.5.0 candidate name evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import inspect_accepted_wasm_names as names
import verify_accepted_wasm_archive as replay
import verify_browser_candidate_archive as browser

def inspect_archive(path, *, current, include_binary=False):
    path = Path(path)
    if path.stat().st_size != (browser.ARCHIVE_SIZE if current else 9030187):
        raise ValueError("Candidate archive size mismatch")
    payloads = replay.verified_payloads(
        path, browser.ARCHIVE_SHA if current else replay.EXPECTED_SHA256)
    if current:
        hashes = replay.payload_hashes(payloads)
        for member, identity in browser.MEMBERS.items():
            if (len(payloads[member]), hashes[member]) != identity:
                raise ValueError("Browser candidate member mismatch")
    wasm = payloads["slicer-mt.wasm"]
    expected = (browser.MEMBERS["slicer-mt.wasm"][1] if current
                else names.ACCEPTED_WASM_SHA256)
    if hashlib.sha256(wasm).hexdigest() != expected:
        raise ValueError("Candidate WASM digest mismatch")
    report = names.inspect_names(wasm, check_layout=True)
    if not report["function_name_map_present"]:
        raise ValueError("Function-name evidence unavailable")
    return (report, wasm) if include_binary else report

def compare_reports(old, new):
    for report in (old, new):
        if report["named_functions"] > report["imported_functions"] + report["defined_functions"]:
            raise ValueError("Inconsistent function-name count")
        if report["luksan_prefix_matches"] != report["imported_luksan_matches"] + report["defined_luksan_matches"]:
            raise ValueError("Inconsistent Luksan count")
        for key, count in report["restricted_name_matches"].items():
            if count != report["imported_restricted_name_matches"][key] + report["defined_restricted_name_matches"][key]:
                raise ValueError("Inconsistent restricted-name count")
    def diff(a, b):
        if isinstance(a, dict) and isinstance(b, dict) and a.keys() == b.keys():
            return {k: diff(a[k], b[k]) for k in a}
        if type(a) is int and type(b) is int:
            return b - a
        if type(a) is bool and type(b) is bool:
            return {"replay": a, "browser": b}
        raise ValueError("Unexpected report schema")
    return diff(old, new)

# Core section IDs used by the pinned wasm32 candidates. Compare raw encodings,
# not semantic equivalence; repeated custom sections retain occurrence order.
SECTION_NAMES = {1: "type", 2: "import", 3: "function", 4: "table",
                 5: "memory", 6: "global", 7: "export", 8: "start",
                 9: "element", 10: "code", 11: "data", 12: "data_count",
                 13: "tag"}

def digest(data):
    return hashlib.sha256(data).hexdigest()

def binary_layout(wasm):
    if not wasm.startswith(replay.WASM_HEADER) or len(wasm) > replay.LIMITS["slicer-mt.wasm"]:
        raise ValueError("Invalid WASM envelope")
    imported, defined = names.function_layout(wasm)
    sections = {}
    bodies = []
    pos = len(replay.WASM_HEADER)
    custom_counts = {}
    while pos < len(wasm):
        begin = pos
        kind = wasm[pos]
        size, start = names.u32(wasm, pos + 1, len(wasm))
        end = start + size
        if end > len(wasm):
            raise ValueError("Truncated section")
        if kind == 0:
            label, _ = names.name(wasm, start, end)
            # Avoid emitting unbounded or arbitrary custom strings in CI.
            label = label if label in ("name", "producers", "target_features") else digest(label.encode())
            ordinal = custom_counts.get(label, 0)
            custom_counts[label] = ordinal + 1
            key = f"custom:{label}:{ordinal}"
        elif kind in SECTION_NAMES:
            key = SECTION_NAMES[kind]
        else:
            raise ValueError("Unsupported section ID")
        if key in sections or len(sections) >= 256:
            raise ValueError("Duplicate or excessive sections")
        sections[key] = {"bytes": size, "payload_sha256": digest(wasm[start:end]),
                         "encoded_sha256": digest(wasm[begin:end])}
        if kind == 10:
            count, cursor = names.u32(wasm, start, end)
            for _ in range(count):
                length, cursor = names.u32(wasm, cursor, end)
                # function_layout has checked each body boundary and count.
                bodies.append(digest(wasm[cursor:cursor + length]))
                cursor += length
            if cursor != end:
                raise ValueError("Trailing bytes in code section")
        pos = end
    if len(bodies) != defined:
        raise ValueError("Function body count mismatch")
    return sections, bodies, imported

def compare_binary(old, new):
    a, old_bodies, old_imports = binary_layout(old)
    b, new_bodies, new_imports = binary_layout(new)
    changed = [key for key in sorted(a.keys() | b.keys()) if a.get(key) != b.get(key)]
    # Pair by defined ordinal only when the raw type/import/function layouts agree.
    comparable = (old_imports == new_imports and len(old_bodies) == len(new_bodies)
                  and all(a.get(k) == b.get(k) for k in ("type", "import", "function")))
    result = {"whole_wasm_equal": old == new, "section_order_equal": list(a) == list(b),
              "changed_sections": {k: {"replay": a.get(k), "browser": b.get(k)} for k in changed},
              "defined_bodies": {"replay": len(old_bodies), "browser": len(new_bodies)},
              "body_ordinals_comparable": comparable,
              "body_payload_mismatch_count": None, "first_mismatching_function_indices": []}
    if comparable:
        different = [i + old_imports for i, (x, y) in enumerate(zip(old_bodies, new_bodies)) if x != y]
        result["body_payload_mismatch_count"] = len(different)
        result["first_mismatching_function_indices"] = different[:12]
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_zip", type=Path)
    parser.add_argument("browser_zip", type=Path)
    args = parser.parse_args()
    old, old_wasm = inspect_archive(args.replay_zip, current=False, include_binary=True)
    new, new_wasm = inspect_archive(args.browser_zip, current=True, include_binary=True)
    print(json.dumps({"replay": old, "browser": new,
                      "browser_minus_replay_counts": compare_reports(old, new)}, sort_keys=True))
    print("Binary section/body witness: " + json.dumps(compare_binary(old_wasm, new_wasm), sort_keys=True))
    print("Diagnostic only: names do not establish source origin, link membership or permission.")

if __name__ == "__main__":
    main()
