import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GAP_BRANDS } from './gapinc';
import { SHOPIFY_STORES } from './hosts';
import { decodeEntities, fromShopifyListing, gapSearchUrl, isAvailable, parseGapSearch, parseShopifyListing, shopifyListingUrl } from './listing';
import { parseShopifyProduct, type ShopifyProduct } from './shopify';
import { brandToCatalogItem } from './toCatalogItem';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8')) as unknown;
const GAP = GAP_BRANDS['www.gap.com'];
const BRANDY = SHOPIFY_STORES['us.brandymelville.com'];

describe('Gap Inc. search listings', () => {
  it('asks the search API for one category page, by brand code', () => {
    const url = new URL(gapSearchUrl(GAP, '5225', 1));
    expect(url.origin).toBe('https://api.gap.com');
    expect(url.pathname).toBe('/commerce/search/products/v2/cc');
    expect(Object.fromEntries(url.searchParams)).toEqual({ brand: 'gap', market: 'us', cid: '5225', locale: 'en_US', pageSize: '200', pageNumber: '1' });
    expect(new URL(gapSearchUrl(GAP_BRANDS['oldnavy.gap.com'], '5249', 0)).searchParams.get('brand')).toBe('on');
  });

  it("reads styles in the listing's order, names decoded, third-party (dropship) styles left out", () => {
    const page = parseGapSearch(fixture('gap-search-men-tees.json'), 10)!;
    expect(page.pages).toBe(7);
    expect(page.category).toBe('Shop All Styles');
    expect(page.styles.map((s) => s.styleId)).toEqual(['1190418', '1190842', '1194945', '1181385']);
    expect(page.styles.map((s) => s.rank)).toEqual([10, 11, 12, 13]);
    expect(page.styles[1].name).toBe('Gap | Diamond Cross Ranch Graphic T-Shirt');
    expect(page.styles[2]).toEqual({ styleId: '1194945', name: 'Organic Cotton T-Shirt', productType: 'mens long-sleeved tees', reviewCount: 1, rank: 12 });
  });

  it('nothing from a response that is not a listing', () => {
    expect(parseGapSearch(null)).toBeNull();
    expect(parseGapSearch({ error: 'x' })).toBeNull();
    expect(parseGapSearch({ products: [{ styleId: '../x', styleName: 'T', styleColors: [{}] }, { styleId: '123456', styleName: 'T', styleColors: [] }] })?.styles).toEqual([]);
  });

  it('decodes the entities brands leave in names, with or without the semicolon', () => {
    expect(decodeEntities('Gap &#124 SFMOMA &amp; Co&#8482; Tee')).toBe('Gap | SFMOMA & Co™ Tee');
    expect(decodeEntities('A&#x27;s  tee')).toBe("A's tee");
  });
});

describe('Shopify /products.json listings', () => {
  it('asks for 250 products a page', () => {
    expect(shopifyListingUrl(BRANDY, 2)).toBe('https://us.brandymelville.com/products.json?limit=250&page=2');
  });

  it('a listed product reads exactly as its own /products/<handle>.js does', () => {
    const listed = parseShopifyListing(fixture('brandy-products-page.json'))!;
    expect(listed.map((p) => p.handle)).toEqual(['taya-tank', 'ainsley-top', 'striped-boxer-underwear-12']);
    for (const p of listed) {
      const own = fixture(`brandy-${p.handle}.js.json`) as ShopifyProduct;
      expect(parseShopifyProduct(p, BRANDY)).toEqual(parseShopifyProduct(own, BRANDY));
    }
  });

  it('a one-size tank with its measurements becomes a catalogue item; underwear does not', () => {
    const [tank, top, underwear] = parseShopifyListing(fixture('brandy-products-page.json'))!.map((p) => parseShopifyProduct(p, BRANDY)!);
    const item = brandToCatalogItem(tank);
    expect('item' in item && item.item).toMatchObject({ id: 'brandy:taya-tank', shape: 'tank', brand: 'Brandy Melville', gender: 'women', price: 21 });
    expect('item' in item && item.item.sizeChart).not.toBeNull();
    expect(top.colors.length).toBeGreaterThan(1);
    expect(top.colors.every((c) => c.image?.startsWith('https://cdn.shopify.com/'))).toBe(true);
    expect(brandToCatalogItem(underwear)).toEqual({ error: expect.stringMatching(/not supported yet/) });
  });

  it('prices in dollars become cents; a compare-at price above it is a sale', () => {
    const p = fromShopifyListing({
      title: 'Tee',
      handle: 'tee',
      options: [{ name: 'Size', values: ['S', 'M'] }],
      variants: [
        { option1: 'S', price: '18.00', compare_at_price: '24.00', available: false },
        { option1: 'M', price: '20.00', compare_at_price: null, available: true },
      ],
      images: [{ src: 'https://cdn.shopify.com/a.jpg' }],
    });
    expect(p.price).toBe(1800);
    expect(p.compare_at_price).toBe(2400);
    expect(p.featured_image).toBe('https://cdn.shopify.com/a.jpg');
    expect(isAvailable(p)).toBe(true);
    expect(isAvailable({ ...p, variants: p.variants!.map((v) => ({ ...v, available: false })) })).toBe(false);
    const parsed = parseShopifyProduct(p, BRANDY)!;
    expect(parsed.price).toBe(24);
    expect(parsed.salePrice).toBe(18);
  });

  it('nothing from a response that is not a listing', () => {
    expect(parseShopifyListing({ product: {} })).toBeNull();
    expect(parseShopifyListing({ products: [] })).toEqual([]);
  });
});
