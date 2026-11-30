"""Tight-fit stress test for the solver: grade the real pattern past the smallest size to a hypothetical size with
negative ease (chest smaller than the body, sleeve smaller than the arm) and simulate it. Answers "do tight fits make
Blender's collisions fail?" on a well-formed garment, separately from the shortcut's odd geometry.

    .venv/bin/python fitsim/stress.py [--chest 86]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, load_input, write_json, rel   # noqa: E402
import garment as G                                                  # noqa: E402
from grade import grade                                              # noqa: E402

PY = sys.executable


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--chest", type=float, default=86.0)
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "stress")
    a = ap.parse_args(argv)
    chart, _ = load_input("size_chart.json", a.inputs)
    sizes = list(chart["sizes"])
    s0, s1 = chart["sizes"][sizes[0]], chart["sizes"][sizes[1]]
    t = (a.chest - s0["chestCm"]) / (s1["chestCm"] - s0["chestCm"])     # extrapolate the chart's own steps
    row = {k: s0[k] + t * (s1[k] - s0[k]) for k in ("chestCm", "lengthCm", "shoulderCm", "sleeveCm")}
    name = f"TIGHT{int(a.chest)}"
    my = chart["mySize"]
    base_doc = json.loads((OUT / "garment" / f"garment_{my}.json").read_text())
    base = {"panels": base_doc["pattern"]["panels"], "seams": base_doc["pattern"]["seams"],
            "free_edges": base_doc["pattern"]["free_edges"], "size": my}
    pat = grade(base, chart["sizes"][my], row, name)
    G.build(name, base_doc["mesh"]["h_cm"], a.inputs, a.out, pattern=pat, chart_row=row,
            extra_prov={"stress_test": {"hypothetical_size": row, "note": "extrapolated past the smallest size"}})
    sim = a.out / "sim" / name
    subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(a.out / f"garment_{name}.json"),
                    "--out", str(sim)], check=True)
    from analyze import analyze
    r = analyze(sim, a.out / f"garment_{name}.json")
    body = json.loads((OUT / "body" / "body_report.json").read_text())
    chest_body = next(x["achieved_cm"] for x in body["rows"] if x["measurement"] == "chestCm")
    rep = {"stage": "stress", "size": name, "chart_row": row, "body_chest_cm": chest_body,
           "negative_ease_cm": row["chestCm"] - chest_body, "penetration": r["penetration"],
           "chest_course_strain_pct": r["chest"]["course_strain_mean"] * 100, "strain": r["strain"], "hem": r["hem"],
           "collision_failure": r["penetration"]["vertices_inside_body"] > 0}
    write_json(a.out / "stress.json", rep)
    print(json.dumps(rep, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
