import contextlib
import io
import hashlib
import zipfile
import json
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

    def test_receipt_scope_and_checkout_distinction(self):
        with patch.object(subject, "REPLAY_SIZE", 6), \
             patch.object(subject.replay_guard, "verify_archive", return_value=subject.REPLAY_MEMBERS), \
             patch.object(subject.browser_guard, "verify_local", return_value={}):
            result = subject.verify_pair(self.replay, self.browser)
        for key in ("online_availability_verified", "binary_redistribution_cleared",
                    "native_gcode_parity_established", "print_ready"):
            self.assertIs(result[key], False)
        replay = result["historical_replay"]
        browser = result["current_browser"]
        self.assertNotEqual(replay["workflow_head_sha"], replay["build_checkout_sha"])
        self.assertEqual(browser["workflow_head_sha"], browser["build_checkout_sha"])
        self.assertEqual(browser["archive_size_bytes"], subject.browser_guard.ARCHIVE_SIZE)

    def test_json_only_receipt_and_failure(self):
        argv = ["verify", "--replay", str(self.replay), "--browser", str(self.browser), "--json-only"]
        with patch("sys.argv", argv), patch.object(subject, "verify_pair", return_value={"print_ready": False}):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                subject.main()
            self.assertEqual(json.loads(out.getvalue()), {"print_ready": False})
        with patch("sys.argv", argv), patch.object(subject, "verify_pair", side_effect=ValueError("wrong identity")):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as exc:
                subject.main()
            self.assertEqual(exc.exception.code, 1)
            self.assertEqual(out.getvalue(), "")

    def test_explicit_restore_uses_exact_browser_and_refuses_overwrite(self):
        members = {"slicer-mt.js": b"export {};", "slicer-mt.wasm": subject.replay_guard.WASM_HEADER}
        with zipfile.ZipFile(self.browser, "w") as zf:
            for name, data in members.items():
                zf.writestr(name, data)
        raw = self.browser.read_bytes()
        identities = {name: (len(data), hashlib.sha256(data).hexdigest())
                      for name, data in members.items()}
        dest = Path(self.tmp.name) / "local-browser"
        with patch.object(subject, "REPLAY_SIZE", 6), \
             patch.object(subject.replay_guard, "verify_archive", return_value=subject.REPLAY_MEMBERS), \
             patch.multiple(subject.browser_guard, ARCHIVE_SIZE=len(raw),
                            ARCHIVE_SHA=hashlib.sha256(raw).hexdigest(), MEMBERS=identities):
            report = subject.restore_browser(self.replay, self.browser, dest)
            self.assertIs(report["browser_members_restored_locally"], True)
            self.assertIs(report["print_ready"], False)
            self.assertEqual({p.name: p.read_bytes() for p in dest.iterdir()}, members)
            with self.assertRaises(ValueError):
                subject.restore_browser(self.replay, self.browser, dest)
            self.assertEqual({p.name: p.read_bytes() for p in dest.iterdir()}, members)
            refused = dest.with_name("refused")
            self.browser.write_bytes(raw[:-1] + bytes([raw[-1] ^ 1]))
            with self.assertRaises(ValueError):
                subject.restore_browser(self.replay, self.browser, refused)
            self.assertFalse(refused.exists())

    def test_restore_refuses_checkout_and_symlinked_parent(self):
        root = Path(self.tmp.name) / "checkout"
        root.mkdir()
        nested = root / "public"
        nested.mkdir()
        alias = Path(self.tmp.name) / "alias"
        alias.symlink_to(nested, target_is_directory=True)
        with patch.object(subject, "WORKSPACE_ROOT", root), \
             patch.object(subject, "verify_pair") as verify, \
             patch.object(subject.replay_guard, "verify_and_extract") as extract:
            for destination in (root / "new", nested / "new", alias / "new",
                                nested / ".." / "new"):
                with self.subTest(destination=destination):
                    with self.assertRaises(ValueError):
                        subject.restore_browser(self.replay, self.browser, destination)
                    self.assertFalse(destination.exists())
            verify.assert_not_called()
            extract.assert_not_called()

    def test_restore_destination_private_and_missing_parent(self):
        root = Path(self.tmp.name) / "checkout"
        root.mkdir()
        private = Path(self.tmp.name) / "private"
        private.mkdir()
        with patch.object(subject, "WORKSPACE_ROOT", root):
            self.assertEqual(subject.private_restore_destination(private / "new"),
                             private.resolve() / "new")
            with self.assertRaises(OSError):
                subject.private_restore_destination(private / "missing" / "new")
            dangling = private / "dangling"
            dangling.symlink_to(private / "missing")
            with self.assertRaises(ValueError):
                subject.private_restore_destination(dangling)

    def test_restore_refused_when_pair_verification_fails(self):
        dest = Path(self.tmp.name) / "refused"
        with patch.object(subject, "verify_pair", side_effect=ValueError("wrong pair")), \
             patch.object(subject.replay_guard, "verify_and_extract") as extract:
            with self.assertRaises(ValueError):
                subject.restore_browser(self.replay, self.browser, dest)
        extract.assert_not_called()
        self.assertFalse(dest.exists())

    def test_browser_only_restore_exact_identity_and_private_destination(self):
        members = {"slicer-mt.js": b"export {};", "slicer-mt.wasm": subject.replay_guard.WASM_HEADER}
        with zipfile.ZipFile(self.browser, "w") as zf:
            for name, data in members.items():
                zf.writestr(name, data)
        raw = self.browser.read_bytes()
        identities = {name: (len(data), hashlib.sha256(data).hexdigest())
                      for name, data in members.items()}
        dest = Path(self.tmp.name) / "browser-only"
        with patch.multiple(subject.browser_guard, ARCHIVE_SIZE=len(raw),
                            ARCHIVE_SHA=hashlib.sha256(raw).hexdigest(), MEMBERS=identities), \
             patch.object(subject.replay_guard, "verify_archive") as replay:
            report = subject.restore_browser_only(self.browser, dest)
            self.assertIs(report["historical_replay_verified"], False)
            self.assertNotIn("historical_replay", report)
            for key in ("online_availability_verified", "binary_redistribution_cleared",
                        "native_gcode_parity_established", "print_ready"):
                self.assertIs(report[key], False)
            self.assertIs(report["browser_members_restored_locally"], True)
            self.assertEqual({p.name: p.read_bytes() for p in dest.iterdir()}, members)
            replay.assert_not_called()
            with self.assertRaises(ValueError):
                subject.restore_browser_only(self.browser, dest)
            checkout = Path(self.tmp.name) / "checkout"
            checkout.mkdir()
            with patch.object(subject, "WORKSPACE_ROOT", checkout):
                with self.assertRaises(ValueError):
                    subject.restore_browser_only(self.browser, checkout / "public")
            refused = dest.with_name("refused")
            self.browser.write_bytes(raw[:-1] + bytes([raw[-1] ^ 1]))
            with self.assertRaises(ValueError):
                subject.restore_browser_only(self.browser, refused)
            self.assertFalse(refused.exists())

    def test_browser_only_is_explicit_and_does_not_claim_pair(self):
        base = ["verify", "--browser", str(self.browser), "--json-only"]
        with patch.object(subject, "verify_browser_only",
                          return_value={"historical_replay_verified": False}) as verify:
            for extra in ([], ["--browser-only", "--replay", str(self.replay)]):
                with patch("sys.argv", base + extra), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    subject.main()
            verify.assert_not_called()
            out = io.StringIO()
            with patch("sys.argv", base + ["--browser-only"]), contextlib.redirect_stdout(out):
                subject.main()
            self.assertEqual(json.loads(out.getvalue()), {"historical_replay_verified": False})
            verify.assert_called_once_with(self.browser)

    def test_extracted_browser_members_exact_and_read_only(self):
        directory = Path(self.tmp.name) / "members"
        directory.mkdir()
        members = {"slicer-mt.js": b"export {};", "slicer-mt.wasm": subject.replay_guard.WASM_HEADER}
        identities = {name: (len(data), hashlib.sha256(data).hexdigest())
                      for name, data in members.items()}
        for name, data in members.items():
            (directory / name).write_bytes(data)
        with patch.object(subject.browser_guard, "MEMBERS", identities):
            report = subject.verify_browser_members(directory)
            self.assertEqual(report["current_browser"]["members"],
                             {name: identity[1] for name, identity in identities.items()})
            for key in ("browser_archive_verified", "historical_replay_verified",
                        "online_availability_verified", "binary_redistribution_cleared",
                        "native_gcode_parity_established", "print_ready"):
                self.assertIs(report[key], False)
            self.assertNotIn("archive_sha256", report["current_browser"])
            self.assertEqual({p.name: p.read_bytes() for p in directory.iterdir()}, members)
            wasm = directory / "slicer-mt.wasm"
            wasm.write_bytes(b"x" * len(members[wasm.name]))
            with self.assertRaises(ValueError):
                subject.verify_browser_members(directory)
            wasm.write_bytes(members[wasm.name] + b"x")
            with self.assertRaises(ValueError):
                subject.verify_browser_members(directory)
            wasm.unlink()
            with self.assertRaises(OSError):
                subject.verify_browser_members(directory)
            target = Path(self.tmp.name) / "elsewhere.wasm"
            target.write_bytes(members[wasm.name])
            wasm.symlink_to(target)
            with self.assertRaises(ValueError):
                subject.verify_browser_members(directory)

    def test_extracted_browser_members_cli_is_separate(self):
        base = ["verify", "--browser-members-dir", self.tmp.name, "--json-only"]
        receipt = {"browser_archive_verified": False, "print_ready": False}
        with patch.object(subject, "verify_browser_members", return_value=receipt) as verify:
            for extra in (["--browser", str(self.browser)], ["--browser-only"],
                          ["--replay", str(self.replay)],
                          ["--restore-browser-to", str(self.browser)]):
                with patch("sys.argv", base + extra), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    subject.main()
            verify.assert_not_called()
            out = io.StringIO()
            with patch("sys.argv", base), contextlib.redirect_stdout(out):
                subject.main()
            self.assertEqual(json.loads(out.getvalue()), receipt)
            verify.assert_called_once_with(Path(self.tmp.name))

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
