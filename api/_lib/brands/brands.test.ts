import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chartFileFor, GAP_BRANDS, gapStyleId, parseGapChart, parseGapPage, parseGapPid, withGapChart } from './gapinc';
import { parseMeasurements, parseShopifyProduct, type ShopifyStore } from './shopify';
import { parseInches } from './types';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');
const BR = GAP_BRANDS['bananarepublic.gap.com'];
const BRANDY: ShopifyStore = { key: 'brandy', brand: 'Brandy Melville', origin: 'https://us.brandymelville.com', gender: 'women' };

describe('inches as brands write them', () => {
  it('reads fractions, ranges and stray spaces', () => {
    expect(parseInches('30 ¼')).toEqual([30.25]);
    expect(parseInches('35 ½ ')).toEqual([35.5]);
    expect(parseInches('38 - 40')).toEqual([38, 40]);
    expect(parseInches('13 - 13 ½')).toEqual([13, 13.5]);
    expect(parseInches('33¼')).toEqual([33.25]);
    expect(parseInches('')).toEqual([]);
  });
});

describe('Shopify (Brandy Melville)', () => {
  it('a one-size top: colours with their photos, the garment measured (bust flat, doubled)', () => {
    const p = parseShopifyProduct(JSON.parse(fixture('brandy-imogen-top.json')), BRANDY)!;
    expect(p.id).toBe('brandy:imogen-top');
    expect(p.url).toBe('https://us.brandymelville.com/products/imogen-top');
    expect(p.name).toBe('Imogen Top');
    expect(p.price).toBe(26);
    expect(p.gender).toBe('women');
    expect(p.category).toBe('Long Sleeve');
    expect(p.colors.map((c) => c.name)).toEqual(['Dark Navy Blue', 'Black', 'Navy Blue']);
    expect(p.colors.every((c) => c.image?.startsWith('https://'))).toBe(true);
    expect(p.sizes).toEqual(['XS/S']);
    expect(p.chartBasis).toBe('garment');
    expect(p.sizeChart).toEqual({ 'XS/S': { garment: { lengthCm: 58, chestCm: 72 }, lengthCm: 58, inseamCm: undefined } });
    expect(p.fabricText).toBe('100% cotton');
  });

  it('sweatpants: waist all the way round (not doubled), inseam and rise', () => {
    const p = parseShopifyProduct(JSON.parse(fixture('brandy-anastasia-sweatpants-8.json')), BRANDY)!;
    expect(p.sizes).toEqual(['S']);
    expect(p.sizeChart?.S.garment).toEqual({ riseCm: 28, inseamCm: 76, waistCm: 71 });
  });

  it('measurements: cm when given, inches otherwise, "stretches" noted', () => {
    expect(parseMeasurements('Measurements: 24" length, 15" bust')?.garment).toEqual({ lengthCm: 61, chestCm: 76.2 });
    expect(parseMeasurements('Measurements: 28" (71cm) waist (stretches)')?.stretches).toBe(true);
    expect(parseMeasurements('Fabrics: cotton')).toBeNull();
  });

  it('a bust narrower than the garment is long was measured flat, however wide (an oversized sweatshirt)', () => {
    expect(parseMeasurements('Measurements: 28" (70cm) length, 25" (63cm) bust')?.garment).toEqual({ lengthCm: 70, chestCm: 126 });
    expect(parseMeasurements('Measurements: 25" (63cm) bust, 28" (70cm) length')?.garment).toEqual({ chestCm: 126, lengthCm: 70 });
    expect(parseMeasurements('Measurements: 21" (53cm) length, 32" (82cm) bust')?.garment).toEqual({ lengthCm: 53, chestCm: 82 });
  });

  it('only https photos reach the item', () => {
    const product = JSON.parse(fixture('brandy-imogen-top.json'));
    product.featured_image = 'javascript:alert(1)';
    product.images = ['http://example.test/a.jpg'];
    for (const v of product.variants) v.featured_image = { src: 'data:text/html,x' };
    const p = parseShopifyProduct(product, BRANDY)!;
    expect(p.colors.map((c) => c.image)).toEqual([undefined, undefined, undefined]);
  });
});

