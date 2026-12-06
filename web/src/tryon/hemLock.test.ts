import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { applyTopLock, cmPerPx, EPS, handLimits, lockHem, MAX_MOVE_CM, measureHem, predictHemRow, sameHem, skipReason, TAU, torsoCrop } from './hemLock';

const W = 200;
const H = 400;
const BEIGE: [number, number, number] = [200, 180, 150];
const BLACK: [number, number, number] = [30, 30, 40];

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

function tryOn(hem: number) {
  const before = image(BEIGE);
  const after = image(BEIGE);
  rect(after, 70, 90, 130, hem, BLACK);
  return { before, after };
}

describe('hem lock', () => {
  it('scales from the shoulder-to-hip landmarks and the stated height', () => {
    expect(cmPerPx(body(), W, H, 178)).toBeCloseTo((TAU * 178) / 100, 6);
    expect(predictHemRow(body(), W, H, 178, 69)).toBeCloseTo(100 + (69 - EPS * 178) / ((TAU * 178) / 100), 6);
    const step = predictHemRow(body(), W, H, 178, 72)! - predictHemRow(body(), W, H, 178, 69)!;
    expect(step * cmPerPx(body(), W, H, 178)!).toBeCloseTo(3, 6);
  });

  it('keeps TAU at its calibrated value', () => {
    expect(TAU).toBe(0.304);
  });

  function darkOverDark(hem: number) {
    const before = image(BEIGE);
    rect(before, 70, 90, 130, 240, [40, 40, 46]);
    rect(before, 90, 120, 110, 140, [80, 80, 85]);
    rect(before, 72, 240, 128, H, [135, 135, 145]);
    const after = new Uint8ClampedArray(before);
    rect(after, 70, 90, 130, hem, [26, 26, 34]);
    for (let k = 0; k < 8; k += 1) rect(after, 70, hem + k, 130, hem + k + 1, [26 + 14 * k, 26 + 14 * k, 34 + 14 * k]);
    for (let y = 150; y < hem; y += 7) rect(after, 70, y, 130, y + 1, [70, 70, 78]);
    return { before, after };
  }

  it('reads a dark tee over a dark top of their own, where most of it did not change (a real photo: dark sweatshirt, primed trousers)', () => {
    const { before, after } = darkOverDark(260);
    const hem = measureHem(before, after, W, H, body());
    expect(hem).not.toBeNull();
    expect(Math.abs(hem!.row - 260)).toBeLessThanOrEqual(2);
    expect(hem!.x0).toBeLessThanOrEqual(72);
    expect(hem!.x1).toBeGreaterThanOrEqual(127);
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
      expect(locked.subarray(0, 120 * W * 4)).toEqual(after.subarray(0, 120 * W * 4));
    }
  });

  it('never moves the hands beside the hem', () => {
    const SKIN: [number, number, number] = [220, 170, 140];
    const b = body();
    const before = image(BEIGE);
    const after = image(BEIGE);
    for (const img of [before, after]) for (const cx of [50, 150]) rect(img, cx - 6, 215, cx + 6, 275, SKIN);
    rect(after, 70, 90, 130, 260, BLACK);
    rect(after, 36, 248, 40, 258, BLACK);
    rect(after, 160, 248, 164, 258, BLACK);
    const hem = measureHem(before, after, W, H, b)!;
    expect(Math.abs(hem.x0 - 70)).toBeLessThanOrEqual(1);
    expect(Math.abs(hem.x1 - 129)).toBeLessThanOrEqual(1);
    const cm = cmPerPx(b, W, H, 178)!;
    const limits = handLimits(b, W, H, cm);
    expect(limits.left).toBeCloseTo(50 + 3.5 / cm, 6);
    expect(limits.right).toBeCloseTo(150 - 3.5 / cm, 6);
    for (const to of [235, 285]) {
      const locked = applyTopLock(after, W, H, b, hem, to, 1, cm).data;
      expect(Math.abs(measureHem(before, locked, W, H, b)!.row - to)).toBeLessThanOrEqual(1.5);
      for (let y = 200; y < 300; y += 1) {
        for (const [x0, x1] of [[0, 60], [140, W]]) {
          expect(locked.subarray((y * W + x0) * 4, (y * W + x1) * 4)).toEqual(after.subarray((y * W + x0) * 4, (y * W + x1) * 4));
        }
      }
    }
    const onHip = lockHem(after, W, H, 259, 285, 70, 129, 125, { left: 90, right: Infinity });
    for (let y = 200; y < 300; y += 1) expect(onHip.subarray(y * W * 4, (y * W + 90) * 4)).toEqual(after.subarray(y * W * 4, (y * W + 90) * 4));
    expect(skipReason(body({ 15: { x: 118, y: 250 }, 16: { x: 82, y: 250 } }), W, H, hem, 262, cm)).toBe('hands');
  });

  it('gives up when trousers of the same colour carry the garment past the hips', () => {
    const before = image(BEIGE);
    const after = image(BEIGE);
    rect(after, 70, 90, 130, H, BLACK);
    expect(measureHem(before, after, W, H, body())).toBeNull();
  });

  it('takes the whole width of a tee lit from one side, not just the part near its median colour', () => {
    const before = image(BEIGE);
    const after = image(BEIGE);
    for (let x = 70; x < 130; x += 1) {
      const v = Math.round(20 + ((129 - x) / 59) * 70);
      rect(after, x, 90, x + 1, 260, [v, v, v + 6]);
    }
    const hem = measureHem(before, after, W, H, body());
    expect(hem).not.toBeNull();
    expect(Math.abs(hem!.row - 259)).toBeLessThanOrEqual(1);
    expect(hem!.x0).toBeLessThanOrEqual(71);
    expect(hem!.x1).toBeGreaterThanOrEqual(128);
    rect(after, 60, 90, 70, 260, [140, 130, 115]);
    const beside = measureHem(before, after, W, H, body());
    expect(beside!.x0).toBeGreaterThanOrEqual(69);
  });

  it('tells when the trousers pass redrew the hem that was read on the top-only photo', () => {
    const { before, after: top } = tryOn(260);
    const hem = measureHem(before, top, W, H, body())!;
    const cm = cmPerPx(body(), W, H, 178)!;
    const same = (finished: Uint8ClampedArray) => sameHem(before, top, finished, W, H, body(), hem, cm);
    const TROUSERS: [number, number, number] = [190, 176, 142];
    const kept = top.slice();
    rect(kept, 60, 260, 140, H, TROUSERS);
    expect(same(kept)).toBe(true);
    const raised = top.slice();
    rect(raised, 60, 260 - Math.round(3.4 / cm), 140, H, TROUSERS);
    expect(same(raised)).toBe(false);
    const speck = kept.slice();
    rect(speck, 95, 252, 99, 256, [90, 90, 90]);
    expect(same(speck)).toBe(true);
    const longer = kept.slice();
    rect(longer, 70, 260, 130, 260 + Math.round(3 / cm), BLACK);
    expect(same(longer)).toBe(false);
    const black = top.slice();
    rect(black, 60, 260, 140, H, [34, 34, 42]);
    expect(same(black)).toBe(true);
  });

  it('does not take new trousers beside a hem that is not level for a redrawn hem', () => {
    const cm = cmPerPx(body(), W, H, 178)!;
    const drop = Math.round(4 / cm);
    const before = image(BEIGE);
    const top = image(BEIGE);
    rect(top, 70, 90, 130, 262 - drop, BLACK);
    rect(top, 84, 262 - drop, 116, 262, BLACK);
    const hem = measureHem(before, top, W, H, body())!;
    expect(Math.abs(hem.row - 261)).toBeLessThanOrEqual(1);
    const finished = top.slice();
    for (let y = 262 - drop; y < H; y += 1) {
      for (let x = 60; x < 140; x += 1) {
        const i = (y * W + x) * 4;
        if (top[i] !== BLACK[0]) finished.set([120, 130, 160, 255], i);
      }
    }
    expect(sameHem(before, top, finished, W, H, body(), hem, cm)).toBe(true);
  });

  it('reads no hem over trousers of the top\'s own colour in the shopper\'s photo', () => {
    const JEANS: [number, number, number] = [28, 28, 34];
    const before = image(BEIGE);
    rect(before, 70, 90, 130, 272, [225, 228, 230]);
    rect(before, 72, 272, 128, H, JEANS);
    const after = before.slice();
    rect(after, 70, 90, 130, 260, BLACK);
    rect(after, 72, 260, 128, 272, JEANS);
    expect(measureHem(before, after, W, H, body())).toBeNull();
    const navy = before.slice();
    rect(navy, 72, 272, 128, H, [30, 35, 50]);
    const navyAfter = navy.slice();
    rect(navyAfter, 70, 90, 130, 260, BLACK);
    rect(navyAfter, 72, 260, 128, 272, [30, 35, 50]);
    expect(measureHem(navy, navyAfter, W, H, body())).toBeNull();
    const blue = before.slice();
    rect(blue, 72, 272, 128, H, [70, 95, 140]);
    const blueAfter = blue.slice();
    rect(blueAfter, 70, 90, 130, 260, BLACK);
    rect(blueAfter, 72, 260, 128, 272, [70, 95, 140]);
    expect(Math.abs(measureHem(blue, blueAfter, W, H, body())!.row - 259)).toBeLessThanOrEqual(1);
  });

  it('crops the comparison to the part that shows the length: under the chin to mid-thigh, about 3:4, inside the photo', () => {
    const crop = torsoCrop(body(), W, H)!;
    expect(crop.y * H).toBeCloseTo(78, 6);
    expect(crop.h * H).toBeCloseTo(197, 6);
    expect(crop.w * W).toBeCloseTo(147.75, 6);
    expect(crop.x * W).toBeCloseTo(100 - 73.875, 6);
    expect(crop.aspect).toBeCloseTo(0.75, 6);
    expect(predictHemRow(body(), W, H, 160, 77)!).toBeLessThan((crop.y + crop.h) * H);
    const edge = torsoCrop(body({ 11: { x: 30, y: 20 }, 12: { x: 2, y: 20 }, 23: { x: 26, y: 120 }, 24: { x: 6, y: 120 } }), W, H)!;
    expect(edge.x).toBeGreaterThanOrEqual(0);
    expect(edge.y).toBeGreaterThanOrEqual(0);
    expect(edge.x + edge.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(edge.y + edge.h).toBeLessThanOrEqual(1 + 1e-9);
    const noHips = body();
    noHips[24] = { ...noHips[24], v: 0 };
    expect(torsoCrop(noHips, W, H)).toBeNull();
  });

  it('leaves tucked hems, hands in front of the hem and implausible moves alone', () => {
    const b = body();
    const cm = cmPerPx(b, W, H, 178)!;
    const hem = { row: 260, x0: 70, x1: 130 };
    expect(skipReason(b, W, H, hem, 262, cm)).toBeNull();
    expect(skipReason(b, W, H, { ...hem, row: 175 }, 240, cm)).toBe('tucked');
    expect(skipReason(b, W, H, { ...hem, row: 188 }, 196, cm)).toBeNull();
    expect(skipReason(body({ 15: { x: 105, y: 250 } }), W, H, hem, 262, cm)).toBe('hands');
    expect(skipReason(b, W, H, hem, 260 + (MAX_MOVE_CM + 1) / cm, cm)).toBe('too far');
    expect(skipReason(b, W, H, null, 262, cm)).toBe('no hem');
    const noHips = body();
    noHips[23] = { ...noHips[23], v: 0.1 };
    expect(skipReason(noHips, W, H, hem, 262, cm)).toBe('no landmarks');
  });
});
