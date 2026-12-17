import hashlib
from pathlib import Path
import stat
import tempfile
import unittest
import warnings
import zipfile

from verify_accepted_wasm_archive import verify_and_extract, WASM_HEADER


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

    def test_existing_destination_not_modified(self):
        digest = self.make(self.members)
        self.dest.mkdir()
        sentinel = self.dest / "keep"
        sentinel.write_text("unchanged")
        with self.assertRaises(ValueError):
            verify_and_extract(self.archive, self.dest, digest)
        self.assertEqual(sentinel.read_text(), "unchanged")


if __name__ == "__main__":
    unittest.main()
