"""W1: fit KAPPA_W (web/src/tryon/widthLock.ts) on the measured catalogue photos (measure.py), with the shipped model's
own formula: half-width at row t = targetWidthCm(t) / 2, body from ANSUR II for the model's height at an assumed BMI.
One vote per photo: the median over its visible rows of (measured - predicted). Prints kappa, its bootstrap 95% range,
and the absolute error of the width model at that kappa (cm, per side and full width).
Usage, from the repo root:  python research/accuracy/width/fit_kappa.py
"""
from __future__ import annotations

import csv
import json
import os

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
D = os.path.join(ROOT, 'research', 'accuracy', 'data', 'width')
ROWS = dict(chest=0.241, waist=0.679, hips=0.998)
# body depth from circumference (ANSUR II men; SD 1.0-1.1 cm); a section's front width = a stadium's: (c - pi d)/2 + d
DEPTH = dict(chest=(-3.96, 0.2772), waist=(-4.19, 0.2974), hips=(-7.17, 0.3115))
TAPER = dict(slim=8, regular=4, relaxed=0)
G0 = 0.5


def ansur_fits() -> dict:
    a = list(csv.DictReader(open(os.path.join(ROOT, 'assets', 'ansur', 'ANSUR_II_MALE_Public.csv'), encoding='latin-1')))
    col = lambda k: np.array([float(r[k]) for r in a]) / 10
    x = np.c_[np.ones(len(a)), col('stature'), col('weightkg')]
    return {k: np.linalg.lstsq(x, col(c), rcond=None)[0] for k, c in
            dict(chest='chestcircumference', waist='waistcircumference', hips='buttockcircumference').items()}


def width_of(part: str, circ: float) -> float:
    d = DEPTH[part][0] + DEPTH[part][1] * circ
    return (circ - np.pi * d) / 2 + d


def breadth(t: float, circ: dict) -> float:
    b = {k: width_of(k, circ[k]) for k in DEPTH}
    if t <= ROWS['chest']:
        return b['chest']
    if t <= ROWS['waist']:
        return b['chest'] + (t - ROWS['chest']) / (ROWS['waist'] - ROWS['chest']) * (b['waist'] - b['chest'])
    if t <= ROWS['hips']:
        return b['waist'] + (t - ROWS['waist']) / (ROWS['hips'] - ROWS['waist']) * (b['hips'] - b['waist'])
    return b['hips']


def along(t: float, at: dict) -> float:
    if t <= ROWS['chest']:
        return at['chest']
    if t <= ROWS['waist']:
        return at['chest'] + (t - ROWS['chest']) / (ROWS['waist'] - ROWS['chest']) * (at['waist'] - at['chest'])
    if t <= ROWS['hips']:
        return at['waist'] + (t - ROWS['waist']) / (ROWS['hips'] - ROWS['waist']) * (at['hips'] - at['waist'])
    return at['hips']


def worn(breadth_cm: float, round_cm: float, garment_round: float, kappa: float) -> float:
    return breadth_cm + 2 * G0 + kappa * max(0.0, garment_round - round_cm - 2 * np.pi * G0) / 2


def target(t: float, circ: dict, g: float, taper_cm: float, kappa: float) -> float:
    """widthLock.ts targetWidthCm, with this file's body widths."""
    taper = taper_cm * min(1, max(0, (t - ROWS['chest']) / (ROWS['waist'] - ROWS['chest'])))
    hanging = worn(width_of('chest', circ['chest']), circ['chest'], g, kappa) - taper / 2
    pushed = worn(breadth(t, circ), along(t, circ), g - taper, kappa)
    return min((g - taper) / 2, max(hanging, pushed))


def main() -> None:
    fits = ansur_fits()
    cat = {i['id']: i for i in json.load(open(os.path.join(ROOT, 'web', 'public', 'catalog.json')))['items']}
    rows = json.load(open(os.path.join(D, 'widths.json')))
    for bmi in (21.5, 22.5, 23.5):
        photos = []
        for r in rows:
            item = cat[r['id']]
            g = (item['sizeChart'][r['size']].get('garment') or {}).get('chestCm')
            if not g:
                continue
            s = r['heightCm'] + 3.0
            wt = bmi * (s / 100) ** 2
            circ = {k: float(b @ [1, s, wt]) for k, b in fits.items()}
            sides = [(float(t), v) for t, pair in r['half'].items() for v in pair if v is not None]
            if len(sides) >= 3:
                photos.append((sides, circ, g, TAPER.get(item['fit'], 4)))

        def resid(kappa: float) -> np.ndarray:
            return np.array([np.median([v - target(t, c, g, tp, kappa) / 2 for t, v in sides]) for sides, c, g, tp in photos])

        grid = np.round(np.arange(0.2, 2.01, 0.01), 2)
        sse = [float((resid(k) ** 2).sum()) for k in grid]
        k = float(grid[int(np.argmin(sse))])
        rng = np.random.default_rng(0)
        res_k = {kk: resid(kk) for kk in grid}
        boots = []
        for _ in range(1000):
            i = rng.integers(0, len(photos), len(photos))
            boots.append(grid[int(np.argmin([float((res_k[kk][i] ** 2).sum()) for kk in grid]))])
        e = resid(k)
        print(f'BMI {bmi}: {len(photos)} photos; kappa {k:.2f} (95% {np.percentile(boots, 2.5):.2f}-{np.percentile(boots, 97.5):.2f}); '
              f'at kappa 1.0 bias {resid(1.0).mean():+.2f} cm/side; at kappa {k:.2f}: per side MAE {np.abs(e).mean():.2f}, SD {e.std():.2f} cm')


if __name__ == '__main__':
    main()
