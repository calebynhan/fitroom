// A product link from a brand FitRoom reads -> a catalog item (POST /api/product). Only the hosts below are fetched,
// and never the pasted URL itself: the product id is parsed out and the brand's own URL rebuilt from it (no SSRF).
// Caches per warm instance: items, and each Gap Inc. brand's chart index and chart files.
import { sampleChipHex } from '../chipColor';
import type { SizeChart } from '../sizeChart';
import { chartFileFor, chartFilePath, chartIndexPath, GAP_BRANDS, parseGapChart, parseGapPage, parseGapPid, type GapBrand } from './gapinc';
import { BRAND_NAMES, HOST_ALIASES, SHOPIFY_STORES } from './hosts';
import { parseShopifyProduct, type ShopifyProduct, type ShopifyStore } from './shopify';
import { brandToCatalogItem } from './toCatalogItem';
import type { CatalogItem } from '../uniqlo';

export { BRAND_NAMES, isBrandHost, productUrlForId } from './hosts';

const PAGE_TIMEOUT_MS = 9000;
const SMALL_TIMEOUT_MS = 5000;
const MAX_CACHED = 500;

export interface ImportError {
  error: string;
  code: 'bad_input' | 'not_found' | 'unsupported' | 'blocked' | 'internal';
}
export type ImportResult = { ok: true; item: CatalogItem } | { ok: false; status: number; body: ImportError };

type BrandRef =
  | { kind: 'gap'; brand: GapBrand; pid: string; id: string }
  | { kind: 'shopify'; store: ShopifyStore; handle: string; id: string };

function parseUrl(input: string): URL | null {
  const text = input.trim();
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

/** Which brand and product a pasted link names, or null when it is no brand's product link that FitRoom reads. */
export function brandRef(input: string): BrandRef | null {
  const url = parseUrl(input);
  if (!url) return null;
  const host = HOST_ALIASES[url.hostname.toLowerCase()] ?? url.hostname.toLowerCase();
  const gap = GAP_BRANDS[host];
  if (gap) {
    const pid = parseGapPid(url);
    return pid ? { kind: 'gap', brand: gap, pid, id: `${gap.key}:${pid.slice(0, 6)}` } : null;
  }
  const store = SHOPIFY_STORES[host];
  if (store) {
    const handle = url.pathname.match(/\/products\/([a-z0-9][a-z0-9-]{0,200})(?:\/|\.js|$)/i)?.[1]?.toLowerCase();
    return handle ? { kind: 'shopify', store, handle, id: `${store.key}:${handle}` } : null;
  }
  return null;
}

async function get(url: string, timeoutMs: number): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
}

/**
 * A brand's product page. Gap Inc. answers a first request that doesn't ask for HTML with a cookie and a redirect to
 * itself, and a redirect followed without that cookie ends on /CookieFailure.do (checked 2026-12-06). So: ask for HTML,
 * and carry the cookies through at most 3 redirects, on the same host only.
 */
async function getPage(url: string, timeoutMs: number): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  const host = new URL(url).host;
  let cookie = '';
  let at = url;
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(at, { signal, redirect: 'manual', headers: { Accept: 'text/html', ...(cookie ? { Cookie: cookie } : {}) } });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    const next = new URL(location, at);
    if (next.host !== host || next.protocol !== 'https:') return new Response('', { status: 502 });
    const jar = new Map<string, string>();
    for (const pair of [...(cookie ? cookie.split('; ') : []), ...(res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0])]) {
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    at = next.href;
  }
  return new Response('', { status: 502 });
}

const items = new Map<string, CatalogItem>();
const chartIndexes = new Map<string, Promise<unknown>>();
const chartFiles = new Map<string, Promise<unknown>>();

function cachedJson(cache: Map<string, Promise<unknown>>, url: string): Promise<unknown> {
  let hit = cache.get(url);
  if (!hit) {
    hit = get(url, SMALL_TIMEOUT_MS)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    // a failure is not kept: the next lookup tries again
    hit.then((v) => v === null && cache.delete(url));
    cache.set(url, hit);
  }
  return hit;
}

