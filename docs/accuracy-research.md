# Making FitRoom accurate: research log, 2026-12-01

Status: body, size and garment-geometry stages tested; the sizing fix from S2 shipped. Image stage: methods built and
tested offline; the runs on the try-on Space are recorded in I1-I3 below.

This log tests the system design "Accurate Virtual Try-On" (Nov 30, 2026): physics decides the garment's shape, the
image model only fills in pixels; calibrate garments against brand model photos; derive every size from the size chart;
lock the image to the simulated shape. Each idea became a hypothesis with a measurement, run against real data where
any was reachable from a cloud session. What could not be run here is said, with what it needs.

## Summary

1. **Where FitRoom's accuracy goes today.** With height and weight only, the shipped code picks the right top for
   63% of men and the right pants for 46% (BodyM test set, realistic photos; scored against the size their true
   measurements give). One tape measurement takes that to 81% / 76%. The app already knows this is uncertain and says
   so: when it says "between S and M", the true size is one of them 90-93% of the time, and a wrong size goes unflagged
   only 4.8% (tops) / 0.2% (pants) of the time. The honesty layer works; the inputs are the weak link.
2. **Photos as a body measurement are not worth shipping yet.** A front silhouette + height + weight beats height +
   weight in the lab (chest error 2.5 -> 2.1 cm), but on everyday photos the gain is half a centimetre, and 1 cm of
   clothing per side that the model doesn't expect adds +1.5 to +2.8 cm to the chest: more error than it removes. Trained
   to expect 0-3 cm of clothing it still helps (tops 63% -> 70% right, pants 46% -> 64%), but the training data
   (BodyM, CC BY-NC) can't go into a paid product, the photos were A-pose, and a tape measure does better. Not shipped.
3. **Fixed: a typed waist sized tops up for no reason.** UNIQLO's body charts give each top a waist range cut for a
   20 cm chest-to-waist drop; men average about 12 cm. So a shopper who typed their waist got a size up in 39% of body x
   top cases, while the smaller size still had a median 22 cm of room at the waist. "Derive every size from the size
   chart" applied to sizing: a typed waist now counts against the garment (its chest less a taper for the cut), and moves
   a top up in 1.7% of cases, only where the smaller size would leave under 6 cm. Example: chest 92, waist 97 got an XL
   Crew Neck T (128 cm around, 36 cm of chest room); now an M.
4. **Garment geometry: what the chart can and can't pin down.** Where a size's hem lands on a person can be predicted
   from the chart and their height to about +-2 cm (torso proportions vary that much at the same height, BodyM), which
   is about one size step in length (UNIQLO tees step 2-3 cm). The differences between sizes come straight from the
   chart and are exact. So the image can honestly show "the L ends 3 cm lower than the M", but not "the M ends exactly
   here" without a calibration (next step N1).
5. **Novelty.** Calibrating garments against "model is 185 cm, wearing M" captions: no prior work found. Locking a
   try-on model to a predicted silhouette: partly known (SiCo grows an inpainting mask by the size gap; FitVTON,
   Size-Variable VTON and SV-VTON train a model). Doing it training-free on a mask-free model like FASHN v1.5 by
   remapping the result: not found.

## How accuracy breaks down for FitRoom

The design's chain is garment x body x image; errors multiply. For FitRoom that is:

| Stage | What FitRoom does today | Ground truth reachable from here |
|---|---|---|
| Body | height + weight -> ANSUR II regression; optional tape measurements; photos only dress the try-on | BodyM: 2,505 people, front + side silhouettes, height, weight, 14 measurements from 3D scans |
| Size | smallest size whose body range covers the deciding measurement; borderline labels | BodyM bodies x the shipped code over all 34 items |
| Garment | per-size garment numbers from UNIQLO's chart (chest, length, shoulder, sleeve; waist, hips, thigh, rise, inseam), used in the fit card | Anthropometry (BodyM proportions); UNIQLO's model photos need its API (home connection only) |
| Image | FASHN VTON v1.5 on a free Space: the garment as photographed, same photo for every size | The Space itself (shared queue, ~3 free passes a day per connection) |

