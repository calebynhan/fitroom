import { describe, expect, it } from 'vitest';
import { STAND_IN_SIZE, standInSpec } from './stand-ins.mjs';

const catalog = {
  items: [
    { id: 'E422992-000', name: 'Crew Neck T-Shirt', shape: 'tee', colors: [{ code: '09', name: 'Black', hex: '#2f2d34' }] },
    { id: 'E475598-000', name: 'Ultra Stretch Pants', shape: 'pants', colors: [{ code: '32', name: 'Beige', hex: '#bbb08e' }] },
  ],
};
const BASE = 'https://image.uniqlo.com/UQ/ST3';

describe('standInSpec', () => {
  it('draws the item’s shape in the colourway’s colour, for the garment-only shot and the catalogue photo alike', () => {
    expect(standInSpec(`${BASE}/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg`, catalog)).toEqual({
      kind: 'garment', shape: 'tee', hex: '#2f2d34', label: 'Crew Neck T-Shirt, Black', ...STAND_IN_SIZE,
    });
    expect(standInSpec(`${BASE}/us/imagesgoods/475598/item/usgoods_32_475598_3x4.jpg?width=600`, catalog)).toMatchObject({
      kind: 'garment', shape: 'pants', hex: '#bbb08e',
    });
  });
  it('draws a swatch as a square of the colour', () => {
    expect(standInSpec(`${BASE}/WesternCommon/imagesgoods/475598/chip/goods_32_475598_chip.jpg`, catalog)).toMatchObject({ kind: 'chip', hex: '#bbb08e' });
  });
  it('falls back to a grey tee for an item or colour the catalog doesn’t have (a pasted link)', () => {
    expect(standInSpec(`${BASE}/us/imagesgoods/999999/item/usgoods_01_999999_3x4.jpg`, catalog)).toMatchObject({
      shape: 'tee', hex: '#8a8a8a', label: 'item 999999, colour 01',
    });
    expect(standInSpec(`${BASE}/us/imagesgoods/422992/item/usgoods_67_422992_3x4.jpg`, catalog)).toMatchObject({ shape: 'tee', hex: '#8a8a8a' });
  });
  it('has nothing for a URL that isn’t a product photo or swatch', () => {
    expect(standInSpec(`${BASE}/us/banner/home.jpg`, catalog)).toBeNull();
  });
});
