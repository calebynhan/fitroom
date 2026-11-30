"""MakeHuman (MPFB2 data, CC0) body model in numpy: base mesh + macro targets + measure targets.

Macro weights follow MakeHuman's MacroModifier: male, age 25 ("young"), the default ethnic mix (1/3 each), and
muscle / weight / height values in [0, 1] (0.5 = average) split into min / average / max target weights.
Measure targets ("measure-bust-circ" etc.) take a value in [-1, 1] (negative = the -decr target).
Output space: metres, Z up, the body faces -Y (MakeHuman is decimetres, Y up, facing +Z).
"""
from __future__ import annotations

import gzip
from pathlib import Path

import numpy as np

from common import ASSETS

MPFB = ASSETS / "mpfb"
MEASURE_TARGETS = {   # parameter name -> target stem (folder/stem-decr|incr)
    "bust": "torso/measure-bust-circ", "underbust": "torso/measure-underbust-circ",
    "waist": "torso/measure-waist-circ", "hips": "torso/measure-hips-circ",
    "shoulder": "torso/measure-shoulder-dist", "napetowaist": "torso/measure-napetowaist-dist",
    "frontchest": "torso/measure-frontchest-dist", "torsodepth": "torso/torso-scale-depth",
    "torsowidth": "torso/torso-scale-horiz", "neck": "neck/measure-neck-circ",
    "upperarm": "arms/measure-upperarm-circ", "thigh": "legs/measure-thigh-circ",
    "upperleg": "legs/measure-upperleg-height", "lowerleg": "legs/measure-lowerleg-height",
}
MUSCLE = ("minmuscle", "averagemuscle", "maxmuscle")
WEIGHT = ("minweight", "averageweight", "maxweight")


def _mh_to_zup(a: np.ndarray) -> np.ndarray:
    return np.stack([a[:, 0], -a[:, 2], a[:, 1]], axis=1) * 0.1


def load_base(path: Path = MPFB / "3dobjs" / "base.obj"):
    """Body group faces only (helpers and eyes dropped), quads split 0-2. Returns (v_body, f, body_index, joints)
    where body_index maps body vertices to MakeHuman's original indices and joints = {group name: original vertex
    indices} for the joint-* helper cubes the rig uses."""
    verts, uvs, faces, fuvs = [], [], [], []
    joints: dict[str, list[int]] = {}
    group = None
    for line in path.read_text().splitlines():
        if line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("vt "):
            uvs.append([float(x) for x in line.split()[1:3]])
        elif line.startswith("g "):
            group = line.split(maxsplit=1)[1].strip()
        elif line.startswith("f ") and group and group.startswith("joint-"):
            joints.setdefault(group, []).extend(int(x.split("/")[0]) - 1 for x in line.split()[1:])
        elif line.startswith("f ") and group == "body":
            items = [x.split("/") for x in line.split()[1:]]
            idx = [int(i[0]) - 1 for i in items]
            tix = [int(i[1]) - 1 if len(i) > 1 and i[1] else -1 for i in items]
            for k in range(1, len(idx) - 1):
                faces.append([idx[0], idx[k], idx[k + 1]])
                fuvs.append([tix[0], tix[k], tix[k + 1]])
    verts, faces = np.array(verts), np.array(faces)
    used = np.unique(faces)
    remap = -np.ones(len(verts), np.int64)
    remap[used] = np.arange(len(used))
    joints = {k: np.unique(v) for k, v in joints.items()}
    return _mh_to_zup(verts), remap[faces], used, joints


def load_target(rel: str, n: int) -> np.ndarray:
    """Dense (n_all, 3) offset in pipeline space (all MakeHuman vertices, helpers included)."""
    d = np.zeros((n, 3))
    with gzip.open(MPFB / "targets" / rel, "rt") as fh:
        for line in fh:
            p = line.split()
            if len(p) == 4 and not line.startswith("#"):
                d[int(p[0])] = [float(p[1]), float(p[2]), float(p[3])]
    return _mh_to_zup(d)


def _split(val: float):
    hi = max(0.0, val * 2 - 1)
    lo = max(0.0, 1 - val * 2)
    return {"min": lo, "average": 1 - hi - lo, "max": hi}


class BodyModel:
    def __init__(self):
        self.all, self.f, self.body_index, self.joints = load_base()
        n = len(self.all)
        self.base = self.all[self.body_index]
        self.ethnic = [load_target(f"macrodetails/{e}-male-young.target.gz", n) for e in ("african", "asian", "caucasian")]
        self.universal = {(m, w): load_target(f"macrodetails/universal-male-young-{m}-{w}.target.gz", n)
                          for m in MUSCLE for w in WEIGHT}
        self.height = {(m, w, h): load_target(f"macrodetails/height/male-young-{m}-{w}-{h}.target.gz", n)
                       for m in MUSCLE for w in WEIGHT for h in ("minheight", "maxheight")}
        self.measure = {k: (load_target(f"{s}-decr.target.gz", n), load_target(f"{s}-incr.target.gz", n))
                        for k, s in MEASURE_TARGETS.items()}

    def macro(self, muscle: float = 0.5, weight: float = 0.5, height: float = 0.5, full: bool = False) -> np.ndarray:
        v = self.all + sum(self.ethnic) / 3.0
        ms, ws, hs = _split(muscle), _split(weight), _split(height)
        for (m, w), d in self.universal.items():
            v = v + ms[m.replace("muscle", "")] * ws[w.replace("weight", "")] * d
        for (m, w, h), d in self.height.items():
            hw = hs["min"] if h == "minheight" else hs["max"]
            v = v + ms[m.replace("muscle", "")] * ws[w.replace("weight", "")] * hw * d
        return v if full else v[self.body_index]

    def shape(self, macro: dict, measures: dict, full: bool = False) -> np.ndarray:
        """Body vertices (or all MakeHuman vertices, helpers included, with full=True)."""
        v = self.macro(**macro, full=True)
        for k, val in measures.items():
            dec, inc = self.measure[k]
            v = v + (inc * val if val > 0 else dec * -val)
        return v if full else v[self.body_index]

    def rig(self, v_all: np.ndarray):
        """MPFB 'game engine' rig on a shaped body: bone names, heads, tails (from joint-cube centres) and a dense
        (n_body, n_bones) skin-weight matrix (rows sum to 1)."""
        import json
        if not hasattr(self, "_rig"):
            rig = json.loads((MPFB / "rigs" / "standard" / "rig.game_engine.json").read_text())
            wts = json.loads((MPFB / "rigs" / "standard" / "weights.game_engine.json").read_text())["weights"]
            names_ = sorted(rig)
            remap = -np.ones(len(v_all), np.int64)
            remap[self.body_index] = np.arange(len(self.body_index))
            W_ = np.zeros((len(self.body_index), len(names_)), np.float32)
            for j, n in enumerate(names_):
                for i, w in wts.get(n, []):
                    if remap[i] >= 0:
                        W_[remap[i], j] += w
            W_ /= np.maximum(W_.sum(axis=1, keepdims=True), 1e-9)
            self._rig = (rig, names_, W_)
        rig, names, W = self._rig
        cen = {k: v_all[idx].mean(axis=0) for k, idx in self.joints.items()}

        def end(spec):
            if spec.get("strategy") == "CUBE" and spec.get("cube_name") in cen:
                return cen[spec["cube_name"]]
            p = np.asarray(spec["default_position"], float)         # MakeHuman space (Z up already, metres)
            return p
        heads = np.array([end(rig[n]["head"]) for n in names])
        tails = np.array([end(rig[n]["tail"]) for n in names])
        return names, heads, tails, W.copy()
