"""N1: calibrate garment geometry against UNIQLO's own catalogue photos, which print the model's height and the size
worn in the image ("Height:6'/183cm Size:L"). Each photo is a real person of known height in a known size of a garment
whose measurements we have.

Two passes, both on MediaPipe pose landmarks (what the app has in the browser):
1. Full-length standing photos (UNIQLO's trouser shots): pixels per cm from the stated height (+ shoe), giving
   tau = shoulder-to-hip landmark distance / stature, sigma = shoulder landmark height / stature, and trouser hems.
2. Tops (cropped at the thigh, no floor): pixels per cm = tau x stature / shoulder-to-hip pixels; then the hem, sleeve
   end and chest width against the chart for the stated size. Constants:
   eps = (body length - hem distance below the shoulder landmark) / stature (where the garment's body length starts,
   above the shoulder landmark); sleeve offset = measured - (sleeve from centre back - half the shoulder breadth);
   width factor = visible chest width / half the garment chest.

Usage: python3 calibrate_models.py <dir of usgoods photos named <ID>_<colour>.jpg> <captions.json> <out dir>
"""
import json
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from geom import pose, mid, BIACROMIAL_RATIO, LEG_RATIO

ROOT = Path(__file__).resolve().parents[2]
SHOE_CM = 3.0  # sole + heel of the models' shoes, added to the stated height
EPS_PRIOR = 0.066  # first-pass value, only used to tell a tucked hem from a short one


def colour_mask(a, person, hexcol, region):
    """Garment pixels: inside the person, near the colourway's colour as lit in this photo."""
    x0, y0, x1, y1 = [int(round(v)) for v in region]
    x0, y0 = max(0, x0), max(0, y0)
    col = np.array([int(hexcol[k:k + 2], 16) for k in (1, 3, 5)], float)
    sub = a[y0:y1, x0:x1][person[y0:y1, x0:x1]]
    near = sub[np.sqrt(((sub - col) ** 2).sum(1)) < 70]
    if len(near) < 200:
        return None, None
    lit = np.median(near, 0)
    m = (np.sqrt(((a - lit) ** 2).sum(2)) < 38) & person
    m = ndimage.binary_closing(ndimage.binary_opening(m, iterations=1), iterations=3)
    lab, n = ndimage.label(m)
    if n == 0:
        return None, lit
    m = lab == 1 + int(np.argmax(ndimage.sum(m, lab, range(1, n + 1))))
    return ndimage.binary_fill_holes(m), lit


def standing_full_length(p):
    pts, mask = p['pts'], p['mask']
    ys = np.nonzero(mask)[0]
    feet = pts[[29, 30, 31, 32]]
    if not (pts[0, 2] > 0.5 and (feet[:, 2] > 0.5).sum() >= 2 and ys.min() > 4 and feet[:, 1].max() < mask.shape[0] - 4):
        return False
    hip_y, knee_y, ank_y = (pts[23, 1] + pts[24, 1]) / 2, (pts[25, 1] + pts[26, 1]) / 2, (pts[27, 1] + pts[28, 1]) / 2
    thigh = (knee_y - hip_y) / max(ank_y - hip_y, 1)  # seated: the thigh is near horizontal
    stride = abs(pts[27, 0] - pts[28, 0]) / max(abs(pts[11, 0] - pts[12, 0]), 1)  # walking: feet far apart
    return thigh > 0.42 and stride < 1.3


def torso_px(pts):
    return float(np.linalg.norm(mid(pts, 23, 24) - mid(pts, 11, 12)))


def run_along(m, pts, joints, s):
    path = []
    for i0, i1 in zip(joints, joints[1:]):
        path += [pts[i0, :2] + t * (pts[i1, :2] - pts[i0, :2]) for t in np.linspace(0, 1, 50)]
    inside = [bool(m[int(q[1]), int(q[0])]) if 0 <= int(q[1]) < m.shape[0] and 0 <= int(q[0]) < m.shape[1] else False for q in path]
    last = max([i for i, v in enumerate(inside) if v], default=None)
    return sum(np.linalg.norm(path[i + 1] - path[i]) for i in range(last)) * s if last else None


