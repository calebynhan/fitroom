"""Natural standing pose: lower the arms from MakeHuman's A-pose with the MPFB rig.

Each arm (upperarm, lowerarm, hand and finger bones) rotates about its shoulder joint (the upperarm bone's head) in the
arm's vertical plane. A vertex turns by (its total skin weight on that arm's bones) x angle, i.e. the rotation itself is
interpolated rather than the rotated positions, so the deltoid blends without the volume loss of plain linear blend
skinning. Pose = {"arm_from_vertical_deg": 12} (the A-pose is ~41 deg; a relaxed stance ~10-15 deg).
The rotation also fades out for vertices on the neck side of the shoulder joint (measured along the arm's axis: fully
on from 1 cm past the joint, off from 3 cm before it). Without that, trapezius vertices carrying some upper-arm weight
swung UP as the arm came down (+6-7 mm at the base of the neck), lifting the whole T-shirt; anatomically, lowering the
arm does not raise the shoulder line.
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


def pose_body(body: dict, pose: dict) -> tuple[np.ndarray, dict]:
    """Returns (posed body vertices, per-side info). body: body.npz contents."""
    v = np.asarray(body["v"], float)
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)
    out = v.copy()
    info = {}
    target = pose.get("arm_from_vertical_deg")
    if target is None:
        return out, info
    for side in ("l", "r"):
        cols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES]
        a = W[:, cols].sum(axis=1)
        j = names.index(f"upperarm_{side}")
        p = body["bone_heads"][j]
        d = body["bone_tails"][j] - p
        d /= np.linalg.norm(d)
        axis = np.cross(d, [0.0, 0.0, -1.0])       # rotating about it turns the arm toward vertical
        now = arm_angle_from_vertical(body, side)
        ang = np.radians(now - target)
        along = (v - p) @ d                              # + down the arm, - toward the neck
        fade = np.clip((along + 0.03) / 0.04, 0.0, 1.0)
        fade = fade * fade * (3 - 2 * fade)              # smoothstep
        a = a * fade
        sel = a > 1e-4
        R = _rot(axis, a[sel] * ang)
        out[sel] = np.einsum("nij,nj->ni", R, v[sel] - p) + p
        info[side] = {"from_deg": now, "to_deg": target, "rotated_deg": float(np.degrees(ang)),
                      "vertices_moved": int(sel.sum())}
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
