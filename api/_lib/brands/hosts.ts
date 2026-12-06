import { GAP_BRANDS } from './gapinc';
import { jsonLdPath, type JsonLdStore } from './jsonld';
import type { ShopifyStore } from './shopify';

export const SHOPIFY_STORES: Record<string, ShopifyStore> = {
  'us.brandymelville.com': { key: 'brandy', brand: 'Brandy Melville', origin: 'https://us.brandymelville.com', gender: 'women' },
};

export const JSONLD_STORES: Record<string, JsonLdStore> = {
  'www.quince.com': {
    key: 'quince',
    brand: 'Quince',
    origin: 'https://www.quince.com',
    path: /^\/(men|women)\/[a-z0-9-]{1,160}$/,
    images: ['images.quince.com'],
    colorParam: 'color',
  },
  'www.nike.com': {
    key: 'nike',
    brand: 'Nike',
    origin: 'https://www.nike.com',
    path: /^\/t\/[A-Za-z0-9-]{1,160}(\/[A-Z0-9]{5,8}-[0-9]{3})?$/,
    images: ['static.nike.com'],
  },
};

export const HOST_ALIASES: Record<string, string> = {
  'gap.com': 'www.gap.com',
  'brandymelville.com': 'us.brandymelville.com',
  'www.brandymelville.com': 'us.brandymelville.com',
  'www.bananarepublic.com': 'bananarepublic.gap.com',
  'bananarepublic.com': 'bananarepublic.gap.com',
  'quince.com': 'www.quince.com',
  'nike.com': 'www.nike.com',
};

export const BRAND_NAMES = [
  'UNIQLO',
  ...Object.values(GAP_BRANDS).map((b) => b.brand),
  ...Object.values(SHOPIFY_STORES).map((s) => s.brand),
  ...Object.values(JSONLD_STORES).map((s) => s.brand),
];

export const BRAND_IMAGE_ORIGINS = [
  ...Object.values(GAP_BRANDS).map((b) => b.origin),
  'https://cdn.shopify.com',
  ...Object.values(SHOPIFY_STORES).map((s) => s.origin),
  ...Object.values(JSONLD_STORES).flatMap((s) => s.images.map((h) => `https://${h}`)),
];

const GAP_PHOTO_ORIGINS = new Set(Object.values(GAP_BRANDS).map((b) => b.origin));

export function sizedPhoto(url: string, width: number): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== 'https:' || !Number.isInteger(width) || width <= 0) return url;
  if (GAP_PHOTO_ORIGINS.has(parsed.origin) && parsed.pathname.startsWith('/webcontent/') && !parsed.search && !parsed.hash) return `${url}?imwidth=${width}`;
  if (parsed.host === 'cdn.shopify.com' && parsed.pathname.startsWith('/s/files/')) {
    parsed.searchParams.set('width', String(width));
    return parsed.href;
  }
  return url;
}

export function productUrlForId(id: string): string | null {
  const at = id.indexOf(':');
  if (at < 0) return null;
  const key = id.slice(0, at);
  const rest = id.slice(at + 1);
  if (!rest) return null;
  const gap = Object.values(GAP_BRANDS).find((b) => b.key === key);
  if (gap && /^\d{6,13}$/.test(rest)) return `${gap.origin}/browse/product.do?pid=${rest}`;
  const store = Object.values(SHOPIFY_STORES).find((s) => s.key === key);
  if (store && /^[a-z0-9-]+$/.test(rest)) return `${store.origin}/products/${rest}`;
  const site = Object.values(JSONLD_STORES).find((s) => s.key === key);
  const path = site ? jsonLdPath(site, rest) : null;
  if (site && path) return `${site.origin}${path}`;
  return null;
}

export function brandColorUrl(id: string, url: string, code: string): string {
  const at = id.indexOf(':');
  const key = id.slice(0, at);
  const gap = Object.values(GAP_BRANDS).find((b) => b.key === key);
  if (gap && /^\d{9,13}$/.test(code)) return `${gap.origin}/browse/product.do?pid=${code}`;
  const site = Object.values(JSONLD_STORES).find((s) => s.key === key);
  if (site?.colorParam && /^[a-z0-9-]{1,40}$/.test(code) && code !== 'default') return `${url}?${site.colorParam}=${code}`;
  return url;
}

function parsedUrl(input: string): URL | null {
  const text = input.trim();
  try {
    return new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
}

export function canonicalHost(url: URL): string {
  const host = url.hostname.toLowerCase();
  return HOST_ALIASES[host] ?? host;
}

export function isBrandHost(input: string): boolean {
  const url = parsedUrl(input);
  if (!url) return false;
  const canonical = canonicalHost(url);
  return !!(GAP_BRANDS[canonical] || SHOPIFY_STORES[canonical] || JSONLD_STORES[canonical]);
}

export function linkColorCode(input: string): string | undefined {
  const url = parsedUrl(input);
  if (!url) return undefined;
  const host = canonicalHost(url);
  if (/(^|\.)uniqlo\.com$/.test(host)) return url.searchParams.get('colorDisplayCode')?.match(/^\d{2}$/)?.[0];
  if (GAP_BRANDS[host]) return url.searchParams.get('pid')?.match(/^\d{9,13}$/)?.[0];
  const site = JSONLD_STORES[host];
  const value = site?.colorParam ? url.searchParams.get(site.colorParam) : null;
  return value && /^[a-z0-9-]{1,40}$/.test(value) ? value : undefined;
}
