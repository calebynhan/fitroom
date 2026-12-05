"""W1: the visible half-width of a top on UNIQLO's models, row by row, in cm, where the torso's edge can be seen.

For each photo (collect.py, pose.mjs): front-on only (shoulders >= 0.55 torso lengths apart, as G3); scale from the
landmarks (TAU, docs/accuracy-research.md G2: shoulder-to-hip = 0.304 x (height + 3 cm of shoe)); garment = person
pixels near the colourway's colour as lit in the photo (calibrate_models.colour_mask); on each row from the shoulders
down, the garment's run through the body's centre line, and each side's edge kept only where it is a silhouette edge
(background just beyond it) on the body's side of that arm (not a sleeve's outer edge). Writes widths.json:
per photo, half-widths (cm) at t = 0.10 .. 1.30 of the way from the shoulders' midpoint to the hips'.
"""
from __future__ import annotations

import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

TAU, SHOE_CM, FRONT_ON = 0.304, 3.0, 0.55
T_GRID = np.round(np.arange(0.10, 1.31, 0.05), 2)
DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'data', 'width')


def colour_mask(a: np.ndarray, person: np.ndarray, hexcol: str, box: tuple[int, int, int, int]) -> np.ndarray | None:
    x0, y0, x1, y1 = box
    col = np.array([int(hexcol[k:k + 2], 16) for k in (1, 3, 5)], float)
    sub = a[y0:y1, x0:x1][person[y0:y1, x0:x1]]
    near = sub[np.sqrt(((sub - col) ** 2).sum(1)) < 70]
    if len(near) < 300:
        return None
    lit = np.median(near, 0)
    m = (np.sqrt(((a - lit) ** 2).sum(2)) < 38) & person
    m = ndimage.binary_closing(ndimage.binary_opening(m, iterations=1), iterations=3)
    lab, n = ndimage.label(m)
    if n == 0:
        return None
    return ndimage.binary_fill_holes(lab == 1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1)))))


def arm_x(pts: np.ndarray, side: int, y: float) -> float | None:
    """x of the arm (shoulder -> elbow -> wrist polyline) at row y; side 0 = image left (landmarks 12,14,16)."""
    chain = [12, 14, 16] if side == 0 else [11, 13, 15]
    for a, b in zip(chain, chain[1:]):
        (xa, ya), (xb, yb) = pts[a, :2], pts[b, :2]
        if min(ya, yb) <= y <= max(ya, yb) and ya != yb:
            return float(xa + (y - ya) / (yb - ya) * (xb - xa))
    return None


def half_widths(m: np.ndarray, person: np.ndarray, pts: np.ndarray, s: float) -> dict[float, list[float | None]]:
    sh, hp = (pts[11, :2] + pts[12, :2]) / 2, (pts[23, :2] + pts[24, :2]) / 2
    out = {}
    h, w = m.shape
    for t in T_GRID:
        y = int(round(sh[1] + t * (hp[1] - sh[1])))
        cx = int(round(sh[0] + t * (hp[0] - sh[0])))
        if not (0 <= y < h and 0 <= cx < w) or not m[y, cx]:
            out[float(t)] = [None, None]
            continue
        sides = []
        for side, step in ((0, -1), (1, 1)):
            x = cx
            while 0 <= x + step < w and person[y, x + step]:
                x += step
            ax = arm_x(pts, side, y)
            gap = 0 <= x + step < w  # stopped at background, not the photo's edge
            inside_arm = ax is None or abs(x - cx) < abs(ax - cx) - 0.02 * w
            near = m[y, min(x, x - step * int(0.04 * w)):max(x, x - step * int(0.04 * w)) + 1]
            garment = near.size > 0 and near.mean() > 0.5
            sides.append(abs(x - cx) * s if gap and inside_arm and garment else None)
        out[float(t)] = sides
    return out


def main() -> None:
    photos = json.load(open(os.path.join(DIR, 'photos.json')))
    poses = json.load(open(os.path.join(DIR, 'pose.json')))
    rows, skipped = [], {}
    for p in photos:
        q = poses.get(p['file'])
        if not q:
            skipped['no pose'] = skipped.get('no pose', 0) + 1
            continue
        pts = np.array(q['pts'])
        if min(pts[[11, 12, 23, 24], 2]) < 0.5:
            skipped['torso not visible'] = skipped.get('torso not visible', 0) + 1
            continue
        torso = float(np.linalg.norm((pts[23, :2] + pts[24, :2]) / 2 - (pts[11, :2] + pts[12, :2]) / 2))
        if abs(pts[11, 0] - pts[12, 0]) < FRONT_ON * torso:
            skipped['not front-on'] = skipped.get('not front-on', 0) + 1
            continue
        a = np.array(Image.open(os.path.join(DIR, 'photos', p['file'])).convert('RGB'), float)
        person = np.array(Image.open(os.path.join(DIR, 'masks', p['file'].replace('.jpg', '.png'))).convert('L')) > 127
        if person.shape != a.shape[:2]:
            person = np.array(Image.fromarray(person).resize(a.shape[1::-1]))
        xs, ys = pts[[11, 12, 23, 24], 0], pts[[11, 12, 23, 24], 1]
        box = (int(max(0, xs.min())), int(max(0, ys.min())), int(min(a.shape[1], xs.max())), int(min(a.shape[0], ys.max())))
        m = colour_mask(a, person, p['hex'], box)
        if m is None:
            skipped['garment not found'] = skipped.get('garment not found', 0) + 1
            continue
        s = TAU * (p['heightCm'] + SHOE_CM) / torso
        rows.append(dict(p, torsoPx=torso, cmPerPx=s, half=half_widths(m, person, pts, s),
                         shoulderCm=float(abs(pts[11, 0] - pts[12, 0]) * s)))
    json.dump(rows, open(os.path.join(DIR, 'widths.json'), 'w'))
    print(len(rows), 'measured; skipped', skipped)


if __name__ == '__main__':
    main()
