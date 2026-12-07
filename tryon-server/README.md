# FitRoom's own try-on server

The free engine's daily limit is not the model's: it is Hugging Face's ZeroGPU allowance (about 3 passes a day per
network without an account). The model, FASHN VTON v1.5, is open source (Apache-2.0) with public weights, so it can run
on any GPU you have, as often as you like. `server.py` serves it with the same gradio endpoint as FASHN's Space
(`/try_on`), and the app uses it instead of the Space when `VITE_TRYON_URL` is set. Not deployed (`.vercelignore`).

Status (2026-12-06): runs with the real model on an AWS g5.xlarge (A10G): about 23 s a pass once warm, 67 s for the
first request after a start. Checked from the server's own page and from a cloud session through a `--share` address
with the app's gradio client. Not yet checked: the app's two passes through it in a browser; Apple Silicon; Kaggle.

## Where to run it

| Hardware | Limit | Speed |
|---|---|---|
| An NVIDIA GPU: your PC's, or a rented one (AWS g5.xlarge, ~$1/h) | none | ~23 s a pass on an A10G (measured) |
| Apple Silicon Mac (`mps`) | none | not measured: slower, minutes a pass; 16 GB of memory or more |
| Kaggle notebook, free GPU (T4) | 30 GPU-hours a week, no per-pass limit | slower than the Space (float32 on a T4); a notebook to start first |
| CPU only | none | very slow (an hour or more a pass by a rough estimate): use `--fake` or the mocked tests instead |

## On your computer

    cd tryon-server
    python3 -m venv .venv && source .venv/bin/activate
    pip install -r requirements.txt
    pip install --no-deps "git+https://github.com/fashn-AI/fashn-vton-1.5.git@7c0f10af3f91ad4048fe9729c470a13ef905d25a"
    python server.py            # first start downloads ~2.3 GB of weights to ~/.cache/fitroom-tryon/, ~0.9 GB of SAM 2.1 to ~/.cache/huggingface/

Then, in another terminal:

    echo 'VITE_TRYON_URL=http://localhost:7860' >> web/.env.local
    cd web && npm run dev

The app now sends every try-on to your server only: no allowance notes, no counting, no fallback to a public Space
(if the server is down the try-on says so). A pass may take up to an hour before the app gives up.

- Results are kept on disk by request (`~/.cache/fitroom-tryon/results`; the seed is fixed, so the same photo and
  garment give the same result): repeating a try-on is instant. They are photos of whoever was tried on: `--no-cache`
  keeps none, or delete the folder.
