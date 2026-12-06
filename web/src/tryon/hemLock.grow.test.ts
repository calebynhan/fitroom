// The garment's pixels (hemLock.ts garmentParts): its one colour, grown along the fabric (growFabric).
import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { garmentParts } from './hemLock';

const W = 200;
const H = 400;
type Rgb = [number, number, number];

function body(): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  return pts;
}

function image(fill: Rgb): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) a.set([...fill, 255], i * 4);
  return a;
}

function paint(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: (x: number, y: number) => Rgb) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill(x, y), 255], (y * W + x) * 4);
}

const WALL: Rgb = [235, 235, 235];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((k) => Math.round(a[k] * (1 - t) + b[k] * t)) as Rgb;

describe('garmentParts', () => {
  it('takes in a red tee where the light from one side pales it, and not the skin beside it', () => {
    const before = image(WALL);
    const after = image(WALL);
    const red: Rgb = [180, 29, 41];
    // the tee 40-160, paling to [206, 108, 115] at its right edge (red mixed with white: lit from that side)
    paint(after, 40, 90, 160, 230, (x) => (x < 115 ? red : mix(red, [255, 255, 255], ((x - 115) / 45) * 0.35)));
    paint(after, 160, 120, 170, 230, () => [205, 150, 120]); // an arm beside it
    const parts = garmentParts(before, after, W, H, body())!;
    expect(parts).not.toBeNull();
    expect([70, 150, parts.is(70, 150)]).toEqual([70, 150, true]);
    expect([145, 150, parts.is(145, 150)]).toEqual([145, 150, true]); // lit: outside one colour +-40
    expect([159, 150, parts.is(159, 150)]).toEqual([159, 150, true]);
    expect([165, 150, parts.is(165, 150)]).toEqual([165, 150, false]); // skin
  });

  it('a black tee does not run into a forearm drawn darker, the shade beside it, or khaki trousers', () => {
    const before = image(WALL);
    const after = image(WALL);
    paint(after, 70, 90, 130, 220, () => [30, 30, 36]);
    paint(after, 130, 120, 140, 230, (_x, y) => mix([75, 55, 45], [150, 110, 90], (y - 120) / 110)); // forearm, darker at the top (just outside the tee's colour +-40)
    paint(after, 70, 220, 130, 260, () => [150, 130, 100]); // khaki trousers
    paint(after, 70, 220, 130, 224, () => [70, 60, 45]); // the tee's warm shadow on them
    const parts = garmentParts(before, after, W, H, body())!;
    expect([100, 150, parts.is(100, 150)]).toEqual([100, 150, true]);
    expect([135, 200, parts.is(135, 200)]).toEqual([135, 200, false]);
    expect([135, 125, parts.is(135, 125)]).toEqual([135, 125, false]);
    expect([100, 222, parts.is(100, 222)]).toEqual([100, 222, false]);
    expect([100, 240, parts.is(100, 240)]).toEqual([100, 240, false]);
  });

  it('a grey tee does not take in the grey wall it changed against', () => {
    const before = image([120, 90, 60]);
    const after = image([120, 90, 60]);
    paint(after, 70, 90, 130, 220, () => [140, 140, 140]);
    paint(after, 130, 90, 160, 220, () => [200, 200, 200]); // a strip of new, lighter wall (changed, grey)
    const parts = garmentParts(before, after, W, H, body())!;
    expect([100, 150, parts.is(100, 150)]).toEqual([100, 150, true]);
    expect([150, 150, parts.is(150, 150)]).toEqual([150, 150, false]);
  });
});
