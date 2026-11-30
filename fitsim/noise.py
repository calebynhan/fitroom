"""How much of a fit result is numerical noise? Re-simulate the same garment on the same body with every body vertex
moved by N(0, 10 micrometres) (simulate.py noise_seed: physically nothing), and report each metric's spread.

    .venv/bin/python fitsim/noise.py [--garment fitsim/out/garment/garment_snowpeak_s.json] [--seeds 1,2,3,4] [--jobs 4]

Why: a change that cannot touch the shirt (the forearms bent 15 deg, never closer than 12 mm to the cloth) moved the
Snow Peak S's chest strain from 1.36 % to 0.66 % and its side at the waist by 1.9 cm, while the hem moved 0.6 mm.
Loose fabric has many nearly equal ways to fold, and the solver's arithmetic decides which one it settles in, just as a
real shirt settles a little differently each time it is put on. A difference between two runs means something only
when it is larger than this spread. Members: the baseline run (fitsim/out/sim/<id>) plus one run per seed.
Writes fitsim/out/noise/<id>/noise.json; existing seed runs are reused.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, rel, write_json   # noqa: E402

PY = sys.executable


def run(garment: Path, seed: int, base: dict, out: Path) -> Path:
    d = out / f"seed{seed}"
    if not (d / "analysis.json").exists():
        params = json.dumps(dict(base, noise_seed=seed, retries=0))     # the raw outcome, no clean-run retry
        subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(garment), "--out", str(d),
                        "--params", params], check=True, capture_output=True)
        subprocess.run([PY, str(ROOT / "fitsim/analyze.py"), "--sim", str(d), "--garment", str(garment),
                        "--no-images"], check=True, capture_output=True)
    return d


def metrics(sim_dir: Path) -> dict:
    a = json.loads((sim_dir / "analysis.json").read_text())
    v = np.load(sim_dir / "draped.npz")["v"]
    m = {"hem_m": a["hem"]["mean_m"], "hem_vs_crotch_cm": -a["hem"]["below_crotch_cm"],
         "chest_strain_pct": 100 * a["chest"]["course_strain_mean"],
         "chest_ease_cm": a["girths"]["chest"]["ease_cm"], "waist_ease_cm": a["girths"]["waist"]["ease_cm"],
         "hips_ease_cm": a["girths"]["hips"]["ease_cm"], "strain_p99_pct": 100 * a["strain"]["max_p99"],
         "inside_body": a["penetration"]["vertices_inside_body"]}
    for z in (1.10, 1.00, 0.90):                       # half-widths of the torso part at three heights
        band = v[np.abs(v[:, 2] - z) < 0.01]
        band = band[np.abs(band[:, 0]) < 0.26]
        m[f"half_width_r_{z:.2f}_cm"] = -100 * band[:, 0].min()
        m[f"half_width_l_{z:.2f}_cm"] = 100 * band[:, 0].max()
    return m


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--garment", type=Path, default=OUT / "garment" / "garment_snowpeak_s.json")
    ap.add_argument("--seeds", default="1,2,3,4")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--params", default="{}", help="base simulate.py params (the baseline run's)")
    a = ap.parse_args(argv)
    gid = a.garment.stem.replace("garment_", "")
    out = OUT / "noise" / gid
    out.mkdir(parents=True, exist_ok=True)
    seeds = [int(s) for s in a.seeds.split(",") if s]
    base = json.loads(a.params)
    with ThreadPoolExecutor(a.jobs) as ex:
        list(ex.map(lambda s: run(a.garment, s, base, out), seeds))
    members = {"baseline": OUT / "sim" / gid}
    members.update({d.name: d for d in sorted(out.glob("seed*")) if (d / "analysis.json").exists()})
    rows = {k: metrics(d) for k, d in members.items()}
    keys = list(next(iter(rows.values())).keys())
    summary = {}
    for k in keys:
        vals = np.array([rows[m][k] for m in rows], float)
        summary[k] = {"mean": float(vals.mean()), "sd": float(vals.std(ddof=1)) if len(vals) > 1 else None,
                      "min": float(vals.min()), "max": float(vals.max()), "range": float(vals.max() - vals.min())}
    doc = {"stage": "noise", "garment": rel(a.garment), "base_params": base, "members": {k: rel(d) for k, d in members.items()},
           "perturbation": "every body vertex moved by N(0, 10 micrometres), seeded (simulate.py noise_seed)",
           "values": rows, "summary": summary,
           "note": "A difference between two single runs is meaningful only when clearly larger than sd here."}
    write_json(out / "noise.json", doc)
    print(f"  {len(rows)} runs ({', '.join(rows)})")
    for k in keys:
        s = summary[k]
        print(f"  {k:<22} mean {s['mean']:8.3f}  sd {s['sd'] if s['sd'] is None else round(s['sd'], 3)}  "
              f"range {s['range']:.3f}")
    print(f"  -> {rel(out / 'noise.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
