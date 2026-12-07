# Running the try-on for real shoppers: cost per look (2026-12-06)

**Question.** What is the cheapest way to run FitRoom's try-on on the live site for real shoppers without lowering
accuracy: the same model (FASHN VTON v1.5), the same settings (30 steps, guidance 1.5, seed 42, segmentation-free) and
the same precision (bfloat16)? Research only: no GPU was used and no app code changed. It builds on what was measured in
CLAUDE.md ("Own server") and docs/any-brand-roadmap.md (M5).

**Every number is marked:** **M** measured by us · **Q** quoted from the provider's own page or docs, checked
2026-12-06 · **E** estimated here (the reasoning is given).

## Short answer

- **Now (about 10 visits a day): a per-second serverless GPU that scales to zero.** Modal, an A10, the existing
  `tryon-server/server.py` run as a Modal Server (payloads not stored), at most one container: about **$0.29 per
  8-piece visit, $0.05 per look, $3 a day** (E). An always-on GPU is $24 a day whatever the traffic (Q).
- **At 1,000 visits a day: a reserved base plus per-second bursts.** 3 always-on g5.xlarge on a 1-year EC2 Instance
  Savings Plan for the base load, Modal (or RunPod, once its speed is measured) for the evening peak: about **$94 a
  day, $0.09 per visit, $0.016 per look** (E). FASHN's API would be $900 a day for the same passes (Q).
- **The licence question is answered in `tryon-server/server.py` (2026-12-06): it no longer runs FASHN's human parser**,
  whose weights carry NVIDIA's SegFormer licence ("non-commercially ... for research or evaluation purposes only", Q).
  Every part it runs now allows a paid product (Q), with one doubt about training data. See Risks.

## What one look and one visit use

| Input | Value | Mark |
|---|---|---|
| Seconds per pass on an A10G, warm (`s`) | 23 s (21 s in the N14 run) | M |
| First pass after a server start | 67 s (44 s more than warm) | M |
| Jobs at a time per GPU | 1 (gradio `concurrency_limit=1`) | M |
| GPU memory the model needs | 3.0 GB peak, 5.1 GB reserved (docs/accuracy-research.md N14); the model card says ~8 GB. bf16 on Ampere and newer; older GPUs (T4, V100) convert it to float32 | M, Q |
| Passes per look | 1 (a dress, or one piece) or 2 (top, then bottoms) | M (app) |
| Passes per 8-piece visit (`P`) | 8 to 16: a new bottoms reuses the top's pass, a new top re-runs the bottoms; **12 used below** | E |
| How long one visit keeps a GPU warm (`D`) | 12 min: 12 passes (4.6 min) plus ~40 s choosing between pieces | E |
| Busiest hour | 1/12 of the day's visits (twice the 24-hour average) | E |
| One GPU's capacity | 3600 / 23 = 156 passes an hour, about 13 visits an hour; three try-ons sent at once finished at 25, 48 and 71 s (roadmap M5) | M |

Storage, egress (a result PNG is ~0.6 MB, ~7 MB a visit) and Vercel are small next to GPU time and left out.

## The formula

With `s` seconds a pass, `P` passes a visit, `V` visits a day, `r` the price per second of what the provider makes you
rent (GPU plus its required CPU and memory) and `h` the hourly price:

    busy GPU-seconds a day     B = V x P x s
    per-second billing         cost per visit = r x P x s x k
                               k = billed seconds / busy seconds
                                 = (cold start + D + keep-warm window) / (P x s)   when visits don't overlap
                               k ~ 3.1 at 10 visits/day, ~2.1 at 100, ~1.25 at 1,000 (E: 60 s keep-warm, 1.5 min cold start)
    always on                  cost per visit = n x h x 24 / V
                               n = ceil(busiest-hour passes x s / (3600 x 0.8))
    per-image API              cost per visit = P x price per image
    cost per look              = cost per visit x 2 / P

Everything above scales linearly with `s` except the always-on fleet, which steps up when `n` does. A
higher-resolution model will change `s`. Measured on the same A10G (docs/accuracy-research.md N14, shared with
another server at the time): FASHN v1.5 run at 864x1296 took 64-71 s a pass, 3x (and, untrained at that size, drew
garments skin-tight, so it is not an option); FLUX.2 [klein] 4B took 10.3 s a pass at 832x1232 with 11.3 GB reserved,
which would halve the cost per pass if it passes its gate in N14 (E: a pass at $0.0034 on Modal's A10 instead of
$0.0075). Re-run the formula with the new `s`.

