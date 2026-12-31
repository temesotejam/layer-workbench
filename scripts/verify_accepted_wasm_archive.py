"""Fail-closed extraction of the exact historical CI candidate, never a release."""
import argparse
import hashlib
import io
import json
from datetime import datetime, timezone
from pathlib import Path
import stat
import zipfile

EXPECTED_SHA256 = "790528256ca48391a1e967194eb0d0c3970a5ebf13507bd42d97645bbc857308"
MAX_ARCHIVE = 12_000_000
LIMITS = {"slicer-mt.js": 2_000_000, "slicer-mt.wasm": 64_000_000}
WASM_HEADER = b"\x00asm\x01\x00\x00\x00"


def verify_metadata(metadata, now=None):
    """Check the REST identity and expiry before downloading any binary."""
    if not isinstance(metadata, dict):
        raise ValueError("Invalid artifact metadata")
    run = metadata.get("workflow_run")
    if (
        metadata.get("id") != 14871278509
        or metadata.get("name") != "layer-workbench-orcaslicer-v2.5.0-wasm"
        or metadata.get("digest") != "sha256:" + EXPECTED_SHA256
        or metadata.get("size_in_bytes") != 9030187
        or metadata.get("expired") is not False
        or not isinstance(run, dict)
        or run.get("id") != 45284215349
        or run.get("repository_id") != 1453622619
        or run.get("head_sha") != "f2b3c08bdc97ca551df924e82a2d5929f35654fe"
    ):
        raise ValueError("Accepted artifact identity or availability mismatch")
    expiry_text = metadata.get("expires_at")
    if not isinstance(expiry_text, str) or not expiry_text.endswith("Z"):
        raise ValueError("Invalid artifact expiry")
    expiry = datetime.fromisoformat(expiry_text[:-1] + "+00:00")
    now = datetime.now(timezone.utc) if now is None else now
    if expiry <= now:
        raise ValueError("Accepted artifact has expired")
    return expiry


def verified_payloads(archive, expected_sha256=EXPECTED_SHA256):
    """Validate the pinned ZIP and members in memory, without executing or writing."""
    with Path(archive).open("rb") as source:
        data = source.read(MAX_ARCHIVE + 1)
    if not data or len(data) > MAX_ARCHIVE:
        raise ValueError("Invalid archive size")
    if hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ValueError("Accepted archive digest mismatch")
    payloads = {}
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        entries = zf.infolist()
        if len(entries) != len(LIMITS) or {e.filename for e in entries} != set(LIMITS):
            raise ValueError("Unexpected archive members")
        for entry in entries:
            mode = stat.S_IFMT(entry.external_attr >> 16)
            if (entry.is_dir() or mode not in (0, stat.S_IFREG)
                    or entry.flag_bits & 1
                    or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    or not 0 < entry.file_size <= LIMITS[entry.filename]):
                raise ValueError("Unsupported archive member")
            with zf.open(entry) as source:
                payload = source.read(LIMITS[entry.filename] + 1)
            if len(payload) != entry.file_size:
                raise ValueError("Archive member size mismatch")
            payloads[entry.filename] = payload
    if not payloads["slicer-mt.wasm"].startswith(WASM_HEADER):
        raise ValueError("Invalid WebAssembly header")
    js = payloads["slicer-mt.js"].decode("utf-8")
    if not js.strip() or "\x00" in js:
        raise ValueError("Invalid JavaScript payload")
    return payloads


def payload_hashes(payloads):
    return {name: hashlib.sha256(payload).hexdigest() for name, payload in payloads.items()}


def verify_archive(archive, expected_sha256=EXPECTED_SHA256):
    """Offline identity check for an existing local copy, without extraction."""
    return payload_hashes(verified_payloads(archive, expected_sha256))


def verify_and_extract(archive, destination, expected_sha256=EXPECTED_SHA256):
    """Validate all bytes before creating the destination; refuse existing output."""
    destination = Path(destination)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Destination already exists")
    payloads = verified_payloads(archive, expected_sha256)
    # mkdir is an exclusive reservation; POSIX rename could replace an empty
    # directory created between the last exists() check and rename().
    # Validate all bytes first, and use only an owner-controlled parent.
    try:
        destination.mkdir(mode=0o700)
    except FileExistsError as exc:
        raise ValueError("Destination already exists") from exc
    created = []
    try:
        for name, payload in payloads.items():
            target = destination / name
            with target.open("xb") as output:
                created.append(target)
                output.write(payload)
    except OSError:
        # Never recursively delete a destination or touch unrelated entries.
        for target in reversed(created):
            target.unlink(missing_ok=True)
        destination.rmdir()
        raise
    return payload_hashes(payloads)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, nargs="?")
    parser.add_argument("destination", type=Path, nargs="?")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--metadata-only", type=Path)
    mode.add_argument("--verify-only", action="store_true",
                      help="check an existing local ZIP without writing members")
    args = parser.parse_args()
    try:
        if args.metadata_only is not None:
            if args.archive is not None or args.destination is not None:
                parser.error("--metadata-only is a separate preflight")
            with args.metadata_only.open("rb") as source:
                raw = source.read(65537)
            if len(raw) > 65536:
                raise ValueError("Artifact metadata exceeds size limit")
            expiry = verify_metadata(json.loads(raw))
            print("PASS: accepted artifact REST identity; expires " + expiry.isoformat())
            if (expiry - datetime.now(timezone.utc)).total_seconds() < 7 * 86400:
                print("WARNING: accepted artifact expires within seven days")
            return
        if args.verify_only:
            if args.archive is None or args.destination is not None:
                parser.error("--verify-only requires archive and no destination")
            hashes = verify_archive(args.archive)
        else:
            if args.archive is None or args.destination is None:
                parser.error("archive and destination required")
            hashes = verify_and_extract(args.archive, args.destination)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        parser.exit(1, "Accepted WASM archive verification refused: " + type(exc).__name__ + "\n")
    print("PASS: pinned archive 14871278509 SHA-256 " + EXPECTED_SHA256)
    for name, digest in sorted(hashes.items()):
        print(name + " SHA-256 " + digest)


if __name__ == "__main__":
    main()
