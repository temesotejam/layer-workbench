#!/usr/bin/env python3
"""Independent two-object Core fixture: asymmetric triangular prism and cube.

Test-only, not OrcaSlicer project metadata or print approval. The prism is
listed first but placed to the right, with a nonzero local XY origin.
"""
import argparse
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo
from xml.etree import ElementTree as ET

from make_3mf_two_build_fixture import CONTENT_TYPES, RELS, TRIANGLES, VERTICES

PRISM_VERTICES = ((2,1,0),(12,1,0),(2,7,0),(2,1,10),(12,1,10),(2,7,10))
PRISM_FACES = ((0,2,1),(3,4,5),(0,1,4),(0,4,3),
               (1,2,5),(1,5,4),(2,0,3),(2,3,5))


def mesh(oid, points, faces):
    vertices = ''.join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x,y,z in points)
    triangles = ''.join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a,b,c in faces)
    return (f'<object id="{oid}" type="model"><mesh><vertices>{vertices}'
            f'</vertices><triangles>{triangles}</triangles></mesh></object>')


def pentagonal_prism():
    return convex_prism(((1,2),(13,2),(15,7),(9,12),(1,8)), 12)


def convex_prism(ring, height):
    # Independent strictly convex CCW ring, with nonzero local origin.
    n = len(ring)
    points = tuple((x,y,z) for z in (0,height) for x,y in ring)
    faces = [(0,i+1,i) for i in range(1,n-1)]
    faces += [(n,n+i,n+i+1) for i in range(1,n-1)]
    for i in range(n):
        j = (i+1) % n
        faces.extend(((i,j,n+j),(i,n+j,n+i)))
    return points, faces


def tapered_fixture(bottom, top, height):
    """Two different convex rings, outward triangles, no mesh repair needed."""
    if len(bottom) != len(top):
        raise ValueError("mismatched rings")
    _, faces = convex_prism(bottom, height)
    return tuple((x,y,0) for x,y in bottom) + tuple((x,y,height) for x,y in top), faces


def multilevel_square(half_widths, heights, center=(0,0)):
    """Independent three-ring closed convex fixture; outward triangles."""
    cx, cy = center
    points = tuple((cx+x, cy+y, z) for r,z in zip(half_widths, heights)
                   for x,y in ((-r,-r),(r,-r),(r,r),(-r,r)))
    faces = [(0,2,1),(0,3,2)]
    for k in (0,4):
        for i in range(4):
            j = (i+1) % 4
            faces.extend(((k+i,k+j,k+4+j),(k+i,k+4+j,k+4+i)))
    faces.extend(((8,9,10),(8,10,11)))
    return points, faces


def concave_l_prism(width, depth, arm_x, arm_y, height, opposite=False):
    """Independent L outline, caps triangulated from the reentrant vertex."""
    ring = ((0,0),(width,0),(width,arm_y),(arm_x,arm_y),(arm_x,depth),(0,depth))
    if opposite:
        ring = tuple((-x,-y) for x,y in ring)
    points = tuple((x,y,z) for z in (0,height) for x,y in ring)
    cap = ((3,4,5),(3,5,0),(3,0,1),(3,1,2))
    faces = [(a,c,b) for a,b,c in cap] + [(a+6,b+6,c+6) for a,b,c in cap]
    for i in range(6):
        j = (i+1) % 6
        faces.extend(((i,j,j+6),(i,j+6,i+6)))
    return points, faces


def rectangular_hole_prism(width, depth, x0, x1, y0, y1, height):
    """Closed, outward-oriented rectangular annulus; CI-only."""
    outer = ((0,0),(width,0),(width,depth),(0,depth))
    inner = ((x0,y0),(x1,y0),(x1,y1),(x0,y1))
    points = tuple((x,y,z) for ring in (outer,inner) for z in (0,height) for x,y in ring)
    faces = []
    def quad(a,b,c,d):
        faces.extend(((a,b,c),(a,c,d)))
    for i in range(4):
        j = (i+1)%4
        quad(4+i,4+j,12+j,12+i)
        quad(i,8+i,8+j,j)
        quad(i,j,4+j,4+i)
        quad(8+i,12+i,12+j,8+j)
    return points, faces


