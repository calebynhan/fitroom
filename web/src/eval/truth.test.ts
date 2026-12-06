import { describe, expect, it } from 'vitest';
import { cmPerPx } from '../tryon/hemLock';
import { measureWorn, stepErrors, truthByBrand, type TruthCase } from './truth';
import { SCENE_H, SCENE_STATURE_CM, SCENE_W, sceneBody } from './widthScene';

const WALL = [205, 205, 210] as const;
const SKIN = [214, 160, 128] as const;
const KHAKI = [176, 150, 112] as const;
const body = sceneBody();
const cmPx = cmPerPx(body, SCENE_W, SCENE_H, SCENE_STATURE_CM)!;

function rect(a: Uint8ClampedArray, x0: number, y0: number, x1: number, y1: number, rgb: readonly number[]) {
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) a.set([rgb[0], rgb[1], rgb[2], 255], (y * SCENE_W + x) * 4);
}

function person(): Uint8ClampedArray {
  const a = new Uint8ClampedArray(SCENE_W * SCENE_H * 4);
  rect(a, 0, 0, SCENE_W, SCENE_H, WALL);
  rect(a, 88, 60, 112, 92, SKIN);
  rect(a, 42, 100, 54, 240, SKIN);
  rect(a, 146, 100, 158, 240, SKIN);
  rect(a, 80, 200, 120, 390, KHAKI);
  return a;
}

function wearingTee(hem: number, x0: number, x1: number): Uint8ClampedArray {
  const a = person();
  for (let x = x0; x < x1; x += 1) {
    const lit = Math.round(((x - x0) / (x1 - x0)) * 50);
    rect(a, x, 92, x + 1, hem, [24 + lit, 24 + lit, 32 + lit]);
  }
  return a;
}

describe('reading a garment off a real photo', () => {
  it('reads the hem below the shoulder line and the chest width, across a top lit from one side', () => {
    const worn = measureWorn(wearingTee(260, 68, 132), SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top');
    expect(worn.hemCm).toBeCloseTo((260 - 100) * cmPx, 0);
    expect(worn.widthCm).toBeCloseTo(64 * cmPx, 0);
  });

  it('stops at the hem where a shadow on the trousers runs on below it, and leaves shaded arms out of the width', () => {
    const a = wearingTee(250, 70, 130);
    for (let y = 250; y < 330; y += 1) {
      const v = Math.min(150, 40 + (y - 250) * 4);
      rect(a, 98, y, 102, y + 1, [v, v - 10, v - 30]);
    }
    rect(a, 54, 110, 70, 200, [96, 66, 48]);
    const worn = measureWorn(a, SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top');
    expect(worn.hemCm).toBeCloseTo((250 - 100) * cmPx, 0);
    expect(worn.widthCm).toBeCloseTo(60 * cmPx, 0);
  });

  it('sees a size up as longer and wider, by what was drawn', () => {
    const s = measureWorn(wearingTee(250, 70, 130), SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top');
    const l = measureWorn(wearingTee(262, 66, 134), SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top');
    expect(l.hemCm! - s.hemCm!).toBeCloseTo(12 * cmPx, 0);
    expect(l.widthCm! - s.widthCm!).toBeCloseTo(8 * cmPx, 0);
  });

  it('reads a skirt from the hips down', () => {
    const a = person();
    rect(a, 74, 190, 126, 300, [110, 30, 40]);
    const worn = measureWorn(a, SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'skirt');
    expect(worn.hemCm).toBeCloseTo((300 - 100) * cmPx, 0);
    expect(worn.widthCm).toBeNull();
  });

  it('reads nothing where the garment runs into a background of its own colour, rather than a wrong number', () => {
    const a = wearingTee(250, 70, 130);
    rect(a, 0, 60, SCENE_W, SCENE_H, [30, 30, 38]);
    rect(a, 70, 92, 130, 250, [32, 32, 40]);
    expect(measureWorn(a, SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top')).toEqual({ hemCm: null, widthCm: null });
  });

  it('reads nothing when what it found ends far above the hips (a tucked shirt, a patch of light on it)', () => {
    const a = person();
    rect(a, 80, 100, 120, 140, [24, 24, 32]);
    expect(measureWorn(a, SCENE_W, SCENE_H, body, SCENE_STATURE_CM, 'top').hemCm).toBeNull();
  });

  it('reads nothing without landmarks, or where the seed is not the garment', () => {
    expect(measureWorn(person(), SCENE_W, SCENE_H, [], SCENE_STATURE_CM, 'top')).toEqual({ hemCm: null, widthCm: null });
  });
});

const sized = (size: string, realHem: number, shownHem: number, realW: number | null = null, shownW: number | null = null) => ({
  size,
  real: { hemCm: realHem, widthCm: realW },
  shown: { hemCm: shownHem, widthCm: shownW },
  lock: 'hem moved',
});

describe('scoring FitRoom against real photos, per brand', () => {
  it('takes the step between two sizes as the real one minus the shown one', () => {
    expect(stepErrors([sized('S', 70, 71, 50, 50), sized('M', 72, 74, 52, 51)], 'hemCm')).toEqual([1]);
    expect(stepErrors([sized('S', 70, 71, 50, 50), sized('M', 72, 74, 52, 51)], 'widthCm')).toEqual([1]);
  });

  it('counts the size FitRoom recommends against the one that fit, and the photo errors, for each brand', () => {
    const cases: TruthCase[] = [
      { brand: 'UNIQLO', item: 'Crew Neck T', person: 'a', fits: 'S', recommended: 'S', sizes: [sized('S', 70, 71), sized('M', 72, 74)] },
      { brand: 'UNIQLO', item: 'Milano', person: 'a', fits: 'M', recommended: 'S', sizes: [] },
      { brand: 'Brandy Melville', item: 'Tania', person: 'b', fits: null, recommended: 'XS/S', sizes: [sized('XS/S', 50, 53)] },
    ];
    const [brandy, uniqlo] = truthByBrand(cases);
    expect(uniqlo).toMatchObject({ brand: 'UNIQLO', cases: 2, sized: 2, sizeRight: 0.5, photos: 2, hemErrorCm: 1.5, hemStepErrorCm: 1, widthStepErrorCm: null });
    expect(brandy).toMatchObject({ brand: 'Brandy Melville', sized: 0, sizeRight: null, photos: 1, hemErrorCm: 3, hemStepErrorCm: null });
  });
});
