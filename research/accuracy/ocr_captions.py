"""Reads the model caption UNIQLO prints in its catalogue photos ("Height:6'/183cm Size:L") with Tesseract.
Usage: python3 ocr_captions.py <dir of photos named <ID>_<colour>.jpg> <out captions.json>
Download the photos first (every colourway's `image` in web/public/catalog.json):
    python3 -c "import json; [print(c['image'], i['id']+'_'+c['code']+'.jpg') for i in json.load(open('web/public/catalog.json'))['items'] for c in i['colors'] if c.get('image')]" \\
      | xargs -P 8 -n 2 sh -c 'curl -s -o "$1" "$0"'
Needs the `tesseract` binary (apt-get install tesseract-ocr)."""
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import numpy as np
from PIL import Image, UnidentifiedImageError

SIZE = r'(\d{2}\s*l?inch|3XL|XXL|XL|XXS|XS|S|M|L)'


def parse(text):
    t = text.replace('¢', 'c')
    hm = re.search(r'/\s*(\d{3})\s*c?m', t) or re.search(r'(\d{3})\s*cm', t)
    sm = re.search(r'(?:Size|ize|ze)\s*[:;.]?\s*' + SIZE + r'\b', t, re.I) or re.search(r'[:—-]\s*' + SIZE + r'\s*$', t.strip())
    size = re.sub(r'\s+', '', sm.group(1)).replace('linch', 'inch').upper().replace('INCH', 'inch') if sm else None
    height = int(hm.group(1)) if hm and 150 < int(hm.group(1)) < 210 else None
    return height, size


def ocr_band(im, y0, y1, tmp):
    w, h = im.size
    c = im.crop((0, int(h * y0), w, int(h * y1)))
    text = (np.asarray(c).astype(float) < 150).astype(np.uint8) * 255  # dark caption text on the light backdrop
    Image.fromarray(255 - text).resize((c.width * 2, c.height * 2)).save(tmp)
    return ' '.join(subprocess.run(['tesseract', tmp, '-', '--psm', '6'], capture_output=True, text=True).stdout.split())


def main(photo_dir, out_path):
    out = {}
    with tempfile.TemporaryDirectory() as d:
        tmp = os.path.join(d, 'cap.png')
        for path in sorted(glob.glob(os.path.join(photo_dir, '*.jpg'))):
            try:
                im = Image.open(path).convert('L')
            except UnidentifiedImageError:
                continue  # a 404 page saved as .jpg
            best = (None, None, '')
            for y0, y1 in [(0.86, 1.0), (0.80, 0.92), (0.90, 1.0)]:
                text = ocr_band(im, y0, y1, tmp)
                height, size = parse(text)
                if height and size:
                    best = (height, size, text)
                    break
                if height or size:
                    best = (best[0] or height, best[1] or size, text)
            out[os.path.basename(path)] = {'heightCm': best[0], 'size': best[1], 'text': best[2][:80]}
    json.dump(out, open(out_path, 'w'), indent=1)
    have = sum(1 for v in out.values() if v['heightCm'] and v['size'])
    print(f'{len(out)} photos; {have} with height and size')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