## Literature check (2026-12-01)

Done by search; arXiv was not reachable, so numbers come from abstracts and paper pages. Highlights:

- **Size-aware try-on**: SiCo (arXiv 2408.02803) grows the try-on mask by the gap between the true and chosen size on an
  inpainting model, closest to training-free. Size-Variable VTON (2412.06201), SV-VTON (2504.00562), FitVTON
  (2606.12012, simulated GarmentCode + XPBD data, FLUX Kontext LoRA), FitControler (2512.24016) and FIT / Fit-VTO
  (SIGGRAPH 2026, 1.13M simulated triplets) all train a model. PhysDiff-VTON (NeurIPS 2025) is pose-guided warping, not
  cloth simulation or size.
- **Body from photos**: on BodyM's lab test set the best published model (BMnet, multi-view + height + weight) reports
  about 1.6 cm chest, 1.5 cm waist, 1.0 cm hip error (unverified against the PDF). No height + weight baseline is
  published for BodyM; this log adds one.
- **Datasets**: BodyM is CC BY-NC 4.0, measurements from photogrammetric scans fitted to SMPL; testA photographed in a
  lab, testB in less controlled conditions. The FIT preview (`Yuanhao-Harry-Wang/fitvto-100k`, 100k + 5k rows with body
  and garment measurements per image) is CC BY-NC-ND; its CDN is blocked from this session, and its card says the
  measurements were "estimated programmatically".
- **Returns**: size/fit is the top return reason: 45% of all returns (Narvar 2022, across categories); about 70% of
  apparel returns are fit or style (McKinsey 2021, a small survey).

## Body stage (BodyM)

