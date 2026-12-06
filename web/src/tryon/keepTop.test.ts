import { describe, expect, it } from 'vitest';
import type { Body } from '../photos/body';
import { bodyInBox, topKeep } from './keepTop';

const W = 200;
const H = 400;
const WALL: [number, number, number] = [205, 200, 190];
const KHAKI: [number, number, number] = [176, 150, 112];
const BLUE: [number, number, number] = [150, 180, 215];

/** A standing body: shoulders at y 100 (x 80 / 120), hips at y 200 (x 86 / 114), wrists beside the hips. */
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

/** The shopper's photo: a pale blue tee to y 240 over khaki trousers, in front of a wall. */
function photo(): Uint8ClampedArray {
  const a = new Uint8ClampedArray(W * H * 4);
  rect(a, 0, 0, W, H, WALL);
  rect(a, 70, 90, 130, 240, BLUE);
  rect(a, 72, 240, 128, H, KHAKI);
  return a;
}

/** The photo wearing a black tee to `hem`, lit from the left (90 at that edge, 20 at the other). */
function wearing(hem: number, shadow = 0): Uint8ClampedArray {
  const a = photo();
  for (let x = 70; x < 130; x += 1) {
    const v = Math.round(20 + ((129 - x) / 59) * 70);
    rect(a, x, 90, x + 1, hem, [v, v, v + 6]);
  }
  // the shadow the tee casts on the trousers under it: dark khaki, close to the tee's shaded side
  if (shadow) rect(a, 72, hem, 128, hem + shadow, [66, 62, 48]);
  return a;
}

