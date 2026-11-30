"""Tape-measure style measurements on a triangle mesh (numpy + scipy). Pipeline space: metres, Z up, front = -Y.

A girth is the convex-hull perimeter of one closed cross-section loop (a tape bridges concavities, e.g. between the
pecs). Slices are split into connected loops through shared mesh edges, so an arm or the other leg never enters a
torso or thigh girth. Landmarks are found on the mesh itself, not as fixed fractions of height (ISO 8559-1 definitions where they exist):
  crotch  = lowest height where the body's mid-line (x = 0) is inside a slice (legs have merged); inseam = crotch
            height above the floor (ANSUR "crotch height")
  armpit  = lowest height where the arms join the torso loop
  chest   = torso girth at the level of greatest chest prominence (most forward point, i.e. nipple level for men),
            searched between armpit - 15 cm and armpit - 2 cm
  hips    = girth at the level of greatest buttock prominence (most backward point), crotch to crotch + 22 cm
  waist   = smallest torso girth between hips level + 5 cm and chest level - 5 cm (natural waist)
  neck    = smallest girth between armpit + 10 cm and armpit + 25 cm (around the neck base)
  thigh   = largest single-leg girth between crotch - 12 cm and crotch - 1 cm
  upper arm = largest girth of a slice perpendicular to the arm, 25-55 % of the way from armpit to wrist
  shoulder breadth = widest straight distance across the shoulders and upper arms, arms hanging relaxed (measured on
            the body posed to the simulation's stance; at home: two books against the outside of the upper arms)
Each search samples every 4 mm and refines the extremum with a parabola, so the value is smooth in the shape
parameters (the optimiser takes finite differences).
"""
from __future__ import annotations

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import ConvexHull


class Mesh:
    """Topology cached once; positions change during optimisation."""

    def __init__(self, f: np.ndarray, n_verts: int):
        self.f = np.asarray(f, np.int64)
        e = np.concatenate([self.f[:, [0, 1]], self.f[:, [1, 2]], self.f[:, [2, 0]]])
        e.sort(axis=1)
        self.edges, inv = np.unique(e, axis=0, return_inverse=True)
        self.face_edges = inv.reshape(3, -1).T            # (m, 3) edge ids: (v0v1, v1v2, v2v0)
        self.n_verts = n_verts


def slice_loops(v: np.ndarray, mesh: Mesh, origin: np.ndarray, normal: np.ndarray) -> list[np.ndarray]:
    """Cut the mesh with a plane; return each connected loop as (k, 2) points in plane coordinates
    (horizontal plane: plane coords = world x, y)."""
    normal = normal / np.linalg.norm(normal)
    d = (v - origin) @ normal
    d = np.where(np.abs(d) < 1e-9, 1e-9, d)            # nothing exactly on the plane
    ea, eb = mesh.edges[:, 0], mesh.edges[:, 1]
    crossing_e = (d[ea] > 0) != (d[eb] > 0)
    fe = mesh.face_edges
    cf = crossing_e[fe]                                  # (m, 3)
    faces = np.nonzero(cf.sum(axis=1) == 2)[0]
    if faces.size < 3:
        return []
    # each crossing face links its two crossing edges
    pair = np.where(cf[faces][:, :, None], fe[faces][:, :, None], -1).reshape(len(faces), 3)
    pair = np.sort(pair, axis=1)[:, 1:]                  # the two edge ids (the -1 sorts first)
    ids, local = np.unique(pair, return_inverse=True)
    local = local.reshape(-1, 2)
    g = coo_matrix((np.ones(len(local)), (local[:, 0], local[:, 1])), shape=(len(ids), len(ids)))
    ncomp, lab = connected_components(g, directed=False)
    a, b = v[ea[ids]], v[eb[ids]]
    t = (d[ea[ids]] / (d[ea[ids]] - d[eb[ids]]))[:, None]
    p = a + t * (b - a)
    if abs(normal[2]) > 0.999:
        uv = p[:, :2]
    else:
        u = np.cross(normal, [0.0, 0.0, 1.0]); u /= np.linalg.norm(u)
        w = np.cross(normal, u)
        uv = np.stack([(p - origin) @ u, (p - origin) @ w], axis=1)
    return [uv[lab == c] for c in range(ncomp) if (lab == c).sum() >= 3]


def girth(pts: np.ndarray) -> float:
    return float(ConvexHull(pts).area)   # 2-D hull: .area is the perimeter


def _inside(pts: np.ndarray, q: np.ndarray) -> bool:
    try:
        hull = ConvexHull(pts)
    except Exception:
        return False
    return bool(np.all(hull.equations[:, :2] @ q + hull.equations[:, 2] <= 1e-9))


def _hslice(v, mesh, z):
    return slice_loops(v, mesh, np.array([0.0, 0.0, z]), np.array([0.0, 0.0, 1.0]))


def _centre_loop(loops, centre=None):
    """The loop on the body's mid-line: centred on x = 0 and containing its own mid-line point (legs below the
    crotch are two loops at x = +-10 cm, neither holds x = 0)."""
    hits = [l for l in loops if abs(l[:, 0].mean()) < 0.03 and _inside(l, np.array([0.0, l[:, 1].mean()]))]
    return max(hits, key=len) if hits else None


def _bisect(fn, lo, hi, iters=22):
    """fn(lo) False, fn(hi) True -> boundary height."""
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        if fn(mid):
            hi = mid
        else:
            lo = mid
    return 0.5 * (lo + hi)


