import { GAP_BRANDS } from '../../api/_lib/brands/gapinc.ts';
import { SHOPIFY_STORES } from '../../api/_lib/brands/hosts.ts';
import type { ImportResult } from '../../api/_lib/brands/importProduct.ts';
import { gapSearchUrl, isAvailable, parseGapSearch, parseShopifyListing, shopifyListingUrl, type ListedStyle } from '../../api/_lib/brands/listing.ts';
import { parseShopifyProduct, type ShopifyProduct } from '../../api/_lib/brands/shopify.ts';
import { brandToCatalogItem } from '../../api/_lib/brands/toCatalogItem.ts';
import type { CatalogItem, Shape } from '../../api/_lib/uniqlo.ts';
import {
  bucketItems,
  bucketKey,
  gendersOf,
  listedShape,
  makeBuckets,
  placeItem,
  validateBrandItem,
  type BrandPlan,
  type CatalogGender,
} from './brands.ts';
import { mapLimit } from './select.ts';

export type JsonResult = { ok: true; data: unknown } | { ok: false; status: number; reason: string };

export interface IngestIO {
  getJson(url: string): Promise<JsonResult>;
  importLink(url: string): Promise<ImportResult>;
  log(line: string): void;
}

export interface IngestOptions {
  perShape: number;
  concurrency: number;
  maxPages: number;
  triesPerItem: number;
}

export interface BrandRun {
  plan: BrandPlan;
  items: CatalogItem[];
  listed: number;
  tried: number;
  notes: string[];
  problems: string[];
  reachable: boolean;
}

interface Candidate extends ListedStyle {
  gender: CatalogGender;
  shape: Shape;
}

const MAX_SHOPIFY_PAGES = 20;

async function gapListing(plan: Extract<BrandPlan, { platform: 'gapinc' }>, io: IngestIO, opts: IngestOptions, run: BrandRun): Promise<Candidate[]> {
  const brand = GAP_BRANDS[plan.host];
  const byStyle = new Map<string, Candidate>();
  let rank = 0;
  let answered = 0;
  for (const source of plan.sources) {
    let pages = 1;
    for (let page = 0; page < Math.min(pages, opts.maxPages); page += 1) {
      const res = await io.getJson(gapSearchUrl(brand, source.cid, page));
      if (!res.ok) {
        run.problems.push(`${source.gender} ${source.label} (cid ${source.cid}) page ${page}: ${res.status} ${res.reason}`);
        break;
      }
      const parsed = parseGapSearch(res.data, rank);
      if (!parsed) {
        run.problems.push(`${source.gender} ${source.label} (cid ${source.cid}) page ${page}: not a product listing`);
        break;
      }
      answered += 1;
      pages = parsed.pages;
      rank += parsed.styles.length;
      if (page === 0 && parsed.styles.length === 0) run.notes.push(`${source.gender} ${source.label} (cid ${source.cid}) lists nothing`);
      for (const style of parsed.styles) {
        const shape = listedShape(style.name, style.productType);
        const known = byStyle.get(style.styleId);
        if (!shape || (known && known.reviewCount >= style.reviewCount)) continue;
        byStyle.set(style.styleId, { ...style, gender: source.gender, shape, rank: known?.rank ?? style.rank });
      }
    }
  }
  run.reachable = answered > 0;
  return [...byStyle.values()];
}

