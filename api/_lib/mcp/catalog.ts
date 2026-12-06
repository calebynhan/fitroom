import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brandColorUrl } from '../brands/hosts';
import { BRAND_NAMES, importProduct, isBrandHost, linkColorCode, productUrlForId } from '../brands/importProduct';
import { brandName, colorLabel, findColor, isOnePiece, parseBrandIndex, parseCatalog, productImage, SHAPES, type BrandCatalogEntry, type Shape } from '../fit/catalogItem';
import { getProduct } from '../productLookup';
import { parseProductId, unsupportedGarmentText, type CatalogColor, type CatalogItem } from '../uniqlo';

let items: CatalogItem[] | null = null;

const PUBLIC_DIRS = ['web/public', 'public'];

function readPublic(rel: string): { dir: string; data: unknown } | null {
  for (const dir of PUBLIC_DIRS) {
    try {
      return { dir, data: JSON.parse(readFileSync(join(process.cwd(), dir, rel), 'utf8')) };
    } catch {
    }
  }
  return null;
}

export function catalogItems(): CatalogItem[] {
  if (items) return items;
  const found = readPublic('catalog.json');
  if (!found) console.error('[mcp] catalog.json not found from', process.cwd());
  items = found ? parseCatalog(found.data) : [];
  return items;
}

export function setCatalogForTest(list: CatalogItem[] | null): void {
  items = list;
}

export interface Catalogue {
  brand: string;
  items: CatalogItem[];
}

let index: { dir: string; brands: BrandCatalogEntry[] } | null = null;
let brandCatalogues: Catalogue[] | null = null;

function brandEntries(): { dir: string; brands: BrandCatalogEntry[] } {
  if (index) return index;
  const found = readPublic('catalogs/index.json');
  if (!found) console.error('[mcp] catalogs/index.json not found from', process.cwd());
  index = { dir: found?.dir ?? PUBLIC_DIRS[0], brands: found ? parseBrandIndex(found.data).filter((b) => b.file !== '/catalog.json') : [] };
  return index;
}

export function catalogueBrands(): string[] {
  return brandCatalogues ? ['UNIQLO', ...brandCatalogues.map((c) => c.brand)] : ['UNIQLO', ...brandEntries().brands.map((b) => b.brand)];
}

export function catalogues(): Catalogue[] {
  if (!brandCatalogues) {
    const { dir, brands } = brandEntries();
    brandCatalogues = brands.flatMap((b) => {
      try {
        const list = parseCatalog(JSON.parse(readFileSync(join(process.cwd(), dir, b.file), 'utf8')));
        if (list.length) return [{ brand: b.brand, items: list }];
      } catch {
      }
      console.error('[mcp] brand catalogue missing or empty:', b.file);
      return [];
    });
  }
  return [{ brand: 'UNIQLO', items: catalogItems() }, ...brandCatalogues];
}

export function setCataloguesForTest(lists: Catalogue[] | null): void {
  brandCatalogues = lists;
}

const STOP = new Set(['the', 'a', 'an', 'uniqlo', 'mens', 'men', 'for', 'in', 'and', 'with', 'of']);
const SYNONYMS: Record<string, string> = {
  tshirt: 'tee',
  trouser: 'pant',
  jumper: 'sweater',
  pullover: 'sweater',
  dresse: 'dress',
  cami: 'tank',
  camisole: 'tank',
  blouse: 'shirt',
  skort: 'skirt',
};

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

export function browseNotCovered(text: string): string | null {
  if (KIDS.test(text)) {
    return `${COVERAGE}; kids' sizing isn't covered. Don't guess a size: the size guide on the product page has the chart.`;
  }
  if (unsupportedGarmentText(text) || NOT_COVERED_EXTRA.test(text)) {
    return `${COVERAGE}. It can't size that item yet, so don't guess a size: the size guide on the product page has the chart.`;
  }
  return null;
}

