"""Stage 3b: simulation result -> draped.glb, per-vertex strain map, fit metrics, images. numpy + scipy.

    .venv/bin/python fitsim/analyze.py --sim fitsim/out/sim/S

Strain is measured against the flat pattern: per triangle, F = Ds Dm^-1 (3x2) from the rest triangle (pattern, cm)
to the draped one; course strain = |F x_hat| - 1 (stretch along the pattern's horizontal, the knit's course: around
the body on the torso panels, around the arm on the sleeves); max principal strain = sqrt(max eig(F^T F)) - 1.
Per-vertex values are area-weighted means of the adjacent triangles (seam vertices welded).
Metrics: hem height (front / back / side hem vertices above the floor), chest band course strain (torso triangles
within 3 cm of the body's chest height, middle 70 % of the panel width), garment girth at chest / waist / hips (convex
hull of a slice through the torso panels only) and its ease over the body girth, garment-to-body distance, seam gaps, and garment vertices inside the body (nearest body vertex
normal test, > 1 mm deep).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, write_json, write_glb, vertex_normals, rel   # noqa: E402
from measure import Mesh, slice_loops, girth, _centre_loop                 # noqa: E402
import raster                                                              # noqa: E402

STRAIN_RANGE = (-0.15, 0.45)


def weld(v, faces, pairs):
    """Merge seam vertex pairs (union-find): returns welded verts, faces, map old -> new."""
    parent = np.arange(len(v))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b in pairs:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    roots = np.array([find(i) for i in range(len(v))])
    uniq, new = np.unique(roots, return_inverse=True)
    vw = np.zeros((len(uniq), 3))
    np.add.at(vw, new, v)
    cnt = np.bincount(new, minlength=len(uniq))
    return vw / cnt[:, None], new[faces], new


def triangle_strain(rest_cm, v, faces):
    r = rest_cm / 100.0
    Dm = np.stack([r[faces[:, 1]] - r[faces[:, 0]], r[faces[:, 2]] - r[faces[:, 0]]], axis=2)     # (m,2,2)
    Ds = np.stack([v[faces[:, 1]] - v[faces[:, 0]], v[faces[:, 2]] - v[faces[:, 0]]], axis=2)     # (m,3,2)
    Fm = Ds @ np.linalg.inv(Dm)                                                                    # (m,3,2)
    course = np.linalg.norm(Fm[:, :, 0], axis=1) - 1.0
    wale = np.linalg.norm(Fm[:, :, 1], axis=1) - 1.0
    C = np.transpose(Fm, (0, 2, 1)) @ Fm
    ev = np.linalg.eigvalsh(C)
    area = 0.5 * np.abs(Dm[:, 0, 0] * Dm[:, 1, 1] - Dm[:, 0, 1] * Dm[:, 1, 0])
    return {"course": course, "wale": wale, "max": np.sqrt(ev[:, 1]) - 1.0, "min": np.sqrt(np.maximum(ev[:, 0], 0)) - 1.0,
            "area": area}


def per_vertex(vals, faces, area, n):
    acc, w = np.zeros(n), np.zeros(n)
    for k in range(3):
        np.add.at(acc, faces[:, k], vals * area)
        np.add.at(w, faces[:, k], area)
    return acc / np.maximum(w, 1e-12)


def heat(x, lo=STRAIN_RANGE[0], hi=STRAIN_RANGE[1]):
    """Compression blue -> neutral bone -> stretch through khaki to sale red."""
    stops = [(lo, (0.23, 0.36, 0.55)), (0.0, (0.93, 0.92, 0.89)), (0.12, (0.80, 0.70, 0.45)),
             (0.25, (0.80, 0.42, 0.22)), (hi, (0.56, 0.16, 0.13))]
    xs = np.array([s[0] for s in stops]); cs = np.array([s[1] for s in stops])
    x = np.clip(x, lo, hi)
    return np.stack([np.interp(x, xs, cs[:, k]) for k in range(3)], axis=1)


def analyze(sim_dir: Path, garment_path: Path | None = None, body_path: Path = OUT / "body" / "body.npz",
            images: bool = True) -> dict:
    sim_meta = json.loads((sim_dir / "sim.json").read_text())
    garment_path = garment_path or ROOT / sim_meta["garment"]
    garment = json.loads(garment_path.read_text())
    m = np.load(ROOT / garment["mesh"]["file"])
    rest, faces, pairs, pid = m["rest_cm"], m["faces"], m["seam_pairs"], m["panel"]
    pnames = list(m["panel_names"])
    edge_vids = json.loads(str(m["edge_vids"]))
    sim = np.load(sim_dir / "sim.npz")
    v = sim["final"]
    body = np.load(body_path)
    bv, bf = (sim["body_v"] if "body_v" in sim.files else body["v"]), body["f"]   # posed body when the sim posed it
    lm = dict(zip(body["landmark_names"], body["landmarks_m"]))

    st = triangle_strain(rest, v, faces)
    vw, fw, vmap = weld(v, faces, pairs)
    nw = len(vw)
    pv = {k: per_vertex(st[k], fw, st["area"], nw) for k in ("course", "wale", "max")}

    # seams
    gap = np.linalg.norm(v[pairs[:, 0]] - v[pairs[:, 1]], axis=1)
    # penetration and distance to the body
    tree = cKDTree(bv)
    bn = vertex_normals(bv, bf)
    d, idx = tree.query(vw)
    signed = np.einsum("ij,ij->i", vw - bv[idx], bn[idx])
    inside = signed < -0.001
    # hem
    hem_front = v[edge_vids["front.hem"], 2]
    hem_back = v[edge_vids["back.hem"], 2]
    # chest band strain (torso panels)
    cen = v[faces].mean(axis=1)
    torso = np.isin(pid[faces[:, 0]], [pnames.index("front"), pnames.index("back")])
    # chest band: torso triangles within 3 cm of the body's chest height AND in the middle 70 % of the panel's width
    # (away from the armholes and side seams, which a deep armhole brings down to chest height)
    half_w = {}
    for p_ in garment["pattern"]["panels"]:
        if p_["name"] in ("front", "back"):
            o_ = np.asarray(p_["outline"])
            half_w[pnames.index(p_["name"])] = 0.5 * abs(o_[p_["corners"]["underarm_l"]][0] - o_[p_["corners"]["underarm_r"]][0])
    rest_cx = rest[faces].mean(axis=1)[:, 0]
    central = np.array([torso[k] and abs(rest_cx[k]) < 0.7 * half_w.get(int(pid[faces[k, 0]]), 1e9)
                        for k in range(len(faces))])
    chest_band = central & (np.abs(cen[:, 2] - lm["chest"]) < 0.03)
    w = st["area"][chest_band]
    chest_course = float((st["course"][chest_band] * w).sum() / w.sum())
    chest_max = float((st["max"][chest_band] * w).sum() / w.sum())
    # girths of the garment vs body
    # garment girth: slice the torso panels only (sleeves excluded) and take the hull of every piece, which bridges an
    # armhole that reaches down to that height the way a tape would
    tf = fw[torso]
    gm, bm = Mesh(tf, nw), Mesh(bf, len(bv))
    girths = {}
    for k in ("chest", "waist", "hips"):
        z = lm[k]
        if z < min(hem_front.min(), hem_back.min()) + 0.005:
            continue
        gl = slice_loops(vw, gm, np.array([0, 0, z]), np.array([0, 0, 1.0]))
        bl_ = _centre_loop(slice_loops(bv, bm, np.array([0, 0, z]), np.array([0, 0, 1.0])))
        if gl and bl_ is not None:
            g = girth(np.concatenate(gl)) * 100
            b = girth(bl_) * 100
            girths[k] = {"height_m": float(z), "garment_cm": g, "body_cm": b, "ease_cm": g - b}
    res = {
        "stage": "analyze", "sim": rel(sim_dir), "size": garment["size"], "garment": rel(garment_path),
        "hem": {"front_mean_m": float(hem_front.mean()), "back_mean_m": float(hem_back.mean()),
                "mean_m": float(np.concatenate([hem_front, hem_back]).mean()),
                "lowest_m": float(min(hem_front.min(), hem_back.min())),
                "highest_m": float(max(hem_front.max(), hem_back.max())),
                "crotch_m": float(lm["crotch"]),
                "below_crotch_cm": float((lm["crotch"] - np.concatenate([hem_front, hem_back]).mean()) * 100)},
        "chest": {"band_height_m": float(lm["chest"]), "course_strain_mean": chest_course,
                  "max_principal_strain_mean": chest_max},
        "girths": girths,
        "strain": {"course_p05": float(np.percentile(pv["course"], 5)), "course_p95": float(np.percentile(pv["course"], 95)),
                   "max_p95": float(np.percentile(pv["max"], 95)), "max_p99": float(np.percentile(pv["max"], 99))},
        "distance_to_body_cm": {"median": float(np.median(d) * 100), "p95": float(np.percentile(d, 95) * 100)},
        "seams": {"gap_max_mm": float(gap.max() * 1000), "gap_mean_mm": float(gap.mean() * 1000),
                  "gap_p95_mm": float(np.percentile(gap, 95) * 1000)},
        "penetration": {"vertices_inside_body": int(inside.sum()), "fraction": float(inside.mean()),
                        "max_depth_mm": float(max(0.0, -signed.min()) * 1000)},
        "mesh": {"welded_vertices": int(nw), "triangles": int(len(fw))},
        "pose": sim_meta.get("placement", {}).get("pose") or "A-pose (MakeHuman default, arms ~41 deg from vertical)",
    }
    np.savez(sim_dir / "draped.npz", v=vw, f=fw, vmap=vmap, strain_course=pv["course"], strain_wale=pv["wale"],
             strain_max=pv["max"], dist_to_body=d, unwelded=v, body_v=bv)
    # GLBs: textured garment + body, and a strain-coloured garment
    uv_cm = np.zeros((nw, 2))
    np.add.at(uv_cm, vmap, rest)
    uv_cm /= np.bincount(vmap, minlength=nw)[:, None]
    mat = garment["material"]
    tile = mat.get("textureWidthCm") or 4.0
    png = (ROOT / mat["baseColorTexture"]).read_bytes() if mat.get("baseColorTexture") else None
    write_glb(sim_dir / "draped.glb", [
        {"name": "body", "v": bv, "f": bf, "base_color": (0.78, 0.62, 0.52, 1.0)},
        {"name": "garment", "v": vw, "f": fw, "uv": np.stack([uv_cm[:, 0], -uv_cm[:, 1]], 1) / tile, "image": png,
         "double_sided": True, "base_color": (1, 1, 1, 1)}])
    write_glb(sim_dir / "draped_strain.glb", [
        {"name": "body", "v": bv, "f": bf, "base_color": (0.78, 0.62, 0.52, 1.0)},
        {"name": "garment_strain", "v": vw, "f": fw, "color": heat(pv["course"]), "double_sided": True,
         "base_color": (1, 1, 1, 1)}])
    if images:
        hexc = mat.get("baseColorHex", "#8A8A8A")
        gcol = tuple(int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5))
        render_views(bv, bf, vw, fw, gcol, sim_dir / "drape.png", f"size {garment['size']}: drape")
        render_views(bv, bf, vw, fw, heat(pv["course"]), sim_dir / "strain_map.png",
                     f"size {garment['size']}: course strain {STRAIN_RANGE[0]*100:.0f}% (blue) .. 0 .. "
                     f"+{STRAIN_RANGE[1]*100:.0f}% (red)")
    write_json(sim_dir / "analysis.json", res)
    return res


def render_views(bv, bf, gv, gf, gcol, path, title, W=360, H=470):
    from PIL import Image, ImageDraw
    zc = 1.12
    ims = []
    for pos in ([0, -4, zc], [4, 0, zc], [0, 4, zc]):
        cam = {"position": pos, "target": [0, 0, zc], "focal_mm_35": None, "ortho_height_m": 1.0, "width": W, "height": H}
        rgb, _, _ = raster.render([{"v": bv, "f": bf, "color": (0.78, 0.62, 0.52), "smooth": True},
                                   {"v": gv, "f": gf, "color": gcol, "smooth": True}], cam)
        ims.append(Image.fromarray(rgb))
    out = Image.new("RGB", (3 * W, H + 22), "white")
    for i, im in enumerate(ims):
        out.paste(im, (i * W, 22))
    ImageDraw.Draw(out).text((8, 5), title + "   (front, left side, back)", fill=(17, 17, 17))
    out.save(path)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sim", type=Path, required=True)
    ap.add_argument("--garment", type=Path, default=None)
    ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--body", type=Path, default=OUT / "body" / "body.npz")
    a = ap.parse_args(argv)
    r = analyze(a.sim, a.garment, body_path=a.body, images=not a.no_images)
    print(json.dumps({k: r[k] for k in ("hem", "chest", "girths", "seams", "penetration", "strain")}, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
