import { describe, expect, it } from 'vitest';
import {
  alphaBox,
  changedMask,
  changedPerRow,
  edgeFade,
  garmentRegion,
  garmentTop,
  isSkin,
  majority,
  matchSkin,
  placement,
  regionAlpha,
  sameFraming,
  sameSkin,
  SHARPEN,
  sharpenAmount,
  skinColouredHex,
  garmentLooksLikeSkin,
  hueDeg,
  isSkinLike,
  limbMask,
  ownSkin,
  skinTone,
  toneGains,
  unsharp,
} from './composite';

function image(w: number, h: number, paint?: (x: number, y: number) => [number, number, number]) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) px.set([...(paint?.(x, y) ?? [120, 120, 120]), 255], (y * w + x) * 4);
  return px;
}

const w = 100;
const h = 200;
const before = image(w, h);
const top = image(w, h, (x, y) => (y >= 70 && y < 150 && x > 30 && x < 70 ? [20, 60, 90] : [120, 120, 120]));

describe('finding what the try-on changed', () => {
  it('finds where the new garment starts (the collar)', () => {
    const rows = changedPerRow(before, top, w, h);
    expect(rows[50]).toBe(0);
    expect(rows[100]).toBeGreaterThan(30);
    expect(garmentTop(rows, w)).toBeCloseTo(0.35, 1);
  });

  it('ignores specks and finds nothing when nothing changed', () => {
    const specks = image(w, h, (x, y) => (y === 20 && x === 50 ? [0, 0, 0] : [120, 120, 120]));
    expect(garmentTop(changedPerRow(before, specks, w, h), w)).toBeNull();
    expect(garmentRegion(changedMask(before, specks, w, h), w, h)).toBeNull();
    expect(garmentRegion(changedMask(before, before, w, h), w, h)).toBeNull();
  });

  it('a slight change (light, compression) is not a garment', () => {
    const lighter = image(w, h, () => [132, 132, 132]);
    expect(garmentRegion(changedMask(before, lighter, w, h), w, h)).toBeNull();
  });
});

describe('the region taken from the model', () => {
  it('spans the garment row by row, with a margin, and nothing above or below it', () => {
    const region = garmentRegion(changedMask(before, top, w, h), w, h)!;
    expect(region.top).toBeGreaterThanOrEqual(68);
    expect(region.top).toBeLessThanOrEqual(71);
    expect(region.bottom).toBeGreaterThanOrEqual(147);
    expect(region.bottom).toBeLessThanOrEqual(151);
    const [left, right] = region.spans[110]!;
    expect(left).toBeLessThan(31);
    expect(left).toBeGreaterThan(20);
    expect(right).toBeGreaterThan(69);
    expect(right).toBeLessThan(80);
    expect(region.spans[30]).toBeNull();
  });

  it('fills rows inside the garment where little changed, so the old garment never shows through', () => {
    const patchy = image(w, h, (x, y) => (y >= 70 && y < 150 && x > 30 && x < 70 && (y < 100 || y >= 104) ? [20, 60, 90] : [120, 120, 120]));
    const region = garmentRegion(changedMask(before, patchy, w, h), w, h)!;
    for (let y = 100; y < 104; y += 1) expect(region.spans[y]![1] - region.spans[y]![0]).toBeGreaterThan(38);
  });

  it('leaves a long unchanged stretch to the photo (legs between a new top and nudged shoes)', () => {
    const topAndShoes = image(w, h, (x, y) => ((y >= 40 && y < 100 && x > 30 && x < 70) || (y >= 185 && y < 192 && x > 35 && x < 65) ? [20, 60, 90] : [120, 120, 120]));
    const region = garmentRegion(changedMask(before, topAndShoes, w, h), w, h)!;
    expect(region.spans[70]).not.toBeNull();
    expect(region.spans[140]).toBeNull();
    expect(region.spans[188]).not.toBeNull();
  });

  it('keeps the sharpening box inside the photo whatever the scale', () => {
    const alpha = new Float32Array(480 * 864);
    alpha[863 * 480 + 479] = 1;
    const box = alphaBox(alpha, 480, 864, 864, 1536)!;
    expect(box.x + box.w).toBeLessThanOrEqual(864);
    expect(box.y + box.h).toBeLessThanOrEqual(1536);
    expect(box.h).toBeGreaterThan(0);
  });

  it('uses the model fully inside the region and the photo well outside it, with a soft edge', () => {
    const region = garmentRegion(changedMask(before, top, w, h), w, h)!;
    const alpha = regionAlpha(region, w, h);
    expect(alpha[110 * w + 50]).toBeCloseTo(1, 2);
    expect(alpha[30 * w + 50]).toBe(0);
    expect(alpha[110 * w + 2]).toBe(0);
    expect(alpha[190 * w + 50]).toBe(0);
    const edge = alpha[110 * w + region.spans[110]![1]];
    expect(edge).toBeGreaterThan(0.2);
    expect(edge).toBeLessThan(0.8);
  });

  it('only lines up images with the same framing', () => {
    expect(sameFraming({ width: 486, height: 864 }, { width: 1125, height: 2000 })).toBe(true);
    expect(sameFraming({ width: 576, height: 864 }, { width: 1125, height: 2000 })).toBe(false);
  });
});