export function notCoveredMessage(text: string): string | null {
  const uncovered = browseNotCovered(text);
  if (uncovered) return uncovered;
  if (WOMENS.test(text)) {
    return `FitRoom's catalog by name is UNIQLO men's tees, sweaters and pants. For a women's piece, ${LINK_HINT} or pick one with find_clothes: FitRoom sizes it, with women's sizing (sizing: "women") if that's how the shopper wants to be sized; don't guess a size.`;
  }
  if (BY_LINK.test(text)) {
    return `FitRoom's catalog by name is UNIQLO men's tees, sweaters and pants. To size that piece, ${LINK_HINT} or pick one with find_clothes: FitRoom sizes it from the brand's own chart; don't guess a size.`;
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
      : `"${text}" isn't in FitRoom's catalog by name. To size it, ${LINK_HINT}, or find it with find_clothes (${brandList(catalogueBrands())}) and pass its ID. ${COVERAGE}; don't guess a size for anything else.`,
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

export type Kind = Shape | 'top' | 'bottom';
export const KINDS: Kind[] = [...SHAPES, 'top', 'bottom'];
export type Gender = 'men' | 'women';

export function itemGender(item: CatalogItem): Gender | 'unisex' {
  return item.gender ?? 'men';
}

export interface SearchQuery {
  query?: string;
  kind?: Kind;
  color?: string;
  maxPrice?: number;
  limit?: number;
  brand?: string;
  gender?: Gender;
}

export interface SearchResult {
  hits: { item: CatalogItem; colorCode: string }[];
  brand: string | null;
  gender: Gender | null;
  noCatalogue?: string;
}

export const SEARCH_MAX = 12;

const BRAND_ALIASES: Record<string, string[]> = { 'Brandy Melville': ['brandy'] };
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
const knownBrands = () => [...new Set([...catalogueBrands(), ...BRAND_NAMES])];

function brandPattern(brand: string): RegExp {
  const forms = [brand, ...(BRAND_ALIASES[brand] ?? [])].map((f) =>
    f
      .toLowerCase()
      .split(/\s+/)
      .map((w) => w.replace(/[^a-z0-9]/g, ''))
      .join('\\s*'),
  );
  return new RegExp(`\\b(${forms.join('|')})\\b`, 'gi');
}

function brandMentioned(text: string): string | null {
  return knownBrands().find((b) => brandPattern(b).test(text)) ?? null;
}

function brandNamed(text: string): string | null {
  const wanted = squash(text);
  if (!wanted) return null;
  return knownBrands().find((b) => [b, ...(BRAND_ALIASES[b] ?? [])].some((f) => squash(f) === wanted)) ?? brandMentioned(text);
}

const WOMEN_WORDS = /\b(women|woman|ladies|lady)(['’]?s)?\b|\bwomens\b/gi;
const MEN_WORDS = /\b(men|man)(['’]?s)?\b|\bmens\b/gi;

function kindMatches(item: CatalogItem, kind: Kind | undefined): boolean {
  if (!kind) return true;
  if (kind === 'top') return item.slot === 'top' && !isOnePiece(item);
  if (kind === 'bottom') return item.slot === 'bottom';
  return item.shape === kind;
}

export function noCatalogueMessage(brand: string): string {
  const browsed = brandList(catalogueBrands());
  if (BRAND_NAMES.includes(brand)) {
    return `FitRoom has no ${brand} catalogue to browse: it lists ${browsed}. To size a ${brand} piece, paste its product link into recommend_size (it says when the page has no size chart FitRoom can read); don't guess a size.`;
  }
  return `FitRoom has no ${brand} catalogue and doesn't read ${brand}'s product pages. It lists ${browsed}. ${COVERAGE}; don't guess a size for anything else.`;
}

export function searchCatalog(q: SearchQuery): SearchResult {
  let text = (q.query ?? '').slice(0, 500);
  const asked = q.brand?.trim().slice(0, 60);
  const brand = asked ? brandNamed(asked) : brandMentioned(text);
  for (const b of knownBrands()) text = text.replace(brandPattern(b), ' ');
  const women = text.search(WOMEN_WORDS) >= 0;
  text = text.replace(WOMEN_WORDS, ' ');
  const men = text.search(MEN_WORDS) >= 0;
  text = text.replace(MEN_WORDS, ' ');
  const gender: Gender | null = q.gender ?? (women && !men ? 'women' : men && !women ? 'men' : null);
  if (asked && !brand) return { hits: [], brand: null, gender, noCatalogue: asked.replace(/[^\p{L}\p{N} &'.-]/gu, '').trim() || 'that brand' };
  if (brand && !catalogueBrands().includes(brand)) return { hits: [], brand, gender, noCatalogue: brand };

  const wanted = words(text);
  const colorWanted = q.color?.trim().toLowerCase();
  const limit = Math.min(SEARCH_MAX, Math.max(1, Math.round(q.limit ?? 8)));
  const results: { item: CatalogItem; colorCode: string; score: number; brandIndex: number; group: string; order: number; rank: number }[] = [];
  let order = 0;
  catalogues().forEach((catalogue, brandIndex) => {
    if (brand && catalogue.brand !== brand) return;
    for (const item of catalogue.items) {
      order += 1;
      const itsGender = itemGender(item);
      if (gender && itsGender !== gender && itsGender !== 'unisex') continue;
      if (!kindMatches(item, q.kind)) continue;
      if (typeof q.maxPrice === 'number' && (item.salePrice ?? item.price) > q.maxPrice) continue;
      let color = item.colors[0];
      if (colorWanted) {
        const match = item.colors.find((c) => c.name.toLowerCase().includes(colorWanted));
        if (!match) continue;
        color = match;
      }
      const haystack = new Set(words(`${item.name} ${item.shape} ${item.fabric.replace(/_/g, ' ')} ${item.fit} ${item.slot}`));
      const colorWords = new Set(item.colors.flatMap((c) => words(c.name)));
      const shapeWords = words(item.shape);
      let score = 0;
      for (const w of wanted) {
        if (haystack.has(w)) score += shapeWords.includes(w) ? 1.5 : 1;
        else if (colorWords.has(w)) {
          score += 0.5;
          if (!colorWanted) color = item.colors.find((c) => words(c.name).includes(w)) ?? color;
        }
      }
      if (wanted.length && score === 0) continue;
      results.push({ item, colorCode: color.code, score, brandIndex, group: `${brandIndex}|${itsGender}`, order, rank: 0 });
    }
  });
  results.sort((a, b) => b.score - a.score || a.order - b.order);
  const seen = new Map<string, number>();
  for (const r of results) {
    const key = `${r.score}|${r.group}`;
    r.rank = seen.get(key) ?? 0;
    seen.set(key, r.rank + 1);
  }
  const hits = results
    .sort((a, b) => b.score - a.score || a.rank - b.rank || a.brandIndex - b.brandIndex || a.order - b.order)
    .slice(0, limit)
    .map(({ item, colorCode }) => ({ item, colorCode }));
  return { hits, brand, gender };
}
