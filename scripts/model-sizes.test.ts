import { describe, expect, it } from 'vitest';
import { modelFields } from './model-sizes.ts';

describe('modelFields', () => {
  it('keeps every value under a key that mentions "model", with its path', () => {
    const result: Parameters<typeof modelFields>[0] = {
      name: 'Crew Neck T-Shirt',
      modelSize: { height: '185cm', size: 'M' },
      images: { main: { '09': { image: 'x.jpg' } }, sub: [{ image: 'a.jpg' }, { image: 'b.jpg', modelInfo: '6\'1" / M' }] },
    };
    expect(modelFields(result)).toEqual([
      { path: 'modelSize', value: { height: '185cm', size: 'M' } },
      { path: 'images.sub[1].modelInfo', value: '6\'1" / M' },
    ]);
  });

  it('finds nothing when there is nothing', () => {
    expect(modelFields({ name: 'x', sizes: [{ name: 'M' }] })).toEqual([]);
    expect(modelFields(null)).toEqual([]);
  });
});