**Another GPU is cheaper per pass than the A10 when** `s_other < 23 x r_A10 / r_other`. On Modal (A10 $1.18/h with
CPU and memory): L4 below 29 s, L40S below 12 s, H100 below 6.1 s (E from Q prices). On AWS: g6.xlarge (L4) beats
g5.xlarge (A10G) below 28 s a pass, on demand or on a savings plan (E from Q prices). FASHN quotes "~5 seconds on
NVIDIA H100" (Q, steps not stated; the default is 50, we use 30), so an H100 might cost about the same per pass as an
A10 while cutting the wait from 23 s to ~5 s (E). **None of these speeds is measured**; one short run on each would
settle it.

## Cost per look and per 8-piece visit

Cells: **per look · per visit (per day)**, US dollars. The busy floor is the cost of one pass with no idle time
(`r x s`).

| Option | Price (all Q) | Busy floor a pass | 10 visits/day | 100 visits/day | 1,000 visits/day |
|---|---|---|---|---|---|
| FASHN's free Space (today) | $0 | $0 | can't: ~3 passes per visitor a day, a visit needs ~12 | can't | can't |
| **1. Always on**: g5.xlarge (A10G), on demand | $1.006/h | $0.0064 | 0.40 · 2.41 ($24) | 0.040 · 0.24 ($24) | 0.032 · 0.19 ($193, 8 GPUs) |
| 1. g5.xlarge, 1-yr EC2 Instance Savings Plan, no upfront | $0.634/h | $0.0040 | 0.25 · 1.52 ($15) | 0.025 · 0.15 ($15) | 0.020 · 0.12 ($122) |
| 1. g5.xlarge, 3-yr Instance Savings Plan, no upfront | $0.435/h | $0.0028 | 0.17 · 1.04 ($10) | 0.017 · 0.10 ($10) | 0.014 · 0.083 ($83) |
| 1. g5.xlarge, spot | $0.42-0.50/h | $0.0027-0.0032 | 0.17 · 1.00 ($10) | 0.017 · 0.10 ($10) | 0.013 · 0.080 ($80) + fallback |
| **2. Start on demand, stop when idle**: g5.xlarge on demand (an auto scaling group at 1,000) | $1.006/h, per second, 60 s minimum | $0.0064 | 0.071 · 0.43 ($4.3) | 0.035 · 0.21 ($21) | 0.018 · 0.11 ($110) |
| **3. Modal**, A10 (+2 cores, 12 GiB: E) | $0.000275/s GPU + CPU, memory = $1.18/h | $0.0075 | 0.048 · 0.29 ($2.9) | 0.032 · 0.19 ($19) | 0.019 · 0.11 ($113) |
| 3. RunPod Serverless flex, 24 GB pool (L4, A5000, 3090) | $0.75/h, per second | $0.0048 if 23 s | 0.030 · 0.18 ($1.8) | 0.020 · 0.12 ($12) | 0.012 · 0.072 ($72) |
| 3. Cloud Run, L4 (4 vCPU, 16 GiB required) | $0.0001867/s GPU + CPU, memory = $1.05/h | $0.0067 if 23 s | 0.068 · 0.41 ($4.1) | 0.035 · 0.21 ($21) | 0.017 · 0.10 ($100) |
| 3. Baseten, A10G | $1.207/h, per minute | $0.0077 | 0.049 · 0.29 ($2.9) | 0.032 · 0.19 ($19) | 0.019 · 0.12 ($116) |
| 3. Hugging Face Inference Endpoint, A10G (custom container) | $1.00/h, per minute; to zero after 15 min idle at the soonest | $0.0064 | 0.083 · 0.50 ($5.0) | 0.036 · 0.22 ($22) | 0.017 · 0.10 ($102) |
| 3. Hugging Face paid Space, A10G small (our duplicate of FASHN's) | $1.00/h, per minute; sleep time settable (15 min assumed) | $0.0064 | 0.086 · 0.52 ($5.2) | 0.037 · 0.22 ($22) | 0.032 · 0.19 ($192, 8 replicas) |
| **Hybrid** (1,000 only): 3 g5.xlarge on the 1-yr plan + Modal bursts | as above | | | | 0.016 · 0.094 ($94) |
| Hybrid with RunPod bursts (1 reserved), if its pool runs at 23 s | as above | | | | 0.012 · 0.071 ($71) |
| **5. FASHN API**, tryon-v1.6 (another model, 864x1296) | $0.075/image | $0.075 | 0.15 · 0.90 ($9) | 0.15 · 0.90 ($90) | 0.15 · 0.90 ($900) |
| 5. fal, FASHN v1.5 (our model, but steps not settable: "mode" instead) | $0.075/generation | $0.075 | 0.15 · 0.90 ($9) | 0.15 · 0.90 ($90) | 0.15 · 0.90 ($900) |

How the cells were worked out (all E, from the inputs above):
- Always on: 1 GPU at 10 and 100 visits (the busiest hour at 100 is 0.64 of a GPU), 8 at 1,000 (6.4 GPUs busy in the
  busiest hour, run at 80%).
- Per-second options at 10 visits: each visit pays its own cold start (1.5 min; 3 min for Hugging Face, 3.5 min for
  EC2), its 12 min and the keep-warm window (60 s for Modal, RunPod and Baseten; 10 min for Cloud Run, whose GPU
  instances stay up to 10 minutes after their last request, billed; 15 min for Hugging Face; 10 min stop timer for EC2).
  At 100: visits arriving at random over 24 hours keep the container up 59% of the day with a 60 s window. At 1,000:
  billed = busy / 0.8 (0.75 for Hugging Face, 0.7 for an EC2 group, which scales in minutes, not seconds).
- Hybrid: a daily curve from 0 to 6.4 busy GPUs (mean 3.2); 3 reserved GPUs at 85% take the base, bursts at 80%.
  Fewer or more reserved GPUs cost more (2: $97, 4: $93, 5: $95 a day with Modal bursts).
- Not in the table: **Replicate** (its cheapest GPU that runs bf16 is an L40S at $3.51/h, Q; it beats Modal's A10 only
  below 7.7 s a pass; its T4 runs the model in float32; private models pay for setup and idle time too, Q). **T4
  anywhere** (float32: other numerics, slower). Modal's Starter plan includes $30 of compute a month (Q), about $1 a
  day off its row.

## What each option does to waiting time

| Option | A warm pass | The first photo after an idle spell | Visits that meet a cold start |
|---|---|---|---|
| Always on | 23 s (M), plus queueing: ~20 s average in the busiest hour at 100 visits on one GPU (E) | the same | none |
| Start on demand (EC2) | 23 s | ~3.5 min (E: boot 1-2 min not measured, model load not measured, first pass 67 s M) | most at 10 a day, ~20% at 100 |
| Serverless (Modal, RunPod, Baseten, Cloud Run) | 23 s | ~1.5 min (E: container start ~1 s on Modal and ~5 s on Cloud Run, Q; image and weights load not measured; first-pass penalty 44 s, M) | all at 10 a day, ~40% at 100, almost none at 1,000 |
| Hugging Face Endpoint or paid Space | 23 s | "a few minutes" (Q, Endpoints), and a 503 until it is up | as above, with a 15 min window |
| FASHN API | 5-8 s a pass (Q in docs/chatgpt-plugin.md, 2026-11-11; not re-checked) | the same | none |

Two ways to hide a cold start without changing the output (E): start the GPU when the shopper adds their photo, not
when they press Try on (they spend a minute or more on measurements and pieces first; it bills idle time for shoppers
who never try on), and run one warm-up pass inside the container before it takes traffic, so the 44 s penalty is
never a shopper's. Modal's GPU memory snapshots (alpha, Q: "3-10x faster") might cut the load itself; not tried.

## Savings that don't change the output

- **Not allowed:** caching finished passes across shoppers (results are photos of them).
- **Already done, keep:** finished passes reused per shopper in the browser (a new bottoms reuses the top; Try On Again
  is free), pose tips before any GPU time, the side photo only on request.
- **Safe to add:**
  - The garment photo's human parsing (`hp_model.predict` on the garment, every pass) is a pure function of a public
    product photo: cache it across shoppers by image hash. Identical output; a small share of the 23 s (E, under 2%).
  - Weights in the container image or a volume, loaded once per container, and the warm-up pass above.
  - A Cancel that stops the GPU: today gradio drops a queued job, but a pass already running finishes its 30 steps and
    is billed. A check between steps saves that time and changes nothing else.
  - Spot GPUs for burst capacity only, drained on the 2-minute notice (finish the running pass, take no more).
- **Not without a test:** batching shoppers together. As the code stands it changes the photos: the pipeline seeds the
  global generator once (`torch.manual_seed(seed)`) and draws one noise tensor for the whole batch, so a second request
  in a batch gets different noise than when run alone. Per-request generators would fix the noise, but batched bf16
  kernels can still move pixels; the throughput gain on an A10G is unknown. `torch.compile` or TensorRT: same caveat.
- Fewer steps, a different seed or guidance, or float16 on older GPUs would be cheaper and are ruled out by the brief.

## Risks

- **Licence (checked 2026-12-06; engineering review, not legal advice).** Every part of a self-hosted FASHN pass, from
  its own licence file or model card (Q, read 2026-12-06):

  | Part | Source | Licence, quoted | Paid product? |
  |---|---|---|---|
  | fashn_vton code (the pipeline) | github.com/fashn-AI/fashn-vton-1.5 @ 7c0f10a, its package metadata | "License: Apache-2.0" | yes |
  | FASHN VTON v1.5 weights | huggingface.co/fashn-ai/fashn-vton-1.5 | card `license: apache-2.0`, "This model is released under the Apache-2.0 License"; "trained from scratch" | yes |
  | DWPose ONNX weights (yolox_l, dw-ll_ucoco_384) | huggingface.co/fashn-ai/DWPose | card `license: apache-2.0`; "This is NOT an original work by FASHN AI", from IDEA-Research/DWPose (LICENSE: Apache License 2.0), whose detector is YOLOX (Megvii-BaseDetection/YOLOX, LICENSE: Apache License 2.0) | yes |
  | FASHN's human parser (pip `fashn-human-parser` 0.1.1, weights fashn-ai/fashn-human-parser) | its model card and package README | "A SegFormer-B4 model fine-tuned for human parsing", "Base Model: nvidia/mit-b4", `license_name: nvidia-segformer`, "This model inherits the NVIDIA Source Code License for SegFormer" | **no** |
  | nvidia/mit-b4 (what the parser was fine-tuned from) | its model card, then NVlabs/SegFormer LICENSE | "The license for this model can be found here" (the SegFormer LICENSE); section 3.3: "The Work and any derivative works thereof only may be used or intended for use non-commercially. Notwithstanding the foregoing, NVIDIA and its affiliates may use the Work and any derivative works commercially. As used herein, "non-commercially" means for research or evaluation purposes only." | **no** |
  | SAM 2.1 Hiera Large (the parser's replacement for model shots) | huggingface.co/facebook/sam2.1-hiera-large @ 665f8e2, facebookresearch/sam2 README | card `license: apache-2.0`; "The SAM 2 model checkpoints, SAM 2 demo code (front-end and back-end), and SAM 2 training code are licensed under Apache 2.0" | yes |
  | transformers (runs SAM 2.1; ran the parser) | huggingface/transformers | Apache-2.0 | yes |
  | MediaPipe Pose Landmarker (in the shopper's browser, not the server) | @mediapipe/tasks-vision | Apache-2.0 | yes |

  Unsure: Apache-2.0 on a set of weights says nothing about the data they were trained on, and none of these cards
  says what that data's terms mean for using the weights: FASHN v1.5's training data isn't published; DWPose was
  trained on COCO-WholeBody and UBody; SAM 2.1 on SA-1B and SA-V. Whether "evaluation" covers a free public demo is
  also a reading, not a fact: the change below makes it moot. A lawyer, not this table, settles both.
  What was done: the parser's output is used only with `segmentation_free=false` (the person; the app always sends
  `true`) and for a garment photo worn by a person (`garment_photo_type` "model": everything but the garment greyed;
  the app sends it for model shots). So the server now runs no NVIDIA code: a stand-in module answers the first two
  with nothing and masks model shots with SAM 2.1 prompted from DWPose's keypoints (tryon-server/README.md,
  `--parser`; `--parser fashn` keeps the old path for evaluation). Checked on the A10G at the app's settings
  (docs/accuracy-research.md N19): flat-lay try-ons byte-identical, model shots no worse on the eval's gates. FASHN's API and fal include commercial use (Q). FLUX.2 [klein] 4B's path in
  `server.py` never loaded FASHN's parser.
- **Data kept by each provider, against "their photos are theirs":**

| Where | What is kept (Q unless marked) | Fits the promise? |
|---|---|---|
| Our own server, any host | gradio's upload cache on disk until deleted; `server.py` caches results on disk unless `--no-cache` (M, code) | only with `--no-cache`, gradio's `delete_cache` and a memory-only temp folder |
| AWS EC2 | our machine; a stopped instance's disk keeps whatever was written | yes, with the above |
| Modal | **Servers**: payloads "not stored, proxied directly"; **Web Functions** (`@modal.asgi_app`): inputs and outputs "up to 7 days"; logs 1 day (Starter) or 30 (Team) | Servers only |
| RunPod Serverless | job results kept 1 min (`/runsync`) or 30 min (`/run`); payloads up to 20 / 10 MB | yes with `/runsync`; the privacy page must say a minute |
| Cloud Run | our container; request logs (URL, status, latency) | yes |
| Baseten | synchronous requests "under ZDR by default", inputs and outputs not stored; async keeps inputs | yes, synchronous only |
| Hugging Face Endpoint | "does not store any customer data in terms of payloads"; logs 30 days | yes |
| Hugging Face paid Space | gradio's cache inside the Space (we control the duplicate's code) | yes, with `delete_cache` |
| Replicate | API predictions' inputs, outputs and logs removed after an hour by default | a one-hour copy |
| FASHN API | base64 input: deleted when the request finishes, with "a one-day automatic cleanup backstop"; base64 output: 60 minutes; a request record (parameters, no images) kept until deletion is asked for by email | a copy for up to a day; **CLAUDE.md and the plugin's privacy text say no copy past the request: they need correcting (separate change)** |
| fal | not checked | |

