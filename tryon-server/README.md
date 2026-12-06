# FitRoom's own try-on server

The free engine's daily limit is not the model's: it is Hugging Face's ZeroGPU allowance (about 3 passes a day per
network without an account). The model, FASHN VTON v1.5, is open source (Apache-2.0) with public weights, so it can run
on any GPU you have, as often as you like. `server.py` serves it with the same gradio endpoint as FASHN's Space
(`/try_on`), and the app uses it instead of the Space when `VITE_TRYON_URL` is set. Not deployed (`.vercelignore`).

Status (2026-12-06): the server's protocol and the app's side are tested with `--fake` (the app's gradio client in Node
and in Chromium from the dev server). The real model has not been run through it yet: the cloud session could not
download the weights. First real run: check the result looks like the Space's and note the seconds per pass here.

## Where to run it

| Hardware | Limit | Expect (not measured yet) |
|---|---|---|
| Your PC with an NVIDIA GPU (8 GB+) | none | closest to the Space's ~10 s of GPU a pass on a recent card |
| Apple Silicon Mac (`mps`) | none | slower, minutes a pass; 16 GB of memory or more |
| Kaggle notebook, free GPU (T4) | 30 GPU-hours a week, no per-pass limit | slower than the Space (float32 on a T4); a notebook to start first |
| CPU only | none | very slow (an hour or more a pass by a rough estimate): use `--fake` or the mocked tests instead |

## On your computer

    cd tryon-server
    python3 -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    pip install --no-deps "git+https://github.com/fashn-AI/fashn-vton-1.5.git"
    python server.py            # first start downloads ~2.3 GB of weights to ~/.cache/fitroom-tryon/

Then, in another terminal:

    echo 'VITE_TRYON_URL=http://localhost:7860' >> web/.env.local
    cd web && npm run dev

The app now sends every try-on to your server only: no allowance notes, no counting, no fallback to a public Space
(if the server is down the try-on says so). A pass may take up to an hour before the app gives up.

- Results are kept on disk by request (`~/.cache/fitroom-tryon/results`; the seed is fixed, so the same photo and
  garment give the same result): repeating a try-on is instant. They are photos of whoever was tried on: `--no-cache`
  keeps none, or delete the folder.
- `--device cuda|mps|cpu` overrides the choice; `--port`; `--host 0.0.0.0` serves other devices on your network.
- Results from another device differ slightly from the Space's (the noise for seed 42 depends on the device).
- The live site (https) can't use `http://localhost`: gradio refuses other sites calling a local server. Use the dev
  server, or a `--share` address.

## On Kaggle (no GPU of your own)

New notebook > Settings: Accelerator GPU T4, Internet on (needs a phone-verified account). One cell:

    !pip -q install torch torchvision safetensors huggingface_hub pillow numpy opencv-python tqdm einops onnxruntime-gpu matplotlib fashn-human-parser gradio
    !pip -q install --no-deps "git+https://github.com/fashn-AI/fashn-vton-1.5.git"
    !wget -q https://raw.githubusercontent.com/calebynhan/fitroom/main/tryon-server/server.py
    !python server.py --share --no-cache

It prints `Running on public URL: https://<id>.gradio.live`. Put that in `web/.env.local` as `VITE_TRYON_URL` and
restart `npm run dev`. The address changes every run and lasts while the notebook runs; anyone who has it can use the
server, so don't post it. Photos go through gradio's relay to Kaggle's machine.

## Without any GPU

    python server.py --fake     # needs only `pip install gradio pillow`

answers at once with the photo and a block in the garment's colour: enough to test the app's side (crop, composite,
progress, errors) for free. `npm run verify` and `npm run eval` need no server at all (the Space is mocked).
