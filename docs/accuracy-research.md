# Making FitRoom accurate: research log, 2026-12-01

Status: all four stages tested; shipped: the sizing fix from S2, a photo tip from I1, the hem lock with a side-by-side
size comparison (I3, N2) and the sleeve lock (G3), on for shoppers with the geometry calibrated against UNIQLO's own
model photos (G2, G3).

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
4. **Garment geometry, calibrated on UNIQLO's own model photos.** UNIQLO prints "Height:6'/183cm Size:L" inside its
   catalogue photos, on the image CDN this session can reach, so the design's key trick ran here: 104 captioned photos
   (OCR, 10/10 spot-checked), 40 standing models for the scale, 24 tops with a visible, untucked hem. From pose
   landmarks and the stated height, a size's hem is predicted with a leave-one-out error of 2.8 cm (MAE), about one
   length step; the uncalibrated anthropometric guess put hems 4.6 cm too low. Size-to-size differences come straight
   from the chart and are exact. Width and sleeve ends can't be calibrated from catalogue poses (hands in pockets,
   three-quarter turns), and most trousers are shot resting on the shoe.
5. **The try-on copies the length of what you're wearing.** Same product, same photo, only the shopper's own tee
   edited 6 cm shorter or longer: the product's hem moved 5.7 cm over those 12 cm. Trousers copied his rolled cuffs
   as an invented turn-up. A longer product photo barely moves it (0.18). A 2D hem lock on the result (move the hem to
   where the chart puts each size, stretching only the strip below) lands within 0.5-1.3 cm and looks natural: every
   size from one GPU pass. With trousers as well (I4), the trousers pass redrew the top's hem 3.4 cm higher inside its
   crop and the lock moved the wrong row; the trousers pass now keeps the top, and the lock lands within 0.1 cm.
6. **Novelty.** Calibrating garments against "model is 185 cm, wearing M" captions: no prior work found (now done
   here, G2). Locking a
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

**G2. Calibration against UNIQLO's model photos (N1, done for hems).** Every colourway's catalogue photo
(colors[].image, 236 downloaded) was read with Tesseract for the printed caption: 104 have a height and a size
(33 items; heights 178-187 cm, sizes M, L, 30-31 inch; 10/10 checked by eye). MediaPipe pose on each
(research/accuracy/calibrate_models.py):

- *Scale from landmarks.* On 40 full-length, standing (not seated or striding) models, with the stated height plus
  3 cm of shoe: shoulder-midpoint to hip-midpoint = 0.304 x stature (IQR 0.297-0.309), shoulder landmarks at 0.808 x
  stature. So a cropped photo (every tops shot ends at the thigh, as do the app's crops) can be scaled from its
  landmarks and the stated height.
- *Where a top's length starts.* 44 tops had a measurable hem; 20 were styling, not fit (7 tucked behind a belt, 13
  with hands in front of the hem) and were excluded by rule. On the other 24 (14 tees, 10 sweaters), the chart's body
  length starts 0.062 x stature above the shoulder landmarks (tees 0.064, sweaters 0.070 before exclusions);
  leave-one-out hem error mean -0.4 cm, SD 3.9, MAE 2.8 cm. The anthropometric guess of G1 (side neck point at
  0.845 x stature, i.e. 0.037 above the landmarks) predicted hems 4.6 cm too low for these models: tops hang higher
  than a straight drop from the neck, as body length is measured over the back and the fabric rides over chest and
  shoulder blades.
- *Not calibratable from these photos.* Visible chest width / half the garment chest: median 0.68 but IQR
  0.51-0.80 (three-quarter turns, arms across the body); short-sleeve ends: IQR -4.9 to +11.5 cm. Trousers: 23 of 28
  whose chart length reaches the shoe are shot resting on it; the 5 with a visible hem are off by +0.7 cm on average
  (SD 4.6), too few to fit the leg.
- The try-on of I1 re-scored with the calibrated predictor: the black tee on person2's photo is an S length within
  0.3 cm; with his own tee edited 6 cm shorter it reads XS/S, 6 cm longer an M. The same product swings by a size with
  what the shopper wore.

**G3. Short sleeves, calibrated the same way (2026-12-02).** The first pass over every photo found sleeve ends too
scattered to use (G2). Restricted to the pose where a sleeve can be read (facing the camera: shoulder landmarks at
least 0.55 torso lengths apart; upper arm within 30 degrees of straight down) and measured as the last garment pixel
along shoulder -> elbow (median of three parallel lines), 31 arms on 18 of the 30 captioned tee photos give: a sleeve
of length L from the centre back ends L - 0.129 x stature below the shoulder landmark (kappa 0.127-0.130 under every
filter tried); typical error 1.7 cm (median absolute), 2.6 cm on average with a few bad readings (a hand in a pocket
pushing the elbow out, the mask stopping early); 18/31 within 2 cm. Items differ by a few cm (SUPIMA -3.0, DRY-EX
+2.6), so, as with the hem, the absolute end is good to about a size step (1-2 cm between sizes) and the differences
between sizes are exact. On the try-on of I1 the drawn sleeves end 21 cm below the shoulder: between XS (20) and S (22),
consistent with its hem (an S). (research/accuracy/calibrate_sleeves.py)

**W1. How wide a size looks from the front (2026-12-04, the width lock).** The try-on draws a top as it fits the
shopper (it knows no size), so a size up looked no roomier: `npm run eval`'s "size up looks roomier" read 0.
- *Physics.* 3D-scan air-gap studies (Psikuta et al. 2018; Xu et al. 2009) find the fabric resting on the chest and the
  shoulder blades, with the slack at the sides. From the front, a top is the body's width plus a share KAPPA_W of half
  its slack (garment round - body round - 2 pi x 0.5 cm). The bounds are 2/pi (slack evenly all round, a cylinder) and
  1 (all of it at the sides). Below the chest it hangs straight, narrowed by its taper (slim 8, regular 4, relaxed 0 cm
  round), unless the body there is wider: then it is that part's width plus its share of the slack there. It is never
  wider than the garment laid flat.
- *Body widths.* ANSUR II men: depth from circumference (SD 1.0-1.1 cm); a section's front width is a stadium's,
  (c - pi d) / 2 + d. That is ~9 cm more than ANSUR's caliper chest breadth at the chest, because a garment covers the
  back muscles under the arms.
- *Data.* UNIQLO's API gives each catalogue photo's model height and the product size they wear
  (`images.main[colour].model`). **Its size codes are Japan's, one step off the US names.** US SMA005 is "L", but a
  photo whose data says SMA005 prints "Size:M", and Japan's chart for SMA005 equals the US chart's M. Verified on 16 of
  16 captions read by eye; Japan's charts map the codes (research/accuracy/width/jp_charts.mts). From 157 photos of 22
  tops: the person mask's edge at rows down the torso, where an arm doesn't cover it. That left 125 measurable photos
  and 47 with three or more side readings and a garment chest (measure.py).
- *Fit (fit_kappa.py).* With the body from ANSUR II for the model's height + 3 cm at BMI 22.5, KAPPA_W = 0.90 (95%
  0.77-1.21; BMI 21.5-23.5 moves it by 0.01). That is inside the physical bounds. Per-side error 2.7 cm (SD 3.5) is
  more than a size step (1.3-1.8 cm a side).
- *Identifiability.* With the body's width free as well, the fit runs to the edge of the grid (0.30). Across items,
  styling, the cut and the models' bodies vary with the size, and the data can't separate them. So the value rests on
  the physics plus the anchored body width, and only same-person, several-size photos would settle it. The
  Size-Variable VTON dataset (Yamashita et al. 2024, arXiv 2412.06201: 26 people, 14 garments, sizes paired in the same
  pose) has no public download (contact the authors). SIZER (Tiwari et al., ECCV 2020: 3D scans of 100 people in
  several sizes) needs a licence request.
- *Design decision.* Only the size-to-size difference reaches the photo. The try-on is taken to show the chart size,
  and each other size moves each side by half the model's difference between the two widths on the shopper's body, row
  by row. At KAPPA_W 0.9 that is 1.8 cm out a side from M to L for the Crew Neck T, and 1.3-1.4 cm in for S. The 2.7 cm
  absolute error never shows. The assumption that the drawn width is the chart size's is itself untested; testing it
  needs the same person photographed in a known size.
- *Image (tryon/widthLock.ts).* A side moves only where background shows between it and the arm (at least 1.5 cm).
  Rows are rejected when they:
  - meet a crease or shadow in the garment's own hue (new in the try-on);
  - meet skin within 7 cm of the arm's line, hand included (a skin-coloured wall there reads as arm: fewer rows, never
    wrong ones);
  - read a side more than 0.8 cm off its neighbours, or flatter than 45 degrees (a tucked top's edge at the
    waistband);
  - belong to runs shorter than 2 cm.
