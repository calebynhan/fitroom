"""I1-I3: where the try-on puts a top's hem, sleeves and chest width vs where the size chart says each size goes;
whether the garment photo moves them; and the hem locked to a size, measured again.

Usage: python3 image_eval.py <person.png> <stature cm> <item id> <colour code> <out dir> base.png [variant.png ...]
The first result is the baseline (I1); others are compared with it (I2). Writes a contact sheet to <out dir>.
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from geom import pose, frame, predict_top, predict_top_hem_landmarks, garment_mask, measure_top, mid, torso_box
from shapelock import lock_hem

ROOT = Path(__file__).resolve().parents[2]


def main(person, stature, item_id, colour, out_dir, results):
    stature = float(stature)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    item = next(i for i in json.load(open(ROOT / 'web/public/catalog.json'))['items'] if i['id'] == item_id)
    hexcol = next(c['hex'] for c in item['colors'] if c['code'] == colour)
    src = Image.open(person).convert('RGB')
    rows = []
    sheet = []
    for k, path in enumerate(results):
        res = Image.open(path).convert('RGB')
        p = pose(res)
        f = frame(p, stature)
        body_in = src.resize(res.size, Image.LANCZOS)
        m = garment_mask(res, body_in, hexcol, box=torso_box(p))
        meas = measure_top(m, p, f)
        s = f['s']
        pred = {size: predict_top(p, f, stature, 92.0, spec['garment']) for size, spec in item['sizeChart'].items() if spec.get('garment')}
        for size, spec in item['sizeChart'].items():  # hem rows from the calibrated landmark predictor (N1)
            if size in pred and spec['garment'].get('lengthCm'):
                pred[size]['hem_y'] = predict_top_hem_landmarks(p['pts'], stature, spec['garment']['lengthCm'])[0]
        hem_cm = (f['floor'] - meas['hem_y']) * s if meas['hem_y'] is not None else None
        row = dict(result=Path(path).name, cm_per_px=round(s, 3), hem_above_floor_cm=round(hem_cm, 1) if hem_cm else None,
                   width_cm=round(meas['width_cm'], 1) if meas['width_cm'] else None,
                   sleeves_cm=[round(v, 1) if v else None for v in meas['sleeve_cm']],
                   garment_px=int(m.sum()))
        # which size's predicted hem is closest to the drawn one
        if hem_cm:
            diffs = {size: round(hem_cm - (f['floor'] - q['hem_y']) * s, 1) for size, q in pred.items()}
            row['drawn_minus_predicted_hem_cm'] = diffs
            row['closest_size_by_hem'] = min(diffs, key=lambda z: abs(diffs[z]))
            row['predicted_width_cm'] = {size: round(q['width_cm'], 1) for size, q in pred.items()}
            row['predicted_sleeve_cm'] = {size: round(q['sleeve_cm'], 1) for size, q in pred.items()}
        rows.append(row)
        print(json.dumps(row))
        # I3: lock the baseline's hem to each size's predicted row, then measure it again
        if k == 0 and meas['hem_y'] is not None:
            sh, hp = mid(p['pts'], 11, 12), mid(p['pts'], 23, 24)
            # the garment's columns over its bottom 6% (one row can be narrower than the hem the checker reads)
            hy = int(meas['hem_y'])
            cols = np.flatnonzero(m[max(0, hy - int(0.06 * m.shape[0])): hy + 1].any(0))
            x0, x1 = cols.min(), cols.max()
            for size in [z for z in ('S', 'M', 'L') if z in pred]:
                target = pred[size]['hem_y']
                locked = lock_hem(res, meas['hem_y'], target, x0, x1, int(sh[1] + 0.25 * (hp[1] - sh[1])))
                again = measure_top(garment_mask(locked, body_in, hexcol, box=torso_box(p)), p, f)
                resid = (again['hem_y'] - target) * s if again['hem_y'] is not None else None
                print(json.dumps(dict(lock=size, move_cm=round((target - meas['hem_y']) * s, 1), residual_cm=round(resid, 2) if resid is not None else None)))
                locked.save(out / f'locked_{size}.png')
                sheet.append((f'locked {size}', locked))
        draw = res.copy()
        d = ImageDraw.Draw(draw)
        for size, q in pred.items():
            if size in ('S', 'M', 'L'):
                d.line([(0, q['hem_y']), (40, q['hem_y'])], fill=(255, 0, 0), width=2)
                d.text((44, q['hem_y'] - 6), size, fill=(255, 0, 0))
        sheet.insert(len(sheet) if k else 0, (Path(path).stem, draw))
    h = 640
    tiles = [im.resize((int(im.width * h / im.height), h)) for _, im in sheet]
    canvas = Image.new('RGB', (sum(t.width for t in tiles) + 8 * len(tiles), h + 20), 'white')
    x = 0
    d = ImageDraw.Draw(canvas)
    for (label, _), t in zip(sheet, tiles):
        canvas.paste(t, (x, 20))
        d.text((x + 4, 4), label, fill=(0, 0, 0))
        x += t.width + 8
    canvas.save(out / 'sheet.jpg', quality=90)
    json.dump(rows, open(out / 'image_eval.json', 'w'), indent=1)


if __name__ == '__main__':
    main(*sys.argv[1:6], sys.argv[6:])
