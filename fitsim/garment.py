"""Stage 2: garment spec. Panels (traced from inputs/panels/ photos, or a labelled placeholder drafted from the size
chart), seam pairs, fabric in solver units, material from fabric.jpg, and the solver mesh.

    .venv/bin/python fitsim/garment.py [--size S] [--h 1.2] [--inputs inputs] [--out fitsim/out/garment]

Needs fitsim/out/calibration/calibration.json (run calibrate.py first, same --h).
Writes garment_<size>.json, garment_<size>_mesh.npz, garment_<size>_panels.png, fabric_texture.png.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pattern as P                                                              # noqa: E402
from common import OUT, INPUTS, ROOT, load_input, input_path, write_json, rel   # noqa: E402

PLACEHOLDER_COLOR = ("07", "Gray")


def catalog_hex(product_id: str, code: str) -> str | None:
    try:
        cat = json.loads((ROOT / "web" / "public" / "catalog.json").read_text())
        it = next(i for i in cat["items"] if i["id"] == product_id)
        return next(c["hex"] for c in it["colors"] if c["code"] == code)
    except (StopIteration, FileNotFoundError, KeyError):
        return None


def knit_texture(hex_color: str, px: int = 512, cm: float = 4.0) -> tuple[bytes, float]:
    """Procedural single-jersey face (V-shaped loops in wales), deterministic. Placeholder for fabric.jpg.
    Gauge ~7 wales/cm and ~9 courses/cm (typical 160 g/m2 jersey). Returns PNG bytes and the tile width in cm."""
    from PIL import Image
    import io
    rgb = np.array([int(hex_color[i:i + 2], 16) for i in (1, 3, 5)], float) / 255.0
    yy, xx = np.mgrid[0:px, 0:px] / px * cm          # cm
    wx, cy = 1 / 7.0, 1 / 9.0
    u = (xx / wx) % 1.0 - 0.5                        # across a wale
    v = (yy / cy) % 1.0
    leg = np.abs(np.abs(u) - 0.25 - 0.18 * (v - 0.5))  # two legs of a V
    shade = 0.78 + 0.22 * np.exp(-(leg / 0.09) ** 2) - 0.10 * np.exp(-((np.abs(u) - 0.5) / 0.05) ** 2)
    img = np.clip(rgb[None, None] * shade[..., None] * 1.05, 0, 1)
    buf = io.BytesIO()
    Image.fromarray((img * 255).astype(np.uint8)).save(buf, "PNG")
    return buf.getvalue(), cm


def photo_texture(path: Path, width_cm: float | None) -> tuple[bytes, float | None, str]:
    """fabric.jpg -> square, seamless tile (half-offset cross-fade), 1024 px. Mean colour returned as hex."""
    from PIL import Image, ImageOps
    import io
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    s = min(im.size)
    im = im.crop(((im.width - s) // 2, (im.height - s) // 2, (im.width + s) // 2, (im.height + s) // 2))
    a = np.asarray(im.resize((1024, 1024), Image.LANCZOS)).astype(float)
    b = np.roll(a, (512, 512), axis=(0, 1))
    t = np.linspace(0, 1, 1024)
    w = np.minimum(t, 1 - t)[:, None] * np.minimum(t, 1 - t)[None, :]
    w = (w / w.max())[..., None]
    out = a * w + b * (1 - w)
    buf = io.BytesIO()
    Image.fromarray(out.astype(np.uint8)).save(buf, "PNG")
    mean = a.reshape(-1, 3).mean(axis=0)
    return buf.getvalue(), width_cm, "#%02X%02X%02X" % tuple(int(x) for x in mean)


def fabric_block(fab: dict, prov: dict, cal: dict, mesh: dict, cal_path: Path) -> dict:
    """Measured fabric -> Blender cloth parameters (per calibration) and the per-vertex mass of this mesh."""
    F = mesh["faces"]
    r = mesh["rest_cm"] / 100.0
    e1, e2 = r[F[:, 1]] - r[F[:, 0]], r[F[:, 2]] - r[F[:, 0]]
    area = 0.5 * np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum()
    lam = cal["lambda"]
    real = cal["real_units"]
    m_total = real["mass_kg_per_m2"] * area
    return {
        "measured": {k: v for k, v in fab.items() if not k.startswith("_")},
        "provenance": prov,
        "garment_area_m2": float(area), "garment_mass_g": float(m_total * 1000),
        "solver": {
            "engine": "blender_cloth", "calibration": rel(cal_path),
            "lambda": lam,
            "mass_per_vertex": float(m_total / len(r) * lam),
            "tension": real["tension"] * lam, "compression": real["compression"] * lam,
            "shear": real["shear"] * lam, "bending": real["bending"] * lam, "friction": real["friction"],
            "units_note": "Blender cloth units at mass x lambda (static drape depends only on stiffness / mass). "
                          "Tension/compression/shear from the course stretch test, bending from the cantilever, "
                          "both calibrated at h = %.2f cm. Friction is not calibrated (see calibration.json)."
                          % cal["h_cm"],
        },
    }


def build(size: str, h: float, inputs: Path, out: Path, pattern: dict | None = None, extra_prov: dict | None = None,
          fabric: tuple[dict, dict] | None = None, cal_path: Path | None = None, chart_row: dict | None = None):
    chart, chart_prov = load_input("size_chart.json", inputs)
    if chart_row is not None:                       # a hypothetical size (stress tests); not in the chart
        chart = dict(chart, sizes=dict(chart["sizes"], **{size: chart_row}))
    fab, fab_prov = fabric or load_input("fabric.json", inputs)
    cal_path = cal_path or OUT / "calibration" / "calibration.json"
    if not cal_path.exists():
        raise SystemExit("run fitsim/calibrate.py first")
    cal = json.loads(cal_path.read_text())
    if abs(cal["h_cm"] - h) > 1e-6:
        raise SystemExit(f"calibration was made at h = {cal['h_cm']} cm, garment mesh h = {h} cm: rerun calibrate.py")
    if size not in chart["sizes"]:
        raise SystemExit(f"size {size} not in size_chart.json ({list(chart['sizes'])})")
    template = P.draft_tee(chart["sizes"][size], size)
    panels_dir, panels_prov = input_path("panels", inputs)
    trace_diag = None
    if pattern is None:
        if panels_dir is not None:
            from trace import trace_dir
            pattern, trace_diag = trace_dir(panels_dir, template)
            pattern["size"] = size
            panels_prov.update(method="traced from photos with the ruler (fitsim/trace.py)")
        else:
            pattern = template
            panels_prov.update(method="PLACEHOLDER: drafted from size_chart.json with T-shirt drafting conventions "
                                      "(pattern.draft_rules); not traced")
    mesh = P.mesh_pattern(pattern, h)
    seam_check = P.check_seams(pattern)
    measured = P.measure_pattern(pattern)
    chart_row = chart["sizes"][size]
    vs_chart = {k: {"chart": chart_row[k], "pattern": measured[k], "diff_cm": measured[k] - chart_row[k]}
                for k in ("chestCm", "lengthCm", "shoulderCm", "sleeveCm") if k in chart_row}

    # material
    tex_path, tex_prov = input_path("fabric.jpg", inputs)
    out.mkdir(parents=True, exist_ok=True)
    if tex_path is not None:
        png, width_cm, hex_color = photo_texture(tex_path, fab.get("textureWidthCm"))
        mat_note = "tileable crop of fabric.jpg" + ("" if width_cm else "; scale unknown (fabric.json textureWidthCm)")
    else:
        hex_color = catalog_hex(chart.get("productId", ""), PLACEHOLDER_COLOR[0]) or "#8A8A8A"
        png, width_cm = knit_texture(hex_color)
        mat_note = (f"PLACEHOLDER: procedural jersey knit tinted {PLACEHOLDER_COLOR[1]} ({hex_color}, UNIQLO catalog "
                    f"colour {PLACEHOLDER_COLOR[0]}); fabric.jpg was missing")
    (out / "fabric_texture.png").write_bytes(png)
    material = {"baseColorTexture": rel(out / "fabric_texture.png"), "textureWidthCm": width_cm,
                "baseColorHex": hex_color, "roughness": 0.9, "note": mat_note, "provenance": tex_prov}

    prov = {"panels": panels_prov, "size_chart.json": chart_prov, "fabric.json": fab_prov, "fabric.jpg": tex_prov}
    prov.update(extra_prov or {})
    mesh_file = out / f"garment_{size}_mesh.npz"
    np.savez(mesh_file, rest_cm=mesh["rest_cm"], faces=mesh["faces"], panel=mesh["panel"],
             seam_pairs=mesh["seam_pairs"], panel_names=mesh["panel_names"],
             edge_vids=np.array(json.dumps(mesh["edge_vids"])), h_cm=h)
    doc = {
        "stage": "garment", "garment": chart.get("garment", "tee"), "size": size,
        "provenance": prov,
        "pattern": {"units": "cm", "coordinates": P.__doc__.strip().split("\n\n")[1].replace("\n", " "),
                    "panels": pattern["panels"], "seams": pattern["seams"], "free_edges": pattern["free_edges"],
                    "construction": pattern.get("construction")},
        "checks": {"pattern_vs_size_chart": vs_chart, "seams": seam_check},
        "fabric": fabric_block(fab, fab_prov, cal, mesh, cal_path),
        "material": material,
        "mesh": {"file": rel(mesh_file), "h_cm": h, "vertices": int(len(mesh["rest_cm"])),
                 "triangles": int(len(mesh["faces"])), "seam_vertex_pairs": int(len(mesh["seam_pairs"]))},
    }
    if trace_diag:
        doc["trace"] = trace_diag
    write_json(out / f"garment_{size}.json", doc)
    tag = "TRACED" if trace_diag else "PLACEHOLDER (drafted from the size chart, not traced)"
    P.draw(pattern, out / f"garment_{size}_panels.png", f"{chart.get('garment', 'tee')} size {size} - {tag}",
           mesh=mesh, px_per_cm=7)
    return doc


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "garment")
    ap.add_argument("--size", default=None, help="default: size_chart.json mySize")
    ap.add_argument("--h", type=float, default=1.2)
    a = ap.parse_args(argv)
    chart, _ = load_input("size_chart.json", a.inputs)
    size = a.size or chart["mySize"]
    doc = build(size, a.h, a.inputs, a.out)
    for k, v in doc["checks"]["pattern_vs_size_chart"].items():
        print(f"  {k:<11} chart {v['chart']:6.1f}  pattern {v['pattern']:6.2f}  ({v['diff_cm']:+.2f})")
    fb = doc["fabric"]
    print(f"  mesh {doc['mesh']['vertices']} verts, area {fb['garment_area_m2']:.3f} m2, mass {fb['garment_mass_g']:.0f} g;"
          f" solver: {json.dumps({k: round(v, 5) for k, v in fb['solver'].items() if isinstance(v, float)})}")
    print("->", rel(a.out / f"garment_{size}.json"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
