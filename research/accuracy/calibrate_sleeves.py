"""G3: can short-sleeve ends be calibrated from UNIQLO's captioned model photos if only front-on, arms-down arms count?
For each tee photo: scale from landmarks (TAU), sleeve end along shoulder -> elbow (last garment pixel, median over
three parallel lines), kappa = (sleeve length from the centre back - distance from the shoulder landmark) / stature.

Usage: python3 calibrate_sleeves.py <dir of usgoods photos named <ID>_<colour>.jpg> <captions.json> <out dir>
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from geom import pose, mid, TAU
from calibrate_models import colour_mask

ROOT = Path(__file__).resolve().parents[2]
PHOTOS, CAPTIONS, OUT = sys.argv[1], sys.argv[2], Path(sys.argv[3])
OUT.mkdir(parents=True, exist_ok=True)
items = {i['id']: i for i in json.load(open(ROOT / 'web/public/catalog.json'))['items']}
caps = json.load(open(CAPTIONS))
rows, tiles = [], []
for name, cap in sorted(caps.items()):
    if not (cap['heightCm'] and cap['size']):
        continue
    item = items[name.split('_')[0]]
    spec = item['sizeChart'].get(cap['size'])
    g = spec and spec.get('garment')
    if item['slot'] != 'top' or not g or not g.get('sleeveCm') or g['sleeveCm'] >= 65:
        continue
    img = Image.open(Path(PHOTOS) / name).convert('RGB')
    p = pose(img)
    if p is None:
        continue
    pts = p['pts']
    if min(pts[[11, 12, 23, 24], 2]) < 0.5:
        continue
    H = cap['heightCm']
    sh, hp = mid(pts, 11, 12), mid(pts, 23, 24)
    torso = float(np.linalg.norm(hp - sh))
    s = TAU * H / torso
    frontal = abs(pts[11, 0] - pts[12, 0]) / torso  # shoulder width / torso length: drops when the body turns
    a = np.asarray(img).astype(float)
    hexcol = next((c['hex'] for c in item['colors'] if c['code'] == name[:-4].split('_')[1]), None)
    region = (min(pts[23, 0], pts[24, 0]), sh[1] + 0.1 * (hp[1] - sh[1]), max(pts[23, 0], pts[24, 0]), hp[1])
    m, _ = colour_mask(a, p['mask'], hexcol, region)
    if m is None:
        continue
    d = img.copy(); dr = ImageDraw.Draw(d)
    for side, (i0, i1) in {'L': (11, 13), 'R': (12, 14)}.items():
        if pts[i1, 2] < 0.5:
            continue
        v = pts[i1, :2] - pts[i0, :2]
        L = float(np.linalg.norm(v)); u = v / L; nrm = np.array([-u[1], u[0]])
        angle = float(np.degrees(np.arctan2(abs(u[0]), u[1])))  # from straight down
        ends = []
        for off_cm in (-1.5, 0, 1.5):
            last = None
            for t in np.arange(0, L * 1.1, 1.0):
                q = pts[i0, :2] + t * u + (off_cm / s) * nrm
                x, y = int(round(q[0])), int(round(q[1]))
                if 0 <= y < m.shape[0] and 0 <= x < m.shape[1] and m[y, x]:
                    last = t
            if last is not None:
                ends.append(last)
        if not ends:
            continue
        end = float(np.median(ends))
        rows.append(dict(photo=name, item=item['name'], size=cap['size'], H=H, side=side, frontal=round(frontal, 3), angle=round(angle, 1),
                         arm_cm=round(L * s, 1), end_cm=round(end * s, 1), frac=round(end / L, 2), sleeve=g['sleeveCm'], shoulder=g.get('shoulderCm'),
                         kappa=round((g['sleeveCm'] - end * s) / H, 4)))
        q = pts[i0, :2] + end * u
        dr.line([tuple(pts[i0, :2]), tuple(pts[i1, :2])], fill=(255, 200, 0), width=6)
        dr.ellipse([q[0] - 16, q[1] - 16, q[0] + 16, q[1] + 16], outline=(255, 0, 0), width=8)
    tiles.append((name, d.resize((240, 320))))
json.dump(rows, open(OUT / 'sleeve_rows.json', 'w'), indent=1)
sheet = Image.new('RGB', (240 * 10, 320 * ((len(tiles) + 9) // 10)), 'white')
for k, (_, t) in enumerate(tiles):
    sheet.paste(t, ((k % 10) * 240, (k // 10) * 320))
sheet.save(OUT / 'sleeve_sheet.jpg', quality=85)
print(len(rows), 'arms on', len(tiles), 'photos')
k = np.array([r['kappa'] for r in rows])
print('all arms: kappa median %.4f, IQR %.4f-%.4f' % (np.median(k), np.percentile(k, 25), np.percentile(k, 75)))
for fmin, amax in [(0.0, 90), (0.55, 30), (0.6, 25), (0.6, 15), (0.62, 20)]:
    sel = [r for r in rows if r['frontal'] >= fmin and r['angle'] <= amax and 0.15 <= r['frac'] <= 0.95]
    if len(sel) < 3:
        print(f'frontal>={fmin} angle<={amax}: n={len(sel)}'); continue
    k = np.array([r['kappa'] for r in sel]); Hs = np.array([r['H'] for r in sel])
    loo = np.array([(k[i] - np.median(np.delete(k, i))) * Hs[i] for i in range(len(k))])  # cm error in the predicted end
    print(f'frontal>={fmin} angle<={amax}: n={len(sel)} arms / {len({r["photo"] for r in sel})} photos; kappa median {np.median(k):.4f}; '
          f'LOO sleeve-end error MAE {np.abs(loo).mean():.1f} cm, SD {loo.std():.1f}')
