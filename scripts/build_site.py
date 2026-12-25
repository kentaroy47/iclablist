"""Build the interactive GitHub Pages static site from data/ and web/ using only stdlib."""
import argparse
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
WEB = ROOT / 'web'
DEFAULT_OUT = ROOT / 'site'

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render

REGIONS = [
    {'id': 'hokkaido_tohoku', 'label': '北海道・東北'},
    {'id': 'kanto', 'label': '関東'},
    {'id': 'koshinetsu_hokuriku', 'label': '甲信越・北陸'},
    {'id': 'tokai', 'label': '東海'},
    {'id': 'kansai', 'label': '関西'},
    {'id': 'chugoku_shikoku', 'label': '中国・四国'},
    {'id': 'kyushu_okinawa', 'label': '九州・沖縄'},
]
REGION_IDS = {r['id'] for r in REGIONS}

CATEGORIES = [
    {'id': 'national', 'label': '国立'},
    {'id': 'public', 'label': '公立'},
    {'id': 'private', 'label': '私立'},
    {'id': 'institute', 'label': '研究機関'},
]
CATEGORY_IDS = {c['id'] for c in CATEGORIES}


def validate_institution_meta(schools, inst_meta):
    if schools.keys() != inst_meta.keys():
        missing = sorted(schools.keys() - inst_meta.keys())
        extra = sorted(inst_meta.keys() - schools.keys())
        raise ValueError(
            f'institution_meta.json must match institutions.json: missing={missing}, extra={extra}'
        )
    for iid, meta in inst_meta.items():
        if not isinstance(meta, dict):
            raise ValueError(f'{iid}: meta must be an object')
        if not meta.get('prefecture') or not isinstance(meta['prefecture'], str):
            raise ValueError(f'{iid}: missing prefecture')
        if meta.get('region') not in REGION_IDS:
            raise ValueError(f'{iid}: invalid region {meta.get("region")}')
        if meta.get('category') not in CATEGORY_IDS:
            raise ValueError(f'{iid}: invalid category {meta.get("category")}')


def build_payload():
    schools, readings, labs, people, tags_def, entries, inst_meta = map(
        render.read,
        [
            'institutions',
            'institution_readings',
            'labs',
            'researchers',
            'tags',
            'entries',
            'institution_meta',
        ],
    )
    render.validate(schools, readings, labs, people, tags_def, entries)
    validate_institution_meta(schools, inst_meta)

    try:
        metadata = render.read(render.METADATA)
        last_updated = metadata.get('last_updated', '')
    except FileNotFoundError:
        last_updated = ''

    visible = [row for row in entries if row['visible']]
    visible_insts = {row['institution'] for row in visible}
    ordered_inst_ids = sorted(
        visible_insts,
        key=lambda i: (render.gojuon_key(readings[i]), schools[i], i),
    )
    inst_order = {iid: idx for idx, iid in enumerate(ordered_inst_ids)}

    institutions_out = []
    for iid in ordered_inst_ids:
        reading = readings[iid]
        kana_row = render.KANA_GROUP[render.base_kana(reading)[0]]
        meta = inst_meta[iid]
        institutions_out.append({
            'id': iid,
            'name': schools[iid],
            'reading': reading,
            'kana_row': kana_row,
            'prefecture': meta['prefecture'],
            'region': meta['region'],
            'category': meta['category'],
            'order': inst_order[iid],
        })

    # Order entries by institution gojuon order, lab_site before other, then entries order
    entries_indexed = list(enumerate(visible))
    entries_indexed.sort(
        key=lambda pair: (
            inst_order[pair[1]['institution']],
            pair[1]['section'] != 'lab_site',
            pair[0],
        )
    )

    entries_out = []
    for _, row in entries_indexed:
        fmt = row.get('format', {})
        rids = render.named_researchers(row)
        rnames = [people[r] for r in rids]
        iid = row['institution']
        meta = inst_meta[iid]
        entries_out.append({
            'id': row['id'],
            'section': row['section'],
            'institution_id': iid,
            'institution': schools[iid],
            'institution_reading': readings[iid],
            'kana_row': render.KANA_GROUP[render.base_kana(readings[iid])[0]],
            'prefecture': meta['prefecture'],
            'region': meta['region'],
            'category': meta['category'],
            'unit': labs[row['unit']]['name'] if row['unit'] else None,
            'researcher_ids': rids,
            'researchers': rnames,
            'no_title': bool(fmt.get('no_title')),
            'url': row['url'],
            'tags': render.canonical_tags(row, tags_def),
        })

    tags_out = [
        {'id': tid, 'label': meta['label'], 'description': meta['description']}
        for tid, meta in tags_def.items()
    ]

    unique_people = {r for row in visible for r in render.named_researchers(row)}

    return {
        'generated': {
            'last_updated': last_updated,
            'institution_count': len(ordered_inst_ids),
            'entry_count': len(entries_out),
            'researcher_count': len(unique_people),
            'lab_site_count': sum(1 for e in entries_out if e['section'] == 'lab_site'),
            'other_count': sum(1 for e in entries_out if e['section'] == 'other'),
        },
        'kana_rows': [heading for heading, _ in render.KANA_ROWS],
        'regions': REGIONS,
        'categories': CATEGORIES,
        'tags': tags_out,
        'institutions': institutions_out,
        'entries': entries_out,
    }


def build_site(out_dir=DEFAULT_OUT):
    out_path = Path(out_dir)
    if out_path.exists():
        shutil.rmtree(out_path)
    out_path.mkdir(parents=True, exist_ok=True)

    payload = build_payload()

    for asset in ('index.html', 'style.css', 'app.js'):
        shutil.copyfile(WEB / asset, out_path / asset)

    (out_path / 'data.json').write_text(
        json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + '\n',
        encoding='utf-8',
    )
    # Prevent Jekyll from processing files on GitHub Pages
    (out_path / '.nojekyll').write_text('', encoding='utf-8')
    return payload


def main():
    parser = argparse.ArgumentParser(description='Build static web directory into site/')
    parser.add_argument('--out', type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    payload = build_site(args.out)
    g = payload['generated']
    print(
        f'Built site in {args.out}: {g["institution_count"]} institutions, '
        f'{g["entry_count"]} entries, {g["researcher_count"]} researchers'
    )


if __name__ == '__main__':
    main()
