import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import verify_v250_owner_backup as subject


class OwnerBackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.replay = Path(self.tmp.name) / "replay.zip"
        self.browser = Path(self.tmp.name) / "browser.zip"
        self.replay.write_bytes(b"replay")
        self.browser.write_bytes(b"browser")

    def test_independent_guards_and_fixed_ids(self):
        with patch.object(subject, "REPLAY_SIZE", 6), \
             patch.object(subject.replay_guard, "verify_archive",
                          return_value=subject.REPLAY_MEMBERS) as replay, \
             patch.object(subject.browser_guard, "verify_local",
                          return_value={"slicer-mt.wasm": "browser"}) as browser:
            result = subject.verify_pair(self.replay, self.browser)
        replay.assert_called_once_with(self.replay)
        browser.assert_called_once_with(self.browser)
        self.assertEqual(result["historical_replay"]["artifact_id"], 14871278509)
        self.assertEqual(result["current_browser"]["artifact_id"], 14880258925)
        self.assertNotEqual(result["historical_replay"]["archive_sha256"],
                            result["current_browser"]["archive_sha256"])

    def test_size_refusal_before_guard(self):
        with patch.object(subject.replay_guard, "verify_archive") as guard:
            with self.assertRaises(ValueError):
                subject.verify_pair(self.replay, self.browser)
        guard.assert_not_called()

    def test_replay_member_refusal(self):
        with patch.object(subject, "REPLAY_SIZE", 6), \
             patch.object(subject.replay_guard, "verify_archive", return_value={}), \
             patch.object(subject.browser_guard, "verify_local") as browser:
            with self.assertRaises(ValueError):
                subject.verify_pair(self.replay, self.browser)
        browser.assert_not_called()

    def test_browser_failure_propagates(self):
        with patch.object(subject, "REPLAY_SIZE", 6), \
             patch.object(subject.replay_guard, "verify_archive",
                          return_value=subject.REPLAY_MEMBERS), \
             patch.object(subject.browser_guard, "verify_local",
                          side_effect=ValueError("wrong identity")):
            with self.assertRaises(ValueError):
                subject.verify_pair(self.replay, self.browser)


if __name__ == "__main__":
    unittest.main()
