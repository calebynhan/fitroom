import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import uniqloFile from '../../public/catalog.json';
import indexFile from '../../public/catalogs/index.json';
import { EMPTY_PROFILE, sizingBody, type Profile } from '../body/profile';
import { asOf, cardPhoto, colourCount, departmentsOf, loadBrandIndex, loadBrandItems, piecesFor, resetBrandCacheForTest, shapesOf, shelf, sizeLine, SHAPE_ORDER } from './brands';
import { parseBrandIndex, parseCatalog, type CatalogItem } from './types';

const index = parseBrandIndex(indexFile);
const fileOf = (key: string) => parseCatalog(JSON.parse(readFileSync(new URL(`../../public/catalogs/${key}.json`, import.meta.url), 'utf8')));
const uniqlo = parseCatalog(uniqloFile);
const br = fileOf('br');
const brandy = fileOf('brandy');

const body = (patch: Partial<Profile> = {}) => sizingBody({ ...EMPTY_PROFILE, heightCm: 165, weightKg: 58, ...patch })!;

afterEach(() => resetBrandCacheForTest());

describe('the brand screen reads the committed catalogues', () => {
  it('offers UNIQLO first, then every brand file, each with items', () => {
    expect(index.map((b) => b.brand)).toEqual(['UNIQLO', 'Banana Republic', 'Gap', 'Old Navy', 'Athleta', 'Brandy Melville']);
    for (const entry of index.slice(1)) expect(fileOf(entry.key).length, entry.brand).toBe(entry.items);
  });

  it("shows the departments a brand sells: UNIQLO's catalogue is men's, Brandy Melville's women's, Banana Republic both", () => {
    expect(departmentsOf(uniqlo)).toEqual(['men']);
    expect(departmentsOf(brandy)).toEqual(['women']);
    expect(departmentsOf(br)).toEqual(['women', 'men']);
  });

  it('lists garment types in a fixed order with their counts, matching the index', () => {
    const women = shapesOf(br, 'women');
    expect(women.map((s) => s.shape)).toEqual(SHAPE_ORDER);
    const entry = index.find((b) => b.key === 'br')!;
    for (const { shape, count } of women) expect(count, shape).toBe(entry.counts.women?.[shape]);
    expect(shapesOf(br, 'men').map((s) => s.shape)).not.toContain('dress');
  });

  it('counts a unisex piece in both departments', () => {
    const tee = { ...br.find((i) => i.shape === 'tee')!, id: 'br:unisex', gender: 'unisex' } as CatalogItem;
    expect(piecesFor([tee], 'men', 'tee')).toEqual([tee]);
    expect(piecesFor([tee], 'women', 'tee')).toEqual([tee]);
  });
});

describe('shelf: what the screen shows for a brand', () => {
  it("starts in the shopper's own department when the brand has it, else the one it sells", () => {
    expect(shelf(br, { department: null, shape: null }, 'women').department).toBe('women');
    expect(shelf(br, { department: null, shape: null }, 'men').department).toBe('men');
    expect(shelf(brandy, { department: null, shape: null }, 'men').department).toBe('women');
    expect(shelf(uniqlo, { department: 'women', shape: null }, 'women').department).toBe('men');
  });

  it('keeps the chosen garment across brands when the next brand has it, else its first', () => {
    const dresses = shelf(br, { department: 'women', shape: 'dress' }, 'men');
    expect(dresses.shape).toBe('dress');
    expect(dresses.pieces.length).toBe(8);
    expect(dresses.pieces.every((i) => i.shape === 'dress' && i.gender === 'women')).toBe(true);
    expect(shelf(uniqlo, { department: 'women', shape: 'dress' }, 'women').shape).toBe('tee');
  });

  it('keeps the file order (most reviewed first) within a garment type', () => {
    const pants = shelf(br, { department: 'men', shape: 'pants' }, 'men').pieces;
    expect(pants.map((i) => i.id)).toEqual(br.filter((i) => i.shape === 'pants' && i.gender === 'men').map((i) => i.id));
  });

  it('is empty, not broken, for an empty list', () => {
    expect(shelf([], { department: null, shape: null }, 'men')).toEqual({ department: null, departments: [], shape: null, shapes: [], pieces: [] });
  });
});

