"""Read-only comparison of exact v2.5.0 candidate name evidence."""
import argparse
import hashlib
import json
from pathlib import Path
import inspect_accepted_wasm_names as names
import verify_accepted_wasm_archive as replay
import verify_browser_candidate_archive as browser

def inspect_archive(path, *, current):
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
    return report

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

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_zip", type=Path)
    parser.add_argument("browser_zip", type=Path)
    args = parser.parse_args()
    old = inspect_archive(args.replay_zip, current=False)
    new = inspect_archive(args.browser_zip, current=True)
    print(json.dumps({"replay": old, "browser": new,
                      "browser_minus_replay_counts": compare_reports(old, new)}, sort_keys=True))
    print("Diagnostic only: names do not establish source origin, link membership or permission.")

if __name__ == "__main__":
    main()
