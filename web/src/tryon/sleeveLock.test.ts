import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { applyTopLock, garmentOf, measureHem, TAU } from './hemLock';
import { armOf, frontal, KAPPA, lockSleeve, MAX_SLEEVE_MOVE_CM, measureSleeve, predictSleeveEnd, sleeveSkip } from './sleeveLock';

const W = 200;
const H = 400;
const BEIGE: [number, number, number] = [200, 180, 150];
const SKIN: [number, number, number] = [220, 170, 140];
const BLACK: [number, number, number] = [30, 30, 40];
/** 100 px from shoulders to hips at 178 cm. */
const CM_PX = (TAU * 178) / 100;

/** Facing the camera: shoulders at y 100 (x 70 / 130), hips at y 200, arms straight down, wrists by the thighs. */
function body(overrides: Record<number, { x: number; y: number }> = {}): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 130, 100);
  set(12, 70, 100);
  set(13, 130, 170);
  set(14, 70, 170);
  set(15, 130, 235);
  set(16, 70, 235);
  set(23, 114, 200);
  set(24, 86, 200);
  for (const [i, p] of Object.entries(overrides)) set(Number(i), p.x, p.y);
  return pts;
}

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: [number, number, number]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill, 255], (y * W + x) * 4);
}

/** A try-on: a black tee on the torso, bare arms, and black sleeves down to `sleeveEnd` (exclusive). */
function tryOn(sleeveEnd: number): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, BEIGE);
  for (const cx of [70, 130]) rect(a, cx - 8, 100, cx + 8, 240, SKIN); // arms
  rect(a, 78, 90, 122, 260, BLACK); // the tee's body
  for (const cx of [70, 130]) rect(a, cx - 10, 92, cx + 10, sleeveEnd, BLACK); // sleeves
  return a;
}

const black = (a: Uint8ClampedArray) => (x: number, y: number) => a[(y * W + x) * 4] < 80;

