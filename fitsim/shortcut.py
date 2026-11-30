"""Stage 8: the shortcut. Rebuild the same T-shirt from the product page only: pattern estimated from UNIQLO's
garment photo, scale from the size chart, fabric preset from the composition label. Simulate it like the main
pattern and report both side by side.

    .venv/bin/python fitsim/shortcut.py [--photo assets/uniqlo/goods_09_422992_3x4.jpg] [--size S]

Photo -> measurements: silhouette (distance from the backdrop colour, largest blob, holes filled); armpit = first row
above the hem where the width jumps 8 % over the body width; chest flat = median width just below it; HPS = highest
silhouette point each side of the centre line; shoulder points = where the sleeve's top edge meets the body's side
line (dropped shoulder); sleeve axis = a line fitted to the sleeve's top edge (a short sleeve laid flat is about as wide
as long, so its pixels' principal axis is ambiguous), sleeve length = shoulder point to the cuff's top corner along it,
flat widths = top edge down to the sleeve's underside, perpendicular to the axis: widest between 25 % and 90 % of the
way out (bicep, clear of the body), median of the last four cross-sections (cuff). Not visible in a silhouette, so kept at the drafting defaults: front neck
drop, back neck drop, the cap shape. Scale: ONE factor (cm/px), the geometric least-squares fit of the photo's chest,
length, shoulder and sleeve to the size chart's; each measurement's own implied scale is reported so disagreement is
visible. Fabric: composition -> preset table below (UNIQLO's product API is unreachable from here; the composition is
assumed, see the report).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P                                                         # noqa: E402
from common import OUT, ROOT, INPUTS, ASSETS, load_input, write_json, rel  # noqa: E402

PY = sys.executable
PHOTO_URL = "https://image.uniqlo.com/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg"
FABRIC_PRESETS = {   # typical published values for the construction; NOT measurements of this product
    ("cotton", "jersey"): {"massGsm": 165, "thicknessMm": 0.55,
                           "stretch": {"course": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 25.0},
                                       "wale": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 8.0}},
                           "bendingLengthCm": {"course": 1.2, "wale": 1.6}, "frictionCoefficient": {"value": 0.35}},
    ("cotton", "rib"): {"massGsm": 220, "thicknessMm": 0.9,
                        "stretch": {"course": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 60.0},
                                    "wale": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 10.0}},
                        "bendingLengthCm": {"course": 1.3, "wale": 1.9}, "frictionCoefficient": {"value": 0.35}},
    ("polyester", "jersey"): {"massGsm": 140, "thicknessMm": 0.45,
                              "stretch": {"course": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 30.0},
                                          "wale": {"loadN": 5.0, "stripWidthCm": 5.0, "elongationPct": 12.0}},
                              "bendingLengthCm": {"course": 1.1, "wale": 1.4}, "frictionCoefficient": {"value": 0.3}},
}


def silhouette(img: np.ndarray) -> np.ndarray:
    import cv2
    im = img.astype(float)
    m = max(10, int(0.01 * min(im.shape[:2])))
    bg = np.median(np.concatenate([im[:m].reshape(-1, 3), im[-m:].reshape(-1, 3)]), axis=0)
    d = np.linalg.norm(im - bg, axis=2)
    mask = (d > 25).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask)
    big = (lab == 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))).astype(np.uint8)
    cnts, _ = cv2.findContours(big, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    filled = np.zeros_like(big)
    cv2.drawContours(filled, cnts, -1, 1, thickness=-1)
    return filled.astype(bool)


def photo_measurements(mask: np.ndarray) -> dict:
    ys, xs = np.nonzero(mask)
    top, hem = ys.min(), ys.max()
    H = hem - top
    rows = np.arange(top, hem + 1)
    L = np.array([np.nonzero(mask[y])[0].min() if mask[y].any() else -1 for y in rows])
    R = np.array([np.nonzero(mask[y])[0].max() if mask[y].any() else -1 for y in rows])
    w = R - L
    base = np.median(w[-int(0.3 * H):])                     # body width near the hem
    arm_i = None
    for i in range(len(rows) - int(0.05 * H), 0, -1):       # from the hem upward
        if w[i] > 1.08 * base:
            arm_i = i
            break
    armpit_y = rows[arm_i]
    below = (rows > armpit_y + 0.02 * H) & (rows < armpit_y + 0.10 * H)
    chest_flat = float(np.median(w[below]))
    cx = float(np.median(0.5 * (L + R)[rows > armpit_y + 0.02 * H]))
    body_l, body_r = cx - chest_flat / 2, cx + chest_flat / 2
    Tx = np.arange(mask.shape[1])
    T = np.array([np.nonzero(mask[:, x])[0].min() if mask[:, x].any() else 10 ** 9 for x in Tx])
    lsel = (Tx > body_l) & (Tx < cx); rsel = (Tx < body_r) & (Tx > cx)
    hps_l = (int(Tx[lsel][np.argmin(T[lsel])]), int(T[lsel].min()))
    hps_r = (int(Tx[rsel][np.argmin(T[rsel])]), int(T[rsel].min()))
    sp_l = (int(round(body_l)), int(T[int(round(body_l))]))
    sp_r = (int(round(body_r)), int(T[int(round(body_r))]))
    hps_y = 0.5 * (hps_l[1] + hps_r[1])
    sleeves = {}
    for side, sp in (("l", sp_l), ("r", sp_r)):
        # the sleeve's top edge runs along the arm: fit a line to the top contour from the shoulder point out to the
        # cuff's top corner (the sleeve's outermost column); a short sleeve laid flat is about as wide as long, so a
        # principal axis of its pixels is ambiguous
        xs_edge = Tx[(Tx < sp[0]) & (T < 10 ** 8)] if side == "l" else Tx[(Tx > sp[0]) & (T < 10 ** 8)]
        x_end = xs_edge.min() if side == "l" else xs_edge.max()
        span = np.abs(xs_edge - sp[0])
        use = (span > 0.05 * span.max()) & (span < 0.95 * span.max())
        k_, c_ = np.polyfit(xs_edge[use], T[xs_edge[use]], 1)
        a = np.array([1.0, k_]) / math.hypot(1.0, k_)
        if (a[0] < 0) != (side == "l"):
            a = -a
        corner = np.array([x_end, k_ * x_end + c_])
        L_sl = float(np.dot(corner - np.asarray(sp, float), a))
        nrm = np.array([-a[1], a[0]])
        if nrm[1] < 0:
            nrm = -nrm                                       # pointing down, into the sleeve
        sel = (xs < body_l - 2) if side == "l" else (xs > body_r + 2)
        pts = np.stack([xs[sel], ys[sel]], axis=1).astype(float)
        s_ = (pts - np.asarray(sp, float)) @ a
        t_ = (pts - np.asarray(sp, float)) @ nrm
        widths = []
        for f in np.arange(0.25, 0.9, 0.04):
            band = (s_ > f * L_sl) & (s_ < (f + 0.04) * L_sl) & (t_ > -0.02 * L_sl)
            widths.append(float(t_[band].max()) if band.any() else 0.0)   # from the top edge down to the underside
        cuff = float(np.median(widths[-4:]))
        sleeves[side] = {"length_px": L_sl, "bicep_flat_px": max(widths), "cuff_flat_px": cuff, "axis": a.tolist(),
                         "widths_along_axis_px": widths}
    sl = {k: float(np.mean([sleeves["l"][k], sleeves["r"][k]])) for k in ("length_px", "bicep_flat_px", "cuff_flat_px")}
    shoulder_px = (math.dist(sp_l, hps_l) + math.dist(hps_l, hps_r) + math.dist(hps_r, sp_r))
    return {"top_px": int(top), "hem_px": int(hem), "armpit_y_px": int(armpit_y), "centre_x_px": cx,
            "chest_flat_px": chest_flat, "hem_flat_px": float(base), "hps_l": hps_l, "hps_r": hps_r, "sp_l": sp_l,
            "sp_r": sp_r, "length_hps_px": float(hem - hps_y), "neck_width_px": float(hps_r[0] - hps_l[0]),
            "shoulder_px": shoulder_px, "shoulder_drop_px": float(0.5 * (sp_l[1] + sp_r[1]) - hps_y),
            "armhole_depth_px": float(armpit_y - hps_y), "sleeve": sl, "sleeves": sleeves}


def estimate_pattern(meas: dict, chart_row: dict, size: str) -> tuple[dict, dict]:
    back_drop = P.draft_rules(chart_row)["back_neck_drop"]
    photo = {"chestCm": 2 * meas["chest_flat_px"], "lengthCm": meas["length_hps_px"],
             "shoulderCm": meas["shoulder_px"], "sleeveCm": meas["shoulder_px"] / 2 + meas["sleeve"]["length_px"]}
    implied = {}
    for k, px in photo.items():
        target = chart_row[k] + (back_drop if k == "lengthCm" else 0.0)    # photo length is HPS -> hem
        implied[k] = target / px
    scale = math.exp(np.mean([math.log(v) for v in implied.values()]))
    est = {k: px * scale - (back_drop if k == "lengthCm" else 0.0) for k, px in photo.items()}
    sp_dx = 0.5 * (meas["sp_r"][0] - meas["sp_l"][0]) * scale
    rules = {"half_chest": meas["chest_flat_px"] * scale / 2, "length_cb": est["lengthCm"],
             "neck_half_width": meas["neck_width_px"] * scale / 2, "shoulder_half": sp_dx,
             "shoulder_drop": max(0.5, meas["shoulder_drop_px"] * scale),
             "armhole_depth": meas["armhole_depth_px"] * scale, "sleeve_from_sp": meas["sleeve"]["length_px"] * scale,
             "bicep": 2 * meas["sleeve"]["bicep_flat_px"] * scale,
             "cuff_taper": max(0.0, (meas["sleeve"]["bicep_flat_px"] - meas["sleeve"]["cuff_flat_px"]) * scale)}
    pat = P.draft_tee(chart_row, size, rules)
    info = {"scale_cm_per_px": scale, "implied_scale_cm_per_px": implied,
            "photo_estimate_vs_chart_cm": {k: {"photo": est[k], "chart": chart_row[k], "diff_cm": est[k] - chart_row[k]}
                                           for k in est},
            "rules_from_photo": rules,
            "not_from_photo": ["front_neck_drop", "back_neck_drop", "cap shape (matched to the armhole)", "cap_ease"]}
    return pat, info


def draw_measurements(img: np.ndarray, mask: np.ndarray, meas: dict, path: Path) -> None:
    from PIL import Image, ImageDraw
    im = Image.fromarray(img).convert("RGB")
    d = ImageDraw.Draw(im)
    y = meas["armpit_y_px"]
    d.line([(0, y), (im.width, y)], fill=(142, 42, 33), width=3)
    for k in ("hps_l", "hps_r", "sp_l", "sp_r"):
        x, yy = meas[k]
        d.ellipse([x - 10, yy - 10, x + 10, yy + 10], outline=(142, 42, 33), width=4)
    cy = meas["armpit_y_px"] + 60
    d.line([(meas["centre_x_px"] - meas["chest_flat_px"] / 2, cy), (meas["centre_x_px"] + meas["chest_flat_px"] / 2, cy)],
           fill=(139, 126, 102), width=5)
    for side in ("l", "r"):
        a = np.asarray(meas["sleeves"][side]["axis"])
        sp = np.asarray(meas[f"sp_{side}"], float)
        e = sp + a * meas["sleeves"][side]["length_px"]
        d.line([tuple(sp), tuple(e)], fill=(139, 126, 102), width=5)
    im.save(path)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--photo", type=Path, default=ASSETS / "uniqlo" / "goods_09_422992_3x4.jpg")
    ap.add_argument("--size", default=None)
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "shortcut")
    ap.add_argument("--composition", default="100% cotton")
    ap.add_argument("--construction", default="jersey")
    ap.add_argument("--h", type=float, default=1.2)
    ap.add_argument("--no-sim", action="store_true")
    a = ap.parse_args(argv)
    from PIL import Image
    import urllib.request
    if not a.photo.exists():
        a.photo.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(PHOTO_URL, timeout=60) as r:
            a.photo.write_bytes(r.read())
    chart, chart_prov = load_input("size_chart.json", a.inputs)
    size = a.size or chart["mySize"]
    img = np.asarray(Image.open(a.photo).convert("RGB"))
    mask = silhouette(img)
    meas = photo_measurements(mask)
    pat, info = estimate_pattern(meas, chart["sizes"][size], size)
    a.out.mkdir(parents=True, exist_ok=True)
    draw_measurements(img, mask, meas, a.out / "photo_measurements.png")

    fiber = "cotton" if "cotton" in a.composition.lower() else ("polyester" if "poly" in a.composition.lower() else None)
    preset = dict(FABRIC_PRESETS[(fiber, a.construction)])
    fab = {"_placeholder": True, "_source": f"preset for {a.composition} {a.construction} (fitsim/shortcut.py "
                                            f"FABRIC_PRESETS); composition assumed: UNIQLO's API is unreachable here",
           "composition": a.composition, "construction": a.construction, **preset}
    write_json(a.out / "fabric_preset.json", fab)
    main_fab, _ = load_input("fabric.json", a.inputs)
    def strip(o):
        return {k: strip(v) for k, v in o.items() if not k.startswith("_")} if isinstance(o, dict) else o
    same_fabric = all(strip(main_fab).get(k) == strip(fab).get(k) for k in ("massGsm", "stretch", "bendingLengthCm",
                                                                            "frictionCoefficient"))
    if same_fabric:
        cal_path = OUT / "calibration" / "calibration.json"
    else:
        cal_path = a.out / "calibration" / "calibration.json"
        if not cal_path.exists():
            subprocess.run([PY, str(ROOT / "fitsim/calibrate.py"), "--fabric", str(a.out / "fabric_preset.json"),
                            "--out", str(cal_path.parent), "--h", str(a.h)], check=True)
    import garment as G
    photo_prov = {"file": rel(a.photo), "url": PHOTO_URL,
                  "sha256": hashlib.sha256(a.photo.read_bytes()).hexdigest(), "method": "estimated from the product photo"}
    doc = G.build(size, a.h, a.inputs, a.out, pattern=pat, fabric=(fab, {"file": rel(a.out / "fabric_preset.json"),
                  "placeholder": True, "source": fab["_source"]}), cal_path=cal_path,
                  extra_prov={"panels": photo_prov})
    write_json(a.out / "shortcut_estimate.json", {"photo": photo_prov, "measurements_px": meas, **info,
                                                  "fabric_same_as_main": same_fabric, "size": size})
    for k, v in info["photo_estimate_vs_chart_cm"].items():
        print(f"  {k:<11} photo {v['photo']:6.1f}  chart {v['chart']:6.1f}  ({v['diff_cm']:+.1f} cm)   implied scale "
              f"{info['implied_scale_cm_per_px'][k]*100:.3f} cm/100px")
    if a.no_sim:
        return 0
    sim_dir = a.out / "sim" / size
    subprocess.run([PY, str(ROOT / "fitsim/simulate.py"), "--garment", str(a.out / f"garment_{size}.json"),
                    "--out", str(sim_dir)], check=True)
    from analyze import analyze
    analyze(sim_dir, a.out / f"garment_{size}.json")
    compare(size, a.out, sim_dir, info, same_fabric)
    return 0


def compare(size, out, sim_dir, info, same_fabric):
    """Shortcut vs main (hand-digitised when inputs/panels exists; else the drafted placeholder)."""
    from validate import SELFTEST_CAMS, camera_for, render_ids, iou, garment_geometry
    main_dir = OUT / "sim" / size
    am = json.loads((main_dir / "analysis.json").read_text())
    ash = json.loads((sim_dir / "analysis.json").read_text())
    gm = json.loads((OUT / "garment" / f"garment_{size}.json").read_text())
    gs = json.loads((out / f"garment_{size}.json").read_text())
    body = dict(np.load(OUT / "body" / "body.npz"))
    v1, f1 = garment_geometry(main_dir)
    v2, f2 = garment_geometry(sim_dir)
    ious = {}
    for view, vc in SELFTEST_CAMS.items():
        cam = camera_for(vc, view, 600, 900)
        _, i1, _ = render_ids(body, v1, f1, cam)
        _, i2, _ = render_ids(body, v2, f2, cam)
        ious[view] = iou(i1 == 1, i2 == 1)
    photos = INPUTS / "photos"
    have_photos = (photos / "camera.json").exists() and (photos / size).exists()
    val = {}
    if have_photos:
        from validate import validate
        for name, d in (("main", main_dir), ("shortcut", sim_dir)):
            r = validate(size, d, photos, d / "validation")
            val[name] = {"mean_iou": r.get("mean_iou"), "hem_error_cm": r.get("hem_error_cm")}
    main_label = "hand-digitised" if gm["provenance"]["panels"].get("placeholder") is False else \
        "main (PLACEHOLDER: drafted from the size chart; no hand-digitised panels exist)"
    rows = {
        "pattern_vs_chart_cm": {k: {"main": gm["checks"]["pattern_vs_size_chart"][k]["pattern"],
                                    "shortcut": gs["checks"]["pattern_vs_size_chart"][k]["pattern"],
                                    "chart": gm["checks"]["pattern_vs_size_chart"][k]["chart"]}
                                for k in gm["checks"]["pattern_vs_size_chart"]},
        "drape": {"hem_mean_m": {"main": am["hem"]["mean_m"], "shortcut": ash["hem"]["mean_m"]},
                  "chest_course_strain_pct": {"main": am["chest"]["course_strain_mean"] * 100,
                                              "shortcut": ash["chest"]["course_strain_mean"] * 100},
                  "chest_ease_cm": {"main": am["girths"].get("chest", {}).get("ease_cm"),
                                    "shortcut": ash["girths"].get("chest", {}).get("ease_cm")},
                  "penetrating_vertices": {"main": am["penetration"]["vertices_inside_body"],
                                           "shortcut": ash["penetration"]["vertices_inside_body"]}},
        "silhouette_iou_main_vs_shortcut": ious,
        "hem_difference_cm": (ash["hem"]["mean_m"] - am["hem"]["mean_m"]) * 100,
        "validation_against_photos": val or "not available: inputs/photos missing",
    }
    rep = {"stage": "shortcut_compare", "size": size, "main": main_label, "fabric_same_as_main": same_fabric,
           "photo_scale_disagreement": info["implied_scale_cm_per_px"], **rows}
    write_json(out / "shortcut_vs_main.json", rep)
    print(json.dumps(rows, indent=1))


if __name__ == "__main__":
    sys.exit(main())
