import { describe, expect, it } from 'vitest';
import catalog from '../../public/catalog.json';
import { EMPTY_PROFILE, type Profile } from '../body/profile';
import { parseCatalog, type Selection } from '../catalog/types';
import type { Look, ViewState } from '../state/looks';
import { drawnCaption, hemRequest, lockedParts, topLengthUnknown } from './hemShown';

const items = parseCatalog(catalog);
const CREW = 'E422992-000';
const MILANO = 'E453754-000';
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
      sleeveCm: 45,
      width: { body: { chestCm: 92, waistCm: 76.7, hipsCm: 90.6 }, garment: { chestCm: 106, taperCm: 4 }, anchorChestCm: 106, shoulderCm: 46.5, anchorShoulderCm: 46.5 },
      size: 'S',
    });
  });

  it('sets the sides of any size against the chart size, whichever size is on screen', () => {
    const req = hemRequest(look(), 'front', DONE, items, PROFILE, { itemId: CREW, colorCode: '09', size: 'L' });
    const chestL = items.find((i) => i.id === CREW)!.sizeChart!.L.garment!.chestCm;
    expect(req?.width).toMatchObject({ garment: { chestCm: chestL }, anchorChestCm: 106 });
  });

  it('moves the sleeves by the chart shoulders of the size on screen against the chart size', () => {
    const req = hemRequest(look(), 'front', DONE, items, PROFILE, { itemId: CREW, colorCode: '09', size: 'L' });
    const shoulderL = items.find((i) => i.id === CREW)!.sizeChart!.L.garment!.shoulderCm;
    expect(req?.width).toMatchObject({ shoulderCm: shoulderL, anchorShoulderCm: 46.5 });
  });

  it('follows a size change on the same top (the photo stays, the hem moves)', () => {
    const req = hemRequest(look(), 'front', DONE, items, PROFILE, { itemId: CREW, colorCode: '09', size: 'L' });
    expect(req).toMatchObject({ size: 'L', lengthCm: 75 });
  });

  it('locks any size of the top on request (the side-by-side comparison), whatever size is chosen', () => {
    const top = { itemId: CREW, colorCode: '09', size: 'L' };
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M')).toMatchObject({ size: 'M', lengthCm: 72 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'S')).toMatchObject({ size: 'S', lengthCm: 69 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'XL')).toMatchObject({ size: 'XL', lengthCm: 77 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'XXL')).toMatchObject({ size: 'XXL', lengthCm: 77 });
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'no such size')).toBeNull();
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M', false)).not.toHaveProperty('sleeveCm');
    expect(hemRequest(look(), 'front', DONE, items, PROFILE, top, 'M', true)).toMatchObject({ sleeveCm: 47 });
  });

  it('keeps the size of the top in the photo when another top is on screen', () => {
    const req = hemRequest(look({ itemId: CREW, colorCode: '09', size: 'M' }), 'front', DONE, items, PROFILE, { itemId: MILANO, colorCode: '67' });
    expect(req).toMatchObject({ size: 'M', lengthCm: 72 });
  });

  it('leaves alone what it can not lock', () => {
    const top = look().outfit!.top;
    expect(hemRequest(look(), 'side', DONE, items, PROFILE, top)).toBeNull();
    expect(hemRequest(look(), 'front', { ...DONE, top: undefined } as ViewState, items, PROFILE, top)).toBeNull();
    expect(hemRequest(look(), 'front', DONE, items, { ...PROFILE, heightCm: null }, top)).toBeNull();
    expect(hemRequest({ ...look(), outfit: {} }, 'front', DONE, items, PROFILE, top)).toBeNull();
    expect(hemRequest(look(), 'front', { kind: 'waiting' }, items, PROFILE, top)).toBeNull();
  });
});

describe('hemRequest for shapes the locks are not calibrated on', () => {
  it('leaves a dress, a shirt and a tank as drawn', () => {
    for (const shape of ['dress', 'shirt', 'tank'] as const) {
      const crew = items.find((i) => i.id === CREW)!;
      const other = { ...crew, id: `test:${shape}`, shape };
      expect(hemRequest(look({ itemId: other.id, colorCode: '09' }), 'front', DONE, [...items, other], PROFILE, { itemId: other.id, colorCode: '09' })).toBeNull();
    }
  });
});

describe('topLengthUnknown', () => {
  const crew = items.find((i) => i.id === CREW)!;
  const noLength = Object.fromEntries(
    Object.entries(crew.sizeChart!).map(([size, spec]) => [size, { ...spec, lengthCm: undefined, garment: { ...spec.garment, lengthCm: undefined } }]),
  );
  const br = { ...crew, id: 'br:811426', brand: 'Banana Republic', sizeChart: noLength };
  const top = { itemId: br.id, colorCode: '09' };

  it('names the brand when the top it would lock has no length, so the caption says why the hem is as drawn', () => {
    expect(hemRequest(look(top), 'front', DONE, [...items, br], PROFILE, top)).toBeNull();
    expect(topLengthUnknown(look(top), 'front', DONE, [...items, br], PROFILE, top)).toBe('Banana Republic');
    expect(drawnCaption('Banana Republic')).toBe('hem as drawn: Banana Republic gives no length');
  });

  it('says nothing when the hem can be locked, or the photo is not one the lock would read', () => {
    const crewTop = look().outfit!.top;
    expect(topLengthUnknown(look(), 'front', DONE, items, PROFILE, crewTop)).toBeNull();
    expect(topLengthUnknown(look(top), 'side', DONE, [...items, br], PROFILE, top)).toBeNull();
    expect(topLengthUnknown(look(top), 'front', { kind: 'waiting' }, [...items, br], PROFILE, top)).toBeNull();
    const tank = { ...br, id: 'br:tank', shape: 'tank' as const };
    expect(topLengthUnknown(look({ itemId: tank.id, colorCode: '09' }), 'front', DONE, [...items, tank], PROFILE, { itemId: tank.id, colorCode: '09' })).toBeNull();
  });
});

describe('lockedParts', () => {
  it('names what the photo shows of the size, in the caption\'s words', () => {
    expect(lockedParts({ sleeves: false })).toBe('hem');
    expect(lockedParts({ sleeves: true })).toBe('hem and sleeves');
    expect(lockedParts({ hem: true, sleeves: true, width: true })).toBe('hem, sleeves and width');
    expect(lockedParts({ hem: true, width: true })).toBe('hem and width');
    expect(lockedParts({ hem: false, width: true })).toBe('width');
  });
});