def _extremum(fn, lo, hi, mode, step=0.004):
    zs = np.arange(lo, hi + 1e-9, step)
    vals = np.array([fn(z) for z in zs])
    ok = np.isfinite(vals)
    if not ok.any():
        return float("nan"), float("nan")
    i = int(np.nanargmax(vals) if mode == "max" else np.nanargmin(vals))
    if 0 < i < len(zs) - 1 and np.isfinite(vals[i - 1:i + 2]).all():
        y0, y1, y2 = vals[i - 1:i + 2]
        den = y0 - 2 * y1 + y2
        if abs(den) > 1e-12:
            off = float(np.clip(0.5 * (y0 - y2) / den, -0.5, 0.5))
            return float(y1 - 0.25 * (y0 - y2) * off), float(zs[i] + off * step)
    return float(vals[i]), float(zs[i])


def landmarks(v: np.ndarray, mesh: Mesh) -> dict:
    zmin, zmax = float(v[:, 2].min()), float(v[:, 2].max())
    H = zmax - zmin
    centre = None

    def merged(z):   # centre line inside a loop = legs have merged into the pelvis
        return _centre_loop(_hslice(v, mesh, z), centre) is not None

    crotch = _bisect(merged, zmin + 0.30 * H, zmin + 0.60 * H)

    def joined(z):   # arms joined to torso: one loop holds the centre and reaches out past the shoulders' x
        loops = _hslice(v, mesh, z)
        return len([l for l in loops if np.ptp(l[:, 0]) > 0.02]) <= 1

    armpit = _bisect(lambda z: joined(z), zmin + 0.62 * H, zmin + 0.80 * H)
    return {"floor": zmin, "top": zmax, "height": H, "crotch": crotch, "armpit": armpit}


def measure(v: np.ndarray, mesh: Mesh, want: tuple[str, ...] = ("chest", "waist", "hips", "inseam")) -> dict:
    """Measurements in cm (+ the heights they were taken at, in m above the floor)."""
    lm = landmarks(v, mesh)
    zf, zc, za = lm["floor"], lm["crotch"], lm["armpit"]

    out = {"heightCm": lm["height"] * 100, "_landmarks_m": {k: (lm[k] - zf) for k in ("crotch", "armpit")}}
    out["_landmarks_m"]["height"] = lm["height"]
    def loop(z):
        return _centre_loop(_hslice(v, mesh, z))

    def torso(z):
        l = loop(z)
        return girth(l) if l is not None else np.nan

    def front(z):   # forward prominence (front = -y)
        l = loop(z)
        return -l[:, 1].min() if l is not None else np.nan

    def back(z):
        l = loop(z)
        return l[:, 1].max() if l is not None else np.nan

    _, z_chest = _extremum(front, za - 0.15, za - 0.02, "max")
    _, z_hips = _extremum(back, zc + 0.005, zc + 0.22, "max")
    levels = {"chest": z_chest, "hips": z_hips}
    for k, z in levels.items():
        if k in want:
            out[f"{k}Cm"] = torso(z) * 100
            out["_landmarks_m"][k] = z - zf
    for k, (lo, hi) in {"waist": (z_hips + 0.05, z_chest - 0.05), "neck": (za + 0.10, za + 0.25)}.items():
        if k in want:
            val, z = _extremum(torso, lo, hi, "min")
            out[f"{k}Cm"] = val * 100
            out["_landmarks_m"][k] = z - zf
    if "inseam" in want:
        out["inseamCm"] = (zc - zf) * 100
    if "thigh" in want:
        def thigh(z):
            loops = [l for l in _hslice(v, mesh, z) if np.mean(l[:, 0]) > 0.02]
            return girth(max(loops, key=len)) if loops else np.nan
        val, z = _extremum(thigh, zc - 0.12, zc - 0.01, "max")
        out["thighCm"], out["_landmarks_m"]["thigh"] = val * 100, z - zf
    if "upperArm" in want:
        out["upperArmCm"] = upper_arm(v, mesh, lm) * 100
    return out


def shoulder_breadth(v_posed, heads, names, armpit_z) -> float:
    """Widest straight distance across the shoulders and upper arms (m), arms hanging relaxed (pass the posed body):
    the x-extent of the body between 2 cm below the armpit and the top of the shoulder joints + 6 cm."""
    top = max(heads[names.index("upperarm_l")][2], heads[names.index("upperarm_r")][2]) + 0.06
    band = v_posed[(v_posed[:, 2] > armpit_z - 0.02) & (v_posed[:, 2] < top)]
    return float(band[:, 0].max() - band[:, 0].min())


def upper_arm(v, mesh, lm) -> float:
    """Largest girth perpendicular to the left arm (x > 0) between 25 % and 55 % of armpit -> wrist."""
    arm = v[(v[:, 0] > 0.18) & (v[:, 2] < lm["armpit"] + 0.02) & (v[:, 2] > lm["crotch"] - 0.05)]
    if len(arm) < 50:
        return float("nan")
    c = arm.mean(axis=0)
    _, _, vt = np.linalg.svd(arm - c, full_matrices=False)
    axis = vt[0] if vt[0][2] < 0 else -vt[0]           # pointing down the arm
    s = (arm - c) @ axis
    top, bot = c + axis * s.min(), c + axis * s.max()
    best = 0.0
    for t in np.linspace(0.25, 0.55, 16):
        o = top + t * (bot - top)
        loops = slice_loops(v, mesh, o, axis)
        loops = [l for l in loops if np.linalg.norm(l.mean(axis=0)) < 0.08]
        if loops:
            best = max(best, girth(min(loops, key=lambda l: np.linalg.norm(l.mean(axis=0)))))
    return best