- *Image, the remap.* Per row, the garment from the centre line to its side is stretched or squeezed, and the
  background strip to the arm takes up the difference: by at most half its width going in, and keeping 0.3 cm of it
  going out. The arms, hands and everything else stay pixel for pixel. Each row stays within its own gap: a review
  found that a row where the side was hidden inside a run (the arm brushing the body) took its gap end from its
  neighbours, so the remap ran over what closed it. Now a hidden row has no room, and the moves around it are eroded
  over the smoothing window so their average can't exceed any row's room. A move the gaps can't take (under 0.3 cm, or
  under half of it, would show) is `no room`: the caption never claims a width that barely moved.
- *Order.* Sleeves, then sides, then the hem across the widened garment. The rows stop at the hem as read on the
  top-only photo; below it lie the trousers.
- *What it looked like.* Catalogue photos with a synthetic "before" (the garment repainted grey), at 2-4 sizes each:
  - Three open-arm or arm-raised photos: sides move by 1.3-1.9 cm a size, smoothly, with no visible seam.
  - A sweater with the sleeves against the body: a few rows (slivers); stretched, these made white wedges until the
    50% stretch cap and the 1.5 cm minimum.
  - The e2e fixture (seated, tucked, arms over the sides): nothing it can see, so as drawn (`hidden`).
  - The first version (absolute targets, an edge read per row) streaked badly. The second took the cuffs beside the
    hem for sides, until the arm line ran on over the hand.
- *Numbers.* `npm run eval` on a drawn standing photo (web/src/eval/widthScene.ts): chest 3.2 cm wider at L than M
  (chart / pi: 2.5 cm; ratio 1.27). Sides land within 0.22 cm of the plan; no pixel changes off the tee and the wall
  beside it. The fixture's "size up looks roomier" stays 0: no side can be seen in it.

## Image stage (FASHN VTON v1.5 Space)

