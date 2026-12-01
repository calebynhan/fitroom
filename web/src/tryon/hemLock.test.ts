import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { cmPerPx, EPS, lockHem, MAX_MOVE_CM, measureHem, predictHemRow, skipReason, TAU } from './hemLock';

const W = 200;
const H = 400;
const BEIGE: [number, number, number] = [200, 180, 150];
const BLACK: [number, number, number] = [30, 30, 40];

/** A standing body: shoulders at y 100 (x 80 / 120), hips at y 200 (x 86 / 114), wrists beside the hips. */
function body(overrides: Record<number, { x: number; y: number }> = {}): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  set(15, 150, 230);
  set(16, 50, 230);
  for (const [i, p] of Object.entries(overrides)) set(Number(i), p.x, p.y);
  return pts;
}

function image(fill: [number, number, number]): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) a.set([...fill, 255], i * 4);
  return a;
}

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: [number, number, number]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill, 255], (y * W + x) * 4);
}

/** The photo (beige) and the try-on: a black tee from the shoulders down to `hem` (exclusive), 70-130 wide. */
function tryOn(hem: number) {
  const before = image(BEIGE);
  const after = image(BEIGE);
  rect(after, 70, 90, 130, hem, BLACK);
  return { before, after };
}

describe('hem lock', () => {
  it('scales from the shoulder-to-hip landmarks and the stated height', () => {
    // 100 px shoulders to hips = 0.304 x 178 cm
    expect(cmPerPx(body(), W, H, 178)).toBeCloseTo((TAU * 178) / 100, 6);
    // a 69 cm tee starts 0.062 x 178 cm above the shoulder line
    expect(predictHemRow(body(), W, H, 178, 69)).toBeCloseTo(100 + (69 - EPS * 178) / ((TAU * 178) / 100), 6);
    // a size up (+3 cm length) ends 3 cm lower
    const step = predictHemRow(body(), W, H, 178, 72)! - predictHemRow(body(), W, H, 178, 69)!;
    expect(step * cmPerPx(body(), W, H, 178)!).toBeCloseTo(3, 6);
  });

  it('finds the hem the try-on drew, and where the garment sits', () => {
    const { before, after } = tryOn(260);
    const hem = measureHem(before, after, W, H, body());
    expect(hem).not.toBeNull();
    expect(Math.abs(hem!.row - 259)).toBeLessThanOrEqual(1);
    expect(hem!.x0).toBeLessThanOrEqual(71);
    expect(hem!.x1).toBeGreaterThanOrEqual(128);
  });

  it('moves the hem to the target row, longer or shorter', () => {
    for (const to of [235, 285]) {
      const { before, after } = tryOn(260);
      const hem = measureHem(before, after, W, H, body())!;
      const locked = lockHem(after, W, H, hem.row, to, hem.x0, hem.x1, 125);
      const again = measureHem(before, locked, W, H, body())!;
      expect(Math.abs(again.row - to)).toBeLessThanOrEqual(1.5);
      // nothing above the band moves
      expect(locked.subarray(0, 120 * W * 4)).toEqual(after.subarray(0, 120 * W * 4));
    }
  });

  it('gives up when trousers of the same colour carry the garment past the hips', () => {
    const before = image(BEIGE);
    const after = image(BEIGE);
    rect(after, 70, 90, 130, H, BLACK); // top and trousers both black, to the bottom of the photo
    expect(measureHem(before, after, W, H, body())).toBeNull();
  });

  it('leaves tucked hems, hands in front of the hem and implausible moves alone', () => {
    const b = body();
    const cm = cmPerPx(b, W, H, 178)!;
    const hem = { row: 260, x0: 70, x1: 130 };
    expect(skipReason(b, W, H, hem, 262, cm)).toBeNull();
    // tucked: the hem at the waistband (above the hips) where the chart puts it below them
    expect(skipReason(b, W, H, { ...hem, row: 185 }, 240, cm)).toBe('tucked');
    // hands clasped in front of the hem
    expect(skipReason(body({ 15: { x: 105, y: 250 } }), W, H, hem, 262, cm)).toBe('hands');
    // more than MAX_MOVE_CM
    expect(skipReason(b, W, H, hem, 260 + (MAX_MOVE_CM + 1) / cm, cm)).toBe('too far');
    expect(skipReason(b, W, H, null, 262, cm)).toBe('no hem');
    const noHips = body();
    noHips[23] = { ...noHips[23], v: 0.1 };
    expect(skipReason(noHips, W, H, hem, 262, cm)).toBe('no landmarks');
  });
});
