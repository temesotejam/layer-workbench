import tempfile
import unittest
from pathlib import Path
from compare_gcode import (compare, PlanarStrokeCensus, planar_stroke_comparison,
                           sparse_stroke_z_comparison, command_census, feature_stroke_coverage,
                           feature_endpoint_proximity, feature_endpoint_incidence)

class ComparatorTests(unittest.TestCase):
    def run_compare(self, native, wasm, **kwargs):
        with tempfile.TemporaryDirectory() as directory:
            first = Path(directory) / 'native.gcode'
            second = Path(directory) / 'wasm.gcode'
            first.write_text(native, encoding='utf-8')
            second.write_text(wasm, encoding='utf-8')
            return compare(first, second, **kwargs)



    def test_explicit_m221_requests_are_diagnostic_only(self):
        base = 'M83\nM221 S95\nG1 X10 E1\nM221 S0\nG1 X20 E1\n'
        changed = base.replace('S95', 'S110.5')
        report = self.run_compare(base, changed)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_extrusion_override_events'], 2)
        self.assertEqual(report['wasm_extrusion_override_events'], 2)
        self.assertEqual(report['extrusion_override_difference_count'], 1)
        self.assertEqual(report['first_extrusion_override_differences'], [
            {'event_index': 0, 'native_s_percent': '95', 'wasm_s_percent': '110.5'}])
        self.assertEqual(report['counted_positive_e_delta_mm'], '0')
        equivalent = self.run_compare(base, base.replace('S95', 'S95.00'))
        self.assertTrue(equivalent['match'])
        self.assertEqual(equivalent['extrusion_override_difference_count'], 0)

    def test_m221_opaque_or_tool_specific_requests_are_unavailable(self):
        good = 'M83\nM221 S95\nG1 X10 E1\n'
        for opaque in ('M221 T1 S95', 'M221 S95 S100', 'M221',
                       'M221 S-1', 'M221S95', 'N10M221S95',
                       'M221.1 S95', 'M221 Sbad'):
            with self.subTest(opaque=opaque):
                report = self.run_compare(good, good.replace('M221 S95', opaque))
                self.assertFalse(report['match'])
                self.assertEqual(report['native_extrusion_override_events'], 1)
                self.assertIsNone(report['wasm_extrusion_override_events'])
                self.assertIsNone(report['extrusion_override_difference_count'])
                self.assertIsNone(report['first_extrusion_override_differences'])

    def test_m221_same_values_at_different_motion_positions(self):
        native = 'M83\nM221 S95\nG1 X10 E1\nG1 X20 E1\n'
        wasm = 'M83\nG1 X10 E1\nM221 S95\nG1 X20 E1\n'
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        self.assertEqual(report['extrusion_override_difference_count'], 0)
        self.assertEqual(report['extrusion_override_motion_position_difference_count'], 1)
        self.assertEqual(report['first_extrusion_override_motion_position_differences'], [
            {'event_index': 0, 'native_preceding_motion_commands': 0,
             'wasm_preceding_motion_commands': 1}])
        # Comments and nonmotion commands do not shift the lexical anchor.
        same_position = self.run_compare(native, native.replace('M221 S95',
                                         '; comment\nM400\nN10 M221 S95'))
        self.assertEqual(same_position['extrusion_override_motion_position_difference_count'], 0)
        opaque = self.run_compare(native, native.replace('M221 S95', 'M221 T1 S95'))
        self.assertIsNone(opaque['extrusion_override_motion_position_difference_count'])
        self.assertIsNone(opaque['first_extrusion_override_motion_position_differences'])

    def test_m221_event_count_padding_and_bounded_samples(self):
        native = 'M83\n' + 'N10 M0221 S95\n' * 20 + 'G1 X10 E1\n'
        wasm = 'M83\n' + 'M221 S96\n' * 19 + 'G1 X10 E1\n'
        report = self.run_compare(native, wasm)
        self.assertEqual(report['native_extrusion_override_events'], 20)
        self.assertEqual(report['wasm_extrusion_override_events'], 19)
        self.assertEqual(report['extrusion_override_difference_count'], 20)
        self.assertEqual(len(report['first_extrusion_override_differences']), 15)
        self.assertEqual(report['extrusion_override_motion_position_difference_count'], 1)
        self.assertEqual(report['first_extrusion_override_motion_position_differences'], [
            {'event_index': 19, 'native_preceding_motion_commands': 0,
             'wasm_preceding_motion_commands': None}])
        absent = self.run_compare('M83\nG1 X10 E1\n', 'M83\nG1 X10 E1\n')
        self.assertEqual(absent['extrusion_override_difference_count'], 0)


    def test_native_extra_feature_tags_are_distinct_diagnostics(self):
        code = ('M83\nG0 Z0.2\n; FEATURE: Ironing\nG1 X10 E1\n'
                'G0 X0 Y5\n; FEATURE: Support transition\nG1 X10 E1\n'
                'G0 X0 Y10\n; FEATURE: Prime tower\nG1 X10 E1\n'
                'G0 X0 Y15\n; FEATURE: private-label\nG1 X10 E1\n')
        report = self.run_compare(code, code.replace('Prime tower', 'private-label'))
        # Comments remain outside strict ordered command equality.
        self.assertTrue(report['match'])
        native = report['native_feature_tagged_planar_g1']
        wasm = report['wasm_feature_tagged_planar_g1']
        self.assertEqual(native['known_tagged_moves'], 3)
        self.assertEqual(wasm['known_tagged_moves'], 2)
        self.assertEqual(native['unclassified_moves'], 1)
        self.assertEqual(wasm['unclassified_moves'], 2)
        self.assertEqual(set(native['by_feature']),
                         {'ironing', 'support transition', 'prime tower', 'unclassified'})
        roles = report['feature_planar_g1_coverage']
        self.assertEqual(roles['prime tower']['native_only_mm'], '10')
        self.assertEqual(roles['ironing']['shared_mm'], '10')
        self.assertEqual(roles['support transition']['shared_mm'], '10')
        self.assertNotIn('private-label', str(roles))
        changed = self.run_compare(code, code.replace('G1 X10 E1', 'G1 X9 E1', 1))
        self.assertFalse(changed['match'])
        self.assertIn('ironing', changed['feature_category_differences'])

    def test_command_census_insertion_does_not_relax_strict_gate(self):
        base = 'M83\nG1 X10 E1\nG1 X20 E1\nG1 X30 E1\n'
        inserted = base.replace('G1 X20', 'M400\nG1 X20')
        report = self.run_compare(base, inserted)
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 3)
        self.assertEqual(report['canonical_command_census'], {
            'shared_exact_commands': 4, 'native_only_commands': 0,
            'wasm_only_commands': 1, 'common_prefix_commands': 2,
            'common_suffix_commands': 2, 'same_command_multiset': False,
        })

    def test_command_census_order_duplicates_and_bounds(self):
        a = [(1, 'G1 X1'), (2, 'G1 X2'), (3, 'G1 X1')]
        b = [(1, 'G1 X1'), (2, 'G1 X1'), (3, 'G1 X2')]
        self.assertTrue(command_census(a, b)['same_command_multiset'])
        self.assertEqual(command_census(a, b)['common_prefix_commands'], 1)
        self.assertEqual(command_census(a, b[:2])['native_only_commands'], 1)
        self.assertEqual(command_census(a, a)['common_suffix_commands'], 0)
        self.assertIsNone(command_census(a, b, limit=5))
        self.assertEqual(command_census([], [])['shared_exact_commands'], 0)

    def test_feature_coverage_distinguishes_split_shift_and_unknown_tags(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X10 E1\n'
                  'G0 X0 Y5\n;TYPE:Inner wall\nG1 X10 E1\n'
                  'G0 X0 Y10\n;TYPE:private-label-a\nG1 X10 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X5 E0.5\nG1 X10 E0.5\n'
                'G0 X0 Y6\n;TYPE:Inner wall\nG1 X10 E1\n'
                'G0 X0 Y10\n;TYPE:private-label-b\nG1 X10 E1\n')
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        roles = report['feature_planar_g1_coverage']
        self.assertEqual(set(roles), {'sparse infill', 'inner wall', 'unclassified'})
        sparse = roles['sparse infill']
        self.assertEqual(sparse['shared_mm'], '10')
        self.assertEqual(sparse['native_only_mm'], '0')
        self.assertEqual(sparse['native_only_undirected_moves'], 1)
        self.assertEqual(sparse['wasm_only_undirected_moves'], 2)
        self.assertEqual(roles['inner wall']['native_only_mm'], '10')
        self.assertEqual(roles['inner wall']['wasm_only_mm'], '10')
        self.assertEqual(roles['inner wall']['different_z_levels'], 1)
        self.assertEqual(roles['unclassified']['shared_mm'], '10')
        self.assertIsNone(self.run_compare(native + 'G1 X1 X2 E1\n', wasm)
                          ['feature_planar_g1_coverage'])

    def test_feature_coverage_bounds_and_missing_role(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(limit=1), PlanarStrokeCensus(limit=1)
        p, q = {'X': Decimal(0), 'Y': Decimal(0)}, {'X': Decimal(1), 'Y': Decimal(0)}
        a.add(Decimal('0.2'), p, q, 'skirt')
        self.assertEqual(feature_stroke_coverage(a, b)['skirt']['native_only_mm'], '1')
        a.add(Decimal('0.2'), p, q, 'skirt')
        self.assertFalse(a.feature_undirected)
        self.assertIsNone(feature_stroke_coverage(a, b))
        c = PlanarStrokeCensus()
        c.add(Decimal('0.0000000000001'), p, q, 'skirt')
        self.assertIsNone(feature_stroke_coverage(c, b))

    def test_feature_endpoint_proximity_thresholds_and_strict_gate(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Inner wall\nG1 X10 E1\n'
                  'G0 X0 Y5\nG1 X10 E1\nG0 X0 Y10\nG1 X10 E1\n'
                  'G0 X0 Y15\nG1 X10 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Inner wall\nG0 X10 Y0.001\nG1 X0 E1\n'
                'G0 X0 Y5.01\nG1 X10 E1\nG0 X0 Y10.1\nG1 X10 E1\n'
                'G0 X0 Y15.2\nG1 X10 E1\n')
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        roles = report['feature_planar_g1_endpoint_proximity']
        expected = {'exact_unmatched_moves': 4, 'nearby_at_0_001_mm': 1,
                    'nearby_at_0_01_mm': 2, 'nearby_at_0_1_mm': 3,
                    'without_nearby_at_0_1_mm': 1}
        self.assertEqual(roles['inner wall'], {'native': expected, 'wasm': expected})
        self.assertIsNone(self.run_compare(native + 'G1 X1 X2 E1\n', wasm)
                          ['feature_planar_g1_endpoint_proximity'])

    def test_feature_endpoint_proximity_roles_z_duplicates_and_budget(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(), PlanarStrokeCensus()
        def add(c, z, y, role):
            c.add(Decimal(z), {'X': Decimal(-1), 'Y': Decimal(y)},
                  {'X': Decimal(1), 'Y': Decimal(y)}, role)
        add(a, '0.2', '-0.001', 'skirt')
        add(a, '0.2', '-0.001', 'skirt')
        add(b, '0.2', '0', 'skirt')
        add(a, '0.4', '0', 'skirt')
        add(a, '0.2', '0', 'inner wall')
        result = feature_endpoint_proximity(a, b)
        self.assertEqual(result['skirt']['native']['nearby_at_0_001_mm'], 2)
        self.assertEqual(result['skirt']['native']['without_nearby_at_0_1_mm'], 1)
        self.assertEqual(result['skirt']['wasm']['nearby_at_0_001_mm'], 1)
        self.assertEqual(result['inner wall']['native']['without_nearby_at_0_1_mm'], 1)
        self.assertIsNone(feature_endpoint_proximity(a, b, candidate_limit=0))
        limited = PlanarStrokeCensus(limit=0)
        add(limited, '0.2', '0', 'skirt')
        self.assertIsNone(feature_endpoint_proximity(limited, b))
        invalid = PlanarStrokeCensus()
        add(invalid, '0.0000000000001', '0', 'skirt')
        self.assertIsNone(feature_endpoint_proximity(invalid, b))

    def test_endpoint_incidence_distinguishes_rewired_edges_from_changed_vertices(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X10 E1\n'
                  'G0 X0 Y10\nG1 X10 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 Y10 E1\n'
                'G0 X10 Y0\nG1 Y10 E1\n')
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        row = report['feature_planar_g1_endpoint_incidence']['sparse infill']
        self.assertEqual(row, {
            'native_unmatched_edges': 2, 'wasm_unmatched_edges': 2,
            'shared_vertices': 4, 'native_only_vertices': 0,
            'wasm_only_vertices': 0, 'shared_vertices_with_different_degree': 0,
            'native_only_endpoint_incidence': 0, 'wasm_only_endpoint_incidence': 0,
            'same_residual_incidence': True,
            'residual_components': dict(components=1, balanced_components=1,
                simple_alternating_cycles=1, imbalanced_components=0,
                native_edges_in_balanced_components=2, wasm_edges_in_balanced_components=2,
                vertices_in_simple_alternating_cycles=4,
                simple_alternating_open_paths=0, opposite_engine_end_paths=0,
                same_engine_end_paths=0, native_edges_in_open_paths=0,
                wasm_edges_in_open_paths=0, max_open_path_edges=0,
                opposite_end_same_x=0, opposite_end_same_y=0,
                opposite_end_within_0_001_mm=0, opposite_end_within_0_01_mm=0,
                opposite_end_within_0_1_mm=0),
        })
        split = self.run_compare('M83\nG1 X10 E1\n',
                                 'M83\nG1 X5 E0.5\nG1 X10 E0.5\n')
        row = split['feature_planar_g1_endpoint_incidence']['unclassified']
        self.assertEqual(row['wasm_only_vertices'], 1)
        self.assertEqual(row['wasm_only_endpoint_incidence'], 2)
        self.assertFalse(row['same_residual_incidence'])
        self.assertIsNone(self.run_compare(native + 'G1 X1 X2 E1\n', wasm)
                          ['feature_planar_g1_endpoint_incidence'])

    def test_residual_components_mixed_z_multiplicity_and_cancellation(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(), PlanarStrokeCensus()
        def add(c, z, p, q, role='skirt'):
            c.add(Decimal(z), dict(zip(('X', 'Y'), map(Decimal, p))),
                  dict(zip(('X', 'Y'), map(Decimal, q))), role)
        # Same four endpoints, different pairings: one simple alternating cycle.
        for z, repetitions in (('0.2', 1), ('0.4', 2)):
            for _ in range(repetitions):
                add(a, z, (0, 0), (1, 0))
                add(a, z, (0, 1), (1, 1))
                add(b, z, (0, 0), (0, 1))
                add(b, z, (1, 0), (1, 1))
        # An imbalanced component on the same Z but not connected to the cycle.
        add(a, '0.2', (5, 0), (6, 0))
        # An identical edge between them cancels and must not join components.
        for c in (a, b):
            add(c, '0.2', (1, 0), (5, 0))
        add(b, '0.2', (5, 0), (6, 0), 'inner wall')
        rows = feature_endpoint_incidence(a, b)
        self.assertEqual(rows['skirt']['residual_components'], dict(
            components=3, balanced_components=2, simple_alternating_cycles=1,
            imbalanced_components=1, native_edges_in_balanced_components=6,
            wasm_edges_in_balanced_components=6, vertices_in_simple_alternating_cycles=4,
            simple_alternating_open_paths=1, opposite_engine_end_paths=0,
            same_engine_end_paths=1, native_edges_in_open_paths=1,
            wasm_edges_in_open_paths=0, max_open_path_edges=1,
            opposite_end_same_x=0, opposite_end_same_y=0,
            opposite_end_within_0_001_mm=0, opposite_end_within_0_01_mm=0,
            opposite_end_within_0_1_mm=0))
        self.assertEqual(rows['inner wall']['residual_components']['imbalanced_components'], 1)
        self.assertTrue(all(v == 0 for v in
            feature_endpoint_incidence(a, a)['skirt']['residual_components'].values()))

    def test_alternating_open_paths_distinguish_endpoint_ownership_and_branching(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(), PlanarStrokeCensus()
        def add(c, p, q, z='0.2'):
            c.add(Decimal(z), {'X': Decimal(p), 'Y': Decimal(0)},
                  {'X': Decimal(q), 'Y': Decimal(0)}, 'sparse infill')
        # Even alternating path, one endpoint from each engine.
        for c, p, q in ((a, 0, 1), (b, 1, 2), (a, 2, 3), (b, 3, 4)):
            add(c, p, q)
        # Odd alternating path, both endpoints native.
        for c, p, q in ((a, 10, 11), (b, 11, 12), (a, 12, 13)):
            add(c, p, q)
        # Split segment: shared interior has two same-colour incidences.
        for c, p, q in ((a, 20, 22), (b, 20, 21), (b, 21, 22)):
            add(c, p, q)
        # Duplicate edges and a self-loop must not masquerade as a simple path.
        add(a, 30, 31)
        add(a, 30, 31)
        add(b, 31, 32)
        add(a, 40, 40)
        add(b, 40, 41)
        report = feature_endpoint_incidence(a, b)['sparse infill']['residual_components']
        self.assertEqual(report['imbalanced_components'], 5)
        self.assertEqual(report['simple_alternating_open_paths'], 2)
        self.assertEqual(report['opposite_engine_end_paths'], 1)
        self.assertEqual(report['same_engine_end_paths'], 1)
        self.assertEqual(report['native_edges_in_open_paths'], 4)
        self.assertEqual(report['wasm_edges_in_open_paths'], 3)
        self.assertEqual(report['max_open_path_edges'], 4)

    def test_opposite_open_endpoint_displacement(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(), PlanarStrokeCensus()
        # Each component is two alternating edges sharing one vertex.
        # Separate layers avoid accidental connectivity. Near thresholds
        # are inclusive, use max axis displacement, and never merge vertices.
        for i, (dx, dy) in enumerate((
                ('0', '0.001'), ('0.001000000001', '0'),
                ('0.01', '0.01'), ('0.1', '-0.1'), ('0.100000000001', '0'))):
            z = Decimal(i + 1)
            p = {'X': Decimal(0), 'Y': Decimal(0)}
            q = {'X': Decimal(2), 'Y': Decimal(2)}
            end = {'X': Decimal(dx), 'Y': Decimal(dy)}
            a.add(z, p, q, 'sparse infill')
            b.add(z, q, end, 'sparse infill')
        row = feature_endpoint_incidence(a, b)['sparse infill']['residual_components']
        self.assertEqual(row['opposite_engine_end_paths'], 5)
        self.assertEqual(row['opposite_end_same_x'], 1)
        self.assertEqual(row['opposite_end_same_y'], 2)
        self.assertEqual(row['opposite_end_within_0_001_mm'], 1)
        self.assertEqual(row['opposite_end_within_0_01_mm'], 3)
        self.assertEqual(row['opposite_end_within_0_1_mm'], 4)
        reverse = feature_endpoint_incidence(b, a)['sparse infill']['residual_components']
        self.assertEqual(row, reverse)

    def test_endpoint_incidence_respects_duplicates_role_z_and_bounds(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(), PlanarStrokeCensus()
        p, q = {'X': Decimal(0), 'Y': Decimal(0)}, {'X': Decimal(1), 'Y': Decimal(0)}
        a.add(Decimal('0.2'), p, q, 'skirt')
        a.add(Decimal('0.2'), p, q, 'skirt')
        b.add(Decimal('0.2'), q, p, 'skirt')
        b.add(Decimal('0.4'), p, q, 'skirt')
        b.add(Decimal('0.2'), p, q, 'inner wall')
        rows = feature_endpoint_incidence(a, b)
        self.assertEqual(rows['skirt']['native_only_vertices'], 2)
        self.assertEqual(rows['skirt']['wasm_only_vertices'], 2)
        self.assertEqual(rows['inner wall']['wasm_only_endpoint_incidence'], 2)
        self.assertTrue(feature_endpoint_incidence(a, a)['skirt']['same_residual_incidence'])
        limited = PlanarStrokeCensus(limit=0)
        limited.add(Decimal('0.2'), p, q, 'skirt')
        self.assertIsNone(feature_endpoint_incidence(a, limited))
        invalid = PlanarStrokeCensus()
        invalid.add(Decimal('0.0000000000001'), p, q, 'skirt')
        self.assertIsNone(feature_endpoint_incidence(a, invalid))

    def test_stroke_census_distinguishes_order_and_direction(self):
        native = 'M83\nG0 Z0.2\nG1 X10 E1\nG0 X20\nG1 X30 E1\n'
        reordered = 'M83\nG0 Z0.2\nG0 X20\nG1 X30 E1\nG0 X0\nG1 X10 E1\n'
        reversed_one = 'M83\nG0 Z0.2\nG0 X10\nG1 X0 E1\nG0 X20\nG1 X30 E1\n'
        for code, directed in ((reordered, 2), (reversed_one, 1)):
            report = self.run_compare(native, code)
            self.assertFalse(report['match'])
            self.assertEqual(report['planar_g1_stroke_census'], {
                'native_moves': 2, 'wasm_moves': 2,
                'shared_directed_moves': directed,
                'shared_undirected_moves': 2,
                'native_only_undirected_moves': 0,
                'wasm_only_undirected_moves': 0,
            })

    def test_stroke_census_detects_segmentation_z_and_duplicates(self):
        native = 'M83\nG0 Z0.2\nG1 X10 E1\nG0 X0\nG1 X10 E1\n'
        split = 'M83\nG0 Z0.2\nG1 X5 E0.5\nG1 X10 E0.5\nG0 X0\nG1 X10 E1\n'
        report = self.run_compare(native, split)
        self.assertEqual(report['counted_linear_xy_delta_mm'], '0')
        self.assertEqual(report['planar_g1_stroke_census']['shared_undirected_moves'], 1)
        self.assertEqual(report['planar_g1_stroke_census']['native_only_undirected_moves'], 1)
        self.assertEqual(report['planar_g1_stroke_census']['wasm_only_undirected_moves'], 2)
        self.assertEqual(self.run_compare(native, native.replace('Z0.2', 'Z0.4'))
                         ['planar_g1_stroke_census']['shared_undirected_moves'], 0)

    def test_stroke_census_excludes_arcs_slopes_and_retractions(self):
        code = ('M83\nG0 Z0.2\nG1 X10 E1\nG1 X20 Z0.4 E1\n'
                'G2 X30 I5 J0 E1\nG1 X40 E-1\nG1 E1\n')
        report = self.run_compare(code, code)
        self.assertTrue(report['match'])
        self.assertEqual(report['planar_g1_stroke_census']['native_moves'], 1)
        self.assertIsNone(self.run_compare(code + 'G1 X1 X2 E1\n', code)
                          ['planar_g1_stroke_census'])

    def test_stroke_census_limit_fails_closed(self):
        a, b = PlanarStrokeCensus(limit=1), PlanarStrokeCensus(limit=1)
        p, q = {'X': 0, 'Y': 0}, {'X': 1, 'Y': 0}
        a.add(0, p, q)
        b.add(0, p, q)
        self.assertEqual(planar_stroke_comparison(a, b)['shared_directed_moves'], 1)
        a.add(0, p, q)
        self.assertFalse(a.directed)
        self.assertIsNone(planar_stroke_comparison(a, b))

    def test_sparse_stroke_z_localizes_equal_count_and_length_changes(self):
        # Same number of sparse moves and total length, different endpoints.
        # Reverse one matching stroke, duplicate another and move one Z.
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X10 E1\n'
                  'G0 X0\nG1 X10 E1\nG0 Z0.4\nG0 X0\nG1 X10 E1\n'
                  ';TYPE:Outer wall\nG1 X20 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG0 X10\nG1 X0 E1\n'
                'G0 X20\nG1 X30 E1\nG0 Z0.6\nG0 X0\nG1 X10 E1\n'
                ';TYPE:Outer wall\nG1 X40 E1\n')
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        self.assertEqual(report['sparse_infill_planar_g1_stroke_z'], {
            'native_tagged_moves': 3, 'wasm_tagged_moves': 3,
            'shared_undirected_moves': 1,
            'native_only_undirected_moves': 2, 'wasm_only_undirected_moves': 2,
            'different_z_levels': 3,
            'native_only_whole_stroke_mm': '20', 'wasm_only_whole_stroke_mm': '20',
            'first_z_differences': [
                {'z_mm': '0.2', 'native_only_moves': 1, 'wasm_only_moves': 1,
                 'native_only_whole_stroke_mm': '10', 'wasm_only_whole_stroke_mm': '10'},
                {'z_mm': '0.4', 'native_only_moves': 1, 'wasm_only_moves': 0,
                 'native_only_whole_stroke_mm': '10', 'wasm_only_whole_stroke_mm': '0'},
                {'z_mm': '0.6', 'native_only_moves': 0, 'wasm_only_moves': 1,
                 'native_only_whole_stroke_mm': '0', 'wasm_only_whole_stroke_mm': '10'},
            ],
        })
        equal = self.run_compare(native, native)['sparse_infill_planar_g1_stroke_z']
        self.assertEqual(equal['different_z_levels'], 0)
        self.assertEqual(equal['native_only_whole_stroke_mm'], '0')
        self.assertEqual(equal['shared_undirected_moves'], 3)

    def test_sparse_stroke_z_bounded_and_invalid(self):
        from decimal import Decimal
        a, b = PlanarStrokeCensus(limit=20), PlanarStrokeCensus(limit=20)
        p, q = {'X': Decimal(0), 'Y': Decimal(0)}, {'X': Decimal(3), 'Y': Decimal(4)}
        for i in range(20):
            a.add(Decimal(i), p, q, 'sparse infill')
        result = sparse_stroke_z_comparison(a, b)
        self.assertEqual(result['different_z_levels'], 20)
        self.assertEqual(len(result['first_z_differences']), 15)
        self.assertEqual(result['native_only_whole_stroke_mm'], '100')
        a.add(Decimal(20), p, q, 'outer wall')
        self.assertFalse(a.sparse_undirected)
        self.assertIsNone(sparse_stroke_z_comparison(a, b))
        self.assertIsNone(self.run_compare('G1 X1 X2 E1\n', 'G1 X1 E1\n')
                          ['sparse_infill_planar_g1_stroke_z'])

    def test_sparse_collinear_z_split_reverse_duplicate(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X10 E1\n'
                  'G0 X0\nG1 X10 E1\nG0 X0 Y10\nG1 Y20 E1\n')
        wasm = ('M83\nG0 Z0.2\n;FEATURE:Sparse infill\nG0 X10\n'
                'G1 X4 E1\nG1 X0 E1\nG0 X0 Y20\nG1 Y10 E1\n')
        result = self.run_compare(native, wasm)
        self.assertFalse(result['match'])
        self.assertGreater(result['sparse_infill_planar_g1_stroke_z']
                           ['native_only_undirected_moves'], 0)
        self.assertEqual(result['sparse_infill_planar_g1_collinear_z'], {
            'shared_mm': '20', 'native_only_mm': '0', 'wasm_only_mm': '0',
            'native_tagged_strokes': 3, 'wasm_tagged_strokes': 3,
            'different_z_levels': 0, 'largest_z_differences': [],
        })

    def test_sparse_collinear_z_partial_overlap_and_parallel(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X6 Y8 E1\n'
                  'G0 Z0.4\nG0 X0 Y0\nG1 X20 E1\n'
                  ';TYPE:Outer wall\nG1 X100 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG0 X3 Y4\n'
                'G1 X9 Y12 E1\nG0 Z0.4\nG0 X0 Y1\nG1 X20 E1\n')
        result = self.run_compare(native, wasm)['sparse_infill_planar_g1_collinear_z']
        self.assertEqual(result, {
            'shared_mm': '5', 'native_only_mm': '25', 'wasm_only_mm': '25',
            'native_tagged_strokes': 2, 'wasm_tagged_strokes': 2,
            'different_z_levels': 2,
            'largest_z_differences': [
                {'z_mm': '0.4', 'shared_mm': '0',
                 'native_only_mm': '20', 'wasm_only_mm': '20'},
                {'z_mm': '0.2', 'shared_mm': '5',
                 'native_only_mm': '5', 'wasm_only_mm': '5'},
            ],
        })

    def test_sparse_collinear_z_limits_and_crossings(self):
        from decimal import Decimal as D
        from compare_gcode import sparse_collinear_z_coverage
        a, b = PlanarStrokeCensus(limit=20), PlanarStrokeCensus(limit=20)
        def point(x, y):
            return {'X': D(x), 'Y': D(y)}
        for z in range(20):
            a.add(D(z), point(0, 0), point(z + 1, 0), 'sparse infill')
            b.add(D(z), point(0, -1), point(0, 1), 'sparse infill')
        result = sparse_collinear_z_coverage(a, b)
        self.assertEqual(result['shared_mm'], '0')
        self.assertEqual(result['native_only_mm'], '210')
        self.assertEqual(result['wasm_only_mm'], '40')
        self.assertEqual(result['different_z_levels'], 20)
        self.assertEqual(len(result['largest_z_differences']), 15)
        self.assertEqual(result['largest_z_differences'][0]['z_mm'], '19')
        a.add(D(21), point(0, 0), point(1, 1), 'sparse infill')
        self.assertIsNone(sparse_collinear_z_coverage(a, b))
        c = PlanarStrokeCensus()
        c.add(D(0), point(0, 0), point('0.0000000000001', 0), 'sparse infill')
        self.assertIsNone(sparse_collinear_z_coverage(c, PlanarStrokeCensus()))
        self.assertIsNone(self.run_compare('G1 X1 X2 E1\n', 'G1 X1 E1\n')
                          ['sparse_infill_planar_g1_collinear_z'])

    def test_sparse_disjoint_x_coverage_localizes_and_conserves(self):
        from decimal import Decimal as D
        native = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X10 E1\n'
                  'G0 X30\nG1 X40 E1\nG0 Z0.4\nG0 X30\nG1 X40 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Sparse infill\nG1 X4 E1\n'
                'G1 X10 E1\nG0 X30\nG1 X35 E1\n'
                'G0 Z0.4\nG0 X30 Y1\nG1 X40 E1\n')
        key = 'sparse_infill_planar_g1_disjoint_x_z'
        self.assertIsNone(self.run_compare(native, wasm)[key])
        result = self.run_compare(native, wasm, sparse_x_gap=(D(10), D(30)))
        self.assertFalse(result['match'])
        rows = result[key]
        self.assertEqual(rows['left']['shared_mm'], '10')
        self.assertEqual(rows['left']['different_z_levels'], 0)
        self.assertEqual(rows['right']['shared_mm'], '5')
        self.assertEqual(rows['right']['native_only_mm'], '15')
        self.assertEqual(rows['right']['wasm_only_mm'], '10')
        self.assertEqual(rows['right']['largest_z_differences'][0]['z_mm'], '0.4')
        for field in ('shared_mm', 'native_only_mm', 'wasm_only_mm'):
            self.assertEqual(sum(D(row[field]) for row in rows.values()),
                             D(result['sparse_infill_planar_g1_collinear_z'][field]))

    def test_sparse_disjoint_x_refuses_crossing_gap_empty_and_invalid(self):
        from decimal import Decimal as D
        from compare_gcode import sparse_disjoint_x_coverage
        key = 'sparse_infill_planar_g1_disjoint_x_z'
        left = 'M83\n;TYPE:Sparse infill\nG1 X10 E1\n'
        pair = left + 'G0 X30\nG1 X40 E1\n'
        for other in (left, pair + 'G1 X0 E1\n',
                      pair + 'G0 X15\nG1 X20 E1\n'):
            # Both-empty right is tested separately; an absent region on
            # just one side remains a useful mismatch, not a refusal.
            result = self.run_compare(pair, other, sparse_x_gap=(D(10), D(30)))
            if other == left:
                self.assertEqual(result[key]['right']['native_only_mm'], '10')
            else:
                self.assertIsNone(result[key])
                self.assertIsNotNone(result['sparse_infill_planar_g1_collinear_z'])
        self.assertIsNone(self.run_compare(left, left, sparse_x_gap=(D(10), D(30)))[key])
        self.assertIsNone(self.run_compare(pair, pair + 'G1 X2 X3 E1\n',
                                          sparse_x_gap=(D(10), D(30)))[key])
        a, b = PlanarStrokeCensus(limit=0), PlanarStrokeCensus()
        a.add(D(0), {'X': D(0), 'Y': D(0)}, {'X': D(1), 'Y': D(0)}, 'sparse infill')
        self.assertIsNone(sparse_disjoint_x_coverage(a, b, D(10), D(30)))
        for bounds in ((D(30), D(10)), (D(10), D(10)), (D('NaN'), D(30))):
            with self.assertRaises(ValueError):
                sparse_disjoint_x_coverage(a, b, *bounds)

    def test_numeric_canonicalization_does_not_round_distinct_words(self):
        first = 'M900 K0.12345678901234567890123456781\nG1 X1 E1\n'
        second = 'M900 K0.12345678901234567890123456782\nG1 X1 E1\n'
        result = self.run_compare(first, second)
        self.assertFalse(result['match'])
        self.assertEqual(result['mismatched_commands'], 1)
        self.assertEqual(result['input_issues'], [])

    def test_numeric_canonicalization_preserves_exact_aliases(self):
        first = 'M900 K0.1234567890123456789012345678100\nG1 X1 E1\n'
        second = 'M900 K12345678901234567890123456781e-29\nG1 X1 E1\n'
        self.assertTrue(self.run_compare(first, second)['match'])
        self.assertTrue(self.run_compare('M900 K-0.000\nG1 X1 E1\n', 'M900 K-0\nG1 X1 E1\n')['match'])

    def test_absolute_e_tool_change_requires_explicit_g92_reanchor(self):
        # Two identical files must not pass solely because a global absolute
        # E register was silently carried across distinct physical tools.
        ambiguous = ('G90\nM82\nT0\nG1 X10 E10\n'
                     'T1\nG1 X20 E11\nG1 X30 E12\n')
        report = self.run_compare(ambiguous, ambiguous, min_extrusion_moves=2)
        self.assertFalse(report['match'], report)
        self.assertEqual(report['mismatched_commands'], 0)
        self.assertIsNone(report['native_counted_positive_e_mm'])
        self.assertIn('unsupported or malformed stateful geometry',
                      ' '.join(report['input_issues']))

        explicit = ('G90\nM82\nT0\nG1 X10 E10\n'
                    'T1\nG92 E0\nG1 X20 E1\n')
        accepted = self.run_compare(explicit, explicit, min_extrusion_moves=2)
        self.assertTrue(accepted['match'], accepted)
        self.assertEqual(accepted['native_extrusion_moves'], 2)
        self.assertEqual(accepted['native_counted_positive_e_mm'], '11')

    def test_first_and_repeated_tool_selection_are_not_false_changes(self):
        before_extrusion = ('G90\nM82\nT0\nG1 X10 E1\n'
                            'T0\nG1 X20 E2\n')
        report = self.run_compare(before_extrusion, before_extrusion,
                                  min_extrusion_moves=2)
        self.assertTrue(report['match'], report)

        # First explicit selector AFTER extrusion may change the E register.
        late_selector = 'M82\nG1 X10 E5\nT0\nG1 X20 E6\n'
        self.assertFalse(self.run_compare(
            late_selector, late_selector, min_extrusion_moves=2)['match'])

    def test_relative_e_tool_switch_and_absolute_resume(self):
        relative = ('M83\nT0\nG1 X10 E1\nT1\nG1 X20 E2\n')
        allowed = self.run_compare(relative, relative, min_extrusion_moves=2)
        self.assertTrue(allowed['match'], allowed)
        self.assertEqual(allowed['native_counted_positive_e_mm'], '3')

        # M82 after an unanchored tool change cannot reuse the previous E.
        unknown = relative + 'M82\nG1 X30 E5\n'
        self.assertFalse(self.run_compare(
            unknown, unknown, min_extrusion_moves=3)['match'])
        repaired = relative + 'M82\nG92 E0\nG1 X30 E1\n'
        self.assertTrue(self.run_compare(
            repaired, repaired, min_extrusion_moves=3)['match'])

    def test_vendor_tool_selector_requires_reanchor_for_absolute_e(self):
        vendor = 'M82\nG1 X10 E1\nT255\nG1 X20 E2\n'
        self.assertFalse(self.run_compare(
            vendor, vendor, min_extrusion_moves=2)['match'])
        reanchored = 'M82\nG1 X10 E1\nT1000\nG92 E0\nG1 X20 E2\n'
        self.assertTrue(self.run_compare(
            reanchored, reanchored, min_extrusion_moves=2)['match'])

    def test_unsupported_stateful_words_fail_closed(self):
        # These lines have plausible XY/E words but contain unsupported axes,
        # extra arc revolutions, or vendor parameters. A matching G-code pair
        # cannot be marked valid by silently dropping those words.
        motions = (
            'G1 X10 E1 A90', 'G1 X10 E1 U2', 'G1 X10 E1 I5',
            'G1 X10 E1 R5', 'G1 X10 E1 P2', 'G1 X10 E1 S100',
            'G92 E0 F100',
            'G2 X11 Y0 I5 J0 P2 E1',
            'G2 X11 Y0 I5 J0 K1 E1',
            'G2 X11 Y0 I5 J0 S10 E1',
        )
        for motion in motions:
            with self.subTest(motion=motion):
                code = 'M83\nG1 X1 E1\n' + motion + '\nG1 X30 E1\n'
                report = self.run_compare(code, code, min_extrusion_moves=2)
                self.assertFalse(report['match'], report)
                self.assertEqual(report['mismatched_commands'], 0)
                self.assertIsNone(report['native_counted_linear_xy_mm'])
                self.assertIsNone(report['native_counted_positive_e_mm'])
                self.assertIn('malformed stateful geometry',
                              ' '.join(report['input_issues']))

    def test_supported_motion_words_still_count(self):
        code = ('G21\nG90\nM83\nG92 X0 Y0 Z0.2 E0\n'
                'G1 X10 F1800 E1\n'
                'G2 X20 Y0 I5 J0 F1500 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertEqual(report['native_counted_linear_xy_mm'], '10')

    def test_invalid_g17_arc_does_not_allow_later_deposition_to_pass(self):
        # Previously an impossible arc was silently skipped but mutated XY,
        # allowing surrounding valid G1 moves to satisfy the minimum gate.
        for arc in ("G2 X2 E1", "G2 X2", "G3 X2 R0 E-1"):
            with self.subTest(arc=arc):
                gcode = "M83\nG1 X1 E1\n" + arc + "\nG1 X3 E1\n"
                result = self.run_compare(gcode, gcode, min_extrusion_moves=2)
                self.assertFalse(result["match"], result)
                self.assertIsNone(result["native_counted_planar_z_levels"])
                self.assertIsNone(result["native_counted_positive_e_mm"])
                self.assertIn("malformed stateful geometry", " ".join(result["input_issues"]))

    def test_identical_malformed_stateful_gcode_fails_even_without_minimum(self):
        result = self.run_compare("M83\nG1 X1 E1 X2\n",
                                  "M83\nG1 X1 E1 X2\n")
        self.assertFalse(result["match"], result)
        self.assertEqual(result["mismatched_commands"], 0)
        self.assertIsNone(result["native_counted_planar_z_levels"])
        self.assertEqual(len(result["input_issues"]), 2)

    def test_counted_planar_z_levels_track_g0_g92_and_relative_z(self):
        # Count real XY deposition at a constant Z. An XY+Z extrusion
        # changes height and must not masquerade as an ordinary layer.
        code = ('G21\nM83\nG0 Z0.2\nG1 X10 E1\n'
                'G1 X20 Z0.4 E1\nG1 X30 E1\n'
                'G91\nG0 Z0.2\nG1 X10 E1\n'
                'G90\nG92 Z1\nG1 X50 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=5)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 5)
        self.assertEqual(report['native_counted_planar_z_levels'], 4)
        self.assertEqual(report['wasm_counted_planar_z_levels'], 4)
        self.assertEqual(report['native_counted_nonplanar_deposition_moves'], 1)
        self.assertEqual(report['wasm_counted_nonplanar_deposition_moves'], 1)
        self.assertEqual(report['first_counted_planar_z_differences'], [])
        self.assertEqual(report['native_only_counted_planar_z_levels'], 0)
        self.assertEqual(report['wasm_only_counted_planar_z_levels'], 0)

    def test_counted_planar_z_differences_report_height_and_move_counts(self):
        native = 'M83\nG0 Z0.2\nG1 X1 E1\nG0 Z0.4\nG1 X2 E1\n'
        wasm = 'M83\nG0 Z0.2\nG1 X1 E1\nG0 Z0.6\nG1 X2 E1\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=2)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_counted_planar_z_levels'], 2)
        self.assertEqual(report['wasm_counted_planar_z_levels'], 2)
        self.assertEqual(report['first_counted_planar_z_differences'], [
            {'z_mm': '0.4', 'native_moves': 1, 'wasm_moves': 0},
            {'z_mm': '0.6', 'native_moves': 0, 'wasm_moves': 1},
        ])
        self.assertEqual(report['native_only_counted_planar_z_levels'], 1)
        self.assertEqual(report['wasm_only_counted_planar_z_levels'], 1)
        self.assertEqual(report['first_native_only_counted_planar_z_mm'], ['0.4'])
        self.assertEqual(report['first_wasm_only_counted_planar_z_mm'], ['0.6'])

    def test_shared_z_footprint_detects_geometry_change_with_equal_move_counts(self):
        native = ('M83\nG0 Z0.2\nG1 X3 Y4 E1\nG1 X6 Y8 E1\n')
        wasm = ('M83\nG0 Z0.2\nG1 X3 Y4 E1\nG1 X6 Y9 E1\n')
        report = self.run_compare(native, wasm, min_extrusion_moves=2)
        self.assertEqual(report['first_counted_planar_z_differences'], [])
        self.assertEqual(report['native_only_counted_planar_z_levels'], 0)
        self.assertEqual(report['shared_counted_planar_z_footprint_difference_count'], 1)
        sample = report['first_shared_counted_planar_z_footprint_differences'][0]
        self.assertEqual(sample['z_mm'], '0.2')
        self.assertEqual(sample['native']['deposition_moves'], 2)
        self.assertEqual(sample['wasm']['deposition_moves'], 2)
        self.assertEqual(sample['native']['linear_xy_mm'], '10')
        self.assertEqual(sample['wasm']['linear_xy_mm'], '10.830952')
        self.assertEqual(sample['wasm_minus_native_linear_xy_mm'], '0.830952')
        self.assertEqual(sample['wasm_minus_native_linear_positive_e_mm'], '0')
        self.assertEqual(sample['wasm']['linear_xy_endpoint_bounds_mm'],
                         ['0', '0', '6', '9'])
        self.assertFalse(report['match'])

    def test_shared_z_footprint_detects_positive_e_change_with_equal_shape(self):
        native = 'M83\nG0 Z0.2\nG1 X1 E1\n'
        wasm = 'M83\nG0 Z0.2\nG1 X1 E2\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        self.assertEqual(report['shared_counted_planar_z_footprint_difference_count'], 1)
        sample = report['first_shared_counted_planar_z_footprint_differences'][0]
        self.assertEqual(sample['native']['linear_xy_mm'], '1')
        self.assertEqual(sample['wasm']['linear_xy_mm'], '1')
        self.assertEqual(sample['wasm_minus_native_linear_positive_e_mm'], '1')

    def test_shared_z_footprint_full_count_and_bounded_examples(self):
        native = 'M83\n' + ''.join(
            f'G0 Z{i / 10}\nG0 X0\nG1 X10 E1\n' for i in range(1, 20))
        wasm = 'M83\n' + ''.join(
            f'G0 Z{i / 10}\nG0 X0\nG1 X11 E1\n' for i in range(1, 20))
        report = self.run_compare(native, wasm)
        self.assertEqual(report['shared_counted_planar_z_footprint_difference_count'], 19)
        samples = report['first_shared_counted_planar_z_footprint_differences']
        self.assertEqual(len(samples), 15)
        self.assertEqual(samples[0]['z_mm'], '0.1')
        self.assertEqual(samples[-1]['z_mm'], '1.5')
        same = self.run_compare(native, native)
        self.assertEqual(same['shared_counted_planar_z_footprint_difference_count'], 0)
        self.assertEqual(same['first_shared_counted_planar_z_footprint_differences'], [])

    def test_missing_z_membership_count_is_not_truncated_to_15(self):
        native = 'M83\n' + ''.join(
            f'G0 Z{i / 10}\nG1 X{i} E1\n' for i in range(1, 22))
        wasm = 'M83\nG0 Z0.1\nG1 X1 E1\n'
        report = self.run_compare(native, wasm)
        self.assertEqual(report['native_only_counted_planar_z_levels'], 20)
        self.assertEqual(report['wasm_only_counted_planar_z_levels'], 0)
        self.assertEqual(len(report['first_native_only_counted_planar_z_mm']), 15)
        self.assertEqual(report['first_native_only_counted_planar_z_mm'][0], '0.2')
        self.assertEqual(report['first_native_only_counted_planar_z_mm'][-1], '1.6')
        self.assertEqual(report['first_wasm_only_counted_planar_z_mm'], [])
        self.assertEqual(len(report['first_counted_planar_z_differences']), 15)
        self.assertFalse(report['match'])

    def test_planar_z_metrics_preserve_inch_units_and_g17_arcs(self):
        code = ('G20\nM83\nG0 Z0.01\n'
                'G2 I1 J0 E0.1\nG21\nG3 X50.8 R25.4 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_counted_planar_z_levels'], 1)
        self.assertEqual(report['native_counted_nonplanar_deposition_moves'], 0)

    def test_invalid_motion_does_not_create_a_false_planar_layer(self):
        gcode = 'M83\nG1 X1 E1 X2\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertIsNone(report['native_counted_planar_z_levels'])
        self.assertIsNone(report['wasm_counted_nonplanar_deposition_moves'])
        self.assertIsNone(report['first_counted_planar_z_differences'])
        self.assertIsNone(report['shared_counted_planar_z_footprint_difference_count'])
        self.assertIsNone(report['first_shared_counted_planar_z_footprint_differences'])
        self.assertIsNone(report['native_only_counted_planar_z_levels'])
        self.assertIsNone(report['wasm_only_counted_planar_z_levels'])
        self.assertIsNone(report['first_native_only_counted_planar_z_mm'])
        self.assertIsNone(report['first_wasm_only_counted_planar_z_mm'])

    def test_counted_linear_xy_length_excludes_arcs_priming_and_stationary_moves(self):
        code = ('M83\nG1 X3 Y4 E1\nG1 X3 Y4 E1\n'
                'G2 I1 J0 E1\nG1 X6 Y8 E1\n'
                'G91\nG1 X0 Y-12 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=4)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 4)
        self.assertEqual(report['native_counted_linear_xy_moves'], 3)
        self.assertEqual(report['native_counted_linear_xy_mm'], '22')
        self.assertEqual(report['wasm_counted_linear_xy_mm'], '22')
        self.assertEqual(report['counted_linear_xy_delta_mm'], '0')

    def test_linear_xy_delta_detects_geometry_change_even_when_e_total_matches(self):
        native = 'M83\nG1 X3 Y4 E1\nG1 X6 Y8 E1\n'
        wasm = 'M83\nG1 X3 Y4 E1\nG1 X6 Y9 E1\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=2)
        self.assertFalse(report['match'])
        self.assertEqual(report['counted_positive_e_delta_mm'], '0')
        self.assertEqual(report['native_counted_linear_xy_mm'], '10')
        self.assertEqual(report['wasm_counted_linear_xy_mm'], '10.830952')
        self.assertEqual(report['counted_linear_xy_delta_mm'], '0.830952')

    def test_linear_xy_length_respects_unit_switches(self):
        code = 'G20\nM83\nG1 X1 E0.1\nG21\nG1 X25.4 E0.1\nG1 Y10 E0.1\n'
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_counted_linear_xy_moves'], 2)
        self.assertEqual(report['native_counted_linear_xy_mm'], '35.4')

    def test_malformed_modal_geometry_reports_unknown_linear_length(self):
        code = 'G92 E0 E1\nG1 X10 E2\n'
        report = self.run_compare(code, code, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertIsNone(report['native_counted_linear_xy_mm'])
        self.assertIsNone(report['counted_linear_xy_delta_mm'])

    def test_counted_positive_e_mm_excludes_priming_and_retractions(self):
        # Absolute E, an explicit G92 reset, relative E and G20 inches.
        # E-only priming and XY retraction are never counted as deposition.
        code = ('M82\nG1 E6\nG92 E0\nG1 X10 E1.25\n'
                'G1 X20 E0.75\nM83\nG1 Y10 E0.5\n'
                'G20\nG1 X1 E0.1\n')
        report = self.run_compare(code, code, min_extrusion_moves=3)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 3)
        self.assertEqual(report['native_counted_positive_e_mm'], '4.29')
        self.assertEqual(report['wasm_counted_positive_e_mm'], '4.29')
        self.assertEqual(report['counted_positive_e_delta_mm'], '0')

    def test_leading_zero_m083_is_relative_not_absolute(self):
        # The previous M083 branch incorrectly set absolute E. That made
        # an E0 move after a relative retraction look like deposited plastic.
        gcode = ('G90\nM083\nG1 X1 E1\nG1 X2 E-0.5\n'
                 'G1 X3 E0\nG1 X4 E1\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertEqual(report['native_counted_positive_e_mm'], '2')
        self.assertFalse(self.run_compare(
            gcode, gcode, min_extrusion_moves=3)['match'])

    def test_leading_zero_m082_restores_absolute_e(self):
        # Starting in relative E, M082 must make E0.5 a retraction from E1.
        gcode = ('M83\nG1 X1 E1\nM082\n'
                 'G1 X2 E0.5\nG1 X3 E1.5\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertEqual(report['native_counted_positive_e_mm'], '2')
        # Ordered-command comparison remains strict despite equivalent mode.
        distinct = self.run_compare(
            'M082\nG1 X1 E1\n', 'M82\nG1 X1 E1\n',
            min_extrusion_moves=1)
        self.assertFalse(distinct['match'])
        self.assertEqual(distinct['mismatched_commands'], 1)
        self.assertEqual(distinct['native_extrusion_moves'], 1)

    def test_counted_positive_e_delta_is_diagnostic_not_a_parity_override(self):
        native = 'M83\nG1 X10 E1\nG1 X20 E1\n'
        wasm = 'M83\nG1 X10 E1\nG1 X20 E2\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=2)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_counted_positive_e_mm'], '2')
        self.assertEqual(report['wasm_counted_positive_e_mm'], '3')
        self.assertEqual(report['counted_positive_e_delta_mm'], '1')

    def test_invalid_deposition_syntax_has_unknown_e_total(self):
        code = 'G92 E0 E1\nG1 X10 E2\n'
        report = self.run_compare(code, code, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertIsNone(report['native_counted_positive_e_mm'])
        self.assertIsNone(report['counted_positive_e_delta_mm'])

    def test_comments_and_numeric_format_are_ignored(self):
        self.assertTrue(self.run_compare(
            '; at 12:00\nG1 X1.00 Y2.0 E.500 ; original\n',
            '; at 12:01\nG1 X1 Y2 E0.5\n')['match'])

    def test_semicolon_inside_parentheses_does_not_hide_command_words(self):
        from compare_gcode import before_semicolon_comment
        self.assertEqual(before_semicolon_comment('M104 (note; inside) S200 ; end'),
                         'M104 (note; inside) S200 ')
        self.assertEqual(before_semicolon_comment('G1 X1 ; ignored (unclosed'),
                         'G1 X1 ')
        self.assertEqual(before_semicolon_comment('; comment (unclosed'), '')
        for opaque in ('M104 (note; S200', 'M104 (outer (inner; S200)',
                       'M104 ) ; S200'):
            self.assertEqual(before_semicolon_comment(opaque), opaque)
        # Include a valid deposition fixture so the difference, not absence
        # of motion, causes the strict comparison to fail.
        native = 'M104 (note; inside) S200\nM83\nG1 X10 E1\n'
        wasm = native.replace('S200', 'S210')
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 1)
        self.assertEqual(report['native_extrusion_moves'], 1)
        self.assertEqual(report['wasm_extrusion_moves'], 1)
        self.assertEqual(self.run_compare(native + '; comment\n', native)
                         ['mismatched_commands'], 0)

    def test_unquoted_display_and_host_messages_remain_opaque(self):
        fixture = 'M83\nG1 X10 E1\n'
        for left, right in (
            ('M117 Extruder X1.00', 'M117 Extruder X1'),
            ('M117 A  B', 'M117 A B'),
            ('M118 x1', 'M118 X1'),
            ('N42 M117 A  B', 'N42 M117 A B'),
            ('M0118.0 A  B', 'M0118.0 A B'),
        ):
            with self.subTest(left=left, right=right):
                report = self.run_compare(left + '\n' + fixture,
                                          right + '\n' + fixture,
                                          min_extrusion_moves=1)
                self.assertFalse(report['match'])
                self.assertEqual(report['mismatched_commands'], 1)
                self.assertEqual(report['native_extrusion_moves'], 1)
                self.assertEqual(report['wasm_extrusion_moves'], 1)
        self.assertTrue(self.run_compare(
            'M117 Layer 1 ; comment\n' + fixture,
            'M117 Layer 1\n' + fixture, min_extrusion_moves=1)['match'])
        self.assertTrue(self.run_compare(
            'M104 S200.0\n' + fixture,
            'M104 S200\n' + fixture, min_extrusion_moves=1)['match'])

    def test_file_prompt_and_named_command_payloads_remain_opaque(self):
        fixture = 'M83\nG1 X10 E1\n'
        for left, right in (
            ('M0 X1.00', 'M0 X1'),
            ('M1 Click  to resume', 'M1 Click to resume'),
            ('M23 X1.00', 'M23 X1'),
            ('N4 M028 X1.00', 'N4 M028 X1'),
            ('M30 x1', 'M30 X1'),
            ('M32 A  B.g', 'M32 A B.g'),
            ('M33 X1.00', 'M33 X1'),
            ('M928 X1.00', 'M928 X1'),
            ('SET_DISPLAY_TEXT X1.00', 'SET_DISPLAY_TEXT X1'),
            ('N42 CUSTOM_MACRO A  B', 'N42 CUSTOM_MACRO A B'),
            ('SET_PRESSURE_ADVANCE ADVANCE=0.04', 'SET_PRESSURE_ADVANCE ADVANCE=0.05'),
        ):
            with self.subTest(left=left, right=right):
                report = self.run_compare(left + '\n' + fixture,
                                          right + '\n' + fixture,
                                          min_extrusion_moves=1)
                self.assertFalse(report['match'])
                self.assertEqual(report['mismatched_commands'], 1)
                self.assertEqual(report['native_extrusion_moves'], 1)
                self.assertEqual(report['wasm_extrusion_moves'], 1)
        for command in ('M23 file.g', 'M0 Wait', 'SET_PRESSURE_ADVANCE ADVANCE=0.04'):
            self.assertTrue(self.run_compare(
                command + ' ; comment\n' + fixture, command + '\n' + fixture,
                min_extrusion_moves=1)['match'])
        self.assertTrue(self.run_compare(
            'M104 S200.0\nG1X1.00\nG1X2Y3\nN42G1X4Y5\n' + fixture,
            'M104 S200\nG1 X1\nG1 X2 Y3\nN42 G1 X4 Y5\n' + fixture, min_extrusion_moves=1)['match'])


        from compare_gcode import before_semicolon_comment
        line = 'SET_DISPLAY_TEXT MSG="A;B" ; ordinary comment'
        self.assertEqual(before_semicolon_comment(line),
                         'SET_DISPLAY_TEXT MSG="A;B" ')
        escaped = r'M118 "A\";B" ; tail'
        self.assertEqual(before_semicolon_comment(escaped),
                         r'M118 "A\";B" ')
        for opaque in ('M118 "unclosed; A', 'M118 "unclosed; B'):
            self.assertEqual(before_semicolon_comment(opaque), opaque)
        fixture = 'M83\nG1 X10 E1\n'
        for left, right in (
            ('SET_DISPLAY_TEXT MSG="A;B"', 'SET_DISPLAY_TEXT MSG="A;C"'),
            ('M118 "A  B"', 'M118 "A B"'),
            ('M118 "A X1.00 B"', 'M118 "A X1 B"'),
            ('M118 "unclosed; A', 'M118 "unclosed; B'),
        ):
            with self.subTest(left=left, right=right):
                report = self.run_compare(left + '\n' + fixture,
                                          right + '\n' + fixture,
                                          min_extrusion_moves=1)
                self.assertFalse(report['match'])
                self.assertEqual(report['mismatched_commands'], 1)
                self.assertEqual(report['native_extrusion_moves'], 1)
                self.assertEqual(report['wasm_extrusion_moves'], 1)
        self.assertTrue(self.run_compare(
            line + '\n' + fixture,
            'SET_DISPLAY_TEXT MSG="A;B"\n' + fixture,
            min_extrusion_moves=1)['match'])

    def test_extended_shell_quoted_and_escaped_semicolons(self):
        from compare_gcode import before_semicolon_comment
        fixture = 'M83\nG1 X10 E1\n'
        for left, right in (
            ("SET_DISPLAY_TEXT MSG='A;B'", "SET_DISPLAY_TEXT MSG='A;C'"),
            (r'CUSTOM_MACRO MSG=A\;B', r'CUSTOM_MACRO MSG=A\;C'),
            ("N42 SET_DISPLAY_TEXT MSG='A;B'", "N42 SET_DISPLAY_TEXT MSG='A;C'"),
            ("CUSTOM_MACRO MSG='unclosed; A", "CUSTOM_MACRO MSG='unclosed; B"),
        ):
            with self.subTest(left=left, right=right):
                report = self.run_compare(left + '\n' + fixture,
                                          right + '\n' + fixture,
                                          min_extrusion_moves=1)
                self.assertFalse(report['match'])
                self.assertEqual(report['mismatched_commands'], 1)
                self.assertEqual(report['native_extrusion_moves'], 1)
        for command in ("SET_DISPLAY_TEXT MSG='A;B'",
                        r'CUSTOM_MACRO MSG=A\;B',
                        "M117 Don't pause",
                        "G1 X1"):
            with self.subTest(command=command):
                self.assertEqual(before_semicolon_comment(command + ' ; tail'),
                                 command + ' ')
                self.assertTrue(self.run_compare(
                    command + ' ; tail\n' + fixture, command + '\n' + fixture,
                    min_extrusion_moves=1)['match'])

    def test_extrusion_mismatch_fails(self):
        self.assertFalse(self.run_compare('G1 X1 E0.500\n', 'G1 X1 E0.501\n')['match'])

    def test_order_mismatch_fails(self):
        self.assertFalse(self.run_compare('G0 X1\nG0 X2\n', 'G0 X2\nG0 X1\n')['match'])

    def test_printer_command_mismatch_fails(self):
        self.assertFalse(self.run_compare('M900 K0.1\n', 'M900 K0.2\n')['match'])

    def test_missing_commands_fail(self):
        self.assertFalse(self.run_compare('G1 X1\n', 'G1 X1\nG1 X2\n')['match'])


    def test_identical_header_only_files_are_not_parity(self):
        report = self.run_compare('; generated by slicer A\n', '; generated by slicer B\n')
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 0)
        self.assertEqual(len(report['input_issues']), 2)

    def test_identical_arbitrary_text_is_not_gcode_parity(self):
        report = self.run_compare('SLICER ERROR\n', 'SLICER ERROR\n')
        self.assertFalse(report['match'])
        self.assertEqual(report['native_motion_commands'], 0)

    def test_numbered_motion_commands_are_accepted(self):
        report = self.run_compare('N1 G01 X1 E0.5\n', 'N1 G01 X1.0 E.500\n')
        self.assertTrue(report['match'])
        self.assertEqual(report['native_motion_commands'], 1)

    def test_numeric_deltas_and_all_mismatch_counts(self):
        report = self.run_compare(
            'G1 X1 E0.500\n' * 16,
            'G1 X1 E0.501\n' * 16,
        )
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 16)
        self.assertEqual(len(report['first_differences']), 15)
        self.assertEqual(report['first_differences'][0]['parameter_deltas'],
                         [{'parameter': 'E', 'wasm_minus_native': '0.001'}])

    def test_invalid_utf8_rejected_instead_of_replacement_equivalence(self):
        with tempfile.TemporaryDirectory() as directory:
            native = Path(directory) / 'native.gcode'
            wasm = Path(directory) / 'wasm.gcode'
            native.write_bytes(b'G1 X1\n\xff\n')
            wasm.write_bytes(b'G1 X1\n\xfe\n')
            with self.assertRaises(UnicodeDecodeError):
                compare(native, wasm)


    def test_optional_extrusion_gate_rejects_identical_travel_only(self):
        report = self.run_compare('G0 X1\nG1 X2\n', 'G0 X1\nG1 X2\n', min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 0)
        self.assertEqual(len(report['input_issues']), 2)

    def test_optional_gate_accepts_positive_xy_extrusion(self):
        gcode = 'N1 G01 X1 E0.5\nG1 Y2 E1.0\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_optional_gate_rejects_priming_retraction_and_negative_e(self):
        gcode = 'G1 E10\nG1 X1 E-0.5\nG0 X3 E5\nG1 X4 E0\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 0)

    def test_optional_gate_requires_threshold_on_both_inputs(self):
        report = self.run_compare('G1 X1 E1\nG1 X2 E2\n',
                                  'G1 X1 E1\n', min_extrusion_moves=2)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertEqual(report['wasm_extrusion_moves'], 1)

    def test_optional_gate_accepts_arc_extrusion(self):
        gcode = 'G2 I1 J0 E1\n'
        self.assertTrue(self.run_compare(gcode, gcode, min_extrusion_moves=1)['match'])

    def test_arc_fixture_gate_rejects_missing_or_impossible_geometry(self):
        # Positive E and an X/Y word cannot substitute for a valid arc.
        invalid_arcs = [
            'G2 X1 E1',          # no center or radius
            'G2 I0 J0 E1',      # zero-radius full circle
            'G3 X1 R0 E1',      # zero radius
            'G2 X3 R1 E1',      # chord exceeds diameter
            'G2 R1 E1',         # R full circle is undefined
            'G2 X2 I0 J0 E1',   # center coincides with starting point
            'G2 X2 I1 J0 R1 E1', # conflicting definitions
            'G2 X2 I0.5 J0.5 E1',   # different start/end radii
        ]
        for arc in invalid_arcs:
            with self.subTest(arc=arc):
                report = self.run_compare(arc + '\n', arc + '\n', min_extrusion_moves=1)
                self.assertFalse(report['match'], report)
                self.assertEqual(report['native_extrusion_moves'], 0)

    def test_arc_fixture_gate_accepts_center_and_radius_g17_paths(self):
        gcode = ('G17\nM83\nG2 I1 J0 E0.3\n'
                 'G3 X2 R1 E0.3\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_arc_fixture_gate_tracks_plane_and_absolute_arc_centers(self):
        gcode = ('G90\nG17\nG90.1\nG0 X2 Y0\n'
                 'G2 X0 Y2 I0 J0 E1\n'
                 'G18\nG2 X1 I0 K1 E2\n'
                 'G17\nG91.1\nG3 X3 Y2 I1 J0 E3\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertTrue(report['match'], report)
        self.assertFalse(self.run_compare(gcode, gcode, min_extrusion_moves=3)['match'])

    def test_arc_fixture_gate_converts_radius_and_centers_from_inches(self):
        gcode = ('G20\nM83\nG2 X2 I1 J0 E0.1\n'
                 'G21\nG3 X76.2 R25.4 E0.1\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertTrue(report['match'], report)

    def test_negative_gate_rejected(self):
        with self.assertRaises(ValueError):
            self.run_compare('G1 X1 E1\n', 'G1 X1 E1\n', min_extrusion_moves=-1)


    def test_absolute_e_retraction_is_not_positive_deposition(self):
        gcode = 'M82\nG1 X1 E1\nG1 X2 E0.5\nG1 X3 E0.8\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_relative_e_and_g92_reset(self):
        gcode = 'M82\nG1 X1 E1\nG92 E0\nG1 X2 E0.4\nM83\nG1 X3 E-0.2\nG1 X4 E0.1\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=3)
        self.assertTrue(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 3)

    def test_e_only_priming_updates_absolute_baseline(self):
        gcode = 'M82\nG1 E4\nG1 X1 E3\nG1 X2 E4.5\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=1)
        self.assertTrue(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 1)

    def test_relative_retraction_is_not_deposition(self):
        gcode = 'M83\nG1 X1 E0.4\nG1 X2 E-0.3\nG1 X3 E0.2\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_compact_motion_matches_spaced_numeric_words(self):
        report = self.run_compare(
            'G90\nM82\nG1X1Y2E0.5F1200\nG2X2Y2I0.5J0E1\n',
            'G90\nM82\nG1 X1.00 Y2.0 E.500 F1200\nG2 X2 Y2 I0.50 J0 E1.00\n',
            min_extrusion_moves=2,
        )
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_motion_commands'], 2)
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_compact_numbered_motion_and_exponent(self):
        report = self.run_compare(
            'N15G01X1E0.5\nG1 X1E+2 Y1 E1\n',
            'N15 G01 X1.00 E.500\nG1 X100 Y1 E1\n',
        )
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_motion_commands'], 2)

    def test_compact_numeric_difference_is_reported(self):
        report = self.run_compare(
            'G1X10Y20E0.5\n',
            'G1 X10 Y21 E0.5\n',
        )
        self.assertFalse(report['match'])
        self.assertEqual(report['first_differences'][0]['parameter_deltas'],
                         [{'parameter': 'Y', 'wasm_minus_native': '1'}])

    def test_malformed_compact_motion_and_checksum_do_not_normalize(self):
        for malformed in ['G1X10oopsY20E1', 'G1X10Y20E1*99',
                          'G1X10Y20E1?', 'G1X10XerrY20E1']:
            with self.subTest(malformed=malformed):
                report = self.run_compare(malformed + '\n', 'G1 X10 Y20 E1\n')
                self.assertFalse(report['match'])
        # The compact tokenizer must not change unrelated opaque vendor syntax.
        self.assertFalse(self.run_compare('M900K0.1\nG1X1E1\n',
                                          'M900 K0.1\nG1 X1 E1\n')['match'])

    def test_identical_opaque_compact_motion_invalidates_geometry(self):
        for malformed in ('G1X10oopsY20E1', 'G1X10Y20E1*99',
                          'G1X10Y20E1?', 'G1X10XerrY20E1',
                          'N12G01X10bad', 'N12 G2X10Y20E1*99',
                          'G0X10oops'):
            with self.subTest(malformed=malformed):
                code = 'M83\n' + malformed + '\nG1 X20 E1\nG1 X30 E1\n'
                report = self.run_compare(code, code, min_extrusion_moves=2)
                self.assertFalse(report['match'], report)
                self.assertEqual(report['mismatched_commands'], 0)
                self.assertIsNone(report['native_counted_positive_e_mm'])
                self.assertEqual(len(report['input_issues']), 4)
                self.assertEqual(sum('malformed stateful geometry' in issue
                                     for issue in report['input_issues']), 2)
                without_minimum = self.run_compare(code, code)
                self.assertFalse(without_minimum['match'])
                self.assertEqual(len(without_minimum['input_issues']), 2)

    def test_opaque_nonmotion_remains_outside_fixture_geometry(self):
        code = 'M83\nG10\nG28\nG90\nM900K0.1\nG1X1E1\nG1X2E1\n'
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_stationary_xy_words_are_not_deposition(self):
        gcode = ('M82\nG1 X0 E1\nG1 Y0 E2\n'
                 'G1 X1 E3\nG1 X1 E4\nG1 Y1 E5\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=3)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertFalse(report['match'])
        self.assertTrue(self.run_compare(gcode, gcode, min_extrusion_moves=2)['match'])

    def test_relative_zero_displacement_and_g92_xy_reset(self):
        gcode = ('G91\nM83\nG1 X0 Y0 E0.2\n'
                 'G1 X1 E0.2\nG1 Y-1 E0.3\n'
                 'G90\nG92 X0 Y0\nG1 X0 E0.2\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=3)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertFalse(report['match'])

    def test_inch_to_mm_transition_does_not_create_phantom_move(self):
        gcode = ('G20\nG90\nM82\nG1 X1 E1\n'
                 'G21\nG1 X25.4 E26\nG1 X26 E27\n')
        report = self.run_compare(gcode, gcode, min_extrusion_moves=3)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertFalse(report['match'])

    def test_stationary_primer_fails_provenance_gate(self):
        report = self.run_compare('G1 X0 E1\n', 'G1 X0 E1\n',
                                  min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 0)
        self.assertEqual(report['native_extrusion_moves'], 0)

    def test_opcodes_are_not_normalized_as_numeric_parameters(self):
        for native, wasm in [('G20', 'G2E+1'), ('G90', 'G9E+1'),
                             ('M100', 'M1E+2'), ('T200', 'T2E+2'),
                             ('N20', 'N2E+1')]:
            with self.subTest(native=native):
                report = self.run_compare(native + '\nG1 X1 E1\n',
                                          wasm + '\nG1 X1 E1\n')
                self.assertFalse(report['match'])
                self.assertEqual(report['mismatched_commands'], 1)

    def test_fixture_gate_rejects_malformed_and_duplicate_motion_words(self):
        invalid = [
            'G1 X1 E1 X2',        # last duplicate X used to appear printable
            'G1 X1 E1 E2',        # conflicting extrusion words
            'G1 X1 E1 BAD',       # unknown suffix
            'G1 X1 E1*42',       # unsupported checksum syntax
            'G1 X1 E1 G91',      # embedded second opcode
            'G0 X2 BAD\nG1 X3 E1',  # unknown previous coordinate
        ]
        for gcode in invalid:
            with self.subTest(gcode=gcode):
                code = gcode + '\n'
                report = self.run_compare(code, code, min_extrusion_moves=1)
                self.assertFalse(report['match'], report)
                self.assertEqual(report['native_extrusion_moves'], 0)
                self.assertEqual(report['wasm_extrusion_moves'], 0)

    def test_fixture_gate_rejects_ambiguous_g92_before_valid_move(self):
        gcode = 'G92 E0 E1\nG1 X1 E2\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_extrusion_moves'], 0)

    def test_fixture_gate_keeps_valid_feed_and_arc_words(self):
        gcode = 'M83\nG1 X1 Y0 F1200 E0.3\nG2 X3 Y0 I1 J0 E0.2\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_line_number_tens_still_counts_motion(self):
        report = self.run_compare('N20 G1 X1 E1\n', 'N20 G1 X1 E1\n',
                                  min_extrusion_moves=1)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 1)

    def test_switch_back_to_absolute_mode_prevents_false_xy_move(self):
        gcode = 'G91\nM82\nG1 X1 E1\nG90\nG1 X1 E2\n'
        report = self.run_compare(gcode, gcode, min_extrusion_moves=2)
        self.assertEqual(report['native_extrusion_moves'], 1)
        self.assertFalse(report['match'])

    def test_native_only_z_footprint_uses_actual_g1_geometry(self):
        native = ('M83\nG0 Z0.28\nG1 X1 Y1 E0.1\n'
                  'G1 X3 Y1 E0.2\nG0 Z0.4\nG1 X4 Y1 E0.3\n')
        wasm = 'M83\nG0 Z0.4\nG1 X4 Y1 E0.3\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_only_counted_planar_z_levels'], 1)
        self.assertEqual(report['first_native_only_counted_planar_z_footprints'], [{
            'z_mm': '0.28', 'deposition_moves': 2,
            'linear_moves': 2, 'g17_arc_moves': 0,
            'linear_xy_mm': '3.414214', 'linear_positive_e_mm': '0.3',
            'linear_xy_endpoint_bounds_mm': ['0', '0', '3', '1'],
        }])
        self.assertEqual(report['first_wasm_only_counted_planar_z_footprints'], [])

    def test_arc_is_not_mistaken_for_straight_line_footprint(self):
        native = ('M83\nG0 Z0.28\nG2 I1 J0 E0.5\n'
                  'G1 X2 E0.25\nG0 Z0.4\nG1 X3 E0.1\n')
        wasm = 'M83\nG0 Z0.4\nG1 X3 E0.1\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        detail = report['first_native_only_counted_planar_z_footprints'][0]
        self.assertEqual(detail['deposition_moves'], 2)
        self.assertEqual(detail['linear_moves'], 1)
        self.assertEqual(detail['g17_arc_moves'], 1)
        self.assertEqual(detail['linear_xy_mm'], '2')
        self.assertEqual(detail['linear_positive_e_mm'], '0.25')
        self.assertEqual(detail['linear_xy_endpoint_bounds_mm'], ['0', '0', '2', '0'])

    def test_invalid_arc_has_no_invented_z_footprint(self):
        code = 'M83\nG0 Z0.28\nG2 X9 R1 E1\nG1 X10 E1\n'
        report = self.run_compare(code, code, min_extrusion_moves=0)
        self.assertFalse(report['match'])
        self.assertIsNone(report['first_native_only_counted_planar_z_footprints'])
        self.assertIsNone(report['first_wasm_only_counted_planar_z_footprints'])


    def test_feature_census_separates_tagged_wall_infill_and_unknown(self):
        # Tags do NOT enter canonical ordered equality, but expose numeric
        # feature-level attribution when the slicer emits explicit comments.
        native = ('M83\nG0 Z0.2\n;TYPE:Outer wall\n'
                  'G1 X3 Y4 E1\n; FEATURE: Sparse infill\n'
                  'G1 X6 Y8 E2\n;TYPE:customer secret /tmp/private.gcode\n'
                  'G1 X7 Y8 E1\n')
        wasm = native.replace(';TYPE:Outer wall', ';TYPE:Inner wall')
        report = self.run_compare(native, wasm, min_extrusion_moves=3)
        self.assertTrue(report['match'], 'Comment tags are not G-code commands')
        self.assertEqual(report['mismatched_commands'], 0)
        n = report['native_feature_tagged_planar_g1']
        w = report['wasm_feature_tagged_planar_g1']
        self.assertEqual(n['known_tagged_moves'], 2)
        self.assertEqual(n['unclassified_moves'], 1)
        self.assertEqual(n['by_feature']['outer wall'],
                         {'moves': 1, 'linear_xy_mm': '5', 'positive_e_mm': '1'})
        self.assertEqual(n['by_feature']['sparse infill'],
                         {'moves': 1, 'linear_xy_mm': '5', 'positive_e_mm': '2'})
        self.assertEqual(w['by_feature']['inner wall']['moves'], 1)
        self.assertEqual(report['feature_category_differences'],
                         ['inner wall', 'outer wall'])
        self.assertNotIn('customer secret', str(n))
        self.assertNotIn('/tmp/private.gcode', str(report['feature_category_differences']))

    def test_malformed_and_inline_feature_tags_cannot_inherit_or_invent_labels(self):
        gcode = ('M83\n;TYPE:Outer wall\nG1 X1 E1\n'
                 ';TYPE: ;malformed\nG1 X2 E1 ;TYPE:Outer wall\n'
                 '; random text saying TYPE:Outer wall\nG1 X3 E1\n'
                 ';FEATURE:Gap infill\nG1 X4 E1\n')
        report = self.run_compare(gcode, gcode)
        census = report['native_feature_tagged_planar_g1']
        self.assertEqual(census['known_tagged_moves'], 2)
        self.assertEqual(census['unclassified_moves'], 2)
        self.assertEqual(census['by_feature']['outer wall']['moves'], 1)
        self.assertEqual(census['by_feature']['gap infill']['moves'], 1)

    def test_feature_census_rejects_nonplanar_arc_and_stationary_prime(self):
        gcode = ('M83\n;TYPE:Bridge\nG1 X1 E1\n'
                 'G1 X2 Z1 E1\nG2 I1 J0 E1\n'
                 'G1 X2 E1\nG1 X3 E1\n')
        report = self.run_compare(gcode, gcode)
        self.assertTrue(report['match'], report)
        census = report['native_feature_tagged_planar_g1']
        self.assertEqual(census['by_feature']['bridge'],
                         {'moves': 2, 'linear_xy_mm': '2', 'positive_e_mm': '2'})
        self.assertEqual(report['feature_category_differences'], [])

    def test_invalid_stateful_geometry_has_unknown_feature_census(self):
        code = 'M83\n;TYPE:Inner wall\nG1 X1 X2 E1\n'
        report = self.run_compare(code, code)
        self.assertFalse(report['match'])
        self.assertIsNone(report['native_feature_tagged_planar_g1'])
        self.assertIsNone(report['wasm_feature_tagged_planar_g1'])
        self.assertIsNone(report['feature_category_differences'])



    def test_feature_category_deltas_are_signed_and_ranked_by_xy_gap(self):
        native = ('M83\n;TYPE:Outer wall\nG1 X3 Y4 E1\n'
                  ';TYPE:Sparse infill\nG1 X6 Y8 E2\n')
        wasm = ('M83\n;TYPE:Outer wall\nG1 X6 Y8 E1.5\n'
                ';TYPE:Inner wall\nG1 X9 Y12 E1\n')
        report = self.run_compare(native, wasm, min_extrusion_moves=2)
        self.assertFalse(report['match'])
        rows = report['feature_category_deltas']
        self.assertEqual([r['feature'] for r in rows],
                         ['inner wall', 'outer wall', 'sparse infill'])
        by_tag = {r['feature']: r for r in rows}
        self.assertEqual(by_tag['outer wall']['wasm_minus_native_linear_xy_mm'], '5')
        self.assertEqual(by_tag['outer wall']['wasm_minus_native_positive_e_mm'], '0.5')
        self.assertEqual(by_tag['outer wall']['wasm_minus_native_moves'], 0)
        self.assertEqual(by_tag['inner wall']['native_moves'], 0)
        self.assertEqual(by_tag['inner wall']['wasm_minus_native_linear_xy_mm'], '5')
        self.assertEqual(by_tag['sparse infill']['wasm_moves'], 0)
        self.assertEqual(by_tag['sparse infill']['wasm_minus_native_linear_xy_mm'], '-5')
        self.assertEqual(by_tag['sparse infill']['wasm_minus_native_positive_e_mm'], '-2')
        self.assertEqual(self.run_compare(native, native)['feature_category_deltas'], [])

    def test_feature_category_deltas_are_unknown_for_invalid_stateful_gcode(self):
        bad = 'M83\n;TYPE:Inner wall\nG1 X1 X2 E1\n'
        report = self.run_compare(bad, bad)
        self.assertIsNone(report['feature_category_deltas'])
        self.assertFalse(report['match'])



    def test_feature_z_deltas_rank_geometry_before_e_only_difference(self):
        native = ('M83\nG0 Z0.2\n;TYPE:Internal solid infill\n'
                  'G1 X3 Y4 E1\nG0 Z0.4\n;TYPE:Internal solid infill\n'
                  'G1 X6 Y8 E1\n')
        wasm = ('M83\nG0 Z0.2\n;TYPE:Internal solid infill\n'
                'G1 X6 Y8 E1\nG0 Z0.4\n;TYPE:Internal solid infill\n'
                'G1 X9 Y12 E2\n')
        report = self.run_compare(native, wasm)
        self.assertEqual(report['feature_z_difference_count'], 2)
        self.assertEqual([x['z_mm'] for x in report['first_feature_z_differences']],
                         ['0.2', '0.4'])
        first, second = report['first_feature_z_differences']
        self.assertEqual(first['feature'], 'internal solid infill')
        self.assertEqual(first['wasm_minus_native_linear_xy_mm'], '5')
        self.assertEqual(first['wasm_minus_native_positive_e_mm'], '0')
        self.assertEqual(second['wasm_minus_native_linear_xy_mm'], '0')
        self.assertEqual(second['wasm_minus_native_positive_e_mm'], '1')
        self.assertEqual(self.run_compare(native, native)['feature_z_difference_count'], 0)

    def test_feature_z_deltas_are_bounded_and_count_all_heights(self):
        native = 'M83\n' + ''.join(
            f'G0 Z{i / 10}\nG0 X0\n;TYPE:Internal solid infill\nG1 X10 E1\n'
            for i in range(1, 22))
        wasm = native.replace('G1 X10 E1', 'G1 X11 E1')
        report = self.run_compare(native, wasm)
        self.assertEqual(report['feature_z_difference_count'], 21)
        samples = report['first_feature_z_differences']
        self.assertEqual(len(samples), 15)
        self.assertEqual(samples[0]['z_mm'], '0.1')
        self.assertEqual(samples[-1]['z_mm'], '1.5')
        self.assertTrue(all(x['wasm_minus_native_linear_xy_mm'] == '1'
                            for x in samples))

    def test_feature_z_deltas_never_echo_untrusted_tags_or_count_arcs(self):
        native = ('M83\nG0 Z0.2\n;TYPE:secret /tmp/unsafe.gcode\n'
                  'G1 X3 E1\nG2 I1 J0 E1\n')
        wasm = native.replace('G1 X3 E1', 'G1 X4 E1')
        report = self.run_compare(native, wasm)
        self.assertEqual(report['feature_z_difference_count'], 1)
        self.assertEqual(report['first_feature_z_differences'][0]['feature'],
                         'unclassified')
        self.assertNotIn('secret', str(report['first_feature_z_differences']))
        self.assertNotIn('/tmp/', str(report['first_feature_z_differences']))

    def test_feature_z_deltas_unknown_on_malformed_stateful_input(self):
        invalid = 'M83\n;TYPE:Internal solid infill\nG1 X1 X2 E1\n'
        result = self.run_compare(invalid, invalid)
        self.assertFalse(result['match'])
        self.assertIsNone(result['feature_z_difference_count'])
        self.assertIsNone(result['first_feature_z_differences'])


    def test_heater_setpoint_delta_is_reported_without_overriding_match(self):
        native = ('M104 S200 T0\nM140 S60\nM109 R205 T0\nM190 R60\n'
                  'M83\nG1 X10 E1\n')
        wasm = native.replace('M104 S200', 'M104 S215').replace('M190 R60', 'M190 R65')
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_heater_setpoint_events'], 4)
        self.assertEqual(report['wasm_heater_setpoint_events'], 4)
        self.assertEqual(report['heater_setpoint_difference_count'], 2)
        first, second = report['first_heater_setpoint_differences']
        self.assertEqual(first['native']['heater'], 'nozzle')
        self.assertEqual(first['native']['tool'], 0)
        self.assertEqual(first['wasm_minus_native_setpoint_c'], '15')
        self.assertEqual(second['native']['heater'], 'bed')
        self.assertEqual(second['wasm_minus_native_setpoint_c'], '5')
        self.assertEqual(
            self.run_compare(native, native)['heater_setpoint_difference_count'], 0)

    def test_heater_mode_tool_and_missing_event_are_not_collapsed(self):
        native = 'M109 S210 T0\nM140 S60\nG1 X1 E1\n'
        wasm = 'M109 R210 T1\nG1 X1 E1\n'
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        self.assertEqual(report['heater_setpoint_difference_count'], 2)
        self.assertNotIn('wasm_minus_native_setpoint_c',
                         report['first_heater_setpoint_differences'][0])
        self.assertIsNone(report['first_heater_setpoint_differences'][1]['wasm'])

    def test_opaque_heater_requests_are_unknown_not_fake_zero(self):
        for command in ('M104 S{temperature}', 'M104S220',
                        'M109 S200 R210', 'M140 S60 P1',
                        'M104 S-5', 'M104 S200 T999'):
            with self.subTest(command=command):
                report = self.run_compare(command + '\nG1 X1 E1\n',
                                          command + '\nG1 X1 E1\n')
                self.assertIsNone(report['heater_setpoint_difference_count'])
                self.assertIsNone(report['first_heater_setpoint_differences'])
                self.assertEqual(report['mismatched_commands'], 0)

    def test_heater_setpoint_difference_samples_bounded_but_count_complete(self):
        native = ''.join(f'M104 S{200 + i}\n' for i in range(20)) + 'G1 X1 E1\n'
        wasm = ''.join(f'M104 S{201 + i}\n' for i in range(20)) + 'G1 X1 E1\n'
        result = self.run_compare(native, wasm)
        self.assertEqual(result['heater_setpoint_difference_count'], 20)
        self.assertEqual(len(result['first_heater_setpoint_differences']), 15)
        self.assertEqual(result['first_heater_setpoint_differences'][0]
                         ['wasm_minus_native_setpoint_c'], '1')


    def test_chamber_heater_setpoints_are_distinct_from_bed_and_nozzle(self):
        # Marlin M141 sets chamber heat; M191 sets and waits.
        native = 'M141 S40\nM191 R45\nM140 S60\nG1 X1 E1\n'
        wasm = 'M141 S45\nM191 R40\nM140 S60\nG1 X1 E1\n'
        report = self.run_compare(native, wasm)
        self.assertFalse(report['match'])
        self.assertEqual(report['native_heater_setpoint_events'], 3)
        self.assertEqual(report['heater_setpoint_difference_count'], 2)
        first, second = report['first_heater_setpoint_differences']
        self.assertEqual(first['native']['heater'], 'chamber')
        self.assertEqual(first['native']['command'], 'M141')
        self.assertEqual(first['wasm_minus_native_setpoint_c'], '5')
        self.assertEqual(second['native']['heater'], 'chamber')
        self.assertEqual(second['native']['command'], 'M191')
        self.assertEqual(second['native']['mode'], 'R')
        self.assertEqual(second['wasm_minus_native_setpoint_c'], '-5')

    def test_unsupported_heater_dialects_are_unknown_not_zero_difference(self):
        # R is only a waiting command mode in this Marlin-bounded parser;
        # extra chamber indices/tools cannot be guessed from plain M141/M191.
        unsupported = ('M104 R200', 'M140 R60', 'M141 R40',
                       'M141 P1 S40', 'M191 T0 S40', 'M191S40')
        for command in unsupported:
            with self.subTest(command=command):
                report = self.run_compare(command + '\nG1 X1 E1\n',
                                          command + '\nG1 X1 E1\n')
                self.assertIsNone(report['heater_setpoint_difference_count'])
                self.assertIsNone(report['first_heater_setpoint_differences'])



    def test_explicit_fan_request_deltas_are_diagnostic_only(self):
        native = 'M106 S128\nM106 P2 S255\nM107 P3\nG1 X1 E1\n'
        wasm = 'M106 S64\nM106 P2 S200\nM107 P3\nG1 X1 E1\n'
        result = self.run_compare(native, wasm)
        self.assertFalse(result['match'])
        self.assertEqual(result['native_fan_request_events'], 3)
        self.assertEqual(result['wasm_fan_request_events'], 3)
        self.assertEqual(result['fan_request_difference_count'], 2)
        a, b = result['first_fan_request_differences']
        self.assertIsNone(a['native']['fan_index'])
        self.assertEqual(a['wasm_minus_native_pwm_word'], '-64')
        self.assertEqual(b['native']['fan_index'], 2)
        self.assertEqual(b['wasm_minus_native_pwm_word'], '-55')
        self.assertEqual(self.run_compare(native, native)['fan_request_difference_count'], 0)

    def test_fan_command_and_selector_identity_are_not_collapsed(self):
        result = self.run_compare('M106 S0\nM106 P2 S100\nM107 P1\n',
                                  'M107\nM106 P3 S100\n')
        self.assertEqual(result['fan_request_difference_count'], 3)
        for entry in result['first_fan_request_differences']:
            self.assertNotIn('wasm_minus_native_pwm_word', entry)
        self.assertIsNone(result['first_fan_request_differences'][-1]['wasm'])
        result = self.run_compare('M106 S100\n', 'M106 P0 S100\n')
        self.assertEqual(result['fan_request_difference_count'], 1)
        self.assertNotIn('wasm_minus_native_pwm_word', result['first_fan_request_differences'][0])

    def test_unknown_fan_dialects_and_invalid_requests_are_not_zero_differences(self):
        for cmd in ('M106', 'M106 P128', 'M126', 'M127', 'M106S128',
                    'M106 S256', 'M106 S-1', 'M106 S1 P0.5',
                    'M106 S100 S200', 'M106 S100 T1', 'M107 S1',
                    'M106 S{fan_speed}'):
            with self.subTest(cmd=cmd):
                result = self.run_compare(cmd + '\n', 'M106 S0\n')
                self.assertIsNone(result['native_fan_request_events'])
                self.assertEqual(result['wasm_fan_request_events'], 1)
                self.assertIsNone(result['fan_request_difference_count'])
                self.assertIsNone(result['first_fan_request_differences'])

    def test_fan_samples_bounded_count_and_padded_numbered_commands(self):
        native = 'N10 M0106 P2 S10.0\n' * 20
        wasm = 'N10 M0106 P2 S20\n' * 20
        result = self.run_compare(native, wasm)
        self.assertEqual(result['fan_request_difference_count'], 20)
        self.assertEqual(len(result['first_fan_request_differences']), 15)
        self.assertEqual(result['first_fan_request_differences'][0]
                         ['wasm_minus_native_pwm_word'], '10')

    def test_padded_xyz_mode_commands_preserve_observed_path_length(self):
        code = ('M83\nG090\nG1 X10 E1\nG091\nG1 X-10 E1\n'
                'G090\nG1 X20 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=3)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_counted_linear_xy_mm'], '40')
        self.assertEqual(report['native_extrusion_moves'], 3)

    def test_padded_units_switch_preserves_g20_g21_geometry(self):
        code = 'M83\nG020\nG1 X1 E0.1\nG021\nG1 X10 E0.1\n'
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_counted_linear_xy_mm'], '40.8')
        self.assertEqual(report['native_counted_positive_e_mm'], '2.64')

    def test_padded_g92_reset_reanchors_absolute_e(self):
        code = 'M82\nG1 X1 E1\nG092 E0\nG1 X2 E0.5\n'
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)
        self.assertEqual(report['native_counted_positive_e_mm'], '1.5')

    def test_padded_absolute_and_relative_arc_center_modes(self):
        code = ('M83\nG0 X2 Y0\nG090.1\nG2 X0 Y2 I0 J0 E1\n'
                'G091.1\nG3 X2 Y0 I1 J-1 E1\n')
        report = self.run_compare(code, code, min_extrusion_moves=2)
        self.assertTrue(report['match'], report)
        self.assertEqual(report['native_extrusion_moves'], 2)

    def test_padded_modes_are_not_silently_equalized_in_strict_comparison(self):
        native = 'M83\nG091\nG1 X1 E1\n'
        wasm = 'M83\nG91\nG1 X1 E1\n'
        report = self.run_compare(native, wasm, min_extrusion_moves=1)
        self.assertFalse(report['match'])
        self.assertEqual(report['mismatched_commands'], 1)
        self.assertEqual(report['counted_linear_xy_delta_mm'], '0')


if __name__ == '__main__':
    unittest.main()
