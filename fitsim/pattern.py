"""Sewing-pattern model for a T-shirt: panels as dense 2-D outlines (cm) with named corners and edges, seam pairs,
drafting from a size chart, measuring a pattern back, meshing and drawing.

Panel coordinates: cm, x right, y up, the panel seen from the OUTSIDE (right side of the fabric), outline
counter-clockwise. Front: x > 0 is the wearer's left. Back (seen from behind): x > 0 is the wearer's right.
Sleeves: cap up; for sleeve_l the x > 0 half of the cap joins the back armhole, for sleeve_r the front armhole.
Because every panel is CCW seen from outside, every seam joins edge A run forward with edge B run backward.
"""
from __future__ import annotations

import math

import numpy as np

STEP_CM = 0.25   # outline sampling

TORSO_EDGES = {   # corner order (CCW) and edge names
    "front": (["hem_r", "hem_l", "underarm_l", "sp_l", "hps_l", "hps_r", "sp_r", "underarm_r"],
              ["hem", "side_l", "armhole_l", "shoulder_l", "neck", "shoulder_r", "armhole_r", "side_r"]),
    "back": (["hem_l", "hem_r", "underarm_r", "sp_r", "hps_r", "hps_l", "sp_l", "underarm_l"],
             ["hem", "side_r", "armhole_r", "shoulder_r", "neck", "shoulder_l", "armhole_l", "side_l"]),
}
SLEEVE_EDGES = (["cuff_b", "cuff_a", "underarm_a", "top", "underarm_b"], ["cuff", "seam_a", "cap_a", "cap_b", "seam_b"])
SEAMS = [
    ("front.shoulder_l", "back.shoulder_l"), ("front.shoulder_r", "back.shoulder_r"),
    ("front.side_l", "back.side_l"), ("front.side_r", "back.side_r"),
    ("sleeve_l.cap_a", "back.armhole_l"), ("sleeve_l.cap_b", "front.armhole_l"),
    ("sleeve_r.cap_a", "front.armhole_r"), ("sleeve_r.cap_b", "back.armhole_r"),
    ("sleeve_l.seam_a", "sleeve_l.seam_b"), ("sleeve_r.seam_a", "sleeve_r.seam_b"),
]
FREE_EDGES = ["front.hem", "back.hem", "front.neck", "back.neck", "sleeve_l.cuff", "sleeve_r.cuff"]


# ---------------------------------------------------------------------------------------------- curves
def _resample(pts: np.ndarray, step: float = STEP_CM, closed: bool = False) -> np.ndarray:
    p = np.vstack([pts, pts[:1]]) if closed else pts
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(math.ceil(s[-1] / step)) + 1)
    t = np.linspace(0, s[-1], n)
    out = np.stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], axis=1)
    return out[:-1] if closed else out


def bezier(p0, p1, p2, p3, n=200):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = map(np.asarray, (p0, p1, p2, p3))
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


def polylen(p: np.ndarray) -> float:
    return float(np.linalg.norm(np.diff(p, axis=0), axis=1).sum())


def make_panel(name: str, kind: str, pieces: list[np.ndarray], corners: list[str], edges: list[str],
               side: str | None = None) -> dict:
    """pieces[i] = polyline of edge i from corner i to corner i+1 (inclusive ends)."""
    outline, idx = [], []
    for pc in pieces:
        pc = _resample(np.asarray(pc, float))
        idx.append(len(outline))
        outline.extend(pc[:-1].tolist())
    return {"name": name, "kind": kind, "side": side, "outline": outline,
            "corners": dict(zip(corners, idx)),
            "edges": [{"name": e, "from": corners[i], "to": corners[(i + 1) % len(corners)]} for i, e in enumerate(edges)],
            "grain": [0.0, 1.0]}


def edge_points(panel: dict, edge: str) -> np.ndarray:
    o = np.asarray(panel["outline"])
    e = next(x for x in panel["edges"] if x["name"] == edge)
    i0, i1 = panel["corners"][e["from"]], panel["corners"][e["to"]]
    ids = list(range(i0, i1 + 1)) if i1 > i0 else list(range(i0, len(o))) + list(range(0, i1 + 1))
    return o[ids]


def panel_by_name(pattern: dict, name: str) -> dict:
    return next(p for p in pattern["panels"] if p["name"] == name)


def edge_ref(pattern: dict, ref: str) -> np.ndarray:
    pn, en = ref.split(".")
    return edge_points(panel_by_name(pattern, pn), en)


