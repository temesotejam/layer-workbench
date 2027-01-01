import base64
import contextlib
import io
import unittest
import subprocess
from unittest.mock import patch
from verify_accepted_wasm_sources import blob_id, LOCK
from verify_browser_candidate_sources import SOURCE, candidate_lock, verify_candidate_sources, source_failure_kind, verify_vendored_api_declarations, verify_vendored_abi_exports


class BrowserCandidateSourcesTests(unittest.TestCase):
    def test_lock_is_current_and_explicit(self):
        current = candidate_lock()
        self.assertEqual(current[0][1], SOURCE)
        self.assertNotEqual(current[0][1], LOCK[0][1])
        self.assertEqual([len(row[2]) for row in current], [16, 15, 3])
        self.assertEqual(current[1][1:], (LOCK[1][1], {**LOCK[1][2], **{
            k: v for k, v in current[1][2].items() if k not in LOCK[1][2]}}))
        for path, sha in LOCK[0][2].items():
            self.assertEqual(current[0][2][path], sha)

    def test_vendored_api_version_and_notice_are_distinct_from_origin(self):
        header = (b"#define ONESLICER_API_VERSION_MAJOR 0\n"
                  b"#define ONESLICER_API_VERSION_MINOR 7\n"
                  b"#define ONESLICER_API_VERSION_PATCH 0\n"
                  b'#define ONESLICER_API_VERSION_STRING "0.7.0"\n')
        path = "bridge/oneslicer_api.h"
        verify_vendored_api_declarations(path, header)
        for bad in (header.replace(b"MINOR 7", b"MINOR 8"), header + header,
                    header.replace(b'"0.7.0"', b'"0.8.0"')):
            with self.assertRaises(ValueError):
                verify_vendored_api_declarations(path, bad)
        notice = (b"/*\n * one-slicer-api 0.7.0 generated fixture\n"
                  b" * SPDX-License-Identifier: Apache-2.0\n"
                  b" * Copyright one-slicer-api contributors.\n */\n")
        for path in ("wasm/oneslicer/oneslicer-emscripten-glue.js",
                     "wasm/oneslicer/oneslicer-conformance.mjs"):
            verify_vendored_api_declarations(path, notice)
            for bad in (notice.replace(b"Apache-2.0", b"MIT"),
                        b"/* no notice */\n" + notice,
                        notice.replace(b"0.7.0", b"0.8.0")):
                with self.assertRaises(ValueError):
                    verify_vendored_api_declarations(path, bad)

    def test_vendored_abi_export_list_matches_declarations(self):
        header = (b"oneslicer_session_t oneslicer_session_create(void);\n"
                  b"/* void oneslicer_comment_only(void); */\n"
                  b"oneslicer_status_t oneslicer_project_get_preview(\n"
                  b"    oneslicer_session_t session);\n")
        cmake = (b'# "-sEXPORTED_FUNCTIONS=[\\\n'
                 b'  # ignored comment\n'
                 b'"-sEXPORTED_FUNCTIONS=[\\\n'
                 b"'_oneslicer_session_create',\\\n"
                 b"'_oneslicer_project_get_preview',\\\n"
                 b"'_orcawasm_async_start','_malloc','_free'\\\n"
                 b']"\n')
        self.assertEqual(verify_vendored_abi_exports(header, cmake), 2)
        for bad in (
            cmake.replace(b"'_oneslicer_project_get_preview',", b"'_oneslicer_wrong',"),
            cmake.replace(b"'_malloc'", b"'_oneslicer_extra'"),
            cmake.replace(b"'_malloc'", b"'_oneslicer_session_create'"),
            cmake.replace(b"'_malloc'", b"${EXTRA}"),
            cmake + cmake,
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                verify_vendored_abi_exports(header, bad)
        with self.assertRaises(ValueError):
            verify_vendored_abi_exports(header + header, cmake)

    def test_fetch_is_ref_pinned_and_hashes_bytes(self):
        data = b"notice\n"
        digest = blob_id(data)
        lock = (("owner/repo", SOURCE, {"NOTICE": digest}),)
        calls = []
        def fetch(endpoint):
            calls.append(endpoint)
            return {"type": "file", "path": "NOTICE", "sha": digest,
                    "encoding": "base64", "size": len(data),
                    "content": base64.b64encode(data).decode()}
        with patch("verify_browser_candidate_sources.candidate_lock", return_value=lock):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(verify_candidate_sources(fetch), 1)
            self.assertEqual(calls, [f"repos/owner/repo/contents/NOTICE?ref={SOURCE}"])
            def corrupt(endpoint):
                return dict(fetch(endpoint), content=base64.b64encode(b"x" * len(data)).decode())
            with self.assertRaises(ValueError):
                verify_candidate_sources(corrupt)


    def test_unavailable_repository_does_not_hide_other_repository_results(self):
        data = b"notice\n"
        digest = blob_id(data)
        lock = (("owner/missing", SOURCE, {"LICENSE": digest, "NOTICE": digest}),
                ("owner/available", SOURCE, {"LICENSE": digest}),
                ("owner/corrupt", SOURCE, {"LICENSE": digest}))
        calls = []

        def fetch(endpoint):
            calls.append(endpoint)
            if "owner/missing/" in endpoint:
                raise subprocess.CalledProcessError(
                    1, ["gh", "api"], stderr=b"gh: Not Found (HTTP 404) DO_NOT_LOG")
            payload = data if "owner/available/" in endpoint else b"broken"
            return {"type": "file", "path": "LICENSE", "sha": digest,
                    "encoding": "base64", "size": len(payload),
                    "content": base64.b64encode(payload).decode()}

        out = io.StringIO()
        with patch("verify_browser_candidate_sources.candidate_lock", return_value=lock):
            with contextlib.redirect_stdout(out):
                with self.assertRaisesRegex(ValueError, "verified 1/4; 3 failed or not checked"):
                    verify_candidate_sources(fetch)
        self.assertEqual(len(calls), 3)
        self.assertNotIn("/NOTICE?", " ".join(calls))
        self.assertIn("http-404", out.getvalue())
        self.assertIn("verified=1/1 status=complete", out.getvalue())
        self.assertIn("invalid-source-response-or-identity", out.getvalue())
        self.assertNotIn("DO_NOT_LOG", out.getvalue())

    def test_transport_error_categories_do_not_expose_details(self):
        for error, expected in (
            (subprocess.TimeoutExpired(["gh", "api"], 45), "api-timeout"),
            (subprocess.CalledProcessError(1, ["gh"], stderr=b"HTTP 403"), "http-403"),
            (subprocess.CalledProcessError(1, ["gh"], stderr="private details"), "api-command-failed"),
            (OSError("private details"), "api-unavailable"),
            (ValueError("private details"), "invalid-source-response-or-identity"),
        ):
            with self.subTest(expected=expected):
                self.assertEqual(source_failure_kind(error), expected)


if __name__ == "__main__":
    unittest.main()
