"""Print the numbers behind REPORT.md as markdown, straight from the stage outputs (no hand transcription)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT   # noqa: E402


def j(p):
    p = OUT / p
    return json.loads(p.read_text()) if p.exists() else None


def main() -> int:
    b = j("body/body_report.json")
    print("## 1 body", "PASS" if b["pass"] else "FAIL")
    print("| measurement | target cm | achieved cm | error cm |\n|---|---|---|---|")
    for r in b["rows"]:
        print(f"| {r['measurement']} | {r['target_cm']:.1f} | {r['achieved_cm']:.2f} | {r['error_cm']:+.2f} |")
    print("params", json.dumps(b["parameters"]), "| volume-implied mass", round(b["not_fitted"]["implied_mass_kg_at_1.01kg_per_l"], 1))
    c = j("calibration/calibration.json")
    t = c["tests"]
    print("\n## calibration", json.dumps(c["real_units"]))
    print("stretch", t["stretch_course"], "\nbending", {k: t["bending"][k] for k in ("target_chord_deg", "sim_chord_deg",
          "c_used_cm", "effective_c_cm", "c_error_pct", "elastica_check_lc2_deg")})
    print("friction", {k: t["friction_NOT_CALIBRATED"][k] for k in ("creep_mm_in_4s_at_10deg", "creep_mm_in_4s_at_mu_angle")})
    ts = j("trace_selftest/trace_selftest.json")
    print("\n## 2 tracer selftest", "PASS" if ts["pass"] else "FAIL")
    for r in ts["panels"]:
        print(f"| {r['panel']} | {r['scale_error_pct']:+.3f} % | {r['outline_mean_err_cm']:.3f} | {r['max_corner_err_cm']:.2f} |")
    for k, v in ts["garment_measurements"].items():
        print(f"  {k}: {v['error_cm']:+.2f} cm")
    g = j("garment/garment_S.json")
    print("garment S: mesh", g["mesh"], "mass g", round(g["fabric"]["garment_mass_g"], 1))
    print("\n## 3-5 sizes")
    print("| size | hem m | hem vs crotch cm | chest strain % | chest ease cm | strain p99 % | inside body | rest-shape err mean/max % | sim s |")
    print("|---|---|---|---|---|---|---|---|---|")
    for s in ("XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL"):
        a, sj = j(f"sim/{s}/analysis.json"), j(f"sim/{s}/sim.json")
        if a:
            pl = sj["placement"]
            print(f"| {s} | {a['hem']['mean_m']:.3f} | {-a['hem']['below_crotch_cm']:+.1f} | {a['chest']['course_strain_mean']*100:+.2f} | "
                  f"{a['girths'].get('chest', {}).get('ease_cm', float('nan')):.1f} | {a['strain']['max_p99']*100:.0f} | "
                  f"{a['penetration']['vertices_inside_body']} | {pl['rest_shape_length_error_mean_pct']:.3f}/{pl['rest_shape_length_error_max_pct']:.2f} | {sj['seconds']:.0f} |")
    gr = j("garment/grading_report.json")
    print("grading worst |pattern-chart|", gr["worst_abs_diff_cm"])
    ck = j("check/check.json")
    print("\n## 5 check", "PASS" if ck["pass"] else "FAIL", json.dumps({k: v.get("identical") for k, v in ck["determinism"].items()}),
          json.dumps(ck["physics"]))
    st = j("stress/stress.json")
    if st:
        print("\n## stress", st["size"], st["negative_ease_cm"], st["penetration"], st["chest_course_strain_pct"])
    vs = j("validate_selftest/validate_selftest.json")
    print("\n## 6 validate selftest", "PASS" if vs["pass"] else "FAIL")
    for r in vs["rows"]:
        print(f"| sim S vs pseudo-photo of {r['pseudo_photo_of']} | {r['mean_iou']:.3f} | " +
              " | ".join(f"{v} {r['views'][v]['hem_error_cm']:+.2f} (true {r['views'][v]['true_3d_hem_difference_cm']:+.2f})" for v in ("front", "back")))
    tu = j("tune_selftest/tune_selftest.json")
    print("\n## 7 tune selftest", "PASS" if tu["pass"] else "FAIL", tu["multipliers"], "truth", tu["truth_x_log2"],
          "my", round(tu["my_size"]["mean_iou"], 4), tu["my_size"]["hem_error_cm"], "held", round(tu["heldout_size"]["mean_iou"], 4),
          tu["heldout_size"]["hem_error_cm"], "sims", tu["simulations_run"])
    sc, se = j("shortcut/shortcut_vs_main.json"), j("shortcut/shortcut_estimate.json")
    if sc:
        print("\n## 8 shortcut")
        for k, v in se["photo_estimate_vs_chart_cm"].items():
            print(f"| {k} | {v['photo']:.1f} | {v['chart']:.1f} | {v['diff_cm']:+.1f} | {se['implied_scale_cm_per_px'][k]*100:.2f} |")
        print(json.dumps(sc["drape"]), sc["silhouette_iou_main_vs_shortcut"], sc["hem_difference_cm"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