describe('sleeve lock', () => {
  it('puts a sleeve where the chart says, from the shoulder landmark and the stated height', () => {
    // UNIQLO measures from the centre back: a 45 cm sleeve ends 45 - 0.129 x 178 = 22 cm below the shoulder landmark
    expect(predictSleeveEnd(178, 45, CM_PX) * CM_PX).toBeCloseTo(45 - KAPPA * 178, 6);
    // a size up (+2 cm) ends 2 cm further down the arm
    expect((predictSleeveEnd(178, 47, CM_PX) - predictSleeveEnd(178, 45, CM_PX)) * CM_PX).toBeCloseTo(2, 6);
  });

  it('reads the pose: the arm, and how far the body is turned', () => {
    expect(armOf(body(), W, H, 'left')).toMatchObject({ sx: 130, sy: 100, ux: 0, uy: 1, len: 70 });
    // an arm hanging straight goes on past the elbow; a bent one stops there
    expect(armOf(body(), W, H, 'left')!.reach).toBeCloseTo(91, 6);
    expect(armOf(body({ 15: { x: 95, y: 190 } }), W, H, 'left')!.reach).toBe(70);
    expect(frontal(body(), W, H)).toBeCloseTo(0.6, 6);
    const hidden = body();
    hidden[13] = { ...hidden[13], v: 0.1 };
    expect(armOf(hidden, W, H, 'left')).toBeNull();
  });

  it('finds where the sleeve the try-on drew ends, and how wide the band is', () => {
    const a = tryOn(130);
    for (const side of ['left', 'right'] as const) {
      const arm = armOf(body(), W, H, side)!;
      const m = measureSleeve(black(a), W, H, arm, CM_PX, 100)!;
      expect(Math.abs(m.end - 29)).toBeLessThanOrEqual(1); // the sleeve's last row is y 129, 29 px below the shoulder
      // outwards: the sleeve reaches 9-10 px from the arm, plus 1.5 cm; inwards: 9 cm, over the sleeve's inner half
      expect(Math.abs(m.outer - (9.5 + 1.5 / CM_PX))).toBeLessThanOrEqual(1);
      expect(m.inner).toBeCloseTo(9 / CM_PX, 6);
      // the normal (-uy, ux) of an arm pointing down is -x: outside is +x for the arm at x 130, -x for the one at x 70
      expect(m.outerSign).toBe(side === 'left' ? -1 : 1);
    }
    // a hole in the sleeve (shadow: the predicate has gaps) doesn't end it early
    const holed = tryOn(130);
    rect(holed, 120, 105, 140, 115, SKIN);
    expect(Math.abs(measureSleeve(black(holed), W, H, armOf(body(), W, H, 'left')!, CM_PX, 100)!.end - 29)).toBeLessThanOrEqual(1);
    // bare arms: nothing to move
    const bare = tryOn(92);
    expect(measureSleeve(black(bare), W, H, armOf(body(), W, H, 'left')!, CM_PX, 100)).toBeNull();
  });

  it('moves the sleeve end to the target, longer or shorter, and nothing else', () => {
    for (const to of [22, 38]) {
      const a = tryOn(130);
      const arm = armOf(body(), W, H, 'left')!;
      const m = measureSleeve(black(a), W, H, arm, CM_PX, 100)!;
      const locked = lockSleeve(a, W, H, arm, m, to);
      const again = measureSleeve(black(locked), W, H, arm, CM_PX, 100)!;
      expect(Math.abs(again.end - to)).toBeLessThanOrEqual(1.5);
      // the whole sleeve edge moved together: its outer corner is at the target too
      const edge = (x: number) => Math.max(...Array.from({ length: 80 }, (_, i) => 95 + i).filter((y) => black(locked)(x, y)));
      expect(Math.abs(edge(138) - (100 + to))).toBeLessThanOrEqual(2);
      expect(Math.abs(edge(123) - (100 + to))).toBeLessThanOrEqual(2);
      // the other arm, the head and everything below the elbow are untouched
      const other = measureSleeve(black(locked), W, H, armOf(body(), W, H, 'right')!, CM_PX, 100)!;
      expect(Math.abs(other.end - 29)).toBeLessThanOrEqual(1);
      expect(locked.subarray(0, 100 * W * 4)).toEqual(a.subarray(0, 100 * W * 4));
      expect(locked.subarray(171 * W * 4)).toEqual(a.subarray(171 * W * 4));
    }
  });

  it('keeps the moved sleeve its own colour out to its edge: no pale band where it blends with the wall', () => {
    // The standing fixture (PR #22): lengthened, each sleeve got a light grey band along its outer edge. The band's fade
    // into the untouched photo started inside the sleeve (30% of the band, which ends 1.5 cm past the sleeve's edge), and
    // the edge was read where the garment predicate first failed, not where the sleeve ends: at a lit fold, or where a
    // sleeve lit from the side drifts out of the garment's colour (the left sleeve there runs from 26 to 69 in luma).
    // Two such sleeves, both reaching x 139 (9 px out from the arm's line at x 130):
    const FOLD: [number, number, number] = [110, 110, 120];
    const cases: [string, (a: Uint8ClampedArray) => void][] = [
      // a lighter column at x 135 that the predicate misses, with black on to x 139
      ['a fold', (a) => rect(a, 135, 92, 136, 130, FOLD)],
      // the outer 7 px lit, a little lighter each pixel: the predicate (< 80) stops at x 134, the fabric goes on
      ['a rim lit from the side', (a) => [72, 76, 80, 84, 88, 92, 96].forEach((v, i) => rect(a, 133 + i, 92, 134 + i, 130, [v, v, v + 10]))],
    ];
    const px = (d: Uint8ClampedArray, x: number, y: number) => Array.from(d.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));
    const off = (d: Uint8ClampedArray, x: number, y: number, want: number[]) => Math.max(...px(d, x, y).map((v, c) => Math.abs(v - want[c])));
    for (const [name, paint] of cases) {
      const a = tryOn(130);
      paint(a);
      // what the try-on changed: everything but the beige wall and the skin of the shopper's photo
      const changed = Uint8Array.from({ length: W * H }, (_, i) => (a[i * 4] < 150 ? 1 : 0));
      const arm = armOf(body(), W, H, 'left')!;
      const m = measureSleeve(black(a), W, H, arm, CM_PX, 100, { px: a, changed })!;
      expect(m.edge, name).toBe(9); // the sleeve's last column, x 139
      // longer: the rows the sleeve moved into look like the sleeve above its old end, column by column, out to the wall
      const longer = lockSleeve(a, W, H, arm, m, 38);
      for (let y = 131; y <= 136; y += 1) for (let x = 121; x <= 145; x += 1) expect(off(longer, x, y, px(a, x, 120)), `${name}, longer: x ${x}, y ${y}`).toBeLessThanOrEqual(3);
      // shorter: the rows it left look like the arm and wall under it, with no dark ghost of the old sleeve at its edge
      const shorter = lockSleeve(a, W, H, arm, m, 22);
      for (let y = 124; y <= 128; y += 1) for (let x = 121; x <= 145; x += 1) expect(off(shorter, x, y, px(a, x, 150)), `${name}, shorter: x ${x}, y ${y}`).toBeLessThanOrEqual(3);
    }
  });

  it('leaves sleeves alone outside the pose it was calibrated on, and when the reading is implausible', () => {
    const b = body();
    const m = { end: 29, edge: 9.5, outer: 14, inner: 17, outerSign: -1 as const };
    expect(sleeveSkip(b, W, H, 'left', m, 33, CM_PX)).toBeNull();
    // body turned: shoulders narrow against the torso
    expect(sleeveSkip(body({ 11: { x: 112, y: 100 }, 12: { x: 88, y: 100 } }), W, H, 'left', m, 33, CM_PX)).toBe('turned');
    // arm lifted away from the body
    expect(sleeveSkip(body({ 13: { x: 185, y: 140 } }), W, H, 'left', m, 33, CM_PX)).toBe('arm raised');
    // a hand on the upper arm (arms crossed)
    expect(sleeveSkip(body({ 16: { x: 128, y: 130 } }), W, H, 'left', m, 33, CM_PX)).toBe('hands');
    // no sleeve read, or one that runs to the elbow (a long sleeve)
    expect(sleeveSkip(b, W, H, 'left', null, 33, CM_PX)).toBe('no sleeve');
    expect(sleeveSkip(b, W, H, 'left', { ...m, end: 69 }, 60, CM_PX)).toBe('no sleeve');
    // more than MAX_SLEEVE_MOVE_CM
    expect(sleeveSkip(b, W, H, 'left', m, 29 + (MAX_SLEEVE_MOVE_CM + 1) / CM_PX, CM_PX)).toBe('too far');
    // a sleeve that would end at the elbow of a bent arm: no room under it
    expect(sleeveSkip(body({ 15: { x: 180, y: 180 } }), W, H, 'left', { ...m, end: 60 }, 66, CM_PX)).toBe('too far');
    const noElbow = body();
    noElbow[13] = { ...noElbow[13], v: 0 };
    expect(sleeveSkip(noElbow, W, H, 'left', m, 33, CM_PX)).toBe('no landmarks');
  });

  it('sets the sleeves and the hem together: the hem move leaves the sleeve ends where they were put', () => {
    // Arms hanging against the body, sleeves ending 24 cm down the arm as on a real tee: their inner halves are in the
    // hem remap's columns. With the hem remapped first from 25% of the torso, the inner edge of each sleeve landed 2-4 px
    // (1-2 cm) off and the sleeve hem slanted; both must be exactly where they were sent.
    const b = body();
    const before = new Uint8ClampedArray(W * H * 4);
    rect(before, 0, 0, W, H, BEIGE);
    for (const cx of [70, 130]) rect(before, cx - 8, 100, cx + 8, 240, SKIN);
    const after = tryOn(145);
    const hem = measureHem(before, after, W, H, b)!;
    expect(Math.abs(hem.row - 259)).toBeLessThanOrEqual(1);
    const garment = garmentOf(before, after, W, H, b)!;
    const moves = (['left', 'right'] as const).map((side) => ({ side, measure: measureSleeve(garment, W, H, armOf(b, W, H, side)!, CM_PX, 100)! }));
    const lastBlack = (data: Uint8ClampedArray, x: number, y0: number, y1: number) => {
      let last = -1;
      for (let y = y0; y < y1; y += 1) if (black(data)(x, y)) last = y;
      return last;
    };
    for (const to of [36, 52]) {
      for (const hemTo of [239, 259, 274, 284]) {
        const locked = applyTopLock(after, W, H, b, hem, hemTo, 1, CM_PX, { moves, to });
        expect(locked.sleeves).toBe(true);
        // each sleeve ends `to` px below the shoulder, at its inner edge (in the hem's columns) and its outer edge alike
        for (const x of [62, 70, 76, 123, 130, 138]) expect(Math.abs(lastBlack(locked.data, x, 95, 175) - (100 + to)), `sleeve to ${to}, hem to ${hemTo}, x ${x}`).toBeLessThanOrEqual(1);
        // and the hem is where it was sent
        expect(Math.abs(lastBlack(locked.data, 100, 200, 330) - hemTo)).toBeLessThanOrEqual(2);
      }
    }
    // a cropped top: too little garment under the sleeves for the hem's remap, so the sleeves stay as drawn
    const cropped = applyTopLock(after, W, H, b, { ...hem, row: 175 }, 165, 1, CM_PX, { moves, to: 36 });
    expect(cropped.sleeves).toBe(false);
    // without sleeves to set, the hem alone, as before
    expect(applyTopLock(after, W, H, b, hem, 274, 1, CM_PX).sleeves).toBe(false);
  });
});
