#!/usr/bin/env python3
"""Compare native OrcaSlicer and WASM G-code commands, without masking differences.

Only blank lines and semicolon comments are ignored. This is a strict ordered
command comparison; it cannot by itself prove complete feature parity.
"""
import argparse
from collections import Counter
from decimal import Decimal, InvalidOperation
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path
import re
import sys
from heater_setpoint_diagnostic import heater_setpoint_differences
from fan_request_diagnostic import fan_request_differences

PARAM = re.compile(r'^([A-Za-z])([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$')
CODE = re.compile(r'^[GMT]\d+(?:\.\d+)?$|^T\d+$|^N\d+$', re.I)

# Only split common compact movement syntax (G1X10Y20E1). Do not reinterpret
# vendor M-codes, macros or opaque commands. A malformed compact movement is
# kept verbatim so the strict ordered comparison can expose the difference.
# In compact G-code "X1E2" means X1 followed by E2; exponent notation needs
# an explicit exponent sign ("X1E+2") to avoid stealing the E word.
COMPACT_MOTION_HEAD = re.compile(
    r'^(?:(N\d+)\s*)?(G0*[0123](?:\.0+)?)(?=[A-Za-z\s]|$)', re.I | re.ASCII
)
COMPACT_MOTION_WORD = re.compile(
    r'\s*([A-Za-z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]\d+)?)',
    re.I | re.ASCII
)

def split_motion_words(line):
    """Tokenize a whole compact G0-G3 line, or leave it strictly untouched."""
    head = COMPACT_MOTION_HEAD.match(line)
    if head is None:
        return line.split()
    result = ([head.group(1)] if head.group(1) else []) + [head.group(2)]
    index = head.end()
    while index < len(line):
        if line[index:].isspace():
            break
        word = COMPACT_MOTION_WORD.match(line, index)
        if word is None:
            return line.split()
        result.append(word[1].upper() + word[2])
        index = word.end()
    return result

def exact_decimal_word(value):
    """Canonicalize numeric spelling without rounding to Decimal context precision."""
    try:
        sign, digits, exponent = Decimal(value).as_tuple()
        if not any(digits):
            return str(Decimal((sign, (0,), 0)))
        end = len(digits)
        while digits[end - 1] == 0:
            end -= 1
        return str(Decimal((sign, digits[:end], exponent + len(digits) - end)))
    except (InvalidOperation, ValueError, OverflowError):
        # An unrepresentable numeric word stays opaque, not silently equal.
        return None


def before_semicolon_comment(line):
    """Remove only an unambiguous semicolon comment.

    Preserve parenthesized text and double-quoted payloads; a semicolon
    within either cannot hide a later command word or string difference.
    Nested/unmatched delimiters remain opaque. This is a conservative
    comparison policy, not a firmware-specific comment grammar.
    """
    # Klipper extended commands accept shell-style single quotes and escaped
    # semicolons. Limit that grammar to named commands: an apostrophe in an
    # ordinary M117 message is not necessarily a quote.
    named = NAMED_COMMAND.match(line.lstrip())
    extended = bool(named and not CODE.fullmatch(named[1])
                    and not COMPACT_MOTION_HEAD.match(line.lstrip()))
    inside = escaped = False
    quote = None
    for index, char in enumerate(line):
        if escaped:
            escaped = False
        elif quote:
            if char == '\\' and quote == '"':
                escaped = True
            elif char == quote:
                quote = None
        elif char == '\\' and extended and not inside:
            escaped = True
        elif (char == '"' or (char == "'" and extended)) and not inside:
            quote = char
        elif char == '(':
            if inside:
                return line
            inside = True
        elif char == ')':
            if not inside:
                return line
            inside = False
        elif char == ';' and not inside:
            return line[:index]
    return line


# Text or filename arguments are not machine parameters. Marlin gcode.h
# documents M0/M1 prompts and M23/M28/M30/M32/M33/M928 file operations.
# Named firmware commands (e.g. Orca v2.5.0 SET_PRESSURE_ADVANCE) also
# have their own argument grammar; preserve them rather than guessing.
OPAQUE_MESSAGE = re.compile(
    r'^(?:N[0-9]+\s*)?M0*(?:0|1|23|28|30|32|33|117|118|928)(?:\.0+)?(?=[^0-9.]|$)',
    re.I | re.ASCII)
NAMED_COMMAND = re.compile(
    r'^(?:N[0-9]+\s+)?([A-Za-z_][A-Za-z0-9_]*)(?=\s|$)', re.I | re.ASCII)


def is_opaque_command(text):
    if '"' in text or OPAQUE_MESSAGE.match(text):
        return True
    if COMPACT_MOTION_HEAD.match(text):
        return False
    named = NAMED_COMMAND.match(text)
    # Preserve ordinary G/M/T/N opcodes; compact motion is parsed separately.
    return bool(named and not CODE.fullmatch(named[1]))


def canonical(path):
    commands = []
    for n, line in enumerate(path.read_text(encoding='utf-8-sig', errors='strict').splitlines(), 1):
        text = before_semicolon_comment(line).strip()
        if not text:
            continue
        # Quoted payloads may contain significant whitespace and words
        # resembling numeric parameters. Do not tokenize or normalize them.
        if is_opaque_command(text):
            commands.append((n, text))
            continue
        normalized = []
        for token in split_motion_words(text):
            # G20/G90/M100/T200/N10 also match the generic word pattern.
            # Keep opcodes intact: Decimal normalization would turn G20
            # into G2E+1 and break modal state tracking or hide mismatches.
            if CODE.fullmatch(token):
                normalized.append(token.upper())
            else:
                m = PARAM.fullmatch(token)
                if m:
                    value = exact_decimal_word(m[2])
                    normalized.append(m[1].upper() + value if value is not None else token)
                else:
                    normalized.append(token)
        commands.append((n, ' '.join(normalized)))
    return commands


# Use a finite, source-informed tag vocabulary. A free-text comment or
# unknown vendor label must never become a raw string in archived diagnostics.
KNOWN_FEATURE_TAGS = frozenset((
    'outer wall', 'inner wall', 'overhang wall', 'top surface',
    'bottom surface', 'internal solid infill', 'solid infill',
    'sparse infill', 'gap infill', 'bridge', 'external bridge',
    'internal bridge', 'bridge infill', 'internal bridge infill',
    'bridge over infill', 'skirt', 'brim', 'support', 'support interface',
    # Native v2.5.0 role_to_string: distinct observed feature labels.
    'ironing', 'support transition', 'prime tower',
))
FEATURE_DIRECTIVE = re.compile(r'^;\s*(?:TYPE|FEATURE)\s*:', re.I)
FEATURE_VALUE = re.compile(r'^;\s*(?:TYPE|FEATURE)\s*:\s*([^;\r\n]{1,80})\s*$', re.I)


def gcode_feature_context(path):
    """Recognized explicit comment label per physical command line.

    Malformed/unknown directives clear the old label rather than incorrectly
    inheriting it. The comparator still ignores every comment for equality.
    """
    active = None
    context = {}
    for line_no, line in enumerate(
            path.read_text(encoding='utf-8-sig', errors='strict').splitlines(), 1):
        stripped = line.strip()
        if FEATURE_DIRECTIVE.match(stripped):
            tag = FEATURE_VALUE.fullmatch(stripped)
            label = ' '.join(tag[1].lower().split()) if tag else None
            active = label if label in KNOWN_FEATURE_TAGS else None
        elif before_semicolon_comment(line).strip():
            context[line_no] = active
    return context


def feature_deposition_summary(stats):
    """Numeric planar positive-E G1 footprints; no raw G-code or unknown tags."""
    return {
        'known_tagged_moves': sum(v['moves'] for k, v in stats.items()
                                  if k != 'unclassified'),
        'unclassified_moves': stats.get('unclassified', {}).get('moves', 0),
        'by_feature': {
            key: {
                'moves': value['moves'],
                'linear_xy_mm': rounded_mm(value['xy']),
                'positive_e_mm': format(value['e'].normalize(), 'f'),
            }
            for key, value in sorted(stats.items())
        },
    }