- **An open GPU endpoint is our bill.** The free Space spends each visitor's own allowance; our GPU spends our money,
  and the browser gate is only "an honest shopper's gate" (CLAUDE.md, Paid try-ons). The GPU server must check a
  short-lived signed token from `/api/credits` before a pass (an app change), plus a provider spend cap (Modal
  workspace budgets; RunPod's default limit is $80 an hour, Q).
- **Cold starts are 503s on some hosts.** Modal Servers and Hugging Face Endpoints answer 503 while scaling from zero
  (Q); the app's gradio client would have to wait those out with a "warming up" note (an app change). Cloud Run holds
  the request instead. Modal Web Functions queue requests but keep inputs up to 7 days (above).
- **More than one replica breaks gradio's protocol unless pinned.** A pass is a queue join plus an event stream keyed by
  the session; both must reach the same container. Best-effort affinity exists (Modal's `Modal-Routing-Affinity-Key`,
  Cloud Run session affinity, ALB cookies the cross-site gradio client may not send). One container is fine up to ~13
  visits an hour; beyond that, a router keyed on the session or a plain request/response endpoint (an app change).
- **Spot interruptions.** g5.xlarge spot: interruption frequency ">20%" in us-east-1, us-east-2 and us-west-2 (AWS
  Spot Instance Advisor, Q). A pass caught mid-run is lost unless the instance drains on the notice. Use spot for
  bursts behind on-demand or serverless fallback, never as the only capacity.
- **Speeds not measured.** L4 (Cloud Run, g6), RunPod's mixed 24 GB pool (a request may land on an L4, an A5000 or a
  3090), H100, L40S. Their rows assume 23 s; a slower GPU costs proportionally more. Every GPU type also draws slightly
  different pixels for seed 42 (as our A10G did against the Space, N11): same model and precision, not the same pixels.
