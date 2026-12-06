#!/usr/bin/env python3

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

CHANGED = 40
SAMPLER_INPUTS = ("ca_images", "garment_images", "person_poses", "garment_poses", "garment_categories")


class Captured(Exception):
    pass


def load_cases(path: Path) -> list:
    base = path.parent
    cases = json.loads(path.read_text())
    for case in cases:
        case["person_path"] = str((base / case["person"]).resolve())
        case["garment_path"] = str((base / case["garment"]).resolve())
    return cases


def stock_model(weights_dir: str, device: str, steps: int):
    from fashn_vton import TryOnPipeline

    pipeline = TryOnPipeline(weights_dir=weights_dir, device=device)

    def mask_of(garment: Image.Image, category: str) -> np.ndarray:
        from fashn_human_parser import BODY_COVERAGE_TO_LABELS, CATEGORY_TO_BODY_COVERAGE, LABELS_TO_IDS

        image = np.array(pipeline.pre_resize(garment, allow_upsampling=False))
        labels = pipeline.hp_model.predict(image)
        names = BODY_COVERAGE_TO_LABELS[CATEGORY_TO_BODY_COVERAGE[category]]
        return np.isin(labels, [LABELS_TO_IDS[name] for name in names])

    def run(person, garment, category, photo_type):
        return pipeline(person_image=person, garment_image=garment, category=category, garment_photo_type=photo_type, num_timesteps=steps, guidance_scale=1.5, seed=42, segmentation_free=True).images[0]

    return pipeline, run, mask_of


def server_model(weights_dir: str, server_dir: str, parser: str, device: str, steps: int):
    sys.path.insert(0, server_dir)
    from server import FashnModel

    model = FashnModel(Path(weights_dir), device, (576, 864), parser)
    last = {}
    segmenter = model.parser.segmenter if model.parser else None
    if segmenter:
        segment = segmenter.__call__

        class Recording(type(segmenter)):
            def __call__(self, image, category):
                labels = segment(image, category)
                last["mask"] = labels > 0
                return labels

        segmenter.__class__ = Recording

    def mask_of(garment, category):
        return last.pop("mask", None)

    def run(person, garment, category, photo_type):
        return model(person, garment, category, photo_type, steps, 1.5, 42, True)

    return model.pipeline, run, mask_of


def digest(value) -> str:
    return hashlib.sha256(value).hexdigest()


def capture_sampler(pipeline, cuda: bool, seen: dict) -> None:
    import torch

    def sample(**kwargs):
        for name in SAMPLER_INPUTS:
            tensor = kwargs[name].detach().to("cpu").contiguous()
            seen[name] = digest(tensor.numpy().tobytes())
        seen["settings"] = digest(json.dumps({k: kwargs[k] for k in ("num_timesteps", "guidance_scale", "skip_cfg_last_n_steps")}).encode())
        seen["torchRng"] = digest(torch.get_rng_state().numpy().tobytes())
        if cuda:
            seen["cudaRng"] = digest(torch.cuda.get_rng_state().numpy().tobytes())
        seen["numpyRng"] = digest(np.random.get_state()[1].tobytes())
        garment = kwargs["garment_images"][0].detach().to("cpu", dtype=torch.float32)
        seen["garmentShown"] = ((garment.permute(1, 2, 0).numpy() + 1) * 127.5).clip(0, 255).round().astype(np.uint8)
        raise Captured()

    pipeline._sample = sample


def modules_report() -> dict:
    loaded = sorted(name for name in sys.modules if name.startswith("fashn_human_parser") or "segformer" in name.lower())
    module = sys.modules.get("fashn_human_parser")
    return {"loaded": loaded, "fashnHumanParserFile": getattr(module, "__file__", None) if module else None}


