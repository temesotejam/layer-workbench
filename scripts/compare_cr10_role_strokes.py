"""Compare a pinned numeric WASM cube witness with native tagged planar G1 paths.

Diagnostic only: no coordinates or G-code are emitted, no firmware/print claim.
Native parser only exposes exact-planar G1 strokes; browser accepts small dZ.
"""
import argparse
from collections import Counter
from decimal import Decimal, ROUND_FLOOR
import hashlib
import json
import math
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
SHAPE_TRANSFORMS = {
    "identity": (1, 0, 0, 1), "rotate90": (0, -1, 1, 0),
    "rotate180": (-1, 0, 0, -1), "rotate270": (0, 1, -1, 0),
    "reflectX": (-1, 0, 0, 1), "reflectY": (1, 0, 0, -1),
    "swapXY": (0, 1, 1, 0), "negSwapXY": (0, -1, -1, 0),
}
SHAPE_ENCODING = ("Round XY to integer micrometres; transform signed XY permutation; "
                  "subtract per-stratum minimum X and Y; ASCII x,y>x,y tokens, "
                  "endpoint and stroke lexical sorting; LF SHA-256. Vector tokens use "
                  "canonical undirected integer dx,dy; squared lengths use integer decimal "
                  "tokens. Both sorted with duplicates.")
LENGTH_KEY = "length_squared_multiset_sha256"
VECTOR_KEY = "undirected_vector_multiset_sha256"
NORMAL_KEY = "normalized_undirected_sha256"
FILTER = "Tagged G1 positive E; XY >= 0.001 mm; abs(delta Z) <= 0.0005 mm; selected roles only."


def digest(tokens):
    return hashlib.sha256("\n".join(tokens).encode("ascii")).hexdigest()


def fingerprint(strokes):
    directed = [">".join(p) for p in strokes]
    return dict(zip(("strokes", *KEYS), (
        len(strokes), digest(directed), digest(sorted(directed)),
        digest(sorted(">".join(sorted(p)) for p in strokes)))))


def coverage_fingerprint(strokes):
    """Match JS signed endpoint events, preserving line multiplicity."""
    lines, points = {}, Counter()
    length = 0.0
    for start, end in strokes:
        x1,y1 = map(int,start.split(","))
        x2,y2 = map(int,end.split(","))
        dx,dy = x2-x1,y2-y1
        length += math.hypot(dx,dy)
        if dx == dy == 0:
            points[start] += 1
            continue
        g = math.gcd(abs(dx),abs(dy))
        dx,dy = dx//g,dy//g
        if dx < 0 or (dx == 0 and dy < 0):
            dx,dy = -dx,-dy
        offset = dx*y1-dy*x1
        t1,t2 = dx*x1+dy*y1,dx*x2+dy*y2
        assert all(abs(n) <= 2**53-1 for n in (offset,t1,t2))
        events = lines.setdefault(f"{dx},{dy},{offset}",Counter())
        events[min(t1,t2)] += 1
        events[max(t1,t2)] -= 1
    tokens = []
    for key,events in lines.items():
        multiplicity = 0
        for t,delta in sorted(events.items()):
            if delta:
                multiplicity += delta
                assert multiplicity >= 0
                tokens.append(f"L:{key}:{t}:{delta}")
        assert multiplicity == 0
    tokens.extend(f"P:{key}:{count}" for key,count in points.items())
    return {"strokes":len(strokes),"quantized_length_um":math.floor(length+0.5),
            "collapsed_strokes":sum(points.values()),
            "collinear_coverage_sha256":digest(sorted(tokens))}


def compare_coverage(census, case, native_exact):
    layers = case["coverage_layers"]
    assert len(layers) == len(case["layers"]) == len(native_exact) == 100
    rows = []
    for layer,exact,n_exact,(z,roles) in zip(
            layers,case["layers"],native_exact,census.grid.items()):
        assert layer["z_um"] == exact["z_um"] == n_exact["z_um"] == z
        assert set(layer["roles"]) == set(ROLES)
        for role in ROLES:
            n = coverage_fingerprint(roles[role])
            w = layer["roles"][role]
            assert set(w) == set(n)
            assert type(w["strokes"]) is int and w["strokes"] == exact["roles"][role]["strokes"]
            for k in ("quantized_length_um","collapsed_strokes"):
                assert type(w[k]) is int and 0 <= w[k] <= 2**53-1
            assert w["collapsed_strokes"] <= w["strokes"]
            assert re.fullmatch(r"[0-9a-f]{64}",w["collinear_coverage_sha256"])
            assert (w["collinear_coverage_sha256"] == EMPTY) == (w["strokes"] == 0)
            if not w["strokes"]:
                assert w["quantized_length_um"] == 0
            kind = classify(n_exact["roles"][role],exact["roles"][role])
            same = n["collinear_coverage_sha256"] == w["collinear_coverage_sha256"]
            delta = w["quantized_length_um"]-n["quantized_length_um"]
            if kind in ("both_empty","ordered_match","order_difference","direction_difference"):
                assert same, "Coverage contradicts exact undirected strokes"
            if same:
                assert abs(delta) <= 1
            rows.append({"z_um":z,"role":role,"exact":kind,"coverage_match":same,
                         "native":n,"wasm":w,"length_delta_um":delta})
    return {"rows":rows,
            "active_coverage_matches":sum(r["coverage_match"] and r["exact"]!="both_empty" for r in rows),
            "exact_mismatches_with_equal_coverage":sum(r["coverage_match"] and r["exact"] not in ("both_empty","ordered_match") for r in rows),
            "sum_abs_length_delta_um":sum(abs(r["length_delta_um"]) for r in rows)}


def coverage_summary(report):
    """Keep the square log bounded; preserve every active mismatch and role totals."""
    rows = [r for r in report["rows"] if r["exact"] != "both_empty"]
    return {**{k:v for k,v in report.items() if k != "rows"},
            "active_strata":len(rows),
            "by_role":{role:{"active":sum(r["role"] == role for r in rows),
                              "coverage_matches":sum(r["role"] == role and r["coverage_match"] for r in rows)}
                       for role in ROLES},
            "mismatches":[{k:r[k] for k in ("z_um","role","exact","coverage_match","length_delta_um")}
                          for r in rows if r["exact"] != "ordered_match"]}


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


def shape_fingerprint(strokes):
    points = [tuple(tuple(map(int, p.split(","))) for p in stroke)
              for stroke in strokes]
    lengths, vectors, normalized = [], [], {}
    for (x1, y1), (x2, y2) in points:
        dx, dy = x2-x1, y2-y1
        length = dx*dx+dy*dy
        assert length <= 2**53-1
        lengths.append(str(length))
        if dx < 0 or (dx == 0 and dy < 0):
            dx, dy = -dx, -dy
        vectors.append(f"{dx},{dy}")
    for key, (a,b,c,d) in SHAPE_TRANSFORMS.items():
        mapped = [tuple((a*x+b*y,c*x+d*y) for x,y in stroke) for stroke in points]
        min_x = min((x for stroke in mapped for x,y in stroke), default=0)
        min_y = min((y for stroke in mapped for x,y in stroke), default=0)
        normalized[key] = digest(sorted(">".join(sorted(
            f"{x-min_x},{y-min_y}" for x,y in stroke)) for stroke in mapped))
    return {"strokes": len(strokes), LENGTH_KEY: digest(sorted(lengths)),
            VECTOR_KEY: digest(sorted(vectors)), NORMAL_KEY: normalized}


def shape_relation(native, wasm):
    # Report all candidates, never pick one arbitrarily for symmetric geometry.
    assert native["strokes"] == wasm["strokes"] and native["strokes"] > 0
    matches = [key for key in SHAPE_TRANSFORMS
               if native[NORMAL_KEY]["identity"] == wasm[NORMAL_KEY][key]]
    length_match = native[LENGTH_KEY] == wasm[LENGTH_KEY]
    vector_match = native[VECTOR_KEY] == wasm[VECTOR_KEY]
    if matches:
        assert length_match, "Congruent quantized strokes must have equal lengths"
    if "identity" in matches:
        assert vector_match, "Translation-normalized equality requires equal vectors"
    if vector_match:
        assert length_match, "Equal vectors must have equal lengths"
    return {"wasm_to_native_candidates": matches, "length_match": length_match,
            "vector_match": vector_match,
            "shape_classification": ("translation_normalized_match" if "identity" in matches
              else "signed_permutation_match" if matches
              else "vector_only_match" if vector_match
              else "length_only_match" if length_match else "shape_difference")}


