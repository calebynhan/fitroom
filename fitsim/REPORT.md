# Physics fit pipeline: results (2026-11-30, updated the same day: rounds 2 and 3)

Every number below is read from the stage outputs in `fitsim/out/` (`fitsim/summary.py` prints them).
**No input in `inputs/` existed**, so every result runs on labelled placeholders (list at the end). The pipeline is
built and verified as machinery; whether it matches reality is unknown until real inputs and photos arrive.

## Pass / fail at a glance

| Step | Result | One line |
|---|---|---|
| 1 Body | **PASS** | Every circumference within 0.05 cm of `body.json` (threshold 1 cm); your taped shoulder breadth 45 cm reached within 0.07 cm. Chest, waist, hips, inseam are still CLAUDE.md's numbers, not re-taped. |
| 2 Garment spec | **BUILT; tracing NOT VERIFIED** | No panel photos, so the panels are drafted from UNIQLO's chart. The tracer passes its self-test on synthetic photos. Panels image sent for review. |
| 3 Simulation | **PASS** | Blender cloth: stitched, draped in the A-pose, then arms lowered to a natural stance (round 2); welded seams, per-vertex strain map. Stayed on Blender (see "Warp"). |
| 4 Sizes | **PASS** | All 8 sizes graded to the chart (worst error 0.0001 cm) and simulated. |
| 5 Checks | **PASS** | Two runs bitwise identical. XXS: chest strain 4.90 % vs 0.86 % for S; hem 5.5 cm higher. |
| 6 Validation | **BUILT; NOT RUN (no usable photos)** | Self-test on pseudo-photos passes: IoU 0.995 identity, hem error within 0.25 cm of truth. Your Snow Peak photo allows only a scale-free check: proportions agree within 3 %. |
| 7 Tuning | **CANNOT EVALUATE: STOP** | Needs photos of two sizes. The self-test recovers a known fabric exactly, but that test is circular by design. |
| 8 Shortcut | **RAN; shortcut unusable for this item** | UNIQLO's flat-lay is styled (sides folded under): chest reads 22.7 cm narrow, length 9.7 cm long. |
| 9 Integration | **NOT STARTED** | Gated on step 7 passing and on your go-ahead. |

## Round 3: your shoulder breadth, armhole and sleeve

You sent shoulder breadth 45 cm, and for the Snow Peak (flat) armhole 22, sleeve width 18, opening 16.