- **Limits.** Modal Starter: 10 GPUs at once (the 1,000-a-day peak needs ~8). AWS: new accounts need the G-instance
  vCPU quota raised (tryon-server/README.md). Cloud Run GPU regions and quota: not checked. Hugging Face Endpoints
  can't scale to zero sooner than 15 minutes (Q). The free ZeroGPU route can't be paid for by us: PRO visitors can buy
  more at $1 per 10 GPU-minutes on their own account (Q), anonymous visitors get 2 minutes a day (Q).

## Recommendation

**Now (tens of visits a day): Modal, A10, as a Modal Server, scaling to zero.** It runs `tryon-server/server.py` as it
is (same model, settings and precision; an A10 is the same Ampere class as the A10G we measured), stores no payloads,
boots containers in about a second and bills by the second: ~$0.29 a visit, ~$3 a day at 10 visits (E), against $24
for an always-on GPU. Settings: min 0, max 1 container, ~60 s keep-warm, weights in the image, a warm-up pass at start,
`--no-cache` and gradio `delete_cache`. App side, later: `VITE_TRYON_URL` to it, a wait on 503 while it starts, the
signed-token check, and a ping when the shopper adds a photo. First, one short timing run on
Modal's A10 and H100 (if the H100 does a pass in ~6 s or less, it costs the same and the wait drops 4x). If no app
change at all is wanted: a paid Hugging Face Space duplicating FASHN's (`VITE_TRYON_SPACE` already exists), ~$5 a day
at 10 visits, with a wake-up of minutes.

