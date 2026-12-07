import type { Body } from '../photos/body';
import { changedMask, isSkin } from './composite';
import { armOf, lockSleeve, MAX_SIDE_GAP_CM, measureSleeve, predictSleeveEnd, SHORT_SLEEVE_CM, sleeveSkip, type Side, type SleeveMeasure } from './sleeveLock';
import { planShoulders, shoulderMoveCm, type ShoulderSkip } from './shoulderLock';
import { lockWidth, measureWidth, planWidth, type WidthBody, type WidthGarment, type WidthPlan, type WidthSkip } from './widthLock';

export const TAU = 0.304;
export const EPS = 0.062;
export const MAX_MOVE_CM = 8;
export const TUCK_SHARE = 0.17;
const VISIBLE = 0.5;
const COLOUR_TOL = 40;
const HEM_FEATHER = 0.01;
const GAP = 3;

type Point = { x: number; y: number };
const at = (body: Body, i: number, w: number, h: number): Point => ({ x: body[i].x * w, y: body[i].y * h });
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function torso(body: Body, w: number, h: number) {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = mid(at(body, 11, w, h), at(body, 12, w, h));
  const hp = mid(at(body, 23, w, h), at(body, 24, w, h));
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  return len > 10 ? { sh, hp, len, hipWidth: Math.abs(body[23].x - body[24].x) * w } : null;
}

export function cmPerPx(body: Body, w: number, h: number, statureCm: number): number | null {
  const t = torso(body, w, h);
  return t ? (TAU * statureCm) / t.len : null;
}

export function predictHemRow(body: Body, w: number, h: number, statureCm: number, lengthCm: number): number | null {
  const t = torso(body, w, h);
  return t ? t.sh.y + ((lengthCm - EPS * statureCm) * t.len) / (TAU * statureCm) : null;
}

export interface HemMeasure {
  row: number;
  x0: number;
  x1: number;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

export function garmentOf(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body): ((x: number, y: number) => boolean) | null {
  return garmentParts(before, after, w, h, body)?.is ?? null;
}

export function garmentParts(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
): { changed: Uint8Array; is: (x: number, y: number) => boolean; grown: (x: number, y: number) => boolean; col: number[] } | null {
  const t = torso(body, w, h);
  if (!t) return null;
  const changed = changedMask(before, after, w, h);
  const x0b = Math.max(0, Math.round(Math.min(body[23].x, body[24].x) * w));
  const x1b = Math.min(w - 1, Math.round(Math.max(body[23].x, body[24].x) * w));
  const y0b = Math.max(0, Math.round(t.sh.y + 0.15 * (t.hp.y - t.sh.y)));
  const y1b = Math.min(h - 1, Math.round(t.hp.y));
  const r: number[] = [];
  const g: number[] = [];
  const b: number[] = [];
  const all: number[][] = [[], [], []];
  const cloth: number[][] = [[], [], []];
  for (let y = y0b; y <= y1b; y += 2) {
    for (let x = x0b; x <= x1b; x += 2) {
      const i = y * w + x;
      for (let k = 0; k < 3; k += 1) all[k].push(after[i * 4 + k]);
      if (!changed[i]) continue;
      r.push(after[i * 4]);
      g.push(after[i * 4 + 1]);
      b.push(after[i * 4 + 2]);
      if (isSkin(after[i * 4], after[i * 4 + 1], after[i * 4 + 2])) continue;
      for (let k = 0; k < 3; k += 1) cloth[k].push(after[i * 4 + k]);
    }
  }
  if (r.length < MIN_CHANGED) return null;
  const changedCol = cloth[0].length >= MIN_SAMPLES ? cloth.map((v) => median(v)) : [median(r), median(g), median(b)];
  const col = cloth[0].length >= MIN_SAMPLES || r.length >= MIN_SAMPLES ? changedCol : darkOnDark(all, changedCol);
  if (!col) return null;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    if (!changed[i]) continue;
    const dr = after[i * 4] - col[0];
    const dg = after[i * 4 + 1] - col[1];
    const db = after[i * 4 + 2] - col[2];
    if (dr * dr + dg * dg + db * db < COLOUR_TOL * COLOUR_TOL) mask[i] = 1;
  }
  growFabric(mask, after, changed, w, h, col);
  const is = (x: number, y: number) => mask[y * w + x] !== 0;
  const grown = (x: number, y: number) => mask[y * w + x] === 2;
  return { changed, is, grown, col };
}

