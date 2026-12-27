"""Stage a fresh run's exact, validated ZIP for private CI; never publish or execute it."""
import argparse
import json
from pathlib import Path
import subprocess
import zipfile

from verify_accepted_wasm_archive import verify_and_extract


def stage(metadata, run_id, head_sha, archive, destination):
    # Revalidate the inventory and raw archive together, rather than trusting
    # a receipt supplied by the caller. No URL or filename comes from metadata.
    node_script = Path(__file__).with_name("preflight-candidate-artifact.mjs")
    result = subprocess.run(
        ["node", str(node_script), str(metadata), str(run_id), head_sha,
         "--verify-archive", str(archive)],
        capture_output=True, text=True, timeout=30,
    )
    if result.returncode:
        raise ValueError("Candidate preflight rejected: " + result.stderr.strip())
    receipt = json.loads(result.stdout.splitlines()[0])
    if (receipt.get("archive_bytes_verified") is not True
            or receipt.get("members_verified") is not False
            or receipt.get("browser_execution_verified") is not False):
        raise ValueError("Unexpected raw archive receipt")
    # Existing guard rechecks the digest over the very bytes it parses,
    # then validates exact members before creating a new destination.
    hashes = verify_and_extract(archive, destination, receipt["digest"][7:])
    return dict(receipt, members_verified=True, member_sha256=hashes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("metadata", type=Path)
    parser.add_argument("run_id")
    parser.add_argument("head_sha")
    parser.add_argument("archive", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(stage(args.metadata, args.run_id, args.head_sha,
                               args.archive, args.destination), sort_keys=True))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError,
            zipfile.BadZipFile) as exc:
        parser.exit(1, "Candidate staging refused: " + str(exc) + "\n")


if __name__ == "__main__":
    main()
