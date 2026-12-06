import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { tabsFor } from './Shop';
import { loadPieces, pieceKey } from './rack';

const catalog = parseCatalog(JSON.parse(readFileSync(new URL('../../public/catalog.json', import.meta.url), 'utf8')));
const tee = catalog.find((i) => i.shape === 'tee') as CatalogItem;
const pants = catalog.find((i) => i.shape === 'pants') as CatalogItem;

const stored = (value: unknown) => ({ getItem: () => JSON.stringify(value) });

describe('loadPieces', () => {
  it('keeps valid pieces, re-keyed by their item and colour', () => {
    const code = tee.colors[1].code;
    const pieces = loadPieces(stored([{ key: 'stale', store: 'uniqlo', item: tee, colorCode: code }]));
    expect(pieces).toEqual([{ key: pieceKey(tee.id, code), store: 'uniqlo', item: tee, colorCode: code }]);
  });

  it('falls back to the first colour when the stored one is gone', () => {
    const pieces = loadPieces(stored([{ key: 'x', store: 'uniqlo', item: pants, colorCode: 'nope' }]));
    expect(pieces[0].colorCode).toBe(pants.colors[0].code);
    expect(pieces[0].key).toBe(pieceKey(pants.id, pants.colors[0].code));
  });

  it('drops anything that is not a piece, and keeps at most 12', () => {
    const one = { key: 'k', store: 'uniqlo', item: tee, colorCode: tee.colors[0].code };
    expect(loadPieces(stored([null, 3, { store: 'uniqlo' }, { ...one, item: { id: 'x' } }, one]))).toHaveLength(1);
    expect(loadPieces(stored(Array.from({ length: 20 }, () => one)))).toHaveLength(12);
  });

  it('reads nothing from a broken or missing value', () => {
    expect(loadPieces({ getItem: () => '{not json' })).toEqual([]);
    expect(loadPieces({ getItem: () => null })).toEqual([]);
    expect(loadPieces(null)).toEqual([]);
  });
});

describe('tabsFor', () => {
  it('shows tabs only when a store has two kinds or more, All first', () => {
    expect(tabsFor([tee])).toEqual([]);
    expect(tabsFor([pants, tee]).map(([key]) => key)).toEqual(['all', 'tee', 'pants']);
  });
});
