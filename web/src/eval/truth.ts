import type { Body } from '../photos/body';
import { cmPerPx } from '../tryon/hemLock';
import { chestWidthPx } from './roomier';

export type TruthShape = 'top' | 'dress' | 'skirt' | 'shorts' | 'pants';

export interface Worn {
  hemCm: number | null;
  widthCm: number | null;
}

const STEP = 16;
const FAR = 50;
const HEM_GAP = 2;
const SEED_AT = { top: 0.3, dress: 0.3, skirt: 1.12, shorts: 1.1, pants: 1.15 } as const;
const PATCH = 3;
const VISIBLE = 0.5;
const HEM_BAND = { top: [0.75, 1.7], dress: [1.1, 3.4], skirt: [1.1, 3.4], shorts: [1.1, 2.6], pants: [1.8, 3.6] } as const;
const LEAK_ROWS = 0.15;

interface Frame {
  sh: { x: number; y: number };
  hp: { x: number; y: number };
  len: number;
  shoulderW: number;
}

function frameOf(body: Body, w: number, h: number): Frame | null {
  if (body.length < 33 || [11, 12, 23, 24].some((i) => body[i].v < VISIBLE)) return null;
  const sh = { x: ((body[11].x + body[12].x) / 2) * w, y: ((body[11].y + body[12].y) / 2) * h };
  const hp = { x: ((body[23].x + body[24].x) / 2) * w, y: ((body[23].y + body[24].y) / 2) * h };
  const len = Math.hypot(hp.x - sh.x, hp.y - sh.y);
  const shoulderW = Math.abs(body[11].x - body[12].x) * w;
  return len > 0 && shoulderW > 0 ? { sh, hp, len, shoulderW } : null;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function wornMask(px: Uint8ClampedArray, w: number, h: number, body: Body, shape: TruthShape): Uint8Array | null {
  const f = frameOf(body, w, h);
  if (!f) return null;
  const t = SEED_AT[shape];
  const sx = Math.round(f.sh.x + t * (f.hp.x - f.sh.x));
  const sy = Math.round(f.sh.y + t * (f.hp.y - f.sh.y));
  if (sx < PATCH || sy < PATCH || sx >= w - PATCH || sy >= h - PATCH) return null;
  const patch: number[][] = [[], [], []];
  for (let y = sy - PATCH; y <= sy + PATCH; y += 1) for (let x = sx - PATCH; x <= sx + PATCH; x += 1) for (let k = 0; k < 3; k += 1) patch[k].push(px[(y * w + x) * 4 + k]);
  const seed = patch.map(median);
  const x0 = Math.max(0, Math.floor(Math.min(body[11].x, body[12].x) * w - 0.6 * f.shoulderW));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(body[11].x, body[12].x) * w + 0.6 * f.shoulderW));
  const y0 = Math.max(0, Math.floor(f.sh.y - 0.2 * f.len));
  const near = (i: number, j: number) => Math.max(Math.abs(px[i] - px[j]), Math.abs(px[i + 1] - px[j + 1]), Math.abs(px[i + 2] - px[j + 2])) <= STEP;
  const likeSeed = (j: number) => Math.max(Math.abs(px[j] - seed[0]), Math.abs(px[j + 1] - seed[1]), Math.abs(px[j + 2] - seed[2])) <= FAR;
  const mask = new Uint8Array(w * h);
  const start = sy * w + sx;
  if (!likeSeed(start * 4)) return null;
  const queue = [start];
  mask[start] = 1;
  while (queue.length) {
    const p = queue.pop()!;
    const x = p % w;
    const y = (p - x) / w;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]) {
      if (nx < x0 || nx > x1 || ny < y0 || ny >= h) continue;
      const q = ny * w + nx;
      if (mask[q] || !near(p * 4, q * 4) || !likeSeed(q * 4)) continue;
      mask[q] = 1;
      queue.push(q);
    }
  }
  return mask;
}

function hemColumns(body: Body, w: number, f: Frame, shape: TruthShape): number[] {
  const band = Math.max(1, Math.round(0.12 * f.shoulderW));
  const centres = shape === 'shorts' || shape === 'pants' ? [body[23].x * w, body[24].x * w] : [f.sh.x + 1.0 * (f.hp.x - f.sh.x)];
  const cols: number[] = [];
  for (const c of centres) for (let x = Math.round(c - band); x <= Math.round(c + band); x += 1) if (x >= 0 && x < w) cols.push(x);
  return cols;
}

