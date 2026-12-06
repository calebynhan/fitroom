import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ImportResult } from '../../api/_lib/brands/importProduct.ts';
import type { CatalogItem } from '../../api/_lib/uniqlo.ts';
import { ingestGap, ingestShopify, shortfalls, type IngestIO, type JsonResult } from './brandIngest.ts';
import { BRAND_PLANS, type BrandPlan } from './brands.ts';
import { brItem } from './brandItems.ts';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../api/_lib/brands/fixtures', name), 'utf8')) as unknown;
const OPTS = { perShape: 2, concurrency: 2, maxPages: 2, triesPerItem: 3 };

type Gap = Extract<BrandPlan, { platform: 'gapinc' }>;
type Shop = Extract<BrandPlan, { platform: 'shopify' }>;

const style = (styleId: string, styleName: string, webProductType: string, reviewCount: number) => ({
  styleId,
  styleName,
  webProductType,
  reviewCount,
  styleColors: [{ ccId: `${styleId}002` }],
});

const listing = (products: unknown[], pageNumberTotal = 1) => ({ pagination: { pageNumberTotal: String(pageNumberTotal) }, categories: [], products });

function fakeIO(pages: Record<string, unknown>, items: Record<string, ImportResult>): IngestIO & { asked: string[]; imported: string[] } {
  const asked: string[] = [];
  const imported: string[] = [];
  return {
    asked,
    imported,
    log: () => undefined,
    async getJson(url: string): Promise<JsonResult> {
      asked.push(url);
      const u = new URL(url);
      const key = u.searchParams.get('cid') ? `${u.searchParams.get('cid')}:${u.searchParams.get('pageNumber')}` : `page:${u.searchParams.get('page')}`;
      return key in pages ? { ok: true, data: pages[key] } : { ok: false, status: 403, reason: 'Forbidden' };
    },
    async importLink(url: string): Promise<ImportResult> {
      const pid = new URL(url).searchParams.get('pid') ?? '';
      imported.push(pid);
      return items[pid] ?? { ok: false, status: 404, body: { error: 'No product', code: 'not_found' } };
    },
  };
}

const ok = (item: CatalogItem): ImportResult => ({ ok: true, item });

describe('ingestGap', () => {
  const plan: Gap = { key: 'br', brand: 'Banana Republic', platform: 'gapinc', host: 'bananarepublic.gap.com', sources: [{ gender: 'men', cid: '80117', label: 'T-Shirts' }] };

  it('opens the most reviewed styles first and stops once a garment type is full', async () => {
    const io = fakeIO(
      {
        '80117:0': listing(
          [
            style('100001', 'Slub Tee', 'mens tees', 5),
            style('100002', 'Pocket Tee', 'mens tees', 50),
            style('100003', 'Henley Tee', 'mens tees', 20),
            style('100004', 'Graphic Hoodie', 'mens sweatshirts', 99),
            style('100005', 'Crew Tee', 'mens tees', 1),
          ],
          2,
        ),
        '80117:1': listing([style('100006', 'V-Neck Tee', 'mens tees', 30)]),
      },
      {
        '100002': ok(brItem({ id: 'br:100002', name: 'Pocket Tee' })),
        '100006': { ok: false, status: 422, body: { error: 'not supported', code: 'unsupported' } },
        '100003': ok(brItem({ id: 'br:100003', name: 'Henley Tee', gender: undefined })),
        '100001': ok(brItem({ id: 'br:100001', name: 'Slub Tee' })),
      },
    );
    const run = await ingestGap(plan, io, OPTS);
    expect(run.reachable).toBe(true);
    expect(run.listed).toBe(5);
    expect(io.asked).toHaveLength(2);
    expect(io.imported).toEqual(['100002', '100006', '100003']);
    expect(run.items.map((i) => i.id)).toEqual(['br:100002', 'br:100003']);
    expect(run.items[1].gender).toBe('men');
    expect(run.notes).toContain('1 product page(s) failed with 422 unsupported');
    expect(shortfalls(run, 2)).toEqual(['men:tank 0/2', 'men:sweater 0/2', 'men:shirt 0/2', 'men:pants 0/2', 'men:shorts 0/2']);
  });

  it('files an item under the type its own page gives, and leaves out one without enough chart', async () => {
    const io = fakeIO(
      { '80117:0': listing([style('200001', 'Waffle Tee', 'mens long-sleeved tees', 9), style('200002', 'Thin Tee', 'mens tees', 8), style('200003', 'Air Tee', 'mens tees', 7)]) },
      {
        '200001': ok(brItem({ id: 'br:200001', name: 'Waffle Tee', shape: 'sweater' })),
        '200002': ok(brItem({ id: 'br:200002', name: 'Thin Tee', sizeChart: null })),
        '200003': ok(brItem({ id: 'br:200003', name: 'Air Tee' })),
      },
    );
    const run = await ingestGap(plan, io, OPTS);
    expect(run.items.map((i) => `${i.id} ${i.shape}`)).toEqual(['br:200003 tee', 'br:200001 sweater']);
    expect(run.notes).toContain('skipped br:200002 Thin Tee: size chart covers under half the sizes');
  });

  it("a brand whose listing doesn't answer is unreachable and opens no product page", async () => {
    const io = fakeIO({}, {});
    const run = await ingestGap(plan, io, OPTS);
    expect(run.reachable).toBe(false);
    expect(run.items).toEqual([]);
    expect(io.imported).toEqual([]);
    expect(run.problems).toEqual(['men T-Shirts (cid 80117) page 0: 403 Forbidden']);
  });

  it('reads the saved search page: dropship styles are never opened', async () => {
    const io = fakeIO({ '80117:0': fixture('gap-search-men-tees.json') }, {});
    const run = await ingestGap({ ...plan, key: 'gap', brand: 'Gap', host: 'www.gap.com' }, io, { ...OPTS, maxPages: 1 });
    expect(run.listed).toBe(4);
    expect(io.imported).not.toContain('1209518');
    expect(io.imported).toEqual(expect.arrayContaining(['1190418', '1190842', '1194945']));
  });
});

describe('ingestShopify', () => {
  const plan = BRAND_PLANS.find((p) => p.key === 'brandy') as Shop;

  it('pages products.json until an empty page and keeps the garments with a size chart', async () => {
    const io = fakeIO({ 'page:1': fixture('brandy-products-page.json'), 'page:2': { products: [] } }, {});
    const run = await ingestShopify(plan, io, OPTS);
    expect(io.asked).toEqual(['https://us.brandymelville.com/products.json?limit=250&page=1', 'https://us.brandymelville.com/products.json?limit=250&page=2']);
    expect(run.reachable).toBe(true);
    expect(run.listed).toBe(3);
    expect(run.items.map((i) => i.id)).toContain('brandy:taya-tank');
    expect(run.items.every((i) => i.brand === 'Brandy Melville' && i.gender === 'women' && i.sizeChart)).toBe(true);
    expect(run.items.map((i) => i.id)).not.toContain('brandy:striped-boxer-underwear-12');
    expect(run.notes.some((n) => n.startsWith('not supported: Underwear 1'))).toBe(true);
  });

  it('a store that refuses products.json is unreachable', async () => {
    const run = await ingestShopify(plan, fakeIO({}, {}), OPTS);
    expect(run.reachable).toBe(false);
    expect(run.problems).toEqual(['products.json page 1: 403 Forbidden']);
  });
});
