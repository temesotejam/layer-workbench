"""Read-only source witness for historical accepted WASM. Not a license clearance."""
import base64
import hashlib
import gzip
import lzma
import io
import tarfile
import json
import subprocess
import re

WORKSPACE = "temesotejam/layer-workbench"
ANCHOR = "provenance/accepted-v250-45284215349"
SOURCE = "7c68250a7d239a0bb89dad6fc3c2744d56ffd6e0"
LOCK = (
    (WORKSPACE, SOURCE, {
        ".github/workflows/build-wasm-candidate.yml": "1efa2b21e1f793c55134008e60c62eff4a9acef4",
        "THIRD_PARTY_NOTICES.md": "7b55eca14f2027e316cee3d257b2ec0f653531dd",
        "scripts/adapt-orcawasm-v2.5.0.py": "10ebd0597674e260072f71e7ebc16f72a6e5e451",
        "scripts/patch-orcawasm-3mf-object-export.py": "63a03145059f855b0112429c880585128f66e203",
        "scripts/patch-orcawasm-support-smoke.py": "c818c1a0ae4879f22b301d183527882b6c2243b4",
        "scripts/patch_orcawasm_preservation_guard.py": "fbcaf7fcc5b52a9280f956db8645d033087fe637",
        "scripts/patch_orcawasm_private_instance_edit.py": "5c6bd6c2aca2a4dc31e4cecb5dd3abf2e0854cee",
        "scripts/prepare-wasm-runner.sh": "64d0ab061169b9382b4e45f020123839ebfe4cca",
        "scripts/build-assimp-wasm.sh": "d467ad2a852738c5df28fd229285e90eeda05977",
        "scripts/build-draco-wasm.sh": "0b84159dc66727c4eb9acd4239fe6cbc5dfafb59",
    }),
    ("Hiosdra/OrcaWasm", "60a09e04f1990be39c8f6f35dffef1a2c9e224c4", {
        "LICENSE": "be3f7b28e564e7dd05eaf59d64adba1a4065ac0e",
        "NOTICE.md": "176f871233426b3836db64cf1a99cca629b788bb",
        "bridge/CMakeLists.txt": "c919e7454e982ac02977faeb8ad5f92bb704509d",
        "bridge/slicer.cpp": "62a9858010c53d597afcce3fab08aaa14c3cde4f",
        "patches/apply.py": "d4531bc578ac51f8d610f3e96701467bb2fac8f7",
        "scripts/build-local-wsl.sh": "d83202911d500fe917f2368b76d8bdb3e0f87b26",
        "wasm/CMakeLists.txt": "0735ce7bd4cb322d5c290ac819edf5ee84cca7ca",
    }),
    ("OrcaSlicer/OrcaSlicer", "40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19", {
        "LICENSE.txt": "dba13ed2ddf783ee8118c6a581dbf75305f816a3",
        "src/libslic3r/CMakeLists.txt": "034f8b577a3d8e6bd85931e4f0a0718439a81442",
        "CMakeLists.txt": "6a3405b0156971901088bcf68efd2d6a3f5899e2",
    }),
)
# Release-tag snapshots resolved on 2026-12-18; not proof of historical cached inputs.
DEPENDENCY_NOTICE_LOCK = (
    ("assimp/assimp", "c35200e38ea8f058812b83de2ef32c6093b0ece2", {
        "LICENSE": "acaaf016ee370fb6bb6ede8d7cb47861a6f680b0",
        "contrib/zlib/LICENSE": "ab8ee6f71428c3e4646b12b64ad387cde33462e5",
        "contrib/zlib/README": "41777d06d7e13271b0d71b05f80878ba2d698f2e",
    }),
    ("google/draco", "8786740086a9f4d83f44aa83badfbea4dce7a1b5", {
        "LICENSE": "30109545483a9b9889532c2bd5254c6fee4eb121",
    }),
    ("nlohmann/json", "9cca280a4d0ccf0c08f47a99aa71d1b0e52f8d03", {
        "LICENSE.MIT": "1c1f7a690d815db3a79ea3d4c9138a497e2e7702",
    }),
    ("USCiLab/cereal", "ebef1e929807629befafbb2918ea1a08c7194554", {
        "LICENSE": "e3efbec440095e2a566493b3afc1f87a1236fa5e",
    }),
    ("uxlfoundation/oneTBB", "8603fefcc672f90561ae348dbd60f81f38e8a8e3", {
        "LICENSE.txt": "261eeb9e9f8b2b4b0d119366dda99c6fd7d35c64",
        "third-party-programs.txt": "c088429c2eb0b35fe798686c7bd172e99f30b22f",
    }),
    ("Open-Cascade-SAS/OCCT", "bd2a789f15235755ce4d1a3b07379a2e062fdc2e", {
        "LICENSE_LGPL_21.txt": "732811e4f1faf71870b7350f211b26e00d7bfbe9",
        "OCCT_LGPL_EXCEPTION.txt": "263d14ef75d9172e59213d880605729eed3041fc",
    }),
    ("libexpat/libexpat", "654d2de0da85662fcc7644a7acd7c2dd2cfb21f0", {
        "expat/COPYING": "ce9e5939291e45f9633f540efc6ae58a26c041ef",
    }),
    ("stevengj/nlopt", "09b3c2a6da71cabcb98d2c8facc6b83d2321ed71", {
        "COPYING": "f3d4c84c2b0748726458b8626423d665eb617d73",
        # All COPYRIGHT/COPYING/license-named files in the pinned NLopt tree.
        "COPYRIGHT": "9c0b46b1cc6913662efc0f191e50839d2731de22",
        "doc/docs/NLopt_License_and_Copyright.md": "ce65bf52d496889e94528d27b73d9e5a28cd5881",
        "src/algs/ags/COPYRIGHT": "67f97267ddb7281c191c5c072f06ed53cf34e919",
        "src/algs/direct/COPYING": "4b4a9c344f566a4082eacb4d1b6c7855941bf5e2",
        "src/algs/esch/COPYRIGHT": "e00ee0d1ae9ee182956021c86b663d29840920fd",
        "src/algs/newuoa/COPYRIGHT": "af4e0b8f743b18ab03179c54930787a850754c6e",
        "src/algs/stogo/COPYRIGHT": "dd637e5a2cee821269e192218c264468f636eb0d",
        "src/algs/luksan/COPYRIGHT": "8e2f44e288352fd2efec7d48fb282360aa1e6d6e",
        "src/algs/cobyla/COPYRIGHT": "f5e0d951eae1e09270581c54f0e33cca8691be05",
        "src/algs/slsqp/COPYRIGHT": "dbdb06203355a240e2e2444f47689e140d04f351",
        "src/algs/bobyqa/COPYRIGHT": "ef653d496c8ed8ac6b3d3bee5bd5d3c74ec2eabe",
    }),
    ("CGAL/cgal", "28811b671a12b5caa9e3688569dadbc6b3728fe6", {
        "LICENSE.md": "a0cf2daa92e6a28eb09301310afb1322769d8218",
        "Installation/LICENSE": "858658468a5dcabdf64b6dd7de0d6d723c0f23cd",
        "Installation/LICENSE.GPL": "ae0725d8014cb2722268be0a882b1a4eba35fc87",
        "Installation/LICENSE.LGPL": "1cd6ad68146f1a943ec41de57e778850ce51d581",
    }),
    # This fork has no standalone COPYING.txt in the pinned tree. Preserve
    # source-level notice witnesses; these do not replace the full license text.
    ("SoftFever/Orca-deps-libnoise", "f25d5331570ae109f0e645cb729ecab155612714", {
        "README.md": "646c843b89cef3cfd35dad7b4bf9d16805f76f58",
        "CMakeLists.txt": "12e590ec077097deb419a796fa174ac1f8e0a8eb",
        "src/noise.h": "ace5858191dc036c6b9a3c56a32939aea0c39022",
        "src/noisegen.cpp": "6004c47cba67ce9b8062b558308f9a474a658fbc",
        "src/vectortable.h": "3724610e484fd567da4257f9cb424a92bca511b8",
    }),
    ("boostorg/boost", "564e2ac16907019696cdaba8a93e3588ec596062", {
        "LICENSE_1_0.txt": "36b7cd93cdfbac762f5be4c6ce276df2ea6305c2",
    }),
)
# NLopt v2.7.1 CMake lists five C translation units and their header.
# The README explains which ACM-origin routines were not converted.
# These immutable source witnesses are not historical cache/link proof.
LUKSAN_SOURCE_LOCK = (
    ("stevengj/nlopt", "09b3c2a6da71cabcb98d2c8facc6b83d2321ed71", {
        "CMakeLists.txt": "3aac638cc1485690293ea14bdf4346ded7918dba",
        "src/algs/luksan/README": "3ef486495c42e3c69196b563c3d933baa29509c4",
        "src/algs/luksan/luksan.h": "214fb92f6c76f172e7a7fe812bd8edbc97012ada",
        "src/algs/luksan/mssubs.c": "aa464afb4894b6da4c8af1296aed9479222984e2",
        "src/algs/luksan/pssubs.c": "9f96260955169e0fed4c3db2ef145d1d30e70603",
        "src/algs/luksan/plis.c": "99dffb6bfcdeca22dbb923f013e3a36adb49f2e6",
        "src/algs/luksan/plip.c": "d56210e0c64e8ba5a9a5b5cb1b25605b1dd8d6b2",
        "src/algs/luksan/pnet.c": "fa2ce84683da747e174fe3177a6cb81a7b4daa11",
    }),
)
LUKSAN_RESTRICTED_STEMS = ("pbun", "pnew", "pvar", "psen")
MAX_BYTES = 1_000_000


