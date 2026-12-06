import type { Body } from '../photos/body';
import { ANKLE_PER_HEIGHT, WAIST_PER_HEIGHT } from '../fit/sizing';
import { changedMask, isSkin, isSkinLike } from './composite';
import { cmPerPx, encodeJpeg, EPS, MAX_MOVE_CM, MEASURE_W, pixelsOf } from './hemLock';

export const HIP_PER_HEIGHT = 0.476;
export const LEG_SCALE_RANGE = [0.8, 1.18] as const;
export const MAX_LONGER_CM = 30;
export const MAX_STRETCH = 1.6;
export const MAX_UNEVEN_CM = 3;
const VISIBLE = 0.5;
const COLOUR_TOL = 48;
const MIN_SAMPLES = 50;
const WALK_GAP_CM = 9;
const EDGE_GAP = 0.02;
const FEATHER = 0.01;
const ROW_SHARE = 0.35;
const HAND_CM = 3.5;
const FEET_CLEAR_CM = 2;
const UNDER_CM = [1, 4] as const;
const UNDER_SHARE = 0.5;
export const MAX_REVEAL_CM = 15;
const BARE_SHARE = 0.7;
const REVEAL_PAST = 0.03;
const CUT_FEATHER = 0.004;

export type HemlineShape = 'dress' | 'skirt' | 'shorts';
export type HemlineSkip = 'no landmarks' | 'pose' | 'no hem' | 'uneven' | 'hands' | 'too far';

type Point = { x: number; y: number };

export interface Legs {
  hip: Point;
  knee: Point;
  ankle: Point;
  sh: Point;
  hipWidth: number;
  lines: [Point[], Point[]];
  cmPx: number;
}

const at = (body: Body, i: number, w: number, h: number): Point => ({ x: body[i].x * w, y: body[i].y * h });
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function legScaleRatio(body: Body, w: number, h: number, statureCm: number): number | null {
  const torsoScale = cmPerPx(body, w, h, statureCm);
  const legPx = ((body[27].y + body[28].y) / 2 - (body[23].y + body[24].y) / 2) * h;
  return torsoScale && legPx > 0 ? ((HIP_PER_HEIGHT - ANKLE_PER_HEIGHT) * statureCm) / legPx / torsoScale : null;
}

export function legsOf(body: Body, w: number, h: number, statureCm: number): Legs | 'no landmarks' | 'pose' {
  if (body.length < 33 || [11, 12, 23, 24, 25, 26, 27, 28].some((i) => body[i].v < VISIBLE)) return 'no landmarks';
  const torsoScale = cmPerPx(body, w, h, statureCm);
  if (!torsoScale) return 'no landmarks';
  const hip = mid(at(body, 23, w, h), at(body, 24, w, h));
  const knee = mid(at(body, 25, w, h), at(body, 26, w, h));
  const ankle = mid(at(body, 27, w, h), at(body, 28, w, h));
  const legPx = ankle.y - hip.y;
  if (!(knee.y > hip.y && ankle.y > knee.y && legPx > 10)) return 'pose';
  const legScale = ((HIP_PER_HEIGHT - ANKLE_PER_HEIGHT) * statureCm) / legPx;
  const ratio = legScale / torsoScale;
  if (ratio < LEG_SCALE_RANGE[0] || ratio > LEG_SCALE_RANGE[1]) return 'pose';
  const line = (a: number, b: number, c: number): Point[] => [at(body, a, w, h), at(body, b, w, h), at(body, c, w, h)];
  return {
    hip,
    knee,
    ankle,
    sh: mid(at(body, 11, w, h), at(body, 12, w, h)),
    hipWidth: Math.abs(body[23].x - body[24].x) * w,
    lines: [line(23, 25, 27), line(24, 26, 28)],
    cmPx: Math.sqrt(legScale * torsoScale),
  };
}

export function legX(line: Point[], y: number): number {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [a, b] = [line[i], line[i + 1]];
    if (y <= b.y || i === line.length - 2) {
      const t = b.y === a.y ? 0 : Math.min(1, Math.max(0, (y - a.y) / (b.y - a.y)));
      return a.x + t * (b.x - a.x);
    }
  }
  return line[0].x;
}

