#!/usr/bin/env python3

import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 750, 1000
BACKDROP = (239, 239, 239)
GREEN = np.array([47, 93, 80], dtype=np.float32)
OUTLINE = [(0.40, 0.10), (0.45, 0.10), (0.47, 0.20), (0.53, 0.20), (0.55, 0.10), (0.60, 0.10), (0.63, 0.30), (0.62, 0.42),
           (0.76, 0.90), (0.24, 0.90), (0.38, 0.42), (0.37, 0.30)]


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: stand_in_dress.py <out.png>")
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon([(x * W, y * H) for x, y in OUTLINE], fill=255)
    alpha = np.asarray(mask.filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float32)[..., None] / 255
    rng = np.random.default_rng(7)
    small = rng.normal(0, 1, (H // 125, W // 125)).astype(np.float32)
    field = np.asarray(Image.fromarray(small).resize((W, H), Image.BICUBIC), dtype=np.float32)
    shade = 1 + 0.12 * field / (np.abs(field).max() + 1e-6)
    out = np.zeros((H, W, 3), dtype=np.float32) + np.array(BACKDROP, dtype=np.float32)
    out = out * (1 - alpha) + (GREEN * shade[..., None]) * alpha
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(Path(sys.argv[1]))


if __name__ == "__main__":
    main()
