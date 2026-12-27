"""Offline regression of pinned profile fetch retry; no network or upstream data."""
import contextlib
import importlib.util
import io
import pathlib
import unittest
import urllib.error
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "fixture_fetcher", pathlib.Path(__file__).with_name("fetch-upstream-v250-fixture.py"))
fetcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetcher)


def error(code):
    return urllib.error.HTTPError(fetcher.ROOT, code, "synthetic", {}, io.BytesIO())


class FetchRetry(unittest.TestCase):
    def call(self, effects, expected_calls, delays, exception=None):
        with patch.object(fetcher.urllib.request, "urlopen", side_effect=effects) as get, \
             patch.object(fetcher.time, "sleep") as sleep, \
             contextlib.redirect_stdout(io.StringIO()):
            if exception:
                with self.assertRaises(exception):
                    fetcher.fetch("synthetic profile.json")
            else:
                self.assertEqual(fetcher.fetch("synthetic profile.json"), {"ok": True})
            self.assertEqual(get.call_count, expected_calls)
            self.assertEqual([c.args[0] for c in sleep.call_args_list], delays)
            for c in get.call_args_list:
                self.assertEqual(c.args[0].full_url, fetcher.ROOT + "synthetic%20profile.json")
                self.assertEqual(c.kwargs, {"timeout": 35})

    def test_503_recovers(self):
        self.call([error(503), io.BytesIO(b'{"ok": true}')], 2, [2])

    def test_429_and_502_recover(self):
        self.call([error(429), error(502), io.BytesIO(b'{"ok": true}')], 3, [2, 4])

    def test_exhaustion_fails(self):
        self.call([error(503), error(503), error(503)], 3, [2, 4], urllib.error.HTTPError)

    def test_404_not_retried(self):
        self.call([error(404)], 1, [], urllib.error.HTTPError)

    def test_invalid_json_not_retried(self):
        self.call([io.BytesIO(b'not json')], 1, [], ValueError)

    def test_oversize_not_retried(self):
        self.call([io.BytesIO(b' ' * 1_000_001)], 1, [], ValueError)


multi_spec = importlib.util.spec_from_file_location(
    "multi_fixture_fetcher", pathlib.Path(__file__).with_name("fetch-upstream-v250-multi-vendor-fixture.py"))
multi_fetcher = importlib.util.module_from_spec(multi_spec)
multi_spec.loader.exec_module(multi_fetcher)


class MultiVendorFetchRetry(unittest.TestCase):
    def call(self, effects, expected_calls, delays, exception=None):
        with patch.object(multi_fetcher, "urlopen", side_effect=effects) as get, \
             patch.object(multi_fetcher.time, "sleep") as sleep, \
             contextlib.redirect_stdout(io.StringIO()):
            if exception:
                with self.assertRaises(exception):
                    multi_fetcher.fetch("Snapmaker/synthetic profile.json")
            else:
                self.assertEqual(multi_fetcher.fetch("Snapmaker/synthetic profile.json"), {"ok": True})
            self.assertEqual(get.call_count, expected_calls)
            self.assertEqual([c.args[0] for c in sleep.call_args_list], delays)
            for c in get.call_args_list:
                self.assertEqual(c.args[0].full_url, multi_fetcher.ROOT + "Snapmaker/synthetic%20profile.json")
                self.assertEqual(c.kwargs, {"timeout": 35})

    def test_503_recovers(self):
        self.call([error(503), io.BytesIO(b'{"ok": true}')], 2, [2])

    def test_429_and_502_recover(self):
        self.call([error(429), error(502), io.BytesIO(b'{"ok": true}')], 3, [2, 4])

    def test_exhaustion_fails(self):
        self.call([error(503), error(503), error(503)], 3, [2, 4], urllib.error.HTTPError)

    def test_404_not_retried(self):
        self.call([error(404)], 1, [], urllib.error.HTTPError)

    def test_invalid_json_not_retried(self):
        self.call([io.BytesIO(b'not json')], 1, [], ValueError)

    def test_oversize_not_retried(self):
        self.call([io.BytesIO(b' ' * 1_000_001)], 1, [], ValueError)

    def test_unsafe_path_never_requested(self):
        with patch.object(multi_fetcher, "urlopen") as get:
            for path in ("../x", "/x", "a//b", "a/./b", "a/../b", "a\\b"):
                with self.subTest(path=path), self.assertRaises(ValueError):
                    multi_fetcher.fetch(path)
            get.assert_not_called()


if __name__ == "__main__":
    unittest.main()