function growFabric(mask: Uint8Array, after: Uint8ClampedArray, changed: Uint8Array, w: number, h: number, col: number[]): void {
  const n = w * h;
  const norm = col[0] * col[0] + col[1] * col[1] + col[2] * col[2];
  const chroma = Math.max(...col) - Math.min(...col);
  const s = col[0] + col[1] + col[2];
  const det = 3 * norm - s * s;
  const lit = (r: number, g: number, b: number) => {
    if (chroma < LIT_CHROMA || !(det > 0)) return false;
    const pc = r * col[0] + g * col[1] + b * col[2];
    const p1 = r + g + b;
    const a = (3 * pc - s * p1) / det;
    const white = (norm * p1 - s * pc) / det;
    if (a < LIT_SHARE) return false;
    const d = [r - a * col[0] - white, g - a * col[1] - white, b - a * col[2] - white];
    return d[0] * d[0] + d[1] * d[1] + d[2] * d[2] < LIT_STEP * LIT_STEP;
  };
  const sameHue = (j: number) => {
    const [r, g, b] = [after[j * 4], after[j * 4 + 1], after[j * 4 + 2]];
    const along = r * col[0] + g * col[1] + b * col[2];
    const size = r * r + g * g + b * b;
    if (lit(r, g, b)) return true;
    if (Math.abs(r + g + b - s) > 3 * GROW_LIGHT) return false;
    return size - (norm > 0 ? (along * along) / norm : 0) < Math.max(HUE_STEP * HUE_STEP, GROW_HUE * GROW_HUE * size);
  };
  const ref = new Float32Array(n * 3);
  const queue = new Int32Array(n);
  let tail = 0;
  for (let i = 0; i < n; i += 1) {
    if (!mask[i]) continue;
    ref.set([after[i * 4], after[i * 4 + 1], after[i * 4 + 2]], i * 3);
    queue[tail++] = i;
  }
  const c = [0, 0, 0];
  for (let head = 0; head < tail; head += 1) {
    const i = queue[head];
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || mask[j] || !changed[j] || !sameHue(j)) continue;
      c[0] = ref[i * 3];
      c[1] = ref[i * 3 + 1];
      c[2] = ref[i * 3 + 2];
      if (!followFabric(after, j * 4, c)) continue;
      mask[j] = 2;
      ref.set(c, j * 3);
      queue[tail++] = j;
    }
  }
}

export function shadeOf(px: Uint8ClampedArray, i: number, col: number[]): boolean {
  const d = [px[i] - col[0], px[i + 1] - col[1], px[i + 2] - col[2]];
  const step = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (step >= COLOUR_TOL * COLOUR_TOL) return false;
  const norm = col[0] * col[0] + col[1] * col[1] + col[2] * col[2];
  const along = d[0] * col[0] + d[1] * col[1] + d[2] * col[2];
  return step - (norm > 0 ? (along * along) / norm : 0) < HUE_STEP * HUE_STEP;
}

function shadeShare(px: Uint8ClampedArray, w: number, h: number, y0: number, y1: number, x0: number, x1: number, col: number[], except?: Uint8ClampedArray): number {
  let n = 0;
  let total = 0;
  for (let y = Math.max(0, Math.round(y0)); y <= Math.min(h - 1, Math.round(y1)); y += 1) {
    for (let x = Math.max(0, Math.ceil(x0)); x <= Math.min(w - 1, Math.floor(x1)); x += 1) {
      total += 1;
      const i = (y * w + x) * 4;
      if (shadeOf(px, i, col) && !(except && shadeOf(except, i, col))) n += 1;
    }
  }
  return total > 0 ? n / total : 0;
}

const UNDER = [0.01, 0.055] as const;
const UNDER_SHARE = 0.5;
const WALK_GAP = 0.005;
const OWN_EDGE_PX = 3;
const OWN_EDGE_SHARE = 0.5;

