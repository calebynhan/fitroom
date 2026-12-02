"""Silhouette features for BodyM masks: torso width (front) and depth (side) at normalised heights, in cm.

Run: python3 bodym_features.py <bodym dir> <out.npz> [dilate_cm]
Each row of the output = one photo (a front mask + its side mask) of one subject.
"""
import csv
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

LEVELS = np.round(np.arange(0.12, 0.62, 0.01), 2)  # share of the silhouette height, from the top of the head


def largest(mask):
    lab, n = ndimage.label(mask)
    if n <= 1:
        return mask
    sizes = ndimage.sum(mask, lab, range(1, n + 1))
    return lab == (1 + int(np.argmax(sizes)))


def load(path):
    a = np.array(Image.open(path).convert('L')) > 127
    return largest(a)


def runs_at(row, cx):
    """Width of the run of mask pixels containing column cx (or the nearest run)."""
    xs = np.flatnonzero(row)
    if xs.size == 0:
        return 0.0, cx
    # split into runs
    breaks = np.flatnonzero(np.diff(xs) > 1)
    starts = np.r_[xs[0], xs[breaks + 1]]
    ends = np.r_[xs[breaks], xs[-1]]
    inside = np.flatnonzero((starts <= cx) & (ends >= cx))
    if inside.size:
        i = inside[0]
    else:
        i = int(np.argmin(np.minimum(np.abs(starts - cx), np.abs(ends - cx))))
    return float(ends[i] - starts[i] + 1), (starts[i] + ends[i]) / 2


def profile(mask, height_cm, dilate_cm=0.0):
    ys, xs = np.nonzero(mask)
    y0, y1 = ys.min(), ys.max()
    hpx = y1 - y0 + 1
    s = height_cm / hpx  # cm per pixel
    if dilate_cm > 0:  # clothing: grow the silhouette sideways by this many cm per side
        k = max(1, int(round(dilate_cm / s)))
        mask = ndimage.binary_dilation(mask, structure=np.ones((1, 2 * k + 1), bool))
    # torso centre: median column of the rows from 30% to 50% of the height
    band = mask[int(y0 + 0.3 * hpx): int(y0 + 0.5 * hpx)]
    cx = int(np.median(np.nonzero(band)[1]))
    out = []
    for t in LEVELS:
        y = int(round(y0 + t * hpx))
        w, c = runs_at(mask[y], cx)
        out.append(w * s)
    edge = int(y0 <= 1 or y1 >= mask.shape[0] - 2)
    return np.array(out), hpx, edge


def ellipse(a, b):
    """Ramanujan's perimeter of an ellipse with full axes a, b."""
    a, b = a / 2, b / 2
    return np.pi * (3 * (a + b) - np.sqrt((3 * a + b) * (a + 3 * b)))


def main(root, out, dilate_cm=0.0):
    rows = []
    for split in ['train', 'testA', 'testB']:
        hwg = {r['subject_id']: r for r in csv.DictReader(open(f'{root}/{split}/hwg_metadata.csv'))}
        meas = {r['subject_id']: r for r in csv.DictReader(open(f'{root}/{split}/measurements.csv'))}
        for r in csv.DictReader(open(f'{root}/{split}/subject_to_photo_map.csv')):
            sid, pid = r['subject_id'], r['photo_id']
            try:
                fm = load(f'{root}/{split}/mask/{pid}.png')
                sm = load(f'{root}/{split}/mask_left/{pid}.png')
            except Exception:
                continue
            h = float(hwg[sid]['height_cm'])
            pf, hf, ef = profile(fm, h, dilate_cm)
            ps, hs, es = profile(sm, h, dilate_cm)
            m = meas[sid]
            rows.append(dict(split=split, sid=sid, pid=pid, male=hwg[sid]['gender'] == 'male', H=h,
                             W=float(hwg[sid]['weight_kg']), front=pf, side=ps, edge=ef or es,
                             y=[float(m[k]) for k in ['chest', 'waist', 'hip']]))
    np.savez_compressed(out, split=[r['split'] for r in rows], sid=[r['sid'] for r in rows],
                        male=[r['male'] for r in rows], H=[r['H'] for r in rows], W=[r['W'] for r in rows],
                        front=np.stack([r['front'] for r in rows]), side=np.stack([r['side'] for r in rows]),
                        edge=[r['edge'] for r in rows], y=np.array([r['y'] for r in rows]), levels=LEVELS)
    print(out, len(rows))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else 0.0)
