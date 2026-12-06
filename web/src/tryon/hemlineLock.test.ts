import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { ANKLE_PER_HEIGHT, WAIST_PER_HEIGHT } from '../fit/sizing';
import { EPS, TAU } from './hemLock';
import {
  bareBetween,
  HIP_PER_HEIGHT,
  hemlineSkip,
  hemlineTarget,
  legScaleRatio,
  legsOf,
  lockHemline,
  MAX_LONGER_CM,
  measureHemline,
  revealHemline,
  type Legs,
} from './hemlineLock';

const W = 300;
const H = 600;
const STATURE = 165;
const WALL: [number, number, number] = [205, 200, 190];
const SKIN: [number, number, number] = [196, 140, 108];
const NAVY: [number, number, number] = [30, 34, 64];
const DENIM: [number, number, number] = [92, 128, 170];
const SHOULDER_Y = 150;
const HIP_Y = 270;
const TORSO_CM_PX = (TAU * STATURE) / (HIP_Y - SHOULDER_Y);
const LEG_PX = Math.round(((HIP_PER_HEIGHT - ANKLE_PER_HEIGHT) * STATURE) / TORSO_CM_PX);
const ANKLE_Y = HIP_Y + LEG_PX;
const KNEE_Y = Math.round((HIP_Y + ANKLE_Y) / 2);

function body(overrides: Record<number, { x: number; y: number }> = {}): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.2, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 170, SHOULDER_Y);
  set(12, 130, SHOULDER_Y);
  set(23, 160, HIP_Y);
  set(24, 140, HIP_Y);
  set(25, 159, KNEE_Y);
  set(26, 141, KNEE_Y);
  set(27, 158, ANKLE_Y);
  set(28, 142, ANKLE_Y);
  set(15, 215, 250);
  set(16, 85, 250);
  set(19, 218, 258);
  set(20, 82, 258);
  for (const [i, p] of Object.entries(overrides)) set(Number(i), p.x, p.y);
  return pts;
}

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: [number, number, number]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill, 255], (y * W + x) * 4);
}

function photo(shortsTo = 0): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, WALL);
  rect(a, 133, HIP_Y - 10, 147, ANKLE_Y + 6, SKIN);
  rect(a, 153, HIP_Y - 10, 167, ANKLE_Y + 6, SKIN);
  if (shortsTo) rect(a, 128, HIP_Y - 20, 172, shortsTo, DENIM);
  return a;
}

function wearing(hem: number, base = photo()): Uint8ClampedArray {
  const a = new Uint8ClampedArray(base);
  rect(a, 120, HIP_Y - 30, 180, hem, NAVY);
  return a;
}

function legs(): Legs {
  const l = legsOf(body(), W, H, STATURE);
  if (typeof l === 'string') throw new Error(l);
  return l;
}

