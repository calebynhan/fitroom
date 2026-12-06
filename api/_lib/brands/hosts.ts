// The brands FitRoom reads product links from, and the product page an item id stands for. No I/O: the web app
// imports this too (share links name items by id).
import { GAP_BRANDS } from './gapinc';
import type { ShopifyStore } from './shopify';

export const SHOPIFY_STORES: Record<string, ShopifyStore> = {
  'us.brandymelville.com': { key: 'brandy', brand: 'Brandy Melville', origin: 'https://us.brandymelville.com', gender: 'women' },
};

/** Hosts people paste that mean one of the above. */
export const HOST_ALIASES: Record<string, string> = {
  'gap.com': 'www.gap.com',
  'brandymelville.com': 'us.brandymelville.com',
  'www.brandymelville.com': 'us.brandymelville.com',
  'www.bananarepublic.com': 'bananarepublic.gap.com',
  'bananarepublic.com': 'bananarepublic.gap.com',
};

/** The brands a link can come from, for messages. */
export const BRAND_NAMES = ['UNIQLO', ...Object.values(GAP_BRANDS).map((b) => b.brand), ...Object.values(SHOPIFY_STORES).map((s) => s.brand)];

/** The product page for an id this module made ("br:811426", "brandy:imogen-top"), for share links. */
export function productUrlForId(id: string): string | null {
  const [key, rest] = id.split(':');
  if (!rest) return null;
  const gap = Object.values(GAP_BRANDS).find((b) => b.key === key);
  if (gap && /^\d{6,13}$/.test(rest)) return `${gap.origin}/browse/product.do?pid=${rest}`;
  const store = Object.values(SHOPIFY_STORES).find((s) => s.key === key);
  if (store && /^[a-z0-9-]+$/.test(rest)) return `${store.origin}/products/${rest}`;
  return null;
}

/** True when the text is a link on a brand host FitRoom reads (even if it isn't a product page). */
export function isBrandHost(input: string): boolean {
  const text = input.trim();
  let host: string;
  try {
    host = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  const canonical = HOST_ALIASES[host] ?? host;
  return !!(GAP_BRANDS[canonical] || SHOPIFY_STORES[canonical]);
}
