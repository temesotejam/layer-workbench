"""Fail-closed extraction of the exact historical CI candidate, never a release."""
import argparse
import hashlib
import io
from pathlib import Path
import stat
import tempfile
import zipfile

EXPECTED_SHA256 = "790528256ca48391a1e967194eb0d0c3970a5ebf13507bd42d97645bbc857308"
MAX_ARCHIVE = 12_000_000
LIMITS = {"slicer-mt.js": 2_000_000, "slicer-mt.wasm": 64_000_000}
WASM_HEADER = b"\x00asm\x01\x00\x00\x00"


def verify_and_extract(archive, destination, expected_sha256=EXPECTED_SHA256):
    """Validate all bytes before creating the destination; refuse existing output."""
    archive, destination = Path(archive), Path(destination)
    if destination.exists() or destination.is_symlink():
        raise ValueError("Destination already exists")
    with archive.open("rb") as source:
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
    # Only fixed filenames, no extractall, and no partial destination on refusal.
    with tempfile.TemporaryDirectory(dir=destination.parent) as staging:
        staged = Path(staging) / "verified"
        staged.mkdir()
        for name, payload in payloads.items():
            (staged / name).write_bytes(payload)
        if destination.exists() or destination.is_symlink():
            raise ValueError("Destination already exists")
        staged.rename(destination)
    return {name: hashlib.sha256(payload).hexdigest() for name, payload in payloads.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        hashes = verify_and_extract(args.archive, args.destination)
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as exc:
        parser.exit(1, "Accepted WASM archive verification refused: " + type(exc).__name__ + "\n")
    print("PASS: pinned archive 14871278509 SHA-256 " + EXPECTED_SHA256)
    for name, digest in sorted(hashes.items()):
        print(name + " SHA-256 " + digest)


if __name__ == "__main__":
    main()
