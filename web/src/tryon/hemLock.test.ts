import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { applyTopLock, cmPerPx, EPS, handLimits, lockHem, MAX_MOVE_CM, measureHem, predictHemRow, sameHem, skipReason, TAU, torsoCrop } from './hemLock';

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

  it('never moves the hands beside the hem', () => {
    // Hands hang right beside the hem. Two things once put them inside the band, where they were stretched or squashed
    // with the hem: stray garment-coloured pixels beyond the arms widening it, and a wide fade at its edges.
    const SKIN: [number, number, number] = [220, 170, 140];
    const b = body();
    const before = image(BEIGE);
    const after = image(BEIGE);
    for (const img of [before, after]) for (const cx of [50, 150]) rect(img, cx - 6, 215, cx + 6, 275, SKIN); // hands at the wrists (x 50, 150)
    rect(after, 70, 90, 130, 260, BLACK);
    rect(after, 36, 248, 40, 258, BLACK); // stray dark pixels beyond each hand, changed by the try-on
    rect(after, 160, 248, 164, 258, BLACK);
    const hem = measureHem(before, after, W, H, b)!;
    // the band is the tee's own run through the centre, not everything garment-coloured in reach
    expect(Math.abs(hem.x0 - 70)).toBeLessThanOrEqual(1);
    expect(Math.abs(hem.x1 - 129)).toBeLessThanOrEqual(1);
    const cm = cmPerPx(b, W, H, 178)!;
    // and it stops short of each hand: 3 cm either side of the wrist, plus half a centimetre clear
    const limits = handLimits(b, W, H, cm);
    expect(limits.left).toBeCloseTo(50 + 3.5 / cm, 6);
    expect(limits.right).toBeCloseTo(150 - 3.5 / cm, 6);
    for (const to of [235, 285]) {
      const locked = applyTopLock(after, W, H, b, hem, to, 1, cm).data;
      expect(Math.abs(measureHem(before, locked, W, H, b)!.row - to)).toBeLessThanOrEqual(1.5);
      // every pixel of both hands, and everything outside them, exactly as it was
      for (let y = 200; y < 300; y += 1) {
        for (const [x0, x1] of [[0, 60], [140, W]]) {
          expect(locked.subarray((y * W + x0) * 4, (y * W + x1) * 4)).toEqual(after.subarray((y * W + x0) * 4, (y * W + x1) * 4));
        }
      }
    }
    // a hand resting on the hip, inside the garment's columns: the remap stops at it
    const onHip = lockHem(after, W, H, 259, 285, 70, 129, 125, { left: 90, right: Infinity });
    for (let y = 200; y < 300; y += 1) expect(onHip.subarray(y * W * 4, (y * W + 90) * 4)).toEqual(after.subarray(y * W * 4, (y * W + 90) * 4));
    // hands covering most of the hem: nothing worth moving
    expect(skipReason(body({ 15: { x: 118, y: 250 }, 16: { x: 82, y: 250 } }), W, H, hem, 262, cm)).toBe('hands');
  });

  it('gives up when trousers of the same colour carry the garment past the hips', () => {
    const before = image(BEIGE);
    const after = image(BEIGE);
    rect(after, 70, 90, 130, H, BLACK); // top and trousers both black, to the bottom of the photo
    expect(measureHem(before, after, W, H, body())).toBeNull();
  });

  it('takes the whole width of a tee lit from one side, not just the part near its median colour', () => {
    // real try-on: 62 at the lit edge, 21 at the other; one colour +-40 left the lit 4.6 cm out of the band, and that
    // strip stayed behind when the hem moved
    const before = image(BEIGE);
    const after = image(BEIGE);
    for (let x = 70; x < 130; x += 1) {
      const v = Math.round(20 + ((129 - x) / 59) * 70); // 90 at the left edge, 20 at the right
      rect(after, x, 90, x + 1, 260, [v, v, v + 6]);
    }
    const hem = measureHem(before, after, W, H, body());
    expect(hem).not.toBeNull();
    expect(Math.abs(hem!.row - 259)).toBeLessThanOrEqual(1);
    expect(hem!.x0).toBeLessThanOrEqual(71);
    expect(hem!.x1).toBeGreaterThanOrEqual(128);
    // and it stops at the fabric: a grey shadow beside the tee (a jump in colour) is not part of it
    rect(after, 60, 90, 70, 260, [140, 130, 115]);
    const beside = measureHem(before, after, W, H, body());
    expect(beside!.x0).toBeGreaterThanOrEqual(69);
  });

  it('tells when the trousers pass redrew the hem that was read on the top-only photo', () => {
    const { before, after: top } = tryOn(260);
    const hem = measureHem(before, top, W, H, body())!;
    const cm = cmPerPx(body(), W, H, 178)!;
    // trousers below the hem, the tee untouched: the same hem
    const kept = top.slice();
    rect(kept, 60, 260, 140, H, [190, 176, 142]);
    expect(sameHem(top, kept, W, H, hem, cm)).toBe(true);
    // the trousers drawn 3.4 cm up over the tee (real run: beige trousers after a black tee): not the same hem
    const raised = top.slice();
    rect(raised, 60, 260 - Math.round(3.4 / cm), 140, H, [190, 176, 142]);
    expect(sameHem(top, raised, W, H, hem, cm)).toBe(false);
    // a few redrawn pixels (a fold, compression) don't count
    const speck = kept.slice();
    rect(speck, 95, 252, 99, 256, [90, 90, 90]);
    expect(sameHem(top, speck, W, H, hem, cm)).toBe(true);
  });

  it('crops the comparison to the part that shows the length: under the chin to mid-thigh, about 3:4, inside the photo', () => {
    // torso 100 px (shoulders y 100, hips y 200): 197 px tall from y 78, 147.75 px wide around x 100
    const crop = torsoCrop(body(), W, H)!;
    expect(crop.y * H).toBeCloseTo(78, 6);
    expect(crop.h * H).toBeCloseTo(197, 6);
    expect(crop.w * W).toBeCloseTo(147.75, 6);
    expect(crop.x * W).toBeCloseTo(100 - 73.875, 6);
    expect(crop.aspect).toBeCloseTo(0.75, 6);
    // the longest hem the chart can put on this body (XXL 77 cm at 160 cm) is inside it
    expect(predictHemRow(body(), W, H, 160, 77)!).toBeLessThan((crop.y + crop.h) * H);
    // a body near the photo's edge: the crop stays inside the photo
    const edge = torsoCrop(body({ 11: { x: 30, y: 20 }, 12: { x: 2, y: 20 }, 23: { x: 26, y: 120 }, 24: { x: 6, y: 120 } }), W, H)!;
    expect(edge.x).toBeGreaterThanOrEqual(0);
    expect(edge.y).toBeGreaterThanOrEqual(0);
    expect(edge.x + edge.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(edge.y + edge.h).toBeLessThanOrEqual(1 + 1e-9);
    // no landmarks, no crop
    const noHips = body();
    noHips[24] = { ...noHips[24], v: 0 };
    expect(torsoCrop(noHips, W, H)).toBeNull();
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
