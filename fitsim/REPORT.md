# Physics fit pipeline: results (2026-11-30, updated the same day: rounds 2, 3 and 4; round 5 on 2026-12-01)

Every number below is read from the stage outputs in `fitsim/out/` (`fitsim/summary.py` prints them).
**No input in `inputs/` existed**, so every result runs on labelled placeholders (list at the end). The pipeline is
built and verified as machinery; whether it matches reality is unknown until real inputs and photos arrive.

## Pass / fail at a glance

| Step | Result | One line |
|---|---|---|
| 1 Body | **PASS** | Every circumference within 0.05 cm of `body.json` (threshold 1 cm); your taped shoulder breadth 45 cm reached within 0.07 cm. Chest, waist, hips, inseam are still CLAUDE.md's numbers, not re-taped. |
| 2 Garment spec | **BUILT; tracing NOT VERIFIED** | No panel photos, so the panels are drafted from UNIQLO's chart. The tracer passes its self-test on synthetic photos. Panels image sent for review. |
| 3 Simulation | **PASS, one known defect** | Blender cloth: stitched, draped in the A-pose, then arms lowered to a natural stance (round 2); welded seams, per-vertex strain map. Stayed on Blender (see "Warp"). Round 4: lowering the arm makes the posed body pass through itself at the armpit, and 2 of 5 noise runs trapped cloth there (hem lifted up to 0.9 cm). Fix next. |
| 4 Sizes | **PASS** | All 8 sizes graded to the chart (worst error 0.0001 cm) and simulated. |
| 5 Checks | **PASS** | Two runs bitwise identical. XXS: chest strain 4.90 % vs 0.86 % for S; hem 5.5 cm higher. |
| 6 Validation | **BUILT; NOT RUN (no protocol photos)** | Self-test on pseudo-photos passes: IoU 0.995 identity, hem error within 0.25 cm of truth. Round 5: round 4's comparison with your family photo was biased: on a render of the simulation itself (truth 0) it reports the hem 3.3–9.2 cm low. Corrected (shoulders, like-for-like landmarks, camera at least 1.5 m up from the horizon), the simulated front hem looks 4.0–6.5 cm lower than yours, ±2 cm for scale. The length definition and the lengthwise fabric stiffness each account for 1.4–2.5 cm. |
| 7 Tuning | **CANNOT EVALUATE: STOP** | Needs photos of two sizes. The self-test recovers a known fabric exactly, but that test is circular by design. |
| 8 Shortcut | **RAN; shortcut unusable for this item** | UNIQLO's flat-lay is styled (sides folded under): chest reads 22.7 cm narrow, length 9.7 cm long. |
| 9 Integration | **NOT STARTED** | Gated on step 7 passing and on your go-ahead. |

## Round 5 (2026-12-01): why the hem looked 2–3 cm low against your photo

**Short answer.** The comparison itself was wrong, by more than the gap. Fixed, this photo still can't measure the hem
to 2 cm: it has no scale and no record of where the camera was. Its best reading is that the simulated front hem
looks 4–7 cm lower than yours, not 2–3 cm. Part of that has known causes in the simulation's inputs (below); a tape
measure settles the rest.

**1. The comparison was biased (new: `photo_selftest.py`).** It renders the simulation itself as a photo (whole body,
dark trousers, your skin colour, a grass-green background, cropped like your photo) and runs the same pose models and
the same comparison on it. The right answer is 0 everywhere. What the round-4 method reported instead:

| synthetic photo | models' torso-lean reading | models' hips vs the true hip joints | hem reported (truth 0) |
|---|---|---|---|
| front, no tilt, cropped like yours | 10.4° | 2.2 cm low | +4.9 cm |
| front, no tilt, whole body | 7.0° | 1.6 cm low | +3.5 cm |
| tilted −8° / +9.5° / +18° | 10.8° / 14.7° / 17.8° | 0.8 / 3.3 / 3.3 cm low | +6.3 / +4.6 / +3.6 cm |
| camera 1.55 m high, 2 / 3 / 4 m away | 9.5° / 9.2° / 10.8° | 7.5 / 4.9 / 4.1 cm low | +9.2 / +6.8 / +6.4 cm |
| XXS / your S / L shirt (front, no tilt) | 11.6° / 10.4° / 10.6° | 1.8 / 2.2 / 3.8 cm low | +4.2 / +4.9 / +7.2 cm |

- **The hips weren't a body reference.** MediaPipe puts them 1–7.5 cm below the hip joints, and they move with the
  shirt: 0.2 cm (front view) to 0.3 cm (from above) for every centimetre the hem moves. Aligning on them builds part
  of the answer into the alignment.
