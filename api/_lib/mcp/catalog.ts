import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandColorUrl } from '../brands/hosts';
import { BRAND_NAMES, importProduct, isBrandHost, linkColorCode, productUrlForId } from '../brands/importProduct';
import { brandName, colorLabel, findColor, parseCatalog, productImage } from '../fit/catalogItem';
import { getProduct } from '../productLookup';
import { parseProductId, unsupportedGarmentText, type CatalogColor, type CatalogItem } from '../uniqlo';

let items: CatalogItem[] | null = null;

const CATALOG_PATHS = ['web/public/catalog.json', 'public/catalog.json'];

export function catalogItems(): CatalogItem[] {
  if (items) return items;
  for (const rel of CATALOG_PATHS) {
    try {
      items = parseCatalog(JSON.parse(readFileSync(join(process.cwd(), rel), 'utf8')));
      return items;
    } catch {
    }
  }
  console.error('[mcp] catalog.json not found from', process.cwd());
  items = [];
  return items;
}

export function setCatalogForTest(list: CatalogItem[] | null): void {
  items = list;
}

const STOP = new Set(['the', 'a', 'an', 'uniqlo', 'mens', 'men', 'for', 'in', 'and', 'with', 'of']);
const SYNONYMS: Record<string, string> = { tshirt: 'tee', trouser: 'pant', jumper: 'sweater', pullover: 'sweater' };

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/\bt[\s-]?shirts?\b/g, 'tee')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => w.replace(/(?<!s)s$/, ''))
    .map((w) => SYNONYMS[w] ?? w);
}

export type Resolved = { ok: true; item: CatalogItem } | { ok: false; message: string; notCovered?: boolean };

const OTHER_BRANDS = BRAND_NAMES.filter((b) => b !== 'UNIQLO');
const brandList = (names: string[]) => `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export const COVERAGE =
  "FitRoom sizes men's and women's T-shirts, tanks, sweaters, sweatshirts, shirts, dresses, pants (jeans, chinos, trousers), " +
  `shorts and skirts from a product link (UNIQLO, ${brandList(OTHER_BRANDS)}), and UNIQLO men's tees, sweaters and pants by name`;
const LINK_HINT = `paste the product link (UNIQLO, ${brandList(OTHER_BRANDS)})`;
const NOT_COVERED_EXTRA = /\bpuffers?\b|\bouterwear\b|(?<!button[- ]?)\bdown\b|\bswim\w*|\bunderwear\b|\bhats?\b|\bcaps?\b|\bshoes?\b|\bsneakers?\b|\bbags?\b|\bbras?\b|\bscarf|\bscarves\b|\bgloves?\b|\bbelts?\b/i;
const BY_LINK =
  /\b(button[- ]?(up|down)s?|oxfords?|overshirts?|flannels?|dress shirts?|linen shirts?|denim shirts?|blouses?|polos?|shorts|jorts|bermudas?|skirts?|skorts?|gowns?|tanks?|sleeveless|camis?(soles?)?)\b|\bdress(es)?\b(?! ?(pants|trousers|shoes))/i;
const KIDS = /\bgirls?\b|\bkids?\b|\bboys?\b|\bbab(y|ies)\b|\btoddlers?\b/i;
const WOMENS = /\bwomen'?s?\b|\bwomens\b|\bladies\b/i;

export function notCoveredMessage(text: string): string | null {
  if (KIDS.test(text)) {
    return `${COVERAGE}; kids' sizing isn't covered. Don't guess a size: the size guide on the product page has the chart.`;
  }
  if (unsupportedGarmentText(text) || NOT_COVERED_EXTRA.test(text)) {
    return `${COVERAGE}. It can't size that item yet, so don't guess a size: the size guide on the product page has the chart.`;
  }
  if (WOMENS.test(text)) {
    return `FitRoom's catalog by name is UNIQLO men's tees, sweaters and pants. For a women's piece, ${LINK_HINT}: FitRoom sizes it, with women's sizing (sizing: "women") if that's how the shopper wants to be sized; don't guess a size.`;
  }
  if (BY_LINK.test(text)) {
    return `FitRoom's catalog by name is UNIQLO men's tees, sweaters and pants. To size that piece, ${LINK_HINT}: FitRoom sizes it from the brand's own chart; don't guess a size.`;
  }
  return null;
}

function importFailure(res: Extract<Awaited<ReturnType<typeof importProduct>>, { ok: false }>): Resolved {
  if (res.body.code === 'unsupported') return { ok: false, message: `${res.body.error} ${COVERAGE}; don't guess a size.`, notCovered: true };
  return { ok: false, message: res.body.error };
}