describe('keeping the top through the trousers pass', () => {
  it('keeps the tee above its hem across its whole width, and nothing under it', () => {
    const keep = topKeep(photo(), wearing(260), W, H, body());
    expect(keep).not.toBeNull();
    const at = (x: number, y: number) => keep![y * W + x];
    // the tee, lit edge and shaded edge alike, up to the row above its last
    for (const x of [72, 100, 127]) {
      expect(at(x, 200)).toBe(1);
      expect(at(x, 256)).toBe(1);
    }
    // the hem row itself and everything below belong to the trousers pass
    for (const x of [72, 100, 127]) {
      expect(at(x, 259)).toBe(0);
      expect(at(x, 262)).toBe(0);
      expect(at(x, 320)).toBe(0);
    }
    // beside the tee: nothing kept (arms, hands and the wall are the pass's business)
    expect(at(60, 200)).toBe(0);
    expect(at(140, 200)).toBe(0);
  });

  it('stops at the hem, not at the shadow the tee casts on the old trousers', () => {
    const keep = topKeep(photo(), wearing(260, 8), W, H, body());
    expect(keep).not.toBeNull();
    // kept, the shadow would be a strip of the old trousers on the new ones
    for (const x of [80, 100, 120]) for (let y = 260; y < 270; y += 1) expect(keep![y * W + x]).toBe(0);
    expect(keep![250 * W + 100]).toBe(1);
  });

  it('keeps a lighter hem band the model drew, reached along the fabric (the column walk alone stopped above it)', () => {
    // real run (2026-12-06): a black tee whose last 2.8 cm the model drew as a blue-grey band, a sharp step down most
    // columns (too big a step for a walk down one column) and a soft one where the light falls on its side
    const a = photo();
    rect(a, 70, 90, 130, 247, [22, 21, 27]);
    rect(a, 70, 247, 130, 262, [66, 64, 75]);
    for (let k = 0; k < 15; k += 1) rect(a, 120, 232 + k, 130, 233 + k, [22 + 3 * k, 21 + 3 * k, 27 + 3 * k]);
    const keep = topKeep(photo(), a, W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [80, 100, 120]) {
      expect(keep![255 * W + x]).toBe(1); // the band
      expect(keep![270 * W + x]).toBe(0); // the trousers under it
    }
  });

  it('keeps the tee across a dark print on the shopper\'s own top that matches it (unchanged, but still the tee)', () => {
    // real run (2026-12-06): a navy tee drawn over the shopper's tee, whose dark print it matched; the columns through the
    // print stopped there and the trousers pass bit a step out of the tee above its hem
    const NAVY: [number, number, number] = [30, 32, 48];
    const own = photo();
    rect(own, 112, 233, 126, 240, NAVY); // the print, off the body's centre line, where the hem is read
    const a = photo();
    rect(a, 70, 90, 130, 250, NAVY);
    const keep = topKeep(own, a, W, H, body());
    expect(keep).not.toBeNull();
    for (const x of [114, 120, 124]) {
      expect(keep![246 * W + x]).toBe(1); // under the print, still the tee
      expect(keep![256 * W + x]).toBe(0);
    }
  });

  it('keeps the dark strip between the tee and an arm, which the trousers pass filled with trousers, and never the arm', () => {
    // real run: 12 px of deep shadow beside the tee's lit edge, then the forearm; the same on the other side, where the
    // strip was as dark in the photo (not "changed") and the tee fades into it
    const SKIN: [number, number, number] = [150, 105, 75];
    const base = photo();
    rect(base, 52, 150, 62, 300, SKIN); // forearms beside the tee
    rect(base, 138, 150, 148, 300, SKIN);
    rect(base, 130, 90, 138, 300, [14, 18, 12]); // already dark in the photo on this side
    const a = wearing(260);
    rect(a, 52, 150, 62, 300, SKIN);
    rect(a, 138, 150, 148, 300, SKIN);
    rect(a, 62, 90, 70, 262, [10, 15, 13]); // a hard-edged shadow on the lit side
    rect(a, 130, 90, 138, 300, [14, 18, 12]);
    const keep = topKeep(base, a, W, H, body())!;
    for (const y of [200, 250]) {
      for (const x of [63, 66, 69, 131, 134, 137]) expect(keep[y * W + x]).toBe(1);
      for (const x of [55, 60, 139, 145]) expect(keep[y * W + x]).toBe(0);
    }
    // only above the hem: below it the strip is the pass's
    for (const x of [66, 134]) expect(keep[262 * W + x]).toBe(0);
  });

  it('follows a hem that is not level', () => {
    const a = photo();
    for (let x = 70; x < 130; x += 1) rect(a, x, 90, x + 1, 250 + Math.round((x - 70) / 6), [30, 30, 40]); // 250 -> 260
    const keep = topKeep(photo(), a, W, H, body())!;
    expect(keep[247 * W + 75]).toBe(1);
    expect(keep[252 * W + 75]).toBe(0);
    expect(keep[256 * W + 125]).toBe(1);
    expect(keep[261 * W + 125]).toBe(0);
  });

  it('leaves a long sleeve hanging against the body to the pass, whole', () => {
    // a black sweater: sleeves in its own colour beside the body, down past the hem to the wrists
    const a = photo();
    rect(a, 60, 90, 140, 260, [30, 30, 40]);
    rect(a, 60, 260, 70, 320, [30, 30, 40]);
    rect(a, 130, 260, 140, 320, [30, 30, 40]);
    const base = photo();
    const keep = topKeep(base, a, W, H, body())!;
    expect(keep).not.toBeNull();
    // the body of the sweater is kept above its hem
    for (const x of [75, 100, 125]) {
      expect(keep[250 * W + x]).toBe(1);
      expect(keep[262 * W + x]).toBe(0);
    }
    // the sleeves are not cut across at the hem's height: nothing of them is kept, above or below it
    for (const x of [62, 66, 133, 138]) for (const y of [200, 250, 258, 262, 300]) expect(keep[y * W + x]).toBe(0);
  });

  it('keeps nothing over trousers of the top\'s own colour, where the hem can\'t be read', () => {
    // black jeans in the photo, the shopper's own top 3 cm longer than the tee as drawn: the model paints jeans in
    // between, and keeping "the top" down to where their own top ended would leave a band of the old jeans
    const JEANS: [number, number, number] = [28, 28, 34];
    const base = photo();
    rect(base, 70, 240, 130, 272, BLUE);
    rect(base, 72, 272, 128, H, JEANS);
    const a = base.slice();
    rect(a, 70, 90, 130, 260, [30, 30, 40]);
    rect(a, 72, 260, 128, 272, JEANS);
    expect(topKeep(base, a, W, H, body())).toBeNull();
  });

  it('keeps nothing when the top is tucked in, or was not drawn', () => {
    // the hem well above the hips: tucked, the waistband decides where it ends
    expect(topKeep(photo(), wearing(180), W, H, body())).toBeNull();
    expect(topKeep(photo(), photo(), W, H, body())).toBeNull();
    expect(topKeep(photo(), wearing(260), W, H, [])).toBeNull();
  });

  it('sees the landmarks from inside the crop the model was shown', () => {
    // a 510 x 765 crop at (176, 515) of an 896 x 1280 photo: the hips, at 60% of the photo's height, are 33% down the crop
    const inBox = bodyInBox([{ x: 0.5, y: 0.6, v: 0.9 }], { x: 176, y: 515, w: 510, h: 765 }, 896, 1280);
    expect(inBox[0].x).toBeCloseTo((448 - 176) / 510, 6);
    expect(inBox[0].y).toBeCloseTo((768 - 515) / 765, 6);
    expect(inBox[0].v).toBe(0.9);
  });
});