def command_run(args) -> None:
    import torch

    cases = load_cases(Path(args.cases))
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    device = args.device or ("cuda" if torch.cuda.is_available() else "cpu")
    cuda = device == "cuda"
    if args.arm == "stock":
        pipeline, run, mask_of = stock_model(args.weights_dir, device, args.steps)
    else:
        pipeline, run, mask_of = server_model(args.weights_dir, args.server_dir, args.arm, device, args.steps)
    seen = {}
    if args.inputs_only:
        capture_sampler(pipeline, cuda, seen)
    report = {"arm": args.arm, "steps": args.steps, "inputsOnly": args.inputs_only, "torch": torch.__version__, "device": torch.cuda.get_device_name(0) if cuda else "cpu", "cases": []}
    for case in cases:
        if args.only and case["photo_type"] not in args.only.split(","):
            continue
        if args.ids and case["id"] not in args.ids.split(","):
            continue
        person = Image.open(case["person_path"]).convert("RGB")
        garment = Image.open(case["garment_path"]).convert("RGB")
        mask = mask_of(garment, case["category"]) if args.arm == "stock" and case["photo_type"] == "model" else None
        row = {"id": case["id"]}
        started = time.time()
        result = None
        seen.clear()
        try:
            result = run(person, garment, case["category"], case["photo_type"])
        except Captured:
            shown = seen.pop("garmentShown")
            Image.fromarray(shown).save(out / f"{case['id']}.garment.png")
            row["inputs"] = dict(seen)
        except Exception as error:
            if type(error).__name__ != "NeedsParser":
                raise
            row["refused"] = str(error)
        if cuda:
            torch.cuda.synchronize()
        row["seconds"] = round(time.time() - started, 2)
        if args.arm != "stock" and case["photo_type"] == "model":
            mask = mask_of(garment, case["category"])
        if mask is not None:
            Image.fromarray((mask * 255).astype(np.uint8)).save(out / f"{case['id']}.mask.png")
        if result is not None:
            result.save(out / f"{case['id']}.png")
            row["size"] = list(result.size)
            row["sha256"] = digest(np.asarray(result).tobytes())
        report["cases"].append(row)
        print(json.dumps(row), flush=True)
    report["modules"] = modules_report()
    report["gpuPeakGb"] = round(torch.cuda.max_memory_allocated() / 2**30, 2) if cuda else None
    (out / "report.json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps({"modules": report["modules"], "gpuPeakGb": report["gpuPeakGb"]}))


def lab(rgb: np.ndarray) -> np.ndarray:
    c = rgb.astype(np.float64) / 255
    lin = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]

    def f(t):
        return np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)

    x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047)
    y = f(r * 0.2126 + g * 0.7152 + b * 0.0722)
    z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883)
    return np.stack([116 * y - 16, 500 * (x - y), 200 * (y - z)], axis=-1)


