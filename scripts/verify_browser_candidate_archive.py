"""Read-only identity check for the current browser-test candidate, not a release."""
import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
import zipfile

from verify_accepted_wasm_archive import verified_payloads, payload_hashes

ARTIFACT_ID = 14880258925
RUN_ID = 45299832437
ARCHIVE_SIZE = 9030185
ARCHIVE_SHA = "6663a2923d98efa5e1e5fee6d80770daa54053ed94e52b22b78f139625dac9fb"
HEAD_SHA = "5ab0f3e2cea0306f7fab1f0268c798935c355e28"
MEMBERS = {
    "slicer-mt.js": (150794, "b9d7bc18df91f2e903cb641798ab2173585d970a86ea7235fe2a7ecc47aca9af"),
    "slicer-mt.wasm": (31325975, "45bcad8844343c6e63843d6fdf24d7eb99094f68ac76f181d721af57e870b2ef"),
}


def verify_metadata(metadata, now=None):
    if not isinstance(metadata, dict):
        raise ValueError("Invalid metadata")
    run = metadata.get("workflow_run")
    if (metadata.get("id") != ARTIFACT_ID
            or metadata.get("name") != "layer-workbench-orcaslicer-v2.5.0-wasm"
            or metadata.get("digest") != "sha256:" + ARCHIVE_SHA
            or metadata.get("size_in_bytes") != ARCHIVE_SIZE
            or metadata.get("expired") is not False
            or not isinstance(run, dict)
            or run.get("id") != RUN_ID
            or run.get("repository_id") != 1453622619
            or run.get("head_repository_id") != 1453622619
            or run.get("head_branch") != "main"
            or run.get("head_sha") != HEAD_SHA):
        raise ValueError("Browser candidate identity mismatch")
    raw = metadata.get("expires_at")
    if not isinstance(raw, str) or not raw.endswith("Z"):
        raise ValueError("Invalid expiry")
    expiry = datetime.fromisoformat(raw[:-1] + "+00:00")
    if expiry <= (datetime.now(timezone.utc) if now is None else now):
        raise ValueError("Expired browser candidate")
    return expiry


def verify_local(archive):
    archive = Path(archive)
    if archive.stat().st_size != ARCHIVE_SIZE:
        raise ValueError("Browser candidate archive size mismatch")
    payloads = verified_payloads(archive, ARCHIVE_SHA)
    hashes = payload_hashes(payloads)
    if any((len(payloads[name]), hashes[name]) != identity
           for name, identity in MEMBERS.items()):
        raise ValueError("Browser candidate member identity mismatch")
    return hashes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--metadata", type=Path)
    mode.add_argument("--verify-only", type=Path)
    args = parser.parse_args()
    try:
        if args.metadata is not None:
            with args.metadata.open("rb") as source:
                raw = source.read(65537)
            if len(raw) > 65536:
                raise ValueError("Metadata too large")
            expiry = verify_metadata(json.loads(raw))
            print("PASS: browser candidate REST identity; expires " + expiry.isoformat())
        else:
            hashes = verify_local(args.verify_only)
            print("PASS: browser candidate archive " + str(ARTIFACT_ID) + " SHA-256 " + ARCHIVE_SHA)
            for name, digest in sorted(hashes.items()):
                print(name + " SHA-256 " + digest)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        parser.exit(1, "Browser candidate verification refused: " + type(exc).__name__ + "\n")


if __name__ == "__main__":
    main()
