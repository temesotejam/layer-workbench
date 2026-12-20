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

if __name__ == "__main__":
    unittest.main()