def compare_shape(census, exact, shape, rows):
    assert (shape["schema"], shape["version"], shape["api"]) == (1, "2.5.0", "0.7.0")
    assert shape["native_desktop_parity"] is False and shape["printer_ready"] is False
    assert shape["source_stl_sha256"] == exact["source_stl_sha256"]
    assert shape["roles"] == list(ROLES) and shape["filter"] == FILTER
    assert shape["encoding"] == SHAPE_ENCODING
    assert shape["transforms"] == list(SHAPE_TRANSFORMS)
    assert shape["fixed_process"] == {**exact["fixed_process"], "precise_outer_wall": "0"}
    assert shape["explicit_init"] == exact["explicit_init"]
    case = exact["cases"]["0"]
    assert shape["decoded_gcode_utf8_sha256"] == case["decoded_gcode_utf8_sha256"]["restricted"]
    assert len(shape["layers"]) == 100
    pairs = []
    for layer, exact_layer, (z, by_role) in zip(shape["layers"], case["restricted"], census.grid.items()):
        assert layer["z_um"] == exact_layer["z_um"] == z
        assert set(layer["roles"]) == set(ROLES)
        for role in ROLES:
            w = layer["roles"][role]
            assert set(w) == {"strokes", LENGTH_KEY, VECTOR_KEY, NORMAL_KEY}
            assert type(w["strokes"]) is int and w["strokes"] == exact_layer["roles"][role]["strokes"]
            assert set(w[NORMAL_KEY]) == set(SHAPE_TRANSFORMS)
            for h in (w[LENGTH_KEY], w[VECTOR_KEY], *w[NORMAL_KEY].values()):
                assert re.fullmatch(r"[0-9a-f]{64}", h)
                assert (h == EMPTY) == (w["strokes"] == 0)
            n = shape_fingerprint(by_role[role])
            row = rows[len(pairs)]
            assert (row["z_um"], row["role"]) == (z, role)
            assert (row["native_strokes"], row["wasm_strokes"]) == (n["strokes"], w["strokes"])
            pair = {"z_um": z, "role": role, "exact": row["classification"]}
            if n["strokes"] == w["strokes"] and n["strokes"] > 0:
                pair.update(shape_relation(n, w))
                if row["classification"] in ("ordered_match", "order_difference", "direction_difference"):
                    assert "identity" in pair["wasm_to_native_candidates"], "Shape contradicted exact geometry"
            else:
                pair["shape_classification"] = row["classification"]
            pairs.append(pair)
    assert len(pairs) == 800
    return {"totals": dict(Counter(p["shape_classification"] for p in pairs)),
            "by_role": {r: dict(Counter(p["shape_classification"] for p in pairs if p["role"] == r))
                        for r in ROLES},
            "exact_coordinate_differences_reclassified": dict(Counter(
                p["shape_classification"] for p in pairs if p["exact"] == "coordinate_or_segmentation_difference")),
            "rows": pairs,
            "limits": "Quantized per-stratum undirected shape only; translation, direction and order discarded. Multiple transforms may fit. No common global transform, root cause, tolerance or print parity established."}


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


