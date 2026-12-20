"""Bounded, read-only build dependency evidence, not final-link membership."""
import argparse
from pathlib import Path
import re
import unittest

MAX_BYTES = 32 * 1024 * 1024
STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ")
# Exact paths/versions from original browser candidate job 138129272710.
ARCHIVES = (
    "lib/libassimp.a", "libdraco.a", "blas/libeigen_blas_static.a",
    "lapack/libeigen_lapack_static.a", "libnlopt.a", "liblibnoise_static.a",
    "lin32/clang/lib/libTKernel.a", "lin32/clang/lib/libTKDESTEP.a",
    "clang_20.0_cxx11_32_release/libtbb.a", "deps_src/admesh/libadmesh.a",
    "deps_src/mcut/libmcut.a", "deps_src/clipper2/libClipper2.a",
    "deps_src/qhull/libqhullstatic.a", "src/libslic3r/liblibslic3r_cgal.a",
    "src/libslic3r/liblibslic3r.a", "deps_src/libnest2d/liblibnest2d.a",
    "bridge/liborca_web_bridge.a",
)
PORTS = {
    "zlib": "https://github.com/madler/zlib/archive/refs/tags/v1.2.13.tar.gz",
    "libpng": "https://storage.googleapis.com/webassembly/emscripten-ports/libpng-1.6.39.tar.gz",
    "libjpeg": "https://storage.googleapis.com/webassembly/emscripten-ports/jpegsrc.v9c.tar.gz",
}
ROOT = "/home/runner/work/layer-workbench/layer-workbench/orcawasm/deps-install"
VERSIONS = {
    "Boost": (f'-- Found Boost: {ROOT}/include (found suitable version "1.83.0", minimum required is "1.83.0") found components: system filesystem thread log log_setup locale regex chrono atomic date_time iostreams program_options nowide',
              f'-- Found Boost: {ROOT}/include (found suitable version "1.83.0", minimum required is "1.74")'),
    "EXPAT": (f'-- Found EXPAT: {ROOT}/lib/libexpat.a (found version "2.5.0")',),
    "NLopt": (f'-- Found NLopt: {ROOT}/lib/cmake/nlopt/NLoptConfig.cmake (found suitable version "2.7.1", minimum required is "1.4")',),
    "OCCT": (f"-- Found OCCT 7.8.1 (WASM) at {ROOT}",),
}
ARCHIVE = re.compile(r"^\[\d+/\d+\] Linking CXX static library (.+)$")
FINAL = "[339/339] Linking CXX executable wasm/slicer-mt.js"


def inspect(data):
    if not data or len(data) > MAX_BYTES:
        raise ValueError("Missing or oversized log")
    archives = {name: [] for name in ARCHIVES}
    ports = {name: [] for name in PORTS}
    versions = {name: [] for name in VERSIONS}
    final = []
    for index, raw in enumerate(data.decode("utf-8", errors="strict").splitlines()):
        if not STAMP.match(raw):
            continue
        line = STAMP.sub("", raw, count=1)
        match = ARCHIVE.fullmatch(line)
        if match and match[1] in archives:
            archives[match[1]].append(index)
        for name in PORTS:
            prefix = f"ports:INFO: retrieving port: {name} from "
            if line.startswith(prefix):
                ports[name].append((line[len(prefix):], index))
        for name in VERSIONS:
            if line.startswith(f"-- Found {name}: ") or (name == "OCCT" and line.startswith("-- Found OCCT ")):
                versions[name].append((line, index))
        if line == FINAL:
            final.append(index)
    if len(final) != 1:
        raise ValueError("Missing or duplicate final executable witness")
    boundary = final[0]
    for name, positions in archives.items():
        if len(positions) != 1 or positions[0] >= boundary:
            raise ValueError(f"Missing, duplicate or late archive witness: {name}")
    for name, entries in ports.items():
        if len(entries) != 1 or entries[0][0] != PORTS[name] or entries[0][1] >= boundary:
            raise ValueError(f"Unexpected port witness: {name}")
    for name, entries in versions.items():
        if tuple(value for value, _ in entries) != VERSIONS[name] or any(i >= boundary for _, i in entries):
            raise ValueError(f"Unexpected configure witness: {name}")
    return len(archives), len(ports), len(versions)


class Tests(unittest.TestCase):
    def lines(self):
        return ([f"[1/2] Linking CXX static library {a}" for a in ARCHIVES]
                + [f"ports:INFO: retrieving port: {n} from {u}" for n, u in PORTS.items()]
                + [v for group in VERSIONS.values() for v in group] + [FINAL])

    def encode(self, lines):
        return "\n".join("2026-11-24T00:00:00.000Z " + x for x in lines).encode()

    def test_expected(self):
        self.assertEqual(inspect(self.encode(self.lines())), (17, 3, 4))

    def test_missing_duplicate_and_late(self):
        lines = self.lines()
        for bad in (lines[1:], [lines[0]] + lines, lines[1:] + lines[:1], lines[:-1], lines + [FINAL]):
            with self.subTest():
                with self.assertRaises(ValueError):
                    inspect(self.encode(bad))

    def test_conflicting_version_or_url(self):
        data = self.encode(self.lines())
        for bad in (data.replace(b"1.83.0", b"1.84.0"), data.replace(b"v1.2.13", b"v1.3.0"),
                    b"not a log", b"\xff", b"x" * (MAX_BYTES + 1)):
            with self.subTest():
                with self.assertRaises(ValueError):
                    inspect(bad)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("log", nargs="?")
    args = parser.parse_args()
    if args.self_test:
        if args.log:
            parser.error("No log with --self-test")
        unittest.main(argv=[__file__])
    else:
        if not args.log:
            parser.error("Expected original browser candidate job log")
        with Path(args.log).open("rb") as f:
            archive_count, port_count, version_count = inspect(f.read(MAX_BYTES + 1))
        print(f"PASS: {archive_count} static archive build witnesses, {port_count} port URLs, {version_count} configure version groups, final executable link witness")
        print("NOT final archive membership, source-byte identity, corresponding-source completeness or redistribution clearance")
