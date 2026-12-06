import { chipHex } from '../chipColor';
import type { SizeChart } from '../sizeChart';
import { chartFileFor, chartFilePath, chartIndexPath, GAP_BRANDS, gapStyleId, parseGapChart, parseGapPage, parseGapPid, withGapChart, type GapBrand } from './gapinc';
import { BRAND_NAMES, canonicalHost, JSONLD_STORES, SHOPIFY_STORES } from './hosts';
import { jsonLdId, parseJsonLdPage, type JsonLdStore } from './jsonld';
import { parseShopifyProduct, type ShopifyProduct, type ShopifyStore } from './shopify';
import { brandToCatalogItem } from './toCatalogItem';
import type { CatalogItem } from '../uniqlo';

export { BRAND_NAMES, isBrandHost, linkColorCode, productUrlForId } from './hosts';

const PAGE_TIMEOUT_MS = 9000;
const SMALL_TIMEOUT_MS = 5000;
const MAX_CACHED = 500;

export interface ImportError {
  error: string;
  code: 'bad_input' | 'not_found' | 'unsupported' | 'blocked' | 'internal';
}
export type ImportResult = { ok: true; item: CatalogItem } | { ok: false; status: number; body: ImportError };

type BrandRef =
  | { kind: 'gap'; brand: GapBrand; pid: string; id: string; cacheKey: string }
  | { kind: 'shopify'; store: ShopifyStore; handle: string; id: string; cacheKey: string }
  | { kind: 'jsonld'; store: JsonLdStore; id: string; url: string; cacheKey: string };

