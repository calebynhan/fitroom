"""Compare a simulated garment with a photo of the owner wearing it (photo plan, step 1: the pose matched).

    .venv/bin/python fitsim/photo_compare.py PHOTO --pose fitsim/out/pose/<name>.json --sim fitsim/out/sim/<id> \
        [--name <name>] [--crop x0,y0,x1,y1]

Alignment uses the BODY only, never the shirt, so the shirt can be judged: the simulated body is turned and leaned like
the torso in the photo (pose.json `torso_vs_camera_deg`), projected orthographically from the front, and fitted with one
2-D similarity (scale, in-plane roll, shift) to the photo's two shoulder landmarks and the midpoint of its hip landmarks
(mean of the two pose models) against the rig's shoulder joints (upperarm heads) and the midpoint of its hip joints
(thigh heads). Hip width is left out: MediaPipe's "hips" sit much closer together than anatomical hip joints (0.53-0.58
of the shoulder width vs the rig's 0.69 on the family photo), while shoulder width and torso height give the same scale
within 0.5%. Residuals are reported; they include the orthographic approximation (a phone a few metres away; no
camera.json for this photo).

That default is BIASED (photo_selftest.py, 2026-12-01: on a render of the simulation itself, truth 0, it reports the
hem 3.3-9.2 cm too low). The pose models' hips sit 1-7.5 cm below the rig's hip joints and follow the shirt's hem
(~0.3 cm per cm), and their torso-lean reading barely depends on the true lean (reads 7-18 deg for true -8..18), while
a front hem ~19 cm ahead of the hip joints moves 3 cm in the image between 0 and 9.5 deg. Better: --fit shoulders
(scale from shoulder width, which the body is fitted to by tape), --anchors-from a photo_selftest.py output (the pose
models' landmarks on a render of the same simulation, like for like) and a perspective camera (--cam-height,
--cam-dist) placed from the photo's horizon; the hem then still depends on the camera distance (~1.2 cm per metre).

Measured the same way on the photo and on the render of the simulation (cm, through the fitted scale):
  * hem at the centre: along the torso's long axis, the first dark (trousers) pixel below the hips in the photo, the last
    garment pixel in the render (also 8 cm to each side of the axis); the front neckline at the centre the same way upward (shirt -> neck), and the two
    together as the shirt's front length on the body (independent of where the alignment puts the body vertically);
  * right sleeve end: along that arm's upper-arm line (photo: the pose models' shoulder -> elbow; render: the posed rig's
    shoulder joint -> elbow), where the shirt gives way to skin;
  * the shirt's outer edges at two heights (half way and 62% of the way from the shoulder line to the hip line), from
    the torso axis outward, on each side not hidden in the photo (--skip-edges);
  every scan stops at the first run of pixels that are not shirt (a neck in the chin's shadow is not "skin");
  * a sleeve only when the photo's pose trusts that arm.
Photo classes (CIELAB), relative to the shirt's own colour sampled on the torso axis: shirt = L > 45, a* within 7, b*
from 10 bluer to 18 yellower (a white tee runs from b* -22 in sky shade to -1 in sun on the family photo; a fixed chroma
limit cut it short; the boy's white tee beside it, b* -32 in shade, stays out), skin = chroma > 18 and a > 8,
trousers / dark = L < 30. Edges lower down than the waist are often covered by a neighbour's arm: check overlay.png. Outputs: fitsim/out/photo/<name>/compare.json (numbers only, committed) and
overlay.png / side_by_side.png (derived from the photo: gitignored, never committed).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, rel, write_json   # noqa: E402

SKIN_RGB = (0.80, 0.64, 0.52)


def load_srgb(path: Path) -> np.ndarray:
    """Photo as sRGB uint8, converted from its embedded colour profile (phones save Display P3)."""
    import io
    from PIL import Image, ImageCms, ImageOps
    im = Image.open(path)
    icc = im.info.get("icc_profile")
    im = ImageOps.exif_transpose(im).convert("RGB")
    if icc:
        src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        im = ImageCms.profileToProfile(im, src, ImageCms.createProfile("sRGB"), outputMode="RGB")
    return np.asarray(im)


def to_linear(c):
    c = np.asarray(c, float)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(np.asarray(c, float), 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)


def rot_x(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_z(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def similarity(src: np.ndarray, dst: np.ndarray):
    """Least-squares s, R (2x2), t with dst ~ s R src + t (Umeyama)."""
    ms, md = src.mean(0), dst.mean(0)
    a, b = src - ms, dst - md
    U, S, Vt = np.linalg.svd(b.T @ a / len(src))
    D = np.diag([1.0, np.sign(np.linalg.det(U @ Vt))])
    R = U @ D @ Vt
    s = float(np.trace(np.diag(S) @ D) / (a ** 2).sum(1).mean())
    return s, R, md - s * R @ ms


class View:
    """World (z up, x = wearer's left, y = back) -> photo pixels. Orthographic from the front by default; with cam_h and
    dist, a level pinhole camera at that height (m above the floor) and that distance (m in front of the pivot), the
    camera-plane coordinates being metres at the pivot's depth (so s stays pixels per metre there)."""

    def __init__(self, turn_deg, lean_deg, pivot, s, R, t, cam_h=None, dist=None):
        self.M = rot_z(np.radians(turn_deg)) @ rot_x(np.radians(lean_deg))
        self.pivot, self.s, self.R, self.t = pivot, s, R, t
        self.cam_h, self.dist = cam_h, dist

    def cam(self, v):
        w = (np.asarray(v, float) - self.pivot) @ self.M.T + self.pivot
        if self.dist is None:
            return np.stack([w[:, 0], -w[:, 2]], 1), w[:, 1]
        depth = w[:, 1] - (self.pivot[1] - self.dist)
        k = self.dist / depth
        return np.stack([(w[:, 0] - self.pivot[0]) * k, -(w[:, 2] - self.cam_h) * k], 1), depth - self.dist

    def px(self, v):
        p, _ = self.cam(v)
        return p @ (self.s * self.R).T + self.t


def render_scene(view: View, objs: list[dict], box):
    """Render objects in photo pixel space over box (x0, y0, x1, y1): (rgb, id buffer)."""
    import raster
    x0, y0, x1, y1 = box
    W, H = x1 - x0, y1 - y0
    out = []
    for o in objs:
        uv = view.px(o["v"]) - [x0, y0]
        _, depth = view.cam(o["v"])
        # fake world in which an orthographic camera reproduces those pixels exactly (depth scaled alike, so the
        # shading normals stay those of the real shape up to the in-plane roll)
        w = np.stack([uv[:, 0], depth * view.s, -uv[:, 1]], 1)
        out.append(dict(o, v=w))
    cam = {"position": [W / 2, -1e4, -H / 2], "target": [W / 2, 0.0, -H / 2], "focal_mm_35": None,
           "ortho_height_m": float(H), "width": W, "height": H}
    rgb, ids, _ = raster.render(out, cam, background=(255, 255, 255))
    return rgb, ids


def lab(img):
    import cv2
    L = cv2.cvtColor(img, cv2.COLOR_RGB2LAB).astype(float)
    return L[..., 0] * 100 / 255, L[..., 1] - 128, L[..., 2] - 128


def sample_line(cls: np.ndarray, p0, p1, n: int, half: int = 2) -> np.ndarray:
    """Majority class along p0 -> p1 (n samples, a (2*half+1)-px band across the line)."""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    d = (p1 - p0) / np.linalg.norm(p1 - p0)
    nrm = np.array([-d[1], d[0]])
    out = np.zeros(n, int)
    for i, t in enumerate(np.linspace(0, 1, n)):
        q = p0 + t * (p1 - p0)
        vals = []
        for k in range(-half, half + 1):
            x, y = (q + k * nrm).round().astype(int)
            if 0 <= y < cls.shape[0] and 0 <= x < cls.shape[1]:
                vals.append(cls[y, x])
        out[i] = np.bincount(vals, minlength=4).argmax() if vals else 0
    return out


def first_run(seq: np.ndarray, want, start: int = 0, run: int = 4):
    """Index of the first run of `run` samples in `want` at or after start."""
    m = np.isin(seq, want)
    for i in range(start, len(seq) - run + 1):
        if m[i:i + run].all():
            return i
    return None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("photo", type=Path)
    ap.add_argument("--pose", type=Path, required=True)
    ap.add_argument("--sim", type=Path, required=True)
    ap.add_argument("--body", type=Path, default=OUT / "body" / "body.npz")
    ap.add_argument("--name", default=None)
    ap.add_argument("--crop", default=None, help="x0,y0,x1,y1 region to render and show")
    ap.add_argument("--edge-levels", default=None, help="name=fraction from the shoulder line to the hip line, ...")
    ap.add_argument("--skip-edges", default="", help="sides whose torso edge is hidden in the photo: l, r or lr")
    ap.add_argument("--shirt-hex", default=None, help="the shirt's real colour (white reference for the skin tone)")
    ap.add_argument("--shirt-a", type=float, default=7.0, help="max |a*| difference from the sampled shirt colour")
    ap.add_argument("--shirt-b-shade", type=float, default=10.0, help="how much bluer (b*) than the sample still counts")
    ap.add_argument("--shirt-b-sun", type=float, default=18.0, help="how much yellower (b*) than the sample still counts")
    ap.add_argument("--lean", type=float, default=None, help="torso lean vs the camera, deg (default: the pose models' "
                    "reading, which photo_selftest.py found nearly uninformative)")
    ap.add_argument("--turn", type=float, default=None, help="torso turn vs the camera, deg (default: the models' reading)")
    ap.add_argument("--cam-height", type=float, default=None, help="perspective: camera height above the floor, m")
    ap.add_argument("--cam-dist", type=float, default=None, help="perspective: camera distance in front of the hips, m")
    ap.add_argument("--fit", choices=["shoulders+hips", "shoulders"], default="shoulders+hips",
                    help="anchors of the 2-D similarity: both shoulders and the hip midpoint, or the shoulders only "
                         "(scale from shoulder width, which the body is fitted to by tape)")
    ap.add_argument("--anchors-from", type=Path, default=None,
                    help="a photo_selftest.py output (same sim, same --lean/--turn): use where the pose models put the "
                         "landmarks on a render of the simulation instead of the rig's joints (like for like)")
    a = ap.parse_args(argv)
    from PIL import Image, ImageDraw, ImageOps
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from pose import pose_body

    P = json.loads(a.pose.read_text())
    name = a.name or P["name"]
    out = OUT / "photo" / name
    out.mkdir(parents=True, exist_ok=True)
    img = load_srgb(a.photo)
    body = dict(np.load(a.body, allow_pickle=True))
    sim = json.loads((a.sim / "sim.json").read_text())
    pose = (sim.get("settings") or {}).get("pose") or sim.get("pose") or P["pose"]
    dr = np.load(a.sim / "draped.npz")
    gv, gf = dr["v"], dr["f"]
    bv = dr["body_v"] if "body_v" in dr else pose_body(body, pose)[0]
    _, pinfo = pose_body(body, pose)
    names = list(body["bone_names"])
    heads = np.asarray(body["bone_heads"], float)
    joints = {"l_shoulder": heads[names.index("upperarm_l")], "r_shoulder": heads[names.index("upperarm_r")],
              "l_hip": heads[names.index("thigh_l")], "r_hip": heads[names.index("thigh_r")]}
    lm = {k: np.mean([P["landmarks_px"][k]["heavy"][:2], P["landmarks_px"][k]["lite"][:2]], axis=0)
          for k in P["landmarks_px"]}
    # hip WIDTH is defined differently (MediaPipe's hips sit ~30% closer together relative to the shoulders than the
    # rig's hip joints: 0.53-0.58 vs 0.69 on the family photo), so the hips enter the fit only as their midpoint
    joints["hip_mid"] = (joints["l_hip"] + joints["r_hip"]) / 2
    lm["hip_mid"] = (lm["l_hip"] + lm["r_hip"]) / 2
    keys = ["l_shoulder", "r_shoulder"] + (["hip_mid"] if a.fit == "shoulders+hips" else [])
    pivot = joints["hip_mid"]
    tv = dict(P["torso_vs_camera_deg"])
    view_source = "pose models' reading"
    if a.lean is not None or a.turn is not None:
        tv["lean"] = tv["lean"] if a.lean is None else a.lean
        tv["turn"] = tv["turn"] if a.turn is None else a.turn
        view_source = "given (--lean/--turn)"
    persp = {"cam_h": a.cam_height, "dist": a.cam_dist}
    if (a.cam_height is None) != (a.cam_dist is None):
        raise SystemExit("--cam-height and --cam-dist go together")
    if a.cam_dist is not None:
        view_source += f"; perspective camera {a.cam_height:g} m high, {a.cam_dist:g} m away"
    base = View(tv["turn"], tv["lean"], pivot, 1.0, np.eye(2), np.zeros(2), **persp)
    anchor_source = "rig joints (upperarm heads, thigh heads)"
    if a.anchors_from:
        st = json.loads((a.anchors_from / "selftest.json").read_text())
        tvs = st["true_view"]
        if (abs(tvs["lean_deg"] - tv["lean"]) > 1e-6 or abs(tvs["turn_deg"] - tv["turn"]) > 1e-6
                or tvs.get("cam_height_m") != a.cam_height or tvs.get("cam_dist_m") != a.cam_dist):
            raise SystemExit(f"{a.anchors_from}: rendered at {st['true_view']}, this comparison uses {tv}")
        SP = json.loads((a.anchors_from / "pose.json").read_text())
        slm = {k: np.mean([SP["landmarks_px"][k]["heavy"][:2], SP["landmarks_px"][k]["lite"][:2]], axis=0)
               for k in SP["landmarks_px"]}
        slm["hip_mid"] = (slm["l_hip"] + slm["r_hip"]) / 2
        s0, t0 = st["view"]["s"], np.array(st["view"]["t"])
        src = np.array([(slm[k] - t0) / s0 for k in keys])     # the render's landmarks in this view's camera plane
        anchor_source = f"pose models on a render of the simulation ({rel(a.anchors_from)})"
    else:
        src = base.cam(np.array([joints[k] for k in keys]))[0]
    dst = np.array([lm[k] for k in keys])
    s, R, t = similarity(src, dst)
    view = View(tv["turn"], tv["lean"], pivot, s, R, t, **persp)
    resid = src @ (s * R).T + t - dst
    hip_w = {"photo_cm": round(float(np.linalg.norm(lm["l_hip"] - lm["r_hip"])) * 100.0 / s, 2),
             "rig_joints_cm": round(float(np.linalg.norm(joints["l_hip"] - joints["r_hip"])) * 100.0, 2)}
    cm = 100.0 / s                                      # cm per photo pixel
    roll = float(np.degrees(np.arctan2(R[1, 0], R[0, 0])))

    sh_mid = (lm["l_shoulder"] + lm["r_shoulder"]) / 2
    hip_mid = (lm["l_hip"] + lm["r_hip"]) / 2
    # photo classes: 0 other, 1 shirt, 2 skin, 3 trousers / dark. The shirt's colour is sampled on the torso axis
    # (55% of the way from the shoulders to the hips), so shade on the shirt (a blue cast on a white tee) still counts
    # as shirt while a different white garment next to it (the boy's, b ~ -32 in shade) does not.
    L, A, B = lab(img)
    cx, cy = (sh_mid + 0.55 * (hip_mid - sh_mid)).round().astype(int)
    ref = np.array([np.median(A[cy - 15:cy + 16, cx - 15:cx + 16]), np.median(B[cy - 15:cy + 16, cx - 15:cx + 16])])
    cls = np.zeros(L.shape, int)
    # a light garment's colour slides along b* between sunlight (yellower) and sky shade (bluer): wide along b*,
    # narrow along a* (skin, even in shadow, has a* > 5)
    cls[(L > 45) & (np.abs(A - ref[0]) < a.shirt_a) & (B - ref[1] > -a.shirt_b_shade) & (B - ref[1] < a.shirt_b_sun)] = 1
    cls[(np.hypot(A, B) > 18) & (A > 8)] = 2
    cls[L < 30] = 3

    # skin colour for the render: the cheeks (usually the best-lit skin in a photo: between each eye and the mouth
    # corner below it), else lit skin on a trusted upper arm below the sleeve, else the default
    skin_rgb, skin_src = SKIN_RGB, "default"
    cheek = []
    if all(k in lm for k in ("l_eye", "r_eye", "mouth_l", "mouth_r")):
        r_ = max(6, int(0.18 * np.linalg.norm(lm["l_eye"] - lm["r_eye"])))
        for e, m_ in (("l_eye", "mouth_l"), ("r_eye", "mouth_r")):
            out_ = lm[e] - (lm["l_eye"] + lm["r_eye"]) / 2
            c = (0.45 * lm[e] + 0.55 * lm[m_] + 0.35 * out_).round().astype(int)
            patch = img[c[1] - r_:c[1] + r_ + 1, c[0] - r_:c[0] + r_ + 1].reshape(-1, 3)
            keep = cls[c[1] - r_:c[1] + r_ + 1, c[0] - r_:c[0] + r_ + 1].reshape(-1) == 2
            cheek.append(patch[keep])
        cheek = np.concatenate(cheek)
        if len(cheek) >= 50:
            skin_rgb = tuple(float(c) / 255 for c in np.median(cheek, axis=0))
            skin_src = f"photo (cheeks, {len(cheek)} px)"
    # brightness against the shirt, whose real colour is known: a face in shade is darker than the person's skin. Only
    # the luminance is corrected (one neutral gain in linear RGB = shirt's real luminance / as photographed); the hue
    # stays as the phone rendered the face. A full per-channel white balance from the shirt turned the family photo's
    # skin orange (R/G 1.68): phones process skin separately from the rest of the picture, so the shirt's blue sky
    # shade (0.57, 0.68, 0.79) says little about the face's colour.
    wb = None
    if a.shirt_hex and skin_src != "default":
        Y = np.array([0.2126, 0.7152, 0.0722])
        shirt_obs = np.median(img[cy - 15:cy + 16, cx - 15:cx + 16].reshape(-1, 3), axis=0) / 255
        true = np.array([int(a.shirt_hex.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)]) / 255
        gain = float(to_linear(true) @ Y / max(float(to_linear(shirt_obs) @ Y), 1e-4))
        raw = skin_rgb
        skin_rgb = tuple(float(c) for c in to_srgb(to_linear(raw) * gain))
        wb = {"shirt_hex": a.shirt_hex, "shirt_as_photographed": [round(float(c), 3) for c in shirt_obs],
              "luminance_gain": round(gain, 3), "skin_as_photographed": [round(c, 3) for c in raw],
              "method": "neutral luminance gain only; hue as photographed"}
    for s_ in (("r", "l") if skin_src == "default" else ()):
        if P["pose"]["arms"][s_]["upper_dir"] is None:
            continue
        p0, p1 = lm[f"{s_}_shoulder"], lm[f"{s_}_elbow"]
        pts = [(p0 + (p1 - p0) * t_).round().astype(int) for t_ in np.linspace(0.8, 1.0, 40)]
        px = np.array([img[y, x] for x, y in pts if cls[y, x] == 2])
        if len(px) >= 10:
            skin_rgb = tuple(float(c) / 255 for c in np.median(px, axis=0))
            skin_src = f"photo ({'right' if s_ == 'r' else 'left'} upper arm, {len(px)} px)"
            break

    # render the simulation over the photo's frame
    H, W = img.shape[:2]
    box = tuple(int(v) for v in a.crop.split(",")) if a.crop else (0, 0, W, H)
    rgb, ids = render_scene(view, [{"v": bv, "f": body["f"], "color": skin_rgb, "id": 0, "smooth": True},
                                   {"v": gv, "f": gf, "color": (0.94, 0.93, 0.89), "id": 1, "smooth": True}], box)
    gmask = np.zeros((H, W), bool)
    gmask[box[1]:box[3], box[0]:box[2]] = ids == 1
    scls = np.zeros((H, W), int)
    scls[box[1]:box[3], box[0]:box[2]][ids == 1] = 1
    scls[box[1]:box[3], box[0]:box[2]][ids == 0] = 2

    down = (hip_mid - sh_mid) / np.linalg.norm(hip_mid - sh_mid)
    res = {}

    # hem along lines parallel to the torso axis below the hips: at the centre and 8 cm to each side
    across = (lm["r_shoulder"] - lm["l_shoulder"]) / np.linalg.norm(lm["r_shoulder"] - lm["l_shoulder"])
    across = across - (across @ down) * down
    across /= np.linalg.norm(across)                    # toward the wearer's right (image left)
    for key, off_cm in (("hem_centre", 0.0), ("hem_r8", 8.0), ("hem_l8", -8.0)):
        if key == "hem_l8" and "l" in a.skip_edges:
            res[key] = {"skipped": "hidden in the photo (--skip-edges)"}
            continue
        start = hip_mid + across * (off_cm / cm)
        far = start + down * (40 / cm)                  # 40 cm below the hip line
        n = int(np.linalg.norm(far - start))
        ph = sample_line(cls, start, far, n)
        sm = sample_line(scls, start, far, n)
        i_ph = first_run(ph, [3], 0, 5)
        i_sm = first_run(sm, [0, 2], 0, 3)
        if i_ph is not None and i_sm is not None:
            res[key] = {"photo_cm_below_hip_line": round(i_ph * cm, 2), "sim_cm_below_hip_line": round(i_sm * cm, 2),
                        "sim_minus_photo_cm": round((i_sm - i_ph) * cm, 2),
                        "photo_px": (start + down * i_ph).round(1).tolist(),
                        "sim_px": (start + down * i_sm).round(1).tolist()}

    # hem profile across the shirt (every 2 cm from 14 cm right to 14 cm left of the axis): its curve shows how far the
    # front stands off the body when the camera is above (a forward hem centre looks lower than the sides)
    prof = []
    for off_cm in range(-14, 15, 2):
        side = "r" if off_cm > 0 else ("l" if off_cm < 0 else "c")
        if side in a.skip_edges and abs(off_cm) > 8:
            continue
        start = hip_mid + across * (off_cm / cm)
        far = start + down * (40 / cm)
        n = int(np.linalg.norm(far - start))
        i_ph = first_run(sample_line(cls, start, far, n), [3], 0, 5)
        i_sm = first_run(sample_line(scls, start, far, n), [0, 2], 0, 3)
        if i_ph is not None and i_sm is not None:
            prof.append({"right_of_axis_cm": off_cm, "photo_cm_below_hip_line": round(i_ph * cm, 2),
                         "sim_cm_below_hip_line": round(i_sm * cm, 2)})
    res["hem_profile"] = {"points": prof, "note": "not a single number; sim_minus_photo per point = sim - photo"}

    # front neckline at the centre: from the shoulder line up the torso axis, where the shirt gives way to the neck
    top = sh_mid - down * (15 / cm)
    n = int(np.linalg.norm(top - sh_mid))
    ph = sample_line(cls, sh_mid, top, n)
    sm = sample_line(scls, sh_mid, top, n)
    i_ph = first_run(ph, [0, 2, 3], 0, 5)              # the neck above a collar is often in the chin's shadow
    i_sm = first_run(sm, [2, 0], 0, 3)
    if i_ph is not None and i_sm is not None:
        res["collar_centre"] = {"photo_cm_above_shoulder_line": round(i_ph * cm, 2),
                                "sim_cm_above_shoulder_line": round(i_sm * cm, 2),
                                "sim_minus_photo_cm": round((i_ph - i_sm) * cm, 2),
                                "photo_px": (sh_mid - down * i_ph).round(1).tolist(),
                                "sim_px": (sh_mid - down * i_sm).round(1).tolist()}
        if "hem_centre" in res:
            hc = res["hem_centre"]
            res["front_length_on_body"] = {
                "photo_cm": round(i_ph * cm + float(np.linalg.norm(hip_mid - sh_mid)) * cm + hc["photo_cm_below_hip_line"], 2),
                "sim_cm": round(i_sm * cm + float(np.linalg.norm(hip_mid - sh_mid)) * cm + hc["sim_cm_below_hip_line"], 2)}
            fl = res["front_length_on_body"]
            fl["sim_minus_photo_cm"] = round(fl["sim_cm"] - fl["photo_cm"], 2)

    # right sleeve end along the upper-arm line
    arm_trusted = {s_: P["pose"]["arms"][s_]["upper_dir"] is not None for s_ in ("l", "r")}
    for s_ in ("r", "l"):
        if not arm_trusted[s_]:
            res[f"sleeve_{s_}"] = {"skipped": "arm not trusted in the photo (hidden)"}
            continue
        p0, p1 = lm[f"{s_}_shoulder"], lm[f"{s_}_elbow"]
        n = int(np.linalg.norm(p1 - p0))
        ph = sample_line(cls, p0, p1, n)
        i_ph = first_run(ph, [0, 2, 3], int(0.3 * n), 5)
        q0, q1 = view.px(np.array([pinfo[s_]["shoulder_m"], pinfo[s_]["elbow_m"]]))
        m = int(np.linalg.norm(q1 - q0))
        sm = sample_line(scls, q0, q1, m)
        i_sm = first_run(sm, [2], int(0.3 * m), 3)
        if i_ph is not None and i_sm is not None:
            res[f"sleeve_{s_}"] = {
                "photo_cm_from_shoulder": round(i_ph * cm, 2), "sim_cm_from_shoulder": round(i_sm * cm, 2),
                "sim_minus_photo_cm": round((i_sm - i_ph) * cm, 2),
                "photo_fraction_of_upper_arm": round(i_ph / n, 3), "sim_fraction_of_upper_arm": round(i_sm / m, 3),
                "photo_px": (p0 + (p1 - p0) * i_ph / n).round(1).tolist(),
                "sim_px": (q0 + (q1 - q0) * i_sm / m).round(1).tolist(),
                "upper_arm_px": {"photo": round(float(n), 1), "sim": round(float(m), 1)}}

    # outer edges of the shirt, from the torso axis outward
    levels = {"below_sleeve": 0.5, "waist": 0.62}
    if a.edge_levels:
        levels = {k: float(v) for k, v in (x.split("=") for x in a.edge_levels.split(","))}
    for lab_, frac in levels.items():
        c = sh_mid + (hip_mid - sh_mid) * frac
        for s_, sgn in (("r", 1.0), ("l", -1.0)):
            if s_ in a.skip_edges:
                res[f"edge_{s_}_{lab_}"] = {"skipped": "hidden in the photo (--skip-edges)"}
                continue
            e = c + sgn * across * (40 / cm)
            n = int(np.linalg.norm(e - c))
            ph = sample_line(cls, c, e, n)
            sm = sample_line(scls, c, e, n)
            i_ph = first_run(ph, [0, 2, 3], 0, 4)
            i_sm = first_run(sm, [0, 2], 0, 3)
            if i_ph is not None and i_sm is not None:
                res[f"edge_{s_}_{lab_}"] = {"photo_cm_from_axis": round(i_ph * cm, 2),
                                            "sim_cm_from_axis": round(i_sm * cm, 2),
                                            "sim_minus_photo_cm": round((i_sm - i_ph) * cm, 2),
                                            "photo_px": (c + sgn * across * i_ph).round(1).tolist(),
                                            "sim_px": (c + sgn * across * i_sm).round(1).tolist()}

    doc = {"stage": "photo_compare", "name": name, "sim": rel(a.sim), "pose_json": rel(a.pose),
           "pose_used": pose, "alignment": {"fit": keys, "anchors": anchor_source, "view_source": view_source,
                                            "cm_per_px": round(cm, 4), "roll_deg": round(roll, 2),
                                            "turn_deg": tv["turn"], "lean_deg": tv["lean"],
                                            "landmark_residual_cm": {k: round(float(np.linalg.norm(r)) * cm, 2)
                                                                     for k, r in zip(keys, resid)},
                                            "rms_residual_cm": round(float(np.sqrt((resid ** 2).sum(1).mean())) * cm, 2),
                                            "hip_width_not_fitted": hip_w},
           "measures": res, "render_skin": {"rgb": [round(c, 3) for c in skin_rgb], "source": skin_src,
                                                 "white_balance": wb},
           "photo_classes": {"shirt": f"L > 45, a* within {a.shirt_a} and b* from -{a.shirt_b_shade} to "
                                                       f"+{a.shirt_b_sun} of {[round(float(c), 1) for c in ref]} "
                                                       "(sampled on the torso)",
                                              "skin": "chroma > 18 and a > 8", "trousers": "L < 30"},
           "note": "Orthographic, no camera.json: about +-1 cm. The photo is not stored; images derived from it "
                   "(overlay.png, side_by_side.png) are gitignored."}
    write_json(out / "compare.json", doc)

    # images (local only)
    x0, y0, x1, y1 = box
    crop = Image.fromarray(img[y0:y1, x0:x1].copy())
    ov = crop.copy().convert("RGBA")
    edge = gmask[y0:y1, x0:x1]
    import cv2
    cnts, _ = cv2.findContours(edge.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    d = ImageDraw.Draw(ov)
    for c_ in cnts:
        pts = [tuple(p[0]) for p in c_]
        if len(pts) > 2:
            d.line(pts + [pts[0]], fill=(142, 42, 33, 255), width=3)
    for k, r in res.items():
        if "photo_px" in r:
            for key, col in (("photo_px", (17, 17, 17, 255)), ("sim_px", (142, 42, 33, 255))):
                x, y = r[key][0] - x0, r[key][1] - y0
                d.ellipse([x - 7, y - 7, x + 7, y + 7], outline=col, width=3)
    for k in ["l_shoulder", "r_shoulder", "l_hip", "r_hip", "hip_mid"]:
        x, y = lm[k] - [x0, y0]
        d.line([(x - 9, y), (x + 9, y)], fill=(139, 126, 102, 255), width=2)
        d.line([(x, y - 9), (x, y + 9)], fill=(139, 126, 102, 255), width=2)
    ov.convert("RGB").save(out / "overlay.png")
    sbs = Image.new("RGB", (crop.width * 2 + 16, crop.height), "white")
    sbs.paste(crop, (0, 0))
    sbs.paste(Image.fromarray(rgb), (crop.width + 16, 0))
    sbs.save(out / "side_by_side.png")

    print(f"  alignment: {cm:.3f} cm/px, roll {roll:+.1f} deg, landmark residual rms {doc['alignment']['rms_residual_cm']} cm")
    for k, r in res.items():
        if "sim_minus_photo_cm" in r:
            print(f"  {k:<20} sim - photo {r['sim_minus_photo_cm']:+.1f} cm"
                  + ("  (+ = sim lower)" if k.startswith(("hem", "collar")) else ""))
        else:
            print(f"  {k:<20} {r}")
    print(f"  -> {rel(out / 'compare.json')} (+ overlay.png, side_by_side.png: local only)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