def restricted_luksan_token_counts(data):
    """Count whole lexical stems in fixed source bytes, including comments.

    Not a C parser, preprocessor, source-origin test or license determination.
    """
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_BYTES:
        raise ValueError("invalid Luksan source envelope")
    return {
        stem: len(re.findall(
            rb"(?<![A-Za-z0-9_])_*(?:luksan_)?" + stem.encode("ascii") +
            rb"_*(?![A-Za-z0-9_])", data, re.IGNORECASE))
        for stem in LUKSAN_RESTRICTED_STEMS
    }

# Stock release recipes and the historical adapter patch, not installed-cache proof.
PORT_RECIPE_LOCK = (
    ("emscripten-core/emscripten", "1092ec30a3fb1d46b1782ff1b4db5094d3d06ae5", {
        "LICENSE": "70cabe388d27da221bd769c50b427a35354f4f1d",
        "tools/ports/zlib.py": "f10696458b094aca80a3d905ee8d9d3c07ccb5d2",
        "tools/ports/libpng.py": "925a43f0027634a36d292e3f52b1851962420c34",
        "tools/ports/libjpeg.py": "23edf867684bc86b71b1a13bc1b01f76a5439146",
    }),
    ("emscripten-core/emsdk", "3d6d8ee910466516a53e665b86458faa81dae9ba", {
        "emscripten-releases-tags.json": "a0ebe24c5ea465117bf6398348471b75341c04b9",
    }),
    ("Hiosdra/OrcaWasm", "60a09e04f1990be39c8f6f35dffef1a2c9e224c4", {
        "scripts/prepare-emscripten-eh.py": "94d6c7bf148951502e9d7c9841c0ee12bc11aea2",
    }),
)
# URLs and SHA-512 values from the pinned stock 3.1.74 port recipes.
# These are source archives, not the linked archives or historical cache.
PORT_ARCHIVES = (
    ("zlib-1.2.13",
     "https://github.com/madler/zlib/archive/refs/tags/v1.2.13.tar.gz",
     "44b834fbfb50cca229209b8dbe1f96b258f19a49f5df23b80970b716371d856a4adf525edb4c6e0e645b180ea949cb90f5365a1d896160f297f56794dd888659",
     ("zlib-1.2.13/zlib.h", "zlib-1.2.13/README")),
    ("libpng-1.6.39",
     "https://storage.googleapis.com/webassembly/emscripten-ports/libpng-1.6.39.tar.gz",
     "19851afffbe2ffde62d918f7e9017dec778a7ce9c60c75cdc65072f086e6cdc9d9895eb7b207535a84cb5f4ead77ebc2aa9d80025f153662903023e1f7ab9bae",
     ("libpng-1.6.39/LICENSE",)),
    ("jpeg-9c",
     "https://storage.googleapis.com/webassembly/emscripten-ports/jpegsrc.v9c.tar.gz",
     "b2affe9a1688bd49fc033f4682c4a242d4ee612f1affaef532f5adcb4602efc4433c4a52a4b3d69e7440ff1f6413b1b041b419bc90efd6d697999961a9a6afb7",
     ("jpeg-9c/README",)),
)
# Historical adapter's GNU FTP inputs. GMP digest: Buildroot 2024.02
# package/gmp/gmp.hash (PGP-checked by its maintainers); MPFR digest:
# upstream 2023-08-22 release announcement. Not historical cache proof.
MATH_ARCHIVES = (
    ("gmp-6.3.0",
     "https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz",
     "a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898",
     ("gmp-6.3.0/COPYING", "gmp-6.3.0/COPYING.LESSERv3", "gmp-6.3.0/COPYINGv2")),
    ("mpfr-4.2.1",
     "https://ftp.gnu.org/gnu/mpfr/mpfr-4.2.1.tar.xz",
     "277807353a6726978996945af13e52829e3abd7a9a5b7fb2793894e18f1fcbb2",
     ("mpfr-4.2.1/COPYING", "mpfr-4.2.1/COPYING.LESSER")),
)
# Stable upstream release package selected by BCR, NOT the unpinned GitLab
# tag-generated tar.gz used by the historical adapter. Keep that distinction.
RELEASE_PACKAGE_LOCK = (
    ("bazelbuild/bazel-central-registry", "3d2dbca02c6b7cf204cf53e3e50d772ca8d69185", {
        "modules/eigen/5.0.1/source.json": "db90611e940864bbe26ce6edaac79913a7ab70f9",
    }),
    ("OrcaSlicer/OrcaSlicer", "40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19", {
        "deps/Eigen/Eigen.cmake": "2a9cc7105c2f83779a62be8d13e7db621fa0307b",
    }),
)
EIGEN_PACKAGE = (
    "https://gitlab.com/libeigen/eigen/-/package_files/246179253/download",
    "e9c326dc8c05cd1e044c71f30f1b2e34a6161a3b6ecf445d56b53ff1669e3dec",
    tuple("eigen-5.0.1/" + name for name in (
        "LICENSE", "COPYING.README", "COPYING.MPL2", "COPYING.APACHE",
        "COPYING.BSD", "COPYING.MINPACK")),
)
MAX_ARCHIVE_BYTES = 16 * 1024 * 1024
MAX_EXPANDED_BYTES = 64 * 1024 * 1024