function leaks(mask: Uint8Array, w: number, h: number, body: Body, f: Frame): boolean {
  const x0 = Math.max(0, Math.floor(Math.min(body[11].x, body[12].x) * w - 0.6 * f.shoulderW));
  const x1 = Math.min(w - 1, Math.ceil(Math.max(body[11].x, body[12].x) * w + 0.6 * f.shoulderW));
  let rows = 0;
  let edge = 0;
  for (let y = 0; y < h; y += 1) {
    let any = false;
    for (let x = x0; x <= x1 && !any; x += 1) any = mask[y * w + x] === 1;
    if (!any) continue;
    rows += 1;
    if ((x0 > 0 && mask[y * w + x0]) || (x1 < w - 1 && mask[y * w + x1])) edge += 1;
  }
  return rows > 0 && edge > LEAK_ROWS * rows;
}

export function measureWorn(px: Uint8ClampedArray, w: number, h: number, body: Body, statureCm: number, shape: TruthShape): Worn {
  const f = frameOf(body, w, h);
  const cmPx = cmPerPx(body, w, h, statureCm);
  const mask = f && cmPx ? wornMask(px, w, h, body, shape) : null;
  if (!f || !cmPx || !mask) return { hemCm: null, widthCm: null };
  const t = SEED_AT[shape];
  const seedY = Math.round(f.sh.y + t * (f.hp.y - f.sh.y));
  const lows: number[] = [];
  for (const x of hemColumns(body, w, f, shape)) {
    let low = -1;
    let gap = 0;
    for (let y = Math.max(0, seedY); y < h && gap <= HEM_GAP; y += 1) {
      if (mask[y * w + x]) {
        low = y;
        gap = 0;
      } else if (low >= 0) gap += 1;
    }
    if (low >= 0) lows.push(low);
  }
  if (!lows.length || leaks(mask, w, h, body, f)) return { hemCm: null, widthCm: null };
  const hemRow = median(lows) + 1;
  const [lo, hi] = HEM_BAND[shape];
  if (hemRow - f.sh.y < lo * f.len || hemRow - f.sh.y > hi * f.len) return { hemCm: null, widthCm: null };
  const hemCm = Math.round((hemRow - f.sh.y) * cmPx * 10) / 10;
  const widthPx = shape === 'top' || shape === 'dress' ? chestWidthPx((x, y) => mask[y * w + x] === 1, w, h, body) : null;
  return { hemCm, widthCm: widthPx === null ? null : Math.round(widthPx * cmPx * 10) / 10 };
}

export interface TruthSize {
  size: string;
  real: Worn;
  shown: Worn | null;
  lock: string;
}

export interface TruthCase {
  brand: string;
  item: string;
  person: string;
  fits: string | null;
  recommended: string | null;
  sizes: TruthSize[];
}

export interface BrandTruth {
  brand: string;
  cases: number;
  sized: number;
  sizeRight: number | null;
  photos: number;
  hemErrorCm: number | null;
  hemStepErrorCm: number | null;
  widthStepErrorCm: number | null;
}

const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null);

export function stepErrors(sizes: TruthSize[], part: keyof Worn): number[] {
  const both = sizes.filter((s) => s.real[part] !== null && s.shown?.[part] !== null && s.shown?.[part] !== undefined);
  const out: number[] = [];
  for (let i = 0; i < both.length; i += 1) {
    for (let j = i + 1; j < both.length; j += 1) {
      const real = both[j].real[part]! - both[i].real[part]!;
      const shown = both[j].shown![part]! - both[i].shown![part]!;
      out.push(Math.abs(real - shown));
    }
  }
  return out;
}

export function truthByBrand(cases: TruthCase[]): BrandTruth[] {
  const brands = [...new Set(cases.map((c) => c.brand))].sort();
  return brands.map((brand) => {
    const mine = cases.filter((c) => c.brand === brand);
    const sized = mine.filter((c) => c.fits !== null && c.recommended !== null);
    const sizes = mine.flatMap((c) => c.sizes);
    const hem = sizes.filter((s) => s.real.hemCm !== null && s.shown?.hemCm !== null && s.shown?.hemCm !== undefined).map((s) => Math.abs(s.shown!.hemCm! - s.real.hemCm!));
    return {
      brand,
      cases: mine.length,
      sized: sized.length,
      sizeRight: sized.length ? sized.filter((c) => c.fits === c.recommended).length / sized.length : null,
      photos: hem.length,
      hemErrorCm: mean(hem),
      hemStepErrorCm: mean(mine.flatMap((c) => stepErrors(c.sizes, 'hemCm'))),
      widthStepErrorCm: mean(mine.flatMap((c) => stepErrors(c.sizes, 'widthCm'))),
    };
  });
}

export function brandKey(brand: string): string {
  return brand.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