function ownEdge(before: Uint8ClampedArray, w: number, h: number, row: number, x0: number, x1: number, col: number[]): boolean {
  const r = Math.round(row);
  if (r - OWN_EDGE_PX < 0 || r + 2 * OWN_EDGE_PX >= h) return false;
  let edge = 0;
  let total = 0;
  for (let x = Math.max(0, Math.ceil(x0)); x <= Math.min(w - 1, Math.floor(x1)); x += 1) {
    total += 1;
    const above = shadeOf(before, ((r - OWN_EDGE_PX) * w + x) * 4, col) || shadeOf(before, (r * w + x) * 4, col);
    const below = shadeOf(before, ((r + 2 * OWN_EDGE_PX) * w + x) * 4, col);
    if (above && !below) edge += 1;
  }
  return total > 0 && edge > OWN_EDGE_SHARE * total;
}

const GROW_HUE = 0.14;
const MIN_SAMPLES = 50;
const MIN_CHANGED = 8;
const DARK_GARMENT = 90;

function darkOnDark(all: number[][], changed: number[]): number[] | null {
  const whole = all.map((v) => median(v));
  if (Math.max(...whole) > DARK_GARMENT || Math.max(...changed) > DARK_GARMENT) return null;
  return Math.hypot(whole[0] - changed[0], whole[1] - changed[1], whole[2] - changed[2]) < COLOUR_TOL ? whole : null;
}
const GROW_LIGHT = 64;
const LIT_CHROMA = 60;
const LIT_SHARE = 0.3;
const LIT_STEP = 14;
const FABRIC_STEP = 24;
const HUE_STEP = 12;

export function followFabric(px: Uint8ClampedArray, i: number, c: number[]): boolean {
  const d = [px[i] - c[0], px[i + 1] - c[1], px[i + 2] - c[2]];
  const step = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (step >= FABRIC_STEP * FABRIC_STEP) return false;
  const norm = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  const along = d[0] * c[0] + d[1] * c[1] + d[2] * c[2];
  if (step - (norm > 0 ? (along * along) / norm : 0) >= HUE_STEP * HUE_STEP) return false;
  for (let k = 0; k < 3; k += 1) c[k] += 0.3 * d[k];
  return true;
}

export function shadowOf(px: Uint8ClampedArray, i: number, c: number[]): boolean {
  const norm = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
  if (!(norm > 0)) return false;
  const along = px[i] * c[0] + px[i + 1] * c[1] + px[i + 2] * c[2];
  if (along >= norm) return false;
  return px[i] * px[i] + px[i + 1] * px[i + 1] + px[i + 2] * px[i + 2] - (along * along) / norm < HUE_STEP * HUE_STEP;
}

function sameFabric(after: Uint8ClampedArray, changed: Uint8Array, w: number, y: number, edge: number, dir: -1 | 1): number {
  const c = [0, 1, 2].map((k) => after[(y * w + edge) * 4 + k]);
  let end = edge;
  for (let x = edge + dir; x >= 0 && x < w && Math.abs(x - end) <= GAP; x += dir) {
    const i = y * w + x;
    if (changed[i] && followFabric(after, i * 4, c)) end = x;
  }
  return end;
}

