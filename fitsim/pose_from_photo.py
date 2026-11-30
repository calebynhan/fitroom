"""Natural pose from a photo: body landmarks -> arm directions in the body's frame -> pose.json for simulate.py.

    .venv/bin/python fitsim/pose_from_photo.py PHOTO --name family_photo [--crop x0,y0,x1,y1] [--near x,y]

Runs locally on the owner's machine/session; the photo is read, never copied or stored, and pose.json keeps only joint
directions, image positions of the joints and confidences (no pixels).

Landmarks come from two MediaPipe Pose Landmarker models (Apache-2.0): "heavy" (downloaded once into
assets/mediapipe/, SHA-256 pinned below) and "lite" (the model the app already ships, web/public/pose/). Arms are often
half hidden (behind another person, in a pocket), and MediaPipe still places every joint, so a joint is trusted only
when it is reliable in a way that can be checked:
  * an elbow (-> upper-arm direction) when both models put it within AGREE (5%) of the shoulder-to-hip length of each
    other in the image, or when either model's visibility is >= VISIBLE (0.8);
  * a wrist (-> forearm direction) under the same rule, and only when the elbow is trusted.
An untrusted upper arm falls back to the default stance (12 deg from vertical) and an untrusted forearm to a relaxed
15 deg elbow bend; pose.json says which. A trusted segment's outward angle is measured in the image against the torso's
long axis (both models' joints, averaged): two models can agree on where a joint is in the picture and still disagree
by 14 deg on its 3-D direction (family photo, right arm: heavy 5 deg, lite 19 deg from vertical). Its forward/back angle
comes from the models' 3-D world landmarks in the torso's frame (x = toward the left shoulder, z = hips -> shoulders,
y = back), averaged, with both values reported: a front photo barely shows it. The torso frame keeps a torso turned or
leaning toward the camera out of the arm angles; the torso's turn and lean relative to the
camera are reported for camera matching. MediaPipe world coordinates are metres, hip-centred, x to the image's right,
y down, z away from the camera; pipeline space is (x, z, -y) of that (x = the wearer's left for a person facing the
camera, z up, y back). Depth is the least reliable part of a single photo: the forward/back component of an arm
direction is reported separately.
"""
from __future__ import annotations

import argparse
import hashlib
import sys
import urllib.request
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, rel, write_json   # noqa: E402

LITE = ROOT / "web" / "public" / "pose" / "pose_landmarker_lite.task"
HEAVY = ROOT / "assets" / "mediapipe" / "pose_landmarker_heavy.task"
HEAVY_URL = ("https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/"
             "pose_landmarker_heavy.task")
HEAVY_SHA256 = "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b"
AGREE = 0.05
VISIBLE = 0.8
DEFAULT_ARM_DEG = 12.0
DEFAULT_ELBOW_DEG = 15.0
LM = {"nose": 0, "l_eye": 2, "r_eye": 5, "mouth_l": 9, "mouth_r": 10, "l_shoulder": 11, "r_shoulder": 12, "l_elbow": 13, "r_elbow": 14, "l_wrist": 15, "r_wrist": 16,
      "l_hip": 23, "r_hip": 24}


def heavy_model() -> Path:
    if not HEAVY.exists():
        HEAVY.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(HEAVY_URL, timeout=120) as r:
            HEAVY.write_bytes(r.read())
    h = hashlib.sha256(HEAVY.read_bytes()).hexdigest()
    if h != HEAVY_SHA256:
        raise SystemExit(f"{rel(HEAVY)}: SHA-256 {h} is not the pinned {HEAVY_SHA256} (upstream changed?)")
    return HEAVY


def load_photo(photo: Path, crop=None):
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(photo)).convert("RGB")
    off = (0, 0)
    if crop:
        im = im.crop(crop)
        off = crop[:2]
    return np.ascontiguousarray(np.asarray(im)), off


def detect(arr: np.ndarray, model: Path, off, near=None) -> dict:
    """One person's landmarks: {name: (image xy in the full photo, visibility, pipeline-space world xyz)}."""
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision
    opts = vision.PoseLandmarkerOptions(
        base_options=mpt.BaseOptions(model_asset_path=str(model), delegate=mpt.BaseOptions.Delegate.CPU),
        running_mode=vision.RunningMode.IMAGE, num_poses=4, min_pose_detection_confidence=0.3)
    with vision.PoseLandmarker.create_from_options(opts) as det:
        res = det.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=arr))
    if not res.pose_landmarks:
        raise SystemExit(f"{model.name}: no person found")
    H, W = arr.shape[:2]

    def px(k, i):
        p = res.pose_landmarks[k][i]
        return np.array([p.x * W + off[0], p.y * H + off[1]])
    k = 0 if near is None else min(range(len(res.pose_landmarks)), key=lambda i: np.linalg.norm(px(i, 0) - near))
    out = {}
    for name, i in LM.items():
        w = res.pose_world_landmarks[k][i]
        out[name] = {"xy": px(k, i), "vis": float(res.pose_landmarks[k][i].visibility),
                     "world": np.array([w.x, w.z, -w.y])}
    out["_people"] = len(res.pose_landmarks)
    return out


