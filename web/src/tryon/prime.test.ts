import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { applyPrime, primeMask, restorePrimed } from './prime';

const W = 100;
const H = 200;
// shoulders y 0.3, hips y 0.5, knees y 0.7, ankles y 0.9, legs at x 0.45 / 0.55
function body(): Body {
  const b = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, v: 1 }));
  const at = (i: number, x: number, y: number) => (b[i] = { x, y, z: 0, v: 1 });
  at(11, 0.6, 0.3);
  at(12, 0.4, 0.3);
  at(23, 0.55, 0.5);
  at(24, 0.45, 0.5);
  at(25, 0.55, 0.7);
  at(26, 0.45, 0.7);
  at(27, 0.55, 0.9);
  at(28, 0.45, 0.9);
  return b;
}

/** A light wall, the shopper's top (rows 60-100) and trousers (rows 100-180, x 35-65). */
function photo(topRgb: number[], legRgb: number[]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1)
    for (let x = 0; x < W; x += 1) {
      const c = y >= 60 && y < 100 && x >= 35 && x < 65 ? topRgb : y >= 100 && y < 180 && x >= 35 && x < 65 ? legRgb : [210, 205, 200];
      px.set([...c, 255], (y * W + x) * 4);
    }
  return px;
}

const BLACK = '#1e1e1e';

describe('primeMask', () => {
  it('lifts dark trousers under a dark top, and nothing above the hips', () => {
    const px = photo([200, 40, 40], [30, 30, 34]);
    const mask = primeMask(px, W, H, body(), BLACK)!;
    expect(mask).not.toBeNull();
    expect(mask[150 * W + 50]).toBe(1); // the trousers
    expect(mask[150 * W + 10]).toBe(0); // the wall beside them
    expect(mask[80 * W + 50]).toBe(0); // the shopper's own top
    expect(mask[90 * W + 50]).toBe(0);
  });

  it('none for a light top, light trousers, trousers of another colour, or no landmarks', () => {
    expect(primeMask(photo([200, 40, 40], [30, 30, 34]), W, H, body(), '#e8e8e8')).toBeNull();
    expect(primeMask(photo([200, 40, 40], [190, 170, 130]), W, H, body(), BLACK)).toBeNull();
    expect(primeMask(photo([200, 40, 40], [20, 20, 110]), W, H, body(), BLACK)).toBeNull();
    expect(primeMask(photo([200, 40, 40], [30, 30, 34]), W, H, null, BLACK)).toBeNull();
    expect(primeMask(photo([200, 40, 40], [30, 30, 34]), W, H, body(), undefined)).toBeNull();
  });

  it('none over bare legs (shorts): the thigh strips are mostly skin', () => {
    // denim shorts to y 120, bare thighs below: the strips' median fell between the two and read as dark trousers
    const px = photo([230, 230, 230], [32, 38, 60]);
    for (let y = 120; y < 180; y += 1) for (let x = 35; x < 65; x += 1) px.set([120, 80, 60, 255], (y * W + x) * 4);
    expect(primeMask(px, W, H, body(), BLACK)).toBeNull();
  });

  it('never lifts skin beside the trousers', () => {
    const px = photo([200, 40, 40], [30, 30, 34]);
    px.set([85, 55, 40, 255], (150 * W + 50) * 4); // a dark-skinned hand, near the trousers' colour
    const mask = primeMask(px, W, H, body(), BLACK)!;
    expect(mask[150 * W + 50]).toBe(0);
    expect(mask[150 * W + 45]).toBe(1);
  });

  it('navy over navy trousers too', () => {
    expect(primeMask(photo([200, 200, 200], [28, 34, 60]), W, H, body(), '#26304a')).not.toBeNull();
  });
});

describe('applyPrime / restorePrimed', () => {
  it('lifts to grey keeping the shading, then gives the trousers back where the new top is not', () => {
    const px = photo([200, 40, 40], [30, 30, 34]);
    px.set([20, 20, 24], (160 * W + 50) * 4); // a fold
    const mask = primeMask(px, W, H, body(), BLACK)!;
    const primed = applyPrime(px, mask);
    expect([...primed.slice((150 * W + 50) * 4, (150 * W + 50) * 4 + 3)]).toEqual([155, 155, 159]);
    expect(primed[(160 * W + 50) * 4]).toBe(145); // the fold stays darker
    expect(primed[(150 * W + 10) * 4]).toBe(210); // the wall as it was

    // the model draws the new black top down to row 110 over the grey
    const composite = new Uint8ClampedArray(primed);
    for (let y = 60; y < 110; y += 1) for (let x = 35; x < 65; x += 1) composite.set([25, 25, 25], (y * W + x) * 4);
    const out = restorePrimed(px, composite, mask);
    expect([...out.slice((105 * W + 50) * 4, (105 * W + 50) * 4 + 3)]).toEqual([25, 25, 25]); // the new top kept
    expect([...out.slice((150 * W + 50) * 4, (150 * W + 50) * 4 + 3)]).toEqual([30, 30, 34]); // their trousers back
    expect(out[(160 * W + 50) * 4]).toBe(20);
  });

  it('gives back a lifted pixel the model left alone, even where it now reads as skin', () => {
    const px = photo([200, 40, 40], [30, 30, 34]);
    px.set([60, 40, 30, 255], (150 * W + 50) * 4); // dark, warm, not skin; lifted to (185, 165, 155): skin
    const mask = new Uint8Array(W * H);
    mask[150 * W + 50] = 1;
    const composite = applyPrime(px, mask);
    composite.set([190, 160, 150], (150 * W + 50) * 4); // JPEG noise
    const out = restorePrimed(px, composite, mask);
    expect([...out.slice((150 * W + 50) * 4, (150 * W + 50) * 4 + 3)]).toEqual([60, 40, 30]);
  });

  it('leaves skin as the try-on drew it', () => {
    const px = photo([200, 40, 40], [30, 30, 34]);
    const mask = primeMask(px, W, H, body(), BLACK)!;
    const composite = applyPrime(px, mask);
    composite.set([200, 150, 120], (150 * W + 50) * 4); // a hand drawn over the trousers
    const out = restorePrimed(px, composite, mask);
    expect([...out.slice((150 * W + 50) * 4, (150 * W + 50) * 4 + 3)]).toEqual([200, 150, 120]);
  });
});
