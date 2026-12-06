import type { GapBrand } from './gapinc';
import type { ShopifyProduct, ShopifyStore } from './shopify';

export const GAP_SEARCH_ORIGIN = 'https://api.gap.com';
export const GAP_SEARCH_PAGE_SIZE = 200;
export const SHOPIFY_PAGE_LIMIT = 250;

export function gapSearchUrl(brand: GapBrand, cid: string, page: number, pageSize = GAP_SEARCH_PAGE_SIZE): string {
  const query = new URLSearchParams({
    brand: brand.chartCode,
    market: 'us',
    cid,
    locale: 'en_US',
    pageSize: String(pageSize),
    pageNumber: String(page),
  });
  return `${GAP_SEARCH_ORIGIN}/commerce/search/products/v2/cc?${query}`;
}

export const shopifyListingUrl = (store: ShopifyStore, page: number) => `${store.origin}/products.json?limit=${SHOPIFY_PAGE_LIMIT}&page=${page}`;

const NAMED: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', rsquo: '’', lsquo: '‘', trade: '™', reg: '®' };

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,7});?/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => NAMED[name.toLowerCase()] ?? whole)
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ListedStyle {
  styleId: string;
  name: string;
  productType: string;
  reviewCount: number;
  rank: number;
}

export interface GapSearchPage {
  styles: ListedStyle[];
  pages: number;
  category: string | null;
}

interface GapSearchProduct {
  styleId?: unknown;
  styleName?: unknown;
  webProductType?: unknown;
  reviewCount?: unknown;
  styleColors?: unknown;
}

const THIRD_PARTY = /\bdropship\b/i;

export function parseGapSearch(data: unknown, rankStart = 0): GapSearchPage | null {
  const body = data as { products?: unknown; pagination?: { pageNumberTotal?: unknown }; categories?: { categoryName?: unknown }[] } | null;
  if (!body || !Array.isArray(body.products)) return null;
  const styles: ListedStyle[] = [];
  for (const raw of body.products as GapSearchProduct[]) {
    const styleId = typeof raw?.styleId === 'string' && /^\d{6,10}$/.test(raw.styleId) ? raw.styleId : null;
    const name = typeof raw?.styleName === 'string' ? decodeEntities(raw.styleName) : '';
    const productType = typeof raw?.webProductType === 'string' ? raw.webProductType.trim() : '';
    if (!styleId || !name || THIRD_PARTY.test(productType) || !Array.isArray(raw.styleColors) || raw.styleColors.length === 0) continue;
    const reviewCount = typeof raw.reviewCount === 'number' && Number.isFinite(raw.reviewCount) ? raw.reviewCount : 0;
    styles.push({ styleId, name, productType, reviewCount, rank: rankStart + styles.length });
  }
  const pages = Number(body.pagination?.pageNumberTotal ?? 0);
  const category = typeof body.categories?.[0]?.categoryName === 'string' ? body.categories[0].categoryName : null;
  return { styles, pages: Number.isFinite(pages) ? pages : 0, category };
}

interface ShopifyListingVariant {
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  available?: boolean;
  price?: string | number | null;
  compare_at_price?: string | number | null;
  featured_image?: { src?: string } | null;
}

interface ShopifyListingProduct {
  id?: number;
  title?: string;
  handle?: string;
  body_html?: string | null;
  vendor?: string;
  product_type?: string;
  tags?: string[] | string;
  options?: { name?: string; values?: string[] }[];
  variants?: ShopifyListingVariant[];
  images?: { src?: string }[];
}

const cents = (value: string | number | null | undefined): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

export function fromShopifyListing(p: ShopifyListingProduct): ShopifyProduct {
  const variants = Array.isArray(p.variants) ? p.variants : [];
  const prices = variants.map((v) => cents(v.price)).filter((n): n is number => n !== null);
  const compares = variants.map((v) => cents(v.compare_at_price)).filter((n): n is number => n !== null);
  const images = (Array.isArray(p.images) ? p.images : []).map((i) => i?.src).filter((s): s is string => typeof s === 'string');
  return {
    id: p.id,
    title: p.title,
    handle: p.handle,
    description: p.body_html ?? '',
    vendor: p.vendor,
    type: p.product_type,
    tags: Array.isArray(p.tags) ? p.tags : typeof p.tags === 'string' ? p.tags.split(/\s*,\s*/).filter(Boolean) : [],
    price: prices.length ? Math.min(...prices) : undefined,
    compare_at_price: compares.length ? Math.min(...compares) : null,
    options: (Array.isArray(p.options) ? p.options : []).map((o) => ({ name: o?.name, values: o?.values })),
    variants: variants.map((v) => ({
      option1: v.option1 ?? null,
      option2: v.option2 ?? null,
      option3: v.option3 ?? null,
      available: v.available,
      price: cents(v.price) ?? undefined,
      compare_at_price: cents(v.compare_at_price),
      featured_image: v.featured_image?.src ? { src: v.featured_image.src } : null,
    })),
    images,
    featured_image: images[0] ?? null,
  };
}

export function parseShopifyListing(data: unknown): ShopifyProduct[] | null {
  const products = (data as { products?: unknown } | null)?.products;
  return Array.isArray(products) ? (products as ShopifyListingProduct[]).filter((p) => p && typeof p === 'object').map(fromShopifyListing) : null;
}

export const isAvailable = (p: ShopifyProduct) => (p.variants ?? []).some((v) => v.available !== false);
