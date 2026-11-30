#!/usr/bin/env python3
"""Generate a small independent 3MF Core scene with two selectable build items.

Synthetic 20 mm cube at two translations. Not an OrcaSlicer project fixture
or evidence of desktop/WASM model hierarchy parity.
"""
import argparse
import re
from math import cos, radians, sin
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

TRIANGLES = (
    (0, 1, 2), (0, 2, 3), (4, 6, 5), (4, 7, 6),
    (0, 5, 1), (0, 4, 5), (3, 2, 6), (3, 6, 7),
    (0, 3, 7), (0, 7, 4), (1, 5, 6), (1, 6, 2),
)
VERTICES = (
    (0, 0, 0), (20, 0, 0), (20, 20, 0), (0, 20, 0),
    (0, 0, 20), (20, 0, 20), (20, 20, 20), (0, 20, 20),
)
MODEL = """<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" type="model"><mesh><vertices>
%s
</vertices><triangles>
%s
</triangles></mesh></object></resources><build>
<item objectid="1" transform="1 0 0 0 1 0 0 0 1 90 90 0"/>
<item objectid="1" transform="1 0 0 0 1 0 0 0 1 150 90 0"/>
</build></model>"""
CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>"""
RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/3dmodel.model"/>
</Relationships>"""


def make_file(destination: Path, *, rotated_scaled=False, distinct_objects=False, reverse_build_order=False,
              third_shared_mesh=False, positive_winding=False, rebase_local_origin=False,
              asymmetric_mesh=False, stored=False):
    if asymmetric_mesh and not (rotated_scaled and third_shared_mesh and positive_winding and not rebase_local_origin):
        raise ValueError('Asymmetric mesh requires the positive three-build control without rebase')
    if rebase_local_origin and not (rotated_scaled and third_shared_mesh and positive_winding):
        raise ValueError('Local-origin rebase requires the positive three-build control')
    if positive_winding and not (rotated_scaled and third_shared_mesh):
        raise ValueError('Positive-winding control requires the three-build rotated fixture')
    # One changed corner separates bounding-box center from arithmetic vertex mean.
    points = tuple((28, y, z) if i == 6 else (x, y, z)
                   for i, (x, y, z) in enumerate(VERTICES)) if asymmetric_mesh else VERTICES
    vertices = "\n".join(f'<vertex x="{x}" y="{y}" z="{z}"/>' for x,y,z in points)
    # Reverse *only* source triangle indices; geometry and all build affines
    # remain byte-for-byte equivalent to the negative-volume baseline.
    # The baseline signed volume is -8000 mm^3; reversed faces give +8000.
    triangles = "\n".join(
        f'<triangle v1="{a}" v2="{c if positive_winding else b}" v3="{b if positive_winding else c}"/>'
        for a, b, c in TRIANGLES
    )
    model_xml = MODEL % (vertices, triangles)
    if distinct_objects:
        # Give the second build a genuinely different mesh/ID. Without this,
        # two identical cube instances could hide a wrong object-reference map.
        second_vertices = "\n".join(
            f'<vertex x="{x / 2:g}" y="{y * 0.75:g}" z="{z * 1.25:g}"/>'
            for x, y, z in VERTICES
        )
        second_object = (
            '<object id="2" type="model"><mesh><vertices>'
            + second_vertices + '</vertices><triangles>'
            + triangles + '</triangles></mesh></object>'
        )
        model_xml = model_xml.replace('</resources>', second_object + '</resources>', 1)
        original = '<item objectid="1" transform="1 0 0 0 1 0 0 0 1 150 90 0"/>'
        if model_xml.count(original) != 1:
            raise ValueError("Unexpected second-build object reference")
        model_xml = model_xml.replace(original, original.replace('objectid="1"', 'objectid="2"'), 1)
    if rotated_scaled:
        # 3MF Core row-vector affine: local nonuniform scale then +30° Z
        # rotation about the build item's translation anchor (90, 90, 0).
        angle = radians(30)
        sx, sy, sz = 1.5, 0.75, 1.25
        matrix = (
            sx * cos(angle), sx * sin(angle), 0,
            -sy * sin(angle), sy * cos(angle), 0,
            0, 0, sz, 90, 90, 0,
        )
        baseline = 'transform="1 0 0 0 1 0 0 0 1 90 90 0"'
        if model_xml.count(baseline) != 1:
            raise ValueError("Unexpected first-build transform in fixture")
        edited = 'transform="' + " ".join(f"{x:.12g}" for x in matrix) + '"'
        model_xml = model_xml.replace(baseline, edited, 1)
    if reverse_build_order:
        # Swap the actual <build> sequence, keeping each object reference and
        # its affine transform bound together. This catches index-based pairing.
        start = model_xml.index("<build>") + len("<build>")
        end = model_xml.index("</build>", start)
        items = re.findall(r'<item\s+[^<>]*/>', model_xml[start:end])
        if len(items) != 2:
            raise ValueError("Expected exactly two independent build items")
        model_xml = model_xml[:start] + "\n" + "\n".join(reversed(items)) + "\n" + model_xml[end:]
    if third_shared_mesh:
        # Third independently scaled instance of the SAME mesh: a real
        # three-witness probe for native/viewer local-origin hypotheses.
        # Keep resource references and build IDs unchanged for other fixtures.
        if not rotated_scaled or distinct_objects or reverse_build_order:
            raise ValueError("Third shared-mesh witness requires only --rotated-scaled")
        third = '<item objectid="1" transform="0.8 0 0 0 1.2 0 0 0 0.9 195 90 0"/>'
        if model_xml.count("</build>") != 1:
            raise ValueError("Unexpected fixture build structure")
        model_xml = model_xml.replace("</build>", third + "\n</build>", 1)
    if rebase_local_origin:
        # Change ONLY the coordinate representation: p' = p + d and
        # t' = t - d A (Core row-vector convention). World geometry is fixed.
        d = (7, -3, 11)
        def rebase_vertex(match):
            xyz = [float(match.group(i+1)) + d[i] for i in range(3)]
            return f'<vertex x="{xyz[0]:.12g}" y="{xyz[1]:.12g}" z="{xyz[2]:.12g}"/>'
        def rebase_transform(match):
            m = [float(v) for v in match.group(1).split()]
            if len(m) != 12:
                raise ValueError("Expected a Core affine")
            for j in range(3):
                m[9+j] -= sum(d[k]*m[3*k+j] for k in range(3))
            return 'transform="' + " ".join(f"{v:.12g}" for v in m) + '"'
        model_xml, vertices_changed = re.subn(r'<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/>',
                                               rebase_vertex, model_xml)
        model_xml, transforms_changed = re.subn(r'transform="([^"]+)"', rebase_transform, model_xml)
        if (vertices_changed, transforms_changed) != (8, 3):
            raise ValueError("Unexpected rebase fixture cardinality")
    content = model_xml.encode("utf-8")
    destination.parent.mkdir(parents=True, exist_ok=True)
    method = ZIP_STORED if stored else ZIP_DEFLATED
    with ZipFile(destination, "w", compression=method) as archive:
        for name, data in (
            ("[Content_Types].xml",CONTENT_TYPES.encode()),
            ("_rels/.rels",RELS.encode()),
            ("3D/3dmodel.model",content),
        ):
            meta = ZipInfo(name, (2020, 1, 1, 0, 0, 0))
            meta.compress_type = method
            if stored:
                meta.create_system = 3  # reproducible fixture bytes on every OS
            archive.writestr(meta, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--rotated-scaled", action="store_true",
                        help="Apply +30 deg Z and (1.5, 0.75, 1.25) local scale to build item 1")
    parser.add_argument("--distinct-objects", action="store_true",
                        help="Use a differently sized second mesh with a distinct object ID")
    parser.add_argument("--reverse-build-order", action="store_true",
                        help="Reverse the order of two build items without changing their poses")
    parser.add_argument("--third-shared-mesh", action="store_true",
                        help="Append a third differently scaled build of object 1 (requires --rotated-scaled)")
    parser.add_argument("--positive-winding", action="store_true",
                        help="Reverse all Core face indices for a positive-volume three-build control")
    parser.add_argument("--rebase-local-origin", action="store_true",
                        help="Translate source vertices and compensate all three build affines")
    parser.add_argument('--asymmetric-mesh', action='store_true',
                        help='Move one corner to separate bounding-box center from vertex mean')
    parser.add_argument('--stored', action='store_true', help='Reproducible uncompressed ZIP for exact synthetic reslice allowlist')
    args = parser.parse_args()
    make_file(args.output, rotated_scaled=args.rotated_scaled,
              distinct_objects=args.distinct_objects,
              reverse_build_order=args.reverse_build_order,
              third_shared_mesh=args.third_shared_mesh,
              positive_winding=args.positive_winding,
              rebase_local_origin=args.rebase_local_origin, asymmetric_mesh=args.asymmetric_mesh, stored=args.stored)
    print("Generated synthetic two-build-item Core 3MF "
          "(rotated-scaled variant; not desktop parity)" if args.rotated_scaled
          else "Generated synthetic two-build-item Core 3MF (not desktop parity):",
          args.output)
