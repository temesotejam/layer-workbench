"""Verify original owner-held ZIPs; optionally restore the exact browser candidate locally."""
import argparse
import hashlib
import json
import stat
from pathlib import Path
import zipfile

import verify_accepted_wasm_archive as replay_guard
import verify_browser_candidate_archive as browser_guard

WORKSPACE_ROOT = Path(__file__).resolve().parents[1]
REPLAY_SIZE = 9030187
REPLAY_ID = 14871278509
REPLAY_RUN = 45284215349
REPLAY_MEMBERS = {
    "slicer-mt.js": "b9d7bc18df91f2e903cb641798ab2173585d970a86ea7235fe2a7ecc47aca9af",
    "slicer-mt.wasm": "5dee955581fdbb4fefeebadc16a5728f6160d5662c0d2fbdf182103a2138aa1f",
}


def verify_browser_only(browser):
    """Check only the exact browser ZIP; never imply historical replay identity."""
    browser_hashes = browser_guard.verify_local(browser)
    return {
        "scope": "offline original browser ZIP identity only",
        "online_availability_verified": False,
        "binary_redistribution_cleared": False,
        "native_gcode_parity_established": False,
        "print_ready": False,
        "historical_replay_verified": False,
        "current_browser": {
            "artifact_id": browser_guard.ARTIFACT_ID,
            "run_id": browser_guard.RUN_ID,
            "archive_sha256": browser_guard.ARCHIVE_SHA,
            "archive_size_bytes": browser_guard.ARCHIVE_SIZE,
            "workflow_head_sha": browser_guard.HEAD_SHA,
            "build_checkout_sha": browser_guard.HEAD_SHA,
            "members": browser_hashes,
        },
    }


def verify_browser_members(directory):
    """Read-only exact member identity; does not prove original ZIP identity."""
    directory = Path(directory)
    if not stat.S_ISDIR(directory.lstat().st_mode):
        raise ValueError("Expected a real local directory")
    hashes = {}
    for name, (size, expected_hash) in browser_guard.MEMBERS.items():
        path = directory / name
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size != size:
            raise ValueError("Browser member type or size mismatch")
        with path.open("rb") as source:
            data = source.read(size + 1)
        digest = hashlib.sha256(data).hexdigest()
        if len(data) != size or digest != expected_hash:
            raise ValueError("Browser member identity mismatch")
        hashes[name] = digest
    return {
        "scope": "offline extracted browser member identity only",
        "browser_archive_verified": False,
        "historical_replay_verified": False,
        "online_availability_verified": False,
        "binary_redistribution_cleared": False,
        "native_gcode_parity_established": False,
        "print_ready": False,
        "current_browser": {
            "reference_artifact_id": browser_guard.ARTIFACT_ID,
            "reference_run_id": browser_guard.RUN_ID,
            "members": hashes,
        },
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
        "scope": "offline original ZIP identity only",
        "online_availability_verified": False,
        "binary_redistribution_cleared": False,
        "native_gcode_parity_established": False,
        "print_ready": False,
        "historical_replay": {
            "artifact_id": REPLAY_ID, "run_id": REPLAY_RUN,
            "archive_sha256": replay_guard.EXPECTED_SHA256,
            "archive_size_bytes": REPLAY_SIZE,
            "workflow_head_sha": "f2b3c08bdc97ca551df924e82a2d5929f35654fe",
            "build_checkout_sha": "7c68250a7d239a0bb89dad6fc3c2744d56ffd6e0",
            "members": replay_hashes,
        },
        "current_browser": {
            "artifact_id": browser_guard.ARTIFACT_ID,
            "run_id": browser_guard.RUN_ID,
            "archive_sha256": browser_guard.ARCHIVE_SHA,
            "archive_size_bytes": browser_guard.ARCHIVE_SIZE,
            "workflow_head_sha": browser_guard.HEAD_SHA,
            "build_checkout_sha": browser_guard.HEAD_SHA,
            "members": browser_hashes,
        },
    }


def private_restore_destination(destination):
    """Refuse paths inside this checkout, including symlinked parents.

    This is a checkout boundary, not a detector of arbitrary web roots.
    The owner must still choose a private, owner-controlled parent.
    """
    destination = Path(destination)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Destination already exists")
    parent = destination.parent.resolve(strict=True)
    if not parent.is_dir():
        raise ValueError("Destination parent is not a directory")
    resolved = parent / destination.name
    if resolved.is_relative_to(WORKSPACE_ROOT.resolve()):
        raise ValueError("Restore destination is inside the checkout")
    return resolved


def restore_browser(replay, browser, destination):
    """Check both exact originals before staging the current browser files.

    The existing extraction guard rechecks the fixed ZIP digest before writing.
    A historical replay or same-named replacement is never a fallback.
    """
    destination = private_restore_destination(destination)
    report = verify_pair(replay, browser)
    replay_guard.verify_and_extract(browser, destination, browser_guard.ARCHIVE_SHA)
    report["browser_members_restored_locally"] = True
    return report


def restore_browser_only(browser, destination):
    """Restore only a verified owner-held browser ZIP, not the historical replay."""
    destination = private_restore_destination(destination)
    report = verify_browser_only(browser)
    replay_guard.verify_and_extract(browser, destination, browser_guard.ARCHIVE_SHA)
    report["browser_members_restored_locally"] = True
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay", type=Path)
    parser.add_argument("--browser-only", action="store_true",
                        help="verify only the exact original browser ZIP, not historical replay")
    browser_input = parser.add_mutually_exclusive_group(required=True)
    browser_input.add_argument("--browser", type=Path)
    browser_input.add_argument("--browser-members-dir", type=Path,
                               help="read-only exact JS/WASM member hashes, not ZIP identity")
    parser.add_argument("--json-only", action="store_true",
                        help="emit one machine-readable receipt on successful offline verification")
    parser.add_argument("--restore-browser-to", type=Path,
                        help="explicit local restore to a new directory outside public hosting")
    args = parser.parse_args()
    if args.browser_members_dir is not None:
        if args.browser_only or args.replay is not None or args.restore_browser_to is not None:
            parser.error("--browser-members-dir is a separate read-only mode")
    elif args.browser_only == (args.replay is not None):
        parser.error("choose --replay with --browser, or explicit --browser-only with --browser")
    try:
        if args.browser_members_dir is not None:
            report = verify_browser_members(args.browser_members_dir)
        elif args.browser_only:
            if args.restore_browser_to is None:
                report = verify_browser_only(args.browser)
            else:
                report = restore_browser_only(args.browser, args.restore_browser_to)
        elif args.restore_browser_to is None:
            report = verify_pair(args.replay, args.browser)
        else:
            report = restore_browser(args.replay, args.browser, args.restore_browser_to)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        parser.exit(1, "Backup pair refused: " + type(exc).__name__ + "\n")
    print(json.dumps(report, sort_keys=True, indent=2))
    if not args.json_only:
        if args.browser_members_dir is not None:
            print("PASS: exact browser members only; ZIP and historical replay not verified")
        elif args.browser_only:
            print("PASS: original browser ZIP identity only; historical replay not verified")
        else:
            print("PASS: both original offline ZIP identities; not redistribution or print clearance")


if __name__ == "__main__":
    main()