def compare(root, witness, resolution=None, shape=None):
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
    shape_result = None
    if shape is not None:
        assert 1024 <= shape.stat().st_size <= 8_000_000
        shape_result = compare_shape(census, w, json.loads(shape.read_text()), rows)
    return {"status": "DIAGNOSTIC_ONLY", "parity_pass": False, "printer_ready": False,
            "browser_run": 49617599663 if shape_result is not None else (49350515013 if coarse is not None else 49324675513),
            "browser_artifact": 16918740221 if shape_result is not None else (16792060990 if coarse is not None else 16775486067),
            "shape": shape_result,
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


def grid_angle_transition(baseline, candidate, wasm):
    """Measure exact stroke matches gained/lost, with walls as controls."""
    for grid in (baseline, candidate, wasm):
        validate(grid)
    rows = []
    for a, b, w in zip(baseline, candidate, wasm):
        assert a["z_um"] == b["z_um"] == w["z_um"]
        for role in ROLES:
            x, y, z = (layer["roles"][role] for layer in (a, b, w))
            if role in ("outer wall", "inner wall"):
                assert x == y, "Sparse angle intervention changed wall strokes"
            rows.append({"z_um": a["z_um"], "role": role,
                         "baseline": classify(x,z), "candidate": classify(y,z),
                         "native_intervention": classify(x,y)})
    assert len(rows) == 800
    sparse = [r for r in rows if r["role"] == "sparse infill" and r["baseline"] != "both_empty"]
    assert sparse, "Missing sparse infill positive control"
    return {"sparse_active_baseline_strata": len(sparse),
            "baseline_ordered_matches": sum(r["baseline"] == "ordered_match" for r in sparse),
            "candidate_ordered_matches": sum(r["candidate"] == "ordered_match" for r in sparse),
            "native_changed_sparse_strata": sum(r["native_intervention"] != "ordered_match" for r in sparse),
            "sparse_transitions": dict(Counter(r["baseline"]+" -> "+r["candidate"] for r in sparse)),
            "rows": rows}


def cross_angle_matrix(native, wasm):
    """Compare both explicit directions without selecting a preferred angle."""
    assert set(native) == {"45", "135"} and set(wasm) == {"45", "135"}
    for grids in (native, wasm):
        for grid in grids.values():
            validate(grid)
        for a, b in zip(grids["45"], grids["135"]):
            for role in ("outer wall", "inner wall"):
                assert a["roles"][role] == b["roles"][role], "Angle changed wall control"
        assert all(any(l["roles"]["sparse infill"]["strokes"] for l in g)
                   for g in grids.values()), "Missing sparse control"
    matrix = {}
    for na, ng in native.items():
        for wa, wg in wasm.items():
            rows = [{"z_um": a["z_um"], "role": r,
                     "classification": classify(a["roles"][r], b["roles"][r])}
                    for a, b in zip(ng, wg) for r in ROLES]
            assert len(rows) == 800
            matrix[na+"/"+wa] = {
                "native_angle": na, "wasm_angle": wa,
                "totals": dict(Counter(x["classification"] for x in rows)),
                "by_role": {r: dict(Counter(x["classification"] for x in rows if x["role"] == r))
                            for r in ROLES},
                "rows": rows}
    return matrix


def load_explicit_angles(exact, angle):
    assert (angle["schema"], angle["version"], angle["api"]) == (1, "2.5.0", "0.7.0")
    assert angle["native_desktop_parity"] is False and angle["printer_ready"] is False
    assert angle["source_stl_sha256"] == exact["source_stl_sha256"]
    assert angle["explicit_init"] == exact["explicit_init"]
    omitted = exact["cases"]["0"]
    assert angle["omitted_reference_sha256"] == omitted["decoded_gcode_utf8_sha256"]["restricted"]
    assert set(angle["cases"]) == {"45", "135"}
    assert "infill_direction" not in exact["fixed_process"]
    result = {}
    for key, case in angle["cases"].items():
        assert case["process"] == {**exact["fixed_process"], "precise_outer_wall": "0",
                                   "infill_direction": key}
        assert re.fullmatch(r"[0-9a-f]{64}", case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        for a, b in zip(omitted["restricted"], case["layers"]):
            for role in ("outer wall", "inner wall"):
                assert a["roles"][role] == b["roles"][role]
        result[key] = case["layers"]
    return result


TEMPLATE_CASES = {"clear45": ("45", ""), "clear135": ("135", ""), "list45": ("45", "0,30")}


def load_grid_templates(exact, angle, template):
    assert (template["schema"], template["version"], template["api"]) == (1, "2.5.0", "0.7.0")
    assert template["native_desktop_parity"] is False and template["printer_ready"] is False
    assert template["source_stl_sha256"] == exact["source_stl_sha256"]
    assert template["explicit_init"] == exact["explicit_init"]
    explicit = load_explicit_angles(exact, angle)
    assert template["reference_gcode_digests"] == {
        k: v["decoded_gcode_utf8_sha256"] for k, v in angle["cases"].items()}
    assert set(template["cases"]) == set(TEMPLATE_CASES)
    grids = {}
    for label, (direction, value) in TEMPLATE_CASES.items():
        case = template["cases"][label]
        process = angle["cases"][direction]["process"]
        assert "sparse_infill_rotate_template" not in process
        assert case["process"] == {**process, "sparse_infill_rotate_template": value}
        assert re.fullmatch(r"[0-9a-f]{64}", case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        for a, b in zip(explicit[direction], case["layers"]):
            for role in ("outer wall", "inner wall"):
                assert a["roles"][role] == b["roles"][role], "Template changed wall control"
        grids[label] = case["layers"]
    return grids


def template_pair_matrix(native, wasm):
    """Independent comparisons, including within-engine template response."""
    for grids in (native, wasm):
        assert set(grids) == set(TEMPLATE_CASES)
        for grid in grids.values():
            validate(grid)
            assert any(l["roles"]["sparse infill"]["strokes"] for l in grid)
            for a, b in zip(grids["clear45"], grid):
                for role in ("outer wall", "inner wall"):
                    assert a["roles"][role] == b["roles"][role], "Template changed wall control"

    def pair(a, b):
        rows = [{"z_um": x["z_um"], "role": r,
                 "classification": classify(x["roles"][r], y["roles"][r])}
                for x, y in zip(a, b) for r in ROLES]
        assert len(rows) == 800
        return {"totals": dict(Counter(x["classification"] for x in rows)),
                "by_role": {r: dict(Counter(x["classification"] for x in rows if x["role"] == r))
                            for r in ROLES},
                "changed_sparse_z_um": [x["z_um"] for x in rows if x["role"] == "sparse infill"
                                        and x["classification"] not in ("ordered_match", "both_empty")],
                "rows": rows}
    return {
        "cross_engine": {n+"/"+w: pair(ng, wg) for n, ng in native.items() for w, wg in wasm.items()},
        "native_response": {k: pair(native["clear45"], native[k]) for k in ("clear135", "list45")},
        "wasm_response": {k: pair(wasm["clear45"], wasm[k]) for k in ("clear135", "list45")},
    }


def alignment_pair_matrix(native, wasm):
    """Three unrotated settings per engine; retain independent controls."""
    for cases in (native, wasm):
        assert set(cases) == {"omitted", "0", "1"}
        for grid in cases.values():
            validate(grid)
            assert sum(l["roles"]["sparse infill"]["strokes"] > 0 for l in grid) == 91
            for a,b in zip(cases["omitted"], grid):
                for role in ("outer wall", "inner wall"):
                    assert a["roles"][role] == b["roles"][role], "Alignment changed wall control"
    def pair(a,b):
        rows = [(x["z_um"],r,classify(x["roles"][r],y["roles"][r]))
                for x,y in zip(a,b) for r in ROLES]
        assert len(rows) == 800
        return {"totals":dict(Counter(k for z,r,k in rows)),
                "by_role":{r:dict(Counter(k for z,role,k in rows if role==r)) for r in ROLES},
                "changed_sparse_z_um":[z for z,r,k in rows if r=="sparse infill"
                                      and k not in ("ordered_match","both_empty")]}
    return {"same_setting":{k:pair(native[k],wasm[k]) for k in ("0","1")},
            "baseline_pair":pair(native["omitted"],wasm["omitted"]),
            **{label:{a+"/"+b:pair(cases[a],cases[b]) for a,b in
                      (("omitted","0"),("omitted","1"),("0","1"))}
               for label,cases in (("native_response",native),("wasm_response",wasm))}}


def compare_model_alignment(root, witness, explicit_angles, grid_template, alignment):
    reference = compare(root,witness)
    exact,angle,template,raw = (json.loads(p.read_text()) for p in
                               (witness,explicit_angles,grid_template,alignment))
    load_grid_templates(exact,angle,template)
    base = template["cases"]["clear45"]
    assert (raw["schema"],raw["version"],raw["api"]) == (1,"2.5.0","0.7.0")
    assert raw["native_desktop_parity"] is False and raw["printer_ready"] is False
    assert raw["source_stl_sha256"] == exact["source_stl_sha256"] == CUBE_SHA256
    assert raw["explicit_init"] == exact["explicit_init"]
    assert raw["reference_gcode_sha256"] == base["decoded_gcode_utf8_sha256"]
    assert "align_infill_direction_to_model" not in base["process"]
    assert set(raw["cases"]) == {"0","1"}
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert not process.get("sparse_infill_rotate_template")
    native,wasm,coverage,digests = {},{}, {},{}
    for k in ("omitted","0","1"):
        case = base if k=="omitted" else raw["cases"][k]
        if k!="omitted":
            assert case["process"] == {**base["process"],"align_infill_direction_to_model":k}
            p = json.loads((root/f"native-profiles/process-align-{k}.json").read_text())
            assert p == {**process,"align_infill_direction_to_model":k}
        assert re.fullmatch(r"[0-9a-f]{64}",case["decoded_gcode_utf8_sha256"])
        path = root/("native-parity-cube-gcode" if k=="omitted" else f"native-align-{k}-gcode")/"plate_1.gcode"
        assert 1024 <= path.stat().st_size <= 20_000_000
        c,stats = RoleCensus(),{}
        m = extrusion_move_metrics(canonical(path),gcode_feature_context(path),
                                   feature_z_stats=stats,stroke_census=c)
        assert m[0]>=100 and m[4] is not None
        assert c.moves+c.short == sum(v["moves"] for (r,z),v in stats.items() if r in ROLES)
        native[k],wasm[k] = c.result(),case["layers"]
        validate(wasm[k])
        coverage[k] = coverage_summary(compare_coverage(c,case,native[k]))
        digests[k] = {"native":hashlib.sha256(path.read_bytes()).hexdigest(),
                      "wasm":case["decoded_gcode_utf8_sha256"]}
        assert coverage[k]["active_strata"] == 300
    assert digests["omitted"]["native"] == reference["native_gcode_sha256"]
    return {"status":"DIAGNOSTIC_ONLY","parity_pass":False,"printer_ready":False,
            "source_stl_sha256":CUBE_SHA256,"browser_run":49617599663,
            "browser_artifact":16918740221,"native_baseline_setting":process.get("align_infill_direction_to_model","absent"),
            "digests":digests,"coverage":coverage,**alignment_pair_matrix(native,wasm),
            "limits":"Unrotated cube only; native baseline may already specify a flag. A null response cannot establish forwarding, effective defaults, rotated-instance behavior, full-profile parity or print safety."}


def compare_grid_angle(root, witness, candidate, explicit_angles=None, grid_template=None,
                       native_template_candidate=None):
    # Existing compare() verifies source fixture, exact witness context,
    # raw/restricted agreement and the baseline modal census first.
    reference = compare(root, witness)
    process = json.loads((root/"native-profiles/process.json").read_text())
    modified = json.loads((root/"native-profiles/process-grid-135.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert modified == {**process, "infill_direction": "135"}
    assert not process.get("sparse_infill_rotate_template"), "Template would override angle"
    censuses = {}
    def load(path):
        assert 1024 <= path.stat().st_size <= 20_000_000
        c, stats = RoleCensus(), {}
        m = extrusion_move_metrics(canonical(path), gcode_feature_context(path),
                                   feature_z_stats=stats, stroke_census=c)
        assert m[0] >= 100 and m[4] is not None
        assert c.moves+c.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
        censuses[path] = c
        return c.result()
    baseline = root/"native-parity-cube-gcode/plate_1.gcode"
    wasm = json.loads(witness.read_text())["cases"]["0"]["restricted"]
    n45, n135 = load(baseline), load(candidate)
    result = grid_angle_transition(n45, n135, wasm)
    if explicit_angles is not None:
        assert 1024 <= explicit_angles.stat().st_size <= 8_000_000
        exact = json.loads(witness.read_text())
        angle = json.loads(explicit_angles.read_text())
        explicit = load_explicit_angles(exact, angle)
        result["explicit_angle_matrix"] = cross_angle_matrix(
            {"45": n45, "135": n135}, explicit)
        result["explicit_browser_run"] = 49617599663
        result["explicit_browser_artifact"] = 16918740221
        result["explicit_wasm_gcode_digests"] = {
            k: v["decoded_gcode_utf8_sha256"] for k, v in angle["cases"].items()}
    if grid_template is not None:
        assert explicit_angles is not None and native_template_candidate is not None
        assert 1024 <= grid_template.stat().st_size <= 8_000_000
        native_template_process = json.loads((root/"native-profiles/process-grid-template.json").read_text())
        assert native_template_process == {**process, "sparse_infill_rotate_template": "0,30"}
        # The original official profile and its 135-degree variant have an
        # absent or empty template; the list is the only additional native slice.
        template = json.loads(grid_template.read_text())
        wasm_templates = load_grid_templates(exact, angle, template)
        native_templates = {"clear45": n45, "clear135": n135,
                            "list45": load(native_template_candidate)}
        result["template_matrix"] = template_pair_matrix(native_templates, wasm_templates)
        paths = {"clear45":baseline, "clear135":candidate, "list45":native_template_candidate}
        # Compare identical requested settings only, retaining the strict matrix.
        result["square_coverage_same_setting"] = {
            label:coverage_summary(compare_coverage(censuses[paths[label]],
                                                    template["cases"][label], native_templates[label]))
            for label in TEMPLATE_CASES}
        for label, summary in result["square_coverage_same_setting"].items():
            totals = result["template_matrix"]["cross_engine"][label+"/"+label]["totals"]
            assert summary["active_strata"] == 800-totals.get("both_empty",0)
            assert summary["active_coverage_matches"] == (
                totals.get("ordered_match",0)+summary["exact_mismatches_with_equal_coverage"])
        result["template_native_baseline_state"] = "empty" if "sparse_infill_rotate_template" in process else "absent"
        result["native_template_gcode_sha256"] = hashlib.sha256(native_template_candidate.read_bytes()).hexdigest()
        result["template_wasm_gcode_digests"] = {k: v["decoded_gcode_utf8_sha256"] for k, v in template["cases"].items()}
    assert [(r["z_um"],r["role"],r["baseline"]) for r in result["rows"]] == [
        (r["z_um"],r["role"],r["classification"]) for r in reference["rows"]]
    return {"status": "DIAGNOSTIC_ONLY", "parity_pass": False, "printer_ready": False,
            "source_stl_sha256": CUBE_SHA256, "native_baseline_sha256": reference["native_gcode_sha256"],
            "native_candidate_sha256": hashlib.sha256(candidate.read_bytes()).hexdigest(),
            "wasm_decoded_utf8_sha256": reference["wasm_decoded_utf8_sha256"],
            "native_infill_direction_degrees": [45,135], **result,
            "limits": "Native angle intervention and optional explicit 2x2 angle matrix. Per-role planar stroke fingerprints only; separate input containers and profiles. No effective omitted WASM setting, cause, full parity or print safety inference."}


def load_solid_directions(exact, angle, template, solid):
    grids = load_grid_templates(exact, angle, template)
    assert (solid["schema"], solid["version"], solid["api"]) == (1, "2.5.0", "0.7.0")
    assert solid["native_desktop_parity"] is False and solid["printer_ready"] is False
    assert solid["source_stl_sha256"] == exact["source_stl_sha256"]
    assert solid["explicit_init"] == exact["explicit_init"]
    reference = template["cases"]["clear45"]
    assert solid["reference_process"] == reference["process"]
    assert solid["reference_gcode_sha256"] == reference["decoded_gcode_utf8_sha256"]
    assert "solid_infill_direction" not in reference["process"]
    assert set(solid["cases"]) == {"45", "135"}
    result = {}
    for key, case in solid["cases"].items():
        assert case["process"] == {**reference["process"], "solid_infill_direction": key}
        assert re.fullmatch(r"[0-9a-f]{64}", case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        for a, b in zip(grids["clear45"], case["layers"]):
            for role in ("outer wall", "inner wall"):
                assert a["roles"][role] == b["roles"][role], "Solid angle changed wall control"
        result[key] = case["layers"]
    return result


def solid_pair_matrix(native, wasm):
    for grids in (native, wasm):
        for grid in grids.values():
            validate(grid)
            for role in ("internal solid infill", "top surface", "bottom surface"):
                assert any(l["roles"][role]["strokes"] for l in grid), "Missing solid control"
    cross = cross_angle_matrix(native, wasm)
    # Preserve full classifications for each role; changed sparse geometry
    # is an observed outcome, not a reason to silently discard the sample.
    return {"cross_engine": cross,
            "native_response": cross_angle_matrix(native, native)["45/135"],
            "wasm_response": cross_angle_matrix(wasm, wasm)["45/135"]}


def compare_solid_direction(root, witness, explicit_angles, grid_template, solid_witness):
    reference = compare(root, witness)
    exact, angle, template, solid = [
        json.loads(p.read_text()) for p in (witness, explicit_angles, grid_template, solid_witness)
        if 1024 <= p.stat().st_size <= 8_000_000]
    wasm = load_solid_directions(exact, angle, template, solid)
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert not process.get("sparse_infill_rotate_template")
    native, digests = {}, {}
    for key in ("45", "135"):
        modified = json.loads((root/f"native-profiles/process-solid-{key}.json").read_text())
        assert modified == {**process, "sparse_infill_rotate_template": "", "solid_infill_direction": key}
        path = root/f"native-solid-{key}-gcode/plate_1.gcode"
        assert 1024 <= path.stat().st_size <= 20_000_000
        c, stats = RoleCensus(), {}
        m = extrusion_move_metrics(canonical(path), gcode_feature_context(path),
                                   feature_z_stats=stats, stroke_census=c)
        assert m[0] >= 100 and m[4] is not None
        assert c.moves+c.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
        native[key] = c.result()
        digests[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"status": "DIAGNOSTIC_ONLY", "parity_pass": False, "printer_ready": False,
            "source_stl_sha256": CUBE_SHA256,
            "native_baseline_sha256": reference["native_gcode_sha256"],
            "browser_run": 49617599663, "browser_artifact": 16918740221,
            "native_gcode_sha256": digests,
            "wasm_gcode_sha256": {k:v["decoded_gcode_utf8_sha256"] for k,v in solid["cases"].items()},
            "native_baseline_solid_direction": process.get("solid_infill_direction"),
            **solid_pair_matrix(native, wasm),
            "limits": "Explicit solid angle only; restricted WASM and full native profiles differ. Tagged planar fingerprints, not full parity or print safety."}



SKIN_CASES = {"automatic": ("-1", "-1"), "top0": ("0", "-1"), "bottom0": ("-1", "0")}


def skin_process(base, label):
    top, bottom = SKIN_CASES[label]
    return {**base, "top_layer_direction": top, "bottom_layer_direction": bottom}


def skin_pair_matrix(native, wasm, *, labels=SKIN_CASES, baseline="automatic",
                     required_roles=("top surface", "bottom surface", "sparse infill")):
    for grids in (native, wasm):
        assert set(grids) == set(labels)
        for grid in grids.values():
            validate(grid)
            for role in required_roles:
                assert any(l["roles"][role]["strokes"] for l in grid), "Missing skin/sparse control"
            for a, b in zip(grids[baseline], grid):
                for role in ("outer wall", "inner wall"):
                    assert a["roles"][role] == b["roles"][role], "Skin intervention changed walls"

    def pair(a, b):
        rows = [{"z_um": x["z_um"], "role": r,
                 "classification": classify(x["roles"][r], y["roles"][r]),
                 "left_strokes": x["roles"][r]["strokes"],
                 "right_strokes": y["roles"][r]["strokes"]}
                for x, y in zip(a, b) for r in ROLES]
        assert len(rows) == 800
        return {"totals": dict(Counter(x["classification"] for x in rows)),
                "by_role": {r: dict(Counter(x["classification"] for x in rows if x["role"] == r))
                            for r in ROLES},
                "rows": rows}

    return {"cross_engine": {n+"/"+w: pair(ng,wg) for n,ng in native.items() for w,wg in wasm.items()},
            "native_response": {k: pair(native[baseline],native[k]) for k in labels if k != baseline},
            "wasm_response": {k: pair(wasm[baseline],wasm[k]) for k in labels if k != baseline}}


def load_skin_directions(exact, angle, template, solid, skin):
    solids = load_solid_directions(exact, angle, template, solid)
    assert (skin["schema"], skin["version"], skin["api"]) == (1, "2.5.0", "0.7.0")
    assert skin["native_desktop_parity"] is False and skin["printer_ready"] is False
    assert skin["source_stl_sha256"] == exact["source_stl_sha256"]
    assert skin["explicit_init"] == exact["explicit_init"]
    ref = solid["cases"]["45"]
    assert skin["reference_process"] == ref["process"]
    assert skin["reference_gcode_sha256"] == ref["decoded_gcode_utf8_sha256"]
    assert not {"top_layer_direction","bottom_layer_direction"} & set(ref["process"])
    assert set(skin["cases"]) == set(SKIN_CASES)
    result = {}
    for key, case in skin["cases"].items():
        assert case["process"] == skin_process(ref["process"],key)
        assert re.fullmatch(r"[0-9a-f]{64}",case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        for a,b in zip(solids["45"],case["layers"]):
            for role in ("outer wall","inner wall"):
                assert a["roles"][role] == b["roles"][role], "Skin angle changed reference walls"
        result[key] = case["layers"]
    return result


def compare_skin_direction(root, witness, explicit_angles, grid_template, solid_witness, skin_witness):
    reference = compare(root,witness)
    files = (witness,explicit_angles,grid_template,solid_witness,skin_witness)
    assert all(1024 <= p.stat().st_size <= 8_000_000 for p in files)
    exact, angle, template, solid, skin = [json.loads(p.read_text()) for p in files]
    wasm = load_skin_directions(exact,angle,template,solid,skin)
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert not process.get("sparse_infill_rotate_template")
    base = {**process,"sparse_infill_rotate_template":"","solid_infill_direction":"45"}
    native, digests = {}, {}
    for key in SKIN_CASES:
        modified = json.loads((root/f"native-profiles/process-skin-{key}.json").read_text())
        assert modified == skin_process(base,key)
        path = root/f"native-skin-{key}-gcode/plate_1.gcode"
        assert 1024 <= path.stat().st_size <= 20_000_000
        c, stats = RoleCensus(), {}
        m = extrusion_move_metrics(canonical(path),gcode_feature_context(path),
                                   feature_z_stats=stats,stroke_census=c)
        assert m[0] >= 100 and m[4] is not None
        assert c.moves+c.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
        native[key] = c.result()
        digests[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"status":"DIAGNOSTIC_ONLY","parity_pass":False,"printer_ready":False,
            "source_stl_sha256":CUBE_SHA256,"native_baseline_sha256":reference["native_gcode_sha256"],
            "browser_run":49617599663,"browser_artifact":16918740221,
            "native_gcode_sha256":digests,
            "wasm_gcode_sha256":{k:v["decoded_gcode_utf8_sha256"] for k,v in skin["cases"].items()},
            **skin_pair_matrix(native,wasm),
            "limits":"Fixed skin angle intervention only. Separate full native and restricted WASM profiles; tagged planar strokes, not full parity or printing."}


SOLID_TEMPLATE_CASES = {"clear": "", "list": "0,30"}


def solid_template_process(base, label):
    return {**base, "solid_infill_rotate_template": SOLID_TEMPLATE_CASES[label]}


def solid_template_pair_matrix(native, wasm):
    return skin_pair_matrix(native, wasm, labels=SOLID_TEMPLATE_CASES, baseline="clear",
                            required_roles=("internal solid infill", "top surface",
                                            "bottom surface", "sparse infill"))


def load_solid_templates(exact, angle, template, solid, skin, solid_template):
    skins = load_skin_directions(exact, angle, template, solid, skin)
    assert (solid_template["schema"], solid_template["version"], solid_template["api"]) == (1, "2.5.0", "0.7.0")
    assert solid_template["native_desktop_parity"] is False and solid_template["printer_ready"] is False
    assert solid_template["source_stl_sha256"] == exact["source_stl_sha256"]
    assert solid_template["explicit_init"] == exact["explicit_init"]
    ref = skin["cases"]["automatic"]
    assert solid_template["reference_process"] == ref["process"]
    assert solid_template["reference_gcode_sha256"] == ref["decoded_gcode_utf8_sha256"]
    assert "solid_infill_rotate_template" not in ref["process"]
    assert set(solid_template["cases"]) == set(SOLID_TEMPLATE_CASES)
    result = {}
    for key, case in solid_template["cases"].items():
        assert case["process"] == solid_template_process(ref["process"], key)
        assert re.fullmatch(r"[0-9a-f]{64}", case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        for a, b in zip(skins["automatic"], case["layers"]):
            for role in ("outer wall", "inner wall"):
                assert a["roles"][role] == b["roles"][role], "Solid template changed reference walls"
        result[key] = case["layers"]
    return result


def compare_solid_template(root, witness, explicit_angles, grid_template, solid_witness, skin_witness, solid_template_witness):
    reference = compare(root, witness)
    files = (witness, explicit_angles, grid_template, solid_witness, skin_witness, solid_template_witness)
    assert all(1024 <= p.stat().st_size <= 8_000_000 for p in files)
    exact, angle, template, solid, skin, solid_template = [json.loads(p.read_text()) for p in files]
    wasm = load_solid_templates(exact, angle, template, solid, skin, solid_template)
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert not process.get("sparse_infill_rotate_template")
    base = skin_process({**process, "sparse_infill_rotate_template": "", "solid_infill_direction": "45"}, "automatic")
    native, digests = {}, {}
    for key in SOLID_TEMPLATE_CASES:
        modified = json.loads((root/f"native-profiles/process-solid-template-{key}.json").read_text())
        assert modified == solid_template_process(base, key)
        path = root/f"native-solid-template-{key}-gcode/plate_1.gcode"
        assert 1024 <= path.stat().st_size <= 20_000_000
        c, stats = RoleCensus(), {}
        m = extrusion_move_metrics(canonical(path), gcode_feature_context(path),
                                   feature_z_stats=stats, stroke_census=c)
        assert m[0] >= 100 and m[4] is not None
        assert c.moves+c.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
        native[key] = c.result()
        digests[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"status":"DIAGNOSTIC_ONLY", "parity_pass":False, "printer_ready":False,
            "source_stl_sha256":CUBE_SHA256, "native_baseline_sha256":reference["native_gcode_sha256"],
            "browser_run":49617599663, "browser_artifact":16918740221,
            "native_gcode_sha256":digests,
            "wasm_gcode_sha256":{k:v["decoded_gcode_utf8_sha256"] for k,v in solid_template["cases"].items()},
            **solid_template_pair_matrix(native, wasm),
            "limits":"Solid rotation template intervention only. Separate full native and restricted WASM profiles; tagged planar strokes, not full parity or printing."}


RECTANGLE_ANGLES = ("45", "135", "30")


def rectangle_source(source, width=14):
    assert type(width) is int and 0 < width <= 20
    import struct
    assert len(source) == 684 and hashlib.sha256(source).hexdigest() == CUBE_SHA256
    assert struct.unpack_from("<I", source, 80)[0] == 12
    result = bytearray(source)
    for i in range(12):
        for j in range(3):
            offset = 84 + 50*i + 12 + 12*j + 4
            y = struct.unpack_from("<f", source, offset)[0]
            assert y in (0., 20.)
            struct.pack_into("<f", result, offset, float(width) if y == 20. else 0.)
    return bytes(result)


def rectangular_pair_matrix(native, wasm):
    return skin_pair_matrix(native, wasm, labels=RECTANGLE_ANGLES, baseline="45",
                            required_roles=("sparse infill",))


def compare_rectangle(root, witness, explicit_angles, grid_template, rectangle_witness, width=None):
    reference = compare(root, witness)
    files = (witness, explicit_angles, grid_template, rectangle_witness)
    assert all(1024 <= p.stat().st_size <= 8_000_000 for p in files)
    exact, angle, template, rect = [json.loads(p.read_text()) for p in files]
    load_grid_templates(exact, angle, template)
    assert (rect["schema"], rect["version"], rect["api"]) == (1, "2.5.0", "0.7.0")
    assert rect["native_desktop_parity"] is False and rect["printer_ready"] is False
    assert rect["parent_stl_sha256"] == exact["source_stl_sha256"] == CUBE_SHA256
    assert rect["explicit_init"] == exact["explicit_init"]
    labels = RECTANGLE_ANGLES
    stem = "rectangle"
    if width is not None:
        assert width in (19,16) and set(rect["width_cases"]) == {"19","16"}
        rect = rect["width_cases"][str(width)]
        labels = ("45","135")
        stem = f"rectangle-{width}"
    else:
        width = 14
    assert rect["dimensions_mm"] == [20,width,20]
    expected = rectangle_source((root/"parity-cube.stl").read_bytes(), width)
    assert (root/f"parity-{stem}.stl").read_bytes() == expected
    assert rect["source_stl_sha256"] == hashlib.sha256(expected).hexdigest()
    assert set(rect["cases"]) == set(labels)
    process = json.loads((root/"native-profiles/process.json").read_text())
    assert process["infill_direction"] == "45" and process["sparse_infill_pattern"] == "grid"
    assert not process.get("sparse_infill_rotate_template")
    native, wasm, digests, coverage = {}, {}, {}, {}
    for key in labels:
        case = rect["cases"][key]
        assert case["process"] == {**template["cases"]["clear45"]["process"],"infill_direction":key}
        assert re.fullmatch(r"[0-9a-f]{64}", case["decoded_gcode_utf8_sha256"])
        validate(case["layers"])
        wasm[key] = case["layers"]
        modified = json.loads((root/f"native-profiles/process-{stem}-{key}.json").read_text())
        assert modified == {**process,"sparse_infill_rotate_template":"","infill_direction":key}
        path = root/f"native-{stem}-{key}-gcode/plate_1.gcode"
        assert 1024 <= path.stat().st_size <= 20_000_000
        c, stats = RoleCensus(), {}
        m = extrusion_move_metrics(canonical(path),gcode_feature_context(path),
                                   feature_z_stats=stats,stroke_census=c)
        assert m[0] >= 100 and m[4] is not None
        assert c.moves+c.short == sum(s["moves"] for (r,z),s in stats.items() if r in ROLES)
        native[key] = c.result()
        coverage[key] = compare_coverage(c, case, native[key])
        digests[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"status":"DIAGNOSTIC_ONLY","parity_pass":False,"printer_ready":False,
            "coverage_same_setting":coverage,
            "source_stl_sha256":rect["source_stl_sha256"],"native_cube_baseline_sha256":reference["native_gcode_sha256"],
            "browser_run":49617599663,"browser_artifact":16918740221,
            "native_gcode_sha256":digests,
            "wasm_gcode_sha256":{k:v["decoded_gcode_utf8_sha256"] for k,v in rect["cases"].items()},
            "dimensions_mm": [20,width,20],
            **skin_pair_matrix(native,wasm,labels=labels,baseline="45",required_roles=("sparse infill","internal solid infill","top surface","bottom surface")),
            "limits":"Non-square Grid angle diagnostic; separate full native/restricted WASM profiles and containers; no print approval."}


def rectangle_mismatch_summary(report):
    """Keep the full evidence in the artifact; emit a bounded numeric log summary.

    Left/right mean native/WASM for cross_engine and baseline/candidate for
    responses. Never sum away opposite count changes across different layers.
    Equal counts are not a geometric match; count changes are not proof of
    missing material (one segment can be split into multiple segments).
    """
    result = {k: report[k] for k in ("status", "parity_pass", "printer_ready",
                                    "dimensions_mm", "source_stl_sha256",
                                    "browser_run", "browser_artifact", "limits")}
    for group in ("cross_engine", "native_response", "wasm_response"):
        result[group] = {}
        for label, pair in report[group].items():
            rows = pair["rows"]
            assert len(rows) == 800
            mismatches = [r for r in rows if r["classification"] not in
                          ("ordered_match", "both_empty")]
            assert len(mismatches) == 800 - pair["totals"].get("ordered_match", 0) - pair["totals"].get("both_empty", 0)
            by_role = {}
            for role in ROLES:
                changes = [r for r in mismatches if r["role"] == role]
                if not changes:
                    continue
                deltas = [r["right_strokes"] - r["left_strokes"] for r in changes]
                by_role[role] = {
                    "mismatch_z_um": [r["z_um"] for r in changes],
                    "count_change_rows": sum(d != 0 for d in deltas),
                    "sum_abs_count_delta": sum(abs(d) for d in deltas),
                    "count_changes": [
                        {"z_um": r["z_um"], "left_strokes": r["left_strokes"],
                         "right_strokes": r["right_strokes"], "delta": d}
                        for r, d in zip(changes, deltas) if d != 0],
                }
            result[group][label] = {
                "totals": pair["totals"], "by_role": pair["by_role"],
                "mismatch_counts_by_role": by_role,
            }
    if "coverage_same_setting" in report:
        result["coverage_same_setting"] = {}
        for key, coverage in report["coverage_same_setting"].items():
            result["coverage_same_setting"][key] = {
                **{k:v for k,v in coverage.items() if k != "rows"},
                "exact_mismatches": [
                    {k:r[k] for k in ("z_um","role","exact","coverage_match","length_delta_um")}
                    for r in coverage["rows"] if r["exact"] not in ("both_empty","ordered_match")]}
    return result


class TestFingerprints(unittest.TestCase):
    def test_coverage_split_and_multiplicity(self):
        whole = coverage_fingerprint([("0,0","600,800")])
        split = coverage_fingerprint([("600,800","300,400"),("0,0","300,400")])
        key = "collinear_coverage_sha256"
        self.assertEqual(whole[key],split[key])
        self.assertEqual(whole["quantized_length_um"],1000)
        self.assertEqual(split["quantized_length_um"],1000)
        self.assertEqual(whole[key],digest(["L:3,4,0:0:1","L:3,4,0:5000:-1"]))
        for strokes in ([("0,0","600,800"),("0,0","300,400")],
                        [("1,0","601,800")],
                        [("0,0","150,200"),("300,400","600,800")]):
            self.assertNotEqual(whole[key],coverage_fingerprint(strokes)[key])
        self.assertNotEqual(coverage_fingerprint([])[key],
                            coverage_fingerprint([("0,0","0,0")])[key])

    def test_coverage_comparison_reclassifies_split(self):
        n,w = RoleCensus(),RoleCensus()
        n.grid[200][ROLES[0]] = [("0,0","600,800")]
        w.grid[200][ROLES[0]] = [("0,0","300,400"),("300,400","600,800")]
        case = {"layers":w.result(),"coverage_layers":[
            {"z_um":z,"roles":{r:coverage_fingerprint(strokes) for r,strokes in roles.items()}}
            for z,roles in w.grid.items()]}
        report = compare_coverage(n,case,n.result())
        self.assertEqual(report["active_coverage_matches"],1)
        self.assertEqual(report["exact_mismatches_with_equal_coverage"],1)
        self.assertEqual(report["sum_abs_length_delta_um"],0)
        self.assertEqual(len(report["rows"]),800)
        summary = coverage_summary(report)
        self.assertEqual(summary["active_strata"],1)
        self.assertEqual(summary["by_role"][ROLES[0]],{"active":1,"coverage_matches":1})
        self.assertEqual(len(summary["mismatches"]),1)
        self.assertTrue(summary["mismatches"][0]["coverage_match"])
        self.assertNotIn("rows",summary)
        case["coverage_layers"][0]["roles"][ROLES[0]]["strokes"] = 1
        with self.assertRaises(AssertionError):
            compare_coverage(n,case,n.result())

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

    def test_shape(self):
        a = [("0,0","3000,0"),("3000,0","3000,1000"),("0,2000","500,2000")]
        b = [("10,-20","3010,-20"),("3010,-20","3010,980"),("10,1980","510,1980")]
        rotated = [("0,0","0,3000"),("0,3000","-1000,3000"),("-2000,0","-2000,500")]
        n = shape_fingerprint(a)
        self.assertIn("identity", shape_relation(n,shape_fingerprint(b))["wasm_to_native_candidates"])
        self.assertIn("rotate270", shape_relation(n,shape_fingerprint(rotated))["wasm_to_native_candidates"])
        # Independently shift only the third stroke: identical vectors, distinct shape.
        moved = b[:2] + [("10,2980","510,2980")]
        self.assertEqual(shape_relation(n,shape_fingerprint(moved))["shape_classification"], "vector_only_match")
        self.assertEqual(n,shape_fingerprint([p[::-1] for p in reversed(a)]))
        self.assertNotEqual(shape_fingerprint(a+a)[LENGTH_KEY],n[LENGTH_KEY])
        self.assertEqual(shape_fingerprint([])[NORMAL_KEY],dict.fromkeys(SHAPE_TRANSFORMS,EMPTY))
        line = shape_fingerprint([("0,0","1000,0")])
        self.assertGreater(len(shape_relation(line,line)["wasm_to_native_candidates"]),1)
        with self.assertRaises(AssertionError):
            shape_relation(line,shape_fingerprint([]))

    def test_grid_angle_transition(self):
        def make(sparse):
            c=RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"]=[("0,0","1000,0")]
            c.grid[200]["sparse infill"]=sparse
            return c.result()
        a=make([("0,0","1000,1000")])
        b=make([("0,0","1000,-1000")])
        report=grid_angle_transition(a,b,b)
        self.assertEqual(report["baseline_ordered_matches"],0)
        self.assertEqual(report["candidate_ordered_matches"],1)
        self.assertEqual(report["native_changed_sparse_strata"],1)
        self.assertEqual(grid_angle_transition(a,a,b)["native_changed_sparse_strata"],0)
        b[0]["roles"]["outer wall"]=fingerprint([("0,0","2000,0")])
        with self.assertRaises(AssertionError):
            grid_angle_transition(a,b,a)

    def test_cross_angle_matrix(self):
        def make(stroke):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            c.grid[200]["sparse infill"] = [stroke]
            return c.result()
        a = make(("0,0","1000,1000"))
        b = make(("0,0","1000,-1000"))
        matrix = cross_angle_matrix({"45": a, "135": b}, {"45": b, "135": a})
        self.assertEqual(matrix["45/135"]["by_role"]["sparse infill"]["ordered_match"], 1)
        self.assertEqual(matrix["135/45"]["by_role"]["sparse infill"]["ordered_match"], 1)
        self.assertNotIn("ordered_match", matrix["45/45"]["by_role"]["sparse infill"])
        self.assertEqual(matrix["45/45"]["by_role"]["sparse infill"]["both_empty"], 99)
        b[0]["roles"]["outer wall"] = fingerprint([("0,0","2000,0")])
        with self.assertRaises(AssertionError):
            cross_angle_matrix({"45": a, "135": b}, {"45": a, "135": a})

    def test_alignment_pair_matrix(self):
        def make(stroke):
            c=RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"]=[("0,0","1000,0")]
            for z in list(c.grid)[3:94]:
                c.grid[z]["sparse infill"]=[stroke]
            return c.result()
        a,b=make(("0,0","1000,1000")),make(("0,0","1000,-1000"))
        n={"omitted":a,"0":a,"1":b}
        q={"omitted":a,"0":a,"1":a}
        report=alignment_pair_matrix(n,q)
        self.assertEqual(len(report["native_response"]["0/1"]["changed_sparse_z_um"]),91)
        self.assertEqual(report["wasm_response"]["0/1"]["changed_sparse_z_um"],[])
        self.assertEqual(report["same_setting"]["0"]["by_role"]["sparse infill"]["ordered_match"],91)
        b[3]["roles"]["sparse infill"]=fingerprint([])
        with self.assertRaises(AssertionError):
            alignment_pair_matrix(n,q)

    def test_template_pair_matrix(self):
        def make(stroke):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            c.grid[200]["sparse infill"] = [stroke]
            return c.result()
        a, b = make(("0,0","1000,1000")), make(("0,0","1000,-1000"))
        native = {"clear45": a, "clear135": b, "list45": b}
        wasm = {"clear45": a, "clear135": a, "list45": b}
        result = template_pair_matrix(native, wasm)
        self.assertEqual(len(result["cross_engine"]), 9)
        self.assertEqual(result["cross_engine"]["list45/list45"]["by_role"]["sparse infill"],
                         {"ordered_match": 1, "both_empty": 99})
        self.assertEqual(result["native_response"]["clear135"]["changed_sparse_z_um"], [200])
        self.assertEqual(result["wasm_response"]["clear135"]["changed_sparse_z_um"], [])
        b[0]["roles"]["outer wall"] = fingerprint([("0,0","2000,0")])
        with self.assertRaises(AssertionError):
            template_pair_matrix(native, wasm)

    def test_solid_pair_matrix(self):
        def make(stroke):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            for role in ("sparse infill", "top surface", "bottom surface"):
                c.grid[200][role] = [("0,0","1000,0")]
            c.grid[200]["internal solid infill"] = [stroke]
            return c.result()
        a = make(("0,0","1000,1000"))
        b = make(("0,0","1000,-1000"))
        matrix = solid_pair_matrix({"45": a, "135": b}, {"45": b, "135": a})
        self.assertEqual(matrix["cross_engine"]["45/135"]["by_role"]["internal solid infill"]["ordered_match"], 1)
        self.assertEqual(matrix["native_response"]["by_role"]["internal solid infill"]["coordinate_or_segmentation_difference"], 1)
        self.assertEqual(matrix["wasm_response"]["by_role"]["sparse infill"]["ordered_match"], 1)
        b[0]["roles"]["top surface"] = fingerprint([])
        with self.assertRaises(AssertionError):
            solid_pair_matrix({"45": a, "135": b}, {"45": a, "135": a})


    def test_skin_pair_matrix(self):
        def make(top,bottom):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            c.grid[200]["sparse infill"] = [("0,0","1000,0")]
            c.grid[200]["bottom surface"] = [bottom]
            c.grid[20000]["top surface"] = [top]
            return c.result()
        a,b = ("0,0","1000,0"),("0,0","0,1000")
        grids = {"automatic":make(a,a),"top0":make(b,a),"bottom0":make(a,b)}
        report = skin_pair_matrix(grids,grids)
        self.assertEqual(len(report["cross_engine"]),9)
        self.assertEqual(report["native_response"]["top0"]["by_role"]["top surface"]["coordinate_or_segmentation_difference"],1)
        self.assertEqual(report["native_response"]["top0"]["by_role"]["bottom surface"]["ordered_match"],1)
        self.assertEqual(report["wasm_response"]["bottom0"]["by_role"]["bottom surface"]["coordinate_or_segmentation_difference"],1)
        self.assertEqual(skin_process({"solid_infill_direction":"45"},"top0"),
                         {"solid_infill_direction":"45","top_layer_direction":"0","bottom_layer_direction":"-1"})
        grids["top0"][-1]["roles"]["top surface"] = fingerprint([])
        with self.assertRaises(AssertionError):
            skin_pair_matrix(grids,grids)

    def test_solid_template_pair_matrix(self):
        def make(stroke):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            for role in ("sparse infill", "top surface", "bottom surface"):
                c.grid[200][role] = [("0,0","1000,0")]
            c.grid[200]["internal solid infill"] = [stroke]
            return c.result()
        a, b = make(("0,0","1000,1000")), make(("0,0","1000,-1000"))
        report = solid_template_pair_matrix({"clear":a,"list":b}, {"clear":a,"list":a})
        self.assertEqual(len(report["cross_engine"]), 4)
        self.assertEqual(report["native_response"]["list"]["by_role"]["internal solid infill"]["coordinate_or_segmentation_difference"], 1)
        self.assertEqual(report["wasm_response"]["list"]["by_role"]["internal solid infill"]["ordered_match"], 1)
        self.assertEqual(report["native_response"]["list"]["by_role"]["sparse infill"]["ordered_match"], 1)
        self.assertEqual(solid_template_process({"solid_infill_direction":"45"}, "list"),
                         {"solid_infill_direction":"45","solid_infill_rotate_template":"0,30"})
        b[0]["roles"]["internal solid infill"] = fingerprint([])
        with self.assertRaises(AssertionError):
            solid_template_pair_matrix({"clear":a,"list":b}, {"clear":a,"list":a})

    def test_rectangular_pair_matrix(self):
        def make(stroke):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            c.grid[200]["sparse infill"] = [stroke]
            return c.result()
        a,b = make(("0,0","1000,1000")),make(("0,0","1000,500"))
        grids = {"45":a,"135":a,"30":b}
        report = rectangular_pair_matrix(grids,grids)
        self.assertEqual(len(report["cross_engine"]),9)
        self.assertEqual(report["wasm_response"]["135"]["by_role"]["sparse infill"]["ordered_match"],1)
        self.assertEqual(report["native_response"]["30"]["by_role"]["sparse infill"]["coordinate_or_segmentation_difference"],1)
        b[0]["roles"]["sparse infill"] = fingerprint([])
        with self.assertRaises(AssertionError):
            rectangular_pair_matrix(grids,grids)

    def test_intermediate_grid_pair(self):
        c = RoleCensus()
        for z in c.grid:
            c.grid[z]["outer wall"] = [("0,0","1000,0")]
        for role in ("sparse infill","internal solid infill","top surface","bottom surface"):
            c.grid[200][role] = [("0,0","1000,1000")]
        a,b = c.result(),c.result()
        b[0]["roles"]["sparse infill"] = fingerprint([("0,0","1000,500")])
        grids = {"45":a,"135":b}
        report = skin_pair_matrix(grids,grids,labels=("45","135"),baseline="45")
        self.assertEqual(len(report["cross_engine"]),4)
        self.assertEqual(report["native_response"]["135"]["by_role"]["sparse infill"]["coordinate_or_segmentation_difference"],1)
        b[0]["roles"]["sparse infill"] = fingerprint([])
        with self.assertRaises(AssertionError):
            skin_pair_matrix(grids,grids,labels=("45","135"),baseline="45")
        for width in (0,21,19.5,True):
            with self.assertRaises(AssertionError):
                rectangle_source(b"",width)

    def test_rectangle_mismatch_summary_keeps_opposite_count_changes(self):
        def make(reverse):
            c = RoleCensus()
            for z in c.grid:
                c.grid[z]["outer wall"] = [("0,0","1000,0")]
            for z in (200,400):
                c.grid[z]["sparse infill"] = [("0,0","1000,1000")]
            c.grid[400 if reverse else 200]["sparse infill"].append(("0,0","0,1000"))
            c.grid[600]["sparse infill"] = [("0,0","1000,0" if reverse else "0,1000")]
            return c.result()
        a,b = make(False),make(True)
        matrix = skin_pair_matrix({"45":a,"135":b},{"45":b,"135":b},
                                  labels=("45","135"),baseline="45",
                                  required_roles=("sparse infill",))
        report = dict(status="DIAGNOSTIC_ONLY",parity_pass=False,printer_ready=False,
                      dimensions_mm=[20,16,20],source_stl_sha256="test",
                      browser_run=1,browser_artifact=2,limits="synthetic",**matrix)
        summary = rectangle_mismatch_summary(report)
        q = summary["cross_engine"]["45/45"]["mismatch_counts_by_role"]["sparse infill"]
        self.assertEqual(q["mismatch_z_um"], [200,400,600])
        self.assertEqual(q["count_change_rows"],2)
        self.assertEqual(q["sum_abs_count_delta"],2)
        self.assertEqual([r["delta"] for r in q["count_changes"]],[-1,1])
        self.assertEqual(summary["cross_engine"]["135/135"]["mismatch_counts_by_role"],{})
        self.assertEqual(summary["wasm_response"]["135"]["mismatch_counts_by_role"],{})
        self.assertEqual(len(matrix["cross_engine"]["45/45"]["rows"]),800)
        self.assertFalse(summary["parity_pass"])
        self.assertFalse(summary["printer_ready"])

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
    parser.add_argument("--shape", type=Path)
    parser.add_argument("--grid-angle-candidate", type=Path)
    parser.add_argument("--explicit-angles", type=Path)
    parser.add_argument("--grid-template", type=Path)
    parser.add_argument("--alignment-witness", type=Path)
    parser.add_argument("--native-template-candidate", type=Path)
    parser.add_argument("--solid-witness", type=Path)
    parser.add_argument("--skin-witness", type=Path)
    parser.add_argument("--solid-template-witness", type=Path)
    parser.add_argument("--rectangle-witness", type=Path)
    parser.add_argument("--rectangle-width", type=int, choices=(19,16))
    parser.add_argument("--rectangle-report-file", type=Path,
                        help="Write full rectangle report to this file, print count summary only")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        result = unittest.TextTestRunner(verbosity=2).run(
            unittest.defaultTestLoader.loadTestsFromTestCase(TestFingerprints))
        raise SystemExit(not result.wasSuccessful())
    if not args.root or not args.witness:
        parser.error("--root and --witness required")
    if args.alignment_witness:
        if not (args.explicit_angles and args.grid_template) or args.grid_angle_candidate or args.native_template_candidate:
            parser.error("--alignment-witness requires angle and template witnesses")
        print(json.dumps(compare_model_alignment(args.root,args.witness,args.explicit_angles,
                                                 args.grid_template,args.alignment_witness),
                         indent=2,allow_nan=False))
        raise SystemExit(0)
    if args.rectangle_report_file and not args.rectangle_witness:
        parser.error("--rectangle-report-file requires --rectangle-witness")
    if args.rectangle_witness:
        if not (args.explicit_angles and args.grid_template):
            parser.error("--rectangle-witness requires angle and template witnesses")
        report = compare_rectangle(args.root,args.witness,args.explicit_angles,
                                   args.grid_template,args.rectangle_witness,args.rectangle_width)
        if args.rectangle_report_file:
            with args.rectangle_report_file.open("x", encoding="utf-8") as output:
                json.dump(report,output,indent=2,allow_nan=False)
                output.write("\n")
            report = rectangle_mismatch_summary(report)
        print(json.dumps(report,indent=2,allow_nan=False))
        raise SystemExit(0)
    if args.solid_template_witness:
        if not (args.explicit_angles and args.grid_template and args.solid_witness and args.skin_witness) or args.grid_angle_candidate or args.native_template_candidate:
            parser.error("--solid-template-witness requires angle, grid template, solid and skin witnesses")
        print(json.dumps(compare_solid_template(args.root,args.witness,args.explicit_angles,
                                                args.grid_template,args.solid_witness,args.skin_witness,args.solid_template_witness),
                         indent=2,allow_nan=False))
        raise SystemExit(0)
    if args.skin_witness:
        if not (args.explicit_angles and args.grid_template and args.solid_witness) or args.grid_angle_candidate or args.native_template_candidate:
            parser.error("--skin-witness requires angle, template and solid witnesses")
        print(json.dumps(compare_skin_direction(args.root,args.witness,args.explicit_angles,
                                                args.grid_template,args.solid_witness,args.skin_witness),
                         indent=2,allow_nan=False))
        raise SystemExit(0)
    if args.solid_witness:
        if not (args.explicit_angles and args.grid_template) or args.grid_angle_candidate or args.native_template_candidate:
            parser.error("--solid-witness requires angle and template witnesses only")
        print(json.dumps(compare_solid_direction(args.root, args.witness, args.explicit_angles,
                                                 args.grid_template, args.solid_witness), indent=2, allow_nan=False))
        raise SystemExit(0)
    if args.explicit_angles and not args.grid_angle_candidate:
        parser.error("--explicit-angles requires --grid-angle-candidate")
    if bool(args.grid_template) != bool(args.native_template_candidate) or (
            args.grid_template and not (args.grid_angle_candidate and args.explicit_angles)):
        parser.error("template comparison requires both template files and angle comparison")
    if args.grid_angle_candidate:
        print(json.dumps(compare_grid_angle(args.root,args.witness,args.grid_angle_candidate,
                                          args.explicit_angles,args.grid_template,
                                          args.native_template_candidate), indent=2, allow_nan=False))
    else:
        print(json.dumps(compare(args.root,args.witness,args.resolution,args.shape), indent=2, allow_nan=False))