describe('Gap Inc. (Banana Republic)', () => {
  it('reads the pid from product links', () => {
    expect(parseGapPid(new URL('https://bananarepublic.gap.com/browse/product.do?pid=811426012&cid=1&pcid=2'))).toBe('811426012');
    expect(parseGapPid(new URL('https://bananarepublic.gap.com/browse/category.do?cid=1'))).toBeNull();
  });

  it("a men's tee: name, price, gender, category, fit, fabric, colours, sizes, model, chart id", () => {
    const page = parseGapPage(fixture('br-men-tee.html'), BR, '811426012')!;
    const p = page.product;
    expect(p.id).toBe('br:811426');
    expect(p.name).toBe('Luxury-Touch T-Shirt');
    expect(p.gender).toBe('men');
    expect(p.category).toContain('mens tees');
    expect(p.fitText).toBe('Standard Fit: A straight and easy fit.');
    expect(p.fabricText).toBe('100% cotton.');
    expect(p.sizes).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
    expect(p.modelNote).toBe('Model: Size M, 6\'2"');
    expect(p.colors[0].code).toBe('811426012');
    expect(p.colors[0].image).toMatch(/^https:\/\/bananarepublic\.gap\.com\/webcontent\//);
    expect(p.colors.every((c) => c.swatch?.endsWith('.jpg'))).toBe(true);
    expect(p.price).toBeGreaterThan(0);
    expect(page.chartId).toBe('35401');
    const navy = p.colors.find((c) => c.code === '811426002')!;
    const alts = navy.alts ?? [];
    expect(alts.length).toBe(3);
    expect(alts).toContain('https://bananarepublic.gap.com/webcontent/0057/140/371/cn57140371.png');
    expect(alts).not.toContain(navy.image);
    expect(alts.every((u) => u.startsWith('https://bananarepublic.gap.com/webcontent/'))).toBe(true);
  });

  it('reads the page\'s own style when a colour link\'s id starts with another style\'s digits', () => {
    const page = parseGapPage(fixture('br-men-tee.html'), BR, '811427012')!;
    expect(page.product.id).toBe('br:811426');
    expect(page.product.name).toBe('Luxury-Touch T-Shirt');
  });

  it("men's shirt chart: body chest and waist ranges per letter size", () => {
    const file = chartFileFor(JSON.parse(fixture('br-us_charts.json')), '35401');
    expect(file).toBe('menShirts.js');
    const chart = parseGapChart(JSON.parse(fixture('br-chart-menShirts.json')), ['XS', 'S', 'M', 'L', 'XL', 'XXL'])!;
    expect(chart.M.body?.chestCm).toEqual([96.5, 101.6]);
    expect(chart.M.chestCm).toBe(101.6);
    expect(chart.M.body?.waistCm).toEqual([81.3, 83.8]);
    expect(Object.keys(chart)).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
  });

  it("women's tops chart: a letter spans two numeric sizes; bust, natural waist, hip", () => {
    const chart = parseGapChart(JSON.parse(fixture('br-chart-womenTops.json')), ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'])!;
    expect(chart.S.body?.chestCm).toEqual([87, 89.5]);
    expect(chart.S.body?.hipsCm).toEqual([94.6, 97.2]);
    expect(chart.XXL.body?.chestCm).toEqual([117.5, 117.5]);
    expect(parseGapChart(JSON.parse(fixture('br-chart-womenTops.json')), ['6'])?.['6'].chestCm).toBe(89.5);
  });

  it("men's chinos: waist sizes the chart doesn't list read from the name", () => {
    const page = parseGapPage(fixture('br-men-chino.html'), BR, '649161022')!;
    expect(page.product.sizes.slice(0, 3)).toEqual(['30W', '31W', '32W']);
    const chart = parseGapChart(JSON.parse(fixture('br-chart-menPants.json')), page.product.sizes)!;
    expect(chart['32W'].body?.waistCm).toEqual([80, 82.6]);
    expect(page.product.fabricText).toBe('98% organic cotton, 2% elastane spandex.');
  });

  it("a women's dress: gender, one size's garment length", () => {
    const page = parseGapPage(fixture('br-women-dress.html'), BR, '873161002')!;
    expect(page.product.gender).toBe('women');
    expect(page.product.fitText).toBe('Trapeze Fit: Fitted bust, straight through the waist, A-line skirt.');
    expect(page.measuredSize).toEqual({ size: 'S', lengthCm: 134.6 });
    expect(page.chartId).toBe('35409');
  });

  it("takes a colour's photo from a later copy when the first has none", () => {
    const flight = JSON.stringify({
      styles: { '811426': { description: 'Tee', copy_headers: [] } },
      variants: { REGULAR: { dimensions: [], customer_choices: { '811426012': { customer_choice_id: '811426012', description: 'Black', images: [] } } } },
      later: { '811426012': { customer_choice_id: '811426012', description: 'Black', largeImagePath: '/webcontent/1/2.jpg' } },
    });
    const page = parseGapPage(`<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`, BR, '811426012')!;
    expect(page.product.colors[0].image).toBe('https://bananarepublic.gap.com/webcontent/1/2.jpg');
  });

  it("shorts: the measured size's inseam; a skirt's length", () => {
    const page = (bullets: string[]) =>
      parseGapPage(
        `<script>self.__next_f.push([1,${JSON.stringify(JSON.stringify({ styles: { '875542': { description: 'Short', copy_headers: [{ id: 'fitAndSizing', bullets }] } }, variants: { REGULAR: { dimensions: [], customer_choices: { '875542002': { customer_choice_id: '875542002', description: 'Navy' } } } } }))}])</script>`,
        BR,
        '875542002',
      )!;
    const shorts = page(['Model wears size 2.', 'Measurements (taken from size 6):', 'Front rise: 13.5"', 'Petite inseam: 4"', 'Regular inseam: 5"']);
    expect(shorts.measuredSize).toEqual({ size: '6', inseamCm: 12.7 });
    expect(withGapChart(shorts, { '6': { waistCm: 74 } }).sizeChart!['6'].garment).toEqual({ inseamCm: 12.7 });
    expect(page(['Measurements (from size S):', 'Petite length: 26"', 'Regular length: 28"']).measuredSize).toEqual({ size: 'S', lengthCm: 71.1 });
  });

  it('a newer product: a seven-digit style in a ten-digit pid', () => {
    const flight = JSON.stringify({
      styles: { '1182098': { description: 'Strappy Linen Mini Dress', copy_headers: [] } },
      variants: { REGULAR: { dimensions: [], customer_choices: { '1182098002': { customer_choice_id: '1182098002', description: 'Natural', largeImagePath: '/webcontent/1/2.jpg' } } } },
    });
    const page = parseGapPage(`<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`, BR, '1182098002')!;
    expect(page.product.id).toBe('br:1182098');
    expect(page.product.name).toBe('Strappy Linen Mini Dress');
    expect(parseGapPage(`<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`, BR, '1182098')?.product.id).toBe('br:1182098');
    expect(gapStyleId('811426012')).toBe('811426');
    expect(gapStyleId('1182098002')).toBe('1182098');
    expect(gapStyleId('811426')).toBe('811426');
  });

  it("a page grouping several styles: the linked one, not the first in the page's map", () => {
    const ON = GAP_BRANDS['oldnavy.gap.com'];
    const style = (id: string, description: string) => ({ style_id: id, primary_style_id: '1182480', description, copy_headers: [] });
    const flight = JSON.stringify({
      banner: { styles: { container: { textAlignLast: 'center' } } },
      styles: { '907641': style('907641', 'Crew-Neck Wool-Blend Sweater'), '1182480': style('1182480', 'SoSoft Crew-Neck Sweater') },
      variants: { REGULAR: { dimensions: [], customer_choices: { '1182698002': { customer_choice_id: '1182698002', description: 'Oatmeal', largeImagePath: '/webcontent/1/2.jpg' } } } },
    });
    const html = `<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`;
    for (const pid of ['1182480', '1182480102']) {
      const page = parseGapPage(html, ON, pid)!;
      expect(page.product.id).toBe('on:1182480');
      expect(page.product.name).toBe('SoSoft Crew-Neck Sweater');
    }
    expect(parseGapPage(html, ON, '1182999002')!.product.id).toBe('on:1182480');
  });

  it("Athleta bottoms: a column labelled 0-2 or 20-22W fits both sizes; a women's 26 is not a 26-inch waist", () => {
    const sizes = ['00', '0', '2', '4', '6', '8', '10', '12', '14', '16', '18', '20', '22', '24', '26'];
    const chart = parseGapChart(JSON.parse(fixture('at-chart-bottoms.json')), sizes)!;
    expect(chart['0'].body?.waistCm).toEqual([64.1, 66.7]);
    expect(chart['2'].body).toEqual(chart['0'].body);
    expect(chart['14'].body?.hipsCm).toEqual([105.4, 109.2]);
    expect(chart['18'].body?.waistCm).toEqual([100.3, 100.3]);
    expect(chart['22'].body?.waistCm).toEqual([105.4, 110.5]);
    expect(chart['24'].body?.waistCm).toEqual([116.8, 116.8]);
    expect(chart['26']).toBeUndefined();
    expect(parseGapChart(JSON.parse(fixture('at-chart-bottoms.json')), ['S', 'M'])!.M.body?.waistCm).toEqual([74.3, 76.8]);
  });

  it("Gap women's bottoms: a column labelled 00/24 fits numeric size 00 and denim size 24", () => {
    const denim = parseGapChart(JSON.parse(fixture('gap-chart-womenBottoms.json')), ['23', '24', '26', '30', '35'])!;
    expect(denim['23'].body?.waistCm).toEqual([59.7, 59.7]);
    expect(denim['26'].body?.waistCm).toEqual([67.3, 67.3]);
    expect(denim['26'].body?.hipsCm).toEqual([92.1, 92.1]);
    expect(denim['35'].body?.waistCm).toEqual([100.3, 100.3]);
    const numeric = parseGapChart(JSON.parse(fixture('gap-chart-womenBottoms.json')), ['000', '00', '2', '22'])!;
    expect(numeric['2'].body).toEqual(denim['26'].body);
    expect(numeric['00'].body).toEqual(denim['24'].body);
    expect(numeric['22'].body?.waistCm).toEqual([105.4, 105.4]);
  });

  it('nothing from a page without the style', () => {
    expect(parseGapPage('<html></html>', BR, '811426012')).toBeNull();
  });
});
