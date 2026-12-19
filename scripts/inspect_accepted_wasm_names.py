"""Inspect optional function names of the exact accepted WASM; not license clearance."""
import argparse
import hashlib
import json
from pathlib import Path
import re

from verify_accepted_wasm_archive import WASM_HEADER, LIMITS

ACCEPTED_WASM_SHA256 = "5dee955581fdbb4fefeebadc16a5728f6160d5662c0d2fbdf182103a2138aa1f"
MAX_NAMES = 1_000_000
# Named in NLopt v2.7.1 src/algs/luksan/COPYRIGHT. Names alone
# cannot establish identity, inclusion of inlined code, or permission.
RESTRICTED = ("pbun", "pnew", "pvar", "psen")
ENTRY_POINTS = ("luksan_plis", "luksan_plip", "luksan_pnet")
# Public declarations in NLopt v2.7.1 luksan.h, commit
# 09b3c2a6da71cabcb98d2c8facc6b83d2321ed71, corroborated by the five C files.
# Compare only normalized whole stems, not arbitrary substring matches.
SOURCE_GROUPS = {
    "mssubs.c": (
        "mxdcmd", "mxdrcb", "mxdrcf", "mxdrmm", "mxdrsu", "mxucop",
        "mxudir", "mxuneg", "mxuzer", "mxvcop", "mxvdif", "mxvneg",
        "mxvscl", "mxvset", "mxudot", "mxvdot", "mxvdir", "mxdcmu",
        "mxvlin", "mxdcmv", "mxvsav", "mxvine", "mxvmax",
    ),
    "pssubs.c": (
        "pcbs04", "ps1l01", "pulsp3", "pulvp3", "pyadc0", "pyfut1",
        "pyrmc0", "pytrcd", "pytrcg", "pytrcs", "pnint1",
    ),
    "plis.c": ("plis",),
    "plip.c": ("plip",),
    "pnet.c": ("pnet",),
}
SOURCE_BY_STEM = {"luksan_" + stem: group
                  for group, stems in SOURCE_GROUPS.items() for stem in stems}


def u32(data, pos, end):
    value = 0
    for i in range(5):
        if pos >= end:
            raise ValueError("Truncated u32")
        byte = data[pos]
        pos += 1
        if i == 4 and byte > 15:
            raise ValueError("u32 overflow")
        value |= (byte & 127) << (7 * i)
        if byte < 128:
            return value, pos
    raise ValueError("u32 overflow")


def name(data, pos, end):
    size, pos = u32(data, pos, end)
    # The complete module is already bounded. Large C++ template names are legal;
    # bound the name by its enclosing section, not an arbitrary per-name cap.
    if size > end - pos:
        raise ValueError("Name exceeds enclosing section")
    return data[pos:pos + size].decode("utf-8"), pos + size


def sections(data, pos, end):
    while pos < end:
        kind = data[pos]
        size, start = u32(data, pos + 1, end)
        if size > end - start:
            raise ValueError("Truncated section")
        pos = start + size
        yield kind, start, pos


def function_layout(data):
    """Read the historical wasm32 function index layout, not instructions."""
    imported = defined = bodies = 0
    seen = set()
    for kind, pos, end in sections(data, len(WASM_HEADER), len(data)):
        if kind not in (2, 3, 10):
            continue
        if kind in seen:
            raise ValueError("Duplicate function-layout section")
        seen.add(kind)
        count, pos = u32(data, pos, end)
        if count > MAX_NAMES or count > end - pos:
            raise ValueError("Invalid function-layout vector length")
        for _ in range(count):
            if kind == 2:
                _, pos = name(data, pos, end)
                _, pos = name(data, pos, end)
                if pos >= end:
                    raise ValueError("Missing import kind")
                tag = data[pos]
                pos += 1
                if tag == 0:
                    _, pos = u32(data, pos, end)
                    imported += 1
                elif tag in (1, 2):
                    if tag == 1:
                        if pos >= end or data[pos] not in (0x70, 0x6f):
                            raise ValueError("Unsupported table reference type")
                        pos += 1
                    flags, pos = u32(data, pos, end)
                    if flags not in ((0, 1) if tag == 1 else (0, 1, 3)):
                        raise ValueError("Unsupported wasm32 limits flags")
                    _, pos = u32(data, pos, end)
                    if flags & 1:
                        _, pos = u32(data, pos, end)
                elif tag == 3:
                    if (end - pos < 2 or data[pos] not in
                            (0x7f, 0x7e, 0x7d, 0x7c, 0x7b, 0x70, 0x6f)
                            or data[pos + 1] not in (0, 1)):
                        raise ValueError("Unsupported global import type")
                    pos += 2
                elif tag == 4:
                    if pos >= end or data[pos] != 0:
                        raise ValueError("Unsupported exception tag attribute")
                    _, pos = u32(data, pos + 1, end)
                else:
                    raise ValueError("Unsupported import kind")
            elif kind == 3:
                _, pos = u32(data, pos, end)
                defined += 1
            else:
                size, pos = u32(data, pos, end)
                if size < 2 or size > end - pos:
                    raise ValueError("Invalid code body size")
                pos += size
                bodies += 1
        if pos != end:
            raise ValueError("Trailing bytes in function-layout section")
    if defined != bodies or imported + defined > MAX_NAMES:
        raise ValueError("Inconsistent function/code counts")
    return imported, defined