export async function resolveProduct(query: string): Promise<Resolved> {
  const text = query.trim().slice(0, 500);
  if (!text) return { ok: false, message: 'Name a UNIQLO product, or paste a product link.' };
  const brandUrl = isBrandHost(text) ? text : /^[a-z]{2,8}:[A-Za-z0-9_-]{1,200}$/.test(text) ? productUrlForId(text) : null;
  if (brandUrl) {
    const res = await importProduct(brandUrl);
    return res.ok ? { ok: true, item: res.item } : importFailure(res);
  }
  const id = parseProductId(text);
  if (id) {
    const known = catalogItems().find((i) => i.id === id);
    if (known) return { ok: true, item: known };
    const res = await getProduct(id);
    if (res.ok) return { ok: true, item: res.item };
    if (res.body.code === 'blocked') return { ok: false, message: `UNIQLO didn't answer for ${id}. Try again in a minute.` };
    if (res.body.code === 'unsupported') return { ok: false, message: `${res.body.error} ${COVERAGE}; don't guess a size.`, notCovered: true };
    return { ok: false, message: res.body.error };
  }
  const wanted = words(text);
  if (wanted.length === 0) return { ok: false, message: 'Name a UNIQLO product, or paste a product link.' };
  const key = (list: string[]) => [...new Set(list)].sort().join(' ');
  const exact = catalogItems().find((item) => key(words(item.name)) === key(wanted));
  if (exact) return { ok: true, item: exact };
  const notCovered = notCoveredMessage(text);
  if (notCovered) return { ok: false, message: notCovered, notCovered: true };
  const scored = catalogItems()
    .map((item) => {
      const have = new Set(words(item.name));
      const hits = wanted.filter((w) => have.has(w)).length;
      return { item, score: hits / wanted.length - 0.04 * Math.max(0, have.size - hits) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (best && best.score >= 0.6 && (!scored[1] || best.score - scored[1].score >= 0.05)) return { ok: true, item: best.item };
  const close = scored.slice(0, 3).map((s) => `${s.item.name} (${s.item.id})`);
  return {
    ok: false,
    message: close.length
      ? `Which one: ${close.join(', ')}? Pass its ID or link.`
      : `"${text}" isn't in FitRoom's catalog. To size it, ${LINK_HINT}, or search UNIQLO basics with find_clothes. ${COVERAGE}; don't guess a size for anything else.`,
  };
}

export function colorFromLink(text: string | undefined): string | undefined {
  return text ? linkColorCode(text) : undefined;
}

export function resolveColor(item: CatalogItem, query: string | undefined): { color: CatalogColor; matched: boolean } {
  const q = (query ?? '').trim().toLowerCase();
  if (q) {
    const byCode = item.colors.find((c) => c.code === q.padStart(2, '0'));
    if (byCode) return { color: byCode, matched: true };
    const byName = item.colors.find((c) => c.name.toLowerCase() === q) ?? item.colors.find((c) => c.name.toLowerCase().includes(q));
    if (byName) return { color: byName, matched: true };
  }
  return { color: item.colors[0], matched: q === '' };
}

export interface ProductCard {
  id: string;
  brand: string;
  name: string;
  price: number;
  salePrice: number | null;
  slot: CatalogItem['slot'];
  shape: CatalogItem['shape'];
  fit: CatalogItem['fit'];
  color: { code: string; name: string; hex: string };
  image: string | null;
  url: string;
  sizes: string[];
}

export function productUrl(item: CatalogItem, colorCode: string, env: Record<string, string | undefined> = process.env): string {
  if (item.brand) return brandColorUrl(item.id, item.url, colorCode);
  const page = `${item.url}?colorDisplayCode=${encodeURIComponent(colorCode)}`;
  const template = env.AFFILIATE_URL_TEMPLATE?.trim();
  return template && template.includes('{url}') ? template.replace('{url}', encodeURIComponent(page)) : page;
}

export function productCard(item: CatalogItem, colorCode: string): ProductCard {
  const color = findColor(item, colorCode);
  return {
    id: item.id,
    brand: brandName(item),
    name: item.name,
    price: item.price,
    salePrice: item.salePrice,
    slot: item.slot,
    shape: item.shape,
    fit: item.fit,
    color: { code: color.code, name: colorLabel(item, color.code), hex: color.hex },
    image: productImage(item, color.code) ?? null,
    url: productUrl(item, color.code),
    sizes: Array.isArray(item.sizes) ? item.sizes : [],
  };
}

export type Kind = 'tee' | 'sweater' | 'pants' | 'top' | 'bottom';

export interface SearchQuery {
  query?: string;
  kind?: Kind;
  color?: string;
  maxPrice?: number;
  limit?: number;
}

export const SEARCH_MAX = 12;

export function searchCatalog(q: SearchQuery): { item: CatalogItem; colorCode: string }[] {
  const wanted = words(q.query ?? '');
  const colorWanted = q.color?.trim().toLowerCase();
  const limit = Math.min(SEARCH_MAX, Math.max(1, Math.round(q.limit ?? 8)));
  const results: { item: CatalogItem; colorCode: string; score: number; order: number }[] = [];
  catalogItems().forEach((item, order) => {
    if (q.kind === 'top' || q.kind === 'bottom' ? item.slot !== q.kind : q.kind && item.shape !== q.kind) return;
    if (typeof q.maxPrice === 'number' && (item.salePrice ?? item.price) > q.maxPrice) return;
    let color = item.colors[0];
    if (colorWanted) {
      const match = item.colors.find((c) => c.name.toLowerCase().includes(colorWanted));
      if (!match) return;
      color = match;
    }
    const haystack = new Set(words(`${item.name} ${item.shape} ${item.fabric.replace(/_/g, ' ')} ${item.fit} ${item.slot}`));
    const colorWords = new Set(item.colors.flatMap((c) => words(c.name)));
    let score = 0;
    for (const w of wanted) {
      if (haystack.has(w)) score += 1;
      else if (colorWords.has(w)) {
        score += 0.5;
        if (!colorWanted) color = item.colors.find((c) => words(c.name).includes(w)) ?? color;
      }
    }
    if (wanted.length && score === 0) return;
    results.push({ item, colorCode: color.code, score, order });
  });
  return results
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ item, colorCode }) => ({ item, colorCode }));
}
