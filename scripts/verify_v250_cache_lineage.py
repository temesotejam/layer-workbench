"""Read-only evidence of cache lineage from three historical Actions job logs.

A cache-key witness is not a hash of installed dependencies or a parity proof.
No log lines are emitted; only fixed labels and bounded classifications.
"""
import argparse
from pathlib import Path
import re
import unittest

PREFIX = "wasm-v2.5.0-emsdk-3.1.74-cgal-6.2.1-assimp-5.4.3-draco-1.5.7-occt-7.8.1-onetbb-2021.13.2-native-eh-v5-Linux-"
DONOR, REPLAY, BROWSER = "45273619537", "45284215349", "45299832437"
SDK = "emsdk-ubuntu-mt-3.1.74-native-eh-v1"
MAX_BYTES = 32 * 1024 * 1024
TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ")
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def classify(log, run):
    if run not in (DONOR, REPLAY, BROWSER) or len(log) > MAX_BYTES:
        raise ValueError("Unknown run or oversized log")
    own = PREFIX + run
    misses, restored, saved, sdk_misses, hits, success, support = [], [], [], [], [], [], []
    for raw in log.decode("utf-8", errors="strict").splitlines():
        if not TIMESTAMP.match(raw):
            continue
        line = ANSI.sub("", TIMESTAMP.sub("", raw, count=1))
        if line.startswith("Cache not found for input keys: "):
            keys = line.removeprefix("Cache not found for input keys: ").split(", ")
            if SDK in keys:
                sdk_misses.append(True)
            if any(k.startswith(PREFIX) for k in keys):
                misses.append(keys[0])
        elif line.startswith("Cache restored from key: "):
            key = line.removeprefix("Cache restored from key: ")
            if key.startswith(PREFIX):
                restored.append(key)
        elif line.startswith("Cache hit for restore-key: "):
            key = line.removeprefix("Cache hit for restore-key: ")
            if key.startswith(PREFIX):
                hits.append(key)
        elif line == "Cache restored successfully":
            success.append(True)
        elif line.startswith("Cache saved with key: "):
            key = line.removeprefix("Cache saved with key: ")
            if key.startswith(PREFIX):
                saved.append(key)
        elif line.startswith("##[error]support-enforcer did not change support output from the manual baseline"):
            support.append(True)
    if sdk_misses != [True] or saved != [own]:
        raise ValueError("Missing or ambiguous SDK/save witness")
    if run == REPLAY:
        if misses or restored != [PREFIX + DONOR] or hits != restored or success != [True] or support:
            raise ValueError("Unexpected replay cache evidence")
        return "restored-donor"
    if misses != [own] or restored or hits or success:
        raise ValueError("Unexpected cold-cache evidence")
    if support != ([True] if run == DONOR else []):
        raise ValueError("Unexpected support-smoke evidence")
    return "cold-cache"


def read_bounded(path):
    with Path(path).open("rb") as f:
        return f.read(MAX_BYTES + 1)


class Tests(unittest.TestCase):
    def log(self, run, *, restore=False, support=False):
        lines = ["Cache not found for input keys: " + SDK]
        if restore:
            lines += ["Cache hit for restore-key: " + PREFIX + DONOR,
                      "Cache restored successfully",
                      "Cache restored from key: " + PREFIX + DONOR]
        else:
            lines += ["Cache not found for input keys: " + PREFIX + run + ", " + PREFIX]
        lines += ["Cache saved with key: " + PREFIX + run]
        if support:
            lines += ["##[error]support-enforcer did not change support output from the manual baseline"]
        return ("\n".join("2026-11-24T00:00:00.000Z " + l for l in lines)).encode()

    def test_expected(self):
        self.assertEqual(classify(self.log(DONOR, support=True), DONOR), "cold-cache")
        self.assertEqual(classify(self.log(REPLAY, restore=True), REPLAY), "restored-donor")
        self.assertEqual(classify(self.log(BROWSER), BROWSER), "cold-cache")

    def test_refusal(self):
        for log, run in [(b"", BROWSER), (self.log(REPLAY), REPLAY),
                         (self.log(DONOR), DONOR), (self.log(BROWSER, restore=True), BROWSER),
                         (self.log(REPLAY, restore=True).replace(DONOR.encode(), BROWSER.encode()), REPLAY),
                         (self.log(BROWSER) * 2, BROWSER),
                         (self.log(BROWSER), "unknown")]:
            with self.subTest(run=run):
                with self.assertRaises(ValueError):
                    classify(log, run)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("logs", nargs="*")
    args = parser.parse_args()
    if args.self_test:
        if args.logs:
            parser.error("No logs with --self-test")
        unittest.main(argv=[__file__])
    else:
        if len(args.logs) != 3:
            parser.error("Expected donor, replay, browser job logs in order")
        for run, path in zip((DONOR, REPLAY, BROWSER), args.logs):
            print(f"PASS {run}: {classify(read_bounded(path), run)}")
        print("PASS: cache lineage only; NOT historical dependency bytes, link membership or license clearance")
