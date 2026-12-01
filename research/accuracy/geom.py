"""Garment geometry on a photo: predict where a size's hem / sleeve end / chest width land (from the size chart and
stature), and measure the same in a try-on result. Uses the app's MediaPipe pose model (web/public/pose)."""
from pathlib import Path
import numpy as np
from PIL import Image
import mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions
from scipy import ndimage

MODEL = str(Path(__file__).resolve().parents[2] / 'web/public/pose/pose_landmarker_lite.task')
_lm = None

# anthropometric ratios to stature (ANSUR II men, means): side neck point (HPS) and biacromial breadth
HPS_RATIO = 0.845
BIACROMIAL_RATIO = 0.232


def pose(img):
    global _lm
    if _lm is None:
        _lm = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=MODEL), output_segmentation_masks=True, num_poses=1))
    a = np.array(img.convert('RGB'))
    r = _lm.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=a))
    if not r.pose_landmarks:
        return None
    h, w = a.shape[:2]
    pts = np.array([[p.x * w, p.y * h, p.visibility or 0] for p in r.pose_landmarks[0]])
    mask = r.segmentation_masks[0].numpy_view()[..., 0] > 0.5
    lab, n = ndimage.label(mask)
    if n > 1:
        mask = lab == 1 + int(np.argmax(ndimage.sum(mask, lab, range(1, n + 1))))
    return dict(pts=pts, mask=mask, w=w, h=h)


def frame(p, stature_cm):
    """Floor line, head top and cm per pixel for a standing full-length person."""
    pts, mask = p['pts'], p['mask']
    ys = np.nonzero(mask)[0]
    top = ys.min()
    feet = max(pts[[29, 30, 31, 32], 1].max(), 0)  # heels and toes
    floor = max(feet, ys.max() * 0.0 + feet)
    s = stature_cm / (floor - top)
    return dict(top=top, floor=floor, s=s)


def mid(pts, a, b):
    return (pts[a, :2] + pts[b, :2]) / 2


def predict_top(p, f, stature_cm, body_chest_cm, g):
    """g = UNIQLO garment row: lengthCm (body length at the back), chestCm (circumference), shoulderCm, sleeveCm
    (from centre back). Returns pixel positions: hem row, sleeve end distance from the shoulder along the arm, width."""
    s = f['s']
    hps_y = f['floor'] - HPS_RATIO * stature_cm / s
    hem_y = hps_y + g['lengthCm'] / s
    arm_from_acromion = g['sleeveCm'] - BIACROMIAL_RATIO * stature_cm / 2  # cm along the arm from the shoulder point
    # front-view width at the chest: a loose garment shows about its flat width; never narrower than the body
    body_front = body_chest_cm / np.pi * 1.18  # chest is wider than deep: front width of an ellipse with 0.7 aspect
    width = max(body_front + 1.0, 0.5 * g['chestCm'])
    return dict(hem_y=hem_y, sleeve_cm=arm_from_acromion, width_cm=width, hps_y=hps_y)


def garment_mask(out_img, in_img, hexcol, tol=40):
    """Pixels the try-on changed whose colour is near the garment's (catalog hex)."""
    o = np.asarray(out_img.convert('RGB')).astype(float)
    i = np.asarray(in_img.convert('RGB').resize(out_img.size, Image.LANCZOS)).astype(float)
    changed = ndimage.uniform_filter(np.abs(o - i).max(2), 3) > 24
    col = np.array([int(hexcol[k:k + 2], 16) for k in (1, 3, 5)], float)
    near = np.sqrt(((o - col) ** 2).sum(2)) < tol
    m = ndimage.binary_opening(changed & near, iterations=1)
    m = ndimage.binary_closing(m, iterations=2)
    lab, n = ndimage.label(m)
    if n > 1:
        m = lab == 1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1))))
    return m


def measure_top(m, p, f):
    pts = p['pts']
    s = f['s']
    sh = mid(pts, 11, 12)
    hp = mid(pts, 23, 24)
    cx = int(round((sh[0] + hp[0]) / 2))
    rows = np.flatnonzero(m.any(1))
    # hem: lowest row where the garment spans the torso centre column band
    band = slice(cx - 6, cx + 7)
    torso_rows = np.flatnonzero(m[:, band].mean(1) > 0.5)
    hem_y = torso_rows.max() if torso_rows.size else None
    # width at chest: 30% of the way from shoulders to hips; run through the centre
    y = int(round(sh[1] + 0.3 * (hp[1] - sh[1])))
    xs = np.flatnonzero(m[y])
    width = None
    if xs.size:
        br = np.flatnonzero(np.diff(xs) > 1)
        st, en = np.r_[xs[0], xs[br + 1]], np.r_[xs[br], xs[-1]]
        k = np.flatnonzero((st <= cx) & (en >= cx))
        if k.size:
            width = (en[k[0]] - st[k[0]] + 1) * s
    # sleeves: walk from the shoulder towards the elbow, then wrist; last point inside the garment
    sleeves = []
    for a, b, c in [(11, 13, 15), (12, 14, 16)]:
        path = [pts[a, :2] + t * (pts[b, :2] - pts[a, :2]) for t in np.linspace(0, 1, 60)] + \
               [pts[b, :2] + t * (pts[c, :2] - pts[b, :2]) for t in np.linspace(0, 1, 60)]
        inside = [m[int(round(q[1])), int(round(q[0]))] if 0 <= int(round(q[1])) < m.shape[0] and 0 <= int(round(q[0])) < m.shape[1] else False for q in path]
        last = max([i for i, v in enumerate(inside) if v], default=None)
        if last is None:
            sleeves.append(None)
            continue
        d = sum(np.linalg.norm(path[i + 1] - path[i]) for i in range(last))
        sleeves.append(d * s)
    return dict(hem_y=hem_y, width_cm=width, sleeve_cm=sleeves, top=rows.min() if rows.size else None)