describe('sharpening the enlarged model output', () => {
  it('leaves flat areas alone and steepens edges', () => {
    const flat = image(20, 20);
    unsharp(flat, 20, 20, 2, 0.5);
    expect(flat[(10 * 20 + 10) * 4]).toBe(120);
    const edge = image(20, 20, (x) => (x < 10 ? [100, 100, 100] : [160, 160, 160]));
    unsharp(edge, 20, 20, 2, 0.5);
    expect(edge[(10 * 20 + 9) * 4]).toBeLessThan(100);
    expect(edge[(10 * 20 + 10) * 4]).toBeGreaterThan(160);
    expect(edge[(10 * 20 + 2) * 4]).toBe(100);
  });
});

describe("keeping the shopper's own skin", () => {
  it('recognises light to dark skin tones, not greys, blues or deep shadow', () => {
    const tones: [number, number, number][] = [[255, 224, 196], [234, 192, 134], [198, 134, 66], [141, 85, 36], [92, 58, 40], [60, 40, 30]];
    for (const [r, g, b] of tones) expect(isSkin(r, g, b)).toBe(true);
    const others: [number, number, number][] = [[120, 120, 120], [20, 60, 90], [20, 15, 12], [240, 240, 240]];
    for (const [r, g, b] of others) expect(isSkin(r, g, b)).toBe(false);
  });

  it('flags skin-coloured garments (beige, tan) but not navy or grey', () => {
    expect(skinColouredHex('#c0997c')).toBe(true);
    expect(skinColouredHex('#1f2a44')).toBe(false);
    expect(skinColouredHex('#808080')).toBe(false);
    expect(skinColouredHex(undefined)).toBe(false);
    expect(skinColouredHex('#362c29')).toBe(true);
    expect(garmentLooksLikeSkin('#362c29', [190, 140, 110])).toBe(false);
    expect(garmentLooksLikeSkin('#362c29', [70, 50, 40])).toBe(true);
    expect(garmentLooksLikeSkin('#c0997c', [205, 160, 135])).toBe(true);
    expect(garmentLooksLikeSkin('#c0997c', null)).toBe(true);
    expect(garmentLooksLikeSkin('#1f2a44', [190, 140, 110])).toBe(false);
  });

  it('keeps skin that is in the same place in both, not skin the new garment now covers', () => {
    const tone: [number, number, number] = [198, 134, 66];
    const before = image(w, h, (x) => ((x >= 10 && x < 30) || (x >= 40 && x < 60) ? tone : [120, 120, 120]));
    const after = image(w, h, (x) => (x >= 10 && x < 30 ? [tone[0] + 6, tone[1] + 4, tone[2]] : x >= 40 && x < 60 ? [20, 60, 90] : [120, 120, 120]));
    const skin = sameSkin(before, after, w, h);
    expect(skin[100 * w + 20]).toBeCloseTo(1, 2);
    expect(skin[100 * w + 50]).toBe(0);
    expect(skin[100 * w + 80]).toBe(0);
  });
});

