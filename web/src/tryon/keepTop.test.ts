import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { bodyInBox, ownTopKeep, topKeep } from './keepTop';

const W = 200;
const H = 400;
const WALL: [number, number, number] = [205, 200, 190];
const KHAKI: [number, number, number] = [176, 150, 112];
const BLUE: [number, number, number] = [150, 180, 215];

function body(): Body {
  const pts: Body = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.9 }));
  const set = (i: number, x: number, y: number) => (pts[i] = { x: x / W, y: y / H, v: 0.9 });
  set(11, 120, 100);
  set(12, 80, 100);
  set(23, 114, 200);
  set(24, 86, 200);
  set(15, 150, 230);
  set(16, 50, 230);
  return pts;
}

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, fill: [number, number, number]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([...fill, 255], (y * W + x) * 4);
}

function photo(): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, WALL);
  rect(a, 70, 90, 130, 240, BLUE);
  rect(a, 72, 240, 128, H, KHAKI);
  return a;
}

function wearing(hem: number, shadow = 0): Uint8ClampedArray {
  const a = photo();
  for (let x = 70; x < 130; x += 1) {
    const v = Math.round(20 + ((129 - x) / 59) * 70);
    rect(a, x, 90, x + 1, hem, [v, v, v + 6]);
  }
  if (shadow) rect(a, 72, hem, 128, hem + shadow, [66, 62, 48]);
  return a;
}

describe('keeping the top through the trousers pass', () => {
  it('keeps the tee above its hem across its whole width, and nothing under it', () => {
    const keep = topKeep(photo(), wearing(260), W, H, body());
    expect(keep).not.toBeNull();
    const at = (x: number, y: number) => keep![y * W + x];
    for (const x of [72, 100, 127]) {
      expect(at(x, 200)).toBe(1);
      expect(at(x, 256)).toBe(1);
    }
    for (const x of [72, 100, 127]) {
      expect(at(x, 259)).toBe(0);
      expect(at(x, 262)).toBe(0);
      expect(at(x, 320)).toBe(0);
    }
    expect(at(60, 200)).toBe(0);
    expect(at(140, 200)).toBe(0);
  });

  it('stops at the hem, not at the shadow the tee casts on the old trousers', () => {
    const keep = topKeep(photo(), wearing(260, 8), W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [80, 100, 120]) for (let y = 260; y < 270; y += 1) expect(keep![y * W + x]).toBe(0);
    expect(keep![250 * W + 100]).toBe(1);
  });

  it('keeps a lighter hem band the model drew, reached along the fabric (the column walk alone stopped above it)', () => {
    const a = photo();
    rect(a, 70, 90, 130, 247, [22, 21, 27]);
    rect(a, 70, 247, 130, 262, [66, 64, 75]);
    for (let k = 0; k < 15; k += 1) rect(a, 120, 232 + k, 130, 233 + k, [22 + 3 * k, 21 + 3 * k, 27 + 3 * k]);
    const keep = topKeep(photo(), a, W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [80, 100, 120]) {
      expect(keep![255 * W + x]).toBe(1);
      expect(keep![270 * W + x]).toBe(0);
    }
  });

  it('keeps the tee across a dark print on the shopper\'s own top that matches it (unchanged, but still the tee)', () => {
    const NAVY: [number, number, number] = [30, 32, 48];
    const own = photo();
    rect(own, 112, 233, 126, 240, NAVY);
    const a = photo();
    rect(a, 70, 90, 130, 250, NAVY);
    const keep = topKeep(own, a, W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [114, 120, 124]) {
      expect(keep![246 * W + x]).toBe(1);
      expect(keep![256 * W + x]).toBe(0);
    }
  });

  it('keeps the dark strip between the tee and an arm, which the trousers pass filled with trousers, and never the arm', () => {
    const SKIN: [number, number, number] = [150, 105, 75];
    const base = photo();
    rect(base, 52, 150, 62, 300, SKIN);
    rect(base, 138, 150, 148, 300, SKIN);
    rect(base, 130, 90, 138, 300, [14, 18, 12]);
    const a = wearing(260);
    rect(a, 52, 150, 62, 300, SKIN);
    rect(a, 138, 150, 148, 300, SKIN);
    rect(a, 62, 90, 70, 262, [10, 15, 13]);
    rect(a, 130, 90, 138, 300, [14, 18, 12]);
    const keep = topKeep(base, a, W, H, body())!;
    for (const y of [200, 250]) {
      for (const x of [63, 66, 69, 131, 134, 137]) expect(keep[y * W + x]).toBe(1);
      for (const x of [55, 60, 139, 145]) expect(keep[y * W + x]).toBe(0);
    }
    for (const x of [66, 134]) expect(keep[262 * W + x]).toBe(0);
  });

  it('follows a hem that is not level', () => {
    const a = photo();
    for (let x = 70; x < 130; x += 1) rect(a, x, 90, x + 1, 250 + Math.round((x - 70) / 6), [30, 30, 40]);
    const keep = topKeep(photo(), a, W, H, body())!;
    expect(keep[247 * W + 75]).toBe(1);
    expect(keep[252 * W + 75]).toBe(0);
    expect(keep[256 * W + 125]).toBe(1);
    expect(keep[261 * W + 125]).toBe(0);
  });

  it('keeps a long sleeve hanging against the body whole, down to its end, so the trousers pass neither cuts nor covers it', () => {
    const a = photo();
    rect(a, 60, 90, 140, 260, [30, 30, 40]);
    rect(a, 60, 260, 70, 320, [30, 30, 40]);
    rect(a, 130, 260, 140, 320, [30, 30, 40]);
    const base = photo();
    const keep = topKeep(base, a, W, H, body())!;
    expect(keep).not.toBeNull();
    for (const x of [75, 100, 125]) {
      expect(keep[250 * W + x]).toBe(1);
      expect(keep[262 * W + x]).toBe(0);
    }
    for (const x of [62, 66, 133, 138]) {
      for (const y of [200, 250, 258, 262, 300, 318]) expect(keep[y * W + x]).toBe(1);
      for (const y of [324, 340]) expect(keep[y * W + x]).toBe(0);
    }
  });

  it('keeps nothing over trousers of the top\'s own colour, where the hem can\'t be read', () => {
    const JEANS: [number, number, number] = [28, 28, 34];
    const base = photo();
    rect(base, 70, 240, 130, 272, BLUE);
    rect(base, 72, 272, 128, H, JEANS);
    const a = base.slice();
    rect(a, 70, 90, 130, 260, [30, 30, 40]);
    rect(a, 72, 260, 128, 272, JEANS);
    expect(topKeep(base, a, W, H, body())).toBeNull();
  });

  it('keeps a top the model drew short, ending a little above the hips (two real photos: 0.10 and 0.14 of the torso)', () => {
    const keep = topKeep(photo(), wearing(188), W, H, body());
    expect(keep).not.toBeNull();
    expect(keep![150 * W + 100]).toBe(1);
    expect(keep![192 * W + 100]).toBe(0);
  });

  it('keeps a dark tee over a dark top of their own, changed or not, down to its hem', () => {
    const before = photo();
    rect(before, 70, 90, 130, 240, [40, 40, 46]);
    rect(before, 90, 120, 110, 140, [80, 80, 85]);
    rect(before, 72, 240, 128, H, [135, 135, 145]);
    const after = new Uint8ClampedArray(before);
    rect(after, 70, 90, 130, 260, [26, 26, 34]);
    rect(after, 70, 205, 85, 215, [48, 50, 58]);
    const keep = topKeep(before, after, W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [72, 78, 100, 127]) {
      expect(keep![230 * W + x]).toBe(1);
      expect(keep![256 * W + x]).toBe(1);
      expect(keep![264 * W + x]).toBe(0);
    }
  });

  it("keeps nothing when a dark tee seems to end where their own unlifted dark trousers turn to the lifted grey (a real photo: a strip of jeans left under the tee)", () => {
    const before = photo();
    rect(before, 70, 90, 130, 240, [40, 40, 46]);
    rect(before, 90, 120, 110, 140, [80, 80, 85]);
    rect(before, 72, 240, 128, 262, [24, 26, 36]);
    rect(before, 72, 262, 128, H, [135, 135, 145]);
    const after = new Uint8ClampedArray(before);
    rect(after, 70, 90, 130, 250, [26, 26, 34]);
    expect(topKeep(before, after, W, H, body())).toBeNull();
  });

  it('keeps nothing when the top is tucked in, or was not drawn', () => {
    expect(topKeep(photo(), wearing(180), W, H, body())).toBeNull();
    expect(topKeep(photo(), photo(), W, H, body())).toBeNull();
    expect(topKeep(photo(), wearing(260), W, H, [])).toBeNull();
  });

  it('sees the landmarks from inside the crop the model was shown', () => {
    const inBox = bodyInBox([{ x: 0.5, y: 0.6, v: 0.9 }], { x: 176, y: 515, w: 510, h: 765 }, 896, 1280);
    expect(inBox[0].x).toBeCloseTo((448 - 176) / 510, 6);
    expect(inBox[0].y).toBeCloseTo((768 - 515) / 765, 6);
    expect(inBox[0].v).toBe(0.9);
  });
});

