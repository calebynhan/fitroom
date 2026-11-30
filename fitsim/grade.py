"""Stage 4: grade the base pattern (your size) to every size in size_chart.json, by applying the chart's differences
to the pattern's landmarks (industry grade rules), then write and mesh each size.

    .venv/bin/python fitsim/grade.py [--sizes XXS,S,M] [--h 1.2] [--inputs inputs] [--out fitsim/out/garment]

Works on traced or drafted patterns alike: it never redrafts. Grade rules, with dC, dL, dS, dSl the chart
differences in chest, length, shoulder and sleeve (cm) from the base size:
  front/back: hem corners x +-dC/4; underarm x +-dC/4, y +(dL - dC/8) (armhole depth grows dC/8);
              shoulder point and HPS y +dL; HPS x +-dC/48 (neck width); shoulder point x solved so the pattern's
              shoulder measures the chart value; the neck curve rides with the HPS.
  sleeve:     cuff and underarm x +-0.25 dC/2 (bicep, pattern.BICEP_GRADE); top y +(dSl - dS/2); cap height solved so the cap still
              matches the graded armhole with the base pattern's ease.
Curve points between two landmarks move by the arc-length interpolation of the landmarks' moves.
"""
from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P                                                         # noqa: E402
from common import OUT, INPUTS, load_input, write_json, rel                # noqa: E402
import garment as G                                                         # noqa: E402


def move_panel(panel: dict, moves: dict) -> dict:
    """moves: corner -> (dx, dy). Every outline point moves by the arc-length interpolation along its edge."""
    o = np.asarray(panel["outline"], float)
    n = len(o)
    new = o.copy()
    for e in panel["edges"]:
        i0, i1 = panel["corners"][e["from"]], panel["corners"][e["to"]]
        ids = list(range(i0, i1 + 1)) if i1 > i0 else list(range(i0, n)) + list(range(0, i1 + 1))
        pts = o[ids]
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
        t = (s / max(s[-1], 1e-12))[:, None]
        d0, d1 = np.asarray(moves.get(e["from"], (0, 0)), float), np.asarray(moves.get(e["to"], (0, 0)), float)
        new[ids] = pts + (1 - t) * d0 + t * d1
    out = copy.deepcopy(panel)
    out["outline"] = new.tolist()
    return out


def torso_moves(panel: dict, dC, dL, dS_x, dNW) -> dict:
    o = np.asarray(panel["outline"])
    mv = {}
    for c, i in panel["corners"].items():
        sx = 1.0 if o[i][0] > 0 else -1.0
        if c.startswith("hem"):
            mv[c] = (sx * dC / 4, 0.0)
        elif c.startswith("underarm"):
            mv[c] = (sx * dC / 4, dL - dC / 8)
        elif c.startswith("sp"):
            mv[c] = (sx * dS_x, dL)
        elif c.startswith("hps"):
            mv[c] = (sx * dNW, dL)
    return mv