export async function ingestGap(plan: Extract<BrandPlan, { platform: 'gapinc' }>, io: IngestIO, opts: IngestOptions): Promise<BrandRun> {
  const run: BrandRun = { plan, items: [], listed: 0, tried: 0, notes: [], problems: [], reachable: false };
  const candidates = await gapListing(plan, io, opts, run);
  run.listed = candidates.length;
  const origin = GAP_BRANDS[plan.host].origin;
  const buckets = makeBuckets(gendersOf(plan));
  const seenIds = new Set<string>();
  const failures = new Map<string, number>();

  for (const bucket of buckets.values()) {
    const queue = candidates
      .filter((c) => c.gender === bucket.gender && c.shape === bucket.shape)
      .sort((a, b) => b.reviewCount - a.reviewCount || a.rank - b.rank);
    const budget = opts.perShape * opts.triesPerItem;
    let tried = 0;
    while (bucket.items.length < opts.perShape && queue.length > 0 && tried < budget) {
      const batch = queue.splice(0, Math.min(opts.concurrency, opts.perShape - bucket.items.length));
      tried += batch.length;
      const results = await mapLimit(batch, opts.concurrency, (c) => io.importLink(`${origin}/browse/product.do?pid=${c.styleId}`));
      batch.forEach((candidate, i) => {
        const res = results[i];
        if (!res.ok) {
          const reason = `${res.status} ${res.body.code}`;
          failures.set(reason, (failures.get(reason) ?? 0) + 1);
          if (res.body.code !== 'unsupported') run.problems.push(`${candidate.styleId} ${candidate.name}: ${res.status} ${res.body.error}`);
          return;
        }
        const item: CatalogItem = { ...res.item, gender: res.item.gender ?? candidate.gender };
        const problems = validateBrandItem(item, plan);
        if (problems.length > 0) {
          run.notes.push(`skipped ${item.id} ${item.name}: ${problems.join('; ')}`);
          return;
        }
        const placed = placeItem(buckets, item, opts.perShape, seenIds);
        if (placed === 'no bucket') run.notes.push(`skipped ${item.id} ${item.name}: ${item.gender} ${item.shape} is not in this catalogue`);
      });
    }
    run.tried += tried;
  }
  for (const [reason, n] of failures) run.notes.push(`${n} product page(s) failed with ${reason}`);
  run.items = bucketItems(buckets);
  return run;
}

export async function ingestShopify(plan: Extract<BrandPlan, { platform: 'shopify' }>, io: IngestIO, opts: IngestOptions): Promise<BrandRun> {
  const run: BrandRun = { plan, items: [], listed: 0, tried: 0, notes: [], problems: [], reachable: false };
  const store = SHOPIFY_STORES[plan.host];
  const buckets = makeBuckets(gendersOf(plan));
  const seenIds = new Set<string>();
  const unmapped = new Map<string, number>();
  const invalid = new Map<string, number>();
  const products: ShopifyProduct[] = [];
  for (let page = 1; page <= MAX_SHOPIFY_PAGES; page += 1) {
    const res = await io.getJson(shopifyListingUrl(store, page));
    if (!res.ok) {
      run.problems.push(`products.json page ${page}: ${res.status} ${res.reason}`);
      break;
    }
    const listed = parseShopifyListing(res.data);
    if (!listed) {
      run.problems.push(`products.json page ${page}: not a product listing`);
      break;
    }
    run.reachable = true;
    if (listed.length === 0) break;
    products.push(...listed);
  }
  run.listed = products.length;
  const ordered = [...products.filter(isAvailable), ...products.filter((p) => !isAvailable(p))];
  for (const raw of ordered) {
    const product = parseShopifyProduct(raw, store);
    if (!product) continue;
    run.tried += 1;
    const mapped = brandToCatalogItem(product);
    if ('error' in mapped) {
      const type = product.category || '(no type)';
      unmapped.set(type, (unmapped.get(type) ?? 0) + 1);
      continue;
    }
    const item: CatalogItem = { ...mapped.item, gender: mapped.item.gender ?? plan.gender };
    const problems = validateBrandItem(item, plan);
    if (problems.length > 0) {
      problems.forEach((p) => invalid.set(p, (invalid.get(p) ?? 0) + 1));
      continue;
    }
    placeItem(buckets, item, opts.perShape, seenIds);
  }
  const counted = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(', ');
  if (unmapped.size > 0) run.notes.push(`not supported: ${counted(unmapped)}`);
  if (invalid.size > 0) run.notes.push(`left out: ${counted(invalid)}`);
  run.items = bucketItems(buckets);
  return run;
}

export function ingestBrand(plan: BrandPlan, io: IngestIO, opts: IngestOptions): Promise<BrandRun> {
  return plan.platform === 'gapinc' ? ingestGap(plan, io, opts) : ingestShopify(plan, io, opts);
}

export function shortfalls(run: BrandRun, perShape: number): string[] {
  const buckets = makeBuckets(gendersOf(run.plan));
  return [...buckets.values()].flatMap((b) => {
    const n = run.items.filter((i) => (i.gender === 'men' ? 'men' : 'women') === b.gender && i.shape === b.shape).length;
    return n < perShape ? [`${bucketKey(b.gender, b.shape)} ${n}/${perShape}`] : [];
  });
}
