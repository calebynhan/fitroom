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


def test_pose_per_arm_targets_and_elbow_bend():
    from pose import pose_body
    b = _body()
    names = list(b["bone_names"])
    v_scalar, _ = pose_body(b, {"arm_from_vertical_deg": 12})
    arms = {}
    for s in ("l", "r"):
        j = names.index(f"upperarm_{s}")
        d = b["bone_tails"][j] - b["bone_heads"][j]
        h = np.array([d[0], d[1], 0.0]) / np.hypot(d[0], d[1])
        arms[s] = {"upper_dir": (math.sin(math.radians(12)) * h - [0, 0, math.cos(math.radians(12))]).tolist()}
    v_dir, info = pose_body(b, {"arms": arms})
    assert np.abs(v_dir - v_scalar).max() < 1e-9          # a target in the arm's own vertical plane = the old stance
    assert info["l"]["upper_from"] == "photo"
    v_b, info = pose_body(b, {"arm_from_vertical_deg": 12, "elbow_bend_deg": 15})
    for s in ("l", "r"):
        assert abs(info[s]["elbow_bend_deg"] - 15) < 1e-6 and info[s]["elbow_rest_bend_deg"] > 40
    W = np.asarray(b["skin_weights"])
    fore = [i for i, n in enumerate(names) if n.split("_")[0] in ("lowerarm", "hand", "thumb", "index", "middle",
                                                                    "ring", "pinky")]
    still = W[:, fore].sum(axis=1) <= 1e-4
    assert np.abs(v_b[still] - v_scalar[still]).max() < 1e-12   # the bend moves only skin weighted to the forearm
    fw = np.array([0.2, -0.3, -0.93])
    _, info = pose_body(b, {"arm_from_vertical_deg": 12, "arms": {"r": {"upper_dir": None, "fore_dir": fw.tolist()}}})
    assert info["r"]["fore_from"] == "photo" and "fore_from" not in info["l"]


def test_arm_clearance_rule():
    from pose import pose_body, self_clearance
    b = _body()
    v0, _ = pose_body(b, {"arm_from_vertical_deg": 12})
    c0 = self_clearance(v0, b, "l")
    v1, i1 = pose_body(b, {"arm_from_vertical_deg": 12, "min_clearance_m": c0 - 1e-4})
    assert np.array_equal(v0, v1) and i1["l"]["raised_for_clearance_deg"] == 0      # already clear: untouched
    v2, i2 = pose_body(b, {"arm_from_vertical_deg": 12, "min_clearance_m": c0 + 0.003})
    for s in ("l", "r"):
        assert i2[s]["raised_for_clearance_deg"] > 0 and self_clearance(v2, b, s) >= c0 + 0.003 - 1e-9
    # a photo arm with an uncertain forward tilt gives up the tilt before it goes further out
    d = [-math.tan(math.radians(9)), -math.tan(math.radians(10)), -1.0]
    _, i3 = pose_body(b, {"arm_from_vertical_deg": 12, "min_clearance_m": c0,
                          "arms": {"r": {"upper_dir": d, "forward_uncertain": True}}})
    r = i3["r"]
    assert r["forward_reduced_deg"] > 0 and (r["forward_deg"] < 1e-6 or r["raised_for_clearance_deg"] == 0)


def test_armpit_contact_leaves_no_crossings():
    from pose import pose_body
    b = _body()
    _, raw = pose_body(b, {"arm_from_vertical_deg": 12, "armpit_contact": False})
    v, info = pose_body(b, {"arm_from_vertical_deg": 12})
    v_raw, _ = pose_body(b, {"arm_from_vertical_deg": 12, "armpit_contact": False})
    for s in ("l", "r"):
        assert raw[s]["armpit_skin_crossings"] > 0                  # the plain blend folds into the torso
        assert info[s]["armpit_skin_crossings"] == 0 and info[s]["armpit_contact"]["crossings_after"] == 0
    d = np.linalg.norm(v - v_raw, axis=1)
    sh_z = b["bone_heads"][list(b["bone_names"]).index("upperarm_l")][2]
    assert d.max() < 0.01 and d[v_raw[:, 2] > sh_z].max() < 1e-4    # under 1 cm; above the shoulder joint < 0.1 mm


def test_photo_alignment_and_arm_angles():
    from photo_compare import similarity, View
    from pose_from_photo import direction, angles
    rng = np.random.default_rng(0)
    src = rng.normal(size=(4, 2))
    th, s, t = 0.3, 2.5, np.array([10.0, -4.0])
    R = np.array([[math.cos(th), -math.sin(th)], [math.sin(th), math.cos(th)]])
    s2, R2, t2 = similarity(src, src @ (s * R).T + t)
    assert abs(s2 - s) < 1e-9 and np.allclose(R2, R) and np.allclose(t2, t)
    for side in ("l", "r"):
        a = angles(direction(10.0, 5.0, side), side)
        assert abs(a["outward_deg"] - 10) < 1e-9 and abs(a["forward_deg"] - 5) < 1e-9
    assert direction(10, 0, "l")[0] > 0 > direction(10, 0, "r")[0]       # outward = away from the body on each side
    v = View(0.0, 0.0, np.zeros(3), 100.0, np.eye(2), np.array([500.0, 1000.0]))
    assert np.allclose(v.px(np.array([[0.1, 0.0, 0.2]])), [[510.0, 980.0]])   # wearer's left -> image right, up -> up


def test_perspective_view():
    from photo_compare import View
    pivot = np.array([0.0, 0.0, 0.93])
    pts = np.array([[0.1, 0.0, 1.4], [-0.2, -0.15, 0.85], [0.0, 0.1, 1.1]])
    ortho = View(6.0, 0.0, pivot, 1.0, np.eye(2), np.zeros(2)).cam(pts)[0]
    far = View(6.0, 0.0, pivot, 1.0, np.eye(2), np.zeros(2), cam_h=1.55, dist=1e7).cam(pts)[0]
    assert np.ptp(far - ortho, axis=0).max() < 1e-6          # far away = orthographic up to a shift
    near = View(0.0, 0.0, pivot, 1.0, np.eye(2), np.zeros(2), cam_h=1.55, dist=3.0)
    # in the pivot's plane the scale is exact; a hem 19 cm nearer the camera and 0.7 m below it looks lower and bigger
    a, b = near.cam(np.array([[0.0, 0.0, 0.85], [0.0, -0.19, 0.85]]))[0]
    assert abs(a[1] - 0.70) < 1e-12 and abs(b[1] - 0.70 * 3.0 / 2.81) < 1e-12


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