- **A server shoppers use runs with `--no-cache`, always.** It then keeps nothing: no result cache, and gradio's own
  copies of each upload (the shopper's photo, the garment photo) and of each result are deleted every minute once
  they are 2 minutes old, and all of them when the server stops (`gr.Blocks(delete_cache=...)`). The server logs only
  the category, the time and the image sizes, never a photo. Without `--no-cache` it is a developer's server: results
  stay on its disk.
- `--device cuda|mps|cpu` overrides the choice; `--port`; `--host 0.0.0.0` serves other devices on your network.
- Results from another device differ slightly from the Space's (the noise for seed 42 depends on the device).
- The live site (https) can't use `http://localhost`: gradio refuses other sites calling a local server. Use the dev
  server, or a `--share` address.

## On Kaggle (no GPU of your own)

New notebook > Settings: Accelerator GPU T4, Internet on (needs a phone-verified account). One cell:

    !pip -q install torch torchvision safetensors huggingface_hub pillow numpy opencv-python tqdm einops onnxruntime-gpu matplotlib "transformers>=4.56" gradio
    !pip -q install --no-deps "git+https://github.com/fashn-AI/fashn-vton-1.5.git"
    !wget -q https://raw.githubusercontent.com/calebynhan/fitroom/main/tryon-server/server.py https://raw.githubusercontent.com/calebynhan/fitroom/main/tryon-server/parser_free.py
    !python server.py --share --no-cache

It prints `Running on public URL: https://<id>.gradio.live`. Put that in `web/.env.local` as `VITE_TRYON_URL` and
restart `npm run dev`. The address changes every run and lasts while the notebook runs; anyone who has it can use the
server, so don't post it. Photos go through gradio's relay to Kaggle's machine.

## The human parser and its licence (`--parser`)

FASHN's pipeline (fashn_vton at the pinned commit) runs FASHN's human parser on the person photo and on the garment
photo in every pass. The parser's weights are a SegFormer-B4 fine-tuned from nvidia/mit-b4, under NVIDIA's SegFormer
licence: "non-commercially ... for research or evaluation purposes only". Every other part is Apache-2.0 (the table and
quotes: docs/tryon-hosting-costs.md, Risks). The pipeline only uses the parse in two places:

- the person's, only with `segmentation_free=false` (the photo is masked first). The app always sends `true`.
- the garment's, only when the garment photo is worn by a person (`garment_photo_type` "model"): everything but the
  garment is greyed out. The app sends "model" for a product photo with a person in it (web/src/tryon/garment.ts).

So the server doesn't load it. `parser_free.py` registers a stand-in module under the parser's name before fashn_vton is
imported (FASHN's parser package is never imported, its weights never downloaded) that answers:

| The pipeline asks for | The stand-in gives | Effect |
|---|---|---|
| the person's parse | nothing | none: the pipeline drops it (`segmentation_free`) |
| a flat-lay garment's parse | nothing | none: the pipeline drops it |
| a model shot's parse (`--parser sam`, default) | SAM 2.1 Hiera Large (Apache-2.0, ~0.9 GB, pinned revision), prompted at points from DWPose's keypoints: chest, belly and flanks for a top; the thighs for bottoms; both for a one-piece; the face, hands and feet (and the thighs for a top, the chest for bottoms) as points to leave out | the garment is greyed round as before, by SAM's mask instead of the parser's |
| a model shot's parse (`--parser none`) | an error ("needs a garment segmenter") | the try-on fails with that message |
| `segmentation_free=false` | an error | the try-on fails with that message |

`--parser fashn` runs FASHN's own parser as before (`pip install fashn-human-parser`): for evaluation only. The cache
key and `/stats` name the parser. The log still says "Loading FashnHumanParser": that line is fashn_vton's own, and
what it loads is the stand-in. The stand-in follows the pinned commit's call order (person first, then garment);
a newer fashn_vton has to be checked again with `research/accuracy/parser/check.py run --inputs-only` (it records
what the model is given, per case, without sampling) before the pin moves.

## Other models (`--model`)

The same `/try_on` endpoint can run another model, chosen when the server starts (research for roadmap M5: a model
that draws knit, rib, waffle and denim, which 576x864 can't; results in docs/accuracy-research.md, N14):

| `--model` | Model | Licence | Output | GPU memory |
|---|---|---|---|---|
| `fashn` (default) | FASHN VTON v1.5 | Apache-2.0 | 576x864 (`--size 864x1296` runs it larger, untrained there) | 3.0 GB peak (5.1 reserved); 4.1 (7.2) at 864x1296 |
| `flux2-klein` | FLUX.2 [klein] 4B, a general image editor told what to change | Apache-2.0 | 832x1248 | 9.8 GB peak (11.3 reserved) |
| `qwen-edit` | Qwen-Image-Edit-2511, quantised to 4-bit on load (bitsandbytes) | Apache-2.0 | 832x1248 | ~17 GB of 4-bit weights alone (not run: N14) |

`flux2-klein` and `qwen-edit` take their own steps and guidance (`--steps`, `--guidance`; defaults 4 / 1.0 and 40 /
true CFG 4.0) and ignore the request's (those are FASHN's); `qwen-edit --lora <repo>:<file>` loads a LoRA (a
"Lightning" one also gets its scheduler: `--lora lightx2v/Qwen-Image-Edit-2511-Lightning:Qwen-Image-Edit-2511-Lightning-8steps-V1.0-bf16.safetensors --steps 8 --guidance 1`),
`--offload` keeps idle parts in CPU memory. The prompt names what to change and what to keep (`edit_prompt`); klein's
is encoded once at start and its text encoder freed. Output keeps the photo's aspect at about the `--size` area (a
multiple of 16 or 32 px a side): the app composites any size into its crop.

`/stats` (a second endpoint) answers the model, its size and steps, and the last pass's seconds and GPU memory (this
process's peak, and the whole device's use), so a remote caller can measure a model without a shell on the machine.

