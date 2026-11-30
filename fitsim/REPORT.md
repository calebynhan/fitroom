# Physics fit pipeline: results (2026-11-30)

Every number below is read from the stage outputs in `fitsim/out/` (`fitsim/summary.py` prints them).
**No input in `inputs/` existed**, so every result runs on labelled placeholders (list at the end). The pipeline is
built and verified as machinery; whether it matches reality is unknown until real inputs and photos arrive.

## Pass / fail at a glance

| Step | Result | One line |
|---|---|---|
| 1 Body | **PASS** | Every circumference within 0.02 cm of `body.json` (threshold 1 cm). On placeholder numbers. |
| 2 Garment spec | **BUILT; tracing NOT VERIFIED** | No panel photos, so the panels are drafted from UNIQLO's chart. The tracer passes its self-test on synthetic photos. Panels image sent for review. |
| 3 Simulation | **PASS** | Blender cloth: stitched, draped, welded seams, zero body penetration, per-vertex strain map. Stayed on Blender (see "Warp"). |
| 4 Sizes | **PASS** | All 8 sizes graded to the chart (worst error 0.0001 cm) and simulated. |
| 5 Checks | **PASS** | Two runs bitwise identical. XXS: chest strain 2.46 % vs 0.03 % for S; hem 5.2 cm higher. |
| 6 Validation | **BUILT; NOT RUN (no photos)** | Self-test on pseudo-photos passes: IoU 0.994 identity, hem error within 0.2 cm of truth. |
| 7 Tuning | **CANNOT EVALUATE: STOP** | Needs photos of two sizes. The self-test recovers a known fabric exactly, but that test is circular by design. |
| 8 Shortcut | **RAN; shortcut unusable for this item** | UNIQLO's flat-lay is styled (sides folded under): chest reads 22.7 cm narrow, length 9.7 cm long. |
| 9 Integration | **NOT STARTED** | Gated on step 7 passing and on your go-ahead. |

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
3. **Grow and settle:** the body grows back inside the garment with gravity on, then the garment settles (200 frames).

The rest shape is the flat pattern; after welding it's a 3-D shape whose edge lengths match the pattern to 0.07 %
on average (worst edge 2–7 %, where four seams meet). Strain is always measured against the flat pattern.

Size S:
- Hem 1.4 cm above the crotch.
- Chest ease 10.9 cm, measured on the draped garment.
- Chest strain +0.03 % (loose, as expected); strain concentrates where the dropped shoulder sits on the deltoid.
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

The penetration crept in during settling, under sustained tension, not during the grow phase. The fix was
collision settings, not a new solver, so I stayed on Blender. These are now the defaults for every run: about 2x
slower, ~7 min per size with 3–4 runs in parallel on 4 CPUs.

The shortcut garment's penetrations (below) turned out to be bugs in my photo estimator, not tightness. All eight
real sizes have zero penetration under both settings.

## 4. Sizes: PASS

`grade.py` applies the chart's differences to the base pattern's landmarks (industry grade rules; it never
redrafts, so it works on traced patterns too). The shoulder point and sleeve cap are solved so the shoulder
measurement and cap ease stay right. Worst |pattern − chart| over all sizes: 0.0001 cm. Grade nest:
`out/garment/grade_nest.png`.

| size | hem m | hem vs crotch cm | chest strain % | chest ease cm | strain p99 % | inside body |
|---|---|---|---|---|---|---|
| XXS | 0.908 | +6.7 | +2.46 | 3.8 | 47 | 0 |
| XS | 0.884 | +4.3 | +0.41 | 7.0 | 34 | 0 |
| **S** | 0.855 | +1.4 | +0.03 | 10.9 | 23 | 0 |
| M | 0.825 | −1.5 | +0.11 | 16.0 | 15 | 0 |
| L | 0.795 | −4.6 | +0.19 | 21.5 | 15 | 0 |
| XL | 0.772 | −6.8 | +0.12 | 29.1 | 10 | 0 |
| XXL | 0.772 | −6.9 | +0.04 | 36.1 | 7 | 0 |
| 3XL | 0.763 | −7.8 | +0.06 | 41.2 | 5 | 0 |

- XL and XXL hems match because the chart gives both a 77 cm length.
- Chest strain under ~0.2 % is noise for the loose sizes.
- Solver-setting sensitivity: changing the collision settings (above) moved hems by at most 0.7 cm (XS; earlier
  numbers in `out/prev_q10/`).

## 5. Checks: PASS

- **Determinism.** Body, garment mesh and simulation are all bitwise identical between independent runs. Both size
  S runs hash `62b74d7e…`; they ran under different CPU loads (one alongside three other simulations).
- **Smallest size vs mine.** XXS chest course strain 2.46 % > S 0.03 %, and the XXS hem is 5.23 cm higher, matching
  the chart's 5 cm length difference.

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
| S vs XXS | 0.806 | −5.48 (true −5.36) | −5.28 (true −5.10) |
| S vs M | 0.915 | +3.01 (true +3.06) | +2.78 (true +2.90) |

This checks camera, rendering, segmentation and the cm conversion, not the physics.
- IoU only moderately separates sizes (S vs M is still 0.915), so hem error is the sharper metric.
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
- It ran with the earlier collision settings (quality 10); same code path.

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

## Missing inputs (all of them)

| input | what was used instead |
|---|---|
| `inputs/body.json` | CLAUDE.md "Default body (Caleb)": 178 cm, 65 kg, chest 92, waist 75, hips 90, inseam 84 |
| `inputs/panels/` | pattern drafted from the size chart (no tracing) |
| `inputs/fabric.json` | typical 100 % cotton single jersey: 165 g/m², course 25 % / wale 8 % at 5 N on 5 cm, bending length 1.2 / 1.6 cm, μ 0.35 |
| `inputs/fabric.jpg` | procedural knit texture, UNIQLO colour 07 |
| `inputs/size_chart.json` | UNIQLO's published chart for E422992-000 (from catalog.json); my size S per CLAUDE.md |
| `inputs/photos/` | nothing: steps 6–7 only self-tested |

Formats and photo protocols: `fitsim/README.md`. Once files are in `inputs/`, `run.py all` re-runs everything,
and `run.py status` shows what's still a placeholder.
