"""Compare a pinned numeric WASM cube witness with native tagged planar G1 paths.

Diagnostic only: no coordinates or G-code are emitted, no firmware/print claim.
Native parser only exposes exact-planar G1 strokes; browser accepts small dZ.
"""
import argparse
from collections import Counter
from decimal import Decimal, ROUND_FLOOR
import hashlib
import json
from pathlib import Path
import re
import unittest

from compare_gcode import canonical, gcode_feature_context, extrusion_move_metrics
from diagnose_live_cube_pair import CUBE_SHA256

ROLES = ("outer wall", "inner wall", "internal solid infill", "internal bridge",
         "bridge", "top surface", "bottom surface", "sparse infill")
KEYS = ("ordered_directed_sha256", "unordered_directed_sha256",
        "unordered_undirected_sha256")
EMPTY = hashlib.sha256(b"").hexdigest()
GRIDS = ((10, 0), (10, 5), (100, 0), (100, 50))
COARSE_ENCODING = ("First round XY to integer micrometres u=floor(mm*1000+0.5), "
                   "then bin=floor((u+phase_um)/grid_um+0.5). Same ASCII endpoint tokens, "
                   "sorting and hashing as exact witness.")
ENCODING = ("Round XY to integer micrometres (floor(x*1000+0.5)); "
            "x,y>x,y ASCII tokens; LF separator, no trailing LF; ASCII lexical "
            "sort for unordered forms and endpoint reversal.")
FILTER = "Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; selected roles only."


def digest(tokens):
    return hashlib.sha256("\n".join(tokens).encode("ascii")).hexdigest()


def fingerprint(strokes):
    directed = [">".join(p) for p in strokes]
    return dict(zip(("strokes", *KEYS), (
        len(strokes), digest(directed), digest(sorted(directed)),
        digest(sorted(">".join(sorted(p)) for p in strokes)))))


def um(value):
    assert value.is_finite() and abs(value) <= 10000
    # Decimal floor(x+0.5), not Python's ties-to-even round.
    return int((value * 1000 + Decimal("0.5")).to_integral_value(rounding=ROUND_FLOOR))


