#!/usr/bin/env python3
"""Offline regression for the pinned upstream fixture HTTP failure policy."""
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location(
    "fixture_fetcher", Path(__file__).with_name("fetch-upstream-v250-fixture.py")
)
fetcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetcher)


def http_error(code):
    return HTTPError(fetcher.ROOT + "Creality.json", code, "test", {}, io.BytesIO())


class FixtureFetchTests(unittest.TestCase):
    def test_transient_then_success_same_pin(self):
        with patch.object(fetcher.urllib.request, "urlopen",
                          side_effect=[http_error(503), http_error(502),
                                       io.BytesIO(b'{"name":"test"}')]) as opener, \
                patch.object(fetcher.time, "sleep") as sleep:
            self.assertEqual(fetcher.fetch("Creality.json"), {"name": "test"})
        self.assertEqual(opener.call_count, 3)
        self.assertTrue(all(c.args[0].full_url == fetcher.ROOT + "Creality.json"
                            and c.kwargs == {"timeout": 35}
                            for c in opener.call_args_list))
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [2, 4])

    def test_exhausted_transient_fails(self):
        with patch.object(fetcher.urllib.request, "urlopen",
                          side_effect=[http_error(504), http_error(503),
                                       http_error(503)]) as opener, \
                patch.object(fetcher.time, "sleep") as sleep:
            with self.assertRaises(HTTPError) as caught:
                fetcher.fetch("Creality.json")
        self.assertEqual(caught.exception.code, 503)
        self.assertEqual(opener.call_count, 3)
        self.assertEqual(sleep.call_count, 2)

    def test_permanent_http_fails_without_retry(self):
        for status in (403, 404, 429):
            with self.subTest(status=status), \
                    patch.object(fetcher.urllib.request, "urlopen",
                                 side_effect=http_error(status)) as opener, \
                    patch.object(fetcher.time, "sleep") as sleep:
                with self.assertRaises(HTTPError):
                    fetcher.fetch("Creality.json")
                opener.assert_called_once()
                sleep.assert_not_called()

    def test_invalid_json_and_oversize_not_retried(self):
        for payload, error in ((b'{', json.JSONDecodeError),
                               (b'x' * 1_000_001, ValueError)):
            with self.subTest(error=error), \
                    patch.object(fetcher.urllib.request, "urlopen",
                                 return_value=io.BytesIO(payload)) as opener, \
                    patch.object(fetcher.time, "sleep") as sleep:
                with self.assertRaises(error):
                    fetcher.fetch("Creality.json")
                opener.assert_called_once()
                sleep.assert_not_called()

    def test_duplicate_json_keys_fail_without_retry(self):
        for payload in (b'{"name":"A","name":"B"}',
                        b'{"items":[{"speed":1,"speed":2}]}',
                        b'{"name":"A","n\\u0061me":"B"}'):
            with self.subTest(payload=payload), \
                    patch.object(fetcher.urllib.request, "urlopen",
                                 return_value=io.BytesIO(payload)) as opener, \
                    patch.object(fetcher.time, "sleep") as sleep:
                with self.assertRaisesRegex(ValueError, "Duplicate key"):
                    fetcher.fetch("Creality.json")
                opener.assert_called_once()
                sleep.assert_not_called()

    def test_non_json_constants_fail_without_retry(self):
        for constant in (b'NaN', b'Infinity', b'-Infinity'):
            with self.subTest(constant=constant), \
                    patch.object(fetcher.urllib.request, "urlopen",
                                 return_value=io.BytesIO(b'{"values":[' + constant + b']}')) as opener, \
                    patch.object(fetcher.time, "sleep") as sleep:
                with self.assertRaisesRegex(ValueError, "Non-JSON numeric constant"):
                    fetcher.fetch("Creality.json")
                opener.assert_called_once()
                sleep.assert_not_called()

    def test_numeric_overflow_fails_without_retry(self):
        for number in (b'1e400', b'-1E400', b'9.99e308'):
            with self.subTest(number=number), \
                    patch.object(fetcher.urllib.request, "urlopen",
                                 return_value=io.BytesIO(b'{"nested":[{"speed":' + number + b'}]}')) as opener, \
                    patch.object(fetcher.time, "sleep") as sleep:
                with self.assertRaisesRegex(ValueError, "Non-finite numeric value"):
                    fetcher.fetch("Creality.json")
                opener.assert_called_once()
                sleep.assert_not_called()

    def test_finite_exponents_and_numeric_strings_remain_unchanged(self):
        payload = b'{"values":[1e-12,-2.5e3,1.7976931348623157e308,"1e400",0]}'
        with patch.object(fetcher.urllib.request, "urlopen",
                          return_value=io.BytesIO(payload)):
            parsed = fetcher.fetch("Creality.json")
        self.assertEqual(parsed, json.loads(payload))
        self.assertEqual(json.loads(json.dumps(parsed, allow_nan=False)), parsed)

    def test_valid_nested_json_retains_values_and_object_scope(self):
        payload = b'{"items":[{"speed":"NaN","values":[0,1.5]},{"speed":null}]}'
        with patch.object(fetcher.urllib.request, "urlopen",
                          return_value=io.BytesIO(payload)):
            self.assertEqual(fetcher.fetch("Creality.json"), json.loads(payload))

    def test_unsafe_path_never_requests(self):
        with patch.object(fetcher.urllib.request, "urlopen") as opener:
            with self.assertRaises(ValueError):
                fetcher.fetch("../Creality.json")
            opener.assert_not_called()



