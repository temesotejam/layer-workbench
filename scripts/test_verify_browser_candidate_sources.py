import base64
import contextlib
import io
import unittest
from unittest.mock import patch
from verify_accepted_wasm_sources import blob_id, LOCK
from verify_browser_candidate_sources import SOURCE, candidate_lock, verify_candidate_sources


class BrowserCandidateSourcesTests(unittest.TestCase):
    def test_lock_is_current_and_explicit(self):
        current = candidate_lock()
        self.assertEqual(current[0][1], SOURCE)
        self.assertNotEqual(current[0][1], LOCK[0][1])
        self.assertEqual([len(row[2]) for row in current], [16, 13, 3])
        self.assertEqual(current[1][1:], (LOCK[1][1], {**LOCK[1][2], **{
            k: v for k, v in current[1][2].items() if k not in LOCK[1][2]}}))
        for path, sha in LOCK[0][2].items():
            self.assertEqual(current[0][2][path], sha)

    def test_fetch_is_ref_pinned_and_hashes_bytes(self):
        data = b"notice\n"
        digest = blob_id(data)
        lock = (("owner/repo", SOURCE, {"NOTICE": digest}),)
        calls = []
        def fetch(endpoint):
            calls.append(endpoint)
            return {"type": "file", "path": "NOTICE", "sha": digest,
                    "encoding": "base64", "size": len(data),
                    "content": base64.b64encode(data).decode()}
        with patch("verify_browser_candidate_sources.candidate_lock", return_value=lock):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(verify_candidate_sources(fetch), 1)
            self.assertEqual(calls, [f"repos/owner/repo/contents/NOTICE?ref={SOURCE}"])
            def corrupt(endpoint):
                return dict(fetch(endpoint), content=base64.b64encode(b"x" * len(data)).decode())
            with self.assertRaises(ValueError):
                verify_candidate_sources(corrupt)


if __name__ == "__main__":
    unittest.main()