# ---------------------------------------------------------------------------------------------- drafting
# Drafting conventions anchored to one measured T-shirt (the owner's Snow Peak S, chest 104, measured flat
# 2026-11-30): straight armhole 22 cm (end of shoulder seam to armpit seam), sleeve 36 cm round at the underarm and
# 32 cm at the opening. The first conventions (armhole depth C/8 + 9.5, bicep 0.37 C) gave a ~4 cm sleeve cap, flatter
# than real T-shirts; with arms lowered it pulled hard over the shoulder.
ARMHOLE_STRAIGHT_AT_104 = 22.0
BICEP_AT_104 = 36.0
BICEP_GRADE = 0.25        # cm of bicep per cm of chest: ~1.5 cm a size, a typical industry grade (proportional
                          # scaling shrank the small sizes' sleeves twice as fast: XXS 32.5 cm)
CUFF_TAPER = 2.0


def draft_rules(m: dict) -> dict:
    """Derived construction measurements (cm) for a T-shirt from a size-chart row. These are drafting
    conventions, not data: they stand in for a traced pattern until inputs/panels/ exists (see the constants above)."""
    C, L, S, SL = m["chestCm"], m["lengthCm"], m["shoulderCm"], m["sleeveCm"]
    nw = 9.0 + (C - 106) / 48
    drop = 4.0
    # S is measured along the shoulder seams and across the back neck: seam = S/2 - neck half width
    Ws = nw + math.sqrt((S / 2 - nw) ** 2 - drop ** 2)
    arm = ARMHOLE_STRAIGHT_AT_104 + (C - 104) / 8          # straight armhole, grows ~0.75 cm per size
    return {
        "half_chest": C / 4,                 # per panel half (front and back each C/2 wide)
        "length_cb": L,                      # centre back neck seam to hem
        "back_neck_drop": 2.0, "front_neck_drop": 9.0,
        "neck_half_width": nw,
        "shoulder_drop": drop,
        "shoulder_half": Ws,
        "armhole_depth": drop + math.sqrt(max(arm ** 2 - (C / 4 - Ws) ** 2, 1.0)),   # HPS level down to the underarm
        "sleeve_from_sp": SL - S / 2,        # UNIQLO measures the sleeve from centre back
        "bicep": BICEP_AT_104 + BICEP_GRADE * (C - 104), "cuff_taper": CUFF_TAPER, "cap_ease": 0.5,
    }


def _torso(name: str, r: dict) -> dict:
    W, Ws, nw = r["half_chest"], r["shoulder_half"], r["neck_half_width"]
    Wh = r.get("hem_half", W)                 # hem half-width (straight side seam when equal to the chest)
    hps_y = r["length_cb"] + r["back_neck_drop"]
    sp_y = hps_y - r["shoulder_drop"]
    ua_y = hps_y - r["armhole_depth"]
    drop = r["front_neck_drop"] if name == "front" else r["back_neck_drop"]
    scoop = 1.0 if name == "front" else 0.6

    def armhole(sx):   # underarm -> shoulder point, on the side sx (+1 / -1)
        p0, p3 = (sx * W, ua_y), (sx * Ws, sp_y)
        p1 = (sx * (W - 2.6 * scoop), ua_y + 0.4)
        p2 = (sx * (Ws + 0.2), ua_y + 0.55 * (sp_y - ua_y))
        return bezier(p0, p1, p2, p3)

    def neck(sx_from):  # hps on side sx_from -> centre -> other hps
        a = bezier((sx_from * nw, hps_y), (sx_from * nw * 0.95, hps_y - drop * 0.75),
                   (sx_from * nw * 0.55, hps_y - drop), (0.0, hps_y - drop))
        b = a[::-1].copy(); b[:, 0] *= -1
        return np.vstack([a, b[1:]])

    s = 1 if name == "front" else -1   # x sign of the wearer's left
    L_, R_ = s, -s
    corners, edges = TORSO_EDGES[name]
    first, second = ("r", "l") if name == "front" else ("l", "r")
    sx = {"l": L_, "r": R_}
    pieces = [
        np.array([(-Wh, 0.0), (Wh, 0.0)]),                                       # hem (x: -Wh -> Wh)
        np.array([(Wh, 0.0), (W, ua_y)]),                                        # side on +x
        armhole(+1),                                                              # armhole on +x
        np.array([(Ws, sp_y), (nw, hps_y)]),                                     # shoulder on +x
        neck(+1),                                                                 # neck +x -> -x
        np.array([(-nw, hps_y), (-Ws, sp_y)]),                                   # shoulder on -x
        armhole(-1)[::-1],                                                        # armhole -x: sp -> underarm
        np.array([(-W, ua_y), (-Wh, 0.0)]),                                      # side on -x
    ]
    assert sx[second] == 1 and sx[first] == -1
    return make_panel(name, name, pieces, corners, edges)