class FixtureIndexTests(unittest.TestCase):
    def test_exact_chain_preserves_source_order_and_records(self):
        records = [{"name": "B", "sub_path": "filament/B.json", "extra": 1},
                   {"name": "Unrelated", "sub_path": "filament/U.json"},
                   {"name": "A", "sub_path": "filament/base/A.json"}]
        self.assertEqual(fetcher.select_chain({"filament_list": records},
                                              "filament_list", ["A", "B"]),
                         [records[0], records[2]])

    def test_duplicate_name_cannot_mask_missing_name(self):
        records = [{"name": "A", "sub_path": "machine/A.json"},
                   {"name": "A", "sub_path": "machine/B.json"}]
        with self.assertRaises(ValueError):
            fetcher.select_chain({"machine_list": records},
                                 "machine_list", ["A", "B"])

    def test_missing_name_and_duplicate_path(self):
        a = {"name": "A", "sub_path": "process/A.json"}
        for records in ([a], [a, {"name": "B", "sub_path": a["sub_path"]}]):
            with self.subTest(records=records), self.assertRaises(ValueError):
                fetcher.select_chain({"process_list": records},
                                     "process_list", ["A", "B"])

    def test_reject_wrong_domain_and_unsafe_paths(self):
        for relative in ("machine/A.json", "filament/../A.json",
                         "filament/./A.json", "filament//A.json",
                         "filament/A.txt", "filament/A\\B.json",
                         "filament/A\n.json", None):
            with self.subTest(relative=relative), self.assertRaises(ValueError):
                fetcher.select_chain({"filament_list": [
                    {"name": "A", "sub_path": relative}]},
                    "filament_list", ["A"])


class FixtureRecordTests(unittest.TestCase):
    def setUp(self):
        self.entries = [{"name": "B", "sub_path": "machine/B.json"},
                        {"name": "A", "sub_path": "machine/A.json"}]
        self.root = {"name": "A", "type": "machine", "extra": ["unchanged"]}
        self.leaf = {"name": "B", "type": "machine", "inherits": "A"}

    def load(self):
        return fetcher.fetch_chain_records("Creality", "machine_list",
                                           ["A", "B"], self.entries)

    def test_exact_record_identity_and_parent_chain(self):
        for root in (self.root, {**self.root, "inherits": ""}):
            with self.subTest(root=root), patch.object(
                    fetcher, "fetch", side_effect=[self.leaf, root]) as fetch:
                result = self.load()
                self.assertEqual(list(result), ["machine/B.json", "machine/A.json"])
                self.assertIs(result["machine/B.json"], self.leaf)
                self.assertIs(result["machine/A.json"], root)
                self.assertEqual([call.args[0] for call in fetch.call_args_list],
                                 ["Creality/machine/B.json", "Creality/machine/A.json"])

    def test_reject_nonobject_wrong_identity_or_domain(self):
        for leaf in ([], None, {**self.leaf, "name": "C"},
                     {**self.leaf, "type": "filament"}):
            with self.subTest(leaf=leaf), patch.object(
                    fetcher, "fetch", side_effect=[leaf, self.root]) as fetch:
                with self.assertRaisesRegex(ValueError, "name/type mismatch"):
                    self.load()
                fetch.assert_called_once()

    def test_reject_missing_wrong_or_nonstr_parent(self):
        for parent in (None, "", "B", "C", ["A"], 0):
            with self.subTest(parent=parent), patch.object(
                    fetcher, "fetch", side_effect=[{**self.leaf, "inherits": parent}, self.root]):
                with self.assertRaisesRegex(ValueError, "inheritance mismatch"):
                    self.load()

    def test_reject_unexpected_root_parent(self):
        for parent in ("A", "B", [], False):
            with self.subTest(parent=parent), patch.object(
                    fetcher, "fetch", side_effect=[self.leaf, {**self.root, "inherits": parent}]):
                with self.assertRaisesRegex(ValueError, "inheritance mismatch"):
                    self.load()


if __name__ == "__main__":
    unittest.main()
