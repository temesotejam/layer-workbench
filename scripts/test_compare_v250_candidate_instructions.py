import unittest
import compare_v250_candidate_instructions as subject

class InstructionWitnessTests(unittest.TestCase):
    def test_operand_change(self):
        a = ["000010 func[7]:\n", " 000011: 41 01 | i32.const 1\n", " 000013: 1a | drop\n",
             " 000014: 0b | end\n", "000020 func[8]:\n"]
        b = [x.replace("41 01 | i32.const 1", "41 02 | i32.const 2") for x in a]
        x = subject.read_body_rows(a, 7, b"\x00\x41\x01\x1a\x0b")
        y = subject.read_body_rows(b, 7, b"\x00\x41\x02\x1a\x0b")
        d = subject.summarize(x,y)
        self.assertTrue(d["opcode_sequence_equal"])
        self.assertFalse(d["exact_instruction_multiset_equal"])
        self.assertEqual(d["unmatched_exact_instructions"], {"replay":1,"browser":1})

    def test_multiline_and_local(self):
        lines = ["000010 func[7]:\n", " 000011: 01 7f | local[0] type=i32\n",
                 " 000013: 44 00 00 00 00 | f64.const 0\n",
                 " 000018: 00 00 00 00 | \n", " 00001c: 1a | drop\n", " 00001d: 0b | end\n"]
        local, rows = subject.read_body_rows(lines, 7, b"\x01\x01\x7f\x44"+b"\x00"*8+b"\x1a\x0b")
        self.assertEqual(local, b"\x01\x01\x7f")
        self.assertEqual(rows[0], ("f64.const", b"\x44"+b"\x00"*8))

    def test_reorder(self):
        a = (b"\x00", [("nop",b"\x01"), ("drop",b"\x1a"), ("end",b"\x0b")])
        b = (a[0], [a[1][1], a[1][0], a[1][2]])
        d = subject.summarize(a,b)
        self.assertTrue(d["exact_instruction_multiset_equal"])
        self.assertFalse(d["opcode_sequence_equal"])

    def test_refuse_missing_wrong_bytes_and_offsets(self):
        for lines in ([], ["000010 func[7]:\n", " 000011: 01 | nop\n"],
                      ["000010 func[7]:\n", " 000012: 0b | end\n"]):
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                subject.read_body_rows(lines, 7, b"\x00\x0b")


    def test_delegate_resolves_after_popping_current_try(self):
        rows = [("try", b"\x06\x40"), ("block", b"\x02\x40"),
                ("try", b"\x06\x40"), ("call", b"\x10\x00"),
                ("delegate", b"\x18\x01"), ("end", b"\x0b"),
                ("catch_all", b"\x19"), ("end", b"\x0b"), ("end", b"\x0b")]
        outer, inner = subject.try_scopes(rows)
        self.assertEqual((inner["start"], inner["end"], inner["depth"]), (2, 4, 1))
        self.assertEqual((inner["target_kind"], inner["target_start"],
                          inner["target_phase"]), ("try", 0, "body"))
        self.assertEqual(inner["lexical_call_count"], 1)
        self.assertEqual(outer["closure"], "end")

    def test_delegate_function_and_catch_phase(self):
        rows = [("try", b"\x06\x40"), ("catch_all", b"\x19"),
                ("try", b"\x06\x40"), ("delegate", b"\x18\x00"),
                ("end", b"\x0b"), ("try", b"\x06\x40"),
                ("delegate", b"\x18\x00"), ("end", b"\x0b")]
        _, inner, last = subject.try_scopes(rows)
        self.assertEqual(inner["target_phase"], "catch_all")
        self.assertEqual((last["target_kind"], last["target_start"]), ("function", -1))

    def test_scope_boundary_change(self):
        a = [("try", b"\x06\x40"), ("nop", b"\x01"), ("delegate", b"\x18\x00"),
             ("end", b"\x0b")]
        b = [a[1], a[0], a[2], a[3]]
        d = subject.changed_try_witness(a, b, [("delete", 0, 1, 0, 0),
                                               ("insert", 2, 2, 1, 2)])
        self.assertEqual(d["replay"]["changed_boundary_scope_count"], 1)
        self.assertEqual(d["browser"]["first_changed_boundary_scopes"][0]["start"], 1)

    def test_refuse_malformed_scope(self):
        end = ("end", b"\x0b")
        for rows in ([("delegate", b"\x18\x00"), end],
                     [("try", b"\x06\x40"), ("delegate", b"\x18\x01"), end],
                     [("try", b"\x06\x40"), ("delegate", b"\x18\x00\x00"), end],
                     [("try", b"\x06\x40"), end],
                     [end, end], [("catch_all", b"\x19"), end]):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                subject.try_scopes(rows)


if __name__ == "__main__":
    unittest.main()
