"""Exports BodyM test men with their true measurements and each estimator's, on the app's (ANSUR) scale, for the
size-pick evaluation (size_eval.mts). Run: python3 bodym_export.py <dir with feat0..3.npz> <out.json>

Estimators: ansur = the app's height+weight regression (api/_lib/fit/profile.ts); hw = the same refitted on BodyM;
photo_clean / photo_clothed = gradient boosting on the front silhouette (clean, or with 0-3 cm of clothing per side,
trained the same way); tape2 = the truth plus 2 cm of self-measurement noise (an assumption).
BodyM's scan measurements run larger than ANSUR's tape protocol (chest +2.0, waist +2.9, hips +3.8 cm for the same
height and weight), so everything is shifted by that offset (train men) before sizing.
"""
import json
import sys
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import LinearRegression

ANSUR = {'chest': (103.6434, -0.29094, 0.62349), 'waist': (102.4906, -0.43577, 0.79624), 'hip': (80.8411, -0.14014, 0.53462)}
NAMES = ['chest', 'waist', 'hip']
KEYS = ['chestCm', 'waistCm', 'hipsCm']


def smooth(p):
    q = np.stack([np.roll(p, -1, 1), p, np.roll(p, 1, 1)], 0)
    r = np.median(q, 0)
    r[:, 0], r[:, -1] = p[:, 0], p[:, -1]
    return r


def main(d, out):
    F = {k: np.load(f'{d}/feat{k}.npz') for k in range(4)}
    z = F[0]
    male, y, edge = z['male'].astype(bool), z['y'], z['edge'].astype(bool)
    H, W = z['H'], z['W']
    ans = np.stack([ANSUR[n][0] + ANSUR[n][1] * H + ANSUR[n][2] * W for n in NAMES], 1)
    tr = male & (z['split'] == 'train')
    off = (y[tr] - ans[tr]).mean(0)
    print('BodyM - ANSUR offset (cm):', off.round(2))
    rng = np.random.default_rng(1)
    k = rng.integers(0, 4, size=len(H))
    front_mix = np.choose(k[:, None], [F[i]['front'] for i in range(4)])

    def xf(front):
        return np.c_[H, W, W / (H / 100) ** 2, smooth(front)]

    def gb(X, Y):
        return HistGradientBoostingRegressor(max_iter=400, learning_rate=0.05, max_leaf_nodes=15, random_state=0).fit(X, Y)

    est = {'ansur': ans}
    xhw = np.c_[H, W]
    est['hw'] = np.stack([LinearRegression().fit(xhw[tr], y[tr, j]).predict(xhw) for j in range(3)], 1) - off
    est['photo_clean'] = np.stack([gb(xf(z['front'])[tr], y[tr, j]).predict(xf(z['front'])) for j in range(3)], 1) - off
    est['photo_clothed'] = np.stack([gb(xf(front_mix)[tr], y[tr, j]).predict(xf(front_mix)) for j in range(3)], 1) - off
    truth = y - off
    est['tape2'] = truth + rng.normal(0, 2.0, truth.shape)
    rows = []
    for i in np.flatnonzero(male & (z['split'] != 'train')):
        rows.append(dict(split=str(z['split'][i]), full=bool(~edge[i]), H=float(H[i]), W=float(W[i]),
                         truth=dict(zip(KEYS, map(float, truth[i]))),
                         est={m: dict(zip(KEYS, map(float, est[m][i]))) for m in est}))
    json.dump(rows, open(out, 'w'))
    tm = male & (z['split'] == 'testB') & ~edge
    for m in est:
        print(f'{m:14s} testB MAE chest/waist/hips', np.abs(est[m][tm] - truth[tm]).mean(0).round(2))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
