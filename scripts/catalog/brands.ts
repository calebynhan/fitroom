import { GAP_BRANDS } from '../../api/_lib/brands/gapinc.ts';
import { BRAND_IMAGE_ORIGINS, SHOPIFY_STORES } from '../../api/_lib/brands/hosts.ts';
import { parseCatalog, type BrandCatalogEntry, type CatalogFile } from '../../api/_lib/fit/catalogItem.ts';
import { mapShape, SHAPE_SLOT, type CatalogItem, type Shape } from '../../api/_lib/uniqlo.ts';
import { sizeChartProblems } from './select.ts';

export type CatalogGender = 'women' | 'men';

export interface GapSource {
  gender: CatalogGender;
  cid: string;
  label: string;
}

export type BrandPlan =
  | { key: string; brand: string; platform: 'gapinc'; host: string; sources: GapSource[] }
  | { key: string; brand: string; platform: 'shopify'; host: string; gender: CatalogGender };

const women = (cid: string, label: string): GapSource => ({ gender: 'women', cid, label });
const men = (cid: string, label: string): GapSource => ({ gender: 'men', cid, label });

const GAP_SOURCES: Record<string, GapSource[]> = {
  'bananarepublic.gap.com': [
    women('1055063', 'T-Shirts & Tanks'),
    women('5037', 'Tops & Shirts'),
    women('5032', 'Sweaters'),
    women('69883', 'Dresses & Jumpsuits'),
    women('67595', 'Pants'),
    women('5030', 'Jeans'),
    women('3053418', 'Shorts'),
    women('5022', 'Skirts'),
    men('80117', 'T-Shirts'),
    men('10894', 'Polos'),
    men('44873', 'Casual Shirts'),
    men('28660', 'Sweaters'),
    men('35878', 'Chinos & Casual Pants'),
    men('5389', 'Jeans'),
    men('1020051', 'Shorts'),
  ],
  'www.gap.com': [
    women('17076', 'T-Shirts & Tanks'),
    women('34608', 'Shirts & Tops'),
    women('5745', 'Sweaters'),
    women('13658', 'Dresses'),
    women('1011761', 'Pants'),
    women('5664', 'Jeans'),
    women('1041308', 'Shorts'),
    women('1082574', 'Skirts'),
    men('5225', 'T-Shirts'),
    men('83056', 'Polos'),
    men('15043', 'Shirts'),
    men('5180', 'Sweaters'),
    men('80799', 'Pants'),
    men('6998', 'Jeans'),
    men('5156', 'Shorts'),
  ],
  'oldnavy.gap.com': [
    women('1035712', 'T-Shirts & Tanks'),
    women('72091', 'Tops'),
    women('20408', 'Sweaters'),
    women('15292', 'Dresses'),
    women('5475', 'Pants'),
    women('85729', 'Jeans'),
    women('35158', 'Shorts'),
    women('79586', 'Skirts'),
    men('5249', 'T-Shirts'),
    men('1174474', 'Polos'),
    men('1010005', 'Shirts'),
    men('63315', 'Sweaters'),
    men('5211', 'Pants'),
    men('5199', 'Jeans'),
    men('5226', 'Shorts'),
  ],
  'athleta.gap.com': [
    women('1032080', 'All Tops'),
    women('89745', 'Dresses & Jumpsuits'),
    women('1059471', 'Pants'),
    women('1059479', 'Shorts & Skorts'),
  ],
};

export const BRAND_PLANS: BrandPlan[] = [
  ...Object.entries(GAP_BRANDS).map(([host, b]): BrandPlan => ({ key: b.key, brand: b.brand, platform: 'gapinc', host, sources: GAP_SOURCES[host] ?? [] })),
  ...Object.entries(SHOPIFY_STORES).map(([host, s]): BrandPlan => ({ key: s.key, brand: s.brand, platform: 'shopify', host, gender: s.gender === 'men' ? 'men' : 'women' })),
];

export const SHAPES_FOR: Record<CatalogGender, Shape[]> = {
  women: ['tee', 'tank', 'sweater', 'shirt', 'dress', 'pants', 'shorts', 'skirt'],
  men: ['tee', 'tank', 'sweater', 'shirt', 'pants', 'shorts'],
};

export const gendersOf = (plan: BrandPlan): CatalogGender[] =>
  plan.platform === 'shopify' ? [plan.gender] : (['women', 'men'] as const).filter((g) => plan.sources.some((s) => s.gender === g));

const LENGTH_LINES = /\b(tall|petite|maternity|plus)\b/i;

function sleeveOf(text: string): string | undefined {
  if (/long[- ]sleeve/i.test(text)) return 'long';
  if (/short[- ]sleeve/i.test(text)) return 'short';
  if (/sleeveless|\btanks?\b/i.test(text)) return 'sleeveless';
  return undefined;
}

export function listedShape(name: string, productType: string): Shape | null {
  if (LENGTH_LINES.test(name)) return null;
  return mapShape(productType, name, sleeveOf(`${name} ${productType}`))?.shape ?? null;
}

export const bucketKey = (gender: CatalogGender, shape: Shape) => `${gender}:${shape}`;

