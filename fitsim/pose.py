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


def _out_fwd(t: np.ndarray, side: str) -> tuple[float, float]:
    """Outward and forward angles (deg from vertical, in the frontal and the sagittal plane) of a downward direction."""
    sgn = 1.0 if side == "l" else -1.0
    down = max(-t[2], 1e-6)
    return float(np.degrees(np.arctan2(sgn * t[0], down))), float(np.degrees(np.arctan2(-t[1], down)))


def _from_out_fwd(out_deg: float, fwd_deg: float, side: str) -> np.ndarray:
    sgn = 1.0 if side == "l" else -1.0
    return _unit([sgn * np.tan(np.radians(out_deg)), -np.tan(np.radians(fwd_deg)), -1.0])


def _pose_side(body, v, out, side, target, want, fore_want, bend, contact=True):
    """One arm posed on top of `out` (a copy is returned). target: degrees from vertical in the arm's own vertical plane
    (used when want is None); want: upper-arm direction."""
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)
    heads, tails = np.asarray(body["bone_heads"], float), np.asarray(body["bone_tails"], float)
    out = out.copy()
    cols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES]
    a = W[:, cols].sum(axis=1)
    j = names.index(f"upperarm_{side}")
    p = heads[j]
    d = tails[j] - p
    d /= np.linalg.norm(d)
    now = arm_angle_from_vertical(body, side)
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
    if contact and "f" in body and "landmark_names" in body:
        out, side_info["armpit_contact"] = armpit_contact(out, body, side)
    return out, side_info


def _crossings(v: np.ndarray, F1: np.ndarray, F2: np.ndarray) -> np.ndarray:
    """(len F1, len F2) True where the two triangles cross (edges through faces; shared vertices ignored)."""
    if len(F1) == 0 or len(F2) == 0:
        return np.zeros((len(F1), len(F2)), bool)
    A, B = v[F1], v[F2]

    def segs(S0, S1, T):
        v0 = T[:, 0]
        e1, e2 = T[:, 1] - v0, T[:, 2] - v0
        d = (S1 - S0)[:, None, :]
        p = np.cross(d, e2[None])
        det = (e1[None] * p).sum(2)
        ok = np.abs(det) > 1e-14
        inv = np.where(ok, 1.0 / np.where(ok, det, 1.0), 0.0)
        s_ = S0[:, None, :] - v0[None]
        u = (s_ * p).sum(2) * inv
        q = np.cross(s_, e1[None])
        w = (d * q).sum(2) * inv
        t = (e2[None] * q).sum(2) * inv
        return ok & (u >= 0) & (w >= 0) & (u + w <= 1) & (t > 1e-9) & (t < 1 - 1e-9)
    hit = np.zeros((len(F1), len(F2)), bool)
    for k in range(3):
        hit |= segs(A[:, k], A[:, (k + 1) % 3], B)
        hit |= segs(B[:, k], B[:, (k + 1) % 3], A).T
    share = (F1[:, None, :, None] == F2[None, :, None, :]).any(axis=(2, 3))
    return hit & ~share


