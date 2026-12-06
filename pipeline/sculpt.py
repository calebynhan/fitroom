from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class FaceStyle:
    neck_slim: float
    cheek_slim: float
    jaw_slim: float
    chin_forward: float
    chin_narrow: float
    underchin_back: float
    nose_narrow: float
    head_scale: float


STYLES = {
    "male": FaceStyle(neck_slim=0.08, cheek_slim=0.08, jaw_slim=0.0, chin_forward=0.003, chin_narrow=0.0,
                      underchin_back=0.008, nose_narrow=0.05, head_scale=0.98),
    "female": FaceStyle(neck_slim=0.16, cheek_slim=0.11, jaw_slim=0.12, chin_forward=0.001, chin_narrow=0.14,
                        underchin_back=0.007, nose_narrow=0.14, head_scale=0.93),
}


def _smooth(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def _bump(x: np.ndarray, lo: float, peak: float, hi: float) -> np.ndarray:
    return _smooth(lo, peak, x) * (1.0 - _smooth(peak, hi, x))


def displacement(co: np.ndarray, eye: np.ndarray, neck: np.ndarray, style: FaceStyle) -> np.ndarray:
    x, y, z = co[:, 0], co[:, 1], co[:, 2]
    ez, ey = eye[2], eye[1]
    ring = (np.abs(z - (neck[2] + 0.03)) < 0.012) & (np.abs(x) < 0.1)
    ncy = float(np.median(y[ring]))
    d = np.zeros_like(co)

    r = np.hypot(x, y - ncy)
    w_neck = _bump(z, neck[2] - 0.06, neck[2] + 0.03, ez - 0.10) * (1.0 - _smooth(0.065, 0.10, r))
    d[:, 0] -= style.neck_slim * w_neck * x
    d[:, 1] -= style.neck_slim * w_neck * (y - ncy)

    face = 1.0 - _smooth(ey + 0.05, ey + 0.09, y)
    w_cheek = _bump(z, ez - 0.14, ez - 0.07, ez - 0.015) * face
    d[:, 0] -= style.cheek_slim * w_cheek * x
    w_jaw = _bump(z, ez - 0.14, ez - 0.095, ez - 0.05) * _bump(y, ey + 0.0, ey + 0.05, ey + 0.10)
    d[:, 0] -= style.jaw_slim * w_jaw * x
    chin = _bump(z, ez - 0.145, ez - 0.11, ez - 0.075) * (1.0 - _smooth(0.02, 0.05, np.abs(x))) * face
    d[:, 0] -= style.chin_narrow * chin * x
    d[:, 1] -= style.chin_forward * chin
    sub = _bump(z, ez - 0.17, ez - 0.135, ez - 0.11) * (1.0 - _smooth(ncy - 0.04, ncy - 0.01, y))
    sub *= 1.0 - _smooth(0.03, 0.07, np.abs(x))
    d[:, 1] += style.underchin_back * sub
    nose = _bump(z, ez - 0.06, ez - 0.035, ez - 0.0) * (1.0 - _smooth(ey - 0.01, ey + 0.005, y))
    nose *= 1.0 - _smooth(0.02, 0.035, np.abs(x))
    d[:, 0] -= style.nose_narrow * nose * x

    pivot = np.array([0.0, ncy, ez - 0.13])
    w_head = _smooth(ez - 0.17, ez - 0.11, z)
    d += (style.head_scale - 1.0) * w_head[:, None] * ((co + d) - pivot)
    return d


def mannequin_chest(co: np.ndarray, smoothed: np.ndarray) -> np.ndarray:
    z0, height = co[:, 2].min(), np.ptp(co[:, 2])
    zr = (co[:, 2] - z0) / height
    d = np.zeros_like(co)
    radius = 0.012 * height
    for sign in (1.0, -1.0):
        band = (zr > 0.68) & (zr < 0.76) & (sign * co[:, 0] > 0.03 * height) & (sign * co[:, 0] < 0.08 * height)
        nipple = co[np.argmin(np.where(band, co[:, 1], np.inf))]
        w = 1.0 - _smooth(0.4 * radius, radius, np.linalg.norm(co - nipple, axis=1))
        d += w[:, None] * (smoothed - co)
    return d
