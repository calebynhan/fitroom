"""Fabric -> solver units: run fabric.json's physical tests inside Blender's cloth solver and bisect its parameters
until the virtual test reads what the real one did. Calibrated at the garment's mesh resolution.

    .venv/bin/python fitsim/calibrate.py [--h 1.2] [--inputs inputs] [--out fitsim/out/calibration]
    blender -b -P fitsim/calibrate.py -- --h 1.2

Tests (all with gravity, same triangle lattice as the garment mesher):
  stretch   hanging strip (width and load from fabric.json, 20 cm gauge). The strip's own weight is set to 2x the test
            load: a self-weighted strip carries half its weight on average, so its mean strain equals the strain
            under the test load. Bisect Blender `tension` until the elongation matches. Blender cloth is isotropic:
            the course (crosswise) value is used, because chest fit depends on it; wale is reported, not modelled.
  bending   ASTM D1388 cantilever at the garment resolution. Jersey's bending length c (~1.2-1.6 cm) is about one mesh
            edge, so a 2c overhang can't be resolved; the overhang is 4c and the target is the tip-chord angle the
            heavy elastica predicts for l/c = 4 (solved here; the same solver gives ASTM's 41.5 deg at l/c = 2).
            Bisect Blender `bending` with the fabric's real weight. Course and wale combine as sqrt(Gc * Gw).
  friction  a cloth patch on an incline at atan(mu). Blender's cloth friction acts like drag, not static friction:
            even its maximum (80) creeps on a 10 deg slope, so it cannot be calibrated to mu. The maximum is used and
            the creep is reported.
Deterministic: fixed meshes, fixed frame counts, no randomness.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, INPUTS, cli_args, load_input, write_json, rel   # noqa: E402
import bl                                                                 # noqa: E402

G = 9.81
# Static drape depends only on stiffness / mass ratios, while Blender's damping does not scale with mass, so real
# per-vertex masses (~2e-5 kg) settle very slowly. Every solver run multiplies mass AND stiffness by LAMBDA (checked:
# identical static strain at lambda 1 and 100). Values in calibration.json "real_units" are per real mass.
LAMBDA = 1000.0


# ---------------------------------------------------------------------------------------------- lattice
def strip_mesh(w: float, L: float, h: float):
    """Triangular lattice on a w x L rectangle (metres) in the XZ plane, top edge at z = 0, hanging to -L.
    Rows every h*sqrt(3)/2; odd rows offset by h/2; both side edges straight."""
    ny = max(2, int(round(L / (h * math.sqrt(3) / 2)))) + 1
    zs = np.linspace(0, -L, ny)
    rows, V = [], []
    for j, z in enumerate(zs):
        n = max(1, int(round(w / h)))
        xs = np.linspace(0, w, n + 1)
        if j % 2:
            xs = np.concatenate([[0.0], 0.5 * (xs[:-1] + xs[1:]), [w]])
        rows.append(list(range(len(V), len(V) + len(xs))))
        V.extend([(x, 0.0, z) for x in xs])
    V = np.asarray(V)
    F = []
    for a, b in zip(rows[:-1], rows[1:]):      # zipper between two rows
        i = k = 0
        while i < len(a) - 1 or k < len(b) - 1:
            if k == len(b) - 1 or (i < len(a) - 1 and V[a[i + 1], 0] <= V[b[k + 1], 0]):
                F.append((a[i], b[k], a[i + 1])); i += 1
            else:
                F.append((a[i], b[k], b[k + 1])); k += 1
    return V, np.asarray(F), rows


# ---------------------------------------------------------------------------------------------- elastica
def elastica_chord_angle(l_over_c: float, n: int = 2000) -> float:
    """Heavy cantilever, clamped horizontal: theta'' = -(L - s) cos(theta), lengths in units of c (c^3 = G/W),
    theta'(L) = 0. Returns the angle (deg) below horizontal of the chord from the clamp edge to the tip."""
    L = l_over_c

    def shoot(k0):
        ds = L / n
        th, k, x, y = 0.0, k0, 0.0, 0.0
        for i in range(n):
            s = i * ds

            def f(s_, th_, k_):
                return k_, -(L - s_) * math.cos(th_)
            a1 = f(s, th, k); a2 = f(s + ds / 2, th + ds / 2 * a1[0], k + ds / 2 * a1[1])
            a3 = f(s + ds / 2, th + ds / 2 * a2[0], k + ds / 2 * a2[1]); a4 = f(s + ds, th + ds * a3[0], k + ds * a3[1])
            x += ds * math.cos(th); y -= ds * math.sin(th)
            th += ds / 6 * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0])
            k += ds / 6 * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1])
        return k, x, y
    lo, hi = 0.0, L * L          # theta'(0) bracket; theta'(L) decreases with k0... bisect on its sign
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        k_end, _, _ = shoot(mid)
        lo, hi = (mid, hi) if k_end < 0 else (lo, mid)
    _, x, y = shoot(0.5 * (lo + hi))
    return math.degrees(math.atan2(-y, x))


