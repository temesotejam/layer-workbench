import hashlib
import os
from datetime import datetime, timezone
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile
from unittest.mock import patch

from verify_accepted_wasm_archive import verify_and_extract, verify_archive, verify_metadata, EXPECTED_SHA256, WASM_HEADER


class AcceptedArchiveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.archive = self.root / "fixture.zip"
        self.dest = self.root / "out"
        self.members = [("slicer-mt.js", b"export {};"), ("slicer-mt.wasm", WASM_HEADER)]

    def make(self, members):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(self.archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for name, content in members:
                    zf.writestr(name, content)
        return hashlib.sha256(self.archive.read_bytes()).hexdigest()

    def refused(self, members):
        digest = self.make(members)
        with self.assertRaises(ValueError):
            verify_and_extract(self.archive, self.dest, digest)
        self.assertFalse(self.dest.exists())

    def test_valid_exact_archive(self):
        digest = self.make(self.members)
        hashes = verify_and_extract(self.archive, self.dest, digest)
        for name, content in self.members:
            self.assertEqual((self.dest / name).read_bytes(), content)
            self.assertEqual(hashes[name], hashlib.sha256(content).hexdigest())

    def test_verify_only_matches_extraction_without_writing(self):
        digest = self.make(self.members)
        before = set(self.root.iterdir())
        original = self.archive.read_bytes()
        hashes = verify_archive(self.archive, digest)
        self.assertEqual(set(self.root.iterdir()), before)
        self.assertEqual(self.archive.read_bytes(), original)
        self.assertEqual(hashes, verify_and_extract(self.archive, self.dest, digest))

    def test_verify_only_rejects_wrong_digest_and_invalid_payload(self):
        self.make(self.members)
        with self.assertRaises(ValueError):
            verify_archive(self.archive)
        digest = self.make([self.members[0], ("slicer-mt.wasm", b"not wasm")])
        with self.assertRaises(ValueError):
            verify_archive(self.archive, digest)
        self.assertEqual(set(self.root.iterdir()), {self.archive})

    def test_verify_only_cli_refuses_conflicting_arguments_and_bad_digest(self):
        self.make(self.members)
        script = Path(__file__).with_name("verify_accepted_wasm_archive.py")
        for args, code in (
            (["--verify-only"], 2),
            (["--verify-only", str(self.archive), str(self.dest)], 2),
            (["--verify-only", "--metadata-only", str(self.archive)], 2),
            (["--verify-only", str(self.archive)], 1),
        ):
            with self.subTest(args=args):
                result = subprocess.run([sys.executable, str(script), *args],
                                        capture_output=True, timeout=10)
                self.assertEqual(result.returncode, code)
                self.assertEqual(set(self.root.iterdir()), {self.archive})

    def test_wrong_digest(self):
        self.make(self.members)
        with self.assertRaises(ValueError):
            verify_and_extract(self.archive, self.dest)
        self.assertFalse(self.dest.exists())

    def test_extra_duplicate_and_missing_members(self):
        for members in (self.members + [("../escape", b"x")],
                        self.members + [self.members[0]], self.members[:1]):
            with self.subTest(members=len(members)):
                self.refused(members)

    def test_symlink(self):
        info = zipfile.ZipInfo("slicer-mt.js")
        info.create_system = 3
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        self.refused([(info, b"target"), self.members[1]])

    def test_invalid_payload_and_member_size(self):
        self.refused([self.members[0], ("slicer-mt.wasm", b"not wasm")])
        self.refused([("slicer-mt.js", b"\x00"), self.members[1]])
        self.refused([("slicer-mt.js", b"x" * 2_000_001), self.members[1]])

    def test_existing_empty_destination_survives_stale_precheck(self):
        digest = self.make(self.members)
        self.dest.mkdir()
        original_inode = self.dest.stat().st_ino
        real_exists = Path.exists

        def stale_exists(path):
            return False if path == self.dest else real_exists(path)

        with patch.object(Path, "exists", stale_exists):
            with self.assertRaises(ValueError):
                verify_and_extract(self.archive, self.dest, digest)
        self.assertEqual(self.dest.stat().st_ino, original_inode)
        self.assertEqual(list(self.dest.iterdir()), [])

    @unittest.skipUnless(os.name == "posix", "POSIX directory permissions")
    def test_restored_directory_is_private(self):
        digest = self.make(self.members)
        verify_and_extract(self.archive, self.dest, digest)
        self.assertEqual(stat.S_IMODE(self.dest.stat().st_mode) & 0o077, 0)

    def test_failed_second_write_removes_only_new_outputs(self):
        digest = self.make(self.members)
        real_open = Path.open

        def fail_second(path, *args, **kwargs):
            if path == self.dest / "slicer-mt.wasm" and args == ("xb",):
                raise OSError("simulated write failure")
            return real_open(path, *args, **kwargs)

        with patch.object(Path, "open", fail_second):
            with self.assertRaises(OSError):
                verify_and_extract(self.archive, self.dest, digest)
        self.assertFalse(self.dest.exists())
        self.assertTrue(self.archive.exists())

    def test_existing_destination_not_modified(self):
        digest = self.make(self.members)
        self.dest.mkdir()
        sentinel = self.dest / "keep"
        sentinel.write_text("unchanged")
        with self.assertRaises(ValueError):
            verify_and_extract(self.archive, self.dest, digest)
        self.assertEqual(sentinel.read_text(), "unchanged")


class AcceptedMetadataTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 18, tzinfo=timezone.utc)
        self.metadata = {
            "id": 14871278509,
            "name": "layer-workbench-orcaslicer-v2.5.0-wasm",
            "digest": "sha256:" + EXPECTED_SHA256,
            "size_in_bytes": 9030187,
            "expired": False,
            "expires_at": "2026-12-23T23:09:21Z",
            "workflow_run": {
                "id": 45284215349,
                "repository_id": 1453622619,
                "head_sha": "f2b3c08bdc97ca551df924e82a2d5929f35654fe",
            },
        }

    def test_pinned_identity(self):
        self.assertEqual(verify_metadata(self.metadata, self.now),
                         datetime(2026, 12, 23, 23, 9, 21, tzinfo=timezone.utc))

    def test_wrong_identity_or_expiry_refused(self):
        for key, value in [
            ("id", 1), ("name", "other"), ("digest", None),
            ("size_in_bytes", 1), ("expired", True),
            ("expires_at", "2026-12-18T00:00:00Z"),
            ("expires_at", "invalidZ"), ("expires_at", None),
            ("expires_at", "2026-12-23T23:09:21"),
            ("workflow_run", None),
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify_metadata(dict(self.metadata, **{key: value}), self.now)
        for key in self.metadata["workflow_run"]:
            with self.subTest(run_key=key), self.assertRaises(ValueError):
                verify_metadata(dict(self.metadata, workflow_run=dict(
                    self.metadata["workflow_run"], **{key: "wrong"})), self.now)
        with self.assertRaises(ValueError):
            verify_metadata([], self.now)


if __name__ == "__main__":
    unittest.main()