def feature_deposition_deltas(native, wasm):
    """Signed WASM-minus-native feature differences, largest XY gap first.

    Keys come solely from the bounded, verified comment-tag vocabulary or
    'unclassified'. Missing tags count as zero *observed tagged moves*, not
    proof that a physical feature is absent from the model.
    """
    zero = {'moves': 0, 'xy': Decimal(0), 'e': Decimal(0)}
    changed = []
    for label in sorted(set(native) | set(wasm)):
        a, b = native.get(label, zero), wasm.get(label, zero)
        if a != b:
            changed.append((abs(b['xy'] - a['xy']), label, a, b))
    changed.sort(key=lambda item: (-item[0], item[1]))
    return [{
        'feature': label,
        'native_moves': a['moves'],
        'wasm_moves': b['moves'],
        'wasm_minus_native_moves': b['moves'] - a['moves'],
        'wasm_minus_native_linear_xy_mm': rounded_mm(b['xy'] - a['xy']),
        'wasm_minus_native_positive_e_mm':
            format((b['e'] - a['e']).normalize(), 'f'),
    } for _, label, a, b in changed]

def feature_z_deposition_deltas(native, wasm):
    """Rank bounded (tag, exact Z) G1 differences without raw commands.

    Missing labels mean zero *observed* tagged deposition, not proven
    absence of that physical print feature.
    """
    zero = {'moves': 0, 'xy': Decimal(0), 'e': Decimal(0)}
    changed = []
    for feature, z in set(native) | set(wasm):
        a = native.get((feature, z), zero)
        b = wasm.get((feature, z), zero)
        if a != b:
            changed.append((abs(b['xy'] - a['xy']), z, feature, a, b))
    changed.sort(key=lambda row: (-row[0], row[1], row[2]))
    examples = []
    for _, z, feature, a, b in changed[:15]:
        examples.append({
            'z_mm': format(z.normalize(), 'f'),
            'feature': feature,
            'native_moves': a['moves'],
            'wasm_moves': b['moves'],
            'wasm_minus_native_moves': b['moves'] - a['moves'],
            'wasm_minus_native_linear_xy_mm': rounded_mm(b['xy'] - a['xy']),
            'wasm_minus_native_positive_e_mm':
                format((b['e'] - a['e']).normalize(), 'f'),
        })
    return len(changed), examples

MOTION = re.compile(r'^G0*[0123](?:\.0+)?$', re.I)

# Only the fixture deposition metrics interpret padded modal aliases.
# Original command spellings remain untouched for strict comparison.
FIXTURE_MODAL = re.compile(r'^G0*(17|18|19|20|21|90|91|92)(?:\.0+)?$', re.I)
FIXTURE_ARC_CENTER_MODAL = re.compile(r'^G0*(90|91)\.1$', re.I)


def fixture_modal_opcode(opcode):
    mode = FIXTURE_MODAL.fullmatch(opcode)
    if mode:
        return 'G' + mode[1]
    arc_center = FIXTURE_ARC_CENTER_MODAL.fullmatch(opcode)
    if arc_center:
        return 'G' + arc_center[1] + '.1'
    return opcode


def count_motion(commands):
    """Minimal fixture sanity check; NOT a printer-safety or parity proof."""
    count = 0
    for _, command in commands:
        tokens = command.split()
        if tokens and re.fullmatch(r'N\d+', tokens[0], re.I):
            tokens = tokens[1:]
        if tokens and MOTION.fullmatch(tokens[0]):
            count += 1
    return count

EXTRUSION_MOTION = re.compile(r'^G0*[123](?:\.0+)?$', re.I)

def valid_g17_arc(start, end, words, units, absolute_arc_centers):
    """Conservatively require a geometrically possible XY arc for fixture counting.

    This only validates G17 planar circular geometry, not firmware semantics
    or extrusion volume. Unsupported/ambiguous arcs fail closed.
    """
    has_radius = 'R' in words
    has_center = 'I' in words or 'J' in words
    if has_radius == has_center:
        return False  # neither definition, or conflicting R and I/J
    dx, dy = end['X'] - start['X'], end['Y'] - start['Y']
    if has_radius:
        radius = abs(words['R'] * units)
        chord_sq = dx * dx + dy * dy
        return radius > 0 and chord_sq > 0 and chord_sq <= 4 * radius * radius
    if absolute_arc_centers:
        cx = words['I'] * units if 'I' in words else start['X']
        cy = words['J'] * units if 'J' in words else start['Y']
    else:
        cx = start['X'] + words.get('I', Decimal(0)) * units
        cy = start['Y'] + words.get('J', Decimal(0)) * units
    r0 = math.hypot(float(start['X'] - cx), float(start['Y'] - cy))
    r1 = math.hypot(float(end['X'] - cx), float(end['Y'] - cy))
    return (math.isfinite(r0) and math.isfinite(r1) and r0 > 0
            and abs(r0 - r1) <= max(0.05, r0 * 0.001))

# Keep the optional exact-stroke census bounded. This is not a union of
# geometry: splitting a stroke into two is deliberately reported as different.
MAX_STROKE_CENSUS_MOVES = 100_000


class PlanarStrokeCensus:
    def __init__(self, limit=MAX_STROKE_CENSUS_MOVES):
        self.limit = limit
        self.moves = 0
        self.directed = Counter()
        self.sparse_undirected = Counter()
        self.feature_undirected = {}
        self.outer_wall_bounds = {}

    def add(self, z, start, end, feature=None):
        self.moves += 1
        if self.moves > self.limit:
            self.directed.clear()
            self.sparse_undirected.clear()
            self.feature_undirected.clear()
            self.outer_wall_bounds.clear()
            return
        self.directed[(z, (start['X'], start['Y']),
                       (end['X'], end['Y']))] += 1
        key = (z, *sorted(((start['X'], start['Y']), (end['X'], end['Y']))))
        label = feature if feature in KNOWN_FEATURE_TAGS else 'unclassified'
        self.feature_undirected.setdefault(label, Counter())[key] += 1
        if feature == 'sparse infill':
            self.sparse_undirected[key] += 1
        if feature == 'outer wall':
            bounds = self.outer_wall_bounds.get(z)
            for point in (start, end):
                x, y = point['X'], point['Y']
                bounds = [x, y, x, y] if bounds is None else [
                    min(bounds[0], x), min(bounds[1], y),
                    max(bounds[2], x), max(bounds[3], y)]
            self.outer_wall_bounds[z] = bounds


