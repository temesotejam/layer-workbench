import base64
import hashlib
import io
import lzma
import tarfile
import unittest
import subprocess
from verify_accepted_wasm_sources import blob_id, verify_blob, verify_sources, LOCK, DEPENDENCY_NOTICE_LOCK, PORT_RECIPE_LOCK, PORT_ARCHIVES, verify_port_archive, MATH_ARCHIVES, verify_source_archive, verify_math_archives, RELEASE_PACKAGE_LOCK, EIGEN_PACKAGE, verify_eigen_package


class SourceWitnessTests(unittest.TestCase):
    def setUp(self):
        self.data = b"hello\n"
        self.sha = blob_id(self.data)
        self.item = {"type": "file", "path": "LICENSE", "sha": self.sha,
                     "encoding": "base64", "size": len(self.data),
                     "content": base64.b64encode(self.data).decode()}

    def test_luksan_compiled_source_inventory_and_lexical_counts(self):
        from verify_accepted_wasm_sources import LUKSAN_SOURCE_LOCK, restricted_luksan_token_counts
        self.assertEqual(len(LUKSAN_SOURCE_LOCK), 1)
        repo, ref, paths = LUKSAN_SOURCE_LOCK[0]
        self.assertEqual(repo, "stevengj/nlopt")
        self.assertEqual(ref, "09b3c2a6da71cabcb98d2c8facc6b83d2321ed71")
        self.assertEqual(set(paths), {"CMakeLists.txt", *(
            "src/algs/luksan/" + n for n in (
                "README", "luksan.h", "mssubs.c", "pssubs.c", "plis.c", "plip.c", "pnet.c"))})
        self.assertEqual(restricted_luksan_token_counts(
            b"PBUN(); _luksan_PNEW__; /* PSEN */ pvar_ not_pvar pvariance luksan_pvar_extra"),
            {"pbun": 1, "pnew": 1, "pvar": 1, "psen": 1})
        self.assertEqual(restricted_luksan_token_counts(b"unrelated"),
                         dict.fromkeys(("pbun", "pnew", "pvar", "psen"), 0))
        for bad in (b"", "PBUN", b"x" * 1_000_001):
            with self.subTest(bad=type(bad)), self.assertRaises(ValueError):
                restricted_luksan_token_counts(bad)

    def test_git_blob_known_vector(self):
        self.assertEqual(self.sha, "ce013625030ba8dba906f756967f9e9ca394464a")
        self.assertEqual(verify_blob(self.item, "LICENSE", self.sha), self.data)

    def test_mismatch_and_invalid_content(self):
        for key, value in [
            ("path", "OTHER"), ("sha", "wrong"), ("type", "symlink"),
            ("encoding", "none"), ("size", 0), ("size", True),
            ("size", 1_000_001), ("content", "!"),
            ("content", base64.b64encode(b"world\n").decode()),
        ]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                verify_blob(dict(self.item, **{key: value}), "LICENSE", self.sha)

    def test_moved_anchor_stops_before_source_fetch(self):
        calls = []
        def fetch(endpoint):
            calls.append(endpoint)
            return {"object": {"sha": "wrong"}}
        with self.assertRaises(ValueError):
            verify_sources(fetch)
        self.assertEqual(len(calls), 1)

    def test_expected_lock_count(self):
        self.assertEqual(sum(len(files) for _, _, files in LOCK), 20)
        self.assertEqual(sum(len(files) for _, _, files in DEPENDENCY_NOTICE_LOCK), 33)
        self.assertEqual(len(DEPENDENCY_NOTICE_LOCK), 11)

    def test_nlopt_named_notice_inventory(self):
        # Enumerated from the recursive tree of the pinned v2.7.1 release.
        repo, ref, files = next(entry for entry in DEPENDENCY_NOTICE_LOCK
                                if entry[0] == "stevengj/nlopt")
        self.assertEqual(ref, "09b3c2a6da71cabcb98d2c8facc6b83d2321ed71")
        self.assertEqual(set(files), {
            "COPYING", "COPYRIGHT", "doc/docs/NLopt_License_and_Copyright.md",
            "src/algs/direct/COPYING",
            *("src/algs/" + alg + "/COPYRIGHT" for alg in
              ("ags", "bobyqa", "cobyla", "esch", "luksan", "newuoa", "slsqp", "stogo")),
        })

    def test_bundled_and_math_license_witnesses_present(self):
        notices = {repo: files for repo, _, files in DEPENDENCY_NOTICE_LOCK}
        for repo, paths in {
            "assimp/assimp": ("contrib/zlib/LICENSE", "contrib/zlib/README"),
            "stevengj/nlopt": ("src/algs/luksan/COPYRIGHT", "src/algs/slsqp/COPYRIGHT",
                               "src/algs/cobyla/COPYRIGHT", "src/algs/bobyqa/COPYRIGHT"),
            "CGAL/cgal": ("Installation/LICENSE", "Installation/LICENSE.GPL",
                          "Installation/LICENSE.LGPL", "LICENSE.md"),
            "boostorg/boost": ("LICENSE_1_0.txt",),
        }.items():
            self.assertTrue(set(paths).issubset(notices[repo]), repo)

    def test_libnoise_notice_and_link_chain_witnesses(self):
        notices = {repo: files for repo, _, files in DEPENDENCY_NOTICE_LOCK}
        self.assertEqual(set(notices["SoftFever/Orca-deps-libnoise"]), {
            "README.md", "CMakeLists.txt", "src/noise.h", "src/noisegen.cpp",
            "src/vectortable.h",
        })
        source = {repo: files for repo, _, files in LOCK}
        self.assertIn("src/libslic3r/CMakeLists.txt", source["OrcaSlicer/OrcaSlicer"])
        self.assertIn("bridge/CMakeLists.txt", source["Hiosdra/OrcaWasm"])
        self.assertIn("wasm/CMakeLists.txt", source["Hiosdra/OrcaWasm"])

    def test_dependency_notice_lock_has_immutable_unique_entries(self):
        from verify_accepted_wasm_sources import LUKSAN_SOURCE_LOCK
        seen = set()
        for repo, ref, files in LOCK + DEPENDENCY_NOTICE_LOCK + PORT_RECIPE_LOCK + RELEASE_PACKAGE_LOCK + LUKSAN_SOURCE_LOCK:
            self.assertRegex(ref, r"^[0-9a-f]{40}$")
            for path, digest in files.items():
                self.assertRegex(digest, r"^[0-9a-f]{40}$")
                self.assertNotIn((repo, ref, path), seen)
                seen.add((repo, ref, path))

    def test_port_recipe_lock_and_archive_identity_format(self):
        self.assertEqual(sum(len(files) for _, _, files in PORT_RECIPE_LOCK), 6)
        self.assertEqual(len(PORT_ARCHIVES), 3)
        for _, url, digest, paths in PORT_ARCHIVES:
            self.assertTrue(url.startswith("https://"))
            self.assertRegex(digest, r"^[0-9a-f]{128}$")
            self.assertTrue(paths)
            self.assertEqual(len(paths), len(set(paths)))

    def test_port_archive_requires_exact_digest_and_regular_unique_notices(self):
        def make(entries):
            output = io.BytesIO()
            with tarfile.open(fileobj=output, mode="w:gz") as archive:
                for name, payload, link in entries:
                    info = tarfile.TarInfo(name)
                    if link:
                        info.type = tarfile.SYMTYPE
                        info.linkname = "other"
                        archive.addfile(info)
                    else:
                        info.size = len(payload)
                        archive.addfile(info, io.BytesIO(payload))
            return output.getvalue()

        path = "lib/README"
        data = make([(path, b"notice", False)])
        digest = hashlib.sha512(data).hexdigest()
        self.assertEqual(verify_port_archive(data, digest, (path,)),
                         {path: hashlib.sha256(b"notice").hexdigest()})
        with self.assertRaises(ValueError):
            verify_port_archive(data, "0" * 128, (path,))
        for entries in [[], [(path, b"", False)], [(path, b"", True)],
                        [(path, b"one", False), (path, b"two", False)]]:
            bad = make(entries)
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                verify_port_archive(bad, hashlib.sha512(bad).hexdigest(), (path,))


    def test_math_archive_recipe_and_xz_validation(self):
        self.assertEqual(len(MATH_ARCHIVES), 2)
        for name, url, digest, paths in MATH_ARCHIVES:
            self.assertTrue(url.endswith(".tar.xz"))
            self.assertRegex(digest, r"^[0-9a-f]{64}$")
            self.assertTrue(all(p.startswith(name + "/") for p in paths))
        output = io.BytesIO()
        path = "math/COPYING"
        payload = b"notice"
        with tarfile.open(fileobj=output, mode="w") as archive:
            member = tarfile.TarInfo(path)
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))
        data = lzma.compress(output.getvalue())
        digest = hashlib.sha256(data).hexdigest()
        self.assertEqual(verify_source_archive(data, digest, (path,), compression="xz"),
                         {path: hashlib.sha256(payload).hexdigest()})
        for bad_digest, paths in [("0" * 64, (path,)), (digest, ("missing",))]:
            with self.assertRaises(ValueError):
                verify_source_archive(data, bad_digest, paths, compression="xz")
        with self.assertRaises(ValueError):
            verify_source_archive(data, digest, (path,), compression="gzip")

    def test_math_download_timeout_fallback_is_bounded(self):
        from verify_accepted_wasm_sources import fetch_math_archive
        for name, url, _, _ in MATH_ARCHIVES:
            mirror = url.replace("ftp.gnu.org", "mirrors.kernel.org")
            calls = []
            def fetch(endpoint):
                calls.append(endpoint)
                if endpoint == url:
                    raise subprocess.CalledProcessError(28, ["curl", endpoint])
                return b"archive"
            self.assertEqual(fetch_math_archive(url, fetch), b"archive")
            self.assertEqual(calls, [url, mirror])
            calls.clear()
            def fail(endpoint):
                calls.append(endpoint)
                raise subprocess.CalledProcessError(28, ["curl", endpoint])
            with self.assertRaises(subprocess.CalledProcessError):
                fetch_math_archive(url, fail)
            self.assertEqual(calls, [url, mirror])
            calls.clear()
            self.assertEqual(fetch_math_archive(url, lambda endpoint:
                             calls.append(endpoint) or b"archive"), b"archive")
            self.assertEqual(calls, [url])

    def test_math_fallback_refuses_other_errors_and_bad_bytes(self):
        from verify_accepted_wasm_sources import fetch_math_archive
        url = MATH_ARCHIVES[0][1]
        calls = []
        def fail(endpoint):
            calls.append(endpoint)
            raise subprocess.CalledProcessError(22, ["curl", endpoint])
        with self.assertRaises(subprocess.CalledProcessError):
            fetch_math_archive(url, fail)
        self.assertEqual(calls, [url])
        calls.clear()
        def corrupt(endpoint):
            calls.append(endpoint)
            if endpoint == url:
                raise subprocess.CalledProcessError(28, ["curl", endpoint])
            return b"wrong archive bytes"
        with self.assertRaisesRegex(ValueError, "source archive identity mismatch"):
            verify_math_archives(corrupt)
        self.assertEqual(calls, [url, url.replace("ftp.gnu.org", "mirrors.kernel.org")])

    def test_eigen_stable_package_identity_and_explicit_gzip_sha256(self):
        self.assertEqual(sum(len(files) for _, _, files in RELEASE_PACKAGE_LOCK), 2)
        url, digest, paths = EIGEN_PACKAGE
        self.assertTrue(url.startswith("https://gitlab.com/libeigen/eigen/-/package_files/"))
        self.assertRegex(digest, r"^[0-9a-f]{64}$")
        self.assertEqual(set(paths), {"eigen-5.0.1/" + n for n in (
            "LICENSE", "COPYING.README", "COPYING.MPL2", "COPYING.APACHE",
            "COPYING.BSD", "COPYING.MINPACK")})
        output = io.BytesIO()
        with tarfile.open(fileobj=output, mode="w:gz") as archive:
            member = tarfile.TarInfo(paths[0])
            payload = b"notice"
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))
        data = output.getvalue()
        sha = hashlib.sha256(data).hexdigest()
        self.assertEqual(verify_source_archive(data, sha, paths[:1],
                                              compression="gzip", algorithm="sha256"),
                         {paths[0]: hashlib.sha256(payload).hexdigest()})
        with self.assertRaises(ValueError):
            verify_source_archive(data, sha, paths[:1], compression="gzip")
        with self.assertRaises(ValueError):
            verify_source_archive(data, sha, paths, compression="gzip", algorithm="sha256")
        with self.assertRaises(ValueError):
            verify_source_archive(data, sha, paths[:1], compression="gzip", algorithm="md5")
        with self.assertRaises(ValueError):
            verify_eigen_package(lambda _: data)


if __name__ == "__main__":
    unittest.main()
