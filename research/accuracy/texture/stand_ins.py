#!/usr/bin/env python3

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1500, 2000
BACKDROP = (239, 239, 239)


def polygon_mask(points, blur=1.5):
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).polygon([(x * W, y * H) for x, y in points], fill=255)
    return np.asarray(mask.filter(ImageFilter.GaussianBlur(blur)), dtype=np.float32) / 255


def band_mask(points):
    return polygon_mask(points, blur=1.0)


def folds(seed, strength):
    rng = np.random.default_rng(seed)
    small = rng.normal(0, 1, (H // 100, W // 100)).astype(np.float32)
    field = np.asarray(Image.fromarray(small).resize((W, H), Image.BICUBIC), dtype=np.float32)
    ys = np.linspace(-1, 1, H, dtype=np.float32)[:, None]
    return 1 + strength * field / (np.abs(field).max() + 1e-6) - 0.04 * ys


def rib(period, depth):
    x = np.arange(W, dtype=np.float32)[None, :]
    wave = np.abs(np.sin(np.pi * x / period)) ** 0.7
    return np.repeat(1 - depth + 2 * depth * wave, H, axis=0)


def waffle(cell, depth):
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    dx = np.abs((x % cell) - cell / 2) / (cell / 2)
    dy = np.abs((y % cell) - cell / 2) / (cell / 2)
    ridge = np.maximum(dx, dy) ** 4
    pocket = 1 - (1 - dx) * (1 - dy)
    return 1 - depth + 2 * depth * (0.7 * ridge + 0.3 * pocket)


def denim(period, seed):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    twill = 0.5 + 0.5 * np.sin(2 * np.pi * (x + y) / period)
    slub = rng.normal(0, 1, (1, W)).astype(np.float32)
    slub = np.asarray(Image.fromarray(np.repeat(slub, 8, axis=0)).resize((W, H), Image.BILINEAR), dtype=np.float32)
    grain = rng.normal(0, 1, (H, W)).astype(np.float32)
    return twill, slub, grain


def compose(layers):
    out = np.zeros((H, W, 3), dtype=np.float32) + np.array(BACKDROP, dtype=np.float32)
    for mask, colour in layers:
        out = out * (1 - mask[..., None]) + colour * mask[..., None]
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def sweater(period=10):
    body = [(0.42, 0.10), (0.46, 0.135), (0.5, 0.145), (0.54, 0.135), (0.58, 0.10), (0.72, 0.135), (0.93, 0.62),
            (0.85, 0.66), (0.70, 0.32), (0.70, 0.74), (0.30, 0.74), (0.30, 0.32), (0.15, 0.66), (0.07, 0.62), (0.28, 0.135)]
    base = np.array([38, 49, 82], dtype=np.float32)
    shade = folds(1, 0.12) * rib(period, 0.22)
    fabric = base * shade[..., None]
    bands = [
        [(0.30, 0.70), (0.70, 0.70), (0.70, 0.74), (0.30, 0.74)],
        [(0.073, 0.595), (0.155, 0.635), (0.15, 0.66), (0.07, 0.62)],
        [(0.927, 0.595), (0.845, 0.635), (0.85, 0.66), (0.93, 0.62)],
        [(0.42, 0.10), (0.46, 0.135), (0.5, 0.145), (0.54, 0.135), (0.58, 0.10), (0.565, 0.093), (0.54, 0.122), (0.5, 0.13), (0.46, 0.122), (0.435, 0.093)],
    ]
    band = np.clip(sum(band_mask(b) for b in bands), 0, 1)
    band_fabric = base * (folds(2, 0.08) * rib(max(3, period * 0.6), 0.38))[..., None] * 0.92
    garment = polygon_mask(body)
    img = compose([(garment, fabric)])
    arr = np.asarray(img, dtype=np.float32)
    arr = arr * (1 - band[..., None]) + band_fabric * band[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), [0.38, 0.4, 0.62, 0.6], "#26315a"


def waffle_tee(cell=20):
    body = [(0.42, 0.12), (0.46, 0.15), (0.5, 0.16), (0.54, 0.15), (0.58, 0.12), (0.71, 0.15), (0.88, 0.33), (0.79, 0.40),
            (0.70, 0.33), (0.70, 0.76), (0.30, 0.76), (0.30, 0.33), (0.21, 0.40), (0.12, 0.33), (0.29, 0.15)]
    base = np.array([96, 102, 66], dtype=np.float32)
    shade = folds(3, 0.10) * waffle(cell, 0.22)
    garment = polygon_mask(body)
    img = compose([(garment, base * shade[..., None])])
    collar = band_mask([(0.42, 0.12), (0.46, 0.15), (0.5, 0.16), (0.54, 0.15), (0.58, 0.12), (0.565, 0.113), (0.54, 0.138), (0.5, 0.146), (0.46, 0.138), (0.435, 0.113)])
    arr = np.asarray(img, dtype=np.float32)
    arr = arr * (1 - collar[..., None]) + (base * 0.85 * rib(5, 0.25)[..., None]) * collar[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), [0.38, 0.4, 0.62, 0.6], "#60663f"


def jeans():
    legs = [(0.26, 0.08), (0.74, 0.08), (0.77, 0.30), (0.82, 0.93), (0.545, 0.93), (0.50, 0.38), (0.455, 0.93), (0.18, 0.93), (0.23, 0.30)]
    indigo = np.array([34, 50, 86], dtype=np.float32)
    white = np.array([196, 204, 214], dtype=np.float32)
    twill, slub, grain = denim(7, 4)
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    fade = np.exp(-(((x / W - 0.36) / 0.06) ** 2 + ((y / H - 0.5) / 0.12) ** 2)) + np.exp(-(((x / W - 0.64) / 0.06) ** 2 + ((y / H - 0.5) / 0.12) ** 2))
    mix = np.clip(0.08 + 0.26 * twill + 0.05 * slub + 0.05 * grain + 0.18 * fade, 0, 1)
    fabric = (indigo * (1 - mix[..., None]) + white * mix[..., None]) * folds(5, 0.10)[..., None]
    garment = polygon_mask(legs)
    img = compose([(garment, fabric)])
    arr = np.asarray(img, dtype=np.float32)
    seam = np.zeros((H, W), dtype=np.float32)
    seam_img = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(seam_img)
    d.line([(0.27 * W, 0.12 * H), (0.73 * W, 0.12 * H)], fill=255, width=4)
    d.line([(0.50 * W, 0.12 * H), (0.50 * W, 0.30 * H)], fill=255, width=3)
    d.arc([0.29 * W, 0.10 * H, 0.42 * W, 0.20 * H], 0, 90, fill=255, width=3)
    d.arc([0.58 * W, 0.10 * H, 0.71 * W, 0.20 * H], 90, 180, fill=255, width=3)
    seam = np.asarray(seam_img.filter(ImageFilter.GaussianBlur(1)), dtype=np.float32) / 255 * garment
    arr = arr * (1 - seam[..., None]) + np.array([176, 128, 64], dtype=np.float32) * seam[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)), [0.30, 0.45, 0.42, 0.65], "#2c3e66"


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: stand_ins.py <person.png> <out dir>")
    person, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    cases = []
    garments = {
        "rib-sweater": (sweater, "tops"),
        "rib-sweater-fine": (lambda: sweater(5), "tops"),
        "waffle-tee": (waffle_tee, "tops"),
        "waffle-tee-fine": (lambda: waffle_tee(9), "tops"),
        "baggy-jeans": (jeans, "bottoms"),
    }
    for name, (draw, category) in garments.items():
        image, fabric, hex_colour = draw()
        image.save(out / f"{name}.png")
        cases.append({"garment": name, "file": str(out / f"{name}.png"), "category": category, "fabric": fabric, "hex": hex_colour})
    photo = Image.open(person).convert("RGB")
    photos = {"photo-1x": photo, "photo-2x": photo.resize((photo.width * 2, photo.height * 2), Image.LANCZOS)}
    people = []
    for name, image in photos.items():
        image.save(out / f"{name}.png")
        people.append({"person": name, "file": str(out / f"{name}.png"), "size": list(image.size)})
    (out / "cases.json").write_text(json.dumps({"garments": cases, "people": people}, indent=1) + "\n")
    print(json.dumps({"garments": [c["garment"] for c in cases], "people": people}))


if __name__ == "__main__":
    main()
