import hashlib
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import verify_browser_candidate_archive as candidate
from verify_accepted_wasm_archive import WASM_HEADER


class BrowserCandidateTests(unittest.TestCase):
    def test_metadata_identity_and_expiry(self):
        now = datetime(2026, 12, 20, tzinfo=timezone.utc)
        meta = dict(id=14880258925, name="layer-workbench-orcaslicer-v2.5.0-wasm",
                    digest="sha256:" + candidate.ARCHIVE_SHA, size_in_bytes=9030185,
                    expired=False, expires_at="2026-12-24T01:39:37Z",
                    workflow_run=dict(id=45299832437, repository_id=1453622619,
                                      head_repository_id=1453622619, head_branch="main",
                                      head_sha=candidate.HEAD_SHA))
        self.assertEqual(candidate.verify_metadata(meta, now).day, 24)
        for key, value in (("id", 14871278509), ("digest", "sha256:wrong"),
                           ("expired", True), ("size_in_bytes", 9030187),
                           ("expires_at", "2026-12-19T00:00:00Z")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                candidate.verify_metadata(dict(meta, **{key: value}), now)
        for key in meta["workflow_run"]:
            with self.subTest(run_key=key), self.assertRaises(ValueError):
                candidate.verify_metadata(dict(meta, workflow_run=dict(
                    meta["workflow_run"], **{key: "wrong"})), now)

    def test_read_only_exact_zip_and_member_check(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "candidate.zip"
            members = {"slicer-mt.js": b"export {};", "slicer-mt.wasm": WASM_HEADER}
            with zipfile.ZipFile(path, "w") as zf:
                for name, data in members.items():
                    zf.writestr(name, data)
            original = path.read_bytes()
            hashes = {name: hashlib.sha256(data).hexdigest() for name, data in members.items()}
            identities = {name: (len(data), hashes[name]) for name, data in members.items()}
            with patch.multiple(candidate, ARCHIVE_SIZE=len(original),
                                ARCHIVE_SHA=hashlib.sha256(original).hexdigest(), MEMBERS=identities):
                self.assertEqual(candidate.verify_local(path), hashes)
                with patch.object(candidate, "MEMBERS", dict(identities, **{"slicer-mt.js": (1, hashes["slicer-mt.js"])})):
                    with self.assertRaises(ValueError):
                        candidate.verify_local(path)
                with patch.object(candidate, "ARCHIVE_SHA", "0" * 64):
                    with self.assertRaises(ValueError):
                        candidate.verify_local(path)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(list(Path(temp).iterdir()), [path])
            with self.assertRaises(ValueError):
                candidate.verify_local(path)


if __name__ == "__main__":
    unittest.main()