def verify_port_archive(data, expected, paths):
    # Keep stock ports' SHA-512/gzip behavior unchanged.
    return verify_source_archive(data, expected, paths, compression="gzip")


def verify_source_archive(data, expected, paths, *, compression, algorithm=None):
    # Compression and digest are separate, explicitly bounded choices.
    if compression == "gzip":
        algorithm = algorithm or "sha512"
        decoder = lambda buffer: gzip.GzipFile(fileobj=buffer)
    elif compression == "xz":
        algorithm = algorithm or "sha256"
        decoder = lzma.LZMAFile
    else:
        raise ValueError("unsupported source archive compression")
    if algorithm not in ("sha256", "sha512"):
        raise ValueError("unsupported source archive digest")
    digest = {"sha256": hashlib.sha256, "sha512": hashlib.sha512}[algorithm]
    if not 0 < len(data) <= MAX_ARCHIVE_BYTES or digest(data).hexdigest() != expected:
        raise ValueError("source archive identity mismatch")
    with decoder(io.BytesIO(data)) as stream:
        expanded = stream.read(MAX_EXPANDED_BYTES + 1)
    if len(expanded) > MAX_EXPANDED_BYTES:
        raise ValueError("source archive expansion limit")
    notices = {}
    # Never extract files to disk; read only the fixed regular notice members.
    with tarfile.open(fileobj=io.BytesIO(expanded), mode="r:") as archive:
        for member in archive:
            if member.name not in paths:
                continue
            if member.name in notices or not member.isfile() or not 0 < member.size <= MAX_BYTES:
                raise ValueError("invalid or duplicate port notice member")
            with archive.extractfile(member) as stream:
                notice = stream.read(MAX_BYTES + 1)
            if len(notice) != member.size or not notice.strip():
                raise ValueError("invalid port notice bytes")
            notices[member.name] = hashlib.sha256(notice).hexdigest()
    if set(notices) != set(paths):
        raise ValueError("missing port notice member")
    return notices


