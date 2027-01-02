#!/usr/bin/env python3
"""Offline regression checks for pinned fixture transport retries."""
import errno
import importlib.util
import io
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError

spec = importlib.util.spec_from_file_location(
    "fixture_fetch", Path(__file__).with_name("fetch-upstream-v250-fixture.py"))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


class FetchTests(unittest.TestCase):
    def test_reset_then_success(self):
        error = URLError(ConnectionResetError(errno.ECONNRESET, "reset"))
        with patch.object(fixture.urllib.request, "urlopen",
                          side_effect=[error, io.BytesIO(b'{"ok":true}')]) as request, \
             patch.object(fixture.time, "sleep") as sleep:
            self.assertEqual(fixture.fetch("Creality.json"), {"ok": True})
            self.assertEqual(request.call_count, 2)
            self.assertEqual(request.call_args_list[0], request.call_args_list[1])
            self.assertIn(fixture.COMMIT, request.call_args.args[0].full_url)
            sleep.assert_called_once_with(1)

    def test_retry_limit(self):
        with patch.object(fixture.urllib.request, "urlopen",
                          side_effect=TimeoutError("timeout")) as request, \
             patch.object(fixture.time, "sleep") as sleep:
            with self.assertRaises(TimeoutError):
                fixture.fetch("Creality.json")
            self.assertEqual(request.call_count, 3)
            self.assertEqual([c.args for c in sleep.call_args_list], [(1,), (2,)])

    def test_http_errors(self):
        for code in (404, 403, 429, 503):
            with self.subTest(code=code), \
                 patch.object(fixture.urllib.request, "urlopen",
                              side_effect=HTTPError("url", code, "error", None, None)) as request, \
                 patch.object(fixture.time, "sleep"):
                with self.assertRaises(HTTPError):
                    fixture.fetch("Creality.json")
                self.assertEqual(request.call_count, 3 if code == 503 else 1)

    def test_invalid_content_no_retry(self):
        for data in (b"not JSON", b"x" * 1_000_001):
            with self.subTest(size=len(data)), \
                 patch.object(fixture.urllib.request, "urlopen",
                              return_value=io.BytesIO(data)) as request, \
                 patch.object(fixture.time, "sleep") as sleep:
                with self.assertRaises(ValueError):
                    fixture.fetch("Creality.json")
                request.assert_called_once()
                sleep.assert_not_called()

    def test_certificate_failure_no_retry(self):
        import ssl
        error = URLError(ssl.SSLCertVerificationError(1, "bad certificate"))
        with patch.object(fixture.urllib.request, "urlopen", side_effect=error) as request, \
             patch.object(fixture.time, "sleep") as sleep:
            with self.assertRaises(URLError):
                fixture.fetch("Creality.json")
            request.assert_called_once()
            sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