# ---------------------------------------------------------------------------------------------- tests
def tensile(T: float, w: float, L: float, h: float, load_n: float, frames: int = 220) -> float:
    """Mean strain of the hanging strip; T in real units (force does not involve mass, so no LAMBDA here)."""
    clamp = 2 * h
    V, F, rows = strip_mesh(w, L + clamp, h)
    bl.reset_scene()
    ob = bl.mesh_object("strip", V, F)
    pinned = [i for i, p in enumerate(V) if p[2] > -clamp + 1e-6]
    bl.vertex_group(ob, "pin", pinned)
    free = len(V) - len(pinned)
    mass = 2 * load_n / (G * free)
    bl.cloth(ob, frames, mass=mass, tension=T, compression=T, shear=T, bending=0.05 * T, quality=12, air=5.0,
             pin_group="pin", pin_stiffness=50.0, collision=False)
    co = bl.run(ob, frames)
    top = np.isclose(V[:, 2], V[pinned, 2].min())
    bot = np.isclose(V[:, 2], V[:, 2].min())
    L0 = V[top, 2].mean() - V[bot, 2].mean()
    L1 = co[top, 2].mean() - co[bot, 2].mean()
    return (L1 - L0) / L0


def cantilever(B: float, T: float, gsm: float, l: float, h: float, w: float = 0.025, frames: int = 220):
    clamp = 0.04
    V, F, rows = strip_mesh(w, l + clamp, h)
    V = np.stack([V[:, 0], -V[:, 2], np.zeros(len(V))], axis=1)    # horizontal in XY; y runs along the strip
    bl.reset_scene()
    ob = bl.mesh_object("strip", V, F)
    pinned = [i for i, p in enumerate(V) if p[1] < clamp + 1e-6]
    bl.vertex_group(ob, "pin", pinned)
    area = w * (l + clamp)
    mass = gsm / 1000.0 * area / len(V)
    bl.cloth(ob, frames, mass=mass * LAMBDA, tension=T * LAMBDA, compression=T * LAMBDA, shear=T * LAMBDA,
             bending=B * LAMBDA, quality=12, air=5.0, pin_group="pin", pin_stiffness=50.0, collision=False)
    co = bl.run(ob, frames)
    edge = np.isclose(V[:, 1], V[pinned, 1].max())
    tip = np.isclose(V[:, 1], V[:, 1].max())
    d = co[tip].mean(axis=0) - co[edge].mean(axis=0)
    return math.degrees(math.atan2(-d[2], d[1]))


def incline(friction: float, angle_deg: float, h: float, gsm: float, T: float, B: float, frames: int = 96) -> float:
    """Slide (m) of a 10 x 10 cm patch resting on a plane tilted by angle_deg."""
    bl.reset_scene()
    a = math.radians(angle_deg)
    R = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    V, F, _ = strip_mesh(0.10, 0.10, h)
    V = np.stack([V[:, 0] - 0.05, -V[:, 2] - 0.05, np.full(len(V), 0.003)], axis=1) @ R.T
    plane = bl.mesh_object("plane", np.array([[-0.3, -0.3, 0], [0.3, -0.3, 0], [0.3, 0.3, 0], [-0.3, 0.3, 0]]) @ R.T,
                           np.array([[0, 1, 2], [0, 2, 3]]))
    bl.collider(plane, thickness_outer=0.002, friction=friction, damping=0.5)
    ob = bl.mesh_object("patch", V, F)
    mass = gsm / 1000.0 * 0.01 / len(V)
    bl.cloth(ob, frames, mass=mass * LAMBDA, tension=T * LAMBDA, compression=T * LAMBDA, shear=T * LAMBDA,
             bending=B * LAMBDA, quality=10, air=1.0, distance_min=0.002)
    co = bl.run(ob, frames)
    down = R @ np.array([0, -1.0, 0])
    return float(((co - V) @ down).mean())


def elastica_c(theta_deg: float, l: float) -> float:
    """Bending length c whose heavy elastica gives this chord angle at overhang l (inverse of the above)."""
    lo, hi = 1.0, 4.6           # l/c bracket where the shooting solution is unique (angle rises with l/c)
    for _ in range(40):
        mid = 0.5 * (lo + hi)
        lo, hi = (mid, hi) if elastica_chord_angle(mid, 600) < theta_deg else (lo, mid)
    return l / (0.5 * (lo + hi))