export function measureHem(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, body: Body): HemMeasure | null {
  const t = torso(body, w, h);
  const parts = garmentParts(before, after, w, h, body);
  if (!t || !parts) return null;
  const garment = parts.is;
  const cx = Math.round((t.sh.x + t.hp.x) / 2);
  const half = Math.max(4, Math.round(0.35 * t.hipWidth));
  const start = Math.round(t.sh.y + 0.5 * (t.hp.y - t.sh.y));
  const cloth = (x: number, y: number) => garment(x, y) || shadeOf(after, (y * w + x) * 4, parts.col);
  const walkGap = Math.max(GAP, Math.round(WALK_GAP * h));
  const edges: number[] = [];
  let tried = 0;
  for (let x = cx - half; x <= cx + half; x += 2) {
    if (x < 0 || x >= w) continue;
    tried += 1;
    let y = start;
    while (y < start + 4 && !cloth(x, y)) y += 1;
    if (!cloth(x, y)) continue;
    let last = y;
    for (let yy = y + 1; yy < h && yy - last <= walkGap; yy += 1) if (cloth(x, yy)) last = yy;
    edges.push(last);
  }
  if (tried === 0 || edges.length < 0.4 * tried) return null;
  const row = median(edges);
  if (row > t.hp.y + 1.3 * t.len) return null;
  const gap = Math.max(GAP, Math.round(0.02 * w));
  const lefts: number[] = [];
  const rights: number[] = [];
  for (let y = Math.max(0, Math.round(row - 0.06 * h)); y <= Math.min(h - 1, Math.round(row)); y += 1) {
    let seed = -1;
    for (let dx = 0; dx <= half && seed < 0; dx += 1) {
      if (cx + dx < w && cloth(cx + dx, y)) seed = cx + dx;
      else if (cx - dx >= 0 && cloth(cx - dx, y)) seed = cx - dx;
    }
    if (seed < 0) continue;
    let left = seed;
    for (let x = seed - 1; x >= 0 && left - x <= gap; x -= 1) if (cloth(x, y)) left = x;
    let right = seed;
    for (let x = seed + 1; x < w && x - right <= gap; x += 1) if (cloth(x, y)) right = x;
    lefts.push(sameFabric(after, parts.changed, w, y, left, -1));
    rights.push(sameFabric(after, parts.changed, w, y, right, 1));
  }
  if (lefts.length === 0) return null;
  const x0 = median(lefts);
  const x1 = median(rights);
  if (!(x1 > x0)) return null;
  if (shadeShare(after, w, h, row + UNDER[0] * t.len, row + UNDER[1] * t.len, x0, x1, parts.col) > UNDER_SHARE) return null;
  if (ownEdge(before, w, h, row, x0, x1, parts.col)) return null;
  return { row, x0, x1 };
}

const HAND_HALF_CM = 3;
const HAND_CLEAR_CM = 0.5;

export function handLimits(body: Body, w: number, h: number, cmPx: number): { left: number; right: number } {
  const t = torso(body, w, h);
  const limits = { left: -Infinity, right: Infinity };
  if (!t) return limits;
  const cx = (t.sh.x + t.hp.x) / 2;
  const half = (HAND_HALF_CM + HAND_CLEAR_CM) / cmPx;
  for (const i of [15, 16]) {
    if (body[i].v < VISIBLE || body[i].y * h < t.sh.y) continue;
    const x = body[i].x * w;
    if (x < cx) limits.left = Math.max(limits.left, x + half);
    else limits.right = Math.min(limits.right, x - half);
  }
  return limits;
}

const REDRAWN_SHARE = 0.1;

export function sameHem(
  before: Uint8ClampedArray,
  top: Uint8ClampedArray,
  finished: Uint8ClampedArray,
  w: number,
  h: number,
  body: Body,
  hem: HemMeasure,
  cmPx: number,
): boolean {
  const t = torso(body, w, h);
  const parts = garmentParts(before, top, w, h, body);
  if (!t || !parts) return false;
  const changed = changedMask(top, finished, w, h);
  const y0 = Math.max(1, Math.round(hem.row - 3 / cmPx));
  const y1 = Math.min(h - 2, Math.round(hem.row - 0.4 / cmPx));
  const x0 = Math.max(1, Math.ceil(hem.x0 + 1 / cmPx));
  const x1 = Math.min(w - 2, Math.floor(hem.x1 - 1 / cmPx));
  let n = 0;
  let total = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      if (!parts.is(x, y)) continue;
      total += 1;
      n += changed[y * w + x];
    }
  }
  if (total === 0 || n > REDRAWN_SHARE * total) return false;
  const under = (from: number, to: number, except?: Uint8ClampedArray) => shadeShare(finished, w, h, hem.row + from, hem.row + to, x0, x1, parts.col, except);
  const grown = under(UNDER[0] * t.len, UNDER[1] * t.len, top) > UNDER_SHARE;
  return !grown || under(8 / cmPx, 11 / cmPx) > UNDER_SHARE;
}

