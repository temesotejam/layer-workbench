"""Read-only instruction witness for the two exact original candidate archives."""
import argparse
from collections import Counter
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import subprocess
import tempfile
import compare_v250_candidate_names as candidates

HEADER = re.compile(r"^([0-9a-f]+) func\[(\d+)\].*:\s*$")
ROW = re.compile(r"^\s*([0-9a-f]+):\s*((?:[0-9a-f]{2}\s+)+)\|\s*(.*?)\s*$")
MAX_BODY = 16384
MAX_ROWS = 16384

def read_body_rows(lines, index, body):
    """Check exact coverage of the selected body against objdump's byte columns."""
    if not 2 <= len(body) <= MAX_BODY:
        raise ValueError("Unsupported selected body size")
    _, prefix = candidates.names.u32(body, 0, len(body))
    origin = None
    cursor = prefix
    locals_end = prefix
    rows = []
    active = False
    found = False
    for line in lines:
        if not line.startswith(" "):
            h = HEADER.match(line)
            if h:
                active = int(h[2]) == index
                if active:
                    if found:
                        raise ValueError("Duplicate selected function")
                    found = True
                    origin = int(h[1], 16)
                continue
        if not active or not line.strip():
            continue
        m = ROW.match(line)
        if not m:
            raise ValueError("Unexpected selected disassembly row")
        raw = bytes.fromhex(m[2])
        if int(m[1], 16) != origin + cursor or body[cursor:cursor+len(raw)] != raw:
            raise ValueError("Disassembly byte coverage mismatch")
        cursor += len(raw)
        label = m[3]
        if label.startswith("local["):
            if rows:
                raise ValueError("Late local declaration")
            locals_end = cursor
        elif label:
            if len(rows) >= MAX_ROWS:
                raise ValueError("Too many instructions")
            rows.append((label.split()[0], raw))
        elif rows:
            op, previous = rows[-1]
            rows[-1] = (op, previous + raw)
        else:
            raise ValueError("Orphan continuation")
    if not found or cursor != len(body) or not rows or rows[-1] != ("end", b"\x0b"):
        raise ValueError("Incomplete selected disassembly")
    return body[:locals_end], rows

def summarize(a, b):
    al, ar = a
    bl, br = b
    ao, bo = [x[0] for x in ar], [x[0] for x in br]
    ac, bc = Counter(ar), Counter(br)
    spans = [x for x in SequenceMatcher(None, ar, br, autojunk=False).get_opcodes()
             if x[0] != "equal"]
    return {"local_declarations_equal": al == bl,
            "instruction_count": {"replay": len(ar), "browser": len(br)},
            "opcode_sequence_equal": ao == bo,
            "opcode_multiset_equal": Counter(ao) == Counter(bo),
            "exact_instruction_multiset_equal": ac == bc,
            "unmatched_exact_instructions": {"replay": sum((ac-bc).values()),
                                              "browser": sum((bc-ac).values())},
            "changed_span_count": len(spans),
            "first_changed_instruction_spans": [
                {"kind": k, "replay": [i,j], "browser": [p,q],
                 "replay_opcodes": ao[i:j][:24], "browser_opcodes": bo[p:q][:24]}
                for k,i,j,p,q in spans[:12]]}

def disassemble(wasm, index, body):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "candidate.wasm"
        path.write_bytes(wasm)
        with subprocess.Popen(["wasm-objdump", "-d", str(path)], stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, text=True,
                              encoding="utf-8", errors="strict") as proc:
            try:
                result = read_body_rows(proc.stdout, index, body)
            except BaseException:
                proc.kill()
                raise
            if proc.wait() != 0:
                raise ValueError("WABT disassembly failed")
            return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay_zip", type=Path)
    parser.add_argument("browser_zip", type=Path)
    args = parser.parse_args()
    _, old = candidates.inspect_archive(args.replay_zip, current=False, include_binary=True)
    _, new = candidates.inspect_archive(args.browser_zip, current=True, include_binary=True)
    comparison = candidates.compare_binary(old, new)
    if (not comparison["body_ordinals_comparable"]
            or list(comparison["changed_sections"]) != ["code"]
            or comparison["body_payload_mismatch_count"] != 1):
        raise ValueError("Expected sole changed body in pinned archives")
    index = comparison["first_mismatching_function_indices"][0]
    imports, _ = candidates.names.function_layout(old)
    a, _ = candidates.selected_body_evidence(old, [index], imports)
    b, _ = candidates.selected_body_evidence(new, [index], imports)
    version = subprocess.check_output(["wasm-objdump", "--version"], text=True).strip()
    result = summarize(disassemble(old, index, a[index]), disassemble(new, index, b[index]))
    print("Instruction witness: " + json.dumps({"decoder": version, "function_index": index,
                                                **result}, sort_keys=True))
    print("Diagnostic only: instruction evidence is not semantic or license clearance.")

if __name__ == "__main__":
    main()