They need newer diffusers and transformers than FASHN; on the AWS image, in a venv of their own so the FASHN server's
packages stay as they are. /opt/pytorch is itself a venv, so `--system-site-packages` doesn't see its PyTorch: a `.pth`
file does, with `torch` pinned to the image's own build. The image's transformer_engine doesn't load next to newer
packages (an undefined cuBLAS symbol, raised from peft's import), so an empty package of that name in the venv hides it:

    /opt/pytorch/bin/python -m venv ~/venv-hires
    /opt/pytorch/bin/python -c "import site; print(site.getsitepackages()[0])" > ~/venv-hires/lib/python3.13/site-packages/opt-pytorch.pth
    mkdir ~/venv-hires/lib/python3.13/site-packages/transformer_engine && touch ~/venv-hires/lib/python3.13/site-packages/transformer_engine/__init__.py
    . ~/venv-hires/bin/activate
    echo "torch==$(python -c 'import torch; print(torch.__version__.split("+")[0])')" > ~/torch-pin.txt
    pip install -U -c ~/torch-pin.txt diffusers transformers accelerate peft bitsandbytes sentencepiece
    python -u server.py --model flux2-klein --port 7861 --share   # ~16 GB of weights on the first start

`-u` matters with `--share` under tmux and a log file: Python buffers a redirected stdout, and the share address is
printed, so without it the address only reaches the log when the buffer fills.

`qwen-edit` downloads ~58 GB (bf16, quantised on load): check `df -h ~` first.

## Without any GPU

    python server.py --fake     # needs only `pip install gradio pillow`

answers at once with the photo and a block in the garment's colour: enough to test the app's side (crop, composite,
progress, errors) for free. `npm run verify` and `npm run eval` need no server at all (the Space is mocked).

## On a rented GPU (AWS), and from a cloud session

EC2 > Launch instance: "Deep Learning OSS Nvidia Driver AMI GPU PyTorch" (Ubuntu), `g5.xlarge`, a key pair, SSH from
"My IP" only, 100 GB disk. New accounts need the quota "Running On-Demand G and VT instances" raised to 4 vCPUs.

    ssh -i key.pem -L 7860:localhost:7860 ubuntu@<public-ip>      # the tunnel: the server is localhost:7860 on your computer
    source /opt/pytorch/bin/activate                              # the image's own PyTorch (GPU build)
    git clone https://github.com/calebynhan/fitroom && cd fitroom/tryon-server
    pip install -r requirements.txt && pip install --no-deps "git+https://github.com/fashn-AI/fashn-vton-1.5.git@7c0f10af3f91ad4048fe9729c470a13ef905d25a"
    python server.py

It bills (~$1/h) while it is on, used or not: Instance state > Stop instance when done (not Terminate, which deletes
the disk); `sudo shutdown -h +480` stops it by itself after 8 hours. The public IP changes on every start.

A cloud session (claude.ai/code) can't open SSH tunnels. For those: `tmux new -s tryon`, then `python server.py --share`
and detach (Ctrl+B, D); add the printed `<id>.gradio.live` host to the cloud environment's allowed hosts, and use
`VITE_TRYON_URL=https://<id>.gradio.live`. The address changes on every server start and lasts about a week. Never
commit or post it.
