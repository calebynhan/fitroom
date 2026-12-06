import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brandRef, productUrlForId } from './_lib/brands/importProduct';
import { POST } from './product';

const fixture = (name: string) => readFileSync(join(__dirname, '_lib', 'brands', 'fixtures', name), 'utf8');

function stubBrands(): string[] {
  const calls: string[] = [];
  const pages: [RegExp, () => Response][] = [
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=811426012$/, () => new Response(fixture('br-men-tee.html'))],
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=873161002$/, () => new Response(fixture('br-women-dress.html'))],
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=999999002$/, () => new Response('', { status: 404 })],
    [/\/data\/br\/us_charts\.js$/, () => new Response(fixture('br-us_charts.json'))],
    [/\/data\/br\/current\/menShirts\.js$/, () => new Response(fixture('br-chart-menShirts.json'))],
    [/\/data\/br\/current\/womenDresses\.js$/, () => new Response(fixture('br-chart-womenDresses.json'))],
    [/us\.brandymelville\.com\/products\/imogen-top\.js$/, () => new Response(fixture('brandy-imogen-top.json'))],
    [/us\.brandymelville\.com\/products\/taya-tank\.js$/, () => new Response(fixture('brandy-taya-tank.json'))],
    [/www\.quince\.com\/men\/100-organic-cotton-crewneck-sweater$/, () => new Response(fixture('quince-men-sweater.html'))],
    [/www\.quince\.com\/women\/responsible-down-long-puffer-jacket$/, () => new Response(fixture('quince-women-puffer.html'))],
    [/www\.quince\.com\/men\/no-such-thing$/, () => new Response('<html></html>', { status: 404 })],
    [/www\.quince\.com\/men\/a-page-without-data$/, () => new Response('<html><title>Quince</title></html>')],
    [/www\.nike\.com\/t\/x\/DC5356-010$/, () => new Response('', { status: 302, headers: { location: '/t/acg-short-sleeve-t-shirt-7HdJMp/DC5356-010' } })],
    [/www\.nike\.com\/t\/acg-short-sleeve-t-shirt-7HdJMp\/DC5356-010$/, () => new Response(fixture('nike-men-tee.html'))],
    [/www\.nike\.com\/t\/elsewhere-1\/DC5356-010$/, () => new Response('', { status: 302, headers: { location: 'https://evil.example/t/x' } })],
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      const hit = pages.find(([re]) => re.test(url));
      return hit ? hit[1]() : new Response('', { status: 404 });
    }),
  );
  return calls;
}

const post = (url: string, ip = '10.0.0.9') =>
  new Request('http://localhost/api/product', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ url }),
  });

afterEach(() => vi.unstubAllGlobals());

