#!/usr/bin/env python3

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ZONES = {"tops": (0.30, 0.25, 0.70, 0.50), "bottoms": (0.33, 0.55, 0.67, 0.80)}


def main() -> None:
    if len(sys.argv) < 4:
        raise SystemExit("usage: sheet.py <out dir> <sheet.png> <label> [label...]")
    root, target, labels = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
    runs = {label: json.loads((root / label / "results.json").read_text())["results"] for label in labels}
    ids = [r["id"] for r in runs[labels[0]] if not r.get("error")]
    tile = 320
    sheet = Image.new("RGB", (tile * len(labels), (tile + 18) * len(ids) + 18), (255, 255, 255))
    draw = ImageDraw.Draw(sheet)
    for col, label in enumerate(labels):
        draw.text((col * tile + 4, 2), label, fill=(0, 0, 0))
        by_id = {r["id"]: r for r in runs[label]}
        for row, case in enumerate(ids):
            r = by_id.get(case)
            top = 18 + row * (tile + 18)
            draw.text((col * tile + 4, top), case if r and not r.get("error") else f"{case}: missing", fill=(0, 0, 0))
            if not r or r.get("error"):
                continue
            path = next((root / label).glob(f"{case}-result.*"))
            image = Image.open(path).convert("RGB")
            x0, y0, x1, y1 = ZONES[r["category"]]
            w, h = image.size
            side = min((x1 - x0) * w, (y1 - y0) * h)
            cx, cy = (x0 + x1) / 2 * w, (y0 + y1) / 2 * h
            crop = image.crop((int(cx - side / 2), int(cy - side / 2), int(cx + side / 2), int(cy + side / 2))).resize((tile, tile), Image.NEAREST)
            sheet.paste(crop, (col * tile, top + 14))
    sheet.save(target)
    print(target)


if __name__ == "__main__":
    main()