def make_file(destination, pentagon=False, hexagon=False, quarter_grid=False, three_builds=False, four_builds=False, eight_builds=False, sloped=False, multilevel=False, concave=False, rectangular_hole=False):
    four_builds = four_builds or eight_builds
    # Both meshes have positive volume; do not depend on native repair.
    cube = mesh(1, VERTICES, [(a,c,b) for a,b,c in TRIANGLES])
    if quarter_grid:
        prism = mesh(2, *convex_prism(((-3.25,2),(5,-1.25),(12.5,3),(13,9.25),(6,14),(-2,10)), 15.25))
    elif hexagon:
        prism = mesh(2, *convex_prism(((-3,2),(5,-1),(12,3),(13,9),(6,14),(-2,10)), 15))
    else:
        prism = mesh(2, *pentagonal_prism()) if pentagon else mesh(2, PRISM_VERTICES, PRISM_FACES)
    if sloped:
        # Independently authored triangular and square frusta. Both have
        # nonvertical sides and the same face counts as the original pair.
        prism = mesh(2, *tapered_fixture(((2,1),(14,1),(2,11)),
                                        ((4,3),(10,3),(4,8)), 12))
        cube = mesh(1, *tapered_fixture(((0,0),(16,0),(16,16),(0,16)),
                                       ((4,4),(12,4),(12,12),(4,12)), 14))
    if multilevel:
        prism = mesh(2, *multilevel_square((4,8,4), (0,6,12)))
        cube = mesh(1, *multilevel_square((5,9,6), (0,7,14), (8,8)))
    if concave:
        prism = mesh(2, *concave_l_prism(14,12,6,5,12))
        cube = mesh(1, *concave_l_prism(16,14,7,6,14, opposite=True))
    if rectangular_hole:
        prism = mesh(2, *rectangular_hole_prism(20,16,4,12,3,9,12))
        cube = mesh(1, *rectangular_hole_prism(18,20,5,13,6,14,14))
    target_xy = '150.5 90.25' if quarter_grid else '150 90'
    fixed_xy = '90.25 89.5' if quarter_grid else '90 90'
    third = mesh(3, *pentagonal_prism()) if three_builds or four_builds else ''
    third_item = '<item objectid="3" transform="1 0 0 0 1 0 0 0 1 175 165 0"/>' if three_builds or four_builds else ''
    fourth = mesh(4, *convex_prism(((-2,1),(8,1),(2,9)), 8)) if four_builds else ''
    fourth_item = '<item objectid="4" transform="1 0 0 0 1 0 0 0 1 55 175 0"/>' if four_builds else ''
    # Four additional independent triangular meshes, varied heights and anchors.
    extra_specs = ((5, 40, 40, 6), (6, 110, 35, 7),
                   (7, 190, 35, 9), (8, 115, 175, 10)) if eight_builds else ()
    extras = ''.join(mesh(oid, *convex_prism(((-2,1),(8,1),(2,9)), h))
                     for oid,x,y,h in extra_specs)
    extra_items = ''.join(f'<item objectid="{oid}" transform="1 0 0 0 1 0 0 0 1 {x} {y} 0"/>'
                          for oid,x,y,h in extra_specs)
    model = ('<?xml version="1.0" encoding="UTF-8"?>'
             '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
             f'<resources>{cube}{prism}{third}{fourth}{extras}</resources><build>'
             f'<item objectid="2" transform="1 0 0 0 1 0 0 0 1 {target_xy} 0"/>'
             f'<item objectid="1" transform="1 0 0 0 1 0 0 0 1 {fixed_xy} 0"/>'
             f'{third_item}{fourth_item}{extra_items}</build></model>')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w", compression=ZIP_STORED) as archive:
        for name, data in (("[Content_Types].xml", CONTENT_TYPES),
                           ("_rels/.rels", RELS), ("3D/3dmodel.model", model)):
            info = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_STORED
            info.create_system = 3
            archive.writestr(info, data.encode("utf-8"))