def armpit_contact(v: np.ndarray, body: dict, side: str, gap: float = 0.001, radius: float = 0.12,
                   iters: int = 40, smooth: int = 15) -> tuple[np.ndarray, dict]:
    """Make a lowered arm rest against the torso instead of passing into it.

    Every point below the shoulder joint swings toward the body as the arm comes down, so the inner arm just below the
    armpit sweeps into the side of the chest (front-on slices show the arm's skin crossing the torso's for a few cm
    below the armpit at 12-16 deg; 46 crossing triangle pairs over both armpits at 12 deg on the owner's body), and
    cloth that lands in that pocket is trapped inside the body. A real arm presses its inner skin flat against the
    chest wall there. So, per side, within `radius` of the armpit and below the shoulder joint:
      * the wall = torso skin plus the blend band between arm and torso (faces not wholly arm-weighted) stays put;
      * each round finds the arm faces that actually cross a wall face; their arm-side vertices lying behind the face
        they cross (or closer than `gap`) move out along its normal, at most 4 mm a round;
      * the move is spread over the surrounding arm skin (`smooth` Laplacian passes; the zone's edge fixed).
    It stops when no arm face crosses the wall: 1-3 rounds at 10-25 deg, at most ~6 mm of movement, under 0.7 mm from
    6 cm below the armpit down (where a sleeve sits), micrometres above the shoulder joint. Pushing only vertices of proven
    crossings, against the faces they cross, is what converges: moving both skins, or pushing by nearest-face distance,
    oscillated or diverged (35 -> 15 crossings, moves up to 13 cm)."""
    from scipy.sparse import coo_matrix, diags
    f = np.asarray(body["f"])
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)
    heads = np.asarray(body["bone_heads"], float)
    armpit_z = float(dict(zip(body["landmark_names"], body["landmarks_m"]))["armpit"])
    cols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES]
    aw = W[:, cols].sum(axis=1)
    sh = heads[names.index(f"upperarm_{side}")]
    c = np.array([sh[0], 0.0, armpit_z])
    e = np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]])
    e = np.concatenate([e, e[:, ::-1]])
    A = coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(v), len(v))).tocsr()
    A.data[:] = 1.0
    L = diags(1.0 / np.maximum(np.asarray(A.sum(axis=1)).ravel(), 1)) @ A
    cen = v[f].mean(axis=1)
    region = np.where((np.linalg.norm(cen - c, axis=1) < radius) & (cen[:, 2] < sh[2]))[0]
    fa = aw[f[region]]
    armF, wallF = region[(fa > 0.5).all(1)], region[~(fa > 0.5).all(1)]
    wall_v = np.unique(f[wallF])
    wall_set = set(wall_v.tolist())
    zone = np.unique(f[region])
    edge = zone[np.linalg.norm(v[zone] - c, axis=1) > radius * 0.85]
    v = v.copy()
    total = np.zeros_like(v)
    before = int(_crossings(v, f[armF], f[wallF]).sum())
    rounds = 0
    for rounds in range(1, iters + 1):
        hit = _crossings(v, f[armF], f[wallF])
        if not hit.any():
            rounds -= 1
            break
        I, J = np.where(hit)
        T = v[f[wallF[J]]]
        nrm = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
        disp = np.zeros_like(v)
        cnt = np.zeros(len(v))
        for fi, tri, nn in zip(armF[I], T, nrm):
            for vi in f[fi]:
                if vi in wall_set:
                    continue
                sd = (v[vi] - tri[0]) @ nn
                if sd < gap:
                    disp[vi] += nn * min(gap - sd, 0.004)
                    cnt[vi] += 1
        moved = cnt > 0
        disp[moved] /= cnt[moved][:, None]
        free = np.setdiff1d(zone, np.concatenate([np.where(moved)[0], edge, wall_v]))
        free = free[aw[free] > 0.5]
        for _ in range(smooth):
            disp[free] = (L @ disp)[free]
        v = v + disp
        total += disp
    mv = np.linalg.norm(total, axis=1)
    return v, {"crossings_before": before, "crossings_after": int(_crossings(v, f[armF], f[wallF]).sum()),
               "rounds": rounds, "vertices_moved": int((mv > 1e-5).sum()),
               "max_move_mm": round(float(mv.max()) * 1000, 2)}


def armpit_crossings(v: np.ndarray, body: dict, radius: float = 0.10) -> dict:
    """Diagnostic: per side, crossing triangle pairs between arm skin (arm weight > 0.5) and torso skin within `radius`
    of the armpit, below the shoulder joint. Lowering an arm folds the crease into itself (12 per side at 12 deg on the
    owner's body, none in the A-pose); cloth that lands in that pocket ends up inside the body, which is why
    simulate.py checks every run and retries (see there)."""
    f = np.asarray(body["f"])
    names = list(body["bone_names"])
    W = np.asarray(body["skin_weights"], float)
    heads = np.asarray(body["bone_heads"], float)
    armpit_z = float(dict(zip(body["landmark_names"], body["landmarks_m"]))["armpit"])
    out = {}
    for side in ("l", "r"):
        cols = [i for i, n in enumerate(names) if n.endswith(f"_{side}") and n.split("_")[0] in ARM_BONES]
        aw = W[:, cols].sum(axis=1)
        sh = heads[names.index(f"upperarm_{side}")]
        c = np.array([sh[0], 0.0, armpit_z])
        cen = v[f].mean(axis=1)
        zf = np.where((np.linalg.norm(cen - c, axis=1) < radius) & (cen[:, 2] < sh[2] - 0.02))[0]
        fa = aw[f[zf]]
        out[side] = int(_crossings(v, f[zf[(fa > 0.5).all(1)]], f[zf[(fa <= 0.5).all(1)]]).sum())
    return out


