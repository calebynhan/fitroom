# fitsim: deterministic, physics-based fit for one garment on one body

The fit comes from geometry and cloth simulation (Blender's cloth solver), never from an image model, so the
same inputs give the same mesh on every run (checked bitwise; see `out/check/check.json`). Results and pass/fail
per step: [REPORT.md](REPORT.md).

## Setup (free, open source only)

```bash
python3 -m venv .venv
```

```bash
.venv/bin/pip install bpy==5.3.0 numpy scipy pillow opencv-python-headless
```

```bash
.venv/bin/python fitsim/fetch_assets.py
```

`bpy` is Blender 5.3 as a Python module (same cloth solver as the `blender` binary). The Blender stages
(`calibrate.py`, `simulate.py`) only need numpy, so they also run as `blender -b -P fitsim/simulate.py -- --garment ...`.
`fetch_assets.py` downloads the MakeHuman / MPFB2 base mesh, targets and rig (CC0) into `assets/mpfb/` and checks
every file against `assets.lock.json`.

## Stages

Each stage reads files and writes files under `fitsim/out/`, so any stage can be rerun on its own.
`.venv/bin/python fitsim/run.py all` runs them in order; `run.py status` shows which inputs are real.
Unit tests: `.venv/bin/python -m pytest fitsim/tests -q`. Numbers for the report: `fitsim/summary.py`.

| Step | Script | Reads | Writes |
|---|---|---|---|
| 1 Body | `body.py` | `body.json` | `out/body/body.glb`, `body.npz` (mesh, landmarks, MPFB bones + skin weights), `body_report.json`, `body.png` |
| Fabric to solver units | `calibrate.py` (Blender) | `fabric.json` | `out/calibration/calibration.json` |
| 2 Garment spec | `garment.py` (+ `trace.py`, `pattern.py`) | `panels/` or the size chart, `fabric.json`, `fabric.jpg`, calibration | `out/garment/garment_<size>.json`, `_mesh.npz`, `_panels.png`, `fabric_texture.png` |
| 2 Tracer self-test | `trace.py --selftest` | (synthetic photos) | `out/trace_selftest/` |
| 3 Simulation | `simulate.py` (Blender), then `analyze.py` | `body.npz`, `garment_<size>.json` | `out/sim/<size>/sim.npz`, `draped.glb`, `draped_strain.glb`, `draped.npz` (per-vertex strain), `strain_map.png`, `drape.png`, `analysis.json` |
| 4 Sizes | `grade.py`, then simulate + analyze each | base garment + size chart | `out/garment/garment_<size>.json` for every size, `grading_report.json`, `grade_nest.png` |
| 5 Checks | `check.py` | everything above + a second run of your size | `out/check/check.json` |
| 6 Validation | `validate.py --size S` (`--selftest` without photos) | `photos/` | `out/validate/<size>/overlay_*.png`, `validation.json` |
| 7 Tuning | `tune.py --size S --heldout M` (`--selftest` without photos) | `photos/` | `out/tune/tune_report.json` |
| Tight-fit stress test | `stress.py` | base garment | `out/stress/` (hypothetical 86 cm chest) |
| Measured garment | `measured.py` | `garments/<id>.json` | `out/garment/garment_<id>.json`, `out/sim/<id>/` |
| 8 Shortcut | `shortcut.py` | UNIQLO product photo, size chart, composition | `out/shortcut/` (estimate, pattern, sim, `shortcut_vs_main.json`) |
| Pose from a photo | `pose_from_photo.py PHOTO --name <n>` | a photo of you (read, never stored) | `out/pose/<n>.json` (arm directions, trusted joints, landmark pixels) |
| Photo comparison | `photo_compare.py PHOTO --pose ... --sim ...` | photo, pose.json, a simulation | `out/photo/<n>/compare.json` (+ overlay / side-by-side images, gitignored) |
| Photo comparison self-test | `photo_selftest.py [--sim ...] [--lean/--cam-height --cam-dist]` | a simulation | `out/photo_selftest/<n>/selftest.json` (what the comparison reports on a render of the simulation itself, truth 0; the render's landmarks, for `photo_compare.py --anchors-from`) |
| Noise test | `noise.py` | a garment | `out/noise/<id>/noise.json` (spread of every metric over 10-micrometre body jitter) |

## Inputs (`inputs/`, at the repo root)

Missing inputs fall back to clearly labelled placeholders in `fitsim/placeholders/` (every report records which).

- **body.json**: `{"heightCm", "weightKg", "chestCm", "waistCm", "hipsCm", "inseamCm"}`, optional `neckCm`,
  `upperArmCm`, `thighCm`, `shoulderBreadthCm`. Tape-measured: chest at nipple level under the arms, natural waist
  (narrowest), hips at the fullest point of the seat, inseam = crotch to floor barefoot. Shoulder breadth: arms hanging
  relaxed, a helper holds two hardcover books upright against the outside of your upper arms at their widest, and
  measures between the books. It matters for a T-shirt (where the shoulder seam sits, how the sleeves hang); without it
  the body has MakeHuman's average shoulders.
- **garments/<id>.json** (a garment you own, measured flat): `{"name", "size", "measuredFlat": {"chestCm" (across,
  2.5 cm below the armpits), "lengthCm" (back neck seam to hem), "shoulderCm" (seam to seam across the back),
  "sleeveFromShoulderSeamCm"}}`, and when you can: `bicepFlatCm` (sleeve width at the underarm), `sleeveOpeningFlatCm`,
  `armholeFlatCm` (end of the shoulder seam straight to the armpit seam point), `hemFlatCm`, `neckWidthCm` (neck seam to
  neck seam), `frontNeckDropCm`. `fitsim/measured.py inputs/garments/<id>.json` drafts and simulates it.
- **size_chart.json**: `{"garment", "units": "cm", "mySize": "S", "sizes": {"S": {"chestCm", "lengthCm",
  "shoulderCm", "sleeveCm"}, ...}}`: garment measurements (chest = full circumference, length = centre back neck to
  hem, shoulder along the shoulder seams and across the back neck, sleeve from centre back neck to the sleeve hem).
- **fabric.json**: results of four home tests:
  - `massGsm`: weigh a 10 x 10 cm square; grams x 100.
  - `stretch.course` / `stretch.wale`: a 5 cm wide strip with 20 cm between two marks; hang `loadN`
    (0.51 kg = 5 N) and measure `elongationPct`.
  - `bendingLengthCm.course` / `.wale`: ASTM D1388 cantilever, half the overhang at which the tip touches a
    41.5 degree incline.
  - `frictionCoefficient.value`: tan of the incline angle at which a fabric-covered block starts to slide on skin.
  - `textureWidthCm`: the real width shown in `fabric.jpg`.
- **fabric.jpg**: the fabric face, flat, evenly lit, filling the frame (a ruler in the shot lets you fill in
  `textureWidthCm`).
- **panels/**: `front.jpg`, `back.jpg`, `sleeve.jpg` (or `sleeve_l.jpg` + `sleeve_r.jpg`): each panel flat, right side
  up, on a plain contrasting background, a millimetre ruler flat beside it (ticks at least 4 px apart; a phone photo
  framing a 70 cm panel gives ~45 px/cm), camera straight overhead. Optional `scale.json`
  `{"front": {"px_per_cm": 44.1}}` overrides the ruler. Check `out/garment/garment_<size>_panels.png` after tracing.
- **photos/** (never committed): `<size or garment id>/front.jpg`, `side.jpg` (your left side), `back.jpg` wearing
  it, in the simulation's stance (`out/body/body_pose.png`: arms hanging relaxed about a hand's width from the thighs,
  i.e. 12 degrees from vertical, palms in, feet hip-width), alone, head to feet in frame, plain background, original
  photos; at least two garments or sizes (one held out for step 7). `camera.json`: `{"views": {"front": {"distance_m": 3.0, "height_m": 1.2,
  "focal_mm_35": 26}, ...}}`, tape-measured (lens to the body's centre line on the floor, lens height), camera level.
  Optional `<size>/<view>_mask.png` (white = garment) and `<view>_person.png` (white = you) make validation robust.

## Solver notes

- Pose: the drape happens in MakeHuman's A-pose (arms 41 deg out), then the arms lower to a natural stance (12 deg from
  vertical, the default; per-arm directions and an elbow bend from a photo, `pose_from_photo.py`) while the cloth keeps
  simulating (`pose.py`). An arm hangs at least `2 x distance_min + 2 x fabric thickness + 1.5 mm` clear of the torso,
  or the cloth between them is pushed into the body. Elbows bend 15 deg (MakeHuman's rest pose bends them 46 deg, hands
  in front of the hips).
- Armpit: points below the shoulder joint swing toward the body as the arm comes down, so blended skinning sweeps the
  inner arm into the side of the chest and leaves a pocket that traps cloth. `pose.armpit_contact` pushes the arm skin
  back onto the chest wall (only vertices of faces that cross it, out of the faces they cross; at most ~6 mm), so the
  posed body never passes through itself. The arms lower over 240 frames: in 120 the closing crease at the back of the
  armpit still trapped cloth in 1 of 5 noise runs; in 240, none of 5 (lower friction made it worse). Every simulation
  is still checked for cloth inside the body and retried with the next noise seed if it has any (`sim.json` "attempts"). Each arm turns about its shoulder joint by its
  skin weight times the angle, faded out on the neck side of the joint (otherwise the trapezius rose 6-7 mm and lifted
  the shirt). `{"pose": null}` keeps the A-pose.
- Blender cloth is isotropic: stretch uses the crosswise (course) test because chest fit depends on it. The wale
  test is reported, not modelled.
- All solver runs scale mass and stiffness together by lambda = 1000 (static drape depends only on their ratio;
  Blender's damping does not scale with mass, so real per-vertex masses settle very slowly). Checked: identical
  static strain at lambda 1 and 100.
- Blender's `tension = 1` is a 2-D stretch modulus of about 1.1e5 N/m at 1.2 cm edges: calibrate, never guess.
- Blender cloth friction acts like drag, so it can't be calibrated to a friction coefficient; the maximum (80) is used.
- Collision: quality 30, collision quality 12, 3 mm margins. (The collider's "inner thickness" does nothing for cloth:
  Blender uses it for soft bodies only; a run with 1 cm instead of 4 cm is bit-for-bit identical.) Weaker settings let a tight sleeve creep
  into the arm while settling (`stress.py`: 86 cm chest, 153 vertices inside the body at quality 10; none now).
- Noise: loose fabric settles into one of many nearly equal fold patterns, so chest strain, chest ease and the side at
  the waist vary between runs that differ only in arithmetic (`noise.py`); the hem doesn't. Compare runs against that
  spread.
- Seams: Blender's sewing springs are only as stiff as the fabric (seams gaped 9-13 mm), so the garment is sewn
  unwelded around a shrunk body, then welded. The welded rest shape is a 3-D shape whose edge lengths match the
  pattern (residual reported per run); strain is always measured against the flat pattern.