def grade(base: dict, base_row: dict, row: dict, size: str) -> dict:
    dC = row["chestCm"] - base_row["chestCm"]
    dL = row["lengthCm"] - base_row["lengthCm"]
    dS = row["shoulderCm"] - base_row["shoulderCm"]
    dSl = row["sleeveCm"] - base_row["sleeveCm"]
    dNW = dC / 48
    pat = copy.deepcopy(base)
    pat["size"] = size

    def torso(dS_x):
        for name in ("front", "back"):
            bp = P.panel_by_name(base, name)
            idx = [i for i, p in enumerate(pat["panels"]) if p["name"] == name][0]
            pat["panels"][idx] = move_panel(bp, torso_moves(bp, dC, dL, dS_x, dNW))
    lo, hi = -15.0, 15.0                       # shoulder point x move so the shoulder measures the chart value
    for _ in range(50):
        mid = 0.5 * (lo + hi)
        torso(mid)
        lo, hi = (mid, hi) if P.measure_pattern(pat)["shoulderCm"] < row["shoulderCm"] else (lo, mid)
    torso(0.5 * (lo + hi))

    base_ease = {}
    for s in base["seams"]:
        if ".cap_" in s["a"]:
            base_ease[s["a"]] = P.polylen(P.edge_ref(base, s["a"])) - P.polylen(P.edge_ref(base, s["b"]))
    dBW = P.BICEP_GRADE * dC
    dTop = dSl - dS / 2
    for side in ("l", "r"):
        name = f"sleeve_{side}"
        bp = P.panel_by_name(base, name)
        idx = [i for i, p in enumerate(pat["panels"]) if p["name"] == name][0]
        caps = [s for s in base["seams"] if s["a"].startswith(name + ".cap_")]
        target = np.mean([P.polylen(P.edge_ref(pat, s["b"])) + base_ease[s["a"]] for s in caps])

        def sleeve(dCH):
            o = np.asarray(bp["outline"])
            mv = {}
            for c, i in bp["corners"].items():
                sx = 1.0 if o[i][0] > 0 else -1.0
                if c.startswith("cuff"):
                    mv[c] = (sx * dBW / 2, 0.0)
                elif c.startswith("underarm"):
                    mv[c] = (sx * dBW / 2, dTop - dCH)
                elif c == "top":
                    mv[c] = (0.0, dTop)
            pat["panels"][idx] = move_panel(bp, mv)
            return np.mean([P.polylen(P.edge_ref(pat, s["a"])) for s in caps])
        lo, hi = -10.0, 10.0                   # cap length rises with cap height
        for _ in range(50):
            mid = 0.5 * (lo + hi)
            lo, hi = (mid, hi) if sleeve(mid) < target else (lo, mid)
        sleeve(0.5 * (lo + hi))
    pat["grading"] = {"base_size": base["size"], "dChest": dC, "dLength": dL, "dShoulder": dS, "dSleeve": dSl}
    return pat


def nest_image(patterns: dict, path: Path) -> None:
    """All sizes' outlines on top of each other per panel (a grade nest)."""
    base = next(iter(patterns.values()))
    overlays = []
    shades = np.linspace(0.15, 0.75, len(patterns))
    for (size, pat), sh in zip(patterns.items(), shades):
        for p in pat["panels"]:
            overlays.append({"panel": p["name"], "points": p["outline"], "color": tuple(int(255 * sh) for _ in range(3))})
    P.draw(base, path, "grade nest: " + ", ".join(patterns) + " (dark = smallest)", overlays=overlays, px_per_cm=6)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "garment")
    ap.add_argument("--sizes", default="all")
    ap.add_argument("--h", type=float, default=1.2)
    a = ap.parse_args(argv)
    chart, chart_prov = load_input("size_chart.json", a.inputs)
    my = chart["mySize"]
    base_doc = json.loads((a.out / f"garment_{my}.json").read_text())
    base = {"panels": base_doc["pattern"]["panels"], "seams": base_doc["pattern"]["seams"],
            "free_edges": base_doc["pattern"]["free_edges"], "size": my}
    sizes = list(chart["sizes"]) if a.sizes == "all" else a.sizes.split(",")
    rows, pats = [], {}
    for size in sizes:
        if size == my:
            pats[size] = base
            continue
        pat = grade(base, chart["sizes"][my], chart["sizes"][size], size)
        pats[size] = pat
        doc = G.build(size, a.h, a.inputs, a.out, pattern=pat,
                      extra_prov={"grading": {"base": rel(a.out / f"garment_{my}.json"), **pat["grading"],
                                              "rules": "fitsim/grade.py docstring"}})
        for k, v in doc["checks"]["pattern_vs_size_chart"].items():
            rows.append({"size": size, "measurement": k, **v})
        seams = {s["a"] + "|" + s["b"]: s["diff_cm"] for s in doc["checks"]["seams"]}
        rows.append({"size": size, "measurement": "max seam length mismatch (cap ease excluded)",
                     "diff_cm": max(abs(d) for k, d in seams.items() if ".cap_" not in k)})
    nest_image({s: pats[s] for s in sizes}, a.out / "grade_nest.png")
    worst = max(abs(r["diff_cm"]) for r in rows) if rows else 0.0
    write_json(a.out / "grading_report.json", {"stage": "grade", "base_size": my, "sizes": sizes,
                                              "size_chart": chart_prov, "rows": rows,
                                              "worst_abs_diff_cm": worst})
    for r in rows:
        if "chart" in r:
            print(f"  {r['size']:<4} {r['measurement']:<11} chart {r['chart']:6.1f} pattern {r['pattern']:7.2f} ({r['diff_cm']:+.2f})")
    print(f"worst |pattern - chart| {worst:.2f} cm -> {rel(a.out / 'grading_report.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
