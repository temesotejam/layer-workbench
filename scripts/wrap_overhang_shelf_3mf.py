#!/usr/bin/env python3
"""Exact shared shelf -> explicit Core 3MF, then audit native STL export.

Diagnostic geometry only: not an Orca project, G-code parity or print approval.
"""
import argparse
from collections import Counter
import hashlib
import math
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from verify_native_exported_stl import read_triangles
from wrap_parity_cube_3mf import CONTENT_TYPES, RELS, CORE_NS, BUILD_TRANSFORM

SOURCE_SHA256 = "fa7ab876055fde982345885a608853f0d90bd446ab8b98c93e9c7366812ea402"


def source_faces(path):
    if path.stat().st_size != 1284 or hashlib.sha256(path.read_bytes()).hexdigest() != SOURCE_SHA256:
        raise ValueError("not the exact historical 24-triangle shelf STL")
    faces = read_triangles(path)
    if len(faces) != 24:
        raise ValueError("unexpected shelf triangle count")
    return faces


def wrap(source, output):
    faces = source_faces(source)
    vertices = list(dict.fromkeys(p for face in faces for p in face))
    if len(vertices) != 14:
        raise ValueError("unexpected shelf vertex count")
    indices = {p: i for i, p in enumerate(vertices)}
    ET.register_namespace("", CORE_NS)
    tag = lambda name: f"{{{CORE_NS}}}{name}"
    model = ET.Element(tag("model"), {"unit": "millimeter"})
    resources = ET.SubElement(model, tag("resources"))
    obj = ET.SubElement(resources, tag("object"), {"id": "1", "type": "model"})
    mesh = ET.SubElement(obj, tag("mesh"))
    verts = ET.SubElement(mesh, tag("vertices"))
    for p in vertices:
        ET.SubElement(verts, tag("vertex"), dict(zip("xyz", map(lambda v: str(int(v)), p))))
    triangles = ET.SubElement(mesh, tag("triangles"))
    for face in faces:
        ET.SubElement(triangles, tag("triangle"), dict(zip(("v1", "v2", "v3"), (str(indices[p]) for p in face))))
    build = ET.SubElement(model, tag("build"))
    ET.SubElement(build, tag("item"), {"objectid": "1", "transform": BUILD_TRANSFORM})
    with ZipFile(output, "x") as z:
        for name, data in (("[Content_Types].xml", CONTENT_TYPES), ("_rels/.rels", RELS),
                           ("3D/3dmodel.model", ET.tostring(model, encoding="utf-8", xml_declaration=True))):
            info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            z.writestr(info, data)
    print("PASS: exact shelf wrapped at 128,128,0; source SHA256", SOURCE_SHA256)


def oriented_face(face):
    # Integer design coordinates; do not allow a flip or a moved vertex.
    pts = []
    for p in face:
        if not all(math.isfinite(v) and abs(v-round(v)) <= 0.0005 for v in p):
            raise ValueError("native vertex outside integer fixture tolerance")
        pts.append(tuple(round(v) for v in p))
    if len(set(pts)) != 3:
        raise ValueError("degenerate native facet")
    return min(tuple(pts[i:]+pts[:i]) for i in range(3))


def compare_faces(source, exported):
    expected = Counter(oriented_face([tuple(v+d for v,d in zip(p,(128,128,0))) for p in f]) for f in source)
    observed = Counter(oriented_face(f) for f in exported)
    if len(source) != 24 or len(exported) != 24 or observed != expected:
        raise ValueError("native export differs in placed oriented facets")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--stl", type=Path, required=True)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--export-dir", type=Path)
    args = p.parse_args()
    if args.output:
        wrap(args.stl, args.output)
    else:
        files = list(args.export_dir.rglob("*.stl"))
        if len(files) != 1:
            raise ValueError("expected exactly one native STL export")
        compare_faces(source_faces(args.stl), read_triangles(files[0]))
        print("PASS: all 24 oriented shelf facets preserved at explicit placement; not G-code parity")


if __name__ == "__main__":
    main()
