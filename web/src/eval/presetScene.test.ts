import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { presetEval } from './presetScene';

const W = 200;
const H = 400;

function body(): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  set(15, 150, 230);
  set(16, 50, 230);
  for (const i of [17, 19, 21]) pts[i] = { ...pts[15] };
  for (const i of [18, 20, 22]) pts[i] = { ...pts[16] };
  return pts;
}

function photo(): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  const rect = (x0: number, y0: number, x1: number, y1: number, c: number[]) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...c, 255], (y * W + x) * 4);
  };
  rect(0, 0, W, H, [205, 200, 190]);
  rect(72, 200, 128, H, [176, 150, 112]);
  rect(70, 90, 130, 205, [150, 180, 215]);
  return a;
}

describe('the preset eval scene', () => {
  it('reads every warped length and leaves them all at one row', () => {
    const r = presetEval(photo(), W, H, body(), 178)!;
    expect(r.read).toBe(4);
    expect(r.settled).toBe(4);
    expect(r.readErrorCm!).toBeLessThan(1);
    expect(r.spreadCm!).toBeLessThan(1.5);
  });

  it('measures nothing without landmarks', () => {
    expect(presetEval(photo(), W, H, [], 178)).toBeNull();
  });
});