export function hemlineTarget(legs: Legs, shape: HemlineShape, statureCm: number, lengthCm: number, bodyInseamCm?: number): { row: number; atAnkle: boolean } {
  const floorRow = legs.ankle.y + (ANKLE_PER_HEIGHT * statureCm) / legs.cmPx;
  let row: number;
  if (shape === 'dress') row = legs.sh.y + (lengthCm - EPS * statureCm) / legs.cmPx;
  else if (shape === 'skirt') row = legs.hip.y + (lengthCm - (WAIST_PER_HEIGHT - HIP_PER_HEIGHT) * statureCm) / legs.cmPx;
  else row = floorRow - ((bodyInseamCm ?? 0) - lengthCm) / legs.cmPx;
  const lowest = legs.ankle.y;
  return row > lowest ? { row: lowest, atAnkle: true } : { row, atAnkle: false };
}

export interface HemlineMeasure {
  row: number;
  legs: [number, number];
  bands: [number, number][];
  col: number[];
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

function near(px: Uint8ClampedArray, i: number, col: number[]): boolean {
  return Math.max(Math.abs(px[i] - col[0]), Math.abs(px[i + 1] - col[1]), Math.abs(px[i + 2] - col[2])) <= COLOUR_TOL;
}

export function measureHemline(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, legs: Legs): HemlineMeasure | null {
  const changed = changedMask(before, after, w, h);
  const thigh = legs.knee.y - legs.hip.y;
  const samples: number[][] = [];
  const x0 = Math.max(0, Math.round(Math.min(legs.lines[0][0].x, legs.lines[1][0].x) - 0.3 * legs.hipWidth));
  const x1 = Math.min(w - 1, Math.round(Math.max(legs.lines[0][0].x, legs.lines[1][0].x) + 0.3 * legs.hipWidth));
  for (let y = Math.round(legs.hip.y + 0.05 * thigh); y <= Math.round(legs.hip.y + 0.3 * thigh); y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const i = y * w + x;
      if (y < 0 || y >= h || !changed[i]) continue;
      const k = i * 4;
      if (isSkin(after[k], after[k + 1], after[k + 2])) continue;
      samples.push([after[k], after[k + 1], after[k + 2]]);
    }
  }
  if (samples.length < MIN_SAMPLES) return null;
  const col = [0, 1, 2].map((c) => median(samples.map((s) => s[c])));
  const cloth = (x: number, y: number) => {
    const i = y * w + x;
    if (changed[i] !== 1) return false;
    const k = i * 4;
    return near(after, k, col) || !isSkinLike(after[k], after[k + 1], after[k + 2]);
  };
  const start = Math.round(legs.hip.y + 0.1 * thigh);
  const reach = Math.round(legs.hip.y + 0.45 * thigh);
  const floor = Math.min(h - 1, Math.round(legs.ankle.y + 1 / legs.cmPx));
  const walkGap = Math.max(3, Math.round(WALK_GAP_CM / legs.cmPx));
  const half = Math.max(2, Math.round(0.15 * legs.hipWidth));
  const rows: number[] = [];
  for (const line of legs.lines) {
    const share = (y: number) => {
      const cx = Math.round(legX(line, y));
      let n = 0;
      let tried = 0;
      for (let x = Math.max(0, cx - half); x <= Math.min(w - 1, cx + half); x += 1) {
        tried += 1;
        if (cloth(x, y)) n += 1;
      }
      return tried ? n / tried : 0;
    };
    let y = start;
    while (y < reach && share(y) < ROW_SHARE) y += 1;
    if (share(y) < ROW_SHARE) return null;
    let last = y;
    for (let yy = y + 1; yy <= floor && yy - last <= walkGap; yy += 1) if (share(yy) >= ROW_SHARE) last = yy;
    rows.push(last);
  }
  const row = (rows[0] + rows[1]) / 2;
  const gap = Math.max(3, Math.round(EDGE_GAP * w));
  const spans: [number, number][][] = [[], []];
  for (let y = Math.max(0, Math.round(row - 0.03 * h)); y <= Math.round(row); y += 1) {
    legs.lines.forEach((line, n) => {
      const cx = Math.round(legX(line, y));
      let seed = -1;
      for (let dx = 0; dx <= half && seed < 0; dx += 1) {
        if (cx + dx < w && cloth(cx + dx, y)) seed = cx + dx;
        else if (cx - dx >= 0 && cloth(cx - dx, y)) seed = cx - dx;
      }
      if (seed < 0) return;
      let left = seed;
      for (let x = seed - 1; x >= 0 && left - x <= gap; x -= 1) if (cloth(x, y)) left = x;
      let right = seed;
      for (let x = seed + 1; x < w && x - right <= gap; x += 1) if (cloth(x, y)) right = x;
      spans[n].push([left, right]);
    });
  }
  if (spans[0].length === 0 || spans[1].length === 0) return null;
  const legBands = spans.map((s) => [median(s.map((p) => p[0])), median(s.map((p) => p[1]))] as [number, number]).sort((a, b) => a[0] - b[0]);
  const bands: [number, number][] = legBands[0][1] >= legBands[1][0] - gap ? [[legBands[0][0], Math.max(legBands[0][1], legBands[1][1])]] : legBands;
  let under = 0;
  let total = 0;
  for (let y = Math.round(row + UNDER_CM[0] / legs.cmPx); y <= Math.min(h - 1, Math.round(row + UNDER_CM[1] / legs.cmPx)); y += 1) {
    for (const [a, b] of bands) {
      for (let x = Math.ceil(a); x <= Math.floor(b); x += 2) {
        total += 1;
        const k = (y * w + x) * 4;
        if (near(after, k, col) && (changed[y * w + x] || !isSkinLike(after[k], after[k + 1], after[k + 2]))) under += 1;
      }
    }
  }
  if (total > 0 && under > UNDER_SHARE * total) return null;
  return { row, legs: [rows[0], rows[1]], bands, col };
}

