#!/usr/bin/env python3

import argparse
import gc
import hashlib
import math
import os
import time
from pathlib import Path

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import gradio as gr  # noqa: E402
from PIL import Image, ImageStat  # noqa: E402
from parser_free import NeedsParser  # noqa: E402

CATEGORIES = ["tops", "bottoms", "one-pieces"]
PHOTO_TYPES = ["model", "flat-lay"]

MODELS = {
    "fashn": {
        "label": "FASHN VTON v1.5",
        "licence": "Apache-2.0",
        "size": (576, 864),
    },
    "flux2-klein": {
        "label": "FLUX.2 [klein] 4B",
        "licence": "Apache-2.0",
        "repo": "black-forest-labs/FLUX.2-klein-4B",
        "size": (832, 1248),
        "steps": 4,
        "guidance": 1.0,
        "multiple": 16,
    },
    "qwen-edit": {
        "label": "Qwen-Image-Edit-2511 (4-bit)",
        "licence": "Apache-2.0",
        "repo": "Qwen/Qwen-Image-Edit-2511",
        "size": (832, 1248),
        "steps": 40,
        "guidance": 4.0,
        "multiple": 32,
    },
}

LIGHTNING_SCHEDULER = {
    "base_image_seq_len": 256,
    "base_shift": math.log(3),
    "invert_sigmas": False,
    "max_image_seq_len": 8192,
    "max_shift": math.log(3),
    "num_train_timesteps": 1000,
    "shift": 1.0,
    "shift_terminal": None,
    "stochastic_sampling": False,
    "time_shift_type": "exponential",
    "use_beta_sigmas": False,
    "use_dynamic_shifting": True,
    "use_exponential_sigmas": False,
    "use_karras_sigmas": False,
}

GARMENT_WORDS = {"tops": "top", "bottoms": "trousers", "one-pieces": "outfit"}
KEEP_WORDS = {
    "tops": "the trousers, shoes",
    "bottoms": "the top, shoes",
    "one-pieces": "shoes",
}


def edit_prompt(category: str, photo_type: str, first: str, second: str) -> str:
    garment = GARMENT_WORDS[category]
    lines = [
        f"Replace only the {garment} the person in {first} is wearing with the {garment} shown in {second}.",
        f"Copy the {garment} from {second} exactly: the same fabric and its texture (knit, rib, waffle, weave or denim),"
        " the same colour, cut, collar, sleeves, seams, cuffs and hem.",
        f"Keep everything else from {first} exactly as it is: the person's face, hair, skin, body shape, pose and hands,"
        f" {KEEP_WORDS[category]}, the background, the lighting and the framing.",
    ]
    if photo_type == "model":
        lines.append(f"{second[0].upper()}{second[1:]} shows the {garment} worn by a model: take only that {garment}, not the model or the rest of the outfit.")
    return " ".join(lines)


def parse_size(text: str) -> tuple[int, int]:
    width, height = (int(v) for v in text.lower().split("x"))
    return width, height