describe("the shopper's own skin tone", () => {
  const arm: [number, number, number] = [190, 140, 115];
  const shadedLeg: [number, number, number] = [58, 29, 15];
  const modelLeg: [number, number, number] = [200, 137, 120];
  const khaki: [number, number, number] = [190, 170, 130];
  const all = new Float32Array(w * h).fill(1);

  it('counts deep and shaded skin as skin-like, where the strict test stops at brightness 40', () => {
    expect(isSkin(...shadedLeg)).toBe(false);
    expect(isSkinLike(...shadedLeg)).toBe(true);
    expect(isSkinLike(20, 20, 20)).toBe(false);
    expect(isSkinLike(40, 60, 90)).toBe(false);
  });

  it("reads the tone from the landmarks' patches, ignoring what isn't skin (a phone in the hand)", () => {
    const photo = image(w, h, (x, y) => (y < 20 && x < 50 ? arm : y < 20 ? [30, 30, 32] : [120, 120, 120]));
    expect(skinTone(photo, w, h, [{ x: 0.2, y: 0.05 }, { x: 0.8, y: 0.05 }], 4)).toEqual(arm);
    expect(skinTone(photo, w, h, [{ x: 0.8, y: 0.05 }], 4)).toBeNull();
  });

  it("keeps the shopper's own shaded legs where the model repainted them pale (a skirt over bare legs), never khaki trousers", () => {
    expect(Math.abs(hueDeg(...shadedLeg) - hueDeg(...arm))).toBeLessThan(10);
    expect(Math.abs(hueDeg(...khaki) - hueDeg(...arm))).toBeGreaterThan(10);
    const photo = image(w, h, (x) => (x >= 20 && x < 40 ? shadedLeg : x >= 60 && x < 80 ? khaki : [120, 120, 120]));
    const out = image(w, h, (x) => ((x >= 20 && x < 40) || (x >= 60 && x < 80) ? modelLeg : [120, 120, 120]));
    const own = ownSkin(photo, out, w, h, arm);
    expect(own[100 * w + 30]).toBe(1);
    expect(own[100 * w + 70]).toBe(0);
    expect(sameSkin(photo, out, w, h)[100 * w + 30]).toBe(0);
  });

  it('never keeps the bare leg through a skin-like garment the model drew over it (pink plaid)', () => {
    const plaid: [number, number, number] = [232, 178, 190];
    expect(isSkinLike(...plaid)).toBe(true);
    const photo = image(w, h, (x) => (x >= 20 && x < 40 ? shadedLeg : [120, 120, 120]));
    const out = image(w, h, (x) => (x >= 20 && x < 40 ? plaid : [120, 120, 120]));
    expect(ownSkin(photo, out, w, h, arm)[100 * w + 30]).toBe(0);
  });

  it('never keeps the bare leg through a check pattern whose average colour passes as skin', () => {
    const rose: [number, number, number] = [205, 120, 115];
    const cream: [number, number, number] = [245, 215, 200];
    const photo = image(w, h, (x) => (x >= 10 && x < 60 ? shadedLeg : [120, 120, 120]));
    const out = image(w, h, (x, y) => (x >= 10 && x < 60 ? ((x >> 1) + (y >> 1)) % 2 ? rose : cream : [120, 120, 120]));
    expect(isSkinLike(...rose) && isSkinLike(...cream)).toBe(true);
    expect(ownSkin(photo, out, w, h, arm)[100 * w + 35]).toBe(0);
  });

  it("never keeps a warm-lit white tee (skin-like hue, little colour) or a patterned rug from the photo", () => {
    const tee: [number, number, number] = [200, 185, 170];
    expect(isSkinLike(...tee)).toBe(true);
    const photo = image(w, h, (x, y) => (x >= 10 && x < 40 ? tee : x >= 60 && x < 95 ? ((x + y) % 4 < 2 ? [150, 70, 50] : [40, 40, 70]) : [120, 120, 120]));
    const out = image(w, h, (x) => ((x >= 10 && x < 40) || (x >= 60 && x < 95) ? [200, 137, 120] : [120, 120, 120]));
    const own = ownSkin(photo, out, w, h, arm);
    expect(own[100 * w + 25]).toBe(0);
    expect(own[100 * w + 78]).toBe(0);
  });

  it("the same-place rule, given the shopper's tone, no longer keeps a warm-lit white tee where the model drew skin (a V-neck)", () => {
    const tee: [number, number, number] = [200, 185, 170];
    const photo = image(w, h, (x) => (x >= 10 && x < 40 ? tee : [120, 120, 120]));
    const out = image(w, h, (x) => (x >= 10 && x < 40 ? [205, 160, 140] : [120, 120, 120]));
    expect(sameSkin(photo, out, w, h)[100 * w + 25]).toBeCloseTo(1, 2);
    expect(sameSkin(photo, out, w, h, arm)[100 * w + 25]).toBe(0);
  });

  it("only near the body: the limbs, torso and neck from the landmarks, in the crop's pixels", () => {
    const body = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
    const set = (i: number, x: number, y: number) => (body[i] = { x, y, v: 1 });
    set(11, 0.4, 0.2); set(12, 0.6, 0.2); set(23, 0.42, 0.5); set(24, 0.58, 0.5); set(25, 0.42, 0.7); set(27, 0.42, 0.9);
    const mask = limbMask(body, 200, 400, { x: 0, y: 0, w: 200, h: 400 }, 100, 200)!;
    expect(mask[Math.round(0.6 * 200) * 100 + 42]).toBe(1);
    expect(mask[Math.round(0.6 * 200) * 100 + 90]).toBe(0);
    expect(mask[Math.round(0.35 * 200) * 100 + 50]).toBe(1);
    const cropped = limbMask(body, 200, 400, { x: 0, y: 200, w: 200, h: 200 }, 100, 100)!;
    expect(cropped[Math.round(0.4 * 100) * 100 + 42]).toBe(1);
    expect(limbMask(body.map((p) => ({ ...p, v: 0 })), 200, 400, { x: 0, y: 0, w: 200, h: 400 }, 100, 200)).toBeNull();
    const photo = image(w, h, () => shadedLeg);
    const out = image(w, h, () => [200, 137, 120]);
    const own = ownSkin(photo, out, w, h, arm, mask);
    expect(own[120 * w + 42]).toBe(1);
    expect(own[120 * w + 90]).toBe(0);
  });

  it('drops specks and fills pinholes in what is kept', () => {
    const mask = new Uint8Array(w * h);
    for (let y = 50; y < 150; y += 1) for (let x = 20; x < 40; x += 1) mask[y * w + x] = 1;
    mask[100 * w + 30] = 0;
    mask[20 * w + 80] = 1;
    const out = majority(mask, w, h, 2);
    expect(out[100 * w + 30]).toBe(1);
    expect(out[20 * w + 80]).toBe(0);
    expect(out[100 * w + 25]).toBe(1);
  });

  it("brings skin the model invented (trousers to shorts) to the shopper's tone; garments untouched", () => {
    const deep: [number, number, number] = [120, 74, 50];
    const photo = image(w, h, (x) => (x >= 20 && x < 40 ? [30, 35, 60] : [120, 120, 120]));
    const out = image(w, h, (x, y) => (x >= 20 && x < 40 && y >= 60 ? modelLeg : y < 60 && x >= 20 && x < 40 ? [40, 90, 150] : [120, 120, 120]));
    const own = ownSkin(photo, out, w, h, deep);
    const gains = toneGains(out, all, own, w, h, deep)!;
    expect(gains).not.toBeNull();
    const fixed = out.slice();
    matchSkin(fixed, gains);
    const at = (x: number, y: number) => [...fixed.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
    at(30, 150).forEach((v, c) => expect(Math.abs(v - deep[c])).toBeLessThanOrEqual(1));
    expect(at(30, 20)).toEqual([40, 90, 150]);
    expect(at(90, 150)).toEqual([120, 120, 120]);
  });

  it('never takes skin-coloured new trousers for invented skin, nor recolours them', () => {
    const deep: [number, number, number] = [120, 74, 50];
    const beige: [number, number, number] = [196, 170, 130];
    const photo = image(w, h, () => [120, 120, 120]);
    const out = image(w, h, (x) => (x >= 20 && x < 40 ? beige : [120, 120, 120]));
    const garment = { rgb: beige, tol: 50 };
    expect(toneGains(out, all, new Uint8Array(w * h), w, h, deep)).not.toBeNull();
    expect(toneGains(out, all, new Uint8Array(w * h), w, h, deep, null, garment)).toBeNull();
    const fixed = out.slice();
    matchSkin(fixed, [0.6, 0.5, 0.4], 0, 0, undefined, garment);
    expect([...fixed.slice((100 * w + 30) * 4, (100 * w + 30) * 4 + 3)]).toEqual(beige);
    expect(photo.length).toBe(out.length);
  });

  it('scales a bright skin pixel down rather than clipping it, so lit skin keeps its shading', () => {
    const lit = new Uint8ClampedArray([230, 190, 170, 255, 200, 160, 140, 255]);
    matchSkin(lit, [1.4, 1, 0.9]);
    expect(lit[0]).toBe(255);
    expect(lit[1]).toBeLessThan(190);
    expect(lit[0] / lit[1]).toBeCloseTo((230 * 1.4) / 190, 1);
    expect(lit[5]).toBeLessThan(lit[1]);
    expect(lit[4] / lit[5]).toBeCloseTo((200 * 1.4) / 160, 1);
  });

  it('leaves the model alone when it kept the tone, or drew too little skin to judge', () => {

    const same = image(w, h, (x) => (x >= 20 && x < 40 ? [arm[0] + 3, arm[1] + 2, arm[2]] : [120, 120, 120]));
    expect(toneGains(same, all, new Uint8Array(w * h), w, h, arm)).toBeNull();
    const speck = image(w, h, (x, y) => (x === 30 && y === 100 ? modelLeg : [120, 120, 120]));
    expect(toneGains(speck, all, new Uint8Array(w * h), w, h, arm)).toBeNull();
    expect(toneGains(image(w, h, (x) => (x >= 20 && x < 40 ? modelLeg : [120, 120, 120])), new Float32Array(w * h), new Uint8Array(w * h), w, h, arm)).toBeNull();
  });
});

describe('putting a cropped result back into the photo', () => {
  it('knows which sides of a crop lie inside the photo', () => {
    expect(placement(null, 864, 1536)).toEqual({ box: { x: 0, y: 0, w: 864, h: 1536 }, inner: { left: false, top: false, right: false, bottom: false } });
    expect(placement({ x: 120, y: 700, w: 560, h: 836 }, 864, 1536).inner).toEqual({ left: true, top: true, right: true, bottom: false });
  });

  it('fades to the photo at inner edges only, never leaving a seam', () => {
    const [w, h] = [60, 90];
    const alpha = new Float32Array(w * h).fill(1);
    edgeFade(alpha, w, h, { left: true, top: true, right: true, bottom: false }, 10);
    expect(alpha[45 * w + 0]).toBe(0);
    expect(alpha[0 * w + 30]).toBe(0);
    expect(alpha[45 * w + (w - 1)]).toBe(0);
    expect(alpha[(h - 1) * w + 30]).toBe(1);
    expect(alpha[45 * w + 30]).toBe(1);
    expect(alpha[45 * w + 5]).toBeGreaterThan(0);
    expect(alpha[45 * w + 5]).toBeLessThan(1);
    const untouched = new Float32Array(w * h).fill(1);
    edgeFade(untouched, w, h, { left: false, top: false, right: false, bottom: false }, 10);
    expect(untouched.every((a) => a === 1)).toBe(true);
  });

  it('sharpens by how much the result is enlarged: full for a whole photo, little for a crop, none at 1:1', () => {
    expect(sharpenAmount(1536 / 864)).toBeCloseTo(SHARPEN.amount, 2);
    expect(sharpenAmount(1.1)).toBeGreaterThan(0);
    expect(sharpenAmount(1.1)).toBeLessThan(SHARPEN.amount / 4);
    expect(sharpenAmount(1)).toBe(0);
    expect(sharpenAmount(0.8)).toBe(0);
    expect(sharpenAmount(3)).toBe(SHARPEN.amount);
  });
});
