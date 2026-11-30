"""Stage 6: render the simulation from the photos' camera, overlay it on the photo, and measure silhouette overlap
(IoU of the garment) and hem position error in cm.

    .venv/bin/python fitsim/validate.py --size S [--sim fitsim/out/sim/S] [--photos inputs/photos]
    .venv/bin/python fitsim/validate.py --selftest        # pseudo-photos rendered from simulations (no real photos)

Photo protocol (inputs/photos/):
  <size>/front.jpg, <size>/side.jpg (your left side), <size>/back.jpg: you wearing that size (or, for a measured
  garment, <garment id>/, e.g. snowpeak_s/), standing in the simulation's stance (fitsim/out/body/body_pose.png: feet
  hip-width, arms hanging relaxed about a hand's width from the thighs, i.e. 12 deg from vertical, palms in), alone,
  head to feet in frame, plain background, original photos (not screenshots).
  camera.json: {"views": {"front": {"distance_m": 3.0, "height_m": 1.2, "focal_mm_35": 26}, "side": {...}, ...}}
  measured with a tape: lens to the body's centre line on the floor, lens height; camera level and aimed at the
  centre line. focal_mm_35 may be omitted when the photo's EXIF has FocalLengthIn35mmFilm.
  Optional <size>/<view>_mask.png (white = garment) replaces colour segmentation; optional <size>/<view>_person.png
  (white = you, garment included) lets validation absorb small camera errors with a 2-D similarity alignment.
Garment segmentation without a mask: pixels whose Lab colour (a, b) is within 12 of the garment colour and whose
lightness differs from the backdrop's (image border) by more than 12; largest blob off the border, holes filled.
Refused when the garment colour is within dE 15 of the backdrop. Masks are the reliable route for real photos.
Metrics per view: IoU of the photo's garment mask and the rendered visible garment; hem error = simulated hem height
minus photo hem height (cm, + = simulation hem higher), from the median lowest garment row over the central half of
the garment, converted with the rendered hem's depth.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, write_json, rel        # noqa: E402
import raster                                               # noqa: E402

VIEWS = {"front": (0.0, -1.0), "side": (1.0, 0.0), "back": (0.0, 1.0)}   # camera direction from the body
MAX_H = 1100


def camera_for(view: dict, name: str, W: int, H: int) -> dict:
    dx, dy = VIEWS[name]
    d, h = view["distance_m"], view["height_m"]
    return {"position": [dx * d, dy * d, h], "target": [0.0, 0.0, h], "focal_mm_35": view["focal_mm_35"],
            "width": W, "height": H}


def exif_focal35(path: Path):
    try:
        ex = Image.open(path).getexif().get_ifd(0x8769)
        return float(ex.get(0xA405)) if ex.get(0xA405) else None
    except Exception:
        return None


def load_scaled(path: Path):
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    s = min(1.0, MAX_H / im.height)
    return im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS) if s < 1 else im


def load_mask(path: Path, size) -> np.ndarray:
    return np.asarray(Image.open(path).convert("L").resize(size, Image.NEAREST)) > 127


class SegmentationError(ValueError):
    pass


def colour_mask(img: np.ndarray, hex_color: str) -> np.ndarray:
    """Garment = pixels near the garment colour (Lab distance below an Otsu threshold), largest blob not touching the
    image border, holes filled. Refuses when the garment is within dE 15 of the backdrop (needs a mask file)."""
    import cv2
    ref = np.array([[[int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]]], np.uint8)
    lab = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(np.float32)
    rl = cv2.cvtColor(ref, cv2.COLOR_RGB2LAB).astype(np.float32)[0, 0]
    m_ = max(4, int(0.02 * min(img.shape[:2])))
    border = np.concatenate([lab[:m_].reshape(-1, 3), lab[-m_:].reshape(-1, 3), lab[:, :m_].reshape(-1, 3),
                             lab[:, -m_:].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    # OpenCV's 8-bit Lab is scaled (L * 255/100); convert to real dE units for the check
    scale = np.array([100 / 255, 1.0, 1.0])
    if np.linalg.norm((bg - rl) * scale) < 15:
        raise SegmentationError(f"garment colour {hex_color} is within dE 15 of the backdrop; add a <view>_mask.png")
    # garment = colour (a, b) near the garment's AND lightness away from the backdrop's; shading moves L a lot and
    # a, b little, skin differs in a, b, a plain backdrop in L
    Lr = lab[..., 0] * 100 / 255
    dab = np.linalg.norm(lab[..., 1:] - rl[1:], axis=2)
    dL_bg = np.abs(Lr - bg[0] * 100 / 255)
    m = ((dab < 12) & (dL_bg > 12)).astype(np.uint8) * 255
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, k)
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k)
    n, lab_img, stats, _ = cv2.connectedComponentsWithStats(m)
    H, W = m.shape
    ok = [i for i in range(1, n) if stats[i, cv2.CC_STAT_LEFT] > 0 and stats[i, cv2.CC_STAT_TOP] > 0 and
          stats[i, cv2.CC_STAT_LEFT] + stats[i, cv2.CC_STAT_WIDTH] < W and
          stats[i, cv2.CC_STAT_TOP] + stats[i, cv2.CC_STAT_HEIGHT] < H]
    if not ok:
        raise SegmentationError("no garment-coloured region away from the image border")
    big = max(ok, key=lambda i: stats[i, cv2.CC_STAT_AREA])
    blob = (lab_img == big).astype(np.uint8)
    cnts, _ = cv2.findContours(blob, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    filled = np.zeros_like(blob)
    cv2.drawContours(filled, cnts, -1, 1, thickness=-1)
    return filled.astype(bool)


def iou(a, b) -> float:
    u = (a | b).sum()
    return float((a & b).sum() / u) if u else 0.0


def hem_row(mask: np.ndarray) -> float | None:
    cols = np.nonzero(mask.any(axis=0))[0]
    if len(cols) < 4:
        return None
    lo, hi = np.percentile(cols, 25), np.percentile(cols, 75)
    rows = [np.nonzero(mask[:, c])[0].max() for c in cols if lo <= c <= hi]
    return float(np.median(rows))


def align(src: np.ndarray, dst: np.ndarray):
    """2-D similarity (scale about the centroid + shift) matching src's bounding box to dst's. Returns a function
    that warps a mask with the same transform."""
    ys, xs = np.nonzero(src); yd, xd = np.nonzero(dst)
    s = (yd.max() - yd.min()) / max(ys.max() - ys.min(), 1)
    cs, cd = np.array([xs.mean(), ys.mean()]), np.array([xd.mean(), yd.mean()])

    def warp(m):
        H, W = m.shape
        yy, xx = np.mgrid[0:H, 0:W]
        sx = (xx - cd[0]) / s + cs[0]; sy = (yy - cd[1]) / s + cs[1]
        ok = (sx >= 0) & (sx < W) & (sy >= 0) & (sy < H)
        out = np.zeros_like(m)
        out[ok] = m[sy[ok].astype(int), sx[ok].astype(int)]
        return out
    return warp, {"scale": float(s), "shift_px": (cd - cs).tolist()}


def render_ids(body, garment_v, garment_f, cam, gcol=(0.55, 0.55, 0.55)):
    rgb, ids, z = raster.render([{"v": body["v"], "f": body["f"], "color": (0.78, 0.62, 0.52), "id": 0, "smooth": True},
                                 {"v": garment_v, "f": garment_f, "color": gcol, "id": 1, "smooth": True}], cam)
    return rgb, ids, z


def compare(photo: Image.Image, cam: dict, body, gv, gf, gmask_photo, person_photo=None, view="front", gcol=None):
    W, H = photo.size
    rgb, ids, z = render_ids(body, gv, gf, cam, gcol or (0.55, 0.55, 0.55))
    rg = ids == 1
    person = ids >= 0
    reg = None
    if person_photo is not None:
        warp, reg = align(person, person_photo)
        rg = warp(rg); z = np.where(warp(np.isfinite(z)), z, np.inf); rgb = rgb
    out = {"iou": iou(rg, gmask_photo), "registration": reg}
    if view in ("front", "back", "side"):
        hr, hp = hem_row(rg), hem_row(gmask_photo)
        if hr is not None and hp is not None:
            zz = z[rg]
            depth = float(np.median(zz[np.isfinite(zz)])) if np.isfinite(zz).any() else cam_dist(cam)
            cmpp = raster.cm_per_px_at(cam, depth) / (reg["scale"] if reg else 1.0)
            out.update(hem_row_render=hr, hem_row_photo=hp, cm_per_px=cmpp, hem_error_cm=(hp - hr) * cmpp)
    return out, rgb, rg


def cam_dist(cam):
    return float(np.linalg.norm(np.asarray(cam["position"]) - np.asarray(cam["target"])))


def overlay(photo: Image.Image, rg: np.ndarray, pm: np.ndarray, text: str) -> Image.Image:
    import cv2
    base = np.asarray(photo).astype(float) * 0.6 + 255 * 0.4
    out = Image.fromarray(base.astype(np.uint8))
    d = ImageDraw.Draw(out)
    for m, col in ((pm, (139, 126, 102)), (rg, (142, 42, 33))):
        cnts, _ = cv2.findContours(m.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        for c in cnts:
            pts = [tuple(p[0]) for p in c]
            if len(pts) > 2:
                d.line(pts + [pts[0]], fill=col, width=2)
    d.text((8, 8), text, fill=(17, 17, 17))
    return out


def garment_geometry(sim_dir: Path):
    dr = np.load(sim_dir / "draped.npz")
    return dr["v"], dr["f"]


def posed_body(sim_dir: Path, body: dict) -> dict:
    """The body as the simulation left it (posed when the sim used a pose)."""
    dr = np.load(sim_dir / "draped.npz")
    return dict(body, v=dr["body_v"]) if "body_v" in dr.files else body


def validate(size: str, sim_dir: Path, photos: Path, out: Path, body=None, cams=None, gcol_hex=None) -> dict:
    body = posed_body(sim_dir, body or dict(np.load(OUT / "body" / "body.npz")))
    gv, gf = garment_geometry(sim_dir)
    cams_doc = cams or json.loads((photos / "camera.json").read_text())["views"]
    garment = json.loads((ROOT / json.loads((sim_dir / "sim.json").read_text())["garment"]).read_text())
    hex_c = gcol_hex or garment["material"]["baseColorHex"]
    gcol = tuple(int(hex_c[i:i + 2], 16) / 255 for i in (1, 3, 5))
    out.mkdir(parents=True, exist_ok=True)
    res = {"size": size, "sim": rel(sim_dir), "photos": rel(photos), "views": {}}
    for view in VIEWS:
        f = next((photos / size / f"{view}.{e}" for e in ("jpg", "jpeg", "png") if (photos / size / f"{view}.{e}").exists()), None)
        if f is None or view not in cams_doc:
            continue
        photo = load_scaled(f)
        vcam = dict(cams_doc[view])
        if not vcam.get("focal_mm_35"):
            vcam["focal_mm_35"] = exif_focal35(f)
        if not vcam.get("focal_mm_35"):
            res["views"][view] = {"error": "no focal_mm_35 in camera.json and none in EXIF"}
            continue
        cam = camera_for(vcam, view, *photo.size)
        mpath = photos / size / f"{view}_mask.png"
        try:
            pm = load_mask(mpath, photo.size) if mpath.exists() else colour_mask(np.asarray(photo), hex_c)
        except SegmentationError as e:
            res["views"][view] = {"error": str(e)}
            continue
        ppath = photos / size / f"{view}_person.png"
        person = load_mask(ppath, photo.size) if ppath.exists() else None
        r, rgb, rg = compare(photo, cam, body, gv, gf, pm, person, view, gcol)
        r["garment_mask"] = "mask file" if mpath.exists() else f"colour segmentation ({hex_c})"
        txt = f"{size} {view}: IoU {r['iou']:.3f}" + (f"  hem err {r['hem_error_cm']:+.1f} cm" if "hem_error_cm" in r else "") + \
              "   red = simulation, khaki = photo"
        overlay(photo, rg, pm, txt).save(out / f"overlay_{view}.png")
        Image.fromarray(rgb).save(out / f"render_{view}.png")
        res["views"][view] = r
    vs = [v for v in res["views"].values() if "iou" in v]
    if vs:
        res["mean_iou"] = float(np.mean([v["iou"] for v in vs]))
        hems = [v["hem_error_cm"] for k, v in res["views"].items() if k in ("front", "back") and "hem_error_cm" in v]
        res["hem_error_cm"] = float(np.mean(hems)) if hems else None
    write_json(out / "validation.json", res)
    return res


# ---------------------------------------------------------------------------------------------- self-test
SELFTEST_CAMS = {"front": {"distance_m": 3.0, "height_m": 1.15, "focal_mm_35": 35.0},
                 "side": {"distance_m": 3.0, "height_m": 1.15, "focal_mm_35": 35.0},
                 "back": {"distance_m": 3.0, "height_m": 1.15, "focal_mm_35": 35.0}}


def pseudo_photos(sim_dir: Path, dest: Path, size: str, hex_c: str, seed: int = 0, W: int = 720, H: int = 1080):
    """Render a simulation as stand-in 'photos' (wall-grey background, noise, JPEG). Deterministic."""
    import io
    body = posed_body(sim_dir, dict(np.load(OUT / "body" / "body.npz")))
    gv, gf = garment_geometry(sim_dir)
    gcol = tuple(int(hex_c[i:i + 2], 16) / 255 for i in (1, 3, 5))
    rng = np.random.default_rng(seed)
    (dest / size).mkdir(parents=True, exist_ok=True)
    for view, vc in SELFTEST_CAMS.items():
        cam = camera_for(vc, view, W, H)
        rgb, ids, _ = raster.render([{"v": body["v"], "f": body["f"], "color": (0.78, 0.62, 0.52), "smooth": True},
                                     {"v": gv, "f": gf, "color": gcol, "smooth": True}], cam, background=(214, 209, 200))
        a = rgb.astype(float) + rng.normal(0, 2.5, rgb.shape)
        buf = io.BytesIO()
        Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(buf, "JPEG", quality=90)
        (dest / size / f"{view}.jpg").write_bytes(buf.getvalue())
    write_json(dest / "camera.json", {"views": SELFTEST_CAMS, "_note": "pseudo-photos rendered from simulations"})


def selftest(out: Path) -> int:
    from analyze import analyze  # noqa: F401
    chart = json.loads((Path(__file__).resolve().parent / "placeholders" / "size_chart.json").read_text())
    my = chart["mySize"]
    others = [s for s in (chart["sizes"] and list(chart["sizes"])) if s != my]
    smallest, bigger = list(chart["sizes"])[0], list(chart["sizes"])[list(chart["sizes"]).index(my) + 1]
    garment = json.loads((OUT / "garment" / f"garment_{my}.json").read_text())
    hex_c = garment["material"]["baseColorHex"]
    photos = out / "pseudo_photos"
    rows = []
    for truth in (my, smallest, bigger):
        pseudo_photos(OUT / "sim" / truth, photos, truth, hex_c, seed=len(truth))
    for truth in (my, smallest, bigger):
        # pretend the photos of `truth` are photos of `my`: validate my simulation against them
        tmp = out / "as_my_size" / truth
        (tmp / my).mkdir(parents=True, exist_ok=True)
        for v in VIEWS:
            (tmp / my / f"{v}.jpg").write_bytes((photos / truth / f"{v}.jpg").read_bytes())
        (tmp / "camera.json").write_bytes((photos / "camera.json").read_bytes())
        r = validate(my, OUT / "sim" / my, tmp, out / f"sim_{my}_vs_photo_{truth}")
        a_my = json.loads((OUT / "sim" / my / "analysis.json").read_text())["hem"]
        a_tr = json.loads((OUT / "sim" / truth / "analysis.json").read_text())["hem"]
        true_err = {v: ((a_my["front_mean_m"] if v == "front" else a_my["back_mean_m"]) -
                        (a_tr["front_mean_m"] if v == "front" else a_tr["back_mean_m"])) * 100 for v in ("front", "back")}
        rows.append({"simulation": my, "pseudo_photo_of": truth, "mean_iou": r["mean_iou"],
                     "views": {v: {"iou": r["views"][v]["iou"], "hem_error_cm": r["views"][v].get("hem_error_cm"),
                                   "true_3d_hem_difference_cm": true_err.get(v)} for v in r["views"]}})
    ident = rows[0]
    ok = ident["mean_iou"] > 0.97 and all(abs(ident["views"][v]["hem_error_cm"]) < 0.3 for v in ("front", "back"))
    for r in rows[1:]:
        for v in ("front", "back"):
            vv = r["views"][v]
            ok &= abs(vv["hem_error_cm"] - vv["true_3d_hem_difference_cm"]) < 0.5
    rep = {"stage": "validate_selftest", "pass": bool(ok),
           "criterion": "identity: IoU > 0.97, |hem error| < 0.3 cm; other sizes: measured hem error within 0.5 cm "
                        "of the true 3-D hem difference between the two simulations",
           "what_this_tests": "camera model, rendering, colour segmentation and the cm conversion, using pseudo-photos "
                              "rendered from simulations. It does NOT validate the simulation against reality: no "
                              "photos were provided.",
           "rows": rows}
    write_json(out / "validate_selftest.json", rep)
    for r in rows:
        print(f"  sim {r['simulation']} vs pseudo-photo of {r['pseudo_photo_of']:<4} mean IoU {r['mean_iou']:.3f}  " +
              "  ".join(f"{v}: hem err {vv['hem_error_cm']:+.2f} cm (true {vv['true_3d_hem_difference_cm']:+.2f})"
                        for v, vv in r["views"].items() if v in ("front", "back")))
    print("PASS" if ok else "FAIL", "->", rel(out / "validate_selftest.json"))
    return 0 if ok else 2


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--size")
    ap.add_argument("--sim", type=Path)
    ap.add_argument("--photos", type=Path, default=INPUTS / "photos")
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest(a.out or OUT / "validate_selftest")
    if not (a.photos / "camera.json").exists():
        print(f"MISSING: {rel(a.photos)}/camera.json and photos; nothing to validate (see the docstring for the protocol)")
        return 3
    r = validate(a.size, a.sim or OUT / "sim" / a.size, a.photos, a.out or OUT / "validate" / a.size)
    print(json.dumps({k: r.get(k) for k in ("mean_iou", "hem_error_cm")}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