Data: BodyM train (1,218 men, 3,650 photos), testA (46 men, lab photos), testB (157 men, everyday photos). Each photo is
a front and a side silhouette. Features: torso width (front) and depth (side) at 50 heights from 12% to 61% of the
silhouette height, in cm by the stated height; their ellipse perimeters; height, weight, BMI. Models: ridge regression
(grouped CV by person) and gradient boosting, trained on train men. Scored per photo, men only (FitRoom is men's).

**B0. Does the app's estimate hold on another population?** Yes: residual SD chest 3.2-3.7 cm, waist 3.6-4.7, hips
1.9-2.9 (the app assumes 3.2 / 4.4 / 2.6). BodyM's scans read larger than ANSUR's tape for the same body (chest +2.0,
waist +2.9, hips +3.8 cm at the same height and weight): a difference in how each dataset measures, so methods are
compared within BodyM and that offset is removed before sizing.

**B1. Do silhouettes beat height + weight?** Mean absolute error, cm, photos with the whole body in frame:

| | testA chest | waist | hips | testB chest | waist | hips |
|---|---|---|---|---|---|---|
| App today (ANSUR, + offset) | 2.66 | 3.59 | 1.86 | 2.95 | 3.67 | 2.29 |
| Height + weight refit on BodyM | 2.47 | 3.36 | 1.69 | 2.91 | 3.70 | 2.10 |
| + front silhouette (boosting) | 2.07 | 2.32 | 1.35 | 2.47 | 3.11 | 2.05 |
| + front + side (ridge) | 1.91 | 2.37 | 1.29 | 2.61 | 3.76 | 2.12 |

In the lab, yes (chest -0.6 cm, waist -1.0); on everyday photos, about half a centimetre, and the side view adds noise.

**B2. Clothing.** BodyM people wear tight clothes; shoppers don't. Growing the silhouettes by 1, 2, 3 cm per side
(testA, front + side): chest error 1.99 -> 3.22 -> 5.80 -> 9.43 cm, all biased upward (a size too big). Trained with a
random 0-3 cm per side, the front-only model gets 2.55 / 3.22 / 2.11 on testB with unknown clothing (height + weight:
2.91 / 3.70 / 2.10): it survives, with a smaller gain.

**B3. Framing.** 45% of the test photos have the head or feet touching the frame (the scale comes from the height in
pixels). On those, errors are 0.1-0.4 cm higher; the app would need a "whole body in the photo" check.

Verdict: real but small gain, large risks (clothing, pose, licence). Not shipped. See N3 for what would change that.

## Size stage (the shipped code on BodyM bodies)

Each test man x every catalog item his body has a size in; "right" = the size the shipped `sizeAdvice` gives from an
estimate equals the size `pickSize` gives from his true deciding measurement (tops: chest; pants: waist). Tape = the
true value plus 2 cm of self-measurement noise (an assumption, not measured here).

**S1. How often is the size right?** testB (everyday photos, whole body in frame; 5,689 top and 2,587 pants cases):

| Estimate | Tops right | 2+ sizes off | Pants right | 2+ sizes off |
|---|---|---|---|---|
| App today (height + weight) | 63% | 2.2% | 46% | 6.5% |
| Front silhouette, clothes 0-3 cm | 70% | 1.0% | 64% | 5.2% |
| One tape measurement (+-2 cm) | 81% | 0% | 76% | 1.0% |

The borderline label (Phase 2 of the quality audit) is well calibrated: it fires for 79% of tops and 99% of pants
from height + weight, the true size is inside the sizes it names 90% / 93% of the time, and only 4.8% / 0.2% of
answers are wrong without a label. Pants are the weak spot because the waist estimate is the loosest (SD 4.4 cm) and
inch sizes are 2.5 cm apart.

**S2. The body chart's waist column.** With the true waist typed in, the shipped rule (a typed waist must fit the
size's body waist range) moved the top up a size in 39.3% of body x top cases (16,467). In those cases the chest-only
size had a median 21.9 cm of garment chest over the body waist (10th percentile 13.8; under 8 cm in 2%). UNIQLO lists
no waist or hem width for any of the 23 tops, and its tees and sweaters are cut about straight from the chest down.
Change (api/_lib/fit/sizing.ts `topWaistRoomCm`): a typed waist counts against the garment, chest minus a taper
(regular 4 cm, relaxed 0, slim 8), and moves the size up only when that leaves under 6 cm. Result: 1.7% of cases move
up, each to the smallest size with 6 cm of room (a new population invariant). The two constants are judgement calls,
and the conclusion doesn't hang on them: with a minimum of 4-8 cm and a regular-cut taper of 2-6 cm, 0.4-5.0% of
typed waists move a top up (39% before). Pants are unaffected: UNIQLO's pants
charts carry no body hip ranges. Not checked against real fit reports yet: the plugin's `report_fit` tallies are the
way to confirm (N4).

## Garment stage

**G1. Where a size's hem and sleeve land.** For a top, hem height = side-neck-point height - garment body length,
with the side neck point at 0.845 x stature (ANSUR II); sleeve end = centre-back sleeve length - half the shoulder
breadth (0.232 x stature), measured along the arm from the shoulder point; front width at the chest = the larger of the
body's front width + 1 cm and half the garment chest. In a photo, pixels per cm come from the stated height over the
height in pixels (pose model + person mask: research/accuracy/geom.py).

Error budget (BodyM men): shoulder height = 0.836 x stature (shoulder-to-crotch + leg length), close to the 0.845
assumed; torso proportions vary by SD 0.010 x stature (+-1.8 cm at 178 cm) and legs by 0.012 (+-2.1 cm). So a hem
predicted from height alone is good to about +-2 cm, the length step between UNIQLO sizes (S 69 -> M 72 -> L 75 cm on
the Crew Neck T). Size-to-size differences come from the chart and carry no such error. Pose landmarks (the shoulder
line in the shopper's own photo) can replace the stature ratio for the torso; not yet measured against a truth.

## Image stage (FASHN VTON v1.5 Space)

The Space takes a person photo, a garment photo and sampler settings: no mask, no shape. So any shape control has to go
through the garment photo (I2) or the result (I3).

**I1. Baseline.** *Pending (see the end of this section).*

**I2. Is the garment photo a size control?** *Pending.*

**I3. 2D shape lock.** A smooth vertical remap of the torso band moves the hem to the predicted row; the strip
below the hem (the top of the trousers) is stretched or compressed, nothing is invented (research/accuracy/
shapelock.py). Offline on FASHN's example photo (person2's own tee), moving the hem +-3 cm (one size step) reads as a
naturally shorter / longer tee, no seam, hands untouched. *Pending on real try-on results.*

## Decisions

| Hypothesis | Result | Decision |
|---|---|---|
| Photos measure the body better than height + weight | Lab yes; everyday photos +0.4 cm, clothing-sensitive | Not shipped (N3) |
| Better inputs, not a smarter model, are the bottleneck | Tape: +18 / +30 points right | Keep asking for chest / waist when borderline (already shipped) |
| The borderline label is honest | 90-93% coverage, <5% silent misses | Keep |
| Each size as a garment fixes sizing | Typed waist: 39% -> 1.7% size-ups | Shipped (S2) |
| The chart predicts where a size sits on a body | +-2 cm absolute, exact between sizes | Use for size-vs-size display; calibrate (N1) |

## Next steps, by value

- **N1. Calibrate against UNIQLO's model photos** (the design's key trick; no prior work found). Run
  `npm run model-sizes` from a home connection: it saves every model field UNIQLO's details API returns with
  `includeModelSize=true`, per item, to research/accuracy/data/model-sizes.json. Then: pose + mask on each model photo,
  stature from the caption, measure hem / sleeve / width with `geom.measure_top`, fit the three constants of G1 (side
  neck point, shoulder breadth, width factor) per fabric. Gate: hem predicted within 1.5 cm on held-out model photos.
