#!/usr/bin/env python3
"""Offline exact-source Core wrapper and fail-closed native geometry controls."""
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
from wrap_overhang_shelf_3mf import (source_faces, wrap, compare_faces, CORE_NS, BUILD_TRANSFORM)

source = Path(sys.argv[1])
faces = source_faces(source)
with tempfile.TemporaryDirectory() as folder:
    out = Path(folder) / "shelf.3mf"
    wrap(source, out)
    with ZipFile(out) as z:
        assert set(z.namelist()) == {"[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"}
        root = ET.fromstring(z.read("3D/3dmodel.model"))
    ns = {"c": CORE_NS}
    assert root.attrib["unit"] == "millimeter"
    build = root.findall("c:build/c:item", ns)
    assert len(build) == 1 and build[0].attrib == {"objectid": "1", "transform": BUILD_TRANSFORM}
    points = [tuple(float(v.attrib[k]) for k in "xyz") for v in root.findall(".//c:vertex", ns)]
    actual = [tuple(points[int(t.attrib[k])] for k in ("v1","v2","v3")) for t in root.findall(".//c:triangle", ns)]
    assert actual == faces
    placed = [tuple(tuple(v+d for v,d in zip(p,(128,128,0))) for p in f) for f in faces]
    compare_faces(faces, list(reversed(placed)))
    for altered in (placed[:-1], [tuple(reversed(placed[0])), *placed[1:]], faces,
                    [placed[1], *placed[1:]]):
        try:
            compare_faces(faces, altered)
        except ValueError:
            pass
        else:
            raise AssertionError("invalid export accepted")
    corrupted = Path(folder) / "changed.stl"
    data = bytearray(source.read_bytes())
    data[0] ^= 1
    corrupted.write_bytes(data)
    try:
        wrap(corrupted, Path(folder) / "changed.3mf")
    except ValueError:
        pass
    else:
        raise AssertionError("changed source accepted")
print("PASS: Core faces and placement, missing/duplicated/flipped/shifted facet and source-hash refusal")
