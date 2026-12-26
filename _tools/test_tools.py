import json
import zipfile
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import ipa_inventory
import ipa_report
import walk_routes


class ScanBundleTests(unittest.TestCase):
    def test_classifies_bundle_files_in_one_pass(self):
        with TemporaryDirectory() as directory:
            raw = Path(directory) / 'raw'
            app = raw / 'Payload' / 'Example.app'
            (app / 'flutter_assets' / 'images').mkdir(parents=True)
            (app / 'MainInterface.storyboardc').mkdir()
            files = {
                'logo.png': b'png',
                'font.ttf': b'font',
                'animation.json': json.dumps({'v': '5.7', 'layers': [{}], 'w': 10, 'h': 20}).encode(),
                'plain.json': b'{}',
                'invalid.json': json.dumps({'v': '5', 'layers': None}).encode(),
                'main.jsbundle': b'js',
                'Screen.nib': b'nib',
                'flutter_assets/images/a.dat': b'data',
            }
            for name, data in files.items():
                path = app / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
            with zipfile.ZipFile(app / 'bundle.lottie', 'w') as bundle:
                bundle.writestr('animations/one.json', json.dumps({'v': '5', 'layers': []}))
                bundle.writestr('animations/two.json', json.dumps({'v': '5', 'layers': []}))
                bundle.writestr('manifest.json', '{}')

            scan = ipa_inventory.scan_bundle(raw, app)

            self.assertEqual([f.name for f in scan['loose']], ['logo.png'])
            self.assertEqual([f.name for f in scan['fonts']], ['font.ttf'])
            self.assertEqual([(f.name, note) for f, _, note in scan['lotties']], [
                ('animation.json', ''), ('bundle.lottie', 'animations/one.json inside zip'), ('bundle.lottie', 'animations/two.json inside zip')])
            self.assertEqual(scan['flutter'], ['Payload/Example.app/flutter_assets/images/a.dat'])
            self.assertEqual(scan['rn'], ['Payload/Example.app/main.jsbundle'])
            self.assertEqual(scan['nibs'], 2)


class ReportTests(unittest.TestCase):
    def test_md_table_escapes_cells(self):
        table = ipa_report.md_table(['a', 'b'], [('x|y', 'one\ntwo')])
        self.assertIn('| x\\|y | one two |', table)
        self.assertEqual(ipa_report.md_table(['a'], []), '_none_\n')

    def test_hexof_rgb_and_gray(self):
        self.assertEqual(ipa_report.hexof([1, 0.5, 0, 0.25], 'srgb'), ('#FF8000', 0.25))
        self.assertEqual(ipa_report.hexof([0.5, 0.75], 'gray'), ('#808080', 0.75))
        self.assertEqual(ipa_report.hexof([1, 1, 1], 'cmyk'), (None, None))

    def test_extract_colors(self):
        sections = [{'rel': 'Payload/Example.app/Assets.car', 'info': [
            {'AssetType': 'Color', 'Name': 'Accent', 'Color components': [1, 0, 0], 'Colorspace': 'srgb', 'Appearance': 'light'},
            {'AssetType': 'Image', 'Name': 'Icon'},
        ]}]
        self.assertEqual(ipa_report.extract_colors(sections), [('Accent', '#FF0000', 1, 'srgb', 'light', 'Payload/Example.app/Assets.car')])

    def test_extract_candidates_from_catalogs_and_loose_files(self):
        sections = [{'rel': 'Payload/Example.app/Assets.car', 'slug': 'Assets', 'rows': [
            ('LogoSelected', 'Image', '1x', 20, 30, 'universal', '', '', 'LogoSelected@1x.png', 'Payload/Example.app/Assets.car'),
            ('Pin', 'Image', '1x', 10, 10, 'universal', '', '', 'Pin@1x.png', 'Payload/Example.app/Assets.car'),
        ], 'info': []}]
        with TemporaryDirectory() as directory:
            raw = Path(directory)
            loose = raw / 'Payload' / 'Example.app' / 'brandmark.png'
            loose.parent.mkdir(parents=True)
            loose.write_bytes(b'png')
            cand, sdk = ipa_report.extract_candidates(sections, [loose], raw)
        self.assertEqual([c[0] for c in cand], ['brand/logo', 'brand/logo', 'map marker'])
        self.assertIn('LogoSelected', [c[2] for c in cand])
        self.assertEqual(sdk, {})

    def test_render_inventory_md_contains_report_sections(self):
        with TemporaryDirectory() as directory:
            raw = Path(directory)
            loose = raw / 'logo.png'
            loose.write_bytes(b'png')
            scan = {'raw': raw, 'loose': [loose], 'lotties': [], 'flutter': [], 'rn': []}
            markdown, crow, cand = ipa_report.render_inventory_md(
                'example', 'Example.ipa', {'UIAppFonts': []}, [('name', 'Example')], {}, 'Native iOS (UIKit)', [], 0, '',
                [], [], scan, [])
        self.assertIn('# IPA inventory: example', markdown)
        self.assertIn('## Colours', markdown)
        self.assertIn('## Brand logo and map marker candidates', markdown)
        self.assertEqual(crow, [])
        self.assertEqual([c[2] for c in cand], ['logo.png'])