**At 1,000 visits a day: 3 reserved g5.xlarge plus per-second bursts.** The base on a 1-year EC2 Instance Savings Plan
($0.634/h, no upfront; a Compute Savings Plan at $0.792/h keeps the option of moving to g6 or another family), the
evening peak on Modal or RunPod: ~$94 a day, $0.09 a visit, $0.016 a look (E), 17% under serverless alone and a tenth of
FASHN's API. Measure first: if RunPod's pool runs a pass in 23 s, RunPod bursts bring it to ~$71 a day; if an L4 does a
pass in under 28 s, g6.xlarge ($0.524/h on the same plan) is the cheaper base. This scale needs the router (or plain
HTTP endpoint) for several replicas.

## Sources (checked 2026-12-06)

- AWS EC2 on-demand, us-east-1 Linux: the JSON behind aws.amazon.com/ec2/pricing/on-demand (published 2026-12-03):
  g4dn.xlarge $0.526, g5.xlarge $1.006, g6.xlarge $0.8048, g6e.xlarge $1.861; billed per second, 60 s minimum.
- AWS Savings Plans, us-east-1 (price list published 2026-12-04), no upfront: g5.xlarge Instance SP $0.63378 (1 yr),
  $0.43459 (3 yr), Compute SP $0.79223 (1 yr); g6.xlarge Instance SP $0.52392 (1 yr).
