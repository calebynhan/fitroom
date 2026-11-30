"""Stage 5: checks. (1) Determinism: rebuild body and garment into a scratch folder and compare with the originals;
compare two independent simulation runs of the same size bitwise. (2) Physics sanity: the smallest size must show
higher chest strain and a higher hem than your size. Also tabulates every simulated size.

    .venv/bin/python fitsim/check.py [--run2 fitsim/out/sim/S_run2]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, load_input, write_json, array_hash, rel   # noqa: E402

PY = sys.executable


def same(a: np.ndarray, b: np.ndarray) -> dict:
    return {"identical": bool(a.shape == b.shape and np.array_equal(a, b)),
            "max_abs_diff": float(np.abs(a - b).max()) if a.shape == b.shape else None,
            "sha256_a": array_hash(a), "sha256_b": array_hash(b)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--run2", type=Path, default=None)
    ap.add_argument("--skip-rebuild", action="store_true")
    a = ap.parse_args(argv)
    chart, _ = load_input("size_chart.json", a.inputs)
    my = chart["mySize"]
    sizes = list(chart["sizes"])
    smallest = sizes[0]
    res = {"stage": "check", "my_size": my, "smallest_size": smallest, "determinism": {}, "physics": {}}

    if not a.skip_rebuild:
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            subprocess.run([PY, str(ROOT / "fitsim/body.py"), "--out", str(t / "body"), "--inputs", str(a.inputs)],
                           check=True, capture_output=True)
            b1, b2 = np.load(OUT / "body/body.npz"), np.load(t / "body/body.npz")
            res["determinism"]["body"] = same(b1["v"], b2["v"])
            subprocess.run([PY, str(ROOT / "fitsim/garment.py"), "--out", str(t / "garment"), "--inputs", str(a.inputs)],
                           check=True, capture_output=True)
            g1 = np.load(OUT / f"garment/garment_{my}_mesh.npz")
            g2 = np.load(t / f"garment/garment_{my}_mesh.npz")
            res["determinism"]["garment_mesh"] = same(g1["rest_cm"], g2["rest_cm"])
    run2 = a.run2 or OUT / "sim" / f"{my}_run2"
    if (run2 / "sim.npz").exists():
        s1, s2 = np.load(OUT / "sim" / my / "sim.npz"), np.load(run2 / "sim.npz")
        res["determinism"]["simulation"] = same(s1["final"], s2["final"])
        res["determinism"]["simulation"]["all_snapshots_identical"] = bool(np.array_equal(s1["snaps"], s2["snaps"]))
        res["determinism"]["simulation"]["runs"] = [rel(OUT / "sim" / my), rel(run2)]
    else:
        res["determinism"]["simulation"] = {"identical": None, "note": f"no second run at {rel(run2)}"}

    table = {}
    for s in sizes:
        f = OUT / "sim" / s / "analysis.json"
        if f.exists():
            r = json.loads(f.read_text())
            table[s] = {"hem_mean_m": r["hem"]["mean_m"], "hem_below_crotch_cm": r["hem"]["below_crotch_cm"],
                        "chest_course_strain_pct": r["chest"]["course_strain_mean"] * 100,
                        "chest_max_strain_pct": r["chest"]["max_principal_strain_mean"] * 100,
                        "chest_ease_cm": r["girths"].get("chest", {}).get("ease_cm"),
                        "strain_max_p99_pct": r["strain"]["max_p99"] * 100,
                        "penetrating_vertices": r["penetration"]["vertices_inside_body"]}
    res["sizes"] = table
    if smallest in table and my in table:
        sm, me = table[smallest], table[my]
        res["physics"] = {
            "smallest_higher_chest_strain": {"pass": sm["chest_course_strain_pct"] > me["chest_course_strain_pct"],
                                             smallest: sm["chest_course_strain_pct"], my: me["chest_course_strain_pct"],
                                             "units": "% course strain, chest band"},
            "smallest_higher_hem": {"pass": sm["hem_mean_m"] > me["hem_mean_m"], smallest: sm["hem_mean_m"],
                                    my: me["hem_mean_m"], "difference_cm": (sm["hem_mean_m"] - me["hem_mean_m"]) * 100},
        }
    det_ok = all(v.get("identical") for v in res["determinism"].values())
    phys_ok = bool(res["physics"]) and all(v["pass"] for v in res["physics"].values())
    res["pass"] = bool(det_ok and phys_ok)
    write_json(OUT / "check" / "check.json", res)
    print(json.dumps({"determinism": {k: v.get("identical") for k, v in res["determinism"].items()},
                      "physics": res["physics"]}, indent=1))
    for s, r in table.items():
        print(f"  {s:<4} hem {r['hem_mean_m']:.3f} m  chest strain {r['chest_course_strain_pct']:+5.2f} %  "
              f"ease {r['chest_ease_cm'] if r['chest_ease_cm'] is None else round(r['chest_ease_cm'], 1)} cm  "
              f"p99 {r['strain_max_p99_pct']:.0f} %  inside {r['penetrating_vertices']}")
    print("PASS" if res["pass"] else "FAIL", "->", rel(OUT / "check" / "check.json"))
    return 0 if res["pass"] else 2


if __name__ == "__main__":
    sys.exit(main())
