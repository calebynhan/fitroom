import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importProduct } from './importProduct';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

type Route = (url: string) => Response | undefined;

function network(route: Route): string[] {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      let url = String(input);
      for (let hop = 0; hop < 6; hop += 1) {
        asked.push(url);
        const res = route(url) ?? new Response('', { status: 404 });
        const location = res.headers.get('location');
        if (init?.redirect === 'manual' || res.status < 300 || res.status >= 400 || !location) return res;
        url = new URL(location, url).href;
      }
      throw new TypeError('redirect count exceeded');
    }),
  );
  return asked;
}

const INSIDE = 'http://169.254.169.254/latest/meta-data/';
const away = () => new Response('', { status: 302, headers: { location: INSIDE } });

function bananaRepublic(url: string): Response | undefined {
  if (url.includes('product.do')) return new Response(fixture('br-men-tee.html'));
  if (url.endsWith('us_charts.js')) return new Response(fixture('br-us_charts.json'));
  if (url.endsWith('menShirts.js')) return new Response(fixture('br-chart-menShirts.json'));
  return undefined;
}

function endless(pulled: { bytes: number }, limit: number): Response {
  const chunk = new Uint8Array(1 << 20).fill(0x20);
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled.bytes >= limit) return controller.close();
        pulled.bytes += chunk.length;
        controller.enqueue(chunk);
      },
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('importProduct', () => {
  it("follows Gap Inc.'s cookie redirect with its cookie, on the same host only", async () => {
    const seen: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const cookie = new Headers(init?.headers).get('cookie');
        if (url.includes('product.do')) {
          seen.push(cookie);
          if (!cookie?.includes('shopper=a=b')) {
            return new Response('', { status: 302, headers: { location: `${url}&cookieInitializationAttempted=true`, 'set-cookie': 'shopper=a=b; Path=/' } });
          }
          return new Response(fixture('br-men-tee.html'));
        }
        if (url.endsWith('us_charts.js')) return new Response(fixture('br-us_charts.json'));
        if (url.endsWith('menShirts.js')) return new Response(fixture('br-chart-menShirts.json'));
        return new Response('', { status: 404 });
      }),
    );
    const res = await importProduct('https://bananarepublic.gap.com/browse/product.do?pid=811426099');
    expect(res.ok).toBe(true);
    expect(seen).toEqual([null, 'shopper=a=b']);

    seen.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 302, headers: { location: 'https://evil.example/x' } })),
    );
    expect(await importProduct('https://bananarepublic.gap.com/browse/product.do?pid=811427099')).toMatchObject({ ok: false, status: 502 });
  });

  it('never follows a Shopify product redirect to another host', async () => {
    const asked = network((url) => (url.startsWith('https://us.brandymelville.com/products/moved-top') ? away() : undefined));
    const res = await importProduct('https://us.brandymelville.com/products/moved-top');
    expect(asked).not.toContain(INSIDE);
    expect(res).toMatchObject({ ok: false, status: 502 });
  });

  it("never follows a size chart's or a swatch's redirect to another host; the item still loads", async () => {
    const asked = network((url) => (url.includes('/sizeChart/') || url.includes('/webcontent/') ? away() : bananaRepublic(url)));
    const res = await importProduct('https://oldnavy.gap.com/browse/product.do?pid=811426');
    expect(asked.some((u) => u.includes('/sizeChart/'))).toBe(true);
    expect(asked.some((u) => u.includes('/webcontent/'))).toBe(true);
    expect(asked).not.toContain(INSIDE);
    expect(res.ok).toBe(true);
    expect(res.ok && res.item.sizeChart).toBeNull();
  });

  it('stops reading a response that is far too large', async () => {
    const pulled = { bytes: 0 };
    network((url) => (url.includes('/products/huge-top') ? endless(pulled, 64 << 20) : undefined));
    const res = await importProduct('https://us.brandymelville.com/products/huge-top');
    expect(res.ok).toBe(false);
    expect(pulled.bytes).toBeLessThan(16 << 20);

    const page = { bytes: 0 };
    network((url) => (url.includes('product.do') ? endless(page, 64 << 20) : undefined));
    const gap = await importProduct('https://www.gap.com/browse/product.do?pid=123456789');
    expect(gap.ok).toBe(false);
    expect(page.bytes).toBeLessThan(16 << 20);
  });

  it('a JSON-LD store page: same host redirects only, at most 8 MB read', async () => {
    const asked = network((url) => (url.startsWith('https://www.quince.com/men/moved-sweater') ? away() : undefined));
    expect(await importProduct('https://www.quince.com/men/moved-sweater')).toMatchObject({ ok: false, status: 502 });
    expect(asked).not.toContain(INSIDE);

    const pulled = { bytes: 0 };
    network((url) => (url.startsWith('https://www.nike.com/t/huge-tee') ? endless(pulled, 64 << 20) : undefined));
    expect(await importProduct('https://www.nike.com/t/huge-tee')).toMatchObject({ ok: false, status: 502 });
    expect(pulled.bytes).toBeLessThan(16 << 20);

    network((url) => (url === 'https://www.quince.com/men/100-organic-cotton-crewneck-sweater' ? new Response('', { status: 301, headers: { location: '/men/organic-cotton-crewneck' } }) : url === 'https://www.quince.com/men/organic-cotton-crewneck' ? new Response(fixture('quince-men-sweater.html')) : undefined));
    const moved = await importProduct('https://www.quince.com/men/100-organic-cotton-crewneck-sweater');
    expect(moved.ok && moved.item.brand).toBe('Quince');
  });

  it('a link to another colour of a style already loaded opens in that colour', async () => {
    network(bananaRepublic);
    const first = await importProduct('https://athleta.gap.com/browse/product.do?pid=811426');
    if (!first.ok) throw new Error('fixture did not load');
    const other = first.item.colors[first.item.colors.length - 1].code;
    expect(other).not.toBe(first.item.colors[0].code);
    const second = await importProduct(`https://athleta.gap.com/browse/product.do?pid=${other}`);
    expect(second.ok && second.item.colors[0].code).toBe(other);
    expect(second.ok && second.item.url).toBe(`https://athleta.gap.com/browse/product.do?pid=${other}`);
    expect(second.ok && second.item.id).toBe(first.item.id);
  });
});
