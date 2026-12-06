import type { Body } from '../photos/body';
import { changedMask } from './composite';
import { followFabric, garmentParts, measureHem, shadeOf, shadowOf, TUCK_SHARE } from './hemLock';

export function bodyInBox(body: Body, box: { x: number; y: number; w: number; h: number }, photoWidth: number, photoHeight: number): Body {
  return body.map((p) => ({ ...p, x: (p.x * photoWidth - box.x) / box.w, y: (p.y * photoHeight - box.y) / box.h }));
}

const GAP = 3;
const SIDE_REACH = 0.08;

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

export function topKeep(photo: Uint8ClampedArray, wearing: Uint8ClampedArray, w: number, h: number, body: Body): Float32Array | null {
  const hem = measureHem(photo, wearing, w, h, body);
  if (!hem || body.length < 33) return null;
  const shoulders = ((body[11].y + body[12].y) / 2) * h;
  const hips = ((body[23].y + body[24].y) / 2) * h;
  const len = hips - shoulders;
  if (!(len > 10) || hem.row < hips - TUCK_SHARE * len) return null;
  const changed = changedMask(photo, wearing, w, h);
  const parts = garmentParts(photo, wearing, w, h, body);
  const x0 = Math.max(0, Math.ceil(hem.x0));
  const x1 = Math.min(w - 1, Math.floor(hem.x1));
  const from = Math.max(1, Math.round(hem.row - 0.2 * len));
  const limit = Math.min(h - 1, Math.round(hem.row + 0.01 * h));
  const far = Math.min(h - 1, Math.round(hem.row + SIDE_REACH * len));
  const edges: number[] = [];
  const past: boolean[] = [];
  const onTop = (x: number, y: number) => changed[y * w + x] || (parts !== null && y <= hem.row && shadeOf(wearing, (y * w + x) * 4, parts.col));
  for (let x = x0; x <= x1; x += 1) {
    let y = from;
    while (y < from + 4 && !onTop(x, y)) y += 1;
    if (!onTop(x, y)) {
      edges.push(NaN);
      past.push(false);
      continue;
    }
    const c = [0, 1, 2].map((k) => wearing[(y * w + x) * 4 + k]);
    let last = y;
    let kept = y;
    let theirs = false;
    for (let yy = y + 1; yy <= far && yy - last <= GAP; yy += 1) {
      const i = yy * w + x;
      let on = false;
      if ((changed[i] || yy <= hem.row) && followFabric(wearing, i * 4, c)) on = true;
      else if ((changed[i] && parts?.grown(x, yy)) || (parts !== null && yy <= hem.row && shadeOf(wearing, i * 4, parts.col))) {
        on = true;
        for (let k = 0; k < 3; k += 1) c[k] = wearing[i * 4 + k];
      }
      if (!on) continue;
      last = yy;
      if (yy > hem.row && parts !== null && shadeOf(photo, i * 4, parts.col)) theirs = true;
      if (!theirs) kept = yy;
    }
    edges.push(Math.min(kept, limit));
    past.push(far > limit && last >= far);
  }
  const mostlyPast = (i: number, dir: 1 | -1) => {
    let n = 0;
    let m = 0;
    for (let k = 0; k < 5 && i + dir * k >= 0 && i + dir * k < past.length; k += 1) {
      m += 1;
      if (past[i + dir * k]) n += 1;
    }
    return n * 2 > m;
  };
  let a = 0;
  let b = edges.length - 1;
  while (a <= b && mostlyPast(a, 1)) a += 1;
  while (b >= a && mostlyPast(b, -1)) b -= 1;
  if (b - a + 1 < 0.5 * edges.length) return null;
  const sleeve = { left: a > 0, right: b < edges.length - 1 };
  const own = edges.slice(a, b + 1).map((e, i) => (past[a + i] ? NaN : e));
  const read = own.filter((e) => !Number.isNaN(e));
  if (read.length < 0.5 * own.length) return null;
  const overall = median(read);
  const half = Math.max(2, Math.round(0.03 * len));
  const keep = new Float32Array(w * h);
  const edgeAt: number[] = [];
  for (let i = 0; i < own.length; i += 1) {
    const near = own.slice(Math.max(0, i - half), i + half + 1).filter((e) => !Number.isNaN(e));
    const edge = Math.min(h, Math.round(near.length > 0 ? median(near) : overall));
    edgeAt.push(edge);
    for (let y = 0; y < edge; y += 1) keep[y * w + x0 + a + i] = 1;
  }
  const reach = Math.round(SIDE_REACH * len);
  for (const [start, dir, edge, beside] of [[x0 + a, -1, edgeAt[0], sleeve.left], [x0 + b, 1, edgeAt[edgeAt.length - 1], sleeve.right]] as const) {
    if (beside) continue;
    const ends: number[] = [];
    for (let y = 0; y < edge; y += 1) {
      let at = start;
      while (Math.abs(at - start) <= GAP && !changed[y * w + at]) at -= dir;
      let end = start;
      if (changed[y * w + at]) {
        const fabric = [0, 1, 2].map((k) => wearing[(y * w + at) * 4 + k]);
        const c = [...fabric];
        end = at;
        for (let x = at + dir; x >= 0 && x < w && Math.abs(x - start) <= reach && Math.abs(x - end) <= GAP; x += dir) {
          const i = (y * w + x) * 4;
          if (followFabric(wearing, i, c) || shadowOf(wearing, i, fabric)) end = x;
        }
      }
      ends.push(end);
    }
    for (let y = 0; y < edge; y += 1) {
      const end = Math.round(median(ends.slice(Math.max(0, y - 3), y + 4)));
      for (let x = start + dir; dir * (end - x) >= 0; x += dir) keep[y * w + x] = 1;
    }
  }
  return keep;
}