const px = (a: Uint8ClampedArray, x: number, y: number) => [a[(y * W + x) * 4], a[(y * W + x) * 4 + 1], a[(y * W + x) * 4 + 2]];
const close = (a: number[], b: number[], tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

describe('reading a dress, skirt or shorts hem on the legs', () => {
  it('takes one scale from the legs and the torso when the stance is upright', () => {
    expect(legScaleRatio(body(), W, H, STATURE)).toBeCloseTo(1, 1);
    const l = legs();
    expect(l.cmPx).toBeCloseTo(TORSO_CM_PX, 1);
  });

  it('refuses a seated or foreshortened pose, where the legs and torso disagree', () => {
    const seated = body({ 25: { x: 159, y: HIP_Y + 30 }, 26: { x: 141, y: HIP_Y + 30 }, 27: { x: 158, y: HIP_Y + 60 }, 28: { x: 142, y: HIP_Y + 60 } });
    expect(legsOf(seated, W, H, STATURE)).toBe('pose');
    const hidden = body();
    hidden[27] = { ...hidden[27], v: 0.1 };
    expect(legsOf(hidden, W, H, STATURE)).toBe('no landmarks');
  });

  it('finds the hem where the new fabric stops on both legs', () => {
    const hem = measureHemline(photo(), wearing(340), W, H, legs());
    expect(hem).not.toBeNull();
    expect(Math.abs(hem!.row - 339)).toBeLessThanOrEqual(1);
    expect(Math.abs(hem!.legs[0] - hem!.legs[1])).toBeLessThanOrEqual(1);
    expect(hem!.bands[0][0]).toBeLessThanOrEqual(122);
    expect(hem!.bands[hem!.bands.length - 1][1]).toBeGreaterThanOrEqual(178);
  });

  it('reads no hem when what lies under it is the same colour (their own dark skirt under a dark one)', () => {
    const own = new Uint8ClampedArray(photo());
    rect(own, 120, 330, 180, 420, NAVY);
    expect(measureHemline(own, wearing(340, own), W, H, legs())).toBeNull();
  });

  it('places each shape where its size ends on this body', () => {
    const l = legs();
    const dress = hemlineTarget(l, 'dress', STATURE, 90);
    expect(dress.row).toBeCloseTo(SHOULDER_Y + (90 - EPS * STATURE) / l.cmPx, 3);
    const skirt = hemlineTarget(l, 'skirt', STATURE, 45);
    expect(skirt.row).toBeCloseTo(HIP_Y + (45 - (WAIST_PER_HEIGHT - HIP_PER_HEIGHT) * STATURE) / l.cmPx, 3);
    const shorts = hemlineTarget(l, 'shorts', STATURE, 12, 76);
    expect(shorts.row).toBeCloseTo(ANKLE_Y + (ANKLE_PER_HEIGHT * STATURE - (76 - 12)) / l.cmPx, 3);
    expect(hemlineTarget(l, 'shorts', STATURE, 20, 76).row).toBeGreaterThan(shorts.row);
    const maxi = hemlineTarget(l, 'dress', STATURE, 160);
    expect(maxi).toEqual({ row: l.ankle.y, atAnkle: true });
  });

  it('leaves the photo as drawn for uneven legs, hands at the hem, or a move too far', () => {
    const l = legs();
    const hem = measureHemline(photo(), wearing(340), W, H, l)!;
    expect(hemlineSkip(body(), W, H, l, hem, 350)).toBeNull();
    expect(hemlineSkip(body(), W, H, l, null, 350)).toBe('no hem');
    expect(hemlineSkip(body(), W, H, l, { ...hem, legs: [330, 350] }, 350)).toBe('uneven');
    expect(hemlineSkip(body(), W, H, l, hem, hem.row + (MAX_LONGER_CM + 1) / l.cmPx)).toBe('too far');
    const atHem = body({ 15: { x: 150, y: 342 } });
    expect(hemlineSkip(atHem, W, H, l, hem, 350)).toBe('hands');
  });

  it('shortens by more than the stretch allows only when their own photo shows bare legs there', () => {
    const l = legs();
    const hem = measureHemline(photo(), wearing(340), W, H, l)!;
    const target = hem.row - 11 / l.cmPx;
    expect(bareBetween(photo(), W, H, l, target, hem.row)).toBe(true);
    expect(bareBetween(photo(345), W, H, l, target, hem.row)).toBe(false);
    expect(hemlineSkip(body(), W, H, l, hem, target)).toBe('too far');
    expect(hemlineSkip(body(), W, H, l, hem, target, true)).toBeNull();
  });
});

describe('moving the hem', () => {
  it('lengthens the fabric down to the target and leaves the legs below it alone', () => {
    const l = legs();
    const drawn = wearing(340);
    const hem = measureHemline(photo(), drawn, W, H, l)!;
    const out = lockHemline(drawn, W, H, l, hem, 360, 1);
    expect(close(px(out, 150, 355), NAVY)).toBe(true);
    expect(close(px(out, 140, 365), SKIN)).toBe(true);
    expect(close(px(out, 140, 420), SKIN)).toBe(true);
    expect(px(out, 30, 355)).toEqual(px(drawn, 30, 355));
  });

  it('shortens by stretching the legs below when nothing can be revealed', () => {
    const l = legs();
    const drawn = wearing(340);
    const hem = measureHemline(photo(), drawn, W, H, l)!;
    const out = lockHemline(drawn, W, H, l, hem, 325, 1);
    expect(close(px(out, 150, 320), NAVY)).toBe(true);
    expect(close(px(out, 140, 330), SKIN)).toBe(true);
  });

  it('shortens by showing their own photo in the rows the fabric gave up, with nothing stretched', () => {
    const l = legs();
    const drawn = wearing(340);
    const hem = measureHemline(photo(), drawn, W, H, l)!;
    const out = revealHemline(drawn, photo(), W, H, hem, 310, 1);
    expect(close(px(out, 150, 305), NAVY)).toBe(true);
    expect(close(px(out, 150, 320), WALL)).toBe(true);
    expect(close(px(out, 140, 320), SKIN)).toBe(true);
    expect(px(out, 140, 420)).toEqual(px(drawn, 140, 420));
  });
});
