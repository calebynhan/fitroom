import { describe, expect, it } from 'vitest';
import { dropRestored, revealsLegs, RESTORED_GAP } from './pass';

describe('revealsLegs', () => {
  it('recolours invented skin only for garments that show the legs, never under full-length trousers', () => {
    expect(revealsLegs('pants')).toBe(false);
    expect(revealsLegs('tee')).toBe(false);
    expect(revealsLegs(undefined)).toBe(false);
    expect(revealsLegs('shorts')).toBe(true);
    expect(revealsLegs('skirt')).toBe(true);
    expect(revealsLegs('dress')).toBe(true);
  });
});

describe('dropRestored', () => {
  it('keeps the top only where the photo shown is the primed pass, not where the shopper\'s own trousers were put back', () => {
    const shown = new Uint8ClampedArray([20, 20, 24, 255, 30, 30, 50, 255, 20, 20, 24, 255]);
    const primed = new Uint8ClampedArray([22, 21, 25, 255, 150, 150, 175, 255, 20 + RESTORED_GAP, 20, 24, 255]);
    const kept = new Float32Array([1, 1, 1]);
    dropRestored(kept, shown, primed);
    expect([...kept]).toEqual([1, 0, 1]);
  });
});
