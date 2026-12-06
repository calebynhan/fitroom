"""N9 / N10: inputs for "does the shopper's own clothing steer the try-on, and can a cheap edit undo it?", from the
standing fixture (web/e2e/fixtures/person-standing.png, 832x1248, 0.174 cm/px), and the readings of the results.

  python3 steer_inputs.py make <person.png> <tee.jpg> <trousers.jpg> <dir>   inputs + jobs.txt (space_queue.py format)
  python3 steer_inputs.py measure <dir>                                      hem rows of the results

Inputs: `full` (as photographed), `cropped` / `shorts` (the trousers ended 15 cm / 47 cm higher: bare legs drawn on
the background), `painted` (cropped, then a flat block in the trousers' colour down to the old hem), `shorttee` (the
own tee ended 12.5 cm higher, trousers drawn over it), `paint680` / `paint720` (shorttee, then a flat white block
down to row 680 / 720), `blacktrs` (the trousers black), `primed` (blacktrs with the trousers lifted to grey).
Never commit a UNIQLO garment photo or the results."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

HEM, CM_PX, SKIN = 1072, 0.174, np.array([198, 152, 124.0])
TOPS = ['full', 'shorttee', 'paint680', 'paint720', 'blacktrs', 'primed']
BOTTOMS = ['full', 'cropped', 'shorts', 'painted']


def save(a, path):
    Image.fromarray(a.clip(0, 255).astype('uint8')).save(path)


def legs_at(warm, y):
    xs = np.where(warm[y, 290:530])[0] + 290
    if len(xs) < 6:
        return []
    gaps = np.diff(xs)
    k = gaps.argmax()
    return [(xs[0], xs[k]), (xs[k + 1], xs[-1])] if gaps[k] > 6 else [(xs[0], xs[-1])]


def crop_trousers(a, warm, cut, hem=HEM + 20):
    """Bare legs from `cut` down: the trousers there become background with a narrower, shaded leg in skin colour."""
    b = a.copy()
    for y in range(cut, hem):
        left, right = a[y, 270:285].mean(0), a[y, 535:550].mean(0)
        for l, r in legs_at(warm, y):
            l, r = l - 4, r + 4
            t = ((np.arange(l, r + 1) - 270) / 280)[:, None]
            b[y, l:r + 1] = left[None] * (1 - t) + right[None] * t
            if r - l < 30:
                continue
            cx, hw = (l + r) / 2, (r - l) * (0.29 if y > 940 else 0.36)
            xx = np.arange(int(cx - hw), int(cx + hw) + 1)
            b[y, xx] = SKIN[None] * (0.82 + 0.18 * np.cos((xx - cx) / hw * 1.3))[:, None]
    img = Image.fromarray(b.clip(0, 255).astype('uint8'))
    img.paste(img.filter(ImageFilter.GaussianBlur(1.2)).crop((285, cut - 2, 535, hem + 2)), (285, cut - 2))
    return np.asarray(img).astype(float)


def make(person, tee, trousers, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    a = np.asarray(Image.open(person).convert('RGB')).astype(float)
    assert a.shape[:2] == (1248, 832), 'made for the standing fixture (832x1248)'
    warm = ((a[:, :, 0] - a[:, :, 2]) > 14) & (a[:, :, 0] > 90) & ((a[:, :, 0] - a[:, :, 2]) < 90)
    cloth = a[900:960, 330:480][warm[900:960, 330:480]].mean(0)
    save(a, out / 'full.png')
    cut = HEM - round(15 / CM_PX)
    cropped = crop_trousers(a, warm, cut)
    save(cropped, out / 'cropped.png')
    save(crop_trousers(a, warm, HEM - round(47 / CM_PX)), out / 'shorts.png')
    painted = cropped.copy()
    for y in range(cut, HEM):
        for l, r in legs_at(warm, y):
            painted[y, l:r + 1] = cloth
    save(painted, out / 'painted.png')

    white = (a.min(2) > 170) & ((a.max(2) - a.min(2)) < 28)
    short, waist = a.copy(), 608
    for y in range(waist, 695):
        xs = np.where(white[y, 300:520])[0] + 300
        if len(xs) < 20:
            continue
        l, r = xs.min(), xs.max()
        shade = 0.9 + 0.1 * np.cos((np.arange(l, r + 1) - (l + r) / 2) / ((r - l) / 2) * 1.2)
        short[y, l:r + 1] = cloth[None] * shade[:, None] * (0.72 if y < waist + 7 else 1.0)
    save(short, out / 'shorttee.png')
    for hem in (680, 720):
        p = short.copy()
        p[waist - 4:hem, 314:507] = np.array([236, 236, 238.0])
        save(p, out / f'paint{hem}.png')

    m = np.zeros(warm.shape, bool)
    m[640:1095, 255:560] = warm[640:1095, 255:560]
    m &= ~((a[:, :, 0] - a[:, :, 1]) > 32)  # not the hands
    black = a.copy()
    black[m] = (a.mean(2, keepdims=True) * 0.16 + 8)[m]
    save(black, out / 'blacktrs.png')
    dark = (black.max(2) < 70) & m
    primed = black.copy()
    primed[dark] = np.clip(black[dark] * 3.2 + 95, 0, 255)
    save(primed, out / 'primed.png')

    Image.open(tee).convert('RGB').save(out / 'tee.jpg', quality=95)
    Image.open(trousers).convert('RGB').save(out / 'trousers.jpg', quality=95)
    jobs = [f'{n}.png tee.jpg tops flat-lay top_{n}.png' for n in TOPS] + [f'{n}.png trousers.jpg bottoms flat-lay bottoms_{n}.png' for n in BOTTOMS]
    (out / 'jobs.txt').write_text('\n'.join(jobs) + '\n')
    print(f'{len(jobs)} passes: python3 space_queue.py {out}/jobs.txt')


def last_dark(path, x0, x1, y0, y1, need):
    a = np.asarray(Image.open(path).convert('RGB').resize((832, 1248))).astype(int)
    rows = np.where((a.max(2) < 72)[y0:y1, x0:x1].sum(1) >= need)[0]
    return y0 + int(rows.max()) if len(rows) else None


def measure(out):
    out = Path(out)
    print('dark tee over ... (hem row at 832 px wide; 1 cm = 5.75 px)')
    for n in TOPS:
        if (out / f'top_{n}.png').exists() and n != 'blacktrs':
            print(f'  {n:10s} {last_dark(out / f"top_{n}.png", 340, 480, 450, 800, 70)}')
    print('dark trousers over ... (last trouser row above the shoes, per leg)')
    for n in BOTTOMS:
        if (out / f'bottoms_{n}.png').exists():
            print(f'  {n:10s} {[last_dark(out / f"bottoms_{n}.png", x0, x1, 700, 1085, 12) for x0, x1 in ((310, 410), (420, 510))]}')
    pair = [out / 'top_blacktrs.png', out / 'top_primed.png']
    if all(p.exists() for p in pair):
        a, b = (np.asarray(Image.open(p).convert('RGB').resize((832, 1248))).astype(float) for p in pair)
        print(f'  tee drawn over black vs primed trousers: mean difference {np.abs(a - b).max(2)[450:670, 340:480].mean():.1f} of 255')


if __name__ == '__main__':
    if len(sys.argv) == 6 and sys.argv[1] == 'make':
        make(*sys.argv[2:6])
    elif len(sys.argv) == 3 and sys.argv[1] == 'measure':
        measure(sys.argv[2])
    else:
        sys.exit(__doc__)