def pose_body(body: dict, pose: dict) -> tuple[np.ndarray, dict]:
    """Returns (posed body vertices, per-side info). body: body.npz contents.
    pose["min_clearance_m"] (simulate.py sets it): an arm whose gap to the torso (self_clearance) would be smaller is
    turned further out (its outward angle, 0.25 deg at a time) until it clears; info says by how much. An arm marked
    "forward_uncertain" (a photo, whose forward/back angle is a guess) first has its forward angle brought back toward 0
    (1 deg at a time; forward tilt brings the arm against the curve of the chest), keeping the measured outward angle. The cloth
    keeps distance_min from every body surface and self-collision is off, so the sleeve and the torso side need about
    two distance_min plus two fabric thicknesses between arm and torso; with less, the solver pushes a layer into the
    body (sensitivity runs: 14 mm into the armpit at gaps of 5.0 and 6.9 mm, 3.4 mm at 8.2 mm; none at 8.4-8.7 mm). A real arm rests on a
    wider torso through the shirt; in the simulation it hangs just clear of it."""
    v = np.asarray(body["v"], float)
    out = v.copy()
    info = {}
    target = pose.get("arm_from_vertical_deg")
    arms = pose.get("arms") or {}
    bend = pose.get("elbow_bend_deg")
    min_c = pose.get("min_clearance_m")
    contact = pose.get("armpit_contact", True)
    if target is None and not arms:
        return out, info
    for side in ("l", "r"):
        want = (arms.get(side) or {}).get("upper_dir")
        fore_want = (arms.get(side) or {}).get("fore_dir")
        cand, si = _pose_side(body, v, out, side, target, want, fore_want, bend, contact)
        if min_c is not None:
            c = self_clearance(cand, body, side)
            raised = 0.0
            fwd_cut = 0.0
            if want is not None:
                out0, fwd0 = _out_fwd(_unit(want), side)
                fwd_first = bool((arms.get(side) or {}).get("forward_uncertain"))
            while c < min_c and si["to_deg"] < si["from_deg"] - 0.25:
                if want is None:
                    raised += 0.25
                    cand, si = _pose_side(body, v, out, side, target + raised, None, fore_want, bend, contact)
                else:
                    # a photo's forward angle is the uncertain part: bring it back toward 0 before going further out
                    if fwd_first and abs(fwd0) - fwd_cut > 1e-9:
                        fwd_cut = min(abs(fwd0), fwd_cut + 1.0)
                    else:
                        raised += 0.25
                    fwd = np.sign(fwd0) * (abs(fwd0) - fwd_cut)
                    cand, si = _pose_side(body, v, out, side, target, _from_out_fwd(out0 + raised, fwd, side).tolist(),
                                          fore_want, bend, contact)
                c = self_clearance(cand, body, side)
            si.update({"clearance_mm": round(c * 1000, 2), "min_clearance_mm": round(min_c * 1000, 2),
                       "raised_for_clearance_deg": raised})
            if want is not None:
                o, f = _out_fwd(_unit(want) if not (raised or fwd_cut) else
                                _from_out_fwd(out0 + raised, np.sign(fwd0) * (abs(fwd0) - fwd_cut), side), side)
                si.update({"outward_deg": round(o, 2), "forward_deg": round(f, 2), "forward_reduced_deg": fwd_cut,
                           "requested_outward_deg": round(out0, 2), "requested_forward_deg": round(fwd0, 2)})
        out = cand
        info[side] = si
    if "f" in body and "landmark_names" in body:
        cr = armpit_crossings(out, body)
        for side in ("l", "r"):
            info[side]["armpit_skin_crossings"] = cr[side]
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