def unit(v):
    return np.asarray(v, float) / max(float(np.linalg.norm(v)), 1e-12)


def torso_frame(L: dict) -> np.ndarray:
    """Rows = the torso's x (toward the left shoulder), y (back), z (hips -> shoulders) in pipeline space."""
    sh = (L["l_shoulder"]["world"] + L["r_shoulder"]["world"]) / 2
    hp = (L["l_hip"]["world"] + L["r_hip"]["world"]) / 2
    x = unit(L["l_shoulder"]["world"] - L["r_shoulder"]["world"])
    z = unit(sh - hp)
    z = unit(z - (z @ x) * x)
    return np.array([x, np.cross(z, x), z])


def trusted(models: list[dict], joint: str, scale: float) -> tuple[bool, dict]:
    xy = [m[joint]["xy"] for m in models]
    vis = [m[joint]["vis"] for m in models]
    gap = float(np.linalg.norm(xy[0] - xy[1])) / scale
    ok = gap <= AGREE or max(vis) >= VISIBLE
    return ok, {"image_gap_frac": round(gap, 4), "visibility": [round(v, 3) for v in vis],
                "xy": [[round(float(c), 1) for c in p] for p in xy], "trusted": bool(ok)}


def angles(u: np.ndarray, side: str) -> dict:
    out = 1.0 if side == "l" else -1.0
    return {"from_vertical_deg": round(float(np.degrees(np.arccos(np.clip(-u[2], -1, 1)))), 2),
            "outward_deg": round(float(np.degrees(np.arctan2(out * u[0], -u[2]))), 2),
            "forward_deg": round(float(np.degrees(np.arctan2(-u[1], -u[2]))), 2)}


def image_angle(m: dict, a: str, b: str, side: str) -> float:
    """Outward angle (deg) of segment a -> b from the torso's long axis in the image (shoulders' midpoint above the
    hips' midpoint), positive away from the body. In a front photo this is the reliable part of an arm's direction."""
    down = (m["l_hip"]["xy"] + m["r_hip"]["xy"]) / 2 - (m["l_shoulder"]["xy"] + m["r_shoulder"]["xy"]) / 2
    down = unit(down)
    across = unit(m["l_shoulder"]["xy"] - m["r_shoulder"]["xy"])    # toward the wearer's left
    across = unit(across - (across @ down) * down)
    u = m[b]["xy"] - m[a]["xy"]
    out = (u @ across) * (1.0 if side == "l" else -1.0)
    return float(np.degrees(np.arctan2(out, u @ down)))


def direction(outward_deg: float, forward_deg: float, side: str) -> np.ndarray:
    """Unit vector in the body frame (x = wearer's left, y = back, z = up) from outward / forward angles off vertical."""
    sgn = 1.0 if side == "l" else -1.0
    return unit([sgn * np.tan(np.radians(outward_deg)), -np.tan(np.radians(forward_deg)), -1.0])


