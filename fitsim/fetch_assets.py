"""Download the MakeHuman / MPFB2 assets the body stage needs (CC0) into assets/mpfb/, hash-locked.

    python fitsim/fetch_assets.py            # download what is missing, verify every file against assets.lock.json
    python fitsim/fetch_assets.py --relock   # (maintainer) rewrite the lock from what was downloaded

Source: github.com/makehumancommunity/mpfb2 (src/mpfb/data), served by raw.githubusercontent.com. The branch can move,
so each file's SHA-256 is pinned; a changed upstream file fails loudly instead of silently changing the body.
Numpy-free on purpose (stdlib only).
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "assets" / "mpfb"
LOCK = Path(__file__).resolve().parent / "assets.lock.json"
BASE_URL = "https://raw.githubusercontent.com/makehumancommunity/mpfb2/master/src/mpfb/data/"

MUSCLE = ("minmuscle", "averagemuscle", "maxmuscle")
WEIGHT = ("minweight", "averageweight", "maxweight")
# measure targets: (category folder, name stem); each has -decr and -incr
MEASURE = [
    ("torso", "measure-bust-circ"), ("torso", "measure-underbust-circ"), ("torso", "measure-waist-circ"),
    ("torso", "measure-hips-circ"), ("torso", "measure-shoulder-dist"), ("torso", "measure-napetowaist-dist"),
    ("torso", "measure-frontchest-dist"), ("torso", "torso-scale-depth"), ("torso", "torso-scale-horiz"),
    ("neck", "measure-neck-circ"), ("arms", "measure-upperarm-circ"), ("legs", "measure-thigh-circ"),
    ("legs", "measure-upperleg-height"), ("legs", "measure-lowerleg-height"),
]


def wanted() -> list[str]:
    files = ["3dobjs/base.obj", "rigs/standard/rig.game_engine.json", "rigs/standard/weights.game_engine.json"]
    files += [f"targets/macrodetails/{e}-male-young.target.gz" for e in ("african", "asian", "caucasian")]
    files += [f"targets/macrodetails/universal-male-young-{m}-{w}.target.gz" for m in MUSCLE for w in WEIGHT]
    files += [f"targets/macrodetails/height/male-young-{m}-{w}-{h}.target.gz"
              for m in MUSCLE for w in WEIGHT for h in ("minheight", "maxheight")]
    for cat, stem in MEASURE:
        files += [f"targets/{cat}/{stem}-decr.target.gz", f"targets/{cat}/{stem}-incr.target.gz"]
    return files


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--relock", action="store_true")
    args = ap.parse_args()
    lock = json.loads(LOCK.read_text()) if LOCK.exists() else {}
    out, bad = {}, []
    for rel in wanted():
        dst = DEST / rel
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(BASE_URL + rel, timeout=60) as r:
                data = r.read()
            if rel.endswith(".gz"):
                gzip.decompress(data)   # must be a real gzip, not an HTML error page
            dst.write_bytes(data)
        h = sha256(dst)
        out[rel] = h
        if not args.relock and lock.get(rel) not in (None, h):
            bad.append(rel)
    if args.relock or not LOCK.exists():
        LOCK.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
        print(f"locked {len(out)} files -> {LOCK.relative_to(ROOT)}")
    missing = [r for r in wanted() if r not in lock] if lock and not args.relock else []
    if bad or missing:
        print("hash mismatch (upstream changed?):", bad, "not in lock:", missing, file=sys.stderr)
        return 1
    print(f"ok: {len(out)} files in {DEST.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