export const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function chartCoverage(item: CatalogItem): number {
  const sizes = Array.isArray(item.sizes) ? item.sizes : [];
  if (!item.sizeChart || sizes.length === 0) return 0;
  return sizes.filter((s) => item.sizeChart?.[s]).length / sizes.length;
}

export const MIN_CHART_COVERAGE = 0.5;
const FITS = new Set(['slim', 'regular', 'relaxed']);
const HEX = /^#[0-9a-f]{6}$/i;
const IMAGE_ORIGINS = [...new Set(BRAND_IMAGE_ORIGINS)];

const onImageHost = (url: string) => IMAGE_ORIGINS.some((origin) => url.startsWith(`${origin}/`));

export function validateBrandItem(item: CatalogItem, plan: Pick<BrandPlan, 'key' | 'brand' | 'host'>): string[] {
  const checks: [boolean, string][] = [
    [typeof item.name === 'string' && item.name.trim() !== '', 'name is empty'],
    [item.id.startsWith(`${plan.key}:`), `id is not ${plan.key}:<id>`],
    [item.brand === plan.brand, `brand is not ${plan.brand}`],
    [typeof item.price === 'number' && item.price > 0, 'price is not a positive number'],
    [item.salePrice === null || (item.salePrice > 0 && item.salePrice < item.price), 'salePrice is not below price'],
    [SHAPE_SLOT[item.shape] === item.slot, 'slot does not match shape'],
    [FITS.has(item.fit), 'fit is not slim|regular|relaxed'],
    [item.gender === 'women' || item.gender === 'men' || item.gender === 'unisex', 'gender is missing'],
    [item.url.startsWith(`https://${plan.host}/`), `url is not on ${plan.host}`],
    [item.image === undefined || onImageHost(item.image), 'image is not on the brand image hosts'],
    [Array.isArray(item.colors) && item.colors.length > 0, 'colors is empty'],
    [Array.isArray(item.sizes) && item.sizes.length > 0, 'sizes is empty'],
    [chartCoverage(item) >= MIN_CHART_COVERAGE, 'size chart covers under half the sizes'],
  ];
  const colorProblems = (item.colors ?? []).flatMap((c) => [
    ...(HEX.test(c.hex) ? [] : [`colour ${c.code} hex is not #rrggbb`]),
    ...(c.image === undefined || onImageHost(c.image) ? [] : [`colour ${c.code} image is not on the brand image hosts`]),
    ...(c.swatch === '' || onImageHost(c.swatch) ? [] : [`colour ${c.code} swatch is not on the brand image hosts`]),
    ...(c.alts ?? []).filter((u) => !onImageHost(u)).map(() => `colour ${c.code} alt photo is not on the brand image hosts`),
  ]);
  return [...checks.filter(([ok]) => !ok).map(([, msg]) => msg), ...colorProblems, ...sizeChartProblems(item)];
}

export interface Bucket {
  gender: CatalogGender;
  shape: Shape;
  items: CatalogItem[];
}

export function placeItem(buckets: Map<string, Bucket>, item: CatalogItem, target: number, seenIds: Set<string>): 'placed' | 'duplicate' | 'full' | 'no bucket' {
  const gender = item.gender === 'men' ? 'men' : 'women';
  const bucket = buckets.get(bucketKey(gender, item.shape));
  if (!bucket) return 'no bucket';
  if (seenIds.has(item.id) || bucket.items.some((i) => nameKey(i.name) === nameKey(item.name))) return 'duplicate';
  if (bucket.items.length >= target) return 'full';
  seenIds.add(item.id);
  bucket.items.push(item);
  return 'placed';
}

export function makeBuckets(genders: CatalogGender[]): Map<string, Bucket> {
  return new Map(genders.flatMap((gender) => SHAPES_FOR[gender].map((shape) => [bucketKey(gender, shape), { gender, shape, items: [] as CatalogItem[] }] as const)));
}

export const bucketItems = (buckets: Map<string, Bucket>) => [...buckets.values()].flatMap((b) => b.items);

export interface BrandCatalogFile extends CatalogFile {
  key: string;
  brand: string;
  generatedAt: string;
}

export function brandCatalogFile(plan: Pick<BrandPlan, 'key' | 'brand'>, source: string, items: CatalogItem[], generatedAt: string): BrandCatalogFile {
  return { source, generatedAt, key: plan.key, brand: plan.brand, items };
}

export const catalogPath = (key: string) => `/catalogs/${key}.json`;

export function indexEntry(key: string, brand: string, file: string, data: unknown): BrandCatalogEntry | null {
  const items = parseCatalog(data);
  if (items.length === 0) return null;
  const counts: BrandCatalogEntry['counts'] = {};
  for (const item of items) {
    const gender = item.gender ?? 'men';
    const byShape = (counts[gender] ??= {});
    byShape[item.shape] = (byShape[item.shape] ?? 0) + 1;
  }
  const generatedAt = (data as { generatedAt?: unknown } | null)?.generatedAt;
  return { key, brand, file, items: items.length, counts, generatedAt: typeof generatedAt === 'string' ? generatedAt : null };
}
