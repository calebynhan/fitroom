# Independent check of where a dark, blue-ish tee ends over khaki / beige trousers: the first row where the pixels turn
# warm (R - B >= 15) for 3 rows running, per column, median over the central columns. Not the app's own measurement.
# Usage: python3 hue_hem.py <image>...   (prints the median row, its quartiles and the columns read, on a 640-wide grid)
import sys, json
from PIL import Image
import numpy as np

def hem_row(path, W=640, cols=None, y0=None, y1=None):
    im = Image.open(path).convert('RGB')
    H = round(im.height * W / im.width)
    a = np.asarray(im.resize((W, H), Image.LANCZOS)).astype(int)
    cols = cols or range(int(0.43 * W), int(0.56 * W), 3)
    y0 = y0 or int(0.42 * H); y1 = y1 or int(0.72 * H)
    rows = []
    for x in cols:
        warm = (a[y0:y1, x - 1:x + 2, 0].mean(1) - a[y0:y1, x - 1:x + 2, 2].mean(1)) >= 15
        run = 0
        for i, wv in enumerate(warm):
            run = run + 1 if wv else 0
            if run == 3:
                rows.append(y0 + i - 2); break
    return (float(np.median(rows)), float(np.percentile(rows, 25)), float(np.percentile(rows, 75)), len(rows)) if rows else None

if __name__ == '__main__':
    for p in sys.argv[1:]:
        print(p.split('/')[-1], hem_row(p))
