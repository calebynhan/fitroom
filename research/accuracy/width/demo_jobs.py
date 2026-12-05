"""W1: jobs for demo.mjs: the e2e fixture try-on, and the catalogue photos with the most visible sides, each with a
synthetic "before" (the garment repainted grey, so the width lock's changed-pixel garment test works as on a try-on).
Usage, from the repo root:  python research/accuracy/width/demo_jobs.py > research/accuracy/data/width/jobs.json
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from measure import colour_mask  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
D = os.path.join(ROOT, 'research', 'accuracy', 'data', 'width')
CAT = {i['id']: i for i in json.load(open(os.path.join(ROOT, 'web', 'public', 'catalog.json')))['items']}
TAPER = {'slim': 8, 'regular': 4, 'relaxed': 0}
ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL']


def sizes_of(item: dict, around: list[str]) -> list[dict]:
    out = []
    for s in around:
        g = (item['sizeChart'].get(s) or {}).get('garment', {}).get('chestCm')
        if g:
            out.append(dict(size=s, garment=dict(chestCm=g, taperCm=TAPER.get(item['fit'], 4))))
    return out


def shares(pts: list, w: int, h: int) -> list[dict]:
    return [dict(x=p[0] / w, y=p[1] / h, v=p[2]) for p in pts]


def main() -> None:
    jobs = []
    fx = json.load(open(os.path.join(D, 'fixture', 'pose.json')))['person.jpg']
    tee = CAT['E422992-000']
    jobs.append(dict(name='fixture', before=os.path.join(ROOT, 'web/e2e/fixtures/person.png'),
                     after=os.path.join(ROOT, 'web/e2e/fixtures/space-result.jpg'), body=shares(fx['pts'], fx['w'], fx['h']),
                     heightCm=178, weightKg=72, sizes=sizes_of(tee, ['XS', 'S', 'M', 'L', 'XL']),
                     anchorChestCm=tee['sizeChart']['M']['garment']['chestCm']))  # M = the chart size for 178 cm / 72 kg
    rows = json.load(open(os.path.join(D, 'widths.json')))
    poses = json.load(open(os.path.join(D, 'pose.json')))
    vis = lambda r: sum(v is not None for s in r['half'].values() for v in s)
    os.makedirs(os.path.join(D, 'before'), exist_ok=True)
    for r in sorted(rows, key=vis, reverse=True)[:6]:
        q = poses[r['file']]
        pts = np.array(q['pts'])
        a = np.array(Image.open(os.path.join(D, 'photos', r['file'])).convert('RGB'))
        person = np.array(Image.open(os.path.join(D, 'masks', r['file'].replace('.jpg', '.png'))).convert('L')) > 127
        xs, ys = pts[[11, 12, 23, 24], 0], pts[[11, 12, 23, 24], 1]
        box = (int(max(0, xs.min())), int(max(0, ys.min())), int(min(a.shape[1], xs.max())), int(min(a.shape[0], ys.max())))
        m = colour_mask(a.astype(float), person, r['hex'], box)
        b = a.copy()
        b[m] = (b[m] * 0.15 + np.array([170, 170, 170]) * 0.85).astype(np.uint8)
        path = os.path.join(D, 'before', r['file'])
        Image.fromarray(b).save(path, quality=95)
        i = ORDER.index(r['size'])
        jobs.append(dict(name=r['file'][:-4], before=path, after=os.path.join(D, 'photos', r['file']),
                         body=shares(q['pts'], q['w'], q['h']), heightCm=r['heightCm'] + 3, weightKg=round(22.5 * ((r['heightCm'] + 3) / 100) ** 2, 1),
                         sizes=sizes_of(CAT[r['id']], ORDER[max(0, i - 2):i + 2]), worn=r['size'],
                         anchorChestCm=CAT[r['id']]['sizeChart'][r['size']]['garment']['chestCm']))
    json.dump(jobs, sys.stdout)


if __name__ == '__main__':
    main()
