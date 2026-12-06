import { describe, expect, it } from 'vitest';
import { GAP_BRANDS } from '../../api/_lib/brands/gapinc.ts';
import { SHOPIFY_STORES } from '../../api/_lib/brands/hosts.ts';
import { brItem } from './brandItems.ts';
import { BRAND_PLANS, chartCoverage, gendersOf, indexEntry, listedShape, makeBuckets, placeItem, validateBrandItem, type BrandPlan } from './brands.ts';

const BR = BRAND_PLANS.find((p) => p.key === 'br')!;

describe('brand plans', () => {
  it('every Gap Inc. brand has listing categories and every Shopify store is planned', () => {
    for (const [host, brand] of Object.entries(GAP_BRANDS)) {
      const plan = BRAND_PLANS.find((p) => p.host === host);
      expect(plan?.platform).toBe('gapinc');
      expect(plan?.key).toBe(brand.key);
      expect(plan?.platform === 'gapinc' && plan.sources.length).toBeGreaterThan(0);
    }
    for (const host of Object.keys(SHOPIFY_STORES)) expect(BRAND_PLANS.find((p) => p.host === host)?.platform).toBe('shopify');
    expect(gendersOf(BR)).toEqual(['women', 'men']);
    expect(gendersOf(BRAND_PLANS.find((p) => p.key === 'at')!)).toEqual(['women']);
    expect(gendersOf(BRAND_PLANS.find((p) => p.key === 'brandy')!)).toEqual(['women']);
  });

  it('category ids are unique within a brand', () => {
    for (const plan of BRAND_PLANS.filter((p): p is Extract<BrandPlan, { platform: 'gapinc' }> => p.platform === 'gapinc')) {
      const cids = plan.sources.map((s) => s.cid);
      expect(new Set(cids).size).toBe(cids.length);
    }
  });
});

describe('listedShape: the garment type from the listing, before any product page', () => {
  it('reads the name first, then the product type and its sleeve', () => {
    expect(listedShape('Organic Cotton VintageSoft T-Shirt', 'petite short-sleeved tees')).toBe('tee');
    expect(listedShape('Modern Crew T-Shirt', 'womens long-sleeved tees')).toBe('sweater');
    expect(listedShape('Form Knit Midi Skirt', 'womens capris')).toBe('skirt');
    expect(listedShape('Forever Fleece Classic Jogger', 'womens capris')).toBe('pants');
    expect(listedShape('Momentum Flex Muscle Tank', 'womens tops tank')).toBe('tank');
    expect(listedShape('Crepe Sweetheart Maxi Dress', 'petite dresses')).toBe('dress');
  });

  it('leaves out what FitRoom does not try on, and tall or petite copies of a style', () => {
    expect(listedShape('Forever Fleece Hoodie', 'Womens Tops Sweatshirts')).toBeNull();
    expect(listedShape('Salutation High Rise Legging', 'womens pants')).toBeNull();
    expect(listedShape('Pointelle Cardigan', 'petite sweaters')).toBeNull();
    expect(listedShape('Tall Luxury-Touch T-Shirt', 'mens tees')).toBeNull();
    expect(listedShape('Petite Sloan Pant', 'womens pants')).toBeNull();
  });
});

describe('validateBrandItem', () => {
  it('a complete item passes', () => {
    expect(validateBrandItem(brItem(), BR)).toEqual([]);
  });

  it("flags photos off the brand's image hosts, a foreign link, a missing gender and a thin chart", () => {
    const item = brItem({
      url: 'https://example.com/p',
      gender: undefined,
      colors: [{ code: '1', name: 'Black', hex: 'black', swatch: 'https://example.com/s.jpg', image: 'http://bananarepublic.gap.com/a.jpg' }],
      sizeChart: { S: { chestCm: 96 } },
    });
    expect(validateBrandItem(item, BR)).toEqual([
      'gender is missing',
      'url is not on bananarepublic.gap.com',
      'size chart covers under half the sizes',
      'colour 1 hex is not #rrggbb',
      'colour 1 image is not on the brand image hosts',
      'colour 1 swatch is not on the brand image hosts',
    ]);
  });

  it("flags an item from another brand and a chart with sizes the item doesn't sell", () => {
    const problems = validateBrandItem(brItem({ id: 'gap:1', brand: 'Gap', sizeChart: { S: { chestCm: 96 }, M: { chestCm: 101 }, XXL: { chestCm: 120 } } }), BR);
    expect(problems).toEqual(['id is not br:<id>', 'brand is not Banana Republic', 'sizeChart has sizes not in sizes: XXL']);
  });

  it('chart coverage is the share of sizes with a chart row', () => {
    expect(chartCoverage(brItem())).toBe(1);
    expect(chartCoverage(brItem({ sizeChart: null }))).toBe(0);
    expect(chartCoverage(brItem({ sizeChart: { S: { chestCm: 96 }, M: { chestCm: 101 } } }))).toBeCloseTo(2 / 3);
  });
});

describe('placeItem', () => {
  it('fills each gender and garment type up to the target, once per product and name', () => {
    const buckets = makeBuckets(['women', 'men']);
    const seen = new Set<string>();
    expect(placeItem(buckets, brItem(), 2, seen)).toBe('placed');
    expect(placeItem(buckets, brItem(), 2, seen)).toBe('duplicate');
    expect(placeItem(buckets, brItem({ id: 'br:2', name: 'Luxury Touch T Shirt' }), 2, seen)).toBe('duplicate');
    expect(placeItem(buckets, brItem({ id: 'br:3', name: 'Slub Tee' }), 2, seen)).toBe('placed');
    expect(placeItem(buckets, brItem({ id: 'br:4', name: 'Pocket Tee' }), 2, seen)).toBe('full');
    expect(placeItem(buckets, brItem({ id: 'br:5', name: 'Luxury-Touch T-Shirt', gender: 'women' }), 2, seen)).toBe('placed');
    expect(placeItem(buckets, brItem({ id: 'br:6', name: 'Slip Dress', shape: 'dress', gender: 'men' }), 2, seen)).toBe('no bucket');
    expect(buckets.get('men:tee')!.items.map((i) => i.id)).toEqual(['br:811426', 'br:3']);
  });
});

describe('indexEntry', () => {
  it('counts items by gender and garment type', () => {
    const data = { generatedAt: '2026-12-06T00:00:00.000Z', items: [brItem(), brItem({ id: 'br:2', gender: 'women' }), brItem({ id: 'br:3', shape: 'sweater' })] };
    expect(indexEntry('br', 'Banana Republic', '/catalogs/br.json', data)).toEqual({
      key: 'br',
      brand: 'Banana Republic',
      file: '/catalogs/br.json',
      items: 3,
      counts: { men: { tee: 1, sweater: 1 }, women: { tee: 1 } },
      generatedAt: '2026-12-06T00:00:00.000Z',
    });
    expect(indexEntry('br', 'Banana Republic', '/catalogs/br.json', { items: [] })).toBeNull();
  });

  it("UNIQLO's catalogue, which carries no gender, counts as men's", () => {
    const { gender: _gender, brand: _brand, ...uniqlo } = brItem({ id: 'E455365-000' });
    expect(indexEntry('uniqlo', 'UNIQLO', '/catalog.json', { items: [uniqlo] })?.counts).toEqual({ men: { tee: 1 } });
  });
});