def main(photo_dir, captions_path, out_dir):
    items = {i['id']: i for i in json.load(open(ROOT / 'web/public/catalog.json'))['items']}
    caps = json.load(open(captions_path))
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    photos = []
    for name, cap in sorted(caps.items()):
        if not (cap.get('heightCm') and cap.get('size')):
            continue
        iid, code = name[:-4].split('_')
        item = items.get(iid)
        spec = item and item.get('sizeChart') and item['sizeChart'].get(cap['size'])
        if not spec or not spec.get('garment'):
            continue
        img = Image.open(Path(photo_dir) / name).convert('RGB')
        p = pose(img)
        if p is None or min(p['pts'][[11, 12, 23, 24], 2]) < 0.5:
            continue
        photos.append(dict(name=name, item=item, code=code, H=cap['heightCm'], size=cap['size'], g=spec['garment'], img=img, p=p))

    # pass 1: full-length standing photos -> tau, sigma, trouser hems
    body_rows, pants_rows = [], []
    for ph in photos:
        p = ph['p']
        if not standing_full_length(p):
            continue
        pts, H = p['pts'], ph['H']
        top = np.nonzero(p['mask'])[0].min()
        floor = pts[[29, 30, 31, 32], 1].max()
        s = (H + SHOE_CM) / (floor - top)
        body_rows.append(dict(tau=torso_px(pts) * s / H, sigma=(floor - mid(pts, 11, 12)[1]) * s / H))
        g = ph['g']
        if ph['item']['slot'] == 'bottom' and g.get('inseamCm'):
            a = np.asarray(ph['img']).astype(float)
            hexcol = next((c['hex'] for c in ph['item']['colors'] if c['code'] == ph['code']), None)
            region = (min(pts[25:29, 0]) - 10, min(pts[25, 1], pts[26, 1]), max(pts[25:29, 0]) + 10, max(pts[27, 1], pts[28, 1]))
            m, _ = colour_mask(a, p['mask'], hexcol, region)
            if m is None:
                continue
            hems = []
            for ank in (27, 28):
                x, half = int(pts[ank, 0]), max(5, int(0.025 * a.shape[1]))
                cols = [np.flatnonzero(m[:, c]).max() for c in range(x - half, x + half + 1, 2) if 0 <= c < m.shape[1] and m[:, c].any()]
                if cols:
                    hems.append(float(np.median(cols)))
            if hems:
                hem = (floor - np.mean(hems)) * s
                pred = LEG_RATIO * H + SHOE_CM - g['inseamCm']
                pants_rows.append(dict(photo=ph['name'], item=ph['item']['name'], size=ph['size'], H=H, hem_cm=round(hem, 1),
                                       pred_cm=round(pred, 1), visible_hem=bool(pred > 9 and hem > 9)))
    tau = float(np.median([r['tau'] for r in body_rows]))
    sigma = float(np.median([r['sigma'] for r in body_rows]))

    # pass 2: tops on landmarks, scaled by tau
    top_rows, sheet = [], []
    skipped = {'tucked': 0, 'hands in front': 0}
    for ph in photos:
        item, g, p, H = ph['item'], ph['g'], ph['p'], ph['H']
        if item['slot'] != 'top' or not g.get('lengthCm'):
            continue
        pts = p['pts']
        a = np.asarray(ph['img']).astype(float)
        s = tau * H / torso_px(pts)
        sh, hp = mid(pts, 11, 12), mid(pts, 23, 24)
        hexcol = next((c['hex'] for c in item['colors'] if c['code'] == ph['code']), None)
        region = (min(pts[23, 0], pts[24, 0]), sh[1] + 0.1 * (hp[1] - sh[1]), max(pts[23, 0], pts[24, 0]), hp[1])
        m, lit = colour_mask(a, p['mask'], hexcol, region)
        if m is None:
            continue
        cx, half = int((sh[0] + hp[0]) / 2), max(4, int(0.35 * abs(pts[23, 0] - pts[24, 0])))
        edges = [np.flatnonzero(m[:, x]).max() for x in range(cx - half, cx + half + 1, 3) if m[:, x].any()]
        if not edges:
            continue
        hem_y = float(np.median(edges))
        if hem_y > a.shape[0] - 0.02 * a.shape[0]:
            continue  # hem at the frame's edge: cropped
        yb = int(min(a.shape[0] - 1, hem_y + 0.015 * a.shape[0]))
        below = a[yb, max(0, cx - half):cx + half].mean(0)
        if np.sqrt(((below - lit) ** 2).sum()) < 45:
            continue  # same colour underneath: hem not visible
        d_hem = (hem_y - sh[1]) * s
        torso = hp[1] - sh[1]
        # styling, not fit: a tucked hem sits at the waistband, above the hip joints, where the chart puts it below;
        # hands clasped in front of the hem stop the garment mask at the hands
        pred_y = sh[1] + (g['lengthCm'] - EPS_PRIOR * H) / s
        tucked = hem_y < hp[1] - 0.05 * torso and pred_y > hp[1]
        xs_t = sorted([pts[11, 0], pts[12, 0]])
        hands = any(pts[w, 2] > 0.5 and xs_t[0] < pts[w, 0] < xs_t[1] and sh[1] + 0.4 * torso < pts[w, 1] < hem_y + 0.08 * torso
                    for w in (15, 16))
        if tucked or hands:
            skipped['tucked' if tucked else 'hands in front'] += 1
            continue
        row = dict(photo=ph['name'], item=item['name'], size=ph['size'], H=H, length=g['lengthCm'], d_hem_cm=round(d_hem, 1),
                   eps=round((g['lengthCm'] - d_hem) / H, 4))
        y = int(sh[1] + 0.3 * (hp[1] - sh[1]))
        xs = np.flatnonzero(m[y])
        if xs.size and g.get('chestCm'):
            br = np.flatnonzero(np.diff(xs) > 1)
            st, en = np.r_[xs[0], xs[br + 1]], np.r_[xs[br], xs[-1]]
            k = np.flatnonzero((st <= cx) & (en >= cx))
            if k.size:
                row['width_factor'] = round((en[k[0]] - st[k[0]] + 1) * s / (0.5 * g['chestCm']), 3)
        if g.get('sleeveCm') and g['sleeveCm'] < 65:
            ends = [e for e in (run_along(m, pts, (11, 13, 15), s), run_along(m, pts, (12, 14, 16), s)) if e]
            if ends:
                row['sleeve_offset_cm'] = round(float(np.mean(ends)) - (g['sleeveCm'] - BIACROMIAL_RATIO * H / 2), 1)
        top_rows.append(row)
        if len(sheet) < 16:
            d = ph['img'].copy()
            ImageDraw.Draw(d).line([(0, hem_y), (d.width, hem_y)], fill=(255, 0, 0), width=6)
            sheet.append(d.resize((240, 320)))

    json.dump(dict(tau=tau, sigma=sigma, body=body_rows, pants=pants_rows, tops=top_rows), open(out / 'calibration.json', 'w'), indent=1)
    if sheet:
        S = Image.new('RGB', (240 * 8, 320 * ((len(sheet) + 7) // 8)), 'white')
        for k, im in enumerate(sheet):
            S.paste(im, ((k % 8) * 240, (k // 8) * 320))
        S.save(out / 'tops_sheet.jpg', quality=85)

    print(f"full-length standing photos: {len(body_rows)}; tau (shoulder-hip landmarks / stature) {tau:.4f} "
          f"(IQR {np.percentile([r['tau'] for r in body_rows], 25):.4f}-{np.percentile([r['tau'] for r in body_rows], 75):.4f}); "
          f"shoulder landmark height / stature {sigma:.4f}")
    vis = [r for r in pants_rows if r['visible_hem']]
    if vis:
        e = np.array([r['hem_cm'] - r['pred_cm'] for r in vis])
        print(f"trousers with a visible hem (chart says above the shoe): {len(vis)} of {len(pants_rows)}; measured - predicted "
              f"{e.mean():+.1f} cm, SD {e.std():.1f}")
    st = [r for r in pants_rows if r['pred_cm'] <= 9]
    if st:
        print(f"trousers the chart says reach the shoe: {len(st)}; measured hem <= 9 cm in {sum(r['hem_cm'] <= 9 for r in st)}")
    if top_rows:
        eps = np.array([r['eps'] for r in top_rows])
        e_med = float(np.median(eps))
        # leave-one-out: predict each hem with the median eps of the others
        loo = np.array([r['d_hem_cm'] - (r['length'] - np.median(np.delete(eps, i)) * r['H']) for i, r in enumerate(top_rows)])
        print(f"tops skipped for styling: {skipped}")
        print(f"tops with a visible hem: {len(top_rows)}; eps (body length starts this x stature above the shoulder "
              f"landmark) {e_med:.4f}; leave-one-out hem error mean {loo.mean():+.1f} cm, SD {loo.std():.1f}, MAE {np.abs(loo).mean():.1f}")
        w = [r['width_factor'] for r in top_rows if 'width_factor' in r]
        if w:
            print(f"width factor (visible chest / half the garment chest): median {np.median(w):.3f}, IQR "
                  f"{np.percentile(w, 25):.3f}-{np.percentile(w, 75):.3f}, n={len(w)}")
        so = [r['sleeve_offset_cm'] for r in top_rows if 'sleeve_offset_cm' in r]
        if so:
            print(f"short sleeves: measured end - (CB sleeve - half shoulder breadth) median {np.median(so):+.1f} cm, IQR "
                  f"{np.percentile(so, 25):+.1f}..{np.percentile(so, 75):+.1f}, n={len(so)}")


if __name__ == '__main__':
    main(*sys.argv[1:4])