def inspect_names(data, *, check_layout=False):
    """Parse name metadata only; never instantiate or scan arbitrary data strings."""
    if len(data) > LIMITS["slicer-mt.wasm"] or not data.startswith(WASM_HEADER):
        raise ValueError("Invalid WASM envelope")
    layout = function_layout(data) if check_layout else None
    report = {
        "name_section_present": False, "function_name_map_present": False,
        "named_functions": 0, "luksan_prefix_matches": 0,
        "max_function_name_field_bytes": 0,
        "entry_point_matches": dict.fromkeys(ENTRY_POINTS, 0),
        "restricted_name_matches": dict.fromkeys(RESTRICTED, 0),
        "source_group_name_matches": dict.fromkeys(SOURCE_GROUPS, 0),
        "source_group_distinct_stems": dict.fromkeys(SOURCE_GROUPS, 0),
        "unmapped_luksan_prefix_matches": 0,
    }
    if layout is not None:
        report.update(imported_functions=layout[0], defined_functions=layout[1],
                      imported_luksan_matches=0, defined_luksan_matches=0,
                      imported_restricted_name_matches=dict.fromkeys(RESTRICTED, 0),
                      defined_restricted_name_matches=dict.fromkeys(RESTRICTED, 0),
                      imported_source_group_name_matches=dict.fromkeys(SOURCE_GROUPS, 0),
                      defined_source_group_name_matches=dict.fromkeys(SOURCE_GROUPS, 0))
    seen_stems = set()
    for kind, start, end in sections(data, len(WASM_HEADER), len(data)):
        if kind != 0:
            continue
        section_name, start = name(data, start, end)
        if section_name != "name":
            continue
        if report["name_section_present"]:
            raise ValueError("Duplicate name section")
        report["name_section_present"] = True
        for subkind, pos, stop in sections(data, start, end):
            if subkind != 1:
                continue
            if report["function_name_map_present"]:
                raise ValueError("Duplicate function name map")
            report["function_name_map_present"] = True
            count, pos = u32(data, pos, stop)
            if count > MAX_NAMES or count > (stop - pos) // 2:
                raise ValueError("Invalid function name count")
            report["named_functions"] = count
            previous = -1
            for _ in range(count):
                index, pos = u32(data, pos, stop)
                if index <= previous:
                    raise ValueError("Unordered or duplicate function index")
                previous = index
                if layout is not None and index >= sum(layout):
                    raise ValueError("Function name index outside function space")
                before = pos
                symbol, pos = name(data, pos, stop)
                report["max_function_name_field_bytes"] = max(
                    report["max_function_name_field_bytes"], pos - before)
                # C names may have a leading underscore or trailing clone suffix.
                symbol = symbol.lstrip("_").lower()
                stem = symbol.split(".", 1)[0]
                origin = None if layout is None else (
                    "imported" if index < layout[0] else "defined")
                if stem.startswith("luksan_"):
                    report["luksan_prefix_matches"] += 1
                    if layout is not None:
                        report[origin + "_luksan_matches"] += 1
                    normalized = stem.rstrip("_")
                    group = SOURCE_BY_STEM.get(normalized)
                    if group is None:
                        report["unmapped_luksan_prefix_matches"] += 1
                    else:
                        report["source_group_name_matches"][group] += 1
                        if origin is not None:
                            report[origin + "_source_group_name_matches"][group] += 1
                        if normalized not in seen_stems:
                            seen_stems.add(normalized)
                            report["source_group_distinct_stems"][group] += 1
                for key in ENTRY_POINTS:
                    if stem.rstrip("_") == key:
                        report["entry_point_matches"][key] += 1
                for key in RESTRICTED:
                    if re.fullmatch(r"(?:luksan_)?" + key + r"_*", stem):
                        report["restricted_name_matches"][key] += 1
                        if origin is not None:
                            report[origin + "_restricted_name_matches"][key] += 1
            if pos != stop:
                raise ValueError("Trailing bytes in function name map")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wasm", type=Path)
    args = parser.parse_args()
    with args.wasm.open("rb") as source:
        data = source.read(LIMITS["slicer-mt.wasm"] + 1)
    if hashlib.sha256(data).hexdigest() != ACCEPTED_WASM_SHA256:
        parser.exit(1, "Refused: accepted WASM digest mismatch\n")
    report = inspect_names(data, check_layout=True)
    print(json.dumps(report, sort_keys=True))
    print("Diagnostic only: names may be absent, stripped, renamed, imported or inlined; "
          "zero matches do not prove absence. No redistribution clearance.")


if __name__ == "__main__":
    main()