def _cap(bw: float, ch: float, top_y: float, n: int = 200) -> np.ndarray:
    """Half cap from the x > 0 underarm point to the top: S-curve, flat at the top."""
    s = np.linspace(0, 1, n)
    x = bw / 2 * (1 - s)
    y = top_y - ch + ch * (0.5 - 0.5 * np.cos(np.pi * s)) ** 0.85
    return np.stack([x, y], axis=1)


def _sleeve(name: str, r: dict, armhole_len: float) -> dict:
    bw, top = r["bicep"], r["sleeve_from_sp"]
    cw = bw - 2 * r["cuff_taper"]
    target = armhole_len + r["cap_ease"]
    lo, hi = 1.0, 25.0
    for _ in range(60):                    # cap height whose half-cap length matches the armhole (+ ease)
        mid = 0.5 * (lo + hi)
        lo, hi = (mid, hi) if polylen(_cap(bw, mid, top)) < target else (lo, mid)
    ch = 0.5 * (lo + hi)
    cap_a = _cap(bw, ch, top)
    cap_b = _mirror_cap(cap_a)
    pieces = [np.array([(-cw / 2, 0.0), (cw / 2, 0.0)]), np.array([(cw / 2, 0.0), (bw / 2, top - ch)]), cap_a, cap_b,
              np.array([(-bw / 2, top - ch), (-cw / 2, 0.0)])]
    p = make_panel(name, "sleeve", pieces, *SLEEVE_EDGES, side=name[-1])
    p["cap_height"] = ch
    return p


def _mirror_cap(cap_a: np.ndarray) -> np.ndarray:
    """top -> x < 0 underarm point."""
    b = cap_a[::-1].copy()
    b[:, 0] *= -1
    return b


def draft_tee(m: dict, size: str, rules: dict | None = None) -> dict:
    """rules: construction measurements to use instead of draft_rules(m) (e.g. measured on a product photo)."""
    r = dict(draft_rules(m), **(rules or {}))
    front, back = _torso("front", r), _torso("back", r)
    ah = 0.5 * (polylen(edge_points(front, "armhole_l")) + polylen(edge_points(back, "armhole_l")))
    panels = [front, back, _sleeve("sleeve_l", r, ah), _sleeve("sleeve_r", r, ah)]
    return {"garment": "tee", "size": size, "units": "cm", "panels": panels,
            "seams": [{"a": a, "b": b, "b_reversed": True} for a, b in SEAMS], "free_edges": FREE_EDGES,
            "construction": r}


# ---------------------------------------------------------------------------------------------- checks
def check_seams(pattern: dict) -> list[dict]:
    """Each seam: lengths of both edges and the endpoint correspondence (A start <-> B end)."""
    out = []
    for s in pattern["seams"]:
        a, b = edge_ref(pattern, s["a"]), edge_ref(pattern, s["b"])
        out.append({"a": s["a"], "b": s["b"], "len_a_cm": polylen(a), "len_b_cm": polylen(b),
                    "diff_cm": polylen(a) - polylen(b)})
    return out


def measure_pattern(pattern: dict) -> dict:
    """Garment measurements read off the pattern, in the size chart's conventions (seam allowances: none)."""
    fr, bk = panel_by_name(pattern, "front"), panel_by_name(pattern, "back")
    sl = panel_by_name(pattern, "sleeve_l")
    of, ob = np.asarray(fr["outline"]), np.asarray(bk["outline"])
    chest = (abs(of[fr["corners"]["underarm_l"]][0] - of[fr["corners"]["underarm_r"]][0]) +
             abs(ob[bk["corners"]["underarm_l"]][0] - ob[bk["corners"]["underarm_r"]][0]))
    neck_b = edge_points(bk, "neck")
    cb_neck_y = neck_b[:, 1][np.argmin(np.abs(neck_b[:, 0]))]
    length = cb_neck_y - ob[:, 1].min()
    sp_l, sp_r = ob[bk["corners"]["sp_l"]], ob[bk["corners"]["sp_r"]]
    hps_l, hps_r = ob[bk["corners"]["hps_l"]], ob[bk["corners"]["hps_r"]]
    shoulder = polylen(np.array([sp_r, hps_r])) + polylen(np.array([hps_l, sp_l])) + abs(hps_l[0] - hps_r[0])
    osl = np.asarray(sl["outline"])
    sleeve_len = osl[sl["corners"]["top"]][1] - osl[:, 1].min()
    sleeve_cb = shoulder / 2 + sleeve_len
    return {"chestCm": chest, "lengthCm": length, "shoulderCm": shoulder, "sleeveCm": sleeve_cb,
            "_note": "shoulder measured along the back shoulder seams + back neck width; sleeve = shoulder/2 + "
                     "sleeve centre-line length"}