def arm_pose(models: list[dict]) -> dict:
    """Outward angles come from the image (both models' joints, averaged); forward/back from the models' 3-D world
    landmarks in the torso's frame (averaged; a front photo barely shows it, so the spread is reported)."""
    frames = [torso_frame(m) for m in models]
    scale = float(np.mean([np.linalg.norm((m["l_shoulder"]["xy"] + m["r_shoulder"]["xy"]) / 2 -
                                          (m["l_hip"]["xy"] + m["r_hip"]["xy"]) / 2) for m in models]))
    arms, report = {}, {}
    for s in ("l", "r"):
        e_ok, e_rep = trusted(models, f"{s}_elbow", scale)
        w_ok, w_rep = trusted(models, f"{s}_wrist", scale)
        w_ok = w_ok and e_ok
        segs = {}
        for key, a, b, ok in (("upper", "shoulder", "elbow", e_ok), ("fore", "elbow", "wrist", w_ok)):
            outs = [image_angle(m, f"{s}_{a}", f"{s}_{b}", s) for m in models]
            fwds = [angles(F @ unit(m[f"{s}_{b}"]["world"] - m[f"{s}_{a}"]["world"]), s)["forward_deg"]
                    for F, m in zip(frames, models)]
            seg = {"outward_deg_image": [round(o, 2) for o in outs], "forward_deg_3d": [round(f, 2) for f in fwds],
                   "image_length_over_torso": [round(float(np.linalg.norm(m[f"{s}_{b}"]["xy"] - m[f"{s}_{a}"]["xy"]))
                                                     / scale, 4) for m in models]}
            if ok:
                u = direction(float(np.mean(outs)), float(np.mean(fwds)), s)
                seg.update({"used": angles(u, s), "dir": [round(float(c), 5) for c in u]})
            segs[key] = seg
        arms[s] = {"upper_dir": segs["upper"].get("dir"), "fore_dir": segs["fore"].get("dir"),
                   "forward_uncertain": True}
        report[s] = {"elbow": e_rep, "wrist": w_rep, "upper_arm": segs["upper"], "forearm": segs["fore"],
                     "upper_arm_source": "photo" if e_ok else f"default {DEFAULT_ARM_DEG:g} deg (elbow not trusted)",
                     "forearm_source": "photo" if w_ok else f"relaxed {DEFAULT_ELBOW_DEG:g} deg bend (wrist not trusted)"}
    F = np.mean(frames, axis=0)
    yaw = float(np.degrees(np.arctan2(F[0][1], F[0][0])))      # + = left shoulder further from the camera
    lean = float(np.degrees(np.arctan2(-F[2][1], F[2][2])))     # + = shoulders toward the camera
    roll = float(np.degrees(np.arctan2(F[0][2], F[0][0])))      # + = left shoulder higher
    return {"pose": {"arm_from_vertical_deg": DEFAULT_ARM_DEG, "elbow_bend_deg": DEFAULT_ELBOW_DEG, "arms": arms},
            "arms": report, "torso_vs_camera_deg": {"turn": round(yaw, 2), "lean": round(lean, 2),
                                                    "roll": round(roll, 2)}, "torso_px": round(scale, 1)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("photo", type=Path)
    ap.add_argument("--name", default="photo")
    ap.add_argument("--near", default=None, help="x,y pixel near the person's nose (several people in the photo)")
    ap.add_argument("--crop", default=None, help="x0,y0,x1,y1 to limit detection")
    ap.add_argument("--out", type=Path, default=None)
    a = ap.parse_args(argv)
    near = np.array([float(v) for v in a.near.split(",")]) if a.near else None
    crop = tuple(int(v) for v in a.crop.split(",")) if a.crop else None
    arr, off = load_photo(a.photo, crop)
    models = [detect(arr, heavy_model(), off, near), detect(arr, LITE, off, near)]
    res = arm_pose(models)
    landmarks = {n: {"heavy": [round(float(c), 1) for c in models[0][n]["xy"]] + [round(models[0][n]["vis"], 3)],
                     "lite": [round(float(c), 1) for c in models[1][n]["xy"]] + [round(models[1][n]["vis"], 3)]}
                 for n in LM}
    doc = {"stage": "pose_from_photo", "name": a.name, "crop": crop,
           "people_detected": [models[0]["_people"], models[1]["_people"]],
           "models": {"heavy": f"{HEAVY.name} sha256 {HEAVY_SHA256[:12]}", "lite": rel(LITE)},
           "rule": f"joint trusted when the two models agree within {AGREE:.0%} of the shoulder-hip length in the image, "
                   f"or either model's visibility >= {VISIBLE}",
           **res, "landmarks_px": landmarks,
           "note": "The photo is not stored. The torso's turn/lean/roll are camera matching, not applied to the pose."}
    out = a.out or OUT / "pose" / f"{a.name}.json"
    write_json(out, doc)
    for s, label in (("r", "right"), ("l", "left")):
        r = res["arms"][s]
        e = r["elbow"]
        u = r["upper_arm"]
        if "used" not in u:
            print(f"  {label} upper arm: elbow NOT trusted (models {e['image_gap_frac']:.1%} apart, visibility "
                  f"{e['visibility']}) -> default {DEFAULT_ARM_DEG:g} deg")
        else:
            print(f"  {label} upper arm: outward {u['used']['outward_deg']:.1f} deg (image: {u['outward_deg_image']}), "
                  f"forward {u['used']['forward_deg']:.1f} deg (3-D: {u['forward_deg_3d']}, uncertain); elbow models "
                  f"{e['image_gap_frac']:.1%} apart")
        print(f"  {label} forearm: {r['forearm_source']}")
    t = res["torso_vs_camera_deg"]
    print(f"  torso vs camera: turn {t['turn']:+.1f}, lean {t['lean']:+.1f}, roll {t['roll']:+.1f} deg -> {rel(out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
