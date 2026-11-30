"""How much do errors in estimated body measurements move the fit? Rebuild the body with one measurement shifted,
re-simulate the same garment, and report the change in the fit metrics.

    .venv/bin/python fitsim/sensitivity.py [--garment fitsim/out/garment/garment_snowpeak_s.json] [--jobs 4]

Default shifts: chest +-3.2 cm (the residual SD of predicting chest from height and weight, the figure the app's sizing
honesty rules use) and inseam +-3 cm (at a fixed height, inseam sets torso length, so it moves where a hem lands on the
body). Baseline = the garment's run on the main body (fitsim/out/sim/<id>). Everything else is identical.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, load_input, write_json, rel   # noqa: E402

PY = sys.executable
SHIFTS = [("chestCm", -3.2), ("chestCm", 3.2), ("inseamCm", -3.0), ("inseamCm", 3.0)]


def run(garment: Path, key: str, delta: float, out: Path) -> dict:
    tag = f"{key.replace('Cm', '')}{'+' if delta > 0 else ''}{delta:g}"
    d = out / tag
    body_dir = d / "body"
    if not (d / "sim" / "analysis.json").exists():
        body, _ = load_input("body.json")
        body = dict(body, **{key: body[key] + delta})
        body["_fieldSources"] = {"note": f"sensitivity test: {key} shifted by {delta:+g} cm from inputs/body.json"}
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "body.json").write_text(json.dumps(body))
            subprocess.run([PY, str(ROOT / "fitsim/body.py"), "--inputs", tmp, "--out", str(body_dir)], check=True,
                           capture_output=True)
        subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(garment), "--body",
                        str(body_dir / "body.npz"), "--out", str(d / "sim")], check=True, capture_output=True)
        subprocess.run([PY, str(ROOT / "fitsim/analyze.py"), "--sim", str(d / "sim"), "--garment", str(garment),
                        "--body", str(body_dir / "body.npz")], check=True, capture_output=True)
    return {"tag": tag, "key": key, "delta_cm": delta, "analysis": json.loads((d / "sim" / "analysis.json").read_text()),
            "body_report": json.loads((body_dir / "body_report.json").read_text())}


def metrics(a: dict) -> dict:
    return {"hem_m": a["hem"]["mean_m"], "hem_vs_crotch_cm": -a["hem"]["below_crotch_cm"],
            "chest_strain_pct": a["chest"]["course_strain_mean"] * 100,
            "chest_ease_cm": a["girths"].get("chest", {}).get("ease_cm"),
            "inside_body": a["penetration"]["vertices_inside_body"]}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--garment", type=Path, default=OUT / "garment" / "garment_snowpeak_s.json")
    ap.add_argument("--out", type=Path, default=OUT / "sensitivity")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args(argv)
    g = json.loads(a.garment.read_text())
    base = json.loads((OUT / "sim" / g["size"] / "analysis.json").read_text())
    with ThreadPoolExecutor(a.jobs) as ex:
        res = list(ex.map(lambda s: run(a.garment, s[0], s[1], a.out), SHIFTS))
    b = metrics(base)
    rows = []
    for r in res:
        m = metrics(r["analysis"])
        rows.append({"shift": f"{r['key']} {r['delta_cm']:+g} cm", "metrics": m,
                     "change": {k: (m[k] - b[k]) if isinstance(m[k], (int, float)) and isinstance(b[k], (int, float))
                                else None for k in m},
                     "body_fit_pass": r["body_report"]["pass"]})
    rep = {"stage": "sensitivity", "garment": rel(a.garment), "baseline": b, "rows": rows,
           "note": "Each row changes one body measurement and nothing else; 'change' is that row minus the baseline."}
    a.out.mkdir(parents=True, exist_ok=True)
    write_json(a.out / "sensitivity.json", rep)
    for r in rows:
        c = r["change"]
        print(f"  {r['shift']:<18} hem {c['hem_m']*100:+.1f} cm, hem vs crotch {c['hem_vs_crotch_cm']:+.1f} cm, "
              f"chest strain {c['chest_strain_pct']:+.2f} pts, chest ease {c['chest_ease_cm']:+.1f} cm")
    return 0


if __name__ == "__main__":
    sys.exit(main())
