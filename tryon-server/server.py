#!/usr/bin/env python3
"""FitRoom's own try-on server: FASHN VTON v1.5 (Apache-2.0) on your hardware, with no daily allowance.

Speaks the same gradio endpoint as FASHN's Hugging Face Space (`/try_on`, same inputs, one image out), so the app only
needs its address: VITE_TRYON_URL=http://localhost:7860 in .env.local. See README.md.

    python server.py                 # NVIDIA GPU, else Apple Silicon (MPS), else CPU
    python server.py --share         # also a public https://....gradio.live address (Kaggle, Colab)
    python server.py --fake          # no model: the request's own photo with the clothes tinted (protocol tests)
"""

import argparse
import hashlib
import os
import time
from pathlib import Path

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")  # operators MPS lacks run on the CPU instead of failing

import gradio as gr  # noqa: E402
from PIL import Image, ImageStat  # noqa: E402

CATEGORIES = ["tops", "bottoms", "one-pieces"]
PHOTO_TYPES = ["model", "flat-lay"]


def pick_device(asked: str) -> str:
    if asked != "auto":
        return asked
    import torch

    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def load_pipeline(weights_dir: Path, device: str):
    from fashn_vton import TryOnPipeline

    if not (weights_dir / "model.safetensors").exists():
        download_weights(weights_dir)
    return TryOnPipeline(weights_dir=str(weights_dir), device=device)


def download_weights(weights_dir: Path) -> None:
    """model.safetensors + DWPose (~2 GB), once; the human parser (~244 MB) downloads itself on first use."""
    from huggingface_hub import hf_hub_download

    print(f"Downloading the model weights to {weights_dir} (~2 GB, once)...")
    (weights_dir / "dwpose").mkdir(parents=True, exist_ok=True)
    hf_hub_download("fashn-ai/fashn-vton-1.5", "model.safetensors", local_dir=str(weights_dir))
    for name in ("yolox_l.onnx", "dw-ll_ucoco_384.onnx"):
        hf_hub_download("fashn-ai/DWPose", name, local_dir=str(weights_dir / "dwpose"))


def fake_try_on(person: Image.Image, garment: Image.Image, category: str) -> Image.Image:
    """The person photo with the garment's mean colour over the part a real pass would redraw."""
    out = person.convert("RGB").copy()
    w, h = out.size
    box = {
        "tops": (w // 4, h // 5, 3 * w // 4, 3 * h // 5),
        "bottoms": (w // 4, h // 2, 3 * w // 4, 9 * h // 10),
    }.get(category, (w // 4, h // 5, 3 * w // 4, 9 * h // 10))
    colour = tuple(int(c) for c in ImageStat.Stat(garment.convert("RGB")).mean)
    out.paste(colour, box)
    return out


def cache_key(person: Image.Image, garment: Image.Image, *settings) -> str:
    digest = hashlib.sha256()
    for image in (person, garment):
        rgb = image.convert("RGB")
        digest.update(repr(rgb.size).encode())
        digest.update(rgb.tobytes())
    digest.update(repr(settings).encode())
    return digest.hexdigest()


def build(args) -> gr.Blocks:
    device = "fake" if args.fake else pick_device(args.device)
    pipeline = None if args.fake else load_pipeline(Path(args.weights_dir).expanduser(), device)
    cache_dir = None if args.no_cache else Path(args.cache_dir).expanduser()
    if cache_dir:
        cache_dir.mkdir(parents=True, exist_ok=True)
    print(f"Try-on on: {device}" + (f"; results kept in {cache_dir}" if cache_dir else "; no result cache"))

    def try_on(
        person_image,
        garment_image,
        category="tops",
        garment_photo_type="model",
        num_timesteps=30,
        guidance_scale=1.5,
        seed=42,
        segmentation_free=True,
    ):
        if person_image is None:
            raise gr.Error("Please upload a person image.")
        if garment_image is None:
            raise gr.Error("Please upload a garment image.")
        if category not in CATEGORIES or garment_photo_type not in PHOTO_TYPES:
            raise gr.Error("Unknown category or garment photo type.")
        steps, guidance, seed = int(num_timesteps), float(guidance_scale), int(seed)
        cached = None
        if cache_dir:
            # the seed is fixed, so the same request is the same photo: answer it from disk
            key = cache_key(person_image, garment_image, category, garment_photo_type, steps, guidance, seed, bool(segmentation_free), device)
            cached = cache_dir / f"{key}.png"
            if cached.exists():
                print(f"[try_on] {category}: from cache")
                return Image.open(cached).convert("RGB")
        started = time.time()
        if pipeline is None:
            time.sleep(args.fake_seconds)
            result = fake_try_on(person_image, garment_image, category)
        else:
            result = pipeline(
                person_image=person_image.convert("RGB"),
                garment_image=garment_image.convert("RGB"),
                category=category,
                garment_photo_type=garment_photo_type,
                num_timesteps=steps,
                guidance_scale=guidance,
                seed=seed,
                segmentation_free=bool(segmentation_free),
            ).images[0]
        print(f"[try_on] {category}, {steps} steps on {device}: {time.time() - started:.1f} s")
        if cached:
            result.save(cached)
        return result

    with gr.Blocks(title="FitRoom try-on server") as demo:
        gr.Markdown(f"# FitRoom try-on server\nFASHN VTON v1.5 on `{device}`. The app calls `/try_on`; this page is for a quick check.")
        with gr.Row():
            person = gr.Image(type="pil", label="Person")
            garment = gr.Image(type="pil", label="Garment")
            result = gr.Image(type="pil", format="png", label="Try-On Result", interactive=False)
        category = gr.Radio(CATEGORIES, value="tops", label="Category")
        photo_type = gr.Radio(PHOTO_TYPES, value="model", label="Garment photo type")
        steps = gr.Slider(10, 50, value=30, step=1, label="Timesteps")
        guidance = gr.Slider(1.0, 3.0, value=1.5, step=0.1, label="Guidance scale")
        seed = gr.Number(value=42, precision=0, label="Seed")
        segmentation_free = gr.Checkbox(value=True, label="Segmentation free")
        gr.Button("Try on", variant="primary").click(
            try_on,
            inputs=[person, garment, category, photo_type, steps, guidance, seed, segmentation_free],
            outputs=result,
            api_name="try_on",
            concurrency_limit=1,  # one job on the GPU at a time; the rest wait in the queue
        )
    demo.queue(max_size=30)
    return demo


def main() -> None:
    parser = argparse.ArgumentParser(description="FitRoom's own try-on server (FASHN VTON v1.5)")
    parser.add_argument("--weights-dir", default="~/.cache/fitroom-tryon/weights", help="model weights (downloaded here when missing)")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "mps", "cpu"])
    parser.add_argument("--port", type=int, default=7860)
    parser.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to serve other devices on your network")
    parser.add_argument("--share", action="store_true", help="a public gradio.live address as well (Kaggle, Colab)")
    parser.add_argument("--cache-dir", default="~/.cache/fitroom-tryon/results", help="finished results, by request")
    parser.add_argument("--no-cache", action="store_true", help="keep no results on disk")
    parser.add_argument("--fake", action="store_true", help="no model: tint the photo (tests the app's side)")
    parser.add_argument("--fake-seconds", type=float, default=1.0)
    args = parser.parse_args()
    build(args).launch(server_name=args.host, server_port=args.port, share=args.share)


if __name__ == "__main__":
    main()
