import { describe, expect, it } from 'vitest';
import { garmentOnlyUrl, isGarmentOnly, isModelShot, topCentreCoverage } from './garment';

function image(fill: (x: number, y: number) => number[]): Uint8ClampedArray {
  const px = new Uint8ClampedArray(60 * 80 * 4);
  for (let y = 0; y < 80; y += 1) for (let x = 0; x < 60; x += 1) px.set([...fill(x, y), 255], (y * 60 + x) * 4);
  return px;
}

describe('garment-only photos', () => {
  it("derives UNIQLO's garment-only shot from the catalogue photo", () => {
    expect(garmentOnlyUrl('/uniqlo/UQ/ST3/us/imagesgoods/453754/item/usgoods_67_453754_3x4.jpg')).toBe(
      '/uniqlo/UQ/ST3/WesternCommon/imagesgoods/453754/item/goods_67_453754_3x4.jpg',
    );
    expect(garmentOnlyUrl('/uniqlo/UQ/ST3/us/imagesgoods/453754/item/usgoods_67_453754_3x4.png')).toBeNull();
    expect(garmentOnlyUrl('https://example.com/x.jpg')).toBeNull();
  });

  it('tells a garment on its own from one worn by a model (a head at the top centre)', () => {
    const w = 60;
    const h = 80;
    const backdrop = () => {
      const px = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i += 1) px.set([235, 237, 240, 255], i * 4);
      return px;
    };
    const flat = backdrop();
    for (let y = 20; y < 70; y += 1) for (let x = 10; x < 50; x += 1) flat.set([40, 90, 120, 255], (y * w + x) * 4);
    expect(topCentreCoverage(flat, w, h)).toBe(0);
    const worn = backdrop();
    for (let y = 0; y < 6; y += 1) for (let x = 24; x < 36; x += 1) worn.set([30, 25, 20, 255], (y * w + x) * 4);
    for (let y = 6; y < 16; y += 1) for (let x = 25; x < 35; x += 1) worn.set([205, 160, 135, 255], (y * w + x) * 4);
    expect(topCentreCoverage(worn, w, h)).toBeGreaterThan(0.05);
    expect(isModelShot(worn, w, h)).toBe(true);
    expect(isModelShot(flat, w, h)).toBe(false);
  });

  it('tells a model with deep skin from a garment on its own', () => {
    for (const face of [[92, 60, 44], [70, 46, 34], [120, 82, 60]] as const) {
      const px = image((x, y) => (x >= 24 && x < 36 && y < 20 ? [...face] : y >= 20 && y < 60 && x >= 12 && x < 48 ? [110, 120, 100] : [240, 238, 234]));
      expect(isModelShot(px, 60, 80)).toBe(true);
      expect(isGarmentOnly(px, 60, 80)).toBe(false);
    }
    const flat = image((x, y) => (y >= 18 && y < 70 && x >= 8 && x < 52 ? [110, 120, 100] : [240, 238, 234]));
    expect(isModelShot(flat, 60, 80)).toBe(false);
    expect(isGarmentOnly(flat, 60, 80)).toBe(true);
    const farModel = image((x, y) => (x >= 28 && x < 32 && y >= 14 && y < 18 ? [200, 150, 120] : x >= 26 && x < 34 && y >= 18 && y < 60 ? [110, 120, 100] : [240, 238, 234]));
    expect(isGarmentOnly(farModel, 60, 80)).toBe(false);
    const brownPants = image((x, y) => (y >= 6 && y < 76 && x >= 15 && x < 45 ? [96, 86, 72] : [240, 238, 234]));
    expect(isModelShot(brownPants, 60, 80)).toBe(false);
    const shadedBrown = image((x, y) => (y >= 6 && y < 76 && x >= 15 && x < 45 ? [78, 65, 56] : [240, 238, 234]));
    expect(isModelShot(shadedBrown, 60, 80)).toBe(false);
  });

  it('does not mistake tall pants laid out alone for a model (the waistband reaches the top band)', () => {
    const w = 60;
    const h = 80;
    const pants = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i += 1) pants.set([235, 237, 240, 255], i * 4);
    for (let y = 8; y < 76; y += 1) for (let x = 15; x < 45; x += 1) pants.set([45, 45, 48, 255], (y * w + x) * 4);
    expect(topCentreCoverage(pants, w, h)).toBeGreaterThan(0.05);
    expect(isModelShot(pants, w, h)).toBe(false);
    const khaki = new Uint8ClampedArray(pants);
    for (let y = 8; y < 76; y += 1) for (let x = 15; x < 45; x += 1) khaki.set([150, 135, 105, 255], (y * w + x) * 4);
    expect(isModelShot(khaki, w, h)).toBe(false);
  });
});
