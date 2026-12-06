import { GAP_BRANDS, parseGapChart, parseGapPage, withGapChart } from '@api/brands/gapinc';
import { parseShopifyProduct, type ShopifyProduct, type ShopifyStore } from '@api/brands/shopify';
import { brandToCatalogItem } from '@api/brands/toCatalogItem';
import { EMPTY_PROFILE, fitPrefs, sizingBody, type Profile, type Sizing } from '../body/profile';
import type { CatalogItem } from '../catalog/types';
import { fitCard } from '../fit/fitCard';
import { chartSizes, pickSize, sizeAdvice } from '../fit/sizing';

export interface BrandFixtures {
  gap: { html: string; pid: string; chart: unknown }[];
  shopify: ShopifyProduct[];
}

export interface AnsurSample {
  columns: string[];
  women: number[][];
  men: number[][];
}

const BR = GAP_BRANDS['bananarepublic.gap.com'];
const BRANDY: ShopifyStore = { key: 'brandy', brand: 'Brandy Melville', origin: 'https://us.brandymelville.com', gender: 'women' };
const BAD_CELL = /NaN|undefined|Infinity|—/;
const HEAVIER_KG = 10;

export function brandItems(f: BrandFixtures): CatalogItem[] {
  const out: CatalogItem[] = [];
  for (const g of f.gap) {
    const page = parseGapPage(g.html, BR, g.pid);
    if (!page) throw new Error(`no product in the page for ${g.pid}`);
    const mapped = brandToCatalogItem(withGapChart(page, parseGapChart(g.chart, page.product.sizes)));
    if ('error' in mapped) throw new Error(mapped.error);
    out.push(mapped.item);
  }
  for (const s of f.shopify) {
    const product = parseShopifyProduct(s, BRANDY);
    if (!product) throw new Error(`no product in ${s.handle}`);
    const mapped = brandToCatalogItem(product);
    if ('error' in mapped) throw new Error(mapped.error);
    out.push(mapped.item);
  }
  return out;
}

export function ansurProfiles(sample: AnsurSample, sex: Sizing): { estimated: Profile; measured: Profile }[] {
  return sample[sex].map(([heightCm, weightKg, chestCm, waistCm, hipsCm, inseamCm]) => {
    const estimated: Profile = { ...EMPTY_PROFILE, units: 'metric', sizing: sex, heightCm, weightKg };
    return { estimated, measured: { ...estimated, chestCm, waistCm, hipsCm, inseamCm } };
  });
}

export interface BrandGroup {
  items: number;
  people: number;
  cases: number;
  noAnswer: number;
  badCells: number;
  heavierSmaller: number;
  agree: number;
  agreeOtherSex: number;
}

export function truthFor(item: CatalogItem, measured: Profile): Profile {
  return item.slot === 'top' ? { ...measured, waistCm: null, hipsCm: null } : { ...measured, chestCm: null };
}

function group(items: CatalogItem[], people: { estimated: Profile; measured: Profile }[], other: Sizing): BrandGroup {
  const out: BrandGroup = { items: items.length, people: people.length, cases: 0, noAnswer: 0, badCells: 0, heavierSmaller: 0, agree: 0, agreeOtherSex: 0 };
  let agree = 0;
  let agreeOther = 0;
  for (const item of items) {
    const sizes = chartSizes(item);
    for (const { estimated, measured } of people) {
      out.cases += 1;
      const body = sizingBody(estimated)!;
      const advice = sizeAdvice(item, body, fitPrefs(estimated)[item.slot]);
      const card = advice && fitCard(item, advice.compare ? [advice.size, advice.compare] : [advice.size], body, 'metric');
      if (!advice || !card) out.noAnswer += 1;
      else out.badCells += card.rows.flatMap((r) => r.cells).filter((c) => BAD_CELL.test(`${c.main} ${c.sub ?? ''}`)).length;
      const heavy = sizingBody({ ...estimated, weightKg: Math.min(180, (estimated.weightKg ?? 0) + HEAVIER_KG) })!;
      const at = (b: typeof body) => sizes.indexOf(pickSize(item, b)?.size ?? '');
      if (at(heavy) < at(body)) out.heavierSmaller += 1;
      const truth = pickSize(item, sizingBody(truthFor(item, measured))!);
      const same = (p: ReturnType<typeof pickSize>) => p?.size === truth?.size && p?.fits === truth?.fits;
      if (same(pickSize(item, body))) agree += 1;
      if (same(pickSize(item, sizingBody({ ...estimated, sizing: other })!))) agreeOther += 1;
    }
  }
  return { ...out, agree: out.cases ? agree / out.cases : 0, agreeOtherSex: out.cases ? agreeOther / out.cases : 0 };
}

export interface BrandSweep {
  women: BrandGroup;
  men: BrandGroup;
  oneSizeFits: number;
}

export function brandSweep(items: CatalogItem[], sample: AnsurSample): BrandSweep {
  const women = ansurProfiles(sample, 'women');
  const forWomen = items.filter((i) => i.gender === 'women');
  const forMen = items.filter((i) => i.gender !== 'women');
  const oneSize = forWomen.filter((i) => chartSizes(i).length === 1);
  const fits = oneSize.flatMap((i) => women.map((p) => pickSize(i, sizingBody(p.measured)!)?.fits === true));
  return {
    women: group(forWomen, women, 'men'),
    men: group(forMen, ansurProfiles(sample, 'men'), 'women'),
    oneSizeFits: fits.length ? fits.filter(Boolean).length / fits.length : 0,
  };
}