# ---------------------------------------------------------------------------------------------- meshing
def _inside_poly(pts: np.ndarray, poly: np.ndarray) -> np.ndarray:
    x, y = pts[:, 0][:, None], pts[:, 1][:, None]
    x0, y0 = poly[:, 0][None], poly[:, 1][None]
    x1, y1 = np.roll(poly[:, 0], -1)[None], np.roll(poly[:, 1], -1)[None]
    cond = (y0 > y) != (y1 > y)
    xin = x0 + (y - y0) * (x1 - x0) / np.where(y1 == y0, 1e-12, y1 - y0)
    return (cond & (x < xin)).sum(axis=1) % 2 == 1


def _seg_dist(pts, poly):
    a, b = poly, np.roll(poly, -1, axis=0)
    ab = b - a
    t = np.clip(((pts[:, None, :] - a[None]) * ab[None]).sum(-1) / np.maximum((ab ** 2).sum(-1), 1e-12)[None], 0, 1)
    d = pts[:, None, :] - (a[None] + t[..., None] * ab[None])
    return np.sqrt((d ** 2).sum(-1)).min(axis=1)


def mesh_pattern(pattern: dict, h: float) -> dict:
    """Triangulate every panel at target edge length h (cm). Paired seam edges get the same number of vertices so
    seam vertex i of edge A meets vertex (n - 1 - i) of edge B. Returns arrays (cm, 2-D rest positions)."""
    from scipy.spatial import Delaunay
    counts = {}
    for s in pattern["seams"]:
        la, lb = polylen(edge_ref(pattern, s["a"])), polylen(edge_ref(pattern, s["b"]))
        n = max(2, int(round(max(la, lb) / h)) + 1)
        counts[s["a"]] = counts[s["b"]] = n
    for e in pattern["free_edges"]:
        counts[e] = max(2, int(round(polylen(edge_ref(pattern, e)) / h)) + 1)

    V, F, P, B = [], [], [], []             # rest xy, faces, panel id, boundary edge label (-1 interior)
    edge_vids: dict[str, list[int]] = {}
    for pid, panel in enumerate(pattern["panels"]):
        bpts, blabel, bnames = [], [], []
        for e in panel["edges"]:
            ref = f"{panel['name']}.{e['name']}"
            pts = edge_points(panel, e["name"])
            n = counts[ref]
            seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
            sc = np.concatenate([[0], np.cumsum(seg)])
            t = np.linspace(0, sc[-1], n)
            q = np.stack([np.interp(t, sc, pts[:, 0]), np.interp(t, sc, pts[:, 1])], axis=1)
            start = len(bpts)
            bpts.extend(q[:-1].tolist())
            blabel.extend([len(bnames)] * (n - 1))
            bnames.append((ref, start, n))
        bpts = np.asarray(bpts)
        poly = bpts
        # interior: triangular lattice, kept away from the boundary
        lo, hi = poly.min(axis=0), poly.max(axis=0)
        dy = h * math.sqrt(3) / 2
        ys = np.arange(lo[1] + dy / 2, hi[1], dy)
        grid = []
        for j, y in enumerate(ys):
            xs = np.arange(lo[0] + (h / 2 if j % 2 else 0.0), hi[0], h)
            grid.extend([(x, y) for x in xs])
        grid = np.asarray(grid)
        grid = grid[_inside_poly(grid, poly)]
        grid = grid[_seg_dist(grid, poly) > 0.6 * h]
        pts = np.vstack([poly, grid])
        tri = Delaunay(pts).simplices
        cen = pts[tri].mean(axis=1)
        tri = tri[_inside_poly(cen, poly)]
        # orient CCW
        a, b, c = pts[tri[:, 0]], pts[tri[:, 1]], pts[tri[:, 2]]
        cross = (b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]
        tri = np.where((cross < 0)[:, None], tri[:, [0, 2, 1]], tri)
        tri = tri[np.abs(cross) > 1e-9]
        # every boundary segment must be a triangle edge
        nb = len(poly)
        es = {tuple(sorted(e)) for t in tri for e in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0]))}
        missing = [i for i in range(nb) if tuple(sorted((i, (i + 1) % nb))) not in es]
        if missing:
            raise RuntimeError(f"{panel['name']}: {len(missing)} boundary segments not in the triangulation "
                               f"(h = {h} cm too coarse for a curve?)")
        off = len(V)
        V.extend(pts.tolist()); F.extend((tri + off).tolist()); P.extend([pid] * len(pts))
        B.extend(blabel + [-1] * len(grid))
        for ref, start, n in bnames:
            ids = [off + (start + k) % nb for k in range(n)]
            edge_vids[ref] = ids
    V, F = np.asarray(V), np.asarray(F)
    pairs = []
    for s in pattern["seams"]:
        a, b = edge_vids[s["a"]], edge_vids[s["b"]][::-1]
        pairs.extend(zip(a, b))
    pairs = np.unique(np.sort(np.asarray(pairs), axis=1), axis=0)
    pairs = pairs[pairs[:, 0] != pairs[:, 1]]
    return {"rest_cm": V, "faces": F, "panel": np.asarray(P), "seam_pairs": pairs,
            "panel_names": np.array([p["name"] for p in pattern["panels"]]),
            "edge_names": np.array(list(edge_vids)), "edge_vids": edge_vids, "h_cm": h}


