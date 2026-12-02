"""2D shape lock for a top: move the try-on's hem to the row the size chart predicts, by a smooth vertical remap of
the torso band (garment + the top of the trousers under it). No inpainting: the strip under the hem is stretched or
compressed, never invented. Usage from Python: lock_hem(result_img, hem_from, hem_to, x0, x1, y_top)."""
import numpy as np
from PIL import Image
from scipy import ndimage


def remap_rows(a, mapping):
    """a: HxWxC float; mapping: H array of source rows (float) for each destination row. Linear interpolation."""
    y0 = np.clip(np.floor(mapping).astype(int), 0, a.shape[0] - 1)
    y1 = np.clip(y0 + 1, 0, a.shape[0] - 1)
    t = (mapping - np.floor(mapping))[:, None, None]
    return a[y0] * (1 - t) + a[y1] * t


def lock_hem(img, hem_from, hem_to, x0, x1, y_top, below=None, feather=None):
    """Move the hem at row hem_from to hem_to inside columns [x0, x1). Rows above y_top and below `below` stay put;
    in between, rows are stretched/compressed piecewise linearly. The band fades into the untouched photo over
    `feather` columns on each side."""
    a = np.asarray(img.convert('RGB')).astype(float)
    H, W = a.shape[:2]
    d = hem_to - hem_from
    if below is None:
        below = int(min(H - 1, max(hem_from, hem_to) + max(3 * abs(d), 0.06 * H)))
    dst = np.arange(H, dtype=float)
    src = dst.copy()
    # destination rows [y_top, hem_to] <- source [y_top, hem_from]; [hem_to, below] <- [hem_from, below]
    up = (dst >= y_top) & (dst <= hem_to)
    src[up] = y_top + (dst[up] - y_top) * (hem_from - y_top) / max(hem_to - y_top, 1)
    lo = (dst > hem_to) & (dst <= below)
    src[lo] = hem_from + (dst[lo] - hem_to) * (below - hem_from) / max(below - hem_to, 1)
    warped = remap_rows(a, src)
    if feather is None:
        feather = max(4, int(0.04 * W))
    xs = np.arange(W, dtype=float)
    wx = np.clip(np.minimum(xs - (x0 - feather), (x1 + feather) - xs) / feather, 0, 1)
    out = a * (1 - wx[None, :, None]) + warped * wx[None, :, None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def lock_sleeve(img, shoulder, elbow, end_from_px, end_to_px, half_width_px, top_px=None):
    """Move a short sleeve's end along the upper arm: rotate a crop so shoulder->elbow points straight down, remap
    rows there (lock_hem), rotate back, and blend into the photo only inside a feathered band around the arm.
    end_from_px / end_to_px: distances from the shoulder point along the arm, in pixels."""
    a = np.asarray(img.convert('RGB')).astype(float)
    H, W = a.shape[:2]
    sx, sy = shoulder
    ex, ey = elbow
    ang = np.degrees(np.arctan2(ex - sx, ey - sy))  # angle of the arm from straight down
    R = int(max(end_from_px, end_to_px) * 1.8 + half_width_px * 2)
    x0, y0, x1, y1 = int(max(0, sx - R)), int(max(0, sy - R)), int(min(W, sx + R)), int(min(H, sy + R))
    crop = img.convert('RGB').crop((x0, y0, x1, y1))
    cx, cy = sx - x0, sy - y0
    up = crop.rotate(-ang, resample=Image.BICUBIC, center=(cx, cy))  # arm now points down from (cx, cy)
    top = cy + (top_px if top_px is not None else 0.3 * end_from_px)
    moved = lock_hem(up, cy + end_from_px, cy + end_to_px, cx - half_width_px, cx + half_width_px, int(top),
                     feather=max(3, int(0.25 * half_width_px)))
    back = np.asarray(moved.rotate(ang, resample=Image.BICUBIC, center=(cx, cy))).astype(float)
    # band around the arm segment in the photo, feathered
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(float)
    d = np.array([ex - sx, ey - sy])
    L = np.linalg.norm(d)
    u = d / L
    t = (xx - sx) * u[0] + (yy - sy) * u[1]
    n = np.abs(-(xx - sx) * u[1] + (yy - sy) * u[0])
    reach = max(end_from_px, end_to_px) * 1.6
    feather = max(3.0, 0.3 * half_width_px)
    w = np.clip((half_width_px - n) / feather, 0, 1) * np.clip(t / feather, 0, 1) * np.clip((reach - t) / feather, 0, 1)
    out = a.copy()
    out[y0:y1, x0:x1] = a[y0:y1, x0:x1] * (1 - w[..., None]) + back * w[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
