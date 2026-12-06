import type { Body } from '../photos/body';
import { ANKLE_PER_HEIGHT } from '../fit/sizing';
import { TAU } from '../tryon/hemLock';
import { bareBetween, HIP_PER_HEIGHT, hemlineSkip, hemlineTarget, legsOf, lockHemline, measureHemline, revealHemline, type HemlineShape, type Legs } from '../tryon/hemlineLock';

export const HEMLINE_W = 300;
export const HEMLINE_H = 600;
export const HEMLINE_STATURE_CM = 165;
const BODY_INSEAM_CM = 76;
const STEP_CM = 4;
const SHOULDER_Y = 150;
const HIP_Y = 270;
const WALL = [205, 200, 190] as const;
const SKIN = [196, 140, 108] as const;
const FABRIC = [30, 34, 64] as const;
const DENIM = [92, 128, 170] as const;
const FABRIC_TOL = 40;
const LEG_HALF = 7;
const LEG_X = [140, 160] as const;

type Rgb = readonly [number, number, number];

export interface HemlineCase {
  shape: HemlineShape;
  change: 'longer' | 'shorter' | 'shorter, legs covered';
  drawnRow: number;
  targetRow: number;
  lockedRow: number | null;
  errorCm: number | null;
  mode: 'stretch' | 'reveal' | null;
}

export interface DrawnHemlineEval {
  cases: HemlineCase[];
  locked: number;
  errorCm: number | null;
  strayPixels: number;
}

function scale(): { cmPx: number; ankleY: number } {
  const cmPx = (TAU * HEMLINE_STATURE_CM) / (HIP_Y - SHOULDER_Y);
  return { cmPx, ankleY: Math.round(HIP_Y + ((HIP_PER_HEIGHT - ANKLE_PER_HEIGHT) * HEMLINE_STATURE_CM) / cmPx) };
}

export function hemlineBody(): Body {
  const { ankleY } = scale();
  const kneeY = Math.round((HIP_Y + ankleY) / 2);
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.2, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / HEMLINE_W, y: y / HEMLINE_H, v: 0.9 });
  set(11, 170, SHOULDER_Y);
  set(12, 130, SHOULDER_Y);
  set(23, LEG_X[1], HIP_Y);
  set(24, LEG_X[0], HIP_Y);
  set(25, LEG_X[1] - 1, kneeY);
  set(26, LEG_X[0] + 1, kneeY);
  set(27, LEG_X[1] - 2, ankleY);
  set(28, LEG_X[0] + 2, ankleY);
  set(15, 215, 250);
  set(16, 85, 250);
  set(19, 218, 258);
  set(20, 82, 258);
  return pts;
}

function fill(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, rgb: Rgb) {
  for (let y = Math.max(0, y0); y < Math.min(HEMLINE_H, y1); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(HEMLINE_W, x1); x += 1) a.set([rgb[0], rgb[1], rgb[2], 255], (y * HEMLINE_W + x) * 4);
  }
}

export function hemlinePhoto(ownShortsTo = 0): Uint8ClampedArray {
  const { ankleY } = scale();
  const a = new Uint8ClampedArray(HEMLINE_W * HEMLINE_H * 4);
  fill(a, 0, 0, HEMLINE_W, HEMLINE_H, WALL);
  for (const x of LEG_X) fill(a, x - LEG_HALF, HIP_Y - 10, x + LEG_HALF, ankleY + 6, SKIN);
  if (ownShortsTo) fill(a, 126, HIP_Y - 20, 174, ownShortsTo, DENIM);
  return a;
}

function wearing(photo: Uint8ClampedArray, shape: HemlineShape, hem: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(photo);
  const top = shape === 'dress' ? SHOULDER_Y : HIP_Y - 30;
  if (shape === 'shorts') {
    fill(a, 120, top, 180, HIP_Y + 12, FABRIC);
    for (const x of LEG_X) fill(a, x - LEG_HALF - 4, HIP_Y + 12, x + LEG_HALF + 4, hem, FABRIC);
  } else fill(a, 120, top, 180, hem, FABRIC);
  return a;
}