The Space takes a person photo, a garment photo and sampler settings: no mask, no shape. So any shape control has to go
through the garment photo (I2) or the result (I3). Runs (2026-12-01): FASHN's Space had its queue full (30) for hours,
so they went to a byte-identical copy (`hmajid2301/fashn-vton-1.5`: same app.py, same model; 30 steps, seed 42,
segmentation-free, as the app) with the owner's Hugging Face token. Person: FASHN's demo photo person2 (full length, a
blue tee and rolled khakis; height unknown, 178 cm assumed, so absolute cm are approximate and differences are what
count). Garment: Crew Neck T black (garment-only shot) and Ultra Stretch Pants black. 8 passes. Measured with
`geom.measure_top` (garment = pixels the try-on changed, in the result's own garment colour on the torso).

**I1. Baseline: what sets the length the model draws?** The black tee's hem landed 79.0 cm above the floor, between
the chart's S and M for 178 cm (2.4 / -0.6 cm off), chest width 45.8 cm, sleeves ~20.5 cm from the shoulder point.
The same for every size by construction (same inputs, fixed seed). The causal test: the same tee on the same photo
with only his own tee edited 6 cm shorter or longer (shapelock.py on the input):

| His own tee's hem | Try-on hem | Width |
|---|---|---|
| 86.3 cm (6 cm shorter) | 82.3 cm | 45.1 cm |
| 80.3 cm (as photographed) | 79.0 cm | 45.8 cm |
| 74.3 cm (6 cm longer) | 76.6 cm | 44.9 cm |

**Shape leakage:** the try-on follows the length of what the shopper is wearing at about half strength (12 cm of their
own tee -> 5.7 cm of the product's). Trousers leak harder: over khakis rolled to ~12 cm above the floor, the navy Ultra
Stretch Pants stopped at ~22 cm and the model invented a plaid turn-up down to exactly where his roll ended. The chart
puts a size S leg (inseam 71) on him at ~10 cm, just over the shoe. So today's photo partly shows the shopper's own
clothes' length, never the product's size.

**I2. Is the garment photo a size control? No.** The tee photo with its body stretched 30% below the armpits (an
~11 cm longer garment) gave a 2.0 cm longer hem (gain 0.18, a third of the leakage's) and side effects: 4 cm narrower,
2 cm shorter sleeves (the model scales the garment to the shoulders). The tee at 75% of its frame changed nothing
beyond noise (hem +1.0 cm, width -1.1 cm): absolute scale is ignored, and the app crops the garment photo anyway.

**I3. 2D shape lock: works for the hem.** A smooth vertical remap of the torso band moves the hem to the chart's row
for a size; the strip below (the top of the trousers) is stretched or compressed, nothing is invented
(research/accuracy/shapelock.py). On the real try-on, locked to S / M / L (moves of -2.4, +0.6, +3.6 cm), the
re-measured hem landed 1.3 / 0.7 / 0.5 cm from target, about the checker's own noise, and by eye the three read as
naturally shorter and longer tees with no seam and the hands untouched. One pass, every size: the comparison size
costs no GPU. Sleeves: the same remap along the upper arm (shapelock.lock_sleeve) moved the tee's sleeve ends +4.2 /
+4.5 cm for the chart's S -> L +4 cm, and -1.9 / -2.5 for XS's -2; the hem lock under-reads shortening on a dark tee by
up to 1.4 cm only because the darkened strip under a hem passes the colour test (0.3 cm at a tighter tolerance). A
second garment: the navy Milano Ribbed Sweater came out at an L length on a body whose chart size is S (5.3 cm
longer than an S, by the calibrated predictor of G2); locked to S / M / L it lands within 0.12 / 0.44 / 0.03 cm, the
rib hem band intact. Not covered: sleeve length (same remap along the arm, not built), chest width (a horizontal remap would
squeeze arms hanging next to the body), and trousers (an invented turn-up can't be remapped away).

**I4. Two garments: does the trousers pass leave the top's hem alone? Not in the app's framing (2026-12-02).** The
case the first review left open: a top, then trousers in a contrasting colour, on the Space (FASHN's example person,
who wears a pale blue tee and khaki trousers; black Crew Neck T, then beige Ultra Stretch Pants; the copy
hmajid2301/fashn-vton-1.5, 30 steps, seed 42; four passes). Hems read independently of the app by hue
(research/accuracy/hue_hem.py: the first row that turns warm, central columns), on a 640 px wide grid, 0.228 cm a row.
- *Whole photos* (the trousers pass given the saved whole-photo tee result): the tee's hem stayed where it was
  (0 cm), and the lock landed every size within 0.2-0.4 cm.
- *The app's own passes* (each pass sees a 2:3 crop, the trousers pass from the chest down): the trousers pass redrew
  the boundary and put the trousers 3.4 cm up over the tee's hem (row 518 -> 503). The shipped lock then read the
  finished photo at row 515: the shadow the tee casts on the light trousers is within the colour tolerance of the tee.
  `pickHem` took that reading, so every size was moved from a row 2.7 cm below the real hem, under a caption saying
  "hem at size S". **Defect, two-garment looks.**
- *On the way, in the single-garment lock too:* this tee is lit from one side (62 at the lit edge, 21 at the other,
  median 40). One colour +-40 for the whole garment left its lit 4.6 cm out of the band (columns 239-388 for a tee
  that spans 225-389), and that strip stayed at the old height when the hem moved: a step in the hem at every size.
  **Defect, live.** The app's own re-measurement did not show it (it compares with the shopper's photo, and rows where
  that photo's shadow matches the tee read as unchanged), which is why the check is now the independent one.
- *Fixes, checked on the same photos.* (a) The band's ends follow the fabric pixel to pixel (a step under 24 in RGB,
  at most 12 of it hue): band 225-389, XS-XL within 0.1 cm of target. (b) The trousers pass of a front photo keeps the
  top: wherever the photo wearing the top shows the top (above its hem, across its width, out to the dark strip beside
  each arm, never skin), that photo stays (web/src/tryon/keepTop.ts). Compositing the Space's saved trousers output
  again without it reproduces the real run pixel for pixel; with it, the finished hem is the top pass's (518) and XS-XL
  land within 0.1 cm, hands untouched (largest difference 3 levels, the JPEG). (c) The hem is read only on the photo
  wearing the top; `sameHem` checks the finished photo still has that hem (the garment's pixels in the 3 cm above it,
  at most 10% changed) and otherwise the photo stays as drawn: the finished photo from the run before (b) is skipped at every size. Through the
  app's own UI with a stand-in Space returning the saved outputs: two passes, "hem and sleeves at size S", S and L
  within 0.3 cm.
- *Correction:* the "27 cm into the trousers" quoted for the dark-trousers pair was the Python tool's reading; the
  shipped code read 7.9 cm low. Either way the top-only reading stood.
- *Independent review of the fix (the same evening), five findings, all acted on.* (1) Black or navy trousers in the
  shopper's photo under a black tee, their own top 3 cm longer than the tee as drawn: the model paints trousers in the
  gap, those count as "changed in the tee's colour", the hem read 3 cm low, and the kept area left a 2.8 cm band of the
  old trousers under the tee (reproduced in Chromium). The reading over such trousers was never the new hem (it is
  where their own top ended), so no hem is read when more than half of the 0.5-3 cm under it is the garment's colour
  and hue: those looks stay as drawn, single-garment ones too. (2) A hem that isn't level (tilted 4 cm, or a
  shirt-tail) read as redrawn, because the strip above its median row took in the new trousers beside it: only the
  garment's own pixels count now. (3) A top drawn *longer* by the trousers pass went unnoticed: a new strip in the
  garment's colour under the hem now reads as redrawn, unless the colour goes on 8-11 cm below (trousers in the top's
  colour). (4) The kept area was worked out even when the base no longer had the photo's framing: now nothing is kept
  then. (5) Long sleeves against the body were cut across at the hem's height: such columns are left to the pass. Each
  scenario run through dressPass, compositePass and lockTopHem in Chromium on drawn photos: no band of old trousers and
  "no hem" for (1), a move for the tilted hem and the shirt-tail, "redrawn" for the top drawn 3 cm longer and for
  trousers drawn 3.4 cm up without the kept top. Every saved real result (five single-garment photos, the three
  two-pass pairs) reads and locks as before the review's fixes.
- *Not covered:* one photo and one outfit; a light top over dark trousers; a real sweater or patterned top; the hands,
  which the trousers pass still redraws when the trousers are skin-coloured (beige turns skin keeping off); the live
  URL. Dark tops on photos with dark trousers now get no hem lock at all: reading that hem needs another cue than
  colour.

What this means for the product: lock the top's hem to the chart (removes the leakage and makes sizes differ by their
real 2-3 cm), and ask for full-length trousers with cuffs down in the photo (shipped as a photo tip). The absolute hem
still carries the +-2 cm of G1 and an uncalibrated constant, which N1 (or the owner's own photos, N2) pins down.

## Decisions

| Hypothesis | Result | Decision |
|---|---|---|
| Photos measure the body better than height + weight | Lab yes; everyday photos +0.4 cm, clothing-sensitive | Not shipped (N3) |
| Better inputs, not a smarter model, are the bottleneck | Tape: +18 / +30 points right | Keep asking for chest / waist when borderline (already shipped) |
| The borderline label is honest | 90-93% coverage, <5% silent misses | Keep |
| Each size as a garment fixes sizing | Typed waist: 39% -> 1.7% size-ups | Shipped (S2) |
| The chart predicts where a size sits on a body | Calibrated on 24 UNIQLO model photos: hem MAE 2.8 cm; exact between sizes | Use for the hem lock (N2) |
| The try-on shows the product's length | No: it follows the shopper's own clothes at 0.48 (trousers: copies turn-ups) | Photo tip shipped; hem lock (N2) |
| The garment photo can steer size | Weak (0.18) with side effects | Rejected |
| A 2D hem lock can show each size from one pass | Residual 0.5-1.3 cm (tee), 0.1-0.4 cm (sweater), no visible seam | On for shoppers (N2) |
| Short sleeves can be calibrated and locked like the hem | 31 arms: typical error 1.7 cm; lock within 0.8 cm of target XS-XL | On for shoppers (G3, N2) |
| A size up can be shown wider from the same pass | Physics + 47 UNIQLO photos: KAPPA_W 0.90 (0.77-1.21); absolute 2.7 cm a side, so only size-to-size moves; drawn photo: sides within 0.22 cm of plan, chest ratio 1.27 | Width lock on for shoppers where sides can be seen (W1) |
| An open model on our GPU draws knit and denim at a higher resolution | Klein 4B: yes (rib 3x the detail on its grid, fine rib 6x, jeans 5x, waffle 1.2-1.4x) but changes neckline and colour; FASHN at 864x1296: body and fit change; Qwen 20B: not run (memory) | Keep FASHN v1.5; klein gated (N14) |

## Next steps, by value

- **N1. Calibrate against UNIQLO's model photos.** Done for the hem from the captions printed in the photos (G2):
  MAE 2.8 cm, short of the 1.5 cm gate. To tighten it: more photos (UNIQLO's other angles per item, `images.sub`;
  `npm run model-sizes` from a home connection lists them and may carry the captions as data), front-on poses only,
  and per-fit constants (relaxed / oversized cuts hang differently). Width and sleeves need front-on, arms-down photos
  (the owner's own, N2).
- **N6. Ground truth for width (W1).** The width lock's KAPPA_W rests on the physics and an anchored body width; the
  catalogue photos can't pin it alone, and "the try-on draws the chart size's width" is untested. Either: the owner in
  one tee in two sizes, same pose (a real size-to-size difference, and the drawn width against a known size); the
  Size-Variable VTON dataset (email the authors); or SIZER (licence). Then a standing eval fixture with visible sides
  (one Space pass) so "size up looks roomier" is measured on a real try-on, not only the drawn photo.
  *Standing fixture added (2026-12-05):* web/e2e/fixtures/person-standing.png (a generated person, FLUX.1-schnell, grey
  backdrop, white tee untucked over beige chinos, arms hanging) and space-result-standing.jpg (the app's own top pass,
  standing_pass.mjs: black Crew Neck T, 30 s, crop 513x769, flat-lay garment shot). In verify (all three devices) and
  `npm run eval`: at 178 cm / 72 kg the hem moves 1.6 cm (M) and 4.6 cm (L), both sleeves too, but the width lock
  reads `hidden` at both sizes, so "size up looks roomier" is 0.14 (the chest band shifts with the hem), not the drawn
  photo's 1.27. Why: the arms hang a finger from the body; background shows beside the tee only on the shopper's left
  at the waist (19 rows, 3.3 cm, gap ~1.7 cm; MIN_ROWS_CM is 4), and on the right the model drew the forearm next to
  the tee darker, which ends every gap (`shadowOf` / garment shade). Also seen on it: the model added a thin necklace
  at the collar, and at the sleeves' new length the sleeve lock left a lighter grey band along each sleeve's outer
  edge (6-12 px, visible on a phone). Next: a photo with the arms ~10 cm from the body (one more pass), or let one
  readable side carry the width (with its own gate). The sleeve band was fixed the same day (sleeveLock.ts): the
  band's fade began inside the sleeve, 30% of the way out, and the left sleeve's edge (lit, luma 26 to 69 across it)
  was read 8 px (1.4 cm) short where it left the top's one colour; now the fade starts past the edge and the edge is
  followed down the fabric. Measured across the lengthened sleeve at M: luma ramped 61 -> 199 over the sleeve's outer
  12 px (left) and 43 -> 157 over 6 px (right); now it stays 61-67 / 43-55 out to the edge as drawn, then the 2-3 px
  rim.
- **N2. Show the size in the photo honestly.** *On for shoppers (2026-12-01).* web/src/tryon/hemLock.ts (scale from the
  shoulder-to-hip landmarks and the stated height, the calibrated hem, the checker with the calibration's exclusions
  as fail-safes: tucked, hands in front, no hem, a move over 8 cm; the remap) and hemShown.ts (front photos with a top:
  the hem read on the photo wearing only the top, moved on the finished photo to the length of the size the shopper
  would buy, hand-picked or recommended; cached per photo, length and height, warmed before a new photo appears, so a
  size change re-locks in ~0.2 s with no GPU). Frame, lightbox, Download and Download all show the locked photo, with
  "hem at size S" in the caption; the size note under the photos says the hem follows the size and width and sleeves
  don't. Checked in Chromium through the app's own UI with the real pose model and the saved Space result (desktop and
  iPhone 13: caption, size change, lightbox, downloads, no overflow); in Chromium it agrees with the Python within
  0.4 cm when both read the photo's landmarks. Landmarks read on a bulky sweater sit ~2 cm differently from the
  photo's own, so it reads the photo's (the same for every size). `hemlock` analytics events count moved / skipped and
  why. Not done before turning it on (the owner's call): the check on the owner's own photos with a tee of known
  length (eval.html still shows S / M / L per top for that), and the live URL on a phone. *Comparison size side by side
  (2026-12-02):* the top's size panel shows the same photo twice, cropped from under the chin to mid-thigh, with the
  hem at the size on screen and at the fit card's other size ("Size S · yours" / "Size M · 3 cm longer"), both from
  the one pass; hidden when either hem was left as drawn or the two sizes are the same length. Checked in Chromium
  (desktop and iPhone 13): captions in cm and inches, a hand-picked size, same-length sizes named correctly, no
  overflow. *Independent review before merge (2026-12-02):* safe to merge; four small findings fixed: with top +
  bottoms the hem is now read on the finished photo too (`pickHem`; on a real two-pass result, black tee then dark
  trousers, the finished reading ran 27 cm down into the trousers and the top-only reading stood; the contrasting-
  trousers case was not run: the day's GPU allowance was used up; *run the same evening, I4: `pickHem` was wrong for
  it and is replaced, and the trousers pass now keeps the top*); comparison tiles can't stay blank after many size
  changes; no comparison for sizes under 1 cm apart ("0 in longer"); a photo replaced as the last pass finishes shows
  nothing made from the old one. *Sleeve lock (2026-12-02):* web/src/tryon/sleeveLock.ts moves a tee's sleeve ends to
  the chart's place for the size (G3), with the hem: only in the calibrated pose, short sleeves only, both sleeves or
  neither, moves up to 6 cm and not past the elbow, the two readings within 3 cm of each other. A first version ended
  the sleeve at any 2 cm gap and read 8 cm for a 21 cm sleeve in shadow (the change detection has holes there); the
  last-garment-pixel rule of the research code reads 21.0 / 21.5 cm (Python: 20.9 / 21.4). The band covers the whole
  sleeve (past its outer edge, 9 cm towards the body), so its edge moves as one. On the saved try-on, XS to XL all
  land within 0.8 cm of target in ~0.1 s, with no visible seam at 2x; the sweater's long sleeves are left alone. In
  the comparison both photos have sleeves at their sizes, or both show the hem alone (a 3XL whose sleeves would pass
  the elbow). *Second review and a defect found on the way (2026-12-02):* (1) the hem's remap started above the sleeve
  ends, so a hem move dragged the sleeves' inner edges 1-2 cm and slanted them where the arms hang against the body
  (synthetic case: inner edge 2-4 px off, outer on target); sleeves are now set first and the hem's remap starts under
  them: every point on target, and on the real photo XS-XL within 0.3 cm (was 0.8). (2) Looking at the hands at 2x: the
  hem lock **already live** moved them. Its band took its columns from every garment-coloured pixel in reach; a few
  stray ones beside the arms widened it from the tee's 221-389 px to 176-423 px, over both wrists, so hands beside the
  hem stretched when the hem went up and squashed when it went down. Now the band is the garment's own run through
  the centre, fades over 1% of the width, and stops 3.5 cm from each wrist; the hands are pixel-identical at every
  size. Not checked: a real photo with arms close to the body or a patterned top (the remap stretches a strip of the
  top's side with the sleeve), and the live URL.
- **N3. Photo measurement, properly.** Only with: training data we may use commercially (or our own consented
  captures), MediaPipe's own segmentation instead of BodyM's masks, a clothing check (fitted clothes or a tight-fit
  prompt), an A-pose prompt and a whole-body-in-frame check. Gate: beats height + weight on everyday photos with real
  clothes by >= 1 cm chest and waist.
- **N4. Real fit outcomes.** The plugin's `report_fit` tallies (and returns, if UNIQLO's reviews can be read from a
  home connection: height, weight, size bought, "true to size") are the only ground truth for "the size that fits".
  Gate: S2's rule and the borderline label checked against >= 200 reports.
- **N5. A higher-resolution or size-aware engine.** FASHN API tryon-v1.6 (864x1296) for texture (open models on our
  own GPU: N14); for size, a mask-conditioned inpainting try-on would take the predicted outline directly
  (SiCo-style), which FASHN v1.5's Space can't.

- **N7. Say what the pose hides before the try-on (2026-12-06, shipped).** The locks' skips (`hidden`, `hands`,
  `turned`, a seated photo) were only known after the GPU pass. web/src/photos/poseCheck.ts reads the same conditions
  from the photo's landmarks when it is added and shows up to two tips under it. The sides: per row from under the arms
  to the hips, the gap is the arm line's distance from the body's centre, less half the body's breadth there (the
  width lock's ANSUR breadths from the shopper's chest, waist and hips) and 4.5 cm of arm; a side is open where that
  is >= 4 cm, and the tip shows under 6 cm of open side. On the standing fixture the estimate reads 2.0-2.8 cm at the
  waist where the photo shows ~1.7 cm (the tee's own slack is the difference), so `arms`, as the width lock's
  `hidden` on its try-on; the seated one reads `seated`. Calibrated on those two photos only: UNIQLO's catalogue
  photos, which would give open-arm cases, can't be reached from a cloud session. Not checked: a real photo with the
  arms out (it must give no tip; unit-tested by swinging the fixture's arms out 3-10 cm), whether shoppers retake.
  *Rejected on the way:* letting the one readable side of the standing try-on carry the width (N6): it is 3.3 cm of
  one side with a 1.7 cm gap; moved, it would be a bump at the waist under a caption claiming the size's width.
- **N8. Does masking the clothes stop the length leak? No (2026-12-06, on our own server, not the Space).** I1's leak
  (0.48) was measured with `segmentation_free` on, the app's setting. research/accuracy/leak_inputs.py makes the
  standing fixture with its own tee 6 cm shorter and longer; the black Crew Neck T's garment-only photo, whole photo,
  seed 42, on tryon-server (A10G; same model and weights as the Space, another GPU, so the numbers are that server's).
  Product hem with the own tee short / long: as the app runs it rows 503 / 537 of 640 (+7.7 cm over 12 cm, **leak
  0.64**); clothes masked first (`segmentation_free` off) 482 / 520 (+8.6 cm, **leak 0.72**). With the drawn stand-in
  tee: 0.62 / 0.72. Gate was < 0.1: masking is not a fix and the app's setting stays. The agnostic mask evidently
  follows the old garment's outline, so the outline still gets through.
- **N9. Steering through the leak (2026-12-06, same server; research/accuracy/steer_inputs.py, 10 passes).** If the
  own clothes set the length, an edit of them before the pass could set it on purpose. What the passes showed:
  - *Trousers do not leak here.* Dark full-length trousers (drawn flat-lay stand-in) over the fixture's chinos as
    photographed, ended 15 cm higher (bare ankles) and as shorts (47 cm higher): the same hem row in all three, to
    the pixel. I1's short trousers with a turn-up came from rolled cuffs in the photo (the roll is copied), not from
    length as such; nothing to steer, and the photo tip (cuffs down) stays the fix.
  - *Tops leak, and a realistic edit steers them*: N8's inputs are the own tee stretched (shapelock.lock_hem), and the
    product hem followed at 0.64.
  - *A crude edit does not.* Own tee ended 12.5 cm higher (trousers drawn over it): product hem 5.6 cm higher (0.45).
    A flat white block painted back down to the old hem recovered 3.5 cm of that in one run and 0.3 cm in another
    whose only difference was the garment JPEG re-saved at quality 95 (the short-tee result itself moved 3 cm between
    those two runs); painted 7 cm further, the hem did not follow and **the block stayed in the photo** under the tee.
  - Decision: not shipped. Where a stretch is possible the hem lock already does it after the pass, exactly and for
    every size from one pass; where it is not (a tucked tee: untucking is inpainting, not a stretch) only a crude
    edit is available, and that is unreliable and can leave an artefact. A real fix for tucked tops needs an
    inpainting model before the pass (another GPU model; not free in the browser).
  - Also seen: near-identical inputs can move a hem by 3 cm (above), and trousers recoloured from beige to grey moved
    the tee's hem 2 cm. The hem lock reads the hem after the pass, so it absorbs both.
- **N10. Contrast priming for a dark top over dark trousers (2026-12-06, same server; built the same day: N12).** The hem
  lock reads no hem when the shopper's trousers are the top's colour (`no hem`). Fixture with the trousers made
  black, and the same with those trousers lifted to grey before the pass: the tee is drawn the same (mean difference
  1.7 of 255 inside it) and over grey its hem is plain to read. So a top pass on a primed photo, composited over the
  original trousers, would give those looks a readable hem. To build: find the trousers by colour below the hips
  (landmarks), prime only when they match the new top, read the hem on the primed result, keep the original pixels
  below it. Gate before shipping: on 3 real photos (dark trousers, dark top) the hem read on the primed result within
  1 cm of a hand reading, and no seam at the hem. One generated person with recoloured trousers is not enough.
- **N11. The app's own two passes on our server, in a browser (2026-12-06).** `VITE_TRYON_URL=<server> node
  web/e2e/verify.mjs --server --devices desktop` (Chromium 1440 px; fonts and drawn product photos from the fixtures,
  only the server let through): both fixtures pass every step, ~45 s for the two passes, 2.5 s when the server has
  the result on disk. Standing: caption "hem and width at size M" (the mocked Space result gives "hem and sleeves":
  this drawing's sleeves were not read, and its sides were). Same top pass as the standing fixture's Space result
  (standing_pass.mjs, same 513x769 crop): the same person and framing, a differently drawn tee (no necklace, hem
  0.5 cm lower, 2-3 cm wider at the waist), so seed 42 does not give the Space's pixels on another GPU; same quality
  by eye. Not checked: phones through the server, real UNIQLO product photos in the browser run (their host refuses
  cloud sessions; the leak test used one from disk).
- **N12. A panel on our server; the garment grown along the fabric; priming built (2026-12-06).** Panels of 8 people
  (the standing fixture, 7 FASHN example people) x black / white / red tees (navy over navy trousers once), on our
  server, read by the shipped locks at every size (research/accuracy/panel.mjs: one top pass; twopass.mjs: both passes
  as shoot.ts runs them, priming included). The tool is the app's code in a browser; the people are generated or
  examples, not shoppers, and the pixels are our server's, not the Space's (N11).
  - *One pass, 128 person x size*: set before -> after: hem 31 -> 39, sleeves 0 -> 20, sides 21 -> 17. The garment was its
    one colour +-40, and light from one side takes fabric out of it (a lit sleeve read at 12 cm of 22; half a red tee
    missing). Now `garmentParts` grows that mask along the fabric (`followFabric`, the garment's hue, or for a coloured
    top its colour mixed with white). Sides lost: a tucked red top (4 sizes; its tucked edge now ends the reading:
    safe), one S with no room left in the gap, and an M that is the chart size either way.
  - *Two passes*: black, red and white tees on the standing person and person2 lock at every size with the top kept.
    Tucked tops skip (as designed); white over white reads `no hem`; black dresses (person1, person4) are primed but
    still `no hem` (the dress above the hips is the tee's colour); navy over navy trousers, primed: hem, sleeves and
    sides at XS-XL, as the black-over-charcoal fixture (`dark`, within 0.1-0.3 cm of the same person in khaki).
  - Defects found and fixed: (1) keepTop stopped at a lighter hem band the model drew; the trousers pass removed it,
    the finished tee was 2.8 cm shorter and read `redrawn` -> keepTop takes the grown pixels too. (2) Where the
    shopper's own tee had a dark print that the new navy tee matched, those pixels were unchanged, the columns stopped
    there and the trousers pass bit a step out of the tee -> above the hem as read, the walk follows the fabric changed
    or not (below it only changed pixels: a dark doorway beside the tee otherwise ran on and its columns were dropped
    as a sleeve); person2-black went from `redrawn` to locked. (3) Denim shorts and bare legs were primed (the thigh
    strips' median mixed denim and skin), the legs lifted, and restorePrimed's skin rule kept them pale: pink-white legs
    and feet in the finished photo -> no priming when over 30% of the thigh strips are skin, skin is never lifted,
    and a lifted pixel the model left alone (within 24) is given back whatever it reads as.
  - N10's gate: met on the owner's photos (N13). Not covered: the Space's own
    pixels, phones, patterned or knit tops, light tops over light trousers.
- **N13. The owner's own photos, both passes on our server (2026-12-06).** Four real photos of one person (never in the
  repo; tried on only on our server): a dark sweatshirt over black trousers, an open puffer over a sweater and dark
  jeans with a shopping bag, a fitting-room mirror selfie (dark sweater, raw denim, phone in front of the chest), a
  tucked shirt with backpack straps. Black Crew Neck T + beige Ultra Stretch Pants, 178 cm / 65 kg (size S), the app's
  own two passes in a browser. Face, glasses, hair, hands, shoes, the bag, the straps and the background above the
  head and under the feet kept (0% changed there); the old jacket's and long sleeves' area is background the model
  drew, softer than the photo beside it.
  - *Found and fixed*: (1) priming missed the black trousers (5,5,10 is 72 from the catalog's #2f2d34, the rule said
    70) -> same hue, brightness aside (`sameDarkHue`). (2) A black tee over the shopper's own dark top changes few
    pixels: the hem read mid-torso or not at all, keepTop kept nothing, and the trousers pass drew the trousers 8-9 cm
    up over the tee on two photos -> the reading and keepTop take unchanged pixels of the garment's colour above the
    hem, the garment's colour leaves out skin and falls back to a matching dark torso, and keepTop's "tucked" is a
    hem more than 0.17 torso lengths above the hips (the tucked shirt: 0.21; two untucked tees the model drew short:
    0.10 and 0.14). (3) keepTop kept 1% of the height under the hem, the shopper's own waistband: a band of jeans
    with a straight edge under the tee -> below the hem it stops at the photo's own garment-coloured pixels. (4) The
    mirror photo's "hem" lay on the line where priming starts lifting (745 vs 748): the model may have ended the tee
    there because the grey began there -> a hem on an edge the photo itself has is not read (`ownEdge`).
  - *N10's gate*: three real photos of a dark top over dark trousers, read by hand on the primed pass: 534 vs 533-536,
    497 vs 497-502, 745 vs 747 px, all within 1 cm (N10 asks 1 cm); no seam left at the hem but a ~4 px grey line on one (the tee's
    soft edge drawn towards the lifted grey). Of the three, the lock moves one (sweatshirt, -1.8 cm at S, on the
    pass's landmarks; on the shopper's own landmarks it skips `hands`, as the pose tip warned); the others skip
    `too far` (the tee drawn ~9 cm short: the length leak) and `no hem` (the prime line). Every caption claimed
    nothing it didn't set.
  - *Not fixed*: the phone in the mirror photo is painted out (the hand holds nothing) and no tip says so; the model
    drew a necklace on a bare neck and left the sweater's flecks in the tee; the tucked shirt's belt is gone under the
    trousers pass; short tees over dark trousers stay short (I1).
- **N14. A higher-resolution open model on our own GPU (2026-12-06; roadmap M5, resolution).** FASHN v1.5 draws at
  576x864, below what rib, waffle and denim need (Image stage, "Texture"). The question: can an open model, with a
  licence that allows a paid product, public weights and room on a 24 GB card, replace it behind the same `/try_on`?
  tryon-server/server.py now takes `--model fashn|flux2-klein|qwen-edit` and `--size`, and answers `/stats` (seconds
  and GPU memory of the last pass), so the app runs any of them unchanged (`VITE_TRYON_URL`).
  - *Licences* (model cards and repos, 2026-12-06). Allowed: FASHN VTON v1.5 (Apache-2.0), FLUX.2 [klein] 4B
    (Apache-2.0, a general image editor that takes reference images), Qwen-Image-Edit-2511 (Apache-2.0, 20B, with
    lightx2v's Apache-2.0 Lightning LoRA). Unclear: Leffa (MIT code and weights, trained on non-commercial datasets,
    with CMU OpenPose and OOTDiffusion's parsers). Non-commercial, by their own licence or their base model's: CatVTON,
    IDM-VTON, OOTDiffusion, FitDiT, StableVITON, FastFit, catvton-flux and Any2AnyTryon (FLUX.1 dev), OmniTry (FLUX.1
    Kontext dev), FLUX.2 [klein] 9B, Voost. Paid try-ons are built (Paid try-ons in CLAUDE.md), so only the first three
    were run.
  - *Method* (research/accuracy/texture/): drawn flat-lays, no product or real person (stand_ins.py: a navy rib sweater
    at a 10 px and a 5 px period, an olive waffle tee at 20 px and 9 px cells, indigo baggy jeans with twill, slub,
    fading and seams), the standing fixture at its own 832x1248 and Lanczos-doubled (a larger prepared photo: doubling
    adds no detail, so its photo-scale scores fall while the model's grid holds), the app's own pass (texturePass.ts:
    landmarks, garment framing, dressPass, the composite) against the server, one pass each, seed 42. Scores are the
    eval's (metrics.ts): fine detail (mean |luma - 3x3 mean| where the try-on changed the photo) on the model's own
    output against the crop it was given, both 832 px wide, and on the finished photo at 576 px wide (what a phone
    shows); identity drift (mean change above the garment, flagged at 6); colour dE to the drawn fabric. AWS g5.xlarge
    (A10G, 22 GB usable), shared with another session's FASHN server (4.2-5.5 GB).

    | Standing fixture, 832x1248 | FASHN v1.5, 576x864 (shipped) | FASHN v1.5 at 864x1296 (untrained size) | FLUX.2 [klein] 4B, 832x1232 |
    |---|---|---|---|
    | Detail, model's grid: rib / fine rib / waffle / fine waffle / jeans | 1.97 / 1.29 / 2.91 / 5.01 / 0.79 | 2.64 / 1.10 / 2.13 / 4.71 / 0.73 | 6.38 / 7.48 / 4.15 / 5.86 / 4.29 |
    | Detail, finished photo at 576 wide, same order | 4.29 / 1.96 / 6.18 / 8.22 / 2.16 | 4.82 / 1.95 / 5.11 / 6.66 / 2.27 | 5.25 / 4.14 / 4.75 / 6.02 / 4.28 |
    | Identity drift (tops / jeans) | 0.26 / 0.37 | 0.27 / 0.35 | 0.43 / 0.70 |
    | Colour dE: rib / waffle / jeans | 10.1 / 0.5 / 12.8 | 10.3 / 7.4 / 22.1 | 7.1 / 5.5 / 8.7 |
    | Seconds a pass (server) | 21 | 64-71 (98 beside another job) | 10.3 |
    | GPU memory, peak allocated / reserved | 3.0 / 5.1 GB | 4.1 / 7.2 GB | 9.8 / 11.3 GB |

    The doubled photo reads the same on the model's grid (FASHN 1.79 / 1.12 / 2.67 / 4.37 / 0.74, klein 6.31 / 7.39 /
    4.11 / 5.81 / 5.71). The score counts contrast at the finest scale, not whether it is the right texture (FASHN's
    flat waffle grid scores high), so read it with the photos.
  - *By eye.* FASHN at 576x864: the coarse rib as fine lines, the fine rib gone, the waffle as a flat printed grid, the
    jeans smooth with no twill or fading. At 864x1296 (the network allows any multiple of 12; it was trained at
    576x864): a crisper coarse rib, but the garment drawn skin-tight over a sculpted chest and thinner arms (against
    "never slim or idealise"), a stray white mark on the waffle tee's chest in all 4 runs, the fine rib still gone, the
    jeans darker (dE 22) and still smooth, at 3x the time. Klein: the knit has relief (rib channels, waffle cells with
    depth) and the jeans have twill, fading, a fly and seams. But it edits rather than copies: the crew-neck sweater
    became a V-neck in all 4 runs, the fine rib a waffle-like grid, the navy a mid blue, the olive drifted; it tints
    the background bluish grey, which the composite takes in with the garment (a faint halo along the sleeves); the
    face and hands are redrawn (the composite keeps the shopper's own above the garment). Neither drew the baggy cut.
  - *Where the pixels go.* The app sends the part being dressed: on the fixture the top's crop is 513x769, and a
    front photo is prepared at 1536 px tall (photos/prepare.ts), so about 630x950. FASHN's 576x864 fills that about
    1:1; klein's 832x1232 is shrunk to 0.76x. Klein still wins at 576 wide on the rib (5.25 vs 4.29), the fine rib
    (4.14 vs 1.96) and the jeans (4.28 vs 2.16), but most of its extra pixels only reach a shopper with a larger
    prepared photo.
  - *Qwen-Image-Edit-2511: not run.* Its 4-bit weights alone are about 17 GB (transformer 11.6, text encoder 5.1, the
    sizes of a 4-bit copy on Hugging Face), before activations; the card had 16.5-18 GB free beside the other server,
    which grows by about 2 GB during its own passes (FASHN's peak reserved here: 5.1 GB), and moving the parts in turn
    to CPU memory needs about 12 GB of the 15 GB. Its text encoder reads the images, so its prompt can't be encoded
    once at start as klein's is. `--model qwen-edit` (with `--lora` for Lightning, 8 steps) is ready for a card of its
    own (an A10G alone, or 48 GB); at 20B it is about 5x klein's compute a step.
  - *Decision.* No candidate replaces FASHN v1.5 today: 864x1296 changes the body and the fit, and klein, the one that
    draws knit and denim (on its grid: rib 3x FASHN's detail, fine rib 6x, jeans 5x, waffle 1.2-1.4x; half the time,
    10 GB, Apache-2.0), changes the neckline and the colour, which the product promises ("garment type and colour
    right"). Klein is worth one more round, gated: colour dE within 2 of FASHN's after matching the drawn garment's
    colour to the product's (the app knows the catalog hex and the changed region); neckline and cut right by eye on
    real product photos of 6 catalog items (from a home connection; drawn stand-ins don't test copying a real
    product); identity drift under 1 on 3 real people (the owner's photos, N13); the hem, sleeve and width locks on
    its output; then a larger prepared front photo so its pixels arrive. If all pass, it runs on our own GPU only (`--model flux2-klein`), never on the free Space.
    The paid route is unchanged: FASHN's API tryon-v1.6 at 864x1296 (N5).
  - *Not covered*: real product photos (UNIQLO's host refuses cloud sessions), real people (one generated person), one
    seed, lace and patterned tops, phones, the Space (all on our server). The photo-scale scores of the FASHN 864x1296
    run came after a merge that changed the composite (main's compositor fixes): within 0.1 of the scores before it;
    the model's-grid scores read the raw output and are unaffected.
- **N15. The same four photos again, after M5 (2026-12-06, our server, the app in a browser).** Three of the four
  came out with large salmon patches on the beige trousers: the invented-skin recolour (toneGains, matchSkin) ran on
  the trousers pass, took the model's beige, drawn lighter than the catalog's #bbb08e and so outside its 50 of it, for
  skin, and pushed it towards the shopper's tone. Full-length trousers show no leg, so there is no invented skin to
  recolour -> the recolour runs only for shapes that show the legs (shorts, skirts, dresses: `revealsLegs`). With it
  the four photos show clean beige trousers; verify --server (three fixtures, real model) too. Also on the mirror
  photo: the trousers pass kept the tee in a stair-stepped band whose dark steps were the shopper's own waistband,
  put back by the primed pass's restore -> keepTop drops what the restore put back (`dropRestored`): fewer dark
  steps, the stair-step itself (keepTop's per-column edge on a dark-on-dark photo) is not fixed. Captions: all four
  say only "Front" (hem lock: `hands`, `too far`, `no hem`, `tucked`); the pose tips fired on three (hands at the
  hem; arms against the sides, twice), none on the mirror photo (phone in front).

- **N16. Setting the own top to one length before the top pass (2026-12-06, our server, the app's own top pass;
  research/accuracy/leak/preset_leak.mjs, 8 passes a run).** N8 showed the drawn hem follows a stretched own tee at 0.64,
  and N9 that a painted edit is unreliable; this is the stretch used on purpose: before the top pass the shopper's own
  top is moved to one row (tryon/presetHem.ts), whatever its length. The own hem is read where the centre columns
  stop matching the colour at mid-torso (ownTopKeep, built for bottoms-only passes, refused the fixture's white tee on
  a pale wall and read one variant 18 cm short). Four own lengths of the standing fixture (hips + 0.03 / 0.06 / 0.17 /
  0.28 torso: rows 671 / 680 / 715 / 749, 13 cm apart), the black Crew Neck T:
  - *As photographed*: drawn hem rows 681 / 696 / 722 / 733, **leak 0.65** (9.0 cm apart).
  - *Preset, first version* (target hips + 0.12 torso): 0.16. The hip landmarks slide down 6-8 px as a longer tee
    covers the hips, so the target moved too (sent rows 699 / 699 / 703 / 713). Shoulders and ankles hold within 3 px
    -> target 0.47 of shoulders -> ankles (equal to hips + 0.12 torso on the fixture; the hips only without ankles).
  - *Preset, shipped*: sent rows 698 / 698 / 698 / 696, drawn 715 / 716 / 716 / 706: **leak 0.11** (slope; three of four
    within 0.2 cm, the longest own tee 1.7 cm higher), drawn hems 1.7 cm apart. Spreading the squeeze over half the
    torso instead of a quarter changed nothing (0.12). The gate (< 0.1) is just missed by the slope; shipped as a clear
    improvement.
  - *Hands*: a long own tee squeezed 53 px stretched the curled fingers beside it (the band stopped at the wrist
    landmarks only); the band now stops 2.5 cm from every hand landmark (`handBand`), and `hands` skips the preset when
    that leaves under 60% of it. The same limits make the runner's own variants.
  - *Identity and colour* (preset vs as photographed, same variants): head 0.27-0.30 vs 0.27-0.29 mean RGB difference
    from the photo, legs 0.30 vs 0.30 (1.48 vs 1.66 for the longest), the tee's mean colour within 1.5 levels.
    verify --server (three fixtures, both passes) passes, captions unchanged.
  - *What the shopper sees*: the preset photo under the new top (the hem lock, keepTop and topBefore read it), so where
    the new tee ends above the old one, the trousers there are the warped ones, not the old tee.
  - *Not covered*: one generated person and one tee; long own tops past hips + 0.35 torso (`no top`), tucked or held
    tops (left as photographed, so they still leak), photos without ankles (the hip anchor, which drifts), the Space.
    The eval gates the preset itself (presetScene.ts: 4/4 set, read error, spread), not the model's leak, which needs
    the server.
- **N17. Width when the arms hang close (2026-12-06; our server, the app's own top pass; not shipped).** Goal: a size up
  looks roomier on real photos, where the width lock reads `hidden`. Panel: the owner's four photos (black Crew Neck T,
  178 cm / 65 kg, chart S, primed) and the standing fixture (178 / 72, chart M), `panel.mjs --relock`, roomier between
  the chart size and one size up (the eval's chest-band metric).
  - *Baseline*: width set at one size up on 2 of 5 (me4 sides +1.4 cm at M; standing +1.7 cm at L); roomier me4 0.39,
    standing 0.27, me2 / me5 0, me3 unmeasured. Skips: me2 `tucked` and its right arm's landmarks unseen (crop and a
    backpack); me3 `hands` (a hand at the chest, a dark curtain behind a dark tee); me5 `hands`.
  - *Why the sides can't be read* (width/rows.mjs, widthWhy.ts): in the chest band (0.15-0.45 of shoulders -> hips) no
    photo has a single row with background between the torso and the arm: the sleeves lie on the torso and the arms
    below them. The lock only ever finds rows near the waist and hips, which the chest-band metric doesn't see. On
    me3 the tee barely changes the owner's dark sweater, so the garment's pixels are nearly empty.
  - *Tried: the shoulder lock* (web/e2e/research/shoulderLock.ts). Where a size's width shows with the arms down is
    the sleeve: its outer edge moves out by half the chart's shoulder difference (Crew Neck T: 1.5-2 cm a size, 0.75-1 cm
    a side), row by row from the shoulder landmark down the sleeve, through the widthLock remap (garment stretched from
    the torso line, the background beside the sleeve squeezed), never into skin or the garment's colour, ramped in over
    the top 30%. Rules found on the way: the garment's colour includes its shadows (a lit black sleeve reads 4-10, 60
    from the tee's colour); the background starts 3 px past the edge (antialiasing); a sleeve cut by the photo's edge is
    out of frame (its extra width would be too), and only the other side moves; the moved run must cover 60% of the
    sleeve, else `hidden` (on me5 a short run moved only the top of one sleeve).
  - *Result*: standing roomier 0.27 -> **0.96** (our server's pass) and 0.27 -> **0.89** on the eval's own standing Space
    try-on (no gated metric worse); no skin pixel changed (shoulder pass vs none, YCbCr skin box: 0 of 2,507 changed
    pixels at L). Photos with the width set at one size up: still **2 of 5** (me4 gains +0.8 cm at the shoulders; me5 has
    73 of the 76 rows it needs; me2's right arm has no landmarks; me3's curtain is the tee's colour).
  - *Gate not met, shipped on the owner's call (2026-12-06)*: the gate was 3 of 5 photos at one size up and roomier
    clearly above 0.27; only the second holds. Lowering the run share or bridging rows to pass me5 would be tuning on
    the panel itself, so the thresholds are as measured. Shipped as tryon/shoulderLock.ts, applied last in lockTopHem;
    the chart size counts as `same width` only once the sleeves were read (else a tucked photo's caption would claim a
    width nothing checked). Tests: tryon/shoulderLock.test.ts (a drawn sleeve scene).
  - *Other ideas, not tried*: moving the torso's side under the arm changes nothing visible (the arm covers it), and
    over the arm would put fabric where a looser tee doesn't go; the hem's width below the hands is already the width
    lock's own rows (me4, standing). What would add photos: a garment/background edge for dark-on-dark (me3), and a
    photo tip that already exists ("Hold your arms a hand's width away").
- **N18. Trousers length on the same photos (2026-12-06; our server, both passes).** Beige Ultra Stretch Pants (the
  drawn stand-in photo) over the black tee, `twopass.mjs`, then the drawn hem read along each leg down to the feet
  (research/accuracy/trousers.mjs, web/e2e/research/trouserLength.ts), checked by eye; me5 (one foot forward) and me2's
  left leg (cream trousers on a light ground) misread and are left out.
  - *Drawn*: every readable leg ends on the shoe top, 0.4 cm above to 3.4 cm below the ankle landmark (me2 -3.4, me3
    -3.1 / -2.1, me4 -2.8 / -2.8, standing +0.4 / -1.4).
  - *The sizes*: garment inseam 69 / 71 / 73 / 75 cm (XS-L). Against the body's inseam (84 cm, the owner; 86.6
    estimated for standing) the hem ends 1-7 cm above the ankle bone (0.045 x stature) for XS-L on the owner, 3.6-9.6
    cm on standing: the model draws trousers 3-10 cm longer than the size, the same length at every size.
  - *A lock is not feasible with the photo alone*: making them the size's length means showing 3-10 cm of ankle or sock
    that the shopper's own photo doesn't have (their own trousers run to the shoe under the drawn ones); the hemline
    lock's reveal needs bare legs in the photo, and stretching the rows below would stretch the shoes. It would need a
    pass that draws the ankle (the model doesn't take a length: N9, full length even over shorts). Trousers stay as
    drawn, with the length in the fit card.
- **N19. Our server without FASHN's human parser (2026-12-06; research/accuracy/parser/check.py, cases.json).** The
  parser's weights carry NVIDIA's SegFormer licence, research or evaluation only (docs/tryon-hosting-costs.md, Risks),
  and fashn_vton runs it on the person and the garment in every pass. Read in the pinned source (pipeline.py,
  preprocessing/agnostic.py at 7c0f10a): the person's parse is dropped when `segmentation_free` is true
  (`create_clothing_agnostic_image` returns the photo), the garment's when the photo is a flat-lay
  (`create_garment_image`); the parser uses no random numbers, and the seed is set before it runs. So the server now
  runs a stand-in (tryon-server/parser_free.py; README, `--parser`): nothing for those two, SAM 2.1 Hiera Large for a
  garment photo worn by a person. Cases: the generated standing person (and the same person in charcoal trousers),
  drawn stand-ins (the black tee and beige trousers verify uses, a green slip dress: stand_in_dress.py), and as model
  shots the generated people themselves and FASHN's own result on them (a person wearing the drawn dress). Every arm
  is the server's own code path; "stock" is fashn_vton with FASHN's parser, run here only to evaluate it.
  - *What the model is given* (`--inputs-only`: SHA-256 of every tensor the sampler gets, the torch and numpy random
    states, the settings; CPU, real weights): flat-lay tops, bottoms and a one-piece are **byte-identical** with and
    without the parser, so the photo is too, at any step count on the same machine. With the stand-in only it is
    imported: no `fashn_human_parser` package file, no SegFormer module. End to end (2 steps on CPU, the flat tee on
    the standing person): the same image, byte for byte (SHA-256 62d02560...).
  - *Model shots*: only the garment image differs. SAM's mask against the parser's (IoU): black tee 0.971, white tee
    0.939, charcoal trousers 0.946, beige trousers 0.911 (SAM tighter at the edges: the parser keeps a light fringe and
    bits of the shoes; on the white tee the parser keeps a shaded strip at each side that SAM leaves out). SAM first left
    holes at the knees of the trousers (grey patches the model would see): holes enclosed by the garment are filled
    (`fill_holes`; a gap open to the edge, between the legs or at the neck, stays open). A one-piece is two prompts,
    chest to flanks and just below the hips, joined (one image encoding).
  - *On the GPU* (2026-12-07, the A10G of the own-server runs, bfloat16, 30 steps, the app's settings; the server's
    own code path via check.py, through the owner's Mac): every flat-lay try-on is **byte-identical** with and without
    the parser (black tee on the standing person and on the dark one, beige trousers, the drawn dress as a one-piece;
    e.g. the flat tee on the standing person SHA-256 b79104fa... in both), and two runs with the parser give the same
    bytes (the GPU is deterministic here, so identity is the claim, not "close"). The parser-free arms loaded no
    `fashn_human_parser` file and no SegFormer module; the stock arm loaded both. GPU memory 4.45 GB peak with SAM
    against 3.64 GB with the parser.
  - *Through the endpoint*: two copies of tryon-server/server.py from this branch on the same GPU (`--parser sam`
    and `--parser fashn`, no result cache), called with gradio_client as the app calls `/try_on` (30 steps, guidance
    1.5, seed 42, segmentation_free true) on six cases (three flat-lays, the black tee, the beige trousers and the worn
    dress as model shots): each server's image is byte-identical to check.py's for the same arm, so the numbers below
    are the server's; the flat-lays are identical between the two servers.
  - *Model shots on the GPU*, the eval's own measures (check.py's port of metrics.ts scoreTryOn; aboveGarment and
    colourDE are the eval's gates, lower is better, tolerance 0.1), parser -> SAM:

    | Case | Mask IoU | Output mean abs diff (pixels > 40) | aboveGarment | colourDE | detail |
    |---|---|---|---|---|---|
    | black tee on the standing person | 0.971 | 0.50 (0.24%) | 0.372 -> 0.361 | 1.097 -> 1.096 | 1.64 -> 1.52 |
    | white tee over his black tee | 0.939 | 0.43 (0.17%) | 0.941 -> 0.866 | 0.504 -> 0.539 | 2.04 -> 2.22 |
    | charcoal trousers on the standing person | 0.946 | 0.38 (0.16%) | 0.404 -> 0.343 | 0.097 -> 0.097 | 2.81 -> 2.90 |
    | beige trousers on the dark one | 0.911 | 0.51 (0.20%) | 0.402 -> 0.331 | 0.594 -> 0.473 | 4.24 -> 4.55 |
    | the drawn dress as FASHN drew it, on the dark one | 0.962 | 0.67 (0.20%) | 0.359 -> 0.350 | 1.081 -> 1.078 | 2.17 -> 2.28 |
    | a generated dress over bare legs, on the standing person | 0.981 | 0.52 (0.04%) | 0.337 -> 0.335 | 63.7 -> 63.6 | 2.25 -> 2.22 |
    | the same dress on the dark one | 0.981 | 0.77 (0.04%) | 0.363 -> 0.351 | 62.8 -> 62.1 | 2.51 -> 2.53 |

    Changed area the same to 0.001 in every case. No gate is worse (the white tee's colour is 0.035 off, inside the
    0.1 tolerance); the try-ons can't be told apart side by side. The drawn dress as FASHN drew it is its own 30-step
    result of the drawn slip dress on the standing person (dress-model.jpg): a green tank over green trousers, one
    colour chest to ankle, so it tests a one-piece model shot, not a skirt's hem. The generated dress is a real dress
    with a skirt (dress-worn.jpg: a generated woman in a dark green knee-length slip dress, bare legs below; FLUX.2
    [klein] 4B, Apache-2.0): both masks are the dress alone, neckline to hem, arms and legs left out (IoU 0.981), and
    both try-ons draw the same sleeveless knee-length dress over his own legs. But FASHN drew it white in both arms
    (colourDE 63 with and without the parser), so this case tests the mask and the shape drawn, not the colour; why
    FASHN lost the colour of this photo wasn't looked into (the instance had stopped). A tee and trousers sent as one
    "one-piece" (not something the app sends: one-pieces are dresses) gives SAM the tee only (IoU 0.60, 4.2% of
    pixels > 40 different): the point below the hips lands on the tee's hem.
  - *Not covered*: real product photos (only generated people and drawn stand-ins were used), the colour of a dress
    worn by a person (FASHN drew the generated one white either way), patterned or multi-colour garments (SAM's
    prompt points must land on the garment), and another GPU or a newer fashn_vton (re-run check.py).

## How to rerun

    # BodyM (CC BY-NC 4.0, s3://amazon-bodym, ~110 MB of masks): see research/accuracy/README.md
    python3 research/accuracy/bodym_features.py <bodym> feat0.npz 0      # and 1, 2, 3 cm of "clothing"
    python3 research/accuracy/bodym_models.py feat0.npz feat1.npz feat2.npz feat3.npz
    python3 research/accuracy/bodym_export.py <dir with feat*.npz> size_bodies.json
    node research/accuracy/size_eval.mts size_bodies.json web/public/catalog.json
    node research/accuracy/waist_rule.mts size_bodies.json
    python3 research/accuracy/space_queue.py jobs.txt                     # try-on passes on the Space
    python3 research/accuracy/ocr_captions.py <photos> captions.json      # UNIQLO's printed model captions
    python3 research/accuracy/calibrate_models.py <photos> captions.json <out>   # G2
    # W1 (UNIQLO's API from a home connection; pose in Chromium via the app's model; numpy, scipy, pillow)
    node research/accuracy/width/jp_charts.mts && python3 research/accuracy/width/collect.py
    node research/accuracy/width/pose.mjs && python3 research/accuracy/width/measure.py && python3 research/accuracy/width/fit_kappa.py
    python3 research/accuracy/width/demo_jobs.py > research/accuracy/data/width/jobs.json && node research/accuracy/width/demo.mjs research/accuracy/data/width/jobs.json
    # N8 (4 passes: SPACE_URL=<our server>, or the Space from a home connection; garment = the black Crew Neck T's goods_09 shot)
    python3 research/accuracy/leak_inputs.py make web/e2e/fixtures/person-standing.png <garment.jpg> <dir>
    python3 research/accuracy/space_queue.py <dir>/jobs_free.txt && SEG_FREE=0 python3 research/accuracy/space_queue.py <dir>/jobs_masked.txt
    python3 research/accuracy/leak_inputs.py measure <dir>
    # N9, N10 (10 passes; SPACE_URL=<our server>)
    python3 research/accuracy/steer_inputs.py make web/e2e/fixtures/person-standing.png <tee.jpg> <dark trousers.jpg> <dir>
    python3 research/accuracy/space_queue.py <dir>/jobs.txt && python3 research/accuracy/steer_inputs.py measure <dir>
    # N11 (our server; behind HTTPS_PROXY the browser uses it; GARMENT_FILE = a garment photo on disk, never committed)
    VITE_TRYON_URL=<server> node web/e2e/verify.mjs --server --devices desktop
    VITE_TRYON_URL=<server> GARMENT_FILE=<tee.jpg> node research/accuracy/width/standing_pass.mjs web/e2e/fixtures/person-standing.png <dir> standing
    # N12 (our server; cases.json lists the people, tees and sizes; photos stay out of the repo)
    VITE_TRYON_URL=<server> node research/accuracy/panel.mjs <cases.json> <dir>
    VITE_TRYON_URL=<server> node research/accuracy/twopass.mjs <two_cases.json> <dir> [id,id]
    # N14 (our server, one model per start: `python -u server.py --model flux2-klein` or `--size 864x1296`; tryon-server/README.md)
    python3 research/accuracy/texture/stand_ins.py web/e2e/fixtures/person-standing.png <dir>
    VITE_TRYON_URL=<server> node research/accuracy/texture/run.mjs <dir>/cases.json <dir>/out <label>
    # N16 (our server, 8 passes: four own-top lengths, as photographed and preset)
    VITE_TRYON_URL=<server> node research/accuracy/leak/preset_leak.mjs web/e2e/fixtures/person-standing.png <dir>
    node research/accuracy/texture/table.mjs <dir>/out <label> [label...] && python3 research/accuracy/texture/sheet.py <dir>/out <sheet.png> <label> [label...]
    # N19 (the server's Python environment plus `pip install fashn-human-parser` for the stock arm, evaluation only;
    # --device cpu works for --inputs-only; a GPU for the try-ons; --steps for a quick end-to-end check; dress-model.jpg
    # is the none arm's 30-step output of flat-dress-on-standing, saved at JPEG quality 92; dress-worn.jpg is FLUX.2
    # [klein] 4B at 832x1248, 4 steps, guidance 1.0, seed 1, saved at JPEG quality 92, prompt "Full-length catalogue
    # photo of a woman standing straight and facing the camera, arms relaxed and a little away from her sides,
    # wearing a plain dark green sleeveless knee-length slip dress and white sneakers, bare legs below the dress,
    # light grey seamless studio backdrop, soft even lighting, the whole body in frame from head to feet")
    python3 research/accuracy/parser/stand_in_dress.py research/accuracy/parser/dress-flat.png
    python research/accuracy/parser/check.py run --arm stock --cases research/accuracy/parser/cases.json --out <dir>/stock [--inputs-only]
    python research/accuracy/parser/check.py run --arm sam --cases research/accuracy/parser/cases.json --out <dir>/sam [--inputs-only]
    python research/accuracy/parser/check.py compare --cases research/accuracy/parser/cases.json --a <dir>/stock --b <dir>/sam --out <dir>/compare.json
    # I4 (needs `cd web && npm run dev`, Playwright; two GPU passes, then one more that keeps its raw output)
    node research/accuracy/twopass_passes.cjs <dir> beige <photo> <tee photo> '#2f2d34' <pants photo> '#bbb08e'
    node research/accuracy/twopass_rawpass.cjs <dir> beige_bottoms <dir>/appflow/beige_photo.img <dir>/appflow/beige_top.img <pants photo> bottoms
    node research/accuracy/twopass_recomp.cjs <dir> beige 1 finished_kept           # the trousers pass again, no GPU
    node research/accuracy/twopass_lock.cjs <dir> <photo> <top-only> <finished> kept && python3 research/accuracy/twopass_check.py <dir> kept <finished>
