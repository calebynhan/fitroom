import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { ownTopKeep } from './keepTop';
import { neutralHemRow, planPreset, presetPixels } from './presetHem';

const W = 200;
const H = 400;
const WALL: [number, number, number] = [205, 200, 190];
const KHAKI: [number, number, number] = [176, 150, 112];
const BLUE: [number, number, number] = [150, 180, 215];

function body(wrist: [number, number] = [150, 230]): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  set(15, ...wrist);
  set(16, 50, 230);
  for (const i of [17, 19, 21]) pts[i] = { ...pts[15] };
  for (const i of [18, 20, 22]) pts[i] = { ...pts[16] };
  return pts;
}

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: [number, number, number]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill, 255], (y * W + x) * 4);
}

function photo(topTo: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, WALL);
  rect(a, 72, 200, 128, H, KHAKI);
  rect(a, 70, 90, 130, topTo, BLUE);
  return a;
}

function hemOf(px: Uint8ClampedArray): number {
  const keep = ownTopKeep(px, W, H, body())!;
  let end = -1;
  for (let y = 0; y < H; y += 1) if (keep[y * W + 100] > 0) end = y;
  return end;
}

describe("setting the shopper's own top to one length before the top pass", () => {
  it('puts the neutral hem 0.12 torso lengths under the hips', () => {
    expect(neutralHemRow(body(), W, H)).toBeCloseTo(212, 6);
    expect(neutralHemRow([], W, H)).toBeNull();
  });

  it('takes the row from the shoulders and ankles when the feet show, so a long top pulling the hips down moves nothing', () => {
    const withFeet = (hipY: number) => {
      const b = body();
      for (const i of [23, 24]) b[i] = { ...b[i], y: hipY / H };
      for (const i of [27, 28]) b[i] = { x: 0.5, y: 380 / H, v: 0.9 };
      return b;
    };
    expect(neutralHemRow(withFeet(200), W, H)).toBeCloseTo(100 + 0.47 * 280, 6);
    expect(neutralHemRow(withFeet(208), W, H)).toBeCloseTo(100 + 0.47 * 280, 6);
  });

  it('moves a long and a short own top to the same row', () => {
    for (const topTo of [195, 222, 232]) {
      const done = presetPixels(photo(topTo), W, H, body());
      if (typeof done === 'string') throw new Error(done);
      expect(done.plan.from).toBe(topTo - 1);
      expect(done.plan.to).toBe(212);
      expect(Math.abs(hemOf(done.data) - 212)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves the wall beside the top and the photo above it alone', () => {
    const before = photo(232);
    const done = presetPixels(before, W, H, body());
    if (typeof done === 'string') throw new Error(done);
    for (const [x, y] of [[20, 230], [180, 300], [100, 50], [100, 120]]) {
      const i = (y * W + x) * 4;
      expect([...done.data.slice(i, i + 3)]).toEqual([...before.slice(i, i + 3)]);
    }
  });

  it('leaves a top that is already near the row, tucked, held or out of reach as it is', () => {
    expect(planPreset(photo(213), W, H, body())).toBe('close');
    expect(planPreset(photo(178), W, H, body())).toBe('tucked');
    expect(planPreset(photo(232), W, H, body([100, 190]))).toBe('hands');
    const fingersIn = body();
    fingersIn[19] = { x: 105 / W, y: 250 / H, v: 0.9 };
    expect(planPreset(photo(232), W, H, fingersIn)).toBe('hands');
    expect(planPreset(photo(H), W, H, body())).toBe('no top');
    expect(planPreset(photo(232), W, H, [])).toBe('no landmarks');
  });
});
