import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { importProduct } from './importProduct';

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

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

});