function lengthFor(shape: HemlineShape, legs: Legs, row: number): number {
  for (let cm = 1; cm < 200; cm += 0.05) if (hemlineTarget(legs, shape, HEMLINE_STATURE_CM, cm, BODY_INSEAM_CM).row >= row) return cm;
  return 200;
}

function fabricEnd(px: Uint8ClampedArray): number | null {
  const ends = LEG_X.map((x) => {
    let last = -1;
    for (let y = HIP_Y; y < HEMLINE_H; y += 1) {
      const i = (y * HEMLINE_W + x) * 4;
      if (Math.max(Math.abs(px[i] - FABRIC[0]), Math.abs(px[i + 1] - FABRIC[1]), Math.abs(px[i + 2] - FABRIC[2])) <= FABRIC_TOL) last = y;
    }
    return last;
  });
  return ends.every((e) => e >= 0) ? (ends[0] + ends[1]) / 2 : null;
}

export function drawnHemlineEval(): DrawnHemlineEval {
  const body = hemlineBody();
  const legs = legsOf(body, HEMLINE_W, HEMLINE_H, HEMLINE_STATURE_CM);
  if (typeof legs === 'string') return { cases: [], locked: 0, errorCm: null, strayPixels: 0 };
  const drawnAt: Record<HemlineShape, number> = { dress: 380, skirt: 360, shorts: 330 };
  const cases: HemlineCase[] = [];
  let strayPixels = 0;
  for (const shape of ['dress', 'skirt', 'shorts'] as const) {
    for (const change of ['longer', 'shorter', 'shorter, legs covered'] as const) {
      const photo = hemlinePhoto(change === 'shorter, legs covered' ? drawnAt[shape] + 6 : 0);
      const drawn = wearing(photo, shape, drawnAt[shape]);
      const hem = measureHemline(photo, drawn, HEMLINE_W, HEMLINE_H, legs);
      const base = { shape, change, drawnRow: drawnAt[shape] };
      if (!hem) {
        cases.push({ ...base, targetRow: NaN, lockedRow: null, errorCm: null, mode: null });
        continue;
      }
      const drawnCm = lengthFor(shape, legs, hem.row);
      const lengthCm = drawnCm + (change === 'longer' ? STEP_CM : -STEP_CM);
      const target = hemlineTarget(legs, shape, HEMLINE_STATURE_CM, lengthCm, BODY_INSEAM_CM);
      const reveal = target.row < hem.row && bareBetween(photo, HEMLINE_W, HEMLINE_H, legs, target.row, hem.row);
      if (hemlineSkip(body, HEMLINE_W, HEMLINE_H, legs, hem, target.row, reveal)) {
        cases.push({ ...base, targetRow: target.row, lockedRow: null, errorCm: null, mode: null });
        continue;
      }
      const out = reveal ? revealHemline(drawn, photo, HEMLINE_W, HEMLINE_H, hem, target.row, 1) : lockHemline(drawn, HEMLINE_W, HEMLINE_H, legs, hem, target.row, 1);
      const lockedRow = fabricEnd(out);
      cases.push({ ...base, targetRow: target.row, lockedRow, errorCm: lockedRow === null ? null : Math.abs(lockedRow - target.row) * legs.cmPx, mode: reveal ? 'reveal' : 'stretch' });
      const reach = 2 * LEG_HALF + 12;
      for (let y = 0; y < HEMLINE_H; y += 1) {
        for (let x = 0; x < HEMLINE_W; x += 1) {
          if (x >= 120 - reach && x < 180 + reach) continue;
          const i = (y * HEMLINE_W + x) * 4;
          if (out[i] !== drawn[i] || out[i + 1] !== drawn[i + 1] || out[i + 2] !== drawn[i + 2]) strayPixels += 1;
        }
      }
    }
  }
  const errors = cases.map((c) => c.errorCm).filter((e): e is number => e !== null);
  return { cases, locked: errors.length, errorCm: errors.length ? Math.max(...errors) : null, strayPixels };
}