export function bareBetween(photo: Uint8ClampedArray, w: number, h: number, legs: Legs, y0: number, y1: number): boolean {
  const half = Math.max(2, Math.round(0.15 * legs.hipWidth));
  let skin = 0;
  let total = 0;
  for (let y = Math.max(0, Math.round(y0)); y <= Math.min(h - 1, Math.round(y1)); y += 1) {
    for (const line of legs.lines) {
      const cx = Math.round(legX(line, y));
      for (let x = Math.max(0, cx - half); x <= Math.min(w - 1, cx + half); x += 1) {
        total += 1;
        const k = (y * w + x) * 4;
        if (isSkinLike(photo[k], photo[k + 1], photo[k + 2])) skin += 1;
      }
    }
  }
  return total > 0 && skin >= BARE_SHARE * total;
}

export function hemlineSkip(body: Body, w: number, h: number, legs: Legs, hem: HemlineMeasure | null, target: number, reveal = false): HemlineSkip | null {
  if (!hem) return 'no hem';
  if (Math.abs(hem.legs[0] - hem.legs[1]) * legs.cmPx > MAX_UNEVEN_CM) return 'uneven';
  const d = (target - hem.row) * legs.cmPx;
  if (d < -(reveal ? MAX_REVEAL_CM : MAX_MOVE_CM) || d > MAX_LONGER_CM) return 'too far';
  const lo = Math.min(hem.row, target) - HAND_CM / legs.cmPx;
  const hi = Math.max(hem.row, target) + HAND_CM / legs.cmPx;
  for (const i of [15, 16, 17, 18, 19, 20, 21, 22]) {
    if (body[i].v < VISIBLE) continue;
    const p = at(body, i, w, h);
    if (p.y < lo || p.y > hi) continue;
    if (hem.bands.some(([a, b]) => p.x > a - HAND_CM / legs.cmPx && p.x < b + HAND_CM / legs.cmPx)) return 'hands';
  }
  const top = topOf(legs, hem.row, target);
  if (top === null) return 'too far';
  const below = legs.ankle.y - FEET_CLEAR_CM / legs.cmPx;
  if (!reveal && target < hem.row && below - target < 3 * (hem.row - target)) return 'too far';
  return null;
}

function topOf(legs: Legs, from: number, to: number): number | null {
  const natural = legs.hip.y + 0.3 * (from - legs.hip.y);
  const top = to > from ? Math.min(natural, from - (to - from) / (MAX_STRETCH - 1)) : natural;
  return top < legs.hip.y - 0.3 * (legs.hip.y - legs.sh.y) ? null : top;
}

