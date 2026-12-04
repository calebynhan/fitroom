import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { TAU } from '../tryon/hemLock';
import { chestWidthCm, chestWidthPx, expectedWidthGainCm, roomier, runThrough } from './roomier';

const W = 200;
const H = 400;
const BEIGE: [number, number, number] = [200, 180, 150];
const BLACK: [number, number, number] = [30, 30, 40];

/** Shoulders at y 100 (x 80 / 120), hips at y 200 (x 86 / 114): 100 px of torso. */
function body(): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  return pts;
}

function image(fill: [number, number, number]): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) a.set([...fill, 255], i * 4);
  return a;
}

function tee(x0: number, x1: number): Uint8ClampedArray {
  const a = image(BEIGE);
  for (let y = 90; y < 230; y += 1) for (let x = x0; x < x1; x += 1) a.set([...BLACK, 255], (y * W + x) * 4);
  return a;
}

describe('roomier', () => {
  it('measures the run through the centre, bridging small gaps but not the space beside the body', () => {
    const row = new Set([...Array.from({ length: 40 }, (_, i) => 80 + i), 121, 122, 150]); // 80-119, gap of 1, 121-122, far 150
    const is = (x: number) => row.has(x);
    expect(runThrough(is, W, 0, 100)).toBe(122 - 80 + 1);
    expect(runThrough(is, W, 0, 10)).toBe(0); // the centre isn't on the garment
  });

  it('reads the chest width of the drawn top in cm, from the torso landmarks and height', () => {
    const cmPx = (TAU * 178) / 100;
    expect(chestWidthCm(image(BEIGE), tee(70, 130), W, H, body(), 178)).toBeCloseTo(60 * cmPx, 6);
    expect(chestWidthCm(image(BEIGE), tee(65, 135), W, H, body(), 178)! - chestWidthCm(image(BEIGE), tee(70, 130), W, H, body(), 178)!).toBeCloseTo(10 * cmPx, 6);
  });

  it('gives no width without a garment on the chest or without landmarks', () => {
    expect(chestWidthPx(() => false, W, H, body())).toBeNull();
    const hidden = body().map((p, i) => (i === 23 ? { ...p, v: 0.1 } : p));
    expect(chestWidthPx(() => true, W, H, hidden)).toBeNull();
    expect(chestWidthCm(image(BEIGE), image(BEIGE), W, H, body(), 178)).toBeNull();
  });

  it('compares the gain in the photo with the chart: a round body looks c / pi wider', () => {
    expect(expectedWidthGainCm(6 * Math.PI)).toBeCloseTo(6, 9);
    expect(roomier(50, 50, 100, 106).ratio).toBe(0); // drawn the same: not roomier
    expect(roomier(50, 50 + 6 / Math.PI, 100, 106).ratio).toBeCloseTo(1, 9);
    expect(roomier(50, 52, 100, 100).ratio).toBe(0); // no bigger on the chart: nothing expected
  });
});