export type SkipReason = 'no landmarks' | 'no hem' | 'tucked' | 'hands' | 'too far' | 'redrawn';

export function skipReason(body: Body, w: number, h: number, hem: HemMeasure | null, target: number | null, cmPx: number | null): SkipReason | null {
  const t = torso(body, w, h);
  if (!t || target === null || cmPx === null) return 'no landmarks';
  if (!hem) return 'no hem';
  if (hem.row < t.hp.y - TUCK_SHARE * t.len && target > t.hp.y) return 'tucked';
  const xs = [body[11].x * w, body[12].x * w].sort((a, b) => a - b);
  for (const i of [15, 16]) {
    const p = at(body, i, w, h);
    if (body[i].v > VISIBLE && p.x > xs[0] && p.x < xs[1] && p.y > t.sh.y + 0.4 * t.len && p.y < hem.row + 0.08 * t.len) return 'hands';
  }
  if (Math.abs(target - hem.row) * cmPx > MAX_MOVE_CM) return 'too far';
  const limits = handLimits(body, w, h, cmPx);
  if (Math.min(hem.x1, limits.right) - Math.max(hem.x0, limits.left) < 0.6 * (hem.x1 - hem.x0)) return 'hands';
  return null;
}

export function lockHem(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  from: number,
  to: number,
  x0: number,
  x1: number,
  top: number,
  limits: { left: number; right: number } = { left: -Infinity, right: Infinity },
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const d = to - from;
  const below = Math.min(h - 1, Math.round(Math.max(from, to) + Math.max(3 * Math.abs(d), 0.06 * h)));
  const feather = Math.max(3, Math.round(HEM_FEATHER * w));
  const zeroLeft = Math.max(x0 - feather, limits.left);
  const zeroRight = Math.min(x1 + feather, limits.right);
  if (!(zeroRight - zeroLeft > 2 * feather)) return out;
  const xa = Math.max(0, Math.floor(zeroLeft));
  const xb = Math.min(w - 1, Math.ceil(zeroRight));
  const yTop = Math.max(0, Math.round(top));
  for (let y = yTop; y <= below; y += 1) {
    const src =
      y <= to
        ? yTop + ((y - yTop) * (from - yTop)) / Math.max(to - yTop, 1)
        : from + ((y - to) * (below - from)) / Math.max(below - to, 1);
    const ya = Math.min(h - 1, Math.max(0, Math.floor(src)));
    const yb = Math.min(h - 1, ya + 1);
    const ty = src - Math.floor(src);
    for (let x = xa; x <= xb; x += 1) {
      const wx = Math.min(1, Math.max(0, Math.min(x - zeroLeft, zeroRight - x) / feather));
      if (wx <= 0) continue;
      const o = (y * w + x) * 4;
      const a = (ya * w + x) * 4;
      const b = (yb * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const warped = data[a + c] * (1 - ty) + data[b + c] * ty;
        out[o + c] = Math.round(data[o + c] * (1 - wx) + warped * wx);
      }
    }
  }
  return out;
}

export const MIN_HEM_STRIP_CM = 12;

export interface SleeveMove {
  side: Side;
  measure: SleeveMeasure;
}

