#!/usr/bin/env python3
"""Stage an isolated equal-join contour-phase hypothesis on pinned v2.5.0.

Upstream source remains on the disposable runner (OrcaSlicer AGPL-3.0).
This is NOT invoked by the accepted engine build.
"""
import argparse
import hashlib
from pathlib import Path

UPSTREAM_BLOB = "ce35b145d289b92fff2d75344366d82d334e8468"
OLD = "joins > best_joins"
# Forward contour order wins a tie against the primary length order.
# Backward order replaces the winner only for a strict improvement.
NEW = "joins > best_joins || (joins == best_joins && !backwards)"
SITE = "if (const size_t joins = count_joins(along_contour); " + OLD + ") {"


def stage(raw):
    digest = hashlib.sha1(b"blob " + str(len(raw)).encode("ascii") + b"\0" + raw).hexdigest()
    if digest != UPSTREAM_BLOB:
        raise ValueError("Unexpected upstream FillBase.cpp blob")
    src = raw.decode("utf-8")
    if src.count(SITE) != 1:
        raise ValueError("Expected exactly one pinned contour selection site")
    return src.replace(SITE, SITE.replace(OLD, NEW), 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    raw = args.source.read_bytes()
    candidate = stage(raw)
    args.out.mkdir()
    (args.out / "FillBase.cpp").write_bytes(candidate.encode("utf-8"))
    # Test the very same expression installed in the upstream conditional.
    (args.out / "phase-condition.inc").write_text(NEW + "\n", encoding="utf-8")
    if args.source.read_bytes() != raw:
        raise AssertionError("Source changed")
    print("PASS: one pinned contour selection site staged, source unchanged")


if __name__ == "__main__":
    main()
