"""Stage 1: body.json -> body.glb. MakeHuman / MPFB2 body (CC0) whose tape measurements match the inputs.

    .venv/bin/python fitsim/body.py [--inputs inputs] [--out fitsim/out/body]

Shape parameters (all MakeHuman's own targets): the height macro (proportions of a person that tall), the weight
macro, and measure targets for bust, waist, hips, upper-leg height (inseam) and, when body.json gives them, neck,
upper arm and thigh. Least squares on (measured on the mesh - target) in cm plus a small penalty on every target
weight, so the body stays a plausible MakeHuman shape; the mesh is then scaled uniformly to the exact height.
Deterministic: fixed start, no randomness (scipy least_squares, trust-region, finite differences).
Pass: every circumference within 1 cm. Writes body.glb, body.npz (for later stages), body_report.json, body.png.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, INPUTS, load_input, write_glb, write_json, array_hash, rel   # noqa: E402
from measure import Mesh, measure                                                      # noqa: E402
from mh_model import BodyModel                                                         # noqa: E402
import raster                                                                          # noqa: E402

CIRCS = {"chestCm": "bust", "waistCm": "waist", "hipsCm": "hips", "neckCm": "neck", "upperArmCm": "upperarm",
         "thighCm": "thigh"}
LENGTHS = {"inseamCm": "upperleg", "shoulderBreadthCm": "shoulder"}
WANT = {"chestCm": "chest", "waistCm": "waist", "hipsCm": "hips", "neckCm": "neck", "upperArmCm": "upperArm",
        "thighCm": "thigh", "inseamCm": "inseam", "shoulderBreadthCm": "shoulderBreadth"}
EXTRA_FREE = {"shoulderBreadthCm": ["torsowidth"]}   # extra targets freed when a measurement is given
REG_MEASURE = 0.6    # cm of residual per unit of measure-target weight
REG_MACRO = 2.0      # cm per unit of the weight macro away from average
TOL_CM = 1.0


def build(bm: BodyModel, h: float, x: np.ndarray, keys: list[str], height_m: float, full: bool = False):
    va = bm.shape({"muscle": 0.5, "weight": float(x[0]), "height": h}, {k: float(val) for k, val in zip(keys, x[1:])},
                  full=True)
    v = va[bm.body_index]
    zmin = v[:, 2].min()
    s = height_m / (v[:, 2].max() - zmin)
    va = (va - [0.0, 0.0, zmin]) * s
    return va if full else va[bm.body_index]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "body")
    a = ap.parse_args(argv)
    body, prov = load_input("body.json", a.inputs)
    targets = {k: float(body[k]) for k in list(CIRCS) + list(LENGTHS) if body.get(k) is not None}
    height_m = float(body["heightCm"]) / 100.0
    print(f"body.json from {prov['file']}{' (PLACEHOLDER)' if prov['placeholder'] else ''}: {targets}, "
          f"height {body['heightCm']} cm")

    bm = BodyModel()
    mesh = Mesh(bm.f, len(bm.base))
    want = tuple(WANT[k] for k in targets)

    # 1) height macro: MakeHuman's proportions for someone this tall (unscaled height == target)
    lo, hi = 0.0, 1.0
    for _ in range(30):
        mid = 0.5 * (lo + hi)
        v = bm.macro(height=mid)
        lo, hi = (mid, hi) if (v[:, 2].max() - v[:, 2].min()) < height_m else (lo, mid)
    h = 0.5 * (lo + hi)

    keys = [CIRCS.get(k) or LENGTHS[k] for k in targets]
    keys += [e for k in targets for e in EXTRA_FREE.get(k, []) if e not in keys]
    tkeys = list(targets)
    tvals = np.array([targets[k] for k in tkeys])
    evals = {"n": 0}

    def measure_all(v_all, want_):
        v_ = v_all[bm.body_index]
        m = measure(v_, mesh, tuple(w for w in want_ if w != "shoulderBreadth"))
        if "shoulderBreadth" in want_:
            from measure import shoulder_breadth, landmarks
            from pose import pose_body
            names, heads, tails, W = bm.rig(v_all)
            rig = {"v": v_, "bone_names": np.array(names), "bone_heads": heads, "bone_tails": tails, "skin_weights": W}
            from simulate import DEFAULTS as SIM
            vp, _ = pose_body(rig, SIM["pose"] or {})
            m["shoulderBreadthCm"] = shoulder_breadth(vp, heads, list(names), landmarks(v_, mesh)["armpit"]) * 100
        return m

    def residual(x):
        evals["n"] += 1
        m = measure_all(build(bm, h, x, keys, height_m, full=True), want)
        r = np.array([m[k] for k in tkeys]) - tvals
        r = np.where(np.isfinite(r), r, 50.0)
        return np.concatenate([r, REG_MACRO * np.array([x[0] - 0.5]), REG_MEASURE * x[1:]])

    x0 = np.concatenate([[0.5], np.zeros(len(keys))])
    lb = np.concatenate([[0.0], -np.ones(len(keys))])
    ub = np.concatenate([[1.0], np.ones(len(keys))])
    sol = least_squares(residual, x0, bounds=(lb, ub), diff_step=0.02, x_scale=0.2, xtol=1e-8, ftol=1e-10,
                        max_nfev=200, method="trf")
    # 2) with the shape found, drop the penalty on whichever residuals are still > 0.3 cm (penalty bias)
    x = sol.x
    final = measure_all(build(bm, h, x, keys, height_m, full=True),
                        want + ("chest", "waist", "hips", "inseam", "neck", "thigh", "upperArm"))
    if max(abs(final[k] - targets[k]) for k in tkeys) > 0.3:
        global REG_MEASURE, REG_MACRO
        REG_MEASURE, REG_MACRO = 0.1, 0.3
        sol = least_squares(residual, x, bounds=(lb, ub), diff_step=0.01, x_scale=0.2, xtol=1e-9, ftol=1e-12,
                            max_nfev=200, method="trf")
        x = sol.x
    v_all = build(bm, h, x, keys, height_m, full=True)
    v = v_all[bm.body_index]
    final = measure_all(v_all, ("chest", "waist", "hips", "inseam", "neck", "thigh", "upperArm", "shoulderBreadth"))
    bone_names, heads, tails, weights = bm.rig(v_all)

    rows, ok = [], True
    for k in tkeys:
        err = final[k] - targets[k]
        circ = k in CIRCS
        passed = abs(err) <= TOL_CM if circ else None
        ok &= passed is not False
        rows.append({"measurement": k, "target_cm": targets[k], "achieved_cm": final[k], "error_cm": err,
                     "kind": "circumference" if circ else "length", "pass": passed})
    rows.append({"measurement": "heightCm", "target_cm": body["heightCm"], "achieved_cm": final["heightCm"],
                 "error_cm": final["heightCm"] - body["heightCm"], "kind": "length", "pass": None})
    vol = float(np.sum(np.einsum("ij,ij->i", v[bm.f[:, 0]], np.cross(v[bm.f[:, 1]], v[bm.f[:, 2]]))) / 6.0)

    a.out.mkdir(parents=True, exist_ok=True)
    np.savez(a.out / "body.npz", v=v, f=bm.f, landmarks_m=np.array([final["_landmarks_m"][k] for k in
             ("crotch", "armpit", "chest", "waist", "hips")]), landmark_names=np.array(
             ["crotch", "armpit", "chest", "waist", "hips"]), bone_names=np.array(bone_names), bone_heads=heads,
             bone_tails=tails, skin_weights=weights)
    write_glb(a.out / "body.glb", [{"name": "body", "v": v, "f": bm.f, "base_color": (0.78, 0.62, 0.52, 1.0)}])
    report = {
        "stage": "body", "pass": bool(ok), "criterion": f"every circumference within {TOL_CM} cm of body.json",
        "inputs": {"body.json": dict(prov, field_sources=body.get("_fieldSources"))},
        "rows": rows,
        "measurement_definitions": "fitsim/measure.py docstring (ISO 8559-1 levels found on the mesh)",
        "parameters": {"height_macro": h, "muscle_macro": 0.5, "weight_macro": float(x[0]),
                       **{f"measure:{k}": float(val) for k, val in zip(keys, x[1:])}},
        "landmarks_m_above_floor": final["_landmarks_m"],
        "measured_on_mesh_not_fitted": {k: final[k] for k in ("neckCm", "thighCm", "upperArmCm", "shoulderBreadthCm")
                                        if k not in targets and k in final},
        "not_fitted": {"weightKg": body.get("weightKg"),
                       "mesh_volume_l": vol * 1000, "implied_mass_kg_at_1.01kg_per_l": vol * 1010,
                       "note": "Weight is not a fit target (MakeHuman's weight macro is not calibrated in kg); the "
                               "mesh volume is reported as a sanity check only (eye sockets left open)."},
        "optimizer": {"evaluations": evals["n"], "status": int(sol.status), "message": sol.message},
        "mesh": {"vertices": int(len(v)), "triangles": int(len(bm.f)), "sha256": array_hash(v.astype(np.float32),
                                                                                            bm.f.astype(np.int32))},
        "outputs": [rel(a.out / n) for n in ("body.glb", "body.npz", "body_report.json", "body.png", "body_pose.png")],
    }
    write_json(a.out / "body_report.json", report)
    preview(v, bm.f, final["_landmarks_m"], a.out / "body.png")
    from pose import pose_body
    from simulate import DEFAULTS as SIM
    rig = {"v": v, "bone_names": np.array(bone_names), "bone_heads": heads, "bone_tails": tails, "skin_weights": weights,
           "f": bm.f, "landmark_names": np.array(list(final["_landmarks_m"])),
           "landmarks_m": np.array(list(final["_landmarks_m"].values()))}
    preview(pose_body(rig, SIM["pose"] or {})[0], bm.f, final["_landmarks_m"], a.out / "body_pose.png")
    for r in rows:
        tag = "" if r["pass"] is None else ("PASS" if r["pass"] else "FAIL")
        print(f"  {r['measurement']:<11} target {r['target_cm']:7.2f}  achieved {r['achieved_cm']:7.2f}  "
              f"error {r['error_cm']:+6.2f} cm {tag}")
    print(("PASS" if ok else "FAIL"), "->", rel(a.out / "body_report.json"))
    return 0 if ok else 2


def preview(v, f, lm, path):
    from PIL import Image, ImageDraw
    H = 900
    imgs = []
    for pos in ([0, -6, 0.9], [6, 0, 0.9]):
        cam = {"position": pos, "target": [0, 0, 0.9], "focal_mm_35": None, "ortho_height_m": 2.0,
               "width": 520, "height": H}
        rgb, _, _ = raster.render([{"v": v, "f": f, "color": (0.78, 0.62, 0.52)}], cam)
        im = Image.fromarray(rgb)
        d = ImageDraw.Draw(im)
        for k in ("chest", "waist", "hips", "crotch"):
            y = H / 2 - (lm[k] - 0.9) * H / 2.0
            d.line([(0, y), (520, y)], fill=(17, 17, 17), width=1)
            d.text((6, y - 12), k, fill=(17, 17, 17))
        imgs.append(im)
    out = Image.new("RGB", (1040, H), "white")
    out.paste(imgs[0], (0, 0)); out.paste(imgs[1], (520, 0))
    out.save(path)


if __name__ == "__main__":
    sys.exit(main())
