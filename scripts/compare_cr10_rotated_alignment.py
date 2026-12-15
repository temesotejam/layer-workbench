"""Native rotated CR-10 diagnostic; no production or print approval."""
import argparse
import hashlib
import json
import math
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

from wrap_parity_cube_3mf import make_model, CORE_NS, CONTENT_TYPES, RELS, SOURCE_SHA256
from compare_cr10_role_strokes import RoleCensus, ROLES, validate, compare_coverage, coverage_summary, classify
from compare_gcode import canonical, gcode_feature_context, extrusion_move_metrics
from verify_native_exported_stl import read_triangles

C = math.cos(math.pi / 6)
S = math.sin(math.pi / 6)
TX, TY = 138-10*C+10*S, 138-10*S-10*C
MATRIX = [C,S,0,-S,C,0,0,0,1,TX,TY,0]


def prepare(root):
    model = ET.fromstring(make_model((root/"parity-cube.stl").read_bytes()))
    item = model.find(f"{{{CORE_NS}}}build/{{{CORE_NS}}}item")
    item.set("transform", " ".join(map(str,MATRIX)))
    with ZipFile(root/"parity-cube-rotated.3mf","x",compression=ZIP_DEFLATED) as z:
        for name,data in (("[Content_Types].xml",CONTENT_TYPES),("_rels/.rels",RELS),
                          ("3D/3dmodel.model",ET.tostring(model,encoding="utf-8",xml_declaration=True))):
            z.writestr(name,data)


def verify_geometry(root):
    paths = list((root/"native-rotated-export").rglob("*.stl"))
    assert len(paths)==1
    faces = read_triangles(paths[0])
    assert len(faces)==12
    expected = [(C*x-S*y+TX,S*x+C*y+TY,z)
                for x in (0,20) for y in (0,20) for z in (0,20)]
    seen = set()
    for face in faces:
        indices = []
        for p in face:
            matches = [i for i,q in enumerate(expected) if math.dist(p,q)<0.002]
            assert len(matches)==1, "Native rotation/placement mismatch"
            indices.append(matches[0])
        assert len(set(indices))==3
        seen.update(indices)
    assert len(seen)==8


class OrientationCensus(RoleCensus):
    def __init__(self):
        super().__init__()
        self.bins = [0.0]*18

    def add(self,z,start,end,feature=None):
        super().add(z,start,end,feature)
        if feature != "sparse infill":
            return
        dx,dy = (float(end[k]-start[k]) for k in ("X","Y"))
        length = math.hypot(dx,dy)
        if length>=2:
            i = math.floor((math.degrees(math.atan2(dy,dx))%90+2.5)/5)%18
            self.bins[i]+=length

    def orientation(self):
        return [math.floor(x*1000+0.5) for x in self.bins]


def response(a,b):
    validate(a)
    validate(b)
    for grid in (a,b):
        assert sum(l["roles"]["sparse infill"]["strokes"]>0 for l in grid)==91
    for x,y in zip(a,b):
        for role in ("outer wall","inner wall"):
            assert x["roles"][role]==y["roles"][role], "Flag changed wall control"
    return [x["z_um"] for x,y in zip(a,b)
            if classify(x["roles"]["sparse infill"],y["roles"]["sparse infill"])
            not in ("ordered_match","both_empty")]


def compare(root,witness):
    verify_geometry(root)
    raw = json.loads(witness.read_text())
    assert (raw["schema"],raw["version"],raw["api"])==(1,"2.5.0","0.7.0")
    assert raw["native_desktop_parity"] is False and raw["printer_ready"] is False
    assert raw["source_stl_sha256"]==SOURCE_SHA256 and raw["rotationDegrees"]==30
    expected = [C,S,0,0,-S,C,0,0,0,0,1,0,TX-128,TY-128,0,1]
    assert len(raw["viewerElements"])==16
    assert all(abs(a-b)<1e-9 for a,b in zip(raw["viewerElements"],expected))
    assert set(raw["cases"])=={"0","1"}
    assert raw["cases"]["1"]["process"]=={**raw["cases"]["0"]["process"],"align_infill_direction_to_model":"1"}
    assert raw["cases"]["0"]["process"]["align_infill_direction_to_model"]=="0"
    base = json.loads((root/"native-profiles/process.json").read_text())
    assert base["infill_direction"]=="45" and base["sparse_infill_pattern"]=="grid"
    assert not base.get("sparse_infill_rotate_template")
    native,wasm,report = {},{},{}
    for flag in ("0","1"):
        p = json.loads((root/f"native-profiles/process-align-{flag}.json").read_text())
        assert p=={**base,"align_infill_direction_to_model":flag}
        case = raw["cases"][flag]
        path = root/f"native-rotated-{flag}-gcode/plate_1.gcode"
        assert 1024<=path.stat().st_size<=20_000_000
        census,stats = OrientationCensus(),{}
        m = extrusion_move_metrics(canonical(path),gcode_feature_context(path),
                                   feature_z_stats=stats,stroke_census=census)
        assert m[0]>=100 and m[4] is not None
        assert census.moves+census.short==sum(v["moves"] for (r,z),v in stats.items() if r in ROLES)
        native[flag],wasm[flag] = census.result(),case["layers"]
        validate(native[flag])
        validate(wasm[flag])
        coverage = coverage_summary(compare_coverage(census,case,native[flag]))
        assert coverage["active_strata"]==300
        n,w = census.orientation(),case["orientation_um"]
        assert len(w)==18 and all(type(x) is int and x>=0 for x in w)
        assert sum(n)>0 and sum(w)>0
        report[flag] = {"coverage":coverage,"native_orientation_um":n,"wasm_orientation_um":w,
                        "native_gcode_sha256":hashlib.sha256(path.read_bytes()).hexdigest(),
                        "wasm_gcode_sha256":case["decoded_gcode_utf8_sha256"]}
    return {"status":"DIAGNOSTIC_ONLY","parity_pass":False,"printer_ready":False,
            "browser_run":49642115905,"browser_artifact":16928678678,
            "native_changed_sparse_z_um":response(native["0"],native["1"]),
            "wasm_changed_sparse_z_um":response(wasm["0"],wasm["1"]),
            "cases":report,"limits":"Core 3MF native vs STL instance WASM; different full/restricted profiles. Planar G1 only."}


def self_test():
    from decimal import Decimal
    for angle,bin_index in ((45,9),(75,15),(135,9),(165,15)):
        c=OrientationCensus()
        c.add(Decimal("0.2"),{"X":Decimal(0),"Y":Decimal(0)},
              {"X":Decimal(str(10*math.cos(math.radians(angle)))),
               "Y":Decimal(str(10*math.sin(math.radians(angle))))},"sparse infill")
        assert c.orientation()[bin_index]==10000 and sum(c.orientation())==10000
    assert abs(C*C+S*S-1)<1e-12
    assert abs(C*10-S*10+TX-138)<1e-12
    assert abs(S*10+C*10+TY-138)<1e-12
    print("PASS: rotated transform and orientation controls")


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("mode",choices=("prepare","compare","self-test"))
    p.add_argument("--root",type=Path)
    p.add_argument("--witness",type=Path)
    a=p.parse_args()
    if a.mode=="self-test":
        self_test()
    elif a.mode=="prepare":
        prepare(a.root)
    else:
        print(json.dumps(compare(a.root,a.witness),indent=2,allow_nan=False))
