import { describe, expect, it } from 'vitest';
import { itemKey, parseManifest } from './truth.mjs';

const person = (over = {}) => ({ id: 'p1', heightCm: 178, weightKg: 72, base: 'p1/base.jpg', items: [{ id: 'E422992-000', fits: 'S', photos: { S: 'p1/s.jpg', M: 'p1/m.jpg' } }], ...over });

describe('the ground-truth manifest', () => {
  it('accepts a person with a base photo and an item photographed in two sizes', () => {
    expect(parseManifest({ people: [person()] }).problems).toEqual([]);
  });

  it('says what is wrong, person by person', () => {
    const { problems } = parseManifest({ people: [person({ id: 'Jo Doe', heightCm: 17.8, base: undefined, items: [{ fits: 3, photos: {} }] })] });
    expect(problems).toEqual([
      'people[0] (Jo Doe): id must be 1-40 letters, digits, - or _',
      'people[0] (Jo Doe): heightCm 120-230',
      'people[0] (Jo Doe): base (the photo in their own clothes) is required',
      'people[0] (Jo Doe).items[0]: url (a product link) or id (a catalog id)',
      'people[0] (Jo Doe).items[0]: photos { size: file } is required',
      'people[0] (Jo Doe).items[0]: fits is the size that fit, or null',
    ]);
    expect(parseManifest({}).problems).toEqual(['truth.json lists no people']);
  });

  it('keys an item by its id or link, safe as a file name', () => {
    expect(itemKey({ id: 'E422992-000' })).toBe('E422992-000');
    expect(itemKey({ url: 'https://bananarepublic.gap.com/browse/product.do?pid=811426002' })).toBe('bananarepublic_gap_com_browse_product_do_pid_811426002');
  });
});
