#!/usr/bin/env python3
"""Independent two-object Core fixture: asymmetric triangular prism and cube.

Test-only, not OrcaSlicer project metadata or print approval. The prism is
listed first but placed to the right, with a nonzero local XY origin.
"""
import argparse
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from make_3mf_two_build_fixture import CONTENT_TYPES, RELS, TRIANGLES, VERTICES

PRISM_VERTICES = ((2,1,0),(12,1,0),(2,7,0),(2,1,10),(12,1,10),(2,7,10))
PRISM_FACES = ((0,2,1),(3,4,5),(0,1,4),(0,4,3),
               (1,2,5),(1,5,4),(2,0,3),(2,3,5))


def mesh(oid, points, faces):
    vertices = ''.join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x,y,z in points)
    triangles = ''.join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a,b,c in faces)
    return (f'<object id="{oid}" type="model"><mesh><vertices>{vertices}'
            f'</vertices><triangles>{triangles}</triangles></mesh></object>')


def make_file(destination):
    # Both meshes have positive volume; do not depend on native repair.
    cube = mesh(1, VERTICES, [(a,c,b) for a,b,c in TRIANGLES])
    prism = mesh(2, PRISM_VERTICES, PRISM_FACES)
    model = ('<?xml version="1.0" encoding="UTF-8"?>'
             '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
             f'<resources>{cube}{prism}</resources><build>'
             '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 150 90 0"/>'
             '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 90 90 0"/>'
             '</build></model>')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w", compression=ZIP_STORED) as archive:
        for name, data in (("[Content_Types].xml", CONTENT_TYPES),
                           ("_rels/.rels", RELS), ("3D/3dmodel.model", model)):
            info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_STORED
            info.create_system = 3
            archive.writestr(info, data.encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    make_file(parser.parse_args().output)
