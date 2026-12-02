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


def garment_mask(out_img, in_img, hexcol=None, tol=40, box=None):
    """Pixels the try-on changed whose colour is near the garment's. The colour comes from the result itself (median
    of the changed pixels inside `box` = (x0, y0, x1, y1), e.g. the torso) when given: a catalogue hex is the product
    under studio light, and a room can render it far darker (a black tee in a dim room missed by a 40-unit test)."""
    o = np.asarray(out_img.convert('RGB')).astype(float)
    i = np.asarray(in_img.convert('RGB').resize(out_img.size, Image.LANCZOS)).astype(float)
    changed = ndimage.uniform_filter(np.abs(o - i).max(2), 3) > 24
    if box is not None:
        x0, y0, x1, y1 = [int(round(v)) for v in box]
        sel = changed[y0:y1, x0:x1]
        col = np.median(o[y0:y1, x0:x1][sel], 0) if sel.sum() > 50 else None
    else:
        col = None
    if col is None:
        col = np.array([int(hexcol[k:k + 2], 16) for k in (1, 3, 5)], float)
    near = np.sqrt(((o - col) ** 2).sum(2)) < tol
    m = ndimage.binary_opening(changed & near, iterations=1)
    m = ndimage.binary_closing(m, iterations=2)
    lab, n = ndimage.label(m)
    if n > 1:
        m = lab == 1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1))))
    return ndimage.binary_fill_holes(m)  # prints and logos inside the garment


def torso_box(p):
    """Shoulders to hips, between the hip landmarks: where a top's own colour is."""
    pts = p['pts']
    xs = sorted([pts[23, 0], pts[24, 0]])
    return (xs[0], (pts[11, 1] + pts[12, 1]) / 2 + 0.15 * abs(pts[23, 1] - pts[11, 1]), xs[1], (pts[23, 1] + pts[24, 1]) / 2)


def legs_box(p):
    """Knees to ankles, around both legs: where trousers' own colour is."""
    pts = p['pts']
    xs = sorted([pts[25, 0], pts[26, 0], pts[27, 0], pts[28, 0]])
    return (xs[0] - 10, min(pts[25, 1], pts[26, 1]), xs[-1] + 10, max(pts[27, 1], pts[28, 1]) - 10)


def measure_top(m, p, f):
    pts = p['pts']
    s = f['s']
    sh = mid(pts, 11, 12)
    hp = mid(pts, 23, 24)
    cx = int(round((sh[0] + hp[0]) / 2))
    rows = np.flatnonzero(m.any(1))
    # hem: median bottom edge over the torso's middle (the hips' width, every 4 px); robust to a curved or ragged hem
    half = max(4, int(0.35 * abs(pts[23, 0] - pts[24, 0])))
    edges = [np.flatnonzero(m[:, x]).max() for x in range(cx - half, cx + half + 1, 4) if 0 <= x < m.shape[1] and m[:, x].any()]
    hem_y = float(np.median(edges)) if edges else None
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


LEG_RATIO = 0.453  # crotch height / stature (BodyM men: leg length 0.453, SD 0.012)
SHOE_TOP_CM = 7.0  # where a full-length hem meets a low sneaker


def predict_bottom(f, stature_cm, g, body_inseam_cm=None):
    """g = UNIQLO pants garment row (inseamCm). Hem row in pixels; 'stacks' when the leg is longer than the gap to the shoe."""
    s = f['s']
    crotch = body_inseam_cm if body_inseam_cm else LEG_RATIO * stature_cm
    hem_cm = crotch - g['inseamCm']
    return dict(hem_y=f['floor'] - max(hem_cm, SHOE_TOP_CM) / s, hem_above_floor_cm=hem_cm, stacks=hem_cm < SHOE_TOP_CM)


def measure_bottom(m, p, f):
    """Lowest garment row near each ankle, as cm above the floor."""
    pts, s = p['pts'], f['s']
    out = []
    for ankle in (27, 28):
        x = int(round(pts[ankle, 0]))
        half = max(6, int(0.03 * m.shape[1]))
        cols = [np.flatnonzero(m[:, c]).max() for c in range(x - half, x + half + 1, 2) if 0 <= c < m.shape[1] and m[:, c].any()]
        out.append(round((f['floor'] - float(np.median(cols))) * s, 1) if cols else None)
    return dict(hem_above_floor_cm=out)


# Calibrated on UNIQLO's catalogue photos (calibrate_models.py, 2026-12-01): 40 standing models for the scale, 24 tops
# with a visible, untucked hem for where a top's body length starts. Leave-one-out hem error MAE 2.8 cm.
TAU = 0.304  # shoulder-midpoint to hip-midpoint landmark distance / stature
EPS = 0.062  # a top's body length starts this x stature above the shoulder landmarks' midpoint
# calibrate_sleeves.py (2026-12-02): 31 arms of 18 front-on, arms-down tee photos; typical error 1.7 cm
KAPPA = 0.129  # a short sleeve (from the centre back) ends (sleeve cm - KAPPA x stature) below the shoulder landmark


def predict_top_hem_landmarks(pts, stature_cm, length_cm):
    """Hem row (pixels) from pose landmarks only: no floor or head needed (works on cropped photos)."""
    sh, hp = mid(pts, 11, 12), mid(pts, 23, 24)
    s = TAU * stature_cm / float(np.linalg.norm(hp - sh))  # cm per pixel
    return sh[1] + (length_cm - EPS * stature_cm) / s, s
