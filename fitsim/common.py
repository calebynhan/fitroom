"""Shared helpers for the fit pipeline: paths, inputs with labelled placeholders, deterministic JSON, GLB writer.

Every stage is a script that reads files and writes files. Stages that need Blender run either as
`blender -b -P fitsim/<stage>.py -- <args>` or with Blender-as-a-module (`.venv/bin/python fitsim/<stage>.py <args>`);
`cli_args()` handles both. This module only needs numpy (bundled with Blender).
"""
from __future__ import annotations

import hashlib
import json
import struct
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
FITSIM = ROOT / "fitsim"
INPUTS = ROOT / "inputs"
PLACEHOLDERS = FITSIM / "placeholders"
OUT = FITSIM / "out"
ASSETS = ROOT / "assets"


def cli_args(argv: list[str] | None = None) -> list[str]:
    """Arguments after `--` when run inside Blender (`blender -b -P x.py -- a b`), else sys.argv[1:]."""
    argv = sys.argv if argv is None else argv
    return argv[argv.index("--") + 1:] if "--" in argv else argv[1:]


# ---------------------------------------------------------------------------------------------- inputs
def load_input(name: str, inputs: Path = INPUTS) -> tuple[dict, dict]:
    """Load inputs/<name> (JSON). If it is missing, load fitsim/placeholders/<name> and say so.

    Returns (data, provenance). provenance = {"file", "placeholder": bool, "source"}; every stage copies it into
    its report so a placeholder can never pass for a measurement."""
    real = inputs / name
    if real.exists():
        return json.loads(real.read_text()), {"file": str(real.relative_to(ROOT)), "placeholder": False,
                                               "source": "user input"}
    ph = PLACEHOLDERS / name
    if not ph.exists():
        raise FileNotFoundError(f"{real} is missing and there is no placeholder {ph}")
    data = json.loads(ph.read_text())
    return data, {"file": str(ph.relative_to(ROOT)), "placeholder": True,
                  "source": data.get("_source", "placeholder"), "missing": str(real.relative_to(ROOT))}


def input_path(name: str, inputs: Path = INPUTS) -> tuple[Path | None, dict]:
    """A non-JSON input (fabric.jpg, panels/, photos/): its path if present, else None + provenance."""
    p = inputs / name
    if p.exists() and (p.is_file() or any(p.iterdir())):
        return p, {"file": str(p.relative_to(ROOT)), "placeholder": False, "source": "user input"}
    return None, {"file": None, "placeholder": True, "missing": str(p.relative_to(ROOT))}


# ---------------------------------------------------------------------------------------------- output
def _round(o, nd=6):
    if isinstance(o, float):
        return round(o, nd)
    if isinstance(o, dict):
        return {k: _round(v, nd) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_round(v, nd) for v in o]
    if isinstance(o, np.generic):
        return _round(o.item(), nd)
    if isinstance(o, np.ndarray):
        return _round(o.tolist(), nd)
    return o


def write_json(path: Path, data, nd: int = 6) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(_round(data, nd), indent=1, sort_keys=False) + "\n")


def array_hash(*arrays: np.ndarray) -> str:
    h = hashlib.sha256()
    for a in arrays:
        a = np.ascontiguousarray(a)
        h.update(str(a.dtype).encode() + str(a.shape).encode())
        h.update(a.tobytes())
    return h.hexdigest()


def rel(p: Path) -> str:
    try:
        return str(Path(p).resolve().relative_to(ROOT))
    except ValueError:
        return str(p)


# ---------------------------------------------------------------------------------------------- geometry
def vertex_normals(v: np.ndarray, f: np.ndarray) -> np.ndarray:
    fn = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n = np.zeros_like(v)
    for k in range(3):
        np.add.at(n, f[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def zup_to_gltf(v: np.ndarray) -> np.ndarray:
    """Pipeline space is Blender's: metres, Z up, the body faces -Y. glTF is Y up, faces +Z."""
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], axis=1)