def median_lab(rgb: np.ndarray, pick: np.ndarray):
    values = lab(rgb[pick])
    if not len(values):
        return None
    return [float(np.sort(values[:, i])[len(values) // 2]) for i in range(3)]


def fine_detail(rgb: np.ndarray, pick: np.ndarray):
    luma = (0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]).astype(np.float32).astype(np.float64)
    h, w = luma.shape
    total = np.zeros_like(luma)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            total[1:-1, 1:-1] += luma[1 + dy : h - 1 + dy, 1 + dx : w - 1 + dx]
    inner = np.zeros_like(pick)
    inner[1:-1, 1:-1] = pick[1:-1, 1:-1]
    if not inner.any():
        return None
    return float(np.abs(luma - total / 9)[inner].mean())


def score_try_on(before: np.ndarray, after: np.ndarray, product: np.ndarray, fabric: list) -> dict:
    height, width = before.shape[:2]
    diff = np.abs(before.astype(np.int16) - after.astype(np.int16)).max(axis=-1)
    changed = diff > CHANGED
    n = int(changed.sum())
    need = max(3, math.floor(width * 0.01 + 0.5))
    rows = changed.sum(axis=1)
    top = -1
    for y in range(height - 2):
        if rows[y] >= need and rows[y + 1] >= need and rows[y + 2] >= need:
            top = y
            break
    above = None
    if top > 4:
        part = np.abs(before[: top - 4].astype(np.float64) - after[: top - 4].astype(np.float64)).mean(axis=-1)
        above = float(part.mean()) if part.size else None
    big = top >= 0 and n >= width * height * 0.01
    below = np.zeros_like(changed)
    if top >= 0:
        below[top:] = changed[top:]
    garment = median_lab(after, below) if big else None
    ph, pw = product.shape[:2]
    x0, y0, x1, y1 = fabric
    xs, ys = np.arange(pw), np.arange(ph)
    box = (ys[:, None] >= y0 * ph) & (ys[:, None] < y1 * ph) & (xs[None, :] >= x0 * pw) & (xs[None, :] < x1 * pw)
    cloth = median_lab(product, box)
    colour = math.dist(garment, cloth) if garment and cloth else None
    return {
        "changed": n / (width * height),
        "aboveGarment": above,
        "colourDE": colour,
        "lightnessD": garment[0] - cloth[0] if garment and cloth else None,
        "detail": fine_detail(after, below) if big else None,
    }


def person_before(path: str, size: tuple) -> np.ndarray:
    return np.asarray(Image.open(path).convert("RGB").resize(size, Image.LANCZOS))


def rounded(scores: dict) -> dict:
    return {k: (round(v, 3) if isinstance(v, float) else v) for k, v in scores.items()}


def command_compare(args) -> None:
    cases = {c["id"]: c for c in load_cases(Path(args.cases))}
    a, b = Path(args.a), Path(args.b)
    ra = {c["id"]: c for c in json.loads((a / "report.json").read_text())["cases"]}
    rb = {c["id"]: c for c in json.loads((b / "report.json").read_text())["cases"]}
    rows = []
    for case_id in [i for i in ra if i in rb]:
        case, ca, cb = cases[case_id], ra[case_id], rb[case_id]
        row = {"id": case_id, "photo_type": case["photo_type"], "category": case["category"]}
        if "refused" in ca or "refused" in cb:
            row["refused"] = {"a": ca.get("refused"), "b": cb.get("refused")}
        if "inputs" in ca and "inputs" in cb:
            row["inputsDiffer"] = sorted(k for k in set(ca["inputs"]) | set(cb["inputs"]) if ca["inputs"].get(k) != cb["inputs"].get(k))
        if "sha256" in ca and "sha256" in cb:
            ia = np.asarray(Image.open(a / f"{case_id}.png").convert("RGB"))
            ib = np.asarray(Image.open(b / f"{case_id}.png").convert("RGB"))
            row["identical"] = bool(ia.shape == ib.shape and np.array_equal(ia, ib))
            if ia.shape == ib.shape:
                d = np.abs(ia.astype(np.int16) - ib.astype(np.int16))
                row["meanAbsDiff"] = round(float(d.mean()), 3)
                row["pixelsOver40"] = round(float((d.max(axis=-1) > CHANGED).mean()), 4)
            if case.get("fabric"):
                product = np.asarray(Image.open(case["garment_path"]).convert("RGB"))
                before = person_before(case["person_path"], (ia.shape[1], ia.shape[0]))
                row["scoreA"] = rounded(score_try_on(before, ia, product, case["fabric"]))
                row["scoreB"] = rounded(score_try_on(before, ib, product, case["fabric"]))
        ma, mb = a / f"{case_id}.mask.png", b / f"{case_id}.mask.png"
        if ma.exists() and mb.exists():
            xa = np.asarray(Image.open(ma)) > 127
            xb = np.asarray(Image.open(mb)) > 127
            if xa.shape == xb.shape:
                row["maskIoU"] = round(float((xa & xb).sum() / max(1, (xa | xb).sum())), 3)
                row["maskArea"] = [round(float(xa.mean()), 3), round(float(xb.mean()), 3)]
        rows.append(row)
        print(json.dumps(row), flush=True)
    Path(args.out).write_text(json.dumps(rows, indent=1) + "\n")


def command_score(args) -> None:
    case = {c["id"]: c for c in load_cases(Path(args.cases))}[args.id]
    after = np.asarray(Image.open(args.image).convert("RGB"))
    product = np.asarray(Image.open(case["garment_path"]).convert("RGB"))
    before = person_before(case["person_path"], (after.shape[1], after.shape[0]))
    print(json.dumps(score_try_on(before, after, product, case["fabric"])))


def main() -> None:
    parser = argparse.ArgumentParser(description="FASHN VTON v1.5 with FASHN's human parser vs without it: same photos?")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run")
    run.add_argument("--arm", required=True, choices=["stock", "sam", "none"])
    run.add_argument("--cases", required=True)
    run.add_argument("--out", required=True)
    run.add_argument("--only", help="photo types to run, e.g. flat-lay")
    run.add_argument("--ids", help="case ids to run, comma-separated")
    run.add_argument("--device", help="cuda or cpu (default: cuda when there is one)")
    run.add_argument("--steps", type=int, default=30, help="sampling steps (the app sends 30)")
    run.add_argument("--inputs-only", action="store_true", help="stop at the sampler: record what the model would be given, no sampling")
    run.add_argument("--weights-dir", default=str(Path("~/.cache/fitroom-tryon/weights").expanduser()))
    run.add_argument("--server-dir", default=str(Path(__file__).resolve().parents[3] / "tryon-server"))
    compare = sub.add_parser("compare")
    compare.add_argument("--cases", required=True)
    compare.add_argument("--a", required=True)
    compare.add_argument("--b", required=True)
    compare.add_argument("--out", required=True)
    score = sub.add_parser("score")
    score.add_argument("--cases", required=True)
    score.add_argument("--id", required=True)
    score.add_argument("--image", required=True)
    args = parser.parse_args()
    {"run": command_run, "compare": command_compare, "score": command_score}[args.command](args)


if __name__ == "__main__":
    main()
