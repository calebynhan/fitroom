"""A garment you own, measured flat with a tape: draft its pattern, then simulate it on your body.

    .venv/bin/python fitsim/measured.py inputs/garments/snowpeak_S.json [--pose 12] [--no-sim]

The garment file gives flat measurements (chest across x 2, length from the back neck seam, shoulder seam to seam,
sleeve from the shoulder seam) and, when you have them, extra ones that replace drafting conventions:
  bicepFlatCm (sleeve width at the underarm), sleeveOpeningFlatCm, hemFlatCm, neckWidthCm (neck seam to neck seam),
  frontNeckDropCm (HPS line down to the front neck seam), backNeckDropCm, armholeFlatCm (straight from the end of
  the shoulder seam down to the armpit seam point, laid flat).
Anything not given comes from the drafting conventions in pattern.draft_rules (reported as such).
Writes fitsim/out/garment/garment_<id>.json (+ mesh, panels image) and fitsim/out/sim/<id>[_pose<deg>]/.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P                                          # noqa: E402
from common import OUT, ROOT, INPUTS, write_json, rel        # noqa: E402
import garment as G                                          # noqa: E402

PY = sys.executable
EXTRA = {"bicepFlatCm": ("bicep", 2.0), "sleeveOpeningFlatCm": ("cuff_flat", 1.0), "hemFlatCm": ("hem_half", 0.5),
         "neckWidthCm": ("neck_half_width", 0.5), "frontNeckDropCm": ("front_neck_drop", 1.0),
         "backNeckDropCm": ("back_neck_drop", 1.0)}


def chart_row(g: dict) -> dict:
    m = g["measuredFlat"]
    return {"chestCm": 2 * m["chestCm"], "lengthCm": m["lengthCm"], "shoulderCm": m["shoulderCm"],
            "sleeveCm": m["shoulderCm"] / 2 + m["sleeveFromShoulderSeamCm"]}


def rules(g: dict, row: dict) -> tuple[dict, list[str], list[str]]:
    r = {}
    m = g["measuredFlat"]
    for k, (rule, mult) in EXTRA.items():
        if m.get(k) is not None:
            r[rule] = m[k] * mult
    if "cuff_flat" in r:
        bicep = r.get("bicep", P.draft_rules(row)["bicep"])
        r["cuff_taper"] = max(0.0, (bicep - 2 * r.pop("cuff_flat")) / 2)
    if "neck_half_width" in r:      # keep the shoulder measuring the chart value with the measured neck width
        nw, S = r["neck_half_width"], row["shoulderCm"]
        r["shoulder_half"] = nw + math.sqrt(max((S / 2 - nw) ** 2 - 4.0 ** 2, 1.0))
    if m.get("armholeFlatCm") is not None:   # straight armhole -> depth below the HPS line
        d0 = P.draft_rules(row)
        W, Ws = row["chestCm"] / 4, r.get("shoulder_half", d0["shoulder_half"])
        r["armhole_depth"] = d0["shoulder_drop"] + math.sqrt(max(m["armholeFlatCm"] ** 2 - (W - Ws) ** 2, 1.0))
    measured = sorted(["chestCm", "lengthCm", "shoulderCm", "sleeveCm"] +
                      [k for k in list(EXTRA) + ["armholeFlatCm"] if m.get(k) is not None])
    assumed = sorted(set(P.draft_rules(row)) - set(r) - {"half_chest", "length_cb", "sleeve_from_sp"})
    return r, measured, assumed


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("garment", type=Path)
    ap.add_argument("--pose", type=float, default=None,
                    help="arms from vertical, degrees (default: simulate.py's natural stance; -1 = A-pose)")
    ap.add_argument("--h", type=float, default=1.2)
    ap.add_argument("--no-sim", action="store_true")
    a = ap.parse_args(argv)
    g = json.loads(a.garment.read_text())
    gid = a.garment.stem.lower()
    row = chart_row(g)
    r, measured, assumed = rules(g, row)
    pat = P.draft_tee(row, gid, r)
    doc = G.build(gid, a.h, INPUTS, OUT / "garment", pattern=pat, chart_row=row,
                  extra_prov={"panels": {"file": rel(a.garment), "placeholder": False,
                                         "method": "drafted from the owner's flat measurements",
                                         "measured": measured, "drafting_conventions_used_for": assumed}})
    if g.get("colorHex"):
        doc["material"]["baseColorHex"] = g["colorHex"]
        write_json(OUT / "garment" / f"garment_{gid}.json", doc)
    for k, v in doc["checks"]["pattern_vs_size_chart"].items():
        print(f"  {k:<11} measured {v['chart']:6.1f}  pattern {v['pattern']:6.2f}")
    print("  drafting conventions still used for:", ", ".join(assumed))
    if a.no_sim:
        return 0
    tag = gid + ("" if a.pose is None else ("_apose" if a.pose < 0 else f"_pose{int(a.pose)}"))
    sim = OUT / "sim" / tag
    params = {} if a.pose is None else {"pose": None if a.pose < 0 else {"arm_from_vertical_deg": a.pose}}
    subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(OUT / "garment" / f"garment_{gid}.json"),
                    "--out", str(sim), "--params", json.dumps(params)], check=True)
    from analyze import analyze
    res = analyze(sim, OUT / "garment" / f"garment_{gid}.json")
    print(json.dumps({k: res[k] for k in ("hem", "chest", "penetration")}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