def planar_stroke_comparison(native, wasm):
    """Exact endpoint multiset counts only; no coordinates or G-code exported.

    Reordering and direction reversal can be distinguished from changed
    segmentation. E amount, speed, feature, arcs and sloped moves are not
    compared here. A census match is never a strict parity override.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None

    def undirected(census):
        result = Counter()
        for (z, start, end), count in census.directed.items():
            result[(z, *sorted((start, end)))] += count
        return result

    directed_shared = sum((native.directed & wasm.directed).values())
    undirected_shared = sum((undirected(native) & undirected(wasm)).values())
    return {
        'native_moves': native.moves,
        'wasm_moves': wasm.moves,
        'shared_directed_moves': directed_shared,
        'shared_undirected_moves': undirected_shared,
        'native_only_undirected_moves': native.moves - undirected_shared,
        'wasm_only_undirected_moves': wasm.moves - undirected_shared,
    }


def sparse_stroke_z_comparison(native, wasm):
    """Localize exact tagged sparse-infill endpoint multiset differences by Z.

    A split or reversed stroke is not interpreted as geometric coverage:
    reversal is equivalent, segmentation is not. Lengths sum unmatched
    whole strokes with multiplicity, not uncovered line coverage. No XY
    endpoints or source commands are returned and strict parity is unchanged.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    a, b = native.sparse_undirected, wasm.sparse_undirected
    shared = a & b
    native_only, wasm_only = a - b, b - a
    by_z = {}
    for side, strokes in (('native', native_only), ('wasm', wasm_only)):
        for (z, start, end), count in strokes.items():
            row = by_z.setdefault(z, {'native_moves': 0, 'wasm_moves': 0,
                                      'native_mm': Decimal(0), 'wasm_mm': Decimal(0)})
            dx, dy = end[0] - start[0], end[1] - start[1]
            row[side + '_moves'] += count
            row[side + '_mm'] += (dx * dx + dy * dy).sqrt() * count
    return {
        'native_tagged_moves': sum(a.values()),
        'wasm_tagged_moves': sum(b.values()),
        'shared_undirected_moves': sum(shared.values()),
        'native_only_undirected_moves': sum(native_only.values()),
        'wasm_only_undirected_moves': sum(wasm_only.values()),
        'different_z_levels': len(by_z),
        'native_only_whole_stroke_mm': rounded_mm(sum(
            (row['native_mm'] for row in by_z.values()), Decimal(0))),
        'wasm_only_whole_stroke_mm': rounded_mm(sum(
            (row['wasm_mm'] for row in by_z.values()), Decimal(0))),
        'first_z_differences': [
            {'z_mm': format(z.normalize(), 'f'),
             'native_only_moves': by_z[z]['native_moves'],
             'wasm_only_moves': by_z[z]['wasm_moves'],
             'native_only_whole_stroke_mm': rounded_mm(by_z[z]['native_mm']),
             'wasm_only_whole_stroke_mm': rounded_mm(by_z[z]['wasm_mm'])}
            for z in sorted(by_z)[:15]
        ],
    }


def sparse_collinear_z_coverage(native, wasm):
    """Exact collinear union of tagged planar G1 paths, independent of splits.

    This is observed centreline coverage, not material volume or a tolerance
    match. Repeated strokes count once; crossing points have zero length.
    Bound coordinate magnitude and precision before rational arithmetic.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    return collinear_z_coverage(native.sparse_undirected, wasm.sparse_undirected)


def collinear_z_coverage(native_strokes, wasm_strokes):
    """Internal bounded-input line-union calculation for a single role."""
    groups = {}
    for side, strokes in enumerate((native_strokes, wasm_strokes)):
        for z, start, end in strokes:
            if any(not v.is_finite() or abs(v) > 1000000
                   or v.as_tuple().exponent < -12
                   for v in (z, *start, *end)):
                return None
            # Use the dominant axis as interval parameter, so |slope| <= 1.
            x0, y0 = map(Fraction, start)
            x1, y1 = map(Fraction, end)
            if x0 == x1 and y0 == y1:
                continue
            swap = abs(y1 - y0) > abs(x1 - x0)
            if swap:
                x0, y0, x1, y1 = y0, x0, y1, x1
            slope = (y1 - y0) / (x1 - x0)
            key = (z, swap, slope, y0 - slope * x0)
            events = groups.setdefault(key, {})
            for x, delta in ((min(x0, x1), 1), (max(x0, x1), -1)):
                event = events.setdefault(x, [0, 0])
                event[side] += delta
    by_z = {}
    for (z, swap, slope, intercept), events in sorted(groups.items()):
        # Exact rational sweep; convert only the final length to Decimal.
        counts = [0, 0]
        widths = [Fraction(0), Fraction(0), Fraction(0)]
        previous = None
        for x, delta in sorted(events.items()):
            if previous is not None and any(counts):
                kind = 0 if all(counts) else 1 if counts[0] else 2
                widths[kind] += x - previous
            counts = [a + b for a, b in zip(counts, delta)]
            previous = x
        factor = (1 + (Decimal(slope.numerator) /
                       Decimal(slope.denominator)) ** 2).sqrt()
        row = by_z.setdefault(z, [Decimal(0)] * 3)
        for i, width in enumerate(widths):
            row[i] += Decimal(width.numerator) / Decimal(width.denominator) * factor

    def lengths(row):
        return dict(zip(('shared_mm', 'native_only_mm', 'wasm_only_mm'),
                        map(rounded_mm, row)))

    changed = [(z, row) for z, row in by_z.items() if row[1] or row[2]]
    changed.sort(key=lambda item: (-(item[1][1] + item[1][2]), item[0]))
    totals = [sum((row[i] for row in by_z.values()), Decimal(0))
              for i in range(3)]
    return {
        **lengths(totals),
        'native_tagged_strokes': sum(native_strokes.values()),
        'wasm_tagged_strokes': sum(wasm_strokes.values()),
        'different_z_levels': len(changed),
        'largest_z_differences': [
            {'z_mm': format(z.normalize(), 'f'), **lengths(row)}
            for z, row in changed[:15]
        ],
    }


def feature_stroke_coverage(native, wasm):
    """Fixed-label endpoint and line-union differences, not print parity.

    Compare roles independently. Unknown tags stay unclassified; no XY
    coordinates, raw comments, extrusion amounts or traversal order emitted.
    The existing overall census limit also bounds the sum of role strokes.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    reports = {}
    for label in sorted(set(native.feature_undirected) | set(wasm.feature_undirected)):
        a = native.feature_undirected.get(label, Counter())
        b = wasm.feature_undirected.get(label, Counter())
        coverage = collinear_z_coverage(a, b)
        if coverage is None:
            return None
        reports[label] = {
            **coverage,
            'native_only_undirected_moves': sum((a - b).values()),
            'wasm_only_undirected_moves': sum((b - a).values()),
        }
    return reports


