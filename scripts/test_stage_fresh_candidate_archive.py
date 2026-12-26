"""Synthetic cross-language preflight/ZIP staging checks (no engine execution)."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
import warnings
import zipfile

from stage_fresh_candidate_archive import stage
from verify_accepted_wasm_archive import WASM_HEADER


class FreshCandidateStagingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.archive, self.metadata, self.dest = (
            root / "fixture.zip", root / "inventory.json", root / "out")
        self.sha = "a" * 40
        self.members = [("slicer-mt.js", b"export {};"),
                        ("slicer-mt.wasm", WASM_HEADER)]

    def fixture(self, members=None):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            with zipfile.ZipFile(self.archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for name, payload in self.members if members is None else members:
                    zf.writestr(name, payload)
        data = self.archive.read_bytes()
        expiry = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        candidate = dict(
            name="layer-workbench-orcaslicer-v2.5.0-wasm", id=9, expired=False,
            size_in_bytes=len(data), digest="sha256:" + hashlib.sha256(data).hexdigest(),
            expires_at=expiry, workflow_run=dict(
                id=42, head_sha=self.sha, repository_id=1453622619,
                head_repository_id=1453622619))
        self.metadata.write_text(json.dumps(dict(total_count=1, artifacts=[candidate])))

    def run_stage(self, sha=None):
        return stage(self.metadata, 42, sha or self.sha, self.archive, self.dest)

    def test_valid_staging(self):
        self.fixture()
        receipt = self.run_stage()
        self.assertTrue(receipt["archive_bytes_verified"])
        self.assertTrue(receipt["members_verified"])
        self.assertFalse(receipt["browser_execution_verified"])
        for name, data in self.members:
            self.assertEqual((self.dest / name).read_bytes(), data)
            self.assertEqual(receipt["member_sha256"][name], hashlib.sha256(data).hexdigest())

    def test_corrupt_bytes_rejected_before_staging(self):
        self.fixture()
        data = bytearray(self.archive.read_bytes())
        data[0] ^= 1
        self.archive.write_bytes(data)
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            self.run_stage()
        self.assertFalse(self.dest.exists())

    def test_identity_mismatch(self):
        self.fixture()
        with self.assertRaisesRegex(ValueError, "identity mismatch"):
            self.run_stage("b" * 40)
        self.assertFalse(self.dest.exists())

    def test_valid_digest_does_not_allow_unexpected_members(self):
        for members in (self.members + [("../escape", b"x")],
                        self.members + [self.members[0]], self.members[:1]):
            with self.subTest(members=members):
                self.fixture(members)
                with self.assertRaisesRegex(ValueError, "Unexpected archive members"):
                    self.run_stage()
                self.assertFalse(self.dest.exists())
                self.assertFalse((self.dest.parent / "escape").exists())

    def test_valid_digest_does_not_allow_invalid_wasm(self):
        self.fixture([self.members[0], ("slicer-mt.wasm", b"not wasm")])
        with self.assertRaisesRegex(ValueError, "Invalid WebAssembly header"):
            self.run_stage()
        self.assertFalse(self.dest.exists())

    def test_existing_destination_preserved(self):
        self.fixture()
        self.dest.mkdir()
        sentinel = self.dest / "keep"
        sentinel.write_text("unchanged")
        with self.assertRaisesRegex(ValueError, "Destination already exists"):
            self.run_stage()
        self.assertEqual(sentinel.read_text(), "unchanged")


if __name__ == "__main__":
    unittest.main()
