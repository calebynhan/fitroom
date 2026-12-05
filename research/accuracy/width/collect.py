"""W1 data: every catalogue photo of a top whose model's height and size UNIQLO records (npm run model-sizes).

Writes research/accuracy/data/width/photos.json and downloads the photos next to it (UNIQLO's image CDN; research
only, never committed). Usage, from the repo root:  python3 research/accuracy/width/collect.py
"""
from __future__ import annotations

import collections
import concurrent.futures as cf
import json
import os
import urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
DATA = os.path.join(ROOT, 'research', 'accuracy', 'data')
OUT = os.path.join(DATA, 'width')
SIZES = {'SMA001': 'XXS', 'SMA002': 'XS', 'SMA003': 'S', 'SMA004': 'M', 'SMA005': 'L', 'SMA006': 'XL', 'SMA007': 'XXL', 'SMA008': '3XL'}


def own_item_id(entries: list[dict]) -> str | None:
    """The item's own id among the products its models wear: on its colourway photos, the letter-sized product in the
    photo's own colour, most often. (The most frequent id overall was once the shoes every photo shares.)"""
    count = collections.Counter(p['itemId'] for e in entries if e['colour'] for m in e['model'] for p in m['products']
                                if p['colorCode'] == e['colour'] and p['sizeCode'].startswith('SMA'))
    return count.most_common(1)[0][0] if count else None


def us_size(item_id: str, code: str, charts: dict) -> str | None:
    """The US size of the garment UNIQLO's model data calls `code`. That data uses the global (Japan) codes, one step
    off the US ones for the same garment (US SMA001 "XXS" = JP SMA002 "XS": same length, chest, shoulders), so the
    garment is found by its measurements in Japan's chart and named from the US one."""
    jp, us = charts.get(f'jp:{item_id}', {}), charts.get(f'us:{item_id}', {})
    g = jp.get(code)
    if not g or not us:
        return None
    keys = [k for k in ('body-width', 'body-length-back', 'knit-body-length-front', 'shoulder-width') if k in g]
    best = min(us.items(), key=lambda kv: sum(abs(kv[1].get(k, 1e9) - g[k]) for k in keys))
    if sum(abs(best[1].get(k, 1e9) - g[k]) for k in keys) > 1.0:
        return None
    return SIZES.get(best[0])


def photos_of(item: dict, row: dict, charts: dict) -> list[dict]:
    imgs = row.get('images') or {}
    entries = [dict(v, colour=k, kind='main') for k, v in (imgs.get('main') or {}).items() if v.get('model')]
    entries += [dict(v, colour=None, kind='sub') for v in (imgs.get('sub') or []) if v.get('model')]
    own = own_item_id(entries)
    out = []
    for e in entries:
        for m in e['model'][:1]:
            mine = [p for p in m['products'] if p['itemId'] == own]
            if not mine:
                continue
            size = us_size(item['id'], mine[0]['sizeCode'], charts)
            code = mine[0]['colorCode']
            hexcol = next((c['hex'] for c in item['colors'] if c['code'] == code), None)
            if not hexcol or not size or not item.get('sizeChart') or size not in item['sizeChart']:
                continue
            out.append(dict(id=item['id'], name=item['name'], shape=item['shape'], fit=item['fit'], kind=e['kind'],
                            url=e['image'], colour=code, hex=hexcol, size=size, globalCode=mine[0]['sizeCode'],
                            heightCm=float(m['modelSize']['universal']['height']), modelId=m['modelId']))
    return out


def download(p: dict) -> str | None:
    path = os.path.join(OUT, 'photos', p['file'])
    if os.path.exists(path):
        return path
    try:
        with urllib.request.urlopen(p['url'], timeout=30) as r:
            data = r.read()
        with open(path, 'wb') as f:
            f.write(data)
        return path
    except OSError as err:
        print('failed', p['url'], err)
        return None


def main() -> None:
    catalog = json.load(open(os.path.join(ROOT, 'web', 'public', 'catalog.json')))['items']
    rows = {r['id']: r for r in json.load(open(os.path.join(DATA, 'model-sizes.json')))['items']}
    charts = json.load(open(os.path.join(OUT, 'charts.json')))
    photos = [p for item in catalog if item['slot'] == 'top' and item['id'] in rows for p in photos_of(item, rows[item['id']], charts)]
    seen = set()
    photos = [p for p in photos if not (p['url'] in seen or seen.add(p['url']))]
    for i, p in enumerate(photos):
        p['file'] = f"{p['id']}_{i:03d}.jpg"
    os.makedirs(os.path.join(OUT, 'photos'), exist_ok=True)
    with cf.ThreadPoolExecutor(4) as ex:
        ok = list(ex.map(download, photos))
    photos = [p for p, path in zip(photos, ok) if path]
    json.dump(photos, open(os.path.join(OUT, 'photos.json'), 'w'), indent=1)
    by = collections.Counter((p['size']) for p in photos)
    print(len(photos), 'photos of', len({p['id'] for p in photos}), 'tops; sizes', dict(by),
          '; heights', sorted({p['heightCm'] for p in photos}))


if __name__ == '__main__':
    main()