def download_port_archive(url):
    # No GitHub token header; HTTPS only, with explicit byte/time bounds.
    result = subprocess.run(
        ["curl", "--disable", "--fail", "--silent", "--show-error", "--location",
         "--proto", "=https", "--proto-redir", "=https",
         "--max-filesize", str(MAX_ARCHIVE_BYTES), "--max-time", "60", url],
        check=True, capture_output=True, timeout=65)
    return result.stdout


def verify_port_archives(fetch=download_port_archive):
    count = 0
    for name, url, digest, paths in PORT_ARCHIVES:
        notices = verify_port_archive(fetch(url), digest, paths)
        print(f"PASS source archive {name}: SHA-512 {digest}")
        for path, sha256 in sorted(notices.items()):
            print(f"PASS notice {path}: SHA-256 {sha256}")
        count += 1
    return count



def fetch_math_archive(url, fetch):
    # Only the two pinned GNU inputs may fall back, and only on curl timeout.
    # Each attempt retains the original HTTPS, size and time limits.
    mirrors = {
        "https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz":
            "https://mirrors.kernel.org/gnu/gmp/gmp-6.3.0.tar.xz",
        "https://ftp.gnu.org/gnu/mpfr/mpfr-4.2.1.tar.xz":
            "https://mirrors.kernel.org/gnu/mpfr/mpfr-4.2.1.tar.xz",
    }
    try:
        return fetch(url)
    except subprocess.CalledProcessError as error:
        if error.returncode != 28 or url not in mirrors:
            raise
        print("GNU source download timed out; trying pinned mirror once", flush=True)
        return fetch(mirrors[url])


