"""Stage 7: tune the fabric parameters to maximise silhouette overlap on your size, then report the metrics on a size
not used for tuning. Pass: |hem error| <= 2 cm on the held-out size (mean of front and back views).

    .venv/bin/python fitsim/tune.py --size S --heldout M [--photos inputs/photos] [--iters 4] [--jobs 4]
    .venv/bin/python fitsim/tune.py --selftest     # pseudo-photos from a simulation with a known, perturbed fabric

Search: deterministic pattern search over x = log2 multipliers of the calibrated stretch stiffness (tension,
compression, shear together) and bending stiffness. Each round simulates x +- step on each axis in parallel; the best
mean IoU (all views of your size) is taken if it beats the current point, else the step halves. Every candidate is a
full simulation with the same schedule as stage 3, cached by its parameters.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, write_json, rel     # noqa: E402

PY = sys.executable
AXES = ("stretch", "bending")
HEM_TOL_CM = 2.0


def solver_params(garment: dict, x) -> dict:
    fs = garment["fabric"]["solver"]
    ms, mb = 2.0 ** x[0], 2.0 ** x[1]
    return {"tension": fs["tension"] * ms, "compression": fs["compression"] * ms, "shear": fs["shear"] * ms,
            "bending": fs["bending"] * mb}


def run_candidate(size: str, x, root: Path, log) -> Path:
    garment_path = OUT / "garment" / f"garment_{size}.json"
    garment = json.loads(garment_path.read_text())
    params = solver_params(garment, x)
    key = hashlib.sha256(json.dumps([size, [round(v, 9) for v in x]]).encode()).hexdigest()[:12]
    d = root / f"{size}_{key}"
    if not (d / "draped.npz").exists():
        d.mkdir(parents=True, exist_ok=True)
        r = subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(garment_path), "--out", str(d),
                            "--params", json.dumps(params)], capture_output=True, text=True)
        (d / "simulate.log").write_text(r.stdout + r.stderr)
        if r.returncode:
            raise RuntimeError(f"simulation failed for {size} x={x}: {r.stderr[-400:]}")
        from analyze import analyze
        analyze(d, garment_path, images=False)
        write_json(d / "candidate.json", {"size": size, "x_log2": list(x), "multipliers": [2 ** v for v in x],
                                         "solver": params})
    log(f"    {size} x={tuple(round(v, 3) for v in x)} -> {rel(d)}")
    return d


def score(size: str, sim_dir: Path, photos: Path) -> dict:
    from validate import validate
    return validate(size, sim_dir, photos, sim_dir / "validation")


def tune(size: str, heldout: str, photos: Path, out: Path, iters: int, jobs: int, log=print) -> dict:
    root = out / "candidates"
    x = np.zeros(len(AXES))
    step = 1.0
    cache = {}

    def evaluate(xs):
        with ThreadPoolExecutor(max_workers=jobs) as ex:
            dirs = list(ex.map(lambda v: run_candidate(size, v, root, log), xs))
        res = []
        for v, d in zip(xs, dirs):
            k = tuple(np.round(v, 9))
            if k not in cache:
                cache[k] = (score(size, d, photos), d)
            res.append(cache[k])
        return res
    (cur, cur_dir), = evaluate([x])
    traj = [{"x": x.tolist(), "mean_iou": cur["mean_iou"], "hem_error_cm": cur.get("hem_error_cm"), "accepted": True}]
    log(f"  start x={x.tolist()} IoU {cur['mean_iou']:.4f}")
    for it in range(iters):
        cands = []
        for i in range(len(AXES)):
            for sgn in (-1, 1):
                c = x.copy(); c[i] += sgn * step
                cands.append(c)
        results = evaluate(cands)
        best = max(range(len(cands)), key=lambda j: (results[j][0]["mean_iou"], -j))
        for c, (r, _) in zip(cands, results):
            traj.append({"x": c.tolist(), "mean_iou": r["mean_iou"], "hem_error_cm": r.get("hem_error_cm"),
                         "accepted": False, "round": it})
        if results[best][0]["mean_iou"] > cur["mean_iou"] + 1e-6:
            x, (cur, cur_dir) = cands[best], results[best]
            traj[-len(cands) + best]["accepted"] = True
            log(f"  round {it}: move to x={x.tolist()} IoU {cur['mean_iou']:.4f}")
        else:
            step /= 2
            log(f"  round {it}: no better neighbour; step -> {step}")
    hd = run_candidate(heldout, x, root, log)
    held = score(heldout, hd, photos)
    hem = held.get("hem_error_cm")
    garment = json.loads((OUT / "garment" / f"garment_{size}.json").read_text())
    return {"tuned_on": size, "heldout": heldout, "axes": list(AXES), "x_log2": x.tolist(),
            "multipliers": {a: 2 ** v for a, v in zip(AXES, x)}, "solver": solver_params(garment, x),
            "my_size": {"mean_iou": cur["mean_iou"], "hem_error_cm": cur.get("hem_error_cm"), "sim": rel(cur_dir),
                        "views": cur["views"]},
            "heldout_size": {"mean_iou": held.get("mean_iou"), "hem_error_cm": hem, "sim": rel(hd), "views": held["views"]},
            "pass": bool(hem is not None and abs(hem) <= HEM_TOL_CM), "criterion": f"|held-out hem error| <= {HEM_TOL_CM} cm",
            "trajectory": traj, "simulations_run": len({json.dumps(t['x']) for t in traj}) + 1}


def selftest(out: Path, iters: int, jobs: int) -> int:
    from validate import pseudo_photos
    chart = json.loads((Path(__file__).resolve().parent / "placeholders" / "size_chart.json").read_text())
    sizes = list(chart["sizes"])
    my = chart["mySize"]
    held = sizes[sizes.index(my) + 1]
    x_true = np.array([-1.0, 1.0])            # stretch x0.5, bending x2
    photos = out / "pseudo_photos"
    hex_c = json.loads((OUT / "garment" / f"garment_{my}.json").read_text())["material"]["baseColorHex"]
    print(f"truth: x = {x_true.tolist()} (stretch x{2 ** x_true[0]}, bending x{2 ** x_true[1]})")
    for s in (my, held):
        d = run_candidate(s, x_true, out / "truth", print)
        pseudo_photos(d, photos, s, hex_c, seed=7)
    r = tune(my, held, photos, out, iters, jobs)
    r.update(stage="tune_selftest", truth_x_log2=x_true.tolist(),
             what_this_tests="the tuning loop on pseudo-photos rendered from a simulation whose fabric is known "
                             "(stretch x0.5, bending x2). Circular by design: it checks the machinery and whether "
                             "silhouettes can identify the fabric, not that the simulation matches reality.")
    write_json(out / "tune_selftest.json", r)
    print(json.dumps({k: r[k] for k in ("x_log2", "multipliers", "pass")}, indent=1))
    print(f"my size IoU {r['my_size']['mean_iou']:.4f} hem err {r['my_size']['hem_error_cm']:+.2f} cm; held-out "
          f"{held} IoU {r['heldout_size']['mean_iou']:.4f} hem err {r['heldout_size']['hem_error_cm']:+.2f} cm")
    return 0 if r["pass"] else 2


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--size")
    ap.add_argument("--heldout")
    ap.add_argument("--photos", type=Path, default=INPUTS / "photos")
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--iters", type=int, default=4)
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest(a.out or OUT / "tune_selftest", a.iters, a.jobs)
    if not (a.photos / "camera.json").exists() or not (a.photos / a.size).exists() or not (a.photos / a.heldout).exists():
        print(f"MISSING: photos of size {a.size} and held-out size {a.heldout} in {rel(a.photos)} (+ camera.json). "
              "Step 7 cannot be evaluated without them.")
        return 3
    r = tune(a.size, a.heldout, a.photos, a.out or OUT / "tune", a.iters, a.jobs)
    write_json((a.out or OUT / "tune") / "tune_report.json", r)
    print(json.dumps({k: r[k] for k in ("multipliers", "pass")}, indent=1),
          f"held-out hem error {r['heldout_size']['hem_error_cm']}")
    return 0 if r["pass"] else 2


if __name__ == "__main__":
    sys.exit(main())