export function applyTopLock(
  data: Uint8ClampedArray,
  W: number,
  H: number,
  body: Body,
  hem: HemMeasure | null,
  target: number | null,
  k: number,
  cmPx: number,
  sleeves?: { moves: SleeveMove[]; to: number },
  width?: WidthPlan,
): { data: Uint8ClampedArray<ArrayBuffer>; sleeves: boolean } {
  const t = torso(body, W, H);
  let top = t ? t.sh.y + 0.25 * (t.hp.y - t.sh.y) : 0;
  let out = data;
  let done = false;
  const arms = sleeves && hem && target !== null ? sleeves.moves.map((m) => ({ m, arm: armOf(body, W, H, m.side) })) : [];
  if (sleeves && hem && target !== null && arms.length > 0 && arms.every((a) => a.arm)) {
    const under =
      Math.max(
        ...arms.map(({ m, arm }) => arm!.sy + (Math.max(m.measure.end, sleeves.to) / k) * arm!.uy + (Math.max(m.measure.outer, m.measure.inner) / k) * Math.abs(arm!.ux)),
      ) +
      1 / (cmPx * k);
    const roomCm = (Math.min(hem.row, target) / k - Math.max(top, under)) * cmPx * k;
    if (roomCm >= Math.max(MIN_HEM_STRIP_CM, 3 * Math.abs(target - hem.row) * cmPx)) {
      for (const { m, arm } of arms) out = lockSleeve(out, W, H, arm!, m.measure, sleeves.to, 1 / k);
      top = Math.max(top, under);
      done = true;
    }
  }
  if (width) out = lockWidth(out, W, H, width, k);
  if (!hem || target === null) return { data: out === data ? new Uint8ClampedArray(data) : (out as Uint8ClampedArray<ArrayBuffer>), sleeves: false };
  const [x0, x1] = width ? widenedHem(hem, width) : [hem.x0, hem.x1];
  return { data: lockHem(out, W, H, hem.row / k, target / k, x0 / k, x1 / k, top, handLimits(body, W, H, cmPx * k)), sleeves: done };
}

function widenedHem(hem: HemMeasure, width: WidthPlan): [number, number] {
  const at = (dir: -1 | 1) => {
    const near = width.rows.filter((r) => r.dir === dir && Math.abs(r.y - hem.row) <= 2);
    return near.length ? near.reduce((a, r) => a + (r.to - r.edge), 0) / near.length : 0;
  };
  return [hem.x0 + at(-1), hem.x1 + at(1)];
}

export interface TopWidth {
  body: WidthBody;
  garment: WidthGarment;
  anchorChestCm: number;
  shoulderCm?: number;
  anchorShoulderCm?: number;
}

export type HemLock =
  | {
      image: string;
      hem: boolean;
      hemSkip?: SkipReason;
      movedCm: number;
      sleeves: boolean;
      widthCm: number | null;
      widthSkip?: WidthSkip;
      shoulderCm: number | null;
      shoulderSkip?: ShoulderSkip;
      width: number;
      height: number;
    }
  | { skipped: SkipReason; widthSkip?: WidthSkip; shoulderSkip?: ShoulderSkip };

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: number;
}

export function torsoCrop(body: Body, w: number, h: number): Crop | null {
  const t = torso(body, w, h);
  if (!t) return null;
  const ch = Math.min(h, 1.97 * t.len);
  const cw = Math.min(w, 0.75 * ch);
  const y = Math.min(Math.max(0, t.sh.y - 0.22 * t.len), h - ch);
  const x = Math.min(Math.max(0, (t.sh.x + t.hp.x) / 2 - cw / 2), w - cw);
  return { x: x / w, y: y / h, w: cw / w, h: ch / h, aspect: cw / ch };
}

export const MEASURE_W = 640;

export async function pixelsOf(src: string, w: number, h: number): Promise<Uint8ClampedArray> {
  const bmp = await createImageBitmap(await (await fetch(src)).blob());
  try {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  } finally {
    bmp.close();
  }
}

