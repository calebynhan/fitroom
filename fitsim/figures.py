"""Figures from the simulation outputs: a size lineup (drape and strain) and an animation of one simulation.

    .venv/bin/python fitsim/figures.py [--out fitsim/out/figures]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, rel        # noqa: E402
from analyze import heat, STRAIN_RANGE   # noqa: E402
from simulate import bone_cores          # noqa: E402
from pose import pose_body               # noqa: E402
import raster                            # noqa: E402

INK, MUTED, BONE = (17, 17, 17), (111, 106, 99), (244, 241, 236)
SKIN = (0.78, 0.62, 0.52)


def garment_rgb(sim_dir: Path):
    g = json.loads((ROOT / json.loads((sim_dir / "sim.json").read_text())["garment"]).read_text())
    h = g["material"]["baseColorHex"]
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def render(bv, bf, gv, gf, gcol, pos, zc=1.18, ortho=0.95, W=300, H=380):
    cam = {"position": pos, "target": [0, 0, zc], "focal_mm_35": None, "ortho_height_m": ortho, "width": W, "height": H}
    rgb, _, _ = raster.render([{"v": bv, "f": bf, "color": SKIN, "smooth": True},
                               {"v": gv, "f": gf, "color": gcol, "smooth": True}], cam, background=BONE)
    return Image.fromarray(rgb)


def lineup(items, path, title, strain=False, pos=(0, -4, 1.18)):
    b = np.load(OUT / "body" / "body.npz")
    tiles = []
    for label, d in items:
        dr = np.load(d / "draped.npz")
        a = json.loads((d / "analysis.json").read_text())
        col = heat(dr["strain_course"]) if strain else garment_rgb(d)
        im = render(dr["body_v"], b["f"], dr["v"], dr["f"], col, list(pos))
        t = Image.new("RGB", (im.width, im.height + 64), "white")
        t.paste(im, (0, 0))
        dd = ImageDraw.Draw(t)
        dd.text((10, im.height + 6), label, fill=INK)
        dd.text((10, im.height + 24), f"hem {-a['hem']['below_crotch_cm']:+.1f} cm vs crotch", fill=MUTED)
        dd.text((10, im.height + 40), f"chest stretch {a['chest']['course_strain_mean'] * 100:+.1f}%", fill=MUTED)
        tiles.append(t)
    out = Image.new("RGB", (sum(t.width for t in tiles), tiles[0].height + 34), "white")
    x = 0
    for t in tiles:
        out.paste(t, (x, 34)); x += t.width
    dd = ImageDraw.Draw(out)
    dd.text((10, 10), title, fill=INK)
    if strain:
        lo, hi = STRAIN_RANGE
        bar = heat(np.linspace(lo, hi, 300))
        for i, c in enumerate(bar):
            dd.line([(out.width - 330 + i, 12), (out.width - 330 + i, 24)], fill=tuple(int(255 * v) for v in c))
        dd.text((out.width - 400, 10), f"{lo * 100:.0f}%", fill=MUTED)
        dd.text((out.width - 24, 10), f"+{hi * 100:.0f}%", fill=MUTED)
    out.save(path)


def process_gif(sim_dir: Path, path: Path):
    """The simulation step by step: body as the collider saw it at each snapshot, garment as simulated."""
    b = dict(np.load(OUT / "body" / "body.npz"))
    meta = json.loads((sim_dir / "sim.json").read_text())
    st = meta["settings"]
    sew, grow, end = st["frames"]
    pw = st.get("pose_window", [120, 240])
    s = np.load(sim_dir / "sim.npz")
    g = json.loads((ROOT / meta["garment"]).read_text())
    faces = np.load(ROOT / g["mesh"]["file"])["faces"]
    core = bone_cores(b["v"], list(b["bone_names"]), b["bone_heads"], b["bone_tails"], b["skin_weights"])
    shrunk = core + st["shrink"] * (b["v"] - core)
    posed = pose_body(b, st["pose"])[0] if st.get("pose") else b["v"]
    gcol = garment_rgb(sim_dir)
    notes = {1: "panels wrapped around a body shrunk toward its bones", 20: "sewing the seams",
             40: "seams closed and welded", 80: "body grown back to its real shape, gravity on",
             120: "arms start lowering from the A-pose", 160: "arms lowering", 200: "arms lowering",
             240: "natural stance reached", 280: "settling", end: "settled: the result"}
    frames = []
    for fr, co in zip(s["frames"], s["snaps"]):
        if fr <= sew:
            body = shrunk
        elif fr < grow:
            t = (fr - sew) / (grow - sew); body = shrunk + t * (b["v"] - shrunk)
        else:
            t = np.clip((fr - pw[0]) / (pw[1] - pw[0]), 0, 1); body = b["v"] + t * (posed - b["v"])
        im = render(body, b["f"], co, faces, gcol, [2.4, -3.6, 1.2], zc=1.15, ortho=1.15, W=420, H=480)
        canvas = Image.new("RGB", (im.width, im.height + 40), "white"); canvas.paste(im, (0, 0))
        dd = ImageDraw.Draw(canvas)
        dd.text((10, im.height + 6), f"frame {fr}/{end}", fill=INK)
        dd.text((10, im.height + 22), notes.get(int(fr), ""), fill=MUTED)
        frames.append(canvas)
    frames[0].save(path, save_all=True, append_images=frames[1:] + [frames[-1]] * 3,
                   duration=[900] * len(frames) + [900] * 3, loop=0)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=OUT / "figures")
    a = ap.parse_args(argv)
    a.out.mkdir(parents=True, exist_ok=True)
    sizes = [(f"UNIQLO {s}", OUT / "sim" / s) for s in ("XXS", "XS", "S", "M", "L", "XL", "XXL", "3XL")]
    lineup(sizes, a.out / "lineup_front.png", "UNIQLO Crew Neck T, every size on the same body (front)")
    lineup(sizes, a.out / "lineup_strain_back.png", "Where each size stretches (back): crosswise strain against the "
           "flat pattern", strain=True, pos=(0, 4, 1.18))
    sp = OUT / "sim" / "snowpeak_s"
    lineup([("Snow Peak S (front)", sp)], a.out / "_sp_front.png", "")
    process_gif(OUT / "sim" / "S", a.out / "simulation_S.gif")
    print("->", rel(a.out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
