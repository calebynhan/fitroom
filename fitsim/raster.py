"""Deterministic software renderer (numpy + Pillow): pinhole or orthographic camera, z-buffer, Lambert shading,
per-object id buffer (for silhouettes). No OpenGL, so it runs headless anywhere and gives the same pixels every run.

Camera (pipeline space: metres, Z up, the body faces -Y, so a front camera sits at -Y looking toward +Y):
  {"position": [x,y,z], "target": [x,y,z], "focal_mm_35": 50 (35 mm-equivalent focal length; None = orthographic),
   "ortho_height_m": 2.0 (orthographic only), "width": px, "height": px}
"""
from __future__ import annotations

import numpy as np
from PIL import Image


def camera_basis(cam: dict):
    pos, tgt = np.asarray(cam["position"], float), np.asarray(cam["target"], float)
    fwd = tgt - pos
    fwd /= np.linalg.norm(fwd)
    up0 = np.array([0.0, 0.0, 1.0]) if abs(fwd[2]) < 0.99 else np.array([0.0, 1.0, 0.0])
    right = np.cross(fwd, up0); right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    return pos, right, up, fwd


def project(v: np.ndarray, cam: dict) -> tuple[np.ndarray, np.ndarray]:
    """World points -> (pixel xy (n,2), depth along the view axis (n,))."""
    pos, right, up, fwd = camera_basis(cam)
    W, H = cam["width"], cam["height"]
    d = v - pos
    x, y, z = d @ right, d @ up, d @ fwd
    if cam.get("focal_mm_35"):
        # 35 mm equivalent: 36 x 24 mm frame; use the image diagonal like phone EXIF does
        diag_px = np.hypot(W, H)
        f_px = cam["focal_mm_35"] / np.hypot(36.0, 24.0) * diag_px
        px = W / 2 + f_px * x / z
        py = H / 2 - f_px * y / z
    else:
        s = H / cam["ortho_height_m"]
        px = W / 2 + s * x
        py = H / 2 - s * y
    return np.stack([px, py], axis=1), z


def cm_per_px_at(cam: dict, depth_m: float) -> float:
    if cam.get("focal_mm_35"):
        f_px = cam["focal_mm_35"] / np.hypot(36.0, 24.0) * np.hypot(cam["width"], cam["height"])
        return 100.0 * depth_m / f_px
    return 100.0 * cam["ortho_height_m"] / cam["height"]


def render(objects: list[dict], cam: dict, light_dir=None, background=(255, 255, 255)):
    # light_dir: direction from the subject toward the light (default: front-left, above)
    """objects: [{v, f, color (3,) 0..1 or per-vertex (n,3), id}] -> (rgb uint8 (H,W,3), id buffer int (H,W),
    depth (H,W)). id buffer is -1 where nothing was drawn."""
    W, H = cam["width"], cam["height"]
    zbuf = np.full((H, W), np.inf)
    ids = np.full((H, W), -1, np.int32)
    rgb = np.empty((H, W, 3))
    rgb[:] = np.asarray(background, float) / 255.0
    _, right, up, fwd = camera_basis(cam)
    L = np.asarray(light_dir, float) if light_dir is not None else (-fwd + 0.6 * up - 0.3 * right)
    L = L / np.linalg.norm(L)
    for obj in objects:
        v, f = np.asarray(obj["v"], float), np.asarray(obj["f"], np.int64)
        p, z = project(v, cam)
        col = np.asarray(obj.get("color", (0.8, 0.8, 0.8)), float)
        fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
        fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
        fn = np.where((fn @ fwd)[:, None] > 0, -fn, fn)   # two-sided: face the camera
        shade = 0.35 + 0.65 * np.clip(fn @ L, 0, 1)
        fcol = col[f].mean(axis=1) if col.ndim == 2 else np.broadcast_to(col, (len(f), 3))
        smooth = obj.get("smooth", False)
        if smooth:     # Gouraud: per-vertex colour x shade, interpolated
            vn = np.zeros_like(v)
            for k in range(3):
                np.add.at(vn, f[:, k], np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]]))
            vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
            vn = np.where((vn @ fwd)[:, None] > 0, -vn, vn)
            vsh = 0.35 + 0.65 * np.clip(vn @ L, 0, 1)
            vcol = (col if col.ndim == 2 else np.broadcast_to(col, (len(v), 3))) * vsh[:, None]
        P, Z = p[f], z[f]                                         # (m,3,2), (m,3)
        ok = (Z > 1e-3).all(axis=1)
        lo = np.floor(P.min(axis=1)).astype(int); hi = np.ceil(P.max(axis=1)).astype(int)
        ok &= (hi[:, 0] >= 0) & (lo[:, 0] < W) & (hi[:, 1] >= 0) & (lo[:, 1] < H)
        for t in np.nonzero(ok)[0]:
            x0, y0 = max(lo[t, 0], 0), max(lo[t, 1], 0)
            x1, y1 = min(hi[t, 0], W - 1), min(hi[t, 1], H - 1)
            if x1 < x0 or y1 < y0:
                continue
            (ax, ay), (bx, by), (cx, cy) = P[t]
            den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(den) < 1e-12:
                continue
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            w0 = ((by - cy) * (xs - cx) + (cx - bx) * (ys - cy)) / den
            w1 = ((cy - ay) * (xs - cx) + (ax - cx) * (ys - cy)) / den
            w2 = 1 - w0 - w1
            inside = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
            if not inside.any():
                continue
            zz = w0 * Z[t, 0] + w1 * Z[t, 1] + w2 * Z[t, 2]
            sub = zbuf[y0:y1 + 1, x0:x1 + 1]
            win = inside & (zz < sub)
            if win.any():
                sub[win] = zz[win]
                ids[y0:y1 + 1, x0:x1 + 1][win] = obj.get("id", 0)
                if smooth:
                    c3 = vcol[f[t]]
                    rgb[y0:y1 + 1, x0:x1 + 1][win] = (w0[win, None] * c3[0] + w1[win, None] * c3[1] +
                                                      w2[win, None] * c3[2])
                else:
                    rgb[y0:y1 + 1, x0:x1 + 1][win] = fcol[t] * shade[t]
    return (np.clip(rgb, 0, 1) * 255).astype(np.uint8), ids, zbuf


def save(rgb: np.ndarray, path) -> None:
    Image.fromarray(rgb).save(path, optimize=True)