def bin_point(point, grid, phase):
    # Already-rounded integer micrometres; floor division handles negatives.
    return ",".join(str((2*(int(u)+phase)+grid)//(2*grid)) for u in point.split(","))


def coarse_fingerprint(strokes, grid, phase):
    return fingerprint([tuple(bin_point(p, grid, phase) for p in stroke)
                        for stroke in strokes])


class RoleCensus:
    def __init__(self):
        self.grid = {200*i: {r: [] for r in ROLES} for i in range(1, 101)}
        self.moves = 0
        self.short = 0

    def add(self, z, start, end, feature=None):
        if feature not in ROLES:
            return
        dx, dy = end["X"]-start["X"], end["Y"]-start["Y"]
        if dx*dx+dy*dy < Decimal("0.000001"):
            self.short += 1
            return
        height = um(z)
        assert height in self.grid and abs(z-Decimal(height)/1000) <= Decimal("0.0005")
        self.moves += 1
        assert self.moves <= 100000, "Cube stroke budget exceeded"
        self.grid[height][feature].append(tuple(
            f"{um(p['X'])},{um(p['Y'])}" for p in (start, end)))

    def result(self, grid=1, phase=0):
        assert (grid, phase) == (1, 0) or (grid, phase) in GRIDS
        return [{"z_um": z, "roles": {r: coarse_fingerprint(s, grid, phase)
                                      for r, s in by_role.items()}}
                for z, by_role in self.grid.items()]


def validate(grid):
    assert len(grid) == 100
    for i, layer in enumerate(grid, 1):
        assert layer["z_um"] == 200*i and set(layer["roles"]) == set(ROLES)
        for m in layer["roles"].values():
            assert set(m) == {"strokes", *KEYS}
            assert type(m["strokes"]) is int and 0 <= m["strokes"] <= 100000
            for k in KEYS:
                assert re.fullmatch(r"[0-9a-f]{64}", m[k])
                assert (m[k] == EMPTY) == (m["strokes"] == 0)
        assert layer["roles"]["outer wall"]["strokes"] > 0
    assert sum(m["strokes"] for l in grid for m in l["roles"].values()) <= 100000


def classify(a, b):
    if not a["strokes"] and not b["strokes"]:
        return "both_empty"
    if not a["strokes"]:
        return "wasm_only"
    if not b["strokes"]:
        return "native_only"
    if a["strokes"] != b["strokes"]:
        return "count_difference"
    if a[KEYS[2]] != b[KEYS[2]]:
        return "coordinate_or_segmentation_difference"
    if a[KEYS[1]] != b[KEYS[1]]:
        return "direction_difference"
    if a[KEYS[0]] != b[KEYS[0]]:
        return "order_difference"
    return "ordered_match"


def compare_resolution(census, exact, coarse, rows):
    assert (coarse["schema"], coarse["version"], coarse["api"]) == (1, "2.5.0", "0.7.0")
    assert coarse["native_desktop_parity"] is False and coarse["printer_ready"] is False
    assert coarse["source_stl_sha256"] == exact["source_stl_sha256"]
    assert coarse["roles"] == list(ROLES) and coarse["filter"] == FILTER
    assert coarse["encoding"] == COARSE_ENCODING
    assert coarse["fixed_process"] == {**exact["fixed_process"], "precise_outer_wall": "0"}
    assert coarse["explicit_init"] == exact["explicit_init"]
    case = exact["cases"]["0"]
    assert coarse["decoded_gcode_utf8_sha256"] == case["decoded_gcode_utf8_sha256"]["restricted"]
    assert [(g["grid_um"], g["phase_um"]) for g in coarse["grids"]] == list(GRIDS)
    out = []
    for item in coarse["grids"]:
        grid, phase = item["grid_um"], item["phase_um"]
        validate(item["layers"])
        native = census.result(grid, phase)
        validate(native)
        pairs = []
        for a, b, e in zip(native, item["layers"], case["restricted"]):
            assert a["z_um"] == b["z_um"] == e["z_um"]
            for role in ROLES:
                x, y = a["roles"][role], b["roles"][role]
                assert y["strokes"] == e["roles"][role]["strokes"]
                row = rows[len(pairs)]
                assert (row["z_um"], row["role"]) == (a["z_um"], role)
                assert x["strokes"] == row["native_strokes"] and y["strokes"] == row["wasm_strokes"]
                label = classify(x, y)
                if row["classification"] == "ordered_match":
                    assert label == "ordered_match", "Coarse encoding contradicted exact match"
                pairs.append({"z_um": a["z_um"], "role": role,
                              "exact": row["classification"], "coarse": label})
        assert len(pairs) == 800
        out.append({"grid_um": grid, "phase_um": phase,
                    "totals": dict(Counter(p["coarse"] for p in pairs)),
                    "by_role": {r: dict(Counter(p["coarse"] for p in pairs if p["role"] == r))
                                for r in ROLES},
                    "exact_coordinate_differences_reclassified": dict(Counter(
                        p["coarse"] for p in pairs if p["exact"] == "coordinate_or_segmentation_difference")),
                    "rows": pairs})
    return out


def compare(root, witness, resolution=None):
    assert 1024 <= witness.stat().st_size <= 8_000_000
    w = json.loads(witness.read_text())
    assert (w["schema"], w["version"], w["api"]) == (1, "2.5.0", "0.7.0")
    assert w["native_desktop_parity"] is False and w["printer_ready"] is False
    assert w["source_stl_sha256"] == CUBE_SHA256
    assert hashlib.sha256((root/"parity-cube.stl").read_bytes()).hexdigest() == CUBE_SHA256
    assert w["roles"] == list(ROLES) and w["coordinate_encoding"] == ENCODING and w["filter"] == FILTER
    assert set(w["cases"]) == {"0", "1"}
    assert w["explicit_init"]["filament_flow_ratio"] == ["0.98"]
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["precise_outer_wall"] == "0"
    def norm(k, v):
        if k == "enable_arc_fitting" and v in ("0", "disabled"):
            return "disabled"
        if k == "sparse_infill_density":
            return Decimal(str(v).removesuffix("%"))
        try:
            return Decimal(str(v))
        except Exception:
            return str(v)
    settings = {**w["fixed_process"], "precise_outer_wall": "0"}
    matches = [k for k,v in settings.items() if k in process and norm(k,v)==norm(k,process[k])]
    different = [k for k in settings if k not in matches]
    for k in ("precise_outer_wall", "wall_generator", "wall_sequence", "bridge_flow"):
        assert k in matches
    case = w["cases"]["0"]
    for grid in (case["raw"], case["restricted"]):
        validate(grid)
    assert case["raw"] == case["restricted"]
    for h in case["decoded_gcode_utf8_sha256"].values():
        assert re.fullmatch(r"[a-f0-9]{64}", h)
    native = root/"native-parity-cube-gcode/plate_1.gcode"
    assert 1024 <= native.stat().st_size <= 20_000_000
    census = RoleCensus()
    stats = {}
    m = extrusion_move_metrics(canonical(native), gcode_feature_context(native),
                               feature_z_stats=stats, stroke_census=census)
    assert m[0] >= 100 and m[4] is not None
    assert census.moves + census.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
    n = census.result()
    validate(n)
    rows = []
    for a, b in zip(n, case["restricted"]):
        assert a["z_um"] == b["z_um"]
        for role in ROLES:
            x,y = a["roles"][role], b["roles"][role]
            rows.append({"z_um": a["z_um"], "role": role, "native_strokes": x["strokes"],
                         "wasm_strokes": y["strokes"], "classification": classify(x,y)})
    assert len(rows) == 800
    coarse = None
    if resolution is not None:
        assert 1024 <= resolution.stat().st_size <= 8_000_000
        coarse = compare_resolution(census, w, json.loads(resolution.read_text()), rows)
    return {"status": "DIAGNOSTIC_ONLY", "parity_pass": False, "printer_ready": False,
            "browser_run": 49350515013 if coarse is not None else 49324675513,
            "browser_artifact": 16792060990 if coarse is not None else 16775486067,
            "coarse_grids": coarse,
            "coarse_limits": "Grid agreement is diagnostic only, not a metric tolerance; phase-dependent bin boundaries and collapsed endpoints can hide differences.",
            "source_stl_sha256": CUBE_SHA256,
            "native_gcode_sha256": hashlib.sha256(native.read_bytes()).hexdigest(),
            "wasm_decoded_utf8_sha256": case["decoded_gcode_utf8_sha256"]["restricted"],
            "matching_explicit_process_keys": matches, "different_or_missing_process_keys": different,
            "native_excluded_short_strokes": census.short,
            "native_nonplanar_deposition_moves_all_roles": m[5],
            "totals": dict(Counter(r["classification"] for r in rows)),
            "by_role": {role: dict(Counter(r["classification"] for r in rows if r["role"]==role))
                        for role in ROLES},
            "limits": "Native exact-planar G1 versus browser dZ tolerance; binary64/decimal quantization may differ at ties; separate profiles and input containers; no speed, E, travel, cross-role order or print parity.",
            "rows": rows}


class TestFingerprints(unittest.TestCase):
    def test_order_direction_multiplicity(self):
        a=("0,0","1000,0")
        b=("0,1","1000,1")
        base=fingerprint([a,b])
        self.assertEqual(classify(base,fingerprint([a,b])), "ordered_match")
        self.assertEqual(classify(base,fingerprint([b,a])), "order_difference")
        self.assertEqual(classify(base,fingerprint([a[::-1],b])), "direction_difference")
        self.assertEqual(classify(base,fingerprint([a,a])), "coordinate_or_segmentation_difference")
        self.assertEqual(classify(base,fingerprint([a])), "count_difference")
        self.assertEqual(classify(fingerprint([]),base), "wasm_only")
        self.assertEqual(classify(base,fingerprint([])), "native_only")
        self.assertEqual(classify(fingerprint([]),fingerprint([])), "both_empty")

    def test_encoding(self):
        self.assertEqual(um(Decimal("-1.2345")), -1234)
        self.assertEqual(um(Decimal("1.2345")), 1235)
        self.assertEqual(fingerprint([("0,0","1000,0")])[KEYS[0]],
                         hashlib.sha256(b"0,0>1000,0").hexdigest())

    def test_coarse_grids(self):
        a = ("1004,-1005", "2001,3001")
        b = ("1005,-1005", "2001,3001")
        self.assertEqual(bin_point("-1005,-1006", 10, 0), "-100,-101")
        self.assertEqual(bin_point("1004,1005", 10, 0), "100,101")
        self.assertNotEqual(coarse_fingerprint([a], 10, 0), coarse_fingerprint([b], 10, 0))
        self.assertEqual(coarse_fingerprint([a], 10, 5), coarse_fingerprint([b], 10, 5))
        for g, p in GRIDS:
            self.assertEqual(coarse_fingerprint([], g, p), fingerprint([]))
            self.assertEqual(coarse_fingerprint([a,a], g, p)["strokes"], 2)
            self.assertNotEqual(coarse_fingerprint([a], g, p)[KEYS[0]],
                                coarse_fingerprint([a[::-1]], g, p)[KEYS[0]])
        self.assertEqual(coarse_fingerprint([a], 1, 0), fingerprint([a]))

    def test_filter(self):
        c=RoleCensus()
        p=lambda x: {"X":Decimal(x),"Y":Decimal(0)}
        c.add(Decimal(".2"),p("0"),p(".0009"),ROLES[0])
        c.add(Decimal(".2"),p("0"),p(".001"),ROLES[0])
        c.add(Decimal(".2"),p("0"),p("1"),"skirt")
        self.assertEqual((c.moves,c.short),(1,1))
        self.assertEqual(c.result()[0]["roles"][ROLES[0]]["strokes"],1)
        with self.assertRaises(AssertionError):
            c.add(Decimal(".21"),p("0"),p("1"),ROLES[0])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path)
    parser.add_argument("--witness", type=Path)
    parser.add_argument("--resolution", type=Path)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        result = unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(TestFingerprints))
        raise SystemExit(not result.wasSuccessful())
    if not args.root or not args.witness:
        parser.error("--root and --witness required")
    print(json.dumps(compare(args.root,args.witness,args.resolution), indent=2, allow_nan=False))
