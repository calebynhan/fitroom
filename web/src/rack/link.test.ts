import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { linkToast, parseRackQuery, rackQuery } from './link';

const catalog = parseCatalog(JSON.parse(readFileSync(new URL('../../public/catalog.json', import.meta.url), 'utf8')));
const tee = catalog.find((i) => i.shape === 'tee') as CatalogItem;
const pants = catalog.find((i) => i.shape === 'pants') as CatalogItem;
const brand = { ...tee, id: 'br:811426', brand: 'Banana Republic' } as CatalogItem;

describe('the ?rack= link', () => {
  it('carries pieces, colours and hand-picked sizes, and reads them back', () => {
    const query = rackQuery([
      { item: tee, colorCode: tee.colors[1].code, size: 'M' },
      { item: pants, colorCode: pants.colors[0].code },
      { item: brand, colorCode: '811427002', size: 'One Size' },
    ]);
    expect(query.startsWith('?rack=')).toBe(true);
    expect(query).toContain('br:811426');
    expect(parseRackQuery(query)).toEqual([
      { itemId: tee.id, colorCode: tee.colors[1].code, size: 'M' },
      { itemId: pants.id, colorCode: pants.colors[0].code },
      { itemId: 'br:811426', colorCode: '811427002', size: 'One Size' },
    ]);
  });

  it('never carries anything but pieces: no photos, no measurements', () => {
    const query = rackQuery([{ item: tee, colorCode: tee.colors[0].code }]);
    expect([...new URLSearchParams(query).keys()]).toEqual(['rack']);
    expect(query).not.toMatch(/data:|cm|kg|height|weight|chest/i);
  });

  it('drops repeats and junk, and keeps at most 12', () => {
    const one = `${tee.id}.${tee.colors[0].code}`;
    expect(parseRackQuery(`?rack=${one}~${one}~nope~<script>~`)).toHaveLength(1);
    const many = Array.from({ length: 20 }, (_, i) => `E${String(100000 + i)}-000.09`).join('~');
    expect(parseRackQuery(`?rack=${many}`)).toHaveLength(12);
    expect(rackQuery([])).toBe('');
  });

  it('opens an old outfit link as a rack of its top and bottoms', () => {
    expect(parseRackQuery('?top=E453754-000.67.S&bottom=E475598-000.09')).toEqual([
      { itemId: 'E453754-000', colorCode: '67', size: 'S' },
      { itemId: 'E475598-000', colorCode: '09' },
    ]);
    expect(parseRackQuery('?scene=city')).toEqual([]);
  });

  it('says what it added in a few words', () => {
    expect(linkToast(3, 0, 3)).toBe('3 pieces from a link');
    expect(linkToast(1, 1, 1)).toBe("1 piece from a link; 1 didn't load");
    expect(linkToast(0, 0, 2)).toBe('Already on your rack');
    expect(linkToast(0, 2, 0)).toBe("Couldn't load this link");
  });
});
