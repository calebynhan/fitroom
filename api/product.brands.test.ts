import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brandRef, productUrlForId } from './_lib/brands/importProduct';
import { POST } from './product';

const fixture = (name: string) => readFileSync(join(__dirname, '_lib', 'brands', 'fixtures', name), 'utf8');

/** The brands' sites from the saved pages; every URL fetched is recorded. */
function stubBrands(): string[] {
  const calls: string[] = [];
  const pages: [RegExp, () => Response][] = [
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=811426012$/, () => new Response(fixture('br-men-tee.html'))],
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=873161002$/, () => new Response(fixture('br-women-dress.html'))],
    [/bananarepublic\.gap\.com\/browse\/product\.do\?pid=999999002$/, () => new Response('', { status: 404 })],
    [/\/data\/br\/us_charts\.js$/, () => new Response(fixture('br-us_charts.json'))],
    [/\/data\/br\/current\/menShirts\.js$/, () => new Response(fixture('br-chart-menShirts.json'))],
    [/us\.brandymelville\.com\/products\/imogen-top\.js$/, () => new Response(fixture('brandy-imogen-top.json'))],
    [/us\.brandymelville\.com\/products\/taya-tank\.js$/, () => new Response(fixture('brandy-taya-tank.json'))],
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      const hit = pages.find(([re]) => re.test(url));
      return hit ? hit[1]() : new Response('', { status: 404 }); // swatches -> the colour name decides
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
    expect(item.colors[0].hex).toBe('#1e1e1e'); // "Black": the swatch didn't load, the name decided
    // the pasted URL's extra parameters never reach the brand: its URL is rebuilt from the pid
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

  it('kinds not tried on yet (a dress, a tank) are 422 with the reason', async () => {
    stubBrands();
    const dress = await POST(post('bananarepublic.gap.com/browse/product.do?pid=873161002'));
    expect(dress.status).toBe(422);
    expect((await dress.json()).error).toMatch(/not supported yet/);
    const tank = await POST(post('https://us.brandymelville.com/products/taya-tank'));
    expect(tank.status).toBe(422);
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

  it('only the brand hosts it knows, and ids that rebuild their links', () => {
    expect(brandRef('https://evil.example/browse/product.do?pid=811426012')).toBeNull();
    expect(brandRef('https://bananarepublic.gap.com.evil.example/browse/product.do?pid=811426012')).toBeNull();
    expect(brandRef('https://www.gap.com/browse/product.do?pid=123456002')).toMatchObject({ id: 'gap:123456' });
    expect(productUrlForId('br:811426')).toBe('https://bananarepublic.gap.com/browse/product.do?pid=811426');
    expect(productUrlForId('brandy:imogen-top')).toBe('https://us.brandymelville.com/products/imogen-top');
    expect(productUrlForId('E453754-000')).toBeNull();
  });
});