describe("keeping the shopper's own top when only bottoms are tried on", () => {
  const SKIN: [number, number, number] = [196, 140, 108];
  function own(topTo: number, trousers: [number, number, number] | 'same' = KHAKI, top: [number, number, number] = BLUE): Uint8ClampedArray {
    const a = new Uint8ClampedArray(W * H * 4);
    rect(a, 0, 0, W, H, WALL);
    if (trousers === 'same') return own(H, KHAKI, top);
    rect(a, 72, 200, 128, H, trousers);
    for (let x = 70; x < 130; x += 1) {
      const lit = Math.round(((x - 70) / 59) * 60);
      rect(a, x, 90, x + 1, topTo, [top[0] - 60 + lit, top[1] - 60 + lit, top[2] - 60 + lit]);
    }
    return a;
  }

  it('keeps the top down to its hem across its width, lit side and shaded side alike', () => {
    const keep = ownTopKeep(own(215), W, H, body());
    expect(keep).not.toBeNull();
    const at = (x: number, y: number) => keep![y * W + x];
    for (const x of [72, 100, 127]) {
      expect(at(x, 150)).toBe(1);
      expect(at(x, 212)).toBe(1);
      expect(at(x, 222)).toBe(0);
      expect(at(x, 300)).toBe(0);
    }
  });

  it('keeps nothing when the top runs on into trousers of its own colour, or reads as skin', () => {
    expect(ownTopKeep(own(215, 'same'), W, H, body())).toBeNull();
    expect(ownTopKeep(own(215, KHAKI, SKIN), W, H, body())).toBeNull();
  });
});
