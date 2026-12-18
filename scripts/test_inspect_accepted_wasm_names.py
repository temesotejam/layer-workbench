import unittest

from inspect_accepted_wasm_names import inspect_names, u32, WASM_HEADER


def leb(value):
    result = bytearray()
    while value >= 128:
        result.append((value & 127) | 128)
        value >>= 7
    return bytes(result + bytes([value]))


def string(value):
    raw = value.encode("utf-8")
    return leb(len(raw)) + raw


def section(kind, body):
    return bytes([kind]) + leb(len(body)) + body


def module(entries):
    body = leb(len(entries)) + b"".join(leb(i) + string(n) for i, n in entries)
    return WASM_HEADER + section(0, string("name") + section(1, body))


class NameWitnessTests(unittest.TestCase):
    def test_named_matches_and_nonmatches(self):
        report = inspect_names(module([(0, "luksan_plip"), (2, "_luksan_pvar__"),
                                      (3, "pnew.1"), (4, "not_pnew"),
                                      (129, "luksan_other"), (130, "pvariance")]))
        self.assertEqual(report["named_functions"], 6)
        self.assertEqual(report["luksan_prefix_matches"], 3)
        self.assertEqual(report["entry_point_matches"]["luksan_plip"], 1)
        self.assertEqual(report["restricted_name_matches"],
                         {"pbun": 0, "pnew": 1, "pvar": 1, "psen": 0})

    def test_absent_names_not_arbitrary_bytes(self):
        report = inspect_names(WASM_HEADER + section(0, string("other") + b"luksan_pvar"))
        self.assertFalse(report["name_section_present"])
        self.assertFalse(report["function_name_map_present"])
        self.assertEqual(report["named_functions"], 0)

    def test_empty_map_distinct_from_absent(self):
        self.assertTrue(inspect_names(module([]))["function_name_map_present"])
        self.assertFalse(inspect_names(WASM_HEADER + section(0, string("name")))["function_name_map_present"])

    def test_duplicate_and_truncated_rejected(self):
        valid = module([(0, "luksan_plis")])
        for bad in (valid[:-1], valid + valid[len(WASM_HEADER):],
                    module([(1, "a"), (1, "b")]), module([(2, "a"), (1, "b")]),
                    WASM_HEADER + section(0, string("name") + section(1, b"\x00\x00")),
                    WASM_HEADER + section(0, string("name") + section(1, b"\x01\x00\x01\xff")),
                    WASM_HEADER + section(0, string("name") + section(1, b"\x00") * 2)):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                inspect_names(bad)

    def test_long_name_bounded_by_section_not_arbitrary_limit(self):
        report = inspect_names(module([(0, "x" * 70000), (1, "luksan_plis")]))
        self.assertGreater(report["max_function_name_field_bytes"], 65536)
        self.assertEqual(report["entry_point_matches"]["luksan_plis"], 1)
        with self.assertRaises(ValueError):
            inspect_names(WASM_HEADER + section(0, string("name") +
                          section(1, b"\x01\x00" + leb(70000) + b"x")))

    def test_leb_bounds(self):
        self.assertEqual(u32(b"\xff\xff\xff\xff\x0f", 0, 5), (2**32 - 1, 5))
        for bad in (b"\x80", b"\xff\xff\xff\xff\x10", b"\x80" * 6):
            with self.assertRaises(ValueError):
                u32(bad, 0, len(bad))


if __name__ == "__main__":
    unittest.main()
