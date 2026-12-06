import type { Body } from '../photos/body';
import { changedMask, isSkinLike } from './composite';
import { followFabric, garmentParts, measureHem, shadeOf, shadowOf, TUCK_SHARE } from './hemLock';

export function bodyInBox(body: Body, box: { x: number; y: number; w: number; h: number }, photoWidth: number, photoHeight: number): Body {
  return body.map((p) => ({ ...p, x: (p.x * photoWidth - box.x) / box.w, y: (p.y * photoHeight - box.y) / box.h }));
}

const GAP = 3;
const SIDE_REACH = 0.08;
const WAIST_GAP = 0.05;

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
  const waistGap = Math.max(GAP, Math.round(WAIST_GAP * len));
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
    for (let yy = y + 1; yy <= far && yy - last <= (yy <= hem.row ? waistGap : GAP); yy += 1) {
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
  for (let i = 0; i < edges.length; i += 1) {
    if (i >= a && i <= b) continue;
    const end = sleeveEnd(x0 + i, from, hem.row, wearing, w, h, changed, onTop, parts);
    for (let y = 0; y <= end; y += 1) keep[y * w + x0 + i] = 1;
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
          if (followFabric(wearing, i, c) || shadowOf(wearing, i, fabric) || (parts !== null && (shadeOf(wearing, i, parts.col) || (changed[y * w + x] && parts.grown(x, y))))) end = x;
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

function sleeveEnd(
  x: number,
  from: number,
  hemRow: number,
  wearing: Uint8ClampedArray,
  w: number,
  h: number,
  changed: Uint8Array,
  onTop: (x: number, y: number) => unknown,
  parts: ReturnType<typeof garmentParts>,
): number {
  let y = from;
  while (y < from + 4 && !onTop(x, y)) y += 1;
  if (!onTop(x, y)) return -1;
  const c = [0, 1, 2].map((k) => wearing[(y * w + x) * 4 + k]);
  let last = y;
  for (let yy = y + 1; yy < h && yy - last <= GAP; yy += 1) {
    const i = yy * w + x;
    if ((changed[i] || yy <= hemRow) && followFabric(wearing, i * 4, c)) last = yy;
    else if (changed[i] && parts?.grown(x, yy)) {
      last = yy;
      for (let k = 0; k < 3; k += 1) c[k] = wearing[i * 4 + k];
    }
  }
  return last;
}

const OWN_SEED_TOL = 170;
const OWN_REACH = 0.35;
const OWN_PAST = 0.5;
const OWN_MIN_CLOTH = 0.6;
const OWN_ROWS = [0.3, 0.45, 0.6];
const OWN_FOLD = 0.015;
const OWN_LEVEL = 0.04;
const OWN_BELOW = 0.02;
const OWN_SHADE_STEP = 48;
const OWN_HUE_STEP = 14;
const OWN_STEP = 0.004;

function alongFabric(px: Uint8ClampedArray, k: number, c: number[]): boolean {
  const d = [px[k] - c[0], px[k + 1] - c[1], px[k + 2] - c[2]];
  const norm = Math.hypot(c[0], c[1], c[2]) || 1;
  const along = (d[0] * c[0] + d[1] * c[1] + d[2] * c[2]) / norm;
  const across = Math.sqrt(Math.max(0, d[0] * d[0] + d[1] * d[1] + d[2] * d[2] - along * along));
  if (Math.abs(along) >= OWN_SHADE_STEP || across >= OWN_HUE_STEP) return false;
  for (let i = 0; i < 3; i += 1) c[i] = px[k + i];
  return true;
}

export function ownTopKeep(photo: Uint8ClampedArray, w: number, h: number, body: Body): Float32Array | null {
  if (body.length < 33) return null;
  const shoulders = ((body[11].y + body[12].y) / 2) * h;
  const hips = ((body[23].y + body[24].y) / 2) * h;
  const len = hips - shoulders;
  const hipHalf = (Math.abs(body[23].x - body[24].x) / 2) * w;
  if (!(len > 10) || !(hipHalf > 3)) return null;
  const xc = ((body[11].x + body[12].x + body[23].x + body[24].x) / 4) * w;
  const seeds: number[] = [];
  let tried = 0;
  for (let y = Math.round(shoulders + 0.35 * len); y <= Math.round(shoulders + 0.65 * len); y += 1) {
    for (let x = Math.round(xc - 0.3 * hipHalf); x <= Math.round(xc + 0.3 * hipHalf); x += 1) {
      if (x < 0 || x >= w || y < 0 || y >= h) continue;
      tried += 1;
      const k = (y * w + x) * 4;
      if (!isSkinLike(photo[k], photo[k + 1], photo[k + 2])) seeds.push(k);
    }
  }
  if (tried === 0 || seeds.length < OWN_MIN_CLOTH * tried) return null;
  const col = [0, 1, 2].map((c) => median(seeds.map((k) => photo[k + c])));
  if (isSkinLike(col[0], col[1], col[2])) return null;
  const startsTop = (x: number, y: number) => {
    const k = (y * w + x) * 4;
    return !isSkinLike(photo[k], photo[k + 1], photo[k + 2]) && Math.max(Math.abs(photo[k] - col[0]), Math.abs(photo[k + 1] - col[1]), Math.abs(photo[k + 2] - col[2])) <= OWN_SEED_TOL;
  };
  const onTop = (x: number, y: number, c: number[]) => {
    const k = (y * w + x) * 4;
    if (Math.max(Math.abs(photo[k] - col[0]), Math.abs(photo[k + 1] - col[1]), Math.abs(photo[k + 2] - col[2])) > OWN_SEED_TOL) return false;
    return followFabric(photo, k, c);
  };
  const wide = Math.max(GAP, Math.round(OWN_FOLD * w));
  const deep = Math.max(GAP, Math.round(OWN_STEP * h));
  const across = (row: number, dir: 1 | -1) => {
    let x = Math.round(xc);
    const c = [...col];
    let end = x;
    let skin = 0;
    for (; x >= 0 && x < w && Math.abs(x - end) - skin <= wide; x += dir) {
      const k = (row * w + x) * 4;
      if (alongFabric(photo, k, c)) {
        end = x;
        skin = 0;
      } else if (isSkinLike(photo[k], photo[k + 1], photo[k + 2])) skin += 1;
    }
    return end;
  };
  const rows = OWN_ROWS.map((f) => Math.round(shoulders + f * len)).filter((y) => y >= 0 && y < h);
  if (rows.length === 0) return null;
  const x0 = Math.min(...rows.map((y) => across(y, -1)));
  const x1 = Math.max(...rows.map((y) => across(y, 1)));
  if (x1 - x0 < hipHalf) return null;
  const limit = Math.min(h - 1, Math.round(hips + OWN_REACH * len));
  const ends: number[] = [];
  let past = 0;
  for (let x = x0; x <= x1; x += 1) {
    const start = rows.find((y) => startsTop(x, y));
    if (start === undefined) {
      ends.push(NaN);
      continue;
    }
    const k = (start * w + x) * 4;
    const c = [photo[k], photo[k + 1], photo[k + 2]];
    let last = start;
    for (let y = start + 1; y <= limit && y - last <= deep; y += 1) if (onTop(x, y, c)) last = y;
    if (last >= limit - deep) past += 1;
    ends.push(last);
  }
  const read = ends.filter((e) => !Number.isNaN(e));
  if (read.length < 0.5 * ends.length || past > OWN_PAST * read.length) return null;
  const overall = median(read);
  const half = Math.max(2, Math.round(0.03 * len));
  const keep = new Float32Array(w * h);
  for (let i = 0; i < ends.length; i += 1) {
    const near = ends.slice(Math.max(0, i - half), i + half + 1).filter((e) => !Number.isNaN(e));
    const edge = Math.min(h - 1, Math.round(Math.min(overall + OWN_BELOW * len, Math.max(near.length > 0 ? median(near) : overall, overall - OWN_LEVEL * len))));
    for (let y = 0; y <= edge; y += 1) keep[y * w + x0 + i] = 1;
  }
  return keep;
}
