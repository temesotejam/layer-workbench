"""Verify both original owner-held ZIPs offline, without extraction or execution."""
import argparse
import json
from pathlib import Path
import zipfile

import verify_accepted_wasm_archive as replay_guard
import verify_browser_candidate_archive as browser_guard

REPLAY_SIZE = 9030187
REPLAY_ID = 14871278509
REPLAY_RUN = 45284215349
REPLAY_MEMBERS = {
    "slicer-mt.js": "b9d7bc18df91f2e903cb641798ab2173585d970a86ea7235fe2a7ecc47aca9af",
    "slicer-mt.wasm": "5dee955581fdbb4fefeebadc16a5728f6160d5662c0d2fbdf182103a2138aa1f",
}


def verify_pair(replay, browser):
    replay, browser = Path(replay), Path(browser)
    if replay.stat().st_size != REPLAY_SIZE:
        raise ValueError("Replay archive size mismatch")
    replay_hashes = replay_guard.verify_archive(replay)
    if replay_hashes != REPLAY_MEMBERS:
        raise ValueError("Replay member identity mismatch")
    browser_hashes = browser_guard.verify_local(browser)
    return {
        "historical_replay": {
            "artifact_id": REPLAY_ID, "run_id": REPLAY_RUN,
            "archive_sha256": replay_guard.EXPECTED_SHA256,
            "members": replay_hashes,
        },
        "current_browser": {
            "artifact_id": browser_guard.ARTIFACT_ID,
            "run_id": browser_guard.RUN_ID,
            "archive_sha256": browser_guard.ARCHIVE_SHA,
            "members": browser_hashes,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay", required=True, type=Path)
    parser.add_argument("--browser", required=True, type=Path)
    args = parser.parse_args()
    try:
        report = verify_pair(args.replay, args.browser)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        parser.exit(1, "Backup pair refused: " + type(exc).__name__ + "\n")
    print(json.dumps(report, sort_keys=True, indent=2))
    print("PASS: both original offline ZIP identities; not redistribution or print clearance")


if __name__ == "__main__":
    main()