- **Body.** Refitted with `shoulderBreadthCm` 45 (it was MakeHuman's average, 51.2). Reached 45.07 cm; chest, waist and
  hips stay within 0.05 cm; all shape parameters in range. `inputs/body.json` records which fields you measured and
  which are still CLAUDE.md's numbers.
- **Snow Peak pattern.** With your armhole and sleeve numbers:
  - **Armhole:** 25.7 cm below the shoulder line; the old drafting rule said 22.5.
  - **Sleeve:** 36 cm round at the bicep, 32 cm at the opening.
  - **Sleeve cap:** 13 cm tall, realistic for a T-shirt. The old rules had drafted a ~4 cm cap, too flat, and that was
    the main cause of the strain over the shoulders in round 2.
- **UNIQLO drafting rules** (still drafted from the chart) are now anchored to your measured shirt. One shirt is thin
  evidence, but it beats a guess, and both are basic dropped-shoulder tees with near-identical charts.
  - **Armhole:** 22 cm straight at a 104 cm chest, plus 1 cm per 8 cm of chest.
  - **Sleeve:** 36 cm round at a 104 cm chest, graded 0.25 cm per cm of chest (~1.5 cm a size, a typical industry
    grade). Proportional scaling shrank the small sizes' sleeves twice as fast.
  - **Cuff:** tapers 2 cm.
- **Metrics fixed.** A deep armhole reaches chest height, so "chest strain" and "chest ease" were picking up sleeve
  fabric. Both now measure the torso panels only, chest strain in the middle 70 % of the panel width.
- **Pose phase fixed.** With narrower shoulders there's only 8.7 mm between the hanging arm and the torso. Lowering the
  arms in 60 frames dragged trapped underarm fabric across the back into a ridge. Tests on XS:

  | variant | chest strain | 99th pct strain | inside the body |
  |---|---|---|---|
  | arms lowered in 60 frames, friction 80 (previous default) | +1.98 % | 90 % | 4 vertices, 4.7 mm |
  | friction 5 | +3.41 % | 69 % | 2, 1.7 mm |
  | **arms lowered in 120 frames (new default)** | +4.25 % | 61 % | 1, 2.4 mm |
  | both | +5.01 % | 105 % | 15, 6.8 mm |

  Slow lowering keeps the cloth nearest equilibrium, so it's the principled choice. The spread is itself a finding:
  for a tight size like XS, procedure alone moves chest strain by ±1.5 % and the hem by ±0.6 cm.

**Results (natural stance, new body, new drafting rules, final collision settings: quality 30, collision quality 12,
3 mm margins):**

| size | hem m | hem vs crotch cm | chest strain % | chest ease cm | strain p99 % | inside body |
|---|---|---|---|---|---|---|
| XXS | 0.908 | +6.7 | +4.90 | 6.2 | 68 | 0 |
| XS | 0.883 | +4.1 | +2.40 | 7.2 | 57 | 0 |
| **S** | 0.853 | +1.2 | +0.86 | 8.2 | 42 | 0 |
| M | 0.824 | −1.7 | +0.11 | 11.2 | 27 | 0 |
| L | 0.793 | −4.8 | −0.05 | 15.2 | 13 | 0 |
| XL | 0.771 | −7.0 | −0.13 | 17.8 | 10 | 1 (1.7 mm) |
| XXL | 0.770 | −7.1 | −0.06 | 19.5 | 6 | 0 |
| 3XL | 0.763 | −7.8 | −0.17 | 27.0 | 5 | 0 |
| **Snow Peak S** | 0.844 | +0.3 | +1.36 | 8.6 | 47 | 0 |

- Chest strain falls and the hem drops monotonically from XXS to XL; XL to 3XL are flat within 1 cm (those sizes hang
  past the hips and the chart's lengths grow by only 1-2 cm). Reruns are bitwise identical (S simulation SHA-256
  `e8e36f64…` both times, `out/check/check.json`).
- Against the quality-20 table that stood here before: XXS chest strain 8.22 % -> 4.90 % (the failing contact had been
  inflating it), S 1.10 % -> 0.86 %, hems within 0.6 cm.
- **Tight fits hit the solver's limit again.** XXS has 7 vertices up to 5.1 mm inside the upper back, and the 86 cm
  stress tee has 23 up to 5.5 mm (chest strain 15.7 %). That's a tight garment under horizontal tension creeping
  through the collision layer across the curve of the upper back. Stronger settings fix it:

  | settings | XXS | 86 cm stress tee |
  |---|---|---|
  | quality 20, collision quality 8, 2.5 mm margins (previous default) | 7 vertices, 5.1 mm; chest strain 8.2 % | 23, 5.5 mm; 15.7 % |
  | quality 30, collision quality 12 | 1, 1.3 mm; 4.0 % | 2, 4.2 mm; 13.8 % |
  | **same + 3 mm margins (new default)** | **0**; 4.9 % | **1, 1.2 mm**; 12.5 % |

  Blender holds with these settings, so no switch to Warp. They cost ~2.7x the run time. The failing contact was also
  inflating XXS's chest strain (8.2 % against 4–5 %), so for tight fits collision quality changes the fit numbers, not
  just the look.
- The table above uses these settings (full re-run done).

**Your photo, again.** Correction to round 2: the photo's widths aren't reliable. Your left side is overlapped by your
mother, and you're turned slightly, so your neckline centre and the chest logo's centre disagree by ~4 cm. The width
across your sleeves comes out anywhere from 41 to 50 cm depending on which centre I use, and the round-2 "8 cm
wider" partly measured to her shoulder. The scale-free vertical check still holds:

| check | your photo | simulation |
|---|---|---|
| neck-to-hem ÷ neck-to-sleeve-hem | 2.22 | 2.26 with the final settings (1.6 % off; 2.29 with the quality-20 run). The "~5°" arm angle I guessed for you here was wrong: measured from the photo it is ~10° (round 4). |

The comparison image is never stored in the repo.

## Round 2: natural stance, your Snow Peak S, your photo

**Your Snow Peak S** (`inputs/garments/snowpeak_S.json`, measured flat: chest 52, length 70, shoulder 46, sleeve 21
from the shoulder seam) is now a real input.
- In chart terms: chest 104, length 70, shoulder 46, sleeve 44 from centre back, nearly the same as UNIQLO's S
  (106 / 69 / 46.5 / 45).
- `measured.py` drafts it from those four numbers. Armhole depth, neck, and sleeve width and opening still come from
  drafting conventions, until you measure them.
- Simulated on the placeholder body: hem 0.8 cm above the crotch, chest ease 10.0 cm, chest strain +0.29 %.

**Natural stance (now the default).** MakeHuman's body stands in an A-pose (arms 41° out); you and every shopper
stand with arms down.
- Each simulation now drapes in the A-pose, then lowers the arms to 12° from vertical while the cloth keeps moving
  (`pose.py`, MPFB's rig).
- First attempt raised the shirt: the skinning lifted the trapezius 6–7 mm as the arm came down. The rotation now
  fades out on the neck side of the shoulder joint, and the shoulder line stays put.
- What the pose does, across all 8 sizes:
  - **Hem:** moves only 0.0–0.6 cm (upward, because this pattern's flat sleeve cap tugs the armhole up when the arm
    hangs).
  - **Sleeves:** hang 3 cm lower.
  - **Strain:** the 99th percentile rises (S: 23 % → 40 %), concentrated where the sleeve cap pulls over the lowered
    shoulder.
- A-pose numbers are kept in `out/prev_apose/`.

**Your photo (Snow Peak S, family photo).** It has no metric scale: cut at mid-thigh, arms partly hidden, and a
screenshot without camera data. So it allows a rough check only, and the image is never stored in the repo.

| check | your photo | simulation | verdict |
|---|---|---|---|
| neck-to-hem ÷ neck-to-sleeve-hem (needs no scale) | 2.22 | 2.27 | agrees within 2 % (~0.6 cm) |
| chin to hem, with your head as the ruler | 67.7–78.9 cm (0–4 cm of hair) | 68.7 cm | consistent, but ±6 cm can't test 2 cm |
| width mid-torso, shirt length as the ruler | 36 cm | 37 cm | agrees |
| width across shoulders and sleeves | 46 cm | 54 cm | **simulation 8 cm wider** |
| arm angle | ~5° | 12° | photo arms closer |

The width gap points at two unmeasured inputs:
- **Your shoulder breadth.** The body has MakeHuman's average shoulders: 51.2 cm with arms relaxed, against a
  typical 45–48 cm for a slim build.
- **The sleeve width.** It's a drafting rule, 38 cm around the bicep.

`body.py` now accepts `shoulderBreadthCm` (two books against the outside of your upper arms, tape between them) and
frees MakeHuman's torso-width target to reach it. Tested: a hypothetical 46 cm is reached within 0.05 cm, with chest,
waist and hips still within 0.02 cm. `measured.py` accepts `armholeFlatCm`, `bicepFlatCm`, `sleeveOpeningFlatCm`,
`hemFlatCm`, `neckWidthCm` and `frontNeckDropCm`.

Natural-stance caveats:
- **Contact at the armpits:** 1–2 vertices sit 1.3–2.4 mm into the body in a few sizes, the Snow Peak and the stress
  test, where arm and torso nearly meet (6,000+ vertices each; too small to move a fit number).
- **Ease reads low for the loosest sizes:** the lowered arms press an oversized tee's spare side fabric against the
  body (3XL reads 32.4 cm against XXL's 32.0).
- **Validation self-test is closer to its tolerance:** 0.45 cm against 0.5, because the hanging arms now sit next to
  the hem in front views.

## 1. Body: PASS

`fitsim/body.py`: MakeHuman/MPFB2 base mesh (CC0, hash-locked). The shape is fitted with these parameters:
- **Height macro:** set so a person this tall has MakeHuman's proportions.
- **Weight macro:** free.
- **Measure targets:** bust, waist, hips and upper-leg height.

Fitting is least squares on tape measurements taken on the mesh, then a uniform scale to the exact height.
Measurements follow ISO 8559-1, with levels found on the mesh: chest at the level of greatest chest prominence,
hips at greatest buttock prominence, waist as the smallest girth between them, and convex-hull girths of single
slice loops, so arms never enter the chest.

| measurement | target cm | achieved cm | error cm |
|---|---|---|---|
| chest | 92.0 | 92.01 | +0.01 |
| waist | 75.0 | 75.01 | +0.01 |
| hips | 90.0 | 90.02 | +0.02 |
| inseam (crotch height) | 84.0 | 84.08 | +0.08 |
| height | 178.0 | 178.00 | 0.00 |

- Parameters stayed in range: weight macro 0.43, bust −0.34, waist −0.19, hips −0.52, upper leg −0.53.
- Sanity check: weight was not a fit target, yet the mesh volume implies 67.4 kg at 1.01 kg/L, against the stated 65 kg.
- Determinism: a rebuild gives a bitwise-identical mesh.
- Not verified: the targets are CLAUDE.md's "Default body" numbers, not a fresh tape measurement.
- Not verified: the pose is MakeHuman's A-pose (arms ~41° from vertical), not yours.

## 2. Garment spec: built, tracing not verified

### Panels

There were no panel photos (`inputs/panels/` missing). The placeholder is a T-shirt pattern drafted from UNIQLO's
Crew Neck T chart, size S (`pattern.draft_tee`: front, back and two sleeves; 10 seam pairs, orientation checked).
- It measures back to the chart exactly: chest 106, length 69, shoulder 46.5, sleeve 45 cm.
- Drafting conventions are assumptions: armhole depth C/8 + 9.5, neck 18 cm wide with drops of 9 / 2 cm, a 4 cm
  shoulder slope, bicep 0.37 C, and 0.4–0.6 cm of cap ease.
- The neckband is not modelled.
- Image: `out/garment/garment_S_panels.png` (sent to you).

### Tracer

`trace.py` traces panels at true scale: ruler tick period by FFT, refined by autocorrelation; outline; registration
to the template; corners snapped to the outline. Self-test on four synthetic phone-resolution photos (rotation,
blur, noise, JPEG):

| panel | scale error | outline mean error | worst corner |
|---|---|---|---|
| front | 0.000 % | 0.063 cm | 0.10 cm |
| back | +0.001 % | 0.062 cm | 0.14 cm |
| sleeve_l | −0.002 % | 0.061 cm | 0.48 cm |
| sleeve_r | +0.002 % | 0.062 cm | 0.54 cm |

Chart measurements from the traced panels are within 0.12 cm. Not verified on a real photo (none exist), and
there's no perspective correction: shoot straight down.

### Fabric to solver units

`calibrate.py` runs `fabric.json`'s own physical tests inside Blender and bisects Blender's parameters:

| Test | Target | Blender result | Notes |
|---|---|---|---|
| Stretch (course) | 25.00 % at 5 N on 5 cm | 25.00 % at `tension` 0.003275 | Blender `tension = 1` ≈ 1.1×10⁵ N/m: calibrate, never guess. |
| Bending, cantilever at 4c (elastica) | 77.2° | 75.8° | Effective bending length 1.46 cm vs 1.39 cm (+5 %). At 1.2 cm edges the strip snaps between two shapes near the target. The elastica solver reproduces ASTM's 41.47° at 2c. |
| Friction | — | not calibratable | Blender's friction is drag-like: even its maximum (80) creeps 15 mm in 4 s on a 10° slope. The maximum is used. |

- Blender cloth is isotropic, so lengthwise (wale) stretch is not modelled: the sim uses the crosswise value.
- Mass: 165 g/m², 140 g for the size S tee (6,932 vertices at 1.2 cm).

### Material

`fabric.jpg` was missing, so the placeholder is a procedural jersey knit tinted UNIQLO colour 07 (dark gray).

## 3. Simulation: PASS

`simulate.py` (Blender 5.3 cloth) then `analyze.py`. Fixed schedule:

1. **Sew, unwelded:** panels wrapped isometrically around a copy of the body shrunk toward its MPFB bones. Sewing
   springs close the seams (from 24 cm apart to under 3 mm by frame 40).
2. **Weld:** seam pairs merged into single vertices.
3. **Grow and settle:** the body grows back inside the garment with gravity on.
4. **Lower the arms:** from the A-pose to 12° from vertical (frames 120–180), then settle (260 frames in all, ~5 min
   alone or ~10 min with four runs sharing 4 CPUs).

The rest shape is the flat pattern; after welding it's a 3-D shape whose edge lengths match the pattern to 0.07 %
on average (worst edge 2–7 %, where four seams meet). Strain is always measured against the flat pattern.

Size S (natural stance):
- Hem 2.0 cm above the crotch.
- Chest ease 9.5 cm, measured on the draped garment.
- Chest strain +0.47 % (loose, as expected); strain concentrates where the dropped shoulder sits on the deltoid.
- Zero vertices inside the body; seams closed.
- Outputs: `out/sim/S/draped.glb` (textured), `draped_strain.glb`, `strain_map.png`, per-vertex strain in `draped.npz`.

Problems found and fixed on the way:
- **Seams gaped 9–13 mm.** Blender's sewing springs are only as stiff as the fabric, and stiffening the seam
  vertices made it worse. Fix: welding.
- **Mesh-scale crumpling.** Some remains, visible in the renders. Compression stiffness is left equal to tension;
  knits have little compressive stiffness, so a lower ratio is a candidate for tuning, not yet tested after welding.

### Warp

Your rule was to switch to NVIDIA Warp if tight fits caused collision failures. I tested it directly:
`stress.py` grades the real pattern past XXS to an 86 cm chest (6 cm of negative ease, sleeve smaller than the arm).

| Settings | Vertices inside the body | Max depth |
|---|---|---|
| Blender at my first settings (quality 10, collision quality 4, 1 cm inner shell) | 153 | 5.2 cm |
| Thicker inner shell (4 cm) + collision quality 8 | 2 | — |
| Same, plus quality 20 | **0** (chest strain 11.1 %) | — |
| Same, natural stance (arms lowered after the drape) | 1 (chest strain 9.4 %) | 2.4 mm |

The penetration crept in during settling, under sustained tension, not during the grow phase. The fix was
collision settings, not a new solver, so I stayed on Blender. These are now the defaults for every run: about 2x
slower, ~7 min per size with 3–4 runs in parallel on 4 CPUs.

The shortcut garment's penetrations (below) turned out to be bugs in my photo estimator, not tightness. In the A-pose
all eight real sizes had zero penetration; in the natural stance a few have 1–2 vertices touching 1.3–1.6 mm into the
armpit.

## 4. Sizes: PASS

`grade.py` applies the chart's differences to the base pattern's landmarks (industry grade rules; it never
redrafts, so it works on traced patterns too). The shoulder point and sleeve cap are solved so the shoulder
measurement and cap ease stay right. Worst |pattern − chart| over all sizes: 0.0001 cm. Grade nest:
`out/garment/grade_nest.png`.

Natural stance (the default since round 2); the A-pose hem is shown for comparison:

| size | hem m | A-pose hem m | hem vs crotch cm | chest strain % | chest ease cm | strain p99 % | inside body |
|---|---|---|---|---|---|---|---|
| XXS | 0.909 | 0.908 | +6.9 | +2.18 | 4.6 | 66 | 2 (1.3 mm) |
| XS | 0.887 | 0.884 | +4.6 | +0.76 | 7.9 | 53 | 0 |
| **S** | 0.861 | 0.855 | +2.0 | +0.47 | 9.5 | 40 | 0 |
| M | 0.828 | 0.825 | −1.3 | +0.33 | 17.3 | 29 | 0 |
| L | 0.799 | 0.795 | −4.1 | +0.12 | 19.0 | 27 | 0 |
| XL | 0.773 | 0.772 | −6.8 | +0.16 | 26.0 | 18 | 2 (1.6 mm) |
| XXL | 0.774 | 0.772 | −6.6 | +0.21 | 32.0 | 11 | 2 (1.5 mm) |
| 3XL | 0.765 | 0.763 | −7.6 | +0.09 | 32.4 | 8 | 0 |

- XL and XXL hems match because the chart gives both a 77 cm length.
- Chest strain under ~0.2 % is noise for the loose sizes.
- Ease for the loosest sizes reads low in the natural stance (the arms press the spare fabric in; see round 2).
- Solver-setting sensitivity: changing the collision settings (above) moved hems by at most 0.7 cm (XS; earlier
  numbers in `out/prev_q10/`).

## 5. Checks: PASS

- **Determinism.** Body, garment mesh and simulation are all bitwise identical between independent runs. Both natural
  stance size S runs hash `396c89e0…` (both A-pose runs hashed `62b74d7e…`); they ran under different CPU loads.
- **Smallest size vs mine.** XXS chest course strain 2.18 % > S 0.47 %, and the XXS hem is 4.85 cm higher (A-pose:
  2.46 % vs 0.03 %, 5.23 cm), matching the chart's 5 cm length difference.

## 6. Validation: built, not run

Photos are missing, so no real validation was possible.

`validate.py`:
- Renders the simulation from `camera.json`'s camera (distance, height, 35 mm focal length or EXIF).
- Segments the garment, from a mask file or by colour, and overlays render on photo.
- Reports silhouette IoU and hem error in cm, converted at the rendered hem's depth.

Self-test with pseudo-photos rendered from the simulations:

| simulation vs pseudo-photo | mean IoU | hem error front | hem error back |
|---|---|---|---|
| S vs S (identity) | 0.994 | +0.00 cm (true 0) | +0.00 cm (true 0) |
| S vs XXS | 0.820 | −5.20 (true −4.89) | −4.73 (true −4.82) |
| S vs M | 0.903 | +2.74 (true +3.19) | +3.34 (true +3.41) |

This checks camera, rendering, segmentation and the cm conversion, not the physics.
- IoU only moderately separates sizes (S vs M is still 0.903), so hem error is the sharper metric.
- In the natural stance the worst case is 0.45 cm off (tolerance 0.5 cm): the hanging arms sit next to the hem in
  front views.
- Colour segmentation refuses garments whose colour is close to the backdrop's.
- For real photos, masks (`<view>_mask.png`) are the reliable route.

## 7. Tuning: cannot evaluate. Stopping here as instructed.

Pass requires the hem within 2 cm on a held-out size, measured against real photos of two sizes, and there are
none. I didn't loosen the threshold or substitute anything.

`tune.py` is ready: a deterministic pattern search over log₂ multipliers of stretch and bending stiffness,
maximising mean IoU on your size, then the held-out size scored with the tuned fabric.

Self-test: pseudo-photos of S and M rendered with a hidden fabric (stretch ×0.5, bending ×2), started from the
calibrated fabric. It recovered ×0.5 / ×2 exactly in two rounds (11 simulations): IoU 0.994 on S and 0.995 on M,
hem error 0.00 cm on both.

Caveats:
- This is circular: it proves the loop works and that silhouettes can identify the fabric with perfect "photos".
- In that test a 2x stretch error moved the hem only 0.55 cm, and wrong candidates scored only 0.02–0.10 IoU below
  the truth. Real pose and segmentation errors may swamp signals that small.
- It ran with the earlier collision settings (quality 10) in the A-pose; same code path.

## 8. Shortcut (product page only): ran; unusable for this item

`shortcut.py` takes:
- **Pattern:** from UNIQLO's garment-only photo (`goods_09_422992_3x4.jpg`) and silhouette landmarks.
- **Scale:** one factor, the geometric least-squares fit to the chart.
- **Fabric:** the "100 % cotton jersey" preset. The composition is assumed, because UNIQLO's API is unreachable
  from here. The preset is numerically the same as the placeholder `fabric.json`, so the fabric doesn't differ
  between the two versions.

| measurement | from photo | chart | difference | scale it implies |
|---|---|---|---|---|
| chest | 83.3 | 106.0 | −22.7 cm | 9.25 cm/100 px |
| length | 78.7 | 69.0 | +9.7 cm | 6.39 |
| shoulder | 45.1 | 46.5 | −1.4 cm | 7.50 |
| sleeve | 52.0 | 45.0 | +7.0 cm | 6.29 |

The four measurements imply scales 47 % apart. UNIQLO's square original has the same proportions, so the image
isn't stretched: the tee is styled with its sides folded under, and the photo's armhole depth (40.7 cm) puts the
underarm near the waist.

Side by side with the main pattern:

| | main (PLACEHOLDER: drafted, not hand-digitised) | shortcut |
|---|---|---|
| hem height | 0.855 m | 0.879 m (+2.4 cm) |
| chest strain | +0.03 % | +2.13 % |
| inside body | 0 | 1 vertex, 1.5 mm |
| silhouette IoU vs main | — | 0.77 front, 0.75 side, 0.81 back |
| validation vs photos | n/a (no photos) | n/a (no photos) |

The shortcut's chest-ease number isn't comparable: underarm fabric from the deep armhole falls in the chest slice.

Along the way I fixed three bugs in my own photo estimator (sleeve width clipped by the body edge, the sleeve hem
measured at its tip, the sleeve axis from PCA instead of the top edge). The first two had produced impossible
sleeves that penetrated the arm.

Conclusion: for this product, a styled flat-lay can't supply widths, so the shortcut isn't a substitute for traced
panels. It might work for a brand that shoots garments laid naturally flat.

The true "hand-digitised vs shortcut" comparison waits on `inputs/panels/` and photos.

## 9. Integration: not started

Per your instructions, this waits for step 7 to pass and for your go-ahead. One note for then: the web app no
longer contains the 3D viewer (removed 2026-11-09; it's in git history), so "the existing viewer" would need
restoring or a new one.

## Inputs: what's real now

Real: `inputs/garments/snowpeak_S.json` (your Snow Peak S, flat: chest, length, shoulder, sleeve, armhole, sleeve width
and opening), and `inputs/body.json`'s shoulder breadth (45 cm). `inputs/body.json` also carries height, weight,
chest, waist, hips and inseam, copied from CLAUDE.md and not re-taped with the protocol (its `_fieldSources` says so).
Still placeholders:

| input | what was used instead |
|---|---|
| `inputs/panels/` | pattern drafted from the size chart (no tracing) |
| `inputs/fabric.json` | typical 100 % cotton single jersey: 165 g/m², course 25 % / wale 8 % at 5 N on 5 cm, bending length 1.2 / 1.6 cm, μ 0.35 |
| `inputs/fabric.jpg` | procedural knit texture, UNIQLO colour 07 |
| `inputs/size_chart.json` | UNIQLO's published chart for E422992-000 (from catalog.json); my size S per CLAUDE.md |
| `inputs/photos/` | nothing usable (the casual photos sent can't fix a scale): steps 6–7 only self-tested |

Formats and photo protocols: `fitsim/README.md`. Once files are in `inputs/`, `run.py all` re-runs everything,
and `run.py status` shows what's still a placeholder.

## Next, in order of what limits accuracy most

1. **Body tape measurements** with the protocol: chest, waist, hips, inseam. They're CLAUDE.md's numbers today, and
   chest drives the fit.
2. **Snow Peak details** still drafted from conventions: hem width, neck width (neck seam to neck seam), front neck
   drop. Smaller effects than the armhole and sleeve were.
3. **Validation photos** in the Snow Peak (`inputs/photos/snowpeak_s/`): front, left side and back, natural stance
   (`out/body/body_pose.png`), head to feet, plain wall, taken by someone else about 3 m away at about 1.2 m height,
   both distances taped, original files. Then the same for a second shirt you own, measured flat the same way, as the
   held-out garment.
4. With those, step 7 runs for real. Getting it into the live app comes after it passes, and needs your go-ahead.
