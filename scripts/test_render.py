"""Tests for deterministic README generation (no network or extra packages)."""
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import json
import re
import shutil
import tempfile
import unittest
from unittest.mock import patch

import build_site
import render


class DirectoryTests(unittest.TestCase):
    def test_gojuon(self):
        self.assertEqual(render.base_kana('ぎゃっこう'), 'きやつこう')
        self.assertEqual(render.base_kana('のーとるだむ'), 'のおとるたむ')
        self.assertEqual(render.KANA_GROUP[render.base_kana('ぐんま')[0]], 'か行')
        self.assertEqual(render.KANA_GROUP[render.base_kana('ぼうえい')[0]], 'は行')
        self.assertEqual(
            sorted(['とうきょうだいがく', 'とうきょうこうかだいがく',
                    'とうきょうかがくだいがく'], key=render.gojuon_key),
            ['とうきょうかがくだいがく', 'とうきょうこうかだいがく',
             'とうきょうだいがく']
        )

    def test_current_directory(self):
        schools, readings, labs, people, tags_def, entries = map(
            render.read, ['institutions', 'institution_readings', 'labs',
                          'researchers', 'tags', 'entries']
        )
        stats, index, tag_summary, directory = render.directory_parts(
            schools, readings, labs, people, tags_def, entries
        )
        visible = [row for row in entries if row['visible']]
        insts = {row['institution'] for row in visible}
        displayed = {r for row in visible for r in render.named_researchers(row)}

        # Every visible item appears exactly once, and no hidden-only item leaks.
        urls_in_dir = re.findall(r'^- \[.+?\]\((https?://[^\s)]+)\)', directory, re.M)
        self.assertEqual(Counter(urls_in_dir), Counter(row['url'] for row in visible))

        expected_insts = sorted(insts, key=lambda i: (render.gojuon_key(readings[i]), schools[i], i))
        self.assertEqual(re.findall(r'^### (.+)$', directory, re.M),
                         [schools[i] for i in expected_insts])
        self.assertEqual(re.findall(r'\[(.+?)\]\(#.+?\)', index),
                         re.findall(r'^## (.+)$', directory, re.M))
        self.assertIn(f'掲載機関：{len(insts)}機関', stats)
        self.assertIn(f'掲載項目：{len(visible)}件', stats)
        self.assertIn(f'氏名掲載教員：{len(displayed)}名', stats)
        self.assertEqual(directory.count('〔教員紹介等〕'),
                         sum(row['section'] == 'other' for row in visible))

        tag_counts = Counter(t for row in visible for t in row['tags'])
        for tid, meta in tags_def.items():
            self.assertIn(f'| `{meta["label"]}` |', tag_summary)
            self.assertIn(f'| {tag_counts[tid]}件 |', tag_summary)

        for inst in expected_insts:
            rows = [row for row in visible if row['institution'] == inst]
            lines = [render.entry_line(row, labs, people, tags_def)
                     for row in sorted(rows, key=lambda row: row['section'] != 'lab_site')]
            self.assertIn('### ' + schools[inst] + '\n\n' + '\n'.join(lines), directory)

    def test_validation_errors(self):
        tags = {'analog': {'label': 'アナログ・MS', 'description': 'desc'}}
        with self.assertRaisesRegex(ValueError, 'missing='):
            render.validate({'I001': '大学'}, {}, {}, {}, tags, [])
        with self.assertRaisesRegex(ValueError, 'unknown tags'):
            render.validate(
                {'I001': '大学'}, {'I001': 'だいがく'},
                {'L001': {'institution': 'I001', 'name': '研'}},
                {'R001': '山田太郎'}, tags,
                [{'id': 'E001', 'section': 'lab_site', 'visible': True,
                  'institution': 'I001', 'unit': 'L001', 'researchers': ['R001'],
                  'url': 'https://example.ac.jp/', 'tags': ['bogus']}]
            )
        with self.assertRaisesRegex(ValueError, '1 to 4 tags'):
            render.validate(
                {'I001': '大学'}, {'I001': 'だいがく'},
                {'L001': {'institution': 'I001', 'name': '研'}},
                {'R001': '山田太郎'}, tags,
                [{'id': 'E001', 'section': 'lab_site', 'visible': True,
                  'institution': 'I001', 'unit': 'L001', 'researchers': ['R001'],
                  'url': 'https://example.ac.jp/', 'tags': []}]
            )


class MetadataTests(unittest.TestCase):
    def test_update_date_only_on_content_change(self):
        with tempfile.TemporaryDirectory() as root:
            data = Path(root)
            for filename in ('institutions.json', 'institution_readings.json', 'labs.json',
                             'researchers.json', 'tags.json', 'entries.json', 'README.template.md'):
                shutil.copyfile(render.DATA / filename, data / filename)

            def instant(day):
                return datetime(2026, 12, day, 16, tzinfo=timezone.utc).astimezone(render.JST)

            with patch.object(render, 'DATA', data), patch.object(render, 'datetime') as clock:
                clock.now.return_value = instant(24)  # 25 December in JST
                first = render.render(update_metadata=True)
                self.assertIn('最終更新日：2026-12-25'.encode(), first)
                first_meta = (data / 'README.metadata.json').read_bytes()
                clock.now.return_value = instant(25)  # 26 December in JST
                self.assertEqual(render.render(), first)
                self.assertEqual(render.render(update_metadata=True), first)
                self.assertEqual((data / 'README.metadata.json').read_bytes(), first_meta)

                path = data / 'README.template.md'
                path.write_text(path.read_text(encoding='utf-8') + '\nTest update\n', encoding='utf-8')
                with self.assertRaisesRegex(SystemExit, 'metadata is out of date'):
                    render.render()
                next_readme = render.render(update_metadata=True)
                self.assertIn('最終更新日：2026-12-26'.encode(), next_readme)
                self.assertNotEqual((data / 'README.metadata.json').read_bytes(), first_meta)
                self.assertEqual(render.render(), next_readme)


class SiteBuildTests(unittest.TestCase):
    def test_site_payload_matches_directory(self):
        schools, readings, labs, people, tags_def, entries = map(
            render.read, ['institutions', 'institution_readings', 'labs',
                          'researchers', 'tags', 'entries']
        )
        visible = [row for row in entries if row['visible']]
        payload = build_site.build_payload()
        g = payload['generated']

        self.assertEqual(g['entry_count'], len(visible))
        self.assertEqual(g['institution_count'], len({row['institution'] for row in visible}))
        self.assertEqual(
            g['researcher_count'],
            len({r for row in visible for r in render.named_researchers(row)}),
        )
        self.assertEqual(len(payload['entries']), len(visible))
        self.assertEqual([t['id'] for t in payload['tags']], list(tags_def.keys()))

    def test_build_site_outputs_static_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / 'site'
            build_site.build_site(out)
            for name in ('index.html', 'style.css', 'app.js', 'data.json', '.nojekyll'):
                self.assertTrue((out / name).is_file(), f'missing {name}')
            parsed = json.loads((out / 'data.json').read_text(encoding='utf-8'))
            self.assertGreater(len(parsed['entries']), 0)

    def test_missing_institution_meta_is_error(self):
        with self.assertRaisesRegex(ValueError, 'missing='):
            build_site.validate_institution_meta({'I001': '大学'}, {})


if __name__ == '__main__':
    unittest.main()