- AWS spot price feed (website.spot.ec2.aws.a2z.com): g5.xlarge us-east-1 $0.5006, us-east-2 $0.4183; Spot Instance
  Advisor data: g5.xlarge >20% interruptions, 56-58% saving.
- Modal pricing (modal.com/pricing) and docs (security, servers, cold-start, memory-snapshot).
- RunPod pricing (www.runpod.io/pricing, "Updated December 3, 2026") and docs (serverless/pricing,
  endpoints/operation-reference).
- Cloud Run pricing (cloud.google.com/run/pricing) and GPU, billing-settings and autoscaling docs.
- Baseten pricing (www.baseten.co/pricing) and docs (autoscaling, security).
- Hugging Face pricing (huggingface.co/pricing) and docs (spaces-gpus, spaces-zerogpu, inference-endpoints pricing,
  autoscaling, security).
- Replicate pricing and docs (billing, data retention).
- FASHN pricing (fashn.ai/pricing, fashn.ai/products/api) and docs (data-retention-privacy, model-lifecycle); fal
  (fal.ai/models/fal-ai/fashn/tryon/v1.5).
- fashn-ai/fashn-vton-1.5 README and model card; fashn_vton source (pipeline.py, preprocessing/agnostic.py) at 7c0f10a;
  fashn-ai/fashn-human-parser model card and the fashn-human-parser 0.1.1 package; nvidia/mit-b4 model card;
  NVlabs/SegFormer LICENSE; fashn-ai/DWPose card; IDEA-Research/DWPose, Megvii-BaseDetection/YOLOX and
  facebookresearch/sam2 LICENSE and README; facebook/sam2.1-hiera-large card.