export function revealHemline(data: Uint8ClampedArray, photo: Uint8ClampedArray, W: number, H: number, hem: HemlineMeasure, target: number, k: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const from = hem.row / k;
  const to = target / k;
  const feather = Math.max(3, Math.round(FEATHER * W));
  const edge = Math.max(2, Math.round(CUT_FEATHER * W));
  const y0 = Math.max(0, Math.round(to - edge / 2));
  const end = from + REVEAL_PAST * H;
  const y1 = Math.min(H - 1, Math.round(end + feather));
  for (const [a, b] of hem.bands) {
    const zl = a / k - 2 * feather;
    const zr = b / k + 2 * feather;
    for (let y = y0; y <= y1; y += 1) {
      const wy = Math.min(1, Math.max(0, (y - (to - edge / 2)) / edge), Math.max(0, (end + feather - y) / feather));
      for (let x = Math.max(0, Math.floor(zl)); x <= Math.min(W - 1, Math.ceil(zr)); x += 1) {
        const wx = Math.min(1, Math.max(0, Math.min(x - zl, zr - x) / feather));
        const t = wx * wy;
        if (t <= 0) continue;
        const o = (y * W + x) * 4;
        for (let c = 0; c < 3; c += 1) out[o + c] = Math.round(data[o + c] * (1 - t) + photo[o + c] * t);
      }
    }
  }
  return out;
}

export function lockHemline(data: Uint8ClampedArray, W: number, H: number, legs: Legs, hem: HemlineMeasure, target: number, k: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data);
  const from = hem.row / k;
  const to = target / k;
  const top = topOf(legs, hem.row, target)! / k;
  const below = to < from ? (legs.ankle.y - FEET_CLEAR_CM / legs.cmPx) / k : to;
  const feather = Math.max(3, Math.round(FEATHER * W));
  const yTop = Math.max(0, Math.round(top));
  const yEnd = Math.min(H - 1, Math.round(Math.max(from, below)));
  const source = (y: number) => {
    if (y <= to) return top + ((y - top) * (from - top)) / Math.max(to - top, 1);
    if (to < from) return from + ((y - to) * (below - from)) / Math.max(below - to, 1);
    return y;
  };
  for (const [a, b] of hem.bands) {
    const zl = a / k - feather;
    const zr = b / k + feather;
    const xa = Math.max(0, Math.floor(zl));
    const xb = Math.min(W - 1, Math.ceil(zr));
    for (let y = yTop; y <= yEnd; y += 1) {
      const src = source(y);
      const ya = Math.min(H - 1, Math.max(0, Math.floor(src)));
      const yb = Math.min(H - 1, ya + 1);
      const ty = src - Math.floor(src);
      for (let x = xa; x <= xb; x += 1) {
        const wx = Math.min(1, Math.max(0, Math.min(x - zl, zr - x) / feather));
        if (wx <= 0) continue;
        const o = (y * W + x) * 4;
        const p = (ya * W + x) * 4;
        const q = (yb * W + x) * 4;
        for (let c = 0; c < 3; c += 1) out[o + c] = Math.round(data[o + c] * (1 - wx) + (data[p + c] * (1 - ty) + data[q + c] * ty) * wx);
      }
    }
  }
  return out;
}

export interface HemlineRequest {
  shape: HemlineShape;
  statureCm: number;
  lengthCm: number;
  bodyInseamCm?: number;
}

export type HemlineLock =
  | { image: string; movedCm: number; atAnkle: boolean; width: number; height: number }
  | { skipped: HemlineSkip };

export async function lockHemlineImage(image: string, photo: string, measureOn: string, body: Body, req: HemlineRequest): Promise<HemlineLock> {
  const bmp = await createImageBitmap(await (await fetch(image)).blob());
  const [W, H] = [bmp.width, bmp.height];
  bmp.close();
  const k = Math.min(1, MEASURE_W / W);
  const [w, h] = [Math.round(W * k), Math.round(H * k)];
  const legs = legsOf(body, w, h, req.statureCm);
  if (typeof legs === 'string') return { skipped: legs };
  const [before, after] = await Promise.all([pixelsOf(photo, w, h), pixelsOf(measureOn, w, h)]);
  const hem = measureHemline(before, after, w, h, legs);
  const target = hemlineTarget(legs, req.shape, req.statureCm, req.lengthCm, req.bodyInseamCm);
  const reveal = hem !== null && target.row < hem.row && bareBetween(before, w, h, legs, target.row, hem.row);
  const skip = hemlineSkip(body, w, h, legs, hem, target.row, reveal);
  if (skip) return { skipped: skip };
  const drawn = await pixelsOf(image, W, H);
  const locked = reveal ? revealHemline(drawn, await pixelsOf(photo, W, H), W, H, hem!, target.row, k) : lockHemline(drawn, W, H, legs, hem!, target.row, k);
  return { image: await encodeJpeg(locked, W, H), movedCm: Math.round((target.row - hem!.row) * legs.cmPx * 10) / 10, atAnkle: target.atAnkle, width: W, height: H };
}