- **The tilt reading means almost nothing.** It reads 7–18° whatever the true tilt (−8° to +18°), and your photo's
  9.5° came from it. That matters here, because the simulated front hem hangs 19 cm in front of the hip joints, 8.6 cm
  off your stomach. Between 0° and 9.5° of tilt it moves 3 cm in the image.

**2. A comparison that holds up on the self-test.**
- **Shoulders only.** Scale and position come from your two shoulders. The body is fitted to your taped 45 cm
  shoulder breadth, and the models' shoulders sit 0–1.5 cm from the joints in every test.
- **Like for like.** The simulation's landmarks are where the same models put them on a render of the simulation,
  instead of the rig's joints. This cancels the models' own definitions.
- **A real camera.** The horizon crosses you at about chin height, and the flower beds behind you line up with your
  neck (about 1.50 m, a lower bound). So the phone was at least 1.5 m up, 70 cm above your hem, and the comparison
  now uses a perspective camera at 1.55 m. The photo is a zoomed screenshot, so the distance is unknown: 2–4 m.

On synthetic photos this method returns 0 when the camera is right. A camera distance off by 1 m moves the hem
0.9–2.1 cm.

**3. What it says about your photo** (sim minus photo, + = simulated hem lower):

| camera | hem, centre | hem, 8 cm right | neckline | right side at the waist |
|---|---|---|---|---|
| perspective, 1.55 m high, 2 m away | +6.5 | +6.9 | +1.0 | +0.7 |
| perspective, 1.55 m high, 3 m away | +5.2 | +5.7 | +1.1 | +1.1 |
| perspective, 1.55 m high, 4 m away | +4.0 | +4.5 | +1.0 | +1.2 |
| orthographic (far away), tilt −8° / 0° / +9.5° | −1.2 / +1.1 / +2.0 | −0.3 / +1.8 / +2.5 | +0.4 / +1.2 / +1.8 | +0.7 / +0.8 / +0.7 |

- **The orthographic rows can't apply to this photo.** A camera at least 1.5 m up, a few metres away, sees your hem
  from about 10–16° above. They're kept to show how much the camera decides.
- **Adding the hips back** (like for like) gives −0.6 to −1.0 cm, but they don't fit: 1.3–1.8 cm residual. On the
  render the models stretch the torso to 54 cm; on your photo it's 48 cm at the same shoulder scale. The render looks
  realistic at the shoulders and face, but not at the hips (no real trousers, and a gap between the legs).
- **Scale is the remaining uncertainty.** Your eye spacing, at an average 6.4 ± 0.35 cm, gives a scale 3.4 % smaller
  than your shoulders do. That's 1.9 cm more gap, so shoulders and eyes agree within the eye spacing's own spread. The
  torso, which follows the hem, is the outlier at 10 % larger. Allow ±2 cm on the hem for scale alone.
- **Neckline.** It sits 1.0–1.1 cm below your collar's top edge. The simulation has no collar rib (about 1.5–2 cm
  on a tee), so its neck seam is level with yours, or up to 1 cm higher: the shirt isn't hanging lower at the neck.
- **Hem shape.** Across the middle 14 cm your hem is flat (0.3 cm variation). Toward your right side seam it rises
  3 cm, where your arm reaches out to the boy. The simulated hem, seen from 1.55 m, dips 0.9–1.7 cm at the centre. So
  your shirt's front probably stands off your stomach less than the simulated one does.

**4. What in the simulation makes it hang longer:**

| cause | effect on the front hem | how it was measured |
|---|---|---|
| You measured the length from the top of the shoulder, not the back neck seam (shirt 2 cm shorter than simulated) | hem 1.9 cm higher; photo gap 1.4–2.5 cm smaller | simulated (`out/sim/hem_len68`) |
| Fabric too stretchy lengthwise. Blender's cloth takes one stiffness, so the placeholder's crosswise value (25 % stretch at 5 N) was used everywhere; lengthwise it is 8 % | front hem 0.6 cm higher, back 1.9 cm; the front stands 5.5 cm off your stomach instead of 8.3; photo gap 1.4–2.5 cm smaller | simulated with the lengthwise value everywhere (`out/sim/hem_wale`). An upper bound: crosswise gets stiffer too (chest strain 1.1 → 3.2 %) |
| The front standing off your stomach (8.3 cm), seen from 1.55 m up | each 1 cm of standoff looks 0.2–0.35 cm lower (camera 4–2 m away) | geometry |
| Your right arm as in the photo | 0.1 cm at the centre | simulated (`out/sim/snowpeak_s_photo`; clean on the third attempt) |
| Trousers (the simulation has none) | not measured | – |
| The photo's scale | ±2 cm | eye spacing vs shoulders |