describe('POST /api/product with other brands', () => {
  it("a Banana Republic men's tee: a catalog item with the brand, its body chart and colours", async () => {
    const calls = stubBrands();
    const res = await POST(post('https://bananarepublic.gap.com/browse/product.do?pid=811426012&cid=1127944&pcid=5913'));
    expect(res.status).toBe(200);
    const item = await res.json();
    expect(item).toMatchObject({ id: 'br:811426', brand: 'Banana Republic', gender: 'men', slot: 'top', shape: 'tee', fit: 'regular' });
    expect(item.sizes).toEqual(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
    expect(item.sizeChart.M.body.chestCm).toEqual([96.5, 101.6]);
    expect(item.colors[0].hex).toBe('#1e1e1e');
    expect(calls[0]).toBe('https://bananarepublic.gap.com/browse/product.do?pid=811426012');
  });

  it('a Brandy Melville one-size top: women, the garment measured', async () => {
    stubBrands();
    const res = await POST(post('https://us.brandymelville.com/collections/tops/products/imogen-top?variant=1'));
    const item = await res.json();
    expect(item).toMatchObject({ id: 'brandy:imogen-top', brand: 'Brandy Melville', gender: 'women', shape: 'sweater', sizes: ['XS/S'] });
    expect(item.sizeChart['XS/S'].garment.chestCm).toBe(72);
    expect(item.colors.map((c: { code: string }) => c.code)).toEqual(['dark-navy-blue', 'black', 'navy-blue']);
  });

  it('a dress (one piece, sized as a top) and a tank load', async () => {
    stubBrands();
    const dress = await POST(post('bananarepublic.gap.com/browse/product.do?pid=873161002'));
    expect(dress.status).toBe(200);
    expect(await dress.json()).toMatchObject({ shape: 'dress', slot: 'top', gender: 'women' });
    const tank = await POST(post('https://us.brandymelville.com/products/taya-tank'));
    expect(tank.status).toBe(200);
    expect(await tank.json()).toMatchObject({ shape: 'tank', slot: 'top' });
  });

  it('an unknown product is 404; a brand link that is not a product page is 400; other sites are 400 and not fetched', async () => {
    const calls = stubBrands();
    expect((await POST(post('https://bananarepublic.gap.com/browse/product.do?pid=999999002'))).status).toBe(404);
    expect((await POST(post('https://bananarepublic.gap.com/browse/category.do?cid=1'))).status).toBe(400);
    const other = await POST(post('https://example.com/products/imogen-top'));
    expect(other.status).toBe(400);
    expect((await other.json()).error).toMatch(/Banana Republic/);
    expect(calls.some((u) => u.includes('example.com') || u.includes('category.do'))).toBe(false);
  });

  it("a Quince sweater from its schema.org data: colours, sizes and no size chart (the page gives none)", async () => {
    const calls = stubBrands();
    const res = await POST(post('https://www.quince.com/men/100-organic-cotton-crewneck-sweater?color=charcoal&utm_source=x'));
    expect(res.status).toBe(200);
    const item = await res.json();
    expect(item).toMatchObject({ id: 'quince:men_100-organic-cotton-crewneck-sweater', brand: 'Quince', gender: 'men', shape: 'sweater', sizeChart: null });
    expect(item.colors[0]).toMatchObject({ code: 'charcoal', name: 'Charcoal' });
    expect(calls).toEqual(['https://www.quince.com/men/100-organic-cotton-crewneck-sweater']);
  });

  it('JSON-LD pages: redirects on the same host only; a puffer is 422; no product is 404', async () => {
    stubBrands();
    const nike = await POST(post('https://www.nike.com/t/x/DC5356-010'));
    expect(nike.status).toBe(200);
    expect((await nike.json()).id).toBe('nike:t_x_DC5356-010');
    expect((await POST(post('https://www.nike.com/t/elsewhere-1/DC5356-010'))).status).toBe(502);
    expect((await POST(post('https://www.quince.com/women/responsible-down-long-puffer-jacket'))).status).toBe(422);
    expect((await POST(post('https://www.quince.com/men/no-such-thing'))).status).toBe(404);
    const empty = await POST(post('https://www.quince.com/men/a-page-without-data'));
    expect(empty.status).toBe(404);
    expect((await empty.json()).error).toBe('That Quince page has no product FitRoom can read.');
  });

  it('only the brand hosts it knows, and ids that rebuild their links', () => {
    expect(brandRef('https://evil.example/browse/product.do?pid=811426012')).toBeNull();
    expect(brandRef('https://bananarepublic.gap.com.evil.example/browse/product.do?pid=811426012')).toBeNull();
    expect(brandRef('https://www.gap.com/browse/product.do?pid=123456002')).toMatchObject({ id: 'gap:123456' });
    expect(productUrlForId('br:811426')).toBe('https://bananarepublic.gap.com/browse/product.do?pid=811426');
    expect(productUrlForId('brandy:imogen-top')).toBe('https://us.brandymelville.com/products/imogen-top');
    expect(productUrlForId('E453754-000')).toBeNull();
  });
});