async function gapChart(brand: GapBrand, chartId: string | null, sizes: string[]): Promise<SizeChart | null> {
  if (!chartId) return null;
  const file = chartFileFor(await cachedJson(chartIndexes, `${brand.origin}${chartIndexPath(brand)}`), chartId);
  if (!file) return null;
  return parseGapChart(await cachedJson(chartFiles, `${brand.origin}${chartFilePath(brand, file)}`), sizes);
}

const blocked = (brand: string): ImportResult => ({
  ok: false,
  status: 502,
  body: { error: `${brand} did not answer the server. Try again in a minute.`, code: 'blocked' },
});

async function importGap(ref: Extract<BrandRef, { kind: 'gap' }>): Promise<ImportResult> {
  const res = await getPage(`${ref.brand.origin}/browse/product.do?pid=${ref.pid}`, PAGE_TIMEOUT_MS);
  if (res.status === 404) return { ok: false, status: 404, body: { error: `No ${ref.brand.brand} product ${ref.pid}.`, code: 'not_found' } };
  if (!res.ok) return blocked(ref.brand.brand);
  const page = parseGapPage(await res.text(), ref.brand, ref.pid);
  if (!page) return { ok: false, status: 404, body: { error: `That ${ref.brand.brand} page has no product FitRoom can read.`, code: 'not_found' } };
  const chart = await gapChart(ref.brand, page.chartId, page.product.sizes);
  // the one size the page measured gets its garment length
  if (chart && page.measuredSize?.lengthCm && chart[page.measuredSize.size]) {
    const spec = chart[page.measuredSize.size];
    chart[page.measuredSize.size] = { ...spec, lengthCm: page.measuredSize.lengthCm, garment: { ...spec.garment, lengthCm: page.measuredSize.lengthCm } };
  }
  const product = { ...page.product, sizeChart: chart, chartBasis: chart ? ('body' as const) : null };
  const hexes = new Map(
    await Promise.all(product.colors.map(async (c) => [c.code, c.swatch ? await sampleChipHex(c.swatch) : null] as const)),
  );
  const mapped = brandToCatalogItem(product, (code) => hexes.get(code) ?? null);
  return 'error' in mapped ? { ok: false, status: 422, body: { error: mapped.error, code: 'unsupported' } } : { ok: true, item: mapped.item };
}

async function importShopify(ref: Extract<BrandRef, { kind: 'shopify' }>): Promise<ImportResult> {
  const res = await get(`${ref.store.origin}/products/${ref.handle}.js`, PAGE_TIMEOUT_MS);
  if (res.status === 404) return { ok: false, status: 404, body: { error: `No ${ref.store.brand} product "${ref.handle}".`, code: 'not_found' } };
  if (!res.ok) return blocked(ref.store.brand);
  const product = parseShopifyProduct((await res.json()) as ShopifyProduct, ref.store);
  if (!product) return { ok: false, status: 404, body: { error: `That ${ref.store.brand} product has nothing FitRoom can read.`, code: 'not_found' } };
  const mapped = brandToCatalogItem(product);
  return 'error' in mapped ? { ok: false, status: 422, body: { error: mapped.error, code: 'unsupported' } } : { ok: true, item: mapped.item };
}

/** The product a brand link names (see brandRef), from the cache or the brand. Never throws. */
export async function importProduct(input: string): Promise<ImportResult> {
  const ref = brandRef(input);
  if (!ref) {
    return {
      ok: false,
      status: 400,
      body: { error: `Paste a product page link from ${BRAND_NAMES.join(', ')}.`, code: 'bad_input' },
    };
  }
  const cached = items.get(ref.id);
  if (cached) return { ok: true, item: cached };
  try {
    const result = ref.kind === 'gap' ? await importGap(ref) : await importShopify(ref);
    if (result.ok) {
      if (items.size >= MAX_CACHED) items.clear();
      items.set(ref.id, result.item);
    }
    return result;
  } catch (err: unknown) {
    const name = ref.kind === 'gap' ? ref.brand.brand : ref.store.brand;
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return blocked(name);
    console.error('[brands] import failed', ref.id, err instanceof Error ? err.stack ?? err.message : err);
    return { ok: false, status: 500, body: { error: 'Something went wrong loading that product. Try again.', code: 'internal' } };
  }
}
