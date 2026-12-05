import { describe, expect, it } from 'vitest';
import catalog from '../../public/catalog.json';
import { EMPTY_PROFILE, type Profile } from '../body/profile';
import { parseCatalog, type Selection } from '../catalog/types';
import type { Look, ViewState } from '../state/looks';
import { hemRequest, lockedParts } from './hemShown';

const items = parseCatalog(catalog);
const CREW = 'E422992-000'; // Crew Neck T-Shirt: body length S 69, M 72, L 75 cm
const MILANO = 'E453754-000';
// Default body (CLAUDE.md): 178 cm, 65 kg, chest 92 -> Crew Neck T S
const PROFILE: Profile = { ...EMPTY_PROFILE, heightCm: 178, weightKg: 65, chestCm: 92 };
const DONE: ViewState = { kind: 'done', image: 'data:final', before: 'data:photo', top: 'data:top' };

function look(top: Selection = { itemId: CREW, colorCode: '09' }): Look {
  return {
    key: 'k',
    caption: { top: 'Crew Neck T-Shirt', bottom: null, meta: '' },
    order: ['front'],
    views: { front: DONE, three_quarter: { kind: 'waiting' }, side: { kind: 'waiting' }, back: { kind: 'waiting' } },
    outfit: { top },
  };
}

describe('hemRequest', () => {
  it('locks the front photo to the size the shopper would buy, from their height', () => {
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, look().outfit!.top)).toEqual({
      image: 'data:final',
      top: 'data:top',
      photo: 'data:photo',
      statureCm: 178,
      lengthCm: 69,
      sleeveCm: 45, // short sleeves are moved to the size too (sleeveLock.ts)
      // and the sides (widthLock.ts): the shopper's body (estimated from height and weight), the size's garment chest,
      // and the chart size's, which the try-on is taken to show
      width: { body: { chestCm: 92, waistCm: 76.7, hipsCm: 90.6 }, garment: { chestCm: 106, taperCm: 4 }, anchorChestCm: 106 },
      size: 'S',
    });
  });

  it('sets the sides of any size against the chart size, whichever size is on screen', () => {
    const req = hemRequest(look(), 'front', DONE, items, PROFILE, { itemId: CREW, colorCode: '09', size: 'L' });
    const chestL = items.find((i) => i.id === CREW)!.sizeChart!.L.garment!.chestCm;
    expect(req?.width).toMatchObject({ garment: { chestCm: chestL }, anchorChestCm: 106 });
  });

  it('follows a size change on the same top (the photo stays, the hem moves)', () => {
    const req = hemRequest(look(), 'front', DONE, items, PROFILE, { itemId: CREW, colorCode: '09', size: 'L' });
    expect(req).toMatchObject({ size: 'L', lengthCm: 75 });
  });

  it('locks any size of the top on request (the side-by-side comparison), whatever size is chosen', () => {
    const top = { itemId: CREW, colorCode: '09', size: 'L' };
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M')).toMatchObject({ size: 'M', lengthCm: 72 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'S')).toMatchObject({ size: 'S', lengthCm: 69 });
    // sizes of the same length (XL and XXL are both 77 cm) keep their own name: the caption must say the size asked for
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'XL')).toMatchObject({ size: 'XL', lengthCm: 77 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'XXL')).toMatchObject({ size: 'XXL', lengthCm: 77 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'no such size')).toBeNull();
    // the hem alone, for a comparison where one size's sleeves can't be set: no sleeve length in the request
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M', false)).not.toHaveProperty('sleeveCm');
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M', true)).toMatchObject({ sleeveCm: 47 });
  });

  it('keeps the size of the top in the photo when another top is on screen', () => {
    const req = hemRequest(look({ itemId: CREW, colorCode: '09', size: 'M' }), 'front', DONE, items, PROFILE, { itemId: MILANO, colorCode: '67' });
    expect(req).toMatchObject({ size: 'M', lengthCm: 72 });
  });

  it('leaves alone what it can not lock', () => {
    const top = look().outfit!.top;
    expect(hemRequest(look(), 'side', DONE, items, PROFILE, top)).toBeNull(); // calibrated front-on only
    expect(hemRequest(look(), 'front', { ...DONE, top: undefined } as ViewState, items, PROFILE, top)).toBeNull(); // no top in it
    expect(hemRequest(look(), 'front', DONE, items, { ...PROFILE, heightCm: null }, top)).toBeNull(); // no height
    expect(hemRequest({ ...look(), outfit: {} }, 'front', DONE, items, PROFILE, top)).toBeNull();
    expect(hemRequest(look(), 'front', { kind: 'waiting' }, items, PROFILE, top)).toBeNull();
  });
});

describe('lockedParts', () => {
  it('names what the photo shows of the size, in the caption\'s words', () => {
    expect(lockedParts({ sleeves: false })).toBe('hem');
    expect(lockedParts({ sleeves: true })).toBe('hem and sleeves');
    expect(lockedParts({ hem: true, sleeves: true, width: true })).toBe('hem, sleeves and width');
    expect(lockedParts({ hem: true, width: true })).toBe('hem and width');
    // a tucked top: the hem stays as drawn, the sides show the size
    expect(lockedParts({ hem: false, width: true })).toBe('width');
  });
});