def bisect_log(fn, target, lo, hi, iters, increasing):
    for _ in range(iters):
        mid = math.sqrt(lo * hi)
        val = fn(mid)
        if (val < target) == increasing:
            lo = mid
        else:
            hi = mid
    return math.sqrt(lo * hi)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--out", type=Path, default=OUT / "calibration")
    ap.add_argument("--h", type=float, default=1.2, help="mesh edge length, cm (must match the garment mesh)")
    ap.add_argument("--fabric", type=Path, default=None, help="a fabric.json to use instead of inputs/fabric.json")
    a = ap.parse_args(cli_args(argv))
    if a.fabric:
        fab, prov = json.loads(a.fabric.read_text()), {"file": rel(a.fabric), "placeholder": True,
                                                      "source": "preset (see the file)"}
    else:
        fab, prov = load_input("fabric.json", a.inputs)
    h = a.h / 100.0
    st = fab["stretch"]["course"]
    w, F = st["stripWidthCm"] / 100.0, st["loadN"]
    eps_target = st["elongationPct"] / 100.0
    T = bisect_log(lambda t: tensile(t, w, 0.20, h, F), eps_target, 1e-5, 10.0, 24, increasing=False)
    eps_got = tensile(T, w, 0.20, h, F)
    wale = fab["stretch"]["wale"]
    eps_wale_sim = tensile(T, wale["stripWidthCm"] / 100.0, 0.20, h, wale["loadN"])

    gsm = fab["massGsm"]
    cc, cw = fab["bendingLengthCm"]["course"], fab["bendingLengthCm"]["wale"]
    c = math.sqrt(cc ** 3 * cw ** 3) ** (1 / 3) / 100.0      # geometric mean of G (G ~ c^3)
    ratio = 4.0
    theta_target = elastica_chord_angle(ratio)
    theta_astm = elastica_chord_angle(2.0)
    B = bisect_log(lambda b: cantilever(b, T, gsm, ratio * c, h), theta_target, 1e-6, 1e-1, 26, increasing=False)
    # the discretised strip can snap between two shapes; keep whichever side of the jump is closer
    cands = [(abs(cantilever(b, T, gsm, ratio * c, h) - theta_target), b) for b in (B * 0.999, B * 1.001)]
    B = min(cands)[1]
    theta_got = cantilever(B, T, gsm, ratio * c, h)
    c_eff = elastica_c(theta_got, ratio * c)

    mu = fab["frictionCoefficient"]["value"]
    ang = math.degrees(math.atan(mu))
    fr = 80.0
    slide = incline(fr, ang, h, gsm, T, B)
    slide10 = incline(fr, 10.0, h, gsm, T, B)

    out = {
        "stage": "calibrate", "h_cm": a.h, "inputs": {"fabric.json": prov},
        "solver": "blender cloth (bpy %s), ANGULAR bending, triangle mesh" % __import__("bpy").app.version_string,
        "lambda": LAMBDA,
        "real_units": {"tension": T, "compression": T, "shear": T, "bending": B, "friction": fr,
                       "mass_kg_per_m2": gsm / 1000.0,
                       "note": "Blender parameters for the fabric's real mass; solver runs use mass, tension, "
                               "compression, shear and bending all times lambda (friction unchanged)"},
        "blender_at_lambda": {"tension": T * LAMBDA, "compression": T * LAMBDA, "shear": T * LAMBDA,
                              "bending": B * LAMBDA, "friction": fr, "mass_kg_per_m2": gsm / 1000.0 * LAMBDA},
        "tests": {
            "stretch_course": {"target_strain": eps_target, "sim_strain": eps_got, "load_n": F, "width_cm": w * 100},
            "stretch_wale_NOT_MODELLED": {"measured_strain": wale["elongationPct"] / 100.0,
                                          "sim_strain_isotropic": eps_wale_sim,
                                          "note": "Blender cloth is isotropic; lengthwise stretch uses the course value"},
            "bending": {"c_course_cm": cc, "c_wale_cm": cw, "c_used_cm": c * 100, "overhang_cm": ratio * c * 100,
                        "target_chord_deg": theta_target, "sim_chord_deg": theta_got,
                        "effective_c_cm": c_eff * 100, "c_error_pct": (c_eff / c - 1) * 100,
                        "elastica_check_lc2_deg": theta_astm, "astm_lc2_deg": 41.5,
                        "note": "at 1.2 cm edges the overhang has ~5 rows and the strip snaps between shapes around "
                                "the target; the closer side is kept and its effective bending length reported"},
            "friction_NOT_CALIBRATED": {"mu": mu, "incline_deg": ang, "blender_friction_used": fr,
                                        "creep_mm_in_4s_at_mu_angle": slide * 1000,
                                        "creep_mm_in_4s_at_10deg": slide10 * 1000,
                                        "note": "Blender cloth friction is drag-like; no value holds a patch still"},
        },
    }
    a.out.mkdir(parents=True, exist_ok=True)
    write_json(a.out / "calibration.json", out)
    print(f"tension {T:.4g} (strain {eps_got:.4f} vs {eps_target}), bending {B:.4g} (chord {theta_got:.2f} vs "
          f"{theta_target:.2f} deg; elastica at l/c=2: {theta_astm:.2f}, ASTM 41.5), friction {fr:.3g} "
          f"(not calibratable: creeps {slide*1000:.1f} mm at {ang:.1f} deg), c_eff {c_eff*100:.2f} cm vs {c*100:.2f} -> {rel(a.out / 'calibration.json')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
