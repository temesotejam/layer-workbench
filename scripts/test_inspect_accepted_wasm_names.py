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

    def test_source_groups_count_distinct_stems_and_unknowns(self):
        report = inspect_names(module([
            (0, "luksan_mxvmax__"), (1, "_luksan_mxvmax__.llvm.12"),
            (2, "luksan_pyfut1__"), (3, "luksan_plip"),
            (4, "luksan_mxvmax_extra"), (5, "other_luksan_pnet"),
            (6, "luksan_psen__"), (7, "luksan_pnet"),
        ]))
        self.assertEqual(report["source_group_name_matches"], {
            "mssubs.c": 2, "pssubs.c": 1, "plis.c": 0, "plip.c": 1, "pnet.c": 1})
        self.assertEqual(report["source_group_distinct_stems"], {
            "mssubs.c": 1, "pssubs.c": 1, "plis.c": 0, "plip.c": 1, "pnet.c": 1})
        self.assertEqual(report["unmapped_luksan_prefix_matches"], 2)
        self.assertEqual(report["luksan_prefix_matches"], 7)
        self.assertEqual(report["restricted_name_matches"]["psen"], 1)
        self.assertEqual(sum(report["source_group_name_matches"].values()) +
                         report["unmapped_luksan_prefix_matches"],
                         report["luksan_prefix_matches"])

    def test_source_group_inventory_is_disjoint(self):
        from inspect_accepted_wasm_names import SOURCE_GROUPS, SOURCE_BY_STEM
        self.assertEqual(sum(map(len, SOURCE_GROUPS.values())), 37)
        self.assertEqual(len(SOURCE_BY_STEM), 37)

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

    def test_function_layout_with_mixed_imports(self):
        imports = [
            string("env") + string("f") + b"\x00\x00",
            string("env") + string("memory") + b"\x02\x03\x01\x02",
            string("env") + string("table") + b"\x01\x70\x00\x01",
            string("env") + string("global") + b"\x03\x7f\x01",
            string("env") + string("tag") + b"\x04\x00\x00",
        ]
        prefix = (WASM_HEADER + section(2, leb(len(imports)) + b"".join(imports))
                  + section(3, b"\x01\x00")
                  + section(10, b"\x01\x02\x00\x0b"))
        names = module([(0, "luksan_mxvmax"), (1, "luksan_pyfut1")])[len(WASM_HEADER):]
        report = inspect_names(prefix + names, check_layout=True)
        self.assertEqual(report["imported_functions"], 1)
        self.assertEqual(report["defined_functions"], 1)
        self.assertEqual(report["imported_luksan_matches"], 1)
        self.assertEqual(report["defined_luksan_matches"], 1)
        with self.assertRaises(ValueError):
            inspect_names(prefix + module([(2, "luksan_pnet")])[len(WASM_HEADER):],
                          check_layout=True)

    def test_restricted_and_group_names_split_by_function_index_space(self):
        # One imported restricted name and four module-defined names.
        imports = string("env") + string("f") + b"\x00\x00"
        prefix = (WASM_HEADER + section(2, b"\x01" + imports)
                  + section(3, b"\x04" + b"\x00" * 4)
                  + section(10, b"\x04" + b"\x02\x00\x0b" * 4))
        names = module([(0, "_pnew.1"), (1, "luksan_pnew__"),
                        (2, "psen"), (3, "luksan_mxvmax"),
                        (4, "luksan_pyfut1")])[len(WASM_HEADER):]
        report = inspect_names(prefix + names, check_layout=True)
        self.assertEqual(report["imported_restricted_name_matches"],
                         {"pbun": 0, "pnew": 1, "pvar": 0, "psen": 0})
        self.assertEqual(report["defined_restricted_name_matches"],
                         {"pbun": 0, "pnew": 1, "pvar": 0, "psen": 1})
        self.assertEqual(report["defined_source_group_name_matches"]["mssubs.c"], 1)
        self.assertEqual(report["defined_source_group_name_matches"]["pssubs.c"], 1)
        self.assertEqual(sum(report["imported_source_group_name_matches"].values()), 0)
        for category in ("restricted_name_matches", "source_group_name_matches"):
            for key, total in report[category].items():
                self.assertEqual(total, report["imported_" + category][key] +
                                 report["defined_" + category][key])
        self.assertNotIn("defined_restricted_name_matches",
                         inspect_names(module([(0, "pnew")])))

    def test_invalid_function_layout(self):
        for payload in (
            section(3, b"\x01\x00"),
            section(10, b"\x01\x03\x00\x0b"),
            section(2, b"\x01" + string("env") + string("bad") + b"\xff"),
            section(3, b"\x00") * 2,
        ):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                inspect_names(WASM_HEADER + payload, check_layout=True)

    def test_leb_bounds(self):
        self.assertEqual(u32(b"\xff\xff\xff\xff\x0f", 0, 5), (2**32 - 1, 5))
        for bad in (b"\x80", b"\xff\xff\xff\xff\x10", b"\x80" * 6):
            with self.assertRaises(ValueError):
                u32(bad, 0, len(bad))


if __name__ == "__main__":
    unittest.main()
