import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import compare_v250_candidate_names as subject

def sample():
    return {"named_functions": 10, "imported_functions": 2,
            "defined_functions": 10, "luksan_prefix_matches": 2,
            "imported_luksan_matches": 0, "defined_luksan_matches": 2,
            "restricted_name_matches": {"pbun": 1},
            "imported_restricted_name_matches": {"pbun": 0},
            "defined_restricted_name_matches": {"pbun": 1},
            "function_name_map_present": True}

class ComparisonTests(unittest.TestCase):
    def test_count_differences(self):
        a = sample()
        b = copy.deepcopy(a)
        b["defined_functions"] += 3
        b["named_functions"] += 2
        b["restricted_name_matches"]["pbun"] += 1
        b["defined_restricted_name_matches"]["pbun"] += 1
        d = subject.compare_reports(a, b)
        self.assertEqual(d["named_functions"], 2)
        self.assertEqual(d["defined_functions"], 3)
        self.assertEqual(d["restricted_name_matches"]["pbun"], 1)
        self.assertEqual(d["luksan_prefix_matches"], 0)
        self.assertEqual(a, sample())

    def test_inconsistent_counts_refused(self):
        for key in ("named_functions", "luksan_prefix_matches", "defined_luksan_matches"):
            b = sample()
            b[key] += 100
            with self.subTest(key=key), self.assertRaises(ValueError):
                subject.compare_reports(sample(), b)
        b = sample()
        b["restricted_name_matches"]["pbun"] += 1
        with self.assertRaises(ValueError):
            subject.compare_reports(sample(), b)

    def test_wrong_size_refused_before_parsing(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "wrong.zip"
            p.write_bytes(b"wrong")
            with patch.object(subject.replay, "verified_payloads") as parse:
                for current in (False, True):
                    with self.assertRaises(ValueError):
                        subject.inspect_archive(p, current=current)
                parse.assert_not_called()


def leb(n):
    out = bytearray()
    while n >= 128:
        out.append((n & 127) | 128)
        n >>= 7
    return bytes(out + bytes([n]))

def section(kind, payload):
    return bytes([kind]) + leb(len(payload)) + payload

def module(body=b"\x00\x0b", *, custom=b"", function_type=0):
    return (subject.replay.WASM_HEADER
            + section(1, b"\x01\x60\x00\x00")
            + section(3, b"\x01" + leb(function_type))
            + section(10, b"\x01" + leb(len(body)) + body)
            + custom)

class BinaryComparisonTests(unittest.TestCase):
    def test_identical(self):
        a = module()
        d = subject.compare_binary(a, a)
        self.assertTrue(d["whole_wasm_equal"])
        self.assertEqual(d["changed_sections"], {})
        self.assertEqual(d["body_payload_mismatch_count"], 0)

    def test_custom_only_and_repeated_custom(self):
        a = module(custom=section(0, b"\x04nameA") + section(0, b"\x04nameB"))
        b = module(custom=section(0, b"\x04nameA") + section(0, b"\x04nameC"))
        d = subject.compare_binary(a, b)
        self.assertEqual(list(d["changed_sections"]), ["custom:name:1"])
        self.assertEqual(d["body_payload_mismatch_count"], 0)

    def test_body_change_and_layout_guard(self):
        a = module()
        b = module(b"\x00\x01\x0b")
        d = subject.compare_binary(a, b)
        self.assertEqual(list(d["changed_sections"]), ["code"])
        self.assertEqual(d["body_payload_mismatch_count"], 1)
        self.assertEqual(d["first_mismatching_function_indices"], [0])
        d = subject.compare_binary(a, module(function_type=1))
        self.assertFalse(d["body_ordinals_comparable"])
        self.assertIsNone(d["body_payload_mismatch_count"])

    def test_malformed_and_duplicate_sections(self):
        for a in (b"bad", module() + b"\x00\x80", module() + section(1, b"\x00"),
                  module() + section(14, b"")):
            with self.subTest(a=a), self.assertRaises(ValueError):
                subject.binary_layout(a)

class SelectedBodyTests(unittest.TestCase):
    def named_module(self, body, symbol):
        raw = symbol.encode()
        name_map = b"\x01\x00" + leb(len(raw)) + raw
        custom = section(0, b"\x04name" + section(1, name_map))
        return module(body, custom=custom)

    def test_equal_length_changes_and_matching_name(self):
        a = self.named_module(b"\x00\x01\x01\x0b", "test_function")
        b = self.named_module(b"\x00\x00\x00\x0b", "test_function")
        evidence = subject.compare_binary(a, b)["selected_body_evidence"][0]
        self.assertEqual(evidence["bounded_name"], "test_function")
        self.assertEqual(evidence["same_length_byte_mismatch_count"], 2)
        self.assertEqual(evidence["first_differing_byte_offset"], 1)
        self.assertEqual(evidence["last_differing_byte_offset"], 2)

    def test_unequal_length_and_different_name(self):
        a = self.named_module(b"\x00\x0b", "a")
        b = self.named_module(b"\x00\x01\x0b", "b")
        e = subject.compare_binary(a, b)["selected_body_evidence"][0]
        self.assertFalse(e["same_metadata_name"])
        self.assertIsNone(e["bounded_name"])
        self.assertIsNone(e["same_length_byte_mismatch_count"])

    def test_long_name_is_hashed(self):
        a = self.named_module(b"\x00\x01\x0b", "x" * 161)
        b = self.named_module(b"\x00\x00\x0b", "x" * 161)
        e = subject.compare_binary(a, b)["selected_body_evidence"][0]
        self.assertTrue(e["same_metadata_name"])
        self.assertIsNone(e["bounded_name"])
        self.assertEqual(len(e["name_sha256"]), 64)

if __name__ == "__main__":
    unittest.main()
