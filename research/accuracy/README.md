# Accuracy research tools

Scripts behind docs/accuracy-research.md. Research only: nothing here is imported by the app or deployed (Vercel serves
web/dist and api/). No shopper photos are used or stored; the try-on runs use FASHN's own demo person photo and UNIQLO
product shots.

Python 3.11+ with `numpy pillow scipy scikit-learn` (body stage), `mediapipe` (pose and person mask, with
`libegl1 libgles2` on Linux) and `gradio_client` (try-on runs). The `.mts` files run on Node 22 directly (type
stripping) against the shipped sizing code in api/_lib/fit.

## Body and size stages (BodyM)

BodyM (Amazon, CC BY-NC 4.0: research use only; nothing derived from it ships) is public on S3:

    mkdir bodym && cd bodym
    for s in train testA testB; do mkdir -p $s/mask $s/mask_left
      for f in hwg_metadata.csv measurements.csv subject_to_photo_map.csv; do
        curl -s -o $s/$f https://amazon-bodym.s3.amazonaws.com/$s/$f; done
      tail -n +2 $s/subject_to_photo_map.csv | cut -d, -f2 | while read p; do for m in mask mask_left; do
        echo "https://amazon-bodym.s3.amazonaws.com/$s/$m/$p.png $s/$m/$p.png"; done; done; done > urls.txt
    xargs -P 8 -n 2 sh -c 'curl -s --retry 4 -o "$1" "$0"' < urls.txt      # 17,956 masks, ~110 MB

Then, from the folder holding `bodym/`:

    for k in 0 1 2 3; do python3 bodym_features.py bodym feat$k.npz $k; done   # k cm of "clothing" per side
    python3 bodym_models.py feat0.npz feat1.npz feat2.npz feat3.npz          # B0-B2 tables
    python3 bodym_export.py . size_bodies.json                               # estimates on the app's scale
    node size_eval.mts size_bodies.json ../../web/public/catalog.json       # S1
    node waist_rule.mts size_bodies.json                                     # S2

## Garment and image stages

- `geom.py`: pose + person mask (the app's MediaPipe model), pixels per cm from the stated height, where a size's
  hem / sleeve end / chest width should land (`predict_top`), and the same measured in a try-on result
  (`garment_mask`, `measure_top`).
- `shapelock.py`: moves a try-on's hem to a target row by a smooth vertical remap of the torso band.
- `ocr_captions.py` / `calibrate_models.py`: read the model captions UNIQLO prints in its catalogue photos
  ("Height:6'/183cm Size:L", Tesseract) and calibrate the hem prediction against them (G2): scale from landmarks
  (TAU), where a top's length starts (EPS), with styling (tucked hems, hands in front) excluded.
- `calibrate_sleeves.py`: the same for short sleeves (G3): where a sleeve ends along the upper arm, on front-on,
  arms-down photos only (KAPPA).
- `twopass_passes.cjs`, `twopass_rawpass.cjs`, `twopass_recomp.cjs`, `twopass_lock.cjs`, `twopass_check.py`,
  `hue_hem.py` (I4): the app's own two passes on the Space in Chromium (the shipped crop, runner and composite), one
  pass that keeps the model's raw output, the trousers pass composited again from that output without the GPU, the hem
  lock at every size on the result, and the hems read independently by hue. They drive the dev server
  (`FITROOM_DEV`, default http://localhost:5173) with Playwright; from a cloud session Chromium needs `HTTPS_PROXY`.
- `panel.mjs` + web/e2e/research/panel.ts (N12): a panel of people x tops through the app's own top pass on our
  try-on server (`VITE_TRYON_URL`) and the shipped top lock at every size; a case with `primeHex` runs primed
  (tryon/prime.ts); `--relock` locks saved results again after a change to the locks (no GPU); `--shoulders` adds
  the research shoulder lock (N17, web/e2e/research/shoulderLock.ts); each case prints roomier between the chart size
  and one size up. `width/rows.mjs <cases.json> <panel out dir>` (widthWhy.ts) says per case why the sides and
  sleeves can or can't be read.
- `trousers.mjs <cases.json> <twopass out dir>` + web/e2e/research/trouserLength.ts (N18): where the drawn trousers end
  on each leg against the ankle and the floor (cases need `inseamCm`).
- `twopass.mjs` + web/e2e/research/twoPass.ts (N12): the app's own front try-on, both passes as shoot.ts runs them
  (primed when it applies, the trousers pass keeping the top), on our server, then the lock at every size, with the
  hem as read on the top-only photo and whether the finished photo still has it. Product photos from verify's drawn
  stand-ins unless a case names its own files.
- `space_run.py` / `space_queue.py`: one pass on FASHN's Space with the app's settings; a job list that waits out
  "Queue is full" and stops at the GPU quota. Each pass spends this connection's free ZeroGPU time. `SPACE_URL`
  picks a byte-identical copy of FASHN's Space when its queue is full (I1-I3 ran on hmajid2301/fashn-vton-1.5).
- `leak_inputs.py` (N8): the standing fixture with its own tee 6 cm shorter and longer, job lists for the Space with
  the clothes masked first (`SEG_FREE=0`) and as the app runs it, and the leak each setting shows (via `hue_hem.py`).
- `steer_inputs.py` (N9, N10): the standing fixture with its trousers cropped, as shorts, its tee shortened, crude
  painted blocks over both, and black / primed trousers; a job list and the hem readings of the results.
- `leak/preset_leak.mjs` + web/e2e/research/presetLeak.ts (N16): the standing fixture with its own top warped to four
  lengths, through the app's own top pass on our server, as photographed and with the own-top preset (presetHem.ts);
  prints the drawn hem rows and the leak (slope of drawn on own hem); saves each sent photo and result to <dir>.
- `width/` (W1, the width lock): `jp_charts.mts` (UNIQLO Japan's and the US size charts for the catalog's tops: the
  model data's size codes are Japan's, one step off the US names), `collect.py` (catalogue photos with the model's
  height and the US size worn), `pose.mjs` (the app's pose model and person mask in Chromium), `measure.py` (the
  silhouette's half-widths down the torso where no arm covers it), `fit_kappa.py` (KAPPA_W with the shipped width
  model), `demo_jobs.py` + `demo.mjs` (the shipped width lock at several sizes on those photos, with a synthetic
  "before", and on the e2e fixture). Photos and results stay in research/accuracy/data/width/ (gitignored: UNIQLO's
  images).