- **N2. Show the size in the photo honestly.** Once I1-I3 run on the Space: hem lock for the size bought (when the
  move is within one size step) plus the comparison size, checked by `geom.measure_top` (the design's checker).
  Gate: the measured hem in the final photo within 1 cm of the target, no visible seam at 2x on 10 photos.
- **N3. Photo measurement, properly.** Only with: training data we may use commercially (or our own consented
  captures), MediaPipe's own segmentation instead of BodyM's masks, a clothing check (fitted clothes or a tight-fit
  prompt), an A-pose prompt and a whole-body-in-frame check. Gate: beats height + weight on everyday photos with real
  clothes by >= 1 cm chest and waist.
- **N4. Real fit outcomes.** The plugin's `report_fit` tallies (and returns, if UNIQLO's reviews can be read from a
  home connection: height, weight, size bought, "true to size") are the only ground truth for "the size that fits".
  Gate: S2's rule and the borderline label checked against >= 200 reports.
- **N5. A higher-resolution or size-aware engine.** FASHN API tryon-v1.6 (864x1296) for texture; for size, a
  mask-conditioned inpainting try-on would take the predicted outline directly (SiCo-style), which FASHN v1.5's Space
  can't.

## How to rerun

    # BodyM (CC BY-NC 4.0, s3://amazon-bodym, ~110 MB of masks): see research/accuracy/README.md
    python3 research/accuracy/bodym_features.py <bodym> feat0.npz 0      # and 1, 2, 3 cm of "clothing"
    python3 research/accuracy/bodym_models.py feat0.npz feat1.npz feat2.npz feat3.npz
    python3 research/accuracy/bodym_export.py <dir with feat*.npz> size_bodies.json
    node research/accuracy/size_eval.mts size_bodies.json web/public/catalog.json
    node research/accuracy/waist_rule.mts size_bodies.json
    python3 research/accuracy/space_queue.py jobs.txt                     # try-on passes on the Space
