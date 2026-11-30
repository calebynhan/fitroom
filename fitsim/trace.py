"""Trace sewing-pattern panels from photos at true scale, using a ruler in the frame.

    .venv/bin/python fitsim/trace.py --selftest [--out fitsim/out/trace_selftest]   # synthetic photos, known truth
    (used by garment.py when inputs/panels/ exists)

Photo protocol (inputs/panels/): one photo per panel, named front.jpg, back.jpg, sleeve.jpg (or sleeve_l.jpg and
sleeve_r.jpg); the panel laid flat, right side up, on a plain contrasting background; a ruler with millimetre ticks
lying flat beside it (not touching), its millimetre ticks at least 4 px apart in the photo (a phone photo framing a
70 cm panel gives ~45 px/cm); camera straight overhead (no perspective correction is done). Optional
inputs/panels/scale.json {"<name>": {"px_per_cm": 41.2}} overrides the ruler.

Steps: background = median colour of the image border; foreground = colour distance above an Otsu threshold; the
largest blob is the panel, a long thin blob (aspect > 6) the ruler. Scale: the ruler is rotated level and the tick
period found from the FFT of its darkness profile (taken as 1 mm), refined to sub-pixel by the autocorrelation peak
near 50 periods. The outline is registered to the drafted template of the same panel (rotation + translation by ICP
from 4 start angles; scale comes from the ruler, never from the template), then each template corner snaps to the
sharpest turn of the traced outline within 2.5 cm (sleeve top: the highest point of the cap).
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P            # noqa: E402
from common import OUT, write_json, rel   # noqa: E402


def _cv2():
    import cv2
    return cv2


# ---------------------------------------------------------------------------------------------- image analysis
def load_image(path: Path, max_side: int = 4200) -> np.ndarray:
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    s = max_side / max(im.size)
    if s < 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    return np.asarray(im)


def segment(img: np.ndarray):
    cv2 = _cv2()
    lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(np.float32)
    H, W = lab.shape[:2]
    m = max(4, int(0.03 * min(H, W)))
    border = np.concatenate([lab[:m].reshape(-1, 3), lab[-m:].reshape(-1, 3), lab[:, :m].reshape(-1, 3),
                             lab[:, -m:].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    dist = np.linalg.norm(lab - bg, axis=2)
    d8 = np.clip(dist * 255.0 / max(dist.max(), 1e-6), 0, 255).astype(np.uint8)
    d8 = cv2.GaussianBlur(d8, (5, 5), 0)
    _, fg = cv2.threshold(d8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, k, iterations=2)
    fg = cv2.morphologyEx(fg, cv2.MORPH_OPEN, k, iterations=1)
    n, lab_img, stats, _ = cv2.connectedComponentsWithStats(fg)
    comps = []
    for i in range(1, n):
        area = stats[i, cv2.CC_STAT_AREA]
        if area < 0.002 * H * W:
            continue
        mask = (lab_img == i).astype(np.uint8)
        cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        rect = cv2.minAreaRect(max(cnts, key=len))
        (w, h) = rect[1]
        comps.append({"mask": mask, "area": int(area), "rect": rect,
                      "aspect": max(w, h) / max(min(w, h), 1e-6)})
    comps.sort(key=lambda c: -c["area"])
    return comps


def ruler_scale(img: np.ndarray, comp: dict) -> dict:
    """px per cm from the tick period of a ruler blob (ticks = 1 mm)."""
    cv2 = _cv2()
    (cx, cy), (w, h), ang = comp["rect"]
    if w < h:
        ang += 90.0
        w, h = h, w
    M = cv2.getRotationMatrix2D((cx, cy), ang, 1.0)
    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY).astype(np.float32)
    rot = cv2.warpAffine(gray, M, (gray.shape[1], gray.shape[0]), flags=cv2.INTER_CUBIC)
    mrot = cv2.warpAffine(comp["mask"] * 255, M, (gray.shape[1], gray.shape[0]), flags=cv2.INTER_NEAREST)
    x0, x1 = int(cx - 0.47 * w), int(cx + 0.47 * w)
    y0, y1 = int(cy - 0.45 * h), int(cy + 0.45 * h)
    crop, mc = rot[y0:y1, x0:x1], mrot[y0:y1, x0:x1] > 0
    best = None
    for band in (slice(0, crop.shape[0] // 2), slice(crop.shape[0] // 2, crop.shape[0])):   # ticks on one edge
        prof = np.where(mc[band], 255 - crop[band], np.nan)
        prof = np.nanmean(prof, axis=0)
        prof = np.nan_to_num(prof - np.convolve(prof, np.ones(31) / 31, mode="same"))
        prof *= np.hanning(len(prof))
        spec = np.abs(np.fft.rfft(prof, n=8 * len(prof)))
        freqs = np.fft.rfftfreq(8 * len(prof))
        ok = (freqs > 1 / 60.0) & (freqs < 1 / 3.0)
        i = np.argmax(np.where(ok, spec, 0))
        strength = spec[i] / (np.median(spec[ok]) + 1e-9)
        if best is None or strength > best[1]:
            best = (1.0 / freqs[i], strength, prof)
    p0, strength, prof = best
    # sub-pixel: autocorrelation peak near k periods
    k = max(5, min(50, int(0.4 * len(prof) / p0)))
    ac = np.correlate(prof, prof, mode="full")[len(prof) - 1:]
    lo, hi = int((k - 0.5) * p0), int((k + 0.5) * p0)
    j = lo + int(np.argmax(ac[lo:hi]))
    y_1, y0_, y1_ = ac[j - 1], ac[j], ac[j + 1]
    off = 0.5 * (y_1 - y1_) / (y_1 - 2 * y0_ + y1_) if (y_1 - 2 * y0_ + y1_) != 0 else 0.0
    period = (j + off) / k
    return {"px_per_cm": 10.0 * period, "tick_period_px": period, "fft_period_px": p0, "peak_strength": strength,
            "periods_used": k, "assumes": "1 mm ticks"}


def contour_cm(comp: dict, px_per_cm: float) -> np.ndarray:
    cv2 = _cv2()
    cnts, _ = cv2.findContours(comp["mask"], cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = max(cnts, key=len)[:, 0, :].astype(float)
    c = np.stack([c[:, 0], -c[:, 1]], axis=1) / px_per_cm      # y up
    area = 0.5 * np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
    if area < 0:
        c = c[::-1]
    return P._resample(c, P.STEP_CM, closed=True)


# ---------------------------------------------------------------------------------------------- registration
def _nearest(a: np.ndarray, b: np.ndarray):
    from scipy.spatial import cKDTree
    d, i = cKDTree(b).query(a)
    return d, i


def icp(src: np.ndarray, dst: np.ndarray, angle0: float, iters: int = 60):
    """Rigid 2-D ICP moving src onto dst. Returns R, t, mean distance."""
    c, s = math.cos(angle0), math.sin(angle0)
    R = np.array([[c, -s], [s, c]])
    t = dst.mean(axis=0) - src.mean(axis=0) @ R.T
    for _ in range(iters):
        cur = src @ R.T + t
        d, i = _nearest(cur, dst)
        keep = d < np.percentile(d, 90) + 1e-9
        A, B = src[keep], dst[i[keep]]
        ma, mb = A.mean(axis=0), B.mean(axis=0)
        U, _, Vt = np.linalg.svd((A - ma).T @ (B - mb))
        Rn = (U @ Vt).T
        if np.linalg.det(Rn) < 0:
            Vt[-1] *= -1
            Rn = (U @ Vt).T
        R, t = Rn, mb - ma @ Rn.T
    d, _ = _nearest(src @ R.T + t, dst)
    return R, t, float(d.mean())


def turning(c: np.ndarray, win_cm: float = 1.0) -> np.ndarray:
    k = max(2, int(round(win_cm / P.STEP_CM)))
    a = np.roll(c, k, axis=0) - c
    b = np.roll(c, -k, axis=0) - c
    cos = (a * b).sum(1) / (np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1) + 1e-12)
    return 180.0 - np.degrees(np.arccos(np.clip(cos, -1, 1)))     # 0 = straight, 90 = right-angle corner


def trace_panel(img: np.ndarray, template: dict, px_per_cm: float | None = None) -> tuple[dict, dict]:
    comps = segment(img)
    if not comps:
        raise ValueError("no foreground found")
    panel_c = comps[0]
    rulers = [c for c in comps[1:] if c["aspect"] > 6]
    diag = {"components": len(comps)}
    if px_per_cm is None:
        if not rulers:
            raise ValueError("no ruler found (need a long thin object with mm ticks, or panels/scale.json)")
        sc = ruler_scale(img, rulers[0])
        px_per_cm = sc["px_per_cm"]
        diag["ruler"] = sc
    else:
        diag["ruler"] = {"px_per_cm": px_per_cm, "source": "scale.json"}
    traced = contour_cm(panel_c, px_per_cm)
    tmpl = np.asarray(template["outline"])
    best = None
    for a0 in (0, 90, 180, 270):
        R, t, err = icp(tmpl, traced, math.radians(a0))
        if best is None or err < best[2]:
            best = (R, t, err)
    R, t, err = best
    # express the traced outline in the template's frame (so x/y keep their meaning)
    traced_t = (traced - t) @ R
    tc = turning(traced_t)
    corners, snaps = {}, {}
    for name, ti in template["corners"].items():
        p = tmpl[ti]
        d = np.linalg.norm(traced_t - p, axis=1)
        near = np.nonzero(d < 2.5)[0]
        if name == "top":
            j = near[np.argmax(traced_t[near, 1])] if len(near) else int(np.argmin(d))
        elif len(near):
            score = tc[near] - 4.0 * d[near]               # sharp and close
            j = near[int(np.argmax(score))]
        else:
            j = int(np.argmin(d))
        corners[name] = int(j)
        snaps[name] = float(d[j])
    order = [corners[n] for n in template["corners"]]       # template corner order is CCW from corner 0
    start = order[0]
    rel_order = [(o - start) % len(traced_t) for o in order]
    if rel_order != sorted(rel_order):
        raise ValueError(f"corners out of order on the traced outline: {dict(zip(template['corners'], rel_order))}")
    rolled = np.roll(traced_t, -start, axis=0)
    corners = {n: (corners[n] - start) % len(traced_t) for n in corners}
    panel = {k: v for k, v in template.items() if k not in ("outline", "corners", "cap_height")}
    panel["outline"] = rolled.tolist()
    panel["corners"] = corners
    diag.update(icp_mean_cm=err, corner_snap_cm=snaps, px_per_cm=px_per_cm)
    return panel, diag


def trace_dir(panels_dir: Path, template_pattern: dict) -> tuple[dict, dict]:
    scale = json.loads((panels_dir / "scale.json").read_text()) if (panels_dir / "scale.json").exists() else {}
    pat = json.loads(json.dumps(template_pattern))
    diags, out = {}, []
    for tp in template_pattern["panels"]:
        name = tp["name"]
        cands = [panels_dir / f"{name}.{e}" for e in ("jpg", "jpeg", "png")]
        if tp["kind"] == "sleeve":
            cands += [panels_dir / f"sleeve.{e}" for e in ("jpg", "jpeg", "png")]
        f = next((c for c in cands if c.exists()), None)
        if f is None:
            raise FileNotFoundError(f"no photo for panel {name} in {panels_dir}")
        img = load_image(f)
        ppc = (scale.get(name) or scale.get(f.stem) or {}).get("px_per_cm")
        panel, d = trace_panel(img, tp, ppc)
        d["photo"] = rel(f)
        out.append(panel)
        diags[name] = d
    pat["panels"] = out
    return pat, diags


# ---------------------------------------------------------------------------------------------- self-test
def synth_photo(panel: dict, px_per_cm: float, angle_deg: float, seed: int) -> np.ndarray:
    """A plausible overhead photo: wood-tone table with grain, off-white jersey panel, yellow mm ruler, rotation,
    slight blur, sensor noise and JPEG compression. Deterministic for a seed."""
    from PIL import Image, ImageDraw, ImageFilter
    import io
    rng = np.random.default_rng(seed)
    o = np.asarray(panel["outline"])
    lo, hi = o.min(axis=0), o.max(axis=0)
    margin = 9.0
    Wcm, Hcm = (hi - lo)[0] + 2 * margin, (hi - lo)[1] + 2 * margin + 8
    W, H = int(Wcm * px_per_cm), int(Hcm * px_per_cm)
    yy, xx = np.mgrid[0:H, 0:W]
    grain = 0.5 + 0.5 * np.sin(xx / (W / 37.0) + 3 * np.sin(yy / (H / 5.0)))
    base = np.stack([150 + 30 * grain, 112 + 22 * grain, 78 + 15 * grain], axis=2)
    im = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)

    def T(p):
        return ((p[0] - lo[0] + margin) * px_per_cm, H - (p[1] - lo[1] + margin + 8) * px_per_cm)
    d.polygon([T(p) for p in o], fill=(236, 234, 228))
    # ruler: 30 cm x 3 cm, below the panel
    rx0, ry0 = margin * 0.5, 2.0
    def R(x, y):
        return ((x - lo[0] * 0 + rx0) * px_per_cm, H - (y + ry0) * px_per_cm)
    rlen = min(30.0, Wcm - margin)
    d.polygon([R(0, 0), R(rlen, 0), R(rlen, 3), R(0, 3)], fill=(232, 205, 70))
    for mm in range(0, int(rlen * 10) + 1):
        L = 1.0 if mm % 10 == 0 else (0.7 if mm % 5 == 0 else 0.45)
        x = mm / 10.0
        d.line([R(x, 3), R(x, 3 - L)], fill=(25, 25, 25), width=max(1, int(0.02 * px_per_cm)))
    im = im.rotate(angle_deg, resample=Image.BICUBIC, expand=True, fillcolor=(150, 112, 78))
    im = im.filter(ImageFilter.GaussianBlur(0.8))
    a = np.asarray(im).astype(float) + rng.normal(0, 3.0, (im.height, im.width, 3))
    buf = io.BytesIO()
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(buf, "JPEG", quality=88)
    return np.asarray(Image.open(io.BytesIO(buf.getvalue())).convert("RGB"))


def selftest(out: Path) -> int:
    sc = json.loads((Path(__file__).resolve().parent / "placeholders" / "size_chart.json").read_text())
    truth = P.draft_tee(sc["sizes"][sc["mySize"]], sc["mySize"])
    out.mkdir(parents=True, exist_ok=True)
    rows, traced_panels, overlays = [], [], []
    for k, tp in enumerate(truth["panels"]):
        ppc, ang = (42.0 + 2.3 * k), (7.0 - 4.5 * k)      # phone-photo resolution, 4 orientations
        img = synth_photo(tp, ppc, ang, seed=k)
        from PIL import Image
        Image.fromarray(img).save(out / f"synthetic_{tp['name']}.jpg", quality=88)
        panel, d = trace_panel(img, tp)
        traced_panels.append(panel)
        t_out, g_out = np.asarray(panel["outline"]), np.asarray(tp["outline"])
        dist, _ = _nearest(t_out, g_out)
        dist2, _ = _nearest(g_out, t_out)
        cerr = {n: float(np.linalg.norm(t_out[panel["corners"][n]] - g_out[tp["corners"][n]])) for n in tp["corners"]}
        rows.append({"panel": tp["name"], "true_px_per_cm": ppc, "traced_px_per_cm": d["px_per_cm"],
                     "scale_error_pct": (d["px_per_cm"] / ppc - 1) * 100, "rotation_deg": ang,
                     "outline_mean_err_cm": float(np.concatenate([dist, dist2]).mean()),
                     "outline_max_err_cm": float(max(dist.max(), dist2.max())),
                     "corner_err_cm": cerr, "max_corner_err_cm": max(cerr.values())})
        overlays.append({"panel": tp["name"], "points": t_out.tolist(), "color": (142, 42, 33)})
    traced = dict(truth, panels=traced_panels)
    m_true, m_tr = P.measure_pattern(truth), P.measure_pattern(traced)
    meas = {k: {"truth": m_true[k], "traced": m_tr[k], "error_cm": m_tr[k] - m_true[k]}
            for k in m_true if not k.startswith("_")}
    ok = all(abs(r["scale_error_pct"]) < 0.5 and r["outline_mean_err_cm"] < 0.2 and r["max_corner_err_cm"] < 1.0
             for r in rows) and all(abs(v["error_cm"]) < 0.5 for v in meas.values())
    rep = {"stage": "trace_selftest", "pass": ok,
           "criterion": "scale within 0.5 %, mean outline error < 0.2 cm, every corner < 1 cm, chart measurements "
                        "within 0.5 cm",
           "what_this_tests": "the tracer on SYNTHETIC photos rendered from a known pattern (rotation, blur, noise, "
                              "JPEG). It does not show the tracer works on real photos: none were provided.",
           "panels": rows, "garment_measurements": meas}
    write_json(out / "trace_selftest.json", rep)
    P.draw(truth, out / "trace_selftest.png", "TRACER SELF-TEST on synthetic photos: black = truth, red = traced",
           overlays=overlays, px_per_cm=7)
    for r in rows:
        print(f"  {r['panel']:<9} scale err {r['scale_error_pct']:+.3f} %  outline mean {r['outline_mean_err_cm']:.3f} cm"
              f"  max {r['outline_max_err_cm']:.2f} cm  worst corner {r['max_corner_err_cm']:.2f} cm")
    for k, v in meas.items():
        print(f"  {k:<11} truth {v['truth']:6.2f}  traced {v['traced']:6.2f}  err {v['error_cm']:+.2f} cm")
    print("PASS" if ok else "FAIL", "->", rel(out / "trace_selftest.json"))
    return 0 if ok else 2


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--out", type=Path, default=OUT / "trace_selftest")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest(a.out)
    ap.error("use --selftest; garment.py calls the tracer for inputs/panels/")
    return 1


if __name__ == "__main__":
    sys.exit(main())
