"""Stage 3: stitch the panels around the body and drape them with Blender cloth. Deterministic: fixed placement,
fixed frame schedule, fixed solver settings, no randomness.

    .venv/bin/python fitsim/simulate.py --garment fitsim/out/garment/garment_S.json [--out fitsim/out/sim/S]
    blender -b -P fitsim/simulate.py -- --garment ...        (numpy only: works with Blender's bundled Python)

Schedule (frames at 24 fps):
  1 .. SEW       phase 1, unwelded panels: gravity off; the body collider is shrunk toward its bones (skin-weighted
                 closest point on each MPFB bone, factor SHRINK) so panels wrapped around it never start inside it;
                 sewing springs (loose edges between paired seam vertices) pull the seams shut (< 1 mm).
  weld           seam pairs are merged into one vertex. Blender's sewing springs are only as stiff as the fabric,
                 so left unwelded the seams gaped up to 9-13 mm under load. A welded vertex cannot sit in two flat
                 panels, so the rest shape becomes a 3-D configuration whose edge lengths match the pattern's
                 (position-based relaxation from the sewn state; its residual is reported).
  SEW .. GROW    phase 2, welded: the body grows back to its real shape inside the garment; gravity ramps in.
  GROW .. END    settle under gravity with the full body.
  pose (default {"pose": {"arm_from_vertical_deg": 12, "elbow_bend_deg": 15}}; min_clearance_m = 2 x distance_min + 2 x the fabric's
                 thickness + 1.5 mm is added, so an arm that would leave the sleeve and the torso side no room hangs a
                 little further out, see pose.py): after GROW the arms lower from the A-pose to a natural
                 stance over "pose_window" while the cloth keeps simulating (fitsim/pose.py), then the garment settles
                 again (the schedule runs 80 frames past the window: to frame 440 by default). Draping straight into a natural pose would start the
                 sleeves pinched between arm and torso.
Placement: front/back panels wrapped (isometrically) on an elliptical cylinder whose perimeter is the pattern's chest
width, so the side seams start touching; sleeves wrapped on cylinders around the upper-arm bones. The rest shape is
the flat pattern (a shape key), so spring rest lengths and bending rest angles come from the pattern, not from the
wrapped start. Self-collision is off (a T-shirt in a standing pose barely folds onto itself; it made the start state
fight itself).
Every run is checked for cloth inside the body (more than 1 mm, as analyze.py counts it); one that has any is repeated
with noise_seed 1, 2, 3 ("retries"), and sim.json lists the attempts. This was the first answer to cloth trapped in
the armpit (2 of 5 noise runs of the Snow Peak S, hem lifted 0.3 and 0.9 cm): lowering an arm swept the inner arm into
the side of the chest. pose.armpit_contact now makes the arm rest against the torso instead; the check and retry stay
as a safety net. Clean runs agree on the hem, so the first clean one is kept.
Writes sim.npz (positions per vertex, frames, settings) and sim.json; fitsim/analyze.py turns that into
draped.glb, the strain map and the fit metrics.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, cli_args, write_json, array_hash, rel   # noqa: E402

SHRINK = 0.6
SEW, GROW, END = 40, 80, 200
# Collision settings from the tight-fit stress test (fitsim/stress.py, a tee with 6 cm negative ease at the chest):
# quality 10 / collision quality 4 let a tight sleeve creep into the arm while settling (153 vertices up to 5 cm deep);
# quality 20 / collision quality 8: none. ~2x slower. (The collider's inner thickness was raised from 1 to 4 cm at the
# same time, but Blender uses it only for soft bodies: changing it leaves a cloth run bit-for-bit identical.)
# Round 3 (narrower shoulders, natural stance, measured-style sleeves): at quality 20 / collision quality 8 / 2.5 mm, tight
# fits crept into the upper back again (XXS 7 vertices up to 5.1 mm, the 86 cm stress tee 23 up to 5.5 mm) and the
# failing contact inflated chest strain (XXS 8.2 % vs 4-5 %). Quality 30 / collision quality 12 / 3 mm margins: XXS
# none, stress tee 1 vertex 1.2 mm. ~2.7x slower.
DEFAULTS = {"quality": 30, "collision_quality": 12, "air": 2.0, "distance_min": 0.003, "body_thickness": 0.003,
            "sewing_force": 0.0, "shrink": SHRINK, "frames": [SEW, GROW, END], "relax_iters": 400,
            "body_thickness_inner": 0.04,  # no effect on cloth (Blender uses it for soft bodies only); kept for old runs
            # natural stance by default: shoppers and validation photos stand with arms down, not in MakeHuman's
            # A-pose (arms 41 deg out, elbows bent 46 deg with the hands in front of the hips). 12 deg leaves 8.7 mm
            # between arm and torso on the owner's body; elbows bent 15 deg put the hands beside the thighs (7 cm
            # clear, never within 12 mm of the cloth). {"pose": null} drapes in the A-pose.
            "pose": {"arm_from_vertical_deg": 12, "elbow_bend_deg": 15},
            # frames over which the arms lower: slow enough to stay near equilibrium. Lowering in 60 frames let the arms
            # drag trapped underarm fabric across the back on a narrow-shouldered body (XS: 4 vertices 4.7 mm inside the
            # body, strain p99 90 %); 120 frames: 1 vertex 2.4 mm, p99 61 %. Low friction made it worse (again in round
            # 5: friction 5 put 11 vertices 29 mm into the armpit). Round 5, Snow Peak S with the armpit contact: 120
            # frames trapped cloth at the back of the armpit in 1 of 5 noise runs (hem lifted 1 cm); 240 frames: 0 of 5,
            # hem within 1.2 mm across the five, chest strain 0.80-1.14 %. ~1.4x the run time.
            "pose_window": [120, 360],
            "friction": None,             # body collision friction; None = the fabric's (calibration: Blender max)
            "compression_ratio": 1.0,     # compression stiffness / tension stiffness
            "noise_seed": None,           # None = the body as given; an int = the 10-micrometre noise test
            "retries": 3}                 # reruns (noise seeds 1..n) when cloth ends up inside the body


# ---------------------------------------------------------------------------------------------- geometry
def closest_on_segment(p, a, b):
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
    return a + t[:, None] * ab[None]


def bone_cores(v, names, heads, tails, W):
    core = np.zeros_like(v)
    for j in range(len(names)):
        w = W[:, j]
        nz = w > 1e-4
        if nz.any():
            core[nz] += w[nz, None] * closest_on_segment(v[nz], heads[j], tails[j])
    return core


def ellipse_arc(a, b, n=20000):
    t = np.linspace(0, 2 * np.pi, n + 1)
    # start at the front (-y), go toward +x
    x, y = a * np.sin(t), -b * np.cos(t)
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
    return s, x, y


def place(garment: dict, mesh: dict, body: dict) -> np.ndarray:
    v = body["v"]
    names = list(body["bone_names"])
    rest = mesh["rest_cm"] / 100.0
    pid = mesh["panel"]
    pnames = list(mesh["panel_names"])
    panels = {p["name"]: p for p in garment["pattern"]["panels"]}
    out = np.zeros((len(rest), 3))
    # body reference heights
    lm = dict(zip(body["landmark_names"], body["landmarks_m"]))
    zc = lm["chest"]
    band = v[np.abs(v[:, 2] - zc) < 0.01]
    torso = band[np.abs(band[:, 0]) < 0.17]
    yc = 0.5 * (torso[:, 1].min() + torso[:, 1].max())
    width, depth = np.ptp(torso[:, 0]), np.ptp(torso[:, 1])
    trap = v[(np.abs(np.abs(v[:, 0]) - 0.09) < 0.01) & (v[:, 2] < body["bone_heads"][names.index("neck_01")][2] + 0.03)]
    z_hps = float(trap[:, 2].max())
    fr = panels["front"]
    o = np.asarray(fr["outline"])
    hps_y = o[fr["corners"]["hps_l"]][1] / 100.0
    chest_w = (abs(o[fr["corners"]["underarm_l"]][0] - o[fr["corners"]["underarm_r"]][0]) +
               abs(np.asarray(panels["back"]["outline"])[panels["back"]["corners"]["underarm_l"]][0] -
                   np.asarray(panels["back"]["outline"])[panels["back"]["corners"]["underarm_r"]][0])) / 100.0
    # ellipse with the body's chest aspect and the pattern's chest perimeter
    asp = width / depth
    lo, hi = 0.01, 1.0
    for _ in range(60):
        bm = 0.5 * (lo + hi)
        s, _, _ = ellipse_arc(asp * bm, bm, 4000)
        lo, hi = (bm, hi) if s[-1] < chest_w else (lo, bm)
    b_ax = 0.5 * (lo + hi); a_ax = asp * b_ax
    s, ex, ey = ellipse_arc(a_ax, b_ax)
    P = s[-1]
    z0 = z_hps + 0.015 - hps_y            # world z of pattern y = 0 (the hem)
    for name in ("front", "back"):
        k = pnames.index(name)
        sel = pid == k
        x, y = rest[sel, 0], rest[sel, 1]
        if name == "front":
            arc = np.mod(x, P)                       # +x (wearer's left) toward +X
            px, py = np.interp(arc, s, ex), np.interp(arc, s, ey)
        else:
            arc = np.mod(P / 2 + x, P)               # back centre, +x (wearer's right) toward -X
            px, py = np.interp(arc, s, ex), np.interp(arc, s, ey)
        out[sel] = np.stack([px, py + yc, z0 + y], axis=1)
    # sleeves on cylinders around the upper arms
    for side in ("l", "r"):
        name = f"sleeve_{side}"
        k = pnames.index(name)
        sel = pid == k
        sp = panels[name]
        so = np.asarray(sp["outline"]) / 100.0
        top_y = so[sp["corners"]["top"]][1]
        bw = abs(so[sp["corners"]["underarm_a"]][0] - so[sp["corners"]["underarm_b"]][0])
        R = bw / (2 * np.pi)
        j = names.index(f"upperarm_{side}")
        A, B = body["bone_heads"][j], body["bone_tails"][j]
        d = (B - A) / np.linalg.norm(B - A)
        u = np.array([0.0, 0.0, 1.0]) - d * d[2]
        u /= np.linalg.norm(u)
        bvec = np.cross(d, u)
        # +x of sleeve_l goes to the back (+Y); +x of sleeve_r goes to the front (-Y)
        want = 1.0 if side == "l" else -1.0
        if np.sign(bvec[1]) != want:
            bvec = -bvec
        x, y = rest[sel, 0], rest[sel, 1]
        th = x / R
        t = 0.02 + (top_y - y)
        out[sel] = A[None] + t[:, None] * d[None] + R * (np.cos(th)[:, None] * u[None] + np.sin(th)[:, None] * bvec[None])
    info = {"z_hps_body": z_hps, "ellipse_a": a_ax, "ellipse_b": b_ax, "ellipse_perimeter": P, "chest_y_centre": yc}
    return out, info


# ---------------------------------------------------------------------------------------------- Blender
POSED_FRAMES = [SEW, GROW, 320]


def simulate(garment: dict, mesh: dict, body: dict, params: dict, log=print):
    import bpy
    import bl
    p = dict(DEFAULTS, **params)
    if p.get("pose") and "min_clearance_m" not in p["pose"]:
        # room between a hanging arm and the torso for the sleeve and the torso side (fitsim/pose.py)
        th = ((garment.get("fabric") or {}).get("measured") or {}).get("thicknessMm", 0.5) / 1000.0
        # + 1.5 mm slack, set by runs: 8.19 mm left the underarm corner 3.4 mm inside the body (photo pose), 8.42-8.66 mm
        # held (three runs)
        p["pose"] = dict(p["pose"], min_clearance_m=round(2 * p["distance_min"] + 2 * th + 0.0015, 6))
    if p.get("pose") and "frames" not in params:
        p["frames"] = [SEW, GROW, max(POSED_FRAMES[2], p["pose_window"][1] + 80)]
    SEW_, GROW_, END_ = p["frames"]
    if p.get("noise_seed") is not None:
        # numerical-noise test: every body vertex moved by N(0, 10 micrometres), seeded. Physically nothing (the body
        # mesh is good to millimetres), but it changes the solver's arithmetic, so an ensemble of seeds shows how much
        # of a result is where the folds happened to settle.
        rng = np.random.default_rng(int(p["noise_seed"]))
        body = dict(body, v=np.asarray(body["v"], float) + rng.normal(0.0, 1e-5, np.shape(body["v"])))
    start, info = place(garment, mesh, body)
    bl.reset_scene()
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = 1, END_

    # body collider with an animated 'shrunk' shape key
    v = body["v"]
    core = bone_cores(v, list(body["bone_names"]), body["bone_heads"], body["bone_tails"], body["skin_weights"])
    bob = bl.mesh_object("body", v, body["f"])
    bob.shape_key_add(name="Basis", from_mix=False)
    sk = bob.shape_key_add(name="shrunk", from_mix=False)
    sk.data.foreach_set("co", (core + p["shrink"] * (v - core)).astype(np.float32).reshape(-1))
    for fr, val in ((1, 1.0), (SEW_, 1.0), (GROW_, 0.0)):
        sk.value = val
        sk.keyframe_insert("value", frame=fr)
    bl.collider(bob, thickness_outer=p["body_thickness"], thickness_inner=p["body_thickness_inner"],
                friction=p["friction"] if p.get("friction") is not None else garment["fabric"]["solver"]["friction"])

    # ---- phase 1: unwelded panels + loose sewing edges; rest shape = flat pattern
    rest = mesh["rest_cm"] / 100.0
    rest3 = np.zeros((len(rest), 3))
    pid = mesh["panel"]
    for k in range(pid.max() + 1):                 # panels side by side: rest lengths are within a panel and
        sel = pid == k                             # sewing springs have no rest length, so any layout works
        rest3[sel, 0] = rest[sel, 0] + 1.2 * k
        rest3[sel, 1] = rest[sel, 1]
    fs = garment["fabric"]["solver"]
    pairs = mesh["seam_pairs"]
    gob = bl.mesh_object("panels", start, mesh["faces"], pairs)
    restkey = bl.add_rest_shape(gob, rest3, "pattern")
    cloth_kw = dict(mass=fs["mass_per_vertex"], tension=fs["tension"], compression=fs["compression"] * p["compression_ratio"],
                    shear=fs["shear"], bending=fs["bending"], quality=p["quality"], air=p["air"], collision=True,
                    distance_min=p["distance_min"], self_collision=False, collision_quality=p["collision_quality"])
    mod = bl.cloth(gob, SEW_, sewing=True, sewing_force=p["sewing_force"], rest_shape=restkey, **cloth_kw)
    mod.settings.effector_weights.gravity = 0.0
    t0 = time.time()
    snaps = {}

    def report(fr, co, faces_gap):
        if not np.isfinite(co).all():
            raise RuntimeError(f"non-finite positions at frame {fr}")
        gap = faces_gap(co)
        log(f"  frame {fr:4d}  {time.time() - t0:6.1f}s  seam gap max {gap.max()*1000:6.1f} mm  "
            f"mean {gap.mean()*1000:5.2f} mm  z {co[:, 2].min():.3f}..{co[:, 2].max():.3f}")

    def gap_unwelded(co):
        return np.linalg.norm(co[pairs[:, 0]] - co[pairs[:, 1]], axis=1)
    for fr in range(1, SEW_ + 1):
        sc.frame_set(fr)
        if fr in (1, SEW_) or fr % 20 == 0:
            snaps[fr] = bl.coords(gob)
            report(fr, snaps[fr], gap_unwelded)
    sewn = snaps[SEW_]
    sew_gap = gap_unwelded(sewn)

    # ---- weld
    vw, fw, vmap = weld(sewn, mesh["faces"], pairs)
    edges, L = welded_rest_lengths(fw, mesh["faces"], rest)
    rest_w, rel_err = relax_to_lengths(vw, edges, L, p["relax_iters"])
    log(f"  welded: {len(sewn)} -> {len(vw)} verts; rest-shape edge length error mean {np.abs(rel_err).mean()*100:.3f} %"
        f", max {np.abs(rel_err).max()*100:.2f} %")

    # ---- phase 2: welded garment, body grows, gravity on
    bpy.data.objects.remove(gob, do_unlink=True)
    sc.frame_set(1)
    gob = bl.mesh_object("garment", vw, fw)
    restkey = bl.add_rest_shape(gob, rest_w, "pattern_3d")
    n2 = END_ - SEW_ + 1
    mod = bl.cloth(gob, n2, rest_shape=restkey, **cloth_kw)
    ew = mod.settings.effector_weights
    for fr, val in ((1, 0.0), (GROW_ - SEW_ + 1, 1.0)):
        ew.gravity = val
        ew.keyframe_insert("gravity", frame=fr)
    # body shape key: re-key on phase 2's timeline (shrunk at its frame 1, full at GROW)
    sk.keyframe_delete("value", frame=1); sk.keyframe_delete("value", frame=SEW_); sk.keyframe_delete("value", frame=GROW_)
    for fr, val in ((1, 1.0), (GROW_ - SEW_ + 1, 0.0)):
        sk.value = val
        sk.keyframe_insert("value", frame=fr)
    body_final = body["v"]
    if p.get("pose"):
        from pose import pose_body
        body_final, pinfo = pose_body(body, p["pose"])
        pk = bob.shape_key_add(name="posed", from_mix=False)
        pk.data.foreach_set("co", body_final.astype(np.float32).reshape(-1))
        pw = p["pose_window"]
        for fr, val in ((1, 0.0), (pw[0] - SEW_ + 1, 0.0), (pw[1] - SEW_ + 1, 1.0)):
            pk.value = val
            pk.keyframe_insert("value", frame=fr)
        info["pose"] = dict(p["pose"], frames=list(pw), result=pinfo)
    sc.frame_start, sc.frame_end = 1, n2
    for fr in range(1, n2 + 1):
        sc.frame_set(fr)
        g = fr + SEW_ - 1
        if fr in (1, n2) or g % 40 == 0:
            snaps[g] = bl.coords(gob)[vmap]
            report(g, snaps[g], gap_unwelded)
    final = snaps[END_]
    info.update(sew_gap_max_mm=float(sew_gap.max() * 1000), sew_gap_mean_mm=float(sew_gap.mean() * 1000),
                welded_vertices=int(len(vw)), rest_shape_length_error_mean_pct=float(np.abs(rel_err).mean() * 100),
                rest_shape_length_error_max_pct=float(np.abs(rel_err).max() * 100))
    info["_body_final"] = body_final
    return final, start, snaps, info, p, time.time() - t0


def weld(v, faces, pairs):
    parent = np.arange(len(v))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b in pairs:
        ra, rb = find(int(a)), find(int(b))
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    roots = np.array([find(i) for i in range(len(v))])
    uniq, new = np.unique(roots, return_inverse=True)
    vw = np.zeros((len(uniq), 3))
    np.add.at(vw, new, v)
    vw /= np.bincount(new, minlength=len(uniq))[:, None]
    return vw, new[faces], new


def welded_rest_lengths(fw, faces, rest):
    """Edges of the welded mesh and their pattern rest lengths (seam-line edges: mean of both panels)."""
    e_w = np.concatenate([fw[:, [0, 1]], fw[:, [1, 2]], fw[:, [2, 0]]])
    e_o = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    lens = np.linalg.norm(rest[e_o[:, 0]] - rest[e_o[:, 1]], axis=1)
    key = np.sort(e_w, axis=1)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    L = np.bincount(inv, weights=lens) / np.bincount(inv)
    return uniq, L


def relax_to_lengths(v, edges, L, iters):
    """Position-based (Jacobi) projection toward the target edge lengths; deterministic."""
    x = v.copy()
    i, j = edges[:, 0], edges[:, 1]
    deg = np.bincount(np.concatenate([i, j]), minlength=len(x)).astype(float)[:, None]
    for _ in range(iters):
        d = x[j] - x[i]
        cur = np.linalg.norm(d, axis=1)
        corr = ((cur - L) / np.maximum(cur, 1e-12))[:, None] * d * 0.5
        acc = np.zeros_like(x)
        np.add.at(acc, i, corr)
        np.add.at(acc, j, -corr)
        x += 1.6 * acc / deg
    cur = np.linalg.norm(x[j] - x[i], axis=1)
    return x, cur / L - 1.0


def cloth_inside(g: np.ndarray, body_v: np.ndarray, body_f: np.ndarray, tol: float = 0.001) -> tuple[int, float]:
    """Garment vertices more than tol inside the body (nearest body vertex, its normal; the same test as analyze.py)."""
    from scipy.spatial import cKDTree
    from common import vertex_normals
    n = vertex_normals(body_v, body_f)
    _, idx = cKDTree(body_v).query(g)
    sd = np.einsum("ij,ij->i", g - body_v[idx], n[idx])
    bad = sd < -tol
    return int(bad.sum()), float(-sd[bad].min() * 1000) if bad.any() else 0.0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--garment", type=Path, required=True)
    ap.add_argument("--body", type=Path, default=OUT / "body" / "body.npz")
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--params", default="{}", help="JSON overrides of solver settings or fabric.solver values")
    a = ap.parse_args(cli_args(argv))
    garment = json.loads(a.garment.read_text())
    over = json.loads(a.params)
    for k in list(over):
        if k in garment["fabric"]["solver"]:
            garment["fabric"]["solver"][k] = over.pop(k)
    m = np.load(ROOT / garment["mesh"]["file"])
    mesh = {k: m[k] for k in m.files}
    body = dict(np.load(a.body))
    out = a.out or OUT / "sim" / garment["size"]
    out.mkdir(parents=True, exist_ok=True)
    print(f"simulating {rel(a.garment)}: {len(mesh['rest_cm'])} verts, {len(mesh['seam_pairs'])} seam pairs")
    # every run is checked for cloth inside the body; a run that has any is repeated with the next noise seed
    # (cloth trapped in the armpit fold, see pose.armpit_crossings), up to `retries` times. Deterministic: the same
    # inputs give the same sequence. Clean runs agree on the hem (noise.py), so the first clean one is kept.
    retries = int(over.pop("retries", DEFAULTS["retries"]))
    seeds = [over.get("noise_seed")] if "noise_seed" in over else [None] + list(range(1, retries + 1))
    attempts, secs_total = [], 0.0
    for seed in seeds:
        params = dict(over, noise_seed=seed) if seed is not None else dict(over)
        final, start, snaps, info, p, secs = simulate(garment, mesh, body, params)
        secs_total += secs
        n_in, depth = cloth_inside(final, info["_body_final"], body["f"])
        attempts.append({"noise_seed": seed, "cloth_vertices_inside_body": n_in, "max_depth_mm": round(depth, 2),
                         "seconds": round(secs, 1)})
        print(f"  attempt {len(attempts)} (noise_seed {seed}): {n_in} cloth vertices inside the body"
              + (f", deepest {depth:.1f} mm" if n_in else ""))
        if n_in == 0:
            break
    secs = secs_total
    body_v = info.pop("_body_final")
    np.savez(out / "sim.npz", final=final, start=start, frames=np.array(sorted(snaps)),
             snaps=np.stack([snaps[k] for k in sorted(snaps)]), body_v=body_v)
    import bpy
    write_json(out / "sim.json", {
        "stage": "simulate", "garment": rel(a.garment), "body": rel(a.body), "size": garment["size"],
        "engine": f"blender {bpy.app.version_string} cloth (implicit), {bpy.app.build_platform.decode()}",
        "settings": p, "fabric_solver": garment["fabric"]["solver"], "placement": info,
        "attempts": attempts, "clean": attempts[-1]["cloth_vertices_inside_body"] == 0,
        "seconds": secs, "final_sha256": array_hash(final.astype(np.float32)),
    })
    print(f"done in {secs:.0f}s -> {rel(out / 'sim.npz')}  sha256 {array_hash(final.astype(np.float32))[:16]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