def write_glb(path: Path, meshes: list[dict]) -> None:
    """Minimal glTF 2.0 binary writer. Each mesh: {name, v (n,3) Z-up metres, f (m,3), optional
    color (n,3|4 floats 0..1), uv (n,2), image (PNG bytes, base color texture), base_color (4,), double_sided}."""
    bin_chunks: list[bytes] = []
    views, accessors, gl_meshes, nodes, materials, images, textures, samplers = [], [], [], [], [], [], [], []
    offset = 0

    def add_view(data: bytes, target: int | None):
        nonlocal offset
        pad = (-len(data)) % 4
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(data), **({"target": target} if target else {})})
        bin_chunks.append(data + b"\0" * pad)
        offset += len(data) + pad
        return len(views) - 1

    def add_acc(arr: np.ndarray, ctype: int, typ: str, target: int | None, minmax: bool = False):
        vi = add_view(arr.tobytes(), target)
        acc = {"bufferView": vi, "componentType": ctype, "count": int(arr.shape[0]), "type": typ}
        if minmax:
            acc["min"] = arr.min(axis=0).tolist()
            acc["max"] = arr.max(axis=0).tolist()
        accessors.append(acc)
        return len(accessors) - 1

    for m in meshes:
        v = zup_to_gltf(np.asarray(m["v"], np.float64)).astype(np.float32)
        f = np.asarray(m["f"], np.uint32)
        n = zup_to_gltf(vertex_normals(np.asarray(m["v"], np.float64), f)).astype(np.float32)
        attrs = {"POSITION": add_acc(v, 5126, "VEC3", 34962, True), "NORMAL": add_acc(n, 5126, "VEC3", 34962)}
        if m.get("color") is not None:
            c = np.asarray(m["color"], np.float32)
            attrs["COLOR_0"] = add_acc(c, 5126, "VEC4" if c.shape[1] == 4 else "VEC3", 34962)
        if m.get("uv") is not None:
            attrs["TEXCOORD_0"] = add_acc(np.asarray(m["uv"], np.float32), 5126, "VEC2", 34962)
        idx = add_acc(f.reshape(-1), 5125, "SCALAR", 34963)
        mat = {"name": m["name"], "doubleSided": bool(m.get("double_sided", False)),
               "pbrMetallicRoughness": {"baseColorFactor": list(m.get("base_color", (0.8, 0.8, 0.8, 1.0))),
                                        "metallicFactor": 0.0, "roughnessFactor": 0.9}}
        if m.get("image") is not None:
            iv = add_view(m["image"], None)
            images.append({"bufferView": iv, "mimeType": "image/png"})
            if not samplers:
                samplers.append({"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497})
            textures.append({"source": len(images) - 1, "sampler": 0})
            mat["pbrMetallicRoughness"]["baseColorTexture"] = {"index": len(textures) - 1}
        materials.append(mat)
        gl_meshes.append({"name": m["name"], "primitives": [{"attributes": attrs, "indices": idx,
                                                             "material": len(materials) - 1}]})
        nodes.append({"name": m["name"], "mesh": len(gl_meshes) - 1})

    gltf = {"asset": {"version": "2.0", "generator": "fitroom fitsim"}, "scene": 0,
            "scenes": [{"nodes": list(range(len(nodes)))}], "nodes": nodes, "meshes": gl_meshes,
            "materials": materials, "accessors": accessors, "bufferViews": views,
            "buffers": [{"byteLength": offset}]}
    if images:
        gltf.update(images=images, textures=textures, samplers=samplers)
    js = json.dumps(gltf, separators=(",", ":")).encode()
    js += b" " * ((-len(js)) % 4)
    binary = b"".join(bin_chunks)
    total = 12 + 8 + len(js) + 8 + len(binary)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, total))
        fh.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        fh.write(struct.pack("<II", len(binary), 0x004E4942) + binary)
