import { describe, expect, it } from 'vitest';
import { bareLegsBelow, centreHemRow, changedMask, dropGarment, GARMENT_TOL, hemRowOf, limbMask, photoBelow, type Tone } from './composite';

const W = 200;
const H = 300;
const BOX = { x: 0, y: 0, w: W, h: H };
const WALL: [number, number, number] = [205, 200, 190];
const SKIN: Tone = [196, 140, 108];
const BROWN: [number, number, number] = [107, 74, 50];
const NAVY: [number, number, number] = [30, 34, 64];
const DENIM: [number, number, number] = [92, 128, 170];

const body = (() => {
  const pts = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.1, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(0, 100, 10);
  set(11, 120, 40);
  set(12, 80, 40);
  set(13, 128, 70);
  set(14, 72, 70);
  set(15, 132, 95);
  set(16, 68, 95);
  set(23, 110, 100);
  set(24, 90, 100);
  set(25, 112, 195);
  set(26, 88, 195);
  set(27, 112, 285);
  set(28, 88, 285);
  return pts;
})();

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: readonly number[]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([fill[0], fill[1], fill[2], 255], (y * W + x) * 4);
}

function photo(legs: readonly number[] = SKIN): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, WALL);
  rect(a, 81, 95, 96, 292, legs);
  rect(a, 104, 95, 119, 292, legs);
  return a;
}

function dressed(colour: readonly number[], hem: number, drawnLegs?: readonly number[]): Uint8ClampedArray {
  const a = photo();
  rect(a, 70, 60, 130, hem, colour);
  if (drawnLegs) {
    rect(a, 81, hem, 96, 292, drawnLegs);
    rect(a, 104, hem, 119, 292, drawnLegs);
  }
  return a;
}

describe('where a new skirt or dress ends, for keeping bare legs below it', () => {
  it('reads the last wide row of the garment colour', () => {
    const after = dressed(NAVY, 180);
    const row = hemRowOf(changedMask(photo(), after, W, H), after, W, H, { rgb: NAVY, tol: GARMENT_TOL });
    expect(row).not.toBeNull();
    expect(Math.abs(row! - 179)).toBeLessThanOrEqual(2);
  });

  it('ignores dark background the model redrew beside the legs, far below the hem', () => {
    const after = dressed(NAVY, 180);
    rect(after, 140, 150, 200, 262, [20, 22, 30]);
    const changed = changedMask(photo(), after, W, H);
    expect(hemRowOf(changed, after, W, H, { rgb: NAVY, tol: GARMENT_TOL })!).toBeGreaterThan(250);
    const limbs = limbMask(body, W, H, BOX, W, H)!;
    const row = hemRowOf(changed, after, W, H, { rgb: NAVY, tol: GARMENT_TOL }, limbs);
    expect(Math.abs(row! - 179)).toBeLessThanOrEqual(2);
  });

  it('reads a skin-coloured skirt by the fabric between the legs, not by legs the model drew in its colour', () => {
    const after = dressed(BROWN, 180, [100, 70, 48]);
    const changed = changedMask(photo(), after, W, H);
    const rows = hemRowOf(changed, after, W, H, { rgb: BROWN, tol: GARMENT_TOL });
    expect(rows!).toBeGreaterThan(250);
    const centre = centreHemRow(changed, after, W, H, { rgb: BROWN, tol: 80 }, body, W, H, BOX);
    expect(centre).not.toBeNull();
    expect(Math.abs(centre! - 179)).toBeLessThanOrEqual(2);
  });

  it('keeps the photo below the hem only when the legs there were bare in it', () => {
    const limbs = limbMask(body, W, H, BOX, W, H)!;
    expect(bareLegsBelow(photo(), W, H, 180, limbs, SKIN)).toBe(true);
    expect(bareLegsBelow(photo(DENIM), W, H, 180, limbs, SKIN)).toBe(false);
    const alpha = new Float32Array(W * H).fill(1);
    photoBelow(alpha, W, H, 180);
    expect(alpha[170 * W + 100]).toBe(1);
    expect(alpha[200 * W + 100]).toBe(0);
    expect(alpha[183 * W + 100]).toBeGreaterThan(0);
  });

  it('never takes the new garment for skin to keep', () => {
    const after = dressed(BROWN, 180);
    const skin = new Float32Array(W * H).fill(1);
    dropGarment(skin, after, W * H, { rgb: BROWN, tol: GARMENT_TOL });
    expect(skin[120 * W + 100]).toBe(0);
    expect(skin[250 * W + 88]).toBe(1);
  });
});