describe('card photos', () => {
  it('ask Gap Inc. and Shopify for a card-sized photo, and leave UNIQLO as it is', () => {
    const gap = br.find((i) => i.colors[0].image)!;
    expect(cardPhoto(gap)).toBe(`${gap.colors[0].image}?imwidth=480`);
    const shop = brandy[0];
    expect(cardPhoto(shop)).toMatch(/^https:\/\/cdn\.shopify\.com\/s\/files\/.+[?&]width=480$/);
    const crew = uniqlo.find((i) => i.id === 'E422992-000')!;
    expect(cardPhoto(crew)).toMatch(/^https:\/\/image\.uniqlo\.com\//);
    expect(cardPhoto(crew)).not.toContain('width');
  });

  it('say how many colours there are', () => {
    expect(colourCount({ ...brandy[0], colors: brandy[0].colors.slice(0, 1) })).toBe('1 colour');
    expect(colourCount(uniqlo.find((i) => i.id === 'E422992-000')!)).toMatch(/^\d+ colours$/);
  });
});

describe('size line on each piece', () => {
  it('says nothing about size until height and weight are in', () => {
    expect(sizingBody(EMPTY_PROFILE)).toBeNull();
    expect(sizeLine(br[0], null)).toBeNull();
  });

  it('names the size the fit card would pick, or the range when the deciding measurement is an estimate', () => {
    const tee = uniqlo.find((i) => i.id === 'E422992-000')!;
    const typed = sizingBody({ ...EMPTY_PROFILE, heightCm: 178, weightKg: 65, chestCm: 92, waistCm: 75 })!;
    expect(sizeLine(tee, typed)).toEqual({ text: 'Your size S', tone: 'yours' });
    const estimated = sizeLine(br.find((i) => i.shape === 'dress')!, body({ sizing: 'women' }));
    expect(estimated?.tone).toBe('yours');
    expect(estimated?.text).toMatch(/^(Your size \S+|Between \S+ and \S+)$/);
  });

  it('says when a piece has no chart, and when every size is too small', () => {
    expect(sizeLine({ ...br[0], sizeChart: null }, body())).toEqual({ text: 'No size chart', tone: 'none' });
    const big = sizingBody({ ...EMPTY_PROFILE, heightCm: 190, weightKg: 140, chestCm: 140, waistCm: 130, hipsCm: 140 })!;
    const brandyTee = brandy.find((i) => i.shape === 'tee')!;
    expect(sizeLine(brandyTee, big)).toEqual({ text: 'Runs small for you', tone: 'warn' });
  });

  it('calls a one-size piece that fits "one size"', () => {
    const roomy = brandy.find((i) => i.sizes.length === 1 && sizeLine(i, body({ sizing: 'women', heightCm: 160, weightKg: 48 }))?.tone === 'yours');
    expect(roomy).toBeDefined();
    expect(sizeLine(roomy!, body({ sizing: 'women', heightCm: 160, weightKg: 48 }))?.text).toBe('One size: fits you');
  });
});

describe('loading', () => {
  const ok = (data: unknown) => Promise.resolve(new Response(JSON.stringify(data), { status: 200 }));

  it('fetches the index once and the brand file once, and tries again after a failure', async () => {
    const calls: string[] = [];
    let fail = true;
    const fetcher = (url: string) => {
      calls.push(url);
      if (url.endsWith('br.json') && fail) return Promise.resolve(new Response('nope', { status: 503 }));
      return ok(url.endsWith('index.json') ? indexFile : { items: br });
    };
    const entries = await loadBrandIndex(fetcher);
    await loadBrandIndex(fetcher);
    const entry = entries.find((b) => b.key === 'br')!;
    await expect(loadBrandItems(entry, fetcher)).rejects.toThrow(/HTTP 503/);
    fail = false;
    expect((await loadBrandItems(entry, fetcher)).length).toBe(br.length);
    await loadBrandItems(entry, fetcher);
    expect(calls).toEqual(['/catalogs/index.json', '/catalogs/br.json', '/catalogs/br.json']);
  });

  it('refuses a file with no items', async () => {
    await expect(loadBrandItems({ file: '/catalogs/empty.json' }, () => ok({ items: [] }))).rejects.toThrow(/no items/);
  });
});

describe('as of', () => {
  it('reads the date a catalogue was pulled, in UTC', () => {
    expect(asOf('2026-12-06T23:30:00.000Z')).toBe('Dec 6, 2026');
    expect(asOf(null)).toBeNull();
    expect(asOf('not a date')).toBeNull();
  });
});
