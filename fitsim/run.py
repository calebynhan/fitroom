"""Run the fit pipeline end to end, or show which inputs are real and which are placeholders.

    .venv/bin/python fitsim/run.py status
    .venv/bin/python fitsim/run.py all [--jobs 3]       # every stage in order (skips 6-7 without photos)

Each stage is also its own script (see fitsim/README.md); this only calls them in order.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import OUT, ROOT, INPUTS, PLACEHOLDERS, load_input, rel   # noqa: E402

PY = sys.executable
INPUT_LIST = [("body.json", "json"), ("fabric.json", "json"), ("size_chart.json", "json"), ("fabric.jpg", "file"),
              ("panels", "dir"), ("photos", "dir")]


def status(inputs: Path) -> list[dict]:
    rows = []
    for name, kind in INPUT_LIST:
        p = inputs / name
        present = p.exists() and (kind != "dir" or any(p.iterdir()))
        if present:
            src = json.loads(p.read_text()).get("_fieldSources", {}) if p.suffix == ".json" else {}
            partly = any(w in str(v).lower() for v in src.values() for w in ("claude.md", "placeholder", "estimate"))
            rows.append({"input": rel(p), "status": "present" + (" (some fields are estimates: see _fieldSources)"
                                                                if partly else "")})
        elif kind == "json" and (PLACEHOLDERS / name).exists():
            src = json.loads((PLACEHOLDERS / name).read_text()).get("_source", "")
            rows.append({"input": rel(p), "status": "MISSING -> placeholder", "placeholder": rel(PLACEHOLDERS / name),
                         "source": src})
        else:
            fallback = {"fabric.jpg": "procedural jersey texture (garment.py)",
                        "panels": "pattern drafted from size_chart.json (pattern.draft_tee)",
                        "photos": "none: validation (6) and tuning (7) cannot run"}[name]
            rows.append({"input": rel(p), "status": "MISSING", "fallback": fallback})
    gdir = inputs / "garments"
    for g in sorted(gdir.glob("*.json")) if gdir.exists() else []:
        rows.append({"input": rel(g), "status": "present (measured garment)"})
    return rows


def sh(*args):
    print("+", " ".join(str(a) for a in args), flush=True)
    subprocess.run([PY, *map(str, args)], check=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["status", "all"])
    ap.add_argument("--inputs", type=Path, default=INPUTS)
    ap.add_argument("--jobs", type=int, default=3)
    a = ap.parse_args(argv)
    rows = status(a.inputs)
    for r in rows:
        extra = r.get("fallback") or r.get("placeholder")
        print(f"  {r['input']:<34} {r['status']}" + (f"  ({extra})" if extra else ""))
    if a.what == "status":
        return 0
    F = ROOT / "fitsim"
    sh(F / "fetch_assets.py")
    sh(F / "body.py", "--inputs", a.inputs)
    sh(F / "calibrate.py", "--inputs", a.inputs)
    sh(F / "garment.py", "--inputs", a.inputs)
    sh(F / "trace.py", "--selftest")
    sh(F / "grade.py", "--inputs", a.inputs)
    chart, _ = load_input("size_chart.json", a.inputs)
    sizes = list(chart["sizes"])

    def sim(s):
        out = OUT / "sim" / s
        subprocess.run([PY, F / "simulate.py", "--garment", OUT / "garment" / f"garment_{s}.json", "--out", out],
                       check=True, capture_output=True)
        subprocess.run([PY, F / "analyze.py", "--sim", out], check=True, capture_output=True)
        print(f"  simulated {s}", flush=True)
    with ThreadPoolExecutor(a.jobs) as ex:
        list(ex.map(sim, sizes + []))
    subprocess.run([PY, F / "simulate.py", "--garment", OUT / "garment" / f"garment_{chart['mySize']}.json",
                    "--out", OUT / "sim" / f"{chart['mySize']}_run2"], check=True, capture_output=True)
    sh(F / "check.py", "--inputs", a.inputs)
    sh(F / "validate.py", "--selftest")
    photos = a.inputs / "photos"
    if (photos / "camera.json").exists():
        held = sizes[sizes.index(chart["mySize"]) + 1]
        sh(F / "validate.py", "--size", chart["mySize"], "--photos", photos)
        sh(F / "tune.py", "--size", chart["mySize"], "--heldout", held, "--photos", photos)
    else:
        print("  photos missing: steps 6-7 evaluated only by their self-tests")
    sh(F / "shortcut.py", "--inputs", a.inputs)
    return 0


if __name__ == "__main__":
    sys.exit(main())