function downscale(data: Uint8ClampedArray, W: number, H: number, w: number, h: number): Uint8ClampedArray {
  const src = new OffscreenCanvas(W, H);
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

export async function encodeJpeg(data: Uint8ClampedArray, W: number, H: number): Promise<string> {
  const c = new OffscreenCanvas(W, H);
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(binary)}`;
}

export async function lockTopHem(
  image: string,
  photo: string,
  body: Body,
  statureCm: number,
  lengthCm: number,
  measureOn = image,
  sleeveCm?: number,
  width?: TopWidth,
): Promise<HemLock> {
  const bmp = await createImageBitmap(await (await fetch(image)).blob());
  const [W, H] = [bmp.width, bmp.height];
  bmp.close();
  const k = Math.min(1, MEASURE_W / W);
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const [before, after] = await Promise.all([pixelsOf(photo, w, h), pixelsOf(measureOn, w, h)]);
  const target = predictHemRow(body, w, h, statureCm, lengthCm);
  const cmPx = cmPerPx(body, w, h, statureCm);
  const hem = measureHem(before, after, w, h, body);
  let skip = skipReason(body, w, h, hem, target, cmPx);
  if (!skip && measureOn !== image && !sameHem(before, after, await pixelsOf(image, w, h), w, h, body, hem!, cmPx!)) skip = 'redrawn';
  const hemOk = skip === null;
  let widthPlan: WidthPlan | undefined;
  let widthSkip: WidthSkip | undefined;
  if (width) {
    if (hemOk || skip === 'tucked' || skip === 'too far' || skip === 'hands') {
      const measure = measureWidth(before, after, w, h, body, cmPx!, hemOk ? hem!.row : undefined);
      const wp = planWidth(measure, body, w, h, cmPx, width.body, width.garment, width.anchorChestCm);
      if ('skipped' in wp) widthSkip = wp.skipped;
      else widthPlan = wp;
    } else widthSkip = skip === 'redrawn' ? 'redrawn' : skip === 'no hem' ? 'no hem' : 'no landmarks';
  }
  const widthSet = Boolean(widthPlan) || widthSkip === 'same width';
  const shoulderMove = width ? shoulderMoveCm(width.shoulderCm, width.anchorShoulderCm) : null;
  let plan: { moves: SleeveMove[]; to: number } | undefined;
  const parts = hemOk && sleeveCm !== undefined && sleeveCm < SHORT_SLEEVE_CM ? garmentParts(before, after, w, h, body) : null;
  if (parts && sleeveCm !== undefined) {
    const to = predictSleeveEnd(statureCm, sleeveCm, cmPx!);
    const centre = (body[11].x + body[12].x + body[23].x + body[24].x) / 4;
    const moves = (['left', 'right'] as const).map((side) => {
      const arm = armOf(body, w, h, side);
      const measure = arm ? measureSleeve(parts.is, w, h, arm, cmPx!, centre * w, { px: after, changed: parts.changed }) : null;
      return measure && !sleeveSkip(body, w, h, side, measure, to, cmPx!) ? { side, measure } : null;
    });
    const [left, right] = moves;
    if (left && right && Math.abs(left.measure.end - right.measure.end) * cmPx! <= MAX_SIDE_GAP_CM) plan = { moves: [left, right], to };
  }
  const drawn = await pixelsOf(image, W, H);
  const { data: locked, sleeves } =
    hemOk || widthSet ? applyTopLock(drawn, W, H, body, hemOk ? hem : null, hemOk ? target : null, k, cmPx!, plan, widthPlan) : { data: drawn, sleeves: false };
  let shoulderPlan: WidthPlan | undefined;
  let shoulderSkip: ShoulderSkip | undefined;
  if (shoulderMove !== null) {
    const small = k < 1 ? downscale(locked, W, H, w, h) : locked;
    const sp = planShoulders(small, w, h, body, cmPx, garmentParts(before, after, w, h, body)?.col ?? null, shoulderMove);
    if ('skipped' in sp) shoulderSkip = sp.skipped;
    else shoulderPlan = sp;
  }
  const shoulderSet = Boolean(shoulderPlan) || shoulderSkip === 'same width';
  if (!hemOk && !widthSet && !shoulderSet) return { skipped: skip!, ...(widthSkip ? { widthSkip } : {}), ...(shoulderSkip ? { shoulderSkip } : {}) };
  const out = shoulderPlan ? lockWidth(locked, W, H, shoulderPlan, k) : locked;
  return {
    image: await encodeJpeg(out, W, H),
    hem: hemOk,
    ...(hemOk ? {} : { hemSkip: skip! }),
    movedCm: hemOk ? Math.round((target! - hem!.row) * cmPx! * 10) / 10 : 0,
    sleeves,
    widthCm: widthPlan ? widthPlan.movedCm : widthSet ? 0 : null,
    ...(widthSkip && !widthSet ? { widthSkip } : {}),
    shoulderCm: shoulderPlan ? shoulderPlan.movedCm : shoulderSet ? 0 : null,
    ...(shoulderSkip && !shoulderSet ? { shoulderSkip } : {}),
    width: W,
    height: H,
  };
}