def verify_math_archives(fetch=download_port_archive):
    for name, url, digest, paths in MATH_ARCHIVES:
        # Both endpoints must satisfy the same fixed archive digest and notices.
        notices = verify_source_archive(fetch_math_archive(url, fetch), digest, paths, compression="xz")
        print(f"PASS source archive {name}: SHA-256 {digest}")
        for path, sha256 in sorted(notices.items()):
            print(f"PASS notice {path}: SHA-256 {sha256}")
    return len(MATH_ARCHIVES)


def verify_eigen_package(fetch=download_port_archive):
    url, digest, paths = EIGEN_PACKAGE
    notices = verify_source_archive(fetch(url), digest, paths,
                                    compression="gzip", algorithm="sha256")
    print(f"PASS Eigen 5.0.1 stable source package SHA-256 {digest}")
    for path, sha256 in sorted(notices.items()):
        print(f"PASS notice {path}: SHA-256 {sha256}")
    return len(notices)


def blob_id(data):
    # Git object identity, not a new cryptographic authenticity assertion.
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data,
                        usedforsecurity=False).hexdigest()


def verify_blob(item, path, expected):
    if not isinstance(item, dict):
        raise ValueError("invalid contents response")
    size = item.get("size")
    encoded = item.get("content")
    if (item.get("type") != "file" or item.get("path") != path
            or item.get("sha") != expected or item.get("encoding") != "base64"
            or type(size) is not int or not 0 < size <= MAX_BYTES
            or not isinstance(encoded, str) or len(encoded) > 2 * MAX_BYTES):
        raise ValueError("source identity or envelope mismatch")
    data = base64.b64decode("".join(encoded.split()), validate=True)
    if len(data) != size or blob_id(data) != expected:
        raise ValueError("source byte identity mismatch")
    return data


def api(endpoint):
    result = subprocess.run(["gh", "api", "--hostname", "github.com", endpoint],
                            check=True, capture_output=True, timeout=45)
    return json.loads(result.stdout)


def verify_sources(fetch=api):
    anchor = fetch(f"repos/{WORKSPACE}/git/ref/heads/{ANCHOR}")
    if anchor.get("object", {}).get("sha") != SOURCE:
        raise ValueError("historical checkout anchor moved")
    count = 0
    for repo, ref, files in LOCK + DEPENDENCY_NOTICE_LOCK + PORT_RECIPE_LOCK + RELEASE_PACKAGE_LOCK + LUKSAN_SOURCE_LOCK:
        for path, expected in files.items():
            data = verify_blob(fetch(f"repos/{repo}/contents/{path}?ref={ref}"), path, expected)
            count += 1
            print(f"PASS {repo}@{ref[:8]}:{path}")
            if (repo == "stevengj/nlopt" and path.startswith("src/algs/luksan/")
                    and path.endswith((".c", ".h"))):
                print("LUKSAN_SOURCE_LEXICAL", path, json.dumps(
                    restricted_luksan_token_counts(data), sort_keys=True))
    return count


if __name__ == "__main__":
    count = verify_sources()
    print(f"PASS: {count} selected source and dependency notice blobs and historical branch anchor; "
          "NOT complete corresponding-source or redistribution clearance")
    print(f"PASS: {verify_port_archives()} pinned port source archives; NOT historical cache or link proof")
    print(f"PASS: {verify_math_archives()} pinned GNU math source archives; NOT historical cache or link proof")
    print(f"PASS: {verify_eigen_package()} Eigen stable package notices; NOT historical archive/cache proof")
