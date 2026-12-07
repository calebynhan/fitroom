import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseCatalog, type CatalogItem } from '../catalog/types';
import { tabsFor } from './Shop';
import { lookKey, startLine } from './line';
import { loadKept, loadPieces, pieceKey, useRack } from './rack';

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

describe('the rack after a try-on', () => {
  const tops = catalog.filter((i) => i.slot === 'top' && i.shape !== 'dress').slice(0, 2);
  const [a, b] = tops.map((i) => ({ key: pieceKey(i.id, i.colors[0].code), store: 'uniqlo', item: i, colorCode: i.colors[0].code }));
  const p = { key: pieceKey(pants.id, pants.colors[0].code), store: 'uniqlo', item: pants, colorCode: pants.colors[0].code };

  beforeEach(() => {
    useRack.setState({ pieces: [a, b, p], run: { ...startLine([a.key, b.key, p.key]), cur: null, line: [], fin: [a.key, b.key, p.key] }, kept: [], open: null, other: null, view: 'wall', toast: '' });
  });

  it('wears a top with bottoms as one look, first in line', () => {
    useRack.getState().wearWith(p.key, a.key);
    const s = useRack.getState();
    expect(s.run?.cur).toBe(lookKey(a.key, p.key));
    expect(s.toast).toBe('Next in line');
    useRack.getState().wearWith(a.key, b.key);
    expect(useRack.getState().run?.cur).toBe(lookKey(a.key, p.key));
  });

  it('opens a look already made instead of making it again', () => {
    const look = lookKey(a.key, p.key);
    useRack.setState((s) => ({ run: { ...s.run!, fin: [...s.run!.fin, look] } }));
    useRack.getState().wearWith(a.key, p.key);
    expect(useRack.getState()).toMatchObject({ open: look, view: 'piece' });
  });

  it('removes a piece with its looks and its hearts', () => {
    const look = lookKey(a.key, p.key);
    useRack.setState((s) => ({ run: { ...s.run!, fin: [...s.run!.fin, look] }, kept: [look, a.key, b.key] }));
    useRack.getState().remove(p.key);
    const s = useRack.getState();
    expect(s.pieces.map((x) => x.key)).toEqual([a.key, b.key]);
    expect(s.run?.fin).toEqual([a.key, b.key]);
    expect(s.kept).toEqual([a.key, b.key]);
  });

  it('keeps and un-keeps, and saves the list', () => {
    useRack.getState().keep(a.key);
    expect(useRack.getState().kept).toEqual([a.key]);
    expect(loadKept(stored([a.key, a.key, 4, '']))).toEqual([a.key]);
    useRack.getState().keep(a.key);
    expect(useRack.getState().kept).toEqual([]);
  });

  it('keeps a hand-picked size only when the item has it', () => {
    useRack.getState().setSize(a.key, a.item.sizes[0]);
    useRack.getState().setSize(b.key, 'nope');
    const [x, y] = useRack.getState().pieces;
    expect(x.size).toBe(a.item.sizes[0]);
    expect(y.size).toBeUndefined();
    expect(loadPieces(stored([{ ...x }, { ...y, size: 'nope' }]))[1].size).toBeUndefined();
  });

  it('adds pieces from a link without repeats', () => {
    useRack.getState().addPieces([a, { ...a }], 'x');
    expect(useRack.getState().pieces).toHaveLength(3);
  });
});
