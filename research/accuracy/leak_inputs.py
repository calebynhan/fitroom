"""Does the try-on still copy the length of the shopper's own top when the Space masks the clothes first?
(docs/accuracy-research.md I5.) I1 found the leak with `segmentation_free` on, the app's setting: 12 cm of the
shopper's own tee moved the product's hem 5.7 cm. With it off, the Space cuts the shopper's clothes out before it
draws, so the leak may be gone; the 2026-11-11 comparison of the two settings predates I1 and never measured it.

  python3 leak_inputs.py make <person.png> <garment.jpg> <dir>     the photo with its own tee 6 cm shorter and longer,
                                                                   and two job lists (4 passes in all)
  python3 space_queue.py <dir>/jobs_free.txt                       the app's setting (segmentation_free on)
  SEG_FREE=0 python3 space_queue.py <dir>/jobs_masked.txt          the clothes masked first
  python3 leak_inputs.py measure <dir>                             the product's hem in each result, and the leak

Defaults are for web/e2e/fixtures/person-standing.png (832 x 1248; 178 cm; white tee over beige chinos) and a dark
garment (the black Crew Neck T's garment-only shot): hue_hem.py reads a dark hem over warm trousers. Each pass spends
this connection's free ZeroGPU time (about 3 a day without a Hugging Face token)."""
import argparse
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

SHIFT_CM = 6
MODES = ('free', 'masked')


def make(a):
    from shapelock import lock_hem
    os.makedirs(a.dir, exist_ok=True)
    img = Image.open(a.person).convert('RGB')
    px = SHIFT_CM / a.cm_px
    # the band stops short of the hands beside the hem (they would stretch with it), with a narrow fade
    for name, to in (('own_short', a.hem - px), ('own_long', a.hem + px)):
        lock_hem(img, a.hem, to, a.x0, a.x1, a.top, feather=6).save(os.path.join(a.dir, f'{name}.png'))
    Image.open(a.garment).convert('RGB').save(os.path.join(a.dir, 'garment.jpg'), quality=95)
    for mode in MODES:
        with open(os.path.join(a.dir, f'jobs_{mode}.txt'), 'w') as f:
            for name in ('own_short', 'own_long'):
                f.write(f'{name}.png garment.jpg tops {a.type} {mode}_{name}.png\n')
    print(f'wrote own_short.png, own_long.png (own hem {a.hem} -> {a.hem - px:.0f} / {a.hem + px:.0f}), jobs_free.txt, jobs_masked.txt in {a.dir}')


def measure(a):
    from hue_hem import hem_row
    cm_row = a.cm_px * a.width / 640  # hue_hem reads on a 640-wide grid
    for mode in MODES:
        rows = {}
        for name in ('own_short', 'own_long'):
            path = os.path.join(a.dir, f'{mode}_{name}.png')
            got = hem_row(path) if os.path.exists(path) else None
            rows[name] = got[0] if got else None
        if None in rows.values():
            print(f'{mode}: not measured ({", ".join(k for k, v in rows.items() if v is None)} missing or unreadable)')
            continue
        moved = (rows['own_long'] - rows['own_short']) * cm_row
        print(f'{mode}: product hem at rows {rows["own_short"]:.0f} / {rows["own_long"]:.0f} -> {moved:+.1f} cm over {2 * SHIFT_CM} cm of own tee: leak {moved / (2 * SHIFT_CM):.2f}')
    print('I1 (segmentation_free on, another photo): leak 0.48. Under ~0.1 the masked mode ignores the shopper\'s own length.')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest='cmd', required=True)
    m = sub.add_parser('make')
    m.add_argument('person')
    m.add_argument('garment')
    m.add_argument('dir')
    m.add_argument('--type', default='flat-lay', choices=('flat-lay', 'model'))
    s = sub.add_parser('measure')
    s.add_argument('dir')
    for q in (m, s):
        q.add_argument('--cm-px', type=float, default=0.174, help='cm per pixel of the photo (0.304 x stature / shoulder-to-hip landmark distance)')
        q.add_argument('--width', type=int, default=832, help='the photo\'s width in pixels')
    m.add_argument('--hem', type=float, default=680, help='row of the own top\'s hem at the body\'s centre')
    m.add_argument('--x0', type=int, default=312, help='the own top\'s columns at its hem, inside the hands')
    m.add_argument('--x1', type=int, default=508)
    m.add_argument('--top', type=int, default=450, help='rows above this stay as they are')
    args = p.parse_args()
    (make if args.cmd == 'make' else measure)(args)
