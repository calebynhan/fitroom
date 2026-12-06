import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBrandHost, JSONLD_STORES, linkColorCode, productUrlForId } from './hosts';
import { brandRef } from './importProduct';
import { jsonLdBlocks, jsonLdId, jsonLdPath, parseJsonLdPage } from './jsonld';
import { brandToCatalogItem } from './toCatalogItem';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const QUINCE = JSONLD_STORES['www.quince.com'];
const NIKE = JSONLD_STORES['www.nike.com'];

const quince = (file: string, path: string) => parseJsonLdPage(fixture(file), QUINCE, jsonLdId(QUINCE, path)!, `${QUINCE.origin}${path}`);

describe('schema.org JSON-LD pages (Quince, Nike)', () => {
  it("a men's sweater (ProductGroup in an @graph): name, price, gender, category, colours with photos, sizes, no size chart", () => {
    const p = quince('quince-men-sweater.html', '/men/100-organic-cotton-crewneck-sweater')!;
    expect(p.id).toBe('quince:men_100-organic-cotton-crewneck-sweater');
    expect(p.url).toBe('https://www.quince.com/men/100-organic-cotton-crewneck-sweater');
    expect(p.brand).toBe('Quince');
    expect(p.platform).toBe('jsonld');
    expect(p.name).toBe('100% Organic Cotton Crewneck Sweater');
    expect(p.price).toBe(49.9);
    expect(p.salePrice).toBeNull();
    expect(p.gender).toBe('men');
    expect(p.category).toBe('Men · Sweaters');
    expect(p.colors.map((c) => c.name)).toEqual(['Charcoal', 'Heather Navy', 'Bayberry Olive', 'Speckled Beige', 'Navy', 'Black', 'Mid Heather Grey']);
    expect(p.colors[0].code).toBe('charcoal');
    expect(p.colors.every((c) => c.image?.startsWith('https://images.quince.com/'))).toBe(true);
    expect(p.sizes).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL']);
    expect(p.sizeChart).toBeNull();
    expect(p.chartBasis).toBeNull();
    const item = brandToCatalogItem(p);
    expect('item' in item && item.item).toMatchObject({ slot: 'top', shape: 'sweater', brand: 'Quince', gender: 'men', sizeChart: null });
  });

  it("men's chinos: waist x inseam size names kept as names (a label is not a size chart)", () => {
    const p = quince('quince-men-chino.html', '/men/mens-non-iron-stretch-chino-pants')!;
    expect(p.category).toBe('Men · Pants · Straight');
    expect(p.sizes.slice(0, 3)).toEqual(['30X30', '30X32', '30X34']);
    expect(p.sizeChart).toBeNull();
    const item = brandToCatalogItem(p);
    expect('item' in item && item.item).toMatchObject({ slot: 'bottom', shape: 'pants' });
  });

  it("a women's cashmere sweater: women, the lowest price of its colours, cashmere", () => {
    const p = quince('quince-women-sweater.html', '/women/mongolian-cashmere-oversized-crewneck')!;
    expect(p.gender).toBe('women');
    expect(p.price).toBe(119.9);
    expect(p.colors).toHaveLength(14);
    expect(p.fabricText).toBe('Cashmere');
    const item = brandToCatalogItem(p);
    expect('item' in item && item.item).toMatchObject({ shape: 'sweater', fabric: 'cashmere', fit: 'relaxed', gender: 'women' });
  });

  it('a puffer jacket reads, then is refused as a kind FitRoom does not try on', () => {
    const p = quince('quince-women-puffer.html', '/women/responsible-down-long-puffer-jacket')!;
    expect(p.category).toBe('Women · Jackets · Puffer Jackets');
    expect(brandToCatalogItem(p)).toEqual({ error: expect.stringMatching(/not supported yet/) });
  });

  it('a Nike tee (top-level array): only the colourway the page details, its sizes, men from the audience', () => {
    const path = '/t/acg-short-sleeve-t-shirt-7HdJMp/DC5356-010';
    const p = parseJsonLdPage(fixture('nike-men-tee.html'), NIKE, jsonLdId(NIKE, path)!, `${NIKE.origin}${path}`)!;
    expect(p.id).toBe('nike:t_acg-short-sleeve-t-shirt-7HdJMp_DC5356-010');
    expect(p.name).toBe('Nike ACG Short-Sleeve T-Shirt');
    expect(p.price).toBe(45);
    expect(p.gender).toBe('men');
    expect(p.colors).toEqual([{ code: 'black', name: 'Black', image: expect.stringMatching(/^https:\/\/static\.nike\.com\//) }]);
    expect(p.sizes).toEqual(['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL']);
    expect(p.sizeChart).toBeNull();
    const item = brandToCatalogItem(p);
    expect('item' in item && item.item).toMatchObject({ slot: 'top', shape: 'tee', fit: 'relaxed' });
  });

  it('size data only when the page gives it: SizeSpecification body ranges and garment measurements, in cm or inches', () => {
    const page = `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Rib Tee',
      color: 'White',
      image: ['https://images.quince.com/a.jpg', 'https://evil.example/b.jpg'],
      offers: { '@type': 'Offer', price: '30.00', priceCurrency: 'USD', priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: 40 } },
      size: {
        '@type': 'SizeSpecification',
        name: 'M',
        suggestedMeasurement: [
          { '@type': 'QuantitativeValue', valueReference: 'https://schema.org/BodyMeasurementBust', minValue: 34, maxValue: 36, unitCode: 'INH' },
          { '@type': 'QuantitativeValue', name: 'Waist', minValue: 70, maxValue: 74, unitCode: 'CMT' },
        ],
        hasMeasurement: [
          { '@type': 'QuantitativeValue', name: 'Chest', value: 48, unitText: 'cm' },
          { '@type': 'QuantitativeValue', name: 'Length', value: 24, unitCode: 'INH' },
          { '@type': 'QuantitativeValue', name: 'Sleeve', value: 20 },
        ],
      },
    })}</script>`;
    const p = parseJsonLdPage(page, QUINCE, 'quince:women_rib-tee', 'https://www.quince.com/women/rib-tee')!;
    expect(p.price).toBe(40);
    expect(p.salePrice).toBe(30);
    expect(p.colors[0].image).toBe('https://images.quince.com/a.jpg');
    expect(p.chartBasis).toBe('body');
    expect(p.sizeChart).toEqual({
      M: { body: { chestCm: [86.4, 91.4], waistCm: [70, 74] }, chestCm: 91.4, waistCm: 74, garment: { chestCm: 96, lengthCm: 61 }, lengthCm: 61 },
    });
  });

  it('nothing to read: no JSON-LD, broken JSON, no product, no price in dollars', () => {
    expect(parseJsonLdPage('<html></html>', QUINCE, 'quince:men_x', 'https://www.quince.com/men/x')).toBeNull();
    expect(jsonLdBlocks('<script type="application/ld+json">{oops</script>')).toEqual([]);
    const org = `<script type="application/ld+json">{"@type":"Organization","name":"Quince"}</script>`;
    expect(parseJsonLdPage(org, QUINCE, 'quince:men_x', 'https://www.quince.com/men/x')).toBeNull();
    const euros = `<script type="application/ld+json">{"@type":"Product","name":"Tee","offers":{"price":"20","priceCurrency":"EUR"}}</script>`;
    expect(parseJsonLdPage(euros, QUINCE, 'quince:men_x', 'https://www.quince.com/men/x')).toBeNull();
  });
});

describe('JSON-LD hosts: allowlist, ids that rebuild their links', () => {
  it('only product paths on the hosts it knows; the link is rebuilt from the parsed id', () => {
    expect(brandRef('https://www.quince.com/men/100-organic-cotton-crewneck-sweater?color=charcoal')).toMatchObject({
      kind: 'jsonld',
      id: 'quince:men_100-organic-cotton-crewneck-sweater',
      url: 'https://www.quince.com/men/100-organic-cotton-crewneck-sweater',
    });
    expect(brandRef('quince.com/women/mongolian-cashmere-oversized-crewneck/')).toMatchObject({ id: 'quince:women_mongolian-cashmere-oversized-crewneck' });
    expect(brandRef('https://www.quince.com/shop/men/sweaters')).toBeNull();
    expect(brandRef('https://www.quince.com/men/../../admin')).toBeNull();
    expect(brandRef('https://www.quince.com.evil.example/men/x')).toBeNull();
    expect(brandRef('https://www.nike.com/t/acg-short-sleeve-t-shirt-7HdJMp/DC5356-010')).toMatchObject({ id: 'nike:t_acg-short-sleeve-t-shirt-7HdJMp_DC5356-010' });
    expect(brandRef('https://www.nike.com/w/mens-tops')).toBeNull();
    expect(productUrlForId('quince:men_100-organic-cotton-crewneck-sweater')).toBe('https://www.quince.com/men/100-organic-cotton-crewneck-sweater');
    expect(productUrlForId('nike:t_acg-short-sleeve-t-shirt-7HdJMp_DC5356-010')).toBe('https://www.nike.com/t/acg-short-sleeve-t-shirt-7HdJMp/DC5356-010');
    expect(productUrlForId('quince:shop_men')).toBeNull();
    expect(productUrlForId('quince:men_a/b')).toBeNull();
    expect(jsonLdPath(QUINCE, 'men_x_y')).toBeNull();
    expect(isBrandHost('https://nike.com/t/x')).toBe(true);
    expect(isBrandHost('https://example.com/t/x')).toBe(false);
  });

  it('the colour a pasted link names', () => {
    expect(linkColorCode('https://www.quince.com/men/100-organic-cotton-crewneck-sweater?color=heather-navy')).toBe('heather-navy');
    expect(linkColorCode('https://bananarepublic.gap.com/browse/product.do?pid=811426012')).toBe('811426012');
    expect(linkColorCode('https://www.uniqlo.com/us/en/products/E453754-000/00?colorDisplayCode=09')).toBe('09');
    expect(linkColorCode('https://www.nike.com/t/x/DC5356-010')).toBeUndefined();
  });
});