def repack_file(source, destination, deflate=False, xml_layout=False):
    """Test-only: change ZIP order/date, optionally reserialize model XML."""
    if source.resolve() == destination.resolve():
        raise ValueError("repack requires a separate destination")
    expected = {"[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"}
    with ZipFile(source, "r") as original:
        names = original.namelist()
        if len(names) != 3 or set(names) != expected or original.testzip() is not None:
            raise ValueError("unexpected synthetic Core package")
        parts = [(name, original.read(name)) for name in reversed(names)]
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w", compression=ZIP_STORED) as archive:
        for name, data in parts:
            info = ZipInfo(name, (2024, 2, 3, 4, 5, 6))
            info.compress_type = ZIP_DEFLATED if deflate else ZIP_STORED
            info.create_system = 3
            if xml_layout and name == "3D/3dmodel.model":
                ET.register_namespace("", "http://schemas.microsoft.com/3dmanufacturing/core/2015/02")
                root = ET.fromstring(data)
                for element in root.iter():
                    attributes = list(element.attrib.items())[::-1]
                    element.attrib.clear()
                    element.attrib.update(attributes)
                ET.indent(root, space="  ")
                data = ET.tostring(root, encoding="utf-8")
            archive.writestr(info, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    counts = parser.add_mutually_exclusive_group()
    counts.add_argument('--three-builds', action='store_true', help='Three distinct direct meshes, diagnostic only')
    counts.add_argument('--four-builds', action='store_true', help='Four distinct direct meshes, diagnostic only')
    counts.add_argument('--eight-builds', action='store_true', help='Eight distinct direct meshes, diagnostic only')
    parser.add_argument('--quarter-grid', action='store_true', help='Independent fractional vertex fixture')
    parser.add_argument('--hexagon', action='store_true', help='Third independent test-only fixture')
    parser.add_argument('--sloped', action='store_true', help='Two tapered convex meshes, geometry diagnostics only')
    parser.add_argument('--multilevel', action='store_true', help='Two three-ring convex meshes, CI-only diagnostic')
    parser.add_argument('--concave', action='store_true', help='Two independent orthogonal L meshes, CI-only diagnostic')
    parser.add_argument('--rectangular-hole', action='store_true', help='Two rectangular through-hole meshes, CI-only')
    parser.add_argument('--pentagon', action='store_true', help='Independent alternate test fixture')
    parser.add_argument('--repack-source', type=Path, help='Repack an independently generated test fixture')
    parser.add_argument('--deflate', action='store_true', help='Compress all parts of the repack')
    parser.add_argument('--xml-layout', action='store_true', help='Reserialize only the Core model XML')
    args = parser.parse_args()
    if (args.deflate or args.xml_layout) and not args.repack_source:
        parser.error('--deflate and --xml-layout require --repack-source')
    if sum((args.pentagon, args.hexagon, args.quarter_grid)) > 1:
        parser.error('shape flags are mutually exclusive')
    if (args.sloped or args.multilevel or args.concave or args.rectangular_hole) and (args.pentagon or args.hexagon or args.quarter_grid or args.three_builds or args.four_builds or args.eight_builds or args.repack_source or sum((args.sloped, args.multilevel, args.concave, args.rectangular_hole)) > 1):
        parser.error('--sloped, --multilevel, --concave and --rectangular-hole are separate fixtures')
    if args.repack_source:
        if args.pentagon or args.hexagon or args.quarter_grid or args.three_builds or args.four_builds or args.eight_builds:
            parser.error('shape flags and --repack-source are mutually exclusive')
        repack_file(args.repack_source, args.output, args.deflate, args.xml_layout)
    else:
        make_file(args.output, args.pentagon, args.hexagon, args.quarter_grid, args.three_builds, args.four_builds, args.eight_builds, args.sloped, args.multilevel, args.concave, args.rectangular_hole)
