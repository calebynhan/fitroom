"""Fast checks of the pure parts of fitsim (no Blender runs): .venv/bin/python -m pytest fitsim/tests -q"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import pattern as P                      # noqa: E402
from analyze import triangle_strain, weld  # noqa: E402
from measure import Mesh, slice_loops, girth  # noqa: E402

CHART = json.loads((Path(__file__).resolve().parent.parent / "placeholders" / "size_chart.json").read_text())


@pytest.mark.parametrize("size", list(CHART["sizes"]))
def test_draft_measures_back_to_chart(size):
    row = CHART["sizes"][size]
    m = P.measure_pattern(P.draft_tee(row, size))
    for k in ("chestCm", "lengthCm", "shoulderCm", "sleeveCm"):
        assert abs(m[k] - row[k]) < 0.05, (k, m[k], row[k])


def test_seam_orientation_and_lengths():
    pat = P.draft_tee(CHART["sizes"]["S"], "S")
    for s in pat["seams"]:
        a, b = P.edge_ref(pat, s["a"]), P.edge_ref(pat, s["b"])
        if ".cap_" not in s["a"]:
            assert abs(P.polylen(a) - P.polylen(b)) < 0.05
    for p in pat["panels"]:          # every panel CCW seen from outside
        o = np.asarray(p["outline"])
        assert 0.5 * np.sum(o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1]) > 0


@pytest.mark.parametrize("size", ["XXS", "M", "3XL"])
def test_grading_hits_the_chart(size):
    from grade import grade
    base = P.draft_tee(CHART["sizes"]["S"], "S")
    m = P.measure_pattern(grade(base, CHART["sizes"]["S"], CHART["sizes"][size], size))
    for k in ("chestCm", "lengthCm", "shoulderCm", "sleeveCm"):
        assert abs(m[k] - CHART["sizes"][size][k]) < 0.05


def test_mesh_pairs_seams_one_to_one():
    pat = P.draft_tee(CHART["sizes"]["S"], "S")
    m = P.mesh_pattern(pat, 1.2)
    for s in pat["seams"]:
        assert len(m["edge_vids"][s["a"]]) == len(m["edge_vids"][s["b"]])
    e = np.linalg.norm(np.diff(m["rest_cm"][m["faces"]][:, [0, 1, 2, 0]], axis=1), axis=2)
    assert 0.6 < np.median(e) < 1.6


def test_strain_zero_at_rest_and_exact_for_stretch():
    pat = P.draft_tee(CHART["sizes"]["S"], "S")
    m = P.mesh_pattern(pat, 2.0)
    r = m["rest_cm"] / 100.0
    flat = np.stack([r[:, 0], np.zeros(len(r)), r[:, 1]], axis=1)
    st = triangle_strain(m["rest_cm"], flat, m["faces"])
    assert np.abs(st["course"]).max() < 1e-9 and np.abs(st["max"]).max() < 1e-9
    st = triangle_strain(m["rest_cm"], flat * [1.1, 1, 1], m["faces"])
    assert np.allclose(st["course"], 0.1) and np.allclose(st["wale"], 0.0, atol=1e-9)


def test_weld_merges_pairs():
    v = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1.0, 0, 0.02]])
    vw, fw, vmap = weld(v, np.array([[0, 1, 2]]), np.array([[1, 3]]))
    assert len(vw) == 3 and vmap[1] == vmap[3] and np.allclose(vw[vmap[1]], [1, 0, 0.01])


def test_elastica_reproduces_astm():
    pytest.importorskip("bpy")
    from calibrate import elastica_chord_angle, elastica_c
    assert abs(elastica_chord_angle(2.0) - 41.5) < 0.1
    assert abs(elastica_c(77.17, 4.0) - 1.0) < 0.01


def test_girth_of_a_cylinder():
    n, r = 64, 0.15
    th = np.linspace(0, 2 * np.pi, n, endpoint=False)
    zs = np.array([0.0, 1.0])
    v = np.array([[r * math.cos(t), r * math.sin(t), z] for z in zs for t in th])
    f = []
    for i in range(n):
        a, b, c, d = i, (i + 1) % n, n + i, n + (i + 1) % n
        f += [[a, b, d], [a, d, c]]
    loops = slice_loops(v, Mesh(np.array(f), len(v)), np.array([0, 0, 0.5]), np.array([0, 0, 1.0]))
    assert len(loops) == 1 and abs(girth(loops[0]) - 2 * n * r * math.sin(math.pi / n)) < 1e-9


def _body():
    p = Path(__file__).resolve().parent.parent / "out" / "body" / "body.npz"
    if not p.exists():
        pytest.skip("run fitsim/body.py first")
    return dict(np.load(p))


def test_pose_reaches_angle_and_keeps_shoulder_line():
    from pose import pose_body, self_clearance
    b = _body()
    v1, info = pose_body(b, {"arm_from_vertical_deg": 12})
    v0 = b["v"]
    for side in ("l", "r"):
        assert abs(info[side]["to_deg"] - 12) < 1e-9 and info[side]["rotated_deg"] > 20
    near_neck = (np.abs(v0[:, 0]) > 0.08) & (np.abs(v0[:, 0]) < 0.18) & (v0[:, 2] > 1.4)
    assert abs(v1[near_neck, 2].max() - v0[near_neck, 2].max()) < 0.001     # the shoulder line doesn't rise
    assert self_clearance(v1, b, "l") > 0.005          # room for two layers of fabric at 2.5 mm collision margin each
    v_same, _ = pose_body(b, {})
    assert np.array_equal(v_same, v0)


def test_measured_garment_conversion():
    from measured import chart_row, rules
    g = {"name": "x", "size": "S", "measuredFlat": {"chestCm": 52, "lengthCm": 70, "shoulderCm": 46,
                                                   "sleeveFromShoulderSeamCm": 21, "sleeveOpeningFlatCm": 17}}
    row = chart_row(g)
    assert row == {"chestCm": 104, "lengthCm": 70, "shoulderCm": 46, "sleeveCm": 44.0}
    r, measured, assumed = rules(g, row)
    assert "sleeveOpeningFlatCm" in measured and "cuff_taper" in r and "armhole_depth" in assumed
    m = P.measure_pattern(P.draft_tee(row, "x", r))
    assert abs(m["chestCm"] - 104) < 0.05 and abs(m["sleeveCm"] - 44) < 0.05