def feature_endpoint_proximity(native, wasm, candidate_limit=1_000_000):
    """Classify exact-unmatched planar G1 endpoints by nearby counterparts.

    Same role and exact Z only. For each unmatched stroke independently,
    compare both orientations using maximum absolute XY endpoint error.
    This is an existential witness, not a bijection or a relaxed parity gate:
    multiple strokes may have the same nearby counterpart. Multiplicity is
    retained in counts. No XY positions or raw commands leave this function.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    thresholds = tuple(map(Decimal, ('0.001', '0.01', '0.1')))
    cell = thresholds[-1]
    remaining = candidate_limit

    def grid(point):
        return tuple(math.floor(v / cell) for v in point)

    def directed_counts(source, target):
        nonlocal remaining
        index = {}
        for z, start, end in target:
            for p, q in ((start, end), (end, start)):
                index.setdefault((z, *grid(p)), []).append((p, q))
        counts = [0] * len(thresholds)
        for (z, start, end), count in source.items():
            i, j = grid(start)
            best = None
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for p, q in index.get((z, i + dx, j + dy), ()):
                        remaining -= 1
                        if remaining < 0:
                            return None
                        error = max(abs(a - b) for a, b in
                                    zip((*start, *end), (*p, *q)))
                        if best is None or error < best:
                            best = error
            if best is not None:
                for k, threshold in enumerate(thresholds):
                    if best <= threshold:
                        counts[k] += count
        return {
            'exact_unmatched_moves': sum(source.values()),
            'nearby_at_0_001_mm': counts[0],
            'nearby_at_0_01_mm': counts[1],
            'nearby_at_0_1_mm': counts[2],
            'without_nearby_at_0_1_mm': sum(source.values()) - counts[2],
        }

    reports = {}
    for role in sorted(set(native.feature_undirected) | set(wasm.feature_undirected)):
        a = native.feature_undirected.get(role, Counter())
        b = wasm.feature_undirected.get(role, Counter())
        for strokes in (a, b):
            for z, start, end in strokes:
                if any(not v.is_finite() or abs(v) > 1000000
                       or v.as_tuple().exponent < -12
                       for v in (z, *start, *end)):
                    return None
        left, right = a - b, b - a
        n = directed_counts(left, right)
        w = directed_counts(right, left)
        if n is None or w is None:
            return None
        reports[role] = {'native': n, 'wasm': w}
    return reports


def feature_endpoint_incidence(native, wasm):
    """Compare vertices and degrees of exact-unmatched, undirected strokes.

    Cancel identical edges first, then compare endpoint incidence within each
    recognized role and exact deposited Z. Equal incidence with different
    edges suggests changed connectivity, not necessarily the same toolpath.
    Splitting an edge introduces a vertex. Counts retain multiplicity and do
    not expose positions, source comments, or commands.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None

    def incidence(strokes):
        vertices = Counter()
        for (z, start, end), count in strokes.items():
            vertices[(z, start)] += count
            vertices[(z, end)] += count
        return vertices

    def components(left, right, n, w):
        # Vertices carry exact Z; roles are already separated by the caller.
        # Cancelled edges cannot connect residual components. The graph has at
        # most twice the bounded residual stroke count in distinct vertices.
        adjacency = {}
        for strokes in (left, right):
            for z, start, end in strokes:
                p, q = (z, start), (z, end)
                adjacency.setdefault(p, set()).add(q)
                adjacency.setdefault(q, set()).add(p)
        remaining = set(adjacency)
        counts = dict(components=0, balanced_components=0,
                      simple_alternating_cycles=0, imbalanced_components=0,
                      native_edges_in_balanced_components=0,
                      wasm_edges_in_balanced_components=0,
                      vertices_in_simple_alternating_cycles=0,
                      simple_alternating_open_paths=0,
                      opposite_engine_end_paths=0,
                      same_engine_end_paths=0,
                      native_edges_in_open_paths=0,
                      wasm_edges_in_open_paths=0,
                      max_open_path_edges=0,
                      opposite_end_same_x=0, opposite_end_same_y=0,
                      opposite_end_within_0_001_mm=0,
                      opposite_end_within_0_01_mm=0,
                      opposite_end_within_0_1_mm=0)
        while remaining:
            root = remaining.pop()
            stack = [root]
            balanced = simple = open_path = True
            native_ends = wasm_ends = 0
            native_end = wasm_end = None
            nd = wd = size = 0
            while stack:
                v = stack.pop()
                size += 1
                nd += n[v]
                wd += w[v]
                balanced &= n[v] == w[v]
                simple &= n[v] == w[v] == 1
                # One edge at an endpoint, one of each colour at each
                # interior vertex. Multiplicity or self-loops cannot pass.
                degree = (n[v], w[v])
                native_ends += degree == (1, 0)
                wasm_ends += degree == (0, 1)
                if degree == (1, 0):
                    native_end = v[1]
                elif degree == (0, 1):
                    wasm_end = v[1]
                open_path &= degree in ((1, 0), (0, 1), (1, 1)) and v not in adjacency[v]
                for q in adjacency[v]:
                    if q in remaining:
                        remaining.remove(q)
                        stack.append(q)
            counts['components'] += 1
            if balanced:
                counts['balanced_components'] += 1
                counts['native_edges_in_balanced_components'] += nd // 2
                counts['wasm_edges_in_balanced_components'] += wd // 2
                # Each vertex has one edge of each colour: a connected
                # alternating cycle, not evidence of traversal order.
                if simple:
                    counts['simple_alternating_cycles'] += 1
                    counts['vertices_in_simple_alternating_cycles'] += size
            else:
                counts['imbalanced_components'] += 1
                if open_path and native_ends + wasm_ends == 2:
                    counts['simple_alternating_open_paths'] += 1
                    counts['opposite_engine_end_paths' if native_ends == wasm_ends
                           else 'same_engine_end_paths'] += 1
                    if native_ends == wasm_ends == 1:
                        # Compare the two exclusive vertices only; exact Z and
                        # role are fixed by the component. L-infinity distance
                        # is diagnostic, not a tolerance in the parity gate.
                        dx, dy = (abs(a - b) for a, b in zip(native_end, wasm_end))
                        delta = max(dx, dy)
                        counts['opposite_end_same_x'] += dx == 0
                        counts['opposite_end_same_y'] += dy == 0
                        for limit, key in ((Decimal('0.001'), 'opposite_end_within_0_001_mm'),
                                           (Decimal('0.01'), 'opposite_end_within_0_01_mm'),
                                           (Decimal('0.1'), 'opposite_end_within_0_1_mm')):
                            counts[key] += delta <= limit
                    counts['native_edges_in_open_paths'] += nd // 2
                    counts['wasm_edges_in_open_paths'] += wd // 2
                    counts['max_open_path_edges'] = max(counts['max_open_path_edges'],
                                                        (nd + wd) // 2)
        return counts

    reports = {}
    for role in sorted(set(native.feature_undirected) | set(wasm.feature_undirected)):
        a = native.feature_undirected.get(role, Counter())
        b = wasm.feature_undirected.get(role, Counter())
        for strokes in (a, b):
            for z, start, end in strokes:
                if any(not v.is_finite() or abs(v) > 1000000
                       or v.as_tuple().exponent < -12
                       for v in (z, *start, *end)):
                    return None
        left, right = a - b, b - a
        n, w = incidence(left), incidence(right)
        shared = n.keys() & w.keys()
        reports[role] = {
            'native_unmatched_edges': sum(left.values()),
            'wasm_unmatched_edges': sum(right.values()),
            'shared_vertices': len(shared),
            'native_only_vertices': len(n.keys() - w.keys()),
            'wasm_only_vertices': len(w.keys() - n.keys()),
            'shared_vertices_with_different_degree': sum(n[v] != w[v] for v in shared),
            'native_only_endpoint_incidence': sum((n - w).values()),
            'wasm_only_endpoint_incidence': sum((w - n).values()),
            'same_residual_incidence': n == w,
            'residual_components': components(left, right, n, w),
        }
    return reports


def sparse_disjoint_x_coverage(native, wasm, left_max, right_min):
    """Localize sparse G1 coverage to two explicitly separated fixture regions.

    Require every tagged stroke to lie wholly on one side of the supplied
    open gap. Do not guess ownership from endpoints, comments or object IDs.
    A crossing or gap stroke makes attribution unavailable; global comparison
    is unaffected. Region names refer to spatial regions, not native objects.
    """
    bounds = (left_max, right_min)
    if any(not isinstance(v, Decimal) or not v.is_finite()
           or abs(v) > 1000000 or v.as_tuple().exponent < -12
           for v in bounds) or left_max >= right_min:
        raise ValueError('expected finite, ordered disjoint X region bounds')
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    regions = {name: [PlanarStrokeCensus(), PlanarStrokeCensus()]
               for name in ('left', 'right')}
    for side, census in enumerate((native, wasm)):
        for key, count in census.sparse_undirected.items():
            z, start, end = key
            if any(not v.is_finite() or abs(v) > 1000000
                   or v.as_tuple().exponent < -12
                   for v in (z, *start, *end)):
                return None
            if max(start[0], end[0]) <= left_max:
                name = 'left'
            elif min(start[0], end[0]) >= right_min:
                name = 'right'
            else:
                return None
            target = regions[name][side]
            target.sparse_undirected[key] += count
            target.moves += count
    # Do not label an entirely empty region as evidence of a second object.
    if any(not any(c.moves for c in pair) for pair in regions.values()):
        return None
    reports = {name: sparse_collinear_z_coverage(*pair)
               for name, pair in regions.items()}
    whole = sparse_collinear_z_coverage(native, wasm)
    if whole is None or any(row is None for row in reports.values()):
        return None
    # Disjoint half-planes cannot share a nonzero interval. Check conservation
    # at the existing six-decimal report precision (three rounded operands).
    for field in ('shared_mm', 'native_only_mm', 'wasm_only_mm'):
        if abs(sum(Decimal(row[field]) for row in reports.values())
               - Decimal(whole[field])) > Decimal('0.000002'):
            return None
    for field in ('native_tagged_strokes', 'wasm_tagged_strokes'):
        if sum(row[field] for row in reports.values()) != whole[field]:
            return None
    return reports


def outer_wall_bounds_comparison(native, wasm):
    """Compare explicit outer-wall G1 endpoint bounds, not physical wall width.

    Same exact Z only. Centre and span are bounding-box quantities, not
    inferred model placement or line-width settings. Missing tags are not
    evidence of missing physical walls. Never relax strict parity.
    """
    if native.moves > native.limit or wasm.moves > wasm.limit:
        return None
    a, b = native.outer_wall_bounds, wasm.outer_wall_bounds
    shared = sorted(set(a) & set(b))
    max_centre = max_span = None
    changed = 0
    examples = []
    def centre_span(bounds):
        x0, y0, x1, y1 = bounds
        return ((x0 + x1) / 2, (y0 + y1) / 2), (x1 - x0, y1 - y0)
    def fmt(values):
        return [format(v.normalize(), 'f') for v in values]
    for z in shared:
        ac, aw = centre_span(a[z])
        bc, bw = centre_span(b[z])
        dc = tuple(y - x for x, y in zip(ac, bc))
        dw = tuple(y - x for x, y in zip(aw, bw))
        max_centre = max(max_centre or Decimal(0), *map(abs, dc))
        max_span = max(max_span or Decimal(0), *map(abs, dw))
        if any(dc) or any(dw):
            changed += 1
            if len(examples) < 15:
                examples.append({
                    'z_mm': format(z.normalize(), 'f'),
                    'wasm_minus_native_centre_xy_mm': fmt(dc),
                    'wasm_minus_native_span_xy_mm': fmt(dw),
                })
    return {
        'native_tagged_z_levels': len(a),
        'wasm_tagged_z_levels': len(b),
        'shared_tagged_z_levels': len(shared),
        'different_shared_bounds_z_levels': changed,
        'max_abs_centre_axis_delta_mm': None if max_centre is None else fmt([max_centre])[0],
        'max_abs_span_axis_delta_mm': None if max_span is None else fmt([max_span])[0],
        'first_shared_bounds_differences': examples,
    }


def extrusion_move_metrics(commands, feature_context=None, feature_stats=None,
                           feature_z_stats=None, stroke_census=None):
    """Summarize positive E and G1 XY path length for fixture sanity.

    A present X/Y word alone does not prove movement: e.g. G1 X0 E1 at the
    initial position is priming, not deposited path. Track G90/G91, G92 and
    G20/G21 coordinates as well as M82/M83 and E resets. Arc center/radius
    words may indicate a full circle with no XY endpoint displacement.
    This is a conservative *fixture gate*, not a full firmware interpreter,
    watertightness test, deposited-volume or print-safety certification.
    """
    count = 0
    counted_e_mm = Decimal(0)
    counted_linear_xy_mm = Decimal(0)
    counted_linear_moves = 0
    # Only deposition on a constant-Z move is assigned to a Z plane.
    # Simultaneous XY+Z extrusion remains counted, but not as a flat layer.
    planar_layer_moves = {}
    # Numeric-only footprint for each observed constant-Z deposited stratum.
    # G17 arc lengths and mid-arc extrema are deliberately NOT approximated.
    planar_linear_stats = {}
    nonplanar_deposition_moves = 0
    z_position = Decimal(0)
    absolute_e = True
    absolute_xyz = True
    absolute_arc_centers = False
    plane = 'G17'
    units = Decimal(1)
    e_position = Decimal(0)
    xy = {'X': Decimal(0), 'Y': Decimal(0)}
    # An absolute E value cannot be compared across tool changes: some
    # firmware restores a per-tool E register or resets it during a change.
    # Relative E remains countable, but switching back to M82 requires G92 E.
    last_selected_tool = None
    e_reference_known = True
    seen_e_reference = False
    for line_no, command in commands:
        tokens = command.split()
        if tokens and re.fullmatch(r'N\d+', tokens[0], re.I):
            tokens = tokens[1:]
        if not tokens:
            continue
        opcode = tokens[0].upper()
        # A compact move that could not be fully tokenized remains opaque
        # for strict equality, but must invalidate geometry evidence. Otherwise
        # later valid strokes can be counted against an unknown modal position.
        if not MOTION.fullmatch(opcode) and COMPACT_MOTION_HEAD.match(command):
            return 0, None, None, 0, None, None, None
        if re.fullmatch(r'T\d+', opcode):
            tool = int(opcode[1:])
            # T255 and vendor-private selectors are not necessarily physical
            # extruders. Their effect on E is unknown, so require an explicit
            # re-anchor before accepting subsequent absolute-E deposition.
            if tool >= 255:
                e_reference_known = False
            else:
                if ((last_selected_tool is not None and
                     last_selected_tool != tool) or
                    (last_selected_tool is None and seen_e_reference)):
                    e_reference_known = False
                last_selected_tool = tool
            continue
        # M82 is absolute E, M83 is relative E. Preserve padded
        # command spelling for *strict* comparison, but interpret only these
        # well-defined numeric aliases in the deposition sanity gate.
        # The former M083-in-M82 branch could count phantom extrusion after
        # a relative retract or silently miss a real relative deposition.
        if re.fullmatch(r'M0*82(?:\.0+)?', opcode):
            absolute_e = True
            continue
        if re.fullmatch(r'M0*83(?:\.0+)?', opcode):
            absolute_e = False
            continue
        modal = fixture_modal_opcode(opcode)
        if modal == 'G90':
            absolute_xyz = True
            continue
        if modal == 'G91':
            absolute_xyz = False
            continue
        if modal in ('G17', 'G18', 'G19'):
            plane = modal
            continue
        if modal == 'G90.1':
            absolute_arc_centers = True
            continue
        if modal == 'G91.1':
            absolute_arc_centers = False
            continue
        if modal == 'G20':
            units = Decimal('25.4')
            continue
        if modal == 'G21':
            units = Decimal(1)
            continue
        words = {}
        stateful = modal == 'G92' or bool(MOTION.fullmatch(opcode))
        # The numeric diagnostic is not a firmware interpreter. Reject extra
        # motion axes and vendor parameters rather than silently counting a
        # plausible XY/E path with different actual modal semantics.
        if stateful:
            if modal == 'G92':
                allowed_stateful_words = frozenset('XYZE')
            elif int(Decimal(opcode[1:])) in (0, 1):
                allowed_stateful_words = frozenset('XYZEF')
            else:
                allowed_stateful_words = frozenset('XYZEIJKRF')
        for token in tokens[1:]:
            match = PARAM.fullmatch(token)
            if not match:
                if stateful:
                    # Opaque move/reset syntax leaves the position unknown.
                    # Never use later moves to satisfy the fixture gate.
                    return 0, None, None, 0, None, None, None
                continue
            letter = match[1].upper()
            if stateful and (letter in words or letter not in allowed_stateful_words):
                # Duplicate, unhandled or nonstandard motion parameters have
                # firmware-dependent meaning; never infer deposition from them.
                return 0, None, None, 0, None, None, None
            words[letter] = Decimal(match[2])
        if modal == 'G92':
            for axis in xy:
                if axis in words:
                    xy[axis] = words[axis] * units
            if 'E' in words:
                e_position = words['E'] * units
                e_reference_known = True
                seen_e_reference = True
            if 'Z' in words:
                z_position = words['Z'] * units
            continue
        if not MOTION.fullmatch(opcode):
            continue
        start_xy = xy.copy()
        start_z = z_position
        moved_xy = False
        for axis in xy:
            if axis not in words:
                continue
            requested = words[axis] * units
            new_position = requested if absolute_xyz else xy[axis] + requested
            moved_xy |= new_position != xy[axis]
            xy[axis] = new_position
        if 'Z' in words:
            requested_z = words['Z'] * units
            z_position = requested_z if absolute_xyz else z_position + requested_z
        code = int(Decimal(opcode[1:]))
        # An impossible G17 arc changes the interpreted XY endpoint even
        # when E is absent or retracting. Silently ignoring it would let
        # later straight moves satisfy a false deposition/parity gate.
        # Unsupported non-XY planes retain their existing excluded status.
        if code in (2, 3) and plane == 'G17' and (
                'K' in words or not valid_g17_arc(
                    start_xy, xy, words, units, absolute_arc_centers)):
            # K belongs to non-XY planes; ignoring it would make an
            # unsupported/misconfigured arc look like verified G17 geometry.
            return 0, None, None, 0, None, None, None
        if 'E' not in words:
            continue
        if absolute_e and not e_reference_known:
            # Do not manufacture deposition from an old extruder baseline.
            # The strict comparator still compares every original T command.
            return 0, None, None, 0, None, None, None
        seen_e_reference = True
        requested_e = words['E'] * units
        delta = requested_e - e_position if absolute_e else requested_e
        e_position = requested_e if absolute_e else e_position + requested_e
        if delta <= 0 or not EXTRUSION_MOTION.fullmatch(opcode):
            continue
        if code == 1 and not moved_xy:
            continue
        if code in (2, 3) and plane != 'G17':
            continue
        count += 1
        counted_e_mm += delta
        if start_z == z_position:
            planar_layer_moves[z_position] = planar_layer_moves.get(z_position, 0) + 1
            footprint = planar_linear_stats.setdefault(
                z_position, {'linear_moves': 0, 'g17_arc_moves': 0,
                             'linear_xy_mm': Decimal(0),
                             'linear_positive_e_mm': Decimal(0),
                             'linear_xy_endpoint_bounds_mm': None})
            if code in (2, 3):
                footprint['g17_arc_moves'] += 1
        else:
            nonplanar_deposition_moves += 1
        if code == 1:
            # Only G1 XY deposition is a straight segment. G17 arcs remain
            # in the extrusion count/E total but are excluded from this metric.
            dx = xy['X'] - start_xy['X']
            dy = xy['Y'] - start_xy['Y']
            length = (dx * dx + dy * dy).sqrt()
            counted_linear_xy_mm += length
            counted_linear_moves += 1
            if start_z == z_position:
                if stroke_census is not None:
                    stroke_census.add(z_position, start_xy, xy,
                                      (feature_context or {}).get(line_no))
                footprint['linear_moves'] += 1
                footprint['linear_xy_mm'] += length
                footprint['linear_positive_e_mm'] += delta
                if feature_stats is not None or feature_z_stats is not None:
                    # Observed deposited Z is not a validated native layer.
                    label = (feature_context or {}).get(line_no) or 'unclassified'
                    if feature_stats is not None:
                        entry = feature_stats.setdefault(
                            label, {'moves': 0, 'xy': Decimal(0), 'e': Decimal(0)})
                        entry['moves'] += 1
                        entry['xy'] += length
                        entry['e'] += delta
                    if feature_z_stats is not None:
                        item = feature_z_stats.setdefault(
                            (label, z_position),
                            {'moves': 0, 'xy': Decimal(0), 'e': Decimal(0)})
                        item['moves'] += 1
                        item['xy'] += length
                        item['e'] += delta
                bounds = footprint['linear_xy_endpoint_bounds_mm']
                for point in (start_xy, xy):
                    x, y = point['X'], point['Y']
                    if bounds is None:
                        bounds = [x, y, x, y]
                    else:
                        bounds = [min(bounds[0], x), min(bounds[1], y),
                                  max(bounds[2], x), max(bounds[3], y)]
                footprint['linear_xy_endpoint_bounds_mm'] = bounds
    return (count, counted_e_mm, counted_linear_xy_mm, counted_linear_moves,
            planar_layer_moves, nonplanar_deposition_moves, planar_linear_stats)


def count_extrusion_moves(commands):
    """Backward-compatible fixture count; diagnostics also sum positive E."""
    return extrusion_move_metrics(commands)[0]

def numeric_parameter_deltas(native_command, wasm_command):
    """Return diagnostic WASM-minus-native deltas for aligned numeric words."""
    if native_command is None or wasm_command is None:
        return []
    a, b = native_command[1].split(), wasm_command[1].split()
    if not a or not b or a[0] != b[0] or len(a) != len(b):
        return []
    deltas = []
    for original, candidate in zip(a[1:], b[1:]):
        x, y = PARAM.fullmatch(original), PARAM.fullmatch(candidate)
        if x and y and x[1].upper() == y[1].upper():
            delta = Decimal(y[2]) - Decimal(x[2])
            if delta:
                deltas.append({
                    'parameter': x[1].upper(),
                    'wasm_minus_native': str(delta.normalize()),
                })
    return deltas

def rounded_mm(value):
    """Format a rounded diagnostic length without scientific notation."""
    return format(value.quantize(Decimal('0.000001')).normalize(), 'f')


def only_z_footprints(heights, layers, footprints):
    """Bounded, numeric-only deposited G1 footprint at absent Z positions.

    Endpoint bounds omit arc interior points; lengths omit G17 curves.
    This deliberately cannot classify a feature, determine layer identity,
    prove equal settings or certify physical toolpaths.
    """
    if heights is None:
        return None
    result = []
    for z in heights[:15]:
        data = footprints[z]
        bounds = data['linear_xy_endpoint_bounds_mm']
        result.append({
            'z_mm': format(z.normalize(), 'f'),
            'deposition_moves': layers[z],
            'linear_moves': data['linear_moves'],
            'g17_arc_moves': data['g17_arc_moves'],
            'linear_xy_mm': rounded_mm(data['linear_xy_mm']),
            'linear_positive_e_mm': format(
                data['linear_positive_e_mm'].normalize(), 'f'),
            'linear_xy_endpoint_bounds_mm': None if bounds is None else [
                format(value.normalize(), 'f') for value in bounds],
        })
    return result



def shared_z_footprint_differences(native_layers, wasm_layers,
                                   native_footprints, wasm_footprints):
    """Find differing numeric G1 footprints at exact shared deposited Z values.

    Unlike one-sided Z diagnostics, this catches equal move counts with
    different XY lengths, positive E or endpoint bounds. The overall count
    is complete; only the first 15 numeric entries are returned. Do not
    infer feature identities or actual material volume from these metrics.
    """
    if native_layers is None or wasm_layers is None:
        return None, None
    total = 0
    examples = []
    for z in sorted(set(native_layers) & set(wasm_layers)):
        a, b = native_footprints[z], wasm_footprints[z]
        changed = (
            native_layers[z] != wasm_layers[z]
            or a['linear_moves'] != b['linear_moves']
            or a['g17_arc_moves'] != b['g17_arc_moves']
            or rounded_mm(a['linear_xy_mm']) != rounded_mm(b['linear_xy_mm'])
            or a['linear_positive_e_mm'] != b['linear_positive_e_mm']
            or a['linear_xy_endpoint_bounds_mm'] != b['linear_xy_endpoint_bounds_mm']
        )
        if not changed:
            continue
        total += 1
        if len(examples) < 15:
            examples.append({
                'z_mm': format(z.normalize(), 'f'),
                'native': only_z_footprints([z], native_layers, native_footprints)[0],
                'wasm': only_z_footprints([z], wasm_layers, wasm_footprints)[0],
                'wasm_minus_native_linear_xy_mm':
                    rounded_mm(b['linear_xy_mm'] - a['linear_xy_mm']),
                'wasm_minus_native_linear_positive_e_mm':
                    format((b['linear_positive_e_mm'] -
                            a['linear_positive_e_mm']).normalize(), 'f'),
            })
    return total, examples


# A single insertion can shift every following indexed command. Keep the strict
# gate intact, and separately count exact canonical command multiplicities.
MAX_COMMAND_CENSUS = 200_000


def command_census(native, wasm, limit=MAX_COMMAND_CENSUS):
    """Bounded lexical evidence only; order and machine state still matter."""
    if len(native) + len(wasm) > limit:
        return None
    a = [command for _, command in native]
    b = [command for _, command in wasm]
    prefix = 0
    while prefix < min(len(a), len(b)) and a[prefix] == b[prefix]:
        prefix += 1
    suffix = 0
    while suffix < min(len(a), len(b)) - prefix and a[-1-suffix] == b[-1-suffix]:
        suffix += 1
    ac, bc = Counter(a), Counter(b)
    shared = sum((ac & bc).values())
    return {
        'shared_exact_commands': shared,
        'native_only_commands': len(a) - shared,
        'wasm_only_commands': len(b) - shared,
        'common_prefix_commands': prefix,
        'common_suffix_commands': suffix,
        'same_command_multiset': ac == bc,
    }


def extrusion_override_events(commands, *, include_motion_positions=False):
    """Explicit M221 S words only; not effective firmware extrusion or volume.

    Pinned v2.5.0 GCodeProcessor::process_M221 handles S without T.
    A tool-specific or opaque request makes this diagnostic unavailable.
    """
    events = []
    motion_count = 0
    for _, command in commands:
        words = command.split()
        if words and re.fullmatch(r'N\d+', words[0], re.I):
            words = words[1:]
        if not words:
            continue
        if MOTION.fullmatch(words[0]):
            motion_count += 1
        if not re.fullmatch(r'M0*221(?:\.0+)?', words[0], re.I):
            if re.match(r'^(?:N\d+)?M0*221(?=[A-Za-z.*]|$)', words[0], re.I):
                return None
            continue
        if len(words) != 2:
            return None
        value = PARAM.fullmatch(words[1])
        if value is None or value[1].upper() != 'S':
            return None
        try:
            percent = Decimal(value[2])
        except (InvalidOperation, ValueError, OverflowError):
            return None
        if not percent.is_finite() or percent < 0:
            return None
        exact = exact_decimal_word(value[2])
        if exact is None:
            return None
        events.append((exact, motion_count) if include_motion_positions else exact)
    return events


def extrusion_override_differences(native_commands, wasm_commands):
    # Identical request values can be applied before different motion commands.
    # Motion ordinals are lexical anchors only, not matched geometry or time.
    native = extrusion_override_events(native_commands, include_motion_positions=True)
    wasm = extrusion_override_events(wasm_commands, include_motion_positions=True)
    count, samples = None, None
    position_count, position_samples = None, None
    if native is not None and wasm is not None:
        count, samples = 0, []
        position_count, position_samples = 0, []
        for i in range(max(len(native), len(wasm))):
            na = native[i] if i < len(native) else (None, None)
            wa = wasm[i] if i < len(wasm) else (None, None)
            a, ap = na
            b, bp = wa
            if ap != bp:
                position_count += 1
                if len(position_samples) < 15:
                    position_samples.append({'event_index': i,
                                             'native_preceding_motion_commands': ap,
                                             'wasm_preceding_motion_commands': bp})
            if a != b:
                count += 1
                if len(samples) < 15:
                    samples.append({'event_index': i, 'native_s_percent': a,
                                    'wasm_s_percent': b})
    return {
        'native_extrusion_override_events': None if native is None else len(native),
        'wasm_extrusion_override_events': None if wasm is None else len(wasm),
        'extrusion_override_difference_count': count,
        'first_extrusion_override_differences': samples,
        'extrusion_override_motion_position_difference_count': position_count,
        'first_extrusion_override_motion_position_differences': position_samples,
    }


def compare(native, wasm, min_extrusion_moves=0, sparse_x_gap=None):
    if min_extrusion_moves < 0:
        raise ValueError('minimum extrusion moves must not be negative')
    a, b = canonical(native), canonical(wasm)
    native_features, wasm_features = {}, {}
    native_feature_layers, wasm_feature_layers = {}, {}
    native_strokes, wasm_strokes = PlanarStrokeCensus(), PlanarStrokeCensus()
    differences = []
    mismatch_count = 0
    for i in range(max(len(a), len(b))):
        x, y = a[i] if i < len(a) else None, b[i] if i < len(b) else None
        if x is None or y is None or x[1] != y[1]:
            mismatch_count += 1
            if len(differences) < 15:
                entry = {'command_index': i, 'native': x, 'wasm': y}
                deltas = numeric_parameter_deltas(x, y)
                if deltas:
                    entry['parameter_deltas'] = deltas
                differences.append(entry)
    native_motion, wasm_motion = count_motion(a), count_motion(b)
    (native_extrusion, native_e_mm, native_linear_xy_mm, native_linear_moves,
     native_layers, native_nonplanar, native_footprints) = extrusion_move_metrics(
         a, gcode_feature_context(native), native_features, native_feature_layers,
         native_strokes)
    (wasm_extrusion, wasm_e_mm, wasm_linear_xy_mm, wasm_linear_moves,
     wasm_layers, wasm_nonplanar, wasm_footprints) = extrusion_move_metrics(
         b, gcode_feature_context(wasm), wasm_features, wasm_feature_layers,
         wasm_strokes)
    # Bounded, read-only per-Z differences: do not imply that a Z plane
    # represents a complete OrcaSlicer layer or deposited volume.
    planar_layer_differences = None
    native_only_z = None
    wasm_only_z = None
    if native_layers is not None and wasm_layers is not None:
        # Set membership is independent of how many moves each shared Z has.
        # Keep exact Decimal heights; never silently round distinct planes.
        native_only_z = sorted(set(native_layers) - set(wasm_layers))
        wasm_only_z = sorted(set(wasm_layers) - set(native_layers))
        planar_layer_differences = [
            {'z_mm': format(z.normalize(), 'f'),
             'native_moves': native_layers.get(z, 0),
             'wasm_moves': wasm_layers.get(z, 0)}
            for z in sorted(set(native_layers) | set(wasm_layers))
            if native_layers.get(z, 0) != wasm_layers.get(z, 0)
        ][:15]
    (shared_z_footprint_difference_count,
     shared_z_footprint_examples) = shared_z_footprint_differences(
         native_layers, wasm_layers, native_footprints, wasm_footprints)
    feature_z_count, feature_z_examples = (None, None)
    if native_layers is not None and wasm_layers is not None:
        feature_z_count, feature_z_examples = feature_z_deposition_deltas(
            native_feature_layers, wasm_feature_layers)
    issues = []
    # A malformed stateful command yields unknown deposition metrics, not
    # zero deposited material. Reject even when the optional minimum is 0:
    # two identical *invalid* files must never pass the strict fixture gate.
    if native_layers is None:
        issues.append('native has unsupported or malformed stateful geometry')
    if wasm_layers is None:
        issues.append('wasm has unsupported or malformed stateful geometry')
    if native_motion == 0:
        issues.append('native input has no G0/G1/G2/G3 motion commands')
    if wasm_motion == 0:
        issues.append('wasm input has no G0/G1/G2/G3 motion commands')
    if native_extrusion < min_extrusion_moves:
        issues.append(f'native has {native_extrusion} extrusion moves; expected at least {min_extrusion_moves}')
    if wasm_extrusion < min_extrusion_moves:
        issues.append(f'wasm has {wasm_extrusion} extrusion moves; expected at least {min_extrusion_moves}')
    return {
        **heater_setpoint_differences(a, b),
        **fan_request_differences(a, b),
        **extrusion_override_differences(a, b),
        'native': str(native), 'wasm': str(wasm),
        'native_commands': len(a), 'wasm_commands': len(b),
        'native_motion_commands': native_motion, 'wasm_motion_commands': wasm_motion,
        'native_extrusion_moves': native_extrusion, 'wasm_extrusion_moves': wasm_extrusion,
        # Positive commanded filament-axis E for counted XY deposition only.
        # This is not deposited material volume or an actual extrusion sensor.
        'native_counted_positive_e_mm': None if native_e_mm is None else str(native_e_mm.normalize()),
        'wasm_counted_positive_e_mm': None if wasm_e_mm is None else str(wasm_e_mm.normalize()),
        'counted_positive_e_delta_mm': None if native_e_mm is None or wasm_e_mm is None
            else str((wasm_e_mm - native_e_mm).normalize()),
        # Only positive-E G1 XY strokes (not G17 arc lengths or travels).
        # Rounded to 1 micrometre for a stable diagnostic display.
        'native_counted_linear_xy_moves': native_linear_moves,
        'wasm_counted_linear_xy_moves': wasm_linear_moves,
        'native_counted_linear_xy_mm': None if native_linear_xy_mm is None
            else rounded_mm(native_linear_xy_mm),
        'wasm_counted_linear_xy_mm': None if wasm_linear_xy_mm is None
            else rounded_mm(wasm_linear_xy_mm),
        'counted_linear_xy_delta_mm': None if native_linear_xy_mm is None or wasm_linear_xy_mm is None
            else rounded_mm(wasm_linear_xy_mm - native_linear_xy_mm),
        # Exact numeric Z locations of constant-height positive-E XY moves,
        # including valid G17 arcs. Changing Z during deposition is excluded.
        'native_counted_planar_z_levels': None if native_layers is None else len(native_layers),
        'wasm_counted_planar_z_levels': None if wasm_layers is None else len(wasm_layers),
        'native_counted_nonplanar_deposition_moves': native_nonplanar,
        'wasm_counted_nonplanar_deposition_moves': wasm_nonplanar,
        'first_counted_planar_z_differences': planar_layer_differences,
        # The 15-position preview of changed move counts does not tell us
        # whether an entire deposited Z plane is absent on one side.
        # Report full membership counts and bounded numeric-only examples.
        'native_only_counted_planar_z_levels': None if native_only_z is None else len(native_only_z),
        'wasm_only_counted_planar_z_levels': None if wasm_only_z is None else len(wasm_only_z),
        'first_native_only_counted_planar_z_mm': None if native_only_z is None
            else [format(z.normalize(), 'f') for z in native_only_z[:15]],
        'first_wasm_only_counted_planar_z_mm': None if wasm_only_z is None
            else [format(z.normalize(), 'f') for z in wasm_only_z[:15]],
        # Endpoint-only G1 footprint; arcs counted but not geometrically
        # reconstructed. Bounded by the existing 15 per-direction Z samples.
        'first_native_only_counted_planar_z_footprints':
            only_z_footprints(native_only_z, native_layers, native_footprints),
        'first_wasm_only_counted_planar_z_footprints':
            only_z_footprints(wasm_only_z, wasm_layers, wasm_footprints),
        # Shared exact Z levels can differ in geometry/E even when the
        # planar deposited move counts agree. Never classify these as prime
        # or model features; full-profile parity is still a separate gate.
        'shared_counted_planar_z_footprint_difference_count':
            shared_z_footprint_difference_count,
        'first_shared_counted_planar_z_footprint_differences':
            shared_z_footprint_examples,
        # Fixed-label, comment-attributed planar positive-E G1 footprint
        # census. Tag discrepancies are diagnostic only, NOT parity gates.
        'native_feature_tagged_planar_g1': None if native_layers is None
            else feature_deposition_summary(native_features),
        'wasm_feature_tagged_planar_g1': None if wasm_layers is None
            else feature_deposition_summary(wasm_features),
        'feature_category_differences': None if native_layers is None or wasm_layers is None
            else sorted(
                key for key in set(native_features) | set(wasm_features)
                if native_features.get(key) != wasm_features.get(key)
            ),
        # Signed category deltas are intentionally diagnostic-only. Ranked
        # by absolute XY difference to prioritize further profile audits.
        # No untrusted comment labels or executable G-code are included.
        'feature_category_deltas': None if native_layers is None or wasm_layers is None
            else feature_deposition_deltas(native_features, wasm_features),
        # Observed height/feature attribution, excluding arcs and sloped moves.
        'feature_z_difference_count': feature_z_count,
        'first_feature_z_differences': feature_z_examples,
        # Exact planar G1 stroke multiset, independent of traversal order.
        # Null for malformed input or a bounded census overflow.
        'planar_g1_stroke_census': None if native_layers is None or wasm_layers is None
            else planar_stroke_comparison(native_strokes, wasm_strokes),
        # Per-role exact endpoint and geometric union evidence, independent of order.
        'feature_planar_g1_coverage': None if native_layers is None or wasm_layers is None
            else feature_stroke_coverage(native_strokes, wasm_strokes),
        # Nearby exact-unmatched endpoints are a diagnostic, never a match gate.
        'feature_planar_g1_endpoint_proximity': None if native_layers is None or wasm_layers is None
            else feature_endpoint_proximity(native_strokes, wasm_strokes),
        # Residual endpoint graph evidence: not a parity or print gate.
        'feature_planar_g1_endpoint_incidence': None if native_layers is None or wasm_layers is None
            else feature_endpoint_incidence(native_strokes, wasm_strokes),
        # Exact tagged sparse infill strokes by Z; diagnostic only, not coverage.
        'sparse_infill_planar_g1_stroke_z': None if native_layers is None or wasm_layers is None
            else sparse_stroke_z_comparison(native_strokes, wasm_strokes),
        # Exact line-union coverage, distinct from whole-stroke differences.
        'sparse_infill_planar_g1_collinear_z': None if native_layers is None or wasm_layers is None
            else sparse_collinear_z_coverage(native_strokes, wasm_strokes),
        # Explicit, fixture-only attribution; never infer a separator.
        'sparse_infill_planar_g1_disjoint_x_z': None if sparse_x_gap is None
            or native_layers is None or wasm_layers is None
            else sparse_disjoint_x_coverage(native_strokes, wasm_strokes, *sparse_x_gap),
        'outer_wall_planar_g1_bounds': None if native_layers is None or wasm_layers is None
            else outer_wall_bounds_comparison(native_strokes, wasm_strokes),
        'minimum_extrusion_moves': min_extrusion_moves,
        'input_issues': issues,
        'native_sha256': hashlib.sha256(native.read_bytes()).hexdigest(),
        'wasm_sha256': hashlib.sha256(wasm.read_bytes()).hexdigest(),
        'match': mismatch_count == 0 and not issues,
        'mismatched_commands': mismatch_count,
        'canonical_command_census': command_census(a, b),
        'first_differences': differences,
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native', type=Path, required=True)
    parser.add_argument('--wasm', type=Path, required=True)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--min-extrusion-moves', type=int, default=0,
                        help='Optional minimum number of positive-E XY/arc moves on each side')
    parser.add_argument('--sparse-x-gap', type=Decimal, nargs=2,
                        metavar=('LEFT_MAX', 'RIGHT_MIN'),
                        help='Optional known empty X gap for a disjoint two-region fixture')
    args = parser.parse_args()
    if args.sparse_x_gap is not None:
        try:
            sparse_disjoint_x_coverage(PlanarStrokeCensus(), PlanarStrokeCensus(),
                                       *args.sparse_x_gap)
        except ValueError as exc:
            parser.error(str(exc))
    if args.min_extrusion_moves < 0:
        parser.error('--min-extrusion-moves must be nonnegative')
    report = compare(args.native, args.wasm, min_extrusion_moves=args.min_extrusion_moves,
                     sparse_x_gap=args.sparse_x_gap)
    output = json.dumps(report, ensure_ascii=False, indent=2)
    print(output)
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(output + '\n', encoding='utf-8')
    return 0 if report['match'] else 1

if __name__ == '__main__':
    sys.exit(main())
