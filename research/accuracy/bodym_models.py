"""Compare body-measurement estimators on BodyM men: height+weight, + front silhouette, + side silhouette.

Run: python3 bodym_models.py feat0.npz [featK.npz ...]   (the extra files are clothing-dilated test features)
"""
import sys
import numpy as np
from sklearn.linear_model import RidgeCV
from sklearn.model_selection import GroupKFold
from sklearn.ensemble import HistGradientBoostingRegressor

NAMES = ['chest', 'waist', 'hip']
ANSUR = {'chest': (103.6434, -0.29094, 0.62349), 'waist': (102.4906, -0.43577, 0.79624), 'hip': (80.8411, -0.14014, 0.53462)}


def ellipse(a, b):
    a, b = a / 2, b / 2
    return np.pi * (3 * (a + b) - np.sqrt(np.maximum((3 * a + b) * (a + 3 * b), 0)))


def feats(d, kind):
    H, W = d['H'], d['W']
    base = np.c_[H, W, W / (H / 100) ** 2]
    if kind == 'hw':
        return base
    f, s = d['front'], d['side']
    if kind == 'front':
        return np.c_[base, f]
    return np.c_[base, f, s, ellipse(f, s)]


def load(path):
    z = np.load(path)
    return {k: z[k] for k in z.files}


def subset(d, mask):
    return {k: (v[mask] if isinstance(v, np.ndarray) and v.shape[:1] == mask.shape else v) for k, v in d.items()}


def report(name, pred, y, sid):
    e = pred - y
    # per subject: average the subject's photos (the app has one photo; also show per photo)
    out = []
    for j, n in enumerate(NAMES):
        out.append(f"{n} MAE {np.abs(e[:, j]).mean():.2f} SD {e[:, j].std():.2f} P90 {np.percentile(np.abs(e[:, j]), 90):.1f} bias {e[:, j].mean():+.2f}")
    print(f"  {name:28s} " + ' | '.join(out))
    return e


def main(paths):
    d0 = load(paths[0])
    male = d0['male'].astype(bool)
    train = male & (d0['split'] == 'train')
    tests = {s: male & (d0['split'] == s) for s in ['testA', 'testB']}
    print('photos: train', train.sum(), {s: m.sum() for s, m in tests.items()}, 'edge-touching', d0['edge'][male].mean().round(3))
    y = d0['y']
    models = {}
    for kind in ['hw', 'front', 'both']:
        X = feats(d0, kind)
        for j, n in enumerate(NAMES):
            mu, sd = X[train].mean(0), X[train].std(0) + 1e-9
            folds = list(GroupKFold(5).split(X[train], y[train, j], d0['sid'][train]))
            m = RidgeCV(alphas=np.logspace(-2, 4, 25), cv=folds) if kind != 'hw' else RidgeCV(alphas=[1e-6])
            m.fit((X[train] - mu) / sd, y[train, j])
            models[(kind, n)] = (m, mu, sd)
    for s, tm in tests.items():
        print(f"== {s} (men, per photo)")
        H, W = d0['H'][tm], d0['W'][tm]
        ans = np.stack([ANSUR[n][0] + ANSUR[n][1] * H + ANSUR[n][2] * W for n in NAMES], 1)
        report('app ANSUR (as shipped)', ans, y[tm], d0['sid'][tm])
        off = np.stack([np.mean(y[train][:, j] - (ANSUR[n][0] + ANSUR[n][1] * d0['H'][train] + ANSUR[n][2] * d0['W'][train])) for j, n in enumerate(NAMES)])
        report('app ANSUR + BodyM offset', ans + off, y[tm], d0['sid'][tm])
        for kind, label in [('hw', 'height+weight (refit)'), ('front', '+ front silhouette'), ('both', '+ front + side')]:
            X = feats(d0, kind)
            pred = np.stack([models[(kind, n)][0].predict((X[tm] - models[(kind, n)][1]) / models[(kind, n)][2]) for n in NAMES], 1)
            report(label, pred, y[tm], d0['sid'][tm])
        for p in paths[1:]:
            dk = load(p)
            for kind in ['front', 'both']:
                X = feats(dk, kind)
                pred = np.stack([models[(kind, n)][0].predict((X[tm] - models[(kind, n)][1]) / models[(kind, n)][2]) for n in NAMES], 1)
                report(f'{kind} clothes {p[4]}cm/side', pred, y[tm], d0['sid'][tm])
    # nonlinear check
    print('== gradient boosting, front+side (testA, testB)')
    X = feats(d0, 'both')
    for j, n in enumerate(NAMES):
        g = HistGradientBoostingRegressor(max_iter=400, learning_rate=0.05, max_leaf_nodes=15, random_state=0).fit(X[train], y[train, j])
        print('  ', n, {s: round(float(np.abs(g.predict(X[tm]) - y[tm, j]).mean()), 2) for s, tm in tests.items()})


if __name__ == '__main__':
    main(sys.argv[1:])
