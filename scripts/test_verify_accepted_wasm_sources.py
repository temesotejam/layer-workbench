import base64
import unittest
from verify_accepted_wasm_sources import blob_id, verify_blob, verify_sources, LOCK, DEPENDENCY_NOTICE_LOCK


class SourceWitnessTests(unittest.TestCase):
    def setUp(self):
        self.data = b"hello\n"
        self.sha = blob_id(self.data)
        self.item = {"type": "file", "path": "LICENSE", "sha": self.sha,
                     "encoding": "base64", "size": len(self.data),
                     "content": base64.b64encode(self.data).decode()}

    def test_git_blob_known_vector(self):
        self.assertEqual(self.sha, "ce013625030ba8dba906f756967f9e9ca394464a")
        verify_blob(self.item, "LICENSE", self.sha)

    def test_mismatch_and_invalid_content(self):
        for key, value in [
            ("path", "OTHER"), ("sha", "wrong"), ("type", "symlink"),
            ("encoding", "none"), ("size", 0), ("size", True),
            ("size", 1_000_001), ("content", "!"),
            ("content", base64.b64encode(b"world\n").decode()),
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify_blob(dict(self.item, **{key: value}), "LICENSE", self.sha)

    def test_moved_anchor_stops_before_source_fetch(self):
        calls = []
        def fetch(endpoint):
            calls.append(endpoint)
            return {"object": {"sha": "wrong"}}
        with self.assertRaises(ValueError):
            verify_sources(fetch)
        self.assertEqual(len(calls), 1)

    def test_expected_lock_count(self):
        self.assertEqual(sum(len(files) for _, _, files in LOCK), 18)
        self.assertEqual(sum(len(files) for _, _, files in DEPENDENCY_NOTICE_LOCK), 21)
        self.assertEqual(len(DEPENDENCY_NOTICE_LOCK), 10)

    def test_bundled_and_math_license_witnesses_present(self):
        notices = {repo: files for repo, _, files in DEPENDENCY_NOTICE_LOCK}
        for repo, paths in {
            "assimp/assimp": ("contrib/zlib/LICENSE", "contrib/zlib/README"),
            "stevengj/nlopt": ("src/algs/luksan/COPYRIGHT", "src/algs/slsqp/COPYRIGHT",
                               "src/algs/cobyla/COPYRIGHT", "src/algs/bobyqa/COPYRIGHT"),
            "CGAL/cgal": ("Installation/LICENSE", "Installation/LICENSE.GPL",
                          "Installation/LICENSE.LGPL", "LICENSE.md"),
            "boostorg/boost": ("LICENSE_1_0.txt",),
        }.items():
            self.assertTrue(set(paths).issubset(notices[repo]), repo)

    def test_dependency_notice_lock_has_immutable_unique_entries(self):
        seen = set()
        for repo, ref, files in LOCK + DEPENDENCY_NOTICE_LOCK:
            self.assertRegex(ref, r"^[0-9a-f]{40}$")
            for path, digest in files.items():
                self.assertRegex(digest, r"^[0-9a-f]{40}$")
                self.assertNotIn((repo, ref, path), seen)
                seen.add((repo, ref, path))


if __name__ == "__main__":
    unittest.main()