- **Each measured cause removes 1.4–2.5 cm** of the 4.0–6.5 cm gap. Together they could plausibly account for most of
  it, which is as far as this photo can resolve.
- **None of them is known yet.** They are the length definition and two placeholder fabric values. The measurements
  below and the fabric tests in the README replace guesses with numbers.

**5. What would settle it, in about five minutes with a tape:**
1. Wearing the Snow Peak S untucked, standing relaxed with arms at your sides, shoes off: measure from the floor to
   the hem at the front centre and at the right side seam. Simulation: 84.9 cm and about 84.6 cm.
2. Your inseam: press a book up between your legs and measure from the floor to its top edge. Simulated body: 84.1 cm,
   from your estimate of 84.
3. The shirt laid flat: from the top of the shoulder where it meets the collar, straight down to the hem; and the
   collar rib's width. The pattern assumes 72.0 cm (70 from the back neck seam + 2.0 cm back neck drop, a drafting
   convention).

None of these needs a camera.

## Round 4: pose from your photo (photo plan, step 1), and what it uncovered

**Step 1 built and run.** Only the family photo shows you standing in a T-shirt (the others are seated, selfies or in
jackets), so it's the one used.
- `pose_from_photo.py`: two MediaPipe pose models (Google's large one, pinned by hash, and the small one the app ships).
  An arm is used only when both put its elbow in the same place (within 5 % of your torso length). The outward angle is
  measured in the image; the forward angle comes from the models' 3-D guesses, which a front photo can't pin down.
  - Right arm: the two models' elbows are 2.0 % apart. Upper arm 10.2 deg out (models 8.5 / 12.0), forward 9.9 deg
    (models 4.4 / 15.4).
  - Left arm: 17.9 % apart (it's behind your mother): not used, default stance.
  - Forearms: wrists not trusted on either side: relaxed 15 deg elbow bend.
  - The torso is turned 1 deg and leans 9.5 deg toward the camera (camera height, step 2's business).
- `pose.py` now takes per-arm directions and an elbow bend. **Found on the way:** MakeHuman's starting pose has the
  elbows bent 46 deg, so every earlier "natural stance" had the hands ~27 cm in front of the hips. With 15 deg they hang
  beside the thighs, 7 cm clear. The old stance still reproduces bit for bit.
- `photo_compare.py`: the simulation is placed on the photo using your body only: both shoulders and the midpoint
  between the hips (0.22 cm residual). Hip width isn't used, because MediaPipe's hips sit ~30 % closer together than
  the rig's hip joints. The same lines are then measured on the photo and on a render. Colours are converted from the
  photo's Display P3 profile. Shirt pixels are judged against the shirt's own colour, so the blue cast of sky shade on
  your white tee still counts as shirt, and the boy's white tee beside you doesn't.
- The render's skin tone is taken from your cheeks, brightened by how much darker your shirt photographs than its real
  colour. Your face is in shade. A full colour correction from the shirt turned the skin orange (phones process faces
  separately), so only brightness is corrected.

**Your arms and the shirt.** The photo's right arm (10 deg out, 10 deg forward) left only 4.8 mm between arm and
torso, too little for the cloth (below), so the uncertain forward tilt was dropped. The arm ends 12.2 deg out with no
forward tilt: in this photo your stance is essentially the default 12 deg.

**Simulation vs photo**, Snow Peak S (sim minus photo; the mean and spread are over the five clean runs: default
stance, two noise seeds, 15 deg elbows, photo pose):

| measure | sim − photo | spread (sd) |
|---|---|---|
| neckline at the centre | 0.95 cm lower | 0.05 |
| right sleeve end, along the arm | 1.2 cm lower | 0.1 |
| right side just below the sleeve | −0.1 cm | 0.2 |
| right side at the waist | −0.4 cm | 1.1 (it flips between −1.2 and +0.9 with the folds) |
| hem at the centre | 2.3 cm lower | 0.3 |
| hem 8 cm to your right | 2.9 cm lower | 0.1 |
| your left side | not measured: your mother stands in front of it | |

Near the shoulders the simulation matches the photo to about 1 cm. The hem is 2.3–2.9 cm lower, repeatably and
evenly across the width, so it isn't your raised left arm (that would lift one side). Candidate causes this one photo
can't tell apart:
- the fabric (placeholder numbers, not your shirt's);
- your torso proportions (chest, waist and inseam are estimates; the inseam row below moves the hem 1-2 cm);
- where the shirt rides on your shoulders.

The second photo protocol (front, side, back, taped camera) separates them.

**What the noise runs showed.** A change that can't touch the shirt changed the drape: forearms bent 15 deg, never
closer than 12 mm to the cloth. Chest strain went 1.36 % -> 0.66 % and the side at waist height moved 1.9 cm, while
the hem moved 0.6 mm. `noise.py` repeats a run with every body vertex moved by 10 micrometres (seeded). Loose fabric
has many nearly equal ways to fold, and the arithmetic picks one, as a real shirt settles differently each time it's
put on. Five runs of the same Snow Peak S, same stance:

| run | hem m | chest strain % | chest ease cm | right side at 1.10 m cm | cloth inside the body |
|---|---|---|---|---|---|
| baseline | 0.844 | 1.36 | 8.6 | 15.0 | 0 |
| seed 1 | 0.844 | 1.21 | 9.2 | 17.0 | 0 |
| seed 2 | 0.847 | 1.44 | 9.1 | 16.4 | 3 (8.3 mm, left armpit) |
| seed 3 | 0.853 | 1.98 | 7.9 | 15.8 | 4 (8.8 mm, left armpit) |
| seed 4 | 0.844 | 0.73 | 8.1 | 15.9 | 0 |

- **Hem:** identical in every clean run. Chest strain (0.7-1.4 %), chest ease (8.1-9.2 cm) and the side at the waist
  (2 cm) depend on where folds land. One run is enough for the hem; not for those.
- **A defect: 2 runs in 5 trapped cloth in the left armpit**, and that lifted the hem 0.3 and 0.9 cm. Cause: lowering
  the arm makes the skin at the back of the armpit pass through the skin of the back. 21 body vertices end up inside
  the body, up to ~2 cm. There are 13-14 crossing triangle pairs at 12, 14 and 16 deg alike, none in the starting pose.
  Cloth that lands in that pocket can't get out. Widening the stance doesn't fix it; the posed body has to be repaired
  (next).
- The arm-to-torso gap matters too. Sensitivity runs put the cloth 14 mm into the armpit where the gap at 12 deg was
  5.0 mm (chest +3.2 cm) and 6.9 mm (inseam +3 cm). Arms now hang at least 8.6 mm clear of the torso:
  `2 x distance_min + 2 x fabric thickness + 1.5 mm`, the slack set by runs (8.19 mm let one point through). Your
  baseline (8.66 mm) is unchanged.

**How much do your estimated measurements matter?** One measurement changed at a time on the Snow Peak S. Chest
±3.2 cm is the error of guessing chest from height and weight. Read the strain column against the noise above
(0.7-1.4 %):

| change | hem vs crotch | chest strain | chest ease | arms |
|---|---|---|---|---|
| chest −3.2 cm | +0.2 cm | −1.28 pts (beyond the noise) | +3.5 cm | 12 deg |
| chest +3.2 cm | +0.1 cm | +0.04 pts (noise) | −0.8 cm | 14.25 deg (clearance) |
| inseam −3 cm | +0.8 cm | −0.68 pts (noise) | +0.1 cm | 12 deg |
| inseam +3 cm | −1.9 cm | −0.58 pts (noise) | +0.9 cm | 13 deg (clearance) |

Taping both matters:
- **Inseam** decides where the hem lands on you (±1-2 cm for ±3 cm).
- **Chest** decides how much room the chest has (up to 3.5 cm of ease).

None of these runs had cloth inside the body. The two "+" rows ran with the 8.1 mm version of the clearance rule.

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
| Collision quality 8 (and a 4 cm inner shell, which turned out to do nothing for cloth, round 5) | 2 | — |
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

1. **Repair the posed body at the armpit** (round 4): flatten the arm's flesh against the torso where they meet, so
   the posed body never passes through itself. Then rerun the noise test: 0 of 5 runs may trap cloth before the size
   table is rerun with it.
2. **Body tape measurements** with the protocol, inseam and chest first: inseam moves where the hem lands by 1-2 cm,
   chest moves the chest ease by up to 3.5 cm (round 4). Waist and hips are estimates too.
3. **Snow Peak details** still drafted from conventions: hem width, neck width, front neck drop. The neckline already
   lands within 1 cm of the photo, so these are small.
4. **Validation photos** in the Snow Peak (`inputs/photos/snowpeak_s/`): front, left side and back, natural stance
   (`out/body/body_pose.png`), head to feet, plain wall, taken by someone else about 3 m away at about 1.2 m height,
   both distances taped, original files. They answer what the family photo can't: why the hem sits 2-3 cm lower in
   the simulation. Then the same for a second shirt you own, measured flat the same way, as the held-out garment.
5. Fabric tests (`fitsim/README.md`): the fabric is still a placeholder and may be part of the hem gap.
6. With 4, step 7 runs for real. Getting it into the live app comes after it passes, and needs your go-ahead.