function parseUrl(input: string): URL | null {
  const text = input.trim();
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

export function brandRef(input: string): BrandRef | null {
  const url = parseUrl(input);
  if (!url) return null;
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = canonicalHost(url);
  const gap = GAP_BRANDS[host];
  if (gap) {
    const pid = parseGapPid(url);
    return pid ? { kind: 'gap', brand: gap, pid, id: `${gap.key}:${gapStyleId(pid)}`, cacheKey: `${gap.key}:${pid}` } : null;
  }
  const store = SHOPIFY_STORES[host];
  if (store) {
    const handle = url.pathname.match(/\/products\/([a-z0-9][a-z0-9-]{0,200})(?:\/|\.js|$)/i)?.[1]?.toLowerCase();
    return handle ? { kind: 'shopify', store, handle, id: `${store.key}:${handle}`, cacheKey: `${store.key}:${handle}` } : null;
  }
  const site = JSONLD_STORES[host];
  if (site) {
    const id = jsonLdId(site, url.pathname);
    return id ? { kind: 'jsonld', store: site, id, url: `${site.origin}${url.pathname.replace(/\/+$/, '')}`, cacheKey: id } : null;
  }
  return null;
}

const MAX_PAGE_BYTES = 8_000_000;
const MAX_JSON_BYTES = 2_000_000;
const MAX_SWATCH_BYTES = 500_000;
const MAX_HOPS = 4;

async function get(url: string, timeoutMs: number, accept?: string): Promise<Response> {
  const signal = AbortSignal.timeout(timeoutMs);
  const host = new URL(url).host;
  let cookie = '';
  let at = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const res = await fetch(at, { signal, redirect: 'manual', headers: { ...(accept ? { Accept: accept } : {}), ...(cookie ? { Cookie: cookie } : {}) } });
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return res;
    void res.body?.cancel().catch(() => undefined);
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

const getPage = (url: string, timeoutMs: number) => get(url, timeoutMs, 'text/html');

async function readBytes(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get('content-length') ?? 0) > maxBytes) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

async function readText(res: Response, maxBytes: number): Promise<string | null> {
  const bytes = await readBytes(res, maxBytes);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

async function readJson(res: Response, maxBytes: number): Promise<unknown> {
  const text = await readText(res, maxBytes);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function swatchHex(url: string): Promise<string | null> {
  try {
    const res = await get(url, SMALL_TIMEOUT_MS);
    if (!res.ok) return null;
    const bytes = await readBytes(res, MAX_SWATCH_BYTES);
    return bytes ? chipHex(bytes) : null;
  } catch {
    return null;
  }
}

const items = new Map<string, CatalogItem>();
const chartIndexes = new Map<string, Promise<unknown>>();
const chartFiles = new Map<string, Promise<unknown>>();

function cachedJson(cache: Map<string, Promise<unknown>>, url: string): Promise<unknown> {
  let hit = cache.get(url);
  if (!hit) {
    hit = get(url, SMALL_TIMEOUT_MS)
      .then((r) => (r.ok ? readJson(r, MAX_JSON_BYTES) : null))
      .catch(() => null);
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
  const html = await readText(res, MAX_PAGE_BYTES);
  if (html === null) return blocked(ref.brand.brand);
  const page = parseGapPage(html, ref.brand, ref.pid);
  if (!page) return { ok: false, status: 404, body: { error: `That ${ref.brand.brand} page has no product FitRoom can read.`, code: 'not_found' } };
  const chart = await gapChart(ref.brand, page.chartId, page.product.sizes);
  const product = withGapChart(page, chart);
  const hexes = new Map(
    await Promise.all(product.colors.map(async (c) => [c.code, c.swatch ? await swatchHex(c.swatch) : null] as const)),
  );
  const mapped = brandToCatalogItem(product, (code) => hexes.get(code) ?? null);
  return 'error' in mapped ? { ok: false, status: 422, body: { error: mapped.error, code: 'unsupported' } } : { ok: true, item: mapped.item };
}

async function importShopify(ref: Extract<BrandRef, { kind: 'shopify' }>): Promise<ImportResult> {
  const res = await get(`${ref.store.origin}/products/${ref.handle}.js`, PAGE_TIMEOUT_MS);
  if (res.status === 404) return { ok: false, status: 404, body: { error: `No ${ref.store.brand} product "${ref.handle}".`, code: 'not_found' } };
  if (!res.ok) return blocked(ref.store.brand);
  const data = await readJson(res, MAX_JSON_BYTES);
  if (data === null || typeof data !== 'object') return blocked(ref.store.brand);
  const product = parseShopifyProduct(data as ShopifyProduct, ref.store);
  if (!product) return { ok: false, status: 404, body: { error: `That ${ref.store.brand} product has nothing FitRoom can read.`, code: 'not_found' } };
  const mapped = brandToCatalogItem(product);
  return 'error' in mapped ? { ok: false, status: 422, body: { error: mapped.error, code: 'unsupported' } } : { ok: true, item: mapped.item };
}

async function importJsonLd(ref: Extract<BrandRef, { kind: 'jsonld' }>): Promise<ImportResult> {
  const brand = ref.store.brand;
  const res = await getPage(ref.url, PAGE_TIMEOUT_MS);
  if (res.status === 404 || res.status === 410) return { ok: false, status: 404, body: { error: `No ${brand} product at that link.`, code: 'not_found' } };
  if (!res.ok) return blocked(brand);
  const html = await readText(res, MAX_PAGE_BYTES);
  if (html === null) return blocked(brand);
  const product = parseJsonLdPage(html, ref.store, ref.id, ref.url);
  if (!product) return { ok: false, status: 404, body: { error: `That ${brand} page has no product FitRoom can read.`, code: 'not_found' } };
  const mapped = brandToCatalogItem(product);
  return 'error' in mapped ? { ok: false, status: 422, body: { error: mapped.error, code: 'unsupported' } } : { ok: true, item: mapped.item };
}

const brandOf = (ref: BrandRef) => (ref.kind === 'gap' ? ref.brand.brand : ref.store.brand);

export async function importProduct(input: string): Promise<ImportResult> {
  const ref = brandRef(input);
  if (!ref) {
    return {
      ok: false,
      status: 400,
      body: { error: `Paste a product page link from ${BRAND_NAMES.join(', ')}.`, code: 'bad_input' },
    };
  }
  const cached = items.get(ref.cacheKey);
  if (cached) return { ok: true, item: cached };
  try {
    const result = ref.kind === 'gap' ? await importGap(ref) : ref.kind === 'shopify' ? await importShopify(ref) : await importJsonLd(ref);
    if (result.ok) {
      if (items.size >= MAX_CACHED) items.clear();
      items.set(ref.cacheKey, result.item);
    }
    return result;
  } catch (err: unknown) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return blocked(brandOf(ref));
    console.error('[brands] import failed', ref.id, err instanceof Error ? err.stack ?? err.message : err);
    return { ok: false, status: 500, body: { error: 'Something went wrong loading that product. Try again.', code: 'internal' } };
  }
}
