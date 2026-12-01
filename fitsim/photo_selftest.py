"""Is the photo comparison itself biased? Render a simulation as a photo whose answer is known (the shirt IS the
simulated shirt, so every sim-minus-photo difference should be 0), then run the same pose models (pose_from_photo.py)
and the same comparison (photo_compare.py) on it.

    .venv/bin/python fitsim/photo_selftest.py [--sim fitsim/out/sim/snowpeak_s] [--lean 0] [--turn 0]
        [--below-hips-cm 28] [--name lean0]

The render: whole body, orthographic, the given turn/lean (the true camera), skin in the colour photo_compare took
from the photo, dark trousers on the legs, a grass-green background (not shirt-coloured, like the family photo's),
cropped like the family photo's detection crop (head to 28 cm below the hip joints) unless --below-hips-cm is 0.
Reports where the pose models put the shoulders and hips against the rig's joints (the alignment's anchors), the
torso lean they read against the true one, and the comparison's sim-minus-photo numbers (the method's own bias).
Writes fitsim/out/photo_selftest/<name>/ (synthetic.png: a render of the simulation, no photo in it; pose.json;
selftest.json) and fitsim/out/photo/selftest_<name>/ (photo_compare's output).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, rel, write_json   # noqa: E402

TROUSERS = (0.07, 0.08, 0.11)
GRASS = (0.36, 0.52, 0.25)


def body_colours(body: dict, skin, trousers=TROUSERS) -> np.ndarray:
    names = list(body["bone_names"])
    w = np.asarray(body["skin_weights"], float)
    leg = sum(w[:, names.index(n)] for n in names if n.startswith(("thigh", "calf", "foot", "ball")))
    pelvis = w[:, names.index("pelvis")] * (np.asarray(body["v"])[:, 2] < 1.0)
    return np.where(((leg + pelvis) > 0.5)[:, None], np.asarray(trousers, float), np.asarray(skin, float))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sim", type=Path, default=OUT / "sim" / "snowpeak_s")
    ap.add_argument("--body", type=Path, default=OUT / "body" / "body.npz")
    ap.add_argument("--lean", type=float, default=0.0, help="true torso lean vs the camera, deg (+ = shoulders toward)")
    ap.add_argument("--turn", type=float, default=0.0)
    ap.add_argument("--cam-height", type=float, default=None, help="perspective: camera height above the floor, m")
    ap.add_argument("--cam-dist", type=float, default=None, help="perspective: camera distance in front of the hips, m")
    ap.add_argument("--cm-per-px", type=float, default=0.062, help="the family photo's scale")
    ap.add_argument("--below-hips-cm", type=float, default=28.0, help="crop this far below the hip joints (0 = none)")
    ap.add_argument("--skin", default=None, help="r,g,b 0..1 (default: the family photo comparison's render skin)")
    ap.add_argument("--name", default=None)
    a = ap.parse_args(argv)
    import photo_compare as PC
    import pose_from_photo as PF
    from PIL import Image

    name = a.name or f"lean{a.lean:g}" + ("" if a.below_hips_cm else "_full")
    out = OUT / "photo_selftest" / name
    out.mkdir(parents=True, exist_ok=True)
    body = dict(np.load(a.body, allow_pickle=True))
    dr = np.load(a.sim / "draped.npz")
    gv, gf, bv = dr["v"], dr["f"], dr["body_v"]
    if a.skin:
        skin = tuple(float(c) for c in a.skin.split(","))
    else:
        cmp_ = OUT / "photo" / "family_photo_default_pose" / "compare.json"
        skin = tuple(json.loads(cmp_.read_text())["render_skin"]["rgb"]) if cmp_.exists() else (0.73, 0.52, 0.45)

    names = list(body["bone_names"])
    heads = np.asarray(body["bone_heads"], float)
    joints = {"l_shoulder": heads[names.index("upperarm_l")], "r_shoulder": heads[names.index("upperarm_r")],
              "l_hip": heads[names.index("thigh_l")], "r_hip": heads[names.index("thigh_r")]}
    joints["hip_mid"] = (joints["l_hip"] + joints["r_hip"]) / 2
    s = 100.0 / a.cm_per_px
    persp = {"cam_h": a.cam_height, "dist": a.cam_dist}
    v0 = PC.View(a.turn, a.lean, joints["hip_mid"], s, np.eye(2), np.zeros(2), **persp)
    allp = v0.px(np.vstack([bv, gv]))
    margin = 60
    t = margin - allp.min(0)
    view = PC.View(a.turn, a.lean, joints["hip_mid"], s, np.eye(2), t, **persp)
    W, H = (allp.max(0) - allp.min(0) + 2 * margin).astype(int)
    rgb, ids = PC.render_scene(view, [{"v": bv, "f": body["f"], "color": body_colours(body, skin), "id": 0,
                                       "smooth": True},
                                      {"v": gv, "f": gf, "color": (0.94, 0.93, 0.89), "id": 1, "smooth": True}],
                               (0, 0, W, H))
    rgb = rgb.copy()
    rgb[ids < 0] = (np.asarray(GRASS) * 255).astype(np.uint8)
    truth = {k: view.px(joints[k][None])[0] for k in joints}
    if a.below_hips_cm:
        H = int(truth["hip_mid"][1] + a.below_hips_cm / a.cm_per_px)
        rgb = rgb[:H]
    png = out / "synthetic.png"
    Image.fromarray(rgb).save(png)

    pose_json = out / "pose.json"
    PF.main([str(png), "--name", f"selftest_{name}", "--out", str(pose_json)])
    P = json.loads(pose_json.read_text())
    lm = {k: np.mean([P["landmarks_px"][k]["heavy"][:2], P["landmarks_px"][k]["lite"][:2]], axis=0)
          for k in P["landmarks_px"]}
    lm["hip_mid"] = (lm["l_hip"] + lm["r_hip"]) / 2
    per_model = {m: {k: np.array(P["landmarks_px"][k][m][:2]) for k in ("l_shoulder", "r_shoulder", "l_hip", "r_hip")}
                 for m in ("heavy", "lite")}
    for m in per_model.values():
        m["hip_mid"] = (m["l_hip"] + m["r_hip"]) / 2
    # offsets in cm in the image: + down = lower than the rig's joint; + out = toward that side's outside
    anchors = {}
    for k in ("l_shoulder", "r_shoulder", "hip_mid", "l_hip", "r_hip"):
        out_sign = {"l": 1.0, "r": -1.0}.get(k[0], 0.0)    # the wearer's left is image right
        def off(p):
            d = (p - truth[k]) * a.cm_per_px
            return {"down_cm": round(float(d[1]), 2), "out_cm": round(float(d[0] * out_sign), 2) if out_sign else
                    round(float(d[0]), 2)}
        anchors[k] = dict(off(lm[k]), heavy=off(per_model["heavy"][k]), lite=off(per_model["lite"][k]))

    cmp_name = f"selftest_{name}"
    PC.main([str(png), "--pose", str(pose_json), "--sim", str(a.sim), "--name", cmp_name, "--shirt-hex", "F2F0E8",
             "--body", str(a.body)] + (["--cam-height", str(a.cam_height), "--cam-dist", str(a.cam_dist)]
                                       if a.cam_dist is not None else []))
    C = json.loads((OUT / "photo" / cmp_name / "compare.json").read_text())
    bias = {k: r["sim_minus_photo_cm"] for k, r in C["measures"].items() if "sim_minus_photo_cm" in r}
    doc = {"stage": "photo_selftest", "name": name, "sim": rel(a.sim), "true_view": {"turn_deg": a.turn,
                                                                                    "lean_deg": a.lean,
                                                                                    "cam_height_m": a.cam_height,
                                                                                    "cam_dist_m": a.cam_dist},
           "crop_below_hip_joints_cm": a.below_hips_cm or None, "skin_rgb": skin,
           "pose_models_read": P["torso_vs_camera_deg"],
           "anchor_offsets_vs_rig_joints": anchors,
           "comparison_bias_sim_minus_photo_cm": bias,
           "comparison_alignment": C["alignment"],
           "view": {"s": s, "t": [float(c) for c in t], "pivot": [float(c) for c in joints["hip_mid"]]},
           "note": "The synthetic photo is the simulation itself, so every comparison number should be 0; what is "
                   "not 0 is the method's bias (pose models on this body + orthographic alignment)."}
    write_json(out / "selftest.json", doc)
    print(f"  true lean {a.lean:+.1f}, models read {P['torso_vs_camera_deg']}")
    for k, v in anchors.items():
        print(f"  {k:<11} models vs rig joint: {v['down_cm']:+.2f} cm down, {v['out_cm']:+.2f} cm out "
              f"(heavy {v['heavy']['down_cm']:+.2f}, lite {v['lite']['down_cm']:+.2f} down)")
    for k, v in bias.items():
        print(f"  bias {k:<20} {v:+.2f} cm")
    print(f"  -> {rel(out / 'selftest.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
