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

if __name__ == "__main__":
    unittest.main()
