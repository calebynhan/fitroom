"""Natural standing pose: lower the arms from MakeHuman's A-pose with the MPFB rig.

Each arm (upperarm, lowerarm, hand and finger bones) rotates about its shoulder joint (the upperarm bone's head) in the
arm's vertical plane. A vertex turns by (its total skin weight on that arm's bones) x angle, i.e. the rotation itself is
interpolated rather than the rotated positions, so the deltoid blends without the volume loss of plain linear blend
skinning. Pose = {"arm_from_vertical_deg": 12} (the A-pose is ~41 deg; a relaxed stance ~10-15 deg).
The rotation also fades out for vertices on the neck side of the shoulder joint (measured along the arm's axis: fully
on from 1 cm past the joint, off from 3 cm before it). Without that, trapezius vertices carrying some upper-arm weight
swung UP as the arm came down (+6-7 mm at the base of the neck), lifting the whole T-shirt; anatomically, lowering the
arm does not raise the shoulder line.

Per-arm targets (pose from a photo, fitsim/pose_from_photo.py): {"arm_from_vertical_deg": 12, "elbow_bend_deg": 15,
"arms": {"r": {"upper_dir": [x, y, z], "fore_dir": [x, y, z] | null}, "l": {...}}}. Directions are unit vectors in the
body's frame (x = the wearer's left, y = back, z = up). An arm with an upper_dir turns about its shoulder joint along the
shortest rotation from its rest direction to that one (same weighting and fade as above); an arm without one goes to
arm_from_vertical_deg in its own vertical plane. Then the forearm (lowerarm, hand and finger bones, by their skin weight)
turns about the moved elbow: to fore_dir when given, else to elbow_bend_deg of flexion from the upper arm in the rest
bend's plane. MakeHuman's base mesh has the elbows bent 46 deg with the hands ~25 cm in front of the hips, so without
elbow_bend_deg the forearms stay at that bend (the default stance, kept as it was so earlier runs reproduce).
"""
from __future__ import annotations

import numpy as np

ARM_BONES = ("upperarm", "lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")


def _rot(axis: np.ndarray, ang: np.ndarray) -> np.ndarray:
    """Rotation matrices (n,3,3) about one unit axis by n angles (Rodrigues)."""
    k = axis / np.linalg.norm(axis)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    s, c = np.sin(ang)[:, None, None], np.cos(ang)[:, None, None]
    return np.eye(3)[None] + s * K[None] + (1 - c) * (K @ K)[None]


def arm_angle_from_vertical(body: dict, side: str) -> float:
    names = list(body["bone_names"])
    j = names.index(f"upperarm_{side}")
    d = body["bone_tails"][j] - body["bone_heads"][j]
    return float(np.degrees(np.arccos(-d[2] / np.linalg.norm(d))))


def _unit(x) -> np.ndarray:
    x = np.asarray(x, float)
    return x / np.linalg.norm(x)


def _shortest(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, float]:
    """Axis and angle of the shortest rotation taking unit vector a onto unit vector b."""
    ax = np.cross(a, b)
    n = np.linalg.norm(ax)
    if n < 1e-9:
        return np.array([0.0, 1.0, 0.0]), 0.0
    return ax / n, float(np.arctan2(n, a @ b))


def pose_body(body: dict, pose: dict) -> tuple[np.ndarray, dict]:
    """Returns (posed body vertices, per-side info). body: body.npz contents."""
    v = np.asarray(body["v"], float)
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)
    out = v.copy()
    info = {}
    target = pose.get("arm_from_vertical_deg")
    arms = pose.get("arms") or {}
    bend = pose.get("elbow_bend_deg")
    if target is None and not arms:
        return out, info
    heads, tails = np.asarray(body["bone_heads"], float), np.asarray(body["bone_tails"], float)
    for side in ("l", "r"):
        cols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES]
        a = W[:, cols].sum(axis=1)
        j = names.index(f"upperarm_{side}")
        p = heads[j]
        d = tails[j] - p
        d /= np.linalg.norm(d)
        now = arm_angle_from_vertical(body, side)
        want = (arms.get(side) or {}).get("upper_dir")
        if want is None:
            axis = np.cross(d, [0.0, 0.0, -1.0])       # rotating about it turns the arm toward vertical
            ang = np.radians(now - target)
            to_deg = float(target)
        else:
            t = _unit(want)
            axis, ang = _shortest(d, t)
            to_deg = float(np.degrees(np.arccos(np.clip(-t[2], -1, 1))))
        along = (v - p) @ d                              # + down the arm, - toward the neck
        fade = np.clip((along + 0.03) / 0.04, 0.0, 1.0)
        fade = fade * fade * (3 - 2 * fade)              # smoothstep
        a = a * fade
        sel = a > 1e-4
        R = _rot(axis, a[sel] * ang)
        out[sel] = np.einsum("nij,nj->ni", R, v[sel] - p) + p
        k = names.index(f"lowerarm_{side}")
        Ru = _rot(axis, np.array([ang]))[0]
        elbow = Ru @ (heads[k] - p) + p
        side_info = {"from_deg": now, "to_deg": to_deg, "rotated_deg": float(np.degrees(ang)),
                     "vertices_moved": int(sel.sum()), "upper_from": "photo" if want is not None else "default",
                     "shoulder_m": p.tolist(), "elbow_m": elbow.tolist()}
        # forearm about the moved elbow
        fore_want = (arms.get(side) or {}).get("fore_dir")
        if fore_want is not None or bend is not None:
            u_new = Ru @ d
            f_new = Ru @ _unit(tails[k] - heads[k])
            rest_bend = float(np.degrees(np.arccos(np.clip(d @ _unit(tails[k] - heads[k]), -1, 1))))
            if fore_want is not None:
                tf = _unit(fore_want)
            else:
                flex, _ = _shortest(u_new, f_new)        # the rest bend's plane
                tf = _rot(flex, np.array([np.radians(bend)]))[0] @ u_new
            fax, fang = _shortest(f_new, tf)
            fcols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES[1:]]
            b = W[:, fcols].sum(axis=1)
            fs = b > 1e-4
            Rf = _rot(fax, b[fs] * fang)
            out[fs] = np.einsum("nij,nj->ni", Rf, out[fs] - elbow) + elbow
            side_info.update({"elbow_rest_bend_deg": rest_bend,
                              "elbow_bend_deg": float(np.degrees(np.arccos(np.clip(u_new @ tf, -1, 1)))),
                              "fore_from": "photo" if fore_want is not None else "elbow_bend_deg"})
        info[side] = side_info
    return out, info


def self_clearance(v: np.ndarray, body: dict, side: str) -> float:
    """Smallest distance (m) from that side's hanging arm (upper arm and forearm, weight > 0.6, more than 3 cm below
    the armpit) to the torso (spine / pelvis / clavicle weight > 0.5): the gap the shirt's side and sleeve share.
    The armpit crease itself is excluded: there the two skins meet whatever the pose."""
    from scipy.spatial import cKDTree
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)

    def grp(prefixes, s=None):
        cols = [i for i, n in enumerate(names) if n.split("_")[0] in prefixes and (s is None or n.endswith("_" + s))]
        return W[:, cols].sum(axis=1)
    armpit = dict(zip(body["landmark_names"], body["landmarks_m"]))["armpit"]
    arm = (grp(("upperarm", "lowerarm"), side) > 0.6) & (v[:, 2] < armpit - 0.03)
    torso = grp(("spine", "pelvis", "clavicle")) > 0.5
    d, _ = cKDTree(v[torso]).query(v[arm])
    return float(d.min())