def output_size(width: int, height: int, target: tuple[int, int], multiple: int) -> tuple[int, int]:
    scale = math.sqrt(target[0] * target[1] / (width * height))
    w = max(multiple, int(width * scale) // multiple * multiple)
    h = max(multiple, int(height * scale) // multiple * multiple)
    return w, h


def pick_device(asked: str) -> str:
    if asked != "auto":
        return asked
    import torch

    if torch.cuda.is_available():
        return "cuda"
    if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def download_weights(weights_dir: Path) -> None:
    from huggingface_hub import hf_hub_download

    print(f"Downloading the model weights to {weights_dir} (~2 GB, once)...")
    (weights_dir / "dwpose").mkdir(parents=True, exist_ok=True)
    hf_hub_download("fashn-ai/fashn-vton-1.5", "model.safetensors", local_dir=str(weights_dir))
    for name in ("yolox_l.onnx", "dw-ll_ucoco_384.onnx"):
        hf_hub_download("fashn-ai/DWPose", name, local_dir=str(weights_dir / "dwpose"))


class FashnModel:
    def __init__(self, weights_dir: Path, device: str, size: tuple[int, int], parser: str = "sam"):
        self.parser = None
        if parser != "fashn":
            import parser_free

            self.parser = parser_free.install(parser_free.SamGarments(device) if parser == "sam" else None)
        from fashn_vton import TryOnPipeline

        if not (weights_dir / "model.safetensors").exists():
            download_weights(weights_dir)
        self.pipeline = TryOnPipeline(weights_dir=str(weights_dir), device=device)
        if self.parser and self.parser.segmenter:
            self.parser.segmenter.pose_model = self.pipeline.pose_model
        self.size = size
        if size != MODELS["fashn"]["size"]:
            self.resize_to(size)

    def resize_to(self, size: tuple[int, int]) -> None:
        from fashn_vton.preprocessing import AspectPreserveResize, ResizePad

        width, height = size
        patch = self.pipeline.tryon_model.patch_size
        if width % patch or height % patch:
            raise SystemExit(f"--size for fashn must be a multiple of {patch} px on both sides (e.g. 864x1296)")
        self.pipeline.tryon_model.input_shape = (height, width)
        self.pipeline.pre_resize = AspectPreserveResize(target_size=(max(size), max(size)), mode="fit", backend="pil")
        self.pipeline.resize_pad_fn = ResizePad((width, height), backend="opencv")

    def __call__(self, person, garment, category, photo_type, steps, guidance, seed, segmentation_free):
        if self.parser:
            self.parser.expect(category, photo_type, segmentation_free)
        return self.pipeline(
            person_image=person,
            garment_image=garment,
            category=category,
            garment_photo_type=photo_type,
            num_timesteps=steps,
            guidance_scale=guidance,
            seed=seed,
            segmentation_free=segmentation_free,
        ).images[0]


class KleinModel:
    def __init__(self, device: str, size: tuple[int, int], steps: int, guidance: float):
        import torch
        from diffusers import Flux2KleinPipeline

        spec = MODELS["flux2-klein"]
        self.torch, self.device, self.size, self.steps, self.guidance = torch, device, size, steps, guidance
        dtype = torch.bfloat16 if device == "cuda" else torch.float32
        encoder = Flux2KleinPipeline.from_pretrained(spec["repo"], transformer=None, vae=None, torch_dtype=dtype).to(device)
        self.embeds = {}
        for category in CATEGORIES:
            for photo_type in PHOTO_TYPES:
                prompt = edit_prompt(category, photo_type, "image 1", "image 2")
                with torch.inference_mode():
                    self.embeds[(category, photo_type)] = encoder.encode_prompt(prompt=prompt, device=device)[0]
        del encoder
        gc.collect()
        if device == "cuda":
            torch.cuda.empty_cache()
        self.pipeline = Flux2KleinPipeline.from_pretrained(spec["repo"], text_encoder=None, tokenizer=None, torch_dtype=dtype).to(device)

    def __call__(self, person, garment, category, photo_type, steps, guidance, seed, segmentation_free):
        width, height = output_size(*person.size, self.size, MODELS["flux2-klein"]["multiple"])
        person = person.resize((width, height), Image.LANCZOS)
        generator = self.torch.Generator(device=self.device).manual_seed(seed)
        with self.torch.inference_mode():
            return self.pipeline(
                image=[person, garment],
                prompt_embeds=self.embeds[(category, photo_type)],
                height=height,
                width=width,
                num_inference_steps=self.steps,
                guidance_scale=self.guidance,
                generator=generator,
            ).images[0]


class QwenEditModel:
    def __init__(self, device: str, size: tuple[int, int], steps: int, guidance: float, lora: str | None, offload: bool):
        import torch
        from diffusers import FlowMatchEulerDiscreteScheduler, PipelineQuantizationConfig, QwenImageEditPlusPipeline

        spec = MODELS["qwen-edit"]
        self.torch, self.device, self.size, self.steps, self.guidance = torch, device, size, steps, guidance
        quantization = PipelineQuantizationConfig(
            quant_backend="bitsandbytes_4bit",
            quant_kwargs={"load_in_4bit": True, "bnb_4bit_quant_type": "nf4", "bnb_4bit_compute_dtype": torch.bfloat16},
            components_to_quantize=["transformer", "text_encoder"],
        )
        self.pipeline = QwenImageEditPlusPipeline.from_pretrained(spec["repo"], quantization_config=quantization, torch_dtype=torch.bfloat16)
        if lora:
            repo, _, name = lora.partition(":")
            self.pipeline.load_lora_weights(repo, weight_name=name or None)
            if "lightning" in lora.lower():
                self.pipeline.scheduler = FlowMatchEulerDiscreteScheduler.from_config(LIGHTNING_SCHEDULER)
        if offload:
            self.pipeline.enable_model_cpu_offload()
        else:
            self.pipeline.to(device)

    def __call__(self, person, garment, category, photo_type, steps, guidance, seed, segmentation_free):
        width, height = output_size(*person.size, self.size, MODELS["qwen-edit"]["multiple"])
        person = person.resize((width, height), Image.LANCZOS)
        generator = self.torch.Generator(device=self.device).manual_seed(seed)
        with self.torch.inference_mode():
            return self.pipeline(
                image=[person, garment],
                prompt=edit_prompt(category, photo_type, "Picture 1", "Picture 2"),
                negative_prompt=" ",
                true_cfg_scale=self.guidance,
                height=height,
                width=width,
                num_inference_steps=self.steps,
                generator=generator,
            ).images[0]


def fake_try_on(person: Image.Image, garment: Image.Image, category: str) -> Image.Image:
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


def gpu_memory(torch_module, device: str) -> dict:
    if torch_module is None or device != "cuda":
        return {}
    free, total = torch_module.cuda.mem_get_info()
    return {
        "peakAllocatedGb": round(torch_module.cuda.max_memory_allocated() / 2**30, 2),
        "peakReservedGb": round(torch_module.cuda.max_memory_reserved() / 2**30, 2),
        "deviceUsedGb": round((total - free) / 2**30, 2),
        "deviceTotalGb": round(total / 2**30, 2),
    }


def load_model(args, device: str):
    spec = MODELS[args.model]
    size = parse_size(args.size) if args.size else spec["size"]
    steps = args.steps or spec.get("steps")
    guidance = args.guidance if args.guidance is not None else spec.get("guidance")
    if args.model == "fashn":
        return FashnModel(Path(args.weights_dir).expanduser(), device, size, args.parser), size, None, None
    if args.model == "flux2-klein":
        return KleinModel(device, size, steps, guidance), size, steps, guidance
    return QwenEditModel(device, size, steps, guidance, args.lora, args.offload), size, steps, guidance


KEEP_NOTHING = (60, 120)


def build(args) -> gr.Blocks:
    device = "fake" if args.fake else pick_device(args.device)
    torch_module = None
    if args.fake:
        model, size, fixed_steps, fixed_guidance = None, None, None, None
    else:
        import torch as torch_module

        model, size, fixed_steps, fixed_guidance = load_model(args, device)
    label = "fake" if args.fake else MODELS[args.model]["label"]
    cache_dir = None if args.no_cache else Path(args.cache_dir).expanduser()
    if cache_dir:
        cache_dir.mkdir(parents=True, exist_ok=True)
    kept = f"; results kept in {cache_dir}" if cache_dir else f"; nothing kept: uploads and results deleted within {sum(KEEP_NOTHING)} s"
    print(f"Try-on with {label} on {device}" + (f" at {size[0]}x{size[1]}" if size else "") + kept)
    stats = {
        "model": "fake" if args.fake else args.model,
        "label": label,
        "licence": None if args.fake else MODELS[args.model]["licence"],
        "device": device,
        "size": list(size) if size else None,
        "steps": fixed_steps,
        "guidance": fixed_guidance,
        "lora": args.lora,
        "parser": None if args.fake or args.model != "fashn" else args.parser,
        "passes": 0,
        "lastPass": None,
        "gpu": gpu_memory(torch_module, device),
    }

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
        if fixed_steps is not None:
            steps, guidance = fixed_steps, fixed_guidance
        cached = None
        if cache_dir:
            settings = (stats["model"], stats["size"], stats["lora"], stats["parser"], category, garment_photo_type, steps, guidance, seed, bool(segmentation_free), device)
            key = cache_key(person_image, garment_image, *settings)
            cached = cache_dir / f"{key}.png"
            if cached.exists():
                print(f"[try_on] {category}: from cache")
                return Image.open(cached).convert("RGB")
        if torch_module is not None and device == "cuda":
            torch_module.cuda.reset_peak_memory_stats()
        started = time.time()
        if model is None:
            time.sleep(args.fake_seconds)
            result = fake_try_on(person_image, garment_image, category)
        else:
            try:
                result = model(person_image.convert("RGB"), garment_image.convert("RGB"), category, garment_photo_type, steps, guidance, seed, bool(segmentation_free))
            except NeedsParser as error:
                raise gr.Error(str(error)) from error
            if torch_module is not None and device == "cuda":
                torch_module.cuda.synchronize()
        seconds = round(time.time() - started, 1)
        stats["passes"] += 1
        stats["lastPass"] = {"category": category, "seconds": seconds, "steps": steps, "input": list(person_image.size), "output": list(result.size), **gpu_memory(torch_module, device)}
        stats["gpu"] = gpu_memory(torch_module, device)
        print(f"[try_on] {category}, {steps} steps on {device}: {seconds} s, {result.size[0]}x{result.size[1]}")
        if cached:
            result.save(cached)
        return result

    def server_stats():
        return {**stats, "gpu": gpu_memory(torch_module, device) or stats["gpu"]}

    with gr.Blocks(title="FitRoom try-on server", delete_cache=KEEP_NOTHING if args.no_cache else None) as demo:
        gr.Markdown(f"# FitRoom try-on server\n{label} on `{device}`. The app calls `/try_on`; this page is for a quick check.")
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
            concurrency_limit=1,
        )
        stats_out = gr.JSON(label="Server stats")
        gr.Button("Stats").click(server_stats, inputs=None, outputs=stats_out, api_name="stats", concurrency_limit=None)
    demo.queue(max_size=30)
    return demo


def main() -> None:
    parser = argparse.ArgumentParser(description="FitRoom's own try-on server: the /try_on endpoint of FASHN's Space, with a choice of model")
    parser.add_argument("--model", default="fashn", choices=sorted(MODELS), help="fashn (default), flux2-klein or qwen-edit")
    parser.add_argument("--size", help="output size WxH for a 2:3 photo (fashn: multiples of 12, default 576x864; flux2-klein / qwen-edit: default 832x1248)")
    parser.add_argument("--steps", type=int, help="flux2-klein / qwen-edit: sampling steps (default 4 / 40); fashn takes the request's")
    parser.add_argument("--guidance", type=float, help="flux2-klein / qwen-edit: guidance (default 1.0 / true CFG 4.0); fashn takes the request's")
    parser.add_argument("--lora", help="qwen-edit: a LoRA as <repo>:<file>, e.g. a Lightning LoRA with --steps 8 --guidance 1")
    parser.add_argument("--offload", action="store_true", help="qwen-edit: keep idle parts in CPU memory (less GPU memory, slower)")
    parser.add_argument("--parser", default="sam", choices=["sam", "none", "fashn"], help="fashn: garment photos worn by a model masked by SAM 2.1 (sam, default; Apache-2.0), refused (none), or FASHN's human parser (fashn: NVIDIA's SegFormer licence, research or evaluation only)")
    parser.add_argument("--weights-dir", default="~/.cache/fitroom-tryon/weights", help="fashn: model weights (downloaded here when missing)")
    parser.add_argument("--device", default="auto", choices=["auto", "cuda", "mps", "cpu"])
    parser.add_argument("--port", type=int, default=7860)
    parser.add_argument("--host", default="127.0.0.1", help="0.0.0.0 to serve other devices on your network")
    parser.add_argument("--share", action="store_true", help="a public gradio.live address as well (Kaggle, Colab)")
    parser.add_argument("--cache-dir", default="~/.cache/fitroom-tryon/results", help="finished results, by request")
    parser.add_argument("--no-cache", action="store_true", help="keep nothing: no result cache, and gradio's copies of uploads and results deleted within 3 minutes (production)")
    parser.add_argument("--fake", action="store_true", help="no model: tint the photo (tests the app's side)")
    parser.add_argument("--fake-seconds", type=float, default=1.0)
    args = parser.parse_args()
    build(args).launch(server_name=args.host, server_port=args.port, share=args.share)


if __name__ == "__main__":
    main()