class WalkRouteTests(unittest.TestCase):
    def test_closest_finds_projection_on_segment(self):
        d, i, q = walk_routes.closest([[0, 0], [1, 0]], [0.5, 0.2])
        self.assertAlmostEqual(d, 0.04)
        self.assertEqual(i, 0)
        self.assertEqual(q, [0.5, 0])

    def test_trim_connects_exact_endpoints(self):
        line = [[-1, 0], [0, 0], [1, 0], [2, 0]]
        trimmed = walk_routes.trim(line, [0, 0], [1, 0])
        self.assertEqual(trimmed[0], [0, 0])
        self.assertEqual(trimmed[-1], [1, 0])
        self.assertIn([0, 0], trimmed)
        self.assertIn([1, 0], trimmed)

    def test_write_routes_matches_generated_format(self):
        with TemporaryDirectory() as directory:
            out = Path(directory) / 'routes.js'
            walk_routes.write_routes(out, 'Routes', [{'distance': 1.0, 'duration': 2.0, 'coordinates': [[0, 0], [1, 1]]}], 'cmd')
            self.assertEqual(out.read_text(), '// Generated, do not edit. Walking routes from routing.openstreetmap.de (OSRM foot profile, OpenStreetMap data).\n'
                                               '// Regenerate: cmd\n'
                                               'globalThis.Routes = [\n'
                                               '  {"distance":1.0,"duration":2.0,"coordinates":[[0,0],[1,1]]}\n'
                                               '];\n')

    def test_main_preserves_cli_output_contract(self):
        result = {'distance': 1.0, 'duration': 2.0, 'coordinates': [[0, 0], [1, 1]], 'name': 'Main Street'}
        with TemporaryDirectory() as directory:
            src = Path(directory) / 'in.json'
            out = Path(directory) / 'routes.js'
            src.write_text(json.dumps({'from': [0, 0], 'to': [[1, 1]]}))
            with patch.object(walk_routes, 'route', return_value=result) as route, patch.object(walk_routes.time, 'sleep'), patch('builtins.print'):
                walk_routes.main(src, out, 'Routes', profile='car', names=True)
            text = out.read_text()

        route.assert_called_once_with([0, 0], [1, 1], 'car', True)
        self.assertIn('// Regenerate: uv run python _tools/walk_routes.py ' + str(src) + ' ' + str(out) + ' Routes --profile car --names\n', text)
        self.assertIn('"name":"Main Street"', text)

    def test_extract_and_route_prepares_routes_and_writes_in_process(self):
        seen = []

        async def extract(url, expression):
            seen.append((url, expression))
            return {'from': [0, 0], 'to': [[1, 1]], 'extra': True}

        def prepare(data):
            return {'from': data['from'], 'to': [[2, 2]]}, data['extra']

        with patch.object(walk_routes, 'extract', extract), \
             patch.object(walk_routes, 'fetch_routes', return_value=['route']) as fetch, \
             patch.object(walk_routes, 'write_routes') as write:
            context, routes = walk_routes.extract_and_route('url', 'expression', 'out.js', 'Routes', 'regenerate',
                                                            profile='car', names=True, prepare=prepare)

        self.assertEqual(seen, [('url', 'expression')])
        self.assertEqual((context, routes), (True, ['route']))
        fetch.assert_called_once_with({'from': [0, 0], 'to': [[2, 2]]}, 'car', True)
        write.assert_called_once_with('out.js', 'Routes', ['route'], 'regenerate', 'car')


if __name__ == '__main__':
    unittest.main()