# ---------------------------------------------------------------------------------------------- drawing
def draw(pattern: dict, path, title: str = "", mesh: dict | None = None, overlays: list | None = None,
         px_per_cm: float = 8.0) -> None:
    """Panels at true scale on a 1 cm / 10 cm grid, corners, edge names, seam matches and lengths."""
    from PIL import Image, ImageDraw
    pads, gap = 6.0, 6.0
    boxes, x = [], pads
    for p in pattern["panels"]:
        o = np.asarray(p["outline"])
        lo, hi = o.min(axis=0), o.max(axis=0)
        boxes.append((x - lo[0], pads + 10 - lo[1], lo, hi))
        x += (hi - lo)[0] + gap
    Wcm = x + pads
    Hcm = max(b[3][1] - b[2][1] for b in boxes) + 2 * pads + 16
    W, H = int(Wcm * px_per_cm), int(Hcm * px_per_cm)
    im = Image.new("RGB", (W, H), "white")
    d = ImageDraw.Draw(im)
    for gx in range(0, int(Wcm) + 1):
        d.line([(gx * px_per_cm, 0), (gx * px_per_cm, H)], fill=(236, 233, 228) if gx % 10 else (214, 209, 200))
    for gy in range(0, int(Hcm) + 1):
        d.line([(0, H - gy * px_per_cm), (W, H - gy * px_per_cm)], fill=(236, 233, 228) if gy % 10 else (214, 209, 200))

    def T(pt, box):
        return ((pt[0] + box[0]) * px_per_cm, H - (pt[1] + box[1]) * px_per_cm)

    seam_of = {}
    for i, s in enumerate(pattern["seams"]):
        seam_of[s["a"]] = seam_of[s["b"]] = i + 1
    for p, box in zip(pattern["panels"], boxes):
        o = np.asarray(p["outline"])
        if mesh is not None:
            pid = list(mesh["panel_names"]).index(p["name"])
            for t in mesh["faces"][mesh["panel"][mesh["faces"][:, 0]] == pid]:
                q = [T(mesh["rest_cm"][k], box) for k in t]
                d.polygon(q, outline=(200, 196, 190))
        d.polygon([T(q, box) for q in o], outline=(17, 17, 17), width=2)
        for e in p["edges"]:
            ep = edge_points(p, e["name"])
            mid = ep[len(ep) // 2]
            ref = f"{p['name']}.{e['name']}"
            tag = f"{e['name']} {polylen(ep):.1f}" + (f" [S{seam_of[ref]}]" if ref in seam_of else "")
            cx, cy = T(mid, box)
            d.text((cx + 3, cy - 10), tag, fill=(58, 56, 53))
        for c, i in p["corners"].items():
            cx, cy = T(o[i], box)
            d.ellipse([cx - 3, cy - 3, cx + 3, cy + 3], fill=(139, 126, 102))
        lo = o.min(axis=0)
        tx, ty = T((lo[0], o[:, 1].max() + 4), box)
        d.text((tx, ty), p["name"].upper(), fill=(17, 17, 17))
    for ov in overlays or []:
        p = panel_by_name(pattern, ov["panel"]); box = boxes[pattern["panels"].index(p)]
        d.line([T(q, box) for q in ov["points"]] + [T(ov["points"][0], box)], fill=ov.get("color", (142, 42, 33)),
               width=1)
    d.text((8, 6), title + "   grid: 1 cm (major 10 cm)   [Sn] = seam pair n", fill=(17, 17, 17))
    im.save(path)
